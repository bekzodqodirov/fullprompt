import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';

/**
 * Are 0153's tables there? (#472: a deploy whose migration did not land.)
 * docs/TAX-REFUND-BITIMSIZ.md §J1.
 *
 * TWO answers from one catalog statement, because the round has two halves
 * and neither may switch the other off (0144's lesson, lot-check-ready.ts):
 * - `taxRefundReady()` — the mark and its reminder (`receipt_tax_refund`,
 *   `tax_refund_alerts`);
 * - `sentFromReady()` — «🧮 Hisoblatishga yuborish» and its morning list
 *   (`calc_request_receipts`, `cargo_calc_alerts`).
 *
 * POOLED, and never asked from inside a transaction (#714 — the tx-pool fence
 * closes the pooled set transitively): a writer asks BEFORE it opens its
 * transaction and carries the answer in. The seal carries it as the branded
 * `SentFromOn` (the `RoadOn` shape, planning/road.ts) — a REQUIRED argument of
 * `stampSentFromTx`, so the clause that names the new table can never be
 * reached on a server one migration behind: there every seal is today's seal.
 *
 * Each answer is remembered once it is «yes» (tables do not disappear under a
 * running process); «no» is asked again every call, so the screens come back
 * the moment the migration lands, with no restart. The early return is BOTH
 * answers (#1710): with one in it, a process that was asked once while the
 * migration had not landed would never learn the other.
 */
let taxRefund = false;
let sentFrom = false;

async function probeTaxRefundTables(): Promise<void> {
  if (taxRefund && sentFrom) return;
  const rows = (await db.execute(sql`
    SELECT (to_regclass('public.receipt_tax_refund') IS NOT NULL
        AND to_regclass('public.tax_refund_alerts') IS NOT NULL) AS tax_refund,
           (to_regclass('public.calc_request_receipts') IS NOT NULL
        AND to_regclass('public.cargo_calc_alerts') IS NOT NULL) AS sent_from
  `)) as unknown as { tax_refund: boolean; sent_from: boolean }[];
  taxRefund = rows[0]?.tax_refund === true;
  sentFrom = rows[0]?.sent_from === true;
}

/** The tax-refund mark's tables (0153). */
export async function taxRefundReady(): Promise<boolean> {
  await probeTaxRefundTables();
  return taxRefund;
}

/** «Hisoblatishga yuborish»'s tables (0153). */
export async function sentFromReady(): Promise<boolean> {
  await probeTaxRefundTables();
  return sentFrom;
}

/**
 * What the last probe remembered — SYNC, for a SQL builder that cannot await
 * (the bitimsiz sentence's `ok` (iii)). Every caller awaits a probe before it
 * builds the statement; before any probe has run it is «no», and the sentence
 * is then the one that names no new table.
 */
export function sentFromRemembered(): boolean {
  return sentFrom;
}

export function taxRefundRemembered(): boolean {
  return taxRefund;
}

let tracks = false;

/**
 * How far each refund has gone (0168) — its own answer: a server without it
 * still ticks, reminds and departs exactly as 0153 does. Pooled, so a
 * departure asks BEFORE it opens its transaction.
 */
export async function taxRefundTracksReady(): Promise<boolean> {
  if (tracks) return true;
  if (!(await taxRefundReady())) return false;
  const rows = (await db.execute(sql`
    SELECT (to_regclass('public.tax_refund_tracks') IS NOT NULL
        AND to_regclass('public.tax_refund_daily') IS NOT NULL) AS ok
  `)) as unknown as { ok: boolean }[];
  tracks = rows[0]?.ok === true;
  return tracks;
}

declare const SENT_FROM_ON: unique symbol;
/**
 * The seal's ticket to name `calc_request_receipts` inside its transaction —
 * minted ONLY here, on the pool, before the transaction opens (§J1). `on:
 * false` = the clause is skipped and the seal is exactly today's.
 */
export type SentFromOn = { readonly [SENT_FROM_ON]: true; readonly on: boolean };

export async function sentFromOn(): Promise<SentFromOn> {
  return Object.freeze({ on: await sentFromReady() }) as unknown as SentFromOn;
}

/** For a test that must seal as if the server were one migration behind. */
export function sentFromOff(): SentFromOn {
  return Object.freeze({ on: false }) as unknown as SentFromOn;
}
