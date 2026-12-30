import type { CabinetMapPlace } from '@/modules/wms/client-cabinet/map';
import type { RoadKey } from '@/modules/wms/tracking/road-keys';

/**
 * Where the truck stands on its real road. Pure: no three.js, no fetch.
 *
 * The estimate walks a coarse line and a phone reports a point beside the
 * carriageway, so the drawn lorry is put on the nearest place of the road —
 * unless that is too far to be the same place, and then there is a pin and no
 * close-up (`spot` null).
 */
export type LonLat = [number, number];
/** longitude, latitude, metres above the sea */
export type P3 = [number, number, number];
export type Roads = Record<RoadKey, { km: number; p: P3[] }>;
export interface PackedRoad {
  from: [number, number];
  steps: number[];
}

const KM = 111.32;
const LIVE_KM = 8;
const ESTIMATE_KM = 30;

export function unpackRoad(road: PackedRoad): LonLat[] {
  let [x, y] = road.from;
  const out: LonLat[] = [[x / 1e5, y / 1e5]];
  for (let i = 0; i < road.steps.length; i += 2) {
    x += road.steps[i]!;
    y += road.steps[i + 1]!;
    out.push([x / 1e5, y / 1e5]);
  }
  return out;
}

export function distanceKm(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const k = Math.cos((((a[1]! + b[1]!) / 2) * Math.PI) / 180);
  return Math.hypot((a[0]! - b[0]!) * k, a[1]! - b[1]!) * KM;
}

export interface Snap {
  /** Index of the road's point just behind. */
  i: number;
  lon: number;
  lat: number;
  offKm: number;
  /** Kilometres of road behind it. */
  atKm: number;
  totalKm: number;
}

export function snapTo(line: ArrayLike<number>[], point: ArrayLike<number>): Snap {
  const k = Math.cos((point[1]! * Math.PI) / 180);
  let best: Snap = {
    i: 0,
    lon: line[0]![0]!,
    lat: line[0]![1]!,
    offKm: Infinity,
    atKm: 0,
    totalKm: 0,
  };
  let run = 0;
  for (let i = 1; i < line.length; i += 1) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const dx = (b[0]! - a[0]!) * k;
    const dy = b[1]! - a[1]!;
    const len = dx * dx + dy * dy;
    const raw = len > 0 ? ((point[0]! - a[0]!) * k * dx + (point[1]! - a[1]!) * dy) / len : 0;
    const t = Math.min(1, Math.max(0, raw));
    const at: LonLat = [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t];
    const off = distanceKm(at, point);
    const step = distanceKm(a, b);
    if (off < best.offKm)
      best = { ...best, i: i - 1, lon: at[0], lat: at[1], offKm: off, atKm: run + step * t };
    run += step;
  }
  return { ...best, totalKm: run };
}

export interface Track {
  done: P3[];
  rest: P3[];
  /** Null when nothing places the truck: the road is drawn, no distance is claimed. */
  doneKm: number | null;
  leftKm: number | null;
  /** The road under the truck and the truck's place on it. */
  spot: { road: RoadKey; lon: number; lat: number } | null;
}

