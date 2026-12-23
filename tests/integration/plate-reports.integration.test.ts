import 'dotenv/config';
import ExcelJS from 'exceljs';
import { eq, inArray, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  batches,
  boxes,
  clients,
  costTypes,
  expenseCategories,
  moneyAccounts,
  pickups,
  receiptLots,
  receipts,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { addCostEntry } from '@/modules/wms/costing/service';
import { ALL_COSTS } from '@/modules/wms/costing/cost-sight';
import { batchForCostEntry, myCostsToday, trucksForCostEntry } from '@/modules/wms/costing/cost-entry';
import { addExpense } from '@/modules/wms/accounting/service';
import { profitByBatch, untrackedTrips } from '@/modules/wms/accounting/reports';
import { readSpendFilters, spendRegister, spendTarget, spendTrucks } from '@/modules/wms/accounting/sarflar';
import { buildSpendXlsx } from '@/modules/wms/accounting/sarflar-xlsx';
import { twinsForExpense, uncheckedTwinRows } from '@/modules/wms/accounting/twins';
import { buildProfitXlsx } from '@/modules/wms/accounting/xlsx';
import { batchRegister, clientHistory, costMissingBatches, inTransitBatches } from '@/modules/wms/reports/queries';
import { buildBatchRegisterXlsx, buildClientHistoryXlsx, buildInTransitXlsx } from '@/modules/wms/reports/xlsx';
import { reportLabels } from '@/modules/wms/reports/labels';
import { companyMoneySight } from '@/modules/wms/finance/scope';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { recordVerdict, submitPlan } from '@/modules/wms/planning/service';
import { departBatch, finishLoading, ingestLoadScans } from '@/modules/wms/scanning/service';
import { finishUnload, ingestUnloadScans } from '@/modules/wms/scanning/unload';

/**
 * The plate beside the truck's name in the reports and the money section
 * (the owner, 2026-12-10: «partiya nomi yonida mashina nomi ham korinsin …
 * excelda ham mashina nomerlari korinsin zavod reyslarida ham hudda
 * shunday»). Every expectation is a LITERAL — «PL…-001 [01A123BC]» typed
 * out, never computed through `truckName` (#1115): a test that asks the rule
 * what the rule prints proves nothing about it.
 *
 * Three private trucks: A plated and marked «Partiya», B with no plate and
 * marked, C plated and unmarked; a factory trip with a plate. Money lives in
 * 1617, a year no other file names, so a period read holds this file's rows
 * and nothing else. A «davomi» needs the real doors (a carton's price on an
 * earlier truck), so that block walks receipt → plan → scans → departure →
 * unload → the next truck, the way truck-riders does.
 */

const S = String(Date.now()).slice(-6);
const FROM = '1617-03-01';
const TO = '1617-03-31';
const DAY = '1617-03-12';
const DEPARTED = new Date('1617-03-10T05:00:00Z');
const PLATE_A = '01A123BC';
const PLATE_C = '30C555CC';
const TRIP_PLATE = '40B777AA';
const CODE_A = `PL${S}-001`;
const CODE_B = `PL${S}-002`;
const CODE_C = `PL${S}-003`;
const TRIP = `ZR-PL${S}`;

let actorId = '';
let costTypeId = '';
let categoryId = '';
let tillId = '';
let clientId = '';
let receiptId = '';
let pickupId = '';
const T: Record<'a' | 'b' | 'c', string> = { a: '', b: '', c: '' };
const W: Record<'o' | 'd', string> = { o: '', d: '' };
const madeWarehouses: string[] = [];
const ctx = () => ({ actorId });
const sight = companyMoneySight({ id: 'x', permissions: new Set(['finance.manage', 'finance.reports']) } as never)!;
const costIds: Record<'truck' | 'trip', string> = { truck: '', trip: '' };

async function mintWarehouse(code: string, country: string, type: string) {
  const [row] = await db
    .insert(warehouses)
    .values({ code, batchPrefix: code, name: `Plate ${code}`, country, type, timezone: 'Asia/Tashkent' })
    .returning({ id: warehouses.id });
  madeWarehouses.push(row!.id);
  return row!.id;
}

async function mintTruck(code: string, plate: string | null, tracked: boolean) {
  const id = uuidv4();
  await db.insert(batches).values({
    id,
    code,
    originWarehouseId: W.o,
    destWarehouseId: W.d,
    status: 'in_transit',
    departedAt: DEPARTED,
    vehiclePlate: plate,
    profitTracked: tracked,
    createdBy: actorId,
  });
  return id;
}

/** A downloaded sheet's rows of cell values, and the sheet itself for widths and alignment. */
async function sheetOf(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0]!;
  const rows: unknown[][] = [];
  sheet.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
  return { sheet, rows };
}

