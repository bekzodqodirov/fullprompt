import { sql } from 'drizzle-orm';
import type PgBoss from 'pg-boss';
import { db } from '../../platform/db/client';
import { isServerBehind } from '../../platform/db/errors';
import { logger } from '../../platform/logger';
import { usersWithRoles } from '../../platform/notifications/service';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { tashkentDay } from '../../platform/time/tashkent';
import { questionRows, type QuestionRow } from './questions';

/**
 * «Mijozdan so'rang» every morning (part 3 of docs/PRIXOD-TARTIBI.md; the owner's days: the seller one day, then the
 * malumotchi, and on the third the owner himself). One message per person per Tashkent day, silent when nothing waits.
 */
export const JOB_RECEIPT_ASK_MORNING = 'receipts.ask-morning';
const LINES = 12;
/** Buttons under the message, one per prixod, the latest work first. */
const BUTTONS = 6;

let ready = false;
async function dailyReady(): Promise<boolean> {
  if (ready) return true;
  const [row] = (await db.execute(sql`SELECT to_regclass('public.receipt_ask_daily') IS NOT NULL AS ok`)) as unknown as { ok: boolean }[];
  ready = row?.ok === true;
  return ready;
}

/** What the asking side owes: the questions, a return, or the client's own invoice. */
export const waitsForClient = (row: QuestionRow) => row.owed.some((one) => one.owner === 'ask');

/**
 * Who hears about which prixod: its seller from the morning after it came; the malumotchi about the clients nobody sells
 * to, and about a seller a day late; the owner from the third day, and about everything nobody else holds.
 */
export function morningLists(
  rows: readonly QuestionRow[],
  people: { clerks: readonly string[]; owners: readonly string[] },
  today: string,
): Map<string, QuestionRow[]> {
  const out = new Map<string, QuestionRow[]>();
  const give = (ids: readonly string[], row: QuestionRow) => {
    for (const id of new Set(ids)) out.set(id, [...(out.get(id) ?? []), row]);
  };
  for (const row of rows) {
    // Today's cargo has its own «Prixod keldi»; the day to answer begins tomorrow.
    if (!waitsForClient(row) || tashkentDay(row.receivedAt) === today) continue;
    const late = row.turn === 'ask' ? row.late : 0;
    const hear = [
      ...(row.askerId ? [row.askerId] : people.clerks),
      ...(row.askerId && late >= 1 ? people.clerks : []),
      ...(late >= 2 || (row.askerId === null && people.clerks.length === 0) ? people.owners : []),
    ];
    give(hear, row);
  }
  for (const [id, mine] of out) out.set(id, [...mine].sort((a, b) => b.late - a.late || a.receivedAt.getTime() - b.receivedAt.getTime()));
  return out;
}

const WORDS: Record<string, string> = {
  goods: 'ichida nima bor', customs: 'rastamojka', tax: 'tax refund', special: 'batareya/suyuqlik/brend', fix: 'VED qaytardi', invoice: 'mijozning invoysi',
};

export function morningText(rows: readonly QuestionRow[], me: string, link: string): string {
  const lines = [`📝 Mijozdan so‘rash kerak: ${rows.length} ta prixod`];
  for (const row of rows.slice(0, LINES)) {
    const what = row.owed.filter((one) => one.owner === 'ask').map((one) => WORDS[one.step] ?? one.step).join(', ');
    const whose = row.askerId && row.askerId !== me ? ` · sotuvchi ${row.askerName ?? ''}` : '';
    lines.push(`• ${row.code ?? '?'} · ${row.number ?? ''} — ${what}${whose}${row.late > 0 && row.turn === 'ask' ? ` · ${row.late} kun kechikdi` : ''}`);
  }
  if (rows.length > LINES) lines.push(`… yana ${rows.length - LINES} ta`);
  lines.push(link);
  return lines.join('\n');
}

/** `receiptIds` / `userIds` are the tests' seam: an unbounded sweep on a shared database would claim strangers' days. */
export async function sweepReceiptAskMorning(opts: { asOf: Date; receiptIds?: string[]; userIds?: string[] }): Promise<{ messages: number }> {
  if (!(await dailyReady())) return { messages: 0 };
  const rows = await questionRows({ now: opts.asOf, receiptIds: opts.receiptIds });
  const lists = morningLists(
    rows,
    { clerks: await usersWithRoles(['info_clerk']), owners: await usersWithRoles(['super_admin']) },
    tashkentDay(opts.asOf),
  );
  const link = `${(process.env.APP_URL ?? '').replace(/\/$/, '')}/savollar`;
  let messages = 0;
  for (const [userId, mine] of lists) {
    if (opts.userIds && !opts.userIds.includes(userId)) continue;
    try {
      const claimed = (await db.execute(sql`
        INSERT INTO receipt_ask_daily (user_id, day, sent_at, count)
        VALUES (${userId}::uuid, ${tashkentDay(opts.asOf)}::date, ${opts.asOf.toISOString()}::timestamptz, ${mine.length})
        ON CONFLICT (user_id, day) DO NOTHING RETURNING user_id
      `)) as unknown as unknown[];
      if (claimed.length === 0) continue;
      const asks = mine.slice(0, BUTTONS).map((row) => ({ receiptId: row.receiptId, label: `${row.code ?? '?'} · ${row.number ?? ''}` }));
      messages += await notifyStaffTelegram({ userIds: [userId], type: 'ReceiptQuestions', text: morningText(mine, userId, link), extra: { asks } });
    } catch (err) {
      if (isServerBehind(err)) throw err;
      logger.error({ err, userId }, '[questions] morning message failed for one person');
    }
  }
  return { messages };
}

export async function registerReceiptAskMorningWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_RECEIPT_ASK_MORNING);
  // 09:20 Asia/Tashkent = 04:20 UTC, after the tax refund's.
  await boss.schedule(JOB_RECEIPT_ASK_MORNING, '20 4 * * *');
  await boss.work(JOB_RECEIPT_ASK_MORNING, async () => {
    logger.info(await sweepReceiptAskMorning({ asOf: new Date() }), 'receipt questions morning sweep');
  });
}

/**
 * A prixod nobody sells has come: the malumotchi is told at once (its seller has «Prixod keldi» with the same button).
 * Nobody holds the role = the admins already have «Prixod keldi», and nothing is said twice.
 */
export async function askClerksOnReceipt(input: { payload: Record<string, unknown> }): Promise<void> {
  const receiptId = typeof input.payload.receiptId === 'string' ? input.payload.receiptId : null;
  if (!receiptId) return;
  const clerks = await usersWithRoles(['info_clerk']);
  if (clerks.length === 0) return;
  const [row] = await questionRows({ receiptIds: [receiptId], now: new Date() });
  if (!row || row.askerId !== null || !waitsForClient(row)) return;
  await notifyStaffTelegram({
    userIds: clerks,
    type: 'ReceiptQuestions',
    text: [
      `📝 ${row.code ?? '?'} · prixod ${row.number ?? ''}: mijozdan so‘rang`,
      `${row.clientName ? `${row.clientName} · ` : ''}${row.goodsName} · ${row.boxes} karobka · ${Number(row.kg.toFixed(2))} kg · ${Number(row.m3.toFixed(3))} m³`,
      `${(process.env.APP_URL ?? '').replace(/\/$/, '')}/receipts/${receiptId}`,
    ].join('\n'),
    extra: { receiptId, ask: true },
  });
}
