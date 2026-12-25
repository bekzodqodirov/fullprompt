import { and, eq, inArray, sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db, type Tx } from '../../platform/db/client';
import { agentSignals, clients, receipts } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { tashkentDay } from '../../platform/time/tashkent';
import { agentToliq1aReady } from '../agent/config';
import { designatedRows } from '../agent/designations';
import { sendSignal } from '../agent/signals';
import { seatCounting } from './seat-mode';

/**
 * «AI mijozini xodimga topshirish» — the client an AI won passes to a person (his 31 c; stage 5 P5).
 *
 * Two doors, one write (`handClientInTx`):
 *  - the ownership choice `handover`: at a confirmed prixod of a client whose seller is still the AI's seat, the
 *    client goes to the next person on «AI mijozlari kimga beriladi», by rota;
 *  - «Katta mijoz» (`agent/big-customer.ts`): the supervisor's own tap.
 *
 * The cargo that has already come KEEPS the seat's stamp. A stamp is a fact of the day it came, and his 2a of
 * 2026-09-29 says a move from A to B leaves A's cargo with A — so nothing here calls `stampUnattributedCargo`, which
 * answers another question («his first seller was named late»), and the seat is never «nobody». Pinned by
 * `tests/unit/manager-stamp-wire.test.ts`, which counts this file as the one writer that must not restamp.
 *
 * Who receives is read as the topic's OWN rows (`designatedRows`, never `designated()`): becoming a customer's seller
 * is a right, not a message, so an empty topic hands to nobody — the client stays the seat's, and the pair is told
 * once a day that the list is empty.
 */

export type HandResult = 'handed' | 'not_seats';

/** `clients.sales_manager_id`: seat → person, compare-and-set, audited. The caller's transaction. */
export async function handClientInTx(
  tx: Tx,
  input: { clientId: string; seatId: string; toId: string },
  ctx: AuditContext,
): Promise<{ result: HandResult; code?: string }> {
  const [moved] = await tx
    .update(clients)
    .set({ salesManagerId: input.toId, updatedAt: new Date() })
    .where(and(eq(clients.id, input.clientId), eq(clients.salesManagerId, input.seatId)))
    .returning({ code: clients.clientCode });
  if (!moved) return { result: 'not_seats' };
  await writeAudit(tx, ctx, {
    entityType: 'client',
    entityId: input.clientId,
    action: 'update',
    before: { salesManagerId: input.seatId },
    after: { salesManagerId: input.toId },
  });
  return { result: 'handed', code: moved.code };
}

export interface RotaPlace {
  userId: string;
  rank: number;
  /** How many AI clients this person has been handed, ever. */
  handed: number;
  /** When the last one was (epoch ms), or null. */
  last: number | null;
}

/** Pure: whose turn it is — fewest handed, then the longest since the last one (never = longest), then rank. */
export function nextInRota(places: readonly RotaPlace[]): string | null {
  const order = [...places].sort(
    (a, b) => a.handed - b.handed || (a.last ?? -Infinity) - (b.last ?? -Infinity) || a.rank - b.rank,
  );
  return order[0]?.userId ?? null;
}

/** The rota's ledger is the hand-overs themselves (`agent_signals`, topic `handover_seller`, `facts.to`). */
async function rotaIn(tx: Tx, seatIds: readonly string[]): Promise<RotaPlace[]> {
  const rows = (await designatedRows('handover_seller', tx)).filter((row) => !seatIds.includes(row.userId));
  if (rows.length === 0) return [];
  const done = (await tx.execute(sql`
    SELECT facts->>'to' AS to_id, count(*)::int AS n, extract(epoch FROM max(created_at))::float8 * 1000 AS last
      FROM agent_signals
     WHERE topic = 'handover_seller' AND facts->>'to' IS NOT NULL
     GROUP BY 1`)) as unknown as { to_id: string; n: number; last: number }[];
  const by = new Map([...done].map((row) => [row.to_id, row]));
  return rows.map((row) => ({
    userId: row.userId,
    rank: row.rank,
    handed: Number(by.get(row.userId)?.n ?? 0),
    last: by.has(row.userId) ? Number(by.get(row.userId)!.last) : null,
  }));
}

