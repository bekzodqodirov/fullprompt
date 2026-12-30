import { DOC } from './labels';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { db } from '../../platform/db/client';
import {
  batches,
  boxes,
  clients,
  crates,
  partners,
  receiptLots,
  receipts,
  scanEvents,
  warehouses,
} from '../../platform/db/schema';
import { getSetting } from '../../platform/settings/service';
import { productKey, tnvedFor } from '../tnved/service';
import { batchMemberFilter } from '../scanning/unload';
import { compositionMode, paperLines, truckSegments } from '../receipts/composition-math';
import { lotTrucksFor, paperCompositionsFor } from '../receipts/lot-composition';
import {
  ESTIMATE_FILL,
  estimateNote,
  invoiceRowCells,
  packingBoxesCell,
  packingPiecesCell,
  packingProductCell,
  TAX_REFUND_FILL,
  TAX_REFUND_MARK,
  withGoodsMarks,
  wrappedLines,
  type GoodsMarks,
} from './composition-cells';
import { taxRefundReady } from '../receipts/taxrefund-ready';
import { papersClientInvoiceSql, papersTaxRefundSql } from './tax-refund-papers';
import { paperRefund, REFUND_WIDTH } from './tax-refund-groups';
import { clientInvoiceReady } from '../receipts/client-invoice-ready';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { truckName } from '../../platform/text/truck-name';
import { effectiveCustoms } from '../partners/customs';
import {
  NO_MERGE,
  invoiceModel,
  type InvoiceModel,
  labelRuns,
  positionEstimateNote,
  positionPiecesNote,
  type InvoiceMergeAnswer,
  type InvoiceSourceRow,
} from './invoice-rows';
import { draftLines, type DraftLine } from './invoice-draft';
import { savedDraft } from './invoice-draft-service';
import { UNIT_WORD } from './invoice-customs';
import { foldRows, guestNote } from './invoice-fold';
import { refText, type InvoiceRef } from './invoice-ref';
import { goodsPairText } from '../../platform/text/goods-pair';

/**
 * The truck's cartons as the customs papers read them. `taxRefundOn` is
 * `taxRefundReady()`, asked by the caller (§J1): each carton then says whether
 * its prixod is «🧾 Tax refund» (0153, his 6b).
 */
