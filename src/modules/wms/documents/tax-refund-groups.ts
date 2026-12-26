import { sql } from 'drizzle-orm';
import type ExcelJS from 'exceljs';
import { db } from '../../platform/db/client';
import { isTrackStage, trackGroupName, type TrackFace } from '../receipts/tax-refund-track-rules';
import { clientInvoiceRefsReady } from '../receipts/client-invoice-ready';
import { invoiceHomeSql } from '../receipts/client-invoice-sql';
import { taxRefundTracksReady } from '../receipts/taxrefund-ready';
import { TAX_REFUND_FILL, wrappedLines } from './composition-cells';
import { DOC } from './labels';

/**
 * Which WeChat group each tax-refund prixod belongs to, on the papers the
 * refund agent opens (the owner, 2026-12-26: «ptichka o'rniga gurux nomi va
 * prixod kodlari, kub kilolari, karobka sonlari … nechtasi o'zi invoice beradi
 * va nechtasi tax refund qiladi»): the agent's Excel and both packing lists.
 * The customs invoice keeps its ✔ — a factory's chat group is not the
 * border's business.
 *
 * One home for three things computed from ONE list of the paper's own rows:
 * the cell beside each row, the two counts above the table, and the sheet that
 * lists the prixods group by group. Every quantity is what THIS paper carries,
 * never the prixod's whole when only part of it rides here.
 */

/** The «Tax refund» column's width where it holds the group — wide enough for a factory's name, wrapped beyond. */
export const REFUND_WIDTH = 34;

/** One printed portion of a prixod: a lot, or a lot's part, as the paper counts it. */
export interface PaperPortion {
  receiptId: string;
  /** The sticker, «GS777-AA». */
  code: string;
  taxRefund: boolean;
  clientInvoice: boolean;
  boxes: number;
  kg: number;
  m3: number;
}

export interface RefundFacts {
  number: string;
  owner: string;
  /** Every live carton of the prixod, wherever it is. */
  allBoxes: number;
  factoryName: string | null;
  agentName: string | null;
  face: TrackFace;
  /** The prixod whose client invoice it is on (0172): itself, or the one it is tied to. */
  invoice: { id: string; number: string };
}

interface Prixod {
  receiptId: string;
  facts: RefundFacts;
  codes: string[];
  taxRefund: boolean;
  clientInvoice: boolean;
  boxes: number;
  kg: number;
  m3: number;
}

type Sum = Pick<Prixod, 'boxes' | 'kg' | 'm3'>;

const round = (value: number, places: number) => Number(value.toFixed(places));

function measures(sum: Sum, allBoxes?: number): string {
  const boxes = allBoxes !== undefined && allBoxes > sum.boxes ? `${sum.boxes} из ${allBoxes}` : `${sum.boxes}`;
  return `${boxes} 箱 · ${round(sum.kg, 1)} кг · ${round(sum.m3, 3)} м³`;
}

function groupLabel(facts: RefundFacts): string {
  return facts.factoryName ? trackGroupName(facts.factoryName) : DOC.noRefundGroup;
}

const total = (rows: readonly Sum[]): Sum =>
  rows.reduce<Sum>((sum, row) => ({ boxes: sum.boxes + row.boxes, kg: sum.kg + row.kg, m3: sum.m3 + row.m3 }), {
    boxes: 0,
    kg: 0,
    m3: 0,
  });

export interface PaperRefund {
  /** The row's cell: the group, the prixod, what of it is here. Blank for a prixod with no refund. */
  cell(receiptId: string): string;
  /** How tall a row must be for its cell. */
  cellLines(receiptId: string): number;
  /** The two counts above the table; empty when the paper holds neither kind. */
  summary: string[];
  /** The second sheet: prixods by group, then the ones on their client's own invoice. */
  addSheet(workbook: ExcelJS.Workbook): void;
}

