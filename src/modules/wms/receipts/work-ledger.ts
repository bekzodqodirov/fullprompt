import { sql } from 'drizzle-orm';
import type PgBoss from 'pg-boss';
import { isUuidShaped } from '../../platform/audit/fields';
import { writeAudit } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { logger } from '../../platform/logger';
import { usersWithPermission, usersWithRoles } from '../../platform/notifications/service';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { tashkentDay } from '../../platform/time/tashkent';
import { clientInvoiceReady } from './client-invoice-ready';
import type { Owner, Step } from './question-rules';
import { assertMayAnswer, QuestionError, questionRows, type QuestionCtx, type QuestionRow } from './questions';
import { questionsReady } from './questions-ready';
import { taxRefundReady } from './taxrefund-ready';
import { dayText } from './work-text';
import { workReady } from './work-ready';

/**
 * Who was given what, who finished it, what left China unfinished (0184, docs/PRIXOD-TARTIBI.md part 5).
 *
 * What a prixod owes is DERIVED (`owedOn`) and stays so; this ledger only remembers when each step began and ended. ONE
 * writer, one sentence: `syncPrixodWork` compares `questionRows` with the open rows. It runs every five minutes, and at
 * once after an arrival or an answer, so a step asked and answered within minutes is counted too.
 */
const uuidList = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
/** Asked today or yesterday: the client has his day to answer. */
const WAIT_DAYS = 1;

/** The logists: whoever plans the trucks and is not a VED too — unless every one of them is. */
export async function logists(): Promise<string[]> {
  const [all, veds] = await Promise.all([usersWithRoles(['logist']), usersWithPermission('ved.docs')]);
  const only = all.filter((id) => !veds.includes(id));
  return only.length > 0 ? only : all;
}
/** One person = the job has his name; several = it is «Logist»'s. */
const sole = (people: readonly string[]) => (people.length === 1 ? people[0]! : null);

interface Open {
  receipt_id: string;
  step: Step;
  owner: Owner;
  user_id: string | null;
  waiting: boolean;
}

