import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bandsAsOf, listDateOf, type FreightBand } from '@/modules/wms/calc/pricing';
import {
  asLists,
  columnProblem,
  defaultUnitAt,
  historyAsLists,
  laterListsHoldingReplaced,
  latestListDate,
  listDateRefusal,
  listRefusal,
  TARIFF_LIST_REFUSALS,
  unitChanges,
  type TariffHistoryRow,
  type TariffListBand,
} from '@/modules/wms/calc/tariff-rule';
import { siteDiffersIn } from '@/modules/wms/agent/site-estimate';
import { OWNER_TARIFF_BANDS } from '@/modules/wms/calc/tariff-seed';

/**
 * The freight tariff as dated LISTS (docs/TARIF-ROYXAT.md D1-D7) — the pure halves: the in-force rule, the
 * conversion of a row-by-row history (0154's oracle), the save's refusals, and the editor's three questions.
 */

const row = (zone: string, min: number, max: number | null, price: number, date: string, perKg = false): TariffHistoryRow => ({
  zone,
  minDensity: min,
  maxDensity: max,
  priceUsd: price,
  perKg,
  effectiveDate: date,
});

/** The RETIRED rule, written out as the oracle: the newest row per (zone, floor) on or before the day. */
function perFloor(history: readonly TariffHistoryRow[], date: string): FreightBand[] {
  const best = new Map<string, TariffHistoryRow>();
  for (const r of history) {
    if (r.effectiveDate > date) continue;
    const k = `${r.zone}|${r.minDensity}`;
    const seen = best.get(k);
    if (!seen || r.effectiveDate > seen.effectiveDate) best.set(k, r);
  }
  return [...best.values()]
    .map(({ effectiveDate: _d, ...b }) => b)
    .sort((a, b) => a.zone.localeCompare(b.zone) || a.minDensity - b.minDensity);
}

const seed = OWNER_TARIFF_BANDS.map(([min, max, cn]) => row('cn', min, max, cn, '2026-01-01', max === null));
const toList = (bands: readonly FreightBand[]): TariffListBand[] =>
  bands.map((b) => ({ min: b.minDensity, max: b.maxDensity, price: b.priceUsd, perKg: b.perKg }));

describe('D1 — a zone’s column on a day is its newest LIST', () => {
  it('a band the newer list does not carry is gone from its date — the ghost the per-floor rule kept', () => {
    // His 12-07 report: «201-250, 251-300» re-cut as «201-260, 261-300». Under the old rule «251-300» stayed in force.
    const recut = [
      ...seed,
      ...seed
        .filter((r) => r.minDensity !== 201 && r.minDensity !== 251)
        .map((r) => ({ ...r, effectiveDate: '2026-12-07' })),
      row('cn', 201, 260, 185, '2026-12-07'),
      row('cn', 261, 300, 205, '2026-12-07'),
    ];
    const lists = bandsAsOf(recut, '2026-12-08').filter((b) => b.zone === 'cn');
    expect(lists.map((b) => b.minDensity)).not.toContain(251);
    expect(columnProblem(toList(lists))).toBeNull();
    // The old rule over the SAME rows reads the overlap that refused his VED freight and tariff-basis bills.
    expect(columnProblem(toList(perFloor(recut, '2026-12-08')))).toEqual({ kind: 'overlap', at: 251 });
  });

  it('no list on or before the day: nothing — never an earliest-row fallback', () => {
    expect(bandsAsOf(seed, '2025-12-31')).toEqual([]);
    expect(listDateOf(seed, 'cn', '2025-12-31')).toBeNull();
    expect(listDateOf(seed, 'cn', '2026-06-01')).toBe('2026-01-01');
  });

  it('zones are independent — a kashgar list never hides a cn band', () => {
    const two = [...seed, row('kashgar', 1, null, 70, '2026-06-01')];
    expect(bandsAsOf(two, '2026-06-02').filter((b) => b.zone === 'cn')).toHaveLength(seed.length);
  });
});

