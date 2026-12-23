-- 0161 — the AI's Telegram numbers (docs/ai-toliq/qurish/STAGE-7-9.md §A3, §A4.3, §A4.4): what a person knows about
-- a number that the system cannot read from Telegram (its limitation ends on such a day, it is frozen, it is gone),
-- and which connected number is kept in RESERVE. Additive: one new table and nothing else, no row inserted — a
-- missing row reads as «the main number, its ramp counted from agent_config.started_at», which is today's behaviour.
--
-- `state` is a person's word and never the whole answer: the pause and the session stay facts of `tg_account_guard`
-- and `tg_accounts`, and `agent/account-state.ts` says when a stored word still describes them.
CREATE TABLE "agent_accounts" (
  "manager_user_id" uuid PRIMARY KEY REFERENCES "users" ("id") ON DELETE CASCADE,
  "role" text NOT NULL DEFAULT 'main',
  -- When THIS number began to speak for the AI; NULL = the number that was there before the table (the config's date).
  "ramp_started_at" timestamptz,
  -- The most replies a day in the first days of a number put to work from reserve.
  "ramp_per_day" smallint NOT NULL DEFAULT 20,
  "state" text,
  "state_set_by" uuid REFERENCES "users" ("id") ON DELETE SET NULL,
  "state_set_at" timestamptz,
  -- After a limitation: no FIRST messages from this number until this day. Written only — nothing writes first yet.
  "write_first_off_until" date,
  -- The person's «the phone is on, the SIM is paid» — Telegram never says so.
  "phone_checked_at" timestamptz,
  "retired_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_accounts_role_check" CHECK ("role" IN ('main', 'reserve', 'retired')),
  CONSTRAINT "agent_accounts_ramp_check" CHECK ("ramp_per_day" BETWEEN 1 AND 80),
  CONSTRAINT "agent_accounts_state_check" CHECK ("state" IS NULL OR "state" IN ('limited', 'frozen', 'banned')),
  CONSTRAINT "agent_accounts_state_dated_check" CHECK ("state" IS NULL OR "state_set_at" IS NOT NULL)
);
--> statement-breakpoint
-- One reserve in the company.
CREATE UNIQUE INDEX "agent_accounts_one_reserve" ON "agent_accounts" ("role") WHERE "role" = 'reserve';
