-- «Lenta» on the truck card (the owner, 2026-12-22: «shu partiyaga tegishli notelar … yozib qoyib keyin qarab eslab
-- olgani»): notes about one truck. Additive, nothing backfilled — the truck's HISTORY is already in audit_log and the
-- money tables and is read from there; only the notes had no home. The id is minted by the form, so a press repeated
-- after a lost answer is the same note. A deletion keeps the row (who and when) and the screen stops showing the text.
CREATE TABLE "batch_notes" (
  "id" uuid PRIMARY KEY NOT NULL,
  "batch_id" uuid NOT NULL REFERENCES "batches"("id") ON DELETE CASCADE,
  "body" text NOT NULL,
  "pinned_at" timestamp with time zone,
  "pinned_by" uuid REFERENCES "users"("id"),
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone,
  "deleted_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "batch_notes_body_check" CHECK (length(btrim("body")) BETWEEN 1 AND 4000)
);
--> statement-breakpoint
CREATE INDEX "batch_notes_batch_idx" ON "batch_notes" ("batch_id", "created_at");
