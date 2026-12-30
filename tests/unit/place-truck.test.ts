import { describe, expect, it } from 'vitest';
import { chordDeg, cumulativeLengths, type RoutePoint } from '@/modules/wms/tracking/engine';
import { checkpointsFor, gateYard, placeDated, placeTruck, scheduleEstimate, type PlacementFix } from '@/modules/wms/tracking/eta';
import { corridorCode, routeFor, WAREHOUSE_POINTS, YARD_POINTS } from '@/modules/wms/tracking/map-data';
import {
  LEG_ZONE,
  zoneOfGenericRoad,
  zoneOfRoute,
  zoneOfWarehouse,
} from '@/modules/wms/tracking/place';

/**
 * Where a truck is (docs/PARTIYA-DOSKASI.md §2): the schedule walked from the
 * NEWEST evidence — the departure, the logist's pin, or the driver's fix.
 *
 * The oracles are the road's own geometry (`cumulativeLengths` over
 * `routeFor`'s points, measured here, not read back from the function under
 * test) and literal numbers where the point is the switch from days to
 * distance (#166: a test comparing the engine to itself cannot see 4a).
 */

const HOUR = 3_600_000;
const NOW = new Date('2026-08-27T04:00:00.000Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
const KA_TAS = { originCode: 'KA', destCode: 'TAS1', originCountry: 'CN', destCountry: 'UZ' };
const HOR_TAS = { originCode: 'HOR', destCode: 'TAS1', originCountry: 'CN', destCountry: 'UZ' };
const fixAt = (p: RoutePoint, hoursAgo: number, source = 'device', gateSinceH: number | null = null): PlacementFix => ({
  lat: p.y,
  lon: p.x,
  recordedAt: ago(hoursAgo),
  source,
  gateSince: gateSinceH === null ? null : ago(gateSinceH),
});
/** A point `deg` from `from` towards `to`. */
const toward = (from: RoutePoint, to: RoutePoint, deg: number): RoutePoint => {
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: from.x + ((to.x - from.x) / len) * deg, y: from.y + ((to.y - from.y) / len) * deg };
};

const kaTas = routeFor('KA', 'TAS1')!;
const kaCum = cumulativeLengths(kaTas.points);
const kaTotal = kaCum[kaCum.length - 1]!;
const kaPost = kaTas.segments.find((s) => s.key === 'border_wait')!.span[0];

describe('the place vocabulary', () => {
  it('a warehouse is placed by its type and country, never its code', () => {
    expect(zoneOfWarehouse('CN', 'hub')).toBe('border');
    expect(zoneOfWarehouse(' cn ', 'origin')).toBe('cn');
    expect(zoneOfWarehouse('UZ', 'distribution')).toBe('uz');
    expect(zoneOfWarehouse('KZ', 'hub')).toBeNull();
    expect(zoneOfWarehouse(null, null)).toBeNull();
  });

  it('the road from the border hub to the post is «at the border»', () => {
    // As `cn` a Horgos truck read Chegara → Xitoy ichida → Chegarada.
    expect(LEG_ZONE.to_border).toBe('border');
    expect(LEG_ZONE.border_wait).toBe('border');
    expect(LEG_ZONE.uz_queue).toBe('border');
    expect(LEG_ZONE.kg).toBe('transit');
    expect(LEG_ZONE.kz).toBe('transit');
    expect(LEG_ZONE.cn_transit).toBe('cn');
    expect(LEG_ZONE.uz).toBe('uz');
  });

  it('a generic road is placed by its two ends, a road by its one place', () => {
    expect(zoneOfGenericRoad('CN', 'CN')).toBe('cn');
    expect(zoneOfGenericRoad('UZ', 'uz')).toBe('uz');
    expect(zoneOfGenericRoad('UZ', 'CN')).toBeNull();
    expect(zoneOfRoute(routeFor('YW', 'KA')!)).toBe('cn');
    expect(zoneOfRoute(kaTas)).toBeNull();
  });
});