beforeAll(async () => {
  actorId = (await db.select({ id: users.id }).from(users).where(eq(users.active, true)).limit(1))[0]!.id;
  costTypeId = (await db.select({ id: costTypes.id }).from(costTypes).where(eq(costTypes.code, 'freight')))[0]!.id;
  categoryId = (await db.insert(expenseCategories).values({ name: `Plate test ${S}` }).returning())[0]!.id;
  tillId = (await db.insert(moneyAccounts).values({ name: `Plate kassa ${S}`, currency: 'USD' }).returning())[0]!.id;
  W.o = await mintWarehouse(`PO${S}`, 'CN', 'origin');
  W.d = await mintWarehouse(`PD${S}`, 'UZ', 'distribution');
  T.a = await mintTruck(CODE_A, PLATE_A, true);
  T.b = await mintTruck(CODE_B, null, true);
  T.c = await mintTruck(CODE_C, PLATE_C, false);
  pickupId = (
    await db
      .insert(pickups)
      .values({ code: TRIP, destWarehouseId: W.d, vehiclePlate: TRIP_PLATE, createdBy: actorId })
      .returning()
  )[0]!.id;

  // A lot that rode A and B — one carton each — for the client's history.
  clientId = (await db.insert(clients).values({ clientCode: `PL${S}`, name: `Plate ${S}` }).returning())[0]!.id;
  receiptId = uuidv4();
  await db.insert(receipts).values({
    id: receiptId,
    number: `PL-${S}`,
    warehouseId: W.o,
    clientId,
    status: 'confirmed',
    receivedAt: DEPARTED,
    createdBy: actorId,
  });
  const lotId = uuidv4();
  await db.insert(receiptLots).values({
    id: lotId,
    receiptId,
    seq: 1,
    productNameZh: '车牌货',
    boxCount: 2,
    totalWeightKg: '20',
    totalVolumeM3: '0.2',
  });
  for (const [seq, truck] of [
    [1, T.a],
    [2, T.b],
  ] as const) {
    const boxId = uuidv4();
    await db.insert(boxes).values({ id: boxId, lotId, shortCode: `PL${S}${seq}`, seqInLot: seq, status: 'in_transit' });
    await db.execute(sql`
      INSERT INTO box_movements (box_id, from_warehouse_id, to_warehouse_id, from_status, to_status, cause, ref_type, ref_id, actor_id)
      VALUES (${boxId}::uuid, ${W.o}::uuid, ${W.d}::uuid, 'loading', 'in_transit', 'batch_departed', 'batch', ${truck}::uuid, ${actorId}::uuid)`);
  }

  // A truck bill and a factory-trip bill, no payer said — and the same money
  // typed again as kassa expenses, so the twin check pairs them.
  costIds.truck = (
    await addCostEntry(
      { scope: 'batch', batchId: T.a, costTypeId, amount: 77, currency: 'USD', costDate: DAY, allocationBasis: 'weight' } as never,
      ctx(),
    )
  ).id;
  costIds.trip = (
    await addCostEntry(
      { scope: 'pickup', pickupId, costTypeId, amount: 66, currency: 'USD', costDate: DAY, allocationBasis: 'weight' } as never,
      ctx(),
    )
  ).id;
  await addExpense({ categoryId, amount: 77, currency: 'USD', expenseDate: DAY, accountId: tillId } as never, ctx());
  await addExpense({ categoryId, amount: 66, currency: 'USD', expenseDate: DAY, accountId: tillId } as never, ctx());
});

