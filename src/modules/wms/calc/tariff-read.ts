import { desc, lte, sql } from 'drizzle-orm';
import { db, type Tx } from '@/modules/platform/db/client';
import { calcFreightTariffs } from '@/modules/platform/db/schema';
import { bandsAsOf, type FreightBand } from './pricing';
import { asLists, type TariffHistoryRow } from './tariff-rule';

/**
 * The freight tariff's READS, as a leaf (docs/YOLKIRA-TAQSIMOT.md §9.1).
 *
 * They used to live in `./dictionaries`, and they still answer from there by
 * re-export. They moved because the cost split now needs the tariff too
 * (costing/freight-copy.ts) and `./dictionaries` imports `CalcError` and the
 * TNVED service, which reach `costing/service` back through calc → crm →
 * clients → client-cabinet → finance → costing. A leaf that imports only the
 * database and the pure engine cannot close that loop.
 *
 * Both readers hand the pure rule (`bandsAsOf` — a zone's newest LIST, docs/TARIF-ROYXAT.md D1) rows it can
 * read as lists. Migration 0154 made the stored rows lists; a process running this code against a database one
 * migration behind (#472) — tg-listen, which compose starts without waiting for `migrate` and which re-prices every
 * AI truck quote at its send step, or an app over a stale `migrate` image — reads rows still written one band at a
 * time, converted on read (`asLists` → `historyAsLists`), so it prices exactly as before 0154 (D3, judge MPC-3).
 *
 * `asLists` also applies the follow (docs/TARIF-ROYXAT.md §9 — Horgos reads Kashgar's column from 09.12.2026), so
 * both readers answer a follower's price on every day; pure code, nothing new is read here.
 */

let listsReady = false;

/**
 * Has 0154 landed (its `calc_tariff_lists` table, created in the same transaction as the materialisation)?
 * POOLED, never inside a transaction (#714); remembered once «yes» (a table does not disappear under a running
 * process), asked again while «no» so the server picks the lists up the moment the migration lands.
 */
export async function tariffListsReady(): Promise<boolean> {
  if (listsReady) return true;
  const rows = (await db.execute(
    sql`SELECT to_regclass('public.calc_tariff_lists') IS NOT NULL AS ready`,
  )) as unknown as { ready: boolean }[];
  listsReady = rows[0]?.ready === true;
  return listsReady;
}

const toHistoryRow = (r: typeof calcFreightTariffs.$inferSelect): TariffHistoryRow => ({
  zone: r.zone,
  minDensity: Number(r.minDensity),
  maxDensity: r.maxDensity === null ? null : Number(r.maxDensity),
  priceUsd: Number(r.priceUsd),
  perKg: r.perKg,
  effectiveDate: r.effectiveDate,
});

/**
 * The bands in force on a date, for the pure engine to filter by zone.
 *
 * The whole tariff is small (a dozen rows a zone per list), so it is fetched once and `bandFor` picks inside
 * pure code — which is also what lets a test drive the band edges without a database.
 */
export async function tariffFor(date: string): Promise<FreightBand[]> {
  const ready = await tariffListsReady();
  const rows = await db
    .select()
    .from(calcFreightTariffs)
    .where(lte(calcFreightTariffs.effectiveDate, date))
    .orderBy(desc(calcFreightTariffs.effectiveDate));
  const history = rows.map(toHistoryRow);
  return bandsAsOf(asLists(history, ready), date);
}

/**
 * EVERY tariff row ever written, newest date first, for a reader that needs
 * to price several different DAYS in one pass.
 *
 * `tariffFor(date)` is one query per date, which is right for a screen
 * pricing one calculation and wrong for a list of a hundred sealed quotes
 * (#432: a per-row query on a list is the business growing). His whole table
 * is a few dozen rows, so the honest shape is to load it once and pick per row.
 * Always LISTS (D3): converted here when 0154 has not landed.
 */
export async function tariffHistory(): Promise<TariffHistoryRow[]> {
  const ready = await tariffListsReady();
  const rows = await db
    .select()
    .from(calcFreightTariffs)
    .orderBy(desc(calcFreightTariffs.effectiveDate));
  const history = rows.map(toHistoryRow);
  return asLists(history, ready);
}

/**
 * Does a zone still have a column at all — any row, any date? A correction keeps the zone its parent was sealed on
 * while this is true (docs/TARIF-ROYXAT.md §6, fixes' review MW-1). It takes a TRANSACTION and nothing else: its one
 * caller, `recalcFromSealed`, asks it beside the parent row it holds, and a pooled call there would be #714's freeze
 * with no fence to see it (the tx-pool fence finds pooled functions by their `= db` default or their body; the
 * independent check MW1-FENCE).
 */
export async function zoneHasRows(runner: Tx, zone: string): Promise<boolean> {
  const rows = (await runner.execute(
    sql`SELECT 1 AS ok FROM calc_freight_tariffs WHERE zone = ${zone} LIMIT 1`,
  )) as unknown as unknown[];
  return [...rows].length > 0;
}

