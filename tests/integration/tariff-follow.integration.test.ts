import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { db } from '@/modules/platform/db/client';
import { auditLog, calcFreightTariffs, calcRequests, calcVersions, users } from '@/modules/platform/db/schema';
import { addDays, tashkentDay } from '@/modules/platform/time/tashkent';
import { tariffFor } from '@/modules/wms/calc/tariff-read';
import { onDate, tariffZones } from '@/modules/wms/calc/dictionaries';
import {
  deleteTariffList,
  renameTariffZone,
  saveTariffList,
  tariffListAuditId,
  tariffLists,
} from '@/modules/wms/calc/tariff-list';
import type { FreightBand } from '@/modules/wms/calc/pricing';

/**
 * Horgos reads Kashgar's column from 09.12.2026 — his «1 a» (docs/TARIF-ROYXAT.md §9) — against postgres: a Kashgar
 * save moves Horgos on its date and a delete stops it (I1), a Horgos list is refused and nothing is written (I2), the
 * page's view of both zones (I3), and the 🗑 of a Horgos list the follow outranks (review OWN-2).
 *
 * CONFIGURATION on the shared database (#183): Kashgar is written only far ahead (FAR2, a date no reader of today sees)
 * and removed by its own test; Horgos is swept wholesale before and after — after §9 no writer may write it, so any
 * row of it in a test database is a test's leftover (review T4).
 */

const TODAY = tashkentDay();
/** Further ahead than tariff-list.integration's own FAR (+600), so the two files never share a date. */
const FAR2 = addDays(TODAY, 650);
const FROM = '2026-12-09';
const SUFFIX = String(Date.now()).slice(-7);
let actorId = '';
const madeRequests: string[] = [];
const ctx = () => ({ actorId });

const strip = (bands: FreightBand[], zone: string) =>
  bands.filter((b) => b.zone === zone).map(({ zone: _z, ...b }) => b);
const zoneView = async (zone: string) => (await tariffLists(TODAY)).zones.find((z) => z.zone === zone)!;

/**
 * The newest audit row of a list written SINCE `since` — `audit_log` refuses DELETE, so an earlier run's row for the
 * same (zone, date) is always there; an unordered `[row]` read it and stayed green with the fix stripped (RP16).
 */
async function newestAudit(zone: string, date: string, since: Date) {
  const rows = await db
    .select({ before: auditLog.before, after: auditLog.after })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, 'calc_tariff_list'),
        eq(auditLog.entityId, tariffListAuditId(zone, date)),
        gte(auditLog.createdAt, since),
      ),
    )
    .orderBy(auditLog.createdAt);
  return rows.at(-1);
}

async function sweep() {
  await db.execute(sql`DELETE FROM calc_freight_tariffs WHERE zone = 'kashgar' AND effective_date = ${FAR2}::date`);
  await db.execute(sql`DELETE FROM calc_tariff_lists WHERE zone = 'kashgar' AND effective_date = ${FAR2}::date`);
  await db.execute(sql`DELETE FROM calc_freight_tariffs WHERE zone = 'horgos'`);
  await db.execute(sql`DELETE FROM calc_tariff_lists WHERE zone = 'horgos'`);
}

beforeAll(async () => {
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.active, true)).limit(1);
  actorId = u!.id;
  await sweep();
});

afterAll(async () => {
  if (madeRequests.length) {
    await db.delete(calcVersions).where(inArray(calcVersions.requestId, madeRequests));
    await db.delete(calcRequests).where(inArray(calcRequests.id, madeRequests));
  }
  await sweep();
});

async function strayRows(zone: string, date: string, price: number) {
  await db.insert(calcFreightTariffs).values({
    zone,
    minDensity: '1.00',
    maxDensity: null,
    priceUsd: price.toFixed(4),
    perKg: false,
    effectiveDate: date,
  });
}
async function dropZone(zone: string) {
  await db.execute(sql`DELETE FROM calc_freight_tariffs WHERE zone = ${zone}`);
  await db.execute(sql`DELETE FROM calc_tariff_lists WHERE zone = ${zone}`);
}
/** A sealed yolkira job on a zone, its version sealed at `at`. */
async function sealedOn(zone: string, at: Date): Promise<string> {
  const [r] = await db
    .insert(calcRequests)
    .values({
      entityType: 'deal',
      entityId: uuidv4(),
      requestedBy: actorId,
      itemCount: 1,
      section: 'yolkira',
      dueAt: new Date(Date.now() + 3_600_000),
      freightZone: zone,
      completedAt: at,
      completedVia: 'sealed',
      currentVersionNo: 1,
    })
    .returning({ id: calcRequests.id });
  madeRequests.push(r!.id);
  await db.insert(calcVersions).values({
    requestId: r!.id,
    versionNo: 1,
    sealedBy: actorId,
    sealedAt: at,
    validUntil: new Date(at.getTime() + 86_400_000),
    section: 'yolkira',
    totalUsd: '90',
  });
  return r!.id;
}

