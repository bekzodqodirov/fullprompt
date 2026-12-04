import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { isServerBehind } from '../../platform/db/errors';
import { withoutJit } from '../../platform/db/no-jit';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { riderRowsSql } from '../batches/riders';
import { lotGoodsKindsSql } from './lot-name';
import { taxRefundOfficeFor } from './tax-refund-recipients';
import { taxRefundOnTruckSql } from './tax-refund-sql';
import { taxRefundReady } from './taxrefund-ready';
import { taxRefundDepartedText, taxRefundTruckText, type TaxRefundPrixod } from './tax-refund-words';

/**
 * «🧾 Tax refund» — the reminder (0153, his 3a / 4a / 5b;
 * docs/TAX-REFUND-BITIMSIZ.md §J6).
 *
 * A SWEEP, not a hook in every writer: cargo reaches a truck through the plan's
 * approval, the quick truck's scans, the office's count, a reroute — and a
 * prixod can be ticked AFTER its truck was planned. One reader catches every
 * road, and it reads ONE membership: `taxRefundOnTruckSql` (the riders — the
 * live pointer before departure, reserved cartons INCLUDED, so a plan-approved
 * truck nobody has scanned yet already counts). Never `aboardFilter`, which
 * leaves the reservations out and reads 0 on exactly that truck (a fence says so).
 *
 * WHICH TRUCKS: the ORIGIN warehouse's country is CN (`warehouses.country`,
 * normalised as `countryKey` does — never `batches.type`, which has two
 * writers that disagree), and the truck is forming or loading, OR on the road
 * with its papers not yet sent to the agent (`sent_to_agent_at IS NULL` — the
 * papers' real window: Yiwu → Kashgar is inside China for days, and a quick
 * truck can load and leave between two sweeps).
 *
 * CLAIM BEFORE SEND (#599): `tax_refund_alerts (batch, receipt, 'loading')`,
 * INSERT … ON CONFLICT DO NOTHING RETURNING, on the pool, never inside a
 * transaction (#714). A crash between the claim and the message loses one
 * message; the other order sends it twice on every retry — the stated trade.
 * So every RECIPIENT is read before the claim: a pool error while the office
 * is resolved costs that truck this sweep and leaves its pairs unclaimed for
 * the next one, where after the claim it would cost the message for ever.
 * Only the notification INSERTs come after it.
 * A pair the departure already announced (`'departed'`) is not announced
 * again by the road half of the window. Nothing un-claims: a short-load that
 * takes the cartons off leaves the claim, and a Telegram already sent is not
 * taken back (stated).
 *
 * WHO: `taxRefundOfficeFor` (the truck's logists ∪ the VED rota — never a
 * plain admin) hears the whole message; each prixod's CLIENT SELLER (the
 * client's current `sales_manager_id`) hears a message naming only HIS
 * prixods — unless he is already in the office set, which got the full one.
 * A seller who cannot log in gets nothing (`notifyStaffTelegram` skips him).
 */

export interface TaxRefundTruck {
  batchId: string;
  code: string;
  status: string;
  originWarehouseId: string;
  destWarehouseId: string;
  originName: string;
  destName: string;
}

export interface TaxRefundTruckRow extends TaxRefundPrixod {
  batchId: string;
  receiptId: string;
  /** The client's current seller, or null (an unclaimed prixod, a client nobody sells to). */
  sellerId: string | null;
}

/** A db handle that can `execute` — the pool, or `withoutJit`'s read. */
type Exec = Pick<typeof db, 'execute'>;

export interface TaxRefundSweep {
  /** The trucks in the window the sweep looked at. */
  trucks: number;
  /** (truck, prixod) pairs this run claimed. */
  claimed: { batchId: string; receiptId: string }[];
  /** Messages queued (one per recipient per truck). */
  messages: number;
}

function truckLink(batchId: string, tab = ''): string {
  return `${(process.env.APP_URL ?? '').replace(/\/$/, '')}/batches/${batchId}${tab}`;
}

const uuidList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/**
 * The trucks inside the reminder's window — CN origin; forming / loading, or
 * in transit with the papers unsent. `batchIds` narrows it (the tests' seam,
 * #713/#730: on CI's one shared database a sweep over every truck would claim
 * and message other files' fixtures).
 */
