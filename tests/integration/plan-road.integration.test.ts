import 'dotenv/config';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  batches,
  boxes,
  boxMovements,
  clientNotices,
  clients,
  events,
  lotCompositionLines,
  lotCompositions,
  notifications,
  planLineRoad,
  planRoadClaims,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { PlanError, recordVerdict, submitPlan } from '@/modules/wms/planning/service';
import { anyRoadOwedFor, lotSplitAt, planRoadReady, roadOwedForTruck } from '@/modules/wms/planning/road';
import { plannableStock, roadStock, withRoad } from '@/modules/wms/planning/stock';
import { batchRegister } from '@/modules/wms/reports/queries';
import { departBatch, finishLoading, ingestLoadScans, removeLoadedCode, ScanError } from '@/modules/wms/scanning/service';
import { countAcceptLot } from '@/modules/wms/scanning/count-accept';
import { ingestUnloadScans, unloadRemaining } from '@/modules/wms/scanning/unload';
import { countDoorFor } from '@/modules/wms/scanning/count-door';
import { countLoadLot, countLoadPanel } from '@/modules/wms/scanning/count-load';
import { acceptFoundBox } from '@/modules/wms/inventory/service';

/**
 * Yo'ldagi yuk (docs/YOLDAGI-YUK.md; the owner's 1a 2a 3a 4a 5a, 2026-10-27):
 * a plan at Horgos may take cartons still on a truck from Yiwu, the approval
 * reserves the shelf and OWES the rest, the landing reserves the owed cartons
 * onto the truck in its own transaction, and «yuklash tugadi» keeps what did
 * not come as MISSED. Through the real services, end to end.
 *
 * Its own warehouses — a Chinese origin (Yiwu's shape), a Chinese hub
 * (Horgos's), a Chinese destination for the onward trucks, and an Uzbek
 * collection warehouse for the notice case — DEACTIVATED at the end, never
 * deleted (audit_log FK). The cargo stays: a truck's history is data (#183).
 */

const S = String(Date.now()).slice(-6);
let actorId: string;
const W = { yw: '', hor: '', ka: '', and: '', tas: '' };
const madeClients: string[] = [];
const madeBatches: string[] = [];
const ctx = () => ({ actorId });

async function mintWarehouse(code: string, type: string, country: string) {
  const [row] = await db
    .insert(warehouses)
    .values({ code, batchPrefix: code, name: `Yo'l ${code}`, country, type, timezone: 'Asia/Shanghai' })
    .returning({ id: warehouses.id });
  return row!.id;
}

let seq = 0;
async function mkLot(warehouseId: string, boxCount: number) {
  seq += 1;
  const [client] = await db
    .insert(clients)
    .values({ clientCode: `YR${seq}${S}`.slice(0, 10), name: `Yo'l ${seq} ${S}` })
    .returning({ id: clients.id });
  madeClients.push(client!.id);
  const lotId = uuidv4();
  const receiptId = uuidv4();
  await db.insert(attachments).values({
    entityType: 'receipt_lot',
    entityId: lotId,
    kind: 'photo',
    storageKey: `road/${lotId}`,
    fileName: 'x.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1,
    uploadedBy: actorId,
  });
  await confirmReceipt(
    {
      receiptId,
      warehouseId,
      clientId: client!.id,
      dealId: null,
      unclaimedMarking: '',
      lots: [
        {
          id: lotId,
          productNameZh: '路上的货',
          boxCount,
          dimsMode: 'uniform',
          boxLengthCm: 50,
          boxWidthCm: 40,
          boxHeightCm: 30,
          boxWeightKg: 10,
        },
      ],
      extraCosts: [],
    } as never,
    ctx(),
  );
  const rows = await db.select().from(boxes).where(eq(boxes.lotId, lotId)).orderBy(asc(boxes.seqInLot));
  return { lotId, receiptId, clientId: client!.id, boxes: rows.map((b) => ({ id: b.id, code: b.shortCode })) };
}
type Lot = Awaited<ReturnType<typeof mkLot>>;

const qr = (batchId: string, code: string) => ({
  clientEventUuid: uuidv4(),
  batchId,
  code,
  method: 'qr' as const,
  addedOnSpot: false,
  scannedAt: new Date().toISOString(),
});

async function submit(origin: string, dest: string, lines: { lot: Lot; take: number }[], road: boolean) {
  return submitPlan(
    {
      originWarehouseId: origin,
      destWarehouseId: dest,
      lines: lines.map((l) => ({ lotId: l.lot.lotId, boxCount: l.take })),
      road,
    } as never,
    ctx(),
  );
}

async function approve(versionId: string) {
  const { batch } = await recordVerdict({ versionId, verdict: 'approved' } as never, ctx());
  madeBatches.push(batch!.id);
  return batch!;
}

/**
 * A truck from `origin` to `dest` carrying `take` of `lot` (all by default),
 * loaded and departed — the road. The approval reserves the lowest numbers
 * first, so the cartons it carries are the next `take` still on the shelf.
 */
async function roadTruck(origin: string, dest: string, lot: Lot, take = lot.boxes.length, skip = 0) {
  const sub = await submit(origin, dest, [{ lot, take }], false);
  const truck = await approve(sub.version.id);
  const acks = await ingestLoadScans(lot.boxes.slice(skip, skip + take).map((b) => qr(truck.id, b.code)), ctx());
  expect(acks.every((a) => a.result === 'ok')).toBe(true);
  await finishLoading(truck.id, ctx());
  await departBatch(truck.id, ctx());
  return truck;
}

/** «seq:status» per carton, `@O` / `@I` while it points at the named truck. */
async function statusOf(lot: Lot, trucks: Record<string, string> = {}) {
  const rows = await db.select().from(boxes).where(eq(boxes.lotId, lot.lotId)).orderBy(asc(boxes.seqInLot));
  const name = new Map(Object.entries(trucks).map(([k, v]) => [v, k]));
  return rows.map(
    (b) => `${b.seqInLot}:${b.status}${b.currentBatchId ? `@${name.get(b.currentBatchId) ?? '?'}` : ''}`,
  );
}