afterAll(async () => {
  // Money first (all of it in 1617, all of it this file's), then the cargo
  // and the configuration. A warehouse an audited action touched is
  // DEACTIVATED, never deleted (audit_log FK).
  await db.execute(sql`DELETE FROM cost_entries WHERE cost_date BETWEEN '1617-01-01' AND '1617-12-31'`);
  await db.execute(sql`DELETE FROM expenses WHERE expense_date BETWEEN '1617-01-01' AND '1617-12-31'`);
  await db.execute(sql`DELETE FROM box_movements WHERE box_id IN (SELECT b.id FROM boxes b JOIN receipt_lots rl ON rl.id = b.lot_id WHERE rl.receipt_id = ${receiptId}::uuid)`);
  await db.execute(sql`DELETE FROM boxes WHERE lot_id IN (SELECT id FROM receipt_lots WHERE receipt_id = ${receiptId}::uuid)`);
  await db.delete(receiptLots).where(eq(receiptLots.receiptId, receiptId));
  await db.delete(receipts).where(eq(receipts.id, receiptId));
  await db.delete(clients).where(eq(clients.id, clientId));
  await db.delete(pickups).where(eq(pickups.id, pickupId));
  await db.delete(batches).where(inArray(batches.id, [T.a, T.b, T.c]));
  await db.delete(moneyAccounts).where(eq(moneyAccounts.id, tillId));
  await db.delete(expenseCategories).where(eq(expenseCategories.id, categoryId));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, madeWarehouses));
  await pgClient.end();
});

describe('the cargo reports and their files', () => {
  it('the batch register: the plate beside the code in the file, the code still bare on the row', async () => {
    const register = new Map((await batchRegister([W.o])).map((row) => [row.id, row]));
    expect(register.get(T.a)).toMatchObject({ code: CODE_A, plate: PLATE_A });
    expect(register.get(T.b)).toMatchObject({ code: CODE_B, plate: null });

    const { sheet, rows } = await sheetOf(await buildBatchRegisterXlsx([W.o], 'uz', { costs: true }));
    const first = rows.map((row) => row[0]);
    expect(first).toContain(`PL${S}-001 [01A123BC]`);
    expect(first).toContain(`PL${S}-002`);
    expect(first).toContain(`PL${S}-003 [30C555CC]`);
    // Wide enough for a code and a twenty-character plate: the next cell is never empty.
    expect(sheet.getColumn(1).width).toBe(30);
  });

  it('the in-transit file', async () => {
    expect((await inTransitBatches([W.o])).find((row) => row.id === T.c)).toMatchObject({ code: CODE_C, plate: PLATE_C });
    const { sheet, rows } = await sheetOf(await buildInTransitXlsx([W.o], 'uz'));
    expect(rows.map((row) => row[0])).toEqual(
      expect.arrayContaining([`PL${S}-001 [01A123BC]`, `PL${S}-002`, `PL${S}-003 [30C555CC]`]),
    );
    expect(sheet.getColumn(1).width).toBe(30);
  });

  it('the trucks with no cost carry their plate for the dashboard', async () => {
    const missing = new Map((await costMissingBatches(3, [W.o])).map((row) => [row.id, row]));
    expect(missing.has(T.a)).toBe(false);
    expect(missing.get(T.c)).toMatchObject({ code: CODE_C, plate: PLATE_C });
  });

  it('the client history: an array of trucks, one per line of the cell, each with its plate', async () => {
    const [row] = await clientHistory(clientId);
    expect(row!.trucks).toEqual([
      { code: CODE_A, plate: '01A123BC' },
      { code: CODE_B, plate: null },
    ]);
    const { sheet } = await sheetOf(await buildClientHistoryXlsx(clientId, 'uz'));
    let lotRow: ExcelJS.Row | null = null;
    sheet.eachRow((each) => {
      if (String(each.getCell(5).value ?? '').startsWith(`PL${S}-`)) lotRow = each;
    });
    const found = lotRow as ExcelJS.Row | null;
    expect(found!.getCell(5).value).toBe(`PL${S}-001 [01A123BC]\nPL${S}-002`);
    expect(found!.getCell(5).alignment).toMatchObject({ wrapText: true, vertical: 'top' });
    // As tall as its two lines: Excel gives a wrapped cell no room of its own.
    expect(found!.height).toBe(30);
    expect(sheet.getColumn(5).width).toBe(30);
  });
});

describe('«Partiya foydasi»', () => {
  it('rows, the file and its «not marked» note name the truck with its plate', async () => {
    const rows = await profitByBatch(FROM, TO);
    expect(rows.find((row) => row.batchId === T.a)).toMatchObject({ code: CODE_A, plate: PLATE_A });
    expect(untrackedTrips(rows).rows).toEqual([{ batchId: T.c, code: CODE_C, plate: '30C555CC', route: `PO${S} → PD${S}` }]);

    const { sheet, rows: cells } = await sheetOf(await buildProfitXlsx('batch', FROM, TO, 'uz'));
    const first = cells.map((row) => row[0]);
    expect(first).toContain(`PL${S}-001 [01A123BC]`);
    expect(first).toContain(`PL${S}-002`);
    expect(sheet.getColumn(1).width).toBe(30);
    expect(first).toContain(`${reportLabels('uz').untrackedNote}: 1 · $0.00 / $0.00 · PL${S}-003 [30C555CC]`);
  });
});

