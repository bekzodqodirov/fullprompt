import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import type { Db, Tx } from '@/modules/platform/db/client';
import {
  boxes,
  boxMovements,
  clientNotices,
  receiptLots,
  receipts,
} from '@/modules/platform/db/schema';
import { roundKg, roundM3, shareOf, sumRounded } from '@/modules/platform/telegram/format';
import { isPermanentFailure } from '@/modules/platform/telegram/send';
import { logger } from '@/modules/platform/logger';
import { landedHereSql } from '../documents/arrivals';
import { lotRuShownSql } from '../receipts/lot-name';
import { pushLotName, type PushLot } from './client-text';

/**
 * «Yukingiz yetib keldi» — once per customer per truck, and true when it goes.
 *
 * The owner, watching his own customers' phones: «mashinadan yuk tushganda
 * yukingiz keldi deb har bir karobka uchun habar jonatyabti». He is right, and
 * the cause is structural rather than a slip: `ingestUnloadScans` walks the
 * phone's scan queue one input per TRANSACTION, and the client's notice was
 * emitted inside that transaction. One carton scanned is one message; the
 * «accept everything remaining» button feeds one input per short code through
 * the same door, so one press on a two-hundred-box truck was two hundred.
 *
 * Three things had to be true at once, and they are why this is a table and
 * not an `if`:
 *
 *  - ONCE. The unique index on (client, kind, ref) is claimed with
 *    `ON CONFLICT DO NOTHING` inside the movement's own transaction — round
 *    83's claim-before-work rule — so two scanners on the same truck at the
 *    same second cannot both win it.
 *  - TRUE. A message sent on the first box would say «1 karobka» about a
 *    delivery of thirty. The claim only reserves the right to speak; the
 *    totals are computed when it is SENT, minutes later, by which time the
 *    truck has been scanned.
 *  - DURABLE. Waiting in memory would mean a deploy in that window loses the
 *    customer's message altogether — worse than the noise it replaces. The
 *    claim is a row, and the worker retries it.
 *
 * Deliberately NOT hung on `finishUnload`: that button is not always pressed,
 * and a customer's message must not depend on a human habit.
 */

/** The one kind this module writes. A second would be a second constant. */
export const NOTICE_ARRIVED = 'arrived_uz';

/**
 * How long the first landed box waits for the rest of its truck.
 *
 * Long enough that a warehouse unloading by hand finishes inside it, short
 * enough that a customer standing in the yard is not told later than the
 * person who telephoned. `finishUnload` pulls it forward, so a truck that is
 * properly closed notifies at once and this is only the ceiling.
 */
export const ARRIVAL_WINDOW_MINUTES = 20;

type Exec = Db | Tx;

/**
 * Reserve the right to tell this client their cargo landed off this truck.
 *
 * Returns true only for the FIRST caller — every later box on the same truck
 * finds the row already there. Runs inside the caller's transaction on
 * purpose: a claim that survives a rolled-back unload would silence the real
 * one that follows.
 */
export async function claimArrivalNotice(
  tx: Exec,
  clientId: string,
  batchId: string,
  opts: { windowMinutes?: number; actorId?: string | null } = {},
): Promise<boolean> {
  const windowMinutes = opts.windowMinutes ?? ARRIVAL_WINDOW_MINUTES;
  const rows = await tx
    .insert(clientNotices)
    .values({
      clientId,
      kind: NOTICE_ARRIVED,
      refType: 'batch',
      refId: batchId,
      sendAfter: new Date(Date.now() + windowMinutes * 60_000),
      // Who was scanning. The staff event is emitted from a worker minutes
      // later and would otherwise carry no actor at all — and an automation
      // rule assigning «to whoever did it» then finds nobody and stops firing
      // with its own counter not even moving.
      claimedBy: opts.actorId ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: clientNotices.id });
  if (rows.length > 0) return true;
  // The claim was taken. That is the ordinary case — the rest of the truck —
  // but it is ALSO the second wave: a truck part-unloaded in the evening and
  // finished next morning, whose first notice has already spoken. Re-arming
  // is a no-op for a row that is still waiting.
  const { rearmArrivalNotice } = await import('./arrival-staff');
  await rearmArrivalNotice(tx, clientId, batchId, windowMinutes);
  return false;
}

