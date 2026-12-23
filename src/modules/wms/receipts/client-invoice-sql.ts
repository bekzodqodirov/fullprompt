import { sql, type SQL } from 'drizzle-orm';

/**
 * «Does this prixod go on its client's own invoice» — the ONE sentence (0155,
 * the owner's item 8 of 2026-12-22), for every reader: the card, our invoice
 * (which leaves such cargo out), the packing lists, the manifest and the
 * truck's files. A voided prixod never does. `receiptIdExpr` in a statement
 * grouped per LOT is `receipt_lots.receipt_id` — `taxRefundSql`'s own rule.
 * Every caller has asked `clientInvoiceReady()` first.
 */
export function clientInvoiceSql(receiptIdExpr: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM receipt_client_invoice rci_t
      JOIN receipts rci_r ON rci_r.id = rci_t.receipt_id
     WHERE rci_t.receipt_id = ${receiptIdExpr} AND rci_r.voided_at IS NULL
  )`;
}
