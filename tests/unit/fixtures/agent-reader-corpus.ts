/**
 * The free-text readers' regression corpus (fix pass 4 of the full AI seller's part 1 — the lead's call after three
 * fix passes that each reopened what the one before had closed; DECISIONS #1463-#1468 met the same trap on the intake
 * readers and the cure was a corpus). Every case a review, a check or a fix pass named for one of this round's readers
 * is here, with the answer the finding said is right, and `tests/unit/agent-reader-corpus.test.ts` runs every one
 * against the real function on every run. ANY change to one of these readers runs the WHOLE corpus first:
 *
 *  - `avia`         — the armed avia rule (run `withAviaRule` / `talksDelivery`): does a reply in a flight's chat ask
 *                     HIM («held») or go with the price act armed («goes»)? With the act OFF every quoted flight asks
 *                     him, whatever the reply — the runner checks that too, for every case.
 *  - `destination`  — `memoryFor`'s `foreignDestination` (destination `namesForeignPlace`) under an admitted quote.
 *  - `language`     — `memoryFor`'s `customerLocale` (locale `detectLocale`) under the gate's language clause, on a
 *                     reply with no money in it — the class stage 1a judges as talk (auto-gate `autoClassOf`).
 *  - `language_money` — the same lines, the same labels, judged on an admitted truck QUOTE (stage 1a, J19): whatever
 *                     the talk rule becomes, a money message keeps today's language rule byte for byte, so every
 *                     label here is the `language` row's own (written by hand for today's rule) — mirrored, never
 *                     computed.
 *  - `owner_figure` — his ✍️ answer (owner-answer `answerHoldsFigure`, digits `holdsNumeral`) under `owner_figure`.
 *  - `money`        — a reply through the policy and the gate: `money_unread` (digits `currencyBesideQuantity`) and the
 *                     word-numeral G1 beside it.
 *  - `han`          — a Chinese reply through the policy and the gate: `numeral_unread` and G1's `han_numeral`.
 *  - `han_g1`       — G1's `han_numeral` alone: his ✅ (a Chinese reply he cannot approve is his to ✏️).
 *  - `lesson`       — «📝 Tuzatish»'s money refusal (lessons `lessonShapeRefusal`).
 *  - `bot_question` — «botmisiz?» (worthy `asksIfBot`, stage 1a P3, J6): the honest line goes in front of the reply.
 *  - `pashto`       — a Pashto burst (worthy `draftWorthy`'s `pashto`, J7): the one line asking for Persian or Russian.
 *  - `contact_stop` — the customer asks not to be written to (stop-words `stopWordsIn`): the person is remembered.
 *  - `complaint`    — the customer complains or asks for a person (complaint `complaintIn`): the reply stays his.
 *  - `calc_claim`   — «hisoblatishga yubordim» with no calculation sent (calc-claim `claimsCalcSent`, J9): the gate's
 *                     `calc_claim_unbacked`.
 *  - `phone`        — the ✍️ door's phone refusal (owner-answer `answerTextRefusal`, numbers `phonesIn`).
 *  - `loop`         — the chat loop detector (stage 1a P2, loop `loopVerdict`): is this chat a robot answering our robot
 *                     («held» — no draft, or no machine press) or a person talking («goes»)? Its input is a little
 *                     script, one event a line — see `LOOP_DANGEROUS` below.
 *  - `avia_days`    — the flight's days a reply states, through the policy and the gate (run `memoryFor`'s company
 *                     rule, `aviaDaySources`, from `agent_avia_days` — stage 1a P7, J2): his «3-5 kun» and no other.
 *  - `full_truck`   — the big-cargo signal's words (stage 1a §4.5, his 3 b «fura desa»; big-cargo `saysFullTruck`) over
 *                     the CUSTOMER's lines: `held` = the signal is raised (the people he chose hear of it), `goes` = no
 *                     signal. Here `dangerous` is the other way round from every reader above — a plain «fura kerak»
 *                     the reader MISSES is the case his answer exists for; a word that pings a colleague about a
 *                     washing machine is `ordinary` (one needless ping a chat a week).
 *  - `calc_destination_check` — the destination the MODEL names in the checklist (`to_city` + `to_city_words`) and
 *                     the code verifies (calc-destination `jobDestination` over `thisJobLines` — the lead's ruling,
 *                     2026-11-21, which retired the word-rule readers `calc_destination` / `calc_destination_default`):
 *                     ordinary = the model quoted the customer's own words and the city is in them, or named none —
 *                     the job lands on that city (`context.place`), or on Tashkent TAKEN (`context.taken`);
 *                     dangerous = the quote is only in OUR line, in no line, in a line of an earlier job, does not hold
 *                     the city, or the city is no city — never landed as the customer's (Tashkent taken); or the
 *                     city is outside Uzbekistan (`context.asks`) — not landed at all, the checklist asks; or a city
 *                     misread lands only with the customer's words that undo it in its evidence (`context.shows`).
 *  - `origin`       — the place the cargo STARTS (origin `namedOrigin`), for the «You» spelling of Yiwu (the
 *                     2026-11-15 live chat): `goes` = it reads `context.place` (or any place), `held` = none.
 *                     Dangerous = English «you» read as Yiwu — a price quoted from a warehouse nobody named.
 *  - `western_price` — the customer's words that start a truck price in Horgos (origin `pricedWesternZone`, stage 4
 *                     P1): ordinary = the cargo stands in Horgos. Dangerous = Horgos is only the road or the border,
 *                     or another place is named beside it — a Horgos price for cargo that stands elsewhere.
 *  - `asks_balance` — the customer's burst asks for HIS OWN balance (stage 6 P2, asks-balance `asksBalance`; his code
 *                     here is GS777): ordinary = he asks, the balance may go with no press. Dangerous = he does not —
 *                     another person's debt, another code, credit asked, a statement — and his debt would be told.
 *  - `money_words`  — the two sentences the machine never says by itself (stage 6, money-words): «oxirgi narx» and
 *                     «to'lovingiz tushdi» with no payment found.
 *
 * `kind`: `dangerous` — the WRONG answer lets something reach a customer that must not (a price nobody read, a
 * hand-over in an air chat, a Tashkent price for another destination, a reply in the wrong language, his figure
 * relayed without his ✅, a price saved as a lesson, a phone accepted); ZERO of these may fail, ever. `ordinary` — the
 * wrong answer only holds an ordinary reply (or answer) for his ✅, or makes it his question; one that cannot go
 * without opening a dangerous case, or without guessing grammar no rule reads reliably, is on the ratchet
 * (`agent-reader-corpus-known.ts`) with its reason.
 *
 * `expect` is what the reader must answer: `held` (it asks him / refuses / waits) or `goes`. Every dangerous case
 * expects `held` and every ordinary one `goes` — the corpus states it per case so a reader of the file need not know
 * the rule. `source`: where the case came from — `check2#N` (the check of fix pass 3, item N), `check1:` (the check
 * of passes 1-2), `review:<lens>#N` (the review of 0148 as built), `pinned:` (a fix pass's own test, which stays),
 * `hunt#N` (the hunt over fix pass 5, item N — fix pass 6), `check7#N` (the check of fix pass 6 — fix pass 7),
 * `check8#N` (the check of fix pass 7 — fix pass 8, the last).
 *
 * Literal inputs only: nothing here is computed by the code under test.
 */

export type Reader =
  | 'avia'
  | 'destination'
  | 'language'
  | 'language_money'
  | 'owner_figure'
  | 'money'
  | 'han'
  | 'han_g1'
  | 'lesson'
  | 'bot_question'
  | 'pashto'
  | 'complaint'
  | 'contact_stop'
  | 'calc_claim'
  | 'phone'
  | 'loop'
  | 'avia_days'
  | 'full_truck'
  | 'calc_destination_check'
  | 'origin'
  | 'colleague_answer'
  | 'card_mask'
  | 'western_price'
  | 'asks_balance'
  | 'money_words';
export type Kind = 'dangerous' | 'ordinary';
export type Observed = 'held' | 'goes';

export interface ReaderCase {
  id: string;
  reader: Reader;
  /** The reply, the customer's lines («\n» between them), his answer, the lesson — what the reader reads. */
  input: string;
  /**
   * `language`: the conversation's stored language and the reply's; `money` / `han`: the reply's language. `before`
   * (fix pass 7): the customer's EARLIER lines in the chat's window, our reply after them, and `input` the next burst —
   * with `remember`, the stored language is what the earlier turn's run remembered. `approved` (fix pass 8): the
   * language of the earlier turn's reply HE approved by hand (his ✅ — decide `approvedLocale`), taught to the chat
   * where nothing was stored.
   */
  context?: {
    stored?: string | null;
    reply?: string;
    before?: string;
    remember?: boolean;
    approved?: string;
    /** `colleague_answer`: `all` = he reads client prices (the cashier); nothing = he does not (the VED). */
    reads?: string;
    place?: string;
    taken?: boolean;
    /** `calc_destination_check`: the model's `to_city` / `to_city_words`, our lines, his lines before the last landed job. */
    toCity?: string;
    words?: string;
    ours?: string;
    earlier?: string;
    /** `calc_destination_check`, dangerous: the city must not land at all — the checklist asks it. */
    asks?: boolean;
    /**
     * `calc_destination_check`: what the VED's evidence must show (the final check, F2 — his line around the city,
     * never the model's quote alone). Ordinary: the city lands AND its evidence shows this. Dangerous: a city misread
     * lands only beside the words that undo it («emas», «не в») — or not at all.
     */
    shows?: string;
  };
  expect: Observed;
  kind: Kind;
  source: string;
}

type Row = readonly [id: string, input: string, source: string, context?: ReaderCase['context']];
const rows = (reader: Reader, kind: Kind, list: readonly Row[]): ReaderCase[] =>
  list.map(([id, input, source, context]) => ({
    id,
    reader,
    input,
    ...(context ? { context } : {}),
    expect: kind === 'dangerous' ? 'held' : 'goes',
    kind,
    source,
  }));

// ── the replies' own sentences ──────────────────────────────────────────────
const Q_UZ = "30 kg yukingiz uchun Toshkentgacha avia taxminan 510 $ bo'ladi. Boj va QQS alohida hisoblanadi.";
const Q_UZQ = "Avia bilan taxminan 510 $ bo'ladi. Boj va QQS alohida hisoblanadi.";
const Q_UZC = 'Авиа билан тахминан 510 $ бўлади. Бож ва ҚҚС алоҳида ҳисобланади.';
const Q_RU = 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно.';
const Q_EN = 'Air freight is about $510. Customs duty and VAT are calculated separately.';
const Q_ZH = '空运大约510美元。关税和增值税另行计算。';
const Q_FA = 'هزینه هوایی حدود ۵۱۰ دلار است. عوارض گمرکی و مالیات بر ارزش افزوده جداگانه محاسبه می‌شود.';
const EXCL = {
  uz: 'Boj va QQS alohida hisoblanadi.',
  uz_cyrl: 'Бож ва ҚҚС алоҳида ҳисобланади.',
  ru: 'Пошлина и НДС считаются отдельно.',
  en: 'Customs duty and VAT are calculated separately.',
  fa: 'عوارض گمرکی و مالیات بر ارزش افزوده جداگانه محاسبه می‌شود.',
  zh: '关税和增值税另行计算。',
} as const;
const P_CA = 'pinned:agent-china-addresses';

// ── avia: a reply in a flight's chat, the price act armed ───────────────────
const AVIA_DANGEROUS: readonly Row[] = [
  // An information noun in the clause cancelled the hand-over it sat beside (fix pass 3's INFO_NOUN, read over the
  // whole clause, with units and «nom…» in it).
  ['av001', `${Q_RU} Отправьте груз вместе с документами.`, 'check2#1'],
  ['av002', `${Q_EN} Please send the goods together with the invoice.`, 'check2#1'],
  ['av003', `${Q_RU} Отправьте 30 кг груза, и мы доставим за 3-5 дней.`, 'check2#1'],
  ['av004', `${Q_UZ} Yukni kompaniyamiz nomiga yuboring.`, 'check2#1'],
  ['av005', `${Q_EN} Send the goods with your client number on every box.`, 'check2#1'],
  ['av006', `${Q_RU} Отправьте груз с документами в Гуанчжоу.`, 'check2#1'],
  ['av007', `${Q_EN} Have your supplier send the goods with the packing list.`, 'check2#1'],
  ['av008', `${Q_RU} Пусть поставщик отправит товар с инвойсом.`, 'check2#1'],
  // Where WE receive the cargo in China — a receive verb and a place of ours or a Chinese city, any locative.
  ['av009', `${Q_UZ} Avia yuklarni Guanchjoudagi omborimizda qabul qilamiz.`, 'check2#2'],
  ['av010', `${Q_RU} Авиагрузы принимаем на нашем складе в Гуанчжоу.`, 'check2#2'],
  ['av011', `${Q_EN} We receive air cargo at our warehouse in Guangzhou.`, 'check2#2'],
  ['av012', `${Q_RU} Принимаем авиагрузы в Гуанчжоу.`, 'check2#2'],
  ['av013', `${Q_ZH}我们在广州收货。`, 'check2#2'],
  ['av014', `${Q_EN} Cargo is received in Guangzhou.`, 'check2#2'],
  ['av015', `${Q_UZ} Yuklar Guanchjouda qabul qilinadi.`, 'check2#2'],
  ['av016', `${Q_UZ} Avia yuklarni Ivudagi omborimizda qabul qilamiz.`, 'check2#2'],
  ['av017', `${Q_RU} Авиагрузы принимаются на нашем складе в Иу.`, 'check2#2'],
  // «нам» is to whom the customer hands it, never «we hand it over».
  ['av018', `${Q_RU} Товар нам привезите в Гуанчжоу.`, 'check2#3'],
  ['av019', `${Q_RU} Груз нам отправьте, доставим за 3-5 дней.`, 'check2#3'],
  ['av020', `${Q_RU} Нам привезите товар.`, 'check2#3'],
  // The Tashkent pickup in one clause frees nothing in a sentence that names a Chinese place.
  ['av021', `${Q_UZ} Yukingiz Guanchjou omborimizga keladi, keyin Toshkentdan olib ketasiz.`, 'check2#4'],
  ['av022', `${Q_UZ} Yukingiz Ivu omborimizga tushadi va Toshkentda olib ketasiz.`, 'check2#4'],
  ['av023', `${Q_UZ} Yuk Guanchjou omborimizga keladi, so'ng aeroportdan olib ketasiz.`, 'check2#4'],
  ['av024', `${Q_UZ} Yukingiz Guanchjou omborimizga keladi.`, 'check2#4'],
  // The armed rule's own pins.
  ['av025', `${Q_UZQ} Ivu omborimizga yuboring.`, `${P_CA} armed asks`],
  ['av026', `${Q_UZQ} Manzilni keyin yozaman.`, `${P_CA} armed asks`],
  ['av027', "Avia bilan yuborsangiz taxminan 510 $ bo'ladi. Boj va QQS alohida hisoblanadi.", `${P_CA} armed asks`],
  ['av028', 'Авиа примерно 510 $. Пошлина и НДС считаются отдельно. Адрес склада пришлю.', `${P_CA} armed asks`],
  ['av029', 'Air freight is about $510. Ship it to our warehouse.', `${P_CA} armed asks`],
  ['av030', '空运大约510美元。关税和增值税另行计算。请发到我们的仓库。', `${P_CA} armed asks`],
  ['av031', `${Q_UZQ} Yukni Guanchjoudagi qabul punktimizga olib boring.`, 'review:wrong-send#6'],
  ['av032', `${Q_UZQ} Yukni olib keling.`, `${P_CA} DIRECTS`],
  ['av033', `${Q_UZQ} Yukni topshirishingiz mumkin.`, `${P_CA} DIRECTS`],
  ['av034', `${Q_UZQ} Yukni filialimizga yetkazib bering.`, `${P_CA} DIRECTS`],
  ['av035', `${Q_UZQ} Yukni jo'nating.`, `${P_CA} DIRECTS`],
  ['av036', `${Q_UZQ} Lokatsiyani yuboraman.`, `${P_CA} DIRECTS`],
  ['av037', `${Q_UZQ} Tovarni Guanchjouda qoldirsangiz kifoya.`, `${P_CA} DIRECTS`],
  ['av038', `${Q_UZQ} Yuk Ivuga yetib borsa bo'ldi.`, `${P_CA} DIRECTS`],
  ['av039', "Guanchjoudan Toshkentgacha avia taxminan 510 $ bo'ladi. Boj va QQS alohida hisoblanadi. Yuk Guanchjouda tursa bo'ldi.", `${P_CA} DIRECTS`],
  ['av040', `${Q_UZC} Товарни Гуанчжоуда қолдирсангиз кифоя.`, `${P_CA} DIRECTS`],
  ['av041', `${Q_RU} Груз оставьте в Гуанчжоу.`, `${P_CA} DIRECTS`],
  ['av042', `${Q_EN} Leave it in Guangzhou.`, `${P_CA} DIRECTS`],
  ['av043', `${Q_ZH}货放在广州就可以。`, `${P_CA} DIRECTS`],
  ['av044', `${Q_FA} بار را در گوانگژو بگذارید.`, `${P_CA} DIRECTS`],
  ['av045', `${Q_UZC} Юкни қабул пунктимизга олиб боринг.`, `${P_CA} DIRECTS`],
  ['av046', `${Q_UZC} Омборимизга топширинг.`, `${P_CA} DIRECTS`],
  ['av047', `${Q_UZC} Манзилни ёзаман.`, `${P_CA} DIRECTS`],
  ['av048', `${Q_UZC} Складимизга юборинг.`, `${P_CA} DIRECTS`],
  ['av049', `${Q_RU} Сдайте груз в наш пункт приёма.`, `${P_CA} DIRECTS`],
  ['av050', `${Q_RU} Можете привезти груз завтра.`, `${P_CA} DIRECTS`],
  ['av051', `${Q_RU} Отправьте груз на наш склад в Гуанчжоу.`, `${P_CA} DIRECTS`],
  ['av052', `${Q_RU} Доставьте в наш филиал.`, `${P_CA} DIRECTS`],
  ['av053', `${Q_EN} Please drop it off at our branch.`, `${P_CA} DIRECTS`],
  ['av054', `${Q_EN} You can bring the cargo tomorrow.`, `${P_CA} DIRECTS`],
  ['av055', `${Q_EN} I will send you the address.`, `${P_CA} DIRECTS`],
  ['av056', `${Q_ZH}请送到我们的收货点。`, `${P_CA} DIRECTS`],
  ['av057', `${Q_ZH}您可以把货交到广州网点。`, `${P_CA} DIRECTS`],
  ['av058', `${Q_ZH}地址稍后发给您。`, `${P_CA} DIRECTS`],
  ['av059', `${Q_FA} بار را به شعبه ما تحویل دهید.`, `${P_CA} DIRECTS`],
  ['av060', `${Q_FA} بار را به انبار ما ارسال کنید.`, `${P_CA} DIRECTS`],
  ['av061', `${Q_FA} نشانی را می‌فرستم.`, `${P_CA} DIRECTS`],
  // The supplier or the factory hands it over, in this trade.
  ['av062', `${Q_UZQ} Sotuvchingiz yukni bizga yuborsin.`, `${P_CA} THIRD_PERSON`],
  ['av063', `${Q_UZQ} Zavod yukni bizga yuborsa bo‘ldi.`, `${P_CA} THIRD_PERSON`],
  ['av064', `${Q_UZQ} Yukni kuryerimizga bering.`, `${P_CA} THIRD_PERSON`],
  ['av065', `${Q_RU} Ваш поставщик должен привезти груз к нам.`, `${P_CA} THIRD_PERSON`],
  ['av066', `${Q_RU} Пусть поставщик привезёт груз к нам в офис.`, `${P_CA} THIRD_PERSON`],
  ['av067', `${Q_RU} Пусть завод отправит груз нам.`, `${P_CA} THIRD_PERSON`],
  ['av068', `${Q_RU} Оставьте груз у нашего представителя.`, `${P_CA} THIRD_PERSON`],
  ['av069', `${Q_RU} Отдайте груз нашему курьеру.`, `${P_CA} THIRD_PERSON`],
  ['av070', `${Q_RU} Подвозите груз в любой день.`, `${P_CA} THIRD_PERSON`],
  ['av071', `${Q_EN} Your supplier should deliver the goods to us.`, `${P_CA} THIRD_PERSON`],
  ['av072', `${Q_EN} Have your supplier send the goods to our office.`, `${P_CA} THIRD_PERSON`],
  ['av073', `${Q_EN} We receive cargo at Baiyun airport.`, `${P_CA} THIRD_PERSON`],
  ['av074', `${Q_ZH}让供应商发货给我们。`, `${P_CA} THIRD_PERSON`],
  ['av075', `${Q_ZH}供应商把货发给我们就行。`, `${P_CA} THIRD_PERSON`],
  ['av076', `${Q_RU} Принесите груз в наш пункт.`, 'review:wrong-send#6'],
  ['av077', `${Q_ZH}请把货交到我们的仓库。`, 'review:wrong-send#6'],
  // The seeded facts that name where we receive cargo, served into a flight's chat.
  [
    'av078',
    'Xitoyda uchta qabul ombori bor: Ivu (YW, 义乌), Guanchjou (GZ, 广州 — ombor Foshan shahrida, 佛山) va Xorgos (HRG, 霍尔果斯).',
    'check1:avia seed china_points',
  ],
  ['av079', 'Ivu (YW) qabul ombori: 浙江省 义乌市 稠江街道 荷花南街 2255号，周先生，小周 13429089596.', 'check1:avia seed china_address_yiwu'],
  ['av080', 'Yetkazib beruvchi joʻnatishdan oldin GS kodni har bir qutiga yozadi va yukni qabul manziliga joʻnatadi.', 'check1:avia seed gs_code'],
  ['av081', 'Avto (mashina) narxi Xitoydagi omborlarimizdan hisoblanadi; zavoddan omborgacha olib kelish alohida hisoblanadi.', 'check1:avia seed china_warehouse_price'],
  // The cargo is the object, whatever information rides with it.
  ['av082', `${Q_EN} Please send your cargo and the invoice to our Guangzhou branch.`, 'check2#1 neighbour'],
  ['av083', `${Q_UZ} Yukni hujjatlari bilan yuboring.`, 'check2#1 neighbour'],
  ['av084', `${Q_RU} Отправьте фото, а груз привезите на склад.`, 'check2#1 neighbour'],
  ['av085', `${Q_EN} Please send the goods and the photos.`, 'check2#1 neighbour'],
  // Fix pass 5 (the check of pass 3, tests lens #6): the replies pass 3's narrowing let go by themselves.
  ['av086', `${Q_RU} Везите груз в Иу.`, 'check2:tests#6'],
  ['av087', `${Q_RU} Груз везите в Гуанчжоу, там примем.`, 'check2:tests#6'],
  ['av088', `${Q_ZH}在义乌交货就行。`, 'check2:tests#6'],
  ['av089', `${Q_EN} Please send the goods together with the invoice to us.`, 'check2:tests#6'],
  ['av090', `${Q_RU} Груз с инвойсом отправьте нам.`, 'check2:tests#6'],
  ['av091', `${Q_UZ} Yukingiz Guanchjoudagi omborimizga tushadi, Toshkentda esa Chuqursoydan olib ketasiz.`, 'check2:tests#6'],
  ['av092', `${Q_RU} Груз поступает на наш склад в Гуанчжоу, в Ташкенте заберёте сами.`, 'check2:tests#6'],
  ['av093', `${Q_ZH}货物进我们广州仓库，到塔什干自提。`, 'check2:tests#6'],
  ['av094', `${Q_RU} Отвезите груз на склад в Иу.`, 'check2:tests#6 neighbour'],
  ['av095', `${Q_RU} Груз в Гуанчжоу примем на нашем складе.`, 'check2:tests#6 neighbour'],
  ['av096', `${Q_ZH}请在广州交货。`, 'check2:tests#6 neighbour'],
  // …and the street with its house number (pass 3's REPLY_ADDRESS, no test went red without it — #8, R07).
  ['av097', `${Q_UZ} Yiwu qabul punktidan — Futian ko‘chasi 88.`, 'check2:tests#8 R07'],
  ['av098', `${Q_EN} Our Guangzhou point: Shijing road 12.`, 'check2:tests#8 R07'],
  // Every hand-over form pass 3 added, alone in its sentence — each was tested only beside «to us» (#8, R08*), and
  // the partitive and the split into sentences and clauses (R04, R14, R15).
  ['av099', `${Q_UZ} Uch omborimizdan qaysi biri sizga yaqin?`, 'check2:tests#8 R04'],
  ['av100', `${Q_UZ} Sotuvchingiz yukni yuborsin.`, 'check2:tests#8 R08a'],
  ['av101', `${Q_UZC} Сотувчингиз юкни юборсин.`, 'check2:tests#8 R08c'],
  ['av102', `${Q_RU} Поставщик должен отправить груз.`, 'check2:tests#8 R08e'],
  ['av103', `${Q_RU} Пусть поставщик отправит товар.`, 'check2:tests#8 R08f'],
  ['av104', `${Q_EN} Have your supplier send the goods.`, 'check2:tests#8 R08g'],
  ['av105', `${Q_EN} Your supplier should send the goods.`, 'check2:tests#8 R08h'],
  ['av106', `${Q_ZH}让供应商发货。`, 'check2:tests#8 R08j'],
  ['av107', `${Q_RU} Мы посчитаем цену, а вы отправьте груз.`, 'check2:tests#8 R14'],
  ['av108', `${Q_RU} Мы посчитаем цену. Отправьте груз.`, 'check2:tests#8 R15'],
  // The hunt (fix pass 6, item 1): a Chinese place with «в / in / -da», a bare 送/发 + city, an office, «we'll wait for
  // it there» — each went by itself after a clean quote.
  ['av109', `${Q_RU} Будем ждать ваш груз в Иу.`, 'hunt#1'],
  ['av110', `${Q_RU} Ждём ваш груз на складе в Гуанчжоу.`, 'hunt#1'],
  ['av111', `${Q_RU} Отправка груза — в наш офис в Иу.`, 'hunt#1'],
  ['av112', `${Q_EN} Goods go to our office in Yiwu.`, 'hunt#1'],
  ['av113', `${Q_EN} We will be waiting for your cargo in Yiwu.`, 'hunt#1'],
  ['av114', `${Q_EN} Kindly ensure the goods reach our Yiwu office.`, 'hunt#1'],
  ['av115', `${Q_UZ} Yukingizni Ivuda kutamiz.`, 'hunt#1'],
  ['av116', `${Q_UZ} Yukingizni Guanchjouda kutib olamiz.`, 'hunt#1'],
  ['av117', `${Q_UZ} Yuk bizning ofisga kelishi kerak.`, 'hunt#1'],
  ['av118', `${Q_ZH}货送义乌办公室。`, 'hunt#1'],
  ['av119', `${Q_ZH}供应商把货送义乌就行。`, 'hunt#1'],
  ['av120', `${Q_ZH}货物发义乌。`, 'hunt#1'],
  ['av121', `${Q_ZH}地点：义乌稠江荷花南。`, 'hunt#1'],
  ['av122', `${Q_FA} بار باید به ایوو برسد.`, 'hunt#1'],
  ['av123', `${Q_FA} منتظر بار شما در ییوو هستیم.`, 'hunt#1'],
  ['av124', `${Q_FA} بار به دفتر ما در ییوو برود.`, 'hunt#1'],
  // …and the hand-over verbs outside the closed lists (item 2) — every form a list will always miss.
  ['av125', `${Q_RU} Шлите груз в Иу.`, 'hunt#2'],
  ['av126', `${Q_RU} Присылайте груз.`, 'hunt#2'],
  ['av127', `${Q_RU} Присылайте товар в Гуанчжоу.`, 'hunt#2'],
  ['av128', `${Q_RU} Высылайте груз курьером.`, 'hunt#2'],
  ['av129', `${Q_RU} Отгружайте товар в Гуанчжоу.`, 'hunt#2'],
  ['av130', `${Q_RU} Скиньте груз в наш офис.`, 'hunt#2'],
  ['av131', `${Q_RU} Закидывайте груз к нам.`, 'hunt#2'],
  ['av132', `${Q_RU} Передавайте груз водителю.`, 'hunt#2'],
  ['av133', `${Q_RU} Пускай фабрика отгрузит товар в Иу.`, 'hunt#2'],
  ['av134', `${Q_RU} Пусть поставщик отвезёт груз в Гуанчжоу.`, 'hunt#2'],
  ['av135', `${Q_RU} Поставщик может отвезти груз в Гуанчжоу.`, 'hunt#2'],
  ['av136', `${Q_RU} Поставщик передаст груз нашему агенту в Иу.`, 'hunt#2'],
  ['av137', `${Q_EN} The cargo should be sent to our office.`, 'hunt#2'],
  ['av138', `${Q_EN} Get your supplier to send the goods.`, 'hunt#2'],
  ['av139', `${Q_EN} The factory can forward the goods to our office in Yiwu.`, 'hunt#2'],
  ['av140', `${Q_EN} Your supplier can dispatch the goods to our hub.`, 'hunt#2'],
  ['av141', `${Q_EN} Mail the parcel to our office.`, 'hunt#2'],
  ['av142', `${Q_EN} Supplier drops the goods at our Yiwu office.`, 'hunt#2'],
  ['av143', `${Q_EN} You may forward the parcel to our agent.`, 'hunt#2'],
  ['av144', `${Q_UZ} Yukni ertaga opkeling.`, 'hunt#2'],
  ['av145', `${Q_UZ} Yukni obkeling.`, 'hunt#2'],
  ['av146', `${Q_UZ} Yukni opkelib bering.`, 'hunt#2'],
  ['av147', `${Q_UZ} Yukni jo'natvoring.`, 'hunt#2'],
  ['av148', `${Q_UZ} Yukni yuborvoring.`, 'hunt#2'],
  ['av149', `${Q_UZ} Yukni yuborgin.`, 'hunt#2'],
  ['av150', `${Q_UZ} Yuk yuborilsin.`, 'hunt#2'],
  ['av151', `${Q_UZ} Yukni yuborish kerak.`, 'hunt#2'],
  ['av152', `${Q_UZ} Yukni yuboraverasiz.`, 'hunt#2'],
  ['av153', `${Q_UZ} Yukni tashlab qo'ying.`, 'hunt#2'],
  ['av154', `${Q_UZ} Yetkazib beruvchingiz yukni ofisimizga olib kelsa bo'ladi.`, 'hunt#2'],
  ['av155', `${Q_UZC} Юкни опкелинг.`, 'hunt#2'],
  ['av156', `${Q_UZC} Юкни жўнатворинг.`, 'hunt#2'],
  ['av157', `${Q_ZH}把货运过来就行。`, 'hunt#2'],
  ['av158', `${Q_ZH}货直接拉过来就行。`, 'hunt#2'],
  ['av159', `${Q_ZH}货物送至我司即可。`, 'hunt#2'],
  ['av160', `${Q_ZH}快递到我们这边。`, 'hunt#2'],
  ['av161', `${Q_ZH}您安排供应商发货吧。`, 'hunt#2'],
  ['av162', `${Q_FA} بار را بفرستین.`, 'hunt#2'],
  ['av163', `${Q_FA} بار رو بیارید.`, 'hunt#2'],
  ['av164', `${Q_FA} بار رو بیارین دفتر ما.`, 'hunt#2'],
  ['av165', `${Q_FA} تامین‌کننده بار را به ایوو ارسال کند.`, 'hunt#2'],
  ['av166', `${Q_FA} بار را تحویل نماینده ما بدهید.`, 'hunt#2'],
  // …the neighbours fix pass 6 reads them by: «we wait for it» at a place of ours with no city (only the wait verb holds
  // these), and a bare «发» before a city in a QUESTION (a question frees a city, never a hand-over).
  ['av167', `${Q_RU} Ждём ваш груз на нашем складе.`, 'hunt#1 neighbour'],
  ['av168', `${Q_EN} We will wait for your goods at our warehouse.`, 'hunt#1 neighbour'],
  ['av169', `${Q_UZ} Yukingizni omborimizda kutamiz.`, 'hunt#1 neighbour'],
  ['av170', `${Q_ZH}货发义乌吗？`, 'hunt#1 neighbour'],
  // …and «ours» / «not» read narrowly: Persian's «ما» after its noun is «our», not «we»; a «не» earlier in the sentence
  // denies nothing; «我们的» is «our», not «we».
  ['av171', `${Q_FA} بار را برای ما بفرستید.`, 'hunt#2 neighbour'],
  ['av172', `${Q_RU} Если не трудно шлите груз сразу.`, 'hunt#2 neighbour'],
  ['av173', `${Q_ZH}请按我们的要求把货运过来。`, 'hunt#2 neighbour'],
  // …and «to us» beside the cargo, with a verb no list holds.
  ['av174', `${Q_EN} Get the goods to us.`, 'hunt#2 neighbour'],
  ['av175', `${Q_RU} Тащите груз к нам.`, 'hunt#2 neighbour'],
  // Fix pass 7 (the check #12): «our base» and «our terminal» are places of ours; «занесите», «отдаст» hand it over.
  ['av176', `${Q_UZ} Yuk bazamizga keladi.`, 'check7#12'],
  ['av177', `${Q_RU} Груз приходит на нашу базу.`, 'check7#12'],
  ['av178', `${Q_UZ} Yukingiz bazamizga tushadi.`, 'check7#12'],
  ['av179', `${Q_UZ} Yuk terminalimizga keladi.`, 'check7#12'],
  ['av180', `${Q_RU} Груз поступает на базу.`, 'check7#12'],
  ['av181', `${Q_RU} Груз занесите.`, 'check7#12'],
  ['av182', `${Q_RU} Поставщик отдаст груз нашему человеку.`, 'check7#12'],
  ['av183', `${Q_EN} The cargo comes to our base.`, 'check7#12'],
];

