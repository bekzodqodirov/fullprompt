-- Yo'lkira tarifi — ro'yxat bilan (the owner, 2026-12-07: «yolkira tariflarini kirgazish bardak bolib ketyabti eski
-- narx ham tablega yozilib qolyabti … boshqa bir yaxshi taklif ber»; 2026-12-08: «2.5 b … hozir 2 ni qil»).
-- Spec: docs/TARIF-ROYXAT.md.
--
-- A zone's freight column is now a dated LIST: on a day, every row of the zone at its newest `effective_date` on or
-- before it (`bandsAsOf`, D1). Until now it was «the newest row per FLOOR», which could never forget a band — a
-- moved edge left the old band in force beside the new one for ever.
--
-- 1. `calc_tariff_lists` — one row per list: who saved it and when (the page prints it). It is also the PROBE
--    (`tariffListsReady`): it is created in the same transaction as step 3, so its presence means the rows ARE lists.
--    It is PROVENANCE only: the ROWS say which lists exist; every reader LEFT JOINs this and prints «—» without it.
-- 2. Its backfill, from the rows as they stand BEFORE step 3 — per (zone, date), the saver and time of that date's
--    newest-created row. Before, never after: a copy step 3 makes carries ANOTHER date's saver and time, and a row
--    back-dated late would otherwise stamp its author on every later list (judge MPC-7).
-- 3. The materialisation: every (zone, date) that has a row receives the floors the OLD rule had in force on that
--    date and the date does not carry, copied from the row the old rule chose — `max_density`, `price_usd`,
--    `per_kg`, `entered_by` AND `created_at`. So for every day the list rule over the result answers exactly what
--    the per-floor rule answered over the rows before it: the prices, a bill copy's digest (`tariffFrom` is the
--    newest date either way), the truck-bill panel's versions (no new date appears), and the AI's
--    `tariffChangedAt` (no new date, no new `created_at`, no audit row). An overlap that stood before stands after
--    — cured by a clean list from today TOGETHER WITH every list dated after it: a list never reaches past the next
--    one, so a row typed ahead (a 2027 price) becomes a whole 2027 list here (judge MPC-1).
--
-- Nothing is deleted or rewritten. `gsr_ai_reader` is granted nothing here (default-deny, 0080).

CREATE TABLE "calc_tariff_lists" (
  "zone" text NOT NULL,
  "effective_date" date NOT NULL,
  "saved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "saved_at" timestamptz NOT NULL DEFAULT now(),
  -- TRUE on the records step 2 writes: such a list was typed row by row before 0154 (and may be completed by step
  -- 3's copies), so «saved by X» would claim a whole list for whoever typed its newest row — the page says
  -- «0154 dan oldin qator-qator kiritilgan» instead (judge OWN-8).
  "backfilled" boolean NOT NULL DEFAULT false,
  PRIMARY KEY ("zone", "effective_date")
);
--> statement-breakpoint
INSERT INTO calc_tariff_lists (zone, effective_date, saved_by, saved_at, backfilled)
SELECT DISTINCT ON (zone, effective_date) zone, effective_date, entered_by, created_at, true
  FROM calc_freight_tariffs
 ORDER BY zone, effective_date, created_at DESC
ON CONFLICT (zone, effective_date) DO NOTHING;
--> statement-breakpoint
INSERT INTO calc_freight_tariffs (zone, min_density, max_density, price_usd, per_kg, effective_date, entered_by, created_at)
SELECT src.zone, src.min_density, src.max_density, src.price_usd, src.per_kg, d.effective_date, src.entered_by, src.created_at
  FROM (SELECT DISTINCT zone, effective_date FROM calc_freight_tariffs) d
  JOIN LATERAL (
    SELECT DISTINCT ON (t.min_density) t.*
      FROM calc_freight_tariffs t
     WHERE t.zone = d.zone
       AND t.effective_date <= d.effective_date
     ORDER BY t.min_density, t.effective_date DESC
  ) src ON true
 WHERE src.effective_date < d.effective_date
ON CONFLICT (zone, min_density, effective_date) DO NOTHING;
