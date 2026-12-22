import { DOC } from './labels';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { db } from '../../platform/db/client';
import {
  batches,
  boxes,
  clients,
  crates,
  receiptLots,
  receipts,
  scanEvents,
  warehouses,
} from '../../platform/db/schema';
import { lotNamesShownFor } from '../receipts/lot-name';
import { taxRefundReady } from '../receipts/taxrefund-ready';
import { clientInvoiceReady } from '../receipts/client-invoice-ready';
import { withGoodsMarks } from './composition-cells';
import { papersClientInvoiceSql, papersTaxRefundSql } from './tax-refund-papers';
import { batchMemberFilter } from '../scanning/unload';
import { dayIn, OFFICE_TZ } from '@/modules/platform/time/tashkent';
import { truckName } from '../../platform/text/truck-name';
import { goodsPairText } from '../../platform/text/goods-pair';

/**
 * Actual manifest XLSX (W4/spec 6.4): what really departed — per-box list with
 * crate membership and on-spot flags, plus a per-lot summary. Generated from
 * box state, not the plan (the plan is intent; the manifest is fact).
 */
export async function buildManifestXlsx(batchId: string): Promise<Buffer | null> {
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, batchId) });
  if (!batch) return null;
  const [origin, dest] = await Promise.all([
    db.query.warehouses.findFirst({ where: eq(warehouses.id, batch.originWarehouseId) }),
    db.query.warehouses.findFirst({ where: eq(warehouses.id, batch.destWarehouseId) }),
  ]);

  const rows = await db
    .select({
      box: boxes,
      lot: receiptLots,
      clientCode: clients.clientCode,
      marking: receipts.unclaimedMarking,
      crateCode: crates.code,
      taxRefund: papersTaxRefundSql(await taxRefundReady(), sql`${receipts.id}`),
      clientInvoice: papersClientInvoiceSql(await clientInvoiceReady(), sql`${receipts.id}`),
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    .leftJoin(crates, eq(boxes.crateId, crates.id))
    // "What really departed" — which the live pointer cannot say once
    // unloading starts clearing it box by box (same fix as ved-xlsx.ts).
    .where(batchMemberFilter(batchId))
    .orderBy(asc(receiptLots.letter), asc(boxes.seqInLot));

  // Crate membership and the on-spot mark come from THIS batch's load scans,
  // not from live box state: issue clears crate_id (the crate column went
  // blank on a reprint after handover) and the added_on_spot flag describes
  // one journey, not the box for ever (a re-planned box was printing last
  // truck's ⚠ on the next truck's manifest).
  const loadEvents = await db
    .select({ boxId: scanEvents.boxId, crateId: scanEvents.crateId, addedOnSpot: scanEvents.addedOnSpot })
    .from(scanEvents)
    .where(and(eq(scanEvents.batchId, batchId), eq(scanEvents.type, 'load')))
    .orderBy(asc(scanEvents.createdAt), asc(scanEvents.id));
  // The NEWEST load event per box wins (the map keeps the last set).
  const eventByBox = new Map(loadEvents.map((e) => [e.boxId, e]));
  const eventCrateIds = [...new Set(loadEvents.map((e) => e.crateId).filter((id): id is string => !!id))];
  const eventCrates = eventCrateIds.length
    ? await db.select({ id: crates.id, code: crates.code }).from(crates).where(inArray(crates.id, eventCrateIds))
    : [];
  const crateCodeById = new Map(eventCrates.map((c) => [c.id, c.code]));
  // The Russian name as the screens show it — a lot's tarkib while one stands.
  // LIVE, unlike the invoice: a truck's customs papers freeze at the «hujjat
  // yuborildi» tick and the manifest never did (stated to the owner).
  const shown = await lotNamesShownFor(rows.map((row) => row.lot.id));

  const workbook = new ExcelJS.Workbook();
  const summary = workbook.addWorksheet(DOC.sheetSummary);
  summary.columns = [
    { header: DOC.code, key: 'code', width: 14 },
    { header: DOC.product, key: 'product', width: 40 },
    { header: DOC.boxes, key: 'boxCount', width: 10 },
    { header: DOC.kg, key: 'kg', width: 12 },
    { header: DOC.m3, key: 'm3', width: 10 },
  ];
  const detail = workbook.addWorksheet(DOC.sheetBoxes);
  detail.columns = [
    { header: '№', key: 'n', width: 6 },
    { header: DOC.barcode, key: 'shortCode', width: 16 },
    { header: DOC.code, key: 'code', width: 14 },
    { header: DOC.product, key: 'product', width: 36 },
    { header: DOC.crate, key: 'crate', width: 16 },
    { header: DOC.offPlan, key: 'onSpot', width: 10 },
  ];

  // The truck with its plate beside its code (`truckName`, the owner's
  // 2026-12-10 ask) — the one form every paper of a truck prints. The plate
  // stood after the route until then, «KAS-012 · KA → TAS1 · 01A123BC».
  const header = `Партия ${truckName(batch.code, batch.vehiclePlate)} · ${origin?.code} → ${dest?.code}` +
    (batch.driverName ? ` · ${batch.driverName}${batch.driverPhone ? ` (${batch.driverPhone})` : ''}` : '') +
    (batch.departedAt ? ` · ${dayIn(batch.departedAt, OFFICE_TZ)}` : '');
  for (const sheet of [summary, detail]) {
    sheet.insertRow(1, [header]);
    sheet.getRow(1).font = { bold: true, size: 13 };
    sheet.getRow(2).font = { bold: true };
  }

  const byLot = new Map<string, { code: string; product: string; boxCount: number; kg: number; m3: number }>();
  let n = 0;
  for (const { box, lot, clientCode, marking, crateCode, taxRefund, clientInvoice } of rows) {
    n += 1;
    const code = `${clientCode ?? marking ?? '?'}-${lot.letter ?? ''}`;
    const names = shown.get(lot.id);
    const product = withGoodsMarks(goodsPairText(names?.zh ?? lot.productNameZh, names?.ru ?? lot.productNameRu), {
      taxRefund: taxRefund === true,
      clientInvoice: clientInvoice === true,
    });
    const event = eventByBox.get(box.id);
    detail.addRow({
      n,
      shortCode: box.shortCode,
      code,
      product,
      // THIS truck's load event when there is one — a null crate there means
      // it went loose — and the live pointer only for a carton not yet
      // scanned aboard: a hub that re-palletises after departure must not
      // change a departed truck's paper (#645; the invoice's rule, review of
      // the fixes cargo-r3).
      crate: event
        ? event.crateId
          ? crateCodeById.get(event.crateId) ?? ''
          : ''
        : crateCode ?? '',
      onSpot: event?.addedOnSpot ? '⚠' : '',
    });
    const agg = byLot.get(lot.id) ?? { code, product, boxCount: 0, kg: 0, m3: 0 };
    agg.boxCount += 1;
    agg.kg += Number(lot.totalWeightKg) / lot.boxCount;
    agg.m3 += Number(lot.totalVolumeM3) / lot.boxCount;
    byLot.set(lot.id, agg);
  }
  let totalKg = 0;
  let totalM3 = 0;
  for (const agg of byLot.values()) {
    summary.addRow({
      code: agg.code,
      product: agg.product,
      boxCount: agg.boxCount,
      kg: Math.round(agg.kg * 10) / 10,
      m3: Math.round(agg.m3 * 1000) / 1000,
    });
    totalKg += agg.kg;
    totalM3 += agg.m3;
  }
  const totalRow = summary.addRow({
    code: DOC.total,
    product: '',
    boxCount: n,
    kg: Math.round(totalKg * 10) / 10,
    m3: Math.round(totalM3 * 1000) / 1000,
  });
  totalRow.font = { bold: true };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