async function roadRow(versionId: string, lot: Lot) {
  const rows = await db.execute(sql`
    SELECT plr.road_box_count, plr.road_owed, plr.road_missed FROM plan_line_road plr
      JOIN load_plan_lines pl ON pl.id = plr.line_id
     WHERE pl.version_id = ${versionId}::uuid AND pl.lot_id = ${lot.lotId}::uuid`);
  const r = (rows as unknown as { road_box_count: number; road_owed: number; road_missed: number }[])[0];
  return r ? { part: Number(r.road_box_count), owed: Number(r.road_owed), missed: Number(r.road_missed) } : null;
}

const office = (warehouseId: string) =>
  countDoorFor({ id: actorId, permissions: new Set(['plans.manage']), warehouseScoped: false, warehouseIds: [] }, warehouseId)!;

beforeAll(async () => {
  actorId = (await db.select({ id: users.id }).from(users).where(eq(users.active, true)).limit(1))[0]!.id;
  W.yw = await mintWarehouse(`RYW${S}`, 'origin', 'CN');
  W.hor = await mintWarehouse(`RHO${S}`, 'hub', 'CN');
  W.ka = await mintWarehouse(`RKA${S}`, 'hub', 'CN');
  W.and = await mintWarehouse(`RAN${S}`, 'customs', 'UZ');
  W.tas = await mintWarehouse(`RTA${S}`, 'distribution', 'UZ');
});

afterAll(async () => {
  if (madeBatches.length) {
    const mine = await db.select({ id: events.id }).from(events).where(inArray(events.entityId, madeBatches));
    if (mine.length) {
      await db.delete(notifications).where(inArray(notifications.eventId, mine.map((e) => e.id)));
      await db.delete(events).where(inArray(events.id, mine.map((e) => e.id)));
    }
    const codes = (await db.select({ code: batches.code }).from(batches).where(inArray(batches.id, madeBatches))).map(
      (b) => b.code,
    );
    for (const code of codes) {
      await db.delete(notifications).where(sql`${notifications.payload}->>'text' LIKE ${`%${code}%`}`);
    }
  }
  if (madeClients.length) await db.delete(clientNotices).where(inArray(clientNotices.clientId, madeClients));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, Object.values(W)));
  await pgClient.end();
});

describe('the submit splits each line shelf first, and the road answers only with the box ticked', () => {
  it('takes shelf + road, records the road part, and refuses beyond it', async () => {
    const onRoad = await mkLot(W.yw, 6);
    await roadTruck(W.yw, W.hor, onRoad);
    const shelf = await mkLot(W.hor, 2);
    const split = await lotSplitAt(db, W.hor, [onRoad.lotId, shelf.lotId]);
    expect(split.get(onRoad.lotId)).toMatchObject({ shelf: 0, road: 6, owed: 0, roadFree: 6 });
    expect(split.get(shelf.lotId)).toMatchObject({ shelf: 2, road: 0 });

    // Unticked: the road is invisible, exactly as before.
    await expect(submit(W.hor, W.ka, [{ lot: onRoad, take: 4 }], false)).rejects.toMatchObject({
      code: 'insufficient_stock',
    });
    // Ticked: shelf first — a shelf lot has no road part, a road lot is all road.
    const sub = await submit(W.hor, W.ka, [{ lot: onRoad, take: 4 }, { lot: shelf, take: 2 }], true);
    expect(await roadRow(sub.version.id, onRoad)).toEqual({ part: 4, owed: 0, missed: 0 });
    expect(await roadRow(sub.version.id, shelf)).toBeNull();
    // More than shelf + road: refused with the number that IS there.
    await expect(submit(W.hor, W.ka, [{ lot: onRoad, take: 7 }], true)).rejects.toMatchObject({
      code: 'insufficient_stock',
      detail: `${onRoad.lotId}:6`,
    });
  });
});

describe('the approval reserves the shelf and owes the road; the landing reserves what it owes', () => {
  it('lands the owed cartons onto the truck in the landing itself, and leaves the rest free', async () => {
    const lot = await mkLot(W.yw, 6);
    const inbound = await roadTruck(W.yw, W.hor, lot);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 4 }], true);
    const truck = await approve(sub.version.id);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 4, owed: 4, missed: 0 });
    const T = { I: inbound.id, O: truck.id };
    expect(await statusOf(lot, T)).toEqual(Array.from({ length: 6 }, (_, i) => `${i + 1}:in_transit@I`));

    // Three land by phone: all three are the plan's at once.
    const acks = await ingestUnloadScans(lot.boxes.slice(0, 3).map((b) => qr(inbound.id, b.code)), ctx());
    expect(acks.map((a) => a.result)).toEqual(['ok', 'ok', 'ok']);
    expect((await statusOf(lot, T)).slice(0, 3)).toEqual(['1:planned@O', '2:planned@O', '3:planned@O']);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 4, owed: 1, missed: 0 });
    // The reservation is the approval's shape: from = to = the shelf, its status recorded.
    const reserved = await db
      .select({ from: boxMovements.fromStatus, to: boxMovements.toStatus, fromWh: boxMovements.fromWarehouseId })
      .from(boxMovements)
      .where(
        and(
          eq(boxMovements.refId, truck.id),
          eq(boxMovements.cause, 'plan_approved'),
          inArray(boxMovements.boxId, lot.boxes.slice(0, 3).map((b) => b.id)),
        ),
      );
    expect(reserved).toEqual(Array(3).fill({ from: 'in_stock', to: 'planned', fromWh: W.hor }));
    const claims = await db
      .select({ inbound: planRoadClaims.inboundBatchId })
      .from(planRoadClaims)
      .where(inArray(planRoadClaims.boxId, lot.boxes.slice(0, 3).map((b) => b.id)));
    expect(claims).toEqual(Array(3).fill({ inbound: inbound.id }));

    // The rest of the truck: one more is owed, two are nobody's.
    await unloadRemaining(inbound.id, ctx());
    expect((await statusOf(lot, T)).slice(3)).toEqual(['4:planned@O', '5:in_stock', '6:in_stock']);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 4, owed: 0, missed: 0 });
  });

  it('a stale scan of a carton this truck already landed is a duplicate — never a rogue un-reservation', async () => {
    const lot = await mkLot(W.yw, 2);
    const inbound = await roadTruck(W.yw, W.hor, lot);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 2 }], true);
    const truck = await approve(sub.version.id);
    await unloadRemaining(inbound.id, ctx());
    const T = { I: inbound.id, O: truck.id };
    expect(await statusOf(lot, T)).toEqual(['1:planned@O', '2:planned@O']);
    // The phone that scanned carton 1 offline comes back online with a new event id.
    const [stale] = await ingestUnloadScans([qr(inbound.id, lot.boxes[0]!.code)], ctx());
    expect(stale!.result).toBe('duplicate');
    expect(await statusOf(lot, T)).toEqual(['1:planned@O', '2:planned@O']);
    const flags = await db.select({ flags: boxes.flags }).from(boxes).where(eq(boxes.id, lot.boxes[0]!.id));
    expect(flags[0]!.flags).toEqual([]);
  });

  it('a road part the road can no longer give is refused at the approval, not owed for ever', async () => {
    const lot = await mkLot(W.yw, 3);
    await roadTruck(W.yw, W.hor, lot);
    const first = await submit(W.hor, W.ka, [{ lot, take: 3 }], true);
    const second = await submit(W.hor, W.ka, [{ lot, take: 2 }], true);
    await approve(first.version.id);
    // The first approval owes all three; the road holds three.
    await expect(
      recordVerdict({ versionId: second.version.id, verdict: 'approved' } as never, ctx()),
    ).rejects.toMatchObject({ code: 'insufficient_stock' });
  });

  it('two presses of one approval make one truck', async () => {
    const lot = await mkLot(W.yw, 2);
    await roadTruck(W.yw, W.hor, lot);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 2 }], true);
    const both = await Promise.allSettled([
      recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx()),
      recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx()),
    ]);
    const won = both.filter((r) => r.status === 'fulfilled');
    expect(won).toHaveLength(1);
    const lost = both.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(PlanError);
    expect((lost.reason as PlanError).code).toBe('verdict_already_recorded');
    madeBatches.push((won[0] as PromiseFulfilledResult<{ batch: { id: string } }>).value.batch.id);
  });
});

