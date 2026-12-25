-- The full AI seller, stage 9 P4 «Versiya» (docs/ai-toliq/qurish/STAGE-7-9.md §C3, §C4.4): what the AI knew when it
-- wrote.
--
-- One row per distinct set of what shapes a reply — the prompt's rules, his corrections, the general knowledge, the
-- rights' positions, the models' names — written by the first run that meets it. `parts` holds a digest of each, so
-- the page can say WHICH of them moved; the texts themselves are never here. A set that comes back is the same row.
--
-- The draft keeps the id inside its existing `policy` (`version`): no column on a hot table, no foreign key — a row
-- here is never deleted, and an id that names none reads as «no version».
--
-- Additive; nothing else is touched. One migration behind, no draft is stamped and the page offers no version
-- (`agentVersionsReady`, agent/config.ts).
CREATE TABLE "agent_versions" (
  "id" serial PRIMARY KEY,
  "digest" text NOT NULL,
  "parts" jsonb NOT NULL,
  "first_seen_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_versions_digest_unique" UNIQUE ("digest")
);
