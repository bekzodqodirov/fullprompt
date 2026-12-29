-- The truck's invoice, edited in the system (docs/FURA-INVOYSI.md).
--
-- The base file's columns F («БЮД раками») and G («№ Товара»): together they
-- name ONE good of one declaration — what a person writes beside an invoice
-- row. Files read before this migration hold neither: upload the file again.
ALTER TABLE "customs_import_rows" ADD COLUMN "declaration_no" text;
--> statement-breakpoint
ALTER TABLE "customs_import_rows" ADD COLUMN "item_no" text;
--> statement-breakpoint

-- One edited invoice per truck; no row = the paper is what the system counts.
CREATE TABLE "batch_invoices" (
  "batch_id" uuid PRIMARY KEY REFERENCES "batches"("id") ON DELETE CASCADE,
  "rev" integer NOT NULL DEFAULT 1,
  "created_by" uuid REFERENCES "users"("id"),
  "updated_by" uuid REFERENCES "users"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "batch_invoice_lines" (
  "id" uuid PRIMARY KEY,
  "batch_id" uuid NOT NULL REFERENCES "batch_invoices"("batch_id") ON DELETE CASCADE,
  "seq" integer NOT NULL,
  "name" text NOT NULL,
  "code" text NOT NULL DEFAULT '',
  "unit" text NOT NULL,
  "quantity" numeric(14, 3) NOT NULL,
  "places" integer,
  "places_part" boolean NOT NULL DEFAULT false,
  "netto_kg" numeric(12, 3) NOT NULL,
  "brutto_kg" numeric(12, 3) NOT NULL,
  -- The REAL price a person typed; NULL = not known, the cell stays empty.
  "price" numeric(14, 4),
  "estimate" text,
  "tax_refund" boolean NOT NULL DEFAULT false,
  -- The stickers behind the row, and the cargo (with its figures) it was written for.
  "marks" jsonb NOT NULL,
  "members" jsonb NOT NULL,
  -- The reference, COPIED: deleting an old quarter's file must not take it away.
  "ref_declaration" text,
  "ref_item" text,
  "ref_declared_at" date,
  "ref_name" text,
  "ref_unit" text,
  "ref_price_usd" numeric(14, 4),
  CONSTRAINT "batch_invoice_lines_figures_check" CHECK (
    "quantity" >= 0 AND "quantity" <> 'NaN'::numeric
    AND "netto_kg" >= 0 AND "netto_kg" <> 'NaN'::numeric
    AND "brutto_kg" >= "netto_kg" AND "brutto_kg" <> 'NaN'::numeric
    AND ("places" IS NULL OR "places" >= 0)
    AND ("price" IS NULL OR ("price" >= 0 AND "price" <> 'NaN'::numeric))
  )
);
--> statement-breakpoint
CREATE INDEX "batch_invoice_lines_batch_idx" ON "batch_invoice_lines" ("batch_id", "seq");
--> statement-breakpoint

-- A tarkib good's own picture (optional). Kept by the good's NAME and not by
-- its line: every tarkib save writes its lines anew.
CREATE TABLE "lot_good_photos" (
  "lot_id" uuid NOT NULL REFERENCES "receipt_lots"("id") ON DELETE CASCADE,
  "name_key" text NOT NULL,
  "attachment_id" uuid NOT NULL REFERENCES "attachments"("id") ON DELETE CASCADE,
  "set_by" uuid REFERENCES "users"("id"),
  "set_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("lot_id", "name_key")
);