describe('the loading ends without the road part (4a)', () => {
  it('«yuklash tugadi» keeps it as missed, a later landing claims nothing, and the count door asks only for the shelf', async () => {
    // Two of the lot already landed here, three still on the road.
    const lot = await mkLot(W.yw, 5);
    const first = await roadTruck(W.yw, W.hor, lot, 2, 0);
    await unloadRemaining(first.id, ctx());
    const inbound = await roadTruck(W.yw, W.hor, lot, 3, 2);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 5 }], true);
    const truck = await approve(sub.version.id);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 3, missed: 0 });
    // The count door's number is what can be on the truck: the two here.
    const before = await countLoadPanel({ id: truck.id, originWarehouseId: W.hor });
    expect(before.rows.find((r) => r.lotId === lot.lotId)?.plan).toBe(2);
    // Departing with the road part still owed is refused — «yuklash tugadi» first.
    await ingestLoadScans(lot.boxes.slice(0, 2).map((b) => qr(truck.id, b.code)), ctx());
    await expect(departBatch(truck.id, ctx())).rejects.toMatchObject({ code: 'road_owed_open' });

    expect(await anyRoadOwedFor(db, await planRoadReady(), [lot.lotId])).toBe(true);
    const done = await finishLoading(truck.id, ctx());
    expect(done.roadMissed).toBe(3);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 0, missed: 3 });
    // Nothing owed any more: the annul's refusal lifts.
    expect(await anyRoadOwedFor(db, await planRoadReady(), [lot.lotId])).toBe(false);
    // The register's ⤵️ counts the road part that never came (4a: short as today).
    const register = await batchRegister([W.hor]);
    expect(Number(register.find((r) => r.id === truck.id)?.short)).toBe(3);
    // The agent sheet files the three that never came under their own heading
    // — never under the truck that brought the two, never «received here»
    // (review numbers#4).
    const { buildAgentXlsx } = await import('@/modules/wms/documents/agent-xlsx');
    const ExcelJS = (await import('exceljs')).default;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildAgentXlsx(sub.plan.id, sub.version.versionNo))! as unknown as ArrayBuffer);
    const cells: string[][] = [];
    book.worksheets[0]!.eachRow((row) => cells.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ''))));
    const notCame = cells.findIndex((r) => r[0]!.startsWith('Не пришло / Did not come'));
    expect(notCame).toBeGreaterThan(0);
    expect(cells[notCame]![0]).toContain('3 Коробок');
    expect(cells[notCame + 1]![3]).toBe('3');
    const landed = cells.findIndex((r) => r[0]!.includes(first.code));
    expect(cells[landed + 1]![3]).toBe('2');
    expect(cells.some((r) => r[0]!.startsWith('Принято на складе'))).toBe(false);

    // The same plan with a TARKIB on the lot (docs/TARKIB-TUZATISH.md §4): a
    // row per good in each block, the two blocks cut out of the plan's
    // positions ONCE — so a good's cartons over «came on the first truck» and
    // «did not come» are the typed 3 + 1 + 1, and each block's rows add up to
    // that block's own heading. Three goods on purpose: with two, every split
    // of a lot this small comes out right even when each block is priced from
    // position 0 (measured) — with these three that prints «А» four times and
    // «В» never.
    await db.insert(lotCompositions).values({ lotId: lot.lotId, seenBoxCount: 5, savedBy: actorId });
    await db.insert(lotCompositionLines).values([
      { lotId: lot.lotId, seq: 1, name: 'Товар А', cartons: 3, weightKg: '30', volumeM3: '0.18' },
      { lotId: lot.lotId, seq: 2, name: 'Товар Б', cartons: 1, weightKg: '10', volumeM3: '0.06' },
      { lotId: lot.lotId, seq: 3, name: 'Товар В', cartons: 1, weightKg: '10', volumeM3: '0.06' },
    ]);
    const composed = new ExcelJS.Workbook();
    await composed.xlsx.load((await buildAgentXlsx(sub.plan.id, sub.version.versionNo))! as unknown as ArrayBuffer);
    const goods: string[][] = [];
    composed.worksheets[0]!.eachRow((row) => goods.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ''))));
    // A block's goods: the rows under its heading, up to the next heading
    // (a heading has no product cell).
    const under = (heading: number) => {
      const out: (string | undefined)[][] = [];
      for (let at = heading + 1; at < goods.length && (goods[at]![1] ?? '') !== ''; at += 1) {
        const r = goods[at]!;
        out.push([r[1], r[3], r[4], r[5]]);
      }
      return out;
    };
    const cameAt = goods.findIndex((r) => r[0]!.includes(first.code));
    const notCameAt = goods.findIndex((r) => r[0]!.startsWith('Не пришло / Did not come'));
    // The lot's own (Chinese) name rides the first row of each block: no good
    // is the name on the cartons, and the agent reads Chinese.
    expect(under(cameAt)).toEqual([['Товар А\nНа коробке / On the carton: 路上的货', '2', '20', '0.12']]);
    expect(goods[cameAt]![0]).toContain('2 Коробок / Boxes · 20.0 кг · 0.120 м³');
    expect(under(notCameAt)).toEqual([
      ['Товар А\nНа коробке / On the carton: 路上的货', '1', '10', '0.06'],
      ['Товар Б', '1', '10', '0.06'],
      ['Товар В', '1', '10', '0.06'],
    ]);
    expect(goods[notCameAt]![0]).toContain('3 Коробок / Boxes · 30.0 кг · 0.180 м³');
    await db.delete(lotCompositions).where(eq(lotCompositions.lotId, lot.lotId));

    // After the finish the count door still asks for the two — never the five,
    // which would grow the lot by three cartons that later land as duplicates.
    const after = await countLoadPanel({ id: truck.id, originWarehouseId: W.hor });
    expect(after.rows.find((r) => r.lotId === lot.lotId)?.plan).toBe(2);

    // The road cargo lands after the finish: nobody owes it, it stays free.
    await unloadRemaining(inbound.id, ctx());
    const T = { I: inbound.id, O: truck.id };
    expect((await statusOf(lot, T)).slice(2)).toEqual(['3:in_stock', '4:in_stock', '5:in_stock']);
    await departBatch(truck.id, ctx());
  });
});

