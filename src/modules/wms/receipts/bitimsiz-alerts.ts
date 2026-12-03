import type PgBoss from 'pg-boss';
import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { isBudgetMiss, withoutJit } from '../../platform/db/no-jit';
import { isServerBehind } from '../../platform/db/errors';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { tashkentDay } from '../../platform/time/tashkent';
import { SELLER_LINES } from '../issue/waiting-alerts';
import { calcStateOptions } from './calc-state';
import { BITIMSIZ_PATH, bitimsizCargo, bitimsizCounts, isWarned, type BitimsizRow } from './bitimsiz';

/**
 * «Bitimsiz / hisobsiz yuk» — the morning's words (0153, his 12a: «har kuni ertalab bitta
 * xabar, faqat bor bo‘lsa»; docs/TAX-REFUND-BITIMSIZ.md §J8): a seller's own message at
 * 09:05, and the office's one line on the 09:00 svodka.
 *
 * Both read the LIST (`bitimsizCargo`), never a copy of it, so a line in Telegram and a
 * row on the screen are one fact (#513). The CargoWaiting shape (waiting-alerts.ts): the
 * read once, company-wide, JIT off; then per seller a pooled CLAIM (`cargo_calc_alerts`,
 * one per seller per Tashkent day) and his message, each in its own try/catch — a send
 * that throws, or a process that dies between two sellers, costs at most the seller it
 * was on. Claim-before-send can lose one message on a crash in between; the other order
 * sends it twice on every retry (#599, the stated trade).
 *
 * ⏳ is never nagged: the VED is on it. A deal-less prixod whose client has a calculation
 * on another card is told «biriktiring», never «yuboring» (§J7). The customer is never
 * told anything.
 */

export const JOB_CARGO_NO_CALC = 'notify.cargo-no-calc';

/** The svodka line's budget: the whole company, JIT off; a miss = no line (§J8). */
export const NO_CALC_DIGEST_BUDGET_MS = 4000;

/**
 * Where a seller's list lives — the last line, which the drain turns into «↗️ Ochish».
 * Always naming the seller: for a seller the page ignores the parameter (#514) and is his
 * already; for one who reads every client (the owner's own «admin va sotuvchi», round
 * 109) it opens exactly the rows the message counted.
 */
export function noCalcListLink(sellerId: string): string {
  return `${(process.env.APP_URL ?? '').replace(/\/$/, '')}${BITIMSIZ_PATH}?sotuvchi=${sellerId}`;
}

const goodsOf = (row: Pick<BitimsizRow, 'goods' | 'moreKinds'>) =>
  row.moreKinds > 0 ? `${row.goods} +${row.moreKinds}` : row.goods;

/** One prixod as a line — the same words wherever a seller reads it. Never a figure (law 4). */
export function noCalcLine(row: BitimsizRow): string {
  const head = `• ${row.clientCode} ${row.clientName} — ${row.number} · ${goodsOf(row)} · ${row.warehouseCode} · ${row.days} kun`;
  if (row.state === 'no_deal' && row.elsewhere) {
    const where =
      row.elsewhere.kind === 'deal' ? `${row.elsewhere.label} bitimi` : `«${row.elsewhere.label}» lidi`;
    return `${head} — ${row.elsewhere.state === 'open' ? '⏳' : '✔'} ${where}`;
  }
  if (row.state === 'no_calc') {
    return `${head} — ${row.dealCode ?? ''} (${row.typed ? 'narx qo‘lda yozilgan' : 'narx yo‘q'})`;
  }
  return head;
}

/**
 * A seller's morning message: the headline count, then his prixods in three blocks — no
 * deal (❌), a calculation elsewhere to attach to (🔗), a price no calculation wrote
 * (⚠️) — capped at `SELLER_LINES` (the waiting message's own cap), then the list. Uzbek
 * like every staff message.
 */
export function sellerNoCalcText(input: { rows: readonly BitimsizRow[]; link: string }): string {
  const counts = bitimsizCounts(input.rows);
  const lines = [`📦 Bitimsiz / hisobsiz yuk: ❌ ${counts.noDeal} · ⚠️ ${counts.noCalc}`];
  const blocks: [string, BitimsizRow[]][] = [
    ['❌ Bitim yo‘q — biriktiring yoki 🧮 hisoblatishga yuboring:', input.rows.filter((r) => r.state === 'no_deal' && !r.elsewhere)],
    ['🔗 Hisob boshqa joyda bor — shu bitimga biriktiring:', input.rows.filter((r) => r.state === 'no_deal' && r.elsewhere)],
    ['⚠️ Narx hisob-kitobdan emas — 🧮 hisoblatishga yuboring:', input.rows.filter((r) => r.state === 'no_calc')],
  ];
  let shown = 0;
  let total = 0;
  for (const [title, group] of blocks) {
    total += group.length;
    if (group.length === 0 || shown >= SELLER_LINES) continue;
    lines.push(title);
    for (const row of group) {
      if (shown >= SELLER_LINES) break;
      lines.push(noCalcLine(row));
      shown += 1;
    }
  }
  if (total > shown) lines.push(`… yana ${total - shown} ta`);
  lines.push(`🔗 ${input.link}`);
  return lines.join('\n');
}