describe('the road % is the LENGTH behind the truck (4a)', () => {
  it('Yiwu → Tashkent three days out reads 39 %, where the days read 24 %', () => {
    // The literal anchor of the switch: 72 h of a 296 h schedule is 24 %,
    // and the Chinese road is long and fast, so the truck is 39 % along it.
    const place = placeTruck({ originCode: 'YW', destCode: 'TAS1', originCountry: 'CN', destCountry: 'UZ', departedAt: ago(72), checkpoint: null }, {}, NOW);
    expect(Math.round(place.progress! * 100)).toBe(39);
    expect(place.zone).toBe('cn');
    expect(place.source).toBe('schedule');
    // The schedule's own estimate is the same walk.
    expect(scheduleEstimate('YW', 'TAS1', ago(72), null, {}, NOW)!.est.progress).toBe(place.progress);
  });

  it('a truck in the queue keeps its % for the whole wait — the road up to the post', () => {
    const early = placeTruck({ ...KA_TAS, departedAt: ago(30), checkpoint: null }, {}, NOW);
    const late = placeTruck({ ...KA_TAS, departedAt: ago(60), checkpoint: null }, {}, NOW);
    expect(early.segKey).toBe('border_wait');
    expect(late.segKey).toBe('border_wait');
    expect(early.zone).toBe('border');
    expect(early.progress).toBeCloseTo(kaCum[kaPost]! / kaTotal, 10);
    expect(late.progress).toBeCloseTo(kaCum[kaPost]! / kaTotal, 10);
  });
});

describe('a fix places the truck (5a)', () => {
  const kg = kaTas.segments.find((s) => s.key === 'kg')!;
  const mid = Math.floor((kg.span[0] + kg.span[1]) / 2);

  it('on its leg, at its own point, dated by the fix', () => {
    const place = placeTruck(
      { ...KA_TAS, departedAt: ago(100), checkpoint: null, fix: fixAt(kaTas.points[mid]!, 1) },
      {},
      NOW,
    );
    expect(place.segKey).toBe('kg');
    expect(place.zone).toBe('transit');
    expect(place.source).toBe('gps');
    expect(place.fresh).toBe(true);
    expect(place.evidenceAt).toBe(ago(1).toISOString());
    // The fix's own share of the road, walked on one hour.
    expect(place.progress!).toBeGreaterThanOrEqual(kaCum[mid]! / kaTotal);
    expect(place.progress!).toBeLessThan(kaCum[mid]! / kaTotal + 0.02);
    // Fresh: the dot is the fix (on the road), not the walk.
    expect(place.point).toEqual(kaTas.points[mid]);
  });

  it('near the post on the road leading to it, it is IN the queue — Irkeshtam too', () => {
    const near = toward(kaTas.points[kaPost]!, kaTas.points[kaPost - 1]!, 0.02);
    const place = placeTruck(
      { ...KA_TAS, departedAt: ago(13), checkpoint: null, fix: fixAt(near, 0.5) },
      {},
      NOW,
    );
    expect(place.segKey).toBe('border_wait');
    expect(place.zone).toBe('border');
    // The schedule would reach the post 5 h from now, so the truck entered
    // at the fix: the whole wait (24-72 h, half an hour stood) plus the two
    // legs after it (36-48 h each) — the slowest end is the longest wait
    // LESS what it stood, 71.5 + 48 + 48 h.
    expect(place.remainingHours).toEqual([96, 168]);
  });

  it('just past the post it is on the next leg — a truck past Yallama is in Uzbekistan', () => {
    const hor = routeFor('HOR', 'TAS1')!;
    const yal = hor.segments.find((s) => s.key === 'uz_queue')!.span[0];
    const past = toward(hor.points[yal]!, hor.points[yal + 1]!, 0.02);
    expect(chordDeg(past, hor.points[yal]!)).toBeLessThan(0.05);
    const place = placeTruck({ ...HOR_TAS, departedAt: ago(150), checkpoint: null, fix: fixAt(past, 1) }, {}, NOW);
    expect(place.segKey).toBe('uz');
    expect(place.zone).toBe('uz');

    // The same distance on the Kazakh side is the queue — entered at the fix:
    // the walk from the departure would cross HELD Horgos at its typical
    // 72 h, which the hold says it never does (docs/XORGOS-NAVBAT.md §2.1),
    // so it dates nothing beyond it.
    const approach = toward(hor.points[yal]!, hor.points[yal - 1]!, 0.02);
    const queued = placeTruck({ ...HOR_TAS, departedAt: ago(150), checkpoint: null, fix: fixAt(approach, 1) }, {}, NOW);
    expect(queued.segKey).toBe('uz_queue');
    expect(queued.zone).toBe('border');
    // Stood 1 h of a 72-96 h queue: 71-95 h more (the wait given LESS what it
    // stood, §2.2), then Yallama → Tashkent's 2-6 h. Before the hold it read
    // [29, 50] off a walk that had counted Horgos as crossed.
    expect(queued.remainingHours).toEqual([73, 101]);
  });

  it('a stale fix still anchors: the truck walks on from it, it does not jump back', () => {
    const start = kaTas.points[kg.span[0] + 4]!;
    const withFix = placeTruck({ ...KA_TAS, departedAt: ago(200), checkpoint: null, fix: fixAt(start, 30) }, {}, NOW);
    const without = placeTruck({ ...KA_TAS, departedAt: ago(200), checkpoint: null }, {}, NOW);
    // Departure alone: 200 h is past the whole schedule.
    expect(without.overdue).toBe(true);
    // Seen in Kyrgyzstan 30 h ago: still in Kyrgyzstan, walking, with a date.
    expect(withFix.overdue).toBe(false);
    expect(withFix.segKey).toBe('kg');
    expect(withFix.fresh).toBe(false);
    expect(withFix.source).toBe('gps');
    expect(withFix.remainingHours).not.toBeNull();
    // Not fresh: the dot is the walk's, ahead of the old fix.
    expect(withFix.point).not.toEqual(start);
  });

  it('a fix from before the departure, a coarse one off the road, places nothing', () => {
    const fromYard = placeTruck(
      { ...KA_TAS, departedAt: ago(10), checkpoint: null, fix: fixAt(kaTas.points[mid]!, 11) },
      {},
      NOW,
    );
    expect(fromYard.source).toBe('schedule');
    const offRoad = placeTruck(
      { ...KA_TAS, departedAt: ago(10), checkpoint: null, fix: fixAt({ x: 80, y: 45 }, 1) },
      {},
      NOW,
    );
    expect(offRoad.source).toBe('schedule');
  });
});