describe('cargo already here is claimed when it is loaded (self-healing)', () => {
  it('the phone loads a free carton of an owed lot as plan cargo, and refuses one still on the road in words', async () => {
    const lot = await mkLot(W.yw, 3);
    const inbound = await roadTruck(W.yw, W.hor, lot);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 3 }], true);
    const truck = await approve(sub.version.id);
    // A carton reaches the shelf by a door the hook never saw (a hand fix).
    await db
      .update(boxes)
      .set({ status: 'in_stock', currentBatchId: null, currentWarehouseId: W.hor })
      .where(eq(boxes.id, lot.boxes[0]!.id));

    const [claimed] = await ingestLoadScans([qr(truck.id, lot.boxes[0]!.code)], ctx());
    expect(claimed!.result).toBe('ok');
    const T = { I: inbound.id, O: truck.id };
    expect((await statusOf(lot, T))[0]).toBe('1:loading@O');
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 2, missed: 0 });

    const [onRoad] = await ingestLoadScans([qr(truck.id, lot.boxes[1]!.code)], ctx());
    expect(onRoad).toMatchObject({ result: 'rejected', detail: 'road_not_landed', inboundCode: inbound.code });
    expect((await statusOf(lot, T))[1]).toBe('2:in_transit@I');
  });

  it('the count door claims what stands free before it computes — no over-reason for plan cargo', async () => {
    const lot = await mkLot(W.yw, 4);
    await roadTruck(W.yw, W.hor, lot);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 4 }], true);
    const truck = await approve(sub.version.id);
    // Two found in the yard by the single found door.
    for (const box of lot.boxes.slice(0, 2)) {
      await expect(acceptFoundBox({ warehouseId: W.hor, code: box.code }, ctx())).rejects.toMatchObject({
        code: 'use_unload_screen',
      });
    }
    await db
      .update(boxes)
      .set({ status: 'in_stock', currentBatchId: null, currentWarehouseId: W.hor })
      .where(inArray(boxes.id, lot.boxes.slice(0, 2).map((b) => b.id)));
    const res = await countLoadLot(
      { batchId: truck.id, lotId: lot.lotId, target: 2, seenAboard: 0, pressId: uuidv4() },
      ctx(),
      office(W.hor),
    );
    expect(res).toMatchObject({ aboard: 2, over: 0, grown: 0 });
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 4, owed: 2, missed: 0 });
  });
});

describe('a collection warehouse re-announces what it gives back', () => {
  it('a claimed carton given back «tayyor» re-arms the arrival notice of the truck it landed off', async () => {
    const lot = await mkLot(W.yw, 2);
    const inbound = await roadTruck(W.yw, W.and, lot);
    const sub = await submit(W.and, W.tas, [{ lot, take: 2 }], true);
    const truck = await approve(sub.version.id);
    await unloadRemaining(inbound.id, ctx());
    const T = { I: inbound.id, O: truck.id };
    expect(await statusOf(lot, T)).toEqual(['1:planned@O', '2:planned@O']);
    // The landing's notice has already spoken (about nothing ready).
    await db
      .update(clientNotices)
      .set({ status: 'skipped', staffNotifiedAt: new Date() })
      .where(and(eq(clientNotices.clientId, lot.clientId), eq(clientNotices.refId, inbound.id)));

    await finishLoading(truck.id, ctx());
    expect(await statusOf(lot, T)).toEqual(['1:ready_for_pickup', '2:ready_for_pickup']);
    const [notice] = await db
      .select({ status: clientNotices.status, staff: clientNotices.staffNotifiedAt })
      .from(clientNotices)
      .where(and(eq(clientNotices.clientId, lot.clientId), eq(clientNotices.refId, inbound.id)));
    expect(notice).toEqual({ status: 'pending', staff: null });
  });
});

