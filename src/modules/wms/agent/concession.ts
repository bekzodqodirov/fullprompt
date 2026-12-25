import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentConcessions, agentDrafts, agentOutbox } from '@/modules/platform/db/schema';
import { discountButtonsOf, readAgentDiscountButtons } from '@/modules/platform/settings/service';
import { agentMoneyReady } from './config';
import { CONCESSION_QUESTION } from './money-asks';
import { standingQuoteFor, type QuoteRow } from './quotes';
import type { AgentContext } from './context';

/**
 * A customer asks for a discount (stage 6 P1). EVERY discount is a person's decision — his words of 2026-12-25:
 * «chegirma bermasin AI men beraman faqat klient chegirma so'rasa AI mendan so'rasin». This file only asks: it opens the
 * question, and the percent is pressed in `concession-press.ts`, the one place a discount is given. No markup, right or
 * setting lets the machine lower a price (fenced by `agent-money-wire.test.ts`).
 *
 * What the model is told holds no figure at all: that a person was asked, or that the price stands.
 */

/** The question's words. No figure ever: a case refuses money, and the price is drawn for whoever may see it. */
export { CONCESSION_QUESTION };

export type ConcessionRow = typeof agentConcessions.$inferSelect;

export type ConcedeOutcome =
  | { kind: 'no_quote' }
  /** A person already decided: the price he gave, or his «Yo‘q». */
  | { kind: 'decided' }
  | { kind: 'asked'; caseId: string; created: boolean }
  | { kind: 'held' }
  | { kind: 'failed'; refusal: string };

/** The rows of one deal — or, with no card, of one chat. */
const sameDeal = (q: QuoteRow) =>
  q.card
    ? and(eq(agentConcessions.entityType, q.card.type), eq(agentConcessions.entityId, q.card.id))
    : and(eq(agentConcessions.managerUserId, q.managerUserId), eq(agentConcessions.peerId, q.peerId), sql`${agentConcessions.entityId} IS NULL`);

