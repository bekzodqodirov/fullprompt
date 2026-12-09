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
  unnamed answer. **One part of 2.6 a is NOT built**: «Xorgos — Qashqar narxi bilan». His 22 of 2026-09-29 («horgosdan
  yolkira narxini … men ozim kirita olamanku») and his 18 of 2026-11-20 («Qashqar va Xorgos narxlari bir xilda») AGREE
  on the price; what is open is the mechanism — the AI sotuvchi's stage-4 Q2, «follow» (a) against «copy once» (b) —
  and it is still unasked there (judge OWN-5). Horgos stays a column he fills himself, with a «Qashqar narxlaridan
  to'ldirish» press in its empty editor (a copy, never a follow); the follow is asked again — and he is told that a
  Horgos list he saves makes a later «follow» choice need its own rule (STAGE-4-6 P1: own rows win).
  **Superseded 2026-12-09 by his «1 a» — §9: Horgos reads Kashgar's column from that day; the copy press is gone.**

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

## 2. The design (as judged and as built — binding)

**D1 — a zone's column is ONE dated LIST.** On day *d* a zone's column is *every row of that zone at its newest
`effective_date` ≤ d*. One pure function — `bandsAsOf` / `listDateOf` in the import-free engine `calc/pricing.ts` — is
asked by `tariffFor`, `tariffHistory` (via the readers), `copyDraft` (and so `columnWatch`, the freight split, re-basis,
the offer versions, the nazorat check, the VED workspace and the AI). The per-floor rule survives only inside
`historyAsLists` (calc/tariff-rule.ts), to convert a row-by-row history. **A list never reaches past the next one**: a
correction saved from today does not change a list dated later (judge MR-2 / MPC-1) — the editor names every later
list, says how many of its bands still hold a value this save replaces (`laterListsHoldingReplaced`) and asks a
blocking confirm; the cure is that list's own ✏️.

**D2 — migration 0154 `tariff_lists` makes the old data a set of lists, reading exactly as before.** Three statements:
`calc_tariff_lists (zone, effective_date) PK, saved_by, saved_at, backfilled` (PROVENANCE only — the ROWS say which lists
exist; every reader LEFT JOINs it and prints «—» without it, judge MR-5 / T8); its backfill from the rows as they stand
(`backfilled = true`) — BEFORE the next statement, or a copy carrying another date's saver and time would stamp it on
every later list (judge MPC-7); then the materialisation: every (zone, date) that has rows receives the floors the OLD
rule had in force on that date and the date does not carry, copied with `max_density`, `price_usd`, `per_kg`,
`entered_by` AND `created_at` (ON CONFLICT DO NOTHING). For every day the list rule over the result answers exactly
what the per-floor rule answered over the rows before it — prices, the copy digest (`tariffFrom` is the newest date
either way), the offer versions (no new date), and the AI's `tariffChangedAt` (on no day does the newest write in force
move; a copy carries its source's time). An overlap that stood before stands after — cured by a clean list from today
TOGETHER WITH every list dated after it: a row typed ahead before 0154 is now a whole list on its date. The seed (run
after `migrate`) writes its two lists' records itself (`saved_by` NULL → the page says «boshlang'ich tarif»).

