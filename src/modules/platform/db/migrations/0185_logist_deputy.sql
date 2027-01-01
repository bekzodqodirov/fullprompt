-- The logist's stand-in for set dates (docs/PRIXOD-TARTIBI.md, part 6): one logist works here, and on a day he is away
-- nobody could plan a truck. The days are kept here; the right itself is an ordinary row of `user_roles`, put in and taken
-- out by wms/receipts/deputy.ts — so every door, list and message already knows the stand-in.
CREATE TABLE "logist_deputies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "from_day" date NOT NULL,
  "to_day" date NOT NULL,
  -- TRUE = this stand-in was given the role by the system, which takes it back; somebody who already held it keeps it.
  "granted" boolean NOT NULL DEFAULT false,
  "ended_at" timestamptz,
  "set_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "set_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "logist_deputies_days_check" CHECK ("to_day" >= "from_day" AND "to_day" - "from_day" <= 60)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "logist_deputies_one_unique" ON "logist_deputies" ((true)) WHERE "ended_at" IS NULL;
