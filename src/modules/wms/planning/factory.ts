import { sql, type SQL } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import type { PlanFactoryGood } from '../../platform/db/schema/wms';
import { logger } from '../../platform/logger';
import { truckName } from '../../platform/text/truck-name';
import { shelfBefore } from '../boxes/shelf';
import { ownerLooselyMatches } from '../pickups/owner-match';
import {
  foldMarking,
  ownerKeyOf,
  sumGoods,
  type FactoryOwner,
  type FactorySum,
  type OpenFactoryTrip,
} from './factory-view';
import { roadLock, shelfCartonSql } from './road';

export { ownerKeyOf, sumGoods, type FactoryOwner, type FactorySum, type OpenFactoryTrip } from './factory-view';

/**
 * Zavod reyslari planda — a plan may take cargo that is still at a factory
 * (docs/ZAVOD-PLANDA.md; the owner's «2 hammasi yulduzcha», 2026-12-22).
 *
 * What is picked is one OWNER's whole load on one pickup trip (2.3a). Nothing
 * of it is a carton yet, so a submit writes only the promise; the approval
 * makes it owed; and the moment the plan's origin receives the prixod its
 * cartons are reserved onto the truck by themselves (2.1a) — every one of them,
 * also past what the factory said (2.4a).
 *
 * This module is the only writer of `plan_factory_loads` and
 * `plan_factory_lots` (0156) and the one home of what is still awaited.
 *
 * LOCKS: trip → `roadLock(origin)` → load rows → cartons. The approval reads a
 * trip without locking it; whoever changes a trip settles under the same road
 * lock, so one of the two always sees the other.
 */

// ---------------------------------------------------------------------------
// The probe
// ---------------------------------------------------------------------------

declare const factoryBrand: unique symbol;
/** Whether 0156 is on this server — minted by `planFactoryReady()` alone, asked on the POOL (#714). */
export interface FactoryOn {
  readonly on: boolean;
  readonly [factoryBrand]: true;
}

const mint = (on: boolean): FactoryOn => ({ on }) as FactoryOn;
let ready = false;

export async function planFactoryReady(): Promise<FactoryOn> {
  if (ready) return mint(true);
  try {
    const rows = (await db.execute(
      sql`SELECT to_regclass('public.plan_factory_lots') IS NOT NULL AS ok`,
    )) as unknown as { ok: boolean }[];
    ready = rows[0]?.ok === true;
  } catch (err) {
    logger.error({ err }, '[plan-factory] could not ask whether 0156 is here');
    return mint(false);
  }
  return mint(ready);
}

/** Tests only: a server one migration behind, and forgetting what was learned. */
export function forgetPlanFactoryReady(): void {
  ready = false;
}
export function factoryOffForTest(): FactoryOn {
  return mint(false);
}

// ---------------------------------------------------------------------------
// Owners and figures
// ---------------------------------------------------------------------------

/** The lines of trip-line alias `line` that are owner (`client`, `marking`)'s. */
function lineOfOwnerSql(line: string, client: SQL, marking: SQL): SQL {
  const l = sql.raw(line);
  return sql`(CASE WHEN ${client} IS NOT NULL THEN ${l}.client_id = ${client}
                   ELSE ${l}.client_id IS NULL AND lower(btrim(coalesce(${l}.marking, ''))) = lower(btrim(${marking})) END)`;
}

/**
 * Nobody has received this trip line. The same fact as the pickups service's
 * `lineAnsweredSql`, restated because that module calls into this one; the two
 * are pinned equal by a test.
 */