describe('the newest evidence wins', () => {
  const kg = kaTas.segments.find((s) => s.key === 'kg')!;
  const late = kaTas.points[kg.span[1] - 3]!;

  it('a pin newer than the fix on a LATER leg moves the truck on', () => {
    const toBorder = kaTas.points[4]!;
    const place = placeTruck(
      {
        ...KA_TAS,
        departedAt: ago(60),
        checkpoint: { key: 'in_kg', at: ago(2).toISOString() },
        fix: fixAt(toBorder, 10),
      },
      {},
      NOW,
    );
    expect(place.source).toBe('pin');
    expect(place.segKey).toBe('kg');
  });

  it('a pin newer than the fix on the fix\'s OWN leg keeps the fix — «in Kyrgyzstan» is not its start', () => {
    const pinned = placeTruck(
      {
        ...KA_TAS,
        departedAt: ago(120),
        checkpoint: { key: 'in_kg', at: ago(2).toISOString() },
        fix: fixAt(late, 3),
      },
      {},
      NOW,
    );
    expect(pinned.source).toBe('gps');
    expect(pinned.progress!).toBeGreaterThanOrEqual(kaCum[kg.span[1] - 3]! / kaTotal);
  });

  it('a fix newer than the pin wins', () => {
    const place = placeTruck(
      {
        ...KA_TAS,
        departedAt: ago(120),
        checkpoint: { key: 'at_border', at: ago(40).toISOString() },
        fix: fixAt(late, 1),
      },
      {},
      NOW,
    );
    expect(place.source).toBe('gps');
    expect(place.segKey).toBe('kg');
  });
});

describe('overdue: where the newest evidence last put it', () => {
  it('nothing but the departure: the road\'s one place, or its last leg — and no %', () => {
    const china = placeTruck({ originCode: 'YW', destCode: 'KA', originCountry: 'CN', destCountry: 'CN', departedAt: ago(400), checkpoint: null }, {}, NOW);
    expect(china.overdue).toBe(true);
    expect(china.zone).toBe('cn');
    expect(china.progress).toBeNull();
    expect(china.remainingHours).toBeNull();
    const across = placeTruck({ ...KA_TAS, departedAt: ago(400), checkpoint: null }, {}, NOW);
    expect(across).toMatchObject({ zone: 'uz', segKey: 'uz', progress: null, remainingHours: null });
  });

  it('a pin: its leg, at the start of it', () => {
    const place = placeTruck(
      { ...KA_TAS, departedAt: ago(400), checkpoint: { key: 'at_border', at: ago(300).toISOString() } },
      {},
      NOW,
    );
    expect(place.overdue).toBe(true);
    expect(place.segKey).toBe('border_wait');
    expect(place.zone).toBe('border');
    expect(place.progress).toBeCloseTo(kaCum[kaPost]! / kaTotal, 10);
    expect(place.point).toEqual(kaTas.points[kaPost]);
  });
});

