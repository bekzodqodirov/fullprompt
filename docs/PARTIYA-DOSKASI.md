# Partiya doskasi — hamma mashinalar bir joyda (`/batches`)

Agreed 2026-10-17. His message of 2026-10-17: «pogruzga qattaligini bilishim
kerak visual — ichki xitoydami yokida chegaradami · yolda bosqichida mashina
qayerda ichki xitoymi yokida transitmi · zavot reyslariniyam shu yerda … hamma
mashinalarni manage qiladgan joy · kartalarda: neccha kub necha kg, yuklandi
sanasi, yolga chiqgan kuni, necha foiz yolni bosib otdi». The proposal was a
canvas (A ⭐ / B / C) and twelve questions; his answers:

| # | Question | His answer | Meaning here |
|---|---|---|---|
| 1 | The board's shape | **A** | The four columns stay (Shakllanmoqda · Pogruzka · Yo‘lda · Yetib keldi); inside them, sections by PLACE |
| 2 | The road strip on top | **a** | A strip of counts per place; a tap filters the board to that place |
| 3 | «Yo‘lda» sections | **a** | Four: Xitoy ichida · Chegarada · Tranzitda · O‘zbekistonda |
| 4 | The road % | **a** | By DISTANCE along the road — and the customer's cabinet follows, one number everywhere |
| 5 | GPS | **a** | A fix decides the place and the % (not the schedule) |
| 6 | Loading date | **c** | Both: «Yuklandi 12–14.10» (first and last carton) |
| 7 | m³/kg while loading | **a** | «yuklangani / rejada» |
| 8 | Truck fill bar | **b** | NOT shown |
| 9 | Factory trips | **b** | In the matching column with a «zavod reysi» badge; a warehouse worker sees only trips coming to HIS warehouse (the ⭐ of the sub-question, unanswered → default, stated to him) |
| 10 | Managing from the board | **b** | A «⋯» on the card: the logist's pins and a call to the driver |
| 11 | Horgos | **A** | Our warehouse there is a BORDER warehouse, like Kashgar |
| 12 | «ichki reys» badge | **A** | Yes |

The design was judged by three lenses before code (tracking math, data and
doors, the screen and its tests — 41 findings, 3 blockers); this text is the
judged version.

## 1. Place — one vocabulary (`tracking/place.ts`)

`RoadZone = 'cn' | 'border' | 'transit' | 'uz'`, and «Joyi aniq emas» when
nothing honest can be said.

- **A warehouse's place** (`zoneOfWarehouse(country, type)`): a CN warehouse of
  type `hub` → `border` (Kashgar; Horgos once its type is set — §6); any other
  CN warehouse → `cn`; a UZ warehouse → `uz`; anything else → null. By TYPE and
  COUNTRY, never by code or name (the cabinet ladder's rule, `stages.ts`).
- **A leg's place** (`LEG_ZONE`, a Record over `LEG_KEYS`, so a leg added to
  the route table without a place fails the build): `cn_transit` → `cn`;
  `to_border`, `border_wait`, `uz_queue` → `border` (the road from the border
  hub to the post is «Chegara tomon yo‘lda», and a border-hub truck must not
  read «Chegara» → «Xitoy ichida» → «Chegarada»); `kg`, `kz` → `transit`;
  `uz` → `uz`; the generic `transit` leg → decided from the road's two ends
  (`zoneOfGenericRoad`: two Chinese ends → `cn`, two Uzbek ends → `uz`).
- The card always prints the LEG in words beside the place (`map.seg_*`:
  «Chegarada navbatda», «Qirg‘iziston hududida», …).

Stated approximations: on the Kashgar road the `uz` leg starts at Osh, so the
~25 km Osh → Dostlik read «O‘zbekistonda»; TAS2's dot is drawn 85 km from
Tashkent so both stay clickable, so a phone standing at the TAS2 yard reads
~90 % on a Kashgar → TAS2 truck until it is unloaded.

## 2. Where the truck is — the walk from the newest evidence (4a, 5a)

