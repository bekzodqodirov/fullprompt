/**
 * The VED calculation, as arithmetic (docs/VED.md phase B). Pure — no
 * imports, no database, no clock — so every rule below is unit-testable and
 * the screen and the seal cannot disagree about a number.
 *
 * The governing rule of this file is that **it never returns a number it had
 * to invent**. `4 * null` is `0` in JavaScript, and the goods a seller
 * forwards from Telegram routinely carry no weight and often no quantity,
 * while the rates dictionary is born EMPTY — so an engine that multiplies
 * happily would seal a locked, client-facing «rastamojka: $0.00» on a real
 * consignment. Every entry point answers `{ok:true, …}` or
 * `{ok:false, reason}`, and the caller has to look.
 */

export type CalcSectionName = 'yolkira' | 'rastamojka' | 'podklyuch';
/**
 * What a baza is PER — the ONE list (0125). 'unit' keeps meaning dona: live
 * rows and sealed breakdowns store that spelling forever, and a second
 * spelling of one meaning is a trap. sm3 is deliberately absent: nothing is
 * VALUED per cm³ of displacement — a vehicle's baza is its invoice price per
 * dona (0092).
 *
 * 'm3' joined in 0125 (his 19a): it reads the row's own `volume_m3`. It is a
 * BAZA unit and never a DUTY one — PP-3818 writes no duty per m³ — so
 * `DutyUnit` below does not grow it, and the specific half of a duty keeps
 * counting in the law's own unit whatever the baza is per.
 *
 * Every other copy of this vocabulary (the schema CHECKs, the zero-import
 * warnings file, the customs file's units) is held to this array by
 * `tests/unit/basis-vocabulary.test.ts`.
 */
export const BAZA_BASES = ['unit', 'kg', 'm3', 'm2', 'juft', 'litr'] as const;
export type BazaBasis = (typeof BAZA_BASES)[number];

/** A basis string off a form, a URL or the database. */
export function isBazaBasis(value: unknown): value is BazaBasis {
  return typeof value === 'string' && (BAZA_BASES as readonly string[]).includes(value);
}

/**
 * Where a baza came from. 'import' joined the pair in 0094 — the quarterly
 * customs dump SUGGESTING a price — and 'memory' in 0096, which is this
 * company's OWN sealed answer on an earlier job. There is deliberately no
 * 'ai': the model proposes words and can never reach a number (law 3, phase
 * B); an import row is a declaration somebody filed, and a memory row is a
 * price a VED person confirmed and sealed.
 */
export type BazaSource = 'dictionary' | 'typed' | 'import' | 'memory' | null;

/** What a section is made of. The seal and the screen both ask this. */
export function sectionParts(section: CalcSectionName): {
  customs: boolean;
  freight: boolean;
  extras: boolean;
} {
  return {
    customs: section !== 'yolkira',
    freight: section !== 'rastamojka',
    extras: true,
  };
}

/* ------------------------------------------------------------------ */
/* Customs                                                             */
/* ------------------------------------------------------------------ */

/**
 * The priced unit is the ITEM, not the group.
 *
 * The owner's law 5: a baza belongs to a PRODUCT, and one TNVED code holds
 * several products with different bazas. Two products under 8471.30 at $8/kg
 * and $3/kg, priced at whichever of the two the group happened to carry, is
 * a 45 % error on a realistic pair — so the baza lives here and the group
 * keeps only what is genuinely per-code.
 */
export interface PricedItem {
  seq: number;
  label: string;
  quantity: number | null;
  weightKg: number | null;
  /**
   * The row's own cubic metres — what an m³ baza reads (0125). Required-
   * nullable like the pair below (#790): every constructor must answer, so
   * one that forgets is a compile error and not a silent «o'lchov yo'q».
   */
  volumeM3: number | null;
  bazaUsd: number | null;
  bazaBasis: BazaBasis | null;
  /**
   * The law's own measure (phase 3): the amount in the unit the code's duty
   * is per, for the four units no other column holds. kg / dona / 1000_dona
   * deliberately stay on weightKg / quantity — one home per fact. Required-
   * nullable, not optional: every constructor must answer (#790).
   */
  measureUnit: MeasureUnit | null;
  measureQty: number | null;
}

/** The four units that need their own column — the rest live on kg/quantity. */
export type MeasureUnit = 'juft' | 'litr' | 'm2' | 'sm3';

/**
 * ONE resolver for «how much of this item, in that unit» — the value loop
 * and the specific-duty half both ask it, so a tile's $1/m² baza and its
 * min-$1/m² duty floor can never disagree about what 200 m² means.
 * 'unit' (the baza spelling) and 'dona' (the law's) are one measure; 'm3'
 * is the row's own volume and can only ever be a BAZA's question.
 */
