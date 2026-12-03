import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { logistsForTruck } from '../../platform/notifications/service';
import { vedRotaPool } from '../calc/service';
import { riderRowsSql } from '../batches/riders';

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
  /** The day «📤 Agentga yuborildi» was ticked (a DATE — the tick's own grain). */
  sentToAgentAt: string;
  originWarehouseId: string;
  destWarehouseId: string;
}

/**
 * The trucks carrying this prixod's cartons (the riders — before departure the
 * live pointer, planned included) whose papers were ALREADY sent to the agent.
 * The card's warning before and after a tick, and the after-papers message, ask
 * this one reader (§J3 — TR stays live on a sent truck, and nothing about that
 * may pass in silence).
 */
export async function trucksWithPapersSent(receiptId: string): Promise<PapersSentTruck[]> {
  const rows = (await db.execute(sql`
    SELECT DISTINCT b.id::text AS batch_id, b.code, b.sent_to_agent_at::text AS sent_to_agent_at,
           b.origin_warehouse_id::text AS origin, b.dest_warehouse_id::text AS dest
      FROM (${riderRowsSql({ boxes: sql`SELECT bx.id FROM boxes bx JOIN receipt_lots bl ON bl.id = bx.lot_id WHERE bl.receipt_id = ${receiptId}::uuid` })}) rr
      JOIN batches b ON b.id = rr.batch_id
     WHERE b.sent_to_agent_at IS NOT NULL
     ORDER BY b.code
  `)) as unknown as { batch_id: string; code: string; sent_to_agent_at: string; origin: string; dest: string }[];
  return rows.map((row) => ({
    batchId: row.batch_id,
    code: row.code,
    sentToAgentAt: row.sent_to_agent_at,
    originWarehouseId: row.origin,
    destWarehouseId: row.dest,
  }));
}