export async function taxRefundTrucksInWindow(exec: Exec, batchIds?: readonly string[]): Promise<TaxRefundTruck[]> {
  if (batchIds !== undefined && batchIds.length === 0) return [];
  const only = batchIds === undefined ? sql`` : sql`AND b.id IN (${uuidList(batchIds)})`;
  const rows = (await exec.execute(sql`
    SELECT b.id::text AS batch_id, b.code, b.status,
           b.origin_warehouse_id::text AS origin, b.dest_warehouse_id::text AS dest,
           ow.name AS origin_name, dw.name AS dest_name
      FROM batches b
      JOIN warehouses ow ON ow.id = b.origin_warehouse_id
      JOIN warehouses dw ON dw.id = b.dest_warehouse_id
     WHERE upper(btrim(ow.country)) = 'CN'
       AND (b.status IN ('forming', 'loading') OR (b.status = 'in_transit' AND b.sent_to_agent_at IS NULL))
       ${only}
     ORDER BY b.code
  `)) as unknown as {
    batch_id: string;
    code: string;
    status: string;
    origin: string;
    dest: string;
    origin_name: string;
    dest_name: string;
  }[];
  return rows.map((row) => ({
    batchId: row.batch_id,
    code: row.code,
    status: row.status,
    originWarehouseId: row.origin,
    destWarehouseId: row.dest,
    originName: row.origin_name,
    destName: row.dest_name,
  }));
}

/**
 * The tax-refund prixods on these trucks (`taxRefundOnTruckSql`, the one
 * membership), each with what a message names: its code, number, goods
 * («first +N» over goods KINDS — a tarkib's label would print «Клавиатура +2
 * +1», lot-name-fence (3)), its cartons on THAT truck (the same riders) and
 * the client's seller. One statement, on `exec`: the sweep reads it over its
 * whole window with JIT off, one truck's readers on the pool.
 */
export async function taxRefundRowsOnTrucks(exec: Exec, batchIds: readonly string[]): Promise<TaxRefundTruckRow[]> {
  if (batchIds.length === 0) return [];
  const rows = (await exec.execute(sql`
    WITH tr AS (${taxRefundOnTruckSql(uuidList(batchIds))})
    SELECT tr.batch_id::text AS batch_id, tr.receipt_id::text AS receipt_id,
           r.number, r.unclaimed_marking AS marking, c.client_code,
           c.sales_manager_id::text AS seller_id,
           (SELECT count(DISTINCT trc.box_id)::int
              FROM (${riderRowsSql({ batches: sql`tr.batch_id` })}) trc
              JOIN boxes trcb ON trcb.id = trc.box_id
              JOIN receipt_lots trcl ON trcl.id = trcb.lot_id
             WHERE trcl.receipt_id = tr.receipt_id) AS cartons,
           (SELECT (array_agg(kind.name ORDER BY trgl.letter NULLS LAST, trgl.id, kind.at))[1]
              FROM receipt_lots trgl
              JOIN LATERAL unnest(${lotGoodsKindsSql(sql`trgl`)}) WITH ORDINALITY AS kind(name, at) ON true
             WHERE trgl.receipt_id = tr.receipt_id) AS goods_first,
           (SELECT count(DISTINCT kind.name)::int
              FROM receipt_lots trgl
              JOIN LATERAL unnest(${lotGoodsKindsSql(sql`trgl`)}) AS kind(name) ON true
             WHERE trgl.receipt_id = tr.receipt_id) AS goods_kinds
      FROM tr
      JOIN receipts r ON r.id = tr.receipt_id
      LEFT JOIN clients c ON c.id = r.client_id
     ORDER BY tr.batch_id, coalesce(c.client_code, r.unclaimed_marking, r.number), r.number
  `)) as unknown as {
    batch_id: string;
    receipt_id: string;
    number: string | null;
    marking: string | null;
    client_code: string | null;
    seller_id: string | null;
    cartons: number;
    goods_first: string | null;
    goods_kinds: number;
  }[];
  return rows.map((row) => ({
    batchId: row.batch_id,
    receiptId: row.receipt_id,
    code: row.client_code ?? row.marking ?? row.number ?? '?',
    number: row.number,
    goods: row.goods_first
      ? `${row.goods_first}${Number(row.goods_kinds) > 1 ? ` +${Number(row.goods_kinds) - 1}` : ''}`
      : '',
    cartons: Number(row.cartons),
    sellerId: row.seller_id,
  }));
}

const pairKey = (batchId: string, receiptId: string) => `${batchId}:${receiptId}`;

/**
 * The (truck, prixod) pairs a `'loading'` claim would no longer win — claimed
 * at either stage (the departure's announcement bars the heads-up). Read with
 * the window, so a quiet sweep resolves no recipient at all: the recipients
 * are read before the claim, and only for a truck with something left to
 * claim. The claim stays the arbiter (two sweeps racing meet its ON CONFLICT).
 */