export function itemMeasure(item: PricedItem, unit: BazaBasis | DutyUnit): number | null {
  if (unit === 'kg') return item.weightKg;
  if (unit === 'unit' || unit === 'dona' || unit === '1000_dona') return item.quantity;
  if (unit === 'm3') return item.volumeM3;
  return item.measureUnit === unit ? item.measureQty : null;
}

/**
 * PP-3818's four shapes of a duty (VED 2.0 phase 1). `advalor` is BQ × %;
 * `specific` is Miqdor × T per unit; `max` is the greater of the two («20 %,
 * lekin 3 AQSH dollaridan kam emas» — 198 rows); `plus` is their sum (the
 * vehicle rows). A `max` read as its percentage alone silently loses the
 * floor, which on light goods IS the duty — hence a mode and not a flag.
 */
export type DutyMode = 'advalor' | 'specific' | 'max' | 'plus';

/**
 * The units the law writes specific rates in. Since phase 3 the engine
 * prices ALL seven: kg and dona/1000_dona from the item's own columns, the
 * other four from the item's measure pair — and an item that cannot answer
 * in the law's unit refuses `measure_missing` naming itself, because reading
 * a litre rate against a piece count is a number, just the wrong one.
 */
export const DUTY_UNITS = ['kg', 'dona', 'litr', 'juft', '1000_dona', 'sm3', 'm2'] as const;
export type DutyUnit = (typeof DUTY_UNITS)[number];

export interface PricedGroup {
  seq: number;
  label: string;
  tnvedCode: string | null;
  dutyPct: number | null;
  vatPct: number | null;
  feeUsd: number | null;
  /** All three REQUIRED (null duty_mode in the db reads as 'advalor' — the
   * mapping layer resolves it, so no caller can forget the law's shape). */
  dutyMode: DutyMode;
  dutySpecific: number | null;
  dutyUnit: DutyUnit | null;
  /**
   * Excise. `excisePct > 0` is an ad-valorem excise; otherwise a SPECIFIC one
   * is `exciseSpecific` $ per `exciseUnit` (beer per litre, cigarettes per
   * thousand — the shape excise usually has). Required-nullable (#790): every
   * constructor answers. `excisePct === 0` is «aksiz yo'q», answered; all
   * three null is unanswered (2026-10-09 audit: no screen could reach excise,
   * so every excisable good priced at $0 excise and its VAT base short).
   */
  excisePct: number | null;
  exciseSpecific: number | null;
  exciseUnit: DutyUnit | null;
  /** Resolved by the caller: the group's own answer, else the request's.
   * Without a certificate of origin the 28.02.2026 additional duty applies. */
  hasCertificate: boolean;
  /** The lgota, decided per CALCULATION — the same code is not always free. */
  dutyFree: boolean;
  vatFree: boolean;
}

export type CustomsRefusal =
  | 'group_empty'
  | 'baza_missing'
  | 'measure_missing'
  | 'rates_missing'
  | 'not_a_number';

/**
 * A number this file is willing to multiply.
 *
 * `Number('1 000')` and `Number('abc')` are both `NaN`, and NaN passes every
 * comparison guard ever written: `NaN < 0 || NaN > 100` is false, `NaN > 0` is
 * false, `NaN >= 0` is false. Postgres then stores `'NaN'::numeric` happily —
 * and `'NaN'::numeric >= 0` is TRUE there, so even the seal's own
 * `total_usd >= 0` CHECK waves it through onto a customer's locked card.
 *
 * The forms and the actions refuse a typo before it reaches here. This is the
 * layer that makes the file's contract true rather than merely intended: a
 * number that is not finite is not a number, and the answer is a refusal.
 */
export const isNumber = (n: number | null | undefined): n is number =>
  typeof n === 'number' && Number.isFinite(n);

const ok = isNumber;

export interface CustomsBreakdown {
  ok: true;
  valueUsd: number;
  dutyUsd: number;
  /** BK 300-1 (28.02.2026): BQ × 5/10/15/20 % when no origin certificate. */
  addDutyUsd: number;
  /** The band the advalor rate fell in — 0 when a certificate stands. */
  addDutyPct: number;
  exciseUsd: number;
  vatUsd: number;
  feeUsd: number;
  customsUsd: number;
}

/**
 * A refusal names the ROW, and for `measure_missing` WHICH figure that row
 * lacks and WHY it is asked (2026-10-09 audit). One code used to stand for
 * five different missing facts — the baza's count, the law's floor in kg, in
 * dona, in juft — and its words («o'lchov yo'q») named a box a kg or dona law
 * never draws. `unit` is the measure in the engine's own spelling (`unit` =
 * dona for a baza, `dona` for a law); `half` says whether the baza's VALUE
 * needs it or the law's specific FLOOR does. A screen words it; the engine
 * only states it.
 */