describe('Sarflar', () => {
  const reader = { id: '', seesStaff: true, expenseRows: true, costs: ALL_COSTS };

  it('the register row carries the truck’s and the trip’s plate beside their codes, and the file prints them', async () => {
    const { rows } = await spendRegister(sight, { from: FROM, to: TO }, readSpendFilters({}, reader), { ...reader, id: actorId }, {
      limit: 50,
      offset: 0,
    });
    const truck = rows.find((row) => row.id === costIds.truck)!;
    const trip = rows.find((row) => row.id === costIds.trip)!;
    expect(truck).toMatchObject({ batchCode: CODE_A, batchPlate: '01A123BC' });
    expect(trip).toMatchObject({ pickupCode: TRIP, pickupPlate: '40B777AA' });
    expect(spendTarget(truck)).toEqual({ code: CODE_A, plate: '01A123BC' });
    expect(spendTarget(trip)).toEqual({ code: TRIP, plate: '40B777AA' });

    const labels = {
      title: 'Sarflar',
      date: 'Sana',
      book: 'Kitob',
      type: 'Turi',
      amount: 'Summa',
      currency: 'Valyuta',
      where: 'Qayerga',
      warehouse: 'Sklad',
      payer: 'Kim to‘ladi',
      author: 'Kim yozdi',
      bookCost: 'Xarajat',
      bookExpense: 'Rasxod',
      kassa: 'Kassa',
      sliced: (shown: number, total: number) => `${shown} / ${total}`,
      payerWord: () => '—',
      partners: { sheet: 'Kontragentlar', name: 'Kontragent', gave: 'Berildi', got: 'Keldi', charged: 'Qarzga', direct: 'To‘g‘ridan', balance: 'Qarz' },
      moves: { sheet: 'Kontragent pullari', direction: 'Yo‘nalish', kassa: 'Kassa', client: 'Mijoz', note: 'Izoh' },
      balanceWord: () => '—',
      directionWord: () => '—',
    };
    const { sheet, rows: cells } = await sheetOf(
      await buildSpendXlsx(sight, { from: FROM, to: TO }, readSpendFilters({}, reader), { ...reader, id: actorId, permissions: new Set() }, labels),
    );
    const where = cells.map((row) => row[6]);
    expect(where).toContain(`PL${S}-001 [01A123BC]`);
    expect(where).toContain(`ZR-PL${S} [40B777AA]`);
    expect(sheet.getColumn(7).width).toBe(30);
    // The counterparties ride in the same file, each on its own sheet (§10).
    expect(sheet.workbook.worksheets.map((s) => s.name)).toEqual(['Sarflar', 'Kontragentlar', 'Kontragent pullari']);
  });

  it('the «Partiyalar» fold', async () => {
    const { rows } = await spendTrucks(sight, FROM, TO, { limit: 10, offset: 0 });
    expect(rows.find((row) => row.id === T.a)).toMatchObject({ code: CODE_A, plate: '01A123BC' });
  });

  it('a twin names the truck and the trip with their plates — as a column, never in the code', async () => {
    const pairs = (await uncheckedTwinRows(sight, FROM, TO)).pairs;
    expect(pairs.find((pair) => pair.cost.id === costIds.truck)!.cost).toMatchObject({ where: CODE_A, wherePlate: '01A123BC' });
    expect(pairs.find((pair) => pair.cost.id === costIds.trip)!.cost).toMatchObject({ where: TRIP, wherePlate: '40B777AA' });

    const answer = await twinsForExpense(
      { id: actorId, permissions: new Set(['finance.expenses']), ownOnly: null },
      { categoryId, amount: 77, currency: 'USD', expenseDate: DAY, accountId: tillId, partnerId: null, warehouseId: null },
    );
    expect(answer!.lines.find((line) => line.book === 'cost')).toMatchObject({ where: CODE_A, wherePlate: '01A123BC' });
  });
});

