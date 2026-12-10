import { eq, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { receiptTaxRefund } from '../../platform/db/schema';
import { writeAudit } from '../../platform/audit/service';
import { isUuidShaped } from '../../platform/audit/fields';
import { logger } from '../../platform/logger';
import { riderRowsSql } from '../batches/riders';
import { receiptRefileFacts } from '../deals/service';
import { mayMarkTaxRefund, TaxRefundError, type TaxRefundActor, type TaxRefundFacts } from './tax-refund-door';
import { notifyTaxRefundAfterPapers } from './tax-refund-notify';
import { taxRefundSql } from './tax-refund-sql';
import { taxRefundReady } from './taxrefund-ready';

/**
 * «🧾 Tax refund» on a prixod (0153, his 1b — the whole prixod; his 2b — the
 * logist, the VED and the prixod's own seller, never the warehouse;
 * docs/TAX-REFUND-BITIMSIZ.md §2.3, §J3). The ONE writer of
 * `receipt_tax_refund`: a row = ticked, no row = not.
 *
 * In this order, each step for its own reason:
 *  1. the probe, on the pool, BEFORE anything else (§J1, #472): a server one
 *     migration behind answers `server_behind` in words, never a 42P01;
 *  2. the door's facts re-derived HERE (#514) — who manages the client, whose
 *     stamp the prixod carries, the owner of the client's OWN deal it stands
 *     on (`receiptRefileFacts`, the refile door's one reader) — and the door
 *     asked (`mayMarkTaxRefund`). A hidden button is not a refusal (#531);
 *  3. ONE short transaction: the prixod row FOR SHARE, raw and ALONE (#1585 —
 *     a lock over a join loses its row after a wait), its status and void
 *     asked again under the lock (a void that landed between the door and
 *     the lock is refused, never ticked); then the INSERT … ON CONFLICT DO
 *     NOTHING / the DELETE, and an audit row ONLY when something changed —
 *     pressing ✔ on a ticked prixod writes nothing at all;
 *  4. after the commit, in its own catch: the after-papers message
 *     (`notifyTaxRefundAfterPapers`, §J3 — the truck's logists and VED, when
 *     its papers already went to the agent). A failed message never undoes
 *     the tick.
 *
 * The audit's before/after are `null` / '🧾', never booleans: `formatAuditValue`
 * has no words for `false`, and the History then reads «∅ → 🧾» (the house's
 * «nothing»), «🧾 → ∅» for an untick.
 */
export interface TaxRefundWriteCtx {
  actor: TaxRefundActor;
  ip?: string | null;
  userAgent?: string | null;
}

export async function setTaxRefund(
  receiptId: string,
  on: boolean,
  ctx: TaxRefundWriteCtx,
): Promise<{ changed: boolean; on: boolean }> {
  if (!isUuidShaped(receiptId)) throw new TaxRefundError('not_found');
  if (!(await taxRefundReady())) throw new TaxRefundError('server_behind');
  const read = await receiptRefileFacts(receiptId);
  if (!read) throw new TaxRefundError('not_found');
  const facts: TaxRefundFacts = { ...read.facts, status: read.status, voided: read.voided };
  if (!mayMarkTaxRefund(ctx.actor, facts)) throw new TaxRefundError('not_allowed');

  const changed = await db.transaction(async (tx) => {
    const locked = (await tx.execute(sql`
      SELECT status, voided_at IS NOT NULL AS voided, warehouse_id::text AS warehouse_id
        FROM receipts WHERE id = ${receiptId}::uuid FOR SHARE
    `)) as unknown as { status: string; voided: boolean; warehouse_id: string }[];
    const row = locked[0];
    if (!row) throw new TaxRefundError('not_found');
    // The door's prixod half, asked again of the row the lock holds.
    if (!mayMarkTaxRefund(ctx.actor, { ...facts, status: row.status, voided: row.voided })) {
      throw new TaxRefundError('not_allowed');
    }
    const moved = on
      ? await tx
          .insert(receiptTaxRefund)
          .values({ receiptId, setBy: ctx.actor.id })
          .onConflictDoNothing()
          .returning({ id: receiptTaxRefund.receiptId })
      : await tx
          .delete(receiptTaxRefund)
          .where(eq(receiptTaxRefund.receiptId, receiptId))
          .returning({ id: receiptTaxRefund.receiptId });
    if (moved.length === 0) return false;
    await writeAudit(
      tx,
      { actorId: ctx.actor.id, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, warehouseId: row.warehouse_id },
      {
        entityType: 'receipt',
        entityId: receiptId,
        action: 'update',
        before: { taxRefund: on ? null : '🧾' },
        after: { taxRefund: on ? '🧾' : null },
      },
    );
    return true;
  });

  if (changed) {
    try {
      await notifyTaxRefundAfterPapers({ receiptId, on, actorId: ctx.actor.id });
    } catch (err) {
      logger.warn({ err, receiptId, on }, '[tax-refund] after-papers message failed — the mark stands');
    }
  }
  return { changed, on };
}

/**
 * Which of these prixods are tax refund NOW — the sentence (`taxRefundSql`,
 * a voided prixod never), for a screen that already holds its prixod ids: the
 * card, /receipts, the truck's «Ichidagilar». Behind its own probe: a server
 * one migration behind answers «none» and draws no chip (§J1). One statement
 * for the whole list, never one per row (#432).
 */
export async function taxRefundReceiptsAmong(receiptIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(receiptIds.filter((id) => isUuidShaped(id)))];
  if (ids.length === 0 || !(await taxRefundReady())) return new Set();
  const rows = (await db.execute(sql`
    SELECT r.id::text AS id FROM receipts r
     WHERE r.id IN (${sql.join(
       ids.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})
       AND ${taxRefundSql(sql`r.id`)}
  `)) as unknown as { id: string }[];
  return new Set(rows.map((row) => row.id));
}

/**
 * The trucks LEAVING CHINA with this prixod's cartons on them: forming or
 * loading, origin warehouse in China (the warehouse's country — never
 * `batches.type`, two writers that disagree). Over the riders, which before
 * departure ARE the live pointer, planned cartons included (§J2 — an
 * approved, unscanned truck counts). The card's untick asks a confirmation
 * naming them (§J3): taking the mark off cargo that is about to be papered
 * for export is the one press worth a second look.
 */
export async function chinaTrucksLoadingReceipt(
  receiptId: string,
): Promise<{ code: string; plate: string | null }[]> {
  if (!isUuidShaped(receiptId)) return [];
  // The plate rides beside the code (2026-12-10): the confirmation names each
  // truck as `truckName` prints it, the code staying the bare name.
  const rows = (await db.execute(sql`
    SELECT DISTINCT b.code, b.vehicle_plate AS plate
      FROM (${riderRowsSql({
        boxes: sql`SELECT bx.id FROM boxes bx JOIN receipt_lots bl ON bl.id = bx.lot_id WHERE bl.receipt_id = ${receiptId}::uuid`,
      })}) rr
      JOIN batches b ON b.id = rr.batch_id
      JOIN warehouses ow ON ow.id = b.origin_warehouse_id
     WHERE b.status IN ('forming', 'loading')
       AND upper(trim(coalesce(ow.country, ''))) = 'CN'
     ORDER BY b.code
  `)) as unknown as { code: string; plate: string | null }[];
  return rows.map((row) => ({ code: row.code, plate: row.plate }));
}
