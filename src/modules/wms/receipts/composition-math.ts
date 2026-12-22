/**
 * Lot tarkibi — the pure arithmetic (docs/LOT-TARKIBI.md §2). The owner's
 * case: a lot of 100 cartons received as «klaviatura» turns out, on the
 * client's papers, to be 50 keyboards + 50 mice. The lot, its cartons and its
 * stickers never change (nobody knows which carton is which — his 2c); the
 * VED states a COMPOSITION, and every money-free number the customs papers
 * print about it comes from here.
 *
 * Zero imports from `db`, `next` or `react`: the receipt card's editor runs
 * the same parse and the same live remainder in the browser, and the server
 * re-runs both on save.
 *
 * Integers everywhere a figure is summed: a measure is held as integer UNITS
 * at its column's scale (kg ×1000, m³ ×10000), and every split is a largest
 * remainder over BigInt weights — `0.1 + 0.2` is not `0.3` in floating point,
 * and at the columns' limits a product of two figures passes 2^53.
 */

export const KG_SCALE = 3;
export const M3_SCALE = 4;

/** int4's ceiling — pieces and cartons are `integer` columns. */
const INT4_MAX = 2_147_483_647;

/** Digit grouping a person types: spaces, NBSP, the narrow NBSP, apostrophes. */
const GROUPING = /[\s  '’ʼ]/g;

const pow10 = (n: number): bigint => 10n ** BigInt(n);

/**
 * A typed MEASURE → integer units at `scale`, by string arithmetic (never
 * `x * 1000` in floating point). Spaces, NBSP and apostrophes group digits;
 * a single «,» or «.» is the DECIMAL mark — «2,125» m³ is 2.1250, «450,500»
 * kg is 450.500 (ru is the default locale and m³ is written to three or four
 * decimals; `parseTypedMoney`'s «,ddd = thousands» rule turned «2,125» into
 * 2125 m³). Both marks present → the LAST is the decimal and the other must
 * group threes («1,200.5», «1.200,5»). null for anything else, for more
 * decimals than the column holds, for ≤ 0. Deliberately NOT
 * `crm/field-map.ts parseMeasure` (lenient: «5-10» → 5 is right for a form
 * answer and wrong for a declared figure) nor `parseTypedMoney` (money).
 */
export function toUnits(raw: string, scale: number): number | null {
  const units = unitsOf(raw, scale);
  return units !== null && units > 0 ? units : null;
}

/** `toUnits` without the «> 0» — for a STORED total, which may be zero. */
function unitsOf(raw: string, scale: number): number | null {
  const s = String(raw ?? '').replace(GROUPING, '');
  if (s === '') return null;
  const commas = (s.match(/,/g) ?? []).length;
  const dots = (s.match(/\./g) ?? []).length;
  let normal: string;
  if (commas > 0 && dots > 0) {
    const decimal = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
    const group = decimal === ',' ? '.' : ',';
    if ((decimal === ',' ? commas : dots) !== 1) return null;
    const at = s.lastIndexOf(decimal);
    const whole = s.slice(0, at);
    const frac = s.slice(at + 1);
    const groups = whole.split(group);
    if (!/^\d{1,3}$/.test(groups[0] ?? '')) return null;
    if (groups.slice(1).some((g) => !/^\d{3}$/.test(g))) return null;
    normal = `${groups.join('')}.${frac}`;
  } else if (commas + dots > 1) {
    return null;
  } else {
    normal = s.replace(',', '.');
  }
  const m = /^(\d+)(?:\.(\d+))?$/.exec(normal);
  if (!m) return null;
  const whole = m[1]!;
  const frac = m[2] ?? '';
  if (frac.length > scale) return null;
  const units = BigInt(whole) * pow10(scale) + BigInt(frac.padEnd(scale, '0') || '0');
  if (units > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(units);
}

/** A stored numeric string («1000.000») → units; a missing value reads 0. */
export function storedUnits(raw: string | number | null | undefined, scale: number): number {
  if (raw === null || raw === undefined) return 0;
  return unitsOf(String(raw), scale) ?? 0;
}

/** Units → the column's own spelling: 600000 at scale 3 → '600.000'. */
export function fromUnits(units: number, scale: number): string {
  const neg = units < 0;
  const abs = BigInt(Math.abs(Math.trunc(units)));
  const p = pow10(scale);
  const whole = abs / p;
  const frac = (abs % p).toString().padStart(scale, '0');
  return `${neg ? '-' : ''}${whole}${scale > 0 ? `.${frac}` : ''}`;
}

/** A positive whole number («1 000» → 1000), else null — pieces and cartons. */
export function toCount(raw: string): number | null {
  const s = String(raw ?? '').replace(GROUPING, '');
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= INT4_MAX ? n : null;
}

/**
 * Hamilton / largest remainder in INTEGERS over BigInt weights:
 * floor(total·wᵢ/W), the rest one unit at a time to the largest fractional
 * parts, a tie to the LOWER index. BigInt because at the columns' limits
 * total·w passes 2^53 and because the «alohida» kg weights are rationals
 * brought to a common denominator. Σ out = total exactly.
 */
export function largestRemainder(total: number, weights: readonly bigint[]): number[] {
  const k = weights.length;
  if (k === 0) return [];
  let W = 0n;
  for (const w of weights) W += w;
  const T = BigInt(Math.trunc(total));
  if (W <= 0n) {
    // No weight anywhere (never reached by the papers: a printed line always
    // weighs something) — an even split rather than a division by zero.
    return largestRemainder(total, weights.map(() => 1n));
  }
  const floors: bigint[] = [];
  const rems: bigint[] = [];
  let given = 0n;
  for (const w of weights) {
    const q = (T * w) / W;
    floors.push(q);
    rems.push(T * w - q * W);
    given += q;
  }
  const order = weights
    .map((_, i) => i)
    .sort((a, b) => (rems[b]! > rems[a]! ? 1 : rems[b]! < rems[a]! ? -1 : a - b));
  let left = T - given;
  for (let j = 0; left > 0n; j = (j + 1) % k) {
    floors[order[j]!]! += 1n;
    left -= 1n;
  }
  return floors.map((f) => Number(f));
}

/**
 * The first `x` seats of the Sainte-Laguë (Webster) sequence over the
 * integer weights `w`: one seat at a time to the largest wᵢ/(2sᵢ+1), compared
 * by cross-multiplication in BigInt, a tie to the lower index. HOUSE-MONOTONE
 * (every sᵢ is non-decreasing in x — largest remainder is not: the Alabama
 * paradox), and at x = Σw it returns w exactly (an under-seated line always
 * outranks an over-seated one: wᵢ/(2wᵢ−1) > ½ > wⱼ/(2wⱼ+1)).
 */
export function seatsPrefix(x: number, w: readonly number[]): number[] {
  const seats = w.map(() => 0);
  if (w.length === 0) return seats;
  const weights = w.map((v) => BigInt(Math.max(0, Math.trunc(v))));
  for (let k = 0; k < x; k += 1) {
    let best = 0;
    for (let i = 1; i < weights.length; i += 1) {
      // weights[i]/(2s_i+1) > weights[best]/(2s_best+1) ?
      const lhs = weights[i]! * BigInt(2 * seats[best]! + 1);
      const rhs = weights[best]! * BigInt(2 * seats[i]! + 1);
      if (lhs > rhs) best = i;
    }
    seats[best]! += 1;
  }
  return seats;
}

/** round-half-up of num/den in BigInt (num ≥ 0, den > 0). */
export function roundHalfUp(num: bigint, den: bigint): number {
  if (den <= 0n) return 0;
  return Number((2n * num + den) / (2n * den));
}

export type CompositionMode = 'separate' | 'mixed' | 'invalid';

/**
 * The mode is DERIVED from the lines — one fact, one home, no column:
 * every line carries cartons → «alohida karobkalar», none does → «aralash».
 * A half state cannot be saved (the service refuses `cartons_partial`); a
 * reader meeting it prints it as mixed, flagged estimate, and never crashes a
 * customs paper.
 */
export function compositionMode(lines: readonly { cartons: number | null }[]): CompositionMode {
  const withCartons = lines.filter((l) => l.cartons !== null).length;
  if (withCartons === 0) return 'mixed';
  return withCartons === lines.length ? 'separate' : 'invalid';
}

export interface DraftLine {
  name: string;
  pieces: string;
  cartons: string;
  kg: string;
  m3: string;
  tnved: string;
}
export interface ParsedLine {
  seq: number;
  name: string;
  pieces: number | null;
  cartons: number | null;
  kgUnits: number;
  m3Units: number;
  tnvedCode: string | null;
}
/** The lot's own figures, as stored. */
export interface LotTotals {
  boxCount: number;
  kg: string;
  m3: string;
}
/** A saved line as the readers get it — also the frozen copy's element. */
export interface StoredLine {
  seq: number;
  name: string;
  pieces: number | null;
  cartons: number | null;
  kg: string;
  m3: string;
  tnvedCode: string | null;
  /** The good's Chinese name (0155, `tarkib-zh.ts`); absent while no machine has given one. */
  nameZh?: string;
  /** The AI has checked it — a translator's bare word is not carried over a save. */
  nameZhChecked?: boolean;
}
export type FrozenLine = StoredLine;

export type MeasureField = 'pieces' | 'cartons' | 'kg' | 'm3';
export type DraftRefusal =
  | { code: 'lines_count' }
  | { code: 'bad_line' | 'bad_tnved' | 'duplicate_name'; seq: number }
  | { code: 'bad_number'; seq: number; field: MeasureField }
  | { code: 'cartons_partial' }
  | { code: 'cartons_sum'; sum: number; lot: number }
  | { code: 'kg_sum'; sum: string; lot: string }
  | { code: 'm3_sum'; sum: string; lot: string };

/**
 * The WRITER's floor: one line is a tarkib (his 2026-10-27 «tarkib 1
 * qatorlik bolsa ham ruxsat berish», reversing his own 1a of 2026-10-01,
 * #1263 — a lot of ONE good still needs its pieces and its name on the
 * client's paper, and two differently named lines of one good were the
 * workaround the old floor taught).
 */
export const MIN_LINES = 1;
export const MAX_LINES = 20;
/**
 * The READERS' torn-header guard, kept apart from the writer's floor on
 * purpose: a header whose lines are gone (a clear torn between two
 * statements) reads `compositionMode([])` as «mixed» and the invoice prints
 * NO row — the lot vanishes from a customs paper. A composition with fewer
 * stored lines than this is read as none. It must never follow MIN_LINES
 * down to 0, which is why it is its own constant.
 */
export const MIN_STORED_LINES = 1;

/**
 * The duplicate key of a line name: `tnved/service.ts productKey`, restated
 * (that module reaches the database and this one runs in the browser) — a
 * unit test holds the two equal.
 */
export function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Does this line name the lot's OWN good — Chinese or Russian, by `nameKey`
 * (the TNVED memory's `productKey`, character for character)? Asked by the
 * papers (the lot's Chinese name is printed only beside the line that IS the
 * lot's good), by the one-line code guard and by the 🤖's question — always
 * against the lot's STORED names, which a tarkib never rewrites
 * (`receipts/lot-name.ts`). The ✅ no longer asks it: since 2026-11-10 any
 * standing tarkib vouches (docs/TARKIB-TUZATISH.md §3.5).
 */
export function lineIsLotGood(lineName: string, lot: { zh: string; ru: string | null }): boolean {
  const key = nameKey(lineName);
  return key !== '' && (key === nameKey(lot.zh) || key === nameKey(lot.ru ?? ''));
}

/**
 * The Russian name a lot is SHOWN under while a tarkib stands (the owner's
 * items 3-4, 2026-11-10; docs/TARKIB-TUZATISH.md §3): one line → its name;
 * several → the FIRST line's name and how many more there are («Клавиатура
 * +2» for three goods — the house's own «first +N», `deals/cargo-label.ts`).
 * `null` below `MIN_STORED_LINES` — no tarkib, so the lot's own name shows.
 *
 * The first line is the lowest `seq` (the writer numbers kept rows 1..n).
 * ONE plain space before the «+»: the PDF font has no NBSP glyph (#788).
 * A DISPLAY rule and nothing else — the stored `product_name_ru` stays the
 * warehouse's own word, which the customs papers, the TNVED memory and the
 * sticker go on reading. The SQL twin is `lotRuShownSql` (lot-name.ts),
 * pinned against this by `lot-name.integration.test.ts`.
 *
 * `lotZh` (REQUIRED — an optional one would be forgotten at the one caller
 * that matters): a ONE-line tarkib named exactly as the lot's CHINESE name
 * gives no label. «Bitta tovar» pre-fills the line with the Russian name
 * ELSE the Chinese one, and most lots are typed in Chinese only — so the
 * commonest one-line tarkib would otherwise make every list print
 * «键盘 (键盘)». With no label the lot's own Russian name shows, as before.
 */
export function tarkibLabel(lines: readonly { seq: number; name: string }[], lotZh: string): string | null {
  if (lines.length < MIN_STORED_LINES) return null;
  const first = lines.reduce((a, b) => (b.seq < a.seq ? b : a));
  if (lines.length === 1) return nameKey(first.name) === nameKey(lotZh) ? null : first.name;
  return `${first.name} +${lines.length - 1}`;
}

/** A TNVED code as typed («8471 60 7000») → its digits, or the refusal. */
function tnvedOf(raw: string): { ok: true; code: string | null } | { ok: false } {
  const s = String(raw ?? '').replace(/[\s  .-]/g, '');
  if (s === '') return { ok: true, code: null };
  return /^\d{4,10}$/.test(s) ? { ok: true, code: s } : { ok: false };
}

const isBlank = (l: DraftLine): boolean =>
  [l.name, l.pieces, l.cartons, l.kg, l.m3, l.tnved].every((v) => String(v ?? '').trim() === '');

/**
 * Shape + numbers, in the order the person reads the lines: the first bad
 * row is named by its seq (its place on the screen) and, for a number, its
 * FIELD. Names trimmed and measured in CODE POINTS (`[...name].length`, what
 * the CHECK's char_length counts — «📦» is 2 UTF-16 units and 1 character);
 * a row with every field empty is a blank row the UI left and is dropped.
 */
export function parseDraft(
  lines: readonly DraftLine[],
): { ok: true; lines: ParsedLine[] } | { ok: false; refusal: DraftRefusal } {
  const kept = lines.map((l, i) => ({ l, screen: i + 1 })).filter(({ l }) => !isBlank(l));
  if (kept.length < MIN_LINES || kept.length > MAX_LINES) {
    return { ok: false, refusal: { code: 'lines_count' } };
  }
  const seen = new Set<string>();
  const out: ParsedLine[] = [];
  for (const [i, { l, screen }] of kept.entries()) {
    const name = String(l.name ?? '').trim();
    const len = [...name].length;
    if (len < 2 || len > 200) return { ok: false, refusal: { code: 'bad_line', seq: screen } };
    let pieces: number | null = null;
    if (String(l.pieces ?? '').trim() !== '') {
      pieces = toCount(l.pieces);
      if (pieces === null) return { ok: false, refusal: { code: 'bad_number', seq: screen, field: 'pieces' } };
    }
    let cartons: number | null = null;
    if (String(l.cartons ?? '').trim() !== '') {
      cartons = toCount(l.cartons);
      if (cartons === null) {
        return { ok: false, refusal: { code: 'bad_number', seq: screen, field: 'cartons' } };
      }
    }
    const kgUnits = toUnits(l.kg, KG_SCALE);
    if (kgUnits === null) return { ok: false, refusal: { code: 'bad_number', seq: screen, field: 'kg' } };
    const m3Units = toUnits(l.m3, M3_SCALE);
    if (m3Units === null) return { ok: false, refusal: { code: 'bad_number', seq: screen, field: 'm3' } };
    const tnved = tnvedOf(l.tnved);
    if (!tnved.ok) return { ok: false, refusal: { code: 'bad_tnved', seq: screen } };
    const key = nameKey(name);
    if (seen.has(key)) return { ok: false, refusal: { code: 'duplicate_name', seq: screen } };
    seen.add(key);
    out.push({ seq: i + 1, name, pieces, cartons, kgUnits, m3Units, tnvedCode: tnved.code });
  }
  return { ok: true, lines: out };
}

/** The sums against the lot (cartons only when mode = separate). */
export function checkSums(lines: readonly ParsedLine[], lot: LotTotals): DraftRefusal | null {
  const mode = compositionMode(lines);
  if (mode === 'invalid') return { code: 'cartons_partial' };
  if (mode === 'separate') {
    const sum = lines.reduce((s, l) => s + (l.cartons ?? 0), 0);
    if (sum !== lot.boxCount) return { code: 'cartons_sum', sum, lot: lot.boxCount };
  }
  const kg = lines.reduce((s, l) => s + l.kgUnits, 0);
  const lotKg = storedUnits(lot.kg, KG_SCALE);
  if (kg !== lotKg) return { code: 'kg_sum', sum: fromUnits(kg, KG_SCALE), lot: fromUnits(lotKg, KG_SCALE) };
  const m3 = lines.reduce((s, l) => s + l.m3Units, 0);
  const lotM3 = storedUnits(lot.m3, M3_SCALE);
  if (m3 !== lotM3) return { code: 'm3_sum', sum: fromUnits(m3, M3_SCALE), lot: fromUnits(lotM3, M3_SCALE) };
  return null;
}

/**
 * The live counter, PER MEASURE: what is left (positive) or over (negative)
 * for kg, m³ and cartons separately — `cartons` null while no row states any
 * (aralash). An unreadable cell counts as 0 and sets `incomplete`.
 */
export function remainderOf(
  lines: readonly DraftLine[],
  lot: LotTotals,
): { kgUnits: number; m3Units: number; cartons: number | null; incomplete: boolean } {
  let kg = 0;
  let m3 = 0;
  let cartons = 0;
  let anyCartons = false;
  let incomplete = false;
  for (const l of lines) {
    if (isBlank(l)) continue;
    const k = toUnits(l.kg, KG_SCALE);
    const v = toUnits(l.m3, M3_SCALE);
    if (k === null) incomplete = true;
    else kg += k;
    if (v === null) incomplete = true;
    else m3 += v;
    if (String(l.cartons ?? '').trim() !== '') {
      anyCartons = true;
      const c = toCount(l.cartons);
      if (c === null) incomplete = true;
      else cartons += c;
    }
    if (String(l.pieces ?? '').trim() !== '' && toCount(l.pieces) === null) incomplete = true;
  }
  return {
    kgUnits: storedUnits(lot.kg, KG_SCALE) - kg,
    m3Units: storedUnits(lot.m3, M3_SCALE) - m3,
    cartons: anyCartons ? lot.boxCount - cartons : null,
    incomplete,
  };
}

/**
 * «Karobka soniga qarab taqsimlash»: kg and m³ by largest remainder over the
 * typed cartons — only when every row has cartons and Σ = box_count. A
 * PERSON presses it; nothing divides on save (#768).
 */
export function prefillByCartons(lines: readonly DraftLine[], lot: LotTotals): { kg: string; m3: string }[] | null {
  if (lines.length === 0) return null;
  const cartons = lines.map((l) => toCount(l.cartons));
  if (cartons.some((c) => c === null)) return null;
  const sum = cartons.reduce<number>((s, c) => s + (c ?? 0), 0);
  if (sum !== lot.boxCount) return null;
  const w = cartons.map((c) => BigInt(c ?? 0));
  const kg = largestRemainder(storedUnits(lot.kg, KG_SCALE), w);
  const m3 = largestRemainder(storedUnits(lot.m3, M3_SCALE), w);
  return lines.map((_, i) => ({ kg: fromUnits(kg[i]!, KG_SCALE), m3: fromUnits(m3[i]!, M3_SCALE) }));
}

/**
 * «Sklad o'lchoviga moslashtirish»: the typed kg (or, separately, m³) scaled
 * onto the lot's stored totals by largest remainder over the typed values —
 * the client's paper says 450 + 450 kg, the warehouse scale said 1000.000.
 * Null when a row is unreadable or the sum already matches. A PERSON presses
 * it; save re-checks.
 */
export function scaleToLot(lines: readonly DraftLine[], lot: LotTotals, field: 'kg' | 'm3'): string[] | null {
  if (lines.length === 0) return null;
  const scale = field === 'kg' ? KG_SCALE : M3_SCALE;
  const values = lines.map((l) => toUnits(l[field], scale));
  if (values.some((v) => v === null)) return null;
  const sum = values.reduce<number>((s, v) => s + (v ?? 0), 0);
  const target = storedUnits(field === 'kg' ? lot.kg : lot.m3, scale);
  if (sum === target || target <= 0) return null;
  const out = largestRemainder(
    target,
    values.map((v) => BigInt(v ?? 0)),
  );
  // A line scaled to nothing could not be saved (> 0 CHECK) — no offer then.
  if (out.some((u) => u <= 0)) return null;
  return out.map((u) => fromUnits(u, scale));
}

/**
 * «=» beside ONE field of one row: the lot total minus the OTHER rows of that
 * field, when positive. Per field, so balancing kg never overwrites an m³
 * copied from the document.
 */
export function fillRest(
  lines: readonly DraftLine[],
  index: number,
  field: 'kg' | 'm3',
  lot: LotTotals,
): string | null {
  const scale = field === 'kg' ? KG_SCALE : M3_SCALE;
  let others = 0;
  for (const [i, l] of lines.entries()) {
    if (i === index || isBlank(l)) continue;
    const v = toUnits(l[field], scale);
    if (v === null) return null;
    others += v;
  }
  const rest = storedUnits(field === 'kg' ? lot.kg : lot.m3, scale) - others;
  return rest > 0 ? fromUnits(rest, scale) : null;
}

/**
 * The lot moved after the save: box_count ≠ seen, or Σ lines ≠ the lot's
 * current kg or m³ (compared in units). The one stale test — nothing hooks
 * into editLot or the count doors; every reader compares.
 */
export function isStale(
  comp: { seenBoxCount: number; lines: readonly { kg: string; m3: string }[] },
  lot: LotTotals,
): boolean {
  if (comp.seenBoxCount !== lot.boxCount) return true;
  const kg = comp.lines.reduce((s, l) => s + storedUnits(l.kg, KG_SCALE), 0);
  if (kg !== storedUnits(lot.kg, KG_SCALE)) return true;
  const m3 = comp.lines.reduce((s, l) => s + storedUnits(l.m3, M3_SCALE), 0);
  return m3 !== storedUnits(lot.m3, M3_SCALE);
}

/**
 * A run of the lot's carton POSITIONS, [start, end) — position 0 is the
 * lot's first carton in the order of its crossing trucks (§2). Positions are
 * not cartons: nobody knows which carton is which (2c); a position says only
 * «the k-th carton of the lot to cross», which is what the cumulative rule
 * allocates.
 */
export type Segment = readonly [number, number];

export interface LotTruck {
  batchId: string;
  departedAt: string | null;
  createdAt: string;
  crosses: boolean;
  n: number;
  /**
   * The positions this truck HELD when its papers were sent (the tick's
   * frozen copy, 7a); null when it is not ticked, or when it was ticked
   * before positions were stored (the pre-0122 backfill).
   */
  frozenSegments?: readonly Segment[] | null;
}

const instant = (s: string | null): number => (s === null ? Number.NaN : Date.parse(s));

/** Departed first by departure, then not departed by creation, then id. */
function truckOrder(a: LotTruck, b: LotTruck): number {
  const ad = a.departedAt !== null;
  const bd = b.departedAt !== null;
  if (ad !== bd) return ad ? -1 : 1;
  const ta = ad ? instant(a.departedAt) : instant(a.createdAt);
  const tb = bd ? instant(b.departedAt) : instant(b.createdAt);
  if (ta !== tb && !Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
  return a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0;
}

/** Whole, non-negative, non-empty runs, sorted and merged. */
function cleanSegments(segs: readonly Segment[]): Segment[] {
  const runs = segs
    .map(([s, e]) => [Math.max(0, Math.trunc(s)), Math.max(0, Math.trunc(e))] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [s, e] of runs) {
    const last = out.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** The planned-but-truckless agent file's key — a batch id is a uuid, never this. */
const PLAN = 'plan';

/**
 * Every crossing truck's positions in the lot (§2) — the cumulative offset,
 * generalised so a truck whose papers WENT keeps its place. A ticked truck
 * holds the positions frozen at its tick; every other crossing truck takes
 * the next FREE positions in the order (departed first by departure, then
 * not departed by creation). With nothing ticked this is exactly the old
 * prefix — truck k starts where truck k−1 ended — and with a tick in the
 * middle nobody else can take a sent truck's positions: the departure of a
 * truck created after it, or a cancelled or re-counted truck before it,
 * moves the OTHER trucks, never the sent one (the review of the freeze). A
 * truck's positions may then come in two runs. `plan` is the agent file of a
 * plan with no truck yet, ordered after every truck.
 */
export function lotSegments(trucks: readonly LotTruck[], plan?: { n: number }): Map<string, Segment[]> {
  const out = new Map<string, Segment[]>();
  const crossing = trucks.filter((t) => t.crosses);
  // A copy with no positions holds no place — it takes its turn like any truck.
  const pinned = (t: LotTruck) => cleanSegments(t.frozenSegments ?? []).length > 0;
  const held: Segment[] = [];
  for (const t of crossing) {
    if (!pinned(t)) continue;
    const segs = cleanSegments(t.frozenSegments!);
    out.set(t.batchId, segs);
    held.push(...segs);
  }
  const taken = cleanSegments(held);
  let cursor = 0;
  let h = 0;
  const take = (count: number): Segment[] => {
    const got: [number, number][] = [];
    let left = Math.max(0, Math.trunc(count));
    while (left > 0) {
      while (h < taken.length && taken[h]![1] <= cursor) h += 1;
      if (h < taken.length && taken[h]![0] <= cursor) {
        cursor = taken[h]![1];
        continue;
      }
      const limit = h < taken.length ? taken[h]![0] : Number.POSITIVE_INFINITY;
      const step = Math.min(left, limit - cursor);
      const last = got.at(-1);
      if (last && last[1] === cursor) last[1] += step;
      else got.push([cursor, cursor + step]);
      cursor += step;
      left -= step;
    }
    return got;
  };
  for (const t of crossing.filter((x) => !pinned(x)).sort(truckOrder)) out.set(t.batchId, take(t.n));
  if (plan) out.set(PLAN, take(plan.n));
  return out;
}

/**
 * Where THIS truck's cartons of a lot sit — what a paper passes as
 * `segments`. `trucks` = `lotTrucksFor` rows of ONE lot. A truck that does
 * not cross the border, or that the list does not name, starts at 0 (its
 * papers do not go to customs): an empty list, which `paperLines` reads as
 * «from position 0».
 */
export function truckSegments(trucks: readonly LotTruck[], batchId: string): Segment[] {
  const self = trucks.find((t) => t.batchId === batchId);
  if (!self || !self.crosses) return [];
  return lotSegments(trucks).get(batchId) ?? [];
}

/**
 * A plan with no truck yet (the agent file): after every truck the lot
 * already rode across the border, or from 0 when the plan does not cross.
 */
export function planSegments(trucks: readonly LotTruck[], n: number, crosses: boolean): Segment[] {
  if (!crosses) return [];
  return lotSegments(trucks, { n }).get(PLAN) ?? [];
}

/**
 * THIS document's positions: the truck's runs trimmed — or, past their end,
 * extended — to the document's own carton count `n` (a document's
 * population is the truck's or smaller: the photo packing list leaves out
 * cartons still only planned). Positions past the lot's end mean a carton
 * counted on two crossing trucks (a return, a re-send): the old clamp, the
 * lot's last `n` positions, flagged.
 */
export function fitSegments(
  segs: readonly Segment[],
  n: number,
  B: number,
  start = 0,
): { segs: Segment[]; clamped: boolean } {
  const out: [number, number][] = [];
  let left = Math.max(0, Math.trunc(n));
  const runs = cleanSegments(segs);
  for (const [s, e] of runs) {
    if (left <= 0) break;
    const step = Math.min(e - s, left);
    out.push([s, s + step]);
    left -= step;
  }
  if (left > 0) {
    const last = out.at(-1);
    if (last) last[1] += left;
    else {
      const from = runs[0]?.[0] ?? Math.max(0, Math.trunc(start));
      out.push([from, from + left]);
    }
  }
  if ((out.at(-1)?.[1] ?? 0) > B) {
    const from = Math.max(0, B - Math.max(0, Math.trunc(n)));
    return { segs: [[from, from + Math.max(0, Math.trunc(n))]], clamped: true };
  }
  return { segs: out, clamped: false };
}

/** What ONE document prints for a composed lot. */
export interface PaperPortion {
  /**
   * Where this document's cartons sit in the lot's order — `truckSegments`
   * (or the frozen positions of a sent truck). Absent: one run starting at
   * `before` (0 when that is absent too).
   */
  segments?: readonly Segment[];
  /** The start of a single run — the unit tests' shorthand for `segments`. */
  before?: number;
  /** The lot's cartons in THIS document's population (n). */
  cartons: number;
  /**
   * The single figure today's builder prints for this lot — the builder's
   * OWN rounded value (invoice `Math.round(x·10)/10`, packing-photos
   * `Number(x.toFixed(1))`), passed on, never recomputed here.
   */
  kg: number;
  m3?: number;
  /**
   * Invoice only: `invoicePlaceParts` for this lot. `onPallets` = the lot's
   * cartons standing on ANY pallet of this truck, its own or another lot's
   * (absent: read as `pallets`).
   */
  places?: { loose: number; pallets: number; onPallets?: number };
}
export interface PaperLine {
  seq: number;
  name: string;
  tnvedCode: string | null;
  /** null when the line states none; 0 when it does and none fall on this truck. */
  pieces: number | null;
  /** null in aralash. */
  cartons: number | null;
  kg: number;
  /** null when the portion has no m3. */
  m3: number | null;
  /** null when the portion has no places. */
  places: number | 'part' | null;
  /** The good's Chinese name, when it has one. */
  nameZh?: string;
}
export type PaperReason = 'share' | 'stale' | 'invalid' | 'pallet' | 'clamped';
export interface PaperView {
  lines: PaperLine[];
  estimate: boolean;
  reasons: PaperReason[];
}

/**
 * The one rule (§2): what a document prints for a composed lot.
 *
 * Cartons and pieces are allocated CUMULATIVELY over the lot's crossing
 * trucks (a Sainte-Laguë prefix for cartons), so they sum to the typed
 * composition however the lot was split; kg and m³ split THIS document's
 * single figure by largest remainder, so the paper's column sums never move.
 */
export function paperLines(
  comp: { seenBoxCount: number; lines: readonly StoredLine[] },
  lot: LotTotals,
  portion: PaperPortion,
  opts: { kgDecimals?: number; m3Decimals?: number } = {},
): PaperView {
  const kgD = opts.kgDecimals ?? 1;
  const m3D = opts.m3Decimals ?? 3;
  const reasons = new Set<PaperReason>();
  const B = lot.boxCount;
  const S = comp.seenBoxCount;
  const n = Math.max(0, Math.trunc(portion.cartons));
  const at = fitSegments(portion.segments ?? [], n, B, portion.before ?? 0);
  if (at.clamped) reasons.add('clamped');
  const runs = at.segs;
  const lines = comp.lines;
  let mode = compositionMode(lines);
  if (mode === 'invalid') {
    reasons.add('invalid');
    mode = 'mixed';
  }
  // A truck carrying part of the lot prints a SHARE — but a one-line tarkib's
  // kg, m³ and cartons ARE the truck's own figures (the line is the whole
  // lot), so only its pieces are proportional: it is an estimate only when it
  // states pieces (his 8.7, 2026-10-21).
  if (n !== B && (lines.length > 1 || lines.some((l) => l.pieces !== null))) reasons.add('share');
  if (isStale(comp, lot)) reasons.add('stale');

  const kgUnits = lines.map((l) => BigInt(storedUnits(l.kg, KG_SCALE)));
  const m3Units = lines.map((l) => BigInt(storedUnits(l.m3, M3_SCALE)));
  const T = Math.round(portion.kg * 10 ** kgD);
  const M = portion.m3 !== undefined ? Math.round(portion.m3 * 10 ** m3D) : null;

  let printed: number[];
  let cOn: number[] = lines.map(() => 0);
  let kgW: bigint[];
  let m3W: bigint[];
  let piecesOn: (number | null)[];

  if (mode === 'separate') {
    // Each run [s, e) adds seats(e) − seats(s): over a lot's trucks the runs
    // tile the positions, so the cartons and pieces still sum to the typed.
    const typed = lines.map((l) => l.cartons ?? 0);
    const seats = runs.map(([s, e]) => ({ from: seatsPrefix(s, typed), to: seatsPrefix(e, typed) }));
    cOn = typed.map((_, i) => seats.reduce((sum, r) => sum + (r.to[i]! - r.from[i]!), 0));
    printed = cOn.map((c, i) => (c >= 1 ? i : -1)).filter((i) => i >= 0);
    // wᵢ = cᵢ·unitsᵢ/cartonsᵢ, exact over the common denominator Π cartonsⱼ.
    const denom = printed.reduce((d, i) => d * BigInt(typed[i]!), 1n);
    const weight = (units: bigint[], i: number): bigint =>
      BigInt(cOn[i]!) * units[i]! * (denom / BigInt(typed[i]!));
    kgW = printed.map((i) => weight(kgUnits, i));
    m3W = printed.map((i) => weight(m3Units, i));
    piecesOn = lines.map((l, i) => {
      if (l.pieces === null) return null;
      const P = (x: number) => roundHalfUp(BigInt(l.pieces!) * BigInt(x), BigInt(typed[i]!));
      return seats.reduce((sum, r) => sum + (P(r.to[i]!) - P(r.from[i]!)), 0);
    });
  } else {
    printed = lines.map((_, i) => i);
    kgW = printed.map((i) => kgUnits[i]!);
    m3W = printed.map((i) => m3Units[i]!);
    piecesOn = lines.map((l) => {
      if (l.pieces === null) return null;
      const P = (x: number) => roundHalfUp(BigInt(l.pieces!) * BigInt(x), BigInt(Math.max(1, S)));
      return runs.reduce((sum, [s, e]) => sum + (P(e) - P(s)), 0);
    });
  }

  const kgOut = largestRemainder(T, kgW);
  const m3Out = M !== null ? largestRemainder(M, m3W) : null;

  let places: (number | 'part' | null)[] = printed.map(() => null);
  if (portion.places) {
    const P = portion.places.loose + portion.places.pallets;
    if (mode === 'separate') {
      const split = largestRemainder(
        P,
        printed.map((i) => BigInt(cOn[i]!)),
      );
      places = split.map((p) => (p === 0 ? 'part' : p));
      // Which line's cartons stand on a pallet is unknown — the lot's own
      // pallet or ANOTHER lot's (Papers-4; the review's nit: keyed on the
      // OWNED pallets, a lot riding on its neighbour's pallet read as exact).
      if ((portion.places.onPallets ?? portion.places.pallets) > 0 && printed.length > 1) reasons.add('pallet');
    } else {
      places = printed.map((_, j) => (j === 0 ? P : 'part'));
    }
  }

  const out: PaperLine[] = printed.map((i, j) => {
    const l = lines[i]!;
    return {
      seq: l.seq,
      name: l.name,
      ...(l.nameZh ? { nameZh: l.nameZh } : {}),
      tnvedCode: l.tnvedCode,
      pieces: piecesOn[i] ?? null,
      cartons: mode === 'separate' ? cOn[i]! : null,
      kg: kgOut[j]! / 10 ** kgD,
      m3: m3Out ? m3Out[j]! / 10 ** m3D : null,
      places: places[j] ?? null,
    };
  });
  const order: PaperReason[] = ['share', 'stale', 'invalid', 'pallet', 'clamped'];
  const list = order.filter((r) => reasons.has(r));
  return { lines: out, estimate: list.length > 0, reasons: list };
}

/** The first `count` positions of `runs` after skipping `offset` of them. */
function sliceRuns(runs: readonly Segment[], offset: number, count: number): Segment[] {
  const out: Segment[] = [];
  let skip = Math.max(0, Math.trunc(offset));
  let left = Math.max(0, Math.trunc(count));
  for (const [s, e] of runs) {
    if (left <= 0) break;
    const length = e - s;
    if (skip >= length) {
      skip -= length;
      continue;
    }
    const from = s + skip;
    const step = Math.min(e - from, left);
    out.push([from, from + step]);
    left -= step;
    skip = 0;
  }
  return out;
}

/**
 * ONE document that prints a composed lot in several consecutive PARTS — the
 * agent file's blocks: what stands here, what is still on the road, what did
 * not come (docs/TARKIB-TUZATISH.md §4). Each part gets its own lines, and
 * together they are the document's: the document's positions are fitted
 * ONCE over Σ cartons and then cut consecutively, part after part, so a
 * line's cartons and pieces over the parts add up to exactly what the whole
 * document would print (the cumulative rule tiles), while each part's kg and
 * m³ add up to that part's own figure.
 *
 * Two traps this closes, both reproduced on `paperLines` before it was
 * written. (1) Calling `paperLines` per part with no positions restarts
 * every part at position 0: a 100-carton 50/50 lot planned 67 here + 30 on
 * the road + 3 not come printed [34,33] [15,15] [2,1] — 51/49, the very
 * defect the cumulative rule exists against — where the tiling prints
 * [34,33] [15,15] [1,2]. (2) Positions past the lot's end are a carton
 * counted on two trucks (`clamped`); cut into parts first, the cut runs fit
 * and the flag is lost — it is decided on the WHOLE fit and carried into
 * every part.
 *
 * A part of no cartons is `null` (nothing to print). `parts` in the order
 * the document prints them.
 */
export function paperLinesByPart(
  comp: { seenBoxCount: number; lines: readonly StoredLine[] },
  lot: LotTotals,
  whole: {
    segments?: readonly Segment[];
    before?: number;
    parts: readonly { cartons: number; kg: number; m3?: number }[];
  },
  opts: { kgDecimals?: number; m3Decimals?: number } = {},
): (PaperView | null)[] {
  const counts = whole.parts.map((part) => Math.max(0, Math.trunc(part.cartons)));
  const total = counts.reduce((sum, n) => sum + n, 0);
  const fit = fitSegments(whole.segments ?? [], total, lot.boxCount, whole.before ?? 0);
  let offset = 0;
  return whole.parts.map((part, i) => {
    const n = counts[i]!;
    if (n === 0) return null;
    const segments = sliceRuns(fit.segs, offset, n);
    offset += n;
    const view = paperLines(comp, lot, { segments, cartons: n, kg: part.kg, m3: part.m3 }, opts);
    if (!fit.clamped || view.reasons.includes('clamped')) return view;
    return { lines: view.lines, estimate: true, reasons: [...view.reasons, 'clamped'] };
  });
}
