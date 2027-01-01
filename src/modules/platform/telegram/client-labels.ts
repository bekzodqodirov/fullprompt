import { DEFAULT_LOCALE, type Locale } from '../i18n/locales';

/**
 * What the CLIENT reads.
 *
 * Separate from the staff wording (`notifications/labels.ts`) because the two
 * audiences are different people with different languages: a Yiwu operator's
 * app may be Chinese while the client waiting for that cargo reads Uzbek.
 * Same shape and same reason, though — a bot handler and a pg-boss worker
 * have no request to resolve a locale from, so next-intl cannot serve them
 * (and worse, `i18n/request.ts` ignores an explicit locale override, so
 * asking it from a worker would silently return Russian).
 *
 * `satisfies` makes a missing translation a COMPILE error, which four JSON
 * bundles cannot do — the failure mode DECISIONS #163 was written about.
 *
 * Clients get three languages, not the staff four: nobody's customer here
 * reads the app in Chinese. `zh-CN` maps to Russian rather than being absent,
 * so a client whose Telegram is Chinese still gets a sentence.
 */
export const CLIENT_LOCALES = ['uz', 'ru', 'en'] as const;
export type ClientLocale = (typeof CLIENT_LOCALES)[number];

const DICT = {
  // --- the three cabinet buttons ---
  btnCargo: { uz: '📦 Yuklarim', ru: '📦 Мои грузы', en: '📦 My cargo' },
  btnBalance: { uz: '💰 Balans', ru: '💰 Баланс', en: '💰 Balance' },
  btnHistory: { uz: '🗄 Tarix', ru: '🗄 История', en: '🗄 History' },
  btnLanguage: { uz: '🌐 Til', ru: '🌐 Язык', en: '🌐 Language' },

  // --- «🔕» under the Friday greeting (stage 8 P3) ---
  btnGreetingsOff: { uz: '🔕 Tabrik kerak emas', ru: '🔕 Не присылать поздравления', en: '🔕 No greetings' },
  greetingsOff: {
    uz: 'Tushunarli. Tabrik xabarlari endi kelmaydi. Yukingiz haqidagi xabarlar kelaveradi.',
    ru: 'Понятно. Поздравления больше не придут. Сообщения о вашем грузе останутся.',
    en: 'Understood. No more greetings. Messages about your cargo will keep coming.',
  },
  greetingsOffLater: {
    uz: 'Hozir saqlab bo‘lmadi. Birozdan keyin yana bosing.',
    ru: 'Сейчас не удалось сохранить. Нажмите ещё раз чуть позже.',
    en: 'Could not save it now. Please press again a little later.',
  },

  /*
   * --- the journey, in the owner's own words (round 98) ---
   *
   * These REPLACED a set of raw box statuses («skladda», «jo'natishga
   * tayyorlandi») which is warehouse vocabulary answering a question no
   * customer asked. He wrote the ladder out himself — «htoyda qabul → htoy
   * sklatdan yolga chiqdi → htoy qirgiz chegara sklatda → sklatdan yuklandi
   * eksport bolti → transitda → ozbga kirdi → rastamojka → olib
   * ketishingizga tayyor → olib ketdingiz» — and this is that list.
   *
   * The keys come from `wms/client-cabinet/stages.ts`; a test outside the
   * bundles anchors them, since `platform` may not import `wms` (#163).
   *
   * Note `stgHub` names no city. The rung is derived from a warehouse of type
   * `hub`, so the wording has to be true of the second one he opens.
   */
  stgCn_warehouse: {
    uz: 'Xitoydagi omborimizda qabul qilindi',
    ru: 'Принят на наш склад в Китае',
    en: 'Received at our warehouse in China',
  },
  stgCn_loading: {
    uz: 'Xitoyda mashinaga yuklanmoqda',
    ru: 'Грузится в машину в Китае',
    en: 'Being loaded in China',
  },
  stgCn_transit: { uz: 'Xitoy ichida yo‘lda 🚛', ru: 'В пути по Китаю 🚛', en: 'In transit inside China 🚛' },
  stgHub: {
    uz: 'Chegara oldidagi omborimizda',
    ru: 'На нашем складе у границы',
    en: 'At our warehouse near the border',
  },
  stgHub_loading: {
    uz: 'Eksportga yuklanmoqda',
    ru: 'Грузится на экспорт',
    en: 'Being loaded for export',
  },
  stgExport_transit: { uz: 'Yo‘lda 🚛', ru: 'В пути 🚛', en: 'In transit 🚛' },
  stgIn_uz: {
    uz: 'O‘zbekistonga kirdi — rasmiylashtirilmoqda',
    ru: 'Прибыл в Узбекистан — оформление',
    en: 'Arrived in Uzbekistan — customs clearance',
  },
  stgCustoms_done: {
    uz: 'Rastamojka tugadi',
    ru: 'Растаможен',
    en: 'Customs cleared',
  },
  stgReady: {
    uz: 'Olib ketishga tayyor ✅',
    ru: 'Готов к выдаче ✅',
    en: 'Ready for pickup ✅',
  },
  stgIssued: { uz: 'Olib ketildi 🤝', ru: 'Выдан 🤝', en: 'Handed over 🤝' },

  journey: { uz: 'Yukingiz yo‘li', ru: 'Путь вашего груза', en: 'Your cargo’s journey' },

  /*
   * --- the dated history (round 99, owner: «qaysi etap qacon nima bolganini
   * koradgan qilish kerak») ---
   *
   * EVENT sentences, separate from the stg* stage sentences on purpose: a
   * stage answers «where is it now» and reads stative («yuklanmoqda»), a
   * history line answers «what happened then» and needs a finished verb. The
   * keys come from `wms/client-cabinet/journey.ts`; the same outside-the-fence
   * test that anchors the stages anchors these (#163).
   */
  jrnReceived: {
    uz: 'Omborimizga qabul qilindi',
    ru: 'Принят на наш склад',
    en: 'Received at our warehouse',
  },
  jrnToHub: {
    uz: 'Chegara ombori tomon yo‘lga chiqdi',
    ru: 'Выехал к складу у границы',
    en: 'Set off toward the border warehouse',
  },
  jrnAtHub: {
    uz: 'Chegara omboriga yetib keldi',
    ru: 'Прибыл на склад у границы',
    en: 'Reached the border warehouse',
  },
  jrnExport: {
    uz: 'Eksport — yo‘lga chiqdi',
    ru: 'Экспорт — выехал',
    en: 'Export — departed',
  },
  jrnInUz: {
    uz: 'O‘zbekistonga kirdi',
    ru: 'Прибыл в Узбекистан',
    en: 'Entered Uzbekistan',
  },
  jrnCustoms: { uz: 'Rastamojka tugadi', ru: 'Растаможен', en: 'Customs cleared' },
  jrnReady: {
    uz: 'Olib ketishga tayyor',
    ru: 'Готов к выдаче',
    en: 'Ready for pickup',
  },

  kg: { uz: 'kg', ru: 'кг', en: 'kg' },
  m3: { uz: 'm³', ru: 'м³', en: 'm³' },

  /*
   * --- round C: the words every surface shares ---
   *
   * The customer's five steps (`MILESTONES` in wms/client-cabinet/stages.ts),
   * drawn as a bar on the pushes, the bot's cargo list and the Mini App. The
   * ten rungs above stay the sentence; these are only the bar's labels.
   */
  msChina: { uz: 'Xitoyda', ru: 'В Китае', en: 'In China' },
  // «Tranzit», the owner's own word for this stretch of his ladder
  // («transitda»), and true of cargo standing at the border warehouse as well
  // as cargo on a lorry — «yo'lda» would put a truck on a pallet (judge CX-8).
  msTransit: { uz: 'Tranzitda', ru: 'В транзите', en: 'In transit' },
  msUz: { uz: 'O‘zbekistonda', ru: 'В Узбекистане', en: 'In Uzbekistan' },
  msReady: { uz: 'Olib ketishga tayyor', ru: 'Готов к выдаче', en: 'Ready for pickup' },
  msIssued: { uz: 'Topshirildi', ru: 'Выдан', en: 'Handed over' },
  // Under the five dots of the Mini App's stepper, where 360 px leaves ~60 px
  // a label: the long forms above do not fit (judge CX-13).
  msShortChina: { uz: 'Xitoy', ru: 'Китай', en: 'China' },
  msShortTransit: { uz: 'Tranzit', ru: 'Транзит', en: 'Transit' },
  msShortUz: { uz: 'O‘zbekiston', ru: 'Узбекистан', en: 'Uzbekistan' },
  msShortReady: { uz: 'Tayyor', ru: 'Готов', en: 'Ready' },
  msShortIssued: { uz: 'Berildi', ru: 'Выдан', en: 'Handed' },
  // A carton, counted. `pieces` («dona») was the word on the pushes and it
  // counts ITEMS; the number beside it is boxes, which the Mini App already
  // called «quti». Russian and English need the plural `boxWord` picks.
  boxOne: { uz: 'quti', ru: 'коробка', en: 'box' },
  boxFew: { uz: 'quti', ru: 'коробки', en: 'boxes' },
  boxMany: { uz: 'quti', ru: 'коробок', en: 'boxes' },
  // The status summary over a customer's whole cargo.
  sumReady: { uz: '✅ Tayyor', ru: '✅ Готово', en: '✅ Ready' },
  sumTransit: { uz: '🚚 Tranzitda', ru: '🚚 В транзите', en: '🚚 In transit' },
  sumChina: { uz: '🏭 Xitoyda', ru: '🏭 В Китае', en: '🏭 In China' },
  sumUz: { uz: '🇺🇿 O‘zbekistonda', ru: '🇺🇿 В Узбекистане', en: '🇺🇿 In Uzbekistan' },
  // The person to write to (`managersFor`) — the seller the offer PDF has
  // always named to the same customer.
  managerTitle: { uz: 'Sizning menejeringiz', ru: 'Ваш менеджер', en: 'Your manager' },
  // The push's second button — a door answered when PRESSED, never a person's
  // link frozen into an old message (judge PRIV-2).
  contactManager: { uz: '💬 Menejer bilan bog‘lanish', ru: '💬 Связаться с менеджером', en: '💬 Contact your manager' },
  managerWrite: { uz: '✍️ Telegramda yozish', ru: '✍️ Написать в Telegram', en: '✍️ Message on Telegram' },
  officeTitle: { uz: 'Ofisimiz', ru: 'Наш офис', en: 'Our office' },
  // Never «no manager has been assigned»: that is most customers, and it
  // tells them nobody is theirs (judge CX-1). What is TRUE is that whatever
  // they write here reaches a person — the forward makes it so.
  managerNone: {
    uz: 'Savolingizni shu yerga yozing — xabaringiz ofisimizga yetkaziladi.',
    ru: 'Напишите вопрос сюда — сообщение передадут в наш офис.',
    en: 'Write your question here — it will be passed to our office.',
  },
  // What a customer reads after writing anything to the bot (judge CX-1):
  // their words WENT somewhere, to someone named.
  msgDeliveredManager: {
    uz: '✅ Xabaringiz menejeringizga yetkazildi: {name}.',
    ru: '✅ Сообщение передано вашему менеджеру: {name}.',
    en: '✅ Your message was passed to your manager, {name}.',
  },
  msgDeliveredOffice: {
    uz: '✅ Xabaringiz ofisimizga yetkazildi.',
    ru: '✅ Сообщение передано в наш офис.',
    en: '✅ Your message was passed to our office.',
  },
  // Over the per-chat limit (10 in 10 minutes): THIS message reached nobody.
  msgThrottled: {
    uz: '⏳ Xabarlar juda ko‘p — bu xabar menejerga yetkazilmadi. Bir necha daqiqadan keyin qayta yozing.',
    ru: '⏳ Слишком много сообщений подряд — это не передано менеджеру. Напишите ещё раз через несколько минут.',
    en: '⏳ Too many messages in a row — this one was not passed on. Please write again in a few minutes.',
  },
  // «Arrival (Kashgar): about 30.09 – 01.10» — the place named INSIDE the
  // estimate, so a China-leg date is never read as the delivery date (CX-9).
  etaTo: {
    uz: 'Yetib borishi ({place}): taxminan {range}',
    ru: 'Прибытие ({place}): примерно {range}',
    en: 'Arrival ({place}): about {range}',
  },

  // --- linking ---
  askPhone: {
    uz: 'Assalomu alaykum! Xavfsizlik uchun telefon raqamingizni tasdiqlang — pastdagi tugmani bosing.',
    ru: 'Здравствуйте! Для безопасности подтвердите свой номер телефона — нажмите кнопку ниже.',
    en: 'Hello! For security, confirm your phone number — tap the button below.',
  },
  sharePhone: {
    uz: '📱 Telefon raqamimni yuborish',
    ru: '📱 Отправить мой номер',
    en: '📱 Share my phone number',
  },
  phoneMismatch: {
    uz: '❌ Telefon raqamingiz bu havolaga mos kelmadi. Havola bekor qilindi — menejeringizga murojaat qiling.',
    ru: '❌ Ваш номер не совпал с этой ссылкой. Ссылка аннулирована — обратитесь к вашему менеджеру.',
    en: '❌ Your number did not match this link. The link has been cancelled — please contact your manager.',
  },
  linkExpired: {
    uz: 'Havola eskirgan. Menejeringizdan yangisini so‘rang.',
    ru: 'Ссылка устарела. Попросите у менеджера новую.',
    en: 'This link has expired. Ask your manager for a new one.',
  },
  linkUnverifiable: {
    uz: 'Bu havolani tasdiqlab bo‘lmadi — menejeringizga murojaat qiling.',
    ru: 'Эту ссылку не удалось подтвердить — обратитесь к вашему менеджеру.',
    en: 'This link could not be confirmed — please contact your manager.',
  },
  welcome: {
    uz: 'Bu yerda yuklaringiz holati, rasmlari va balansingizni ko‘rasiz.',
    ru: 'Здесь вы видите статус ваших грузов, фотографии и баланс.',
    en: 'Here you can see your cargo status, photos and balance.',
  },
  yourCodes: { uz: 'Ulangan kodlaringiz', ru: 'Ваши коды', en: 'Your codes' },
  codeAdded: {
    uz: '🔗 Kabinetingizga yangi kod qo‘shildi',
    ru: '🔗 В ваш кабинет добавлен новый код',
    en: '🔗 A new code has been added to your cabinet',
  },
  /**
   * Shown when somebody opens the bot with no link code at all. It used to be
   * a RUSSIAN staff sentence about the profile screen — a message for
   * employees, shown to customers, in a language the cabinet does not even
   * use.
   */
  notLinked: {
    uz: 'GSR LOGISTICS. Kabinetga ulanish uchun menejeringizdan havola so‘rang.',
    ru: 'GSR LOGISTICS. Чтобы подключить кабинет, попросите ссылку у вашего менеджера.',
    en: 'GSR LOGISTICS. To connect your cabinet, ask your manager for a link.',
  },
  /**
   * The new-client card's bot line (0152) — what the customer reads under the
   * addresses the seller forwards, with the generic `?start=mijoz` link: a
   * link that carries NO code, so it may travel on to a supplier and opens
   * nothing but «send your number».
   */
  newClientBotLine: {
    uz: 'Yuklaringizni Telegramda kuzatish uchun botimiz: {url}',
    ru: 'Следите за своими грузами в нашем Telegram-боте: {url}',
    en: 'Track your cargo in our Telegram bot: {url}',
  },
  /**
   * `?start=mijoz` — the customer who tapped that line (0152): ONE message
   * that greets once, says what the bot is for, and ends in the phone request
   * `askPhone` makes elsewhere (the self-service door connects every code on a
   * number we hold). Not `askPhone` glued after it: that one opens with its
   * own «Assalomu alaykum!», and the stranger read two greetings, the hello
   * after the welcome (review CUST-4).
   */
  mijozStart: {
    uz: 'Assalomu alaykum! GSR LOGISTICS botiga xush kelibsiz — bu yerda yuklaringiz qayerdaligini, rasmlarini va balansingizni ko‘rasiz. Kabinetni ulash uchun telefon raqamingizni tasdiqlang — pastdagi tugmani bosing.',
    ru: 'Здравствуйте! Добро пожаловать в бот GSR LOGISTICS — здесь вы видите, где ваши грузы, их фото и ваш баланс. Чтобы подключить кабинет, подтвердите свой номер телефона — нажмите кнопку ниже.',
    en: 'Hello! Welcome to the GSR LOGISTICS bot — here you can see where your cargo is, its photos and your balance. To connect your cabinet, confirm your phone number — tap the button below.',
  },
  /** The self-service door (item 13): no link needed if the number matches. */
  linkByPhone: {
    uz: 'Yoki pastdagi tugma bilan raqamingizni yuboring — kod kerak emas: raqamingiz bizda bo‘lsa, kabinet o‘zi ulanadi.',
    ru: 'Или отправьте свой номер кнопкой ниже — код не нужен: если номер есть у нас, кабинет подключится сам.',
    en: 'Or share your number with the button below — no code needed: if we have your number, the cabinet connects by itself.',
  },
  /**
   * The advert door's one answer (round 82). It says the same thing whether a
   * lead was created, joined onto an open one, or dropped at the cap — a
   * public surface that answers differently for a number it recognises is a
   * way to walk a list and learn who our customers are.
   */
  adThanks: {
    uz: 'Rahmat! Arizangiz qabul qilindi — menejerimiz tez orada qo‘ng‘iroq qiladi.',
    ru: 'Спасибо! Заявка принята — наш менеджер скоро вам позвонит.',
    en: 'Thank you! We have your enquiry — a manager will call you shortly.',
  },
  phoneNotFound: {
    uz: 'Bu raqam bazamizda topilmadi. Menejeringizga murojaat qiling — raqamingizni kartangizga qo‘shib, sizni ulab qo‘yadi.',
    ru: 'Этот номер у нас не найден. Обратитесь к вашему менеджеру — он добавит номер в вашу карточку и подключит вас.',
    en: 'We could not find this number. Please contact your manager — they will add it to your card and connect you.',
  },

  // --- round C, the conversation (P-B) ---
  btnManager: { uz: '💬 Menejer', ru: '💬 Менеджер', en: '💬 Manager' },
  greeting: { uz: 'Assalomu alaykum, {name}!', ru: 'Здравствуйте, {name}!', en: 'Hello, {name}!' },
  entryQuestion: { uz: 'Kim sifatida kirasiz?', ru: 'Кто вы?', en: 'Who are you?' },
  entryStaff: { uz: '👨‍💼 Hodim', ru: '👨‍💼 Сотрудник', en: '👨‍💼 Staff' },
  entryClient: { uz: '📦 Mijoz', ru: '📦 Клиент', en: '📦 Client' },
  photoSending: { uz: '📷 Rasmlar yuborilmoqda…', ru: '📷 Отправляю фото…', en: '📷 Sending photos…' },
  balanceTotal: { uz: 'Jami qarzingiz', ru: 'Всего вы должны', en: 'In total you owe' },
  payment: { uz: 'To‘lov', ru: 'К оплате', en: 'To pay' },
  payTashkentFirst: {
    uz: 'To‘lov Toshkentda, yukni olishdan oldin.',
    ru: 'Оплата в Ташкенте, до получения груза.',
    en: 'Payment is made in Tashkent, before you collect the cargo.',
  },
  selfPhoneMismatch: {
    uz: '❌ Bu sizning raqamingiz emas. O‘z raqamingizni pastdagi tugma bilan yuboring.',
    ru: '❌ Это не ваш номер. Отправьте свой номер кнопкой ниже.',
    en: '❌ That is not your number. Please share your own number with the button below.',
  },
  cmdStart: { uz: 'Bosh menyu', ru: 'Главное меню', en: 'Main menu' },
  // The bot's own profile (setMyShortDescription ≤ 120, setMyDescription ≤
  // 512): what a person reads BEFORE pressing Start, which until round C was
  // whatever sat in BotFather.
  botShortDescription: {
    uz: 'GSR LOGISTICS — Xitoydan O‘zbekistonga yuk. Yukingiz qayerda, rasmlari va balansingiz — shu yerda.',
    ru: 'GSR LOGISTICS — грузы из Китая в Узбекистан. Где ваш груз, его фото и ваш баланс — здесь.',
    en: 'GSR LOGISTICS — cargo from China to Uzbekistan. Where your cargo is, its photos and your balance — here.',
  },
  botDescription: {
    uz: '📦 GSR LOGISTICS — Xitoydan O‘zbekistonga yuk tashish.\n\nBu botda:\n• yukingiz qaysi bosqichda ekani — Xitoy omboridan topshirishgacha;\n• omborga kelgan yukingiz rasmlari;\n• qarzingiz va to‘lovlaringiz;\n• menejeringiz bilan bir tugmada bog‘lanish.\n\nBoshlash uchun «Start» ni bosing, «📦 Mijoz» ni tanlang va telefon raqamingizni yuboring.',
    ru: '📦 GSR LOGISTICS — доставка грузов из Китая в Узбекистан.\n\nВ этом боте:\n• на каком этапе ваш груз — от склада в Китае до выдачи;\n• фото вашего груза на складе;\n• ваш долг и оплаты;\n• связь с вашим менеджером одной кнопкой.\n\nНажмите «Start», выберите «📦 Клиент» и отправьте свой номер телефона.',
    en: '📦 GSR LOGISTICS — cargo from China to Uzbekistan.\n\nIn this bot:\n• which stage your cargo is at — from our warehouse in China to handover;\n• photos of your cargo at the warehouse;\n• what you owe and what you have paid;\n• your manager, one tap away.\n\nPress «Start», choose «📦 Client» and share your phone number.',
  },
  // --- P-B extra (only P-B adds keys here) ---

  // --- the map (item 11, 2026-09-26) ---
  mapTitle: { uz: 'Yukim qayerda', ru: 'Где мой груз', en: 'Where my cargo is' },
  mapTruck: { uz: 'Mashinada', ru: 'В машине', en: 'On a truck' },
  mapWarehouse: { uz: 'Skladda', ru: 'На складе', en: 'At a warehouse' },
  mapLive: { uz: 'joyi haydovchi telefonidan', ru: 'место с телефона водителя', en: 'position from the driver’s phone' },
  mapEstimated: { uz: 'taxminiy joy', ru: 'примерное место', en: 'estimated position' },
  mapDays: { uz: 'yetib kelishiga ~{a}–{b} kun', ru: 'до прибытия ~{a}–{b} дн.', en: 'arrives in ~{a}–{b} days' },
  mapTapHint: {
    uz: 'Mashina yoki sklad ustiga bosing — u yerdagi yukingiz chiqadi.',
    ru: 'Нажмите на машину или склад — появится ваш груз там.',
    en: 'Tap a truck or a warehouse to see your cargo there.',
  },
  mapNoPoint: {
    uz: 'xaritada joyi belgilanmagan',
    ru: 'на карте место не отмечено',
    en: 'not marked on the map',
  },
  mapEmpty: {
    uz: 'Xaritada ko‘rsatadigan yuk yo‘q.',
    ru: 'На карте показывать нечего.',
    en: 'Nothing to show on the map.',
  },
  // --- the live 3D map and the 3D cartons (2026-12-30) ---
  mapCardTitle: { uz: 'Yukim qayerda?', ru: 'Где мой груз?', en: 'Where is my cargo?' },
  mapCardMoving: { uz: 'Mashina hozir yo‘lda', ru: 'Машина сейчас в пути', en: 'The truck is on the road' },
  mapCardStored: { uz: 'Yukingiz skladda', ru: 'Ваш груз на складе', en: 'Your cargo is at the warehouse' },
  mapCardOpen: { uz: 'Xaritani ochish', ru: 'Открыть карту', en: 'Open the map' },
  mapStopAll: { uz: 'Butun yo‘l', ru: 'Весь путь', en: 'Whole road' },
  mapStopTruck: { uz: 'Mashina', ru: 'Машина', en: 'Truck' },
  mapStopIn: { uz: 'Ichi', ru: 'Внутри', en: 'Inside' },
  mapStopBox: { uz: 'Karobka', ru: 'Коробка', en: 'Box' },
  mapLoading: { uz: 'Xarita ochilmoqda', ru: 'Карта открывается', en: 'Opening the map' },
  mapLoadingNear: { uz: 'Mashina atrofi yuklanmoqda', ru: 'Загружается место вокруг машины', en: 'Loading the place around the truck' },
  mapNoNear: {
    uz: 'Bu joyning yaqin surati hozircha ochilmadi',
    ru: 'Крупный план этого места пока не открылся',
    en: 'The close-up of this place is not available yet',
  },
  mapZoomIn: { uz: 'Yaqinlashtirish', ru: 'Приблизить', en: 'Zoom in' },
  mapZoomOut: { uz: 'Uzoqlashtirish', ru: 'Отдалить', en: 'Zoom out' },
  mapHelp: { uz: 'Qanday kattalashtiriladi', ru: 'Как приближать', en: 'How to zoom' },
  mapHelpTouch: {
    uz: 'Ikki barmog‘ingizni ekranda oching',
    ru: 'Разведите два пальца на экране',
    en: 'Spread two fingers on the screen',
  },
  mapHelpWheel: { uz: 'G‘ildirakcha bilan yaqinlashtiring', ru: 'Приближайте колёсиком мыши', en: 'Zoom in with the mouse wheel' },
  mapHelpText: {
    uz: 'Avval mashina, keyin uning ichi, oxirida karobkangiz ko‘rinadi. «+» tugmasi ham yaqinlashtiradi.',
    ru: 'Сначала покажется машина, потом её кузов и ваша коробка. Кнопка «+» тоже приближает.',
    en: 'First you see the truck, then its inside, then your box. The «+» button zooms in too.',
  },
  mapHelpShow: { uz: 'Ko‘rsatib ber', ru: 'Покажите', en: 'Show me' },
  mapHelpOk: { uz: 'Tushundim', ru: 'Понятно', en: 'Got it' },
  mapNextIn: {
    uz: 'Yana yaqinlashtiring: mashina ichi ochiladi',
    ru: 'Приблизьте ещё: откроется кузов',
    en: 'Zoom in more: the truck opens',
  },
  mapNextBox: {
    uz: 'Yana yaqinlashtiring: karobka ko‘rinadi',
    ru: 'Приблизьте ещё: покажется коробка',
    en: 'Zoom in more: you will see a box',
  },
  mapPlaceApprox: {
    uz: 'Mashina ichidagi joyi taxminiy ko‘rsatilgan',
    ru: 'Место внутри машины показано примерно',
    en: 'The place inside the truck is approximate',
  },
  mapMine: { uz: 'Sizning yukingiz: {n}', ru: 'Ваш груз: {n}', en: 'Your cargo: {n}' },
  mapDone: { uz: '{n} km yurdi', ru: 'пройдено {n} км', en: '{n} km done' },
  mapLeft: { uz: '{n} km qoldi', ru: 'осталось {n} км', en: '{n} km left' },
  mapPlain: { uz: 'Oddiy xaritaga o‘tish', ru: 'Перейти на обычную карту', en: 'Switch to the plain map' },
  mapLiveMap: { uz: 'Jonli 3D xaritaga o‘tish', ru: 'Перейти на живую 3D-карту', en: 'Switch to the live 3D map' },
  mapSource: {
    uz: 'Surat: ESA WorldCover, Copernicus Sentinel · Yo‘l: OpenStreetMap',
    ru: 'Снимки: ESA WorldCover, Copernicus Sentinel · Дороги: OpenStreetMap',
    en: 'Imagery: ESA WorldCover, Copernicus Sentinel · Roads: OpenStreetMap',
  },
  mapNorth: { uz: 'Sh', ru: 'С', en: 'N' },
  unitCm: { uz: 'sm', ru: 'см', en: 'cm' },
  unitM: { uz: 'm', ru: 'м', en: 'm' },
  box3dOpen: { uz: 'Karobkalarni 3D ko‘rish', ru: 'Посмотреть коробки в 3D', en: 'See the boxes in 3D' },
  box3dOne: { uz: 'Bitta karobka', ru: 'Одна коробка', en: 'One box' },
  box3dAll: { uz: 'Hammasi', ru: 'Все', en: 'All' },
  box3dTurn: { uz: 'Barmoq bilan surib aylantiring', ru: 'Проведите пальцем, чтобы повернуть', en: 'Drag to turn it' },
  box3dPallet: {
    uz: 'Paletda taxminan shuncha joy egallaydi',
    ru: 'На паллете займёт примерно столько места',
    en: 'On pallets it takes about this much room',
  },

  // --- the three screens ---
  noCargo: {
    uz: 'hozir yo‘lda yoki skladda yukingiz yo‘q.',
    ru: 'сейчас в пути или на складе грузов нет.',
    en: 'you have no cargo in transit or at a warehouse right now.',
  },
  noHistory: {
    uz: 'hali berilgan yuklar yo‘q.',
    ru: 'выданных грузов пока нет.',
    en: 'no cargo has been handed over yet.',
  },
  issued: { uz: 'berilgan yuklar', ru: 'выданные грузы', en: 'cargo handed over' },
  debtYes: { uz: 'qarzingiz', ru: 'ваш долг', en: 'you owe' },
  debtNo: { uz: 'qarzingiz yo‘q', ru: 'долга нет', en: 'nothing owing' },
  credit: { uz: 'hisobingizda ortiqcha', ru: 'на счету переплата', en: 'in credit' },
  recentMoves: { uz: 'So‘nggi amallar', ru: 'Последние операции', en: 'Recent entries' },
  charged: { uz: '🧾 hisoblandi', ru: '🧾 начислено', en: '🧾 charged' },
  paid: { uz: '➕ to‘lov', ru: '➕ оплата', en: '➕ payment' },
  refunded: { uz: '↩️ qaytarildi', ru: '↩️ возврат', en: '↩️ refunded' },
  compensated: { uz: '🤝 kompensatsiya', ru: '🤝 компенсация', en: '🤝 compensation' },
  noPhotos: { uz: 'Bu yuk uchun rasm topilmadi.', ru: 'Фото для этого груза нет.', en: 'No photos for this cargo.' },
  photoError: {
    uz: 'Rasm yuborishda xatolik. Birozdan so‘ng qayta urinib ko‘ring.',
    ru: 'Ошибка при отправке фото. Попробуйте чуть позже.',
    en: 'Could not send the photos. Please try again shortly.',
  },

  // --- cargo arrived at the Chinese warehouse (the owner's first ask) ---
  arrivedTitle: {
    uz: '📥 Yukingiz omborimizga qabul qilindi',
    ru: '📥 Ваш груз принят на наш склад',
    en: '📥 Your cargo has arrived at our warehouse',
  },
  arrivedTotal: { uz: 'Jami', ru: 'Итого', en: 'Total' },

  // --- cargo landed in Uzbekistan (round 98) ---
  //
  // The Uzbek-side arrival used to be ONE hardcoded Uzbek sentence carrying a
  // box count and nothing else — no kilos, no cubic metres, no goods, and no
  // translation, so a Russian-reading customer got Uzbek. It says what the
  // Chinese-side arrival says, in the customer's own language, because it is
  // the same question asked at the other end of the road.
  readyTitle: {
    uz: '🇺🇿 Yukingiz yetib keldi',
    ru: '🇺🇿 Ваш груз прибыл',
    en: '🇺🇿 Your cargo has arrived',
  },
  readyNote: {
    uz: 'Rasmiylashtiruv tugagach olib ketish vaqtini kelishamiz.',
    ru: 'Согласуем выдачу после оформления.',
    en: 'We will agree a pickup time once the paperwork is done.',
  },
  // --- a factory truck collected the cargo (0100, owner's B4a) ---
  //
  // No date and no truck: a single date from an uncalibrated estimate is a
  // promise nobody made, and the truck carries other customers' cargo.
  pickedUpTitle: {
    uz: '🚚 Yukingiz zavoddan olindi',
    ru: '🚚 Ваш груз забран с фабрики',
    en: '🚚 Your cargo has been collected from the factory',
  },
  pickedUpOnWay: {
    uz: 'Omborimizga yo\'lda',
    ru: 'В пути на наш склад',
    en: 'On its way to our warehouse',
  },
  pickedUpNote: {
    uz: 'Omborga kelib qabul qilinganda yana xabar beramiz.',
    ru: 'Сообщим ещё раз, когда груз примут на складе.',
    en: 'We will write again once the warehouse has received it.',
  },
  issuedTitle: {
    uz: '🤝 Yukingiz berildi',
    ru: '🤝 Груз выдан',
    en: '🤝 Your cargo has been handed over',
  },
  issuedTo: { uz: 'Oluvchi', ru: 'Получатель', en: 'Received by' },
  issuedLeft: { uz: 'Omborda qoldi', ru: 'Осталось на складе', en: 'Left in stock' },

  // --- round C, the pushes (P-A) ---
  pushReceiptNo: { uz: 'Qabul raqami', ru: 'Номер приёмки', en: 'Receipt no.' },
  pushNextReceived: {
    uz: 'Keyingi qadam: yuk mashinaga yuklanib yo‘lga chiqadi.',
    ru: 'Дальше: груз загрузят в машину и отправят в путь.',
    en: 'Next: your cargo will be loaded onto a truck and sent on its way.',
  },
  pushReadyCleared: {
    uz: 'Rastamojka tugagan — olib ketish vaqtini menejeringiz bilan kelishing.',
    ru: 'Растаможка завершена — время выдачи согласуйте с менеджером.',
    en: 'Customs are cleared — agree a pickup time with your manager.',
  },
  pushAllIssued: { uz: 'Hammasi topshirildi', ru: 'Выдано полностью', en: 'Everything handed over' },
  // C3 when the customer still has cargo elsewhere (judge CX-5): only THIS
  // warehouse is finished, and saying «everything» would be false.
  pushHereIssued: {
    uz: 'Bu ombordagi yukingiz to‘liq topshirildi',
    ru: 'Груз на этом складе выдан полностью',
    en: 'Everything at this warehouse has been handed over',
  },
  // C1 when the receipt reaches the customer's code AFTER it left China — an
  // unclaimed cargo claimed later (judge REL-9/STATE-2).
  pushAddedTitle: {
    uz: '📥 Kabinetingizga yangi yuk qo‘shildi',
    ru: '📥 В ваш кабинет добавлен груз',
    en: '📥 New cargo has been added to your cabinet',
  },
  // The photo on a push was taken at reception; on the Uzbek arrival it must
  // not read as a picture of the cargo's condition today (CX-15).
  photoTakenOnReceipt: {
    uz: '📷 Rasm qabul qilinganda olingan',
    ru: '📷 Фото сделано при приёмке',
    en: '📷 Photo taken on receipt',
  },
  pushMoreLots: { uz: '… yana {n} ta tovar', ru: '… ещё {n} поз.', en: '… {n} more items' },
  // --- P-A extra (only P-A adds keys here) ---
  // The client's own ✅ / ❌ about their cargo (0144, docs/TARKIB-TAKLIFLAR.md
  // §4). The QUESTION names what is being confirmed. Two scopes since 0146
  // (docs/PRIXOD-XABARI.md §A, the owner's «4 ha»): a question asked from now
  // on is about the name, the box count, the WEIGHT and the VOLUME (`…Full`
  // below); the three keys right here are the 0144 question, which named the
  // name and the count only — still the words of a server one migration
  // behind, and of the thanks for a press on a message sent before 0146.
  confirmAskTitle: {
    uz: '📋 Yuk ma’lumotini tasdiqlang',
    ru: '📋 Подтвердите данные о грузе',
    en: '📋 Please confirm your cargo details',
  },
  // The same WORDS as the lines above it: the lots are counted in «коробок»
  // (`boxOne/Few/Many`), so the question may not call them «мест»; and the
  // English one names the NAME, as the other two do (the as-built review).
  confirmAskLine: {
    uz: '❓ Tovar nomi va quti soni to‘g‘rimi?',
    ru: '❓ Название товара и количество коробок указаны верно?',
    en: '❓ Are the goods’ names and the box count correct?',
  },
  // …and the question a person sends from the card for a prixod with a
  // tarkib lists every good WITH its pieces — the answer is compared with
  // names AND pieces (`goods_key`), so the question must ask about both: a
  // client who checks only what is asked would confirm wrong piece counts.
  confirmAskLineGoods: {
    uz: '❓ Tovarlar, ularning donasi va quti soni to‘g‘rimi?',
    ru: '❓ Товары, их количество (шт) и число коробок указаны верно?',
    en: '❓ Are the goods, their piece counts and the box count correct?',
  },
  // The `full` question: the same subjects in the same order, then the two
  // measures, and the ask to CHECK before confirming — his words («tekshirib
  // olsin klient va tasdiqlasin to'g'riligini»). Bold in the message.
  confirmAskLineFull: {
    uz: '❓ Tovar nomi, quti soni, og‘irligi (kg) va hajmi (m³) to‘g‘rimi? Tekshirib, tasdiqlang.',
    ru: '❓ Название товара, количество коробок, вес (кг) и объём (м³) указаны верно? Проверьте и подтвердите.',
    en: '❓ Are the goods’ names, the box count, the weight (kg) and the volume (m³) correct? Please check and confirm.',
  },
  confirmAskLineGoodsFull: {
    uz: '❓ Tovarlar, ularning donasi, quti soni, og‘irligi (kg) va hajmi (m³) to‘g‘rimi? Tekshirib, tasdiqlang.',
    ru: '❓ Товары, их количество (шт), число коробок, вес (кг) и объём (м³) указаны верно? Проверьте и подтвердите.',
    en: '❓ Are the goods, their piece counts, the box count, the weight (kg) and the volume (m³) correct? Please check and confirm.',
  },
  // The question the system sends BY ITSELF after a re-weigh (the owner's
  // «1 b» of 2026-11-12, docs/PRIXOD-JAVOBLAR.md §1.7): one line under the
  // title, true of a weight, a volume and a count alike — the lines below
  // show what changed. «Again» is on the CHECK, never on the confirmation:
  // the client asked may never have answered, or answered ❌ (the owner lens).
  confirmAskUpdated: {
    uz: '🔄 Yukingiz ma’lumoti yangilandi — iltimos, qayta tekshirib tasdiqlang.',
    ru: '🔄 Данные о вашем грузе обновлены — пожалуйста, проверьте ещё раз и подтвердите.',
    en: '🔄 Your cargo details were updated — please check again and confirm.',
  },
  confirmYes: { uz: '✅ To‘g‘ri', ru: '✅ Верно', en: '✅ Correct' },
  confirmNo: { uz: '❌ Xato bor', ru: '❌ Есть ошибка', en: '❌ Something is wrong' },
  confirmThanks: {
    uz: 'Rahmat! Tovar nomi va quti soni tasdiqlandi ✅',
    ru: 'Спасибо! Название товара и количество коробок подтверждены ✅',
    en: 'Thank you! Goods names and box count confirmed ✅',
  },
  // …and the thanks of a `full` answer repeat ITS subject.
  confirmThanksFull: {
    uz: 'Rahmat! Tovar nomi, quti soni, og‘irligi va hajmi tasdiqlandi ✅',
    ru: 'Спасибо! Название товара, количество коробок, вес и объём подтверждены ✅',
    en: 'Thank you! Goods names, box count, weight and volume confirmed ✅',
  },
  // After ❌: the relay carries whatever they write or photograph next.
  confirmTellUs: {
    uz: 'Tushunarli. Nima noto‘g‘ri ekanini shu yerga yozing yoki rasm yuboring — menejeringizga yetkazamiz.',
    ru: 'Понятно. Напишите сюда, что именно неверно, или пришлите фото — мы передадим вашему менеджеру.',
    en: 'Understood. Write here what is wrong, or send a photo — we will pass it to your manager.',
  },
  // …and in a chat that is ALSO a staff chat the relay does not run, so the
  // invitation would be a promise nobody keeps.
  confirmNoted: {
    uz: 'Tushunarli — mas’ul xodimlarga xabar berildi.',
    ru: 'Понятно — ответственным сотрудникам сообщили.',
    en: 'Understood — the responsible staff have been told.',
  },
  // ONE neutral sentence for every reason a button no longer counts — the
  // data was corrected, the cargo has left China, the prixod is not this
  // chat's: it must be true of all of them and tell a hand-made button nothing.
  confirmStale: {
    uz: 'Bu xabar eskirgan — tugmalari endi amal qilmaydi.',
    ru: 'Это сообщение устарело — его кнопки больше не действуют.',
    en: 'This message is out of date — its buttons no longer apply.',
  },
  confirmAlready: {
    uz: 'Javobingiz allaqachon qabul qilingan.',
    ru: 'Ваш ответ уже принят.',
    en: 'Your answer has already been recorded.',
  },
  confirmFailed: {
    uz: 'Javobni hozir qabul qila olmadik — birozdan keyin yana bosing.',
    ru: 'Сейчас не удалось принять ответ — нажмите ещё раз чуть позже.',
    en: 'We could not record your answer just now — please press again in a moment.',
  },

  // --- the client's side of a prixod (0183, docs/PRIXOD-TARTIBI.md part 4) ---
  sideTitle: { uz: 'Rastamojka va invoys', ru: 'Растаможка и инвойс', en: 'Customs and invoice' },
  sideCustomsOurs: { uz: '🛃 Rastamojka: pod klyuch, biz qilamiz', ru: '🛃 Растаможка: под ключ, делаем мы', en: '🛃 Customs: turnkey, we clear it' },
  sideCustomsYours: { uz: '🛃 Rastamojka: o‘zingiz qilasiz', ru: '🛃 Растаможка: делаете вы сами', en: '🛃 Customs: you clear it yourself' },
  sideCustomsAsk: { uz: '🛃 Rastamojkani kim qiladi? Pastdan tanlang.', ru: '🛃 Кто делает растаможку? Выберите ниже.', en: '🛃 Who clears customs? Choose below.' },
  sideSaidOurs: { uz: '🛃 Siz «pod klyuch»ni tanladingiz, menejeringiz tasdiqlaydi.', ru: '🛃 Вы выбрали «под ключ», менеджер подтвердит.', en: '🛃 You chose turnkey, your manager will confirm.' },
  sideSaidYours: { uz: '🛃 Siz rastamojkani o‘zingiz qilishni tanladingiz, menejeringiz tasdiqlaydi.', ru: '🛃 Вы выбрали растаможить самостоятельно, менеджер подтвердит.', en: '🛃 You chose to clear customs yourself, your manager will confirm.' },
  sideInvGiven: { uz: '📄 Invoysingiz: berilgan ✅', ru: '📄 Ваш инвойс: получен ✅', en: '📄 Your invoice: received ✅' },
  sideInvChecking: { uz: '📄 Invoysingiz keldi, menejeringiz tekshiryapti.', ru: '📄 Ваш инвойс пришёл, менеджер проверяет.', en: '📄 Your invoice has arrived, your manager is checking it.' },
  sideInvMissing: { uz: '⚠️ Invoysingiz hali berilmagan. Iltimos, yuboring.', ru: '⚠️ Вашего инвойса ещё нет. Пожалуйста, пришлите.', en: '⚠️ We do not have your invoice yet. Please send it.' },
  sideOursBtn: { uz: 'Pod klyuch', ru: 'Под ключ', en: 'Turnkey' },
  sideYoursBtn: { uz: 'O‘zim qilaman', ru: 'Сделаю сам', en: 'I clear it myself' },
  sideInvoiceBtn: { uz: '📄 Invoysni yuborish', ru: '📄 Отправить инвойс', en: '📄 Send the invoice' },
  sideThanks: { uz: 'Rahmat! Menejeringiz tasdiqlaydi.', ru: 'Спасибо! Менеджер подтвердит.', en: 'Thank you! Your manager will confirm.' },
  sideKnown: { uz: 'Bu savolga javob bor. O‘zgartirish kerak bo‘lsa, shu yerga yozing.', ru: 'На этот вопрос уже есть ответ. Если нужно изменить, напишите сюда.', en: 'This question is already answered. To change it, write here.' },
  sideSendNow: { uz: '📄 Invoysni shu yerga yuboring: fayl yoki aniq surat. Prixod', ru: '📄 Пришлите инвойс сюда: файл или чёткое фото. Приход', en: '📄 Send the invoice here: a file or a clear photo. Receipt' },
  sideGot: { uz: 'Rahmat! Invoysingiz menejeringizga yetkazildi.', ru: 'Спасибо! Ваш инвойс передан менеджеру.', en: 'Thank you! Your invoice has been passed to your manager.' },
  sideNotType: { uz: 'Bunday fayl qabul qilinmaydi. PDF, Excel yoki surat yuboring.', ru: 'Такой файл не принимается. Пришлите PDF, Excel или фото.', en: 'This kind of file is not accepted. Send a PDF, Excel or a photo.' },
  sideTooBig: { uz: 'Fayl juda katta. Kichikrog‘ini yoki suratini yuboring.', ru: 'Файл слишком большой. Пришлите меньший или фото.', en: 'The file is too large. Send a smaller one or a photo.' },
  sideFailed: { uz: 'Saqlab bo‘lmadi. Birozdan keyin qayta yuboring.', ru: 'Не удалось сохранить. Отправьте ещё раз чуть позже.', en: 'It could not be saved. Please send it again in a moment.' },
  sideNotNeeded: { uz: 'Pod klyuchda sizning invoysingiz kerak emas.', ru: 'При работе под ключ ваш инвойс не нужен.', en: 'With turnkey your invoice is not needed.' },
  sideFull: { uz: 'Fayllar yetarli, menejeringiz ko‘rib chiqyapti.', ru: 'Файлов достаточно, менеджер их смотрит.', en: 'That is enough files, your manager is looking at them.' },
  sideInCabinet: { uz: 'Bu chat xodim chati ham. Invoysni kabinetdan yuklang.', ru: 'Этот чат также служебный. Загрузите инвойс в кабинете.', en: 'This chat is a staff chat too. Upload the invoice in the cabinet.' },
  sideCheck: { uz: 'Og‘irlik va hajmni tekshiring', ru: 'Проверьте вес и объём', en: 'Check the weight and the volume' },
  sideCheckedYes: { uz: '✅ Siz to‘g‘ri deb tasdiqladingiz', ru: '✅ Вы подтвердили, что всё верно', en: '✅ You confirmed it is correct' },
  sideCheckedNo: { uz: '❌ Siz xato bor dedingiz. Qayta tekshiryapmiz.', ru: '❌ Вы сообщили об ошибке. Мы перепроверяем.', en: '❌ You said something is wrong. We are checking it again.' },
  invRemindTitle: { uz: '📄 Invoysingiz kerak', ru: '📄 Нужен ваш инвойс', en: '📄 We need your invoice' },
  invRemind1: { uz: 'Yukingiz omborimizda. Rastamojkani o‘zingiz qilasiz, shuning uchun invoysingizni yuboring, iltimos.', ru: 'Ваш груз у нас на складе. Растаможку делаете вы, поэтому, пожалуйста, пришлите ваш инвойс.', en: 'Your cargo is at our warehouse. You clear customs yourself, so please send your invoice.' },
  invRemind3: { uz: 'Invoysingiz hali kelmadi. Iltimos, bugun yuboring.', ru: 'Вашего инвойса всё ещё нет. Пожалуйста, пришлите сегодня.', en: 'Your invoice has still not arrived. Please send it today.' },
  invRemindAgain: { uz: 'Yuborgan faylingiz invoysga to‘g‘ri kelmadi. Iltimos, invoysni qayta yuboring.', ru: 'Присланный файл не подошёл как инвойс. Пожалуйста, пришлите инвойс ещё раз.', en: 'The file you sent was not the invoice. Please send the invoice again.' },

  // --- the history of handed-over cargo (owner, 2026-09-24: «alohida
  // topshirilgan yuklar ko'rinib tursin … qaysi partiyada kelgan, ichki
  // tashqi sanalari, rasmlari, kim bergan») ---
  historyWindow: {
    uz: 'So‘nggi 3 oyda berilgan yuklar',
    ru: 'Выдано за последние 3 месяца',
    en: 'Handed over in the last 3 months',
  },
  issuedBy: { uz: 'Bergan hodim', ru: 'Выдал', en: 'Handed over by' },
  issuedAtPlace: { uz: 'Berilgan joy', ru: 'Место выдачи', en: 'Handed over at' },
  receivedOn: { uz: 'Qabul qilingan', ru: 'Принят', en: 'Received' },
  batchWord: { uz: 'Partiya', ru: 'Партия', en: 'Batch' },
  legDomestic: { uz: 'ichki yo‘l', ru: 'внутренний рейс', en: 'domestic leg' },
  legAbroad: { uz: 'xalqaro yo‘l', ru: 'международный рейс', en: 'international leg' },
  legDeparted: { uz: 'jo‘nadi', ru: 'отправлен', en: 'departed' },
  legArrived: { uz: 'keldi', ru: 'прибыл', en: 'arrived' },
  paymentsTitle: {
    uz: 'To‘lovlaringiz (so‘nggi 3 oy)',
    ru: 'Ваши оплаты (последние 3 месяца)',
    en: 'Your payments (last 3 months)',
  },

  // --- the Mini App ---
  appTitle: { uz: 'Mening yuklarim', ru: 'Мои грузы', en: 'My cargo' },
  /**
   * The big button, as opposed to `appTitle` in the corner.
   *
   * The owner asked for the app to be reachable from something that reads as
   * the main action rather than an icon nobody notices, so this wording is a
   * verb — it says what happens when you press it.
   */
  openApp: {
    uz: '📱 Yuklarimni ochish',
    ru: '📱 Открыть мои грузы',
    en: '📱 Open my cargo',
  },
  openAppPrompt: {
    uz: 'Yuklaringiz, rasmlari va balansingiz — bitta oynada 👇',
    ru: 'Ваши грузы, фотографии и баланс — в одном окне 👇',
    en: 'Your cargo, photos and balance — all in one place 👇',
  },
  perBox: { uz: 'har quti', ru: 'за коробку', en: 'per box' },
  close: { uz: 'Yopish', ru: 'Закрыть', en: 'Close' },
  totalBoxes: { uz: 'quti', ru: 'коробок', en: 'boxes' },
  photos: { uz: 'rasm', ru: 'фото', en: 'photos' },
  loading: { uz: 'Yuklanmoqda…', ru: 'Загрузка…', en: 'Loading…' },
  openInTelegram: {
    uz: 'Bu sahifa Telegram ilovasi ichida ochiladi.',
    ru: 'Эта страница открывается внутри Telegram.',
    en: 'This page opens inside Telegram.',
  },
  notLinkedApp: {
    uz: 'Bu chat hech qanday mijoz kodiga ulanmagan. Menejeringizdan havola so‘rang.',
    ru: 'Этот чат не подключён ни к одному коду клиента. Попросите ссылку у менеджера.',
    en: 'This chat is not linked to any client code. Ask your manager for a link.',
  },
  loadError: {
    uz: 'Ma’lumot yuklanmadi. Qayta urinib ko‘ring.',
    ru: 'Не удалось загрузить данные. Попробуйте ещё раз.',
    en: 'Could not load your data. Please try again.',
  },
  retry: { uz: 'Qayta urinish', ru: 'Повторить', en: 'Try again' },
  nothingHere: { uz: 'Bo‘sh', ru: 'Пусто', en: 'Nothing here' },

  // --- round C, the Mini App (P-C) ---
  tabCargo: { uz: 'Yuklar', ru: 'Грузы', en: 'Cargo' },
  tabBalance: { uz: 'Balans', ru: 'Баланс', en: 'Balance' },
  tabHistory: { uz: 'Tarix', ru: 'История', en: 'History' },
  chipOwe: { uz: 'Qarz', ru: 'Долг', en: 'Owed' },
  chipCredit: { uz: 'Ortiqcha', ru: 'Переплата', en: 'Credit' },
  readyHero: { uz: '{n} olib ketishga tayyor', ru: 'Готово к выдаче: {n}', en: 'Ready for pickup: {n}' },
  // The same boxes when nobody has stamped the truck's customs — the push's
  // own caveat, so the two surfaces agree (judge CX-2).
  readyHeroPending: {
    uz: '{n} yetib keldi — rasmiylashtiruvdan so‘ng olib ketasiz',
    ru: 'Прибыло: {n} — выдача после оформления',
    en: 'Arrived: {n} — pickup after the customs paperwork',
  },
  refresh: { uz: 'Yangilash', ru: 'Обновить', en: 'Refresh' },
  expiredApp: {
    uz: 'Oyna eskirdi — yopib, qaytadan oching.',
    ru: 'Окно устарело — закройте и откройте снова.',
    en: 'This window has expired — close it and open it again.',
  },
  languageLabel: { uz: 'Til', ru: 'Язык', en: 'Language' },
  // --- P-C extra (only P-C adds keys here) ---
  // The office card inside the Mini App. `managerNone` says «write HERE»,
  // which in the bot is true and in the app is not: the chat is under the
  // app, one tap away, and that tap is the button beside this sentence.
  officeWriteHint: {
    uz: 'Savolingizni bot chatiga yozing — xabaringiz ofisimizga yetkaziladi.',
    ru: 'Напишите вопрос в чат с ботом — сообщение передадут в наш офис.',
    en: 'Write your question in the bot chat — it will be passed to our office.',
  },
  writeInChat: { uz: '💬 Chatga yozish', ru: '💬 Написать в чат', en: '💬 Write in the chat' },

  // --- language switch ---
  chooseLanguage: { uz: 'Tilni tanlang:', ru: 'Выберите язык:', en: 'Choose a language:' },
  languageSet: { uz: '✅ Til o‘zgartirildi', ru: '✅ Язык изменён', en: '✅ Language changed' },

  /*
   * --- the price offer (phase C) ---
   *
   * The one thing in this dictionary a customer reads about MONEY, so two
   * rules apply that none of the arrival wording needed.
   *
   * No emoji in any of these. The offer is also drawn into a PDF with
   * NotoSansSC, and MEASURED: 📦 and ✅ have glyph id 0 in that font — a hole
   * on the document a customer reads, with no error anywhere. (U+02BC is
   * missing too; the apostrophe used throughout this file is U+2018, which
   * the font does have.)
   *
   * And nothing here decomposes the price. `freight_usd` and
   * `freight_list_usd` are written from ONE value at seal time, so printing
   * the parts hands the customer our list price and lets them subtract the
   * discount we were willing to give.
   */
  // Round 112 — the sheet's furniture. Descriptors only: nothing here is a
  // price, and the goods table prints no money per row (#781).
  sheetDocNo: { uz: 'Hujjat', ru: 'Документ', en: 'Document' },
  sheetDate: { uz: 'Sana', ru: 'Дата', en: 'Date' },
  sheetClient: { uz: 'Mijoz', ru: 'Клиент', en: 'Client' },
  sheetClientCode: { uz: 'Mijoz kodi', ru: 'Код клиента', en: 'Client code' },
  sheetPhone: { uz: 'Telefon', ru: 'Телефон', en: 'Phone' },
  sheetGoods: { uz: 'Tovarlar', ru: 'Товары', en: 'Goods' },
  sheetColNo: { uz: '№', ru: '№', en: '#' },
  sheetColGoods: { uz: 'Tovar', ru: 'Наименование', en: 'Description' },
  sheetColQty: { uz: 'Soni', ru: 'Кол-во', en: 'Qty' },
  sheetColKg: { uz: 'kg', ru: 'кг', en: 'kg' },
  sheetColM3: { uz: 'm³', ru: 'м³', en: 'm³' },
  // The goods table's units (2026-10-09, judge MR-6) — the SAME keys as the
  // screen's `calc.units`, so the customer's sheet prints «120 m²» / «40
  // juft» in their words and never a storage spelling, and a count is
  // printed as pieces, never glued to the seller's «kg».
  unitDona: { uz: 'dona', ru: 'шт', en: 'pcs' },
  unitKg: { uz: 'kg', ru: 'кг', en: 'kg' },
  unitKgNet: { uz: 'Sof og‘irlik (netto), kg', ru: 'Вес нетто, кг', en: 'Net weight, kg' },
  unitM3: { uz: 'm³', ru: 'м³', en: 'm³' },
  unitM2: { uz: 'm²', ru: 'м²', en: 'm²' },
  unitJuft: { uz: 'juft', ru: 'пар', en: 'pairs' },
  unitLitr: { uz: 'litr', ru: 'л', en: 'l' },
  unitSm3: { uz: 'sm³', ru: 'см³', en: 'cm³' },
  unitThousandDona: { uz: '1000 dona', ru: 'тыс. шт', en: '1000 pcs' },
  sheetGoodsTotal: { uz: 'Jami', ru: 'Итого по товарам', en: 'Goods total' },
  sheetManager: { uz: 'Sizning menejeringiz', ru: 'Ваш менеджер', en: 'Your manager' },
  sheetSignature: { uz: 'Imzo', ru: 'Подпись', en: 'Signature' },
  sheetPage: { uz: 'Sahifa', ru: 'Стр.', en: 'Page' },
  offerTitle: { uz: 'Narx taklifi', ru: 'Коммерческое предложение', en: 'Price offer' },
  offerTotal: { uz: 'Umumiy narx', ru: 'Итого', en: 'Total' },
  offerPerM3: { uz: '1 kub uchun', ru: 'за 1 куб', en: 'per m3' },
  offerPerKg: { uz: '1 kg uchun', ru: 'за 1 кг', en: 'per kg' },
  offerVolume: { uz: 'Hajmi', ru: 'Объём', en: 'Volume' },
  offerWeight: { uz: 'Og‘irligi', ru: 'Вес', en: 'Weight' },
  offerRoute: { uz: 'Yo‘nalish', ru: 'Маршрут', en: 'Route' },
  offerIncludes: { uz: 'Narxga kiradi', ru: 'В стоимость входит', en: 'Included' },
  offerValidUntil: { uz: 'Taklif amal qiladi', ru: 'Предложение действует до', en: 'Offer valid until' },
  offerSecFreight: { uz: 'yetkazib berish', ru: 'доставка', en: 'delivery' },
  offerSecCustoms: { uz: 'rasmiylashtirish', ru: 'таможенное оформление', en: 'customs clearance' },
  offerSecAll: {
    uz: 'yetkazib berish va rasmiylashtirish',
    ru: 'доставка и таможенное оформление',
    en: 'delivery and customs clearance',
  },
  offerFooter: {
    uz: 'Savollaringiz bo‘lsa — yozing.',
    ru: 'Если есть вопросы — напишите.',
    en: 'If you have any questions, just write.',
  },
} satisfies Record<string, Record<ClientLocale, string>>;

