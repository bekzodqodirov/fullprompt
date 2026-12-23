import ExcelJS from 'exceljs';
import {
  batchRegister,
  heldFreightCosts,
  landedCostByClient,
  landedCostByLot,
  stockAging,
  unconvertedCosts,
} from './queries';
import { reportLabels } from './labels';
import { dayIn, OFFICE_TZ, tashkentDay, tashkentMinute } from '@/modules/platform/time/tashkent';
import { truckName } from '@/modules/platform/text/truck-name';
import { wrappedLines } from '../documents/composition-cells';
import { goodsPairText } from '../../platform/text/goods-pair';

/**
 * A truck column holding «TAS-012 [01A123BC]» (`truckName`, the one printed
 * form — the owner, 2026-12-10: «excelda ham mashina nomerlari korinsin»):
 * a code and a plate of up to twenty characters. The plate sits INSIDE the
 * existing cell, never in a column of its own — a reader of these files
 * finds its columns by position. At the old 12 the plate was the part Excel
 * cut, since the next cell is never empty.
 */
const TRUCK_WIDTH = 30;

/**
 * §13 report XLSX builders — same queries as the report pages.
 *
 * Every builder takes the reader's locale: these files are downloaded to be
 * read, so their headers follow the same language as the screens (the customs
 * documents deliberately stay bilingual instead — see documents/).
 */

function sheetSetup(workbook: ExcelJS.Workbook, name: string, title: string) {
  const sheet = workbook.addWorksheet(name);
  sheet.addRow([title]);
  sheet.getRow(1).font = { bold: true, size: 13, name: 'Arial' };
  sheet.addRow([]);
  return sheet;
}

/**
 * `clientId` undefined = every client (and the unclaimed row); a client's id,
 * or `null` for the unclaimed cargo = that one drill-down (audit U19).
 */
