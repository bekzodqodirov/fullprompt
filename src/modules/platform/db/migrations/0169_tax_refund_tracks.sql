-- Tax refund nazorati (the owner, 2026-12-25; docs/TAX-REFUND-NAZORATI.md). The refund is agreed with the FACTORY in a
-- WeChat group the outside agent is added to, and nothing in the system said how far that went: «qoshdikmi bitimi
-- bilolmay qolyabman», «qaysi yukga qaytarildi qaysinga qaytarilmadi bila olmayabman».
--
-- Additive: three new tables, no existing row or constraint touched. Every reader stands behind
-- `taxRefundTracksReady()`; a server one migration behind draws and gates exactly as before.
--
-- The agents who do the refunds — his «agent 2 3 ta bolishi mumkun». They have no login (his 8b: no link either); a
-- name is what a person picks when they add the agent to a group. Hidden, never deleted: old prixods name them.
CREATE TABLE "tax_refund_agents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "active" boolean NOT NULL DEFAULT true,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "tax_refund_agents_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "tax_refund_agents_name_unique" ON "tax_refund_agents" (lower("name"));
--> statement-breakpoint
-- How far ONE prixod's refund has gone. No row = nobody opened a group for it. His «1 zavotga ochiladi»: the group is
-- the factory's, so the row names the factory and the group's name is derived from it, never stored.
-- 'group' = the group exists and the agent is not in it yet.
CREATE TABLE "tax_refund_tracks" (
  "receipt_id" uuid PRIMARY KEY REFERENCES "receipts"("id") ON DELETE CASCADE,
  "factory_id" uuid NOT NULL REFERENCES "factories"("id"),
  "agent_id" uuid REFERENCES "tax_refund_agents"("id"),
  "stage" text NOT NULL,
  "reason" text,
  "stage_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "stage_at" timestamptz NOT NULL DEFAULT now(),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "tax_refund_tracks_stage_check" CHECK ("stage" IN ('group', 'agent', 'papers', 'refunded', 'failed')),
  -- The departure rule reads the stage alone, so a stage past 'group' may never stand without an agent.
  CONSTRAINT "tax_refund_tracks_agent_check" CHECK ("stage" IN ('group', 'failed') OR "agent_id" IS NOT NULL),
  CONSTRAINT "tax_refund_tracks_reason_check" CHECK ("stage" <> 'failed' OR length(btrim(coalesce("reason", ''))) > 0)
);
--> statement-breakpoint
-- «This factory's group already exists, and that agent is in it» — read off its newest prixod.
CREATE INDEX "tax_refund_tracks_factory_idx" ON "tax_refund_tracks" ("factory_id", "updated_at" DESC);
--> statement-breakpoint
-- The morning message: one per person per Tashkent day, claimed before it leaves.
CREATE TABLE "tax_refund_daily" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "sent_at" timestamptz NOT NULL,
  "count" integer NOT NULL,
  CONSTRAINT "tax_refund_daily_pk" PRIMARY KEY ("user_id", "day")
);