describe('the cost entry desk', () => {
  const actor = () => ({
    id: actorId,
    permissions: new Set(['costs.enter_batch']),
    warehouseScoped: false,
    warehouseIds: [] as string[],
  });

  it('the picker, the chosen truck and «Bugun men kiritganlar» print the plate the search finds a truck by', async () => {
    const picked = await trucksForCostEntry(actor(), CODE_A);
    expect(picked.rows.find((row) => row.id === T.a)).toMatchObject({ code: CODE_A, plate: '01A123BC' });
    // Found BY the plate, too — and now it says which plate matched.
    expect((await trucksForCostEntry(actor(), PLATE_C)).rows.find((row) => row.id === T.c)).toMatchObject({
      code: CODE_C,
      plate: '30C555CC',
    });
    const chosen = await batchForCostEntry(actor(), T.a);
    expect(chosen.kind === 'ok' && chosen.batch).toMatchObject({ code: CODE_A, plate: '01A123BC' });
    const today = await myCostsToday(actorId, tashkentDay());
    expect(today.find((row) => row.id === costIds.truck)).toMatchObject({ batchCode: CODE_A, batchPlate: '01A123BC' });
  });
});

describe('a «davomi» row names the truck its cargo is priced on, with that truck’s plate', () => {
  const madeTrucks: string[] = [];
  const R: Record<'yw' | 'and' | 'tas', string> = { yw: '', and: '', tas: '' };
  const scan = (batchId: string, code: string) => ({
    clientEventUuid: uuidv4(),
    batchId,
    code,
    method: 'qr' as const,
    addedOnSpot: false,
    scannedAt: new Date().toISOString(),
  });

  async function truck(lotId: string, codes: string[], origin: string, dest: string) {
    const sub = await submitPlan(
      { originWarehouseId: origin, destWarehouseId: dest, lines: [{ lotId, boxCount: codes.length }] } as never,
      ctx(),
    );
    const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx());
    madeTrucks.push(batch!.id);
    for (const code of codes) {
      const [ack] = await ingestLoadScans([scan(batch!.id, code)], ctx());
      if (ack!.result !== 'ok') throw new Error(`load ${code}: ${ack!.result} ${ack!.detail ?? ''}`);
    }
    await finishLoading(batch!.id, ctx());
    await departBatch(batch!.id, ctx());
    return batch!;
  }

  beforeAll(async () => {
    R.yw = await mintWarehouse(`PY${S}`, 'CN', 'origin');
    // A hub, so the cargo lands `in_stock` and is planned onward to Tashkent.
    R.and = await mintWarehouse(`PA${S}`, 'UZ', 'hub');
    R.tas = await mintWarehouse(`PT${S}`, 'UZ', 'distribution');
  });

  it('Yiwu → Andijan bears the price; Andijan → Tashkent is its «davomi», on screen and in the file', async () => {
    const owner = (await db.insert(clients).values({ clientCode: `PV${S}`, name: `Davomi ${S}` }).returning())[0]!.id;
    const receipt = uuidv4();
    const lotId = uuidv4();
    await db.insert(attachments).values({
      entityType: 'receipt_lot',
      entityId: lotId,
      kind: 'photo',
      storageKey: `plate/${lotId}`,
      fileName: 'x.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1,
      uploadedBy: actorId,
    });
    await confirmReceipt(
      {
        receiptId: receipt,
        warehouseId: R.yw,
        clientId: owner,
        unclaimedMarking: '',
        lots: [
          {
            id: lotId,
            productNameZh: '续运货',
            boxCount: 1,
            dimsMode: 'uniform',
            boxLengthCm: 50,
            boxWidthCm: 40,
            boxHeightCm: 30,
            boxWeightKg: 20,
          },
        ],
        extraCosts: [],
      } as never,
      ctx(),
    );
    const codes = (await db.select().from(boxes).where(eq(boxes.lotId, lotId))).map((box) => box.shortCode);

    const t1 = await truck(lotId, codes, R.yw, R.and);
    await db.update(batches).set({ vehiclePlate: '01A777AA' }).where(eq(batches.id, t1.id));
    for (const code of codes) await ingestUnloadScans([scan(t1.id, code)], ctx());
    await finishUnload(t1.id, ctx());
    const t2 = await truck(lotId, codes, R.and, R.tas);
    await db.update(batches).set({ profitTracked: true }).where(eq(batches.id, t2.id));

    const today = tashkentDay();
    const row = (await profitByBatch(today, today)).find((each) => each.batchId === t2.id)!;
    expect(row.continuation).toBe(true);
    expect(row.carriers).toEqual([{ batchId: t1.id, code: t1.code, plate: '01A777AA' }]);

    const { rows } = await sheetOf(await buildProfitXlsx('batch', today, today, 'uz'));
    const line = rows.find((cells) => cells[0] === t2.code)!;
    expect(line[13]).toBe(`davomi → ${t1.code} [01A777AA]`);
  });
});
