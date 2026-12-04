# Tax refund belgisi + bitimsiz/hisobsiz yuk ogohlantirishi

Agreed 2026-12-03. Status: **v2 — judged** (§J, BINDING: 126 agents, 71 objections, none refuted by both
verifiers; every one absorbed or answered below). §J and every «As built» block override §2-§5 where they disagree.

## 0. His words and his answers

His message (2026-12-03, after «deploy qildim 153 chiqdi»):

> menga shunday narsa kerak kelgan yuk tax refund boladgan bolsa check qoyib ketish xtoydan chiqish oldi eslatada
> planda belgi bilan korinadi agentga ham korinib turadi tax refund znachok. / keyin sotuvchilarning skladga kelgan
> qaysi yuklariga bitim biriktirmagan va bitim hsob kitob orqali hsoblanganini ogohlantirib turadgan agarda bitimsz
> hsob kitobsz kelgan yuki bolsa usha yerdan hisobga jonatish imkoni.

The proposal and fourteen questions were sent the same day. His answer: **«1 b / 2 b / 5 b / 6 b / Qolganlari sen
aytgandek»**. So, BINDING:

| # | Question | Answer |
|---|---|---|
| 1 | What carries the mark | **b — the whole PRIXOD** (not each lot) |
| 2 | Who sets it | **b — NOT the warehouse.** Only the logist / VED and the seller, on the prixod CARD |
| 3 | Which truck reminds | a ⭐ — every truck that LEAVES A CHINA WAREHOUSE (Yiwu→Kashgar too, Kashgar→Osh too) |
| 4 | How hard | a ⭐ — reminds, and asks again at «Jo‘natish»; never refuses the departure |
| 5 | Telegram to whom | **b — the logist, the VED AND the client's seller** |
| 6 | Where the agent sees it | **b — the «Agent uchun Excel» AND the VED's invoice and packing lists** |
| 7 | Mixed truck | a ⭐ — allowed, the mark only |
| 8 | Papers tracked | a ⭐ — no; papers go on the prixod as «📎 Fayl» as today |
| 9 | «Priced through a calculation» | a ⭐ — the deal's price came out of a VED calculation (a seal or a «Готово» answer); a hand-typed price IS warned |
| 10 | Which cargo | a ⭐ — received cargo in any warehouse (China and Uzbekistan) until it is handed to the client |
| 11 | Old cargo | a ⭐ — everything standing in the warehouses today is included |
| 12 | How often | a ⭐ — one message every morning, only when there is something |
| 13 | Which deal «Hisobga yuborish» uses | a ⭐ — no open deal → a new deal opens by itself; open deals → the seller picks one or «yangi bitim» |
| 14 | No seller / no client | a ⭐ — the logist's and admin's list |

What I promised him in words (the proposal message) is part of the spec: the chip «🧾 Tax refund» on the card, the
stock (filter + Excel column), the plan editor (filter) and the plan view, the agent Excel («退税 / Tax refund»
column + a yellow row), the loading screen, the truck card's «Ichidagilar»; a red line on the truck card «🧾 Bu
mashinada N ta tax refund … — hujjatlari tayyormi?»; the question again at «Jo‘natish»; a Telegram message naming
truck, client, cargo. Never in the customer's cabinet or bot. For part 2: the seller's list «Bitimsiz yuklar» with
❌ / ⚠️ / ⏳, a home row, a morning message, a third button «🧮 Hisobga yuborish» on «Prixod keldi», two buttons on
every row («🔗 Bitimga biriktirish», «🧮 Hisobga yuborish»), a form PREFILLED from the prixod where the seller only
chooses the section and the city, the system opening the deal + attaching the prixod + sending to the VED, the
prixod linking itself to that calculation when the VED is done and the warning going away; works on the phone;
the office sees every seller's; the VED's figures stay invisible to the seller (law 4).

## 1. What exists (the scouts' map, 2026-12-03, verified)

- **Nothing** about tax refund anywhere (code, bundles, docs).
- The «agent» has NO login: he is the outside Chinese export agent who gets files over WeChat — the plan's
  «Agent uchun Excel» (`wms/documents/agent-xlsx.ts` `buildAgentXlsx`, `/api/plans/[id]/xlsx`) and the truck's
  customs papers from the Bojxona tab (invoice `ved-xlsx.ts`, packing list with photos `packing-photos-xlsx.ts`,
  plain packing list `ved-xlsx.ts`; «📤 Agentga yuborildi» = `batches.sent_to_agent_at`).
- A per-prixod fact on the card has a template: «Yuk turi» (0135 `receipt_load_mode`, `wms/ftl/door.ts`,
  `receipts/[id]/load-mode-block.tsx`) — a SIDE table (#1381: ~45 whole-row reads of `receipts` would answer 42703
  one migration behind), a branded door, a server-computed view, `router.refresh()` after the press.
- The plan editor, /stock and the truck's «Ichidagilar» already draw per-lot chips (QR-siz `QrlessChip`, the check
  `LotCheckChip`); the plan VIEW draws none (`planLinesView` returns names only).
- «Which truck leaves a China warehouse» = the ORIGIN warehouse's country is CN (`warehouses.country`,
  `countryKey`); never `batches.type` (two writers that disagree, `batches/internal.ts:20-24`).
- Before departure the truck's cargo is the LIVE POINTER (`boxes.current_batch_id`; plan approval reserves cartons
  onto it as `planned`); after, the riders.
- A seller hears about a prixod's deal ONCE — «Prixod keldi» (`receipt-arrival.ts`, `dealState`
  none|attachable|unpriced|priced decided in the confirm tx by `receiptDealInTx`); nothing re-warns; no list of a
  seller's deal-less cargo exists (the deal card's `unlinkedReceipts` is per client and uses the raw column — it
  disagrees with `ownDealOf`).
- «priced» today = `deals.quoted_amount IS NOT NULL` — a hand-typed price satisfies it; it does not say «through a
  calculation».
- A calc request hangs on a DEAL or a LEAD only (`calc_requests_entity_check`); it never names a prixod, and the
  seal's auto-link (`calc/link.ts` `stampWhere`) needs the prixod confirmed INSIDE the request's
  [requested_at, valid_until] window — a request opened AFTER the arrival never links back by itself; a «Готово»
  answer never links at all (no version).
- The seller's card calc form (`CalcSendForm`) is desktop-only; `submitCalcAction` → `openCalcRequest` (REQUIRED
  `intakeDoor`, caller-minted note id for idempotency) → `queueCalcPrefill` (derived fence: every file calling
  `openCalcRequest(` also calls `queueCalcPrefill(`).
- The closest precedent for «keep warning sellers»: «Olib ketilmagan yuk» (0116) — `/my-clients/olib-ketilmagan`,
  the home row `sales-flow-uncollected`, the morning `CargoWaiting` (`calls` mute group), a claim table, an office
  section on the 09:00 svodka.

