import { describe, expect, it } from 'vitest';
import { bandsAsOf, freightFor, listDateOf } from '@/modules/wms/calc/pricing';
import {
  asLists,
  columnProblem,
  followersOf,
  followOf,
  historyAsLists,
  listRefusal,
  moveOntoFollower,
  ownLists,
  sealOnColumn,
  tariffColumnLockKey,
  tariffListLockKey,
  type TariffHistoryRow,
} from '@/modules/wms/calc/tariff-rule';
import {
  KNOWN_TARIFF_ZONES,
  OWNER_TARIFF_FROM,
  OWNER_TARIFF_ZONES,
  TARIFF_ZONE_FOLLOWS,
  ownerTariffRows,
} from '@/modules/wms/calc/tariff-seed';
import { freightAnswerFor } from '@/modules/wms/calc/freight-answer';
import { copyDraft } from '@/modules/wms/costing/freight-split';
import { copyDigest } from '@/modules/wms/costing/freight-copy';
import { tariffFingerprint } from '@/modules/wms/agent/tariff-watch';
import { tashkentDay } from '@/modules/platform/time/tashkent';

/**
 * Horgos reads Kashgar's column from 09.12.2026 — his «1 a» (docs/TARIF-ROYXAT.md §9). The pure half: the follow is
 * applied in `asLists`, the one place every pricing reader goes through, so these tests drive the rule every reader
 * asks (`bandsAsOf(asLists(…))`) and never a restatement of it.
 */

const FROM = '2026-12-09';
const row = (zone: string, min: number, max: number | null, price: number, date: string, perKg = false): TariffHistoryRow => ({
  zone,
  minDensity: min,
  maxDensity: max,
  priceUsd: price,
  perKg,
  effectiveDate: date,
});
const seed: TariffHistoryRow[] = ownerTariffRows().map((r) => ({ ...r, effectiveDate: OWNER_TARIFF_FROM }));
/** A whole one-band column (an open top) — the shape a list must have. */
const one = (zone: string, price: number, date: string) => [row(zone, 1, null, price, date)];
const strip = (bands: { zone: string }[]) => bands.map(({ zone: _zone, ...b }) => b);
const column = (h: readonly TariffHistoryRow[], zone: string, day: string) =>
  bandsAsOf(asLists(h, true), day).filter((b) => b.zone === zone);

describe('the map is his answer, fixed (U9)', () => {
  it('Horgos follows Kashgar from 09.12.2026 — never edit `from`: every past seal re-reads its column through it', () => {
    expect({ ...TARIFF_ZONE_FOLLOWS }).toEqual({ horgos: { zone: 'kashgar', from: FROM } });
  });

  it('a follower is a known name the seed never writes; a source is a seeded zone and never a follower (no chain)', () => {
    const owner = OWNER_TARIFF_ZONES as readonly string[];
    for (const [zone, f] of Object.entries(TARIFF_ZONE_FOLLOWS)) {
      expect((KNOWN_TARIFF_ZONES as readonly string[]).includes(zone), zone).toBe(true);
      expect(owner.includes(zone), zone).toBe(false);
      expect(owner.includes(f.zone), f.zone).toBe(true);
      expect(followOf(f.zone), f.zone).toBeNull();
      expect(f.from >= OWNER_TARIFF_FROM).toBe(true);
      // A follow is his answer on the day he gave it — never a date ahead of the running process.
      expect(f.from <= tashkentDay()).toBe(true);
    }
    expect(followOf('cn')).toBeNull();
    expect(followOf('kashgar')).toBeNull();
    expect(followOf('horgos')).toEqual({ zone: 'kashgar', from: FROM });
    expect(followersOf('kashgar')).toEqual(['horgos']);
    expect(followersOf('cn')).toEqual([]);
  });

  it('a stray spelt like an Object.prototype key follows nothing and keeps its rows (review MH-3)', () => {
    for (const z of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(followOf(z), z).toBeNull();
      const h = one(z, 77, '2026-10-01');
      expect(column(h, z, '2027-01-01').map((b) => b.priceUsd), z).toEqual([77]);
    }
  });

  it('the vouch for a follower’s column waits on the key its SOURCE’s saves hold (review W2)', () => {
    expect(tariffColumnLockKey('horgos')).toBe(tariffListLockKey('kashgar'));
    expect(tariffColumnLockKey('cn')).toBe(tariffListLockKey('cn'));
  });
});

