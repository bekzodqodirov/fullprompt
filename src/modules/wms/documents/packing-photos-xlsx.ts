import { DOC, docDate } from './labels';
import { arrivalsForLots } from './arrivals';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { db } from '../../platform/db/client';
import {
  attachments,
  batches,
  boxes,
  clients,
  receiptLots,
  receipts,
  warehouses,
} from '../../platform/db/schema';
import { getStorage } from '../../platform/files/storage';
import { runPooled } from '../../../components/pooled';
import { SHEET_PHOTO_PX, fitInBox, sheetPhoto, sheetPhotoKey, type SheetPhoto } from './sheet-photo';
import { aboardFilter } from '../scanning/unload';
import { compositionMode, paperLines, truckSegments } from '../receipts/composition-math';
import { lotTrucksFor, paperCompositionsFor } from '../receipts/lot-composition';
import {
  ESTIMATE_FILL,
  estimateNote,
  packingBoxesCell,
  packingPiecesCell,
  packingProductCell,
  withGoodsMarks,
  TAX_REFUND_FILL,
  TRUCK_CELL_JOIN,
  wrappedLines,
} from './composition-cells';
import { taxRefundReady } from '../receipts/taxrefund-ready';
import { papersClientInvoiceSql, papersTaxRefundSql } from './tax-refund-papers';
import {
  insertRefundSummary,
  paperRefund,
  REFUND_WIDTH,
} from './tax-refund-groups';
import { clientInvoiceReady } from '../receipts/client-invoice-ready';
import { truckName } from '../../platform/text/truck-name';
import { goodsPairText } from '../../platform/text/goods-pair';

/**
 * The «Партия прихода» column: every truck in it carries its plate since
 * 2026-12-10 («KAS-012 [01A123BC], KAS-020 [40B777AA]» is 38 characters) and
 * the date beside it is always filled, so the cell WRAPS and its row grows —
 * unwrapped, the second truck's plate was the part Excel cut off.
 */
const ARRIVAL_WIDTH = 34;

/**
 * Packing list WITH photos (owner's request, feedback round 8): after loading,
 * one row per lot actually ON the batch — code, product zh/ru, boxes, kg, m³ —
 * with every lot photo embedded to the right (same layout as the agent file).
 * Built from the truck's real cargo (`aboardFilter`: its manifest, minus
 * what is merely reserved) so it stays correct after unload/close — and, since
 * an office count can dial a lot DOWN (0112, decision 25), never from the scan
 * history, which keeps every carton that was ever put on and taken off.
 *
 * Each row also says what brought the lot to the warehouse this truck loads
 * FROM — the agent sheet's arrival rule from its one home — because the
 * owner downloaded this list and read factory cargo as nothing at all: «shu
 * zavoddan, shu mashinada kelgan deb» (docs/ZAVOD-YOPISH.md §5).
 */