export type CustomsRefusalDetail = {
  ok: false;
  reason: CustomsRefusal;
  itemSeq?: number;
  itemLabel?: string;
  unit?: BazaBasis | DutyUnit;
  half?: 'baza' | 'duty' | 'excise';
  /** The per-unit rate the missing figure is asked for — «boj kamida $3/dona». */
  rate?: number | null;
};

export type CustomsResult = CustomsBreakdown | CustomsRefusalDetail;

/**
 * One group's customs.
 *
 * Rounding follows what a broker does by hand, and it is done in this order
 * for one reason: every figure the screen prints must be reproducible from
 * the figures printed beside it. The declared VALUE is rounded first, duty is
 * taken from the rounded value, VAT from value + rounded duty. A table whose
 * lines do not add up to its total is read as a broken screen, however
 * defensible the extra precision behind it was.
 */
export function customsFor(group: PricedGroup, items: PricedItem[]): CustomsResult {
  if (items.length === 0) return { ok: false, reason: 'group_empty' };

  // A group whose lgota frees it needs no rate; anything else must have been
  // decided by a person or read from the dictionary. Absent is not zero.
  const dutyPct = group.dutyFree ? 0 : group.dutyPct;
  const vatPct = group.vatFree ? 0 : group.vatPct;
  if (dutyPct === null || vatPct === null) return { ok: false, reason: 'rates_missing' };
  // A rate is a percentage. The forms and the CHECKs keep it inside 0-100;
  // this layer makes the engine's own contract true instead of trusting every
  // caller (the live browser figure priced whatever it was handed).
  const pct = (n: number) => ok(n) && n >= 0 && n <= 100;
  if (!pct(dutyPct) || !pct(vatPct) || (group.excisePct !== null && !pct(group.excisePct))) {
    return { ok: false, reason: 'not_a_number' };
  }
  if (group.exciseSpecific !== null && !(ok(group.exciseSpecific) && group.exciseSpecific >= 0)) {
    return { ok: false, reason: 'not_a_number' };
  }
  // A non-advalor mode without its specific half is a row the CHECK forbids;
  // reaching here means a mapping bug, and the honest answer is a refusal.
  if (group.dutyMode !== 'advalor' && !group.dutyFree) {
    if (group.dutySpecific === null || group.dutyUnit === null) {
      return { ok: false, reason: 'rates_missing' };
    }
    if (!ok(group.dutySpecific)) return { ok: false, reason: 'not_a_number' };
  }

  let value = 0;
  for (const item of items) {
    if (item.bazaUsd === null || item.bazaBasis === null) {
      return { ok: false, reason: 'baza_missing', itemSeq: item.seq, itemLabel: item.label };
    }
    const measure = itemMeasure(item, item.bazaBasis);
    if (measure === null || !(measure > 0)) {
      return {
        ok: false,
        reason: 'measure_missing',
        itemSeq: item.seq,
        itemLabel: item.label,
        unit: item.bazaBasis,
        half: 'baza',
      };
    }
    // A baza of 0 is not a price: the live figure used to print a block at
    // $0 value until Saqlash refused it (2026-10-09 audit).
    if (!ok(item.bazaUsd) || !(item.bazaUsd > 0) || !ok(measure)) {
      return { ok: false, reason: 'not_a_number', itemSeq: item.seq, itemLabel: item.label };
    }
    value += item.bazaUsd * measure;
  }

  const valueUsd = round2(value);

  // The advalor half. For 'max' and 'plus' rows this is one of two parts.
  const advalorUsd = round2((valueUsd * dutyPct) / 100);

  // The specific half: Miqdor × T, over the measure the LAW names — never a
  // reinterpretation. kg and dona live on the item's own columns; juft, litr,
  // m² and sm³ on its measure pair — and an item that cannot answer in the
  // law's unit refuses naming itself, because pricing a juft rate against a
  // piece count would be a number that is simply wrong.
  let dutyUsd = advalorUsd;
  if (group.dutyMode !== 'advalor' && !group.dutyFree) {
    const unit = group.dutyUnit!;
    let sum = 0;
    for (const item of items) {
      const m = itemMeasure(item, unit);
      if (m === null || !(m > 0)) {
        return {
          ok: false,
          reason: 'measure_missing',
          itemSeq: item.seq,
          itemLabel: item.label,
          unit,
          half: 'duty',
          rate: group.dutySpecific,
        };
      }
      if (!ok(m)) {
        return { ok: false, reason: 'not_a_number', itemSeq: item.seq, itemLabel: item.label };
      }
      sum += m;
    }
    const quantity = unit === '1000_dona' ? sum / 1000 : sum;

    const specificUsd = round2(quantity * group.dutySpecific!);
    dutyUsd =
      group.dutyMode === 'specific'
        ? specificUsd
        : group.dutyMode === 'max'
          ? Math.max(advalorUsd, specificUsd)
          : round2(advalorUsd + specificUsd);
  }

  // BK 300-1 (28.02.2026): without a certificate of origin the additional
  // duty is BQ × the band the code's ADVALOR rate falls in. Not when the
  // lgota frees the duty — a lgota is proven origin, and origin proven and
  // origin unknown cannot both be true of one consignment.
  const addDutyPct = !group.hasCertificate && !group.dutyFree ? addDutyBand(dutyPct) : 0;
  const addDutyUsd = round2((valueUsd * addDutyPct) / 100);

  // Excise is the rare case — ordinary consumer goods carry none. Ad valorem:
  // base = customs value (SK 285). Specific: the row's measure in the
  // excise's unit × the rate, read through the ONE `itemMeasure` like the
  // duty's floor — a missing figure refuses naming the row, never a $0.
  let exciseUsd = 0;
  if (group.excisePct !== null && group.excisePct > 0) {
    exciseUsd = round2((valueUsd * group.excisePct) / 100);
  } else if (group.exciseSpecific !== null && group.exciseUnit !== null) {
    let sum = 0;
    for (const item of items) {
      const m = itemMeasure(item, group.exciseUnit);
      if (m === null || !(m > 0)) {
        return {
          ok: false,
          reason: 'measure_missing',
          itemSeq: item.seq,
          itemLabel: item.label,
          unit: group.exciseUnit,
          half: 'excise',
          rate: group.exciseSpecific,
        };
      }
      sum += m;
    }
    const quantity = group.exciseUnit === '1000_dona' ? sum / 1000 : sum;
    exciseUsd = round2(quantity * group.exciseSpecific);
  }

  // SK 254: the VAT base is value + duty + additional duty + excise.
  const vatUsd = round2(((valueUsd + dutyUsd + addDutyUsd + exciseUsd) * vatPct) / 100);
  // THE GROUP CARRIES NO FEE. The declaration pays VMQ-55's fee ONCE, at the
  // request grain (`customsFeeFor`, #858). A legacy `fee_usd` on an old
  // group (phase B's «Сбор $» box, or a pre-A2 dictionary pull) used to be
  // added HERE on top of it — invisible, because no screen shows a group fee
  // any more — and `recalcFromSealed` copied it onto every correction
  // (2026-10-09 audit). The field stays on the type for old snapshots'
  // readers; the engine never reads it.
  const feeUsd = 0;

  return {
    ok: true,
    valueUsd,
    dutyUsd,
    addDutyUsd,
    addDutyPct,
    exciseUsd,
    vatUsd,
    feeUsd,
    customsUsd: round2(dutyUsd + addDutyUsd + exciseUsd + vatUsd + feeUsd),
  };
}

