import { and, desc, eq, inArray, isNotNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { db, type Db } from '../../platform/db/client';
import { agentConcessions, agentQuotes, calcOffers } from '../../platform/db/schema';
import { agentQuotesReady } from './config';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Handle = Db | Tx;

/**
 * The prices the AI TOLD (0164, stage 4): the ledger's one writer and one reader.
 *
 * A row is written when the figure REACHED the customer, never when it was drafted, by the after-send job — so it is a
 * fact about a conversation and not a wish. It carries no floor and no cost: everything here was said to a customer,
 * and whoever may read a client price on a card may read all of it (law 4; `tests/unit/agent-quote-sight.test.ts`).
 */

export type QuoteKind = 'table' | 'avia' | 'calc' | 'owner';
export type QuoteCard = { type: 'lead' | 'deal'; id: string };

export type ToldQuote = {
  managerUserId: string;
  peerId: bigint;
  draftId: string;
  outboxId: string | null;
  kind: QuoteKind;
  card: QuoteCard | null;
  requestId: string | null;
  offerId: string | null;
  toldUsd: number;
  rateUsd: number | null;
  unit: 'm3' | 'kg' | null;
  kg: number | null;
  m3: number | null;
  zone: string | null;
  originPlace: string | null;
  toldAt: Date;
  validUntil: Date;
  /** Every request of the same calculation chain: a corrected calculation's price replaces its predecessor's. */
  chainRequestIds?: string[];
};

/** Half a cent: the ledger's own idea of «the same money». */
export function sameTold(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005;
}

const DAY_MS = 86_400_000;
const TASHKENT_OFFSET_MS = 5 * 3_600_000;

/** The last instant of a Tashkent calendar day (`YYYY-MM-DD`): a price good «through 31.12» holds that whole day. */
export function endOfTashkentDay(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - TASHKENT_OFFSET_MS + DAY_MS - 1);
}

/** Until when a price from the table or for a flight holds: N days, and never past the day its own list ends. */
export function estimateValidUntil(toldAt: Date, days: number, listEndsOn: string | null): Date {
  const byDays = new Date(toldAt.getTime() + days * DAY_MS);
  if (listEndsOn === null) return byDays;
  const end = endOfTashkentDay(listEndsOn);
  return end < byDays ? end : byDays;
}

/** What replaces what: a table price a table price, a flight price a flight price, a calculation's price its chain's. */
function sameSubject(quote: ToldQuote): SQL {
  if (quote.kind === 'table' || quote.kind === 'avia') return eq(agentQuotes.kind, quote.kind);
  const chain = [...new Set([...(quote.chainRequestIds ?? []), ...(quote.requestId ? [quote.requestId] : [])])];
  const kinds = inArray(agentQuotes.kind, ['calc', 'owner']);
  return chain.length === 0 ? and(kinds, sql`false`)! : and(kinds, inArray(agentQuotes.requestId, chain))!;
}

/**
 * Remember one told price. Idempotent (the once-index), so a retried after-send job writes nothing twice. The
 * customer's earlier standing price for the same thing becomes «superseded» — never a price of the SAME reply: a reply
 * that says two table prices told two, and both stand.
 */
