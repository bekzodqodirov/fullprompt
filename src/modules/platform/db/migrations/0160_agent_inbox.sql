-- The full AI seller, stage 3a «Hamkasblardan so'raydi» (docs/ai-toliq/qurish/STAGE-3A.md §3): a question the machine
-- cannot answer goes to the colleague who can — the logist, the accountant, the warehouse, the VED on duty — and the
-- answer comes back to the customer. The CASE itself is stage 1b's `agent_cases` (0159), whose kind CHECK already
-- admits `complaint` and `handover`, and `tasks_origin_check` already admits `agent`: nothing is re-made here.
--
-- NUMBERED «the next after the journal's tail». Another session's open PR may hold this same number: whichever merges
-- SECOND renumbers its file, its tag and its `when` to the tail it finds (#605, #1040 — a database migrated past a
-- later `when` skips an earlier one in silence).
--
-- Three new tables and NO column on any existing one, so nothing here needs a SQL-only column. The probe is
-- `agentInboxReady` (agent/config.ts); one migration behind, every question goes to the «rahbar va o'rinbosar» pair as
-- in 1b, a take-over writes no ledger row and `hand_over` is not offered. Rollback: `agent_routing` back to `pair`
-- FIRST (cases of the new kinds stop being born), then the old image.
--
-- `gsr_ai_reader` (0080) is granted nothing on these: they name who was asked about which customer.

-- (1) Who was asked. One row per (case, person shown the card): the delivery ledger (when the card may go, when it
-- went), the per-person cap of open questions, the colleague's own list, and the morning line's «who waits on whom».
-- Written ONLY by `agent/routes.ts`.
CREATE TABLE "agent_case_routes" (
  "id" uuid PRIMARY KEY NOT NULL,
  "case_id" uuid NOT NULL REFERENCES "agent_cases"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  -- `first` = the topic's own people; `seller` = the customer's own seller (his 8 b); `climb` = the pair, after the
  -- working minutes ran out unanswered.
  "step" text NOT NULL,
  -- A colleague's card waits for working time (his 4 a); the pair's never does.
  "notify_after" timestamptz NOT NULL,
  -- The once-only claim of this person's card.
  "notified_at" timestamptz,
  "notification_id" uuid,
  -- Exactly one of the three ends a route: this person answered; he said «not mine»; the case ended without him.
  "answered_at" timestamptz,
  "released_at" timestamptz,
  "closed_at" timestamptz,
  -- A hand-over's task (P3) — the way from the case to it: a task of origin `agent` carries no `bound_id`.
  "task_id" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_case_routes_step_check" CHECK ("step" IN ('first', 'climb', 'seller')),
  -- An answer or a refusal ends the route in the same statement: the cap counts `closed_at IS NULL` and nothing else.
  CONSTRAINT "agent_case_routes_end_check"
    CHECK (("answered_at" IS NULL AND "released_at" IS NULL) OR "closed_at" IS NOT NULL),
  CONSTRAINT "agent_case_routes_one_end_check" CHECK ("answered_at" IS NULL OR "released_at" IS NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_case_routes_person_unique" ON "agent_case_routes" ("case_id", "user_id");
--> statement-breakpoint
CREATE INDEX "agent_case_routes_open_idx" ON "agent_case_routes" ("user_id") WHERE "closed_at" IS NULL;
--> statement-breakpoint
-- The minute sweep's read: the cards due and not yet sent.
CREATE INDEX "agent_case_routes_due_idx" ON "agent_case_routes" ("notify_after")
  WHERE "notified_at" IS NULL AND "closed_at" IS NULL;
--> statement-breakpoint
-- (2) Who took a chat from the machine and who gave it back — a take-over is only `agent_conversations.human_until`
-- until now, which says «quiet» and never «whose». Keyed by the chat: purged with it (`agent/purge.ts`).
CREATE TABLE "agent_takeovers" (
  "id" uuid PRIMARY KEY NOT NULL,
  "manager_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "peer_id" bigint NOT NULL,
  "case_id" uuid REFERENCES "agent_cases"("id") ON DELETE SET NULL,
  "taken_by" uuid NOT NULL REFERENCES "users"("id"),
  "taken_at" timestamptz NOT NULL,
  "until" timestamptz NOT NULL,
  -- «Davom ettiraymi?» — the once-only claim of the question asked when the hours ran out (his answer is `returned_*`
  -- or a longer `until`).
  "asked_at" timestamptz,
  "returned_by" uuid REFERENCES "users"("id"),
  "returned_at" timestamptz,
  "return_note" text,
  CONSTRAINT "agent_takeovers_returned_check" CHECK (("returned_at" IS NULL) = ("returned_by" IS NULL)),
  CONSTRAINT "agent_takeovers_note_check" CHECK ("return_note" IS NULL OR length("return_note") <= 300)
);
--> statement-breakpoint
CREATE INDEX "agent_takeovers_chat_idx" ON "agent_takeovers" ("manager_user_id", "peer_id", "taken_at" DESC);
--> statement-breakpoint
CREATE INDEX "agent_takeovers_open_idx" ON "agent_takeovers" ("until") WHERE "returned_at" IS NULL;
--> statement-breakpoint
-- (3) «✅ Tekshirdim» on a signal: it leaves the inbox for everybody.
CREATE TABLE "agent_signal_acks" (
  "signal_id" uuid PRIMARY KEY NOT NULL REFERENCES "agent_signals"("id") ON DELETE CASCADE,
  "acked_by" uuid NOT NULL REFERENCES "users"("id"),
  "acked_at" timestamptz NOT NULL DEFAULT now()
);
