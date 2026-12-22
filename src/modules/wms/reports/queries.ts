import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { factoryMissedSql, planFactoryReady } from '../planning/factory';
import { planRoadReady, roadMissedSql } from '../planning/road';
import { resolvePeriod } from '../accounting/period';
import { riderLoad } from '../batches/riders';
import { intakeRuleSql, receiptScopeSql, receivedInRangeSql } from './business';
import {
  batches,
  boxes,
  clients,
  costAllocations,
  costEntries,
  receiptLots,
  receipts,
  warehouses,
} from '../../platform/db/schema';
import { COUNT_REASONS } from '../scanning/count-rules';
import { landedHereDaySql } from '../documents/arrivals';
import { heldFreightSql } from '../costing/service';
import { lotRuShownSql, lotZhShownSql } from '../receipts/lot-name';
import { withoutJit } from '../../platform/db/no-jit';
import { addDays, calendarDaysBetween, tashkentDay } from '../../platform/time/tashkent';
import { goodsPairText } from '../../platform/text/goods-pair';

/**
 * Read models for the M6 dashboard + §13 reports. Every query takes an
 * optional warehouseIds filter so warehouse-scoped staff see only their own
 * warehouses; undefined = all (reports.all_warehouses holders).
 */

/**
 * The statuses a carton can have while it physically stands in a warehouse —
 * on the shelf, planned onto a truck, being loaded, or waiting for its client.
 * Exported so the svodka and the waiting list mean the same cartons by «in the
 * warehouse» as the reports do.
 */
export const IN_WAREHOUSE = ['in_stock', 'planned', 'loading', 'ready_for_pickup'] as const;
const IN_WAREHOUSE_SQL = sql.raw(`(${IN_WAREHOUSE.map((s) => `'${s}'`).join(', ')})`);

/**
 * Unclaimed cargo still to be RESOLVED: standing in a warehouse, or on a truck
 * between two (`in_transit` — the whole road, weeks). Only a returned-to-sender
 * carton (`issued`) and a `lost`/`void` one are settled. The road is exactly
 * when the office most wants to name the owner — before the cartons land with
 * nobody to hand them to — so the pool, its dashboard row and the svodka keep
 * them, labelled «yo'lda».
 */
export const UNCLAIMED_OPEN = [...IN_WAREHOUSE, 'in_transit'] as const;
const UNCLAIMED_OPEN_SQL = sql.raw(`(${UNCLAIMED_OPEN.map((s) => `'${s}'`).join(', ')})`);

export interface WarehouseFillRow {
  id: string;
  code: string;
  /** NULL = nobody has entered one. A missing capacity is not a full one. */
  capacityM3: number | null;
  occupiedM3: number;
  /** The same cartons in kilos. */
  occupiedKg: number;
  /** null when there is no capacity to be a percentage OF. */
  pct: number | null;
  /** Days the OLDEST carton standing here has been standing here. */
  oldestDays: number | null;
  /** How many of them are past `stale_stock_days` — one number is a dead signal. */
  staleCount: number;
  /** ISO country, upper case — the owner's home draws China's rows alone. */
  country: string;
}

/**
 * How full each warehouse is, and how long its oldest carton has been sitting
 * (owner, 2026-08-25: «qaysi sklad qanchalik to'lganini va yuk nechi kun
 * qolib ketkanini vizual ko'rsatib tur, eng yoshi katta yuk qilib 5 kun»).
 *
 * ONE query, and deliberately this one rather than a new neighbour: the fill
 * bar already existed here and on /dashboard, and a second «how full is it»
 * query would have been born disagreeing with this one about which
 * warehouses count. The morning svodka's «Uzoq turgan yuk» reads it too
 * (it used to date a Tashkent carton by its CHINA receipt and ask for
 * `in_stock` alone, so cargo landed `ready_for_pickup` a month ago was never
 * old and a week-old arrival from a 40-day-old receipt always was).
 *
 * Two rules the review had to correct:
 *
 *  - a warehouse with NO capacity is a ROW WITH NO BAR, not a missing row and
 *    never a fake 100 %. All nine of his warehouses have a null capacity
 *    today, so the old `isNotNull` filter is why this card has never once
 *    rendered in production.
 *  - «how many days here» is measured from the movement that LANDED the box
 *    here — `landedHereAtSql`, the agent sheet's rule and its walk-in clock.
 *    Trusting `to_warehouse_id` alone resets the age to zero the morning a
 *    logist plans the carton onto a truck (`plan_approved` carries the same
 *    warehouse on both sides), which is precisely the cargo somebody is
 *    already arguing about. The rule was written out here twice by hand and
 *    never learned the walk-in half, so an office prixod typed late read young.
 *
 * Days are TASHKENT CALENDAR DAYS at `asOf` (R5), the oldest age and the stale
 * count both — so a carton cannot read «30 kun» and not be counted stale. It
 * used to be whole 24-hour periods since the landing, which is up to one day
 * younger for the same carton; the stated cost of agreeing with the svodka and
 * the waiting list. The landing is computed ONCE per carton (a LATERAL over
 * each warehouse), where the two correlated copies each walked every carton's
 * movements again.
 *
 * A DEACTIVATED warehouse is listed while cartons still stand in it (round E's
 * rule for the stock picker): switching a warehouse off does not move its
 * cargo, and the svodka's «Uzoq turgan yuk» — which never filtered on it —
 * must not lose the oldest cargo in the company the day its shed is retired.
 */
