import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentConcessions, agentDrafts, agentOutbox } from '@/modules/platform/db/schema';
import { writeAudit } from '@/modules/platform/audit/service';
import { discountButtonsOf, readAgentDiscountButtons } from '@/modules/platform/settings/service';
import { agentMoneyReady } from './config';
import { concessionOf, concessionRoom } from './calc-markup';
import { CONCESSION_QUESTION } from './money-asks';
import { quoteById, standingQuoteFor, type QuoteRow } from './quotes';
import type { AgentContext } from './context';

/**
 * A customer asks for a discount (stage 6 P1, his 23 c). The machine gives one by itself ONLY out of HIS markup over a
 * calculation the VED answered, once per deal, half of it (`CONCESSION_SHARE_PCT`), and never under the VED's figure —
 * the arithmetic is `calc-markup.ts`. Everything else — a price off the tariff table, a price a person typed, no markup, a
 * colleague's customer — is a question to a person, whose percent buttons are `concession-press.ts`.
 *
 * What the model is told holds neither the room nor the VED's figure: only the new client price, or that a person was asked.
 */

/** How much of the room one discount takes (plan §6, question 60 ⭐): half, and there is no second one. */
export const CONCESSION_SHARE_PCT = 50;

/** The question's words. No figure ever: a case refuses money, and the price is drawn for whoever may see it. */
export { CONCESSION_QUESTION };

export type ConcessionRow = typeof agentConcessions.$inferSelect;

export type ConcedeOutcome =
  | { kind: 'no_quote' }
  /** Out of his markup: the chat's price for this calculation is the new one from now on. */
  | { kind: 'given'; requestId: string }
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

/** Did a person's question about this deal's discount end without a percent? Then the next one is a person's as well. */
async function askedBefore(q: QuoteRow): Promise<boolean> {
  const [row] = await db
    .select({ id: agentConcessions.id })
    .from(agentConcessions)
    .where(and(eq(agentConcessions.status, 'expired'), eq(agentConcessions.via, 'card'), sameDeal(q)))
    .limit(1);
  return row !== undefined;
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
  } else if (row.status === 'given' && row.via === 'card') {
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

/** Is there anything of his markup to give — and if so, given. Null: this one is a person's. */
async function giveFromMarkup(q: QuoteRow, now: Date): Promise<ConcedeOutcome | null> {
  // Only the machine's own quote of a VED answer; a tariff price and a person's figure are never the machine's to lower.
  if (q.kind !== 'calc' || !q.requestId) return null;
  const { storedRights } = await import('./rights');
  const position = (await storedRights()).get('give_discount') ?? 'sorab';
  if (position !== 'ozi' && position !== 'nazoratda') return null;
  const { concessionBaseFor } = await import('./calc-price');
  // Re-priced now, by the same reader every machine price goes through: a discount the VED gave, a person's newer offer, a
  // recalculation, his own 💵 — each refuses there, and then a person decides.
  const base = await concessionBaseFor({ managerUserId: q.managerUserId, peerId: q.peerId, requestId: q.requestId, now });
  if (!base.ok || base.rule.kind === 'none' || base.mark.total !== q.toldUsd) return null;
  const give = concessionOf(concessionRoom({ baseCents: base.baseCents, rule: base.rule }), CONCESSION_SHARE_PCT);
  if (give === null) return null;
  const total = base.mark.total - Number(give);
  const done = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(agentConcessions)
      .values({
        ...baseRow(q),
        via: 'markup',
        status: 'given',
        givenUsd: give.toString(),
        newTotalUsd: String(total),
        decidedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return false;
    await writeAudit(tx, { actorId: null }, {
      entityType: 'agent_concession',
      entityId: row.id,
      action: 'create',
      after: { via: 'markup', told: q.toldUsd, given: Number(give), total, requestId: q.requestId },
    });
    return true;
  });
  return done ? { kind: 'given', requestId: q.requestId } : null;
}

/** `concede` — the whole decision. */
export async function requestConcession(
  ctx: AgentContext,
  ask: { anchorTgMessageId: bigint; burstSeenAt: Date | null; runId: string | null },
  citedMessageId: string,
  /** The cited line itself asks to pay less (`asksDiscount`). Without it a person decides, whatever the markup holds. */
  asked: boolean,
  now: Date = new Date(),
): Promise<ConcedeOutcome> {
  if (!(await agentMoneyReady())) return { kind: 'failed', refusal: 'failed' };
  const chat = { managerUserId: ctx.managerUserId, peerId: ctx.peerId };
  const { openComplaintOf } = await import('./cases');
  if (await openComplaintOf(chat)) return { kind: 'held' };
  const q = await standingQuoteFor(chat, now);
  if (!q) return { kind: 'no_quote' };

  const standing = await concessionFor(q);
  if (standing && !(await releaseSpent(standing))) return standingOutcome(standing, q);

  const { colleagueOf } = await import('./colleague-client');
  const colleague = await colleagueOf(ctx.identity, ctx.managerUserId);
  // A person was asked about this deal before and gave no percent: his own words («yo‘q») are not the machine's to undo.
  if (!colleague && asked && !(await askedBefore(q))) {
    const given = await giveFromMarkup(q, now);
    if (given) return given;
    // Two runs at once: the other one's row answers for both.
    const raced = await concessionFor(q);
    if (raced) return standingOutcome(raced, q);
  }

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
    .values({ ...baseRow(q), via: 'card', status: 'asked', offeredPcts: pcts.join(','), caseId })
    .onConflictDoNothing();
  return { kind: 'asked', caseId, created: out.result.created === true };
}

async function standingOutcome(row: ConcessionRow, q: QuoteRow): Promise<ConcedeOutcome> {
  if (row.status === 'asked' && row.caseId) return { kind: 'asked', caseId: row.caseId, created: false };
  if (row.status === 'given' && row.via === 'markup' && q.requestId) {
    // Still the calculation it was given on: the same answer again. On a newer one the deal has had its discount.
    if ((await quoteById(row.quoteId))?.requestId === q.requestId) return { kind: 'given', requestId: q.requestId };
  }
  return { kind: 'decided' };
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
