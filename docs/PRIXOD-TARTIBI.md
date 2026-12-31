# Prixod tartibi — whose turn a prixod is

The owner, 2026-12-31: «prixodda malumot toldirishda logist va ved aralashib qolyabti … tayyor emas yuklar tax refundsz
ketb qolyabti invoicesz ketb qolyabti … ishchilar qiladgan ishi kunlik ishi nomalum». The agreed process, in his words and
with the live figures, is the document https://claude.ai/artifact/KBwbJdNsKsPD61XWkQRy6v. «Ha boshla» 2027-01-01.

## His answers

- A client with no seller is asked by a separate role, the **malumotchi**, held by one of today's staff. The clients standing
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
2. **Papers and «Tayyor»**: both lists (leaving China, entering Uzbekistan) on the PRIXOD from the moment a code stands, each
   paper with who gets it and whether it is ready; an early hint off `special` and the goods' words before a code exists; the
   readiness sign; no green «tarkib bo'yicha tekshirilgan» without a code; «Jo'natish» names the goods without one; the plan
   on a phone.
3. **From the bot**: the questions in the seller's «Prixod keldi» message, reminders, day two → the malumotchi, day three →
   the owner.
4. **The client's side**: pod klyuch or himself, the invoice given or needed, the check in the cabinet.
5. **The day**: each person's morning list, the owner's evening table.
6. **The stop**: unready cargo stays off a plan leaving China, the logist's rights change, a stand-in for the logist. Switched
   on by the owner after two weeks of warnings.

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
