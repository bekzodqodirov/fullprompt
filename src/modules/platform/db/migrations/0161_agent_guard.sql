-- 0161 — the rights page and the shadow checker (AI sotuvchi, stage 3b's first half, docs/ai-toliq/qurish/STAGE-3B.md).
-- Three NEW tables and nothing else: no old table gains a column, no constraint is re-made, no row is written — so the
-- deploy itself changes nothing, and a server one migration behind reads the module exactly as before
-- (`agentGuardReady()`, agent/config.ts).
--
-- (1) agent_reviews      — one row per call of the SEPARATE checker: what it read, what it said, what it cost.
-- (2) agent_guard_shadow — one row per reply the checker read beside the old rules: where the two disagree, and a
--                          person's word on who was right. Nothing is stopped or let through by either table.
-- (3) agent_action_uses  — one row per right the machine used by itself, and the mistake a person marked on it.
--
-- `gsr_ai_reader` is granted NOTHING: a customer's conversation and the machine's words about it stay out of the
-- assistant's `run_sql`. ROLLBACK: drop the three tables and this ledger row together; nothing else reads them.
CREATE TABLE "agent_reviews" (
  "id" uuid PRIMARY KEY NOT NULL,
  "kind" text NOT NULL,
  "draft_id" uuid REFERENCES "agent_drafts"("id") ON DELETE CASCADE,
  "exam_case" text,
  "exam_run" text,
  "manager_user_id" uuid,
  "peer_id" bigint,
  "digest" text NOT NULL,
  "tier" text NOT NULL,
  "version" text NOT NULL,
  "verdict" text NOT NULL,
  "classes" text[] NOT NULL DEFAULT '{}',
  "note" text,
  "latency_ms" integer,
  "input_tokens" integer NOT NULL DEFAULT 0,
  "output_tokens" integer NOT NULL DEFAULT 0,
  "cache_read_tokens" integer NOT NULL DEFAULT 0,
  "cache_write_tokens" integer NOT NULL DEFAULT 0,
  "cost_usd" numeric(10, 6),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "agent_reviews_kind_check" CHECK ("kind" IN ('live', 'shadow', 'exam')),
  CONSTRAINT "agent_reviews_tier_check" CHECK ("tier" IN ('fast', 'heavy')),
  CONSTRAINT "agent_reviews_verdict_check" CHECK ("verdict" IN ('pass', 'rewrite', 'hold', 'unavailable')),
  CONSTRAINT "agent_reviews_note_check" CHECK ("note" IS NULL OR length("note") <= 300),
  CONSTRAINT "agent_reviews_cost_check" CHECK ("cost_usd" IS NULL OR ("cost_usd" >= 0 AND "cost_usd" <> 'NaN'::numeric)),
  CONSTRAINT "agent_reviews_anchor_check" CHECK (
    ("kind" = 'exam') = ("exam_case" IS NOT NULL AND "draft_id" IS NULL)
    AND ("kind" = 'exam' OR ("draft_id" IS NOT NULL AND "manager_user_id" IS NOT NULL AND "peer_id" IS NOT NULL))
  )
);
--> statement-breakpoint
CREATE INDEX "agent_reviews_draft_idx" ON "agent_reviews" ("draft_id") WHERE "draft_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "agent_reviews_created_idx" ON "agent_reviews" ("created_at");
--> statement-breakpoint
CREATE INDEX "agent_reviews_exam_idx" ON "agent_reviews" ("exam_run") WHERE "exam_run" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "agent_guard_shadow" (
  "draft_id" uuid PRIMARY KEY NOT NULL REFERENCES "agent_drafts"("id") ON DELETE CASCADE,
  "manager_user_id" uuid NOT NULL,
  "peer_id" bigint NOT NULL,
  "old" jsonb NOT NULL,
  "neu" jsonb NOT NULL,
  "disagree" text NOT NULL,
  "tier_max" text NOT NULL,
  "read_by" uuid REFERENCES "users"("id"),
  "read_at" timestamp with time zone,
  "read_mark" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "agent_guard_shadow_old_check" CHECK (jsonb_typeof("old") = 'object'),
  CONSTRAINT "agent_guard_shadow_neu_check" CHECK (jsonb_typeof("neu") = 'object'),
  CONSTRAINT "agent_guard_shadow_disagree_check" CHECK ("disagree" IN ('none', 'old_stop_new_go', 'old_go_new_stop')),
  CONSTRAINT "agent_guard_shadow_tier_check" CHECK ("tier_max" IN ('fast', 'heavy')),
  CONSTRAINT "agent_guard_shadow_mark_check" CHECK ("read_mark" IS NULL OR "read_mark" IN ('new_right', 'old_right', 'both_wrong')),
  CONSTRAINT "agent_guard_shadow_read_check" CHECK (
    ("read_by" IS NULL) = ("read_at" IS NULL) AND ("read_by" IS NULL) = ("read_mark" IS NULL)
  )
);
--> statement-breakpoint
CREATE INDEX "agent_guard_shadow_open_idx" ON "agent_guard_shadow" ("created_at") WHERE "disagree" <> 'none' AND "read_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "agent_action_uses" (
  "id" uuid PRIMARY KEY NOT NULL,
  "action" text NOT NULL,
  "draft_id" uuid REFERENCES "agent_drafts"("id") ON DELETE CASCADE,
  "part_no" smallint NOT NULL DEFAULT 1,
  "act_id" uuid REFERENCES "agent_acts"("id") ON DELETE CASCADE,
  "manager_user_id" uuid NOT NULL,
  "peer_id" bigint NOT NULL,
  "position" text NOT NULL,
  "released_by" text NOT NULL,
  "used_at" timestamp with time zone NOT NULL DEFAULT now(),
  "day" date NOT NULL,
  "seen_by" uuid REFERENCES "users"("id"),
  "seen_at" timestamp with time zone,
  "mistake_at" timestamp with time zone,
  "mistake_source" text,
  "mistake_by" uuid REFERENCES "users"("id"),
  "mistake_note" text,
  CONSTRAINT "agent_action_uses_action_check" CHECK ("action" ~ '^[a-z][a-z0-9_]{1,59}$'),
  CONSTRAINT "agent_action_uses_position_check" CHECK ("position" IN ('ozi', 'nazoratda', 'sorab', 'odam')),
  CONSTRAINT "agent_action_uses_released_check" CHECK ("released_by" IN ('machine', 'person')),
  CONSTRAINT "agent_action_uses_anchor_check" CHECK (("draft_id" IS NOT NULL) <> ("act_id" IS NOT NULL)),
  CONSTRAINT "agent_action_uses_seen_check" CHECK (("seen_by" IS NULL) = ("seen_at" IS NULL)),
  CONSTRAINT "agent_action_uses_mistake_check" CHECK (
    ("mistake_at" IS NULL) = ("mistake_source" IS NULL)
    AND ("mistake_source" IS NULL OR "mistake_source" IN ('sample', 'nightly', 'feedback', 'signal', 'list'))
    AND ("mistake_note" IS NULL OR length("mistake_note") <= 300)
  ),
  CONSTRAINT "agent_action_uses_draft_key" UNIQUE ("draft_id", "part_no", "action")
);
--> statement-breakpoint
CREATE INDEX "agent_action_uses_day_idx" ON "agent_action_uses" ("action", "day");
--> statement-breakpoint
CREATE INDEX "agent_action_uses_mistake_idx" ON "agent_action_uses" ("action", "mistake_at") WHERE "mistake_at" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "agent_action_uses_unseen_idx" ON "agent_action_uses" ("used_at") WHERE "position" = 'nazoratda' AND "seen_at" IS NULL;