ONE mechanism, the pin's: the schedule walked from the NEWEST evidence
(`placeTruck`, eta.ts — the one assembler for the board, the dashboard, the
truck card, the map, the bot and the customer's cabinet).

**Evidence**:
1. the departure — leg 1 at `departed_at`;
2. the logist's pin — the start of its leg at the press (unchanged);
3. the driver's phone — its NEWEST fix with known accuracy ≤ 5 km (0 = the
   phone did not say, kept), timed `least(recorded_at, received_at)` so a
   phone clock running ahead never makes a fix newer than its arrival, taken
   after the departure (a fix from the yard is not the road), laid on the
   truck's road (`projectOnRoute`) within 2.5° (the Horgos road is still
   hand-drawn town chains whose chords run 2-5° off the real road; the map's
   drawing snap stays 0.15°):
   - on a moving leg: that leg at its DISTANCE fraction, the leg begun
     `fraction × the leg's typical hours` before the fix;
   - within 0.05° of a queue's post on the APPROACH side (every stationary
     leg — Irkeshtam too, not only the typed posts): IN that queue, entered at
     the pin's moment if the pin names this queue, else the schedule's own
     entry if it came before the fix, else the fix's moment — never before
     the departure. The far side of the post is the next leg (a truck past
     Yallama is in Uzbekistan).

**Precedence**: the newest wins. A pin newer than the fix that names the fix's
own leg keeps the fix's position while the two agree — while the walk from
the fix is still on the pin's leg at the press (a coarse «in Kazakhstan» must
not drag a truck back to the start of Kazakhstan). When the walk from the fix
has left that leg by the press, the press disproves it: a queue takes the
pin's own anchor, a moving leg keeps the fix's share timed from the press
(`underNewerPin`, reviewed 2026-10-20). A fix in a queue whose typical wait is
already spent by the fix's own moment is counted from the fix. A stale fix is NOT thrown away: it anchors exactly like a pin,
so the truck does not jump back to the departure schedule when a phone goes
quiet. Freshness (`FRESH_MINUTES`, 8 h) only decides whether the map draws the
dot AT the fix and how the source line reads.

From the anchor the engine walks as today — the typed queues through
`routeWithWaits` counted from the anchor's leg-start moment — so the leg, the
%, the remaining hours and the date come from ONE walk.

**The %** (4a): the road's LENGTH behind the dot ÷ the whole road
(`chordDeg`, the engine's own measure). A queue has no length: a truck
waiting at the border keeps its % for the whole wait, which is why the leg's
words («Chegarada navbatda») always print beside it.

**At the gate** (reviewed 2026-10-20, four times): a fix within 0.05° of the
destination's YARD (`yardFor`: `YARD_POINTS` where the drawn dot is
elsewhere — TAS2 stands in Tashkent, its dot is drawn 85 km off — else the
warehouse's dot, else the road's end), measured from the fix itself, not its
projection, on a modelled road or not: «Manzilda, tushirilmagan», 100 %, no
date, and **never late on the road** — arriving forgives the road's lateness,
and no pin moves the gate's clock (a pin pressed after the fix that agrees
with it — «O'zbekistonda» at an Uzbek yard — keeps it at the gate; one that
contradicts it is newer evidence and wins). How long it has stood there is
`gateSince`, the first fix at the yard after the last accurate fix anywhere
else, counted in the phone's own order and only from the departure
(`latestPositions`); once `STUCK_AT_GATE_DAYS` (2) Tashkent days have passed
the row is «Tushirilmay turibdi — tushirishni tekshiring» (kind `stuck`, the
lorry red on the map) — the scan-arrived truck's own clock (`isStuckAtGate`),
so the attention row and the 20:00 summary count both. The first unload scan
does not restart it: an arrived truck stood since the earlier of its scan and
the phone's yard fix before that scan (`TruckRow.stoodSince`) — «stuck», the
board's arrived-column order, the bot and /trucks judge by it. **«Keldi» stays
the scan on every screen**; the phone's earlier yard time is its own past
fact, «GPS: hovliga 16.10 kirgan», shown only when it came on an earlier day
(a moved arrival date made every reader of the first one disagree, and a
running count outlived what the phone saw). The dashboard ranks every truck at
a gate by how long it has stood — the board's own arrived order. A trip that STARTS in its destination's
yard (TAS1 → TAS2) is never at the gate by the phone (`gateYard`). The
schedule-based gate clock this replaced flagged a truck that arrived late
five minutes after it pulled in, and let a late pin hold the alarm back for
days (the fourth recheck).

**Overdue**: for a walk from the departure or a pin, the walk is spent. For a
walk from a fix, the truck is late only once its own SLOWEST pace from the fix
is spent (a queue: its longest wait less what it has stood; a moving leg: its
slowest hours for the distance left; every later leg at its slowest) and one
reporting window (`FRESH_MINUTES`) after it; between the typical and the
slowest arrival it is DUE — `remainingHours` [0, hours to the slowest
arrival], and while the walk runs the date's end is never earlier than that.
Overdue: no date, «kutilgan muddatdan oshdi — haydovchi bilan bog‘laning».
The place is the evidence's own leg and the % its position (a fix: its point;
a pin: its leg's start); with nothing but the departure the place is the
road's single place when every leg shares one (Yiwu → Kashgar is inside
China), else «Joyi aniq emas», no %, and NO point — the spent walk ends on the
destination warehouse, which reads «arrived»; /map names such a truck under
the canvas. **A date is printed only by `placeDated`** (not overdue, something
left to wait for) — one rule for every reader; «[0, 0]» is due now, no date.

