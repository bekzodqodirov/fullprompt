# Tax refund belgisi + bitimsiz/hisobsiz yuk ogohlantirishi

Agreed 2026-12-03. Status: **v1 — DESIGN, before the judge.** §J (after the judge) and every «As built» block
override the sections they sit in.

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