async function batchLines(batchId: string, taxRefundOn: boolean) {
  const rows = await db
    .select({
      boxId: boxes.id,
      lot: receiptLots,
      clientCode: clients.clientCode,
      marking: receipts.unclaimedMarking,
      liveCrateId: boxes.crateId,
      receiptId: receipts.id,
      clientId: receipts.clientId,
      customsPartnerId: receipts.customsPartnerId,
      customsByClient: receipts.customsByClient,
      taxRefund: papersTaxRefundSql(taxRefundOn, sql`${receipts.id}`),
      clientInvoice: papersClientInvoiceSql(await clientInvoiceReady(), sql`${receipts.id}`),
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    // Membership by what DEPARTED, not by the live pointer: unloading clears
    // `current_batch_id` box by box, so a customs document regenerated after
    // the truck reached the border came out EMPTY — and these are the papers
    // the export agent works from. Same predicate as costing (#121, #152).
    .where(batchMemberFilter(batchId))
    .orderBy(asc(receiptLots.letter), asc(boxes.seqInLot));
  // The crate a carton rode THIS truck in comes from this truck's own load
  // events, not from the live pointer — the manifest's rule: handing a
  // pallet over or dissolving it at the hub clears `crate_id`, and building
  // a new one there sets it, so an invoice re-downloaded later said 10 places
  // for what crossed as one, or 1 for what crossed as ten (review cargo-4).
  // A carton not loaded yet (the invoice drafted off the plan) has no event
  // and keeps its live crate.
  const events = rows.length
    ? await db
        .select({ boxId: scanEvents.boxId, crateId: scanEvents.crateId })
        .from(scanEvents)
        .where(and(eq(scanEvents.batchId, batchId), eq(scanEvents.type, 'load')))
        .orderBy(asc(scanEvents.createdAt), asc(scanEvents.id))
    : [];
  const rodeIn = new Map<string, string | null>();
  for (const event of events) rodeIn.set(event.boxId, event.crateId);
  const crateOf = (row: (typeof rows)[number]) =>
    rodeIn.has(row.boxId) ? rodeIn.get(row.boxId)! : row.liveCrateId;
  const crateIds = [...new Set(rows.map(crateOf).filter((id): id is string => id !== null))];
  const crateRows = crateIds.length
    ? await db
        .select({ id: crates.id, code: crates.code, kind: crates.kind })
        .from(crates)
        .where(inArray(crates.id, crateIds))
    : [];
  const crateById = new Map(crateRows.map((c) => [c.id, c]));
  return rows.map((row) => {
    const crate = crateOf(row);
    return {
      lot: row.lot,
      clientCode: row.clientCode,
      marking: row.marking,
      receiptId: row.receiptId,
      clientId: row.clientId,
      customsPartnerId: row.customsPartnerId,
      customsByClient: row.customsByClient,
      taxRefund: row.taxRefund === true,
      clientInvoice: row.clientInvoice === true,
      crateCode: crate ? (crateById.get(crate)?.code ?? null) : null,
      crateId: crate,
      crateKind: crate ? (crateById.get(crate)?.kind ?? null) : null,
    };
  });
}

/**
 * «Кол-во мест» per lot on the customs invoice (0112, the owner's Q2 = b):
 * ONLY a pallet is one place — a pallet goes through customs as one wrapped
 * unit, while a yashik or a karkas stays counted by the cartons inside it, as
 * it always has (changing those would renumber the papers of trucks already
 * on the road).
 *
 * A pallet can carry two lots of one client, and a place belongs to ONE line
 * of the invoice, so it goes to the lot holding most of its cartons, a tie
 * to the earlier letter. So the column sums to «loose cartons + one per
 * pallet» — the count the customs officer makes at the truck.
 *
 * The PARTS are the core (lot tarkibi, §4): a composed lot splits its loose
 * cartons and its pallets between its lines differently, so it needs them
 * apart; `invoicePlaces` is their sum and nothing else (one home).
 */
export function invoicePlaceParts(
  rows: readonly {
    lotId: string;
    letter: string | null;
    crateId: string | null;
    crateKind: string | null;
  }[],
): Map<string, { loose: number; pallets: number; onPallets: number }> {
  const parts = new Map<string, { loose: number; pallets: number; onPallets: number }>();
  const pallets = new Map<string, Map<string, { letter: string; n: number }>>();
  const partOf = (lotId: string) => {
    const p = parts.get(lotId) ?? { loose: 0, pallets: 0, onPallets: 0 };
    parts.set(lotId, p);
    return p;
  };
  for (const row of rows) {
    if (row.crateId && row.crateKind === 'palet') {
      const byLot = pallets.get(row.crateId) ?? new Map<string, { letter: string; n: number }>();
      const entry = byLot.get(row.lotId) ?? { letter: row.letter ?? '', n: 0 };
      entry.n += 1;
      byLot.set(row.lotId, entry);
      pallets.set(row.crateId, byLot);
      partOf(row.lotId).onPallets += 1;
    } else {
      partOf(row.lotId).loose += 1;
    }
  }
  for (const byLot of pallets.values()) {
    const [owner] = [...byLot.entries()].sort(
      ([, a], [, b]) => b.n - a.n || a.letter.localeCompare(b.letter),
    );
    if (owner) partOf(owner[0]).pallets += 1;
  }
  return parts;
}

export function invoicePlaces(
  rows: readonly {
    lotId: string;
    letter: string | null;
    crateId: string | null;
    crateKind: string | null;
  }[],
): Map<string, number> {
  const places = new Map<string, number>();
  for (const [lotId, p] of invoicePlaceParts(rows)) places.set(lotId, p.loose + p.pallets);
  return places;
}

/**
 * What every paper of THIS truck reads about its composed lots: the
 * composition (frozen while the truck is ticked «hujjat yuborildi») and
 * where each lot's cartons on this truck sit in the lot's order — after its
 * earlier crossing trucks, or, on a sent truck, where they sat at the tick.
 */
async function paperContext(batchId: string, lotIds: string[]) {
  const [compositions, trucks] = await Promise.all([
    paperCompositionsFor(batchId, lotIds),
    lotTrucksFor(db, lotIds),
  ]);
  return {
    compositions,
    segments: (lotId: string) => truckSegments(trucks.get(lotId) ?? [], batchId),
  };
}

const lotTotalsOf = (lot: typeof receiptLots.$inferSelect) => ({
  boxCount: lot.boxCount,
  kg: lot.totalWeightKg,
  m3: lot.totalVolumeM3,
});

async function header(sheet: ExcelJS.Worksheet, batchId: string, title: string) {
  const batch = (await db.query.batches.findFirst({ where: eq(batches.id, batchId) }))!;
  const [origin, dest] = await Promise.all([
    db.query.warehouses.findFirst({ where: eq(warehouses.id, batch.originWarehouseId) }),
    db.query.warehouses.findFirst({ where: eq(warehouses.id, batch.destWarehouseId) }),
  ]);
  const companyName = String(await getSetting('company_name'));
  const companyAddress = String(await getSetting('company_address'));
  const companyPhone = String(await getSetting('company_phone'));
  sheet.addRow([companyName]);
  sheet.getRow(1).font = { bold: true, size: 14 };
  sheet.addRow([`${companyAddress} · ${companyPhone}`]);
  // The truck with its plate beside its code (`truckName`, the owner's
  // 2026-12-10 ask) — the same words as the photo packing list's title. The
  // plate stood after the route until then.
  sheet.addRow([`${title} · ${truckName(batch.code, batch.vehiclePlate)} · ${origin?.code} → ${dest?.code} · ${tashkentDay()}`]);
  sheet.getRow(3).font = { bold: true };
  sheet.addRow([]);
  return batch;
}

/**
 * What a sticker of this lot says, as the invoice's «Маркировка» column
 * writes it: the client's code and the lot's letter («GS777-AB» — his
 * «klient kodini va berilgan kod (AA, AB, AC)»). Cargo received under a
 * hand-written marking and claimed later still CARRIES the marking on its
 * cartons, so it follows in brackets; unclaimed cargo has only the marking.
 */
export function invoiceLotLabel(lot: { clientCode: string | null; marking: string | null; letter: string | null }): string {
  const letter = lot.letter ?? '';
  if (lot.clientCode && lot.marking) return `${lot.clientCode}-${letter} (${lot.marking})`;
  return `${lot.clientCode ?? lot.marking ?? '?'}-${letter}`;
}

/** Who clears a scope, for the dialog — absent for the truck's own answer. */
export interface InvoiceScopeNote {
  kind: 'client' | 'firm';
  name: string;
}

export interface InvoiceSource {
  batch: typeof batches.$inferSelect;
  rows: InvoiceSourceRow[];
  /** scope token → who clears it, only for the scopes that are NOT the truck's own. */
  scopes: Map<string, InvoiceScopeNote>;
  /** 0153 is there: the invoice prints its «Возврат НДС (退税) / Tax refund» column. */
  taxRefundOn: boolean;
}

/**
 * The invoice's SOURCE rows (docs/TARKIB-TUZATISH.md §6.1) — exactly what
 * this builder printed before positions existed, unmerged: one row per lot
 * with no tarkib (its own name, the memory's code, «кг»), one per printed
 * tarkib line (the line's own name and code — never the memory's, a line has
 * no memory key; «шт» when its pieces land here). The sheet AND the dialog
 * that asks «qo'shaymi?» are computed from this one list (#513).
 *
 * Lots stand in a TOTAL order — letter, then label, then id: the query's
 * `ORDER BY letter, seq_in_lot` interleaves lots that share a letter, so the
 * same truck could print its rows in another order on the next download, and
 * a merged position takes its FIRST member's slot.
 */
export async function invoiceSourceRows(batchId: string): Promise<InvoiceSource | null> {
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, batchId) });
  if (!batch) return null;
  const taxRefundOn = await taxRefundReady();
  // «Invoysni mijozning o'zi beradi» (0155, item 8): such a prixod is cleared
  // on its client's own invoice, so nothing of it is on ours. Taken out FIRST:
  // a pallet it shares with cargo that stays is then a place of the cargo that
  // stays.
  const rows = (await batchLines(batchId, taxRefundOn)).filter((row) => !row.clientInvoice);
  const placeRows = rows.map(({ lot, crateId, crateKind }) => ({ lotId: lot.id, letter: lot.letter, crateId, crateKind }));
  const places = invoicePlaces(placeRows);
  const placeParts = invoicePlaceParts(placeRows);
  const byLot = new Map<
    string,
    {
      lot: typeof receiptLots.$inferSelect;
      product: string;
      nameZh: string;
      boxCount: number;
      kg: number;
      label: string;
      at: number;
      first: (typeof rows)[number];
    }
  >();
  // The letters in the query's own order (the database's collation, NULL last).
  const letterAt = new Map<string | null, number>();
  for (const row of rows) {
    const { lot } = row;
    if (!letterAt.has(lot.letter)) letterAt.set(lot.letter, letterAt.size);
    const agg = byLot.get(lot.id) ?? {
      lot,
      product: lot.productNameRu?.trim() || lot.productNameZh,
      nameZh: lot.productNameZh,
      boxCount: 0,
      kg: 0,
      label: invoiceLotLabel({ clientCode: row.clientCode, marking: row.marking, letter: lot.letter }),
      at: letterAt.get(lot.letter)!,
      first: row,
    };
    agg.boxCount += 1;
    agg.kg += Number(lot.totalWeightKg) / lot.boxCount;
    byLot.set(lot.id, agg);
  }
  const lots = [...byLot.entries()].sort(
    ([idA, a], [idB, b]) => a.at - b.at || (a.label < b.label ? -1 : a.label > b.label ? 1 : idA < idB ? -1 : 1),
  );
  // ТНВЭД memory (Phase 1.5): known products prefill; unknown stay blank.
  const tnved = await tnvedFor(lots.map(([, a]) => a.nameZh));
  // Lot tarkibi: a composed lot prints one row per line on this truck.
  const papers = await paperContext(batchId, lots.map(([id]) => id));

  // Who clears each prixod (the Rastamojka panel's own rule): rows of
  // different answers never share a position.
  const own = effectiveCustoms({ customsPartnerId: null, customsByClient: null }, batch);
  const scopeOf = (row: (typeof rows)[number]) => {
    const choice = effectiveCustoms(row, batch);
    return {
      key: choice.byClient ? `client:${row.clientId ?? row.receiptId}` : `firm:${choice.partnerId ?? ''}`,
      choice,
    };
  };
  const ownKey = own.byClient ? null : `firm:${own.partnerId ?? ''}`;
  const firmIds = [...new Set(lots.map(([, a]) => scopeOf(a.first).choice.partnerId).filter((id): id is string => id !== null))];
  const firms = firmIds.length
    ? await db.select({ id: partners.id, name: partners.name }).from(partners).where(inArray(partners.id, firmIds))
    : [];
  const firmName = new Map(firms.map((f) => [f.id, f.name]));
  const scopes = new Map<string, InvoiceScopeNote>();

  const out: InvoiceSourceRow[] = [];
  for (const [lotId, agg] of lots) {
    const kg = Math.round(agg.kg * 10) / 10;
    const m3 = (Number(agg.lot.totalVolumeM3) / agg.lot.boxCount) * agg.boxCount;
    const comp = papers.compositions.get(lotId);
    const { key: scope, choice } = scopeOf(agg.first);
    if (scope !== ownKey && !scopes.has(scope)) {
      scopes.set(
        scope,
        choice.byClient
          ? { kind: 'client', name: agg.first.clientCode ?? agg.first.marking ?? '?' }
          : { kind: 'firm', name: choice.partnerId ? (firmName.get(choice.partnerId) ?? '?') : '—' },
      );
    }
    const lot = { lotId, label: agg.label, lines: comp ? comp.lines.length : 0 };
    if (comp) {
      // The composed lot's rows: netto = brutto = the line's kg, which sum to
      // exactly the single figure the lot printed before.
      const view = paperLines(comp, lotTotalsOf(agg.lot), {
        segments: papers.segments(lotId),
        cartons: agg.boxCount,
        kg,
        m3,
        places: placeParts.get(lotId) ?? { loose: agg.boxCount, pallets: 0, onPallets: 0 },
      });
      const estimate = view.estimate ? estimateNote(view, agg.boxCount, agg.lot.boxCount) : null;
      for (const line of view.lines) {
        const cells = invoiceRowCells(line);
        out.push({
          lot,
          name: cells.product,
          code: cells.code,
          unit: cells.unit,
          pieces: cells.unit === 'шт' ? cells.quantity : null,
          places: line.places,
          kgTenths: Math.round(cells.kg * 10),
          m3: line.m3 || null,
          estimate,
          scope,
          taxRefund: agg.first.taxRefund,
        });
      }
      continue;
    }
    // ТНВЭД prefills from memory (still editable in Excel); the measured
    // weight goes into both netto and brutto — netto is corrected by hand
    // when the tare matters.
    out.push({
      lot,
      name: agg.product,
      code: tnved.get(productKey(agg.nameZh))?.tnvedCode ?? '',
      unit: 'кг',
      pieces: null,
      places: places.get(lotId) ?? agg.boxCount,
      kgTenths: Math.round(kg * 10),
      m3: m3 || null,
      estimate: null,
      scope,
      taxRefund: agg.first.taxRefund,
    });
  }
  return { batch, rows: out, scopes, taxRefundOn };
}

