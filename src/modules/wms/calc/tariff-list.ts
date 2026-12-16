import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { db, type Tx } from '@/modules/platform/db/client';
import { writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { calendarDay, tashkentDay } from '@/modules/platform/time/tashkent';
import { CalcError, openRequestSql } from './service';
import { currentVersionSql, measurableRequestSql } from './version-set';
import {
  columnProblem,
  followOf,
  followersOf,
  isKnownTariffZone,
  listContentKey,
  listRefusal,
  ownLists,
  storedBand,
  tariffListLockKey,
  type TariffHistoryRow,
  type TariffListBand,
} from './tariff-rule';
import { tariffListsReady } from './tariff-read';
import { KNOWN_TARIFF_ZONES } from './tariff-seed';
import type { ColumnProblem } from '../costing/freight-types';

/**
 * The freight tariff's ONE writer and the page's reader (docs/TARIF-ROYXAT.md D4-D7).
 *
 * A zone's column is a dated LIST (D1, `bandsAsOf`): saving writes a whole list at one date and nothing else, so a
 * band dropped from the column is gone from that date on and a moved edge leaves no ghost behind it. His 2.5 b
 * («faqat bugundan»): the date is today or later, never a past day — a mistake is corrected from today and the
 * past days keep what they priced, so a sealed quote, a frozen bill copy and the nazorat check read the same
 * figures tomorrow as they did yesterday.
 */

export type { TariffListBand };

/** One list of a zone, for the page. */
export type TariffListView = {
  date: string;
  bands: TariffListBand[];
  /** Who saved it and when — null on a list older than 0154's record (the page says «—»). */
  savedByName: string | null;
  savedAt: string | null;
  /** The list was typed row by row before 0154 (judge OWN-8) — nobody «saved» it whole. */
  backfilled: boolean;
  problem: ColumnProblem | null;
};

export type TariffZoneView = {
  zone: string;
  known: boolean;
  /**
   * The list in force today, or null (no list on or before today — the zone prices nothing yet). A FOLLOWER's is null:
   * its column today is its source's (`follows`), drawn on the source's card.
   */
  current: TariffListView | null;
  /** Lists dated after today, soonest first — each one replaces the column on its date. */
  future: TariffListView[];
  /** Lists before the current one, newest first — a follower's: its OWN lists dated before `follows.from`. */
  past: TariffListView[];
  /**
   * Another zone's column this one reads from a date (docs/TARIF-ROYXAT.md §9, `TARIF_ZONE_FOLLOWS`) — the card says
   * so instead of drawing an editor (a follower's list is refused, `tariff_zone_follows`).
   */
  follows: { zone: string; from: string } | null;
  /** Zones that read THIS zone's column — its card, its editor and its 🗑 say they move with it. */
  followedBy: string[];
  /**
   * A follower only: its OWN lists dated `follows.from` or later — kept, never read (the follow outranks them), each
   * with a 🗑 that changes no price (review OWN-2).
   */
  unread: TariffListView[];
  /** The zone has any row at all — exactly what `renameTariffZone`'s `tariff_zone_taken` reads (the move's targets). */
  ownRows: boolean;
  /** The compare-and-set stamp of the zone's rows as the page read them (see `zoneStamp`). */
  stamp: string;
  /** A stray zone only: the open calculations still priced on it — the 🗑 is refused while there are any. */
  openJobs: string[];
  /**
   * A stray zone only: the SEALED freight calculations that name it — exactly what the nazorat's band check reads
   * (a sealed version of a section with freight; review MONEY-2, then the fixes' review MW-3: a handed-back or
   * «Готово»-answered job and a rastamojka-only one have no band check to lose). The move takes them along; a 🗑 says
   * in its confirm that their band check loses its column.
   */
  sealedJobs: number;
  /**
   * A stray zone only: the Tashkent day each of those sealed jobs' CURRENT version was sealed on (the day the nazorat
   * reads its column on) — a move onto a follower says how many of them are re-judged against the source (MH-1).
   */
  sealedDays: string[];
  /**
   * The list today's last save REPLACED — what «↩ Oldingi narxlarni qaytarish» brings back (judge OWN-4: not merely
   * the newest list before today, which is wrong after two saves in one day). null: no list dated today, the save is
   * not on record (0154's backfill), or it equals today's list (the press could only end in `tariff_same`).
   */
  undo: { date: string; bands: TariffListBand[] } | null;
};

/** The audit row's id for a (zone, date) list — `audit_log.entity_id` is a uuid. */
const TARIFF_LIST_NS = '6f1d2c4e-8a3b-4e5f-9c7d-2b1a0e3f4d56';
export function tariffListAuditId(zone: string, date: string): string {
  return uuidv5(`${zone}|${date}`, TARIFF_LIST_NS);
}

/**
 * The zone's rows as one stamp — every row, its band, price, unit, date and the moment it was written. The editor
 * posts the stamp the page was drawn with and the save compares it under the zone's lock, so a colleague's save or
 * delete in the same zone since the page was opened is refused (`tariff_changed`) instead of being overwritten by a
 * list prefilled from what is no longer there. Read from the ROWS, not from `calc_tariff_lists`, so a row written
 * any other way (the seed, a test) moves it too.
 */
const STAMP_SOURCE = sql`coalesce(string_agg(
             effective_date::text || ':' || min_density::text || ':' || coalesce(max_density::text, '') || ':' ||
             price_usd::text || ':' || per_kg::text || ':' ||
             (extract(epoch FROM created_at) * 1000000)::bigint::text,
             ',' ORDER BY effective_date, min_density), '')`;
const stampOf = (source: string) => createHash('sha256').update(source).digest('hex').slice(0, 16);

async function zoneStamp(runner: typeof db | Tx, zone: string): Promise<string> {
  const rows = (await runner.execute(sql`
    SELECT ${STAMP_SOURCE} AS s FROM calc_freight_tariffs WHERE zone = ${zone}`)) as unknown as { s: string }[];
  return stampOf(rows[0]?.s ?? '');
}

/**
 * Every zone's stamp in ONE statement, read BEFORE the page reads the rows (review MONEY-1): a save landing between
 * the two reads then leaves the page holding an OLD stamp beside the new rows, and the editor's save is refused
 * (`tariff_changed`) — the safe direction. Read after the rows, a stamp could vouch for rows the page never drew and
 * a list prefilled from the old column would overwrite the colleague's new one. A zone with no rows hashes ''.
 */
async function allZoneStamps(): Promise<Map<string, string>> {
  const rows = (await db.execute(sql`
    SELECT zone, ${STAMP_SOURCE} AS s FROM calc_freight_tariffs GROUP BY zone`)) as unknown as { zone: string; s: string }[];
  return new Map(rows.map((r) => [r.zone, stampOf(r.s)]));
}

/** What today's newest save of a zone's list replaced, from its audit row — `before` is the list in force there. */
async function undoOf(
  zone: string,
  today: string,
  now: readonly TariffListBand[],
): Promise<{ date: string; bands: TariffListBand[] } | null> {
  const rows = (await db.execute(sql`
    SELECT before FROM audit_log
     WHERE entity_type = 'calc_tariff_list' AND entity_id = ${tariffListAuditId(zone, today)}::uuid AND before IS NOT NULL
     ORDER BY created_at DESC LIMIT 1`)) as unknown as { before: { date?: unknown; bands?: unknown } | null }[];
  const before = rows[0]?.before;
  if (!before || typeof before.date !== 'string' || !Array.isArray(before.bands)) return null;
  const bands = (before.bands as Record<string, unknown>[]).flatMap((b) =>
    typeof b.min === 'number' && typeof b.price === 'number' && typeof b.perKg === 'boolean' && (b.max === null || typeof b.max === 'number')
      ? [{ min: b.min, max: b.max as number | null, price: b.price, perKg: b.perKg }]
      : [],
  );
  bands.sort((a, b) => a.min - b.min);
  if (bands.length === 0 || listContentKey(bands) === listContentKey(now)) return null;
  return { date: before.date, bands };
}

/** The open calculations priced on a zone — a stray zone's card names them (its 🗑 waits for them, judge OWN-6). */
async function openJobsOn(zone: string): Promise<string[]> {
  const rows = (await db.execute(sql`
    SELECT q.id FROM calc_requests q WHERE q.freight_zone = ${zone} AND ${openRequestSql('q')}
     ORDER BY q.requested_at LIMIT 20`)) as unknown as { id: string }[];
  return rows.map((r) => r.id);
}

/**
 * The calculations on a zone whose band check the nazorat reads (`calcActuals` → `freightBandCheck`): a sealed version,
 * of a section that carries freight, on a request no SEALED correction superseded — the nazorat's own clause
 * (`measurableRequestSql`, which reads the request as `r`), so a job sealed and corrected on the zone counts once
 * (the independent check MW3-COUNT). The nazorat's 90-day window is left out on purpose: an older seal still loses its
 * column, it is only off today's screen. One sentence for the page's count and the 🗑's audit (fixes' review MW-3).
 */
const sealedFreightWhere = (zone: string) => sql`
   WHERE r.freight_zone = ${zone} AND r.section <> 'rastamojka'
     AND EXISTS (SELECT 1 FROM calc_versions v WHERE v.request_id = r.id)
     AND ${measurableRequestSql()}`;
const sealedFreightJobsSql = (zone: string) => sql`SELECT count(*)::int AS n FROM calc_requests r ${sealedFreightWhere(zone)}`;

/**
 * Wait for every transaction holding a calculation on the zone, before the 🗑 counts them or the move moves them (the
 * independent check MW1-RACE). A correction (`recalcFromSealed`) holds its parent `FOR UPDATE` while it decides to
 * keep a stray zone and inserts the child on it; the child is invisible until that commits. Locking the zone's rows
 * waits on the parent, and the NEXT statement (READ COMMITTED: a new snapshot) sees the committed child — so the 🗑
 * refuses it as an open job and the move takes it along. The other order is safe already: a correction that starts
 * after this lock waits on its parent and then reads the zone's rows as the 🗑 / move left them.
 */
async function holdJobsOn(tx: Tx, zone: string): Promise<void> {
  await tx.execute(sql`SELECT 1 FROM calc_requests WHERE freight_zone = ${zone} FOR UPDATE`);
}

/** The same jobs, each as the Tashkent day its current version was sealed on (the nazorat's `currentVersion`). */
async function sealedDaysOn(zone: string): Promise<string[]> {
  const rows = (await db.execute(sql`
    SELECT (SELECT ((v.sealed_at AT TIME ZONE 'Asia/Tashkent')::date)::text FROM calc_versions v
             WHERE v.request_id = r.id AND ${currentVersionSql()}) AS day
      FROM calc_requests r ${sealedFreightWhere(zone)}
     ORDER BY 1`)) as unknown as { day: string }[];
  return rows.map((r) => r.day);
}

type RowForView = TariffHistoryRow & { savedByName: string | null; savedAt: string | null; backfilled: boolean };

/** Every list of every zone, for /admin/tarif and the VED's read-only copy. Pooled; never inside a transaction. */
export async function tariffLists(today: string = tashkentDay()): Promise<{ ready: boolean; zones: TariffZoneView[] }> {
  const ready = await tariffListsReady();
  const stamps = await allZoneStamps();
  const raw = (await db.execute(
    ready
      ? sql`SELECT t.zone, t.min_density, t.max_density, t.price_usd, t.per_kg, t.effective_date::text AS effective_date,
                   u.full_name AS saved_by_name, (extract(epoch FROM l.saved_at) * 1000)::float8 AS saved_ms,
                   coalesce(l.backfilled, true) AS backfilled
              FROM calc_freight_tariffs t
              LEFT JOIN calc_tariff_lists l ON l.zone = t.zone AND l.effective_date = t.effective_date
              LEFT JOIN users u ON u.id = l.saved_by`
      : sql`SELECT t.zone, t.min_density, t.max_density, t.price_usd, t.per_kg, t.effective_date::text AS effective_date,
                   NULL::text AS saved_by_name, NULL::float8 AS saved_ms, true AS backfilled
              FROM calc_freight_tariffs t`,
  )) as unknown as {
    zone: string;
    min_density: string;
    max_density: string | null;
    price_usd: string;
    per_kg: boolean;
    effective_date: string;
    saved_by_name: string | null;
    saved_ms: number | null;
    backfilled: boolean;
  }[];
  const meta = new Map<string, { savedByName: string | null; savedAt: string | null; backfilled: boolean }>();
  const history: TariffHistoryRow[] = raw.map((r) => {
    meta.set(`${r.zone}|${r.effective_date}`, {
      savedByName: r.saved_by_name,
      savedAt: r.saved_ms === null ? null : new Date(Number(r.saved_ms)).toISOString(),
      backfilled: r.backfilled,
    });
    return {
      zone: r.zone,
      minDensity: Number(r.min_density),
      maxDensity: r.max_density === null ? null : Number(r.max_density),
      priceUsd: Number(r.price_usd),
      perKg: r.per_kg,
      effectiveDate: r.effective_date,
    };
  });
  // One migration behind (D3): the rows are still written band by band, so they are shown as the lists the rule
  // reads — the same conversion the readers make. Each zone's OWN lists (§9): a follower's card never shows its
  // source's rows under its own name, and they would have no record to print «who saved it» from.
  const lists: RowForView[] = ownLists(history, ready).map((r) => ({
    ...r,
    ...(meta.get(`${r.zone}|${r.effectiveDate}`) ?? { savedByName: null, savedAt: null, backfilled: true }),
  }));

  const zones = [...new Set([...KNOWN_TARIFF_ZONES, ...lists.map((r) => r.zone)])];
  const out: TariffZoneView[] = [];
  for (const zone of zones) {
    const byDate = new Map<string, RowForView[]>();
    for (const r of lists) {
      if (r.zone !== zone) continue;
      const at = byDate.get(r.effectiveDate) ?? [];
      at.push(r);
      byDate.set(r.effectiveDate, at);
    }
    const views: TariffListView[] = [...byDate.entries()]
      .map(([date, rows]) => {
        const bands = rows
          .map((r) => ({ min: r.minDensity, max: r.maxDensity, price: r.priceUsd, perKg: r.perKg }))
          .sort((a, b) => a.min - b.min);
        return {
          date,
          bands,
          savedByName: rows[0]!.savedByName,
          savedAt: rows[0]!.savedAt,
          backfilled: rows[0]!.backfilled,
          problem: columnProblem(bands),
        };
      })
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const known = isKnownTariffZone(zone);
    const follows = followOf(zone);
    const sealedDays = known ? [] : await sealedDaysOn(zone);
    const common = {
      zone,
      known,
      follows,
      followedBy: followersOf(zone),
      ownRows: history.some((r) => r.zone === zone),
      stamp: stamps.get(zone) ?? stampOf(''),
      openJobs: known ? [] : await openJobsOn(zone),
      sealedJobs: sealedDays.length,
      sealedDays,
    };
    if (follows) {
      // Its column on every day from `follows.from` is its source's (`asLists`); its own lists split at that date.
      out.push({
        ...common,
        current: null,
        future: [],
        past: views.filter((v) => v.date < follows.from).reverse(),
        unread: views.filter((v) => v.date >= follows.from),
        undo: null,
      });
      continue;
    }
    const upToToday = views.filter((v) => v.date <= today);
    const current = upToToday.at(-1) ?? null;
    out.push({
      ...common,
      current,
      future: views.filter((v) => v.date > today),
      past: upToToday.slice(0, -1).reverse(),
      unread: [],
      undo: current && current.date === today ? await undoOf(zone, today, current.bands) : null,
    });
  }
  return { ready, zones: out };
}

/**
 * Save one zone's list from a date (D4). Refusals are CalcError codes; the page words them.
 *
 * One transaction under the zone's advisory lock: the compare-and-set on the zone's stamp, then the list at that
 * date is REPLACED whole — its old rows deleted, the new ones inserted with a fresh `created_at` (the AI's
 * `tariffChangedAt` must see a change to the China column), the list's record upserted, one audit row.
 */
export async function saveTariffList(
  input: {
    zone: string;
    date: string;
    bands: TariffListBand[];
    seenStamp: string;
    /**
     * The date of the list the editor's rows were prefilled from ('' — the zone had none). It must be the list in
     * force ON the chosen date: a 2027-02-01 list built from today's rows would silently undo a 2027-01-01 list from
     * its own date on (judge MR-3) — so a mismatch is refused, and the editor re-prefills when its date crosses a list.
     */
    baseDate: string;
  },
  ctx: AuditContext,
  now: Date = new Date(),
): Promise<{ replaced: boolean }> {
  const today = tashkentDay(now);
  const zone = input.zone;
  const refusal = listRefusal({ zone, date: input.date, bands: input.bands }, today);
  if (refusal) throw new CalcError(refusal);
  const date = input.date;
  const bands = input.bands.map(storedBand).sort((a, b) => a.min - b.min);
  // 0154 is what makes a stored date a whole list; before it a list written here would be read band by band and
  // a dropped band would come back from an older date (D3). Asked on the pool, before the transaction (#714).
  if (!(await tariffListsReady())) throw new CalcError('server_behind');

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tariffListLockKey(zone)}))`);
    if ((await zoneStamp(tx, zone)) !== input.seenStamp) throw new CalcError('tariff_changed');

    const before = (await tx.execute(sql`
      SELECT min_density, max_density, price_usd, per_kg, effective_date::text AS effective_date
        FROM calc_freight_tariffs
       WHERE zone = ${zone} AND effective_date <= ${date}::date
         AND effective_date = (SELECT max(effective_date) FROM calc_freight_tariffs
                                WHERE zone = ${zone} AND effective_date <= ${date}::date)
       ORDER BY min_density`)) as unknown as {
      min_density: string;
      max_density: string | null;
      price_usd: string;
      per_kg: boolean;
      effective_date: string;
    }[];
    const beforeBands: TariffListBand[] = before.map((r) => ({
      min: Number(r.min_density),
      max: r.max_density === null ? null : Number(r.max_density),
      price: Number(r.price_usd),
      perKg: r.per_kg,
    }));
    const beforeDate = before[0]?.effective_date ?? null;
    if ((beforeDate ?? '') !== input.baseDate) throw new CalcError('tariff_base');
    const replaced = beforeDate === date;
    // The column on that date would not change — a list at the date equal to the new one, or no list at the date
    // and the one in force there equal to it. Writing it would mint an empty version (the truck-bill panel's
    // versions, the AI's «column changed» watch) for nothing.
    if (beforeDate !== null && listContentKey(beforeBands) === listContentKey(bands)) {
      throw new CalcError('tariff_same');
    }

    // A list saved over one 0154 backfilled is a person's save from now on (review WRITER-1): the page stops saying
    // «typed row by row before the lists».
    await tx.execute(sql`
      INSERT INTO calc_tariff_lists (zone, effective_date, saved_by, saved_at, backfilled)
      VALUES (${zone}, ${date}::date, ${ctx.actorId ?? null}::uuid, now(), false)
      ON CONFLICT (zone, effective_date)
      DO UPDATE SET saved_by = excluded.saved_by, saved_at = excluded.saved_at, backfilled = false`);
    await writeAudit(tx, ctx, {
      entityType: 'calc_tariff_list',
      entityId: tariffListAuditId(zone, date),
      action: replaced ? 'update' : 'create',
      // The zones that read this column move with it (§9, review W4): this row is the only record of THEIR change.
      before: beforeDate === null ? null : { zone, date: beforeDate, bands: beforeBands, followers: followersOf(zone) },
      after: { zone, date, bands, followers: followersOf(zone) },
    });
    if (replaced) {
      await tx.execute(sql`DELETE FROM calc_freight_tariffs WHERE zone = ${zone} AND effective_date = ${date}::date`);
    }
    // The rows LAST, stamped with the clock at this statement (never the transaction's start): «✅ Tarif to'g'ri»
    // waits for this lock and then marks its own read moment, so a write's `created_at` must not lie before a
    // vouch that could not have seen it (judge MR-8). ONE moment for the whole list, read once in a materialised CTE:
    // `clock_timestamp()` per row gave each band its own microsecond, so «when did the column change» (the newest
    // row) and any one band's time could straddle a millisecond — found by CI as a 1 ms mismatch.
    await tx.execute(sql`
      INSERT INTO calc_freight_tariffs (zone, min_density, max_density, price_usd, per_kg, effective_date, entered_by, created_at)
      WITH stamp AS MATERIALIZED (SELECT clock_timestamp() AS at)
      SELECT ${zone}, b.min_density, b.max_density, b.price_usd, b.per_kg, ${date}::date, ${ctx.actorId ?? null}::uuid, stamp.at
        FROM stamp, jsonb_to_recordset(${JSON.stringify(
          bands.map((b) => ({
            min_density: b.min.toFixed(2),
            max_density: b.max === null ? null : b.max.toFixed(2),
            price_usd: b.price.toFixed(4),
            per_kg: b.perKg,
          })),
        )}::jsonb) AS b(min_density numeric, max_density numeric, price_usd numeric, per_kg boolean)`);
    return { replaced };
  });
}

/**
 * Remove a list dated AFTER today (D5) — nothing has priced on it yet except a bill dated in the future, whose
 * frozen copy keeps what it froze. Today's list and the past are never removed (2.5 b): today's is corrected by
 * saving a new list for today.
 *
 * One exception, whatever its date: a FOLLOWER's own list dated on or after its follow's `from` (§9, review OWN-2) —
 * no reader ever reads it (`asLists` drops it), so removing it changes no price on any day; it only clears his card
 * and lets a mistyped zone be moved onto the name again.
 */
export async function deleteTariffList(
  input: { zone: string; date: string; seenStamp: string },
  ctx: AuditContext,
  now: Date = new Date(),
): Promise<void> {
  const today = tashkentDay(now);
  const date = calendarDay(input.date);
  if (date === null) throw new CalcError('tariff_date');
  const follows = followOf(input.zone);
  const unread = follows !== null && date >= follows.from;
  if (date <= today && !unread) throw new CalcError('tariff_past');
  if (!(await tariffListsReady())) throw new CalcError('server_behind');
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tariffListLockKey(input.zone)}))`);
    if ((await zoneStamp(tx, input.zone)) !== input.seenStamp) throw new CalcError('tariff_changed');
    const gone = (await tx.execute(sql`
      DELETE FROM calc_freight_tariffs WHERE zone = ${input.zone} AND effective_date = ${date}::date
      RETURNING min_density, max_density, price_usd, per_kg`)) as unknown as {
      min_density: string;
      max_density: string | null;
      price_usd: string;
      per_kg: boolean;
    }[];
    if (gone.length === 0) throw new CalcError('tariff_changed');
    await tx.execute(sql`DELETE FROM calc_tariff_lists WHERE zone = ${input.zone} AND effective_date = ${date}::date`);
    await writeAudit(tx, ctx, {
      entityType: 'calc_tariff_list',
      entityId: tariffListAuditId(input.zone, date),
      action: 'delete',
      before: {
        zone: input.zone,
        date,
        followers: followersOf(input.zone),
        unread,
        bands: gone
          .map((r) => ({
            min: Number(r.min_density),
            max: r.max_density === null ? null : Number(r.max_density),
            price: Number(r.price_usd),
            perKg: r.per_kg,
          }))
          .sort((a, b) => a.min - b.min),
      },
      after: null,
    });
  });
}

