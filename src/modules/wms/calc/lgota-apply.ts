import { and, eq } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { calcGroups, calcLgotas, calcRequests } from '@/modules/platform/db/schema';
import type { AuditContext } from '@/modules/platform/audit/service';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { lgotasReady, toRow } from './lgota';
import { lgotaPatch, lgotasForCode } from './lgota-rule';
import type { DutyMode } from './pricing';
import { CalcError } from './service';
import { setGroupRates } from './workspace';

/** «Qo'llash»: one row's duty onto one block. Every fact is read again here —
 * the id arrived from a screen that may be a day old — and the write is
 * `setGroupRates`, so it clears the ✅ like every other rate edit. */
export async function applyLgota(groupId: string, lgotaId: string, ctx: AuditContext) {
  if (!(await lgotasReady())) throw new CalcError('lgota_gone');
  const [group] = await db
    .select({ group: calcGroups, rev: calcRequests.rev })
    .from(calcGroups)
    .innerJoin(calcRequests, eq(calcRequests.id, calcGroups.requestId))
    .where(eq(calcGroups.id, groupId));
  if (!group) throw new CalcError('not_found');
  const stored = await db.query.calcLgotas.findFirst({
    where: and(eq(calcLgotas.id, lgotaId), eq(calcLgotas.active, true)),
  });
  if (!stored) throw new CalcError('lgota_gone');
  const { group: law, rev } = group;
  const [row] = lgotasForCode([toRow(stored)], law.tnvedCode ?? '', tashkentDay());
  if (!row || row.state === 'ended') throw new CalcError('lgota_gone');

  const patch = lgotaPatch(row, {
    dutyFree: law.dutyFree,
    vatFree: law.vatFree,
    dutyPct: law.dutyPct === null ? null : Number(law.dutyPct),
    dutyMode: (law.dutyMode as DutyMode | null) ?? 'advalor',
  });
  await setGroupRates(
    groupId,
    {
      tnvedCode: law.tnvedCode,
      vatPct: law.vatPct === null ? null : Number(law.vatPct),
      note: law.note ?? row.act,
      ...patch,
    },
    ctx,
    // The code was judged above: a block re-coded since is refused, not freed.
    { expectRev: rev },
  );
}