export async function warehouseFill(
  warehouseIds?: string[],
  staleDays = 30,
  asOf: Date = new Date(),
): Promise<WarehouseFillRow[]> {
  const today = tashkentDay(asOf);
  // `today − landed ≥ staleDays` ⇔ `landed ≤ today − staleDays`.
  const staleOn = addDays(today, -staleDays);
  const only = warehouseIds?.length
    ? sql`AND w.id IN (${sql.join(
        warehouseIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  // Every carton standing anywhere, each with its landing subquery: JIT off
  // (0104). Measured on a 63k-carton synthetic shape here: ~1.0 s with the
  // server's default JIT, ~0.6 s without — the same as the two DISTINCT ON
  // copies this replaced, which ran with JIT on the dashboard every render.
  const rows = (await withoutJit((exec) =>
    exec.execute(sql`
    SELECT w.id, w.code, w.capacity_m3, upper(w.country) AS country,
           coalesce(f.occupied, 0) AS occupied,
           coalesce(f.kg, 0) AS kg,
           (${today}::date - f.oldest_day) AS oldest_days,
           coalesce(f.stale, 0) AS stale
      FROM warehouses w
      LEFT JOIN LATERAL (
        SELECT count(*) AS cartons,
               sum(l.m3) AS occupied,
               sum(l.kg) AS kg,
               min(l.landed_day) AS oldest_day,
               count(*) FILTER (WHERE l.landed_day <= ${staleOn}::date) AS stale
          FROM (
            SELECT rl.total_volume_m3 / rl.box_count AS m3,
                   rl.total_weight_kg / rl.box_count AS kg,
                   ${landedHereDaySql('b')} AS landed_day
              FROM boxes b
              JOIN receipt_lots rl ON rl.id = b.lot_id
             WHERE b.current_warehouse_id = w.id
               AND b.status IN ${IN_WAREHOUSE_SQL}
          ) l
      ) f ON true
     WHERE (w.active OR f.cartons > 0) ${only}
     ORDER BY w.code
  `),
  )) as unknown as {
    id: string;
    code: string;
    capacity_m3: string | null;
    country: string;
    occupied: string | number;
    kg: string | number;
    oldest_days: number | string | null;
    stale: number | string;
  }[];
  return rows.map((r) => {
    const capacityM3 = r.capacity_m3 === null ? null : Number(r.capacity_m3);
    const occupiedM3 = Math.round(Number(r.occupied) * 10) / 10;
    return {
      id: r.id,
      code: r.code,
      capacityM3,
      occupiedM3,
      occupiedKg: Math.round(Number(r.kg)),
      pct: capacityM3 && capacityM3 > 0 ? Math.round((occupiedM3 / capacityM3) * 100) : null,
      oldestDays: r.oldest_days === null ? null : Number(r.oldest_days),
      staleCount: Number(r.stale ?? 0),
      country: r.country,
    };
  });
}

/** Stock totals per warehouse (boxes physically there, incl. reserved/ready). */
export async function stockByWarehouse(warehouseIds?: string[]) {
  const rows = await db
    .select({
      code: warehouses.code,
      boxCount: sql<number>`count(*)`,
      kg: sql<string>`sum(${receiptLots.totalWeightKg} / ${receiptLots.boxCount})`,
      m3: sql<string>`sum(${receiptLots.totalVolumeM3} / ${receiptLots.boxCount})`,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(warehouses, eq(boxes.currentWarehouseId, warehouses.id))
    .where(
      and(
        inArray(boxes.status, [...IN_WAREHOUSE]),
        warehouseIds?.length ? inArray(boxes.currentWarehouseId, warehouseIds) : undefined,
      ),
    )
    .groupBy(warehouses.code)
    .orderBy(asc(warehouses.code));
  return rows.map((r) => ({
    code: r.code,
    boxCount: Number(r.boxCount),
    kg: Math.round(Number(r.kg) * 10) / 10,
    m3: Math.round(Number(r.m3) * 100) / 100,
  }));
}

/** Receipts confirmed in the last 24 hours, per warehouse. */
export async function recentReceipts(warehouseIds?: string[]) {
  const rows = await db
    .select({ code: warehouses.code, n: sql<number>`count(*)` })
    .from(receipts)
    .innerJoin(warehouses, eq(receipts.warehouseId, warehouses.id))
    .where(
      and(
        eq(receipts.status, 'confirmed'),
        sql`${receipts.receivedAt} > now() - interval '24 hours'`,
        warehouseIds?.length ? inArray(receipts.warehouseId, warehouseIds) : undefined,
      ),
    )
    .groupBy(warehouses.code)
    .orderBy(asc(warehouses.code));
  return rows.map((r) => ({ code: r.code, n: Number(r.n) }));
}

/**
 * A truck belongs to BOTH of its ends — the scope every truck reader applies
 * (a batch is judged by its two ends, stock by where it stands). Undefined
 * for an absent or EMPTY list, i.e. «the whole company»: that is how every
 * caller here has always read `[]`, so a caller that must NOT widen on an
 * empty list — a scoped viewer with no warehouse — refuses before it asks
 * (`trucksOnRoad` does).
 */
export function batchEndsWhere(warehouseIds?: string[]) {
  return warehouseIds?.length
    ? sql`(${inArray(batches.originWarehouseId, warehouseIds)} OR ${inArray(batches.destWarehouseId, warehouseIds)})`
    : undefined;
}

/**
 * `opts.batchIds` narrows the SAME rows to named trucks — the truck card asks
 * its own row here (its ETA sentence), so the card and the dashboard read one
 * membership and one box count (#513). Absent = no narrowing.
 */
export async function inTransitBatches(warehouseIds?: string[], opts: { batchIds?: string[] } = {}) {
  const dest = aliasedTable(warehouses, 'dest');
  const rows = await db
    .select({
      id: batches.id,
      code: batches.code,
      // Printed beside the code (`truckName`) by the in-transit XLSX; the
      // dashboard's truck rows read it from here too, so a plate comes from
      // the same row as the code it names.
      plate: batches.vehiclePlate,
      originCode: warehouses.code,
      destCode: dest.code,
      departedAt: batches.departedAt,
      // Additive (dashboard): a truck standing at the gate unloaded for days
      // is the «stuck» attention row.
      status: batches.status,
      arrivedAt: batches.arrivedAt,
      /*
       * Additive (round B, the trucks card): what the customer's ladder needs
       * to place this truck (`truckStage` — the two ends' countries, the
       * logist's pin, the customs stamp) and what the schedule anchors on,
       * so the card reads the SAME rows as this report instead of a second
       * truck query with its own membership and box count (#513). The XLSX
       * and the admin home ignore them.
       */
      trackingCheckpoint: batches.trackingCheckpoint,
      customsClearedAt: batches.customsClearedAt,
      originName: warehouses.name,
      destName: dest.name,
      originCountry: warehouses.country,
      destCountry: dest.country,
      /**
       * What DEPARTED on this truck — never the live pointer. Landing NULLs
       * `current_batch_id` box by box, so the old count drained 180 → 0 while
       * the truck stood half-unloaded at the gate, and stayed 0 for as long
       * as the batch was `arrived` but not closed. #440's trap, recorded on
       * the batch card and in the arrival notices, reached its last consumer.
       */
      boxCount: sql<number>`(
        SELECT count(DISTINCT bm.box_id) FROM box_movements bm
        JOIN ${boxes} b ON b.id = bm.box_id AND b.status <> 'void'
        WHERE bm.ref_type = 'batch' AND bm.ref_id = ${batches.id}
          AND bm.cause = 'batch_departed')`,
    })
    .from(batches)
    .innerJoin(warehouses, eq(batches.originWarehouseId, warehouses.id))
    .innerJoin(dest, eq(batches.destWarehouseId, dest.id))
    .where(
      and(
        inArray(batches.status, ['in_transit', 'arrived']),
        batchEndsWhere(warehouseIds),
        opts.batchIds ? inArray(batches.id, opts.batchIds) : undefined,
      ),
    )
    .orderBy(desc(batches.departedAt));
  return rows.map((r) => ({ ...r, boxCount: Number(r.boxCount) }));
}

/**
 * The dashboard's «egasiz yuk» row: prixods whose owner is unknown and that
 * still have cargo to resolve — standing in a warehouse or on the road
 * (`UNCLAIMED_OPEN`) — and those cartons.
 *
 * Asked about the same cartons as `unclaimedReport` (the list the row links to)
 * — in the WHERE and not merely in the box count. It counted `in_stock` boxes
 * under a receipt count with no status filter at all, so an unclaimed prixod
 * that reached Tashkent (`ready_for_pickup` — every UZ warehouse lands cargo
 * that way) was a receipt with «0 karobka», and one returned to its sender
 * long ago was still counted.
 */
export async function unclaimedSummary(warehouseIds?: string[]) {
  const [row] = await db
    .select({
      receipts: sql<number>`count(DISTINCT ${receipts.id})`,
      boxes: sql<number>`count(*)`,
    })
    .from(receipts)
    .innerJoin(receiptLots, eq(receiptLots.receiptId, receipts.id))
    .innerJoin(boxes, eq(boxes.lotId, receiptLots.id))
    .where(
      and(
        isNull(receipts.clientId),
        eq(receipts.status, 'confirmed'),
        inArray(boxes.status, [...UNCLAIMED_OPEN]),
        warehouseIds?.length ? inArray(receipts.warehouseId, warehouseIds) : undefined,
      ),
    );
  return { receipts: Number(row?.receipts ?? 0), boxes: Number(row?.boxes ?? 0) };
}

/** Open flags: missing_in_transit / undocumented_transfer boxes. */
export async function discrepancySummary(warehouseIds?: string[]) {
  const [row] = await db
    .select({
      missing: sql<number>`count(*) FILTER (WHERE ${boxes.flags} @> '["missing_in_transit"]'::jsonb)`,
      undocumented: sql<number>`count(*) FILTER (WHERE ${boxes.flags} @> '["undocumented_transfer"]'::jsonb)`,
    })
    .from(boxes)
    .where(
      warehouseIds?.length
        ? sql`(${inArray(boxes.currentWarehouseId, warehouseIds)} OR ${boxes.currentWarehouseId} IS NULL)`
        : undefined,
    );
  return { missing: Number(row?.missing ?? 0), undocumented: Number(row?.undocumented ?? 0) };
}

// ---------------------------------------------------------------------------
// Report 1 (owner priority): landed cost by client
// ---------------------------------------------------------------------------

/**
 * The address-bar key of `landedCostByClient`'s unclaimed row — `clientId`
 * is a uuid everywhere else, so no client can ever be called this.
 */
export const UNCLAIMED_KEY = 'unclaimed';

/**
 * Every client's landed cost, all time — and ONE row with `clientId` null
 * for unclaimed (marking-only) cargo, whose allocations carry no client.
 * The report inner-joined `clients` and dropped that money silently, while
 * «Mijoz foydasi» beside it names the same cargo as «Egasiz yuk» (audit U19):
 * the two screens disagreed by exactly it, and the file's Jami was short
 * without a word. When somebody claims the cargo its shares follow the
 * client (`assignReceiptClient`) and the row shrinks by itself.
 */
export async function landedCostByClient() {
  const rows = await db
    .select({
      clientId: costAllocations.clientId,
      clientCode: clients.clientCode,
      clientName: clients.name,
      boxCount: sql<number>`count(DISTINCT ${costAllocations.boxId})`,
      totalUsd: sql<string>`sum(${costAllocations.amountUsd})`,
    })
    .from(costAllocations)
    // A voided entry's shares are not a cost (audit A24). A void is one
    // transaction now (#529), but shares left by a crash before that — or by
    // a recompute racing a void — are never revisited, and profitByClient
    // has always dropped them: the two screens disagreed by exactly those.
    .innerJoin(costEntries, and(eq(costAllocations.costEntryId, costEntries.id), isNull(costEntries.voidedAt)))
    .leftJoin(clients, eq(costAllocations.clientId, clients.id))
    .groupBy(costAllocations.clientId, clients.clientCode, clients.name)
    .orderBy(desc(sql`sum(${costAllocations.amountUsd})`));
  return rows.map((r) => ({
    ...r,
    boxCount: Number(r.boxCount),
    totalUsd: Math.round(Number(r.totalUsd) * 100) / 100,
  }));
}

/**
 * Live costs that have no dollar figure because their currency had no rate
 * (audit A25). They carry no allocation, so every landed-cost figure is short
 * by exactly them — said on the report, per currency in its own money,
 * instead of the silence `recomputeEntry`'s comment promised was a flag.
 */
export async function unconvertedCosts(): Promise<{ currency: string; count: number; amount: number }[]> {
  const rows = await db
    .select({
      currency: costEntries.currency,
      count: sql<number>`count(*)::int`,
      amount: sql<string>`sum(${costEntries.amount})`,
    })
    .from(costEntries)
    .where(and(isNull(costEntries.amountUsd), isNull(costEntries.voidedAt)))
    .groupBy(costEntries.currency)
    .orderBy(costEntries.currency);
  return rows.map((row) => ({
    currency: row.currency,
    count: Number(row.count),
    amount: Math.round(Number(row.amount) * 100) / 100,
  }));
}

/**
 * Live yo'lkira-tariff bills HELD on no box (`heldFreightSql`, his rule 6):
 * converted, and in no allocation until the lot is fixed or the bill
 * re-based, so every client on those trucks reads a landed cost short by
 * its share of them — the same hole as `unconvertedCosts`, with dollars
 * (docs/YOLKIRA-TAQSIMOT.md §6.3). The report's own scope: every client, all
 * time, so the caveat is the company's figure on the list and the drill-down
 * alike, as the unconverted one is.
 */
export async function heldFreightCosts(): Promise<{ count: number; usd: number }> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      usd: sql<string>`coalesce(sum(${costEntries.amountUsd}), 0)`,
    })
    .from(costEntries)
    .where(heldFreightSql(sql`${costEntries}`));
  return { count: Number(row?.count ?? 0), usd: Math.round(Number(row?.usd ?? 0) * 100) / 100 };
}

/**
 * Per-lot landed cost breakdown for one client (letter, product, boxes, kg,
 * USD) — or, with `null`, for the unclaimed cargo: `landedCostByClient`'s
 * «Egasiz yuk» row drills into the same allocations. `productNameRu` is the
 * name the screens show (the lot's tarkib while one stands) — on all three
 * reports of this file and their XLSX.
 */
export async function landedCostByLot(clientId: string | null) {
  const rows = await db
    .select({
      lotId: receiptLots.id,
      letter: receiptLots.letter,
      productNameZh: sql<string>`${lotZhShownSql(sql`${receiptLots}`)}`,
      productNameRu: sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`,
      // What is written on the carton — how unclaimed cargo is told apart,
      // where the letter alone repeats from prixod to prixod.
      marking: sql<string | null>`max(${receipts.unclaimedMarking})`,
      boxCount: sql<number>`count(DISTINCT ${costAllocations.boxId})`,
      kg: sql<string>`max(${receiptLots.totalWeightKg})`,
      lotBoxes: sql<number>`max(${receiptLots.boxCount})`,
      totalUsd: sql<string>`sum(${costAllocations.amountUsd})`,
    })
    .from(costAllocations)
    .innerJoin(costEntries, and(eq(costAllocations.costEntryId, costEntries.id), isNull(costEntries.voidedAt)))
    .innerJoin(boxes, eq(costAllocations.boxId, boxes.id))
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .where(clientId === null ? isNull(costAllocations.clientId) : eq(costAllocations.clientId, clientId))
    .groupBy(receiptLots.id)
    .orderBy(asc(receiptLots.letter));
  return rows.map((r) => {
    const coveredBoxes = Number(r.boxCount);
    const perLotKg = (Number(r.kg) / Number(r.lotBoxes)) * coveredBoxes;
    const totalUsd = Math.round(Number(r.totalUsd) * 100) / 100;
    return {
      lotId: r.lotId,
      letter: r.letter,
      productNameZh: r.productNameZh,
      productNameRu: r.productNameRu,
      marking: r.marking,
      boxCount: coveredBoxes,
      kg: Math.round(perLotKg * 10) / 10,
      totalUsd,
      usdPerBox: coveredBoxes > 0 ? Math.round((totalUsd / coveredBoxes) * 100) / 100 : 0,
    };
  });
}