## 2. Part 1 — 🧾 Tax refund

### 2.1 The fact

`receipt_tax_refund (receipt_id PK → receipts ON DELETE CASCADE, set_by → users SET NULL, set_at)` — a row =
this prixod is tax refund; no row = it is not. Unticking DELETES the row (the History keeps who and when). A side
table (#1381), declared in drizzle (only its own readers name it), every reader behind `taxRefundReady()` (a
`to_regclass` probe of its OWN, remembered once true — 0144's lesson: never fold a new table into an older flag).

ONE SQL sentence: `taxRefundSql(receiptIdExpr)` = `EXISTS (SELECT 1 FROM receipt_tax_refund t WHERE t.receipt_id =
<expr>)`, in `wms/receipts/tax-refund-sql.ts` (pure of drizzle tables beyond the fragment, so the readers in
`planning/`, `documents/`, `scanning/` and `batches/` can import it). A voided prixod's row may stand (CASCADE only on
delete); readers that list cargo already exclude voided prixods / void boxes, so the row is harmless — stated.

### 2.2 Who may set it (his 2b)

Pure door `mayMarkTaxRefund(actor, facts)` in `wms/receipts/tax-refund-door.ts`:
- **the office** — UNSCOPED `plans.manage` (the logist; admin/super_admin hold everything) OR `ved.docs` (the VED);
- **the prixod's own seller** — `mayRefileReceipt`'s «his» (the client's manager | the stamped seller | the owner of
  the deal it stands on, `ownDealOf`), holding `crm.leads`;