/**
 * BK 300-1's band, decided by the code's advalor rate.
 *
 * The boundaries are inclusive-HIGH — exactly 20 % lands in the «20 dan 30
 * gacha» band — because the guide's own worked example 9.2 prices a 20 %
 * idish-tovoq at +15 %, and the law's text («10 dan 20 gacha») does not
 * decide it. The guide says to ask the post about boundary codes; until the
 * post disagrees, the example is the spec.
 */
export function addDutyBand(advalorPct: number): number {
  if (advalorPct < 10) return 5;
  if (advalorPct < 20) return 10;
  if (advalorPct < 30) return 15;
  return 20;
}

/* ------------------------------------------------------------------ */
/* Freight                                                             */
/* ------------------------------------------------------------------ */

export interface FreightBand {
  zone: string;
  minDensity: number;
  /** Inclusive. null is the open-ended top row. */
  maxDensity: number | null;
  priceUsd: number;
  perKg: boolean;
}

export type BandRefusal = 'band_missing' | 'band_ambiguous';

export type BandResult = { ok: true; band: FreightBand } | { ok: false; reason: BandRefusal };

/**
 * The whole kg/m³ a band is looked up by.
 *
 * His tariff is written in whole numbers — «1–100», «101–150» — so the band
 * that answers a load must be found with a whole number too. Carried to the
 * lookup raw, a perfectly ordinary 100.4 kg/m³ falls between his first row's
 * top and his second row's floor and is covered by NEITHER: eleven
 * one-wide holes, in the densest part of the traffic. Rounding closes exactly
 * those and closes nothing else — 900.6 still finds no row, which is the hole
 * he actually has.
 *
 * It is also what the VED sees. Every screen in this system prints density
 * with `Math.round`, so a band chosen on the raw value would disagree with
 * the number printed beside it, and «it says 100 and charges the 101 rate» is
 * a support call, not an explanation. The raw density is kept for the record;
 * this is the one the money is decided by.
 */