export type ClientLabels = { [K in keyof typeof DICT]: string };

/** Is this a language the cabinet speaks? */
/**
 * How each ledger kind a CUSTOMER sees reads — the label and the sign — ONE
 * table for the Mini App and the bot's «💰 Balans» (they had two ternaries
 * that read every unknown kind as «to'lov», so a compensation would have
 * printed as a payment in the bot and as an unsigned charge in the app).
 * `+` exactly when the row lowers what he owes. Platform cannot import the
 * ledger's rules (wms), so a unit test holds this to them: the keys are the
 * kinds the lenta shows, and `+` iff that kind's balance sign is −1.
 */
export const TX_VIEW = {
  charge: { label: 'charged', sign: '' },
  payment: { label: 'paid', sign: '+' },
  refund: { label: 'refunded', sign: '' },
  compensation: { label: 'compensated', sign: '+' },
} as const satisfies Record<string, { label: keyof typeof DICT; sign: '' | '+' }>;

/** The label and sign of a ledger row for a customer; null = a kind he is not shown. */
export function txView(type: string, labels: ClientLabels): { text: string; sign: '' | '+' } | null {
  const view = (TX_VIEW as Record<string, { label: keyof typeof DICT; sign: '' | '+' }>)[type];
  return view ? { text: labels[view.label], sign: view.sign } : null;
}