/**
 * Claim this seller's message for this Tashkent day — ONE pooled statement, on the pool
 * and never inside a transaction (#714). `day` and `sent_at` are bound from `asOf`, never
 * `now()`, so a test pins them. True = this run won the claim and may send.
 */
export async function claimNoCalcAlert(sellerId: string, asOf: Date, count: number): Promise<boolean> {
  const rows = (await db.execute(sql`
    INSERT INTO cargo_calc_alerts (user_id, day, sent_at, count)
    VALUES (${sellerId}::uuid, ${tashkentDay(asOf)}::date, ${asOf.toISOString()}::timestamptz, ${count})
    ON CONFLICT (user_id, day) DO NOTHING
    RETURNING user_id
  `)) as unknown as { user_id: string }[];
  return rows.length > 0;
}

export interface NoCalcSweep {
  /** 0153 had not landed: nothing was read, claimed or sent (§J1). */
  behind: boolean;
  /** Sellers with something to hear. */
  sellers: number;
  /** Seller messages queued this run. */
  messages: number;
}

/**
 * The morning sweep. The probe first; then the list once (company-wide, JIT off); then
 * per seller who can sign in, claim and tell. A client with nobody to hear it is the
 * office's («Sotuvchisiz» on the svodka and the logist's home row) — never a message.
 * A muted or unlinked seller's claim is written all the same (`notifyStaffTelegram`
 * mutes or skips), so a re-link does not flood.
 *
 * `asOf` is REQUIRED (the claim's day is the Tashkent day of it); `clientIds` is the
 * tests' seam (#713/#730): on CI's one shared database an unbounded sweep would claim and
 * message other files' fixtures.
 */
export async function sweepCargoNoCalc(opts: { asOf: Date; clientIds?: string[] }): Promise<NoCalcSweep> {
  const calcOpts = await calcStateOptions();
  if (!calcOpts.sentFrom) return { behind: true, sellers: 0, messages: 0 };
  const rows = await withoutJit((exec) =>
    bitimsizCargo(exec, {
      asOf: opts.asOf,
      ownerId: undefined,
      warehouseIds: undefined,
      clientIds: opts.clientIds,
      opts: calcOpts,
    }),
  );

  const bySeller = new Map<string, BitimsizRow[]>();
  for (const row of rows) {
    if (!isWarned(row) || !row.sellerLive || !row.sellerId) continue;
    bySeller.set(row.sellerId, [...(bySeller.get(row.sellerId) ?? []), row]);
  }

  let messages = 0;
  for (const [sellerId, sellerRows] of bySeller) {
    try {
      if (!(await claimNoCalcAlert(sellerId, opts.asOf, sellerRows.length))) continue;
      const text = sellerNoCalcText({ rows: sellerRows, link: noCalcListLink(sellerId) });
      if ((await notifyStaffTelegram({ userIds: [sellerId], type: 'CargoNoCalc', text })) > 0) messages += 1;
    } catch (err) {
      if (isServerBehind(err)) throw err;
      logger.error({ err, sellerId }, 'cargo no calc: one seller failed');
    }
  }
  return { behind: false, sellers: bySeller.size, messages };
}

/**
 * The office's ONE line on the 09:00 svodka — «Bitimsiz / hisobsiz yuk: ❌ N · ⚠️ M
 * (sotuvchisiz K)» — or null when there is nothing warned, the server is behind, or the
 * read missed its budget. It never sends the svodka by itself (§J8 / SENT-7: it is
 * practically never zero): the caller does not count it toward «is there anything».
 * No link of its own — the waiting section's link must stay the last line.
 */
export async function noCalcDigestLine(opts: { asOf: Date; clientIds?: string[] }): Promise<string | null> {
  const calcOpts = await calcStateOptions();
  if (!calcOpts.sentFrom) return null;
  let rows: BitimsizRow[];
  try {
    rows = await withoutJit(
      (exec) =>
        bitimsizCargo(exec, {
          asOf: opts.asOf,
          ownerId: undefined,
          warehouseIds: undefined,
          clientIds: opts.clientIds,
          opts: calcOpts,
        }),
      { timeoutMs: NO_CALC_DIGEST_BUDGET_MS },
    );
  } catch (err) {
    // A missed budget is «no number» (§J8), never a failed svodka; anything else stays loud.
    if (!isBudgetMiss(err)) throw err;
    logger.warn({ err }, 'cargo no calc: the svodka line missed its budget');
    return null;
  }
  const counts = bitimsizCounts(rows);
  if (counts.noDeal + counts.noCalc === 0) return null;
  return `📦 Bitimsiz / hisobsiz yuk: ❌ ${counts.noDeal} · ⚠️ ${counts.noCalc} (sotuvchisiz ${counts.sellerless})`;
}

export async function registerCargoNoCalcWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_CARGO_NO_CALC);
  // 09:05 Asia/Tashkent = 04:05 UTC (UTC+5, no DST) — after the 09:00 svodka. pg-boss
  // cron fires once per slot, and the claim makes a retried run send nothing twice.
  await boss.schedule(JOB_CARGO_NO_CALC, '5 4 * * *');
  await boss.work(JOB_CARGO_NO_CALC, async () => {
    try {
      const sweep = await sweepCargoNoCalc({ asOf: new Date() });
      logger.info(sweep, 'cargo no calc sweep');
    } catch (err) {
      logger.error({ err }, 'cargo no calc sweep failed');
      throw err;
    }
  });
}