describe('a Kashgar list moves Horgos on its date, and its delete stops it (I1)', () => {
  it('save → Horgos is that list under its own name; delete → Horgos is Kashgar’s again', async () => {
    const kashgar = await zoneView('kashgar');
    const base = kashgar.current!;
    const bands = base.bands.map((b, i) => (i === 0 ? { ...b, price: b.price + 11 } : b));
    const since = new Date(Date.now() - 1000);
    try {
      await saveTariffList({ zone: 'kashgar', date: FAR2, bands, seenStamp: kashgar.stamp, baseDate: base.date }, ctx());
      const far = await tariffFor(FAR2);
      expect(strip(far, 'horgos')).toEqual(strip(far, 'kashgar'));
      expect(strip(far, 'horgos')[0]!.priceUsd).toBe(bands[0]!.price);
      // The audit row of the Kashgar list names the zone that moved with it (review W4).
      expect((await newestAudit('kashgar', FAR2, since))?.after).toMatchObject({ zone: 'kashgar', followers: ['horgos'] });

      await deleteTariffList({ zone: 'kashgar', date: FAR2, seenStamp: (await zoneView('kashgar')).stamp }, ctx());
      const back = await tariffFor(FAR2);
      // Relative to Kashgar on the same day, never to the seed (review T8: another file may hold a list there).
      expect(strip(back, 'horgos')).toEqual(strip(back, 'kashgar'));
      expect(strip(back, 'horgos')[0]!.priceUsd).not.toBe(bands[0]!.price);
    } finally {
      await sweep();
    }
  });

  it('the zone lists offer Horgos — the bot’s buttons and the VED’s select read them', async () => {
    expect(await tariffZones(onDate())).toContain('horgos');
    expect(await tariffZones(FROM)).toContain('horgos');
    // The day before his answer Horgos had no column of its own: it is not offered there.
    expect(await tariffZones('2026-12-08')).not.toContain('horgos');
  });
});

describe('a Horgos list is refused — nothing typed under its name would be read (I2)', () => {
  it('`tariff_zone_follows`, and no row is written', async () => {
    const horgos = await zoneView('horgos');
    await expect(
      saveTariffList(
        {
          zone: 'horgos',
          date: FAR2,
          bands: [{ min: 1, max: null, price: 100, perKg: false }],
          seenStamp: horgos.stamp,
          baseDate: '',
        },
        ctx(),
      ),
    ).rejects.toMatchObject({ code: 'tariff_zone_follows' });
    const rows = await db.select({ n: sql<number>`count(*)::int` }).from(calcFreightTariffs).where(eq(calcFreightTariffs.zone, 'horgos'));
    expect(rows[0]!.n).toBe(0);
  });
});

describe('the page’s view of the follow (I3)', () => {
  it('Horgos says whose column it reads and holds no list; Kashgar names its follower and keeps its own', async () => {
    const horgos = await zoneView('horgos');
    expect(horgos.follows).toEqual({ zone: 'kashgar', from: FROM });
    expect(horgos.current).toBeNull();
    expect(horgos.future).toEqual([]);
    expect(horgos.past).toEqual([]);
    expect(horgos.unread).toEqual([]);
    expect(horgos.ownRows).toBe(false);
    expect(horgos.undo).toBeNull();
    const kashgar = await zoneView('kashgar');
    expect(kashgar.followedBy).toEqual(['horgos']);
    expect(kashgar.follows).toBeNull();
    expect(kashgar.current).not.toBeNull();
  });
});

