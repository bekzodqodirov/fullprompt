-- The papers of a PRIXOD (docs/PRIXOD-TARTIBI.md, part 2 — the owner, 2027-01-01: «ozbekistonga kirishiga tosqinlik
-- qiladgan sertifikatlar … htoydan chiqishiga qarshilik qiladgan shular prixodni tayyor bolishidan oldin bilaylik»).
-- 0176 answers per TRUCK, i.e. when the cargo is already loaded. Same words, one step earlier; the truck reads these
-- answers and asks again only about what nobody answered here.
--
-- SIDE tables, ADDITIVE, nothing backfilled: no row = nobody has answered. Read behind `receiptPapersReady()`.
CREATE TABLE "receipt_doc_checks" (
  "receipt_id" uuid NOT NULL REFERENCES "receipts"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  -- 'waiting' = somebody is getting it: `holder` says who, `due` when.
  "state" text NOT NULL,
  "holder" text,
  "due" date,
  "note" text,
  -- The prixod's codes under the kind when it was said: a new one re-opens it.
  "codes" text[] NOT NULL DEFAULT '{}',
  "checked_by" uuid NOT NULL REFERENCES "users"("id"),
  "checked_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("receipt_id", "kind"),
  CONSTRAINT "receipt_doc_checks_state_check" CHECK ("state" IN ('waiting', 'ready', 'not_needed')),
  CONSTRAINT "receipt_doc_checks_holder_check"
    CHECK (("state" = 'waiting') = ("holder" IS NOT NULL) AND ("holder" IS NULL OR "holder" IN ('us', 'client', 'factory', 'agent'))),
  CONSTRAINT "receipt_doc_checks_due_check" CHECK ("due" IS NULL OR "state" = 'waiting')
);
--> statement-breakpoint
-- Which of the prixod's own files is the paper.
CREATE TABLE "receipt_doc_files" (
  "receipt_id" uuid NOT NULL REFERENCES "receipts"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "attachment_id" uuid NOT NULL REFERENCES "attachments"("id") ON DELETE CASCADE,
  "added_by" uuid NOT NULL REFERENCES "users"("id"),
  "added_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("receipt_id", "kind", "attachment_id")
);
--> statement-breakpoint
CREATE INDEX "receipt_doc_files_attachment_idx" ON "receipt_doc_files" ("attachment_id");
