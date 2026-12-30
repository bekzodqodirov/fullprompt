# «Invoysni tahrirlash» — the truck's invoice, corrected in the system

Agreed 2026-12-29, BUILT, migrations 0175 and 0177. DECISIONS #2123-#2134, #2144-#2147, #2150-#2154, #2159-#2161.

## The owner's words

He downloaded the truck's invoice, corrected it in Excel (codes, counts, netto and brutto), wrote a reference from the customs base
beside every good, and gave it to the driver. His answers (2026-12-29):

1. A reference lives **90 days** from «С графа», and must still be valid on the invoice's day **plus 15 days**.
2. The base is uploaded every three months.
3. The reference is not shown: **hidden columns** of the Excel. Later: today's invoice stays as it is, and the reference and its date
   stand after the goods' columns.
4. He asked for a price 20-30 % below the base's (twice). **Not built**, see «The price».
5. Edits stay in the invoice only.
6. Excel only.

And later the same day: the rows come from the tarkib with their codes; a tarkib good may carry its own picture (optional), otherwise
the inside photo of the cargo is shown; «Baza» lists declarations **once the good's value is typed**, the same value or the nearest.

## The price

The invoice goes to customs with the driver. A price worked out from somebody else's declaration instead of what was paid is a false
customs value, so the system never proposes, fills or discounts one. The cell is the REAL price a person types; unknown stays empty.
«Baza» is opened by that price and orders the declarations by how near they are to it. No session adds a «−20 %» helper here.

## The rules a change must keep

- **The paper is a whole saved list.** No draft = the invoice the system counts, byte for byte as before. `batch_invoices` +
  `batch_invoice_lines`; ONE writer, `documents/invoice-draft-service.ts`. No other module reads them: stock, bills and cost are untouched.
- **Never forgets cargo, never declares cargo that is not aboard.** A row remembers its cargo (`members`, lot + good name, with the
  figures shown then). Cargo that joined is appended, on the screen and on the paper; a row whose cargo left is shown and not printed,
  and only such a row may be removed; re-weighed cargo flags the row until «Ko'rdim», and the typed figures stay.
- **A save vouches only for what the screen showed**: `seenRev` (another person's save → `stale`) and each row's `cargoSig`
  (→ `changed`, typed figures kept on the screen).
- **The browser names a base row, never its words**: `refsById` reads it from the file and the draft keeps a COPY, so deleting an old
  quarter does not take a reference away.
- **`refStanding` is the one validity rule** (`documents/invoice-ref.ts`), asked by the badge, the list and the count on top.
- **The index first, then the value** (his «kg dan boshqa kodlarda biznikini indeksiga mos ssilkalar ber»). Index = column N, the weight of
  ONE unit; ours = netto ÷ count. Declarations within ±25 % of our index (`INDEX_BAND`) lead, and in each group the typed value
  against column J decides, equal first, then the nearest. A kilo code has no index. A row whose unit is not the base's says which
  unit to write. A line in another unit comes last, both per kilo (`customs value ÷ netto` in the base,
  `price × quantity ÷ netto` on the invoice). `documents/invoice-refs.ts`.
- **A good's picture is its own attachment type** (`lot_good`), never `receipt_lot`: that type's first photo is what the loader, the stock
  table and the Ostatka Excel draw as the cargo. It hangs on the good's NAME (`lot_good_photos`), because a tarkib save writes its lines anew.
- A server one migration behind: `invoiceDraftReady()`, pooled, never inside a transaction.
- **The value typed in «Baza» is a search and nothing else**: it is not saved, not printed and never becomes the price.
- **The customs estimate** (`documents/invoice-customs.ts`): the VED engine and book over the chosen REFERENCE's value (his words), each
  row a block of its own so the rows and the one fee add up. A row that lacks something is named and there is no total, only the
  ready rows' sum said as such. No lgota and no excise is applied; a code that may have one says so. Screen only, never in the Excel.

## The base's columns (his sample)

C Отправитель · **D С графа** (the date; he calls it «C grafa») · E origin · **F БЮД раками** · **G № Товара** · H code · I name ·
J price per unit, $ · M quantity · N weight per unit · O unit · P netto · Q invoice value and R customs value, both in the contract's
currency (L) · S customs value, $. J = S ÷ M; S = R × T ÷ U. All are found by header, never by letter.

## Deploy

The base's files read before 0175 hold no F and G: **the quarterly file is uploaded once more**. Until then «Baza» says so.

## Asked, not answered

He types the value himself, per one unit (answered 2026-12-29). Still open: whether the 90 days count from «С графа» or from the date
inside the declaration's number (they differ by up to four days in his sample; «С графа» is built).

## The base file as it really is (2026-12-29)

His real quarter: 458 773 lines, about 95 MB, read in about 85 s here. The weight of one unit is headed «Вес за.ед. из.». A quarter is 90 days long
and a reference lives 90 days, so a quarter's file uploaded after the quarter ends holds hardly any reference that is still valid on the
invoice day + 15: on 2026-12-29 the July-September file had none.

## A good inside another, the packing, the AI's codes (2026-12-30, migration 0177)

His words: two very light goods go inside another good's row, its GS code and lot letter in red, a separate column says what and how much was
added; netto is brutto less 1 kg a place, only from the good that has the places written; a hand-typed netto is left alone; the AI offers a
better TNVED code when asked, and asks first when the good is unclear. The GS code, what was added, the reference, its date and the base's value
are hidden columns.

- `documents/invoice-fold.ts` is the one arithmetic, for the screen and the paper. One step only: a host is never a guest.
- **A guest has no row** (his second word, 2026-12-30). It is written out whole in «Также в этой позиции», right after «Маркировка»; that column
  is visible whenever a guest is another good than its row (`merged` false). A change that hides it then, or drops a guest from it, makes
  undeclared cargo: do not build it. Its weights, places and value are in the row's own figures. Another declarant's cargo is never a guest.
- `documents/invoice-tare.ts`: a guest's places stand in its host, so their packing comes off the host. Packing heavier than the brutto writes nothing.
- `tnved/options.ts`: the prompt never mentions rates or cheapness; the presses count in the same daily limit as the 🤖 on «Bojxona».

## The screen (2026-12-30)

Thirty goods is an ordinary truck. A row is one line; one row is open at a time, with at most one tool (base, AI, fold). The filters say which rows still
lack something, and every «№» named anywhere is a button that opens the row. A new per-row thing goes into the opened row, not onto the closed line.