/** `receiptIds` = just these (an arrival, an answer, the tests); without it every prixod in China, and what has left is closed. */
export async function syncPrixodWork(input: { now: Date; receiptIds?: string[] }): Promise<void> {
  if (!(await workReady()) || !(await questionsReady()) || !(await taxRefundReady()) || !(await clientInvoiceReady())) return;
  const ids = input.receiptIds?.filter((id) => isUuidShaped(id));
  if (ids && ids.length === 0) return;
  const rows = await questionRows({ now: input.now, receiptIds: ids });
  const logist = sole(await logists());
  const clerk = sole(await usersWithRoles(['info_clerk']));
  const at = sql`${input.now.toISOString()}::timestamptz`;
  const holder = (row: QuestionRow, owner: Owner) =>
    owner === 'ved' ? row.vedId : owner === 'logist' ? logist : (row.askerId ?? clerk);
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('prixod-work'))`);
    const known = (await tx.execute(sql`
      SELECT receipt_id::text AS receipt_id, step, owner, user_id::text AS user_id, waiting FROM prixod_work
       WHERE closed_at IS NULL ${ids ? sql`AND receipt_id IN (${uuidList(ids)})` : sql``}
    `)) as unknown as Open[];
    const seen = new Set(
      rows.length === 0
        ? []
        : ((await tx.execute(sql`
            SELECT DISTINCT receipt_id::text AS id FROM prixod_work WHERE receipt_id IN (${uuidList(rows.map((r) => r.receiptId))})
          `)) as unknown as { id: string }[]).map((row) => row.id),
    );
    const open = new Map(known.map((row) => [`${row.receipt_id}:${row.step}`, row]));
    for (const row of rows) {
      for (const { owner, step } of row.owed) {
        const key = `${row.receiptId}:${step}`;
        const was = open.get(key);
        open.delete(key);
        const user = holder(row, owner);
        const waiting = waitsNow(row, owner, input.now);
        if (!was) {
          // A prixod first met here has owed it since its turn began; one already known owes it from now.
          const since = seen.has(row.receiptId) ? input.now : row.since;
          await tx.execute(sql`
            INSERT INTO prixod_work (receipt_id, step, owner, user_id, given_at, waiting)
            VALUES (${row.receiptId}::uuid, ${step}, ${owner}, ${user}::uuid, ${since.toISOString()}::timestamptz, ${waiting})
            ON CONFLICT DO NOTHING
          `);
        } else if (was.user_id !== user || was.waiting !== waiting) {
          await tx.execute(sql`
            UPDATE prixod_work SET user_id = ${user}::uuid, waiting = ${waiting}
             WHERE receipt_id = ${row.receiptId}::uuid AND step = ${step} AND closed_at IS NULL
          `);
        }
      }
    }
    // What is no longer owed: finished — or, on a prixod that is not in China any more, left as it was.
    const here = new Set(rows.map((row) => row.receiptId));
    for (const row of open.values()) {
      const left = !ids && !here.has(row.receipt_id);
      await tx.execute(sql`
        UPDATE prixod_work SET closed_at = ${at}, left_open = ${left}, closed_by = ${left ? sql`NULL` : closerSql(row)}
         WHERE receipt_id = ${row.receipt_id}::uuid AND step = ${row.step} AND closed_at IS NULL
      `);
    }
  });
}

/** Who really did it, where the work itself says so; otherwise whoever's it was. */
function closerSql(row: Open) {
  const holder = sql`${row.user_id}::uuid`;
  if (['goods', 'customs', 'tax', 'special', 'fix'].includes(row.step)) {
    return sql`coalesce((SELECT q.updated_by FROM receipt_questions q WHERE q.receipt_id = ${row.receipt_id}::uuid), ${holder})`;
  }
  if (row.step === 'tarkib') {
    return sql`coalesce((SELECT c.saved_by FROM lot_compositions c JOIN receipt_lots l ON l.id = c.lot_id
       WHERE l.receipt_id = ${row.receipt_id}::uuid AND c.saved_by IS NOT NULL ORDER BY c.saved_at DESC LIMIT 1), ${holder})`;
  }
  return holder;
}

/** It is somebody else's move: the client was asked, or a paper is being fetched. */
function waitsNow(row: QuestionRow, owner: Owner, now: Date): boolean {
  if (owner === 'ask') return askedLately(row, now);
  return owner === 'ved' && row.owed.find((one) => one.owner === 'ved')?.step === 'papers' && row.late === 0 &&
    row.papers.filter((paper) => paper.open).every((paper) => paper.check?.state === 'waiting' && !paper.check.stale);
}
export const askedLately = (row: Pick<QuestionRow, 'askedAt'>, now: Date): boolean =>
  row.askedAt !== null && daysBetween(row.askedAt, now) <= WAIT_DAYS;
const daysBetween = (a: Date, b: Date) => Math.round((Date.parse(tashkentDay(b)) - Date.parse(tashkentDay(a))) / 86_400_000);

/** «So'radim, mijoz javob bermadi»: his day is counted from here, and the seller's lateness stops. */
export async function markAsked(receiptId: string, ctx: QuestionCtx): Promise<void> {
  if (!(await workReady())) throw new QuestionError('server_behind');
  await assertMayAnswer(receiptId, ctx);
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO receipt_ask_waits (receipt_id, asked_by, asked_at) VALUES (${receiptId}::uuid, ${ctx.actor.id}::uuid, now())
      ON CONFLICT (receipt_id) DO UPDATE SET asked_by = EXCLUDED.asked_by, asked_at = EXCLUDED.asked_at
    `);
    await writeAudit(tx, { actorId: ctx.actor.id, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null }, {
      entityType: 'receipt',
      entityId: receiptId,
      action: 'update',
      before: {},
      after: { askWaiting: '⏳' },
    });
  });
  await syncQuietly(receiptId);
}

/** After an arrival or an answer. The ledger is a record: its failure never costs the work itself. */
export async function syncQuietly(receiptId: string): Promise<void> {
  await syncPrixodWork({ now: new Date(), receiptIds: [receiptId] }).catch((err: unknown) =>
    logger.warn({ err, receiptId }, '[work] ledger not synced — the sweep will'),
  );
}

export interface DayPerson {
  userId: string | null;
  name: string | null;
  owner: Owner;
  given: number;
  done: number;
  left: number;
  late: number;
  waiting: number;
}
export interface DayReport {
  day: string;
  people: DayPerson[];
  /** Prixods that left China that day with something still owed. */
  unfinished: { receiptId: string; code: string; number: string | null; steps: Step[] }[];
}