export const bandDensityOf = (density: number) => Math.round(density);

/**
 * The band a density falls in, within one zone.
 *
 * Both refusals are his table's, not ours. 900-999 kg/m³ is covered by no row
 * (`band_missing`), and 700 is covered by two (`band_ambiguous`). Reading the
 * rows as bare lower bounds would answer both silently and cheaply — $9,600
 * instead of $15,675 on 30 m³ at 950 — so the lookup refuses and the owner's
 * answer becomes a dated row.
 */
export function bandFor(rows: FreightBand[], zone: string, density: number): BandResult {
  const d = bandDensityOf(density);
  const hits = rows.filter(
    (r) => r.zone === zone && d >= r.minDensity && (r.maxDensity === null || d <= r.maxDensity),
  );
  if (hits.length === 0) return { ok: false, reason: 'band_missing' };
  if (hits.length > 1) return { ok: false, reason: 'band_ambiguous' };
  return { ok: true, band: hits[0]! };
}

/**
 * Which freight tariff is in force on ONE day — the ONE rule every reader asks (docs/TARIF-ROYXAT.md D1):
 * `tariffFor`, `copyDraft` (so the freight split, re-basis, the offer versions and the page's ⚠), the nazorat
 * check and the AI. It lives in the pure engine (it moved from `./dictionaries`, which re-exports it) so the
 * cost split can read a column without importing the dictionaries.
 *
 * A zone's column on a day is a LIST: every row of that zone at its NEWEST `effective_date` on or before the
 * day, with no earliest-row fallback (a day before a zone's first list has no column, and the engine refuses
 * rather than guesses). It replaced «the newest row per FLOOR» (#767), which could never forget a band: a re-cut
 * that moved an edge left the old band in force beside the new one — an overlap no screen could remove
 * (2026-12-07, his «eski narx ham tablega yozilib qolyabti»). Migration 0154 turned the old rows into lists that
 * read exactly as before; a server one migration behind converts on read (`historyAsLists`, calc/tariff-rule.ts).
 */
export function bandsAsOf(
  history: readonly (FreightBand & { effectiveDate: string })[],
  date: string,
): FreightBand[] {
  const newest = new Map<string, string>();
  for (const r of history) {
    if (r.effectiveDate > date) continue;
    const seen = newest.get(r.zone);
    if (seen === undefined || r.effectiveDate > seen) newest.set(r.zone, r.effectiveDate);
  }
  return history
    .filter((r) => newest.get(r.zone) === r.effectiveDate)
    .map((r) => ({
      zone: r.zone,
      minDensity: r.minDensity,
      maxDensity: r.maxDensity,
      priceUsd: r.priceUsd,
      perKg: r.perKg,
    }))
    .sort((a, b) => a.zone.localeCompare(b.zone) || a.minDensity - b.minDensity);
}

/** The date of `zone`'s list in force on `date` (its newest list on or before it), or null when it has none. */
export function listDateOf(
  history: readonly (FreightBand & { effectiveDate: string })[],
  zone: string,
  date: string,
): string | null {
  let best: string | null = null;
  for (const r of history) {
    if (r.zone !== zone || r.effectiveDate > date) continue;
    if (best === null || r.effectiveDate > best) best = r.effectiveDate;
  }
  return best;
}

export type FreightRefusal = 'zone_required' | 'measure_missing' | 'not_a_number' | BandRefusal;

/**
 * Law 8's «no minimum charge — very small cargo gets only a warning».
 *
 * The first half has always held (nothing floors `listUsd`); this constant is
 * the second half. MONEY and not volume, because the point of the warning is
 * a tiny invoice — 0.3 m³ of light goods and 40 kg of dense ones are both
 * under it, and both are jobs where the VED may want to quote differently
 * rather than send a $22 freight line.
 */
export const SMALL_FREIGHT_USD = 50;

export interface FreightBreakdown {
  ok: true;
  density: number;
  /** What the band was actually chosen by — the override when there is one. */
  bandDensity: number;
  band: FreightBand;
  listUsd: number;
  /** Under SMALL_FREIGHT_USD — priced honestly, flagged loudly. */
  small: boolean;
}

export type FreightResult = FreightBreakdown | { ok: false; reason: FreightRefusal };

/**
 * The list price of the road, before any concession.
 *
 * `overrideDensity` is the VED's judgement that this load really belongs in
 * another band — a statement about the cargo, recorded and flagged. It is not
 * a discount, and the two are kept apart all the way into the seal, because
 * only one of them is a concession to the client and phase D withdraws the
 * upsale right on exactly that one.
 */
