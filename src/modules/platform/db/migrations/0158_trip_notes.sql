-- «Lenta» on a factory trip (the owner, 2026-12-22, agreed to follow the truck's): a note belongs to ONE truck or to ONE
-- trip. The same table, because it is the same thing written by the same writer. Every row standing names its truck, so
-- the check holds for all of them and nothing is backfilled.
ALTER TABLE "batch_notes" ALTER COLUMN "batch_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "batch_notes" ADD COLUMN "pickup_id" uuid REFERENCES "pickups"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "batch_notes" ADD CONSTRAINT "batch_notes_owner_check" CHECK (num_nonnulls("batch_id", "pickup_id") = 1);
--> statement-breakpoint
CREATE INDEX "batch_notes_pickup_idx" ON "batch_notes" ("pickup_id", "created_at") WHERE "pickup_id" IS NOT NULL;
