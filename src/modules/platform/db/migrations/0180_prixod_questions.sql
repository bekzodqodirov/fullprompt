-- «Prixod savollari» — part 1 of docs/PRIXOD-TARTIBI.md (the owner, 2027-01-01: «sotuvchisi yoq mijoz uchun alohida
-- malumotchi role ochaylik», «hop», «Ha boshla»). Every prixod has ONE person whose turn it is: the client's seller (or
-- the malumotchi) asks four questions, then the client's own VED writes the tarkib.
--
-- SIDE tables, never columns on `receipts` / `clients` / `users` (#1381). Read only behind `questionsReady()`
-- (wms/receipts/questions-ready.ts). ADDITIVE, nothing backfilled: no row = «so'ralmagan», which is the truth.

-- What was answered. Two answers live elsewhere and are NOT repeated here: «tax refund: ha» = `receipt_tax_refund`
-- (0153), «mijoz o'zi rastamojka qiladi» = `receipt_client_invoice` (0155). Here stand only the answers those tables
-- cannot say: «yo'q» and «pod klyuch», which until now read the same as «nobody asked».
CREATE TABLE "receipt_questions" (
  "receipt_id" uuid PRIMARY KEY REFERENCES "receipts"("id") ON DELETE CASCADE,
  "goods" text,
  "customs_ours" boolean NOT NULL DEFAULT false,
  "tax_no" boolean NOT NULL DEFAULT false,
  -- NULL = not asked, '{}' = «bunday tovar yo'q».
  "special" text[],
  -- When the four were first all answered — the VED's day starts here. NULL again while the VED has sent it back.
  "completed_at" timestamptz,
  "completed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "returned_at" timestamptz,
  "returned_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "return_reason" text,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  CONSTRAINT "receipt_questions_goods_check" CHECK ("goods" IS NULL OR char_length(btrim("goods")) BETWEEN 2 AND 2000),
  CONSTRAINT "receipt_questions_special_check"
    CHECK ("special" IS NULL OR "special" <@ ARRAY['battery', 'liquid', 'powder', 'brand']::text[]),
  CONSTRAINT "receipt_questions_return_check"
    CHECK (("returned_at" IS NULL) = ("return_reason" IS NULL) AND ("returned_at" IS NULL OR "completed_at" IS NULL))
);
--> statement-breakpoint
-- One client, one VED. Absence = nobody chosen yet.
CREATE TABLE "client_veds" (
  "client_id" uuid PRIMARY KEY REFERENCES "clients"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "assigned_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "assigned_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "client_veds_user_idx" ON "client_veds" ("user_id");
--> statement-breakpoint
-- «Ishda yo'q»: until the admin takes it off. The person's clients are shared out while the row stands.
CREATE TABLE "staff_away" (
  "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "set_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "set_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Nobody was asked before today: cargo that came earlier starts its day at this deploy, or every prixod in the
-- warehouses would open «40 kun kechikdi» on people who were never given the job.
INSERT INTO "settings" ("key", "value") VALUES ('prixod_questions_since', to_jsonb(now()::text))
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
-- The new permission (0150's reason: the seed skips a role an admin edited, #170, and a code super_admin does not hold
-- can be granted by nobody, #179). The role «malumotchi» itself is the seed's.
INSERT INTO "permissions" ("id", "code") VALUES (gen_random_uuid(), 'receipts.ask')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id", "source")
SELECT r."id", p."id", 'seed'
  FROM "roles" r
  JOIN "permissions" p ON p."code" = 'receipts.ask'
 WHERE r."code" = 'super_admin' OR (r."code" = 'admin' AND NOT r."grants_customised")
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
