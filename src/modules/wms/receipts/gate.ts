import { inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { crates, receiptLots, warehouses, boxes } from '../../platform/db/schema';
import { getSetting } from '../../platform/settings/service';
import { mayWriteComposition } from './lot-composition-door';
import { questionRows } from './questions';
import { questionsReady } from './questions-ready';
import type { TaxRefundActor } from './tax-refund-door';
import { mayOverrideTrackGate } from './tax-refund-track-door';
import { trackNeedFor } from './tax-refund-track-rules';

/**
 * «Tayyor bo'lmagan yuk ketmaydi» (docs/PRIXOD-TARTIBI.md part 6) — two switches the owner turns himself, both off until he
 * does:
 *   · `prixod_gate`: a plan and a truck leaving China for abroad refuse a prixod that is not «Tayyor»; only he and an admin
 *     pass one, with a reason — and the logist's own pass over the tax refund and the prohibited goods goes with it;
 *   · `tarkib_ved_only`: the tarkib is the VED's and the admin's to write.
 * Pooled reads, asked before any transaction (#714).
 */
export async function gateOn(): Promise<boolean> {
  return (await getSetting('prixod_gate')) === true && (await questionsReady());
}

/** The owner's word of 2027-01-01: he and the admin, nobody else. */
export const mayPassUnready = (actor: { roles?: readonly string[] }): boolean =>
  ['super_admin', 'admin'].some((role) => actor.roles?.includes(role));

/** Who sends a truck past the tax refund or the prohibited goods: whoever plans it — until the gate is on. */
export async function mayPassTruck(actor: Pick<TaxRefundActor, 'permissions' | 'warehouseScoped'> & { roles?: readonly string[] }): Promise<boolean> {
  return (await gateOn()) ? mayPassUnready(actor) : mayOverrideTrackGate(actor);
}

export async function mayWriteTarkib(permissions: { has(code: string): boolean }): Promise<boolean> {
  return mayWriteComposition(permissions) && ((await getSetting('tarkib_ved_only')) !== true || permissions.has('ved.docs'));
}

/** «GS12 (YW-3)» of every one that is not «Tayyor». */
async function unreadyNames(receiptIds: string[]): Promise<string[]> {
  if (receiptIds.length === 0) return [];
  const rows = await questionRows({ receiptIds, now: new Date() });
  return rows.filter((row) => row.owed.length > 0).map((row) => (row.number ? `${row.code ?? '?'} (${row.number})` : (row.code ?? '?')));
}

/** The chosen cargo of a plan to abroad that is not ready; empty while the gate is off. */
export async function unreadyInPlan(input: { originWarehouseId: string; destWarehouseId: string; lotIds: string[]; crateIds: string[] }): Promise<string[]> {
  if (!(await gateOn())) return [];
  const ends = await db
    .select({ id: warehouses.id, country: warehouses.country })
    .from(warehouses)
    .where(inArray(warehouses.id, [input.originWarehouseId, input.destWarehouseId]));
  const country = (id: string) => ends.find((one) => one.id === id)?.country;
  if (trackNeedFor(country(input.originWarehouseId), country(input.destWarehouseId)) !== 'papers') return [];
  const inCrates =
    input.crateIds.length === 0
      ? []
      : await db.selectDistinct({ id: receiptLots.receiptId }).from(boxes)
          .innerJoin(receiptLots, sql`${receiptLots.id} = ${boxes.lotId}`)
          .innerJoin(crates, sql`${crates.id} = ${boxes.crateId}`)
          .where(inArray(crates.id, input.crateIds));
  const loose =
    input.lotIds.length === 0
      ? []
      : await db.selectDistinct({ id: receiptLots.receiptId }).from(receiptLots).where(inArray(receiptLots.id, input.lotIds));
  return unreadyNames([...new Set([...loose, ...inCrates].map((row) => row.id))]);
}

/** What stands on a truck about to leave China for abroad and is not ready; empty while the gate is off. */
export async function unreadyAboard(batchId: string): Promise<string[]> {
  if (!(await gateOn())) return [];
  const rows = (await db.execute(sql`
    SELECT DISTINCT l.receipt_id::text AS id, o.country AS origin, d.country AS dest
      FROM batches t
      JOIN warehouses o ON o.id = t.origin_warehouse_id JOIN warehouses d ON d.id = t.dest_warehouse_id
      JOIN boxes b ON b.current_batch_id = t.id AND b.status = 'loading'
      JOIN receipt_lots l ON l.id = b.lot_id
     WHERE t.id = ${batchId}::uuid
  `)) as unknown as { id: string; origin: string | null; dest: string | null }[];
  const first = rows[0];
  if (!first || trackNeedFor(first.origin, first.dest) !== 'papers') return [];
  return unreadyNames([...rows].map((row) => row.id));
}
