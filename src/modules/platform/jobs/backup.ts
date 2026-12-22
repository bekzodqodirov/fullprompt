import type PgBoss from 'pg-boss';
import { logger } from '../logger';

export const JOB_NIGHTLY_BACKUP = 'db.backup';
export const JOB_TELEGRAM_BACKUP = 'db.backup-telegram';

/**
 * Nightly pg_dump at 02:00 Tashkent (21:00 UTC), then a copy somewhere the
 * loss of this machine cannot reach: an S3-compatible bucket, or the older
 * Google Drive path when that is what is configured.
 *
 * The offsite half is what makes this a backup rather than a second file on
 * the same disk: until it existed, the dump lived in a docker volume on the
 * very machine whose loss it was supposed to survive. It is opt-in — a server
 * with no off-site credentials takes its local dump and says so — but when it
 * IS configured, an upload that fails fails the JOB, because a backup believed
 * to be off-site and silently not there is worse than one nobody claimed.
 */
export async function registerBackupWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_NIGHTLY_BACKUP);
  await boss.schedule(JOB_NIGHTLY_BACKUP, '0 21 * * *');
  await boss.work(JOB_NIGHTLY_BACKUP, async () => {
    const { runBackup } = await import('../backup/run');
    const result = await runBackup();
    if (!result.ok) {
      logger.error({ error: result.error }, 'db backup FAILED');
      await alertAdmins('BackupFailed', { error: result.error });
      throw new Error(result.error);
    }
    logger.info(
      { file: result.file, bytes: result.bytes, pruned: result.pruned, source: result.source },
      'db backup ok',
    );
    if (result.source === 'compose') {
      // Worth a line of its own every night: the copy going off-site is the
      // one the separate postgres container took, so it can be up to a day
      // old. Silence here would make «backup ok» mean two different things.
      logger.warn('this container cannot run pg_dump — shipped the compose backup instead');
    }

    const { runOffsiteBackup } = await import('../backup/offsite');
    const offsite = await runOffsiteBackup(result.file);
    if (!offsite.ok) {
      logger.error({ error: offsite.error }, 'offsite backup FAILED');
      await alertAdmins('BackupFailed', { error: `Off-site: ${offsite.error}` });
      throw new Error(offsite.error);
    }
    if (offsite.skipped) {
      logger.warn('offsite backup not configured — the only copy is on this machine');
    } else {
      logger.info(
        { where: offsite.where, name: offsite.name, bytes: offsite.bytes, pruned: offsite.pruned },
        'offsite ok',
      );
      // Recorded so a screen can say when anything last left this machine —
      // the log line above is true and invisible to the person who needs it.
      const { recordDumpUpload } = await import('../backup/objects');
      await recordDumpUpload({
        name: offsite.name,
        destination: offsite.where,
        bytes: offsite.bytes,
        remoteRef: offsite.remoteRef,
      }).catch((err) => logger.warn({ err }, 'could not record the dump upload'));
    }
  });
}

/**
 * The evening's dump into ONE person's Telegram (backup/telegram.ts). Every ten
 * minutes and not once at 21:05: the sweep itself knows whether this evening's
 * file already went, and a tick that fell while the app was being deployed is a
 * tick pg-boss never makes up for.
 *
 * No retries: the next sweep is the retry, and it resumes at the part that did
 * not go. An hour to run in — several hundred megabytes on a slow evening.
 */
export async function registerTelegramBackupWorker(boss: PgBoss): Promise<void> {
  const once = { retryLimit: 0, expireInSeconds: 3600 };
  await boss.createQueue(JOB_TELEGRAM_BACKUP);
  await boss.schedule(JOB_TELEGRAM_BACKUP, '5-59/10 * * * *', {}, once);
  await boss.work<{ force?: boolean }>(JOB_TELEGRAM_BACKUP, async (jobs) => {
    const { sweepTelegramBackup } = await import('../backup/telegram');
    for (const job of jobs) await sweepTelegramBackup({ force: job.data?.force === true });
  });
}

/** «Hozir yuborish» — the same worker, so a press and a sweep can never send side by side. */
export async function sendBackupNow(): Promise<void> {
  const { enqueue } = await import('./boss');
  await enqueue(JOB_TELEGRAM_BACKUP, { force: true }, { retryLimit: 0, expireInSeconds: 3600 });
}

/**
 * Tell somebody. The dump failing is the one thing nobody finds out about by
 * using the app — every screen keeps working exactly as before.
 */
export async function alertAdmins(type: string, payload: Record<string, unknown>): Promise<void> {
  try {
    const { db } = await import('../db/client');
    const { notifications, roles, userRoles } = await import('../db/schema');
    const { eq, inArray } = await import('drizzle-orm');
    const admins = await db
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(inArray(roles.code, ['admin', 'super_admin']));
    for (const adminId of [...new Set(admins.map((a) => a.userId))]) {
      await db.insert(notifications).values({
        userId: adminId,
        channel: 'telegram',
        type,
        payload,
        status: 'pending',
      });
    }
    // Pending rows sit until something drains them — see notifications.ts.
    const { enqueue, JOB_SEND_TELEGRAM } = await import('./boss');
    await enqueue(JOB_SEND_TELEGRAM, {});
  } catch (err) {
    logger.error({ err }, 'could not raise the backup alarm');
  }
}
