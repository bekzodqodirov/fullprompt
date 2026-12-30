import type PgBoss from 'pg-boss';
import { logger } from '../../platform/logger';
import { sweepClientSms } from './service';

export const JOB_CLIENT_SMS = 'clients.sms';

/** The clients' SMS (0178). A singleton queue: two sweeps would only race for the same claims. */
export async function registerClientSmsWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_CLIENT_SMS);
  await boss.schedule(JOB_CLIENT_SMS, '* * * * *');
  await boss.work(JOB_CLIENT_SMS, async () => {
    const sent = await sweepClientSms();
    if (sent > 0) logger.info({ sent }, 'client SMS sent');
  });
}