/** The one concession this deal (or, with no card, this chat) has had, whatever became of it. */
export async function concessionFor(q: QuoteRow): Promise<ConcessionRow | null> {
  const [row] = await db
    .select()
    .from(agentConcessions)
    .where(
      and(
        inArray(agentConcessions.status, ['asked', 'given', 'refused']),
        sameDeal(q),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Drafts a price can still reach the customer from. */
const LIVE_DRAFT = new Set(['pending', 'editing', 'approved']);
/** Sends that ended without the words arriving; an `unknown` one may have reached him and stays his. */
const UNSENT = new Set(['failed', 'cancelled', 'expired']);
/** A press writes its row, then the message: this long without a message, the press died between the two. */
const PRESS_DIED_MS = 5 * 60_000;

/** Can the message of a pressed percent still reach the customer — or has it? */
export async function pressedStillStands(row: ConcessionRow, now: Date = new Date()): Promise<boolean> {
  const [d] = await db
    .select({ id: agentDrafts.id, status: agentDrafts.status })
    .from(agentDrafts)
    .where(row.draftId ? eq(agentDrafts.id, row.draftId) : sql`${agentDrafts.policy} -> 'concession' ->> 'id' = ${row.id}`)
    .orderBy(desc(agentDrafts.createdAt))
    .limit(1);
  if (!d) return row.draftId === null && row.decidedAt !== null && now.getTime() - row.decidedAt.getTime() < PRESS_DIED_MS;
  if (!LIVE_DRAFT.has(d.status)) return false;
  if (d.status !== 'approved') return true;
  const sends = await db.select({ status: agentOutbox.status }).from(agentOutbox).where(eq(agentOutbox.draftId, d.id));
  return sends.length === 0 || sends.some((s) => !UNSENT.has(s.status));
}

/**
 * A row that promised nothing to anybody lets go of the deal: a question that ended with no percent pressed (he answered
 * in his own words, or the case was closed), and a pressed percent whose message never went.
 */
async function releaseSpent(row: ConcessionRow): Promise<boolean> {
  let spent = false;
  if (row.status === 'asked') {
    const { readCase } = await import('./cases');
    const c = row.caseId ? await readCase(row.caseId) : null;
    spent = c?.status !== 'open';
  } else if (row.status === 'given') {
    spent = !(await pressedStillStands(row));
  }
  if (!spent) return false;
  const gone = await db
    .update(agentConcessions)
    // A figure belongs to a concession that stands (the table's own rule); the audit row keeps what was pressed.
    .set({ status: 'expired', givenPct: null, givenUsd: null, newTotalUsd: null })
    .where(and(eq(agentConcessions.id, row.id), eq(agentConcessions.status, row.status)))
    .returning({ id: agentConcessions.id });
  return gone.length > 0;
}

const baseRow = (q: QuoteRow) => ({
  managerUserId: q.managerUserId,
  peerId: q.peerId,
  quoteId: q.id,
  entityType: q.card?.type ?? null,
  entityId: q.card?.id ?? null,
});

/** `concede` — the customer's request, put to a person. */
export async function requestConcession(
  ctx: AgentContext,
  ask: { anchorTgMessageId: bigint; burstSeenAt: Date | null; runId: string | null },
  citedMessageId: string,
  now: Date = new Date(),
): Promise<ConcedeOutcome> {
  if (!(await agentMoneyReady())) return { kind: 'failed', refusal: 'failed' };
  const chat = { managerUserId: ctx.managerUserId, peerId: ctx.peerId };
  const { openComplaintOf } = await import('./cases');
  if (await openComplaintOf(chat)) return { kind: 'held' };
  const q = await standingQuoteFor(chat, now);
  if (!q) return { kind: 'no_quote' };

  const standing = await concessionFor(q);
  if (standing && !(await releaseSpent(standing))) return standingOutcome(standing);

  const { performAct } = await import('./acts');
  const out = await performAct(
    'ask_owner',
    {
      ...chat,
      clientId: ctx.identity.clientId,
      leadId: ctx.identity.leadId,
      anchorTgMessageId: ask.anchorTgMessageId,
      burstSeenAt: ask.burstSeenAt,
      runId: ask.runId,
    },
    { question: CONCESSION_QUESTION, citedMessageIds: [citedMessageId], topic: 'other' },
  );
  if (!out.ok || out.status !== 'done' || typeof out.result.caseId !== 'string') {
    return { kind: 'failed', refusal: out.ok ? 'failed' : out.refusal === 'failed' ? (out.error ?? 'failed') : out.refusal };
  }
  const caseId = out.result.caseId;
  const { readCase } = await import('./cases');
  // The line itself complained: the act answered with the complaint, and a discount is not what is open there.
  if ((await readCase(caseId))?.kind !== 'question') return { kind: 'held' };
  const pcts = await readAgentDiscountButtons();
  await db
    .insert(agentConcessions)
    .values({ ...baseRow(q), status: 'asked', offeredPcts: pcts.join(','), caseId })
    .onConflictDoNothing();
  return { kind: 'asked', caseId, created: out.result.created === true };
}

function standingOutcome(row: ConcessionRow): ConcedeOutcome {
  return row.status === 'asked' && row.caseId ? { kind: 'asked', caseId: row.caseId, created: false } : { kind: 'decided' };
}

export interface CaseConcession {
  id: string;
  told: number;
  section: string | null;
  pcts: number[];
  status: ConcessionRow['status'];
  givenPct: number | null;
  newTotal: number | null;
}

/** The discount a case is about, for its card; null for every other case. */
export async function concessionOfCase(caseId: string): Promise<CaseConcession | null> {
  if (!(await agentMoneyReady())) return null;
  const rows = (await db.execute(sql`
    SELECT c.id::text, q.told_usd::text AS told, r.section, c.offered_pcts, c.status, c.given_pct::text AS pct, c.new_total_usd::text AS total
      FROM agent_concessions c
      JOIN agent_quotes q ON q.id = c.quote_id
      LEFT JOIN calc_requests r ON r.id = q.request_id
     WHERE c.case_id = ${caseId}::uuid
     ORDER BY c.created_at DESC LIMIT 1
  `)) as unknown as { id: string; told: string; section: string | null; offered_pcts: string | null; status: ConcessionRow['status']; pct: string | null; total: string | null }[];
  const r = [...rows][0];
  if (!r) return null;
  return {
    id: r.id,
    told: Number(r.told),
    section: r.section,
    pcts: discountButtonsOf(r.offered_pcts ?? '') ?? [],
    status: r.status,
    givenPct: r.pct === null ? null : Number(r.pct),
    newTotal: r.total === null ? null : Number(r.total),
  };
}
