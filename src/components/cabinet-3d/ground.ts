import { clamp, mix, SAT, smooth } from './kit';
import type { House } from './roadside';
import { Heights, type Sheet } from './terrain';
import { ROAD_STEP, smoothLine } from './track';

/** Half the side of the square of ground a truck stands in, in metres, and its grid. */
export const LOCAL_HALF = 1200;
const SIDE = 385;

export interface RoadPoint {
  x: number;
  y: number;
  z: number;
  /** Unit direction of travel, and the climb along it. */
  dx: number;
  dz: number;
  dy: number;
}

export interface LocalGround {
  heights: Heights;
  at: (x: number, z: number) => number;
  /** A point `s` metres along the road from the truck, `off` metres to its right. */
  onRoad: (s: number, off?: number) => RoadPoint;
  /** The road's points as drawn from a distance: x, y, z. */
  line: [number, number, number][];
}

/** Catmull-Rom over the cell's 56 m heights: straight edges between them read as folded paper from a lorry's height. */
function sampleSmooth(h: Heights, lon: number, lat: number): number {
  const x = clamp(((lon - h.b[0]) / (h.b[2] - h.b[0])) * (h.w - 1), 1, h.w - 2.001);
  const y = clamp(((h.b[3] - lat) / (h.b[3] - h.b[1])) * (h.h - 1), 1, h.h - 2.001);
  const i = Math.floor(x);
  const j = Math.floor(y);
  const spline = (a: number, b: number, c: number, d: number, t: number) =>
    b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  const row = (r: number) => {
    const k = r * h.w + i;
    return spline(h.v[k - 1]!, h.v[k]!, h.v[k + 1]!, h.v[k + 2]!, x - i);
  };
  return spline(row(j - 1), row(j), row(j + 1), row(j + 2), y - j);
}

/**
 * The square around the truck with its slope cut back to the road. The road's
 * own height is the smoothed ground under it, so it never climbs a boulder.
 */
export function cutToRoad(
  road: [number, number][],
  sheet: Sheet,
  under: Heights,
  elevation: (lon: number, lat: number) => number,
): LocalGround {
  const raw = road.map(([x, z]): [number] => {
    const lon = sheet.lonAt(x);
    const lat = sheet.latAt(z);
    return [under.has(lon, lat) ? sampleSmooth(under, lon, lat) : elevation(lon, lat)];
  });
  const level = smoothLine(raw, 9);
  const line = road.map(([x, z], i): [number, number, number] => [x, level[i]![0], z]);
  const mid = (line.length - 1) / 2;
  const point = (i: number) => line[clamp(Math.round(i), 0, line.length - 1)]!;

  const onRoad = (s: number, off = 0): RoadPoint => {
    const u = clamp(s / ROAD_STEP + mid, 0, line.length - 1.001);
    const i = Math.floor(u);
    const f = u - i;
    const a = point(i);
    const b = point(i + 1);
    const slope = (k: number) => {
      const p = point(k - 1);
      const n = point(k + 1);
      return [n[0] - p[0], n[1] - p[1], n[2] - p[2]] as const;
    };
    const ta = slope(i);
    const tb = slope(i + 1);
    const dx = mix(ta[0], tb[0], f);
    const dz = mix(ta[2], tb[2], f);
    const len = Math.hypot(dx, dz) || 1;
    return {
      x: mix(a[0], b[0], f) - (dz / len) * off,
      y: mix(a[1], b[1], f),
      z: mix(a[2], b[2], f) + (dx / len) * off,
      dx: dx / len,
      dz: dz / len,
      dy: mix(ta[1], tb[1], f) / len,
    };
  };

  const v = new Float32Array(SIDE * SIDE);
  const cell = (2 * LOCAL_HALF) / (SIDE - 1);
  for (let j = 0; j < SIDE; j += 1) {
    for (let i = 0; i < SIDE; i += 1) {
      v[j * SIDE + i] = sampleSmooth(
        under,
        sheet.lonAt(-LOCAL_HALF + i * cell),
        sheet.latAt(-LOCAL_HALF + j * cell),
      );
    }
  }
  // Nearest road point of every grid point within the cutting.
  const REACH = 74;
  const away = new Float32Array(SIDE * SIDE).fill(Infinity);
  const at = new Float32Array(SIDE * SIDE);
  const r = Math.ceil(REACH / cell);
  const half = (line.length - 1) / 2;
  for (let s = -half * ROAD_STEP; s <= half * ROAD_STEP; s += 4) {
    const q = onRoad(s);
    if (Math.abs(q.x) > LOCAL_HALF + REACH || Math.abs(q.z) > LOCAL_HALF + REACH) continue;
    const ci = Math.round((q.x + LOCAL_HALF) / cell);
    const cj = Math.round((q.z + LOCAL_HALF) / cell);
    for (let j = Math.max(0, cj - r); j <= Math.min(SIDE - 1, cj + r); j += 1) {
      for (let i = Math.max(0, ci - r); i <= Math.min(SIDE - 1, ci + r); i += 1) {
        const d = Math.hypot(-LOCAL_HALF + i * cell - q.x, -LOCAL_HALF + j * cell - q.z);
        const k = j * SIDE + i;
        if (d < away[k]!) {
          away[k] = d;
          at[k] = q.y;
        }
      }
    }
  }
  for (let k = 0; k < v.length; k += 1) {
    const w = 1 - smooth(14, REACH, away[k]!);
    if (w > 0) v[k] = mix(v[k]!, at[k]! - 0.25, w);
  }
  const heights = new Heights(
    [
      sheet.lonAt(-LOCAL_HALF),
      sheet.latAt(LOCAL_HALF),
      sheet.lonAt(LOCAL_HALF),
      sheet.latAt(-LOCAL_HALF),
    ],
    SIDE,
    SIDE,
    v,
  );
  return { heights, line, onRoad, at: (x, z) => heights.at(sheet.lonAt(x), sheet.latAt(z)) };
}