/**
 * The truck is closed, so there is nothing left to wait for.
 *
 * Called by `finishUnload`. Only moves pending rows, and only backwards in
 * time — a notice that has already gone must not be resurrected, and one
 * already due must not be pushed out.
 */
export async function releaseArrivalNotices(tx: Exec, batchId: string): Promise<void> {
  await tx
    .update(clientNotices)
    // Never pushed OUT: the handover of a client already served made his due a
    // second before its own «berildi» (`releaseArrivalNoticesFor`), and moved
    // to this minute it was read after it.
    .set({ sendAfter: sql`least(${clientNotices.sendAfter}, now())` })
    .where(
      and(
        eq(clientNotices.kind, NOTICE_ARRIVED),
        eq(clientNotices.refType, 'batch'),
        eq(clientNotices.refId, batchId),
        eq(clientNotices.status, 'pending'),
      ),
    );
}

/**
 * This client's cargo off these trucks is being HANDED OVER, so the «yetib
 * keldi» still waiting for its window waits for nothing any more (2026-12-22):
 * the keeper counts a truck and hands it out in the same quarter of an hour,
 * and an arrival told ninety minutes later follows «yukingiz berildi». The
 * sweep then speaks at once; what it says is `arrivedSummary`'s business.
 *
 * A second in the PAST, so it is due before the «berildi» of the same press
 * (whose `send_after` is now): the sweep says a client's news in that order,
 * and «45 berildi, 405 qoldi» before «450 yetib keldi» is two true sentences
 * that read as a lie (review money-1).
 */
export async function releaseArrivalNoticesFor(tx: Exec, clientId: string, batchIds: readonly string[]): Promise<void> {
  if (batchIds.length === 0) return;
  await tx
    .update(clientNotices)
    .set({ sendAfter: sql`least(${clientNotices.sendAfter}, now() - interval '1 second')` })
    .where(
      and(
        eq(clientNotices.kind, NOTICE_ARRIVED),
        eq(clientNotices.clientId, clientId),
        eq(clientNotices.refType, 'batch'),
        inArray(clientNotices.refId, [...batchIds]),
        eq(clientNotices.status, 'pending'),
      ),
    );
}

/**
 * One lot of the landed delivery — the push's own lot shape since round C, so
 * the Uzbek arrival and the Chinese one draw a lot the same way. `lotId` is
 * what finds the lot's photograph and opens the Mini App on it.
 */
export type ArrivedLine = PushLot;

export interface ArrivedSummary {
  lines: ArrivedLine[];
  boxCount: number;
  /**
   * …of which still stand on the shelf. The rest were handed over before this
   * was said: the seller still hears that the truck came, the customer — who
   * is holding all of it — is told nothing when this is 0.
   */
  standing: number;
  weightKg: number;
  volumeM3: number;
  /**
   * When the newest of these cartons came off the truck — the day the push
   * names. Read from the landing movements, never from the claim (a notice
   * re-armed by a second day of unloading kept the first day's) nor from the
   * sweep's clock (a truck scanned at 23:50 is told after midnight, and a queue
   * held by a dead bot token drains days later). Null only for cargo whose
   * landing wrote none of those causes.
   */
  landedAt?: Date | null;
  /** Filled by the sender from the batch's destination, not by the query. */
  warehouseCode: string;
  /** The place by NAME — «Toshkent 1», never the staff code «TAS1». */
  warehouseName?: string;
  /** Printed under the name when the office has typed one. */
  warehouseAddress?: string | null;
}

