-- The AI sotuvchi answers price requests by e-mail (the owner, 2026-12-30: «ai agentni emailga ulashimiz kerak …
-- zaproslarga usha yerda javob bersin»). Four new tables and one widened CHECK; nothing that exists gains a column.

-- How far the mailbox has been read. One row: the box the server's .env names.
CREATE TABLE mail_box (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  address text NOT NULL,
  uid_validity bigint NOT NULL,
  last_uid bigint NOT NULL,
  checked_at timestamptz,
  ok_at timestamptz,
  error text
);
--> statement-breakpoint
CREATE TABLE mail_threads (
  id uuid PRIMARY KEY,
  -- The conversation's number for the AI's own tables, whose chats are numbers (agent-mail/context.ts).
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  from_address text NOT NULL,
  from_name text,
  subject text NOT NULL DEFAULT '',
  -- Why the AI leaves it alone: a newsletter, a robot, our own address. NULL = a person's letter.
  skipped text,
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  closed_at timestamptz,
  closed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  -- A person looked at the attached files and said their figures are right.
  files_confirmed_at timestamptz,
  files_confirmed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  last_in_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX mail_threads_last_idx ON mail_threads (last_in_at DESC);
--> statement-breakpoint
CREATE TABLE mail_messages (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  thread_id uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  message_id text NOT NULL UNIQUE,
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  -- Files that came with it and were not kept: [{"name","why"}].
  refused_files jsonb NOT NULL DEFAULT '[]',
  sent_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX mail_messages_thread_idx ON mail_messages (thread_id, seq);
--> statement-breakpoint
CREATE TABLE mail_drafts (
  id uuid PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  -- The customer's letter it answers.
  anchor_id uuid NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'writing'
    CHECK (status IN ('writing', 'pending', 'sending', 'sent', 'unknown', 'failed', 'no_reply', 'rejected', 'superseded')),
  body text NOT NULL DEFAULT '',
  gloss_uz text NOT NULL DEFAULT '',
  -- A person typed the words.
  own_text boolean NOT NULL DEFAULT false,
  -- What a person told the AI to write.
  instruction text,
  question text,
  -- {blocks, warnings, memory, notes, actions, tools, usage}
  run jsonb NOT NULL DEFAULT '{}',
  error text,
  calc_request_id uuid REFERENCES calc_requests(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  sent_at timestamptz,
  CONSTRAINT mail_drafts_sent_check CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);
--> statement-breakpoint
-- One answer at a time: two runs, or two presses, meet here.
CREATE UNIQUE INDEX mail_drafts_live_unique ON mail_drafts (thread_id) WHERE status IN ('writing', 'pending', 'sending');
--> statement-breakpoint
CREATE INDEX mail_drafts_thread_idx ON mail_drafts (thread_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX mail_drafts_created_idx ON mail_drafts (created_at DESC);
--> statement-breakpoint
ALTER TABLE lead_intakes DROP CONSTRAINT lead_intakes_channel_check;
--> statement-breakpoint
ALTER TABLE lead_intakes ADD CONSTRAINT lead_intakes_channel_check
  CHECK (channel IN ('form', 'meta', 'telegram', 'webhook', 'site', 'email'));
