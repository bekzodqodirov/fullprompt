# Mashina raqami partiya nomi yonida — design v2 (binding) and as built

His words (2026-12-10): «packing list yokida agentga jonatishdaku excellarda partiyani ajratib
korsatiladiku ushanda partiya nomi qoyilyabti ushanda mashina nomeri bolsa hamma joyda iloji
bolsa partiya nomi yonida mashina nomi ham korinsin excelda ham mashina nomerlari korinsin zavod
reyslarida ham hudda shunday».

v1 was judged by four lenses before code (37 findings); v2 absorbs them. A read-only sweep mapped 188 sites that
print a truck's name (Excel, PDF, screens, Telegram, the bot). DECISIONS #1885-#1891 are the record; where they
differ from this text (the «As built» section below), they win.

## K. The kernel — ALREADY BUILT, commit 2f33dcf (do not rewrite it)

- `src/modules/platform/text/truck-name.ts` — `truckName(code, plate)` → «TAS-012 [01A123BC]»;
  `truckNameParts(code, plate)` → {code, plate|null}; `foldPlate`, `plateText`. `plate` is a
  REQUIRED argument (pass null when there is none). SQUARE brackets (round ones collide with the
  route/status/list groups already after codes). Omitted when blank or when the code IS the plate.
- `src/components/truck-name.tsx` — `<TruckName code plate href? lead? className? linkClassName?
  testId? linkTestId?>`: ONE whitespace-nowrap unit, code (Link when href) + muted mono
  « [plate]» span (`data-testid="truck-plate"`). `lead` = text before the code inside the unit
  («, » in a list — the separator rides at the START of the following unit).
- `arrivalLabel` / `arrivalBlockLabel` (documents/arrival-label.ts, arrivals.ts): batch →
  «KAS-012 [01A123BC]», trip → «ZR-00012 [01A123BC] · factory». `ArrivalRow.batchPlate` and the
  batch half of `ArrivalSource`/`LabelSource` carry `plate` (REQUIRED). `LotArrival.codes` stay
  bare codes (keys); `.labels` carry plates; `.sources[i].plate` is there for screens.
- `roadTrucksByLot` (planning/road.ts) returns LABELS (strings) — the agent sheet's «В пути».
- `NowArrivedOn` (client-cargo-fold.ts) carries `plate`.
- `saveVehicleAction` writes a History line on a plate/driver change; `audit.fields.plate|driverName|driverPhone`.

## R. Rules every package obeys

R1. ONE form. Every printed truck name with a plate goes through `truckName` (text) or `<TruckName>`
    (screen). Never hand-build «code · plate», «code (plate)» or «code [plate]».
R2. A CODE STAYS A KEY. A field named `*Code` / `code` / `codes`, a refusal `detail`, a URL param,
    a Map/Set key, a sort key, a lookup arg, an audit value — stays the BARE code. The plate
    travels in its OWN field (`plate`, `batchPlate`, `vehiclePlate`) and `truckName` runs only
    where the text is printed. Never pass a label into something that later looks a truck up.
R3. A NAME AS A NAME stays bare: the rename form's value/confirm/log, former names (card, ⌘K,
    /search, the archive's formerHit, the bot's former/released answers), released/kept numbers
    (NUMBER_KEPT), the truck card's `BatchCodeForm` `code`/`seenCode` props. The plate appears only
    where the CURRENT truck is named.
R4. Plate already printed on its own line/group → LEAVE IT (no plate twice): board cards
    (board-card.tsx), /batches archive row (batches/page.tsx:428), /trucks, /transit truck card,
    /map popup, ⌘K hits, /zavod list row, /zavod/[id] facts, receive incoming trucks & pickup door,
    /arrivals, the Mashina tab panel, silent.ts & queue-alert.ts alarms («YW-042 (plate · driver)»),
    BatchRerouted's «🚛 plate» line, the bot's batch answer «Mashina: plate», manifest's & the
    packing-list draft's title « · plate» (switch those two to `truckName` only if trivially the same
    text — not required), invoice draft C3 (invoice number from the code) and C5 (the plate cell) —
    NEVER touch C3.