describe('the readers say the road part', () => {
  it('the editor’s road half lists a road-only lot in the shelf list’s own shape, with its truck', async () => {
    const lot = await mkLot(W.yw, 5);
    const inbound = await roadTruck(W.yw, W.hor, lot);
    const road = await roadStock(W.hor);
    const row = road.lots.find((l) => l.lotId === lot.lotId)!;
    expect(row).toMatchObject({ available: 0, productNameZh: '路上的货', daysInStock: null });
    expect(row.road.free).toBe(5);
    expect(row.road.trucks.map((t) => t.code)).toEqual([inbound.code]);
    expect(row.perBoxKg).toBe(10);
    // ONE list: the road-only lot joins the shelf's.
    const merged = withRoad((await plannableStock(W.hor)).lots, road.lots);
    expect(merged.filter((l) => l.lotId === lot.lotId)).toHaveLength(1);
    // An approved plan owing three leaves two free on the road for the next.
    const sub = await submit(W.hor, W.ka, [{ lot, take: 3 }], true);
    await approve(sub.version.id);
    expect((await roadStock(W.hor)).lots.find((l) => l.lotId === lot.lotId)!.road.free).toBe(2);
  });

  it('the loading snapshot names what is owed, on which truck, and ships the codes a scan would claim', async () => {
    const lot = await mkLot(W.yw, 3);
    const inbound = await roadTruck(W.yw, W.hor, lot);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 3 }], true);
    const truck = await approve(sub.version.id);
    const snap = await roadOwedForTruck(db, await planRoadReady(), truck.id, W.hor);
    expect(snap.lots).toEqual([
      expect.objectContaining({ lotId: lot.lotId, owed: 3, trucks: [inbound.code] }),
    ]);
    // All three still on the inbound truck: refused at the phone with its code
    // (review numbers#5), none offered as shelf cargo.
    expect(snap.shelf).toEqual([]);
    expect([...snap.inbound].sort((a, b) => a.code.localeCompare(b.code))).toEqual(
      lot.boxes
        .map((b) => ({ code: b.code, truck: inbound.code, plate: null }))
        .sort((a, b) => a.code.localeCompare(b.code)),
    );
    // One stands free here by a door the hook never saw: it moves to the shelf kind.
    await db
      .update(boxes)
      .set({ status: 'in_stock', currentBatchId: null, currentWarehouseId: W.hor })
      .where(eq(boxes.id, lot.boxes[0]!.id));
    const after = await roadOwedForTruck(db, await planRoadReady(), truck.id, W.hor);
    expect(after.shelf).toEqual([{ code: lot.boxes[0]!.code, lotId: lot.lotId }]);
    expect(after.inbound.map((c) => c.code).sort()).toEqual(lot.boxes.slice(1).map((b) => b.code).sort());
  });

  it('names the inbound truck WITH its plate (the owner, 2026-12-10) — the code stays the key', async () => {
    const lot = await mkLot(W.yw, 2);
    const inbound = await roadTruck(W.yw, W.hor, lot);
    // A plate typed with spaces, printed as typed: the bracket form is the
    // one a person reads on the card, the loading screen and the editor.
    await db.update(batches).set({ vehiclePlate: '01 A 777 RD' }).where(eq(batches.id, inbound.id));
    const sub = await submit(W.hor, W.ka, [{ lot, take: 2 }], true);
    const truck = await approve(sub.version.id);
    const snap = await roadOwedForTruck(db, await planRoadReady(), truck.id, W.hor);
    expect(snap.lots).toEqual([
      expect.objectContaining({ lotId: lot.lotId, owed: 2, trucks: [`${inbound.code} [01 A 777 RD]`] }),
    ]);
    // The phone's list keeps the bare code (its verdict and the toast match
    // on it) and carries the plate beside it.
    expect(snap.inbound.map((c) => ({ truck: c.truck, plate: c.plate }))).toEqual([
      { truck: inbound.code, plate: '01 A 777 RD' },
      { truck: inbound.code, plate: '01 A 777 RD' },
    ]);
    // The editor's road lot: code and plate, each in its own field.
    const road = (await roadStock(W.hor)).lots.find((l) => l.lotId === lot.lotId)!;
    expect(road.road.trucks).toEqual([expect.objectContaining({ code: inbound.code, plate: '01 A 777 RD' })]);
  });

  it('the editor names the truck a lot LANDED off with its plate — an array, one label per truck', async () => {
    const lot = await mkLot(W.yw, 2);
    const inbound = await roadTruck(W.yw, W.hor, lot);
    await db.update(batches).set({ vehiclePlate: '01A555LD' }).where(eq(batches.id, inbound.id));
    await unloadRemaining(inbound.id, ctx());
    const shelf = (await plannableStock(W.hor)).lots.find((l) => l.lotId === lot.lotId)!;
    expect(shelf.arrival).toEqual([`${inbound.code} [01A555LD]`]);
  });

  it('the agent sheet files the road part under «В пути» and the landed part under its truck', async () => {
    const lot = await mkLot(W.yw, 6);
    const first = await roadTruck(W.yw, W.hor, lot, 4, 0);
    await unloadRemaining(first.id, ctx());
    const second = await roadTruck(W.yw, W.hor, lot, 2, 4);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 6 }], true);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 2, owed: 0, missed: 0 });
    const { buildAgentXlsx } = await import('@/modules/wms/documents/agent-xlsx');
    const ExcelJS = (await import('exceljs')).default;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildAgentXlsx(sub.plan.id, sub.version.versionNo))! as unknown as ArrayBuffer);
    const sheet = book.worksheets[0]!;
    const cells: string[][] = [];
    sheet.eachRow((row) => cells.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ''))));
    const roadHeading = cells.findIndex((r) => r[0]!.startsWith('В пути / On the road'));
    expect(roadHeading).toBeGreaterThan(0);
    expect(cells[roadHeading]![0]).toContain(second.code);
    expect(cells[roadHeading]![0]).toContain('2 Коробок');
    // Under it, the lot's road part alone — two cartons, the truck named in the row.
    expect(cells[roadHeading + 1]![3]).toBe('2');
    expect(cells[roadHeading + 1]![7]).toContain(second.code);
    // And the landed four under the truck that brought them, never «received here».
    const landed = cells.findIndex((r) => r[0]!.includes(first.code) && r[0]!.startsWith('Партия прихода'));
    expect(landed).toBeGreaterThan(0);
    expect(cells[landed + 1]![3]).toBe('4');

    // With a tarkib (docs/TARKIB-TUZATISH.md §4): the landed four and the
    // road's two are cut out of ONE run of six positions — 2+1+1 here, 0+1+1
    // on the road, the typed 2 + 2 + 2 in all. Priced from position 0 each,
    // the road would print «А» and «Б» and the sheet three «А» and one «В».
    await db.insert(lotCompositions).values({ lotId: lot.lotId, seenBoxCount: 6, savedBy: actorId });
    await db.insert(lotCompositionLines).values([
      { lotId: lot.lotId, seq: 1, name: 'Товар А', cartons: 2, weightKg: '20', volumeM3: '0.12' },
      { lotId: lot.lotId, seq: 2, name: 'Товар Б', cartons: 2, weightKg: '20', volumeM3: '0.12' },
      { lotId: lot.lotId, seq: 3, name: 'Товар В', cartons: 2, weightKg: '20', volumeM3: '0.12' },
    ]);
    const composed = new ExcelJS.Workbook();
    await composed.xlsx.load((await buildAgentXlsx(sub.plan.id, sub.version.versionNo))! as unknown as ArrayBuffer);
    const goods: string[][] = [];
    composed.worksheets[0]!.eachRow((row) => goods.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ''))));
    const under = (heading: number) => {
      const out: string[][] = [];
      for (let at = heading + 1; at < goods.length && (goods[at]![1] ?? '') !== ''; at += 1) out.push(goods[at]!);
      return out;
    };
    const figures = (rows: string[][]) => rows.map((r) => [r[1]!.split('\n')[0], r[3], r[4]]);
    const hereAt = goods.findIndex((r) => r[0]!.includes(first.code) && r[0]!.startsWith('Партия прихода'));
    const roadAt = goods.findIndex((r) => r[0]!.startsWith('В пути / On the road'));
    expect(figures(under(hereAt))).toEqual([
      ['Товар А', '2', '20'],
      ['Товар Б', '1', '10'],
      ['Товар В', '1', '10'],
    ]);
    expect(figures(under(roadAt))).toEqual([
      ['Товар Б', '1', '10'],
      ['Товар В', '1', '10'],
    ]);
    // Every good's row names its own truck: the one that brought it, or the
    // one it is still on.
    for (const r of under(hereAt)) expect(r[7]).toContain(first.code);
    for (const r of under(roadAt)) expect(r[7]).toBe(`🚚 ${second.code}`);
    await db.delete(lotCompositions).where(eq(lotCompositions.lotId, lot.lotId));
  });
});

