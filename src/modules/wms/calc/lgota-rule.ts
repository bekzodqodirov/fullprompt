import type { DutyMode } from './pricing';

/**
 * Which lgota rows speak about a code on a day — pure, so the workspace, the
 * dictionary screen and the server's own re-check read one sentence.
 */

export interface LgotaRow {
  id: string;
  codePrefix: string;
  exceptPrefixes: string[];
  /** The duty the act sets; null when it frees the VAT alone. */
  dutyPct: number | null;
  vatFree: boolean;
  goods: string | null;
  condition: string | null;
  act: string;
  actUrl: string | null;
  validFrom: string;
  /** The last day it covers; null = no end. */
  validTo: string | null;
  checked: boolean;
}

export interface LgotaView extends LgotaRow {
  /** `ended` rows are shown and never offered: a code that had a lgota last
   * month is exactly the one somebody still remembers as free. */
  state: 'active' | 'ending' | 'ended';
}

/** Cargo priced today clears customs weeks later — closer than this the end
 * date is a warning and not a detail. */
export const LGOTA_ENDING_DAYS = 45;
/** How long an ended row is still worth naming beside its code. */
export const LGOTA_ENDED_SHOWN_DAYS = 180;

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

export function lgotaCovers(row: Pick<LgotaRow, 'codePrefix' | 'exceptPrefixes'>, code: string): boolean {
  const clean = code.trim();
  return (
    clean !== '' &&
    clean.startsWith(row.codePrefix) &&
    !row.exceptPrefixes.some((except) => clean.startsWith(except))
  );
}

export function lgotaState(
  row: Pick<LgotaRow, 'validFrom' | 'validTo'>,
  day: string,
): LgotaView['state'] | null {
  if (row.validFrom > day) return null;
  if (row.validTo === null) return 'active';
  const left = dayNumber(row.validTo) - dayNumber(day);
  if (left < 0) return left >= -LGOTA_ENDED_SHOWN_DAYS ? 'ended' : null;
  return left <= LGOTA_ENDING_DAYS ? 'ending' : 'active';
}

/** In force first, then the most exact code, then the lowest duty. */
export function lgotasForCode(rows: readonly LgotaRow[], code: string, day: string): LgotaView[] {
  const views: LgotaView[] = [];
  for (const row of rows) {
    if (!lgotaCovers(row, code)) continue;
    const state = lgotaState(row, day);
    if (state) views.push({ ...row, state });
  }
  return views.sort(
    (a, b) =>
      Number(a.state === 'ended') - Number(b.state === 'ended') ||
      b.codePrefix.length - a.codePrefix.length ||
      (a.dutyPct ?? 100) - (b.dutyPct ?? 100) ||
      a.id.localeCompare(b.id),
  );
}

export interface LgotaGroupLaw {
  dutyFree: boolean;
  vatFree: boolean;
  dutyPct: number | null;
  dutyMode: DutyMode;
}

/** The block already charges no more than the act allows. */
export function lgotaInCalc(row: Pick<LgotaRow, 'dutyPct' | 'vatFree'>, group: LgotaGroupLaw): boolean {
  if (row.vatFree && !group.vatFree) return false;
  if (row.dutyPct === null || group.dutyFree) return true;
  return group.dutyMode === 'advalor' && group.dutyPct !== null && group.dutyPct <= row.dutyPct;
}

/**
 * What a press writes. A zero duty is the exemption TICK — it also drops the
 * additional duty of a missing certificate, which a typed 0 % would leave
 * standing; a lower duty is a plain percentage, and it says 'advalor' out loud
 * so that the book's «at least $3 a pair» does not survive under it.
 */
export function lgotaPatch(
  row: Pick<LgotaRow, 'dutyPct' | 'vatFree'>,
  group: LgotaGroupLaw,
): { dutyPct: number | null; dutyFree: boolean; vatFree: boolean; dutyMode?: 'advalor' } {
  const vatFree = group.vatFree || row.vatFree;
  if (row.dutyPct === null) return { dutyPct: group.dutyPct, dutyFree: group.dutyFree, vatFree };
  if (row.dutyPct === 0) return { dutyPct: group.dutyPct, dutyFree: true, vatFree };
  return { dutyPct: row.dutyPct, dutyFree: false, vatFree, dutyMode: 'advalor' };
}
