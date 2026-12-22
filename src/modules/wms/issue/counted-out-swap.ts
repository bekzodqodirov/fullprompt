import { eq, sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import type { Tx } from '../../platform/db/client';
import { boxes, boxMovements, scanEvents } from '../../platform/db/schema';
import { shelfBefore } from '../boxes/shelf';
import { ISSUE_COUNT_REASON, partCameBackSql } from './counted-out';
import { ISSUABLE_SQL, landedByLateral } from './shelf';
import { issueStandsSql, SWAP_CAUSE } from './stands';

/** Standing cartons looked at for one swap; a lot has thousands and any of them will do. */
const CANDIDATES = 50;

/**
 * A loader holds carton №1 and the books say it was handed out (review
 * cargo-1).
 *
 * The keeper hands cartons out by COUNT: forty-five of a hundred, and the
 * books take №1-45 while the client carried off whichever stood in front. So
 * the cartons left on the floor carry numbers the books gave away, and the
 * phone that loads them onto the next truck — Andijan → Tashkent — was
 * answered «box_issued» forty-five times. The number handed out is right; only
 * WHICH cartons is a guess, and here is the proof one of them stayed. So the
 * guess is corrected: №1 is put back where it stands, and another carton of
 * the same lot off the same truck — one nobody has shown to be here — is
 * written out in its place under the SAME handover. Forty-five stay handed
 * out, and every carton scanned becomes certain, so the scans converge.
 *
 * A carton «Qaytarish» brought back may stand in as well. Which seven of the
 * ten came back was the same guess, so №8 of the books may be in the shop and
 * №1 on the floor; refused, not one carton of a handover corrected once could
 * be loaded again, and the return the refusal advised gave back a third one.
 *
 * Only a carton a COUNT wrote out: one a scanner read at the counter went out
 * in somebody's hands, and its sticker on a truck is a question for a person —
 * until part of that handover comes back, which is a count again.
 * Null = not such a carton, or nothing of its lot is left to stand in for it.
 *
 * Locks nothing it must wait for: the caller holds `box`, the stand-in is
 * taken SKIP LOCKED, and the scan event only key-shares the handover's row —
 * which a return holds FOR NO KEY UPDATE for that reason — so a press at the
 * counter and a phone at the gate never wait on each other.
 */
export async function takeBackCountedOut(
  tx: Tx,
  box: typeof boxes.$inferSelect,
  a: { warehouseId: string; batchId: string; actorId: string },
): Promise<typeof boxes.$inferSelect | null> {
  if (box.status !== 'issued' || box.currentWarehouseId !== a.warehouseId) return null;
  const [out] = (await tx.execute(sql`
    SELECT im.ref_id AS handover_id, im.from_status, ld.truck_id
      FROM box_movements im
      LEFT JOIN ${landedByLateral('im.box_id', a.warehouseId)} ld ON true
     WHERE im.box_id = ${box.id}::uuid AND im.ref_type = 'handover' AND im.cause = 'issued'
       AND ${issueStandsSql('im')}
       AND (EXISTS (SELECT 1 FROM scan_events se
                     WHERE se.box_id = im.box_id AND se.handover_id = im.ref_id AND se.type = 'issue'
                       AND se.manual_reason = ${ISSUE_COUNT_REASON})
            OR ${partCameBackSql(sql`im.ref_id`, sql`${box.lotId}::uuid`)})
     ORDER BY im.created_at DESC, im.id DESC
     LIMIT 1
  `)) as unknown as { handover_id: string; from_status: string | null; truck_id: string | null }[];
  if (!out) return null;

  // The last handover of this lot here, read ONCE: asked per proven carton it
  // walked the whole lot each time — 8 s a scan at 3,000 cartons.
  const near = (await tx.execute(sql`
    WITH last_out AS MATERIALIZED (
      SELECT COALESCE(max(lh.created_at), '-infinity'::timestamptz) AS since
        FROM boxes lb
        JOIN box_movements lm ON lm.box_id = lb.id AND lm.ref_type = 'handover' AND lm.cause = 'issued'
        JOIN handovers lh ON lh.id = lm.ref_id
       WHERE lb.lot_id = ${box.lotId}::uuid AND lh.warehouse_id = ${a.warehouseId}::uuid)
    SELECT b.id
      FROM boxes b
      LEFT JOIN ${landedByLateral('b.id', a.warehouseId)} ld ON true
     WHERE b.lot_id = ${box.lotId}::uuid AND b.current_warehouse_id = ${a.warehouseId}::uuid AND b.crate_id IS NULL
       AND (b.status IN ${ISSUABLE_SQL} OR (b.status = 'planned' AND b.current_batch_id = ${a.batchId}::uuid))
       AND ld.truck_id IS NOT DISTINCT FROM ${out.truck_id}::uuid
       -- Never one already shown to be standing here: the scans converge.
       -- Shown until somebody carries cartons of this lot out again — whichever
       -- stood in front, so what was here an hour ago proves nothing after it.
       AND NOT EXISTS (SELECT 1 FROM box_movements pm
                        WHERE pm.box_id = b.id AND pm.ref_type = 'handover' AND pm.cause = ${SWAP_CAUSE}
                          AND pm.created_at >= (SELECT since FROM last_out))
     ORDER BY (b.status = 'planned') DESC, b.seq_in_lot DESC
     LIMIT ${CANDIDATES}
  `)) as unknown as { id: string }[];
  if (near.length === 0) return null;
  // Locked by itself, its WHERE re-asked: what a colleague moved between the
  // two reads is not a stand-in any more.
  const [other] = (await tx.execute(sql`
    SELECT b.id, b.status, b.current_batch_id
      FROM boxes b
     WHERE b.id IN (${sql.join(
       near.map((row) => sql`${row.id}::uuid`),
       sql`, `,
     )})
       AND b.current_warehouse_id = ${a.warehouseId}::uuid AND b.crate_id IS NULL
       AND (b.status IN ${ISSUABLE_SQL} OR (b.status = 'planned' AND b.current_batch_id = ${a.batchId}::uuid))
     ORDER BY (b.status = 'planned') DESC, b.seq_in_lot DESC
     LIMIT 1
       FOR UPDATE SKIP LOCKED
  `)) as unknown as { id: string; status: string; current_batch_id: string | null }[];
  if (!other) return null;

  const planned = other.status === 'planned';
  // A return puts a carton where its `issued` row found it, so that row must
  // name a SHELF: a planned stand-in steps off the truck's plan first.
  const otherShelf = planned ? ((await shelfBefore(tx, a.batchId, [other.id])).get(other.id) ?? 'in_stock') : other.status;
  const boxShelf = out.from_status ?? otherShelf;
  const here = { fromWarehouseId: a.warehouseId, toWarehouseId: a.warehouseId, actorId: a.actorId };
  const handover = { refType: 'handover', refId: out.handover_id };
  const truck = { refType: 'batch', refId: a.batchId };
  await tx.insert(boxMovements).values([
    { ...here, ...handover, boxId: box.id, fromStatus: 'issued', toStatus: boxShelf, cause: SWAP_CAUSE },
    ...(planned
      ? [
          { ...here, ...truck, boxId: other.id, fromStatus: 'planned', toStatus: otherShelf, cause: SWAP_CAUSE },
          { ...here, ...truck, boxId: box.id, fromStatus: boxShelf, toStatus: 'planned', cause: 'plan_approved' },
        ]
      : []),
    { ...here, ...handover, boxId: other.id, fromStatus: otherShelf, toStatus: 'issued', cause: 'issued' },
  ]);
  await tx
    .update(boxes)
    .set({ status: 'issued', currentBatchId: null, crateId: null, statusReason: 'issued_to_client' })
    .where(eq(boxes.id, other.id));
  await tx.insert(scanEvents).values({
    // Named after the PAIR: a stand-in that had come back carries the event of
    // its first leaving already, and an event id is never used twice.
    clientEventUuid: uuidv5(`${other.id}:${box.id}`, out.handover_id),
    boxId: other.id,
    handoverId: out.handover_id,
    type: 'issue',
    method: 'manual',
    manualReason: ISSUE_COUNT_REASON,
    scannedBy: a.actorId,
    scannedAt: new Date(),
  });
  const [back] = await tx
    .update(boxes)
    .set({
      status: planned ? 'planned' : boxShelf,
      currentBatchId: planned ? a.batchId : null,
      crateId: null,
      statusReason: null,
    })
    .where(eq(boxes.id, box.id))
    .returning();
  return back!;
}