describe('the agent sheet names the road’s truck with its plate (the owner, 2026-12-10)', () => {
  it('two lots owed from ONE plated truck: «В пути» names it once, each row names it, the title the plan’s own truck', async () => {
    // Strings, not {code, plate} objects, come back from `roadTrucksByLot`:
    // an object here dedupes nothing and prints «[object Object]» with
    // typecheck green (the design judge's DC-2). Typed out, never computed.
    const a = await mkLot(W.yw, 2);
    const b = await mkLot(W.yw, 2);
    const carry = await submit(W.yw, W.hor, [{ lot: a, take: 2 }, { lot: b, take: 2 }], false);
    const inbound = await approve(carry.version.id);
    const acks = await ingestLoadScans([...a.boxes, ...b.boxes].map((x) => qr(inbound.id, x.code)), ctx());
    expect(acks.every((x) => x.result === 'ok')).toBe(true);
    await finishLoading(inbound.id, ctx());
    await departBatch(inbound.id, ctx());
    await db.update(batches).set({ vehiclePlate: '01A123BC' }).where(eq(batches.id, inbound.id));

    const sub = await submit(W.hor, W.ka, [{ lot: a, take: 2 }, { lot: b, take: 2 }], true);
    const { buildAgentXlsx } = await import('@/modules/wms/documents/agent-xlsx');
    const ExcelJS = (await import('exceljs')).default;
    const cellsOf = async () => {
      const book = new ExcelJS.Workbook();
      await book.xlsx.load((await buildAgentXlsx(sub.plan.id, sub.version.versionNo))! as unknown as ArrayBuffer);
      const rows: string[][] = [];
      book.worksheets[0]!.eachRow((row) => rows.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ''))));
      return rows;
    };
    const before = await cellsOf();
    // A pending plan has no truck of its own yet: the title names none.
    expect(before[0]![0]).toBe(`План RHO${S} → RKA${S} · v1 · 4 кор. · 40.000 кг · 0.2400 м³`);
    const roadAt = before.findIndex((r) => r[0]!.startsWith('В пути / On the road'));
    expect(before[roadAt]![0]).toBe(`В пути / On the road: ${inbound.code} [01A123BC] · 4 Коробок / Boxes · 40.0 кг · 0.240 м³`);
    expect([before[roadAt + 1]![7], before[roadAt + 2]![7]]).toEqual([
      `🚚 ${inbound.code} [01A123BC]`,
      `🚚 ${inbound.code} [01A123BC]`,
    ]);

    // Approved, the plan HAS a truck — and the file says which one.
    const outbound = await approve(sub.version.id);
    await db.update(batches).set({ vehiclePlate: '77Z999ZZ' }).where(eq(batches.id, outbound.id));
    const after = await cellsOf();
    expect(after[0]![0]).toBe(`План RHO${S} → RKA${S} · v1 · ${outbound.code} [77Z999ZZ] · 4 кор. · 40.000 кг · 0.2400 м³`);
  });
});