/** The invoice's «Tax refund» column, L — after «Сумма» (§J5). */
const TAX_REFUND_COL = 12;

/** One printed row, whoever wrote it: the system's count or a person's edit. */
interface PaperRow {
  name: string;
  code: string;
  unit: string;
  quantity: number;
  places: number | 'part' | null;
  netto: number;
  brutto: number;
  price: number | null;
  marks: { text: string; red: boolean }[];
  /** The goods folded into this row, one line each. */
  added: string;
  /** One of them is another good than the row's own: the paper must show it. */
  addedOther: boolean;
  /** Their value, joined to the row's own amount. */
  extraAmount: number;
  /** Their references, under the row's own. */
  guestRefs: InvoiceRef[];
  estimate: string | null;
  piecesNote: string | null;
  taxRefund: boolean;
  ref: InvoiceRef | null;
}

const modelPaper = (model: InvoiceModel): PaperRow[] =>
  model.positions.map((p) => ({
    name: p.name,
    code: p.code,
    unit: p.unit,
    quantity: p.quantity,
    places: p.places,
    netto: p.kgTenths / 10,
    brutto: p.kgTenths / 10,
    price: null,
    marks: labelRuns(p, model.redLabels),
    estimate: positionEstimateNote(p),
    piecesNote: positionPiecesNote(p),
    taxRefund: p.taxRefund,
    ref: null,
    added: '',
    addedOther: false,
    extraAmount: 0,
    guestRefs: [],
  }));