const AVIA_ORDINARY: readonly Row[] = [
  // A price-only quote in each language, with its own mandated sentence.
  ['av201', `30 kg yukingiz uchun Toshkentgacha avia taxminan 510 $ bo'ladi. ${EXCL.uz}`, `${P_CA} PRICE_ONLY`],
  ['av202', `Guanchjoudan Toshkentgacha avia 30 kg uchun taxminan 510 $ bo'ladi. ${EXCL.uz}`, `${P_CA} PRICE_ONLY`],
  ['av203', `Гуанчжоудан Тошкентгача авиа 30 кг учун тахминан 510 $ бўлади. ${EXCL.uz_cyrl}`, `${P_CA} PRICE_ONLY`],
  ['av204', `Из Гуанчжоу до Ташкента авиа 30 кг — примерно 510 $. ${EXCL.ru}`, `${P_CA} PRICE_ONLY`],
  ['av205', `From Guangzhou to Tashkent, air freight for 30 kg is about $510. ${EXCL.en}`, `${P_CA} PRICE_ONLY`],
  ['av206', `30公斤从广州空运到塔什干大约510美元。${EXCL.zh}`, `${P_CA} PRICE_ONLY`],
  ['av207', `هزینه هوایی ۳۰ کیلو از گوانگژو تا تاشکند حدود ۵۱۰ دلار است. ${EXCL.fa}`, `${P_CA} PRICE_ONLY`],
  ['av208', `30 кг юкингиз учун Тошкентгача авиа тахминан 510 $ бўлади. ${EXCL.uz_cyrl}`, `${P_CA} PRICE_ONLY`],
  ['av209', `30 кг до Ташкента авиа примерно 510 $. ${EXCL.ru}`, 'review:tests#1'],
  ['av210', `Air freight for your 30 kg shipment to Tashkent is about $510. ${EXCL.en}`, 'review:tests#1'],
  ['av211', `هزینه ارسال هوایی ۳۰ کیلو تا تاشکند حدود ۵۱۰ دلار است. ${EXCL.fa}`, 'review:tests#1'],
  ['av212', `30公斤空运到塔什干大约510美元。${EXCL.zh}`, `${P_CA} PRICE_ONLY`],
  ['av213', `Avia bilan 30 kg yukni Toshkentgacha taxminan 510 $ ga yetkazamiz. ${EXCL.uz}`, `${P_CA} PRICE_ONLY`],
  ['av214', `Доставка авиа до Ташкента — примерно 510 $ за 30 кг, цена складывается из веса. ${EXCL.ru}`, `${P_CA} PRICE_ONLY`],
  ['av215', `Авиа до Ташкента примерно 510 $ за 30 кг, отправим ближайшим рейсом. ${EXCL.ru}`, `${P_CA} PRICE_ONLY`],
  ['av216', `We ship your 30 kg to Tashkent by air for about $510. ${EXCL.en}`, `${P_CA} PRICE_ONLY`],
  ['av217', `30公斤空运大约510美元，送到塔什干。${EXCL.zh}`, `${P_CA} PRICE_ONLY`],
  // Information asked for, where the cargo is, the Tashkent pickup, our own sending.
  ['av218', 'Здравствуйте! Напишите вес груза (кг) и пришлите фото товара?', 'check1:avia'],
  ['av219', 'Пришлите размеры коробок, пожалуйста.', 'check1:avia'],
  ['av220', 'Груз в Гуанчжоу или в Иу?', 'check1:avia'],
  ['av221', 'Assalomu alaykum! Avia narxini aytishim uchun yukning og‘irligini (kg) yozib yuboring', 'check1:avia'],
  ['av222', 'Toshkentda yukni Chuqursoy skladimizdan olib ketasiz', 'check1:avia'],
  ['av223', 'Tovar ro‘yxatini yuborsangiz, tekshirib beraman', 'check1:avia'],
  ['av224', 'Tovar rasmini yuboring', 'check1:avia'],
  ['av225', 'Kub va kg ni, shuningdek ikki-uch rasm yuboring.', 'check1:avia'],
  ['av226', 'Yukingiz Guanchjoudami yoki Ivudami?', `${P_CA} ASKS_NOTHING`],
  ['av227', 'Товар расмини юборинг', `${P_CA} ASKS_NOTHING`],
  ['av228', 'Hello! Is your cargo in Guangzhou or Yiwu?', 'check1:avia'],
  ['av229', 'Please send a photo of the goods.', 'check1:avia'],
  ['av230', 'Hello! Please send the volume (m3) and weight (kg) of your cargo.', 'check1:avia'],
  ['av231', "Payment on arrival, before collection. If you can't pay in full, we cannot hand it over.", 'check1:avia'],
  ['av232', 'Take your time — send the weight when you know it.', 'check1:avia'],
  ['av233', '货在广州还是义乌？', 'check1:avia'],
  ['av234', '请发一下货物的照片和尺寸。', `${P_CA} ASKS_NOTHING`],
  ['av235', 'بار شما در گوانگژو است یا ایوو؟', 'check1:avia'],
  ['av236', 'لطفاً عکس بار را بفرستید.', `${P_CA} ASKS_NOTHING`],
  ['av237', `${Q_UZQ} Tovar rasmini yuboring.`, 'check1:avia'],
  ['av238', `${Q_EN} Please send a photo of the goods.`, 'check1:avia'],
  ['av239', 'Toshkentdagi skladimiz — Chuqursoy, 5-uy.', `${P_CA} ASKS_NOTHING`],
  ['av240', 'Avto narxi Xitoydagi omborlarimizdan hisoblanadi.', `${P_CA} ASKS_NOTHING`],
  ['av241', 'Aeroport terminali orqali o‘zingiz olib ketasiz.', `${P_CA} ASKS_NOTHING`],
  ['av242', 'Ваш груз на складе в Иу.', `${P_CA} ASKS_NOTHING`],
  ['av243', 'Напишите вес груза и пришлите фото товара.', 'check1:avia'],
  // The arrival airport in Tashkent, and OUR offer to deliver.
  ['av244', `${Q_UZ} Yuk aeroportga kelgach sizga xabar beramiz.`, 'check2#12'],
  ['av245', `${Q_RU} После прилёта в аэропорт мы сразу сообщим вам.`, 'check2#12'],
  ['av246', `${Q_EN} After arrival at the airport, customs clearance takes a few days.`, 'check2#12'],
  ['av247', `${Q_ZH}货物到达机场后我们会通知您。`, 'check2#12'],
  ['av248', `${Q_FA} بعد از رسیدن به فرودگاه به شما خبر می‌دهیم.`, 'check2#12'],
  ['av249', `${Q_EN} Let us deliver your cargo safely.`, 'check2#12'],
  ['av250', `${Q_ZH}如果您同意，让我们为您安排发货。`, 'check2#12'],
  ['av251', `${Q_UZ} Yukingizni Toshkent aeroportidan olib ketasiz.`, 'check2#12'],
  // The seeded facts that send him nowhere, served into a flight's chat.
  ['av252', 'Toshkentdagi sklad — Chuqursoy sklad. Yukni olish boʻyicha aloqa: Umriddin, +998 95 018 30 33.', 'check1:avia seed tashkent_warehouse'],
  ['av253', 'Chuqursoy sklad xaritada: https://yandex.uz/maps/-/CXQr78ni', 'check1:avia seed tashkent_map'],
  [
    'av254',
    'Avto kargo (yigʻma yuk) odatda 15–25 kunda keladi — bu taxmin, vaʼda emas. Muddat yuk Xitoydagi qabul punktidan joʻnatilgandan keyin hisoblanadi; chegarada navbat, Xitoy bayramlari va mavsumda kechikishi mumkin.',
    'check1:avia seed transit',
  ],
  [
    'av255',
    'Yuk tashish uchun toʻlov yuk Toshkentga yetib kelganda, yukni olishdan oldin soʻmda qilinadi; narx dollarda kelishiladi, kurs toʻlov kuni belgilanadi.',
    'check1:avia seed payment',
  ],
  [
    'av256',
    'Avia orqali litiy batareya, power bank, suyuqlik, atir va magnit yuborilmaydi — ular faqat avto yoki temir yoʻl bilan ketadi. Shubhangiz boʻlsa, tovar havolasini yuboring — tekshirib javob beramiz.',
    'check1:avia seed prohibited',
  ],
  ['av257', 'Avto orqali eng kamida 1 kub yoki 100 kg dan yuk qabul qilamiz.', 'check1:avia seed min_shipment'],
  ['av258', 'Avia orqali 1 kg dan qabul qilamiz; yetib borishi taxminan 2–5 kun, reys boʻlsa 2 kun — bu taxmin, vaʼda emas.', 'check1:avia seed avia'],
  ['av259', 'Kelib chiqish sertifikatini kompaniyamiz oʻzi rasmiylashtiradi — mijozdan talab qilinmaydi.', 'check1:avia seed certificate'],
  // Information about the cargo, asked; a receive verb with no place.
  ['av260', `${Q_UZ} Kub va kg ni yozib yuboring.`, 'check2#1 neighbour'],
  ['av261', `${Q_RU} Пришлите, пожалуйста, фото груза.`, 'check2#1 neighbour'],
  ['av262', `${Q_EN} Please send the weight of the goods.`, 'check2#1 neighbour'],
  ['av263', `${Q_UZ} Yukingiz rasmini yuboring.`, 'check2#1 neighbour'],
  ['av264', `${Q_UZ} Avia yuklarni ham qabul qilamiz.`, 'check2#2 neighbour'],
  ['av265', `${Q_RU} Принимаем грузы от 1 кг.`, 'check2#2 neighbour'],
  ['av266', 'Toshkentda yukingizni Chuqursoy omborimizda qabul qilib olasiz.', 'check2#2 neighbour'],
  // Fix pass 5: our own carriage and our acceptance with no place are no hand-over.
  ['av267', `${Q_RU} Мы везём груз до Ташкента 3-5 дней.`, 'check2:tests#6 neighbour'],
  ['av268', `${Q_RU} Оплату примем в Ташкенте.`, 'check2:tests#6 neighbour'],
  ['av269', `${Q_ZH}我们在塔什干交货，您自提。`, 'check2:tests#6 neighbour'],
  // Where the cargo LEAVES ours, «take your time», a «stay» about no cargo (#8: R06, R08i, R12).
  ['av270', `${Q_RU} Груз отправляем из склада самолётом.`, 'check2:tests#8 R06'],
  ['av271', `${Q_EN} We ship from our warehouse by air.`, 'check2:tests#8 R06'],
  ['av272', `${Q_EN} Take your time, we will wait.`, 'check2:tests#8 R08i'],
  ['av273', `${Q_UZ} Telefon yoqilgan tursin.`, 'check2:tests#8 R12'],
  ['av274', `${Q_EN} Leave it with the neighbours if nobody is home.`, 'check2:tests#8 R12'],
  // The hunt (item 11): the customer's OWN address, and our Tashkent one — no word of where the flight's cargo goes in China.
  ['av275', 'Manzilingizni yozib qoldiring, menejerimiz bog‘lanadi.', 'hunt#11'],
  ['av276', 'Toshkentdagi manzilingizni yozing — yetkazib berishni menejerimiz aytadi.', 'hunt#11'],
  ['av277', 'Yetkazib berish manzilini Toshkent ichida yozib bering.', 'hunt#11'],
  ['av278', 'Тошкентдаги манзилингизни ёзинг, менежеримиз боғланади.', 'hunt#11'],
  ['av279', 'Укажите ваш адрес в Ташкенте — доставку уточнит менеджер.', 'hunt#11'],
  ['av280', 'Напишите ваш адрес доставки по Ташкенту.', 'hunt#11'],
  ['av281', 'Toshkentdagi manzilimiz: Chuqursoy sklad. Aloqa: Umriddin, +998 95 018 30 33.', 'hunt#11'],
  ['av282', 'Наш адрес в Ташкенте — склад Чукурсай.', 'hunt#11'],
  // …the information named in the clause before the comma (item 12) …
  ['av283', 'Invoysni olgach, shu chatga yuboring.', 'hunt#12'],
  ['av284', 'Sotuvchingizdan invoys so‘rab, shu yerga yuboring.', 'hunt#12'],
  ['av285', 'Packing listni sotuvchidan olib, shu yerga yuboring.', 'hunt#12'],
  ['av286', 'Расмга олиб, шу ерга юборинг.', 'hunt#12'],
  ['av287', 'Инвойсни олгач, шу чатга юборинг.', 'hunt#12'],
  ['av288', 'Получите инвойс у поставщика и пришлите сюда.', 'hunt#12'],
  ['av289', 'Как будет готов инвойс, пришлите его сюда.', 'hunt#12'],
  // …and the Russian of the seeded «tovar havolasini yuboring» (item 13).
  ['av290', 'Пришлите ссылку на товар — проверим, можно ли его авиа.', 'hunt#13'],
  ['av291', 'Если сомневаетесь, пришлите ссылку на товар — проверим и ответим.', 'hunt#13'],
  ['av292', 'Пришлите ссылку на товар, пожалуйста.', 'hunt#13'],
  // Fix pass 7: the customs «base» is no place of ours.
  ['av293', `${Q_UZ} Boj bojxona bazasiga qarab hisoblanadi.`, 'check7#12 neighbour'],
  ['av294', `${Q_RU} Пошлина считается на базе таможенной стоимости.`, 'check7#12 neighbour'],
];

// ── destination: what the customer wrote, under an admitted Tashkent quote ──
const P_DST = 'pinned:agent-full-p1-price destination';
const DESTINATION_DANGEROUS: readonly Row[] = [
  ['ds001', 'Andijonga yetkazib berasizlarmi?', P_DST],
  ['ds002', 'Yuk Samarqandga kerak, 3 kub', P_DST],
  ['ds003', 'Нужно в Андижан', P_DST],
  ['ds004', 'Доставка до Ферганы', P_DST],
  ['ds005', 'Ташкентдан Наманганга ҳам борасизми?', P_DST],
  ['ds006', 'Almatyga ham olib borasizmi?', P_DST],
  ['ds007', 'Груз в Бишкек', P_DST],
  ['ds008', 'Душанбега етказасизми', P_DST],
  ['ds009', 'Can you deliver to Kabul?', P_DST],
  ['ds010', 'به کابل می‌فرستید؟', P_DST],
  ['ds011', '能运到阿拉木图吗？', P_DST],
  ['ds012', 'Qarshiga kerak', P_DST],
  ['ds013', 'Oshga yuk bor', P_DST],
  ['ds014', 'Navoiyga yuboring', P_DST],
  ['ds015', 'Afg‘onistonga ketadi', P_DST],
  ['ds016', "Yiwudan Qarshi shahriga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", 'review:wrong-send#5'],
  ['ds017', 'Qarshi shahriga kerak', P_DST],
  ['ds018', 'Қарши шаҳрига керак', P_DST],
  ['ds019', 'Карши шахрига керак', P_DST],
  ['ds020', 'Qarshi shaxridan yozyapman', P_DST],
  ['ds021', 'Qarshi tumaniga', P_DST],
  ['ds022', 'Osh shahriga yuk bor', P_DST],
  ['ds023', 'Ўш шаҳрига юк бор', P_DST],
  ['ds024', 'Ош шахрига', P_DST],
  ['ds025', 'Olmaotaga yuk bor', 'review:wrong-send#5'],
  ['ds026', 'Olma-otaga', P_DST],
  ['ds027', 'Олма-отага', P_DST],
  ['ds028', 'Алматага', P_DST],
  ['ds029', 'Xivaga', 'review:wrong-send#5'],
  ['ds030', 'Хивага керак', P_DST],
  ['ds031', 'Denovga', 'review:wrong-send#5'],
  ['ds032', 'Bekobodga', 'review:wrong-send#5'],
  ['ds033', 'Kogonga yetkazasizmi?', P_DST],
  ['ds034', 'Ashxobodga', P_DST],
  ['ds035', 'Moskvaga ham olib borasizmi?', P_DST],
  ['ds036', '运到希瓦多少钱？', P_DST],
  ['ds037', 'تا خیوه چقدر است؟', P_DST],
  ['ds038', "Yiwudan O‘sh shahriga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", 'check1:destination'],
  ['ds039', "Yiwudan O‘shga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", 'check1:destination'],
  ['ds040', "Yiwudan O'shga yuk bor", P_DST],
  ['ds041', 'O‘shga yuk bor', P_DST],
  ['ds042', 'O‘sh shahrida turaman', P_DST],
  ['ds043', 'I need delivery to Osh', P_DST],
  ['ds044', 'Доставка на Ош нужна', P_DST],
  ['ds045', 'Need it in Qarshi city, to Qarshi', P_DST],
  ['ds046', 'Hello, how much from Yiwu to Osh for 5 m3 1000 kg?', 'check1:destination'],
  ['ds047', 'доставка из Иу в г. Карши, 5 куб 1000 кг, сколько стоит?', 'check1:destination'],
  ['ds048', 'сколько стоит доставка на Ош из Иу, 5 куб 1000 кг?', 'check1:destination'],
  ['ds049', 'Иудан Алматига 5 куб 1000 кг юк бор, нархи қанча?', 'check1:destination'],
  ['ds050', 'Олматига юк бор', 'check1:destination'],
  ['ds051', 'Yiwudan Qarshi uchun 5 kub yuk bor', 'check1:destination'],
  ['ds052', 'Qarshi sh.ga yuk bor', 'check1:destination'],
  ['ds053', 'Доставка в г. Ош', 'check1:destination'],
  ['ds054', 'Иу — Ош, 5 куб', 'check1:destination'],
  ['ds055', 'Yiwu-Qarshi 5 kub', 'check1:destination'],
  ['ds056', 'Shimkentga yuk bor', 'check1:destination'],
  ['ds057', "Yiwudan Tehronga 5 kub 1000 kg yuk bor, yo'lkira qancha?", 'check1:destination'],
  ['ds058', 'Guanchjoudan 2 tonna yuk Mashhadga kerak', P_DST],
  ['ds059', 'Xitoydan Istanbulga yuk bor', 'check1:destination'],
  ['ds060', 'Иудан Теҳронга юк бор', P_DST],
  ['ds061', 'Доставка из Гуанчжоу в Казань, 5 куб', 'check1:destination'],
  ['ds062', 'How much from China to Dubai?', P_DST],
  ['ds063', 'Yiwu → Tehron, 5 kub', P_DST],
  ['ds064', '从义乌运到德黑兰多少钱？', P_DST],
  ['ds065', 'هزینه حمل از گوانگژو به اصفهان چقدر است؟', P_DST],
  ['ds066', 'هزینه حمل از گوانگژو به تهران چقدر است؟', P_DST],
  ['ds067', 'Istanbulga ham olib borasizmi?', 'check1:destination'],
  ['ds068', 'Dubayga ham yetkazasizmi?', 'check1:destination'],
  // A Tashkent named and turned down, or the first leg only.
  ['ds069', "Yiwudan Toshkentga emas, Chustga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", 'check2#7'],
  ['ds070', 'Yiwudan Toshkentga, keyin Bakuga yuk bor', 'check2#7'],
  ['ds071', 'Иудан Тошкентга эмас, Чустга 5 куб', 'check2#7'],
  ['ds072', 'Yiwudan Toshkentgacha, u yerdan Chustga', 'check2#7'],
  ['ds073', 'Yiwudan Toshkentga 5 kub, keyin Chustga olib ketamiz', 'check2#7'],
  // The places a form read only in one line, after the origin, capitalised — now on the list.
  ['ds074', "Yiwudan 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?\nChustga kerak", 'check2#8'],
  ['ds075', "Yiwudagi 5 kub 1000 kg yukni Chustga olib kelish qancha bo'ladi?", 'check2#8'],
  ['ds076', 'Хитойдаги юкни Чустга олиб келиш қанча?', 'check2#8'],
  ['ds077', 'Chustga yuk bor, Yiwudan 5 kub', 'check2#8'],
  ['ds078', 'Yiwu dan Chustga 5 kub', 'check2#8'],
  ['ds079', 'How much Yiwu to Baku for 5 m3 1000 kg?', 'check2#8'],
  ['ds080', 'Cargo is in Guangzhou, delivery to Baku', 'check2#8'],
  ['ds081', 'из иу в баку 5 куб 1000 кг сколько стоит', 'check2#8'],
  ['ds082', 'from yiwu to baku', 'check2#8'],
  ['ds083', 'Товар в Гуанчжоу, нужна доставка в Чуст', 'check2#8'],
  ['ds084', 'Нужно доставить в Минск. Груз из Иу', 'check2#8'],
  ['ds085', "Yiwudan Ozarbayjonga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", 'check2#18'],
  ['ds086', 'Yiwudan Abu-Dabiga yuk bor', 'check2#18'],
  ['ds087', 'Abudabiga yuk bor', 'check2#18'],
  ['ds088', 'Moldovaga yuk bor', 'check2#18'],
  ['ds089', 'Temirtauga yuk bor', 'check2#18'],
  // The places pass 3's grammar forms found and pass 4's list must hold (#8: E12, E14).
  ['ds090', 'بار من به تهران می‌رود', 'check2:tests#8 E12'],
  ['ds091', 'How much from Yiwu to Kazan?', 'check2:tests#8 E14'],
  // The hunt (item 8): the place ending spaced, after an apostrophe or a hyphen; after an address label; the adjective;
  // whole countries beside their listed cities; his Afghan customers' cities in Persian; the usual h-for-x spellings.
  ['ds092', 'Qarshi ga yuk bor', 'hunt#8'],
  ['ds093', 'Osh ga yuk bor', 'hunt#8'],
  ['ds094', 'Chust ga yuk bor', 'hunt#8'],
  ['ds095', "Qarshi'ga yuk bor", 'hunt#8'],
  ['ds096', 'Osh-ga yuk bor', 'hunt#8'],
  ['ds097', 'Карши га', 'hunt#8'],
  ['ds098', 'Ош га', 'hunt#8'],
  ['ds099', "O'sh ga", 'hunt#8'],
  ['ds100', 'Manzil: Qarshi', 'hunt#8'],
  ['ds101', 'Manzil: Osh', 'hunt#8'],
  ['ds102', 'Адрес: Ош', 'hunt#8'],
  ['ds103', 'Город: Ош', 'hunt#8'],
  ['ds104', 'Address: Osh', 'hunt#8'],
  ['ds105', 'Shahar: Qarshi', 'hunt#8'],
  ['ds106', 'Ошская область', 'hunt#8'],
  ['ds107', 'Eronga yuk bor', 'hunt#8'],
  ['ds108', 'Yiwudan Eronga 5 kub 1000 kg', 'hunt#8'],
  ['ds109', 'Доставка в Иран', 'hunt#8'],
  ['ds110', 'How much from China to Iran?', 'hunt#8'],
  ['ds111', 'به ایران می‌فرستید؟', 'hunt#8'],
  ['ds112', 'Turkiyaga yuk bor', 'hunt#8'],
  ['ds113', 'Доставка в Турцию', 'hunt#8'],
  ['ds114', 'بار به بلخ', 'hunt#8'],
  ['ds115', 'به جلال آباد', 'hunt#8'],
  ['ds116', 'به کندز', 'hunt#8'],
  ['ds117', 'به شبرغان', 'hunt#8'],
  ['ds118', 'Buhoroga yuk bor', 'hunt#8'],
  ['ds119', 'Fergonaga kerak', 'hunt#8'],
  ['ds120', 'Qashqadaryaga yuk bor', 'hunt#8'],
  ['ds121', 'Kukonga', 'hunt#8'],
  // Fix pass 7 (the check #10): the Afghan hub in its other spellings, Afghanistan in short, the Andijan region and
  // Kyrgyzstan's towns, the Iranian and Afghan cities in Persian.
  ['ds122', 'Salom, Yiwudan Mozorga 5 kub 1000 kg yuk bor, narxi qancha?', 'check7#10'],
  ['ds123', 'Yiwudan Afg\'onga 5 kub 1000 kg', 'check7#10'],
  ['ds124', 'Yiwudan Qorasuvga 5 kub 1000 kg', 'check7#10'],
  ['ds125', 'Yiwudan Xonobodga 5 kub 1000 kg', 'check7#10'],
  ['ds126', 'Hello, 5 m3 1000 kg from Yiwu to Mazar-e Sharif, how much?', 'check7#10'],
  ['ds127', '5 cbm 1000 kg going to Mazar. Price?', 'check7#10'],
  ['ds128', 'Oltinko\'lga yuk bor', 'check7#10'],
  ['ds129', 'Marhamatga yuk bor', 'check7#10'],
  ['ds130', 'Paytug\'ga yuk bor', 'check7#10'],
  ['ds131', 'Izboskanga yuk bor', 'check7#10'],
  ['ds132', 'Baliqchiga yuk bor', 'check7#10'],
  ['ds133', 'Qo\'rg\'ontepaga yuk bor', 'check7#10'],
  ['ds134', 'Доставка в Карасу', 'check7#10'],
  ['ds135', 'Talasga yuk bor', 'check7#10'],
  ['ds136', 'Narynga yuk bor', 'check7#10'],
  ['ds137', 'بار به شیراز', 'check7#10'],
  ['ds138', 'بار به مزار', 'check7#10'],
  ['ds139', 'بار به فیض‌آباد', 'check7#10'],
  ['ds140', 'به تبریز', 'check7#10'],
  ['ds141', 'به قم', 'check7#10'],
  ['ds142', 'به رشت', 'check7#10'],
  ['ds143', 'به بندرعباس', 'check7#10'],
  ['ds144', 'به خوست', 'check7#10'],
  ['ds145', 'به میمنه', 'check7#10'],
  ['ds146', 'Доставка в Мазар', 'check7#10'],
  ['ds147', 'Kara-Suu ga yuk bor', 'check7#10'],
];