describe('historyAsLists — a row-by-row history read as lists answers exactly what the per-floor rule did (D2/D3)', () => {
  it('his shapes: a re-priced band, a moved edge, a band typed ahead, a band dated back', () => {
    const history = [
      ...seed,
      row('cn', 151, 200, 170, '2026-11-20'),
      row('cn', 201, 260, 185, '2026-12-07'),
      row('cn', 261, 300, 205, '2026-12-07'),
      row('cn', 151, 200, 175, '2027-01-01'),
      row('cn', 1, 100, 115, '2026-06-01'),
      row('kashgar', 1, null, 70, '2026-01-01', false),
    ];
    const lists = historyAsLists(history);
    for (const day of ['2026-01-01', '2026-05-31', '2026-06-01', '2026-11-20', '2026-12-07', '2026-12-31', '2027-01-01', '2027-06-01']) {
      expect(bandsAsOf(lists, day), day).toEqual(perFloor(history, day));
    }
  });

  it('random histories (seeded): the list rule over the conversion equals the per-floor rule on every day', () => {
    let s = 7;
    const rnd = (n: number) => ((s = (s * 1103515245 + 12345) % 2 ** 31), s % n);
    const dates = ['2026-01-01', '2026-03-01', '2026-05-01', '2026-07-01', '2026-09-01'];
    for (let round = 0; round < 60; round += 1) {
      const history: TariffHistoryRow[] = [];
      for (let k = 0; k < 2 + rnd(10); k += 1) {
        const min = [1, 101, 151, 201, 251][rnd(5)]!;
        history.push(row(['cn', 'kashgar'][rnd(2)]!, min, rnd(3) === 0 ? null : min + 49 + rnd(60), 50 + rnd(300), dates[rnd(5)]!));
      }
      // The table's own unique key — (zone, floor, date) — holds in every real history.
      const unique = [...new Map(history.map((r) => [`${r.zone}|${r.minDensity}|${r.effectiveDate}`, r])).values()];
      const lists = historyAsLists(unique);
      for (const day of [...dates, '2026-12-31']) expect(bandsAsOf(lists, day), `round ${round} ${day}`).toEqual(perFloor(unique, day));
    }
  });
});

describe('asLists — the one choice every reader makes (D3, judge T6)', () => {
  it('one migration behind, a row-by-row history is read as the per-floor rule read it; after 0154, as stored', () => {
    const history = [...seed, row('cn', 201, 260, 185, '2026-12-07'), row('cn', 261, 300, 205, '2026-12-07')];
    // Not ready: the moved edge's ghost floor 251 is read exactly as before 0154 — the overlap it was.
    expect(bandsAsOf(asLists(history, false), '2026-12-08')).toEqual(perFloor(history, '2026-12-08'));
    // Ready: the rows ARE lists — the two-row list dated 12-07 is the whole column that day.
    expect(bandsAsOf(asLists(history, true), '2026-12-08').map((b) => b.minDensity)).toEqual([201, 261]);
  });
});

