import { parseTypedMoney } from '../calc/money-input';
import { normalizeTnved } from '../calc/units';
import type { InvoiceRef } from './invoice-ref';
import {
  fnv1a,
  fold,
  invoiceModel,
  labelRuns,
  NO_MERGE,
  positionEstimateNote,
  redLabelsOf,
  type InvoiceMergeAnswer,
  type InvoicePosition,
  type InvoiceSourceRow,
} from './invoice-rows';

/**
 * The truck's invoice as a person corrected it (docs/FURA-INVOYSI.md) — pure.
 *
 * A saved draft is the WHOLE list of rows; no draft means the paper is
 * computed as it always was. Each row remembers the cargo it was written for
 * (`members`, with the figures the system showed then), and that is the whole
 * safety of it: the paper may say something the warehouse does not, but it may
 * never quietly forget cargo or declare cargo that is not aboard.
 *   · cargo that joined the truck after the save is appended as a new row, on
 *     the screen AND on the paper;
 *   · a row all of whose cargo left the truck stays on the screen, flagged,
 *     and is not printed;
 *   · a row whose cargo is weighed or counted differently now is flagged — the
 *     typed figures are never overwritten.
 */
export interface DraftMember {
  key: string;
  label: string;
  unit: 'шт' | 'кг';
  kgTenths: number;
  pieces: number | null;
  places: number | 'part' | null;
}

export interface DraftFigures {
  name: string;
  code: string;
  unit: string;
  quantity: number;
  places: number | 'part' | null;
  netto: number;
  brutto: number;
  /** The real price per unit a person typed; null = not known. */
  price: number | null;
  ref: InvoiceRef | null;
}

export interface SavedLine extends DraftFigures {
  id: string;
  marks: { text: string; red: boolean }[];
  members: DraftMember[];
  estimate: string | null;
  taxRefund: boolean;
  /** The id of the row it travels inside (0177), or null. */
  into: string | null;
}

export interface DraftLine extends DraftFigures {
  key: string;
  /** Stored already; false on a computed row nobody has saved. */
  saved: boolean;
  members: DraftMember[];
  /** The same cargo as the truck reads it now — null when none of it is aboard. */
  system: InvoicePosition | null;
  systemMembers: DraftMember[];
  /** None of the row's cargo is on the truck: shown, never printed. */
  gone: boolean;
  /** The cargo behind the row reads differently from what it was written for. */
  changed: boolean;
  marks: { text: string; red: boolean }[];
  estimate: string | null;
  taxRefund: boolean;
  /** The key of the row it travels inside (`invoice-fold.ts`), or null. */
  into: string | null;
  /** The customs scopes of its cargo: rows of two scopes are never one. */
  scope: string;
  /** The cargo's cubic metres as the truck reads them now; null = not known. */
  m3: number | null;
}

/** The units a customs invoice row may state; a row keeps whatever it already says. */
export const INVOICE_UNITS = ['шт', 'кг', 'пара', 'м2', 'м3', 'м', 'л', 'компл'] as const;