/** One Tashkent day, in PRIXODS: one with four questions is one job. «Done» = the person's side of it has nothing left. */
export async function dayReport(day: string): Promise<DayReport> {
  if (!(await workReady())) return { day, people: [], unfinished: [] };
  const from = sql`(${day}::date::timestamp AT TIME ZONE 'Asia/Tashkent')`;
  const to = sql`((${day}::date + 1)::timestamp AT TIME ZONE 'Asia/Tashkent')`;
  const rows = (await db.execute(sql`
    WITH jobs AS (
      SELECT w.receipt_id, w.owner, coalesce(CASE WHEN w.closed_at < ${to} THEN w.closed_by END, w.user_id) AS who, w.user_id,
             w.given_at, w.waiting, w.left_open, CASE WHEN w.closed_at < ${to} THEN w.closed_at END AS closed_at
        FROM prixod_work w JOIN receipts r ON r.id = w.receipt_id
       WHERE w.given_at < ${to} AND (w.closed_at IS NULL OR w.closed_at >= ${from}) AND r.voided_at IS NULL
    ), side AS (
      SELECT receipt_id, owner, bool_or(closed_at IS NULL) AS open FROM jobs GROUP BY receipt_id, owner
    ), facts AS (
      SELECT user_id AS who, owner, receipt_id, 'given' AS what FROM jobs WHERE given_at >= ${from}
      UNION SELECT j.who, j.owner, j.receipt_id, 'done' FROM jobs j JOIN side s USING (receipt_id, owner)
             WHERE j.closed_at IS NOT NULL AND NOT j.left_open AND NOT s.open
      UNION SELECT user_id, owner, receipt_id, 'left' FROM jobs WHERE closed_at IS NULL
      UNION SELECT user_id, owner, receipt_id, 'waiting' FROM jobs WHERE closed_at IS NULL AND waiting
      UNION SELECT user_id, owner, receipt_id, 'late' FROM jobs
             WHERE closed_at IS NULL AND NOT waiting AND owner <> 'logist'
               AND ${day}::date - (given_at AT TIME ZONE 'Asia/Tashkent')::date >= 2
    )
    SELECT f.who::text AS "userId", u.full_name AS name, f.owner,
           count(*) FILTER (WHERE what = 'given')::int AS given, count(*) FILTER (WHERE what = 'done')::int AS done,
           count(*) FILTER (WHERE what = 'left')::int AS "left", count(*) FILTER (WHERE what = 'late')::int AS late,
           count(*) FILTER (WHERE what = 'waiting')::int AS waiting
      FROM facts f LEFT JOIN users u ON u.id = f.who
     GROUP BY f.who, u.full_name, f.owner
     ORDER BY f.owner, late DESC, "left" DESC, u.full_name NULLS FIRST
  `)) as unknown as DayPerson[];
  const gone = (await db.execute(sql`
    SELECT r.id::text AS "receiptId", coalesce(c.client_code, r.unclaimed_marking, '?') AS code, r.number,
           array_agg(w.step ORDER BY w.given_at, w.step) AS steps
      FROM prixod_work w JOIN receipts r ON r.id = w.receipt_id LEFT JOIN clients c ON c.id = r.client_id
     WHERE w.left_open AND w.closed_at >= ${from} AND w.closed_at < ${to} AND r.voided_at IS NULL AND r.status = 'confirmed'
     GROUP BY r.id, c.client_code ORDER BY 2, r.number
  `)) as unknown as DayReport['unfinished'];
  return { day, people: [...rows], unfinished: [...gone] };
}

/** The owner's evening table — one message a day, silent on a day with no work at all. */
export async function sendDayTable(now: Date, to?: string[]): Promise<number> {
  if (!(await workReady())) return 0;
  await syncPrixodWork({ now });
  const day = tashkentDay(now);
  const report = await dayReport(day);
  if (report.people.length === 0 && report.unfinished.length === 0) return 0;
  const claimed = (await db.execute(sql`
    INSERT INTO prixod_day_sent (day, sent_at) VALUES (${day}::date, now()) ON CONFLICT DO NOTHING RETURNING day
  `)) as unknown as unknown[];
  if (claimed.length === 0) return 0;
  const link = `${(process.env.APP_URL ?? '').replace(/\/$/, '')}/savollar/kun`;
  return notifyStaffTelegram({ userIds: to ?? (await usersWithRoles(['super_admin'])), type: 'ReceiptQuestions', text: dayText(report, link) });
}

export const JOB_PRIXOD_WORK = 'receipts.prixod-work';
export const JOB_PRIXOD_DAY = 'receipts.prixod-day';

export async function registerPrixodWorkWorkers(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_PRIXOD_WORK);
  await boss.schedule(JOB_PRIXOD_WORK, '*/5 * * * *');
  await boss.work(JOB_PRIXOD_WORK, async () => syncPrixodWork({ now: new Date() }));
  await boss.createQueue(JOB_PRIXOD_DAY);
  // 19:40 Tashkent, before the company's own summary at 20:00.
  await boss.schedule(JOB_PRIXOD_DAY, '40 14 * * *');
  await boss.work(JOB_PRIXOD_DAY, async () => {
    logger.info({ sent: await sendDayTable(new Date()) }, 'prixod day table');
  });
}
