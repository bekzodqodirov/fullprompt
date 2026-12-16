import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentCases } from '../../platform/db/schema';
import { agentEngineReadyOn } from './config';
import { isAgentTopic, type AgentTopic } from './designations';
import { holdsNumeral, namesCurrency } from './digits';
import { lessonShapeRefusal } from './lesson-money';
import { partKindSql } from './outbox-parts';
import { OUTBOX_GOING } from './today';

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

/**
 * The SQL twin of «this case's line went»: the draft the case points at holds a holding part that is on its way or
 * out (`OUTBOX_GOING` — queued for the pump, parked for the morning, being sent, sent, or perhaps sent). A pending
 * draft has no outbox rows at all, so a line that merely rides a reply nobody has pressed has not gone.
 */
export const caseLineWentSql = sql`EXISTS (
  SELECT 1 FROM agent_outbox o
   WHERE o.draft_id = ${agentCases}.holding_draft_id
     AND ${partKindSql(sql.raw('o'))} = 'holding'
     AND o.status IN (${sql.join(OUTBOX_GOING.map((s) => sql`${s}`), sql`, `)}))`;

/**
 * Point cases at the draft that carries their holding line (§4.2: one line per case). Two callers: the holding line's
 * own draft (`holding.ts queueHoldingLine` — its case was locked and re-read `open` in that very transaction, so
 * nothing is asked again; the other open cases the same line answers for are pointed `openOnly`) and the reply draft a
 * line rode on as its last part (`drafts.ts createDraft` — a case may have been answered since the run read it, so
 * only an OPEN case is pointed: the line still goes, it was written for a question that stood when it was asked, and
 * an answered case's clock no longer needs it).
 *
 * Never OFF a draft whose line already went (`caseLineWentSql`): the case keeps pointing at the draft that really told
 * the customer, so the week clock (`anchor-clock.ts`) and «did its line go» (`caseLineWentSql`) read what happened. The
 * one way there: the earlier reply carrying the line is pressed while a later run writes the reply that replaces it —
 * the later reply keeps its holding part, and the pump's live head cancels it whole (the earlier reply's prose is an
 * out line newer than its anchor, which only this turn's own parts and holding rows are forgiven), so the customer
 * reads the line once.
 */
export async function pointCaseHolding(
  tx: Tx,
  caseIds: readonly string[],
  draftId: string,
  opts: { openOnly: boolean },
): Promise<void> {
  if (caseIds.length === 0) return;
  await tx
    .update(agentCases)
    .set({ holdingDraftId: draftId })
    .where(
      and(
        inArray(agentCases.id, [...caseIds]),
        opts.openOnly ? eq(agentCases.status, 'open') : undefined,
        sql`NOT ${caseLineWentSql}`,
      ),
    );
}

/**
 * The once-only claim of a case's CARD (`carded_at`): the asking run takes it beside its reply, the minute sweep when
 * the run did not (a run that died between the case and its card) — one card per case, never two. True when this
 * caller holds the claim; a case no longer open is never carded (nobody is asked a question already answered).
 */
export async function claimCaseCard(tx: Tx, caseId: string, now: Date): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ cardedAt: now })
    .where(and(eq(agentCases.id, caseId), isNull(agentCases.cardedAt), eq(agentCases.status, 'open')))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * The once-only claim of a case's SECOND call (`escalated_at`) — what `agent_drafts.owner_reminded_at` is for a draft:
 * on the seat that climbs, its card going to the deputy too (escalate.ts, his 5 b); on an account that does not, the
 * one half-hour reminder (jobs `remindOwnerQuestions`, his 14). Never both for one case: an account either climbs or
 * is reminded (`escalatingSeat`). True when this caller holds the claim; only a carded, open case is called again.
 */
export async function claimCaseEscalation(tx: Tx, caseId: string, now: Date): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ escalatedAt: now })
    .where(
      and(
        eq(agentCases.id, caseId),
        isNull(agentCases.escalatedAt),
        eq(agentCases.status, 'open'),
        sql`${agentCases.cardedAt} IS NOT NULL`,
      ),
    )
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * The half-hour reminder's claim over CASES (his 14, beside the drafts' own in jobs `remindOwnerQuestions`): every
 * open, carded case asked before `cutoff` and not yet called again — on every account but the one whose cards climb
 * (`exceptManager`: the seat, which the deputy's copy calls instead). One statement, so two sweeps at once claim each
 * case once. Returns what it claimed, for the reminder's count and the chat its notice names.
 */
export async function claimCaseReminders(
  cutoff: Date,
  exceptManager: string | null,
): Promise<{ managerUserId: string; peerId: bigint; askedAt: Date }[]> {
  return db
    .update(agentCases)
    .set({ escalatedAt: sql`now()` })
    .where(
      and(
        eq(agentCases.status, 'open'),
        isNull(agentCases.escalatedAt),
        sql`${agentCases.cardedAt} IS NOT NULL`,
        lt(agentCases.askedAt, cutoff),
        exceptManager === null ? undefined : ne(agentCases.managerUserId, exceptManager),
      ),
    )
    .returning({ managerUserId: agentCases.managerUserId, peerId: agentCases.peerId, askedAt: agentCases.askedAt });
}