describe('listRefusal — the save’s own check, which the editor runs live (D4)', () => {
  const today = '2026-12-08';
  const whole = toList(seed);
  const ok = { zone: 'cn', date: today, bands: whole };

  it('his whole table from today may be saved', () => {
    expect(listRefusal(ok, today)).toBeNull();
    expect(listRefusal({ ...ok, date: '2027-01-01' }, today)).toBeNull();
  });

  it('2.5 b: never a past day — a mistake is corrected from today', () => {
    expect(listRefusal({ ...ok, date: '2026-12-07' }, today)).toBe('tariff_past');
  });

  it('a date that is not a calendar day, or years ahead (a typo), is refused in words', () => {
    expect(listRefusal({ ...ok, date: '2026-02-30' }, today)).toBe('tariff_date');
    expect(listRefusal({ ...ok, date: '' }, today)).toBe('tariff_date');
    expect(listRefusal({ ...ok, date: '2062-01-01' }, today)).toBe('tariff_far');
  });

  it('2.6 a: only a zone the app knows — and not one that reads another zone’s column (§9, his «1 a»)', () => {
    expect(listRefusal({ ...ok, zone: 'xorgos' }, today)).toBe('tariff_zone_unknown');
    // Flipped on 2026-12-09: Horgos reads Kashgar's column from that day, so a Horgos list would never be read.
    expect(listRefusal({ ...ok, zone: 'horgos' }, today)).toBe('tariff_zone_follows');
    expect(listRefusal({ ...ok, zone: 'kashgar' }, today)).toBeNull();
  });

  it('every number is a number, inside the column’s own ceilings (judge MPC-6)', () => {
    expect(listRefusal({ ...ok, bands: [{ ...whole[0]!, price: Number.NaN }, ...whole.slice(1)] }, today)).toBe('bad_number');
    expect(listRefusal({ ...ok, bands: [{ ...whole[0]!, price: 1_500_000 }, ...whole.slice(1)] }, today)).toBe('tariff_price_big');
    expect(listRefusal({ ...ok, bands: [...whole.slice(0, -1), { ...whole.at(-1)!, min: 100_000_000 }] }, today)).toBe('tariff_density_big');
    // 0.00004 is stored as 0.0000 — the CHECK would refuse it after the fact (#917: judge what is stored).
    expect(listRefusal({ ...ok, bands: [{ ...whole[0]!, price: 0.00004 }, ...whole.slice(1)] }, today)).toBe('price_positive');
    expect(listRefusal({ ...ok, bands: [{ min: 100, max: 50, price: 1, perKg: false }] }, today)).toBe('band_range');
    expect(listRefusal({ ...ok, bands: [] }, today)).toBe('tariff_empty');
    expect(listRefusal({ ...ok, bands: Array.from({ length: 41 }, () => whole[0]!) }, today)).toBe('tariff_too_many');
  });

  it('the WHOLE column: no hole, no overlap, an open top — judged on the STORED values', () => {
    expect(listRefusal({ ...ok, bands: whole.filter((b) => b.min !== 101) }, today)).toBe('tariff_gap');
    expect(listRefusal({ ...ok, bands: [...whole, { min: 160, max: 250, price: 160, perKg: false }] }, today)).toBe('tariff_overlap');
    expect(listRefusal({ ...ok, bands: whole.slice(0, -1) }, today)).toBe('tariff_gap');
    // 100.996 and 100.999 both store as 101.00: typed they meet, stored they overlap.
    expect(
      listRefusal({ ...ok, bands: [{ min: 1, max: 100.996, price: 110, perKg: false }, { min: 100.999, max: null, price: 130, perKg: false }] }, today),
    ).toBe('tariff_overlap');
  });

  it('the unit switches m³ → kg once, going up — a per-m³ band above a per-kg one is refused (judge MR-4)', () => {
    const split = [
      ...whole.slice(0, -1),
      { min: 1000, max: 1499, price: 0.55, perKg: true },
      { min: 1500, max: null, price: 0.55, perKg: false },
    ];
    expect(listRefusal({ ...ok, bands: split }, today)).toBe('tariff_unit_order');
  });

  it('every code it can answer has its sentence — the refusal list names them all (judge OWN-9)', () => {
    const source = readFileSync('src/modules/wms/calc/tariff-rule.ts', 'utf8');
    const body = source.slice(source.indexOf('export function listRefusal('), source.indexOf('/** Two bands the same'));
    const returned = [...body.matchAll(/'(tariff_[a-z_]+|bad_number|price_positive|band_range)'/g)].map((m) => m[1]!);
    expect(returned.length).toBeGreaterThan(10);
    for (const code of returned) expect(TARIFF_LIST_REFUSALS as readonly string[], code).toContain(code);
    const writer = readFileSync('src/modules/wms/calc/tariff-list.ts', 'utf8');
    for (const m of writer.matchAll(/new CalcError\('([a-z_]+)'\)/g)) {
      expect(TARIFF_LIST_REFUSALS as readonly string[], m[1]).toContain(m[1]!);
    }
  });
});

