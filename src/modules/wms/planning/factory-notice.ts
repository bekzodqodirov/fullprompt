import { usersWithPermission } from '../../platform/notifications/service';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { logger } from '../../platform/logger';
import type { FactoryChange } from './factory';

/**
 * «Zavod 100 dedi, 120 ta keldi» — the logist is told when a planned factory
 * load turned out different from its promise (his 2.4a), or never comes. On
 * the pool, AFTER the commit, and it never fails the press that caused it.
 * One line per load; the latest word on a load wins over an earlier one from
 * the same press.
 */
export async function notifyFactoryChanges(changes: readonly FactoryChange[]): Promise<void> {
  if (changes.length === 0) return;
  try {
    const latest = [...new Map(changes.map((c) => [c.loadId, c])).values()];
    const byTruck = new Map<string, FactoryChange[]>();
    for (const c of latest) byTruck.set(c.truckId, [...(byTruck.get(c.truckId) ?? []), c]);
    const userIds = await usersWithPermission('plans.manage');
    const appUrl = process.env.APP_URL ?? '';
    for (const [truckId, rows] of byTruck) {
      await notifyStaffTelegram({
        userIds,
        type: 'PlanFactoryDiffers',
        // Nobody is left out: the presser is usually the warehouse, and a
        // logist who detached the prixod still wants the number.
        exceptUserId: null,
        text:
          `🏭 ${rows[0]!.truck} — zavod yuki plandagidan farq qildi\n` +
          rows.map(factoryChangeLine).join('\n') +
          `\n${appUrl}/batches/${truckId}`,
      });
    }
  } catch (err) {
    logger.error({ err }, '[plan-factory] could not tell the logist about a difference');
  }
}

export function factoryChangeLine(c: FactoryChange): string {
  const head = `${c.trip} · ${c.owner}: `;
  if (c.came === 0) return `${head}${c.promised} karobka kutilgan edi, kelmaydi`;
  const diff = c.came - c.promised;
  return `${head}zavod ${c.promised} degan, ${c.came} keldi (${diff > 0 ? '+' : ''}${diff})`;
}
