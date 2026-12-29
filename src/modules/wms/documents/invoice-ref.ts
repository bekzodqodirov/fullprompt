import { addDays } from '../../platform/time/tashkent';

/**
 * The reference a good carries on the truck's invoice — the customs base's
 * declaration (its column F) and the line inside it (column G) — and the one
 * rule that says whether it may still be used (docs/FURA-INVOYSI.md).
 *
 * The owner's words, 2026-12-29: a declaration is good for 90 days from its
 * «С графа», and it must still be good when the truck reaches Uzbekistan,
 * i.e. on the day the invoice is made plus 15 days.
 */
export const REF_LIFE_DAYS = 90;
export const REF_ROAD_DAYS = 15;

export interface InvoiceRef {
  declaration: string;
  item: string | null;
  /** yyyy-mm-dd, or null when the file stated no date. */
  declaredAt: string | null;
  name: string | null;
  unit: string | null;
  priceUsd: number | null;
}

export type RefStanding =
  | { ok: true; until: string }
  /** `until` null = the base names no date, so nobody can vouch for it. */
  | { ok: false; until: string | null };

export function refStanding(declaredAt: string | null, today: string): RefStanding {
  if (!declaredAt) return { ok: false, until: null };
  const until = addDays(declaredAt, REF_LIFE_DAYS);
  return { ok: until >= addDays(today, REF_ROAD_DAYS), until };
}

/** The oldest «С графа» still usable on an invoice made `today`. */
export const oldestUsableDate = (today: string): string => addDays(today, REF_ROAD_DAYS - REF_LIFE_DAYS);

/** «08004/29.06.2026/0005365 · № 2» — the hidden column's text and the screen's. */
export const refText = (ref: Pick<InvoiceRef, 'declaration' | 'item'>): string =>
  ref.item ? `${ref.declaration} · № ${ref.item}` : ref.declaration;
