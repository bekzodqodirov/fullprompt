import { sql, type SQL } from 'drizzle-orm';
import { clientInvoiceSql } from '../receipts/client-invoice-sql';
import { taxRefundSql } from '../receipts/tax-refund-sql';

/**
 * The papers' «is this row's prixod 🧾 Tax refund» column (0153, his 6b —
 * docs/TAX-REFUND-BITIMSIZ.md §J5): the agent's Excel, the invoice and both
 * packing lists read it through this one select expression, over the ONE
 * sentence (`taxRefundSql`).
 *
 * `on` is `taxRefundReady()`, asked by the builder BEFORE it builds its select
 * (§J1): on a server one migration behind the expression is a plain `false`,
 * the table is never named, and the builder also leaves its column out — the
 * paper is exactly yesterday's.
 *
 * `receiptIdExpr` in a statement grouped per LOT is `receipt_lots.receipt_id`
 * (§J2 — `receipts.id` is refused there, 42803).
 */
export function papersTaxRefundSql(on: boolean, receiptIdExpr: SQL): SQL<boolean> {
  return on ? sql<boolean>`${taxRefundSql(receiptIdExpr)}` : sql<boolean>`false`;
}

/** «Is this row's prixod on its client's own invoice» (0155, item 8) — the same shape, behind its own probe. */
export function papersClientInvoiceSql(on: boolean, receiptIdExpr: SQL): SQL<boolean> {
  return on ? sql<boolean>`${clientInvoiceSql(receiptIdExpr)}` : sql<boolean>`false`;
}
