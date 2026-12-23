# Yuk berish — taqiqsiz, sanab, mashina bo'yicha (2026-12-22)

His message: «1 bug bor. yuk berishda hatolik chiqib qolyabti qarzga berish degan strickt rulelarni olib tashla va
yuklarni berishda partiya mashina nomerlari korinadgan yuk tarqatishga skladchiga oson interface qilib ber odatda
sanab tarqatyabti.» Answers to the six questions (2026-12-22): **«1 b / 2 b / qolgani yulduzcha»** = 1b 2b 3a 4a 5a 6a.

| # | Answer | Means |
|---|---|---|
| 1 b | qarzdorga berish: belgi, sabab, ruxsat so'rash YO'Q, xabar ham kelmasin | the debt gate, its tick, its reason, the request and «🔓 Qarzga yuk berildi» are gone; the debt is one line on the screen |
| 2 b | narxi yozilmagan yuk taqiqi ham olinsin, buxgalterga faqat xabar | the price gate and its tick are gone; the accountant hears «💰 Narxsiz yuk berildi» |
| 3 a | kim oldi: mijozniki tayyor yozilib tursin, o'zgartirsa bo'ladi | prefilled name + phone |
| 4 a | bir odamning hamma kodi bitta ekranda, bitta bosishda | one party = one screen = one press |
| 5 a | «Qaytarish»: sababi bilan; shu kuni skladchining o'zi, keyin faqat admin | a return door |
| 6 a | skladchi o'z skladiga kelgan mashinani o'zi sanab qabul qiladi | the count-accept door widened at handing-out warehouses |

NO migration: ledger stays 155.

## 0. The bug

`issueSchema.boxIds … .max(500)`: a press over 500 cartons answered `validation`, which the screen printed as the bare
word «Xatolik». Reproduced in a phone browser with a 700-carton client. Two more silent refusals on the same screen: every
code outside a map of eight fell to the same word, and a thrown action (no network) showed nothing at all.

## 1. The service — `issue/service.ts` `issueCargo`

- `issueCargo(input, ctx)` is the ONE writer of `issued_to_client` (the wire test stays, renamed).
  Input: `{ pressId, warehouseId, personName, personPhone, groups: [{ clientId, lines: [{ lotId, truckId|null, n, boxIds? }] }] }`.
  A line is «n cartons of this lot that came on this truck»; `boxIds` are the ones a scanner named (a subset of the n).
