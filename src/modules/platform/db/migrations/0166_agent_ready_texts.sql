-- 0166 — ready texts, the chat's confirmed road, the nightly check and the step-down (AI sotuvchi, the second part of
-- stage 3b, docs/ai-toliq/qurish/STAGE-3B.md). Five NEW tables and nothing else: no old table gains a column, no
-- constraint is re-made, no row is written — the deploy itself changes nothing, and a server one migration behind reads
-- the module exactly as before (`agentReadyTextsReady()`, agent/config.ts).
--
-- (1) agent_block_texts  — one version of a ready text in one language, and who approved it.
-- (2) agent_turn_blocks  — the manifest: every ready text a reply carries, with the values the code filled in.
-- (3) agent_chat_roads   — truck or flight, in the customer's own typed words, one row per chat.
-- (4) agent_action_steps — why a right moved down by itself, and who gave it back.
-- (5) agent_fact_checks  — the nightly comparison of what was SENT with what is stored.
--
-- `gsr_ai_reader` is granted NOTHING. ROLLBACK: drop the five tables and this ledger row together.
CREATE TABLE "agent_block_texts" (
  "id" uuid PRIMARY KEY NOT NULL,
  "kind" text NOT NULL,
  "fact_id" uuid REFERENCES "kb_facts"("id") ON DELETE CASCADE,
  "locale" text NOT NULL,
  "body" text NOT NULL,
  "body_md5" text NOT NULL,
  "source_md5" text NOT NULL,
  "back_uz" text,
  "made_by" text NOT NULL,
  "input_tokens" integer NOT NULL DEFAULT 0,
  "output_tokens" integer NOT NULL DEFAULT 0,
  "cost_usd" numeric(10, 6),
  "approved_by" uuid REFERENCES "users"("id"),
  "approved_at" timestamp with time zone,
  "retired_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "agent_block_texts_kind_check" CHECK ("kind" ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT "agent_block_texts_locale_check" CHECK ("locale" IN ('uz', 'uz_cyrl', 'ru', 'en', 'fa', 'zh')),
  CONSTRAINT "agent_block_texts_body_check" CHECK (length("body") BETWEEN 1 AND 2000),
  CONSTRAINT "agent_block_texts_back_check" CHECK ("locale" NOT IN ('fa', 'zh') OR "back_uz" IS NOT NULL),
  CONSTRAINT "agent_block_texts_made_check" CHECK ("made_by" IN ('code', 'model', 'person')),
  CONSTRAINT "agent_block_texts_cost_check" CHECK ("cost_usd" IS NULL OR ("cost_usd" >= 0 AND "cost_usd" <> 'NaN'::numeric)),
  CONSTRAINT "agent_block_texts_approved_check" CHECK (("approved_by" IS NULL) = ("approved_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_block_texts_live_unique"
  ON "agent_block_texts" ("kind", "fact_id", "locale") NULLS NOT DISTINCT WHERE "retired_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "agent_turn_blocks" (
  "id" uuid PRIMARY KEY NOT NULL,
  "draft_id" uuid NOT NULL REFERENCES "agent_drafts"("id") ON DELETE CASCADE,
  "part_no" smallint NOT NULL,
  "seq" smallint NOT NULL,
  "manager_user_id" uuid NOT NULL,
  "peer_id" bigint NOT NULL,
  "client_id" uuid,
  "kind" text NOT NULL,
  "tool" text NOT NULL,
  "locale" text NOT NULL,
  "value" jsonb NOT NULL,
  "rendered" text NOT NULL,
  "rendered_md5" text NOT NULL,
  "text_id" uuid REFERENCES "agent_block_texts"("id") ON DELETE SET NULL,
  "source_table" text,
  "source_id" text,
  "source_rev" text,
  "road" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "agent_turn_blocks_place_unique" UNIQUE ("draft_id", "part_no", "seq"),
  CONSTRAINT "agent_turn_blocks_place_check" CHECK ("part_no" BETWEEN 1 AND 9 AND "seq" BETWEEN 1 AND 9),
  CONSTRAINT "agent_turn_blocks_kind_check" CHECK ("kind" ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT "agent_turn_blocks_road_check" CHECK ("road" IS NULL OR "road" IN ('road', 'air')),
  CONSTRAINT "agent_turn_blocks_value_check" CHECK (jsonb_typeof("value") = 'object')
);
--> statement-breakpoint
CREATE INDEX "agent_turn_blocks_chat_idx" ON "agent_turn_blocks" ("manager_user_id", "peer_id", "created_at");
--> statement-breakpoint
CREATE TABLE "agent_chat_roads" (
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "peer_id" bigint NOT NULL,
  "road" text,
  "status" text NOT NULL DEFAULT 'unknown',
  "asked_draft_id" uuid REFERENCES "agent_drafts"("id") ON DELETE SET NULL,
  "asked_at" timestamp with time zone,
  "confirmed_tg_message_id" bigint,
  "confirmed_at" timestamp with time zone,
  "air_spoken_tg_message_id" bigint,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "agent_chat_roads_pk" PRIMARY KEY ("manager_user_id", "peer_id"),
  CONSTRAINT "agent_chat_roads_road_check" CHECK ("road" IS NULL OR "road" IN ('road', 'air')),
  CONSTRAINT "agent_chat_roads_status_check" CHECK ("status" IN ('unknown', 'asked', 'confirmed')),
  CONSTRAINT "agent_chat_roads_confirmed_check" CHECK (
    ("status" = 'confirmed') = ("confirmed_tg_message_id" IS NOT NULL AND "confirmed_at" IS NOT NULL AND "road" IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE TABLE "agent_action_steps" (
  "id" uuid PRIMARY KEY NOT NULL,
  "action" text NOT NULL,
  "from_position" text NOT NULL,
  "had_choice" boolean NOT NULL,
  "to_position" text NOT NULL,
  "reason" text NOT NULL,
  "evidence" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  "restored_by" uuid REFERENCES "users"("id"),
  "restored_at" timestamp with time zone,
  CONSTRAINT "agent_action_steps_action_check" CHECK ("action" ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT "agent_action_steps_positions_check" CHECK (
    "from_position" IN ('ozi', 'nazoratda', 'sorab', 'odam') AND "to_position" IN ('ozi', 'nazoratda', 'sorab', 'odam')
  ),
  CONSTRAINT "agent_action_steps_reason_check" CHECK ("reason" IN ('mistakes', 'single_mistake')),
  CONSTRAINT "agent_action_steps_restored_check" CHECK (("restored_by" IS NULL) = ("restored_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_action_steps_open_unique" ON "agent_action_steps" ("action") WHERE "restored_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "agent_fact_checks" (
  "id" uuid PRIMARY KEY NOT NULL,
  "day" date NOT NULL,
  "outbox_id" uuid NOT NULL REFERENCES "agent_outbox"("id") ON DELETE CASCADE,
  "block_id" uuid REFERENCES "agent_turn_blocks"("id") ON DELETE CASCADE,
  "check_name" text NOT NULL,
  "action" text,
  "ok" boolean NOT NULL,
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "seen_by" uuid REFERENCES "users"("id"),
  "seen_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "agent_fact_checks_once_unique" UNIQUE NULLS NOT DISTINCT ("outbox_id", "block_id", "check_name"),
  CONSTRAINT "agent_fact_checks_name_check" CHECK (
    "check_name" IN ('rendered_is_sent', 'numeral_maps', 'value_vs_source', 'client_is_chat', 'road_matches')
  ),
  CONSTRAINT "agent_fact_checks_seen_check" CHECK (("seen_by" IS NULL) = ("seen_at" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "agent_fact_checks_day_idx" ON "agent_fact_checks" ("day");
--> statement-breakpoint
CREATE INDEX "agent_fact_checks_open_idx" ON "agent_fact_checks" ("created_at") WHERE NOT "ok" AND "seen_at" IS NULL;
