import { bandsAsOf, isNumber, listDateOf, type FreightBand } from './pricing';
import { addDays, calendarDay } from '../../platform/time/tashkent';
import { KNOWN_TARIFF_ZONES, TARIFF_ZONE_FOLLOWS } from './tariff-seed';
import type { ColumnProblem, FreightBandCopy } from '../costing/freight-types';

/**
 * The freight tariff as LISTS — the pieces of docs/TARIF-ROYXAT.md that are not the in-force rule itself (that
 * is `bandsAsOf` in the pure engine, which every reader asks). Client-safe: it imports only modules with no imports
 * of their own, because the tariff editor (a client component) runs `listRefusal` and `columnProblem` live from
 * here — the same answer the save gives (#513).
 */

export type TariffHistoryRow = FreightBand & { effectiveDate: string };

/**
 * The RETIRED rule — the newest row per (zone, floor) on or before `date` — kept for one job: turning a history
 * written under it into lists (`historyAsLists`). Nothing prices with it.
 */
function perFloorAsOf(history: readonly TariffHistoryRow[], date: string): FreightBand[] {
  const best = new Map<string, TariffHistoryRow>();
  for (const r of history) {
    if (r.effectiveDate > date) continue;
    const key = `${r.zone}|${r.minDensity}`;
    const seen = best.get(key);
    if (seen === undefined || r.effectiveDate > seen.effectiveDate) best.set(key, r);
  }
  return [...best.values()].map((r) => ({
    zone: r.zone,
    minDensity: r.minDensity,
    maxDensity: r.maxDensity,
    priceUsd: r.priceUsd,
    perKg: r.perKg,
  }));
}

/**
 * A history written row by row, as lists: every (zone, date) that has a row becomes the whole column the old
 * rule had in force on that date. Migration 0154 does this once in SQL; a server one migration behind does it
 * on every read (D3), so the list rule over this answers exactly what the old rule answered over the raw rows —
 * and it is the oracle the migration's own statement is tested against.
 */
export function historyAsLists(history: readonly TariffHistoryRow[]): TariffHistoryRow[] {
  const dates = new Map<string, Set<string>>();
  for (const r of history) {
    const set = dates.get(r.zone) ?? new Set<string>();
    set.add(r.effectiveDate);
    dates.set(r.zone, set);
  }
  const out: TariffHistoryRow[] = [];
  for (const [zone, set] of dates) {
    const ofZone = history.filter((r) => r.zone === zone);
    for (const d of set) {
      for (const b of perFloorAsOf(ofZone, d)) out.push({ ...b, effectiveDate: d });
    }
  }
  return out.sort(byListOrder);
}

/** The order every list-shaped history is handed out in: newest date first, then zone, then floor. */
const byListOrder = (a: TariffHistoryRow, b: TariffHistoryRow): number =>
  (a.effectiveDate < b.effectiveDate ? 1 : a.effectiveDate > b.effectiveDate ? -1 : 0) ||
  a.zone.localeCompare(b.zone) ||
  a.minDensity - b.minDensity;

/**
 * The zones' OWN lists, each from its own rows (D3): already lists once 0154 has landed (`ready`), converted from the
 * row-by-row history otherwise. The page's views read this (`tariffLists`) — a follower's card shows what HE typed,
 * never another zone's rows under its name; every PRICING reader reads `asLists`, which adds the follow.
 */
export function ownLists(history: readonly TariffHistoryRow[], ready: boolean): TariffHistoryRow[] {
  return ready ? [...history] : historyAsLists(history);
}

/**
 * The rows as every pricing reader hands them to the rule — the zones' own lists (`ownLists`) with every follow
 * applied (`withFollowers`). The ONE place both choices are made for `tariffFor` and `tariffHistory` (judge T6/T7;
 * docs/TARIF-ROYXAT.md §9), so the VED's price, the seal, the bot's buttons, the AI-VED reply and the nazorat read
 * the same Horgos column on every day, and a server one migration behind prices exactly as before plus the follow.
 */