export function isClientLocale(value: unknown): value is ClientLocale {
  return typeof value === 'string' && (CLIENT_LOCALES as readonly string[]).includes(value);
}

/**
 * Telegram's `language_code` is an IETF tag — `ru`, `en-GB`, `uz-Latn`. Take
 * the primary subtag and keep it only if the cabinet speaks it. Used to SEED
 * a client's language the first time, never to override a choice they made.
 */
export function localeFromTelegram(languageCode?: string | null): ClientLocale | null {
  const primary = (languageCode ?? '').split('-')[0]?.toLowerCase();
  return isClientLocale(primary) ? primary : null;
}

/** Wording in the client's own language; anything unknown falls back. */
export function clientLabels(locale?: string | null): ClientLabels {
  const key = isClientLocale(locale) ? locale : fallback(locale);
  return Object.fromEntries(
    Object.entries(DICT).map(([name, values]) => [name, values[key]]),
  ) as ClientLabels;
}

/**
 * The unit words in the client's language, shaped like the kernel's
 * `UnitWords` (calc/units.ts) — platform cannot import wms, so the shape is
 * spelt here and the offer sheet hands it to `countText`/`unitLabel`.
 */
export function clientUnitWords(labels: ClientLabels): {
  dona: string;
  kg: string;
  kgNet: string;
  m3: string;
  m2: string;
  juft: string;
  litr: string;
  sm3: string;
  thousandDona: string;
} {
  return {
    dona: labels.unitDona,
    kg: labels.unitKg,
    kgNet: labels.unitKgNet,
    m3: labels.unitM3,
    m2: labels.unitM2,
    juft: labels.unitJuft,
    litr: labels.unitLitr,
    sm3: labels.unitSm3,
    thousandDona: labels.unitThousandDona,
  };
}

