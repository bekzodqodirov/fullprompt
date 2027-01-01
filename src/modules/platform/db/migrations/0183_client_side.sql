-- The client's side of a prixod (docs/PRIXOD-TARTIBI.md, part 4).
--
-- What the client SAID about who clears customs. Never the prixod's own fact: `receipt_questions` /
-- `receipt_client_invoice` stay the staff's, and a row here is settled the moment a colleague answers.
-- No backfill: nobody has been asked.
CREATE TABLE "receipt_client_says" (
  "receipt_id" uuid PRIMARY KEY REFERENCES "receipts"("id") ON DELETE CASCADE,
  "client_id" uuid NOT NULL REFERENCES "clients"("id") ON DELETE CASCADE,
  "customs" text NOT NULL,
  "chat_id" bigint NOT NULL,
  "said_at" timestamptz NOT NULL DEFAULT now(),
  "settled_at" timestamptz,
  CONSTRAINT "receipt_client_says_customs_check" CHECK ("customs" IN ('ours', 'client'))
);
--> statement-breakpoint
-- «📄 Invoysni yuborish»: the next files of this chat are that prixod's invoice.
ALTER TABLE "telegram_chat_waits" DROP CONSTRAINT "telegram_chat_waits_kind_check";
--> statement-breakpoint
ALTER TABLE "telegram_chat_waits" ADD CONSTRAINT "telegram_chat_waits_kind_check" CHECK ("kind" IN (
  'task', 'staff_entry', 'ad_visit', 'cabinet_link', 'agent_edit', 'agent_price', 'agent_code', 'burst',
  'receipt_files', 'agent_answer', 'agent_lesson', 'agent_case', 'receipt_goods', 'client_invoice'
));