R5. NOT CHANGED (stated to him): customer surfaces (client bot «🗄 Tarix», Mini App history —
    `issuedHandovers`/`IssuedLeg` get NO plate key; the staff client card's history legs read the
    plate from the office-side `historyRefs`), the History tab's recorded values, stored business
    text (`client_transactions.void_reason` «ko‘chirildi: A → B» keeps bare codes), the driver app,
    download FILE names, CLI scripts, /map lorry LABELS (both renderers; the popup and the «joyi
    aniq emas» list carry the plate), PlanApproved (no plate can exist at that moment).
R6. Excel: the plate goes INSIDE the existing truck cell (never a new column — positions are read by
    readers and tests). Where a cell can name several trucks or is narrow, make it fit: wrapText +
    vertical top on that cell, and grow the row (agent sheet: add `wrappedLines(arrivalText, 34)`
    into the row's textLines max; Ostatka: widen `batch` to 34 and grow the row); one-truck-per-row
    registers widen the truck column to ~30.
R7. Telegram rendered at SEND time in platform (notifications/service.ts renderText): add a SEPARATE
    payload field `batchPlate: string | null` at every emit site and render
    `truckName(payload.batchCode, payload.batchPlate ?? null)`. An old row with no field prints the
    bare code. Never overwrite `batchCode`. Texts built at EMIT time compute `truckName` there; a
    plate typed later never reaches an already-sent message (state it in a comment once).
R8. Where a round group already follows the code, the plate does NOT add a second group: the bracket
    form avoids stacking («TAS-012 [01A123BC] (KA→TAS1)» is acceptable and reads right). Nested
    contexts («R-1234 (YW-013)», «karobka ({trucks})») take `truckName` strings unchanged — brackets
    inside parentheses read fine. No message in the four bundles needs rewriting for this.
R9. Screens: width-critical sites render the plate deliberately —
    - truck card header: a SIBLING chip after the h1 (`<span className="chip-neutral font-mono"
      data-testid="batch-plate">`), inside `BatchCodeForm` right after `heading`, before ✏️, in the
      closed and road-open branches; omitted while the loading-mode input is open; only when
      `truckNameParts(code, plate).plate` is non-null. The h1 text stays the bare code (e2e pin it).
    - scan screens' headers (load/unload pages): plate as a muted `block text-xs font-mono` line under
      the code link, not inline.
    - dashboard trip bars (diverging-bars) and trucks-on-road meter rows: label stays the bare code;
      the plate goes FIRST in the existing `sub` line.
    - client-history report cell: render one nowrap `<TruckName>` per truck (drop `truncate`), from an
      array of {code, plate} (json_agg instead of string_agg); its XLSX joins `truckName` strings.
    - multi-truck lines on screens (plan editor lot-arrival / lot-road, plan view, /stock «Partiya»,
      issue banner, road-owed lines): ship arrays, render nowrap units with `lead=", "`.
    - `<select>` option text: `truckName(code, plate)` (value stays the id). A narrow select
      (move-charge `!w-40`) also prints the chosen truck's `truckName` in its summary label.
    - dock thread label: accept the route being cut at 360 (state it in a comment).
    - Literal Tailwind classes only; no class built at runtime.
R10. Tests. Every package adds at least one test with a PLATED truck asserting the exact literal
    (never computed through truckName, #1115) and updates exact-equality tests a new `plate` key
    breaks (`plate: null` in expectations). Existing pinned fences stay green or are updated in the
    same commit with the reason. A test that writes a plate on a SHARED (seeded/demo) truck restores
    it. Run `pnpm typecheck` (tsc types tests; vitest does not), `pnpm lint`, and every test file you
    touched or that greps for what you changed, on your OWN database.
R11. House rules: platform never imports wms; a missing i18n key throws at render in all four
    locales (ru uz en zh-CN — edit bundles with python json load/dump, ensure_ascii=False, indent=2,
    trailing newline: they round-trip byte-identically); no `scrollIntoView` in layout chrome; red
    proof any fix by string edit, never `git checkout` over uncommitted work.

## P. Packages — each OWNS its files; never edit another package's files (report a seam instead)

P-DOC (Excel/PDF documents of the truck and the plan): src/modules/wms/documents/** (agent-xlsx
  title names the plan's own truck once the plan has one: «План YW → TAS1 · v3 · TAS-012 [01A123BC]
  · …»; headings/cells via the kernel; widths/wrap R6; packing-photos title + cells + wrap;
  manifest/ved titles may switch to truckName with identical text; tax-refund-papers if it names a
  truck), src/modules/wms/reports/stock-xlsx.ts (Ostatka width/wrap), and their tests.

P-REP (reports + accounting, screen AND xlsx): src/modules/wms/reports/xlsx.ts,
  src/modules/wms/reports/queries.ts, src/app/(protected)/reports/**, src/modules/wms/accounting/**
  (xlsx.ts, sarflar-xlsx.ts, twins.ts, spend rows, profit readers), src/app/(protected)/accounting/**,
  src/components/twin-warning.tsx, src/app/(protected)/dashboard/sections/money.tsx (+ the bars
  component's sub line if it needs a prop), and their tests.

P-CARGO (cargo/warehouse screens): src/app/(protected)/batches/** EXCEPT batches/[id]/pricing/**;
  plans/**, stock/**, transit/**, receipts/**, receive/**, issue/**, inventory/**, boxes/**,
  map/page.tsx (the unplaced list only), zavod/[id]/page.tsx (title), arrivals/**, kalendar;
  dashboard/sections/cargo.tsx; src/components/client-cargo-now.tsx, client-cargo-history.tsx,
  cargo-summary.tsx, client-feed.tsx; src/modules/wms/planning/stock.ts, planning/calendar.ts,
  src/modules/wms/client-card/history-refs.ts, src/modules/wms/inventory/** (readers),
  src/modules/wms/batches/** readers those screens need (NOT rename.ts semantics, NOT reroute.ts
  emit), src/modules/wms/receipts/** screen readers; and their tests.

P-MONEY (money screens): src/app/(protected)/batches/[id]/pricing/**, src/components/price-history.tsx,
  src/app/(protected)/finance/**, src/app/(protected)/bitimlar/**, src/app/(protected)/kontragentlar/**,
  src/modules/wms/finance/** readers (NOT off-truck.ts emit texts — P-TG owns those lines; readers in
  the same file: coordinate by editing only the reader functions and say so), src/modules/wms/costing/**
  readers, src/modules/wms/deals/** readers; and their tests.

P-TG (Telegram + bot): src/modules/platform/notifications/** (renderers), every EMIT site of a staff
  text naming a truck (scanning/service.ts LoadFinished, scanning/unload.ts UnloadFinished + BoxLost,
  inventory/service.ts BoxFoundHere, scanning/count-accept.ts CountShortfall, finance/off-truck.ts
  PricedCargo* TEXT builders only, receipts/tax-refund-words.ts, ftl/hint-text.ts, planning/service.ts
  emit payloads, count-load.ts, notices/arrival-staff.ts, issue/approvals.ts + the /approvals page),
  src/modules/wms/bot/lookup.ts (box answer, client answer lines; ADD a plate lookup: a typed plate
  finds the scoped truck by `foldPlate` of vehicle_plate — after the client book, before the
  former/released branches, newest non-closed first, up to 3), src/modules/wms/crm/thread.ts thread
  label (also the dock's), src/modules/wms/search/service.ts + batches/former-codes.ts only for a
  folded plate arm in ⌘K (spaced/unspaced spellings meet); and their tests.

## As built (2026-12-10) — overrides the sections above where they differ

- R8 held: square brackets beside a round group read right; no bundle sentence was rewritten.
- R9's list idiom was WRONG as written («the separator rides at the START of the following unit»): inside a nowrap
  unit no break is allowed before a comma, so an ordinary line of trucks became one unbreakable run and /map widened
  the phone's page to 1,440 px (#1888). The «, » sits OUTSIDE each unit — `TruckLabels`, `<TruckName lead>`.
- R6: a cell naming several trucks puts one per line (`TRUCK_CELL_JOIN`, #1887), not «, ».
- R2/R3: the door-less label is a field of its own (`threadLabels().bare`), never cut out of the printed label (#1886).
- P-TG's plate lookup asks the fold and the scope in SQL before its limit; the SQL fold is built from the JS table
  (#1890).
- The /map factory-trip POPUP carries the plate (it had fallen between the packages); the lorry LABELS stay bare.
- Fences: `tests/unit/truck-name-fence.test.ts` (no hand-built «code + plate»), `tests/unit/truck-name.test.ts` (the
  matrix), `plate-papers` / `plate-reports` integration (every workbook, literals), `plate-telegram` (every send-time
  emit freezes `batchPlate`), `plate-cargo-screens` (the list markup), e2e `m9zzv-partiya-nomi` (the header chip, a
  sibling of the h1; a former name stays bare).
