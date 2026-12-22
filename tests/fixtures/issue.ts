import { eq, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { db } from '@/modules/platform/db/client';
import { handovers } from '@/modules/platform/db/schema';
import type { AuditContext } from '@/modules/platform/audit/service';
import { issueCargo, type IssueCargoInput } from '@/modules/wms/issue/service';
import { landedByLateral } from '@/modules/wms/issue/shelf';

/**
 * «These very cartons were handed to this client» — for the many suites that
 * need a handover and are not ABOUT the counter. The counter takes a count
 * per line since 2026-12-22 (docs/YUK-BERISH.md), so the lines are read off
 * the cartons the way the screen's list reads them (lot · truck · crate) and
 * the cartons are NAMED, as a scanner names them: the ones asked for go, never
 * their neighbours.
 *
 * `pressId` is one press of the button: the same id twice is one handover.
 */
export async function issueBoxes(
  input: {
    pressId?: string;
    clientId: string;
    warehouseId: string;
    boxIds: readonly string[];
    personName?: string;
    personPhone?: string;
  },
  ctx: AuditContext,
): Promise<typeof handovers.$inferSelect> {
  const result = await issueCargo(await cargoOf(input), ctx);
  const mine = result.groups.find((group) => group.clientId === input.clientId)!;
  return (await db.query.handovers.findFirst({ where: eq(handovers.id, mine.handoverId) }))!;
}

/** The request the screen would send for these cartons, all of them named. */
export async function cargoOf(input: {
  pressId?: string;
  clientId: string;
  warehouseId: string;
  boxIds: readonly string[];
  personName?: string;
  personPhone?: string;
}): Promise<IssueCargoInput> {
  const ids = sql.join(
    input.boxIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = (await db.execute(sql`
    SELECT b.lot_id, b.crate_id, ld.truck_id, json_agg(b.id) AS box_ids
      FROM boxes b LEFT JOIN ${landedByLateral('b.id', input.warehouseId)} ld ON true
     WHERE b.id IN (${ids})
     GROUP BY b.lot_id, b.crate_id, ld.truck_id
  `)) as unknown as { lot_id: string; crate_id: string | null; truck_id: string | null; box_ids: string[] }[];
  return {
    pressId: input.pressId ?? uuidv4(),
    warehouseId: input.warehouseId,
    party: [input.clientId],
    personName: input.personName ?? 'Test Oluvchi',
    personPhone: input.personPhone ?? '+998901112233',
    groups: [
      {
        clientId: input.clientId,
        lines: rows.map((row) => ({
          lotId: row.lot_id,
          truckId: row.truck_id,
          crateId: row.crate_id,
          n: row.box_ids.length,
          seen: row.box_ids.length,
          boxIds: row.box_ids,
        })),
      },
    ],
  };
}
