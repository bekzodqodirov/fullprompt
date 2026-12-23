import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { clientNotices } from '@/modules/platform/db/schema';
import { getSetting } from '@/modules/platform/settings/service';
import { blockingDebtOf, clientBalanceUsd, debtBlocks, deferredBalanceUsd } from '../finance/service';
import { tripCoverageOn } from '../finance/unpriced';
import { NOTICE_ARRIVED } from './arrival';
import { hasLinkedChat } from './client-claims';

/**
 * «💳 To'lov» — what the customer owes, said ONCE per truck when the cargo is
 * ready (the owner's 25 b of 2026-11-20; docs/ai-toliq/qurish/STAGE-4-6.md
 * §6.4 P3). Never a reminder: nothing here repeats.
 *
 * ONE message, two doors, never both:
 *
 *  - the arrival push carries the line when the price is already known. The
 *    twin row below is written BEFORE the arrival settles `sent`, and door two
 *    asks for a `sent` arrival — so there is no moment at which both can speak;
 *  - a price typed after that push claims a message of its own
 *    (`claimReadyAmount`, from the truck-price writer).
 *
 * The fence is `client_notices`' own unique key: (client, this kind, the truck).
 */
export const NOTICE_READY_AMOUNT = 'ready_amount';

/**
 * How long a late price waits before the customer hears it. The accountant
 * corrects a mistyped price by voiding it and writing it again within minutes,
 * and the amount is read when the message is SENT.
 */
export const READY_AMOUNT_WINDOW_MINUTES = 10;

export type ReadyAmount = { usd: number } | { usd: null; why: 'switched_off' | 'nothing_owed' | 'not_priced' };

/**
 * The amount to say about this client's cargo off this truck, or why not.
 *
 * It is the code's whole debt that is DUE — the counter's own figure, live
 * deferrals out — and not this truck's price: that is what they will be asked
 * for. While any of their cargo off the truck has no price it is `not_priced`:
 * an old $50 said beside unpriced cargo reads as the bill for it, and would
 * use up the one time the real one may be said.
 */
export async function readyAmountFor(clientId: string, batchId: string): Promise<ReadyAmount> {
  if (!(await getSetting('client_ready_amount'))) return { usd: null, why: 'switched_off' };
  const [balance, deferred] = await Promise.all([clientBalanceUsd(clientId), deferredBalanceUsd(clientId)]);
  if (!debtBlocks(balance, deferred)) return { usd: null, why: 'nothing_owed' };
  if ((await tripCoverageOn(db, batchId)).unpriced.has(clientId)) return { usd: null, why: 'not_priced' };
  return { usd: blockingDebtOf(balance, deferred) };
}

/** Said already, or on its way — a second wave of unloading must not repeat it. */
export async function readyAmountSpoken(clientId: string, batchId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: clientNotices.id })
    .from(clientNotices)
    .where(
      and(
        eq(clientNotices.clientId, clientId),
        eq(clientNotices.kind, NOTICE_READY_AMOUNT),
        eq(clientNotices.refType, 'batch'),
        eq(clientNotices.refId, batchId),
        inArray(clientNotices.status, ['pending', 'sending', 'sent']),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** The arrival push carried the amount: the truck's one time is used up. */
export async function markReadyAmountTold(clientId: string, batchId: string): Promise<void> {
  const now = new Date();
  await db
    .insert(clientNotices)
    .values({
      clientId,
      kind: NOTICE_READY_AMOUNT,
      refType: 'batch',
      refId: batchId,
      status: 'sent',
      sendAfter: now,
      sentAt: now,
      // The staff half of this table is the arrival's alone (client-claims.ts).
      staffNotifiedAt: now,
    })
    .onConflictDoUpdate({
      target: [clientNotices.clientId, clientNotices.kind, clientNotices.refType, clientNotices.refId],
      set: { status: 'sent', sentAt: now, lastError: null },
      // An earlier claim that never reached the customer said nothing.
      setWhere: sql`${clientNotices.status} IN ('skipped', 'failed')`,
    });
}

/**
 * Door two: the price came after the arrival was told. Asked on the POOL, so
 * only ever after the writer's own commit. A row that was SKIPPED said nothing
 * (the first price was voided before it went), so a corrected price takes it
 * again; anything said or on its way is left alone.
 */
export async function claimReadyAmount(clientId: string, batchId: string): Promise<boolean> {
  if (!(await getSetting('client_ready_amount'))) return false;
  const [arrival] = await db
    .select({ id: clientNotices.id })
    .from(clientNotices)
    .where(
      and(
        eq(clientNotices.clientId, clientId),
        eq(clientNotices.kind, NOTICE_ARRIVED),
        eq(clientNotices.refType, 'batch'),
        eq(clientNotices.refId, batchId),
        // Not yet told (or told again soon): the arrival push says it itself.
        eq(clientNotices.status, 'sent'),
      ),
    )
    .limit(1);
  if (!arrival || !(await hasLinkedChat(db, clientId))) return false;
  if ((await readyAmountFor(clientId, batchId)).usd === null) return false;
  const now = new Date();
  const sendAfter = new Date(now.getTime() + READY_AMOUNT_WINDOW_MINUTES * 60_000);
  const rows = await db
    .insert(clientNotices)
    .values({ clientId, kind: NOTICE_READY_AMOUNT, refType: 'batch', refId: batchId, sendAfter, staffNotifiedAt: now })
    .onConflictDoUpdate({
      target: [clientNotices.clientId, clientNotices.kind, clientNotices.refType, clientNotices.refId],
      set: { status: 'pending', sendAfter, attempts: 0, lastError: null, claimedAt: null },
      setWhere: sql`${clientNotices.status} = 'skipped'`,
    })
    .returning({ id: clientNotices.id });
  return rows.length > 0;
}