function lineOpenSql(line: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM pickup_line_receipts oplr
                           JOIN receipts opr ON opr.id = oplr.receipt_id AND opr.voided_at IS NULL
                          WHERE oplr.line_id = ${sql.raw(line)}.id)`;
}

/**
 * A load that can still take cargo: an approved plan's current version, its
 * truck forming or loading, its loading not ended. Aliases `fl`, `fv`, `fp`,
 * `fb`.
 */
const LIVE_LOADS = sql`plan_factory_loads fl
    JOIN load_plan_versions fv ON fv.id = fl.version_id
    JOIN load_plans fp ON fp.id = fv.plan_id
    JOIN batches fb ON fb.id = fp.batch_id
   WHERE fl.status <> 'offered' AND fl.closed_at IS NULL
     AND fp.status IN ('approved', 'loading') AND fv.agent_verdict = 'approved'
     AND fv.version_no = fp.current_version_no
     AND fb.status IN ('forming', 'loading')`;

// ---------------------------------------------------------------------------
// What can be planned
// ---------------------------------------------------------------------------

/**
 * Every open trip bound for `warehouseId` with cargo nobody has received —
 * his 2.2a: also the ones that have not set off. The same trips /receive
 * lists (a trip that arrived two weeks ago and was never finished is the
 * logist's to close, not a truck to plan on).
 */
export async function openFactoryTrips(
  exec: Db | Tx,
  factory: FactoryOn,
  warehouseId: string,
): Promise<OpenFactoryTrip[]> {
  if (!factory.on) return [];
  const rows = (await exec.execute(sql`
    SELECT p.id AS pickup_id, p.code, p.vehicle_plate AS plate, p.status, p.planned_on::text AS planned_on,
           f.name AS factory, pkl.client_id, c.client_code, btrim(pkl.marking) AS marking, pkl.goods,
           coalesce(pkl.driver_boxes, pkl.factory_boxes)::int AS boxes,
           pkl.weight_kg::float8 AS kg, pkl.volume_m3::float8 AS m3
      FROM pickups p
      JOIN pickup_stops s ON s.pickup_id = p.id
      JOIN factories f ON f.id = s.factory_id
      JOIN pickup_lines pkl ON pkl.stop_id = s.id
      LEFT JOIN clients c ON c.id = pkl.client_id
     WHERE p.dest_warehouse_id = ${warehouseId}::uuid
       AND p.status IN ('planned', 'on_road', 'arrived')
       AND (p.status <> 'arrived' OR coalesce(p.arrived_at, p.created_at) > now() - interval '14 days')
       AND (pkl.client_id IS NOT NULL OR btrim(coalesce(pkl.marking, '')) <> '')
       AND ${lineOpenSql('pkl')}
     ORDER BY p.created_at DESC, p.id, s.seq, pkl.id
  `)) as unknown as {
    pickup_id: string;
    code: string;
    plate: string | null;
    status: OpenFactoryTrip['status'];
    planned_on: string | null;
    factory: string;
    client_id: string | null;
    client_code: string | null;
    marking: string | null;
    goods: string;
    boxes: number;
    kg: number | null;
    m3: number | null;
  }[];
  if (rows.length === 0) return [];
  const taken = (await exec.execute(sql`
    SELECT fl.pickup_id, fl.client_id, fl.marking, fb.code, fb.vehicle_plate AS plate
      FROM ${LIVE_LOADS} AND fl.status = 'owed' AND fp.origin_warehouse_id = ${warehouseId}::uuid
  `)) as unknown as { pickup_id: string; client_id: string | null; marking: string | null; code: string; plate: string | null }[];
  const takenBy = new Map(
    taken.map((t) => [
      `${t.pickup_id}|${ownerKeyOf({ clientId: t.client_id, marking: t.marking })}`,
      truckName(t.code, t.plate),
    ]),
  );
  const trips = new Map<string, OpenFactoryTrip>();
  for (const r of rows) {
    const trip = trips.get(r.pickup_id) ?? {
      pickupId: r.pickup_id,
      code: r.code,
      plate: r.plate,
      status: r.status,
      plannedOn: r.planned_on,
      factories: [],
      owners: [],
    };
    trips.set(r.pickup_id, trip);
    if (!trip.factories.includes(r.factory)) trip.factories.push(r.factory);
    const who: FactoryOwner = { clientId: r.client_id, marking: r.client_id ? null : r.marking };
    const key = ownerKeyOf(who);
    let owner = trip.owners.find((o) => o.key === key);
    if (!owner) {
      owner = {
        ...who,
        key,
        clientCode: r.client_code,
        goods: [],
        sum: sumGoods([]),
        takenBy: takenBy.get(`${r.pickup_id}|${key}`) ?? null,
      };
      trip.owners.push(owner);
    }
    owner.goods.push({ goods: r.goods, boxes: Number(r.boxes), kg: positive(r.kg), m3: positive(r.m3) });
    owner.sum = sumGoods(owner.goods);
  }
  return [...trips.values()];
}

/** A typed 0 is «nobody said» too: no carton weighs nothing. */
const positive = (v: number | null) => (v !== null && Number(v) > 0 ? Number(v) : null);

// ---------------------------------------------------------------------------
// Submit
// ---------------------------------------------------------------------------

export interface FactoryPick extends FactoryOwner {
  pickupId: string;
}

export type FactoryRefusal = { refused: 'factory_gone' | 'factory_taken'; detail: string };

/**
 * The picks of a submit, re-read here: the browser sends WHICH load and never
 * what is in it. Refused by name when a load is gone or already on another
 * truck.
 */
export async function readFactoryPicks(
  exec: Db | Tx,
  factory: FactoryOn,
  originWarehouseId: string,
  picks: readonly FactoryPick[],
): Promise<{ loads: { pick: FactoryPick; goods: PlanFactoryGood[]; sum: FactorySum }[] } | FactoryRefusal> {
  if (picks.length === 0) return { loads: [] };
  const trips = await openFactoryTrips(exec, factory, originWarehouseId);
  const byId = new Map(trips.map((t) => [t.pickupId, t]));
  const seen = new Set<string>();
  const loads: { pick: FactoryPick; goods: PlanFactoryGood[]; sum: FactorySum }[] = [];
  for (const pick of picks) {
    const key = ownerKeyOf(pick);
    if (seen.has(`${pick.pickupId}|${key}`)) continue;
    seen.add(`${pick.pickupId}|${key}`);
    const trip = byId.get(pick.pickupId);
    const owner = trip?.owners.find((o) => o.key === key);
    if (!trip || !owner) {
      return { refused: 'factory_gone', detail: await tripWord(exec, pick.pickupId) };
    }
    if (owner.takenBy) {
      return { refused: 'factory_taken', detail: `${trip.code} · ${owner.clientCode ?? owner.marking} → ${owner.takenBy}` };
    }
    loads.push({
      pick: { pickupId: trip.pickupId, clientId: owner.clientId, marking: owner.marking },
      goods: owner.goods,
      sum: owner.sum,
    });
  }
  return { loads };
}

async function tripWord(exec: Db | Tx, pickupId: string): Promise<string> {
  const rows = (await exec.execute(
    sql`SELECT code, vehicle_plate AS plate FROM pickups WHERE id = ${pickupId}::uuid`,
  )) as unknown as { code: string; plate: string | null }[];
  return rows[0] ? truckName(rows[0].code, rows[0].plate) : '';
}

/** The submit's write: promises, reserving nothing. */
export async function offerFactoryLoads(
  tx: Tx,
  versionId: string,
  loads: readonly { pick: FactoryPick; goods: PlanFactoryGood[]; sum: FactorySum }[],
): Promise<void> {
  for (const load of loads) {
    await tx.execute(sql`
      INSERT INTO plan_factory_loads (id, version_id, pickup_id, client_id, marking, goods, box_count)
      VALUES (gen_random_uuid(), ${versionId}::uuid, ${load.pick.pickupId}::uuid, ${load.pick.clientId}::uuid,
              ${load.pick.marking}, ${JSON.stringify(load.goods)}::text::jsonb, ${load.sum.boxes})
    `);
  }
}

// ---------------------------------------------------------------------------
// Settle
// ---------------------------------------------------------------------------

/** A load whose outcome differs from its promise — what the logist is told after the commit. */
export interface FactoryChange {
  loadId: string;
  truckId: string;
  truck: string;
  trip: string;
  owner: string;
  promised: number;
  came: number;
}

interface LoadRow {
  id: string;
  status: string;
  came: number;
  promised: number;
  client_id: string | null;
  client_code: string | null;
  marking: string | null;
  truck_id: string;
  truck_code: string;
  truck_plate: string | null;
  trip_code: string;
  trip_plate: string | null;
  still_open: boolean;
  now_came: number;
}

/**
 * Recompute every live load of a trip from the facts: a load is OWED while the
 * trip is open, still bound for the plan's origin, and holds a line of this
 * owner's nobody received; otherwise it CAME (something was claimed) or was
 * MISSED. Both directions on purpose — a voided prixod makes a load owed
 * again. The caller holds the trip and this takes the origin's road lock.
 */
export async function settleTripLoads(tx: Tx, factory: FactoryOn, pickupId: string): Promise<FactoryChange[]> {
  if (!factory.on) return [];
  await lockTripOrigins(tx, pickupId);
  return settleWhere(tx, sql`fl.pickup_id = ${pickupId}::uuid`);
}

/** The road locks of every origin a live load of this trip belongs to, plus its own destination. */
export async function lockTripOrigins(tx: Tx, pickupId: string): Promise<void> {
  const rows = (await tx.execute(sql`
    SELECT DISTINCT w FROM (
      SELECT p.dest_warehouse_id AS w FROM pickups p WHERE p.id = ${pickupId}::uuid
      UNION
      SELECT fp.origin_warehouse_id FROM ${LIVE_LOADS} AND fl.pickup_id = ${pickupId}::uuid
    ) o ORDER BY w
  `)) as unknown as { w: string }[];
  for (const r of rows) await roadLock(tx, r.w);
}

async function settleWhere(tx: Tx, where: SQL): Promise<FactoryChange[]> {
  await tx.execute(sql`
    SELECT id FROM plan_factory_loads
     WHERE id IN (SELECT fl.id FROM ${LIVE_LOADS} AND ${where}) ORDER BY id FOR UPDATE
  `);
  const rows = (await tx.execute(sql`
    SELECT fl.id, fl.status, fl.came_boxes AS came, fl.box_count AS promised, fl.client_id, c.client_code, fl.marking,
           fb.id AS truck_id, fb.code AS truck_code, fb.vehicle_plate AS truck_plate,
           t.code AS trip_code, t.vehicle_plate AS trip_plate,
           (t.status IN ('planned', 'on_road', 'arrived') AND t.dest_warehouse_id = fp.origin_warehouse_id
             AND EXISTS (SELECT 1 FROM pickup_stops s JOIN pickup_lines pkl ON pkl.stop_id = s.id
                          WHERE s.pickup_id = t.id AND ${lineOfOwnerSql('pkl', sql`fl.client_id`, sql`fl.marking`)}
                            AND ${lineOpenSql('pkl')})) AS still_open,
           coalesce((SELECT sum(x.boxes) FROM plan_factory_lots x
                       JOIN receipts xr ON xr.id = x.receipt_id AND xr.voided_at IS NULL
                      WHERE x.load_id = fl.id), 0)::int AS now_came
      FROM plan_factory_loads fl
      JOIN load_plan_versions fv ON fv.id = fl.version_id
      JOIN load_plans fp ON fp.id = fv.plan_id
      JOIN batches fb ON fb.id = fp.batch_id
      JOIN pickups t ON t.id = fl.pickup_id
      LEFT JOIN clients c ON c.id = fl.client_id
     WHERE fl.status <> 'offered' AND fl.closed_at IS NULL
       AND fp.status IN ('approved', 'loading') AND fv.agent_verdict = 'approved'
       AND fv.version_no = fp.current_version_no AND fb.status IN ('forming', 'loading')
       AND ${where}
     ORDER BY fl.id
  `)) as unknown as LoadRow[];
  const changes: FactoryChange[] = [];
  for (const r of rows) {
    const status = r.still_open ? 'owed' : r.now_came > 0 ? 'came' : 'missed';
    if (status === r.status && r.now_came === r.came) continue;
    await tx.execute(sql`
      UPDATE plan_factory_loads SET status = ${status}, came_boxes = ${r.now_came} WHERE id = ${r.id}::uuid
    `);
    if (status !== 'owed' && r.now_came !== r.promised) {
      changes.push({
        loadId: r.id,
        truckId: r.truck_id,
        truck: truckName(r.truck_code, r.truck_plate),
        trip: truckName(r.trip_code, r.trip_plate),
        owner: r.client_code ?? r.marking ?? '',
        promised: r.promised,
        came: r.now_came,
      });
    }
  }
  return changes;
}

// ---------------------------------------------------------------------------
// Claim — received cargo goes onto the truck by itself (2.1a, 2.4a)
// ---------------------------------------------------------------------------

/** Which of `loads` a prixod belongs to: the lines it answered, else its owner — never a guess between two. */
export function loadOfReceipt<L extends FactoryOwner & { clientCode: string | null }>(
  loads: readonly L[],
  receipt: { clientId: string | null; clientCode: string | null; marking: string | null },
  answered: readonly FactoryOwner[],
): L | null {
  if (answered.length > 0) {
    const keys = new Set(answered.map(ownerKeyOf));
    return loads.find((l) => keys.has(ownerKeyOf(l))) ?? null;
  }
  const mark = foldMarking(receipt.marking);
  const strict =
    (mark ? loads.find((l) => !l.clientId && foldMarking(l.marking) === mark) : undefined) ??
    (receipt.clientId ? loads.find((l) => l.clientId === receipt.clientId) : undefined);
  if (strict) return strict;
  const loose = loads.filter((l) => ownerLooselyMatches(l, receipt));
  return loose.length === 1 ? loose[0]! : null;
}

interface ClaimTarget extends FactoryOwner {
  id: string;
  clientCode: string | null;
  versionId: string;
  truckId: string;
  originId: string;
}

/**
 * A prixod has just been linked to a factory trip — received through it, or
 * tied to it on its card. If a live plan of THIS warehouse was promised its
 * load, every loose carton of it goes onto that truck now. Last thing in the
 * caller's transaction, the trip locked; answers what to tell the logist once
 * committed.
 */
export async function claimForReceipt(
  tx: Tx,
  factory: FactoryOn,
  receiptId: string,
  pickupId: string,
  actorId: string,
): Promise<FactoryChange[]> {
  if (!factory.on) return [];
  await lockTripOrigins(tx, pickupId);
  const targets = await claimTargets(tx, sql`fl.pickup_id = ${pickupId}::uuid`);
  if (targets.length > 0) await claimReceipt(tx, targets, receiptId, actorId);
  return settleWhere(tx, sql`fl.pickup_id = ${pickupId}::uuid`);
}

async function claimTargets(tx: Tx, where: SQL): Promise<ClaimTarget[]> {
  await tx.execute(sql`
    SELECT id FROM plan_factory_loads
     WHERE id IN (SELECT fl.id FROM ${LIVE_LOADS} AND ${where}) ORDER BY id FOR UPDATE
  `);
  const rows = (await tx.execute(sql`
    SELECT x.*, c.client_code FROM (
      SELECT fl.id, fl.client_id, fl.marking, fl.version_id, fb.id AS truck_id, fp.origin_warehouse_id AS origin_id
        FROM ${LIVE_LOADS} AND ${where}
    ) x LEFT JOIN clients c ON c.id = x.client_id ORDER BY x.id
  `)) as unknown as {
    id: string;
    client_id: string | null;
    client_code: string | null;
    marking: string | null;
    version_id: string;
    truck_id: string;
    origin_id: string;
  }[];
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    clientCode: r.client_code,
    marking: r.marking,
    versionId: r.version_id,
    truckId: r.truck_id,
    originId: r.origin_id,
  }));
}

async function claimReceipt(
  tx: Tx,
  targets: readonly ClaimTarget[],
  receiptId: string,
  actorId: string,
): Promise<void> {
  const [receipt] = (await tx.execute(sql`
    SELECT r.client_id, c.client_code, r.unclaimed_marking AS marking, r.warehouse_id
      FROM receipts r LEFT JOIN clients c ON c.id = r.client_id
     WHERE r.id = ${receiptId}::uuid AND r.voided_at IS NULL
  `)) as unknown as { client_id: string | null; client_code: string | null; marking: string | null; warehouse_id: string }[];
  if (!receipt) return;
  const answered = (await tx.execute(sql`
    SELECT DISTINCT pkl.client_id, pkl.marking FROM pickup_line_receipts a
      JOIN pickup_lines pkl ON pkl.id = a.line_id WHERE a.receipt_id = ${receiptId}::uuid
  `)) as unknown as { client_id: string | null; marking: string | null }[];
  const load = loadOfReceipt(
    targets.filter((t) => t.originId === receipt.warehouse_id),
    { clientId: receipt.client_id, clientCode: receipt.client_code, marking: receipt.marking },
    answered.map((a) => ({ clientId: a.client_id, marking: a.marking })),
  );
  if (!load) return;
  // A lot the plan already took from the shelf stays that line's.
  const cartons = (await tx.execute(sql`
    SELECT b.id, b.lot_id, b.status FROM boxes b
      JOIN receipt_lots l ON l.id = b.lot_id
     WHERE l.receipt_id = ${receiptId}::uuid AND ${shelfCartonSql('b', sql`${load.originId}::uuid`)}
       AND NOT EXISTS (SELECT 1 FROM load_plan_lines ol
                        WHERE ol.version_id = ${load.versionId}::uuid AND ol.lot_id = l.id AND ol.crate_id IS NULL
                          AND NOT EXISTS (SELECT 1 FROM plan_factory_lots xf WHERE xf.line_id = ol.id))
     ORDER BY b.lot_id, b.seq_in_lot
       FOR UPDATE OF b
  `)) as unknown as { id: string; lot_id: string; status: string }[];
  const byLot = new Map<string, { id: string; status: string }[]>();
  for (const c of cartons) byLot.set(c.lot_id, [...(byLot.get(c.lot_id) ?? []), c]);
  for (const [lotId, group] of byLot) {
    await reserve(tx, group, load.truckId, load.originId, actorId);
    await addToLine(tx, { loadId: load.id, versionId: load.versionId, lotId, receiptId, add: group.length });
  }
}

/** The approval's exact shape: planned, the truck, one `plan_approved` movement recording the shelf left. */
async function reserve(
  tx: Tx,
  cartons: readonly { id: string; status: string }[],
  truckId: string,
  originId: string,
  actorId: string,
): Promise<void> {
  if (cartons.length === 0) return;
  await tx.execute(sql`
    UPDATE boxes SET status = 'planned', current_batch_id = ${truckId}::uuid WHERE id IN (${uuids(cartons)})
  `);
  await tx.execute(sql`
    INSERT INTO box_movements
      (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id, actor_id)
    VALUES ${sql.join(
      cartons.map(
        (b) => sql`(${b.id}::uuid, ${originId}::uuid, ${originId}::uuid, ${b.status}, 'planned',
                    'plan_approved', 'batch', ${truckId}::uuid, ${actorId}::uuid)`,
      ),
      sql`, `,
    )}
  `);
}

const uuids = (rows: readonly { id: string }[]): SQL =>
  sql.join(
    rows.map((r) => sql`${r.id}::uuid`),
    sql`, `,
  );

/** The lot's own plan line for this load: written once, its count, kg and m³ always the lot's share. */
async function addToLine(
  tx: Tx,
  a: { loadId: string; versionId: string; lotId: string; receiptId: string; add: number },
): Promise<void> {
  const [existing] = (await tx.execute(sql`
    SELECT x.line_id, x.boxes FROM plan_factory_lots x JOIN load_plan_lines pl ON pl.id = x.line_id
     WHERE x.load_id = ${a.loadId}::uuid AND pl.lot_id = ${a.lotId}::uuid
  `)) as unknown as { line_id: string; boxes: number }[];
  if (existing) {
    await setLine(tx, existing.line_id, Number(existing.boxes) + a.add);
    return;
  }
  const [line] = (await tx.execute(sql`
    INSERT INTO load_plan_lines (id, version_id, lot_id, planned_box_count, planned_kg, planned_m3)
    SELECT gen_random_uuid(), ${a.versionId}::uuid, l.id, ${a.add}::int,
           round(l.total_weight_kg * ${a.add}::int / l.box_count, 3), round(l.total_volume_m3 * ${a.add}::int / l.box_count, 4)
      FROM receipt_lots l WHERE l.id = ${a.lotId}::uuid
    RETURNING id
  `)) as unknown as { id: string }[];
  await tx.execute(sql`
    INSERT INTO plan_factory_lots (line_id, load_id, receipt_id, boxes)
    VALUES (${line!.id}::uuid, ${a.loadId}::uuid, ${a.receiptId}::uuid, ${a.add})
  `);
}

async function setLine(tx: Tx, lineId: string, boxes: number): Promise<void> {
  if (boxes <= 0) {
    await tx.execute(sql`DELETE FROM load_plan_lines WHERE id = ${lineId}::uuid`);
    return;
  }
  await tx.execute(sql`
    UPDATE load_plan_lines pl
       SET planned_box_count = ${boxes}::int,
           planned_kg = round(l.total_weight_kg * ${boxes}::int / l.box_count, 3),
           planned_m3 = round(l.total_volume_m3 * ${boxes}::int / l.box_count, 4)
      FROM receipt_lots l WHERE pl.id = ${lineId}::uuid AND l.id = pl.lot_id
  `);
  await tx.execute(sql`UPDATE plan_factory_lots SET boxes = ${boxes} WHERE line_id = ${lineId}::uuid`);
}

// ---------------------------------------------------------------------------
// The approval
// ---------------------------------------------------------------------------

/**
 * The approval makes the version's factory loads owed, takes what was received
 * since the submit, and settles. The caller has taken `roadLock(origin)` and
 * written the plan's truck; everything is read again here, because the agent
 * may answer days after the submit.
 */
export async function approveFactoryLoads(
  tx: Tx,
  factory: FactoryOn,
  a: { versionId: string; planId: string; actorId: string },
): Promise<{ refused: null; changes: FactoryChange[] } | FactoryRefusal> {
  if (!factory.on) return { refused: null, changes: [] };
  const [taken] = (await tx.execute(sql`
    SELECT fb.code, fb.vehicle_plate AS plate, t.code AS trip, coalesce(c.client_code, fl.marking) AS owner
      FROM plan_factory_loads mine
      JOIN (SELECT fl.*, fb.id AS truck_id FROM ${LIVE_LOADS} AND fl.status = 'owed' AND fp.id <> ${a.planId}::uuid) fl
        ON fl.pickup_id = mine.pickup_id AND fl.client_id IS NOT DISTINCT FROM mine.client_id
       AND lower(btrim(coalesce(fl.marking, ''))) = lower(btrim(coalesce(mine.marking, '')))
      JOIN batches fb ON fb.id = fl.truck_id
      JOIN pickups t ON t.id = fl.pickup_id
      LEFT JOIN clients c ON c.id = fl.client_id
     WHERE mine.version_id = ${a.versionId}::uuid LIMIT 1
  `)) as unknown as { code: string; plate: string | null; trip: string; owner: string }[];
  if (taken) return { refused: 'factory_taken', detail: `${taken.trip} · ${taken.owner} → ${truckName(taken.code, taken.plate)}` };
  const owed = (await tx.execute(sql`
    UPDATE plan_factory_loads SET status = 'owed' WHERE version_id = ${a.versionId}::uuid AND status = 'offered'
    RETURNING id, pickup_id, created_at::text AS since
  `)) as unknown as { id: string; pickup_id: string; since: string }[];
  if (owed.length === 0) return { refused: null, changes: [] };
  const targets = await claimTargets(tx, sql`fl.version_id = ${a.versionId}::uuid`);
  for (const pickupId of [...new Set(owed.map((o) => o.pickup_id))]) {
    const since = owed.find((o) => o.pickup_id === pickupId)!.since;
    const mine = targets.filter((t) => owed.some((o) => o.id === t.id && o.pickup_id === pickupId));
    // Received while the agent was thinking — after the submit, or tied to
    // the trip after it. What stood here before the submit was on the shelf
    // list and is a line of its own if somebody wanted it.
    const received = (await tx.execute(sql`
      SELECT r.id FROM receipts r JOIN pickup_stops s ON s.id = r.pickup_stop_id
       WHERE s.pickup_id = ${pickupId}::uuid AND r.voided_at IS NULL
         AND (r.created_at >= ${since}::timestamptz
              OR EXISTS (SELECT 1 FROM pickup_line_receipts a
                          WHERE a.receipt_id = r.id AND a.created_at >= ${since}::timestamptz))
       ORDER BY r.id
    `)) as unknown as { id: string }[];
    for (const r of received) await claimReceipt(tx, mine, r.id, a.actorId);
  }
  const changes = await settleWhere(tx, sql`fl.version_id = ${a.versionId}::uuid`);
  const gone = changes.find((c) => c.came === 0);
  if (gone) return { refused: 'factory_gone', detail: `${gone.trip} · ${gone.owner}` };
  return { refused: null, changes };
}

// ---------------------------------------------------------------------------
// Giving cargo back: a prixod leaves its trip, is voided, or its lot is edited
// ---------------------------------------------------------------------------

/**
 * Take a prixod's factory-claimed cartons off their truck and back on the
 * shelf — those still only PLANNED. One already loaded stays where it stands
 * (the void refuses it by itself; a detach leaves it aboard, on its line).
 * The caller settles afterwards.
 */
export async function releaseReceipt(
  tx: Tx,
  factory: FactoryOn,
  receiptId: string,
  actorId: string,
): Promise<void> {
  if (!factory.on) return;
  const lots = await liveLotsOf(tx, sql`x.receipt_id = ${receiptId}::uuid`);
  for (const lot of lots) {
    const cartons = (await tx.execute(sql`
      SELECT id, status FROM boxes
       WHERE lot_id = ${lot.lot_id}::uuid AND status = 'planned' AND current_batch_id = ${lot.truck_id}::uuid
       ORDER BY seq_in_lot FOR UPDATE
    `)) as unknown as { id: string; status: string }[];
    if (cartons.length > 0) {
      const back = await shelfBefore(tx, lot.truck_id, cartons.map((c) => c.id));
      for (const status of new Set(back.values())) {
        const home = cartons.filter((c) => back.get(c.id) === status);
        await tx.execute(sql`
          UPDATE boxes SET status = ${status}, current_batch_id = NULL, flags = '[]'::jsonb WHERE id IN (${uuids(home)})
        `);
      }
      await tx.execute(sql`
        INSERT INTO box_movements
          (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id, actor_id)
        SELECT b.id, b.current_warehouse_id, b.current_warehouse_id, 'planned', b.status,
               'load_removed', 'batch', ${lot.truck_id}::uuid, ${actorId}::uuid
          FROM boxes b WHERE b.id IN (${uuids(cartons)})
      `);
    }
    await setLine(tx, lot.line_id, lot.boxes - cartons.length);
  }
}

interface LiveLot {
  line_id: string;
  load_id: string;
  lot_id: string;
  boxes: number;
  truck_id: string;
  origin_id: string;
  pickup_id: string;
}

async function liveLotsOf(exec: Db | Tx, where: SQL): Promise<LiveLot[]> {
  const rows = (await exec.execute(sql`
    SELECT x.line_id, x.load_id, x.boxes, x.receipt_id, pl.lot_id, o.truck_id, o.origin_id, o.pickup_id
      FROM plan_factory_lots x
      JOIN load_plan_lines pl ON pl.id = x.line_id
      JOIN (SELECT fl.id, fl.pickup_id, fb.id AS truck_id, fp.origin_warehouse_id AS origin_id FROM ${LIVE_LOADS}) o
        ON o.id = x.load_id
     WHERE ${where} ORDER BY pl.lot_id
  `)) as unknown as LiveLot[];
  return rows.map((r) => ({ ...r, boxes: Number(r.boxes) }));
}

/**
 * The lot of an `editLot` whose cartons a plan took BY ITSELF: nobody moved
 * them, so the warehouse may still correct what it has just typed. Null when
 * the lot is not such a lot; the caller then judges it exactly as before.
 */
export async function factoryLotOf(exec: Db | Tx, factory: FactoryOn, lotId: string): Promise<LiveLot | null> {
  if (!factory.on) return null;
  const lots = await liveLotsOf(exec, sql`pl.lot_id = ${lotId}::uuid`);
  return lots.length === 1 ? lots[0]! : null;
}

/**
 * Lend the lot's planned cartons to the edit: on the shelf for the length of
 * the transaction, with no movement — nothing moved. `takeBackLot` returns
 * them. Answers how many were lent, or null when the plan has moved on.
 */
export async function lendLot(tx: Tx, factory: FactoryOn, lotId: string): Promise<{ lot: LiveLot; ids: string[] } | null> {
  const seen = await factoryLotOf(tx, factory, lotId);
  if (!seen) return null;
  await tx.execute(sql`SELECT id FROM plan_factory_loads WHERE id = ${seen.load_id}::uuid FOR UPDATE`);
  const lot = await factoryLotOf(tx, factory, lotId);
  if (!lot || lot.load_id !== seen.load_id) return null;
  const rows = (await tx.execute(sql`
    UPDATE boxes SET status = 'in_stock', current_batch_id = NULL
     WHERE lot_id = ${lotId}::uuid AND status = 'planned' AND current_batch_id = ${lot.truck_id}::uuid
    RETURNING id
  `)) as unknown as { id: string }[];
  return { lot, ids: rows.map((r) => r.id) };
}

/** After the edit: what was lent goes back to the truck, a new carton joins it, the line takes the lot's new figures. */
export async function takeBackLot(
  tx: Tx,
  lent: { lot: LiveLot; ids: string[] },
  actorId: string,
): Promise<FactoryChange[]> {
  const cartons = (await tx.execute(sql`
    SELECT b.id, b.status FROM boxes b
     WHERE b.lot_id = ${lent.lot.lot_id}::uuid AND ${shelfCartonSql('b', sql`${lent.lot.origin_id}::uuid`)}
     ORDER BY b.seq_in_lot FOR UPDATE
  `)) as unknown as { id: string; status: string }[];
  const was = new Set(lent.ids);
  const home = cartons.filter((c) => was.has(c.id));
  const added = cartons.filter((c) => !was.has(c.id));
  if (home.length > 0) {
    await tx.execute(sql`
      UPDATE boxes SET status = 'planned', current_batch_id = ${lent.lot.truck_id}::uuid WHERE id IN (${uuids(home)})
    `);
  }
  await reserve(tx, added, lent.lot.truck_id, lent.lot.origin_id, actorId);
  await setLine(tx, lent.lot.line_id, lent.lot.boxes - lent.ids.length + cartons.length);
  return settleWhere(tx, sql`fl.id = ${lent.lot.load_id}::uuid`);
}

// ---------------------------------------------------------------------------
// The truck's loading ends
// ---------------------------------------------------------------------------

export interface FactoryMissed {
  trip: string;
  owner: string;
  boxes: number;
}

/**
 * «Yuklash tugadi» or a cancelled truck: what never came is written «kelmadi»
 * and no load of this truck takes anything after. The caller holds the truck.
 */
export async function closeTruckLoads(tx: Tx, factory: FactoryOn, truckId: string): Promise<FactoryMissed[]> {
  if (!factory.on) return [];
  const open = (await tx.execute(sql`
    SELECT fl.id, fl.status FROM plan_factory_loads fl
      JOIN load_plan_versions fv ON fv.id = fl.version_id
      JOIN load_plans fp ON fp.id = fv.plan_id
     WHERE fp.batch_id = ${truckId}::uuid AND fl.status <> 'offered' AND fl.closed_at IS NULL
     ORDER BY fl.id FOR UPDATE OF fl
  `)) as unknown as { id: string; status: string }[];
  if (open.length === 0) return [];
  await tx.execute(sql`
    UPDATE plan_factory_loads
       SET closed_at = now(), status = CASE WHEN status = 'owed' THEN 'missed' ELSE status END
     WHERE id IN (${uuids(open)})
  `);
  const owed = open.filter((l) => l.status === 'owed');
  if (owed.length === 0) return [];
  const rows = (await tx.execute(sql`
    SELECT t.code, t.vehicle_plate AS plate, coalesce(c.client_code, fl.marking) AS owner,
           greatest(fl.box_count - fl.came_boxes, 0)::int AS boxes
      FROM plan_factory_loads fl JOIN pickups t ON t.id = fl.pickup_id LEFT JOIN clients c ON c.id = fl.client_id
     WHERE fl.id IN (${uuids(owed)}) ORDER BY t.code, owner
  `)) as unknown as { code: string; plate: string | null; owner: string; boxes: number }[];
  return rows.map((r) => ({ trip: truckName(r.code, r.plate), owner: r.owner, boxes: Number(r.boxes) }));
}

/** Loads a truck still waits for — a departure refuses while there are any. */
export async function factoryOwedOnTruck(exec: Db | Tx, factory: FactoryOn, truckId: string): Promise<number> {
  if (!factory.on) return 0;
  const rows = (await exec.execute(sql`
    SELECT count(*)::int AS n FROM ${LIVE_LOADS} AND fl.status = 'owed' AND fb.id = ${truckId}::uuid
  `)) as unknown as { n: number }[];
  return Number(rows[0]?.n ?? 0);
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

export interface FactoryLoadView extends FactoryOwner {
  id: string;
  pickupId: string;
  tripCode: string;
  tripPlate: string | null;
  tripStatus: string;
  plannedOn: string | null;
  factories: string[];
  clientCode: string | null;
  goods: PlanFactoryGood[];
  sum: FactorySum;
  status: 'offered' | 'owed' | 'came' | 'missed';
  promised: number;
  came: number;
  /**
   * What is still to come, as the trip says it NOW: an offered plan's whole
   * promise, an owed load's lines nobody has received. Empty once it came or
   * was missed. Counted off the lines and not `promised - came`: a factory
   * that sent more on its first line would read «0 awaited» while the second
   * line is still on the road.
   */
  waiting: PlanFactoryGood[];
}

async function loadViews(exec: Db | Tx, where: SQL): Promise<FactoryLoadView[]> {
  const rows = (await exec.execute(sql`
    SELECT fl.id, fl.pickup_id, t.code, t.vehicle_plate AS plate, t.status AS trip_status, t.planned_on::text AS planned_on,
           (SELECT array_agg(f.name ORDER BY s.seq) FROM pickup_stops s JOIN factories f ON f.id = s.factory_id
             WHERE s.pickup_id = t.id AND EXISTS (SELECT 1 FROM pickup_lines pkl WHERE pkl.stop_id = s.id
                    AND ${lineOfOwnerSql('pkl', sql`fl.client_id`, sql`fl.marking`)})) AS factories,
           fl.client_id, c.client_code, fl.marking, fl.goods, fl.status, fl.box_count, fl.came_boxes,
           (SELECT jsonb_agg(jsonb_build_object('goods', pkl.goods, 'boxes', coalesce(pkl.driver_boxes, pkl.factory_boxes),
                                                'kg', pkl.weight_kg, 'm3', pkl.volume_m3) ORDER BY s.seq, pkl.id)
              FROM pickup_stops s JOIN pickup_lines pkl ON pkl.stop_id = s.id
             WHERE fl.status = 'owed' AND s.pickup_id = t.id
               AND ${lineOfOwnerSql('pkl', sql`fl.client_id`, sql`fl.marking`)} AND ${lineOpenSql('pkl')}) AS open_goods
      FROM plan_factory_loads fl
      JOIN load_plan_versions fv ON fv.id = fl.version_id
      JOIN load_plans fp ON fp.id = fv.plan_id
      JOIN pickups t ON t.id = fl.pickup_id
      LEFT JOIN clients c ON c.id = fl.client_id
     WHERE ${where} ORDER BY t.code, coalesce(c.client_code, fl.marking), fl.id
  `)) as unknown as {
    id: string;
    pickup_id: string;
    code: string;
    plate: string | null;
    trip_status: string;
    planned_on: string | null;
    factories: string[] | null;
    client_id: string | null;
    client_code: string | null;
    marking: string | null;
    goods: PlanFactoryGood[];
    status: FactoryLoadView['status'];
    box_count: number;
    came_boxes: number;
    open_goods: PlanFactoryGood[] | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    pickupId: r.pickup_id,
    tripCode: r.code,
    tripPlate: r.plate,
    tripStatus: r.trip_status,
    plannedOn: r.planned_on,
    factories: r.factories ?? [],
    clientId: r.client_id,
    clientCode: r.client_code,
    marking: r.marking,
    goods: r.goods,
    sum: sumGoods(r.goods),
    status: r.status,
    promised: Number(r.box_count),
    came: Number(r.came_boxes),
    waiting:
      r.status === 'offered'
        ? r.goods
        : (r.open_goods ?? []).map((g) => ({ ...g, boxes: Number(g.boxes), kg: positive(g.kg), m3: positive(g.m3) })),
  }));
}

/** A plan version's factory loads, whatever became of them — the plan card and the agent's sheet. */
export async function factoryOfVersion(
  exec: Db | Tx,
  factory: FactoryOn,
  versionId: string,
): Promise<FactoryLoadView[]> {
  return factory.on ? loadViews(exec, sql`fl.version_id = ${versionId}::uuid`) : [];
}

/** What each of these trucks still waits for from a factory. */
export async function factoryAwaitedByTruck(
  exec: Db | Tx,
  factory: FactoryOn,
  truckIds: readonly string[],
): Promise<Map<string, FactoryLoadView[]>> {
  const out = new Map<string, FactoryLoadView[]>();
  if (!factory.on || truckIds.length === 0) return out;
  const owner = (await exec.execute(sql`
    SELECT fl.id, fb.id AS truck_id FROM ${LIVE_LOADS} AND fl.status = 'owed'
       AND fb.id IN (${uuids(truckIds.map((id) => ({ id })))})
  `)) as unknown as { id: string; truck_id: string }[];
  if (owner.length === 0) return out;
  const views = await loadViews(exec, sql`fl.id IN (${uuids(owner)})`);
  const truckOf = new Map(owner.map((o) => [o.id, o.truck_id]));
  for (const v of views) {
    const truck = truckOf.get(v.id)!;
    out.set(truck, [...(out.get(truck) ?? []), v]);
  }
  return out;
}

/** Has a plan ever promised this client's factory cargo? 0156 stands wherever a later migration's probe already said yes. */
export const clientInFactoryPlanSql = (client: SQL): SQL => sql`EXISTS (SELECT 1 FROM plan_factory_loads WHERE client_id = ${client})`;

/**
 * Cartons a truck's loading ended without, as a value beside `batches` — the
 * trucks' register counts them short, as it counts the road's (`roadMissedSql`).
 */
export function factoryMissedSql(factory: FactoryOn, batch: SQL): SQL {
  if (!factory.on) return sql`0`;
  return sql`coalesce((
    SELECT sum(greatest(mfl.box_count - mfl.came_boxes, 0)) FROM plan_factory_loads mfl
      JOIN load_plan_versions mfv ON mfv.id = mfl.version_id
      JOIN load_plans mfp ON mfp.id = mfv.plan_id
     WHERE mfp.batch_id = ${batch} AND mfl.status = 'missed'
  ), 0)`;
}