describe('Horgos reads Kashgar’s column on every day from the follow (U1)', () => {
  const later = [...seed, ...one('kashgar', 999, '2027-01-01')];

  it('the same bands at the same prices, under its own name — and a later Kashgar list moves it on its date', () => {
    for (const day of [FROM, '2026-12-31', '2027-01-01', '2027-06-01']) {
      const horgos = column(later, 'horgos', day);
      expect(horgos.length, day).toBeGreaterThan(0);
      expect(horgos.every((b) => b.zone === 'horgos'), day).toBe(true);
      expect(strip(horgos), day).toEqual(strip(column(later, 'kashgar', day)));
    }
    expect(column(later, 'horgos', '2026-12-31').map((b) => b.priceUsd)).toContain(195);
    expect(column(later, 'horgos', '2027-01-01').map((b) => b.priceUsd)).toEqual([999]);
    expect(listDateOf(asLists(later, true), 'horgos', '2026-12-31')).toBe(FROM);
    expect(listDateOf(asLists(later, true), 'horgos', '2027-01-01')).toBe('2027-01-01');
  });

  // Renamed after the review (T-3): a pure rule has no memory, so «a delete» is proven against postgres
  // (tariff-follow.integration I1); here only that with no later Kashgar list Horgos reads the seed's column.
  it('with no later Kashgar list Horgos reads the seed’s column', () => {
    expect(strip(column(seed, 'horgos', '2027-01-01'))).toEqual(strip(column(seed, 'kashgar', '2027-01-01')));
    expect(column(seed, 'horgos', '2027-01-01').map((b) => b.priceUsd)).not.toContain(999);
  });

  it('nothing is invented before the follow: with no own list, the day before reads nothing (U2)', () => {
    expect(column(seed, 'horgos', '2026-12-08')).toEqual([]);
  });

  it('the follower is priced like its source — `freightFor` names the follower, the AI-VED reply its road (U7)', () => {
    const bands = bandsAsOf(asLists(seed, true), FROM);
    const horgos = freightFor(bands, { zone: 'horgos', weightKg: 3000, volumeM3: 20 });
    const kashgar = freightFor(bands, { zone: 'kashgar', weightKg: 3000, volumeM3: 20 });
    expect(horgos.ok && kashgar.ok).toBe(true);
    if (!horgos.ok || !kashgar.ok) return;
    expect(horgos.band.zone).toBe('horgos');
    expect(horgos.listUsd).toBe(kashgar.listUsd);
    const answer = freightAnswerFor(
      {
        hasFreight: true,
        freightZone: 'horgos',
        guessedZone: null,
        fromCity: null,
        weightKg: 3000,
        volumeM3: 20,
        volumeFromLines: false,
        lines: [],
        stored: null,
      },
      bands,
    );
    expect(answer).toMatchObject({ ok: true, listUsd: kashgar.listUsd, routeLabel: 'Horgos → O‘zbekiston' });
    // The marker of a derived row never leaves the rule: the engine's band is the five fields it always had.
    for (const b of bands) expect(Object.keys(b).sort()).toEqual(['maxDensity', 'minDensity', 'perKg', 'priceUsd', 'zone']);
  });
});

