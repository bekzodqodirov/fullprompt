-- The questions of a prixod, asked in Telegram (docs/PRIXOD-TARTIBI.md, part 3 — the owner, 2026-12-31: «sotuvchi prixodni
-- qanday toldiradi telegram botdanmi»). ADDITIVE.
--
-- (1) The one-text wait of «✍️ Ichida nima bor»: waits are DURABLE in production and a refused INSERT is swallowed with
-- one warning, so a kind missing here would lose the wait at the next deploy. Every existing kind kept.
ALTER TABLE "telegram_chat_waits" DROP CONSTRAINT "telegram_chat_waits_kind_check";
--> statement-breakpoint
ALTER TABLE "telegram_chat_waits" ADD CONSTRAINT "telegram_chat_waits_kind_check" CHECK ("kind" IN (
  'task', 'staff_entry', 'ad_visit', 'cabinet_link', 'agent_edit', 'agent_price', 'agent_code', 'burst',
  'receipt_files', 'agent_answer', 'agent_lesson', 'agent_case', 'receipt_goods'
));
--> statement-breakpoint
-- (2) One morning list per person per Tashkent day.
CREATE TABLE "receipt_ask_daily" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "sent_at" timestamptz NOT NULL DEFAULT now(),
  "count" integer NOT NULL,
  PRIMARY KEY ("user_id", "day")
);
