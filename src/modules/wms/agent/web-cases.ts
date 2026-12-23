import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { isUuidShaped } from '../../platform/audit/fields';
import { db } from '../../platform/db/client';
import { agentCases, agentConversationRecord, users } from '../../platform/db/schema';
import { seesAllTg } from '../crm/conversations';
import { openCodeCardText } from './act-card';
import { caseCardText, caseNextFor, readCaseFacts, type CaseCardInput } from './case-card';
import { personNames } from './card-reader';
import type { CaseStatus } from './cases';
import { lastFourOfCards } from './colleague';
import { agentEngineReady } from './config';
import { MASKED_PRICE, maskMoney } from './numbers';
import { CLAIM_KIND_WORDS, NEXT_STEP_WORDS, storedClaims } from './record-text';
import { cardSightFor, maySpeakForSeat } from './speakers';
import { chatHrefOf, type WebViewer } from './web-page';

/**
 * The AI page's «Savollar» (stage 1b P2, plan line 186): the questions the AI put to a person that still wait — open,
 * or answered and not yet relayed — oldest first, each as the bot's own card (case-card `caseCardText`, so the two
 * doors say the same words) with the chat's record beside it (record-text — the goal, the customer's claims, the step
 * named). Whose cases a reader sees is the drafts' rule (web-page `draftsSeenBy`): every account's for the Telegram
 * supervision view, his own account's for anybody else. Who may ANSWER or TAKE is the bot's: the account's speakers
 * (`maySpeakForSeat`), asked again inside each action. A VED-sight reader reads his answer masked (law 4).
 *
 * A live case is a person's work in progress, so the list is short by nature; each card is read whole (its cited
 * lines, its chat's label), `READ_AT_ONCE` of them at a time, and the list is capped at `WEB_CASES_CAP` so a backlog
 * costs the page a bounded read — with `total` beside it, so a cut list says that it is one (review DATA-1). What the
 * customer was told is read with the case itself, never by looking for its Telegram copies.
 */

export const WEB_CASES_CAP = 30;
/** The page's share of the pool while it reads the cards (ten connections serve every screen). */
const READ_AT_ONCE = 4;

/** Where a code is opened: the bot's card carries the presses. */
export const OPEN_CODE_IN_BOT = 'Tugmalar Telegramda: «🆕 Kod ochish» shu kartaning botdagi nusxasida.';

export interface WebCaseRecord {
  goal: string | null;
  nextStep: string | null;
  claims: string[];
}

export interface WebCase {
  id: string;
  /** The stored kind — «AI qutisi» files it by this. */
  kind: string;
  holderName: string;
  status: CaseStatus;
  askedAt: Date;
  /** The case card as the bot draws it — without its link line: the page links the chat itself. */
  cardText: string;
  /** The answer while it waits to be relayed — masked for a reader who may not read a client price — and whose it is. */
  answer: string | null;
  answeredBy: string | null;
  chatHref: string | null;
  /** The reader may answer this question («✍️»): a speaker of its account, the case open, a question. */
  answerable: boolean;
  /** The reader may take the chat («🙋»): a speaker of its account, the case still waiting. */
  takeable: boolean;
  /** «✅ Shikoyat yopildi»: an open complaint, by a speaker of its account. */
  closable: boolean;
  record: WebCaseRecord | null;
}

/** The questions the page draws: open, or answered and the answer not with the customer yet. */
const DRAWN_CASE = ['open', 'answered'] as const satisfies readonly CaseStatus[];

/** The question still stands on the page — `draftStillLive`'s twin (web-page), asked by its two presses for the same reason. */
export async function caseStillDrawn(caseId: string): Promise<boolean> {
  if (!isUuidShaped(caseId) || !(await agentEngineReady())) return false;
  const [c] = await db.select({ status: agentCases.status }).from(agentCases).where(eq(agentCases.id, caseId));
  return c !== undefined && (DRAWN_CASE as readonly string[]).includes(c.status);
}