describe('the same plan’s file does not change its goods at the approval (the tarkib round’s review)', () => {
  it('an approved plan whose truck holds no carton of the lot yet prints what the pending plan printed', async () => {
    // A lot of five: «А» 3, «Б» 1, «В» 1. Two cartons crossed the border
    // earlier (positions 0-1: two «А»). The other three are on the road to
    // the hub, and the hub's plan takes them as a road part: «А» 1, «Б» 1,
    // «В» 1. Approved with nothing on the shelf, every carton is OWED and
    // the new truck holds none of the lot — it is not among the lot's
    // trucks, and the file took the plan's goods from position 0: «А» 2,
    // «Б» 1, no «В». Over the earlier truck's paper that is four «А» of
    // three. It went back when the first carton landed.
    const lot = await mkLot(W.yw, 5);
    const toHub = await roadTruck(W.yw, W.hor, lot, 2, 0);
    await unloadRemaining(toHub.id, ctx());
    const crossed = await roadTruck(W.hor, W.and, lot, 2, 0);
    const inbound = await roadTruck(W.yw, W.hor, lot, 3, 2);
    await db.insert(lotCompositions).values({ lotId: lot.lotId, seenBoxCount: 5, savedBy: actorId });
    await db.insert(lotCompositionLines).values([
      { lotId: lot.lotId, seq: 1, name: 'Товар А', cartons: 3, weightKg: '30', volumeM3: '0.18' },
      { lotId: lot.lotId, seq: 2, name: 'Товар Б', cartons: 1, weightKg: '10', volumeM3: '0.06' },
      { lotId: lot.lotId, seq: 3, name: 'Товар В', cartons: 1, weightKg: '10', volumeM3: '0.06' },
    ]);
    const sub = await submit(W.hor, W.and, [{ lot, take: 3 }], true);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 0, missed: 0 });

    const { buildAgentXlsx } = await import('@/modules/wms/documents/agent-xlsx');
    const ExcelJS = (await import('exceljs')).default;
    const roadGoods = async () => {
      const book = new ExcelJS.Workbook();
      await book.xlsx.load((await buildAgentXlsx(sub.plan.id, sub.version.versionNo))! as unknown as ArrayBuffer);
      const cells: string[][] = [];
      book.worksheets[0]!.eachRow((row) => cells.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ''))));
      const at = cells.findIndex((r) => r[0]!.startsWith('В пути / On the road'));
      expect(at).toBeGreaterThan(0);
      const out: string[][] = [];
      for (let i = at + 1; i < cells.length && (cells[i]![1] ?? '') !== ''; i += 1) out.push(cells[i]!);
      return out.map((r) => [r[1]!.split('\n')[0], r[3]]);
    };
    const pending = await roadGoods();
    expect(pending).toEqual([
      ['Товар А', '1'],
      ['Товар Б', '1'],
      ['Товар В', '1'],
    ]);

    const onward = await approve(sub.version.id);
    // The premise: all three are owed, and the new truck holds none of the lot.
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 3, missed: 0 });
    expect((await statusOf(lot, { X: crossed.id, I: inbound.id, O: onward.id })).filter((s) => s.endsWith('@O'))).toEqual([]);
    expect(await roadGoods()).toEqual(pending);

    await db.delete(lotCompositions).where(eq(lotCompositions.lotId, lot.lotId));
  });
});

/*
 * The review of the BUILT round (four lenses, 2026-10-27): each case is a
 * defect a reviewer traced through the shipped code, red before its fix.
 */
describe('the plan’s own cargo is never claimed as road cargo (review locks#0, numbers#3)', () => {
  it('a claimed carton taken off the truck and scanned again spends the owed once — the rest still lands onto it', async () => {
    const lot = await mkLot(W.yw, 3);
    const inbound = await roadTruck(W.yw, W.hor, lot);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 3 }], true);
    const truck = await approve(sub.version.id);
    const T = { I: inbound.id, O: truck.id };
    // Carton 1 lands, is claimed, loaded, and taken off again.
    expect((await ingestUnloadScans([qr(inbound.id, lot.boxes[0]!.code)], ctx()))[0]!.result).toBe('ok');
    expect((await ingestLoadScans([qr(truck.id, lot.boxes[0]!.code)], ctx()))[0]!.result).toBe('ok');
    await removeLoadedCode(truck.id, lot.boxes[0]!.code, ctx());
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 2, missed: 0 });
    // Scanned again: the plan's own carton given back — never a second claim.
    const [again] = await ingestLoadScans([qr(truck.id, lot.boxes[0]!.code)], ctx());
    expect(again!.result).toBe('not_on_plan');
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 2, missed: 0 });
    expect((await roadOwedForTruck(db, await planRoadReady(), truck.id, W.hor)).shelf).toEqual([]);
    // The two still on the road land onto the truck — both of them.
    await unloadRemaining(inbound.id, ctx());
    expect(await statusOf(lot, T)).toEqual(['1:in_stock', '2:planned@O', '3:planned@O']);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 0, missed: 0 });
    // And the count door's «Hammasi» is the plan's three, re-reserving carton 1.
    const panel = await countLoadPanel({ id: truck.id, originWarehouseId: W.hor });
    expect(panel.rows.find((r) => r.lotId === lot.lotId)?.plan).toBe(3);
    const res = await countLoadLot(
      { batchId: truck.id, lotId: lot.lotId, target: 3, seenAboard: 0, pressId: uuidv4() },
      ctx(),
      office(W.hor),
    );
    expect(res).toMatchObject({ aboard: 3, over: 0, grown: 0 });
  });

  it('a shelf carton the plan reserved, taken off the truck, is re-reserved by the count door — not claimed as road', async () => {
    // Two of the lot here, three still on the road.
    const lot = await mkLot(W.yw, 5);
    const first = await roadTruck(W.yw, W.hor, lot, 2, 0);
    await unloadRemaining(first.id, ctx());
    await roadTruck(W.yw, W.hor, lot, 3, 2);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 5 }], true);
    const truck = await approve(sub.version.id);
    await ingestLoadScans(lot.boxes.slice(0, 2).map((b) => qr(truck.id, b.code)), ctx());
    await removeLoadedCode(truck.id, lot.boxes[1]!.code, ctx());
    // The panel's number is the shelf part, never shelf + the removed carton as road.
    const panel = await countLoadPanel({ id: truck.id, originWarehouseId: W.hor });
    expect(panel.rows.find((r) => r.lotId === lot.lotId)?.plan).toBe(2);
    const res = await countLoadLot(
      { batchId: truck.id, lotId: lot.lotId, target: 2, seenAboard: 1, pressId: uuidv4() },
      ctx(),
      office(W.hor),
    );
    expect(res).toMatchObject({ aboard: 2, over: 0, grown: 0 });
    // The road still owes all three that are on the road.
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 3, missed: 0 });
  });
});

