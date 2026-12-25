import { sql } from 'drizzle-orm';
import type PgBoss from 'pg-boss';
import { db } from '../../platform/db/client';
import { isServerBehind } from '../../platform/db/errors';
import { logger } from '../../platform/logger';
import { usersWithPermission } from '../../platform/notifications/service';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { tashkentDay } from '../../platform/time/tashkent';
import { taxRefundTracks, type TrackRow } from './tax-refund-track-read';
import { trackIsWaiting } from './tax-refund-track-rules';
import { taxRefundTracksReady } from './taxrefund-ready';

/**
 * «Tax refund» every morning (0169, his proposal 4): which prixods have no
 * WeChat group, which have not moved. One message per person per Tashkent day,
 * silent when nothing waits. To whoever plans the trucks — he and the logist
 * open the groups (his 4 a+b).
 */

export const JOB_TAX_REFUND_MORNING = 'tax-refund.morning';
export const TAX_REFUND_LIST_PATH = '/tax-refund';
const LINES = 15;

/** What the message is about: cargo with no group only while it still stands in China — after that no group can help. */
export function waitingTracks(rows: readonly TrackRow[]): TrackRow[] {
  return rows.filter((row) => (row.face === 'none' ? row.inChina > 0 : trackIsWaiting(row.face, row.days)));
}

/** The logist's home row: the same list the morning message is about. Null one migration behind. */
export async function taxRefundWaitingCount(): Promise<number | null> {
  if (!(await taxRefundTracksReady())) return null;
  return waitingTracks(await taxRefundTracks({ asOf: new Date() })).length;
}

export function taxRefundMorningText(rows: readonly TrackRow[], link: string): string {
  const blocks: [string, TrackRow[]][] = [
    ['🔴 Guruh ochilmagan:', rows.filter((r) => r.face === 'none')],
    ['🟡 Agent hali guruhda emas:', rows.filter((r) => r.face === 'group')],
    ['🟡 Agent bor, hujjat tayyor emas:', rows.filter((r) => r.face === 'agent')],
    ['🔵 Hujjat tayyor, pul zavodga qaytmagan:', rows.filter((r) => r.face === 'papers')],
  ];
  const lines = [`🧾 Tax refund: ${rows.length} ta yuk kutmoqda`];
  let shown = 0;
  for (const [title, group] of blocks) {
    if (group.length === 0) continue;
    lines.push(`${title} ${group.length} ta`);
    for (const row of group) {
      if (shown >= LINES) break;
      const at = [row.factoryName, row.chinaCodes].filter(Boolean).join(' · ');
      lines.push(`• ${row.owner} · ${row.number}${at ? ` · ${at}` : ''} — ${row.days} kun`);
      shown += 1;
    }
  }
  if (rows.length > shown) lines.push(`… yana ${rows.length - shown} ta`);
  lines.push(`🔗 ${link}`);
  return lines.join('\n');
}

async function claim(userId: string, asOf: Date, count: number): Promise<boolean> {
  const rows = (await db.execute(sql`
    INSERT INTO tax_refund_daily (user_id, day, sent_at, count)
    VALUES (${userId}::uuid, ${tashkentDay(asOf)}::date, ${asOf.toISOString()}::timestamptz, ${count})
    ON CONFLICT (user_id, day) DO NOTHING
    RETURNING user_id
  `)) as unknown as { user_id: string }[];
  return rows.length > 0;
}

/** `receiptIds` / `userIds` are the tests' seam: on one shared database an unbounded sweep would claim strangers' rows. */
export async function sweepTaxRefundMorning(opts: {
  asOf: Date;
  receiptIds?: string[];
  userIds?: string[];
}): Promise<{ waiting: number; messages: number }> {
  if (!(await taxRefundTracksReady())) return { waiting: 0, messages: 0 };
  const rows = waitingTracks(await taxRefundTracks({ asOf: opts.asOf, receiptIds: opts.receiptIds }));
  if (rows.length === 0) return { waiting: 0, messages: 0 };
  const link = `${(process.env.APP_URL ?? '').replace(/\/$/, '')}${TAX_REFUND_LIST_PATH}`;
  const text = taxRefundMorningText(rows, link);
  const people = opts.userIds ?? (await usersWithPermission('plans.manage'));
  let messages = 0;
  for (const userId of people) {
    try {
      if (!(await claim(userId, opts.asOf, rows.length))) continue;
      if ((await notifyStaffTelegram({ userIds: [userId], type: 'TaxRefundPending', text })) > 0) messages += 1;
    } catch (err) {
      if (isServerBehind(err)) throw err;
      logger.error({ err, userId }, '[tax-refund] morning message failed for one person');
    }
  }
  return { waiting: rows.length, messages };
}

export async function registerTaxRefundMorningWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_TAX_REFUND_MORNING);
  // 09:10 Asia/Tashkent = 04:10 UTC — after the svodka and the bitimsiz list.
  await boss.schedule(JOB_TAX_REFUND_MORNING, '10 4 * * *');
  await boss.work(JOB_TAX_REFUND_MORNING, async () => {
    const sweep = await sweepTaxRefundMorning({ asOf: new Date() });
    logger.info(sweep, 'tax refund morning sweep');
  });
}
