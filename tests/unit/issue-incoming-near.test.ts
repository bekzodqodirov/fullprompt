import { describe, expect, it } from 'vitest';
import { truckIsNear } from '@/modules/wms/issue/incoming';
import type { TruckKind, TruckRow } from '@/modules/wms/tracking/on-road-state';
import { zoneOfWarehouse, type RoadZone } from '@/modules/wms/tracking/place';

/**
 * «Tushirilmagan mashinalar» above «Hali yo'ldagi mashinalar (N)» (docs/
 * YUK-BERISH.md §7; judges K4, K5). The two mistakes pull opposite ways: a
 * truck standing in the yard and folded away sends its customers home, a
 * lorry still in China beside «Sanab qabul qilish» gets counted in by a thumb.
 * So only what the system KNOWS to be elsewhere is folded; not knowing is
 * «near», and the count page asks in words.
 */
type Row = Pick<TruckRow, 'status' | 'kind' | 'zone' | 'atGate' | 'queue'>;

const row = (over: Partial<Row> = {}): Row => ({
  status: 'in_transit',
  kind: 'on_road',
  zone: 'uz',
  atGate: false,
  queue: null,
  ...over,
});
const horgos: NonNullable<Row['queue']> = {
  post: 'khorgos',
  enteredAt: '2026-12-20T08:00:00.000Z',
  stoodHours: 24,
  countedFrom: '2026-12-20T08:00:00.000Z',
  given: [48, 96],
  typed: false,
  dueBy: '2026-12-24T08:00:00.000Z',
  afterHours: [60, 90],
  over: false,
  late: false,
};

/** Every handing-out warehouse he has: Tashkent and Andijan. */
const UZ: RoadZone = 'uz';

describe('what the system knows to be elsewhere', () => {
  it('a truck in China, at the border or in transit is not in a Tashkent yard', () => {
    for (const zone of ['cn', 'border', 'transit'] as RoadZone[]) {
      expect([zone, truckIsNear(row({ zone }), UZ)]).toEqual([zone, false]);
    }
  });

  it('a truck held in a queue is at that queue — even one past the wait it was given', () => {
    expect(truckIsNear(row({ zone: 'border', queue: horgos }), UZ)).toBe(false);
    // «Kechikkan» at Horgos is late AT HORGOS: the held queue lets it go only
    // on the logist's press or the phone past the post (2026-11-08, his 1a).
    expect(truckIsNear(row({ kind: 'overdue', zone: 'border', queue: { ...horgos, over: true, late: true } }), UZ)).toBe(false);
    // Yallama is the Uzbek side's own door, and a queue all the same.
    expect(truckIsNear(row({ zone: 'uz', queue: { ...horgos, post: 'yallama' } }), UZ)).toBe(false);
  });
});

describe('what may be standing in the yard', () => {
  it('a truck already in the destination’s own country', () => {
    expect(truckIsNear(row({ zone: 'uz' }), UZ)).toBe(true);
    // The rule is the DESTINATION's place, not «Uzbekistan»: a truck to a Chinese hub.
    expect(truckIsNear(row({ zone: 'cn' }), 'cn')).toBe(true);
    expect(truckIsNear(row({ zone: 'uz' }), 'cn')).toBe(false);
  });

  it('one somebody already began to empty, whatever the road says', () => {
    expect(truckIsNear(row({ status: 'arrived', kind: 'unloading', zone: null }), UZ)).toBe(true);
    expect(truckIsNear(row({ status: 'arrived', kind: 'stuck', zone: 'cn', queue: horgos }), UZ)).toBe(true);
  });

  it('one the driver’s phone puts at the gate, though its schedule still has it on the road', () => {
    expect(truckIsNear(row({ atGate: true, zone: 'transit' }), UZ)).toBe(true);
    expect(truckIsNear(row({ atGate: true, zone: 'border', queue: horgos }), UZ)).toBe(true);
  });
});

describe('not knowing is «near»', () => {
  it('no row at all: the places could not be read, and no truck may vanish for it', () => {
    expect(truckIsNear(undefined, UZ)).toBe(true);
    expect(truckIsNear(undefined, null)).toBe(true);
  });

  it('a schedule run out, or a road nobody modelled', () => {
    // Overdue: the walk has reached the end and nobody pressed anything — the
    // commonest state of a truck that is in fact standing outside.
    for (const kind of ['overdue', 'no_schedule'] as TruckKind[]) {
      expect([kind, truckIsNear(row({ kind, zone: 'transit' }), UZ)]).toEqual([kind, true]);
      expect([kind, truckIsNear(row({ kind, zone: null }), UZ)]).toEqual([kind, true]);
    }
    expect(truckIsNear(row({ zone: null }), UZ)).toBe(true);
  });

  it('the destination’s place comes from its country, for the keeper’s own warehouses', () => {
    expect([zoneOfWarehouse('UZ', 'distribution'), zoneOfWarehouse('UZ', 'customs')]).toEqual(['uz', 'uz']);
  });
});
