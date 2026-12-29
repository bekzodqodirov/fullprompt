-- Which goods need a paper — to LEAVE China and to ENTER Uzbekistan — by
-- TNVED code (docs/TOVAR-HUJJATLARI.md). Additive. A rule is a claim with a
-- link; nothing is refused by it alone.
CREATE TABLE "tnved_doc_rules" (
  "id" uuid PRIMARY KEY NOT NULL,
  -- The seed's own name for a row (`uz_import:IKR:uz3540097:0601100000-…`):
  -- a deploy adds what is new and never touches a stored row. NULL = typed.
  "seed_key" text UNIQUE,
  "direction" text NOT NULL,
  "kind" text NOT NULL,
  -- An inclusive interval of ten-digit codes: an act names 4, 6 or 10 digits
  -- and cuts codes out of them, and an interval says all of it.
  "code_from" text NOT NULL,
  "code_to" text NOT NULL,
  -- Only some goods under the code: `condition` says which.
  "partial" boolean NOT NULL DEFAULT false,
  "goods" text,
  "condition" text,
  "act" text NOT NULL,
  "act_url" text,
  "act_note" text,
  -- Where the code comes from: the act itself, an outdated code in it, or us.
  "code_source" text NOT NULL DEFAULT 'act',
  "valid_from" date,
  "valid_to" date,
  "active" boolean NOT NULL DEFAULT true,
  "checked_by" uuid REFERENCES "users"("id"),
  "checked_at" timestamp with time zone,
  "entered_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "tnved_doc_rules_dir_check" CHECK ("direction" IN ('cn_export', 'uz_import')),
  CONSTRAINT "tnved_doc_rules_code_check" CHECK ("code_from" ~ '^[0-9]{10}$' AND "code_to" ~ '^[0-9]{10}$' AND "code_from" <= "code_to"),
  CONSTRAINT "tnved_doc_rules_source_check" CHECK ("code_source" IN ('act', 'old', 'ours')),
  CONSTRAINT "tnved_doc_rules_dates_check" CHECK ("valid_from" IS NULL OR "valid_to" IS NULL OR "valid_to" >= "valid_from")
);
--> statement-breakpoint
CREATE INDEX "tnved_doc_rules_code_idx" ON "tnved_doc_rules" ("code_from", "code_to");
--> statement-breakpoint
-- What a person said about one kind of paper on one truck. `codes` is what the
-- truck carried under that kind THEN: a code that joins later re-opens it.
CREATE TABLE "batch_doc_checks" (
  "batch_id" uuid NOT NULL REFERENCES "batches"("id"),
  "kind" text NOT NULL,
  "state" text NOT NULL,
  "note" text,
  "codes" text[] NOT NULL DEFAULT '{}',
  -- Said by attaching the paper itself: with its last file gone, so is the answer.
  "by_file" boolean NOT NULL DEFAULT false,
  "checked_by" uuid NOT NULL REFERENCES "users"("id"),
  "checked_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("batch_id", "kind"),
  CONSTRAINT "batch_doc_checks_state_check" CHECK ("state" IN ('ready', 'not_needed'))
);
--> statement-breakpoint
-- The paper itself: which of the truck's files answers for which kind.
CREATE TABLE "batch_doc_files" (
  "batch_id" uuid NOT NULL REFERENCES "batches"("id"),
  "kind" text NOT NULL,
  "attachment_id" uuid NOT NULL REFERENCES "attachments"("id") ON DELETE CASCADE,
  "added_by" uuid NOT NULL REFERENCES "users"("id"),
  "added_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("batch_id", "kind", "attachment_id")
);
--> statement-breakpoint
CREATE INDEX "batch_doc_files_attachment_idx" ON "batch_doc_files" ("attachment_id");
