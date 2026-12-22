-- The owner's items 5 and 8 of 2026-12-22 (docs/TARKIB-XITOYCHA.md).
--
-- ADDITIVE. A server one migration behind keeps working: the three line columns are read through `to_jsonb` (a missing
-- column reads NULL), and the mark's table behind its probe (`wms/receipts/client-invoice-ready.ts`).

-- The Chinese name of a tarkib line — a DERIVED value a machine fills (5.1: the translator, then the AI's check; no
-- person confirms it). SQL-only: `saveComposition` inserts through the drizzle table, and a declared column would be
-- named by every save (#472). `source`: 'ai' = the model checked it; 'translator' = the translator's word, still owed
-- the check; 'same' = the line is already written in Chinese.
ALTER TABLE "lot_composition_lines" ADD COLUMN "name_zh" text;
--> statement-breakpoint
ALTER TABLE "lot_composition_lines" ADD COLUMN "name_zh_source" text;
--> statement-breakpoint
ALTER TABLE "lot_composition_lines" ADD COLUMN "name_zh_tries" smallint NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "lot_composition_lines" ADD CONSTRAINT "lot_composition_lines_name_zh_check" CHECK (
  ("name_zh" IS NULL) = ("name_zh_source" IS NULL)
  AND ("name_zh" IS NULL OR char_length(btrim("name_zh")) BETWEEN 1 AND 200)
  AND ("name_zh_source" IS NULL OR "name_zh_source" IN ('ai', 'translator', 'same'))
);
--> statement-breakpoint
-- What the ten-minute sweep still owes — every tarkib typed before this migration included.
CREATE INDEX "lot_composition_lines_zh_owed_idx" ON "lot_composition_lines" ("name_zh_tries")
  WHERE "name_zh_source" IS NULL OR "name_zh_source" = 'translator';
--> statement-breakpoint

-- «Invoysni mijozning o'zi beradi» (item 8): a row = this PRIXOD's client clears it himself and gives his own invoice,
-- so its goods are not on ours. Unmarking DELETES the row; the History keeps who and when. One writer:
-- `wms/receipts/client-invoice.ts`. The files are ordinary attachments of type 'client_invoice' on the prixod's id.
CREATE TABLE "receipt_client_invoice" (
  "receipt_id" uuid PRIMARY KEY REFERENCES "receipts"("id") ON DELETE CASCADE,
  "set_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "set_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

-- The Chinese-name check is billed on the one AI ledger, on no lot and no request: one call carries many names.
ALTER TABLE "ai_calc_passes" DROP CONSTRAINT IF EXISTS "ai_calc_passes_kind_check";
--> statement-breakpoint
ALTER TABLE "ai_calc_passes" ADD CONSTRAINT "ai_calc_passes_kind_check"
  CHECK ("kind" IN ('intake', 'grouping', 'pick', 'invoice', 'similar', 'tnved', 'tarkib', 'tarkib_zh'));
--> statement-breakpoint
ALTER TABLE "ai_calc_passes" DROP CONSTRAINT IF EXISTS "ai_calc_passes_anchor_check";
--> statement-breakpoint
ALTER TABLE "ai_calc_passes" ADD CONSTRAINT "ai_calc_passes_anchor_check" CHECK (
  CASE "kind"
    WHEN 'similar' THEN "request_id" IS NULL AND "intake_note_id" IS NULL
    WHEN 'tarkib_zh' THEN "request_id" IS NULL AND "intake_note_id" IS NULL
    WHEN 'intake' THEN "request_id" IS NOT NULL OR "intake_note_id" IS NOT NULL
    WHEN 'tnved' THEN "lot_id" IS NOT NULL AND "request_id" IS NULL AND "intake_note_id" IS NULL
    WHEN 'tarkib' THEN "lot_id" IS NOT NULL AND "request_id" IS NULL AND "intake_note_id" IS NULL
    ELSE "request_id" IS NOT NULL AND "intake_note_id" IS NULL
  END
);
