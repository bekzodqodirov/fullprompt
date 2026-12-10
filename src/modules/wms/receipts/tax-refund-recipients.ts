import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { boxes, receiptLots } from '../../platform/db/schema';
import { logistsForTruck } from '../../platform/notifications/service';
import { vedRotaPool } from '../calc/service';
import { riderRowsSql } from '../batches/riders';
import { awaitingUnloadWhere } from '../scanning/unload';

/**
 * Who hears «🧾 Tax refund» about a truck (0153, his 5b — «logist, VED va mijozning
 * sotuvchisi»; docs/TAX-REFUND-BITIMSIZ.md §J6). ONE answer for the sweep, the
 * «jo‘nadi» message and the after-papers message, so the three never name
 * different people (#513).
 *
 * The truck's LOGISTS by role who can open it (`logistsForTruck` — unscoped, or
 * scoped at one of its two ends) ∪ the VED by role (`vedRotaPool` — the
 * `ved_manager` role and any owner-invented `ved.docs` role, WITHOUT plain
 * admins: `usersWithPermission('ved.docs')` would wake every admin and the owner
 * for every truck). The client's SELLER is added per prixod by the sender, with
 * his own prixods only. No admin fallback.
 */
export async function taxRefundOfficeFor(originWarehouseId: string, destWarehouseId: string): Promise<string[]> {
  const [logists, ved] = await Promise.all([logistsForTruck(originWarehouseId, destWarehouseId), vedRotaPool()]);
  return [...new Set([...logists, ...ved])];
}

export interface PapersSentTruck {
  batchId: string;
  code: string;
  /** Its plate, printed beside the code (`truckName`, 2026-12-10); null when none typed. */
  plate: string | null;
  /** The day «📤 Agentga yuborildi» was ticked (a DATE — the tick's own grain). */
  sentToAgentAt: string;
  originWarehouseId: string;
  destWarehouseId: string;
}

/**
 * The truck states whose papers can still change: loading, or on the road. An
 * arrived, unloaded or closed truck crossed with the papers it had — a prixod
 * handed over months ago must not tell its card «qayta yuboring» about a truck
 * nobody will paper again, nor wake that truck's logists and VED on every tick
 * (§J3: only «while» the prixod's cartons ride it).
 */
const PAPERS_OPEN = sql`('forming', 'loading', 'in_transit')`;

/**
 * The trucks this prixod's cartons RIDE NOW whose papers were ALREADY sent to
 * the agent. The card's warning before and after a tick, and the after-papers
 * message, ask this one reader (§J3 — TR stays live on a sent truck, and
 * nothing about that may pass in silence; and only WHILE the cartons ride it).
 *
 * Over the riders (`riderRowsSql` — before departure the live pointer, planned
 * included), of a truck whose papers can still change (`PAPERS_OPEN`). The
 * riders of a truck past departure are its RIDES — a carton found at its
 * destination or a third warehouse stays one, for money — so on the road the
 * prixod must also still have a carton aboard: `awaitingUnloadWhere`, the
 * unload screen's own «still on the truck» (the live pointer, which a landing
 * clears). A second statement only when such a truck is a candidate.
 */
export async function trucksWithPapersSent(receiptId: string): Promise<PapersSentTruck[]> {
  const rows = (await db.execute(sql`
    SELECT DISTINCT b.id::text AS batch_id, b.code, b.vehicle_plate AS plate, b.status,
           b.sent_to_agent_at::text AS sent_to_agent_at,
           b.origin_warehouse_id::text AS origin, b.dest_warehouse_id::text AS dest
      FROM (${riderRowsSql({ boxes: sql`SELECT bx.id FROM boxes bx JOIN receipt_lots bl ON bl.id = bx.lot_id WHERE bl.receipt_id = ${receiptId}::uuid` })}) rr
      JOIN batches b ON b.id = rr.batch_id
     WHERE b.sent_to_agent_at IS NOT NULL
       AND b.status IN ${PAPERS_OPEN}
     ORDER BY b.code
  `)) as unknown as {
    batch_id: string;
    code: string;
    plate: string | null;
    status: string;
    sent_to_agent_at: string;
    origin: string;
    dest: string;
  }[];
  const road = rows.filter((row) => row.status === 'in_transit').map((row) => row.batch_id);
  const aboard =
    road.length === 0
      ? new Set<string>()
      : new Set(
          (
            await db
              .selectDistinct({ batchId: boxes.currentBatchId })
              .from(boxes)
              .innerJoin(receiptLots, eq(receiptLots.id, boxes.lotId))
              .where(and(awaitingUnloadWhere(road), eq(receiptLots.receiptId, receiptId)))
          ).map((row) => row.batchId),
        );
  return rows
    .filter((row) => row.status !== 'in_transit' || aboard.has(row.batch_id))
    .map((row) => ({
      batchId: row.batch_id,
      code: row.code,
      plate: row.plate,
      sentToAgentAt: row.sent_to_agent_at,
      originWarehouseId: row.origin,
      destWarehouseId: row.dest,
    }));
}