describe('listDateRefusal — the date alone, asked first by the save AND the editor (review SCREEN-2)', () => {
  const today = '2026-12-08';
  it('today and up to the ceiling pass; a past day, a day past the ceiling and a non-date are refused', () => {
    expect(listDateRefusal(today, today)).toBeNull();
    expect(listDateRefusal(latestListDate(today), today)).toBeNull();
    expect(listDateRefusal('2026-12-07', today)).toBe('tariff_past');
    expect(listDateRefusal('2029-01-01', today)).toBe('tariff_far');
    expect(listDateRefusal('2026-02-30', today)).toBe('tariff_date');
    expect(listDateRefusal('', today)).toBe('tariff_date');
  });
  it('listRefusal answers the date’s refusal before anything about the bands', () => {
    expect(listRefusal({ zone: 'cn', date: '2026-12-07', bands: [] }, today)).toBe('tariff_past');
    expect(listRefusal({ zone: 'cn', date: today, bands: [] }, today)).toBe('tariff_empty');
  });
});

describe('the editor’s questions — pure, so the screen and this file agree', () => {
  const base = toList(seed);

  it('a later list still holding a band this save replaces is named, with how many (judge MR-2)', () => {
    // A typo list (151-200 at $16), then a 2027 list prefilled from it, then today's list corrected.
    const typo = base.map((b) => (b.min === 151 ? { ...b, price: 16 } : b));
    const fixed = base;
    const lists = [
      { date: '2026-12-15', bands: typo },
      { date: '2027-01-01', bands: typo },
    ];
    expect(laterListsHoldingReplaced(typo, fixed, lists, '2026-12-21')).toEqual([{ date: '2027-01-01', n: 1 }]);
    // A later list that priced that band its own way is not counted.
    const own = typo.map((b) => (b.min === 151 ? { ...b, price: 170 } : b));
    expect(laterListsHoldingReplaced(typo, fixed, [{ date: '2027-01-01', bands: own }], '2026-12-21')).toEqual([]);
  });

  it('a band re-typed in another unit than the list it was built on is asked about (judge OWN-2)', () => {
    const top = base.at(-1)!;
    expect(top.perKg).toBe(true);
    const retyped = [...base.slice(0, -1), { ...top, perKg: false }];
    expect(unitChanges(base, retyped)).toEqual([{ min: 1000, max: null, wasPerKg: true }]);
    expect(unitChanges(base, base)).toEqual([]);
    expect(unitChanges(null, retyped)).toEqual([]);
    // The floor alone missed it: «701-999 / m³» stretched open swallows the per-kg 1000+ band (refuter of OWN-2).
    const stretched = [...base.slice(0, -2), { min: 701, max: null, price: 320, perKg: false }];
    expect(unitChanges(base, stretched)).toEqual([{ min: 1000, max: null, wasPerKg: true }]);
  });

  it('a NEW row takes the base list’s unit at its density — the 1000+ row re-added comes back «/ kg»', () => {
    expect(defaultUnitAt(base, 1000, false)).toBe(true);
    expect(defaultUnitAt(base, 500, true)).toBe(false);
    expect(defaultUnitAt(null, 1000, false)).toBe(false);
    expect(defaultUnitAt(base, null, true)).toBe(true);
  });

  it('a China row the website prices otherwise is found at its first differing density (judge OWN-7)', () => {
    for (const b of base) expect(siteDiffersIn(b), `${b.min}`).toBeNull();
    expect(siteDiffersIn({ min: 151, max: 200, price: 16, perKg: false })).toEqual({ at: 151, price: 160, perKg: false });
    expect(siteDiffersIn({ min: 1000, max: null, price: 0.55, perKg: false })).toEqual({ at: 1000, price: 0.55, perKg: true });
    // A band reaching across two of the website's rows differs where the second one starts.
    expect(siteDiffersIn({ min: 101, max: 200, price: 130, perKg: false })).toEqual({ at: 151, price: 160, perKg: false });
  });
});