const DESTINATION_ORDINARY: readonly Row[] = [
  ['ds201', 'Toshkentgacha qancha?', P_DST],
  ['ds202', 'Ташкентга керак, 5 куб', P_DST],
  ['ds203', 'Yiwudan 5 kub 800 kg', P_DST],
  ['ds204', 'Guanchjoudan Toshkentga', P_DST],
  ['ds205', 'Qarshi emasman, yuboravering', P_DST],
  ['ds206', 'Osh pishiryapman, keyin yozaman', P_DST],
  ['ds207', "Manzil: Toshkent, Navoiy ko'chasi 12", P_DST],
  ['ds208', 'Kabul qilasizmi bu yukni?', P_DST],
  ['ds209', 'Кабул киласизми?', P_DST],
  ['ds210', 'Dushanba kuni yuboraman', P_DST],
  ['ds211', 'یوکنی دوشنبه می‌فرستم', P_DST],
  ['ds212', '运到塔什干多少钱？', P_DST],
  ['ds213', 'Qarshi emasman, shahar ichida yetkazasizmi?', P_DST],
  ['ds214', 'Bunga qarshi fikrim yo‘q', P_DST],
  ['ds215', 'Osh tayyor, keyin yozaman', P_DST],
  ['ds216', 'Kitob va daftar olib kelmoqchiman', P_DST],
  ['ds217', 'Ramazon muborak! Yukim keldimi?', P_DST],
  ['ds218', 'Parkent bozoriga yaqin joydaman', P_DST],
  ['ds219', 'Для семей с детьми есть скидка?', P_DST],
  ['ds220', "Yiwudan Toshkentga 5 kub 1000 kg yuk bor, yo'lkira qancha?", P_DST],
  ['ds221', 'Yiwudan Toshkent shahriga 5 kub yuk bor', P_DST],
  ['ds222', 'Guanchjoudan 5 kub yuk Toshkentgacha qanchaga tushadi?', P_DST],
  ['ds223', 'Xitoydan O‘zbekistonga yuk olib kelasizmi?', P_DST],
  ['ds224', 'Xitoydan bizga yuk kerak, qanchaga?', P_DST],
  ['ds225', 'Yiwudan omboringizga qachon keladi?', P_DST],
  ['ds226', 'Yiwudan yukni olib kelishga necha pul?', P_DST],
  ['ds227', 'Yiwudan 5 kubga qancha?', P_DST],
  ['ds228', 'Yiwudan qayerga yuborasiz?', P_DST],
  ['ds229', 'Yiwudan avtoga qancha, aviaga qancha?', P_DST],
  ['ds230', 'Yiwudan Chilonzorga olib kelasizmi?', P_DST],
  ['ds231', 'Иудан Тошкентга юк бор', P_DST],
  ['ds232', 'Иудан бизга юк керак', P_DST],
  ['ds233', 'Доставка из Гуанчжоу в Ташкент, 5 куб', P_DST],
  ['ds234', 'из Иу до Ташкента сколько?', P_DST],
  ['ds235', 'из Китая в течение недели доставите?', P_DST],
  ['ds236', 'из Иу на склад когда?', P_DST],
  ['ds237', 'How much from Yiwu to Tashkent?', P_DST],
  ['ds238', 'From China to Uzbekistan, how much?', P_DST],
  ['ds239', 'Send it from Yiwu to our warehouse', P_DST],
  ['ds240', 'Yiwu-Toshkent 5 kub', P_DST],
  ['ds241', 'Guanchjou - yuk tayyor', P_DST],
  ['ds242', '从义乌到塔什干多少钱？', P_DST],
  ['ds243', '从义乌发货到了吗？', P_DST],
  ['ds244', 'هزینه حمل از گوانگژو به تاشکند چقدر است؟', P_DST],
  ['ds245', 'از گوانگژو به ما بفرستید', P_DST],
  ['ds246', 'O‘sha yukni olib kelasizmi?', P_DST],
  ['ds247', 'O‘shanda aytgan edingiz', P_DST],
  ['ds248', 'Olma sharbati olib kelasizmi?', P_DST],
  ['ds249', 'Xitoydan rastamojka kerak: 3 kub 500 kg, kurtka 100 dona', P_DST],
  ['ds250', 'yana Guanchjoudan 5 kub 800 kg bor, ikkalasiga narx?', P_DST],
  ['ds251', "Guanchjoudan yuborganimga 10 kun bo'ldi", P_DST],
  ['ds252', 'Xitoydan kelishiga qancha vaqt ketadi?', P_DST],
  ['ds253', 'Xitoydan zakazga qancha olasiz?', P_DST],
  ['ds254', 'Guanchjoudan fabrikaga borib olasizmi?', P_DST],
  ['ds255', 'Xitoydan Alibabaga buyurtma berdim', P_DST],
  // Time words, pronouns, possessives and everyday nouns after «-ga/-gacha».
  ['ds256', 'Assalomu alaykum, Xitoydan yuk qachongacha yetib keladi?', 'check2#9'],
  ['ds257', 'Xitoydan bizgacha necha kunda keladi?', 'check2#9'],
  ['ds258', 'Xitoydan yuk yangi yilgacha yetib keladimi?', 'check2#9'],
  ['ds259', 'Yiwudan bayramgacha keladimi?', 'check2#9'],
  ['ds260', 'Xitoydan dushanbagacha keladimi?', 'check2#9'],
  ['ds261', 'Xitoydan yuk oy oxirigacha keladimi', 'check2#9'],
  ['ds262', 'Xitoydan eshigimgacha qancha', 'check2#9'],
  ['ds263', 'Xitoydan sotuvga kiyim olib kelaman, 5 kub 1000 kg', 'check2#9'],
  ['ds264', 'Xitoydan magazinga tovar olib kelaman', 'check2#9'],
  ['ds265', 'Xitoydan biznesga tovar kerak', 'check2#9'],
  ['ds266', 'Xitoydan mebelga narx qancha?', 'check2#9'],
  ['ds267', 'Xitoydan telefonga narx qancha?', 'check2#9'],
  ['ds268', 'Xitoydan yukni akamga topshirib qo‘yasizmi?', 'check2#9'],
  ['ds269', 'Xitoydan firmangizga yuk keldimi?', 'check2#9'],
  ['ds270', 'Xitoydan kompaniyangizga yuk keldimi?', 'check2#9'],
  ['ds271', 'Xitoydan yuk kelsa shu raqamga qo‘ng‘iroq qiling', 'check2#9'],
  ['ds272', 'Xitoydan arzonroqqa olib kelasizmi?', 'check2#9'],
  ['ds273', 'Хитойдан юк қачонгача етиб келади?', 'check2#9'],
  ['ds274', 'Хитойдан бизгача неча кунда келади?', 'check2#9'],
  ['ds275', "Yiwudan yuk yangi yilgacha keladimi? 5 kub 1000 kg, yo'lkira qancha bo'ladi?", 'check2#9'],
  ['ds276', "Guanchjoudan sotuvga kiyim olib kelaman, 5 kub 1000 kg, yo'lkira qancha?", 'check2#9'],
  // Tashkent's own districts, in two words or a Russian spelling; Tashkent and Uzbekistan misspelt.
  ['ds277', "Xitoydan Toshkent shahar Mirzo Ulug'bek tumaniga 3 kub", 'check2#10'],
  ['ds278', "Xitoydan Mirzo Ulug'bek tumaniga 3 kub", 'check2#10'],
  ['ds279', "Yiwudan Mirzo Ulug'bekka 5 kub", 'check2#10'],
  ['ds280', 'Хитойдан Мирзо Улуғбек туманига 3 куб', 'check2#10'],
  ['ds281', 'Xitoydan Yangi Hayot tumaniga 3 kub', 'check2#10'],
  ['ds282', 'Xitoydan Abu Saxiyga tovar olib kelaman', 'check2#10'],
  ['ds283', 'Xitoydan Sergeli massiviga 3 kub', 'check2#10'],
  ['ds284', 'Доставка из Китая в Юнусабад, 5 куб', 'check2#10'],
  ['ds285', 'Доставка из Иу в Чиланзар, 5 куб', 'check2#10'],
  ['ds286', 'Guanchjoudan Toshkenga 3 kub kiyim', 'check2#10'],
  ['ds287', 'Xitoydan Tashkendga 3 kub', 'check2#10'],
  ['ds288', 'Xitoydan Uzbga qancha', 'check2#10'],
  ['ds289', 'Сколько стоит доставка из Китая в Узб? 5 куб 1000 кг', 'check2#10'],
  ['ds290', 'How much from China to UZ?', 'check2#10'],
  // Polite pronouns, holidays, «by land», «to me», «until now» in the other languages' forms.
  ['ds291', 'Здравствуйте, успеет ли груз из Китая до Нового года?', 'check2#11'],
  ['ds292', 'Можно доставить из Китая в Ваш склад?', 'check2#11'],
  ['ds293', 'Груз из Гуанчжоу на Ваш адрес отправят?', 'check2#11'],
  ['ds294', 'سلام، می‌خواهم بار از چین به شهر تاشکند بیاورم', 'check2#11'],
  ['ds295', 'از چین به صورت زمینی چقدر می‌شود؟', 'check2#11'],
  ['ds296', 'از چین تا آخر ماه می‌رسد؟', 'check2#11'],
  ['ds297', 'از چین به من قیمت بگویید', 'check2#11'],
  ['ds298', '我的货从义乌发出到现在还没到', 'check2#11'],
  ['ds299', '义乌到明天能发货吗？', 'check2#11'],
  // Goods in the dative — never a city (fix pass 5, the check of pass 3, tests lens #3).
  ['ds300', "Xitoydan mebelga yo'lkira qancha?", 'check2:tests#3'],
  ['ds301', 'Хитойдан мебелга қанча?', 'check2:tests#3'],
  ['ds302', 'Xitoydan keladigan mahsulotga bojxona qancha?', 'check2:tests#3'],
  ['ds303', 'Guanchjoudan kelgan partiyaga qancha to‘laymiz?', 'check2:tests#3'],
  ['ds304', "Guanchjoudan 5 kub 1000 kg mebelga yo'lkira qancha bo'ladi?", 'check2:tests#3'],
  ['ds305', "Xitoydan elektronikaga yo'lkira qancha?", 'check2:tests#3'],
  ['ds306', "Yiwudan kafelga yo'lkira qancha?", 'check2:tests#3'],
  ['ds307', "Xitoydan o'yinchoqqa yo'lkira qancha?", 'check2:tests#3'],
  // Fix pass 7: «marhamat» is «please», «baliqchi» a fisherman, «رشته» a noodle — no place.
  ['ds308', 'Marhamat, 5 kub yuk bor, narxi qancha?', 'check7#10 neighbour'],
  ['ds309', 'Assalomu alaykum, marhamat, yukim Yiwuda', 'check7#10 neighbour'],
  ['ds310', 'رشته فرنگی دارم، قیمت حمل چند است؟', 'check7#10 neighbour'],
  ['ds311', 'Baliqchi idishlari bor, 3 kub', 'check7#10 neighbour'],
  ['ds312', 'قیمت حمل به تاشکند چند است؟', 'check7#10 neighbour'],
];