`TruckPlace = { zone, segKey, progress | null, remainingHours | null,
overdue, atGate, gateSince | null, source: 'gps' | 'manual' | 'pin' | 'schedule' | null,
evidenceAt, fresh, point | null, route }`.

**Readers**:
- `TruckRow` (dashboard, truck card header, the client card's «Yuklar», the
  board): the fixes are read for EVERY truck in scope before the rank (one
  statement), so a fix that changes a row's kind changes the counts too;
  `kind` keeps its meaning (`overdue` = the walk is spent); `roadPct` = the
  place's %; the date only on a moving rung (O15, unchanged).
- The office's words (`truckRoadWords`, one builder for the four screens): the
  WORD is the place's leg (`map.seg_*`, or «Joyi aniq emas»), the customs
  stamp a part of the sentence; the date's qualifier says its source
  (schedule / pin / GPS) and the evidence is dated once («GPS 3 soat
  oldin», «belgi 2 kun oldin»).
- The customer's rung (`stages.ts`) does NOT follow GPS: it moves on a
  person's pin or the arrival, as he designed it. So a truck GPS puts in
  Uzbekistan is «O‘zbekiston hududida» for the office and still «yo‘lda» for
  the customer until somebody pins it — stated, deliberately.
- The map (`truckFor`): the place; the dot at a fresh fix (snapped), else the
  walk's dot; `live` = a fresh fix anchors the walk; a truck no longer
  `in_transit` stands at its destination whatever its road or phone says;
  `placed: false` = nothing honest places it.
- /trucks reads the same rows and words as the board.
- The cabinet (`trucksFor`): one fix read and `placeTruck`, so its % is the
  office's %; a truck with no % draws no bar; `transit` only for a truck on
  the road; two trucks on one rung are ranked by when they land (a truck at
  its gate lands now).
- The bot and the cabinet map print days only for a dated place (O15 — they
  printed «~a–b kun» for a truck pinned in Uzbekistan).