describe('no road to walk', () => {
  it('a generic road is still somewhere when its ends agree, and a pin says Uzbekistan', () => {
    const china = placeTruck({ originCode: 'YW', destCode: 'GZ', originCountry: 'CN', destCountry: 'CN', departedAt: ago(10), checkpoint: null }, {}, NOW);
    expect(china.route).toBeNull();
    expect(china.zone).toBe('cn');
    expect(china.progress).toBeNull();
    const pinned = placeTruck(
      { originCode: 'TAS1', destCode: 'AND', originCountry: 'UZ', destCountry: 'UZ', departedAt: ago(10), checkpoint: { key: 'in_uz', at: ago(1).toISOString() } },
      {},
      NOW,
    );
    expect(pinned.segKey).toBe('uz');
    expect(pinned.source).toBe('pin');
    const unknown = placeTruck({ originCode: 'QOQ', destCode: 'NAM', originCountry: null, destCountry: null, departedAt: ago(10), checkpoint: null }, {}, NOW);
    expect(unknown.zone).toBeNull();
    expect(unknown.source).toBeNull();
  });
});

/**
 * The fixes' own review (2026-10-20). Each case is a literal scenario the
 * verifiers measured against the shipped code, and each asserts the place
 * the BUSINESS reads — the leg, overdue or not — never the engine against
 * itself.
 */
describe('a queue the fix disproves is counted from the fix — the Kashgar road; a HELD queue is never disproved', () => {
  it('Irkeshtam: 78 h out, the phone in the queue — still at the border, the whole wait ahead', () => {
    // The schedule had the truck enter 60 h ago and cross 12 h ago (24-72 h,
    // mid 48); the phone, half an hour ago, says it is still in the queue.
    const near = toward(kaTas.points[kaPost]!, kaTas.points[kaPost - 1]!, 0.02);
    const place = placeTruck({ ...KA_TAS, departedAt: ago(78), checkpoint: null, fix: fixAt(near, 0.5) }, {}, NOW);
    expect(place.segKey).toBe('border_wait');
    expect(place.zone).toBe('border');
    // Entered at the fix: the queue less the half-hour stood, then kg and uz.
    expect(place.remainingHours).toEqual([96, 168]);
  });

  // Horgos and Yallama HOLD (the owner's 1a, 2026-11-08): the walk never
  // leaves them by time, so a phone that still sees the truck at the post
  // disproves nothing, and the queue is counted from the walk's arrival. These
  // two read «not overdue» before the hold — the fix restarted the clock on
  // every report, so a truck phoning from the queue could never be late.
  it('Khorgos, the phone in the queue 168 h after the walk put it there: held, and late (2a)', () => {
    const hor = routeFor('HOR', 'TAS1')!;
    const post = hor.segments.find((s) => s.key === 'border_wait')!.span[0];
    const near = toward(hor.points[post]!, hor.points[post - 1]!, 0.02);
    // 2 h to the post; 168 h stood against a longest wait of 84 h.
    const place = placeTruck({ ...HOR_TAS, departedAt: ago(170), checkpoint: null, fix: fixAt(near, 0.5) }, {}, NOW);
    expect(place.segKey).toBe('border_wait');
    expect(place.queue).toMatchObject({ post: 'khorgos', late: true });
    expect(place.overdue).toBe(true);
  });

  it('Yallama, the phone first seen in the queue: held from the fix — the walk dates nothing across Horgos', () => {
    const hor = routeFor('HOR', 'TAS1')!;
    const yal = hor.segments.find((s) => s.key === 'uz_queue')!.span[0];
    const approach = toward(hor.points[yal]!, hor.points[yal - 1]!, 0.02);
    // The walk from the departure would say 2 + 72 + 24 h to Yallama, i.e.
    // 182 h in it and late — but it walks through HELD Horgos, which the
    // hold says is never left by time (the design's judge, its blocker). One
    // fix cannot say how long it has stood; the phone's history can
    // (`queueSince`, queue-hold.test.ts).
    const place = placeTruck({ ...HOR_TAS, departedAt: ago(280), checkpoint: null, fix: fixAt(approach, 1) }, {}, NOW);
    expect(place.segKey).toBe('uz_queue');
    expect(place.queue).toMatchObject({ post: 'yallama', late: false });
    expect(place.queue!.stoodHours).toBeCloseTo(1, 9);
  });
});