- never a warehouse-scoped person (his 2b — «skladchi qo'ymaydi»), even one who holds `plans.manage`;
- a confirmed, non-voided prixod only.
Both directions (tick and untick) through the same door. The service re-derives the facts server-side (#514).

### 2.3 The writer

`setTaxRefund(receiptId, on: boolean, ctx, door)` — ONE writer (`wms/receipts/tax-refund.ts`): the prixod row `FOR
SHARE` (raw, alone — #1585), then INSERT … ON CONFLICT DO NOTHING / DELETE; an audit row on entity `receipt`, key
`taxRefund`, before/after booleans; idempotent (pressing ✔ on a ticked prixod changes nothing and writes no audit).
`AUDIT_FIELD_LABELS.taxRefund` ×4.

### 2.4 Where it is set and seen

| Surface | What |
|---|---|
| Prixod card, the ties card (right stack, under «Yuk turi») | cell «Tax refund»: chip «🧾 Tax refund» or «yo'q»; a toggle for door holders; others see the chip only when ticked |
| /receipts list | 🧾 chip on the row |
| /stock | 🧾 chip in the code cell (a SIBLING of the code link); filter «🧾 Tax refund» (`?tr=1`); XLSX column «Tax refund», export-always (the lotCheck precedent) |
| Plan editor (`/plans/new`) | chip on each lot row (and a crate row carrying a TR lot), from `plannableStock` AND `roadStock`; render-only filter |
| Plan view (`/plans/[id]`) | chip on each line (`planLinesView` grows the flag) |
| **Agent uchun Excel** | a column «退税 / Tax refund» (✔) after «arrivedAt», BEFORE the photos (so the tests that read cols 1-6 and the arrival stay put; `PHOTO_START_COL` moves), and the TR rows filled yellow |
| VED invoice + plain packing list + packing with photos (6b) | the same column «退税 / Tax refund» + yellow; **an invoice position never merges a TR row with an ordinary one** (TR joins the merge key, the customs-scope precedent: rows of different answers never share a position) |
| Loading screen | chip on the lot row (snapshot field optional — the SW caches old snapshots) |
| Truck card «Ichidagilar» | chip on the lot row |
| Truck card todo (before departure, origin CN) | red line «🧾 Bu mashinada N ta tax refund prixod: GS777, GS801… — hujjatlari tayyormi?» |
| «Jo‘natish» confirm (origin CN) | the confirm text grows the same sentence when N > 0 |
| History | «Tax refund: yo'q → ha» |
| Customer cabinet, client bot answer, customer pushes | **never** |

### 2.5 The reminder (3a, 4a, 5b)

A SWEEP, not a hook in every writer: cargo reaches a truck through plan approval, the quick truck's scans, the
office count-load, a reroute… and a prixod can be ticked AFTER its truck was planned. One reader catches every path.

- Every 10 minutes: trucks with status `forming`/`loading`, ORIGIN warehouse country CN, carrying (live pointer)
  cartons of TR prixods that this truck has not yet announced — claim `tax_refund_alerts (batch_id, receipt_id)` PK,
  INSERT … ON CONFLICT DO NOTHING RETURNING, on the POOL, claim before send (#599).
- One message per truck per sweep: «🧾 Tax refund — KA-045 (Ivu → Qashqar): GS777 · Kurtka · 3 kor., GS801 · …
  Hujjatlari tayyormi?» to: `logistsForTruck(origin, dest)` ∪ `ved.docs` holders; and to each prixod's CLIENT SELLER
  a message naming only HIS prixods (5b). Type `TaxRefundTruck`, mute group `alerts` (a newcomer — never a FOUNDER).
- A prixod ticked after the truck departed is not announced (the truck left China already) — the sweep looks only at
  forming/loading trucks.
- The truck card's todo and the depart confirm read the SAME count (`taxRefundAboard(batchId)`, one function).

## 3. Part 2 — bitimsiz / hisobsiz yuk

### 3.1 The sentence (ONE home: `wms/receipts/calc-state.ts`)

Which prixods: confirmed, not voided, with ≥1 carton still live (`in_stock | planned | loading | in_transit |
ready_for_pickup`) — 10a: anywhere, until handed over; 11a: no date floor.

State, in this order:
1. `no_client` — unclaimed cargo (`client_id IS NULL`) — office list only (14a);
2. `no_deal` — `ownDealOf` is null (no deal, or a deal of ANOTHER client left by a correction);
3. `ok` — the own deal carries a calculation's price: EXISTS a `calc_requests` row on that deal that is SEALED
   (`current_version_no > 0`) or ANSWERED («Готово»: `completed_via = 'task' AND answer_amount IS NOT NULL`) — 9a.
   Not listed;
4. `in_calc` — the own deal has an OPEN request (`openRequests`) — ⏳ listed, never nagged in Telegram;
5. `no_calc` — the own deal, no calculation price and none open — ⚠️; the line says whether the deal carries a
   hand-typed price or no price at all.

A SQL form (`calcStateSql`) for the list, the counts and the sweep — one grouped statement, never a per-row
function (#432); `ownDealOf`'s SQL twin `d.client_id = r.client_id` (#128 aliasing).

Whose: the client's CURRENT seller (`clients.sales_manager_id`) — «Prixod keldi»'s rule; a seller sees ONLY his
clients (never what `batches.view` lets him see — seeing is not owning). The office (`clients.manage` or unscoped
`plans.manage`, i.e. the logist/admin; the olib-ketilmagan page's own office test) sees everybody, with a seller
filter and «Sotuvchisiz».

### 3.2 Surfaces

- `/my-clients/bitimsiz` — «Bitimsiz yuklar»: rows = prixods (number, client code + name, goods, warehouse, days
  since arrival, state ❌/⚠️/⏳), seller filter for the office; per row «🔗 Bitimga biriktirish» (the prixod card's
  deal cell, `#bitim`) when the client has an open deal, and «🧮 Hisobga yuborish» for `no_deal`/`no_calc`.
  Gate: `mayOpenMyClients` (crm.leads ∨ clients.manage) — the olib-ketilmagan door.
- Seller home: row `sales-flow-bitimsiz` «Bitimsiz yuk — N prixod» (counts `no_deal` + `no_calc`).
- The 09:00 svodka (office): one section line «Bitimsiz yuk: N prixod (sotuvchisiz M, mijozsiz K)».
- Morning Telegram (12a): 09:05 Tashkent, per seller with ≥1 `no_deal`/`no_calc` prixod, ONE message: the count +
  up to 20 lines + the list link; claim `cargo_calc_alerts (user_id, day)` per seller per Tashkent day, on the pool,
  each seller in his own try/catch (the CargoWaiting shape). Type `CargoNoCalc`, mute group `calls` (beside
  `CargoWaiting` — a newcomer, never a founder).
- «Prixod keldi»: a third button «🧮 Hisobga yuborish» — a URL button to `/receipts/<id>/hisob` (no callback: nothing
  for `parseCallback` to miss, #939) — when the payload's `dealState` is none/attachable/unpriced, or priced with a
  new payload flag `calcPriced: false` computed in the confirm tx; a row without the flag (written before the
  deploy) renders exactly as it did (#688).
- Prixod card: the deal cell names the state («⚠️ narx hisob-kitobsiz» / «⏳ VEDda hisoblanmoqda») and links
  «🧮 Hisobga yuborish» for whoever the send door admits.

### 3.3 «🧮 Hisobga yuborish» (`/receipts/[id]/hisob`)

A page (works on a phone — 16 px inputs, one column), door = the office (unscoped `plans.manage` | `ved.docs` |
`clients.manage`) or the prixod's own seller (`mayRefileReceipt`'s «his») holding `crm.leads`; a confirmed
non-voided prixod WITH a client.

Shows the prixod: client, goods (the tarkib's lines when one stands — names, pieces, kg, m³; else each lot's name
with its cartons, kg, m³), Σ cartons / kg / m³, warehouse.

Asks: the section (rastamojka / yo'lkira / podklyuch — chips), the destination city for yo'lkira/podklyuch (default
«Toshkent»), the deal (13a: the prixod's own deal when it stands on one — fixed; else the client's OPEN deals + «Yangi
bitim»; no open deal → «Yangi bitim ochiladi», no choice), an optional note.

The press (server action, everything re-derived):
1. the deal: the own deal / the chosen one (must be the client's own and open) / a NEW deal born with the prixod
   (`createDeal` owned like the bot's coded landing, `calcDealOwnerFor`);
2. the prixod onto that deal through `linkReceipt` (outside any transaction, #714; its refusals — `upsale_paid`,
   `client_mismatch` — in words); skipped when it is already there;
3. `openCalcRequest` on the deal: `source: 'card'`, `intakeDoor: null`, the section, from = the prixod warehouse's
   city, to = the city, `weightKg` = Σ lot kg (BRUTTO — never posted as line weights, MR-7), `volumeM3` = Σ m³,
   items = the tarkib lines (name + pieces) or one per lot (name, no quantity — a carton count is never pieces), the
   note = «Prixod <number>dan: <goods> · N kor. · X kg · Y m³» + the seller's text, its id minted by the page (a twin
   press answers `existing`); then `queueCalcPrefill`;
4. `calc_request_receipts (request_id, receipt_id, sent_by, sent_at)` — the prixod this request was SENT FROM;
5. back to the prixod card with «✅ VEDga yuborildi».

Refusals in words: `too_many_open` (the 20 cap), `lead_closed` n/a, `not_your_cargo`, `no_client`, `voided`,
`deal_not_open`, `deal_changed` (the deal list the page drew moved — `dealsSeen`), linkReceipt's own.

**Link back (the promise «prixod shu hisobga o'zi bog'lanadi»)**: when the request is SEALED, `stampCalcLinksTx`
also stamps the prixods named by `calc_request_receipts` for that request, regardless of the confirm-date window
(the window exists to GUESS which arrival a quote priced; here a person said it) — as `auto`, so the VED's existing
«Bu prixodlar hisobingizga tegishlimi?» (link-ask) asks the sealer to ✅ it, and E1 still scores nobody on a guess.
An answer («Готово») has no version, so nothing is stamped; the warning still goes away because the deal now carries
an answer (§3.1 state `ok`).

## 4. The migration — 0153 `taxrefund_bitimsiz` (`when` …132, ledger 154)

```
receipt_tax_refund   (receipt_id PK → receipts CASCADE, set_by → users SET NULL, set_at timestamptz now())
tax_refund_alerts    (batch_id → batches CASCADE, receipt_id → receipts CASCADE, sent_at, PK (batch_id, receipt_id))
calc_request_receipts(request_id → calc_requests CASCADE, receipt_id → receipts CASCADE, sent_by → users SET NULL,
                      sent_at, PK (request_id, receipt_id)), index on receipt_id
cargo_calc_alerts    (user_id → users CASCADE, day date, sent_at, count int, PK (user_id, day))
```
All additive; nothing backfilled (absence = not TR / never announced / never sent / never told). `gsr_ai_reader`
granted NOTHING (stated). Every reader behind its probe; a half-applied deploy draws no chip, no list, no button.

## 5. Build

Kernel (the lead): the migration + schema + probes + `taxRefundSql` + `calcStateSql` skeleton + mute-group entries.
Then packages in worktrees: **P1a** the TR mark (door, writer, card cell, /receipts, /stock + XLSX, plan editor +
view, loading screen, Ichidagilar), **P1b** the TR documents (agent Excel, invoice, both packing lists) + the
reminder (sweep, todo, depart confirm), **P2** bitimsiz (sentence, list, home row, svodka line, morning sweep,
«Prixod keldi» button, the send page + action, the link-back on seal). Judged before code, reviewed as built, gates
in CI's order.

## J. As judged (2026-12-03) — BINDING, overrides §2-§5

Six lenses (regression, doors, scope/sentence, tax refund, owner, link) → 71 objections → two verifiers each
(upheld / partial / refuted): **11 blockers, 49 defects, 11 nits; 0 refuted by both.** Where two verifiers'
fixes pulled apart, the choice and its reason are written here. Finding ids in brackets.

### J0. What changes for him — the ⚠ items told in the result message

1. The TR rows on the papers are **light GREEN, not yellow**: yellow (FFF2CC) already means «Расчётно / Estimate» on
   all four papers, and the agent would read a TR row as an estimate (REG-7, TR-R4, OWN-6).
2. The truck card line is the house's **amber warning**, not red (red = refused/broken) (OWN-10).
3. «Hisobga yuborish» is called **«🧮 Hisoblatishga yuborish»** (Telegram button: «🧮 Hisoblatish») — the bot's own
   word; «Hisobdan chiqarish» (write-off) sits on the same card (OWN-9).
4. **The VED does not get the 🧮 button** — it OPENS A DEAL, and his 17a gave a deal's birth and terms to the seller.
   The VED ticks Tax refund and RECEIVES the job (DOOR-1, OWN-1, DOOR-4).
5. When the logist/admin sends a SELLER's prixod, **the new deal is the seller's**, not the presser's — so the
   seller hears «Hisob tayyor» and the board stays his (DOOR-2, DOOR-5).
6. A deal-less prixod whose client ALREADY has a calculation on another open deal (or lead) reads «🔗 hisob
   bor — biriktiring», not «🧮» — a second VED job for one cargo is the duplicate his rota pays for (SENT-1, SENT-10).
7. The office line on the 09:00 svodka **never sends the svodka by itself** (it is practically never zero) (SENT-7).
8. A TR change on a truck whose papers already went to the agent **is allowed** (no refusal) — the card says so
   before the press and the VED + logists get a Telegram (TR-R10, DOOR-4).
9. Tax refund messages get **their own box on /profile** («Tax refund»), quiet at night; the morning «bitimsiz» list
   sits in the existing «morning calls» box (TR-R1, REG-10, OWN-7).

### J1. Probes — where each new-table reader asks, and what «behind» does (REG-1, DOOR-9)

ONE probe module `wms/receipts/taxrefund-ready.ts` (the lotChecksReady shape — one catalog statement, each answer
remembered once true, «no» asked again every call): `taxRefundReady()` (receipt_tax_refund + tax_refund_alerts) and
`sentFromReady()` (calc_request_receipts + cargo_calc_alerts). Both are POOLED; **neither is ever called inside a
transaction** (tx-pool fence).
- `sealCalc` mints a branded `SentFromOn` on the pool in its pre-transaction section (the `planRoadReady`/`RoadOn`
  shape) and hands it to `stampSentFromTx` as a REQUIRED argument; «absent» = the clause is skipped and the seal is
  today's seal. Pinned by a source-shape test (probe < `db.transaction(` < the statement naming the table) and an
  integration test that pretends «behind» and seals.
- `openCalcRequest` gets an OPTIONAL `sentFromReceiptId` (J8); when present it asks `sentFromReady()` BEFORE its
  transaction (the `intakeDoor` probe's place) and writes the row INSIDE it; «behind» = the row is not written and
  the caller is told (`sentFromWritten: false`).
- `setTaxRefund` asks `taxRefundReady()` before its transaction → `server_behind` in words; the action keeps
  `isServerBehind` in its catch (#472).
- The send action asks `sentFromReady()` FIRST, before anything is minted → `server_behind`.
- Every surface that would DRAW a new door (the card cell, the 🧮 link, the list, the «Prixod keldi» flag, the home
  rows) asks the probe; `calcStateSql` (old tables only, J4) does not need one, but the 🧮 it would offer does.

### J2. Tax refund — the fact and its sentence (TR-R2, TR-R12a)

- `taxRefundSql(receiptIdExpr)` = EXISTS over `receipt_tax_refund` JOINed to `receipts` with **`voided_at IS NULL`**
  (a voided prixod draws no chip; its row may stand, harmless).
- In a statement grouped per LOT, pass **`receipt_lots.receipt_id`** (functionally dependent on the grouped PK) —
  never `receipts.id` (42803 in every grouped reader: the Ostatka XLSX, `plannableStock`, `roadStock`, crates,
  packing-with-photos). Crates: an aggregate `count(DISTINCT lot) FILTER (WHERE tr) AS lots_tax_refund`. One
  integration test RUNS the XLSX route, `plannableStock` (with a crate) and `roadStock` with a TR prixod present.
- `taxRefundOnTruckSql(batchesExpr)` — ONE fragment for «TR prixods on these trucks»: DISTINCT (batch_id,
  receipt_id) over `riderRowsSql({ batches })` → boxes → receipt_lots → receipts, with `taxRefundSql`. Before
  departure the riders ARE the live pointer minus void (planned included); after, the rides. Named «OnTruck», never
  «Aboard»: `aboardFilter` leaves reserved cartons out and would read 0 on an approved, unscanned truck (TR-R7). The
  sweep, the truck card and the depart confirm read it; a fence refuses `aboardFilter` in those files.

### J3. Tax refund — the door, the writer, the card (DOOR-5, UI-1, OWN-8, AUDIT-1, REG-13a, OWN-11c)

- `isHisPrixod(actorId, facts: RefileFacts)` is EXPORTED from `deals/door.ts` (the three-clause «his» that
  `mayRefileReceipt` holds) and `mayRefileReceipt` calls it — one «his».
- `mayMarkTaxRefund(actor, facts)` = `!warehouseScoped && (mayOpenBatchVed(perms) || (perms.has('crm.leads') &&
  isHisPrixod(...)))` AND a confirmed, non-voided prixod. Not `mayRefileReceipt` itself: it lets every
  `crm.leads.view_all` holder in. A unit test walks every SEEDED role (the FTL door's test). Stated: a
  warehouse-scoped logist hears the Telegram (logistsForTruck) and cannot tick — his 2b.
- The writer stores `before/after: { taxRefund: null | '🧾' }` (History prints «— → 🧾»); `AUDIT_FIELD_LABELS.taxRefund`
  ×4 («Tax refund»).
- Card: `showTaxRefundRow = mayMarkTaxRefund`; the cell goes LAST in the right stack (after «Zavod reysi»),
  `tiesRight ||= showTaxRefundRow` — the VED's «Bitim | Zavod reysi» row stays aligned. Everybody else gets a
  HEADER chip `receipt-tr-chip` beside `receipt-ftl-chip` when `!showTaxRefundRow && ticked` (a warehouse operator
  has no ties card at all). Untick: `window.confirm` naming the truck when the prixod has cartons on a forming/loading
  CN-origin truck. A source-shape check pins the cell as the right stack's last slot and the chip's condition.
- **Papers already sent (TR-R10 better, DOOR-4 refused):** TR stays LIVE — like names, TNVED and the customs scope;
  NOT frozen, NOT in `paperStamp` (the stamp hashes what the tick freezes; TR is not frozen). While the prixod's
  cartons ride a truck with `sent_to_agent_at` set, the cell says before AND after the press «KA-045 hujjatlari
  agentga yuborilgan (dd.mm) — belgi qayta yuklab olinadigan invoys/packing listni o‘zgartiradi, agentga qayta
  yuboring», and after commit one `TaxRefundTruck` message (kind «after papers», both directions) goes to that
  truck's logists + VED (J6 recipients).

### J4. Tax refund — screens (REG-13b/c, TR-R8, TR-R12b, OWN-11b)

- /stock: `readTaxRefundFilter` in `stock-filter.ts` (anything but '1' dropped; dropped when not ready) read by the
  page AND the XLSX route; carried by `sortParams`, a hidden input in 🔍 (#171), `exportQuery`, the rows WHERE and
  the totals statement; recorded in the export audit's `after`; `stock-filter-wire` extended. The XLSX column is
  optional on the line type and sits inside `SHEET_COLUMNS` before the 📷 block.
- Plan editor: ONE `shown(row) = tek ∧ tr` over lots and crates; `hiddenPicked` computed whenever ANY filter is on
  and its sentence drawn outside the checks block (a filter must never hide a ticked row silently).
- Loading snapshot: ONE top-level optional `taxRefundLots?: string[]` (lot ids) — never a per-carton field (round
  110's bytes); the chip on its own line (the first row line is full at 360 px).
- Board cards, the staff bot's GS777 lookup: **not built**, stated.

### J5. Tax refund — the papers (REG-7, REG-8, TR-R3, TR-R4, TR-R5, OWN-6)

- Colour: `TAX_REFUND_FILL` = light green FFE2EFDA, one constant beside `ESTIMATE_FILL`, on the TR cell and the
  code/marking cell ONLY — **never the product cell** (its fill stays the estimate's alone). A test: an exact TR
  row's product cell has no solid fill; an estimated TR row keeps `ESTIMATE_FILL`.
- Header in DOC (the one home of the papers' bilingual words): agent file «退税 / Tax refund»; customs papers
  «Возврат НДС (退税) / Tax refund».
- Positions: **agent file** after arrivedAt, before the photos; **packing with photos** BEFORE «Партия прихода» (the
  owner's 08-07 rule: the date sits right before the photos); **invoice** appended as column L after «Сумма» (A-K,
  `J*F`, the four SUMs unchanged); **plain packing list** appended at the end. `PHOTO_START_COL` DERIVED from the
  columns list in both photo builders; header-index tests pin «photo column = 1 + the TR column» and «date next to
  the photos».
- Invoice merge: `taxRefund: boolean` REQUIRED on `InvoiceSourceRow` (the test builder gains one line; typecheck
  names every literal), set on both push sites; in the automatic key, in `groupOf`, and in `groupSig` **only when
  true** (`\u0001\u0003tr` appended) — every non-TR signature and every remembered `?merge=` answer is
  byte-identical. On `InvoicePosition` and `InvoiceMergeGroup`; the dialog draws «🧾 Tax refund» beside the code
  (×4). Never folded into `scope` (the customs note keys on that). Unit tests: TR + plain same code/name → two
  positions, no group; two TR names → a TR group with a different key, `merge=all` never mixes; a non-TR model's
  keys and fp identical before/after. Red-proven by taking TR out of `groupOf`, then out of the sig.
- `readInvoiceSheet` (the tests' header reader) gains `taxRefund`.

### J6. Tax refund — the reminder (TR-R1, TR-R6, TR-R7, TR-R9, TR-R11, OWN-7, OWN-10, REG-10, REG-11, REG-12)

- Window: trucks with ORIGIN country CN and status `forming`/`loading`, **or `in_transit` with
  `sent_to_agent_at IS NULL`** (the papers' real window — Yiwu→Kashgar is inside China for days; a quick truck can
  load and leave between two sweeps), membership = `taxRefundOnTruckSql`.
- `tax_refund_alerts (batch_id, receipt_id, stage)`, stage `'loading' | 'departed'`, PK all three; claim before send
  (#599). Stage `loading` = the sweep's heads-up (one message per truck per sweep); stage `departed` = **post-commit
  in `departBatch`** (beside `notifyFtlSuspected`, its own catch, never delaying or refusing the departure — 4a):
  «🧾 KA-045 jo‘nadi — ichida N ta tax refund prixod: GS777, … Agentga hujjatlar yuborildimi?» to the logists + VED,
  whoever pressed.
- Recipients: `logistsForTruck(origin, dest)` ∪ `vedRotaPool()` (the VED by role + any owner-invented `ved.docs`
  role, WITHOUT plain admins — `usersWithPermission('ved.docs')` would wake every admin for every truck); plus each
  prixod's CLIENT SELLER with HIS prixods only (a seller already in the office set gets the full message once); no
  admin fallback.
- Type `TaxRefundTruck` in **its own mute group `taxRefund`**, born whole (`FOUNDERS.taxRefund =
  ['TaxRefundTruck']`), a /profile box for everyone (`mute_taxRefund`), label ×4; every `Record<MuteGroup, boolean>`
  literal in the tests grows. Pinned: a list muting every OTHER group (alerts, calls…) leaves it heard; its own box
  and «all» mute it; it is in no FOUNDERS of another group; the sweep file carries the sender literal. And in
  `NIGHT_SILENT_TYPES` — the sweep runs round the clock (a truck loaded before 08:00 must still be told), the ring
  waits for the morning.
- `sweepTaxRefundTrucks({ now: Date; batchIds?: string[] })` — the test seam (#713/#730); a named entry in
  `WORKER_REGISTRATIONS`, `*/10 * * * *`.
- Truck card (forming/loading, origin CN), both reading `taxRefundOnTruck(batchId) → { count, codes }`:
  (a) a TODO chip in the strip's own shape `{ tab, label: '🧾 Tax refund', count, testid: 'batch-todo-tax-refund' }`
  whose gate is exactly the door of the tab it links to (truck-card.test's rule — the Bojxona tab); (b) a warn panel
  `batch-tax-refund` above BatchActions in the `batch-road-owed` style, door `mayOpenBatchVed ∨ canDepart`:
  «🧾 Bu mashinada {n} ta tax refund prixod: {codes} — hujjatlari tayyormi?», codes cut at five + «+N» by one pure
  formatter. The depart `window.confirm` appends that sentence from a BatchActions prop; `departBatchAction` takes
  `taxRefundSeen` and, when the server's count is higher, answers once with the fresh sentence so the client asks
  again — a second confirm, never a refusal (4a). A short-load that takes the cartons off reads 0 and the claim stays
  (a Telegram already sent is not taken back — stated).

### J7. Bitimsiz — the sentence (REG-4, SENT-1, SENT-2, SENT-3, SENT-4, SENT-5, SENT-7, SENT-10)

`calcStateSql(opts: { sentFrom: boolean; leadAbout: boolean })` in `wms/receipts/calc-state.ts` — one grouped
statement, every reference on an alias (`r` receipt, `d` deal, `cr` calc_requests), the receipt as a ROW reference
(ved-work.ts style, #128); both options REQUIRED (each a probe the caller asked before).

- Which prixods: confirmed, `voided_at IS NULL`, `client_id IS NOT NULL`, ≥1 carton in `CLIENT_ACTIVE_STATUSES`
  (imported, never a literal list). **`no_client` is gone** — unclaimed cargo already has its home
  (`unclaimedReport`, «❓ Egasiz yuk» on the same svodka); the office list links /reports/unclaimed instead (14a).
- The own deal: `d.id = r.deal_id AND d.client_id = r.client_id` (the `ownDealOf` twin), named in ONE exported
  function in `receipts/deal-state.ts` with a test pinning it against `ownDealOf`.
- States, in order: `no_deal` · `in_calc` (an open request on the own deal — `openRequestSql('cr')`, a NEW
  alias-taking helper beside `openRequests` in calc/service.ts, built from the schema's column name, with a unit test
  rendering both through `PgDialect` and asserting they differ only by the qualifier; an open correction shows ⏳) ·
  `ok` · `no_calc`.
- `ok` = **the deal's CURRENT price came from a VED calculation** (said to him in those words):
  (i) the card's number IS its writer's — `cardWrittenByCalcSql(dealAlias)`, the SQL twin of `quoteWriterFor` +
  `writerWroteCard` (the newer of the deal's newest seal by `sealed_at` — standing or not — and its newest released
  offer; compared with `quoted_amount` to the half-cent), placed beside `writerWroteCard` with an integration test
  pinning the two on literal fixtures; OR (ii) an answer on the deal nobody superseded — `isAnswerSql('cr') AND
  NOT EXISTS (… supersedes_request_id = cr.id)` (an answer never writes the card; a $0/NaN pre-0093 «Готово» is NOT a
  price: `isAnswerSql`, imported — `calc-credit-fence` stays unchanged); OR (iii) (`sentFrom` only) a request this
  prixod was SENT to is sealed or answered. Literal fixtures: sealed + untouched → ok; correction handed back,
  untouched → ok; then hand-typed → ⚠️; answer only, typed price → ok; $0 answer → ⚠️; open correction → ⏳; offer
  released → ok; sent and answered 40 days later → ok.
- `no_calc` carries `typed: boolean` (`quoted_amount IS NOT NULL`) for its line: «narx qo‘lda yozilgan» / «narx yo‘q».
- Context column `elsewhere` (same statement, LATERAL, never a per-row call): the client's newest calc request
  standing on ANOTHER open deal of the client, or on an OPEN lead (`leads.client_id`, and `lead_about_client` only
  when `leadAbout`), with its state (⏳ open / ✔ sealed-or-answered), card kind/id/code and owner name — **never a
  figure** (law 4). A `no_deal` row with `elsewhere` reads «⏳/✔ Hisob B-… bitimida — 🔗 shu bitimga ulang» (or the
  lead's words, the lead a link only where `mayOpenLeadSql` admits); counted under «biriktiring», never nagged as
  «yuboring». An own deal in `no_calc` with a sibling's calc stays ⚠️ (a different deal is a different sale) and may
  print the sibling as an informational line.

### J8. Bitimsiz — whose, and the surfaces (SCOPE-1, SCOPE-2, SENT-6, SENT-7, SENT-8, SENT-9, SENT-11, SENT-12, REG-9, OWN-3, OWN-4, OWN-9)

- **Whose = `uncollectedScope(actor)` verbatim** (seesAllClients = `clients.manage ∨ crm.leads.view_all`, own
  clients otherwise, inside `warehouseScope`) for the list, the counts and the filter; page gate `mayOpenMyClients`;
  `?sotuvchi=` honoured only when seesAll (#514). «Sotuvchisiz» = `sales_manager_id IS NULL` OR the seller fails
  `canLogInSql()` (the house's «nobody there to hear it»).
- Title everywhere: **«Bitimsiz / hisobsiz yuk»**, count «❌ N · ⚠️ M» (⏳ listed, not counted). Row link «🔗 Bitim
  biriktirish» (attachDealButton's own words), shown only when `receiptDealInTx`'s attachable sentence (exported)
  holds — never «has an open deal» (every round-111 client has an empty shell). Goods: `lotGoodsKindsSql` («first
  +N»), the field named `goods`.
- Workspace tab in rbac/workspaces.ts beside «uncollected» (`need: [['crm.leads','clients.manage']]`), GATES entry.
- Seller home row `sales-flow-bitimsiz`: the viewer's OWN clients only, linked like `myUncollectedHref`
  (`?sotuvchi=<self>` for a seesAll viewer). Logist home row `logist-flow-bitimsiz`: the «Sotuvchisiz» bucket.
- 09:00 svodka: «Bitimsiz / hisobsiz yuk: ❌ N · ⚠️ M (sotuvchisiz K)», placed BEFORE the waiting section (whose link
  must stay last), no link of its own, and it does NOT count toward the svodka's empty check.
- Morning Telegram: `sweepCargoNoCalc({ asOf: Date; clientIds?: string[] })`, `asOf` REQUIRED (claim day =
  `tashkentDay(asOf)`, `sent_at` bound from it), cron `'5 4 * * *'` («09:05 Asia/Tashkent = 04:05 UTC») named in
  `WORKER_REGISTRATIONS`; one message per seller (❌/⚠️ only; `SELLER_LINES` imported), each seller in his own
  try/catch rethrowing `isServerBehind`; the probe first. Type `CargoNoCalc` in `calls` beside CargoWaiting (a
  newcomer — the box label grows ×4 to name it), pinned beside CargoWaiting's block. Every integration file mints its
  own sellers or sweeps a private day.
- Office/svodka reads go through `withoutJit` with a budget (a miss = no number, plain link); seller reads start
  from `clients.sales_manager_id`. Not measured on his data here (no copy) — stated.
- «Prixod keldi»: `receiptDealInTx` computes the §J7 state on its tx (`sentFrom: false` — a just-confirmed prixod
  was sent nowhere; `leadAbout` asked before the confirm's tx) and BOTH doors (confirm and the claim door) write
  payload `calcState` (+ `calcDealCode` for `elsewhere`). A row WITHOUT the field keeps today's keyboard exactly
  (#688 — queued pre-deploy rows too). The 🧮 row — Uzbek constant «🧮 Hisoblatish», its own row after 📎, a URL
  to `/receipts/<id>/hisob` — only for `no_deal` without `elsewhere` and `no_calc`, and only when
  `httpsOrigin(APP_URL)` is set (exported from staff-html.ts, reused by `dayButtons`). One `dealLine` sentence per
  state. The send path's BUTTON_REFUSAL retry resends the CALLBACK rows only and appends every dropped URL to the
  text — so a refused keyboard keeps 📎 and loses no link (closes the same hole for `dayButtons`). Tests per state +
  http/https + old row + the refusal path.
- Card deal cell, G.H order amended: value line → [void] → select/save → foreign sentence → **the state line**
  (no_calc / in_calc / elsewhere) → «+ Yangi bitim ochish» → **«🧮 Hisoblatishga yuborish»** + one muted line
  («bitim o‘zi ochiladi va VEDga ketadi» / «bitimni tanlaysiz, so‘rov VEDga ketadi») → compensation → error;
  `receipt-files-wire`'s order fence extended. The state words carry no figure, so they draw for the VED too.
- `/hisoblash/[id]` head: «📦 Prixod R-… →» from `calc_request_receipts` (behind its probe) (OWN-12).

### J9. «🧮 Hisoblatishga yuborish» — door, order, owner, deal, items (REG-3, REG-5, REG-6, DOOR-1…11, LAW4-1, OWN-1, OWN-2, OWN-5, OWN-11a)

- **Door** `mayHisoblatish` in deals/door.ts = `mayEditDealTerms(perms) && !warehouseScoped && refileOk` where
  refileOk = `mayRefileReceipt(perms, actor, facts, target)` (target undefined for a new deal, the deal for a chosen
  one) — the two existing rules composed, no new office set (#513). The VED and the warehouse see the list and get no
  🧮. The page, the list, the card link and the action ask the SAME function; `refile-door-wire` derives every
  `src/app` caller of `createDeal(` / `linkReceipt(` and demands ask-and-obey (a fourth door cannot arrive unfenced).
- **Owner** `hisobDealOwner(viaOwn, presserId, clientSeller)` (pure): the presser passed as the prixod's OWN seller →
  he owns it; through the office branch → the client's seller if he can log in, else the presser (he holds terms),
  else null; `createDeal(…, { ownerAsGiven: true })`. `requested_by` stays the presser (hand-back task → him, «Hisob
  tayyor» → both; the office's 20-cap is shared — stated). Differs from UCH-BAND Q3 b on purpose (no inquiry reached
  the office; a lead cannot carry a prixod) — said to him (J0.5).
- **Deal choice**, one pure ranking `hisobDealChoices(deals, ownDeal)`: a deal whose state is ok/in_calc is NEVER
  offered for a new job — it is offered as «🔗 Faqat biriktirish» (`linkReceipt` only, no request); an empty SHELL
  (open, no quote, no lines, no other prixod, no request) is THE deal to use — only shells → the newest is taken
  without asking (13a), shells beside real deals → preselected; «Yangi bitim» never mints a second deal beside an
  untouched shell; the prixod's own deal when closed → `deal_not_open` in words. The `dealsSeen` digest carries each
  deal's id AND state (a deal sealed meanwhile → `deal_changed`).
- **Law 4**: every deal the page draws is projected to `{ id, code, title, cargo }` after `withCargo`, before any
  client component (the own deal included); no `/api/deals/open` from the browser; the fence extended to the page.
- **The press**, everything re-derived, in this order:
  (0) `sentFromReady()`; then on the pool, BEFORE anything is written: `calcOpenRefusal(actor, items)`,
  `bornWithRefusal` (new deal), `refileRefusal(actor, id, target)`, the chosen deal is the client's own and open,
  `deal_has_calc`, **`already_in_calc`** (the own deal holds an open request, or an open request names this prixod
  in `calc_request_receipts`), `section_not_for_uz`; (0b) `rootRequestOfNote(noteId)` / `cardOfNote(noteId)` — a
  hit answers «✅ yuborildi» (a retry or a twin);
  (1) a NEW deal is born WITH its note in ONE transaction (the `landCodedCard` deal branch / `createDealInTx` with an
  id derived from the note id), so the note id is the retry key and a twin cannot mint two deals;
  (2) `linkReceipt(…, ftlDoorFor(actor), { bornWith: true })` for the new deal; `linkReceipt(…, ftlDoorFor(actor))`
  for a chosen one (`ftlDoor` REQUIRED — DOOR-11);
  (3) `const opened = await openCalcRequest(` with the note's id, `sentFromReceiptId` (the row written in ITS
  transaction — J1), and `items: landingItems({ goods, weightKg: Σkg, volumeM3: Σm³, lineWeightsStated: true })`
  INLINE; `if (opened.existing) return` before `queueCalcPrefill`; the file joins calc-r3-kernel's callers list and
  intake-items-wire's named list;
  (4) a receipt-entity audit row `calcSent` (`AUDIT_FIELD_LABELS.calcSent` ×4);
  (5) back to `/receipts/<id>?bitim=1` (a server action's redirect drops `#fragment`), or to the list through a
  validated `?qayt=bitimsiz`; the success line and `requestAsks(opened.id)` (own catch) in the deal cell.
  An `openCalcRequest` refusal after (1)-(2) is a race that remains (stated, as landCodedRequest states it).
- **Items** (one composition reader `wms/receipts/calc-send.ts` — `compositionsFor` + `isStale`; added to
  lot-composition-fence's ALLOWED/MUST with its reason; page and action stay off the list): per LOT — a STANDING
  tarkib gives its lines (name, quantity = pieces when stated, `tnvedCode` = the line's code; never its kg/m³, they
  are brutto shares); any other lot gives one row named by its STORED identity name (`product_name_ru` || zh — the key
  the Bojxona tab's codes are found by), the file classified `own` in lot-name-fence with that reason; a stale tarkib
  is named stale on the page. Display lines use the SHOWN name (`lotGoodsShownSql`).
- For rastamojka/podklyuch, each line card has «dona» (prefilled from pieces) and «sof og‘irlik (netto) kg» (never
  prefilled — nothing stored is netto), 16 px; the page computes the queue's own checklist live (pure
  `lineNeeds`/`missingFields` with `bookLawsFor` over the rows' codes, on the pool) and prints «VED so‘raydi: …»;
  a gap NEVER refuses the send (the card form's convention).
- From/zone (DOOR-8): `fromCity` = the receiving warehouse's NAME (the VED's `guessedZoneFor` hints from it);
  `freightZone` NOT passed (#770(b) — the VED chooses); yo'lkira/podklyuch offered only when the receiving warehouse's
  country is CN, else rastamojka alone (server refuses `section_not_for_uz`); «Qayerga» a visible «Toshkent» default.
- Title: `dealTitleFor(section, goodsNames, { clientCode, at })` (DOOR-11).

### J10. The link back (REG-2, DOOR-2b, LINK-1, DOOR-10)

`stampSentFromTx(tx, sealedRequestId, on: SentFromOn)` in calc/link.ts — its OWN statement, called by `sealCalc` on
`tx` after the version INSERT and the parent's cargo adoption, BEFORE the deals UPDATE (receipts → deals lock order),
**whatever `standingLinkTarget` answers** (a repeat client's deal already holding a sealed request is the normal case).
- Prixods: those named for the sealed request, plus those of each ancestor up the `supersedes_request_id` chain while
  the ancestor has NO version (stop at the first sealed ancestor — its prixods were offered at its own seal; walking
  past re-asks a ❌).
- WHERE: `deal_id` = the request's deal (entity_type deal), `client_id` = that deal's client, confirmed, not voided,
  `calc_link_confirmed_at IS NULL`, and (`calc_request_id IS NULL` OR an unconfirmed `auto` guess — the send is a
  person's word and replaces a window guess; a confirmed or person link is never touched); NO date window.
- SET `calc_request_id = sealedRequestId, calc_link_source = 'auto', calc_link_notified_at = NULL` → the existing
  link-ask asks the sealer; E1 scores nobody on it.
- A «Готово» answer stamps nothing (no version); the §J7 `ok` (iii) clears the warning.
- Integration tests: (a) a deal already holding another standing seal → P links to R; (b) answered parent → recalc →
  seal the child → P links to the child; (c) a client correction between send and seal → not stamped; (d) sealed
  parent, P ❌'d, recalc + seal → not re-stamped; (e) a person link elsewhere stays.

### J11. Migration 0153 as judged

```
receipt_tax_refund    (receipt_id PK → receipts CASCADE, set_by → users SET NULL, set_at timestamptz DEFAULT now())
tax_refund_alerts     (batch_id → batches CASCADE, receipt_id → receipts CASCADE,
                       stage text CHECK IN ('loading','departed'), sent_at, PK (batch_id, receipt_id, stage))
calc_request_receipts (request_id → calc_requests CASCADE, receipt_id → receipts CASCADE, sent_by → users SET NULL,
                       sent_at, PK (request_id, receipt_id)), index on receipt_id
cargo_calc_alerts     (user_id → users CASCADE, day date, sent_at, count int, PK (user_id, day))
```
No backfill; `gsr_ai_reader` granted nothing; the mark never reaches the cabinet, the client bot, customer pushes or
the AI sotuvchi's tools (a source fence names where `taxRefundSql`/`receipt_tax_refund` may appear).

### J12. Tests and e2e (REG-11)

The TR spec and the «Hisoblatishga yuborish» spec each mint their OWN client and prixod (never GS777, never a seeded
deal); the TR spec unticks in a final TEST (not `afterAll`), the send spec closes its request in a final TEST. Sweeps
are tested through their seams (`batchIds`, `clientIds`, a pinned clock). No env off-switch is needed (neither sweep
is folded into a job every e2e minute calls).

### J13. Build as judged

Kernel (the lead): 0153 + schema + the probe module + `taxRefundSql` / `taxRefundOnTruckSql` + `openRequestSql` +
`isHisPrixod` / `mayMarkTaxRefund` / `mayHisoblatish` / `hisobDealOwner` + the full `calcStateSql` with
`cardWrittenByCalcSql` and their tests + the mute group `taxRefund` + night-silent + i18n/audit label keys.
Packages in worktrees on the kernel commit: **P1a** the TR mark on screens (J3, J4); **P1b** the papers and the
reminder (J5, J6); **P2a** bitimsiz surfaces (J8 list, home rows, svodka, morning sweep, «Prixod keldi», card cell
state); **P2b** the send page + action + link back (J9, J10, `/hisoblash/[id]` head).

## K. As built and reviewed (2026-12-04) — overrides §J where it says so

Built as the kernel + P1a/P1b/P2a/P2b of §J13, then reviewed as built by seven lenses with a reproducing skeptic per
finding (30 kept, 0 refuted), the fixes reviewed again, and that review's fixes reviewed by three lenses (10 kept, 4
refuted). Where the build differs from §J (DECISIONS #1863-#1867):

- **J7 states:** a fifth state **`closed`** — the prixod's own deal is won or lost: not warned, listed, nagged or offered
  «🧮» (the press refuses `deal_not_open`, so the first build nagged about a door that only opened onto a refusal).
- **J7 `ok` (ii):** an answer a LATER seal on the same card outranked no longer counts (`answerFloorStandsSql`'s clause).
- **J7 `ok` (iii)** («a request this prixod was SENT to is sealed or answered») is **withdrawn**: it read `ok` on a deal
  the prixod had been re-filed onto, and tied to the own deal it is (i) or (ii).
- **J7 `elsewhere`:** the lead arm is driven from the client (`leads.client_id UNION lead_about_client.client_id`) —
  the OR spelling walked every live lead calculation per prixod (17.5 s → 0.19 s on one fixture).
- **J8 «Prixod keldi»:** `ok` / `closed` on a card with no price keeps «💰 narx qo‘ying».
- **J9:** the page and the press ask `elsewhere` (attach-only, or `calc_elsewhere` for a lead); an open job naming the
  prixod answers `already_in_calc` first, for every pick; the card's muted line is the page's own choice. Both writes
  of the press take ONE client-keyed lock (`calc/sent-lock.ts`): the move holds only from where the press read the
  prixod and never off another deal's open job naming it (`linkReceipt`'s `hisob` guard), and the job asks again under
  the lock — no job names the prixod, it stands on THIS deal, the deal is free, the press's sentence still holds
  (`hisobRecheckRefusal`) (#1867 — a prixod-keyed lock left three races). The page keeps the form mounted at one place
  with the refusal as a prop, so a success may — and does — revalidate the card and the bitimsiz list (#1865, #1867).
- **J3 papers sent:** only trucks whose papers can still change (forming / loading / in_transit) and, on the road, only
  while a carton of the prixod is still aboard.
- **J6:** the «jo‘nadi» count is prixods, not codes; WHO is read before the claim (the sender's own login/mute read
  comes after it, stated); the window read runs JIT off. The stage follows the truck — forming/loading → the heads-up,
  on the road → «jo‘nadi» — and the sweep and the departure share one body, so the sweep is the departure's retry and
  a prixod marked after the truck left is asked about alone (#1867).
