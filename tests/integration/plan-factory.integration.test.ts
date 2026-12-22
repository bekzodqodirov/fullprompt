import 'dotenv/config';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  boxes,
  clientNotices,
  clients,
  events,
  notifications,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import type { Actor } from '@/modules/platform/rbac/authorize';
import { confirmReceipt, voidReceipt } from '@/modules/wms/receipts/service';
import { editLot } from '@/modules/wms/receipts/edit';
import { awaitedLines } from '@/modules/wms/planning/factory-view';
import { buildAgentXlsx } from '@/modules/wms/documents/agent-xlsx';
import { DOC } from '@/modules/wms/documents/labels';
import { recordVerdict, submitPlan } from '@/modules/wms/planning/service';
import {
  factoryAwaitedByTruck,
  factoryMissedSql,
  factoryOffForTest,
  factoryOfVersion,
  openFactoryTrips,
  planFactoryReady,
} from '@/modules/wms/planning/factory';
import {
  cancelPickup,
  closePickup,
  collectStop,
  createPickup,
  linkReceiptToStop,
  loadPickup,
  resolveLineOwners,
  saveFactory,
  updatePickupHeader,
} from '@/modules/wms/pickups/service';
import { departBatch, finishLoading, ingestLoadScans } from '@/modules/wms/scanning/service';
import { cancelBatch } from '@/modules/wms/scanning/unload';

/**
 * Zavod yuki planda (docs/ZAVOD-PLANDA.md; the owner's 2.1a 2.2a 2.3a 2.4a,
 * 2026-12-22): a plan may take a factory trip's cargo before anybody received
 * it, and the prixod that receives it puts every carton of it on that truck by
 * itself. Through the real services, end to end.
 *
 * Its own warehouses and factory; the warehouses are DEACTIVATED at the end,
 * never deleted (audit_log FK).
 */

const S = String(Date.now()).slice(-6);
let actorId: string;
const W = { yw: '', ka: '', gz: '' };
let factoryId: string;
const madeClients: string[] = [];
const madeTrucks: string[] = [];
const madeTrips: string[] = [];
const ctx = () => ({ actorId });
const editor = (): Actor =>
  ({
    id: actorId,
    permissions: new Set(['receipts.edit', 'plans.manage']),
    roles: ['admin'],
    warehouseScoped: false,
    warehouseIds: [],
  }) as unknown as Actor;

async function mintWarehouse(code: string) {
  const [row] = await db
    .insert(warehouses)
    .values({ code, batchPrefix: code, name: `Zavod plan ${code}`, country: 'CN', type: 'origin', timezone: 'Asia/Shanghai' })
    .returning({ id: warehouses.id });
  return row!.id;
}

let seq = 0;
async function mkClient() {
  seq += 1;
  const code = `F${String(seq).padStart(2, '0')}${S}`;
  const [row] = await db.insert(clients).values({ clientCode: code, name: `Zavod plan ${code}` }).returning({ id: clients.id });
  madeClients.push(row!.id);
  return { id: row!.id, code };
}

type LineSpec = { owner: string; goods?: string; boxes: number; kg?: number; m3?: number };
async function mkTrip(lines: LineSpec[], destWarehouseId = W.yw) {
  const resolved = await resolveLineOwners(
    lines.map((l) => ({
      owner: l.owner,
      goods: l.goods ?? `Tovar ${l.owner}`,
      factoryBoxes: l.boxes,
      weightKg: l.kg ?? null,
      volumeM3: l.m3 ?? null,
    })),
  );
  seq += 1;
  const trip = await createPickup(
    { destWarehouseId, vehiclePlate: `浙${seq}`, stops: [{ factoryId, lines: resolved }] } as never,
    ctx(),
  );
  madeTrips.push(trip.id);
  const full = (await loadPickup(trip.id))!;
  return { id: trip.id, code: trip.code, stopId: full.stops[0]!.id, lineIds: full.stops[0]!.lines.map((l) => l.id) };
}

