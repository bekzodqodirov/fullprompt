import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { db } from '@/modules/platform/db/client';
import { auditLog, calcFreightTariffs, calcRequests, calcTariffLists, calcVersions, users } from '@/modules/platform/db/schema';
import { addDays, tashkentDay } from '@/modules/platform/time/tashkent';
import { bandsAsOf, type FreightBand } from '@/modules/wms/calc/pricing';
import { historyAsLists, type TariffHistoryRow, type TariffListBand } from '@/modules/wms/calc/tariff-rule';
import { tariffFor } from '@/modules/wms/calc/tariff-read';
import { tariffZones } from '@/modules/wms/calc/dictionaries';
import {
  deleteTariffList,
  deleteTariffZone,
  renameTariffZone,
  saveTariffList,
  tariffListAuditId,
  tariffLists,
} from '@/modules/wms/calc/tariff-list';

/**
 * docs/TARIF-ROYXAT.md, against postgres: 0154's own statements turn a row-by-row history into lists that read
 * exactly as before (D2), the ONE writer and its refusals (D4), the future-only delete (D5), a mistyped zone's
 * delete and move (D5, judge MR-6), and the zone lists asking the known names (D6).
 *
 * CONFIGURATION on the shared database (#183): everything this file writes into a KNOWN zone is dated far ahead
 * (no reader of today can see it) and removed by its own test; private zones are named with this run's suffix.
 */

const SUFFIX = String(Date.now()).slice(-7);
const TODAY = tashkentDay();
/** Far enough that no reader of today's column sees it, near enough for the writer's two-year bound. */
const FAR = addDays(TODAY, 600);
let actorId = '';
const madeRequests: string[] = [];

const ctx = () => ({ actorId });
const zoneView = async (zone: string) => (await tariffLists(TODAY)).zones.find((z) => z.zone === zone);
const toList = (bands: readonly FreightBand[]): TariffListBand[] =>
  bands.map((b) => ({ min: b.minDensity, max: b.maxDensity, price: b.priceUsd, perKg: b.perKg }));