/**
 * Remove a mistyped zone (2.6 a — «noto'g'ri yozilgan yo'nalishni o'chirish», D5): only a zone NOT in the known
 * list, and never while an open calculation names it (its freight would lose its column mid-work). Every date of
 * it goes; the zone already left the bot's buttons and the VED's select (`tariffZones` asks the known list).
 * A CLOSED calculation on it does not hold the 🗑 (a move may be impossible — the known name already priced — and
 * the stray must not be stuck for ever): the confirm names how many SEALED freight jobs lose the nazorat's band check
 * (review MONEY-2, MW-3), and a correction of one starts with no zone once the column is gone (`recalcFromSealed`
 * keeps a stray zone only while it still has rows, MW-1).
 */
export async function deleteTariffZone(
  input: { zone: string; seenStamp: string },
  ctx: AuditContext,
): Promise<{ rows: number }> {
  if (isKnownTariffZone(input.zone)) throw new CalcError('tariff_zone_known');
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tariffListLockKey(input.zone)}))`);
    if ((await zoneStamp(tx, input.zone)) !== input.seenStamp) throw new CalcError('tariff_changed');
    await holdJobsOn(tx, input.zone);
    const open = (await tx.execute(sql`
      SELECT count(*)::int AS n FROM calc_requests q
       WHERE q.freight_zone = ${input.zone} AND ${openRequestSql('q')}`)) as unknown as {
      n: number;
    }[];
    if ((open[0]?.n ?? 0) > 0) throw new CalcError('tariff_zone_in_use');
    const gone = (await tx.execute(sql`
      DELETE FROM calc_freight_tariffs WHERE zone = ${input.zone}
      RETURNING effective_date::text AS d, min_density, max_density, price_usd, per_kg`)) as unknown as {
      d: string;
      min_density: string;
      max_density: string | null;
      price_usd: string;
      per_kg: boolean;
    }[];
    if (gone.length === 0) throw new CalcError('tariff_changed');
    // Every list it held, by date, with its prices (review WRITER-5) — kept in the audit row, so a wrong 🗑 can be read
    // back from the database and typed again (no screen draws a deleted list's prices; fixes' review MW-2).
    const lists = [...new Set(gone.map((r) => r.d))].sort().map((date) => ({
      date,
      bands: gone
        .filter((r) => r.d === date)
        .map((r) => ({
          min: Number(r.min_density),
          max: r.max_density === null ? null : Number(r.max_density),
          price: Number(r.price_usd),
          perKg: r.per_kg,
        }))
        .sort((a, b) => a.min - b.min),
    }));
    const sealed = (await tx.execute(sealedFreightJobsSql(input.zone))) as unknown as { n: number }[];
    if (await tariffListsReadyInTx(tx)) {
      await tx.execute(sql`DELETE FROM calc_tariff_lists WHERE zone = ${input.zone}`);
    }
    await writeAudit(tx, ctx, {
      entityType: 'calc_tariff_list',
      entityId: tariffListAuditId(input.zone, '*'),
      action: 'delete',
      before: { zone: input.zone, rows: gone.length, lists, sealedJobs: sealed[0]?.n ?? 0 },
      after: null,
    });
    return { rows: gone.length };
  });
}

/** The probe's question asked on the transaction's own connection — the pooled probe must not be asked here (#714). */
async function tariffListsReadyInTx(tx: Tx): Promise<boolean> {
  const rows = (await tx.execute(
    sql`SELECT to_regclass('public.calc_tariff_lists') IS NOT NULL AS ready`,
  )) as unknown as { ready: boolean }[];
  return rows[0]?.ready === true;
}

/**
 * A mistyped zone's lists moved under the right name (judge MR-6): his real Horgos column may stand on the server
 * as «xorgos» — deleting it would lose the prices he typed, and leaving it hides them from the bot and the VED.
 * Only onto a KNOWN zone that has no rows of its own (two columns are never merged), in one transaction under both
 * zones' locks (taken in name order, so two moves cannot deadlock); every calculation on the old name follows.
 */
export async function renameTariffZone(
  input: { from: string; to: string; seenStamp: string },
  ctx: AuditContext,
): Promise<{ rows: number }> {
  if (isKnownTariffZone(input.from)) throw new CalcError('tariff_zone_known');
  if (!isKnownTariffZone(input.to)) throw new CalcError('tariff_zone_unknown');
  return db.transaction(async (tx) => {
    for (const zone of [input.from, input.to].sort()) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tariffListLockKey(zone)}))`);
    }
    if ((await zoneStamp(tx, input.from)) !== input.seenStamp) throw new CalcError('tariff_changed');
    const taken = (await tx.execute(
      sql`SELECT count(*)::int AS n FROM calc_freight_tariffs WHERE zone = ${input.to}`,
    )) as unknown as { n: number }[];
    if ((taken[0]?.n ?? 0) > 0) throw new CalcError('tariff_zone_taken');
    await holdJobsOn(tx, input.from);
    const moved = (await tx.execute(sql`
      UPDATE calc_freight_tariffs SET zone = ${input.to} WHERE zone = ${input.from}
      RETURNING effective_date::text AS d`)) as unknown as { d: string }[];
    if (moved.length === 0) throw new CalcError('tariff_changed');
    if (await tariffListsReadyInTx(tx)) {
      await tx.execute(sql`UPDATE calc_tariff_lists SET zone = ${input.to} WHERE zone = ${input.from}`);
    }
    // EVERY request on the old name follows, closed ones too (review MONEY-2): a sealed price lives in
    // `calc_versions` with its own snapshot, so moving the request's zone re-prices nothing — it keeps the
    // nazorat's band check and a later correction («🔁 Qayta hisoblash» copies the zone) on the moved column.
    const jobs = (await tx.execute(sql`
      UPDATE calc_requests q SET freight_zone = ${input.to}
       WHERE q.freight_zone = ${input.from}
      RETURNING ${openRequestSql('q')} AS open`)) as unknown as { open: boolean }[];
    const dates = [...new Set(moved.map((r) => r.d))].sort();
    const follows = followOf(input.to);
    await writeAudit(tx, ctx, {
      entityType: 'calc_tariff_list',
      entityId: tariffListAuditId(input.from, '*'),
      action: 'update',
      before: { zone: input.from },
      after: {
        zone: input.to,
        rows: moved.length,
        dates,
        // Onto a follower (§9, review W4): the dates its column will never read — the follow outranks them.
        ...(follows ? { follows, unread: dates.filter((d) => d >= follows.from) } : {}),
        openJobs: jobs.filter((j) => j.open).length,
        closedJobs: jobs.filter((j) => !j.open).length,
      },
    });
    return { rows: moved.length };
  });
}