async function receive(a: {
  clientId: string | null;
  marking?: string;
  counts: number[];
  stopId?: string | null;
  lineIds?: string[];
  warehouseId?: string;
}) {
  const receiptId = uuidv4();
  const lotIds = a.counts.map(() => uuidv4());
  await db.insert(attachments).values(
    lotIds.map((id) => ({
      entityType: 'receipt_lot',
      entityId: id,
      kind: 'photo',
      storageKey: `plan-factory/${id}`,
      fileName: 'x.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1,
      uploadedBy: actorId,
    })),
  );
  await confirmReceipt(
    {
      receiptId,
      warehouseId: a.warehouseId ?? W.yw,
      clientId: a.clientId,
      dealId: null,
      unclaimedMarking: a.marking ?? '',
      lots: a.counts.map((n, i) => ({
        id: lotIds[i],
        productNameZh: `工厂货${i}`,
        productNameRu: '',
        boxCount: n,
        dimsMode: 'mixed',
        totalWeightKg: n * 10,
        totalVolumeM3: n * 0.1,
        note: '',
      })),
      extraCosts: [],
      pickupStopId: a.stopId ?? null,
      pickupLineIds: a.lineIds,
    } as never,
    ctx(),
  );
  return { receiptId, lotIds };
}

type Pick = { pickupId: string; clientId: string | null; marking: string | null };
const submit = (factory: Pick[], lines: { lotId: string; boxCount: number }[] = [], planId?: string) =>
  submitPlan({ planId, originWarehouseId: W.yw, destWarehouseId: W.ka, lines, factory } as never, ctx());

async function approve(versionId: string) {
  const { batch } = await recordVerdict({ versionId, verdict: 'approved' } as never, ctx());
  madeTrucks.push(batch!.id);
  return batch!;
}

const on = () => planFactoryReady();
const loadsOf = async (versionId: string) =>
  (await factoryOfVersion(db, await on(), versionId)).map((l) => `${l.status}:${l.came}/${l.promised}`);

/** «status» counts of a lot, `@T` while it points at the truck. */
async function statusOf(lotId: string, truckId?: string) {
  const rows = await db.select().from(boxes).where(eq(boxes.lotId, lotId)).orderBy(asc(boxes.seqInLot));
  const out: Record<string, number> = {};
  for (const b of rows) {
    const k = `${b.status}${b.currentBatchId ? (b.currentBatchId === truckId ? '@T' : '@?') : ''}`;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

async function planLines(versionId: string) {
  return (await db.execute(sql`
    SELECT pl.lot_id, pl.planned_box_count AS n, pl.planned_kg::float8 AS kg, pl.planned_m3::float8 AS m3
      FROM load_plan_lines pl WHERE pl.version_id = ${versionId}::uuid ORDER BY n
  `)) as unknown as { lot_id: string; n: number; kg: number; m3: number }[];
}

const alarmsOf = async (truckId: string) =>
  (
    await db
      .select({ payload: notifications.payload })
      .from(notifications)
      .where(sql`${notifications.type} = 'PlanFactoryDiffers' AND ${notifications.payload}->>'text' LIKE ${`%${truckId}%`}`)
      .orderBy(asc(notifications.createdAt))
  ).map((n) => (n.payload as { text: string }).text);

const scan = (batchId: string, code: string) => ({
  clientEventUuid: uuidv4(),
  batchId,
  code,
  method: 'qr' as const,
  addedOnSpot: false,
  scannedAt: new Date().toISOString(),
});
async function loadAll(truckId: string, lotId: string, take?: number) {
  const rows = await db.select().from(boxes).where(eq(boxes.lotId, lotId)).orderBy(asc(boxes.seqInLot));
  const acks = await ingestLoadScans(rows.slice(0, take).map((b) => scan(truckId, b.shortCode)), ctx());
  expect(acks.every((a) => a.result === 'ok')).toBe(true);
}

beforeAll(async () => {
  actorId = (await db.select({ id: users.id }).from(users).where(eq(users.active, true)).limit(1))[0]!.id;
  W.yw = await mintWarehouse(`FYW${S}`);
  W.ka = await mintWarehouse(`FKA${S}`);
  W.gz = await mintWarehouse(`FGZ${S}`);
  factoryId = (await saveFactory({ name: `Plan zavodi ${S}` }, ctx())).id;
});

afterAll(async () => {
  for (const id of madeTrucks) {
    await db.delete(notifications).where(sql`${notifications.payload}->>'text' LIKE ${`%${id}%`}`);
  }
  if (madeTrucks.length) {
    const mine = await db.select({ id: events.id }).from(events).where(inArray(events.entityId, madeTrucks));
    if (mine.length) {
      await db.delete(notifications).where(inArray(notifications.eventId, mine.map((e) => e.id)));
      await db.delete(events).where(inArray(events.id, mine.map((e) => e.id)));
    }
  }
  if (madeClients.length) await db.delete(clientNotices).where(inArray(clientNotices.clientId, madeClients));
  // An open trip or a live promise would be the next file's input (#154).
  if (madeTrips.length) {
    await db.execute(sql`UPDATE pickups SET status = 'cancelled', cancelled_at = coalesce(cancelled_at, now())
      WHERE id IN (${sql.join(madeTrips.map((t) => sql`${t}::uuid`), sql`, `)}) AND status IN ('planned', 'on_road', 'arrived')`);
  }
  await db.execute(sql`UPDATE factories SET active = false WHERE id = ${factoryId}::uuid`);
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, Object.values(W)));
  await pgClient.end();
});

