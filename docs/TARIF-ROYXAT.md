# Yo'lkira tarifi — ro'yxat bilan kiritish (2026-12-08)

His message of 2026-12-07, item 2: «yolkira tariflarini kirgazish bardak bolib ketyabti eski narx ham tablega yozilib
qolyabti shunga yangi narx berilganda eskisi korinmay qoladimi yokida boshqa bir yaxshi taklif ber».

His answers of 2026-12-08: «1 admin belgisi kerak emas umuman buni hayolingdan chiqaz / 2.5 b / 3 chi bolimni tohtatib
tur buni instruktsiyasini toliq beraman hozir 2 ni qil».

- Item 1 (an admin «tekshirildi» on the prixod) is DROPPED — nothing is built, nothing is owed.
- Item 3 (cargo taken back off a departed truck) is PAUSED until his instructions arrive. The diagnosis stays in the
  session scratchpad (`scout-res-3.md`); the «Razgruzka at the origin lands the cargo in Tashkent» finding is told to him
  and waits with the rest of item 3.
- Item 2: **2.5 b** answered («faqat bugundan to'g'ri narx yoziladi; o'tgan kunlar xato bilan qoladi»). 2.1 (the
  screenshot) was not sent. 2.2, 2.3, 2.4 and 2.6 were not answered — built as the ⭐ (a) of each, the house rule for an
  unnamed answer. **One part of 2.6 a is NOT built**: «Xorgos — Qashqar narxi bilan». It touches two earlier answers that
  pull opposite ways (his 22 of 2026-09-29, «horgosdan yolkira narxini … men ozim kirita olamanku», and his 18 of
  2026-11-20, «Qashqar va Xorgos narxlari bir xilda» — the AI sotuvchi's stage-4 P1 «Ustun» question). Horgos stays a
  column he fills himself; the follow is asked again.

## 1. What was wrong (verified on a fresh database, scout + skeptic, 2026-12-07)

1. **The page lists every row ever written.** A new price is a new dated row; `/admin/tarif` prints all of them with
   nothing marking the one in force — one band re-priced twice prints three times. The VED's copy
   (`/hisoblash/lugatlar`) prints no date at all, so old and new look identical there.
2. **A moved band edge leaves the old band IN FORCE for ever.** The in-force rule is «the newest row per (zone, FLOOR)»
   (`tariffFor`, `bandsAsOf`, `copyDraft` — three copies). Re-cutting «201-250, 251-300» into «201-260, 261-300» keeps
   «251-300» alive beside «261-300»: an overlap at 251-260 that refuses the VED's freight (`band_ambiguous`), every
   yo'lkira bill on the tariff basis (`freight_tariff_overlap`), the nazorat band check and the AI's truck figure. There
   is no delete and no edit of an old row; the orange ⚠ on the page names the overlap and offers no cure. Merging two
   bands is impossible the same way; a legitimate split passes through a GAP between its two presses.
3. **Any date rewrites in place.** The upsert's conflict target is (zone, floor, date) for ANY date and the form has no
   min, so picking an old date silently re-prices every past day for re-basis, back-dated bills and the band check.
4. **«kg uchun» defaults to unticked** on every press: re-typing the 1000+ band without it prices 20 m³ / 25 t at $12
   instead of $15,000.
5. **The zone is free text** — a typo becomes a permanent extra zone button in the staff bot and the VED's select.
6. An emptied date input reaches postgres as `''` → 22007 → the page breaks (#472's rule).

## 2. The design

**D1 — a zone's column is ONE dated LIST.** On day *d* a zone's column is *every row of that zone at its newest
`effective_date` ≤ d*. One pure function (`tariffListAsOf`, in the pure engine beside `bandFor`) is asked by
`tariffFor`, `bandsAsOf` and `copyDraft` (and so by `columnWatch`, the freight split, re-basis, the offer versions,
the nazorat check, the VED workspace and the AI) — the three per-floor copies are deleted (#513).

**D2 — migration 0154 `tariff_lists` makes the old data a set of lists, reading exactly as before.** For every
(zone, date) that has rows, it inserts the floors the OLD rule had in force on that date but that date does not carry,
copying `max_density`, `price_usd`, `per_kg`, `entered_by` AND `created_at` from the row the old rule chose
(ON CONFLICT DO NOTHING). So for every day, the new rule over the new data answers exactly what the old rule answered
over the old data — prices, the copy digest (`tariffFrom` is the newest date either way), the offer versions (no new
date appears), and the AI's `tariffChangedAt` (no new `created_at`, no new date, no audit row). An overlap that stood
before still stands after — honestly — and is cured by saving a clean list. It also creates
`calc_tariff_lists (zone, effective_date) PK, saved_by, saved_at` — one row per list, backfilled from the existing
rows (the saver of the newest-created row, its time) — which is the record of who saved which list and the PROBE.

**D3 — one migration behind.** The app does not wait for `migrate` (compose), so new code can meet old data. Both DB
readers (`tariffFor`, `tariffHistory`) ask `tariffListsReady()` (pooled, remembers only «yes», #472): without the
table they hand the pure rule a history converted to lists in JS (`historyAsLists`, the migration's own rule restated
— and the oracle its test compares the SQL against), so a half-applied deploy prices exactly as before.

**D4 — the ONE writer `saveTariffList(zone, date, bands, seen)`** (`calc/tariff-list.ts`, under
`admin.dictionaries.manage`, never `ved.docs` — #767):
- zone ∈ `KNOWN_TARIFF_ZONES` (2.6 a); date a real calendar day, **≥ Tashkent today (2.5 b)** and ≤ today + 2 years;
- every band finite (NaN, #777), price > 0, min ≥ 0, max ≥ min or open; at most 40 bands; the WHOLE column passes
  `columnProblem` (no hole, no overlap, open top) BEFORE anything is written — refused in words naming the place;
- one transaction: `pg_advisory_xact_lock('tariff-list:' || zone)`, then the compare-and-set: the editor posts the key
  of the list it was opened from (`baseDate` + content) and of the list it will replace at the target date (none =
  ''); either moved → `tariff_changed`; then DELETE that (zone, date)'s rows, INSERT the new list (fresh `created_at`
  — the AI watch sees it), UPSERT the `calc_tariff_lists` row, ONE audit row (`calc_tariff_list`, before/after);
- a list identical to the one that would be in force on that date anyway, with no list at that date, is refused
  `tariff_same` (it would mint an empty version for the truck-bill panel and un-vouch the AI's China column).
- Re-saving TODAY's or a FUTURE date's list replaces it (the screen says so before the press). A past date is never
  written — 2.5 b: a mistake is corrected from today, the past days keep what they read.

**D5 — `deleteTariffList(zone, date)`** only for a date AFTER today (nothing can have priced on it except a bill dated
tomorrow, whose frozen copy keeps what it froze). **`deleteTariffZone(zone)`** only for a zone NOT in the known list
(2.6 a's «noto'g'ri yozilgan yo'nalishni o'chirish»), refused while an open calc request names it.

**D6 — the zone lists ask the known list.** `tariffZones(date)` returns only known zones that have a column — so a
stray zone leaves the bot's buttons and the VED's select at once; its rows stay until deleted.

**D7 — the page** (2.3 a): per known zone a card — «Hozir amalda · dd.mm.yyyy dan» with its table (dan – gacha,
narx / birlik) and who saved it; every future list as its own block «📅 dd.mm.yyyy dan» with ✏️ and 🗑; a closed
«Tarix (N)» fold with the older lists newest first; ✏️ «Yangi narxlar» opens the editor prefilled from the list in
force (2.2 a), every row's unit carried from the list (never re-defaulted), + / ✕ rows, the date (min today), a live
check with the same `columnProblem`, the replace sentence when the chosen date already has a list, and for the China
column before 31.12.2026 the AI sentence (the website table ends that day — `site-estimate.ts`). The orange ⚠
(`columnWatch`) stays. Stray zones listed at the bottom with their 🗑. The VED's `/hisoblash/lugatlar` shows the same
lists read-only. The old one-band form, `saveTariffAction` and `saveTariffBand` are DELETED.

## 3. Stated, not built

- Horgos following the Kashgar column (asked again — his 18 vs his 22).
- Any edit of a past day (his 2.5 b).
- The stage-4 «Sana» package (pre-vouching 2027's China column) — this round gives it the future list it needs.
