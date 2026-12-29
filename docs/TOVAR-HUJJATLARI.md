# Which goods need which paper — out of China, into Uzbekistan

BUILT 2026-12-29/30, migration 0176, DECISIONS #2135-#2142. The owner asked for one base of every TNVED code that needs
a document to enter Uzbekistan, then for it to stand where the VED works («invoice tayyor deyilganda … sababi
korsatilsin, yuk yolga chiqib ketsa keyin muammo boladi»), then for the same about leaving China.

## 1. Pieces

- `docrules/rule.ts` — pure: the kinds, `docsForCode`, `docsByKind`, which borders a truck crosses.
- `docrules/service.ts` — `tnved_doc_rules`: `docRulesReady` (pooled probe), `docsForCodes`, the dictionary screen.
- `docrules/truck.ts` — one truck: `truckDocs`, `setTruckDoc` (`batch_doc_checks`).
- `docrules/doc-rules.json` + `seed-data.ts` — the first content, read by `scripts/seed.ts` and the tests only.
- The builders of both Excel files and of the JSON are in the project's files (`eksport-hujjatlari/yasovchi`).

## 2. A rule

An inclusive interval of ten-digit codes, a kind, `partial` (only some goods under the code, `condition` says which), an
act with a link, `code_source`: `act`, `old` (the act still prints an outdated code), `ours` (the act names goods and no
code). Uzbek rules stand at the act's own grain. **Chinese rules stand at six digits**, all the two code systems share, so they are
partial unless the whole subheading is meant.

A rule is never rewritten: a deploy adds rows by `seed_key`, a person switches a wrong row off and adds the right one.

## 3. Levels

`ban` · `need` · `maybe` (partial, or the asked code is shorter than the act's) · `later` (not in force yet) · `info`.
`info` kinds (waste, CITES, relics, military-grade equipment) are printed and never asked: asked of every bag and tap they
would teach people to press past the list. A prohibition leads the list even when it is `maybe`.
`near`: a full code the act does not name while it names a neighbour in the same six digits — «check the code».

## 4. Where it shows

- The VED calculation: chips under each code, desktop and phone.
- The invoice editor: chips per row, live as a code is typed; the summary on top names the rows.
- «Bojxona» tab, «Kerakli hujjatlar»: both borders, each kind answered «Tayyor» or «Kerak emas» (reason required).
  An answer holds for the codes the truck had THEN; a code that joins the kind re-opens it.
  **A file attached under a kind is that paper** (his «agarda shu hujjat bolsa qoshib qoyish imkoni», 2026-12-29): one of the truck's own
  files tied by `batch_doc_files`, it answers the kind and takes the answer away when it is deleted. Under a prohibition a file only stands;
  a person still presses «Ruxsati bor».
- Lug'atlar: search by code, add, check, switch off.

## 5. What it stops

«Hujjatlar yuborildi» over open kinds needs a typed reason; «Jo'natish» to abroad asks «hammasi tayyormi?» and «no» needs a
reason. Both go into the «Lenta», and neither holds the truck — except for **prohibited goods**: while a ban kind is open the truck leaves
only on an admin's or a logist's press with a reason (`mayOverrideTrackGate`, the tax refund's door). The same people alone may say
«ruxsati bor»; the VED may say «bu taqiqdagi tovar emas» where the code holds other goods too (`banNeedsPass`). The hold was the
project coordinator's choice on 2026-12-30, told to the owner, easy to take back. It stands in `departBatchAction`; a list that cannot be read holds nothing.

The codes are read from the edited invoice where one is saved, else from the computed one. A prixod cleared on its
client's own invoice is on neither and is not judged. Goods without a code are named as unchecked. A truck between two
Chinese warehouses is not judged.

## 6. Known gaps in the data

- China's 2027 export licence catalogue was not found; the 2026 one stands.
- The dual-use list was read incompletely, and its chemical part (1C) is not in the base.
- Announcement 2026 No. 58 suspends the controls of 2025 Nos. 55-58, 61, 62 until 2027-01-10. They are not in the base: look again then.
- The full mandatory-inspection list (法检) did not open; only ammonium sulphate is written.
- Prohibited batches 1-5 come from a secondary source; batch 6 was not found.
- Battery, dangerous-goods, CITES, food and quarantine codes on the Chinese side are ours.
- PQ-193 (20.05.2026) orders 119 codes off the quarantine list; lex.uz still prints them, so they still ask for an IKR.
- RoHS (VM 517) is entered from 2027-02-16; the exact day is an estimate.