export function freightFor(
  rows: FreightBand[],
  input: {
    zone: string | null;
    weightKg: number | null;
    volumeM3: number | null;
    overrideDensity?: number | null;
  },
): FreightResult {
  if (!input.zone) return { ok: false, reason: 'zone_required' };
  const kg = input.weightKg;
  const m3 = input.volumeM3;
  if (kg === null || !(kg > 0) || m3 === null || !(m3 > 0)) {
    return { ok: false, reason: 'measure_missing' };
  }
  if (!ok(kg) || !ok(m3) || (input.overrideDensity != null && !ok(input.overrideDensity))) {
    return { ok: false, reason: 'not_a_number' };
  }

  const density = kg / m3;
  const bandDensity = bandDensityOf(input.overrideDensity ?? density);
  const found = bandFor(rows, input.zone, bandDensity);
  if (!found.ok) return found;

  const band = found.band;
  const listUsd = round2(band.perKg ? band.priceUsd * kg : band.priceUsd * m3);
  return {
    ok: true,
    density,
    bandDensity,
    band,
    listUsd,
    small: listUsd < SMALL_FREIGHT_USD,
  };
}

/* ------------------------------------------------------------------ */
/* The customs fee (bojxona yig'imi)                                   */
/* ------------------------------------------------------------------ */

/**
 * VMQ-55's step scale (2026 edition): the declaration's customs value in
 * USD decides a BHM coefficient. Each entry is «value up to and including
 * this → this many BHM»; past the last row the law's own words are
 * «1 000 000 USD va undan ortiq → 25», so exactly a million pays 25.
 */
export const FEE_TIERS: ReadonlyArray<readonly [maxValueUsd: number, bhm: number]> = [
  [10_000, 1],
  [20_000, 1.5],
  [40_000, 2.5],
  [60_000, 4],
  [100_000, 7],
  [200_000, 10],
  [500_000, 15],
  [1_000_000, 20],
];

/**
 * Why the declaration fee could not be computed — each names whose job it is
 * to fix (P2.6): `fee_fx_missing` the accountant's (no UZS rate in the book),
 * `fee_bhm_bad` the admin's (the `bhm_uzs` setting is not a positive number),
 * `not_a_number` the VED's (an override that does not read).
 */
export type FeeRefusal = 'fee_fx_missing' | 'fee_bhm_bad' | 'not_a_number';

export interface FeeBreakdown {
  ok: true;
  feeUsd: number;
  /** The coefficient the value landed on — the screen prints «2,5 BHM». */
  bhmCoefficient: number;
  /** True when a typed override stands in for the computed tier. */
  overridden: boolean;
}

export type FeeResult = FeeBreakdown | { ok: false; reason: FeeRefusal };

/**
 * The fee prices a DECLARATION, not a group — one request, one fee — which
 * is why it is not a per-code dictionary number: a per-code fee would be
 * added once per group and a three-group job would pay it three times.
 *
 * The scale is written in BHM (so'm) and this system prices in USD, so the
 * day's UZS rate is load-bearing: absent, the answer is a refusal and never
 * an invented conversion. `overrideUsd` is the VED's word that this job's
 * declaration count or tier differs (the −20 % preliminary-declaration
 * discount lives there too, stated rather than modelled).
 */
export function customsFeeFor(input: {
  valueUsd: number;
  bhmUzs: number;
  /** UZS per USD on the day. null = no rate in the book. */
  fxUzsPerUsd: number | null;
  overrideUsd: number | null;
}): FeeResult {
  if (input.overrideUsd !== null) {
    if (!ok(input.overrideUsd) || input.overrideUsd < 0) {
      return { ok: false, reason: 'not_a_number' };
    }
    return { ok: true, feeUsd: round2(input.overrideUsd), bhmCoefficient: 0, overridden: true };
  }
  if (!ok(input.valueUsd)) return { ok: false, reason: 'not_a_number' };
  // A SETTING, not a typo on this screen: «raqam noto'g'ri» sent the VED
  // hunting through their own cells for a number the admin owns (P2.6).
  if (!ok(input.bhmUzs) || !(input.bhmUzs > 0)) return { ok: false, reason: 'fee_bhm_bad' };
  if (input.fxUzsPerUsd === null || !(input.fxUzsPerUsd > 0)) {
    return { ok: false, reason: 'fee_fx_missing' };
  }
  if (!ok(input.fxUzsPerUsd)) return { ok: false, reason: 'not_a_number' };

  // «1 000 000 USD va undan ortiq → 25» — the ONE boundary the law's own
  // words decide, and it lands in the HIGHER tier unlike every «gacha» below
  // it. Checked first, or the last tier's `<=` would hand exactly a million
  // the 20 it does not get (this off-by-one shipped and its boundary test
  // caught it).
  const tier = input.valueUsd >= 1_000_000 ? undefined : FEE_TIERS.find(([max]) => input.valueUsd <= max);
  const bhmCoefficient = tier ? tier[1] : 25;
  const feeUsd = round2((bhmCoefficient * input.bhmUzs) / input.fxUzsPerUsd);
  return { ok: true, feeUsd, bhmCoefficient, overridden: false };
}