**D3 — one migration behind.** The compose `app` WAITS for `migrate`; the process that meets old data is **tg-listen**
(started without waiting for `migrate`, and it re-prices every AI truck quote at its send step through
`estimate-check.ts → tariffFor`) or an app over a stale `migrate` image (judge MR-1 / MPC-3). Every reader of the rows
makes ONE choice, `asLists(history, tariffListsReady())`: lists as stored, or the history converted by
`historyAsLists` — so such a process prices exactly as before. The probe is pooled and remembers only «yes» (#472).
**tg-listen must be rebuilt in the same deploy** (an OLD listener runs the per-floor rule: after the first list that
drops or moves a floor it reads an overlap and cancels approved AI quotes `estimate_moved` — fail-closed, never a wrong
price).

**D4 — the ONE writer `saveTariffList({zone, date, bands, seenStamp, baseDate}, ctx, now)`** (`calc/tariff-list.ts`,
door `admin.dictionaries.manage`, never `ved.docs` — #767):
- `listRefusal` (pure, calc/tariff-rule.ts — the editor runs the same one live, #513): zone ∈ `KNOWN_TARIFF_ZONES`
  (2.6 a); a real calendar day **≥ Tashkent today (2.5 b)** and ≤ today + 2 years; 1-40 bands; every number finite;
  every check on the value as STORED (density 2 places, price 4 — judge MPC-6: 100.996 and 100.999 both store as 101);
  price < 1 000 000 and density < 100 000 000 (the columns' own ceilings — «narx dollarda yoziladi»); price > 0, max ≥
  min; the whole column passes `columnProblem` (no hole, no overlap, open top); the unit switches m³ → kg once going up
  and never back (`tariff_unit_order`, judge MR-4). The refusals are ONE closed list, `TARIFF_LIST_REFUSALS`, which the
  words fence reads (judge OWN-9 / T3).
- one transaction under `pg_advisory_xact_lock(hashtext(tariffListLockKey(zone)))`; the compare-and-set is the
  **zone's STAMP** (a hash of every row of the zone with its `created_at`, so any save or delete in the zone since the
  page was drawn refuses `tariff_changed` — judge MPC-5) AND the **base date**: the list the editor was built on must be
  the list in force on the chosen date (`tariff_base`, judge MR-3 — the editor re-prefills when its date crosses a
  list); then `tariff_same` when the list equals the one in force on (or at) that date, whether or not a list exists
  there (judge MR-10 / MPC-8); then the record upsert and ONE audit row (`calc_tariff_list`, before/after); then the
  old rows at that date deleted and the new ones inserted LAST with `created_at = clock_timestamp()` (judge MR-8).
- «✅ Tarif to'g'ri» (`confirmTariff`) first waits on the China column's same lock (shared, taken and released), then
  takes its read moment — a vouch never covers a write it could not have seen (judge MR-8).
- a past date is never written (2.5 b).

**D5 — deletes and the move.** `deleteTariffList(zone, date)` only for a date AFTER today. `deleteTariffZone(zone)`
only for a zone NOT known, refused while an open calculation names it (the page lists them). `renameTariffZone(from,
to)` moves a mistyped zone's lists under a KNOWN name that has no rows (never a merge), under both locks in name order,
its open calculations following (judge MR-6 / OWN-6 — his Horgos prices may stand as «xorgos»).

**D6 — the zone lists ask the known names.** `tariffZones(date)` filters to `isKnownTariffZone` — a stray zone leaves
the bot's buttons and the VED's select at once; a request already on one keeps it as an option marked «⚠ ro'yxatda
yo'q» (never «— tanlang —» over a job still priced from it, judge MR-6).

**D7 — the page** (2.3 a): per known zone — «Hozir amalda · dd.mm.yyyy dan» with its table and who saved it
(«0154 dan oldin qator-qator kiritilgan» for a backfilled list, «boshlang'ich tarif» for the seed — judge OWN-8); a
broken column said with its CURE on his page and both overlapping rows marked (`markAt`), the «rahbariyat» words kept
for the VED's copy (judge OWN-3); every future list as «📅 dd.mm.yyyy dan» with ✏️ and 🗑 (the 🗑 names the list that
will be in force after it); a closed «Tarix (N)» with a ⚠ when a past list was broken (those days stay so, 2.5 b —
judge MR-9); «✏️ Yangi narxlar» — the editor: prefilled from the list in force on the chosen date, every row's unit
carried, a NEW row's unit taken from the base list at its density (`defaultUnitAt`), a changed unit asked about before
the save (`unitChanges`, judge OWN-2), + / ✕ rows, the date (min today, max +2 years), «Saqlash — dd.mm.yyyy dan»; on a
phone each band takes two lines and every input is 16 px (judge OWN-1, #1306); for the China column through 31.12.2026
each row the website prices otherwise is marked (`siteDiffersIn`, the AI's own `tariff_mismatch` rule) and from
01.01.2027 the sentence that the AI quotes from this list and the first priced reply that day waits for his ✅ (judge
OWN-7); «↩ Oldingi narxlarni qaytarish» on a list dated today — the list today's LAST save replaced, read off its audit row,
hidden when it equals today's — and the replaced-today sentence naming what does not move (judge OWN-4); a zone with no list offers «Qashqar narxlaridan to'ldirish» (a copy, judge OWN-5). Stray zones at the
bottom with their open calculations, «→ Ko'chirish» and 🗑. The VED's `/hisoblash/lugatlar` shows the same lists
read-only. The old one-band form, `saveTariffAction`, `saveTariffBand` and `listTariff` are DELETED; the derived fence
names the one writer and the three readers (judge T7).

**MPC-9 (pre-existing, closed here).** A truck bill's save compares the digest the person saw with the copy it FREEZES
(`addCostEntry(…, {freightSeen})`), not only with the action's own earlier read.

## 3. Stated, not built

- ~~Horgos following the Kashgar column (stage-4 Q2, asked again).~~ Answered «1 a» on 2026-12-09 and BUILT — §9.
- Any edit of a past day (his 2.5 b) — a broken past list stays broken for the days it covered; the page says so.
- The stage-4 «Sana» package (pre-vouching 2027's China column) — this round gives it the future list it needs.
- Server refusals carry a code, not the place: the editor's live check names the place before the press; a refusal
  the screen could not foresee (a stale page) is said in words without it.
- Rollback is one-way once a list is saved (judge MPC-4): old code reads the per-floor rule over lists (a dropped floor
  comes back), and a row an old form writes becomes a one-band list after rolling forward. Never re-run 0154; if a
  rollback is unavoidable, re-save the column through the new editor after rolling forward.

## 4. Deploy

- Backup first; `docker compose build migrate app`, `up -d`; the ledger must read **155**; `/api/version` today.
- **tg-listen MUST be rebuilt**: `docker compose --profile telegram up -d --build tg-listen` (D3).
- Then, read-only, read to him before he edits a column:
  `docker compose run --rm migrate pnpm exec tsx scripts/tarif-royxat.ts` — every zone's lists, which are dated ahead
  (a correction from today does not reach them), and any zone the app does not know (his Horgos under another spelling
  → «→ Ko'chirish» on the page).

## 5. Judged before code (four lenses, a refuter per finding — 2026-12-08)

37 findings (money and readers MR-1…10, migration/probe/concurrency MPC-1…9, owner and screen OWN-1…10, tests T1…8);
the refuters upheld every one against the design TEXT and found most already fixed in the code being built (three were
«refuted» only because the working tree had fixed them). Every one is absorbed above; where a fix differs from the
finding's own proposal: MR-2's «return the later lists from the save» is not needed — the zone stamp refuses a save
whose page is older than any later list; OWN-6's «→ ko'chirish opens the known zone's editor» became a one-transaction
move (the prices he typed move unchanged); T2's private-zone leaf was not needed — every test writes a known zone only
far ahead (≥ today + 600) and takes it back, and none writes a date ≤ today except the AI watch tests, which drop their
own list in `finally`.

## 6. Reviewed as built (three lenses — money, the writer, the screen — a refuter per finding, 2026-12-08)

19 findings, none refuted; every one fixed, each fix red-proven by string edit (13 new red proofs). These OVERRIDE the
sections above where they differ:

- **MONEY-1 / WRITER-3 — the page's stamp is read BEFORE its rows.** The reader computed each zone's stamp after
  reading the rows, so a save landing between the two reads gave the page a FRESH stamp beside OLD rows, and a list
  prefilled from those rows would overwrite the colleague's. `tariffLists` now reads every zone's stamp first, in one
  statement over the same `STAMP_SOURCE` expression the writers use (`allZoneStamps`); a stale stamp refuses — the safe
  direction.
- **MONEY-2 / WRITER-2 — a move takes EVERY calculation on the old name**, closed ones too. The sealed price lives in
  `calc_versions` with its own snapshot, so moving `calc_requests.freight_zone` re-prices nothing; it keeps the
  nazorat's band check (`freightBandCheck` reads the request's zone at the seal's day) and a correction on the moved
  column. A 🗑 of a stray zone stays refused only while an OPEN job names it; a CLOSED one does not hold it (a move may be
  impossible — the known name already priced — and the stray must not be stuck for ever): the card counts them
  (`sealedJobs`, §7 MW-3) and the confirm says their band check loses its column. A correction (`recalcFromSealed`)
  keeps the parent's zone while it is known or still has rows (§7 MW-1), else starts unpicked.
- **MONEY-3 — the nazorat's band check reads the column of the seal's TASHKENT day** (`tashkentDay(sealed_at)`), the day
  the seal priced on (`onDate()`); the UTC slice read the evening before for a morning seal.
- **MONEY-4 — the VED's copy shows a stray zone an open job is still priced on**, marked «⚠ ro'yxatda yo'q».
- **WRITER-1 — a list saved over one 0154 backfilled is a person's save**: the upsert sets `backfilled = false`.
- **WRITER-4 / -5** — every band list the audit and the undo carry is sorted by its floor; a zone's 🗑 audits each list
  it held, by date, with its prices and the sealed-job count — in the audit row only (no screen draws it, §7 MW-2).
- **SCREEN-1** — «✏️ O‘zgartirish» on a list dated ahead edits THAT list at its date (`lockDate`; a new date would have
  written a second list and left the edited one standing under «✅ Saqlandi»); the note for a future date names the list
  in force until it when that is not today's (`tariffFutureNoteAfter`); «✅ Saqlandi — dd.mm.yyyy dan» names the date.
- **SCREEN-2** — `listDateRefusal` is the date half of `listRefusal`, asked first by the save and by the editor: a bad
  date leads the live check, never re-fills the rows, draws no rebase panel and no copy button, and the save's label
  never names a day it would not write.
- **SCREEN-3** — the rows' base must still be the list in force on the date by its date AND its content
  (`listContentKey`); while it holds, the page's current stamp vouches for exactly the list the rows were built on, so
  that stamp is posted (capturing the stamp at open, the finding's first proposal, would refuse a save after any
  unrelated re-render with nothing on screen to explain it).
- **SCREEN-4** — `tariff_unit_order` says it by density in all four languages.
- **SCREEN-5** — a broken list's cure names the press that fixes THAT list: today's from «✏️ Yangi narxlar», a later
  one from its own «✏️ O‘zgartirish» at its date (`tariffCureFuture`); the watch box says it per entry, its date
  labelled.
- **SCREEN-6…10** — the undo editor's line says the rows are the earlier prices and replace today's list
  (`tariffBaseUndo`), the unit question has no «siz»; the saved day is the Tashkent day; an unchanged list is said live
  (`tariff_same`) as a quiet line, not the warning chip — the editor OPENS on the list in force, so it is the first
  state, not a mistake — and Save waits for a change; any edit clears the last refusal; header and rows share fixed unit/✕ widths, the move select is
  16 px on a phone; «Hozircha amalda narx yo'q — dd.mm.yyyy dan ro'yxat yozilgan» when only a later list exists, and the
  🗑 of a list with nothing before it names the next list (`tariffDeleteConfirmUntil`).

## 7. The fixes reviewed (three lenses, two refuters per finding — 2026-12-08)

15 findings over 30d3f7e..0cef0f5, none refuted by both refuters; after merging duplicates, ten. All fixed, 14 red
proofs by string edit; these OVERRIDE §6 where they differ:

- **MW-1 (defect) — a correction keeps a mistyped zone that still prices.** §6 carried a KNOWN zone only, so a job
  sealed on «xorgos» (his Horgos typed before the lists, not moved yet) lost its column on «🔁 Qayta hisoblash» —
  stuck until an admin moved it, or priced from the wrong column. `recalcFromSealed` now reads the zone off the LOCKED
  parent row (a move committed since the pooled read is seen) and keeps it while it is known OR still has rows
  (`zoneHasRows`, tariff-read.ts, asked on the transaction); only a zone a 🗑 took away starts the correction unpicked.
- **MW-2 (nit)** — no screen draws a deleted list's prices; the claim «typed back from History» became «kept in the
  audit row» (the CHANGELOG says he can ask for them).
- **MW-3 / SCR-R6 (nit) — the count is what the nazorat reads**: `sealedJobs` = a sealed version of a section with
  freight (`sealedFreightJobsSql`, one sentence for the card and the 🗑's audit), not every closed job.
- **SCR-R1 / REG-2 (defect)** — the undo's «replaces today's list» line was drawn after the date moved or a rebase
  re-filled the rows; the undo editor is locked to today and the line is drawn only while the rows are still its
  prefill (`origin`).
- **SCR-R2 / REG-4 (defect)** — the stray card's sentence and its 🗑 confirm named «→ Ko'chirish» where none is drawn
  (every known name priced); each has a variant without it (`…NoMove`).
- **SCR-R3 (defect)** — «unchanged» compared with the rows' base and named no date; it compares with the list in force
  ON the date, is never drawn beside the rebase panel, and names that list's date.
- **SCR-R4 / REG-3 (nit)** — a refused date still drew «later lists» (every list, today's included, with the box
  cleared), the website rows and «almashtiriladi»; nothing date-derived is drawn on a refused date, and the when-line
  asks the date first.
- **SCR-R5 (nit)** — the future-date sentence follows the list in force on the date (`due`): none → «narx yo'q»; a
  list dated today or earlier → «hozirgi narxlar»; a later list → today's prices (or none) until it, then it.
- **SCR-R7 (nit)** — «✅ Saqlandi — dd.mm.yyyy dan» is drawn only while that list still stands.
- **SCR-R8 (nit)** — the VED copy breaks a long stray name instead of widening the page at 360 px.

## 8. An independent check of §7 (two checkers, a reproducer per finding — 2026-12-08)

Ten findings over 0cef0f5..57d5ad1, all reproduced, all fixed, 9 more red proofs. These OVERRIDE §7 where they differ:

- **MW1-RACE (defect) — the 🗑 and the move wait for a correction in flight.** §7's MW-1 let a correction keep a stray
  zone, and the correction decides that while holding its parent `FOR UPDATE`, inserting a child the 🗑's open-job
  count and the move's `UPDATE calc_requests` could not see: a 🗑 then deleted the column under an open job, and a
  move left the child on the old name (both reproduced with the real functions). `deleteTariffZone` and
  `renameTariffZone` now lock the zone's requests (`holdJobsOn`) before they count or move, and the next statement
  sees the committed child: the 🗑 refuses it, the move takes it. The other order already waits on the parent.
- **MW1-FENCE (nit)** — `zoneHasRows` takes a transaction only, so a pooled call inside `recalcFromSealed` cannot
  compile (the tx-pool fence cannot see a required `typeof db | Tx` handle).
- **MW3-COUNT / COUNT-1 (nit)** — `sealedJobs` adds the nazorat's own `measurableRequestSql`: a job sealed and corrected
  on the zone counts once. The 90-day window is left out on purpose (an older seal still loses its column).
- **WL-1 (nit)** — the future-date sentence names every list between today and the date, not only the newest.
- **WL-2 (nit)** — «from today» on a zone with nothing in force says there were no prices before (`tariffFromTodayNone`).
- **SAVED-1 (nit)** — «✅ Saqlandi» is drawn only while the very list it saved (date AND content) stands.
- **MOVE-1 (nit)** — the stray section's hint names «→ Ko'chirish» only where a move is drawn.
- **WRAP-1 (nit)** — on the VED's copy only the stray NAME breaks anywhere; the warning words break at spaces.
- **Found by CI after the check** — a saved list's rows each took their own `clock_timestamp()`, so the column's
  «changed at» (its newest row) and one band's time could differ by a millisecond. One moment per list now
  (`WITH stamp AS MATERIALIZED (SELECT clock_timestamp())`), still read at the insert, after the lock and the audit.


## 9. Horgos — Qashqar ustunidan (his «1 a», 2026-12-09) — binding, overrides the header's «a copy, never a follow»,
## §3's first bullet and the copy press of D7

His answer of 2026-12-09: «1 a / 2 a ozing merge qil». Question 1 as sent: «Horgos tarifi: Qashqar narxi o'zgarsa,
Horgos ham o'zi shunga ergashsinmi (a ⭐), yoki hozirgidek bir tugma bilan nusxa olinsinmi (b)?». His 22 (2026-09-29)
and 18 (2026-11-20) already agreed on the price; «1 a» settles the mechanism. Designed by a workflow (three scouts →
two designs → a judge) and attacked by four lenses before code (23 findings, all absorbed — §9.6).

### 9.1 The rule
- **From 09.12.2026 Horgos's yo'lkira column IS Kashgar's, on every day.** A Kashgar list moves Horgos on its date, a
  deleted future Kashgar list stops doing so. The days before keep what they priced (2.5 b).
- **The follow is a fixed, dated fact in code** — `TARIFF_ZONE_FOLLOWS` in `calc/tariff-seed.ts` (the zones' one home),
  FIXED like `OWNER_TARIFF_FROM` so every installation reads the same column on the same day; a null-prototype map,
  read only through `followOf` (`Object.hasOwn`) — a stray spelt «constructor» follows nothing (MH-3). NEVER edit its
  `from`: every past seal's nazorat band check re-reads its column through it. Ending or changing a follow is a NEW
  dated fact, built when he asks. Keys are known names the seed never writes; values are seeded zones and never keys
  (no chain) — `cn` cannot follow, so the truck-bill split and the AI's China price cannot move (pinned, U10).
- **ONE place applies it: `asLists` = `withFollowers(ownLists(…))`** (calc/tariff-rule.ts), which `tariffFor` and
  `tariffHistory` already ask — so the VED's price, the seal, `tariffZones` (the bot's buttons, the VED's select,
  `setFreightZone`, `openCalcRequest`'s zone filter), the AI-VED road reply and the nazorat agree with no edit of their
  own. `withFollowers`: the follower keeps its OWN lists dated before `from`; from `from` its lists are the source's —
  the source list in force on `from`, RE-DATED to `from` (never to its own date, or an own list between the two would
  outrank the follow), and every later source list on its date — relabelled. The follower's own rows dated `from` or
  later are dropped (never read). So on any day the column is its own or the source's, never a union.
- **The page reads each zone's OWN lists** (`ownLists`, `tariffLists`): a follower's card never shows its source's rows
  under its name (they have no record to print «who saved it» from).
- **The writer refuses a follower** — `listRefusal` → `tariff_zone_follows`, before the date, the bands, the probe or
  the lock: nothing typed under its name would ever be read.

### 9.2 Readers deliberately NOT changed
The AI seller prices `cn` only (`TRUCK_ZONE`; Kashgar and western origins refused before the tariff is read) — telling a
Horgos price is stage 4. The truck-bill split reads the `cn` column (`freightSplitZone`). Raw readers of a zone's OWN
rows (`zoneHasRows`, the stamps, the save's base read, the move's `tariff_zone_taken`, the deletes) guard writers that
never write a follower. `calc_versions` gains no provenance column: which column priced a seal is a pure function of
(zone, day) through the fixed map; the seal stores `freight_zone 'horgos'` with Kashgar's band, rate and list price.
«✅ Tarif to'g'ri» waits on `tariffColumnLockKey(zone)` — the key of the zone whose rows MAKE the column (W2; the same key
for `cn`), so a later vouch on Horgos waits on Kashgar's saves.

### 9.3 The page and the words (all four bundles, ru the default)
- **Horgos's card** (`tariff-zone-horgos`): «🔗 Narxi «Qashqar → Toshkent» bilan bir xil — 09.12.2026 dan. «…» narxi
  o‘zgarsa, bu ham o‘zgaradi.» (`tariffFollows`, impersonal — the VED's copy draws the same sentence, OWN-4); no
  editor, no undo, no future lists. Its own lists before the date stay in «Tarix»; any dated on or after it are listed
  as «ishlatilmaydi» (`tariffFollowsUnread`), each with a 🗑 that changes no price (`deleteTariffList` accepts a
  follower's list dated ≥ `from` whatever today is; its audit says `unread: true`) — OWN-2: the CHANGELOG had told him
  a saved Horgos list would have to be deleted under a).
- **Kashgar's card** names its follower (`tariffFollowedBy`); its editor says «Horgos ham dd.mm.yyyy dan shu narxlar
  bilan hisoblanadi» where the save is pressed (`tariffFollowersSave`); its future-list 🗑 confirm adds that Horgos
  changes with it (`tariffDeleteFollowers`). The Kashgar list's audit rows carry `followers` (W4).
- **A mistyped zone** («xorgos»): Horgos is a move target while it has NO row at all (`ownRows` — the move's own
  question). When the one target follows, the hint (`tariffStrayHintFollows`), the open jobs' line
  (`tariffStrayJobsFollows` — until the move they price from the stray's own list) and the sealed line
  (`tariffStraySealedFollows` — how many seals from the follow's date on will be re-read against Kashgar, from
  `sealedDays`, each job's current version's Tashkent seal day) say what the move really does; the move's confirm adds
  which dates keep their days, which are never read, and that count (MH-1, W1, OWN-3, T6); its audit names the unread
  dates and the follow.
- **The copy press (b) is deleted** — the editor's `copyFrom`, its `'copy'` origin, `tariffCopyFrom`/`tariffCopyNote`
  ×4 (fenced: no `tariff-edit-copy` anywhere in src).
- The bot's zone buttons offer Horgos (it is priced); the read failure's fallback offers the seeded zones AND their
  followers (`followersOf`, dynamic import — platform never imports wms statically).

### 9.4 Behaviour he and the VED meet
A Horgos freight job is now priceable, so it can be sealed — and `finishCalcRequest` refuses a typed «Готово» on it
with `seal_instead` (the house rule: «Muhrlash»). A job the AI or the bot lands from Horgos keeps the zone `horgos`
(it was dropped to NULL while Horgos had no column). A seal the OLD code made between 09.12.2026 and the deploy from
Horgos's OWN rows (only if such rows exist on his server) is re-judged against Kashgar's band edges — the read-out
counts it (`scripts/tarif-royxat.ts`: per follower, its own lists, the unread ones, and the seals since `from` whose
stored band is NOT a band of the column it reads now — current versions of measurable jobs, never a bare row count,
MH-2/W3; per stray, what a move would re-judge).

### 9.5 Tests (red proofs by string edit, 19 of 19 red)
`tests/unit/tariff-follow.test.ts` (U1-U10: the map, every day, own lists before/after, the re-date, a 60-history
sweep, the conversion path, cn invariance — bands, the bill copy digest and the AI fingerprint), wire fences in
`tariff-list-wire.test.ts`, `tests/integration/tariff-follow.integration.test.ts` (a Kashgar save/delete moves Horgos,
a Horgos list refused with nothing written, the view, the unread 🗑), the move test flipped in
`tariff-list.integration.test.ts` (two lists: one kept, one unread), the density walk in `calc-seal` (Horgos = Kashgar on
1..1500), the REAL seal + nazorat for a Horgos job in `calc-actuals`, the AI landing keeping `horgos` in
`agent-answers.integration`, and `m9zzzl` (words only, review T1). One proof first stayed GREEN — an unordered read of
`audit_log` (which refuses DELETE) found an earlier run's row; the reads are bound to the run now.

### 9.6 Judged before code
Four lenses (money/history MH-1…3, writer/concurrency W1…4, owner/screen OWN-1…5, tests T1…11): all absorbed. Where
the build differs from the design text: the design's `followed` marker on derived rows became `ownLists` (the views
never see derived rows at all); the idempotence filter and its red proof were dropped (T2 — nothing applies `asLists`
twice); a follower's unread lists got a 🗑 instead of staying for ever (OWN-2); the stray words got follow variants
(OWN-3/T6); the read-out counts what changes, with bound parameters (MH-2/W3/T10). STATED, not built: a page switch to
end or change the follow (a question to him, OWN-1), the seal's tariff compare-and-set (a Kashgar save between the
VED's render and «Muhrlash» seals at the new price — true for every zone already), the AI pricing Horgos (stage 4),
`calc-sheet.tsx` printing the raw zone code.

### 9.7 Reviewed as built (four lenses, a refuter per finding — 2026-12-09) — overrides §9.1-§9.6 where they differ
17 findings, none refuted, all reproduced, all fixed; no money or price was wrong in any of them.
- **MH-R1 / SCR-2 (defect)** — Horgos holding ONLY lists the follow outranks left no move target, and the stray section
  said «every correct route already has prices» — the wrong cause — and steered him to the zone 🗑, which loses the
  stray seals' nazorat column, while one price-neutral 🗑 on Horgos frees the move. A third state `unblock` (no free
  target; a follower with rows, none of them its own past) draws `tariffStrayHintUnblock` and
  `tariffStraySealedUnblock`, naming the cure; the read-out says the same. The writer is unchanged (a move still never
  merges into a zone holding rows).
- **MH-R2 / W-UZ-BOUNDARY / SCR-3** — uz «{date} dan keyin» and zh «之后» said AFTER where the code counts the follow's own
  day: «{date} dan boshlab» / «{date} va undan keyingi sanaga», «自 {date} 起»; the CHANGELOG and UPDATE bullets too.
- **SCR-1 (defect)** — the stray hints said a mistyped zone is on neither the bot nor the VED page; the VED sees one on
  its open jobs («⚠ ro'yxatda yo'q»), which the same card now lists. All three hints ×4 say what is true.
- **W-STALE-SERVER-UNREAD-WORDS** — «delete them» was printed where no 🗑 can be drawn (0154 absent): the clause is its own
  key, drawn only when `ready`.
- **SCR-4** — ru «вместе с ней» had no antecedent → «вместе с ним» (the list). **SCR-5** — the follow sentence moved after
  the job links the colon introduces.
- **MH-R4 / W-READOUT-OFF-WORDS / T-2** — the read-out's count measures «the stored band is not in the column as it reads
  that day NOW», which a same-day re-save of Kashgar also produces; it says exactly that, and its judgement is the pure,
  tested `sealOnColumn`. **T-1** — the seal days (`sealedDays`, the Tashkent day) and the move's parts
  (`moveOntoFollower`, now the ONE answer for the page, the confirm and the read-out) are tested. **T-3** — a unit test
  titled «a deleted future Kashgar list…» modelled no delete (renamed; the delete is I1's) and a dead filter went.
  **T-4** — the e2e reads the Kashgar 🗑 confirm before accepting it and asserts Horgos is named.
- **MH-R3** — three comments still said Horgos waits on his own rows (zone-guess.ts, staff-bot.ts ×2).