// ---------------------------------------------------------------------------
// Report 2: stock with aging
// ---------------------------------------------------------------------------

/**
 * Stock with its age (§13.1). The age is how long the cargo has been standing
 * WHERE IT STANDS — the landing (`landedHereDaySql`, the oldest carton of the
 * row), in Tashkent calendar days at `asOf` — and no longer the day the
 * receipt was typed in China: a lot that spent five weeks on the road and
 * landed in Tashkent on Monday is two days old there, and one that landed a
 * month ago was reading as young whenever its receipt was recent. Now the
 * report, its XLSX, the dashboard's fill card and the morning svodka give one
 * carton one age.
 *
 * `days` is NULL for a row whose cartons have no landing movement at all —
 * «dated by nobody» (`landedHereAtSql`'s own rule), printed «?» and sorted
 * first as the oldest unknown; never 0, which would call the one row nobody can
 * date the youngest in the building.
 *
 * The landing is a correlated subquery PER CARTON across every warehouse the
 * company holds, China's yards included — the shape 0104 measured at ~3 s of
 * JIT compile on the 60k-carton clone — so the read runs with JIT off
 * (`withoutJit`: raw SQL on the executor it hands over, nothing on the pool).
 */
export async function stockAging(warehouseIds?: string[], asOf: Date = new Date()) {
  const today = tashkentDay(asOf);
  const only = warehouseIds?.length
    ? sql`AND b.current_warehouse_id IN (${sql.join(
        warehouseIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  const rows = await withoutJit(
    async (exec) =>
      (await exec.execute(sql`
        SELECT w.code AS wh_code, c.client_code, r.unclaimed_marking AS marking,
               rl.letter, ${lotZhShownSql(sql.raw('rl'))} AS product_name_zh, ${lotRuShownSql(sql.raw('rl'))} AS shown_name_ru,
               count(*)::int AS box_count,
               sum(rl.total_weight_kg / rl.box_count) AS kg,
               sum(rl.total_volume_m3 / rl.box_count) AS m3,
               min(${landedHereDaySql('b')})::text AS landed_day
          FROM boxes b
          JOIN receipt_lots rl ON rl.id = b.lot_id
          JOIN receipts r ON r.id = rl.receipt_id
          JOIN warehouses w ON w.id = b.current_warehouse_id
          LEFT JOIN clients c ON c.id = r.client_id
         WHERE b.status IN ${IN_WAREHOUSE_SQL} ${only}
         GROUP BY w.code, c.client_code, r.unclaimed_marking, rl.id
      `)) as unknown as {
        wh_code: string;
        client_code: string | null;
        marking: string | null;
        letter: string | null;
        product_name_zh: string;
        shown_name_ru: string | null;
        box_count: number;
        kg: string | null;
        m3: string | null;
        landed_day: string | null;
      }[],
  );
  const age = (days: number | null) => days ?? Number.MAX_SAFE_INTEGER;
  return rows
    .map((r) => {
      const kg = Number(r.kg);
      const m3 = Number(r.m3);
      return {
        whCode: r.wh_code,
        code: `${r.client_code ?? r.marking ?? '?'}-${r.letter ?? ''}`,
        product: goodsPairText(r.product_name_zh, r.shown_name_ru),
        // The two halves apart, for the page's cell: a `truncate` over the
        // joined string cuts the «+N» of a tarkib's label first.
        productNameZh: r.product_name_zh,
        productNameRu: r.shown_name_ru,
        boxCount: Number(r.box_count),
        kg: Math.round(kg * 10) / 10,
        m3: Math.round(m3 * 100) / 100,
        density: m3 > 0 ? Math.round(kg / m3) : null,
        days: r.landed_day ? calendarDaysBetween(r.landed_day, today) : null,
      };
    })
    .sort((a, b) => age(b.days) - age(a.days));
}

// ---------------------------------------------------------------------------
// Report 3: batch register with deviations + unit costs
// ---------------------------------------------------------------------------

/**
 * The truck register. Boxes, kg and m³ are the truck's RIDERS
 * (`riderLoad`, U17/U25) — the base its freight was split over and the one
 * the batch card's cost sheet and «Partiya foydasi» divide by — so the
 * register's $/kg is the batch card's $/kg: a carton scanned aboard and found
 * back at the origin never rode, one scanned off without a load scan did.
 * It read `batch_departed` alone, and the two screens printed two different
 * per-kilo costs for one truck. ⤵️ and ➕ stay what they are, the MANIFEST's
 * deviations (short-loaded movements, cartons added on the spot while
 * loading). A void box is not cargo (the annul round) — the rider rule says
 * so itself.
 */
export async function batchRegister(warehouseIds?: string[]) {
  const dest = aliasedTable(warehouses, 'dest');
  // Yo'ldagi yuk (4a): the road part a truck's loading ended without is short
  // «as a short-loaded carton is today» — counted in ⤵️ beside the cartons
  // given back, from the line's durable `road_missed` (docs/YOLDAGI-YUK.md §9).
  const roadMissed = roadMissedSql(await planRoadReady(), sql`${batches.id}`);
  // Factory cargo the loading ended without (0156) is short for the same reason.
  const factoryMissed = factoryMissedSql(await planFactoryReady(), sql`${batches.id}`);
  const rows = await db
    .select({
      id: batches.id,
      code: batches.code,
      plate: batches.vehiclePlate,
      status: batches.status,
      originCode: warehouses.code,
      destCode: dest.code,
      createdAt: batches.createdAt,
      departedAt: batches.departedAt,
      short: sql<number>`(
        SELECT count(DISTINCT bm.box_id) FROM box_movements bm
        WHERE bm.ref_type = 'batch' AND bm.ref_id = ${batches.id} AND bm.cause = 'short_loaded'
      ) + ${roadMissed} + ${factoryMissed}`,
      // Cartons that went on beyond the plan AND ride it — distinct, over the
      // truck's real cargo (0112, decision 25): an office count dialled down
      // keeps its scan events, so the history alone counts cartons that came
      // back off, and a re-count counts one carton twice. This is
      // `aboardFilter` (member, not merely reserved) read against the
      // register's own row: that fragment binds one id, and a register of 300
      // trucks cannot ask 300 times.
      added: sql<number>`(
        SELECT count(DISTINCT se.box_id) FROM scan_events se
          JOIN boxes ab ON ab.id = se.box_id
        WHERE se.batch_id = ${batches.id} AND se.added_on_spot = true AND se.type = 'load'
          AND ab.status <> 'void'
          AND ((ab.current_batch_id = ${batches.id} AND ab.status <> 'planned') OR EXISTS (
            SELECT 1 FROM box_movements abm
             WHERE abm.box_id = ab.id AND abm.ref_type = 'batch'
               AND abm.ref_id = ${batches.id} AND abm.cause = 'batch_departed'
          ))
      )`,
      costUsd: sql<string>`coalesce((
        SELECT sum(ce.amount_usd) FROM ${costEntries} ce
        WHERE ce.batch_id = ${batches.id} AND ce.voided_at IS NULL
      ), 0)`,
    })
    .from(batches)
    .innerJoin(warehouses, eq(batches.originWarehouseId, warehouses.id))
    .innerJoin(dest, eq(batches.destWarehouseId, dest.id))
    .where(
      // A cancelled batch is not a trip that happened, and this is an
      // aggregate: leaving it in means every register and its XLSX carries
      // rows of zero for ever. The board DIMS a retired record (it is that
      // record's own list); a report FILTERS it.
      and(
        ne(batches.status, 'cancelled'),
        warehouseIds?.length
          ? sql`(${inArray(batches.originWarehouseId, warehouseIds)} OR ${inArray(batches.destWarehouseId, warehouseIds)})`
          : undefined,
      ),
    )
    .orderBy(desc(batches.createdAt))
    .limit(300);
  // ONE grouped read for the whole register (#432), never one per row.
  const loads = await riderLoad(rows.map((r) => r.id));
  return rows.map((r) => {
    const load = loads.get(r.id);
    const kg = load?.kg ?? 0;
    const m3 = load?.m3 ?? 0;
    const costUsd = Math.round(Number(r.costUsd) * 100) / 100;
    return {
      id: r.id,
      /** The sort key and the link's text — bare; the plate rides beside it. */
      code: r.code,
      plate: r.plate,
      status: r.status,
      route: `${r.originCode} → ${r.destCode}`,
      createdAt: r.createdAt,
      departedAt: r.departedAt,
      /** Boxes that rode it — the ones `kg`/`m3` sum over. */
      loaded: load?.boxCount ?? 0,
      short: Number(r.short),
      added: Number(r.added),
      kg: Math.round(kg * 10) / 10,
      m3: Math.round(m3 * 100) / 100,
      costUsd,
      usdPerKg: kg > 0 && costUsd > 0 ? Math.round((costUsd / kg) * 1000) / 1000 : null,
      usdPerM3: m3 > 0 && costUsd > 0 ? Math.round((costUsd / m3) * 100) / 100 : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Reports 4-8: receipts journal, unclaimed, client history, staff activity,
// label reprint log (§13) — same scoping convention as above.
// ---------------------------------------------------------------------------

/**
 * The journal's window: the last N days (the preset buttons), or a Tashkent
 * calendar range — the one the dashboard's «Qabul · bu oy» tile links with,
 * so the tile's number and the journal's header are the same query's (#513).
 */
export type JournalWindow = number | { from: string; to: string };

/**
 * One reader for the page and its XLSX: a `from`/`to` pair (validated like
 * every accounting period — `resolvePeriod`) wins; otherwise `days`, 1..365,
 * default 30, exactly as before.
 */
export function readJournalWindow(params: { from?: string | null; to?: string | null; days?: string | null }): JournalWindow {
  if (params.from || params.to) return resolvePeriod({ from: params.from ?? undefined, to: params.to ?? undefined });
  return Math.min(365, Math.max(1, Number(params.days) || 30));
}

/**
 * The window over a receipts alias. A calendar range is the intake readers'
 * own (`receivedInRangeSql` — Tashkent's midnights, R5, bound as ISO instants,
 * #156); the presets are a rolling «the last N days from now».
 */
function journalWindowSql(window: JournalWindow, alias: string) {
  if (typeof window !== 'number') return receivedInRangeSql(alias, window.from, window.to);
  return sql`${sql.raw(alias)}.received_at > now() - make_interval(days => ${window})`;
}

/**
 * What was CONFIRMED in the window, from ONE aggregate — never a sum of the
 * 500 rows the list is capped at, which on a busy quarter would print a total
 * that quietly stops at the cap.
 */
export async function receiptsJournalTotals(window: JournalWindow, warehouseIds?: string[]) {
  // The intake rule itself (`intakeRuleSql`): over a calendar range this is
  // `intakeWhereSql` to the character, so the dashboard's intake figures and
  // this header are the same rows (#513). An EMPTY scope reads nothing.
  const [row] = await db.execute<{ receipts: number; boxes: string; kg: string; m3: string }>(sql`
    SELECT count(DISTINCT r.id)::int AS receipts,
      coalesce(sum(rl.box_count), 0) AS boxes,
      coalesce(sum(rl.total_weight_kg), 0) AS kg,
      coalesce(sum(rl.total_volume_m3), 0) AS m3
    FROM receipts r
    LEFT JOIN receipt_lots rl ON rl.receipt_id = r.id
    WHERE ${intakeRuleSql('r', journalWindowSql(window, 'r'), warehouseIds)}
  `);
  return {
    receipts: Number(row?.receipts ?? 0),
    boxes: Number(row?.boxes ?? 0),
    kg: Math.round(Number(row?.kg ?? 0) * 10) / 10,
    m3: Math.round(Number(row?.m3 ?? 0) * 1000) / 1000,
  };
}

export const JOURNAL_CAP = 500;

export async function receiptsJournal(window: JournalWindow, warehouseIds?: string[]) {
  const rows = await db
    .select({
      id: receipts.id,
      number: receipts.number,
      receivedAt: receipts.receivedAt,
      status: receipts.status,
      whCode: warehouses.code,
      clientCode: clients.clientCode,
      marking: receipts.unclaimedMarking,
      operator: sql<string | null>`(SELECT u.full_name FROM users u WHERE u.id = ${receipts.createdBy})`,
      lots: sql<number>`(SELECT count(*) FROM receipt_lots rl WHERE rl.receipt_id = ${receipts.id})`,
      boxCount: sql<number>`(SELECT coalesce(sum(rl.box_count), 0) FROM receipt_lots rl WHERE rl.receipt_id = ${receipts.id})`,
      kg: sql<string>`(SELECT coalesce(sum(rl.total_weight_kg), 0) FROM receipt_lots rl WHERE rl.receipt_id = ${receipts.id})`,
      m3: sql<string>`(SELECT coalesce(sum(rl.total_volume_m3), 0) FROM receipt_lots rl WHERE rl.receipt_id = ${receipts.id})`,
    })
    .from(receipts)
    .innerJoin(warehouses, eq(receipts.warehouseId, warehouses.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    // `receipts`, unaliased, is the name drizzle renders, so the shared
    // fragments take it as their alias; the correlated subqueries above name
    // their own tables (`rl`, `u`) and cannot capture it (#128). An EMPTY
    // scope reads nothing (`receiptScopeSql`).
    .where(sql`${journalWindowSql(window, 'receipts')} AND ${receiptScopeSql('receipts', warehouseIds)}`)
    .orderBy(desc(receipts.receivedAt))
    .limit(JOURNAL_CAP);
  return rows.map((r) => ({
    ...r,
    lots: Number(r.lots),
    boxCount: Number(r.boxCount),
    kg: Math.round(Number(r.kg) * 10) / 10,
    m3: Math.round(Number(r.m3) * 100) / 100,
  }));
}

/**
 * Prixods whose owner nobody has named yet, with cargo still to resolve — the
 * one list behind /reports/unclaimed, its XLSX, the /unclaimed pool, the
 * dashboard's «egasiz yuk» row (`unclaimedSummary`, the same WHERE) and the
 * morning svodka.
 *
 * «Still to resolve» is `UNCLAIMED_OPEN`: standing in a warehouse, or on a
 * truck (`boxesOnRoad`, printed «yo'lda» on every surface). It used to be
 * `in_stock` alone, so the unclaimed cargo that had crossed to Tashkent
 * (landed `ready_for_pickup`, like everything in a UZ warehouse) dropped off
 * every one of those surfaces exactly when its owner was likeliest to turn
 * up; and the pool listed prixods returned to their sender years ago.
 *
 * The age stays the RECEIPT's — how long nobody has claimed the goods, not how
 * long they have stood where they stand — counted in Tashkent calendar days at
 * `asOf` like every other «N kun» in the svodka (R5).
 */
export async function unclaimedReport(warehouseIds?: string[], asOf: Date = new Date()) {
  const rows = await db
    .select({
      id: receipts.id,
      number: receipts.number,
      marking: receipts.unclaimedMarking,
      sourceNote: receipts.sourceNote,
      whCode: warehouses.code,
      receivedAt: receipts.receivedAt,
      boxes: sql<number>`(
        SELECT count(*) FROM ${boxes} b JOIN receipt_lots rl ON b.lot_id = rl.id
        WHERE rl.receipt_id = ${receipts.id} AND b.status IN ${UNCLAIMED_OPEN_SQL}
      )`,
      boxesOnRoad: sql<number>`(
        SELECT count(*) FROM ${boxes} b JOIN receipt_lots rl ON b.lot_id = rl.id
        WHERE rl.receipt_id = ${receipts.id} AND b.status = 'in_transit'
      )`,
      kg: sql<string>`(SELECT coalesce(sum(rl.total_weight_kg), 0) FROM receipt_lots rl WHERE rl.receipt_id = ${receipts.id})`,
    })
    .from(receipts)
    .innerJoin(warehouses, eq(receipts.warehouseId, warehouses.id))
    .where(
      and(
        isNull(receipts.clientId),
        eq(receipts.status, 'confirmed'),
        warehouseIds?.length ? inArray(receipts.warehouseId, warehouseIds) : undefined,
      ),
    )
    .orderBy(asc(receipts.receivedAt));
  const today = tashkentDay(asOf);
  return rows
    .map((r) => ({
      ...r,
      boxes: Number(r.boxes),
      boxesOnRoad: Number(r.boxesOnRoad),
      kg: Math.round(Number(r.kg) * 10) / 10,
      days: calendarDaysBetween(tashkentDay(new Date(r.receivedAt)), today),
    }))
    .filter((r) => r.boxes > 0);
}

/** Client cargo history: every lot's journey summary (§13.6). */
export async function clientHistory(clientId: string) {
  const rows = await db
    .select({
      lotId: receiptLots.id,
      letter: receiptLots.letter,
      productNameZh: sql<string>`${lotZhShownSql(sql`${receiptLots}`)}`,
      productNameRu: sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`,
      boxCount: receiptLots.boxCount,
      receivedAt: receipts.receivedAt,
      whCode: warehouses.code,
      inStock: sql<number>`count(*) FILTER (WHERE ${boxes.status} IN ('in_stock', 'planned', 'loading'))`,
      inTransit: sql<number>`count(*) FILTER (WHERE ${boxes.status} = 'in_transit')`,
      ready: sql<number>`count(*) FILTER (WHERE ${boxes.status} = 'ready_for_pickup')`,
      issued: sql<number>`count(*) FILTER (WHERE ${boxes.status} = 'issued')`,
      lostVoid: sql<number>`count(*) FILTER (WHERE ${boxes.status} IN ('lost', 'void'))`,
      /*
       * The trucks the lot rode, each with its plate — an array, never a
       * joined string: the plate is printed by `truckName` (the one form), so
       * the screen can draw each truck as one unbreakable unit and the XLSX
       * can join the same names. A SQL `code || ' [' || plate || ']'` would
       * restate the rule without its omissions (blank, the code IS the
       * plate). Ordered by code, as the `string_agg(DISTINCT …)` it replaces.
       */
      trucks: sql<{ code: string; plate: string | null }[]>`coalesce((
        SELECT json_agg(json_build_object('code', t.code, 'plate', t.plate) ORDER BY t.code)
        FROM (
          SELECT DISTINCT bt.code, bt.vehicle_plate AS plate
          FROM box_movements bm
          JOIN ${boxes} b2 ON b2.id = bm.box_id
          JOIN ${batches} bt ON bt.id = bm.ref_id
          WHERE b2.lot_id = ${receiptLots.id} AND bm.ref_type = 'batch' AND bm.cause = 'batch_departed'
        ) t
      ), '[]'::json)`,
    })
    .from(receiptLots)
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .innerJoin(warehouses, eq(receipts.warehouseId, warehouses.id))
    .innerJoin(boxes, eq(boxes.lotId, receiptLots.id))
    .where(eq(receipts.clientId, clientId))
    .groupBy(receiptLots.id, receipts.receivedAt, warehouses.code)
    .orderBy(desc(receipts.receivedAt));
  return rows.map((r) => ({
    ...r,
    inStock: Number(r.inStock),
    inTransit: Number(r.inTransit),
    ready: Number(r.ready),
    issued: Number(r.issued),
    lostVoid: Number(r.lostVoid),
  }));
}