/**
 * A group's law shape, taken with the EFFECTIVE certificate by name.
 *
 * The workspace carries both the group's raw certificate override and the
 * resolved answer (own answer, else the request's); the server and the live
 * browser recompute must map the SAME one, and a mapper whose parameter is
 * called `effectiveCertificate` cannot be handed the raw field by accident —
 * picking the wrong one silently drops the 5-20 % add-duty from the figure.
 */
export function pricedGroupOf(g: {
  seq: number;
  label: string;
  tnvedCode: string | null;
  dutyPct: number | null;
  vatPct: number | null;
  feeUsd: number | null;
  dutyMode: DutyMode;
  dutySpecific: number | null;
  dutyUnit: DutyUnit | null;
  excisePct: number | null;
  exciseSpecific: number | null;
  exciseUnit: DutyUnit | null;
  effectiveCertificate: boolean;
  dutyFree: boolean;
  vatFree: boolean;
}): PricedGroup {
  return {
    seq: g.seq,
    label: g.label,
    tnvedCode: g.tnvedCode,
    dutyPct: g.dutyPct,
    vatPct: g.vatPct,
    feeUsd: g.feeUsd,
    dutyMode: g.dutyMode,
    dutySpecific: g.dutySpecific,
    dutyUnit: g.dutyUnit,
    excisePct: g.excisePct,
    exciseSpecific: g.exciseSpecific,
    exciseUnit: g.exciseUnit,
    hasCertificate: g.effectiveCertificate,
    dutyFree: g.dutyFree,
    vatFree: g.vatFree,
  };
}

export interface RequestCustoms {
  /** Σ of the groups' declared values — null unless EVERY group prices. */
  valueUsd: number | null;
  /** The per-declaration fee — null while any group refuses (a partial value
   * lands in the wrong tier and reads as an answer) or there are no groups. */
  fee: FeeResult | null;
  /** Σ group customs + fee — null unless everything above stands. */
  customsUsd: number | null;
}

/**
 * The request-grain customs assembly — ONE definition, consumed verbatim by
 * `loadWorkspace` AND the live browser recompute, so the bar and the seal
 * cannot disagree about when a total exists. The rule it encodes: no partial
 * sums, ever — while any group refuses, the answer is «blocked, here is why»
 * and never a smaller number.
 */
