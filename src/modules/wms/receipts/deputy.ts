import { sql } from 'drizzle-orm';
import type PgBoss from 'pg-boss';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db, type Tx } from '../../platform/db/client';
import { logger } from '../../platform/logger';
import { usersWithPermission, usersWithRoles } from '../../platform/notifications/service';
import { lendRoleTx, returnRoleTx } from '../../platform/users/service';
import { tashkentDay } from '../../platform/time/tashkent';
import { vedRotaPool } from '../calc/service';
import { VedError } from './client-ved';

/**
 * The logist's work: who holds it today, and the stand-in for set dates (0185, docs/PRIXOD-TARTIBI.md part 6).
 *
 * The ONE writer of `logist_deputies`; the role itself goes through the users' own writer. One open stand-in at a time.
 */
let ready = false;
export async function deputyReady(): Promise<boolean> {
  if (ready) return true;
  const [row] = (await db.execute(sql`SELECT to_regclass('public.logist_deputies') IS NOT NULL AS ready`)) as unknown as { ready: boolean }[];
  ready = row?.ready === true;
  return ready;
}

export interface Deputy {
  userId: string;
  name: string;
  from: string;
  to: string;
  /** He holds the work now; false = the dates are ahead. */
  on: boolean;
}

export async function currentDeputy(now: Date): Promise<Deputy | null> {
  if (!(await deputyReady())) return null;
  const today = tashkentDay(now);
  const [row] = (await db.execute(sql`
    SELECT d.user_id::text AS "userId", u.full_name AS name, d.from_day::text AS "from", d.to_day::text AS "to",
           ${today}::date BETWEEN d.from_day AND d.to_day AS "on"
      FROM logist_deputies d JOIN users u ON u.id = d.user_id
     WHERE d.ended_at IS NULL AND d.to_day >= ${today}::date
  `)) as unknown as Deputy[];
  return row ?? null;
}

/** Today's logists: the stand-in while there is one, else whoever plans the trucks and is not a VED too — unless every one of them is. */
export async function logists(now = new Date()): Promise<string[]> {
  const deputy = await currentDeputy(now);
  if (deputy?.on) return [deputy.userId];
  const [all, veds] = await Promise.all([usersWithRoles(['logist']), usersWithPermission('ved.docs')]);
  const only = all.filter((id) => !veds.includes(id));
  return only.length > 0 ? only : all;
}

/** Puts the role in on the first day and takes it back after the last. Idempotent: the hourly job and both writers call it. */
async function applyTx(tx: Tx, today: string, ctx: AuditContext): Promise<void> {
  const mark = (userId: string, on: boolean) =>
    writeAudit(tx, ctx, { entityType: 'user', entityId: userId, action: 'update', before: { logistDeputy: on ? null : '✔' }, after: { logistDeputy: on ? '✔' : null } });
  const due = (await tx.execute(sql`
    SELECT id::text AS id, user_id::text AS "userId" FROM logist_deputies
     WHERE ended_at IS NULL AND NOT granted AND ${today}::date BETWEEN from_day AND to_day
  `)) as unknown as { id: string; userId: string }[];
  for (const one of due) {
    // Somebody who already is a logist keeps the role afterwards: it is not ours to take back.
    if (!(await lendRoleTx(tx, one.userId, 'logist'))) continue;
    await tx.execute(sql`UPDATE logist_deputies SET granted = true WHERE id = ${one.id}::uuid`);
    await mark(one.userId, true);
  }
  const over = (await tx.execute(sql`
    UPDATE logist_deputies SET ended_at = now() WHERE ended_at IS NULL AND to_day < ${today}::date
    RETURNING user_id::text AS id, granted
  `)) as unknown as { id: string; granted: boolean }[];
  for (const one of over) if (one.granted) await takeBack(tx, one.id, mark);
}
async function takeBack(tx: Tx, userId: string, mark: (id: string, on: boolean) => Promise<unknown>): Promise<void> {
  await returnRoleTx(tx, userId, 'logist');
  await mark(userId, false);
}
const LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('logist-deputy'))`;

export async function applyDeputies(now: Date): Promise<void> {
  if (!(await deputyReady())) return;
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    await applyTx(tx, tashkentDay(now), { actorId: null });
  });
}

/** A VED stands in from `from` to `to`, both days whole. */
export async function setDeputy(input: { userId: string; from: string; to: string }, now: Date, ctx: AuditContext): Promise<void> {
  if (!(await deputyReady())) throw new VedError('server_behind');
  if (!(await vedRotaPool()).includes(input.userId)) throw new VedError('not_a_ved');
  const today = tashkentDay(now);
  const days = (Date.parse(input.to) - Date.parse(input.from)) / 86_400_000;
  if (!(days >= 0 && days <= 60) || input.to < today) throw new VedError('dates');
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    await endTx(tx, ctx);
    await tx.execute(sql`
      INSERT INTO logist_deputies (user_id, from_day, to_day, set_by)
      VALUES (${input.userId}::uuid, ${input.from}::date, ${input.to}::date, ${ctx.actorId}::uuid)
    `);
    await applyTx(tx, today, ctx);
  });
}

export async function endDeputy(ctx: AuditContext): Promise<void> {
  if (!(await deputyReady())) throw new VedError('server_behind');
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    await endTx(tx, ctx);
  });
}
async function endTx(tx: Tx, ctx: AuditContext): Promise<void> {
  const open = (await tx.execute(sql`
    UPDATE logist_deputies SET ended_at = now() WHERE ended_at IS NULL RETURNING user_id::text AS id, granted
  `)) as unknown as { id: string; granted: boolean }[];
  for (const one of open) {
    if (!one.granted) continue;
    await takeBack(tx, one.id, (id) => writeAudit(tx, ctx, { entityType: 'user', entityId: id, action: 'update', before: { logistDeputy: '✔' }, after: { logistDeputy: null } }));
  }
}

export const JOB_LOGIST_DEPUTY = 'staff.logist-deputy';
export async function registerDeputyWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_LOGIST_DEPUTY);
  // Hourly, a minute past: the first one of a Tashkent day is at 00:01.
  await boss.schedule(JOB_LOGIST_DEPUTY, '1 * * * *');
  await boss.work(JOB_LOGIST_DEPUTY, async () => {
    await applyDeputies(new Date()).catch((err: unknown) => {
      logger.error({ err }, '[deputy] not applied');
      throw err;
    });
  });
}
