# Bitta mijoz invoysi, ko'p prixod

The owner, 2026-12-26: «1 prixodga 1 invoice ulanadi … prixodlardan 1 tasida invoice turadi qolganlari link bilan
ulanadi … qaysi duri sigmiy tushb qolsa ogohlantirsin mashinani jonatish deganda … umumiy nechta qaysi invoicelarni
beryabsanmi deb soraydi … keyin tax refundlarni soraydi va barcha javoblarni yoizb qoyadi lentaga»; and «bazi
yuklariga invoice bermaydi bazilariga beradi shunda hamma prixodda refer qilish imkoni va ozi invoice qabul qila olish
imkoni bolishi kerak». Migration 0172. Extends `docs/TARKIB-XITOYCHA.md` §3.

## 1. The prixod
- The mark «Invoysni mijoz o'zi beradi» stays each prixod's own and is NEVER spread to the client's other cargo.
- Every prixod offers both ways: a file of its own, or a tie to the invoice standing on another prixod
  (`receipt_client_invoice_refs`, one writer `receipts/client-invoice-refs.ts`; a tie also marks).
- Offered: the same person's codes (one phone), marked, not older than 90 days, holding its own.
- One step only: tying a prixod others point at takes them along; its new home holds its own from then on.
- A prixod with a file of its own must lose the file first; a tied one takes no file.
- The home unmarked, or either side's client corrected: the ties go. The home voided: the ties stop counting. The
  others stay marked and read «hali yuklanmagan».

## 2. The truck
- `clientInvoicesOnTruck` answers per INVOICE: files, every prixod on it, cartons aboard, and where the rest are.
- The card warns while loading («bu yuklar shu mashinada emas»); it never refuses.
- The agent's Excel and both packing lists count invoices and prixods and list the prixods under their invoice.
- Whoever reads any prixod of the invoice opens its file.

## 3. «Jo'natish»
- A truck from China to ABROAD asks (`batches/depart-questions.ts`): each invoice yes / no, then the tax-refund papers
  yes / no. No answer is chosen in advance; «no» stops nothing. The tax-refund hold (0169) still stands after it.
- The press is judged against what the screen showed (`key`); cargo changed since then is asked again.
- A truck between two Chinese warehouses keeps its plain confirm, with the same warnings in it.
- The answers live on the departure's audit row (`departAnswers`) and are lines of the «Lenta».

## 4. New cargo
A prixod confirmed for a person whose invoice still has cargo in a Chinese warehouse: the seller and the logists are
asked in Telegram whether it is on that invoice too (`client-invoice-ask.ts`). Nothing is marked.

## 5. Not built
The AI comparing the invoice's totals with the prixods' (offered, for later).