**Changed 2026-12-30** (his «qashqar va horgosdan jonagan mashinalar … aniq emas bolib turib qolyabti», DECISIONS #2148): a spent
walk with nothing but the departure stays on the road's LAST leg, dot at that leg's start, no %, no date. Only a one-leg road
(Yiwu → Kashgar) still has no point. Warehouse codes the table does not know are read by city (`corridorCode`).

## 3. The board

Header (title, «Yo‘lda» → /transit as today, «Xarita» → /map for its
readers, the quick-batch form unchanged — five specs fill its selects), the
**road strip**, the filters, the five columns (four until 2026-10-21, §3a), the archive (unchanged, its
box count now the riders' like the board's).

**Strip** (2a): one stop per place with its count, a link `?joy=<stop>`;
zero-count stops are plain text. Stops: `forming` Shakllanmoqda · `loading`
Pogruzka · `road_cn` Xitoy ichida · `road_border` Chegarada · `road_transit`
Tranzitda (with «Qirg‘iziston N · Qozog‘iston N») · `road_uz` O‘zbekistonda ·
`road_unknown` Joyi aniq emas (only when > 0) · `arrived` Yetib keldi.
Factory trips count where they stand. Counts are taken with every filter but
`joy`, from the SAME rows the cards are drawn from, uncapped (the oldest
open trucks are the stuck ones). The active stop carries
`aria-current="true"` (the menu already says «page» for /batches).

**Filters** (GET, every value validated, first value only, links built with
`hrefWith`, #514): `sklad` = a uuid among the viewer's own active warehouses
(a truck's either end, a trip's destination); `yonalish` = `irkeshtam` (the
road has a `kg` leg) | `horgos` (a `kz` leg) | `ichki` (no border crossed);
`ogoh=1` = cards carrying a warning; `joy` as above.

**Columns and sections** (every column has a «Joyi aniq emas» catch-all):

| Column | Batches | Factory trips (9b) | Sections |
|---|---|---|---|
| Shakllanmoqda | `forming` | `planned` | by the origin's place (a trip: its destination's) |
| Pogruzka | `loading` | — | by the origin's place: Ichki Xitoy · Chegara · O‘zbekiston |
| Yo‘lda: Xitoy skladlariga (`inland`, §3a) | `in_transit` to a Chinese warehouse | `on_road` to a Chinese warehouse | by DESTINATION («→ Kashgar»), the border hubs first, then by name |
| Yo‘lda: Xitoydan tashqariga (`outbound`, §3a) | every other `in_transit` | `on_road` to an Uzbek warehouse | by the place (§2); a trip on the road is `uz` (`cn` would be an inland trip) — a factory truck is on a road, not in a queue |
| Yetib keldi | `arrived` | `arrived` (open) | by the destination's place |

**The card** — a plain `div` holding a `Link` (text only) and, beside it, the
⋯ fold: interactive content is never inside the link.

- code · route codes · plate · badges: «ichki reys» (12A, no border crossed —
  his own word for Andijan → Tashkent on 2026-09-28; the money screens' «ichki»
  is the narrower China-only rule U1b and stays), «zavod reysi» (9b, alone on
  a trip).
- cargo: forming «Rejada: N karobka · m³ · kg» («rejasiz» on an empty quick
  truck); loading «Yuklandi a / b karobka · x / y m³ · x / y kg» (7a) — the
  server's number, the truck header's own rule (`batchLoadProgress` grouped
  for many trucks), which counts what has REACHED the server and so can trail
  the loader's phone; after «yuklash tugadi» the short-loaded cartons have
  gone back to the shelf and the truck reads a / a «hammasi yuklandi»;
  departed: what RODE (`riderLoad`); arrived: «Tushirildi a / b» = riders −
  still aboard (`awaitingUnloadCounts`). The words builder is called with
  `counts: false`, so one card never prints two box counts.
- dates (6c), all in TASHKENT time like the truck card's header and every
  date the office reads (R5): «Yuklanmoqda 15.10 dan» (nothing before the
  first carton), «Yuklandi 09–10.10 · Jo‘nadi 10.10», «Keldi 12.10». First and
  last carton = the truck's CURRENT cargo, each carton's latest load scan on
  THIS truck, timed `least(scanned_at, created_at)` and kept between the
  truck's creation and its departure (a phone's clock is not trusted, and a
  carton scanned by mistake and taken off is not cargo). One formatter,
  locale-free: «12–14.10», «30.09–02.10», one date when both are one day.
- on the road: a bar coloured by the route's places by distance (literal
  colour map, the queues as a notch — they have no length), `aria-hidden`,
  with the %, the place in words, the date and its source printed beside it.
- warnings (`ogoh=1`): «sanash kutilmoqda» (unchanged), overdue, stuck at the
  gate (`STUCK_AT_GATE_DAYS`), a trip arrived and still open after
  `INCOMING_STALE_DAYS`.
- **⋯** (10b), an in-flow fold (the card grows; one open at a time): the pins
  of THIS truck's road for `batches.vehicle_info` holders on an `in_transit`
  truck — the Mashina tab's option rule and buttons, the current pin drawn as
  a chip and NOT offered (clearing stays on the Mashina tab), every press
  compared with the pin the screen saw (`checkpoint_changed` — a press must
  never clear a colleague's pin it never saw) — and «📞 Haydovchi» (`tel:`,
  digits only, the number shown) when the phone is known. Nothing else:
  departure, cancel, reroute, rename stay on the card. A pin moves the card
  to its new section on the refresh; the fold closes with it.
- a factory trip: «a / b zavoddan olindi», its lines (driver recount over
  factory count, «noma‘lum» where the logist wrote no m³/kg), «Rejada 19.10»,
  «Zavodlardan olindi 12–14.10», «Keldi …», and its arrival range. NO % on a
  trip: its road is re-planned by every out-of-order press (B3), and a % would
  run backwards.

**Phone and narrow screens** (below `xl`, where the columns would be ~120-170 px):
the columns become FOUR tabs, the «Yo‘lda» tab holding both road columns under
their own headings (§3a) — a native radio group, ONE DOM (every panel
rendered, the tab shows one), the default the first column with a card, and a
strip tap opens the stop's column. Desktop (`xl`) shows the five columns
(~170 px each at 1280 px beside the open sidebar).

### 3a. The road in two columns (2026-10-21)

His message: «yolda deganini xitoy ichidagi va tashqisi alohida column
qilishimiz kerak yani hargoz va qashqarga ketayotganlar va ulardan boshqa
joyga ketayotganlarini aloxida column bolsin».

