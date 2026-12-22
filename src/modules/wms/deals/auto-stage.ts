import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { boxes, receiptLots, receipts } from '@/modules/platform/db/schema';
import type { AuditContext } from '@/modules/platform/audit/service';
import { issueStandsSql } from '../issue/stands';
import { applyCargoTrigger, dealFullyIssued, type CargoTrigger } from './service';

/**
 * The ear that lets cargo move the deal funnel (round 26, owner's item 6:
 * «yuk holati o'zgarishi bilan sdelka varonkasida etaplarga avtomatik
 * o'tadigan qilsa bo'ladimi?»).
 *
 * The event worker calls `runDealAutoStage` for EVERY domain event, the same
 * way it calls the phase-7 rules; everything else in this file is turning one
 * warehouse event into "which deals, which cargo state". The moving itself —
 * forward-only, open deals only, through `moveDeal` — lives in the service
 * beside the rest of the deal logic.
 */

/** Which cargo state a warehouse event announces; null = not a cargo event. */
const TRIGGER_BY_EVENT: Record<string, CargoTrigger> = {
  ReceiptConfirmed: 'received',
  BatchDeparted: 'departed',
  BatchUnloaded: 'arrived',
  ReadyForPickup: 'ready',
  BoxIssued: 'handed',
};

export function cargoTriggerForEvent(type: string): CargoTrigger | null {
  return TRIGGER_BY_EVENT[type] ?? null;
}

/**
 * The deals whose cargo a movement reference touches. Batch membership and
 * handover contents are both answered by `box_movements` — a JOIN through the
 * movement rows, never a subquery in a join predicate (#152) — and a box
 * reaches its deal the only way it ever does: lot → receipt → `deal_id`.
 */
async function dealsForMovementRef(
  refType: 'batch' | 'handover',
  cause: string,
  refId: string,
  clientId?: string,
): Promise<string[]> {
  const rows = await db.execute<{ deal_id: string }>(sql`
    SELECT DISTINCT r.deal_id
    FROM box_movements bm
    JOIN boxes b ON b.id = bm.box_id
    JOIN receipt_lots rl ON rl.id = b.lot_id
    JOIN receipts r ON r.id = rl.receipt_id
    WHERE bm.ref_type = ${refType} AND bm.ref_id = ${refId} AND bm.cause = ${cause}
      AND r.deal_id IS NOT NULL
      ${refType === 'handover' ? sql`AND ${issueStandsSql('bm')}` : sql``}
      ${clientId ? sql`AND r.client_id = ${clientId}` : sql``}
  `);
  return rows.map((row) => row.deal_id);
}

async function dealsForEvent(
  trigger: CargoTrigger,
  event: { payload: Record<string, unknown>; entityId: string | null },
): Promise<string[]> {
  switch (trigger) {
    case 'received': {
      const receiptId = event.payload.receiptId;
      if (typeof receiptId !== 'string' || !receiptId) return [];
      const [row] = await db
        .select({ dealId: receipts.dealId })
        .from(receipts)
        .where(eq(receipts.id, receiptId));
      return row?.dealId ? [row.dealId] : [];
    }
    // Who was ON the truck is the departure manifest, whichever end of the
    // trip the event speaks from.
    case 'departed':
    case 'arrived': {
      const batchId = event.payload.batchId;
      if (typeof batchId !== 'string' || !batchId) return [];
      return dealsForMovementRef('batch', 'batch_departed', batchId);
    }
    // ReadyForPickup is emitted per CLIENT of a batch (spec 6.6), and the
    // batch id rides on the event's entity, not in the payload.
    case 'ready': {
      const clientId = event.payload.clientId;
      if (!event.entityId || typeof clientId !== 'string' || !clientId) return [];
      return dealsForMovementRef('batch', 'batch_departed', event.entityId, clientId);
    }
    case 'handed': {
      const handoverId = event.payload.handoverId;
      if (typeof handoverId !== 'string' || !handoverId) return [];
      return dealsForMovementRef('handover', 'issued', handoverId);
    }
    // No event announces a PARTIAL handover — it is only ever a target,
    // chosen per deal from a BoxIssued event by `dealFullyIssued`.
    case 'handed_partial':
      return [];
  }
}

/**
 * Hear one domain event; move the deals its cargo belongs to. Returns how
 * many deals moved. Cheap for the overwhelming majority of events: a
 * non-cargo type returns before touching the database, and a funnel with no
 * triggers configured costs one indexed read on the stages table.
 */
export async function runDealAutoStage(event: {
  type: string;
  payload: Record<string, unknown>;
  entityType: string | null;
  entityId: string | null;
  actorId: string | null;
}): Promise<number> {
  const trigger = cargoTriggerForEvent(event.type);
  if (!trigger) return 0;
  const dealIds = await dealsForEvent(trigger, event);
  if (dealIds.length === 0) return 0;
  // The mover is whoever caused the cargo event — the scanner, the receiver —
  // or nobody, exactly as the deferral sweep records its own closures.
  const ctx = { actorId: event.actorId ?? null, ip: null, userAgent: null };

  // Round 27, the owner's split-shipment rule: «topshirildidan oldin 'qisman
  // topshirildi' bo'lsa, o'sha yerda turadi hammasi topshirilgungacha». A
  // handover of PART of the job parks the deal at handed_partial; `handed`
  // means every box is in the client's hands. A single-shipment deal is fully
  // issued by its one handover, so it skips the partial stop entirely — and a
  // funnel with no partial stage simply waits at its current column until the
  // last box goes out.
  if (trigger === 'handed') {
    const fully: string[] = [];
    const partly: string[] = [];
    for (const dealId of dealIds) {
      ((await dealFullyIssued(dealId)) ? fully : partly).push(dealId);
    }
    let moved = 0;
    if (partly.length > 0) moved += await applyCargoTrigger(partly, 'handed_partial', ctx);
    if (fully.length > 0) moved += await applyCargoTrigger(fully, 'handed', ctx);
    return moved;
  }

  return applyCargoTrigger(dealIds, trigger, ctx);
}

/**
 * A write-off can be the LAST outstanding carton of a deal whose other cargo
 * was already handed over — the ordinary order on a road loss: the truck
 * arrives short, what came is handed out (BoxIssued parks the deal at
 * «qisman topshirildi»), and days later the manager declares the missing
 * carton lost. `dealFullyIssued` leaves a lost box out of the count, so the
 * deal IS fully handed from that moment — but the funnel only ever re-asks on
 * a BoxIssued, and none follows a loss, so the deal stayed parked for good
 * (U38's review). The loss asks the same question the ear asks, for the deals
 * of the cartons it wrote off, and moves only the fully handed ones — forward
 * only, open deals only, through `moveDeal`, like every cargo move. A deal
 * still waiting on other cargo stays where it is: its last BoxIssued moves it.
 */
export async function advanceDealsAfterWriteOff(
  boxIds: string[],
  ctx: AuditContext,
): Promise<number> {
  if (boxIds.length === 0) return 0;
  const rows = await db
    .selectDistinct({ dealId: receipts.dealId })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .where(and(inArray(boxes.id, boxIds), isNotNull(receipts.dealId)));
  const fully: string[] = [];
  for (const row of rows) {
    if (row.dealId && (await dealFullyIssued(row.dealId))) fully.push(row.dealId);
  }
  return fully.length > 0 ? applyCargoTrigger(fully, 'handed', ctx) : 0;
}
