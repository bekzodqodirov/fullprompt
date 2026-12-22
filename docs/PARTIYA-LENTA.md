# «Lenta» — the truck's seventh tab (2026-12-22)

His words: «partiyada ichidagilar bojxona mashina degan joylar bor, shular qatoriga lenta qoshishimiz kerak … historyni
ushlab turishi uchun va filelarni saqlashimiz uchun … va note shu partiyaga tegishli notelar misol uchun yozib qoyib nima
bolganini … keyin qarab eslab olgani». Answered «hammassi yulduzcha. ha sen taklifingni qosh». BUILT, migration 0156.

## His answers — binding

| | |
|---|---|
| 1.1 a | Read and written by the office and by the truck's own two warehouses. **A seller sees neither the tab nor the truck's files** |
| 1.2 a | Costs and prices stand in the history only for whoever already sees that money |
| 1.3 a | A note messages NOBODY. «Savol-javob» on «Ichidagilar» stays, and it does message |
| 1.4 a | The author or an admin deletes a note; the history keeps who deleted whose, never the text |
| his «taklifingni qosh» | 📌 a pinned note; the files of the prixods aboard, in a list of their own |
| later | The same tab on a factory trip |

## As built

- `/batches/<id>/lenta`: write a note + 📌 pinned → the truck's files → the prixods' files (folded) → one timeline,
  newest first, filtered by `?tur=note|tarix`, sixty lines open and the rest folded.
- **Doors** (`batches/card-door.ts`): `mayWriteBatchLenta` = warehouse-scoped staff, or `plans.manage` / `ved.docs` /
  `finance.manage`; `mayOpenBatchLenta` adds the report readers, who read only. Both stand on `mayOpenBatchCard` (the two
  ends), and the strip and the page ask the same function.
- **Notes**: `batch_notes`, ONE writer `batches/notes.ts`. The form mints the id, so a press repeated over a lost answer is
  one note. A deletion hides the row and writes `noteDeleted {author}` on the truck's audit.
- **History is READ, never stored** (`batches/lenta.ts`, pure lines in `lenta-lines.ts`): `audit_log` of the truck, its
  files, `cost_entries`, the prices on it. So trucks from before this round have their history too. An audit row whose
  facts nobody named draws no line rather than a raw one.
- **Money**: the cost lines ask the «Xarajatlar» tab's door, the price lines the «Narx» tab's sight (`pricingSight`).
- **Files** are ordinary attachments of the truck (`entity_type 'batch'`). The upload route now asks the tab's own writer
  (or `batches.vehicle_info`, whose panel already uploaded there); the read door asks for the tab or for «Bojxona».
- **The clients' own invoices** (item 8, `docs/TARKIB-XITOYCHA.md`) stand between the truck's files and the prixods':
  `papersAboard` (`batches/lenta-files.ts`) reads them through the riders and drops the prixods this reader may not open.

## Stated

- A seller who could open a truck's file by its address since 0150 no longer can (1.1 a). One they uploaded stays theirs.