/** The client's card as a link a Telegram line carries (its own last line → «↗️ Ochish»). */
export function clientCardUrl(clientId: string): string {
  return `${(process.env.APP_URL ?? '').replace(/\/$/u, '')}/admin/clients/${clientId}`;
}

/** What the person who received the client reads. No money: the same line goes to whoever the topic names. */
export function handedText(code: string, clientId: string): string {
  return `🤝 ${code} mijozi endi sizniki\nUni AI olib kelgan. Bundan keyingi yuklari sizning hisobingizga yoziladi.\n${clientCardUrl(clientId)}`;
}

export type HandoverOutcome = 'off' | 'not_seats' | 'nobody' | 'already' | 'handed';

/**
 * Heard from every `ReceiptConfirmed` (the event drain, beside the celebration). Cheap first: under any choice but
 * `handover` this is two small reads. A replayed event finds its own ledger row and moves nothing — also after
 * somebody gave the client back to the seat by hand.
 */
export async function handOverOnReceipt(event: { payload: Record<string, unknown> }): Promise<HandoverOutcome> {
  const receiptId = typeof event.payload.receiptId === 'string' ? event.payload.receiptId : null;
  if (!receiptId) return 'off';
  const counting = await seatCounting();
  if (counting.ownership !== 'handover' || counting.seatIds.length === 0) return 'off';
  if (!(await agentToliq1aReady())) return 'off';
  // The client as the prixod carries him NOW: an event is processed minutes later, and a corrected client is his.
  const [row] = await db
    .select({ clientId: clients.id, seatId: clients.salesManagerId })
    .from(receipts)
    .innerJoin(clients, eq(clients.id, receipts.clientId))
    .where(and(eq(receipts.id, receiptId), eq(receipts.status, 'confirmed'), inArray(clients.salesManagerId, [...counting.seatIds])));
  if (!row?.seatId) return 'not_seats';
  // The number that won him, which after a move is not the one the AI speaks from: the hand-over is a
  // compare-and-set on the card, so it must name the row the card names.
  const seatId = row.seatId;

  const outcome = await db.transaction(async (tx): Promise<HandoverOutcome> => {
    // One hand-over at a time, or two prixods in one minute both go to the same «fewest».
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('agent_handover'))`);
    const to = nextInRota(await rotaIn(tx, counting.seatIds));
    if (to === null) return 'nobody';
    const claim = await tx
      .insert(agentSignals)
      .values({
        topic: 'handover_seller',
        managerUserId: seatId,
        peerId: 0n,
        clientId: row.clientId,
        facts: { to, receiptId },
        dedupeKey: `handover:${row.clientId}:${receiptId}`,
      })
      .onConflictDoNothing({ target: agentSignals.dedupeKey })
      .returning({ id: agentSignals.id });
    if (claim.length === 0) return 'already';
    const moved = await handClientInTx(tx, { clientId: row.clientId, seatId, toId: to }, { actorId: null });
    if (moved.result !== 'handed') {
      // Somebody moved him between the read and here: the rota must not count a hand-over that did not happen.
      await tx.delete(agentSignals).where(eq(agentSignals.id, claim[0]!.id));
      return 'not_seats';
    }
    await queueStaffTelegram(tx, {
      userIds: [to],
      type: 'AgentSignal',
      text: handedText(moved.code!, row.clientId),
      extra: { managerUserId: seatId, peerId: '0' },
    });
    return 'handed';
  });
  if (outcome === 'handed') await kickTelegramDrain();
  if (outcome === 'nobody') await tellEmpty(seatId);
  return outcome;
}

/** «The list is empty» — to the pair (`designated()`'s own fallback for a topic with no rows), once a day. */
async function tellEmpty(seatId: string): Promise<void> {
  logger.info('[staff] an AI client stays the seat’s — nobody is on «AI mijozlari kimga beriladi»');
  await sendSignal(
    {
      topic: 'handover_seller',
      managerUserId: seatId,
      peerId: 0n,
      leadId: null,
      clientId: null,
      facts: { empty: true },
      dedupeKey: `handover_empty:${tashkentDay()}`,
    },
    () =>
      '🤝 AI mijozini topshirishga odam tanlanmagan\nMijoz hozircha AIda qoldi. «Kim javob beradi» bo‘limida «AI mijozlari kimga beriladi» ro‘yxatini to‘ldiring.',
  );
}