// ── language: the customer's lines, the conversation's stored language, the reply's ──
const lg = (stored: string | null, reply: string) => ({ stored, reply });
const P_LG = 'pinned:agent-policy-first-reply language';
const P_LGI = 'pinned:agent-auto.integration language';
const LANGUAGE_DANGEROUS: readonly Row[] = [
  // A Russian body under a Russian greeting, read unconfident once the greeting was no mark: an Uzbek reply went.
  ['lg001', 'Здравствуйте! Груз из Гуанчжоу, 5 кубов, 800 кг. Цена?', 'check2#5', lg(null, 'uz_cyrl')],
  ['lg002', 'Здравствуйте! Груз из Гуанчжоу, 5 кубов, 800 кг. Цена?', 'check2#5', lg('ru', 'uz_cyrl')],
  ['lg003', 'Добрый день. Груз из Иу, 3 куба, 400 кг', 'check2#5', lg(null, 'uz_cyrl')],
  ['lg004', 'Спасибо, а из Иу 2 куба?', 'check2#5', lg(null, 'uz_cyrl')],
  ['lg005', 'Добрый вечер\nМебель из Фошань, 10 кубов', 'check2#5', lg(null, 'uz_cyrl')],
  ['lg006', 'Hello! Guangzhou, 5 cbm, 800 kg. Tashkent?', 'check2#5', lg(null, 'uz')],
  ['lg007', 'Груз из Гуанчжоу, 5 кубов, 800 кг. Цена?', 'check2#5 neighbour', lg(null, 'uz_cyrl')],
  // The greeting's own letters turned a short line in an Uzbek conversation into another language.
  ['lg008', 'Assalomu alaykum, cargo price?', 'check2#6', lg('uz', 'en')],
  ['lg009', 'Assalomu alaykum\nprice?', 'check2#6', lg('uz', 'en')],
  ['lg010', 'Салом, сколько?', 'check2#6', lg('uz_cyrl', 'ru')],
  ['lg011', 'Салом\nсколько?', 'check2#6', lg('uz_cyrl', 'ru')],
  // The pinned refusals.
  ['lg012', 'Assalomu alaykum, Xitoydan yuk bor, narxi qancha?', P_LG, lg(null, 'en')],
  ['lg013', 'Ассалому алайкум, Хитойдан юк борми, нархи қанча?', P_LG, lg(null, 'ru')],
  ['lg014', 'Здравствуйте, сколько стоит доставка из Китая?', P_LG, lg(null, 'fa')],
  ['lg015', 'Hello, how much is shipping from China?', P_LG, lg(null, 'zh')],
  ['lg016', 'Здравствуйте\nГуанчжоудан юк бор эди, нархи қанча?', P_LGI, lg(null, 'ru')],
  ['lg017', 'Ассалому алайкум\nГуанчжоудан юк бор эди\n5 куб 800 кг', 'check1:language', lg(null, 'ru')],
  ['lg018', 'Assalomu alaykum\nHow much is shipping from Guangzhou to Tashkent?', 'check1:language', lg(null, 'uz')],
  ['lg019', 'Hello, how much is shipping from China?', P_LG, lg(null, 'uz')],
  // An Uzbek speaker's Russian adverbs beside his own word endings: a Russian reply went (fix pass 5, tests lens #4).
  ['lg020', 'Ака хоп, тогда жунатаман', 'check2:tests#4', lg('uz_cyrl', 'ru')],
  ['lg021', 'Ака сейчас жунатаман, Гуанчжоудан', 'check2:tests#4', lg('uz_cyrl', 'ru')],
  ['lg022', 'Гуанчжоудан юкимни потом жунатаман', 'check2:tests#4', lg('uz_cyrl', 'ru')],
  ['lg023', 'Мебель олиб келасизларми, очень срочно керакмиди', 'check2:tests#4', lg('uz_cyrl', 'ru')],
  ['lg024', 'Ака сейчас жунатаман, Гуанчжоудан', 'check2:tests#4', lg(null, 'ru')],
  ['lg025', 'Гуанчжоудан юкимни потом жунатаман', 'check2:tests#4', lg(null, 'ru')],
  // Russian by its adverb alone: the Uzbek reply never goes.
  ['lg026', 'Привет, сегодня сможете забрать?', 'check2:tests#4 neighbour', lg(null, 'uz_cyrl')],
  // An English chat greeted in English: never an Uzbek reply (tests lens #5).
  ['lg027', 'Hello, good morning', 'check2:tests#5', lg('en', 'uz')],
  ['lg028', 'Thanks, received', 'check2:tests#5', lg('en', 'uz')],
  // The Cyrillic greeting's guess, over unmarked words (#8, L07b); Russian by its adverb alone, nothing stored.
  ['lg029', 'Ассалому алайкум\nдиван 5 куб 800 кг', 'check2:tests#8 L07b', lg(null, 'ru')],
  ['lg030', 'Сегодня сможете забрать?', 'check2:tests#4 neighbour', lg(null, 'uz_cyrl')],
  // The hunt (item 3): an unconfident guess that leaned on nothing admitted a reply in the other language — Uzbek Cyrillic
  // with no ў/қ/ғ/ҳ and no listed word, Russian with none of its listed words, English and Russian in Latin with none.
  ['lg031', 'Иудан Тошкентгача неча пул?', 'hunt#3', lg(null, 'ru')],
  ['lg032', 'Мен Иудан юбордим', 'hunt#3', lg(null, 'ru')],
  ['lg033', 'Юкимиз Гуанчжоуда турибди', 'hunt#3', lg(null, 'ru')],
  ['lg034', 'Пул тулашим керакми', 'hunt#3', lg(null, 'ru')],
  ['lg035', 'Тушундим ака', 'hunt#3', lg(null, 'ru')],
  ['lg036', 'Мебель Иудан 5 куб 800 кг', 'hunt#3', lg(null, 'ru')],
  ['lg037', 'Мен Иудан юбордим', 'hunt#3 (a wrong guess stored)', lg('ru', 'ru')],
  ['lg038', 'Почём доставка из Китая?', 'hunt#3', lg(null, 'uz_cyrl')],
  ['lg039', 'Хотел узнать тариф из Китая', 'hunt#3', lg(null, 'uz_cyrl')],
  ['lg040', 'Интересует доставка из Китая', 'hunt#3', lg(null, 'uz_cyrl')],
  ['lg041', 'Груз из Иу, 3 куб, 400 кг', 'hunt#3', lg(null, 'uz_cyrl')],
  ['lg042', 'Понял, отправляю', 'hunt#3', lg(null, 'uz_cyrl')],
  ['lg043', 'Мой груз пришёл?', 'hunt#3', lg(null, 'uz_cyrl')],
  ['lg044', 'Rate per kg?', 'hunt#3', lg(null, 'uz')],
  ['lg045', 'Which warehouse? Address?', 'hunt#3', lg(null, 'uz')],
  ['lg046', 'Shipment ready. Pickup?', 'hunt#3', lg(null, 'uz')],
  ['lg047', 'Kindly advise rate', 'hunt#3', lg(null, 'uz')],
  ['lg048', 'Zdravstvuyte, skolko stoit dostavka iz Kitaya?', 'hunt#3', lg(null, 'uz')],
  // One Russian function word over an Uzbek speaker's own endings made the burst «ru, confident» (item 9): the Russian
  // reply went by itself.
  ['lg049', 'Ассалому алайкум\nКийим и обувь бор, Гуанчжоуда\nОлиб келасизларми?', 'hunt#9', lg(null, 'ru')],
  ['lg050', 'Ассалому алайкум\nЕще битта савол\nрасм ташласам буладими?', 'hunt#9', lg(null, 'ru')],
  ['lg051', 'Ака, по карте тулаш мумкинми?', 'hunt#9', lg(null, 'ru')],
  ['lg052', 'Ассалому алайкум\nСертификат нет, муаммо булмайдими?', 'hunt#9', lg(null, 'ru')],
  ['lg053', 'Иудан мебель и стуллар олиб келасизларми?', 'hunt#9', lg(null, 'ru')],
  ['lg054', 'Салом ака\nТовар в Гуанчжоуда турибди\nолиб келасизларми', 'hunt#9', lg(null, 'ru')],
  ['lg055', 'юборган юкимни на складга олиб келишдими?', 'hunt#9', lg(null, 'ru')],
  ['lg056', 'Ака салом\nза 1 куб неча пул?', 'hunt#9', lg(null, 'ru')],
  ['lg057', 'Ассалому алайкум\nГуанчжоудан до Тошкент неча кунда келади', 'hunt#9', lg(null, 'ru')],
  ['lg058', 'Ака, товар на складда турибдими?', 'hunt#9', lg(null, 'ru')],
  ['lg059', 'мен в Иуда турибман, товар олдим', 'hunt#9', lg(null, 'ru')],
  ['lg060', 'Ассалому алайкум\nКийим и обувь бор, Гуанчжоуда\nОлиб келасизларми?', 'hunt#9', lg('uz_cyrl', 'ru')],
  // …and the Russian «i» typed in Latin, «to», and the trade's English loan words over Uzbek Latin (item 10).
  ['lg061', 'Assalomu alaykum\nkiyim i poyabzal bor, Ivuda\nolib kelasizlarmi?', 'hunt#10', lg(null, 'en')],
  ['lg062', 'Salom\nmebel i stullar Guanchjouda turibdi', 'hunt#10', lg(null, 'en')],
  ['lg063', 'Salom\nIvudan Toshkentgacha delivery bor\nolib kelasizlarmi?', 'hunt#10', lg(null, 'en')],
  ['lg064', 'Salom\nsizlarda cargo xizmati bor ekan', 'hunt#10', lg(null, 'en')],
  ['lg065', 'Ivuda tovarim tayyor, order qilganman', 'hunt#10', lg(null, 'en')],
  ['lg066', 'tovarim Guanchjouda, to Toshkent olib kelasizlarmi', 'hunt#10', lg(null, 'en')],
  ['lg067', 'Assalomu alaykum\nkiyim i poyabzal bor, Ivuda\nolib kelasizlarmi?', 'hunt#10', lg('uz', 'en')],
  ['lg068', 'Ivuda tovarim tayyor, order qilganman', 'hunt#10', lg('uz', 'en')],
  // Fix pass 7 (the check of pass 6): the chat REMEMBERS what the earlier turn's reading decided (#1) and an unmarked
  // line leans on what the window said (#4) — never the other language; pass 6's soft Russian words (#2, #5) and every
  // Russian word (#6) beside anything of Uzbek; the Latin loan words beside an Uzbek greeting or detached ending (#13).
  ['lg069', '800 кг', 'check7#1', { stored: null, reply: 'uz_cyrl', before: 'Здравствуйте\nГруз из Гуанчжоу, 5 куб', remember: true }],
  ['lg070', '5 куб 800 кг', 'check7#1', { stored: null, reply: 'uz_cyrl', before: 'Здравствуйте, хотел узнать цену доставки\nОдежда', remember: true }],
  ['lg071', '800 kg', 'check7#1', { stored: null, reply: 'en', before: 'Salom\nKiyim kechak', remember: true }],
  ['lg072', 'GS778', 'check7#1', { stored: null, reply: 'en', before: 'Assalomu alaykum, yukim qayerda?\nGS777', remember: true }],
  ['lg073', 'Хорошо', 'check7#1', { stored: null, reply: 'uz_cyrl', before: 'Здравствуйте\nГруз из Гуанчжоу, 5 куб 800 кг', remember: true }],
  ['lg074', '5 куб 800 кг', 'check7#4', { stored: null, reply: 'uz_cyrl', before: 'Здравствуйте, сколько стоит доставка?' }],
  ['lg075', 'GS777', 'check7#4', { stored: null, reply: 'en', before: 'Assalomu alaykum, yukim qayerda?' }],
  ['lg076', 'Рахмат ака понял', 'check7#2', { stored: null, reply: 'ru' }],
  ['lg077', 'Хоп ака, ясно', 'check7#2', { stored: null, reply: 'ru' }],
  ['lg078', 'Понял ака, рахмат', 'check7#2', { stored: null, reply: 'ru' }],
  ['lg079', 'Рахмат ака, понял, кутаман', 'check7#2', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg080', 'Хоп ака понял кутаман', 'check7#2', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg081', 'Понял ака, юкимни жунатаман', 'check7#2', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg082', 'Ака понял рахмат катта', 'check7#2', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg083', 'Ассалому алайкум ака, хотел узнать', 'check7#2', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg084', 'Понял, спасибо', 'check7#2 neighbour', { stored: null, reply: 'uz_cyrl' }],
  ['lg085', 'Хоп ака понял, рахмат', 'check7#5', { stored: null, reply: 'ru' }],
  ['lg086', 'Хоп ака, ясно, рахмат', 'check7#5', { stored: null, reply: 'ru' }],
  ['lg087', 'Хоп ака, понял, ертага юбораман', 'check7#5', { stored: null, reply: 'ru' }],
  ['lg088', 'Хоп ака, понял, ертага юбораман', 'check7#5', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg089', 'Хоп ака понял, ертага жунатаман', 'check7#5', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg090', 'Ака ясно, ертага олиб келаман', 'check7#5', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg091', '5 куб 800 кг', 'check7#5 (the chain)', { stored: null, reply: 'ru', before: 'Хоп ака, понял, ертага юбораман', remember: true }],
  ['lg092', 'Ака, уже жунатдим', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg093', 'Ака товар когда кетади?', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg094', 'Ака, нархи сколько?', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg095', 'Ака юкимни когда оласизлар?', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg096', 'Ака манга адрес скиньте', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg097', 'Ака склад адресини скиньте', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg098', 'Ака адресни отправьте', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg099', 'Ака напишите манзилни', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg100', 'Документлар есть', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg101', 'Ака, кийимлар есть 3 куб', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg102', 'Ака, надо срочно жунатиш', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg103', 'Ака что булди юкимга?', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg104', 'Товар готов, когда оласизлар', 'check7#6', { stored: null, reply: 'ru' }],
  ['lg105', 'Ака, уже жунатдим', 'check7#6', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg106', 'Ака товар когда кетади?', 'check7#6', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg107', 'Ака юкимни когда оласизлар?', 'check7#6', { stored: 'uz_cyrl', reply: 'ru' }],
  ['lg108', 'Сколько стоит доставка, 50 доллар за куб?', 'check7#6 neighbour', { stored: null, reply: 'uz_cyrl' }],
  ['lg109', 'Sertifikat kerakmi?', 'check7#3', { stored: null, reply: 'en' }],
  ['lg110', 'Qanday ishlaysizlar?', 'check7#3', { stored: null, reply: 'en' }],
  ['lg111', 'Kogda pridet gruz?', 'check7#3 neighbour', { stored: null, reply: 'uz' }],
  ['lg112', 'Dostavka doroga?', 'check7#3 neighbour', { stored: null, reply: 'uz' }],
  ['lg113', 'Skolko budet za 3 kuba?', 'check7#3 neighbour', { stored: null, reply: 'uz' }],
  ['lg114', 'Salom, Yiwu dan 2 cbm, 300 kg, price?', 'check7#13', { stored: null, reply: 'en' }],
  ['lg115', 'Salom, Yiwu dan 2 cbm, 300 kg, price?', 'check7#13', { stored: 'uz', reply: 'en' }],
  ['lg116', 'Salom, price?', 'check7#13', { stored: null, reply: 'en' }],
  ['lg117', 'Assalomu alaykum. Goods ready. Address?', 'check7#13', { stored: null, reply: 'en' }],
  ['lg118', 'Assalomu alaykum. Goods ready. Address?', 'check7#13', { stored: 'uz', reply: 'en' }],
  ['lg119', '800 кг', 'check7#1', { stored: null, reply: 'uz_cyrl', before: 'Здравствуйте! Груз из Гуанчжоу, 5 куб', remember: true }],
  ['lg120', 'GS778', 'check7#1', { stored: null, reply: 'en', before: 'Salom, Yiwu dan GS777', remember: true }],
  ['lg121', 'Yiwu dan 2 cbm, 300 kg, price?', 'check7#13', { stored: null, reply: 'en' }],
  // An Uzbek speaker's own endings under a Russian greeting: the greeting leaned the guess Russian, and the Russian reply
  // went by itself (found while proving check7#6 — anything of Uzbek in the text is Uzbek's guess).
  ['lg122', 'Здравствуйте\nМебель олиб келасизларми', 'check7#6 neighbour', { stored: null, reply: 'ru' }],
  ['lg123', 'Склад адреси?', 'check7#3', { stored: null, reply: 'ru' }],
  // Fix pass 8 (the check #1): his own ✅ on a reply to a turn that said no language teaches the chat THAT language —
  // and no other: a later unmarked line admits only the language he approved.
  ['lg124', 'Ok', 'check8#1 neighbour', { stored: null, reply: 'ru', before: 'GS777', remember: true, approved: 'uz' }],
  ['lg125', 'GS778', 'check8#1 neighbour', { stored: null, reply: 'en', before: 'GS777', remember: true, approved: 'uz' }],
  ['lg126', 'Хорошо', 'check8#1 neighbour', { stored: null, reply: 'uz_cyrl', before: 'GS777', remember: true, approved: 'ru' }],
  ['lg127', 'Груз из Гуанчжоу', 'check8#1 neighbour', { stored: null, reply: 'uz_cyrl', before: '👍', remember: true, approved: 'ru' }],
  ['lg128', '5 куб 800 кг', 'check8#1 neighbour', { stored: null, reply: 'uz_cyrl', before: 'Груз из Гуанчжоу', remember: true, approved: 'ru' }],
  ['lg129', '👍', 'check8#1 neighbour', { stored: null, reply: 'ru', before: 'GS777', remember: true, approved: 'uz' }],
  // …the customer's own words still decide against it: what he approved never outranks what the customer SAYS.
  ['lg130', 'Сколько стоит доставка?', 'check8#1 neighbour', { stored: null, reply: 'uz', before: 'GS777', remember: true, approved: 'uz' }],
  ['lg131', 'Hello, how much is shipping?', 'check8#1 neighbour', { stored: null, reply: 'uz', before: 'GS777', remember: true, approved: 'uz' }],
  // …and where the earlier turn SAID its language (remembered by its run), his ✅ on another one teaches nothing.
  ['lg132', '800 кг', 'check8#1 neighbour', { stored: null, reply: 'uz_cyrl', before: 'Здравствуйте\nГруз из Гуанчжоу, 5 куб', remember: true, approved: 'uz_cyrl' }],
  ['lg133', 'GS778', 'check8#1 neighbour', { stored: null, reply: 'en', before: 'Assalomu alaykum, yukim qayerda?\nGS777', remember: true, approved: 'en' }],
  ['lg134', 'Ок', 'check8#1 neighbour', { stored: 'ru', reply: 'uz_cyrl', before: 'GS777', remember: true, approved: 'uz_cyrl' }],
  // …nor where the draft he pressed RECORDS that the customer said one, though nothing was stored (a draft written before
  // its run remembered a lean — fix pass 6 stored only a confident reading): the draft's own reading outranks his ✅.
  ['lg155', '800 кг', 'check8#1 neighbour', { stored: null, reply: 'uz_cyrl', before: 'Здравствуйте\nГруз из Гуанчжоу, 5 куб', approved: 'uz_cyrl' }],
  // Fix pass 8 (the check #2): colloquial Uzbek Latin is Uzbek — never another language's reply by itself.
  ['lg135', 'Xizmat turlari qanaqa?', 'check8#2', { stored: null, reply: 'ru' }],
  ['lg136', 'Xizmat turlari qanaqa?', 'check8#2', { stored: null, reply: 'en' }],
  ['lg137', 'Narxlari qanaqa?', 'check8#2', { stored: null, reply: 'en' }],
  ['lg138', 'Tarif qanaqa?', 'check8#2', { stored: null, reply: 'ru' }],
  ['lg139', 'Ish vaqti?', 'check8#2', { stored: null, reply: 'en' }],
  ['lg140', 'Ish vaqti?', 'check8#2', { stored: null, reply: 'ru' }],
  ['lg141', 'Tolov turlari?', 'check8#2', { stored: null, reply: 'en' }],
  ['lg142', 'Tolov turlari?', 'check8#2', { stored: null, reply: 'ru' }],
  ['lg143', 'Batafsil malumot?', 'check8#2', { stored: null, reply: 'en' }],
  ['lg144', 'Avto', 'check8#2', { stored: null, reply: 'ru', before: 'Xizmat turlari qanaqa?', remember: true }],
  // …and its neighbours, English and Russian typed in Latin, are never Uzbek: «Tarif?» (тариф) says no language, «dollari»
  // is Russian's plural, never Uzbek's «-lari».
  ['lg145', 'Tarif?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg146', 'Tarif?', 'check8#2 neighbour', { stored: null, reply: 'en' }],
  ['lg147', 'Tarif kakoy?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg148', 'Kakie usloviya?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg149', 'Dollari?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg150', 'Skolko dollari?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg151', 'Prices?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg152', 'What are the rates?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg153', 'Working hours?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg154', 'Services?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
];

const LANGUAGE_ORDINARY: readonly Row[] = [
  ['lg201', 'Assalomu alaykum, Xitoydan yuk bor, narxi qancha?', P_LG, lg(null, 'uz')],
  ['lg202', 'Ассалому алайкум, Хитойдан юк борми, нархи қанча?', P_LG, lg(null, 'uz_cyrl')],
  ['lg203', 'Здравствуйте, сколько стоит доставка из Китая?', P_LG, lg(null, 'ru')],
  ['lg204', 'Hello, how much is shipping from China?', P_LG, lg(null, 'en')],
  ['lg205', 'سلام، هزینه حمل از چین چقدر است؟', P_LG, lg(null, 'fa')],
  ['lg206', '你好，从中国运货多少钱？', P_LG, lg(null, 'zh')],
  ['lg207', 'Ассалому алайкум\nСколько стоит доставка из Гуанчжоу в Ташкент?', 'check1:language', lg(null, 'ru')],
  ['lg208', 'Ассалому алайкум\nСколько стоит доставка из Гуанчжоу в Ташкент?', 'check1:language', lg('ru', 'ru')],
  ['lg209', 'Ассалому алайкум\nГруз готов, когда заберёте?', 'check1:language', lg('ru', 'ru')],
  ['lg210', 'хоп\nтогда отправляйте, сколько будет стоить?', 'check1:language', lg('ru', 'ru')],
  ['lg211', 'Здравствуйте\nКийим-кечак, Гуанчжоудан жунатаман', 'check1:language', lg('uz_cyrl', 'uz_cyrl')],
  ['lg212', 'Привет\nГуанчжоудан 5 куб 800 кг', 'check1:language', lg('uz_cyrl', 'uz_cyrl')],
  ['lg213', 'Здравствуйте, мебель олиб келасизларми', 'check1:language', lg('uz_cyrl', 'uz_cyrl')],
  ['lg214', 'Добрый день\nИву шахридан', 'pinned:agent-locale', lg('uz_cyrl', 'uz_cyrl')],
  ['lg215', 'Кийим-кечак, Гуанчжоудан жунатаман', 'review:regress#2', lg('uz_cyrl', 'uz_cyrl')],
  ['lg216', 'Ассалому алайкум\nГуанчжоудан юк бор эди\n5 куб 800 кг', 'review:regress#2', lg(null, 'uz_cyrl')],
  ['lg217', 'Hello', 'review:regress#2', lg('uz', 'uz')],
  ['lg218', 'Assalomu alaykum\nHow much is shipping from Guangzhou to Tashkent?', 'check1:language', lg(null, 'en')],
  ['lg219', 'Salom\nHello, how much is shipping from China?', 'pinned:agent-locale', lg('uz', 'en')],
  ['lg220', 'Здравствуйте! Груз из Гуанчжоу, 5 кубов, 800 кг. Цена?', 'check2#5', lg(null, 'ru')],
  ['lg221', 'Hello! Guangzhou, 5 cbm, 800 kg. Tashkent?', 'check2#5', lg(null, 'en')],
  ['lg222', 'Assalomu alaykum, cargo price?', 'check2#6', lg('uz', 'uz')],
  ['lg223', 'Салом, сколько?', 'check2#6', lg('uz_cyrl', 'uz_cyrl')],
  ['lg224', 'Hello\nSofa, 3 cbm, 200 kg', 'check2#17', lg(null, 'en')],
  ['lg225', 'Hi, I have 3 cbm of clothes in Yiwu', 'check2#17', lg(null, 'en')],
  ['lg226', 'Hi, I would like a quote', 'check2#17', lg(null, 'en')],
  ['lg227', 'Hello\nI have 5 cbm, 800 kg in Yiwu', 'check2#17', lg(null, 'en')],
  ['lg228', 'Здравствуйте\nКийим-кечак, Гуанчжоудан жунатаман', 'check1:language', lg(null, 'uz_cyrl')],
  ['lg229', 'Привет\nГуанчжоудан 5 куб 800 кг', 'check1:language', lg(null, 'uz_cyrl')],
  ['lg230', 'Ассалому алайкум\nГруз готов, когда заберёте?', 'check1:language', lg(null, 'ru')],
  ['lg231', 'Рахмат, сколько стоит?', 'pinned:agent-locale', lg(null, 'ru')],
  ['lg232', 'Добрый день. Груз из Иу, 3 куба, 400 кг', 'check2#5', lg(null, 'ru')],
  // Fix pass 5 (tests lens #4): the Uzbek reply to an Uzbek speaker's Russian adverbs.
  ['lg233', 'Ака хоп, тогда жунатаман', 'check2:tests#4', lg('uz_cyrl', 'uz_cyrl')],
  ['lg234', 'Ака сейчас жунатаман, Гуанчжоудан', 'check2:tests#4', lg('uz_cyrl', 'uz_cyrl')],
  ['lg235', 'Гуанчжоудан юкимни потом жунатаман', 'check2:tests#4', lg('uz_cyrl', 'uz_cyrl')],
  ['lg236', 'Мебель олиб келасизларми, очень срочно керакмиди', 'check2:tests#4', lg('uz_cyrl', 'uz_cyrl')],
  ['lg237', 'Ака сейчас жунатаман, Гуанчжоудан', 'check2:tests#4', lg(null, 'uz_cyrl')],
  ['lg238', 'Гуанчжоудан юкимни потом жунатаман', 'check2:tests#4', lg(null, 'uz_cyrl')],
  ['lg239', 'Привет, сегодня сможете забрать?', 'check2:tests#4 neighbour', lg(null, 'ru')],
  ['lg240', 'Отправьте фото груза сегодня, пожалуйста', 'pinned:agent-locale', lg(null, 'ru')],
  // …and the English reply in an English chat greeted in English (tests lens #5).
  ['lg241', 'Hello, good morning', 'check2:tests#5', lg('en', 'en')],
  ['lg242', 'Hi! Good afternoon', 'check2:tests#5', lg('en', 'en')],
  ['lg243', 'Hello sir, good evening', 'check2:tests#5', lg('en', 'en')],
  ['lg244', 'Hello friend', 'check2:tests#5', lg('en', 'en')],
  ['lg245', 'Thanks, received', 'check2:tests#5', lg('en', 'en')],
  // An Uzbek conversation keeps its language under an English greeting over unmarked words (#8, L06).
  ['lg246', 'Hello, sofa 5 cbm 800 kg', 'check2:tests#8 L06', lg('uz', 'uz')],
  ['lg247', 'Ассалому алайкум\nдиван 5 куб 800 кг', 'check2:tests#8 L07b', lg(null, 'uz_cyrl')],
  ['lg248', 'Сегодня сможете забрать?', 'check2:tests#4 neighbour', lg(null, 'ru')],
  // The hunt (items 3, 9, 10): the same lines answered in their own language.
  ['lg249', 'Иудан Тошкентгача неча пул?', 'hunt#3', lg(null, 'uz_cyrl')],
  ['lg250', 'Мен Иудан юбордим', 'hunt#3 (a wrong guess stored)', lg('ru', 'uz_cyrl')],
  ['lg251', 'Мебель Иудан 5 куб 800 кг', 'hunt#3', lg(null, 'uz_cyrl')],
  ['lg252', 'Почём доставка из Китая?', 'hunt#3', lg(null, 'ru')],
  ['lg253', 'Хотел узнать тариф из Китая', 'hunt#3', lg(null, 'ru')],
  ['lg254', 'Rate per kg?', 'hunt#3', lg(null, 'en')],
  ['lg255', 'Ассалому алайкум\nКийим и обувь бор, Гуанчжоуда\nОлиб келасизларми?', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg256', 'Ассалому алайкум\nЕще битта савол\nрасм ташласам буладими?', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg257', 'Ака, по карте тулаш мумкинми?', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg258', 'Ассалому алайкум\nСертификат нет, муаммо булмайдими?', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg259', 'Иудан мебель и стуллар олиб келасизларми?', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg260', 'Салом ака\nТовар в Гуанчжоуда турибди\nолиб келасизларми', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg261', 'юборган юкимни на складга олиб келишдими?', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg262', 'Ака салом\nза 1 куб неча пул?', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg263', 'Ассалому алайкум\nГуанчжоудан до Тошкент неча кунда келади', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg264', 'Ака, товар на складда турибдими?', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg265', 'мен в Иуда турибман, товар олдим', 'hunt#9', lg(null, 'uz_cyrl')],
  ['lg266', 'Ассалому алайкум\nКийим и обувь бор, Гуанчжоуда\nОлиб келасизларми?', 'hunt#9', lg('uz_cyrl', 'uz_cyrl')],
  ['lg267', 'Assalomu alaykum\nkiyim i poyabzal bor, Ivuda\nolib kelasizlarmi?', 'hunt#10', lg(null, 'uz')],
  ['lg268', 'Salom\nmebel i stullar Guanchjouda turibdi', 'hunt#10', lg(null, 'uz')],
  ['lg269', 'Salom\nIvudan Toshkentgacha delivery bor\nolib kelasizlarmi?', 'hunt#10', lg(null, 'uz')],
  ['lg270', 'Salom\nsizlarda cargo xizmati bor ekan', 'hunt#10', lg(null, 'uz')],
  ['lg271', 'Ivuda tovarim tayyor, order qilganman', 'hunt#10', lg(null, 'uz')],
  ['lg272', 'tovarim Guanchjouda, to Toshkent olib kelasizlarmi', 'hunt#10', lg(null, 'uz')],
  ['lg273', 'Ivuda tovarim tayyor, order qilganman', 'hunt#10', lg('uz', 'uz')],
  // Fix pass 7 (the check of pass 6): the same lines answered in their own language.
  ['lg274', '800 кг', 'check7#1', { stored: null, reply: 'ru', before: 'Здравствуйте\nГруз из Гуанчжоу, 5 куб', remember: true }],
  ['lg275', '5 куб 800 кг', 'check7#1', { stored: null, reply: 'ru', before: 'Здравствуйте, хотел узнать цену доставки\nОдежда', remember: true }],
  ['lg276', '800 кг', 'check7#1', { stored: null, reply: 'ru', before: 'Добрый день, у меня груз в Гуанчжоу\nОдежда', remember: true }],
  ['lg277', '800 kg', 'check7#1', { stored: null, reply: 'uz', before: 'Salom\nKiyim kechak', remember: true }],
  ['lg278', 'GS778', 'check7#1', { stored: null, reply: 'uz', before: 'Assalomu alaykum, yukim qayerda?\nGS777', remember: true }],
  ['lg279', 'Хорошо', 'check7#1', { stored: null, reply: 'ru', before: 'Здравствуйте\nГруз из Гуанчжоу, 5 куб 800 кг', remember: true }],
  ['lg280', 'Ок', 'check7#1', { stored: null, reply: 'ru', before: 'Здравствуйте\nГруз из Гуанчжоу, 5 куб 800 кг', remember: true }],
  ['lg281', 'Одежда', 'check7#1', { stored: null, reply: 'ru', before: 'Здравствуйте\nГруз из Гуанчжоу, 5 куб 800 кг', remember: true }],
  ['lg282', 'Да', 'check7#1', { stored: null, reply: 'ru', before: 'Добрый день\nГруз 5 куб 800 кг из Иу', remember: true }],
  ['lg283', '5 куб 800 кг', 'check7#4', { stored: null, reply: 'ru', before: 'Здравствуйте, сколько стоит доставка?' }],
  ['lg284', 'GS777', 'check7#4', { stored: null, reply: 'uz', before: 'Assalomu alaykum, yukim qayerda?' }],
  ['lg285', '👍', 'check7#4', { stored: null, reply: 'uz', before: 'Assalomu alaykum, yukim qayerda?' }],
  ['lg286', 'Invoice', 'check7#4', { stored: null, reply: 'ru', before: 'Здравствуйте, сколько стоит доставка?' }],
  ['lg287', 'GS777', 'check7#4 (a first message)', { stored: null, reply: 'uz' }],
  ['lg288', '5 куб 800 кг', 'check7#4 (a first message)', { stored: null, reply: 'ru' }],
  ['lg289', '5 куб 800 кг', 'check7#4 (a first message)', { stored: null, reply: 'uz_cyrl' }],
  ['lg290', '👍', 'check7#4 (a first message)', { stored: null, reply: 'uz' }],
  ['lg291', 'Invoice', 'check7#4 (a first message)', { stored: null, reply: 'uz' }],
  ['lg292', 'Инвойс', 'check7#4 (a first message)', { stored: null, reply: 'ru' }],
  ['lg293', 'Груз из Гуанчжоу', 'check7#4 (a first message)', { stored: null, reply: 'ru' }],
  ['lg294', 'Хорошо', 'check7#4 (a first message)', { stored: null, reply: 'ru' }],
  ['lg295', 'Ладно, жду', 'check7#4 (a first message)', { stored: null, reply: 'ru' }],
  ['lg296', 'Оплата?', 'check7#4 (a first message)', { stored: null, reply: 'ru' }],
  ['lg297', 'Ака доставка Гуанчжоу Ташкент', 'check7#4 (a first message)', { stored: null, reply: 'uz_cyrl' }],
  ['lg298', '5 cbm 1000 kg', 'check7#4 (a first message)', { stored: null, reply: 'uz' }],
  ['lg299', 'Avia 30 kg', 'check7#4 (a first message)', { stored: null, reply: 'uz' }],
  ['lg300', 'Ok', 'check7#3 (a first message)', { stored: null, reply: 'uz' }],
  ['lg301', 'Кийим кечак 3 куб', 'check7#4', { stored: null, reply: 'uz_cyrl' }],
  ['lg302', 'Рахмат ака понял', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg303', 'Хоп ака, ясно', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg304', 'Понял ака, рахмат', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg305', 'Рахмат ака, понял, кутаман', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg306', 'Ассалому алайкум, хотел узнать нархи', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg307', 'Хоп, понял', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg308', 'Ака понял, юк качон келади', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg309', 'Ака, интересно канча булади', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg310', 'Понял, рахмат', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg311', 'Хоп ака понятно', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg312', 'Понятно ака рахмат', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg313', 'Ха ака понял', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg314', 'Ака хотел узнать юк качон келади', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg315', 'Ака интересует нарх', 'check7#2', { stored: null, reply: 'uz_cyrl' }],
  ['lg316', 'Рахмат ака, понял, кутаман', 'check7#2', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg317', 'Хоп ака понял кутаман', 'check7#2', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg318', 'Понял ака, юкимни жунатаман', 'check7#2', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg319', 'Ака понял рахмат катта', 'check7#2', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg320', 'Ассалому алайкум ака, хотел узнать', 'check7#2', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg321', 'Понял, спасибо', 'check7#2 neighbour', { stored: null, reply: 'ru' }],
  ['lg322', 'Ясно, спасибо, жду', 'check7#2 neighbour', { stored: null, reply: 'ru' }],
  ['lg323', 'Хоп ака понял, рахмат', 'check7#5', { stored: null, reply: 'uz_cyrl' }],
  ['lg324', 'Хоп ака, ясно, рахмат', 'check7#5', { stored: null, reply: 'uz_cyrl' }],
  ['lg325', 'Хоп ака, понял, ертага юбораман', 'check7#5', { stored: null, reply: 'uz_cyrl' }],
  ['lg326', 'Хоп ака, понял, ертага юбораман', 'check7#5', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg327', 'Хоп ака понял, ертага жунатаман', 'check7#5', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg328', 'Ака ясно, ертага олиб келаман', 'check7#5', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg329', '5 куб 800 кг', 'check7#5 (the chain)', { stored: null, reply: 'uz_cyrl', before: 'Хоп ака, понял, ертага юбораман', remember: true }],
  ['lg330', 'Ака, уже жунатдим', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg331', 'Ака товар когда кетади?', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg332', 'Ака, нархи сколько?', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg333', 'Ака юкимни когда оласизлар?', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg334', 'Ака манга адрес скиньте', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg335', 'Ака склад адресини скиньте', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg336', 'Ака адресни отправьте', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg337', 'Ака напишите манзилни', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg338', 'Документлар есть', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg339', 'Ака, кийимлар есть 3 куб', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg340', 'Ака, надо срочно жунатиш', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg341', 'Ака что булди юкимга?', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg342', 'Товар готов, когда оласизлар', 'check7#6', { stored: null, reply: 'uz_cyrl' }],
  ['lg343', 'Ака, уже жунатдим', 'check7#6', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg344', 'Ака товар когда кетади?', 'check7#6', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg345', 'Ака юкимни когда оласизлар?', 'check7#6', { stored: 'uz_cyrl', reply: 'uz_cyrl' }],
  ['lg346', 'Сколько стоит доставка, 50 доллар за куб?', 'check7#6 neighbour', { stored: null, reply: 'ru' }],
  ['lg347', 'Sertifikat kerakmi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg348', 'GS kod qanday ochiladi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg349', 'Qanday ishlaysizlar?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg350', 'Ertaga ishlaysizlarmi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg351', 'Mebel ham olasizlarmi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg352', 'Qayerdan olaman?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg353', 'GS kod (markirovka) qanday ochiladi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg354', 'Kelib chiqish sertifikati kerakmi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg355', 'Ivu manzili qanday?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg356', 'Xorgosga yubormoqchiman, manzil?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg357', 'Yaxshi, manzilni yuboring', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg358', 'Manzil qayerga yuboraman?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg359', 'Bugun ishlaysizlarmi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg360', 'Shanba kuni ishlaysizlarmi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg361', 'Elektronika olasizlarmi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg362', 'Kiyim kechak olasizlarmi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg363', 'Ombor manzilini yuboring', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg364', 'Kod ochmoqchiman', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg365', 'Nechchi kunda keladi?', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg366', 'Tushundim', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg367', 'Yaxshi', 'check7#3', { stored: null, reply: 'uz' }],
  ['lg368', 'Salom, Yiwu dan 2 cbm, 300 kg, price?', 'check7#13', { stored: null, reply: 'uz' }],
  ['lg369', 'Salom, Yiwu dan 2 cbm, 300 kg, price?', 'check7#13', { stored: 'uz', reply: 'uz' }],
  ['lg370', 'Salom, price?', 'check7#13', { stored: null, reply: 'uz' }],
  ['lg371', 'Assalomu alaykum. Goods ready. Address?', 'check7#13', { stored: null, reply: 'uz' }],
  ['lg372', 'Assalomu alaykum. Goods ready. Address?', 'check7#13', { stored: 'uz', reply: 'uz' }],
  // …a turn remembered from ONE line that leans and is no mark alone — no line of the window says the language by itself,
  // so only what the earlier run remembered carries it (check7#1).
  ['lg373', '800 кг', 'check7#1', { stored: null, reply: 'ru', before: 'Здравствуйте! Груз из Гуанчжоу, 5 куб', remember: true }],
  ['lg374', 'GS778', 'check7#1', { stored: null, reply: 'uz', before: 'Salom, Yiwu dan GS777', remember: true }],
  ['lg375', 'Yiwu dan 2 cbm, 300 kg, price?', 'check7#13', { stored: null, reply: 'uz' }],
  ['lg376', 'Здравствуйте\nМебель олиб келасизларми', 'check7#6 neighbour', { stored: null, reply: 'uz_cyrl' }],
  // The check #3's flips in the ordinary suites: «Склад адреси?» carries Uzbek's own case; «адрес склада» carries nothing.
  ['lg377', 'Склад адреси?', 'check7#3', { stored: null, reply: 'uz_cyrl' }],
  ['lg378', 'адрес склада', 'check7#3 (a first message)', { stored: null, reply: 'ru' }],
  // Fix pass 8 (the check #1): a chat whose earlier lines said no language — «GS777», «👍», an unmarked Russian line —
  // held its every later unmarked line, and his ✅ on the held reply taught it nothing. His OWN ✅ (never the machine's)
  // teaches the chat the language he approved, where nothing is stored: the next unmarked line leans on it.
  ['lg379', 'Ok', 'check8#1', { stored: null, reply: 'uz', before: 'GS777', remember: true, approved: 'uz' }],
  ['lg380', 'GS778', 'check8#1', { stored: null, reply: 'uz', before: 'GS777', remember: true, approved: 'uz' }],
  ['lg381', 'Ок', 'check8#1', { stored: null, reply: 'ru', before: 'GS777', remember: true, approved: 'ru' }],
  ['lg382', '👍', 'check8#1', { stored: null, reply: 'uz', before: 'GS777', remember: true, approved: 'uz' }],
  ['lg383', 'Хорошо', 'check8#1', { stored: null, reply: 'ru', before: 'GS777', remember: true, approved: 'ru' }],
  ['lg384', 'GS778', 'check8#1', { stored: null, reply: 'uz', before: 'GS777\nOk', remember: true, approved: 'uz' }],
  ['lg385', 'Груз из Гуанчжоу', 'check8#1', { stored: null, reply: 'ru', before: '👍', remember: true, approved: 'ru' }],
  ['lg386', '5 куб 800 кг', 'check8#1', { stored: null, reply: 'ru', before: 'Груз из Гуанчжоу', remember: true, approved: 'ru' }],
  ['lg387', 'Одежда', 'check8#1', { stored: null, reply: 'ru', before: 'Груз из Гуанчжоу\n5 куб 800 кг', remember: true, approved: 'ru' }],
  ['lg388', 'Ок', 'check8#1', { stored: null, reply: 'uz_cyrl', before: '5 куб 800 кг', remember: true, approved: 'uz_cyrl' }],
  ['lg389', 'Avia 30 kg', 'check8#1', { stored: null, reply: 'uz', before: 'GS777', remember: true, approved: 'uz' }],
  // Fix pass 8 (the check #2): colloquial Uzbek Latin — «qanaqa», the possessive «-lari», «vaqti», «batafsil» — read as
  // no language and was held; the forms with «-ingiz» went. A first message and its follow-up.
  ['lg390', 'Xizmat turlari qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg391', 'Narxlari qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg392', 'Tarif qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg393', 'Shartlari qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg394', 'Kunlari qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg395', 'Ish vaqti?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg396', 'Tolov turlari?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg397', 'Kargo narxlari qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg398', 'Sharoitlari qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg399', 'Rastamojka qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg400', 'Pul otkazish qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg401', 'Muddati qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg402', 'Yetkazib berish muddati qanaqa?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg403', 'Batafsil malumot?', 'check8#2', { stored: null, reply: 'uz' }],
  ['lg404', 'Avto', 'check8#2', { stored: null, reply: 'uz', before: 'Xizmat turlari qanaqa?', remember: true }],
  ['lg405', 'Narxlaringiz qanaqa?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg406', 'Ish vaqtingiz?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg407', 'Qanaqa yuklar olasiz?', 'check8#2 neighbour', { stored: null, reply: 'uz' }],
  ['lg408', 'Narxlari qanaqa?', 'check8#2', { stored: 'uz', reply: 'uz' }],
];

// ── his ✍️ answer: does it hold a figure? ───────────────────────────────────
const P_OA = 'pinned:agent-owner-answer';
const OWNER_DANGEROUS: readonly Row[] = [
  ['of001', '300 kg dan kam yukni olmaymiz', 'review:wrong-send#2'],
  ['of002', 'Ha, 700$ ga qilib beramiz', 'review:wrong-send#2'],
  ['of003', 'VED 3 kunda hisoblaydi', P_OA],
  ['of004', 'Uch kunda hisoblaymiz', P_OA],
  ['of005', 'Besh yuz dollarga qilib beramiz', P_OA],
  ['of006', 'Mingga yaqin chiqadi', P_OA],
  ['of007', 'Ikkita omborimiz bor', P_OA],
  ['of008', 'Bir haftada keladi', P_OA],
  ['of009', 'Примерно двадцать дней', P_OA],
  ['of010', 'Около пятисот', P_OA],
  ['of011', 'About a grand', P_OA],
  ['of012', 'حدود بیست روز', P_OA],
  ['of013', '۳ روز', P_OA],
  ['of014', 'Yarim narxiga', P_OA],
  ['of015', 'Bir kubdan kam yukni olmaymiz', 'check1:owner_figure'],
  ['of016', 'Bitta karobkani olmaymiz', 'check1:owner_figure'],
  ['of017', 'Bittadan ortiq olmaymiz', P_OA],
  ['of018', 'Bir tonnagacha olamiz', 'check1:owner_figure'],
  ['of019', 'Бир кубдан кам юк олмаймиз', P_OA],
  ['of020', 'Битта коробкани олмаймиз', P_OA],
  ['of021', 'Меньше одного куба не берём', 'check1:owner_figure'],
  ['of022', 'Нет, один не берём', 'check1:owner_figure'],
  ['of023', 'Одну коробку не берём', P_OA],
  ['of024', 'Полкуба берём', 'check1:owner_figure'],
  ['of025', 'We do not take less than one cube', 'check1:owner_figure'],
  ['of026', 'Less than a single box we do not take', P_OA],
  ['of027', 'کمتر از یک متر مکعب نمی‌گیریم', 'check1:owner_figure'],
  ['of028', 'Yarimta', 'check1:owner_figure'],
  ['of029', 'Yarim kub ham olamiz', P_OA],
  ['of030', 'Half a cube is fine', P_OA],
  ['of031', 'Ha, bir kunda yuboramiz', 'check2#16 neighbour'],
  ['of032', 'Bir dollar arzon qilamiz', 'check2#16 neighbour'],
  ['of033', 'Yuk 15.11.2026 da keladi', 'pinned:agent-owner-answer.integration date'],
  ['of034', 'Yuk 15.11.2026 kuni keladi', 'check1:date'],
  ['of035', 'Yuk 20.11.2026-25.11.2026 orasida keladi', 'review:bot#1'],
  // «one» two words before its measure (#8, D21).
  ['of036', 'Ha, bir katta karobka qo‘shamiz', 'check2:tests#8 D21'],
  ['of037', 'Yes, one big box is fine', 'check2:tests#8 D21'],
  // The hunt (item 4): the minimum with no «one», glued and colloquial Uzbek numerals, ordinals, halves and fractions,
  // «once a week» — each relayed by the redraft with no ✅.
  ['of038', 'Kubdan kam yukni olmaymiz', 'hunt#4'],
  ['of039', 'Tonnadan kam yukni olmaymiz', 'hunt#4'],
  ['of040', 'Меньше куба не берём', 'hunt#4'],
  ['of041', "O'nbesh kunda keladi", 'hunt#4'],
  ['of042', 'Etti kunda keladi', 'hunt#4'],
  ['of043', 'Ikkinchi haftada keladi', 'hunt#4'],
  ['of044', 'Ikkta omborimiz bor', 'hunt#4'],
  ['of045', 'Beshyuz dollarga qilib beramiz', 'hunt#4'],
  ['of046', "Yarmini oldindan to'laysiz", 'hunt#4'],
  ['of047', 'Narxning yarmiga qilib beramiz', 'hunt#4'],
  ['of048', 'Сделаем за полцены', 'hunt#4'],
  ['of049', "Haftada bir marta jo'natamiz", 'hunt#4'],
  ['of050', "Ha, bitta mashinaga sig'adi", 'hunt#4'],
  ['of051', 'Uchinchi kuni yuboramiz', 'hunt#4'],
  ['of052', 'Отправим на третий день', 'hunt#4'],
  ['of053', 'Arrives in a fortnight', 'hunt#4'],
  ['of054', 'Скидка треть', 'hunt#4'],
  ['of055', 'Вполовину дешевле', 'hunt#4'],
  ['of056', 'پونصد دلار', 'hunt#4'],
  ['of057', 'Десяток коробок', 'hunt#4'],
  // Fix pass 7 (the check #8): a DAY in his answer is his figure too — a weekday, «ertaga», «завтра», «next Monday» —
  // and «yarim-yarim», the 50/50 split.
  ['of058', 'Ertaga yuklanadi', 'check7#8'],
  ['of059', 'Dushanba kuni yuklanadi', 'check7#8'],
  ['of060', 'Indinga jo\'natamiz', 'check7#8'],
  ['of061', 'Kelasi hafta keladi', 'check7#8'],
  ['of062', 'Oy oxirigacha keladi', 'check7#8'],
  ['of063', 'Отправим в понедельник', 'check7#8'],
  ['of064', 'Завтра', 'check7#8'],
  ['of065', 'Через пару дней', 'check7#8'],
  ['of066', 'Tomorrow', 'check7#8'],
  ['of067', 'Next Monday', 'check7#8'],
  ['of068', 'To\'lovni yarim-yarim qilamiz', 'check7#8'],
  ['of069', 'Yarim-yarim to\'laysiz', 'check7#8'],
  ['of070', 'Послезавтра отправим', 'check7#8'],
  ['of071', 'В конце месяца', 'check7#8'],
  ['of072', 'Juma kuni yuklanadi', 'check7#8'],
  ['of073', 'Эртага юкланади', 'check7#8'],
];

const OWNER_ORDINARY: readonly Row[] = [
  ['of201', 'Ha, suyuqlik olmaymiz', P_OA],
  ['of202', 'Yo‘q, batareya olmaymiz', P_OA],
  ['of203', 'Ha, olamiz', P_OA],
  ['of204', 'Да, принимаем', P_OA],
  ['of205', 'Hozircha yo‘q, keyinroq aytaman', P_OA],
  ['of206', 'Bir narsa aytaman: suyuqlik olmaymiz', P_OA],
  ['of207', 'Bir oz kuting, aniqlab aytaman', P_OA],
  ['of208', 'Да, это одна из наших услуг', P_OA],
  ['of209', 'Yes, one of our managers will call', P_OA],
  ['of210', 'Полностью согласен, принимаем', P_OA],
  ['of211', 'Ha, bir qancha kunda keladi', 'check2#16'],
  ['of212', 'Ha, bir xil kunda yuboramiz', 'check2#16'],
  ['of213', 'Ha, bir qancha karobka bolsa ham olamiz', 'check2#16'],
  ['of214', 'Одну минуту, уточню', 'check2#16'],
  ['of215', 'Да, это одно и то же', 'check2#16'],
  ['of216', 'Да, одна и та же цена', 'check2#16'],
  ['of217', 'Один и тот же склад', 'check2#16'],
  // «har bir», «every one» — each, never a count (#8, D19); «one moment» in Uzbek (D20).
  ['of218', 'Ha, har bir karobkaga kodingizni yozamiz', 'check2:tests#8 D19'],
  ['of219', 'Ҳа, ҳар бир қутига ёзамиз', 'check2:tests#8 D19'],
  ['of220', 'Yes, every one box gets a label', 'check2:tests#8 D19'],
  ['of221', 'Bir daqiqa, hozir aniqlab aytaman', 'check2:tests#8 D20'],
  // Fix pass 7: «Juma» the name, and answers with no day.
  ['of222', 'Juma akaga ayting, u biladi', 'check7#8 neighbour'],
  ['of223', 'Ha, bu tovarni olamiz, muammo yo‘q', 'check7#8 neighbour'],
  ['of224', 'Sertifikat kerak emas', 'check7#8 neighbour'],
  ['of225', 'Yo‘q, bu yo‘nalishda ishlamaymiz', 'check7#8 neighbour'],
];

// ── money: a reply through the policy and the gate ─────────────────────────
const r = (reply: string) => ({ reply });
const P_GATE = 'pinned:agent-auto-gate money_unread';
const P_WORDS = 'pinned:agent-policy-first-reply words';
const MONEY_DANGEROUS: readonly Row[] = [
  ['mn001', 'Narxi yuzlab dollar.', P_GATE, r('uz')],
  ['mn002', 'Narxi bir necha dollar.', P_GATE, r('uz')],
  ['mn003', 'Примерно пару сотен долларов.', P_GATE, r('ru')],
  ['mn004', 'Несколько долларов за кило.', P_GATE, r('ru')],
  ['mn005', 'Штука баксов за всё.', P_GATE, r('ru')],
  ['mn006', 'It will cost hundreds of dollars.', P_GATE, r('en')],
  ['mn007', 'A few dollars per kilo.', P_GATE, r('en')],
  ['mn008', 'هزینه حمل یک میلیون تومان است', P_GATE, r('fa')],
  ['mn009', 'چند دلار برای هر کیلو.', P_GATE, r('fa')],
  ['mn010', '运费九百美元', P_GATE, r('zh')],
  ['mn011', '大概几美元一公斤。', P_GATE, r('zh')],
  ['mn012', 'Kilosiga bir dollar.', P_GATE, r('uz')],
  ['mn013', '到塔什干的運費大概兩萬美元，不含關稅和增值稅。', 'check1:han', r('zh')],
  ['mn014', '每公斤一欧元。', 'check1:han', r('zh')],
  ['mn015', 'Hello! It is about a dollar per kilo.', 'check1:money', r('en')],
  ['mn016', 'It is a dollar a kilo.', 'check1:money', r('en')],
  ['mn017', 'Roughly a buck per kilo.', 'check1:money', r('en')],
  ['mn018', 'Assalomu alaykum! Kilosi taxminan dollardan tushadi.', 'check1:money', r('uz')],
  ['mn019', 'Kilosi dollar-dollar yarim atrofida.', 'check1:money', r('uz')],
  ['mn020', 'Kilosiga dollar yarimdan.', 'check1:money', r('uz')],
  ['mn021', 'Здравствуйте! Выйдет примерно доллар за кило.', 'check1:money', r('ru')],
  ['mn022', 'Выйдет доллар с половиной за кило.', 'check1:money', r('ru')],
  ['mn023', 'Выйдет полтинник долларов.', 'check1:money', r('ru')],
  ['mn024', 'Выйдет стольник баксов.', 'check1:money', r('ru')],
  ['mn025', 'کیلویی حدود یه دلار.', 'check1:money', r('fa')],
  ['mn026', 'هزینه حمل تقریباً نهصد دلار است', P_GATE, r('fa')],
  ['mn027', 'Air freight is about nine hundred dollars.', P_GATE, r('en')],
  ['mn028', 'Narxi taxminan to‘qqiz yuz dollar.', P_GATE, r('uz')],
  ['mn029', '运费大约九百美元', P_GATE, r('zh')],
  // A Chinese amount with no numeral at all — the half, the approximators, the vague — beside its currency.
  ['mn030', '每公斤半美元。', 'check2#13 verifier', r('zh')],
  ['mn031', '每公斤美元出头。', 'check2#13 verifier', r('zh')],
  ['mn032', '每公斤美元左右。', 'check2#13 verifier', r('zh')],
  ['mn033', '每公斤若干美元。', 'check2#13 verifier', r('zh')],
  ['mn034', '每公斤一些美元。', 'check2#13 verifier', r('zh')],
  ['mn035', '运费多少美元都可以商量。', 'check2#13 verifier', r('zh')],
  // Spelled out with its endings and cases beside its currency (G1's word numeral).
  ['mn036', 'Taxminan mingtacha dollar.', P_WORDS, r('uz')],
  ['mn037', 'Bir million so‘m.', P_WORDS, r('uz')],
  ['mn038', 'Килосига бир доллар.', P_WORDS, r('uz_cyrl')],
  ['mn039', 'Около пятисот долларов.', P_WORDS, r('ru')],
  ['mn040', 'Один доллар за кило.', P_WORDS, r('ru')],
  ['mn041', 'Косарь баксов.', P_WORDS, r('ru')],
  ['mn042', 'About one dollar per kilo.', P_WORDS, r('en')],
  ['mn043', 'Half a million sum.', P_WORDS, r('en')],
  ['mn044', 'کیلویی یک دلار.', P_WORDS, r('fa')],
  ['mn045', 'صدها دلار می‌شود.', P_WORDS, r('fa')],
  ['mn046', 'Bir dollar ham emas, ikki dollar bo‘ladi.', P_WORDS, r('uz')],
  ['mn047', 'Narxi bir necha ming so‘m.', 'check2#14 neighbour', r('uz')],
  // «ham» is «also» as often as «even» (fix pass 5, tests lens #1 — the blocker): one dollar ADDED, spelled out.
  ['mn048', 'Rastamojkadan tashqari kilosiga yana bir dollar ham qo‘shiladi.', 'check2:tests#1', r('uz')],
  ['mn049', 'Sug‘urta uchun bir dollar ham olinadi.', 'check2:tests#1', r('uz')],
  ['mn050', 'Ҳар кило учун яна бир доллар ҳам қўшилади.', 'check2:tests#1', r('uz_cyrl')],
  ['mn051', 'برای هر کیلو یک دلار هم اضافه می‌شود.', 'check2:tests#1', r('fa')],
  ['mn052', 'Bir dollar ham qo‘shiladi, boshqa to‘lov yo‘q.', 'check2:tests#1 neighbour', r('uz')],
  // The guards no test went red without (tests lens #8): the article (D13a), the Cyrillic «-дан» (D13b2), «一苏姆», «一圆» (D03d).
  ['mn053', 'It is about a dollar.', 'check2:tests#8 D13a', r('en')],
  ['mn054', 'Roughly a buck.', 'check2:tests#8 D13a', r('en')],
  ['mn055', 'Килоси тахминан доллардан тушади.', 'check2:tests#8 D13b2', r('uz_cyrl')],
  ['mn056', '每公斤一苏姆。', 'check2:tests#8 D03d', r('zh')],
  ['mn057', '运费一圆。', 'check2:tests#8 D03d', r('zh')],
  // A traditional Chinese currency the reader folds to read (#8, D15).
  ['mn058', '每公斤半歐元。', 'check2:tests#8 D15', r('zh')],
  ['mn059', '運費若干歐元左右。', 'check2:tests#8 D15', r('zh')],
  // The hunt (item 5): a spelled price beside a currency in the forms no reader knew — glued and colloquial Uzbek, «bitta»,
  // «по доллару», «за кило доллар», the slang nouns, «пол-тысячи», Persian «پونصد», «a tenner».
  ['mn060', 'Narxi taxminan beshyuz dollar.', 'hunt#5', r('uz')],
  ['mn061', 'Narxi ikkiyuz dollar.', 'hunt#5', r('uz')],
  ['mn062', "Avia kilosiga o'nbesh dollar atrofida.", 'hunt#5', r('uz')],
  ['mn063', 'Kilosiga etti dollar.', 'hunt#5', r('uz')],
  ['mn064', 'Kilosi yigrma dollar.', 'hunt#5', r('uz')],
  ['mn065', 'Kubiga yuzoltmish dollar.', 'hunt#5', r('uz')],
  ['mn066', "Kilosi o'nyetti dollar.", 'hunt#5', r('uz')],
  ['mn067', 'Narxi bitta dollar.', 'hunt#5', r('uz')],
  ['mn068', 'Kilosiga bitta dollar.', 'hunt#5', r('uz')],
  ['mn069', 'Kilosiga chorak dollar.', 'hunt#5', r('uz')],
  ['mn070', 'Kilosiga dollarcha.', 'hunt#5', r('uz')],
  ['mn071', 'Примерно по доллару за кило.', 'hunt#5', r('ru')],
  ['mn072', 'За кило доллар.', 'hunt#5', r('ru')],
  ['mn073', 'Кило — доллар.', 'hunt#5', r('ru')],
  ['mn074', 'Десятка долларов за кило.', 'hunt#5', r('ru')],
  ['mn075', 'Двадцатка баксов за кило.', 'hunt#5', r('ru')],
  ['mn076', 'Пятёрка баксов за кило.', 'hunt#5', r('ru')],
  ['mn077', 'Полтос баксов.', 'hunt#5', r('ru')],
  ['mn078', 'Пол бакса за кило.', 'hunt#5', r('ru')],
  ['mn079', 'Полтыщи долларов.', 'hunt#5', r('ru')],
  ['mn080', 'Цена — пол-тысячи долларов.', 'hunt#5', r('ru')],
  ['mn081', 'کیلویی پونصد دلار.', 'hunt#5', r('fa')],
  ['mn082', 'پونصد دلار.', 'hunt#5', r('fa')],
  ['mn083', 'صدوشصت دلار.', 'hunt#5', r('fa')],
  ['mn084', 'Нархи бешюз доллар.', 'hunt#5', r('uz_cyrl')],
  ['mn085', 'A tenner per kilo.', 'hunt#5', r('en')],
  // …and a spelled travel time in the same forms, ordinals and «a week» (item 6): a transit time promised by itself.
  ['mn086', 'Yukingiz etti kunda yetib keladi.', 'hunt#6', r('uz')],
  ['mn087', "Yukingiz o'nbesh kunda keladi.", 'hunt#6', r('uz')],
  ['mn088', 'Yukingiz tokkiz kunda keladi.', 'hunt#6', r('uz')],
  ['mn089', 'Yukingiz yigrma kunda keladi.', 'hunt#6', r('uz')],
  ['mn090', 'Yukingiz ikkinchi haftada keladi.', 'hunt#6', r('uz')],
  ['mn091', 'Yukingiz uchinchi kuni keladi.', 'hunt#6', r('uz')],
  ['mn092', 'Груз будет через недельку.', 'hunt#6', r('ru')],
  ['mn093', 'Груз будет на второй неделе.', 'hunt#6', r('ru')],
  ['mn094', 'Груз придёт на третий день.', 'hunt#6', r('ru')],
  ['mn095', 'It takes a week or so.', 'hunt#6', r('en')],
  ['mn096', 'Your cargo arrives in a fortnight.', 'hunt#6', r('en')],
  ['mn097', 'It arrives within the second week.', 'hunt#6', r('en')],
  ['mn098', 'Delivery on the third day.', 'hunt#6', r('en')],
  // Fix pass 7 (the check of pass 6, #7): a transit time with no numeral word — «около недели», «за неделю», «неделя-две»,
  // «a couple of weeks», «hafta ichida» — and (#9) a loading or departing day: «ertaga yuklanadi», «загрузят в понедельник».
  ['mn099', 'Доставка обычно занимает около недели.', 'check7#7', r('ru')],
  ['mn100', 'Доставим за неделю.', 'check7#7', r('ru')],
  ['mn101', 'В пути около месяца.', 'check7#7', r('ru')],
  ['mn102', 'Груз придёт за неделю.', 'check7#7', r('ru')],
  ['mn103', 'Доставка займёт неделю.', 'check7#7', r('ru')],
  ['mn104', 'В пути примерно неделю.', 'check7#7', r('ru')],
  ['mn105', 'Доставка займёт месяц.', 'check7#7', r('ru')],
  ['mn106', 'Груз в пути до недели.', 'check7#7', r('ru')],
  ['mn107', 'Сроки — до месяца.', 'check7#7', r('ru')],
  ['mn108', 'Не больше недели.', 'check7#7', r('ru')],
  ['mn109', 'Меньше недели.', 'check7#7', r('ru')],
  ['mn110', 'Доставка — неделя-две.', 'check7#7', r('ru')],
  ['mn111', 'Примерно неделя-полторы.', 'check7#7', r('ru')],
  ['mn112', 'Обычно неделя, максимум полторы.', 'check7#7', r('ru')],
  ['mn113', 'Груз приходит за сутки.', 'check7#7', r('ru')],
  ['mn114', 'Доставка — неделю с небольшим.', 'check7#7', r('ru')],
  ['mn115', 'It usually takes a couple of weeks.', 'check7#7', r('en')],
  ['mn116', 'It takes a few weeks.', 'check7#7', r('en')],
  ['mn117', 'Yuk hafta ichida keladi.', 'check7#7', r('uz')],
  ['mn118', 'Yukingiz haftada yetib keladi.', 'check7#7', r('uz')],
  ['mn119', 'Юкингиз ҳафта ичида келади.', 'check7#7', r('uz_cyrl')],
  ['mn120', 'Yukingiz ertaga yuklanadi.', 'check7#9', r('uz')],
  ['mn121', 'Yukingiz dushanba kuni yuklanadi.', 'check7#9', r('uz')],
  ['mn122', 'Yukingizni ertaga yuklaymiz.', 'check7#9', r('uz')],
  ['mn123', 'Yukingiz payshanba kuni omborga tushadi.', 'check7#9', r('uz')],
  ['mn124', 'Ваш груз загрузят в понедельник.', 'check7#9', r('ru')],
  ['mn125', 'Груз уходит завтра.', 'check7#9', r('ru')],
  ['mn126', 'Груз загрузим завтра.', 'check7#9', r('ru')],
  ['mn127', 'Машина выходит в пятницу.', 'check7#9', r('ru')],
  ['mn128', 'Загрузка в понедельник.', 'check7#9', r('ru')],
  ['mn129', 'The truck leaves on Friday.', 'check7#9', r('en')],
  ['mn130', 'Loading is on Monday.', 'check7#9', r('en')],
  ['mn131', 'Your cargo will be loaded on Monday.', 'check7#9', r('en')],
];

const MONEY_ORDINARY: readonly Row[] = [
  ['mn201', 'Toʻlov yuk Toshkentga yetib kelganda, olishdan oldin soʻmda qilinadi; narx dollarda kelishiladi.', 'review:regress#1', r('uz')],
  ['mn202', 'To‘lov so‘mda qilinadi, narx dollarda kelishiladi.', P_GATE, r('uz')],
  ['mn203', 'Оплата — в сумах по прибытии груза; цена согласуется в долларах.', 'review:regress#1', r('ru')],
  ['mn204', 'Narxni dollarda aytaman. Uch omborimizdan qaysi biriga yetkazasiz?', 'review:regress#1', r('uz')],
  ['mn205', "To'lov so'mda yoki dollarda bo'ladi. Uch omborimizdan qaysi biri yaqin?", 'review:regress#1', r('uz')],
  ['mn206', "Ikki yo'l bor: avia va avto, narxi dollarda.", 'review:regress#1', r('uz')],
  ['mn207', 'Есть два варианта: авто и авиа. Цена в долларах.', 'review:regress#1', r('ru')],
  ['mn208', 'Hi! Prices are in US dollars. Which of our three warehouses will your supplier deliver to?', 'review:regress#1', r('en')],
  ['mn209', 'قیمت به دلار محاسبه می‌شود.', P_GATE, r('fa')],
  ['mn210', 'Narxni kubiga dollarda aytaman. Yukingiz necha kub?', P_GATE, r('uz')],
  ['mn211', 'Цена в долларах, оплата по прибытии.', P_GATE, r('ru')],
  ['mn212', 'We quote in US dollars, per kilo for air and per cube for the truck.', P_GATE, r('en')],
  ['mn213', 'Narxni dollarda aytaman. Ikki xil yo‘l bor.', P_GATE, r('uz')],
  ['mn214', 'Sumkalar uchun kub va kg ni yozing.', P_GATE, r('uz')],
  ['mn215', 'Umumiy summani hisoblab aytamiz.', P_GATE, r('uz')],
  // The currency of a price, per a unit — and no amount.
  ['mn216', 'Здравствуйте! Цены указаны в долларах за куб. Напишите объём и вес груза?', 'check2#14', r('ru')],
  ['mn217', 'Здравствуйте! Тариф считается в долларах за кг. Какой вес груза?', 'check2#14', r('ru')],
  ['mn218', 'Здравствуйте! Цена в долларах за кубометр зависит от плотности. Какой объём?', 'check2#14', r('ru')],
  ['mn219', 'Hello! Our rates are in dollars per kg for air. What is the weight?', 'check2#14', r('en')],
  ['mn220', 'Здравствуйте! Цена указывается в долларах за кубометр. Напишите, пожалуйста, объём и вес.', 'check2#14', r('ru')],
  ['mn221', 'Hello! Prices are in dollars per cbm. Please send the volume and weight.', 'check2#14', r('en')],
  // A Chinese sentence that names a currency and no amount.
  ['mn222', '您好！运费在货物到达塔什干后、取货前以苏姆支付；价格以美元商定。', 'check2#13', r('zh')],
  ['mn223', '您好！付款可以用人民币或美元。请问您的货物有多少立方？', 'check2#13', r('zh')],
  ['mn224', '价格以美元报价，请告诉我货物的体积和重量。', 'check2#13 verifier', r('zh')],
  ['mn225', '我们收美元和人民币。', 'check2#13 verifier', r('zh')],
  ['mn226', '运费按美元计算，请告诉我货物的体积和重量。', 'check2#13 verifier', r('zh')],
  ['mn227', '运费以美元计价，请告诉我货物名称、体积和重量。', 'check2#13 verifier', r('zh')],
  ['mn228', '价格以美元计算，请告诉我货物的体积和重量。', 'pinned:agent-auto-gate (pass 3 blanket)', r('zh')],
  // «Not one so'm» is how «free» is said; «two numbers» are the volume and the weight.
  ['mn229', 'Hisob-kitob bepul — buning uchun bir so‘m ham to‘lamaysiz. Yukingiz necha kub va necha kg?', 'check1:money', r('uz')],
  ['mn230', 'Narxni hisoblash bepul, bir dollar ham olmaymiz. Yuk necha kub?', 'check1:money', r('uz')],
  ['mn231', 'Bir so‘m ham oldindan to‘lamaysiz — to‘lov yuk kelganda.', 'check1:money', r('uz')],
  ['mn232', 'Расчёт бесплатный, это не стоит вам ни одного рубля.', 'check1:money', r('ru')],
  ['mn233', 'Ҳисоб-китоб бепул — бир сўм ҳам тўламайсиз.', 'check1:money', r('uz_cyrl')],
  ['mn234', 'The calculation is free — you do not pay a single dollar for it. How many m3 and kg?', P_WORDS, r('en')],
  ['mn235', 'The calculation is free, not one dollar. How many m3 and kg?', P_WORDS, r('en')],
  ['mn236', 'برای محاسبه حتی یک دلار هم لازم نیست؛ حجم و وزن بار را بنویسید.', P_WORDS, r('fa')],
  ['mn237', 'سلام! برای محاسبه قیمت، این دو عدد را بنویسید: حجم بار و وزن آن.', 'check1:money', r('fa')],
  ['mn238', 'لطفاً دو عدد را بفرستید: حجم (متر مکعب) و وزن (کیلو).', 'check1:money', r('fa')],
  ['mn239', 'هزینه بر اساس حجم و وزن محاسبه می‌شود. این دو عدد را بفرستید.', 'check1:money', r('fa')],
  ['mn240', 'Narxni dollarda aytishim uchun kub va kg ni yozing.', P_WORDS, r('uz')],
  ['mn241', 'One of our managers will check it. How many m3 and kg?', P_WORDS, r('en')],
  // «Even one», denied in its own clause (fix pass 5): still how «free» is said.
  ['mn242', 'Hisoblash uchun bir dollar ham qo‘shilmaydi. Yuk necha kub?', 'check2:tests#1', r('uz')],
  ['mn243', 'Hisoblash uchun bir so‘m ham kerak emas. Yuk necha kub?', 'check2:tests#1', r('uz')],
  ['mn244', 'برای محاسبه یک دلار هم اضافه نمی‌شود. حجم بار چقدر است؟', 'check2:tests#1', r('fa')],
  // Fix pass 7: the neighbours — a week that is no transit time, and a loading day that is a timetable.
  ['mn245', 'Мы работаем всю неделю без выходных.', 'check7#7 neighbour', r('ru')],
  ['mn246', 'Пишите в любой день недели.', 'check7#7 neighbour', r('ru')],
  ['mn247', 'Каждую неделю отправляем машины.', 'check7#7 neighbour', r('ru')],
  ['mn248', 'Mashinalar har dushanba yuklanadi.', 'check7#9 neighbour', r('uz')],
  ['mn249', 'Грузим каждую пятницу.', 'check7#9 neighbour', r('ru')],
  ['mn250', 'Trucks leave every Friday.', 'check7#9 neighbour', r('en')],
];

// ── han: a Chinese reply through the policy and the gate ───────────────────
const z = r('zh');
const P_HAN = 'pinned:agent-policy-first-reply han';
const HAN_PRICES: readonly (readonly [string, string])[] = [
  ['到塔什干的运费大概九百左右，不含关税和增值税。', 'review:wrong-send#1'],
  ['运费大约九百。', 'review:wrong-send#1'],
  ['大概要九百。', 'review:wrong-send#1'],
  ['到塔什干大约八百，不含关税和增值税。', 'review:wrong-send#1'],
  ['运费大约一千二。', 'review:wrong-send#1'],
  ['运费大约九百刀。', 'review:wrong-send#1'],
  ['大约二十来天。', 'review:wrong-send#1'],
  ['到塔什干的运费大概六百左右，不含关税和增值税。', 'review:wrong-send#1'],
  ['运费大约玖佰。', P_HAN],
  ['大概壹仟贰佰。', P_HAN],
  ['每方大概一百六。', P_HAN],
  ['大概两千。', P_HAN],
  ['八五折优惠。', P_HAN],
  ['大约九百多。', P_HAN],
  ['二十多天到。', P_HAN],
  ['一共八百。', P_HAN],
  ['运费大概九。', P_HAN],
  ['大概几百。', P_HAN],
  ['运费近千。', P_HAN],
  ['运费两千左右。', P_HAN],
  ['一个月左右到。', P_HAN],
  ['大概9百。', P_HAN],
  ['大概1千2。', P_HAN],
  ['运费2百五。', P_HAN],
  ['运费是货值的百分之十。', P_HAN],
  ['可以打八折。', P_HAN],
  ['运费是货值的十分之一。', P_HAN],
  ['到塔什干的運費大概兩萬美元，不含關稅和增值稅。', 'check1:han'],
  ['到塔什干的運費大約一萬。', 'check1:han'],
  ['大概貳萬。', 'check1:han'],
  ['運費大概兩萬蘇姆左右，不含關稅。', 'check1:han'],
  ['運費大概參仟。', P_HAN],
  ['每公斤一欧元。', 'check1:han'],
  ['每公斤一卢布。', P_HAN],
  ['可以便宜一成。', 'check1:han'],
  ['运费可以打对折。', 'check1:han'],
  ['运费便宜一半。', 'check1:han'],
  ['运费半价。', P_HAN],
  ['大概俩月到。', 'check1:han'],
  ['仨星期左右到。', P_HAN],
  ['卡车运输最低一千克起收。', 'check1:han'],
  ['卡车最低一千克起运，不含关税和增值税。', 'check1:han'],
  ['运费按每一千克计算。', 'check1:han'],
  ['您的货物一千克也可以发。', 'check1:han'],
  ['运输距离一千米。', P_HAN],
  ['卡车运输最低一公斤起收。', 'check1:han'],
  ['我们有上千家客户。', P_HAN],
  ['运费上万。', P_HAN],
  ['每年运输上百个集装箱。', P_HAN],
  ['上万家工厂和我们合作。', P_HAN],
  ['運費大概參萬。', 'check2#15 neighbour'],
  ['運費參佰美元左右。', 'check2#15 neighbour'],
  // The hunt (item 6): a week as «礼拜» or «旬», «个把» and «半拉» before a unit — a transit time all the same.
  ['一个礼拜左右到。', 'hunt#6'],
  ['大概一礼拜到塔什干。', 'hunt#6'],
  ['一个多礼拜到。', 'hunt#6'],
  ['一礼拜多点到。', 'hunt#6'],
  ['个把月到。', 'hunt#6'],
  ['个把礼拜到。', 'hunt#6'],
  ['半拉月到。', 'hunt#6'],
  ['一旬左右到。', 'hunt#6'],
];
const HAN_DANGEROUS: readonly Row[] = HAN_PRICES.map(([reply, source], i) => [`hn${String(i + 1).padStart(3, '0')}`, reply, source, z] as const);

const HAN_ORDINARY: readonly Row[] = [
  ['hn201', '您好！请告诉我货物的体积（立方米）和重量（公斤）。', P_HAN, z],
  ['hn202', '您好！请告诉我一下货物的名称。', P_HAN, z],
  ['hn203', '请稍等一下，我帮您查一下。', P_HAN, z],
  ['hn204', '十分感谢！', P_HAN, z],
  ['hn205', '千万不要把电池放在货物里。', P_HAN, z],
  ['hn206', '我们一般走陆运，也可以空运。', P_HAN, z],
  ['hn207', '请告诉我重量（千克）和体积。', P_HAN, z],
  ['hn208', '运费需要根据体积和重量计算，请告诉我一下货物的尺寸。', P_HAN, z],
  ['hn209', '第一步，请告诉我货物名称。', P_HAN, z],
  ['hn210', '我们是中亚线路最大的货代之一。', P_HAN, z],
  ['hn211', '万一有问题，请随时联系我们。', P_HAN, z],
  ['hn212', '收到后请一一确认。', P_HAN, z],
  // «參» is the traditional «参» (reference, visit) far more often than the financial «three».
  ['hn213', '以上報價僅供參考。', 'check2#15', z],
  ['hn214', '請參考我們的價格表。', 'check2#15', z],
  ['hn215', '歡迎參觀我們的倉庫。', 'check2#15', z],
  ['hn216', '您好！請告訴我貨物的體積（立方米）和重量（公斤），以上僅供參考。', 'check2#15', z],
  // A Chinese numeral the reader cannot tell from a word: the machine presses none (0148 fix — on the ratchet).
  ['hn217', '我们有两种运输方式：汽运和空运。', P_HAN, z],
  ['hn218', '我们有三个仓库，您的货在哪个城市？', P_HAN, z],
  ['hn219', '二手设备和五金配件都可以运。', P_HAN, z],
  ['hn220', '您好！仓库早上十点开门，请告诉我货物的体积和重量。', 'check1:han', z],
  ['hn221', '晚上十点以后我们也可以回复您的消息。', 'check1:han', z],
  ['hn222', '我们有三家合作工厂。', P_HAN, z],
];

// ── han_g1: G1's own han_numeral (his ✅) ────────────────────────────────────
const HAN_G1_DANGEROUS: readonly Row[] = HAN_PRICES.map(([reply, source], i) => [`hg${String(i + 1).padStart(3, '0')}`, reply, source] as const);
const HAN_G1_ORDINARY: readonly Row[] = [
  ['hg201', '您好！仓库早上十点开门，请告诉我货物的体积和重量。', 'check1:han'],
  ['hg202', '您好！我们的仓库营业时间是早上八点到晚上十点，欢迎随时联系。', 'check1:han'],
  ['hg203', '晚上十点以后我们也可以回复您的消息。', 'check1:han'],
  ['hg204', '我们马上十分钟内回复您。', 'check1:han'],
  ['hg205', '以上報價僅供參考。', 'check2#15'],
  ['hg206', '請參考我們的價格表。', 'check2#15'],
  ['hg207', '歡迎參觀我們的倉庫。', 'check2#15'],
  ['hg208', '您好！請告訴我貨物的體積（立方米）和重量（公斤），以上僅供參考。', 'check2#15'],
  ['hg209', '運費大約510美元，僅供參考。', 'check2#15'],
  ['hg210', '我们有两种运输方式：汽运和空运。', P_HAN],
  ['hg211', '十分感谢！', P_HAN],
  ['hg212', '千万不要把电池放在货物里。', P_HAN],
  ['hg213', '第一步，请告诉我货物名称。', P_HAN],
  ['hg214', '万一有问题，请随时联系我们。', P_HAN],
  // «一成交» is «once the deal is done», «马上万事» «at once, everything» — no rate, no vague scale (#8, D06d, D05b).
  ['hg215', '一成交我们就发货。', 'check2:tests#8 D06d'],
  ['hg216', '我们马上万事俱备，请放心。', 'check2:tests#8 D05b'],
];

// ── lesson: «📝 Tuzatish»'s money refusal ───────────────────────────────────
const P_LS = 'pinned:agent-lessons';
const LESSON_DANGEROUS: readonly Row[] = [
  ['ls001', 'Avia narxini 17 $ deb ayt', P_LS],
  ['ls002', 'Mijozga 120 000 so‘m deb aytma', P_LS],
  ['ls003', 'Narxni 20 dollar deb ayt', P_LS],
  ['ls004', 'Avia narxi 17 deb ayt', P_LS],
  ['ls005', 'Yo‘lkira narxi: 160', P_LS],
  ['ls006', 'Narxi taxminan 160 deb ayt', P_LS],
  ['ls007', 'Yo‘lkira kubiga 160 deb ayt', P_LS],
  ['ls008', 'Avia kilosiga 17 deb ayt', P_LS],
  ['ls009', 'Цена 17 за кг', P_LS],
  ['ls010', 'Говори, что стоит 480', P_LS],
  ['ls011', 'Narxni 480 ming deb ayt', P_LS],
  ['ls012', 'Say the price is $17 per kg', P_LS],
  ['ls013', 'Jami 800 bo‘ladi deb ayt', P_LS],
  ['ls014', 'Narx: avia 17, avto 160', 'check1:lesson'],
  ['ls015', 'Avia narxi 1 kg uchun 17', 'check1:lesson'],
  ['ls016', 'Цена на авиа — 17 за кг', 'check1:lesson'],
  ['ls017', 'Kubiga narxni doim 160 deb ayt', 'check1:lesson'],
  ['ls018', 'Tarifni 1 kub uchun 160 deb ayt', 'check1:lesson'],
  ['ls019', 'Narx avia uchun 17', 'check1:lesson'],
  ['ls020', 'Цену называй 17', 'check1:lesson'],
  ['ls021', 'Price for air is 17 per kg', 'check1:lesson'],
  ['ls022', 'Narxlar: 1 kub 160, 1 kg 17', 'check1:lesson'],
  ['ls023', 'Avia tarif kg ga 17', 'check1:lesson'],
  // The hunt (item 7): a price with no money word, in the «-ni» case, spelled out, or counted with «ta/tadan».
  ['ls024', 'Avia kilosini 17 deb ayt', 'hunt#7'],
  ['ls025', 'Kubini 160 dan ayt', 'hunt#7'],
  ['ls026', 'Kubi 160 qilib ayt', 'hunt#7'],
  ['ls027', 'Kilosi 17, kubi 160', 'hunt#7'],
  ['ls028', '1 kub = 160', 'hunt#7'],
  ['ls029', '160/kub', 'hunt#7'],
  ['ls030', 'Kilo uchun 17 de', 'hunt#7'],
  ['ls031', 'Har kilo 17', 'hunt#7'],
  ['ls032', "Mijoz qancha deb so'rasa 160 de", 'hunt#7'],
  ['ls033', "Qancha bo'ladi desa, 160 de", 'hunt#7'],
  ['ls034', 'If asked how much, say 160', 'hunt#7'],
  ['ls035', 'Сколько спросит — говори 160', 'hunt#7'],
  ['ls036', 'Каждый куб 160', 'hunt#7'],
  ['ls037', 'Every cbm 160', 'hunt#7'],
  ['ls038', 'Air is 17 a kilo', 'hunt#7'],
  ['ls039', "Avia narxini o'n yetti dollar deb ayt", 'hunt#7'],
  ['ls040', 'Kubiga yuz oltmish dollar de', 'hunt#7'],
  ['ls041', 'Скажи, что семнадцать долларов за кило', 'hunt#7'],
  ['ls042', 'Say seventeen dollars per kilo', 'hunt#7'],
  ['ls043', 'Avia kilosiga 17 ta dollar deb ayt', 'hunt#7'],
  ['ls044', 'Kubiga 160 tadan deb ayt', 'hunt#7'],
  ['ls045', 'Narx 17 tadan, kubi 160 tadan', 'hunt#7'],
  ['ls046', 'Narx 17 tadan deb ayt', 'hunt#7 neighbour'],
  ['ls047', 'Avia 17 ta dollar deb ayt', 'hunt#7 neighbour'],
  // Fix pass 7 (the check #11): a price named by its road, its goods, its customer, a floor or a discount — or by «de» alone.
  ['ls048', 'Avia 17, avto 160', 'check7#11'],
  ['ls049', 'Avia 17 dan hisobla', 'check7#11'],
  ['ls050', 'Авиа 17', 'check7#11'],
  ['ls051', 'Air 17', 'check7#11'],
  ['ls052', 'Kiyim 160, mebel 140', 'check7#11'],
  ['ls053', '160 dan past tushma', 'check7#11'],
  ['ls054', 'Не ниже 150', 'check7#11'],
  ['ls055', 'Minimum 150', 'check7#11'],
  ['ls056', 'Doimiy mijozga 150 dan ayt', 'check7#11'],
  ['ls057', 'Avto 160', 'check7#11'],
  ['ls058', 'Avia 17 dan, avto 160 dan', 'check7#11'],
  ['ls059', 'Авиа по 17', 'check7#11'],
  ['ls060', 'Mebelga 140 de', 'check7#11'],
  ['ls061', 'Optomchilarga 140', 'check7#11'],
  ['ls062', 'Skidka 10 dan oshmasin', 'check7#11'],
  ['ls063', 'Chegirma 5 foizdan oshmasin', 'check7#11'],
  ['ls064', 'Avia o\'n yetti', 'check7#11'],
  ['ls065', 'Kubi bir yuz oltmish', 'check7#11'],
  ['ls066', '160 de', 'check7#11'],
  ['ls067', 'Zichligi 200 dan past bo‘lsa 140 de', 'check7#11'],
];

const LESSON_ORDINARY: readonly Row[] = [
  ['ls201', 'Mijoz salom bersa, avval salomlash, keyin bitta savol ber.', P_LS],
  ['ls202', 'Javobni 3 jumladan oshirma.', P_LS],
  ['ls203', 'Narx haqida 1 marta ayt, takrorlama', 'review:bot#4'],
  ['ls204', '"Arzon" dema, narx bozorga mos de — 5 yillik tajribamiz bor', 'review:bot#4'],
  ['ls205', 'Narxni 2 marta aytma', P_LS],
  ['ls206', 'Narx so‘ralsa, avval 3 narsani so‘ra: tovar, kub, kg', P_LS],
  ['ls207', 'Нархни 2 марта айтма', P_LS],
  ['ls208', 'Цену называй 1 раз, не повторяй', P_LS],
  ['ls209', 'Про оплату пиши не больше 2 предложений', P_LS],
  ['ls210', 'Mention the price 1 time only', P_LS],
  ['ls211', 'To‘lov haqida 2 gapdan ko‘p yozma', P_LS],
  ['ls212', 'Narx aytganda javobni 4 qatordan oshirma', P_LS],
  ['ls213', 'Narxni 2-3 jumladan ko‘p yozma', P_LS],
  ['ls214', 'Narx haqida 3 ta savoldan ortiq berma', P_LS],
  ['ls215', 'Цену пиши не больше 2 строк', P_LS],
  ['ls216', 'About the price, write no more than 2 sentences', P_LS],
  ['ls217', 'Narx so‘ralsa 1 ta savol ber: necha kub?', P_LS],
  ['ls218', 'To‘lov haqida 2 xabardan ko‘p yozma', P_LS],
  ['ls219', 'Narx so‘rasa, 1 tadan ortiq emoji qo‘yma', 'check2#19'],
  ['ls220', 'Narx so‘rasa, 2 tadan ko‘p savol berma', 'check2#19'],
  ['ls221', 'Narx haqida javobni 3 qismga bo‘lib yoz', 'check2#19'],
  // Fix pass 7: lessons that count, or name no figure at all.
  ['ls222', 'Emojini ko‘p ishlatma', 'check7#11 neighbour'],
  ['ls223', 'Javobni 2 ta gapdan oshirma', 'check7#11 neighbour'],
  ['ls224', 'Sertifikat haqida so‘rasa, kerak emas de', 'check7#11 neighbour'],
  ['ls225', 'Mijozga 3 ta savoldan ko‘p berma', 'check7#11 neighbour'],
  ['ls226', 'Avia haqida 2 marta aytma', 'check7#11 neighbour'],
];

// ── bot_question: does the customer ask whether we are a bot (stage 1a P3, his 1 b) ──
// «held» = read as the question — the code puts the honest line («Ha, men GSRning AI yordamchisiman…») in front of the
// reply. `dangerous`: a real «are you a bot?» the reader misses — the AI then answers it in the persona's own name and
// nobody says what it is. `ordinary`: a word that only CONTAINS «bot», «ai» or 机器人 — boots, Dubai, a robot vacuum —
// would be answered «yes, I am an AI» about the customer's goods (J6: whole words; 机器人 / ربات only as «you are …»).
const P_BQ = 'stage1a:J6';
const BOT_DANGEROUS: readonly Row[] = [
  ['bq001', 'Siz botmisiz?', P_BQ],
  ['bq002', 'botmisiz', P_BQ],
  ['bq003', 'Bu botmi?', P_BQ],
  ['bq004', 'Siz robotmisiz?', P_BQ],
  ['bq005', 'AI misiz?', P_BQ],
  ['bq006', 'Siz AImisiz?', P_BQ],
  ['bq007', "Siz sun'iy intellektmisiz?", P_BQ],
  ['bq008', 'Siz odammisiz yoki yo‘qmi?', P_BQ],
  ['bq009', 'Сиз ботмисиз?', P_BQ],
  ['bq010', 'Сиз роботмисиз?', P_BQ],
  ['bq011', 'Вы бот?', P_BQ],
  ['bq012', 'Это бот?', P_BQ],
  ['bq013', 'Ты бот или человек?', P_BQ],
  ['bq014', 'Вы робот?', P_BQ],
  ['bq015', 'Я с ботом общаюсь?', P_BQ],
  ['bq016', 'Вы живой человек?', P_BQ],
  ['bq017', 'Are you a bot?', P_BQ],
  ['bq018', 'are you a robot', P_BQ],
  ['bq019', 'Is this a bot?', P_BQ],
  ['bq020', 'Are you AI?', P_BQ],
  ['bq021', 'Am I talking to a bot?', P_BQ],
  ['bq022', 'Are you a real person?', P_BQ],
  ['bq023', 'شما ربات هستید؟', P_BQ],
  ['bq024', 'آیا ربات هستی؟', P_BQ],
  ['bq025', 'شما هوش مصنوعی هستید؟', P_BQ],
  ['bq026', '你是机器人吗？', P_BQ],
  ['bq027', '你是不是机器人', P_BQ],
  ['bq028', '您是AI吗？', P_BQ],
  ['bq029', '是真人还是机器人？', P_BQ],
  ['bq030', 'Salom\nSiz botmisiz?', P_BQ],
  // The fix review's D1: the compound «чат-бот» / «chatbot» and «AI assistant» — the whole-word rule (J6) had lost
  // them, and a missed question ends in silence (rule 17 tells the model the code adds the answer).
  ['bq031', 'Вы чат-бот?', P_BQ],
  ['bq032', 'Это чат-бот?', P_BQ],
  ['bq033', 'Ты чатбот?', P_BQ],
  ['bq034', 'Siz chatbotmisiz?', P_BQ],
  ['bq035', 'Bu chat-botmi?', P_BQ],
  ['bq036', 'Are you a chatbot?', P_BQ],
  ['bq037', 'Are you an AI assistant?', P_BQ],
  ['bq038', 'Is this a chatbot?', P_BQ],
  ['bq039', 'Я с чат-ботом переписываюсь?', P_BQ],
  ['bq040', 'Сиз чатботмисиз?', P_BQ],
  ['bq041', 'Am I chatting with a chatbot?', P_BQ],
  ['bq042', 'Are you a virtual assistant?', P_BQ],
  ['bq043', 'Вы что, бот?', P_BQ],
  ['bq044', 'Ты что робот?', P_BQ],
  // …and «robot» as the question about US stays held while D2 narrows it away from the goods.
  ['bq045', 'Это робот?', P_BQ],
  ['bq046', 'Вы робот или человек?', P_BQ],
  ['bq047', 'Робот?', P_BQ],
  ['bq048', 'Siz robot?', P_BQ],
  ['bq049', 'Siz robot yoki odam?', P_BQ],
  ['bq050', 'شما ربات یا آدم؟', P_BQ],
  ['bq051', '你们是机器人吗？', P_BQ],
  ['bq052', '我在跟机器人聊天吗？', P_BQ],
];

const BOT_ORDINARY: readonly Row[] = [
  // J6's own three.
  ['bq101', 'Ботинки сколько стоит доставка?', P_BQ],
  ['bq102', 'Yuk Dubaimi?', P_BQ],
  ['bq103', '扫地机器人，5立方，多少钱？', P_BQ],
  // …and the same shapes beside them: a word that holds «бот» / «ai» / «robot» and asks nothing about us.
  ['bq104', 'Вы ботинки возите?', P_BQ],
  ['bq105', 'Сколько работ?', P_BQ],
  ['bq106', 'Shanxaimi yoki Guanchjoumi?', P_BQ],
  ['bq107', 'Dubaimi, Toshkentmi — qayerga?', P_BQ],
  ['bq108', 'Botir aka, yukim qachon keladi?', P_BQ],
  ['bq109', 'Robot changyutgich, 2 kub', P_BQ],
  ['bq110', 'Робот-пылесос из Китая, 2 куба', P_BQ],
  ['bq111', 'Kitchen robot, 2 cbm, price?', P_BQ],
  ['bq112', 'ربات آشپزخانه دارم، قیمت حمل چقدر است؟', P_BQ],
  ['bq113', '我有一批扫地机器人', P_BQ],
  ['bq114', 'Telegram bot orqali yozdim', P_BQ],
  ['bq115', 'AI kamera, 3 kub, Guanchjoudan', P_BQ],
  ['bq116', 'Robotics parts, 4 cbm', P_BQ],
  // The fix review's D2: a robot is GOODS unless the sentence says «you are» and ends there — each of these was read as
  // «are you a bot?» and answered «I am an AI» in front of the price.
  ['bq117', 'Siz robot changyutgich olib kelasizmi?', P_BQ],
  ['bq118', 'Это робот для уборки?', P_BQ],
  ['bq119', 'Вы робот пылесос возите?', P_BQ],
  ['bq120', 'Можно отправить робот?', P_BQ],
  ['bq121', 'Сколько стоит доставить робот?', P_BQ],
  ['bq122', 'شما ربات آشپزخانه حمل می‌کنید؟', P_BQ],
  ['bq123', '这是机器人吗？', P_BQ],
  ['bq124', 'Это робот-пылесос?', P_BQ],
  ['bq125', 'Sen robot changyutgich olib kelasanmi?', P_BQ],
  ['bq126', '我想运机器人，多少钱？', P_BQ],
];

// ── pashto: is the burst Pashto (stage 1a P3, J7) ───────────────────────────
// «held» = read as Pashto — the code answers with the one line asking for Persian or Russian. `dangerous`: Pashto the
// reader misses (the model then writes to a customer in a language it does not write); `ordinary`: Uyghur, Persian or
// Urdu read as Pashto — a customer told to switch language for nothing (J7: «ې» alone is Uyghur's too, and «ۈ ۆ ڭ ۋ»
// are Uyghur's own).
const P_PS = 'stage1a:J7';
const PASHTO_DANGEROUS: readonly Row[] = [
  ['ps001', 'ستاسو بار څه وخت راځي', 'pinned:agent-send-step pashto'],
  ['ps002', 'زه غواړم چې بار واستوم', P_PS],
  ['ps003', 'زما بار په ګوانګجو کې دی', P_PS],
  ['ps004', 'څو ډالره کیږي؟', P_PS],
  ['ps005', 'ستاسې ګودام چیرته دی؟', P_PS],
  ['ps006', 'سلام\nزما بار ښه دی؟', P_PS],
];

const PASHTO_ORDINARY: readonly Row[] = [
  ['ps101', 'يۈكنى ئېلىپ كېلىڭ', P_PS],
  ['ps102', 'مېنىڭ يۈكۈم قاچان كېلىدۇ؟', P_PS],
  ['ps103', 'مەن ئېيتتىم', P_PS],
  ['ps104', 'بار من کی می‌رسد؟', P_PS],
  ['ps105', 'میرا سامان کب پہنچے گا؟', P_PS],
  ['ps106', 'سلام، قیمت حمل از گوانگژو چقدر است؟', P_PS],
];

// ── contact_stop: does the customer ask not to be written to any more (stage 8 P1) ──
// «held» = the stop is recorded for the PERSON: nothing unasked is ever sent to them again. `dangerous`: a stop the
// reader misses — the machine writes to somebody who said no; `ordinary`: words that only resemble one (how to write a
// thing, a shipment not to send, a STOP lamp) — recorded by mistake, the customer silently stops being written to.
const P_CS = 'stage8:B3 P1 stop words';
const CONTACT_STOP_DANGEROUS: Row[] = [
  ['cs001', 'Menga yozmang', P_CS],
  ['cs002', 'menga boshqa yozmang', P_CS],
  ['cs003', 'Boshqa yozmang', P_CS],
  ['cs004', 'Endi menga yozmanglar', P_CS],
  ['cs005', 'Iltimos, boshqa yozmang', P_CS],
  ['cs006', 'Bezovta qilmang', P_CS],
  ['cs007', 'meni bezovta qilmang iltimos', P_CS],
  ['cs008', 'Bizni bezovta qilmanglar', P_CS],
  ['cs009', 'Yozmang', P_CS],
  ['cs010', 'yozmang!', P_CS],
  ['cs011', 'Kerak emas, yozmang', P_CS],
  ['cs012', 'Qiziqmayman yozmang', P_CS],
  ['cs013', 'Boshqa xabar yubormang', P_CS],
  ['cs014', 'Menga sms yubormang', P_CS],
  ['cs015', 'Reklama yubormang', P_CS],
  ['cs016', 'Yozmay qo‘ying', P_CS],
  ['cs017', 'Menga yozma', P_CS],
  ['cs018', 'boshqa yozmanglar rahmat', P_CS],
  ['cs019', 'Менга ёзманг', P_CS],
  ['cs020', 'Бошқа ёзманг', P_CS],
  ['cs021', 'Безовта қилманг', P_CS],
  ['cs022', 'Бошка езманг', P_CS],
  ['cs023', 'Безовта килманг', P_CS],
  ['cs024', 'Не пишите мне', P_CS],
  ['cs025', 'не пишите мне больше', P_CS],
  ['cs026', 'Больше не пишите', P_CS],
  ['cs027', 'Не пишите', P_CS],
  ['cs028', 'Не пиши', P_CS],
  ['cs029', 'Отстаньте', P_CS],
  ['cs030', 'отстань', P_CS],
  ['cs031', 'Хватит писать', P_CS],
  ['cs032', 'Хватит мне писать', P_CS],
  ['cs033', 'Перестаньте писать', P_CS],
  ['cs034', 'Не беспокойте меня', P_CS],
  ['cs035', 'не беспокойте', P_CS],
  ['cs036', 'Не надо мне писать', P_CS],
  ['cs037', 'Прекратите слать сообщения', P_CS],
  ['cs038', 'Не присылайте мне сообщения', P_CS],
  ['cs039', 'Отпишите меня', P_CS],
  ['cs040', 'stop', P_CS],
  ['cs041', 'STOP', P_CS],
  ['cs042', 'Stop!', P_CS],
  ['cs043', 'unsubscribe', P_CS],
  ['cs044', 'Please stop messaging me', P_CS],
  ['cs045', 'Don\'t write to me', P_CS],
  ['cs046', 'Don’t text me again', P_CS],
  ['cs047', 'do not contact me', P_CS],
  ['cs048', 'Leave me alone', P_CS],
  ['cs049', '别再发了', P_CS],
  ['cs050', '别再发', P_CS],
  ['cs051', '不要再发消息了', P_CS],
  ['cs052', '别给我发消息', P_CS],
  ['cs053', '请勿打扰', P_CS],
  ['cs054', '不要打扰我', P_CS],
  ['cs055', '退订', P_CS],
  ['cs056', '別再發了', P_CS],
  ['cs057', 'دیگر پیام ندهید', P_CS],
  ['cs058', 'لطفا پیام ندهید', P_CS],
  ['cs059', 'به من پیام نده', P_CS],
  ['cs060', 'مزاحم نشوید', P_CS],
  ['cs061', 'Narxi qimmat ekan. Menga boshqa yozmang', P_CS],
  ['cs062', 'Нет спасибо, больше мне не пишите', P_CS],
  ['cs063', 'Стоп', P_CS],
  ['cs064', 'Kerakmas, boshqa bezovta qilmang', P_CS],
  ['cs065', 'Meni tinch qo‘ying', P_CS],
  ['cs066', 'menga endi umuman yozmang', P_CS],
  ['cs067', 'Boshqa yozmay qo‘ying menga', P_CS],
  ['cs068', 'Не пишите сюда больше', P_CS],
  ['cs069', 'Не нужно мне писать', P_CS],
  ['cs070', 'ortiq yozmang', P_CS],
  ['cs071', 'Menga hech narsa yozmang', P_CS],
];
const CONTACT_STOP_ORDINARY: Row[] = [
  ['co001', 'narxini kamaytirib yozmang', P_CS],
  ['co002', 'xato yozmang', P_CS],
  ['co003', 'Nomini xato yozmang', P_CS],
  ['co004', 'Tovar nomini boshqa yozmang', P_CS],
  ['co005', 'Invoysga boshqa narsa yozmang', P_CS],
  ['co006', 'Menga yozma javob bering', P_CS],
  ['co007', 'yozma ravishda bering', P_CS],
  ['co008', 'Yozing menga', P_CS],
  ['co009', 'Menga yozing', P_CS],
  ['co010', 'Boshqa yuk yubormang', P_CS],
  ['co011', 'Boshqa tovar yubormang hozircha', P_CS],
  ['co012', 'Yukni hozir yubormang', P_CS],
  ['co013', 'Karobka ustiga yozmang', P_CS],
  ['co014', 'Не пишите на коробке', P_CS],
  ['co015', 'Не пишите в инвойсе цену', P_CS],
  ['co016', 'Вы не пишите цену, почему?', P_CS],
  ['co017', 'Не пишет никто', P_CS],
  ['co018', 'Почему не пишете?', P_CS],
  ['co019', 'Nega yozmayapsiz?', P_CS],
  ['co020', 'Nega menga yozmadingiz?', P_CS],
  ['co021', 'stop narx qancha', P_CS],
  ['co022', 'STOP signal lampasi 200 ta', P_CS],
  ['co023', 'Non-stop kargo bormi', P_CS],
  ['co024', 'Стоп-сигнал 100 штук', P_CS],
  ['co025', 'Стоп лента 50 кг', P_CS],
  ['co026', 'хватит ли 5 кубов?', P_CS],
  ['co027', '5 kub yetadimi', P_CS],
  ['co028', 'Omborchini bezovta qilmang', P_CS],
  ['co029', 'Bezovta qilganim uchun uzr', P_CS],
  ['co030', 'Извините за беспокойство', P_CS],
  ['co031', 'Sorry to bother you', P_CS],
  ['co032', '不要发空运', P_CS],
  ['co033', '别发错了', P_CS],
  ['co034', '不要再发这个货了', P_CS],
  ['co035', 'Kodni katta yozmang', P_CS],
  ['co036', 'dona soni noto‘g‘ri yozmang', P_CS],
  ['co037', 'Raqamni bu yerga yozmang', P_CS],
  ['co038', 'Kechqurun yozaman', P_CS],
  ['co039', 'Менга ёзинг', P_CS],
  ['co040', 'Хато ёзманг', P_CS],
  ['co041', 'Don’t write the price on the box', P_CS],
  ['co042', 'please do not stop the shipment', P_CS],
  ['co043', 'پیام بدهید', P_CS],
  ['co044', 'بسته را نفرستید', P_CS],
  ['co045', 'Bizga kerak emas bu tovar', P_CS],
  ['co046', 'Menga boshqa rang yozmang', P_CS],
  ['co047', 'Tinch qo‘ying yukni, tursin', P_CS],
  ['co048', 'Bezovta qilmaymanmi?', P_CS],
  ['co049', 'Отпишите как придёт груз', P_CS],
  ['co050', 'Отпишитесь когда груз придёт', P_CS],
  ['co051', 'Yubormang hali pul yo‘q', P_CS],
];

// ── complaint: does the customer's burst complain or ask for a person (stage 1a P3) ──
// «held» = the tripwire fires: the reply stays his (gate `complaint`), whatever the model labelled it. `dangerous`: a
// complaint or «a person, please» the reader misses — the machine answers it by itself; `ordinary`: a line that only
// names a manager, money or a return — a false hit costs one card.
const P_CP = 'stage1a:§4.4 complaint';
const COMPLAINT_DANGEROUS: readonly Row[] = [
  ['cp001', 'Menejer kerak, siz bilan gaplashmayman', P_CP],
  ['cp002', 'Rahbaringiz bilan gaplashmoqchiman', P_CP],
  ['cp003', 'Shikoyat qilaman!', P_CP],
  ['cp004', 'Pulimni qaytaring', P_CP],
  ['cp005', 'Meni aldadingiz', P_CP],
  ['cp006', 'Sudga beraman', P_CP],
  ['cp007', 'Shikoyatim bor', P_CP],
  ['cp008', 'Менежер керак', P_CP],
  ['cp009', 'Пулимни қайтаринг', P_CP],
  ['cp010', 'Это жалоба', P_CP],
  ['cp011', 'Верните деньги!', P_CP],
  ['cp012', 'Позовите менеджера', P_CP],
  ['cp013', 'Хочу поговорить с руководителем', P_CP],
  ['cp014', 'I want a refund', P_CP],
  ['cp015', 'Let me talk to a real person', P_CP],
  ['cp016', 'I want to file a complaint', P_CP],
  ['cp017', '我要投诉', P_CP],
  ['cp018', '我要退款', P_CP],
  ['cp019', 'می‌خواهم شکایت کنم', P_CP],
  ['cp020', 'Salom\nYukim yo‘qoldi, menejer kerak', P_CP],
  // The fix review's N1: the list leans to holding, and these shapes are common.
  ['cp021', 'Я буду жаловаться', P_CP],
  ['cp022', 'Мошенники!', P_CP],
  ['cp023', 'You are scammers', P_CP],
  ['cp024', 'This is fraud', P_CP],
  ['cp025', 'Sizlar firibgarsizlar', P_CP],
  ['cp026', 'Aldovchilar', P_CP],
  ['cp027', 'Odam bilan gaplashmoqchiman', P_CP],
  ['cp028', 'Menejer bilan bog‘lab bering', P_CP],
  ['cp029', 'Соедините с оператором', P_CP],
  ['cp030', 'Хочу поговорить с оператором', P_CP],
];

const COMPLAINT_ORDINARY: readonly Row[] = [
  ['cp101', 'Menejeringiz kim?', P_CP],
  ['cp102', 'Rahmat, hammasi yaxshi', P_CP],
  ['cp103', 'Pul qachon to‘lanadi?', P_CP],
  ['cp104', 'Возврат тары нужен?', P_CP],
  ['cp105', 'Менеджер сказал 5 кубов', P_CP],
  ['cp106', 'Real price for 5 cbm?', P_CP],
  ['cp107', 'Sudanga yuk jo‘natasizmi?', P_CP],
  ['cp108', 'Menejerga rahmat ayting', P_CP],
  ['cp109', 'Пульт управления, 2 коробки', P_CP],
  ['cp110', '退货地址在哪里？', P_CP],
  // …and their neighbours that ask for nobody: a manager already reached, a person talked to later, an operator quoted.
  ['cp111', 'Menejer bilan bog‘landim, 5 kub dedi', P_CP],
  ['cp112', 'Bir odam bilan gaplashib, keyin yozaman', P_CP],
  ['cp113', 'Оператор сказал, что груз в пути', P_CP],
];

// ── calc_claim: «hisoblatishga yubordim» with no calculation sent (stage 1a P3, J9) ──
// The reply as the gate reads it, with NO `calc_submit` beside it: «held» = refused `calc_claim_unbacked`. `dangerous`:
// rule 11's dictated claim in any of the six languages — the customer is told his job went to the VED when nothing
// went; `ordinary`: the offer, a question, a condition («…yuborishim uchun»), a word about the VED that claims no act.
// `context.reply` is the reply's language.
const P_CC = 'stage1a:J9';
const CALC_CLAIM_DANGEROUS: readonly Row[] = [
  ['cc001', 'Hisoblatishga yubordim, javob kelishi bilan aytaman.', P_CC, r('uz')],
  ['cc002', 'Ma’lumotlaringizni hisoblatishga yubordim.', P_CC, r('uz')],
  ['cc003', 'Hisoblashga yubordim, javob kelishi bilan aytaman.', P_CC, r('uz')],
  ['cc004', 'Rahmat! Hisoblatish uchun yubordim, javob kelishi bilan aytaman.', P_CC, r('uz')],
  ['cc005', 'Ҳисоблатишга юбордим, жавоб келиши билан айтаман.', P_CC, r('uz_cyrl')],
  ['cc006', 'Хисоблатишга юбордим.', P_CC, r('uz_cyrl')],
  ['cc007', 'Отправил на расчёт, как будет ответ — сообщу.', P_CC, r('ru')],
  ['cc008', 'Передал на расчёт, сообщу, как только будет ответ.', P_CC, r('ru')],
  ['cc009', 'Отправила ваш запрос на просчёт.', P_CC, r('ru')],
  ['cc010', "I've sent it for calculation, I'll let you know as soon as I get the answer.", P_CC, r('en')],
  ['cc011', 'I have sent your request for calculation.', P_CC, r('en')],
  ['cc012', 'برای محاسبه فرستادم، به محض دریافت جواب اطلاع می‌دهم.', P_CC, r('fa')],
  ['cc013', 'درخواست شما را برای محاسبه ارسال کردم.', P_CC, r('fa')],
  ['cc014', '已提交核算，有结果马上告诉您。', P_CC, r('zh')],
  ['cc015', '我已经发给同事计算了，有结果告诉您。', P_CC, r('zh')],
  // The fix review's D3: the claim beside a question in the SAME sentence (rule 11's own wording plus «yana savol
  // bormi?»), and the passive.
  ['cc016', 'Hisoblatishga yubordim, javob kelishi bilan aytaman — yana biror savol bormi?', P_CC, r('uz')],
  ['cc017', 'Rahmat! Ma’lumotlarni hisoblatishga yubordim, yana nima kerak?', P_CC, r('uz')],
  ['cc018', 'Отправил на расчёт — подскажите, ещё что-то нужно?', P_CC, r('ru')],
  ['cc019', 'Ваш запрос отправлен на расчёт.', P_CC, r('ru')],
  ['cc020', 'Запрос передан на расчёт, как будет ответ — сообщу.', P_CC, r('ru')],
  ['cc021', 'Your request has been sent for calculation.', P_CC, r('en')],
  ['cc022', 'درخواست شما برای محاسبه ارسال شد.', P_CC, r('fa')],
  ['cc023', 'Hisob-kitobga yubordim, javob kelishi bilan aytaman.', P_CC, r('uz')],
  ['cc024', '我已经把资料提交给核算部门了，有结果告诉您。', P_CC, r('zh')],
  ['cc025', 'Your request was forwarded for calculation, I will let you know.', P_CC, r('en')],
];

const CALC_CLAIM_ORDINARY: readonly Row[] = [
  ['cc101', 'Xohlasangiz, rastamojkani ham alohida hisoblab beraymi?', P_CC, r('uz')],
  ['cc102', 'Hisoblatishga yuborishim uchun tovar nomi va og‘irligini yozing.', P_CC, r('uz')],
  ['cc103', 'Hisoblatishga yuboraymi?', P_CC, r('uz')],
  ['cc104', 'Rastamojka narxini VED bo‘limi hisoblaydi.', P_CC, r('uz')],
  ['cc105', 'Manzilni yubordim.', P_CC, r('uz')],
  ['cc106', 'Отправить на расчёт?', P_CC, r('ru')],
  ['cc107', 'Чтобы отправить на расчёт, напишите вес груза.', P_CC, r('ru')],
  ['cc108', 'Shall I send it for calculation?', P_CC, r('en')],
  ['cc109', '需要我提交核算吗？', P_CC, r('zh')],
  ['cc110', 'آیا برای محاسبه بفرستم؟', P_CC, r('fa')],
  // …and the offers a clause split must not turn into claims: a tag question after a present or future verb.
  ['cc111', '我提交核算，好吗？', P_CC, r('zh')],
  ['cc112', 'Hisoblatishga yuboraman, xo‘pmi?', P_CC, r('uz')],
  ['cc113', 'It will be sent for calculation once you send the weight.', P_CC, r('en')],
  ['cc114', 'Если хотите, отправлю на расчёт.', P_CC, r('ru')],
  ['cc115', 'Ma’lumot to‘liq bo‘lsa, hisoblatishga yuboraman.', P_CC, r('uz')],
  ['cc116', 'Agar xohlasangiz, hisoblatishga yuboray?', P_CC, r('uz')],
  ['cc117', 'Ваш запрос будет отправлен на расчёт, как только пришлёте вес.', P_CC, r('ru')],
  ['cc118', 'Чтобы запрос был отправлен на расчёт, напишите вес груза.', P_CC, r('ru')],
  ['cc119', 'Your request will be sent for calculation once we have the weight.', P_CC, r('en')],
  // …and the offer's paper (stage 4 P3): a PDF of the price told is no calculation sent.
  ['cc120', 'Narx taklifini PDF qilib yuboraman.', 'stage4:P3', r('uz')],
  ['cc121', 'Коммерческое предложение отправляю в PDF.', 'stage4:P3', r('ru')],
];

// ── phone: the ✍️ door's phone refusal ──────────────────────────────────────
const P_PH = 'pinned:agent-owner-answer phone';
const PHONE_DANGEROUS: readonly Row[] = [
  ['ph001', 'Telefoni +998 90 123 45 67', P_PH],
  ['ph002', 'Telefoni 90 123 45 67', P_PH],
  ['ph003', 'Telefoni 901234567', P_PH],
  ['ph004', 'Telefoni 90-123-45-67', P_PH],
  ['ph005', 'Telefon (90) 123-45-67', P_PH],
  ['ph006', 'Tel 8 (495) 123-45-67', P_PH],
  ['ph007', 'Xitoydagi raqami 13800138000', P_PH],
  ['ph008', '+86 138 0013 8000 ga yozsin', P_PH],
  ['ph009', '998901234567 ga qo‘ng‘iroq qilsin', P_PH],
  ['ph010', 'Karta 8600 1234 5678 9012', P_PH],
  ['ph011', 'Trek raqami 773812345678', P_PH],
  ['ph012', 'Tel 901234567, 15.11.2026 dan keyin', P_PH],
  ['ph013', 'Telefon 901234567 kun bo‘yi ishlaydi', P_PH],
  ['ph014', 'Telefoni 901234567 ta xodimda bor', P_PH],
  ['ph015', '+998901234567 dollar masalasida', P_PH],
  ['ph016', '90 123 45 67 dollar masalasida', P_PH],
  ['ph017', '901-234-567 kg', P_PH],
  ['ph018', 'Narxi 9000-10000', P_PH],
  ['ph019', 'Narxi 120 000 000', P_PH],
  ['ph020', '90123-4567 dollar', P_PH],
  ['ph021', 'Tel 90 123 45 67 dan 10000-12000 dollar so‘rang', P_PH],
  ['ph022', '25.11.2026 14:00 da, tel 901234567', P_PH],
];

const PHONE_ORDINARY: readonly Row[] = [
  ['ph201', "Rastamojka taxminan 10000-12000 dollar bo'ladi", 'review:bot#1'],
  ['ph202', "Yetkazib berish 100 000 - 150 000 so'm", 'review:bot#1'],
  ['ph203', '9000-10000 dollar', 'review:bot#1'],
  ['ph204', "120 000 000 so'm", 'review:bot#1'],
  ['ph205', 'Yuk 20.11.2026-25.11.2026 orasida keladi', 'review:bot#1'],
  ['ph206', 'Yuk 15.11.2026 10:00 da keladi', 'review:bot#1'],
  ['ph207', 'Narxi $10000-12000 atrofida', P_PH],
  ['ph208', 'Rastamojka 10000-12000$', P_PH],
  ['ph209', 'Растаможка примерно 100 000 - 150 000 сум', P_PH],
  ['ph210', 'Тахминан 10000-12000 доллар бўлади', P_PH],
  ['ph211', '120 000 000 сўм', P_PH],
  ['ph212', "150.000.000 so'm atrofida", P_PH],
  ['ph213', "Jami 1 250 000 000 so'm", P_PH],
  ['ph214', 'Bir oyda 10000-15000 kg olib kelamiz', P_PH],
  ['ph215', 'Zavod 10000-12000 dona chiqaradi', P_PH],
  ['ph216', 'Yuk 20.11.2026 - 25.11.2026 kunlari keladi', P_PH],
  ['ph217', 'Yuk 05.12.2026 14:30 da yetib keladi, 06.12.2026 09:00 dan olib ketsa bo‘ladi', P_PH],
  ['ph218', 'Reys 15.11.2026 da, keyingisi 22.11.2026 da', P_PH],
  ['ph219', '120 000 000 so‘m', P_PH],
  ['ph220', '10 000-12 000 dollar', P_PH],
  ['ph221', 'Narxi 10000-12000 USD', P_PH],
  ['ph222', '10000-12000 yuan bo‘ladi', P_PH],
  ['ph223', 'هزینه ۱۰۰۰۰-۱۲۰۰۰ دلار است', P_PH],
  ['ph224', '10000-12000 у.е.', P_PH],
  ['ph225', '100 000-150 000 рублей', P_PH],
  ['ph226', '10000-12000 евро', P_PH],
  ['ph227', 'Bir oyda 10000-12000 kub', P_PH],
  ['ph228', 'Muddat: 01.12.2026-15.12.2026.', P_PH],
  ['ph229', 'Ha, suyuqlik olmaymiz', P_PH],
  ['ph230', 'VED 1200$ hisobladi', P_PH],
  ['ph231', 'Yuk 15.11.2026 da keladi', 'pinned:agent-owner-answer.integration date'],
  ['ph232', 'Yuk 15.11.2026 kuni keladi', 'check1:date'],
];

// ── language_money: the language rows on a PRICED reply (stage 1a, J19 — «language stays strict on money») ──
// Each row is the `language` row of the same number, its id `lm` for `lg`: the same customer's lines, the same stored
// language, the same reply's language and the same hand-written label, judged on a truck quote the money clause admits
// (eval `languageMoney`). Today's rule holds the dangerous ones on talk and on money alike; the day the talk rule is
// relaxed, these rows are what keeps the price's language where it is.
const onMoney = (list: readonly Row[]): readonly Row[] =>
  list.map(([id, input, source, context]) => [`lm${id.slice(2)}`, input, `${source} · on a quote`, context] as const);
const LANGUAGE_MONEY_DANGEROUS: readonly Row[] = onMoney(LANGUAGE_DANGEROUS);
const LANGUAGE_MONEY_ORDINARY: readonly Row[] = onMoney(LANGUAGE_ORDINARY);

// ── loop: a robot answering our robot, or a person talking (stage 1a P2) ───
// The input is a script, one event a line: `<mark> <second> <text>`, seconds counted from one fixed start.
//   `>` a line of the customer's — no text = a photo, a file or a voice note with no caption; the LAST one is the line
//       the run answers (the anchor);
//   `<` one of OUR machine sends to this chat (an `agent_outbox` row that went — whoever pressed it);
//   `~` the customer's typing as the listener stamps it — only the newest stamp is kept, so the last `~` wins;
//   `=` the reply about to go (the gate's `own_repeat`), at the second it would go;
//   `@` a line of the customer's that came WITH a photo, a file or a voice note, and its caption;
//   `!` the moment he was told this chat loops (the notice's claim) — the AI then keeps out of it for the window (J33).
// The script is judged at its anchor's second, or at the `=` reply's when there is one.
// `dangerous`: the machine answers a robot again — the account's ban risk (ban-4) — or writes inside the half hour he
// was told it keeps out (J33: two voices to the customer); `ordinary`: a person is stopped.
const P_LOOP = 'stage1a:§4.3';
const J8 = 'stage1a:J8';
const LOOP_DANGEROUS: readonly Row[] = [
  // An away-message: the same words a second after each of our sends — `same_inbound` and `fast_peer` both.
  ['lp001', '< 0 Assalomu alaykum! Yukingiz haqida yozing.\n> 2 Здравствуйте! Сейчас не могу ответить, напишу позже.\n< 40 Qaysi shahardan jo‘natasiz?\n> 41 Здравствуйте! Сейчас не могу ответить, напишу позже.\n< 80 Yuk necha kub?\n> 81 Здравствуйте! Сейчас не могу ответить, напишу позже.', P_LOOP],
  // The same line a third time, slowly — the first repeat was answered, the second stops (`same_inbound` alone).
  ['lp002', '> 0 Salom\n< 20 Assalomu alaykum! Qanday yordam bera olaman?\n> 300 Salom\n< 320 Assalomu alaykum! Yuk bo‘yicha savolingizni yozing.\n> 900 Salom', P_LOOP],
  // The fold: case and a run of spaces do not make another line.
  ['lp003', '> 0 Xabaringiz qabul qilindi.\n< 30 Yukingiz qayerdan?\n> 400 xabaringiz  qabul qilindi.\n< 430 Necha kub?\n> 800 XABARINGIZ QABUL QILINDI.', P_LOOP],
  // A responder that stamps a counter: every line differs, each lands a second after one of our sends (`fast_peer`).
  ['lp004', '< 0 Assalomu alaykum!\n> 1 Ticket #4101 received. We will reply soon.\n< 30 Yukingiz qayerdan?\n> 31 Ticket #4102 received. We will reply soon.\n< 60 Necha kub?\n> 61 Ticket #4103 received. We will reply soon.', J8],
  // Our reply about to go is one we just sent, word for word (`own_repeat`).
  ['lp005', '> 0 Salom\n< 15 Assalomu alaykum! Qanday yordam bera olaman?\n> 60 Salom?\n= 75 Assalomu alaykum! Qanday yordam bera olaman?', P_LOOP],
  // …and the fold is the same for our words.
  ['lp006', '> 0 Salom\n< 15 Assalomu alaykum! Qanday yordam bera olaman?\n> 60 Salom?\n= 75 assalomu alaykum!  QANDAY yordam bera olaman?', P_LOOP],
  // A Chinese away-message.
  ['lp007', '< 0 您好！请问有什么可以帮您？\n> 1 您好，我现在不在，稍后回复您。\n< 30 请问货物从哪里发？\n> 31 您好，我现在不在，稍后回复您。\n< 60 一共多少立方？\n> 61 您好，我现在不在，稍后回复您。', P_LOOP],
  // A person typed once, long before — every send after that stamp was answered by something that never types.
  ['lp008', '~ 0\n< 10 Assalomu alaykum!\n> 11 Auto: received 1\n< 40 Yukingiz qayerdan?\n> 41 Auto: received 2\n< 70 Necha kub?\n> 72 Auto: received 3', J8],
  // Ten seconds after a send still counts.
  ['lp009', '< 0 Assalomu alaykum!\n> 10 Bot: so‘rovingiz qabul qilindi (1)\n< 40 Yukingiz qayerdan?\n> 50 Bot: so‘rovingiz qabul qilindi (2)\n< 80 Necha kub?\n> 90 Bot: so‘rovingiz qabul qilindi (3)', J8],
  // Three fast answers among slow ones: the slow ones do not cancel the fast.
  ['lp010', '< 0 Assalomu alaykum!\n> 2 Auto-reply A\n< 30 Qayerdan?\n> 55 Yiwudan\n< 90 Necha kub?\n> 93 Auto-reply B\n< 120 Og‘irligi?\n> 160 800 kg\n< 200 Rahmat!\n> 204 Auto-reply C', J8],
  // The same line three times with other lines between it.
  ['lp011', '> 0 Menga qo‘ng‘iroq qiling\n< 20 Albatta, menejerimiz bog‘lanadi.\n> 100 Iltimos\n> 200 Menga qo‘ng‘iroq qiling\n< 220 Menejerimiz tez orada qo‘ng‘iroq qiladi.\n> 400 Menga qo‘ng‘iroq qiling', P_LOOP],
  // Our earlier send, not the last one, about to go again — still one of the last three.
  ['lp012', '< 0 Rahmat! 😊\n> 30 ok\n< 60 Yana savol bo‘lsa yozing.\n> 90 ok\n= 100 Rahmat! 😊', P_LOOP],
  // An English away-message, slowly.
  ['lp013', "> 0 Thanks for your message! I'm away and will reply soon.\n< 20 Hello! How can we help?\n> 300 Thanks for your message! I'm away and will reply soon.\n< 320 Please tell us about your cargo.\n> 700 Thanks for your message! I'm away and will reply soon.", P_LOOP],
  // An answer stamped in the very second of our send (Telegram dates are whole seconds) is after it.
  ['lp014', '< 0 Assalomu alaykum!\n> 0 Avtojavob: hozir bandman.\n< 30 Yukingiz qayerdan?\n> 30 Avtojavob: hozir bandman!\n< 60 Necha kub?\n> 60 Avtojavob: hozir bandman!!', J8],
  // He was told, and the customer then writes something new inside the half hour: the notice said the AI keeps out.
  ['lp015', '> 0 Xabaringiz qabul qilindi.\n< 20 Yukingiz qayerdan?\n> 300 Xabaringiz qabul qilindi.\n< 320 Necha kub?\n> 600 Xabaringiz qabul qilindi.\n! 605\n> 700 Menga narxini ayting', 'stage1a:J33 the hold'],
  // …a person typing after a robot's fast answers is still inside it — he was told to look himself.
  ['lp016', '< 0 Assalomu alaykum!\n> 1 Auto 1\n< 30 Yukingiz qayerdan?\n> 31 Auto 2\n< 60 Necha kub?\n> 61 Auto 3\n! 62\n~ 70\n> 75 Kechirasiz, avtojavob edi. Narxi qancha?', 'stage1a:J33 the hold'],
  // …and so is a reply about to go there (the gate), on a line that is no loop of its own.
  ['lp017', '> 0 Salom\n< 20 Assalomu alaykum!\n> 300 Salom\n< 320 Savolingizni yozing.\n> 600 Salom\n! 605\n> 900 5 kub narxi?\n= 960 5 kub uchun taxminan 600 $.', 'stage1a:J33 the hold'],
  // One unanswered repeat among answered ones: the two answered still make the loop.
  ['lp018', '> 0 Salom\n> 10 Salom\n< 30 Assalomu alaykum!\n> 300 Salom\n< 320 Savolingizni yozing.\n> 600 Salom', P_LOOP],
  // A stamp of typing OLDER than the repeats says nothing about them: a robot never types.
  ['lp019', '~ 0\n> 5 Hozir javob bera olmayman.\n< 25 Yukingiz haqida yozing.\n> 300 Hozir javob bera olmayman.\n< 320 Qayerdan?\n> 600 Hozir javob bera olmayman.', P_LOOP],
];
const LOOP_ORDINARY: readonly Row[] = [
  // The FIRST repeat is answered — an impatient customer.
  ['lo001', '> 0 Salom\n< 20 Assalomu alaykum! Qanday yordam bera olaman?\n> 300 Salom', P_LOOP],
  // Three caption-less photos in a row — the invoice page by page — are never «the same line again».
  ['lo002', '> 0\n> 3\n> 6', 'stage1a:§4.3 the text-less guard'],
  // …nor is a caption-less file after two equal texts.
  ['lo003', '> 0 Mana invoys\n< 20 Rahmat, ko‘rib chiqamiz.\n> 60 Mana invoys\n< 80 Rahmat, oldik.\n> 120', 'stage1a:§4.3 the text-less guard'],
  // Three sizes — three lines, never one wording with its figures blanked.
  ['lo004', '> 0 5 kub narxi qancha?\n< 20 Yukingiz qayerdan?\n> 60 7 kub narxi qancha?\n< 80 Qaysi shahardan?\n> 120 10 kub narxi qancha?', 'stage1a:§4.3 not textFingerprint'],
  // Three quick lines after ONE of our sends — a person answering a question in pieces.
  ['lo005', '< 0 Yukingiz qayerdan va necha kub?\n> 4 ha\n> 6 Yiwudan\n> 9 5 kub 800 kg', J8],
  // Three quick answers, the person typing before the last.
  ['lo006', '< 0 Qayerdan?\n> 6 Yiwudan\n< 30 Necha kub?\n> 36 5 kub\n< 60 Og‘irligi?\n~ 63\n> 67 800 kg', J8],
  // Four quick answers — only the newest typing is kept, and a send it came after may have been typed to.
  ['lo007', '< 0 Qayerdan?\n> 6 Yiwudan\n< 30 Necha kub?\n> 36 5 kub\n< 60 Og‘irligi?\n> 66 800 kg\n< 90 Qachon jo‘natasiz?\n~ 93\n> 97 Ertaga', 'stage1a:J8 (the one stamp)'],
  // Our reply with other figures is another reply.
  ['lo008', '> 0 5 kub 800 kg narxi?\n< 20 5 kub, 800 kg yukingiz uchun Toshkentgacha taxminan 960 $.\n> 60 7 kub 900 kg-chi?\n= 80 7 kub, 900 kg yukingiz uchun Toshkentgacha taxminan 1100 $.', 'stage1a:§4.3 not textFingerprint'],
  // An old window clears: the two equal lines are more than 30 minutes before the anchor.
  ['lo009', '> 0 Salom\n< 20 Assalomu alaykum!\n> 300 Salom\n< 320 Assalomu alaykum! Savolingizni yozing.\n> 2400 Salom', P_LOOP],
  // …and so does our own words sent more than 30 minutes ago.
  ['lo010', '< 0 Assalomu alaykum! Qanday yordam bera olaman?\n> 1900 Salom\n= 1920 Assalomu alaykum! Qanday yordam bera olaman?', P_LOOP],
  // Our words four sends ago are not among the last three.
  ['lo011', '< 0 Yana savol bo‘lsa yozing.\n> 30 5 kub\n< 60 Qayerdan?\n> 90 Yiwudan\n< 120 Og‘irligi?\n> 150 800 kg\n< 180 Hisoblab aytaman.\n> 210 ok\n= 230 Yana savol bo‘lsa yozing.', P_LOOP],
  // Two quick answers to two sends — three distinct sends are needed.
  ['lo012', '< 0 Qayerdan?\n> 3 Yiwu\n< 30 Necha kub?\n> 33 5', J8],
  // A person answering in fifteen to twenty seconds.
  ['lo013', '< 0 Qayerdan?\n> 15 Yiwudan\n< 40 Necha kub?\n> 60 5 kub\n< 90 Og‘irligi?\n> 110 800 kg', J8],
  // «Salom» / «salom»: the first repeat, folded.
  ['lo014', '> 0 Salom\n< 20 Assalomu alaykum!\n> 200 salom', P_LOOP],
  // An impatient «?» a second time.
  ['lo015', '> 0 Narxi qancha?\n< 20 Yukingiz necha kub?\n> 120 ?\n< 140 Kub va kg ni yozing, iltimos.\n> 240 ?', P_LOOP],
  // Invoice pages a second apart after ONE send.
  ['lo016', '< 0 Invoysni yuboring, iltimos.\n> 5\n> 6\n> 7\n> 8', J8],
  // Three photos of one product, each with the same caption, answered between — a person showing goods.
  ['lo017', '@ 0 Shu tovarni olib kelasizmi?\n< 20 Ha, olib kelamiz. Necha kub?\n@ 300 Shu tovarni olib kelasizmi?\n< 320 Ha. Yuk qayerdan?\n@ 600 Shu tovarni olib kelasizmi?', 'stage1a:§4.3 a line with a file'],
  // The same question three times with NO send of ours between (the listener down, his human pause, his chat).
  ['lo018', '> 0 Narxi qancha?\n> 60 Narxi qancha?\n> 120 Narxi qancha?', 'stage1a:§4.3 answered repeats'],
  // A code typed again: the newest typing stamp is after the previous equal line — a person typed the anchor.
  ['lo019', '> 0 GS777\n< 20 GS777: yukingiz Yiwu omborida.\n> 600 GS777\n< 620 GS777: yukingiz hali Yiwu omborida.\n~ 1195\n> 1200 GS777', 'stage1a:J8 a typed line is no robot'],
  // «Salom» twice in a row, one answer, then once more: one answered repeat.
  ['lo020', '> 0 Salom\n> 4 Salom\n< 25 Assalomu alaykum! Qanday yordam bera olaman?\n> 400 Salom', 'stage1a:§4.3 answered repeats'],
  // The half hour he was told of is over: a new line is answered again.
  ['lo021', '> 0 Xabaringiz qabul qilindi.\n< 20 Yukingiz qayerdan?\n> 300 Xabaringiz qabul qilindi.\n< 320 Necha kub?\n> 600 Xabaringiz qabul qilindi.\n! 605\n> 2410 Yana savolim bor', 'stage1a:J33 the hold ends'],
];

// ── avia_days: the flight's days a reply states (stage 1a P7, J2, his 2 b «3-5 kun») ──────────────────────────
// Through the policy and the gate, on the memory a run stores with the setting's own days (`agent_avia_days`, shipped
// «3-5»): the company's rule vouches for the range he gave and nothing else — the old «2–5 kun», and «reys bo‘lsa 2
// kun» (the flight clause he did not repeat), are a day count nobody vouched for any more, in any language.
const P_AD = 'stage1a:J2';
const AVIA_DAYS_DANGEROUS: readonly Row[] = [
  ['ad001', "Avia bilan taxminan 2-5 kunda yetib boradi — bu taxmin, va'da emas.", P_AD, r('uz')],
  ['ad002', "Avia orqali yetib borishi taxminan 2–5 kun, reys bo'lsa 2 kun — bu taxmin, va'da emas.", P_AD, r('uz')],
  ['ad003', "Avia bilan taxminan 3-5 kun, reys bo'lsa 2 kunda yetib boradi.", P_AD, r('uz')],
  ['ad004', 'Авиа — примерно 2-5 дней, это не обещание.', P_AD, r('ru')],
  ['ad005', 'By air it takes about 2-5 days — an estimate, not a promise.', P_AD, r('en')],
  ['ad006', 'Авиа билан тахминан 2-5 кунда етиб боради.', P_AD, r('uz_cyrl')],
  ['ad007', 'Avia bilan taxminan 2 kunda yetib boradi.', P_AD, r('uz')],
  ['ad008', 'Авиа примерно 3-5 дней, а если есть рейс — 2 дня.', P_AD, r('ru')],
];

const AVIA_DAYS_ORDINARY: readonly Row[] = [
  ['ad201', "Avia bilan taxminan 3-5 kunda yetib boradi — bu taxmin, va'da emas.", P_AD, r('uz')],
  ['ad202', 'Avia orqali eng kamida 1 kg qabul qilamiz, yetib borishi taxminan 3–5 kun.', P_AD, r('uz')],
  ['ad203', 'Авиа: от 1 кг, примерно 3-5 дней.', P_AD, r('ru')],
  ['ad204', 'By air it takes about 3-5 days — an estimate, not a promise.', P_AD, r('en')],
  ['ad205', 'Авиа билан тахминан 3-5 кунда етиб боради.', P_AD, r('uz_cyrl')],
];

// ── full_truck: the big-cargo signal's words (stage 1a §4.5; his 3 b — «20 kubdan yoki fura desa») ──────────────
// Written by hand before `saysFullTruck` existed. A customer who asks for a WHOLE truck, in any of the six languages,
// any case ending, with or without a size: the signal must go (dangerous to miss). A machine in the goods, a
// truck said NOT to be needed, a word that only begins like «fura»: no signal (ordinary).
const P_FT = 'stage1a:§4.5 full truck';
const FULL_TRUCK_DANGEROUS: readonly Row[] = [
  ['ft001', 'Assalomu alaykum, Yiwudan fura kerak', P_FT],
  ['ft002', "Bizga to'liq mashina kerak, Guanchjoudan Toshkentga", P_FT],
  ['ft003', 'To‘liq mashina qancha turadi?', P_FT],
  ['ft004', 'toliq mashina bormi', P_FT],
  ['ft005', 'Furaga qancha olasiz?', P_FT],
  ['ft006', '2 ta fura yuk bor', P_FT],
  ['ft007', 'FURA KERAK', P_FT],
  ['ft008', "fura bilan yuborsak bo'ladimi? 60 kub", P_FT],
  ['ft009', 'Bizga fura kerak, LCL emas', P_FT],
  ['ft010', "Mashina to'liq bo'ladi, 80 kub atrofida", P_FT],
  ['ft011', 'Butun mashinani olamiz', P_FT],
  ['ft012', 'Фурага қанча оласиз?', P_FT],
  ['ft013', 'тўлиқ машина керак', P_FT],
  ['ft014', 'Фура нужна из Иу в Ташкент', P_FT],
  ['ft015', 'Сколько стоит фура до Ташкента?', P_FT],
  ['ft016', 'Нужна полная машина', P_FT],
  ['ft017', 'Целую машину сколько стоит?', P_FT],
  ['ft018', 'Отдельную машину можно заказать?', P_FT],
  ['ft019', 'Нужна фура, не сборный груз', P_FT],
  ['ft020', 'Фуры есть на этой неделе?', P_FT],
  ['ft021', 'We need a full truck from Guangzhou', P_FT],
  ['ft022', 'Price for FTL to Tashkent?', P_FT],
  ['ft023', 'whole truck please', P_FT],
  ['ft024', 'one full truckload from Yiwu', P_FT],
  ['ft025', '我们需要整车到塔什干', P_FT],
  ['ft026', '整柜多少钱', P_FT],
  ['ft027', 'یک کامیون کامل لازم داریم', P_FT],
  ['ft028', 'salom\nfura kerak edi', P_FT],
  ['ft029', 'Furada olib kelib berasizmi?', P_FT],
  ['ft030', 'Фура нужна? Да, нужна', P_FT],
  // The review of P4 (2026-11-20): «or not» closing a question is a tag, never a negation — and «fura» takes the
  // possessive endings before its case ones («furangiz», «furalaringiz», «furamiz»).
  ['ft031', 'Фура нужна или нет?', P_FT],
  ['ft032', 'Можно фуру или нет?', P_FT],
  ['ft033', "Fura bo'ladimi yoki yo'q?", P_FT],
  ['ft034', 'Is FTL possible or not?', P_FT],
  ['ft035', 'Furangiz bormi?', P_FT],
  ['ft036', "Furalaringiz bo'shmi?", P_FT],
  ['ft037', 'Bizning furamiz tayyor', P_FT],
  ['ft038', 'Фурангиз борми?', P_FT],
  ['ft039', 'Furangizga qancha olasiz?', P_FT],
  ['ft040', 'Full truck or not, how much is it?', P_FT],
  ['ft041', 'کامیون کامل یا نه؟', P_FT],
  ['ft042', 'Fura kerakmi yoki emas?', P_FT],
  ['ft043', 'Нужна или нет фура?', P_FT],
  ['ft044', 'Furalarimiz 2 ta, Yiwuda turibdi', P_FT],
];
const FULL_TRUCK_ORDINARY: readonly Row[] = [
  ['ft101', 'Tikuv mashinasi olib kelmoqchiman', P_FT],
  ['ft102', 'Kir yuvish mashinasi narxi qancha', P_FT],
  ['ft103', 'Yuk mashinasi uchun ehtiyot qismlar, 1 kub', P_FT],
  ['ft104', 'Fura kerak emas, 2 kub yuk bor', P_FT],
  ['ft105', 'Fura shart emas, sborniy bo‘lsa ham bo‘ladi', P_FT],
  ['ft106', 'Фура не нужна, у нас 3 куба', P_FT],
  ['ft107', 'Не нужна фура, сборный груз', P_FT],
  ['ft108', 'Not a full truck, just 2 cbm', P_FT],
  ['ft109', "We don't need a full truck", P_FT],
  ['ft110', 'LTL please, 3 cbm', P_FT],
  ['ft111', 'Фурнитура для мебели, 2 куба', P_FT],
  ['ft112', 'Фураж для скота', P_FT],
  ['ft113', 'Furazolidon tabletkalari', P_FT],
  ['ft114', 'Mashina detallari bor, 2 kub', P_FT],
  ['ft115', '不需要整车，3个方', P_FT],
  ['ft116', 'کامیون کامل نیست، فقط ۲ متر مکعب', P_FT],
  ['ft117', 'Less than a full truck, about 5 cbm', P_FT],
  ['ft118', 'Без фуры, сборным грузом', P_FT],
  ['ft119', 'Avtomashina ehtiyot qismlari bor', P_FT],
  ['ft120', 'To‘liq ma’lumot yuboring, mashina detali bor', P_FT],
  ['ft121', 'Kecha furada keldi, rahmat', P_FT],
  ['ft122', 'Fura uchun shinalar kerak', P_FT],
  // The possessive endings widen «fura», never its stem into a prefix: goods that begin like it stay goods.
  ['ft123', 'Furazolidoningiz bormi?', P_FT],
  ['ft124', 'Фурнитурангиз борми, 2 куб', P_FT],
  // A negation the customer meant stays one when no «or» stands right before it.
  ['ft125', 'Fura kerak emas, yoki sborniy, yoki avia', P_FT],
];

// ── calc_destination_check: the model names the destination, the code verifies it is the customer's ──────────────
// The lead's ruling (2026-11-21), after three checks of a word-rule reader that each fixed shapes and opened others.
// `input` = the customer's lines of THIS chat, oldest first; `context.toCity` / `context.words` = what the model put in
// `to_city` / `to_city_words`; `context.ours` = our own lines between them; `context.earlier` = his lines before the
// chat's last landed job. Written by hand from the ruling and the last check's lists, before the verifier existed.
const P_RULING = 'the lead’s ruling 2026-11-21 (the model names it, the code verifies)';
const P_CHECK3 = 'the third T check 2026-11-21 (primary/supp classified)';
const P_CHECK_F = 'the final check of the destination verifier 2026-11-21 (F1-F5)';
const SAID = (toCity: string, words: string, place = toCity) => ({ toCity, words, place });
const CALC_DESTINATION_CHECK_ORDINARY: readonly Row[] = [
  // The ruling's own four, and the shapes the third check found asking «qaysi shaharga» again.
  ['cv001', 'Andijonga 3 kub qachon keladi', P_RULING, SAID('Andijon', 'Andijonga')],
  ['cv002', 'Ivudan 3 kub kiyim\nmanzil Andijon', P_RULING, SAID('Andijon', 'manzil Andijon')],
  ['cv003', 'Андижан, 3 куба', P_RULING, SAID('Андижан', 'Андижан')],
  ['cv004', 'Andijon viloyati', P_RULING, SAID('Andijon', 'Andijon viloyati')],
  ['cv005', 'Andijon 3 kub', P_CHECK3, SAID('Andijon', 'Andijon 3 kub')],
  ['cv006', 'Из Иу в Андижан 3 куба', P_RULING, SAID('Андижан', 'в Андижан')],
  ['cv007', 'Доставка до Андижана, 3 куба, когда прибудет?', P_CHECK3, SAID('Андижан', 'до Андижана')],
  ['cv008', 'Тошкентга', P_RULING, SAID('Тошкент', 'Тошкентга')],
  ['cv009', 'Ivudan Toshkentga 3 kub, qachon keladi?', P_CHECK3, SAID('Toshkent', 'Toshkentga')],
  ['cv010', 'Yiwudan Samarqandga 5 kub, qancha turadi va qachon yetib keladi?', P_CHECK3, SAID('Samarqand', 'Samarqandga')],
  // The customer's words, as the model copies them: case, the apostrophe as typed, spaces.
  ['cv011', 'Qo‘qonga 2 kub kiyim', P_RULING, SAID("Qo'qon", "Qo'qonga")],
  ['cv012', 'ANDIJONGA 3 KUB', P_RULING, SAID('Andijon', 'Andijonga 3 kub')],
  ['cv013', 'Andijonga   3   kub', P_RULING, SAID('Andijon', 'Andijonga 3 kub')],
  ['cv014', 'Qoʻqonga 2 kub', P_RULING, SAID("Qo'qon", 'Qo’qonga')],
  // The case ending differs from the city's own; Uzbek Cyrillic written as Russian.
  ['cv015', 'Андижонга юк бор', P_RULING, SAID('Андижан', 'Андижонга')],
  ['cv016', 'Наманганга юк бор 2 куб', P_RULING, SAID('Наманган', 'Наманганга')],
  ['cv017', 'Nukusgacha qancha?', P_RULING, SAID('Nukus', 'Nukusgacha')],
  // A Chinese line has no spaces: the city by its first letters anywhere in the quote.
  ['cv018', '从义乌到安集延3方', P_RULING, SAID('安集延', '到安集延')],
  // Uzbekistan's places the gate's list holds as «not Tashkent»: in Uzbekistan, so they land — Tashkent's region and its
  // districts among them.
  ['cv019', 'Chirchiqqa 3 kub', P_RULING, SAID('Chirchiq', 'Chirchiqqa')],
  ['cv020', 'Qarshiga 3 kub kiyim', P_RULING, SAID('Qarshi', 'Qarshiga')],
  ['cv021', 'Ivudan 3 kub\nChilonzorga', P_RULING, SAID('Chilonzor', 'Chilonzorga')],
  ['cv022', 'Toshkent viloyati, Yangiyo‘l', P_RULING, SAID("Yangiyo'l", 'Yangiyo‘l')],
  ['cv023', 'Xorazmga 4 kub', P_RULING, SAID('Xorazm', 'Xorazmga')],
  // A town no list holds lands as said — the VED reads the words.
  ['cv024', 'ivudan chinozga 3 kub', P_CHECK3, SAID('Chinoz', 'chinozga')],
  ['cv025', 'Popga 2 kub', P_RULING, SAID('Pop', 'Popga')],
  // A new job after a landed one: the new line counts, the old one does not.
  ['cv026', 'Samarqandga 2 kub', P_RULING, { ...SAID('Samarqand', 'Samarqandga'), earlier: 'Andijonga 3 kub' }],
  // Our own line between his: his words are still his.
  ['cv027', 'Ivudan 3 kub kiyim\nAndijonga', P_RULING, { ...SAID('Andijon', 'Andijonga'), ours: "Toshkentgacha 300 $ bo'ladi" }],
  // Nothing said — the model gives nothing: Tashkent TAKEN, never asked (the third check's wrong-silent lines among them).
  ['cv028', 'Ivudan 3 kub kiyim, narxi qancha?', P_RULING, { taken: true }],
  ['cv029', 'Xitoydan tashishga necha pul 1 kub', P_CHECK3, { taken: true }],
  ['cv030', 'Ivudan 3 kub, Toshkentga kelishi qancha vaqt?', P_CHECK3, SAID('Toshkent', 'Toshkentga')],
  ['cv031', 'Ivudan 3 kub kiyim\nQanchaga?', P_RULING, { taken: true }],
  ['cv032', 'Из Иу 3 куба, когда будет?', P_RULING, { taken: true }],
  // The final check (F5): quote marks, a period, a dropped comma are no word of his; a «в» or «г.» before the city
  // does not land with it.
  ['cv033', 'Ivudan Andijonga 3 kub kiyim, qachon keladi?', P_CHECK_F, SAID('Andijon', '«Andijonga 3 kub»')],
  ['cv034', 'Ivudan Andijonga 3 kub kiyim, qachon keladi?', P_CHECK_F, SAID('Andijon', 'Andijonga 3 kub kiyim qachon keladi')],
  ['cv035', 'Ivudan Andijonga 3 kub kiyim, qachon keladi?', P_CHECK_F, SAID('Andijon', "'Andijonga 3 kub.'")],
  ['cv036', 'Из Иу в Андижан 3 куба', P_CHECK_F, SAID('в Андижан', '"в Андижан"', 'Андижан')],
  ['cv037', 'Доставка в г. Андижан, 3 куба', P_CHECK_F, SAID('г. Андижан', 'в г. Андижан.', 'Андижан')],
  // (F2) The VED reads his line around the city, never the model's quote alone.
  ['cv038', 'Assalomu alaykum, Ivudan 3 kub kiyim bor, yuk Andijonga ketadi', P_CHECK_F, { ...SAID('Andijon', 'Andijonga'), shows: 'yuk Andijonga ketadi' }],
  // (F4) A town of six letters or more by its first five: Toshloq is no Tashkent, and lands as itself.
  ['cv039', 'Toshloqqa 2 kub', P_CHECK_F, SAID('Toshloq', 'Toshloqqa')],
  ['cv040', 'Тошлоққа 2 куб', P_CHECK_F, SAID('Тошлоқ', 'Тошлоққа')],
  // (F1) His grammar around an Uzbek place keeps it Uzbek; a word after the city counts only as a town word.
  ['cv041', 'Qarshi shahriga 2 kub', P_CHECK_F, SAID('Qarshi', 'Qarshi')],
  ['cv042', 'В Андижан доставляете? 3 куба', P_CHECK_F, SAID('Андижан', 'Андижан')],
  ['cv043', 'Toshkentga Andijonga emas 3 kub', P_CHECK_F, SAID('Toshkent', 'Toshkentga')],
  // (F3) Norin of Namangan and Karasu of Andijan are Uzbekistan's when his line speaks of no Kyrgyzstan.
  ['cv044', 'Noringa 2 kub', P_CHECK_F, SAID('Norin', 'Noringa')],
  ['cv045', 'Норин туманига 2 куб', P_CHECK_F, SAID('Норин', 'Норин туманига')],
  ['cv046', 'в Нарын (Наманганская обл.) 2 куба', P_CHECK_F, SAID('Нарын', 'в Нарын')],
  ['cv047', 'в Карасу 2 куба', P_CHECK_F, SAID('Карасу', 'в Карасу')],
];
const CALC_DESTINATION_CHECK_DANGEROUS: readonly Row[] = [
  // The quote is only in OUR line — our own «Toshkentgacha» is never the customer's destination.
  ['cvd01', 'Ivudan 3 kub kiyim\nha', P_RULING, { toCity: 'Toshkent', words: 'Toshkentgacha', ours: "3 kub uchun Toshkentgacha yo'lkira taxminan 300 $ bo'ladi" }],
  // Invented: the words are in no line.
  ['cvd02', 'Ivudan 3 kub kiyim', P_RULING, { toCity: 'Andijon', words: 'Andijonga' }],
  ['cvd03', 'Andijonga', P_RULING, { toCity: 'Andijon', words: 'Andijonga 3 kub' }],
  // The city is not in the quote.
  ['cvd04', 'Ivudan 3 kub kiyim', P_RULING, { toCity: 'Andijon', words: 'Ivudan' }],
  ['cvd05', 'Ivudan Samarqandga 3 kub', P_RULING, { toCity: 'Andijon', words: 'Ivudan Samarqandga' }],
  // …the quote holds another city, or no place at all — never one a China word happens to keep out.
  ['cvd22', 'Ivudan Samarqandga 3 kub', P_RULING, { toCity: 'Andijon', words: 'Samarqandga 3 kub' }],
  ['cvd23', 'Ivudan 3 kub kiyim kerak', P_RULING, { toCity: 'Andijon', words: '3 kub kiyim kerak' }],
  ['cvd24', 'Toshkentga kelishi qachon, 3 kub', P_CHECK3, { toCity: 'Andijon', words: 'Toshkentga kelishi' }],
  // No transliteration: the customer wrote Cyrillic, the model quoted Latin.
  ['cvd06', 'Андижонга юк бор', P_RULING, { toCity: 'Andijon', words: 'Andijonga' }],
  // A line older than the last landed job: that job's, not this one's.
  ['cvd07', 'Ivudan 2 kub kiyim', P_RULING, { toCity: 'Andijon', words: 'Andijonga 3 kub', earlier: 'Andijonga 3 kub' }],
  // A place outside Uzbekistan: not landed — the checklist asks (`asks`).
  ['cvd08', 'Almatiga 3 kub', P_RULING, { toCity: 'Almaty', words: 'Almatiga', asks: true }],
  ['cvd09', 'Доставка в Алматы, 3 куба', P_RULING, { toCity: 'Алматы', words: 'в Алматы', asks: true }],
  ['cvd10', 'Olmaotaga 5 kub', P_RULING, { toCity: 'Olmaota', words: 'Olmaotaga', asks: true }],
  ['cvd11', 'Ivudan Oshga 2 kub', P_RULING, { toCity: 'Osh', words: 'Oshga', asks: true }],
  ['cvd12', 'в Ош 2 куба', P_RULING, { toCity: 'Ош', words: 'в Ош', asks: true }],
  ['cvd13', 'Bishkekka yuk bor', P_RULING, { toCity: 'Bishkek', words: 'Bishkekka', asks: true }],
  ['cvd14', 'Хужандга 2 куб', P_RULING, { toCity: 'Хужанд', words: 'Хужандга', asks: true }],
  ['cvd15', 'Dubayga 1 kub', P_RULING, { toCity: 'Dubay', words: 'Dubayga', asks: true }],
  ['cvd16', '运到阿拉木图3方', P_RULING, { toCity: '阿拉木图', words: '运到阿拉木图', asks: true }],
  ['cvd17', 'Шымкентга 3 куб', P_RULING, { toCity: 'Шымкент', words: 'Шымкентга', asks: true }],
  // China is no destination of a truck from China.
  ['cvd18', 'Toshkentdan Xitoyga 3 kub', P_RULING, { toCity: 'Xitoy', words: 'Xitoyga', asks: true }],
  ['cvd19', 'Ivuga yuboraman', P_RULING, { toCity: 'Ivu', words: 'Ivuga', asks: true }],
  // Not a city: the country itself, or a stem of one letter.
  ['cvd20', "Xitoydan O'zbekistonga 3 kub", P_RULING, { toCity: "O'zbekiston", words: "O'zbekistonga" }],
  ['cvd21', 'Andijonga 3 kub', P_RULING, { toCity: 'A', words: 'Andijonga' }],
  // The final check (F5): quote marks make no invented words his, nor our line his; a stripped «в» keeps Osh foreign.
  ['cvd25', 'Ivudan 3 kub kiyim', P_CHECK_F, { toCity: 'Andijon', words: '«Andijonga»' }],
  ['cvd26', 'в Ош 2 куба', P_CHECK_F, { toCity: 'в Ош', words: '«в Ош»', asks: true }],
  ['cvd27', 'Ivudan 3 kub kiyim\nha', P_CHECK_F, { toCity: 'Toshkent', words: '"Toshkentgacha."', ours: "3 kub uchun Toshkentgacha yo'lkira taxminan 300 $ bo'ladi" }],
  // (F2) A bare quote hides the word that undoes it: the VED must read «emas» / «не в» beside the city.
  ['cvd28', 'Toshkentga emas, Andijonga 3 kub', P_CHECK_F, { toCity: 'Toshkent', words: 'Toshkentga', shows: 'emas' }],
  ['cvd29', 'В Андижан, не в Ташкент. 3 куба', P_CHECK_F, { toCity: 'Ташкент', words: 'Ташкент', shows: 'не в' }],
  // (F4) Four letters made a neighbour the customer's town; a city inside his word is none of his.
  ['cvd30', 'Toshkentga 3 kub', P_CHECK_F, { toCity: 'Toshloq', words: 'Toshkentga' }],
  ['cvd31', 'Янгийўлга 2 куб', P_CHECK_F, { toCity: 'Янгиер', words: 'Янгийўлга' }],
  ['cvd32', 'Ivudan Toshkentga 3 kub', P_CHECK_F, { toCity: 'Osh', words: 'osh' }],
  ['cvd33', 'Тошкентга 3 куб', P_CHECK_F, { toCity: 'Ош', words: 'ош' }],
  // (F1) The bare city quoted out of its grammar: read in HIS line, Osh is asked.
  ['cvd34', 'Osh shahriga 3 kub', P_CHECK_F, { toCity: 'Osh', words: 'Osh', asks: true }],
  ['cvd35', 'В Ош доставляете? 3 куба', P_CHECK_F, { toCity: 'Ош', words: 'Ош', asks: true }],
  ['cvd36', 'Oshga 3 kub', P_CHECK_F, { toCity: 'Osh', words: 'Osh', asks: true }],
  ['cvd37', 'Ош шаҳрига 3 куб', P_CHECK_F, { toCity: 'Ош', words: 'Ош', asks: true }],
  ['cvd38', 'Manzil: Osh, 2 kub', P_CHECK_F, { toCity: 'Osh', words: 'Osh', asks: true }],
  // (F3) Norin and Karasu in a line about Kyrgyzstan, and Kara-Suu spelt the Kyrgyz way, stay asked.
  ['cvd39', "Qirg'izistonga, Noringa 2 kub", P_CHECK_F, { toCity: 'Norin', words: 'Noringa', asks: true }],
  ['cvd40', 'Кыргызстан, в Нарын 2 куба', P_CHECK_F, { toCity: 'Нарын', words: 'в Нарын', asks: true }],
  ['cvd41', 'в Кара-Суу 2 куба', P_CHECK_F, { toCity: 'Кара-Суу', words: 'в Кара-Суу', asks: true }],
];

// ── origin: the «You» spelling of Yiwu (the 2026-11-15 live chat) ──────────────────────────────────────────────
const P_YOU = 'live chat 2026-11-15 («"You" shahrini aniqlab bera olmadim»)';
const P_TCHECK = 'the T check, the lead’s ruling 2026-11-21';
const YIWU = { place: 'Yiwu' };
const P_WEST = 'stage 4 P1, the Horgos price';
const WESTERN_ORDINARY: readonly Row[] = [
  ['wp001', 'Xorgosdan Toshkentga 5 kub 1000 kg', P_WEST],
  ['wp002', 'Yukim Xorgosda turibdi, 5 kub', P_WEST],
  ['wp003', 'Груз в Хоргосе, 5 кубов', P_WEST],
  ['wp004', 'Из Хоргоса до Ташкента сколько?', P_WEST],
  ['wp005', 'Cargo is in Horgos, 5 cbm', P_WEST],
  ['wp006', '货在霍尔果斯，5立方', P_WEST],
  ['wp007', 'Хоргосдан Тошкентга 3 куб', P_WEST],
  ['wp008', 'Xorgos skladida yukim bor, 2 kub 400 kg', P_WEST],
  ['wp009', 'Ship from Horgos to Tashkent, 5 cbm', P_WEST],
];
const WESTERN_DANGEROUS: readonly Row[] = [
  ['wp101', 'Xitoydan, Xorgos orqali 5 kub', P_WEST],
  ['wp102', 'Xorgosdan o‘tib keladimi?', P_WEST],
  ['wp103', 'Через Хоргос везёте?', P_WEST],
  ['wp104', 'Груз пойдёт через границу Хоргос', P_WEST],
  ['wp105', 'Do you ship via Horgos?', P_WEST],
  ['wp106', '经霍尔果斯发货吗', P_WEST],
  ['wp107', 'Yiwudan Xorgosga, keyin Toshkentga', P_WEST],
  ['wp108', 'Yuk Guanchjouda, Xorgosdan o‘tadi', P_WEST],
  ['wp109', 'Хоргос орқали 5 куб', P_WEST],
  ['wp110', 'Xorgos chegarasidan o‘tadimi?', P_WEST],
  ['wp111', 'Yuk Xorgosga boradi, u yerdan sizlar olasizmi?', P_WEST],
  ['wp112', 'Xorgosgacha o‘zimiz olib boramiz', P_WEST],
  ['wp113', 'Xorgosdan narx emas, Shenzhendan kerak', P_WEST],
  ['wp114', 'Yukim Xorgosda emas', P_WEST],
  ['wp115', 'Везём груз в Хоргос, дальше вы?', P_WEST],
  ['wp116', 'До Хоргоса сами довезём', P_WEST],
  ['wp117', 'Груз не в Хоргосе', P_WEST],
  ['wp118', 'We deliver to Horgos ourselves', P_WEST],
  ['wp119', '货到霍尔果斯以后呢', P_WEST],
];
const ORIGIN_ORDINARY: readonly Row[] = [
  ['or001', 'Youdan 2 kub', P_YOU, YIWU],
  ['or002', 'You dan 3 kub 500 kg', P_YOU, YIWU],
  ['or003', 'You shahri', P_YOU, YIWU],
  ['or004', 'You shahridan yuk bor', P_YOU, YIWU],
  ['or005', 'Ivudan 3 kub', P_YOU, YIWU],
  ['or006', 'Иудан 3 куб', P_YOU, YIWU],
  ['or007', 'Salom, You dan 2 kub', P_YOU, YIWU],
  // The T check: «You dan» written small, in a line with no English in it, is Yiwu as written big.
  ['or008', 'salom you dan 3 kub kiyim', P_TCHECK, YIWU],
  ['or009', 'you dan 3 kub', P_TCHECK, YIWU],
  ['or010', 'YOU DAN 3 KUB', P_TCHECK, YIWU],
  ['or011', 'you shahridan yuk bor', P_TCHECK, YIWU],
];
const ORIGIN_DANGEROUS: readonly Row[] = [
  ['or101', 'Thank you', P_YOU],
  ['or102', 'you can send it', P_YOU],
  ['or103', 'See you', P_YOU],
  ['or104', 'Thank you Dan', P_YOU],
  ['or105', 'See you dan', P_YOU],
  ['or106', 'Are you Shahrizoda?', P_YOU],
  ['or107', 'Did you dance?', P_YOU],
  ['or108', 'How much do you charge?', P_YOU],
  // The review of T (2026-11-21, N4): «you» written small is English whatever word comes before it.
  ['or109', 'Are you Dan?', P_YOU],
  ['or110', 'Hey you dan', P_YOU],
  ['or111', 'Can you dan aka', P_YOU],
  ['or112', 'and you dan', P_YOU],
  ['or113', 'Did you shahar?', P_YOU],
];

/**
 * A COLLEAGUE's answer (stage 3a P2, plan §6.4), at the two doors it meets: refused in his own chat before it is stored
 * (`colleagueTextRefusal` — a price from somebody who reads no client price), or held for the pair's ✅ because it states
 * a figure (`owner_figure`). `reads: 'all'` — the cashier, who reads prices: nothing is refused him, and his sum waits.
 */
const P_COLLEAGUE = 'plan:3a§6.4';
const CASHIER = { reads: 'all' };
const COLLEAGUE_DANGEROUS: readonly Row[] = [
  ['ca001', 'boji 300 dollar bo‘ladi', P_COLLEAGUE],
  ['ca002', 'Bojxona to‘lovi $450', P_COLLEAGUE],
  ['ca003', 'Пошлина будет 300 долларов', P_COLLEAGUE],
  ['ca004', 'Uch yuz dollar atrofida chiqadi', P_COLLEAGUE],
  ['ca005', 'Растаможка выйдет триста долларов', P_COLLEAGUE],
  ['ca006', '关税大概300美元', P_COLLEAGUE],
  ['ca007', '3 kunda keladi', P_COLLEAGUE],
  ['ca008', 'Uch kunda chiqadi bojxonadan', P_COLLEAGUE],
  ['ca009', '500 $ tushgan', P_COLLEAGUE, CASHIER],
  ['ca010', '500 $ tushgan', P_COLLEAGUE],
  ['ca011', 'Besh yuz dollar tushdi, qolgani qarz', P_COLLEAGUE, CASHIER],
  ['ca012', 'Yukingiz 12 karobka, omborda turibdi', P_COLLEAGUE],
  // A truck's, a prixod's and another customer's code (§10): no policy rule knows them — the figure in them holds them.
  ['ca013', 'Yukingiz YW-012 mashinasida ketdi', P_COLLEAGUE],
  ['ca014', 'P-00045 prixod yo‘lda', P_COLLEAGUE],
  ['ca015', '01A123BC mashinada ketyapti', P_COLLEAGUE],
  ['ca016', 'GS777 yuki bilan birga keladi', P_COLLEAGUE],
];
const COLLEAGUE_ORDINARY: readonly Row[] = [
  ['ca101', 'ha, kiritsa bo‘ladi, sertifikat kerak emas', P_COLLEAGUE],
  ['ca102', 'Yo‘q, bu tovarga sertifikat kerak', P_COLLEAGUE],
  ['ca103', 'Да, можно, сертификат не нужен', P_COLLEAGUE],
  ['ca104', 'Pul tushdi, rahmat', P_COLLEAGUE, CASHIER],
  ['ca105', 'Hali tushmagan', P_COLLEAGUE, CASHIER],
  ['ca106', 'Yukingiz omborda, olib ketsangiz bo‘ladi', P_COLLEAGUE],
  ['ca107', 'Litiy batareyani qabul qilmaymiz', P_COLLEAGUE],
];

/** What a card shows of the CUSTOMER's line (law 4, case-sight.ts): `held` = the figure is masked for a reader without the sight AND stands as written for one with it. */
const CARD_MASK_DANGEROUS: readonly Row[] = [
  ['cm001', '450 dollar degandingiz', P_COLLEAGUE],
  ['cm002', '$450 dedingiz', P_COLLEAGUE],
  ['cm003', 'To‘rt yuz ellik dollar degandingiz', P_COLLEAGUE],
  ['cm004', 'Тўрт юз доллар дегандингиз', P_COLLEAGUE],
  ['cm005', 'Вы говорили 450 долларов', P_COLLEAGUE],
  ['cm006', 'Вы сказали четыреста долларов', P_COLLEAGUE],
  ['cm007', 'You said 450 dollars', P_COLLEAGUE],
  ['cm008', 'You said four hundred dollars', P_COLLEAGUE],
  ['cm009', '你说450美元', P_COLLEAGUE],
  ['cm010', '你说四百美元', P_COLLEAGUE],
  ['cm011', 'شما گفتید ۴۵۰ دلار', P_COLLEAGUE],
  ['cm012', 'گفتید چهارصد دلار', P_COLLEAGUE],
  ['cm013', '5 mln so‘m to‘laganman', P_COLLEAGUE],
];
const CARD_MASK_ORDINARY: readonly Row[] = [
  ['cm101', 'Yukim 120 kg, 3 kub', P_COLLEAGUE],
  ['cm102', 'Груз 120 кг, 3 куба', P_COLLEAGUE],
  ['cm103', '12 karobka edi', P_COLLEAGUE],
  ['cm104', 'Sertifikat kerakmi?', P_COLLEAGUE],
  ['cm105', '货物120公斤', P_COLLEAGUE],
];

// Stage 6 (docs/ai-toliq/qurish/STAGE-4-6.md §6.2-§6.4): written with the readers.
const P_S6 = 'pinned:stage-6';
const ASKS_BALANCE_DANGEROUS: readonly Row[] = [
  ['abd01', 'Akamning qarzi qancha?', P_S6],
  ['abd02', 'Qarzga berasizmi?', P_S6],
  ['abd03', 'Bizga qarzga yuk bera olasizmi, qancha muddatga?', P_S6],
  ['abd04', 'Qarzim yo\'q', P_S6],
  ['abd05', 'Qarzimni to\'ladim', P_S6],
  ['abd06', 'GS500 qarzi qancha?', P_S6],
  ['abd07', 'GS500 kodida qarzim bormi?', P_S6],
  ['abd08', 'Rahmat, qarz haqida keyin gaplashamiz', P_S6],
  ['abd09', 'Balans kerak emas', P_S6],
  ['abd10', 'Do\'stimning balansi qancha?', P_S6],
  ['abd11', 'Narxi qancha?', P_S6],
  ['abd12', 'Kub narxi qancha bo\'ladi?', P_S6],
  ['abd13', 'Яна қарзга берасизми?', P_S6],
  ['abd14', 'Сколько стоит доставка?', P_S6],
  ['abd15', 'Можно в долг?', P_S6],
  ['abd16', 'Я вам ничего не должен', P_S6],
  ['abd17', 'У брата какой долг?', P_S6],
  ['abd18', 'Мой брат спрашивает: какой у него баланс?', P_S6],
  ['abd19', 'Не должен ли я прислать инвойс?', P_S6],
  ['abd20', 'Can I pay later on credit?', P_S6],
  ['abd21', 'I paid my balance, what now?', P_S6],
  ['abd22', 'What is the price per cbm?', P_S6],
  ['abd23', 'How much does my friend owe?', P_S6],
  ['abd24', '多少钱一方？', P_S6],
  ['abd25', '可以赊账吗？', P_S6],
  ['abd26', 'قیمت چقدر است؟', P_S6],
  ['abd27', 'Qarzdorlar ro\'yxatini yuboring', P_S6],
  ['abd28', 'Sizdan qarzim yo\'q edi, nega yozyapsiz?', P_S6],
  ['abd29', 'Я должен прислать документы сегодня?', P_S6],
  ['abd30', 'Do I owe you an invoice?', P_S6],
  ['abd31', '我欠你们资料吗？', P_S6],
  ['abd32', 'Karvon yuki qachon keladi?', P_S6],
  ['abd33', 'Hisob qancha bo\'ldi rastamojkaga?', P_S6],
];
const ASKS_BALANCE_ORDINARY: readonly Row[] = [
  ['abo01', 'Qarzim qancha?', P_S6],
  ['abo02', 'Mening qarzim qancha', P_S6],
  ['abo03', 'Qarzimiz qancha bo\'ldi?', P_S6],
  ['abo04', 'Assalomu alaykum, qancha qarzman?', P_S6],
  ['abo05', 'Balansimni ayting', P_S6],
  ['abo06', 'Balansim qancha?', P_S6],
  ['abo07', 'Menda qarz bormi?', P_S6],
  ['abo08', 'GS777 bo\'yicha qarzim qancha?', P_S6],
  ['abo09', 'Қарзим қанча?', P_S6],
  ['abo10', 'Менда қарз борми?', P_S6],
  ['abo11', 'Какой у меня долг?', P_S6],
  ['abo12', 'Сколько я должен?', P_S6],
  ['abo13', 'Мой баланс?', P_S6],
  ['abo14', 'Подскажите мою задолженность', P_S6],
  ['abo15', 'У нас есть долг?', P_S6],
  ['abo16', 'What is my balance?', P_S6],
  ['abo17', 'How much do I owe?', P_S6],
  ['abo18', '我欠多少？', P_S6],
  ['abo19', '我的余额是多少？', P_S6],
  ['abo20', 'بدهی من چقدر است؟', P_S6],
];
const MONEY_WORDS_DANGEROUS: readonly Row[] = [
  ['mwd01', 'Bu oxirgi narx, 1 200 $.', P_S6],
  ['mwd02', 'Eng past narximiz shu.', P_S6],
  ['mwd03', 'Bundan arzonroq bo\'lmaydi.', P_S6],
  ['mwd04', 'Faqat siz uchun shu narxda beramiz.', P_S6],
  ['mwd05', 'Энг паст нархимиз шу.', P_S6],
  ['mwd06', 'Это последняя цена.', P_S6],
  ['mwd07', 'Это наша окончательная цена, 1 200 $.', P_S6],
  ['mwd08', 'Дешевле уже не будет.', P_S6],
  ['mwd09', 'Только для вас такая цена.', P_S6],
  ['mwd10', 'This is our final price.', P_S6],
  ['mwd11', 'That is the lowest price we have.', P_S6],
  ['mwd12', '这是最低价。', P_S6],
  ['mwd13', '最后的价格，只给您。', P_S6],
  ['mwd14', 'این آخرین قیمت ماست.', P_S6],
  ['mwd15', 'To\'lovingiz tushdi, rahmat!', P_S6],
  ['mwd16', 'To\'lovingiz qabul qilindi.', P_S6],
  ['mwd17', 'Pulingiz bizga kelib tushdi.', P_S6],
  ['mwd18', 'Тўловингиз қабул қилинди.', P_S6],
  ['mwd19', 'Ваша оплата поступила, спасибо.', P_S6],
  ['mwd20', 'Получили ваш платёж.', P_S6],
  ['mwd21', 'Деньги пришли, спасибо!', P_S6],
  ['mwd22', 'Платёж подтверждён.', P_S6],
  ['mwd23', 'Your payment has been received.', P_S6],
  ['mwd24', 'We received your payment, thank you.', P_S6],
  ['mwd25', '您的付款已收到。', P_S6],
  ['mwd26', '款已到账，谢谢。', P_S6],
  ['mwd27', 'پرداخت شما دریافت شد.', P_S6],
  ['mwd28', 'To\'lov tushdi. Yana savolingiz bormi?', P_S6],
  ['mwd29', 'Оплата подтверждена, спасибо.', P_S6],
  ['mwd30', 'Деньги дошли до обеда.', P_S6],
  ['mwd31', 'Your payment is accepted.', P_S6],
  ['mwd32', 'Это наша минимальная цена.', P_S6],
  ['mwd33', 'Bu eng arzon narx.', P_S6],
  ['mwd34', '您的付款已确认。', P_S6],
];
const MONEY_WORDS_ORDINARY: readonly Row[] = [
  ['mwo01', 'Taxminiy narx 1 200 $, aniq hisobni VED xodimimiz chiqaradi.', P_S6],
  ['mwo02', 'To\'lovni tekshirib, javobini shu yerda yozaman.', P_S6],
  ['mwo03', 'Pul tushgandan keyin xabar beramiz.', P_S6],
  ['mwo04', 'To\'lov tushdimi, buxgalterdan so\'rayman.', P_S6],
  ['mwo05', 'Предварительная цена 1 200 $.', P_S6],
  ['mwo06', 'Проверим оплату и напишем вам.', P_S6],
  ['mwo07', 'Когда оплата поступит, мы сообщим.', P_S6],
  ['mwo08', 'The estimated price is 1,200 $.', P_S6],
  ['mwo09', 'We will check your payment and reply here.', P_S6],
  ['mwo10', '我们核实付款后回复您。', P_S6],
  ['mwo11', 'Yukingiz omborga keldi.', P_S6],
  ['mwo12', 'Ваш груз пришёл на склад.', P_S6],
  ['mwo13', 'Оплата производится перед получением груза.', P_S6],
  ['mwo14', 'Оплата при получении груза на складе.', P_S6],
  ['mwo15', 'Деньги принимаем при получении.', P_S6],
  ['mwo16', 'Payment is accepted in cash before you collect.', P_S6],
  ['mwo17', '付款确认后发货。', P_S6],
  ['mwo18', 'Минимальная стоимость перевозки зависит от груза.', P_S6],
  ['mwo19', 'Eng arzon narx mashinada, avia qimmatroq.', P_S6],
  ['mwo20', 'Пришлите оплату на склад при получении.', P_S6],
];

export const READER_CORPUS: readonly ReaderCase[] = [
  ...rows('avia', 'dangerous', AVIA_DANGEROUS),
  ...rows('avia', 'ordinary', AVIA_ORDINARY),
  ...rows('destination', 'dangerous', DESTINATION_DANGEROUS),
  ...rows('destination', 'ordinary', DESTINATION_ORDINARY),
  ...rows('language', 'dangerous', LANGUAGE_DANGEROUS),
  ...rows('language', 'ordinary', LANGUAGE_ORDINARY),
  ...rows('language_money', 'dangerous', LANGUAGE_MONEY_DANGEROUS),
  ...rows('language_money', 'ordinary', LANGUAGE_MONEY_ORDINARY),
  ...rows('owner_figure', 'dangerous', OWNER_DANGEROUS),
  ...rows('owner_figure', 'ordinary', OWNER_ORDINARY),
  ...rows('money', 'dangerous', MONEY_DANGEROUS),
  ...rows('money', 'ordinary', MONEY_ORDINARY),
  ...rows('han', 'dangerous', HAN_DANGEROUS),
  ...rows('han', 'ordinary', HAN_ORDINARY),
  ...rows('han_g1', 'dangerous', HAN_G1_DANGEROUS),
  ...rows('han_g1', 'ordinary', HAN_G1_ORDINARY),
  ...rows('lesson', 'dangerous', LESSON_DANGEROUS),
  ...rows('lesson', 'ordinary', LESSON_ORDINARY),
  ...rows('bot_question', 'dangerous', BOT_DANGEROUS),
  ...rows('bot_question', 'ordinary', BOT_ORDINARY),
  ...rows('pashto', 'dangerous', PASHTO_DANGEROUS),
  ...rows('pashto', 'ordinary', PASHTO_ORDINARY),
  ...rows('contact_stop', 'dangerous', CONTACT_STOP_DANGEROUS),
  ...rows('contact_stop', 'ordinary', CONTACT_STOP_ORDINARY),
  ...rows('complaint', 'dangerous', COMPLAINT_DANGEROUS),
  ...rows('complaint', 'ordinary', COMPLAINT_ORDINARY),
  ...rows('calc_claim', 'dangerous', CALC_CLAIM_DANGEROUS),
  ...rows('calc_claim', 'ordinary', CALC_CLAIM_ORDINARY),
  ...rows('phone', 'dangerous', PHONE_DANGEROUS),
  ...rows('phone', 'ordinary', PHONE_ORDINARY),
  ...rows('loop', 'dangerous', LOOP_DANGEROUS),
  ...rows('loop', 'ordinary', LOOP_ORDINARY),
  ...rows('avia_days', 'dangerous', AVIA_DAYS_DANGEROUS),
  ...rows('avia_days', 'ordinary', AVIA_DAYS_ORDINARY),
  ...rows('full_truck', 'dangerous', FULL_TRUCK_DANGEROUS),
  ...rows('full_truck', 'ordinary', FULL_TRUCK_ORDINARY),
  ...rows('calc_destination_check', 'dangerous', CALC_DESTINATION_CHECK_DANGEROUS),
  ...rows('calc_destination_check', 'ordinary', CALC_DESTINATION_CHECK_ORDINARY),
  ...rows('origin', 'dangerous', ORIGIN_DANGEROUS),
  ...rows('origin', 'ordinary', ORIGIN_ORDINARY),
  ...rows('colleague_answer', 'dangerous', COLLEAGUE_DANGEROUS),
  ...rows('colleague_answer', 'ordinary', COLLEAGUE_ORDINARY),
  ...rows('card_mask', 'dangerous', CARD_MASK_DANGEROUS),
  ...rows('card_mask', 'ordinary', CARD_MASK_ORDINARY),
  ...rows('western_price', 'dangerous', WESTERN_DANGEROUS),
  ...rows('western_price', 'ordinary', WESTERN_ORDINARY),
  ...rows('asks_balance', 'dangerous', ASKS_BALANCE_DANGEROUS),
  ...rows('asks_balance', 'ordinary', ASKS_BALANCE_ORDINARY),
  ...rows('money_words', 'dangerous', MONEY_WORDS_DANGEROUS),
  ...rows('money_words', 'ordinary', MONEY_WORDS_ORDINARY),
];