export async function buildLandedCostXlsx(clientId: string | null | undefined, locale?: string): Promise<Buffer> {
  const L = reportLabels(locale);
  const workbook = new ExcelJS.Workbook();
  const stamp = tashkentDay();
  // The screen's ⚠s, in the file too: costs with no rate and held yo'lkira
  // bills are in no row here.
  const [unconverted, held] = await Promise.all([unconvertedCosts(), heldFreightCosts()]);
  const gap = unconverted.length
    ? `⚠ ${L.unconvertedCosts}: ${unconverted.map((row) => `${row.amount} ${row.currency}`).join(', ')}`
    : null;
  const heldGap =
    held.count > 0
      ? `⚠ ${L.landedFreightHeld}: ${held.count} · $${held.usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : null;

  if (clientId !== undefined) {
    const lots = await landedCostByLot(clientId);
    const sheet = sheetSetup(
      workbook,
      'Landed cost',
      `${L.tLandedCostByLot}${clientId === null ? ` · ${L.unclaimedCargo}` : ''} · ${stamp}`,
    );
    const head = sheet.addRow([L.lot, L.product, L.boxes, L.kg, L.landedCostUsd, L.usdPerBox]);
    head.font = { bold: true };
    sheet.columns = [
      { width: 8 }, { width: 44 }, { width: 10 }, { width: 10 }, { width: 16 }, { width: 12 },
    ];
    for (const lot of lots) {
      sheet.addRow([
        // Unclaimed cargo is told apart by what is written on the carton.
        clientId === null ? `${lot.marking ?? '?'}-${lot.letter ?? ''}` : (lot.letter ?? ''),
        goodsPairText(lot.productNameZh, lot.productNameRu),
        lot.boxCount,
        lot.kg,
        lot.totalUsd,
        lot.usdPerBox,
      ]);
    }
    const total = sheet.addRow([
      L.total, '',
      lots.reduce((a, l) => a + l.boxCount, 0),
      Math.round(lots.reduce((a, l) => a + l.kg, 0) * 10) / 10,
      Math.round(lots.reduce((a, l) => a + l.totalUsd, 0) * 100) / 100,
      '',
    ]);
    total.font = { bold: true };
    if (gap) sheet.addRow([gap]).font = { bold: true };
    if (heldGap) sheet.addRow([heldGap]).font = { bold: true };
  } else {
    const rows = await landedCostByClient();
    const sheet = sheetSetup(workbook, 'Landed cost', `${L.tLandedCostByClient} · ${stamp}`);
    const head = sheet.addRow([L.client, L.name, L.boxes, L.landedCostUsd]);
    head.font = { bold: true };
    sheet.columns = [{ width: 12 }, { width: 36 }, { width: 10 }, { width: 16 }];
    for (const row of rows) {
      // The unclaimed row is inside the JAMI — it is money the P&L counts.
      sheet.addRow([row.clientCode ?? L.unclaimedCargo, row.clientName ?? '', row.boxCount, row.totalUsd]);
    }
    const total = sheet.addRow([
      L.total, '',
      rows.reduce((a, r) => a + r.boxCount, 0),
      Math.round(rows.reduce((a, r) => a + r.totalUsd, 0) * 100) / 100,
    ]);
    total.font = { bold: true };
    if (gap) sheet.addRow([gap]).font = { bold: true };
    if (heldGap) sheet.addRow([heldGap]).font = { bold: true };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildStockAgingXlsx(warehouseIds?: string[], locale?: string): Promise<Buffer> {
  const L = reportLabels(locale);
  const rows = await stockAging(warehouseIds);
  const workbook = new ExcelJS.Workbook();
  const sheet = sheetSetup(
    workbook,
    'Stock',
    `${L.tStockAging} · ${tashkentDay()}`,
  );
  const head = sheet.addRow([L.warehouse, L.code, L.product, L.boxes, L.kg, L.m3, L.density, L.daysInStock]);
  head.font = { bold: true };
  sheet.columns = [
    { width: 8 }, { width: 12 }, { width: 44 }, { width: 10 },
    { width: 10 }, { width: 8 }, { width: 8 }, { width: 14 },
  ];
  for (const row of rows) {
    sheet.addRow([row.whCode, row.code, row.product, row.boxCount, row.kg, row.m3, row.density ?? '', row.days ?? '?']);
  }
  const total = sheet.addRow([
    L.total, '', '',
    rows.reduce((a, r) => a + r.boxCount, 0),
    Math.round(rows.reduce((a, r) => a + r.kg, 0) * 10) / 10,
    Math.round(rows.reduce((a, r) => a + r.m3, 0) * 100) / 100,
    '', '',
  ]);
  total.font = { bold: true };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/**
 * The batch register file. `costs` is REQUIRED (Q19): the three cost columns
 * are a truck's whole cost total and its tannarx per kilo and per cube, and
 * the caller says whether this reader may see them — an optional flag fails
 * open (#790).
 */
export async function buildBatchRegisterXlsx(
  warehouseIds: string[] | undefined,
  locale: string | undefined,
  opts: { costs: boolean },
): Promise<Buffer> {
  const L = reportLabels(locale);
  const rows = await batchRegister(warehouseIds);
  const workbook = new ExcelJS.Workbook();
  const sheet = sheetSetup(
    workbook,
    'Batches',
    `${L.tBatchRegister} · ${tashkentDay()}`,
  );
  const head = sheet.addRow([
    L.batch, L.route, L.status, L.created, L.departed,
    L.loaded, L.shortLoaded, L.added, L.kg, L.m3,
    ...(opts.costs ? [L.costsUsd, L.usdPerKg, L.usdPerM3] : []),
  ]);
  head.font = { bold: true };
  sheet.columns = [
    { width: TRUCK_WIDTH }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 },
    { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 8 },
    ...(opts.costs ? [{ width: 12 }, { width: 8 }, { width: 8 }] : []),
  ];
  for (const row of rows) {
    sheet.addRow([
      truckName(row.code, row.plate),
      row.route,
      row.status,
      dayIn(row.createdAt, OFFICE_TZ),
      row.departedAt ? dayIn(row.departedAt, OFFICE_TZ) : '',
      row.loaded,
      row.short,
      row.added,
      row.kg,
      row.m3,
      ...(opts.costs ? [row.costUsd, row.usdPerKg ?? '', row.usdPerM3 ?? ''] : []),
    ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildReceiptsJournalXlsx(
  window: import('./queries').JournalWindow,
  warehouseIds?: string[],
  locale?: string,
): Promise<Buffer> {
  const L = reportLabels(locale);
  const { receiptsJournal } = await import('./queries');
  const rows = await receiptsJournal(window, warehouseIds);
  const workbook = new ExcelJS.Workbook();
  // The file names its window the way the screen does — a range when one was
  // asked for, else the last N days.
  const span = typeof window === 'number' ? `${window} ${L.daysSuffix}` : `${window.from} — ${window.to}`;
  const sheet = sheetSetup(workbook, 'Receipts', `${L.tReceiptsJournal} (${span}) · ${tashkentDay()}`);
  const head = sheet.addRow([L.number, L.date, L.warehouse, L.client, L.operator, L.lots, L.boxes, L.kg, L.m3, L.status]);
  head.font = { bold: true };
  sheet.columns = [
    { width: 20 }, { width: 12 }, { width: 8 }, { width: 12 }, { width: 20 },
    { width: 8 }, { width: 10 }, { width: 10 }, { width: 8 }, { width: 12 },
  ];
  for (const row of rows) {
    sheet.addRow([
      row.number, dayIn(row.receivedAt, OFFICE_TZ), row.whCode,
      row.clientCode ?? row.marking ?? '?', row.operator ?? '', row.lots,
      row.boxCount, row.kg, row.m3, row.status,
    ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildUnclaimedXlsx(warehouseIds?: string[], locale?: string): Promise<Buffer> {
  const L = reportLabels(locale);
  const { unclaimedReport } = await import('./queries');
  const rows = await unclaimedReport(warehouseIds);
  const workbook = new ExcelJS.Workbook();
  const sheet = sheetSetup(workbook, 'Unclaimed', `${L.tUnclaimed} · ${tashkentDay()}`);
  const head = sheet.addRow([L.number, L.marking, L.warehouse, L.date, L.days, L.boxes, L.inTransit, L.kg]);
  head.font = { bold: true };
  sheet.columns = [
    { width: 20 }, { width: 14 }, { width: 8 }, { width: 12 }, { width: 8 }, { width: 10 }, { width: 10 }, { width: 10 },
  ];
  for (const row of rows) {
    sheet.addRow([
      row.number, row.marking ?? '', row.whCode, dayIn(row.receivedAt, OFFICE_TZ),
      row.days, row.boxes, row.boxesOnRoad, row.kg,
    ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildClientHistoryXlsx(clientId: string, locale?: string): Promise<Buffer> {
  const L = reportLabels(locale);
  const { clientHistory } = await import('./queries');
  const rows = await clientHistory(clientId);
  const workbook = new ExcelJS.Workbook();
  // Never «History»: Excel reserves that sheet name and exceljs throws on it
  // (`addWorksheet`), so the report's ⬇️ answered 500 — found by the first
  // test that built this file (lot-name-office.integration).
  const sheet = sheetSetup(workbook, 'Client history', `${L.tClientHistory} · ${tashkentDay()}`);
  const head = sheet.addRow([L.lot, L.product, L.receivedAt, L.warehouse, L.batches, L.boxesShort, L.inStock, L.inTransit, L.ready, L.issued, L.lostVoid]);
  head.font = { bold: true };
  sheet.columns = [
    { width: 8 }, { width: 40 }, { width: 12 }, { width: 8 }, { width: TRUCK_WIDTH },
    { width: 8 }, { width: 10 }, { width: 8 }, { width: 8 }, { width: 8 }, { width: 12 },
  ];
  for (const row of rows) {
    // One truck per line of the cell: a lot that rode two trucks wrapped at
    // the spaces of «YW-013 [01A123BC], KAS-020 [40B777AA]» could leave a
    // plate at the start of a line beside the NEXT truck's code.
    const trucks = row.trucks.map((truck) => truckName(truck.code, truck.plate)).join('\n');
    const added = sheet.addRow([
      row.letter ?? '', goodsPairText(row.productNameZh, row.productNameRu),
      dayIn(row.receivedAt, OFFICE_TZ), row.whCode, trucks,
      row.boxCount, row.inStock, row.inTransit, row.ready, row.issued, row.lostVoid,
    ]);
    if (row.trucks.length > 1 || wrappedLines(trucks, TRUCK_WIDTH) > 1) {
      // A written height and a wrapped cell: Excel gives a wrapped cell no
      // room of its own once a row's height is stated, so the height is the
      // text's (`wrappedLines`, the agent sheet's estimate).
      added.getCell(5).alignment = { wrapText: true, vertical: 'top' };
      added.height = 15 * wrappedLines(trucks, TRUCK_WIDTH);
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildStaffActivityXlsx(days: number, locale?: string): Promise<Buffer> {
  const L = reportLabels(locale);
  const { staffActivity } = await import('./queries');
  const rows = await staffActivity(days);
  const workbook = new ExcelJS.Workbook();
  const sheet = sheetSetup(workbook, 'Staff', `${L.tStaffActivity} (${days} ${L.daysSuffix}) · ${tashkentDay()}`);
  const head = sheet.addRow([L.date, L.employee, L.receipts, L.edits, L.labelPrints, L.scans, L.exports]);
  head.font = { bold: true };
  sheet.columns = [
    { width: 12 }, { width: 24 }, { width: 10 }, { width: 10 }, { width: 14 }, { width: 10 }, { width: 10 },
  ];
  for (const row of rows) {
    sheet.addRow([row.day, row.name, row.receipts, row.edits, row.prints, row.scans, row.exports]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildLabelPrintLogXlsx(days: number, locale?: string): Promise<Buffer> {
  const L = reportLabels(locale);
  const { labelPrintLog } = await import('./queries');
  const rows = await labelPrintLog(days);
  const workbook = new ExcelJS.Workbook();
  const sheet = sheetSetup(workbook, 'Labels', `${L.tLabelPrintLog} (${days} ${L.daysSuffix}) · ${tashkentDay()}`);
  const head = sheet.addRow([L.when, L.who, L.receipt, L.labelsCount]);
  head.font = { bold: true };
  sheet.columns = [{ width: 18 }, { width: 24 }, { width: 20 }, { width: 10 }];
  for (const row of rows) {
    sheet.addRow([
      tashkentMinute(row.at),
      row.name, row.receiptNumber ?? row.receiptId, row.count ?? '',
    ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildInTransitXlsx(warehouseIds?: string[], locale?: string): Promise<Buffer> {
  const L = reportLabels(locale);
  const { inTransitBatches } = await import('./queries');
  const rows = await inTransitBatches(warehouseIds);
  const workbook = new ExcelJS.Workbook();
  const sheet = sheetSetup(workbook, 'In transit', `${L.tInTransit} · ${tashkentDay()}`);
  const head = sheet.addRow([L.batch, L.route, L.departed, L.boxes]);
  head.font = { bold: true };
  sheet.columns = [{ width: TRUCK_WIDTH }, { width: 14 }, { width: 12 }, { width: 10 }];
  for (const row of rows) {
    sheet.addRow([
      truckName(row.code, row.plate), `${row.originCode} → ${row.destCode}`,
      row.departedAt ? dayIn(row.departedAt, OFFICE_TZ) : '', row.boxCount,
    ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
