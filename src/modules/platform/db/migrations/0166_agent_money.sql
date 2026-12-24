-- The full AI seller, stage 6 «Savdolashadi, pulni eslatadi» (docs/ai-toliq/qurish/STAGE-4-6.md §6): the discount a
-- customer asked for and what became of it, and a customer's «to'ladim» — a CLAIM about money, never money.
--
-- NUMBERED «the next after the journal's tail». Another session's open PR may hold this same number: whichever merges
-- SECOND renumbers its file, its tag and its `when` to the tail it finds (#605, #1040).
--
-- Two new tables and nothing else: no CHECK is re-made and no existing table gains a column, so the old image runs on
-- this schema and a new image one migration behind asks `agentMoneyReady` (agent/config.ts) and offers none of it.
--
-- `agent_concessions`: ONE live answer per card (his 23 c — «once per deal»). The room a discount came out of is NEVER
-- stored: it is the floor's shadow (law 4). A price told where no single card stands is keyed by its chat instead.
--
-- gsr_ai_reader (0080, allowlist default-deny) is granted NOTHING.
CREATE TABLE "agent_concessions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "quote_id" uuid NOT NULL REFERENCES "agent_quotes"("id") ON DELETE CASCADE,
  "entity_type" text,
  "entity_id" uuid,
  "via" text NOT NULL,
  "status" text NOT NULL,
  "offered_pcts" text,
  "given_pct" numeric(5, 2),
  "given_usd" numeric(14, 2),
  "new_total_usd" numeric(14, 2),
  "case_id" uuid,
  "draft_id" uuid,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "agent_concessions_via_check" CHECK ("via" IN ('markup', 'card')),
  CONSTRAINT "agent_concessions_status_check" CHECK ("status" IN ('asked', 'given', 'refused', 'expired')),
  CONSTRAINT "agent_concessions_entity_check" CHECK (
    ("entity_type" IS NULL) = ("entity_id" IS NULL) AND ("entity_type" IS NULL OR "entity_type" IN ('lead', 'deal'))
  ),
  CONSTRAINT "agent_concessions_given_check" CHECK (
    ("status" = 'given') = ("given_usd" IS NOT NULL AND "new_total_usd" IS NOT NULL)
    AND ("given_usd" IS NULL) = ("new_total_usd" IS NULL)
  ),
  -- NaN answers TRUE to «> 0» in postgres (#777): it is excluded by name.
  CONSTRAINT "agent_concessions_money_check" CHECK (
    ("given_usd" IS NULL OR ("given_usd" > 0 AND "given_usd" <> 'NaN'::numeric))
    AND ("new_total_usd" IS NULL OR ("new_total_usd" > 0 AND "new_total_usd" <> 'NaN'::numeric))
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_concessions_card_idx" ON "agent_concessions" ("entity_type", "entity_id")
  WHERE "entity_id" IS NOT NULL AND "status" IN ('asked', 'given', 'refused');
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_concessions_chat_idx" ON "agent_concessions" ("manager_user_id", "peer_id")
  WHERE "entity_id" IS NULL AND "status" IN ('asked', 'given', 'refused');
--> statement-breakpoint
CREATE INDEX "agent_concessions_peer_idx" ON "agent_concessions" ("manager_user_id", "peer_id", "created_at");
--> statement-breakpoint
CREATE INDEX "agent_concessions_case_idx" ON "agent_concessions" ("case_id") WHERE "case_id" IS NOT NULL;
--> statement-breakpoint
-- «Mijoz to'ladim dedi». It is a company record like a cost request (0083), so it SURVIVES the purge of a chat. Nothing
-- here is money: a person who holds finance.manage ties it to a payment ALREADY in the ledger, or says it was not found.
CREATE TABLE "payment_claims" (
  "id" uuid PRIMARY KEY NOT NULL,
  "client_id" uuid NOT NULL REFERENCES "clients"("id"),
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "tg_message_id" bigint NOT NULL,
  "attachment_id" uuid REFERENCES "attachments"("id") ON DELETE SET NULL,
  "image_hash" text,
  "said_text" text NOT NULL,
  "said_amount" text,
  "read_text" text,
  "case_id" uuid,
  "status" text DEFAULT 'open' NOT NULL,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "transaction_id" uuid REFERENCES "client_transactions"("id"),
  "reject_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payment_claims_status_check" CHECK ("status" IN ('open', 'matched', 'rejected')),
  CONSTRAINT "payment_claims_reject_check" CHECK (("status" = 'rejected') = ("reject_reason" IS NOT NULL)),
  CONSTRAINT "payment_claims_match_check" CHECK (("status" = 'matched') = ("transaction_id" IS NOT NULL)),
  CONSTRAINT "payment_claims_text_check" CHECK (
    char_length("said_text") <= 500 AND ("read_text" IS NULL OR char_length("read_text") <= 300)
    AND ("said_amount" IS NULL OR char_length("said_amount") <= 60)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_claims_tx_idx" ON "payment_claims" ("transaction_id") WHERE "transaction_id" IS NOT NULL;
--> statement-breakpoint
-- One picture is one claim however often it is sent; one line of the chat is one claim too.
CREATE UNIQUE INDEX "payment_claims_image_idx" ON "payment_claims" ("client_id", "image_hash") WHERE "image_hash" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_claims_line_idx" ON "payment_claims" ("manager_user_id", "peer_id", "tg_message_id");
--> statement-breakpoint
CREATE INDEX "payment_claims_status_idx" ON "payment_claims" ("status", "created_at");
