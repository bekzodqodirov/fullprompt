import type PgBoss from 'pg-boss';
import { logger } from '../../platform/logger';
import { fillChineseNames, JOB_TARKIB_ZH, tarkibZhOn, ZH_PER_PASS } from './tarkib-zh';

/**
 * The Chinese names' one queue (docs/TARKIB-XITOYCHA.md §1): a save sends a
 * job, the clock sends one every ten minutes, and ONE worker drains both — so
 * two passes never ask the model about the same name. A full pass goes round
 * again at once: the first deploy finds every old tarkib waiting.
 */
export async function registerTarkibZhWorker(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_TARKIB_ZH);
  await boss.schedule(JOB_TARKIB_ZH, '*/10 * * * *');
  await boss.work(JOB_TARKIB_ZH, async () => {
    if (!tarkibZhOn()) return;
    // Five full passes at most (200 names, minutes): the next tick goes on.
    for (let pass = 0; pass < 5; pass += 1) {
      const { asked, done } = await fillChineseNames();
      if (asked > 0) logger.info({ asked, done }, '[tarkib-zh] pass');
      if (asked < ZH_PER_PASS || done === 0) return;
    }
  });
}
