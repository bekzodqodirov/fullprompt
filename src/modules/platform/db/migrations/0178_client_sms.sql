-- SMS to a client with their code and the bot's link (the owner, 2026-12-30: «klient code ochgan paytda sms habar
-- borsin … botga silka va klient kod bilan», answers «2 ha yuborsin / 4 kartadagi tugma bn», one text in both languages: «ozbekcha rushcha bitta
-- shablonda bosachi»).
--
-- One row per SMS, written BEFORE the service is asked. `send_key` is what the service knows the message by: asked again
-- under it after a lost answer, it can neither send nor charge twice. That holds only while the phone and the words
-- stay the same, hence `body`. A clear refusal sent nothing and opens both, under a new key. `unknown` = never answered.
CREATE TABLE "client_sms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "client_id" uuid REFERENCES "clients"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "phone" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "error" text,
  "body" text,
  "send_key" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider_ref" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "not_before" timestamptz NOT NULL DEFAULT now(),
  "queued_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "claimed_at" timestamptz,
  "sent_at" timestamptz,
  "checked_at" timestamptz,
  CONSTRAINT "client_sms_kind_check" CHECK ("kind" IN ('auto', 'hand', 'test')),
  CONSTRAINT "client_sms_client_check" CHECK (("kind" = 'test') = ("client_id" IS NULL)),
  CONSTRAINT "client_sms_status_check" CHECK ("status" IN ('pending', 'sending', 'sent', 'delivered', 'failed', 'unknown')),
  CONSTRAINT "client_sms_sent_check" CHECK ("status" NOT IN ('sent', 'delivered') OR "sent_at" IS NOT NULL)
);
--> statement-breakpoint
-- A new code is told about by itself once, whichever door opened it.
CREATE UNIQUE INDEX "client_sms_auto_unique" ON "client_sms" ("client_id") WHERE "kind" = 'auto';
--> statement-breakpoint
CREATE INDEX "client_sms_client_idx" ON "client_sms" ("client_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "client_sms_created_idx" ON "client_sms" ("created_at" DESC);
--> statement-breakpoint
CREATE INDEX "client_sms_waiting_idx" ON "client_sms" ("not_before") WHERE "status" IN ('pending', 'sending');
--> statement-breakpoint
CREATE INDEX "client_sms_undelivered_idx" ON "client_sms" ("sent_at") WHERE "status" = 'sent';