/**
 * Staff activity per user per day (§13.8): receipts, edits, prints, scans.
 * The day is Tashkent's (R5) — a `date_trunc` on a timestamptz cuts at the
 * SESSION's midnight, which on this server is UTC, so work done before 05:00
 * in the office — a Chinese warehouse's 07:00 start — was booked to the
 * previous day.
 */
export async function staffActivity(days: number) {
  const rows = await db.execute(sql`
    WITH audit AS (
      SELECT a.actor_id,
             (a.created_at AT TIME ZONE 'Asia/Tashkent')::date AS day,
             count(*) FILTER (WHERE a.entity_type = 'receipt' AND a.action = 'create') AS receipts,
             count(*) FILTER (WHERE a.action = 'update') AS edits,
             count(*) FILTER (WHERE a.action = 'label_print') AS prints,
             count(*) FILTER (WHERE a.action = 'export') AS exports
      FROM audit_log a
      WHERE a.created_at > now() - make_interval(days => ${days}) AND a.actor_id IS NOT NULL
      GROUP BY a.actor_id, day
    ), scans AS (
      SELECT s.scanned_by AS actor_id,
             (s.created_at AT TIME ZONE 'Asia/Tashkent')::date AS day,
             count(*) AS scans
      FROM scan_events s
      WHERE s.created_at > now() - make_interval(days => ${days})
        -- An office count (0112) writes one event per carton it moved; the
        -- logist who pressed once did not scan 400 boxes. «Hammasini qabul
        -- qilish» stays counted as it always was — a report's past is not
        -- rewritten by a round that did not touch it.
        AND (s.manual_reason IS NULL OR s.manual_reason NOT IN (${sql.join(
          COUNT_REASONS.map((r) => sql`${r}`),
          sql`, `,
        )}))
      GROUP BY s.scanned_by, day
    )
    SELECT coalesce(a.actor_id, s.actor_id) AS actor_id,
           coalesce(a.day, s.day) AS day,
           u.full_name,
           coalesce(a.receipts, 0) AS receipts,
           coalesce(a.edits, 0) AS edits,
           coalesce(a.prints, 0) AS prints,
           coalesce(a.exports, 0) AS exports,
           coalesce(s.scans, 0) AS scans
    FROM audit a
    FULL OUTER JOIN scans s ON s.actor_id = a.actor_id AND s.day = a.day
    JOIN users u ON u.id = coalesce(a.actor_id, s.actor_id)
    ORDER BY day DESC, u.full_name ASC
  `);
  return (rows as unknown as {
    day: string;
    full_name: string;
    receipts: string;
    edits: string;
    prints: string;
    exports: string;
    scans: string;
  }[]).map((r) => ({
    day: String(r.day).slice(0, 10),
    name: r.full_name,
    receipts: Number(r.receipts),
    edits: Number(r.edits),
    prints: Number(r.prints),
    exports: Number(r.exports),
    scans: Number(r.scans),
  }));
}

