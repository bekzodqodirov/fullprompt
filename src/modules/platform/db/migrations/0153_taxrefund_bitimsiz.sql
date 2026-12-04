-- «Tax refund» belgisi + «Bitimsiz / hisobsiz yuk» (the owner, 2026-12-03, after «deploy qildim 153 chiqdi»:
-- «kelgan yuk tax refund boladgan bolsa check qoyib ketish xtoydan chiqish oldi eslatada planda belgi bilan korinadi
-- agentga ham korinib turadi … sotuvchilarning skladga kelgan qaysi yuklariga bitim biriktirmagan va bitim hsob
-- kitob orqali hsoblanganini ogohlantirib turadgan … usha yerdan hisobga jonatish imkoni»; answers «1 b / 2 b / 5 b /
-- 6 b / Qolganlari sen aytgandek»). Spec: docs/TAX-REFUND-BITIMSIZ.md, §J binding.
--
-- Four SIDE tables, never a column on `receipts` (#1381: ~45 whole-row reads of that table would answer 42703 one
-- migration behind). Every reader asks its own probe first (`wms/receipts/taxrefund-ready.ts`); a half-applied deploy
-- draws no chip, no list and no button, and the seal works exactly as before (§J1).
--
-- ADDITIVE, nothing backfilled: absence = «not tax refund» / «never announced» / «never sent» / «never told».
-- `gsr_ai_reader` is granted NOTHING here (its allowlist is default-deny, 0080): none of these is a question the
-- assistant answers.

-- A row = this PRIXOD is tax refund (his 1b — the whole prixod, never a lot). Unticking DELETES the row; the History
-- keeps who and when. One writer: `wms/receipts/tax-refund.ts`.
CREATE TABLE "receipt_tax_refund" (
  "receipt_id" uuid PRIMARY KEY REFERENCES "receipts"("id") ON DELETE CASCADE,
  "set_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "set_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- What a truck has already ANNOUNCED about a tax-refund prixod on it (§J6): 'loading' = the 10-minute sweep's
-- heads-up while the truck forms/loads (or is on the road with its papers unsent), 'departed' = the one message at
-- «Jo‘natish», whoever pressed. Claimed BEFORE the message leaves (#599). Nothing prunes it: deleting a row re-arms it.
CREATE TABLE "tax_refund_alerts" (
  "batch_id" uuid NOT NULL REFERENCES "batches"("id") ON DELETE CASCADE,
  "receipt_id" uuid NOT NULL REFERENCES "receipts"("id") ON DELETE CASCADE,
  "stage" text NOT NULL,
  "sent_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "tax_refund_alerts_pk" PRIMARY KEY ("batch_id", "receipt_id", "stage"),
  CONSTRAINT "tax_refund_alerts_stage_check" CHECK ("stage" IN ('loading', 'departed'))
);
--> statement-breakpoint
-- The prixod a calculation request was SENT FROM («🧮 Hisoblatishga yuborish», §J9) — written in the request's own
-- transaction (`openCalcRequest`'s `sentFromReceiptId`). Its one machine reader is the seal (`stampSentFromTx`): a
-- person said which cargo this price is about, so the link back needs no date window (§J10).
CREATE TABLE "calc_request_receipts" (
  "request_id" uuid NOT NULL REFERENCES "calc_requests"("id") ON DELETE CASCADE,
  "receipt_id" uuid NOT NULL REFERENCES "receipts"("id") ON DELETE CASCADE,
  "sent_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "sent_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "calc_request_receipts_pk" PRIMARY KEY ("request_id", "receipt_id")
);
--> statement-breakpoint
CREATE INDEX "calc_request_receipts_receipt_idx" ON "calc_request_receipts" ("receipt_id");
--> statement-breakpoint
-- The morning «Bitimsiz / hisobsiz yuk» message (his 12a): one per seller per Tashkent day, claimed before it leaves.
CREATE TABLE "cargo_calc_alerts" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "sent_at" timestamptz NOT NULL,
  "count" integer NOT NULL,
  CONSTRAINT "cargo_calc_alerts_pk" PRIMARY KEY ("user_id", "day"),
  CONSTRAINT "cargo_calc_alerts_count_check" CHECK ("count" >= 0)
);