- **One press = one transaction = one handover per client code** (the act, the debt, the customer's message are per code).
  `handoverId = uuidv5(clientId, pressId)`.
- **Idempotent by the PRESS.** The number is a count, so a repeated request would hand out ANOTHER n cartons — the old
  screen minted a fresh id per attempt and was saved only by posting carton ids. `pressId` is minted when a party is
  opened and re-minted only after a success; `pg_advisory_xact_lock(hashtext(pressId))` first, then «do its handovers exist»
  → answer them (`replay: true`, with what was really handed, by lot).
- Cartons are picked by the SERVER under `FOR UPDATE` in id order: the lot's issuable cartons at this warehouse whose
  newest landing here is that truck (`landedHereSql` + `ARRIVED_ON_A_TRUCK`, never a restatement). Named ones first (each must
  be in the line — else `box_not_available`), then loose before crated, crate by crate, lowest number first.
- Refusals, each a sentence on the screen: `not_enough {lot, have}` (a colleague gave some meanwhile), `box_not_available`,
  `wrong_client`, `nothing_chosen`, `validation`, `forbidden`, `server_behind`, `busy_retry`. No limit of 500; writes go in
  chunks of 1 000 rows (postgres' 65 534 parameters); one press is capped at 20 000 cartons (`too_many`).
- **No gate.** `debtOk`/`priceOk`/`debtNote`, `lockLiveApproval`, `counterDebtRelease`, `mayOverridePrice` leave the module.
  What the client owed at that moment is still STORED on the handover (`owed_usd`, `blocking_usd`, `deferred_usd`, `deferrals`) —
  the register «Qarzga berilgan yuklar» lives on it.
- After the commit: `notifyUnpricedIssued` — one message per press, to the ACCOUNTANT (role) who holds `finance.reports`;
  when nobody does, to every `finance.reports` holder (a message to nobody would be the only record nobody reads). Which
  cartons count is unchanged (`gatedAt`: landed by road on or after `unpriced_gate_since`; the setting stays, because the
  Balans reads the same day — its words change from «taqiq» to «hisob»). `DebtReleased` is no longer sent.
- Receiver: name required (2+, prefilled), phone optional ('' stored) — a client with no phone in the book must not
  stop a truck being emptied.

## 2. The shelf — `issue/shelf.ts`

`issuableShelf(exec, warehouseId, clientIds|null)` = one grouped statement: (client, lot, truck) → n, crated, first landing.
Both API routes and the service's own check read it (#513). `/api/issue/parties` answers the whole warehouse at once —
trucks (chips), parties, unclaimed, trucks not yet accepted — so opening a party costs one small request (its debt, and the
cartons only when the scanner is opened). Through `platform/http/json.ts` (gzip + ETag).

**A party is one human being** (4a): the codes grouped under a person, and codes sharing a phone (last nine digits). A phone
on more than 8 codes is a placeholder and groups nobody. Pure `groupParties`.

## 3. The screen — `/issue`

1. Warehouse (a select only when there are several), search over name / code / phone / plate — in the browser, over the
   list already loaded.
2. «🚚 Tushirilmagan mashinalar» — trucks heading here that still carry cartons (arrived first): «KA-044 [60B777AA] · 700 ta ·
   Sanab qabul qilish →» (§5).
3. Truck chips «KA-041 [01A123BC] · 1 250», newest first, «Mashinasiz» for cargo received here. A chip filters the people.
4. A person: name, phones, codes with counts. A tap opens the person — all codes.
5. The person: the debt in one line («Qarzi: $900.00», per code when several); cargo grouped by TRUCK (the chosen chip
   first), a line per lot: `GS777-A · goods · 450 ta bor · [ number ] [Hammasi]`; «Hammasini berish» fills every line.
6. «📷 Skaner» (closed) opens the camera and the numbered cartons; a scan raises that line's number.
7. The bar: «🙋 Oladi: Bobur · +998… ✏️» and «🤝 Berish — 450 karobka». Nothing makes the button grey but «no number typed»
   and «no receiver name», and each says so.
8. After: «✅ 450 karobka berildi», an act per code, «↩️ Qaytarish», «Keyingi mijoz →».

## 4. «Qaytarish» — `issue/returns.ts`, `/issue/berilgan`

- `returnIssued({ handoverId, reason, lines: [{ lotId, n, seen }] }, ctx, actor)`. Door `mayReturnIssued`: `scan.issue` at that
  warehouse on the handover's own Tashkent day; afterwards the super_admin / admin ROLE. The service asks (#531).
- A carton goes back to the shelf status it LEFT (`from_status` of its issued movement), with a movement
  `issue_returned` (ref = the handover, same warehouse both sides, so it is no landing) and an audit row on the handover
  carrying the reason. `seen` is a compare-and-set per lot. No row is deleted.
- **One sentence `issueStandsSql(m)`** (an issued movement no `issue_returned` of the same handover answers) in every reader of
  «what this handover handed»: the act, the customer's «yukingiz berildi» (a wholly returned one says nothing), the client's
  history (Mini App, bot, «Yuklar»), the deal funnel's trigger, a re-issue of the same carton. A handover wholly returned
  leaves the debt register, the lenta's «qarz bilan» mark and the «last pickup» clock (`handoverGoneSql`).
- Not done, stated: the customer's already-sent message is not corrected; a deal moved to «topshirildi» is not walked back
  (a stage is a person's record); a crate the cartons were in is not rebuilt.
- `/issue/berilgan`: the warehouse's handovers of a day (today by default), who took, who gave, by lot, the act, «Qaytarish»;
  a day picker for everyone, the button only where the door opens.

## 5. The keeper accepts the truck — `count-door.ts` `countAcceptDoorFor`

- 6a: at a warehouse that hands cargo to clients (`issues_to_clients`), whoever hands out there (`scan.issue` + `scan.unload` in
  scope) may COUNT a truck in. Elsewhere, and for loading, for cartons beyond the truck, for per-lot missing — `mayCountMove`
  as before (his 0112 Q3). A keeper's number above what the truck carries is refused in words («ortig'ini logist yozadi»).
- `/issue/mashina/[id]`: every lot with an EMPTY box beside «jo'natilgan: 450» and a per-line «450»; crates as places; one
  «Qabul qilish» press runs the filled lines one after another through `countAcceptLotAction` (the same service, one audit row
  each) and prints a result per line. There is no «accept everything» for a keeper (his rule of 2026-08-25 stands).
  One confirm says the truck is marked arrived and its clients are told.

## 6. What leaves the system with the gates

`/approvals` (its address redirects home — old Telegram links), its nav/workspace entries and the dashboard's two rows;
`requestIssueApproval` / `decideIssueApproval` / the bot's «Ruxsat / Yo'q» (an old button answers «endi ruxsat kerak emas» and
loses its keyboard); queued `DebtApprovalRequested` rows are muted at the drain; `DebtReleased`, its mute group and profile
box; `counterDebtRelease`, `mayOverridePrice`; settings `debt_approval_ttl_hours`, `block_issue_if_unpaid`. The tables and the
columns stay: the register reads the old releases, and names a new one «taqiqsiz» (no approver, who gave it beside it).
STAYS: the deal's «muddat» and the payment promise (`mayGrantDebt`) — they say when the money is due, not whether cargo goes.

## 7. As judged and as built — BINDING where it differs from §1-§6

Four lenses read the design before the code was finished (access, removal, the keeper at the counter, concurrency).

- **A line is (lot, truck, CRATE)** and carries `seen` = «N ta bor» as the screen drew it. A shelf that holds FEWER now is
  refused `changed {have, by, at, gave}` («Sardor 14:10 da shu lotdan 45 ta bergan») — the press id alone let a second phone,
  or the same phone after a reload, hand the same 45 out twice. A crate is a line and a place of its own: ticked whole, or
  opened and counted; a loose count never reaches into a crate.
- **`party` = every code of the opened person**, chosen or not: a retry edited meanwhile may name other codes, and the
  press is recognised by any handover it already made. `replay: true` moves nothing and the screen says what was handed
  THEN. The press id lives in sessionStorage until an answer comes. «Bugun berilgan: …» stands under the name.
- **Parties** (`issue/party.ts`): a person record groups its codes; a code with no person joins the ONE person its phone
  leads to (two → it stands alone); the rest join by a directly shared number. A number on more than 8 codes of the active
  BOOK (not of the shelf) joins nobody. `sure` = one person record, or one phone AND one name; without it «Hammasi» exists
  per code only, with a sentence saying why.
- **Trucks not accepted yet** — *since 2026-12-22 evening the LIST stands on the keeper's main screen, not on the counter
  (his «uni skladchilarni glavni ekranida bolish kerak»; DECISIONS #1948-#1950); the counter keeps only what a search
  finds.* (`issue/incoming.ts`): their owners are found by the search («KA-047 mashinasida 150 karobka —
  hali qabul qilinmagan»); trucks the system places far away fold under «Hali yo'ldagi mashinalar (N)». The place is an
  ESTIMATE, so counting such a truck in is not refused — it asks for a tick «hozir hovlida turibdi» first.
- **The count page** says once what cannot be undone (an accepted number is never lowered), names every short lot in ONE
  confirm, tells the office about the shortfalls in ONE message, and closes the truck itself when nothing is aboard; with
  cartons left only the manager (`receipts.void`) closes it.
- **The keeper's door is a brand of its own** (`CountAcceptDoor`): the truck's OWN cargo at its destination, nothing else.
  Loading by count, cartons beyond the truck, lots declared missing, stickerless printing and the office prixod still ask
  `CountDoor`. A service asks the door before it answers anything about the truck.
- **«Yukingiz keldi» never lags the handover**: handing this client's cargo out releases the notice at once, it counts the
  cartons already handed as arrived, and says nothing when none still stands.
- **The act** prints a counted lot as one line «× 45 кор.» and a scanned carton by its code — a counted code would be the
  system's guess signed by a customer (§8, question 1).
- **The stocktake** never writes off cartons of a lot part of which was counted out (`lotsCountedOutSql`): which cartons
  left is unknown.
- **«Narxsiz yuk berildi»** goes to the accountants one of whom can be REACHED; otherwise to every reader of the company's
  reports. An EMPTY `unpriced_gate_since` means «every unpriced carton is told», no longer «off».
- `/api/issue/*` is NetworkOnly in the service worker: a cached shelf offers what a colleague already handed out.
- Compensated cargo keeps its ⚠ on the person's screen; unclaimed cargo is listed by its marking, as links.

### After the as-built review (2026-12-22, DECISIONS #1903-#1910 — overrides the bullets above where they differ)

- **Count page draft** = `{text, base, sent?}` per lot (`issue/truck-count.ts`): a number is «N more than `base`»; a press is
  written down before it leaves, repeated word for word until answered (`🔄 Qayta yuborish`), and a lot that moved under a
  typed number empties its box and says so. Refresh only after an answer. `finishOwed` survives a reload. The search box is
  drawn whenever a filter is on; crates are always drawn.
- **`replay` is «mine»** (this press id, or the number the person was looking at) or `count_stale` for the keeper.
- **Shortfalls** are found by the server over every counted lot of the truck; «shu edi» on a truck that is no longer being
  unloaded is refused (or says «closed» when nothing is aboard).
- **A counted-out carton met by the LOADING phone** is exchanged (`issue/counted-out-swap.ts`, cause `issue_swapped`): it goes
  back to its shelf or plan, another carton of the same lot · truck is written out under the same handover. The loading
  snapshot carries those codes (`countedOut`), so the phone sends them on instead of «not on plan». A carton a SCANNER handed
  out, or a lot with nothing left, is refused in words (`box_issued`).
- **A named carton** that a colleague's count took on paper goes out unnamed; any other missing one is named in the refusal
  and dropped from the phone's scans. Fewer cartons going than were scanned = none is named.
- **The unanswered press** is kept per WAREHOUSE with its codes and found by any of them; `/api/issue/list?press=&party=`
  tells what it wrote, so opening the person settles it. `press_undone` = written and returned since: the id is spent.
- **Debt** = due now in red, the «muddat» part muted. **«Bugun berilgan»** answers for a code with nothing left too.
- **Search** asks everybody whatever chip is lit; trucks not accepted answer to plate and code; a chip goes out with its
  truck; eight newest truck chips, the rest under «Yana».
- **Arrival clock**: `client_notices.sent_at` of `arrived_uz` = since when the arrival is unspoken (moved by the re-arming
  landing, left alone by skips and failures). Arrival due 1 s before the handover's notice. The seller's event carries
  `standing`; 0 = no draft, no automation. A return re-arms an arrival dropped as `nothing_landed`.
- **«Qaytarish»** takes counted cartons before scanned ones.

### After the review of those fixes, and an independent check of the answers (2026-12-22, DECISIONS #1911-#1916 — overrides both blocks above)

- **A number carries the shelf it was begun over, on BOTH screens.** `Typed.base` on the counter as `base` on the count page;
  «4» → «45» is one number (`continues`), a number typed in the place of another is about the shelf drawn now. A lot that
  SHRANK under a number turns the line red — «Avval 20 ta edi, endi 12 ta bor» — and nothing goes until it is typed anew or
  «✓ 8 ta — to'g'ri» is tapped (the same digits typed again fire nothing in a browser). The press posts `max(base, now)`. A
  lot that grew is no question. On a crate the words are on its own face.
- **An answer clears its own lines only** (`settlePress`); those lines are locked while the press travels, every other one can
  be typed. A press REPEATED after a lost answer is told about its first sending, so what was typed since stays (`unanswered`: every lost
  sending is remembered, and the one that comes to what the server wrote is settled — `sendingWritten`).
  After an ordinary ✅ the shelf is what is left at once (`shelfAfter`). The count page keeps what the server answered per lot (`Told`, both clocks the server's) over its own older
  numbers until a page read later arrives.
- **`finishOwed` and every sent line outlive «try later»** (`busy_retry`, `server_behind`, `unauthenticated`): the line stays
  locked as it was sent. A press over 200 cartons commits in chunks, so «later» may come with 200 written — the SAME press goes
  on from there (`pressWrote`), and one that cannot (a colleague counted on) says how much of it was written.
- **A press sent again is known by its id AND its number** (`pressWrote`, whole = its last chunk written): answered «written»
  though a colleague counted on since.
- **The list settles unanswered presses too** — a person who took everything is no longer there to be opened: the ✅ card with
  the act is drawn on the list. A press that ended after «Orqaga» — refused, or never written — is a red card there with a door
  back (or to «Berilganlar» when that cargo no longer stands here); the same person opened again meanwhile is told on their own
  screen (`nudge`); a page left for another keeps the press for its next opening. Both belong to the warehouse they were pressed at: a late answer is never drawn under another one.
- **A carton that came back may stand in for another** (`counted-out-swap.ts`): one box can hold two `issued` rows under one
  handover, so a return answers the issue BEFORE it (`back.id > im.id`) and «really handed» asks the next movement. A return
  locks the handover `FOR NO KEY UPDATE`.
- **A partial return makes every name of that lot under that handover a guess** (`partCameBackSql`), a scanned carton's too: the
  loading phone, the counter's scanner and the stocktake ask one sentence, `countedOutSql`, of the handover the carton is out
  under TODAY. A carton once shown to be standing may stand in again after a later handover of its lot. The ACT is the one
  reader left out, on purpose: it prints the codes read on the day, because a return is most often a wrong number put right and
  not cartons carried back.
- **Arrival**: a return re-arms with `sent_at = now()` (what he kept was spoken of by «berildi»); a truck's close never pushes a
  due arrival out.
- «Qizil sonni to'g'rilang» goes to the red number: folded crate opened, filtered line drawn.

Stated, not built: the already-sent «yukingiz berildi» is not corrected after a return; the seller hears of a return only
from the lenta («↩️ hammasi qaytarildi») and the handover's page; a deal moved to «topshirildi» stays there; a crate is not
rebuilt.

## 8. Questions out (⭐ built)

1. The act: counted cartons as one line «tovar × 45» (⭐), or b) every code printed as before.
2. Codes joined by a shared phone on one screen (⭐, filled per code when the names differ), or b) only codes the office grouped
   under one person.