/**
 * The straightest hundred metres near the truck. Its place is known to a few
 * hundred metres at best, and a lorry bent across a hairpin looks broken.
 */
export function straightNear(ground: Pick<LocalGround, 'onRoad'>, within = 420): number {
  let best = 0;
  let least = Infinity;
  for (let s = -within; s <= within; s += 20) {
    let turn = Math.abs(s) / 6000;
    for (let d = -60; d < 60; d += 20) {
      const a = ground.onRoad(s + d);
      const b = ground.onRoad(s + d + 20);
      turn += Math.abs(a.dx * b.dz - a.dz * b.dx) + Math.abs(a.dy - b.dy) * 0.5;
    }
    if (turn < least) {
      least = turn;
      best = s;
    }
  }
  return best;
}

let index: Promise<Set<string>> | null = null;

/** The real houses within reach of the truck — OpenStreetMap's, along the Central Asian roads only. */
export async function housesNear(sheet: Sheet): Promise<House[]> {
  index ??= fetch(`${SAT}houses/index.json`)
    .then((r) => r.json() as Promise<string[]>)
    .then((l) => new Set(l));
  const known = await index.catch(() => {
    index = null;
    return new Set<string>();
  });
  const tile = (v: number) => Math.floor(v * 10 + 1e-9);
  const names = new Set<string>();
  for (const x of [-LOCAL_HALF, LOCAL_HALF]) {
    for (const z of [-LOCAL_HALF, LOCAL_HALF])
      names.add(`${tile(sheet.lonAt(x))}_${tile(sheet.latAt(z))}`);
  }
  const lists = await Promise.all(
    [...names]
      .filter((n) => known.has(n))
      .map(async (name) => {
        const [tx, ty] = name.split('_').map(Number) as [number, number];
        // Per house: 1e-5° east and north of the tile's corner, length, width, degrees.
        const v = (await fetch(`${SAT}houses/${name}.json`).then((r) => r.json())) as number[];
        const out: House[] = [];
        for (let i = 0; i < v.length; i += 5) {
          out.push({
            x: sheet.x(tx / 10 + v[i]! / 1e5),
            z: sheet.z(ty / 10 + v[i + 1]! / 1e5),
            long: v[i + 2]!,
            wide: v[i + 3]!,
            turn: (v[i + 4]! * Math.PI) / 180,
          });
        }
        return out;
      }),
  ).catch(() => []);
  return lists.flat().filter((h) => Math.abs(h.x) < LOCAL_HALF && Math.abs(h.z) < LOCAL_HALF);
}
