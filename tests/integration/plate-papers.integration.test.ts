import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  batches,
  boxes,
  boxMovements,
  clients,
  loadPlanLines,
  loadPlans,
  loadPlanVersions,
  lotCompositionLines,
  lotCompositions,
  receiptLots,
  receipts,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { arrivalLabelsForPairs } from '@/modules/wms/documents/arrivals';
import { buildAgentXlsx } from '@/modules/wms/documents/agent-xlsx';
import { buildManifestXlsx } from '@/modules/wms/documents/manifest-xlsx';
import { buildPackingPhotosXlsx } from '@/modules/wms/documents/packing-photos-xlsx';
import { buildInvoiceXlsx, buildPackingXlsx } from '@/modules/wms/documents/ved-xlsx';
import { buildStockXlsx } from '@/modules/wms/reports/stock-xlsx';

/**
 * «Partiya nomi yonida mashina nomeri … excelda ham mashina nomerlari
 * korinsin» (the owner, 2026-12-10). Every paper that names a truck names it
 * «CODE [PLATE]» — and where a cell can name SEVERAL trucks (a lot that came
 * in two halves), the second plate must still be on the page: the cell wraps
 * and its row grows, because the date beside it is always filled and Excel
 * spills text only into an EMPTY neighbour.
 *
 * Built with plain rows, the partiya-pairs way: two plated trucks A → H, each
 * landing one carton of each of two lots at H (one lot with a tarkib, one
 * without), then a plated truck H → U carrying all four on an approved plan.
 * Every literal below is typed out, never computed through `truckName` (#1115).
 */
const S = String(Date.now()).slice(-6);
const PLATE_1 = '01A123BC';
const PLATE_2 = '40B777AA';
const PLATE_OUT = '77Z999ZZ';
const CODE_1 = `P1-${S}`;
const CODE_2 = `P2-${S}`;
const CODE_OUT = `P3-${S}`;
const CLIENT = `PL${S}`;
/**
 * What a cell naming both inbound trucks must say, word for word: one truck
 * per line, so Excel's wrap at a space never puts one truck's plate beside
 * the next truck's code (the review's COV-3).
 */
const BOTH = `P1-${S} [01A123BC],\nP2-${S} [40B777AA]`;

