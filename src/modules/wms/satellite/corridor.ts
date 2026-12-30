import { ROAD_SKETCH } from '../tracking/road-sketch';
import type { Cell } from './cells';

/**
 * Is this cell on one of our roads?
 *
 * The route that draws a cell downloads tens of megabytes and keeps the result
 * for ever, so an address a customer's phone may put in a request must not be
 * able to ask for a picture of anywhere on earth. The roads are the list,
 * thinned to ~18 km — hence the reach, and more of it for `m`, whose centres
 * stand further off.
 */
const REACH_KM = { m: 60, n: 36 } as const;
const KM = 111.32;

export function onCorridor(cell: Pick<Cell, 'kind' | 'lon' | 'lat'>): boolean {
  const reach = REACH_KM[cell.kind];
  const kx = KM * Math.cos((cell.lat * Math.PI) / 180);
  for (const leg of Object.values(ROAD_SKETCH)) {
    for (let i = 1; i < leg.length; i += 1) {
      const ax = (leg[i - 1]![0] - cell.lon) * kx;
      const ay = (leg[i - 1]![1] - cell.lat) * KM;
      const bx = (leg[i]![0] - cell.lon) * kx;
      const by = (leg[i]![1] - cell.lat) * KM;
      const dx = bx - ax;
      const dy = by - ay;
      const len = dx * dx + dy * dy;
      const t = len > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0;
      if (Math.hypot(ax + t * dx, ay + t * dy) <= reach) return true;
    }
  }
  return false;
}