/** Label reprint log (§13.9): every label_print audit entry. */
export async function labelPrintLog(days: number) {
  const rows = await db.execute(sql`
    SELECT a.created_at, u.full_name, a.entity_id,
           a.after->>'count' AS count,
           r.number AS receipt_number
    FROM audit_log a
    JOIN users u ON u.id = a.actor_id
    LEFT JOIN receipts r ON r.id = a.entity_id
    WHERE a.action = 'label_print' AND a.created_at > now() - make_interval(days => ${days})
    ORDER BY a.created_at DESC
    LIMIT 300
  `);
  return (rows as unknown as {
    created_at: string;
    full_name: string;
    entity_id: string;
    count: string | null;
    receipt_number: string | null;
  }[]).map((r) => ({
    at: new Date(r.created_at),
    name: r.full_name,
    receiptId: r.entity_id,
    receiptNumber: r.receipt_number,
    count: r.count ? Number(r.count) : null,
  }));
}

/**
 * «Departed > N days ago with not one cost entry on it» (spec 6.9 warning;
 * the owner's «rasxodini yozmading», 2026-09-24). ONE predicate for the list
 * and its count (#513): the homes used to print `.length` of the 20-row
 * list, so the counter stopped at 20 however many trucks were bare (#977).
 * `${batches}.id` is #128's spelling — qualified whatever the select.
 */
