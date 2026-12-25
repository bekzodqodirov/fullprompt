-- The full AI seller, stage 8 «O'zi yozadi» (docs/ai-toliq/qurish/STAGE-7-9.md Part B), its first part: P1 «To'xtash»
-- and the BOT half of P3 «Juma». The AI's own number writes first to nobody yet; its reminders (P2) and its greetings
-- wait for the new guard (3b), and find their tables here.
--
-- agent_contact_stops — who must not be written to unasked. Keyed by the PERSON (a Telegram user id is the same number
-- on the AI's account, on a reserve and in the company bot), so one «yozmang» holds everywhere. A row is never deleted:
-- a lifted stop keeps who lifted it, and a purged chat blanks `said` and leaves the stop standing.
--
-- agent_campaigns — a text approved once by a person. No row is inserted here: the Friday greeting is a code default
-- that becomes a row at the approval, so a deploy greets nobody.
--
-- agent_first_plans — the plan IS the claim: one row per person per day, and a customer is greeted at most once a month
-- whatever the campaign or the carrier. A day a person switched off, or a row that was cancelled, does not use the
-- month up. A row carried by the AI's own number must name the customer's line it stands on (nobody who never wrote is
-- ever written to from it); the bot needs none, its customers pressed /start.
--
-- Additive. One migration behind (`contactStopsReady`, `agentFirstReady`): nothing is planned, the page sections are
-- absent, the stop words are not remembered. gsr_ai_reader is granted NOTHING on these (stated).
CREATE TABLE "agent_contact_stops" (
  "tg_user_id" bigint NOT NULL,
  "scope" text NOT NULL,
  "client_id" uuid REFERENCES "clients"("id") ON DELETE SET NULL,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "source" text NOT NULL,
  "said" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "lifted_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "lifted_at" timestamptz,
  PRIMARY KEY ("tg_user_id", "scope"),
  CONSTRAINT "agent_contact_stops_scope_check" CHECK ("scope" IN ('all', 'greetings')),
  CONSTRAINT "agent_contact_stops_source_check" CHECK ("source" IN ('words', 'block', 'button', 'person')),
  CONSTRAINT "agent_contact_stops_said_check" CHECK ("said" IS NULL OR char_length("said") <= 200),
  CONSTRAINT "agent_contact_stops_lift_check" CHECK ("lifted_by" IS NULL OR "lifted_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX "agent_contact_stops_live_idx" ON "agent_contact_stops" ("created_at" DESC) WHERE "lifted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "agent_campaigns" (
  "id" uuid PRIMARY KEY,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "rule" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "bot_texts" jsonb NOT NULL,
  "approved_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "approved_at" timestamptz,
  "paused_at" timestamptz,
  "pause_reason" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_campaigns_kind_check" CHECK ("kind" IN ('friday', 'custom')),
  CONSTRAINT "agent_campaigns_approved_check" CHECK (("approved_by" IS NULL) = ("approved_at" IS NULL)),
  CONSTRAINT "agent_campaigns_paused_check" CHECK ("pause_reason" IS NULL OR "paused_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_campaigns_one_friday" ON "agent_campaigns" ("kind") WHERE "kind" = 'friday';
--> statement-breakpoint
CREATE TABLE "agent_first_plans" (
  "id" uuid PRIMARY KEY,
  "kind" text NOT NULL,
  "step" smallint,
  "carrier" text NOT NULL,
  "tg_user_id" bigint NOT NULL,
  "manager_user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "client_id" uuid REFERENCES "clients"("id") ON DELETE CASCADE,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE CASCADE,
  "quote_id" uuid REFERENCES "agent_quotes"("id") ON DELETE CASCADE,
  "campaign_id" uuid REFERENCES "agent_campaigns"("id") ON DELETE RESTRICT,
  "anchor_tg_message_id" bigint,
  "day" date NOT NULL,
  "due_at" timestamptz NOT NULL,
  "month" date NOT NULL,
  "status" text NOT NULL DEFAULT 'planned',
  "skip_reason" text,
  "draft_id" uuid REFERENCES "agent_drafts"("id") ON DELETE CASCADE,
  "broadcast_id" uuid REFERENCES "broadcasts"("id") ON DELETE SET NULL,
  "answered_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "settled_at" timestamptz,
  CONSTRAINT "agent_first_plans_kind_check" CHECK ("kind" IN ('quote_reminder', 'greeting')),
  CONSTRAINT "agent_first_plans_carrier_check" CHECK ("carrier" IN ('seat', 'bot')),
  CONSTRAINT "agent_first_plans_status_check" CHECK ("status" IN ('planned', 'drafted', 'sent', 'skipped', 'cancelled', 'failed')),
  CONSTRAINT "agent_first_plans_whose_check" CHECK ("client_id" IS NOT NULL OR "lead_id" IS NOT NULL),
  CONSTRAINT "agent_first_plans_quote_check" CHECK ("kind" <> 'quote_reminder' OR ("quote_id" IS NOT NULL AND "step" IS NOT NULL)),
  CONSTRAINT "agent_first_plans_campaign_check" CHECK ("kind" <> 'greeting' OR "campaign_id" IS NOT NULL),
  CONSTRAINT "agent_first_plans_wrote_check" CHECK ("carrier" = 'bot' OR ("anchor_tg_message_id" IS NOT NULL AND "manager_user_id" IS NOT NULL)),
  CONSTRAINT "agent_first_plans_month_check" CHECK ("month" = date_trunc('month', "day"::timestamp)::date)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_first_plans_draft_idx" ON "agent_first_plans" ("draft_id") WHERE "draft_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_first_plans_quote_step_idx" ON "agent_first_plans" ("quote_id", "step") WHERE "quote_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_first_plans_greeting_day_idx" ON "agent_first_plans" ("tg_user_id", "day") WHERE "kind" = 'greeting';
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_first_plans_greeting_month_idx" ON "agent_first_plans" ("tg_user_id", "month") WHERE "kind" = 'greeting' AND "status" NOT IN ('skipped', 'cancelled');
--> statement-breakpoint
CREATE INDEX "agent_first_plans_due_idx" ON "agent_first_plans" ("due_at") WHERE "status" = 'planned';
--> statement-breakpoint
CREATE INDEX "agent_first_plans_broadcast_idx" ON "agent_first_plans" ("broadcast_id") WHERE "broadcast_id" IS NOT NULL;
