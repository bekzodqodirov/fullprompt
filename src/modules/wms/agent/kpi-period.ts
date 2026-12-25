import { addDays, mondayOf, tashkentDay } from '../../platform/time/tashkent';

/** The periods «AI ko'rsatkichlari» can be read over, in the page's order. */
export const KPI_PERIODS = ['bu-hafta', 'otgan-hafta', 'bu-oy', 'otgan-oy'] as const;
export type KpiPeriodKey = (typeof KPI_PERIODS)[number];

/** Pure: the address bar's word as Tashkent days, both ends inside; anything else is this month. */
export function kpiPeriod(raw: string | undefined, now: Date = new Date()): { key: KpiPeriodKey; dan: string; gacha: string } {
  const key = KPI_PERIODS.find((one) => one === raw) ?? 'bu-oy';
  const today = tashkentDay(now);
  const monday = mondayOf(today);
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastOfPrevious = addDays(monthStart, -1);
  switch (key) {
    case 'bu-hafta':
      return { key, dan: monday, gacha: today };
    case 'otgan-hafta':
      return { key, dan: addDays(monday, -7), gacha: addDays(monday, -1) };
    case 'bu-oy':
      return { key, dan: monthStart, gacha: today };
    case 'otgan-oy':
      return { key, dan: `${lastOfPrevious.slice(0, 7)}-01`, gacha: lastOfPrevious };
  }
}

/**
 * Pure: «v14 dan beri» — from the day the version first wrote, to today. The day is whole, so a version born in the
 * afternoon shares its first day with the one before it. A number that names no version it was handed is null.
 */
export function versionPeriod<V extends { id: number; firstSeenAt: Date }>(
  raw: string | undefined,
  versions: readonly V[],
  now: Date = new Date(),
): { version: V; dan: string; gacha: string } | null {
  const version = versions.find((one) => String(one.id) === raw);
  return version ? { version, dan: tashkentDay(version.firstSeenAt), gacha: tashkentDay(now) } : null;
}