export function trackOf(
  place: Pick<CabinetMapPlace, 'track' | 'point' | 'live'>,
  roads: Roads,
): Track | null {
  const { track, point } = place;
  if (!track) return null;
  const past = track.past.flatMap((k) => roads[k].p);
  if (!point) {
    return {
      done: past,
      rest: track.now.flatMap((k) => roads[k].p),
      doneKm: null,
      leftKm: null,
      spot: null,
    };
  }
  const p: LonLat = [point.x, point.y];
  const snaps = track.now.map((k) => snapTo(roads[k].p, p));
  let n = 0;
  snaps.forEach((s, i) => {
    if (s.offKm < snaps[n]!.offKm) n = i;
  });
  const key = track.now[n]!;
  const snap = snaps[n]!;
  const line = roads[key].p;
  const here: P3 = [
    snap.lon,
    snap.lat,
    (line[snap.i]![2] + line[Math.min(line.length - 1, snap.i + 1)]![2]) / 2,
  ];
  const sum = (keys: RoadKey[]) => keys.reduce((km, k) => km + roads[k].km, 0);
  const share = snap.totalKm > 0 ? snap.atKm / snap.totalKm : 0;
  const near = snap.offKm <= (place.live ? LIVE_KM : ESTIMATE_KM);
  return {
    done: [
      ...past,
      ...track.now.slice(0, n).flatMap((k) => roads[k].p),
      ...line.slice(0, snap.i + 1),
      here,
    ],
    rest: [here, ...line.slice(snap.i + 1), ...track.now.slice(n + 1).flatMap((k) => roads[k].p)],
    doneKm:
      near && track.counted
        ? Math.round(sum(track.past) + sum(track.now.slice(0, n)) + roads[key].km * share)
        : null,
    leftKm:
      near && track.counted
        ? Math.round(roads[key].km * (1 - share) + sum(track.now.slice(n + 1)))
        : null,
    spot: near ? { road: key, lon: snap.lon, lat: snap.lat } : null,
  };
}

/** Metres between two points of the road drawn under the truck, and how far it reaches each way. */
export const ROAD_STEP = 10;
export const ROAD_REACH = 7000;

/**
 * The carriageway around the truck in metres from it (x east, z SOUTH), a
 * point every `ROAD_STEP`. Beyond the road's own end it runs on straight, so a
 * truck at its warehouse still stands on something.
 */
export function roadAround(
  line: LonLat[],
  spot: { lon: number; lat: number },
  kx: number,
  kz: number,
) {
  const pts = line.map(([lon, lat]) => [(lon - spot.lon) * kx, -(lat - spot.lat) * kz] as const);
  const snap = snapTo(line, [spot.lon, spot.lat]);
  const walk = (dir: 1 | -1) => {
    const out: [number, number][] = [[0, 0]];
    let at: readonly [number, number] = [0, 0];
    let i = dir > 0 ? snap.i + 1 : snap.i;
    let owed = ROAD_STEP;
    let last: [number, number] | null = null;
    while (out.length <= ROAD_REACH / ROAD_STEP) {
      const next = pts[i];
      if (!next) {
        const [ux, uz] = last ?? [dir, 0];
        const e = out[out.length - 1]!;
        out.push([e[0] + ux * ROAD_STEP, e[1] + uz * ROAD_STEP]);
        continue;
      }
      const d = Math.hypot(next[0] - at[0], next[1] - at[1]);
      if (d < 1e-6) {
        i += dir;
        continue;
      }
      last = [(next[0] - at[0]) / d, (next[1] - at[1]) / d];
      if (d < owed) {
        owed -= d;
        at = next;
        i += dir;
      } else {
        at = [at[0] + last[0] * owed, at[1] + last[1] * owed];
        out.push([at[0], at[1]]);
        owed = ROAD_STEP;
      }
    }
    return out;
  };
  const ahead = walk(1);
  const behind = walk(-1);
  return smoothLine([...behind.slice(1).reverse(), ...ahead], 1.6);
}

/** Gaussian along a line of numbers, the ends held. */
export function smoothLine<P extends number[]>(line: P[], sigma: number): P[] {
  const r = Math.ceil(sigma * 3);
  const w = Array.from({ length: 2 * r + 1 }, (_, i) =>
    Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)),
  );
  const total = w.reduce((a, b) => a + b, 0);
  return line.map((p, at) =>
    p.map((_, axis) => {
      let v = 0;
      for (let i = -r; i <= r; i += 1)
        v += w[i + r]! * line[Math.min(line.length - 1, Math.max(0, at + i))]![axis]!;
      return v / total;
    }),
  ) as P[];
}