export async function recordToldQuote(quote: ToldQuote): Promise<{ id: string; fresh: boolean } | null> {
  if (!(await agentQuotesReady())) return null;
  if (!(quote.toldUsd > 0) || !Number.isFinite(quote.toldUsd)) return null;
  return db.transaction(async (tx) => {
    const mine = and(eq(agentQuotes.managerUserId, quote.managerUserId), eq(agentQuotes.peerId, quote.peerId))!;
    const [before] = await tx
      .select({ id: agentQuotes.id })
      .from(agentQuotes)
      .where(
        and(
          mine,
          eq(agentQuotes.status, 'told'),
          sameSubject(quote),
          sql`${agentQuotes.draftId} IS DISTINCT FROM ${quote.draftId}::uuid`,
          // A late job of an OLDER reply must not retire what was said after it.
          sql`${agentQuotes.toldAt} <= ${quote.toldAt.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(desc(agentQuotes.toldAt), desc(agentQuotes.id))
      .limit(1);
    const [row] = await tx
      .insert(agentQuotes)
      .values({
        managerUserId: quote.managerUserId,
        peerId: quote.peerId,
        draftId: quote.draftId,
        outboxId: quote.outboxId,
        kind: quote.kind,
        entityType: quote.card?.type ?? null,
        entityId: quote.card?.id ?? null,
        requestId: quote.requestId,
        offerId: quote.offerId,
        toldUsd: quote.toldUsd.toFixed(2),
        rateUsd: quote.rateUsd === null ? null : quote.rateUsd.toFixed(4),
        unit: quote.unit,
        kg: quote.kg === null ? null : quote.kg.toFixed(3),
        m3: quote.m3 === null ? null : quote.m3.toFixed(4),
        zone: quote.zone,
        originPlace: quote.originPlace,
        toldAt: quote.toldAt,
        validUntil: quote.validUntil,
        supersedesId: before?.id ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: agentQuotes.id });
    if (!row) {
      const [standing] = await tx
        .select({ id: agentQuotes.id })
        .from(agentQuotes)
        .where(
          and(
            eq(agentQuotes.draftId, quote.draftId),
            eq(agentQuotes.kind, quote.kind),
            eq(agentQuotes.toldUsd, quote.toldUsd.toFixed(2)),
            quote.requestId === null ? sql`${agentQuotes.requestId} IS NULL` : eq(agentQuotes.requestId, quote.requestId),
          ),
        )
        .orderBy(desc(agentQuotes.id))
        .limit(1);
      return standing ? { id: standing.id, fresh: false } : null;
    }
    if (before) {
      await tx
        .update(agentQuotes)
        .set({ status: 'superseded' })
        .where(
          and(
            mine,
            eq(agentQuotes.status, 'told'),
            sameSubject(quote),
            sql`${agentQuotes.draftId} IS DISTINCT FROM ${quote.draftId}::uuid`,
            sql`${agentQuotes.toldAt} <= ${quote.toldAt.toISOString()}::timestamptz`,
            ne(agentQuotes.id, row.id),
          ),
        );
    }
    return { id: row.id, fresh: true };
  });
}

/** What became of the told price on its card: written, or why not (the card block's own words). */
export async function settleQuoteCard(
  quoteId: string,
  /** `offerId` — the offer that carried it, when that is known only now. */
  outcome: ({ written: true } | { skip: string }) & { offerId?: string | null },
  /** The card write's own transaction, so the price and «the machine wrote it» are one commit. */
  handle: Handle = db,
): Promise<void> {
  await handle
    .update(agentQuotes)
    .set({
      ...('written' in outcome ? { cardWritten: true, cardSkip: null } : { cardWritten: false, cardSkip: outcome.skip }),
      ...(outcome.offerId ? { offerId: outcome.offerId } : {}),
    })
    .where(eq(agentQuotes.id, quoteId));
}

export type QuoteRow = {
  id: string;
  managerUserId: string;
  peerId: bigint;
  /** The reply that said it; null once that draft is gone. */
  draftId: string | null;
  kind: QuoteKind;
  status: 'told' | 'superseded' | 'honoured' | 'corrected' | 'withdrawn';
  requestId: string | null;
  offerId: string | null;
  toldUsd: number;
  rateUsd: number | null;
  unit: 'm3' | 'kg' | null;
  kg: number | null;
  m3: number | null;
  originPlace: string | null;
  toldAt: Date;
  validUntil: Date;
  cardWritten: boolean;
  cardSkip: string | null;
  /** The lead or deal the price belongs to; null when no card is known. */
  card: QuoteCard | null;
};

const num = (value: string | null): number | null => (value === null ? null : Number(value));

async function rowsWhere(handle: Handle, where: SQL, limit: number): Promise<QuoteRow[]> {
  const rows = await handle
    .select()
    .from(agentQuotes)
    .where(where)
    .orderBy(desc(agentQuotes.toldAt), desc(agentQuotes.id))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    managerUserId: r.managerUserId,
    peerId: r.peerId,
    draftId: r.draftId,
    kind: r.kind,
    status: r.status,
    requestId: r.requestId,
    offerId: r.offerId,
    toldUsd: Number(r.toldUsd),
    rateUsd: num(r.rateUsd),
    unit: r.unit,
    kg: num(r.kg),
    m3: num(r.m3),
    originPlace: r.originPlace,
    toldAt: r.toldAt,
    validUntil: r.validUntil,
    cardWritten: r.cardWritten,
    cardSkip: r.cardSkip,
    card: r.entityType !== null && r.entityId !== null ? { type: r.entityType, id: r.entityId } : null,
  }));
}

/** Is the told price past the day it stood until? */
export function quoteExpired(q: Pick<QuoteRow, 'validUntil'>, now: Date = new Date()): boolean {
  return q.validUntil.getTime() < now.getTime();
}

/** The card's own list, newest first — the lead and deal cards' «🤖 AI aytgan narx». */
export async function quotesForCard(card: QuoteCard, limit = 6): Promise<QuoteRow[]> {
  if (!(await agentQuotesReady())) return [];
  const rows = await rowsWhere(db, and(eq(agentQuotes.entityType, card.type), eq(agentQuotes.entityId, card.id))!, limit);
  // A price that waited for an approver reaches the card at the approval (`releaseOffer`), long after this row settled.
  const waiting = rows.flatMap((r) => (!r.cardWritten && r.offerId !== null ? [r.offerId] : []));
  if (waiting.length === 0) return rows;
  const approved = new Set(
    (await db.select({ id: calcOffers.id }).from(calcOffers).where(and(inArray(calcOffers.id, waiting), isNotNull(calcOffers.approvedAt)))).map((o) => o.id),
  );
  return rows.map((r) => (r.offerId !== null && approved.has(r.offerId) ? { ...r, cardWritten: true, cardSkip: null } : r));
}

/**
 * The machine's newest price ON this card, or null: what the card's writer compares the stored figure with. A stored
 * figure that is not this one was typed by a person, and a person's price is never overwritten.
 */
export async function lastWrittenOnCard(handle: Handle, card: QuoteCard): Promise<QuoteRow | null> {
  const [row] = await rowsWhere(
    handle,
    and(eq(agentQuotes.entityType, card.type), eq(agentQuotes.entityId, card.id), eq(agentQuotes.cardWritten, true))!,
    1,
  );
  return row ?? null;
}

/** The price a person or the VED gave and this chat was told, still standing, for one calculation chain (P4). */
export async function standingCustomerQuote(
  chat: { managerUserId: string; peerId: bigint },
  requestIds: string[],
): Promise<QuoteRow | null> {
  if (requestIds.length === 0 || !(await agentQuotesReady())) return null;
  const [row] = await rowsWhere(
    db,
    and(
      eq(agentQuotes.managerUserId, chat.managerUserId),
      eq(agentQuotes.peerId, chat.peerId),
      inArray(agentQuotes.kind, ['calc', 'owner']),
      or(eq(agentQuotes.status, 'told'), eq(agentQuotes.status, 'honoured'))!,
      inArray(agentQuotes.requestId, requestIds),
    )!,
    1,
  );
  return row ?? null;
}

/**
 * The price this chat stands on now, whoever gave it: what a customer who asks for less is asking about. A flight
 * price is left out — it is per kilogram and his alone (K32) — and so is one past its day.
 */
export async function standingQuoteFor(
  chat: { managerUserId: string; peerId: bigint },
  now: Date = new Date(),
): Promise<QuoteRow | null> {
  if (!(await agentQuotesReady())) return null;
  const [row] = await rowsWhere(
    db,
    and(
      eq(agentQuotes.managerUserId, chat.managerUserId),
      eq(agentQuotes.peerId, chat.peerId),
      inArray(agentQuotes.kind, ['calc', 'owner', 'table']),
      or(eq(agentQuotes.status, 'told'), eq(agentQuotes.status, 'honoured'))!,
    )!,
    1,
  );
  return row && !quoteExpired(row, now) ? row : null;
}

export async function quoteById(id: string): Promise<QuoteRow | null> {
  if (!(await agentQuotesReady())) return null;
  return (await rowsWhere(db, eq(agentQuotes.id, id), 1))[0] ?? null;
}

/**
 * The told price is KEPT over a newer calculation. The row moves to that calculation's request: `calc_price` answers
 * the kept sum there and nowhere else, so a third calculation is compared against it afresh.
 */
export async function honourQuote(quoteId: string, requestId: string): Promise<void> {
  await db.update(agentQuotes).set({ status: 'honoured', requestId }).where(eq(agentQuotes.id, quoteId));
}

export async function markQuote(quoteId: string, status: 'honoured' | 'corrected' | 'withdrawn'): Promise<void> {
  await db.update(agentQuotes).set({ status }).where(eq(agentQuotes.id, quoteId));
}

/**
 * The told price against the new one (his answer: up to $50 the company keeps its word). In whole CENTS, so the
 * boundary is the number he typed and not a floating-point neighbour of it.
 */
export function toldLowVerdict(input: { told: number; now: number; keepUsd: number }): 'same' | 'lower' | 'honour' | 'correct' {
  const diff = Math.round(input.now * 100) - Math.round(input.told * 100);
  if (diff === 0) return 'same';
  if (diff < 0) return 'lower';
  return diff <= Math.round(input.keepUsd * 100) ? 'honour' : 'correct';
}

/**
 * A won lead's told prices follow it: a price of a calculation goes where that calculation went, and everything else —
 * a table price, a flight price — belongs to the deal the win opened. Called inside `winLead`'s transaction, after the
 * calculations moved; the caller read the probe on the pool.
 */
export async function rekeyLeadQuotesTx(
  tx: Tx,
  leadId: string,
  routes: { dealId: string; requestIds: string[] }[],
  mainDealId: string,
): Promise<void> {
  const onLead = and(eq(agentQuotes.entityType, 'lead'), eq(agentQuotes.entityId, leadId))!;
  for (const route of routes) {
    if (route.requestIds.length === 0) continue;
    await tx
      .update(agentQuotes)
      .set({ entityType: 'deal', entityId: route.dealId })
      .where(and(onLead, inArray(agentQuotes.requestId, route.requestIds)));
  }
  await tx.update(agentQuotes).set({ entityType: 'deal', entityId: mainDealId }).where(onLead);
}

/**
 * A won lead's concessions follow the price they lowered (stage 6 P1): «once per deal» would otherwise begin again
 * the moment the lead is won. Inside the same transaction, BEFORE the quotes move; the caller read the probe on the pool.
 */
export async function rekeyLeadConcessionsTx(
  tx: Tx,
  leadId: string,
  routes: { dealId: string; requestIds: string[] }[],
  mainDealId: string,
): Promise<void> {
  const onLead = and(eq(agentConcessions.entityType, 'lead'), eq(agentConcessions.entityId, leadId))!;
  for (const route of routes) {
    if (route.requestIds.length === 0) continue;
    await tx
      .update(agentConcessions)
      .set({ entityType: 'deal', entityId: route.dealId })
      .where(
        and(
          onLead,
          inArray(
            agentConcessions.quoteId,
            tx.select({ id: agentQuotes.id }).from(agentQuotes).where(inArray(agentQuotes.requestId, route.requestIds)),
          ),
        ),
      );
  }
  await tx.update(agentConcessions).set({ entityType: 'deal', entityId: mainDealId }).where(onLead);
}