/** Stable per cargo: the lot and the good's own name in it; repeats are numbered. */
export function memberKeys(source: readonly InvoiceSourceRow[]): string[] {
  const seen = new Map<string, number>();
  return source.map((row) => {
    const base = `${row.lot.lotId}|${row.name}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

const sameMember = (a: DraftMember, b: DraftMember) =>
  a.kgTenths === b.kgTenths && a.pieces === b.pieces && a.places === b.places && a.unit === b.unit;

export function draftLines(
  source: readonly InvoiceSourceRow[],
  saved: readonly SavedLine[] | null,
  answer: InvoiceMergeAnswer = NO_MERGE,
): DraftLine[] {
  const keys = memberKeys(source);
  const at = new Map(keys.map((key, i) => [key, i]));
  const memberOf = (i: number): DraftMember => ({
    key: keys[i]!,
    label: source[i]!.lot.label,
    unit: source[i]!.unit,
    kgTenths: source[i]!.kgTenths,
    pieces: source[i]!.pieces,
    places: source[i]!.places,
  });

  const scopeOf = (live: readonly number[]) => [...new Set(live.map((i) => source[i]!.scope))].sort().join('\u0000');

  const m3Of = (live: readonly number[]) => {
    const known = live.flatMap((i) => (source[i]!.m3 == null ? [] : [source[i]!.m3!]));
    return known.length ? Math.round(known.reduce((a, b) => a + b, 0) * 1000) / 1000 : null;
  };

  const lines: DraftLine[] = [];
  const claimed = new Set<number>();
  for (const line of saved ?? []) {
    const live = line.members.map((m) => at.get(m.key)).filter((i): i is number => i !== undefined && !claimed.has(i));
    live.forEach((i) => claimed.add(i));
    const system = live.length > 0 ? fold(source, live, line.name) : null;
    const systemMembers = live.map(memberOf);
    const { id, ...rest } = line;
    lines.push({
      ...rest,
      key: id,
      saved: true,
      system,
      systemMembers,
      gone: system === null,
      changed:
        system !== null &&
        (live.length !== line.members.length ||
          systemMembers.some((m) => !sameMember(m, line.members.find((old) => old.key === m.key)!))),
      estimate: system ? positionEstimateNote(system) : line.estimate,
      taxRefund: live.length > 0 ? live.some((i) => source[i]!.taxRefund) : line.taxRefund,
      scope: scopeOf(live),
      m3: m3Of(live),
    });
  }

  // The cargo no saved row holds: the whole invoice when there is no draft,
  // and what joined the truck since when there is one.
  const rest = source.map((_, i) => i).filter((i) => !claimed.has(i));
  const model = invoiceModel(rest.map((i) => source[i]!), answer);
  for (const position of model.positions) {
    const live = position.members.map((m) => rest[m]!);
    const members = live.map(memberOf);
    const kg = position.kgTenths / 10;
    lines.push({
      key: `s:${fnv1a(members.map((m) => m.key).join('\u0000'))}`,
      saved: false,
      name: position.name,
      code: position.code,
      unit: position.unit,
      quantity: position.quantity,
      places: position.places,
      netto: kg,
      brutto: kg,
      price: null,
      ref: null,
      members,
      system: { ...position, members: live },
      systemMembers: members,
      gone: false,
      changed: false,
      marks: [],
      estimate: positionEstimateNote(position),
      taxRefund: position.taxRefund,
      into: null,
      scope: scopeOf(live),
      m3: m3Of(live),
    });
  }

  // Stickers are read off the truck as it stands; only a row that left it
  // keeps the ones it was saved with.
  const red = redLabelsOf(source, lines.flatMap((line) => (line.system ? [line.system] : [])));
  return lines.map((line) => (line.system ? { ...line, marks: labelRuns(line.system, red) } : line));
}

/** What the truck says about a row's cargo, in one word a save is compared by. */
export const cargoSig = (line: Pick<DraftLine, 'systemMembers'>): string =>
  fnv1a(JSON.stringify(line.systemMembers.map((m) => [m.key, m.unit, m.kgTenths, m.pieces, m.places])));

export interface LineEdit {
  key: string;
  /** `cargoSig` of the cargo as the screen drew it: figures nobody saw are never vouched for. */
  sig: string;
  name: string;
  code: string;
  unit: string;
  quantity: string;
  /** Digits, '' = not stated, 'part' = inside another row's places. */
  places: string;
  netto: string;
  brutto: string;
  price: string;
  /** 'keep', null = taken off, or a base row's id. */
  ref: string | null;
  /** The person has seen the truck's new figures: remember them as this row's. */
  stamp: boolean;
  /** Take the row away — allowed only when none of its cargo is aboard. */
  drop: boolean;
  /** The key of the row it travels inside, or null. */
  into: string | null;
}

export type EditRefusal =
  | 'changed'
  | 'no_name'
  | 'bad_code'
  | 'bad_number'
  | 'net_over_gross'
  | 'not_gone'
  | 'ref_missing'
  | 'bad_host';

export type EditResult =
  | { ok: true; lines: { line: DraftLine; next: DraftFigures; members: DraftMember[]; into: string | null }[] }
  | { ok: false; error: EditRefusal; key?: string };

function figure(raw: string, scale: number, max: number): number | null {
  const value = parseTypedMoney(raw);
  if (value === null || value < 0 || value >= max) return null;
  return Number(value.toFixed(scale));
}

/**
 * The browser's rows over the server's own. The browser names figures only:
 * the cargo behind a row, its stickers and a reference's words are the
 * server's, and a list of keys that is not today's is refused whole, so
 * nobody saves over cargo they have not seen.
 */
export function applyEdits(
  lines: readonly DraftLine[],
  edits: readonly LineEdit[],
  refs: ReadonlyMap<string, InvoiceRef>,
): EditResult {
  const byKey = new Map(edits.map((edit) => [edit.key, edit]));
  if (byKey.size !== edits.length || edits.length !== lines.length) return { ok: false, error: 'changed' };
  if (lines.some((line) => byKey.get(line.key)?.sig !== cargoSig(line))) return { ok: false, error: 'changed' };

  const out: Extract<EditResult, { ok: true }>['lines'] = [];
  for (const line of lines) {
    const edit = byKey.get(line.key)!;
    const refuse = (error: EditRefusal): EditResult => ({ ok: false, error, key: line.key });
    if (edit.drop) {
      if (!line.gone) return refuse('not_gone');
      continue;
    }
    const name = edit.name.replace(/\s+/g, ' ').trim();
    if (!name || name.length > 500) return refuse('no_name');
    let code = '';
    if (edit.code.trim() !== '') {
      const read = normalizeTnved(edit.code);
      if (!read || 'problem' in read) return refuse('bad_code');
      code = read.code;
    }
    if (edit.unit !== line.unit && !(INVOICE_UNITS as readonly string[]).includes(edit.unit)) return refuse('bad_number');
    const quantity = figure(edit.quantity, 3, 1e9);
    const netto = figure(edit.netto, 3, 1e8);
    const brutto = figure(edit.brutto, 3, 1e8);
    const price = edit.price.trim() === '' ? null : figure(edit.price, 4, 1e9);
    if (quantity === null || netto === null || brutto === null) return refuse('bad_number');
    if (edit.price.trim() !== '' && price === null) return refuse('bad_number');
    const typedPlaces = edit.places.trim();
    if (typedPlaces !== '' && typedPlaces !== 'part' && !/^\d{1,6}$/.test(typedPlaces)) return refuse('bad_number');
    if (netto > brutto) return refuse('net_over_gross');
    let ref = line.ref;
    if (edit.ref === null) ref = null;
    else if (edit.ref !== 'keep') {
      const found = refs.get(edit.ref);
      if (!found) return refuse('ref_missing');
      ref = found;
    }
    // A host that is no longer on the invoice leaves its guest standing by itself.
    const host = edit.into === null ? undefined : byKey.get(edit.into);
    const into = host && !host.drop ? host.key : null;
    // One step only: a host that travels inside a third row would be counted nowhere.
    if (into !== null && (into === line.key || host!.into !== null)) return refuse('bad_host');
    out.push({
      line,
      into,
      next: {
        name,
        code,
        unit: edit.unit,
        quantity,
        places: typedPlaces === '' ? null : typedPlaces === 'part' ? 'part' : Number(typedPlaces),
        netto,
        brutto,
        price,
        ref,
      },
      members: line.saved && !(edit.stamp && line.system) ? line.members : line.systemMembers,
    });
  }
  return { ok: true, lines: out };
}
