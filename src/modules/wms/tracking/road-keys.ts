import { corridorCode } from './map-data';

/**
 * The roads the 3D map can draw, by name: one file each in
 * `public/sat/v1/road/`, the real carriageway from OpenStreetMap
 * (`docs/JONLI-XARITA.md`). The browser imports only the TYPE.
 *
 * `ROAD_LEG_POINTS` stays what the estimate walks on; these are only drawn.
 */
export const ROAD_KEYS = [
  'yw_ka',
  'gz_ka',
  'uch_ka',
  'yw_hor',
  'gz_hor',
  'uch_hor',
  'ka_tas',
  'ka_and',
  'hor_tas',
  'hor_and',
  'and_tas',
] as const;
export type RoadKey = (typeof ROAD_KEYS)[number];

const CHINA = ['yw', 'gz', 'uch'];
/** A code as the estimate reads it (`corridorCode`); both Tashkent warehouses stand on the same road. */
const place = (code: string) => corridorCode(code).toLowerCase().replace(/^tas\d$/, 'tas');

/** The road files between two warehouses, in order; null when nobody has drawn that road. */
export function roadsBetween(originCode: string, destCode: string): RoadKey[] | null {
  const from = place(originCode);
  const to = place(destCode);
  const direct = ROAD_KEYS.find((k) => k === `${from}_${to}`);
  if (direct) return [direct];
  // A truck booked through from China passes Kashgar — `routeFor`'s own rule.
  if (CHINA.includes(from) && (to === 'tas' || to === 'and')) {
    return [`${from}_ka` as RoadKey, `ka_${to}` as RoadKey];
  }
  return null;
}