/** HEAD 2630dd9's `bandsAsOf`, verbatim — the per-floor rule over a history sorted newest date first. */
function headBandsAsOf(history: (FreightBand & { effectiveDate: string })[], date: string): FreightBand[] {
  const seen = new Set<string>();
  const out: FreightBand[] = [];
  for (const r of history) {
    if (r.effectiveDate > date) continue;
    const key = `${r.zone}|${r.minDensity}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      zone: r.zone,
      minDensity: r.minDensity,
      maxDensity: r.maxDensity,
      priceUsd: r.priceUsd,
      perKg: r.perKg,
    });
  }
  return out.sort((a, b) => a.zone.localeCompare(b.zone) || a.minDensity - b.minDensity);
}

async function rawRows(zone: string, rows: { min: number; max: number | null; price: number; date: string; perKg?: boolean }[]) {
  await db.insert(calcFreightTariffs).values(
    rows.map((r) => ({
      zone,
      minDensity: r.min.toFixed(2),
      maxDensity: r.max === null ? null : r.max.toFixed(2),
      priceUsd: r.price.toFixed(4),
      perKg: r.perKg ?? false,
      effectiveDate: r.date,
    })),
  );
}

async function dropZoneRows(zone: string, date?: string) {
  await db.execute(
    date
      ? sql`DELETE FROM calc_freight_tariffs WHERE zone = ${zone} AND effective_date = ${date}::date`
      : sql`DELETE FROM calc_freight_tariffs WHERE zone = ${zone}`,
  );
  await db.execute(
    date
      ? sql`DELETE FROM calc_tariff_lists WHERE zone = ${zone} AND effective_date = ${date}::date`
      : sql`DELETE FROM calc_tariff_lists WHERE zone = ${zone}`,
  );
}

beforeAll(async () => {
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.active, true)).limit(1);
  actorId = u!.id;
  // This file is the only writer of what it checks: a leftover far-ahead list from a killed run is taken back first.
  // Horgos wholesale (review T4/T7): no writer may write it any more (§9), so any row of it is a test's leftover.
  for (const zone of ['cn', 'kashgar']) await dropZoneRows(zone, FAR);
  await dropZoneRows('horgos');
});

afterAll(async () => {
  if (madeRequests.length) {
    await db.delete(calcVersions).where(inArray(calcVersions.requestId, madeRequests));
    await db.delete(calcRequests).where(inArray(calcRequests.id, madeRequests));
  }
  for (const zone of ['cn', 'kashgar']) await dropZoneRows(zone, FAR);
  await dropZoneRows('horgos');
});

describe('0154 — the materialisation reads exactly as the per-floor rule did (D2)', () => {
  it('his shapes, run through the migration’s OWN statements in a rolled-back transaction', async () => {
    const zone = `tl_mig_${SUFFIX}`;
    const pre: TariffHistoryRow[] = [
      { zone, minDensity: 1, maxDensity: 100, priceUsd: 110, perKg: false, effectiveDate: '2026-01-01' },
      { zone, minDensity: 101, maxDensity: 200, priceUsd: 130, perKg: false, effectiveDate: '2026-01-01' },
      { zone, minDensity: 201, maxDensity: null, priceUsd: 0.55, perKg: true, effectiveDate: '2026-01-01' },
      // a re-priced band, a moved edge (the ghost floor 201 stays under the old rule), a band typed ahead
      { zone, minDensity: 101, maxDensity: 200, priceUsd: 140, perKg: false, effectiveDate: '2026-06-01' },
      { zone, minDensity: 101, maxDensity: 250, priceUsd: 150, perKg: false, effectiveDate: '2026-11-20' },
      { zone, minDensity: 1, maxDensity: 100, priceUsd: 120, perKg: false, effectiveDate: '2027-01-01' },
      // Typed LAST but dated back: its copies carry the newest time into every later list (judge MPC-7's case).
      { zone, minDensity: 1, maxDensity: 100, priceUsd: 112, perKg: false, effectiveDate: '2026-03-01' },
    ];
    const statements = readFileSync('src/modules/platform/db/migrations/0154_tariff_lists.sql', 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => !/^(--[^\n]*\n)*\s*CREATE TABLE/i.test(s));
    expect(statements).toHaveLength(2);
    const sentinel = new Error('rollback');
    let after: TariffHistoryRow[] = [];
    let ledger: { effective_date: string; backfilled: boolean; saved_ms: number }[] = [];
    const created = new Map<string, number>();
    let createdMaxBefore: (readonly [string, number])[] = [];
    let createdMax: (readonly [string, number])[] = [];
    await expect(
      db.transaction(async (tx) => {
        let at = Date.UTC(2026, 0, 1);
        for (const r of pre) {
          at += 86_400_000;
          created.set(`${r.minDensity}|${r.effectiveDate}`, at);
          await tx.insert(calcFreightTariffs).values({
            zone,
            minDensity: r.minDensity.toFixed(2),
            maxDensity: r.maxDensity === null ? null : r.maxDensity.toFixed(2),
            priceUsd: r.priceUsd.toFixed(4),
            perKg: r.perKg,
            effectiveDate: r.effectiveDate,
            createdAt: new Date(at),
          });
        }
        // What the AI's `tariffChangedAt` reads: on each day, the newest `created_at` of any row in force by then.
        const changedBy = async () => {
          const out: (readonly [string, number])[] = [];
          for (let d = '2025-12-31'; d <= '2027-01-02'; d = addDays(d, 1)) {
            const [r] = (await tx.execute(sql`
              SELECT (extract(epoch FROM max(created_at)) * 1000)::float8 AS ms
                FROM calc_freight_tariffs WHERE zone = ${zone} AND effective_date <= ${d}::date`)) as unknown as {
              ms: number | null;
            }[];
            out.push([d, r?.ms === null || r?.ms === undefined ? -1 : Number(r.ms)] as const);
          }
          return out;
        };
        createdMaxBefore = await changedBy();
        for (const s of statements) await tx.execute(sql.raw(s));
        createdMax = await changedBy();
        const rows = await tx.select().from(calcFreightTariffs).where(eq(calcFreightTariffs.zone, zone));
        after = rows.map((r) => ({
          zone,
          minDensity: Number(r.minDensity),
          maxDensity: r.maxDensity === null ? null : Number(r.maxDensity),
          priceUsd: Number(r.priceUsd),
          perKg: r.perKg,
          effectiveDate: r.effectiveDate,
        }));
        ledger = (await tx.execute(sql`
          SELECT effective_date::text AS effective_date, backfilled, (extract(epoch FROM saved_at) * 1000)::float8 AS saved_ms
            FROM calc_tariff_lists WHERE zone = ${zone} ORDER BY effective_date`)) as unknown as typeof ledger;
        throw sentinel;
      }),
    ).rejects.toBe(sentinel);
    // The oracle is HEAD's (2630dd9) per-floor rule, verbatim — not `historyAsLists`, which is new code restating
    // it and also D3's fallback, so a shared mistake would pass both (judge T5, #166).
    const desc = [...pre].sort((a, b) => (a.effectiveDate < b.effectiveDate ? 1 : a.effectiveDate > b.effectiveDate ? -1 : 0));
    for (let d = '2025-12-31'; d <= '2027-01-02'; d = addDays(d, 1)) {
      expect(bandsAsOf(after, d), d).toEqual(headBandsAsOf(desc, d));
      expect(bandsAsOf(historyAsLists(pre), d), d).toEqual(headBandsAsOf(desc, d));
    }
    // …and in figures typed by hand, on the days that matter.
    expect(bandsAsOf(after, '2026-06-01').map((b) => [b.minDensity, b.priceUsd])).toEqual([[1, 112], [101, 140], [201, 0.55]]);
    expect(bandsAsOf(after, '2026-11-20').map((b) => [b.minDensity, b.maxDensity, b.priceUsd])).toEqual([
      [1, 100, 112],
      [101, 250, 150],
      [201, null, 0.55],
    ]);
    // No new date appears (the truck-bill panel's versions, `copyDraft`'s `tariffFrom`), and on no day does the
    // newest write in force move (the AI's `tariffChangedAt` — a copy carries its source's time, never a new one).
    expect([...new Set(after.map((r) => r.effectiveDate))].sort()).toEqual([...new Set(pre.map((r) => r.effectiveDate))].sort());
    expect(createdMax).toEqual(createdMaxBefore);
    // Each list's record comes from ITS OWN date's rows — never a copy carrying another date's time (judge MPC-7).
    expect(ledger.map((l) => l.effective_date)).toEqual(['2026-01-01', '2026-03-01', '2026-06-01', '2026-11-20', '2027-01-01']);
    expect(ledger.every((l) => l.backfilled)).toBe(true);
    expect(ledger.find((l) => l.effective_date === '2026-06-01')!.saved_ms).toBe(created.get('101|2026-06-01'));
    expect(ledger.find((l) => l.effective_date === '2026-11-20')!.saved_ms).toBe(created.get('101|2026-11-20'));
    expect(ledger.find((l) => l.effective_date === '2027-01-01')!.saved_ms).toBe(created.get('1|2027-01-01'));
  });
});

describe('saveTariffList — the ONE writer (D4)', () => {
  it('a whole list from a date: refused on a stale page, a wrong base, the same list; written whole otherwise', async () => {
    const view = (await zoneView('kashgar'))!;
    const base = view.current!;
    const next = base.bands.map((b) => (b.min === 101 ? { ...b, price: b.price + 5 } : b));
    const input = { zone: 'kashgar', date: FAR, bands: next, seenStamp: view.stamp, baseDate: base.date };

    await expect(saveTariffList({ ...input, seenStamp: 'stale' }, ctx())).rejects.toMatchObject({ code: 'tariff_changed' });
    await expect(saveTariffList({ ...input, baseDate: '' }, ctx())).rejects.toMatchObject({ code: 'tariff_base' });
    await expect(saveTariffList({ ...input, bands: base.bands }, ctx())).rejects.toMatchObject({ code: 'tariff_same' });
    await expect(saveTariffList({ ...input, date: addDays(TODAY, -1) }, ctx())).rejects.toMatchObject({ code: 'tariff_past' });
    await expect(saveTariffList({ ...input, zone: 'xorgos' }, ctx())).rejects.toMatchObject({ code: 'tariff_zone_unknown' });
    await expect(saveTariffList({ ...input, bands: next.slice(0, -1) }, ctx())).rejects.toMatchObject({ code: 'tariff_gap' });

    try {
      const before = Date.now();
      expect(await saveTariffList(input, ctx())).toEqual({ replaced: false });
      // Read back: the day before the list stays the seeded column; from its date it is the new list, whole.
      expect(toList((await tariffFor(addDays(FAR, -1))).filter((b) => b.zone === 'kashgar'))).toEqual(base.bands);
      expect(toList((await tariffFor(FAR)).filter((b) => b.zone === 'kashgar'))).toEqual(next);
      const rows = await db
        .select({ at: calcFreightTariffs.createdAt })
        .from(calcFreightTariffs)
        .where(and(eq(calcFreightTariffs.zone, 'kashgar'), eq(calcFreightTariffs.effectiveDate, FAR)));
      expect(rows).toHaveLength(next.length);
      // Stamped when written, never at the transaction's start (judge MR-8) — and ONE moment for the whole list, so
      // «when did the column change» (its newest row) is every band's own time (CI's 1 ms mismatch, #1879).
      for (const r of rows) expect(r.at.getTime()).toBeGreaterThanOrEqual(before - 1_000);
      const moments = (await db.execute(sql`
        SELECT count(DISTINCT created_at)::int AS n FROM calc_freight_tariffs
         WHERE zone = 'kashgar' AND effective_date = ${FAR}::date`)) as unknown as { n: number }[];
      expect(moments[0]!.n).toBe(1);
      const [rec] = await db
        .select()
        .from(calcTariffLists)
        .where(and(eq(calcTariffLists.zone, 'kashgar'), eq(calcTariffLists.effectiveDate, FAR)));
      expect(rec).toMatchObject({ savedBy: actorId, backfilled: false });
      const audits = await db
        .select({ action: auditLog.action, after: auditLog.after })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.entityType, 'calc_tariff_list'),
            eq(auditLog.entityId, tariffListAuditId('kashgar', FAR)),
            // audit_log refuses DELETE: an earlier run on this database left its own rows under the same id.
            gte(auditLog.createdAt, new Date(before - 1_000)),
          ),
        );
      expect(audits.map((a) => a.action)).toEqual(['create']);

      // The same date again, from the page as it now stands: a REPLACE, built on that list.
      const again = (await zoneView('kashgar'))!;
      const third = next.map((b) => (b.min === 151 ? { ...b, price: b.price + 1 } : b));
      await expect(
        saveTariffList({ zone: 'kashgar', date: FAR, bands: third, seenStamp: again.stamp, baseDate: base.date }, ctx()),
      ).rejects.toMatchObject({ code: 'tariff_base' });
      expect(
        await saveTariffList({ zone: 'kashgar', date: FAR, bands: third, seenStamp: again.stamp, baseDate: FAR }, ctx()),
      ).toEqual({ replaced: true });
      expect(toList((await tariffFor(FAR)).filter((b) => b.zone === 'kashgar'))).toEqual(third);
    } finally {
      await dropZoneRows('kashgar', FAR);
    }
  });

  it('a list saved over one 0154 backfilled is a person’s save from then on (review WRITER-1)', async () => {
    const view = (await zoneView('kashgar'))!;
    const base = view.current!;
    // The shape 0154 leaves: rows typed at a date before the lists, and the record it backfilled for them.
    await rawRows(
      'kashgar',
      base.bands.map((b) => ({ min: b.min, max: b.max, price: b.price + 2, perKg: b.perKg, date: FAR })),
    );
    await db.insert(calcTariffLists).values({ zone: 'kashgar', effectiveDate: FAR, backfilled: true });
    try {
      const mid = (await zoneView('kashgar'))!;
      expect(mid.future.find((f) => f.date === FAR)!.backfilled).toBe(true);
      const next = mid.future.find((f) => f.date === FAR)!.bands.map((b) => (b.min === 1 ? { ...b, price: b.price + 1 } : b));
      await saveTariffList({ zone: 'kashgar', date: FAR, bands: next, seenStamp: mid.stamp, baseDate: FAR }, ctx());
      const [rec] = await db
        .select()
        .from(calcTariffLists)
        .where(and(eq(calcTariffLists.zone, 'kashgar'), eq(calcTariffLists.effectiveDate, FAR)));
      expect(rec).toMatchObject({ savedBy: actorId, backfilled: false });
      expect((await zoneView('kashgar'))!.future.find((f) => f.date === FAR)!.backfilled).toBe(false);
    } finally {
      await dropZoneRows('kashgar', FAR);
    }
  });

  it('a list never reaches past the next one — the page names it (judge MR-2: the rule, as stored)', async () => {
    const view = (await zoneView('cn'))!;
    const base = view.current!;
    const later = addDays(FAR, 10);
    const raised = base.bands.map((b) => ({ ...b, price: b.price + 10 }));
    try {
      await saveTariffList({ zone: 'cn', date: later, bands: raised, seenStamp: view.stamp, baseDate: base.date }, ctx());
      const mid = (await zoneView('cn'))!;
      const fix = base.bands.map((b) => (b.min === 1 ? { ...b, price: 99 } : b));
      await saveTariffList({ zone: 'cn', date: FAR, bands: fix, seenStamp: mid.stamp, baseDate: base.date }, ctx());
      expect((await tariffFor(FAR)).find((b) => b.zone === 'cn' && b.minDensity === 1)!.priceUsd).toBe(99);
      // From the later list's date its own column stands — the fix is not in it.
      expect((await tariffFor(later)).find((b) => b.zone === 'cn' && b.minDensity === 1)!.priceUsd).toBe(base.bands[0]!.price + 10);
    } finally {
      await dropZoneRows('cn', FAR);
      await dropZoneRows('cn', later);
    }
  });
});

describe('«↩ Oldingi narxlarni qaytarish» brings back what today’s LAST save replaced (judge OWN-4)', () => {
  it('after one save: the list before it; after a second save the same day: the first one; never a no-op', async () => {
    // The writer and the reader both take «today» — here the far day, so nothing a reader of the real today sees moves.
    const asOf = new Date(`${FAR}T07:00:00Z`);
    const view = (await tariffLists(FAR)).zones.find((z) => z.zone === 'kashgar')!;
    const seeded = view.current!;
    const first = seeded.bands.map((b) => (b.min === 1 ? { ...b, price: b.price + 7 } : b));
    const second = first.map((b) => (b.min === 101 ? { ...b, price: b.price + 7 } : b));
    try {
      await saveTariffList({ zone: 'kashgar', date: FAR, bands: first, seenStamp: view.stamp, baseDate: seeded.date }, ctx(), asOf);
      const once = (await tariffLists(FAR)).zones.find((z) => z.zone === 'kashgar')!;
      expect(once.undo).toEqual({ date: seeded.date, bands: seeded.bands });
      await saveTariffList({ zone: 'kashgar', date: FAR, bands: second, seenStamp: once.stamp, baseDate: FAR }, ctx(), asOf);
      const twice = (await tariffLists(FAR)).zones.find((z) => z.zone === 'kashgar')!;
      expect(twice.undo).toEqual({ date: FAR, bands: first });
      // Brought back: the undo now offers the list it replaced, never the same list again.
      await saveTariffList({ zone: 'kashgar', date: FAR, bands: first, seenStamp: twice.stamp, baseDate: FAR }, ctx(), asOf);
      const back = (await tariffLists(FAR)).zones.find((z) => z.zone === 'kashgar')!;
      expect(back.undo).toEqual({ date: FAR, bands: second });
    } finally {
      await dropZoneRows('kashgar', FAR);
    }
  });
});

describe('deleteTariffList — only a list dated after today (D5)', () => {
  it('today and the past are refused; a future list goes whole, with its record and an audit row', async () => {
    const view = (await zoneView('kashgar'))!;
    await expect(deleteTariffList({ zone: 'kashgar', date: TODAY, seenStamp: view.stamp }, ctx())).rejects.toMatchObject({
      code: 'tariff_past',
    });
    const next = view.current!.bands.map((b) => (b.min === 1 ? { ...b, price: b.price + 3 } : b));
    try {
      await saveTariffList({ zone: 'kashgar', date: FAR, bands: next, seenStamp: view.stamp, baseDate: view.current!.date }, ctx());
      const now = (await zoneView('kashgar'))!;
      await expect(deleteTariffList({ zone: 'kashgar', date: FAR, seenStamp: view.stamp }, ctx())).rejects.toMatchObject({
        code: 'tariff_changed',
      });
      await deleteTariffList({ zone: 'kashgar', date: FAR, seenStamp: now.stamp }, ctx());
      expect(toList((await tariffFor(FAR)).filter((b) => b.zone === 'kashgar'))).toEqual(view.current!.bands);
      const recs = await db.select().from(calcTariffLists).where(and(eq(calcTariffLists.zone, 'kashgar'), eq(calcTariffLists.effectiveDate, FAR)));
      expect(recs).toHaveLength(0);
      const audits = await db
        .select({ action: auditLog.action })
        .from(auditLog)
        .where(and(eq(auditLog.entityType, 'calc_tariff_list'), eq(auditLog.entityId, tariffListAuditId('kashgar', FAR))));
      expect(audits.map((a) => a.action)).toContain('delete');
    } finally {
      await dropZoneRows('kashgar', FAR);
    }
  });
});

describe('a mistyped zone — out of the lists at once, then deleted or moved (D5/D6, judge MR-6)', () => {
  it('tariffZones asks the known names; the page lists the stray with its open jobs; delete waits for them', async () => {
    const stray = `xorgos_${SUFFIX}`;
    await rawRows(stray, [{ min: 1, max: null, price: 90, date: FAR }]);
    try {
      expect(await tariffZones(FAR)).not.toContain(stray);
      expect((await tariffFor(FAR)).some((b) => b.zone === stray)).toBe(true);
      const [job] = await db
        .insert(calcRequests)
        .values({ entityType: 'deal', entityId: uuidv4(), requestedBy: actorId, itemCount: 1, section: 'yolkira', dueAt: new Date(Date.now() + 3_600_000), freightZone: stray })
        .returning({ id: calcRequests.id });
      madeRequests.push(job!.id);
      const view = (await zoneView(stray))!;
      expect(view.known).toBe(false);
      expect(view.openJobs).toEqual([job!.id]);
      await expect(deleteTariffZone({ zone: 'cn', seenStamp: view.stamp }, ctx())).rejects.toMatchObject({ code: 'tariff_zone_known' });
      await expect(deleteTariffZone({ zone: stray, seenStamp: view.stamp }, ctx())).rejects.toMatchObject({ code: 'tariff_zone_in_use' });
      // Sealed: a version of a freight section — what the nazorat's band check reads.
      await db.update(calcRequests).set({ completedAt: new Date(), completedVia: 'sealed', currentVersionNo: 1 }).where(eq(calcRequests.id, job!.id));
      await db.insert(calcVersions).values({
        requestId: job!.id,
        versionNo: 1,
        sealedBy: actorId,
        validUntil: new Date(Date.now() + 86_400_000),
        section: 'yolkira',
        totalUsd: '90',
      });
      // A yo'lkira job answered «Готово» (no seal) and a SEALED rastamojka one: closed, but neither has a band check to
      // lose (fixes' review MW-3) — the rastamojka one sealed, so the section clause is what keeps it out.
      for (const [section, seal] of [['yolkira', false], ['rastamojka', true]] as const) {
        const [other] = await db
          .insert(calcRequests)
          .values({
            entityType: 'deal',
            entityId: uuidv4(),
            requestedBy: actorId,
            itemCount: 1,
            section,
            dueAt: new Date(Date.now() + 3_600_000),
            freightZone: stray,
            completedAt: new Date(),
            completedVia: seal ? 'sealed' : 'task',
            currentVersionNo: seal ? 1 : 0,
          })
          .returning({ id: calcRequests.id });
        madeRequests.push(other!.id);
        if (seal) {
          await db.insert(calcVersions).values({
            requestId: other!.id,
            versionNo: 1,
            sealedBy: actorId,
            validUntil: new Date(Date.now() + 86_400_000),
            section,
            totalUsd: '40',
          });
        }
      }
      // Its correction, sealed on the same zone: the chain counts ONCE — the nazorat reads only the newest standing
      // seal (`measurableRequestSql`, the independent check MW3-COUNT).
      const [fix] = await db
        .insert(calcRequests)
        .values({
          entityType: 'deal',
          entityId: uuidv4(),
          requestedBy: actorId,
          itemCount: 1,
          section: 'yolkira',
          dueAt: new Date(Date.now() + 3_600_000),
          freightZone: stray,
          supersedesRequestId: job!.id,
          completedAt: new Date(),
          completedVia: 'sealed',
          currentVersionNo: 1,
        })
        .returning({ id: calcRequests.id });
      madeRequests.push(fix!.id);
      await db.insert(calcVersions).values({
        requestId: fix!.id,
        versionNo: 1,
        sealedBy: actorId,
        validUntil: new Date(Date.now() + 86_400_000),
        section: 'yolkira',
        totalUsd: '95',
      });
      // A CLOSED job does not hold the 🗑 — the page counts the sealed freight ones for the confirm (MONEY-2, MW-3).
      const closed = (await zoneView(stray))!;
      expect(closed.openJobs).toEqual([]);
      expect(closed.sealedJobs).toBe(1);
      const before = new Date();
      expect(await deleteTariffZone({ zone: stray, seenStamp: closed.stamp }, ctx())).toEqual({ rows: 1 });
      expect((await tariffFor(FAR)).some((b) => b.zone === stray)).toBe(false);
      // Every list it held is in the audit with its prices, so a wrong 🗑 can be typed back (review WRITER-5).
      const [audit] = await db
        .select({ before: auditLog.before })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.entityType, 'calc_tariff_list'),
            eq(auditLog.entityId, tariffListAuditId(stray, '*')),
            gte(auditLog.createdAt, before),
          ),
        );
      expect(audit!.before).toMatchObject({
        zone: stray,
        rows: 1,
        sealedJobs: 1,
        lists: [{ date: FAR, bands: [{ min: 1, max: null, price: 90, perKg: false }] }],
      });
    } finally {
      await dropZoneRows(stray);
    }
  });

  it('«→ Ko‘chirish»: onto a known zone with no rows, EVERY job following — never merged into a column', async () => {
    const stray = `khorgos_${SUFFIX}`;
    const horgos = await db.select({ n: sql<number>`count(*)::int` }).from(calcFreightTariffs).where(eq(calcFreightTariffs.zone, 'horgos'));
    expect(horgos[0]!.n, 'horgos already has rows — this test would merge into them').toBe(0);
    // Two lists (flipped 2026-12-09, his «1 a» — §9): Horgos FOLLOWS Kashgar from that day, so the list dated before
    // it keeps its days and the one after it is moved but never read.
    await rawRows(stray, [
      { min: 1, max: null, price: 90, date: '2026-11-01' },
      { min: 1, max: null, price: 95, date: FAR },
    ]);
    try {
      const [job] = await db
        .insert(calcRequests)
        .values({ entityType: 'deal', entityId: uuidv4(), requestedBy: actorId, itemCount: 1, section: 'yolkira', dueAt: new Date(Date.now() + 3_600_000), freightZone: stray })
        .returning({ id: calcRequests.id });
      madeRequests.push(job!.id);
      // A CLOSED job follows too (review MONEY-2): the nazorat's band check reads the request's zone at its seal day,
      // and left on the old name it would read a column that no longer exists.
      const [old] = await db
        .insert(calcRequests)
        .values({
          entityType: 'deal',
          entityId: uuidv4(),
          requestedBy: actorId,
          itemCount: 1,
          section: 'yolkira',
          dueAt: new Date(Date.now() + 3_600_000),
          freightZone: stray,
          completedAt: new Date(),
        })
        .returning({ id: calcRequests.id });
      madeRequests.push(old!.id);
      const view = (await zoneView(stray))!;
      // Closed but never sealed: it moves along, and no band check is counted for it (MW-3).
      expect(view.sealedJobs).toBe(0);
      await expect(renameTariffZone({ from: stray, to: 'kashgar', seenStamp: view.stamp }, ctx())).rejects.toMatchObject({
        code: 'tariff_zone_taken',
      });
      await expect(renameTariffZone({ from: 'cn', to: 'horgos', seenStamp: view.stamp }, ctx())).rejects.toMatchObject({
        code: 'tariff_zone_known',
      });
      expect(await renameTariffZone({ from: stray, to: 'horgos', seenStamp: view.stamp }, ctx())).toEqual({ rows: 2 });
      // Its own past, kept for the days before the follow…
      expect((await tariffFor('2026-11-15')).filter((b) => b.zone === 'horgos').map((b) => b.priceUsd)).toEqual([90]);
      // …and from the follow Kashgar's column under the name — never the moved 95.
      const far = await tariffFor(FAR);
      const strip = (z: string) => far.filter((b) => b.zone === z).map(({ zone: _z, ...b }) => b);
      expect(strip('horgos')).toEqual(strip('kashgar'));
      expect(strip('horgos').map((b) => b.priceUsd)).not.toContain(95);
      const after = (await zoneView('horgos'))!;
      expect(after.ownRows).toBe(true);
      expect(after.past.map((l) => l.date)).toEqual(['2026-11-01']);
      expect(after.unread.map((l) => l.date)).toEqual([FAR]);
      expect(after.current).toBeNull();
      // The move's audit names the dates the follow will never read (review W4).
      const audit = await db
        .select({ after: auditLog.after })
        .from(auditLog)
        .where(and(eq(auditLog.entityType, 'calc_tariff_list'), eq(auditLog.entityId, tariffListAuditId(stray, '*'))))
        .orderBy(auditLog.createdAt);
      // `stray` carries this run's suffix, so every row read here is this run's.
      expect(audit.at(-1)?.after).toMatchObject({ zone: 'horgos', rows: 2, unread: [FAR], follows: { zone: 'kashgar' } });
      const moved = await db
        .select({ id: calcRequests.id, zone: calcRequests.freightZone })
        .from(calcRequests)
        .where(inArray(calcRequests.id, [job!.id, old!.id]));
      expect(moved.map((m) => m.zone)).toEqual(['horgos', 'horgos']);
    } finally {
      await dropZoneRows(stray);
      await dropZoneRows('horgos');
    }
  });
});

describe('the 🗑 and the move wait for a correction in flight (the independent check MW1-RACE)', () => {
  /** A transaction on its own connection — the correction `recalcFromSealed` keeps open while it copies the job. */
  async function withHolder(run: (held: postgres.ReservedSql) => Promise<void>) {
    const helper = postgres(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/gsr_dev', { max: 1, onnotice: () => {} });
    const held = await helper.reserve();
    try {
      await run(held);
    } finally {
      held.release();
      await helper.end();
    }
  }
  /** Is somebody waiting on a lock? Asked through the POOL — pg_stat_activity freezes inside an open transaction. */
  async function someoneWaits(): Promise<boolean> {
    for (let i = 0; i < 250; i += 1) {
      const rows = (await db.execute(sql`
        SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`)) as unknown as { n: number }[];
      if (Number(rows[0]?.n ?? 0) > 0) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  }
  async function parentOn(zone: string): Promise<string> {
    const [p] = await db
      .insert(calcRequests)
      .values({ entityType: 'deal', entityId: uuidv4(), requestedBy: actorId, itemCount: 1, section: 'yolkira', dueAt: new Date(Date.now() + 3_600_000), freightZone: zone, completedAt: new Date(), completedVia: 'sealed' })
      .returning({ id: calcRequests.id });
    madeRequests.push(p!.id);
    return p!.id;
  }
  /** The correction's own two steps: the parent FOR UPDATE, then the child on the stray zone — not yet committed. */
  async function openCorrection(held: postgres.ReservedSql, parent: string, zone: string): Promise<string> {
    const child = uuidv4();
    madeRequests.push(child);
    await held`BEGIN`;
    await held`SELECT 1 FROM calc_requests WHERE id = ${parent} FOR UPDATE`;
    await held`INSERT INTO calc_requests (id, entity_type, entity_id, requested_by, item_count, section, due_at, freight_zone, supersedes_request_id)
               VALUES (${child}, 'deal', ${uuidv4()}, ${actorId}, 1, 'yolkira', now() + interval '1 hour', ${zone}, ${parent})`;
    return child;
  }

  it('🗑 waits, then sees the correction as an open job and refuses', async () => {
    const stray = `xr_del_${SUFFIX}`;
    await rawRows(stray, [{ min: 1, max: null, price: 90, date: FAR }]);
    try {
      const parent = await parentOn(stray);
      const view = (await zoneView(stray))!;
      await withHolder(async (held) => {
        await openCorrection(held, parent, stray);
        const del = deleteTariffZone({ zone: stray, seenStamp: view.stamp }, ctx()).then(
          () => 'deleted',
          (e: { code?: string }) => e.code ?? 'error',
        );
        expect(await someoneWaits()).toBe(true);
        await held`COMMIT`;
        expect(await del).toBe('tariff_zone_in_use');
      });
      expect((await tariffFor(FAR)).some((b) => b.zone === stray)).toBe(true);
    } finally {
      await dropZoneRows(stray);
    }
  });

  it('«→ Ko‘chirish» waits, then takes the correction along with its parent', async () => {
    const stray = `xr_mv_${SUFFIX}`;
    const horgos = await db.select({ n: sql<number>`count(*)::int` }).from(calcFreightTariffs).where(eq(calcFreightTariffs.zone, 'horgos'));
    expect(horgos[0]!.n, 'horgos already has rows — this test would merge into them').toBe(0);
    await rawRows(stray, [{ min: 1, max: null, price: 90, date: FAR }]);
    try {
      const parent = await parentOn(stray);
      const view = (await zoneView(stray))!;
      let child = '';
      await withHolder(async (held) => {
        child = await openCorrection(held, parent, stray);
        const move = renameTariffZone({ from: stray, to: 'horgos', seenStamp: view.stamp }, ctx());
        expect(await someoneWaits()).toBe(true);
        await held`COMMIT`;
        expect(await move).toEqual({ rows: 1 });
      });
      const zones = await db
        .select({ id: calcRequests.id, zone: calcRequests.freightZone })
        .from(calcRequests)
        .where(inArray(calcRequests.id, [parent, child]));
      expect(zones.map((z) => z.zone)).toEqual(['horgos', 'horgos']);
    } finally {
      await dropZoneRows(stray);
      await dropZoneRows('horgos');
    }
  });
});

describe('the page’s reader (D7)', () => {
  it('the seeded columns are lists with their record — rows are the truth, the record is provenance (judge MR-5)', async () => {
    const { ready, zones } = await tariffLists(TODAY);
    expect(ready).toBe(true);
    for (const zone of ['cn', 'kashgar']) {
      const z = zones.find((x) => x.zone === zone)!;
      expect(z.known).toBe(true);
      expect(z.current, zone).not.toBeNull();
      expect(z.current!.bands.length).toBeGreaterThanOrEqual(12);
      expect(z.current!.problem, zone).toBeNull();
    }
    const horgos = zones.find((x) => x.zone === 'horgos')!;
    expect(horgos.known).toBe(true);
    // His «1 a» (§9): Horgos reads Kashgar's column — no list of its own, nothing unread, Kashgar names it.
    expect(horgos.follows).toEqual({ zone: 'kashgar', from: '2026-12-09' });
    expect(horgos.current).toBeNull();
    expect(horgos.past).toEqual([]);
    expect(horgos.unread).toEqual([]);
    expect(horgos.ownRows).toBe(false);
    expect(zones.find((x) => x.zone === 'kashgar')!.followedBy).toEqual(['horgos']);
    // The seed writes each seeded list's record (nobody saved it — «boshlang‘ich tarif»), after `migrate` made the
    // table: on a fresh database 0154's backfill has nothing to read (judge T8).
    const recs = await db.select().from(calcTariffLists).where(eq(calcTariffLists.effectiveDate, '2026-01-01'));
    for (const zone of ['cn', 'kashgar']) {
      expect(recs.find((r) => r.zone === zone), zone).toMatchObject({ savedBy: null, backfilled: false });
    }
  });
});