describe('his own Horgos lists: before the follow they keep their days, from it they are never read', () => {
  it('U2: an own list from 01.10.2026 prices the days before the follow, Kashgar’s from it', () => {
    const h = [...seed, ...one('horgos', 99, '2026-10-01')];
    expect(column(h, 'horgos', '2026-11-01').map((b) => b.priceUsd)).toEqual([99]);
    expect(column(h, 'horgos', '2026-12-08').map((b) => b.priceUsd)).toEqual([99]);
    expect(strip(column(h, 'horgos', FROM))).toEqual(strip(column(h, 'kashgar', FROM)));
  });

  it('U3: an own list dated after the follow is never read — and never a second band on the same density', () => {
    const h = [...seed, ...one('horgos', 999, '2027-02-01')];
    const day = '2027-03-01';
    expect(strip(column(h, 'horgos', day))).toEqual(strip(column(h, 'kashgar', day)));
    const bands = bandsAsOf(asLists(h, true), day);
    for (const density of [1, 50, 151, 700, 999, 1000, 5000]) {
      const got = freightFor(bands, { zone: 'horgos', weightKg: density * 10, volumeM3: 10 });
      expect(got.ok, `density ${density}`).toBe(true);
    }
  });

  it('U4: an own list between Kashgar’s list date and the follow does not outrank the follow (re-dated to `from`)', () => {
    const h = [...seed, ...one('horgos', 55, '2026-11-01')];
    expect(strip(column(h, 'horgos', '2026-12-10'))).toEqual(strip(column(h, 'kashgar', '2026-12-10')));
    expect(column(h, 'horgos', '2026-11-30').map((b) => b.priceUsd)).toEqual([55]);
  });

  it('the page’s views read OWN lists only — the follower’s own rows, never Kashgar’s under its name', () => {
    const h = [...seed, ...one('horgos', 99, '2026-10-01'), ...one('horgos', 77, '2027-02-01')];
    const own = ownLists(h, true).filter((r) => r.zone === 'horgos');
    expect(own.map((r) => [r.effectiveDate, r.priceUsd]).sort()).toEqual([
      ['2026-10-01', 99],
      ['2027-02-01', 77],
    ]);
    // …while the pricing readers' history holds Kashgar's rows under its name from the follow, and not the 77.
    const priced = asLists(h, true).filter((r) => r.zone === 'horgos');
    expect(priced.some((r) => r.priceUsd === 77)).toBe(false);
    expect(priced.some((r) => r.effectiveDate === FROM)).toBe(true);
  });
});

describe('a seeded random sweep: before the follow its own column, from it Kashgar’s (U5)', () => {
  // A small deterministic generator — the same histories on every run, many shapes.
  let state = 20261209;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const dates = ['2026-06-01', '2026-11-15', '2026-12-08', FROM, '2026-12-20', '2027-01-01', '2027-03-01'];
  const pick = () => dates[Math.floor(next() * dates.length)]!;
  const split = (zone: string, price: number, date: string) => {
    const edge = 2 + Math.floor(next() * 800);
    return [row(zone, 1, edge, price, date), row(zone, edge + 1, null, price + 7, date)];
  };

  it('60 histories × 8 days', () => {
    for (let round = 0; round < 60; round++) {
      const h: TariffHistoryRow[] = [...seed];
      const own = Array.from({ length: Math.floor(next() * 4) }, () => split('horgos', 10 + Math.floor(next() * 300), pick()));
      const kash = Array.from({ length: Math.floor(next() * 3) }, () => split('kashgar', 400 + Math.floor(next() * 300), pick()));
      // One list per (zone, date): the latest written wins, the way a save REPLACES a list at its date.
      const byKey = new Map<string, TariffHistoryRow[]>();
      for (const l of [...own, ...kash]) byKey.set(`${l[0]!.zone}|${l[0]!.effectiveDate}`, l);
      for (const l of byKey.values()) h.push(...l);
      // `dates` never holds the seed's own date, so no random list collides with the seed list (review T-3).
      const clean = h;
      for (const day of ['2026-07-01', '2026-11-20', '2026-12-08', FROM, '2026-12-25', '2027-01-01', '2027-02-15', '2027-04-01']) {
        const horgos = column(clean, 'horgos', day);
        if (day < FROM) {
          // Its OWN column on that day — the list rule over its own rows alone.
          const alone = bandsAsOf(clean.filter((r) => r.zone === 'horgos'), day);
          expect(horgos, `round ${round} ${day}`).toEqual(alone);
        } else {
          expect(strip(horgos), `round ${round} ${day}`).toEqual(strip(column(clean, 'kashgar', day)));
          const problem = (bands: ReturnType<typeof column>) =>
            columnProblem(bands.map((b) => ({ min: b.minDensity, max: b.maxDensity, price: b.priceUsd, perKg: b.perKg })));
          expect(problem(horgos)).toEqual(problem(column(clean, 'kashgar', day)));
        }
      }
    }
  });
});

describe('a server one migration behind follows too — after the conversion (U6)', () => {
  it('row-by-row rows are made lists, then followed', () => {
    const rowByRow = [...seed, row('kashgar', 201, 260, 140, '2026-12-20'), row('kashgar', 261, 300, 150, '2026-12-20')];
    const day = '2026-12-21';
    const viaConvert = bandsAsOf(asLists(rowByRow, false), day).filter((b) => b.zone === 'horgos');
    const kashgar = bandsAsOf(historyAsLists(rowByRow), day).filter((b) => b.zone === 'kashgar');
    expect(strip(viaConvert)).toEqual(strip(kashgar));
  });
});

