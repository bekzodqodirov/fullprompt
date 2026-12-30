import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  freeSlots,
  heroFirst,
  packLots,
  TRAILER,
  type PackLot,
} from '@/components/cabinet-3d/pack';
import {
  distanceKm,
  roadAround,
  ROAD_REACH,
  ROAD_STEP,
  snapTo,
  trackOf,
  unpackRoad,
  type PackedRoad,
  type Roads,
} from '@/components/cabinet-3d/track';
import { boxCmOf } from '@/modules/wms/client-cabinet/service';
import { ROAD_KEYS, roadsBetween } from '@/modules/wms/tracking/road-keys';
import { ROAD_SKETCH } from '@/modules/wms/tracking/road-sketch';
import { routeFor } from '@/modules/wms/tracking/map-data';

const SAT = join(process.cwd(), 'public/sat/v1');
const read = <T>(name: string) => JSON.parse(readFileSync(join(SAT, name), 'utf8')) as T;
const roads = read<Roads>('roads.json');

describe('the drawn roads', () => {
  it('every named road has its line, its file and its sketch, and they start and end together', () => {
    expect(Object.keys(roads).sort()).toEqual([...ROAD_KEYS].sort());
    for (const key of ROAD_KEYS) {
      const far = roads[key].p;
      const fine = unpackRoad(read<PackedRoad>(`road/${key}.json`));
      const sketch = ROAD_SKETCH[key];
      expect(distanceKm(far[0]!, fine[0]!), key).toBeLessThan(0.3);
      expect(distanceKm(far.at(-1)!, fine.at(-1)!), key).toBeLessThan(0.3);
      expect(distanceKm(far[0]!, sketch[0]!), key).toBeLessThan(12);
      expect(distanceKm(far.at(-1)!, sketch.at(-1)!), key).toBeLessThan(12);
      const long = fine.reduce((s, p, i) => (i ? s + distanceKm(fine[i - 1]!, p) : 0), 0);
      expect(
        Math.abs(long / roads[key].km - 1),
        `${key}: ${long} against ${roads[key].km}`,
      ).toBeLessThan(0.02);
    }
  });

  it('has a road for every pair of warehouses the estimate can walk', () => {
    const codes = ['YW', 'GZ', 'UCH', 'KA', 'HOR', 'AND', 'TAS', 'TAS2'];
    let walked = 0;
    for (const from of codes) {
      for (const to of codes) {
        if (from === to || !routeFor(from, to)) continue;
        // A road back into China is estimated by nobody and drawn by nobody.
        const drawn = roadsBetween(from, to);
        if (!drawn) continue;
        walked += 1;
        expect(drawn.length).toBeGreaterThan(0);
      }
    }
    expect(walked).toBeGreaterThanOrEqual(10);
    expect(roadsBetween('YW', 'TAS2')).toEqual(['yw_ka', 'ka_tas']);
    expect(roadsBetween('HOR', 'AND')).toEqual(['hor_and']);
    expect(roadsBetween('TAS', 'YW')).toBeNull();
    // The owner's own spellings, as the estimate reads them.
    expect(roadsBetween('HOR', 'TASH')).toEqual(['hor_tas']);
    expect(roadsBetween('KAS', 'TAS')).toEqual(['ka_tas']);
  });

  it('ships every picture the ground asks for', () => {
    for (const name of ['base', 'r75_36', 'r60_26', 'r120_41', 'r100_21', 'r115_21']) {
      expect(existsSync(join(SAT, `${name}.webp`)), name).toBe(true);
      expect(existsSync(join(SAT, `${name}.png`)), name).toBe(true);
    }
    const listed = read<string[]>('houses/index.json').length;
    expect(readdirSync(join(SAT, 'houses')).length).toBe(listed + 1);
  });
});

describe('where the truck stands on its road', () => {
  const at = (key: 'ka_tas' | 'yw_ka', share: number) => {
    const p = roads[key].p[Math.round((roads[key].p.length - 1) * share)]!;
    return { x: p[0], y: p[1] };
  };
  const track = { past: ['yw_ka' as const], now: ['ka_tas' as const], moving: true, counted: true };

  it('splits the line at the truck and counts the road behind and ahead', () => {
    const t = trackOf({ track, point: at('ka_tas', 0.5), live: false }, roads)!;
    expect(t.spot?.road).toBe('ka_tas');
    expect(t.done.at(-1)).toEqual(t.rest[0]);
    expect(t.done[0]).toEqual(roads.yw_ka.p[0]);
    expect(t.doneKm! + t.leftKm!).toBeCloseTo(roads.yw_ka.km + roads.ka_tas.km, -1);
    expect(t.doneKm!).toBeGreaterThan(roads.yw_ka.km);
  });

  it('picks the leg it is on for a truck booked through', () => {
    const through = {
      past: [],
      now: ['yw_ka' as const, 'ka_tas' as const],
      moving: true,
      counted: true,
    };
    const t = trackOf({ track: through, point: at('yw_ka', 0.3), live: true }, roads)!;
    expect(t.spot?.road).toBe('yw_ka');
    expect(t.leftKm!).toBeGreaterThan(roads.ka_tas.km);
  });

  it('claims no distance and offers no close-up for a phone far from the road', () => {
    const p = at('ka_tas', 0.5);
    const off = trackOf({ track, point: { x: p.x + 0.15, y: p.y }, live: true }, roads)!;
    expect(off.spot).toBeNull();
    expect(off.doneKm).toBeNull();
    // An estimate is allowed further off: it walks a coarser line.
    expect(
      trackOf({ track, point: { x: p.x + 0.15, y: p.y }, live: false }, roads)!.spot,
    ).not.toBeNull();
  });

  it('counts no kilometres for a truck past its schedule, and still shows its place', () => {
    const late = { ...track, counted: false };
    const t = trackOf({ track: late, point: at('ka_tas', 0.5), live: false }, roads)!;
    expect(t.spot).not.toBeNull();
    expect([t.doneKm, t.leftKm]).toEqual([null, null]);
  });

  it('draws the road of a truck nobody can place, and says no number', () => {
    const t = trackOf({ track, point: null, live: false }, roads)!;
    expect(t.rest.length).toBeGreaterThan(10);
    expect([t.spot, t.doneKm, t.leftKm]).toEqual([null, null, null]);
    expect(trackOf({ track: null, point: { x: 70, y: 41 }, live: true }, roads)).toBeNull();
  });

  it('walks the carriageway in even steps, straight on past its end', () => {
    const fine = unpackRoad(read<PackedRoad>('road/ka_tas.json'));
    const kz = 111_320;
    for (const point of [fine[0]!, fine[2000]!, fine.at(-1)!]) {
      const s = snapTo(fine, point);
      const kx = kz * Math.cos((s.lat * Math.PI) / 180);
      const line = roadAround(fine, s, kx, kz);
      expect(line.length).toBe((2 * ROAD_REACH) / ROAD_STEP + 1);
      expect(Math.hypot(...line[(line.length - 1) / 2]!)).toBeLessThan(12);
      for (let i = 1; i < line.length; i += 1) {
        expect(
          Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]),
        ).toBeLessThan(11);
      }
    }
  });
});