export async function buildPackingPhotosXlsx(batchId: string): Promise<Buffer | null> {
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, batchId) });
  if (!batch) return null;
  const [origin, dest] = await Promise.all([
    db.query.warehouses.findFirst({ where: eq(warehouses.id, batch.originWarehouseId) }),
    db.query.warehouses.findFirst({ where: eq(warehouses.id, batch.destWarehouseId) }),
  ]);

  // «🧾 Tax refund» (0153, his 6b), asked of the probe first (§J1). Grouped
  // per LOT, so the prixod is `receipt_lots.receipt_id` — functionally
  // dependent on the grouped key — never `receipts.id` (42803, §J2).
  const taxRefundOn = await taxRefundReady();
  const clientInvoiceOn = await clientInvoiceReady();
  const rows = await db
    .select({
      lot: receiptLots,
      clientCode: clients.clientCode,
      marking: receipts.unclaimedMarking,
      receivedAt: receipts.receivedAt,
      loaded: sql<number>`count(DISTINCT ${boxes.id})`,
      taxRefund: papersTaxRefundSql(taxRefundOn, sql`${receiptLots.receiptId}`),
      clientInvoice: papersClientInvoiceSql(clientInvoiceOn, sql`${receiptLots.receiptId}`),
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    .where(aboardFilter(batchId))
    .groupBy(receiptLots.id, clients.clientCode, receipts.unclaimedMarking, receipts.receivedAt)
    .orderBy(asc(receiptLots.letter));
  if (rows.length === 0) return null;

  const lotIds = rows.map((r) => r.lot.id);
  const photoRows = await db
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.entityType, 'receipt_lot'),
        inArray(attachments.entityId, lotIds),
        eq(attachments.kind, 'photo'),
      ),
    )
    .orderBy(asc(attachments.createdAt));
  const photosByLot = new Map<string, string[]>();
  for (const att of photoRows) {
    photosByLot.set(att.entityId, [...(photosByLot.get(att.entityId) ?? []), att.id]);
  }
  const maxPhotos = Math.max(1, ...[...photosByLot.values()].map((ids) => ids.length));

  // Which truck — a batch «KAS-012 [plate]», or a factory trip «ZR-… [plate] ·
  // factory» — brought each lot to the warehouse this truck loads from. One
  // query for the sheet.
  const arrivals = await arrivalsForLots(lotIds, batch.originWarehouseId);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('PACKING LIST');
  const dataColumns = [
    { header: DOC.code, key: 'code', width: 14 },
    { header: DOC.product, key: 'product', width: 40 },
    // His 8.5: the pieces BEFORE the carton count, blank when unknown.
    { header: DOC.pieces, key: 'pieces', width: 10 },
    { header: DOC.boxes, key: 'boxCount', width: 10 },
    { header: DOC.kg, key: 'kg', width: 10 },
    { header: DOC.m3, key: 'm3', width: 10 },
    // «Возврат НДС (退税) / Tax refund» (0153, §J5) BEFORE the arrival: the
    // owner's 2026-08-07 rule keeps the receipt date right before the photos.
    ...(taxRefundOn ? [{ header: DOC.taxRefundCustoms, key: 'taxRefund', width: REFUND_WIDTH }] : []),
    // BEFORE the date: the owner's 2026-08-07 rule keeps the receipt date
    // immediately before the photos.
    { header: DOC.arrivalBatch, key: 'arrival', width: ARRIVAL_WIDTH },
    // Owner (2026-08-07): the receipt date, right before the photos.
    { header: DOC.date, key: 'date', width: 12 },
  ];
  // The photographs anchor right after the data — DERIVED from the list
  // above, so a column added to it never leaves a picture over a data cell.
  const PHOTO_START_COL = dataColumns.length; // zero-based
  sheet.columns = [
    ...dataColumns,
    ...Array.from({ length: maxPhotos }, (_, i) => ({
      header: i === 0 ? DOC.photo : '',
      key: `photo${i}`,
      width: 14,
    })),
  ];
  sheet.getRow(1).font = { bold: true };

  let totalBoxes = 0;
  let totalKg = 0;
  let totalM3 = 0;
  for (const row of rows) {
    totalBoxes += Number(row.loaded);
    totalKg += (Number(row.lot.totalWeightKg) / row.lot.boxCount) * Number(row.loaded);
    totalM3 += (Number(row.lot.totalVolumeM3) / row.lot.boxCount) * Number(row.loaded);
  }
  // The truck the list is OF, with its plate — the one form every paper of a
  // truck prints (`truckName`; the manifest and the draft packing list too).
  sheet.insertRow(1, [
    `PACKING LIST · ${truckName(batch.code, batch.vehiclePlate)} · ${origin?.code} → ${dest?.code} · ${totalBoxes} кор. · ${totalKg.toFixed(1)} кг · ${totalM3.toFixed(2)} м³`,
  ]);
  sheet.getRow(1).font = { bold: true, size: 13 };
  const refund = await paperRefund(
    rows.map(({ lot, clientCode, marking, loaded, taxRefund, clientInvoice }) => ({
      receiptId: lot.receiptId,
      code: `${clientCode ?? marking ?? '?'}-${lot.letter ?? ''}`,
      taxRefund,
      clientInvoice,
      boxes: Number(loaded),
      kg: (Number(lot.totalWeightKg) / lot.boxCount) * Number(loaded),
      m3: (Number(lot.totalVolumeM3) / lot.boxCount) * Number(loaded),
    })),
  );
  const summaryRows = insertRefundSummary(sheet, 2, refund);

  // The 800-px copy, fitted into its cell (`sheet-photo.ts` — his «hira
  // korinyabti»); four at a time, as every other photo pipe here.
  const thumbs = new Map<string, SheetPhoto>();
  await runPooled(photoRows, 4, async (att) => {
    try {
      const bytes = await getStorage().get(sheetPhotoKey(att));
      thumbs.set(att.id, await sheetPhoto(bytes, SHEET_PHOTO_PX.document));
    } catch {
      /* photo unavailable — leave the cell empty */
    }
  });

  // Lot tarkibi: a composed lot prints one row per line on this truck —
  // frozen while the truck is ticked «hujjat yuborildi».
  const [compositions, lotTrucks] = await Promise.all([
    paperCompositionsFor(batchId, lotIds),
    lotTrucksFor(db, lotIds),
  ]);

  let rowNo = 3 + summaryRows;
  for (const { lot, clientCode, marking, receivedAt, loaded, taxRefund, clientInvoice } of rows) {
    const marks = { taxRefund, clientInvoice };
    const kg = (Number(lot.totalWeightKg) / lot.boxCount) * Number(loaded);
    const m3 = (Number(lot.totalVolumeM3) / lot.boxCount) * Number(loaded);
    const d = receivedAt;
    const code = `${clientCode ?? marking ?? '?'}-${lot.letter ?? ''}`;
    const comp = compositions.get(lot.id);
    // Every row of the lot, a composed lot's every line too: a row copied out
    // of the sheet still says which truck brought it.
    const arrival = arrivals.get(lot.id)?.labels.join(TRUCK_CELL_JOIN) || '—';
    // A photograph tall, taller when the trucks need more than four lines; the
    // row reads from the top, where its photograph hangs and where the wrapped
    // trucks begin.
    const rowHeight = Math.max(
      60,
      15 * wrappedLines(arrival, ARRIVAL_WIDTH),
      taxRefundOn ? 15 * refund.cellLines(lot.receiptId) : 0,
    );
    const fitRow = (row: ExcelJS.Row) => {
      row.height = rowHeight;
      row.eachCell((each) => {
        each.alignment = { ...each.alignment, vertical: 'top' };
      });
      row.getCell('arrival').alignment = { wrapText: true, vertical: 'top' };
      if (taxRefundOn) row.getCell('taxRefund').alignment = { wrapText: true, vertical: 'top' };
    };
    const photoRow = rowNo;
    const trCell = taxRefundOn ? { taxRefund: refund.cell(lot.receiptId) } : {};
    // The TR row's green: its group and its code — never the product cell, whose
    // yellow is the estimate's alone (§J5).
    const markTaxRefund = (atRow: number) => {
      if (!taxRefund) return;
      sheet.getRow(atRow).getCell('code').fill = TAX_REFUND_FILL;
      sheet.getRow(atRow).getCell('taxRefund').fill = TAX_REFUND_FILL;
    };
    if (comp) {
      // The values the uncomposed row prints today, passed on — never
      // recomputed — so the lines sum to exactly that figure.
      const view = paperLines(
        comp,
        { boxCount: lot.boxCount, kg: lot.totalWeightKg, m3: lot.totalVolumeM3 },
        {
          segments: truckSegments(lotTrucks.get(lot.id) ?? [], batchId),
          cartons: Number(loaded),
          kg: Number(kg.toFixed(1)),
          m3: Number(m3.toFixed(3)),
        },
      );
      const mode = compositionMode(comp.lines) === 'separate' ? 'separate' : 'mixed';
      view.lines.forEach((line, i) => {
        const row = sheet.getRow(rowNo);
        row.values = {
          code,
          product: withGoodsMarks(packingProductCell(line), marks),
          pieces: packingPiecesCell(line),
          boxCount: packingBoxesCell(line, mode, i === 0, Number(loaded)),
          kg: line.kg,
          m3: line.m3 ?? '',
          ...trCell,
          arrival,
          date: docDate(d),
        };
        fitRow(row);
        markTaxRefund(rowNo);
        if (view.estimate) {
          row.getCell(2).note = estimateNote(view, Number(loaded), lot.boxCount);
          row.getCell(2).fill = ESTIMATE_FILL;
        }
        rowNo += 1;
      });
    } else {
      sheet.getRow(rowNo).values = {
        code,
        product: withGoodsMarks(goodsPairText(lot.productNameZh, lot.productNameRu), marks),
        // An uncomposed lot states no count anywhere — blank, his 8.5.
        pieces: '',
        boxCount: Number(loaded),
        kg: Number(kg.toFixed(1)),
        m3: Number(m3.toFixed(3)),
        ...trCell,
        arrival,
        // The document leaves the company (DOC's rule) — dd.mm.yyyy reads the
        // same at the border and in the office, no locale to guess.
        date: docDate(d),
      };
      fitRow(sheet.getRow(rowNo));
      markTaxRefund(rowNo);
      rowNo += 1;
    }
    // The lot's photographs on its FIRST row only — the photo is a carton of
    // the lot, not of any one line.
    const photoIds = photosByLot.get(lot.id) ?? [];
    photoIds.forEach((photoId, i) => {
      const thumb = thumbs.get(photoId);
      if (!thumb) return;
      const imageId = workbook.addImage({
        buffer: thumb.buffer as unknown as ExcelJS.Buffer,
        extension: 'jpeg',
      });
      sheet.addImage(imageId, {
        tl: { col: PHOTO_START_COL + i + 0.1, row: photoRow - 1 + 0.1 },
        ext: fitInBox(thumb),
      });
    });
  }

  refund.addSheet(workbook);

  // STORED, not deflated: JPEG does not shrink under deflate, and exceljs's
  // default ran pure-JS deflate over every photograph on the one Node process
  // — 9 s of CPU at 1,200 photos for ~1 % of size (the review).
  return Buffer.from(await workbook.xlsx.writeBuffer({ zip: { compression: 'STORE' } }));
}