describe('an older fix under a newer pin on the same leg', () => {
  it('the phone went quiet 100 h ago in the Irkeshtam queue, the logist pressed «Chegarada» 2 h ago: at the border', () => {
    const near = toward(kaTas.points[kaPost]!, kaTas.points[kaPost - 1]!, 0.02);
    const place = placeTruck(
      {
        ...KA_TAS,
        departedAt: ago(120),
        checkpoint: { key: 'at_border', at: ago(2).toISOString() },
        fix: fixAt(near, 100),
      },
      {},
      NOW,
    );
    // Walked from the fix the truck crossed days ago; the press says no.
    expect(place.segKey).toBe('border_wait');
    expect(place.source).toBe('pin');
  });

  it('the phone 30 h ago mid-Kazakhstan, «Qozog‘istonda» 2 h ago: in Kazakhstan, never behind the phone', () => {
    const hor = routeFor('HOR', 'TAS1')!;
    const horCum = cumulativeLengths(hor.points);
    const horTotal = horCum[horCum.length - 1]!;
    const kz = hor.segments.find((s) => s.key === 'kz')!;
    const at = Math.floor((kz.span[0] + kz.span[1]) / 2);
    const place = placeTruck(
      {
        ...HOR_TAS,
        departedAt: ago(200),
        checkpoint: { key: 'in_kz', at: ago(2).toISOString() },
        fix: fixAt(hor.points[at]!, 30),
      },
      {},
      NOW,
    );
    // Walked from the fix (18-30 h for the whole leg) it had reached Yallama
    // by the press; the press says it was still in Kazakhstan.
    expect(place.segKey).toBe('kz');
    expect(place.source).toBe('gps');
    expect(place.progress!).toBeGreaterThanOrEqual(horCum[at]! / horTotal);
  });
});