function fallback(locale?: string | null): ClientLocale {
  // A client whose Telegram is Chinese still gets a sentence, in the language
  // the office actually writes to customers in.
  if (locale === 'zh-CN') return 'ru';
  return (DEFAULT_LOCALE as Locale) === 'ru' ? 'ru' : 'uz';
}

/**
 * Every translation of the three menu buttons, in every language.
 *
 * The button labels ARE the bot's router (`bot.hears(BTN_CARGO)`), so the
 * moment they became translatable the matcher had to widen with them — a
 * client who switches to Russian taps «📦 Мои грузы» and the handler listening
 * for «📦 Yuklarim» never fires, leaving a cabinet whose buttons do nothing.
 * No test would have caught it: nothing in the suite asserts a cabinet string.
 *
 * Deriving the matcher from the same dictionary means adding a language
 * cannot forget to add its buttons.
 */
export function allLabelVariants(
  key: 'btnCargo' | 'btnBalance' | 'btnHistory' | 'btnLanguage' | 'btnManager',
): string[] {
  return CLIENT_LOCALES.map((locale) => DICT[key][locale]);
}

/** A history line's sentence, in the client's language. */
export function journeyLabel(key: string, labels: ClientLabels): string {
  const k = `jrn${key.charAt(0).toUpperCase()}${key.slice(1)}` as keyof ClientLabels;
  return (labels[k] as string | undefined) ?? key;
}