describe('the China column cannot move (U10): the truck-bill split and the AI read the same as without the follow', () => {
  it('cn bands, the bill copy’s digest and the AI’s fingerprint are identical with and without the follow', () => {
    const histories: TariffHistoryRow[][] = [
      seed,
      [...seed, ...one('horgos', 99, '2026-10-01'), ...one('kashgar', 500, '2027-01-01')],
      [...seed, row('cn', 1, 500, 200, '2027-01-01'), row('cn', 501, null, 0.6, '2027-01-01', true), ...one('horgos', 1, FROM)],
    ];
    for (const h of histories) {
      for (const day of ['2026-12-08', FROM, '2027-01-01', '2027-05-01']) {
        const followed = bandsAsOf(asLists(h, true), day);
        const plain = bandsAsOf(h, day);
        expect(followed.filter((b) => b.zone === 'cn')).toEqual(plain.filter((b) => b.zone === 'cn'));
        expect(tariffFingerprint(followed)).toBe(tariffFingerprint(plain));
        const a = copyDraft('cn', asLists(h, true), day, 10, 'w');
        const b = copyDraft('cn', h, day, 10, 'w');
        expect(a.ok && b.ok).toBe(true);
        if (a.ok && b.ok) expect(copyDigest(a.draft)).toBe(copyDigest(b.draft));
      }
    }
  });
});

describe('a follower’s list is refused — nothing typed under its name would ever be read (U8)', () => {
  it('`tariff_zone_follows`, before the date, the bands or anything else', () => {
    const today = '2026-12-09';
    const bands = [{ min: 1, max: null, price: 100, perKg: false }];
    expect(listRefusal({ zone: 'horgos', date: today, bands }, today)).toBe('tariff_zone_follows');
    expect(listRefusal({ zone: 'horgos', date: '', bands: [] }, today)).toBe('tariff_zone_follows');
    expect(listRefusal({ zone: 'kashgar', date: today, bands }, today)).toBeNull();
    expect(listRefusal({ zone: 'xorgos', date: today, bands }, today)).toBe('tariff_zone_unknown');
  });
});

describe('what a move onto a follower does, and whether a seal is on its column — the read-out’s and the page’s judgements (review T-1 / T-2)', () => {
  it('lists before the follow keep their days, the follow’s own day and later are never read; seals from its day on count', () => {
    expect(moveOntoFollower(['2026-11-01', FROM, '2027-01-01'], ['2026-12-08', FROM, '2026-12-20'], FROM)).toEqual({
      kept: ['2026-11-01'],
      unread: [FROM, '2027-01-01'],
      sealedFrom: 2,
    });
    expect(moveOntoFollower([], [], FROM)).toEqual({ kept: [], unread: [], sealedFrom: 0 });
  });

  it('a seal is on the column when its band, rate and unit are a band the zone reads on its seal day — as the tariff stands now', () => {
    const h = asLists([...seed, ...one('horgos', 99, '2026-10-01')], true);
    // Kashgar's 1–100 band is $70 in the seed: a Horgos seal from the follow made with it is on the column.
    expect(sealOnColumn({ day: '2026-12-10', min: 1, rate: 70, perKg: false }, h, 'horgos')).toBe(true);
    // The old code's seal from Horgos's own $99 list on the follow's day is not — the nazorat re-reads it.
    expect(sealOnColumn({ day: '2026-12-10', min: 1, rate: 99, perKg: false }, h, 'horgos')).toBe(false);
    // Before the follow, Horgos's own list IS its column.
    expect(sealOnColumn({ day: '2026-11-01', min: 1, rate: 99, perKg: false }, h, 'horgos')).toBe(true);
    // A unit, a floor or no band at all — never «on the column».
    expect(sealOnColumn({ day: '2026-12-10', min: 1, rate: 70, perKg: true }, h, 'horgos')).toBe(false);
    expect(sealOnColumn({ day: '2026-12-10', min: 2, rate: 70, perKg: false }, h, 'horgos')).toBe(false);
    expect(sealOnColumn({ day: '2026-12-10', min: null, rate: null, perKg: null }, h, 'horgos')).toBe(false);
  });
});