describe('a truck ahead of its schedule is not overdue — and a late one is', () => {
  const tas = kaTas.points[kaTas.points.length - 1]!;
  const firstOverdue = (input: Parameters<typeof placeTruck>[0], waits: Parameters<typeof placeTruck>[1], from: Date, hours: number) => {
    for (let h = 0; h <= hours; h += 0.25) {
      const at = new Date(from.getTime() + h * HOUR);
      if (placeTruck(input, waits, at).overdue) return h;
    }
    return null;
  };

  it('the phone at the Tashkent yard, 75 h after leaving Kashgar: at the gate — no date, not overdue', () => {
    const place = placeTruck({ ...KA_TAS, departedAt: ago(75), checkpoint: null, fix: fixAt(tas, 2) }, {}, NOW);
    expect(place.atGate).toBe(true);
    expect(place.overdue).toBe(false);
    expect(place.remainingHours).toBeNull();
    expect(placeDated(place)).toBe(false);
    expect(place.segKey).toBe('uz');
    expect(place.zone).toBe('uz');
    expect(place.source).toBe('gps');
    expect(place.point).toEqual(tas);
    // Overnight it is still at its gate, not late: a truck in the yard is not
    // «call the driver».
    const night = placeTruck({ ...KA_TAS, departedAt: ago(85), checkpoint: null, fix: fixAt(tas, 12) }, {}, NOW);
    expect(night).toMatchObject({ atGate: true, overdue: false });
    // A week there is still not «late» on the road — standing unloaded is
    // judged by the days since it came (`truckRow`), never by the schedule.
    const week = placeTruck({ ...KA_TAS, departedAt: ago(300), checkpoint: null, fix: fixAt(tas, 170) }, {}, NOW);
    expect(week).toMatchObject({ atGate: true, overdue: false });
  });

  it('12 km before the yard, two hours on: due, not overdue — and no date of «today»', () => {
    const before = toward(tas, kaTas.points[kaTas.points.length - 2]!, 0.11);
    const near = placeTruck({ ...KA_TAS, departedAt: ago(70), checkpoint: null, fix: fixAt(before, 2) }, {}, NOW);
    expect(near.atGate).toBe(false);
    expect(near.overdue).toBe(false);
    // Its slowest pace from there is spent; one reporting window is not.
    expect(near.remainingHours).toEqual([0, 0]);
    expect(placeDated(near)).toBe(false);
    // Ten hours on with no arrival, it is late.
    expect(placeTruck({ ...KA_TAS, departedAt: ago(78), checkpoint: null, fix: fixAt(before, 10) }, {}, NOW).overdue).toBe(true);
  });

  it('seen halfway along the last leg, then silent: late hours after its own slowest pace — never a week of «today»', () => {
    // HOR → TAS1's last leg is Yallama → Tashkent, 2-6 h. The first version
    // held this truck on time until the DEPARTURE schedule ran out, 144 h on.
    const hor = routeFor('HOR', 'TAS1')!;
    const uz = hor.segments.find((s) => s.key === 'uz')!;
    // Along the leg's own chord (the stored road may be one straight line).
    const lerp = (f: number) => ({
      x: hor.points[uz.span[0]]!.x + (hor.points[uz.span[1]]!.x - hor.points[uz.span[0]]!.x) * f,
      y: hor.points[uz.span[0]]!.y + (hor.points[uz.span[1]]!.y - hor.points[uz.span[0]]!.y) * f,
    });
    const half = uz.span[1] - uz.span[0] > 1 ? hor.points[Math.floor((uz.span[0] + uz.span[1]) / 2)]! : lerp(0.5);
    const D = ago(300);
    const fix = { ...fixAt(half, 0), recordedAt: new Date(D.getTime() + 42 * HOUR) };
    const input = { ...HOR_TAS, departedAt: D, checkpoint: null, fix };
    const late = firstOverdue(input, {}, fix.recordedAt, 300)!;
    // Its slowest remaining pace (≤ 6 h) plus one reporting window (8 h).
    expect(late).toBeGreaterThan(8);
    expect(late).toBeLessThanOrEqual(6 + 8 + 0.25);
  });

  it('a queue the phone saw it past cannot move its deadline, typed before or after', () => {
    // The fixes' review: HOR → TAS1, the phone 30 % along the last leg at
    // D+122; typing Yallama long or short after that moved the first overdue
    // moment from D+186 to D+309 or D+134.
    const hor = routeFor('HOR', 'TAS1')!;
    const uz = hor.segments.find((s) => s.key === 'uz')!;
    const a = hor.points[uz.span[0]]!;
    const b = hor.points[uz.span[0] + 1]!;
    const at = { x: a.x + (b.x - a.x) * 0.3, y: a.y + (b.y - a.y) * 0.3 };
    const D = ago(400);
    const fix = { ...fixAt(at, 0), recordedAt: new Date(D.getTime() + 122 * HOUR) };
    const input = { ...HOR_TAS, departedAt: D, checkpoint: null, fix };
    const typedAt = D.getTime() + 130 * HOUR;
    const none = firstOverdue(input, {}, fix.recordedAt, 300);
    const long = firstOverdue(input, { yallama: { hours: [150, 200], sinceMs: typedAt } }, fix.recordedAt, 300);
    const short = firstOverdue(input, { yallama: { hours: [0, 0], sinceMs: typedAt } }, fix.recordedAt, 300);
    expect(none).not.toBeNull();
    expect(long).toBe(none);
    expect(short).toBe(none);
    expect(none!).toBeLessThanOrEqual(6 * 0.7 + 8 + 0.25);
  });

  it('once its own slowest pace and one reporting window have passed, it is overdue — at the fix', () => {
    const before = toward(tas, kaTas.points[kaTas.points.length - 2]!, 0.11);
    const place = placeTruck({ ...KA_TAS, departedAt: ago(200), checkpoint: null, fix: fixAt(before, 30) }, {}, NOW);
    expect(place.overdue).toBe(true);
    expect(place.remainingHours).toBeNull();
    expect(place.point).toEqual(before);
  });

  it('while due with time left, the date is a closing window: today to its slowest arrival', () => {
    // Seen at the start of Osh → Tashkent (36-48 h) 70 h after leaving
    // Kashgar, then silent: by its typical pace there at +106 h, by its
    // slowest at +117 h, late one reporting window after that.
    const uz = kaTas.segments.find((s) => s.key === 'uz')!;
    const D = ago(500);
    const fix = { ...fixAt(kaTas.points[uz.span[0] + 1]!, 0), recordedAt: new Date(D.getTime() + 70 * HOUR) };
    const at = (h: number) => placeTruck({ ...KA_TAS, departedAt: D, checkpoint: null, fix }, {}, new Date(D.getTime() + h * HOUR));
    expect(at(115)).toMatchObject({ overdue: false, remainingHours: [0, 2] });
    expect(placeDated(at(115))).toBe(true);
    expect(at(120)).toMatchObject({ overdue: false, remainingHours: [0, 0] });
    expect(placeDated(at(120))).toBe(false);
    expect(at(126).overdue).toBe(true);
  });
});