describe('what a plan is offered (2.2a, 2.3a)', () => {
  it('every open trip to this warehouse, one entry per owner, and «unknown» never reads as 0', async () => {
    const a = await mkClient();
    const trip = await mkTrip([
      { owner: a.code, boxes: 10, kg: 100, m3: 1 },
      { owner: a.code, goods: 'Ikkinchi', boxes: 4 },
      { owner: `M${S}`, boxes: 3, kg: 30 },
    ]);
    const other = await mkTrip([{ owner: a.code, boxes: 9 }], W.gz);
    const trips = await openFactoryTrips(db, await on(), W.yw);
    expect(trips.find((t) => t.pickupId === other.id)).toBeUndefined();
    const mine = trips.find((t) => t.pickupId === trip.id)!;
    // Not set off yet, and offered all the same.
    expect(mine).toMatchObject({ status: 'planned', factories: [`Plan zavodi ${S}`] });
    expect(mine.owners).toHaveLength(2);
    expect(mine.owners.find((o) => o.clientId === a.id)).toMatchObject({
      clientCode: a.code,
      takenBy: null,
      sum: { boxes: 14, kg: 100, m3: 1, boxesWithoutKg: 4, boxesWithoutM3: 4 },
    });
    expect(mine.owners.find((o) => !o.clientId)!.sum).toMatchObject({ boxes: 3, kg: 30, boxesWithoutM3: 3 });
    // One migration behind: nothing, and no query that could fail.
    expect(await openFactoryTrips(db, factoryOffForTest(), W.yw)).toEqual([]);
  });
});