describe('a claim that loses a race takes what is left (review locks#2)', () => {
  it('the count door claims the two a concurrent claim left, never nothing', async () => {
    const lot = await mkLot(W.yw, 3);
    await roadTruck(W.yw, W.hor, lot);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 3 }], true);
    const truck = await approve(sub.version.id);
    // All three stand free here (a door the hook never saw).
    await db
      .update(boxes)
      .set({ status: 'in_stock', currentBatchId: null, currentWarehouseId: W.hor })
      .where(inArray(boxes.id, lot.boxes.map((b) => b.id)));
    const [line] = (await db.execute(sql`
      SELECT pl.id FROM load_plan_lines pl WHERE pl.version_id = ${sub.version.id}::uuid AND pl.lot_id = ${lot.lotId}::uuid
    `)) as unknown as { id: string }[];
    const helper = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    const held = await helper.reserve();
    try {
      // Another claimer takes one of the three, committing while the press waits.
      await held`BEGIN`;
      await held`UPDATE plan_line_road SET road_owed = road_owed - 1 WHERE line_id = ${line!.id}`;
      const press = countLoadLot(
        { batchId: truck.id, lotId: lot.lotId, target: 1, seenAboard: 0, pressId: uuidv4() },
        ctx(),
        office(W.hor),
      );
      let waiting = false;
      for (let i = 0; i < 250 && !waiting; i += 1) {
        const rows = (await db.execute(sql`
          SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'
             AND query ILIKE '%plan_line_road%' AND pid <> pg_backend_pid()`)) as unknown as { n: number }[];
        waiting = Number(rows[0]?.n ?? 0) > 0;
        if (!waiting) await new Promise((r) => setTimeout(r, 20));
      }
      expect(waiting, 'the press never reached the line’s lock').toBe(true);
      await held`COMMIT`;
      await press;
    } finally {
      held.release();
      await helper.end();
    }
    // The two the race left are claimed; nothing is owed with cartons free.
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 3, owed: 0, missed: 0 });
    const claims = await db.select().from(planRoadClaims).where(eq(planRoadClaims.lineId, line!.id));
    expect(claims).toHaveLength(2);
  });
});

describe('a carton already here is never landed again by any unload screen (review locks#1, deploy#8)', () => {
  it('a claimed carton scanned on ANOTHER inbound truck’s screen stays on the onward truck', async () => {
    const lot = await mkLot(W.yw, 2);
    const i1 = await roadTruck(W.yw, W.hor, lot, 1, 0);
    const i2 = await roadTruck(W.yw, W.hor, lot, 1, 1);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 2 }], true);
    const truck = await approve(sub.version.id);
    const T = { I1: i1.id, I2: i2.id, O: truck.id };
    expect((await ingestUnloadScans([qr(i1.id, lot.boxes[0]!.code)], ctx()))[0]!.result).toBe('ok');
    expect((await statusOf(lot, T))[0]).toBe('1:planned@O');
    // The mixed pile: a phone on I2's screen scans it.
    const [mixed] = await ingestUnloadScans([qr(i2.id, lot.boxes[0]!.code)], ctx());
    expect(mixed!.result).toBe('duplicate');
    expect((await statusOf(lot, T))[0]).toBe('1:planned@O');
    const [row] = await db.select({ flags: boxes.flags }).from(boxes).where(eq(boxes.id, lot.boxes[0]!.id));
    expect(row!.flags).toEqual([]);
    expect(await roadRow(sub.version.id, lot)).toEqual({ part: 2, owed: 1, missed: 0 });
  });

  it('a stale scan on another inbound truck’s screen never pulls a carton off its onward truck once it is on the road (review of the fixes, locks#1)', async () => {
    const lot = await mkLot(W.yw, 2);
    const i1 = await roadTruck(W.yw, W.hor, lot, 1, 0);
    const i2 = await roadTruck(W.yw, W.hor, lot, 1, 1);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 1 }], true);
    const truck = await approve(sub.version.id);
    const T = { I1: i1.id, I2: i2.id, O: truck.id };
    expect((await ingestUnloadScans([qr(i1.id, lot.boxes[0]!.code)], ctx()))[0]!.result).toBe('ok');
    expect((await ingestLoadScans([qr(truck.id, lot.boxes[0]!.code)], ctx()))[0]!.result).toBe('ok');
    await finishLoading(truck.id, ctx());
    await departBatch(truck.id, ctx());
    expect((await statusOf(lot, T))[0]).toBe('1:in_transit@O');
    // A phone at the mixed pile scanned it on I2's screen offline; it flushes now.
    const [stale] = await ingestUnloadScans([qr(i2.id, lot.boxes[0]!.code)], ctx());
    expect(stale!.result).toBe('duplicate');
    expect((await statusOf(lot, T))[0]).toBe('1:in_transit@O');
  });

  it('over → undo → over lands the carton the undo sent back (no count_conflict for ever)', async () => {
    const lot = await mkLot(W.yw, 5);
    const sub = await submit(W.yw, W.hor, [{ lot, take: 3 }], false);
    const t = await approve(sub.version.id);
    await ingestLoadScans(lot.boxes.slice(0, 3).map((b) => qr(t.id, b.code)), ctx());
    await finishLoading(t.id, ctx());
    await departBatch(t.id, ctx());
    expect((await ingestUnloadScans(lot.boxes.slice(0, 3).map((b) => qr(t.id, b.code)), ctx())).map((a) => a.result)).toEqual([
      'ok',
      'ok',
      'ok',
    ]);
    const doors = { dest: office(W.hor), origin: office(W.yw) };
    const press = (target: number, seenArrived: number, overReason: string) =>
      countAcceptLot(
        { batchId: t.id, lotId: lot.lotId, target, seenArrived, pressId: uuidv4(), overReason, confirmArrival: true },
        ctx(),
        doors,
      );
    await press(5, 3, 'ikkita ortiqcha keldi');
    await press(4, 5, 'bittasi xato sanaldi');
    const again = await press(5, 4, 'yana sanaldi, beshta');
    expect(again).toMatchObject({ arrived: 5 });
  });
});

describe('nothing outside the round moves', () => {
  it('a plan with the box unticked writes no road row at all', async () => {
    const lot = await mkLot(W.hor, 2);
    const sub = await submit(W.hor, W.ka, [{ lot, take: 2 }], false);
    const rows = await db
      .select({ id: planLineRoad.lineId })
      .from(planLineRoad)
      .where(sql`${planLineRoad.lineId} IN (SELECT id FROM load_plan_lines WHERE version_id = ${sub.version.id}::uuid)`);
    expect(rows).toEqual([]);
    expect(ScanError).toBeDefined();
  });
});
