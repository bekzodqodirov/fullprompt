/**
 * «Netto = brutto − mesta × 1 kg» (docs/FURA-INVOYSI.md, the owner
 * 2026-12-30) — pure. The packing comes off the row that STATES the places
 * (his 3.2); a good inside another row's places has none of its own.
 */
export interface TareRow {
  key: string;
  places: number | 'part' | null;
  brutto: number;
}

export type TareResult =
  | { netto: number; problem: null }
  /** no_places: nothing says how many places it takes; too_light: the packing would weigh all of it. */
  | { netto: null; problem: 'no_places' | 'too_light' };

export function nettoByTare(rows: readonly TareRow[], kgPerPlace: number): Map<string, TareResult> {
  return new Map(
    rows.map((row): [string, TareResult] => {
      if (!(row.brutto > 0)) return [row.key, { netto: null, problem: 'no_places' }];
      if (row.places === 'part') return [row.key, { netto: row.brutto, problem: null }];
      if (row.places === null || !(row.places > 0)) return [row.key, { netto: null, problem: 'no_places' }];
      const netto = Number((row.brutto - row.places * kgPerPlace).toFixed(3));
      return [row.key, netto > 0 ? { netto, problem: null } : { netto: null, problem: 'too_light' }];
    }),
  );
}