describe('Horgos lists the follow outranks: shown, never read, and removable (review OWN-2)', () => {
  async function horgosRows(date: string, price: number) {
    await db.insert(calcFreightTariffs).values({
      zone: 'horgos',
      minDensity: '1.00',
      maxDensity: null,
      priceUsd: price.toFixed(4),
      perKg: false,
      effectiveDate: date,
    });
  }

  it('before the follow they price their days; from it they are «unread», each with a 🗑 that moves no price', async () => {
    const since = new Date(Date.now() - 1000);
    try {
      await horgosRows('2026-11-01', 90);
      await horgosRows(FROM, 91);
      await horgosRows(FAR2, 92);
      const view = await zoneView('horgos');
      expect(view.ownRows).toBe(true);
      expect(view.past.map((l) => l.date)).toEqual(['2026-11-01']);
      expect(view.unread.map((l) => l.date)).toEqual([FROM, FAR2]);
      expect(view.current).toBeNull();
      expect((await tariffFor('2026-11-15')).filter((b) => b.zone === 'horgos').map((b) => b.priceUsd)).toEqual([90]);
      const today = await tariffFor(onDate());
      expect(strip(today, 'horgos')).toEqual(strip(today, 'kashgar'));

      // The 🗑 of an unread list works whatever its date — today's own included — and changes no price.
      const before = await tariffFor(onDate());
      await deleteTariffList({ zone: 'horgos', date: FROM, seenStamp: view.stamp }, ctx());
      await deleteTariffList({ zone: 'horgos', date: FAR2, seenStamp: (await zoneView('horgos')).stamp }, ctx());
      expect(await tariffFor(onDate())).toEqual(before);
      // A list the follow does NOT outrank is the past (2.5 b): never removed.
      await expect(
        deleteTariffList({ zone: 'horgos', date: '2026-11-01', seenStamp: (await zoneView('horgos')).stamp }, ctx()),
      ).rejects.toMatchObject({ code: 'tariff_past' });
      const after = await zoneView('horgos');
      expect(after.unread).toEqual([]);
      expect(after.past.map((l) => l.date)).toEqual(['2026-11-01']);
      expect((await newestAudit('horgos', FROM, since))?.before).toMatchObject({ zone: 'horgos', date: FROM, unread: true });
    } finally {
      await sweep();
    }
  });
});

describe('a mistyped zone moved onto a follower — the seal days and the move the unread lists block (review T-1, MH-R1)', () => {
  it('a seal’s day is its TASHKENT day — 19:30 UTC on the 8th is the 9th, the follow’s own day', async () => {
    const stray = `xf_day_${SUFFIX}`;
    try {
      await strayRows(stray, '2026-11-01', 90);
      await sealedOn(stray, new Date('2026-12-08T19:30:00Z'));
      await sealedOn(stray, new Date('2026-11-20T06:00:00Z'));
      const view = await zoneView(stray);
      expect(view.sealedDays).toEqual(['2026-11-20', FROM]);
      expect(view.sealedJobs).toBe(2);
    } finally {
      await dropZone(stray);
    }
  });

  it('Horgos holding only lists the follow outranks blocks the move; their price-neutral 🗑 frees it, and the seal day keeps its column', async () => {
    const stray = `xf_mv_${SUFFIX}`;
    try {
      await strayRows(stray, '2026-11-01', 77);
      await strayRows('horgos', FAR2, 92);
      const horgos = await zoneView('horgos');
      // The page's «unblock» state: Horgos has rows, every one unread, none of its own past.
      expect(horgos.ownRows).toBe(true);
      expect(horgos.past).toEqual([]);
      expect(horgos.unread.map((l) => l.date)).toEqual([FAR2]);
      await expect(renameTariffZone({ from: stray, to: 'horgos', seenStamp: (await zoneView(stray)).stamp }, ctx())).rejects.toMatchObject({
        code: 'tariff_zone_taken',
      });
      const today = await tariffFor(onDate());
      await deleteTariffList({ zone: 'horgos', date: FAR2, seenStamp: horgos.stamp }, ctx());
      expect(await tariffFor(onDate())).toEqual(today);
      expect((await zoneView('horgos')).ownRows).toBe(false);
      expect(await renameTariffZone({ from: stray, to: 'horgos', seenStamp: (await zoneView(stray)).stamp }, ctx())).toEqual({ rows: 1 });
      // A seal of 20.11 reads the moved list on its day; from the follow, Kashgar's.
      expect((await tariffFor('2026-11-20')).filter((b) => b.zone === 'horgos').map((b) => b.priceUsd)).toEqual([77]);
      const far = await tariffFor(FAR2);
      expect(strip(far, 'horgos')).toEqual(strip(far, 'kashgar'));
    } finally {
      await dropZone(stray);
      await sweep();
    }
  });
});
