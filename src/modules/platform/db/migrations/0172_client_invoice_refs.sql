-- One client's invoice for several prixods (the owner, 2026-12-26: «prixodlardan 1 tasida invoice turadi
-- qolganlari link bilan ulanadi»). A row = this prixod is on the invoice that stands on another one. The mark itself
-- stays each prixod's own (`receipt_client_invoice`): the same client gives an invoice for some cargo and not for
-- other cargo.
CREATE TABLE "receipt_client_invoice_refs" (
  "receipt_id" uuid PRIMARY KEY REFERENCES "receipts"("id") ON DELETE CASCADE,
  "invoice_receipt_id" uuid NOT NULL REFERENCES "receipts"("id") ON DELETE CASCADE,
  "set_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "set_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "receipt_client_invoice_refs_self_check" CHECK ("receipt_id" <> "invoice_receipt_id")
);
--> statement-breakpoint
CREATE INDEX "receipt_client_invoice_refs_invoice_idx" ON "receipt_client_invoice_refs" ("invoice_receipt_id");
