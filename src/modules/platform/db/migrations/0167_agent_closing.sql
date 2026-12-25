-- The full AI seller, stage 5 «Savdoni o'zi yopadi» (docs/ai-toliq/qurish/STAGE-4-6.md PART 5, §5.2): every customer
-- code the AI's number opened — by a colleague's tap (stage 1c) or, once his «Nazoratda» is opened, by the machine on
-- the customer's own «ha». The row is what «✖ Bekor qilish» cancels, what the day's limit counts and what the
-- «yuksiz kod» question asks about.
--
-- ONE new table and NO column on any existing one, no CHECK re-made. The probe is `agentClosingReady`
-- (agent/config.ts); one migration behind, codes are opened by a tap exactly as in 1c with no «✖» under them and
-- nothing is asked about a quiet code. Rollback: the old image reads none of this.
--
-- NOT keyed by a chat and NOT purged with one: the client it names is a row of the client book and outlives the
-- conversation. `gsr_ai_reader` (0080) is granted nothing on it.
CREATE TABLE "agent_code_opens" (
  "id" uuid PRIMARY KEY NOT NULL,
  "act_id" uuid REFERENCES "agent_acts"("id") ON DELETE SET NULL,
  "client_id" uuid NOT NULL REFERENCES "clients"("id"),
  -- As it was opened: the card is quoted for months and a code may be corrected on the client's own card.
  "client_code" text NOT NULL,
  "lead_id" uuid,
  "deal_id" uuid,
  "opened_at" timestamptz NOT NULL DEFAULT now(),
  "opened_by" text NOT NULL,
  -- How the customer was known to be who they are: the phone their Telegram shows, a contact they shared, a linked
  -- cabinet — or nothing but a person's word.
  "proof" text NOT NULL,
  -- The customer's own «ha», for the card that quotes it. A tap has none.
  "yes_tg_message_id" bigint,
  "shown_at" timestamptz,
  "reviewed_at" timestamptz,
  "reviewed_by" uuid REFERENCES "users"("id"),
  -- Written LAST by the cancel: a row without it is a cancel that did not finish, and the same press finishes it.
  "cancelled_at" timestamptz,
  "cancelled_by" uuid REFERENCES "users"("id"),
  "cancel_reason" text,
  "cancel_told" boolean,
  "idle_asked_at" timestamptz,
  "idle_kept_at" timestamptz,
  "expected_arrival_id" uuid,
  CONSTRAINT "agent_code_opens_opened_by_check" CHECK ("opened_by" IN ('machine', 'tap')),
  CONSTRAINT "agent_code_opens_proof_check" CHECK ("proof" IN ('phone', 'contact', 'cabinet', 'none')),
  CONSTRAINT "agent_code_opens_cancelled_check" CHECK (("cancelled_at" IS NULL) = ("cancelled_by" IS NULL)),
  CONSTRAINT "agent_code_opens_reason_check" CHECK ("cancelled_at" IS NULL OR "cancel_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_code_opens_client" ON "agent_code_opens" ("client_id");
--> statement-breakpoint
-- The day's count and the quiet codes both walk by the day the code was opened.
CREATE INDEX "agent_code_opens_opened" ON "agent_code_opens" ("opened_at");
