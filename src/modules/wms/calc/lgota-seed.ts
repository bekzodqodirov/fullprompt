import listsJson from './lgota-lists.json';

/**
 * The lists of LOWERED import duties found in the published acts
 * (`lgota-lists.json`): each list carries its act, its link and its dates,
 * each row a code prefix at the act's own grain, the prefixes the act cuts out
 * and the words that narrow it.
 *
 * The lists were read by a machine out of web pages, so a seeded row is a
 * CLAIM WITH A LINK and not the law: it enters unchecked, the screens say so,
 * and only a person's press ever moves a duty by it. An act that frees the
 * import VAT too says so on the list (`vatFree`). An act without an end date
 * of its own ends on 2028-12-31: the open-ended customs exemptions were all
 * limited to 1 January 2029. Acts that name an enterprise or a purpose instead
 * of codes are not here.
 *
 * Consumed by scripts/seed.ts and the tests only — the running app reads
 * `calc_lgotas`, where a row the VED corrected is never touched again.
 */
export interface LgotaSeedList {
  key: string;
  act: string;
  url: string;
  from: string;
  /** The LAST day the act covers («до 1 января 2027» is 2026-12-31). */
  to: string;
  /** The act frees the import VAT as well as the duty. */
  vatFree?: boolean;
  condition?: string;
  rows: { code: string; pct: number; goods?: string; condition?: string; except?: string[] }[];
}

export function lgotaSeedLists(): LgotaSeedList[] {
  return listsJson as LgotaSeedList[];
}

export function lgotaSeedRows() {
  return lgotaSeedLists().flatMap((list) =>
    list.rows.map((row) => ({
      seedKey: `${list.key}:${row.code}`,
      codePrefix: row.code,
      exceptPrefixes: row.except ?? [],
      dutyPct: row.pct.toFixed(3),
      vatFree: list.vatFree ?? false,
      goods: row.goods ?? null,
      condition: [row.condition, list.condition].filter(Boolean).join('. ') || null,
      act: list.act,
      actUrl: list.url,
      validFrom: list.from,
      validTo: list.to,
    })),
  );
}
