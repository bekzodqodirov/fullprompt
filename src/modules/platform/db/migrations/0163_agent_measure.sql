-- The full AI seller, stage 9 «O'lchash» (docs/ai-toliq/qurish/STAGE-7-9.md Part C, P2): the Monday report.
--
-- One row per Tashkent week, keyed by its Monday: `facts` is the week AS IT WAS REPORTED. A figure of a closed week
-- goes on moving (a prixod typed late, a price written the week after), so the report beside it — «o'tgan hafta»
-- in brackets — is read from this row and never computed again: the number he was told is the number he is shown.
--
-- `sent_at` is the claim: the job is asked more than once a Monday (a deploy at 09:10 must not cost the week its
-- report), and the first ask that takes the row sends it.
--
-- Additive; nothing else is touched. One migration behind, the page reads live and the Monday job does nothing
-- (`agentMeasureReady`, agent/config.ts). gsr_ai_reader is granted NOTHING on it (stated): the facts hold what the
-- AI cost the company, and the assistant's readers are wider than that sight.
CREATE TABLE "agent_weekly_reports" (
  "week" date PRIMARY KEY,
  "facts" jsonb NOT NULL,
  "sent_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_weekly_reports_monday" CHECK (extract(isodow FROM "week") = 1)
);
