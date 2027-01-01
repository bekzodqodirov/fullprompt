-- The day of everybody who works the prixods (docs/PRIXOD-TARTIBI.md, part 5).
--
-- «Tayyor» is derived and keeps no memory, so «who was given what today, what did they finish, what left unfinished» could
-- not be asked. One row per step a prixod owed, opened and closed by one sweep (wms/receipts/work-ledger.ts) from the same
-- sentence the card prints. No backfill: the first sweep opens what stands now.
CREATE TABLE "prixod_work" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "receipt_id" uuid NOT NULL REFERENCES "receipts"("id") ON DELETE CASCADE,
  "step" text NOT NULL,
  "owner" text NOT NULL,
  -- Whose it is today; NULL = nobody holds the job yet.
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "given_at" timestamptz NOT NULL,
  -- It waits for the client, or for a paper somebody is fetching: not this person's lateness.
  "waiting" boolean NOT NULL DEFAULT false,
  "closed_at" timestamptz,
  "closed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  -- The cargo left China (or was voided) with the step still owed.
  "left_open" boolean NOT NULL DEFAULT false,
  CONSTRAINT "prixod_work_owner_check" CHECK ("owner" IN ('ask', 'ved', 'logist')),
  CONSTRAINT "prixod_work_left_check" CHECK (NOT "left_open" OR "closed_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "prixod_work_open_unique" ON "prixod_work" ("receipt_id", "step") WHERE "closed_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "prixod_work_given_idx" ON "prixod_work" ("given_at");
--> statement-breakpoint
CREATE INDEX "prixod_work_closed_idx" ON "prixod_work" ("closed_at") WHERE "closed_at" IS NOT NULL;
--> statement-breakpoint
-- «So'radim, mijoz javob bermadi»: the last time somebody asked the client.
CREATE TABLE "receipt_ask_waits" (
  "receipt_id" uuid PRIMARY KEY REFERENCES "receipts"("id") ON DELETE CASCADE,
  "asked_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "client_asked_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- The evening table goes out once a day.
CREATE TABLE "prixod_day_sent" (
  "day" date PRIMARY KEY,
  "sent_at" timestamptz NOT NULL DEFAULT now()
);