- **The rule is the DESTINATION's country** (`roadColumnOf`, board-view.ts): a
  truck or a factory trip on the road to a Chinese warehouse is `inland` —
  Kashgar, Horgos and any other Chinese warehouse, so a new one needs no code;
  every other trip is `outbound` — to Uzbekistan, an Uzbek internal leg
  (Andijan → Tashkent), or a warehouse whose country is unknown (nothing is
  claimed about it). By country and never by code or name (§1's rule).
- **Inland sections are destinations**: nearly every card in that column is
  inside China, so a place section would be one heading over everything.
  Headings read «→ Kashgar · 3», the border hubs first (`destHub` = the
  destination's place is `border`), then by name. The column is where the trip
  is GOING: a rare truck sent into China from outside it (Tashkent → Kashgar)
  is here too, with its own place on the strip — so the column's heading names
  the destination, never «inside China».
- **The strip stays the road as a line**: a card's stop is its PLACE
  (`CardPlacement.place`), in either column, so «Xitoy ichida» counts the
  inland trucks AND an outbound truck still in China (Yiwu → Tashkent). A tap
  opens the first column holding what is shown; with nothing left there,
  «Xitoy ichida» opens inland and the other road stops outbound.
- The «ichki reys» badge is not drawn in the inland column, where every trip
  is one. The colour legend stands over the outbound column only: an inland
  bar is the one colour its heading names.
- The phone keeps four tabs: five on a 360 px phone cut «Shakllanmoqda»
  mid-word. The «Yo'lda» tab holds both columns and counts both
  (`tabCounts`, one sum for the tab and its heading).
- **The two headings name the DESTINATION, never a place**: «Yo'lda: Xitoy
  skladlariga» and «Yo'lda: Xitoydan tashqariga» (his own words were about
  where the trucks go). The first draft headed
  the inland one «Yo'lda: Xitoy ichida» (ru «В пути: по Китаю») — the strip's
  word for a PLACE, and a Yiwu → Tashkent truck still in China sat under an
  outbound SECTION called «Xitoy ichida» beside an inland column called the
  same. Both headings stay visible on the phone tab (the other tabs hide
  theirs, the tab names them).
- A column is ~170 px at 1280 px beside the open sidebar, so the driver's
  phone number WRAPS on the card instead of being cut to «+998 90 12…».
- **His answers «1 A / 2 a / 3 a»** (2026-10-21, DECISIONS #1454), all three
  the shipped default and each checked against the code first:
  1. ANY Chinese destination is inland, a non-hub one too (a factory trip to
     Yiwu). Nothing in `roadColumnOf` asks for a hub.
  2. «Yetib keldi» stays ONE column. Only `in_transit` / `on_road` is split by
     the destination; an arrived truck or trip is `arrived` wherever it stands.
  3. «Yo'nalish» = Irkeshtam / Horgos keeps naming the road OUT of China, so it
     shows no truck bound for China. `routeFilterOf` names a corridor by its
     `kg` / `kz` leg, and no road the map draws into a Chinese warehouse has
     one (measured over every pair). «Ichki» keeps a China → China truck; a
     factory trip is in no corridor and no «ichki reys», so every corridor
     value hides it.

## 4. Who sees what

- The board's door is unchanged (`scan.load | scan.unload | ved.docs |
  plans.manage | batches.depart_close`) and its warehouse scope too.
- Factory trips: `mayReadPickups` → every open trip, or a warehouse-scoped
  viewer's own destinations only (a role grant must not widen the board past
  its trucks); otherwise `receipts.create` at a trip's destination (the trip
  card's own `mayReadPickup`) → those trips, without the stale arrived ones
  (/receive's rule); otherwise none.
- The ⋯ pins: `batches.vehicle_info` + the card door (the service checks both
  again). The driver's phone: whoever opens the card (the Mashina tab prints
  it already).

## 5. Not built (stated)

- The truck fill bar (8b).
- A GPS position or a % for factory trips.
- A Dostlik point on the Kashgar road, and TAS2's real yard as a route END
  (§1) — the gate judges TAS2 by its yard (`YARD_POINTS`), the % still walks
  to the drawn dot, so a TAS2 truck on the road nears it ~90 % in Tashkent.
- A typed wait for a queue AHEAD of a silent fix that the walk had the truck
  cross before the wait was typed does not move its deadline (minor, stated).
- The customer's rung following GPS (§2).
- Per-truck history of places.

## 6. Deploy

No migration. On his server: **Boshqaruv → Skladlar → Horgos → Turi =
«Konsolidatsiya habi», mamlakati = CN** (like Kashgar), or Horgos loads read
«Ichki Xitoy» (11A). The Horgos road reads its place better once its roads are
fetched (`road-geometry.yml`, owed since the Horgos round).