describe('overdue with nothing but the departure stays on the road’s last leg', () => {
  it('is in Uzbekistan by the schedule, at the leg’s start — never unknown, never ON the destination', () => {
    // The owner, 2026-12-30: Kashgar trucks to Tashkent and Andijan stood at «Joyi aniq emas».
    for (const originCode of ['KA', 'YW', 'GZ']) {
      for (const destCode of ['TAS1', 'TAS2', 'AND']) {
        const road = routeFor(originCode, destCode)!;
        const uz = road.segments.find((s) => s.key === 'uz')!;
        const place = placeTruck({ ...KA_TAS, originCode, destCode, departedAt: ago(800), checkpoint: null }, {}, NOW);
        expect(place).toMatchObject({
          zone: 'uz', segKey: 'uz', overdue: true, remainingHours: null, progress: null, source: 'schedule', atGate: false,
        });
        expect(place.point).toEqual(road.points[uz.span[0]]);
        expect(place.point).not.toEqual(road.points[road.points.length - 1]);
      }
    }
  });

  it('a one-leg road inside China keeps its place and draws no point', () => {
    const china = placeTruck({ originCode: 'YW', destCode: 'KA', originCountry: 'CN', destCountry: 'CN', departedAt: ago(800), checkpoint: null }, {}, NOW);
    expect(china).toMatchObject({ zone: 'cn', overdue: true, point: null });
  });
});

describe('a warehouse code the corridor table does not know is read by its city', () => {
  it('Kashgar and Horgos trucks find their road under another spelling', () => {
    for (const [o, d, like] of [
      ['KAS', 'TAS', ['KA', 'TAS1']],
      ['HORGOS', 'TAS3', ['HOR', 'TAS1']],
      ['XOR', 'ANJ', ['HOR', 'AND']],
      [' hor ', 'tas2', ['HOR', 'TAS2']],
    ] as const) {
      expect(routeFor(o, d)).toEqual(routeFor(like[0], like[1]));
      const place = placeTruck({ ...KA_TAS, originCode: o, destCode: d, departedAt: ago(30), checkpoint: null }, {}, NOW);
      expect(place.zone).not.toBeNull();
    }
  });

  it('HOR → TASH, his own screenshots: 9 and 16 days out it is late in the Horgos queue, with its road’s pins', () => {
    for (const days of [9, 16]) {
      const place = placeTruck({ ...KA_TAS, originCode: 'HOR', destCode: 'TASH', departedAt: ago(days * 24), checkpoint: null }, {}, NOW);
      expect(place).toMatchObject({ zone: 'border', segKey: 'border_wait', overdue: true, queue: { post: 'khorgos', late: true } });
    }
    expect(checkpointsFor('HOR', 'TASH', 'UZ')).toEqual(['at_border', 'in_kz', 'in_uz']);
  });

  it('a known code is never re-read and a strange one stays unknown', () => {
    for (const code of ['YW', 'GZ', 'UCH', 'KA', 'HOR', 'AND', 'TAS1', 'TAS2']) expect(corridorCode(code)).toBe(code);
    expect(corridorCode('SAM')).toBe('SAM');
    expect(routeFor('KA', 'SAM')).toBeNull();
  });
});

describe('the fixes’ recheck: the yard is where the warehouse stands, and a queue is late at its longest wait', () => {
  const KA_TAS2 = { originCode: 'KA', destCode: 'TAS2', originCountry: 'CN', destCountry: 'UZ' };
  const tashkent = { x: 69.24, y: 41.31 };

  it('a phone in the TAS2 yard is at its gate — the dot drawn 85 km off is only a drawing', () => {
    for (const hours of [1, 12]) {
      const place = placeTruck({ ...KA_TAS2, departedAt: ago(90), checkpoint: null, fix: fixAt(tashkent, hours) }, {}, NOW);
      expect(place).toMatchObject({ atGate: true, overdue: false, remainingHours: null, progress: 1 });
    }
  });

  it('a phone that only PROJECTS onto the road’s end is not at the gate', () => {
    // Kokand is a long way past nothing, but on a road into Andijan a fix
    // well off the line projected onto its end used to read «at the gate».
    const kokand = { x: 70.94, y: 40.53 };
    const place = placeTruck(
      { originCode: 'KA', destCode: 'AND', originCountry: 'CN', destCountry: 'UZ', departedAt: ago(90), checkpoint: null, fix: fixAt(kokand, 1) },
      {},
      NOW,
    );
    expect(place.atGate).toBe(false);
  });

  it('a fresher «still in the queue» fix never brings the alarm EARLIER', () => {
    // KA → TAS1, the schedule's queue entry at D+18 (to_border 12-24 h).
    const D = ago(600);
    const near = toward(kaTas.points[kaPost]!, kaTas.points[kaPost - 1]!, 0.01);
    const firstOverdue = (fixAtHour: number) => {
      const fix = { ...fixAt(near, 0), recordedAt: new Date(D.getTime() + fixAtHour * HOUR) };
      for (let h = fixAtHour; h <= 400; h += 0.25) {
        if (placeTruck({ ...KA_TAS, departedAt: D, checkpoint: null, fix }, {}, new Date(D.getTime() + h * HOUR)).overdue) return h;
      }
      return null;
    };
    const at30 = firstOverdue(30)!;
    const at50 = firstOverdue(50)!;
    const at60 = firstOverdue(60)!;
    expect(at50).toBeGreaterThanOrEqual(at30);
    expect(at60).toBeGreaterThanOrEqual(at50);
    // By his own numbers: in the queue from D+18, at most 72 h, then
    // 48 + 48 h, then one reporting window — late only after D+194.
    expect(at30).toBeGreaterThanOrEqual(18 + 72 + 48 + 48 + 8);
  });
});