describe('received cargo goes onto the truck by itself (2.1a)', () => {
  it('every carton of the owner, lot by lot, with its own kg and m³; another owner stays free', async () => {
    const [a, b] = [await mkClient(), await mkClient()];
    const trip = await mkTrip([{ owner: a.code, boxes: 5 }, { owner: b.code, boxes: 2 }]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    expect(await loadsOf(sub.version.id)).toEqual(['offered:0/5']);
    const truck = await approve(sub.version.id);
    expect(await loadsOf(sub.version.id)).toEqual(['owed:0/5']);
    expect((await factoryAwaitedByTruck(db, await on(), [truck.id])).get(truck.id)).toHaveLength(1);

    const theirs = await receive({ clientId: b.id, counts: [2], stopId: trip.stopId, lineIds: [trip.lineIds[1]!] });
    expect(await statusOf(theirs.lotIds[0]!)).toEqual({ in_stock: 2 });

    const mine = await receive({ clientId: a.id, counts: [2, 3], stopId: trip.stopId, lineIds: [trip.lineIds[0]!] });
    expect(await statusOf(mine.lotIds[0]!, truck.id)).toEqual({ 'planned@T': 2 });
    expect(await statusOf(mine.lotIds[1]!, truck.id)).toEqual({ 'planned@T': 3 });
    expect(await planLines(sub.version.id)).toEqual([
      { lot_id: mine.lotIds[0], n: 2, kg: 20, m3: 0.2 },
      { lot_id: mine.lotIds[1], n: 3, kg: 30, m3: 0.3 },
    ]);
    expect(await loadsOf(sub.version.id)).toEqual(['came:5/5']);
    // As promised: nobody is told anything.
    expect(await alarmsOf(truck.id)).toEqual([]);
    expect((await factoryAwaitedByTruck(db, await on(), [truck.id])).size).toBe(0);

    await loadAll(truck.id, mine.lotIds[0]!);
    await loadAll(truck.id, mine.lotIds[1]!);
    await finishLoading(truck.id, ctx());
    await departBatch(truck.id, ctx());
    expect(await statusOf(mine.lotIds[1]!, truck.id)).toEqual({ 'in_transit@T': 3 });
  });

  it('cargo received WITHOUT the trip is not taken, and joins when it is tied to it on the card', async () => {
    const a = await mkClient();
    const trip = await mkTrip([{ owner: a.code, boxes: 4 }]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    const truck = await approve(sub.version.id);
    const r = await receive({ clientId: a.id, counts: [4] });
    expect(await statusOf(r.lotIds[0]!)).toEqual({ in_stock: 4 });
    await linkReceiptToStop(r.receiptId, trip.stopId, ctx(), trip.lineIds);
    expect(await statusOf(r.lotIds[0]!, truck.id)).toEqual({ 'planned@T': 4 });
    // …and untying it gives the cartons back, the plan line gone with them.
    await linkReceiptToStop(r.receiptId, null, ctx());
    expect(await statusOf(r.lotIds[0]!)).toEqual({ in_stock: 4 });
    expect(await planLines(sub.version.id)).toEqual([]);
  });

  it('a marking load is found by its marking, whatever case it was typed in', async () => {
    const trip = await mkTrip([{ owner: `Mark-${S}`, boxes: 2 }]);
    const sub = await submit([{ pickupId: trip.id, clientId: null, marking: `mark-${S}` }]);
    const truck = await approve(sub.version.id);
    const r = await receive({ clientId: null, marking: `MARK-${S}`, counts: [2], stopId: trip.stopId, lineIds: trip.lineIds });
    expect(await statusOf(r.lotIds[0]!, truck.id)).toEqual({ 'planned@T': 2 });
  });
});

describe('more or fewer than the factory said (2.4a)', () => {
  it('all of them go on the truck and the logist is told once', async () => {
    const a = await mkClient();
    const trip = await mkTrip([{ owner: a.code, boxes: 10 }]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    const truck = await approve(sub.version.id);
    const r = await receive({ clientId: a.id, counts: [12], stopId: trip.stopId, lineIds: trip.lineIds });
    expect(await statusOf(r.lotIds[0]!, truck.id)).toEqual({ 'planned@T': 12 });
    expect(await loadsOf(sub.version.id)).toEqual(['came:12/10']);
    const told = await alarmsOf(truck.id);
    expect(new Set(told).size).toBe(1);
    expect(told[0]).toContain('zavod 10 degan, 12 keldi (+2)');
    expect(told[0]).toContain(trip.code);
  });

  it('a trip cancelled or closed without the cargo is «kelmadi», and is told', async () => {
    const [a, b] = [await mkClient(), await mkClient()];
    const gone = await mkTrip([{ owner: a.code, boxes: 6 }]);
    const shut = await mkTrip([{ owner: b.code, boxes: 7 }]);
    const sub = await submit([
      { pickupId: gone.id, clientId: a.id, marking: null },
      { pickupId: shut.id, clientId: b.id, marking: null },
    ]);
    const truck = await approve(sub.version.id);
    await cancelPickup(gone.id, 'zavod bermadi', ctx());
    await collectStop(shut.stopId, {}, ctx());
    await closePickup(shut.id, { reason: 'yuk olinmadi' }, ctx(), { mayMarkNoCost: false });
    expect((await loadsOf(sub.version.id)).sort()).toEqual(['missed:0/6', 'missed:0/7']);
    expect((await alarmsOf(truck.id)).join('\n')).toContain('6 karobka kutilgan edi, kelmaydi');
  });

  it('a trip sent to another warehouse stops being owed here, and is owed again when it is sent back', async () => {
    const a = await mkClient();
    const trip = await mkTrip([{ owner: a.code, boxes: 3 }]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    await approve(sub.version.id);
    await updatePickupHeader(trip.id, { destWarehouseId: W.gz } as never, ctx());
    expect(await loadsOf(sub.version.id)).toEqual(['missed:0/3']);
    await updatePickupHeader(trip.id, { destWarehouseId: W.yw } as never, ctx());
    expect(await loadsOf(sub.version.id)).toEqual(['owed:0/3']);
  });
});

describe('the prixod is corrected after the plan took it', () => {
  it('the warehouse still fixes its own count and weight; the truck and the plan line follow', async () => {
    const a = await mkClient();
    const trip = await mkTrip([{ owner: a.code, boxes: 5 }]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    const truck = await approve(sub.version.id);
    const r = await receive({ clientId: a.id, counts: [5], stopId: trip.stopId, lineIds: trip.lineIds });
    const lotId = r.lotIds[0]!;
    const fix = (boxCount: number, kg: number, m3: number) =>
      editLot(
        { lotId, productNameZh: '工厂货0', productNameRu: '', boxCount, totalWeightKg: kg, totalVolumeM3: m3, note: null } as Parameters<typeof editLot>[0],
        editor(),
        ctx(),
      );
    await fix(7, 140, 1.4);
    expect(await statusOf(lotId, truck.id)).toEqual({ 'planned@T': 7 });
    expect(await planLines(sub.version.id)).toEqual([{ lot_id: lotId, n: 7, kg: 140, m3: 1.4 }]);
    await fix(4, 80, 0.8);
    expect(await statusOf(lotId, truck.id)).toMatchObject({ 'planned@T': 4 });
    expect((await planLines(sub.version.id))[0]).toMatchObject({ n: 4, kg: 80, m3: 0.8 });
    // Once a carton is loaded the lot is locked, as every lot is.
    await loadAll(truck.id, lotId, 1);
    await expect(fix(6, 80, 0.8)).rejects.toThrow();
  });

  it('a voided prixod leaves the truck, and while the trip is open the load is owed again', async () => {
    const [a, b] = [await mkClient(), await mkClient()];
    const trip = await mkTrip([{ owner: a.code, boxes: 3 }, { owner: b.code, boxes: 1 }]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    const truck = await approve(sub.version.id);
    const first = await receive({ clientId: a.id, counts: [3], stopId: trip.stopId, lineIds: [trip.lineIds[0]!] });
    await voidReceipt(first.receiptId, 'xato kiritildi', ctx());
    expect(await statusOf(first.lotIds[0]!)).toEqual({ void: 3 });
    expect(await loadsOf(sub.version.id)).toEqual(['owed:0/3']);
    const again = await receive({ clientId: a.id, counts: [3], stopId: trip.stopId, lineIds: [trip.lineIds[0]!] });
    expect(await statusOf(again.lotIds[0]!, truck.id)).toEqual({ 'planned@T': 3 });
    expect(await loadsOf(sub.version.id)).toEqual(['came:3/3']);
  });
});

describe('one load, one truck', () => {
  it('a load promised to a truck is refused by name at the next submit AND at the next approval', async () => {
    const a = await mkClient();
    const trip = await mkTrip([{ owner: a.code, boxes: 8 }]);
    const pick = { pickupId: trip.id, clientId: a.id, marking: null };
    const first = await submit([pick]);
    const second = await submit([pick]);
    const truck = await approve(first.version.id);
    await expect(submit([pick])).rejects.toMatchObject({ code: 'factory_taken', detail: expect.stringContaining(truck.code) });
    await expect(
      recordVerdict({ versionId: second.version.id, verdict: 'approved' } as never, ctx()),
    ).rejects.toMatchObject({ code: 'factory_taken' });
    // The first truck is cancelled: the load is free again.
    await cancelBatch(truck.id, 'mashina kelmadi', ctx());
    expect((await openFactoryTrips(db, await on(), W.yw)).find((t) => t.pickupId === trip.id)!.owners[0]!.takenBy).toBeNull();
    await approve(second.version.id);
  });

  it('two approvals at the same moment: one truck gets it', async () => {
    const a = await mkClient();
    const trip = await mkTrip([{ owner: a.code, boxes: 8 }]);
    const pick = { pickupId: trip.id, clientId: a.id, marking: null };
    const subs = [await submit([pick]), await submit([pick])];
    const both = await Promise.allSettled(subs.map((s) => approve(s.version.id)));
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('received while the agent was thinking: the approval takes it; received before the submit: refused as gone', async () => {
    const [a, b] = [await mkClient(), await mkClient()];
    const trip = await mkTrip([{ owner: a.code, boxes: 2 }, { owner: b.code, boxes: 1 }]);
    const pick = { pickupId: trip.id, clientId: a.id, marking: null };
    const sub = await submit([pick]);
    const r = await receive({ clientId: a.id, counts: [2], stopId: trip.stopId, lineIds: [trip.lineIds[0]!] });
    expect(await statusOf(r.lotIds[0]!)).toEqual({ in_stock: 2 });
    const truck = await approve(sub.version.id);
    expect(await statusOf(r.lotIds[0]!, truck.id)).toEqual({ 'planned@T': 2 });
    await expect(submit([pick])).rejects.toMatchObject({ code: 'factory_gone', detail: expect.stringContaining(trip.code) });
  });

  it('the cargo is received at the very moment of the approval: on the truck, once, whoever is first', async () => {
    const a = await mkClient();
    for (let i = 0; i < 4; i++) {
      const trip = await mkTrip([{ owner: a.code, boxes: 3 }]);
      const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
      const [truck, r] = await Promise.all([
        approve(sub.version.id),
        receive({ clientId: a.id, counts: [3], stopId: trip.stopId, lineIds: trip.lineIds }),
      ]);
      expect(await statusOf(r.lotIds[0]!, truck.id)).toEqual({ 'planned@T': 3 });
      expect(await loadsOf(sub.version.id)).toEqual(['came:3/3']);
    }
  });
});

describe('the loading ends without it', () => {
  it('departing is refused while it is awaited; «yuklash tugadi» writes «kelmadi» and frees it for the next plan', async () => {
    const [a, b] = [await mkClient(), await mkClient()];
    const shelf = await receive({ clientId: b.id, counts: [2] });
    const trip = await mkTrip([{ owner: a.code, boxes: 9 }]);
    const pick = { pickupId: trip.id, clientId: a.id, marking: null };
    const sub = await submit([pick], [{ lotId: shelf.lotIds[0]!, boxCount: 2 }]);
    const truck = await approve(sub.version.id);
    await loadAll(truck.id, shelf.lotIds[0]!);
    await expect(departBatch(truck.id, ctx())).rejects.toMatchObject({ code: 'factory_owed_open' });
    const done = await finishLoading(truck.id, ctx());
    expect(done.factoryMissed).toContain(`${a.code} ×9`);
    expect(await loadsOf(sub.version.id)).toEqual(['missed:0/9']);
    await departBatch(truck.id, ctx());
    // It came the next day: this truck takes nothing…
    const next = await submit([pick]);
    const truck2 = await approve(next.version.id);
    const r = await receive({ clientId: a.id, counts: [9], stopId: trip.stopId, lineIds: trip.lineIds });
    // …and the next plan's truck does.
    expect(await statusOf(r.lotIds[0]!, truck2.id)).toEqual({ 'planned@T': 9 });
    expect(await loadsOf(sub.version.id)).toEqual(['missed:0/9']);
  });

  it('part of it came: the part rides, the rest is «kelmadi»', async () => {
    const a = await mkClient();
    const trip = await mkTrip([{ owner: a.code, goods: 'x', boxes: 4 }, { owner: a.code, goods: 'y', boxes: 6 }]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    const truck = await approve(sub.version.id);
    const r = await receive({ clientId: a.id, counts: [4], stopId: trip.stopId, lineIds: [trip.lineIds[0]!] });
    expect(await loadsOf(sub.version.id)).toEqual(['owed:4/10']);
    await loadAll(truck.id, r.lotIds[0]!);
    const done = await finishLoading(truck.id, ctx());
    expect(done.factoryMissed).toContain(`${a.code} ×6`);
    await departBatch(truck.id, ctx());
  });
});

describe('what the screens and the agent read of it', () => {
  /** The agent's sheet from the first factory heading down, as «text | text». */
  async function sheetOf(planId: string, versionNo: number) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildAgentXlsx(planId, versionNo))! as never);
    const out: string[] = [];
    book.worksheets[0]!.eachRow((row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (c) => {
        const v = String(c.value ?? '');
        if (v && v !== cells.at(-1)) cells.push(v);
      });
      out.push(cells.join(' | '));
    });
    return out;
  }

  it('the agent’s sheet: a block of its own, one row per good, unknown figures blank and counted', async () => {
    const a = await mkClient();
    const trip = await mkTrip([
      { owner: a.code, goods: 'Stul', boxes: 10, kg: 100, m3: 0.5 },
      { owner: a.code, goods: 'Stol', boxes: 4 },
    ]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    const rows = await sheetOf(sub.plan.id, 1);
    const at = rows.findIndex((r) => r.startsWith(DOC.fromFactory));
    expect(at).toBeGreaterThan(-1);
    expect(rows[at]).toContain('14 ');
    expect(rows[at]).toContain('100.0 кг (4 кор.: не указано / not stated)');
    expect(rows[at]).toContain('0.500 м³ (4 кор.: не указано / not stated)');
    expect(rows[at + 1]).toMatch(new RegExp(`^${a.code} \\| Stul \\| 10 \\| 100 \\| 0.5 \\| 200 \\| ${trip.code} `));
    expect(rows[at + 1]).toContain(`Plan zavodi ${S}`);
    // Blank cells, not zeros: the count is followed by the trip.
    expect(rows[at + 2]).toMatch(new RegExp(`^${a.code} \\| Stol \\| 4 \\| ${trip.code} `));
  });

  it('a part received leaves only the open lines awaited, even when it came with more than promised', async () => {
    const a = await mkClient();
    const trip = await mkTrip([
      { owner: a.code, goods: 'Birinchi', boxes: 4 },
      { owner: a.code, goods: 'Ikkinchi', boxes: 6, kg: 60 },
    ]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    const truck = await approve(sub.version.id);
    // Twelve came on the first line alone: «promised − came» would say 0.
    await receive({ clientId: a.id, counts: [12], stopId: trip.stopId, lineIds: [trip.lineIds[0]!] });
    const waiting = async () =>
      awaitedLines((await factoryAwaitedByTruck(db, await on(), [truck.id])).get(truck.id) ?? []);
    expect(await waiting()).toMatchObject([{ cargo: a.code, boxes: 6, trip: expect.stringContaining(trip.code) }]);
    const rows = await sheetOf(sub.plan.id, 1);
    const at = rows.findIndex((r) => r.startsWith(DOC.fromFactory));
    expect(rows[at + 1]).toContain('Ikkinchi | 6 | 60');
    // What came stands above it as a received lot, once.
    expect(rows.filter((r) => r.includes('Birinchi'))).toEqual([]);
    expect(rows.slice(0, at).some((r) => r.includes('工厂货0') && r.includes('12'))).toBe(true);
  });

  it('what was missed: «Не пришло» on the sheet, short in the register, awaited nowhere', async () => {
    const a = await mkClient();
    const trip = await mkTrip([
      { owner: a.code, goods: 'Birinchi', boxes: 4 },
      { owner: a.code, goods: 'Ikkinchi', boxes: 6 },
    ]);
    const sub = await submit([{ pickupId: trip.id, clientId: a.id, marking: null }]);
    const truck = await approve(sub.version.id);
    const r = await receive({ clientId: a.id, counts: [4], stopId: trip.stopId, lineIds: [trip.lineIds[0]!] });
    await loadAll(truck.id, r.lotIds[0]!);
    await finishLoading(truck.id, ctx());
    const missed = async (factory: Awaited<ReturnType<typeof on>>) => {
      const [row] = (await db.execute(
        sql`SELECT ${factoryMissedSql(factory, sql`${truck.id}::uuid`)} AS n`,
      )) as unknown as { n: string | number }[];
      return Number(row!.n);
    };
    expect(await missed(await on())).toBe(6);
    expect(await missed(factoryOffForTest())).toBe(0);
    expect((await factoryAwaitedByTruck(db, await on(), [truck.id])).get(truck.id) ?? []).toEqual([]);
    const rows = await sheetOf(sub.plan.id, 1);
    const at = rows.findIndex((x) => x.startsWith(DOC.notCame));
    expect(at).toBeGreaterThan(-1);
    expect(rows[at + 1]).toContain('Birinchi, Ikkinchi | 6');
    expect(rows.some((x) => x.startsWith(DOC.fromFactory))).toBe(false);
    await departBatch(truck.id, ctx());
  });
});
