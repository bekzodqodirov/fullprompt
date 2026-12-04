import type PgBoss from 'pg-boss';
import { logger } from '../../platform/logger';
import { sweepTaxRefundTrucks } from './tax-refund-sweep';

export const JOB_TAX_REFUND_SWEEP = 'tax-refund.sweep';

/**
 * «🧾 Tax refund» — the reminder's clock (0153, §J6): every 10 minutes, round
 * the clock. A truck loaded and gone before 08:00 must still be told — the
 * message then waits in the phone without the ring (`NIGHT_SILENT_TYPES`).
 * The sweep reads the trucks in its window and writes nothing while none of
 * them carries an unannounced tax-refund prixod. A failure — a missing table
 * on a half-applied deploy included (#472) — is logged and thrown to pg-boss.
 */
export async function registerTaxRefundSweepWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_TAX_REFUND_SWEEP);
  await boss.schedule(JOB_TAX_REFUND_SWEEP, '*/10 * * * *');
  await boss.work(JOB_TAX_REFUND_SWEEP, async () => {
    try {
      const sweep = await sweepTaxRefundTrucks({ now: new Date() });
      if (sweep.claimed.length > 0) {
        logger.info({ claimed: sweep.claimed.length, messages: sweep.messages }, 'tax-refund reminders sent');
      }
    } catch (err) {
      logger.error({ err }, 'tax-refund sweep failed');
      throw err;
    }
  });
}
