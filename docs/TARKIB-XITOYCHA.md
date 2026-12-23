# Tarkib xitoycha, «退税» so'z bilan, mijozning o'z invoysi

The owner's items 5, 6 and 8 of 2026-12-22, and his answers of the same evening: «5.1 translator tarjimani qilaversin,
hozirgi xitoychani ruschaga qilayotgan faqat teskari usulda, AI uni tekshirsin, agar AI xato deb topsa o'zgartirsin, odam
shart emas / 5.2 yo'q shart emas faqat tarkib / eski tarkibni hammasini AI tarjima qilib qo'ysin xitoychaga / qolgani sen
aytgandek». BUILT; migration 0155.

## 1. The Chinese name of a tarkib line (5.1)

- `lot_composition_lines.name_zh` + `name_zh_source` (`ai` | `translator` | `same`) + `name_zh_tries` — SQL-only columns
  (#472), read through `to_jsonb`. ONE writer: `receipts/tarkib-zh.ts`. Nobody types it and nobody confirms it.
- The value is a function of the NAME: a checked name is copied to every line of that name, never asked twice; a save puts
  the checked names of the goods that stayed back (`carryChineseNames`) and queues the job.
- One pass (`fillChineseNames`, ≤ 40 names, one queue `tarkib.zh`): `translateRuToZh` (the dictionary's own pair, then the
  same free providers turned round) → written as `translator` → ONE model call checks the batch → `ai`. Model down: the
  translator's word stands and nothing is spent; answered with nothing usable: a try, five at most.
- The ten-minute clock is the retry AND the backfill of every old tarkib. The bill is `ai_calc_passes` kind `tarkib_zh`.
- A truck already ticked «hujjat yuborildi» prints its frozen goods with TODAY's Chinese names (`nameFrozenInChinese`).
- `TARKIB_ZH=off` in both test suites.

## 2. The tarkib instead of the warehouse's word (5, 5.2)

- `receipts/lot-name.ts` is still the one home: `lotZhShownSql` (the first good's Chinese name, beside `lotRuShownSql`
  which carries «+N»), `lotZhLabelSql` (with «+N», for a cell that prints only the Chinese half — the scan screens),
  `lotNamesShownFor`. While a tarkib stands the warehouse's names are on no list, screen or paper; a good with no Chinese
  name yet prints its own name once (`platform/text/goods-pair.ts`).
- The papers print each good's own two names; the «На коробке» line of the agent's file is gone.
- STAYS the warehouse's word, as identity: the carton's sticker, the TNVED memory and price history keys, the search's
  stored arm, the ✏️ lot form, the client's ✅ snapshot, stored notification payloads.

## 3. The marks as words (6), and the client's own invoice (8)

- `withGoodsMarks`: «退税 / Tax refund · 键盘 (Клавиатура) · 客户自带发票 / Инвойс клиента» on the agent's file, both packing
  lists and the manifest. The invoice keeps its tax-refund column and a clean goods name (6.1 ⭐).
- `receipt_client_invoice` (a row = marked), one writer `receipts/client-invoice.ts`, the tax-refund door
  (`mayMarkTaxRefund`). The mark also sets `receipts.customs_by_client`; the untick returns it to «as the truck says» only
  where it still says «the client».
- Its cargo is taken out of `invoiceSourceRows` FIRST, so a shared pallet is a place of the cargo that stays.
- The files are attachments of type `client_invoice` on the PRIXOD: `clientInvoicesOnTruck(batchId)` (over the riders) is
  the one read for the truck's files, the card's warning and the depart confirm. Cargo moved to another truck takes its
  invoice along. No upload without the mark.
- No invoice yet = an amber line on the truck and in the «Jo'natish» confirm; never a refusal (8.2 ⭐). A mark changed after
  the papers went out tells the truck's office, in the tax-refund mute group.