/** Pure: everything the papers say, from the portions and what is known of each prixod. */
export function paperRefundOf(
  portions: readonly PaperPortion[],
  facts: ReadonlyMap<string, RefundFacts>,
): PaperRefund {
  const byId = new Map<string, Prixod>();
  for (const part of portions) {
    if (!part.taxRefund && !part.clientInvoice) continue;
    const known = facts.get(part.receiptId);
    if (!known) continue;
    const row = byId.get(part.receiptId) ?? {
      receiptId: part.receiptId,
      facts: known,
      codes: [],
      taxRefund: part.taxRefund,
      clientInvoice: part.clientInvoice,
      boxes: 0,
      kg: 0,
      m3: 0,
    };
    if (!row.codes.includes(part.code)) row.codes.push(part.code);
    row.boxes += part.boxes;
    row.kg += part.kg;
    row.m3 += part.m3;
    byId.set(part.receiptId, row);
  }
  // What the plan ended without is named beside its rows and counted nowhere.
  const prixods = [...byId.values()].filter((row) => row.boxes > 0);
  const refund = prixods.filter((row) => row.taxRefund);
  const own = prixods.filter((row) => row.clientInvoice);

  const cell = (receiptId: string): string => {
    const row = byId.get(receiptId);
    if (!row?.taxRefund) return '';
    return [
      groupLabel(row.facts),
      `${row.facts.owner} · ${row.facts.number}`,
      ...(row.boxes > 0 ? [measures(row, row.facts.allBoxes)] : []),
      ...(row.facts.face === 'failed' ? [DOC.refundFailed] : []),
    ].join('\n');
  };
  const count = (label: string, rows: readonly Prixod[]) =>
    `${label}: ${rows.length} ${DOC.prixods}${rows.length ? ` · ${measures(total(rows))}` : ''}`;
  // One client's invoice may cover ten prixods: the paper counts both.
  const invoices = new Map<string, Prixod[]>();
  for (const row of [...own].sort((a, b) => a.facts.number.localeCompare(b.facts.number))) {
    invoices.set(row.facts.invoice.id, [...(invoices.get(row.facts.invoice.id) ?? []), row]);
  }
  const ownCount = own.length
    ? `${DOC.clientInvoiceWord}: ${invoices.size} ${DOC.clientInvoices} · ${own.length} ${DOC.prixods} · ${measures(total(own))}`
    : count(DOC.clientInvoiceWord, own);

  return {
    cell,
    cellLines: (receiptId) => {
      const text = cell(receiptId);
      return text ? wrappedLines(text, REFUND_WIDTH) : 1;
    },
    summary: prixods.length ? [count(DOC.taxRefundWord, refund), ownCount] : [],
    addSheet(workbook) {
      if (prixods.length === 0) return;
      const sheet = workbook.addWorksheet(DOC.sheetRefund);
      sheet.columns = [{ width: 20 }, { width: 40 }, { width: 12 }, { width: 12 }, { width: 12 }];
      const line = (values: ExcelJS.CellValue[], look: { bold?: boolean; fill?: ExcelJS.Fill } = {}) => {
        const row = sheet.addRow(values);
        row.alignment = { vertical: 'top', wrapText: values.length > 1 };
        if (look.bold) row.font = { bold: true };
        if (look.fill) for (let i = 1; i <= 5; i += 1) row.getCell(i).fill = look.fill;
        return row;
      };
      const table = (rows: readonly Prixod[]) => {
        for (const row of [...rows].sort((a, b) => a.facts.number.localeCompare(b.facts.number))) {
          const codes = row.codes.join(', ');
          line([row.facts.number, codes, row.boxes, round(row.kg, 1), round(row.m3, 3)]).height =
            15 * wrappedLines(codes, 40);
        }
      };
      const head = () => line([DOC.prixod, DOC.code, DOC.boxes, DOC.kg, DOC.m3], { bold: true });

      if (refund.length) {
        line([count(DOC.taxRefundWord, refund)], { bold: true, fill: TAX_REFUND_FILL });
        head();
        const groups = new Map<string, Prixod[]>();
        for (const row of refund) {
          // Two agents may share a factory's group: the heading names whose prixods stand under it.
          const key = [groupLabel(row.facts), row.facts.agentName].filter(Boolean).join(' · ');
          groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        // The prixods nobody opened a group for come last.
        const ordered = [...groups].sort(
          ([a, x], [b, y]) =>
            Number(!x[0]!.facts.factoryName) - Number(!y[0]!.facts.factoryName) || a.localeCompare(b),
        );
        for (const [label, rows] of ordered) {
          line([count(label, rows)], { bold: true, fill: HEADING_FILL });
          table(rows);
        }
      }
      if (own.length) {
        if (refund.length) sheet.addRow([]);
        line([ownCount], { bold: true, fill: HEADING_FILL });
        head();
        for (const rows of invoices.values()) {
          line([count(`${DOC.clientInvoiceAt} ${rows[0]!.facts.invoice.number}`, rows)], { bold: true, fill: HEADING_FILL });
          table(rows);
        }
      }
    },
  };
}

const HEADING_FILL = {
  type: 'pattern' as const,
  pattern: 'solid' as const,
  fgColor: { argb: 'FFEFEFEF' },
};

/** What is known of each marked prixod. On a server without 0169 nobody has a group, and the paper says so. */
async function refundFacts(receiptIds: readonly string[]): Promise<Map<string, RefundFacts>> {
  if (receiptIds.length === 0) return new Map();
  const [tracks, refs] = [await taxRefundTracksReady(), await clientInvoiceRefsReady()];
  const rows = (await db.execute(sql`
    SELECT r.id::text AS id, r.number, coalesce(c.client_code, r.unclaimed_marking, r.number) AS owner,
           (SELECT count(*)::int FROM receipt_lots l JOIN boxes b ON b.lot_id = l.id
             WHERE l.receipt_id = r.id AND b.status <> 'void') AS all_boxes,
           home.id::text AS invoice_id, home.number AS invoice_number,
           ${tracks ? sql`tr.stage, f.name AS factory, a.name AS agent` : sql`NULL AS stage, NULL AS factory, NULL AS agent`}
      FROM receipts r
      JOIN receipts home ON home.id = ${invoiceHomeSql(sql`r.id`, refs)}
      LEFT JOIN clients c ON c.id = r.client_id
      ${
        tracks
          ? sql`LEFT JOIN tax_refund_tracks tr ON tr.receipt_id = r.id
                LEFT JOIN factories f ON f.id = tr.factory_id
                LEFT JOIN tax_refund_agents a ON a.id = tr.agent_id`
          : sql``
      }
     WHERE r.id IN (${sql.join(receiptIds.map((id) => sql`${id}::uuid`), sql`, `)})
  `)) as unknown as {
    id: string;
    number: string;
    owner: string;
    all_boxes: number;
    invoice_id: string;
    invoice_number: string;
    stage: string | null;
    factory: string | null;
    agent: string | null;
  }[];
  return new Map(
    rows.map((row) => [
      row.id,
      {
        number: row.number,
        owner: row.owner,
        allBoxes: Number(row.all_boxes),
        factoryName: row.factory,
        agentName: row.agent,
        face: isTrackStage(row.stage) ? row.stage : 'none',
        invoice: { id: row.invoice_id, number: row.invoice_number },
      },
    ]),
  );
}

export async function paperRefund(portions: readonly PaperPortion[]): Promise<PaperRefund> {
  const marked = portions.filter((part) => part.taxRefund || part.clientInvoice);
  return paperRefundOf(portions, await refundFacts([...new Set(marked.map((part) => part.receiptId))]));
}

/** The counts as rows of their own right above the column names; returns how many were written. */
export function insertRefundSummary(sheet: ExcelJS.Worksheet, at: number, refund: PaperRefund): number {
  refund.summary.forEach((text, i) => {
    sheet.insertRow(at + i, [text]);
    sheet.getRow(at + i).font = { bold: true };
  });
  return refund.summary.length;
}
