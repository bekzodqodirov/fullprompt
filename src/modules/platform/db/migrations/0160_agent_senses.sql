-- The full AI seller, stage 2a «Ko'radi» (docs/ai-toliq/qurish/STAGE-2.md §3): what the AI READ off a customer's paper,
-- and what the customer said about it. Two new tables and nothing else: no constraint is re-made and no existing table
-- gains a column, so the code of 0155 keeps working over this schema and rolling back needs no step here.
--
-- A figure read off a file is a GUESS until the customer types «ha»: `agent_readings` keeps the guess, `agent_readbacks`
-- the block that showed it to them and their answer. No figure reaches a price or a VED job on the first alone.
--
-- gsr_ai_reader (0080, allowlist default-deny) is granted NOTHING on them (stated): they hold customers' papers.
-- Both tables are keyed by the chat and purged with it (agent/purge.ts).

-- (1) One row per ATTACHMENT: the memo («read once») and the ledger of what the reading cost — never `agent_runs` (its
-- tokens and counts are the replies' day) and never `ai_calc_passes`. `sense` and `kind` are born with stage 2b's ears.
CREATE TABLE "agent_readings" (
  "attachment_id" uuid PRIMARY KEY REFERENCES "attachments"("id") ON DELETE CASCADE,
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "tg_message_id" bigint NOT NULL,
  "sense" text NOT NULL,
  "kind" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued',
  "reason" text,
  "reader" text,
  "escalated" boolean NOT NULL DEFAULT false,
  "result" jsonb,
  "body" text,
  "duration_sec" integer,
  "provider" text,
  "model" text,
  "input_tokens" integer NOT NULL DEFAULT 0,
  "output_tokens" integer NOT NULL DEFAULT 0,
  "billed_sec" integer,
  "cost_usd" numeric(10,6),
  "wake_anchor_tg_message_id" bigint,
  "feedback" text,
  "feedback_by" uuid REFERENCES "users"("id"),
  "feedback_at" timestamptz,
  "claimed_at" timestamptz,
  "settled_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_readings_sense_check" CHECK ("sense" IN ('read', 'heard')),
  CONSTRAINT "agent_readings_kind_check" CHECK ("kind" IN ('sheet', 'pdf', 'image', 'voice', 'audio', 'other')),
  CONSTRAINT "agent_readings_status_check" CHECK ("status" IN ('queued', 'reading', 'done', 'failed', 'skipped')),
  CONSTRAINT "agent_readings_reader_check" CHECK ("reader" IS NULL OR "reader" IN ('table', 'fast', 'heavy', 'speech')),
  CONSTRAINT "agent_readings_body_check" CHECK ("body" IS NULL OR length("body") <= 4000),
  CONSTRAINT "agent_readings_feedback_check" CHECK ("feedback" IS NULL OR "feedback" = 'bad')
);
--> statement-breakpoint
CREATE INDEX "agent_readings_chat_idx" ON "agent_readings" ("manager_user_id", "peer_id", "created_at");
--> statement-breakpoint
-- The day's count (read-store `claimReading`): every reading a model was paid for, by the moment it was claimed.
CREATE INDEX "agent_readings_day_idx" ON "agent_readings" ("claimed_at")
  WHERE "status" IN ('reading', 'done', 'failed') AND "reader" IS DISTINCT FROM 'table';
--> statement-breakpoint
-- (2) One row per «O'qiganim» block drafted: exactly the fields it printed, and the customer's typed answer. WHEN it
-- reached them is its outbox part's own fact, never stored twice.
CREATE TABLE "agent_readbacks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "draft_id" uuid NOT NULL REFERENCES "agent_drafts"("id") ON DELETE CASCADE,
  "sense" text NOT NULL,
  "attachment_ids" uuid[] NOT NULL,
  "sheet" jsonb NOT NULL,
  "sheet_md5" text NOT NULL,
  "status" text NOT NULL DEFAULT 'asked',
  "answer_tg_message_id" bigint,
  "answered_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_readbacks_sense_check" CHECK ("sense" IN ('read', 'heard')),
  CONSTRAINT "agent_readbacks_status_check" CHECK ("status" IN ('asked', 'confirmed', 'corrected', 'expired')),
  CONSTRAINT "agent_readbacks_answer_check"
    CHECK (("status" IN ('confirmed', 'corrected')) = ("answer_tg_message_id" IS NOT NULL)),
  CONSTRAINT "agent_readbacks_draft_unique" UNIQUE ("draft_id")
);
--> statement-breakpoint
CREATE INDEX "agent_readbacks_chat_idx" ON "agent_readbacks" ("manager_user_id", "peer_id", "created_at");