const draftPaper = (lines: readonly DraftLine[]): PaperRow[] =>
  foldRows(lines).map(({ line, guests, ...row }) => ({
    ...row,
    code: line.code,
    unit: line.unit,
    price: line.price,
    ref: line.ref,
    taxRefund: line.taxRefund,
    estimate: [line, ...guests.map((g) => g.line)].flatMap((l) => l.estimate ?? []).join('\n') || null,
    piecesNote: line.system ? positionPiecesNote(line.system) : null,
    added: guests.map((g) => guestNote(g.line, g.merged)).join('\n'),
    addedOther: guests.some((g) => !g.merged),
    guestRefs: guests.flatMap((g) => (g.merged || !g.line.ref ? [] : [g.line.ref])),
  }));

/** The red of a sticker that may hold another good — bold too, so it survives a black-and-white print. */
const RED_MARK = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFC00000' } } as const;
const PLAIN_MARK = { name: 'Arial', size: 11 } as const;

/**
 * INVOICE & PACKING LIST draft (W6) mirroring the owner's real ka23 invoice
 * file (feedback round 6): the same header block (Invoice №, date, container,
 * Sender / Seller / Consignee requisites from settings, transport + delivery
 * terms) and the same table columns incl. ТНВЭД. Prices and the netto
 * correction are left for the VED manager; the amount column and totals are
 * live formulas.
 *
 * Since 2026-11-10 (his item 6) the rows are POSITIONS (`invoice-rows.ts`):
 * same code + same name + same unit is one row; a code that still holds
 * several rows is merged only by the answers the address carries (`answer`);
 * column B names the stickers behind each row, and a sticker whose lot holds
 * several goods that do not stand in one row is RED — «shu karobkani
 * ochganimda 3-4 TNVED koddagi tovardan birini ochishim mumkin».
 */