describe('the gate’s clock: since it CAME, never the schedule', () => {
  const tas = kaTas.points[kaTas.points.length - 1]!;
  // KA → TAS1 at his slowest: 24 + 72 + 48 + 48 h = 192 h.
  const SLOWEST = 24 + 72 + 48 + 48;
  const at = (departedAgo: number, fixAgo: number, checkpoint: unknown = null, gateSinceH: number | null = null) =>
    placeTruck({ ...KA_TAS, departedAt: ago(departedAgo), checkpoint, fix: fixAt(tas, fixAgo, 'device', gateSinceH) }, {}, NOW);

  it('arriving late is not «late» the minute it pulls in (the fourth recheck: on-road at h299, overdue at h300)', () => {
    expect(at(161.05, 0.05)).toMatchObject({ atGate: true, overdue: false });
    expect(at(300, 0.05, null, 0.05)).toMatchObject({ atGate: true, overdue: false });
    expect(at(SLOWEST + 48 + 100, 1, null, 2)).toMatchObject({ atGate: true, overdue: false });
  });

  it('no pin moves it — pressed before the gate fix or after it', () => {
    const late = SLOWEST + 48 + 1;
    expect(at(late, 1, { key: 'in_kg', at: ago(late - 200).toISOString() }, 30).overdue).toBe(false);
    expect(at(late, 1, { key: 'in_uz', at: ago(2).toISOString() }, 30).overdue).toBe(false);
  });

  it('carries since when it has stood there — the first fix at the yard, else the fix itself', () => {
    expect(at(300, 1, null, 50).gateSince).toBe(ago(50).toISOString());
    expect(at(300, 1).gateSince).toBe(ago(1).toISOString());
    // Not at the gate: nothing to carry.
    const before = toward(tas, kaTas.points[kaTas.points.length - 2]!, 0.11);
    expect(placeTruck({ ...KA_TAS, departedAt: ago(70), checkpoint: null, fix: fixAt(before, 2, 'device', 40) }, {}, NOW).gateSince).toBeNull();
  });

  it('a road nobody modelled still has a gate: TAS1 → AND at the Andijan yard', () => {
    const internal = { originCode: 'TAS1', destCode: 'AND', originCountry: 'UZ', destCountry: 'UZ' };
    const and = WAREHOUSE_POINTS.AND!;
    const place = placeTruck({ ...internal, departedAt: ago(30), checkpoint: null, fix: fixAt(and, 1, 'device', 20) }, {}, NOW);
    expect(place).toMatchObject({ atGate: true, overdue: false, remainingHours: null, gateSince: ago(20).toISOString() });
    // «O'zbekistonda» pressed after it agrees with an Uzbek yard: still there.
    const pressed = placeTruck(
      { ...internal, departedAt: ago(100), checkpoint: { key: 'in_uz', at: ago(2).toISOString() }, fix: fixAt(and, 20, 'device', 80) },
      {},
      NOW,
    );
    expect(pressed).toMatchObject({ atGate: true, gateSince: ago(80).toISOString() });
    // Before the departure the yard is somebody else's: not at the gate.
    const early = placeTruck({ ...internal, departedAt: ago(1), checkpoint: null, fix: fixAt(and, 2) }, {}, NOW);
    expect(early.atGate).toBe(false);
  });

  it('a trip that STARTS in its destination’s yard is never «at the gate» by the phone (TAS1 → TAS2 share one yard)', () => {
    const local = { originCode: 'TAS1', destCode: 'TAS2', originCountry: 'UZ', destCountry: 'UZ' };
    const place = placeTruck({ ...local, departedAt: ago(1), checkpoint: null, fix: fixAt(WAREHOUSE_POINTS.TAS1!, 0.5) }, {}, NOW);
    expect(place.atGate).toBe(false);
    expect(gateYard('TAS1', 'TAS2')).toBeNull();
    expect(gateYard('KA', 'TAS2')).toEqual(YARD_POINTS.TAS2);
  });
});
