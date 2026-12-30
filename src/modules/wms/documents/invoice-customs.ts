import {
  customsFor,
  requestCustomsFor,
  type BazaBasis,
  type CustomsBreakdown,
  type DutyMode,
  type DutyUnit,
  type MeasureUnit,
  type PricedItem,
} from '../calc/pricing';
import type { InvoiceRef } from './invoice-ref';

/**
 * What the edited invoice would pay at customs, roughly (docs/FURA-INVOYSI.md;
 * the owner, 2026-12-29). Pure, and NOT a second calculator: the VED's own
 * engine prices every row, the rates are the VED's own book. Here only the
 * invoice's row is put into the engine's words.
 *
 * The declared value is the chosen REFERENCE's value per unit (his words), not
 * the invoice's price: it is what the customs post compares the goods with.
 *
 * Each row is priced as a block of its own, so the rows and the fee add up to
 * the total printed under them.
 */
export interface InvoiceLaw {
  dutyPct: number;
  vatPct: number;
  dutyMode: DutyMode;
  dutySpecific: number | null;
  dutyUnit: DutyUnit | null;
  /** An exemption speaks about the code: the estimate does not apply it, a person decides. */
  lgota: boolean;
  /** The code may carry an excise; the estimate holds none. */
  excise: boolean;
}

export interface CustomsRow {
  key: string;
  code: string;
  unit: string;
  quantity: number;
  netto: number;
  ref: Pick<InvoiceRef, 'unit' | 'priceUsd'> | null;
}

export type RowGap = 'no_code' | 'code_short' | 'no_rate' | 'no_ref' | 'no_quantity' | 'unit';
export type RowCustoms =
  | { ok: true; figures: CustomsBreakdown }
  /** `need`: the unit the reference or the code's rate is counted in, when the row cannot answer in it. */
  | { ok: false; gap: RowGap; need?: string };

/** The base's unit words → the engine's basis. */
const BASIS: Record<string, BazaBasis> = { dona: 'unit', kg: 'kg', juft: 'juft', m2: 'm2', m3: 'm3', litr: 'litr' };
const PAIR: Record<string, MeasureUnit> = { пара: 'juft', м2: 'm2', л: 'litr' };
/** The base's and the law's unit words, as the invoice writes them. */
export const UNIT_WORD: Record<string, string> = { unit: 'шт', dona: 'шт', '1000_dona': 'шт', juft: 'пара', litr: 'л', m2: 'м2', m3: 'м3', kg: 'кг', sm3: 'см3' };

function itemOf(row: CustomsRow, basis: BazaBasis): PricedItem {
  const pair = PAIR[row.unit] ?? null;
  return {
    seq: 1,
    label: row.key,
    quantity: row.unit === 'шт' ? row.quantity : null,
    weightKg: row.netto > 0 ? row.netto : null,
    volumeM3: row.unit === 'м3' ? row.quantity : null,
    bazaUsd: row.ref?.priceUsd ?? null,
    bazaBasis: basis,
    measureUnit: pair,
    measureQty: pair ? row.quantity : null,
  };
}

export function rowCustoms(row: CustomsRow, law: InvoiceLaw | null | undefined, hasCertificate: boolean): RowCustoms {
  if (row.code === '') return { ok: false, gap: 'no_code' };
  // A shorter code can stand over several rates: which one is not ours to guess.
  if (!/^\d{10}$/.test(row.code)) return { ok: false, gap: 'code_short' };
  if (!law) return { ok: false, gap: 'no_rate' };
  const basis = BASIS[row.ref?.unit ?? ''];
  if (!basis || !((row.ref?.priceUsd ?? 0) > 0)) return { ok: false, gap: 'no_ref' };
  if (!(row.quantity > 0) || !(row.netto > 0)) return { ok: false, gap: 'no_quantity' };
  const figures = customsFor(
    {
      seq: 1,
      label: row.key,
      tnvedCode: row.code,
      dutyPct: law.dutyPct,
      vatPct: law.vatPct,
      feeUsd: null,
      dutyMode: law.dutyMode,
      dutySpecific: law.dutySpecific,
      dutyUnit: law.dutyUnit,
      excisePct: null,
      exciseSpecific: null,
      exciseUnit: null,
      hasCertificate,
      dutyFree: false,
      vatFree: false,
    },
    [itemOf(row, basis)],
  );
  if (figures.ok) return { ok: true, figures };
  if (figures.reason === 'measure_missing') return { ok: false, gap: 'unit', need: UNIT_WORD[figures.unit ?? ''] ?? '?' };
  return { ok: false, gap: figures.reason === 'rates_missing' ? 'no_rate' : 'no_quantity' };
}

export interface InvoiceCustoms {
  rows: Map<string, RowCustoms>;
  /** The rows an estimate is missing for, in their order. */
  gaps: string[];
  /** Σ of the rows that could be priced, without the declaration's fee. */
  readyUsd: number;
  /** The declaration's fee; null while a row is missing or the day's rate is. */
  feeUsd: number | null;
  /** Every row and the fee; null unless all of it stands — never a partial sum. */
  totalUsd: number | null;
}

export function invoiceCustoms(
  rows: readonly CustomsRow[],
  laws: Readonly<Record<string, InvoiceLaw | null>>,
  opts: { hasCertificate: boolean; bhmUzs: number | null; fxUzsPerUsd: number | null },
): InvoiceCustoms {
  const out = new Map(rows.map((row) => [row.key, rowCustoms(row, laws[row.code], opts.hasCertificate)]));
  const priced = [...out.values()].flatMap((r) => (r.ok ? [r.figures] : []));
  const gaps = rows.filter((row) => !out.get(row.key)!.ok).map((row) => row.key);
  const whole = requestCustomsFor({
    customs: priced,
    ungroupedCount: gaps.length,
    bhmUzs: opts.bhmUzs,
    fxUzsPerUsd: opts.fxUzsPerUsd,
    feeOverrideUsd: null,
  });
  return {
    rows: out,
    gaps,
    readyUsd: Number(priced.reduce((sum, r) => sum + r.customsUsd, 0).toFixed(2)),
    feeUsd: whole.fee?.ok ? whole.fee.feeUsd : null,
    totalUsd: whole.customsUsd,
  };
}