export async function buildInvoiceXlsx(batchId: string, answer: InvoiceMergeAnswer = NO_MERGE): Promise<Buffer | null> {
  const source = await invoiceSourceRows(batchId);
  if (!source) return null;
  const { batch } = source;
  const saved = await savedDraft(batchId);
  const paper = saved ? draftPaper(draftLines(source.rows, saved.lines)) : modelPaper(invoiceModel(source.rows, answer));
  // The team's own columns of an edited invoice (docs/FURA-INVOYSI.md), hidden (the owner, 2026-12-30): «Маркировка», and
  // the LAST three — the reference, its «С графа» date and the base's value per unit.
  // What was folded in stands right after «Маркировка», and pushes the rest one column on. It is hidden only while every
  // good in it is the row's own (`invoice-fold.ts`).
  const added = paper.some((p) => p.added !== '');
  const addedShown = paper.some((p) => p.addedOther);
  const d = added ? 1 : 0;
  const at = (col: number) => (col > 2 ? col + d : col);
  const L = (col: number) => String.fromCharCode(64 + at(col));
  const taxRefundCol = at(TAX_REFUND_COL);
  const refCol = saved ? at(source.taxRefundOn ? TAX_REFUND_COL : 11) + 1 : null;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('invoice packinglist');
  sheet.columns = [
    { width: 4 }, { width: 22 }, ...(added ? [{ width: 44 }] : []), { width: 46 }, { width: 13 }, { width: 8 }, { width: 11 },
    { width: 11 }, { width: 13 }, { width: 14 }, { width: 12 }, { width: 15 },
    // L: «Возврат НДС (退税) / Tax refund» (0153, §J5) — APPENDED after
    // «Сумма», so A-K, the `J*F` amount and the four SUMs are untouched.
    ...(source.taxRefundOn ? [{ width: 14 }] : []),
    ...(refCol !== null ? [{ width: 34 }, { width: 13 }, { width: 16 }] : []),
  ];

  const [sender, seller, consignee, transport, delivery, customsPost] = await Promise.all([
    getSetting('ved_sender'),
    getSetting('ved_seller'),
    getSetting('ved_consignee'),
    getSetting('ved_transport'),
    getSetting('ved_delivery_terms'),
    getSetting('ved_customs_post'),
  ]);

  // The office's day (R5) — the invoice number is built from it, so in UTC
  // an invoice made before 05:00 carried yesterday's number and date.
  const today = tashkentDay();
  const dateCompact = today.replaceAll('-', '');
  const setWrapped = (cell: string, value: string) => {
    sheet.getCell(cell).value = value;
    sheet.getCell(cell).alignment = { wrapText: true, vertical: 'top' };
  };

  // The header's VALUES stand in column C since «Маркировка» took B — and B
  // is left empty beside the labels of column A, which is only 4 wide: with a
  // value beside it «Отправитель/Sender:» was cut to «Отпр»; with none the
  // label spills over and reads whole. A hidden B leaves no room to spill, so
  // an edited invoice's labels stand in its first visible wide column.
  const labels = !saved ? 'A' : added && addedShown ? 'C' : L(3);
  const values = !saved ? 'C' : String.fromCharCode(labels.charCodeAt(0) + 1);
  const last = L(10);
  const title = `${saved ? labels : 'C'}1`;
  sheet.mergeCells(`${title}:${last}1`);
  sheet.getCell(title).value = 'I N V O I C E  &  PACKING LIST';
  sheet.getCell(title).font = { bold: true, size: 14 };
  sheet.getCell(title).alignment = { horizontal: 'center' };
  const label = (row: number, text: string) => {
    sheet.getCell(`${labels}${row}`).value = text;
  };
  const block = (row: number, to: number, text: string) => {
    sheet.mergeCells(`${values}${row}:${last}${to}`);
    setWrapped(`${values}${row}`, text);
  };

  label(3, 'Invoice № :');
  sheet.getCell(`${values}3`).value = `${dateCompact}${batch.code.replace('-', '').toLowerCase()}`;
  label(4, 'Date :');
  sheet.getCell(`${values}4`).value = today;
  label(5, '№ Контейнер /Container:');
  sheet.getCell(`${values}5`).value = batch.vehiclePlate ?? 'by track';

  label(7, 'Отправитель/Sender:');
  block(7, 8, String(sender));
  label(10, 'Seller/ Продавец:');
  block(10, 11, String(seller));
  label(13, 'Получатель/Consignee:');
  block(13, 15, String(consignee));

  label(17, 'Способ транспортировки:');
  sheet.getCell(`${values}17`).value = String(transport);
  sheet.getCell(`${L(9)}17`).value = String(customsPost);
  label(18, 'Условия поставки:');
  sheet.getCell(`${values}18`).value = String(delivery);

  const head = sheet.getRow(20);
  head.values = [
    '№', DOC.lotMarks, ...(added ? [DOC.addedGoods] : []), DOC.productName, DOC.hsCode, DOC.unit, DOC.quantity, DOC.places,
    DOC.netWeight, DOC.grossWeight, DOC.price, DOC.totalAmount,
    ...(source.taxRefundOn ? [DOC.taxRefundCustoms] : []),
    ...(refCol !== null ? [DOC.customsRef, DOC.customsRefDate, DOC.customsRefBase] : []),
  ];
  head.font = { bold: true };
  head.alignment = { wrapText: true, vertical: 'middle' };

  let n = 0;
  let rowNo = head.number;
  for (const position of paper) {
    n += 1;
    rowNo += 1;
    const row = sheet.getRow(rowNo);
    row.values = [
      n,
      '',
      ...(added ? [position.added] : []),
      position.name,
      position.code,
      position.unit,
      position.quantity,
      position.places === 'part' ? DOC.partOfPlace : (position.places ?? ''),
      position.netto,
      position.brutto,
      position.price ?? '',
      '',
    ];
    // Price is a person's — typed on the edited invoice, or left empty; the amount is live.
    row.getCell(at(11)).value = {
      formula: `${L(10)}${rowNo}*${L(6)}${rowNo}${position.extraAmount > 0 ? `+${position.extraAmount}` : ''}`,
    };

    // Column B: the stickers behind the row. Rich text only where something
    // is red — every run names its own face, because the «all Arial» pass
    // below sets the CELL's font and does not reach runs.
    const marks = position.marks;
    const cell = row.getCell(2);
    // A row of several stickers (or a merged position's several names) is
    // several text lines tall: every cell reads from the TOP, so the number,
    // the first sticker and the name stand on one line.
    row.eachCell((c) => {
      c.alignment = { ...(c.alignment ?? {}), vertical: 'top' };
    });
    cell.alignment = { wrapText: true, vertical: 'top' };
    row.getCell(at(3)).alignment = { wrapText: true, vertical: 'top' };
    if (added) row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
    if (marks.some((m) => m.red)) {
      cell.value = {
        richText: marks.flatMap((m, i) => [
          ...(i > 0 ? [{ text: ', ', font: { ...PLAIN_MARK } }] : []),
          { text: m.text, font: m.red ? { ...RED_MARK } : { ...PLAIN_MARK } },
        ]),
      };
    } else {
      cell.value = marks.map((m) => m.text).join(', ');
    }

    const estimate = position.estimate;
    if (estimate) {
      row.getCell(at(3)).note = estimate;
      row.getCell(at(3)).fill = ESTIMATE_FILL;
    }
    const pieces = position.piecesNote;
    if (pieces) row.getCell(at(6)).note = pieces;
    // «🧾 Tax refund»: a TR position never holds a plain row (the merge key),
    // so its ✔ is the whole position's; the green is on the ✔ and the
    // stickers — never the name, whose yellow is the estimate's (§J5).
    if (source.taxRefundOn && position.taxRefund) {
      row.getCell(taxRefundCol).value = TAX_REFUND_MARK;
      row.getCell(taxRefundCol).fill = TAX_REFUND_FILL;
      cell.fill = TAX_REFUND_FILL;
    }
    const refs = refCol === null ? [] : [...(position.ref ? [position.ref] : []), ...position.guestRefs];
    if (refCol !== null && refs.length > 0) {
      const lines = (texts: string[]) => texts.join('\n');
      row.getCell(refCol).value = lines(refs.map(refText));
      row.getCell(refCol + 1).value = lines(refs.map((ref) => ref.declaredAt?.split('-').reverse().join('.') ?? '—'));
      const base = row.getCell(refCol + 2);
      const per = (ref: InvoiceRef) => UNIT_WORD[ref.unit ?? ''] ?? 'ед.';
      if (refs.length > 1) base.value = lines(refs.map((ref) => (ref.priceUsd === null ? '—' : `${ref.priceUsd} $/${per(ref)}`)));
      else if (refs[0]!.priceUsd !== null) {
        base.value = refs[0]!.priceUsd;
        base.numFmt = `0.00## "$/${per(refs[0]!)}"`;
      }
      for (const c of [refCol, refCol + 1, refCol + 2]) row.getCell(c).alignment = { wrapText: true, vertical: 'top' };
    }
  }
  const total = sheet.getRow(rowNo + 1);
  total.font = { bold: true };
  // No row at all — every prixod aboard is on its client's own invoice: a SUM
  // over the empty range would turn round and take in its own cell.
  const sumOf = (col: string) => (n > 0 ? { formula: `SUM(${col}${head.number + 1}:${col}${rowNo})` } : 0);
  total.getCell(at(7)).value = sumOf(L(7));
  total.getCell(at(8)).value = sumOf(L(8));
  total.getCell(at(9)).value = sumOf(L(9));
  total.getCell(at(11)).value = sumOf(L(11));

  sheet.eachRow((row) => {
    row.eachCell((cell) => {
      cell.font = { ...(cell.font ?? {}), name: 'Arial' };
    });
  });
  if (refCol !== null) for (const col of [2, ...(added && !addedShown ? [3] : []), refCol, refCol + 1, refCol + 2]) sheet.getColumn(col).hidden = true;
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Packing list DRAFT (W6): per lot/crate rows with boxes/kg/m³ + totals. */
export async function buildPackingXlsx(batchId: string): Promise<Buffer | null> {
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, batchId) });
  if (!batch) return null;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Packing list');
  await header(sheet, batchId, 'PACKING LIST (draft)');

  // «🧾 Tax refund» (0153, his 6b): APPENDED at the end (§J5), so every
  // column a reader knows by position stays where it was; absent on a server
  // one migration behind (§J1).
  const taxRefundOn = await taxRefundReady();
  const rows = await batchLines(batchId, taxRefundOn);
  const refund = await paperRefund(
    rows.map(({ lot, receiptId, clientCode, marking, taxRefund, clientInvoice }) => ({
      receiptId,
      code: `${clientCode ?? marking ?? '?'}-${lot.letter ?? ''}`,
      taxRefund,
      clientInvoice,
      boxes: 1,
      kg: Number(lot.totalWeightKg) / lot.boxCount,
      m3: Number(lot.totalVolumeM3) / lot.boxCount,
    })),
  );
  for (const text of refund.summary) sheet.addRow([text]).font = { bold: true };
  // His 8.5: «Кол-во, шт» right BEFORE the carton count, blank when unknown.
  const head = sheet.addRow([
    '№', DOC.code, DOC.product, DOC.packaging, DOC.pieces, DOC.boxes, DOC.weightKg, DOC.m3,
    ...(taxRefundOn ? [DOC.taxRefundCustoms] : []),
  ]);
  head.font = { bold: true };
  sheet.columns = [
    { width: 5 }, { width: 14 }, { width: 40 }, { width: 16 }, { width: 10 }, { width: 10 }, { width: 12 }, { width: 10 },
    ...(taxRefundOn ? [{ width: REFUND_WIDTH }] : []),
  ];
  const PACKING_TR_COL = 9;
  // The TR row's green: its group and its code — never the product (§J5).
  const markTaxRefund = (row: ExcelJS.Row, { receiptId, marks }: Group) => {
    if (!taxRefundOn || !marks.taxRefund) return;
    row.getCell(PACKING_TR_COL).value = refund.cell(receiptId);
    row.eachCell((cell) => {
      cell.alignment = { wrapText: true, vertical: 'top' };
    });
    row.height =
      15 *
      Math.max(
        refund.cellLines(receiptId),
        wrappedLines(String(row.getCell(3).value ?? ''), 40),
        wrappedLines(String(row.getCell(4).value ?? ''), 16),
      );
    row.getCell(PACKING_TR_COL).fill = TAX_REFUND_FILL;
    row.getCell(2).fill = TAX_REFUND_FILL;
  };

  type Group = {
    lotId: string;
    receiptId: string;
    code: string;
    product: string;
    pack: string;
    boxCount: number;
    kg: number;
    m3: number;
    marks: GoodsMarks;
  };
  const byKey = new Map<string, Group>();
  const lotsById = new Map<string, typeof receiptLots.$inferSelect>();
  for (const { lot, receiptId, clientCode, marking, crateCode, taxRefund, clientInvoice } of rows) {
    lotsById.set(lot.id, lot);
    const key = `${lot.id}:${crateCode ?? ''}`;
    const agg = byKey.get(key) ?? {
      lotId: lot.id,
      receiptId,
      code: `${clientCode ?? marking ?? '?'}-${lot.letter ?? ''}`,
      product: goodsPairText(lot.productNameZh, lot.productNameRu),
      pack: crateCode ?? 'короб',
      boxCount: 0,
      kg: 0,
      m3: 0,
      marks: { taxRefund, clientInvoice },
    };
    agg.boxCount += 1;
    agg.kg += Number(lot.totalWeightKg) / lot.boxCount;
    agg.m3 += Number(lot.totalVolumeM3) / lot.boxCount;
    byKey.set(key, agg);
  }
  // Lot tarkibi: a composed lot collapses ALL its (lot, crate) groups into
  // one block of line rows — per-crate line rows would print a second, finer
  // estimate (deviation D5).
  const papers = await paperContext(batchId, [...lotsById.keys()]);
  const groupsOfLot = new Map<string, Group[]>();
  for (const agg of byKey.values()) groupsOfLot.set(agg.lotId, [...(groupsOfLot.get(agg.lotId) ?? []), agg]);
  const printedLots = new Set<string>();
  let n = 0;
  let totalKg = 0;
  let totalM3 = 0;
  let totalBoxes = 0;
  for (const agg of byKey.values()) {
    // The footer keeps accumulating the RAW per-group figures as it always
    // has, so a composed row's rounding can never move it.
    totalKg += agg.kg;
    totalM3 += agg.m3;
    totalBoxes += agg.boxCount;
    const comp = papers.compositions.get(agg.lotId);
    if (comp) {
      if (printedLots.has(agg.lotId)) continue;
      printedLots.add(agg.lotId);
      const groups = groupsOfLot.get(agg.lotId) ?? [agg];
      const lot = lotsById.get(agg.lotId)!;
      const cartons = groups.reduce((s, g) => s + g.boxCount, 0);
      const rawKg = groups.reduce((s, g) => s + g.kg, 0);
      const rawM3 = groups.reduce((s, g) => s + g.m3, 0);
      const view = paperLines(comp, lotTotalsOf(lot), {
        segments: papers.segments(agg.lotId),
        cartons,
        kg: Math.round(rawKg * 10) / 10,
        m3: Math.round(rawM3 * 1000) / 1000,
      });
      const mode = compositionMode(comp.lines) === 'separate' ? 'separate' : 'mixed';
      const pack = groups.map((g) => `${g.pack} ×${g.boxCount}`).join('; ');
      view.lines.forEach((line, i) => {
        n += 1;
        const row = sheet.addRow([
          n, agg.code, withGoodsMarks(packingProductCell(line), agg.marks), pack, packingPiecesCell(line),
          packingBoxesCell(line, mode, i === 0, cartons), line.kg, line.m3 ?? '',
        ]);
        if (view.estimate) {
          row.getCell(3).note = estimateNote(view, cartons, lot.boxCount);
          row.getCell(3).fill = ESTIMATE_FILL;
        }
        markTaxRefund(row, agg);
      });
      continue;
    }
    n += 1;
    markTaxRefund(
      sheet.addRow([
        n, agg.code, withGoodsMarks(agg.product, agg.marks), agg.pack, '', agg.boxCount,
        Math.round(agg.kg * 10) / 10, Math.round(agg.m3 * 1000) / 1000,
      ]),
      agg,
    );
  }
  const total = sheet.addRow([
    // No pieces total: pieces of different goods do not add.
    '', DOC.total, '', '', '', totalBoxes, Math.round(totalKg * 10) / 10, Math.round(totalM3 * 1000) / 1000,
  ]);
  total.font = { bold: true };
  refund.addSheet(workbook);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
