-- The dictionary of lowered import duties (lgotas): which act frees which
-- TNVED codes, from when to when, and in what words. Additive: nothing reads
-- a duty out of it by itself, a person's press on the calculation does.
CREATE TABLE "calc_lgotas" (
  "id" uuid PRIMARY KEY NOT NULL,
  -- The seed's own name for a row, so a deploy adds what is new and never
  -- touches what a person corrected. NULL = typed by a person.
  "seed_key" text UNIQUE,
  "code_prefix" text NOT NULL,
  "except_prefixes" text[] NOT NULL DEFAULT '{}',
  "duty_pct" numeric(6, 3),
  "vat_free" boolean NOT NULL DEFAULT false,
  "goods" text,
  "condition" text,
  "act" text NOT NULL,
  "act_url" text,
  "valid_from" date NOT NULL,
  "valid_to" date,
  "active" boolean NOT NULL DEFAULT true,
  "checked_by" uuid REFERENCES "users"("id"),
  "checked_at" timestamp with time zone,
  "entered_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "calc_lgotas_code_check" CHECK ("code_prefix" ~ '^[0-9]{2,10}$'),
  CONSTRAINT "calc_lgotas_pct_check" CHECK ("duty_pct" IS NULL OR ("duty_pct" >= 0 AND "duty_pct" <= 100)),
  CONSTRAINT "calc_lgotas_says_check" CHECK ("duty_pct" IS NOT NULL OR "vat_free"),
  CONSTRAINT "calc_lgotas_dates_check" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from"),
  CONSTRAINT "calc_lgotas_checked_check" CHECK (("checked_by" IS NULL) = ("checked_at" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "calc_lgotas_code_idx" ON "calc_lgotas" ("code_prefix");
