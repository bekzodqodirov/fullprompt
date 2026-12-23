-- The full AI seller, stage 4 «Narxni oxirigacha aytadi» (docs/ai-toliq/qurish/STAGE-4-6.md §4): what the AI TOLD a
-- customer as a price, one row per figure per reply — a table price, an avia price, a VED price, or the figure he typed
-- with 💵. The words live in Telegram; this is the one place the system remembers the number, until when it holds, and
-- whether it stands on the card. ONE writer and one reader: `agent/quotes.ts`.
--
-- NUMBERED «the next after the journal's tail». Another session's open PR may hold this same number: whichever merges
-- SECOND renumbers its file, its tag and its `when` to the tail it finds (#605, #1040).
--
-- One new table and nothing else: no CHECK is re-made and no existing table gains a column, so the old image runs on
-- this schema and a new image one migration behind asks `agentQuotesReady` (agent/config.ts) and writes no row.
--
-- `entity_type`/`entity_id` are a PAIR, both or neither: a customer of the book with no open deal (or with several) is
-- told a price that belongs to no card yet, and that price must still be remembered — the chat is the key then. A
-- won lead's rows follow it onto its deal (`winLead`; `tests/unit/agent-quote-rekey.test.ts` derives the fence).
--
-- `carrier` is born here so nobody re-makes this table later: 'seat' is the only value this stage writes; 'bot' is
-- reserved for a price told in the company bot, which his 28 a forbids today.
--
-- gsr_ai_reader (0080, allowlist default-deny) is granted NOTHING: these are prices customers were told.
CREATE TABLE "agent_quotes" (
  "id" uuid PRIMARY KEY NOT NULL,
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "draft_id" uuid REFERENCES "agent_drafts"("id") ON DELETE SET NULL,
  "outbox_id" uuid,
  "kind" text NOT NULL,
  "entity_type" text,
  "entity_id" uuid,
  "request_id" uuid,
  "offer_id" uuid REFERENCES "calc_offers"("id") ON DELETE SET NULL,
  "total_usd" numeric(14, 2) NOT NULL,
  "rate_usd" numeric(14, 4),
  "unit" text,
  "kg" numeric(12, 3),
  "m3" numeric(12, 4),
  "zone" text,
  "origin_place" text,
  "told_at" timestamp with time zone NOT NULL,
  "valid_until" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'told' NOT NULL,
  "supersedes_id" uuid,
  "card_written" boolean DEFAULT false NOT NULL,
  "card_skip" text,
  "carrier" text DEFAULT 'seat' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "agent_quotes_kind_check" CHECK ("kind" IN ('table', 'avia', 'calc', 'owner')),
  CONSTRAINT "agent_quotes_entity_check" CHECK (
    ("entity_type" IS NULL) = ("entity_id" IS NULL) AND ("entity_type" IS NULL OR "entity_type" IN ('lead', 'deal'))
  ),
  -- NaN answers TRUE to «> 0» in postgres (#777): it is excluded by name.
  CONSTRAINT "agent_quotes_total_check" CHECK ("total_usd" > 0 AND "total_usd" <> 'NaN'::numeric),
  CONSTRAINT "agent_quotes_unit_check" CHECK ("unit" IS NULL OR "unit" IN ('m3', 'kg')),
  CONSTRAINT "agent_quotes_status_check" CHECK ("status" IN ('told', 'superseded', 'honoured', 'corrected', 'withdrawn')),
  CONSTRAINT "agent_quotes_carrier_check" CHECK ("carrier" IN ('seat', 'bot'))
);
--> statement-breakpoint
-- A retried after-send job finds its row and writes no second one; two different figures of one kind in one reply are two
-- rows. A purged draft (draft_id NULL) collides with nobody.
CREATE UNIQUE INDEX "agent_quotes_once_idx" ON "agent_quotes" (
  "draft_id", "kind", (coalesce("request_id", '00000000-0000-0000-0000-000000000000'::uuid)), "total_usd"
);
--> statement-breakpoint
CREATE INDEX "agent_quotes_chat_idx" ON "agent_quotes" ("manager_user_id", "peer_id", "told_at");
--> statement-breakpoint
CREATE INDEX "agent_quotes_card_idx" ON "agent_quotes" ("entity_type", "entity_id") WHERE "entity_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "agent_quotes_request_idx" ON "agent_quotes" ("request_id") WHERE "request_id" IS NOT NULL;