/** The rung's sentence, in the client's language. */
export function stageLabel(stage: string, labels: ClientLabels): string {
  const key = `stg${stage.charAt(0).toUpperCase()}${stage.slice(1)}` as keyof ClientLabels;
  return (labels[key] as string | undefined) ?? stage;
}

/**
 * «24.09.2026» — one day, in Tashkent, WITH the year.
 *
 * `formatEtaRange` drops the year because an estimate is always days away; a
 * history reaching three months back crosses New Year, and «03.01» under
 * «28.12» reads as a list out of order. Numeric for the same reason as below:
 * Chromium has no Uzbek month names.
 */
export function formatDay(iso: string | Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Tashkent',
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}.${get('month')}.${get('year')}`;
}

/**
 * «14.08 – 16.08» — the estimated arrival, as two dates and never one.
 *
 * The schedule itself is a range, and printing its midpoint turns an estimate
 * into a promise the office then has to explain. Same day at both ends prints
 * once.
 *
 * NUMERIC on purpose, and this was found by looking rather than by a test:
 * `Intl` with a month NAME renders Uzbek as «M08 14» — Chromium ships no
 * Uzbek month names and falls back to a machine format — which is the main
 * language this app's customers read. dd.MM needs no locale data at all, is
 * the same in all three languages, and is the house convention every printed
 * document here already uses.
 *
 * The zone is Tashkent, so a truck landing at 02:00 local is not announced for
 * the day before.
 */
export function formatEtaRange(fromIso: string, toIso: string, _locale?: string | null): string {
  const day = (iso: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: '2-digit',
      timeZone: 'Asia/Tashkent',
    }).formatToParts(new Date(iso));
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${get('day')}.${get('month')}`;
  };
  const from = day(fromIso);
  const to = day(toIso);
  return from === to ? from : `${from} – ${to}`;
}