export function asLists(history: readonly TariffHistoryRow[], ready: boolean): TariffHistoryRow[] {
  return withFollowers(ownLists(history, ready));
}

/** The zone whose column `zone` reads, and from when — or null. `hasOwn` on a null-prototype map (review MH-3). */
export function followOf(zone: string): { zone: string; from: string } | null {
  return Object.hasOwn(TARIFF_ZONE_FOLLOWS, zone) ? TARIFF_ZONE_FOLLOWS[zone]! : null;
}

/** The zones that read `zone`'s column (on some day). */
export function followersOf(zone: string): string[] {
  return Object.keys(TARIFF_ZONE_FOLLOWS)
    .filter((k) => TARIFF_ZONE_FOLLOWS[k]!.zone === zone)
    .sort();
}

/**
 * What «→ Ko‘chirish» of a mistyped zone onto a FOLLOWER does (§9, review MH-1 / T-1) — one answer for the page's
 * sealed line, the move's confirm and the read-out: its lists dated before the follow keep their days, the ones dated
 * on or after it are never read, and its seals from the follow's day on (Tashkent days, `sealedDays`) have their
 * nazorat check re-read against the source.
 */
export function moveOntoFollower(
  listDates: readonly string[],
  sealedDays: readonly string[],
  from: string,
): { kept: string[]; unread: string[]; sealedFrom: number } {
  return {
    kept: listDates.filter((d) => d < from),
    unread: listDates.filter((d) => d >= from),
    sealedFrom: sealedDays.filter((d) => d >= from).length,
  };
}

/**
 * Is a seal's stored band a band of the column its zone reads, on its Tashkent seal day, AS THE TARIFF STANDS NOW
 * (`history` = `tariffHistory()`, the follow applied)? The read-out counts the ones that are not (review MH-2 / W3 /
 * T-2): a seal the old code made from Horgos's own prices — or one whose day's column was re-saved after it.
 */
export function sealOnColumn(
  seal: { day: string; min: number | null; rate: number | null; perKg: boolean | null },
  history: readonly TariffHistoryRow[],
  zone: string,
): boolean {
  if (seal.min === null || seal.rate === null) return false;
  return bandsAsOf(history, seal.day).some(
    (b) =>
      b.zone === zone &&
      Math.abs(b.minDensity - seal.min!) < 0.005 &&
      Math.abs(b.priceUsd - seal.rate!) < 0.00005 &&
      b.perKg === seal.perKg,
  );
}

/**
 * The follow, applied to a list-shaped history (his «1 a», docs/TARIF-ROYXAT.md §9). For a zone Z following F from a
 * date: Z keeps its OWN lists dated before `from` (the days before his answer keep what they priced — 2.5 b), and from
 * `from` on Z's lists are F's: F's list in force on `from`, re-dated to `from`, and every later list of F on its own
 * date — relabelled Z. Z's own rows dated `from` or later are dropped: never read, kept in the database, named on his
 * card. So on any day Z's column is either its own or F's, never a union (no `band_ambiguous` from the follow), a later
 * F list moves Z on its date, and a deleted future F list stops doing so.
 *
 * Re-dated to `from`, never to the date of F's list: an own Z list dated between that date and `from` would otherwise
 * outrank the follow. Exact on a history already cut at a day (`tariffFor` reads rows ≤ the day): before `from` the
 * relabelled list sits after the day; from `from` the F list in force on `from` is among the rows.
 */
function withFollowers(rows: readonly TariffHistoryRow[]): TariffHistoryRow[] {
  const out = rows.filter((r) => {
    const f = followOf(r.zone);
    return f === null || r.effectiveDate < f.from;
  });
  for (const zone of Object.keys(TARIFF_ZONE_FOLLOWS)) {
    const { zone: source, from } = TARIFF_ZONE_FOLLOWS[zone]!;
    const at = listDateOf(rows, source, from);
    for (const r of rows) {
      if (r.zone !== source) continue;
      if (at !== null && r.effectiveDate === at) out.push({ ...r, zone, effectiveDate: from });
      else if (r.effectiveDate > from) out.push({ ...r, zone });
    }
  }
  return out.sort(byListOrder);
}

