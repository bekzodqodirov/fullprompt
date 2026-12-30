/**
 * Labels for the paperwork that LEAVES the company.
 *
 * Deliberately bilingual RU/EN and NOT tied to the reader's language, unlike
 * the report exports. These files are read by an Uzbek customs officer and a
 * Chinese forwarding agent — never by whoever happened to click the download
 * button. Making them follow the interface language would let someone working
 * in English hand customs a paper they cannot process, and someone working in
 * Chinese hand the agent one nobody at the border reads.
 *
 * The invoice already carried a few of these pairs ("Отправитель/Sender:");
 * this finishes the pattern across every document.
 */
export const DOC = {
  /**
   * Which truck brought the cargo to the warehouse it is being loaded from —
   * the column header and the heading of the block it opens are the same
   * words, so they are the same key. Deliberately not «Arrived on», which an
   * English reader takes for a date when the cell holds a batch code, and
   * which sat one column away from a header that really is a date.
   */
  arrivalBatch: 'Партия прихода / Arrival batch',
  /** When it landed. `DOC.date` says «Received» and is the RECEIPT's date. */
  arrivalDate: 'Дата прихода / Arrival date',
  /**
   * The heading over the cargo that reached this warehouse on no truck — a
   * genuine walk-in. Cargo received off a factory trip is NOT this: it came
   * on a truck we hired, and says so (`factoryPickup`).
   */
  receivedHere: 'Принято на складе / Received here',
  /**
   * The heading over the cargo a factory trip (`ZR-…`, 0100) brought here,
   * beside `arrivalBatch` — the owner's «shu zavoddan, shu mashinada»
   * (docs/ZAVOD-YOPISH.md §5). The agent reads which truck and which factory;
   * a batch word over a ZR- code would send him looking for a batch.
   */
  factoryPickup: 'Заводской рейс / Factory pickup',
  /**
   * The heading over a plan's ROAD part (docs/YOLDAGI-YUK.md §9): cartons still
   * on a truck bound for this warehouse. Never «received here» — that would be
   * a false sentence on a customs document.
   */
  onRoad: 'В пути / On the road',
  /**
   * The heading over the road part a loading ENDED without (4a, «yuklash
   * tugadi» or the cancel): it never came and is not on this truck. Filed
   * under an arrival, it was a false «received here» on a customs document
   * (review numbers#4).
   */
  notCame: 'Не пришло / Did not come',
  /** Over a plan's factory cargo (docs/ZAVOD-PLANDA.md): planned, not received here yet. */
  fromFactory: 'С завода, в пути / From the factory, on the way',
  /** Beside a heading's kilos when the factory has not said some of them — never a silent 0. */
  unknownPart: 'не указано / not stated',
  barcode: 'Штрих-код / Barcode',
  boxes: 'Коробок / Boxes',
  code: 'Код / Code',
  crate: 'Ящик / Crate',
  date: 'Дата прихода / Received',
  density: 'кг/м³ · kg/m³',
  grossWeight: 'Вес брутто (кг) / Gross weight (kg)',
  handedBy: 'Сдал (склад) / Handed over: ____________________',
  handoverTitle: 'АКТ ПРИЁМА-ПЕРЕДАЧИ ГРУЗА / YUK TOPSHIRISH DALOLATNOMASI / CARGO HANDOVER ACT',
  hsCode: 'Код ТНВЭД / HS code',
  kg: 'кг / kg',
  m3: 'м³ / m³',
  netWeight: 'Вес нетто (кг) / Net weight (kg)',
  offPlan: 'Вне плана / Off-plan',
  /**
   * The invoice's column after «№» (the owner, 2026-11-10 — «shu TNVED kod
   * qaysi karobkalar, ya'ni qaysi klientni qaysi prixodiligini yozib ket»):
   * the stickers behind a position, client code + lot letter.
   */
  lotMarks: 'Маркировка / Marks',
  packaging: 'Упаковка / Packaging',
  /**
   * Lot tarkibi: a line of a composed lot whose share of the places rounds
   * to none — its goods ride inside another line's places. A text cell, so
   * the invoice's `SUM(F…)` ignores it.
   */
  partOfPlace: '(часть места) / (part of a place)',
  photo: 'Фото / Photo',
  /**
   * The packing lists' piece column (his 8.5, 2026-10-21: «karobka sonidan
   * oldin shtuk donasi yozilsin yoqlari bosh qolsin») — blank wherever no
   * count is stated, and never totalled: pieces of different goods do not add.
   */
  pieces: 'Кол-во, шт / Pieces',
  places: 'кол-во мест / Places',
  price: 'Цена за ед $ / Unit price $',
  customsRef: 'Ссылка / Reference',
  customsRefDate: 'С графа / Date',
  customsRefBase: 'База, $ за ед. / Base, $ per unit',
  addedGoods: 'Что добавлено / Added goods',
  product: 'Товар / Product',
  productName: 'Наименование / Description',
  quantity: 'Количество / Quantity',
  receivedBy: 'Принял / Received by: ____________________',
  /**
   * «🧾 Tax refund» (0153, his 6b — docs/TAX-REFUND-BITIMSIZ.md §J5): the
   * prixod's export VAT is claimed back, so its papers must be right. The
   * AGENT reads Chinese first («退税» is his word for it); the customs papers
   * are read at the border, so Russian leads and the Chinese word follows.
   * On the agent's file and the packing lists the row's cell names the WeChat
   * group and the prixod (`tax-refund-groups.ts`); on the invoice it holds
   * `TAX_REFUND_MARK`. Ordinary rows leave it blank.
   */
  taxRefundAgent: '退税 / Tax refund',
  taxRefundCustoms: 'Возврат НДС (退税) / Tax refund',
  /**
   * The same two marks as WORDS in the goods cell (the owner's item 6,
   * 2026-12-22: «oddiy belgi emas — tovar nomidan oldin tax refund yozuvi»):
   * before the name on the agent's file, both packing lists and the manifest,
   * never on the invoice, whose goods name goes to customs as it is.
   */
  taxRefundWord: '退税 / Tax refund',
  /** In the group's place while nobody has opened one for the prixod. */
  noRefundGroup: '群未建 / Группы нет / No group',
  /** Under the group of a prixod whose refund a person closed as «will not happen». */
  refundFailed: '不退税 / Возврата не будет / No refund',
  prixod: 'Приход / Receipt',
  prixods: 'приход(ов) / receipts',
  /** The prixod's client clears it on his own invoice (item 8) — why it is on this truck and not on our invoice. */
  clientInvoiceWord: '客户自带发票 / Инвойс клиента / Client’s own invoice',
  /** One such invoice may cover several prixods (2026-12-26): how many there are, and which prixod holds the file. */
  clientInvoices: '发票 / инвойс(ов) / invoices',
  clientInvoiceAt: '发票在 / Инвойс при приходе / Invoice with',
  /**
   * Sheet TAB names, not column headers: Excel rejects \ / ? * [ ] : in a
   * worksheet name, so these use a middle dot. (Slipping "Сводка / Summary"
   * in here made every manifest download fail with a 500.)
   */
  /** Lot tarkibi, «aralash»: every carton holds the mix — the cartons are on the first line. */
  sameCartons: '(в тех же коробках) / (same cartons)',
  sheetSummary: 'Сводка · Summary',
  sheetRefund: '退税 · Возврат НДС · Tax refund',
  sheetBoxes: 'Коробки · Boxes',
  total: 'ИТОГО / TOTAL',
  totalAmount: 'Общая сумма $ / Total amount $',
  unit: 'Ед.изм / Unit',
  weightKg: 'Вес, кг / Weight, kg',
} as const;

/**
 * A date on a document that leaves the company.
 *
 * dd.mm.yyyy, written as TEXT: it says the same thing at the border, in the
 * office and in a Chinese Excel, none of which agree about what a bare date
 * cell means. The packing-photo sheet has printed dates this way since it
 * shipped; the agent sheet needed the same rule, so it is stated once here
 * rather than typed a second time.
 *
 * `timeZone` is the WAREHOUSE the thing happened in, not the reader and not
 * the server. Every Chinese warehouse runs on UTC+8, so a truck unloaded at
 * 07:00 in Kashgar happened at 23:00 UTC the day before — printed in UTC it
 * carries yesterday's date, and the agent is being asked to approve cargo
 * against a sheet that says it arrived on a day nobody was working. UTC is
 * the default only because the older documents were written that way and a
 * date is better than a crash: an unknown zone falls back rather than
 * throwing in the middle of a document.
 */
export function docDate(value: Date, timeZone = 'UTC'): string {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(value);
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(value);
  }
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('day')}.${part('month')}.${part('year')}`;
}

/** A folded good's places and brutto stand in another row of the same invoice. */
export const inItem = (no: number) => `(в поз. ${no}) / (in item ${no})`;