export async function webCases(viewer: WebViewer): Promise<{ cases: WebCase[]; total: number }> {
  if (!(await agentEngineReady())) return { cases: [], total: 0 };
  const all = seesAllTg(viewer);
  const rows = await db
    .select({ c: agentCases, holder: users.fullName, total: sql<number>`count(*) OVER ()`.mapWith(Number) })
    .from(agentCases)
    .innerJoin(users, eq(users.id, agentCases.managerUserId))
    .where(and(all ? undefined : eq(agentCases.managerUserId, viewer.id), inArray(agentCases.status, [...DRAWN_CASE])))
    .orderBy(asc(agentCases.askedAt), asc(agentCases.id))
    .limit(WEB_CASES_CAP);
  if (rows.length === 0) return { cases: [], total: 0 };

  const sight = await cardSightFor(viewer.id);
  const speaks = new Map<string, boolean>();
  for (const m of new Set(rows.map((r) => r.c.managerUserId.toLowerCase()))) speaks.set(m, await maySpeakForSeat(viewer.id, m));

  // The chats' records in one read — by the two keys of the primary key, paired in JS.
  const records = await db
    .select()
    .from(agentConversationRecord)
    .where(
      and(
        inArray(agentConversationRecord.managerUserId, [...new Set(rows.map((r) => r.c.managerUserId))]),
        inArray(agentConversationRecord.peerId, [...new Set(rows.map((r) => r.c.peerId))]),
      ),
    );
  const recordOf = new Map(records.map((r) => [`${r.managerUserId.toLowerCase()}:${r.peerId}`, r]));

  const names = await personNames(rows.map((r) => r.c.answeredBy));
  // What an open question's wait leads to is its account's, not its own — asked once per account.
  const deputyOf = new Map<string, CaseCardInput['next']>();
  for (const m of speaks.keys()) deputyOf.set(m, await caseNextFor({ managerUserId: m, escalatedAt: null }));

  const drawn = async ({ c, holder }: (typeof rows)[number]): Promise<WebCase | null> => {
    const facts = await readCaseFacts(c.id);
    if (!facts) return null;
    const next = deputyOf.get(facts.managerUserId) ?? null;
    const may = speaks.get(facts.managerUserId) === true;
    const rec = recordOf.get(`${facts.managerUserId}:${c.peerId}`);
    return {
      id: c.id,
      kind: c.kind,
      holderName: holder,
      status: facts.status,
      askedAt: c.askedAt,
      // A code to open is decided on the bot's card (its three presses); the page shows the same words and says where.
      cardText: facts.act
        ? openCodeCardText({ act: facts.act, note: facts.act.status === 'asked' ? OPEN_CODE_IN_BOT : null, link: null })
        : caseCardText({
            label: facts.label,
            question: facts.question,
            status: facts.status,
            story: facts.story,
            deputy: false,
            next: next !== null && facts.escalatedAt ? 'climbed' : next,
            told: facts.told,
            quotes: facts.quotes,
            link: null,
          }),
      answer: c.status === 'answered' && c.answer ? lastFourOfCards(sight === 'none' ? maskMoney(c.answer, MASKED_PRICE) : c.answer) : null,
      answeredBy: c.answeredBy ? (names.get(c.answeredBy.toLowerCase()) ?? null) : null,
      chatHref: chatHrefOf({ clientId: facts.clientId, leadId: facts.leadId }),
      answerable: may && facts.status === 'open' && c.kind === 'question',
      takeable: may && (facts.status === 'open' || facts.status === 'answered'),
      closable: may && c.kind === 'complaint' && facts.status === 'open',
      record: rec
        ? {
            goal: rec.goal,
            nextStep: rec.nextStep ? (NEXT_STEP_WORDS[rec.nextStep] ?? rec.nextStep) : null,
            claims: storedClaims(rec.claims).map((cl) => `${CLAIM_KIND_WORDS[cl.kind]}: ${cl.text}`),
          }
        : null,
    };
  };
  const out: WebCase[] = [];
  for (let i = 0; i < rows.length; i += READ_AT_ONCE) {
    for (const card of await Promise.all(rows.slice(i, i + READ_AT_ONCE).map(drawn))) if (card) out.push(card);
  }
  return { cases: out, total: rows[0]!.total };
}