/**
 * What a column lacks, decided once — the list save, the editor's live check, every frozen bill copy and the
 * page's ⚠ (#513). Densities are looked up by the WHOLE kg/m³, so a band covers ceil(min)..floor(max); the column
 * must run without a hole or an overlap and end open.
 */
export function columnProblem(bands: readonly FreightBandCopy[]): ColumnProblem | null {
  const sets = bands
    .map((b) => ({ from: Math.ceil(b.min), to: b.max === null ? null : Math.floor(b.max) }))
    .filter((s) => s.to === null || s.to >= s.from)
    .sort((a, b) => a.from - b.from || (a.to === null ? 1 : b.to === null ? -1 : a.to - b.to));
  if (sets.length === 0) return { kind: 'unpriced' };
  let reach = sets[0]!.to; // the last whole density covered so far (null = all)
  for (let i = 1; i < sets.length; i += 1) {
    const s = sets[i]!;
    if (reach === null || s.from <= reach) return { kind: 'overlap', at: s.from };
    if (s.from > reach + 1) return { kind: 'gap', from: reach + 1, to: s.from - 1 };
    reach = s.to;
  }
  if (reach !== null) return { kind: 'gap', from: reach + 1, to: null };
  return null;
}

/** One band as the editor posts it and the page draws it. */
export type TariffListBand = { min: number; max: number | null; price: number; perKg: boolean };

/** At most this many bands in one list — his table has twelve; a paste of a whole sheet is a mistake. */
export const MAX_TARIFF_BANDS = 40;
/** The column's ceilings — `price_usd numeric(10,4)`, `min_density`/`max_density numeric(10,2)`. */
export const MAX_TARIFF_PRICE = 1_000_000;
export const MAX_TARIFF_DENSITY = 100_000_000;
/** The furthest a list may be dated ahead — a year typo (2062 for 2026) is refused, not stored. */
export const TARIFF_MAX_YEARS_AHEAD = 2;

/** A zone the app knows how to name (2.6 a) — a list is saved only for one of these. */
export const isKnownTariffZone = (zone: string): boolean => (KNOWN_TARIFF_ZONES as readonly string[]).includes(zone);

/**
 * A band in the stored spelling — the column's own scale (density 2 places, price 4). Every comparison and every
 * check runs on THIS, never on what was typed, so «100.004» and «100» cannot pass a check as two different floors
 * and be stored as one (#777's lesson: test the value that is stored).
 */
export function storedBand(b: TariffListBand): TariffListBand {
  return {
    min: Number(b.min.toFixed(2)),
    max: b.max === null ? null : Number(b.max.toFixed(2)),
    price: Number(b.price.toFixed(4)),
    perKg: b.perKg,
  };
}

/** A list's content as one string — what «the same list» means to `tariff_same`. */
export function listContentKey(bands: readonly TariffListBand[]): string {
  return [...bands]
    .map(storedBand)
    .sort((a, b) => a.min - b.min)
    .map((b) => `${b.min.toFixed(2)}-${b.max === null ? '' : b.max.toFixed(2)}:${b.price.toFixed(4)}${b.perKg ? 'kg' : ''}`)
    .join('|');
}

/** The furthest date a list may carry, from `today`. */
export function latestListDate(today: string): string {
  return addDays(today, 365 * TARIFF_MAX_YEARS_AHEAD + 1);
}

/**
 * Every refusal a tariff list can meet — the pure check's, the writer's and the page's doors — in ONE list, so the
 * words fence (`calc-error-words.test.ts`) can demand a sentence for each in four languages: they are thrown from a
 * variable, which the fence's literal scan cannot see (judge OWN-9).
 */
