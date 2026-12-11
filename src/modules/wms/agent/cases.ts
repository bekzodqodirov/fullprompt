import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentCases } from '../../platform/db/schema';
import { agentEngineReadyOn } from './config';
import { isAgentTopic, type AgentTopic } from './designations';
import { holdsNumeral, namesCurrency } from './digits';
import { lessonShapeRefusal } from './lesson-money';

/**
 * The ONE writer of `agent_cases` (0155; stage 1b §4.2): a question the machine puts to a PERSON lives here, beside
 * the reply — the reply draft goes on (with a holding line) while the case waits for his answer, up to a week. Every
 * later stage opens its cases through this file (3a's complaint and hand-over, stage 2's second «noto‘g‘ri»), so the
 * rules of a case — one open per key per chat, no money in the question, the engine's probe first — are stated once.
 *
 * The kinds the code may WRITE: 1b writes `question`, 1c's act ledger `act`. The database admits two more —
 * `complaint` and `handover`, RESERVED for 3a — and they are absent here on purpose: `openCase` refuses them, and
 * `tests/unit/agent-engine-reserved.test.ts` holds this list against 0155's CHECK (the difference must be exactly the
 * reserved pair), so the stage that takes one moves it here and off the test's list in the same change.
 */
export const CASE_KINDS = ['question', 'act'] as const;
export type CaseKind = (typeof CASE_KINDS)[number];

/** `open` → `answered` (he wrote) → `relayed` (a reply carried it) → `closed`; or `expired` (a week) / `cancelled`. */
export const CASE_STATUSES = ['open', 'answered', 'relayed', 'closed', 'expired', 'cancelled'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** The column's own bound (`agent_cases_question_check`). */
export const CASE_QUESTION_MAX = 500;

export type CaseQuestionRefusal = 'question_empty' | 'question_too_long' | 'question_money';

/**
 * Whether a question may go to a person as written. Law 4 binds every AI card (the contract's rule list): a case
 * card is drawn for the supervisor pair, money-free BY CONSTRUCTION, so a question that STATES money is refused here
 * rather than masked later — the model rewrites it without the figure (the person reads prices in the chat itself;
 * a measure — kub, kg, kun — may stay). Two readers, either refusing (fail-closed, the plan's §4 P2 rule): the
 * lessons' money reader (`lessonShapeRefusal`, the one his «📝 Tuzatish» answers to — figures by kind, spelled
 * numerals in six languages, «сотку», «kubiga 120 dan») and a currency named anywhere beside a numeral anywhere
 * (`namesCurrency` ∧ `holdsNumeral`, whole text — wider than the per-sentence reader on purpose). A currency word
 * with no figure («necha dollar?», «so‘mda to‘laydimi?») states no money and goes.
 */
export function caseQuestionRefusal(question: string): CaseQuestionRefusal | null {
  const q = question.trim();
  if (q.length === 0) return 'question_empty';
  if ([...q].length > CASE_QUESTION_MAX) return 'question_too_long';
  if (lessonShapeRefusal(q)?.code === 'money' || (namesCurrency(q) && holdsNumeral(q))) return 'question_money';
  return null;
}

/**
 * A question folded for its key: NFKC, lower case, every run of white space one space. Two runs that ask the same
 * thing in different spacing open ONE case (no second card, no second holding line); two different questions open
 * two. Local on purpose — `loop.ts`'s fold lives beside the notifications and a case key must not import them.
 */
export function foldQuestion(question: string): string {
  return question.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/**
 * The case key of a model's question: per CHAT (the unique index carries the chat), never per run — a second run
 * that asks the same while the first still waits finds the waiting case (its card is not drawn twice). DELIBERATE
 * deviation from the plan's «run id + folded question» (recorded in its «As built» and in DECISIONS): keyed by the
 * run, a burst answered twice would put the same question in front of him twice.
 */
export function questionDedupeKey(question: string): string {
  return `q:${createHash('md5').update(foldQuestion(question)).digest('hex')}`;
}

export interface OpenCaseInput {
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
  kind: CaseKind;
  topic: AgentTopic;
  question: string;
  /** The customer line the asking run answered. */
  anchorTgMessageId: bigint;
  /** The newest customer line the asking run READ (the stale-answer rule). */
  burstSeenAt: Date | null;
  runId: string | null;
  dedupeKey: string;
}

export type OpenCaseRefusal = 'server_behind' | CaseQuestionRefusal | 'bad_input' | 'busy';

export type OpenCaseOutcome =
  | { ok: true; caseId: string; created: boolean }
  | { ok: false; refusal: OpenCaseRefusal };

/**
 * Open a case — or find the one already open under the same key in the same chat (`created: false`). Safe inside a
 * transaction: the probe asks the caller's handle (#714) and the INSERT's conflict is DO NOTHING, which aborts
 * nothing. The order of the two statements is the race's answer: a concurrent open either commits first (our insert
 * does nothing and the read finds it) or not at all; one that was ANSWERED between our insert and our read leaves no
 * open row, and the second insert opens the next case.
 */
export async function openCase(input: OpenCaseInput, handle: Db | Tx = db): Promise<OpenCaseOutcome> {
  if (!(await agentEngineReadyOn(handle))) return { ok: false, refusal: 'server_behind' };
  const refusal = caseQuestionRefusal(input.question);
  if (refusal) return { ok: false, refusal };
  if (!isAgentTopic(input.topic) || !CASE_KINDS.includes(input.kind)) return { ok: false, refusal: 'bad_input' };
  if (input.dedupeKey.length < 1 || input.dedupeKey.length > 200) return { ok: false, refusal: 'bad_input' };
  const question = input.question.trim();
  for (let attempt = 0; attempt < 2; attempt++) {
    const inserted = await handle
      .insert(agentCases)
      .values({
        managerUserId: input.managerUserId,
        peerId: input.peerId,
        clientId: input.clientId,
        leadId: input.leadId,
        kind: input.kind,
        topic: input.topic,
        question,
        anchorTgMessageId: input.anchorTgMessageId,
        burstSeenAt: input.burstSeenAt,
        runId: input.runId,
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing()
      .returning({ id: agentCases.id });
    if (inserted[0]) return { ok: true, caseId: inserted[0].id, created: true };
    const [open] = await handle
      .select({ id: agentCases.id })
      .from(agentCases)
      .where(
        and(
          eq(agentCases.managerUserId, input.managerUserId),
          eq(agentCases.peerId, input.peerId),
          eq(agentCases.dedupeKey, input.dedupeKey),
          eq(agentCases.status, 'open'),
        ),
      )
      .limit(1);
    if (open) return { ok: true, caseId: open.id, created: false };
  }
  return { ok: false, refusal: 'busy' };
}
