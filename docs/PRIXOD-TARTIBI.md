# Prixod tartibi — whose turn a prixod is

The owner, 2026-12-31: «prixodda malumot toldirishda logist va ved aralashib qolyabti … tayyor emas yuklar tax refundsz
ketb qolyabti invoicesz ketb qolyabti … ishchilar qiladgan ishi kunlik ishi nomalum». The agreed process, in his words and
with the live figures, is the document https://claude.ai/artifact/KBwbJdNsKsPD61XWkQRy6v. «Ha boshla» 2027-01-01.

## His answers

- A client with no seller is asked by a separate role, the **malumotchi**, held by a new person or beside another
  job (his word, 2027-01-01). The clients standing
  on super admin accounts (116) count as such.
- The seller has one day, then the VED one day («hop»).
- Unready cargo is let through by him and the admin alone, with a reason. The logist loses that right on tax refunds too.
- The tarkib is the VED's and the admin's; the logist reads it. Closed gradually: the VEDs write for a week first.
- A VED stands in for the logist.
- «Ozbekistonga kirishiga tosqinlik qiladgan sertifikatlar … htoydan chiqishiga … prixodni tayyor bolishidan oldin bilaylik»:
  a missing paper that BLOCKS keeps the prixod «tayyor emas»; a paper that only informs never holds cargo.
- The client sees his side and checks kilos and cubic metres; his answer never changes the prixod by itself.

## The parts, one pull request each

1. **Questions and owners** — built, below.
2. **Papers and «Tayyor»** — built, at the end: both lists (leaving China, entering Uzbekistan) on the PRIXOD from the moment a code stands, each
   paper with who gets it and whether it is ready; an early hint off `special` and the goods' words before a code exists; the
   readiness sign; no green «tarkib bo'yicha tekshirilgan» without a code; «Jo'natish» names the goods without one; the plan
   on a phone.
3. **From the bot** — built, at the end: the questions in the seller's «Prixod keldi» message, reminders, day two → the malumotchi, day three →
   the owner.
4. **The client's side** — built, at the end: pod klyuch or himself, the invoice given or needed, the check in the cabinet.
5. **The day** — built, at the end: each person's morning list, the owner's evening table.
6. **The stop** — built, switched OFF, at the end: unready cargo stays off a plan leaving China, the logist's rights change, a stand-in for the logist.

## Part 1 as built (0180)

- **Four questions**: goods, who clears customs, tax refund, goods that need a permit (battery, liquid, powder, brand). Each has
  THREE states; «so'ralmagan» is said in words. «Tax refund: ha» stays `receipt_tax_refund` and «mijoz o'zi» stays
  `receipt_client_invoice`; `receipt_questions` holds only what those cannot say. A tarkib on every lot answers the goods.
- **Whose turn** is derived, never stored: `question-rules.ts` (`turnOf`, `daysLate`, `askerOf`, `vedToday`). One writer,
  `questions.ts`. The day begins at the arrival, at the last answer or at the return, and for older cargo at the deploy
  (`prixod_questions_since`).
- **«Ma'lumot yetmaydi, qaytarish»**: the VED's, with a reason; the asker is told in Telegram, and any answer gives the turn
  back and tells the VED (`ReceiptQuestions`, group «vazifalar»).
- **One client, one VED**: `client_veds`, shared out by prixods of ninety days (`shareOut`), idle clients by number. Nobody is
  chosen by the machine before the admin's first sharing; after it a new client goes to the lightest. «Ishda yo'q»
  (`staff_away`) hands his clients to the others while it stands, the same colleague for the same client.
- **Doors**: `receipts.ask` (role `info_clerk`) joins the tax-refund door and the file workers, and nothing else. The logist and
  the VED may still answer: closing that is part 6. `/savollar` = whose turn, `/savollar/ved` = `admin.users.manage`.
- **Deploy**: give the malumotchi role on /admin/users; tick the three VEDs on «Mijozlar va VED» and share the clients out.

## Part 2 as built (0181)

- **The papers of a prixod** (`docrules/receipt.ts`): from the codes of its tarkib, and from `special` before any code stands. Both
  borders are asked; a client who clears himself is asked nothing about entering Uzbekistan. An answer (ready / waiting: from
  whom, by when / not needed: why) holds for the codes it saw; a new code re-opens it. The truck reads these answers.
- **«Tayyor»** = `owedOn` is empty: the four questions, a tarkib, a code on every line, the papers, the client's invoice when he
  clears himself, the tax refund's papers. Owners: whoever asks, the VED, the logist.
- **The plan** (`planning/readiness.ts`): each row says what its prixod owes, the button says how many chosen ones are unready.
  Nothing is refused. On a phone a row is a card.
- **«Jo'natish»** names the goods with no code. The lot's green sign is amber «kodi yo'q» until every line has one.

## Part 3 as built (0182)

- «📝 Savollarga javob» is the first button of «Prixod keldi», of the malumotchi's own message and of the VED's «qaytardi». The card
  is one message edited in place; the goods are typed after a prompt that stands half an hour and survives a restart.
- The malumotchi hears at once about a client nobody sells to. Every morning at 09:20 each person gets one list: the seller from
  the day after the arrival, the malumotchi from one day late, the owner from two, and the owner about everything that has no
  holder.
- Stated: a person whose Telegram is not linked hears nothing (the admins' «Prixod keldi» copy says so); the client's invoice file is still
  put on the card.

## Part 4 as built (0183)

- One reader `clientSides` (`receipts/client-side.ts`) for the push, the cabinet and the card; the choices are pure (`client-side-rules.ts`). Switch:
  setting `client_prixod_side`, on.
- **Customs**: `yq:o` / `yq:c` under «yukingiz qabul qilindi», or the cabinet → `receipt_client_says` → the asker's message with «✅ Tasdiqlash», which is
  the questions' own button. He may change his mind until a colleague answers.
- **The invoice**: «📄 Invoysni yuborish» opens half an hour in which his files are the invoice; the cabinet has an upload. Each file is an offer;
  «Invoys, qabul» moves it to `client_invoice` and marks customs his, «Invoys emas» removes it and asks again.
- **The check**: the same question and tag as the bot's (`cabinetPrixods`). «Xato bor» tells the keepers and stands on the prixod as `objection`.
- Stated: a client whose chat is also a staff chat uploads in the cabinet; one with no chat is asked by phone, and the card says so.

## Part 5 as built (0184)

- **The ledger**: `syncPrixodWork` every five minutes and after an arrival or an answer; `dayReport(day)` reads it for the page and the message.
- **Morning, 09:20**: one message per person — what to ask the clients (`morningLists`) and the office's own work (`officeLists`). A client with no VED goes
  to the owner. **Evening, 19:40**: the table to the super admins (`prixod_day_sent`, once a day); `/savollar/kun` for them and the admins, any day.
- **«⏳ So'radim, mijoz javob bermadi»** on the card and in the bot. Stated: older days show a step's waiting as it last stood.

## Part 6 as built (0185)

- **`prixod_gate`** (off): `submitPlan` and `departBatch` to abroad refuse `prixod_not_ready` with the prixods' names; `mayPassUnready` = super_admin, admin,
  with a typed reason kept in the history (`unreadyOverride`) and the truck's «Lenta».
- **`tarkib_ved_only`** (off): `mayWriteTarkib` at the composition's one door.
- **The logist's stand-in**: one VED, two days, one at a time; hourly job + at once on save. His home is the logist's on those days; his own VED work stays
  under «Meniki».
- **The owner turns them on** in Settings. Order agreed: the VEDs write for a week, then `tarkib_ved_only`; two weeks of warnings, then `prixod_gate`.
