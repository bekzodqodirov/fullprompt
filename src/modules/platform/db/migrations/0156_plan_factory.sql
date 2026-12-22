-- Zavod reyslari planda (docs/ZAVOD-PLANDA.md) — the owner's item 2 of
-- 2026-12-22, answered «hammasi yulduzcha» (2.1a 2.2a 2.3a 2.4a).
--
-- A load plan may take cargo that is still at a FACTORY: a whole pickup trip,
-- or one client's whole load in it. Nothing is a carton yet — the cartons are
-- minted when the warehouse receives them — so the promise hangs off the plan
-- VERSION and not off a plan line. The line is written when the cargo is
-- received, and `plan_factory_lots` says which factory load it answers.
--
-- Two side tables and no new column on a hot table (#1381). Additive: a
-- server one migration behind reads neither (`planFactoryReady()`).
-- `gsr_ai_reader` is granted nothing here, on purpose.
CREATE TABLE "plan_factory_loads" (
  "id" uuid PRIMARY KEY,
  "version_id" uuid NOT NULL REFERENCES "load_plan_versions"("id") ON DELETE CASCADE,
  "pickup_id" uuid NOT NULL REFERENCES "pickups"("id") ON DELETE CASCADE,
  "client_id" uuid REFERENCES "clients"("id"),
  "marking" text,
  "goods" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "box_count" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'offered',
  "came_boxes" integer NOT NULL DEFAULT 0,
  "closed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "plan_factory_loads_status_check" CHECK ("status" IN ('offered', 'owed', 'came', 'missed')),
  CONSTRAINT "plan_factory_loads_owner_check" CHECK (
    ("client_id" IS NOT NULL) <> (nullif(btrim("marking"), '') IS NOT NULL)
  ),
  CONSTRAINT "plan_factory_loads_count_check" CHECK ("box_count" > 0 AND "came_boxes" >= 0)
);
--> statement-breakpoint
CREATE INDEX "plan_factory_loads_version_idx" ON "plan_factory_loads" ("version_id");
--> statement-breakpoint
CREATE INDEX "plan_factory_loads_pickup_idx" ON "plan_factory_loads" ("pickup_id");
--> statement-breakpoint
CREATE TABLE "plan_factory_lots" (
  "line_id" uuid PRIMARY KEY REFERENCES "load_plan_lines"("id") ON DELETE CASCADE,
  "load_id" uuid NOT NULL REFERENCES "plan_factory_loads"("id") ON DELETE CASCADE,
  -- No foreign key, on purpose: the approval writes this row holding the
  -- origin's road lock, while a void or a detach holds the prixod FOR UPDATE
  -- and waits for that lock — the key's share lock would close the circle.
  "receipt_id" uuid NOT NULL,
  "boxes" integer NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "plan_factory_lots_boxes_check" CHECK ("boxes" > 0)
);
--> statement-breakpoint
CREATE INDEX "plan_factory_lots_load_idx" ON "plan_factory_lots" ("load_id");
--> statement-breakpoint
CREATE INDEX "plan_factory_lots_receipt_idx" ON "plan_factory_lots" ("receipt_id");
