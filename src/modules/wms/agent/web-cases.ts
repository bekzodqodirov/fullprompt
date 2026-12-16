import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCases, agentConversationRecord, users } from '../../platform/db/schema';
import { seesAllTg } from '../crm/conversations';
import { caseCardText, caseToldOf, readCaseFacts } from './case-card';
import type { CaseStatus } from './cases';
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
 * lines, its chat's label), and the list is capped at `WEB_CASES_CAP` so a backlog costs the page a bounded read.
 */

export const WEB_CASES_CAP = 30;

export interface WebCaseRecord {
  goal: string | null;
  nextStep: string | null;
  claims: string[];
}

export interface WebCase {
  id: string;
  holderName: string;
  status: CaseStatus;
  askedAt: Date;
  /** The case card as the bot draws it — without its link line: the page links the chat itself. */
  cardText: string;
  /** His answer, while it waits to be relayed — masked for a reader who may not read a client price. */
  answer: string | null;
  chatHref: string | null;
  /** The reader may answer this question («✍️»): a speaker of its account, the case open, a question. */
  answerable: boolean;
  /** The reader may take the chat («🙋»): a speaker of its account, the case still waiting. */
  takeable: boolean;
  record: WebCaseRecord | null;
}

export async function webCases(viewer: WebViewer): Promise<WebCase[]> {
  if (!(await agentEngineReady())) return [];
  const all = seesAllTg(viewer);
  const rows = await db
    .select({ c: agentCases, holder: users.fullName })
    .from(agentCases)
    .innerJoin(users, eq(users.id, agentCases.managerUserId))
    .where(and(all ? undefined : eq(agentCases.managerUserId, viewer.id), inArray(agentCases.status, ['open', 'answered'])))
    .orderBy(asc(agentCases.askedAt), asc(agentCases.id))
    .limit(WEB_CASES_CAP);
  if (rows.length === 0) return [];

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

  const out: WebCase[] = [];
  for (const { c, holder } of rows) {
    const facts = await readCaseFacts(c.id);
    if (!facts) continue;
    const told = facts.status === 'open' ? await caseToldOf(c.id, facts.managerUserId) : null;
    const may = speaks.get(facts.managerUserId) === true;
    const rec = recordOf.get(`${facts.managerUserId}:${c.peerId}`);
    out.push({
      id: c.id,
      holderName: holder,
      status: facts.status,
      askedAt: c.askedAt,
      cardText: caseCardText({
        label: facts.label,
        question: facts.question,
        status: facts.status,
        deputy: false,
        told,
        quotes: facts.quotes,
        link: null,
      }),
      answer: c.status === 'answered' && c.answer ? (sight === 'none' ? maskMoney(c.answer, MASKED_PRICE) : c.answer) : null,
      chatHref: chatHrefOf({ clientId: facts.clientId, leadId: facts.leadId }),
      answerable: may && facts.status === 'open' && c.kind === 'question',
      takeable: may && (facts.status === 'open' || facts.status === 'answered'),
      record: rec
        ? {
            goal: rec.goal,
            nextStep: rec.nextStep ? (NEXT_STEP_WORDS[rec.nextStep] ?? rec.nextStep) : null,
            claims: storedClaims(rec.claims).map((cl) => `${CLAIM_KIND_WORDS[cl.kind]}: ${cl.text}`),
          }
        : null,
    });
  }
  return out;
}