async function claimedForLoading(exec: Exec, batchIds: readonly string[]): Promise<Set<string>> {
  if (batchIds.length === 0) return new Set();
  const rows = (await exec.execute(sql`
    SELECT DISTINCT batch_id::text AS batch_id, receipt_id::text AS receipt_id
      FROM tax_refund_alerts
     WHERE batch_id IN (${uuidList(batchIds)}) AND stage IN ('loading', 'departed')
  `)) as unknown as { batch_id: string; receipt_id: string }[];
  return new Set(rows.map((row) => pairKey(row.batch_id, row.receipt_id)));
}

/**
 * Claim (truck, prixod) pairs at a stage — before any message leaves (#599).
 * `'loading'` skips a pair the departure already announced. Answers the pairs
 * THIS call won. `sent_at` is bound from `at`, so a test pins it.
 */
export async function claimTaxRefundAlerts(
  pairs: readonly { batchId: string; receiptId: string }[],
  stage: 'loading' | 'departed',
  at: Date,
): Promise<{ batchId: string; receiptId: string }[]> {
  if (pairs.length === 0) return [];
  const values = sql.join(
    pairs.map((p) => sql`(${p.batchId}::uuid, ${p.receiptId}::uuid)`),
    sql`, `,
  );
  const departedFirst =
    stage === 'loading'
      ? sql`WHERE NOT EXISTS (SELECT 1 FROM tax_refund_alerts dep
                               WHERE dep.batch_id = v.batch_id AND dep.receipt_id = v.receipt_id
                                 AND dep.stage = 'departed')`
      : sql``;
  const won = (await db.execute(sql`
    INSERT INTO tax_refund_alerts (batch_id, receipt_id, stage, sent_at)
    SELECT v.batch_id, v.receipt_id, ${stage}, ${at.toISOString()}::timestamptz
      FROM (VALUES ${values}) AS v(batch_id, receipt_id)
      ${departedFirst}
    ON CONFLICT (batch_id, receipt_id, stage) DO NOTHING
    RETURNING batch_id::text AS batch_id, receipt_id::text AS receipt_id
  `)) as unknown as { batch_id: string; receipt_id: string }[];
  return won.map((row) => ({ batchId: row.batch_id, receiptId: row.receipt_id }));
}

/**
 * The 10-minute sweep (§J6). `now` binds the claim's clock; `batchIds` is the
 * tests' seam. The probe first (§J1): on a server one migration behind it
 * does nothing. The window, its prixods and what is already claimed are ONE
 * company-wide read with JIT off (`withoutJit`, the sweeps' idiom — the
 * riders of every China truck cross `jit_above_cost` by their shape, and this
 * runs every ten minutes round the clock). Each truck is resolved, claimed
 * and told in its own try/catch — a read or a send that throws costs that
 * truck, never every truck after it — and a missing table is thrown to
 * pg-boss (#472) like the precedents.
 */
export async function sweepTaxRefundTrucks(opts: { now: Date; batchIds?: string[] }): Promise<TaxRefundSweep> {
  const out: TaxRefundSweep = { trucks: 0, claimed: [], messages: 0 };
  if (!(await taxRefundReady())) return out;
  const { trucks, rows, claimed } = await withoutJit(async (exec) => {
    const inWindow = await taxRefundTrucksInWindow(exec, opts.batchIds);
    const ids = inWindow.map((t) => t.batchId);
    return {
      trucks: inWindow,
      rows: await taxRefundRowsOnTrucks(exec, ids),
      claimed: await claimedForLoading(exec, ids),
    };
  });
  out.trucks = trucks.length;
  if (trucks.length === 0) return out;
  const byTruck = new Map<string, TaxRefundTruckRow[]>();
  for (const row of rows) byTruck.set(row.batchId, [...(byTruck.get(row.batchId) ?? []), row]);

  for (const truck of trucks) {
    const onTruck = byTruck.get(truck.batchId) ?? [];
    // Nothing on it, or every pair already announced: no recipient is read.
    if (onTruck.every((row) => claimed.has(pairKey(row.batchId, row.receiptId)))) continue;
    try {
      // Every recipient BEFORE the claim (#599, above): the office here, each
      // prixod's seller already in its row. Only the notifications follow it.
      const office = new Set(await taxRefundOfficeFor(truck.originWarehouseId, truck.destWarehouseId));
      const won = await claimTaxRefundAlerts(onTruck, 'loading', opts.now);
      if (won.length === 0) continue;
      out.claimed.push(...won);
      const wonIds = new Set(won.map((w) => w.receiptId));
      const fresh = onTruck.filter((row) => wonIds.has(row.receiptId));
      const link = truckLink(truck.batchId);
      const queued = await notifyStaffTelegram({
        userIds: [...office],
        type: 'TaxRefundTruck',
        text: taxRefundTruckText({
          truckCode: truck.code,
          originName: truck.originName,
          destName: truck.destName,
          prixods: fresh,
          total: onTruck.length,
          link,
        }),
        extra: { batchId: truck.batchId, receiptIds: fresh.map((row) => row.receiptId), stage: 'loading' },
      });
      out.messages += queued;
      // Each client's seller, his own prixods only (5b) — unless the office
      // message already reached him whole.
      const bySeller = new Map<string, TaxRefundTruckRow[]>();
      for (const row of fresh) {
        if (!row.sellerId || office.has(row.sellerId)) continue;
        bySeller.set(row.sellerId, [...(bySeller.get(row.sellerId) ?? []), row]);
      }
      for (const [sellerId, own] of bySeller) {
        out.messages += await notifyStaffTelegram({
          userIds: [sellerId],
          type: 'TaxRefundTruck',
          text: taxRefundTruckText({
            truckCode: truck.code,
            originName: truck.originName,
            destName: truck.destName,
            prixods: own,
            total: own.length,
            link,
          }),
          extra: { batchId: truck.batchId, receiptIds: own.map((row) => row.receiptId), stage: 'loading' },
        });
      }
    } catch (err) {
      if (isServerBehind(err)) throw err;
      logger.error({ err, batchId: truck.batchId }, '[tax-refund] one truck failed');
    }
  }
  return out;
}

