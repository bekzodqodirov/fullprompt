import { sql, type SQL } from 'drizzle-orm';
import { riderRowsSql } from '../batches/riders';

/**
 * «Is this prixod tax refund» — the ONE sentence (0153, docs/TAX-REFUND-BITIMSIZ.md
 * §J2), for every reader: the card, /receipts, /stock and its Ostatka, the plan
 * editor and view, the loading snapshot, the truck's «Ichidagilar», the
 * agent's Excel, the VED's papers and the reminder.
 *
 * A voided prixod is never tax refund: its row may stand (the door refuses an
 * untick on a voided prixod, and CASCADE fires only on delete), and /receipts
 * LISTS voided prixods — so the void lives in the sentence, not in every
 * reader.
 *
 * `receiptIdExpr` in a statement grouped per LOT must be
 * `receipt_lots.receipt_id` — functionally dependent on the grouped primary key
 * — never `receipts.id`, which such a statement does not group by, and postgres
 * refuses it (42803) in every grouped reader at once while typecheck and lint
 * stay green (§J2, TR-R2). `plannableStock` already reads its receipt id as
 * `min(receipts.id::text)` for the same reason.
 *
 * Every caller has asked `taxRefundReady()` before it builds the statement; on
 * «no» it does not call this at all (the table would be a 42P01).
 */
export function taxRefundSql(receiptIdExpr: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM receipt_tax_refund rtr_t
      JOIN receipts rtr_r ON rtr_r.id = rtr_t.receipt_id
     WHERE rtr_t.receipt_id = ${receiptIdExpr} AND rtr_r.voided_at IS NULL
  )`;
}

/**
 * The tax-refund prixods ON these trucks — `(batch_id, receipt_id)`, distinct.
 * ONE fragment (§J2, TR-R7) read by the reminder sweep, the truck card's todo
 * and warning, and the «Jo‘natish» confirm, so the three never disagree about
 * one truck.
 *
 * Over the RIDERS (`riderRowsSql`): before departure they are the live pointer
 * minus void — planned cartons INCLUDED, so a plan-approved truck nobody has
 * scanned yet already counts its tax-refund prixods; after departure, the rides.
 * Called «OnTruck» and never «Aboard» on purpose: `aboardFilter` leaves the
 * reserved cartons out and would read 0 on exactly that truck, the one the
 * reminder exists for (a fence refuses it in these readers).
 *
 * `batchesExpr` = a comma list or a subquery of batch ids (riderRowsSql's own
 * contract).
 */
export function taxRefundOnTruckSql(batchesExpr: SQL): SQL {
  return sql`
    SELECT DISTINCT tor.batch_id, tol.receipt_id
      FROM (${riderRowsSql({ batches: batchesExpr })}) tor
      JOIN boxes tob ON tob.id = tor.box_id
      JOIN receipt_lots tol ON tol.id = tob.lot_id
     WHERE ${taxRefundSql(sql`tol.receipt_id`)}`;
}