export const TARIFF_LIST_REFUSALS = [
  'tariff_zone_unknown',
  'tariff_zone_follows',
  'tariff_date',
  'tariff_past',
  'tariff_far',
  'tariff_empty',
  'tariff_too_many',
  'bad_number',
  'tariff_price_big',
  'tariff_density_big',
  'price_positive',
  'band_range',
  'tariff_unpriced',
  'tariff_gap',
  'tariff_overlap',
  'tariff_unit_order',
  'tariff_changed',
  'tariff_base',
  'tariff_same',
  'tariff_zone_known',
  'tariff_zone_in_use',
  'tariff_zone_taken',
  'server_behind',
  'forbidden',
] as const;
export type TariffListRefusal = (typeof TARIFF_LIST_REFUSALS)[number];

/**
 * What a list's DATE alone is refused for (2.5 b: today or later, never past the ceiling) — the first half of
 * `listRefusal`, asked on its own by the editor so a bad date leads its check and never re-fills the rows from a
 * list «in force» on a day nobody may save (review SCREEN-2).
 */
export function listDateRefusal(raw: string, today: string): 'tariff_date' | 'tariff_past' | 'tariff_far' | null {
  const date = calendarDay(raw);
  if (date === null) return 'tariff_date';
  if (date < today) return 'tariff_past';
  if (date > latestListDate(today)) return 'tariff_far';
  return null;
}

/**
 * What a list is refused for, decided before anything is read or written — the action, the service and the
 * editor's own live check ask the same function. null = may be saved.
 */
export function listRefusal(
  input: { zone: string; date: string; bands: readonly TariffListBand[] },
  today: string,
): TariffListRefusal | null {
  if (!isKnownTariffZone(input.zone)) return 'tariff_zone_unknown';
  // A follower's column IS its source's (§9): nothing typed under its name is ever read from `from` on, so the
  // writer refuses it rather than store prices nobody will use — change the source instead.
  if (followOf(input.zone)) return 'tariff_zone_follows';
  const dateRefusal = listDateRefusal(input.date, today);
  if (dateRefusal) return dateRefusal;
  if (input.bands.length === 0) return 'tariff_empty';
  if (input.bands.length > MAX_TARIFF_BANDS) return 'tariff_too_many';
  for (const b of input.bands) {
    if (!isNumber(b.min) || !isNumber(b.price) || (b.max !== null && !isNumber(b.max))) return 'bad_number';
    if (typeof b.perKg !== 'boolean') return 'bad_number';
    const s = storedBand(b);
    // The column's own ceilings (numeric(10,4) / numeric(10,2)): beyond them postgres answers 22003 and the page
    // breaks (#472) — and a price that large is a price typed in so'm (judge MPC-6).
    if (s.price >= MAX_TARIFF_PRICE) return 'tariff_price_big';
    if (s.min >= MAX_TARIFF_DENSITY || (s.max !== null && s.max >= MAX_TARIFF_DENSITY)) return 'tariff_density_big';
    if (!(s.price > 0)) return 'price_positive';
    if (s.min < 0 || (s.max !== null && s.max < s.min)) return 'band_range';
  }
  const bands = input.bands.map(storedBand).sort((a, b) => a.min - b.min);
  const problem = columnProblem(bands);
  if (problem) return problem.kind === 'gap' ? 'tariff_gap' : problem.kind === 'overlap' ? 'tariff_overlap' : 'tariff_unpriced';
  // Going up the column the unit may switch from m³ to kg once and never back: a per-m³ band ABOVE a per-kg one
  // prices 32 t at $11 (20 m³ × $0.55) instead of $17,600 — the slip the old form made with «kg uchun» unticked,
  // re-made by a new row (judge MR-4).
  if (bands.some((b, i) => !b.perKg && bands.slice(0, i).some((below) => below.perKg))) return 'tariff_unit_order';
  return null;
}

/**
 * The advisory-lock key a zone's list writes hold until commit — `pg_advisory_xact_lock(hashtext(key))`. One home:
 * «✅ Tarif to'g'ri» waits on the same key (shared) before it reads the column it vouches for (judge MR-8).
 */
export function tariffListLockKey(zone: string): string {
  return `tariff-list:${zone}`;
}

/**
 * The key a READER of a zone's column waits on before it vouches for it — the key of the zone whose ROWS make that
 * column: a follower's column is written by its source's saves (§9, review W2). Writers keep `tariffListLockKey` on the
 * zone they write; «✅ Tarif to'g'ri» (and any later vouch, e.g. on Horgos in stage 4) asks this.
 */