/**
 * «🧾 KA-045 jo‘nadi — ichida N ta tax refund prixod: … Agentga hujjatlar
 * yuborildimi?» (his 4a) — called by `departBatch` AFTER its commit, beside
 * the FTL hint: departure is one press, once, final. Only a truck leaving a
 * CN warehouse, only when it carries a tax-refund prixod; claimed per
 * (truck, prixod) at stage `'departed'` before the message — and the
 * recipients read BEFORE the claim, so a failed read leaves the pairs
 * unclaimed for a later call to announce, never spent on a message nobody
 * got; told to the truck's logists + VED (`taxRefundOfficeFor`), whoever
 * pressed. It logs and NEVER fails, delays or refuses the departure.
 */
export async function notifyTaxRefundDeparted(batchId: string, at: Date = new Date()): Promise<number> {
  try {
    if (!(await taxRefundReady())) return 0;
    const [truck] = (await db.execute(sql`
      SELECT b.code, b.origin_warehouse_id::text AS origin, b.dest_warehouse_id::text AS dest,
             upper(btrim(ow.country)) = 'CN' AS from_china
        FROM batches b JOIN warehouses ow ON ow.id = b.origin_warehouse_id
       WHERE b.id = ${batchId}::uuid
    `)) as unknown as { code: string; origin: string; dest: string; from_china: boolean }[];
    if (!truck?.from_china) return 0;
    const onTruck = await taxRefundRowsOnTrucks(db, [batchId]);
    if (onTruck.length === 0) return 0;
    const userIds = await taxRefundOfficeFor(truck.origin, truck.dest);
    const won = await claimTaxRefundAlerts(onTruck, 'departed', at);
    if (won.length === 0) return 0;
    const wonIds = new Set(won.map((w) => w.receiptId));
    const fresh = onTruck.filter((row) => wonIds.has(row.receiptId));
    // The PRIXODS are counted; their client codes are listed once each.
    const codes = [...new Set(fresh.map((row) => row.code))];
    return await notifyStaffTelegram({
      userIds,
      type: 'TaxRefundTruck',
      exceptUserId: null,
      text: taxRefundDepartedText({ truckCode: truck.code, count: fresh.length, codes, link: truckLink(batchId) }),
      extra: { batchId, receiptIds: fresh.map((row) => row.receiptId), stage: 'departed' },
    });
  } catch (err) {
    logger.error({ err, batchId }, '[tax-refund] departure message failed');
    return 0;
  }
}

/**
 * What the truck card's todo, its warning and the «Jo‘natish» confirm read —
 * ONE function, so the three never disagree about one truck (§J6): the
 * tax-refund prixods on it (`taxRefundOnTruckSql`, reserved cartons
 * included) and their codes, distinct, in order. `{ count: 0 }` on a server
 * one migration behind.
 */
export async function taxRefundOnTruck(batchId: string): Promise<{ count: number; codes: string[] }> {
  if (!(await taxRefundReady())) return { count: 0, codes: [] };
  const rows = await taxRefundRowsOnTrucks(db, [batchId]);
  return { count: rows.length, codes: [...new Set(rows.map((row) => row.code))] };
}