describe('the cargo in the trailer', () => {
  const lot = (over: Partial<PackLot>): PackLot => ({
    id: 'a',
    n: 24,
    cm: [60, 50, 47],
    m3: 3.4,
    ...over,
  });

  it('draws every carton of an ordinary lot, inside the trailer', () => {
    const lots = [
      lot({}),
      lot({ id: 'b', n: 130, cm: null, m3: 14.3 }),
      lot({ id: 'c', n: 1, cm: [40, 30, 20] }),
    ];
    const blocks = packLots(lots);
    expect(blocks.map((b) => b.n).sort((x, y) => x - y)).toEqual([1, 24, 130]);
    let end = -Infinity;
    for (const b of blocks) {
      expect(b.x0).toBeGreaterThanOrEqual(Math.max(TRAILER.from - 1e-6, end));
      end = b.x0 + b.nx * b.size[0];
      expect(end).toBeLessThanOrEqual(TRAILER.to + 0.2);
      expect(b.ny * b.size[1]).toBeLessThanOrEqual(TRAILER.height + 1e-6);
      expect(b.nz * b.size[2]).toBeLessThanOrEqual(TRAILER.width + 1e-6);
      expect(b.nx * b.ny * b.nz).toBeGreaterThanOrEqual(b.n);
    }
  });

  it('survives what the warehouse really types', () => {
    for (const odd of [
      lot({ n: 9000 }),
      lot({ n: 3, cm: [1200, 300, 300] }),
      lot({ n: 5, cm: null, m3: 0 }),
      lot({ n: 2, cm: [1, 1, 1] }),
    ]) {
      const [b] = packLots([odd]);
      expect(b!.n).toBeGreaterThan(0);
      expect(b!.size.every((v) => Number.isFinite(v) && v > 0)).toBe(true);
    }
    expect(packLots([])).toEqual([]);
    expect(packLots([lot({ n: 0 })])).toEqual([]);
  });

  it('shows a measured carton close up before a bigger unmeasured lot', () => {
    const sorted = [lot({ id: 'big', n: 900, cm: null }), lot({ id: 'small', n: 2 })].sort(
      heroFirst,
    );
    expect(sorted[0]!.id).toBe('small');
  });

  it('leaves the rest of the trailer to others without touching the customer’s', () => {
    for (const s of freeSlots(-1.2, 1.2)) {
      expect(s.x1).toBeGreaterThan(s.x0);
      expect(s.x1 < -1.2 || s.x0 > 1.2).toBe(true);
    }
    expect(freeSlots(TRAILER.from, TRAILER.to)).toEqual([]);
  });

  it('a carton size is the warehouse’s own or nothing', () => {
    const typed = { dimsMode: 'uniform', boxLengthCm: 60, boxWidthCm: 50, boxHeightCm: 47 };
    expect(boxCmOf(typed)).toEqual([60, 50, 47]);
    expect(boxCmOf({ ...typed, dimsMode: 'mixed' })).toBeNull();
    expect(boxCmOf({ ...typed, boxHeightCm: null })).toBeNull();
  });
});

describe('the cabinet’s first load', () => {
  it('carries no three.js: its screens reach the scenes only through import()', () => {
    const root = join(process.cwd(), 'src/components');
    const seen = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)) {
        const from = m[1]!;
        expect(from.startsWith('three'), `${file} imports ${from}`).toBe(false);
        if (!from.startsWith('.')) continue;
        const next = ['.ts', '.tsx']
          .map((e) => join(file, '..', from + e))
          .find((f) => existsSync(f));
        if (next) walk(next);
      }
    };
    walk(join(root, 'cabinet-app.tsx'));
    expect([...seen].some((f) => f.endsWith('cabinet-live-map.tsx'))).toBe(true);
    expect([...seen].some((f) => f.endsWith('cabinet-3d/base.ts'))).toBe(true);
  });
});