export function tariffColumnLockKey(zone: string): string {
  return tariffListLockKey(followOf(zone)?.zone ?? zone);
}

/** A list date as the office writes it — `dd.mm.yyyy`. */
export function listDateLabel(day: string): string {
  return day.split('-').reverse().join('.');
}

/** A band's price as the tables print it: «$160 / m³», «$0.55 / kg». */
export function bandPriceLabel(b: TariffListBand): string {
  return `$${b.price} / ${b.perKg ? 'kg' : 'm³'}`;
}

/** Two bands the same in their STORED spelling. */
export const sameStoredBand = (a: TariffListBand, b: TariffListBand): boolean => listContentKey([a]) === listContentKey([b]);

/**
 * Lists dated AFTER `date` still holding a band this save REPLACES (a band of `base` the new list does not carry
 * unchanged), with how many: a save never reaches past the next list, so the typo fixed today comes back on that
 * list's date (judge MR-2 / MPC-1). The editor names each one and asks before the save.
 */
export function laterListsHoldingReplaced(
  base: readonly TariffListBand[] | null,
  next: readonly TariffListBand[],
  lists: readonly { date: string; bands: readonly TariffListBand[] }[],
  date: string,
): { date: string; n: number }[] {
  const replaced = (base ?? []).filter((b) => !next.some((n) => sameStoredBand(n, b)));
  return lists
    .filter((l) => l.date > date)
    .map((l) => ({ date: l.date, n: l.bands.filter((b) => replaced.some((r) => sameStoredBand(r, b))).length }))
    .filter((x) => x.n > 0);
}

/**
 * Does a band cover this whole density? Densities are looked up by the WHOLE kg/m³ (`columnProblem`'s reading) —
 * the page's table and the editor mark the rows a column's overlap falls in with this ONE rule (judge OWN-3).
 */
export function bandCovers(b: TariffListBand, density: number): boolean {
  return Math.ceil(b.min) <= density && (b.max === null || density <= Math.floor(b.max));
}

/** The base list's band covering a whole density, or null. */
function bandAt(base: readonly TariffListBand[], density: number): TariffListBand | null {
  return base.find((b) => bandCovers(b, density)) ?? null;
}

/**
 * Bands of the new list priced in another UNIT than the list it was built on prices ANY density of their range in
 * — the 1000+ band re-typed «/ m³» prices 25 t at $11 instead of $13,750, and so does «701-999 m³» stretched open to
 * swallow it (judge OWN-2, refuted on the floor-only first version). Not a refusal (a unit may truly change), a
 * question the editor asks before the save, naming the base range whose unit it changes.
 */
export function unitChanges(
  base: readonly TariffListBand[] | null,
  next: readonly TariffListBand[],
): { min: number; max: number | null; wasPerKg: boolean }[] {
  if (!base || base.length === 0) return [];
  const out: { min: number; max: number | null; wasPerKg: boolean }[] = [];
  for (const b of next) {
    const from = Math.ceil(b.min);
    const to = b.max === null ? Number.POSITIVE_INFINITY : Math.floor(b.max);
    const was = base.find((x) => {
      const xFrom = Math.ceil(x.min);
      const xTo = x.max === null ? Number.POSITIVE_INFINITY : Math.floor(x.max);
      return x.perKg !== b.perKg && xFrom <= to && from <= xTo;
    });
    if (was) out.push({ min: Math.max(from, Math.ceil(was.min)), max: was.max === null ? b.max : b.max === null ? was.max : Math.min(b.max, was.max), wasPerKg: was.perKg });
  }
  return out;
}

/** The unit a NEW row starting at `density` takes: the base list's there, else the row above it's (judge OWN-2). */
export function defaultUnitAt(base: readonly TariffListBand[] | null, density: number | null, above: boolean): boolean {
  if (base && density !== null) {
    const was = bandAt(base, density);
    if (was) return was.perKg;
  }
  return above;
}