export function requestCustomsFor(input: {
  customs: CustomsResult[];
  /** Rows standing in no block (no code yet). REQUIRED: a caller that forgot
   * it would print a partial total as the whole — the defect this closes. */
  ungroupedCount: number;
  bhmUzs: number | null;
  fxUzsPerUsd: number | null;
  feeOverrideUsd: number | null;
}): RequestCustoms {
  /**
   * NO GROUPS IS NOT A PRICE OF ZERO (audit A17).
   *
   * `[].every(ok)` is vacuously TRUE, so a customs-bearing request that
   * nobody has coded yet came back `customsUsd: 0` — and the screen printed
   * «Растаможка $0.00» with a bold total equal to the freight alone, which is
   * law 6's own $0 written by the module whose founding law it is. Measured
   * on a bot-landed rastamojka job, the commonest state there is: the request
   * lands, no code is known yet, and the seller read a total.
   *
   * The caller asks this function only where the SECTION has a customs half
   * (`loadWorkspace` and the live browser recompute both gate on
   * `parts.customs`), so an empty list here means «not priced yet» and can
   * never mean «this shipment owes the state nothing».
   */
  if (input.customs.length === 0) return { valueUsd: null, fee: null, customsUsd: null };
  /**
   * A ROW WITH NO CODE IS PART OF THE DECLARATION (2026-10-09 audit). It
   * stands in no block, so `customs` never lists it — and the total, the fee
   * TIER and the bot's JAMI were printed over the coded rows alone, as if
   * complete: $264 at 1 BHM where the whole job was $2,712 at 2.5 BHM. The
   * seal refused (`ungrouped_items`), and that refusal is exactly what opens
   * the typed «Готово» door — so the understated figure stood on the screen
   * at the one moment a person was handed a free price box. No partial sums.
   */
  if (input.ungroupedCount > 0) return { valueUsd: null, fee: null, customsUsd: null };
  const allOk = input.customs.every((c) => c.ok);
  if (!allOk) return { valueUsd: null, fee: null, customsUsd: null };

  // ROUNDED before the tier is chosen: the groups' values are each rounded
  // to the cent, and their raw float sum can land a declaration of exactly
  // $10,000.00 at 10000.000000000002 — one BHM tier up (2026-10-09 audit).
  const valueUsd = round2(input.customs.reduce((sum, c) => sum + (c.ok ? c.valueUsd : 0), 0));
  // The empty case returned above, so the fee is always computed here — one
  // per DECLARATION, never per group (#858).
  const fee = customsFeeFor({
    valueUsd,
    bhmUzs: input.bhmUzs ?? Number.NaN,
    fxUzsPerUsd: input.fxUzsPerUsd,
    overrideUsd: input.feeOverrideUsd,
  });
  if (!fee.ok) return { valueUsd, fee, customsUsd: null };

  return {
    valueUsd,
    fee,
    customsUsd: round2(
      input.customs.reduce((sum, c) => sum + (c.ok ? c.customsUsd : 0), 0) +
        (fee.ok ? fee.feeUsd : 0),
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Totals                                                              */
/* ------------------------------------------------------------------ */

export type TotalsRefusal = 'discount_exceeds_total' | 'not_a_number';

export interface Totals {
  ok: true;
  customsUsd: number;
  freightUsd: number;
  extrasUsd: number;
  discountUsd: number;
  totalUsd: number;
  perM3Usd: number | null;
  perKgUsd: number | null;
}

export type TotalsResult = Totals | { ok: false; reason: TotalsRefusal };

/**
 * The section comes FIRST, and it decides which parts exist.
 *
 * A `rastamojka` quote does not have a freight line that happens to be zero —
 * it does not have a freight line, and the band must not appear anywhere on
 * the sheet. Zeroing a computed number and never computing it look identical
 * in a total and read very differently to the client holding the offer.
 */
export function totalsFor(input: {
  section: CalcSectionName;
  customsUsd: number;
  freightUsd: number;
  extrasUsd: number;
  discountUsd: number;
  weightKg: number | null;
  volumeM3: number | null;
}): TotalsResult {
  for (const n of [input.customsUsd, input.freightUsd, input.extrasUsd, input.discountUsd]) {
    if (!ok(n)) return { ok: false, reason: 'not_a_number' };
  }

  const parts = sectionParts(input.section);
  const customsUsd = parts.customs ? round2(input.customsUsd) : 0;
  const freightUsd = parts.freight ? round2(input.freightUsd) : 0;
  const extrasUsd = parts.extras ? round2(input.extrasUsd) : 0;
  const discountUsd = round2(input.discountUsd);

  const gross = round2(customsUsd + freightUsd + extrasUsd);
  if (discountUsd > gross) return { ok: false, reason: 'discount_exceeds_total' };
  const totalUsd = round2(gross - discountUsd);

  const m3 = input.volumeM3;
  const kg = input.weightKg;
  return {
    ok: true,
    customsUsd,
    freightUsd,
    extrasUsd,
    discountUsd,
    totalUsd,
    perM3Usd: m3 !== null && m3 > 0 ? round2(totalUsd / m3) : null,
    perKgUsd: kg !== null && kg > 0 ? round4(totalUsd / kg) : null,
  };
}

/** Unrounded, like `computeLotTotals` — the band lookup depends on it. */
export function densityOf(weightKg: number | null, volumeM3: number | null): number | null {
  if (weightKg === null || volumeM3 === null || !(volumeM3 > 0)) return null;
  return weightKg / volumeM3;
}

/**
 * Half-up to the cent, on the DECIMAL the number means.
 *
 * `Math.round(n * 100) / 100` rounds the binary float, and 1.005 is stored as
 * 1.00499999999999989… — so a broker's exact half-cent came out a cent short
 * on about 2 % of realistic groups (2026-10-09 audit, measured by a
 * differential against an independent reference). `toPrecision(15)` recovers
 * the decimal the arithmetic meant (no input here carries more than 15
 * significant digits), and the shift is done on the decimal STRING, never by
 * multiplying the float. Ties go away from zero, as a person rounds money.
 */
function roundTo(n: number, places: number): number {
  if (!Number.isFinite(n)) return n;
  const [mantissa, exponent] = n.toPrecision(15).split('e');
  const shifted = Number(`${mantissa}e${Number(exponent ?? 0) + places}`);
  const rounded = Math.sign(shifted) * Math.round(Math.abs(shifted));
  const back = Number(`${rounded}e${-places}`);
  return Number.isFinite(back) ? back : rounded / 10 ** places;
}
const round2 = (n: number) => roundTo(n, 2);
/**
 * The engine's cent rounding (decimal half-up on the printed digits, the
 * 2026-10-09 audit's fix for `Math.round(x*100)/100`), for a figure derived
 * outside the engine that must agree with the engine's own — the price
 * channel's and the CalcDone ping's answer-per-m³.
 */
export const roundCents = round2;
const round4 = (n: number) => roundTo(n, 4);
