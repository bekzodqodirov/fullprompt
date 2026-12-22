-- The full AI seller, stage 1b «Suhbatni yuritish» (docs/ai-toliq/qurish/STAGE-1B-1C.md §3): the machine that runs a
-- conversation — a question it puts to a person lives as a CASE beside the reply (the reply draft no longer waits for
-- him), one turn may be several messages (a PART per outbox row), what it did is an ACT in a ledger, and what each
-- act may do alone is a RIGHT in one table. Stage 1c and every later stage build on these rows and re-make nothing.
--
-- NUMBERED «the next after the journal's tail» (0154 `tariff_lists`, `when` …133). Another session's open PR may hold
-- this same number: whichever merges SECOND renumbers its file, its tag and its `when` to the tail it finds (#605,
-- #1040 — a database migrated past a later `when` skips an earlier one in silence).
--
-- His answer 14 c (2026-11-21, «Savollarga javob: 14 c»): NO dry replay. So the plan's `agent_replays` table and the
-- `replay` run trigger are OMITTED here — not reserved, absent — and nothing filters `trigger <> 'replay'`.
--
-- Four new tables, and every CHECK a later stage hits re-made ONCE here (§3.2), each list carrying every value it
-- holds today; a value no code writes yet is RESERVED: the database admits it, and
-- `tests/unit/agent-engine-reserved.test.ts` keeps `src/` from writing it before its stage. Lists only WIDEN, so
-- rolling the code back over this schema keeps working; the one thing that does not roll back is a row the new code
-- wrote — a second PART of a turn, a `parked` row — which the old listener never selects (it reads the parts through
-- `to_jsonb(x)`, below). Rollback: `/agent off` FIRST, then the old image.
--
-- Three columns on `agent_outbox` are SQL-ONLY this release (`part_no`, `part_kind`, `block_ref`): drizzle does not
-- declare them, so a whole-row read by a listener ahead of — or behind — this migration names exactly the columns it
-- names today; the readers that need them read `to_jsonb(row)->>'part_no'` (NULL → part 1, prose). The probe
-- `agentEngineReady` (agent/config.ts) asks for `agent_cases` and `agent_outbox.part_no`; one migration behind, the
-- engine is off and today's one-part turn stands.
--
-- `agent_action_rights` ships EMPTY: a missing row reads «Faqat odam» (`odam`) — today's behaviour. A migration
-- never flips a choice he stored, and never makes one for him.
--
-- gsr_ai_reader (0080, allowlist default-deny) is granted NOTHING on the four tables (stated): they hold customers'
-- words, his answers to the machine and his rights over it. Users are deactivated, never deleted (the audit FK): no
-- `users` FK carries an ON DELETE. A pointer at a run or a draft is ON DELETE SET NULL — a case outlives the reply
-- that relayed it (§3.1), and a purge or a test that removes a draft must not be refused by a case's record of it.

-- (1) A question (or, from 3a, a complaint or a hand-over) the machine puts to a PERSON, apart from the reply draft:
-- the draft goes on with a holding line while the case waits for his answer (§4.2). `run_id` is NULLABLE and
-- `dedupe_key` is the OPENER's own key — a later stage opens a case from code with no run behind it (stage 2's second
-- «noto'g'ri», 3a's complaint). One OPEN case per key per chat. `topic` is a designation topic (0151's shape — the
-- registry `agent/designations.ts` `AGENT_TOPICS` knows it; 1b writes the supervisor pair's). `client_id` / `lead_id`
-- carry no FK on purpose (#285's shape, as 0151's `agent_signals`): the case is a record of what was asked.
CREATE TABLE "agent_cases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "client_id" uuid,
  "lead_id" uuid,
  "kind" text NOT NULL DEFAULT 'question',
  "topic" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open',
  "question" text NOT NULL,
  "anchor_tg_message_id" bigint NOT NULL,
  "burst_seen_at" timestamptz,
  "run_id" uuid REFERENCES "agent_runs"("id") ON DELETE SET NULL,
  "holding_draft_id" uuid REFERENCES "agent_drafts"("id") ON DELETE SET NULL,
  -- Why NO holding line was written when the case was asked (a code of `holding.ts HoldingRefusal`, or `failed`). What
  -- became of a line that WAS written is read off `holding_draft_id` every time the card is drawn, never stored: it can
  -- die after it was queued, and a card that remembered «will be sent» would go on saying so.
  "told_refusal" text,
  "asked_at" timestamptz NOT NULL DEFAULT now(),
  -- The once-only claim of the case's SECOND call, as `agent_drafts.owner_reminded_at` is a draft's: the deputy's copy
  -- on a seat whose cards climb (his 5 b), the half-hour reminder on any other account (his 14) — never both.
  "escalated_at" timestamptz,
  -- The once-only claim of the case's card (§4.2): the asking run takes it beside its reply, the minute sweep when the
  -- run did not (a run that died between the case and its card) — one card per case, never two.
  "carded_at" timestamptz,
  "answered_at" timestamptz,
  "answered_by" uuid REFERENCES "users"("id"),
  "answer" text,
  "answer_message_id" bigint,
  "relayed_draft_id" uuid REFERENCES "agent_drafts"("id") ON DELETE SET NULL,
  "closed_at" timestamptz,
  "dedupe_key" text NOT NULL,
  CONSTRAINT "agent_cases_kind_check" CHECK ("kind" IN ('question', 'act', 'complaint', 'handover')),
  CONSTRAINT "agent_cases_topic_check" CHECK ("topic" ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT "agent_cases_status_check"
    CHECK ("status" IN ('open', 'answered', 'relayed', 'closed', 'expired', 'cancelled')),
  CONSTRAINT "agent_cases_question_check" CHECK (length(btrim("question")) > 0 AND length("question") <= 500),
  CONSTRAINT "agent_cases_answer_check"
    CHECK ("answer" IS NULL OR (length(btrim("answer")) > 0 AND length("answer") <= 4096)),
  CONSTRAINT "agent_cases_dedupe_check" CHECK (length("dedupe_key") BETWEEN 1 AND 200),
  -- An answer is a person's, with its moment — never one without the other; a case that says it was answered (or
  -- relayed) carries both.
  CONSTRAINT "agent_cases_answered_check" CHECK (("answered_at" IS NULL) = ("answered_by" IS NULL)),
  CONSTRAINT "agent_cases_answered_status_check"
    CHECK ("status" NOT IN ('answered', 'relayed') OR "answered_at" IS NOT NULL),
  -- A live case (open, or answered and not yet relayed) is never stamped closed.
  CONSTRAINT "agent_cases_closed_check" CHECK ("closed_at" IS NULL OR "status" NOT IN ('open', 'answered'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_cases_open_unique"
  ON "agent_cases" ("manager_user_id", "peer_id", "dedupe_key") WHERE "status" = 'open';
--> statement-breakpoint
CREATE INDEX "agent_cases_chat_idx" ON "agent_cases" ("manager_user_id", "peer_id");
--> statement-breakpoint
-- The escalation sweep reads the open cases oldest first (§4.3).
CREATE INDEX "agent_cases_status_idx" ON "agent_cases" ("status", "asked_at");
--> statement-breakpoint
-- (2) The conversation's own record (§4.2, «SUHBAT YOZUVI» — the seed of the customer's passport): what the customer
-- is after, what was CLAIMED in the chat, and the next step. A side table keyed by the chat: `agent_conversations`
-- gains no column (the standing rule of 0138 / 0145 / 0148 / 0149). Promises and the sale stage are DERIVED from the
-- claims, never stored. `rev` moves on every write (a compare-and-set for two runs of one chat). Purged with the chat.
CREATE TABLE "agent_conversation_record" (
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "goal" text,
  "claims" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "next_step" text,
  "next_step_at" timestamptz,
  "rev" integer NOT NULL DEFAULT 0,
  "updated_run_id" uuid REFERENCES "agent_runs"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("manager_user_id", "peer_id"),
  CONSTRAINT "agent_conversation_record_goal_check" CHECK ("goal" IS NULL OR length("goal") <= 300),
  CONSTRAINT "agent_conversation_record_next_check" CHECK ("next_step" IS NULL OR length("next_step") <= 300),
  CONSTRAINT "agent_conversation_record_claims_check" CHECK (jsonb_typeof("claims") = 'array'),
  CONSTRAINT "agent_conversation_record_rev_check" CHECK ("rev" >= 0)
);
--> statement-breakpoint
-- (3) The act ledger (§4.0 `agent/acts.ts`): every thing the machine DOES — asks a person, opens a code — with the
-- position it was done under and how it ended. `act` carries NO CHECK on purpose: the closed list is `ACTS` in code,
-- so a later stage's act needs no migration (a unit test holds every stored name to a registry key). `idem_key` is
-- what makes a double tap one act.
CREATE TABLE "agent_acts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "act" text NOT NULL,
  "position" text NOT NULL,
  "status" text NOT NULL DEFAULT 'asked',
  "idem_key" text NOT NULL UNIQUE,
  "input" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "result" jsonb,
  "run_id" uuid REFERENCES "agent_runs"("id") ON DELETE SET NULL,
  "case_id" uuid REFERENCES "agent_cases"("id") ON DELETE SET NULL,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamptz,
  "done_at" timestamptz,
  "error" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_acts_position_check" CHECK ("position" IN ('ozi', 'nazoratda', 'sorab', 'odam')),
  CONSTRAINT "agent_acts_status_check"
    CHECK ("status" IN ('asked', 'approved', 'done', 'refused', 'cancelled', 'failed')),
  CONSTRAINT "agent_acts_input_check" CHECK (jsonb_typeof("input") = 'object'),
  CONSTRAINT "agent_acts_result_check" CHECK ("result" IS NULL OR jsonb_typeof("result") = 'object'),
  CONSTRAINT "agent_acts_decided_check" CHECK (("decided_at" IS NULL) = ("decided_by" IS NULL)),
  CONSTRAINT "agent_acts_done_check" CHECK ("status" <> 'done' OR "done_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX "agent_acts_chat_idx" ON "agent_acts" ("manager_user_id", "peer_id");
--> statement-breakpoint
CREATE INDEX "agent_acts_status_idx" ON "agent_acts" ("status", "created_at");
--> statement-breakpoint
-- (4) THE rights table of every stage (§3.1): what one act — or, from 3b, one right that is no act — may do alone, in
-- four positions (O'zi · Nazoratda · So'rab · Faqat odam). A row's key is the act's key as registered in `ACTS`, or the
-- key 3b's `RIGHTS` names; a stored key is never renamed. Ships EMPTY (a missing row = `odam`). `limits` holds only a
-- limit that has no other home. Written by ONE writer (`setActionRight`, door `mayGovernAgent`), audited.
CREATE TABLE "agent_action_rights" (
  "action" text PRIMARY KEY,
  "position" text NOT NULL,
  "limits" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_by" uuid NOT NULL REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_action_rights_action_check" CHECK ("action" ~ '^[a-z][a-z0-9_]{1,59}$'),
  CONSTRAINT "agent_action_rights_position_check" CHECK ("position" IN ('ozi', 'nazoratda', 'sorab', 'odam')),
  CONSTRAINT "agent_action_rights_limits_check" CHECK (jsonb_typeof("limits") = 'object')
);
--> statement-breakpoint
-- (5) The run's trigger (0138:103). + `case_answer` (1b: the run that relays his answer to a case). Reserved, with a
-- planned writer: `channel` (stage 7), `followup`, `campaign` (8); reserved with NO planned writer, kept on the
-- reserved list for good unless a plan claims one: `reading` (stage 2 bills a reading on its own table), `act_result`,
-- `staff_event`, `timer`. No `replay` (his 14 c).
ALTER TABLE "agent_runs" DROP CONSTRAINT "agent_runs_trigger_check";
--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_trigger_check" CHECK ("trigger" IN (
  'inbound', 'owner_edit', 'calc_answer', 'hand_back', 'style',
  'case_answer',
  'channel', 'followup', 'campaign', 'reading', 'act_result', 'staff_event', 'timer'
));
--> statement-breakpoint
-- (6) The draft's kind (0138:159): + reserved `followup`, `greeting` (stage 8) and `reminder` (no writer planned). A
-- draft of those kinds answers no customer line, so the anchor may be absent for them alone; the drizzle declaration
-- stays `.notNull()` until stage 8 (no reader changes now).
ALTER TABLE "agent_drafts" DROP CONSTRAINT "agent_drafts_kind_check";
--> statement-breakpoint
ALTER TABLE "agent_drafts" ADD CONSTRAINT "agent_drafts_kind_check" CHECK ("kind" IN (
  'reply', 'price', 'hand_back',
  'followup', 'reminder', 'greeting'
));
--> statement-breakpoint
ALTER TABLE "agent_drafts" ALTER COLUMN "anchor_tg_message_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "agent_drafts" ADD CONSTRAINT "agent_drafts_anchor_check"
  CHECK ("anchor_tg_message_id" IS NOT NULL OR "kind" IN ('followup', 'reminder', 'greeting'));
--> statement-breakpoint
-- (7) A turn of several messages (§4.1 P1): one outbox row per PART, keyed (draft, part). The old one-row-per-draft
-- UNIQUE goes (its name read off gsr_ci: `agent_outbox_draft_id_key` — no IF EXISTS: a database where it is named
-- otherwise must fail HERE, loudly, never keep a single-column unique that refuses every second part at send time).
-- The composite's leading column keeps every lookup by draft on an index.
ALTER TABLE "agent_outbox" ADD COLUMN "part_no" smallint NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD COLUMN "part_kind" text NOT NULL DEFAULT 'prose';
--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD COLUMN "block_ref" jsonb;
--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_part_no_check" CHECK ("part_no" BETWEEN 1 AND 9);
--> statement-breakpoint
-- `prose` (the model's words), `block` (a tayyor matn), `holding` (the holding line) — 1b; reserved `file` (stage 4)
-- and `first` (stage 8, a first message to a new contact).
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_part_kind_check"
  CHECK ("part_kind" IN ('prose', 'block', 'holding', 'file', 'first'));
--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_block_ref_check"
  CHECK ("block_ref" IS NULL OR jsonb_typeof("block_ref") = 'object');
--> statement-breakpoint
ALTER TABLE "agent_outbox" DROP CONSTRAINT "agent_outbox_draft_id_key";
--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_draft_part_key" UNIQUE ("draft_id", "part_no");
--> statement-breakpoint
-- + `parked`: a later part waiting for the one before it to be sent. A listener that predates this never selects it.
ALTER TABLE "agent_outbox" DROP CONSTRAINT "agent_outbox_status_check";
--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_status_check" CHECK ("status" IN (
  'agent', 'sending', 'sent', 'failed', 'cancelled', 'unknown', 'expired',
  'parked'
));
--> statement-breakpoint
-- Every part answers a customer line, except the reserved first message to a new contact (stage 8).
ALTER TABLE "agent_outbox" ALTER COLUMN "answers_tg_message_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_answers_check"
  CHECK ("answers_tg_message_id" IS NOT NULL OR "part_kind" = 'first');
--> statement-breakpoint
-- A reserved `file` part (stage 4) may carry no words; every other part carries some, as before.
ALTER TABLE "agent_outbox" DROP CONSTRAINT "agent_outbox_body_check";
--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_body_check"
  CHECK ((length(btrim("body")) > 0 OR "part_kind" = 'file') AND length("body") <= 4000);
--> statement-breakpoint
-- (8) The bot's one-text waits: + `agent_case` («✍️ Javob yozish» under a case card, §4.2). Waits are DURABLE in
-- production and a refused INSERT is swallowed with one warning, so a kind missing here would pass every test and lose
-- the wait at the next deploy. Re-made the way 0148 re-made it — every existing kind kept.
ALTER TABLE "telegram_chat_waits" DROP CONSTRAINT "telegram_chat_waits_kind_check";
--> statement-breakpoint
ALTER TABLE "telegram_chat_waits" ADD CONSTRAINT "telegram_chat_waits_kind_check" CHECK ("kind" IN (
  'task', 'staff_entry', 'ad_visit', 'cabinet_link', 'agent_edit', 'agent_price', 'agent_code', 'burst',
  'receipt_files', 'agent_answer', 'agent_lesson', 'agent_case'
));
--> statement-breakpoint
-- (9) A task's origin (0124:18, a PLATFORM table): + reserved `agent` (3a's call-back and hand-over tasks). The code's
-- `TASK_ORIGINS` (platform/tasks/service.ts) is NOT widened — nothing can write it until 3a. `tasks_bound_check` is
-- untouched.
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_origin_check";
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_origin_check"
  CHECK ("origin" IS NULL OR "origin" IN ('hand', 'calc', 'calc_return', 'promise', 'automation', 'agent'));
--> statement-breakpoint
-- (10) The parked parts (the minute sweep's net asks for them twice a minute, in a table only a chat's purge deletes
-- from) and the draft a lone holding line was born for (asked under that draft's lock): both few, both partial.
CREATE INDEX "agent_outbox_parked_idx" ON "agent_outbox" ("draft_id") WHERE "status" = 'parked';
--> statement-breakpoint
CREATE INDEX "agent_drafts_holding_for_idx" ON "agent_drafts" (("policy" ->> 'holdingFor')) WHERE "policy" ? 'holdingFor';
--> statement-breakpoint
-- (11) «This question's copies», «this draft's copies»: every press, climb and settle redraws an agent card wherever it
-- hangs, and found its rows by reading the whole table — the queue is the company's oldest and longest. Partial, one
-- entry per copy; the reads name the type, so the planner may use them.
CREATE INDEX "notifications_agent_case_idx" ON "notifications" (("payload" ->> 'caseId')) WHERE "type" = 'AgentCase';
--> statement-breakpoint
CREATE INDEX "notifications_agent_draft_idx" ON "notifications" (("payload" ->> 'draftId')) WHERE "type" = 'AgentDraft';