let actorId = '';
const wh = { a: '', h: '', u: '' };
const whCode = { a: `PLA${S}`, h: `PLH${S}`, u: `PLU${S}` };
let clientId = '';
let receiptId = '';
const lot = { composed: '', plain: '' };
const truck = { one: '', two: '', out: '' };
let planId = '';
let versionId = '';
const boxIds: string[] = [];

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99897${S}1`, fullName: `PL ${S}`, passwordHash: 'x', active: true })
    .returning();
  actorId = u!.id;
  const mintWh = async (code: string, type: string, country: string) =>
    (
      await db
        .insert(warehouses)
        .values({ code, name: `PL ${code}`, country, type, timezone: 'Asia/Shanghai', batchPrefix: code })
        .returning({ id: warehouses.id })
    )[0]!.id;
  wh.a = await mintWh(whCode.a, 'origin', 'CN');
  wh.h = await mintWh(whCode.h, 'hub', 'CN');
  wh.u = await mintWh(whCode.u, 'distribution', 'UZ');
  clientId = (await db.insert(clients).values({ clientCode: CLIENT, name: `PL ${S}` }).returning({ id: clients.id }))[0]!
    .id;

  const mintTruck = async (code: string, from: string, to: string, plate: string, status: string) =>
    (
      await db
        .insert(batches)
        .values({
          code,
          originWarehouseId: from,
          destWarehouseId: to,
          vehiclePlate: plate,
          status,
          departedAt: status === 'loading' ? null : new Date(),
          createdBy: actorId,
        })
        .returning({ id: batches.id })
    )[0]!.id;
  truck.one = await mintTruck(CODE_1, wh.a, wh.h, PLATE_1, 'unloaded');
  truck.two = await mintTruck(CODE_2, wh.a, wh.h, PLATE_2, 'unloaded');
  truck.out = await mintTruck(CODE_OUT, wh.h, wh.u, PLATE_OUT, 'loading');

  receiptId = (
    await db
      .insert(receipts)
      .values({ warehouseId: wh.a, clientId, status: 'confirmed', confirmedAt: new Date(), createdBy: actorId })
      .returning({ id: receipts.id })
  )[0]!.id;
  const mintLot = async (seq: number, letter: string, zh: string) =>
    (
      await db
        .insert(receiptLots)
        .values({
          receiptId,
          seq,
          letter,
          dimsMode: 'mixed',
          productNameZh: zh,
          boxCount: 2,
          totalWeightKg: '20',
          totalVolumeM3: '0.6',
        })
        .returning({ id: receiptLots.id })
    )[0]!.id;
  lot.composed = await mintLot(1, 'A', `键鼠${S}`);
  lot.plain = await mintLot(2, 'B', `玩具${S}`);
  // The composed lot is one keyboard carton and one mouse carton (a tarkib
  // that adds up to the lot exactly), so the agent file prints it as two rows
  // — and the second is the 20-pt row the arrival cell must grow.
  await db.insert(lotCompositions).values({ lotId: lot.composed, seenBoxCount: 2, savedBy: actorId });
  await db.insert(lotCompositionLines).values([
    { lotId: lot.composed, seq: 1, name: 'Клавиатура', cartons: 1, weightKg: '10', volumeM3: '0.3' },
    { lotId: lot.composed, seq: 2, name: 'Мышь', cartons: 1, weightKg: '10', volumeM3: '0.3' },
  ]);

  // Each lot: carton 1 landed at H on truck one, carton 2 an hour later on
  // truck two — both now aboard the outbound truck, still standing at H.
  const t0 = Date.now() - 3 * 3_600_000;
  for (const [letter, lotId] of [['A', lot.composed], ['B', lot.plain]] as const) {
    for (const [i, via] of [truck.one, truck.two].entries()) {
      const [b] = await db
        .insert(boxes)
        .values({
          lotId,
          shortCode: `PL${S}-${letter}${i}`,
          seqInLot: i + 1,
          status: 'loading',
          currentWarehouseId: wh.h,
          currentBatchId: truck.out,
        })
        .returning({ id: boxes.id });
      boxIds.push(b!.id);
      const at = new Date(t0 + i * 3_600_000);
      await db.insert(boxMovements).values([
        { boxId: b!.id, fromWarehouseId: null, toWarehouseId: wh.a, fromStatus: null, toStatus: 'in_stock', cause: 'receipt', refType: 'receipt', refId: receiptId, actorId, createdAt: new Date(t0 - 3_600_000) },
        { boxId: b!.id, fromWarehouseId: wh.a, toWarehouseId: wh.h, fromStatus: 'loading', toStatus: 'in_transit', cause: 'batch_departed', refType: 'batch', refId: via, actorId, createdAt: new Date(at.getTime() - 60_000) },
        { boxId: b!.id, fromWarehouseId: wh.a, toWarehouseId: wh.h, fromStatus: 'in_transit', toStatus: 'in_stock', cause: 'unload_scan', refType: 'batch', refId: via, actorId, createdAt: at },
      ]);
    }
  }

  planId = (
    await db
      .insert(loadPlans)
      .values({ originWarehouseId: wh.h, destWarehouseId: wh.u, batchId: truck.out, createdBy: actorId, status: 'loading', currentVersionNo: 1 })
      .returning({ id: loadPlans.id })
  )[0]!.id;
  versionId = (
    await db
      .insert(loadPlanVersions)
      .values({ planId, versionNo: 1, submittedBy: actorId, totalBoxes: 4, totalKg: '40', totalM3: '1.2', agentVerdict: 'approved' })
      .returning({ id: loadPlanVersions.id })
  )[0]!.id;
  await db.insert(loadPlanLines).values([
    { versionId, lotId: lot.composed, plannedBoxCount: 2, plannedKg: '20', plannedM3: '0.6' },
    { versionId, lotId: lot.plain, plannedBoxCount: 2, plannedKg: '20', plannedM3: '0.6' },
  ]);
});

afterAll(async () => {
  // Guarded: a `beforeAll` that failed half-way leaves ids empty, and an
  // empty uuid bound here hides the real error under «invalid input syntax».
  if (versionId) await db.delete(loadPlanLines).where(eq(loadPlanLines.versionId, versionId));
  if (planId) {
    await db.delete(loadPlanVersions).where(eq(loadPlanVersions.planId, planId));
    await db.delete(loadPlans).where(eq(loadPlans.id, planId));
  }
  if (boxIds.length) {
    await db.delete(boxMovements).where(inArray(boxMovements.boxId, boxIds));
    await db.delete(boxes).where(inArray(boxes.id, boxIds));
  }
  if (receiptId) {
    // The tarkib goes with its lot (ON DELETE CASCADE).
    await db.delete(receiptLots).where(eq(receiptLots.receiptId, receiptId));
    await db.delete(receipts).where(eq(receipts.id, receiptId));
  }
  const trucks = Object.values(truck).filter(Boolean);
  if (trucks.length) await db.delete(batches).where(inArray(batches.id, trucks));
  if (clientId) await db.update(clients).set({ active: false }).where(eq(clients.id, clientId));
  const whs = Object.values(wh).filter(Boolean);
  if (whs.length) await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, whs));
  if (actorId) await db.update(users).set({ active: false }).where(eq(users.id, actorId));
  await pgClient.end();
});

async function sheetOf(buffer: Buffer | null, name?: string): Promise<ExcelJS.Worksheet> {
  expect(buffer).not.toBeNull();
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer! as unknown as ArrayBuffer);
  return name ? book.getWorksheet(name)! : book.worksheets[0]!;
}

/** Header text → 1-based column, read off `headerRow`. */
function columnOf(sheet: ExcelJS.Worksheet, headerRow: number, header: string): number {
  const at = (sheet.getRow(headerRow).values as unknown[]).findIndex((v) => v === header);
  expect(at, `no «${header}» column`).toBeGreaterThan(0);
  return at;
}

/** The data rows whose first cell is this lot's sticker code, in sheet order. */
function rowsOf(sheet: ExcelJS.Worksheet, code: string): ExcelJS.Row[] {
  const out: ExcelJS.Row[] = [];
  sheet.eachRow((row) => {
    if (String(row.getCell(1).value ?? '') === code) out.push(row);
  });
  return out;
}

describe('the agent file names every truck with its plate, and lets the second one be seen', () => {
  it('the title names the plan’s own truck; the block heading the first inbound truck; every row both', async () => {
    const sheet = await sheetOf(await buildAgentXlsx(planId, 1));
    expect(String(sheet.getRow(1).getCell(1).value)).toBe(
      `План PLH${S} → PLU${S} · v1 · P3-${S} [77Z999ZZ] · 4 кор. · 40.000 кг · 1.2000 м³`,
    );
    // ONE block — the earliest truck decides where a split lot is filed.
    const heading = String(sheet.getRow(3).getCell(1).value);
    expect(heading.startsWith(`Партия прихода / Arrival batch: P1-${S} [01A123BC] · `), heading).toBe(true);
    expect(heading).toMatch(/ · \d{2}\.\d{2}\.\d{4} · 4 Коробок \/ Boxes · 40\.0 кг · 1\.200 м³$/);

    const arrivalAt = columnOf(sheet, 2, 'Партия прихода / Arrival batch');
    const composed = rowsOf(sheet, `${CLIENT}-A`);
    const plain = rowsOf(sheet, `${CLIENT}-B`);
    expect([composed.length, plain.length]).toEqual([2, 1]);
    for (const row of [...composed, ...plain]) {
      const cell = row.getCell(arrivalAt);
      expect(cell.value).toBe(BOTH);
      expect([cell.alignment?.wrapText, cell.alignment?.vertical]).toEqual([true, 'top']);
    }
    // The tarkib's second good is a text row, 20 pt for one line — the two
    // trucks are two lines in a 34-wide cell, so it is 30. The first good and
    // the plain lot are a photograph tall, which holds four.
    expect(composed.map((r) => r.height)).toEqual([60, 30]);
    expect(plain[0]!.height).toBe(60);
    // …and the plain row reads from the top beside it, as a composed row does.
    expect(plain[0]!.getCell(1).alignment?.vertical).toBe('top');
  });
});

describe('the truck’s other papers name it «CODE [PLATE]» — the plate beside the code, once', () => {
  it('the packing list with photos: the title, and the two-truck cell wraps in a row that holds it', async () => {
    const sheet = await sheetOf(await buildPackingPhotosXlsx(truck.out), 'PACKING LIST');
    expect(String(sheet.getRow(1).getCell(1).value)).toBe(
      `PACKING LIST · P3-${S} [77Z999ZZ] · PLH${S} → PLU${S} · 4 кор. · 40.0 кг · 1.20 м³`,
    );
    const arrivalAt = columnOf(sheet, 2, 'Партия прихода / Arrival batch');
    expect(sheet.getColumn(arrivalAt).width).toBe(34);
    const rows = [...rowsOf(sheet, `${CLIENT}-A`), ...rowsOf(sheet, `${CLIENT}-B`)];
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const cell = row.getCell(arrivalAt);
      expect(cell.value).toBe(BOTH);
      expect([cell.alignment?.wrapText, cell.alignment?.vertical]).toEqual([true, 'top']);
      expect(row.height).toBe(60);
    }
  });

  it('the manifest and the draft packing list carry the same words — the plate no longer trails the route', async () => {
    const manifest = await (async () => {
      const book = new ExcelJS.Workbook();
      await book.xlsx.load((await buildManifestXlsx(truck.out))! as unknown as ArrayBuffer);
      return book;
    })();
    for (const sheet of manifest.worksheets) {
      expect(String(sheet.getRow(1).getCell(1).value), sheet.name).toBe(`Партия P3-${S} [77Z999ZZ] · PLH${S} → PLU${S}`);
    }
    const draft = await sheetOf(await buildPackingXlsx(truck.out));
    expect(String(draft.getRow(3).getCell(1).value)).toBe(
      `PACKING LIST (draft) · P3-${S} [77Z999ZZ] · PLH${S} → PLU${S} · ${tashkentDay()}`,
    );
  });

  it('the invoice NUMBER stays built from the code alone, and the plate stays in «Container» (C3/C5 untouched)', async () => {
    const sheet = await sheetOf(await buildInvoiceXlsx(truck.out));
    expect(sheet.getCell('C3').value).toBe(`${tashkentDay().replaceAll('-', '')}p3${S}`);
    expect(sheet.getCell('C5').value).toBe('77Z999ZZ');
  });
});

describe('the Ostatka names the trucks with their plates, and makes room for both', () => {
  it('the «Партия» column is 34 wide, the cell wraps, and its row is two lines tall', async () => {
    const labels = await arrivalLabelsForPairs([{ lotId: lot.plain, warehouseId: wh.h }]);
    expect(labels.get(`${lot.plain}|${wh.h}`)).toEqual([`P1-${S} [01A123BC]`, `P2-${S} [40B777AA]`]);
    const [row] = await db.select().from(receiptLots).where(eq(receiptLots.id, lot.plain));
    const { buffer } = await buildStockXlsx({
      lines: [
        {
          lot: { ...row!, note: null },
          receivedAt: new Date(),
          marking: null,
          whCode: whCode.h,
          whId: wh.h,
          clientCode: CLIENT,
          inStock: 2,
        },
      ],
      arrivalLabels: labels,
      cols: undefined,
      locale: 'ru',
      can: () => true,
    });
    const sheet = await sheetOf(buffer, 'Stock');
    const at = columnOf(sheet, 1, 'Партия');
    expect(sheet.getColumn(at).width).toBe(34);
    const cell = sheet.getRow(2).getCell(at);
    expect(cell.value).toBe(BOTH);
    expect([cell.alignment?.wrapText, cell.alignment?.vertical]).toEqual([true, 'top']);
    expect(sheet.getRow(2).height).toBe(30);
  });
});
