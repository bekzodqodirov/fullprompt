# «Lenta» — the truck's seventh tab (2026-12-22), and the factory trip's second (2026-12-23)

His words: «partiyada ichidagilar bojxona mashina degan joylar bor, shular qatoriga lenta qoshishimiz kerak … historyni
ushlab turishi uchun va filelarni saqlashimiz uchun … va note shu partiyaga tegishli notelar misol uchun yozib qoyib nima
bolganini … keyin qarab eslab olgani». Answered «hammassi yulduzcha. ha sen taklifingni qosh». BUILT, migration 0157.

## His answers — binding

| | |
|---|---|
| 1.1 a | Read and written by the office and by the truck's own two warehouses. **A seller sees neither the tab nor the truck's files** |
| 1.2 a | Costs and prices stand in the history only for whoever already sees that money |
| 1.3 a | A note messages NOBODY. «Savol-javob» on «Ichidagilar» stays, and it does message |
| 1.4 a | The author or an admin deletes a note; the history keeps who deleted whose, never the text |
| his «taklifingni qosh» | 📌 a pinned note; the files of the prixods aboard, in a list of their own |
| later | The same tab on a factory trip — BUILT 2026-12-23, below |

## As built

- `/batches/<id>/lenta`: write a note + 📌 pinned → the truck's files → the prixods' files (folded) → one timeline,
  newest first, filtered by `?tur=note|tarix`, sixty lines open and the rest folded.
- **Doors** (`batches/card-door.ts`): `mayWriteBatchLenta` = warehouse-scoped staff, or `plans.manage` / `ved.docs` /
  `finance.manage`; `mayOpenBatchLenta` adds the report readers, who read only. Both stand on `mayOpenBatchCard` (the two
  ends), and the strip and the page ask the same function.
- **Notes**: `batch_notes`, ONE writer `lenta/notes.ts`. The form mints the id, so a press repeated over a lost answer is
  one note. A deletion hides the row and writes `noteDeleted {author}` on the truck's audit.
- **History is READ, never stored** (`batches/lenta.ts`, pure lines in `lenta-lines.ts`): `audit_log` of the truck, its
  files, `cost_entries`, the prices on it. So trucks from before this round have their history too. An audit row whose
  facts nobody named draws no line rather than a raw one.
- **Money**: the cost lines ask the «Xarajatlar» tab's door, the price lines the «Narx» tab's sight (`pricingSight`).
- **Files** are ordinary attachments of the truck (`entity_type 'batch'`). The upload route now asks the tab's own writer
  (or `batches.vehicle_info`, whose panel already uploaded there); the read door asks for the tab or for «Bojxona».
- **The clients' own invoices** (item 8, `docs/TARKIB-XITOYCHA.md`) stand between the truck's files and the prixods':
  `papersAboard` (`batches/lenta-files.ts`) reads them through the riders and drops the prixods this reader may not open.

## On a factory trip (2026-12-23, migration 0158)

- `/zavod/<id>/lenta`, a second tab beside the card. One screen draws both (`app/(protected)/lenta/lenta-view.tsx`), one
  writer keeps the notes (`batch_notes.pickup_id`, a row belongs to a truck or to a trip, never both).
- **Doors** (`pickups/lenta-door.ts`): the trip card's door, AND the trip's destination, AND the truck's own answer. The
  trip LIST is company-wide for whoever enters costs, so a warehouse's person with that grant is asked the destination too.
- **History** (`pickups/lenta.ts`, pure lines in `pickups/lenta-lines.ts`): the trip's audit, its and its stops' files, its
  bills, the prixods it brought (received through it, or tied to it later).
- **Files**: `entity_type 'pickup'` is the trip's own; the factories' and the prixods' files are listed folded.
- From 0158 a saved header records what stood before, a removed stop records its factory, and a prixod taken off the trip
  leaves a line. Older rows say «Reys ma'lumotlari saqlandi» or «—» where the fact was never kept.

**The VED's sight** (fixed for both, 2026-12-23): cost lines ask `costSightFor`. The truck's «Lenta» had shown a VED the
amounts colleagues typed, which «Xarajatlar» gives him as types only.

## Stated

- A seller who could open a truck's file by its address since 0150 no longer can (1.1 a). One they uploaded stays theirs.