function costMissingWhere(warnDays: number, warehouseIds?: string[]) {
  return and(
    inArray(batches.status, ['in_transit', 'arrived', 'unloaded', 'closed']),
    sql`${batches.departedAt} < now() - make_interval(days => ${warnDays})`,
    sql`NOT EXISTS (SELECT 1 FROM ${costEntries} ce WHERE ce.batch_id = ${batches}.id AND ce.voided_at IS NULL)`,
    warehouseIds?.length ? inArray(batches.originWarehouseId, warehouseIds) : undefined,
  );
}

/** Batches departed > N days ago with zero cost entries (spec 6.9 warning). */
export async function costMissingBatches(warnDays: number, warehouseIds?: string[]) {
  const dest = aliasedTable(warehouses, 'dest');
  const rows = await db
    .select({
      id: batches.id,
      code: batches.code,
      plate: batches.vehiclePlate,
      originCode: warehouses.code,
      destCode: dest.code,
      departedAt: batches.departedAt,
    })
    .from(batches)
    .innerJoin(warehouses, eq(batches.originWarehouseId, warehouses.id))
    .innerJoin(dest, eq(batches.destWarehouseId, dest.id))
    .where(costMissingWhere(warnDays, warehouseIds))
    .orderBy(asc(batches.departedAt))
    .limit(20);
  return rows;
}

/** How many such batches there are — the true number, not the list's length. */
export async function costMissingCount(warnDays: number): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(batches)
    .where(costMissingWhere(warnDays));
  return Number(row?.n ?? 0);
}