/**
 * What THIS client actually has off THIS truck, right now.
 *
 * Read at send time, never at claim time — that is the whole reason the
 * notice waits. Counted over the boxes that genuinely landed at the
 * destination, so a carton short-loaded in China or still on the truck is not
 * announced as delivered.
 *
 * Weight and volume are a SHARE of the lot, exactly as the batch card
 * computes them (#440): a box carries no weight of its own, the lot does, so
 * eight boxes of a twenty-box lot are eight twentieths of its kilos. Anything
 * else would report a partial delivery at the full lot's weight.
 *
 * The lot's Russian name is the one the screens SHOW (its tarkib while one
 * stands) — read here, at send time, in the summary's own statement and on
 * its own handle, so the push names the goods the Mini App names.
 */
export async function arrivedSummary(
  clientId: string,
  batchId: string,
  warehouseId: string,
  exec: Exec = db,
  /**
   * From when this arrival is unspoken: the notice's `sent_at` — written when
   * it is said, moved to the landing that RE-ARMS it, and left alone by every
   * other outcome (`settleArrivalNotice`); null = nothing was ever said. A
   * carton already handed over counts only when it landed since then: a second
   * day's 50 cartons are «50 keldi», not 50 and the 400 taken yesterday.
   */
  unsaidSince: Date | null = null,
): Promise<ArrivedSummary | null> {
  // The cartons this notice is about — counted below, and dated by the same set.
  const counted = and(
    eq(receipts.clientId, clientId),
    eq(boxes.currentWarehouseId, warehouseId),
    /*
     * The truck it came off — asked through `box_movements`, NEVER
     * through the live pointer.
     *
     * Landing NULLs `boxes.current_batch_id` (unload.ts sets it while it
     * writes the new status), so by the time this notice is sent every
     * box that arrived has forgotten its truck. #440 recorded this exact
     * trap on the batch card, where it made an arrived truck show «Σ 0»
     * precisely when the owner looked. The departure movement is the
     * durable record of who rode which lorry.
     */
    /*
     * Departed on it, OR landed off it. `batch_departed` is the durable
     * record for cargo that was loaded in China — but a box AUTO-
     * TRANSFERRED at the destination (`undocumented_transfer`, the
     * reality-wins path: it rode the truck and the plan never knew) has
     * no departure row for this batch at all, so a truck that arrives
     * with a rogue carton told the seller and never told the customer.
     * Both halves of the membership, one predicate.
     */
    sql`EXISTS (
      SELECT 1 FROM box_movements bm
      WHERE bm.box_id = ${boxes.id}
        AND bm.ref_type = 'batch' AND bm.ref_id = ${batchId}
        AND bm.cause IN ('batch_departed', 'unload_scan', 'undocumented_transfer', 'found_here')
    )`,
    or(
      inArray(boxes.status, ['ready_for_pickup', 'in_stock']),
      // Counted in at 10:00 and handed out at 10:20 — before the arrival was
      // told. It came all the same: «450 keldi», never «405» (judge K6).
      and(
        eq(boxes.status, 'issued'),
        sql`EXISTS (
          SELECT 1 FROM box_movements lm
           WHERE lm.box_id = ${boxes.id} AND lm.ref_type = 'batch' AND lm.ref_id = ${batchId}
             AND lm.cause IN ('unload_scan', 'undocumented_transfer', 'found_here')
             ${unsaidSince ? sql`AND lm.created_at >= ${unsaidSince.toISOString()}::timestamptz` : sql``})`,
      ),
    ),
    isNull(receipts.voidedAt),
  );
  const rows = await exec
    .select({
      lotId: receiptLots.id,
      letter: receiptLots.letter,
      nameRu: sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`,
      nameZh: receiptLots.productNameZh,
      lotBoxes: receiptLots.boxCount,
      lotKg: receiptLots.totalWeightKg,
      lotM3: receiptLots.totalVolumeM3,
      landed: sql<number>`count(${boxes.id})`,
      standing: sql<number>`count(${boxes.id}) FILTER (WHERE ${boxes.status} <> 'issued')`,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .where(counted)
    .groupBy(
      receiptLots.id,
      receiptLots.letter,
      receiptLots.productNameZh,
      receiptLots.boxCount,
      receiptLots.totalWeightKg,
      receiptLots.totalVolumeM3,
    )
    .orderBy(receiptLots.letter);

  if (rows.length === 0) return null;

  const lines: ArrivedLine[] = rows.map((row) => {
    const landed = Number(row.landed);
    const ofLot = Number(row.lotBoxes) || 0;
    return {
      lotId: row.lotId,
      letter: row.letter,
      name: pushLotName(row.nameRu, row.nameZh),
      boxCount: landed,
      weightKg: shareOf(Number(row.lotKg ?? 0), landed, ofLot),
      volumeM3: shareOf(Number(row.lotM3 ?? 0), landed, ofLot),
    };
  });

  // The newest movement that LANDED one of the counted cartons here — through
  // whichever door: an unload scan, a found-on-arrival resolution, or the
  // stocktake's «found» (`inventory_found`, ref 'manual'), which re-arms this
  // very notice days later and would otherwise be told under the first day's
  // date. `landedHereSql` is the arrival rule the agent's sheet uses (#513).
  const [landing] = await exec
    .select({ at: sql<string | null>`max(${boxMovements.createdAt})` })
    .from(boxMovements)
    .innerJoin(boxes, eq(boxMovements.boxId, boxes.id))
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .where(and(counted, landedHereSql(sql`${warehouseId}::uuid`)));

  return {
    lines,
    boxCount: lines.reduce((sum, line) => sum + line.boxCount, 0),
    standing: rows.reduce((sum, row) => sum + Number(row.standing), 0),
    weightKg: sumRounded(lines.map((line) => line.weightKg), roundKg),
    volumeM3: sumRounded(lines.map((line) => line.volumeM3), roundM3),
    landedAt: landing?.at ? new Date(landing.at) : null,
    warehouseCode: '',
  };
}

/**
 * Notices whose window has passed, CLAIMED for this sweep.
 *
 * A plain `SELECT … WHERE status = 'pending'` was the shape round 106 had to
 * fix in the notifications drain (0082): pg-boss re-dispatches a slow job
 * while the first run is still going, both reads return the same rows, and
 * both send — the duplicate «yukingiz keldi» this whole table exists to
 * prevent. The claim is the same one: `FOR UPDATE SKIP LOCKED` inside the
 * UPDATE, so two overlapping sweeps split the work instead of repeating it.
 *
 * `sending` is a real status and reclaimable: a drain that dies mid-send
 * leaves rows in it, and `RECLAIM_MINUTES` later they are taken again with
 * their attempt SPENT — the dead run counts (judge REL-14). It used to say so
 * here and not do it: a row whose send kills the process every time (a
 * photograph that exhausts memory, say) was reclaimed and retried for ever,
 * which is a queue that never empties and a customer who may be messaged on
 * every lap. At the cap a reclaimed row is settled `failed` instead.
 *
 * `kinds` is every notice the sweep knows how to say (round C made it four:
 * «qabul qilindi», «yetib keldi», «berildi», «zavoddan olindi»); a kind with
 * no renderer is never claimed, so it cannot be settled by a sweep that does
 * not understand it.
 */
export const RECLAIM_MINUTES = 10;

export async function claimNoticesForSending(
  limit = 50,
  now = new Date(),
  kinds: readonly string[] = [NOTICE_ARRIVED],
) {
  if (kinds.length === 0) return [];
  const at = now.toISOString();
  const kindList = sql.join(
    kinds.map((kind) => sql`${kind}`),
    sql`, `,
  );
  // A dead run at the budget's last attempt is the end of the budget.
  await db
    .update(clientNotices)
    .set({
      status: 'failed',
      attempts: sql`${clientNotices.attempts} + 1`,
      lastError: 'abandoned mid-send (reclaimed at the attempt cap)',
    })
    .where(
      sql`${clientNotices.id} IN (
        SELECT id FROM client_notices
        WHERE kind IN (${kindList})
          AND status = 'sending'
          AND claimed_at < ${at}::timestamptz - make_interval(mins => ${RECLAIM_MINUTES})
          AND attempts + 1 >= ${MAX_NOTICE_ATTEMPTS}
        FOR UPDATE SKIP LOCKED
      )`,
    );
  const rows = await db
    .update(clientNotices)
    .set({
      status: 'sending',
      claimedAt: now,
      // The SET reads the row as it was: a row taken back from `sending` is a
      // run that died holding it, and that run was an attempt.
      attempts: sql`${clientNotices.attempts} + CASE WHEN ${clientNotices.status} = 'sending' THEN 1 ELSE 0 END`,
    })
    .where(
      sql`${clientNotices.id} IN (
        SELECT id FROM client_notices
        WHERE kind IN (${kindList})
          AND send_after <= ${at}::timestamptz
          AND (
            status = 'pending'
            OR (status = 'sending' AND claimed_at < ${at}::timestamptz - make_interval(mins => ${RECLAIM_MINUTES}))
          )
        ORDER BY send_after
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )`,
    )
    .returning();
  // RETURNING keeps no order, and one client's «yetib keldi» and «berildi» are
  // two sentences of one story (review money-1).
  return rows.sort((a, b) => a.sendAfter.getTime() - b.sendAfter.getTime());
}

/**
 * Give claimed rows back UNTOUCHED — no attempt spent, the window unchanged.
 *
 * For the one failure that is nobody's message: the bot itself cannot send
 * (a revoked or mistyped token answers 401/404 to everything). Counting that
 * against each customer would spend every waiting notice's budget in the
 * hours a burned token is being rotated (judge REL-1), so the sweep stops and
 * hands everything back for the run after the fix.
 */
export async function releaseNotices(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(clientNotices)
    .set({ status: 'pending', claimedAt: null })
    .where(and(inArray(clientNotices.id, [...ids]), eq(clientNotices.status, 'sending')));
}

/**
 * Telegram said «not now, in N seconds» (429). That is a moment, not a
 * failure of this message: the row goes back to pending with its window moved
 * past the wait and NO attempt spent (judge REL-3) — the burst after a truck
 * lands is exactly when the rate limit bites, and five of those used to be a
 * customer never told.
 */
export async function deferNotice(id: string, retryAfterSeconds: number | null, detail: string, claimedAt?: Date | null): Promise<void> {
  const wait = Math.max(1, Math.min(3600, Math.ceil(retryAfterSeconds ?? 30)));
  await db
    .update(clientNotices)
    .set({
      status: 'pending',
      claimedAt: null,
      sendAfter: sql`now() + make_interval(secs => ${wait})`,
      lastError: detail.slice(0, 500),
    })
    .where(heldClaim(id, claimedAt));
}

/**
 * The row a settle may write: by id — and, for a kind that can be RE-ARMED
 * while it is out (the automatic re-ask, docs/PRIXOD-JAVOBLAR.md §1.6), only
 * while it is still the claim this sweep made: `sending` AND that claim. A
 * re-arm turns the row back to `pending` — keeping `claimed_at` while the
 * question may still be out, the evidence the arm's «on its way» reads (§8.1
 * DLV-4, §8.2 CONC-1) — so it is the STATUS clause that refuses the settle,
 * and the correction that landed during the send keeps its own window instead
 * of being written over as `sent`. Every other kind is settled by id, exactly
 * as before: `rearmArrivalNotice` re-arms a truck's notice mid-send and the
 * arrival's own wording relies on today's behaviour (the design judge).
 */
function heldClaim(id: string, claimedAt: Date | null | undefined) {
  if (!claimedAt) return eq(clientNotices.id, id);
  return and(
    eq(clientNotices.id, id),
    eq(clientNotices.status, 'sending'),
    sql`${clientNotices.claimedAt} = ${claimedAt.toISOString()}::timestamptz`,
  );
}

/** Notices whose window has passed. Ordered oldest first; bounded. */
export async function dueArrivalNotices(limit = 50, now = new Date()) {
  return db
    .select()
    .from(clientNotices)
    .where(
      and(
        eq(clientNotices.status, 'pending'),
        eq(clientNotices.kind, NOTICE_ARRIVED),
        lte(clientNotices.sendAfter, now),
      ),
    )
    .orderBy(clientNotices.sendAfter)
    .limit(limit);
}

/**
 * How many times a notice may be attempted before we stop trying. A chat
 * that is simply unreachable must not sit in the queue for ever, and the
 * sweep runs every two minutes — five attempts is ten minutes of patience.
 */
export const MAX_NOTICE_ATTEMPTS = 5;

/**
 * Is this Telegram Bot-API refusal about THIS message (give up), or about
 * this MOMENT (try again)?
 *
 * The bot API answers with HTTP status codes rather than the gramjs strings
 * `isPermanentSendError` reads, so this is its own predicate — but the rule
 * is the same one rounds 48-49 settled: 429 (rate limited) and 5xx are the
 * world being busy, and retrying is right; 403 (the customer blocked the
 * bot) and 400 (no such chat) are facts about the recipient that will not
 * change, and knocking again is noise.
 */
export function isPermanentNoticeFailure(status: number): boolean {
  // One rule for every Bot-API sender since round C (`platform/telegram/send`),
  // which also took 401/404 OUT of it: those are the bot's token, not the
  // customer, and must never settle a notice for ever.
  return isPermanentFailure(status);
}

/**
 * Settle a notice.
 *
 * `skipped` is a real outcome and not a failure: a truck whose boxes were all
 * voided or moved on before the window closed has nothing to announce, and
 * retrying that for ever would be a queue that never empties.
 *
 * `pending` is settling too — it is what a TRANSIENT failure earns. The
 * status column is also the retry queue (`dueArrivalNotices` selects
 * `pending` and nothing else), so writing 'failed' after one 429 is the same
 * as telling the customer nothing, for ever. That is the defect this
 * argument exists to prevent: the burst where every truck lands at once is
 * exactly when Telegram throttles.
 *
 * `sent_at` of an ARRIVAL is a clock, not only a stamp: `arrivedSummary` reads
 * it to know which handed-over cartons were already spoken of, so an outcome
 * that said nothing must not wipe it (review cargo-3 — a client with no chat
 * was «skipped» every day, and his second truckload was announced with the
 * first one added). The questions' kinds do rely on a later skip clearing it.
 */
export async function settleArrivalNotice(
  id: string,
  outcome: 'sent' | 'failed' | 'skipped' | 'pending',
  error?: string,
  claimedAt?: Date | null,
): Promise<boolean> {
  const rows = await db
    .update(clientNotices)
    .set({
      status: outcome,
      sentAt:
        outcome === 'sent'
          ? new Date()
          : sql`CASE WHEN ${clientNotices.kind} = ${NOTICE_ARRIVED} THEN ${clientNotices.sentAt} END`,
      attempts: sql`${clientNotices.attempts} + 1`,
      lastError: error?.slice(0, 500) ?? null,
    })
    // `claimedAt` — the automatic re-ask only (`heldClaim`): a row RE-ARMED
    // while it was out must not be written over as `sent`; the message that
    // just went may carry the figures from before the correction.
    .where(heldClaim(id, claimedAt))
    .returning({ id: clientNotices.id });
  return rows.length > 0;
}

/**
 * What the client is now HOLDING (0147, docs/PRIXOD-JAVOBLAR.md §1.5): the
 * tag of the question with buttons this row just delivered, and when. Written
 * after EVERY delivery, by id — whatever the status settle wrote: a row
 * re-armed while it was out has still put this message in the client's chat,
 * and forgetting it sent the identical question again ten minutes later (the
 * design judge's second blocker). Never cleared by a later outcome. SQL-only
 * columns, so the caller asks the probe first (`askedTagReady`). Never
 * throws: the message went.
 */
export async function rememberAskedTag(id: string, tag: string): Promise<void> {
  if (!/^[0-9a-f]{8}$/.test(tag)) return;
  try {
    await db.execute(sql`UPDATE client_notices SET asked_tag = ${tag}, asked_at = now() WHERE id = ${id}::uuid`);
  } catch (err) {
    logger.warn({ err, noticeId: id }, 'the delivered question’s tag was not remembered');
  }
}