/**
 * «{name}» and «{n}» filled in a label. A key the caller did not pass stays
 * as it is written — visible in review, never an «undefined» on a phone.
 */
export function fillLabel(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in vars ? String(vars[key]) : whole,
  );
}

/**
 * The same, for a message BODY sent as HTML: the template and every value are
 * escaped, so a customer named «A&B <shop>» cannot become markup. Buttons and
 * toasts are not HTML and take `fillLabel` — one helper for both would be
 * wrong one way or the other (judge PRIV-14).
 */
export function fillHtml(template: string, vars: Record<string, string | number>): string {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc(template).replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in vars ? esc(String(vars[key])) : whole,
  );
}

/**
 * «1 коробка / 3 коробки / 12 коробок», «1 box / 2 boxes», «5 quti».
 *
 * `Intl.PluralRules` knows the three languages' rules (Russian has three
 * forms and counts 21 as «one»), so nothing here restates them. Rules are
 * asked of the resolved client language, never the raw tag.
 *
 * GUARDED (round C review, MA-3): this now runs inside the Mini App, and a
 * WebView older than Safari 13 has no `Intl.PluralRules` — the constructor
 * would throw mid-render and a customer's cabinet would be a blank page. The
 * fallback states the Russian rule by hand only for that phone.
 */
function pluralCategory(n: number, key: ClientLocale): string {
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function') {
      return new Intl.PluralRules(key).select(n);
    }
  } catch {
    // An engine that has the constructor and not the language: the hand rule.
  }
  const whole = Math.abs(Math.trunc(n));
  if (key !== 'ru') return whole === 1 ? 'one' : 'other';
  const ten = whole % 10;
  const hundred = whole % 100;
  if (ten === 1 && hundred !== 11) return 'one';
  if (ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14)) return 'few';
  return 'many';
}

export function boxWord(n: number, locale?: string | null): string {
  const key = isClientLocale(locale) ? locale : fallback(locale);
  const category = pluralCategory(n, key);
  const form = category === 'one' ? 'boxOne' : category === 'few' ? 'boxFew' : 'boxMany';
  return DICT[form][key];
}
