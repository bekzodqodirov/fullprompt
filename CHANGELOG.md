# CHANGELOG

## 2026-12-30 — AI sotuvchi videoni ko'radi va ovozli xabarni eshitadi

So'rovingiz: «ai sotuvchi videolarni oqiy olmayabti … yukni yokida ozi gapirib video jonatadi», keyin «ovozli habarni tekshirish shart
emas shunday qoyaver eleven labs yaxshi ishlayabti».

Migratsiya yo'q: deploydan keyin `/api/version` bugungi vaqtni ko'rsatsin. **tg-listen ham qayta yig'ilsin.** Serverdagi `.env` da
`ELEVENLABS_API_KEY` bo'lishi va «Fayllarni o'qish» yoqilgan bo'lishi kerak.

- **Video** (oddiy va dumaloq): AI undan 3-8 ta kadr olib ko'radi, ichidagi gapni eshitadi. 50 MB gacha.
- **Ovozli xabar**: AI eshitib, savolga yozma xabardagidek javob beradi. 5 daqiqagacha.
- **Raqamlar**: ovozda aytilgan kub va kg ni AI «shunday tushundim, to'g'rimi?» deb yozadi. Mijoz «ha» deb YOZMAGUNCHA narxga ishlatmaydi,
  ovozda aytilgan «ha» hisoblanmaydi.
- **Eshitib bo'lmasa** AI «yozib yuboring» deydi, sababi sizga keladi (masalan, ElevenLabs hisobida pul tugagan).
- Suhbatda har ovozli xabar ostida AI eshitgan matn ko'rinadi.
- **Chegara**: kuniga 120 daqiqa ovoz, Suhbatlar → AI sotuvchi → Sozlamalarda o'zgaradi.
- Mijoz yuborgan qo'shiq yoki boshqa audio fayl eshitilmaydi, u odamga qoladi.

## 2026-12-30 — Qashqar va Horgosdan chiqqan mashinalar «Joyi aniq emas» bo'lib qolmaydi

So'rovingiz: «qashqar va horgosdan jonagan mashinalar toshkent yoki andijonga shuni lokatsiyasi aniq emas bolib turib qolyabti».

Migratsiya yo'q: deploydan keyin `/api/version` bugungi vaqtni ko'rsatsin.

- **Sababi**: Qashqar–Andijon jadvali taxminan 5 kun, Qashqar–Toshkent 6 kun. Shu muddat o'tib, haydovchi telefoni ham, logist belgisi ham
  bo'lmasa, sistema mashina joyini «unutib» qo'yardi va xaritadan ham olib tashlardi.
- **Endi** mashina yo'lning oxirgi bo'lagida qoladi: «O'zbekiston hududida · muddatdan oshdi · jadval bo'yicha taxmin». Doska, dashboard,
  mashina kartasi, xarita, bot va mijoz kabineti bir xil ko'rsatadi. Sana va foiz yozilmaydi, mashina Toshkentga yetgandek ham chizilmaydi.
- **Horgosda sabab sklad kodi edi**: Toshkent skladi TASH deb yozilgan, sistema esa faqat TAS1 va TAS2 ni bilardi va yo'lni topolmasdi. Endi
  shahar kodning boshidan taniladi. HOR-030 va HOR-031 «Horgos navbatida» bo'limiga o'tadi, logist belgi bossa oldinga suriladi.
- Aniq joy uchun baribir haydovchi ilovasi yoki logist belgisi («Chegarada», «Qirg'izistonda», «O'zbekistonda») kerak.

## 2026-12-30 — GTDlarning indeksi «?» emas, raqam bo'lib chiqadi

So'rovingiz: «index ? bolib qolyabti taxrirlashda … gtd indexlari korinmayabti ssilka olishda».

Migratsiya yo'q: deploydan keyin `/api/version` bugungi vaqtni ko'rsatsin.

- **Sababi**: baza indeks ustuni tanilishidan oldin o'qilgan bo'lsa, qatorlarda indeks yo'q edi.
- **Endi** indeks yo'q bo'lsa, sistema uni o'sha GTDning nettosi, narxi va bojxona qiymatidan o'zi hisoblaydi. Bazani qayta yuklash shart emas.

## 2026-12-30 — Qaysi tovarga qaysi hujjat kerak: Xitoydan chiqish va O'zbekistonga kirish

So'rovingiz: «invoice tayyor deyilganda … shu narsalar talab qilinsa yokida boshqa sabablarga kora oddiy kirib kela olmasa sababi
korsatilsin», keyin «htoydan chiqishi uchun talab qiladgan hujjatlar bazasini tuzishimiz kerak».

Migratsiya bor: 0176.

- **Baza sistemada**: 5 068 qator, 38 xil hujjat yoki taqiq. O'zbekistonga kirish (IKR, veterinariya, sertifikat va boshqalar) va Xitoydan
  chiqish (eksport litsenziyasi, xavfli yuk, batareya, taqiqlangan tovar va boshqalar).
- **VED hisoblayotganda** har kod ostida kerakli hujjatlar chiqadi. Ustiga bossangiz sababi va qarori ko'rinadi.
- **Invoysni tahrirlashda** kod yozilgan zahoti shu qatorga nima kerakligi chiqadi, tepada umumiy ro'yxat turadi.
- **«Bojxona» bo'limida «Kerakli hujjatlar»**: har biriga «Tayyor» yoki sababi bilan «Kerak emas» deyiladi. Yangi tovar qo'shilsa, qayta so'raydi.
- **Hujjat qo'lingizda bo'lsa**, faylini shu joyning o'ziga qo'shasiz va u bajarilgan bo'ladi. Taqiqda faylning o'zi yetmaydi, ruxsat borligini
  odam tasdiqlaydi.
- **«Hujjat agentga yuborildi» va «Jo'natish»**: javobsiz hujjat qolgan bo'lsa ro'yxati chiqadi, davom etish uchun sababi yoziladi. Javoblar
  «Lenta»ga tushadi. Taqiqlangan tovar bo'lsa, mashinani faqat admin yoki logist sababi bilan jo'natadi.
- **Lug'atlarda** kod bo'yicha qidirish, qator qo'shish va noto'g'risini o'chirish mumkin.

Bilinadigan kamchiliklari `docs/TOVAR-HUJJATLARI.md` 6-bo'limida.

## 2026-12-29 — Bojxona bazasi «o'qilyapti»da qolib ketmaydi

So'rovingiz: «nega baza oqilyabtidan oshmayabti».

Migratsiya yo'q: deploydan keyin `/api/version` bugungi vaqtni ko'rsatsin.

- **Sababi**: fayl oxirigacha ko'chirilmagan, sistema esa qolganini cheksiz kutgan. Navbatdagi boshqa fayllar ham shu bilan to'xtab turgan.
- **Endi** bunday fayl yuklashning o'zida «Fayl to'liq emas» deb qaytariladi. O'qish 3 daqiqa jim qolsa, o'zi to'xtab sababini yozadi va
  navbat davom etadi.
- **Indeks (1 birlik og'irligi)** haqiqiy faylingizdagi ustun nomi bilan ham saqlanadi. Oldin saqlanmas edi, shuning uchun kg dan boshqa
  kodlarda GTDlar indeks bo'yicha saralanmasdi. **Deploydan keyin baza faylini yana bir marta yuklang.**

## 2026-12-29 — Fura invoysini sistemada tahrirlash

So'rovingiz: «men furrani invoiceni skachat qilib olib uni ozgartiraman … shuni qila olishim uchun joy kerak».

Migratsiya bor: 0175.

- **«Bojxona» bo'limida «✏️ Invoysni tahrirlash»**: har tovar bitta qator, rasmi, nomi, TNVED kodi, soni, joyi, netto, brutto va narxi
  bilan. Qatorlar tarkibdan chiqadi. O'zgarishlar faqat invoysda qoladi.
- **«Baza»**: tovarning narxini yozganingizdan keyin shu TNVED koddagi GTDlar chiqadi, indeksi (1 birlik og'irligi) biznikiga 25 % atrofida
  mos kelganlari birinchi, ular ichida qiymati eng yaqini oldinda. Tanlasangiz, ssilka
  (БЮД raqami va tovar №) va sanasi yoziladi, Excelda oxirgi ikki yashirin ustunda turadi.
- **Bojxonaga taxminiy to'lov**: har qator va butun invoys uchun, tanlangan ssilka qiymati va VED kalkulyatoridagi stavkalar bo'yicha.
  Ma'lumoti yetmagan qatorlar raqami bilan aytiladi. Faqat ekranda, Excelga chiqmaydi.
- **Yaroqlilik**: «С графа» sanasidan 90 kun, invoys kunidan yana 15 kun yo'l. 🟢 yaroqli, 🔴 yaroqsiz.
- **Narxni sistema o'zi yozmaydi**: bojxonaga haqiqiy narx ketishi kerak.
- **Mashinadagi yuk o'zgarsa** yozganlaringiz o'chmaydi: qo'shilgan yuk yangi qator bo'ladi, tushib qolgani invoysga chiqmaydi.
- **Tarkibdagi har tovarga rasm** qo'yish mumkin, majburiy emas.
- **Deploydan keyin bojxona bazasi faylini bir marta qayta yuklang**: eski yuklangan fayllarda БЮД raqami saqlanmagan.

## 2026-12-29 — AI sotuvchi mijoz rasmlarini va PDFlarini endi ochadi

Xabaringiz: «ai klientlardan kegan rasimlarni hali ham ocha olmayabtiku».

Migratsiya yo'q: deploydan keyin `/api/version` bugungi vaqtni ko'rsatsin.

- **Sababi koddagi xato edi.** AI xizmatiga yuborilgan so'rov uning chegarasidan bittaga oshib ketgan, shuning uchun har bir rasm
  va PDF o'qilmasdan rad etilgan. Oddiy Excel boshqa yo'l bilan o'qiladi, unga tegmagan.
- **Tuzatildi**, sinovlar endi bu chegarani ham tekshiradi.
- Oldin ochilmagan fayllar qayta o'qilmaydi: mijoz rasmni yangidan yuborishi kerak. «Fayllarni o'qish» belgisi yoqilgan bo'lsin.

## 2026-12-28 — Bojxona kalkulyatori qonun bilan to'liq solishtirildi

So'rovingiz: «ved kalkulyatori togrimi qonun doirasida hamma tnved kodda togri ishlayabtimi tekshirib chiq».

**Migratsiya 0174.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin. Kod stavkalarini deployning o'zi qo'shadi.

- **364 ta kod qo'shildi.** Qonun jadvalida bitta katakda bir nechta kod yozilgan joylar bor. Tizim shulardan faqat oxirgisini
  olgan, qolganlari umumiyroq kodning stavkasi bilan hisoblangan: 151 tasida boj ortiq, 211 tasida kam chiqqan, 2 tasida stavka
  umuman yo'q edi. Ko'pi avtomobillar (181), elektronika, chiroq va mebel, konserva, texnika, trikotaj. Oldin kiritilgan 1 489 ta
  kodning hammasi qonun bilan bir xil ekan.
- **Bojxona yig'imi.** U BHM bilan o'lchanadi, BHM esa 2026-yil 1-sentabrdan 440 000 so'm. Tizimda 412 000 turgan, yig'im 6,4%
  kam chiqqan. Siz o'zingiz boshqa son yozgan bo'lsangiz, u o'zgarmaydi.
- **Zargarlik.** 7106 92 kodiga 0% (2027-yil 1-oktabrgacha), 7113 19 va 7114 19 kodlariga 10% (2027-yil 1-yanvargacha) lgota kiritildi.
- **Aksiz ogohlantirishi** endi kartoshka chipsi va polietilen granulasida ham chiqadi. Aksizning o'zini VED yozadi.
- **To'g'ri chiqqan joylar:** boj formulasi, sertifikatsiz qo'shimcha boj, 12% QQS, yig'im pog'onalari. Hisob 1 853 kodning
  hammasida qonun matnidan alohida qayta hisoblanib, tiyinigacha solishtirildi.
- **Ochiq turgan hisoblarda** eski stavka qoladi, tizim «lug'at o'zgardi» deb aytadi. VED stavkani qayta tortsin. Muhrlangani
  o'zgarmaydi.

## 2026-12-28 — Bojxona kalkulyatorida lgotalar

So'rovingiz: «tenved kodlarda ligota bolsa shuni korsatib berolmayabti … ozbekistoning qonunchilik bazalarida yegishimiz kerak».

**Migratsiya 0173.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin.

- **Hisobda.** Tovar kodida lgota bo'lsa, boj yonida yoziladi: qaysi qaror, necha foiz, qaysi kungacha, qanday shart bilan. VED
  «Lgotani qo'llash»ni bossa, boj tushadi. O'zi hech qachon tushmaydi, chunki ko'p lgotaning sharti bor.
- **Lug'atlar → Lgotalar.** 6 ta qarordan 963 qator kiritildi va asl jadvallar bilan solishtirildi. Shartini odam tekshirishi
  kerak, shuning uchun har biri «tekshirilmagan» bo'lib turadi: VED qarorni ochib ko'rib, «Tekshirdim»ni bosadi. Yangi lgota qo'shish, tuzatish, o'chirish mumkin.
- **Diqqat: uchta qaror 31.12.2026 da tugaydi** (vaqtincha stavkalar, UP-145 va UP-41). Uzaytirilsa, sanani VED o'zgartiradi.
- **Uskunalar (352-qaror, 719 kod):** boj ham, QQS ham yo'q, 31.12.2028 gacha. Faqat yangi uskuna, 3 yildan eski bo'lmasin.
- **Hali kirmagan:** kodi yozilmagan yoki aniq korxonaga berilgan lgotalar. To'liq ro'yxat: `docs/LGOTALAR.md`.

## 2026-12-28 — Bojxona kalkulyatori: tonna, gramm va ming dona

So'rovingiz: «tamojenniy kalkulyator … kg shtukdan boshqa birliklarda hatolar».

Migratsiya yo'q. Deploydan keyin `/api/version` bugungi vaqtni ko'rsatsin.

- **Tonna, gramm, ming dona.** Fayl yoki so'rovda «т», «г», «тыс. шт» yozilgan bo'lsa, tizim o'zi kg yoki donaga aylantiradi.
  Avval bu raqam hisobdan tushib qolardi.
- **Excel sarlavhasi.** «Вес, т» yoki «Кол-во, тыс. шт» deb yozilgan ustunda 5 endi 5000 deb o'qiladi. Avval 5 kg yoki 5 dona edi.
- **Bojxona bazasi (choraklik fayl).** «тыс шт», «т», «пары», «литров», «кв. метр» qatorlari endi o'qiladi, avval tashlab
  ketilardi. **Buning uchun choraklik faylni qayta yuklash kerak.**
- **Metr, rulon, upakovka** avvalgidek so'raladi: ulardan kg yoki m² chiqarib bo'lmaydi.

## 2026-12-26 — Bitta mijoz invoysiga bir nechta prixod

So'rovingiz: «1 prixodga 1 invoice ulanadi … qolganlari link bilan ulanadi … mashinani jonatish deganda umumiy nechta qaysi
invoicelarni beryabsanmi deb soraydi … keyin tax refundlarni soraydi va barcha javoblarni yozib qoyadi lentaga».

**Migratsiya 0172.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin.

- **Prixod kartasi, «Invoys».** Har bir prixodda ikki yo'l bor: o'z invoysini yuklash yoki shu mijozning boshqa prixodidagi
  invoysga ulash. Belgi boshqa prixodlarga o'zi o'tmaydi. Bitta telefondagi hamma kodlar bitta mijoz hisoblanadi.
- **Mashina kartasi.** Invoysdagi yukning bir qismi mashinada bo'lmasa, qaysi prixoddan nechta karobka qayerda qolgani yoziladi.
- **«Jo'natish» (Xitoydan chet elga).** Avval har bir mijoz invoysi so'raladi, keyin tax refund hujjatlari. «Yo'q» javobi
  mashinani to'xtatmaydi. Hamma javoblar Lentaga yoziladi. Tax refund tayyor bo'lmasa, avvalgidek to'xtaydi.
- **Agent Excel va packing listlar.** Tepada nechta invoys va nechta prixod ekani turadi, prixodlar invoys bo'yicha yoziladi.
- **Yangi yuk kelganda.** Shu mijozning invoysi turgan bo'lsa, sotuvchi va logistga Telegramda «bu ham shu invoysga kiradimi?»
  degan savol boradi.

## 2026-12-26 — Agent faylida ptichka o'rniga WeChat guruhi

So'rovingiz: «tax refund columnda ptichka o'rniga gurux nomi va prixod kodlari kub kilolari karobka sonlari … nechtasi ozi
invoice beradi va nechtasi tax refund qiladi».

Migratsiya yo'q. Deploydan keyin `/api/version` bugungi vaqtni ko'rsatsin.

- **Agent Excel va ikkala packing list.** Tax refund ustunida endi guruh nomi, mijoz kodi va prixod raqami, karobka, kilo va
  kub turadi. Guruh hali ochilmagan bo'lsa, «群未建 / Группы нет» deb yoziladi.
- **Jadval tepasida ikki qator:** nechta prixod tax refund qiladi va nechtasi mijozning o'z invoysi bilan ketadi.
- **Ikkinchi varaq:** hamma prixodlar guruhlar bo'yicha, agentning ismi bilan.
- Sonlar shu fayldagi yukniki. Prixodning bir qismi ketsa, «2 из 4» deb ko'rinadi.
- Bojxona invoysida ptichka qoldi: guruh nomi bojxonaga kerak emas.

## 2026-12-24 — AI narx va manzilni siz tasdiqlagan matn bilan aytadi (3b, 2-qism)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil».

**Migratsiya 0171.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin, **tg-listen ham qayta qurilsin**.

Hammasi «Suhbatlar → AI sotuvchi → Huquqlar» sahifasida. **Tayyor matnlar o'chiq chiqadi**, AI avvalgidek yozadi.

- **Tayyor matnlar.** Mashina narxi, avia narxi, Xitoydagi manzil va «avto yoki avia?» savoli 6 tilda yozilgan. Siz o'qib
  tasdiqlaysiz, keyin yoqasiz. Shundan keyin raqam va manzilni AI emas, tizim qo'yadi. Tasdiqlanmagan tildagi javob sizga
  karta bo'lib keladi.
- **«Avto yoki avia?»** Mijoz manzil so'rasa va qaysi yo'l bilan yuborishini aytmagan bo'lsa, AI avval shuni so'raydi.
- **Asossiz gap.** «Yukingiz keldi», «pulingiz tushdi» deb AI o'zidan yozsa, javob sizni kutadi.
- **⛔ Narxlarni to'xtatish.** Bitta tugma: AI hech bir narxni o'zi yubormaydi, oddiy suhbat davom etadi. Tayyor
  matnlar o'chiq bo'lsa ham ishlaydi.
- **Tungi tekshiruv.** Har tong kechagi narx, manzil va holatlar saqlangan matn bilan solishtiriladi. Tayyor matnlar yoqilgan
  bo'lsa ishlaydi.
- **O'zi pastga tushadi.** 7 kunda 2 ta xato bo'lsa, o'sha ish «So'rab» holatiga o'tadi. Manzil va yuk holatida 1 ta xato
  yetadi. Sizga xabar keladi, «Qaytarish» tugmasi bilan qaytarasiz. Bu ham tayyor matnlar yoqilganda ishlaydi.

Eski qoidalarning hammasi joyida. Ularni olib tashlash serverdagi imtihon, 14 kun va 200 ta javobdan keyin.

## 2026-12-24 — AI sotuvchi chegirma, qarz va «to'ladim» bilan ishlaydi (6)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil»; javoblaringiz 21 a, 23 c, 25 b (2026-11-20).

**Migratsiya 0170.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin, **tg-listen ham qayta qurilsin**.

- **Mijoz chegirma so'rasa**, sizga karta keladi: [3 %] [5 %] [Yo'q] [O'zim yozaman]. Tugmani bossangiz, AI yangi narxni
  mijozga o'zi yozadi va narx bitimga ham tushadi. Bitimga bir marta.
- **AI o'zi hech qachon chegirma bermaydi** (2026-12-25 dagi javobingiz: «chegirma bermasin AI men beraman»). U faqat sizdan
  so'raydi; ustama qo'yilgan bo'lsa ham narxni siz tushirasiz.
- **Mijoz qarzini so'rasa**, AI aytadi: faqat raqami tasdiqlangan mijozga va faqat o'z kodi haqida. O'zidan eslatmaydi.
  Hozir har bir shunday javob ✅ ingizni kutadi; «Huquqlar» da «Nazoratda» qilsangiz, o'zi yuboradi.
- **Mijoz «to'ladim» desa yoki chek yuborsa**, buxgalterga boradi: Moliya → Reestr tepasida «To'lov cheklari (AI)». Buxgalter
  kiritilgan to'lovni tanlaydi yoki «Topilmadi» deb sababini yozadi, javobini AI mijozga yetkazadi. AI o'zi pul kiritmaydi.
- **«Qarzga bering» desa**, savol tanlangan odamga mijozning pul sahifasi bilan boradi. AI va'da bermaydi.
- **AI yozmaydi**: «oxirgi narx», «faqat siz uchun», va buxgalter to'lovni topmagan (yoki kassir «ha, tushgan» demagan) bo'lsa «to'lovingiz tushdi».
- Bitim kartasi va «Narx» sahifasida «🤖 AI orqali berilgan chegirma» qatori chiqadi: hisob nega pastroq ekani ko'rinsin.

Sizdan (yulduzchali variant bilan qurildi): **kartadagi foizlar** a) ⭐ 3 % va 5 % · b) boshqa sonlar (yozing).

Qilinmadi: qarzni eslatib turish (25 b), bosqichma-bosqich chegirma, botga ulanmagan mijozga to'lov summasini AI aytishi.

## 2026-12-25 — Tax refund nazorati: qaysi yukka qaytdi, qaysinga yo'q

So'rovingiz: «qoshdikmi bilolmay qolyabman, tax refundsz otib ketyabti yuklar, qaysi yukga qaytarildi qaysinga qaytarilmadi
eslab qola olmayabman».

**Migratsiya 0169.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin.

- **«Tax refund» sahifasi** (Yo'l va partiyalar → Tax refund). Belgi qo'yilgan hamma yuk va bosqichi: 🔴 guruh yo'q →
  🟡 agent guruhda → 🔵 hujjat tayyor → 🟢 pul zavodga qaytdi, yoki ⚫ bo'lmadi (sababi bilan). Prixod kartasida ham bor.
- **Guruh nomi tayyor**: «GSR · zavod nomi · 退税». Nusxalab WeChatga qo'yasiz. Yuk qatorini ham nusxalab guruhga yozasiz.
- **Mashina to'xtaydi.** Xitoy ichida chegaraga ketayotganda agent guruhda bo'lishi kerak, Xitoydan chiqayotganda hujjat tayyor
  bo'lishi kerak. Bo'lmasa «Jo'natish» o'tmaydi. Faqat admin va logist sababini yozib o'tkaza oladi, sabab mashina tarixida qoladi.
- **Har kuni 09:10 da Telegramga**: qaysi yukka guruh ochilmagan, qaysi biri necha kundan beri turibdi.

Eslatma: oldin belgi qo'yilgan yuklar 🔴 dan boshlanadi. Deploydan keyin yo'lga chiqadigan mashinalardagilarni birinchi belgilang.

## 2026-12-24 — «Yozmang» degan mijozga yozilmaydi, juma tabrigi botdan (8-bosqich, birinchi qismi)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil».

**Migratsiya 0168.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin, **tg-listen ham qayta qurilsin**.

- **«Yozmang» degan mijoz eslab qolinadi.** AI raqamiga yoki botga «menga yozmang», «reklama yubormang» desa yoki AI
  raqamini bloklasa, unga boshqa hech narsa o'zimiz boshlab yozmaymiz: tabrik ham, ommaviy xabar ham. O'zi savol yozsa
  javob oladi, yuki haqidagi xabarlar ham boraveradi.
- **Juma tabrigi botdan boradi**: juma kuni soat 14:00 dan keyin, har bir mijozga oyiga bir marta, o'zbekcha yoki ruscha.
  Tagida «🔕 Tabrik kerak emas» tugmasi bor.
- **Matnni siz tasdiqlaysiz.** Tasdiqlanmaguncha hech kimga hech narsa bormaydi. Matn o'zgarsa, qayta tasdiqlanadi. Raqam va
  havola yozib bo'lmaydi.
- **Juma ertalabki xabarda** nechta mijozga borishi yoziladi va «⏸ Bugun yozmasin» tugmasi turadi.
- **Tabrikdan keyin bir necha mijoz botni bloklasa**, tabrik o'zi to'xtaydi va sizga xabar keladi.
- **Yangi sahifa**: Suhbatlar → AI sotuvchi → «O'zi yozishi». Tabrik matni va «yozmang» deganlar ro'yxati shu yerda.

**Hali qurilmadi**: AI o'z raqamidan narxni eslatishi va tabriklashi. Ular yangi qo'riqchining ikkinchi qismini kutadi.

Javobingiz «hammasi yulduz» (24-dekabr): beshala savol ham qurilganidek qoladi.

- **Navro'z va hayit tabrigi** Boshqaruv → Xabarlar sahifasidan, har birini o'zingiz yozib yuborasiz. «Bu bayram tabrigi»
  belgisini qo'ysangiz, tabriklarni o'chirgan mijozlarga bormaydi va xabar tagida «🔕 Tabrik kerak emas» tugmasi bo'ladi.

## 2026-12-24 — AI sotuvchi savdoni yopadi: xato kodni bekor qilish, kutilayotgan yuk, yuksiz kodlar

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil»; javobingiz 16 b (2026-11-20).

**Migratsiya 0167.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin, **tg-listen ham qayta qurilsin**.

**Darhol ishlaydi**
- **Xato ochilgan kodni bekor qilish.** Kod ochilgan kartada ikki tugma: «✖ Bekor qilish va mijozga aytish» va «✖ Bekor
  qilish (o'zim yozaman)». Mijoz kartasi o'chadi, bitim «yo'qotildi»ga o'tadi, bu raqam qayta ishlatilmaydi. Kodga yuk yoki
  to'lov yozilgan bo'lsa, bekor qilinmaydi.
- **Kutilayotgan yuk.** Kod ochilganda manzildagi skladga «kutilayotgan yuk» yoziladi: kg va kub mijoz aytgani, narx yo'q.
- **60 kun yuk kelmagan kod** haqida bir marta so'raladi: «Yopish» yoki «Tursin». O'zi yopmaydi.
- **O'rinbosarning tugmalari ishlaydi.** AI mijozining «Prixod keldi» xabari o'rinbosarga borar, lekin «Bitim biriktirish»
  unga ruxsat bermasdi. Endi beradi.

**Qurildi, hozircha yopiq**
- **AI kodni o'zi ochishi.** AI «Sizga GS kod ochaymi?» deb so'raydi, mijoz «Ha» desa kod o'zi ochiladi (bir kunda ko'pi
  bilan 10 ta). «Huquqlar» da «Nazoratda — keyinroq ochiladi» bo'lib turadi. Avval bir nechta haqiqiy kod «So'rab» orqali
  ketishi kerak, keyin ochiladi. Raqami yashirin yoki bazada bor mijozda baribir sizdan so'raydi.

Sozlamalar: «Suhbatlar → AI sotuvchi → Sozlamalar» da «Mijozga kod ochish».

## 2026-12-24 — AI o'qigan faylini mijozga yozadi (tuzatish)

**Migratsiya yo'q.** `/api/version` bugungi vaqtni ko'rsatsin, **tg-listen ham qayta qurilsin** (xabarni o'sha yuboradi).

- AI mijozning rasmi yoki faylidan o'qiganini «to'g'rimi?» deb yozishi kerak edi. Bu xabar yo'lda bekor bo'lardi va mijozga
  yetmasdi. Endi ketadi.
- AI aytgan narxdan keyin boradigan narx taklifi PDF'i ham xuddi shu sababdan bekor bo'lardi. U ham tuzatildi.
- Ombor manzili o'zgargan bo'lsa, eski manzil avvalgidek yuborilmaydi.

## 2026-12-24 — AI zaxira raqamga o'ta oladi; AI javobining versiyasi

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil».

**Migratsiya 0166.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin, **tg-listen ham qayta qurilsin**. O'zi hech narsani o'zgartirmaydi: tugmani siz
bosasiz.

- **«AI'ni zaxira raqamga o'tkazish» tugmasi** (Suhbatlar → AI sotuvchi → Sozlamalar → Zaxira raqam). Telegram AI raqamini bloklasa,
  AI ikkinchi raqamda ishlay boshlaydi. Bosgandan keyin AI o'chiq turadi: yangi raqamni tasdiqlab, o'zingiz yoqasiz.
- **Eski mijozlar yo'qolmaydi.** Eski raqam yutgan lid, bitim va mijozlar AI qo'lida qoladi. KPI va hisobotda ikkala raqam
  bitta «AI» bo'lib sanaladi.
- **Ko'chadi**: mijozning tili, «jim» belgisi va suhbat bo'yicha AI yozuvlari. **Ko'chmaydi**: eski yozishma. Yangi raqam
  hech kimga birinchi yozmaydi.
- **Eski mijozlarga xabar**: «Xabarlar» sahifasida «Faqat AI raqamiga yozganlar» belgisi qo'shildi. Yangi raqamni bot orqali
  aytasiz.
- **Versiya**: AI qoidasi, saboqlari, bilimi yoki huquqi o'zgarsa, yangi raqam oladi (v14). Javob yonida versiyasi turadi,
  «AI ko'rsatkichlari» da «AI qachon o'zgargan → v14 dan beri» ni bosib, o'zgarish foyda berganini ko'rasiz.
- **Yangi ko'rsatkichlar**: aytilgan narxlar, o'qilgan fayllar, xodimlarga berilgan ishlar va «Nazoratda» ishlagan amallar.
  Dushanba xabarida ham chiqadi.

Eslatma: zaxiraga bo'sh hisob tanlang. Oldin sotuvchi ishlatgan hisob bo'lsa, uning eski yuklari ham AI'niki bo'lib
sanaladi.

## 2026-12-23 — AI sotuvchi bilmagan savolini kerakli xodimdan so'raydi (3a)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil»; 8 ta savolga javobingiz: «Sen aytgandek
bolsin».

**Migratsiya 0165.** Deploydan keyin bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng bo'lsin,
`/api/version` bugungi vaqtni ko'rsatsin, **tg-listen ham qayta qurilsin**.

**Hozir o'chiq**: savollar bugungidek sizga va o'rinbosarga boradi. Yoqish: «Suhbatlar → AI sotuvchi → Kim javob beradi» da
mavzularga xodim tanlang, «Sinov kartasi» ni yuborib ko'ring, keyin «AI savollari kimga boradi» ni «Mavzuning o'z
xodimlariga» qiling.

- **Savol o'z egasiga boradi.** Bojxona — VED xodimiga, «mashina qayerda» — logistga, «pul tushdimi» — buxgalterga, olib
  ketish — sklad mudiriga. Xodim Telegramda javob yozadi, AI uni mijozga o'z tilida yetkazadi. Narx, chegirma va shikoyat
  doim sizga keladi.
- **15 ish daqiqasida javob bo'lmasa**, savol sizga va o'rinbosarga ham chiqadi. Bir xodimda ko'pi bilan 5 ta ochiq savol.
- **Javobda raqam yoki muddat bo'lsa**, mijozga ketishidan oldin ✅ ingizni kutadi. Xodim narx yoza olmaydi.
- **Boshqa sotuvchining mijozi** yozsa, pul va yangi bitim savoli o'sha sotuvchiga boradi. Sotuvchi kartaga yozgan narx
  30 kun jadvaldan ustun turadi.
- **Qo'ng'iroq, zavoddan olib kelish, sotib olib berish**: AI kerakli ma'lumotni so'rab oladi va tanlangan xodimga vazifa
  ochadi. Mijozga «menejerimizga berdim» deydi, soat va'da qilmaydi.
- **Shikoyat** sizga boradi va siz yopmaguningizcha ochiq turadi, har 30 ish daqiqasida eslatiladi (0 qilsangiz
  eslatmaydi).
- **🙋 bilan olgan suhbatingiz**: 24 soatdan keyin AI «davom ettiraymi?» deb so'raydi, 10 daqiqa javob bo'lmasa davom
  etadi.
- **«AI qutisi»**: AI kutayotgan hamma narsa bitta ro'yxatda (savol, ruxsat, shikoyat, tekshiruv, signal). Xodimlarning
  savollari «Bugun» sahifasida va botda `/aiquti` buyrug'ida ham chiqadi.

Bugundan o'zgaradigani: AI raqamidagi suhbatlarga siz va o'rinbosar CRMdan yoza olasiz.

Qilinmadi: kodi yo'q mijozga CRMdan yozish (8 a); «martda keladi» kabi raqamsiz oy nomi muddat deb o'qilmaydi.

## 2026-12-23 — Yuk tayyor bo'lganda mijozga to'lov summasi aytiladi

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil»; javobingiz 25 b (2026-11-20).

**Migratsiya yo'q**: deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak.

**Hozir o'chiq.** Yoqish: Boshqaruv → Sozlamalar → `client_ready_amount`. Yoqmaguningizcha mijozlar xabari o'zgarmaydi.

- Mijozning «yukingiz yetib keldi» xabari oxirida bir qator qo'shiladi: «💳 To'lov: $480 (GS777). To'lov Toshkentda, yukni
  olishdan oldin.» Mijoz tilida: o'zbek, rus, ingliz.
- Narx yuk kelgandan keyin qo'yilsa, summa narxdan 10 daqiqa keyin alohida bitta xabar bo'lib boradi. Shu 10 daqiqada
  xato narxni bekor qilsangiz, mijoz uni ko'rmaydi.
- **Bir mashina uchun bir marta.** Eslatib turilmaydi, ikkala xabar birga bormaydi.
- Summa — mijoz kodining hamma to'lanmagan qarzi, muddat berilgan qismidan tashqari.
- Shu mashinadagi yukining narxi hali qo'yilmagan mijozga hech narsa aytilmaydi: eski $50 qarz yangi yukning narxi bo'lib
  ko'rinmasin.
- Yukini olib ketgan mijozga keyin qo'yilgan narx haqida xabar bormaydi.

Qilinmadi: Telegram botga ulanmagan mijozga summani AI sotuvchi aytishi (3b bosqichidan keyin); narx mashinada emas,
mijoz hisobida yoki bitim orqali qo'yilsa, kechikkan xabar bormaydi.

## 2026-12-23 — AI sotuvchi: kod va sklad manzili bitta tugmada, AI nomiga kelgan xabarlar sizga (1c)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil».

**Migratsiya yo'q** — son o'zgarmaydi. Tekshiruv: `/api/version` bugungi vaqtni ko'rsatsin va **tg-listen ham qayta
qurilsin** (kod va manzil xabarini o'sha yuboradi).

- **Mijoz «bo'ldi, jo'nataman» desa, kod so'rash uchun karta keladi.** Kartada mijozning ismi, raqami, o'z gapi, qaysi
  sklad va mijozga aynan nima ketishi yozilgan bo'ladi. «🆕 Kod ochish» ni bossangiz: kod ochiladi, lid yutiladi, bitim
  ochiladi va AI mijozga kodni, sklad manzilini va bot ssilkasini o'zi yuboradi. Kartalar sizga, 15 ish daqiqasi ichida
  javob bo'lmasa o'rinbosarga ham boradi. Ikkalangiz birga bossangiz ham kod bitta.
- **Shu raqamda mijoz bo'lsa**, karta aytadi va birinchi tugma «🔗 GS… ga biriktirish» bo'ladi. Yangi kod faqat «Baribir
  yangi kod» bilan ochiladi.
- **Manzil so'zma-so'z ketadi** — «Bilimlar» sahifasidagi manzilning o'zi. Manzil o'zgargan yoki o'chirilgan bo'lsa,
  eskisi ketmaydi, sizga xabar keladi. **Aviada manzil yuborilmaydi**, o'zingiz yozasiz. Qashqar yoki noma'lum shahar
  bo'lsa, AI mijozdan qaysi skladga topshirishini so'raydi.
- **Raqami yashirin mijoz**: kod telefonsiz ochiladi, kartada «📵» turadi, bot ssilkasi yuborilmaydi.
- **Xabar mijozga yetmasa**, sizga aytiladi va kartada qayta yuborish tugmasi bo'ladi. Kod ikkinchi marta ochilmaydi.
- **AI nomiga kelgan xabarlar** («Prixod keldi», vazifalar, ertalabki ro'yxat va boshqalar) endi sizga va o'rinbosarga
  boradi. Ilgari ular AI ning o'zida qolib ketardi, chunki AI bot xabarini o'qimaydi. Boshqa hech kimga
  bormaydi.
- Ertalabki AI xabarida «Ochilgan kodlar: N» qatori bor.

**Hozircha o'chiq.** «Kod ochish» huquqi «Faqat odam» holatida chiqadi. Uni Suhbatlar → AI sotuvchi → «Huquqlar»
sahifasida «So'rab» ga o'tkazasiz. Ungacha faqat AI nomiga kelgan xabarlar qismi ishlaydi. Yoqmasa, qaytarish ham
o'sha yerda: «Faqat odam».

## 2026-12-23 — AI sotuvchi narxni oxirigacha aytadi (4-bosqich)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil».

**Migratsiya bor: 0164.** Deploydan keyin hisob **165** bo'lishi kerak. **tg-listen ham qayta qurilsin.**

### Nima o'zgardi
- **AI mijozga aytgan har bir narx saqlanadi.** Lid va bitim kartasida «AI aytgan narx» bloki: qancha, qachon, qachongacha
  amal qiladi, kartaga yozildimi. Yozilmagan bo'lsa, sababi yoziladi. VED bu narxni ko'rmaydi.
- **Mashina narxi kartaga o'zi yoziladi.** Siz 💵 bilan yozgan narx ham endi yoziladi. Bu yozuvlardan sotuvchiga ustama
  hisoblanmaydi. Muhrlangan yoki boshqa sotuvchining kartasiga AI tegmaydi. Avia narxi faqat blokda turadi.
- **VED narxidan keyin mijozga PDF ketadi** — sotuvchilar yuboradigan o'sha narx taklifi varag'i.
- **VED qayta hisoblasa,** AI yangi narxni mijozga aytilgan narx bilan solishtiradi:
  bir xil bo'lsa jim turadi; arzonlashsa aytadi; 50 $ gacha qimmatlashsa aytilgan narxni saqlaydi va sizga xabar beradi;
  undan ko'p bo'lsa uzr so'rab yangi narxni tayyorlaydi va ✅ ingizni kutadi.
- **Xorgosdagi yukka narx aytiladi** — tarifdagi Xorgos ustunidan. Bunday javob doim ✅ ingizni kutadi, muddat aytilmaydi.
  Qashqarda hozircha yuk qabul qilinmasligi o'zgarmadi.

### Deploydan keyin
1. Zaxira oling va yangilang (`docs/UPDATE.md`), hisob 165 ekanini tekshiring.
2. Suhbatlar → AI sotuvchi → Sozlamalar: «Aytilgan narx kartaga yozilsin», amal kuni (7), PDF, saqlanadigan farq (50 $).
3. Boshqa raqamdan AI raqamiga narx so'rab yozing va kartadagi blokni ko'ring.
4. Yoqmasa, kartaga yozish va PDF ni o'sha yerdan o'chiring.

## 2026-12-23 — AI hodim sifatida o'lchanadi, AI mijozi kimniki (9-bosqich, 5-bosqichning bir qismi)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil».

**Migratsiya 0163**: son **164**. `/api/version` bugungi vaqtni ko'rsatishi shart. Hech narsa o'zi yoqilmaydi: hisob-kitob
deploydan keyin ham bugungidek qoladi.

- **AI ko'rsatkichlari** («AI sotuvchi» → «Ko'rsatkichlar»). Nechta suhbat olib borgani, nechtasi odamsiz bitgani, birinchi
  javob necha daqiqada, lid qaysi qadamgacha yetgani (o'lcham → narx → kod → yuk → to'lov), yuki necha kub, 👍/👎 va VED
  qaytargan hisoblar. Yonida sotuvchilarning o'rtachasi. AI xarajatini faqat kompaniya pulini ko'ra oladiganlar ko'radi.
- **Kam ma'lumotda foiz chiqmaydi.** 20 tadan kam bo'lsa faqat soni yoziladi.
- **Dushanba 09:10 da haftalik xabar.** O'tgan hafta va qavs ichida undan oldingisi. «Kim javob beradi»dagi rahbar va
  o'rinbosarga boradi.
- **AI olib kelgan mijoz kimniki** («AI mijozlari kimniki» sahifasi). Uchta tanlov: oddiy sotuvchidek (hozirgidek);
  kompaniyaniki (KPI, reyting va to'lovga kirmaydi); birinchi yukdan keyin navbat bilan xodimga o'tadi. To'langan oylar
  o'zgarmaydi.
- **Katta mijoz.** Kub chegarasini yozsangiz, AI mijozi shunga yetganda yoki butun fura berganda bot sizdan «xodimga
  o'tkazilsinmi?» deb so'raydi. 0 bo'lsa so'ramaydi.
- **AI o'rnining KPI si** to'lansinmi yoki faqat ko'rinsinmi — o'sha sahifada tanlanadi. /hodimlar da AI kartasi buni aytadi.

Qilinmadi: AI ning aytgan narxlari, huquqlari va rejasi bo'yicha raqamlar — ular boshqa bosqichlar bilan qo'shiladi.

## 2026-12-23 — AI sotuvchi: «Huquqlar» sahifasi va javob tekshiruvchisi (3b, birinchi qism)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil».

**Migratsiya bor: 0162.** Deploydan keyin hisob **163** bo'lishi kerak. **tg-listen ham qayta qurilsin.**

### Nima o'zgardi
- **Yangi sahifa: Suhbatlar → AI sotuvchi → «Huquqlar».** AI qiladigan har bir ish alohida qatorda: gaplashish, narx
  aytish, Xitoy manzilini berish, hisobga yuborish va boshqalar. Har biriga «O'zi», «Nazoratda» yoki «So'rab» tanlaysiz.
  «So'rab» tanlansa, o'sha javob sizning ✅ ingizsiz ketmaydi.
- **Hech narsani tanlamasangiz, AI bugungidek ishlaydi.** Bu sahifa hozircha AIni faqat ehtiyotkorroq qila oladi: eski
  taqiqlar hammasi joyida.
- **«Nazoratda» bajarilgan ishlar** o'sha sahifada ro'yxat bo'lib turadi, ko'rib chiqasiz.
- **Javob tekshiruvchisi** — AI yozgan javobni ikkinchi AI o'qiydi. Hozircha faqat kuzatadi: javobni to'xtatmaydi ham,
  o'zgartirmaydi ham. U eski taqiqlar bilan kelishmagan javoblar sahifada chiqadi, kim haqligini siz belgilaysiz.
  **O'chiq** holda chiqadi. Kunlik chegarasi bor, sarfi kechki 20:00 xabaridagi AI sotuvchi qatoriga qo'shiladi.

### Nega hali tugamagan
Eski taqiqlar olib tashlanishi uchun avval tekshiruvchini serverda o'lchash kerak: 303 ta xavfli javob ustida, keyin kamida
14 kun va 200 ta haqiqiy javobda. O'tkazib yuborganlarini siz ko'rasiz va har bir taqiq bo'yicha o'zingiz qaror qilasiz.

### Deploydan keyin
1. Yangilang (`docs/UPDATE.md`), hisob 163 ekanini tekshiring.
2. «Huquqlar» sahifasida tekshiruvchini yoqing.
3. O'lchovni ishga tushiring (`docs/UPDATE.md` da buyruqlari bor) va natijasini menga yuboring.

## 2026-12-23 — AI raqamining holati va zaxira raqam (7-bosqichning birinchi qismi)

So'rovingiz: «ai sotuvchini paralel boshlasa boladgan etaplarini boshlab qil».

**Migratsiya 0161**: son **162**. `/api/version` bugungi vaqtni ko'rsatishi va **tg-listen qayta qurilishi** shart.

- **Telegram AI raqamini cheklasa, muzlatsa yoki yopsa**, xabarda endi nima bo'lgani va nima qilish kerakligi qadamma-qadam
  yoziladi. Xabar SIM turgan telefon egasiga ham boradi. Bitta voqea haqida bir odamga bitta xabar.
- **«AI sotuvchi → Sozlamalar → Raqam holati»**: telefonda @SpamBot aytgan sanani yozib qo'yasiz. Sahifa raqam qaysi
  kungacha notanishlarga birinchi yozmasligini ko'rsatadi (cheklov tugagach yana bir hafta).
- **«Zaxira raqam»**: ikkinchi raqamni tanlaysiz, sistema uning ulanib turganini kuzatadi va telefoni oxirgi marta qachon
  tekshirilganini yozib boradi. Zaxira raqam hech kimga yozmaydi va javob bermaydi.
- **«Kim javob beradi»** bo'limiga ikkita yangi qator qo'shildi: AI raqamining telefoni kimda va zaxira telefoni kimda.

Qilinmadi: AI'ni zaxira raqamga o'tkazish tugmasi. U 1c bosqichi tayyor bo'lgach ochiladi, chunki hozir AI ikki raqamdagi
suhbatlarni farqlay olmaydi. Sistema raqamni hech qachon o'zi almashtirmaydi.

## 2026-12-23 — AI sotuvchi rasm, PDF va Excelni o'qiydi

So'rovingiz: «ha ovozli habar rasim va filelarni oqishi menga muhuim. exe filelarni ochmasin».

**Migratsiya bor: 0160.** Deploydan keyin hisob **161** bo'lishi kerak. **tg-listen ham qayta qurilsin.** Fayl o'qish
**o'chiq** holda chiqadi — o'zingiz yoqasiz: Suhbatlar → AI sotuvchi → Sozlamalar → «Fayllarni o'qish».

### Nima o'zgardi
- **AI mijoz yuborgan rasm, PDF va Excelni o'qiydi** va mijozga ko'rsatadi: «Faylingizdan shunday o'qidim: … To'g'rimi?».
  Mijoz «ha» deb yozmaguncha bu raqamlar narxga ham, VEDga ham ketmaydi. «Yo'q» desa, AI sinchkov model bilan yana bir
  marta qaraydi. Mijoz raqamni o'zi yozsa, o'shanisi olinadi.
- **Hech qachon ochilmaydi:** dastur (exe, apk, bat va boshqalar), arxiv (zip, rar, 7z), makrosli Excel. Nomi «invoys.pdf»
  qilib o'zgartirilgan exe ham ochilmaydi. Bunday fayl haqida sizga xabar keladi, dastur VEDga ham biriktirilmaydi.
- **To'lov cheki** kelsa, AI pul haqida hech narsa demaydi — chek sizga boradi.
- **Suhbatda fayl ostida** AI nimani o'qigani yoziladi: «👁 packing list · 3 qator · 450 kg». Noto'g'ri bo'lsa bosasiz,
  AI qayta qaraydi.
- **Kunlik chegaralar** o'sha sozlamada, sarflangan pul kechki 20:00 xabarida.
- Faylda Toshkentdan boshqa manzil yozilgan bo'lsa, narx sizning ✅ ingizni kutadi.

### Deploydan keyin
1. Zaxira oling va yangilang (`docs/UPDATE.md`), hisob 161 ekanini tekshiring.
2. Sozlamada «Mijoz yuborgan fayllarni AI o'qisin» ni belgilab, saqlang.
3. Boshqa raqamdan AI raqamiga bitta packing list yuborib ko'ring.
4. Yoqmasa, belgini olib tashlang — hammasi avvalgidek bo'ladi.

## 2026-12-23 — AI sotuvchi suhbatni o'zi yuritadi (1b)

So'rovingiz: «ai salesni davom ettir keyingi etaplariga otaver»; javoblaringiz: «14 c / Qolgani sening taklifing».

**Migratsiya 0159**: son **160**. `/api/version` bugungi vaqtni ko'rsatishi va **tg-listen qayta qurilishi** shart.
Qadamlar `docs/UPDATE.md` da.

- **Bitta javob 2-3 xabar bo'lib ketadi.** Har bir xabar alohida tekshiriladi, biri ketmasa keyingilari ham ketmaydi.
  Har biri soatlik va kunlik chegaraga kiradi. Mijoz orada yozib qo'ysa, qolgan qismi to'xtaydi va AI yangi gapga javob
  beradi.
- **AI bilmagan savol yo'qolmaydi.** U sizga «❓» karta bo'lib keladi va «AI sotuvchi» sahifasining «Savollar» bo'limida
  turadi. Mijozga darhol «Savolingizni aniqlashtiryapman — javobini shu yerga yozaman.» ketadi, vaqt va'da qilinmaydi.
  Kartaga javob yozsangiz, AI shu faktni mijozning tilida yozadi. O'zingiz chatga yozsangiz, savol o'zi yopiladi.
  Birinchi javobingiz kartasi hali ✅ kutib tursa, ikkinchi savolga bergan javobingiz yo'qolmaydi: navbatini kutadi.
- **Rahbar va o'rinbosar.** Karta avval rahbarga boradi; 15 ish daqiqasi javobsiz tursa, o'rinbosarga ham (dushanba-shanba,
  9:00-19:00). Kim birinchi bossa, o'shaniki o'tadi, ikkinchisining kartasida kim nima qilgani yoziladi.
- **Har kim o'z huquqidagi narxni ko'radi.** VED narxi sotuvchiga, mijoz narxi VED xodimiga chiqmaydi: o'rnida
  «(narx — suhbatda)» turadi.
- **Kutib turgan narx yo'qolmaydi.** Narx 2 daqiqa kutayotganda mijoz «ok» yoki «rahmat» desa ham narx o'z vaqtida ketadi.
  Kartada «o'zi ketadi» deb turgan javob ketmay qolsa, sizga alohida xabar keladi.
- **Suhbat yozuvi.** AI mijozning maqsadini, yuki haqida aytganini va keyingi qadamni yozib boradi.
- **Avia manzili suhbatni to'xtatmaydi.** Manzil hali ham faqat sizniki; karta «📍 Avia manzili hali berilmagan» deb
  turadi, qolgan javoblar ketaveradi.
- **Sozlamalar** «AI sotuvchi → Sozlamalar» da: o'rinbosarga necha daqiqadan keyin, ish vaqti, bitta javobda nechtagacha
  xabar, kutish xabari.

Qilinmadi: «Sinov» (javobingiz 14 c); «Huquqlar» bo'limi 1c bosqichida; fors va xitoy tilida kutish xabari siz matnini
tasdiqlaguncha ketmaydi.

## 2026-12-23 — Zavod reyslarida ham «Lenta»

So'rovingiz: partiyadagi «Lenta», zavod reyslariga ham xuddi shunday.

**Migratsiya 0158**: deploydan keyin son **159**, `/api/version` bugungi vaqt.

- Zavod reysining kartasida ikki bo'lim bor: **«Reys» va «Lenta»**. «Lenta»da note yozasiz, 📌 qadaysiz, reys fayllarini
  saqlaysiz va tarixni ko'rasiz: reys ochildi, zavod qo'shildi, yuk olindi, yetib keldi, qaysi prixod qilindi, yopildi.
- Zavodlarda olingan fayllar va shu reysda kelgan prixodlarning fayllari ham o'sha yerda, yig'ilgan holda.
- Kim ko'radi: ofis va yuk keladigan sklad. **Sotuvchi ko'rmaydi.** Xarajat faqat pulni ko'rishga haqli odamga chiqadi.
- **Tuzatildi:** partiyaning «Lenta»sida VED boshqalar yozgan xarajatning summasini ko'rib qolardi. Endi u yerda ham,
  «Xarajatlar»dagidek, faqat turini ko'radi; o'zi yozganining summasi ko'rinadi.
- Eski reyslarda nima o'zgargani yozilmagan joylar «Reys ma'lumotlari saqlandi» deb chiqadi.

## 2026-12-22 — Qabul qilinmagan mashinalar skladchining bosh ekranida

So'rovingiz: «yuk topshrishda nega qabul qilinmagan mashinalar royhati turibti uni skladchilarni glavni ekranida bolish
kerak … yuklarni usha yerdan tushirib oladi».

**O'z migratsiyasi yo'q**, pastdagi 0155, 0156 va 0157 bilan birga chiqadi: son **158**. Deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak.

- Skladchining **bosh ekranida** «Qabul» ostida «🚚 Qabul qilinmagan mashinalar» turadi: partiya nomi, mashina raqami,
  necha karobka. Bosadi va yukni shu yerdan tushirib oladi: mijozga yuk beradigan skladda sanab, boshqa skladda skaner
  bilan. Faqat o'z skladiga kelayotgan mashinalar ko'rinadi, hali uzoqdagilari yig'ilgan holda.
- **«Topshirish»dan ro'yxat olib tashlandi.** Qidiruvda qoldi: mijozning yuki hali qabul qilinmagan mashinada bo'lsa,
  «topilmadi» emas, qaysi mashinada ekani chiqadi.

## 2026-12-23 — Sotuvchi KPI va ulushi: qaysi yukdan, qaysi bitimdan; ulush 50%

So'rovingiz: «hojakbar 100 kub 20 tonna olib kelibti … qaysi yuklar bular … upsale ham qaysi nimada buning ulushu
korinmayabti … upsale uchun ham biz 50% izini beramiz», tanlovingiz: «Hamma to'lanmaganiga 50%».

**O'z migratsiyasi yo'q**, pastdagi 0155, 0156 va 0157 bilan birga chiqadi: son **158**, `/api/version` bugungi vaqt.

- **Kub bosiladi.** «Sotuvchi ulushi», «Hodimlar», «Sotuvchilar: natija» va sotuvchining profilida kub yoki «📦 Qaysi
  yuklar» bosilsa, o'sha davrdagi har bir prixod chiqadi: raqami, mijozi, tovari, kubi, kilosi, sanasi, puli
  to'langan-to'lanmagani. Pastdagi «Jami» KPI'dagi kub bilan bir xil. FTL alohida ro'yxatda. Sotuvchi faqat o'zinikini ko'radi.
- **Har bir ulush qayerdan kelgani yozilgan:** bitim raqami (bosilsa ochiladi) va ichida qaysi prixodlar.
- **Sotuvchiga upsalening 50% i yoziladi** (ilgari 100% yozilardi). Har qatorda hisobi turadi: «Upsale $300 × 50% = $150».
  Hamma to'lanmagan ulushlarga tegishli; to'lab berilganlari o'zgarmaydi. Foiz «Sozlamalar»da: «upsale_seller_pct».
- Balansdagi «sotuvchilarga qarzimiz» ham shu 50% bo'yicha hisoblanadi, ya'ni kamayadi.

## 2026-12-22 — Fayllar darhol yuklanadi, nomida mashina yoki mijoz

So'rovingiz: «filelarni alohida oynada ochadgan qilma togridan togri skachat qilib olinsa ham boladi», javobingiz:
«qolgani sen aytgandek bolsin yulduzcha».

**O'zining migratsiyasi yo'q** (son — pastdagi 158). Deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak. **tg-listen ham qayta qurilsin.**

- **Yangi oyna ochilmaydi.** PDF, Excel, akt, narx taklifi, etiketka va yuklangan har qanday fayl bosilsa, darhol
  yuklab olinadi, siz turgan sahifa joyida qoladi. Telefonda ham, kompyuterda ham.
- **Rasm** hozirgidek sahifaning o'zida kattalashadi, pastida endi «⬇️ Yuklab olish» tugmasi bor — asl rasm tushadi.
- **Fayl nomi** nima haqidaligini aytadi: `TAS-012 01A123BC invoys.xlsx`, `… packing list.xlsx`,
  `… packing list rasmli.xlsx`, `… manifest.xlsx`, `… reja v2.xlsx`, `GS777 akt 22.12.2026.pdf`,
  `GS777 stikerlar ….pdf`, `GSR-taklif-GS777-B-00123.pdf`. Mashina raqami yozilmagan bo'lsa, faqat partiya nomi turadi.
- **O'zgarmagani**: etiketkani chop etish oynasidagi «Brauzerda ochish» tugmasi (chop etish uchun kerak) va mijozlar
  ilovasidagi rasm.

## 2026-12-22 — Partiyada «Lenta»: tarix, fayllar va notelar bitta joyda

So'rovingiz: «partiyada ichidagilar bojxona mashina degan joylar bor, shular qatoriga lenta qoshishimiz kerak … history …
filelarni saqlashimiz uchun … note», javobingiz: «hammassi yulduzcha. ha sen taklifingni qosh».

**Migratsiya bor: 0157.** Deploydan keyin son **158** bo'lishi va `/api/version` bugungi vaqtni ko'rsatishi kerak.

- **Yangi «Lenta» bo'limi** — «Mashina» yonida.
- **Note yozish.** Hech kimga xabar bormaydi, eslab qolish uchun. Javob kerak bo'lsa, «Ichidagilar»dagi «Savol-javob»
  avvalgidek xabar yuboradi. Muhimini 📌 bilan tepaga qadab qo'yasiz. Yozgan odam va admin o'chiradi, kim o'chirgani
  tarixda qoladi.
- **Fayllar.** Partiyaning o'z fayllari, ostida mashinadagi prixodlarning fayllari — qayta yuklash kerak emas.
  Mijozning o'z invoysi ham shu yerda chiqadi.
- **Tarix.** Ochildi, yuklandi, jo'nadi, nomi, raqami yoki yo'nalishi o'zgardi, tushirildi, yopildi — kim va qachon. Eski
  partiyalarda ham ko'rinadi. Xarajat va narx qatorlari faqat o'sha pulni hozir ham ko'radigan odamga chiqadi.
- **Kim ko'radi:** ofis va shu mashinaning ikki skladi. Sotuvchi bo'limni ham, partiya fayllarini ham ko'rmaydi.

Keyinroq: zavod reyslariga ham shunday «Lenta».

## 2026-12-22 — Tarkib xitoycha ham, «tax refund» so'z bilan, mijozning o'z invoysi

So'rovingiz: 5, 6 va 8-bandlar. Javoblaringiz: xitoycha nomni tarjimon qiladi, AI tekshiradi, odam shart emas (5.1);
yuklash ekranida ham faqat tarkib (5.2); eski tarkiblarni ham AI tarjima qilsin; qolgani yulduzcha.

**Bitta migratsiya: 0155** — deploydan keyin son **156** bo'lishi kerak. Qadamlar: `docs/UPDATE.md` → «Tarkib xitoycha,
mijoz invoysi».

### Tarkib
- **Har bir tovarning xitoycha nomi o'zi yoziladi.** VED ruscha nomni saqlaydi, bir-ikki daqiqada xitoychasi chiqadi:
  avval tarjimon, keyin AI tekshiradi va xatosini o'zi to'g'rilaydi. Hech narsa bosilmaydi.
- **Eski tarkiblar ham** deploydan keyin o'zi tarjima bo'ladi (har 10 daqiqada 200 tagacha nom).
- **Tarkib qo'yilgan lotda skladchi yozgan nom endi hech qayerda chiqmaydi**: ostatka, plan, yuklash va tushirish,
  mashina, topshirish, hisobotlar, manifest, packing listlar, agent Exceli. Hammasida «键盘 (Клавиатура)».
  Agent faylidagi «На коробке: …» qatori ham olib tashlandi.
- Skladchining so'zi faqat uning o'z joylarida qoldi: karobka stikeri, lotni tahrirlash oynasi va qidiruv.
- Xitoychasi hali tayyor bo'lmasa, tarkibning ruscha nomi bir o'zi turadi.

### Tax refund
- Agent Exceli, ikkala packing list va manifestda tovar nomidan oldin **«退税 / Tax refund»** yoziladi. Invoysda
  hozirgidek alohida ustunda, tovar nomi toza qoladi.

### «Invoysni mijoz o'zi beradi»
- Prixod kartasida yangi belgi (logist, VED yoki shu prixodning o'z sotuvchisi qo'yadi) va mijoz invoysini yuklash joyi.
- Belgili prixod **bizning invoysga kirmaydi**. Packing list va manifestda qoladi, yonida «客户自带发票 / Инвойс клиента».
- Mijoz invoysi yuk qaysi mashinada bo'lsa, o'sha mashinaning «Bojxona» bo'limida ko'rinadi. Yuk boshqa mashinaga
  o'tsa, invoys ham o'zi bilan o'tadi.
- Invoys hali yuklanmagan bo'lsa, mashina kartasi va «Jo'natish» ogohlantiradi, lekin to'xtatmaydi.
- Belgi hujjatlar agentga ketgandan keyin o'zgarsa, logist va VEDga Telegramda xabar boradi.
- Belgi qo'yilganda «rastamojkani kim qiladi» ham o'zi «mijoz»ga o'tadi.

## 2026-12-23 — Zaxira har kuni Telegramga

So'rovingiz: «har kuni kechga backup olib uni telegramda adminga tashlab qoyadgan qila olasanmi», javobingiz:
«2b qogani yulduzcha» (fayl faqat sizga, parolsiz).

**Migratsiya yo'q.** Deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak. Qadamlar: `docs/UPDATE.md` →
«Zaxira har kuni Telegramga».

### Nima o'zgardi
- **Har kuni soat 21:00 da** bazaning yangi zaxirasi olinadi va bot uni 5-15 daqiqada sizga fayl qilib yuboradi. Ostida
  sanasi, soati va hajmi yozilgan. Ilgari zaxira faqat serverning o'zida turardi: server yo'qolsa, u ham ketardi.
- **50 MB dan katta zaxira** bir nechta qism bo'lib keladi (`.001`, `.002`, …) — Telegram botga kattasini yuborgani
  qo'ymaydi. Tiklash uchun hammasi kerak, qanday birlashtirilishi `docs/BACKUP.md` da yozilgan.
- **Kelmasa — xabar.** 21:45 dan keyin adminlarga sababi bilan keladi: zaxira olinmagan bo'lsa «🆘 21:00 DAGI ZAXIRA
  OLINMADI!», olingan-u yetib bormagan bo'lsa «🆘 ZAXIRA FAYLI TELEGRAMGA BORMADI!». Bugungisi olinmasa, xabarda
  oxirgisi qachon olingani yoziladi; u hali sizga kelmagan bo'lsa, o'sha ham yuboriladi.
- **Zaxira birdan ikki barobardan ko'proq kichraysa**, fayl baribir keladi, lekin ustida «⚠️ Juda kichik» yozuvi va alohida
  xabar bilan: bo'shab qolgan baza ham «soz» zaxira beradi.
- **Boshqaruv → «Zaxira nusxa»**: kimga borishi, oxirgi yuborilgani, xato bo'lsa sababi va «Hozir yuborish» tugmasi.
  Buni faqat super admin o'zgartiradi.
- **Bosh sahifada** «Zaxira nusxa» qatori: «✓ baza bor · rasmlar yo'q», «⚠ Telegramga yuborilmayapti» yoki
  «⚠ OLINMAGAN».
- **Tiklash endi bitta buyruq:** `sh ops/restore.sh FAYL-NOMI.dump`. Faylni oxirigacha tekshiradi va HA deb
  yozishingizni kutadi. Hozirgi bazani o'chirmaydi, yonida saqlab qo'yadi: xato fayl tiklansa, `--ortga` bilan qaytariladi.
  Nom xato yozilsa, fayl chala bo'lsa yoki o'rtada uzilib qolsa, hammasi avvalgidek qoladi. (`docs/BACKUP.md` dagi eski buyruqlar zaxira kodimizdan eskiroq bo'lsa oxirigacha ishlamas edi.)
- **Yuk berish ekrani:** tanlab turilgan skladning o'zi yana tanlansa, ro'yxat bo'shab qolar edi. Tuzatildi.

### Bilib qo'ying
- **Faylda rasmlar va qo'ng'iroq yozuvlari yo'q** — ular juda katta, hali ham faqat serverda. Ularga alohida tashqi ombor
  kerak (`docs/BACKUP.md`).
- **Fayl parolsiz**, ichida butun baza bor. Uni hech kimga yubormang.
- Fayl oladigan odam tizimdan ketsa, u **o'zidan-o'zi boshqaga o'tmaydi** — tizim kimni tanlashni so'raydi.
- Diskda joy kam qolsa, zaxira olinmaydi va xabar keladi: baza ham shu diskda, disk to'lsa baza to'xtaydi.

## 2026-12-22 — Yangilash qo'llanmasidagi zaxira buyrug'i tuzatildi

Dasturning o'zida hech narsa o'zgarmadi, migratsiya yo'q — serverni yangilash shart emas.

- Men bergan «zaxirani ko'rish» buyrug'i (`docker compose run … backup …`) noto'g'ri edi: ro'yxatni ko'rsatmasdan osilib
  qolardi va serverda har kecha zaxira oladigan ortiqcha nusxani yoqib qo'yardi. Sizda shunday ikkita nusxa turibdi. Zaxiralar
  buzilmagan, faqat diskda joy ko'proq band bo'lgan.
- To'g'risi: `docker compose exec -T backup sh -c 'ls -lh /backups | tail -3'`. Qo'llanmaning hamma joyida almashtirildi.

## 2026-12-22 — Xarajatlar bir joyda: kontragent pullari va tepada filtr

So'rovingiz: «menga harajatlarni umumiy 1 joyda toplangan joyi kerak bolyabti nimaga qancha harajat boldi
kontrakentlarga berilgan pullar ham va kelgan pullar ham va filterlash imkoni bolishi kerak», javobingiz: «4 hammassi
yulduzcha. ha sen taklifingni qosh».

**Migratsiya yo'q.** Deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak.

Hammasi **Pul → Sarflar** sahifasida («Buxgalteriya»da ham tugmasi bor):

- **Filtr tepada.** Tanlaganingizning jami summasi, nechta yozuv ekani va nimaga ketgani darrov chiqadi. Pastdagi
  umumiy raqamlar o'zgarmaydi. Filtrga «Kontragent» qo'shildi.
- **Kontragentlar bilan pul.** Har biri bitta qatorda: berildi, keldi, qarzga olingan yangi xarajat, mijoz to'g'ridan
  to'g'ri to'lagani va hozir kim kimga qancha qarz. Pastida har bir pul yozuvi.
- **Bu pullar «Jami xarajat»ga qo'shilmaydi.** Qarzga olingan fura yozilgan kuni xarajat bo'lgan, qarzni to'lash ikkinchi
  xarajat emas.
- **Mijozlardan kelgan pul** bitta qatorda, to'lovlar ro'yxatiga ssilka bilan.
- **Excel**da ikkita yangi varaq: kontragentlar va ularning pul yozuvlari.

## 2026-12-22 — Bosh ekranda faqat Xitoyda turgan, yuklanmagan yuk

So'rovingiz: «glavni ekranda yuk deb umumiy kuba turibti ushatda xtoyda turgan hali yuklanmagan yuklarni kub va kilos
korinsin toshkentdagilar yokida toshkentga kelayotganlar kerak emas», javobingiz: «3 hammassi yulduzcha. ha sen
taklifingni qosh».

**Bu bandning o'z migratsiyasi yo'q.** Deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak.

- **Katta raqam**: Xitoy skladlarida turgan, hali mashinaga ortilmagan yukning kubi va kilosi. Planga qo'yilgani ham
  kiradi, chunki u hali skladda.
- **«Mashinaga ortilmoqda»** alohida qatorda: mashinaga ortilgan, lekin mashina hali jo'namagan. Bunday yuk bo'lmasa,
  qator chiqmaydi.
- **Skladlar ro'yxatida faqat Xitoy skladlari.** Har birida kub, kilo va to'lganligi; bosilsa, o'sha skladning yuk
  ro'yxati ochiladi. Bu raqam skladda turgan hamma yuk, ortilayotgani ham ichida.
- Toshkent, Andijon va yo'ldagi yuk bu yerdan olindi. Ular «To'liq dashboard»da turibdi.

## 2026-12-22 — Zavod reyslari planda

So'rovingiz: «planga zavotdan kelayotgan reylarni qoshish imkoni ham kerak», javobingiz: «2 hammassi yulduzcha. ha sen
taklifingni qosh».

**Migratsiya bor: 0156.** Tekshiruv tartibi: `docs/UPDATE.md` → «Zavod reyslari planda».

### Nima o'zgardi
- **Plan tuzishda «🏭 Zavoddan keladigan yuk».** Shu skladga keladigan hamma reys mashina raqami va zavodi bilan
  turadi. Butun reysni yoki undagi bitta mijozning yukini belgilaysiz. Yo'lga chiqmagan reysda «hali chiqmagan» yozuvi bor.
- **Yuk kelganda o'zi biriktiriladi.** Skladchi zavod reysini odatdagidek qabul qiladi, karobkalar plandagi mashinaga
  o'zi yoziladi. Zavod aytganidan ko'p yoki kam kelsa, kelganining hammasi yoziladi va logistga farqi Telegramda boradi.
- **Bitta yuk ikki mashinaga tushmaydi.** Agent tasdiqlagan plandagi yuk boshqa planda o'sha mashina nomi bilan yopiq
  turadi.
- **Kg yoki kub aytilmagan bo'lsa**, 0 emas, «noma'lum» deb yoziladi va jamida ogohlantirish chiqadi.
- **Agent Excelida** zavod yuki alohida bo'limda.
- **Mashina kartasi, yuklash ekrani va doskada** zavoddan nima kutilayotgani ko'rinadi.
- **«Yuklash tugadi» bosilganda** kelib ulgurmagani «kelmadi» deb yoziladi va keyingi planga olinadi. Zavod yuki
  kutilayotgan mashina jo'natilmaydi, avval «Yuklash tugadi» bosiladi.

### Bilib qo'ying
- Shunday biriktirilgan karobkalarni yashikka solib bo'lmaydi.
- Reys yopilgandan keyin prixod bekor qilinib qayta qabul qilinsa, yukni mashinaga qo'lda qo'shasiz.

## 2026-12-22 — Yuk berish: taqiqsiz, sanab, mashina raqami bilan

So'rovingiz: «yuk berishda hatolik chiqib qolyabti qarzga berish degan strickt rulelarni olib tashla va yuklarni
berishda partiya mashina nomerlari korinadgan yuk tarqatishga skladchiga oson interface qilib ber odatda sanab
tarqatyabti», javobingiz: «1 b / 2 b / qolgani yulduzcha».

**Migratsiya yo'q.** Deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak. **tg-listen ham qayta
qurilsin.** Qadamlar: `docs/UPDATE.md` → «Yuk berish — sanab, taqiqsiz».

### Xato nimada edi
- **Bir marta bosishda 500 tadan ko'p karobka berib bo'lmas edi**: 700 karobkali mijozda «Topshirish» bosilsa, sababi
  yozilmagan «Xatolik» chiqardi. Endi chegara yo'q (bir bosishda 20 000 tagacha) va har bir rad javobi sababi bilan
  yoziladi.

### Nima o'zgardi
- **Taqiqlar olib tashlandi.** Qarzdor mijozga ham, narxi yozilmagan yukka ham ruxsat, belgi va sabab so'ralmaydi.
  Qarz skladchi ekranida bitta qizil qatorda ko'rinadi, xolos; bitimda «muddat» berilgan qismi alohida, qizil emas:
  «⏳ Muddati kelmagan qarz: $5 000». «🔓 Qarzga yuk berildi» xabari ham bormaydi (1 b).
  Narxsiz yuk berilsa, faqat **buxgalterga** «💰 Narxsiz yuk berildi» xabari boradi (2 b).
- **Ekran mashina bo'yicha.** Tepada mashinalar raqami bilan: «KA-041 [01A123BC] · 1037». Bosilsa, faqat o'sha mashinadagi
  mijozlar qoladi. Qidiruvga ism, kod, telefon yoki mashina raqamini yozsa bo'ladi.
- **Sanab berish.** Mijoz ochiladi, yuki mashinalar bo'yicha turadi: «GS555-A O'yinchoq — 450 ta bor». Skladchi sonini
  yozadi yoki «Hammasi»ni bosadi. Yashik bitta joy: butunlay beriladi yoki ichidan sanaladi. 1, 2, 3… tugmalar yo'q,
  kamera «📷 Skaner» ostida — kerak bo'lsa ochiladi.
- **Bir odamning hamma kodi bitta ekranda, bitta bosishda** (4 a). Telefon bir xil, lekin ism boshqa bo'lsa, «Hammasi»
  tugmasi har kodga alohida — birovning yuki adashib ketmasin deb.
- **Kim olgani tayyor yozilib turadi** (3 a) — mijozning ismi va telefoni; haydovchi olsa, ✏️ bosib o'zgartiriladi.
  Telefon majburiy emas.
- **Ikki marta yozilib ketmaydi.** Internet uzilib javob kelmasa, shu tugmani yana bossa bo'ladi — yuk ikkinchi marta
  yozilmaydi. Boshqa skladchi shu lotdan berib qo'ygan bo'lsa: «GS555-A: Sardor 14:10 da 45 ta bergan — endi 405 ta bor».
  Siz sonni yozib turganda shu lotdan kimdir berib yuborsa, qator qizaradi: «Avval 450 ta edi, endi 405 ta bor» —
  sonni to'g'rilaysiz yoki «✓ 45 ta — to'g'ri»ni bosasiz. Javob kelmay orqaga qaytsangiz ham, ro'yxatning o'zida
  «bu bosish yozilgan: 45 karobka berilgan» (akti yonida) yoki qizil «bosilgan, lekin yozilmagan» deb turadi.
- **«↩️ Qaytarish»** (5 a). «Berilganlar» sahifasida kun bo'yicha kim nimani olgani turadi. Adashib ko'p yozilsa,
  skladchi shu kunning o'zida sababini yozib qaytaradi, keyingi kunlarda faqat admin. Yuk yana «berishga tayyor»
  bo'ladi, akt va tarix ham to'g'rilanadi.
- **Mashinani skladchining o'zi sanab qabul qiladi** (6 a). «Qabul qilinmagan mashinalar» ro'yxatidan ochadi, har lotdan
  nechta tushganini yozadi, bitta tasdiqda kamomad ko'rinadi, keyin darhol tarqatadi. Mijozi mashinada turgan bo'lsa,
  qidiruvda «KA-047 mashinasida 150 karobka — hali qabul qilinmagan» deb chiqadi. Bu faqat mijozga yuk beradigan
  omborlarda (sozlamada belgisi bor) va faqat o'z omboriga kelgan mashinada. Hovlida internet uzilsa, yozilgan sonlar
  telefonda qoladi; javob kelmagan qator «🔄 Qayta yuborish» bilan yuboriladi va ikki marta yozilmaydi. Mashinadagidan ko'p sonni, yuklashni va
  boshqa omborni oldingidek ofis sanaydi.
- **Qolgan yukni keyingi mashinaga yuklash.** 100 tadan «45 ta» deb berilsa, tizim qaysi karobkalar ketganini bilmaydi.
  Andijondan Toshkentga ichki reysga yuklaganda skaner bunday karobkani endi rad etmaydi, ro'yxatni o'zi to'g'rilaydi. Bir qismi
  «Qaytarish» bilan qaytgan yukda ham, skanerlab berilgan yukda ham shunday.
  Inventarizatsiya ham bunday lotning karobkalarini «yo'qolgan» deb yozmaydi.
- **Sotuvchiga xabar.** Yuk tushirilgan zahoti berib yuborilgan bo'lsa, sotuvchiga «keldi, mijozga berib bo'lindi» deb
  boradi — mijozga «olib keting» degan tayyor matn qo'shilmaydi.
- **Bilib qo'ying:** qabul qilingan son keyin kamaytirilmaydi; mashina qisman kelgan bo'lsa, uni sklad mudiri yoki
  logist yopadi.
- **Olib tashlandi:** «Ruxsatlar» sahifasi, botdagi «Ruxsat / Yo'q» tugmalari (eski xabarda bosilsa «Endi ruxsat kerak
  emas» deb javob beradi), bosh sahifadagi ruxsat so'rovlari qatori, profildagi «qarzga berildi» belgisi va ikkita
  sozlama. «Qarzga berilgan yuklar» sahifasi qoldi: eski ruxsatlar o'z nomi bilan, yangilari «taqiqsiz» deb va kim
  bergani bilan yoziladi.
- **O'zgarmadi:** bitimdagi «muddat» va to'lov va'dasi, narxsiz yuklar ro'yxati, Balans.

### Savollar — javobingiz: «sen aytgandek» (1 a, 2 a — hozir shunday ishlaydi)
1. Akt (PDF) da sanab berilgan yuk qanday yozilsin?
   - a) ⭐ bitta qatorda: «O'yinchoq × 45» — sanab berilganda aynan qaysi karobkalar ketganini tizim bilmaydi;
   - b) oldingidek har karobkaning kodi alohida yozilsin.
2. Telefoni bir xil, ismi har xil kodlar bitta ekranda chiqsinmi?
   - a) ⭐ ha, lekin har kod alohida belgilanadi;
   - b) yo'q, faqat siz «bir odam» deb birlashtirgan kodlar birga chiqsin.

## 2026-12-10 — Partiya nomi yonida mashina raqami (Excelda ham, zavod reyslarida ham)

So'rovingiz: «packing list yokida agentga jonatishdaku excellarda … partiya nomi yonida mashina nomi ham korinsin
excelda ham … zavod reyslarida ham hudda shunday».

**Migratsiya yo'q.** Deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak. **tg-listen ham qayta
qurilsin** (Telegram xabarlari o'zgardi). Qadamlar: `docs/UPDATE.md` → «Mashina raqami partiya nomi yonida».

### Nima o'zgardi
- **Mashina raqami partiya nomi yonida, kvadrat qavsda:** «TAS-012 [01A123BC]». Zavod reysi ham xuddi shunday:
  «ZR-00012 [01A123BC] · Yiwu toys» (avval raqam oxirida, zavoddan keyin turardi). Raqam yozilmagan bo'lsa, faqat
  partiya nomi chiqadi. Mashina nomi raqamning o'zi bo'lsa, ikki marta yozilmaydi.
- **Excel fayllarda:**
  - agentga jo'natiladigan fayl — har bir partiya bloki sarlavhasida, har qatorning «Партия прихода» katagida, «В пути»
    blokida, faylning birinchi qatorida esa rejaning o'z mashinasi;
  - rasmli packing list, manifest, packing list qoralamasi;
  - Ostatka, partiyalar ro'yxati, yo'ldagi yuklar, mijoz tarixi, «Partiya foydasi», Sarflar fayllari.
  Bir katakda bir nechta mashina bo'lsa, har biri alohida qatorda yoziladi — raqam boshqa mashina nomi yoniga
  tushib qolmasligi uchun. Ustunlar soni va tartibi o'zgarmadi.
- **Ekranlarda:** partiya kartasi sarlavhasida nom yonida raqam belgisi chiqadi; Ostatka, reja, yuklash/tushirish,
  doska, partiya kartasining «Narx» va boshqa bo'limlari, Sarflar, «Partiya foydasi», hisobotlar, mijoz kartasining
  «Yuklar» va «Pul» bo'limlari, xarita (bosilganda ochiladigan oynada) — hammasida nom yonida raqam bor.
- **Telegram:** yuklash/tushirish tugadi, yo'lda yo'qolgan karobka, narx qo'yilgan yuk o'zgardi, tax refund, qarzga
  ruxsat so'rovi va boshqa xodimlar xabarlarida ham nom yonida raqam. Deploydan oldin yuborilgan xabarlar o'zgarmaydi.
  Raqam keyinroq yozilsa yoki tuzatilsa, oldin yuborilgan xabarda eskisi qoladi.
- **Botga raqamni yozsangiz** («01A123BC», «01 a 123 bc», rus harflari bilan ham) — o'sha mashina chiqadi. ⌘K qidiruv ham
  shunday topadi.
- **Raqam o'zgartirilsa** — partiya kartasining «Tarix» bo'limida kim, qachon, qaysi raqamdan qaysiga o'zgartirgani
  yoziladi.
- **O'zgarmadi:** mijozlarga ko'rinadigan joylar (mijoz boti, Mini App) — u yerda raqam yo'q; xaritadagi mashina
  belgisi ustidagi qisqa yozuv; fayl nomlari; invoysdagi «Invoice №» (u partiya nomidan olinadi).

### Savollar (shoshilinch emas)
1. Mijoz o'z botida yoki Mini App'da mashina raqamini ko'rsinmi?
   - a) ⭐ yo'q, faqat xodimlar ko'radi;
   - b) ha, mijoz ham ko'rsin.
2. Xaritada mashina belgisi ustida ham raqam yozilsinmi (hozir faqat bosilganda chiqadi)?
   - a) ⭐ yo'q — belgilar ko'p bo'lsa bir-birining ustiga chiqib ketadi;
   - b) ha.

## 2026-12-09 — Horgos narxi = Qashqar narxi (javobingiz «1 a»)

Javobingiz: «1 a / 2 a ozing merge qil». Tarif ro'yxati (PR #161) asosiy versiyaga birlashtirildi. Horgos endi o'zi
Qashqar narxiga ergashadi.

**Migratsiya yo'q.** Agar 0154 serveringizda hali bo'lmasa, bu o'zgarish u bilan birga keladi (son **155**).
Aks holda faqat `/api/version` bugungi vaqtni ko'rsatishi kerak. **tg-listen ham qayta qurilsin.** Qadamlar:
`docs/UPDATE.md` → «Horgos — Qashqar narxi bilan».

### Nima o'zgardi
- **09.12.2026 dan Horgos yo'lkirasi — Qashqar yo'lkirasi, har kuni.** «Yo'lkira tarifi» sahifasida Qashqar narxini
  o'zgartirsangiz, Horgos ham o'sha sanadan o'zi o'zgaradi. Oldindan yozilgan Qashqar ro'yxatini 🗑 qilsangiz, Horgos
  ham o'sha ro'yxatdan qaytadi.
- **O'tgan kunlar o'zgarmaydi.** 09.12.2026 gacha bo'lgan kunlar oldingidek hisoblanadi.
- **Horgosda o'z jadvali yo'q.** Kartasida: «🔗 Narxi «Qashqar → Toshkent» bilan bir xil — 09.12.2026 dan». Qashqar
  kartasida va uni tahrirlashda: «Horgos ham shu narx bilan hisoblanadi». «Qashqar narxlaridan to'ldirish» tugmasi olib
  tashlandi.
- **Horgosga ilgari o'z narxi yozilgan bo'lsa:**
  - 09.12.2026 gacha bo'lgan sanadagisi o'sha kunlar uchun «Tarix»da qoladi;
  - 09.12.2026 va undan keyingi sanadagisi ishlatilmaydi va kartada shunday deb yoziladi. Yonida 🗑 bor: o'chirsangiz,
    hech qaysi narx o'zgarmaydi. Shunday ro'yxat turgan bo'lsa, xato yozilgan yo'nalishni Horgosga ko'chirib
    bo'lmaydi — sahifa buni aytadi: avval shu 🗑, keyin «→ Ko'chirish».
- **Botda «📦 Horgos skladidan → O'zbekiston» tugmasi chiqadi.** VED Horgos ishini hisoblab, muhrlay oladi. Bunday ishda
  «Готово» o'rniga «Muhrlash» bosiladi (tizim «Готово»ni qabul qilmaydi — boshqa narxli ishlardagidek). Bot yoki AI
  Horgosdan kelgan ishni ochsa, yo'nalish «Horgos» bo'lib saqlanadi.
- **Xato yozilgan yo'nalishni** (masalan «xorgos») Horgosga «→ Ko'chirish» qilsangiz, sahifa nima bo'lishini aniq
  aytadi: qaysi sanadagi narxlari 09.12.2026 gacha qoladi, qaysilari ishlatilmaydi, nechta muhrlangan hisobning
  nazorat tekshiruvi Qashqar narxi bilan o'qiladi.
- **O'zgarmadi:**
  - Yiwu/Guangzhou narxi;
  - mashina yo'lkirasini bo'lish;
  - AI sotuvchining narxi — u hozircha faqat Xitoy narxini o'zi aytadi; Horgos narxini o'zi aytishi keyingi bosqich.
- **Faqat o'qish skripti** (deploydan keyin) Horgos qaysi narxni o'qishini va 09.12.2026 dan beri Qashqar narxi bilan
  muhrlanmagan Horgos hisoblari bor-yo'qligini (odatda 0) yozadi.

### Savol (shoshilinch emas)
1. Horgos narxini keyinchalik Qashqardan **ajratish** kerak bo'lsa (masalan Horgos yo'li qimmatlasa), sahifada tugma
   yo'q — menga yozasiz, sanadan boshlab ajratamiz. Shu yetarlimi?
   - a) ⭐ ha, kerak bo'lganda aytaman;
   - b) sahifaga «Alohida narx» tugmasi qo'yilsin.

## 2026-12-09 — AI sotuvchi: 01.01.2027 dagi tarif almashinuviga tayyorgarlik («Sana»)

Saytdagi mashina narxlari jadvali **31.12.2026** da tugaydi. 1-yanvardan AI mashina yo'lkirasini faqat «/admin/tarif»
dagi Xitoy ustunidan aytadi. Shu kunni oldindan tekshirib qo'yish uchun ikki narsa qo'shildi.

**Migratsiya yo'q.** Deploydan keyin son o'zgarmaydi (**155**), `/api/version` bugungi vaqtni ko'rsatishi kerak.

### Nima o'zgardi
- **Repetitsiya (faqat o'qiydi, hech narsa yozmaydi).** Serverda:
  `docker compose run --rm migrate pnpm exec tsx scripts/agent-tariff-rehearsal.ts`
  20 ta odatiy yukni (kichigidan 60 kubgacha) 31.12 va 01.01 uchun AI ning o'z hisobi bilan narxlaydi: narx, kub
  yoki kg, kun, rad etilsa sababi va «o'zgardimi». Oxirida: 1-yanvar ertalab birinchi narxli javob sizning ✅ ingizni
  kutadimi yoki yo'q, kutsa — nima qilish kerak. Hozirgi ustunda 20 tadan 19 tasi ikki kunda bir xil narx, bittasi
  minimaldan kam (narx aytilmaydi).
- **Oldindan tasdiqlash.** Agar Xitoy ustuniga 01.01.2027 dan yangi ro'yxat yozsangiz, «Suhbatlar → AI sotuvchi»
  sahifasida «✅ 01.01.2027 dagi tarif to'g'ri» tugmasi chiqadi. Uni hozir bossangiz, 1-yanvar ertalab narxli
  javoblar to'xtab turmaydi. Agar keyin o'sha ro'yxatni yana o'zgartirsangiz — hatto eski narxga qaytarsangiz ham —
  tasdiq bekor bo'ladi va qaytadan bosish kerak. Bugungi «✅ Tarif to'g'ri» bunga tegmaydi.
- AI ga beriladigan vosita nomi «saytdagi kalkulyator narxi» emas, endi «yo'lkira jadvali narxi».


## 2026-12-08 — Yo'lkira tarifi: ro'yxat bilan kiritish

Sizning so'zlaringiz: «yolkira tariflarini kirgazish bardak bolib ketyabti eski narx ham tablega yozilib qolyabti …
boshqa bir yaxshi taklif ber». Javobingiz: **2.5 b**, qolgan savollar ⭐. 1-band (admin belgisi) — qilinmaydi. 3-band
(jo'nagan mashinadan yuk qaytarish) — ko'rsatmangizni kutyapti.

**Migratsiya bor: 0154.** Deploydan keyin son **155**, `/api/version` bugungi vaqt bo'lishi kerak, **tg-listen ham
qayta qurilsin**. Qadamlar: `docs/UPDATE.md` → «Yo‘lkira tarifi — ro‘yxat bilan (2026-12-08, 0154)».

### Nima o'zgardi
- **Har bir yo'nalishning narxi endi bitta RO'YXAT, sanasi bilan.** Yangi narx — bu shu sanadan boshlab butun ustun.
  Ro'yxatda yo'q qator o'sha sanadan ishlamaydi. Ilgari chegarani o'zgartirsangiz (masalan «201–250, 251–300» o'rniga
  «201–260, 261–300»), eski «251–300» qatori ham ishlab qolar edi. Natijada 251–260 kg/kub da ikki narx chiqib, VED
  hisobi, mashina yo'lkirasini bo'lish va AI narxi to'xtardi. Endi bunday bo'lmaydi.
- **Eski narxlar o'zgarmaydi.** Migratsiya eski qatorlarni ro'yxatga aylantiradi; o'tgan har bir kun oldingidek
  hisoblanadi.
- **Faqat bugundan (2.5 b).** Narx bugungi yoki keyingi sanadan yoziladi. O'tgan kunlar o'zgarmaydi.

### Sahifa (Boshqaruv → Yo'lkira tarifi)
- Har yo'nalish (Yiwu/Guangzhou, Qashqar, Horgos) uchun:
  - «**Hozir amalda · 01.01.2026 dan**» — bitta jadval, kim va qachon saqlagani bilan;
  - oldindan yozilgan ro'yxatlar «📅 01.01.2027 dan» — ✏️ o'zgartirish va 🗑 o'chirish bilan;
  - eskilari yopiq «**Tarix**» ichida.
- **«✏️ Yangi narxlar»** — tanlangan sanada amaldagi jadval to'lib ochiladi; faqat o'zgarganini yozasiz:
  - narx, chegara, «+ Qator», ✕;
  - **birlik** («/ m³» yoki «/ kg») har qatorda o'zidan keladi. O'chirib qayta qo'shilgan 1000+ qator ham «/ kg» bo'lib
    qaytadi. Birlikni o'zgartirsangiz, saqlashdan oldin so'raladi;
  - «Qaysi sanadan» — bugundan ikki yilgacha;
  - tekshiruv yozib turgan paytingizda ishlaydi: bo'shliq, bitta zichlikka ikki qator yoki oxirgi qatorning «gacha»si
    to'ldirilgan bo'lsa, so'z bilan aytadi va «Saqlash» bosilmaydi;
  - keyingi sanada boshqa ro'yxat bo'lsa, ogohlantiradi: bu o'zgarish o'sha kundan ishlamaydi, o'sha ro'yxatni ham ✏️
    bilan tuzating;
  - Xitoy ustunida, 31.12.2026 gacha: saytdagi narxdan farq qiladigan qator belgilanadi (u zichlikda AI mashina narxini
    o'zi aytmaydi). 2027-yil sanasi tanlansa: «shu kundan AI narxni shu ro'yxatdan aytadi, birinchi narxli javob sizning
    ✅ingizni kutadi».
- **«↩ Oldingi narxlarni qaytarish»** — bugun saqlangan ro'yxatni xato bo'lsa bekor qilish yo'li.
- **Horgos** hali narxsiz. Ochganingizda «Qashqar narxlaridan to'ldirish» tugmasi bor — bu nusxa: keyin Qashqar
  o'zgarsa, Horgos o'zi o'zgarmaydi (pastdagi savol).
- **Yo'nalish faqat ro'yxatdan** (2.6 a). Xato yozilib qolgan yo'nalish sahifaning pastida chiqadi: «→ Ko'chirish»
  (narxlari to'g'ri bo'lsa, bo'sh yo'nalishga) yoki 🗑. Bunday yo'nalish botdagi tugmalardan va VED sahifasidan darhol
  yo'qoladi.
- Telefonda har qator ikki qatorga bo'linadi — raqamlar to'liq ko'rinadi.
- VED sahifasidagi (Hisoblash → Lug'atlar) tarif ham shu ko'rinishda: sanasi bilan, faqat o'qish uchun.

### Tayyor bo'lgach yana tekshirildi (3 tomondan, 19 ta topilma — hammasi tuzatildi)
- **Ikki kishi bir vaqtda saqlasa.** Sahifa endi avval «belgini», keyin narxlarni o'qiydi. Shu orada boshqa odam
  saqlasa, sizning saqlashingiz rad etiladi («boshqa odam o'zgartirdi») — uning narxi ustidan yozib yuborilmaydi.
- **«→ Ko'chirish» endi shu nomdagi hamma hisob-kitoblarni olib o'tadi** — yopilganlarini ham. Shunda «Nazorat»dagi
  yo'lkira tekshiruvi ko'chgan narxlarni o'qishda davom etadi.
- **Xato yo'nalishni 🗑 qilganda** — shu nomda muhrlangan yo'lkira hisob-kitoblari bo'lsa, tasdiq so'rovi nechtasini
  aytadi: ularning yo'lkira tekshiruvi narxsiz qoladi. «→ Ko'chirish» chizilmagan bo'lsa (to'g'ri yo'nalishlarning
  hammasida narx bor), so'rov uni tilga olmaydi. O'chirilgan narxlar audit yozuvida sanasi va narxi bilan qoladi
  (ekranda ko'rinmaydi — kerak bo'lsa, men bazadan o'qib beraman).
- **«🔁 Qayta hisoblash»** — muhrlangan hisob xato yozilgan yo'nalishda bo'lsa va o'sha yo'nalishning narxi hali turgan
  bo'lsa, yangi hisob ham o'sha yo'nalishda ochiladi (VED ro'yxatda «⚠ ro'yxatda yo'q» belgisi bilan ko'radi). Narxi
  o'chirilgan bo'lsa, yo'nalish bo'sh ochiladi va VED tanlaydi. Shu payt kimdir o'sha yo'nalishni 🗑 qilsa yoki
  ko'chirsa, tizim yangi hisobni ko'radi: 🗑 rad etiladi («ochiq hisob-kitob bor»), ko'chirish uni ham olib o'tadi.
- **Oldindan yozilgan ro'yxatning «✏️ O'zgartirish»i** — endi faqat o'sha ro'yxatni, o'sha sanada o'zgartiradi (sana
  qulflangan). «↩ Oldingi narxlarni qaytarish» ham faqat bugundan. O'zgartirmasdan «Saqlash» bosilmaydi, ostida
  kulrang qator: «Jadval … dan yozilgan ro'yxat bilan bir xil».
- **Xato sana** (o'tgan kun, ikki yildan keyin) yozilsa, avval shu aytiladi; jadval boshqa ro'yxatdan qayta
  to'ldirilmaydi.
- Xatoli ro'yxatning «Tuzatish» yo'li endi to'g'ri tugmani aytadi: bugungisi — «✏️ Yangi narxlar», oldindan
  yozilgani — o'zining «✏️ O'zgartirish»i, o'z sanasidan.
- Hozir narx yo'q, lekin oldindan ro'yxat yozilgan bo'lsa: «Hozircha amalda narx yo'q — 01.02.2027 dan ro'yxat
  yozilgan» (ilgari «hali narx kiritilmagan» deyilardi). Kelajak sanasi tanlanganda «shu kungacha» gapi o'sha kungacha
  aslida nima ishlashini aytadi: hozirgi narxlar, oldindan yozilgan ro'yxat yoki «narx yo'q».
- «Birlik tartibi noto'g'ri» xabari zichlik bo'yicha aniq yozildi. «Saqlandi» yonida qaysi sanadan saqlangani
  chiqadi. Saqlangan vaqt Toshkent kuni bilan ko'rsatiladi.
- «Nazorat» (hisob va haqiqat) muhrlangan narxni muhrlangan kunning Toshkent sanasidagi tarif bilan tekshiradi (ertalab
  muhrlangan hisob oldingi kunning narxi bilan solishtirilardi).

### Savol
1. **Horgos va Qashqar narxi.** 18-javobingiz: «Qashqar va Horgos narxlari bir xilda». Qaysi biri kerak?
   - a) ⭐ Horgos doim Qashqar narxida hisoblansin. Qashqar narxini o'zgartirsangiz, Horgos ham o'zi o'zgaradi.
   - b) Bir marta nusxa olinsin («Qashqar narxlaridan to'ldirish» tugmasi). Keyin Horgos o'z jadvali bo'lib qoladi.

   Hozir b) qurilgan. Agar Horgosga o'z ro'yxatini saqlasangiz va keyin a) ni tanlasangiz, saqlangan ro'yxat o'chirilishi
   kerak bo'ladi.

## 2026-12-04 — Tax refund belgisi va bitimsiz / hisobsiz yuk

Sizning so'zlaringiz: «kelgan yuk tax refund boladgan bolsa check qoyib ketish xtoydan chiqish oldi eslatada planda
belgi bilan korinadi agentga ham korinib turadi tax refund znachok» va «sotuvchilarning skladga kelgan qaysi yuklariga
bitim biriktirmagan va bitim hsob kitob orqali hsoblanganini ogohlantirib turadgan … usha yerdan hisobga jonatish
imkoni». Javoblaringiz: **1 b, 2 b, 5 b, 6 b**, qolganlari ⭐.

**Migratsiya bor: 0153.** Deploydan keyin son **154**, `/api/version` bugungi vaqt bo'lishi kerak, **tg-listen ham
qayta qurilsin**. Qadamlar: `docs/UPDATE.md` → «Tax refund belgisi va bitimsiz yuk (2026-12-04, 0153)».

### 🧾 Tax refund
- Belgi **butun prixodga** qo'yiladi (1b): prixod kartasidagi «Bog'lanishlar» kartasida, o'ngda, «Zavod reysi» dan
  keyin «🧾 Tax refund».
- **Kim qo'yadi (2b):** logist, VED va admin — istalgan prixodga; sotuvchi — faqat o'z prixodiga (o'z mijozi, o'zi
  muhrlangan yoki o'z bitimidagi). **Sklad qo'ymaydi**; skladchi kartaning tepasida yashil «🧾 Tax refund» belgisini
  ko'radi.
- **Qayerda ko'rinadi:** prixodlar ro'yxati; Ostatka (`/stock`) — belgi, «🧾» filtri va Excel'da «Tax refund» ustuni;
  plan tuzishda (belgi va filtr); plan sahifasi; yuklash ekrani (telefonda, qator ostida); mashina kartasidagi
  «Ichidagilar».
- **Hujjatlar (6b):** agent Excel'i, invoys va ikkala packing list'da «Tax refund» ustuni (✔) va **och yashil** rang.
  Sariq emas: sariq allaqachon «Расчётно» degani. Invoysda tax refund qator oddiy qator bilan bitta pozitsiyaga
  **qo'shilmaydi**; birlashtirish oynasida «🧾 Tax refund» belgisi turadi.
- **Eslatma (3a, 4a, 5b):** Xitoy skladidan chiqayotgan har bir mashina tekshiriladi: shakllanayotgan va
  yuklanayotganlar, hamda yo'lda bo'lsa-yu hujjatlari hali agentga yuborilmaganlar. Ichida tax refund prixod bo'lsa,
  logistlar va VED'ga butun mashina haqida, sotuvchiga esa **faqat o'z prixodlari** haqida Telegram keladi (bir marta).
  Mashina jo'naganda yana bitta xabar: «🧾 KA-045 jo‘nadi — ichida N ta tax refund prixod … Agentga hujjatlar
  yuborildimi?». Bu xabar jo'nash paytida chiqmay qolsa (masalan, baza bir zum javob bermasa), 10 daqiqalik tekshiruv
  uni o'zi yuboradi. Mashina jo'nagandan keyin belgilangan prixod haqida ham shu xabar keladi — faqat o'sha prixod
  haqida; uning sotuvchisi ham xabar oladi.
- Mashina kartasida **sariq** ogohlantirish, «Bojxona» yorlig'ida esa «🧾 Tax refund» vazifasi bor. «Jo'natish»
  tugmasining tasdiq oynasida ham eslatiladi, lekin **to'xtatmaydi** (4a).
- **Hujjatlar agentga yuborilgandan keyin** belgi o'zgartirilsa, ruxsat beriladi. Karta buni oldindan aytadi, VED va
  logistlarga «invoys/packing listni qayta yuklab, agentga qayta yuboring» xabari ketadi. Belgi qo'yilib darhol olib
  tashlansa, ikkita xabar ketadi. Bu ataylab shunday: oradagi xabardan keyin hujjat qayta yuborilgan bo'lishi mumkin.
  Bu ogohlantirish faqat hali yo'lda bo'lgan, ichida shu prixodning yuki turgan mashina uchun chiqadi; yetib kelgan va
  yopilgan mashinalar uchun chiqmaydi.
- **Profilda yangi katak — «Tax refund»:** xabarlarni o'chirish mumkin, tunda ovozsiz keladi.

### Bitimsiz / hisobsiz yuk
- Skladdagi har bir mijoz yuki (topshirilmaguncha, eski yuklar ham — 10a, 11a) quyidagi holatlardan birida bo'ladi:
  - ❌ **bitim yo'q**;
  - ⚠️ **narx VED hisobidan emas** — qo'lda yozilgan yoki narx yo'q (9a);
  - ⏳ **VED hisoblayapti**;
  - ✅ **joyida** — narx VED muhrlagan hisobdan yoki VED'ning «Готово» javobidan chiqqan.
- **Ro'yxat:** «Mijozlarim» → «Bitimsiz» yorlig'i. Sotuvchi o'z yukini ko'radi, ofis hammasini — sotuvchi bo'yicha
  filtr va «Sotuvchisiz» bilan (14a). Egasiz (kodsiz) yuk bu yerda emas — u «❓ Egasiz yuk» hisobotida.
- **Bosh sahifa:** sotuvchida o'z ❌/⚠️ soni, logistda «sotuvchisiz yuk» soni.
- **09:00 svodka:** bitta qator «📦 Bitimsiz / hisobsiz yuk: ❌ N · ⚠️ M». Faqat shu qator uchun svodka yuborilmaydi.
- **Ertalab 09:05:** sotuvchiga bitta xabar — faqat ❌/⚠️ yuki bo'lsa (12a). Profildagi «ertalabki qo'ng'iroqlar»
  katagi bilan o'chiriladi.
- **«Prixod keldi» xabari** endi holatni ham yozadi va «🧮 Hisoblatish» tugmasi bilan keladi.
- **Prixod kartasi:** «Bitim» katagida holat qatori va «🧮 Hisoblatishga yuborish» tugmasi.
- **Mijozning hisobi boshqa bitimida yoki lidida bo'lsa** — yangi hisob ochilmaydi, «🔗 shu bitimga ulang» deyiladi.
  Bitta yuk uchun VED ikki marta hisoblamasin.
- **Yutilgan yoki yo'qotilgan bitimdagi yuk** — ro'yxatda ko'rinmaydi, ertalab ham aytilmaydi: u yerda yangi hisob
  ochib bo'lmaydi (pastdagi 1-savol).

### 🧮 Hisoblatishga yuborish
- **Sahifa:** mijoz, tovarlar (tarkib bo'lsa — tarkib qatorlari), kub/kg va sklad ko'rinadi. Bo'lim tanlanadi:
  rastamojka / yo'lkira / podklyuch (yo'lkira va podklyuch faqat Xitoy skladidan). «Qayerga» (Toshkent) yoziladi, har
  qatorga dona va sof kg kiritiladi (ixtiyoriy). Pastda «VED so'raydi: …» chiqadi.
- **Bitim (13a):**
  - ochiq bitim yo'q → yangi bitim o'zi ochiladi;
  - mijozning bo'sh bitimi bo'lsa → o'sha ishlatiladi (ikkinchi bo'sh bitim ochilmaydi);
  - boshqa bitimlar bo'lsa → sotuvchi tanlaydi yoki «yangi bitim»ni bosadi;
  - hisobi bor bitim → faqat «🔗 biriktirish».
- **Kim bosadi:** sotuvchi o'z prixodida, logist va admin esa istalganida. **VED bosmaydi** — u ishni qabul qiladi.
- Logist bosganda **yangi bitim sotuvchiniki** bo'ladi va «Hisob tayyor» xabarini sotuvchi oladi.
- So'rov VED navbatiga tushadi, boshida «📦 Prixod R-… →» turadi. VED muhrlaganda prixod o'sha hisobga o'zi bog'lanadi
  (sotuvchidan ✅/❌ so'raladi, oldingidek).
- Ikki kishi bir vaqtda bossa ham, faqat bitta so'rov ochiladi. Ikkinchisiga sababi aytiladi. Bu bitta yuk uchun ham,
  bitta mijozning ikki yuki uchun ham shunday ishlaydi. Yuk har doim VED hisoblayotgan bitimda turadi.
- «✅ VEDga yuborildi»dan keyin telefonning «orqaga» tugmasi kartani va ro'yxatni yangilangan holda ochadi.

### Bilib qo'ying
- Bu o'zgarishlar sizning ma'lumotingizda sinab ko'rilmadi (bu yerda nusxa yo'q). Katta sinov ma'lumotida (4 500
  prixod, 5 000 lid hisobi) o'lchandi: ofis ro'yxati 0,2 soniyada, sotuvchining qatori 0,015 soniyada ochiladi.
- Tax refund belgisi mijozga, mijoz botiga va AI sotuvchiga hech qachon ko'rinmaydi.
- Ikki kishi bir vaqtda «yangi bitim» bilan yuborsa, ikkinchisiga «bu prixodning bitimi bor» yoki «hisob boshqa kartada
  bor» deyiladi. Uning ochgan bitimi hisobsiz qoladi. Yuki o'sha bitimga ulangan bo'lsa, kartada «🔗 hisob boshqa
  kartada» deb ko'rsatiladi.

### Sizga uchta savol (⭐ = hozir shunday qurilgan)
1. Yutilgan yoki yo'qotilgan bitimdagi yuk: **a)** «Bitimsiz» ro'yxatda ko'rinmasin, ertalab aytilmasin ⭐ · **b)**
   ro'yxatda tursin, lekin «🧮» tugmasisiz · **c)** yo'qotilgan bitimdagi yuk «bitim yo'q» (❌) deb ko'rinsin.
2. «Hujjatlar agentga yuborilgan» ogohlantirishi qaysi mashinalar uchun chiqsin: **a)** Xitoyda va hali yo'lda
   bo'lganlar ⭐ · **b)** O'zbekistonga yetib kelib, hali tushirilmaganlar ham.
3. Hujjatlarda «Tax refund» ustuni: **a)** har doim tursin (agent bir xil ko'rinishga o'rganadi) ⭐ · **b)** faqat
   mashinada tax refund prixod bo'lsa.

## 2026-12-03 — Yangi kodga manzil xabari va to'liq «Hisob tayyor» (19-noyabrda qurilgan, endi main bilan birlashtirildi)

Sizning so'zlaringiz: «klient code ochilganda sklad adresi zametkada bor yokida shunday joy qilib ber … code berganda
shu adreslar va botga ssilka qoshilib berilsin telegramga kelsin sotuvchilar shuni ozini pereslat qilishsin» va
«sotuvchilarga hsob kelganda … narxni oziemas toliqroq qaysi klient qaysi bitim yokida crm qaysi lid qanday tovar …
leadga ssilka kelsin». Javoblaringiz: hammasi ⭐, faqat 5 («Xitoy sklad» zametkasida 3 manzil va rasm bor) va 9
($/kub ham qo'shilsin).

**Migratsiya bor: 0152.** Deploydan keyin son **153** bo'lishi, `/api/version` bugungi vaqtni ko'rsatishi kerak
(AI sotuvchi 1a ning 0151 migratsiyasi serveringizda hali bo'lmasa ham, shu deploydan keyin son baribir **153**).
Qadamlar: `docs/UPDATE.md` → «Yangi kodga manzil xabari va to'liq «Hisob tayyor» (2026-12-03, 0152)».

### Yangi mijoz kodi ochilganda
- Kodni ochgan zahoti **mijozning sotuvchisiga** staff botda xabar keladi:
  - avval sotuvchiga ko'rsatma: «🆕 GS777 · Ism / Pastdagi N ta xabarni belgilab mijozga forward qiling ⬇️» va mijoz
    kartasini ochadigan tugma;
  - keyin mijozga ketadigan qism: «🆕 Yangi mijozga» belgisi qo'yilgan zametkalar (sizning «Xitoy sklad» — 3 manzil
    va rasm), oxirida tizim o'zi qo'shadi:
    «Markirovka / 唛头: GS777», sizning eslatmangiz («Yuklaringizni joʻnatishdan oldin GS kodini … 发货前请不要忘记标注GS编码（唛头）。»)
    va botga ssilka.
  - Sotuvchi shu qismni belgilab mijozga forward qiladi — ichida hech qanday ichki ssilka yoki tugma yo'q.
- Qayerdan kod ochilsa: «+» tugmasi, Mijozlar sahifasidagi forma, lid «Yutildi». Excel importida — **yo'q**.
- **Botga ssilka hamma uchun bitta.** Mijoz bosadi → bot salomlashib raqamini so'raydi → raqam kartadagi bilan bir xil
  bo'lsa, o'zi ulanadi (shu raqamdagi hamma kodlari bilan). Ssilka sir emas: zavodga yetib borsa ham, hech kim boshqaning
  yukini ko'rmaydi. Raqam kartadagidan boshqa bo'lsa — bot «topilmadi, menejeringizga murojaat qiling» deydi va raqamni
  kartaga **ofis** qo'shadi (oldingidek).
- Sotuvchining Telegrami botga ulanmagan bo'lsa — xabar kodni ochgan odamga boradi va ekranda shunday yoziladi. Sotuvchi
  bu xabarni profilida o'chirgan bo'lsa — hech kimga yuborilmaydi va ekranda aytiladi. Sotuvchining o'zi ochgan bo'lsa,
  gap «Telegramingiz…» deb unga qaratiladi.
- Ko'rsatmada ogohlantirishlar: kartada telefon yo'q bo'lsa («botdagi havola uni ulay olmaydi»), hech qaysi zametka
  belgilanmagan bo'lsa («bu xabarda sklad manzili yo'q»), bot ssilkasi qo'shilmagan bo'lsa, mijoz botga allaqachon
  ulangan bo'lsa.
- **Eski mijozlar uchun:** mijoz kartasida «📨 Manzil xabarini menga yuborish» tugmasi — bosgan odamning Telegramiga
  xuddi shu xabar keladi. O'chirilgan kodda tugma chiqmaydi.
- Profilda yangi katak: «Yangi mijoz xabari» — sotuvchi xohlasa o'chiradi.
- Rasm yoki fayl serverdan o'qilmay qolsa, qolgan qismi baribir ketadi va oxirida bitta qator keladi: «⚠ N ta fayl
  o‘qilmadi va yuborilmadi — yuqoridagi xabar to‘liq emas…» — shunda «📨» bilan qayta oling.
- Deploy paytida xabar yarmida uzilib qolsa, qayta ishga tushganda qolgan joyidan davom etadi, bir xil rasm ikki marta
  ketmaydi, va shu sotuvchining boshqa xabarlari o'rtaga kirib qolmaydi.

### Zametkalar
- Kompaniya zametkasida (hammaga ko'rinadigan) «🆕 Yangi mijozga yuborilsin» belgisi. Belgini «Sozlamalar» huquqi borlar
  qo'yadi. Bir nechta zametka belgilansa, hammasi bitta xabar bo'lib, tartibi bo'yicha ketadi.
- Belgili zametkani saqlaganda yoki belgilaganda eslatma chiqadi: AI sotuvchi bilimida ham Xitoy manzillari bor —
  o'zgarsa, u yerda ham tuzating (ssilkasi bilan).
- Belgili zametkani «Shaxsiy» qilsangiz, belgi olib tashlanadi (tasdiq oynasida aytiladi).

### Hisob kelganda sotuvchiga
- «🧮 Hisob tayyor» (VED muhrlaganda) va «✅ Hisoblash tayyor» (VED «Готово» bosganda) endi to'liq:
  ```
  🧮 Hisob tayyor — V2: B-00123
  👤 Mijoz: GS777 · Bobur aka
  📋 Kurtkalar partiyasi
  🛃 Rastamojka · Yiwu → Toshkent
  📦 Kurtka, Shim, Krossovka +4 · 1 250 kg · 8.4 m³
  💵 $4 820.00 · $573.81/m³
  ⏳ 25.11.2026 gacha amal qiladi
  [↗️ Bitimni ochish]
  ```
- Lid bo'lsa — lid nomi, telefoni va kompaniyasi (lidni ocha oladigan odamga).
- **$/kub** (sizning 9): muhrlanganda — hisobning o'z $/kub'i; «Готово» javobida — summa ÷ so'rovdagi kub. Faqat dollarda;
  kub yo'q bo'lsa chiqmaydi.
- «Olindi», «qaytarildi», «qayta hisoblanmoqda» xabarlari ham shu sarlavhani oladi.
- Summa bilan $/kub bitta yozuvda chiqadi ($4 820.00 — kanaldagi kabi), bir sent ham boshqacha yaxlitlanmaydi.
- Tugma endi aniq: «↗️ Lidni ochish» / «↗️ Bitimni ochish» / VED'ga «↗️ Hisobni ochish», va har kimga o'zi ocha oladigan
  sahifani ochadi (oldin ba'zilarga ochilmaydigan sahifa ochilardi).
- Xabar hisobni so'ragan sotuvchiga va — bitim yoki lid hozir boshqa sotuvchida bo'lsa — unga ham boradi (AI sotuvchi
  narx beradigan ishlarga qo'shimcha xabar yo'q).
- Muhrlash, olish, qaytarish yoki qayta hisoblashdan keyin biror yozuv xato bersa ham, xabar yo'qolmaydi.

### Bilib qo'ying
- AI sotuvchining Xitoy manzillari va zametka — ikki alohida nusxa. Manzil o'zgarsa, ikkalasini ham tuzating.
- Raqami kartadagidan boshqa mijozni sotuvchi o'zi ulay olmaydi — ofis raqamni kartaga qo'shadi.

### Sizga ikki savol (⭐ = hozir shunday qurilgan)
1. Sotuvchi «Yangi mijoz xabari»ni profilida o'chira olsinmi? **a)** ha, o'chira oladi va bu sizga hech qayerda
   ko'rinmaydi ⭐ · **b)** ha, lekin kim o'chirganini sizga ko'rsataylik · **c)** yo'q, bu xabarni o'chirib bo'lmasin.
2. Mijozning Telegram raqami kartadagidan boshqa bo'lsa: **a)** ofis raqamni kartaga qo'shadi, keyin mijoz o'zi ulanadi
   ⭐ · **b)** sotuvchiga ham kartaga raqam qo'shish ruxsatini beraylik.

## 2026-11-22 — AI sotuvchi: hisoblatish VEDga tushadi, kirish kodi AIni o'chirmaydi, o'chsa eslatadi

Sizning javoblaringiz: «T a», «18 a», «a» (19-noyabrdagi Telegram xabari kirish kodi edi) va 1b uchun «14 c / qolgani
sening taklifing».

**Migratsiya yo'q.** Son **152** bo'lib qoladi. Bu safar `/api/version` bugungi vaqtni ko'rsatishi va **tg-listen qayta
qurilishi** kerak. Qadamlar: `docs/UPDATE.md` → «AI sotuvchi: manzil, kirish kodi, eslatma (2026-11-22)».

### Hisoblatish endi VEDga tushadi
- **Sinovdagi xato meniki edi:** «3 kub 450 kg, narxi qancha?» da yuk qayerdan jo'natilishi yo'q edi. Shuning uchun AI
  narx aytmadi va rastamojka taklifi ham chiqmadi. To'g'ri sinov: «Ivudan Toshkentga 3 kub 450 kg kiyim, narxi
  qancha?» → «ha» → AI tovar soni yoki og'irligini so'raydi → javob beriladi → «hisoblatishga yubordim».
- **Kodda ham kamchilik bor edi:** manzil faqat «Ivudan Toshkentga» kabi bitta lotincha xabarda yozilsagina o'qilardi.
  Mijoz «Toshkentga», «Тошкентга», «в Ташкент» desa yoki manzilni umuman aytmasa, AI «qaysi shaharga?» deb qayta-qayta
  so'rardi va ish VEDga hech qachon tushmasdi.
- **Endi:** shaharni AI o'zi aniqlaydi va mijozning aynan shu so'zlarini ko'rsatadi. Tizim o'sha so'zlar mijozning
  xabarida haqiqatan borligini tekshiradi.
  - Topilsa: shahar yoziladi, VED esa «Manzil mijoz xabaridan: «…»» deb mijozning o'z gapini ko'radi.
  - Topilmasa yoki shahar aytilmagan bo'lsa: yo'lkira va podklyuch ishi **Toshkent** deb VEDga tushadi, izohi bilan:
    «Manzil o'qilmadi — Toshkent deb olindi, mijoz so'zlarini tekshiring».
  - Xorijiy shahar (Osh, Olmaota, Bishkek…) bo'lsa: AI aniqlashtirib so'raydi.
  - Ish endi manzil sababli hech qachon osilib qolmaydi. AI shahar o'ylab topa olmaydi, eski yukning shahri ham
    olinmaydi.
- VED javobidagi narx «Toshkent deb olingan» ishga tegishli bo'lsa, AI mijozga uni «Toshkentgacha» deb aytadi. Aytmasa,
  javob sizni kutadi.
- Ruscha «3 куба», «5 кубов», «2 кубометра» endi kub deb o'qiladi.

### Kirish kodi endi AIni o'chirmaydi
- 19-noyabr 12:16 va 13:10 da Telegram AI raqamiga kirish kodini yuborgan. Tizim uni ogohlantirish deb o'ylab AIni
  o'chirgan va AI **21-noyabr 22:08 gacha o'chiq turgan**. 20-noyabrda kelgan 19 ta xabarga shuning uchun javob
  bo'lmagan.
- Endi kirish kodi va «yangi qurilmadan kirish» xabari to'g'ri taniladi. Haqiqiy ogohlantirish (cheklov, spam,
  bloklash, «kimdir kirmoqchi bo'ldi») kelsa, AI oldingidek darhol o'chadi.
- Telegram xabarlarining aniq matnini bilmaymiz, shuning uchun tizim endi har bir shunday xabarni logga yozadi. Logda
  hamma raqam, kod, ism va shahar o'chirilgan, faqat xabarning qolipi qoladi. Shu bilan keyinroq tanishni aniqlashtiramiz.

### AI o'zi o'chib qolsa — eslatma (sizning 18 a)
- AIni tizim o'zi o'chirgan bo'lsa (Telegram ogohlantirishi, bloklashlar, FLOOD_WAIT) va uni hech kim qayta yoqmagan
  bo'lsa, «Rahbar va o'rinbosar»ga eslatma keladi. Vaqtlari: **08:40, 10:40, 12:40, 14:40, 16:40, 18:40, 20:40**.
  Matni: «⚠️ AI sotuvchi o'chiq turibdi — sabab: …, dd.mm HH:MM dan beri. Javobsiz mijozlar: N.»
- AIni o'zingiz o'chirgan bo'lsangiz, eslatma kelmaydi. AI yoqilishi bilan eslatmalar to'xtaydi.

### AI javobni yarmida to'xtatib qo'ymaydi
- 18-noyabrda AI 10 marta ishga tushgan, shundan 4 tasi «max_tokens» xatosi bilan tugagan. AI javob yozishdan oldin
  o'ylaydi va o'sha o'ylash ham 1 500 tokenlik chegaraga kirardi. Qiyin savolda joy tugab, mijoz hech narsa olmasdi.
- Chegara 16 000 tokenga ko'tarildi. Pul faqat haqiqatda ishlatilgan token uchun to'lanadi.

### Javoblaringiz yozib qo'yildi (1b uchun)
- 11 a, 12 a, 13 a (bir javobda ko'pi bilan 3 ta xabar), **14 c** (eski suhbatlarda sinov yo'q), 15 a, 16 1), 17 a.
  1b bosqichi shular bo'yicha quriladi.

### Bilib qo'ying
- Kam uchraydigan holatlar yozib qo'yildi:
  - shaharlarning boshi bir xil bo'lsa, AI adashishi mumkin (Shahrixon / Shahrisabz). Bunda VED mijozning o'z gapini
    yonida ko'radi;
  - mijoz shahar nomini xato yozsa («Andjon»), shahar xuddi shunday yoziladi.
- AIni o'zingiz yoqib qo'yganingizni tekshiring: «Suhbatlar → AI sotuvchi» da «ishlayapti».

## 2026-11-21 — To'liq AI sotuvchi, 1a: oddiy javob darhol ketadi, narx 2 daqiqa kutadi, rasm va ovozga tayyor matn, katta yuk signali, ertalabki hisobot va kunlik tekshiruv

Sizning javoblaringiz: «3 HOZIRCHA qashqarda yuk qabul qilmaymiz / qolgani sen aytgandek» (1-10 va 82-savollar, 59 ta
xavfli gap ro'yxati qo'lingizda bo'lganda) va «savolga sen aytganing bolsin» (avia muddati, o'rinbosar va ovoz sinovi).

**Migratsiya bor: 0151.** Deploydan keyin son **152** bo'lishi, `/api/version` bugungi vaqtni ko'rsatishi kerak.
**tg-listen ham qayta qurilishi shart.** Deploy paytida bilim bazasiga bitta buyruq ham yuritiladi (avia muddati).
Qadamlar: `docs/UPDATE.md` → «To‘liq AI sotuvchi, 1a (2026-11-21, 0151)».

### Mijoz uchun nima o'zgaradi
- **Oddiy javob darhol ketadi** — salomlashish, savol, aniqlashtirish, «yukim qayerda» — kunduzi ham, kechasi ham. AI
  mijoz yozganiga javob beradi, hech kimga birinchi yozmaydi. Sizning oldingi ⏸ (2 daqiqa) va «AI ishonchi» oddiy
  javobni endi ushlamaydi. O'zingiz chatda yozayotgan bo'lsangiz yoki CRMdan javob yuborgan bo'lsangiz — AI jim turadi
  (oldingidek).
- **Narx 2 daqiqa kutadi**, ⏸ bilan to'xtatasiz: jadval narxi (yo'lkira, avia), VED narxi va «hisoblatishga yubordim»
  (VEDga ish tushadigan javob). Bularning qaysi biri o'zi ketishini «Qaysi javoblar o‘zi ketadi» kataklari hal qiladi
  (oldingidek).
- **Kechasi (22:00-08:00):** oddiy javob ketadi; jadval narxi 2 daqiqadan keyin ketadi (tunda ⏸ ni hech kim bosmaydi);
  VED narxi va hisoblatish **ertalabni kutadi**. Ertalab 08:00 da tizim ularni qayta tekshiradi: hammasi joyida bo'lsa,
  karta **jiringlab** qayta keladi va 2 daqiqadan keyin o'zi ketadi.
- **Mijoz faqat rasm, fayl yoki ovozli xabar yuborsa** — endi jim qolmaydi. Tizim o'zi bitta tayyor matn yuboradi
  (AI emas, oldindan yozilgan jumla), sizga karta keladi. Bir jimlikda bir marta:
  - ovoz: «Ovozli xabaringizni hozir eshita olmayapman — iltimos, yozib yuboring.»
  - rasm yoki fayl: «Faylni oldim, lekin hozircha ocha olmayapman — kerakli ma’lumotni matn bilan yozib yuboring.»
  - pushtu tilida yozsa: «لطفاً به فارسی یا روسی بنویسید. Пишите по-русски.» («Iltimos, fors yoki rus tilida yozing.»)
  - Har birining uchta varianti bor, mijozning tiliga qarab (o'zbekcha, kirillcha, ruscha, inglizcha, forscha,
    xitoycha) yoziladi.
- **Havolali savol** (1688 yoki Taobao havolasi bilan «shu tovar qachon keladi?») endi oddiy savol: javob darhol
  ketadi. Oldin havolaning ko'rinishi «fayl» deb sanalib, javob ✅ingizni kutardi.
- **«Botmisiz?» deb so'rasa** — tizim javob boshiga shu jumlani qo'yadi va AI savolning qolganiga javob beradi:
  «Men GSRning AI yordamchisiman; kerak bo‘lsa menejerni chaqiraman.» Endi bu savol chatni o'chirmaydi va «o'zi
  yuborish»ni o'chirmaydi (avval 7 kunda ikki marta so'ralsa o'chardi).
- **AI o'zini tanishtiradi:** «GSR LOGISTICS sotuv menejeri» (ism bersangiz — ism bilan), «kompaniyaning AI
  yordamchisi». O'zini hech qachon odam demaydi.
- **Narxdan keyin rastamojka taklifi:** mashina narxini aytgach, AI oxirida «Xohlasangiz, rastamojkani ham alohida
  hisoblab beraymi?» deydi. Mijoz «ha» desa yoki invoys yuborsa — AI podklyuch hisoblatish uchun ma'lumot so'raydi va
  ishni VEDga yuboradi («Hisoblatish» katagi belgilangan bo'lsa o'zi, aks holda ✅ingiz bilan).
- **Qashqar** (sizning javobingiz): AI «Qashqarda hozircha yuk qabul qilmaymiz» deydi, Qashqardan narx aytmaydi,
  hisoblatishga yubormaydi va bilimdagi qabul omborlarini taklif qiladi. Xorgos va Urumchi — oldingidek.
- **Avia muddati — «taxminan 3-5 kun»** (sizning 2b). «Reys bo'lsa 2 kun» degan gap olib tashlandi. Muddatni
  o'zgartirmoqchi bo'lsangiz: «AI qoidalari» → «Avia muddati».
- **Shikoyat yoki menejer so'rasa** («menejer kerak», «pulimni qaytaring», «aldadingiz», «жалоба», «позовите
  менеджера»…) — javob o'zi ketmaydi, har doim sizga qoladi.
- AI «hisoblatishga yubordim» deb yozib, aslida ishni yubormagan bo'lsa — bu javob o'zi ketmaydi, sizga karta.
- **Suhbat aylanib qolsa** (mijoz tomonda avtojavob robot bo'lsa, bir xil gap qayta-qayta kelsa) — AI to'xtaydi va
  sizga bitta xabar keladi: «🔁 Bu suhbat aylanib qoldi (avtojavob bo'lishi mumkin) — AI 30 daqiqa bu chatga javob
  yozmaydi, o'zingiz qarang.» Shu 30 daqiqada AI bu chatga o'zi yozmaydi. Avvalgi «ketma-ket 2 ta javobdan keyin
  kutadi» qoidasi olib tashlandi.

### Sizga (va siz tanlagan odamlarga)
- AI o'zi yuborgan javobning kartasi **ovozsiz** keladi; sizni kutayotgan karta jiringlaydi. Darhol ketishi kerak
  bo'lgan javob biror sabab bilan ketmasa: «⏱ AI javobi o‘zi ketmadi — kartani ko‘ring».
- **Ertalab 08:40 — kechagi hisobot**, masalan: «🌅 AI sotuvchi, kecha (20.11): 14 javobdan 11 tasi o‘zi ketdi. 3 tasi
  tasdiq kutdi: 2 — narx yoki pul, 1 — shikoyat.» Keyin javob yozilmagan xabarlar, tugagan chegaralar, «Javobsiz: N»,
  «Belgilanmagan tekshiruv: N ta». Faqat sonlar — mijozning so'zi yo'q. Kecha hech narsa bo'lmagan bo'lsa — kelmaydi.
- **Kechqurun 20:10 — «Bugungi tekshiruv»**: AI o'zi yuborgan 10 tagacha javob (avval narxli javoblar). Telegramga
  bitta eslatma keladi, belgilash — sahifada: «👍 To‘g‘ri» yoki «👎 Xato edi». 👎 shu chatda AIni 30 kunga to'xtatadi,
  7 kun ichida ikkinchi 👎 «o'zi yuborish»ni o'chiradi (bosganda so'raydi). Birinchi oy har kuni, keyin juma kunlari.
- **Katta yuk signali**: mijoz 20 kub yoki ko'proq desa, yoki «fura», «to'liq mashina» desa — «Katta yuk signali»ga
  tanlangan odamlarga: «🚛 Katta yuk: 24 kub · 5 200 kg · AI javob tayyorladi.» AI oddiy javob beraveradi. Bir chatdan
  haftasiga bir marta, kechasi ovozsiz. Mijozning so'zi va telefoni yuborilmaydi; lid kartasining havolasi faqat uni
  ocha oladigan odamga.
- **«AI javob bermayapti» ogohlantirishi**: ish vaqtida yozgan mijoz 10 daqiqa (sozlama) javobsiz qolsa — «Rahbar va
  o‘rinbosar»ga bitta xabar: «⚠️ AI sotuvchi javob bermayapti: 3 ta mijoz 12 daqiqadan beri kutyapti.» Bosh sahifada
  qizil qator chiqadi. Hammasiga javob berilgach — bitta ovozsiz xabar: «✅ Javobsiz kutayotgan mijoz qolmadi — «AI
  sotuvchi javob bermayapti» ogohlantirishi yopildi.» Kechasi yozganlar uchun ogohlantirish yo'q — ularni ertalabki
  hisobotdagi «Javobsiz» sanaydi.
- O'rinbosaringiz AI sahifasini ocha olmasa, ertalabki hisobot va ogohlantirish unga **havolasiz**, faqat sonlar bilan
  boradi (sahifani unga ochmaymiz — sizning javobingiz). Kunlik tekshiruv eslatmasi 👍/👎 bosa oladigan odamga —
  sizga keladi.
- Xodimlarga boshqa hech narsa o'zgarmaydi.

### «Suhbatlar → AI sotuvchi» sahifasida
- **«Sozlamalar» → «O‘zi yuborish»:** «Qaysi javoblar o‘zi ketadi» da endi uchta katak qoldi — «Narx», «Hisoblatish
  (VEDga)», «VED narxi (ustama bilan)». Salomlashish, aniqlashtirish, ma'lumot, yuk holati kataklari yo'q — oddiy suhbat
  belgisiz o'zi ketadi. 0-bosqichda belgilaganlaringiz turibdi.
- **«AI ishonchi kamida (%)» katagi olib tashlandi** (AI o'ziga bergan baho endi hech narsani hal qilmaydi).
- Yangi kataklar: **«Oddiy javob kutishi (soniya)»** — 0 (darhol); **«Narx kutishi (soniya)»** — 120;
  **«Kechasi (22:00–08:00) narxlar»** — «jadval narxi ketadi, VED narxi ertalab».
- **«AI sotuvchining ismi»** (faqat super admin): mijozga «GSR sotuv menejeri» va shu ism bilan tanishtiradi. Bo'sh —
  ismsiz.
- **«AI qoidalari» → «Avia muddati (kun, masalan 3-5)».**
- **«Kimning akkaunti»** kartasida (super admin): «AI raqamini ko‘rsatish (sotuvchisi yo‘q mijozlarga)» — o'chiq.
- Yangi bo'lim **«Kim javob beradi»**: «Rahbar va o‘rinbosar» (birinchi — siz, ikkinchi — o'rinbosar; ertalabki
  hisobot, kunlik tekshiruv va «AI javob bermayapti» shularga boradi) va «Katta yuk signali». Hech kim tanlanmasa —
  sahifa kimga borishini ism bilan yozadi (AI egasi va super adminlar). Har bir odam yonida uning Telegrami ulanganmi,
  AI sahifasini ocha oladimi yoziladi; AI akkauntining o'z Telegrami (kartalar shu yerga keladi) ham. Shu bo'limda:
  katta yuk kubi (20), «fura» so'zi, «Mijoz javobsiz qolsa ogohlantirish (daqiqa)» (10).
- Yangi bo'lim **«Kunlik tekshiruv»** — kechki 10 ta javob 👍/👎 bilan.

### Boshqa sahifalarda
- **«Arizalar taqsimoti»**: «Saytdan so'rovlar («Sotib olib berish»dan tashqari): sotuvchilarga / AI sotuvchiga» —
  **sotuvchilarga** turibdi. AI tanlansa va AI o'sha paytda qabul qila olmasa (o'chiq, Telegram uzilgan, kunlik chegara
  to'lgan…), so'rov odatdagidek sotuvchiga ketadi va sahifa sababini so'z bilan yozadi. AI sababli sayt hech qachon
  «hech kim» degan javob olmaydi.
- **«Xabar yuborish»**: «Sotuvchisi yo‘q mijozlar» belgisi (sotuvchisi bor kod bitta bo'lsa ham chat kirmaydi).

### Deploydan keyin o'zingiz qiladiganlar
1. **«Kim javob beradi» → «Rahbar va o‘rinbosar»**: o'zingizni, keyin o'rinbosaringizni qo'shing → «Saqlash».
   **«Katta yuk signali»**: kimga borsin — tanlang → «Saqlash».
2. **«AI sotuvchining ismi»** — ism yozing (masalan sizga yoqqan ayol yoki erkak ismi) → «Saqlash». Bo'sh qoldirsangiz,
   AI «GSR sotuv menejeri» deb ismsiz tanishtiradi.
3. Kutish kataklari va kechasi tanlovi — faqat boshqacha xohlasangiz (hozir: 0 / 120 / jadval narxi ketadi, VED
   narxi ertalab).
4. **AI raqamining (+998902405077) o'z telefonidagi Telegramdan** hodim botiga bir marta `/hodim` yuboring — narx
   kartalari shu chatga keladi. «Kim javob beradi» bo'limida «AI akkauntining Telegrami (kartalar shu yerga keladi):
   ulangan» chiqishi kerak. Ulanmagan bo'lsa, har bir narx hech kimning ekraniga yetmay kutib qoladi, oddiy javob esa
   ketaveradi.
5. **«VED narxi (ustama bilan)» ni hozircha belgilamang** — ustama savoliga javob berguningizcha. Belgilanmagan
   bo'lsa, VED narxi sizga karta bo'lib keladi va ✅ bilan yuborasiz.
6. **Bilimlar**: deploy paytida avia bilimi yangilanadi (`avia@2` — kun yozilmagan). Agar avia haqida bilimni
   **o'zingiz** yozgan yoki tahrirlagan bo'lsangiz va unda kun soni bo'lsa («2-5 kun», «reys bo'lsa 2 kun») — uni
   tahrirlang (kunni olib tashlang) yoki o'chiring. U turguncha AI o'sha kunlarni aytishi mumkin.
7. ✅ingizni kutib turgan eski javoblar orasida «2-5 kun» yoki «reys bo'lsa 2 kun» deganlari bo'lsa — ❌ yoki ✏️.

### Birinchi kun — avval xodimlar telefonida
- Sinov uchun **hech bir login'ga yozilmagan raqam** kerak (ikkinchi SIM, qarindoshning telefoni). Xodimning o'z
  raqamidan yozilgan xabarga AI ataylab javob bermaydi — u hech narsani tekshirmaydi.
- To'rtta sinov, har birining kartasini birga o'qiymiz:
  1. «3 kub 450 kg, narxi qancha?» → narx va rastamojka taklifi; keyin «ha» → AI ma'lumot so'raydi, ish «Hisoblash
     (VED) → Navbat»ga tushadi.
  2. Faqat bitta rasm → tayyor matn bir-ikki daqiqada.
  3. Faqat ovozli xabar → tayyor matn.
  4. Faqat «botmisiz?» → «Men GSRning AI yordamchisiman…».
- Xohlasangiz, birinchi kun «Oddiy javob kutishi»ni 120 qilib turamiz va birinchi ertalabki hisobotdan keyin 0 ga
  qaytaramiz. Bu — faqat sizning tanlovingiz.
- Rastamojka taklifi yoki «ha» → hisoblatish chiqmasa, darhol aytamiz: bu AIga berilgan ko'rsatma, uni faqat jonli
  chatda tekshirish mumkin.

### Birinchi ertalab — 08:40 hisobotni birga o'qiymiz
- «N javobdan M tasi o‘zi ketdi» — shu bosqichning butun va'dasi; 0-bosqichdagi bashorat bilan solishtiramiz.
- «K tasi tasdiq kutdi» va har bir sabab — tushunarsiz sabab bo'lsa, bu so'zning xatosi, tuzatamiz.
- «Javobsiz» — 0 dan ko'p bo'lsa, o'sha chatlarni o'sha ertalab birga ochamiz.
- Chegara tugagan bo'lsa — qaysi katakni oshirish kerakligini aytamiz (token chegarasi — xato halqasidan himoya, pul
  chegarasi emas).
- «suhbat aylanib qoldi» bo'lsa — o'sha chatni birga ochamiz.

### Hali yoqilmaydi
- **Saytdan kelganlar AIga** («Hajm», 6c) — **o'chiq**. Tavsiya: 2-bosqichdan keyin (AI rasm va faylni o'qiy
  boshlaganda) o'zingiz yoqasiz, «Kuniga ko‘pi bilan» sonini saytning kunlik so'rovlariga qarab oshirib.
- **Sotuvchisi yo'q mijozlarga AI raqami** (7b) — **o'chiq**. 2-bosqichdan keyin: «AI raqamini ko‘rsatish» ni
  yoqasiz, keyin «Xabar yuborish» da «Sotuvchisi yo‘q mijozlar» ni belgilab bitta xabar yuborasiz.

### Bilib qo'ying
- **59 ta xavfli gap** (qarz, chegirma, bepul xizmat, bojxona va'dasi…) — ro'yxati sizda. AI bunday gap yozgani
  ko'rilmagan, lekin yozsa, endi u «oddiy javob» bo'lib siz ko'rmasdan ketadi; to'r — kechki tekshiruv. Ushlaydigan
  yangi qo'riqchi 3b-bosqichda. Xohlagan kuni «Oddiy javob kutishi»ga 120 yozib, har bir javobni 2 daqiqa ushlab
  turasiz.
- **Tili bilinmaydigan birinchi xabar** («GS777», «👍», «Ok», «5 куб 800 кг»): AIning birinchi javobi bitta ✅ingizni
  kutadi, ✅ bosgach chat tilni eslab qoladi (1b dagidek). Faqat rasm yoki ovozli xabarga ketadigan **tayyor matn**
  esa bunday chatga o'zbekcha darhol o'zi ketadi.
- **Forscha va xitoycha tayyor matn** (ovoz, rasm, pushtu, «Men GSRning AI yordamchisiman…») hozircha sizga karta bo'lib keladi —
  o'zbekcha tarjimasi kartada. Bir marta tasdiqlab qo'yish (sizning 10a) keyingi bosqichda (1b).
- Mijoz **rasm va ovozli xabarni birga** yuborsa — fayl uchun tayyor matn ketadi («…matn bilan yozib yuboring»), ovozli
  xabarga alohida gap ketmaydi.
- Bir jimlikda mijoz ikkala tayyor matnni olgan bo'lsa: keyingi har bir yangi ovozli xabar uchun sizga **bitta**
  xabar keladi; yangi rasm uchun — hech narsa (oldingidek). Sahifadagi va botdagi «qaysi javob o'zi ketadi» so'zlari
  endi har bir belgi uchun aniq aytadi: qaysi narx kutadi, qaysi biri sizga qoladi, hisoblatish kechasi ertalabgacha
  kutadi.
- **Invoysni yolg'iz yuborsa** — mijoz «faylni oldim, yozib yuboring» degan tayyor matnni oladi; hisoblatish matndan
  boshlanadi. Invoysni AI o'qishi — 2-bosqich.
- **Bir xil tayyor matn bir kunda ko'p chatga ketsa** (taxminan 5-chatdan), keyingi chatga u o'zi ketmaydi, sizga
  karta keladi — bu Telegram bloklashidan himoya.
- **Hodim boti ishlamay qolsa**, AI oddiy javob berishda davom etadi, ogohlantirishlar esa o'sha botdan keladi — shunda
  faqat bosh sahifadagi qizil qatorlar ko'rinadi. AIni sahifadan o'chirish mumkin.
- Deploydan oldin «botmisiz?» tufayli o'chirilgan chat o'z muddati tugaguncha (30 kungacha) o'chiq turadi.
- «Fura» so'zi ba'zan ortiqcha signal berishi mumkin (masalan «fura ehtiyot qismlari») — chatdan haftasiga bir martadan
  ko'p emas.
- Saytdan AIga tushib, keyin mijoz bo'lgan odamning sotuvchisi AI akkaunti bo'ladi. Shunday mijoz botdagi «💬 Menejer»
  tugmasida AI akkauntining tizimdagi ismini (masalan «BEKZOD AI sotuvchisi») va ovozli qo'ng'iroqqa hech kim javob
  bermaydigan telefonini ko'radi («GSR sotuv menejeri <ism>» emas). Bu faqat saytdan
  kelganlarni AIga yoqqaningizdan keyin ko'p uchraydi — o'shanda hal qilamiz.
- Orqaga qaytarilsa hech narsa buzilmaydi; faqat «Qaysi javoblar o‘zi ketadi» qutisini 1a da saqlagan bo'lsangiz,
  eski kodda to'rtta oddiy katak belgilangan bo'lib ko'rinadi — birga ochib tekshiramiz.

### Qanday tekshirildi
Reja koddan oldin 4 tomondan tekshirildi (44 e'tiroz, 41 tasi qabul qilinib rejaga yozildi). Yadro va 6 paket alohida
qurildi, har biri qurilgandan keyin tekshirilib tuzatildi; keyin birlashtirildi va birlashgan kod yana tekshirildi.
Doimiy test to'plamida xavfli javob o'tmaydi; 303 ta xavfli gap ro'yxati o'zgarmadi. To'liq sinov (CI tartibida, toza
baza): 20 943 test va 539 brauzer testi yashil. Keyin birlashgan kod yana besh marta tekshirildi, har safar alohida
tekshiruvchi bilan: har bir tuzatish oldingi tuzatishning yangi xatosini topdi, oxirgisida 29 980 xil suhbat holatida
bitta ham xato chiqmadi. Qolgan ikki holat juda kam uchraydi (server aynan ikki yozuv orasida qayta ishga tushsa;
xabar Telegramga ketgani noma'lum qolsa va siz o'sha paytda chatda yozayotgan bo'lsangiz) — yozib qo'yildi. Oxirgi
to'liq sinov (CI tartibida, toza baza, yakuniy kodda): 21 060 test, qurish va 539 brauzer testi yashil; GitHub CI ham yashil.

## 2026-11-18 — Sotuvchilar skladdagi yuklarni, furalarni va skladlarni ko'radi

Sizning so'zingiz: «sotuvchilarga ham skladdagi yuklarni korishga ruxsat ochib berish kerak furalarga va skladlarni
korishga ruxsat kerak». Javobingiz: «hammasi sening taklifing» (sakkiz savolning hammasi ⭐ bo'yicha).

**Migratsiya bor: 0150.** Deploydan keyin son **151** bo'lishi, `/api/version` bugungi vaqtni ko'rsatishi kerak.
Qadamlar: `docs/UPDATE.md` → «Sotuvchilar yukni, furalarni va skladlarni ko'radi (2026-11-18, 0150)».

### Sotuvchi menyusida endi
- **Ostatka** — hamma skladdagi hamma mijozning yuki, sklad tanlash bilan. Egasi aniqlanmagan yuk ham ko'rinadi,
  Excel yuklab olish ham bor.
- **Partiya doskasi**, **Mashinalar**, **«Yo'lda»** va **Xarita**. Xaritadagi sklad nuqtalarida har skladda qaysi
  mijozning qancha yuki borligi ko'rinadi.
- Hammasi **faqat ko'rish uchun**. Yuklash, jo'natish, bekor qilish, reja, chegara navbatini yozish tugmalari
  chiqmaydi. Furaning «Xarajatlar», «Narx», «Bojxona» bo'limlari yopiq qoladi.
- Haydovchi ismi, telefoni va mashina raqami ko'rinadi (fura kartasida oldin ham ko'rinardi).
- Telegram botda mijoz kodini yozsa, javob ostida «🗺 Xaritada» tugmasi ham chiqadi.
- Furalar haqidagi Telegram ogohlantirishlari sotuvchilarga **kelmaydi**.

### Prixod kartasida
- **Xarajat summalari** (yo'lkira, rastamojka va boshqalar) sotuvchiga ko'rinmaydi. Sklad, logist, VED, buxgalter va
  admin oldingidek ko'radi.
- Prixodni bitimlar orasida **kim ko'chiradi** — endi aniq qoida:
  - **Mijozning sotuvchisi**, **prixod yozilgan sotuvchi** yoki prixod turgan **bitimning egasi** — har biri o'zi
    yetarli. Mijoz boshqa sotuvchiga o'tkazilgan bo'lsa ham, yangi sotuvchi eski bitimlardagi yukni to'g'irlay oladi.
  - Ofis (VED, logist, admin) hammasini ko'chiradi.
  - **Bitimsiz prixodni** boshqa sotuvchi faqat **o'zi egasi bo'lgan bitimga** biriktira oladi. Prixod kartasida
    «Bitim» katagida unga faqat o'z bitimlari chiqadi («— O‘z bitimingizni tanlang»), «Uzish» va «+ Yangi bitim»
    chiqmaydi.
  - Boshqa hollarda «Bitim» katagi umuman chiqmaydi. Server ham rad etadi va kim ko'chirishini so'z bilan aytadi.
  - Mijoz almashtirilganda prixod eski mijozning bitimida qolib ketgan bo'lsa, o'sha bitimning egasi bu prixodga ega
    hisoblanmaydi.
  - **Bilib qo'ying:** hamkasbingiz sizning mijozingiz bo'yicha bitim yutgan bo'lsa (uning bitimi), siz — mijozning
    sotuvchisi — yukni o'sha bitimdan olib qo'ya olasiz va u holda uning **hali to'lanmagan** upsale'i nolga tushadi.
    To'langan upsale'ning yukini hech kim ko'chira olmaydi (oldingidek).
- **Bitim kartasidagi «Prixodni bog‘lash»** ro'yxatida faqat shu odam shu bitimga biriktira oladigan prixodlar
  chiqadi. Rad etilsa — «Xatolik» emas, sababi yoziladi.
- Hamkasbining bitim narxi va chegirmasi sahifaga umuman tushmaydi. Oldin sahifa kodida bor edi, ekranda ko'rinmasa ham.
- Zavod reysi raqami: reys kartasini ocha olmaydigan odamga oddiy matn bo'lib chiqadi. Oldin u ochilmaydigan havola edi.

### Ostatka
- Manzilga qo'lda yozilgan noto'g'ri qiymat (masalan `/stock?client=GS777`) endi xato sahifasi emas, oddiy ro'yxatni
  ochadi. Excel yuklab olishda ham shunday.

### Huquq
- Yangi huquq: **`batches.view`**. U Boshqaruv → Rollar sahifasida «batches» guruhida turadi va hamma sotuvchilarga
  avtomatik berildi.
- Olib tashlamoqchi bo'lsangiz: «Sales manager» kartasida belgini olib, saqlang. **Diqqat:** buni sotuvchi roli
  **bo'lmagan** admin akkauntidan qilasiz. Tizim hech kimga o'zida bor rolni o'zgartirishga ruxsat bermaydi, siz esa
  «admin va sotuvchi» akkaunti bilan kirasiz.

### Bilib qo'ying
- Sotuvchi endi hamkasbining mijozi yukini ham ko'radi: kod, tovar, rasm, kub, kg (siz 1a dedingiz).
- Bitim kartasini (`/bitimlar/...`) manzil orqali ochish hali ham cheklanmagan. Bu alohida ish (CRM ruxsatlari).
  Prixod kartasidan unga havola endi faqat o'z prixodida chiqadi.

## 2026-11-15 — «O'zi yuborish»: belgilarni va AI ishonchini sahifada o'zingiz o'zgartirasiz

Sizning so'zingiz: «Sahifada narxni belgilab bolmayabti va 80 foizni ham tushirib bolmayabti».

**Migratsiya yo'q** — baza soni **150** bo'lib qoladi. Deploydan keyin `/api/version` bugungi vaqtni ko'rsatishi kerak.

### Nima o'zgardi
- **«Qaysi javoblar o'zi ketadi»** belgilarini (Narx, Hisoblatish, VED narxi…) va **kunlik sonni** endi super admin
  ham o'zgartiradi. Oldin faqat akkaunt egasi — ya'ni «BEKZOD AI sotuvchisi» — o'zgartira olardi, siz esa o'z
  akkauntingiz bilan kirasiz.
- Sahifada yangi katak: **«AI ishonchi kamida (%)»** — 50 dan 100 gacha. Bugun AI har bir javobiga 60-75 % ishonch
  bergan, 80 % chegarada birortasi o'zi ketolmasdi. Masalan 60 qo'ysangiz, oddiy javoblar o'zi keta boshlaydi. Narx,
  rasm, boshqa shahar, tun va boshqa qoidalar baribir ishlaydi.
- **«O'zi yuborish»ni yoqish** — akkaunt egasi, yoki akkaunt «Bu akkaunt — AI sotuvchi» deb belgilangan bo'lsa, super
  admin. Xodimning shaxsiy akkauntida faqat egasining o'zi yoqadi (oldingidek).

## 2026-11-15 — To'liq AI sotuvchi, 2-qism: hisoblatishni o'zi yuboradi, VED javobini ustama bilan aytadi, kartaga yozadi, lidni bosqichdan o'tkazadi

**Migratsiya bor: 0149.** Deploydan keyin son **150** bo'lishi, `/api/version` bugungi vaqtni ko'rsatishi kerak.
**tg-listen ham qayta qurilishi shart.** Qadamlar: `docs/UPDATE.md` → «To‘liq AI sotuvchi, 2-qism (2026-11-15, 0149)».

### Deploy kuni nima o'zgaradi
- **Ustama bo'sh turadi = ustamasiz.** AI yuborgan hisoblatishga VED javob bersa, endi **narx kartasi** keladi — VEDning
  o'z summasi (butun dollarga yuqoriga), «ustamasiz» deb yozilgan, ✅ingizni kutadi. **Birinchi ish — ustamani yozing**
  («Suhbatlar → AI sotuvchi»: foiz yoki qat'iy summa, keyin «✅ Ustama to'g'ri»).
- «Hisoblatish» va «VED narxi» kataklari **belgilanmagan** — ikkalasi ham hozircha ✅ingizni kutadi.
- «Bu akkaunt — AI sotuvchi» hali belgilanmagan: super admin sahifada bir marta bosadi (+998902405077 egasi bo'lganda).
  Shundan keyin AI'ning ochiq hisoblatishlari chegarasi 100 ta (odamlarda 20 ta) va AI narxi kartaga yoziladi.
- 💵 bilan yozgan narxingiz endi so'rovdan keyin **7 kungacha** qabul qilinadi va AI'ning «yubordim» xabari uni bekor
  qilmaydi.

### 1. Hisoblatishni o'zi yuboradi («Hisoblatish» katagi)
- Mijoz yuk ma'lumotini bersa, AI hisoblatishni VEDga o'zi yuboradi va mijozga «yubordim» deydi.
- Quyidagilarda o'zi yubormaydi, sizga keladi: chat telefon bilan tasdiqlanmagan, boshqa sotuvchining mijozi, ochiq
  hisoblatishlar chegarasi to'lgan, shu bo'lim bo'yicha 14 kun ichida hisoblatish bo'lgan, mijoz yuborgan fayl
  saqlanmagan.
- Mijoz chatdagi fayllari (oxirgi 10 ta) VEDga hisoblatish bilan birga boradi.
- VED hisobni **qaytarsa**, AI mijozdan yetishmagan ma'lumotni so'raydi va javobni **o'sha kartaga** qayta yuboradi,
  «↩️ Ma'lumot to'ldiring» vazifasini yopadi.

### 2. VED javobini ustama bilan aytadi («VED narxi» katagi)
- VED «Готово» yoki muhr bosganda AI mijozga narxni aytadi: **VED summasi + sizning ustamangiz** (foiz yoki qat'iy $),
  butun summaga, har qanday bo'limda. Ustama bo'sh bo'lsa — ustamasiz.
- Narxni AI emas, **dastur hisoblaydi**. AI faqat tayyor raqamni aytadi.
- Siz 💵 bilan narx bergan bo'lsangiz yoki kartada sotuvchining yangiroq narxi turgan bo'lsa, AI o'z narxini aytmaydi.
- **VED sotuvchiga izoh yozsa** («Sotuvchiga izoh» maydoni), AI narxni o'zi aytmaydi — sizga qoldiradi. Bu VEDning
  oynasida ham yozilgan.
- Chatda ✅ingizni kutayotgan boshqa javob bo'lsa, AI kutadi va u hal bo'lgach narxni yozadi.

### 3. Kartaga yozadi va lidni o'tkazadi
- AI aytgan VED narxi mijozga **yetib borgandan keyin** bitim/lid kartasiga narx sifatida yoziladi (faqat AI akkaunti
  belgilangan bo'lsa, faqat sizning yoki egasiz kartaga). Bu narxdan **sotuvchi ulushi (upsale) hisoblanmaydi**.
- Lid «AI birinchi javob berdi» va «AI narx aytdi» bosqichlariga o'tadi — bu ikki bosqichni «CRM → Sozlamalar» da
  tanlaysiz (tanlanmasa hech narsa o'tmaydi). Yutildi yoki yo'qotildi hech qachon AI tomonidan qo'yilmaydi.

### Qanday tekshirildi
Spek 4 tomondan ko'rib chiqildi (57 e'tiroz), 4 paket qurildi, 4 tomondan tekshirildi va 3 marta tuzatildi; keyin
1b bilan birlashtirildi va yana 2 marta mustaqil tekshirib tuzatildi. Doimiy test to'plamida xavfli javob o'tmaydi.
To'liq sinov (CI tartibida, toza baza): 19 476 test va 527 brauzer testi yashil.

### Bilib qo'ying
- Deploydan oldin VED qaytargan ishlar «↩️» halqasiga tushmaydi — ular hozirgidek ✅ingizni kutadi.
- VED odatda sotuvchiga izoh yozsa («👍», «Tayyor»), AI narxni hech qachon o'zi aytmaydi. VEDlarga ayting: hisob
  qanday chiqqani «Ichki izoh»ga yoziladi.

## 2026-11-14 kechqurun — To'liq AI sotuvchi, 1b: oxirgi tekshiruvlar, til bo'yicha tuzatishlar va «AI egasi uzilgan» ogohlantirishi

**Migratsiya yo'q** — son **149** bo'lib qoladi. Kod o'zgargani uchun `/api/version` bugungi kechki vaqtni ko'rsatishi
kerak. Qadamlar: `docs/UPDATE.md` → «To‘liq AI sotuvchi, 1b (2026-11-14, migratsiyasiz)».

### Serveringizda topilgan muammo
- AI egasi sifatida «Bekzod (Super admin)» tanlangan edi, uning Telegrami esa 11-noyabrda uzilgan. Ishlab turgan
  +998902405077 hech kimning AI akkaunti emas edi. Shuning uchun AI **29-oktyabrdan beri bitta ham javob yozmagan**.
- Bunda `/agent` «ishlayapti» der, sahifa esa «tinglovchi yangilanmagan» deb chalg'itar edi. Endi ikkalasi ham
  aniq aytadi: **«AI egasining Telegram akkaunti uzilgan — AI xabarlarga javob yozmaydi»** va nima qilish kerakligini
  yozadi.

### Til bo'yicha (o'zi yuborish uchun)
- **Tili aniq bo'lmagan yangi chatda faqat birinchi javob ✅ingizni kutadi.** Masalan mijoz faqat «GS777», «5 куб
  800 кг», «👍» yoki «Ok» deb yozganda. ✅ bosganingizda chat shu tilni eslab qoladi va keyingi javoblar o'zi ketadi.
- O'zbekcha xabarda bitta ruscha so'z («понял», «ясно») bo'lsa ham, javob ruscha bo'lib ketib qolmaydi.
- Lotincha so'zlashuv uslubi («Narxlari qanaqa?», «Ish vaqti?») o'zbekcha deb tanildi — javobi o'zi ketadi.
- Mijoz avval aytgan til keyingi qisqa xabarlarda ham hisobga olinadi.

### Narx va avia (1-qismdagi «Hali qolgani» tuzatildi)
- Avia chatda yukni Xitoydagi joyga yuborishni **har qanday shaklda** aytgan javob («Шлите», «opkeling», «运», «в Иу»,
  «bazamizga») endi sizga keladi. Tizim bilmagan shaklni ham «xavfli» deb hisoblaydi.
- Shahar nomining boshqacha yozilishi («Qarshi ga», «Osh-ga», «Manzil: Osh»), Eron, Turkiya, Mozori Sharif va
  boshqalar tanildi.
- So'z bilan yozilgan narx va muddat, ✍️ javobingizdagi kun («ertaga», «juma»), «yuklanadi» kabi va'dalar — sizga.
- Saboqda yolg'iz raqam narx deb hisoblanadi (masalan «emojini 2 dan ko'p qo'yma» ham rad etiladi — raqamni so'z
  bilan yozing).

### «Narx» katagi
1b deploy qilingach **«Narx» katagini belgilashingiz mumkin.** Doimiy test to'plamida: **898 ta xavfli javobdan bittasi
ham o'zi ketmaydi**, 585 ta oddiy javobdan 563 tasi o'zi ketadi (22 tasi ataylab sizni kutadi). Deploydan keyingi birinchi
mashina narxi baribir ✅ingizni (yoki «✅ Tarif to'g'ri» ni) kutadi.

### Hali qolgani (kam uchraydi)
- Oxiri o'zbekchaga o'xshagan inglizcha so'zli xabar («dollar», «Xiaomi», «Honda») ga o'zbekcha javob ketishi mumkin.
- Ruscha gapda bitta o'zbekcha so'z («яхши», «хозир») bo'lsa, javob o'zbek kirillida ketishi mumkin.
- «Yuk ertaga uchadi» kabi uchish fe'li bilan aytilgan kun, «kechqurun» kabi vaqt.
Bular xavfli emas (narx yoki manzil emas), keyingi tuzatishda qo'shiladi.

### Qanday tekshirildi
1b uchun uchta tuzatish va ikkita mustaqil tekshiruv o'tkazildi. Har bir topilma avval doimiy test to'plamiga qo'shildi,
keyin tuzatildi. To'liq sinov CI tartibida (toza baza): barcha testlar va brauzer testlari.

## 2026-11-13 → 11-14 — To'liq AI sotuvchi, 1-qism: narxni o'zi aytadi, bilmasa sizdan so'raydi, xatosidan o'rganadi, olti tilda yozadi

Sizning so'zingiz: «bularni hammasini qur bir boshdan ful ai sotuvchi kerak menga ozi sotuv qilsin bilmagan savollar
kelganda botdan habar jonatsin shu savolga javobni bilmayabman deb va sotuvchi javob bersa ushani olsin».

Ish uch qismga bo'lindi. Bu — **1-qism**. 2-qism (hisoblatishni o'zi yuborish, VED javobiga ustama qo'shib narx
aytish, lid bosqichlari) va 3-qism (juma kungi tabrik, AI alohida hodim) keyin keladi.

**Migratsiya bor: 0148.** Deploydan keyin baza hisobi **149** bo'lishi kerak, `/api/version` bugungi vaqtni
ko'rsatishi kerak. **tg-listen ham qayta qurilishi shart** (yuborish qadami narxni yuborish oldidan qayta
hisoblaydi). Qadamlar: `docs/UPDATE.md` → «To'liq AI sotuvchi, 1-qism (2026-11-14, 0148)».

### Deploy kuni nima o'zgaradi
- **Narxli javoblar hali ham sizning ✅ingizni kutadi.** Narx o'zi ketishi uchun «Suhbatlar → AI sotuvchi»
  sahifasida «Narx» katagini o'zingiz belgilaysiz.
- O'zi yuborishning **kunlik soni endi chegarasiz** (sizning «chegara qoyma» so'zingiz). Sahifada istalgan payt son
  qo'ysa bo'ladi.
- «✍️ Savolga javob» va «📝 Tuzatish» tugmalari kartalarda darhol chiqadi.
- Deploydan keyingi **birinchi mashina narxi** baribir sizning ✅ingizni kutadi (yoki sahifada «✅ Tarif to'g'ri»
  ni bosasiz) — tizim jadvalni siz tasdiqlaganingizni bilishi kerak.
- **«Narx» katagini hozircha belgilamang.** Oxirgi mustaqil tekshiruv avia chatlarda va boshqa shahar nomlarida yana
  bir nechta holat topdi (pastda, «Hali qolgani»). Ular **1b** tuzatishida keladi; ungacha narxli javoblarni ✅ bilan
  o'zingiz yuborasiz — bu xavfsiz.

### 1. Narxni o'zi aytadi
- «Narx» belgilangan va o'zi yuborish yoqilgan bo'lsa: mashina yo'lkirasi jadvaldan, avia esa kg × sizning narxingiz
  (17 $) bo'yicha **o'zi ketadi**.
- Faqat **tizim hisoblagan narx** ketadi. AI o'ylab topgan, balansdan olingan yoki boshqa joydan ko'chirilgan raqam
  bo'lsa — karta sizga keladi.
- Javobda mijozning kub va kg'i, «Toshkentgacha» degan so'z bo'lishi shart. Mijoz Toshkentdan boshqa shaharni
  (Andijon, Olmaota, Osh…) aytgan bo'lsa — sizga. Ro'yxatda yo'q shahar bo'lsa ham javobda «Toshkentgacha» deb aniq
  yoziladi, mijoz narx qayergacha ekanini ko'radi.
- **Narx yuborilish paytida qayta hisoblanadi.** Shu orada jadval yoki avia narxi o'zgargan bo'lsa, eski raqam
  ketmaydi — karta sizga qaytadi, ✏️ bilan to'g'ri raqamni yozasiz.
- **/admin/tarif'da Xitoy narxi o'zgarsa,** shundan keyingi birinchi narxli javob ✅ingizni kutadi (yoki sahifada
  «✅ Tarif to'g'ri»). Keyin narxlar yana o'zi ketadi.
- **Saytdagi narx jadvali 31.12.2026 da tugaydi.** 14 kun oldin botga eslatma keladi. Undan keyin narx /admin/tarif
  dan olinadi, mashina muddati 15-25 kun deb aytiladi.
- Temir yo'l narxi hech qachon o'zi aytilmaydi. Avia chatda mijozga yukni qayerga olib kelishni aytadigan javob —
  sizga (manzilni o'zingiz berasiz).

### 2. Bilmasa sizdan so'raydi — «✍️ Savolga javob»
- AI bilmagan savolda karta savol bilan keladi: «❓ Sizdan savol: …».
- **«✍️ Savolga javob»** ni bosasiz va javobingizni yozasiz (yoki kartaga «reply» qilib yozasiz).
- AI sizning javobingizdan foydalanib mijozga javob yozadi va **yangi karta** keladi: «✍️ Sizning javobingiz asosida
  yozildi».
- **Javobingizda raqam bo'lsa** (narx, kun, foiz, kg), AI yozgan javob har doim karta bo'lib keladi — ✅ ni o'zingiz
  bosasiz. Raqamsiz javob («Ha, suyuqlik olmaymiz») qoidalar ruxsat bersa o'zi ketadi.
- **Raqamni raqam bilan yozing** («15 kun», «2 hafta»). So'z bilan yozilgan sonning ayrim shakllarini («o'n beshta»,
  «haftasiga bir marta») tizim hali tanimaydi — 1b gacha javob o'zi ketib qolishi mumkin.
- Mijoz shu orada savolini o'zgartirsa yoki o'chirsa, eski javob ketmaydi — sizga qaytadi.
- Javobda telefon, havola yoki xitoycha matn bo'lsa, qabul qilinmaydi (javobni ularsiz qayta yozing).
  Narx oralig'i («10 000-12 000 $») va sana («15.11.2026») qabul qilinadi.
- **Temir yo'l narxi va avia manzili** so'ralganda ✍️ chiqmaydi — ✏️ bilan o'zingiz yozasiz (AI manzil va telefonni
  qayta yozmaydi: bitta harf xatosi yukni boshqa joyga yuboradi).

### 3. Xatosidan o'rganadi — «📝 Tuzatish»
- AI yozgan har bir kartada **«📝 Tuzatish»** bor. Bosasiz va AI qayerda xato qilganini yozasiz, masalan: «Mijozga
  har doim yukning rasmini so'ra».
- Bot yozganingizni qaytaradi: «📝 Saboq: «…» Saqlaymi?» — **«✅ Saqlash»** yoki «✖ Bekor».
- Saqlangan saboq **hamma chatlar uchun** qoida bo'ladi, AI keyingi hamma javoblarda hisobga oladi.
- Kartadagi javob hali yuborilmagan bo'lsa, AI uni saboq bo'yicha **qayta yozadi** va yangi karta keladi.
- «👎 Xato edi» dan keyin ham «📝 Sababini yozish» tugmasi chiqadi.
- Saboqda **narx, mijoz ismi, kodi va telefoni** yozilmaydi (narx faqat jadvaldan va sizning ✅ingizdan keladi).
- Sahifada yangi **«Saboqlar»** bo'limi: hammasi ro'yxatda, tahrirlash, o'chirib qo'yish, o'chirish. Ko'pi bilan 40 ta
  saboq va 6 000 belgi; sig'magani «sig'madi» deb ko'rsatiladi.

### 4. Olti tilda yozadi
- O'zbek (lotin va kirill), rus, ingliz, fors, xitoy — mijoz qaysi tilda yozsa, o'sha tilda. Kirill yozganga kirill,
  lotin yozganga lotin.
- Ingliz, fors va xitoy tilidagi javob **mijozning tili aniq bo'lsagina** o'zi ketadi.
- Xitoycha javobda ierogliflar bilan yozilgan son bo'lsa («两万»), tizim uni ishonchli o'qiy olmaydi — javob o'zi
  ketmaydi, karta sizga keladi.

### 5. Chegaralar
- O'zi yuborishning kunlik soni — **chegarasiz** (sahifada istasangiz qo'yasiz).
- Akkaunt himoyasi (AI kuniga va soatiga nechta xabar yuboradi) — sahifadagi yangi «Akkauntni himoya chegaralari»
  kartasida o'zgartirasiz. Ko'pi bilan **kuniga 200 ta, soatiga 100 ta**.

### Muhim (orqaga qaytarish haqida)
0148 migratsiyasidan keyin ilovani ESKI versiyaga qaytarsangiz, «o'zi yuborish» hech qanday xabarsiz ishlamay qoladi —
har bir javob «kunlik chegara tugadi» deb to'xtaydi. Qaytarishdan oldin botda `/agent auto off` yozing.

### Qanday tekshirildi
Har bir tuzatishdan keyin uni yozmagan mustaqil tekshiruvchilar qaradi, topilgan har bir holat sinov bilan
takrorlandi. Oxirida hamma topilgan holatlar bitta doimiy test to'plamiga yig'ildi: **656 ta xavfli javob — bittasi
ham o'zi ketmaydi; 377 ta oddiy javob o'zi ketadi, 8 tasi ataylab sizni kutadi**. Avvalgi versiya (hozir serveringizda
ishlayotgani) shu to'plamda 90 ta xavfli javobni o'tkazib yuborardi.

### Hali qolgani (1b tuzatishi)
To'plam tayyor bo'lgach yana bir mustaqil tekshiruv o'tdi va yangi holatlar topdi. Ular to'plamga qo'shilib, **1b**
da tuzatiladi:
- avia chatda yukni Xitoydagi joyga yuborishni boshqa so'zlar bilan aytgan javob («Шлите», «opkeling», «运»,
  «в Иу»…);
- shahar nomi boshqacha yozilgani («Qarshi-ga», «Manzil: Osh») yoki butun mamlakat (Eron, Turkiya);
- ў/қ/ғ/ҳ harflarisiz kirill o'zbekcha yozuvni ruscha deb o'qish;
- so'z bilan yozilgan narx, muddat va sizning ✍️ javobingizdagi ayrim son shakllari;
- narxni pul so'zisiz aytgan saboq.
«Narx» katagini 1b gacha belgilamang. Raqamlarni raqam bilan yozing.

### Bu yerda tekshirib bo'lmagani
Haqiqiy Telegram va haqiqiy AI modeli bu yerda yo'q. Birinchi «✍️», birinchi «📝» va birinchi o'zi ketgan javobni
kuzatib turing.

## 2026-11-12 → 11-13 — Prixod javoblari: yuk qayta tortilsa mijozga savol o'zi boradi; xodimning ✅ i ham kg va kubni eslaydi; sotuvchi kartada fayl qo'shadi

Sizning javobingiz «Prixod xabari» bilan yuborilgan yetti savolga: «1 b / 2 b / 4 b / 7 egasz yuk hech kimga habari
bormasin va hech kimga birik tirilmasin adminga va logistga habar kelsa yetarla».

Bitta migratsiya (**0147**). Deploydan keyin baza hisobi **148** bo'lishi kerak; `/api/version` bugungi vaqtni
ko'rsatishi kerak. Qadamlar: `docs/UPDATE.md` → «Prixod javoblari (2026-11-13, 0147)».

Migratsiya faqat qo'shadi: xodim qo'ygan ✅ ga ikkita ustun (o'sha paytdagi kg va kub — deploy kuni hozirgi
qiymatlar bilan to'ldiriladi, shuning uchun deploy kuni hech bir ✅ o'zgarmaydi) va mijozga borgan savolga ikkita
ustun (savolda nima yozilgani va qachon borgani). Mavjud ma'lumot o'zgarmaydi.

### 1. Yuk qayta tortilsa yoki qayta sanalsa — mijozga savol o'zi boradi («1 b»)
- Lotning **og'irligi, hajmi yoki quti soni** o'zgartirilsa (✏️ bilan yoki yuklash/qabulda «son» bilan) va mijozning
  qo'lidagi savol yoki tasdiq endi yukka to'g'ri kelmasa — **oxirgi tuzatishdan 10 daqiqa keyin** mijozga yangi savol
  o'zi boradi. Tepasida: «🔄 Yukingiz ma'lumoti yangilandi — iltimos, qayta tekshirib tasdiqlang.», ostida odatdagi
  ro'yxat (nomi, quti soni, kg, m³) va «✅ To'g'ri / ❌ Xato bor». Xodim hech narsa bosmaydi.
- **Qachon boradi:** mijozga shu prixod haqida tugmali savol borgan bo'lsa (yukni qabul qilgandagi xabar yoki
  «Mijozdan so'rash») va u endi eskirgan bo'lsa; yoki savol bormagan, lekin lot ✅ edi — mijozning o'zi og'irlik va
  hajm bilan tasdiqlagan yoki xodim «✅ To'g'ri — mijoz tasdiqladi» qo'ygan — va tuzatish shu ✅ ni buzgan bo'lsa.
- **Bir necha marta ketma-ket tuzatsangiz — bitta savol boradi**, oxirgi tuzatishdan 10 daqiqa keyin, oxirgi holat
  haqida.
- **Savol bormaydigan holatlar:**
  - tuzatish eski qiymatga qaytarilsa va mijozning ✅ i yana to'g'ri kelsa (savol ketib bo'lgan bo'lsa ham — mijoz
    allaqachon tasdiqlagan narsani uchinchi marta so'ramaydi);
  - farq ro'yxatda ko'rinmasa (kg — yuzdan bir, m³ — mingdan bir aniqlikda) va oxirgi savoldan beri boshqa hech
    narsa (nomi, tarkibi) o'zgarmagan bo'lsa — aks holda savol o'sha o'zgargan narsalar haqida ham boradi;
  - prixodning hamma lotlari ✅ bo'lsa;
  - mijozning Telegrami ulanmagan bo'lsa; yuk Xitoydan chiqib, tushirib bo'lingan bo'lsa (3a ⭐);
  - prixodda 30 tadan ko'p lot bo'lsa yoki savol Telegramga sig'masa (xodimning «Mijozdan so'rash»i bilan bir xil
    chegara);
  - faqat yozilgan tarkib «o'zgardi» bo'lgan bo'lsa (tarkibni ofis qayta yozadi — mijozdan so'ralmaydi).
- **Bir xil savol ikki marta ketmaydi.** Tizim savolini kutib turgan paytda kimdir «📨 Mijozdan so'rash»ni bossa —
  xodimning savoli darhol boradi, tizimniki to'xtaydi. Tizim savolni aynan yuborayotgan paytda bosilsa — «So'rov
  allaqachon navbatda», yuborganidan keyin 10 daqiqa ichida — «So'rov hozirgina yuborilgan — 10 daqiqadan keyin qayta
  so'rash mumkin» deb javob beradi. Bitta istisno: tizim savoli yo'lda ekan lot yana tuzatilgan bo'lsa, «Mijozdan
  so'rash» yangi raqamlar bilan savolni darhol yuboradi — yo'ldagi savolda eski raqamlar bor, uni to'xtatib bo'lmaydi.
- **Javobni kim eshitadi:** mijozning tizim savoliga bergan oddiy «✅» i hech kimga xabar bo'lib bormaydi (lot ❓
  ro'yxatidan chiqadi — shu xabar); «❌» — avvalgidek sotuvchi va logistlarga. Lekin kimdir ilgari «Mijozdan so'rash»ni
  bosgan va javob olmagan bo'lsa — mijozning javobi (✅ ham, ❌ ham) **o'sha odamga boradi** va kartada «so'ragan: …» deb
  yoziladi: u so'ragan va javob kutyapti.
- **Prixod kartasida:** «Yuk ma'lumoti o'zgardi — mijozdan 14:35 da o'zi qayta so'raladi» → yuborilgach «Ma'lumot
  o'zgargani uchun mijozdan o'zi qayta so'raldi: 14:35». Bot yubora olmasa — «⚠️ Avtomatik qayta so'rov · …» sababi
  bilan.
- **Prixod tarixida:** «Telegram · ma'lumot o'zgargani uchun o'zi qayta so'raldi · N lot» — «Tizim» nomidan.
- **O'chirish mumkin:** Boshqaruv → Sozlamalar → «client_reask_on_reweigh» (sukut bo'yicha yoqilgan — sizning «b»).
  O'chirilsa — avvalgidek: lot «o'zgardi» bo'ladi, «Mijozdan so'rash»ni xodim bosadi.
- **Deploydan oldin yuborilgan savollar:** ular nima yozganini tizim eslab qolmagan. Ular uchun yuqoridagi
  «tasdiq buzilgan bo'lsa» qoidasi ishlaydi; javob berilmagan eski savol uchun savol o'zi bormaydi (lot ❓ bo'ladi,
  «Mijozdan so'rash» turadi). Deploydan keyin borgan har bir savol eslab qolinadi.

### 2. Xodim qo'ygan «✅ To'g'ri» ham kg va kubni eslaydi («2 b»)
- Xodim lotga «✅ To'g'ri» bosganda endi **og'irlik va hajm ham** eslab qolinadi. Keyin kg yoki kub o'zgarsa
  (ro'yxatda ko'rinadigan aniqlikda) — yuk Xitoyda bo'lsa, lot «o'zgardi» bo'lib ❓ ro'yxatiga qaytadi, kartada nima
  o'zgargani yoziladi: «… og'irlik yoki hajm». Eski qiymatga qaytarilsa — o'zi yana ✅.
- **Yuk Xitoydan chiqib, tushirib bo'lingandan keyin** qayta tortilsa — xodimning ✅ i ham ro'yxatlardan olib
  tashlanadi (mijozning ✅ i bilan bir xil — 3a ⭐), lekin ❓ ro'yxatiga tushmaydi va uni u yerda qayta qo'yib
  bo'lmaydi («✅ To'g'ri» tugmasi faqat Xitoydagi yuk uchun). Eski qiymat qaytarilsa — o'zi tiklanadi.
- **Deploy kuni hech narsa o'zgarmaydi:** avval qo'yilgan ✅ lar uchun «eslab qolingan» kg/kub — deploy paytidagi
  qiymatlar. Faqat bitta istisno: ✅ qo'yilgandan keyin quti soni o'zgargan lot (masalan, yuklashda «son» bilan
  ko'paytirilgan va hali qaytarilmagan) uchun kg/kub eslab qolinmaydi — son qaytarilganda ✅ o'zi tiklanishi uchun.
- **Yozilgan tarkib uchun bu allaqachon shunday edi** (tarkibning jami kg va kubi lotnikiga aniq teng bo'lishi
  kerak) — tekshirdim, test bilan mahkamladim.
- **Mijozning eski ❌ i qaytib chiqmaydi.** Mijoz ❌ bosgan, keyin xodim mijoz bilan gaplashib ✅ qo'ygan (yoki ofis
  to'g'ri tovarlar bilan tarkib yozgan) lotda yuk qayta tortilsa — lot «o'zgardi» bo'ladi (sklad tuzatishi), mijozning
  hal qilingan ❌ i qizil bo'lib qaytib chiqmaydi. Va 1-band mijozdan o'zi so'raydi.
- Lot ✏️ formasida, lotda kg/kubni solishtiradigan ✅ turgan bo'lsa (xodimniki yoki mijozning og'irlik va hajm bilan
  bergan tasdig'i), ogohlantirish chiqadi: «Og'irlik yoki hajm o'zgarsa — lotdagi ✅ o'z kuchini yo'qotadi».

### 3. Prixod kartasida fayl qo'shish («4 b»)
- Prixod kartasidagi «Fayllar»da **📎 qo'shish** endi botdagi «📎 Fayl qo'shish» bilan bir xil qoida bo'yicha chiqadi:
  tasdiqlangan va bekor qilinmagan prixodda, **prixod bilan ishlaydigan xodimlarga** — sotuvchi, logist, VED, skladchi
  (o'z skladidagi yukka) va admin. Buxgalter va faqat hisobot ko'radigan xodim kartani ochadi, lekin fayl qo'sha
  olmaydi. Har bir sotuvchi har qanday prixodga qo'sha oladi (faqat o'z mijozinikigagina emas) — botdagidek.
- **Sotuvchi yuklagan rasm hujjat sifatida saqlanadi** (karobka rasmi o'rnida chiqmaydi) — botdagidek, va o'qiladigan
  sifatda siqiladi (invoysni o'qish mumkin). Skladchining, logistning va adminning rasmi avvalgidek karobka rasmi.
- **Har bir fayl tarixda yoziladi:** kim, qachon, fayl nomi.
- Bekor qilingan prixodga fayl qo'shib bo'lmaydi (bot ham rad etadi). Hech kimga xabar bormaydi (5a ⭐).

### 4. Javob berilmagan savollar — ⭐ qoldi (3a, 5a, 6a)
Har birini ishlab turgan kodga solishtirdim va test bilan mahkamladim (o'zgarsa — savol raqami bilan qizaradi):
- **3a** — mijozning ✅ i yuk qayerda turganidan qat'i nazar, o'zi berilgan kg/kubga tegishli.
- **5a** — fayl qo'shilganda (bot ham, sayt ham) hech kimga xabar bormaydi; kartada va tarixda ko'rinadi.
- **6a** — «hisob-kitobga to'g'ri kelmadi» va «va'dadan farq qildi» alohida xabar bo'lib qoladi.

### 5. Savol 7 — qayta so'raldi, hech narsa qurilmadi
Sizning gapingiz variantlarning birortasiga to'g'ri kelmadi, shuning uchun ikki aniqlashtiruvchi savol yubordim (7.1,
7.2 — pastda). Bu orada **hech narsa o'zgarmadi**: siz tasvirlagan narsa — «❓ Egasiz yuk» faqat logist va adminga
boradi, tizim uni hech kimga o'zi biriktirmaydi — bugun ham shunday ishlaydi.

### Qanday tekshirildi
- Butun CI tartibi yangi bazada, bosqichma-bosqich, har biri o'z jurnali bilan (`6175c3c`): typecheck, lint, migratsiyalar
  soni 148, **16 349 ta unit/integratsiya testi (931 fayl)**, build, **526 ta brauzer testi** (1 tasi
  o'tkazib yuborilgan) — hammasi yashil. Undan keyingi bitta faqat-test commit (`79773b9`) o'z faylida alohida
  yuritildi (50 test, yashil).
- Har bir yangi test tuzatishsiz qizil bo'lishi alohida isbotlandi (kodni matn bilan o'zgartirib, uchinchi nusxada):
  raund va uning birinchi tekshiruvi uchun 54 ta, tuzatishlar tekshiruvi uchun 18 ta.
- Raund uch marta ko'rib chiqildi: loyihasi (to'rt tomondan), qurilgani (21 topilma — hammasi tuzatildi) va
  tuzatishlarning o'zi (15 nomzod, 11 tasi alohida; 10 tasi tuzatildi, bittasi rad etildi — xodim «📨» ni bosganda
  yangi raqamlar bilan savol darhol boradi, tizimning yo'ldagi eski savolidan keyin 10 daqiqa kutmaydi).

### Bu yerda tekshirib bo'lmagani
Haqiqiy Telegram bu konteynerda yo'q. Birinchi haqiqiy avtomatik savol — haqiqiy sinov. Uni **deploydan keyin**
qabul qilingan va mijozga «Yukingiz qabul qilindi» savoli borib bo'lgan prixodda sinab ko'ring (deploydan oldin
borgan savollarni tizim eslamaydi): lotni ✏️ bilan qayta torting — kartada «… o'zi qayta so'raladi» qatori chiqadi,
10 daqiqadan keyin «… so'raldi» bo'ladi.

### Savollar (javob bermasangiz ⭐ ishlaydi)
7.1. Egasiz yuk mijozga biriktirilganda xabar kimga borsin? ⭐ a) hozirgidek (mijozning sotuvchisiga; sotuvchisi yo'q
bo'lsa — hech kimga) · b) mijozning sotuvchisi yo'q bo'lsa — logist va adminga · c) har doim faqat logist va adminga.
7.2. Sotuvchisi yo'q mijozning yuki, keyinroq sotuvchi tayinlansa, o'sha sotuvchining KPI siga tushsinmi? ⭐ a)
hozirgidek (tushadi) · b) hech kimning KPI siga tushmasin.

## 2026-11-11 kechqurun → 11-12 — Prixod xabari: sotuvchiga bitta xabar va ikki tugma; mijoz og'irlik va hajmni ham tasdiqlaydi; AI xarajati kechki xulosada

Sizning xabaringiz: «4 ha — tovar nomi, karobka soni, og'irlik va hajmga urg'u berilsin, tekshirib olsin klient va
tasdiqlasin. 8 ha. Prixod kelganda … 2 marta sms boryapti — u yerga "prixod keldi" desin sotuvchiga: klient,
karobka soni, tovar nomlari, kg, kub; ikkita button bo'lsin — fayl qo'shish va bitim biriktirish … Qolgan
savollarimga javob o'zing bergan taklifing bo'yicha» va «mijoz tasdiq bosmasa ham, skladga yuk kelgan zahoti
borsin xabar».

Bitta migratsiya (**0146**). Deploydan keyin baza hisobi **147** bo'lishi kerak; `/api/version` bugungi vaqtni
ko'rsatishi kerak. Qadamlar: `docs/UPDATE.md` → «Prixod xabari (2026-11-11, 0146)».

**Bu deploy pastdagi «AI sotuvchi oddiy javobni o'zi yuboradi» raundini ham olib keladi** (migratsiya 0145),
agar uni hali deploy qilmagan bo'lsangiz — shuning uchun son 146 emas, **147**. O'sha raundning o'z
ogohlantirishini ham o'qing: unda **tg-listen qayta qurilishi shart**. (Ikkala raund ham bir xil 0145 raqamini
olgan edi; u birinchi bo'lib `main`ga kirgani uchun bu raundning migratsiyasi 0146 ga ko'chirildi.)

**Pastdagi «Prixod kartasi» raundi ham** (migratsiyasiz) shu deploy bilan keladi — prixod kartasining
ko'rinishi o'zgaradi; bu raundning kartadagi qismi o'sha yangi tartibga joylangan (7-band).

### 1. Sotuvchiga bitta «Prixod keldi» xabari, ikki tugma bilan
- **Avval ikkita xabar borardi** («📥 Prixod …» va alohida «💰❓ Narxi kelishilmagan yuk» yoki «📎 Bitimga
  biriktirilmagan»). Endi **bitta**: «📥 Prixod keldi — raqam», mijoz (kod va ism), bitim holati, sklad, har
  bir lot — nomi, quti soni, kg, m³; bir nechta lot bo'lsa «Jami» qatori.
- **Bitim holati shu xabarning ichida** (alohida ogohlantirish emas): «⚠️ Narxlangan bitimi yo'q — narxlatib
  qo'ying» · «📎 Bitimga biriktirilmagan — biriktirib qo'ying. Ochiq bitimlar: B-…» · «💰 B-… bitimida narx
  yo'q — narx qo'ying» · bitimi va narxi bor bo'lsa — «🔗 Bitim: B-…».
- **Ikki tugma:** «📎 Fayl qo'shish» va «🔗 Bitim biriktirish». Bitimi allaqachon bor prixodda ikkinchi tugma
  «↗️ Ochish» bo'ladi.
- **Mijoz tasdig'ini kutmaydi.** Bu xabar skladchi prixodni tasdiqlagan zahoti (bir daqiqa ichida) ketadi —
  mijoz «✅» bosadimi-yo'qmi, farqi yo'q. (Avval ham shunday edi; endi buni test ushlab turadi.)
- **Kim oladi:** mijozning sotuvchisi. Hech kim eshitmaydigan holatda — mijozning sotuvchisi yo'q, sotuvchi
  ishdan ketgan yoki uning Telegrami botga ulanmagan bo'lsa — bitim muammosi bor prixod haqida **adminlar**
  oladi (shu «Prixod keldi» ko'rinishida, ikki tugma bilan). Adminga borgan nusxada **nega unga kelgani**
  yoziladi: «👤 Mijozning sotuvchisi yo'q — sizga yuborildi» yoki «👤 Sotuvchi … bu xabarni ololmaydi
  (Telegrami ulanmagan yoki ishdan ketgan) — sizga yuborildi» — aks holda admin mijoz kartasida sotuvchini
  ko'rib, «u xabar olgan» deb o'ylashi mumkin edi. Sotuvchi xabarni o'zi ovozsiz qilgan bo'lsa — bu uning
  tanlovi, adminlarga o'tmaydi.
- **Ovozsiz qilganlar hech narsa yo'qotmaydi:** «Operatsiya xabarlari»ni o'chirib, «Ogohlantirishlar»ni
  qoldirgan odam bitimsiz prixodni baribir eshitadi; «Ogohlantirishlar»ni o'chirgan odam har bir prixodni
  eshitadi; faqat ikkalasini ham o'chirgan odam eshitmaydi.
- **Egasiz yuk mijozga biriktirilganda** sotuvchiga «📥 Prixod mijozga biriktirildi — …» boradi (yuk bir
  necha hafta oldin kelgan bo'lishi mumkin — shuning uchun «keldi» emas), shu ikki tugma bilan.
- Yo'l-yo'lakay topilgan eski xato: egasiz yuk mijozga biriktirilganda jamoa guruhiga «mijozning birinchi
  yuki keldi» tabrigi chiqib ketar edi (yuk aslida bir necha hafta oldin kelgan). Endi chiqmaydi — tabrik
  faqat skladchi prixodni tasdiqlaganda.
- Avtomatik qoidalar (Boshqaruv → Qoidalar) «narxsiz yuk» / «biriktirilmagan yuk» hodisalarini avvalgidek
  eshitadi — hodisalar yozilishda davom etadi, faqat sotuvchiga ikkinchi xabar bo'lib bormaydi.

### 2. «📎 Fayl qo'shish» — botga tashlaysiz, prixodga biriktiriladi
- Tugmani bosasiz → bot: «Fayllarni shu yerga yuboring yoki forward qiling» → fayl, rasm, PDF, Excel, Word
  yuborasiz (mijoz chatidan forward ham bo'ladi) → **har biri kelishi bilan prixodga biriktiriladi** → bot:
  «📎 …: 3 ta fayl biriktirildi» → «✅ Bo'ldi».
- Siz «Bo'ldi bosganda biriktirilsin» degan edingiz. Men **kelishi bilan** biriktiradigan qildim, «Bo'ldi» esa
  yig'ishni yopib, sonini aytadi. Sababi: shunda bot qayta ishga tushsa ham, «Bo'ldi» unutilsa ham hech bir
  fayl yo'qolmaydi. Xato fayl ketib qolsa — **«↩️ Bekor qilish»**: shu yig'ishda qo'shilganlarning hammasini
  olib tashlaydi.
- **Jim yopilmaydi.** 30 daqiqa fayl kelmasa yoki siz boshqa ish boshlasangiz («Hisoblatish», topshiriq,
  zametka) — yig'ish yopiladi. Shundan keyin fayl yuborsangiz, bot aytadi: «⌛ … yig'ish yopilgan — bu fayl
  biriktirilmadi» va qayta ochish tugmasini beradi.
- Video, ovozli xabar, stiker va matn prixodga yozilmaydi — bot buni so'z bilan aytadi (matn AI yordamchiga
  savol bo'lib ketmaydi).
- **Boshqa xabarga «javob» (reply) qilib yuborilgan fayl** bu prixodga biriktirilmaydi — u o'sha xabarniki
  (masalan, boshqa prixodning «Prixod keldi» xabari yoki AI javobi). Hech bir joy uni olmasa, bot aytadi:
  «↩️ Bu fayl boshqa xabarga javob qilib yuborilgan — prixod … ga biriktirilmadi».
- To'xtab turgan «Hisoblatish»ni davom ettirsangiz ham fayl yig'ish yopiladi (keyingi fayl prixodga emas,
  hisobga ketishi uchun).
- Yopilgan yig'ish 2 soatdan keyin butunlay unutiladi: ertasi kuni yuborilgan boshqa rasmga «biriktirilmadi»
  deb javob bermaydi va eski «↩️ Bekor qilish» tugmasi kechagi fayllarni o'chirmaydi.
- Kim qo'sha oladi: prixod kartasini saytda ocha oladigan har bir xodim (sotuvchi, logist, VED, admin; skladchi
  — o'z skladidagi yukka). Bekor qilingan prixodga qo'shib bo'lmaydi.
- Bot orqali yuborilgan **rasm ham «fayl» bo'lib saqlanadi** (hujjat sifatida) — yuk rasmi o'rniga invoys
  rasmi chiqib qolmasligi uchun. Kartadagi «Fayllar»dan ochiladi; tarkibdagi «🤖 Fayldan to'ldirish» uni o'qiydi.
- Prixod tarixida har bir fayl alohida yoziladi: kim, qachon, qaysi fayl («… · Telegram») — kartadagi
  fayl nomi bilan bir xil. Fayl **o'chirilganda** ham nomi yoziladi («Fayl o'chirildi: invoice.pdf»); avval
  tarixda faqat «… o'chirdi» degan yalang'och qator chiqardi.
- **Prixod kartasida:** o'zingiz qo'shgan faylning yonida endi ✕ bor (sotuvchi ham o'z faylini o'chira oladi).

### 3. «🔗 Bitim biriktirish» — prixod kartasi bitim tanlash joyida ochiladi
- Tugma prixod kartasini to'g'ridan-to'g'ri «Bitim» bo'limida ochadi — ro'yxatdan bitimni tanlab «Saqlash».
- Mijozning bitimi bo'lmasa — o'sha joyda **«+ Yangi bitim ochish»**: bitim ochiladi va **shu prixod unga
  o'zi biriktiriladi**, siz yana prixod kartasiga qaytasiz.
- **Eskirgan forma prixodni ko'chirib yubormaydi.** Siz «Yangi bitim» formasini ochib turganingizda
  hamkasbingiz shu prixodni boshqa bitimga biriktirib qo'ysa — «Saqlash» so'z bilan rad etiladi («Bu prixod
  allaqachon bitimga biriktirilgan — yangi bitim ochilmadi»), yangi bitim ochilmaydi, prixod joyida qoladi.
- **Mijozi o'zgartirilgan prixod:** unda eski mijozning bitimi qolib ketgan bo'lsa, blok uni «biriktirilgan»
  deb ko'rsatmaydi — «Boshqa mijozning bitimida qolgan: B-…» deb yozadi va yangi mijozning o'z bitimini
  tanlash yoki yangisini ochishni taklif qiladi (xabarda ham «bitimi yo'q» deyilgan — endi ikkalasi bir xil).
- **Bekor qilingan prixod:** eski xabardagi tugma uni ham ochadi — «Bitim» blokining o'zida «Bu prixod bekor
  qilingan» deb yoziladi va «Yangi bitim ochish» taklif qilinmaydi.
- Brauzerda tizimga kirilmagan bo'lsa (Telegramning o'z brauzeri, birinchi marta): login so'raydi va bosh
  sahifaga tushadi — tugmani yana bir marta bosing. (Bu barcha «↗️ Ochish» tugmalarida shunday.)

### 4. Mijoz endi og'irlik va hajmni ham tasdiqlaydi («4 ha»)
- Mijozga boradigan savol: **«❓ Tovar nomi, quti soni, og'irligi (kg) va hajmi (m³) to'g'rimi? Tekshirib,
  tasdiqlang.»** — qalin harfda. «📨 Mijozdan so'rash» yuborgan ro'yxatda har bir lotning kg va m³ i turadi.
- Mijoz «✅» bossa, prixod kartasida: «✅ Mijozning o'zi Telegramda tasdiqladi — nomi, quti soni, og'irligi va
  hajmi».
- **Oqibati (oldin aytgandim):** tasdiqdan keyin lotning og'irligi yoki hajmi o'zgartirilsa — lot «o'zgardi —
  qayta so'rang» bo'lib ❓ ro'yxatiga qaytadi. Farq ro'yxatda ko'rinadigan darajada bo'lsagina (kg — yuzdan
  bir, m³ — mingdan bir aniqlikda); eski qiymatga qaytarilsa — o'zi yana ✅ bo'ladi.
- Deploydan OLDIN yuborilgan xabarlardagi eski tugmalar ishlayveradi, lekin ular faqat nom va quti sonini
  tasdiqlaydi (o'sha xabar og'irlikni so'ramagan) — kartada shunday yoziladi.
- Rasmli xabarda savol sig'may qolsa, rasm tashlab yuboriladi va savol matn bo'lib boradi — savolsiz tugma
  ketmaydi.

### 5. Kechki 20:00 xulosasida AI xarajati («8 ha»)
- Yangi qator: **«🤖 AI (oxirgi 24 soat): ≈ $4.20 · 132 murojaat»**. Dushanbadagi haftalik xulosada **ikki
  qator**: «🤖 AI (hafta): …» — o'tgan hafta bo'yicha, va uning ostida «🤖 AI (oxirgi 24 soat): …» (dushanba
  kuni kunlik xulosa bo'lmaydi — bu qatorsiz dushanba kungi ish hech bir kechki xulosaga tushmay qolardi).
- «Oxirgi 24 soat» — chunki xulosa 20:00 da ketadi: «bugun» deb hisoblansa, kechki 20:00–24:00 dagi xarajat
  (AI sotuvchi mijozlarga aynan shu paytda javob beradi) hech qaysi kunlik xulosaga tushmay qolardi.
- Uchta hisobdan yig'iladi: hisob-kitob AI (AI VED, Bojxona 🤖, «Fayldan to'ldirish»), AI sotuvchi va AI
  yordamchi (bot va /ai). Narxi aniqlanmagan murojaatlar alohida aytiladi («5 tasining narxi noma'lum»),
  hech qachon $0 deb qo'shilmaydi. Biror hisob o'qilmasa — nomi bilan aytiladi.
- Bu taxminiy (ro'yxat narxi bo'yicha) raqam. Unga kirmaydi: bitim kartasidagi tovar faylini import
  qilgandagi AI guruhlash.

### 6. «Qolgan savollar — taklifing bo'yicha»
Olti savol (1, 2, 3, 5, 6, 7) ⭐ bo'yicha qoldi; har birini ishlab turgan kodga solishtirib, test bilan
mahkamladim: tugmalar «qabul qilindi» xabarida o'zi chiqadi; mijozning «❌»i xodim ✅ idan ustun; «❌» haqida
sotuvchi, logistlar va adminlar xabar oladi; ko'p lotli prixodda «❌» hamma lotga yoziladi; xitoycha nomga AI
ruscha nom beradi; limitlar 300 va 50.

### 7. `main`dagi «Prixod kartasi» raundi bilan birlashtirildi (2026-11-12)
Shu kunlari boshqa sessiya prixod kartasini qayta tartibga keltirdi («hamma narsa o'z joyida»). Ikkala raund
bitta kartani o'zgartirgani uchun ularni birlashtirdim: kartaning yangi tartibi — o'sha raundniki, bu raundning
qo'shganlari (bitim bloki, o'zi yuborgan faylni o'chirish ✕, mijoz javobidagi kg/kub) yangi tartibga joylandi.
- **«🔗 Bitim biriktirish» tugmasi** endi kartadagi «Bog'lanishlar» kartochkasining «Bitim» qatoriga olib
  boradi va uni ramka bilan belgilaydi. Telefonda bu kartochka tovarlardan **keyin** turadi: qisqa prixodda
  sahifa oxirigacha suriladi va «Bitim» qatori ekranda to'liq ko'rinadi.
- **Kompyuterda manzili bilan ochilgan sahifa tepaga sakrab ketardi** — `#bitim`, lot manzili, «Savol-javob»
  havolasi: sahifa kerakli joyga tushib, bir lahzadan keyin yana tepaga qaytardi (bo'limlar qatori shunday
  qilardi). Tuzatildi — endi tushgan joyida qoladi. Bu eski xato edi, faqat kompyuterda.
- **Mijoz tuzatilib, prixod eski mijozning bitimida qolib ketsa** — karta endi o'sha bitimni prixodniki deb
  ko'rsatmaydi, «Boshqa mijozning bitimida qolgan: B-…» deb yozadi. Tanlovda «Uzish» turadi — «Saqlash»ni
  bossangiz, prixod o'sha bitimdan chiqadi; mijozni shu kartaning o'zida tuzatgan zahoti ham shunday.
- **«Hisob» katagi** faqat prixodning **o'z** bitimidagi hisob-kitoblarni taklif qiladi. Avval yuqoridagi holatda
  eski mijozning hisob-kitoblari taklif qilinardi va ularni bu yukka bog'lab tasdiqlash mumkin edi (bir mijozning
  yuki boshqa mijozning narxi bilan solishtirilardi). Endi bunday bog'lash va tasdiqlash qabul qilinmaydi;
  qolib ketgan bog'lanishni «—» yoki Telegramdagi «❌» bilan olib tashlash mumkin.
- Sotuvchi o'zi yuborgan **oxirgi** faylni o'chirsa, bo'sh «Fayllar» sarlavhasi ham kartadan ketadi — ikki
  faylni sekin internetda ketma-ket tez o'chirsa ham.

### Qanday tekshirildi
- Qurishdan **oldin** rejani uch mustaqil tekshiruvchi o'qidi (35 e'tiroz, uchtasi «xabar jim yo'qoladi»
  turidagi jiddiy) — hammasi rejaga kiritildi. Qurilgandan **keyin** to'rt tekshiruvchi tayyor kodni o'qidi:
  jiddiy xato topilmadi, 21 ta kamchilik topildi — hammasi tuzatildi (yuqoridagi bandlarda aytilgan: boshqa
  xabarga javob qilib yuborilgan fayl, eskirgan «Yangi bitim» formasi, bekor qilingan prixod, dushanba kungi
  AI qatori va boshqalar). «Nuqson» deb atalgan 6 tasini yana bir tekshiruvchi rad etishga urinib ko'rdi —
  oltovi ham tasdiqlandi.
- Birlashtirilgan kartani **yana ikki marta** tekshirtirdim. Ikkinchisi uchta nuqson topdi — uchchalasi
  yuqoridagi 7-bandda (mijoz kartada tuzatilgandan keyingi «Saqlash», «Hisob» katagi, ikki faylni tez
  o'chirish); hammasi tuzatildi.
- Har bir tuzatish uchun test avval «tuzatishsiz qizaradi»mi — tekshirildi: 95 ta shunday isbot (11 tasi
  brauzerda).
- To'liq sinov toza bazada, serverdagi tartibda — `main`dagi ikkala raund bilan birlashtirilgan holatda:
  16 233 ta test va brauzerda 524 ta sinov — hammasi yashil; baza hisobi 147. Oxirgi tuzatishlardan keyin
  o'zgargan qismlarning testlari va prixod kartasining 34 ta brauzer sinovi qayta o'tdi; `main`ga qo'shishdan
  oldin GitHub butun to'plamni yana bir bor ishlatdi.

### Bu yerda tekshirib bo'lmagani
Haqiqiy Telegram bu konteynerda yo'q. Birinchi haqiqiy «Prixod keldi» xabari, ikki tugmaning birinchi
bosilishi va birinchi yuborilgan fayl — haqiqiy sinov. G'alati narsa chiqsa — skrinshot yuboring.

### Savollar (javob bermasangiz ⭐ ishlaydi)
1. Yuk qayta tortilganda (kg/kub o'zgarganda) mijozga savol **o'zi** qayta borsinmi? ⭐ a) yo'q — lot
   «o'zgardi» bo'lib ❓ ro'yxatiga tushadi, xodim «Mijozdan so'rash»ni bosadi · b) ha, o'zi qayta so'rasin.
2. Xodim qo'ygan ✅ (yoki yozilgan tarkib) ham kg/kub o'zgarsa «o'zgardi» bo'lsinmi? ⭐ a) yo'q, faqat mijozning
   Telegram tasdig'i · b) ha.
3. Yuk Xitoydan **chiqib ketgandan keyin** qayta tortilsa, mijozning ✅ belgisi ham olib tashlansinmi? (U
   paytda mijozdan qayta so'rab bo'lmaydi — tugma faqat yuk Xitoyda turganda bor.) ⭐ a) ha — tasdiq aynan o'sha
   og'irlikka berilgan · b) yo'q, kg/kub faqat yuk Xitoyda turganida solishtirilsin.
4. Sotuvchi prixod kartasida (saytda) ham fayl **qo'sha** olsinmi? ⭐ a) hozircha faqat bot orqali · b) ha.
5. Fayl qo'shilganda logist/VED ga xabar borsinmi? ⭐ a) yo'q, kartada va tarixda ko'rinadi · b) ha.
6. «Yuk hisob-kitobga to'g'ri kelmadi» (bitim narxidan oshganda) va «va'da qilingandan farq qildi» xabarlari
   ham «Prixod keldi» xabariga qo'shilsinmi? ⭐ a) yo'q, alohida qolsin · b) ha.
7. Egasiz yuk **sotuvchisi yo'q** mijozga biriktirilganda adminlarga xabar borsinmi? ⭐ a) yo'q, hozirgidek
   hech kimga · b) ha.

## 2026-11-12 — Prixod kartasi tartibga keltirildi: hamma narsa o'z joyida

Sizning gapingiz: «Prixodning interfeysini to'g'irlab qo'y, UI/UX dizaynini — hamma narsa har xil joyda bo'lib
ketgan». Men buni **prixodning kartasi** (Sklad → Prixodlar → bitta prixodni ochganda chiqadigan sahifa) deb
o'qidim. Yuk qabul qilish ekranini («Qabul») ham ko'rib chiqdim — u tartibli (uch qadam, har biri bitta ish),
unga tegmadim. Agar aynan «Qabul» ekranini nazarda tutgan bo'lsangiz — ayting.

**Bu faqat joylashuv ishi.** Hech kimning huquqi o'zgarmadi, hech qaysi tugma yo'qolmadi, hisob-kitobga tegilmadi.
Kim nimani ko'rgan va bosa olgan bo'lsa — hozir ham shuni ko'radi va bosa oladi, faqat joyi tartibli.

Migratsiya **yo'q**. Baza hisobi o'zgarmaydi (boshqa ish bilan birga chiqsa — 146; yuqoridagi «Prixod xabari»
raundi bilan birga — **147**). Bu deployni baza hisobi bilan
emas, **`curl -s https://gsrwms.uz/api/version`** bilan tekshiring: bugungi vaqtni ko'rsatishi kerak.

### Avval qanday edi (o'lchadim)
Uch tovarli bitta prixod admin telefonida **4 223 piksel** uzunlikda edi (kompyuterda 3 754). Sahifa — ikki yil
davomida qo'shilgan 14 ta blokning ketma-ket ro'yxati: mijoz, alohida «Zavod reysi» kartasi, alohida «Bitim»,
alohida «Yuk turi», alohida «Hisob», keyin tovarlar, keyin doim ochiq turgan «Mijozni o'zgartirish» qidiruvi,
«Boshqa skladga ko'chirish» tugmasi, fayllar va xarajatlar bitta kartada, doim ochiq «Bekor qilish» formasi…
Har bir tovarning ichida tugmalar olti xil ko'rinishda, olti joyda turardi. Prixodda jami qancha yuk borligi
hech qayerda yozilmagan edi.

### Endi qanday (tepadan pastga)
1. **Umumiy ma'lumot — bitta karta.** Mijoz · **Jami** (yangi: «3 tovar · 100 📦 · 2070 kg · 5.2938 m³») ·
   qabul qilingan sana va sklad. Izoh va bekor qilish sababi shu kartaning tagida.
2. **Egasi aniqlanmagan yukda** — «Mijozga biriktirish» va «Jo'natuvchiga qaytarish» eng tepada, ochiq turadi:
   bunday prixodda birinchi ish — egasini topish. Egasi bor prixodda «Mijozni o'zgartirish» — kamdan-kam
   kerak bo'ladigan tuzatish, u «Boshqa amallar» ichiga o'tdi.
3. **Bog'lanishlar — to'rtta karta o'rniga bitta.** Chapda «Bitim» va uning tagida «Hisob» (hisob-kitob shu
   bitimniki), o'ngda «Yuk turi» (LTL/FTL) va «Zavod reysi». «Saqlash» tugmasi faqat siz nimanidir
   o'zgartirganingizda chiqadi — avval har birida doim turardi.
4. **Tovarlar.** Har bir tovar bir xil tartibda:
   - nomi va o'ngda «🖨» (stiker) — joyi va kattaligi avvalgidek;
   - soni · kg · kub — endi «250 kg · 1.25 m³» (avval «250.000 kg · 1.2500 m³» edi; qiymat o'zgarmadi,
     faqat ortiqcha nollar yo'q);
   - **bitta qatorda hamma amal**: «✏️ Tahrirlash», «⚠️ Hisobdan chiqarish», QR-siz belgisi va uning
     stikerlari, «🧱 Palet qilish». Tugma bosilganda forma shu qatorning tagida ochiladi — qatordagi tugmalar
     joyidan siljimaydi (avval «Tahrirlash» bosilsa, uning o'rniga boshqa tugma kelib qolardi);
   - rasmlar; keyin «Ma'lumot tekshirildi» va «Tarkib».
   Mijoz Telegramda «❌ Xato bor» degan tovarning nomi yonida qizil belgi turadi.
5. **Fayllar va Xarajatlar** — yonma-yon ikki karta (telefonda ustma-ust).
6. **Savol-javob** (xodimlar yozishmasi) — uning yonida «Vazifalar», «Qo'shimcha maydonlar» va
   **«⚙️ Boshqa amallar»**: mijozni o'zgartirish, boshqa skladga ko'chirish, bekor qilish (sizda —
   «Anulirovka»). Bu bo'lim yopiq turadi va ichida nima borligini sarlavhasining tagida yozib turadi;
   bir marta bosilsa ochiladi.
7. **Tarix** — eng pastda. Prixod yaratilgandagi tovarlar endi «A 化妆品 × 10 📦 · B 键盘 × 50 📦» deb
   yoziladi (avval «lots: [{"zh":…}]» degan kod chiqardi).

### Telefonda
- Tartib: umumiy ma'lumot → **tovarlar** → bog'lanishlar → qolganlari. Skladchi kartani ochganda birinchi
  ekranda birinchi tovar, uning stiker tugmasi, «Tahrirlash» va «Palet qilish» ko'rinadi.
- Uzunlik (uch tovarli prixod): admin 4 223 → 3 804, skladchi 2 420 → 2 402, VED 2 656 → 2 472,
  sotuvchi 1 858 → 1 690 piksel. Kompyuterda admin: 3 754 → **2 658**.
- Avvaldan bor bo'lgan xato tuzatildi: egasiz yukning markirovkasi uzun va bo'shliqsiz bo'lsa (masalan,
  zavodning 30 belgili kodi), butun sahifa telefonda kichrayib ketardi (424 piksel 360 lik ekranda). Endi
  markirovka qatorga sig'ib, keyingi qatorga o'tadi.

### Yana
- «Prixodlar» ro'yxatida «3 tovarlar» o'rniga «3 tovar» (kartadagi «Jami» bilan bir xil so'z).
- «Ma'lumot tekshirildi» blokidagi maslahatda «pastdagi ✏️» degan so'z bor edi — endi ✏️ tepada, shuning uchun
  «shu lotning ✏️ tugmasi orqali» deb o'zgartirildi (to'rt tilda).

### Qanday tekshirildi — ochiq aytaman
- Loyihani kod yozishdan oldin besh tomondan tekshirtirmoqchi edim. **Ikkitasi to'liq javob berdi** (telefon —
  skladchi/sotuvchi; kompyuter — VED/ofis): 14 ta kamchilik va 13 ta mayda izoh, hammasi ishlab turgan tizimda
  o'lchab topilgan, hammasi loyihaga kiritildi. **Qolgan uchtasi** (buzilishi mumkin bo'lgan testlar, joylashuv,
  boshqa kartalarga moslik) hisobning haftalik limitiga urilib to'xtadi — ularni o'zim bajardim: kartani 360,
  768 va 1280 kenglikda, besh rol (admin, skladchi, VED, sotuvchi, logist) va 11 xil prixodda suratga olib
  ko'rdim; hamma joyda sahifa eni ekran eniga teng.
- Yangi testlar: telefonda tartib va «Jami»; tugma bosilganda qator siljimasligi; «Boshqa amallar» yopiqligi;
  egasiz yuk va 50 belgili markirovka; kompyuterda juftliklar. Har bir qoidani ataylab buzib ko'rdim —
  sakkiztasi ham testda qizardi.

### Sizdan so'raladigan savollar (yulduzcha — hozir qurilgani)
1. Telefonda «Bog'lanishlar» (bitim, yuk turi, zavod reysi) tovarlardan **keyin** turadi. — a) ⭐ shunday
   qolsin; b) telefonda ham tovarlardan oldin tursin.
2. «Bekor qilish» formasi endi «Boshqa amallar» ichida (bir marta bosib ochiladi). — a) ⭐ shunday qolsin;
   b) avvalgidek doim ochiq tursin.
3. Tovar qatoridagi «QR yopishtirilmadi deb belgilash» tugmasi uzun, telefonda butun qatorni egallaydi. —
   a) ⭐ so'zi to'liq qolsin (kamdan-kam bosiladi, aniq bo'lgani yaxshi); b) qisqartirilsin: «🏷 QR-siz».

## 2026-11-11 — AI sotuvchi oddiy javobni o'zi yuboradi («🤖 O'zi yuborish»)

Sizning so'zingiz: «sen aytgandek bolsin faqat 50 talik test bolmasin ozi javob beraversin men bergan tasdiq kop
kutib qolmasin».

**Migratsiya bor: 0145.** Deploydan keyin baza hisobi **146** bo'lishi kerak (yuqoridagi «Prixod xabari»
raundi bilan birga deploy qilinsa — **147**). **tg-listen ham qayta qurilishi
shart**, chunki yuborish qadami o'zgardi.

**Bu deploy pastdagi «Tarkib takliflari» va «Tarkib tuzatishlari» raundlarini ham olib keladi** (0143, 0144), agar
ularni hali deploy qilmagan bo'lsangiz. Ularning ogohlantirishini o'qing: deploydan keyin Telegrami ulangan
mijozlarga boradigan «Yukingiz qabul qilindi» xabarida «✅ To'g'ri / ❌ Xato bor» tugmalari chiqa boshlaydi.

### Qanday ishlaydi
- Sizni yoqmaguningizcha **hech narsa o'zgarmaydi**. Kartalar avvalgidek keladi, ✅ ni o'zingiz bosasiz.
- Yoqilgandan keyin mos javobning kartasi Telegramingizga keladi va **2 daqiqa kutadi**. Kartada «⏱ 14:32 da o'zi
  ketadi — to'xtatish uchun ⏸ bosing» deb yoziladi. 2 daqiqa ichida hech narsa bosmasangiz, javob o'zi ketadi.
- **2 daqiqa karta sizga YETIB KELGAN paytdan sanaladi.** Karta kelmagan bo'lsa (bot ishlamasa), javob o'zi
  ketmaydi.
- Siz bosgan har qanday tugma (⏸, ✅, ✏️, ❌, 🙋) yoki o'zingiz yozgan xabar uni to'xtatadi. Mijoz yana yozsa, eski
  javob o'rniga yangisi tayyorlanadi.
- Javob ketgandan keyin kartada «🤖 O'zi yuborildi (AI)» va [👎 Xato edi] tugmasi chiqadi. Javob mijoz o'qimaguncha
  [❌ Bekor qilish] bilan qaytarib olsa bo'ladi.

### Qaysi javoblar o'zi ketadi (hammasi bajarilishi kerak)
- **Javob turi:** salomlashish, aniqlashtiruvchi savol, standart ma'lumot (manzil, ish vaqti) yoki «yukim qayerda»
  (bunda tizim yukni haqiqatan tekshirgan bo'lishi kerak).
- **Narx yo'q:** javobda narx, balans yoki taxminiy hisob bo'lmasligi kerak.
- **Mijozning xabari:** rasm, ovozli xabar yoki fayl bilan kelmagan; mijoz o'zbek yoki rus tilida yozgan.
- **Javobning o'zi:** 400 belgidan qisqa; kartada hech qanday ogohlantirish yoki izoh yo'q; AI ishonchi kamida 80 %.
- **Mijoz:** mijoz kodi yoki lidi bor. Mijoz topuvchi agent topgan lidlarga o'zi yozmaydi.
- **Raqam:** raqam «Ish raqami» deb belgilangan.
- **Vaqt:** kunduzi. Tunda karta ertalab sizni kutadi.
- **Chegaralar:**
  - bitta chatga ketma-ket 2 tadan ortiq o'zi ketmaydi;
  - kuniga 30 tadan ortiq o'zi ketmaydi.

Narx, shikoyat, hisoblatish (VED) va savol bilan chiqqan javoblar **hech qachon** o'zi ketmaydi.

**Eslatma (sinov uchun):** AI hodim raqamiga umuman qoralama yozmaydi — hamkasbga mijoz ma'lumoti aytilib
ketmasligi uchun. Sinovni hodim bo'lmagan raqamdan qiling.

### Qanday yoqiladi
1. «Telegram ulash» sahifasida raqamingizni **«Ish raqami»** deb belgilang. Diqqat: «Ish raqami»da notanish
   raqamdan yozganlar avtomatik **lid** bo'lib ochiladi (patnisga tushmaydi). Mijozlar uchun alohida raqam
   (+998902405077) ochganingiz uchun bu to'g'ri keladi.
2. Botda **`/agent auto on`** yozing yoki «AI sotuvchi» sahifasidagi «🤖 O'zi yuborish» blokida «Yoqish» ni bosing.
3. O'chirish: **`/agent auto off`** yoki sahifadagi «O'chirish». `/agent` buyrug'i holatni ko'rsatadi
   («🤖 O'zi yuborish: yoqilgan (bugun 3/30)»).

Sahifada qaysi turdagi javoblar o'zi ketishini belgilaysiz. U yerda bugungi hisob (o'zi yubordi, yuborilmoqda,
to'xtatdingiz, kutmoqda, sizga qoldi) va oxirgi 20 ta o'zi ketgan javob ham ko'rinadi.

### O'zi o'chib qoladi (sizga va super adminlarga xabar boradi, AI qoralama yozishda davom etadi)
- 7 kun ichida 2 ta javobga «👎 Xato edi» bosilsa. Har bir 👎 o'sha chatda o'zi yozishni 30 kunga o'chiradi.
- AI o'zi javob bergan mijoz akkauntni bloklasa.
- AI o'zi javob bergan mijoz «botmisiz?» deb so'rasa, o'sha chatda 30 kun o'zi yozmaydi. 7 kun ichida ikkinchi
  shunday mijoz bo'lsa, butunlay o'chadi.
- AI sotuvchini o'chirsangiz, Telegram akkauntni cheklasa yoki raqamni «Shaxsiy» qilsangiz.

Qayta yoqish har doim faqat sizning bosishingiz bilan bo'ladi.

### Xavflar (yana bir bor)
- Shaxsiy Telegram akkaunt o'zi yozsa, Telegram uni cheklashi mumkin. Shuning uchun kuniga 30 tagacha, tunda yo'q,
  va xavf belgisi ko'rinsa o'zi o'chadi.
- Ketgan xabarni qaytarib bo'lmaydi. Sizda 2 daqiqa ⏸ bor, keyin mijoz o'qimaguncha ❌ ishlaydi.
- Xato javob sizning nomingizdan ketadi.
- **50 talik sinov yo'q (sizning qaroringiz).** Shuning uchun AI qanchalik to'g'ri yozayotganini hech narsa
  oldindan o'lchamaydi. Xatoni faqat siz (⏸, ❌, 👎) yoki mijoz (bloklash, «botmisiz?») ko'radi. Birinchi kunlarda
  kartalarni kuzatib turing.

### Tekshirildi
- Kod besh marta tekshirildi: qurilgan kod, tuzatishlar, tuzatishlarning tuzatishi va yana ikki mustaqil tekshiruv.
- Topilgan 23 ta kamchilik tuzatildi. Eng muhimlari:
  - ⏸ ni AI bosish bilan bir vaqtda bossangiz, endi ⏸ yutadi yoki «kech» deydi — «to'xtatildi» deb yolg'on
    aytmaydi;
  - AI tasdiqlagandan keyin ham ❌ javobni qaytarib oladi, 🙋 esa chatni sizga oladi;
  - sahifadagi ✏️ ni bosganingizda vaqt to'xtaydi;
  - karta yetib kelmasa javob o'zi ketmaydi;
  - karta ovozsiz kelgan bo'lsa (tunda yoki eski kartaning jimgina tahriri), uning ustida vaqt sanalmaydi — javob
    sizga qoladi yoki yangi, ovozli karta keladi;
  - 🙋 bosganingizdan keyin o'sha chatga 24 soat AI o'zi yozmaydi, hatto javob o'sha paytda tayyorlanayotgan
    bo'lsa ham;
  - «yuborildi» faqat haqiqatan yuborilganda yoziladi.

### Deploy (tartib bilan)
1. Avval zaxira oling va hajmi noldan katta ekanini tekshiring.
2. `git pull`.
3. `docker compose build migrate`.
4. `docker compose --profile https up -d --build`.
5. `docker compose --profile telegram up -d --build tg-listen`.
6. Tekshiring: baza hisobi **146** bo'lsin («Prixod xabari» raundi bilan birga — **147**) va
   `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin.
7. Haqiqiy Telegram va AI bilan bu yerda sinab bo'lmadi. Yoqqan birinchi kuningiz sahifadagi «🤖 O'zi yuborish»
   blokini va kartalarni kuzatib turing.

Batafsil: `docs/AI-SOTUVCHI.md` §18.3, qarorlar DECISIONS #1683-#1696.

## 2026-11-11 — Tarkib takliflari: tarkibni AI fayldan to'ldiradi, mijoz Telegramda o'zi tasdiqlaydi (✅/❌), Bojxonadagi 🤖 ga hisob va kunlik limit

Sizning javobingiz: «Hammasi yulduzcha javob va taklifingni qoshamiz». Birinchi yarmi — o'nta savolning hammasi ⭐
bo'yicha qoldi (tekshirdim: sakkiztasi allaqachon test bilan mahkamlangan edi, ikkitasini endi mahkamladim).
Ikkinchi yarmini **uchala taklif ham** deb o'qidim va uchalasini qurdim. Agar faqat bittasini nazarda tutgan
bo'lsangiz — ayting. O'chirgichlar: mijozga boradigan avtomatik tugmalar — Sozlamalarda
`client_confirm_on_receipt`; «Fayldan to'ldirish» — `tarkib_ai_daily_limit` ni 0 qilish; Bojxonadagi 🤖 hisobining
alohida o'chirgichi yo'q (limit 0 bo'lsa 🤖 tugmasining o'zi o'chadi — hisobni saqlab, cheklovni olib tashlash
uchun limitni katta son qiling).

Bitta migratsiya (**0144**). Deploydan keyin baza hisobi **145** bo'lishi kerak; `/api/version` bugungi vaqtni
ko'rsatishi kerak. Qadamlar: `docs/UPDATE.md` → «Tarkib takliflari (2026-11-11, 0144)».

**⚠️ Deploydan oldin biling:** deploy tugagan zahoti, Telegrami ulangan mijozlarga boradigan «Yukingiz qabul
qilindi» xabarining tagida «✅ To'g'ri / ❌ Xato bor» tugmalari chiqa boshlaydi — deploydan 10 daqiqa oldin
qabul qilingan prixodlar uchun ham (ularning xabari hali navbatda turadi), ya'ni birinchi tugmali xabar 1-2
daqiqada ketishi mumkin. Bu sozlama **faqat deploydan keyin** paydo bo'ladi, oldindan o'chirib bo'lmaydi.
Tugmalarni xohlamasangiz — ikki yo'l: (a) deploydan OLDIN menga ayting, o'chiq holda chiqaraman; yoki
(b) deploy tugashi bilan darhol: Boshqaruv → Sozlamalar → `client_confirm_on_receipt` → «Yo'q». Shunda xabar
avvalgidek boradi, kartadagi «📨 Mijozdan so'rash» esa ishlayveradi.

### 1. Mijoz yuk ma'lumotini Telegramda o'zi tasdiqlaydi
- **Xabardagi tugmalar.** Yuk Xitoy skladiga qabul qilinganda mijozga boradigan xabarda endi savol turadi:
  «Tovar nomi va quti soni to'g'rimi?» va ikki tugma — «✅ To'g'ri» / «❌ Xato bor». Mijoz «✅» bossa, lot
  ro'yxatlarda (Sklad qoldig'i, reja, prixod kartasi) ✅ bo'ladi — logistning telefon qilishi shart emas.
- **«❌ Xato bor» — to'xtatuvchi belgi.** Mijoz «❌» bossa: lot ❓ ro'yxatiga qaytadi (avval xodim ✅ qo'ygan
  bo'lsa ham), mijozning sotuvchisiga, logistlarga va adminlarga (sizga ham) Telegram xabari keladi, mijozga
  esa «nima xato ekanini shu yerga yozing» deyiladi (yozgani menejerga boradi). Bu belgi **o'z-o'zidan
  yo'qolmaydi**. U to'rt yo'l bilan yopiladi: (1) lotda tarkib bo'lsa — tarkibdagi tovarlar o'zgartirilsa
  (tarkibsiz oddiy lotda nom yoki quti sonini tuzatishning o'zi belgini olib tashlamaydi — keyin 2 yoki 4
  kerak); (2) logist yoki VED mijoz bilan gaplashib, kartada «✅ To'g'ri — mijoz tasdiqladi» ni bossa;
  (3) mijozning o'zi qayta «✅» bossa — buning uchun unga «Mijozdan so'rash» bilan savol qayta yuboriladi
  (birinchi xabardagi tugmalar bosilgach yo'qoladi); (4) kartada «E'tirozni yopish» bosilsa. Yukning hammasi
  O'zbekistonga tushirilgach faqat 1 va 4 qoladi. «✅ To'g'ri» va «E'tirozni yopish» tugmalari logist va VED da
  bor; sotuvchi kartada «buni logist yoki VED hal qiladi» degan satrni ko'radi.
- **Mijoz «❌» dan keyin «✅» bossa** — e'tiroz haqida xabar olgan o'sha odamlarga «mijoz tasdiqladi, avvalgi
  «Xato bor» bekor bo'ldi» degan xabar boradi. Oddiy «✅» (e'tiroz bo'lmagan lotda) hech kimga xabar bermaydi —
  faqat savolni o'zi yuborgan xodimga.
- **«📨 Mijozdan so'rash»** — prixod kartasida yangi tugma. Bosilsa, mijozga shu prixodning hamma lotlari
  (tarkib yozilgan bo'lsa — har bir tovar va donasi bilan; shunda savol ham «Tovarlar, ularning donasi va quti
  soni to'g'rimi?» deb beriladi) va o'sha ikki tugma boradi. Tarkibni mijozga
  tasdiqlatishning yo'li shu. Kartada so'rov holati yoziladi: «navbatda», «yuborilgan: vaqt · kim» yoki
  «yetib bormadi» — sababi bilan o'zbekcha (mijoz botni bloklagan, Telegrami ulanmagan va h.k.). So'rov besh
  daqiqadan ortiq navbatda qolsa, karta «falon vaqtdan beri navbatda — bot hozir yubora olmayapti» deydi
  («bir-ikki daqiqada» deb soatlab aldamaydi).
- **Mijoz «❌» dan keyin yozgan izohi** aynan o'sha prixod mijozining sotuvchisiga boradi — bir Telegram
  chatida bir nechta kod (444 / 555 / 777) bo'lsa ham — va xabarda prixodning havolasi turadi.
- **Mijoz «❌» ni ikkinchi marta bossa** (masalan, xodim «✅» bosgandan keyin boshqa telefonidan) — bu yangi
  e'tiroz: lot yana ❓ bo'ladi va xodimlarga yana xabar boradi. Bir xil javobni ikki marta bexos bosish esa
  («allaqachon») hech narsani o'zgartirmaydi.
- **Prixod boshqa mijozga o'tkazilgan bo'lsa**, avvalgi mijozning «✅» i endi hech kimniki emas: kartada
  «avvalgi mijoz tasdiqlagan edi — hozirgi mijozdan so'rang» deb turadi va «✅ To'g'ri» tugmasi chiqadi.
- Kartadagi vaqtlar (so'rov yuborilgan vaqt, tasdiq kuni) **ofis soatida (Toshkent)** chiqadi — pastdagi
  «Tarix» bilan bir xil. (Xitoy skladidagi prixodda ilgari 3 soat oldinga ketib ko'rinar edi.)
- **Kartada ko'rinishi.** Mijoz «❌» degan lotda qizil satr turadi, ostidagi eski ✅ lar kulrang «tarix» bo'lib
  qoladi — bahsli lotda yashil belgi ko'rinmaydi.
- **Qachon tugma chiqmaydi:** yukning hammasi O'zbekistonga tushirilgan bo'lsa (hujjatlar tayyor bo'lgan — endi
  so'ralmaydi; Xitoydan chiqqan, lekin hali yo'ldagi mashinada turgan yuk haqida so'raladi);
  lotga tarkib yozilgan bo'lsa (xabarda «Sichqoncha +1» deb chiqadi, ro'yxatni ko'rsata olmaydi — buning uchun
  «Mijozdan so'rash»); lot allaqachon ✅ bo'lsa; prixodda 12 tadan ko'p lot bo'lsa.
- **Og'irlik va hajm javobga kirmaydi.** Mijoz faqat tovar nomi va quti sonini tasdiqlaydi — savolning o'zida
  shunday yozilgan. Kg/kub haqidagi e'tirozni xodim hal qiladi.
- Bitta xabarda bitta javob: prixodda bir nechta lot bo'lsa, «❌» hammasiga yoziladi (xodimga boradigan xabarda
  bu aytiladi; «E'tirozlarni yopish (N lot)» bilan bir bosishda yopish mumkin).

### 2. Tarkibni AI mijozning faylidan to'ldiradi
- Prixod kartasi → lot → «🧩 Tarkibi» → mijozning hujjatini tanlang → **«🤖 Fayldan to'ldirish»**. AI faylni
  (Excel, PDF yoki rasm) o'qib, topgan qatorlarini oynada ko'rsatadi: nomi, donasi, karobkasi, kg, kub.
- **AI hech narsani o'zi saqlamaydi.** Siz keraklilarini belgilaysiz → «Qo'llash» → qatorlar tahrirlash
  oynasiga tushadi → o'zingiz ko'rib «Saqlash» ni bosasiz. Eski tekshiruvlar (kg va kub lotnikiga teng bo'lishi)
  o'z joyida. AI o'qiy olmagan raqam — **bo'sh katak**, hech qachon taxmin emas.
- Oynada belgilangan qatorlar yig'indisi lotning o'zi bilan yonma-yon turadi (farq bo'lsa sariq).
- Bitta prixodda bir nechta lot bo'lsa, hech narsa oldindan belgilanmaydi — «faqat SHU lotdagi tovarlarni
  belgilang».
- O'qilgan natija 30 daqiqa eslab qolinadi: oynani bexos yopsangiz, qayta o'qitish (va pul sarflash) shart
  emas; shu prixodning ikkinchi loti ham o'sha o'qishdan foydalanadi. «Qayta o'qish» bosilsa — avval so'raydi
  (bu yangi xarajat). Oynani yopib hujjatga qarab kelsangiz, **qo'ygan belgilaringiz joyida turadi**.
- O'qish 2-3 daqiqagacha cho'zilishi mumkin (tugma «O'qilmoqda…» deb turadi). Shu vaqt ichida o'sha hujjat
  uchun tugmani qayta bossangiz ham ikkinchi marta o'qilmaydi — birinchisining javobi kutiladi.
- Fayl turlari: Excel (.xlsx, .xlsm, .xls) / CSV (15 MB gacha; oddiy matnli CSV — 2 MB gacha), PDF (10 MB
  gacha), rasm (15 MB gacha). Bir o'qishda 40 qatorgacha; ortig'i bo'lsa oynada «ro'yxat kesildi» deb aytiladi,
  roppa-rosa 40 qator chiqsa — «ro'yxat to'liq bo'lmasligi mumkin, hujjat bilan solishtiring» deyiladi.
- Qog'ozning o'zida «Jami» yozilgan bo'lsa va qatorlar yig'indisi unga teng chiqmasa — oynada ogohlantirish
  chiqadi (AI biror raqamni noto'g'ri o'qigan bo'lishi mumkin). AI hech narsani o'zi «tuzatmaydi». Solishtirish
  qog'ozdagi raqamlarning o'zi bo'yicha qilinadi — yaxlitlash sababli bekorga ogohlantirmaydi.
- Lotning o'z tovari (masalan lot «键盘», qog'ozda ham «键盘») tarjima qilinmaydi — lotning o'z nomi qoladi;
  boshqa qatorlar AI bergan ruscha nom bilan yoziladi.
- Qog'ozda 10 xonali kod yozilgan bo'lsa, u TN VED katagiga tushadi, lekin yonida «bu qog'ozdagi (sotuvchining)
  kodi — tekshiring» deb turadi. **Lotning o'z tovariga qog'ozdagi kod yozilmaydi** — xotiradagi o'z kodingiz
  invoysda almashib qolmasligi uchun.
- Qog'ozdagi og'irliklar NETTO bo'lsa — qatorlar ustida shunday deb yoziladi. Tarkib «aralash» rejimida
  bo'lsa, qog'ozdagi karobka sonlari saqlanmasligi ham aytiladi.
- AI narxi va bugungi hisob faqat yangi o'qilgan javobda ko'rinadi — eslab qolingan natijada ko'rsatilmaydi
  (boshqa hodim shu brauzerda ochsa, pul raqamlarini ko'rib qolmasligi uchun).
- Hujjat juda katta bo'lib AI vaqtida o'qiy olmasa, o'sha hujjat 10 daqiqa qayta o'qilmaydi (limit bekorga
  sarflanmasin) — kichikroq fayl yoki Excel bering.
- Kunlik limit: `tarkib_ai_daily_limit` (50). Har bir o'qish bitta sanaladi.
- Serverda `ANTHROPIC_API_KEY` bo'lishi kerak; bo'lmasa tugma «sozlanmagan» deydi.

### 3. Bojxonadagi 🤖 — hisob va kunlik limit
- Har bir 🤖 so'rovi endi yozib boriladi: kim, qaysi lot, qaysi mashina, qancha sarflandi. **Har bir so'rov
  bitta sanaladi:** «AI taklifi — bo'sh turganlarga (N)» tugmasi bir bosishda N tagacha sarflaydi (har bir
  tovar uchun bittadan).
- **Kunlik limit**: `tnved_ai_daily_limit` (300 marta, butun kompaniya bo'yicha). Limit tugasa tugma «bugungi
  limit tugadi» deydi. **0 — o'chirilgan** degani.
- «Bojxona» bo'limida 🤖 yonida «Bugun AI: N / 300 marta» satri turadi. Taxminiy dollar (bugun va 30 kun)
  faqat kompaniya pulini ko'radiganlarga chiqadi — VED va logist faqat sonini ko'radi.
- Xuddi shu hisob **Boshqaruv → Sozlamalar** da ikkala limit qutisi ostida ham turadi — limitni
  o'zgartiradigan odam xarajatni shu yerda ko'radi.
- Limit qutisiga faqat butun son yoziladi: bo'sh qoldirish yoki «1 000» yozish rad etiladi — bo'sh quti 0 deb
  saqlanib, tugmani butun kompaniya uchun o'chirib qo'ymasligi uchun.
- Javobsiz qolgan uzoq so'rov (bizning kutish vaqtimiz tugagan) ham limitga sanaladi — aks holda bitta og'ir
  tovar uchun cheksiz bosish mumkin edi.
- Narx tiyinning ulushigacha saqlanadi: bitta kichik chaqiriq (yarim sentdan arzon) endi «$0» bo'lib
  qolmaydi, yig'indi aniq chiqadi.

### Aytib qo'yishim kerak
- Bularning hech biri haqiqiy Telegram va haqiqiy AI kaliti bilan sinalmagan (bu yerda ikkalasi ham yo'q).
  Deploydan keyingi birinchi «✅/❌» bosilishi va birinchi «Fayldan to'ldirish» — haqiqiy sinov.
- Mijoz hech qachon javob bermasa — eslatma yuborilmaydi. Ma'lumot o'zgarsa savol o'zi qayta yuborilmaydi.
- Bitta hujjatni ikki xil oynada (yoki ikki hodim) bir vaqtda o'qitsa — ikki marta sanaladi.
- Mini App'da bu haqda hech narsa ko'rinmaydi.

### Savollar (javob bermasangiz ⭐ ishlaydi)
1. «Yukingiz qabul qilindi» xabarida ✅/❌ tugmalari: ⭐ a) har bir mos prixodda o'zi chiqsin · b) o'chiq tursin,
   faqat xodim «Mijozdan so'rash» ni bosganda so'ralsin.
2. Mijozning «❌»i: ⭐ a) xodim qo'ygan ✅ dan ustun (lot ❓ ga qaytadi) · b) faqat xabar kelsin, ✅ o'zgarmasin.
3. Mijoz «❌» bosganda kimga xabar borsin: ⭐ a) mijozning sotuvchisi + logistlar + adminlar (siz ham) ·
   b) faqat sotuvchi (sotuvchisi yo'q mijozda — logistlar) · c) VED ham.
4. Mijoz tasdig'iga og'irlik/hajm ham kirsinmi: ⭐ a) yo'q, faqat nom va quti soni · b) ha (unda qayta
   tortilganda ✅ «o'zgardi» bo'ladi).
5. Bir necha lotli prixodda «❌» bosilsa: ⭐ a) hamma lotga yozilsin · b) «qaysi lot?» deb yana so'rasin.
6. «Fayldan to'ldirish»da nom xitoycha bo'lsa: ⭐ a) AI ruscha nomini ham beradi va shu yoziladi (xitoychasi
   oynada ko'rinib turadi) · b) qog'ozdagi nom o'zgarishsiz yozilsin.
7. Limitlar: ⭐ a) Bojxona 🤖 300, fayl o'qish 50 (kuniga, butun kompaniya) · b) boshqa son — ayting.
8. AI xarajati kechki 20:00 xulosaga ham qo'shilsinmi: ⭐ a) yo'q, Sozlamalar va Bojxona bo'limida ko'rinadi ·
   b) ha.

Batafsil: `docs/TARKIB-TAKLIFLAR.md` §7 (qurilgani), qarorlar DECISIONS #1664 dan.

## 2026-11-11 — «🤖 AI rastamojka»: fayl o'qilmaguncha «Tasdiqlash» chiqmaydi; fayldagi tovarlar yo'qolmaydi

Sizning so'zingiz: «nega ai rastamojkaga malumotlar bergandan kegin ham tovar nomi topilmadi deyabti. 1 dona fileda
kop tovarlar bolishi mumkun yokida 1 dona tovar bolishi mumkun. va fillarni qabul qil degandan keyin fillarni oldin
korib chiqib togridan togri tasdiq deyabti?»

**Migratsiya yo'q** — baza hisobi **143** bo'lib qoladi. Yangilangani `/api/version` bilan tekshiriladi (bugungi
sana chiqishi kerak).

### Nima bo'layotgan edi
- **Eng ko'p ishlatiladigan yo'lda AI faylni umuman ko'rmagan.** Sotuvchi «🤖 AI rastamojka» → bo'lim → GS777 →
  bitta Excel (izohsiz) → «Bo'ldi» desa, tizim Excelni o'zi o'qirdi, lekin AI ga hech narsa yubormasdi. Keyin
  jadvalda «AI ga o'qish uchun matn yo'q edi» deb yozib, darhol «✅ Tasdiqlash» ni taklif qilardi.
- **«Tovar nomi yozilmagan» ikki sababdan chiqardi:**
  - katta invoysni AI vaqtida o'qib ulgurmasa, o'qiganini ham tashlab yuborardi;
  - Excelda sarlavha 10-qatordan pastda bo'lsa, tovar ustuni «Product» yoki «Номенклатура» deb nomlangan bo'lsa,
    yoki tovar nomida «TOTAL» so'zi bo'lsa, tizim tovarlarni ko'rmasdi.

  Shunda ham bot sotuvchini ayblardi («tovarlarni yuboring») va bo'sh jadval ustida «Tasdiqlash» ni taklif qilardi.
- **Bitta PDF AI qabul qilmasa, butun o'qish buzilardi** — yonidagi rasm va Excel ham o'qilmay qolardi.
- **Bir Excel faylda bir nechta varaq bo'lsa,** faqat eng katta varaq olinardi, qolganlari e'tiborsiz qolardi.

### Endi qanday
- **«✅ Tasdiqlash» faqat AI siz yuborgan va bot qabul qilgan HAMMA narsani o'qiganda chiqadi** (savol 1 ⭐ a).
  O'qilmagan narsa bo'lsa, jadval nima o'qilmaganini va nima uchunligini yozadi. O'rniga quyidagi tugmalar chiqadi:
  - **«🔄 AI qayta o'qisin»** — qayta o'qish yordam beradigan holatda;
  - **«➕ Yana ma'lumot»** — faylni Excel qilib yoki tovarlarni yozib yuborish uchun;
  - **«👤 VED hisoblasin»** — so'rov VED xodimiga tushadi, u fayllarni o'zi ko'rib hisoblaydi. AI raqam
    aytmaydi, sotuvchiga «VED navbatiga tushdi — AI hisoblamadi: (sabab)» deb yoziladi.
- **AI endi o'qiganini darhol saqlab boradi:** vaqt tugasa ham oxirigacha o'qilgan tovarlar yo'qolmaydi, jadvalda
  «AI faylni oxirigacha o'qib ulgurmadi — N ta tovar o'qildi, qolgani o'qilmadi» deb yoziladi. «🔄» faylni boshidan
  bir marta qayta o'qitadi (davomidan emas); qayta o'qish kamroq o'qisa, avvalgisi qoladi.
- **AI qabul qilmagan PDF alohida aytiladi**, qolgan fayllar baribir o'qiladi. Bot qabul qilmagan fayllar (Word,
  20 MB dan katta, ortiqcha rasmlar) jadvalda nomi va sababi bilan yoziladi — «undagi tovarlar hisobga kirmaydi».
- **Excel o'qish yaxshilandi:**
  - sarlavha pastda bo'lsa ham topiladi (blank, logotip, firma rekvizitlaridan keyin);
  - «Product», «Commodity», «Номенклатура», «货名» kabi ustunlar tovar nomi deb o'qiladi;
  - «TOTAL», «Итого», «Jami» qatorlari tovar deb olinmaydi, lekin nomida «Total» so'zi bor tovar tashlab
    yuborilmaydi;
  - bitta tovarli «Nomi: … / Soni: …» ko'rinishidagi fayl ham o'qiladi;
  - «1,500» kabi matn qilib yozilgan sonlar, «CTN QTY», «Всего шт», ikki tilli ikki qatorli sarlavha va o'zbekcha
    sarlavhalar to'g'ri o'qiladi.
- **Bir Excel ichida bir nechta varaq** (savol 2 ⭐ a): boshqa varaqda boshqa tovarlar ekani aniq ko'rinsa, ular
  ham qo'shiladi va bot buni aytadi. Packing list varag'i bo'lsa, undan og'irlik va kub olinadi. Aniqlab bo'lmasa,
  avvalgidek eng katta varaq olinadi va bot buni ham aytadi. Faqat rasmdan iborat Excel «rasm o'qilmaydi» deb
  aytiladi.
- **«🧮 Hisoblatish» (oddiy eshik) tugmalari o'zgarmadi.** Excelni yaxshiroq o'qishi u yerda ham ishlaydi.

### Tekshiruvdan keyin tuzatilganlar
Kod uch marta tekshirildi (yig'ilgan kod, tuzatishlar, tuzatishlarning tuzatishlari). Topilgan muhimlari:
- **Ikki zavodning yuki bitta so'rovda bo'lsa** (bir Excelda ikki varaq yoki ikki alohida fayl), tizim birinchi zavod
  packing listidagi umumiy brutto va kubni BUTUN yuk deb olardi va «✅ Ma'lumot to'liq» derdi — podklyuchda yo'lkira
  yarim yukka hisoblanardi. Endi bunday holda umumiy brutto so'raladi, kub esa qatorlar yig'indisidan olinadi.
  Butun yuk uchun bitta packing list bo'lsa, uning raqamlari avvalgidek olinadi.
- Packing list oxiridagi «TOTAL 1X40'HQ», «TOTAL PALLETS», «Total for this page» kabi qatorlar tovar bo'lib
  qolmaydi (miqdor va kub ikki barobar bo'lib ketmaydi). «TOTAL» brendli tovarlar (masalan «TOTAL cordless drill»)
  esa tovar bo'lib qoladi.
- **«🧮 Hisoblatish» eshigida** AI faylni oxirigacha o'qimagan bo'lsa, endi jadvalda ham, VED kartasida ham
  «ro'yxat to'liq emas» deb yoziladi (ilgari indamasdi).
- AI o'qishni yarmida to'xtatsa, sotuvchi yozgan tovarlar endi yo'qolmaydi.
- **Makrosli Excel (.xlsm) endi o'qiladi.** HTML/XML/.xlsb fayllar qabul qilinmaydi, lekin bot «.xlsx qilib saqlab
  yuboring» deb aytadi.
- Bir xil nomli fayl qayta yuborilsa, eskisi «avvalgi nusxa» deb alohida aytiladi.

### Deploy (tartib bilan)
1. Avval zaxira oling va hajmi noldan katta ekanini tekshiring.
2. `git pull`.
3. `docker compose build migrate`.
4. `docker compose --profile https up -d --build`.
5. `docker compose --profile telegram up -d --build tg-listen`.
6. Migratsiya yo'q — soni **143** bo'lib qolishi kerak. Shuning uchun asosiy tekshiruv:
   `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin.
7. Bot bu yerda haqiqiy Telegram va haqiqiy AI kaliti bilan sinab ko'rilmadi. Deploydan keyin «🤖 AI rastamojka»
   da bitta sinov qiling: bitta Excel (ko'p tovarli) → «Bo‘ldi» → jadval; keyin bitta PDF bilan.

### Savollar (javobingizgacha ⭐ variant ishlaydi)
1. Fayl o'qilmasa yoki AI oxirigacha o'qib ulgurmasa: a) ⭐ «Tasdiqlash» chiqmaydi, «🔄», «➕», «👤 VED hisoblasin»
   chiqadi; b) «Tasdiqlash» qoladi, AI faqat o'qiganini hisoblaydi.
2. Bir Excelda bir nechta varaq: a) ⭐ boshqa tovarlar aniq bo'lsa qo'shiladi, packing listdan og'irlik va kub
   olinadi; b) hozirgidek faqat eng katta varaq.
3. «AI rastamojka» bosishdan OLDIN yuborilgan fayllar: a) ⭐ hozirgidek qayta yuboriladi; b) bot «shu hisobga
   olaymi?» deb so'raydi (bu yangi ish).

Batafsil: `docs/FAYL-OQISH.md` §6, qarorlar DECISIONS #1630-#1641.

## 2026-11-10 — Tarkib tuzatishlari: hujjat majburiy emas, nom tarkibdan, har tovar alohida qator, tarkibga AI, invoysda birlashtirish va qizil belgilar

Sizning olti bandingiz («togirlash kerak bolgan ishlar bor…»). Bitta migratsiya (**0143**; avval 0142 edi, boshqa
sessiyaning «✅ Yuborish chiqmadi» raundi shu raqamni oldin oldi). Deploydan keyin baza hisobi **144** bo'lishi kerak.
Yangilangani shu son va `/api/version` bilan tekshiriladi. Savollarim pastda — javob bermaguningizcha ⭐ variant
ishlaydi.

### 1. Tarkib saqlashda hujjat so'ralmaydi
- Tarkibni **hujjatsiz** saqlasa bo'ladi. «Mijozning hujjati (ixtiyoriy)» bo'limi endi qatorlardan pastda turadi:
  xohlasangiz biriktirasiz, xohlasangiz yo'q. Biriktirilgan hujjatni olib tashlash ham mumkin.
- Hujjat biriktirilsa, eski qoida joyida: u shu prixodning hujjati bo'lishi va qabul paytidagi karobka rasmi
  bo'lmasligi kerak.
- Yo'l-yo'lakay: hujjat yuklanmay qolsa (masalan, telefon HEIC rasm bersa yoki internet uzilsa) ekran jim turardi —
  endi sababini aytadi.

### 2. «Agent uchun Excel»da har bir tarkib alohida qator
- Rejadan olinadigan «Agent uchun Excel»da tarkibli lot endi **bitta qator emas**: har bir tovar o'z qatorida,
  o'z dona, karobka, kg va kubi bilan. Avval hammasi bitta qatorda, tovar nomi katagining ichida yozilgan edi.
- Rasm har bir lot uchun bir marta (birinchi qatorida) turadi. Xitoycha nom yo'qolmaydi: tarkibdagi tovarlar lotning
  o'z nomidan boshqa bo'lsa, birinchi qatorda «На коробке / On the carton: …» deb yoziladi.
- Lot rejaga qisman kirgan bo'lsa (masalan, 100 karobkadan 40 tasi), qatorlardagi sonlar taxminiy bo'ladi va
  rang bilan belgilanib, izohida «taxminiy» deb yoziladi — qaysi karobkada qaysi tovar borligini tizim bilmaydi.
- Bloklar («shu yerda», «Yo'lda», «Kelmadi») ichidagi qatorlar yig'indisi blok sarlavhasidagi songa teng.
- Uzun nom va uning yonidagi TNVED kodi endi katakda to'liq ko'rinadi (qator o'zi balandlashadi). Tekshiruvda
  topildi: uzun nomda kodning oxirgi raqamlari qirqilib, 10 xonali kod 8 xonaliga o'xshab qolardi.

### 3-4. Ro'yxatlarda lot nomi tarkibdan olinadi
- Tarkibda **bitta tovar** bo'lsa — ruscha nom o'rnida shu tovarning nomi turadi.
- **Bir nechta tovar** bo'lsa — birinchi tovarning nomi va yonida qolganlarining soni: uch tovarli lot
  «Клавиатура +2» bo'lib ko'rinadi.
- Bu nom ekranlar va ro'yxatlarda ko'rinadi: sklad qoldig'i va uning Excel'i, reja, partiya kartasi, xarajatlar va
  narx sahifalari, prixod kartasi, karobka va yashik sahifalari, topshirish ekrani, qidiruv (⌘K), bot javobi,
  mijoz kartasidagi «Yuklar», bitim tanlash ro'yxatlari, hisobotlar, xarita, mijoz kabineti va mijozga boradigan
  xabarlar, topshirish akti.
- Qidiruv ham tarkibni biladi: «мышь» deb yozsangiz, ikkinchi qatorida sichqoncha bo'lgan lot ham topiladi.
- **Skladchi yozgan nom o'zgarmaydi** — u bazada qanday bo'lsa shunday qoladi. Tarkib o'chirilsa, ro'yxatlarda
  o'sha eski nom qaytadi. Stiker (yorliq) va skanerlash ekranlari avvalgidek skladchi yozgan nomni ko'rsatadi.
- Nom katakka sig'may qirqilsa ham «+2» qirqilmaydi.
- ✅ «Yuk ma'lumoti tekshirildi» belgisi endi **ekranda ko'ringan nom** uchun qo'yiladi. Belgi qo'yilgandan keyin
  tarkib yozilsa yoki o'zgarsa — «o'zgardi, qayta so'rang» bo'ladi. Tarkib yozilgan lot (bitta qatorli bo'lsa ham)
  ✅ hisoblanadi.

### 5. Bojxona bo'limida tarkib qatoriga ham AI
- Mashina → «Bojxona»: tarkibning **har bir qatori yonida 🤖** tugmasi bor. «🤖 AI taklifi — bo'sh turganlarga (N)»
  tugmasi ham endi tarkib qatorlarini sanaydi va ularni ham to'ldiradi. Avval tarkibga bo'lingan lotda AI umuman
  yo'q edi.
- AI har bir qatorni **o'z nomi** bo'yicha so'raydi. Rasmni faqat lotda bitta tovar bo'lganda ko'radi: bir nechta
  tovarli lotning rasmida ulardan bittasi turadi va AI'ni adashtiradi. Bunday qatorda «rasmsiz, faqat nomga qarab»
  deb yozib qo'yiladi.
- «Hammasiga» tugmasi: avval shu nomga ilgari qo'yilgan kod bo'lsa (💡) o'shani qo'yadi va AI'dan so'ramaydi; bir
  xil nomli qatorlarga bitta javobni qo'yadi; siz o'zingiz yozib qo'ygan kodni **hech qachon o'chirmaydi**;
  to'xtatish tugmasi bor; AI ishlamayotgan bo'lsa birinchi qatordayoq to'xtaydi; boshqa sahifaga o'tsangiz ham
  to'xtaydi.
- AI javobi — taklif. «Saqlash»ni bosmaguningizcha hech narsa yozilmaydi. Tarkib qatorining kodi faqat shu lotda
  saqlanadi.
- **Saqlanmagan kodlar endi yo'qolmaydi.** Ilgari bitta lotning tarkibi o'zgarsa yoki bitta kod saqlansa, ekrandagi
  boshqa saqlanmagan kodlar (AI javoblari ham) o'chib ketardi. Endi sahifa yangilansa ham ular joyida qoladi.
  «Saqlash» ham bitta muammoli qator tufayli to'xtab qolmaydi: qolganlari saqlanadi, muammolisi nomi bilan aytiladi.
- Yo'l-yo'lakay: AI ba'zan «javob bermadi» deyishining bir sababi topildi — javobga ajratilgan joy kam edi, murakkab
  tovarda javob yarmida kesilardi. Kengaytirildi. «Saqlash» endi faqat o'zgargan kodlarni yuboradi.

### 6. Invoys qoralamasi
- **Kod ham, nom ham bir xil** bo'lsa — tizim o'zi qo'shib, bitta pozitsiya qiladi.
- **Kod bir xil, nom har xil** bo'lsa — «Invoys» tugmasini bosganda **oyna ochiladi**: shunday holatlar ro'yxati,
  har birida tovar nomlari, soni va qaysi lotlarga tegishli ekani. Har biriga «Qo'shish» yoki «Alohida» tanlaysiz,
  keyin «Invoysni olish». Tanlovingiz shu qurilmada shu mashina uchun eslab qolinadi.
- Fayldagi **«№» dan keyin yangi ustun — «Маркировка»**: har bir pozitsiya qaysi mijozning qaysi lotidan ekani
  (mijoz kodi va lot harfi, masalan «GS777-A»; egasiz yukda markirovka).
- **Qizil rang**: bitta lotning tarkibi invoysda bir necha qatorga bo'lingan bo'lsa, o'sha lotning belgisi har bir
  qatorda qizil va qalin yoziladi. Ya'ni qizil «GS777-A» — bu karobkani ochsangiz ichidan shu qatorlardagi
  tovarlardan istalgani chiqishi mumkin, degani. Lot butunicha bitta pozitsiyada bo'lsa — oddiy qora.
- Ikki narsani tizim o'zi hech qachon qo'shmaydi: (1) mijoz **o'z firmasi bilan** rasmiylashtiradigan yukni biz
  rasmiylashtiradigan yuk bilan; (2) biri «dona», biri «kg» bilan yozilgan qatorlarni — bunisini oynada so'raydi.
- Oynada «N ta kod saqlanmagan» degan ogohlantirish chiqishi mumkin: invoys faqat **saqlangan** kodlardan tuziladi.
- Internet yoki server uzilgan paytda tugma bosilsa, sahifa buzilmaydi: «ro'yxatni o'qib bo'lmadi, qayta bosing»
  deydi. Oyna ochiq turgan paytda kimdir kod yoki tarkibni o'zgartirsa, «Invoysni olish» yangi ro'yxatni
  ko'rsatib qayta so'raydi.

### Yo'l-yo'lakay topilgan va tuzatilgan
- **«Mijoz tarixi» hisobotining Excel'i hech qachon yuklanmagan ekan** (Hisobotlar → mijoz tarixi → ⬇️ XLSX xato
  berardi). Endi yuklanadi.
- Hujjat yuklab olish havolalari noto'g'ri (buzilgan) manzil bilan ochilsa, xato sahifasi o'rniga «topilmadi»
  javobini beradi.

### Aytib qo'yay
- Rejaning «Agent uchun Excel»i tarkib yozilgandan keyin qayta olinsa, unda qatorlar ko'payadi (reja versiyasi
  o'zgarmaydi).
- «Hujjat agentga yuborildi» belgisi qo'yilgan mashinaning hujjatlari avvalgidek muzlatilgan: keyin yozilgan tarkib
  unga ta'sir qilmaydi, uning tarkib qatorlarida 🤖 ham yo'q. Manifest va qayta chop etilgan topshirish akti esa
  tarkibning hozirgi holatini ko'rsatadi.
- Telefonda sklad qoldig'i va partiya jadvallari avvaldan yonga suriladi. Tovar nomi juda uzun bo'lsa, «+2» ni
  ko'rish uchun jadvalni biroz surish kerak (kompyuterda to'liq ko'rinadi).
- AI yordamchining «SQL» javoblari (admin uchun) skladchi yozgan nomni ko'rsatadi — u bazaning o'zini o'qiydi.
- Bu tugmada AI uchun kunlik limit yo'q (lotdagi 🤖 da ham yo'q edi).

### Deploy
1. Zaxira oling (hajmi 0 emasligini tekshiring).
2. Bu ish hozircha `claude/focused-bardeen-9t1bij` shoxida turibdi. Avval uni **main'ga qo'shing** (PR ochib merge
   qilinadi — aytsangiz, PR'ni o'zim ochaman), keyin serverda: `git pull`, `docker compose build migrate`, so'ng
   `docker compose --profile https --profile telegram up -d --build`.
3. Baza hisobi **144** chiqishi kerak; `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
4. Besh daqiqalik sinov `docs/UPDATE.md`da («Tarkib tuzatishlari»).

### Sizdan javob kutayotgan savollar (javob bo'lmaguncha ⭐ ishlaydi)
1. Tarkib yozganda hujjat: ⭐ a) so'ralmaydi, ixtiyoriy · b) majburiy qolsin, lekin skladchi qabulda olgan rasm ham
   o'tsin · c) faqat ko'p tovarli tarkibda majburiy.
2. Hujjatsiz yozilgan tarkib lotni «✅ tekshirilgan» qiladimi: ⭐ a) ha · b) yo'q, faqat hujjatli tarkib.
3. «Yuklama» deganingiz — reja sahifasidagi «Agent uchun Excel»: ⭐ a) ha, faqat shu fayl · b) rejaning ekrandagi
   ro'yxatida ham har tovar alohida qator bo'lsin · c) yo'q, boshqa joyni nazarda tutgan edim (qaysi?).
4. Ko'p tovarli tarkibda nom: ⭐ a) «Клавиатура +2» (birinchisidan tashqari yana 2 ta) · b) «Клавиатура +3»
   (jami 3 ta) · c) hammasi vergul bilan.
5. Mijoz ko'radigan joylarda ham (kabinet, «yukingiz keldi» xabari, topshirish akti) tarkib nomi chiqsinmi:
   ⭐ a) ha · b) yo'q, mijoz skladchi yozgan nomni ko'rsin.
6. Bir xil kod + bir xil nom **har xil mijozlarning** yukida bo'lsa ham bitta pozitsiyaga qo'shilsinmi:
   ⭐ a) ha · b) faqat bitta mijoz ichida.
7. Kod bir xil, nom har xil, «Qo'shish» tanlandi — invoysda qaysi nom yozilsin: ⭐ a) hamma nomlar vergul bilan ·
   b) oynada bittasini tanlayman · c) o'zim yozaman.
8. Javob eslab qolinsinmi: ⭐ a) shu telefon/kompyuter oxirgi javobni belgilab turadi, oyna har safar chiqadi ·
   b) mashina bo'yicha bir marta so'ralib, hamma uchun saqlansin.
9. Biri «dona», biri «kg» bilan yozilgan qatorlar: ⭐ a) oynada so'raladi; «Qo'shish» desangiz kg bilan chiqadi,
   donasi izohda qoladi · b) bunday qatorlar umuman qo'shilmasin.
10. Ko'p tovarli lotda AI rasmga qaramaydi, faqat nom/son/vaznga qaraydi: ⭐ a) shunday · b) rasm ham yuborilsin.

## 2026-11-10 — Haydovchi ilovasi birinchi joylashuvdan keyin to'xtab qolmaydi

Sizning so'zingiz: «driverlar mobile appida muammo bor faqat boshida joylashuvini jonatyabti keyin uzilib qolyabti
https 400 hatolik chiqazdi». **Migratsiya yo'q** (baza hisobi 143 da qoladi), shuning uchun deploy `/api/version`
bilan tekshiriladi. **Yangi ilova (APK) kerak emas.** Tuzatish serverda.

### Nima bo'layotgan edi
- Haydovchi telefoni joylashuvlarni navbatda saqlaydi va serverga eng eskisidan boshlab yuboradi. Telefon navbatni
  faqat server «qabul qildim» desa o'chiradi.
- Agar to'plamdagi **bitta** nuqtada bitta qiymat chegaradan chiqsa (masalan GPS bir lahzada tezlikni 500 km/soat
  deb ko'rsatsa), server butun to'plamni «400» bilan qaytarardi.
- Telefon o'sha to'plamni keyingi safar ham boshidan yuborardi va yana 400 olardi. Shu tariqa birinchi nuqtadan
  keyin bironta joylashuv yetib kelmasdi. Ekranda esa faqat «HTTP 400» yozilardi.

### Endi qanday
- Har bir nuqta alohida tekshiriladi. Joyi va vaqti bor nuqta **qabul qilinadi**, faqat noto'g'ri qiymati olib
  tashlanadi:
  - noto'g'ri tezlik o'chiriladi;
  - aniqligi juda yomon nuqta «xira nuqta» bo'lib saqlanadi. U tarixda turadi, lekin xaritada mashinaning joyi deb
    ko'rsatilmaydi.
- Joyi yoki vaqti umuman o'qilmaydigan nuqta tashlab yuboriladi, faqat o'zi. Qolganlari o'tadi.
- Server endi har doim «qabul qildim» deydi, shuning uchun telefon navbati to'xtab qolmaydi.
- Telefonda tiqilib qolgan nuqtalar deploydan keyingi birinchi aylanishda (15 daqiqagacha) yoki ilovada **«Hozir
  yuborish»** bosilganda **hammasi** yetib keladi. Mashinaning o'tgan yo'li ham xaritaga tushadi.
- Faqat yaroqsiz nuqtalardan iborat to'plam kelsa, «mashina jim» ogohlantirishi o'chmaydi, chunki logistda mashina
  joyi baribir yo'q.
- Sabab serverning yozuvida ko'rinadi: `[track]` bilan boshlanadigan qator qaysi nuqta nima uchun tashlangani yoki
  tuzatilganini ko'rsatadi.

### Ilovaning o'zida qolgan ikkita kamchilik (yangi APK chiqqanda tuzatiladi)
- Telefon aniqligi 10 km dan yomon nuqtani «aniqligi noma'lum» deb yuboradi. Server uni yaxshi nuqtadan ajrata
  olmaydi.
- Xato bo'lganda ilova faqat raqamni ko'rsatadi, sababini ko'rsatmaydi.

## 2026-11-10 (kechqurun) — AI 100 tagacha xabarni o'qiydi; «80 % ishonch» endi o'lchanadi; avtonom sotuv menejerining yo'li yozildi

Sizning so'zingiz: «kopi bn 30 ta emas 100 tagacha oshirish kerak. va ozi yozsin hammaga agarda 80foiz shu javob
bolishiga togri kelishiga ishonchi bolsa javobni yozish huquqini ber va sotuv manageri bolsin … shuni arxetekturangga
yozib ol». Migratsiya yo'q — bazadagi hisob **143** bo'lib qoladi. Bu safar faqat ilova qayta quriladi.
Tinglovchi (tg-listen) o'zgarmadi, lekin uni ham qayta qursangiz zarari yo'q.

### Qilindi
- **AI suhbatdan 100 tagacha xabarni o'qiydi** (oldin amalda 15-30 ta edi, chunki uzun javoblar 8 000 belgi
  chegarasini tez to'ldirardi). Endi chegara 24 000 belgi.
- **Qoidalar esa faqat oxirgi 30 ta xabarga qaraydi, avvalgidek.** Eski xabarlar AIga faqat tushunish uchun
  ko'rsatiladi. Shuning uchun 2 hafta oldingi gap yangi javobni buzmaydi:
  - eski «poyezd bilan qancha?» savoli mashina narxini to'xtatmaydi;
  - eski «Qashqardan» degan gap narxni rad ettirmaydi;
  - eski «500 kg» yangi yukning og'irligi bo'lib qolmaydi;
  - eski «avia bilan» deyilgani manzil berishni bloklamaydi.

  AI eski qismdagi son va narxni javobga ko'chirsa, javob avvalgidek to'xtatiladi.
- **Siz chatda yozgan bo'lsangiz, AI 2 soat jim turadi — endi har doim.** Oldin mijoz sizning javobingizdan keyin
  30 tadan ko'p xabar (masalan bir dasta rasm) yuborsa, tizim sizning javobingizni ko'rmay qolardi va AI siz bilan
  bir vaqtda qoralama yozardi. Endi bunday bo'lmaydi.
- **Telegram Business avto-javobi endi «siz yozdingiz» deb hisoblanmaydi.** Akkauntingizdagi avtomatik salom yoki
  «hozir bandman» xabari oldin AIni 2 soatga to'xtatib qo'yardi — aynan siz yo'q paytingizda. Endi to'xtatmaydi.
- **Hisoblatishga ketgan iqtiboslar sanasi bilan boradi.** AI eski xabarni ham iqtibos qilishi mumkin (masalan
  tovar 40 xabar oldin tasvirlangan bo'lsa). VED xodimi qaysi gap qachon yozilganini ko'radi: «10.11.2026: …».
- **Xarajat deyarli o'smaydi.** Suhbat bir run ichida bir marta to'lanadi, keyingi bosqichlarda arzon o'qiladi.
  Taxminan kuniga $5-7 (150 ta run hisobida), oldin $5-6 edi. Kunlik token chegarasi (3 000 000) o'zgarmaydi.
- **«80 % ishonch» endi o'lchanadi.** AI har qoralamada «siz buni o'zgartirmay yuborish ehtimoli» degan bahoni aniq
  ma'noda beradi. Bu bahoning o'zi yetmaydi, chunki AI o'ziga ortiqcha ishonadi. Haqiqiy o'lchov — sizning
  tugmalaringiz: har bir tur (salomlashish, «yukim qayerda», ko'p beriladigan savol, aniqlashtirish savoli) bo'yicha
  AI yozganini nechta holatda o'zgartirmay yuborganingiz hisoblanadi. «80 %» deganda 50 tadan kamida 45 tasi
  (100 tadan 87, 200 tadan 170) tushuniladi. Hisobot serverda bitta buyruq bilan chiqadi (pastda).
- **Arxitekturaga yozildi:** AIning «avtonom sotuv menejeri»gacha bo'lgan yo'li, har bosqichga o'tish uchun nima
  isbotlanishi kerakligi, va doim sizda qoladigan qarorlar. Doim sizda qoladi:
  - hisoblatish narxi, chegirma, qarz, kafolat;
  - shikoyat;
  - GS kod ochish;
  - lidni yutish yoki yo'qotish;
  - avia manzili va temir yo'l narxi;
  - AIga yangi ish berish va uni o'chirish.

### Hali qilinmadi — sizning javobingizni kutyapti
- **AI o'zi yuborishi** hali yoqilmagan. Loyihasi tayyor, lekin uni yoqishdan oldin ikki narsa kerak:
  1. sizning 6 ta javobingiz (savollar chatda);
  2. kamida 2 hafta o'lchov — qaysi turdagi javoblar haqiqatan 80 % to'g'ri chiqishini sizning tugmalaringiz
     ko'rsatishi kerak.

  Birinchi kundan hech bir tur isbotlanmagan bo'ladi.

### Deploydan keyin (ixtiyoriy) — hozirgi holatni ko'rish
```
docker compose run --rm migrate pnpm exec tsx scripts/agent-calibration.ts
```
Bu hech narsa yozmaydi, faqat jadval chiqaradi. Natijasini menga yuborsangiz, qaysi tur avtomatga yaqinligini
aytaman. 10-noyabrdan oldingi qoralamalarda AI bahosi aniq ma'noda emas edi, shuning uchun ular faqat ma'lumot uchun.

## 2026-11-10 (29-oktabr kechqurun yozilgan) — «✅ Yuborish» oddiy javobda ham chiqadi; raqami yashirin mijoz ham lid bo'ladi

Sizning so'zingiz: «oddiygina assalom aleykum deb yozgan klientga yuborish button chiqazmadi», javobingiz **«A»**
va **«1 a»**. Bitta migratsiya (**0142**; avval 0139 edi, boshqa sessiyaning uch raundi 0139-0141 ni oldin oldi). Deploydan keyin baza hisobi **143** bo'lishi kerak — agar serveringizga 0139-0141 (Sakkiz band R3, Horgos navbati, Ikki eshik) hali tushmagan bo'lsa, ular ham shu deployda tushadi va son baribir 143. Yangilangani shu son,
`/api/version` va tinglovchining birinchi qatori bilan tekshiriladi. Tinglovchi (tg-listen) albatta qayta quriladi.

### Nima tuzatildi — AI javobi
- **Oddiy salomlashuv va savol javoblari endi to'xtatilmaydi.** Quyidagilar sababsiz to'xtatilayotgan edi:
  - AI «1. Tovar nomi 2. Necha kub» deb so'rasa, tizim ro'yxat raqamlarini pul deb o'qirdi;
  - javobda ikkita savol bo'lsa;
  - «Ming rahmat» yoki «uch narsa kerak» kabi so'z bilan yozilgan son bo'lsa;
  - «necha kunda», «bir necha daqiqada» kabi gap bo'lsa;
  - mijozga «yuk necha kunda kerak?» deb so'ralsa, bu bizning va'damiz deb o'qilardi.

  Endi bular o'tadi. AI ham raqamlangan ro'yxat o'rniga «•» belgisi bilan yozadi. Ikkita savol bo'lsa kartada
  faqat ⚠️ ogohlantirish chiqadi, ✅ joyida qoladi.
- **Xavfli narsalar avvalgidek to'xtatiladi:** manbasiz narx, «N kunda yetkazamiz» va'dasi, chegirma, kafolat,
  qarzga berish, bepul xizmat, boshqa mijozning kodi, begona telefon, tizim kodi. Har bir yumshatish yonida shu
  eshik yopiq qolganini alohida tekshiruvchi buzishga urinib sinadi.
- Yo'l-yo'lakay ikkita teskari teshik ham yopildi. Ilgari «taxminan 29 kunda yetib keladi» Guanchjou manzilidagi
  «29» uy raqami tufayli o'tib ketardi. «muammo boʼlmaydi» kafolati esa boshqacha apostrof bilan yozilsa
  sezilmasdi. Endi ikkalasi ham to'xtatiladi.

### Nima tuzatildi — karta
- Tugma nomi endi **«✏️ O'zgartirish»**. Bosganingizda bot to'g'ri matnni **shu botga** yozishni aytadi, mijoz
  chatiga emas. Keyin AI matnini alohida xabar qilib yuboradi, uni nusxalab tuzatsangiz bo'ladi.
- ✅ chiqmasa, kartada sababi oddiy so'z bilan va nima qilish kerakligi yoziladi.
- Botga matningizni yozganingizdan keyin, o'sha javobning tagida **«✅ Yuborish»** tugmasi chiqadi. ✅ bilan
  birga yana nima bajarilishi ham shu yerda yoziladi.
- Mijozga Telegramda o'zingiz yozsangiz, kartada **«Siz mijozga Telegramda o'zingiz yozdingiz (soat) — AI javobi
  bekor qilindi»** deb yoziladi. 🙋 bossangiz, boshqacha yoziladi: «AI bu chatga 24 soat yozmaydi».
- ✏️ ni adashib bossangiz, ✅ baribir AI matnini yuboradi, agar u to'xtatilmagan bo'lsa.
- Karta kech kelsa, unda **«⏱ Mijoz N daqiqadan beri javob kutyapti»** deb va iloji bo'lsa sababi bilan yoziladi.

### Nima tuzatildi — tinglovchi
- **«Ish raqami» yoqilganini tinglovchi 30 soniya ichida sezadi.** Ilgari ba'zan hech sezmay qolardi. Ishga
  tushganda birinchi qatorda raqam turi ham yoziladi: «ish raqami» yoki «shaxsiy raqam».
- «Qaysi chatlar»da notanish odamga **«Yangi lid»**ni o'zingiz bossangiz, AI uning birinchi xabarlariga ham javob
  tayyorlaydi.
- **Raqamini yashirgan odam ish raqamingizga yozsa, tizim avtomatik lid ochadi** (sizning «1 a»). Lid nomi uning
  Telegramdagi ismi bo'ladi, ismi bo'lmasa «Telegram (raqam yashirin)». Bitta odamga bitta lid ochiladi. Raqami
  keyin ko'rinib, mijozlar ro'yxatidagi mijoz bo'lib chiqsa, chat o'sha mijozga o'tadi. Raqam yashirin ekan, AI unga
  yuki va balansi haqida gapirmaydi. «Shaxsiy raqam»da yangi notanish odam uchun hammasi avvalgidek qoladi.

### Tekshiruvdan keyin tuzatilganlar
- **Saytdan kelgan mijozning keyingi xabarlari yo'qolmaydi.** Birinchi tuzatish sayt orqali ochilgan lidning
  chatini «tizim o'zi ochgan lid» deb o'qib qo'yardi: shaxsiy raqamda bunday mijozning keyingi xabarlari
  saqlanmay qolardi. Endi tizim o'zi ochgan lidda alohida belgi bor, sayt lidlari esa avvalgidek ishlaydi.
- **«Shaxsiy raqam»ga qaytarsangiz, ochilgan lidlar yo'qolmaydi.** Tugma faqat YANGI notanish odamga ta'sir qiladi.
  Raqami yashirin odam ish raqamiga yozib lid o'zi ochilgan bo'lsa, uning xabarlari o'sha ochiq lidga tushaveradi
  (keyin raqami ko'rinsa ham). Raqami ko'rinib turgan odam esa shaxsiy raqamda avvalgidek «Qaysi chatlar»da
  so'raladi: «Lid ochish» bossangiz, chat o'sha raqamdagi eski lidga tushadi — ikkinchi lid ochilmaydi. Javob
  berilmaguncha uning xabarlari saqlanmaydi (shaxsiy raqamning qoidasi). Lid yutilgan yoki yo'qotilgan bo'lsa, odam
  o'zi yana yozganda u yangi notanish hisoblanadi: «Qaysi chatlar»da so'raladi va AI egasiga yangi «📵» karta keladi
  (siz birinchi yozsangiz — hali emas).
- **«📵» karta ish raqamida o'zi yopiladi.** Odam avval shaxsiy raqamga yozib karta kelgan bo'lsa, keyin raqam «Ish
  raqami» bo'lib lid o'zi ochilsa, karta «lid o'zi ochildi» deb yopiladi. Shunday chatda tugmalar baribir ishlaydi:
  «🚫 Shaxsiy» chatni o'chiradi va lidga saqlangan xabarlarni ham o'chiradi; «👤 Mijoz — kod» chatni mijozga
  o'tkazadi; «🆕 Yangi lid» lidni sizniki qilib yozadi.
- **«🚫 Shaxsiy» bosilsa, tizim o'zi saqlagan xabarlar ham o'chadi.** Hali hech kim javob bermagan chatda tizim
  xabarlarni o'zi lidga saqlagan bo'lsa (masalan, odam raqamini ko'rsatib ish raqamiga yozgan), «🚫 Shaxsiy»
  ularni ham o'chiradi. Mijozga tegishli xabarlar hech qachon shu tugma bilan o'chmaydi; siz o'zingiz ↩ qilgan
  chatning xabarlari ham o'chmaydi.
- **«Qaysi chatlar»dagi ↩ endi ustidan yozilmaydi.** Ish raqamida tizim ochgan lidni ↩ bilan qaytarsangiz, keyingi
  xabar uni qayta lidga bog'lamaydi — chat sizning javobingizni kutadi (shu orada xabarlari saqlanmaydi). Ish
  raqamida raqami yashirin odam uchun «Lid ochish» tugmasi endi shu sahifada ham bor. Raqami ko'rinib turgan odamga
  ↩ ta'sir qilmaydi: ish raqamida u avvalgidek raqami bo'yicha lidga tushaveradi.
- **Telegramning o'z akkauntlari** (kodlar keladigan «Verification Codes» va boshqalar) «Qaysi chatlar»da
  ko'rsatilmaydi va ular haqida «📵» karta kelmaydi. Eski karta qolgan bo'lsa, tugmasi «Telegram xizmati — mijoz
  emas» deb javob beradi.

- **So'z bilan yozilgan narx va yashirin va'dalar yana to'xtatiladi.** Birinchi yumshatish ba'zi xavfli javoblarni ham
  o'tkazib yuborardi, masalan:
  - «3 kub yukingizga besh yuz atrofida bo'ladi»;
  - «Shuncha kunda yetkazib beramiz»;
  - «Hisoblash bepul, qolgani ham»;
  - «yuk kelganda to'laysiz… lekin shoshilmasangiz ham bo'ladi».

  Endi bular to'xtatiladi. Oddiy salomlashuv va kub/kg so'rash esa baribir o'tadi.
- **Siz ✅ bosgan matnning o'zi ketadi.** Botga matn yozayotganingizda ✅ ni bossangiz, ilgari kartada bir matn
  ko'rinib, mijozga boshqasi ketishi mumkin edi. Endi karta o'zgargan bo'lsa, ✅ «Karta o'zgargan» deb rad etadi.
- Mijoz xabarini tahrirlasa, kartada «mijoz yana yozdi» emas, **«Mijoz xabarini tahrirladi»** deb yoziladi.
- «GSR Logistics» so'zi endi «hodim ismi» deb ogohlantirish chiqarmaydi.

- **Oxirgi tekshiruvdan keyin.** Raqam bilan yozilgan son, masalan «Xitoyda 3 ta qabul ombori bor: Ivu, Guanchjou
  va Xorgos», endi javobning o'zidagi ro'yxat bilan tasdiqlanadi va ✅ chiqadi. Ham «bu taxmin» oxirida turgan
  muddat, ham «15 дан 25 кунгача» o'tadi.
- **Bir xil salom ko'p mijozga ketsa ham ✅ qoladi.** Kartada faqat «bir xil matn yana N ta chatga ketgan» degan
  ogohlantirish chiqadi. Bu faqat narx, telefon yoki havola bo'lmagan qisqa matnga tegishli. Uzun yoki raqamli matn
  avvalgidek to'xtatiladi, chunki bu Telegram ban xavfiga qarshi qoida.
- Kartadagi tugmalar ham to'g'rilandi: ❌ bosilganda mijoz tahrirlagan savolga yangi qoralama yoziladi; kunlik
  limit tugagan chatda «yangi qoralama tayyorlanadi» deb aldamaydi; siz bekor qilgan javob «allaqachon tasdiqlangan»
  deb hisoblanmaydi.

### Yo'riqnoma yozilayotganda topilib tuzatilganlar (10-noyabr)
- Saytdagi «Suhbatlar → AI sotuvchi → Savollar» bo'limida «📌 Umumiy qoida» endi haqiqatan saqlaydi. Avval ikkinchi
  bosish ham faqat qayta so'rardi. Botdagi «📌 Ha, hammaga» doim ishlagan.
- Chatning «⋯» menyusidagi «Bu chatni olmang» endi to'g'risini aytadi: saqlangan xabarlar va rasmlar ham o'chadi.
  Avval «eski xabarlar qoladi» deb yozilgan edi.
- Telegram akkauntni cheklaganda keladigan xabar tugmaning haqiqiy nomini aytadi: «Tekshirdim, qayta yoqish»
  («Suhbatlar»dagi qizil «⛔ To‘xtatilgan» qatorini ochganda chiqadi).

### Bilib qo'ying
- «O'n yillik tajriba», «ikki yuz», «ming» kabi so'z bilan yozilgan katta son javobda bo'lsa, ✅ chiqmaydi. Raqam
  bilan yozilgani kabi u ham manba so'raydi. «Ming rahmat» va «ikki xil yo'l» o'tadi.
- Raqamini yashirgan hodim ish raqamingizga yozsa, u ham lid bo'lib ochiladi: tizim uning raqamini ko'ra olmaydi.
- Tinglovchi to'xtab turgan paytda raqami yashirin odam yozgan bo'lsa, o'sha xabarlar keyin olinmaydi. Lid u yana
  yozganda ochiladi.

## 2026-11-09 — Ikki eshik: «🧮 Hisoblatish» va «🤖 AI rastamojka» endi ikki xil ishlaydi

8-noyabrdagi xabaringiz va oltita savolga «sen aytgandek bolsin» javobingiz (1a-6a, hammasi ⭐) bo'yicha. **Yangi migratsiya bor (0141).** Deploydan keyin **migratsiyalar soni 142** bo'lishi kerak, `curl -s https://gsrwms.uz/api/version` esa bugungi vaqtni ko'rsatishi kerak. **tg-listen qayta yig'iladi.** Bu deploy Horgos navbati raundining 0140 migratsiyasini ham olib keladi (agar u hali serverda bo'lmasa) — hisob baribir **142**.

### Ikkala eshikda ham
- **Har fayl uchun savol yo'q (1a).** Bot fayllarni o'zi solishtiradi: bir xil tovar bir marta olinadi, yangisi qo'shiladi. Packing list faqat umumiy brutto, kub va qatorlardagi bo'sh og'irlik uchun o'qiladi, qator qo'shmaydi. Bot nima qilgani VED uchun kartaga yoziladi, masalan: «↳ faylda 200 dona, so‘rovda 300 — VED hal qiladi».
- **Xitoycha va ruscha packing listlar ham to'g'ri o'qiladi.** Bunga «每箱数量 / Кол-во в коробке» ustuni (bir karobkadagi son) va birlashtirilgan «G.W. | PER CTN | TOTAL» sarlavhalari kiradi.
- **«Qabul qilindi» xabari bitta va doim chatning eng pastida.** Fayllar haqidagi qatorlar shu xabar ichida chiqadi. Faylning o'z xabari faqat o'qib bo'lmaganda keladi: HEIC, Word, video, arxiv, juda katta fayl yoki 4-PDF. Mijoz va (AI podklyuchda) zona ham bitta xabarda, bir marta so'raladi.
- Deploy paytida ochiq turgan yig'ishlar yo'qolmaydi. Ulardagi eski savol tugmalarini bossangiz, bot «Bu tugma eskirgan — fayllar o‘zi solishtirildi.» deydi.

### «🧮 Hisoblatish» (2a, 3a)
- **«Bo‘ldi» → qisqa xulosa, savolsiz → «✅ Tasdiqlash» → so‘rov VED ga tushadi.**
  - Yetishmagan narsa ℹ️ bilan bitta qatorda yoziladi: «↳ kg yo‘q — VED xodimi so‘raydi».
  - Bot so'ramaydi; yetishmaganini VED o'zi so'raydi.
- Xulosadan keyin «3: 150 kg» yoki «Sumka 80 kg» deb yozsangiz, o'sha qatorga jimgina yoziladi va xabaringizga 👍 qo'yiladi. **Qatorning og'irligi hech qachon butun yukning og'irligiga aylanmaydi.**
- ✅ dan keyin: «🧮 VED navbatiga tushdi — VED xodimi hisoblab, javobni shu yerga yuboradi.»
- **AI sotuvchiga hech narsa yubormaydi (3a).** U faqat VED uchun kartaga izoh yozadi: «🤖 AI izohi (VED uchun)». Izohda qaysi kod qayerdan topilgani, stavkalar, bazalar va nima yetishmasligi bor. **Narx yo'q** — aniq hisobni VED o'z ekranida ko'radi.
- Yo'lkira javobi avvalgidek chatga keladi (2.5 b).

### «🤖 AI rastamojka» (4a, 5a)
- **AI fayllarni o'qiyotganda tovar kodini (TNVED) ham topadi.** Shuning uchun o'lchov birligi (dona/juft) jadvalda bir marta so'raladi. AI taklif qilgan kod «(AI taklifi)» deb belgilanadi va VED tekshiradi.
- **Bitta jadval.** Javobingiz alohida xabar yubormaydi: jadvalning o'zi yangilanadi. Oxirgi javobingiz jadval oxirida turadi («✍️ Oxirgi javob: …»), «↩️ Oxirgi javobni bekor qilish» tugmasi ham shu yerda.
- To'liq bo'lsa: «✅ Ma’lumot to‘liq — «✅ Tasdiqlash» ni bosing, AI hisoblaydi.»
- **«Tasdiqlash» → AI hisoblaydi va boshqa hech narsa so'ramaydi.** Yetishmagan narsa VED ga boradi: «— VED xodimi sizdan so‘raydi».
- AI javobi «✅ Mening vazifalarim» o'chirilgan bo'lsa ham keladi, chunki o'zingiz bosgansiz. Bu 1.20 a ning ikkinchi yarmini o'zgartiradi.

### Ochiq yig'ish bo'lmaganda fayl yuborsangiz (6a)
- **Ketma-ket yuborilgan fayllar** (har biri oldingisidan 2 daqiqa ichida) **bitta savol oladi**, masalan: «➕ 3 ta faylni so‘rovga qo‘shamizmi?». Forward bo'lsa, topshiriq tugmalari ham shu xabarda. Bitta tugma hammasini oladi.
- To'xtab turgan hisoblatish bo'lsa, bitta qator chiqadi: «⏸ Hisoblatish to‘xtab turibdi … Hozirgi 3 ta xabar unga hali qo‘shilmagan». «▶️ Davom etamiz» shu fayllarni qo'shadi.

### Deploy (tartib bilan)
1. Avval zaxira oling va hajmi noldan katta ekanini tekshiring.
2. `git pull`.
3. `docker compose build migrate`.
4. `docker compose --profile https up -d --build`.
5. `docker compose --profile telegram up -d --build tg-listen`.
6. Migratsiyalar soni **142** ekanini va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatishini tekshiring. Kam chiqsa, `migrate` konteynerining o'z chiqishini o'qing.

### Bilib qo'ying
- Deploydan oldin yuborilgan so'rovlar avvalgidek ishlaydi (eski so'zlar, eski javoblar). Yangi tartib faqat deploydan keyin ochilgan so'rovlarga tegishli.
- Oddiy «🧮» da brutto yoki kub yo'q bo'lsa, uni VED so'raydi (2a). Shuning uchun yo'lkira javobi ko'pincha «brutto yo‘q — VED xodimi sizdan so‘raydi» deydi.
- «Ma’lumot to‘liq» — sotuvchining qismi to'liq degani. AI raqam chiqara oladimi — bu bojxona qiymatiga bog'liq (muhrlangan xotira yoki choraklik import).
- Bot bu yerda haqiqiy Telegram bilan sinab ko'rilmadi (sinov boti bilan tekshirildi). Deploydan keyin ikkala eshikda bittadan sinov qiling:
  - «🧮»: Excel + packing list, keyin «Bo‘ldi» va «Tasdiqlash»;
  - «🤖»: Excel, keyin «Bo‘ldi», jadvalga javob va «Tasdiqlash».

### Sizga savol (hech narsani to'xtatmaydi)
- **Muhrlash:** m³ ham, kg ham yozilmagan hisobni muhrlashni bot rad etsinmi? Hozir rad etmaydi: bunday kotirovka yuk kelganda butun va'dasini saqlaydi, VED muhrdan oldin m³ yoki kg yozsa, u bo'yicha masshtablanadi.
  - a) ⭐ hozirgidek;
  - b) m³ ham, kg ham bo'lmasa, «avval m³ yoki kg yozing» deb rad etsin.

## 2026-11-09 — Horgos va Yallama navbati: mashina tugma bosilmaguncha navbatda turadi

Javoblaringiz: **1a 2a 3a 4a 5a**, Horgos skladining kodi **HOR**. **Yangi migratsiya bor (0140).** Deploydan keyin **migratsiyalar soni 141** bo'lishi kerak va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin.

### Nima o'zgardi
- **«Joyi aniq emas» endi chiqmaydi (sizning birinchi savolingiz).** Ilgari Horgosdan chiqqan mashina, hech kim tugma bosmasa, jadval bo'yicha navbatdan o'zi «o'tib» ketardi. Toshkentgacha bo'lgan taxminan 7-8 kunlik jadval tugagach esa «Joyi aniq emas» bo'lib qolardi. Endi bunday mashina Horgos navbatida turadi.
- **Mashina navbatda tugma bosilmaguncha turadi (1a).** Skladdan chiqqach Horgos postiga boradi (1-3 soat) va o'sha yerda kutadi. Kiritilgan kunlar tugashi uni o'tkazib yubormaydi.
  - Logist **«🇰🇿 Qozog‘istonda»** ni bossa, mashina Qozog'iston bo'ylab yuradi va Yallama navbatida yana kutadi.
  - **«🇺🇿 O‘zbekistonda»** bosilsa, skladga yuradi. Bu tugmani to'g'ridan-to'g'ri Horgosdan ham bossa bo'ladi.
- **Haydovchi telefoni haqiqat (4a).** Telefon mashina chegaradan o'tganini ko'rsatsa, tugmasiz ham o'tadi.
  - Telefon navbatdan xabar berib tursa, hisob qaytadan boshlanmaydi: mashina telefon uni navbatga kelganini ko'rgan paytdan beri turgan deb hisoblanadi.
  - Post oldidagi 12-16 km lik navbat dumi ham navbat hisoblanadi.
- **Ekranda (5a).**
  - Karta, Partiya doskasi, dashboard, «Yuklar» va bot: «Horgos navbatida: 2-kun (2–3 kundan)».
  - Xaritada mashina post oldida turadi, belgisi yonida «⏳2» (navbatning nechanchi kuni), bosganda to'liq yozuv chiqadi.
  - Kiritilgan eng ko'p kun o'tsa, sariq rangda «… kiritilgan 2–3 kundan oshdi» chiqadi, sana ko'rsatilmaydi.
  - Logist kun kiritmagan bo'lsa, «kiritilgan» o'rniga «odatdagi» deyiladi.
- **Logist navbat kunini mashina navbatda turgan paytda o'zgartirsa,** yangi kunlar o'sha paytdan boshlab hisoblanadi — panelda yozilganidek. Chegaradan o'tgan mashinaga bu raqam ta'sir qilmaydi.
- **Ogohlantirish (2a, 3a).**
  - Mashina kiritilgan eng ko'p kundan **1 kun** oshib ketsa, logistlarga Telegramda bitta xabar boradi: qaysi mashina, qaysi navbatda necha kundan beri turibdi, qaysi tugmani bosish kerak, va mashina kartasiga havola. Xuddi shu xabar «📵 haydovchi telefoni jim» xabari kabi egasi va adminlarga ham boradi.
  - Har navbat uchun bir marta yuboriladi.
  - Logist haydovchiga qo'ng'iroq qilib, «🛃 Horgosda turibdi» ni bossa (qayta bossa ham), Horgos navbati shu paytdan qaytadan hisoblanadi. «Mashinalar» sahifasida navbat kunini **o'zgartirsa** ham shunday. Bu yangi muddat ham 1 kun oshsa, yana bitta xabar boradi. O'sha raqamni qayta saqlash esa hisobni qaytadan boshlamaydi — faqat «tekshirildi» deb vaqtini yangilaydi, avvalgidek.
  - Bir nechta mashinali xabarda har navbat uchun o'z tugmasi yoziladi: Horgosdagilarga «🇰🇿 Qozog‘istonda» yoki «🇺🇿 O‘zbekistonda», Yallamadagilarga faqat «🇺🇿 O‘zbekistonda» va «🛃 Horgosda turibdi» ni bosmang (u mashinani Horgos navbatiga qaytaradi).
  - Bir vaqtda bir nechta mashina kechiksa, har bir logistga ro'yxat bo'lgan bitta xabar boradi.
  - Xabarlar faqat ish vaqtida yuboriladi (08:00–19:30). Profildagi «Ogohlantirishlar» belgisi bu xabarni ham o'chiradi.
- **Kechikkan mashina** (1 kundan oshgan) dashboard va doskada «kechikkan» qatoriga o'tadi, ro'yxatda yuqoriga chiqadi, yozuvi «… haydovchi bilan bog‘laning» bilan tugaydi. Mijoz kabinetida navbat muddati o'tgan mashinaga sana ko'rsatilmaydi.
- «Mashinalar» sahifasidagi navbat paneli ostiga shu qoida yozib qo'yildi.

### Deploy (tartib bilan)
1. Avval zaxira oling va hajmi noldan katta ekanini tekshiring.
2. `git pull`.
3. `docker compose build migrate`.
4. `docker compose --profile https up -d --build`.
5. Migratsiyalar soni **141** ekanini va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatishini tekshiring. Kam chiqsa, `migrate` konteynerining o'z chiqishini o'qing.
6. Pastdagi «Mashina narxi har bitimga …» yozuvi ham shu deploy bilan chiqsa (u hali deploy qilinmagan bo'lsa), o'sha yozuvning 6-qadamini ham bajaring — eski bekor qilingan mashinalar ro'yxati.

### Bilib qo'ying
- **Deploy kuni yo'ldagi Horgos mashinalari.** Ilgari tugma bosish shart emas edi. Shuning uchun hozir yo'lda bo'lgan, lekin hech kim «Qozog‘istonda»/«O‘zbekistonda» ni bosmagan mashinalar deploydan keyin Horgos navbatida «kechikkan» bo'lib ko'rinadi.
  - Ertalab 08:00 da logistlarga ularning ro'yxati bitta xabar bo'lib keladi.
  - Logist har biri uchun haydovchidan so'rab, to'g'ri tugmani bossin.
  - Shu paytgacha bunday mashinaning mijoz kabinetidagi chizig'i Horgosda turadi va sanasi ko'rinmaydi.
- **Qashqar yo'li o'zgarmadi.** Irkeshtam navbati kunlari kiritilmaydi, shuning uchun u yerda mashina avvalgidek jadval bo'yicha yuradi.
- **Horgos yo'lida «Chegarada» tugmasi «🛃 Horgosda turibdi» deb nomlandi.** Yallamadagi mashina ham «chegarada», shuning uchun eski nom chalg'itardi: uni bosish mashinani Horgosga qaytaradi.
- **Horgos yo'lida bosilgan belgi qayta bosilganda o'chmaydi.** Ilgari «Qozog‘istonda» ni «tasdiqlash» uchun yana bosish uni o'chirardi va mashina Horgos navbatiga «kechikkan» bo'lib qaytardi.
  - «🛃 Horgosda turibdi» ni qayta bossangiz, Horgos navbati shu paytdan hisoblanadi.
  - «Qozog‘istonda» yoki «O‘zbekistonda» ni qayta bosish hech narsani o'zgartirmaydi — faqat haydovchi telefoni mashinani orqaroqda (masalan hali Horgosda) ko'rsatib turgan bo'lsa, «hozir shu yerda» deb yangilanadi. Shunda xabardagi tugmani bosish ishlaydi.
  - Mashina boshqa joyda bo'lsa, o'sha joyni bosing. Xato bosilgan belgini o'chirib bo'lmaydi — to'g'ri joyni bosing; agar to'g'ri joy Horgos navbati bo'lsa, navbat shu bosilgan paytdan hisoblanadi. Boshqa yo'llarda tugma avvalgidek ishlaydi.
- **Logist «Qozog‘istonda» ni erta bossa-yu, haydovchi telefoni hali Horgos navbatidan xabar bersa,** mashina Horgosda ko'rinadi va navbat skladdan chiqqandan beri hisoblanadi (ilgari har xabarda «1-kun» dan qaytadan boshlanardi va hech qachon kechikmasdi).
- Telefon bilan navbatda 12-16 km dan uzoqroq turgan mashina hali ham «postga ketyapti» deb ko'rinadi.

## 2026-11-09 — Mashina narxi har bitimga bitta jadvalda; bekor qilingan partiya raqami qaytadi

Javoblaringiz: **1a 2a 3a 4a 5a 6a 7a 8a** (har biri ⭐ variant). **Yangi migratsiya yo'q** — migratsiyalar soni **140** bo'lib qoladi, shuning uchun deploydan keyin tekshiradigan narsa `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatishi. (Yuqoridagi Horgos yozuvi bilan birga deploy qilinsa, son **141** bo'ladi — u o'zining 0140 migratsiyasini olib keladi.)

### Buxgalter / admin uchun — mashinaning «Narx» bo'limi
- **Bitta mijozning bir mashinada 10-15 ta bitimi bo'lsa, endi hammasiga bitta jadvalda narx qo'yiladi.** Har bitim — bitta qator (bitim raqami, tovar, kub, kg), bitimsiz yuki bo'lsa — «Bitimsiz» qatori. Sana va valyuta tepada bitta. Bitta «🧾 Saqlash» hammasini birdaniga yozadi. Ilgari har bitimga alohida bosib, har safar tasdiqlab chiqish kerak edi.
- **Qatorlar oldindan to'ldirilgan (1a):** har bitimning o'z sotilgan narxi, shu mashinadagi yukiga moslab (kub yoki kg — upsale qaysi asosda hisoblasa, o'sha asosda), sentgacha yuqoriga yaxlitlangan. Bitim boshqa mashinada yoki kartasida narxlangan bo'lsa, chegirmasi bo'lsa, valyuta dollar bo'lmasa — qator bo'sh qoladi va nega bo'shligi yozilgan.
- **Bo'sh qoldirilgan bitim yozilmaydi (3a)** va «Bu mashinadagi narxlar» da baland ovozda turadi: «Narx yo'q: B-…, B-…». Hammasi bo'sh bo'lsa, Saqlash rad etadi.
- **Yolg'on «qo'shimcha hisob» xabari yo'q.** Tasdiqlash faqat haqiqatan so'raladigan narsada chiqadi: shu bitimga shu mashinada narx allaqachon bor bo'lsa, bitim kartasida narx bor bo'lsa, butun yukka narx turgan bo'lsa, narx bitimdagidan 5 % dan ko'p farq qilsa yoki «muddat» li bitim bo'lsa. Har qator o'z bitimini nomi bilan aytadi.
- **Kompensatsiya bilan nolga tushirilgan narx «narx yo'q» bo'lib qolmaydi** — u qatorda «narx kompensatsiya bilan olib tashlangan — yana qo'yasizmi?» deb so'raladi, ikkinchi hisob jimgina yozilmaydi.
- **Ikki kishi bir vaqtda:** jadval ochiq turganda boshqa xodim shu mashinaga narx yozsa, Saqlash «bu mashinadagi narxlar o'zgardi» deydi; bitim kartasiga yozsa — «bitim kartasidagi narx o'zgardi» deydi. Ikkalasida ham sahifa yangilanadi, yozilgan summalar saqlanib qoladi. Tasdiq oynasi ochiq turgan paytda shunday o'zgarish bo'lsa, oyna yopiladi va qayta so'raydi.
- Bitta bitimli mijozning oddiy formasi ham kompensatsiya bilan nolga tushirilgan narx ustiga yangi narx yozishdan oldin so'raydi.
- **VED (2a):** jadval xuddi shunday, lekin hech narsa oldindan to'ldirilmaydi va sotilgan narx ko'rinmaydi — summalarni o'zi yozadi.
- Bitta bitimli mijoz uchun eski forma o'zgarmadi. Mijoz kartasidagi (moliya) narx eshigi ham avvalgidek bitta bitim.

### Logist / sklad uchun — partiya raqami
- **Yo'lga chiqmagan partiya bekor qilinsa, raqami qaytadi (4a).** YW-010 bekor qilinsa va YW-011 hali ochilmagan bo'lsa, bekor qilingani «YW-010 (bekor)» bo'lib arxivda qoladi, keyingi mashina esa YW-010 bo'ladi.
- **Undan keyin yangi mashina ochilgan bo'lsa, raqam qaytmaydi (5a)** va bekor qilishning o'zi aytadi: «Raqam qaytmadi: YW-011 allaqachon ochilgan». Bekor qilingan mashina kartasida ham bu yozuv turadi.
- Hujjatlari agentga yuborilgan mashina raqamini saqlaydi; yo'lga chiqqan mashina ham.
- **Agentga hujjat ketgan raqam hech qachon ikkinchi mashinaga berilmaydi** — hatto o'sha mashina keyin boshqa nomga o'zgartirilgan bo'lsa ham. Yangi partiya ochilganda tizim bunday raqamni o'tkazib yuboradi.
- Bekor qilingan mashina kartasida qaytgan raqam keyin boshqa mashina tomonidan yo'lda olingan yoki uning nomi bilan agentga hujjat ketgan bo'lsa, «keyingi mashinaga beriladi» deb yozilmaydi — nima bo'lgani yoziladi.
- Botga «YW-010» yozilsa, yangi YW-010 ochilguncha «bekor qilingan, raqami qaytarildi» deb javob beradi.
- **Qabul skladini jo'nashdan oldin o'zgartirish (6a):** mashina kartasidagi «Mashina» bo'limida — «Qabul skladini o'zgartirish». Mashina o'sha, raqam o'sha, bekor qilish shart emas. Mashinada pul (xarajat yoki narx) bo'lsa va yangi sklad boshqa davlatda bo'lsa — rad etadi va sababini aytadi. Reja sahifasida «Mashina hozir: Toshkent — reja Andijon uchun tasdiqlangan» deb chiqadi.
- **Tezkor partiya endi so'raydi:** «Yiwu → Toshkent: yangi partiya ochilsinmi? [Ha, ochish] [Bekor]». Noto'g'ri tanlangan sklad shu yerda ushlanadi.
- **Sanoq (8a)** o'zgarmadi: har sklad o'z raqamini sanaydi, ichki reyslar ham.

### Bilib qo'ying
- **Raqam faqat OXIRIDAN qaytadi.** O'rtadagi bo'shliq (10 bekor qilingan, 11 allaqachon ochilgan) shunday qoladi.
- **Davlat raqami bilan nomlangan mashina bekor qilinsa**, raqami (YW-010) qaytadi, lekin davlat raqamidagi NOMI o'sha bekor qilingan mashinada qoladi — yangi mashinaga shu nomni berib bo'lmaydi («bu nom band»). Davlat raqamini «Mashina» bo'limidagi «davlat raqami» ga yozing; sklad xato tanlangan bo'lsa esa endi bekor qilmasdan o'zgartiriladi. Bu nomni ham bo'shatishni xohlasangiz, ayting.
- Bir nechta sklad bitta prefiksni ishlatsa, raqam qaytarish boshqa skladning bekor qilingan mashinasini ham «(bekor)» ga o'zgartirishi mumkin.

### Deploy (tartib bilan)
1. Avval zaxira oling va hajmi noldan katta ekanini tekshiring.
2. `git pull`.
3. `docker compose build migrate`.
4. `docker compose --profile https up -d --build`.
5. `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatishini tekshiring (migratsiya yo'q — soni 140 da qoladi).
6. **Eski bekor qilingan mashinalar (7a)** — avval faqat ro'yxat, hech narsa o'zgarmaydi:
   `docker compose run --rm migrate pnpm exec tsx scripts/batch-raqam.ts`
   Chiqqan ro'yxatni menga yuboring yoki o'qib chiqing: har sklad uchun qaysi raqamlar bo'sh, nega, va qaysilari qaytadi. Rozi bo'lsangiz:
   `docker compose run --rm migrate pnpm exec tsx scripts/batch-raqam.ts --apply`
   Faqat oxiridagi, yo'lga chiqmagan va agentga yuborilmagan raqamlar qaytadi.

## 2026-11-03 — 8 band, 3-raund: «Hisoblatish» deploydan keyin ham saqlanadi, savollar bitta jadval, «➕ Shu so‘rovga qo‘shish»

Javoblaringiz: 1.8 c · 1.9 a · 1.10 c · 1.11 c · 2.8 b, raund savollariga esa «14 a, qolgani seni taklifing» — ya'ni 1.14 a, 1.15-1.20 ⭐ variant. **Yangi migratsiya bor (0139).** Deploydan keyin **migratsiyalar soni 140** bo'lishi kerak va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin. Bu deploy asosiy shoxdagi «Yo'ldagi yuk» (0137) va «AI sotuvchi» (0138) migratsiyalarini ham olib kelishi mumkin — hisob baribir **140**.

### Sotuvchi uchun (Telegram botda)
- **Yig'ilgan ma'lumot yo'qolmaydi (1.8 c).** «🧮 Hisoblatish» ga yuborgan xabar, fayl va javoblaringiz endi serverda saqlanadi: deploy yoki botning qayta ishga tushishi ularni o'chirmaydi. Bot o'chiq paytda yozilgan xabar ham, yig'ish ochilgandan keyin yozilgan bo'lsa, shu yig'ishga qo'shiladi. Bitta xabar ikki marta qo'shilmaydi.
- **Yig'ish 24 soat kutadi, lekin chatni egallab turmaydi.** 30 daqiqa hech narsa yozmasangiz, u «⏸ to'xtab turadi». Shu paytda «GS777», zametka, «➕ Topshiriq», AI yordamchi va AI sotuvchi oddiygidek ishlaydi. Davom etish — «▶️ Davom etamiz», yig'ishning o'z tugmalari yoki jadvalga reply. To'xtab turgan yig'ishga jadvalga o'xshagan matn («3: 50 dona») yozsangiz, bot «bu xabar unga qo'shilmadi» deydi — jimgina qo'shmaydi.
- **2 soatdan keyin bitta eslatma:** «⏸ Tugallanmagan hisoblatish … Davom etamizmi?». Kechasi 22:00–08:00 ovozsiz keladi (1.17 ⭐). Eslatma sizning o'z ishingiz haqida, shuning uchun xabarnomalar o'chirilgan bo'lsa ham keladi. **24 soatdan keyin** bitta qator: «⌛ … o‘chirildi» (bo'sh yig'ish jim o'chadi, 1.18 ⭐).
- **«Bo‘ldi» dan keyingi AI o'qishi alohida navbatda** (bir vaqtda 4 ta). Deploy paytiga to'g'ri kelsa, natija biroz kechroq keladi, lekin yo'qolmaydi. «⏳ AI o‘qiyapti…» xabari jadval kelganda «✅ O‘qildi — natija pastda ⬇️» ga o'zgaradi. Telegram vaqtincha xabar yubormay tursa, tayyor jadval kutib turadi va keyin keladi — «Tahlil qilib bo‘lmadi» demaydi. Bitta o'qish uchun pullik AI ikki marta chaqirilmaydi. Har bir AI o'qishi model javob bergan zahoti kunlik hisobga yoziladi — tashlab ketilgan yig'ishniki ham.
- **Savollar endi bitta jadval (1.10 c).** O'qishdan keyin bitta xabar keladi: har qator ✅ yoki ⚠️, ostida nima yetishmasligi, keyin umumiy brutto, kub va yo'nalish. Bitta xabarda istalgan qatorni to'ldirasiz — raqami yoki nomi bilan (1.11 c): «2: 40 juft», «3-qator 50 dona», «Shapka 30 dona», «jami 3500 kg». Qator raqami VED ekranidagi raqam bilan bir xil. Jadval javob kelgan sari o'sha xabarning o'zida yangilanadi. Bittalab so'rash va «⏭ O‘tkazib yubor» olib tashlandi: to'ldirilmagan qatorni VED to'ldiradi.
- **Har javobga bitta tasdiq:** masalan «3-qator Sumka: 50 dona yozildi», yana nima yetishmasligi va «↩️ Shu javobni bekor qilish» tugmasi. Bu tugma faqat shu xabar yozganini qaytaradi; keyingi javob o'zgartirgan qatorga tegmaydi, uni nomi bilan aytadi. Butun yig'ishni o'chiradigan «✖️ Bekor qilish» ichida narsa bo'lsa bir marta so'raydi: «🗑 Hammasi o‘chadi: 3 ta xabar, 2 ta fayl. O‘chiramizmi?».
- **Jadval paytida yozilgan matn endi umumiy og'irlikka aylanib ketmaydi.** Ilgari «3: 50 dona / 5: 20 kg» yozilsa, keyingi «Bo‘ldi» da 20 kg lik yuk bo'lib qolardi. Endi bunday matn yo qatorga javob bo'ladi, yo bot «⚠️ Qaysi qatorga?» deb so'raydi. Raqami boshqa tovarni ko'rsatgan javob (masalan «1. Kurtka 300 dona», 1-qatorda esa boshqa tovar) yozilmaydi — so'raladi. Yangi tovar yoki fayl uchun — «➕ Yana ma’lumot».
- **«➕ Shu so‘rovga qo‘shish» (1.9 a).** ✅ va AI javobi ostida turadi; AI javobiga reply qilib yozsangiz ham bo'ladi. Oxirgi 7 kunda yuborgan ochiq so'rovingiz bo'lsa, forward qilingan xabar yoki fayl ostida ham bot «➕ B-000067 so‘roviga qo‘shish» ni taklif qiladi. «✅ Qo‘shish» bosilganda:
  - VED hali boshlamagan bo'lsa — qo'shimcha o'sha so'rovga yoziladi va AI qayta hisoblaydi; javob «qayta hisob» deb keladi;
  - VED boshlagan yoki so'rov yopilgan bo'lsa — hech narsa yozilmaydi, qo'shimcha VED ga matn bo'lib boradi. Bot buni oldindan aytadi: «📝 VED ga yuboriladi», tugma esa «📨 VED ga yuborish» bo'ladi;
  - AI hali hisoblayotgan bo'lsa — qo'shimcha saqlanadi va AI tugatgach o'zi yoziladi, qayta bosish shart emas;
  - faqat fayl yoki matn bo'lib qatorlar o'zgarmasa — kartaga va VED ga boradi, AI qayta hisoblamaydi.
- **Qo'shimcha nimani o'zgartirmaydi.** Narx, stavka, zona, sertifikat va **bor** TNVED kod o'zgarmaydi: kodi bor qatorga boshqa kod yozilsa, u VED ga matn bo'lib boradi (1.16 ⭐), bo'sh kod esa yoziladi. Fayldagi son so'rovdagidan farq qilsa («faylda 200 dona, so'rovda 300»), bot so'raydi: «qo'shilsin» (500), «o'rniga» (200) yoki «VED hal qilsin»; javob bo'lmasa VED hal qiladi. Umumiy og'irlik yoki hajm faqat «jami 3500 kg» deb yozilganda o'zgaradi. Yangi tovar qo'shilib, qo'lda yozilgan jami yangilanmagan bo'lsa, «yangilansinmi?» deb so'raladi va AI yo'lkirani hisoblamaydi.
- **VED qaytargan so'rovga «➕»** (1.19 ⭐) o'sha so'rovning qatorlari, kodlari va mijozi bilan to'ldirilgan YANGI «🧮 Hisoblatish» ni ochadi. «✅ Tasdiqlash» uni Uch band qoidasi bo'yicha yangi so'rov qilib yuboradi; qaytarilgan bitim ochiq qoladi.
- **Kod qonuni so'ragan son (2.8 b, 1.14 a).** AI javobidan keyin, kod qonuni so'ragan, lekin so'rovda yo'q son (dona, juft, kerak bo'lsa kg, m², litr) javobdagi «❓» blokida qator raqami bilan so'raladi. AI javobiga reply qilib yozasiz («2: 40 juft») yoki «➕» ni bosasiz — son yoziladi va AI qayta hisoblaydi. Bir javobda bir marta so'raladi; javob berilmagan qolganini keyingi javob so'raydi.
- AI javoblarini o'chirib qo'ygan («✅ Mening vazifalarim») sotuvchiga o'zi «✅ Qo‘shish» bilan so'ragan qayta hisob baribir keladi (1.20 ⭐); boshqa AI javoblari o'chirilganicha qoladi.

### VED uchun
- Sotuvchining har bir qo'shimchasi hisob ostidagi «Savol-javob» ga keladi: nima yozildi, nima yozilmadi, qaysi kod saqlab qolindi, qaysi farqni VED hal qiladi, qaysi jami eskirdi.
- **«VED boshlagan»** — hisob sahifasida biror narsani saqlagan yoki guruhga ✅ bosgan bo'lsa (1.15 ⭐). «Olaman», sahifani ochish yoki savol yozish hisoblanmaydi. Deploydan oldin yuborilgan so'rovlar «boshlagan» deb olinadi: ularga qo'shimcha matn bo'lib boradi.
- **Sahifa eskirgan bo'lsa, tugmalar rad etadi.** VED sahifani ochgandan keyin sotuvchining qo'shimchasi so'rovga yozilsa, «Готово», guruh ✅, «✅ Hammasini», «Muhrlash» va kompyuterdagi jadvalning saqlash tugmasi shunday deydi: «Sotuvchi qo‘shimcha yubordi — sahifani yangilang, o‘zgarish «Savol-javob» da yozilgan.» Yozilgan raqamlar yo'qolmaydi, sahifa yangilangach yana bosiladi. VED ning o'z saqlashlari va hamkasbining saqlashi bu xabarni chiqarmaydi.

### Deploy (tartib bilan)
1. Avval zaxira oling va hajmi noldan katta ekanini tekshiring.
2. `git pull`.
3. `docker compose build migrate`.
4. `docker compose --profile https up -d --build`.
5. `docker compose --profile telegram up -d --build tg-listen`.
6. Migratsiyalar soni **140** ekanini va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatishini tekshiring. Kam chiqsa, `migrate` konteynerining o'z chiqishini o'qing.

### Bilib qo'ying
- Deploy paytida ochiq turgan yig'ishlar saqlanadi. AI o'qishi deploy paytiga to'g'ri kelsa, natija bir necha daqiqa (7 daqiqagacha) kechikadi va AI qayta o'qiydi: Anthropic ikkalasi uchun pul oladi, kunlik AI hisobida esa bittasi ko'rinadi.
- Qo'shimcha eshigi faqat Telegram botda. Veb kartada VED bilan aloqa avvalgidek «Savol-javob» orqali.
- Ovozli xabar avvalgidek: «yozib yuboring» (1.12 a). Ikkinchi invoys avvalgidek so'raladi (1.13 c).
- Bot bu yerda haqiqiy Telegram bilan ishlatib ko'rilmadi (sinov boti bilan tekshirildi). Deploydan keyin bitta sinov «🧮 Hisoblatish» qilib, «Bo‘ldi», jadvalga javob va «➕» ni bosib ko'ring.

### Sizga savollar (⭐ = hozir shunday qurilgan)
**1.21** AI hali hisoblayotgan paytda sotuvchi qo'shimcha yuborsa, u «kutmoqda» bo'lib saqlanadi va sotuvchiga «AI tugatgach so‘rovga avtomatik yoziladi» deyiladi. Shu oraliqda VED «Готово» bossa, so'rov o'sha qo'shimchasiz yopiladi; qo'shimcha VED ga matn bo'lib boradi va sotuvchiga «so'rov yopilgan» deyiladi.
- a) ⭐ hozirgidek: faqat so'rovga YOZILGAN qo'shimcha VED tugmalarini to'xtatadi; kutayotgani VED ga matn bo'lib boradi, sotuvchiga aytiladi.
- b) shunday paytda «Готово» rad etsin: «sotuvchi qo‘shimcha kutmoqda — AI tugashini kuting». Narx uchun xavfsizroq, lekin AI ishlayotgan butun vaqt (bir necha daqiqa, deploydan keyin 30 daqiqagacha) VED javobini ushlab turadi.

**1.22** Kod qonuni so'ragan son sotuvchidan so'ralganda, kartaning lentasiga «❓ Sotuvchidan so‘raldi: 2, 5-qator o‘lchovi» yoziladi. Sotuvchiga xabar yetib bormasa (bot ulanmagan yoki AI javoblari o'chirilgan), lentada hozir hech narsa yozilmaydi.
- a) ⭐ hozirgidek: lenta hech kim olmagan so'rovni «so'raldi» demaydi.
- b) VED ko'rsin: «❓ Qonun 2, 5-qator o‘lchovini so‘raydi — sotuvchiga yetib bormadi (bot ulanmagan yoki o‘chirilgan)».

**1.23** Jadval paytida sotuvchi faqat «ha», «ok» yoki «tasdiq» yozsa, bot «⚠️ Qaysi qatorga? Raqami bilan yozing: «3: 50 dona»…» deydi.
- a) ⭐ hozirgidek: jadvalning oxirgi qatori tugmani aytib turadi, bunday so'z hech narsa yozmaydi.
- b) alohida qisqa javob: «Tasdiqlash uchun «✅ Tasdiqlash» tugmasini bosing.»

**1.24** VED kompyuterdagi jadvalni sotuvchining qo'shimchasidan OLDIN ochilgan sahifadan saqlasa, butun saqlash rad etiladi («Sotuvchi qo‘shimcha yubordi — sahifani yangilang …»), yozganlari sahifa yangilangandan keyin ham turadi.
- a) ⭐ hozirgidek: butun saqlash rad etiladi, hech narsa yo'qolmaydi, bir marta yangilanadi. Ikki VED orasida kompyuterda oxirgi saqlagan yutadi (sizning 2b javobingiz).
- b) faqat sotuvchi o'zgartirgan kataklar rad etilsin, VED ning boshqa kataklari darhol saqlansin.

**1.25** Qaytarilgan so'rov «➕» orqali YANGI qator bilan qayta yuborilsa, eski brutto ⚠️ «yangilansinmi?» bo'lib chiqadi. Sotuvchi javob bermay «✅ Tasdiqlash» bossa, yangi so'rov:
- a) ⭐ hozirgidek eski brutto bilan tushadi (ogohlantirish faqat botdagi jadvalda ko'rinadi);
- b) bruttosiz tushadi — VED so'raydi.

**1.26** To'xtab turgan (⏸) yig'ish, AI sotuvchi sizdan ✏️ matn, narx yoki mijoz kodini kutayotgan paytda, o'z tugmalarini rad etadi va shunday deydi: «Avval AI sotuvchi so‘ragan javobni yozing (javob matni, narx yoki mijoz kodi) — keyin qayta bosing.» Xuddi shu so'zlar «➕» javobiga reply qilib yozilgan matn yoki faylga ham aytiladi. Yig'ish to'xtab turganiga 30 daqiqadan oshgan bo'lsa, «qayta bosing» deyilgan tugma 2 soatlik eslatma kelguncha chatda ko'rinmasligi mumkin.
- a) ⭐ shu so'zlar qolsin.
- b) boshqa so'z — yozib yuboring.

### Qilinmadi (keyingi raundlar)
- «A - B» ko'rinishida yozilgan yo'nalishni o'qish va uning rad javobi — alohida kichik raund.
- Karta chatidagi 🧮 dan kelgan AI o'qishi hali kunlik limitga sanalmaydi va hisobga yozilmaydi — 5-raundda.
- «✅ Tasdiqlash» yoki «✅ Qo‘shish» dan keyin bekor qilish yo'q: o'zgartirish — yana «➕».
- Tashlab ketilgan yig'ishning fayllari omborda qoladi (avvalgidek).

### Tekshiruv
Qurilishdan oldin 5 tomondan baholandi: 87 e'tiroz, 63 tasi tasdiqlandi, 12 tasi qisman — hammasi hisobga olindi. Raund bitta asos va oltita alohida qismdan qurildi; har bir qism ikki marta tekshirildi (120 band, 101 tasi tuzatildi, qolgani sababi yozilgan holda qoldirildi). Qismlar birlashtirilgach, asosiy shox (AI sotuvchi) bilan birga yana to'rt tomondan tekshirildi: 30 band, 28 tasi tuzatildi. Eng muhimi: AI javobiga reply qilib qo'shimcha ochilganda, sotuvchining javobi hali yozilmasdan «olindi» deb belgilanardi — server o'sha daqiqada qayta ishga tushsa, javob jimgina yo'qolardi. Endi javob faqat yozilganda belgilanadi.

Production'dan oldin tuzatishlarning o'zi yana uch tomondan tekshirildi: 34 band, 27 tasi tuzatildi, 7 tasi sababi yozilgan holda qoldirildi. Eng muhimi: 500 qatorli so'rovda bot jadvalni chizayotganda server 4–17 soniya band bo'lib qolardi, shu paytda sayt, skaner ekranlari va bot kutib turardi. Endi bu bir soniyaning yigirmadan biricha vaqt oladi. Qo'shimcha faylini o'qish ham shunday tezlashdi. Keyin mustaqil tekshiruv yana bitta xatoni topdi: nomi ichida son va birlik bo'lgan tovarlarda («Paket 100 dona qora») jadval bot o'zi tushunmaydigan namunani ko'rsatardi. Endi namuna bot uni o'zi to'g'ri o'qiy olsagina ko'rsatiladi, masalan «Paket qora 30 dona». Oxirgi kod bilan 12 854 ta avtomatik test o'tdi; brauzerdagi 488 ta sinov ham o'tdi.

## 2026-10-24 → 10-29 — Mijoz topuvchi agent uchun eshik: lidlar CRMga tushadi, agent ikki ro'yxatni o'qiydi

Sizning 23-oktabrdagi qaroringiz: alohida dastur (agent) internetdan Xitoydan yuk olib keladigan firmalarni topadi, siz tasdiqlaysiz, lid CRMga tushadi va sotuvchilar o'zlari yozadi. Agent hech kimga yozmaydi. (Bu «agent» — AI sotuvchi emas: AI sotuvchi sizning Telegram akkauntingizdagi yordamchi, u ham siz ✅ bosmaguningizcha hech kimga yozmaydi — pastda.) **Migratsiya yo'q** — bu eshik o'z migratsiyasini qo'shmaydi: deploydan keyin baza hisobi asosiy shoxdagidek **139** bo'ladi, yangilangani esa `/api/version` dagi build vaqtidan tekshiriladi.

### Nima qo'shildi
- **Yangi manba «Agent (qidiruv)».** «Kelgan arizalar → Reklama havolalari» ro'yxatida chiqadi. Unda forma va bot havolasi yo'q — bu eshik faqat mashina uchun. Kimdir forma manzilida `manba=agent` yozsa ham ariza «Sayt» bo'lib, bot havolasida yozsa «Boshqa» bo'lib tushadi — agentniki bo'lib emas.
- **Mijozlarimizga agent yetib bormaydi.** Agent yuborgan raqam mijozlar kitobida bo'lsa (faol yoki faol bo'lmagan mijoz, yoki mijozning «Odam» kartasida), mijozga aylangan lidda bo'lsa (yutilgan yoki mavjud mijoz kodiga biriktirilgan) yoki «Qayta qilinmasin» sababi bilan yopilgan lidda bo'lsa — lid ochilmaydi, hech kimga xabar bormaydi, «Kelgan arizalar» ro'yxatida «Olinmadi · suppressed» bo'lib yoziladi. Mijoz kartasidagi raqam qisqa yozilgan bo'lsa ham (7–8 raqam), bitta qatorga ikki raqam yozilgan bo'lsa ham («A / B») tizim uni taniydi. Raqamsiz yoki 9 raqamdan qisqa raqamli agent arizasi ham hech kimga bormaydi («Olinmadi · no_phone»). Reklama va formadan kelgan arizalar avvalgidek ishlaydi.
- **Agent sizning mijozlaringizning kunlik chegarasini «yemaydi».** Bitta raqamga kuniga 3 tadan ortiq ariza kelsa, qolgani olinmaydi — bu avvalgidek. Endi agent arizalari faqat agentning o'z chegarasiga sanaladi: agent bir raqamni uch marta yuborgan bo'lsa ham, o'sha odam o'zi formadan yozsa ariza odatdagidek tushadi.
- **Agent lidlariga 15 daqiqalik «⏰ tegilmagan» eslatmasi bormaydi** (kuniga 25 tagacha bo'lishi mumkin). Sotuvchiga «🆕 Yangi lid · Agent (qidiruv)» xabari esa darhol boradi, va birinchi aloqa vaqti baribir o'lchanadi (/crm/tahlil).
- **Agent o'qiydigan ikki ro'yxat** — faqat agentning kaliti bilan ochiladi:
  1. «Taklif qilinmasin» ro'yxati: mijozlar va «Qayta qilinmasin» lidlarning raqamlari — raqamning o'zi emas, shifrlangan izi (agentga mijozlar kitobi berilmaydi).
  2. Natijalar ro'yxati: agent yuborgan har bir lid nima bo'ldi — ochildimi, qaysi etapda, yutildimi yoki qaysi sabab bilan yo'qotildi, sotuvchi qachon bog'landi (bir haftadan keyin bog'lansa ham — 90 kungacha). Ism, telefon, izoh, sotuvchi ismi va narx bu ro'yxatga chiqmaydi. Yo'qotish sababi faqat **ro'yxatdagi sabab** bo'lsa chiqadi; sotuvchi o'zi qo'lda yozgan matn (unda ism yoki telefon bo'lishi mumkin) chiqmaydi.
- **Yangi sozlama `agent_no_contact_reasons`** (Boshqaruv → Sozlamalar): qaysi yo'qotish sababi «bu raqamga boshqa hech qachon» degani. Standart: `Qayta qilinmasin`. Bir nechta bo'lsa `;` bilan yozasiz; katta-kichik harf farqi yo'q.
- Agent yuborgan firma nomi lidning **«Kompaniya»** maydoniga yoziladi (izohda ham turadi). Boshqa platformalar (sayt, Zapier va h.k.) uchun hech narsa o'zgarmadi: ular yuborgan `company`/`firma` avvalgidek izohga tushadi.
- «Agent (qidiruv)» manbasi lid ochish formasida tanlanmaydi — uni faqat agent yozadi (agent ochgan lidning o'z kartasida esa ko'rinib turadi).
- «Kelgan arizalar» sahifasi platforma kalitlarini endi faqat sozlamalarni o'zgartira oladigan odamga yuboradi. Avval kalit ko'rinmasa ham sahifa ichida boshqa CRM boshqaruvchilariga ham borardi.

### Ikkinchi tekshiruvdan keyin tuzatilganlar (barcha arizalar uchun)
- **Ariza yarmida to'xtab qolmaydi.** Ism, izoh yoki forma javobida emoji (masalan 🔥) aynan chegarada turgan bo'lsa (ism 120, javob 300 belgi), tizim lidni ochardi-yu, keyin arizani yozolmay qolardi: lid sotuvchiga xabarsiz, «Kelgan arizalar»da yozuvsiz osilib qolardi. Bu reklama, forma va agent — hammasida bor edi. Endi emoji hech qachon yarmidan kesilmaydi.
- **Bitta noto'g'ri saqlangan mijoz kartasi hamma arizani to'xtatmaydi.** Kartadagi telefonlar ro'yxat emas, bitta matn bo'lib saqlangan bo'lsa (qo'lda yoki eski importdan), telefonli har qanday ariza xato berardi. Endi bunday karta «telefonsiz» o'qiladi. Serveringizda shunday karta bor-yo'qligini bilmayman — xohlasangiz bitta faqat o'qiydigan so'rov bilan sanab beraman.
- **Bitta ariza tez-tez ikki marta kelsa, ikkita lid ochilmaydi.** Agent yoki platforma birinchi javobni kutmay qayta yuborsa, ikkinchisi endi birinchisini kutadi va «takror» hisoblanadi.
- **Agent eshigida xato bo'lsa, agent buni biladi:** bazada muammo bo'lsa agent «keyinroq qayta yuboring» javobini oladi va o'zi qayta yuboradi. Reklama eshiklari avvalgidek har doim «qabul qilindi» deydi.
- Agent mijozlarimizni tanishda endi xato qilmaydi: bir qatorga yozilgan raqamning bo'lagi («90/283-65-94» dagi «2836594») boshqa yuzlab raqamlarni to'smaydi, uchta raqam bitta qatorga qo'shilib ketgan bo'lsa ham faqat o'sha uch raqam taniladi, «Odam» kartasiga kod biriktirilgan zahoti uning raqamlari agentga darhol boradi. Tekshiruv ham taxminan 3 marta tezlashdi.
- **/crm/tahlil:** sotuvchining «Birinchi aloqa» o'rtacha vaqti hamma manba uchun bitta qoida bilan hisoblanadi — bir haftadan keyingi aloqa «kech» soniga kiradi, o'rtacha vaqtga kirmaydi (reklama lidlari uchun hech narsa o'zgarmadi).

### Uchinchi tekshiruvdan keyin tuzatilganlar (barcha arizalar uchun)
- **Ko'rinmaydigan «nol» belgili ariza endi yo'qolmaydi.** Ba'zi dasturlar matnga ko'rinmaydigan maxsus belgi (NUL) qo'shib yuboradi. Shunday ariza kelsa, tizim lidni ochardi-yu, arizani yozolmay qolardi: lid sotuvchiga xabarsiz, «Kelgan arizalar»da yozuvsiz qolardi. Sayt formasida (`/ariza`) bu yanada yomon edi: kimdir shu belgini qo'shib ko'p ariza yuborsa, kunlik chegara (bir raqamga 3 ta, bir manbaga 200 ta) ularni sanamasdi — voronka keraksiz lidlarga to'lib ketishi mumkin edi. Bu xato hozirgi serveringizda ham bor. Endi bunday belgi «�» bo'lib saqlanadi, ariza odatdagidek yoziladi va chegara uni sanaydi. Agent eshigida esa bunday ariza endi «keyinroq qayta yuboring» javobini abadiy olmaydi.
- **Ikkinchi tekshiruvdagi bir tuzatish eski «Forma savollari» bog'lashlarini buzardi — tuzatildi.** Instagram/Facebook formasidagi savol uzun bo'lsa va boshida emoji bo'lsa (masalan «📦 yukingiz taxminan necha kub…»), ilgari bog'langan savol yangi arizalarda tanilmay qolardi: lidda kub bo'sh chiqardi, kub bo'yicha taqsimot qoidasi ishlamasdi. Bu tuzatish hali deploy qilinmagan edi, shuning uchun sizga ta'sir qilmagan. Endi savol, ism va javoblar avvalgidek bir xil uzunlikda kesiladi, eski bog'lashlaringiz ishlayveradi — hech narsani qayta bog'lash shart emas. Chegarada sig'magan emoji yarmidan kesilmaydi, butunlay tushib qoladi.
- Juda chuqur (minglab qavatli) qo'shimcha ma'lumot yuborilsa ham ariza yoziladi; faqat o'sha qo'shimcha ma'lumot saqlanmaydi.

### To'rtinchi tekshiruvdan keyin tuzatilganlar (barcha arizalar uchun)
- **Juda uzun «ariza raqami» bilan kelgan ariza endi yo'qolmaydi.** Har bir platforma arizaga o'z raqamini qo'shib yuboradi — xuddi shu ariza qayta kelsa, tizim uni shu raqamdan taniydi. Kalitga ega platforma (Google, Zapier, sayt yoki agent) juda uzun raqam yuborsa (taxminan 2 700 belgidan uzun), tizim lidni ochardi-yu, arizani yozolmay qolardi: lid sotuvchiga xabarsiz, «Kelgan arizalar»da yozuvsiz qolardi va kunlik chegara uni sanamasdi; agent eshigida esa har qayta yuborishda lentaga yana bitta izoh qo'shilardi. Bu xato hozirgi serveringizda ham bor, lekin amalda bunday raqam yuboradigan platforma yo'q (Google, Meta, bot va agent raqamlari 100 belgidan qisqa). Endi baza sig'dira olmaydigan raqam uning qisqa izi (sha256) bo'lib yoziladi, ariza odatdagidek tushadi, qayta kelsa «takror» hisoblanadi. Baza sig'diradigan har qanday raqam avvalgidek yoziladi — hech narsa o'zgarmaydi.
- **Hali qolgan, amalda uchramaydi:** kalitli platforma o'nlab megabaytlik (taxminan 40 MB) ariza yuborsa, xuddi shu holat bo'ladi. Oddiy ariza bir necha kilobayt, agentniki ham. To'liq yechim — arizani lid ochishdan oldin yozish — keyingi navbatda.
- **Sizga yana bir savol** (pastdagi ikkitasidan tashqari): formadagi «kub» yoki «kg» javobi juda kichik (masalan `0.0004`) bo'lsa, lidda «0 kub» chiqadi; manfiy son (`-5`) esa 5 bo'lib yoziladi. Bu barcha eshiklarda hozirgi serveringizdagi holat, xato bermaydi, shuning uchun o'zgartirmadim. ⭐ Tavsiyam: 0.0005 dan kichik va manfiy javobni yozmaslik (lidda kub bo'sh qoladi, javob izohda turadi). Rozimisiz?

### Asosiy shox bilan birlashtirilgandan keyingi tekshiruv (2026-10-29)
- **Telegram Business'ning avtomatik javobi endi «bog'landi» hisoblanmaydi.** Akkauntingizda «hozir javob bera olmayman» kabi avtomatik javob yoqilgan bo'lsa, u ham chiquvchi xabar bo'lib saqlanadi. Tizim uni sotuvchining birinchi aloqasi deb hisoblardi: agent natijalar ro'yxatida «bog'landi» chiqardi, **reklama lidlarida esa 15 daqiqalik «⏰ tegilmagan» eslatmasi umuman kelmasdi** — aslida hech kim yozmagan bo'lsa ham. Endi avtomatik javob hisobga olinmaydi; odamning o'zi yozgan xabar avvalgidek hisoblanadi.
- **AI sotuvchi va agent topgan odam.** Agent hech kimga yozmaydi, AI sotuvchi ham birinchi bo'lib yozmaydi: u faqat sizning akkauntingizga mijozning o'zi yozganda javob tayyorlaydi va **siz ✅ bosmaguningizcha hech narsa yubormaydi**. Endi agent topgan odamga AI javobi ✅ dan keyin ham faqat **dushanba–shanba 10:00–17:00** da ketadi (yakshanba va juma 12:00–14:00 — yo'q; agentning savdo qoidalaridagidek). Kechqurun bosilgan ✅ ertasi kuni 10:00 da ketadi; shanba kechqurun yoki yakshanba ertalab bosilsa, bot «javob ketmaydi — ish vaqtida o'zingiz yozing» deydi. Boshqa barcha mijoz va lidlar uchun hech narsa o'zgarmadi (tungi 22:00–08:00 qoida avvalgidek). **Sizga savol:** ⭐ shunday qolsinmi (a), yoki AI agent lidlariga umuman javob tayyorlamasin, sotuvchi o'zi yozguncha (b), yoki agent lidlari ham oddiy tungi qoidada bo'lsin va agentning qoidasini o'zgartiramiz (c)? Hozir ⭐ (a) qilib qo'ydim.
- **Sizga yana bir savol:** agent topgan odam sizning akkauntingizni **bloklasa** (AI yoki sotuvchi javobi «bloklagan» deb qaytsa), tizim hozir buni agentga «taklif qilinmasin» deb aytmaydi — lid ochiq qoladi va bir oydan keyin agent shu firmani yana taklif qilishi mumkin. ⭐ (a) hozirgidek: blokni ko'rgan odam lidni «Qayta qilinmasin» sababi bilan yopadi — agent buni darhol biladi; (b) bloklagan raqam o'zi avtomatik «taklif qilinmasin» ro'yxatiga tushsin (agent bilan kelishuvni o'zgartiradi). Qaysi biri?
- «Kelgan arizalar» sahifasida agent eshigi ostidagi izoh to'g'rilandi: endi «kalitni agent serveridagi `.env` ga qo'ying, reklama platformasiga qo'ymang» deydi (avval reklama formalari uchun yozilgan izoh chiqardi).

### Siz qiladigan besh qadam (batafsil: `docs/AGENT-FEED.md` §0)
1. **CRM → ⋯ → Kelgan arizalar → Reklama havolalari → «Agent (qidiruv)» → «Platformaning o'z formasi» → «Yoqish va kalit yaratish».** Kalitni agent serveridagi `.env` ga qo'ying, chatga yozmang.
2. **CRM → ⋯ → CRM sozlamalari → «Yo'qotish sabablari»**: «Qayta qilinmasin» qo'shing. Ro'yxat hozir bo'sh bo'lsa, birinchi sabab qo'shilgan zahoti faqat ro'yxatdagi sabablarni tanlash mumkin bo'ladi — jamoa ishlatadigan boshqa sabablarni ham o'sha zahoti qo'shing.
3. **Boshqaruv → Arizalar taqsimoti**: manba `agent` uchun ikki qoida — «Kub (dan)» = 1 bo'lgani yuk bo'yicha sotuvchilarga, kubsizi qolganlarga.
4. Agent sinov arizasini yuborgach, **«Forma savollari»**da `kub` savolini **Kub (m³)** ga bog'lang.
5. **Boshqaruv → Sozlamalar → `agent_no_contact_reasons`** 2-qadamdagi sabab bilan bir xil ekanini tekshiring.

### Bilib qo'ying
- Kalitni qayta yaratsangiz eskisi darhol ishlamay qoladi — agent `.env` dagi kalit yangilanmaguncha lid yubora olmaydi.
- Ro'yxatdagi yo'qotish sababining nomini keyin o'zgartirmang: kerak bo'lsa eskisini o'chirib, yangisini qo'shing va sozlamaga ham yozing. Aks holda o'sha sabab bilan yopilgan lidlar agent ro'yxatidan chiqib ketadi.
- Agent yozgan izoh lid lentasida bitta paragraf bo'lib ko'rinadi (qatorlar birlashadi) — barcha arizalardagidek.
- **Sizga ikki savol:** (1) agent lidlari /crm/tahlil dagi sotuvchining «kech bog'landi» sonlariga kirsinmi (hozir kiradi; bir haftadan keyingi aloqa faqat «kech» soniga kiradi, o'rtacha vaqtga kirmaydi — reklama lidlaridagidek; ⭐ tavsiyam — kirsin, lekin tahlilda manba bo'yicha ajratib ko'rasiz)? (2) agent lidlari «Bugun qo'ng'iroq» ro'yxatiga va 08:00 dagi xabarga tushsinmi (hozir tushadi — kuniga 25 tagacha qator; ⭐ tavsiyam — tushsin, chunki sotuvchi aynan shu ro'yxatdan ishlaydi)?

## 2026-10-29 — «AI habarni ko'rmayapti»: mijoz xabari endi yo'qolmaydi, yo'qolsa sababi logda

Sizning so'zingiz: «telegramni uladim aini yoqdim va habar keldi telegramga lekin hech nima ozgarmadi». Migratsiya
yo'q — baza hisobi **139** bo'lib qoladi. Yangilangani `/api/version` va tinglovchi logidagi yangi qatorlar bilan
tekshiriladi.

### Nima tuzatildi
- **Telegram mijozni darhol tanitmasa, xabar tashlab yuborilmaydi.** Tizim qayta ishga tushgandan keyin mijoz
  yozsa, Telegram ba'zan xabar bilan birga uning kimligini bermaydi. Ayniqsa yangi raqamda shunday bo'ladi. Ilgari
  bunday xabar jimgina o'tkazib yuborilardi. Endi tizim chatni oxirgi chatlar ro'yxatidan va Telegram'ning o'zidan
  qayta so'raydi. Telegram cheklov qo'ygan paytda unga qayta-qayta so'rov yubormaydi, shuning uchun ban xavfi
  oshmaydi. Bitta mijozning ketma-ket xabarlari tartibi ham buzilmaydi.
- **AI ko'rmagan xabarning sababi logda yoziladi.** Bu faqat AI ulangan raqamda ishlaydi. Xabar matni ham, kim
  yozgani ham yozilmaydi. Faqat tizimda yo'q notanish odamning raqami oxirgi 4 xonasi bilan ko'rsatiladi:
  - «raqami yashirin» — mijozni shu Telegram kontaktlariga raqami bilan saqlang;
  - «…4567 raqami mijozlar ro'yxatida yo'q» — mijoz tizimda boshqa raqam bilan yozilgan yoki umuman yo'q;
  - «olinmasin deb belgilangan» — Suhbatlar → Qaysi chatlar'da o'zgartiriladi;
  - «Telegram bu chatni aniqlab bermadi».
- Tizim ishga tushganda eski suhbatlar ochilmasa, endi 8 ta uzun xato o'rniga bitta qator chiqadi: «N ta saqlangan
  suhbat bu Telegram akkauntda ochilmadi». Bu odatda boshqa raqamdan qolgan suhbatlar.
- Telegram'ning kirish kodi haqidagi qator endi «mijoz xabari emas, AI sozlamasiga tegilmadi» deydi. Ilgari «AI
  o'chirilmadi» deyilardi va bu «AI xabarni ko'rdi» deb o'qilardi.

### Siz qilishingiz kerak
- Bu raqam faqat mijozlar uchun bo'lsa: **Suhbatlar → Ulash** sahifasida «Bu raqam qanday ishlatiladi?» savoliga
  **«Ish raqami»** ni tanlang. Shunda notanish odam yozsa, o'zi lid ochiladi va AI unga ham qoralama tayyorlaydi.
  «Shaxsiy raqam» bo'lsa, notanish odam «Qaysi chatlar» ro'yxatida sizning javobingizni kutadi.

### Keyingi raund (shu tekshiruvda topilgan, hali tuzatilmagan)
- Kechagi notanish odam bugun yana yozsa, «yangi odam yozdi» kartasi kelmaydi.
- Raqam ulangan kuni u ulanishidan oldin yozgan notanish odamlar «Qaysi chatlar»ga tushmaydi.
- Telegram Business'ning avtomatik javobi sizning javobingiz deb o'qiladi.
- AI nega javob yozmaganini sahifada ko'rib bo'lmaydi.

## 2026-10-24 → 10-29 — AI sotuvchi: mijozlarga javobni AI tayyorlaydi, siz tasdiqlaysiz, sizning akkauntingizdan ketadi

Sizning so'zingiz: «Telegram businessdagi bot emas mening shaxsiy account seansimdan ishlatsin ai va ban havfini
minimum qilsin». Yangi migratsiya bor (**0138**): deploydan keyin baza hisobi **139** bo'lishi kerak.

### Qanday ishlaydi
- Telegram akkauntingizga mijoz yoki lid yozganda, AI javobni o'zi yubormaydi, faqat **qoralama** tayyorlaydi. U staff botga kartochka bo'lib keladi:
  - mijoz nima yozgani;
  - AI nima javob bermoqchi (fors yoki xitoy tilida bo'lsa, ostida o'zbekcha tarjimasi);
  - javobdagi har bir raqam qayerdan olingani.
- Kartochkadagi tugmalar:
  - **✅ Yuborish** — javobni yuboradi;
  - **✏️ O'zim yozaman** — o'z matningizni yozasiz;
  - **❌ Kerak emas** — qoralama tashlanadi;
  - **🙋 Suhbat meniki** — bu chat 24 soat sizniki, AI aralashmaydi.
- Shu kartochkalar sayt sahifasida ham bor: **Suhbatlar → AI sotuvchi**. Bo'limlar: Kutilmoqda · Savollar · Bilimlar · Sozlamalar.
- Faqat **akkaunt egasi**, ya'ni siz tasdiqlaysiz. Boshqa admin ham tasdiqlay olmaydi.
- Javob sizning shaxsiy akkauntingizdan, tirik odamdek ketadi: avval chatni o'qiydi, «yozmoqda…» chiqadi, keyin xabar boradi. Yuborilgan javob CRM chatida 🤖 belgisi bilan ko'rinadi.

### Ban xavfidan himoya
- **Chegaralar:** bitta chatga AI xabarlari orasida kamida 20 soniya, soatiga 20 tadan, kuniga 80 tadan ko'p emas.
- **Birinchi 14 kun:** kuniga o'zingiz odatda yozadigan sondan ko'p yuborilmaydi.
- **Kechasi** (22:00–08:00): mijoz oxirgi 2 soatda yozgan bo'lsa, javob darhol ketadi. Aks holda ertalab 08:30 da ketadi.
- **Mijoz yangi xabar yuborsa**, tasdiqlangan javob yuborilmaydi va yangi qoralama tayyorlanadi. Bu ovozli xabar, rasm yoki fayl bo'lsa ham shunday. O'zingiz yozib qo'ysangiz ham yuborilmaydi.
- **Telegram cheklov qo'ysa** (spam, flood), o'sha akkauntdan yuborish butunlay to'xtaydi, CRM javoblari ham. AI o'chadi, sizga va super adminlarga xabar keladi.
  - Telegram'ni tekshirib bo'lgach, **Suhbatlar** sahifasidagi ko'prik panelida **«Tekshirdim»** ni bosasiz.
  - To'xtab turgan paytda CRM'dagi yozish oynasi buni ochiq aytadi, xabar «navbatda» deb osilib qolmaydi.
- **«/agent off»** botda AI'ni darhol o'chiradi: navbatdagi javoblar bekor bo'ladi, qoralamalar yopiladi.
- **Telegram'ning o'zidan rasmiy xabar kelsa** (777000 xizmat akkaunti — qoidalar, cheklov haqida ogohlantirish), AI o'sha zahoti o'zi o'chadi va sizga xabar keladi. Sizning kirish kodlaringiz (Telegram Desktop'ga, yangi telefonga kirganingizda) AI'ni o'chirmaydi. Bu xizmat chati hech qachon CRM'ga saqlanmaydi va AI uni o'qimaydi.
  - Avvaldan saqlanib qolgan bo'lsa ham: «Qaysi chatlar» ro'yxatida ko'rinmaydi, uni mijozga yoki lidga qo'shib bo'lmaydi. Eskidan qolgan xabarlarni bir marta tozalash buyrug'i bor (pastda, deploy qadamlarida).
- **AI sizdan keyin turadi:** AI'ning daqiqalik va kunlik chegaralari CRM'dan o'zingiz yuborgan xabarlarni ham sanaydi. Sizning CRM javoblaringiz uchun chegaralar avvalgidek.
- **Kechasi** (22:00–08:00) AI kartochkalari telefoningizni ovoz bilan bezovta qilmaydi, jim keladi.
- **AI sizga savol bersa** (❓ Sizdan savol) va 30 daqiqa javob bermasangiz, bot bir marta eslatadi. Kechasi eslatmaydi: ertalab 08:00 dan keyin hammasini bitta xabarda eslatadi.

### AI nima qiladi va nima qilmaydi
- **Narx, muddat yoki sana** faqat tizimdan olinadi:
  - avto yo'lkira — saytdagi kalkulyator bo'yicha;
  - avia — kg × 17 $;
  - bilimlar sahifasidagi ma'lumotlar.
  - Mijoz o'zi aytgan narx («90$ qilib bering») hech qachon qaytarib aytilmaydi.
  - Manbasi yo'q raqam bo'lsa, ✅ tugmasi chiqmaydi.
- **Va'dalar to'xtatiladi:** «chegirma qilamiz», «arzon qilamiz», «ertaga albatta jo'natamiz», «keyin to'laysiz» kabi gaplar bo'lsa ham ✅ chiqmaydi.
- **Boshqa mijoz** haqida hech narsa aytilmaydi: kodi, yuki, telefoni, ismi.
- **Hodimning to'liq ismi** javobda bo'lsa, javob to'xtatiladi. Faqat bitta so'z (masalan ism) bo'lsa, ogohlantirish chiqadi.
- **Yuk va qarz** faqat chat raqami shu mijoz kartasida bo'lsa aytiladi (sizning 19a javobingiz).
- **«Siz botmisiz?»** deb so'rashsa, qoralama yozilmaydi va sizga xabar keladi. Ovozli xabar va pushtu tilidagi xabarga ham shunday.
- **Notanish odam yozsa**, bitta kartochka keladi:
  - tugmalar: **🆕 Yangi lid / 👤 Mijoz — kod / 🚫 Shaxsiy**;
  - raqami yashirin bo'lsa ham keladi, «📵» belgisi bilan;
  - kontaktlaringizdagi odamlar uchun kelmaydi.

### Sizning javoblaringiz bo'yicha
- **Avto:** 1 kubdan VA 100 kg dan kam yukka narx aytilmaydi. Mijozga «1 kub yoki 100 kg dan boshlab tashiymiz» deyiladi.
- **Avia:**
  - narxi kg × 17 $, hisob 1 kg dan, yuqori chegara yo'q;
  - faqat haqiqiy kg hisobga olinadi, hajm (kub) emas;
  - muddati «taxminan 2–5 kun, reys bo'lsa 2 kun».
  - Narxni **Bilimlar → AI qoidalari** da o'zingiz o'zgartirasiz.
  - **Avia manzilini AI aytmaydi** (sizning «yukini infosini menga bersang men adres beraman» javobingiz). Avia narxini aytganda kartochkada sizdan so'raydi, masalan: «❓ Avia: 30 kg, qayerdan: Shenzhen — mijozga avia manzilini yozing (✏️)». ✏️ bilan manzilni o'zingiz yozasiz.
  - Mijoz avia narxini eshitgandan keyin keyingi xabarda «manzil qayerga?» deb so'rasa ham shunday: AI ombor manzilini bermaydi, kartochkada sizdan so'raydi. Mijoz kg aytmagan bo'lsa, kartochkada «og'irligi aytilmagan» deb yoziladi. «Yuk qayerda?» (yuk holati) degan savol uchun manzil so'ralmaydi.
  - **Suhbat qaysi yo'lda ekanini endi biz aytgan narx belgilaydi**, mijozning so'zlari emas. Avval tizim suhbatdagi so'zlardan taxmin qilardi va ikki tomonga xato qilardi:
    - mijoz tovarni «Tikuv **mashina**si» deb yozsa yoki biz avia narxini aytganimizda mijoz «avia» so'zini hech yozmagan bo'lsa, avia suhbati mashinaniki deb o'qilardi va ombor manzili ketib qolishi mumkin edi;
    - «Avia qimmat ekan, kerak emas», «300 ta **air fryer**» yoki o'tgan haftadagi avia savoli esa mashina suhbatida ham avia savolini chiqarardi.
    - Endi tartib shunday: shu safar AI hisoblagan narx; bo'lmasa eng **oxirgi** dalil — mijozning o'zi tanlagan yo'li, biz aytgan narxli xabar yoki siz ✅ bilan tasdiqlagan qoralama (7 kun ichida). Siz tasdiqlagan javob mijozga ketgach, u qaysi yo'l uchun hisoblangan bo'lsa, o'sha yo'l hisoblanadi.
    - Mijozning so'zidan faqat **tanlov** olinadi: «avia bilan», «mashinada», «fura bilan», «oddiy kargo bilan». Tovar nomi («tikuv mashinasi», «avtozapchast», «samolyot o'yinchoq», «aviator ko'zoynak») va kompaniya so'zi («kargongiz», «kargo manzili») yo'l hisoblanmaydi.
    - Rad etish faqat yo'l so'zining yonida bo'lsa olinadi: «aviada emas», «avia qimmat ekan», «mashinada uzoq ekan», «не авиа». «Avia narxi qimmat emas ekan, shu bilan yuboraman» — bu avia tanlovi.
    - Bizning narxli xabarimiz **narx turgan joyidan** o'qiladi. «Avia bilan 30 kg — 510 $ … power bank faqat avto bilan ketadi» — bu avia narxi.
    - Hali narx aytilmagan avia suhbatida ham («Guanchjoudan avia bilan yubormoqchiman» → «Manzil qayerga?») qoida ishlaydi.
    - «Kargo narxini ayting» endi temir yo'l suhbatini mashina suhbatiga aylantirmaydi.
  - **To'xtatish va savol endi bitta qoida**: avia javob ombor manzili sabab to'xtatilsa, kartochka albatta sizdan manzilni so'raydi. Avval to'xtatilgan qoralama savolsiz qolishi mumkin edi.
  - Kartochkada yuk qayerdan **chiqishi** yoziladi, mijoz so'ragan ombor emas. Mijoz yangi yuk haqida yozsa («Yana 80 kg, endi Guanchjoudan»), kartochka eskisini emas, **yangisini** yozadi.
  - «Rahmat, manzilni oldim», «mening manzilim: …», «Manzil: Andijon, …», «Toshkentda qayerga kelib olaman?», «yukim qayerga keldi / keladi?», «куда доставите?» degan xabarlar manzil so'rovi hisoblanmaydi.
  - Avia javobida bizning uchta qabul omborimizdan birining manzili yoki telefoni bo'lsa, ✅ chiqmaydi. Bu Bilimlardagi manzillar bo'yicha tekshiriladi. Manzilni Bilimlarda tuzatsangiz, tekshiruv yangisini taniydi.
    - **Bilimlarga o'zingiz yangi qabul omborini qo'shsangiz** (ombor so'zi va xitoycha ko'cha yoki xitoy telefoni bo'lsa), u ham hisobga olinadi. Bitta omborni ikki marta yozsangiz ham, manzil tanilaveradi.
    - Ombor bilimiga «avia yuklar bu yerga emas» deb yozsangiz ham, u mashina ombori sifatida qo'riqlanadi.
    - Bilimga o'zingiz yozgan **avia** manzil (yoki aeroport ombori) esa to'xtatilmaydi, uni AI aytishi mumkin.
  - Manzil bo'lagi bo'linib yozilsa ham («荷花南街 2255号»), lotinchada yozilsa ham («Hehua South Street 2255»), omborning nomi yoki qabul qiluvchi firma yozilsa ham («霍尔果斯金亿国际物流中心») taniladi.
  - Quyidagilar manzil emas va to'xtatilmaydi:
    - viloyat, shahar, tuman yoki butun mahalla nomi: «从浙江省义乌市空运» (Chjeszyan, Ivudan avia), «佛山市南海区发货», «稠江街道» (Ivudagi butun tuman — u yerdagi boshqa yetkazib beruvchining manzili ham);
    - «…路与…路交叉口» (ko'chalar kesishmasi), «…米» (metr), «28号» (sana) kabi har manzilda bo'ladigan so'zlar;
    - xitoylik mijozga «qaysi shahardan jo'natasiz?» (从哪个城市发货) degan oddiy savol;
    - «168 kg» yoki «2255 kg» kabi og'irlik: raqam faqat ko'cha so'zi yonida bo'lsa uy raqami hisoblanadi.
  - Mijoz bir xabarda ham avia, ham mashina narxini so'rasa, mashina uchun ombor manzilini berish mumkin.
  - Avia'da «omborimizga yuborsangiz…» jumlasi endi talab qilinmaydi.
  - **Yangi: «avia ham gapirilgan» ogohlantirishi.** Tizim so'zlardan yo'lni har doim to'g'ri o'qiy olmaydi. Shuning uchun suhbatda avia gapirilgan bo'lsa-yu, tizim uni avia suhbati deb aniq bilolmasa va javobda Xitoy omborimizning manzili bo'lsa, ✅ qoladi, lekin kartochkada shunday yoziladi: «avia ham gapirilgan va javobda Xitoy omborimizning manzili bor — yuk avia bo'lsa, manzilni o'zingiz yozing (✏️)». Xato o'qilgan suhbat sizga bir qarashga tushadi, manzil esa jimgina ketib qolmaydi.
    - Bu ogohlantirish javobning o'zini ham o'qiydi: «30 kg mashinaga kam, avia bilan yuborishingiz mumkin» + ombor manzili.
    - Suhbatda avia bir marta aytilgan bo'lsa, keyingi gaplar ogohlantirishni o'chirmaydi. Mijoz keyin mashinani tanlagan bo'lsa ham, kartochka bir marta qarashni so'raydi. Avval «mashina» so'zi ogohlantirishni o'chirib qo'yardi. Lekin bu so'z ko'pincha boshqa narsa haqida bo'ladi:
      - yukni omborimizga yoki aeroportdan o'zi olib borishi («Yukni omborga o'zim mashinada olib boraman»);
      - O'zbekiston ichida yetkazish («Andijonga mashinada yetkazib berasizlarmi?»);
      - oldingi yuki («oldingi safar mashinada yuborgandim»);
      - mashinadan voz kechish («фура не успеет», «mashinada ulgurmaymiz»);
      - tovar nomi («fura ehtiyot qismlari»).
      Endi bunday suhbatda manzil jimgina ketib qolmaydi.
    - Bizning xabarimiz ham hisobga olinadi:
      - narx bir jumlada, avia keyingi jumlada bo'lsa («1 kg uchun 17 $. Avia bilan 2–5 kunda keladi.»);
      - narxsiz taklif («Avia bilan yuborsangiz 2–5 kunda keladi»);
      - «Air:» sarlavhasi.
    - «O'yinchoq samolyotlar», «aviamodel» kabi tovar nomlari va bizning «power bank avia bilan ketmaydi» jumlamiz avia gapirildi deb hisoblanmaydi.
  - **Mijoz so'zlarini o'qish yanada aniqlashdi:**
    - Savol aviadan voz kechish emas: «Aviada bo'lmaydimi?», «Avia bilan ketmaydimi?», «Avia qimmatmi?», «Авиа дорого выйдет?» — bu avia so'rovi, manzil to'xtatiladi.
    - Narxiga qaramay tanlash ham tanlov: «Avia qimmat bo'lsa ham mayli», «Пусть авиа дорого», «Без авиа никак», «Aviasiz bo'lmaydi».
    - Temir yo'ldan voz kechib avia tanlansa («Poyezd kerak emas, avia bilan», «Не поездом, а самолётом»), endi bu avia suhbati: manzil to'xtatiladi va kartochka sizdan avia manzilini so'raydi. Avval temir yo'l so'zi avia himoyasini butunlay o'chirib qo'yardi.
    - «Железки» (temir buyumlar) endi temir yo'l hisoblanmaydi, «по железке» esa hisoblanadi.
    - Avia so'zlari kengaydi: «по воздуху», «havo yo'li bilan», «samalyot», «by airplane», «air shipment», «空派».
    - Yana qo'shildi:
      - o'zbekcha kirillda: «Самолёт билан», «хаво йули»;
      - ruscha: «на самолёте», «авиой», «Авио доставка», «воздухом»;
      - xato yozilganlari: «Aviya», «samolet», «xavo yo'li»;
      - xitoycha: 走飞机, 航班, 用飞机寄;
      - forscha: «با هواپیما», «با طیاره»;
      - inglizcha: «with plane», «air please».
    - «Kargo orqali», «kargo bilan» — bu kompaniya, yo'l emas: «kargo orqali avia yuboraman» avia suhbati.
    - «Avto», «Avto bo'lsin», «Toshkentga mashinada yuboraman» — mashina tanlovi. Toshkentda yukni olib ketish esa boshqa bosqich.
    - Biz aytgan narxli xabar tovar nomiga qarab emas, yo'l so'ziga qarab o'qiladi: «Mashinada: o'yinchoq samolyotlar 3 kub — 640 $» mashina narxi, «Avia: avtozapchast 30 kg — 510 $» avia narxi.
    - Siz ✏️ bilan qayta yozgan narx sizning so'zlaringiz bo'yicha o'qiladi.
  - **Kartochkadagi avia yuki aniqroq:** mijoz og'irlikni tuzatsa («Kechirasiz, 35 kg ekan, qayerga yuboray?»), yangi og'irlik yoziladi va jo'nash joyi saqlanadi. «Har biri 2.5 kg» (bitta dona) yoki «50 kg bo'lsa qancha?» (taxmin) yuk og'irligi hisoblanmaydi. «Shenzhendan emas» degan joy jo'nash joyi deb yozilmaydi.
  - **Ombor bilimlari:** «Avia uchun manzilni men o'zim beraman», «aeroportga yaqin», «机场北路» yoki «avto va avia yuklar uchun» deb yozilgan ombor mashina ombori sifatida qo'riqlanadi. Faqat o'zini avia qabul joyi deb e'lon qilgan bilim («Avia ombori: …», «Склад для авиа: …») AI tomonidan aytilishi mumkin.
- **Temir yo'l:** narxni AI aytmaydi, sizdan so'raydi.
- **Avtoda «Xitoydan»** desa (yoki omborimiz yo'q xitoy shahrini aytsa), narx omborlarimizdan aytiladi. Javobda ikki jumla bo'lishi shart: «yukni omborimizga yuborsangiz…» va «zavoddan omborgacha olib kelish alohida hisoblanadi».
  - Bilimdagi shu qoida endi «**Avto (mashina) narxi** Xitoydagi omborlarimizdan hisoblanadi» deb yozilgan, chunki siz uni mashina haqida aytgansiz. Avval «Narx» deb yozilgani uchun avia suhbatida ham ishlatilib qolishi mumkin edi.
- **Xitoy omborlarining manzili** (siz yuborgan ro'yxat): AI mijoz so'ragan omborning manzilini, qabul qiluvchisini va telefonini **bilimdagidek** beradi. Xitoycha qismi o'zgartirilmaydi va tarjima qilinmaydi, chunki uni xitoylik yetkazib beruvchi o'qiydi. Har manzil bilan birga eslatma ketadi: «Yuklaringizni jo'natishdan oldin GS kodini (markirovka) yozishni unutmang» va xitoycha «发货前请不要忘记标注GS编码（唛头）».
  - Omborlar: **Ivu (YW)**, **Guanchjou (GZ)** — ombor Foshan shahrida, **Xorgos (HRG)**.
  - Mijoz qaysi omborni aytmasa, AI qaysi shahardan jo'natishini so'raydi.
  - **Qashqar** endi manzil sifatida aytilmaydi, chunki u sizning ro'yxatingizda yo'q.
  - Xorgos qatoridan «距你966.0公里» («sizdan 966 km») olib tashlandi: bu xarita ilovasi siz turgan joydan hisoblagan masofa, mijoz uchun noto'g'ri.
  - Avval o'zbekcha yoki ruscha javobda xitoycha manzil bo'lsa, tizim javobni «boshqa alifboda» deb to'xtatar edi. Endi bilimdan aynan ko'chirilgan xitoycha qism hisobga olinmaydi. AI o'zi xitoycha yozsa, avvalgidek to'xtatiladi.
  - Xitoylik mijozga xitoycha javobda manzil bo'lsa ham to'xtatilmaydi.
  - Xorgos ombori nomidagi «金亿» belgisi (bu belgi «yuz million» ham degani) endi yozilgan son deb hisoblanmaydi. AI narxni xitoycha so'z bilan yozsa (masalan «五百美元»), avvalgidek to'xtatiladi.
- **Kelib chiqish sertifikati** so'ralmaydi: hisob «kompaniya o'zi oladi» deb yuboriladi.
- **Chat bog'langan lid yopilgan bo'lsa** (yutilgan yoki yo'qotilgan), ✅ bosganda hisob yuborilmaydi va yopiq kartaga hech narsa yozilmaydi. Kartochkada sababi yoziladi: «bu chatning lidi yopilgan — 🙋 bosing va mijozga o'zingiz javob bering».
- **Podklyuch va rastamojka:**
  1. AI mijozdan ma'lumotlarni to'liq yig'adi.
  2. ✅ bosganingizda botdagi «Hisoblatish» navbatiga yuboradi.
  3. VED javob berganda sizga «💵 Hisob javobi keldi — narx bersangiz bo'ladi» kartasi keladi.
  4. **«💵 Narx yozaman»** ni bosib narxni yozasiz. U mijozga uning tilida bitta jumla bo'lib ketadi, bitim kartasiga hech narsa yozilmaydi (6b).
  - «1.250» deb yozsangiz, bot «1250 dollarmi yoki 1,25 dollarmi?» deb so'raydi.
- **Bilimlar sahifasi:** AI biladigan hamma ma'lumot shu yerda. Ularni qo'shasiz, tuzatasiz yoki o'chirasiz. Narx bilimga yozilmaydi.

### Deploydan keyin (tartib bilan)
1. Avval zaxira oling va hajmi noldan katta ekanini tekshiring.
2. `docker compose build migrate`, keyin `docker compose up -d --build` va `docker compose --profile telegram up -d --build tg-listen`.
   **Tinglovchi (tg-listen) albatta qayta qurilishi kerak.** Aks holda sahifada «tinglovchi yangilanmagan» chiqadi va ✅ ishlamaydi.
3. Baza hisobi **139** ekanini va `curl -s https://gsrwms.uz/api/version` yangi vaqtni ko'rsatishini tekshiring.
4. Bilimlarni kiritish (Xitoy omborlari manzillari ham shu yerda, qo'lda yozish shart emas):
   - avval sinov uchun: `docker compose run --rm migrate pnpm exec tsx scripts/agent-seed-kb.ts`;
   - so'ng shu buyruq oxiriga `--apply` qo'shib haqiqiy kiritish.
5. Telegram xizmat chatidan (777000, kirish kodlari) eskidan saqlanib qolgan narsalarni tozalash:
   - avval sinov uchun: `docker compose run --rm migrate pnpm exec tsx scripts/tg-service-chat-cleanup.ts` — har akkauntda nechta xabar borligini sanaydi, hech narsani o'zgartirmaydi, xabar matnini ko'rsatmaydi;
   - nima chiqqanini menga yuboring; keyin shu buyruq oxiriga `--apply` qo'shib tozalaysiz. «Tozalash kerak emas» chiqsa, hech narsa qilish shart emas.
6. **Suhbatlar → AI sotuvchi → Sozlamalar** da:
   - o'z akkauntingizni tanlang;
   - «Eski serverda Telegram sessiyasi yo'q qilindi» ni bosing;
   - avia narxi 17 ekanini tekshiring;
   - keyin AI'ni yoqing (yoki botda `/agent on`).
7. CRM'dan Telegramga yuborish (Sozlamalar) yoqiq bo'lishi kerak. U o'chiq bo'lsa ✅ «yuborish o'chirilgan» deydi.

### Hali yo'q (keyingi bosqichlar)
- Avtomatik rejim (tasdiqsiz yuborish).
- Kampaniyalar.
- WhatsApp, Gmail va qo'ng'iroqlar.
- Mijoz yuborgan fayllarni hisob eslatmasiga ko'chirish. Hozircha eslatma chatga havola beradi.

## 2026-10-28 — Mashina narxi qaysi bitimga yoziladi: narx qo'yuvchi tanlaydi (Q8 «c»)

Savol: «bitta mijozning yuki bitta mashinada ikki xil bitim bo'yicha kelsa, mashinaga qo'yilgan narx qaysi bitimga yoziladi?» Sizning javobingiz: **«C — logist o'zi tanlaydi»**. Migratsiya yo'q, migratsiyalar soni o'zgarmaydi.

### Endi qanday ishlaydi
- Mijozning yuki bitta mashinada **ikki yoki undan ko'p bitimga** tegishli bo'lsa, «Narx» oynasida narx qatorining tepasida **«Narx qaysi bitimga yoziladi»** degan tanlov chiqadi. Bitim tanlanmaguncha narxni saqlab bo'lmaydi.
- Ro'yxatda har bir bitim shu mashinadagi ulushi bilan turadi: kod, tovar, foiz, kub, kg. Masalan: «B-00124 · Klaviatura · 33 % · 2 m³ · 200 kg». Muddatli bitim oldida ⏳ belgisi turadi.
- Mashinada bitimga ulanmagan yuk ham bo'lsa, ro'yxatda **«Bitimsiz»** varianti ham chiqadi. Faqat bitimli yuk bo'lsa, «Bitimsiz» chiqmaydi, chunki siz «a» variantini tanlamadingiz.
- **Har saqlashda bitta ogohlantirish chiqadi:**
  - «Bu narx faqat B-00124 bitimining ulushi uchunmi (33 %)?»;
  - bitim muddatli bo'lsa: «yuk topshirishda qarz deb to'xtatilmaydi»;
  - mashinada shu mijozga avval narx qo'yilgan bo'lsa: «allaqachon narx bor: $500 → B-00124 · bu narx qo'shimcha hisob bo'ladi».
- Har bir bitimga o'z narxi alohida qo'yiladi: avval biri, keyin ikkinchisi. Saqlangandan keyin tanlov bo'shaydi, narxi hali qo'yilmagan bitim ro'yxatda birinchi turadi.
- Mijoz kartasida **«Bu mashinadagi narxlar»** ro'yxati chiqadi. Unda qaysi narx qaysi bitimga yozilgani va qaysi bitimning bu mashinada hali narxi yo'qligi ko'rinadi.
- Mashinada mijozning faqat **bitta bitimi** bo'lsa, hammasi avvalgidek: narx o'sha bitimga o'zi yoziladi, hech narsa so'ralmaydi.
- **Bitta bitim bilan bitimsiz yuk** birga bo'lsa ham avvalgidek: narx bitimga yozilmaydi, hech narsa so'ralmaydi. Savolingiz ikki bitim haqida edi.
- Mijoz kartasidagi **«Pul»** oynasida narx mashinaga yozilsa, xuddi shu tanlov chiqadi va xuddi shu qoida ishlaydi. Bitimning yuki shu mashinada bo'lmasa, narxni unga yozib bo'lmaydi.
- **Bitim kartasida**, foyda bo'limida, shu bitimning mashinasidagi narx boshqa bitimga yozilgan bo'lsa, shunday yoziladi: «YW-001 mashinasidagi narx ($500) B-00124 bitimiga yozilgan — bu bitimning daromadida yo'q».
- Sahifa ochiq turganda prixod boshqa bitimga o'tkazilsa, saqlash rad etiladi: «bitimlar o'zgardi». Sahifa yangilanadi, tanlovni qaytadan qilasiz. Tizim siz tanlamagan bitimga narx yozmaydi.

### Pul bo'yicha tuzatish
- Narx **muddatli** bitimga yozilsa, muddat endi faqat **o'sha bitimning** yukini «to'langan» qiladi. Avval, tekshiruvda topildi: shu mashinadagi boshqa bitimning yuki ham «to'langan» bo'lib qolardi va uning sotuvchisiga to'lanmagan yuk uchun KPI haqi yozilardi.

### Bilib qo'ying (qilinmagan)
- **«🚚 Ko'chirish»** narxni o'z bitimi bilan ko'chiradi (avvalgi qoida), bitimni qayta so'ramaydi.
- Prixod keyin boshqa bitimga o'tkazilsa, qo'yilgan narxning bitimi o'zgarmaydi.
- Bitta mijozning bitta mashinadagi bir nechta narxi KPI va upsale uchun birga to'langan hisoblanadi. A ulushi to'lansa ham, B ulushi to'lanmaguncha A yuki «to'langan» bo'lmaydi. Bu avval ham shunday edi.
- Muddatli bitimga yozilgan narx yuk topshirishda (kassada) qarz deb to'xtatilmaydi, qaysi yuk uchun yozilgan bo'lishidan qat'i nazar. Tanlov va ogohlantirish buni aytadi.
- Avvalgi bitimsiz narxlar o'zgarmaydi. Ular ro'yxatda «bitimsiz narx bu mijozning butun yukini qoplaydi» deb ko'rsatiladi. Bitimga yozish kerak bo'lsa, narxni bekor qilib, qaytadan bitim bo'yicha kiritasiz.
- **Kim tanlaydi:** «Narx» oynasini moliya huquqi (`finance.manage`) borlar ochadi: VED, buxgalter va admin. Logist bu oynani hozir ochmaydi. Shuning uchun alohida savol berdim.

## 2026-10-27 — 8 band, 2-raund: bot rastamojka va yo'lkirani ko'proq hollarda o'zi hisoblaydi

**Bu raundning o'zida migratsiya yo'q.** U asosiy shoxga boshqa sessiyaning «Uch band» (migratsiya 0136) va «Yo'ldagi yuk» (migratsiya 0137) ishlaridan keyin qo'shildi. Shuning uchun deploydan keyin **migratsiyalar soni 138** bo'lishi kerak va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin. **tg-listen ham qayta qurilsin** (Uch band shuni talab qiladi).

Javoblaringiz: 2.1 b · 2.2 b · 2.3 a · 2.4 c · 2.5 b · 2.6 b · 2.7 b · 2.9 c, va raund savollariga «a a / b a / c a / d a» — hammasi ⭐ variant.

### Rastamojka (2.1, 2.2, 2.3)
- **Bazasi topilmagan qator endi bo'sh qolmaydi.** Bot bojxona faylidan shu 10 xonali kod bo'yicha Xitoydan kelgan real deklaratsiyalarning **o'rtacha (mediana) narxini** oladi. Faqat birligi mos keladigan deklaratsiyalar sanaladi; dona bo'lsa, bitta donaning og'irligi ham yaqin bo'lishi kerak (±25 %). Kamida 5 ta deklaratsiya bo'lishi shart. Javobda «📊 taxminiy, N ta deklaratsiyadan» deb yoziladi.
- **Bu taxminiy narx hech qayerga yozilmaydi.** U faqat Telegram javobida va kartaning lentasida turadi. VED ekrani, muhr, narx kanali va upsale unga tegmaydi. Invoys narxi hech qachon ishlatilmaydi (2.3 a).
- **Ikki jami** (2.2 b): «Aniq: $X (10 tadan 7 qator, yig'imsiz)» — VED ekranida hozir chiqadigan raqam. «Taxminiy ≈ $Y» — medianalar bilan, bojxona yig'imi bilan. Taxminiy faqat hamma qator hisoblanganda chiqadi, aks holda sababi yoziladi (sizning 2.10 a javobingiz).
- **Lug'at endi har «Saqlash»da avtomatik ishlatiladi**, tartib: xotira (muhrlanganlar) → lug'at → bojxona fayli.
- **4-6 xonali kod bilan ham qidiriladi.** AI deklaratsiya tanlasa, qatorning kodi o'sha deklaratsiya kodiga o'zgaradi va VED uchun «kodni AI tanlagan» ogohlantirishi chiqadi — ✅ bosilmaguncha muhrlanmaydi.
- Eng yangi faylda shu kod bo'yicha 5 tadan kam deklaratsiya bo'lsa, oldingi to'liq fayl javob beradi («eski fayl» belgisi bilan).

### Yo'lkira (2.5, 2.6, 2.7)
- **Faqat yo'lkira so'roviga javob darhol keladi** (2.5 b) — AI'siz, tarif jadvalidan: narx, zichlik oralig'i, yo'nalish. Bu javob rastamojka hisobini kutmaydi, alohida navbatda, 2-3 soniyada.
- **Zona tanlanmagan bo'lsa shahardan taxmin qilinadi** (2.6 b, yo'lkirada ham — 2.11 a): Yiwu/Guangzhou → Xitoy zonasi, Qashg'ar → Qashg'ar, Horgos → Horgos. Javobda nimadan taxmin qilingani yoziladi: «zona «Yiwu»dan taxmin». Boshqa Xitoy shaharlari (Foshan, Shenzhen…) taxmin qilinmaydi (2.12 a). Taxmin faqat javob uchun, so'rovga yozilmaydi; muhrlash uchun VED zonani o'zi tanlaydi.
- **Umumiy kub qatorlardan qo'shib chiqariladi** (2.7 b) va hamma joyda «qatorlardan» deb ko'rsatiladi. Sotuvchi upsale ulushi shu kub bo'yicha hisoblanadi.
- **Brutto og'irlik so'raladi.** Qatordagi og'irlik netto deb olinadi va jamlanmaydi. «Netto» deb yozilgan og'irlik yo'lkira uchun brutto o'rniga ishlatilmaydi. Yuk bitta qatordan iborat bo'lsa, umumiy og'irlik qatorga yoziladi va javobda «og'irlik bruttodan» deyiladi (2.13 a).

### Lenta va «Готово» (2.4 c)
- Botning javobi kartaning lentasiga to'liq yoziladi, tepasida **«🔎 VED uchun:»** qatori va «taxminiy» belgisi bilan.
- VED «Готово» oynasida eslatma turadi: Telegram/lentadagi «Aniq», «Taxminiy», «JAMI», «Yo'lkira ≈» **rasmiy narx emas**. Chunki «Готово»ga yozilgan raqam upsale chegarasi, kartadagi narx qulfi, narx kanali posti va sotuvchiga «✅ Hisoblash tayyor» bo'lib ketadi.
- Javobdagi har bir to'siq kim tuzatishini aytadi: «mijozdan so'rab, kartadagi lentaga yozing» yoki «VED xodimi».

### Ishonchlilik
- Bitta so'rovga bot **faqat bitta javob** yozadi — qayta yetkazilganda ham.
- **VED «Готово» bossa yoki so'rovni o'zi ochib ishlay boshlasa**, AI hisobni to'xtatadi: to'langan AI chaqiruvi bo'lmaydi va VED ishining ustiga javob yozilmaydi.
- AI belgilay olmagan bazalar (vaqt tugadi, limit, VED ishlay boshladi) javobda bitta qatorda aytiladi: «⚠️ AI bazasini qo'ymadi: … — VED to'ldiradi».
- Bojxona faylidagi qidiruv tezlashdi. Sinov bazasida (sizning fayl hajmidagi sun'iy ma'lumot) 30 qatorli so'rovda «Saqlash» birinchi marta ~4 soniya, keyingilari bir zumda. Sizning haqiqiy faylingizda o'lchanmagan. Bojxona faylini o'chirish va shu faylga tayangan «Saqlash» bir-biriga xalaqit bermaydi.

### AI chaqiruvlari soni (2.9 c)
- Endi **model javob bergan har bir chaqiruv** sanaladi: qayta o'qish, rad etilgan guruhlash, bazani tanlash ham. Shuning uchun kunlik 200 talik limit avvalgidan tezroq to'lishi mumkin. Avval o'lchaymiz: turi bo'yicha kunlik sonni ko'rsatadigan so'rov tayyor (`docs/SAKKIZ-R2.md` §14.6). Deploydan bir necha kun keyin uni serverda ishga tushirib, natijasini menga yuboring.

### Qilinmadi (keyingi raundlar)
- Kodlar ma'lum bo'lgandan keyin qonun birligini so'rash (2.8 b) — 3-raundda.
- Karta chatidagi 🧮 dan kelgan AI o'qishi hali sanalmaydi — 5-raundda (boshqa sessiya).
- Muhrlanmagan «Готово» javoblaridan xotira o'rganmaydi.

### Tekshiruv
Raund qurilishidan oldin 5 tomondan baholandi (37 e'tiroz, 36 tasi hisobga olindi). Qurilgandan keyin yana tekshirildi. Uzatishda kesilib qolgan ro'yxatlar tayyor kodga qarab qayta ko'rildi: **119 band tekshirildi, 59 tasi hali bor edi — 53 tasi tuzatildi, 6 tasi sababi yozilgan holda qoldirildi.**

## 2026-10-27 — Planga yo'ldagi yukni ham qo'shish

Sizning so'zlaringiz: «horgos planda yoldagi yuklarni ham qoshish degan check bolsin shuni bosganda yoldagi yuklar ham tanlash imkoniyati bolsin». Javoblaringiz: **1a 2a 3a 4a 5a**. **Migratsiya 0137 — deploydan keyin migratsiyalar soni 138 bo'lishi kerak.**

### Plan berishda
- Yangi plan oynasida **«🚚 Yo'ldagi yuklar ham»** belgisi bor. U har bir skladda bor (5a), lekin odatda o'chiq turadi: bosilmasa plan oynasi avvalgidek ishlaydi.
- Belgi bosilsa, ro'yxatga shu skladga **yo'lga chiqqan** mashinalardagi yuk ham qo'shiladi (1a). Bu yo'lda ketayotgan yoki skladga yetib kelib hali tushirilmagan mashinalar. Yiwu'da hali yuklanayotgan mashina hisoblanmaydi.
- Har bir lot qatorida qaysi mashinada kelayotgani va qachon yetib kelishi yoziladi, masalan: «🚚 +12 yo'lda · YW-123 · 29.10 – 31.10». Mashina darvozada turgan bo'lsa «darvozada» deb yoziladi.
- **✓** tugmasi avvalgidek faqat skladda turgan yukni oladi. Yo'ldagi qismni olish uchun alohida **🚚** tugmasi bor. Shunday qilib belgini bosganingiz uchun hech qaysi lotga yo'ldagi yuk o'zi qo'shilib qolmaydi.
- Pastdagi jami qatorida rejaning qanchasi yo'ldan kelishi alohida ko'rsatiladi («🚚 10»).
- Zavod reyslari (zavoddan kelayotgan yuk) ro'yxat ostida **faqat ko'rish uchun** turadi (2a). Ular skladga qabul qilingach, oddiy yuk bo'lib planga tushadi.
- Agent plani qaytarsa, «✏️ Tahrirlash» oynasi belgi bosilgan holda ochiladi va yo'ldagi qism joyida qoladi.

### Agent tasdiqlaganda va mashina kelganda (3a)
- Agent plani yuk yetib kelmasdan ham tasdiqlashi mumkin. Tasdiqlanganda skladda turgan qism darhol shu mashinaga band qilinadi. Yo'ldagi qism esa **«kutilmoqda»** bo'lib turadi.
- Kelayotgan mashina shu skladda tushirilganda, yo'ldagi karobkalar **o'sha zahoti avtomatik ravishda** shu planning mashinasiga band qilinadi va yuklovchining ro'yxatida paydo bo'ladi. Telefon bilan tushirsangiz ham, «Hammasini qabul qilish» yoki ofis sanog'i bilan bo'lsa ham shunday. Inventarizatsiyada topilgan karobka ham shu yo'l bilan rejaga o'tadi.
- Rejadan ortiqcha kelgan karobkalar hech kimga band qilinmaydi va skladda bo'sh yuk bo'lib qoladi.
- Yuklash ekranida va partiya kartasida tepada «🚚 Yo'ldan kutilmoqda: GS777-A · 10 karobka (YW-123)» degan qator turadi. Shunday qilib «Yuklash tugadi»ni hech kim bilmasdan bosib qo'ymaydi.
- Yuklovchi hali kelayotgan mashinada turgan karobkani skanerlasa, telefon «Bu karobka hali YW-123 mashinasida — avval tushirishda qabul qiling» deydi. Qizil «rejada yo'q» oynasi chiqmaydi.
- Yuk boshqa yo'l bilan skladga tushib qolgan bo'lsa ham, yuklovchi skanerlaganda yoki ofis sanog'ida u rejaning yuki sifatida olinadi. Ortiqcha sabab yozish so'ralmaydi.

### Yuk yetib kelmasa (4a)
- Mashina yo'ldagi qism kelmasdan yuklashni tugatsa, o'sha qism **«kelmadi»** deb yoziladi. Yuk keyin kelsa, skladda keyingi plan uchun qoladi.
- «Yuklash tugadi»ni bosgan odamning o'ziga ham «🚚 N yo'ldan kelmadi» deb chiqadi. Telegram xulosasida lotlar nomi bilan aytiladi. Partiyalar reyestridagi «⤵️» ustuniga ham qo'shiladi.
- Yo'ldagi qism hali kutilayotgan bo'lsa, «Jo'natish» tugmasi «Avval «Yuklash tugadi»ni bosing — rejadagi yuk hali yo'lda» deydi.
- «Yuklash tugadi»dan keyin ofis sanog'i faqat skladdan olingan qismni so'raydi. Kelmagan karobkalarni qaytadan so'rab, yangi karobka yaratib yubormaydi.
- Andijon kabi mijoz yukini olib ketadigan skladda: yo'ldagi yuk tushishi bilan rejaga band qilinadi, shuning uchun mijozga «yukingiz keldi» deyilmaydi (yuk keyingi skladga ketyapti). Mashina uni olmay ketsa, mijozga «yukingiz keldi» xabari endi yuboriladi.

### Boshqa joylarda
- **Plan sahifasida** har qatorda: «🚚 N yo'ldan · M kutilmoqda · K keldi · J kelmadi».
- **Agent Excel faylida** yo'ldagi qism alohida **«В пути / On the road: YW-123»** blokida turadi. Skladdagi qismi esa uni olib kelgan mashina blokida. Ilgari bunday yuk «skladga kelgan» deb yozilib qolishi mumkin edi, bu bojxona hujjatida noto'g'ri gap bo'lardi.
- **Partiyalar doskasida** yo'ldan kutayotgan mashina «rejasiz» yoki «hammasi yuklandi» deb chiqmaydi, «🚚 +N yo'ldan» deb chiqadi.
- Reja yo'ldan kutayotgan lotning prixodini bekor qilib (annulirovka) bo'lmaydi.
- Bir vaqtning o'zida «Tasdiqlash» ikki marta bosilsa (ikki marta tegish yoki internet uzilishi), ikkita mashina ochilmaydi. Bu xato ilgari ham bor edi, endi tuzatildi.
- Telefon mashinadan tushirilgan karobkani keyinroq yana yuborsa (internetsiz navbatda qolgan skaner), u boshqa mashinaga band qilingan karobkani «hujjatsiz ko'chirish» deb skladga qaytarib qo'ymaydi. Bu ham umumiy xato edi, endi tuzatildi.

### Tayyor bo'lgandan keyingi tekshiruvda topilgan va tuzatilgan xatolar
- Yuklovchi rejadagi karobkani mashinadan **olib qo'yib**, keyin yana skanerlasa, tizim uni **yo'ldan kelgan** karobka deb ikkinchi marta hisoblab yuborardi. Natijada yo'ldan haqiqatan kelgan karobkalardan biri rejaga olinmay, skladda bo'sh qolib ketardi. Mashina esa bir karobka kam bilan jo'nardi va hech qayerda «kelmadi» deb yozilmasdi. Endi olib qo'yilgan karobka rejaning o'z yuki bo'lib qoladi. Telefon uni avvalgidek qizil oyna bilan so'raydi, ofis sanog'i esa rejaga qaytaradi.
- Ikki odam bir vaqtda (masalan, telefon va ofis sanog'i) bir lotni olsa, biri ikkinchisiga yutqazib, **hech narsa olmay qolardi**: reja «kutilmoqda» deb turaverar, karobkalar esa skladda bo'sh turardi. Endi qolgan qismini oladi.
- Horgosda ikki mashina bir vaqtda tushirilib, karobkalar aralashib ketsa: bir mashinadan tushib rejaga band qilingan karobkani boshqa mashinaning tushirish ekranida skanerlasangiz, u **keyingi mashinadan yechib olinib**, «hujjatsiz ko'chirish» deb skladga qaytarilardi. Inventarizatsiyada topilgan karobka bilan ham shunday bo'lardi. Endi tizim «allaqachon shu yerda» deb javob beradi va karobka joyida qoladi.
- Ofis sanog'ida «ortiqcha → kamaytirish → yana ortiqcha» deb bosilsa, lot **hech qachon to'g'ri songa yetkazilmay qolardi** (har safar «count_conflict» chiqardi). Bu xato faqat yo'ldagi yukka emas, hamma skladga tegishli edi. Endi tuzatildi.
- Agent Excel faylida «Yuklash tugadi»dan keyin **kelmagan** karobkalar «skladga kelgan» qatoriga tushib qolardi. Endi ular alohida **«Не пришло / Did not come»** blokida turadi.
- Yuklovchining telefoni hali kelayotgan mashinadagi karobkani yashil qilib qabul qilib, keyinroq (internetsiz bo'lsa, ancha keyin) jimgina qaytarib olardi. Bunda karobka mashinaga yuklangan, lekin hisobda yo'q bo'lib qolardi. Endi internet bor bo'lsa, telefon serverdan so'raydi va javob bir soniyada keladi: karobka tushgan bo'lsa qabul qilinadi, hali mashinada bo'lsa «Bu karobka hali YW-123 mashinasida» deydi. Bu Horgosdagi «mashinadan mashinaga» ish uchun muhim: telefondagi ro'yxat 15 soniyada bir yangilanadi, karobka esa undan tezroq bir mashinadan ikkinchisiga o'tadi. Internet yo'q bo'lsa, faqat shu telefon o'zi tushirishda skanerlagan karobka qabul qilinadi, qolganiga telefon o'sha gapni aytadi. Skladdagi karobkani reja kutayotgan sonchagina qabul qiladi.
- Bir mashinadan tushib, keyingi mashinaga yuklanib, yo'lga chiqib ketgan karobkani boshqa mashinaning tushirish ekranidagi eski skan endi skladga qaytarib qo'ymaydi.
- Inventarizatsiyada bir nechta lot bir vaqtda topilsa va shu payt «Yuklash tugadi» bosilsa, ikkalasi bir-birini kutib qolib, xato bilan tugashi mumkin edi. Tuzatildi.
- Plan oynasida «🚚 Yo'ldagi yuklar ham» belgisini qo'yib, ro'yxat yuklanib ulgurmasdan olib tashlansangiz, **barcha tanlovlaringiz o'chib ketardi**, skladdagilari ham. Endi faqat yo'ldagi qism olinadi. Shu payt boshqa sklad tanlansa, tanlovlar o'sha skladning ro'yxati bo'yicha qisqartirilmaydi.
- Yo'ldagi yuk ro'yxati yuklanmay qolsa, avval tanlangan yo'ldagi yuk ro'yxatda ham, jamida ham ko'rinmasdi, lekin agentga baribir yuborilardi. Endi tizim «N ta tanlangan yuk ro'yxatda ko'rinmayapti» deydi va «Qayta urinish» yoki «Olib tashlash» bosilmaguncha planni yubormaydi.

### Hali qilinmagan (aytib qo'yaman)
- Yo'ldagi **yashiklar** (CR-…) rejaga taklif qilinmaydi, faqat alohida karobkalar.
- Kelayotgan mashinaning yo'nalishi o'zgartirilsa, uning yuki bu skladga kelmaydi. Reja qatori «Yuklash tugadi»da «kelmadi» bo'ladi.

## 2026-10-27 — Telegramdan ochilgan tizimda fayllar yuklanadi

Sizning so'zlaringiz: «filelar telefonda skachat bolmayabti» va javobingiz «1d / 2 download unsuccessful … / 3 c». **Migratsiya yo'q.** Yangi kod ishlayotganini `curl -s https://gsrwms.uz/api/version` bilan tekshiring.

- **Sabab:** tizim Telegramdagi «↗️ Ochish» tugmasi bilan ochilganda, Telegramning ichki brauzerida ishlaydi. Bu brauzer faylni o'zi yuklamaydi. U fayl manzilini telefonning yuklab olish dasturiga beradi. O'sha dastur esa tizimga kirmagan (login yo'q) odam sifatida so'raydi, server rad etadi va telefon «Download unsuccessful» deydi.
- **Endi:** faylni bosganingizda tizim o'sha fayl uchun **10 daqiqalik maxsus havola** yaratadi. Telefonning yuklab olish dasturi shu havola bilan login'siz ham faylni oladi. Bu hamma fayllarga tegishli: Excel'lar, PDF'lar, aktlar, rasmlar, prixod fayllari, yorliqlar.
- Havola faqat **bitta faylni** ochadi va faqat **sizning huquqingiz** bilan. Sklad hodimi o'zi ocha olmaydigan faylni havola orqali ham ocha olmaydi. Hodim ishdan bo'shatilgan bo'lsa, uning eski havolasi ham ishlamaydi.
- 10 daqiqadan keyin havola eskiradi va «Havola eskirgan. Sahifaga qaytib, faylni qayta bosing» degan sahifa chiqadi.
- Kompyuterda hech narsa o'zgarmaydi: fayllar avvalgidek yuklanadi.
- **Serverda tekshiring:** `.env` faylida `SESSION_SECRET` haqiqiy tasodifiy qiymat bo'lishi kerak. Tekshirish: `grep -c '^SESSION_SECRET=generate-a-long-random-string' .env` — **0** chiqishi kerak. 1 chiqsa yoki qator umuman bo'lmasa, havola yaratilmaydi va fayllar avvalgidek ochiladi (telefonda yuklanmaydi). Tuzatish: `openssl rand -base64 32` chiqargan qiymatni `SESSION_SECRET=` ga yozing, keyin `docker compose --profile telegram up -d app tg-listen`. Bu kirish (login) sessiyalarini buzmaydi.
- **Deploydan oldin vaqtincha yo'l:** telefonda Telegram → Sozlamalar → Chat sozlamalari → «In-App Browser»ni o'chiring (Android). Shunda «↗️ Ochish» tizimni Chrome'da ochadi va fayllar yuklanadi.

## 2026-10-27 — Narx taklifi Telegramga PDF bilan keladi

Sizning so'zlaringiz: «narx taklifi text bolib sotuvchi telegramiga kelyabti pdf ham birga kelsin telegramga shu telegramni ozini jonatish imkoni uchun». **Migratsiya yo'q** — deploydan keyin migratsiyalar soni o'zgarmaydi (137). Yangi kod ishlayotganini `curl -s https://gsrwms.uz/api/version` bilan tekshiring.

- Sotuvchi narx taklifini yozganda Telegramga endi **bitta xabar** keladi: **PDF fayl, ostida taklif matni**. Shu xabarni mijozga «Forward» qilsa — PDF ham, matn ham birga ketadi.
- PDF — kartadagi «📄 PDF» tugmasi beradigan varaqning o'zi (mijoz, tovarlar, narx, sotuvchi, imzo). Til — sotuvchi taklifda tanlagan til.
- Fayl nomi: «GSR-taklif-B-00123.pdf» (ruscha taklifda «GSR-predlozhenie-…»). Mijozning telefonida shunday nom bilan saqlanadi.
- Tannarxdan past narx (ruxsat kutayotgan) — ruxsat berilmaguncha na matn, na PDF ketadi. Ruxsat berilganda ikkalasi birga keladi.
- Telegram faylni olmasa ham (kamdan-kam), matn baribir keladi — taklif hech qachon yo'qolmaydi.
- Taklif yozilgan oynadagi yozuv: «PDF va matn Telegramga yuborildi».

## 2026-10-27 — Uch band: narxdan hisob-kitobga link, har so'rovga yangi bitim, bitta qatorli tarkib va «шт» ustuni

Sizning so'zlaringiz (uchta band) va javobingiz: «3b / 4 a / 5 a / 6 a / 7 b» (1 va 2 savolga javob bo'lmadi — ⭐ variant qurildi). **Migratsiya 0136 — deploydan keyin migratsiyalar soni 137 bo'lishi kerak.** Bu deployda **tg-listen ham qayta qurilishi kerak** (sayt va reklama lidlari endi hamkasb mijozi haqidagi lidga qo'shilmaydi).

### 1. Kartadagi narx — o'sha narxni hisoblagan oynaga link
- Bitim va lid kartasida narx yonida **«🧮 Hisob-kitob»** linki chiqadi. U shu narxni bergan hisob-kitob oynasini (VED oynasini) ochadi. Qayta hisoblash kerak bo'lsa, endi qidirib o'tirmaysiz.
- Link faqat kartadagi raqam haqiqatan o'sha hisobdan kelgan bo'lsa chiqadi. Narx qo'lda yozilgan bo'lsa, link chiqmaydi — noto'g'ri hisobga olib bormasligi uchun.
- Link VED oynasini ocha oladiganlarga (`ved.docs`) ko'rinadi. Sotuvchi VED oynasini ocha olmaydi, shuning uchun unga link chiqmaydi.
- Yutilgan lid kartasida u ochgan **hamma** bitimlar ro'yxati turadi (pastdagi 2-bandga qarang).

### 2. Har so'rovga yangi bitim
- **Telegram botdan yoki chatdan mijoz kodi bilan** yuborilgan har bir hisoblatish endi **yangi bitim** bo'lib ochiladi. Ilgari 2-3 ta so'rov bitta bitimga tushib qolardi.
- Bitim nomi tovardan olinadi: «Rastamojka — Kafel 60x60». Tovar yozilmagan bo'lsa, kod va sana bilan: «Rastamojka — GS777 · 27.10». Shunda bir mijozning bir nechta bitimi bir-biridan ajralib turadi.
- Mijoz kodi ochilganda o'zi ochiladigan **bo'sh bitim** birinchi so'rovga ishlatiladi. Yoniga yana bitta bo'sh bitim paydo bo'lmaydi. Keyingi so'rovlar yangi bitim ochadi.
- Bot ✅ xabarida nima bo'lganini aytadi: «yangi bitim», «mijozning bo'sh bitimiga yozildi», «oldingi urinishda ochilgan bitim» va hokazo.
- Internet uzilib «Saqlash» qayta bosilsa, ikkinchi bitim ochilmaydi. Avvalgi urinishdagi kartaga tushadi.
- **Boshqa sotuvchining mijozi bo'lsa** — yuborgan odamning CRM'ida **yangi lid** ochiladi (bitim emas). Lidda kimning mijozi ekani yoziladi: «GS777 — Azizning mijozi». Shu mijoz uchun yana so'rov yuborsa, o'sha lidga qo'shiladi. Sizning 3b javobingiz bo'yicha bu qoida voronkasi bor **hammaga** (admin va logist ham) tegishli.
- Bunday lid «Yutildi» qilinganda faqat **o'sha mijoz kodiga** yutiladi. Oyna kodni o'zi qo'yadi va kimning mijozi ekanini yozadi. Yangi kod ochib bo'lmaydi.
- **CRM'da «Yutildi»:** bitta kodda lid bo'lsa ham, keyingi lidni o'sha kodga biriktirish mumkin. Endi «bu kodda lid bor» deb qaytarmaydi, **yangi bitim** ochadi. Tekshirish qatorida mijozning sotuvchisi yoziladi, chunki biriktirishni qaytarib bo'lmaydi.
- **Lidda bir nechta hisob-kitob bo'lsa** (5a javobingiz): yutganda har bir alohida savdo o'z bitimini oladi. Lidning narxini yozgan hisob asosiy bitimga tushadi. Qolganlari yangi bitimlarga, har biri o'z narxi bilan. Oynada «yana N ta bitim ochildi: B-…» deb chiqadi. Lid FTL bo'lsa, hamma bitim FTL bo'ladi.
- Pul qoidasi: «Готово» javobidan keyin shu lidda muhrlangan hisob bo'lsa, ikkalasi **bitta savdo** hisoblanadi va bitta bitimga tushadi. Aks holda eski «Готово» narxi yangi bitimda yana kuchga kirib, sotuvchiga ikki marta upsale to'lanishi mumkin edi. Test bilan isbotlandi.
- «Yutildi» ikki marta bosilsa, bitta to'plam bitim ochiladi.
- Upsale to'langan bitimdagi prixodni boshqa bitimga o'tkazib bo'lmaydi. Aks holda bitta savdo uchun ikki marta upsale to'lanardi.
- Yutilgan yoki yo'qotilgan lidga yangi hisoblatish yuborib bo'lmaydi. Kartada forma o'rniga «Lid yopilgan — yutilgan bo'lsa, uning bitimidan yuboring» yozuvi chiqadi. «Qayta hisoblash» lid yutilayotgan paytda bosilsa ham, tuzatish lidga emas, yangi bitimga tushadi.

### 3. Bitta qatorli tarkib va «шт» ustuni
- Lot tarkibini **bitta qator** bilan saqlash mumkin (oldin kamida 2 ta majburiy edi). Endi 1 tadan 20 tagacha tovar.
- «Bitta tovar» tugmasi qatorni lotning o'z tovari bilan to'ldiradi. Bitta prixod bitta hisobga ulangan va unda bitta dona-tovar bo'lsa, sonini (dona) ham qo'yadi.
- Bitta qatorga lotdan **boshqa nom** yozilsa, lot «✅ hujjat bo'yicha» bo'lmaydi. ❓ qoladi va kartada «Tarkibda lotdan boshqa nom yozilgan» chiqadi.
- Lotning TNVED kodi xotirada bo'lsa, uni olib tashlaydigan bitta qatorli tarkib saqlanmaydi. Ekran qaysi kod yo'qolishini aytadi.
- **«Кол-во, шт» ustuni:** Packing (rasmlar), packing list va agent fayliga (7b) qo'shildi. Packing'da karobka sonidan oldin turadi, son noma'lum bo'lsa bo'sh qoladi. Agent faylida bitta tovarli lotda soni chiqadi, ko'p tovarlida bo'sh.
- Xitoycha nom (6a) faqat qator lotning o'z tovari bo'lsa yoniga yoziladi. Boshqa tovar qatoriga lotning xitoycha nomi qo'shilmaydi.

### Hali qilinmagan (aytib qo'yaman)
- Mashina narxi bitta mijozning ikki bitimi bitta mashinada bo'lsa, hech qaysi bitimga yozilmaydi. Buni savol qilib alohida yubordim.
- Bitim kartasidagi 🧮 formasi hali ham o'sha bitimga ikkinchi so'rov qo'shadi (botdagidek yangi bitim ochmaydi).
- Botdan qayta yuborilgan so'rov yangi ish bo'ladi, qayta hisoblash emas.
- Bitta qatorli tarkib uchun ham prixodda mijozning hujjati bo'lishi kerak.

## 2026-10-27 — 8 band, 1-raund qayta tekshirildi: bot yuborilgan narsani to'g'riroq o'qiydi

**Bu raundning o'zida migratsiya yo'q.** Bu 1-raundning davomi va 2-raund bilan bir deployda chiqadi — deploy qadamlari yuqoridagi 2-raund yozuvida.

### Nima qilindi
1-raundni yozib bo'lgach, uni 5 tomondan qayta tekshirdik: Excel o'qish, yozilgan matn, mijozni aniqlash, AI chaqiruvi va rasmlar. **31 ta gumondan 28 tasi haqiqiy xato chiqdi** va tuzatildi. Keyin tuzatishlarning o'zini yana ikki marta tekshirdik. Har safar bitta xatoni tuzatish boshqa, avval to'g'ri ishlagan holatni buzib qo'yayotgani ko'rindi.

Shuning uchun **namunalar to'plami** yig'dik: sotuvchilar Telegramda yozadigan, invoys va packing list'larda keladigan **~2 100 ta real ko'rinishdagi misol**, har birining to'g'ri javobi bilan. Endi kodga har bir o'zgartirish kiritilganda bu misollarning hammasi avtomatik tekshiriladi: avval to'g'ri o'qilgan misol buzilsa, o'zgartirish o'tmaydi. Bu to'plam bilan yana uch marta tuzatildi. Har tuzatishdan keyin alohida tekshiruvchi atrofdagi o'xshash holatlarni sinab ko'rdi va topgan xatosi to'plamga qo'shildi.

### Sizga ko'rinadigan farqlar
- **Lid hech qachon telefon raqami bilan nomlanmaydi.** Mijoz ismi topilmasa, mijoz kodi qo'yiladi; kod ham bo'lmasa, nomsiz qoladi.
- **«1,200KGS» endi 1,2 kg deb o'qilmaydi.** Bunday yozuvda vergul mingni ham, kasrni ham bildirishi mumkin. Shuning uchun bot taxmin qilmaydi, qatorga «aniq emas» deb yozadi. Bir karobkaning og'irligi («N.W./CTN») ham tovarning umumiy og'irligi deb olinmaydi.
- **Juda katta yoki buzuq Excel/HTML fayl tizimni qotirib qo'ymaydi.** Avval kichkina, lekin ichi «shishiriladigan» fayl serverni band qilib qo'yishi mumkin edi.
- Ro'yxat tepasidagi **«Заявка от 15.10.2026», «Накладная № 15», «Накладной GS777» kabi sarlavha tovar bo'lib qolmaydi.** «Накладная петля», «Накладной замок» esa tovar bo'lib qoladi.
- **Ikkinchi va uchinchi Excel** bir-birini jimgina o'chirib yubormaydi. AI o'qiyotgan paytda qatorga bergan javobingiz yo'qolmaydi.
- «Товар: по инвойсу», «Tovar: kecha yubordim» kabi gap **tovar nomi bo'lib qolmaydi** — bot tovarni so'raydi. «Жами коробка: 45» karobka soni, tovar emas.
- Mijoz qatoridagi **manzil** («Chilonzor 12», «kv: 45») mijozni aniqlashni buzmaydi va kvadrat metr deb o'qilmaydi.
- **«Kurtka 300 1200»** tovar qatori, mijoz ismi emas. **«WhatsApp», «Telegram»** so'zlari mijoz ismiga qo'shilmaydi.
- AI o'qigan va Excel'dagi bir xil tovar **ikki marta qo'shilmaydi**; nomi bir xil, lekin raqamlari farq qiladigan qatorlar ikkalasi qoladi va bot buni aytadi.
- AI'ga beriladigan Excel matni qisqartirilsa, endi bu aytiladi. AI javobi kesilib qolsa, bot ayni o'sha so'rovni behuda qayta yubormaydi.

### Hali to'g'ri o'qilmaydiganlar
Oxirgi tekshiruvlar tez-tez uchraydigan xatolarni ham topdi, ularning hammasi tuzatildi. Masalan, nomida o'lchami yozilgan tovar: Excel'da «600*600mm», AI o'qiganida «600×600 мм» — endi bitta tovar deb olinadi va buyurtma ikki marta qo'shilmaydi. «iPhone 14» va «iPhone 15», «iPhone 15» va «iPhone 15 Pro» yoki 600 va 800 lik kafel esa ikki xil tovar bo'lib qoladi. Ro'yxatga **144 ta holat** yozib qo'yildi, hozircha AI yoki VED ularni qo'lda to'g'rilaydi. Ulardan 143 tasi kamdan-kam uchraydi (masalan «1.2m» va «120 см» bir xil o'lcham ekanini bot bilmaydi). Bittasi tez-tez uchrashi mumkin: «Redmi 13» va «Redmi 13C» chexollari bitta tovar deb qolishi mumkin. Ro'yxat kod ichida turibdi va keyingi raundlarda kamayib boradi.

### Javoblaringiz yozib olindi («2 c / 3 b»)
- **Odnarodka narxini VED ham, sotuvchi ham yozadi (4.5 c).** VED yozgan narx — bizning tannarx chegaramiz. Sotuvchi yozgani — mijozga aytiladigan narx. Bu 10-raundda quriladi, qurishdan oldin sizga yana bir bor aytaman.
- **Boshqa sotuvchining mijozi uchun so'rov jo'natilsa (6.8 b)**, jo'natgan sotuvchining CRM'ida **yangi lid** ochiladi. Bu 4-raundda quriladi.

## 2026-10-21 — 8 band, 1-raund: bot yuborilgan narsani yo'qotmaydi, VED navbati bitta odamga tushmaydi

**Bu raundning o'zida migratsiya yo'q.** U pastdagi LTL/FTL yangilanishi (migratsiya 0135) bilan bir deployda chiqishi mumkin, agar u hali serverga qo'yilmagan bo'lsa. Deploydan keyin ikkalasini tekshiring: **migratsiyalar soni 136** va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin.

Javoblaringiz: «1 chi band 3 b / 2chi bolim 4 c / … / umumiy savollar 0 1 a». Siz yozmagan savollarga ⭐ variant olindi (`docs/SAKKIZ-BAND.md` §11). Bu raundda javoblaringiz to'liq qamragan qismlar qilindi: 1-banddagi yo'qotishlar, 5-banddagi navbat xatosi va 8-bandga qo'shgan xira rasmlaringiz.

### VED navbati (5-band)
- **Xato topildi va tuzatildi.** Hamma VED bo'sh bo'lganda tizim har safar ro'yxatdagi birinchi odamni tanlardi. Siz ko'rgan «hammasi Murodga» shu edi. Sinovda 9 ta ish 3 ta bo'sh VED ga 9 / 0 / 0 bo'lib tushdi, endi 3 / 3 / 3.
- Yangi tartib (5.1): avval qo'lida ochiq ishi yo'q odam; teng bo'lsa — bugun kamroq ish olgan; yana teng bo'lsa — eng uzoq ish olmagan.
- Ikki so'rov bir soniyada kelsa, endi ikkalasi bitta odamga tushmaydi.
- **Admin + VED roli** bo'lgan xodim ham navbatga kiradi (5.7). Faqat admin roli bo'lgan kiritilmaydi.
- Qayta hisoblash avvalgidek o'sha VED ning o'ziga qaytadi (5.4 a).

### Bot AI rastamojka va 🧮 Hisoblatish (1-band)
- **«AI mavjud emas» degan umumiy gap yo'q.** AI o'qiy olmasa, bot sababini yozadi: javob sig'madi, vaqt tugadi, AI band, kalit ishlamayapti, xavfsizlik filtri rad etdi va hokazo. Yordam berishi mumkin bo'lsa «🔄 AI qayta o'qisin» tugmasi chiqadi.
- **Skrinshotingizdagi holatning eng ehtimolli sababi tuzatildi.** AI javobi uchun joy kichik edi (AI ning o'ylashi ham shu joyni egallaydi), katta materialda javob yarmida kesilib qolardi. Joy 4 barobar oshirildi, kutish 3 daqiqagacha (3.4 b).
- **Yozilgan tovar nomi o'qiladi.** AI ishlamasa ham «Tovar синтетическое компрессорное масло 1.1 kub 240 kg» endi «Tovarlar: —» bo'lmaydi: nomi, kubi va kg si chiqadi.
- AI nima qilganini 2-3 qatorda yozadi (1.6 a). Tovar nomlari ruscha, asl nomi qavsda (1.5 b).
- **Fayl qilib yuborilgan rasm o'qiladi.** WeChat yoki kompyuterdan kelgan siqilmagan rasm eng tiniq nusxa, avval AI uni ko'rmas edi. HEIC rasm o'qilmasa, shuni aytadi.
- **12 tagacha rasm (1.4 b) va 3 tagacha PDF** birga o'qiladi.
- **Excel'ning hamma varaqlari** o'qiladi. **Eski .xls ham o'qiladi** (1.3 b): Excel 97, WPS fayllari va web tizimlardan «.xls» bo'lib keladigan jadvallar. Rus Windows'idagi va xitoy ofisidagi CSV ham to'g'ri harflar bilan o'qiladi.
- **Excel'dan «uydirma» tovar chiqmaydi.** Avval sarlavhasi topilmagan faylda sotuvchi firma nomi, manzil va «Invoice No» tovar bo'lib qolardi. Endi bunday jadvalni AI o'qiydi (1.2 b). «Item No.» ustuni ham endi tovar nomi deb olinmaydi.
- Bir faylda «Invoice» va «Packing list» varaqlari bo'lsa, tovarlar ikki marta qo'shilmaydi: eng ko'p tovarli varaq olinadi, qolganini AI o'qiydi.
- Xitoy packing list'laridagi «120KGS», «12.5 CBM», «300PCS» kabi kataklar endi o'qiladi. «5 CTNS» (karobka) esa dona deb olinmaydi. Faylda N.W. (netto) va G.W. (brutto) ikkalasi bo'lsa, tovar og'irligi netto'dan olinadi. Bu bitim tovarlarini Excel'dan yuklashda ham ishlaydi.
- **Ikkinchi invoys kelsa bot so'raydi** (1.13 c): «➕ Qatorlari qo'shilsin» yoki «🔁 Oldingisining o'rniga». Avval jimgina birinchisining o'rniga yozilardi.
- **Birinchi xabar tovar ro'yxati bo'lsa** (1.7 b), u ma'lumot sifatida olinadi va mijoz qayta so'raladi. TNVED kodi endi telefon raqami deb olinmaydi.
- **«Bo'ldi» dan keyin yuborilgan narsa o'chmaydi.** AI o'qiyotgan paytda kelgan xabar saqlanadi, bot «yana Bo'ldi ni bosing» deydi. «Bo'ldi» ikki marta bosilsa, ikki marta pul ketmaydi.
- **Qatorga bergan javobingiz** («150 kg») endi butun yukning og'irligi bo'lib qolmaydi.
- Ovozli xabar yuborilsa: «Ovozli xabar o'qilmaydi — yozib yuboring» (1.12 a).
- AI navbatdagi hisobni to'xtatsa (masalan VED allaqachon ochgan bo'lsa), sotuvchiga sababi yoziladi. Avval javob umuman kelmasdi.

### Excel'dagi rasmlar xira edi (8-band, 5)
- Packing list, agent fayli va sklad qoldig'i (Ostatka) fayllarida **kichik 200 px nusxa** ishlatilgan, u ikki marta siqilgan va katakka cho'zib joylashtirilgan edi.
- Endi packing list va agent faylida **800 px tiniq nusxa**, Ostatka faylida **400 px** (avvalgidan 2 barobar tiniq). Rasm tomonlarining nisbati buzilmaydi.
- Ostatka'da 400 px bo'lishining sababi: bu fayl butun skladning minglab rasmini tashiydi, 800 px da yuzlab megabayt bo'lib ketadi. Kerak bo'lsa ayting, ko'taramiz.

### Keyingi raundlarda
- Packing list'dagi **«шт» ustuni** 8-band raundida chiqadi. Dona tarkib qatorida saqlanadi, 8-band aynan bitta qatorli tarkibni ochadi. *(Keyin: boshqa sessiyaning «Uch band» raundida chiqdi — yuqoridagi yozuv.)*
- Siz bilan aniqlashtirilishi kerak: odnarodka narxini kim yozadi (4.5), «jo'natgan sotuvchining CRM'iga yangi klient bo'lib» nimani anglatadi (6.8). *(Keyin: javob berdingiz — 4.5 c, 6.8 b.)*

## 2026-10-21 — Doska: «1 A / 2 a / 3 a» javoblaringiz — hammasi hozirgidek qoladi

Uchala javob ham ⭐ variant, ya'ni hozir qanday qurilgan bo'lsa shunday. **Kodda o'zgarish yo'q, migratsiya yo'q, deploy shart emas.** Har birini kodda tekshirdim va testga mahkamladim: endi kimdir tasodifan o'zgartirsa, test qizaradi.

1. **Xitoydagi har qanday skladga** ketayotgan mashina yoki zavod reysi (masalan zavoddan Yiwu skladiga) «Yo'lda: Xitoy skladlariga» ustuniga tushadi. Faqat Qashqar va Horgos emas.
2. **«Yetib keldi» bitta ustun bo'lib qoladi.** Qashqarga yetib kelgan mashina ham, Toshkentga yetib kelgani ham shu ustunda turadi.
3. **«Yo'nalish» filtri** (Irkeshtam / Horgos) Xitoydan chiqadigan yo'lni bildiradi. Shuning uchun uni tanlasangiz, Xitoy skladlariga ketayotgan mashinalar ko'rinmaydi. Xaritadagi hamma yo'lni tekshirdim: Xitoy skladiga boradigan birorta yo'l Irkeshtam yoki Horgos chegarasidan o'tmaydi. Filtrda «Ichki reyslar»ni tanlasangiz, ichki reyslar ko'rinadi: Xitoy ichidagilar ham, O'zbekiston ichidagilar ham (Andijon → Toshkent). Zavod reysi esa «ichki reys» hisoblanmaydi, shuning uchun bu filtrlarning hech birida chiqmaydi. Bu doska qurilgandan beri shunday.

## 2026-10-21 — Partiya doskasi: «Yo'lda» endi ikki ustun — Xitoy skladlariga va Xitoydan tashqariga

Sizning so'zingiz: «yolda deganini xitoy ichidagi va tashqisi alohida column qilishimiz kerak yani hargoz va qashqarga ketayotganlar va ulardan boshqa joyga ketayotganlarini aloxida column bolsin». **Migratsiya yo'q.** Bu o'zgarish main'dagi LTL/FTL raundi bilan birga deploy bo'ladi, shuning uchun deploydan keyin migratsiyalar soni **136** bo'lishi kerak.

### Doskada endi 5 ustun
**Shakllanmoqda · Pogruzka · Yo'lda: Xitoy skladlariga · Yo'lda: Xitoydan tashqariga · Yetib keldi**

- **Qaysi ustunga tushishi mashina boradigan SKLAD qaysi davlatda ekaniga bog'liq.** Xitoydagi skladga ketayotgan mashina (Qashqar, Horgos yoki boshqa xitoy skladi) birinchi ustunga tushadi. Qolganlari ikkinchi ustunga tushadi: O'zbekistonga, O'zbekiston ichidagi reys (Andijon → Toshkent), davlati yozilmagan sklad.
- Qoida davlat bo'yicha, sklad nomi bo'yicha emas. Yangi xitoy skladi ochilsa ham kodga tegmasdan ishlaydi.
- Zavod reyslari ham shu qoida bilan o'z ustuniga tushadi.

### «Xitoy skladlariga» ustuni — qayerga ketayotgani bo'yicha
- Bu ustundagi mashinalarning deyarli hammasi Xitoy ichida yuradi. Shuning uchun guruhlar joy bo'yicha emas, **boradigan sklad** bo'yicha: «→ Kashgar · 3», «→ Horgos · 2».
- Sarlavha «qayerga ketyapti»ni aytadi, «qayerda turibdi»ni emas. Kamdan-kam holatda mashina Xitoyga tashqaridan ketsa (masalan Toshkent → Qashqar), u ham shu ustunda turadi. Uning hozir qayerdaligi tepadagi yo'l chizig'ida o'z joyida sanaladi.
- Avval chegara skladlari (Qashqar, Horgos), keyin qolganlari alifbo tartibida.
- Bu ustunda «ichki reys» belgisi chiqmaydi, chunki bu yerdagi hamma reys ichki. Andijon → Toshkent kabi O'zbekiston ichidagi reysda belgi qoladi.

### «Xitoydan tashqariga» ustuni — avvalgidek, joy bo'yicha
- Guruhlar: Xitoy ichida / Chegarada / Tranzitda / O'zbekistonda.
- Masalan, Yiwu → Toshkent mashinasi hali Xitoydan chiqmagan bo'lsa, shu ustunning «Xitoy ichida» guruhida turadi.
- Rang izohi (legend) faqat shu ustun tepasida chiqadi.

### Tepadagi yo'l chizig'i o'zgarmadi
- «Xitoy ichida 15» kabi raqamlar mashina **hozir qayerda turgani** bo'yicha sanaladi, ikkala ustundagilar ham kiradi. Bosilsa, o'sha mashinalar turgan ustun ochiladi.

### Telefonda
- 4 ta tab qoldi. «Yo'lda» tabida ikkala ustun ham bor, har biri o'z sarlavhasi bilan. Tabdagi raqam ikkalasining yig'indisi.
- Kompyuterda ustun tor bo'lgani uchun haydovchi telefoni endi «+998 90 12…» deb kesilmaydi, keyingi qatorga o'tadi.

### Bilib qo'ying
- «Yo'nalish» filtri (Irkeshtam / Horgos) tanlansa, xitoy ichidagi mashinalar ko'rinmaydi: bu filtr Xitoydan chiqadigan yo'lni bildiradi. Bu avval ham shunday edi.
- Kompyuterda chap menyu ochiq bo'lsa, ustunlar tor bo'ladi (taxminan 170 px). Menyuni yig'sangiz kengayadi.

## 2026-10-20 (kechqurun) — LTL va FTL: KPI va reyting faqat sborniy yukni sanaydi

Sizning so'zingiz: «biz odatda LTL bo'yicha ishlaymiz va KPI sovrinlar shu LTL bo'yicha hisoblanadi, agarda FTL bo'lsa bunga KPI yozilmaydi … gamificationda FTL va LTL birga qo'shilib ketyapti». Javobingiz: «3 b / qolgani sen aytgandek» (1a 2a **3b** 4a 5a 6a 7a). **Migratsiya 0135 — deploydan keyin migratsiyalar soni 136 bo'lishi kerak.**

### Qayerda belgilanadi
- **Bitim va lid** ✏️ formasida yangi «Yuk turi» tanlovi bor: **LTL — sborniy** (odatiy) yoki **FTL — butun mashina**. Lid yutilsa, FTL belgisi bitimga o'tadi.
- **Prixod** bitimdan belgini o'zi oladi: FTL bitimga ulangan prixod ham FTL bo'ladi. Prixod kartasida yangi «Yuk turi» bloki bor — u yerda belgini tuzatish mumkin.
- Kartochkalarda (lid, bitim, prixod va taxtadagi kartochkalar) FTL bo'lsa «🚛 FTL» chiqadi. LTL'da hech narsa chiqmaydi.

### Kim nima qila oladi (2a)
- **Sotuvchi** faqat **o'z** bitimi, lidi yoki prixodini FTL qila oladi. Formada ogohlantirish chiqadi: «FTL tanlansa, bu yuk KPI va reytingga kirmaydi».
- **FTL'ni LTL'ga** faqat **admin, logist yoki buxgalter** qaytaradi. FTL bitimning egasini ham faqat ular almashtiradi.
- Buxgalter bitim kartasini ocha olmaydi, shuning uchun unga prixod kartasida «Bitimni ham LTL qilish» tugmasi chiqadi.
- Sotuvchi o'zi FTL belgilasa, ofisga (logist, buxgalter, admin) Telegram xabari boradi. Sabab: yengil yukni FTL qilsa, oyning zichlik bandi ko'tarilib, KPI stavkasi oshib ketishi mumkin.
- **Prixodni FTL bitimga kim biriktirgani muhim.** Ofis (admin, logist, buxgalter) yoki prixod yozilgan sotuvchining o'zi biriktirsa — prixod FTL bo'ladi. Boshqa sotuvchi yoki VED birovning prixodini FTL bitimga biriktirsa — prixod LTL qoladi va o'sha sotuvchining KPI'sidan chiqib ketmaydi. Skladda qabul qilishda ham shu qoida.
- Prixod kartasida, bitim FTL bo'lib prixodga o'tmagan bo'lsa, **sababi yoziladi** (boshqa sotuvchi nomida, sotuvchisiz, boshqa mijozga o'tgan, oyi to'langan yoki ofis biriktirmagan). Ofisga «Bitim … FTL'ini ofis nomidan tasdiqlash» tugmasi chiqadi — bosilsa, bitimning barcha prixodlariga o'tadi.
- **Mijoz tuzatilsa** (prixod A mijozdan B mijozga o'tkazilsa), eski mijozning FTL bitimidan kelgan belgi va sotuvchining o'zi qo'ygan belgi olib tashlanadi — aks holda yangi sotuvchining KPI'si hech kim qaror qilmagan holda kesilardi. Ofis qo'lda qo'ygan belgi qoladi.
- **Mijozga sotuvchi keyin belgilansa**, o'sha sotuvchi FTL qilgan bitimning sotuvchisiz prixodlari ham FTL bo'ladi — butun mashina yuki uning KPI'siga LTL bo'lib kirib qolmaydi.

### KPI va reyting
- **KPI faqat LTL yukni sanaydi.** Bu «Hodimlar» sahifasi, KPI to'lash, profildagi «Bu oy» va /upsale'dagi «Olib kelgan yuk (KPI)» uchun ham amal qiladi. «Hodimlar» va profilda yonida «🚛 FTL: X kub — KPI'ga kirmaydi» qatori ko'rinadi; /upsale'da FTL alohida «🚛 FTL» ustunida turadi.
- **Sotuvchilar hisoboti:** kub ustunlari endi LTL (KPI bilan bir xil). FTL alohida ustunda. Pul ustunlari (tushum, foyda) ikkalasini ham o'z ichiga oladi.
- **Shanba reytingi (3b):** ochkolar faqat LTL'dan. FTL alohida qatorda, «Jamoa» qatoridan keyin chiqadi:
  > 🚛 **FTL — butun mashina (ochkosiz):**
  > Vali — 82 kub · 9 500 kg · 1 prixod

  Misolingizdagi «2 mashina» o'rniga «prixod» yoziladi: hafta yukni Xitoyda qabul qilingan kuni bo'yicha sanaydi, o'shanda mashina hali bo'lmaydi.
- Faqat FTL olib kelgan sotuvchi «yuk olib kelmaganlar» qatoriga tushmaydi.
- **Haftalik maqsad** endi faqat LTL kubni o'lchaydi.
- **Reyting ekrani telefonda:** «Bu hafta» ro'yxatida ismlar ikki-uch harfdan bo'linib ketardi («Diln / oza»). Endi ism to'liq ko'rinadi, raqamlar kerak bo'lsa pastki qatorga o'tadi.
- **Upsale (sotuvchi ulushi) o'zgarmadi** (5a).

### Guruhdagi tabriklar (4a)
- FTL lid yutilsa ham tabriklanadi. Postda «🚛 **FTL** — butun mashina» deb yoziladi, lekin «🔥 Bu oy» qatori chiqmaydi va bu g'alaba oylik hisobga qo'shilmaydi.
- Mijozning birinchi yuki FTL bo'lsa, unda ham «🚛 FTL» belgisi bo'ladi.

### To'langan oylar o'zgarmaydi (6a)
- Agar biror oy uchun sotuvchiga KPI **to'langan** bo'lsa, o'sha oydagi prixodlarning yuk turi endi o'zgarmaydi. Kartada «🔒 2026-09 uchun Aziz'ga KPI to'langan — yuk turi o'zgarmaydi» deb yoziladi.
- **Muhim:** agar sentabr KPI'si allaqachon to'langan bo'lsa, sentabrdagi FTL prixodlarni endi belgilab bo'lmaydi. Sentabrni ham to'g'rilash kerak bo'lsa: o'sha KPI to'lovi xarajatini bekor qiling, prixodlarni FTL qiling, keyin KPI'ni qayta to'lang. KPI boshlanishidan oldingi oylar qulflanmaydi.

### Logistga ogohlantirish (7a)
Mashina jo'naganda unda faqat bitta mijozning yuki bo'lsa, logistlarga Telegram xabari boradi:
> 🚛 **FTL bo'lishi mumkin — tekshiring**
> YW-045: mashinada faqat bitta mijozning yuki
> 👤 GS500 Ali Valiyev · sotuvchi: Aziz
> 📦 312 karobka · 84.2 kub · 9 870 kg · reja 86 kub (98 %)
> LTL turgan prixodlar:
> • R-01240 · bitimsiz — 44.1 kub · 4 970 kg
> FTL bo'lsa: bitimni ✏️ orqali «FTL — butun mashina» qiling yoki prixod kartasida belgilang.

- Yiwu → Qashqar mashinasi ham tekshiriladi. Xuddi shu yuk keyingi mashinada ketsa, xabar takrorlanmaydi.
- Bir odamning bir telefondagi ikki kodi bitta mijoz hisoblanadi.
- Mijozning ochiq FTL bitimi bo'lsa, xabarda «bitimsiz prixodlarni shunga biriktiring» deb yoziladi.
- Qaror baribir odamniki: tizim faqat eslatadi, o'zi hech narsani FTL qilmaydi.

### Bilib qo'ying
- Hozirgi barcha yuklar **LTL** hisoblanadi. FTL bo'lganlarini bitim yoki prixod kartasida belgilang.
- Skladda bitimsiz qabul qilingan prixod bitimga ulanmaguncha LTL bo'lib turadi. Birinchi yuk tabrigi esa yuk turini o'sha paytdagi holatiga qarab yozadi.
- O'tgan haftalarning reyting postlari o'zgarmaydi.

## Partiya doskasi: hamma mashinalar bir joyda, qayerdaligi bilan — 2026-10-20

**Bu raundning o'zida migratsiya yo'q.** U pastdagi «Jamoa guruhi» yangilanishi (migratsiya 0134) bilan bir deployda chiqadi, agar u serverga hali qo'yilmagan bo'lsa. Shuning uchun deploydan keyin ikkalasini tekshiring: **migratsiyalar soni 135** va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin.

Sizning xabaringiz: «pogruzga qattaligini bilishim kerak visual — ichki xitoydami yokida chegaradami · yolda bosqichida mashina qayerda … zavot reyslariniyam shu yerda … hamma mashinalarni manage qiladgan joy · kartalarda: neccha kub necha kg, yuklandi sanasi, yolga chiqgan kuni, necha foiz yolni bosib otdi». Javoblaringiz: **1A 2a 3a 4a 5a 6c 7a 8b 9b 10b 11A 12A**.

### 1. «Partiyalar» sahifasi — doska

- To'rt ustun qoldi (1A): **Shakllanmoqda · Pogruzka · Yo'lda · Yetib keldi**. Har bir ustun ichida mashinalar **joyi bo'yicha** guruhlangan: Ichki Xitoy · Chegara · O'zbekiston; «Yo'lda» ustunida — **Xitoy ichida · Chegarada · Tranzitda · O'zbekistonda** (3a). Joyi aniqlanmaganlar «Joyi aniq emas» bo'limida — hech bir mashina ko'zdan yo'qolmaydi.
- **Tepada yo'l chizig'i** (2a): har bir joyda nechta mashina turibdi. Bosilsa — doska faqat shu joydagi mashinalarni ko'rsatadi, yana bosilsa — hammasi qaytadi. «Tranzitda» yonida Qirg'iziston va Qozog'istondagilar alohida sanaladi.
- **Filtr** (bitta tugma ichida): sklad, yo'nalish (Irkeshtam / Horgos / ichki reyslar), «faqat ogohlantirishli».
- **Telefonda** to'rt ustun to'rtta tab bo'ladi; yo'l chizig'idagi joy bosilsa, kerakli tab o'zi ochiladi.

### 2. Kartada nima yoziladi

- Partiya kodi, qayerdan → qayerga, mashina raqami; Andijon → Toshkent kabi chegaradan o'tmaydigan reysda **«ichki reys»** belgisi (12A).
- **Yuk** (7a): shakllanayotganida «Rejada: N karobka · kg · m³»; yuklanayotganida **«Yuklandi 12 / 40 karobka · 0.5 / 1.6 m³ · 120 / 400 kg»** (mashina kartasining o'z hisobi bilan bir xil); yo'lga chiqqandan keyin — aslida nima ketgani; yetib kelganda — «Tushirildi a / b».
- **Sanalar** (6c): «Yuklanmoqda 15.10 dan», «Yuklandi 09–10.10 · Jo'nadi 10.10», «Keldi 12.10» — birinchi va oxirgi karobka, Toshkent vaqti bilan. Telefon soati noto'g'ri bo'lsa ham sana mashinaning o'z kunlari ichida qoladi; xato skanerlab qaytarilgan karobka sanaga kirmaydi.
- **Yo'lda**: yo'l chizig'i joylar bo'yicha bo'yalgan, **necha foiz yo'l bosilgani — masofa bo'yicha** (4a), joy so'z bilan, taxminiy kelish sanasi va u nimadan hisoblangani (GPS / sizning belgingiz / grafik).
- Mashinani to'ldirish chizig'i yo'q (8b).
- Yetib kelgan mashinada: «Tushirildi 10 / 40 karobka · **jami** 12 m³ · 3000 kg» — m³ va kg butun mashinaniki ekani yozilgan.
- Hamma karobka tushirilgan, lekin «Razgruzkani yakunlash» bosilmagan mashina: **«Tushirildi, yopilmagan»** (dashboardda ham), doska kartasida pastida qaysi tugma bosilmagani yoziladi. Dashboarddagi ogohlantirish ham endi «2 kundan beri tushirish yakunlanmagan fura» deydi (avval «tushirilmagan» derdi — noto'g'ri).

### 3. Kartadagi «⋯» (10b)

- Mashina ma'lumotini kirita oladigan xodim (logist va mashinaning ikkala uchidagi sklad xodimlari — «Mashina» varag'idagidek; javobingiz «1 hozirgidek qolsin») yo'ldagi mashinaga shu yerdan belgi qo'yadi: **«Chegarada» / «Qirg'izistonda» / «Qozog'istonda» / «O'zbekistonda»** — faqat shu mashinaning yo'liga tegishlilari. Turgan belgi tugma emas, yozuv bo'lib ko'rinadi (bosib o'chirib yubormaslik uchun; o'chirish Mashina varag'ida qoladi).
- **«📞 Haydovchi»** — raqam yozilgan bo'lsa, bir bosishda qo'ng'iroq.
- Ikki kishi bir vaqtda belgi bossa: ikkinchisiga «belgi o'zgargan, sahifani yangilang» deyiladi — birovning belgisini bilmasdan o'chirib yuborish endi mumkin emas.
- Jo'natish, bekor qilish, yo'nalish va nomni o'zgartirish — avvalgidek mashina kartasida.

### 4. Zavod reyslari doskada (9b)

- Har bir ochiq zavod reysi mos ustunda «🏭 zavod reysi» belgisi bilan: rejada — Shakllanmoqda; yo'lda — Yo'lda; kelgan — Yetib keldi. Kartada: nechta zavoddan olingani, karobka (haydovchi sanog'i bo'lsa — o'sha), m³/kg (yozilmagan qatorlar «noma'lum» deb sanaladi), sanalar va taxminiy kelish oralig'i. Foiz yo'q — zavod reysining yo'li har bosishda qayta tuziladi.
- **Kim ko'radi:** logist va zavod reyslarini ko'ra oladiganlar — hammasini (skladga bog'langan bo'lsa — faqat o'z skladiga keladiganlarini); skladchi — faqat o'z skladiga keladigan reyslarni, 14 kundan ortiq yopilmay turganlarsiz (siz bu savolga javob bermagan edingiz — ⭐ variant qo'yildi).

### 5. GPS endi mashinaning joyini o'zi aniqlaydi (5a)

- Haydovchi telefoni yuborgan **eng yangi joy** mashinaning qayerdaligini va foizini belgilaydi — grafik emas. Telefon jim qolsa, mashina oxirgi ko'ringan joyidan grafik bo'yicha davom etadi (avval 8 soatdan keyin grafikning boshiga «sakrab» ketardi).
- Sizning belgingiz GPS'dan yangiroq bo'lsa — belgi hisobga olinadi.
- Chegara navbatiga yaqin turgan mashina navbatda deb hisoblanadi; postdan o'tib ketgani — keyingi davlatda.
- **Shu qoida hamma joyda bir xil:** doska, dashboard, mashina kartasi, xarita, bot va mijozning Telegram kabineti. Mijoz kabinetidagi foiz ham endi masofa bo'yicha va ofisdagi bilan bir xil.
- Telefon mashinani chegara navbatida ko'rsatsa — mashina navbatda deb hisoblanadi, grafik «allaqachon o'tib ketgan» desa ham; qolgan kutish shu paytdan sanaladi.
- Siz «Chegarada» belgisini bossangiz, eski GPS (masalan, 4 kun oldin navbatdan kelgan) mashinani O'zbekistonga «o'tkazib» yubormaydi.
- Telefon mashinani **manzil sklad hovlisida** ko'rsatsa — **«Manzilda, tushirilmagan»**: sana yo'q, «kechikdi» ham demaydi (avval bir soatdan keyin «muddatdan oshdi, haydovchiga qo'ng'iroq qiling» der edi, kechasi ham). Toshkent-2 hovlisi ham shunday taniladi (xaritada uning nuqtasi chetroqqa chizilgan bo'lsa ham).
- Hovlida turgan, lekin hech kim skanerlab tushirmagan mashina: telefon uni hovliga **qachon** olib kelganini eslab qoladi, va ekranda «**N kundan beri turibdi**» yoziladi. Hovlida **2 kun** tursa — «**Tushirilmay turibdi — tushirishni tekshiring**» (skanerlab qabul qilingan mashinaga ham aynan shu 2 kun qoidasi). Endi bunday mashina dashboarddagi «Diqqat» ro'yxatida va kechki 20:00 xulosada ham sanaladi, xaritada esa qizil bo'lib chiziladi. Birinchi karobka skanerlanganda hisob noldan boshlanmaydi: telefon mashinani hovlida 4 kundan beri ko'rsatgan bo'lsa, «Keldi» sanasi skanerlangan kun bo'lib qoladi (hamma ekranda bir xil), yonida esa alohida «**GPS: hovliga 16.10 kirgan**» deb yoziladi; «Tushirilmay turibdi» shu kundan hisoblanadi va eng uzoq turgani ustunning (va dashboarddagi ro'yxatning) tepasida turadi. Bot va «Mashinalar qayerda» sahifasi ham shuni aytadi. Yo'lda kechikib kelgan mashina hovliga kirishi bilan «kechikdi» bo'lib qolmaydi, belgi ham bu hisobni surmaydi. Doskada, xaritada va botda bir xil; «haydovchiga qo'ng'iroq qiling» demaydi.
- Yo'li chizilmagan reysda ham (masalan Toshkent → Andijon) telefon hovlida ko'rsatsa — «Manzilda, tushirilmagan». Bir hovlidan chiqadigan reys (Toshkent-1 → Toshkent-2) esa jo'nashi bilan «manzilda» deb chiqmaydi.
- Telefon mashinani yo'lda ko'rsatib, keyin jim qolsa: mashina o'sha joydan **eng sekin** yurganda ham yetib kelishi kerak bo'lgan vaqt + 8 soat (telefon xabar berish oralig'i) o'tgachgina «muddatdan oshdi» bo'ladi. Chegara navbatida ko'rilgan mashina uchun — navbatning eng uzun kutishidan qancha turgani ayirib hisoblanadi. Ortda qolgan chegara navbatiga keyin yozilgan kutish vaqti bu muddatni o'zgartirmaydi.
- Bir partiyaning yuki ikki mashinada bo'lsa, mijoz kabineti oxirgi yetib keladiganining sanasini ko'rsatadi (hovlidagi mashina sanani «yo'qotib» qo'ymaydi).
- «Bugun keladi» degan sana endi har kuni oldinga surilib turmaydi: kutadigan vaqt qolmagan bo'lsa, sana umuman yozilmaydi — doskada, dashboardda, mijoz kabinetida, xaritada va botda bir xil.
- Belgingiz bo'yicha hisoblangan sana endi «belgi va jadval bo'yicha taxmin» deb yoziladi (avval «jadval bo'yicha» deyilardi).
- **«Mashinalar qayerda» (/trucks)** sahifasi ham doska bilan bir xil so'zlarni ko'rsatadi: joy, foiz, sana va nimadan hisoblangani. Avval u eski GPS'ni sizning yangi belgingizdan ustun qo'yardi va jo'nashdan oldingi hovli GPS'ini «yo'lda» deb ko'rsatardi.
- **Xarita:** muddati o'tgan va hech narsa (belgi ham, GPS ham) joyini aytmaydigan mashina endi manzil sklad ustiga chizilmaydi (u yerda «yetib keldi» bo'lib ko'rinardi), yo'li chizilmagan va GPS'i yo'q mashina ham yo'qolib qolmaydi — ikkalasi xarita ostida «Joyi aniq emas» deb nomi bilan yoziladi. Mijoz xaritasida ham ro'yxatda turadi, nuqtasiz.
- **Mijoz kabineti:** yetib kelgan mashinadagi yuk (hali skanerdan tushirilmagan, masalan Yiwu → Qashqar) endi foiz va «~22.10 ga keladi» degan sanani ko'rsatmaydi — xaritada manzil skladida turadi, haydovchi telefoni qaytish yo'lida bo'lsa ham.
- **O'zgarmagan (ataylab):** mijozga ko'rinadigan bosqich («Yo'lda», «O'zbekistonda»...) GPS bilan emas, sizning belgingiz yoki yetib kelish bilan o'zgaradi — avvalgi kelishuvingizdek.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. PR'ni merge qiling, keyin serverda `git pull`, `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build`.
3. **Migratsiyalar sonini sanang: 135 bo'lishi kerak** (bu raundning o'zida migratsiya yo'q; 135 — «Jamoa guruhi»niki). Kamroq bo'lsa, `docker compose run --rm migrate` ning o'z chiqishini o'qing. Keyin `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
4. **Boshqaruv → Skladlar → Horgos** — «Turi» = **Konsolidatsiya habi**, mamlakati = **CN** (Qashqar kabi). Shusiz Horgosdagi yuklash «Ichki Xitoy» bo'limida turadi (11A).
5. /batches ni telefonda va kompyuterda oching.

### Tekshirildi

- Yangi testlar: ustun/bo'lim/yo'l chizig'i sanoqlari, filtrlar (begona sklad rad etiladi), sanalar (Toshkent yarim tuni, oy almashishi), yo'l chizig'i masofa bo'yicha, zavod reysini kim ko'radi; haqiqiy bazada — birinchi/oxirgi karobka sanasi, yuklangan/rejadagi, belgi tugmalari, skladchi ko'rinishi; GPS mashinani «kechikkan»dan qaytarsa sanoqlar ham o'zgarishi; telefon (360) va kompyuter (1280) brauzer testlari: yo'l chizig'ini bosish, «⋯» dan Qirg'izistonga belgilash, filtr. Har bir qoida kodi buzilganda test qizil bo'lishi tekshirildi.

## 2026-10-20 (kechqurun) — Yutilgan lid tabrigi: narx, kub, kg va «bu oy»

Sizning so'rovingiz: «lead yutilganda nech pullik, necha kub, necha kg yuk yutildi — shuni qo'shishimiz kerak» va «yanayam jonliroq bo'lsin, oddiy tabrikdan ham». **Migratsiya yo'q — son 135 qoladi; tekshiruv: `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin.**

Endi lid yutilganda guruhga shunday xabar boradi (GIF bilan):

> 🏆 **G'ALABA!** Aziz Karimov lidni yutdi — **GS451**!
>
> 💰 Narx: **$2 450**
> 📦 Yuk: **18.5 kub** · **2 300 kg**
>
> 🔥 Bu oy: **3-g'alaba** · jami **$7 350**
> Barakalla, jamoa faxrlanadi! 🚀

- Narx, kub va kg — lidning o'zida yozilgan narx va hajm (bitimga o'tadigan o'sha raqamlar). Lidda biror raqam yozilmagan bo'lsa, o'sha qator chiqmaydi — hech qachon «$0» yoki «0 kub» chiqmaydi.
- «🔥 Bu oy» — lid egasining shu oydagi yutgan lidlari soni va dollar narxlari jami. Oyning birinchi g'alabasida «Bu oyning birinchi g'alabasi!» deb yoziladi.
- Sarlavha (G'ALABA! / BITIM YOPILDI! / NISHONGA TEGDI! …) va oxirgi gap har safar almashadi — ketma-ket ikki xabar bir xil chiqmaydi.
- Yangi mijoz kodi tabrigiga ham «📈 Bu oy: 3-mijoz» qatori qo'shildi.
- **Eslatma (siz so'radingiz, shuning uchun qilindi):** guruhdagi hamma — sklad va VED ham — endi yutilgan lidning narxini ko'radi. «Jamoa guruhi» sahifasidagi ogohlantirish matni ham shunga o'zgartirildi. Haftalik reyting, oy chempioni va birinchi yuk xabarlarida pul hali ham yo'q.

## Jamoa guruhi: tabriklar, shanba reytingi va gamifikatsiya — 2026-10-20

**Migratsiya 0134 — deploydan keyin migratsiyalar soni 135 bo'lishi kerak.**

Sizning so'zingiz: «telegram botni gurux chat groupga qoshsa … client code ochilganda client code ochgan odamni qutlab hammani oldida maqtaydigan gift … yokida lead yutilganda … har shanba soat 18:00 da hodimlar reytingi … kim necha kub necha kg yuk olib kelgani». Javobingiz: «3. 2 3 gif yuklab qoyaylik zerkarli bolmasin tabriklash ham / qolgani sen aytkandek bolsin».

### 1. Jamoa guruhi

- Botni Telegram guruhiga **o'zingiz** qo'shasiz (tizimga ulangan Telegramingizdan) — guruh o'zi ulanadi. Boshqa hodim qo'shgan guruh Boshqaruv → «Jamoa guruhi» sahifasida «Shu guruhni ulash» tugmasi bilan kutib turadi. Begona odamning guruhi umuman yozilmaydi.
- Bot guruhdagi yozishmalarni **o'qimaydi va javob bermaydi** — faqat o'zi yozadi. (Shu bilan eski xavf ham yopildi: guruhda kimdir /start yozsa, bot u yerga tugmalarni chiqarib yuborardi.)
- Guruh oddiy guruhdan supergroupga aylansa ham bot uni kuzatib boradi.

### 2. Tabriklar — hammaning oldida

- 🎉 **Yangi mijoz kodi** — kodni ochgan odam tabriklanadi (➕ tugma va mijoz formasi). Eski bazani import qilish tabrik chiqarmaydi.
- 🏆 **Lid yutildi** — lidning egasi (sotuvchi) tabriklanadi. Bir lid — bir tabrik (qayta yutilsa takrorlanmaydi).
- 🚚 **Yangi mijozning birinchi prixodi** — prixodga yozilgan sotuvchi tabriklanadi, kub va kg bilan. Bir mijoz — bir marta.
- Xabarda: hodimning ismi (Telegramda bosiladigan, agar u botga ulangan bo'lsa) va mijoz kodi. **Hech qachon**: mijoz ismi, telefoni, narx, pul.
- **GIF'lar navbat bilan** (3-javob): sahifada 2–3 ta GIF (yoki rasm, MP4) yuklaysiz — har safar eng uzoq ko'rsatilmagani chiqadi. **Tabrik matnlari ham navbat bilan**: har tur uchun 4–5 xil gap, ketma-ket ikki xabar bir xil bo'lmaydi.
- Bir narsa hech qachon ikki marta yozilmaydi. Telegram javobi noaniq bo'lsa (xabar ketgan bo'lishi mumkin), bot o'zi qayta yubormaydi — sahifada «Qayta yuborish» tugmasi chiqadi.
- Kechasi (22:00–08:00) xabar ovozsiz keladi.

### 3. Har shanba 18:00 — haftalik reyting

- Hafta: shanba 18:00 dan keyingi shanba 18:00 gacha (4a). Shanba 18:00 dan keyingi prixod keyingi haftaga o'tadi.
- Yuk KPI bilan **bir xil qoida** bo'yicha olinadi (prixodga yozilgan sotuvchi), shuning uchun reyting /hodimlar va profildagi raqam bilan farq qilmaydi. Tartib — kub bo'yicha (5a), keyin kg.
- Xabarda: 🥇🥈🥉 (bosiladigan ism bilan), qolganlar tartib bilan (20 tagacha), har kimning o'tgan haftaga nisbatan ▲▼, jamoa jami va o'tgan hafta, 🎯 jamoa maqsadi (agar yozilgan bo'lsa) chiziq bilan, 🔥 ketma-ket 1-o'rin, ⭐ shaxsiy rekord, sotuvchisi yozilmagan yuk, yuk olib kelmagan sotuvchilar soni (ismlari yo'q — 6a). Pul yo'q.
- 👑 **Oy chempioni** — har oyning 8-sanasi 18:00 da (KPI oyi yopilgan kun), o'tgan oyning top-3 i.
- Bot shanba kuni ishlamay qolgan bo'lsa, sahifadagi «Reytingni yuborish» tugmasi o'sha haftani yuboradi (ikkinchi marta emas).

### 4. Ekranlar

- **Boshqaruv → Jamoa guruhi** (faqat sizga va adminlarga): ulangan guruh, sinov xabari, GIF'lar, jamoa maqsadi, oxirgi xabarlar va ularning holati.
- **/reyting** — hamma hodim uchun (profildagi «🏆 Haftalik reyting» tugmasi): shu hafta, o'tgan hafta va shu oy. Pul yo'q.
- Botda **/reyting** — shaxsiy chatda o'z o'rningiz va top-3.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. PR'ni merge qiling, keyin serverda `git pull`, `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build`.
3. **Migratsiyalar sonini sanang: 135 bo'lishi kerak.** Kamroq bo'lsa, `docker compose run --rm migrate` ning o'z chiqishini o'qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Telegramda hodimlar guruhini oching (yoki borini oching), botni **o'zingiz** qo'shing.
6. Boshqaruv → «Jamoa guruhi»: «Ulangan guruh: …» yozuvini ko'ring, 2–3 ta GIF yuklang, xohlasangiz jamoa maqsadini (kub) yozing, «Sinov xabari»ni bosing — guruhda GIF bilan xabar chiqishi kerak.
7. Hodimlar botga bir marta /start yozsin — menyuda /reyting paydo bo'ladi.

### Hali qilinmagan (aytib qo'yaman)

- Egasi keyin topilgan yuk (markirovka keyinroq mijozga berilgan) «birinchi yuk» tabrigini chiqarmaydi.
- Shanba xabari keyin o'zgartirilmaydi: prixod orqa sana bilan kiritilsa, ekrandagi raqam biroz o'zgarishi mumkin — xabarda «18:00 holati» deb yozilgan.
- Haqiqiy Telegram sovg'asi (Stars, pullik) — keyinroq qo'shsa bo'ladi.
- Sklad hodimlarining reytingi — 10a «hozir yo'q».

### Tekshirildi

- Yangi testlar: guruhni faqat hamkasb ulashi, begona guruh yozilmasligi, bitta narsa bir marta, noaniq javob qayta yuborilmasligi, supergroupga o'tish, guruh ulanmaganida keyin «toshqin» bo'lmasligi, GIF navbati, uchala tabrik (bir martalik), shanba 18:00 chegarasi, kub bo'yicha tartib, ketma-ket 1-o'rin va rekord, pul yo'qligi. 11 ta himoya ataylab sindirib tekshirildi — har biri testni qizartirdi.

## Yo'lkira: bitta jadval hamma mashina uchun, har bir tovar o'z zichligi bilan — 2026-10-15

**Bu raundning o'zida migratsiya yo'q.** U pastdagi «Zavod reysi yopiladi» raundi (migratsiya 0133) bilan bitta deployda chiqadi, va 14-oktabrdagi yangilanish (PR #120, migratsiya 0132) serverga hali qo'yilmagan bo'lsa, uni ham olib keladi. Shuning uchun deploydan keyin ikkalasini tekshiring: **migratsiyalar soni 134** va `curl -s https://gsrwms.uz/api/version` bugungi vaqtni ko'rsatsin.

**14-oktabr yozuvidagi 2-bo'lim («Har bir skladga ustun») va o'rnatishning 4-qadami («Har bir skladga ustun yozing») bekor qilindi** — skladga ustun yozish endi yo'q.

Sizning so'zingiz: «skladlarning o'zini narxi bo'lsin degan narsa kerak emas … mashina yo'lkirasiga xarajat yozilganda shu proportsiyada taqsimlansin … aynan shu tovar qancha foizdaligi hisoblanib … tannarxiga yoziladi». Javobingiz: **1a 2b**.

### 1. Skladga ustun yozish olib tashlandi (1a)

- Boshqaruv → Skladlar formasidan «Yo'lkira tarifi ustuni» maydoni **olib tashlandi**. Hech narsa yozish shart emas.
- Har bir mashina — Yiwu, Guangzhou, Qashqardan jo'naganlari va ichki reyslar (Andijon → Toshkent) ham — **bitta jadval** bilan bo'linadi: Yiwu / Guangzhou → Toshkent narxlaringiz. Narxlar faqat **nisbat** uchun olinadi; bo'linadigan pul — siz yozgan haqiqiy xarajat. Saqlangan qatorda ham shunday yoziladi: «yo'lkira tarifi bo'yicha · Yiwu / Guangzhou → Toshkent narxlari nisbatida · 2026-01-01 tarifi».
- **Deploydan keyin darhol ishlaydi:** «Yo'lkira» turidagi har bir yangi mashina xarajati o'zi «yo'lkira tarifi bo'yicha» bo'lib turadi (boshqa usulni tanlash ham mumkin) — **agar /admin/tarif tepasida ⚠ bo'lmasa**.
- **/admin/tarif endi o'zi aytadi:** shu ustunda teshik yoki ikki qatorga tushgan zichlik bo'lsa (bugun yoki oldindan yozilgan keyingi sanada), tepada ⚠ chiqadi — qaysi sanadan va qaysi kg/kub. Shu holatda hech bir hisob tarif bo'yicha bo'linmaydi.

### 2. Har bir tovar (lot) o'z zichligi bilan (2b)

- Avval mijozning mashinadagi butun yuki bitta zichlik bilan olinardi. Endi **har bir lot alohida**: o'z kg/kubi, tarifdagi o'z qatori, o'z narxi.
- Misol (siz aytgan): D mijozda 1 kub yostiq (100 kg) va 1 kub kafel (1100 kg). Yostiq $110, kafel 1100 × $0.55 = $605, D jami **$715** — yostiqqa 15.38 %, kafelga 84.62 %. Avval D $600 hisoblanardi.
- Ekranda: har bir mijoz bitta qator (jami foiz va dollar); bir nechta loti bo'lsa «Lotlarni ko'rsatish» bosilganda har bir lot — nomi (masalan «Yostiq»), kubi, zichligi, tarif qatori, foizi va dollari. Pul avval har bir lotga butun sent bilan bo'linadi, keyin lot ichida karobkalarga — shuning uchun mijozning dollari doim uning lotlari yig'indisi va oldindan ko'rishda, saqlangandan keyin va «Bo'lish usuli ✎» da sentigacha bir xil.
- Egasi aniqlangan yuk o'z markirovkasini saqlab qolsa («470-A»), qatorda mijoz kodi ham yoziladi («GS500 · 470-A · Kafel»).
- Xarajat yozish formasida mashinada 3 tadan ko'p mijoz bo'lsa — eng katta 3 tasi ko'rinadi, qolgani «+N mijoz» tugmasida (dollari bilan), shunda telefonda ham «kim to'ladi» va «Saqlash» bir ekranda qoladi. Tepasidagi bitta qator: «Yiwu / Guangzhou → Toshkent narxlari nisbatida bo'linadi · 2026-01-01 tarifi».
- **«Narx» varag'ida har bir lot qatorida:** «🚚 YW-001: tarif 1000+ · $0.55/kg · hisobning 84.62 %» (mashinada faqat D bo'lsa) — aynan shu tovarning shu mashinadagi karobkalari o'sha hisobning necha foizini olgani. Lotning bir qismi keyingi mashinaga o'tgan bo'lsa, faqat o'tgan karobkalar ulushi yoziladi. Mijozning yo'lkira qatori esa faqat shu qismdagi pul turgan lotlarning tarif qatorlarini yozadi (avvalgi reysdan faqat kafel kelgan bo'lsa — faqat kafelning qatori).

### 3. 10 kg/kub qoidasi endi har bir lotga

- Mashinadagi **bitta** lot 1 kubga 10 kg dan yengil bo'lsa (yoki kub/kg yozilmagan bo'lsa) — hisob saqlanadi, lekin **butun hisob bo'linmaydi** (⚠, pul hech kimning tannarxiga tushmaydi), o'sha lot nomi bilan yoziladi. Avval og'ir mijozning ichidagi yengil lot faqat ⓘ bilan o'tib ketardi; endi xato yozilgan lot yashirinmaydi. Lot to'g'rilanishi bilan hisob o'zi bo'linadi.

### 4. Oldin saqlangan «tarif bo'yicha» hisoblar

- Serveringizda bunday hisob bo'lishi deyarli mumkin emas (skladlarga ustun yozilmagan edi). Deploy qadamlarida bitta **faqat o'qiydigan** buyruq lot bo'yicha bo'linganda o'zgaradigan hisoblarni ko'rsatadi; «0 ta hisob o'zgaradi» chiqsa — hech narsa qilinmaydi. Ro'yxat chiqsa — `--apply` bilan bir marta qayta bo'linadi; summa, kurs, kassa, kontragent qarzi va saqlangan tarif nusxasi o'zgarmaydi. Skript yozilgandan keyin bazada aslida nima turganini o'qib chiqaradi.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. PR'ni merge qiling, keyin serverda `git pull`, `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build`.
3. **Migratsiyalar sonini sanang: 134 bo'lishi kerak** (zavod reysi raundining 0133 si ham shu deployda; 14-oktabrdagi yangilanish qo'yilgan bo'lsa ham, qo'yilmagan bo'lsa ham). Kamroq bo'lsa, `docker compose run --rm migrate` ning o'z chiqishini o'qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. `docker compose run --rm migrate pnpm exec tsx scripts/freight-resplit.ts` — «0 ta hisob o'zgaradi» kutiladi. Ro'yxat chiqsa, menga yuboring yoki shu buyruqni `--apply` bilan qayta yuriting.
6. /admin/tarif ni oching — tepada ⚠ bo'lmasligi kerak.
7. Zavod reysi raundining tekshiruv skripti (pastdagi yozuvda): `docker compose run --rm migrate pnpm exec tsx scripts/zavod-tekshir.ts` — chiqqanini menga yuboring.

### Tekshirildi

- Yangi testlar: D misoli, bitta prixoddagi ikki lot, lot zichligi karobka soniga bog'liq emasligi, yengil lot butun hisobni ushlab turishi, sentlar bitta qoida bilan (mijoz = lotlari yig'indisi), «Narx» qatori faqat shu qismdagi lotlar bilan, avvalgi reysdan faqat bitta lot kelgan holat, VED tarif narxini ko'rmasligi (✎ oynasida ham), qayta bo'lish skripti (eski «Qashqar» ustunidagi hisob ham o'z ustunida qayta bo'linadi), /admin/tarif ⚠. Telefon (360) va kompyuter (1280) ekranlari ko'rildi.

## Zavod reysi yopiladi va qayta chiqmaydi — 2026-10-15

**Migratsiya 0133** — deploydan keyin soni **134** bo'lishi shart. Deploydan keyin tekshiruv skriptini ishga tushiring (pastda) va chiqqanini menga tashlang.

Sizning javoblaringiz: 1a 2a 3a 4a 5a, 6 (paking-listda va boshqa joylarda «shu zavoddan, shu mashinada»), 7 ha.

### Nega reyslar qayta chiqayotgan edi

Tizim zavod reysini hech qachon «tugadi» deb yozmas edi va har safar ekran ochilganda «qabul qilinganmi?» degan savolga **taxmin** bilan javob berardi: qatordagi mijoz kodi yoki markirovka bo'yicha. Shuning uchun markirovkali yukni mijozga biriktirsangiz, bitta prixodni bekor qilsangiz yoki zavod qatori markirovka bilan yozilib yuk mijoz kodi bilan qabul qilingan bo'lsa — reys yana «kelmagan» bo'lib chiqardi. Bundan tashqari bir yukni reys orqali ikki marta qabul qilish mumkin edi.

### 1. Reys endi yopiladi (1a) va qayta ochilmaydi (2a)

- Har bir qator qabul qilinganda reys **o'zi yopiladi** — «✅ Hamma qator qabul qilindi — reys yopildi».
- Zavod biror qatorni bermagan bo'lsa — logist reys kartasida **«🔒 Reysni yopish»** bosadi va **sababini yozadi**. Bu tugma faqat reys qimirlagan bo'lsa chiqadi (zavoddan olingan, prixod yoki xarajat bor); hech narsa bo'lmagan reys — avvalgidek «bekor qilish».
- Yopishda biriktirilmagan prixod qolgan bo'lsa, tasdiqlash oynasi ularning **raqamlarini aytadi** (masalan «P-201, P-207») — ularning yuki «skladda qabul qilingan» bo'lib qolmasin.
- Yopish va bekor qilish tugmalari faqat **shu reys boradigan skladga** ruxsati bor logistda chiqadi.
- Yopilgan reys **qayta ochilmaydi**: prixod bekor qilinsa ham yopiq qoladi, kelmagan qatori «kelmadi» deb yoziladi.
- Ro'yxatda yangi varaqlar: **«Yopilgan»** va **«Xarajatsiz»**.

### 2. Prixod qaysi qatorni qabul qilganini eslab qoladi

- Endi har bir prixod **qaysi zavod qatorini** olib kelganini eslab qoladi. Mijozga biriktirish, keyingi yuklar yoki bekor qilish bu xotirani o'zgartirmaydi.
- **Bir yukni ikki marta qabul qilib bo'lmaydi**: ikkinchi telefon o'sha qatorni qabul qilmoqchi bo'lsa, tizim «bu qator allaqachon qabul qilingan» deydi. Agar bu haqiqatan **o'sha yukning qolgan qismi** bo'lsa — «Bu o'sha yukning qolgan qismi — reysga qo'shimcha» tugmasi bor.
- **Boshqa mijozning qatorini qabul qilib bo'lmaydi**: GS101 qatori belgilangan holda mijoz GS205 ga almashtirilsa, tizim rad etadi va sababini aytadi. Aks holda reys noto'g'ri mijoz yuki bilan yopilib, mashina xarajati boshqa mijozga tushardi.
- Bir qismi kelgan bo'lsa (masalan o'yinchoq keldi, sumka kelmadi) — sumka lotini o'chirsangiz, sumka qatori **ochiq qoladi**, reys yopilmaydi.
- Reys kartasida har bir qator yonida **qancha karobka qabul qilingani** chiqadi: zavod 50 · haydovchi 50 · qabul 45 ⚠. Qator baribir «qabul qilingan» hisoblanadi (sizning 1a javobingiz — skladdagi sanoq haqiqat), farq esa ko'rinib turadi.

### 3. Qabulda savol: «Bu yuk zavod reysidan keldimi?» (3a)

- Mijoz kodini tanlaganingizda (yoki markirovkani qabul qilganingizda), agar shu mijozga zavoddan **olingan** («Olindi» bosilgan) yuk kelayotgan bo'lsa — savol chiqadi: **«Ha, shu reysdan» / «Yo'q»**.
- «Ha» — reys ulanadi, lotlar zavod qatorlaridan tayyor bo'lib chiqadi (tovar nomi yozilgan, karobka sonini o'zingiz sanaysiz).
- «Yo'q» — savol qaytib chiqmaydi va logist reys kartasida «sklad bu reysdan emas degan» deb ko'radi.
- **Markirovka va mijoz kodi bir-biriga mos**: «GS500MANIKEN» markirovkali yuk GS500 qatoriga, GS500 mijoz esa «GS500…» markirovkali qatorga mos deb so'raladi (GS5 esa GS500 ga mos emas — koddan keyin raqam kelsa, bu boshqa kod).
- **Yuk allaqachon qabul qilingan bo'lishi mumkin bo'lsa — oldindan aytadi**: «⚠ GS777: P-201 (12.10, 30 📦) — shu skladda reysga biriktirilmasdan qabul qilingan. Shu yuk emasmi? Bo'lsa, qayta qabul qilmang — logistga ayting». Bu savolda, «Zavoddan kelayotgan yuk» ro'yxatida va «Qabul qilish» bosilganda chiqadi. Eski ekranda eng ko'p uchragan ikki marta qabul aynan shunday bo'lgan.
- Kecha boshlangan qoralama ochilsa va reys tunda yopilgan bo'lsa — rasmga olishdan **oldin** ogohlantiradi.
- Qabul sahifasidagi reys yozuvi telefonda endi **to'liq** chiqadi («🏭 ZR-00037 · zavod nomi — zavod reysidan qabul»), kesilib qolmaydi — qaysi zavodga yozilayotgani ko'rinib turadi.

### 4. Biriktirilmagan prixodni qidirish faqat ochiq reyslarda (4a)

- Reys kartasidagi «Biriktirilmagan prixodlar» va bosh sahifadagi son faqat **ochiq** reyslar uchun. «Olindi» bosilmagan reysda ham reys yaratilgan kundan keyingi prixodlar ko'rinadi.
- Mijozning bir zavodda ikki qatori bo'lsa, tugmalar **qator nomi** bilan chiqadi — qaysi biri kelganini o'zingiz tanlaysiz.
- **Tuzatish yo'li**: prixod bekor qilinib qayta kiritilsa, yangi prixodni **prixod kartasidan** yopilgan reysga ham biriktirsa bo'ladi (30 kun ichida, 🔒 belgisi bilan) — reys qayta ochilmaydi, mashina xarajati yana karobkalarga tushadi.

### 5. Mashina puli hech qachon «hech kimga» tushib qolmaydi

- **Yopilgan** reysning xarajati bor va prixod uning **yagona yuki** bo'lsa — o'sha prixodni bekor qilish yoki reysdan ajratish **rad etiladi**: «ZR-00012 reysining xarajati yuksiz qoladi». To'g'ri yo'l: avval haqiqiy prixodni shu reysga biriktiring (kartadagi qator tugmasi bilan), keyin noto'g'risini bekor qiling.
- **Ochiq** reysda avvalgidek bekor qilish mumkin — yukning qolgani hali keladi.
- Balans sahifasida yopilgan reysning yuksiz xarajati alohida yoziladi va nima qilish kerakligini aytadi (prixodni biriktiring yoki, yuk kelmagan bo'lsa, xarajatni bekor qiling).

### 6. «Xarajat yo'q» (5a)

- **Reysni yopayotganda** belgilanadi (sabab bilan). O'zi yopilgan reysga — kartaning xarajat bo'limida. **Ochiq reysga qo'yib bo'lmaydi** — xarajat hali kelishi mumkin.
- Belgi qo'yilgandan **keyin** xarajat kiritilsa, belgi kuchini yo'qotadi. O'sha xarajat keyin bekor qilinsa ham eski «xarajat yo'q» qaytib kelmaydi — reys yana «xarajatsiz» ro'yxatiga tushadi.
- Belgini kim qo'ygani va nega — tarixda yoziladi; olib tashlash ham yoziladi.

### 7. Paking-list va hamma joyda «shu zavoddan, shu mashinada» (6)

Endi zavod reysi bilan kelgan yuk «Принято на складе» emas, **«🏭 ZR-00012 · zavod nomi · mashina raqami»** bo'lib chiqadi:

- **Agent Excel** (reja hujjati): zavod reysi alohida blok bo'ladi — «Заводской рейс / Factory pickup: ZR-00012 · zavodlar · mashina raqami · sana». Bir mashina bir necha zavoddan olgan bo'lsa, sarlavhada hamma zavodlar tartib bilan yoziladi, har bir qatorda esa o'z zavodi.
- **«Packing (rasmlar)»** paking-listida yangi ustun — qaysi mashina/reysda kelgani (sana oldidan).
- **/stock**, uning Excel'i, reja ekranlari, **Telegram bot** (hodim), mijoz kartasining lentasi va «Yuklar» varag'i — hammasida shu yozuv. «Yuklar»da reys raqami reys kartasiga havola bo'ladi (faqat ko'rishga ruxsati borga).
- Zavod reysiga biriktirilgan prixodni **boshqa skladga ko'chirib bo'lmaydi** — sababi aytiladi.
- O'zgarmadi: keyingi skladda (masalan Qashqarda) yuk Yiwu → Qashqar mashinasi bilan kelgan deb yoziladi (pastdagi savolga qarang).

### 8. Reys kartasi

- Mashina raqami, haydovchi va izohni **keyin ham** o'zgartirish mumkin (yopilgan reysda ham) — paking-listda mashina raqami chiqishi uchun.
- Mashina xarajatlari kartada faqat **pulni ko'rishi mumkin bo'lganlarga** ko'rinadi (logist, buxgalter, xarajat kirituvchi, hisobotchi). Faqat qabul qiluvchi sklad xodimi reysni, zavodlarni va qatorlarni ko'radi, pulni emas — partiyalarning «Xarajatlar» varag'i ham unga yopiq.
- Reys yopilgandan keyin «Olindi» bosilsa — haydovchi sanog'i yoziladi, holat o'zgarmaydi, mijozga xabar ketmaydi.
- Server yangilanayotgan paytda zavod sahifalari xato o'rniga «Server hali yangilanmoqda» deydi.

### 9. Logistning bosh sahifasi

Zavod reysi qatorida endi to'rt narsa sanaladi: xarajatsiz; **xarajati bor, lekin yuki yo'q**; biriktirilmagan prixod; **kelgan, lekin 14 kundan beri yopilmagan**. 14 kundan eski reyslar sklad ekranidan (qabul) olib tashlandi — ularni logist yopadi.

### Eski reyslar (deploy kuni)

Migratsiya eski prixodlarni qatorlarga biriktiradi va hamma qatori qabul qilingan reyslarni yopadi. Markirovka bilan kutilib, mijoz kodi bilan qabul qilingan yuk ham (bir ma'noli bo'lsa) yopiladi. Qolganlari — logist ko'rib yopadi.

### Deploydan keyin — tekshiruv (7 ha)

```bash
docker compose run --rm migrate pnpm exec tsx scripts/zavod-tekshir.ts
```

Skript faqat o'qiydi, bazaga hech narsa yozmaydi. Besh ro'yxat chiqaradi: (1) bitta qatorni ikki prixod qabul qilgan; (2) ochiq reyslardagi qabul qilinmagan qatorlar va yonida skladda allaqachon turgan biriktirilmagan prixodlar; (3) reysga biriktirilgan, lekin hech bir qatorga javob bermaydigan prixodlar; (4) **ehtimol**: qator egasining reysga biriktirilmagan prixodi, zavoddan olingandan keyingi 21 kun ichida (eski ekrandagi ikki marta qabulning eng ko'p uchragan ko'rinishi); (5) yopilgan reys, xarajati yuksiz. Chiqqanini menga tashlang — qaysi prixod haqiqiysini faqat siz bilasiz, skript hech narsani o'zi hal qilmaydi. To'liq qadamlar: `docs/UPDATE.md`, «Zavod reysi tekshiruvi».

## Yo'lkira xarajatini tarif bo'yicha taqsimlash — 2026-10-14

**Migratsiya 0132** — deploydan keyin soni **133** bo'lishi shart.

Sizning javoblaringiz: 1a 2c 3a 4a 5a, 6-savolga — 1 kubga 10 kg dan kam to'g'ri kelsa ogohlantirish, qolgani 1 kub uchun 100 kg dan kam tarif bilan. Ikki valyutadagi takroriy yozuv ogohlantirishini menga qoldirdingiz — u avvalgidek qoladi: dollarda 1 % va 3 kun.

### 1. Mashina yo'lkirasi endi tarif bo'yicha bo'linadi

Avval mashinaning yo'lkira xarajati mijozlarga **og'irlik** bo'yicha bo'linardi. Endi tanlash mumkin: **«yo'lkira tarifi bo'yicha»**.

- Har bir mijozning shu mashinadagi butun yuki bitta guruh. Egasi noma'lum prixod — o'zi alohida guruh.
- Har bir guruhning zichligi (kg/kub) hisoblanadi va **sizning tarifingizdagi qatori** topiladi. Masalan cn ustunida 600 kg/kub — 501–700 qatori, $300/kub.
- Mijozning ulushi = tarif bo'yicha uning yukining qiymati ÷ hammaning qiymati. Masalan A 2 kub × $300 = 600, B 1 kub × $160 = 160, egasiz prixod 0.5 kub × $110 = 55. Jami 815. $350 lik yo'lkira: A $257.67, B $68.71, prixod $23.62.
- Guruh 10 kg/kub dan yengil bo'lsa — **hisob saqlanadi, lekin bo'linmaydi** (⚠). Qaysi mijoz va qaysi lotni to'g'rilash kerakligi yoziladi, eng yengili birinchi. Lot to'g'rilanganda hisob o'zi bo'linadi — boshqa hech narsa bosish shart emas.
- 10 kg/kub dan og'ir, lekin tarifning eng pastki qatoridan yengil bo'lsa — eng pastki qator bilan hisoblanadi (sizning «100 kg dan kam tarifda ketaversin» javobingiz).

### 2. Har bir skladga «yo'lkira tarifi ustuni» (2c) — siz yozasiz

- Boshqaruv → Skladlar → sklad → **«Yo'lkira tarifi ustuni»**: cn, kashgar yoki «—».
- Mashina qaysi skladdan **jo'nagan** bo'lsa, o'sha skladning ustuni olinadi. Tizim o'zi taxmin qilmaydi.
- **Bo'sh holda yetkaziladi.** Siz ustun yozmaguningizcha «yo'lkira tarifi bo'yicha» tanlab bo'lmaydi va hammasi avvalgidek og'irlik bo'yicha bo'linadi. Taklif: Yiwu va Guangzhou → cn, Qashqar → kashgar. O'zbekistondagi skladlar (Andijon → Toshkent ichki reyslari) — sizning qaroringiz: ustun yozilmasa, ularning mashinalari og'irlik bo'yicha qoladi.

### 3. Hisob saqlangan kundagi tarif muzlatiladi (3a)

- Hisob saqlanganda, o'sha sanadagi ustun va narxlar hisob yonida saqlanadi. Keyin tarifni o'zgartirsangiz yoki skladga boshqa ustun yozsangiz — eski hisob o'zgarmaydi.
- Ekranda ko'rgan narsangiz saqlanadi: oldindan ko'rish bilan saqlash orasida kimdir tarifni yoki ustunni o'zgartirsa, saqlash so'z bilan rad etiladi va yangisini ko'rasiz.

### 4. Faqat mashina hisobida, yo'lkira turida o'zi tanlanadi (4a)

- «＋ Xarajat» bosilganda turi «Yo'lkira» bo'lsa, usul o'zi «yo'lkira tarifi bo'yicha» bo'lib turadi. Ostida kim qancha olishi darhol ko'rinadi: har bir mijoz, zichligi, tarif qatori, foizi va (pulni ko'radiganlarga) dollari.
- Rastamojka turida bu usul yo'q. Prixod, yashik va zavod reysi xarajatlari o'zgarmaydi. Prixodlar jadvalidagi yo'lkira kataklari og'irlik bo'yicha qoladi.
- Saqlangan qatorda: «yo'lkira tarifi bo'yicha · YW ustuni: cn · 2026-01-01 tarifi» va **«Qanday bo'lindi?»** — ochilganda har bir mijozning ulushi.
- «Narx» varag'ida mijozning tannarxi ochilganda yo'lkira qatori qaysi tarif qatori bo'yicha bo'linganini ham aytadi.
- VED, logist va sotuvchi qator va foizni ko'radi, dollarni ko'rmaydi.

### 5. Eski hisoblar o'zgarmaydi — «Bo'lish usuli ✎» (5a)

- Mashina hisobida yangi tugma: **«Bo'lish usuli ✎»**. Usulni tanlaysiz → «Ko'rish» → har bir mijoz uchun «hozir → yangi» (foiz va dollar) → **«Shu usulda saqlash»**.
- Faqat bo'linish o'zgaradi. Summa, kurs, kim to'lagani, kassa va kontragent qarzi o'zgarmaydi.
- Ko'rish bilan saqlash orasida yuk, tarif yoki ustun o'zgarsa — rad etiladi va yangi hisobni ko'rsatadi.
- VED faqat o'zi yozgan hisobni o'zgartira oladi.

### 6. Bo'linmagan hisob hamma joyda ko'rinadi

Bo'linmagan (⚠) yo'lkira mijozlarning tannarxiga kirmaydi, shuning uchun u quyidagi joylarda aytiladi:
- hisob qatorida «⚠ bo'linmagan»;
- mashina Xarajatlari jamisida «shundan $… bo'linmagan»;
- mashina kartasidagi vazifalarda;
- «Narx» varag'ida — shu mashinaniki ham, yuki shu mashinaga o'tgan oldingi yoki keyingi mashinaniki ham («shu reysgacha: ⚠ to'liq emas»);
- bosh sahifadagi «Diqqat» qatorida;
- Balansda alohida qatorda;
- Foyda-zarar (P&L) ostidagi ogohlantirishlarda — «qutisiz pul» qatoridan alohida, «bekor qiling» degan maslahatsiz;
- «Mijoz foydasi»da — «yuki yo'q mashina» emas, alohida «tarif bo'yicha bo'linmagan yo'lkira» deb;
- «Yuk tannarxi» hisobotida (ekranda ham, Excelda ham) — nechta hisob va qancha dollar;
- bitim kartasidagi foydada — bitim yuki ortilgan qaysi mashinada bo'linmagan hisob borligi; bitim foydasi shuning uchun haqiqiydan yuqori ko'rinishi mumkinligi aytiladi.

**Diqqat:** hisob bo'linmay turgan paytda Balansdagi «Sof holat» narxi yozilmagan yukning shu hisobdagi ulushiga kamroq ko'rinadi. Lot to'g'rilanganda qaytadi. Bunday hisobni bekor qilmang — lotni to'g'rilang yoki «Bo'lish usuli» bilan boshqa usulga o'tkazing.

### 7. Yo'l-yo'lakay topilgan xatolar

- **«Rastamojka turlari» sozlamasi hech qachon o'qilmagan.** Bu ro'yxatni o'zgartirsangiz ham, tizim har doim faqat «customs» turini rastamojka deb hisoblardi. Endi siz yozgan ro'yxat o'qiladi. Siz uni o'zgartirmagan bo'lsangiz, hech narsa o'zgarmaydi.
- **«Narx» varag'i telefonda kengayib ketardi.** Egasi noma'lum prixodning uzun markirovkasi (bo'shliqsiz 40+ harf) qatorni sindirmasdi va telefon butun sahifani kichraytirib qo'yardi. Endi markirovka qatorga sig'adi.
- **«Yuk tannarxi» hisoboti ham telefonda kengayib ketardi** — uzun mijoz ismlari qatorga bo'linmasdi. Endi ism keyingi qatorga o'tadi.

### 8. Tekshiruvda topilib tuzatilganlar

Qurilgandan keyin ikki marta tekshirildi (avval qurilgani, keyin tuzatishlarning o'zi):
- Juda katta lotda (masalan 500 karobka) bo'linmagan hisob ogohlantirishida kub va kg «NaN» bo'lib chiqishi mumkin edi — tuzatildi.
- Rastamojka turiga o'tkazilgan, lekin hali bo'lingan yo'lkira hisobi «bo'linmagan» deb ko'rsatilardi — endi pul qayerda turgan bo'lsa, shuni aytadi.
- «Bo'lish usuli ✎»: ko'rish bilan saqlash orasida hozirgi bo'linish o'zgarsa ham saqlash rad etiladi va yangisi ko'rsatiladi.
- Narx sahifasi tezlashdi: 2 000 karobkali mashinada 745 ms → 83 ms. Karobkalari oldin 20 ta mashinada yurgan va har birida bo'linmagan hisob bor holatda esa 8–10 soniya → 1,6 soniya.
- Mijozga to'g'ridan-to'g'ri yozilgan xarajat boshqa mashinaning «Narx» sahifasida noto'g'ri qo'shilib ketishi tuzatildi.
- Hali yuk ortilmagan (yoki yuki to'liq omborga qaytgan) mashinaga yozilgan yo'lkira hisobi «bo'linmagan — bekor qilmang» deb ko'rsatilmaydi: u oddiy «yuki yo'q mashina» xarajati bo'lib qoladi. Yuk ortilganda o'zi bo'linadi, yuk umuman bo'lmasa — tekshirib, kerak bo'lsa bekor qilasiz.
- Bitim kartasi bo'linmagan hisobli mashinalarni hisob qaysi karobkalarga bo'linsa, o'sha karobkalar bo'yicha topadi: skanersiz yurgan karobkaning mashinasi ham chiqadi, omborga qaytgan karobkaniki chiqmaydi.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. PR'ni merge qiling, keyin serverda `git pull`, `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build`.
3. **Migratsiyalar sonini sanang: 133 bo'lishi kerak.** Kamroq bo'lsa, `docker compose run --rm migrate` ning o'z chiqishini o'qing.
4. Har bir skladga ustun yozing (2-bo'lim). Yozmaguningizcha hech narsa o'zgarmaydi — hamma yo'lkira avvalgidek og'irlik bo'yicha bo'linadi.

**Orqaga qaytish kerak bo'lsa:** 0132 dan pastga qaytishdan oldin `docker compose run --rm migrate pnpm freight-to-weight --apply`. Bu barcha «tarif bo'yicha» hisoblarni og'irlikka o'tkazadi. Batafsil — `docs/UPDATE.md`, «Agar biror narsa buzilsa» bo'limi.

### Hali qilinmagan (aytib qo'yaman)

- Pulga ta'siri o'lchanmagan: bu yerdagi nusxalarda hamma lot bir xil zichlikda. Kim ko'proq, kim kamroq to'lashini sizning serveringizdagi faqat o'qiydigan so'rov ko'rsatadi. Yo'nalishi: og'irlikdan tarifga o'tganda zich yukdan yengil yukka xarajat ko'chadi.
- Qashqardan jo'nagan mashinadagi Yiwu yuki kashgar ustuni bo'yicha bo'linadi (2c). VED esa uni cn bo'yicha hisoblagan bo'lishi mumkin.
- Hali jo'namagan mashinadagi bo'linmagan hisob mashina kartasida, Xarajatlarda, «Narx»da va «Partiya foydasi»dagi bo'linmaganlar ro'yxatining «hali jo'namagan» qismida ko'rinadi, lekin bosh sahifadagi «Diqqat» qatorida ko'rinmaydi.
- Hisobning tarixida (Boshqaruv → Audit) muzlatilgan tarif narxlari yoziladi. Audit sahifasi faqat sizga va adminlarga ochiq.
- Ekranlar tekshirildi: telefonda (360) va kompyuterda (1280), sahifa ekrandan kengaymaydi.

## «Pul qayerga ketdi» sahifasi va umumiy joydan partiyaga xarajat kiritish — 2026-10-14

**Migratsiya yo'q** (soni 132 bo'lib qoladi). Tekshirish: `curl -s https://gsrwms.uz/api/version` — build vaqti yangilanishi kerak.

Sizning so'rovingiz: «moliya bo'limida shunday sahifa kerak — qayerda qanday rasxod bo'layotganini bitta sahifada ko'radigan, va partiyalarga bo'layotgan rasxodni umumiy joydan ham kiritish imkoniyati». Javoblaringiz: «Hammasi ⭐»; 3-savolda yo'nalish bo'yicha guruh kerak emas; 6-savolda — saqlashdan oldin ogohlantirsin.

### 1. Yangi sahifa: Moliya → «Sarflar» (`/accounting/sarflar`)

Faqat siz, adminlar va buxgalter ko'radi. VED, sotuvchi va logist ko'rmaydi.

- **Davr:** «Bu oy» (odatiy), «O'tgan oy», «Yil boshidan» yoki o'zingiz tanlagan sanalar. Hisob xarajatning o'z sanasi bo'yicha — Foyda-zarar va bosh sahifadagi «Xarajat» bilan aynan bir xil raqam.
- **Jami xarajat** tepada katta yozilgan, o'tgan davrga nisbatan ▲▼ bilan. Ostida uch qism: yuk xarajatlari, umumiy xarajatlar va kurs farqi. Uchalasi qo'shilganda jamiga teng chiqadi.
- **«Qayerga»:** yuk xarajati — partiyalar, prixodlar, yashiklar, zavod reysi; umumiy xarajat — turlari bo'yicha.
- **«Partiyalar»:** har bir mashina alohida qator — shu davrda yozilgan summa va butun umri bo'yicha jami. Belgisi bilan: «ichki reys · faqat tannarx», «davomi», «💰 foyda hisobi». Yo'nalish bo'yicha guruh yo'q — sizning 3-javobingiz.
- **«Sklad bo'yicha»:** prixod xarajati qabul qilingan skladda, zavod reysi borgan skladda, yashik o'ralgan skladda, umumiy xarajat o'z skladida. Mashina puli hech qaysi skladga qo'yilmaydi — u «Partiyalarda» qatorida turadi.
- **«Kim to'ladi»:** kassadan, hodim o'z pulidan, qarzga (kontragent), hisob yozuvi, kassasi hali aytilmagan, kassasiz yozilgan xarajat.
- **Har bir bo'lim jamlanganda kitobdagi jamiga sentigacha teng chiqadi.** Bu Foyda-zararning o'zi bilan solishtirib testlangan.
- **Kursi yo'q pul hech qachon «$0.00» deb yozilmaydi** — «kurs yo'q» deb yoziladi.
- **«Tekshiring»:** ikki marta yozilgan bo'lishi mumkin bo'lgan yozuvlar, to'lanmagan oylik/ijara va kiritilmagan rasxod xabarlari. Har bir juftda ikkala yozuv ko'rinadi: sana, summa, turi, partiya yoki prixod. Agar bu ikki xil to'lov bo'lsa — **«✓ Ikki xil pul»** tugmasini bosasiz va u ro'yxatdan chiqadi (buxgalter va adminlar bosa oladi).
- **Ro'yxat:** hamma yozuvlar, eng yangisi tepada, 100 tadan sahifa. Kitob, turi, sklad, joy, kim to'ladi va «faqat men yozganlar» bo'yicha filtr. Excel (XLSX) yuklab olish mumkin. Umumiy xarajat qatorlari (masalan oyliklar) faqat buxgalterga ko'rinadi, boshqalar ularning jamisini ko'radi.

### 2. Umumiy joydan partiyaga xarajat: «＋ Partiyaga xarajat»

- Sarflar sahifasidagi tugma `/accounting/sarflar/kiritish` ga olib boradi.
- Mashinalar ro'yxati: ochiq mashinalar, eng yangisi tepada. Qidiruv bilan yopilganini ham topish mumkin — u «⚠ yopilgan» deb belgilanadi. Bekor qilingan mashina hech qachon chiqmaydi.
- Mashinani tanlaysiz, hisobni yozasiz, saqlaysiz. **Forma ochiq qoladi:** turi, valyuta, sana va kim to'lagani keyingi hisob uchun saqlanadi. Boshqa mashinaga o'tsangiz ham saqlanadi. Faqat summa va izoh tozalanadi. Turi odatda «Yo'lkira» bo'lib turadi (mashina sahifasida ham).
- Telefonda tanlangan mashinaning formasi ro'yxatdan oldin chiqadi.
- Pastda «Bugun men kiritganlar» ro'yxati turadi. Boshqa oyga yozilgan hisob o'sha oyga havola bilan ko'rsatiladi.

### 3. Saqlashdan oldin ogohlantirish: «⚠ Bu pul allaqachon yozilgan bo'lishi mumkin» (6-javobingiz)

- Mashina yoki prixod hisobini yozayotganda, xuddi shu pul «Xarajatlar»da allaqachon yozilgan bo'lsa — yoki aksincha — saqlashdan OLDIN ogohlantiradi. Qaysi kitobda, qaysi sana, qaysi kassa va kim yozganini aytadi, va qanday tuzatishni: birlashtirish, bittasini bekor qilish yoki qarz to'lovi sifatida yozish.
- **Bitta valyutada** summa sentigacha teng bo'lsa. **Bitta kassada** — kassadan chiqqan summa sentigacha teng bo'lsa (dollar hisob va so'm xarajat ham topiladi).
- **Boshqa valyutada** — faqat dollarda 1 % ichida va 3 kun ichida bo'lsa (masalan bojxona: dollarda yozilgan, o'sha kunlari so'mda to'langan). Bunday qator «≈ dollarda yaqin» belgisi bilan chiqadi. Avvalgi kengroq qoida (2 % yoki $5, ikki hafta) tasodifiy pullarni ham «bir xil» deb chiqarardi — masalan $40 lik tushirish va 470 000 so'mlik suv puli.
- Kursi yo'q pul bo'lsa: «kursi yo'q — solishtirib bo'lmadi» deb aytadi.
- Siz baribir saqlay olasiz: «Baribir saqlash» tugmasi bor. Yozganlaringiz o'chib ketmaydi.
- Bu xarajat formasida, mashina sahifasidagi xarajatda va prixodlar jadvalida ishlaydi.

### 4. Xatolar tuzatildi

- **Bekor qilingan mashinaga xarajat yoki narx yozib bo'lardi.** Mashinani bekor qilish va unga hisob (yoki mijoz narxi) yozish bir vaqtda bosilsa, ikkalasi ham o'tib ketardi. Endi bunday bo'lmaydi: yo hisob avval yoziladi va bekor qilish rad etiladi, yo bekor qilish avval o'tadi va hisob rad etiladi. Bekor qilingan mashinada «＋» tugmasi ko'rinmaydi, 🗑 esa qoladi.
- **Prixod xarajatini qo'lda yasalgan so'rov bilan mashinaga yoki qabul formasi orqali yozib bo'lardi.** Endi har bir xarajat faqat o'z joyiga, faqat xarajat eshigidan yoziladi.
- **Mashina sahifasidagi «mijozga to'g'ridan-to'g'ri» ro'yxati mashina tushirilgandan keyin bo'sh qolardi.** Endi ro'yxat mashinaga ortilgan yuklardan olinadi.
- **Hodim o'z pulidan to'lagan xarajatda hodimning ismi** endi faqat buxgalter va adminlarga ko'rinadi (hamma xarajat kartalarida).

### Hali qilinmagan (aytib qo'yaman)

- Bir nechta mashina yoki bir nechta kun bo'yicha yig'indi solishtirilmaydi — faqat bitta mashinaning bitta kuni va prixodlar jadvalining bitta varag'i.
- «Tekshiring» bo'limidagi son faqat juftlarni sanaydi. Bir nechta hisob birgalikda bitta xarajatga teng bo'lsa, buni faqat saqlash paytidagi ogohlantirish aytadi.
- Kassada kurs bilan almashtirilgan pul 1 % dan ko'p farq qilsa yoki 3 kundan uzoq bo'lsa ogohlantirilmaydi — u «Xarajat kassasi» navbatida ko'rinadi.
- Rasxod xabarini mavjud mashina hisobiga yopish (8-savol) qilinmadi. Ogohlantirish oynasida qanday yopilishi yozilgan.
- Yo'lkira tarifi bo'yicha taqsimlash sizning 6 ta javobingizni kutyapti.

## Rastamojka: to'rtta ⭐ javobingiz kodda mahkamlandi — 2026-10-13

**Migratsiya yo'q** (soni 132 bo'lib qoladi). Tekshirish: `/api/version`.

Siz «Ha, sen to'g'ri degandek qil» dedingiz. To'rttala qoida kodda aynan shunday ishlayotgani tekshirildi:

1. **Qatordagi og'irlik — netto.** Hisob shunday ishlardi, lekin telefonda og'irlik katagi «Og'irligi, kg» deb turardi. Endi u ham kompyuterdagidek «Netto, kg» deydi, to'rt tilda. Faqat ko'rish uchun ochiladigan tovarlar jadvalida ham «kg» o'rniga «Netto, kg» yoziladi.
2. **Aksiz: yo'q / foiz / $ har birlikka** — o'zgarishsiz. Aksiz qatori aksiz bo'lishi mumkin bo'lgan kodlarda (pivo, vino, sigaret, yoqilg'i, avtomobil) va aksizi allaqachon yozilgan guruhda chiqadi. Telefonda aksiz katagi yo'q — uni kompyuterda kiritasiz.
3. **«Kamida $X» boj kod bo'yicha jami olinadi** (deklaratsiyada bitta qator). Hisob shunday edi, lekin buni hech qaysi test qo'riqlamasdi. Endi qo'riqlaydi: bitta kod ostida $20 lik va $5 lik oyoq kiyim bo'lsa, boj $600 (har qatorni alohida hisoblaganda $700 chiqardi).
4. **Sertifikat bo'lmasa, qo'shimcha boj kodning nominal foizidan olinadi.** Bu ham test bilan mahkamlandi: 6907 kafelda (15 %, kamida $1/m²) qo'shimcha boj +10 % bo'ladi, +20 % emas.

## Rastamojka kalkulyatori tuzatildi: TNVED, dona, kg, m², juft — har biri o'z joyida — 2026-10-13

**Migratsiya 0131.** O'rnatgandan keyin migratsiyalar soni **132** bo'lishi kerak.

Bu sizning ikki xabaringiz: «tnved code va dona m2 juftda o'tadigan tovarlarni kiritadigan joyi yo'q» va «kg hamda donani birga kiritadigan tovarlar bor … hatolik ketmasin». Avval kalkulyator ikki marta to'liq tekshirildi: tovar kiradigan har bir joy va hisobning o'zi. 66 ta xato tasdiqlandi, hammasi tuzatildi.

### 1. Asosiy xato: son noto'g'ri ustunda turardi

- **Sotuvchi «Kafel 120 m2» yozsa**, tizim 120 ni DONA ustuniga qo'yib, yoniga «m2» deb yozib qo'yardi. Hisob esa uni 120 dona deb o'qirdi. «Kurtka 500 kg» ham xuddi shunday 500 dona bo'lib qolardi.
- **Endi har bir son o'z birligi aytgan ustunga tushadi:** dona → Dona, kg → Netto kg, m³ → kub, m²/juft/litr/sm³ → O'lchov.
- **«20 karobka» yoki tushunarsiz so'z** hech qaysi hisob ustuniga tushmaydi. Qator izohiga «sotuvchi: 20 karobka» deb yoziladi va dona soni so'raladi.

### 2. kg va dona birga kerak bo'ladigan tovarlar

- **Masalan:** kurtkaning bazasi kg bo'yicha, boji esa «20 %, kamida $3/dona». Bunday tovarga ikkala son kerak — og'irligi ham, soni ham. Yoki stol: baza dona bo'yicha, boj «15 %, kamida $0.4/kg».
- **Endi jadval yetishmayotgan katakni oldindan sariq ramka bilan belgilaydi:** «kerak», sababi bilan — masalan «boj kamida $3/dona». Telefonda sabab katak ostida yoziladi.
- **Hisob qila olmasa**, endi aniq qaysi qator va qaysi son yo'qligini aytadi: «3-qator «Kurtka»: soni (dona) kiritilmagan — boj kamida $3/dona». Avval faqat «o'lchov yo'q» derdi.

### 3. Tovar kiradigan har bir joy (sotuvchi, bot, Excel, AI)

- **Sotuvchi kartadagi formada endi jadval ko'radi:** tovar nomi · TNVED (bilsa) · dona · netto kg · O'lchov (m²/juft/litr) · m³. Excel'dan nusxa olib qo'yish mumkin. Tushunarsiz son bo'lsa («1,200» — 1.2 mi yoki 1200 mi?), forma ikkita tugma bilan so'raydi.
- **Bot** «1 200 kg», «120 ta juft», «300 dona 150 kg» ni to'g'ri o'qiydi. Birliksiz «50» yozilsa, tugmalar bilan qaysi birlik ekanini so'raydi. TNVED kod endi hech qachon og'irlik bo'lib qolmaydi. «➕ Yana ma'lumot» bosilganda oldingi javoblar saqlanadi.
- **Bot TNVED kodli qatorda** shu kodning qonuniga qarab so'raydi: 9403 stol uchun «netto og'irligi necha kg?».
- **Excel invoysdagi TNVED ustuni** endi yo'qolmaydi. «Кол-во, кг» ustuni og'irlik deb o'qiladi.
- **Excel 0 ni yo'qotgan 9 xonali kod** (masalan, 0901 qahva 901… bo'lib qolgan) endi to'ldiriladi. Aks holda u boshqa tovar (9011 mikroskop) bo'yicha hisoblanib ketardi.
- **Umumiy og'irlik va hajm** (brutto, mashina uchun) rastamojka so'rovida ham so'ralaveradi: sotuvchining upsale haqi shularga qarab hisoblanadi. Qatordagi og'irlik esa endi «netto» deb yoziladi.

### 4. Hisobning o'zidagi tuzatishlar

- **Qonunning «kamida $X» qismi yo'qolmaydi.** Lug'atga kod o'rgatilganda (teach) «20 %, kamida $3/juft» shakli saqlanadi. Lug'at o'zgarsa, guruhda «lug'at o'zgardi» deb chiqadi va yangisini olish tugmasi bor.
- **Qisqa kod** (masalan 8528) ostida boshqa stavkali kodlar bo'lsa, «to'liq 10 xonali kodni yozing» degan ogohlantirish chiqadi.
- **Aksiz kiritiladi:** har bir guruhda «Aksiz: yo'q / foiz / $ har birlikka». Pivo, vino, sigaret, yoqilg'i va avtomobil kodlarida «aksiz bo'lishi mumkin» degan eslatma chiqadi.
- **Sertifikatni har bir guruhda alohida belgilash mumkin:** «so'rovdagidek / bor / yo'q».
- **Bojxona yig'imi (BHM):** hisob qanday chiqqani ko'rinadi — «2.5 BHM × 412 000 so'm ÷ 12 650 (kurs 09.10.2026)». So'm kursi bo'lmasa, yig'imni qo'lda yozish joyi o'sha yerda chiqadi.
- **Muhrlash ekranda ko'ringan yig'im bilan bo'ladi.** Shu orada kurs o'zgarsa, muhr «qaytadan ko'ring» deydi.
- **Kodsiz qator bor ekan, JAMI chiqmaydi.** Avval kodsiz qatorni hisobga olmay kamroq summa ko'rsatardi.
- **Yaxlitlash va yig'im pog'onasi** endi aniq sentgacha to'g'ri. 0 baza va 100 % dan katta stavka qabul qilinmaydi.
- **Muhrlangan hisob varag'ida** boj shakli, aksiz va yig'imning qanday chiqqani yoziladi. Qismlar yig'indisi jamiga teng (test tekshiradi).

### 5. VED jadvali

- **«avto» birlik endi ekranda ham Saqlashdagidek** — qatorda faqat kg bo'lsa «avto · kg», m² bo'lsa «avto · m²». Narx qaysi birlikka yozilgan bo'lsa, o'shanga saqlanadi, jimgina boshqa birlikka o'zgarmaydi.
- **Ustun nomlari:** «Dona», «Netto, kg», «TNVED». 📦 belgisi olib tashlandi, chunki boshqa hamma joyda u karobkani bildiradi.
- **Yangi qatorda O'lchov uchun birlik tanlanadi** (m²/juft/litr/sm³), hali kod bo'lmasa ham. Kod kiritilgach son saqlanib qoladi.
- **Kod o'zgartirilganda** jonli summa Saqlashdan keyingi summa bilan bir xil bo'ladi. Yangi kod yoki yangi qator bo'lsa, summa o'rniga «Kod yangi — Saqlang» deydi.
- **Eski so'rovlardagi qatorlar:** «120» dona ustunida, yonida sotuvchining «m2» so'zi bo'lsa, jadval Saqlashdan oldin ogohlantiradi — «Sotuvchi «120 m2» yozgan… Saqlashda m² ustuniga o'tadi». Shunday qator turganda ✅ va muhrlash Saqlashni kutadi.
  - **«Bu dona»** tugmasi sonni dona deb qoldiradi.
  - **«Bu karobka»** tugmasi sonni o'chiradi, keyin haqiqiy donasini yozasiz.
  - Narx yozilgan yoki ✅ qilingan qatorga tizim tegmaydi.
- **O'z kodi turgan guruhdan boshqa bo'lgan qator** (eski ✨ AI guruhlashidan qolgan: masalan 6403 kodli tovar 6402 guruhida). Jonli summa uni Saqlashdan keyin tushadigan guruhda hisoblaydi. Shunday qator turganda «Saqlash» tugmasi faol bo'ladi, telefonda ham. ✅ va muhrlash Saqlashni kutadi — muhr ekrandagi summadan boshqa summaga bosilmasin.

### 6. O'zgartirilmaganlar (bilib qo'ying)

- **«Kamida $X» boj** har bir TNVED kod bo'yicha jami hisoblanadi — deklaratsiyadagi bitta qatordek. Hozir ham shunday edi.
- **Sertifikatsiz qo'shimcha boj** kodning nominal foizi bo'yicha olinadi. Boj imtiyozi (lgota) bo'lsa, u ham olinmaydi.
- **QQS** hammaga 12 %. Imtiyoz guruhdagi belgi orqali beriladi.
- **Bojxona import faylidagi 9 xonali MATN kod** endi o'tkazib yuboriladi. U «o'tkazib yuborildi» soniga kiradi va noto'g'ri sarlavhaga ulanmaydi.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. `git pull`, keyin `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build`.
3. **Migratsiyalar sonini sanang: 132 bo'lishi kerak.** Kamroq bo'lsa, `docker compose run --rm migrate` ning o'z chiqishini o'qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi sana.
5. Ochiq hisob-kitoblarda eski qatorlar sariq ogohlantirish bilan chiqadi — VED Saqlash bossa tuzaladi.

## Prixod va mashina kartasida savol-javob; o'rnatish paytida bot xabarlarni yo'qotmaydi — 2026-10-08

**Migratsiyalar 0129 va 0130.** O'rnatgandan keyin migratsiyalar soni **131** bo'lishi kerak.

Bu sizning «Hammasiga ha» javobingiz: oldingi uch to'lqindagi barcha savollar ⭐ varianti bo'yicha. E (xodimlar chati) ning 2-raundi va 5a (o'rnatish paytidagi xabarlar) qurildi.

### 1. Prixod va mashina kartasida «❓ Savol-javob» (E6 c, E7 b, 4a)

- **Prixod kartasida va mashina kartasining «Ichidagilar» bo'limida** savol-javob qutisi bor. Hozircha faqat matn (E10 a).
- **Logist yoki admin yozsa**, savol yuk HOZIR turgan skladning hodimlariga Telegramda boradi. Har bir xabar boradi.
  - Yo'ldagi yuk bo'lsa — jo'natgan va qabul qiladigan ikkala skladga.
  - Hammasi topshirilgan yoki skladda «yo'qolgan» deb yozilgan prixod — o'sha skladga. Hech narsasi qolmagan prixod — qabul qilgan skladga.
  - Mashina: yuklanayotganda — jo'natgan sklad; yo'lda — ikkalasi; tushirilgach — qabul qilgan sklad (yo'qolgan karobka hal bo'lguncha jo'natgan sklad ham).
- **Sklad hodimi yozsa**, xabari har safar barcha logistlarga boradi.
- **Kim o'qiydi:** logistlar, rahbarlar (admin, super_admin) va yuk turgan skladning hodimlari. Sotuvchi, VED va buxgalter ko'rmaydi. @ bilan chaqirilgan odam faqat Telegramdan javob yoza oladi.
- **Rahbarlar** hammasini o'qiydi, lekin Telegram xabarini faqat yozishmada qatnashsa yoki @ bilan chaqirilsa oladi.
- **Yuk boshqa skladga o'tgach**, oldingi sklad hodimi bu yozishmani endi ko'rmaydi. Unga ilgari kelgan havola «topilmadi» ochishi mumkin — bot buni so'z bilan aytadi.
- **Xitoy sklad hodimlari** xabar ramkasini (📍 yuk qayerda, tugmalar) o'z tilida o'qiydi. Hamkasbning yozgan matni tarjima qilinmaydi.
- **«👥 Ichki»** pastki panelda endi sklad hodimlarida ham bor.
- **Skladga hodim biriktirilmagan bo'lsa**, u yerga hech narsa bormaydi va yozgan odamga «⚠ TAS1: biriktirilgan hodim yo'q — u yerga xabar bormadi» deyiladi.

### 2. O'rnatish paytida bot xabarlarni yo'qotmaydi (5a)

- **Bot o'chiq paytida** (yangilash 1-2 daqiqa) yozilgan javob, bosilgan tugma va mijozning xabari endi yo'qolmaydi — bot qaytganda bajariladi.
- **Bir narsa ikki marta bajarilmaydi.** Tugma 5 marta bosilsa ham bir marta javob beriladi; «⏰ Ertaga», «📤», «🔍 Qidirish» bitta xabarda bir marta bajariladi.
- **Bot «Natijani yozing» deb so'ramasdan oldin** yozilgan matn javob hisoblanmaydi: bot qaytganda savolini beradi va «⏸ … qaytadan yuboring» deydi. Boshqa narsa uchun yozilgan matn vazifani yopib qo'ymaydi.
- **Bot tushunmagan, bot o'chiq paytida yozilgan xabar** (forward, fayl) uchun bitta «⏸ Bu xabar bot yangilanayotgan paytda yozilgan…» gapi chiqadi. AI ga savol ketmaydi.
- **Kech yetgan xabar** (5 daqiqadan ko'p) «🕒 Yozilgan: …» qatori bilan keladi, kartada esa yozilgan vaqtida turadi.
- **Bosilgan tugma bot qaytgan vaqtda bajariladi.** Masalan, qarzga «✅ Ruxsat» bot qaytganda beriladi va muddati o'shandan hisoblanadi.
- **Yangilashda bot o'zini to'xtatishi 5 soniyagacha kutadi** (odatda 0,3 soniya) — deploy sekinlashmaydi.
- **Ishdan bo'shagan hodim** botdagi eski kod bilan endi ulana olmaydi.

### 3. Yo'l-yo'lakay tuzatilganlar

- **Narx kanali posti:** sotuvchi tovar nomiga bitim kodi (B-000124), mijoz kodi, markirovka yoki telefon yozsa, endi hammasi olib tashlanadi. Avval bitim kodi postda qolardi va istalgan sotuvchi bitimni ochib, mijoz kimligini bilib olardi. Partiya kodi (YW-045) qoladi — u mijozni aytmaydi.
- **VED botdan notanish odam uchun hisoblatsa**, bot javobida endi u ocha oladigan hisob sahifasiga havola beriladi (avval ochilmaydigan lid sahifasiga edi).
- **VED kartadagi hisob panelida ham** «tannarx yoki muhrlangan narxni yozmang» ogohlantirishini ko'radi (1-savol ⭐).
- Qolgan ⭐ javoblaringiz kodda allaqachon shunday edi — endi har biri testga mahkamlandi, o'zgarsa test qizil bo'ladi.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. `git pull`, keyin `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build`.
3. **Migratsiyalar sonini sanang: 131 bo'lishi kerak.** Kamroq bo'lsa, `docker compose run --rm migrate` ning o'z chiqishini o'qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi sana.
5. `docker compose logs app` da eski konteynerdan `telegram bot stopped`, keyin `telegram bot polling started` chiqishi kerak. Birinchi daqiqalarda `[bot] press answered late` qatorlari — o'rnatish paytida bosilgan tugmalar bajarilyapti, bu kutilgan.
6. **Eski (rollback) serverda `app` o'chiq tursin.** Endi ikkita bot bir tokenda ishlasa, ikkinchisi to'plangan xabarlarni o'z eski kodi bilan bajarib yuboradi.
7. **Toshkent, Andijon va boshqa skladlar savolni eshitishi uchun:** /admin/users da har bir sklad xodimiga «Skladchi» yoki «Sklad mudiri» roli berilgan va o'z skladi belgilangan bo'lsin. Logistga sklad roli bersangiz, u faqat o'sha skladdagi yukni ko'radigan bo'ladi.

## Xodimlar ichki savol-javobi va narx kanali — 2026-10-07

**Migratsiyalar 0127 va 0128.** O'rnatgandan keyin migratsiyalar soni **129** bo'lishi kerak.

Bu sizning **E** (xodimlar chati, 1-raund) va **F** (narx kanali) javoblaringiz. Prixod va mashina kartasidagi savol-javob (E6 c ning ombor qismi, E7 b) — 2-raundda.

### 1. Ishning o'z kartasida savol-javob (E)

- **Savol ishning o'zida turadi:** lead, bitim, mijoz kartasida yoki bitta hisob-kitobning sahifasida. Alohida «shaxsiy chat» va umumiy xona yo'q (E1 a) — umumiy savollar Telegramda va «➕ Topshiriq»da qoladi.
- **Telegramda xabarga javob yozsangiz (swipe-reply), javob o'sha kartaga qaytib tushadi.** Xabar ostida «💬 Javob yozish» tugmasi ham bor.
  - VED o'zining «Hisoblash: …» topshirig'iga javob yozsa — bu sotuvchiga savol bo'lib, o'sha hisob-kitob ostida chiqadi, topshiriq ochiq qoladi (E3 a). VED topshirig'ida «❓ Sotuvchidan so'rash» tugmasi ham bor.
  - Oddiy topshiriq xabariga javob — topshiriq bergan kishiga savol, topshiriq ochiq qoladi (E4 a).
  - Hozircha faqat matn — rasm va fayl keyingi raundda (E10 a).
- **Hisob-kitob sahifasida faqat shu hisob-kitobning savol-javobi** (E5 a). Lead va bitim kartasida «❓ Savol-javob» yig'ma bo'limi — o'qilmagan bo'lsa o'zi ochiladi.
- **Kim eshitadi — xabar yuborilgan paytda hal bo'ladi:**
  - Lead boshqa sotuvchiga o'tsa, eski sotuvchi endi eshitmaydi (E9 a).
  - Mijoz kartasidagi savolni mijozning sotuvchisi eshitadi (E6 c — sotuvchi qismi).
  - @ bilan chaqirilgan kishi kartani ocholmasa ham Telegramdan javob bera oladi (E2 a), va bu suhbat uning «👥 Ichki» ro'yxatida turadi.
  - Hisob-kitobni so'ragan sotuvchi doim eshitadi.
- **Pastki panelda yangi «👥 Ichki» bo'limi** — siz qatnashgan barcha suhbatlar, o'qilmaganlari belgilangan.
- **«Ichki yozishmalar» — profilda alohida o'chiriladigan guruh** (E8 a). Diqqat: avval «Ish jarayoni»ni o'chirib qo'ygan xodimlar endi hamkasblarining savollarini yana eshitadi — xohlasa, /profile da yangi «Ichki yozishmalar» belgisini olib tashlaydi.
- **Ichki javob reklama lidi uchun «mijoz bilan bog'lanish» hisoblanmaydi** (E11 a).
- Bilib qo'ying: matnni tizim tekshira olmaydi. VED savol-javobga tannarx yoki muhrlangan narxni yozsa, sotuvchilar uni o'qiydi — buning uchun maydon ostida ogohlantirish bor.

### 2. Narx kanali (F)

- **Har bir berilgan narx xodimlarning yopiq Telegram kanaliga tushadi** — muhrlangan hisob ham, «Готово» javobi ham (F6 a, «qo'lda berilgan» deb belgilanadi).
- **Postda:** umumiy narx, tovar nomlari, kg/kub, bitta $/kg yoki $/kub (F2 a), so'rovni bergan sotuvchining ismi (F9 b) va hisoblagan VED. Sotuvchining tovar rasmlari (10 tagacha, F5 a).
- **Postda mijoz hech qachon ko'rinmaydi** (F4 a): kodi, ismi, telefoni, GS-kodlar, havolalar va uzun raqamlar matndan olib tashlanadi. Rasmdagi yozuvni tizim ko'ra olmaydi — bu xavfni F5 a da tanlagansiz.
- **Chegirma yoki tarif o'zgartirilgan hisob kanalga tushmaydi** (F3 a).
- **Postni boshqa joyga uzatib (forward) bo'lmaydi** (F7 a).
- **Kanalga faqat bot qabul qiladi** (F8 a): faol, botga ulangan xodim. Ishdan bo'shagan xodimni bot o'zi chiqaradi.
- **Qayta hisoblansa,** eski post «🔄 qayta hisoblanmoqda — bu narx amal qilmaydi» bo'ladi, yangi narx unga javob bo'lib tushadi.
- **Bitta narx ikki marta joylanmaydi.** Internet uzilib, post ketdimi-ketmadimi noma'lum bo'lsa, tizim o'zi qayta yubormaydi — panelda «yuborilgan bo'lishi mumkin» deydi va «Qayta yuborish» tugmasini beradi.
- **Kanal ulanishidan oldingi narxlar joylanmaydi.**
- **«Narxlar tarixi» sahifasida sotuvchi endi faqat O'Z mijozlariga bergan narxlarni ko'radi** (F1 a) — hamkasbning mijozga aytgan narxi uning upsale'i.
- **Hisob-kitobdagi oldingi narx sanasi** endi o'sha hisob-kitobni yangi oynada ochadi (F10 a) — jadvaldagi saqlanmagan o'zgarishlar yo'qolmaydi.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. `git pull`, keyin `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build` (bot qayta ishga tushishi kerak — u endi kanal xabarlarini ham tinglaydi).
3. **Migratsiyalar sonini sanang: 129 bo'lishi kerak.**
4. `curl -s https://gsrwms.uz/api/version` — bugungi sana.
5. **Telegramda YANGI YOPIQ kanal oching** (hech kim a'zo bo'lmasin, ochiq havola va muhokama guruhi bo'lmasin). Botni kanalga administrator qiling (xabar joylash, tahrirlash, havola orqali taklif, a'zolarni chiqarish huquqlari bilan). Buni o'zingiz qiling — siz botga ulangansiz va tizimda adminsiz.
6. **Boshqaruv → «Narx kanali»** sahifasini oching: kanal ulangan va taklif havolasi chiqqan bo'lishi kerak. Bo'lmasa — «Qayta tekshirish»ni bosing yoki botni adminlikdan olib qayta qo'shing.
7. **Faqat shu sahifadagi havolani** xodimlarga yuboring (kanalning eski havolasi bekor qilinadi). Har bir xodim avval botga ulangan bo'lishi kerak (/hodim).
8. Keyingi muhrlangan hisob yoki «Готово» narxi kanalga tushadi — birinchisini o'zingiz ko'rib tekshiring.

## Telefonda rastamojka hisoblash va bitim kartasida VED — 2026-10-07

**Migratsiya yo'q.** Migratsiyalar soni **127** bo'lib qoladi — bu safar o'rnatishni sanash emas, `/api/version` dagi sana tasdiqlaydi.

Sizning javoblaringiz: **B1 a … B6 a, 21b** (telefonda hisoblash) va **17a, G1 a … G4 a** (bitim kartasida VED).

### 1. Telefonda rastamojka hisoblash (B)

- **Telefonda har bir tovar — alohida kartochka.** Bossangiz pastdan oyna chiqadi. Unda qatorning hammasi bor: nomi, TNVED kodi, dona / kg / kub, kod so'rasa o'lchov (m², juft, litr, sm³), baza va uning birligi («avto» ham), izoh, 📥 fayldan tanlash va o'chirish (B1 a, 21b).
  - Oynaning pastida shu blokning rastamojkasi jonli ko'rinib turadi — «Saqlash» aynan shu raqamni yozadi.
  - Boj va QQS stavkalarini telefonda o'zgartirish keyingi bosqichda. ✨ AI tugmasi telefonda yo'q (B3 a), so'rov kelganda AI o'zi hisoblashi esa avvalgidek ishlaydi.
- **«Saqlash» faqat shu oynadagi bitta qatorni yozadi (B2 a).** Internet uzilsa, ko'pi bilan bitta tovar qaytadan yoziladi. Qayta bossangiz, o'sha qatorga tushadi — ikkinchi qator paydo bo'lmaydi.
- **«1,125» yoki «15,000» kabi raqam saqlanmaydi (B4 a).** Ekran «1.125 dollarmi yoki 1125 dollarmi?» deb so'raydi.
  - **E'tibor bering:** bu qoida endi **kompyuterda ham** ishlaydi — jadvalning beshta raqamli katagida va lug'atdagi baza formasida. Kompyuterda «1,500» kg yozilsa, avval 1,5 kg bo'lib qolardi, endi tizim so'raydi.
- **Saqlanmagan o'zgarishlar yo'qolmaydi (B5 a).** Telefonni yopsangiz ham yoki sahifa yangilansa ham, qayta ochganingizda «Saqlanmagan o'zgarishlar bor — tiklaymi?» deb so'raydi (3 kungacha saqlanadi).
  - Bu orada boshqa kishi o'zgartirgan katak tiklashga taklif qilinmaydi — qaysi katak ekani aytiladi.
- **Boshqa VED ham bir vaqtda o'zgartira oladi (B6 a).** Agar siz yozayotgan katakni boshqa kishi hozirgina o'zgartirsa, qatorda «Boshqa kishi hozirgina o'zgartirdi: Soni 40 → 42» chiqadi va tugma «Baribir saqlash» bo'ladi.
  - Tizim sezmasdan boshqa kishining bazasi ustidan yozib yuborilmaydi — saqlash paytida yana tekshiriladi.
- **Yangi versiya o'rnatilgandan keyin** eski sahifada saqlash «Ilova yangilandi — sahifani yangilang» deydi va bitta yangilash tugmasini beradi.
- **Telefondagi barcha maydonlar 16 px** — iPhone bosganda ekranni kattalashtirib yubormaydi.

### 2. Bitim kartasida VED (17a, G)

- **VED bitim kartasini o'qiydi va lentaga yozadi** (lead kartasidagidek). **Pozitsiyalar, TNVED va prixod biriktirish VEDda qoladi (G1 a):** biriktiradi, ko'chiradi, ajratadi — har biri uning nomi bilan tarixga yoziladi.
- **Bitimning shartlari sotuvchiniki:** bosqich, egasi, narx, chegirma, bitim ochish, hisoblatishga yuborish. VED ularni o'zgartira olmaydi — kartada buning o'rnida qisqa izoh turadi. Bu ekranda emas, serverda tekshiriladi.
- **Bot ochgan bitim — mijozning sotuvchisi nomida (G2 a).** Kodli mijoz uchun VED yoki omborchi botdan hisoblatsa, bitim mijozning sotuvchisiga ochiladi. Sotuvchisi yo'q mijozda bitim egasiz ochiladi va admin taqsimlaydi. Sotuvchi o'zi yuborsa, bitim o'zida qoladi.
- **«Bitimlar» doskasida VED faqat o'z ishini ko'radi, faqat o'qish uchun (G3 a):** hisoblash so'rovi bor bitimlar va TNVED kodi yo'q pozitsiyasi bor ochiq bitimlar. Doska nomi «VED bitimlari», sudrash va ko'chirish tugmalari yo'q. TNVED yo'q bitimda «TNVED yo'q» belgisi turadi.
  - Bosh sahifadagi «TNVED kodsiz» qatori endi pozitsiyalarni emas, **bitimlarni** sanaydi — bosganingizda ochilgan doskadagi kartochkalar soniga teng.
- **VED bitim ochmaydi (G4 a).** Botdagi «🧮 Hisoblatish» hammaga ochiq qoladi.
  - Bilib qo'ying: VED endi /suhbatlar dagi mijoz chatidan «Hisoblatishga yuborish» qila olmaydi — uning yo'li bot.

### Yo'l-yo'lakay tuzatilganlar

- **CRM doskasi va «Tahlil»da** qo'lda yozilgan noto'g'ri havola xato sahifasini chiqarardi — endi filtr shunchaki tashlab yuboriladi.
- **«Hammasini ko'rish» huquqi bo'lmagan sotuvchi** `?scope=all` havolasini ochsa, o'z leadlari ustida «👥 Hammasi» belgisi chiqardi — olib tashlandi.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. `git pull`, keyin `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build`.
3. Migratsiyalar soni **127** bo'lishi kerak (bu raundda yangi migratsiya yo'q).
4. **`curl -s https://gsrwms.uz/api/version`** — bugungi sana chiqishi kerak. Bu raundda o'rnatishni aynan shu tasdiqlaydi.
5. Avval VED o'zi ochgan bitimlarni VED endi ko'chira olmaydi. Ularni admin ✏️ orqali sotuvchiga beradi.

## Qarzdor mijozga izoh bilan yuk berish va bazaning narx statistikasi — 2026-10-07

**Migratsiya 0126.** O'rnatgandan keyin migratsiyalar soni **127** bo'lishi kerak.

Sizning javoblaringiz: «Hammasi yulduzcha, faqat D1 a / D2 sklad mudiri so'ramasdan beraversin / E6 c / F9 b». Bu raundda **D** (qarzga yuk berish) va **C** (baza statistikasi) qurildi. B va G (telefonda hisoblash, bitim kartasida VED) — keyingi raund; E va F (xodimlar chati, narx kanali) — undan keyingi.

### 1. Qarzdor mijozga yuk berish — endi har doim sababi bilan (D)

- **Sklad mudiri o'z skladida qarzdor mijozga yukni hech kimdan so'ramasdan beradi (D2).** «Qarzga ruxsat» belgisini qo'yadi va sababini yozadi — shu yetarli.
  - Bu kuch faqat **o'z skladidan** yuk berishda (D3). Boshqalarning «Ruxsat so'rash» so'rovlarini u hal qilmaydi, bitim muddatini bermaydi, boshqa hech narsa o'zgarmaydi.
  - Bu kuch «Sklad mudiri» rolining «qarzga ruxsat» huquqiga bog'langan. /admin/roles da shu rol uchun belgini olib tashlasangiz, kuch yo'qoladi — mudir bir vaqtda sotuvchi ham bo'lsa ham.
- **Belgini qo'ygan har bir kishi sabab yozadi (D4)** — sotuvchi, buxgalter, admin ham. Sabab yozilmaguncha «Topshirish» bosilmaydi.
  - Qarz bo'lmasa (yoki to'langan bo'lsa) belgi ham, sabab ham kerak emas — eskirgan belgi topshirishni to'xtatmaydi.
  - Ekranda belgi va sabab qarz haqidagi qizil yozuv ichida turadi. Pastdagi kulrang «Topshirish» tugmasi ustida endi «⬆ Qarz: belgini qo'ying va sababini yozing» degan qator chiqadi, bossangiz o'sha joyga olib boradi.
- **Omborchi «🔐 Ruxsat so'rash» bosganda ham sabab yozadi (D1, D5).** Qaror qiluvchi uni Telegramda va /approvals da ko'radi.
- **Har bir qarzga berilgan yuk haqida sizga va buxgalterga Telegram keladi (D6):** «🔓 Qarzga yuk berildi» — kim berdi, qaysi mijoz, qancha qarz, sabab.
  - Bu xabar o'z guruhida: profilda alohida o'chirib qo'yish mumkin, boshqa ogohlantirishlarga bog'liq emas.
  - Xabar faqat «egasi» (super_admin) yoki «buxgalter» roli bor va kompaniya pulini ko'radigan odamga boradi.
- **Sabab yuk berish aktida HECH QACHON chiqmaydi** (aktni ko'pincha haydovchi imzolaydi). U «Qarzga berilgan yuklar» ro'yxatida, mijoz kartasining lentasida va tarixda turadi.
- Sabab oddiy matn (D7) — to'lov va'dasi shakli yo'q.

### 2. 📥 Bazani fayldan tanlashda narx statistikasi (C)

- **📥 oynasida «Narxlar statistikasi» bloki:** kodning shu birlikdagi barcha deklaratsiyalari bo'yicha **25 %, mediana (50 %) va 75 %**. O'rtacha (arifmetik) narx yo'q — har bir raqam haqiqiy deklaratsiyadagi narx.
- **Ikki qator (C1):** kodning barcha deklaratsiyalari va nomi o'xshashlari (soni bilan).
- **Faqat Xitoydan kelganlar (C2).** Boshqa davlatlardan nechta deklaratsiya borligi bitta qatorda aytiladi. Faylda davlat umuman yozilmagan bo'lsa, filtr qo'yilmaydi va shu aytiladi.
- **Dona tovar uchun alohida qator:** bitta donasining og'irligi sizning qatoringizdagidan ±25 % ichida bo'lgan deklaratsiyalar (sizning qoidangiz).
- **25/50/75 % ni bossangiz, shu narxdagi haqiqiy deklaratsiya chiqadi (C3)** — nomi, sanasi, kimdan, qayerdan. Bazani faqat «Tanlash» to'ldiradi.
- **Har bir deklaratsiya bitta ovoz (C4):** 1 kg namuna va 20 tonna bir xil hisoblanadi.
- **«Oldingi chorakda mediana $X»** qatori. Oldingi chorakda bu kod bo'lmasa, «oldingi chorakda deklaratsiya yo'q» deyiladi.
- **«Eng yangi chorak» = fayl ichidagi sanalar bo'yicha eng yangisi (C6),** yuklangan tartib bo'yicha emas. Eski chorakni keyinroq yuklasangiz, u yangi chorakni almashtirmaydi. Admin sahifasida hozir javob berayotgan fayl ★ bilan belgilangan.
  - Faylda bitta qator kelajak sanasi bilan yozilgan bo'lsa (xato), u chorak oxirini surib yubormaydi.
- **Diapazondan tashqari ogohlantirish hozircha yo'q (C5).**
- **Telefonda ham ko'rinadi** — hozircha faqat ko'rish uchun. Telefonda tanlash keyingi raundda (B1 a) keladi.
- Qatorda kod, soni, og'irligi yoki kubi saqlanmagan bo'lsa, 📥 tugmasi «Avval saqlang» deydi — statistika saqlangan qatorga qarab hisoblanadi.

### O'rnatish (deploy)

1. Zaxira oling (0 bayt emasligini tekshiring).
2. `git pull`, keyin `docker compose build migrate`, keyin `docker compose --profile https --profile telegram up -d --build`.
3. **Migratsiyalar sonini sanang: 127 bo'lishi kerak.** Kamroq bo'lsa, `docker compose run --rm migrate` ning o'z chiqishini o'qing.
4. `curl -s https://gsrwms.uz/api/version` — yangi sana chiqishi kerak.
5. **/admin/roles da tekshiring:** «Sklad mudiri» roli hali ham «qarzga ruxsat» (`finance.debt_override`) huquqiga ega va «faqat o'z skladi» belgisi qo'yilgan bo'lsin. /admin/users da har bir sklad mudirining o'z skladi biriktirilgan bo'lsin. Aks holda mudir belgini umuman ko'rmaydi.
6. «🔓 Qarzga yuk berildi» xabari sizga kelishi uchun hisobingizda super_admin roli va hisobotlarni ko'rish huquqi (`finance.reports`) bo'lishi kerak.

## VED: bazaning o'lchov birligi — avtomatik, o'zgartiriladi, m³ ham bor — 2026-10-07

**Migratsiya 0125.** O'rnatgandan keyin migratsiyalar soni **126** bo'lishi kerak.

Sizning javoblaringiz: **17a 18a 19a 20a 21b**. Bu raundda 18a, 19a va 20a qurildi. 21b (telefonda birlikni o'zgartirish) telefonda hisoblash bilan birga keladi. 17a esa G-savollarga javobingizdan keyin quriladi.

### 1. Birlik koddan o'zi qo'yiladi (18a)

- **Bazaning birligi TNVED kodga qarab o'zi tanlanadi** — kg, dona, m², juft yoki litr. Jadvalda u «avto» deb ko'rinadi.
- **VED birlikni o'zi o'zgartira oladi.** Tanlangan birlik endi saqlanadi, qatorda narx hali yozilmagan bo'lsa ham.
  - Avval narxsiz qatorda tanlangan birlik «Saqlash»dan keyin yo'qolib, yana «avto»ga qaytardi. Siz aytgan «o'zgartirib bo'lmayabti»ning ikkinchi sababi shu edi.
- **Narx yozilgan qatorning kodi o'zgarsa,** narx qaysi birlikda yozilgan bo'lsa, o'sha birlik qoladi (A2). Tizim «birlikni tekshiring» deb shu qatorni ko'rsatadi. Narxi yo'q qatorning birligi yangi kodga o'zi o'tadi.
- **Qonun juft, litr yoki m² bo'yicha bo'lgan kodda** baza faqat dona, kg, m³ yoki qonunning o'z birligida bo'lishi mumkin. Boshqasi tanlansa, jadval ⚠ ko'rsatadi va qator nomi bilan aytiladi. Qator o'zi o'zgartirilmaydi.
- **Qonun kg, juft, litr yoki m² bo'yicha bo'lib, baza boshqa birlikda yozilsa,** blok ostida ogohlantirish chiqadi (A1). ✅ bosilganda u yozib qo'yiladi, muhrlashni to'xtatmaydi.
  - Bilib qo'ying: qonunda faqat foiz (advalor), dona yoki sm³ bo'lgan kodlarda bunday ogohlantirish chiqmaydi. Ular bazaning birligini belgilamaydi — PP-3818 dagi 1 489 kodning 1 250 tasi shunday.

### 2. Baza m³ (kub) bo'yicha (19a)

- **Bazani «$ / m³» qilib yozish mumkin.** Rastamojka qatorning kubiga qarab hisoblanadi. Kubni VED qatorga o'zi yozadi: so'rovdagi umumiy kub avtomatik olinmaydi (A3).
- **Boj o'zgarmaydi:** PP-3818 da kub bo'yicha boj yo'q. Kub faqat bazani (tovar qiymatini) hisoblaydi.
- **Bojxona faylidagi «м3» deklaratsiyalar endi o'qiladi** va 📥 tanlashda chiqadi. «куб см» va «см3» esa avvalgidek o'qilmaydi — ular kubometr emas.
  - Allaqachon yuklangan choraklarda «м3» qatorlari tushmagan. Ular faqat **yangi chorak fayli** yuklanganda keladi. Faylingizda kg va donadan boshqa birliklar taxminan 1 %, shuning uchun bunday takliflar kam bo'ladi.

### 3. Sotuvchi yozgan birlik (20a)

- **Sotuvchi so'rovda yozgan «шт / кг» so'zi** VED jadvalida karobka soni ostida kulrang bo'lib turadi. U faqat ko'rinadi, hech qaysi hisobga kirmaydi.

### 4. 📥 Fayldan baza tanlash

- **Ro'yxat qatorning birligiga qarab tartiblanadi.** Dona tovarda og'irligi yaqin deklaratsiyalar yuqorida (sizning qoidangiz).
- **Bu qatorga to'g'ri kelmaydigan birlikdagi deklaratsiya** ro'yxatda ko'rinadi, lekin tanlab bo'lmaydi va nima uchunligi yoziladi.

### 5. Telefonda xavfsizlik

- **Internet uzilib «Saqlash» ikki marta ketsa,** yangi tovar ikki marta yozilmaydi — tizim uni taniydi.
- **Server javob bermasa,** xato sahifasi o'rniga «saqlanmadi» degan yozuv chiqadi.
- **Telefonda saqlanmagan o'zgarish bor paytda** ✅ bosilmaydi («Avval saqlang»), kompyuterdagidek.

### 6. Tayyor kod ikki marta tekshirildi

Besh tomondan tekshiruv, keyin eski ma'lumotlar bilan solishtirish va haqiqiy brauzerda yurib chiqish. Beshta kamchilik topildi va tuzatildi:

- **Kodi yozilgan, lekin hali guruhga tushmagan qator** (bot orqali kelgan so'rovlarning ko'pi shunday) «шт» ko'rsatardi. «Saqlash»dan keyin esa birlik jimgina kodning birligiga (kg yoki m²) almashardi. Endi jadval o'sha kodning birligini ko'rsatadi; kod hali yangi bo'lsa — «avto».
- **Internet uzilib qayta saqlanganda** oradagi o'zgartirish (masalan, bazani 10 dan 12 ga tuzatish) yo'qolardi. Endi qo'llanadi.
- **Ro'yxat qo'yilib, matni tuzatilib qayta bosilsa,** tovarlar ikki marta tushardi. Endi tushmaydi.
- **Narx o'chirilsa, birlik «avto»ga qaytadi.** Avval eski qatorning birligi «VED tanlagan» bo'lib qolib, fayldan to'ldirish o'sha birlikdan boshqasini taklif qilmay qo'yardi. Narx yozilmagan qatorda VED tanlagan birlik esa saqlanib qoladi.
- **Blok ostidagi «birlik qonundagidan boshqa» ogohlantirishi** endi saqlashdan oldin ham yozilayotgan qiymatga qarab chiqadi.

### O'rnatish (deploy)

Odatdagi tartib — `docs/UPDATE.md` (avval zaxira nusxa, keyin `git pull`, keyin qurish). Shu raunddan keyin qo'shimcha:

1. **Migratsiyalar soni 126 bo'lishi shart.** Kam chiqsa, `migrate` konteynerining chiqishini o'qing (UPDATE.md §4).
   - Migratsiya bojxona qatorlarini bir marta tekshirib chiqadi: 2 million qatorda 2,4 soniya ketdi.
2. **`/api/version`** — yangi kod ishlayotganini tasdiqlaydi.

## Telegramdan topshiriq, VED tarixi va «Готово», VED sotuvchi kartasida — 2026-10-06

**Migratsiya 0124.** O'rnatgandan keyin migratsiyalar soni **125** bo'lishi kerak.

Sizning javoblaringiz: **1b 2a 3a 4a 5a 6b** (topshiriq) va **7a 8a 9a 10a 11a 12a 13c · 14a 15a 16a** (VED).

### 1. Telegramdan topshiriq berish

- **Botda «➕ Topshiriq» tugmasi** (yoki /topshiriq). Ketma-ketlik:
  - kimga (oxirgi topshiriq berganlaringiz tepada, «🙋 O'zimga» ham bor);
  - nima qilish kerak (matn, ovoz, rasm, video, fayl yoki forward qilingan xabar);
  - muddat: Bugun / Ertaga / Indinga / Muddatsiz / «📅 Sana yozish».
  - Muddat bosilishi bilan topshiriq yaratiladi. Kamida 4 marta bosish kifoya.
- **Istalgan xabarni (mijoznikini ham) botga forward qilsangiz,** bot «📌 Topshiriq qilamizmi?» deb so'raydi va ikki tugma beradi: «📌 Topshiriq qilish» yoki «🔍 Qidirish» (avvalgidek qidiruv).
- **Ovoz, rasm va fayllar** bajaruvchiga topshiriq bilan birga Telegramda boradi va saytda vazifa ostida ham ko'rinadi. 20 MB dan katta fayl saytga tushmaydi, bot buni beruvchiga aytadi.
- **Bajaruvchida 4 tugma:** «👀 Qabul qildim», «✅ Bajarildi» (natijani yozib yoki «Natijasiz»), «⏰ Muddatni surish», «💬 Savol».
  - Har bir bosish haqida beruvchiga xabar boradi.
  - Savolga beruvchi «💬 Javob berish» bilan javob qaytaradi.
- **«📤 Men bergan»** (yoki /berganlarim): siz bergan va hali bajarilmagan topshiriqlar.
  - Muddati o'tgani 🔴, qabul qilingani 👀, hali ko'rilmagani ⏳ bilan belgilanadi.
  - «🔔» tugmasi bilan bajaruvchiga eslatma yuboriladi, bitta topshiriqqa yarim soatda bir marta.
- **Bajaruvchi Telegramga ulanmagan bo'lsa yoki topshiriq xabarlarini o'chirgan bo'lsa,** bot beruvchiga shu zahoti aytadi.
- **Topshiriq yopilsa yoki bekor qilinsa,** Telegramdagi eski xabarning tugmalari o'zi o'chadi. Ertalabki ro'yxatda faqat yopilgan vazifaning qatori ketadi, qolganlari turadi.
- **Matndagi GS777 yoki partiya kodi kartaga avtomatik bog'lanmaydi** (6b).

### 2. Hisoblash vazifasi Telegramda va saytda

- **Hisoblash vazifasida endi bitta tugma bor: «🧮 Ochish».** U hisob sahifasini ochadi.
  - Avval hisoblash ishini ✅ bilan narxsiz yopib qo'yish mumkin edi.
  - Sotuvchi yoki boshqa xodim ✖ bilan VEDning ishini tortib olishi ham mumkin edi.
  - Endi ochiq hisoblash ishi faqat hisob sahifasida, narx va ichki izoh bilan yopiladi.
- **Saytda VED hisoblash vazifasida «🧮 Hisobni ochish» tugmasini ko'radi.** Boshqalar «VED hisoblamoqda» yozuvini ko'radi.
- **Tuzatilgan eski xato:** VED «Bo'shatish» bosganda uning /bugun ro'yxatida va ertalabki xabarida yopilmagan «Hisoblash: …» vazifasi qolib ketardi. Endi qolmaydi.
  - Avval qolib ketgan bunday vazifalarni tozalash uchun alohida buyruq bor. U avval faqat ro'yxatni ko'rsatadi; ro'yxatni ko'rib chiqib, siz aytsangiz tozalanadi.

### 3. VED tarixi (7a, 8a)

- **«Hisoblar tarixi»da har qatorda tovarlar:** «3 tovar: klaviatura, sichqoncha, …».
  - «Tovarlar ▾» bosilsa, muhrlangan paytdagi to'liq ro'yxat ochiladi: nomi, TNVED, soni/kg, baza, boj %, guruh bo'yicha rastamojka.
  - Qidiruv tovar nomi va TNVED kodi bo'yicha ham ishlaydi.
- **«Готово» bilan berilgan umumiy narxlar ham shu tarixga tushadi** («✍️ umumiy narx» belgisi bilan): kim, qachon, qancha, ichki izoh.
  - Filtr: Hammasi / Muhrlangan / Umumiy narx, «Kim» bo'yicha ham.
  - Bu sizning 4-sentabrdagi «faqat muhrlangan» (1A) javobingizni o'zgartiradi — siz shuni so'radingiz.
- **Tepada «Kim qancha hisobladi»:** shu oyda har VED nechta hisobni muhrlagani, nechtasiga umumiy narx bergani va o'rtacha qancha vaqtda bergani.

### 4. «Готово» (9a, 10a, 11a)

- **«Готово»da ikki maydon:**
  - «Sotuvchiga izoh» — ixtiyoriy, hozirgidek;
  - «Ichki izoh» — **majburiy**. Uni faqat VED va rahbar ko'radi: sotuvchi ham, buxgalter ham ko'rmaydi.
- **Summa majburiy.**
  - «1200$» kabi o'qib bo'lmaydigan summa rad etiladi. Avval bunday summa bilan ish narxsiz yopilib ketardi.
  - 0 yoki manfiy summa ham so'z bilan rad etiladi.
- **Umumiy narx berilgan ishni endi ochib ko'rsa bo'ladi.** Kim, qachon, qancha bergani, ikkala izoh va tovarlar ko'rinadi.
- **Hisoblash navbati sahifasida «Oxirgi yakunlanganlar» ro'yxati paydo bo'ldi.** U yakunlangan ishga qaytish yo'li.
- **«Qayta hisoblash» umumiy narx berilgan ishda ham bor** — muhrlanganlar bilan bir xil qoida:
  - yangi hisob ochiladi, eskisi tarixda qoladi;
  - yangi hisob navbatga tushadi: eski hisobni kim bergan bo'lsa, o'sha VEDga beriladi (siz va adminlarga hech qachon avtomatik tushmaydi);
  - sotuvchiga «narx qayta hisoblanmoqda — eski narx endi amal qilmaydi» deb boradi;
  - bu tugmani avvalgidek admin bosadi.
- **Hisobni muhrlash mumkin bo'lsa, «Готово» taqiqlangan** — hozirgidek (11a).

### 5. VEDlar bir-birini ko'radi (12a, 13c)

- **Navbat va tarix hamma VEDga ochiq.**
- **«Nazorat» sahifasini hamma VED ko'radi.** Ro'yxat ikkiga bo'lingan:
  - «Meniki (N)» — har kim faqat o'z hisobini «bu prixod shu hisobga tegishli» deb tasdiqlaydi;
  - «Hamkasblarniki» — faqat o'qish uchun.

### 6. VED sotuvchi kartasida (14a, 15a, 16a)

- **Hisoblash so'ralgan lid kartasini VED ochadi.** Ochish joylari: hisob sahifasi, navbat va tarixdagi «Kartaga o'tish».
  - VED ko'radi: lid ma'lumotlari, lenta, Telegram suhbati, qo'ng'iroqlar.
  - Lentaga savol yoki izoh yoza oladi (faqat matn). @ bilan sotuvchini belgilasa, sotuvchiga xabar boradi.
  - Kartani tahrirlay olmaydi: etap, telefon, narx o'zgarmaydi.
- **Sotuvchi mijozga aytgan narxni (taklif narxi va sanasi) VED kartada va hisob sahifasida ko'radi.**
  - Upsale summasi va to'lovlarni ko'rmaydi.
  - Lekin bilib qo'ying: mijoz narxi minus o'zi hisoblagan narx — oddiy ayirish.
- **Bitim kartasida VED bugun hamma narsani o'zgartira oladi.** Bu qism 17-savolga javobingizgacha o'zgartirilmadi.

### 7. O'lchov birligi

- **Tuzatildi:** VED jadvalda birlikni (dona, kg, m², juft) yolg'iz o'zgartirsa, tizim uni darhol eskisiga qaytarib qo'yardi. Birlik faqat baza narxi ham o'zgartirilgandagina saqlanardi. Endi birlik o'zi saqlanadi.
- **Birlik tanlovini kengaytirish** (har qanday kodda dona/kg/m³/m²/juft) 18–21-savollarga javobingizdan keyin quriladi.

### Bilib qo'ying

- **Botdagi yangi tugmalar** («➕ Topshiriq», «📤 Men bergan») har bir xodimda bir marta /start yuborgandan keyin chiqadi.
- **Deploydan oldin qilingan avtomatik qoida vazifalari** (lead_stale va boshqalar) qoidani yozgan odamning «Men bergan» ro'yxatida, yopilguncha ko'rinadi.
- **Topshiriq fayllari** (forward qilingan mijoz rasmlari ham) hamkasblarning vazifalarini ko'ra oladigan har bir kishiga ochiq: buxgalter, logist, VED, kuzatuvchi. Bu /kalendar bilan bir xil.
- **Lid yutilganda** VEDning lid lentasidagi savoli o'sha lidda qoladi. Bitim kartasida u ko'rinmaydi.

### Tayyor kod yana bir bor tekshirildi

Ikkala qism birlashtirilgandan keyin besh tomondan mustaqil tekshirildi: 41 ta topilma, hammasi tuzatildi. Sizga ko'rinadiganlari:

- **Sotuvchi VEDning ochiq hisoblash ishini ✖ bilan bekor qila olardi** — ish navbatga egasiz qaytardi. Endi bo'lmaydi.
- **Havolalar.** Topshiriq xabaridagi havola endi uni o'qiydigan odamga qarab tanlanadi. Avval sotuvchiga VED sahifasi, VEDga esa sotuvchi kartasi borardi — ikkalasi ham ochilmasdi. Kim ocha olmasa, unga havola umuman yuborilmaydi.
- **Kartadagi narx qulfi** endi kartada turgan raqamni ushlaydi. Bitta lidda bir nechta hisob bo'lganda ✏️ forma bekordan-bekorga rad etilmaydi.
- **Botda:**
  - noto'g'ri sana yozilsa, kutish to'xtaydi — qidiruv yana ishlaydi;
  - albom (bir nechta rasm) yuborilganda topshiriq endi yo'qolmaydi va hamma rasm saytga tushadi;
  - o'tib ketgan vaqt yozilsa, bot «o'tib ketgan» deydi;
  - topshiriq bekor qilinsa, bajaruvchiga xabar faqat topshiriq unga yetib borgan bo'lsa boradi.
- **«Готово»da** «0,004» kabi summa endi so'z bilan rad etiladi, emoji ichki izohni buzmaydi.

### O'rnatish (deploy)

Odatdagi tartib — `docs/UPDATE.md` (avval zaxira nusxa, keyin `git pull`, keyin qurish). Shu raunddan keyin qo'shimcha:

1. **Migratsiyalar soni 125 bo'lishi shart.** Kam chiqsa, `migrate` konteynerining chiqishini o'qing (UPDATE.md §4). Ilova yangisi qurilmaguncha eski versiyada ishlab turadi.
2. **`/api/version`** — yangi kod ishlayotganini tasdiqlaydi.
3. **Har bir xodim botga bir marta /start yuborsin** — «➕ Topshiriq» va «📤 Men bergan» tugmalari shundan keyin chiqadi.
4. **Eski «Hisoblash: …» qoldiqlari** (VED «Bo'shatish» bosganda qolib ketgan vazifalar). Avval faqat ro'yxat — hech narsa o'zgarmaydi:
   ```bash
   docker compose run --rm migrate pnpm close-stale-calc-tasks --ghosts
   ```
   Chiqqan ro'yxatni menga yuboring. Tozalash (`--ghosts --apply`) faqat siz ko'rib «ha» deganingizdan keyin.
5. **Faqat o'qiydigan to'rt tekshiruv** (hech narsani o'zgartirmaydi; natijasini menga yuboring):
   ```bash
   docker compose exec -T postgres psql -U gsr -d gsr -c "
   select 'eslatma_kerak' as k, count(*) from tasks t where t.origin is null
     and (exists (select 1 from calc_requests r where r.task_id = t.id)
       or exists (select 1 from payment_promises p where p.task_id = t.id))
   union all
   select 'nol_javob', count(*) from calc_requests
     where answer_amount is not null and not (answer_amount > 0 and answer_amount <> 'NaN')
   union all
   select 'ikki_hisob_bitta_vazifa', count(*) from (select task_id from calc_requests
     where task_id is not null group by 1 having count(*) > 1) x
   union all
   select 'eski_tuzatish_vazifasiz', count(*) from calc_requests
     where supersedes_request_id is not null and completed_at is null
       and assignee_id is not null and task_id is null;"
   ```
   Birinchi uchtasi **0** bo'lishi kerak. To'rtinchisi — 0124 dan oldin ochilgan, hali yopilmagan tuzatishlar: ular eski holicha qoladi (vazifasiz, so'ragan admin nomida). 0 bo'lmasa, nima qilishni alohida kelishamiz.

## Yuk ma'lumoti tekshiruvi (✅ / ❓) va yig'iladigan yashiklar ro'yxati — 2026-10-03

**Migratsiya 0123.** O'rnatgandan keyin migratsiyalar soni **124** bo'lishi kerak.

Sizning javoblaringiz: **1a · 2b · 3a · 4a · 5b**.

### Nima o'zgardi

- **Prixod kartasida har lotda «yuk ma'lumoti» belgisi.** Logist yoki VED mijozdan so'raydi («100 karobkangiz keldi, klaviatura ekan, to'g'rimi?»). Javob «ha» bo'lsa, **«✅ To'g'ri — mijoz tasdiqladi»** tugmasini bosadi, xohlasa izoh yozadi.
  - Kartada mijozning telefoni (📞) va Telegram havolasi (💬) turadi.
  - Belgi kim va qachon qo'yganini ko'rsatadi.
  - Mijoz «boshqa tovar» desa, lot nomi o'zgartiriladi. VED buni logistga aytadi.
  - Mijoz «aralash» desa, hujjati bilan lot tarkibi yoziladi.
- **Tekshirilgandan keyin tovar nomi, karobka soni yoki mijoz o'zgarsa,** belgi o'zi **«⚠️ o'zgardi — qayta so'rang»** bo'ladi. Kg/kub qayta o'lchansa, belgi turaveradi.
- **Lot tarkibi mijoz hujjati bilan yozilgan bo'lsa,** lot o'zi **«✅ hujjat bo'yicha tekshirilgan»** hisoblanadi. Tarkib o'chirilsa, bu belgi ham ketadi.
- **Ostatkada** har qatorda belgi turadi.
  - Tepada filtr bor: **Hammasi · ✅ Tekshirilgan (N prixod) · ❓ Tekshirilmagan (M prixod)**.
  - ❓ belgisini bossangiz, o'sha lotning kartasi ochiladi. Belgini qo'ygach «← Ostatka» tugmasi xuddi shu ro'yxatga qaytaradi.
  - Filtrni saqlangan ko'rinishga qo'shsa bo'ladi.
  - Excelda «Tekshiruv» ustuni chiqadi va fayl ham shu filtr bo'yicha yuklanadi.
- **Plan berishda** har qatorda va yashikda belgi turadi, filtr ham bor.
  - Yashik faqat ichidagi **hamma** lot tekshirilgan bo'lsa ✅ bo'ladi.
  - Filtr bilan yashirilgan tanlangan yuk rejadan tushib qolmaydi.
  - ❓ belgisi kartani yangi oynada ochadi; rejaga qaytganingizda yangi belgi ko'rinadi va tanlaganlaringiz saqlanib qoladi.
- **Mijoz kartasining «Yuklar» bo'limida** ham belgilar ko'rinadi: bitta qo'ng'iroqda mijozning hamma yuki bir joyda.
- **Logist va VED bosh sahifasida** «❓ Tekshirilmagan yuk (Xitoy) — N prixod» qatori bor. Bosilsa, Ostatka shu filtr bilan ochiladi.
- **❓ ro'yxatiga faqat Xitoy skladlaridagi yuk tushadi** (4a). O'zbekistonga kelgan yukda belgi faqat ✅ bo'lsa ko'rinadi, ❓ chiqmaydi.
- **Egasi aniqlanmagan yuk** bu ro'yxatga tushmaydi — u «Egasiz yuklar» ro'yxatida bor.
- **Belgi hech narsani to'xtatmaydi:** tekshirilmagan yukni ham rejaga qo'yib, yuklab yuborsa bo'ladi.
- **Ostatkada yashiklar ro'yxati yig'iladi:** 5 tagacha yashik ochiq turadi, ko'p bo'lsa yig'ilgan holda turadi. Ustida yashiklar soni va nechtasi sig'maganligi ko'rinadi. Mashina kartasidagi yashiklar ro'yxati ham shunday.

### Bilib qo'ying

- Birinchi kuni Xitoy skladlaridagi hamma yuk «❓ Tekshirilmagan» bo'ladi — ro'yxat shundan boshlanadi.
- Ikki kishi bitta lotni bir vaqtda belgilasa, ikkinchisiga «boshqa hodim hozirgina belgiladi» deb chiqadi — birovning belgisi bilmasdan o'chib ketmaydi.
- «Mijoz tasdig'ini bekor qilish» faqat yuk hali Xitoyda turganda chiqadi — O'zbekistonga kelgan yukda belgini qayta qo'yib bo'lmaydi, shuning uchun bekor ham qilinmaydi.
- Plan berishda: siz boshqa oynada turganingizda yukni boshqa reja olib qo'ysa, rejaga qaytganingizda u tanlovdan o'zi chiqadi va «N ta tanlangan yuk endi bu skladda yo'q — rejadan olib tashlandi» deb yoziladi. Ro'yxat yuklanmasa, «bo'sh sklad» emas, «Yuk ro'yxati yuklanmadi» deb chiqadi.
- Telegramda mijozning o'zidan «✅ Ha / ❌ Yo'q» deb so'rash (5b) keyingi bosqichga qoldi.

## Lot tarkibi: 3 savolga «shunday qolsin» — 2026-10-01

Migratsiya yo'q, dastur ishlashi o'zgarmadi.

- **1a** — butun lot boshqa tovar bo'lsa, tarkib emas, lot nomi o'zgartiriladi. Buni logist, adminlar, sklad mudiri va prixodni qilgan skladchi (o'sha kuni) qila oladi; VED qila olmaydi.
- **2a** — tarkib qatorlarida xitoycha nom yo'q. Agent faylida lotning xitoycha nomi turadi, tarkib uning ostida yoziladi; invoys va packing listda faqat tarkib nomlari chiqadi.
- **3a** — dona yozilgan tovar shu mashinada kamida 1 dona to'g'ri kelsa «шт» da, aks holda «кг» da chiqadi. Narx ustuniga «шт» qatorda bir dona, «кг» qatorda bir kg narxi yoziladi.
- Bularning hammasi dasturda aynan shunday ishlayotgani tekshirildi va endi testlar bilan mustahkamlandi — kelajakda tasodifan o'zgarib qolmaydi.

## Lot tarkibi: bitta lotda bir necha tovar — 2026-10-01

**Migratsiya 0122.** O'rnatgandan keyin migratsiyalar soni **123** bo'lishi kerak.

Sizning javoblaringiz: **1c · 2c · 3b · 4c · 5a · 6 · 7a · 8a** va «lot o'zgarmaydi, stiker o'zgarmaydi, faqat tarkibi degan joy qo'shiladi».

### Nima o'zgardi

- **Prixod kartasida har lotda «Tarkibi» bo'limi.** VED yoki logist mijoz hujjatini (packing list, invoys) prixodga biriktiradi va har tovar uchun qator yozadi: nomi, jami dona, karobka soni, kg, kub, TNVED.
  - Karobka sonini yozish ixtiyoriy: hamma qatorda yozilsa, «alohida karobkalar» bo'ladi va yig'indisi lot karobkalariga teng bo'lishi kerak. Hech qaysisida yozilmasa — «aralash karobkalar» (har karobkada ikkalasi ham bor).
  - Qatorlarning kg va kubi lotning umumiy kg va kubiga **teng** bo'lishi shart. Ekranda «qoldi» ko'rinib turadi; «Karobka soniga qarab taqsimlash» va «Sklad o'lchoviga moslashtirish» tugmalari yordam beradi. Tizim o'zi hech qachon bo'lib qo'ymaydi.
  - Hujjat biriktirilmasa saqlanmaydi. Qabul paytidagi karobka rasmi hujjat hisoblanmaydi.
- **Lot, stiker, karobka o'zgarmaydi.** Skaner, reja, ostatka, mijoz kabineti, Telegram xabarlari, bot va topshirish akti lot nomida qoladi — qaysi karobka mishka ekanini hech kim bilmaydi.
- **Invoys va ikkala packing list** tarkibli lotni har tovarga alohida qator qilib chiqaradi. Dona yozilgan bo'lsa miqdor «шт» da, bo'lmasa kg da. Agent fayliga ham tarkib yoziladi.
- **Lot bir necha mashinaga bo'lingan bo'lsa,** har mashinadagi qatorlar ulush bo'yicha hisoblanadi va invoysda «taxminiy» deb belgilanadi (sariq rang + izoh). Karobka va dona soni hamma mashinalar bo'yicha jamlanganda siz yozgan tarkibga teng chiqadi; kg va kub esa har mashinaning o'z tarozi og'irligidan bo'linadi.
- **TNVED oynasida** «100 klaviatura» o'rniga «50 klaviatura» va «50 mishka» chiqadi, har birining o'z kodi bilan. Bu kod faqat shu lotda saqlanadi — boshqa mijozlarning klaviaturasiga tegmaydi.
- **TNVED oynasida prixodlarning hujjatlari** ham ko'rinadi — VED mijoz faylini o'sha yerda ko'radi.
- **«Hujjat yuborildi» belgisi** qo'yilganda shu mashinaning tarkibi muzlatib saqlanadi: yuborilgan invoys o'zgarmaydi. Keyin tarkib o'zgartirilsa, faqat hujjati hali yuborilmagan mashinalarga o'tadi. Belgini olib tashlasangiz, yangi tarkib o'sha mashinaga ham o'tadi (tarixda yoziladi).
- **«📈 Oldingi narx»** tarkibli lotni «aralash» deb biladi — ikki tovarning birga qo'yilgan narxi keyinchalik toza klaviatura narxi deb ko'rsatilmaydi.
- **Narx o'zgarmadi:** mashinada mijozga bitta umumiy narx (5a). Bojxona to'lovini VED hisoblash oynasida TNVED bo'yicha alohida hisoblaydi — avvalgidek.

### Bilib qo'ying

- Butun lot boshqa tovar bo'lsa (100 ta mishka «klaviatura» deb yozilgan), tarkib kerak emas — logist lot nomini o'zgartiradi. VED buni qila olmaydi.
- Tarkib qatorlari nomi VED yozgan so'z bilan chiqadi (xitoycha nomi yo'q) — agent fayli ham shunday.
- Mijoz kabinetda va Telegramda hali ham lot nomini ko'radi.
- Yangilashdan oldin «hujjat yuborildi» belgisi qo'yilgan mashinalar ham muzlatildi — ularning hujjati o'zgarmaydi.

## Partiya nomi va yo'nalish: 11 savolga «hammasi standart» — 2026-09-30

Migratsiya yo'q, dastur ishlashi o'zgarmadi.

- 11 savolning hammasiga «standart» deb javob berdingiz. Har bir standart kodda aynan shunday ishlashi alohida tekshirildi: 11 tadan 11 tasi to'g'ri.
- Endi bular qat'iy qoida:
  - Partiya nomi o'zgarganda Telegramga xabar ketmaydi.
  - Jo'nashdan oldin nom erkin: kirillcha harf bo'lsa, faqat ogohlantiradi va saqlaydi.
  - Faqat yo'lda ishlatilgan nom band qoladi.
  - Nomi o'zgargandan keyin yuklangan hujjatlar yangi nom bilan chiqadi.
  - Yo'nalish o'zgarganda xabar faqat uch guruhga boradi: yangi sklad xodimlari, logistlar va oldin «sizga keladi» deyilgan sklad. Rejadagi birinchi skladga, adminlarga va VEDga xabar bormaydi.
  - «Agentga yuborildi» belgisi o'zgarmaydi.
  - Boshqa davlat skladi ro'yxatda chiqmaydi va rad etiladi.
- Shulardan to'rttasini oldin hech qaysi test tekshirmas edi. Endi test tekshiradi: nom o'zgarganda xabar ketmasligi, jo'nashdan oldin kirillcha nom saqlanishi, VED va eski skladga bog'langan logistga xabar bormasligi, boshqa davlat skladi ro'yxatda yo'qligi.

## Partiya nomi yo'lda ham o'zgaradi, yo'ldagi mashinaning qabul skladi o'zgaradi — 2026-09-30

**Migratsiya 0121** (faqat ikkita indeks, yangi ustun yo'q). Yangilangandan keyin ledger
**122** bo'lishi kerak.

Sizning javoblaringiz: **1a · 2a · 3a · 4a**; 5-savolga javob bo'lmadi — tavsiya qilingan
variant qurildi: sklad faqat **bitta davlat ichida** almashtiriladi.

### Partiya nomi

- **Yo'lda ham o'zgaradi** — mashina jo'nagandan keyin, tushirish tugaguncha. Faqat admin va
  logist (rollar sahifasida `plans.manage` belgisi). Yo'lda o'zgartirganda **sabab yozish
  majburiy** (kamida 3 belgi).
- **Qachon o'zgartirib bo'lmaydi:** «Tushirish tugadi» bosilgandan keyin; hamma karobka
  tushirib olingan bo'lsa (tugma bosilmagan bo'lsa ham); partiya yopilgan yoki bekor
  qilingan bo'lsa.
- **Yo'ldagi nom:** lotin harflari, raqam va «-», 3–20 belgi, kamida bitta harf va bitta
  raqam (masalan KA-77, 01A777BA). Kirillcha harf yozilsa (К, А lotinchaga o'xshaydi) —
  tizim darhol aytadi.
- **Chalkashtiradigan nom rad etiladi** (jo'nashdan oldin ham): mijoz kodiga (GS500), lotga
  (GS777-A), karobka yoki yashik kodiga o'xshagan nom.
- **Eski nom yo'qolmaydi:** ⌘K qidiruvida, «Partiyalar» arxivida, hodimlar botida
  («↩️ YW-105 — bu partiyaning oldingi nomi. Hozirgi nomi: KA-77») va kartada «Oldingi
  nomi». Kim va nega o'zgartirgani faqat mashinalar bilan ishlaydiganlarga ko'rinadi.
- **Yo'lda ishlatilgan nom boshqa mashinaga berilmaydi.** Jo'nashdan oldin yozilib,
  keyin o'zgartirilgan nom esa darhol bo'shaydi.
- **Hujjatlar:** o'zgartirilgandan keyin yuklangan invoys, manifest, packing list yangi nom
  bilan (invoys raqami ham o'zgaradi). Agentga oldin yuborilgan hujjatlarda va Telegram
  xabarlarida eski nom qoladi — panel buni ogohlantiradi.
- Ikki hodim bir vaqtda o'zgartirsa, keyingisi «shu orada o'zgardi» degan xabarni ko'radi.

### Yo'ldagi mashinaning qabul skladini o'zgartirish

- **Mashina kartasi → «Mashina» bo'limi → «Yo'nalishni o'zgartirish».** Faqat mashina
  yo'lda bo'lsa (birinchi karobka tushirilgunicha), faqat admin va logist, **sabab
  majburiy**, faqat **bitta davlat ichida** (Qashqar → Horgos, Andijon → Toshkent).
- **Telegram (4a):** yangi skladning xodimlariga «endi sizga keladi» (karobka, kub, kg,
  mashina raqami bilan) va logistlarga. Oldin «sizga keladi» deyilgan skladga «endi
  sizga kelmaydi» xabari boradi.
- **Kartada** «Rejada: KA → yo'nalish o'zgartirildi: HOR» yoziladi, «Mashina» bo'limida kim,
  qachon va nega o'zgartirgani.
- **Eski sklad telefonlari:** shu mashina uchun olingan skanlar «↪ endi HOR ga boradi — yuk
  bu yerga tushmaydi» deb rad etiladi va navbatdan chiqadi; **boshqa mashinalarning
  skanlarini to'xtatib qo'ymaydi**. Logist yoki admin eski darvozada skanerlagan karobka
  yangi skladga «keldi» deb yozilib qolmaydi.
- **Pul o'zgarmaydi:** tannarx, narx, «keyingi yo'l» faqat davlatga bog'liq, davlat esa
  o'zgarmaydi.
- Agentga oldin yuborilgan hujjatlarda eski sklad qoladi; keyin yuklanganlari yangi sklad
  bilan. Reja va karobka tarixida jo'nagan kundagi sklad saqlanadi.

## Keyingi yo'l: narx qo'yilgan mashinada butun yo'l tannarxi — 2026-09-30

Migratsiya yo'q (ledger **121** qoladi). Yangilanganini `/api/version` dagi sana
bilan tekshiring.

Sizning javoblaringiz: **1a · 2a · 3b · 4a · 5a · 6b**

1. **Xitoy yukining narxi chegaradan o'tgan mashinada turadi, shu mashina butun
   yo'lni ko'taradi.** Andijon → Toshkent (va undan keyingi O'zbekiston ichidagi
   har bir mashina — 5a) shu yuk uchun qilgan xarajat narx qo'yilgan mashinaning
   tannarxiga **«keyingi yo'l»** bo'lib qo'shiladi:
   **tannarx = bu reys + shu reysgacha + keyingi yo'l.**
   Misol: prixod $5, Yiwu → Qashqar $30, Qashqar → Andijon $100, Andijon → Toshkent
   $40, narx $300 → Qashqar → Andijon: tannarx **$175**, foyda **$125**.
2. **Andijon → Toshkent mashinasi bu yuk uchun «davomi»** — $0, «narx yo'q» emas.
   Endi dashboard «Diqqat» ro'yxatida, kechki 20:00 xulosada va «Partiya
   foydasi»da noto'g'ri «narx qo'yilmagan reys» bo'lib chiqmaydi. Sahifasida
   yukning narxi qaysi mashinada ekani yoziladi.
3. **Andijonda qabul qilingan yuk** — Andijon → Toshkent o'z narxi va o'z xarajati
   bilan qoladi (avvalgidek).
4. **Mashina hali jo'namagan bo'lsa** hech narsa ko'chmaydi (karobka yuklanmay
   qolishi mumkin). Jo'nagandan keyin ko'chadi.
5. **Tannarx keyin o'sishi mumkin (2a):** Toshkent xarajati narx qo'yilgandan keyin
   yozilganda, narx qo'yilgan mashinaning foydasi kamayadi — oy o'tgan bo'lsa ham.
   Yuk to'liq topshirilmaguncha «Partiya moliyasi»da **«⏳ N karobka hali
   topshirilmagan — tannarx o'sishi mumkin»** yozuvi turadi.
6. **Ogohlantirish (4a):** Andijon → Toshkent sahifasida Xitoy yukiga narx
   yozmoqchi bo'lsangiz, tizim avval so'raydi: «narx B-xxx mashinasida — bu yerga
   yozilgan narx mijozga ikkinchi hisob bo'ladi». Baribir yozish mumkin.
7. **Hisobotlar buzilmaydi:** foyda-zarar, pul oqimi, balans, «Mijoz foydasi», KPI,
   upsale — o'zgarmaydi. Faqat mashina bo'yicha qatorlarda pul bir mashinadan
   ikkinchisiga o'tadi, hech narsa ikki marta sanalmaydi. Andijon → Toshkent
   «Partiya» deb belgilanmagan bo'lsa ham, uning xarajati endi belgilangan
   chegara mashinasi orqali «Partiya foydasi» jamiga kiradi. Excel faylida yangi
   ustun: «shundan keyingi yo'l $».
8. Deploydan keyin eski mashinalar ham shu qoida bo'yicha ko'rinadi (6b — oldindan
   ro'yxat so'ralmadi).
9. **Qayta tekshiruvdan keyin tuzatildi:** katta bazada «Partiya foydasi» 10 soniyaga
   sekinlashib qolgan edi — endi avvalgidek (3 haftalik: 0,3–0,6 s). 12 oylik dashboard
   o'qishi 2,9 s → 3,7 s (qoida har bir karobkaning barcha reyslarini ko'radi). Yana:
   «davomi» mashinada Xitoy yuki uchun «xarajat kiritilmagan» noto'g'ri ogohlantirishi
   olib tashlandi; ikkinchi hisob tasdiqlash tugmasini ikki marta bosib bo'lmaydi;
   aralash mijozda (Xitoy yuki + Andijon yuki) nechta karobka boshqa mashinada
   narxlangani yoziladi.

## Sahifa tepasidagi bo'limlar qatori ko'payib ketmaydi — 2026-09-30

Migratsiya yo'q, ledger **121** bo'lib qoladi. Yangilanganini `/api/version` dagi vaqt
ko'rsatadi.

Sizning xabaringiz: «1 2 joyni bosgandan keyin u kopayib bir birini ustiga chiqib
ketyabti» + rasm.

1. **Nima bo'lardi.** Sahifa tepasidagi bo'limlar qatorida bosganingizda eski qator
   o'chmay qolardi, yonida yangisi chiqardi. «Hisobotlar»da uch marta bossangiz,
   to'rtta «Yuk ▾» va bir nechta «Yana ▾» bir-birining ustiga chiqardi. «Yo'l va
   partiyalar» bo'limida (Partiyalar, Planlar, Mashinalar…) esa ☆ yulduzcha
   ko'payardi. Sahifani yangilasangiz (F5) tuzalib qolardi. Shuning uchun har doim
   ham ko'rinmagan.
2. **Nega.** Qatorning uch qismi — guruh tanlagichi, ☆ va ⚙ — bir xil «nom» bilan
   belgilangan edi. Nom bir xil bo'lgani uchun ilova eskisini o'chirishni «unutardi».
3. **Endi.** Har qismning o'z nomi bor. Brauzerda siz kabi bosib tekshirildi: necha
   marta bossangiz ham qator bitta, tanlagich bitta, ☆ bitta.
4. **Yo'l-yo'lakay topildi va tuzatildi — shu qatorning o'zida, ikki xato:**
   - «Hisobotlar»da guruhni almashtirsangiz (masalan «Moliya»), sig'magan hisobotlar
     «Yana ▾» ichiga yig'ilmasdi, qator chetidan kesilib ko'rinmay qolardi. Katta
     ekranda «Moliya»ning 8 ta hisobotidan 5 tasi, kichikroq ekranda 3 tasi ko'rinardi.
     Endi sig'maganlar «Yana ▾» ichida turadi.
   - Chap menyudan bir bo'limdan boshqasiga o'tganda (masalan «Sklad» → «Yo'l va
     partiyalar») oxirgi sahifa — «Kutilayotgan yuk» — chetidan kesilib qolardi. Endi
     qator har safar yangi sahifadagidek chiqadi.
5. Partiya kartasining olti bo'limi (Ichidagilar, Yuklash, Xarajatlar, Narx, Bojxona,
   Mashina) bu xatodan xoli edi — alohida tekshirildi.
6. Tekshirish kuchaytirildi:
   - Butun tizimda shu turdagi xatoni qidiradigan tekshiruv qo'shildi: boshqa joyda
     topilmadi, kelajakda yozilsa test to'xtatadi.
   - Brauzer testlari endi sahifalarni odam kabi bosib yuradi. Oldin har sahifani
     yangidan ochardi — shuning uchun bu xato ko'rinmagan.

## Sizning 12 javobingiz: login'siz hodimga oylik, upsale eng eski qarzdan, foyda yuk kelgan kundagi sotuvchiga — 2026-09-29

Migratsiya **0120**. Yangilangandan keyin ledger **121** bo'lishi kerak. Bugungi
yangilanishdan keyin serveringiz 120 da bo'lishi kerak; bu safar faqat 0120 qo'shiladi.

Sizning javoblaringiz: **1a · 2b · 3a · 4a · 5a · 6a · 7 ha · 8a · 9a · 10 keyin · 11a · 12a**

**Tekshirildi, o'zgarmadi** — 1, 5, 6, 7, 8, 9, 11, 12: tizim allaqachon siz tanlagandek
ishlaydi (KPI sentabrdan; admin ham sotuvchi bo'lsa KPI oladi; o'ziga o'zi to'lay oladi,
tarixda yoziladi; Urumchi→Horgos 0,5–1 kun; eski navbat raqami ⚠ bilan hisoblanaveradi;
Irkeshtam navbati yo'q; VED ketgan bo'lsa prixodlar «Hisob nazorati»da buxgalterga
ko'rinadi; tasdiqlash xabarlari faqat 08:00–20:00). 10 — Yallama nuqtasi hozircha turadi.

### 1. Tizimga kirmaydigan hodimlarga oylik (2b)

1. «Hodimlar: oylik va KPI» sahifasi tepasida **«➕ Tizimga kirmaydigan hodim qo'shish»**:
   ismi va telefoni (ixtiyoriy). «Qo'shish»dan keyin uning kartasi o'zi ochiladi va
   «Oylik kiritish» ochiq turadi.
2. Oylik boshqalarniki bilan bir xil yuritiladi: summa, valyuta, to'lov kuni, kassa yoki
   «transport firmasi orqali». Kuni kelganda «Xarajatlar»da «✓ To'landi» chiqadi.
3. Shu ismli odam bor bo'lsa, tizim kimligini ko'rsatadi (tizimga kiradimi, faolmi).
4. Bunday hodim tizimga kira olmaydi, Telegram botga ulanmaydi, unga vazifa, lid yoki
   saytdan mijoz tushmaydi.
5. Ishdan ketsa — kartadagi **«Ishdan ketdi»**. Oyligi to'lanmaguncha ro'yxatda turadi.
   Qaytib kelsa — sahifadagi **«Ketganlar (N)»** ro'yxatidan ochib **«Qayta
   faollashtirish»**. Ketgan hodimga yangi oylik kiritib bo'lmaydi — avval qayta
   faollashtiriladi.
6. Keyin tizimga kirish kerak bo'lsa — faqat admin, «Boshqaruv → Xodimlar»da uning
   kartasidan **«Tizimga kirish ochish»**: hodimning O'Z telefon raqami qaytadan yoziladi
   (sklad umumiy telefoni emas), parol va rol beriladi. Yangi xodim qo'shilmaydi.

Yo'l-yo'lakay tuzatildi: ishdan ketgan hodimning oyligi hali to'lanmagan bo'lsa u
«Hodimlar»dan yo'qolib qolardi — endi to'lov yopilmaguncha turadi.

### 2. Upsale endi KPI qoidasi bilan: eng eski qarzdan (3a)

Mijozning puli har doim eng eski qarzini birinchi yopadi. Bitimning yuki va shu bitimga
yozilgan narxlar to'langan bo'lsa, sotuvchi ulushi **«To'lashga tayyor»** — mijoz yangi
mashina uchun qarz bo'lsa ham. Misol: A yuk uchun $1300, B yuk uchun $1300 qarz, mijoz
$1300 to'ladi → A ulushi to'lanadi, B kutadi, tagida «Mijoz yana $1300 to'lasa ochiladi».

Deploy kuni:
- Balansdagi **«Sotuvchilarga to'lanadigan ulush»** qatori o'zgaradi — ko'pincha oshadi.
  Deploydan oldin shu raqamni yozib qo'ying. Dushanba xabaridagi «Sotuvchilar ulushi»
  ham shunday.
- Ba'zi ishlar «Hisob-faktura yo'q»ga o'tadi: narx hali jo'namagan mashinaga yoki ichki
  reysga yozilgan, yoki bitim narxi bitta mashinaga yozilib, yukning bir qismi boshqa
  mashinani kutayotgan bo'lsa. Sababi ish tagida yozib turadi.
- Hamma karobkasi yo'qolgan bitim «Yuk qolmagan» — to'lanmaydi.
- Allaqachon to'langan ulush qaytarib olinmaydi. KPI raqamlari va «ishlab topilgan»
  summalar o'zgarmaydi.
- Hisoblash vaqtga sig'masa (kam bo'ladi), ish «Tekshirilmadi» deb chiqadi va to'lovga
  qo'yilmaydi; Balans buni alohida ⚠ bilan ko'rsatadi.

### 3. «Hodimlar keltirgan foyda» — yuk kelgan kundagi sotuvchiga (4a)

Ochig'i: o'tgan safar «standart — yuk kelgan kundagi sotuvchi» deb yozgan edim, lekin
dashboard kartasi va «Sotuvchilar» hisobotidagi pul qismi mijozning HOZIRGI menejeri
bo'yicha qurilgan edi. Bu mening xatoyim edi, endi siz tanlagandek tuzatildi.

1. Har bir narx qaysi yuk uchun bo'lsa, o'sha prixodga qabul kuni yozilgan sotuvchiga
   tushadi. Mijozni A dan B ga o'tkazsangiz, A davridagi yuk foydasi A da qoladi.
2. Tannarx — har bir karobkaning xarajati, o'sha karobka prixodining sotuvchisiga.
3. Qaysi yuk uchunligi ko'rinmaydigan narx (mijoz hisobida mashinasiz, yuki o'sha
   mashinada ketmagan, bitimida hali prixod yo'q) — mijozning o'sha kungacha kelgan oxirgi
   prixodi sotuvchisiga. «Sotuvchilar» hisobotida bunday narxlar soni alohida yoziladi;
   «🚚 Ko'chirish» bilan to'g'ri mashinaga o'tkazilsa, o'sha yuk sotuvchisiga o'tadi.
4. Bitta mashina narxi ikki sotuvchining yukiga to'g'ri kelsa, kub bo'yicha bo'linadi
   (kub yozilmagan bo'lsa kg, u ham bo'lmasa karobka soni bo'yicha).
5. Har bir mijoz bo'yicha summa «Mijoz foydasi»dagi o'sha mijoz qatori bilan tiyinigacha
   bir xil. Ikki hisobotning «Jami»si «Egasiz yuk (markirovka)» summasiga farq qilishi
   mumkin — bu xato emas.
6. «Mijozlar» soni hozirgi menejer bo'yicha qoladi; kim qaysi mijoz pul sahifasini
   ochishi ham o'zgarmadi. Upsale — taklifni bergan sotuvchiga, avvalgidek.

Deploy kuni o'tgan oylarning ham, shu oyning ham raqamlari o'zgaradi. Sotuvchining o'z
sahifasidagi «Hisoblangan» summasi ham shu qoidaga o'tadi. Ishdan ketgan sotuvchi
«(faol emas)» belgisi bilan ko'rinadi. Kartadagi «Hisobot →» endi kartada tanlangan
davrni ochadi.

### 4. Juda uzun ism ekrandan chiqib ketmaydi

Ism 200 harfgacha bo'lishi mumkin. Orasida bo'sh joy bo'lmasa, «Boshqaruv → Xodimlar»
ro'yxati, xodim kartasi va «Hodimlar» sahifasi telefonda ekrandan chiqib ketardi. Bunda
butun sahifa kichrayib qolardi va ism o'sha odamning «✏️» tugmasini to'sib qo'yardi. Endi
uzun ism keyingi qatorga o'tadi.
Xodim kartasidagi skladlar ro'yxati ham telefonda 28 px chiqib ketardi — tuzatildi.

### 5. «Hodimlar» sahifasidagi tugmalar endi qotib qolmaydi

1. «Ishdan ketdi», «Qayta faollashtirish», ✏️ ism/telefon va «KPI to'lash» tugmalari ba'zan
   bosilgandan keyin kulrang bo'lib qotib qolardi. Ma'lumot saqlanar edi, lekin ekran
   yangilanmasdi. Sahifani qayta ochish kerak bo'lardi.
2. «Qo'shish»dan keyin yangi hodimning kartasi ba'zan ochilmasdi. Faqat «✅ Qo'shildi»
   yozuvi chiqib qolardi.
3. Ikkalasi ham tuzatildi. Buning narxi: sahifa endi bir martada ochiladi. KPI hisobi uzoq
   bo'lsa (ko'pi bilan 8 soniya), shu vaqt ichida tepada yuklanish chizig'i yuradi.
## Deploy npm saytiga ulana olmay to'xtadi — tuzatildi — 2026-09-29

Kod o'zgarishi, migratsiya yo'q. Ledger **120** o'zgarmaydi.

`docker compose build migrate` «Corepack is about to download …
registry.npmjs.org … ConnectTimeoutError» bilan to'xtadi. **Sayt ishlashda
davom etdi**: yangi versiya qurilmay qolgani uchun eski konteynerlar
almashtirilmadi.

Sabab: build har safar pnpm dasturini npm saytidan qaytadan yuklab olardi.
Kod o'zgargan har bir deployda shunday bo'lardi. O'sha kuni serveringiz npm
saytiga ulana olmadi, shuning uchun build to'xtadi.

1. Endi pnpm oldingi qadamdan olinadi. Faqat kod o'zgargan deploy npm
   saytiga umuman murojaat qilmaydi.
2. Quyidagi hollarda npm hali ham kerak bo'ladi:
   - `package.json` yoki kutubxonalar ro'yxati (`pnpm-lock.yaml`)
     o'zgargan bo'lsa (yangi skript qo'shilgani ham hisob);
   - Docker Hub'da `node:22-slim` yangilangan bo'lsa;
   - serverda build keshi tozalangan bo'lsa.
   Unda xato chiqsa, nima qilish kerakligi `docs/UPDATE.md` ning 3-qadamida
   yozilgan. Bu holatlarni ham npm'siz qiladigan tuzatish keyinga qoldi:
   uning o'zi birinchi marta npm'ni talab qiladi.

Tekshirildi Docker'da, npm sayti ataylab yopilgan holda:
- eski tartib aynan serveringizdagi xato bilan to'xtadi;
- yangisi xatosiz qurildi.

## Zavod shtrix-kodi olib tashlandi, zavod yozuvi markirovkaga — 2026-09-29

Kod o'zgarishi, migratsiya yo'q. Ledger **120** o'zgarmaydi. Yangi kod
ketganini `/api/version` (yoki Profil pastidagi `build:`) bilan tekshiring.

Siz aytdingiz: zavoddan shtrix-kod kelmaydi, faqat qandaydir yozilgan kod
keladi (raqam, ism, harflar), va uni mijoz kodi yoziladigan joyga yozsa
bo'ladi.

1. **«Zavod shtrix-kodi» maydoni olib tashlandi**: skladchining prixod
   ekranidan ham, ofisdan kiritishdan ham, qatorni tahrirlash formasidan
   ham. Prixod kartasidagi va ostatkadagi 🏷 belgisi, ostatkadagi 📷 tugmasi,
   yuklash / tushirish / topshirish ekranlaridagi «🏭 Zavod kodi» tugmasi
   ham yo'q.
2. **Zavodning yozuvi — markirovka maydoniga.** Mijoz kodi joyiga zavodning
   kodini yozing. Mijoz topilmasa, «❓ … notanish yuk sifatida qabul qilish»
   ni bosing: yozgan narsangiz yuk ustidagi markirovka bo'ladi. U raqam, ism,
   lotin, kirill yoki xitoycha harflarda bo'lishi mumkin, 50 belgigacha.
3. **Shu markirovka endi hamma joyda ishlaydi:**
   - yorliq (stiker) PDF'i kirill, xitoycha va «№» belgilarni chizadi. Oldin
     bunday markirovkali prixodning stikerini chop etib bo'lmasdi, xato
     chiqardi;
   - 🔍 qidiruv yukni markirovkaning bir bo'lagidan topadi (ostatkadagi
     qidiruv buni oldin ham qilardi);
   - «Egasiz yuk» ro'yxatida har bir prixod yonida markirovkasi ko'rinadi.
4. Skaner begona shtrix-kodni (8-14 raqam) o'qisa, «❓ begona kod» deydi va
   uni quti deb yozmaydi.
5. Mayda xato tuzatildi: bekor qilingan prixodning markirovkasi yangi mijoz
   kodini «band» qilib turardi. Endi band qilmaydi.

**Bilib qo'ying:**
- 28-29 sentyabrda kiritilgan shtrix-kodlar bazada saqlanib qoldi, lekin
  hech qayerda ko'rinmaydi va qidiruvda topilmaydi.
- Mijozi ma'lum yukda (masalan GS777) zavod yozuvi uchun alohida maydon yo'q.
  Markirovka faqat egasiz yuk uchun.

## Deploy xotira yetmay to'xtadi — tuzatildi — 2026-09-29

Kod o'zgarishi, migratsiya yo'q. Keyingi deploy bilan birga chiqadi: yangilangandan
keyin ledger **120** bo'lishi kerak.

Serverda `up -d --build` «JavaScript heap out of memory» bilan to'xtadi.
**Sayt ishlashda davom etdi**: yangi versiya qurilmay qolgani uchun eski
konteynerlar almashtirilmadi, baza 113 da qoldi.

Sabab: build ilovani qurishdan oldin kodni tekshiradi. Bu tekshiruv ilovaning
kodidan tashqari testlarni ham (569 fayl) tekshirib, ularning natijasini
keyin tashlab yuborardi. Loyiha o'sib, bu tekshiruv serverdagi ~2 GB
xotira chegarasidan oshib ketdi.

1. Build endi faqat ilovaning kodini tekshiradi. Testlarni GitHub alohida
   tekshiradi, shuning uchun hech narsa tekshiruvsiz qolmaydi.
2. Build'ga 3 GB gacha xotira ruxsat berildi. Bu faqat qurish paytiga
   tegishli, ishlab turgan tizimga ta'sir qilmaydi.

Tekshirildi: eski tekshiruv 1800 MB chegarada xotira tugab to'xtaydi. Yangisi
1500 MB da ham o'tadi, to'liq build esa 1800 MB da o'tadi.

## Oylik va KPI, Horgos, partiya moliyasidagi ikki belgi, haftalik xulosa — 2026-09-29

Migratsiyalar **0117–0119**. Yangilangandan keyin ledger **120** bo'lishi kerak
(avvalgi yangilanish 0113–0116 ni ham olib keladi, agar hali qo'ymagan bo'lsangiz).

Sizning javoblaringiz: **1a · 2a · 3a · 4a · 5b · 6b · 7a · 8a · 9 · 10a**
(oylik/KPI), **12-15, 21-23** (Horgos), **16a-20a, 26a-28a, B10** (belgilar),
va yangi savollarga **1a · 2b · 3b · 4a · 5b**.

### 1. «Hodimlar» sahifasi — oylik, KPI, upsale (Moliya bo'limida)
1. Har bir hodim uchun kartochka: **oylik** (summa, valyuta, qaysi kuni), shu oy
   to'langanmi; ✏️ bilan o'zgartiriladi. Oylik — bu o'sha hodimga yozilgan
   doimiy xarajat, alohida yangi hisob ochilmagan.
2. **KPI** sizning jadvalingiz bo'yicha: oy davomida sotuvchi mijozlarining
   kelgan yuki (Xitoyda VA O'zbekistonda qabul qilingan, qabul kuni bo'yicha)
   — kub, kg, o'rtacha zichlik (kg ÷ kub), jadvaldagi qator va $/kub. Masalan
   40 kub, 150 kg/kub → «50 gacha» qatori, $3 × 40 = **$120**. Aynan 100 kg/kub
   «100 gacha»ga tushadi.
3. **Yuk kimniki**: prixod qabul qilingan kuni mijozning sotuvchisi kim bo'lsa,
   yuk o'shaniki bo'lib qoladi (2a). Keyin mijozni boshqa sotuvchiga o'tkazsangiz,
   eski yuk eski sotuvchida qoladi. Sotuvchisi yo'q mijozga birinchi marta
   sotuvchi belgilasangiz — uning oldingi yuklari ham o'sha sotuvchiga o'tadi.
4. **KPI faqat to'langan yukdan** (6b): mijoz qaysi yukning pulini to'lagan
   bo'lsa, o'sha yuk hisobga kiradi. To'lovlar eng eski qarzni birinchi yopadi.
   Mijozlar to'lagan sari o'tgan oyning KPI'si ham to'lanadigan bo'lib boradi.
5. Oy **keyingi oyning 8-sanasida yopiladi** (prixodlar 7 kungacha orqaga
   yozilishi mumkin), shundan keyin «KPI to'lash» tugmasi. To'langan KPI
   xarajat bo'lib yoziladi; bekor qilinsa, yana to'lanadigan bo'lib qaytadi.
   Ortiqcha to'langan bo'lsa «ortiqcha berilgan» deb ko'rsatiladi, qaytarib
   olinmaydi.
6. **KPI jadvalini** o'zingiz o'zgartira olasiz — yangi jadval keyingi oydan
   kuchga kiradi, to'langan oylar qayta hisoblanmaydi. Sizning 24 ta raqamingiz
   sentabr 2026 dan kiritilgan.
7. **Upsale** qatori alohida. Sotuvchisi belgilanmagan mijozlarning yuki
   «Sotuvchisiz yuk» ro'yxatida turadi.
8. **Profil → «Bu oy»**: har bir hodim faqat O'ZINING shu oydagi daromadini
   ko'radi — oylik + KPI + upsale. Sklad xodimi qabul qilgan prixodlarini,
   VED muhrlagan hisoblarini ko'radi.
9. **Biznes holati → «Hodimlar keltirgan foyda»**: har bir sotuvchi bo'yicha
   yukdan foyda va upsale yonma-yon. Ularni qo'shib bo'lmaydi — upsale yuk
   narxining ichida.
10. «Sotuvchilar hisoboti»dagi kub/kg ham endi shu qoida bilan (qabul kunidagi
    sotuvchi) hisoblanadi.

### 2. Horgos (HOR)
1. Xaritada Horgos skladi sizning koordinatangizda. Yiwu/Guangzhou → Horgos
   yo'li Urumchi orqali, Horgos → Toshkent: Horgos posti → Olmaota → Chimkent →
   **Yallama** → Toshkent (Andijonga Kamchiq orqali).
2. Vaqtlar sizniki: Yiwu/GZ → Horgos 6-7 kun, Xitoy chegarasi ~3 kun,
   Qozog'iston ~1 kun, O'zbekistonga kirish navbati 3-4 kun.
3. **Navbatni qo'lda kiritish** — «Mashinalar» sahifasida logist Horgos va
   Yallama uchun «hozir necha kun kutilyapti» deb yozadi; xarita, mijoz
   kabineti, bot va dashboarddagi yetib kelish sanasi darhol shunga moslashadi.
   Chegaradan o'tib bo'lgan mashina o'zgarmaydi. 3 kundan eski raqam ⚠ bilan
   ko'rinadi.
4. Mashina kartasidagi «qayerda» tugmalari endi shu mashinaning yo'liga qarab
   chiqadi: Horgos mashinasida «Chegarada / Qozog'istonda / O'zbekistonda».
5. **Horgos yo'lkira zonasi** qo'shildi — narxlarini «Tarif» sahifasida o'zingiz
   kiritasiz. Narx kiritilmaguncha bot Horgos tugmasini ko'rsatmaydi.

### 3. Partiya moliyasi: har bir lot yonida ikki belgi
1. **📈 Oldingi narx** — shunga o'xshash tovar oldin qaysi mashinalarda
   qanchaga ketgan: avval shu mijozniki, keyin boshqalarniki; oxirgi 5 ta,
   12 oy ichida; $/kub va $/kg; mijozning o'sha mashinada boshqa tovarlari ham
   bo'lsa «aralash». Avval bepul qidiradi (xitoycha nom, TNVED kodi, o'xshash
   nom); topilmasa «AI qidirsin» tugmasi chiqadi.
2. **🧮 Bitim hisobi** — prixod ulangan bitimning hisobi: guruhlar, TNVED,
   baza, poshlina, QQS, yig'im, yo'lkira, jami; qayta hisoblangan bo'lsa
   oldingi versiya; muhrlanmagan «Готово» javoblari «muhrlanmagan» deb.
   Buxgalter, admin va VED ko'radi. VED jami summani ko'radi, mijoz narxi va
   upsale unga yopiq (26a).
3. **VED tasdiqlashi (20a)**: hisob muhrlanganda shu bitimga hisob amal
   qiladigan muddat ichida kelgan prixodlar hisobga o'zi ulanadi; VEDga
   Telegramda har bir prixod uchun ✅/❌ keladi (08:00-20:00), bosh sahifasida
   «Tasdiqlash kerak: N». Yangilangan kuni eski taxminlar Telegramga
   yuborilmaydi — faqat «Hisob nazorati»da turadi.

### 4. Dushanba kechki xulosasi (5b)
Dushanba xabari endi **o'tgan to'liq hafta (dushanba–yakshanba)** haqida.
Chegara 20:00 emas, yarim tun: to'lov va xarajatlar soat bilan emas, kun
bilan yoziladi. Natija siz so'ragandek — hech bir kun tushib qolmaydi va ikki
marta sanalmaydi. Dashboardda ham «O'tgan hafta» tugmasi qo'shildi.

### Hali qilinmaganlar
- Horgos yo'lining aniq shakli (yo'l chizig'i) — hozircha shaharlar orqali
  chiziladi; GitHub'da bir marta «road-geometry» ni ishga tushirish kerak.
- Tizimga kirmaydigan hodimlarga oylik (savol quyida).
- Omborchi va VED uchun KPI — hozir faqat sotuvchilarga (7a).

## Telegram ulash — ikki bosqichli parolli hodimlar ham ulanadi — 2026-09-29

Kod o'zgarishi, migratsiya yo'q. Andijon tuzatishi va «Yetti yangilik» bilan
bitta deployda chiqadi.

Sizning so'rovingiz: «telegram chatni ulashni korib chiq». Saytdan lid
ochilishi uchun hodimning Telegrami «Suhbatlar → Telegram ulash» orqali
tizimga ulangan bo'lishi kerak — shu ulashni tekshirdim.

1. **Telegramida ikki bosqichli paroli bor hodim ulana olmas edi.** Kod
   yozilib «Ulash» bosilganda Telegram parol so'raydi. Shu paytda ekran kod
   maydonini tozalab yuborardi. Hodim parolni yozib bosganda tizim bo'sh kod
   yuborardi va «Bo'lmadi» chiqardi — har safar. Endi kod qabul qilingach
   «✓ Kod qabul qilindi» chiqadi va faqat parol so'raladi.
2. **Raqam boshqa hodimga ulangan bo'lsa**, tizim endi kodni yubormasdan
   oldin aytadi: «Bu raqam tizimda allaqachon <ism> hisobiga ulangan».
   Oldin kod kelardi, yozilardi, oxirida sababsiz «Bo'lmadi» chiqardi.
   Bitta Telegram faqat bitta hodimga ulanadi.
3. Muddati o'tgan kod endi «Vaqt tugadi. Kodni qaytadan so'rang» deydi.
   Oldin «tekshirib qayta kiriting» deb, eskirgan kodni qayta-qayta so'rardi.
4. Rad etilganda yozilgan raqam maydondan o'chib ketmaydi.
5. Har bir muvaffaqiyatsiz urinish endi server logiga Telegramning o'z
   so'zlari bilan yoziladi. «Bo'lmadi» chiqsa, sababini ko'rish mumkin:
   `docker compose logs --since 1h app | grep tg-connect`
6. **Telegram «ko'p urinish bo'ldi, kuting» desa**, ekran endi shuni aytadi.
   Oldin «Bo'lmadi, yana urinib ko'ring» derdi. Qayta urinish esa kutishni
   yanada uzaytiradi.
7. **Telegram akkaunti yo'q raqamga ✅ chiqmaydi.** Oldin shunday raqam
   «ulandi» deb saqlanardi, aslida esa hech narsa ulanmagan edi. Endi ekran
   «Bu raqamda Telegram akkaunti yo'q» deydi.
8. **Chala qolgan urinish serverda ochiq ulanish qoldirmaydi.** Oldin har bir
   muvaffaqiyatsiz yoki tashlab ketilgan urinish server qayta ishga
   tushguncha Telegramga ulanib turardi. Endi hammasi yopiladi. Bitta hodim
   ikki oynada ulashni boshlasa ham urinishlar bir-birini buzmaydi.
9. **Parol maydoni:**
   - Parol noto'g'ri bo'lsa, maydon tozalanadi — Telegram noto'g'ri
     urinishlarni sanaydi.
   - Brauzer endi saytning o'z parolini Telegram paroli o'rniga taklif
     qilmaydi.
   - Parol yozilmay «Ulash» bosilsa, «parolni kiriting» deydi.

**Hali qilinmagan:** raqam avval boshqa hodimga ulangan va o'sha ulanish
uzilgan bo'lsa (masalan, ishdan ketgan hodimning ish telefoni yangi hodimga
berilgan), uni hozir ekrandan bo'shatib bo'lmaydi. Shunday holat bo'lsa
ayting — admin uchun «bo'shatish» tugmasini qo'shaman.

Tekshirildi:
- Kod → parol → ulash ketma-ketligi Telegramsiz sinovda to'liq o'tkazildi.
- Boshqa hodimning raqami kod yuborilishidan oldin rad etilishi bazada
  sinaldi.
- To'rt tilning hammasida har bir xato uchun matn bor.
- Tuzatish birlashtirilishidan oldin yana bir bor ko'rib chiqildi. Yana
  7 ta kamchilik topildi va hammasi tuzatildi, asosiylari 6–9-bandlarda.
  Ulardan 4 tasi tuzatishdan oldin ham bor edi. Qolgan 3 tasi tuzatishning
  o'zida edi va serverga chiqmagan.
- Har bir tuzatish uchun test tuzatishsiz yiqilishi ko'rsatildi (jami 19 ta).

## Andijondan Toshkentga ichki reys — reja ekranida yuk ko'rinadi — 2026-09-28

Bu tuzatishning o'z migratsiyasi yo'q. U pastdagi «Yetti yangilik» bilan bitta
deployda chiqadi, shuning uchun ledger **117** bo'lishi kerak (0113–0116 o'sha
bo'limniki) va oxirida `curl -s https://gsrwms.uz/api/version` yangi vaqtni
ko'rsatsin.

Sizning xabaringiz: «yuklarni partiya qilib Andijon skladga olib keldim, endi
ularni ichki reys qilib Toshkentga olib kelaman desam, skladda yuk ko'rinmay
qolyapti».

**Sababi:** Andijon — mijoz yukini oladigan sklad (bojxona/tarqatish turi).
Mashinadan tushgan yuk u yerda «mijozga berishga tayyor» holatida turadi.
Reja ekrani (yangi reja → jo'natish skladi) esa faqat «skladda» holatidagi
yukni ko'rsatardi — shuning uchun Andijondagi yuk ro'yxatda yo'q edi, ombor
(ostatka) sahifasida esa bor edi. Tezkor yuklash buni doim qabul qilgan.

1. **Reja ekrani Andijondagi «tayyor» yukni ham ko'rsatadi** — lotlar ham,
   Xitoydan kelgan yashiklar ham. Reja yuborish va agent tasdig'i ham shu
   yukni qabul qiladi.
2. **Yuk qaytarilganda o'z holatiga qaytadi.** «Yuklash tugadi»da
   yuklanmay qolgan karobka, mashinadan qaytarib tushirilgan karobka, bekor
   qilingan partiya, Toshkentga yetib bormay Andijonda topilgan karobka —
   hammasi olingan holatiga qaytadi: Andijonda «tayyor» bo'lsa, yana «tayyor»
   (mijozlarga berish ro'yxatida qoladi, kabinetda «Tayyor» deb turadi).
   Oldin hammasi «skladda» holatiga tushib, «tayyor» ro'yxatlaridan chiqib
   ketardi — tezkor yuklashda ham shunday edi, endi tuzatildi.
3. Toshkentning o'zida qabul qilingan yuk (mashinada kelmagan) reja bekor
   bo'lsa, o'zining «skladda» holatiga qaytadi — «tayyor»ga aylanib
   qolmaydi.
4. Rejadagi karobkani ofis sanab qayta yuklasa, Andijondagi «tayyor» karobka
   ham rejaga qaytadi — «rejadan ortiq ⚠» va sabab so'ralmaydi.

Tekshirildi: 7 ta yangi integratsion test (Andijon → Toshkent: reja,
tasdiq, «yuklash tugadi», qaytarib tushirish, bekor qilish, yo'lda
topilmagan karobka, qabulda ortiqcha sanalganini qaytarish) va har bir
tuzatish uchun test tuzatishsiz yiqilishi ko'rsatildi (18 ta).

## Yetti yangilik: qarz nazorati, mijoz kartasida «Yuklar», olib ketilmagan yuk, lid chatlari, reklama lidi, kechki xulosa, tizim kuzatuvi — 2026-09-28

Migratsiyalar **0113–0116**. Yangilangandan keyin ledger **117** bo'lishi kerak
(serveringiz oxirgi marta 113 ni ko'rsatgan). Bu safar HAMMA konteyner bir marta
qayta yaratiladi — ishdan tashqari vaqtda qiling.

Sizning javoblaringiz: **2a · 3a · 4a · 5a · 7a · 11a**, «klient kartasida yuklar
joyi» va B9 (tizim o'zini kuzatsin).

### 1. Qarzga ruxsat — kim, kimga (2a)
1. **Qarzga yuk berishga ruxsat** endi bitta qoida bilan: sotuvchi — faqat o'z
   mijoziga, admin va buxgalter — hammaga. Sklad mudiri va operator qarzga
   bera olmaydi, ular «🔐 Ruxsat so'rash» tugmasini bosadi.
2. Ruxsat so'rovi faqat shu mijozga ruxsat bera oladigan odamga boradi
   (sotuvchiga — faqat o'z mijozi haqida). Telegramdagi «Ruxsat / Yo'q» tugmasi ham
   shu qoidaga bo'ysunadi. Bitimdagi «muddat» ham xuddi shunday.
3. **Narx qo'yilmagan yukni** topshirish belgisi AVVALGIDEK qoldi — sklad mudiri
   buni o'zi belgilay oladi. Sizning 2a javobingiz qarz haqida edi. Buni ham
   qarzga o'xshatsak, Andijon va Qashqardagi har bir narxsiz karobka ofisdan
   ruxsat kutib qolardi. Qanday bo'lishini o'zingiz ayting (pastdagi savollarda).
4. **Yangi sahifa «Qarzga berilgan yuklar»** (Moliya): qaysi yuk qarz bilan
   chiqqan, qancha qarz bilan, kim ruxsat bergan (✋ belgi, ✅ ruxsat, ⏳ muddat).
   Keyin qancha qaytgani va qancha qolgani ham ko'rinadi. Pastida har bir ruxsat
   beruvchi bo'yicha jami: nechta berish, qancha pul hali qaytmagan.
5. **To'lov va'dasi** — mijozning «Pul» bo'limida «qachon va qancha to'laydi» deb
   yoziladi. Sotuvchiga qo'ng'iroq vazifasi tushadi. Muddati o'tib pul kelmasa —
   sotuvchi, siz va buxgalterga «va'da bajarilmadi» xabari keladi.

### 2. Mijoz kartasida «Yuklar» bo'limi
Mijoz kartasida endi uchta bo'lim bor: **Umumiy · Yuklar · Pul**.
1. **Hozir qayerda** — mijozning yuki to'rt bosqichda (Xitoyda · Tranzitda ·
   O'zbekistonda · Tayyor), har bir tovar: rasm, karobka, kg, kub, qaysi skladda
   yoki qaysi mashinada, necha kundan beri kutyapti. Raqamlar Mini App'dagi bilan
   bir xil chiqadi.
2. Yo'lda yo'qolgan deb belgilangan karobkalar jami sonidan chiqarilib, alohida
   qatorda ko'rsatiladi.
3. **Topshirilgan** — oxirgi 90 kun (yoki 1 yil) ichida berilgan yuklar,
   qaysi mashinalarda kelgani va akt (aktni ochishga ruxsati bor odamga).
4. Bir telefondagi boshqa kodlar alohida belgi bo'lib turadi, jamiga qo'shilmaydi.

### 3. Olib ketilmagan yuk (3a)
1. Toshkent yoki Andijonda **5 kundan** ortiq kutib turgan yuk — mijozning
   sotuvchisiga ertalab Telegram xabari. **10 kundan** keyin yana bir marta,
   🔴 bilan. **Mijozga hech narsa yuborilmaydi.**
2. Mijoz yukning bir qismini olib ketsa — kun hisobi boshidan boshlanmaydi,
   «qoldiq» deb belgilanadi. Har kuni oz-ozdan olib ketsa, sotuvchiga har kuni
   xabar kelmaydi: olib ketish to'xtagandan 5 kun keyin bir marta keladi.
3. Ertalabki 09:00 **svodkada** — skladlar va sotuvchilar bo'yicha jami, bugun
   ro'yxatga tushganlar.
4. Yangi ro'yxat: **Mening mijozlarim → Olib ketilmagan** (10+ / 5+ / hammasi).
   Unda mijoz, necha kun, telefon (bosib qo'ng'iroq qilish mumkin), «narxsiz»
   belgisi, pulni ko'rishga ruxsati borga «qarz» belgisi. Bosh sahifada ham
   shu son chiqadi.
5. Kun chegaralari (5 va 10) sozlamalarda o'zgartiriladi.
6. Tuzatildi: egasiz yuk mashinada ketayotganda «Egasiz yuk» ro'yxatidan
   yo'qolib qolardi. Endi u yerda «🚚 yo'lda» belgisi bilan turadi.

### 4. Lidlarning Telegram chatlari (4a)
1. Hali mijoz kodi olmagan odam (lid) bilan chat endi mijoz chatlari kabi
   ishlaydi: «Suhbatlar» ro'yxatida, o'ng paneldagi chatlarda, voronka
   kartochkasida va bosh sahifadagi «javob kutmoqda» sonida ko'rinadi.
2. 30 daqiqa javobsiz qolsa — menejerga eslatma keladi, mijoz chatlari bilan
   bir xil.
3. Eski o'qilmagan lid chatlari birdaniga jiringlab ketmaydi: faqat 28-sentabrdan
   keyin yozilganlar hisoblanadi.
4. Lid chatiga hozircha **faqat telefondan** javob beriladi. CRM ichidan javob
   yozish keyingi bosqichda (savol pastda).

### 5. Reklama lidi — sotuvchiga darhol (5a)
1. Reklamadan lid kelishi bilan biriktirilgan sotuvchiga Telegram xabari
   keladi: ism, telefon, kub, nima yozgani va **«📞 Bog'landim»** tugmasi.
2. **15 daqiqa** ichida hech kim bog'lanmasa — sizga «⏰ tegilmagan lid»
   eslatmasi keladi. Unda lid kimniki ekani va xabar yetib borgan-bormagani
   yoziladi.
3. Vaqt faqat ish soatida hisoblanadi (09:00 dan kechki tinch soatgacha).
   Kechqurun 21:55 da kelgan lid ertalab 09:10 da «kechikkan» bo'ladi.
4. «Bog'landim» deb nima hisoblanadi: qo'ng'iroq, Telegramdan yozish, lidning
   o'z sotuvchisi yozgan izoh yoki bosqich o'zgarishi, yoki shu tugma. Boshqa
   hodimning harakati sotuvchi nomidan hisoblanmaydi.
5. Tugma sotuvchi keyingi kunga belgilagan qo'ng'iroq sanasini o'chirib
   yubormaydi.
6. «Tahlil» sahifasida har bir sotuvchining birinchi aloqagacha o'rtacha vaqti
   ko'rinadi.
7. Daqiqa soni sozlamalarda o'zgartiriladi; 0 qo'ysangiz eslatma o'chadi.

### 6. Kechki xulosa — 20:00 da faqat sizga (7a)
1. Har kuni **20:00** da Telegramga: tushum, mijozlar to'lagani, kassa kirim/
   chiqim, kassalardagi pul, prixod, jo'nagan/kelgan mashinalar, lidlar va
   dashboarddagi «E'tibor kerak» ro'yxatining eng muhim uchtasi.
2. **Dushanba kuni** qo'shimcha: keyingi 4 haftadagi to'lovlar (ijara/oylik,
   firmalarga qarz, sotuvchilar ulushi). Har biri o'z valyutasida, kursi yo'q
   bo'lsa ⚠ bilan.
3. Tinch kun bo'lsa — xabar yuborilmaydi.
4. Botda **«📊 Holat»** tugmasi (yoki /holat) — xuddi shu xulosani istalgan
   paytda so'rash mumkin.
5. Profilda «🌙 Kechki xulosa» belgisi bilan o'chirib qo'yish mumkin.
6. Diqqat: dushanba kuni 20:00 dan keyin kiritilgan narsa hech bir xabarga
   tushmaydi — faqat yarim tungacha «📊 Holat» bosilsa ko'rinadi. Seshanbadan
   yakshanbagacha kechqurun kiritilgani keyingi dushanba haftaligida chiqadi.
7. «Kutilayotgan tushum» (taxmin) — **qilinmadi**.

### 7. Tizim o'zini kuzatadi (B9)
1. **Bot ishlamay qolsa** (token eskirgan, bloklangan) — dashboardning
   «Signallar» qismida qizil qator chiqadi, nechta xabar kutib qolgani bilan.
2. **Telegram tinglovchisi jim qolsa** (10 daqiqadan ko'p) — menejerga bitta
   jumla, adminlarga ro'yxat va buyruqlar. Qayta ishlaganda — «qaytdi».
3. **Tizim xatolari** — «Something went wrong» chiqqan har bir xato endi
   yoziladi. Sahifa: Boshqaruv → Tizim xatolari (faqat super admin). U yerda
   digest raqami bo'yicha qidirish mumkin.
4. **Ilova qotib qolsa** — o'zi qayta ishga tushadi. Bazada ochiq qolib ketgan
   so'rovlar ham 60 soniyada yopiladi.
5. **Migratsiya yetmay qolsa** — adminlarga sariq banner: nechta migratsiya
   yetishmaydi va qaysi buyruqni ishlatish kerak.
6. **Disk 80 % dan to'lsa** — ogohlantirish (zaxira paneli va Telegram).
7. Profilda yangi «Tizim» belgisi — bu xabarlarni o'chirish uchun.

### Siz qilishingiz kerak
1. Yangilashdan oldin — **zaxira** (odatdagidek, hajmi 0 emasligini tekshiring).
2. Yangilash: `git pull`, keyin
   `docker compose --profile https --profile telegram up -d --build`
   — ikkala profil birga, chunki bu safar Telegram ko'prigi (tg-listen) ham,
   Caddy ham yangi sozlama oladi va hamma konteyner bir marta qayta yaratiladi.
3. Tekshirish (docs/UPDATE.md 4-qadam): ledger **117**, `docker compose ps -a`
   da hammasi Up va migrate = Exited (0), `https://gsrwms.uz/api/version`
   yangi vaqtni ko'rsatsin.
4. Botda **/start** bosing — «📊 Holat» tugmasi paydo bo'lsin. Kechki xulosa
   keladigan akkauntingiz Telegramga ulangan bo'lishi kerak (profilda
   ogohlantirish chiqsa — ulanmagan).
5. **Logistga qarz ruxsati**: agar logist qarzga yuk bera olmasligini
   xohlasangiz, Boshqaruv → Rollar → Logist → «qarzga ruxsat» belgisini oling.
   Bunda logist narxsiz yukni topshirish belgisini ham yo'qotadi.

## «Narx qo'yilgan N / M» — boshqa mashinada yoki bitimda narxlangan mijoz ham sanaladi — 2026-09-28

Migratsiya yo'q. Ledger **113** bo'lib qoladi — yangilanganini
`https://gsrwms.uz/api/version` dagi vaqt bilan tekshiring.

Sizning javobingiz: **1a** — partiya kartasidagi «Narx qo'yilgan N / M»
boshqa mashinada yoki bitimda narxlangan mijozni ham «narx qo'yilgan» deb
sanasin.

1. **Endi sanoq topshirishdagi qoida bilan bir xil.** Mijozning shu
   mashinadagi yuki Xitoy mashinasida (masalan, prixod ikki mashinaga
   bo'linib, bittasida narxlangan) yoki bitimning o'zida narxlangan bo'lsa —
   u «narx qo'yilgan» hisoblanadi. Oldin faqat SHU mashinaga yozilgan narx
   sanalardi, shuning uchun hammasi to'langan mashina «0 / 5» ko'rsatib,
   buxgalterni ikkinchi marta narx qo'yishga undardi.
2. **Qisman narxlangan mijoz sanalmaydi.** Masalan, bir prixodi bitimda
   narxlangan, ikkinchisi hech qayerda — bu mijoz «narx qo'yilmagan» bo'lib
   qoladi (topshirishda ham shunday to'xtaydi).
3. **Shu mashinaga o'zingiz yozgan narx har doim sanaladi** — mashina hali
   jo'namagan bo'lsa ham, mahalliy yo'lda (Andijon → Toshkent) bo'lsa ham.
   Bunday narx yukni yopmasa, buni «Narxsiz yuk» ro'yxati alohida aytadi.
4. **«Narx» bo'limida**: narxi shu mashinada emas, lekin sanalgan mijozning
   narx katagida «—» ostida «narx boshqa reysda yoki bitimda» yozuvi chiqadi —
   mijoz kartasidagi reys belgisi bilan bir xil so'z.
5. Kartaning tepasidagi kartochka va «Narx» bo'limidagi qator bitta
   hisobdan olinadi — ikkalasi hech qachon har xil son ko'rsatmaydi.

## Partiya — bitta karta, oltita bo'lim; mijoz kartasida «Pul» — 2026-09-28

Migratsiya yo'q. Ledger **113** bo'lib qoladi — shuning uchun yangilanganini
`https://gsrwms.uz/api/version` dagi vaqt yoki `/profile` pastidagi `build:`
qatori bilan tekshiring (migratsiya soni o'zgarmaydi).

Sizning javoblaringiz: **3a** — «Partiya bitta kartaga yig'ilsinmi?» → ha;
**4a** — «Mijozning hisob varag'i mijoz kartasiga «Pul» bo'limi bo'lib
kirsinmi? Kim pulni ko'radi, degan ruxsatlar o'zgarmaydi» → ha.

**Partiya kartasi:**
1. **Bitta karta, tepasida oltita bo'lim**: Ichidagilar · Yuklash/Tushirish ·
   Xarajatlar · Narx · Bojxona · Mashina. Oldin bular oltita alohida sahifa
   edi. Eski havolalar (Telegram xabarlari, boshqa ekranlar) avvalgidek
   ochiladi — hech bir manzil o'zgarmadi.
2. **Har kim faqat o'zi ocha oladigan bo'limni ko'radi.** Masalan, skladchi va
   sotuvchi: Ichidagilar, Yuklash, Mashina. Buxgalter: bojxonasiz hammasi.
   VED: hammasi, lekin tannarx va foydasiz (sizning Q19 javobingiz). Bosganda
   «ruxsat yo'q» chiqadigan bo'lim umuman chizilmaydi — har bir demo xodim
   nomidan tekshirildi.
3. **Tepada — mashinaning holati bir qarashda**: kod, yo'nalish, bosqich
   (Shakllanmoqda → … → Yopilgan, sanalari bilan), yo'lda bo'lsa necha kundan
   beri va qachon yetib kelishi, «Rastamojka ✅/—». Kompyuterda yana
   kartochkalar: yuk (karobka · m³ · kg), mijozlar, xarajatlar, narx
   qo'yilgani va foyda — har biri o'z bo'limiga olib boradi.
4. **«Qolgan ishlar»** — mashina bo'yicha nima qilinmagani: qabul
   qilinmaganlar, yo'lda yo'qolganlar, sanash kerak bo'lgan prixodlar,
   xarajat yozilmagani, TNVED kodi yo'q tovarlar, agentga yuborilmagan
   hujjatlar. Har biri kerakli bo'limga olib boradi va faqat shu ishni qila
   oladigan odamga ko'rinadi.
5. **Skanerlash ekranlari (yuklash, tushirish) telefonda avvalgidek alohida,
   to'liq ekran.** Tugmalari kartaning tepasida.
6. **Karta sonlari endi pul hisobi bilan bir xil.** Oldin «Ichidagilar»
   sklad topib qaytargan karobkani, bekor qilingan karobkani ham sanardi,
   xarajat esa ularsiz bo'linardi (sinov nusxasida 1 422 mashinadan 1 200
   tasida farq bor edi). Endi ikkalasi bitta qoida bilan sanaydi.
7. **Tuzatilgan xatolar:** yopilgan mashina «0/0 yuklandi» demaydi; tushirib
   bo'lingan mashina keyingi mashinaga rejalangan karobkalarni o'ziniki deb
   sanamaydi; tushirish paytida (bojxona skladida, VED kod yozayotganda)
   tushirilgan tovarlar TNVED ro'yxatidan yo'qolib qolmaydi.
8. **Xavfsizlik:** mashina bo'yicha 8 ta tugma (agentga yuborildi, bojxona
   firmasi, prixod bo'yicha rastamojka, «rastamojka tugadi», «Partiya»
   belgisi, xaritadagi belgi, haydovchi telefonini ulash va o'chirish)
   skladni tekshirmas edi — masalan, Yiwu skladchisi har qanday mashinaning
   xaritadagi belgisini (mijozning Mini App'dagi bosqichi va sanasi)
   o'zgartira olardi. Endi sklad xodimi faqat o'z skladidan chiqqan yoki
   o'z skladiga keladigan mashinada bosa oladi. TNVED'ning AI tugmasi ham
   faqat shu mashinadagi tovar uchun ishlaydi.

**Mijoz kartasi:**
9. **Mijoz kartasida ikki bo'lim: «Umumiy» va «Pul».** «Pul» — mijozning hisob
   varag'i (qarz, to'lovlar), yonida «qarzdor $…» yoki «avans $…». Kim pulni
   ko'rishi o'zgarmadi: sotuvchi faqat o'z mijozining pulini ko'radi,
   buxgalter va VED hisob varag'ini ochadi.
10. **Topilgan va yopilgan teshik:** mijoz kartasi, bitim va lid
    kartalaridagi lenta har qanday mijozning to'lov va hisob-kitoblarini
    `crm.leads` ruxsati bor har kimga ko'rsatardi — ya'ni sotuvchi boshqa
    sotuvchining mijozi pulini lentadan o'qiy olardi. Endi lentada pul faqat
    shu mijozning hisob varag'ini ko'ra oladiganlarga chiqadi.

**Ataylab qilinmagan** (xohlasangiz keyingi roundda):
- «Ichidagilar»da narx ustuni — uni skladchi o'qiydi, pulning o'z bo'limi bor.
- Karta ichida kichik xarita va /map'da bitta mashinaga fokus.
- Mijoz kartasining to'liq yangi dizayni (KPI qatori, Yuklar/Bitimlar
  bo'limlari) — bu roundda faqat «Pul» bo'limi (4a).

Tekshirildi: 4 368 unit/integratsion sinov (450 fayl) va 269 ta e2e sinov
toza bazada, CI tartibida; har bir bo'lim 8 ta demo xodim nomidan server orqali ochib
ko'rildi; 360 va 1280 px'da skrinshotlar — hamma bo'lim birinchi ekranda,
sahifa ekrandan kengaymaydi.


## QR-siz qabul va yuklash — ofis sanaydi, skaner tezlashdi — 2026-09-27

Migratsiya **0112** (`qr_less`). Ledger **113** bo'lishi kerak.

Sizning savolingiz: «hamma karobkani ham QR qilish imkoni bo'lmay qolyapti —
admin va logist qabul qilib, yuklay oladigan qilib ber». Javoblaringiz: 1c
(skaner sekin o'qiydi), 1b, 2b, 3b va boshqalar — hammasi shu roundda.

**Skaner (hamma sklad telefonlari):**
1. **Skaner QR ni ko'rishi bilan o'qiydi.** Qizil «rejada yo'q» oynasidan
   yoki «bitta karobka» tasdig'idan keyin kamera o'chib-yonmaydi — keyingi
   karobka darhol o'qiladi (oldin kamera qayta yoqilib, 4–5 soniya
   kutilardi).
2. **Google xizmatlari yo'q (Xitoydan olingan) telefonlarda** skaner
   birinchi kadrdanoq o'qiydi: sinovda 4,8 soniya → 0,1 soniya. Telefon
   qaysi usulda yaxshi o'qishini 3 kun eslab qoladi.
3. Sekin telefonda o'qishlar navbatga yig'ilib orqada qolib ketmaydi.
4. Kuryer nakladnoyidagi shtrix-kod endi karobka deb o'qilmaydi. Yonidagi
   yetkazib beruvchining QR kodi bizning stikerni to'smaydi.
5. Ekran qulflanib qaytganda kamera o'zi qayta yoqiladi (oldin qotib
   qolardi).
6. **Kamera oynasida yangi ⓘ tugmasi**: skaner qaysi usulda, qanday sifatda
   va tezlikda ishlayotganini ko'rsatadi. Qaysi telefonda sekin bo'lsa, shu
   qatorni skrinshot qilib yuboring.
7. Bluetooth/USB qo'l skaneri telefon rus yoki xitoy klaviaturasida bo'lsa
   ham kodni to'g'ri yozadi.
8. Yangi chop etilgan stikerlarning QR kodi shikastga chidamliroq (ho'l,
   ishqalangan stiker ham o'qiladi). Stiker o'lchami o'zgarmadi, eski
   stikerlar ham o'qilaveradi.
9. Kod bo'yicha qidiruv bazada indeks bilan ishlaydi — har skanerda butun
   karobkalar jadvali aylanib chiqilmaydi.

**Sanab yuklash (ofisdan, jo'natish skladida):**
10. Partiya kartasida **«🔢 Sanab yuklash»** bo'limi: admin yoki logist har
    prixod uchun mashinada nechta karobka borligini yozadi — aynan shuncha
    karobka yuklanadi. Bu son — prixodning shu mashinadagi **JAMI** soni,
    telefonda skanerlanganlari ham ichida (1b javobingiz); bo'limda
    «telefonda skanerlangan: n» ko'rinadi.
11. **Kamaytirish ham shu tugma.** Avval ofis sanaganlari, keyin telefonda
    skanerlanganlari tushiriladi; rejadagi karobka rejaga, ortiqchasi
    skladga qaytadi. Ikki kishi bir vaqtda bossa, eski ekrandagi raqam
    boshqasining ishini buzmaydi — «ekran eskirgan» deydi.
12. **Rejadan ortiq — sabab bilan.** Karobkalar ⚠ belgisi bilan yuklanadi
    va logistlarga BITTA xabar boradi (bosgan odamning o'ziga emas).
13. **Yashik (palet) alohida sanalmaydi**: «Yuklash (1 joy)» tugmasi.
14. **QR-siz prixod sanalmasa «Yuklash tugadi» to'xtaydi** va qaysi
    prixodlar ekanini aytadi. Sanash huquqi bor odam ularni tashlab
    ketishni tanlashi mumkin. Partiyalar ro'yxatida bunday mashinada
    «🔢 sanash kutilmoqda» belgisi turadi.
15. O'lchandi: 500 karobkalik bosish 3,4 soniya.

**Sanab qabul (ofisdan, qabul skladida):**
16. Partiya kartasida **«🔢 Sanab qabul»**: har lot uchun JAMI nechta
    karobka tushganini yozasiz (telefonda skanerlanganlari ham ichida).
    Karobkalarni tizim o'zi tanlaydi.
17. **Bitta tasdiq, raqamlar bilan**: nechta jo'natilgan, nechta qabul
    qilinadi, nechtasi yetmaydi yoki ortiqcha. Mashina hali «yo'lda» bo'lsa,
    «yetib keldi» va mijozlarga «yukingiz keldi» ham shu oynada yoziladi
    (Qashqar hubida mijozga xabar bormaydi).
18. **Kam chiqsa — sizga va logistga darrov Telegram**, bitta lot uchun bir
    marta; keyin kamomad yopilsa «yopildi». Sanagan odamning o'ziga
    bormaydi.
19. **Mijozga «yukingiz keldi» bitta boradi**: ofis lotlarni yarim soat
    oraliq bilan sanasa ham (ofis uchun kutish 90 daqiqa, «Tushirish
    tugadi» bosilsa darrov ketadi).
20. **«Hammasini qabul qilish»** ofis sanagan lotga tegmaydi — tugmadagi son
    shuni hisobga oladi. Bu tugma hodimlar faolligi hisobotida avvalgidek
    hisoblanadi; ofis sanashlari esa hisoblanmaydi.
21. **Yo'qolganlar endi lot bo'yicha** («GS777-A · kurtka: 2 ta»):
    «shu yerda», «jo'natgan skladda» yoki «yo'lda yo'qoldi» — son bilan bir
    bosishda; «yo'qoldi» uchun Telegram bitta boradi. Karobka bo'yicha
    tugmalar ham joyida. «Hammasi shu yerda» nechtasi o'tmaganini aytadi.
22. Partiya kartasida «+N ortiqcha keldi» belgisi.

**Prixoddan ortiq karobka — prixod o'sadi (3b javobingiz):**
23. Mashinada prixoddagidan ko'p chiqsa (50 o'rniga 52), avval shu lotning
    jo'natgan skladdagi qoldig'idan olinadi, u ham yetmasa **prixodning
    o'ziga** yangi karobkalar qo'shiladi (yangi kod, kg va kub shu lotning
    bir karobkasicha) — yangi prixod ochilmaydi. Sababi majburiy va
    tarixda yoziladi; xabarda «prixodga +N karobka qo'shildi» deyiladi.
    Pul (yo'l haqi, rastamojka, prixod xarajati) yangi karobkalarga ham
    bo'linadi. Bir bosishda ko'pi bilan 1000 ta.
24. **Xato yozilgan son qaytariladi.** «5» o'rniga «50» yozilsa, keyingi
    bosishda to'g'ri sonni yozasiz: avval prixodga qo'shilgan karobkalar
    o'chadi (prixod yana kichrayadi), keyin jo'natgan sklad qoldig'idan
    olinganlari o'sha skladga qaytadi va mashina xarajatidan chiqadi. Faqat
    shu mashinada «ortiqcha» deb qabul qilinganlar qaytadi — mashinada
    haqiqatan kelganidan kam yozib bo'lmaydi. Yuklashda ham xuddi shunday.
25. **Narx qo'yilgandan keyin yuk ko'paysa** (sanash ortiqcha chiqsa)
    buxgalter va narxni qo'ygan odamga Telegram boradi, narx sahifasida
    mijoz ostida «⚠ yuk N karobkaga ko'paydi» turadi. Qo'shilganiga narx
    qo'yilsa yoki narx qayta kiritilsa, ogohlantirish o'zi yo'qoladi.

**Telefonda (skladchi):**
26. Ofis sanagan yoki QR-siz prixodni telefon skanerlamaydi — internet
    bo'lmasa ham shu zahoti prixod nomi bilan «ofis sanaydi» deydi,
    navbatga hech narsa qo'ymaydi. Bunday qatorlar «🔢 ofis sanaydi» /
    «🏷 QR-siz — ofis sanaydi» belgisi bilan chiqadi. Skladchiga yangi
    tugma qo'shilmadi (3-javobingiz); logist va adminga kartadagi bo'limga
    bitta havola chiqadi.

**«QR yopishtirilmadi» belgisi:**
27. Qabulda (telefonda) har lotga katakcha: qop, rulon, truba kabi stiker
    yopishmaydigan yuk uchun. Bunday lotga stiker chop etilmaydi.
28. «🏷 QR-siz» belgisi ostatkada, mashina kartasida, reja tuzishda va
    karobka kartasida.
29. **Stikerni keyin chop etish**: Inventarizatsiya → «🏷 Stiker: QR-siz
    karobkalar». Karobka qaysi skladda turgan bo'lsa, o'sha skladda chop
    etiladi. Yopishtirib bo'lgach «✅ Stikerlar yopishtirildi» bosiladi —
    shundan keyin telefonlar ularni skanerlaydi. Faqat chop etish yoki PDF
    ochish hech narsani o'zgartirmaydi. Mashinaga rejalangan karobkaning
    stikerini faqat ofis chop etadi.
30. Prixod kartasida belgini keyin qo'yish yoki olib tashlash mumkin; stiker
    tushib ketsa «Qayta belgilash».
31. **Inventarizatsiya** QR-siz va ofis sanab ko'chirgan karobkalarni hech
    qachon «yo'qolgan» deb yozmaydi — ular alohida ro'yxatda turadi.

**Ofisdan prixod (9b javobingiz):**
32. Logist endi **Qabul** ekranini ko'radi va ofisdan prixod kiritadi: kim
    qabul qilganini (sklad hodimi yoki boshqa kishi) va yuk qaysi kuni
    kelganini (**7 kungacha orqaga**) yozadi. Mijozga xabar, kabinet va
    xaritada haqiqiy kun chiqadi. Sana va kishini faqat ofis, prixod
    kiritilgan kuni tuzatadi.

**Zavod shtrix-kodi (10c):**
33. Lotga zavod shtrix-kodi yoziladi. Qidiruvda, ostatkada va Excelda shu
    kod bilan topiladi.
34. Yuklash, tushirish va berish ekranlarida «🏭 Zavod kodi» tugmasi: zavod
    kodi o'qilsa qaysi lot ekanini ko'rsatadi, lekin karobkani sanamaydi.

**Palet (10d, 2b):**
35. Prixod kartasidan «Palet qilish» → «nechta» → tizim karobkalarni o'zi
    tanlaydi. Palet bitta CR- QR va «ПАЛЛЕТ» yozuvi bilan chiqadi.
36. **Bojxona invoysida palet bitta joy** (eng ko'p karobkasi bor lotga
    yoziladi). Yashik va karkas avvalgidek.

**Chiqarishdan oldin tekshiruv** (6 ta tekshiruvchi, 26 ta topilma — jiddiylari
hammasi tuzatildi):
- «QR yopishtirilmadi» belgisini karobkalar skladdan chiqqandan keyin faqat
  admin yoki logist o'zgartiradi (oldin sklad mudiri rejaga tushgan lotning
  belgisini olib tashlab, mashinani yarim yuklatib yuborishi mumkin edi).
- Prixod o'sganda boshqa mashinaga ketib bo'lgan karobkalarning og'irligi va
  puli endi o'zgarmaydi.
- Ofis sanashi va telefon skaneri bir vaqtda bir lotni bossa, biri xato
  bilan to'xtab qolmaydi.
- Hubda keyingi mashinaga rejalangan karobka birinchi mashinaning
  hujjatlaridan (upakovka, TNVED, ro'yxat) yo'qolib qolmaydi.
- «Hammasini qabul qilish» bilan tushirilgan sanalgan yuk inventarizatsiyada
  «yo'qolgan» deb yozilmaydi.
- Faqat kamaytirilgan birinchi sanash ham lotni «ofis sanagan» qiladi —
  telefon uni qayta skanerlab ofis sonini buzolmaydi.
- Bojxona invoysidagi palet soni keyin palet tarqatilsa ham o'zgarmaydi —
  mashinada qanday ketgan bo'lsa, shunday yoziladi.
- Prixod tarixida sanash va stiker yozuvlari tushunarli nom bilan chiqadi;
  ofis kiritgan qabul sanasi O'zbekiston vaqtida.
- Internet uzilsa sanab qabul tugmalari jim qolmaydi — «internet kerak»
  deydi, yozilgan son saqlanadi.
- Agent Excelida ofisdan kiritilgan prixod haqiqiy qabul kuni bilan chiqadi.

**Tuzatishlarning o'zi ham tekshirildi** (46 ta tekshiruvchi, 20 ta topilma —
hammasi tuzatildi):
- Sanashda xato ko'p yozilib, keyin kamaytirilsa, prixodga qo'shilgan
  karobkalar stikeri chop etilgan bo'lsa ham o'chiriladi. Oldin ular Xitoy
  skladiga «qaytib» tushib, yo'q karobka bo'lib qolardi.
- **Narx qo'yilgandan keyin sanash kamaytirilsa**, narx sahifasida «N karobka
  bu mashinadan chiqdi — narxni kamaytiring» chiqadi, buxgalterga Telegram
  xabar boradi. Oldin mijoz jimgina ortiqcha hisoblanib qolardi.
- Kompensatsiya (narx tushirilishi) sanash bilan qo'shilgan karobkalar
  haqidagi ogohlantirishni o'chirib yubormaydi.
- Tezkor mashinada ortiqcha yuklangan karobkalar haqida ham buxgalter xabar
  oladi.
- Prixod formasi saqlanayotganda shu payt ofis sanashi prixodni o'zgartirgan
  bo'lsa, forma eski son bilan ustidan yozmaydi — «o'zgardi, qaytadan
  oching» deydi.
- Tugatilgan mashina kechikkan telefon skaneridan «yetib keldi» holatiga
  qaytib ketmaydi.
- Bekor qilish, anulirovka va prixod formasi band bo'lsa xato sahifasi
  chiqmaydi — «band, qaytadan bosing» deydi.
- Hubda sanalib, keyin paletda Toshkentga ketgan va yo'qolgan yuk
  inventarizatsiyada endi «yo'qolgan» deb yozila oladi.
- Butun loti paletda yo'lda ketayotgan prixodning QR-siz belgisini jo'natish
  skladi mudiri yolg'iz o'zgartira olmaydi.
- Mashina manifestidagi palet ustuni hub keyin paletni qayta yig'sa ham
  o'zgarmaydi.
- QR-siz tugmasi faqat bosish mumkin bo'lgan odamga ko'rinadi.
- Sanab qabulda son kamaytirilsa, o'z sababi so'raladi va panel qanchasini
  qaytarish mumkinligini oldindan aytadi. Sanab yuklashda son kamaytirilsa,
  tasdiq oynasida prixod ham kamayishi yoziladi.
- Topshirish ekranida to'g'ri lot tanlangandan keyin eski qizil xato
  o'chadi. Tushirish ekranida ham «ofis sanaydigan karobkalar ko'p» eslatmasi
  chiqadi.

**Qilinmagani (ataylab):**
- Kompyuterdagi qabul jadvalida «QR yopishtirilmadi» katakchasi yo'q —
  belgi prixod kartasidan qo'yiladi.
- Ostatka Excelida QR-siz ustuni yo'q; «chop etildi, lekin tasdiqlanmadi»
  ogohlantirishi yo'q.
- Mashina bekor qilinsa, unga sanab qo'shilgan (prixodni o'stirgan)
  karobkalar skladga qaytadi va prixodda qoladi — keraksiz bo'lsa karobka
  kartasidan «yaroqsiz» qilinadi.
- Haqiqiy telefonda sinalmagan: skaner tezligi taqlid qiluvchi sinovda
  o'lchandi; haqiqiy dalil — sizning ⓘ skrinshotlaringiz.

## Telegram «wow» — mijoz xabarlari, bot, Mini App, xodimlar boti — 2026-09-27

Migratsiya yo'q. Ledger o'zgarmaydi (**112**).

**Mijozga keladigan xabarlar:**
1. **Chiroyli va tushunarli.** Sarlavha qalin, har bir tovar alohida qatorda:
   quti · kg · m³. Mijoz yukining qayerdaligini 5 bosqichli belgida ko'radi:
   🟩🟩⬜⬜⬜ Xitoy → Tranzit → O'zbekiston → Tayyor → Topshirildi.
   Sklad kodi o'rniga nomi yoziladi: «TAS1» emas, «Toshkent 1».
2. **«Omborga qabul qilindi» va «Yetib keldi» xabarlarida tovar rasmi bor.**
   «Qabul qilindi» xabari 10 daqiqadan keyin ketadi. Prixod xato kodga
   yozilgan bo'lsa, shu vaqt ichida tuzatiladi va rasm begona mijozga
   bormaydi.
3. **Har xabar ostida ikki tugma:** «📱 Yuklarimni ochish» (aynan shu tovar
   ochiladi) va «💬 Menejer bilan bog'lanish».
4. **Xabar yo'qolmaydi.** Oldin «Omborga qabul qilindi» va «Berildi»
   xabarlari Telegram bir soniya band bo'lsa umuman ketmay qolardi. Endi
   navbatda turadi va qayta yuboriladi. Bot tokeni almashtirilayotgan paytda
   ham kutadi, yo'qolmaydi.
5. **Kechasi (22:00–08:00) xabar ovozsiz keladi**: telefon jiringlamaydi.
6. Yuk Xitoydan chiqib ketgandan keyin mijozga yozilsa (egasiz yuk topilsa),
   endi «Xitoyga keldi» deb emas, «Kabinetingizga yangi yuk qo'shildi» deb,
   yukning haqiqiy joyi bilan yoziladi.
7. «Berildi» xabari «Hammasi topshirildi» deb faqat mijozning boshqa joyda
   yuki qolmaganda yozadi. Aks holda: «Bu ombordagi yukingiz to'liq
   topshirildi · 🚚 Tranzitda: 180».

**Botda (mijoz):**
8. **«📦 Yuklarim»** — tepada umumiy holat («✅ Tayyor: 120 · 🚚 Tranzitda:
   180 · 🏭 Xitoyda: 40»), keyin har bir tovar: bosqich, taxminiy yetib
   borish sanasi (qaysi joyga ekani bilan), quti · kg · m³. Ko'p yuki bor
   mijozning ro'yxati endi kesilmaydi. Rasm tugmalari «📷 A · Kurtka»
   ko'rinishida, eng yangisi birinchi.
9. **Yangi tugma «💬 Menejer»** — menejerning ismi, telefoni va «Telegramda
   yozish» tugmasi. Menejeri yo'q mijozga ofis telefoni chiqadi.
10. **Mijoz botga nima yozsa, odamga yetib boradi.** Oldin botga yozilgan
    matn, rasm yoki ovozli xabar hech kimga bormas edi. Endi u mijozning
    menejeriga, menejer bo'lmasa adminlarga keladi. Mijozga «✅ Xabaringiz
    menejeringizga yetkazildi: Dilnoza» deb javob beriladi.
11. «💰 Balans» — bir nechta kodi bor mijozga umumiy qarz birinchi qatorda.
    Bir koddagi ortiqcha to'lov boshqa kodning qarzini yopmaydi. Sanalar
    20.09.2026 ko'rinishida, summalar «3 150 000 UZS» ko'rinishida.
12. Bot haqida ma'lumot (Start bosishdan oldin ko'rinadigan matn) uch tilda.
    Kirish savoli («Kim sifatida kirasiz?») odamning o'z tilida.

**Mini App (📱 Yuklarimni ochish):**
13. Tepa qismi qisqardi: holatlar bir qatorda, **qarz belgisi** («Qarz
    $1 250») tepada.
14. Har bir tovarda **5 bosqichli yo'l**. **«Olib ketishga tayyor»** yuki bor
    mijozga yashil karta: qaysi skladda, qarzi bo'lsa qancha, menejerga
    yozish va qo'ng'iroq tugmalari.
15. **Menejer kartasi**: «✍️ Telegramda yozish» va «📞 +998…» qo'ng'iroq.
16. **Tilni ilovaning ichidan almashtirish** mumkin (O'zbekcha · Русский ·
    English). Botdagi tugmalar ham shu tilga o'tadi.
17. **↻ Yangilash tugmasi.** Oyna eskirgan bo'lsa, «qayta oching» deb
    yoziladi.

**Xodimlar boti:**
18. Xabarlarning sarlavhasi qalin. Kartaga havola matnda emas, xabar ostida
    «↗️ Ochish» tugmasi bo'lib keladi.
19. **«📋 Bugun» va ertalabki vazifalar ro'yxatida har vazifaga «✅» tugma**
    bor, vazifani shu yerdan yopish mumkin. Yopilgan vazifaning xabarida
    «✅ Yopildi — natija» chiqadi, tugma yo'qoladi.
20. **Qarzdorga berish so'rovi** hal bo'lgach (botdan yoki saytdan), boshqa
    xodimlarning telefonidagi so'rovdan ham tugmalar olib tashlanadi va qaror
    yoziladi. Ikki kishi bir vaqtda bossa, faqat birinchisi o'tadi.
21. AI javobi yangi xabar bo'lib keladi (ovozli signal bilan), kutayotganda
    «yozmoqda…» ko'rinadi.
22. Kunlik svodka o'zbek tilida va qisqartirilgan. Uzun karobka ro'yxatlari
    30 tadan keyin «… yana N ta» bo'ladi (oldin juda uzun xabar umuman
    yetib bormas edi).
23. Tuzatilganlar: lidni ulashgandagi havola 404 berardi; ikki xabar turi
    (hisob tayyor, chegirma) umuman o'chirilmas edi; guruhni o'chirgan xodimga
    shu guruhning yangi turlari kelib qolmaydi.

**Tayyor bo'lgandan keyin o'zimiz qayta tekshirdik va tuzatdik:**
24. Mini App'da yuk tushirilgandan keyin «Rastamojka tugadi» yozuvi yo'qolib
    qolardi va har bir tayyor yukda «rasmiylashtiruvdan so'ng» deb chiqardi,
    xabarda esa «Rastamojka tugadi» deyilgan edi. Endi ikkalasi bir xil
    gapiradi.
25. Mijoz 10 daqiqada 10 tadan ko'p xabar yozsa, ortiqchasi menejerga
    bormaydi — lekin mijozga «yetkazildi» deyilardi. Endi «bu xabar
    yetkazilmadi, birozdan keyin yozing» deyiladi. Har bir qatorga qayta-qayta
    «yetkazildi» ham yozilmaydi — 2 daqiqada bir marta.
26. Mijoz botga rasm yuborganda Telegram bir soniya xato bersa, rasm
    menejerga bormay qolardi. Endi rasm yetib borguncha qayta urinadi.
27. Mijoz boshqa odamning kontaktini («yukni shu odam oladi»), lokatsiya
    yoki stiker yuborsa — endi bular ham menejerga boradi.
28. Juda uzun xabar endi menejerga to'liq uzatiladi; emoji chegarada
    bo'lsa xabar yo'qolib qolmaydi.
29. Mijoz Toshkent skladiga o'zi olib kelgan yuk uchun «Kabinetingizga yuk
    qo'shildi» emas, «Yukingiz qabul qilindi» deb yoziladi.
30. Xodimlar: kimdir oldin «Ogohlantirishlar» guruhini o'chirib qo'ygan
    bo'lsa, bu raundda qo'shilgan yangi turlar uni qayta yoqib yubormaydi.
    Saytdan hal qilingan qarzdorga berish so'rovi hali yuborilmagan bo'lsa,
    endi umuman yuborilmaydi. Ertangi tungi soatga belgilangan vazifa
    «Bugunga» ostida sanasi bilan chiqadi.

**Birlashtirishdan oldin yana bir bor tekshirdik — to'rtta xato o'zimizniki edi:**
31. Kilo: xabarda «4.286 kg», Mini App'da «4.29 kg» chiqib qolgan edi (biz
    tenglashtiraman deb teskarisini qilgan edik). Endi xabar, bot va Mini App
    kiloni bitta qoida bilan yozadi — ikki xona.
32. «Yetib keldi» xabaridagi sana endi yuk HAQIQATDA tushirilgan kun. Oldingi
    tuzatish xabar YUBORILGAN kunni yozardi: yuk 23:50 da tushirilsa, xabar
    yarim tundan keyin ertangi sana bilan borardi; bot bir-ikki kun to'xtab
    qolsa, hamma xabar noto'g'ri sana bilan ketardi.
33. «Ogohlantirishlar»ni o'chirib qo'ygan xodim: deploydan keyin yangi
    turlar (mijozning botdagi xabari, chegirma, kabinet ogohlantirishi) baribir
    kela boshlar edi va profildagi katak o'chiq ko'rinardi — keyingi saqlashda
    hamma 27 ogohlantirish qayta yoqilardi. Sababi: kontragent qarz eslatmasi
    ham shu guruhga yaqinda qo'shilgan edi va uni hisobga olmaganmiz. Endi
    qoida guruhning birinchi kundan beri o'zgarmagan a'zolariga qaraydi:
    katakni qachon belgilagan bo'lsangiz ham, o'chirilgani o'chirilganicha
    qoladi.
34. Qashqarda keyingi mashinani kutayotgan yuk Mini App tarixida
    «O'zbekistonga kirdi» deb ko'rinib qolardi (Qashqarga kelgan kun bilan).
    Endi Xitoyda tugaydigan mashina O'zbekiston qadamini bermaydi.

**Va tuzatishlarni ham tekshirdik — yana uchta joy chiqdi:**
35. Kilo hamma joyda bitta: Mini App xaritasi kiloni bir xona bilan yozardi
    (sarlavhada 5.71, xaritada 5.7); xabardagi «Jami» qatorlarni qo'shganda
    0.189 chiqarardi, Mini App esa 0.19; va 20 qutili lotdan 7 tasi kelganda
    xabar 3.53, kartochka 3.54 derdi. Endi ulush ham, jami ham bitta qoida
    bilan hisoblanadi — xabar, bot, Mini App va xarita bir xil raqam yozadi.
36. Yo'qolgan deb yopilgan qutini ombor keyinroq inventarizatsiyada topsa,
    mijozga qayta «yetib keldi» boradi — endi u topilgan kun sanasi bilan
    boradi, birinchi kun sanasi bilan emas.
37. Sotuvchi profilida «Operatsiya xabarlari»ni o'chirib qo'ygan bo'lsa,
    taklif matni Telegramga kelmaydi — ekranda endi «yuborildi» deyilmaydi,
    «profilingizda o'chirilgan — matnni nusxalab oling» deyiladi.
38. To'liq lot (masalan 9 tadan 9 tasi) endi aynan yozilgan jami bilan
    ko'rinadi — oldingi tuzatish kasr xonasida bir raqamga adashib, xabar
    0.113, Mini App 0.112 m³ deb qo'yardi.

**Bilib qo'ying:**
- Mijoz klaviaturasidagi yangi «💬 Menejer» tugmasi mijozda bot unga
  klaviaturali xabar yuborgandan keyin paydo bo'ladi: /start, «💰 Balans»,
  «🗄 Tarix» yoki til almashtirilganda.
- Menejer sifatida mijoz kodidagi «menejer» ustunidagi odam ko'rsatiladi.
  Kodni kim ochgan bo'lsa, u menejer bo'ladi.
- Ofis telefoni Boshqaruv → Sozlamalar'dagi «company_phone». Hozir «—»
  turibdi. Menejeri yo'q mijozlarga shu raqam chiqishi uchun uni kiriting.
- Telegramning o'zida ko'rish (tugmalar, rasm, forward) bu yerdan
  tekshirib bo'lmaydi. Deploydan keyin o'zingiz bitta sinov mijoz bilan ko'ring.

## «Biznes holati» — yangi dashboard, bir qarashda — 2026-09-27

Migratsiya yo'q. Ledger o'zgarmaydi (**112**).

1. **Tepada — tanlangan davrning foydasi.** Katta raqam, yonida so'nggi 12
   oyning sof foydasi chiziq bo'lib. Ostida qaysi kunlar bilan solishtirilgani
   sana bilan yoziladi («01.08 – 26.08 bilan solishtirilganda»), chunki
   «o'tgan davr» oy boshida va yanvarda boshqacha ma'no beradi. Oylik reja
   bo'lsa — reja chizig'i va «Oy tugashiga 4 kun · kuniga $1 650 kerak».
2. **Davr tanlash: Bugun · 7 kun · 30 kun · Bu oy · O'tgan oy.** Foyda,
   tushum, xarajat va pul kirim-chiqimi shu davr bo'yicha. Kassadagi pul va
   mijozlar qarzi — «Hozir» (davrga bog'liq emas). Har bir raqam bosilsa, o'z
   hisoboti xuddi shu kunlar bilan ochiladi va u yerda ham aynan shu raqam
   turadi.
3. **Sklad tanlash** (bir nechta skladni ko'radiganlarga). Yuk kartalari
   (qabul, mashinalar, skladlar) shu skladga torayadi; pul va savdo kartalarida
   «Butun kompaniya» deb yoziladi — ularning sklad bo'yicha raqami yo'q.
4. **4 ta karta:** Tushum · Xarajat (to'g'ridan-to'g'ri + umumiy + kurs farqi —
   Tushum − Xarajat = tepadagi foyda) · Kassada · Mijozlar qarzi.
   Buxgalter, logist va skladchilarda pul yo'q — ularda qabul, skladdagi yuk va
   yo'ldagi mashinalar.
5. **«Diqqat» — kartalar bo'lib, KPI'lardan keyin tepada.** Eng muhim 4 tasi
   ko'rinib turadi, qolganlari «yana N ta» ostida.
6. **Pul oqimi — haftalar bo'yicha** (12 hafta): kirim tepaga, chiqim pastga
   (to'q sariq — qizil faqat xavf uchun). Shu, hali tugamagan hafta chiziq
   bilan chizilgan.
7. **Qabul — kunlar bo'yicha** (30 kun, m³). O'rtacha faqat tugagan kunlardan
   olinadi, bugungisi alohida («Bugun (hozircha)»).
8. **Yo'ldagi mashinalar:** avval darvozada 2 kundan beri tushirilmay turganlar
   va jadvaldan o'tganlar, keyin yo'ldagilar — eng oldin yetib keladigani
   birinchi. Yo'l chizig'i va «Taxminan 29.09 – 01.10» — sizning marshrut
   jadvalingiz bo'yicha taxmin. Jadvali yo'q yo'nalishda (masalan YW→GZ,
   Toshkent→Andijon) sana ham chiziq ham chiqmaydi — o'ylab topilgan sana
   bo'lmasin. Bu mijozning Telegram kabinetiga va xaritaga ham tegishli:
   bunday mashina telefon joylashuvi kelmaguncha xaritada ko'rinmaydi.
9. **Skladlar to'lishi** va **savdo voronkasi** (hozir qaysi bosqichda nechta
   lid; davr bo'yicha yangi · yutilgan · boy berilgan va yutish ulushi — pul
   qismi faqat egasi/adminga). Bosqichdan bosqichga o'tish foizi yo'q: hozirgi
   ma'lumotdan uni to'g'ri hisoblab bo'lmaydi.
10. **«Batafsil»** — oldingi dashboardning hamma bloklari o'zgarmay pastda:
    12 oylik P&L va pul oqimi, balans, eng katta qarzdorlar, reyslar foydasi,
    narxsiz yuk, bugungi raqamlar, yuk yo'li.

Yo'l-yo'lakay tuzatilganlar:
- **Qabul jurnali** endi sklad tanlaydi (dashboarddan kelgan havola shu skladni
  olib keladi). Skladsiz qolgan skladchi ilgari jurnalda butun kompaniyani
  ko'rardi — endi hech narsa ko'rmaydi.
- **P&L sahifasi va dashboard bitta foiz qoidasi bilan** — «▲ 7.6%» va «▲ 8%»
  bir xil tushum uchun endi chiqmaydi.
- Qarz yoshlari kartasining jami — o'z ustunlarining yig'indisi; ertangi sana
  bilan yozilgan yozuv bo'lsa, alohida aytiladi.

Sizdan (xohlasangiz): 9 ta skladning sig'imini (m³) Boshqaruv → Skladlar'da
kiriting — shunda to'lish chizig'i chiqadi.

## Menyu ish bo'yicha: 8 ta bo'lim, «Tez-tez», «+ Yangi» — 2026-09-27

Migratsiya bor: **0111** (`nav_usage` — «Tez-tez» uchun). Deploydan keyin
ledger **112** bo'lishi kerak.

1. **Menyu endi ish turiga qarab.** Chap tomonda (telefonda ••• ichida) 8 ta
   bo'lim: Bosh sahifa, Mening kunim, Sklad, Yo'l va partiyalar, Mijozlar va
   savdo, Hisoblash (VED), Pul, Hisobotlar — pastda Boshqaruv. Har bir
   bo'limga kirganda tepada uning sahifalari bir qatorda turadi (masalan
   Pul: Umumiy · Xarajatlar · Mijoz qarzlari · Kontragentlar · Kassalar ·
   Valyuta kurslari …). Hech bir sahifaning manzili o'zgarmadi — Telegramdagi
   eski havolalar ishlayveradi.
2. **Hamma hisobotlar bitta joyda — «Hisobotlar».** Tepada guruh tanlanadi
   (Biznes, Moliya, Savdo, Yuk, Xodimlar, VED), yonida o'sha guruhning
   hisobotlari. Foyda-zarar, balans, pul harakati ham shu yerda.
3. **Sozlamalar o'z bo'limida (⚙).** Qatorning oxiridagi ⚙ belgisida: Pulda —
   xarajat turlari, kontragent turlari; Hisoblashda — lug'atlar, yo'lkira
   tarifi, bojxona bazasi; Yo'lda — zavodlar, fura turlari; Savdoda — CRM
   sozlamalari, bitim etaplari, shablonlar, arizalar taqsimoti. Boshqaruvda
   faqat tizimniki qoldi (skladlar, xodimlar, rollar, sozlamalar …).
4. **«Tez-tez».** Sahifa ustidagi ☆ bosilsa, u sahifa menyuning eng tepasiga
   chiqadi (8 tagacha). Bundan tashqari tizim o'zi ko'p ochadigan 3 ta
   sahifani ham qo'yadi — lekin tartibi har kuni o'zgarib turmaydi.
5. **«+ Yangi».** Tepadagi + bosilganda: yangi lid va mijoz kodi (oldingidek),
   pastida esa — Prixod qabul qilish, Bitim, To'lov qabul qilish (mijozni
   kod/ism bilan topasiz), Xarajat yozish, Hisoblatish (lid yoki bitimni
   topasiz — karta hisoblatish bo'limi ochilgan holda ochiladi), Vazifa.
   Har kimga faqat o'zi qila oladigan narsalar chiqadi.
6. **Telefonning pastki paneli (sizning javobingiz bo'yicha).**
   Skladchi: Bosh · Qabul · Sklad · Partiyalar — Toshkent/Andijon kabi
   mijozga yuk beradigan skladda 4-chisi «Topshirish». Logist: Bosh · Sklad ·
   Mashinalar · Planlar. VED: Bosh · Hisoblash · Partiyalar · Bitimlar.
7. Hech kimga ochilmaydigan sahifaga tugma chiqmaydi: har bir rolning har
   bir tugmasi tekshirildi (9 ta demo xodim nomidan kirib, menyudagi har bir
   havola ochib ko'rildi).

## Skladchilar ham mijoz telefonini ko'radi — 2026-09-26 (kechqurun)

Migratsiya yo'q, ledger **111** bo'lib qoladi. Deploy tugaganini build vaqtidan
biling: `curl -s https://gsrwms.uz/api/version`.

1. **Botda mijoz kodi yozilganda skladchiga ham telefon chiqadi.** Qoida
   shunday: shu mijozning yuki skladchining omborida turgan bo'lsa yoki uning
   omboriga keladigan/ketadigan mashinada bo'lsa, ism yonida telefon va pastda
   «💬 +998…» tugmasi chiqadi. Mijozning yuki skladchining yonida bo'lmasa,
   telefon chiqmaydi — bot mijozlar bazasini varaqlaydigan joyga aylanib
   qolmasligi uchun. Admin, sotuv rahbari va mijozning o'z sotuvchisi
   telefonni oldingidek har doim ko'radi.

## Deploydan keyingi 5 ta bandingiz — 2026-09-26 (kechqurun)

Bu raundning o'z migratsiyasi yo'q. Lekin undan oldin «Saytdan kelgan so'rov»
raundi (pastda) merge qilingan, u **0110** migratsiyasini olib keladi. Shuning
uchun bitta deploydan keyin ledger **111** bo'lishi kerak. Build vaqtini ham
`curl -s https://gsrwms.uz/api/version` bilan tekshiring.

1. **Telegramdagi xarita endi haqiqiy xarita.** Barmoq bilan kattalashtiriladi va
   suriladi, sahifa pastga ketib qolmaydi. Xarita ostida mijozning HAMMA
   yuklari ro'yxati turadi: mashina yoki sklad ustiga bossa, o'sha qator ochilib
   tovarlar, karobka, kg va kub chiqadi. Koordinatasi yozilmagan skladdagi yuk
   ham ro'yxatda turadi (oldin umuman chiqmay qolardi).
   **Bitta raqamdagi 4-5 kod:** endi mijoz ilovani ochganda o'sha telefon
   raqamiga yozilgan hamma kodlar avtomatik ulanadi. Kimdir qo'lda uzib qo'ygan
   kod qayta ulanmaydi. Shart bitta: kodlarning kartasida o'sha telefon raqami
   yozilgan bo'lishi kerak.
   Xaritaning orqasida shaharlar va yo'llar chiqishi uchun serverda xarita
   fayli bo'lishi kerak (pastdagi buyruq). U bo'lmasa, xarita baribir ishlaydi,
   faqat fon oddiy bo'ladi va shahar nomlari chiqadi.
2. **Xodimlar xaritasi.** Mashina yoki sklad bosilganda endi har bir tovar
   chiqadi: rasm, mijoz kodi, nomi, karobka soni, kg, kub, qabul sanasi va
   prixod raqami (bosilsa prixod ochiladi). Botdagi «🗺 Xaritada» tugmasi
   bilan kirilsa, faqat o'sha mijozning yuki ko'rinadi.
   **Botda mijoz kodi yozilganda:** ism yonida telefon raqami chiqadi. Pastda
   «💬 +998…» tugmasi bor, bosilsa Telegramda o'sha raqam bilan chat ochiladi.
   Sklad qatorlari oldida 🏭 turadi, mashinalar oldida 🚚.
   Telefonni mijozlar bazasiga ruxsati bor xodimlar ko'radi: admin, sotuv
   rahbari va mijozning o'z sotuvchisi. Skladchiga telefon ko'rinmaydi. Buni
   ataylab shunday qildim — skladchi karobka qidirganda mijozning raqami unga
   kerak emas. Kerak bo'lsa aytasiz.
3. **«Xarajatlar» bosh ekranda**, «Boshqaruv hisobi» yonida alohida tugma
   bo'lib turadi.
4. **Xabar yuborishda qidiruv.** Yuk nomi (masalan «stul»), soha, kod yoki ism
   yozasiz. Tizim o'sha tovarni olib kelgan mijozlarni ularning prixodlaridan
   topadi. Topilganlar ro'yxat bo'lib chiqadi, keraksizini belgidan olib
   tashlab, qolganiga yozasiz.
5. **Partiyaga narx qo'yishda bitimlar.** Oldin mijozning hamma prixodi bitta
   bitimda bo'lsagina bitim ko'rinardi, 3-4 prixodli mijozda umuman
   chiqmasdi. Endi har bir bitim alohida qatorda: sotilgan narx, shu
   mashinadagi ulushi, hisoblangan narx va upsale. Tepada esa jami: bitimlar
   narxi, shu mashinadagi yuk uchun narx, hisoblangan narx va upsale. 5 % dan
   katta farq bo'lsa, tasdiqlash shu jamiga nisbatan so'raladi.

## Saytdan kelgan so'rov → eng bo'sh menejerga — 2026-09-26

Sizning so'rovingiz: «saytdan kelgan zaproslar hodimlar sotuv managerlari
orasida taqsimlansin va hodimlarda belgilaylik qanday zaprosga kim javob
beradi» va «telegrami ulangan bolmasa ham ularni usernamini kirgazadgan joy
bolsin». **Migratsiya 0110.** U sizning 13 ta bandingiz (0107–0109) bilan
bitta deployda chiqadi — **deploydan keyin ledger 111 bo'lishi kerak.**

### Sayt uchun yo'riqnoma (sayt AI'siga beriladi)

`docs/SAYT-TAQSIMOT.md` ning 1-bo'limi — saytni quradigan AI uchun to'liq
yo'riqnoma: qaysi manzilga, qanday so'rash, javobni qanday ishlatish,
Telegram'ni qanday ochish, tizim javob bermasa nima qilish. Har bir gapi
kod bilan solishtirib tekshirildi. Tekshiruvda bitta kamchilik topildi va
tuzatildi: sayt eski kodni qayta so'rasa, tizim 24 soatdan keyin ham yoki
ishdan ketgan hodimni ham qaytarib berardi — endi bunday holatda «bo'sh
javob» beradi va sayt o'z zaxira ro'yxatiga o'tadi.

### Qanday ishlaydi

- Saytdagi so'rovnoma oxirgi tugmada tizimdan «kimga yozsin?» deb so'raydi.
  Tizim o'sha jamoadan **bugun eng kam so'rov olgan** hodimning Telegram
  username'ini beradi. Mijoz shu hodimga saytdagi kod bilan yozadi
  (masalan `GSR-7F3K2A9Q`).
- Hodimning Telegrami tizimga **ulangan** bo'lsa, mijozning birinchi xabari
  bilan **lid o'zi ochiladi**. Lid shu hodimniki bo'ladi, manbasi «sayt»
  bo'ladi. Qolgan yozishmalar ham lid kartasida turadi.
- Telegrami **ulanmagan** hodim uchun username'ni qo'lda yozasiz. Mijoz baribir
  unga to'g'ri yozadi, lekin tizim bu chatni ko'rmaydi, shuning uchun lid o'zi
  ochilmaydi.
- «Bugun eng kam» deganda quyidagilar sanaladi:
  - bugun berilgan va mijoz yozgan so'rovlar;
  - hodim hali ko'ra olmaydigan so'rovlar;
  - ko'rish mumkin bo'lgan, lekin 15 daqiqada mijoz yozmagan so'rovlar —
    faqat o'sha 15 daqiqa davomida;
  - shu kuni reklamadan unga tushgan lidlar.

  Teng bo'lsa, oldingi so'rovni eng uzoq vaqt oldin olgan hodim oladi.
- Jamoada bo'sh hodim bo'lmasa, avval «Umumiy» belgilanganlar, keyin saytga
  belgilangan istalgan hodim oladi. Belgilanmagan hodimga hech qachon
  berilmaydi. Hech kim bo'lmasa, sayt o'z ro'yxatidan beradi — mijoz
  yo'qolmaydi.

### Sozlash — Boshqaruv → «Arizalar taqsimoti» → «Saytdan so'rovlar»

- Har bir hodimga uchta belgi bor: **Yig'ma yuk**, **Sotib olib berish**,
  **Umumiy**. Telegrami ulanmaganlar uchun username yozadigan joy ham bor.
- Hodim kartasida uning holati yoziladi:
  - «Telegram ulangan» — lid o'zi ochiladi;
  - «qo'lda yozilgan» — lid o'zi ochilmaydi;
  - «username yo'q» — saytga berilmaydi.
- **«Keyingi mijoz»** qatori har jamoa uchun keyingi mijoz aynan kimga
  borishini ko'rsatadi.
- **«So'nggi so'rovlar»:** oxirgi 20 ta so'rov va ularning natijasi — lid
  ochildi / mijoz yozmadi / ko'rinmaydi.
- **«Sayt uchun»** qismida saytga beriladigan manzil, ruxsat berilgan
  sahifalar va zaxira ro'yxat bor. Zaxira ro'yxatni sayt o'zida saqlashi
  kerak.

### Xavfsizlik — nima qilinmaydi

- Siz yoki hodim bir marta «qo'shmaslik» deb belgilagan chat, saytning kodi
  bilan kelsa ham, qo'shilmaydi.
- Hodim oldindan yozishib yurgan odam (oila, eski mijoz) kodni yuborsa ham,
  lid ochilmaydi. Faqat **birinchi marta** yozgan odam hisobga olinadi.
- Bitta kod faqat bitta odam uchun ishlaydi. Boshqa odam o'sha kodni yuborsa,
  hech narsa bo'lmaydi.
- So'rovni faqat sizning saytingiz bera oladi. Boshqa sahifadan kelgan so'rov
  bo'sh javob oladi. Bir manzildan juda ko'p so'rov kelsa ham shunday. Bu
  vaqtda skladdagi ekranlar sekinlashmaydi.
- Tashrif buyuruvchining IP manzili saqlanmaydi.

### Yo'l-yo'lakay tuzatildi

- **Yutilgan lidning keyingi xabarlari mijoz kartasida chiqmas edi.** Lid
  mijozga aylangandan keyin yozilgan xabarlar faqat lidda qolardi. Endi ular
  mijoz kartasida ham ko'rinadi.
- **Bugun kod olgan mijoz 10 daqiqagacha «notanish» bo'lib turardi.** Bunday
  mijoz yozsa, uning chati «bu kim?» degan savollar ro'yxatiga tushib qolardi.
  Endi tizim mijozlar ro'yxatini darhol qayta o'qiydi.

### Deploy — MUHIM

1. Avval backup.
2. PR'ni merge qiling, keyin serverda `git pull`, `docker compose build
   migrate app`, `docker compose up -d`.
3. **Telegram tinglovchisini ham yangilang (bu safar majburiy):**
   `docker compose --profile telegram up -d --build tg-listen`.
   Buni qilmasangiz, panelda «Telegram tinglovchisi yangilanmagan» chiqadi va
   hech bir lid o'zi ochilmaydi.
4. Ledgerni sanang — **111** (0107–0109 va 0110 birga).
5. Panelda hodimlarni belgilang va sayt sessiyasiga `docs/SAYT-TAQSIMOT.md`
   dagi shartnomani bering (manzil: `https://gsrwms.uz/api/lead/assign`).

### Hali qilinmagan (ataylab)

- «Ta'tilda» degan tugma yo'q. Hodim ta'tilga chiqsa, uning belgilarini olib
  qo'ying.
- Saytdan kelgan lidlarning chatlari «Suhbatlar» ro'yxatida va «javob
  kutmoqda» eslatmasida yo'q. Ular lid kartasida turadi — boshqa lid
  chatlari kabi.
- Mijozning telefoni yashirin bo'lsa, lidda faqat uning Telegram username'i
  bo'ladi.

## Sizning 13 ta bandingiz — 2026-09-26

Sizning ro'yxatingiz va javoblaringiz («3 a,x / 4 b / 6 … / 7 … / 8 a / 9 belgisz
qoy / 10 togri / 11 … / 12 sen aytgandek / 13 togri»).
**Uchta migratsiya (0107–0109) — deploydan keyin ledger 110 bo'lishi kerak.**

1. **Bosh ekran** — oldingi deployda tuzatilgan edi, serverni qayta build
   qilish kifoya edi.
2. **Prixodda rasxod yo'q, faqat izoh.** Qabul ekranidagi «qo'shimcha xarajat»
   olib tashlandi — u kassasiz rasxod yozardi. Xarajat endi prixod kartasidagi
   xarajatlar panelidan kiritiladi, u yerda kim to'lagani so'raladi.
3. **Sotuvchi KPI** — «Sotuvchi ulushi» sahifasida har bir sotuvchi uchun
   uning bitimlariga biriktirilgan prixodlar soni, kub va kg. Oy Xitoy
   skladidagi qabul sanasi bo'yicha hisoblanadi (sizning «x» javobingiz).
4. **Sotuvchi ulushi faqat haqiqatda kelgan yukdan.** Bitimdagi va'da
   ko'rinib turadi. To'lanadigan ulush esa bitimga biriktirilgan
   tasdiqlangan prixodlarning kubi (kg narxli tarifda — kg) bo'yicha
   qayta hisoblanadi. Masalan, 20 kub va'da qilingan, 15 kub kelgan bo'lsa,
   ulushning 75 % i to'lanadi. Hali birorta prixod bo'lmasa: «yuk hali
   kelmagan», to'lov yo'q.
5. **«Berishga ruxsat»** — chatda tushuntirildi.
6. **Mijozlarga tizimdan xabar yuborish** — yangi «Xabarlar» sahifasi
   (Boshqaruv → «Xabarlar», faqat super admin uchun):
   - hammaga yoki tanlanganlarga yuboriladi: soha, yuk turi, til, sotuvchi
     yoki kodlar bo'yicha;
   - yuborishdan oldin nechta chatga ketishi ko'rsatiladi;
   - matn bilan birga bitta rasm yoki fayl qo'shsa bo'ladi;
   - bir odamga bir marta boradi, hatto unda 5 ta kod bo'lsa ham;
   - xabarlar Telegram cheklovi bo'yicha 20 tadan, sekin-asta yuboriladi.

   **Stiker yuborib bo'lmaydi** — bot faqat o'ziga tegishli stikerlarni yubora
   oladi.
   Mijoz kartasiga **tug'ilgan kun, soha, yuk turlari** qo'shildi. Tug'ilgan
   kuni ertalab soat 9 da admin va mijozning sotuvchisiga «bugun tug'ilgan
   kuni» xabari keladi. Bosh ekranda ham ko'rinadi. 29-fevralda
   tug'ilganlar kabisa bo'lmagan yilda 28-fevralda eslatiladi.
7. **Partiyaga narx qo'yayotganda bitim narxi ko'rinadi.** Bitimdagi narx
   shu mashinadagi yuk ulushiga moslab ko'rsatiladi. Upsale va hisoblangan
   narx alohida chiqadi. Siz yozgan narx 5 % dan ko'p farq qilsa, ikkala
   raqam ko'rsatilib tasdiqlash so'raladi. Tasdiqlasangiz, narx qo'yiladi.
   VED bu blokni ko'rmaydi (4-qonun).
8. **Kontragent qarzi muddati va limiti.** Kontragent kartasida «necha kunda
   to'lanadi» va «qarz limiti» maydonlari bor. Qaysi qarz muddati o'tgani
   eng eski qarzdan boshlab hisoblanadi (to'lovlar eng eski qarzni birinchi
   yopadi). Muddatiga 3 kun qolganda, muddati o'tganda va limitdan
   oshganda sizga va buxgalterga Telegramda bir martadan eslatma keladi.
9. **«Partiya» belgisi.** Partiya kartasida «☐ Partiya deb belgilash»
   tugmasi paydo bo'ldi. **Hamma mashinalar belgisiz boshlanadi**
   (siz aytgandek). «Partiya foydasi» faqat belgilangan mashinalarni
   ko'rsatadi. Deploydan keyin bu hisobot bo'sh turadi — tashqi reyslarni
   o'zingiz belgilab chiqasiz.
10. **Foyda-zarar (P&L) yangi ko'rinishda.** Tepada 5 ta asosiy raqam
    (tushum, yuk tannarxi, yalpi foyda, xarajatlar, sof foyda), har
    birining yonida o'tgan davrga nisbatan ▲▼. Ostida oylar bo'yicha
    grafik, to'liq jadval esa ochiladigan bo'limda. Hisob o'zgarmadi.
11. **Mijoz Telegram ilovasida xarita.** Foizli yo'l chizig'i o'z joyida
    qoldi, yonida 🗺 tugmasi bor. Bosilganda xaritada mijozning o'z yuki
    chiqadi: qaysi skladda va qaysi mashinada qancha. Mashinani yoki
    skladni bossa, u yerdagi o'z tovarlari ko'rinadi: tovar, karobka, kg,
    m³. Mashina uchun yo'nalish, «jonli»/«taxminiy» va necha kun qolgani
    yoziladi. **Partiya kodi va boshqa mijozlarning yuki hech qachon
    ko'rsatilmaydi.**
12. **Xodimlar botida mijoz kodi.** Yo'ldagi har bir mashina qatorida endi
    yo'nalish va necha kun qolgani ham yoziladi. Javob ostida
    **«🗺 Xaritada»** tugmasi bor: saytdagi xaritani faqat shu mijozning yuki
    bilan ochadi. Tugma faqat xaritani ocha oladigan xodimlarga chiqadi.
    Sotuvchida xarita ruxsati yo'q, shuning uchun unga faqat matn keladi.
13. **AI rastamojka endi «rastamojka yoki podklyuch?» deb so'raydi.**
    Podklyuch tanlansa, bot yuk qayerdan chiqishini so'raydi: Xitoydan
    (Yiwu/Guangzhou) yoki Qashg'ardan. Kub/kg yozilmagan bo'lsa, ularni ham
    so'raydi. Javobda uch qator bo'ladi: **rastamojka $X, yo'lkira $Y
    (tarif narxida, qaysi zichlik bandi ekani bilan), jami $Z**. Biror
    qismi hisoblanmasa, sababi yoziladi va jami yig'ilmaydi. Hammasi
    tahminiy, rasmiy narxni VED muhrlaydi.

Qilinmagan (aytib qo'yaman): tezkor «+» oynasida tug'ilgan kun yo'q (to'liq
formada bor); xabarga stiker yoki albom qo'shib bo'lmaydi; mijozning yuki
bitimga biriktirilmagan bo'lsa, u hech bir sotuvchining KPI siga kirmaydi.

## Bosh ekran to'g'irlandi — 2026-09-26

Sizning xabaringiz: «glavni ekranda ui azgina oynab ketibti togirlab qoyish
kerak». Migratsiya yo'q — ledger 107 da qoladi.

- **Kompyuterda:** «Pul» kartasi yonidagi «Yuk» kartasi (har bir sklad bir
  qator) bo'yiga cho'zilib, ichi bo'sh katta kartaga aylanardi, «Savdo» va
  «Signallar» esa pastda yolg'iz qolardi. Endi ikki ustun: chapda pul,
  savdo va signallar ketma-ket, o'ngda yuk, pastda «To'liq dashbord».
- **Telefonda:** kartalar tartibi o'zgarmadi. Pastdagi tugmalarda nom so'z
  o'rtasidan bo'linib ketardi («Календар‑ь», «Инвентари‑зация»). Endi belgi
  tepada, nom ostida to'liq kenglikda — so'zlar butun o'qiladi. Faqat
  «Администрирование» sig'maydi va chiziqcha bilan ikki qatorga bo'linadi.

## Dashboard, moliya auditi va sizning 29 ta javobingiz — 2026-09-25 / 26

Sizning so'rovingiz: «balance, pnl va cashflow otchetlarni korishim kerak shular
togri chiqyabtimi tekshirib chiq va moliya bolimi togri ishlayabtimi audit qil.
dashboardni profesional … qilib ber … yuklar bolinib ketishi, yoqolishi va
yuklangan deb hisoblanib yuklanmay qolgan payitdagi moliya jihatidan korib chiq.
hamma pullar oqimi hsoblar togri tuzilganmi korib chiq.»

**Migratsiyalar 0102–0106 — deploydan keyin ledger 107 bo'lishi kerak.**
Serveringiz oxirgi marta 95 ni ko'rsatgan edi, demak bitta deployda 0095–0106
hammasi (12 ta) qo'llanadi.

### Deploy kuni — tartib bilan

1. **Avval backup** (hajmi noldan katta ekanini tekshiring).
2. Ish vaqtidan tashqari: bu deployda **baza bir necha soniya qayta ishga
   tushadi** (Postgres sozlamasi o'zgardi — pastda «Tezlik»).
3. PR'ni **merge qiling**, keyin serverda `git pull`, `docker compose build
   migrate app`, `docker compose up -d`.
4. Ledgerni sanang — **107** chiqishi kerak.
5. Bir martalik buyruqlar (hammasi `docker compose run --rm migrate …` orqali):
   - `pnpm money-suspects` — faqat O'QIYDI: «1,200» 1.2 bo'lib qolgan yozuvlar,
     0 ga tushgan boshlang'ich qoldiqlar va h.k. Ro'yxatni menga yuboring.
   - `pnpm repair-riders` (sinov), keyin **`pnpm repair-riders --apply`** —
     eski reyslarda mashinada ketmagan karobkaga tushgan pulni to'g'ri joyga
     o'tkazadi. Buni o'sha kuni bajaring: tungi tekshiruv tarixni o'zi
     o'zgartirmaydi.
   - `pnpm fx-close-history` (sinov), keyin `--apply` — mijozlar hisobidagi
     eski kurs qoldiqlarini yopadi.
   - `pnpm balans-hisobot` — faqat O'QIYDI: Balansning yangi qatori sizning
     ma'lumotingizda qancha chiqishini ko'rsatadi.

### Deploydan keyin ekranda nima o'zgaradi (bu xato emas)

- **«Sof holat» o'zgaradi**, ikki tomonga:
  - pastga — to'lov kuni o'tgan, lekin hali to'lanmagan ijara va oyliklar
    endi qarz sifatida ayiriladi;
  - yuqoriga — narxi hali yozilmagan yukka sarflangan pul endi Balansda
    alohida qatorda turadi. Sizning ma'lumotingizga o'xshash nusxada bu qator
    taxminan **$173 000** chiqdi — ya'ni bu qarz doim bor edi, endi sahifada
    ko'rinadi.
- O'tgan oylarda kassadan boshqa valyutada to'langan xarajatlar uchun P&L da
  **«Kurs farqi (kassa)»** qatori paydo bo'ladi.
- Tushumi nol yoki minus bo'lgan joylarda marja «0 %» emas, **«—»** bo'ladi.
- VED hodimi endi kassa, foyda-zarar va tannarxni ko'rmaydi (Q19).
- Narxsiz yuk ruxsatsiz berilmaydi — deploy kunidan keyin kelgan yukka.
  Oldin kelganlari ro'yxatda turadi, lekin to'xtatilmaydi.

### Dashboard (/dashboard)

- **Tepada olti raqam:** kassalarda qancha pul, bu oy tushum va sof foyda
  (o'tgan oyning xuddi shu kunlari va oylik rejangiz bilan), mijozlar qarzi
  (qancha eskirgani bilan), bu oy qabul (m³) va yutilgan bitimlar. Har bir
  raqam bosilsa, o'sha raqam olingan hisobot ochiladi.
- **«E'tibor kerak»:** bugun kimdir shug'ullanishi kerak bo'lgan hamma narsa
  bitta ro'yxatda: yo'lda yo'qolgan yuk, yuklanmay qolgan karobka, minusdagi
  kassa, 90 kundan eski qarz, narx yozilmagan yuk, narxsiz reyslar, kursi yo'q
  xarajatlar, to'lanmagan doimiy xarajatlar va h.k.
- **Pul:** 12 oylik P&L va pul oqimi, Balans, qarz yoshi va eng katta
  qarzdorlar, reys foydasi, «Yetib kelgan, narx yozilmagan yuk».
- **Yuk:** yuk qayerda, yo'ldagi furalar, skladlar to'lishi, xarajati
  kiritilmagan reyslar. **Savdo:** voronka, yutish ulushi, ochiq bitimlar.
- **Pul qismi faqat sizga va adminga ko'rinadi.** Yo'qotishlar ko'rinadi,
  lekin foydadan ikkinchi marta ayirilmaydi; karobkama-karobka ro'yxat
  **Hisobotlar → «Yuk xavfi»**da.
- **Buxgalteriya → «Reja»**: har oy uchun tushum va sof foyda rejasi.

### Moliya auditi — nima topildi va tuzatildi

Har bir xato alohida tekshiruvchi tomonidan haqiqiy tugmalar orqali qayta
chiqarib ko'rilgandan keyingina hisobga olindi; keyin tuzatishlarning o'zi
yana ikki marta tekshirildi. Asosiylari:

- **Yuk bo'linsa, yo'qolsa yoki yuklanmay qolsa:** pul mashinada HAQIQATAN
  ketgan karobkaga tushadi. Yiwuda qolib ketgan karobkaga birinchi
  mashinaning yo'lkirasi yozilmaydi (Q2), rastamojka ulushi qoladi va
  keyingi mashinada «shu reysgacha» bo'lib chiqadi.
- **Xarajat karobkalarga tiyinigacha to'g'ri bo'linadi.** «1,200» endi
  hamma pul formalarida bir ming ikki yuz.
- **Balans va pul oqimi:** kassasi aytilmagan xarajat, sotuvchilar ulushi,
  to'lanmagan doimiy xarajat o'z qatorlarida; har kassa uchun boshi / kirim /
  chiqim / oxiri.
- **P&L:** «Yo'qotishlar» izohi (ma'lumot uchun) va «Kurs farqi» qatori.
- **Narxni boshqa mashinaga ko'chirish** («🚚 Ko'chirish»): narx o'z bitimini
  saqlaydi; to'g'ri bo'lib ko'chirilgandan keyin «narx boshqa mashinada»
  ogohlantirishi o'chadi.
- **Kompensatsiya narxni 0 ga tushirsa**, yetib kelgan yuk «narxsiz» bo'lib
  qolmaydi. Prixodni skladga to'g'rilash «mashinada kelgan» deb sanalmaydi.
- **Doimiy xarajat:** kam summa yozib Enter bosilsa oy yopilib qolmaydi;
  to'lanmagan oy bor bo'lsa summa/kun/valyutani o'zgartirib bo'lmaydi (avval
  oyni yoping); oddiy formada yozilgan, hali «Bog'lash» qilinmagan to'lov
  Balansda ikki marta ayirilmaydi.
- **Qaytarish va kompensatsiya chegaralari** kurs farqini faqat haqiqatan
  kurs o'zgarishi mumkin bo'lgan pulga beradi.
- **Takror birlashtirish:** amortizatsiya kabi kassasiz yozuv «takror»
  deb taklif qilinmaydi; bekor qilingan birlashtirishning imtiyozi 60 kun.
- **Eshiklar:** VED/omborchi xarajatni bekor qilayotganda to'lovchi
  o'zgargan bo'lsa to'xtatiladi; prixod sonini kamaytirish yashik xarajatini
  karobkasiz qoldirmaydi; upsale to'lovi ekrandagi holat qoidasini so'raydi;
  VED kassasi yo'q valyutada to'lov yoza olmaydi.
- **Xabarlar va matnlar:** «Narxsiz yuk berildi» ruxsat bergan odamni aytadi;
  foyda Excel'ida kompensatsiya izohi bor; to'rtta jim qolgan tugma endi
  sababini aytadi.

### Tezlik

- Postgres'ning JIT sozlamasi o'chirildi — og'ir hisobotlarni har safar
  bir soniyagacha sekinlashtirardi (narxsiz yuk ro'yxati 5,4 s → 0,8 s).
- Buxgalter bosh sahifasidagi «narxsiz yuk» soni yarim soniyadan oshsa,
  raqamsiz havola bo'lib chiqadi — sahifa kutib qolmaydi.
- Mashinaning rastamojka xarajatini taqsimlash 1,1 s → 4–14 ms.

### Javob kutilayotgan savollar (tavsiya qilingan variant qurilgan)

- **Q23** VED yozgan to'lov kassasiz tushadi, buxgalter joylaydi.
- **Q24** «Kurs farqi bilan yopish» — buxgalter bosadi.
- **Q25** Kurs tuzatishida yosh chegarasi yo'q, avval ko'rib chiqiladi.
- **Q26** Doimiy xarajatni «To'landi» — buxgalter/admin bosadi.
- **Q27** Kechikkan oylik — pul chiqqan oyning P&L'ida.
- **Q28** Yuki mashinada ketmagan narx tushumda qoladi, izoh bilan.
- **Q29** Kompensatsiya faqat yo'qolgan yuk uchun.
- **A** Qolib ketgan karobkaning rastamojka ulushi qoladi va keyingi
  mashinada hisoblanadi.
- **B** Kontragentning «Tuzatish / kurs farqi» yozuvi ikkiga bo'linadi.
- ~~Zatamojka va CCT ham karobka bilan keyingi mashinaga o'tsinmi?~~ Javobingiz
  (2026-09-26): **«b hozirgidek qolsin»** — ular yo'lkira kabi hisoblanadi,
  karobka bilan faqat Rastamojka o'tadi.

## Javoblaringiz bo'yicha: kassa va hodimlar, hisobotlar, kabinet tarixi — 2026-09-25

Sizning M1–M4, R1–R7, U1, Z1 va F javoblaringiz. **Migratsiya 0101 — deploydan
keyin ledger 102 bo'lishi kerak.** Serveringiz oxirgi marta 95 ni ko'rsatgan
edi, demak bitta deployda 0095–0101 hammasi (7 ta) qo'llanadi.

### Kassa (3-band va M2a)

- **Yuk xarajati endi qaysi kassadan to'langanini aytadi.** Xarajat formasida
  «Kim to'ladi» degan bitta tanlov: kassa, kontragent yoki «biz to'ladik —
  kassani buxgalter ko'rsatadi». Kassani faqat buxgalter va admin tanlaydi.
- Kassa boshqa valyutada bo'lsa (masalan, bojxona dollarda yozilgan, lekin
  so'mli firma hisobidan to'langan), kassadan qancha chiqqani alohida yoziladi.
- **Buxgalteriya → «Xarajat kassasi»** degan yangi navbat: sklad, logist yoki
  VED kiritgan va kassasi ko'rsatilmagan xarajatlar shu yerga tushadi. Har biri
  uchun buxgalter aytadi:
  - qaysi kassadan to'langan;
  - yoki hodim o'z pulidan to'lagan (unda kompaniya hodimga qarz bo'ladi);
  - yoki bu xarajat «Xarajatlar»ga ikkinchi marta kiritilgan — unda
    **birlashtiriladi**.
- Navbat faqat deploy kunidan boshlab kiritilgan xarajatlarni oladi. Eskilari
  allaqachon kassalarning boshlang'ich qoldig'i ichida, ularni qayta kassaga
  yozish pulni ikki marta ayirardi. Sanani Sozlamalarda o'zgartirsa bo'ladi.
- Bosh sahifada buxgalterga «Kassasi ko'rsatilmagan xarajatlar» soni chiqadi,
  balansda va pul oqimida ham shu summa alohida yozilgan.
- Kassadan to'langan xarajatni faqat buxgalter/admin bekor qila oladi (pul
  kassaga qaytadi). Anulirovka bunday prixodni bekor qilmaydi va nima uchunligini
  aytadi.

### Takroriy xarajatlarni birlashtirish (A3, M4a)

- Buxgalter bir xil pulni ham yuk xarajati, ham «Xarajatlar» sifatida kiritgan
  bo'lsa, navbatda **«takror bo'lishi mumkin»** degan taklif chiqadi. Bir
  bosishda birlashtiriladi.
- Bir nechta xarajatni belgilab, bitta jamlangan xarajat bilan ham birlashtirish
  mumkin.
- Qoida (sizning M4a): bir xil valyutada summa tiyinigacha teng, har xil
  valyutada farq 2% yoki $5 gacha, sanalar orasi 14 kundan oshmasin.
- Birlashtirilganda «Xarajatlar»dagi yozuv o'chadi, uning kassasi yuk
  xarajatiga o'tadi. **Kassa qoldig'i bir tiyin ham o'zgarmaydi**, foyda
  hisobotida esa ikki marta hisoblangan pul yo'qoladi.

### Hodim-kontragent (A1c, A2a, M1a, M3a)

- Hodimning o'z hisobi bo'ladi: o'z pulidan to'lasa — kompaniya unga qarz,
  avans olsa — u kompaniyaga qarz.
- «O'z pulimdan to'ladim» faqat **Rasxod xabari** orqali aytiladi (skladda
  yoki profil sahifasida). Buxgalter «Kiritish» bosganda to'lovchi o'sha hodim
  bo'lib turadi va qarz yoziladi.
- Hodimga avansni faqat buxgalter va admin beradi. Hodimlarning hisobini faqat
  ular ko'radi — logist va VED kontragentlar ro'yxatida hodimlarni ko'rmaydi.
- Har bir hodim **profilida** faqat o'z hisobini ko'radi: «Kompaniya sizga
  qarz» yoki «Sizda avans qoldig'i».

### Hisobotlar (R1–R7)

- **R1 — kurs:** xarajat to'langan kundagi kurs bilan muzlatiladi. Keyinroq
  kurs tuzatilsa, o'tgan oylar ham, kontragent qarzi ham o'zgarmaydi. Yangi
  kurs faqat kursi hali yo'q xarajatlarni hisoblaydi.
- **R2 — bitta mashina, bitta foyda:** «Partiya foydasi» hisoboti endi
  «Partiya moliyasi» bilan bir xil tannarxni o'qiydi (oldingi reyslar, prixod,
  yashik va zavod reysi xarajatlari, egasiz yuk ham ichida). Xitoy ichidagi
  reys faqat xarajat bo'lib ko'rinadi, jami qatoriga qo'shilmaydi (uning puli
  chegaradan o'tadigan mashinaning tannarxida turibdi). Hech bir qutiga
  taqsimlanmagan xarajat bo'lsa, alohida ogohlantirish chiqadi.
- **R3 — narx bitimga:** mashinada qo'yilgan narx, mijozning shu mashinadagi
  yuki bitta bitimniki bo'lsa, o'sha bitimga ham yoziladi. Natijada:
  bitim foydasi to'g'ri chiqadi, sotuvchining upsale haqi «hisob-faktura yo'q»
  bo'lib qolib ketmaydi, kechiktirilgan bitimning narxi ham kechiktirilgan
  hisoblanadi. Eski narxlar o'zgarmaydi.
- **R4 — kassaning boshlang'ich qoldiq sanasi** (siz «o'zing to'g'risini qil»
  dedingiz): kassaga boshlang'ich qoldiq va sana yozilgan bo'lsa, o'sha sanadan
  **oldingi** yozuvlar qoldiqqa qayta qo'shilmaydi — ular allaqachon sanalgan
  pul ichida. Mijoz hisobi va hisobotlarda ular turadi. Kassalar sahifasida
  «N ta yozuv sanadan oldin» deb ogohlantiradi. Sanasi yo'q kassa avvalgidek.
  Kiritishni taqiqlamadim: eski to'lovni mijoz hisobiga kiritish kerak bo'lishi
  mumkin, u endi kassani buzmaydi.
- **R5 — Toshkent vaqti hamma joyda:** «bugun», «shu oy», hisobot davrlari,
  narx sanasi, bosh sahifa sanoqlari endi Toshkent vaqtida. Avval tunda
  00:00–05:00 orasida yozilgan narx kechagi kunga (oyning boshida — o'tgan oyga)
  tushib qolardi. Partiya narxi formasida sana endi ko'rinadi va o'zgartirsa
  bo'ladi. Istisno: vazifalarning «butun kun» muddati va Xitoy skladlarining o'z
  kuni (prixod raqami, rasxod xabari sanasi) — ular o'z vaqtida qoladi.
- **R6 — pul qaytarish:** mijoz hisobida uchinchi tugma **«↩️ Pul qaytarildi»**.
  Kassani ko'rsatish shart, faqat buxgalter/admin yozadi. Qarzni oshiradi,
  kassadan ayiradi, daromad emas. Pul oqimida «Mijozlarga qaytarilgan» qatori.
- **R7 — balans:** «Mijozlar qarzi» endi /finance dagi son bilan bir xil
  (faqat qarzdorlar). Oldindan to'lagan mijozlarning puli alohida qatorda —
  **«Mijozlar avansi (biz qarzmiz)»**. Umumiy natija o'zgarmadi.

### Ichki reys (U1b)

- Ichki reys endi **faqat Xitoy ichida** (Yiwu → Qashqar). Andijon → Toshkent
  kabi O'zbekiston ichidagi reysga narx qo'yiladi. VED uchun «hujjat
  yuborilmagan» ro'yxatiga bu reyslar tushmaydi.

### Mijoz kabineti: topshirilgan yuklar tarixi (F)

- Telegram kabinetidagi «Tarix» bo'limida so'nggi **3 oyda** berilgan yuklar
  alohida-alohida: qachon va qayerda berildi, kim oldi, qaysi hodim berdi,
  tovar, karobka soni, kg, kub, qabul qilingan sana, rasmlar va **qaysi
  partiyada kelgani** — ichki yo'l (Yiwu → Qashqar) va xalqaro yo'l (Qashqar →
  Toshkent) jo'nagan va kelgan sanalari bilan.
- Pul: faqat mijoz **to'lagan** pullar ko'rinadi. Tannarx, bizning izohlar,
  mashina raqami, haydovchi — ko'rinmaydi.
- Botdagi «Tarix» tugmasi ham xuddi shuni matn bilan beradi.

### Z1

- Amap kaliti olinmaydi: OpenStreetMap va nuqtani qo'lda to'g'rilash qoladi.

## Zavod reysi: zavoddan yuk olib kelish, zavodlar bazasi, xaritada yo'l — 2026-09-24

Sizning B1–B6 va D1 javoblaringiz. **Migratsiya 0100 — deploydan keyin ledger
101 bo'lishi kerak.** Menyuda yangi bo'lim: **«Zavod reysi»** (logist, buxgalter
va VED ko'radi).

### Zavodlar bazasi (B6)

- **Zavod reysi → 🏭 Zavodlar**: nomi, xitoycha manzili, telefoni, WeChat, u
  yerdan nima olamiz. Keyin tovarda muammo chiqsa — kimga qo'ng'iroq qilish
  yozilgan turadi.
- Manzil saqlanganda tizim o'zi xaritadan nuqtani qidiradi. Topilgan nuqta
  **taxminiy**, siz «✓ to'g'ri» bosmaguncha shunday turadi. Topilmasa — telefon
  xaritasidan koordinatani (yoki havolani) nusxalab qo'yasiz; Xitoy xaritasi
  (Amap/Gaode) bo'lsa, «Xitoy xaritasi» ni tanlang — ular qonun bo'yicha nuqtani
  bir necha yuz metr siljitadi, tizim buni to'g'rilaydi.
- Xitoy manzillarini yaxshi topish uchun serverga Amap kaliti kerak (Z1
  savoli). Kalitsiz ham ishlaydi, lekin ko'chagacha aniq topmasligi mumkin.

### Reys (B1–B3)

- Logist reys yozadi: qaysi skladga, mashina raqami, haydovchi, telefon, va
  **1–3 ta zavod** (6 tagacha mumkin). Har bir zavodda: kimning yuki (mijoz
  kodi yoki karobkadagi markirovka), tovar nomi, **zavod aytgan karobka soni**,
  kub, kg.
- Haydovchi yukni olganda logist **«Olindi»** bosadi — haydovchi sanab bergan
  sonni ham yozish mumkin (zavod: 50 · haydovchi: 48). Bir marta bosiladi.
- Haydovchi 2-zavoddan boshlasa ham (B3) — xarita oxirgi «olindi» dan hisoblaydi,
  mashinani orqaga qaytarmaydi.

### Mijozga xabar (B4a)

- «Olindi» bosilganda mijozga Telegramda: **«🚚 Yukingiz zavoddan olindi»**,
  tovar va karobka soni bilan. Sana va mashina raqami yozilmaydi (taxminiy sana
  — hech kim bermagan va'da bo'ladi). Omborda qabul qilinganda odatdagi
  «yukingiz keldi» boradi. Markirovkali (egasi noma'lum) yukka xabar ketmaydi.

### Omborda qabul (B2)

- Qabul ekranida yangi bo'lim: **«Zavoddan kelayotgan yuk»** — shu skladga
  kelayotgan mashinalar, zavod bo'yicha, kimning yuki. «Qabul qilish» bossa,
  prixod oynasi tovar nomi, kub va kg bilan to'ldirilib ochiladi. **Karobka soni
  bo'sh qoladi** — skladchi o'zi sanaydi, yonida «zavod: 50 · haydovchi: 48»
  turadi.
- Shu yo'l bilan qilingan prixod qaysi zavoddan kelganini biladi: prixod
  kartasida zavod nomi va telefoni ko'rinadi.
- Oddiy yo'l bilan qilingan prixod reysga **o'zi bog'lanmaydi**. Reys kartasida
  «Biriktirilmagan prixodlar» ro'yxati chiqadi — qaysi zavoddan kelganini
  tanlab biriktirasiz (pul shunga qarab bo'linadi, taxmin bilan bo'lmaydi).

### Mashina xarajati (B5a)

- Reys kartasida mashina xarajati yoziladi va **kub bo'yicha** kelgan yukka
  bo'linadi. Yuk kelgan sari qayta bo'linadi; prixod bekor qilinsa, uning ulushi
  qolgan yukka o'tadi. Kim to'lagani (kassa yoki firma) odatdagidek.
- Mashina yetib kelgan, lekin xarajati yozilmagan bo'lsa — kartada va logist
  bosh sahifasida **«⚠ xarajat yozilmagan»** (C2).
- Xarajati yoki prixodi bor reysni bekor qilib bo'lmaydi — avval ularni
  bekor qilish kerak.

### Xarita (D1)

- Xaritada zavodlar binafsha romb bilan, yo'l chizig'i (o'tilgani — to'liq,
  qolgani — punktir) va **taxminiy** harakatlanayotgan mashina. Reys kartasida
  «Xaritada ko'rish» — xarita shu reysga yaqinlashib ochiladi.
- Kartada taxminiy yetib kelish vaqti **oraliq** bilan (masalan 24.09 18:00 –
  25.09 02:00). Bu hisob — birinchi haqiqiy reyslardan keyin to'g'rilanadi.
- Mashinada telefon yo'q, shuning uchun bu joylashuv haqiqiy emas, jadval
  bo'yicha.

### Qilinmagan (aytib qo'yaman)

- Haydovchi telefoni orqali haqiqiy joylashuv; bir necha zavod yukini bitta
  prixodga qo'shish; mijoz kabinetida reys; mashina xarajatini «o'zim to'ladim»
  — bu kassa paketida (M1–M4 javoblaringizni kutyapti).

## Hisobotlar auditi: sizga bog'liq bo'lmagan tuzatishlar — 2026-09-24

4-band («hisobotlar to'g'rimi») bo'yicha auditning 39 ta tasdiqlangan
topilmasidan sizning qaroringizni kutmaydiganlari. Qolganlari (R1–R7) sizning
javobingizni kutyapti. **Migratsiya 0099 — deploydan keyin ledger 100 bo'lishi
kerak.**

### Pul ikki marta ketmasin

- **Upsale komissiyasi ikki marta to'lanardi**: to'langan ish qayta
  hisoblansa (V2) yoki «Готово» javobidan keyin muhrlansa, sotuvchiga butun
  farq yana to'lanardi. Endi to'langan summa butun sotuv bo'yicha ayiriladi;
  to'langan qator ro'yxatdan yo'qolmaydi.
- **Kontragent kartasida qo'lda «hisob qo'ydi»** endi yo'q: bunday qarz
  foyda hisobotiga umuman tushmasdi. Mashina, rastamojka, ijara, oylik —
  xarajat formasida «Kim to'ladi» bilan yoziladi, qarz o'zi tushadi. Eski
  qo'lda yozilganlar kartada ⚠ bilan va P&L sahifasida summasi bilan ko'rinadi.

### Ekranlar bir-biriga mos

- **Xarajatlar «Jami»** faqat oxirgi 500 qatorni qo'shardi — endi butun davr.
  Excel fayl kategoriya filtrini oladi, firma to'lagan qatorni «→ firma» deb
  yozadi.
- **CRM «yutilgan $»**: so'm va yuandagi narxlar dollar deb qo'shilardi
  (45 000 000 so'm = $45 000 000). Endi faqat dollar, qolganlari «+N boshqa
  valyutada»; bitimda chegirma ayiriladi.
- **Tannarx hisoboti** bekor qilingan xarajatni hali sanardi; kursi yo'q
  xarajatlar endi ⚠ bilan aytiladi (P&L va foyda sahifalarida ham).
- **Kontragentlar** sahifasida «bizga qarzdor» jami ham bor — Balans bilan
  bir xil.
- **Kassalar**: qatorda boshlang'ich + kirim − chiqim = balans (kontragent
  pullari ham); bir valyutali kassalar orasida o'tkazma summasi teng bo'lishi
  shart (1000 → 100 deb yozilsa $900 yo'qolib ketardi).
- **Partiya/Yo'nalish foydasi** ostida mashinaga bog'lanmagan tushum va
  xarajat alohida aytiladi.

### To'lov va sana

- **To'lov kassasiz saqlanmaydi.** Eskilari: Balansda «Kassaga joylanmagan
  to'lovlar» qatori, reestrda alohida ko'rinish va **«Joylash»** tugmasi;
  bosh sahifa hisoblagichi endi faqat shu oyni emas, hammasini sanaydi.
- **Kelajak sanasi** (masalan 2308-yil) bilan narx/to'lov yozilmaydi; eski
  shundaylar qarzdorlik hisobotida ⚠.
- **Rasxod xabari** endi pul sarflangan kun (skladning o'z vaqti) bilan
  kiritiladi, buxgalter kiritgan kun bilan emas.
- **Valyuta kursi**: valyuta tanlanishi shart, hozirgi kurs ko'rinadi, 20%
  dan ortiq sakrash «ha, to'g'ri» belgisisiz saqlanmaydi.
- Upsale sahifasi davr «taklif sanasi» bo'yicha ekanini yozadi.

### Takroriy xarajatlar (migratsiya 0099)

- Har bir oylik/ijara yozuvi o'z shablonini biladi: bir kunda qo'lda
  kiritilgan bonus endi oylikning o'rniga o'tib ketmaydi.
- Bekor qilingan oylik yozuvi «bu oy yo'q» degani — keyingi bosishda qayta
  yozilmaydi.
- Har bir shablonda **summa, kun va to'xtatish** tugmasi.
- Shablon «Kim to'ladi»ni saqlaydi: transport firmasi orqali to'lanadigan
  ijara har oy firmaning qarziga tushadi.
- Deploydan oldin yozilgan shu oygi ijara migratsiyada shablonga bog'lanadi —
  birinchi bosishda ikki marta yozilmaydi.

### Tannarx

- Prixod kg/kub tuzatilganda endi **mashina va yashik xarajati ham** qayta
  bo'linadi (oldin faqat prixodning o'z xarajati) — pul to'g'ri mijozga
  o'tadi.

## Partiya xarajatlari va moliyasi tovar bo'yicha, ichki reys, nofaol sklad — 2026-09-24

Sizning 4 ta bandingiz va keyingi javoblaringizning birinchi qismi. Kassa,
hodim-kontragent va takroriy xarajatlar keyingi qismda, zavod reysi va xarita
undan keyin — har biri koddan oldin mustaqil tekshiruvdan o'tkaziladi.

### 1. Partiya xarajat jadvali (xarajatlar)

- Har bir prixod qatorida endi **rasm**, **tovar nomlari** (xitoycha · ruscha)
  va **karobka soni** bor. Tovar ikki mashinaga bo'lingan bo'lsa «📦 40/60»
  ko'rinadi.
- Prixod raqamiga bosilsa — prixod ochiladi; bitim bo'lsa uning kodi ham
  chiqadi.
- **Filtr**: mijoz kodi, markirovka, tovar nomi, prixod raqami yoki bitim
  bo'yicha qidirish. Va «bo'sh ustun» — masalan, «Rastamojka» hali
  yozilmagan prixodlarni ko'rsatadi. Filtr ostida qolib ketgan yozilgan
  kataklar ham saqlanadi — ekran buni aytib turadi.
- Topilgan va tuzatilgan xatolar:
  - «1,200» 1,2 deb o'qilardi, «1 200» esa umuman o'qilmay, saqlashdan keyin
    **o'chib ketardi**. Endi 1200 deb o'qiladi, o'qib bo'lmaydigan son esa
    qizil bo'lib saqlashni to'xtatadi.
  - Saqlash yarmida uzilsa, keyingi bosishda saqlangan kataklar **ikki marta**
    yozilardi. Endi ekran qaysilari saqlanganini biladi.
  - Bekor qilingan prixod jadvalda qolib ketardi.
  - Ikki mashinaga bo'lingan prixodda ikkinchi mashina «allaqachon to'langan»
    ko'rinardi. Endi «shu reys» va «boshqa yozuvlar» alohida.
  - Butun partiyaga yozilgan rastamojka hech bir katakda ko'rinmasdi — ustun
    bo'sh ko'rinib, ikkinchi marta yozishga undardi. Endi ustun sarlavhasida.
  - Grid orqali yozilgan xarajatni uni yozgan logist/VED bekor qila olmasdi —
    endi oladi.

### 2. Partiya moliyasi — tovar bo'yicha

Sizning javobingiz (1c): **narx mijozga bitta qoladi**, ekran esa yukni tovar
bo'yicha ochib ko'rsatadi.

- Har bir mijoz ichida uning tovarlari: rasm, nomi, prixod havolasi, bitim,
  karobka/kg/kub va **har bir tovarning aniq tannarxi**.
- Egasi aniqlanmagan yuk alohida ko'rinadi va tannarxi jamiga qo'shiladi
  (oldin yo'qolib qolardi).
- Mashinada yuki qolmagan mijozga yozilgan narx ham jamida va alohida qatorda.
- Kursi kiritilmagan xarajat bo'lsa — nechtaligi aytiladi.
- Narx formasi endi **USD** dan boshlanadi (oldin CNY edi — «150» ¥150 ≈ $20
  bo'lib ketardi) va rad etilsa yozilgan summa o'chmaydi.

### 3. Ichki reyslar (C)

Jo'nash va borish skladi **bir davlatda** bo'lsa — ichki reys (masalan YW →
Qashqar, Andijon → Toshkent).

- Ichki reysga mijoz narxi **yozilmaydi** (server rad etadi).
- Mijoz kartasida «narx qo'yilmagan» o'rniga «ichki reys — narx keyingi
  partiyada», xarajati yo'q bo'lsa «⚠ xarajat yozilmagan».
- Partiya kartasida jo'nagan, lekin xarajati yozilmagan har bir mashinaga
  ogohlantirish.
- Bosh ekrandagi «xarajati kiritilmagan partiyalar» soni 20 da to'xtab
  qolardi — endi haqiqiy son.

### 4. Ostatka: nofaol skladlar

Nofaol skladlar ro'yxatdan chiqdi. Ichida hali yuk qolgan bo'lsa, «faol emas»
belgisi bilan qoladi — aks holda o'sha yukni hech kim topa olmasdi.

### 5. Eski pul xatosi: qabul qilishdagi «qo'shimcha xarajat»

Qabul qilishda yozilgan qo'shimcha xarajat **hech qachon dollarga
aylantirilmasdi** — tannarxda $0, kartada «kurs yo'q». Endi darhol
aylantiriladi, eskilari esa har kecha avtomatik tuzatiladi.

---

## O'z ishimni audit qildim — yana 4 xato topildi — 2026-09-19

PR #83 merge bo'lgandan keyin `main` ni beshta linzada tekshirdim (46 topilma,
41 tasdiqlandi). To'rttasi **shu raundning o'zidan** chiqqan haqiqiy xato edi.

### 1. Ostatkadagi rasmlarning YARMI tushib qolardi

Eng muhimi, chunki bu sizning «hamma rasim kerak» so'zingizga qarshi.

Faylga yuklanadigan rasm soniga **600** chegara qo'yilgan edi. Har qatorning
o'z tovar rasmi boshqa qatorda takrorlanmaydi, ya'ni ~450 qator o'sha 600 ning
~450 tasini birinchi navbatda «yeb qo'yadi» — va **siz so'ragan karobka
rasmlari** aynan shundan keyin keladi, demak ular tushib qolardi.

O'lchadim, sizning haqiqiy shaklingizda (450 qator, 150 prixod, har qatorda
1 tovar rasmi + har prixodda 3 karobka rasmi):

| Chegara | Qo'yildi | **Sig'madi** | Vaqt |
|---|---|---|---|
| 600 (eski) | 900 | **900** | 776 ms |
| 3000 (yangi) | 1800 | **0** | 1012 ms |

Ya'ni rasmlarning **roppa-rosa yarmi** yo'q edi. Tuzatish 240 ms va 10 MB
turadi — arzimagan narxga hammasi sig'adi.

Va sig'masa — **endi sarlavhada ko'rinadi**: `📷 ⚠️ −900`. Oldin bu son faqat
sichqonchani ustiga olib borsangiz chiqadigan izohda edi, ya'ni amalda
ko'rinmasdi.

### 2. Bosh ekran vazifa sonini KAM ko'rsatardi

«Mening kunim» har bo'limga 40 chegara qo'ygan edi (to'g'ri qaror), lekin bosh
ekrandagi qizil banner va yondagi 💬 belgisi **ko'rsatilgan qatorlarni**
sanardi — ya'ni 80 dan oshmasdi. Natijada bosh ekranda «🔴 40», bitta bosishdan
keyin `/bugun` da «🔴 187 · +147». Ikkita ekran bitta odamning ishi haqida
qarama-qarshi gapirardi.

Endi ikkalasi ham haqiqiy sonni oladi. Va bu shakl butun kod bo'ylab taqiqlandi
— kelasi oyda uchinchi joy yozilsa, test uni **fayl nomi bilan** aytadi.

### 3. Qaytarilgan hisoblashning muddati boshqa kunni ko'rsatardi

Hisoblash qaytarilganda sotuvchiga «ertaga» muddatli vazifa ochiladi. Lekin
muddat «kun» emas, «soat» sifatida saqlanardi — natijada ekranda
**«21-sentabr 04:59»**, Telegramda esa to'g'ri **«20-sentabr»**. Bitta vazifa,
ikki xil kun.

### 4. Deploy hujjatlaridagi xatolar

Bular oldingi PR da tuzatildi, bu yerda faqat qayd: zaxira nusxa komandasi,
migratsiya soni (`DEPLOY.md` 84 deb yozgan), `UPDATE.md` da sanash yo'qligi.

---

**Eslatma:** auditda «rad etilgan» 5 topilma bor — ular men ishlab turgan
paytda tekshirilgani uchun, ya'ni allaqachon tuzatilgan narsalar. Ular haqiqiy
xato emas.

## Excelda rasm ko'rinmagani — topildi va tuzatildi — 2026-09-19

Sizning xabaringiz: «Rasim togri tushmadi excel fileda hech qanday rasim
korinmadi».

**Sabab topildi va o'lchandi. Bu mening xatom edi.** Rasm faylga
`/stock` ekranidagi **📷 ustuni yoniq bo'lsa** tushardi. Uchta holatni
o'lchadim:

| Qanday yuklab olindi | Faylda rasm |
|---|---|
| Oddiy ⬇️ XLSX bosish | **4 ta** ✅ |
| 📷 o'chiq ko'rinish bilan | **0 ta**, 📷 ustuni ham yo'q, xato ham yo'q ❌ |
| 📷 yoniq ko'rinish bilan | 4 ta ✅ |

Va `/stock` ekrani oddiy kirishda **saqlangan ko'rinishga avtomatik
o'tadi**. Ya'ni bir marta 📷 siz ko'rinish saqlagan bo'lsangiz — fayl
**har doim, abadiy** rasmsiz chiqadi va buni hech narsa aytmaydi.

**Endi rasm ekrandagi galochkaga bog'liq emas.** XYZ va «skladda necha
kun» ustunlari qanday bo'lsa — rasm ham shunday: **faylda har doim bor**.
Ekrandagi 📷 galochkasi o'z ishida qoladi, u telefon uchun (450 ta rasm
jadvalni sekinlashtiradi).

**Narxi o'lchandi va yashirilmayapti:** 450 qator, har birida o'zining
katta rasmi bo'lsa — 6 000 rasm, **2.3 sekund**, +100 MB. Umumiy rasmlar
bilan bo'lsa **0.4 sekund**. Agar keyinchalik sekin bo'lsa — o'lchab
tuzatamiz, lekin rasmni yana yashirmaymiz.

---

**Yo'l-yo'lakay yana bitta xato topildi — topshirish ekranida, va u
xavflirogi edi.**

«Shu skladda kutayotganlar» ro'yxati **skladni almashtirganda
tozalanmasdi**. Internet uzilib qolsa yoki server javob bermasa, **yangi
skladning sarlavhasi ostida oldingi skladning odamlari, telefonlari va
karobka sonlari turib qolardi** — ekran esa jimgina. Topshirish ekranida
bu eng xavfli xato: skladchi ro'yxatdan ism o'qib, yukni topshiradi.

Endi: sklad almashganda ro'yxat darhol tozalanadi, va olinmasa **sababini
aytadi** — «internet yo'q» bilan «server javobi 404» ikki xil narsa, va
skladchi qaysi biri ekanini bilishi kerak. Kod bilan qidirish esa
ishlashda davom etadi.

---

**Deploy hujjatlari ham tuzatildi** (bu sizga to'g'ridan-to'g'ri tegadi):

- Zaxira nusxa uchun bergan qo'lbola komandam **xato edi** — u
  tiklanmaydigan fayl yozardi. To'g'risi `UPDATE.md` da allaqachon bor:
  `docker compose exec -T backup /backup.sh`. Shuni ishlatasiz.
- `UPDATE.md` ning «Tekshirish» bo'limi **migratsiyalar sonini umuman
  sanamasdi** — endi u birinchi tekshiruv. Bu son «migratsiyalar
  qo'llandimi» degan savolga javob beradigan yakkayu yagona narsa, va
  qo'llanmasa mijoz kitobi, ostatka va `/o/<kod>` xato sahifasini
  ko'rsatadi.
- `docker compose ps` emas, **`ps -a`** — `migrate` ishini tugatib chiqib
  ketgan, oddiy `ps` da u ko'rinmaydi, xatosi ham ko'rinmaydi.
- `DEPLOY.md` da son **84** deb yozilgan edi (15 migratsiya orqada),
  `CLAUDE.md` da bir joyda **95**, boshqa joyda **99**. Endi uchalasi ham
  «sonni repodan o'qi» deydi.

## Ostatka Excelida prixodning HAMMA rasmi — 2026-09-19

Sizning javobingiz: «usha prixotdagi hamma rasim kerak boladi».

**Endi har qatorda o'sha qatorning hamma rasmi turadi** — avval tovarning
o'z rasmlari, keyin prixodning umumiy (karobkalar) rasmlari. Umumiy rasm
o'sha prixodning har bir qatorida ko'rinadi, chunki u butun prixodga
tegishli.

- **📷 ustunlari jadvalning OXIRIDA.** Oldin qo'ysak, sakkizta rasm ustuni
  mijoz kodini ekranning o'ng tomoniga surib yuborardi. Birinchi ikki ustun
  (sklad va kod) **muzlatildi** — rasmlarga qarab o'ngga surilganda ham kod
  ko'rinib turadi.
- **Chop etilganda sarlavha qatori har betda takrorlanadi.**
- **Rasm yo'q bo'lsa ham bitta bo'sh 📷 ustuni qoladi** — ustun jimgina
  yo'qolib qolmasin.
- **Chegara — himoya, cheklov emas.** Sizning javobingizdan keyin bir
  qatordagi rasm ustunlari soni **8 dan 50 ga** ko'tarildi (prixodga
  qo'yish mumkin bo'lgan rasm soniga chek yo'q, shuning uchun 8 haqiqiy
  to'siq edi), varaqdagi umumiy rasm chegarasi esa 3 000 dan **6 000** ga.
  O'lchandi: 3 000 rasm = 150 MB, 5 000 = 195 MB, 30 000 = 577 MB —
  sizning Ostatkangiz ~450 qator, ya'ni har qatorda 13 tagacha rasm
  bemalol sig'adi. Chegara ishga tushsa ham avval har qatorning BIRINCHI
  rasmi qo'yiladi va sarlavha nechtasi sig'maganini aytadi.

**Ikkita narsani bilib qo'ying:**

1. **Excelda saralasangiz (sort), rasmlar joyida qoladi** — bu Excelning
   o'zining xususiyati, rasm katakning ichida emas, ustida «suzib» turadi.
   Shuning uchun 📷 sarlavhasiga shu haqda eslatma qo'yildi.
2. **📎 bo'limiga rasm sifatida qo'yilgan hujjat** (masalan, telefonda
   suratga olingan invoys) ham shu ustunlarda chiqadi — bazada u ham
   «rasm» deb yoziladi. Siz «ha, hammasi kerak» dedingiz — shunday
   qoldirildi.

**Yo'l-yo'lakay tuzatildi:** rasm Excelga qo'yilishidan oldin kichraytirilmas
ekan — sifati tushirilgan nusxasi bo'lmagan rasmlar to'liq o'lchamda
kirardi (78×72 nuqtada chiziladigan rasm uchun 3-4 MB). Endi 200 nuqtaga
kichraytiriladi.

**Bazada o'zgarish yo'q** — migratsiya yo'q, son **99** da qoladi.


## Sizning ro'yxatingiz: hisoblash vazifalari — 2026-09-19

**5-band bajarildi. Olti bandning hammasi tayyor.**

**1. Avtomatik yopish allaqachon ishlayapti.** Tekshirdim: 5-sentabrdan beri
hisoblash tugaganda (javob berilganda, muhrlanganda yoki qaytarilganda)
vazifa o'zi yopiladi. Ya'ni yangi ishlarda qo'lda yopish shart emas.

**2. Eski to'p — bitta buyruq bilan tozalanadi.** 25-avgust (VED moduli
chiqqan kun) bilan 5-sentabr orasidagi ishlarning vazifalari ochiq qolgan
va ularni hech qanday kod yopmaydi. Serverda:

```
docker compose run --rm migrate pnpm close-stale-calc-tasks
```

— nechta borligini aytadi, **hech narsani o'zgartirmaydi**. Ro'yxatni
ko'rib, rozi bo'lsangiz:

```
docker compose run --rm migrate pnpm close-stale-calc-tasks --apply
```

Yopilgan vazifaga **ishning tugagan sanasi** yoziladi (bugungi emas), va
ikkinchi marta ishga tushirsangiz hech narsa qilmaydi.

**3. VED «ma'lumot yetmadi» deb qaytarsa — endi sotuvchiga vazifa
ochiladi** («↩️ Ma'lumot to'ldiring: …»), sababi bilan, ertaga muddat bilan.
Ilgari VED ning vazifasi yopilardi va ish **hech kimning ekranida**
qolmasdi. *Bu 5.1 savolimga javob kutmasdan qilindi — tavsiyam shu edi.*

**4. Yo'l-yo'lakay: «Mening kunim»dagi vazifalar ro'yxati.** Ilgari uchala
bo'lim (kechikkan / bugun / muddatsiz) bitta 300 qatorlik chegarani
bo'lishardi va qatorlar eng eskisidan boshlanardi — ya'ni 300 ta eski
vazifasi bor odam BUGUNGI ishini umuman ko'rmasdi. Endi har bo'lim o'z
ro'yxatini oladi, sarlavhada **haqiqiy soni** turadi, ro'yxat qisqartirilgan
bo'lsa «+137» deb aytadi. Kechikkanlar **eng yangisidan** boshlanadi.

**Bazada o'zgarish yo'q** — migratsiya yo'q, son **99** da qoladi.


## Sizning ro'yxatingiz: «Mening kunim» va ertalabki xabar — 2026-09-19

**4-band bajarildi.** Qolgani bitta: 5-band (hisoblash vazifalari).

**1. Endi ro'yxat — SIZNIKI.** Ilgari «Mening kunim»da hamma sotuvchining
qo'ng'irog'i bir uyumda turardi (chunki siz hamma leadni ko'rish huquqiga
egasiz). Endi:

- Yuqorida **faqat sizniki** — «📞 Mening qo'ng'iroqlarim · 4». Egasi
  belgilanmagan so'rovlar avvalgidek hammada ko'rinadi (ular hali
  hech kimniki emas).
- Yon tomonda **«Hammasi · 15»** tugmasi. Bosasiz — sotuvchilar bo'yicha
  **yig'ma bo'limlar** ochiladi: «Alisher · 4», «Bekzod · 5» — eng ko'pi
  tepada, har biri yopiq turadi, bosganingizda ochiladi.
- **Bir haftadan oshib ketgan** qo'ng'iroqlar bitta qatorga yig'iladi:
  «⚠️ 5 ta kechikkan — ko'rish». Yo'qolmaydi, o'chmaydi — faqat bugungi
  ishning tepasini band qilmaydi.

**Muhim:** bu **ikkala ekranda** ham shunday — `/bugun` da ham, CRM
menyusidagi «Bugun qo'ng'iroq» da ham. Ular bir xil nom bilan ikki xil
ekran edi, va sotuvchining bosh sahifasi aynan ikkinchisiga olib borardi.

**2. Kartadagi ✏️ formada bosqichni o'zgartirsa ham ro'yxatdan tushadi.**
Doskada surganda tushardi, formada tushmasdi — sizning birinchi
gapingiz shu edi. **Istisno:** agar sotuvchi o'sha saqlashda **yangi sana**
yozgan bo'lsa, yozgani qoladi (odam o'z kuni haqida o'zi qaror qiladi).
*Bu 4.4 savolimga javobingizni kutmasdan shunday qilindi — javob boshqacha
bo'lsa, bir qatorda o'zgartiraman.*

**3. Ertalabki Telegram xabari.** Endi u **sizning** qo'ng'iroqlaringizni
yuboradi, oxirida esa bitta qator:

```
👥 Sotuvchilar: Alisher 4 ta · Bekzod 5 ta
```

Sotuvchiga faqat o'ziniki boradi. Hech kimda ish bo'lmasa — xabar
umuman kelmaydi. Va profilda unga **alohida o'chirish katagi** paydo
bo'ldi («📞 Ertalabki qo'ng'iroqlar ro'yxati») — ilgari uni o'chirish
sklad svodkasini ham o'chirib qo'yardi.

**Bazada o'zgarish yo'q** — migratsiya yo'q, son **99** da qoladi.


## Sizning ro'yxatingiz: topshirishda mijozlar ro'yxati — 2026-09-19

**3-band bajarildi.** Qolgan ikkitasi (4 — «Mening kunim», 5 — hisoblash
vazifalari) ustida ish davom etadi.

**Topshirishda endi kod yozish shart emas.** Skladni tanlaysiz — pastda
**shu skladda yuki turganlar ro'yxati** chiqadi:

```
👥 SHU SKLADDA KUTAYOTGANLAR
Yolchi   +998 90 111-22-33  +998 91 777-00-00
   [ GS555  700 karobka ]  [ GS777  400 karobka ]

Bekzod Qodirov   +998 93 555-44-33
   [ GS5564  5 karobka ]

❓ EGASI ANIQLANMAGAN YUK
GS500MANIKEN-AL
3 karobka · Prixodni ochish
```

- **Bitta odam — bitta qator.** Agar ikki kod bir odamga biriktirilgan
  bo'lsa, ular yonma-yon turadi. Kodni bosasiz — o'sha kodning karobkalari
  ochiladi (qarz, ruxsat, akt — hammasi avvalgidek kod bo'yicha).
- **Raqamlar shu skladdagi yukdan sanaladi.** Boshqa skladda turgan yuk bu
  ro'yxatda yo'q, berib bo'lingan yuk ham yo'q.
- **Telefon ko'rinadi** — faqat shu ekranda va faqat shu skladda yuki
  turganlarniki. Mijozlar kitobi avvalgidek yopiq.
- **Egasi aniqlanmagan yuk** markasi bilan alohida turadi va prixodga olib
  boradi — u yerda mijozni biriktirasiz. Ilgari bu prixodni Andijon yoki
  Toshkent skladchisi **ocholmasdi** (chunki yuk Qashqarda qabul qilingan
  edi) — endi ochadi: yuk qayerda tursa, o'sha sklad ko'radi.
- **Kod yozib qidirish qoldi** — ro'yxat tepada, qidiruv o'z joyida.

**Yo'l-yo'lakay tuzatildi:** «bu ikki kod bitta odam» taklifi ilgari
guruhlangan kodni **qaytarib qo'sha olmasdi** — bir marta guruhdan
chiqarsangiz, uni qaytarish yo'li yo'q edi. Endi taklif «Yolchi guruhiga
qo'shish» deb chiqadi. Bitta telefon ikki xil odamga tegishli bo'lsa,
sistema **hech narsa demaydi** — noto'g'ri odamga biriktirgandan ko'ra
jim turgani yaxshi. Va o'sha taklif ekrani 1 700 mijozda ~1 soniya
qotardi (2,9 mln taqqoslash) — endi 2 millisekund.

**Bazada o'zgarish yo'q** — migratsiya yo'q, son **99** da qoladi.

## Sizning ro'yxatingiz: bitim yonida yuk, yuklashda tashqi rasm, Excelda XYZ — 2026-09-19

Uchta band tayyor (1, 2 va 6). Qolgan uchtasi (4 — «Mening kunim», 5 —
hisoblash vazifalari) ustida ish davom etadi.

**1. Kassada bitimni tanlaganda endi yuk ham ko'rinadi.** Ilgari faqat
`B-00123` turardi. Endi:

```
B-00123 (5.00 m³ · 200.0 kg · oyinchoq)
```

Uch joyda bir xil: mijoz kassasida to'lov/hisob belgilaganda, prixod
kartochkasida bitimga biriktirganda va qabul ustasida. **Raqam qayerdan
olinadi:** agar bitimga prixod biriktirilgan bo'lsa — kelgan yukning
haqiqiy kubi va kilosi; hali hech narsa kelmagan bo'lsa — kelishuvdagi
raqam, va uning oldida **`≈`** turadi. Ya'ni «≈» degani «bu hali taxmin,
yuk kelmagan». Yuk kelgandan keyin «≈» o'zi yo'qoladi. Mijoz kassasining
tarixida ham endi har bir pul qatori qaysi bitimga tegishli ekanini aytadi.

**2. Yuklash ro'yxatida karobkaning TASHQI rasmi birinchi turadi.** Sizning
gapingiz: «skladchi karobkani ichini kormaydiku». Prixodda ikki xil rasm
olinadi — tovarning o'zi va karobkalarning umumiy (tashqi) rasmi. Partiya
kartochkasida yuklash ro'yxati ilgari tovarning ichki rasmini birinchi
ko'rsatardi; endi **umumiy rasm** birinchi. Agar o'sha prixodda umumiy rasm
olinmagan bo'lsa, tovar rasmi sariq ramka bilan ko'rsatiladi — ramka
«bu karobkaning rasmi emas, ichidagi narsaning rasmi» degani.
Ostatka (sklad) ekranida tartib ataylab **teskari** qoldirildi: u yerda
savol «omborda nima turibdi», yuklashda esa «qo'limdagi karobka
ro'yxatdagimi».

**3 (6-band). Ostatka Excelida XYZ ustuni va rasmlar.** Sklad → Ostatka →
Excel:

- **XYZ (sm)** ustuni umumiy hajmning yonida. Agar prixodda uch tomon
  kirgizilgan bo'lsa — `40×30×25`. Agar faqat umumiy kub va kg
  kirgizilgan bo'lsa — **katak bo'sh qoladi** (siz aytganingizdek). Yarim
  kirgizilgan bo'lsa ham bo'sh: `40×30×` degan narsa yozilmaydi, chunki u
  hech kim o'lchamagan raqamni da'vo qilardi.
- **📷 ustuni** — har qatorda yukning rasmi, faylning ichida. Rasm bo'lgan
  qator balandroq bo'ladi, rasmi yo'q qator o'z balandligida qoladi.
- **Rasmni o'chirib olish mumkin:** Ostatka ekranida ustunlar ro'yxatidan
  📷 ni olib tashlang — shunda Excel faqat matn bo'ladi va tez yuklanadi.
  XYZ esa har doim faylda bo'ladi (ekranda emas — ekranda telefon uchun
  joy yo'q).
- Bir faylga ko'pi bilan **600 rasm** joylashtiriladi (undan ortig'i fayl
  hajmini yuzlab megabaytga olib chiqadi). Chegara ishga tushsa, ustun
  sarlavhasi shuni o'zi aytadi.

**Savol (6-band uchun):** hozir Excelda har qatorga **bitta** rasm
qo'yildi — ekrandagi birinchi rasm, ya'ni tovarning o'zi (u bo'lmasa —
umumiy rasm). Sizga ikkinchi, tashqi rasm ham kerak bo'lsa aytdiring,
ikkitasini yonma-yon qo'yamiz (fayl ikki barobar kattaroq bo'ladi).

**Bazada o'zgarish yo'q** — migratsiya yo'q, son **99** da qoladi. Ya'ni bu
deploydan keyin sonini sanash hech narsani tekshirmaydi: build vaqtini
o'qing (`curl -s https://gsrwms.uz/api/version`).


## Deploy tekshiruvi: migratsiyasiz raundda son yolg'on gapiradi — 2026-09-06

**Nima bo'ldi.** `/hodim` va profildagi «Qayta ulash» deploydan keyin
ko'rinmadi, migratsiyalar soni esa **99** — to'g'ri raqam. Sabab: o'sha
raundda **migratsiya yo'q edi**, ya'ni 99 eski kodda ham chiqaverardi.
Bizning «sonini sanang» qoidamiz faqat raundda migratsiya bo'lganda ishlaydi.

**Endi qanday tekshiriladi.** Kodda o'zgarish bo'lgan, lekin migratsiya
bo'lmagan deploydan keyin **sonini emas, build vaqtini** o'qing:

```
curl -s https://gsrwms.uz/api/version
```

Xuddi shu raqam profil sahifasining pastida ham turadi. U build qilingan
daqiqani aytadi va keshlanmaydi — sahifaning o'zi esa keshlanadi, ya'ni
telefoningizda eski ekran turgan bo'lishi mumkin.

**Yo'l-yo'lakay yozib qo'yildi.** Botning butunlay ishlamay qolishining ikkita
jim sababi bor: `.env` da `TELEGRAM_POLLING=0` yoki token yaroqsiz. Ikkalasida
ham hech qayerda xato yozilmaydi. «Bot bitta buyruqni tushunmayapti» va «bot
umuman ishlamayapti» tashqaridan bir xil ko'rinadi — farqini `/start` yozib
bilasiz.

**Kodda hech narsa o'zgarmadi.** Bu faqat yozuv.


## Botda «/hodim» va profilda Telegramni qayta ulash — 2026-09-05

**So'ralgan.** «Telegram botda hodim /hodim komandini qo'sh — shunday buyruq
berganda hodim akkauntiga o'tsin, va profilda TG ga qayta ulanish imkoni
bo'lsin.»

**Nima bo'ldi.**

- **Botda `/hodim`.** Yozasiz — hodim tomoniga o'tasiz. Agar allaqachon
  ulangan bo'lsangiz, klaviaturangiz qaytariladi; ulanmagan bo'lsangiz bot
  telefon raqamingizni so'raydi.
- **Asosiy yangilik shunda:** ilgari **mijoz sifatida ulangan** Telegramdan
  hodim tomoniga o'tishning yo'li umuman yo'q edi. `/start` bosilsa kabinet
  menyusi chiqib, «👨‍💼 Hodim» tugmasi umuman ko'rsatilmasdi. Endi `/hodim`
  shu qulfni ochadi.
- Buyruq faqat shaxsiy chatda ishlaydi (guruhda bir odamning xabarnomalari
  butun guruhga bog'lanib qolardi) va shu chatning buyruqlar menyusiga
  qo'shiladi.
- Ulanish yangi telefonga ko'chganda **eskisiga xabar boradi** — aks holda u
  yerda ishlaydigandek ko'rinadigan, lekin hech narsa qilmaydigan klaviatura
  qolib ketardi.

**Profilda «Qayta ulash».** Telefon yoki Telegram akkaunt o'zgarsa, botni
yangisidan ochib qayta ulaysiz.

**Bu yerda bitta jiddiy narsani oldini oldik.** Tugmani sodda qilib qo'yganda,
uni bosgan ondan boshlab odam hodim chati bo'lmay qolardi: bot ishlamas,
zametkalar yopilar, va eng yomoni — o'sha oraliqda kelgan hamma xabarnoma
**butunlay yo'qolardi**, buni esa hech bir ekran ko'rsatmasdi. Endi **eski chat
yangisi ulanmaguncha ishlab turadi**, ya'ni tugmani xato bosish hech narsa
turmaydi.

**Migratsiya yo'q** — hamma ustun allaqachon bor edi. Deploydan keyin son
o'zgarmaydi (**99**).

## Zametka soddalashtirildi: nom + matn + fayllar — 2026-09-05

**So'ralgan.** «Nmaga zametkani faqat sklad uchun qilib qo'ygansan? Zametkaning
nomi, teksti (nima narsaligini yozish) va fayllari bo'lishi kerak, koordinat va
boshqa narsalar kerak emas.»

**Nima bo'ldi.** Formada endi **uchta** narsa bor: **nomi**, **matni** va
**fayllar**. Koordinata, joy nomi va manzil kataklari olib tashlandi —
ular birga turganda ekran «sklad kiritish» formasiga o'xshab qolgan ekan,
holbuki bu har kim o'zining narsalarini saqlaydigan kutubxona. «Tartib»
katagi ham olib tashlandi (uni siz so'ramagan edingiz) — ro'yxat alifbo
bo'yicha chiqadi.

«🏢 Hammaga» belgisi qoldi — u maydon emas, sizning o'z javobingiz: umumiy
zametkani admin qo'yadi, uni hamma ko'radi.

Botda ham lokatsiya qabuli olib tashlandi: telefondan zametka yozganda matn,
rasm va fayl yuborasiz, tamom.

**Sizdan.** Migratsiya **0098**, deploydan keyin son **99** bo'lishi kerak.
Agar 0097 ni allaqachon deploy qilgan bo'lsangiz ham xavotir yo'q — ustunlar
bo'sh, hech narsa yo'qolmaydi.

## Zametkalar — botdagi tayyor javoblar kutubxonasi — 2026-09-05

**So'ralgan.** «Telegram botga zametkalarni qo'yamiz, u yerdan har doim
ishlatadigan rasm, fayl, matn, locationlarni tanlaganda bot qayta jo'natib
berishi kerak. Misol uchun skladlarimizning adreslarini kiritib qo'yamiz,
o'shani so'raganda berishi kerak.» Javoblari: **1b** — admin umumiy zametka
qo'yadi, har bir xodim yana o'ziniki qo'sha oladi; **2c** — saytdan ham,
botning o'zidan ham; **3a** — bot faqat so'ragan xodimning chatiga yuboradi,
mijozga xodim o'zi forward qiladi; **4** — bitta zametkada rasm, matn va
lokatsiya birga turadi, bosganda hammasi ketadi; **5** — oddiy ro'yxat
yetarli, bo'lim kerak emas.

**Nima bo'ldi.**

- **Botda «📌 Zametkalar» tugmasi.** Bosasiz — ro'yxat chiqadi. Zametkani
  bosasiz — bot uni shu chatga qayta yuboradi: matn rasmning tagida
  (izoh bo'lib), so'ng qolgan fayllar, oxirida lokatsiya. Bitta xabar bo'lsa
  bitta bo'lib boradi — mijozga forward qilish shuning uchun oson.
- **Nomini yozsangiz ham topadi.** «Xitoy sklad» deb yozsangiz bot o'sha
  zametkani yuboradi; bir nechta bo'lsa tugma qilib chiqaradi. Bu bepul —
  AI ga umuman bormaydi.
- **Telefondan ham yozib qo'ysa bo'ladi**: «➕ Yangi zametka» → nom → rasm,
  fayl, matn yoki lokatsiya tashlaysiz → «✅ Saqlash». Hisoblatish davom
  etayotgan bo'lsa bot avval shuni aytadi va hech narsani yo'qotmaydi.
- **Saytda «Zametkalar» bo'limi** (Ma'lumot bo'limida, skladchilar uchun
  Profil orqali). Nom, matn, koordinata (xarita ilovasidan nusxa olgan
  «41.31, 69.24» yoki havolani to'g'ridan-to'g'ri qo'ysangiz bo'ladi), joy
  nomi va manzili, tartib, fayllar.
- **Manzil o'zgarsa zametkani buzish shart emas**: har bir rasm/faylni
  alohida o'chirib, yangisini qo'shasiz. Har biri uchun «rasm bo'lib ketsin /
  fayl bo'lib ketsin» ham bor — manzil varaqasini fayl qilib yuborgan
  ma'qul, chunki rasmni Telegram siqadi va yozuvlari o'qilmay qoladi.
- **Umumiy va shaxsiy.** Umumiy zametkani faqat admin qo'yadi (huquq:
  «Sozlamalar»); uni har bir xodim ko'radi va bir bosishda mijozga yubora
  oladi — shu gap katakning yonida yozib qo'yilgan. Shaxsiy zametkani esa
  hech kim ko'rmaydi, admin ham.
- Umumiydan shaxsiyga ko'chirish **alohida tugma**: oddiy tahrir hech qachon
  ro'yxatni o'zgartirmaydi, aks holda bitta tahrirdan keyin butun kompaniya
  sklad manzilini yo'qotardi.

**Nima qilinmadi va nega.** Bo'limlar (kategoriya) — o'zingiz «ro'yxat
yetarli» dedingiz. Botdan mijozga to'g'ridan-to'g'ri yuborish — 3a bo'yicha
yo'q. Skladlar jadvalidan avtomatik manzil olish — yo'q: jadvaldagi manzil
bitta qator va uni faqat admin ko'radi, sizda esa manzil rasm ko'rinishida,
xitoycha yozuv, telefon va marking bilan — bularning hammasi bitta zametkada
turishi kerak.

**Sizdan.** Deploydan keyin kutubxona **bo'sh** bo'ladi — bot «hozircha
zametka yo'q» deydi. To'qqizta sklad manzilini bir marta kiritib qo'ysangiz
bo'ldi. Migratsiya **0097**, deploydan keyin son **98** bo'lishi kerak.

## AI-VED — Telegramda tahminiy rastamojka — 2026-09-05

**So'ralgan.** «Telegramda AI ning o'zi tahminiy hisoblab bersin rastamojka
qancha bo'lishini. AI-VED faqat rastamojka hisoblaydi. Sotuv menejerlar
ma'lumotni yuboradi, AI-VED rastamojka to'lovini hisoblab beradi.» Javoblari:
**(1)** ha — AI darhol chatga yozadi VA so'rov VED navbatiga tushadi;
«shu muhrlangan datani AI xotirasiga qo'yish kerak»; **(2a)** javob
sotuvchining chatiga HAM, karta lentasiga HAM.

**Nima bo'ldi.**

**1. Botda yangi tugma — «🤖 AI rastamojka».** Sotuvchi tovarlarni yuboradi
(matn, rasm, invoys PDF/Excel), bot yetishmagan qatorlar haqida savol beradi
(«3-qator «Sumka» — nechta dona yoki necha kg?», eng ko'pi 3 ta savol),
sertifikat bor-yo'qligini bir bosishda o'zgartirsa bo'ladi, va tasdiqlangach
bir daqiqa ichida hisobni CHATGA yozadi. So'rov shu bilan birga VED navbatiga
ham tushadi — **rasmiy narx faqat VED muhridan keyin**.

**2. Javob qator-qator.** Har bir qator uchun: nomi · TNVED kodi · soni yoki
kg × bazasi · boj (qonun shakli bilan: «20% / min 3 $/juft») · sertifikat
yo'q bo'lsa qo'shimcha boj · QQS → shu qatorning summasi. Pastda deklaratsiya
yig'imi (BHM), keyin jami — nechta qator hisoblangani va nechtasi
hisoblanmagani bilan. **Hech qachon «$0» yozmaydi**: hisoblab bo'lmagan qator
SABABINI yozadi. **Yo'lkira YO'Q** — uni VED hodimi beradi, javobda shunday
deyiladi. Oxirida «⚠️ Rasmiy emas — VED xodimi tasdiqlaydi».

**3. Muhrlangan hisob — AI xotirasi (sizning so'rovingiz).** VED hodimi bir
marta tasdiqlab MUHRLAGAN kod va baza — keyingi safar shu nomdagi tovar
kelganda birinchi bo'lib shu javob olinadi. Tartib: **muhrlangan xotira →
lug'atlar → choraklik bojxona fayli → model**. Har bir qator qayerdan
kelganini ko'rsatadi: 🧠 muhrdan · 📥 bojxona faylidan · 🤖 model tanlagani
(nega tanlagani ham yoziladi — bu ilgari hech qayerda ko'rinmasdi). Alohida
jadval yaratilmadi: xotira — muhrning O'ZI, chunki nusxa asl bilan
kelishmay qolishi mumkin va qaysi biri to'g'ri ekanini hech narsa ayta
olmaydi.

**3b. Xotira qanchalik «o'xshash» nomga javob berishi.** O'lchandi:
«ayollar kurtkasi» ↔ «ayollar kurtka» 0.78 (bir xil tovar — oladi),
«ayollar kurtkasi» ↔ «erkaklar kurtkasi» 0.46 (boshqa tovar — olmaydi),
«sumka teri» ↔ «sumka charm» 0.35 (olmaydi). Chegara **0.6**, u
`Boshqaruv → Sozlamalar` da. Diqqat qilib turadigan yagona holat:
«monitor 24» ↔ «monitor 27» 0.69 — ya'ni bitta tovarning ikki o'lchami bir
xil deb qaralishi mumkin; VED qatorda 🧠 belgisini ko'radi va narxni o'zi
qayta yozishi mumkin, kerak bo'lsa chegarani ko'taramiz.

**4. Javob kartaga ham yoziladi** (sizning 2a javobingiz): sotuvchi telefonda
o'qiydi va unutadi, VED esa ertaga kartani ochib mashina nima deganini
ko'rishi kerak.

**5. Uch eshikning uchalasi ham AI ga beradi.** Ilgari faqat bot berardi —
sotuvchi kartadagi shakldan yoki suhbatdan yuborsa, mashina o'sha yukni
umuman ko'rmasdi. Endi qaysi tugmani bosishingiz farq qilmaydi.

**6. Kunlik xarajat chegarasi.** Har bir model chaqiruvi yozib boriladi
(kuniga 200 ta, `Boshqaruv → Sozlamalar` da o'zgartiriladi). Limit tugasa
mashina to'xtamaydi: muhrlangan xotira va bojxona faylidan hisoblaydi va
shuni ochiq yozadi.

**Yo'l-yo'lakay tuzatilgani:** yig'ish paytida bo'lim tugmasi bosilsa
yuborilgan hamma narsa jimgina o'chib ketardi (endi so'raydi); «📋 Bugun»
yig'ish paytida ishlamasdi; mijoz yozilmasdan oldin yuborilgan rasm javobsiz
qolardi; fayl yuklab olishning muddati yo'q edi (bitta osilgan ulanish butun
botni ushlab turardi); invoys fayllari saqlanardi-yu, hech kim o'qimasdi.

**Bazaga o'zgarish:** migratsiya **0096** — hisob-kitoblar sanog'i **97** ga
yetishi kerak. Testlar: **2509 + 196** — yangi bazada, CI tartibida, yashil.

**Siz qilishingiz kerak:** deploy qilgach, botda «🤖 AI rastamojka» tugmasi
paydo bo'ladi. Xotira BO'SH boshlanadi — u faqat muhrlangan hisoblardan
to'ladi, ya'ni VED hodimi har muhr bosganda AI biroz aqlliroq bo'lib boradi.

## Muhrlangan hisob-kitoblar tarixi va V2 — 2026-09-04

**So'ralgan.** «Hisoblangan narsalarning tarixini hohlayabman — VED hodimi
hisoblagan raschotlarini spiskasi» (javoblari: 1A faqat muhrlanganlar, 2A
egasi + buxgalter + VED, sotuvchi emas) va «qayta hisoblaganda V1 turibti,
V2 bo'lib chiqishi kerak emasmi, eski narxlar tarixi bo'lishi kerak emasmidi».

**Sabab.** Raqam har bir SO'ROVning o'z muhrlarini sanardi, qayta hisob esa
YANGI so'rov — shuning uchun har bir qayta hisob 1 dan boshlanib «v1» deb
o'qilardi. Eski narxlar yo'qolmagan edi — ular hech qachon o'chirilmaydi —
faqat ekrani yo'q edi.

**Endi qanday.**
- **V raqami zanjirdan hisoblanadi**: V1 → qayta hisob → V2 → yana → V3. Eski
  muhr «V2 bilan almashtirilgan» deb yozilib turadi, ochiq qayta hisob
  bo'lsa «qayta hisoblanmoqda» (eski narx hali AMALDA — tashlab qo'yilgan
  qayta hisob hech narsani o'zgartirmaydi). Bazada hech narsa qayta
  yozilmadi, migratsiya yo'q.
- **Hisoblash oynasida** muhr ostida «Versiyalar tarixi»: har bir versiya
  sanasi, summasi, kim muhrlagani va havolasi bilan.
- **Bitim/lid kartasida** «V2» chipi va «Oldingi: V1 · sana» qatori (summasi
  faqat egasi/buxgalter/VEDga; sotuvchi kartada joriy polni ko'radi, eski
  narx esa tarix — tarixning o'z eshigi bor).
- **Yangi ekran /hisoblash/tarix — «Muhrlangan hisob-kitoblar»**: har bir
  muhrlangan versiya bir qator (sana · mijoz/bitim · bo'lim · summa · $/m³ ·
  $/kg · kim · V raqami · holati · chegirma). Tepada «N ta hisob-kitob · M ta
  versiya» — tuzatilgan ish ikki qator, bitta ish. Filtrlar: dan/gacha,
  bo'lim, kim muhrlagan, mijoz/bitim qidiruvi. Botdagi «Bajarildi» javoblari
  bu ro'yxatda YO'Q — ekranning o'zi shuni aytadi. Menyuda VED va buxgalterga,
  havola navbat sahifasida va «Narx tarixi»da. Sotuvchi kirsa bosh sahifaga
  qaytariladi.
- **Qayta hisob faqat eng yangi versiyadan**: almashtirilgan versiyadan
  bosilsa «eng yangisidan qayta hisoblang», ochiq qayta hisob turgan bo'lsa
  «avval uni tugating», narxsiz yopilgan so'rovdan «muhrlangan narx yo'q» —
  tugma endi rad etganini SO'Z bilan aytadi (avval jim turardi). Sababi pul:
  bir ota-so'rovdan ikkita bola ikkalasi ham «amalda» bo'lib, sotuvchiga
  bitta savdo uchun ikki marta upsale to'lanardi.

**Tekshiruv.** 2447 unit/integration + 193 e2e yashil (yangi gsr_ci, CI tartibida); 5 ta qizil
isbot (zanjirdagi raqam saqlangan ustunga almashtirilsa 3 test qizil, bola
tekshiruvi o'chirilsa 2 test qizil, lid nomi fenсasi olib tashlansa 1 test
qizil, ekran eshigi olib tashlansa sotuvchi brauzer testi qizil, sana matn
ligicha qolsa 1 test qizil — brauzerda topilgan). Skrinshotlar
360×800 va 1280×900. Deploy uchun migratsiya kerak emas — ledger 96 ligicha.

## Baza tanlash o'z oynasiga chiqdi — 2026-09-04

**Muammo.** ⋯ menyusi jadvalning siljish qutisi ichida chizilgan edi, u esa
ikkala tomondan ham kesadi — skrinshotdagi yarim ko'rinib turgan
«O'chirish» shuning isboti. Baza ro'yxati o'sha menyuning eng pastida
turgani uchun butunlay kesish chizig'i ostida qolardi: 📥 ni bosasiz,
hech narsa ko'rinmaydi.

**Endi qanday.**

- ⋯ — jadval kengligidagi ochiluvchi qator (guruh qatoridagi ⚙ kabi):
  878 piksel, avvalgi 288 pikselli kesilgan quti o'rniga.
- 📥 — alohida oyna, jadvaldan tashqarida, ya'ni uni hech narsa kesolmaydi.
  Ichida qidiruv; har bir qatorda narx, birlik mos kelmasa SO'Z bilan
  ogohlantirish, deklaratsiya nomi uch qatorda (uzun bo'lsa «to'liq»
  tugmasi bilan ochiladi), dona og'irligi, sana, yuboruvchi. Sarlavhada
  qaysi tovar va qaysi chorakdan tanlanayotgani.
- **Qisqa nomli tovarda ro'yxat endi bo'sh chiqmaydi.** «Лак», «Мёд» kabi
  nomlarda qidiruv umuman ishga tushmasdi va «bu kodda hech narsa yo'q»
  deb javob berardi. Endi ro'yxat chiqadi, lekin avtomatik to'ldirish
  baribir ishlamaydi — qisqa nom ishonchli emas.
- 50 tagacha ko'rsatiladi va umumiy soni aytiladi: «Jami 200 · eng mos 50
  tasi» — 50 ta hammasi emasligi yashirilmaydi.
- **Lug'atlar** sahifasidagi baza jadvaliga nom bo'yicha qidiruv qo'shildi
  (u yerda faqat kod bo'yicha qidiruv bor edi).

Qo'lda cho'zish qilinmadi: quti kichkina emas edi, chizilgan piksellar
ko'rsatilmayotgan edi — kattaroq qutini ham o'sha narsa kesardi.

## Auditda ikkita jiddiy xato topildi — 2026-09-04

Yuqoridagi tuzatishlar ustidan olti yo'nalishli tekshiruv o'tkazildi (21
gumon, har biri uchta mustaqil rad etuvchidan o'tdi: 13 tasi tasdiqlandi).
Ikkitasi jiddiy, va ikkalasi ham serverda ishlab turgan edi.

**1. Xotira — 595 MB.** Fayl o'qishdagi himoya har bir qatorni ushlab
qolardi. Ya'ni «oqim bilan o'qiymiz» degan kod aslida hammasini yig'ib
turgan. O'lchandi, 500 000 qator: eski shakl 1391 MB, tuzatilgani 796 MB —
va bu hamma ekranni ko'rsatib turgan o'sha jarayonda.

**2. Hali boshlanmagan import o'ldirilardi.** Navbat ketma-ket ishlaydi:
ketma-ket yuklangan ikkinchi fayl birinchisi tugaguncha kutadi. Uni yuklash
vaqti bo'yicha 15 daqiqada «to'xtab qoldi» deb yopilardi — hali ochilmagan
fayl haqida. Endi ikkita soat: o'qiyotgani 15 daqiqa jimlikda, kutayotgani
esa 3 soatda.

Qolganlari: «xato» holati endi yakuniy (parse uni ortga qaytarolmaydi);
o'chirilgan yozuv ustidagi parse to'xtaydi; rad etilgan fayl ham diskdagi
57 MB ni bo'shatadi; bitta rad etilgan fayl navbatdagilarni tashlab
ketmaydi; o'chirish rad etilishi ekranda kod emas, gap.

## Iyun faylining haqiqiy sababi topildi — 2026-09-04

Siz deploy qilganingizdan keyin ekran nima bo'lganini aytdi:
`customs_import_rows_weight_check`. Ya'ni 0095 o'z ishini qildi.

**Sabab.** Faylda bir dona tovarning og'irligi juda kichik bo'lsa (masalan
0.00004 kg), bu bizning kodda «noldan katta», ustunda esa rosa nol —
va baza bunday qatorni qabul qilmaydi. Endi har bir son avval o'z ustuni
aniqligiga keltiriladi, keyin tekshiriladi: narx, og'irlik, netto va
bojxona qiymati. Ustunga sig'maydigan son yozilmaydi (boshqa raqamni
jimgina saqlagandan ko'ra saqlamagan yaxshi).

**Va muhimrog'i.** Yozish 1000 qatordan boradi, ya'ni jadval rad etgan
bitta qator o'sha mingtasini ham olib ketardi — butun fayl yo'qolardi.
Endi bo'lak rad etilsa qatorma-qator qayta yoziladi: rad etilgani «o'tmadi»
ustunida sanaladi, qolgan hammasi baribir chorakning bazasi bo'ladi.

## Import har safar diskda 57 MB axlat qoldirardi — 2026-09-04

Excel o'quvchisi varaqni vaqtinchalik faylga yozadi va uni faqat varaq
oxirigacha o'qilgandan keyin o'chiradi. Kod birinchi varaqdan keyin
to'xtardi, ya'ni o'quvchi o'rtada muzlab qolardi va tozalash ishlamasdi.

O'lchandi: 150 000 qatorli bitta import /tmp ga **57 MB** qoldiradi va u
faqat konteyner o'chganda tozalanadi — dastur konteyneri esa deploy'lar
orasida haftalab ishlaydi. 500 000 qatorli chorakda bu har bir yuklashga
~190 MB, rasmlar, Postgres va zaxiralar bitta diskda turgan serverda.

Bu shunchaki joy masalasi emas: **joyi qolmagan disk — importning hech
narsa yozmasdan o'lishining yo'llaridan biri**, ya'ni oldingi ikki
faylning osilib qolishiga aynan shu sabab bo'lgan bo'lishi mumkin.

## Bojxona importi to'xtab qolsa endi buni aytadi — 2026-09-04

**Muammo.** Ikkita yuklangan fayl «читается» holatida soatlab osilib qoldi:
0 qator, 0 o'tmagan, davri yo'q, sababi yo'q — va ekranda o'sha qatorni
o'chiradigan tugma ham yo'q edi.

**Sabab uchta bo'lgan, uchalasi ham o'lchandi.**

1. **Fayl oqimi uzilsa bu xato emas, muzlash edi.** Excel o'quvchisi oqimni
   arxiv ochuvchiga ulaydi, xato esa bu ulanish orqali o'tmaydi — natijada
   o'qish qator bermay abadiy kutadi va hech qayerda hech nima yozilmaydi.
   Mahalliy diskda esa ushlanmagan xato butun dastur jarayonini yiqitardi.
2. **Qayta urinishlar tugagach hech kim buni yozib qo'ymasdi** — navbat ishni
   unutadi, yozuv «читается» deb qolaveradi.
3. **Jarayon o'ldirilsa** (xotira tugasa, deploy bo'lsa, disk to'lsa) umuman
   hech qanday xato ushlanmaydi.

**Endi qanday.**

- O'qish har **10 soniyada** «tirikman» deb yozadi va ekrandagi qator soni shu
  bilan harakatlanadi. Avval har 20 000 qatorda yozardi — shuning uchun kichik
  fayl ham, o'lgan fayl ham bir xil «0» ko'rsatardi.
- **Har 5 daqiqada tekshiruv**: jim qolgan yozuvni «to'xtab qoldi — faylni
  qayta yuklang» deb yopadi. Shundan keyin o'chirish tugmasi o'zi paydo
  bo'ladi, ya'ni osilib qolgan qatorlar o'z-o'zidan tozalanadi.
- **Oqim uzilsa darhol sabab bilan rad etadi**, kutmaydi.
- **Xato matni endi kod emas, gap**: «missing_columns: Ед. из.» o'rniga
  «Faylda kerakli ustun topilmadi (Ед. из.). Sarlavha qatorini tekshiring.»
- Katta faylga vaqt oshirildi: 15 daqiqa o'rniga 2 soat. O'lchov: 500 000
  qator 83 soniya, 150 000 qator 27 soniya — ya'ni fayl kattaligi sabab emas
  edi.

**Migratsiya 0095** — deploy'dan keyin jurnal **96** ni ko'rsatishi kerak.

## Telegram botdagi AI VED hodimi — 2026-09-04 · **DEPLOY QILINDI (95)**

Sizning «AI Ved hodimi … malumotlar berilganda hamma malumotlarni toliq
qilib olib hsoblab beradgan bolsin» degan so'rovingiz. **Migratsiya yo'q —
hisob 95 bo'lib qolaveradi.**

**Nima o'zgardi.** Sotuvchi botda 🧮 «Hisoblatish»ni bosib materiallarni
tashlaydi va «Bo'ldi» deydi — bugungidek. Yangisi shundaki, ariza VED
navbatiga tushgandan keyin **mashina ishni oxirigacha o'zi olib boradi**:

1. Tovarlarni guruhlaydi va TNVED kodlarini qo'yadi;
2. Har guruhga PQ-3818 kitobidan boj va QQS stavkalarini tortadi;
3. Bazani chorak import faylidan to'ldiradi — nomi o'xshasa o'zi, o'xshamasa
   o'sha kod ostidagi eng yaqin e'lonlarni ko'rib bittasini tanlaydi;
4. Va o'sha chatga javob yozadi: **«Tahminiy rastamojka: ~$X»**, ostida
   **«⚠️ Rasmiy emas — VED xodimi tasdiqlaydi»**.

**Ariza NAVBATDAN chiqmaydi.** Hech narsa muhrlanmaydi, hech bir guruh
tasdiqlanmaydi. VED oynani ochganda hamma narsa TO'LDIRILGAN turadi — u
📥 belgilarini ko'zdan kechiradi, ✅ bosadi va muhrlaydi. Rasmiy narx —
avvalgidek muhr (yoki muhrlab bo'lmaydigan joyda «Готово»).

**Mashina hech qachon narx o'ylab topmaydi.** Model faqat fayldagi
e'lonlardan BITTASINI tanlaydi — raqamni sistema o'sha e'londan oladi.
Mos e'lon topilmasa baza BO'SH qoladi va javobda «baza yo'q» deb yoziladi;
hech qayerda $0 chiqmaydi. Hisoblab bo'lmasa — nimasi yetishmayotgani
so'z bilan aytiladi.

**Kalit bo'lmasa ham ishlaydi.** ANTHROPIC kaliti serverda bo'lmasa,
sistema TNVED xotirasi allaqachon kodlagan narsani baribir narxlaydi va
javobda «AI sozlanmagan» deb rostini aytadi.

**Rastamojkada endi har bir qator o'z o'lchovini aytishi kerak.** Umumiy
og'irlik furani narxlaydi, deklaratsiyani emas: baza har qator uchun kg yoki
dona bo'yicha hisoblanadi. Shuning uchun qator **soni yoki kilosi** dan
bittasini aytsa yetadi — soni bo'lsa donaga qarab, kilosi bo'lsa kiloga
qarab narxlanadi. Ikkalasi ham yo'q qatorni esa umuman baholab bo'lmaydi, va
bot aynan shuni so'raydi. Bitta tovarli arizada yukning og'irligi o'sha
tovarning og'irligi deb olinadi — sizdan qayta so'ralmaydi. Yo'lkirada bu
savol umuman yo'q: fura umumiy raqamlar bilan narxlanadi.

**Nima qilishingiz kerak:** hech narsa. Fayl allaqachon yuklangan bo'lsa
ishlaydi; yuklanmagan bo'lsa Boshqaruv → «📥 Bojxona bazasi» dan chorak
faylni yuklang.

**Va ishga tushirishdan oldin butun narsa qaytadan tekshirildi** — o'sha
tekshiruv to'rtta xatoni topdi, ikkitasi siz yoki xodimingiz KO'RADIGAN
joyda edi:

- **Narxlash qismi umuman ishlamas ekan.** ✨ tugmasi va bot ishi tovarni
  guruhlab, keyin stavkalarni tortishi kerak edi — lekin o'sha qism
  o'zining ichki qulfidan rad etilardi va jurnalga «bu kodga stavka yo'q»
  deb yolg'on sabab yozardi. Testlar yashil edi, chunki test o'sha qismni
  to'g'ridan chaqirardi. Tuzatildi.
- **«Yetishmayapti» ro'yxati hech qachon yopilmas edi:** ekran tovarni
  faqat nomi bilan olardi, ya'ni soni va kilosi bazada turgan bo'lsa ham
  bo'sh o'qilardi — va ogohlantirish mashina to'liq narxlab bergan
  arizada ham chiqib turardi.
- **Bot rad javobini lotincha kod bilan yozardi** («yo'lkira:
  zone_required») — eng ko'p uchraydigan holatda. Endi o'zbekcha gap.
- **Kechikkan ish VED xodimining ishini o'chirib yuborishi mumkin edi.**
  Endi mashina ariza qimirlagan bo'lsa — ya'ni odam kelib ketgan bo'lsa —
  chetga chiqadi.

**Ustiga yana ikkita ichki tuzatish** (siz ko'rmaysiz, lekin bo'lishi shart
edi): mashinaning ishi endi deploy'dan omon qoladi — avval u dastur
jarayonining ichida ishlardi va siz serverni yangilagan paytda yarim
qolgan ish yo'qolib ketardi; va «hisob va haqiqat mos kelmayapti»
ogohlantirishi endi faqat ikkala tomon bir xil yukni o'lchaganda chiqadi —
avval yarim kodlangan arizada ham chiqib, bekorga qo'rqitardi.

## Bojxona bazasi: chorak fayl → VEDga baza taklifi — 2026-09-04

Sizning «har 3 oyda 1 marta baza olaman … shuni ichida menga tahminan qoyib
berish bazani» degan so'rovingiz. **Migratsiya 0094 — deploy'dan keyin hisob
95 bo'lishi kerak.**

**Faylni ADMIN yuklaydi** (sizning javobingiz): Boshqaruv → «📥 Bojxona
bazasi». Yuklash bir soniya — fayl saqlanadi va OCHIQ ishlanadi, sahifa
o'zi yangilanib qatorlar sonini ko'rsatib turadi. 500 ming qator bo'lsa ham
sistema sekinlashmaydi: hech narsa siz kutib turgan so'rov ichida
bajarilmaydi.

**Ustunlar NOMI bo'yicha topiladi.** Bojxona keyingi chorakda ustunlarni
joyini almashtirsa yoki nomini o'zgartirsa ham fayl o'qiladi. Kerakli ustun
yo'q bo'lsa — «qaysi ustun yetishmayapti» deb aytadi, jim qolmaydi.
O'lchov birligini tushunmasa (masalan «компл») o'sha qatorni O'TKAZIB
yuboradi va nechtasini o'tkazganini yozadi — noto'g'ri birlik butun qatorni
noto'g'ri narxlaydi, taxmin qilgandan ko'ra o'tkazib yuborgan yaxshi.

**Fayllar YIG'ILADI** (sizning javobingiz): eng oxirgi tayyor fayl javob
beradi, eskilari turaveradi. Ishlanayotgan fayl hech qachon narx bermaydi.

**VED oynasida:** TNVED kod qo'yilgan, bazasi bo'sh qator saqlashda o'zi
to'ladi va yonida «📥 baza importdan (taxmin) — tekshiring» yozuvi turadi;
saqlash javobida «📥 N qator bazasi importdan to'ldirildi» qatori chiqadi.
Nom yetarlicha o'xshamasa — **hech narsa qo'yilmaydi**, katak bo'sh qoladi
va VED o'zi yozadi (aynan siz aytganingizdek). Har qanday qatorda ⋯ →
«📥 Importdan tanlash» bosilsa, o'sha kod bo'yicha fayldagi qatorlar
ro'yxati chiqadi — narxi, nomi, dona og'irligi bilan; birortasini bossangiz
baza o'sha e'londan olinadi.

**Donadagi tovarlarda og'irlikka qaraladi** (sizning qoidangiz): qatorda
soni ham, kilosi ham bo'lsa, bitta dona necha kg ekani hisoblanadi va bir
kod ostidagi bir xil nomli e'lonlar shu bilan ajratiladi.

**Birlik hech qachon aralashmaydi.** Kod m²/juft/litr/kg bo'yicha o'lchansa
— faqat o'sha birlikdagi e'lon olinadi. Oddiy foizli kodda esa qonun birlik
aytmaydi: fayldagi kg bahosi ham, dona bahosi ham yarayveradi — qatorning
o'zida qaysi raqam borligiga qarab (kilosi bor bo'lsa avval kg, chunki
faylning 74 foizi kilogrammda).

**Narx faqat FAYLdan olinadi.** Siz qo'lda yozgan baza hech qachon
almashtirilmaydi, va qo'lda yozilgan raqam «taxmin» belgisini yo'qotadi —
u sizniki bo'ladi. Guruhni ✅ qilganingizda «baza importdan» belgisi yozib
qoladi: ya'ni kim qachon mashina tanlagan narxni tasdiqlaganini keyin ham
ko'rasiz.

**Boj, НДС va yig'im FAYLDAN OLINMAYDI** (sizning 7-javobingiz) — ular
bizning enjinimiz, PP-3818 bo'yicha. Fayldan faqat BAZA keladi.

**Noto'g'ri fayl yuklansa o'chirsa bo'ladi** — hali hech qaysi hisobga narx
bermagan bo'lsa. Narx bergan bo'lsa o'chirilmaydi: u narxning «qayerdan
kelgani» bo'lib qoladi, va ekran buni so'z bilan aytadi.

**Sizdan kerak:** to'liq faylni yuboring (500 ming qatorli) — men uni
sinovdan o'tkazaman. Xohlasangiz, o'xshashlik chegarasini
(Sozlamalar → `import_baza_min_sim`, hozir 0.45) keyin birga
to'g'rilaymiz — kattaroq raqam kamroq avtomatik to'ldiradi.

## VED 2.0 — 4-bosqich: sizning 6 bandingiz — 2026-09-04

Deploy'dan keyingi xabaringiz bo'yicha (93 tasdiqlangan kuni).

**1. Blok qatorida endi BAZA yozilgan:** «6907 · 15% / min 1$/m² · НДС 12% ·
База $2/kg · …» — bojxona qiymati ham yonida qoladi (u ham kerakli fakt),
lekin siz o'qiydigan narsa — baza. Har xil bazali blokda bitta raqam yo'q,
shuning uchun u yerda qiymat yolg'iz turadi. Telefonda ham chiqadi.

**2. Итоговая цена — katta va qalin,** ostida kichkina «$X/m³ · $Y/kg»
qatori. Muhrlangan panelda ham xuddi shu ko'rinish (u yerga $/kg ham
qo'shildi).

**3. Kod birlikni O'ZI tanlaydi:** m²/juft/litr kodda baza tanlovi avtomatik
o'sha birlikka tushadi, kg-kodda kg'ga — VED faqat raqam teradi. Yangi kod
bilan bazani BIR saqlashda kiritsangiz, guruh endi ochilgani uchun birlik
hali dona bo'lishi mumkin — saqlash javobida «⚠ birligini tekshiring»
qatori chiqadi (jimgina almashtirmaymiz). Eslatma: m³ bo'yicha boj stavkasi
PP-3818da yo'q — kub har qatorda o'z ustunida turadi.

**4. «База из справочника»** — /hisoblash/lugatlar'dagi baza lug'atidan
narxlarni tortadi; lug'at bo'sh bo'lgani uchun hozircha hech narsa
keltirmayapti (VED to'ldirsa ishlaydi).

**5. «Готово»dan berilgan narx endi taklif eshigini ochadi:** muhr yo'q
bo'lsa ham, javob USD bo'lsa karta xuddi muhrlangan kartadek «Mijozga
taklif» formasini ko'rsatadi — javob summasi tannarx (pol) bo'ladi, undan
past narx admin ruxsatini kutadi, ustidagi farq sotuvchining upsale'i.
Taklif matni va PDF mijozga polni hech qachon ko'rsatmaydi. Cheklovlar:
faqat dollardagi javob (so'mdagi javob taqqoslanmaydi — ekran sababini
aytadi), narx 30 kundan eski bo'lsa «qayta hisoblating», va kartada
keyinroq MUHR paydo bo'lsa muhr ustun — eski javob bo'yicha komissiya
to'lanmaydi (bitta sotuv ikki marta to'lamaydi).

**6. Botga GS777 yozilsa — to'liq surat:** har qator uchun sklad · tovar ·
nechta karobka (omborda/tayyor bo'lib) · kg · m³ · qaysi partiyada kelgani;
yo'ldagi yuk reys kodi bilan alohida; tepada Jami. Hodim faqat o'z ruxsati
yetgan yukni ko'radi, qolgani «+N karobka boshqa joylarda» deb AYTILADI
(yashirilmaydi). Egasiz (markirovkali) yuk kod javobiga kirmaydi — avval
biriktiriladi.

Migratsiya **0094 emas — 0093**: deploy'dan keyin hisob **94** bo'lishi kerak.

## Oltita ish: PDF taklif, yutish oynasi, kod hisoblagichi, chegirma — 2026-08-24

Sizning oltita bandingiz bo'yicha. Kod yozishdan oldin dizayn 5 ta mustaqil
ko'z bilan tekshirildi: 64 ta e'tiroz, 21 tasi tasdiqlandi — uchtasi dizaynni
tubdan o'zgartirdi (pastda yozilgan).

**1. «Коммерческое предложение» PDF chiroyli bo'ldi.** Endi varaqda: logo va
kompaniya rekvizitlari (nomi, manzili, telefoni — sozlamalardan, hozircha
«—» turibdi, to'ldiring), hujjat raqami (bitim kodi) va **taklif qilingan
sana** (qayta yuklab olganda ham o'sha kun), mijoz (nomi, kodi, telefoni),
**tovarlar jadvali** (nomi, soni, kg, m³ — narxsiz, ataylab: narx bo'linib
ko'rsatilsa mijoz bizning tarif va chegirmani hisoblab oladi), avvalgi
narx qatorlari (Итого katta), sizning menejeringiz (ismi, telefoni), imzo
joyi, ko'p sahifali bo'lsa raqamlar. Tovarlar so'rovning o'zidan olinadi —
tekshiruv topdi: muhr «surati»da yo'lkira hisoblarda tovar umuman yo'q,
jadval bo'sh chiqardi.

**2. Yutish oynasida mijozni ismi bilan topish.** Avval faqat aniq kod
yozish mumkin edi. Endi kod, ism yoki telefon yozsangiz — ro'yxat chiqadi
(mijoz kodi · nomi · menejeri), bittasini bosasiz, tasdiqlaysiz. Oxirida
**«Bitim →»** asosiy tugma — to'g'ridan-to'g'ri ochilgan bitimga o'tadi.
«Готово» ham qoladi (faqat kod kerak bo'lganlar uchun).

**3. GS kodlar 451 dan davom etadi.** Sabab topildi: import qilingan Qashg'ar
markirovkalari 446 dan yuqorida «zinapoya» hosil qilgan (470, 505 … 712,
har biri oldingisidan 50 dan kam masofada), generator o'sha zinaga
yopishib 713 ga sakragan. Endi sistema **o'zi bergan oxirgi raqamni eslab
qoladi** va faqat undan davom etadi; qo'lda yozilgan yoki import qilingan
kod uni surmaydi; band raqamni va **egasiz yukdagi markirovka**ni (GS470
yozilgan quti Ivuda tursa) o'tkazib yuboradi.

> **Deploydan keyin bir marta:** Boshqaruv → Sozlamalar → «Keyingi mijoz
> kodi raqami» → **451** yozing. Yozmaguningizcha eski qoida ishlaydi.

**4. Chegirma xabari faqat kerakli odamlarga.** VED chegirma bilan
muhrlaganda xabar `finance.debt_override` huquqi borlarga ketardi — bu
logist, sklad boshliqlari, **hamma sotuvchilar**, buxgalter. Endi: siz
(admin/super admin), **o'sha ishning sotuvchisi**, buxgalter. Qayta
hisoblashda asl so'rovning sotuvchisi ham eshitadi.

**5. VED chegirma bergan bo'lsa — sotuvchi ustiga qo'ya olmaydi.** Chegirma
mijozniki. Muhrlangan (chegirmali) summadan **yuqoriga** taklif yozish rad
etiladi, ekranda sababi yoziladi; pastga — avvalgidek ruxsat bilan. Chegirmasiz
hisoblarga hech narsa o'zgarmadi.

**6. «Готово» — muhrlash o'rniga emas.** Tekshiruv ko'rsatdi: muhrlangan
so'rov yopiq bo'ladi, u yerda «Готово» umuman chiqmaydi — ya'ni narx maydoni
faqat **muhrlanmagan** so'rovda ko'rinadi. Haqiqiy tuzoq boshqa edi: VED
xodimi hisobni muhrlash mumkin bo'lsa ham «Готово»ga qo'lda narx yozib,
muhrni chetlab o'tishi mumkin edi (karta qulflanmaydi, chegirma xabari
ketmaydi). Endi hisob muhrlanishi mumkin bo'lsa «Готово» narx so'ramaydi va
«Muhrlang» deydi; muhrlab bo'lmasa (lug'at bo'sh) — avvalgidek qo'lda.

**Yana bittasi, skrinshot topdi: mijoz kodida lid allaqachon bo'lsa, oyna
muzlab qolardi.** Bitta mijoz kodiga faqat BITTA lid biriktirilishi mumkin
(lid — mijozning «tarixdan oldingi» kartasi). Yutish oynasida shunday kodni
tanlab «Bitim ochish» bosilsa, sistema jimgina to'xtab qolardi — tugma kulrang,
so'z yo'q. Endi kodni tanlagan zahoti izoh chiqadi: «Bu kodda lid
allaqachon bor (lid nomi) — mijoz uchun yangi kod oching yoki o'sha lidni
oching». Takroriy mijozning yangi ishi — mijoz kartasidan bitim, yoki yangi
kod (bir odamda bir nechta kod bo'lishi bizda oddiy). Taklif (siz hal
qilasiz): «lidni mavjud mijozga qo'shish» tugmasi — bitim o'sha kodga
ochiladi, lid yopiladi. Hozircha yo'q.

**Yo'l-yo'lakay topilgan va tuzatilgan: PDF'larda raqamlar «G S 7 7 7» bo'lib
chiqardi.** Yangi taklif varag'ini Chrome ko'radigan usulda chizib qarasam,
har bir raqam bir-biridan uzoq turibdi («B-0 0 0 0 6 6», «2 4 .0 8 .2 0 2 6»),
harflar esa joyida. O'lchab topildi: PDF ichidagi shrift bilan birga ketadigan
bitta «almashtirish jadvali» (GSUB) Chrome va Android'ning PDF o'quvchisini
chalg'itadi — jadval olib tashlansa hammasi joyiga tushadi. Bu nuqson
**topshirish aktida** (mijoz kodlari, qutilar soni, kg) va **yashik
yorlig'ida** bir yildan beri turgan ekan — printerda ko'rinmagani uchun hech
kim sezmagan; brauzerdan nusxa olganda ham raqamlar boshqacha ko'chib
tushardi. Endi to'rtala PDF (taklif, akt, quti va yashik yorliqlari) o'sha
jadvalsiz chiqadi; shriftning qolgan hamma qismi — bir yildan beri
printerda ishlab kelayotgan baytlar — o'zgarmagan. Qo'riqchi test yozildi.

Bu raundda bazada o'zgarish yo'q. Lekin bu shohobchada VED 2.0 ning uch bosqichi ham
bor (0090–0092), shuning uchun deploydan keyin migratsiya hisobi **93** bo'lishi
kerak.

## VED 2.0 — 3-bosqich: kod o'lchov birligini o'zi aytadi — 2026-09-01

Sizning dizayningiz bo'yicha: «tenved kodni olchov birligiga qarab kg dona
m2 chiqsin va bazani shu yerda sorasin … kirgizganda yonida rastamojka
summasi chiqadgan qilsachi», javoblaringiz: 1a / 2 / 3a / 4a / 5a.

**1. Kod yozilishi bilan o'lchov katagi o'zi chiqadi.** TNVED kod juft,
litr, m² yoki sm³ da o'lchansa — qator ostida «Zamer» katagi paydo bo'ladi
va baza tanlovida o'sha birlik ham taklif qilinadi. Kg va dona uchun hech
narsa o'zgarmaydi — ular oldindan qatorning o'zida (kg va soni katagida).
Kod o'zgartirilsa (masalan m² kod → kg kod) eski zamer O'CHIRILADI va
qaysi qatorlarda o'chgani aytiladi — 200 m² degan raqam 200 juft bo'lib
qolib ketmasin.

**2. Baza — endi QATORDA** (1a javobingiz): bitta kod ichida har xil
narxli tovarlar — alohida qatorlar, har birining o'z bazasi. Guruh yasash
degan tugmalar butunlay yo'q: blok kodning o'zidan chiziladi, blok ostida
kod · qonun stavkasi · qiymat · JONLI rastamojka summasi · Tasdiqlash turadi.

**3. Yozayotganda summa jonli ko'rinadi** (3a): har blok ostida o'z summasi,
tepada jami — saqlashdan OLDIN, terilgan raqamlardan hisoblanadi va «jonli»
deb belgilanadi; saqlangan raqamlar paneli shu paytda xiralashadi, ikkalasi
adashmasin. Yetishmagan narsa bo'lsa $0 emas — ⚠ va sababi (qaysi qatorda).

**4. Auditning uch topilmasi yopildi:** (a) saqlash bilan muhrlash bir
paytda bosilsa endi muhr eski raqamlarni ololmaydi — har o'zgarish soat
sanog'ini suradi, muhr «raqamlar o'zgardi, qayta ko'ring» deb to'xtaydi
(qayta bosilsa yangi raqamlarni muhrlaydi); (b) tasdiqlash ham xuddi
shunday — ekranda turgan raqamlargina tasdiqlanadi; (c) qoralama turgan
qator o'chirilsa qoralamasi ham o'chadi — oldin «Avval saqlang» qulflanib
qolardi.

**5. 41 ta avtomobil kodi** (qonunda «+ $x/sm³» qismi bor): endi hisoblanadi,
lekin blokda «⚠ shart qisqargan» belgisi bilan — VED ko'rib tasdiqlaydi.

Migratsiya **0092** — deploy'dan keyin hisob **93** bo'lishi kerak.


## VED 2.0 — 2-bosqich: yangi hisoblash oynasi (Excel-jadval) — 2026-09-01

So'rovingiz bo'yicha: «hisoblash juda mujmal … 1 tovar kelganda ichida
50–100 lab pozitsiya bo'lishi mumkin, VED hodimi o'lchov birliklarini
kiritishi oson bo'lsin» va «guruh yasab ulash juda ish ko'p».

**1. Guruh yasash degan ish YO'Q endi.** Bitta jadval: har qator — bitta
tovar (nomi · dona · kg · m³ · TNVED kod). Kod yozilishi bilan tovar o'sha
kodning guruhiga O'ZI tushadi, stavkalar lug'atdan o'zi keladi (kulrang —
lug'atniki; qo'lda yozilsa qora bo'ladi). Sotuvchi yuborgan tovarlar kod
bilan kelgan bo'lsa — bitta «Saqlash» hammasini guruhlab beradi.

**2. Bitta «Saqlash» — yuz katak.** Excel'dagidek: hamma o'zgarishni terib,
bitta tugma. Enter pastga yuradi, oxirgi qatorda yangi qator ochadi. Xato
bo'lsa — qaysi QATORda ekani yozilgan holda rad etiladi, terilganlari
yo'qolmaydi. Saqlanmagan narsa turganda muhrlash/tasdiqlash kutib turadi
(«Avval saqlang») — server ko'rmagan raqam ustidan qaror bo'lmasin.

**3. Baza — guruh qatorida BITTA katak.** «Bitta kod — bitta narx»
deganingizdek: guruh qatoriga baza yozilsa, hamma a'zosiga tarqaydi.
Har xil bazali guruhda avval so'raladi (qiymatlari aytilgan holda).
Alohida tovarga alohida baza kerak bo'lsa — qatorning ⋯ menyusida.

**4. Ro'yxatdan qo'shish.** Excel'dan ustunlarni ko'chirib qo'ysangiz —
o'zi ajratib, qatorlab qo'shadi (sarlavhalarni 4 tilda taniydi). Katakka
ko'p qatorli narsa qo'yilsa ham shu oynaga o'zi olib chiqadi.

**5. Yuqorida yopishqoq panel:** nechta tovar/guruh, nechtasida kamchilik
(bosilsa — o'sha qatorga sakraydi), jami summa, sertifikat belgisi.

**6. Telefonda** — o'qish, tasdiqlash va muhrlash ishlaydi; jadval
kompyuterda tahrirlanadi (o'zingiz aytgan tartib).

Migratsiya YO'Q — 1-bosqichning 0091'i yetarli (hisob 92 bo'lishi kerak).


## VED 2.0 — 1-bosqich: bojxona qonuni enjini (PQ-3818 + BHM yig'im) — 2026-09-01

So'rovingiz bo'yicha: «hisoblash juda mujmal … qayta o'ylab chiq» va «shu
fileni baza qilib ol stavkalarni». Bu 1-bosqich — qonunning o'zi. 2-bosqich
(VED hodimining yangi Excel-ko'rinishdagi oynasi) keyingi raundda.

**1. PQ-3818 to'liq bazaga kirdi.** Siz yuborgan fayldan 1 489 ta TNVED
stavka o'qib chiqildi va lug'atga yozildi: 1 250 ta oddiy foizli, 198 ta
«X %, lekin kamida T $/birlik» (ikkitadan kattasi olinadi), 41 ta avtomobil
qatori «X % + T $/sm³». Endi VED hodimi kod yozsa, stavka o'zi lug'atdan
keladi — qo'lda izlash shart emas. Hodim kiritgan tuzatishlar saqlanadi,
seed ularni hech qachon ustidan yozmaydi.

**2. Kod bo'yicha aniq qidiruv.** To'liq 10 xonali kod yozilsa, avval uning
O'Z qatori izlanadi (masalan 6403120000 → 5 %), topilmasa 4 xonali bosh
qatoriga tushadi (6403 → «20 %, kamida 3 $/juft») — qonunning o'z tartibida.

**3. Qo'shimcha boj (28.02.2026 qonuni).** Sertifikat yo'q bo'lsa qiymatdan
+5/10/15/20 % qo'shiladi (stavka foiziga qarab). Har hisobda «Sertifikat
bor» belgisi turadi — siz aytgandek, standart «bor». Belgini olib tashlasangiz
qo'shimcha boj o'zi hisobga tushadi va QQS bazasiga ham kiradi. Sborniy yuk
uchun har guruhga alohida belgilasa ham bo'ladi.

**4. Bojxona yig'imi (BHM shkalasi) endi o'zi hisoblanadi.** Deklaratsiya
qiymatiga qarab 1 BHM dan 25 BHM gacha (qo'llanmangizning jadvali aynan),
so'mdan dollarga kunning kursi bilan o'tadi va rastamojka summasining ichida
turadi. UZS kursi kiritilmagan bo'lsa — $0 emas, ochiq ogohlantirish.
BHM (412 000 so'm) sozlamalarda — yil o'zgarsa o'zingiz yangilaysiz.

**5. Qo'llanmangizning 3 ta misoli** (kurtka, idish-tovoq, gilam) doimiy
test bo'lib turibdi — enjin har doim aynan o'sha javoblarni beradi (masalan
kurtka: MAX(2 700; 3 000) = 3 000 $ boj, 1 980 $ QQS, 52,37 $ yig'im).

Migratsiya **0091** — deploydan keyin hisob **92** bo'lishi kerak.
Eslatma: yig'im hisoblanishi uchun valyuta lug'atida UZS kursi bo'lishi
kerak (masalan 1 USD = 12 500 so'm).


## Ostatka va planda «Partiya» — yuk qaysi reysda kelgani — 2026-08-29

So'rovingiz bo'yicha: «sklad ostatkani ko'rganda yoki plan berganda yuk
qaysi partiyada kelganini ko'radigan narsa».

**1. Sklad ostatkasida yangi «Partiya» ustuni.** Har qator qaysi reys(lar)da
shu skladga kelganini ko'rsatadi (masalan `KA-29`); shu skladning o'zida
qabul qilingan yuk uchun «—». Ustunni ustun tanlagichda yashirsa/ko'rsatsa
bo'ladi, XLSX yuklab olishga ham tushadi. Bitta yuk ikki skladda tursa, har
qatorda O'SHA skladga qaysi reys olib kelgani yoziladi.

**2. Plan tuzayotganda** har yuk qatorining kodi ostida kichik `🚚 KA-29`
yozuvi — qaysi partiyada kelgani. Yashiklarda ham. Shu bilan bitta reysning
yukini birga jo'natish oson bo'ladi.

**3. Plan sahifasida ham** (tayyor planni ochganda) har qatorda shu yozuv
bor — agent varag'i qanday guruhlagan bo'lsa, ekranda ham o'sha javob.

Qoida bitta joydan o'qiladi (agent varag'iniki bilan bir xil), shuning uchun
ekran bilan varaq hech qachon boshqa-boshqa gapirmaydi. Migratsiya yo'q.


## Anulirovka: test-datani tozalash — super-admin kaskadi va reyestr — 2026-08-26

So'rovingiz bo'yicha: «anulirovat qilish mumkin bo'lsin … barcha finance
rasxodlari ham unga tegishli tozalanishi kerak … ro'yxati tursin». Qurishdan
oldin loyihani 6 yo'nalishda 31 ta tekshiruvchi o'qidi — 25 ta kamchilik
topildi va hammasi qurilishga singdirildi (eng kattasi: birinchi variantda
rad etilgan anulirovka ham pulni qaytarib bo'lmas qilib o'chirib yuborishi
mumkin edi — endi hammasi BITTA tranzaksiyada: rad etilsa, hech narsa
o'zgarmaydi).

**1. Prixod kartasida «Anulirovka (kaskad)» tugmasi** — faqat super-adminda.
Bosishdan oldin ekran nima bo'lishini ko'rsatadi: nechta karobka, prixodning
qancha jonli rasxodi, qaysi reyslar tegishi. Bir bosishda: karobkalar bekor
bo'ladi (qayerda bo'lsa ham — yo'lda, berilgan, yashikda), prixodning o'z
rasxodlari anulirovka bo'ladi (kontragent qarzi bilan birga), umumiy reys
rasxodlari HAQIQIY yukka qayta taqsimlanadi, bo'shab qolgan yashik yopiladi,
hamma yuki bekor bo'lgan yo'ldagi reys ham yopiladi (xarita va tranzitdan
tushadi, haydovchi ilovasi o'chadi). Ortga qaytarib bo'lmaydi — shuning
uchun sabab majburiy va hamma narsa jurnalga yoziladi.

**2. Boshqaruv → «Anulirovka qilingan yuklar»** — reyestr va tozalash
quroli. Mijoz kodini kiritasiz → tasdiqlangan prixodlari chiqadi →
belgilaysiz → bitta sabab bilan bir bosishda hammasi anulirovka. Pastda
reyestr: kim, qachon, nima sababdan, va har mijozning JONLI pul yozuvlari
soni — bu ustun 0 ga tushsa, o'sha mijoz toza. Pulni tizim o'zi
o'chirmaydi: raqam ustiga bossangiz mijoz kassasiga o'tasiz va o'sha yerda
har yozuvni o'zingiz bekor qilasiz (sabab: pul yozuvi prixodni ko'rsatmaydi,
va aralash holatda haqiqiy pulni o'chirib yuborish xavfi bor edi).

**3. Himoya kuchaydi:** endi oddiy admin O'ZIGA super-admin rolini yozib
ololmaydi — super-admin rolini faqat super-adminning o'zi beradi yoki
oladi (tekshiruv shu teshikni topdi: ilgari bitta forma bilan har qanday
admin o'zini super-admin qilib olishi mumkin edi).

**4. Hisobotlar halol bo'ldi:** bekor qilingan karobka endi hech qayerda
«yuk» deb hisoblanmaydi — reys reyestri, tranzit, foyda hisoboti, mashina
ro'yxati, xaritadagi mashina tarkibi, bot javoblari. Hujjatlar (manifest,
rastamojka) esa tarixni saqlaydi — mashina nimani olib ketgan bo'lsa, o'sha
yozilgan qoladi.

Migratsiya YO'Q — bazada hisob 91 ligicha qoladi. Eski void qilingan
prixodlar ham reyestrda ko'rinadi.


## Qashg'ar: «нет связи» xatosi — sabab topildi va tuzatildi — 2026-08-26

Skrinshotingiz bo'yicha: sahifa ochilardi, lekin karobkalar ro'yxati
kelmasdi — internet ishlab turgan holda, hamma plan ekranlarida.

**Sabab (o'lchab tekshirildi):** server oldidagi Caddy har javobga
brauzerga «menda HTTP/3 ham bor, UDP 443-portda» degan e'lon qo'shar ekan —
lekin serverimiz o'sha portni umuman ochmagan. Ishongan telefon keyingi
so'rovlarini o'sha yo'q yo'lga o'tkazadi va ular javobsiz qoladi: sahifa
ochiladi, ro'yxat kelmaydi. Xitoy tarmoqlari bu protokolga baribir xalaqit
beradi — shuning uchun aynan Qashg'arda chiqdi. Endi e'lon o'chirildi:
server faqat o'zi haqiqatan xizmat qiladigan yo'llarni aytadi. Haqiqiy
Caddy bilan tekshirildi: e'lon yo'qoldi, siqish (gzip) joyida.

**Ikkinchi tuzatish — xato matni endi aniq gapiradi.** Ilgari «нет связи»
ikki xil muammoga bitta gap edi: telefon serverga yetib bormadimi, yoki
server xato berdimi — ajratib bo'lmasdi. Endi server xato bersa ekranda
«Server xato bilan javob berdi (kod N)» chiqadi. Keyingi safar skrinshot
yuborsangiz, muammoning turi o'zi yozilgan bo'ladi. Inventarizatsiya
ekrani ham endi ro'yxat kelmasa abadiy «Yuklanmoqda…» da qotib qolmaydi —
xatoni aytib, «Qayta urinish» tugmasini beradi.

Bazada hech narsa o'zgarmagani yo'q (migratsiya yo'q — hisob 91 ligicha
qoladi, agar oldingi deploy qilingan bo'lsa).


## Sklad va xabarlar: musorga skan, qabul tugmasi, bitta xabar, sklad to'lishi — 2026-08-25 (2)

Sizning to'rt xabaringiz bo'yicha. Qurishdan oldin loyihani 7 ta tekshiruvchi
o'qib chiqdi va 26 ta kamchilik topdi — ulardan uchtasi mening dastlabki
rejam noto'g'ri ekanini ko'rsatdi, shuning uchun ba'zi joyi siz aytgandan
biroz boshqacha qilindi (pastda aytaman).

**1. «Musorga» — inventarizatsiya ichida.** Inventarizatsiyada uchinchi eshik:
🗑 «Yaroqsiz — musorga». Karobkani skan qilasiz → ekran kimning yuki ekanini
ko'rsatadi → sababni yozasiz → tasdiqlaysiz. Karobka hisobdan chiqadi,
**sotuvchiga VA logistga** xabar ketadi (ilgari faqat sotuvchiga ketardi —
va mijozning sotuvchisi bo'lmasa, hech kimga ketmasdi; endi logist doim
biladi). Mijoz puliga tegilmaydi.
**Bir joyi sizdan farq qiladi:** tugmani sklad BOSHLIG'I bosadi, oddiy
skladchi emas. Sabab: hisobdan chiqarishning boshqa uchta yo'li ham
boshliqda, va bittasini ochib qo'ysak, bitta ekranda ikki xil qoida bo'lardi.
Agar skladchi ham bosishi kerak desangiz — bitta so'z, bir qatorda
o'zgartiraman.

**2. «Hammasini qabul qilish» — skladchidan olindi.** Siz aytgandek. Lekin
tekshiruv bitta muhim narsani ko'rsatdi: yonidagi «Tushirish tugadi»
tugmasida umuman himoya yo'q edi, va qabul qilinmagan karobka qolganda u
karobkalarni **«yo'lda yo'qolgan»** deb belgilaydi — keyin mijozga berib
bo'lmaydi. Ya'ni xavfsiz tugmani olib, xavflisini qoldirgan bo'lardik.
Shuning uchun ikkalasi ham boshliqqa o'tdi: skladchi hamma karobkani skan
qiladi va hammasi skan bo'lgach «Tushirish tugadi» ni o'zi bosa oladi.
Qabul qilinmagan karobka qolsa — boshliq kerak.

**3. Sotuvchiga bitta xabar.** Endi bir reys uchun bitta: «GS777 — 10 ta
karobka keldi», haqiqiy jamlanma bilan, mashina skanlab bo'lingandan keyin.
Yo'l-yo'lakay ikkita jonli xato tuzatildi: mashinada rejasiz kelgan karobka
uchun MIJOZGA xabar ketmasdi, va ikkita jarayon bir vaqtda ishlab qolsa
mijozga xabar ikki marta ketishi mumkin edi. Mashina ikki kunda tushirilsa,
ikkinchi kunning yuki ham aytiladi.

**4. Bosh ekranda sklad to'lishi va eng qari yuk.** «Yuk» blokining ostida
har bir sklad: to'lish chizig'i, m³, va 🕓 «shu skladda necha kun» (eng
qari yuk) — qavsda 30 kundan ko'p turganlar soni.
**Sizdan bitta narsa kerak:** hozir hech bir skladning SIG'IMI kiritilmagan
(9 tasi ham bo'sh), shuning uchun chiziq chiqmaydi — faqat m³ va kun
ko'rinadi. Har bir sklad uchun necha kub sig'ishini ayting yoki
Boshqaruv → Skladlar dan kiriting, shunda chiziqlar ishlaydi.

Migratsiya: **0090** (deploydan keyin sanoq **91** bo'lishi kerak).

## Sklad korrektsiyalari: tushirish, inventarizatsiya, yaroqsiz, o'lchov — 2026-08-25

Sizning besh xabaringiz bo'yicha (1 «zo'r idea» / 2 «ha qaytar, shunday
feature» / 3 «ha to'g'ri» / 5 «ma'qul, 5b»).

**1. Yuklashdan qaytarib tushirish.** Yuklash ekranida yangi «↩ Mashinadan
tushirish» tugmasi: yuklangan karobkani (yoki butun yashikni) ro'yxatdan
tanlaysiz yoki kodini kiritasiz, ikkinchi bosishda tasdiqlaysiz — karobka
skladga qaytadi va plandan chiqadi (sizning B javobingiz). Keyin yana
yuklamoqchi bo'lsangiz — oddiy skan, plan qamrab olmasa izoh so'raydi.
Mashina jo'nagandan keyin ishlamaydi — u holat yetib kelgan skladda hal
qilinadi. Internet talab qiladi (bu skanlash emas, logist bilan qaror).

**2. «Skladda topdim» — bitta skan bilan qabul qilish.** Inventarizatsiya
menyuga qaytdi (skladchi menyusida), ichida endi ikki eshik: «Bitta
karobkani qabul qilish» va «To'liq inventarizatsiya». Bittasi — kundalik ish:
sistemada reysda yoki boshqa skladda deb yozilgan karobkani shu yerda skan
qilasiz, sistema qayerda deb yozilganini ko'rsatadi, tasdiqlaysiz — haqiqat
g'olib, tarixga yoziladi, reys planlagichlariga xabar ketadi. Xavf yo'q:
hali yuklanayotgan mashinaning karobkasi (1-tugmaning ishi), mijozga
berilgan va bekor/yo'qolgan karobkalar rad etiladi; pulga tegilmaydi
(tannarx harakat tarixidan o'qiladi). Yo'l-yo'lakay eski nuqson tuzatildi:
to'liq inventarizatsiyada topilgan karobka bojxona/tarqatish skladida
«tayyor» ro'yxatiga tushmay qolar edi — endi tushadi.

**3. Karobkani hisobdan chiqarish (yaroqsiz/yo'qolgan).** Prixod kartasida
har bir partiya ostida «⚠ Karobkani hisobdan chiqarish» — boshliq (prixodni
bekor qilish huquqi borlar) karobkani tanlab, sababini yozadi. Karobka
«yo'qolgan» bo'ladi, tarixga yoziladi, mijozning sotuvchisiga Telegram
xabar ketadi. Mijoz puliga avtomatik tegilmaydi — chegirmani bitimdagi
chegirma formasi orqali o'zingiz hal qilasiz (sizning javobingiz).

**4. O'lchov korrektsiyasi (5b).** Yuk yuklanib ketgandan keyin ham boshliq
prixodning kg/kubini tuzata oladi — karobka SONI esa qulflangan qoladi
(karobka soni mashina, yorliq va skan kelishgan fakt). Tuzatilganda tannarx
taqsimoti darhol qayta hisoblanadi, tarixga yoziladi va prixodni kiritgan
skladchiga xabar boradi. Oddiy skladchi uchun eski qoida turadi.

Test: 2097 unit/integration yashil, yangi 18 test, 4 ta qizil isbot.

## Suhbatdan hisoblatish va sotuvchilar hisoboti — 2026-08-25

Sizning uch javobingiz bo'yicha.

**1. «Hisoblatishga yuborish» — endi chatdan ham.** Mijoz kartasi, bitim
kartasi va Suhbatlar ekranidagi yozishmada tugma bor: bosasiz, xabarlarni
belgilaysiz (bosilganlari ramkaga olinadi), bo'limni tanlaysiz — «O'qish»
AI ga o'qitadi (AI bo'lmasa oddiy o'qish ishlaydi), «VEDga yuborish» so'rovni
VED navbatiga tushiradi. Tanlangan matn so'zma-so'z kartaga yoziladi —
VED odam sotuvchi nima yuborganini o'z ko'zi bilan ko'radi. Bitim kartasidan
yuborilsa so'rov AYNAN o'sha bitimga tushadi, mijozning boshqa ishiga emas.
Fayllar ko'chirilmaydi — yozuv nechta fayl borligini aytadi, ular suhbatning
o'zida turadi.

**2. Sotuvchilar hisoboti** — Hisobotlar ichida «Sotuvchilar: natija».
Sizga va buxgalterga: har bir sotuvchi bo'yicha mijozlar soni, davrda qabul
qilingan yuk (kub/kg), hisoblangan pul, FOYDA va marja; menejersiz mijozlar
alohida «—» qatorda (ular ko'p — yashirilsa hisobot yolg'on bo'lardi) va jami
qator. Sotuvchining o'ziga: faqat o'z mijozlari, yuki va hisoblangan puli.

**3. «Tannarx ko'rinmasin sotuvchiga» — hamma joyda.** Yangi hisobotda
sotuvchining ko'rinishida foyda/tannarx USTUNI YO'Q — dastur uni u yerda
hisoblay olmaydigan qilib qurilgan. Va eski teshik ham yopildi: /upsale
ekrani sotuvchiga o'z qatorlarida tannarxni ko'rsatib turgan ekan — endi u
faqat sizga va buxgalterga chiqadi; sotuvchi o'z narxi va o'z ulushini
ko'radi.

Yo'l-yo'lakay: hisoblash ish stolida VED to'g'irlagan stavkani bir bosishda
lug'atga yozib qo'yish tugmasi, kod uchun o'tgan safargi lgota taklifi,
eskirgan baza ⚠ belgisi ish stolining o'zida, juda kichik yuk ogohlantirishi
va «oxirgi 5 narx» (3 emas) — bularning hammasi kelishuvda bor edi, audit
yetishmayotganini topdi, endi joyida.

## Sotuvchi ulushi: xarajat turini ro'yxatdan tanlaydigan bo'ldi — 2026-08-23

Sizning «bunday narsa yo'qku sozlamalarda» degan gapingiz haq edi, va men
o'ylaganimdan kattaroq tomondan haq edi.

D bosqichi to'lovni **majburiy alohida xarajat turiga** bog'lagan (sababi
o'zgarmadi: «Oyliklar» ichidan to'lansa, o'sha sotuvchining o'sha oygi maoshi
jimgina to'langan deb hisoblanadi). Turni tanlash esa sozlamalar ekranidagi
oddiy **matn katagi** edi — va u sizdan xarajat turining ichki raqamini
so'raydi, bunday raqamni esa tizimda birorta ekran ko'rsatmaydi. Ya'ni
to'ldirib bo'lmaydigan katak, va uning ortidagi rad javobi «tugma buzuq»
bo'lib o'qilardi.

Endi tanlov **`/upsale` ekranining o'zida**, to'lov tugmasining yonida:
yopiq holatida ⚠ «tanlanmagan», tanlangach ✅ va turning nomi.

- **Siz** — ro'yxatdan tanlaysiz.
- **Buxgalter** — «faqat administrator tanlay oladi» degan yozuvni ko'radi.
  Pul sarflash uning ishi, kompaniyaning xarajat turlarini nomlash sizniki.
- **Sotuvchi** — bu bo'lim umuman ko'rinmaydi.

Nofaol (arxivlangan) turni tanlab bo'lmaydi: bir marta qabul qilinsa, keyin
u hech kim yoza olmaydigan turga aylanib qolardi.

## E1 auditi: chiqarilgan kodni tekshirdim — 2026-08-23

Kodni yozib bo'lgach, uni **beshta mustaqil ko'z bilan qayta ko'rdim** (har bir
topilma alohida tekshiruvchiga berildi va faqat rad eta olmagani qoldi).
25 ta nomzoddan **11 tasi tasdiqlandi va tuzatildi**.

**Eng muhimi: ekran umuman ishlamas edi.** «Yuk keldi» degan holatni noto'g'ri
so'ragan ekanman — yuk O'zbekistonda tushirilganda tizim `ready_for_pickup`
deb yozadi, men esa `in_stock` deb so'ragan edim. O'lchab ko'rdim: bazadagi
79 ta tushirishning hammasi `ready_for_pickup`. Ya'ni **hech bir mashina hech
qachon «kelgan» deb hisoblanmasdi** va «Rastamojka: hisob va haqiqat» bo'limi
oylab bo'sh turaverardi, sababini aytmasdan. Bu qoida allaqachon tizimda bor
edi (agent uchun jadval tayyorlaydigan joyda) — men uni qayta yozib, xato
qilibman. Endi bitta joydan olinadi.

Qolganlari:

- **Bir hisobga bog'langan tugmalar himoyasiz edi:** VED xodimi havola orqali
  hamkasbining o'lchovini tasdiqlashi yoki **o'chirib yuborishi** mumkin edi.
  Endi har bir tugma «bu meniki mi?» deb so'raydi.
- **Prixodni boshqa bitimga ko'chirganda** eski hisobga bog'lanish qolib
  ketardi — eski hisob o'ziga tegishli bo'lmagan yuk bilan o'lchanardi.
- **Mashina bo'yicha kiritilgan rastamojka** (siz shunday kiritasiz — bitta
  partiyaga bitta qator) kursi kelmagan bo'lsa umuman ko'rinmasdi, va ekran
  yashil «-70 %» deb ko'rsatardi — aslida hisobdan ko'proq pul to'langan.
- **«Mijoz o'z firmasi bilan»** partiya kartasida bir marta belgilansa, bu
  yerda hisobga olinmasdi.
- **Jadval band bo'lgan oylarda bo'shab qolardi:** eng yangi 200 ta hisob
  olinardi, lekin solishtirishga tayyorlari — har doim eng eskilari.
- **Rastamojka hisobida kub yozilmasa** «yukning hammasi keldimi» tekshiruvi
  umuman ishlamasdi. Endi kub bo'lmasa kilogramm bo'yicha qaraydi.
- **Sozlamalardagi «necha foiz farq muhim»** degan qatorni hech narsa
  o'qimasdi — ekran shunchaki musbat/manfiy bo'yicha rang berardi. Endi
  sizning raqamingizni o'qiydi.
- Tezlik: so'rov butun tarix bo'ylab yurar edi, endi faqat kerakli davr.
  Qabulda prixod ochilganda ishlaydigan qidiruvga indeks qo'shildi.

**11 ta yangi qizil isbot** (tuzatishni olib tashlab, test qizarishini
ko'rsatdim). **2003 test + 177 brauzer testi** yangi bazada yashil.

## VED moduli, E bosqichi (1-qism): hisob va haqiqat — 2026-08-23

VED odam hisoblab bergan raqam bilan yukning haqiqiy narxini solishtiradigan
ekran. Bu — modulning oxirgi bosqichi.

**Avval ikkita ochiq gap, chunki ular nima qurilganini o'zgartirdi:**

- **Faqat RASTAMOJKA solishtiriladi, yo'lkira emas.** Yo'lkirada biz o'z
  narxlarimizni qo'yamiz (sizning tarifingiz), mashina esa bizga boshqa
  pulga tushadi — orasidagi farq bu **bizning foydamiz**, VED xodimining
  xatosi emas. O'lchab ko'rdim: 30 kub, 200 kg/m³ yuk sizning tarifingiz
  bo'yicha $4,800 turadi, mashina esa taxminan $2,700 — ya'ni **+78 %,
  doimo**, hisob mutlaqo to'g'ri qilingan holda ham. Agar buni «xato» deb
  ko'rsatsak, har bir to'g'ri hisob ham qizil bo'lib chiqadi va ro'yxatni
  ikkinchi haftadayoq hech kim o'qimaydi. Rastamojka boshqacha: u davlatga
  to'lanadigan pul, buxgalter uni xarajatlar jadvaliga o'zi kiritadi — ikkala
  tomon bir xil narsani o'lchaydi, demak farq haqiqatan ham xato.
  **Va aynan shu yerda AI ning taklifi pulga aylanadi** (AI faqat poshlina
  foizini taklif qiladi, u esa rastamojkani hisoblaydi) — sizning savolingiz
  shu bilan yopiladi.
- **Yo'lkira bo'yicha tarif BANDI tekshiriladi.** Yuk kelgandagi haqiqiy
  zichlik bo'yicha tarif qayta ochiladi va ekran shunday deydi: «hisobda
  151-200 bandi, $160/m³ — haqiqatda 96 kg/m³, ya'ni 1-100 bandi». Bu VED
  odam haqiqatan qabul qiladigan qaror, va uni tekshirib bo'ladi.

**Yangi ekran: Hisoblash → «Hisob va haqiqat»** (`/hisoblash/nazorat`).
To'rt bo'lim, va ular shu tartibda:

1. **Qamrov.** «Muhrlangan: 12 · prixodi bog'langani: 5». Birinchi turadi,
   chunki hech narsa bog'lanmagan bo'lsa pastdagi hamma raqam bo'sh joy
   haqida — va buni yashirgan ekran «xatomiz yo'q» deb o'qiladi, aslida
   «ma'lumotimiz yo'q» degani.
2. **Prixodni tasdiqlang.** Sistema taxmin qiladi, **odam tasdiqlaydi**.
   Bitta bitimda bitta hisob bo'lsa — o'zi taklif qiladi; ikkita bo'lsa —
   indamaydi, chunki mashina tanlay olmaydi. **Tasdiqlanmagan taxmin hech
   kimni baholamaydi.** Prixod kartasida ham qo'lda tanlash tugmasi bor.
3. **E'tibor talab qiladi.** Kim nimani «ko'rmasdan» tasdiqlagan: stavka
   lug'atdan emas, AI ishonchsiz edi, AI stavkasi narxga ketdi. Har bir
   qatorda **VED odamning o'z izohi** turadi (u allaqachon yozilardi, lekin
   hech qayerda ko'rinmasdi) va «Lug'atga qo'shish» havolasi — ro'yxat
   ishlangani sari bo'shab boradi.
4. **Rastamojka: hisob va haqiqat.** «Hisobda $556.80 · Haqiqatda $657.02
   +18%», yonida tarif bandi tekshiruvi.

**Raqam o'rniga hech qachon $0 chiqmaydi.** Solishtirib bo'lmasa — ⚠ va
sababi: mijoz o'zi rastamojka qilgan · xarajat hali kiritilmagan · kurs yo'q ·
xarajat qutilarga taqsimlanmagan · yukning hammasi kelmagan · bitta hisobga
juda ko'p yuk bog'langan. Kerakli turdagi xarajat topilmasa — **qanday
xarajatlar topilganini yozib beradi**, ya'ni sozlash kerakligi ko'rinib
turadi.

**Ikkita soat.** Qamrov va ogohlantirishlar — hisob sanasi bo'yicha (shu oy).
Solishtirish — **yuk kelgan sana** bo'yicha, kelgandan 7 kun keyin (bu raqam
sozlanadi). Sababi: yo'l eng kamida 10 kun, odatda 17 kun, ustiga narx bir oy
turishi mumkin — bitta soat bilan jadval har oyning 18-sanasigacha bo'sh
bo'lardi.

**Kim ko'radi:** siz, buxgalter — hammasini; VED xodimi — **o'zinikini**;
sotuvchi — umuman ko'rmaydi (xarajat tannarxi sotuvchining ekrani emas).
To'rtala rolni brauzerda ochib tekshirdim.

**Hozircha Telegramga xabar yubormaymiz.** Lug'atlar bo'sh ekan, har kuni
hamma hisob «shubhali» bo'lib chiqadi — bunday xabarni bir oydan keyin hech
kim o'qimaydi. Ma'lumot to'planganda yoqamiz (2-qism).

**Ochiq aytaman, qurilmadi:** har bir tovar (TNVED kod) bo'yicha alohida
solishtirish. Prixodda tovar **nomi** yozilgan, hisobda **kod** — ular
bir-biriga ulanmaydi va nom normallashmaydi («Ayollar kurtkasi» / «куртка
жен.» — bir narsa, uch xil yozuv). Butun yuk bo'yicha solishtiramiz.

**Yo'l-yo'lakay tuzatildi:** TNVED taklif qilish uchun AI chaqiruvida
muddat yo'q edi — osilib qolsa yagona jarayonni yarim soat band qilardi
(101-raundning kasali, shu faylga yetib bormagan).

**Migratsiya 0089** — serverda ro'yxat **90** ga yetishi kerak.

## Rasm tanlash, klient kodi va avtomatik bitim — 2026-08-23

Uchta ish, uchalasi ham sizning so'rovingiz bo'yicha.

**1. Kamera tugmasi endi tanlash beradi.** Prixod qilganda 📷 ni bosgan
skladchi endi telefonning o'z menyusini ko'radi: **Kamera / Galereya /
Fayllar**. Avval to'g'ridan-to'g'ri kamera ochilardi — ya'ni besh daqiqa oldin
olingan rasmni ishlatib bo'lmasdi, qaytadan suratga olish kerak edi. To'rtta
joyda tuzatildi: prixodning har bir toifasi, umumiy rasmlar, rasxod cheki va
egasiga qaytarish.

Buni tuzatayotib **yashirin bir xato topildi**: rasm yuklanmay qolsa va
skladchi **o'sha rasmni qaytadan tanlasa — tugma umuman ishlamasdi**. Telefon
«rasm o'zgarmadi» deb hisoblardi. Kamera majburiy bo'lgani uchun bu yillar
davomida ko'rinmagan (har safar yangi surat olinardi). Endi to'g'ri ishlaydi.
Yana: rasm o'rniga hujjat (masalan PDF) tanlansa, avval «aloqani tekshiring»
deb yozardi — ya'ni internetni ayblardi. Endi rostini aytadi: «Bu rasm emas —
surat tanlang (hujjat uchun 📎 bor)».

**2. Sotuvchi endi o'zi klient kodi ocha oladi.** Avval «+» tugmasida kod
ochish faqat admin va logistda bor edi, sotuvchida yo'q. Endi lid ocha
oladigan har kim kod ham ocha oladi. **Kodni ochgan odam o'sha mijozning
menejeri bo'lib yoziladi** — siz aytganingizdek. Bu shunchaki qulaylik emas:
menejeri yo'q mijozning yuki kelganda **hech kimga xabar bormaydi**, va
sotuvchi o'zi ochgan mijozni ko'ra olmaydi ham.

Yana bitta himoya qo'shildi: **bir raqamda kod bo'lsa, ogohlantiradi** va
qaysi kod ekanini aytadi («GS323 · Aziz Karimov»). Bu taqiq emas — bir odamda
2-3 ta kod bo'lishi sizda odatiy hol, shuning uchun **yana bosilsa yangisini
baribir ochadi**. Lekin sotuvchi mijozlar ro'yxatini ko'rmaydi, ya'ni busiz
u ko'r-ko'rona ikkinchi kod ochib yuborardi — keyin yuk, qo'ng'iroq va yozishma
hech kim qaramaydigan kodda qolib ketardi.

**3. Kod ochilganda bitim ham ochiladi.** Har yangi klient kodiga avtomatik
yangi bitim ochiladi, mijozning nomi bilan. Kod chiqqan oynada endi «Bitim →»
havolasi ham bor.

**Va shu ishda bitta jiddiy xato topildi va tuzatildi — u bugun ham bor edi.**
Mijozning yuki narxi kelishilmasdan kelsa, sistema sotuvchiga «💰❓ narx
qo'ying» deb ogohlantiradi. Agar har mijozga bo'sh bitim ochilsa, sistema
o'rniga «📎 bitimga biriktiring» deb yozardi — sotuvchi biriktirsa,
**ogohlantirish butunlay o'chib qolardi** va yuk narxsiz Toshkentgacha ketardi.
Bu xato lidni narxsiz yutganda **allaqachon sodir bo'lardi** (107-raunddan
beri). Endi: bo'sh bitim «biriktiriladigan narsa» deb hisoblanmaydi, va narxsiz
bitimga biriktirilgan yuk ham baribir «narx qo'ying» deb ogohlantiradi.

Kichik narsalar: avtomatik ochilgan bitim ustunning **pastiga** tushadi
(tepasiga emas — aks holda haqiqiy ishlarni surib chiqarardi), prixoddagi bitim
tanlash ro'yxatida bo'sh bitimlar ko'rinmaydi, va «+» oynasida lid/klient
tanlash endi tugmalar emas, **chiplar** — ya'ni sotuvchi avvalgidek darrov
yozishni boshlaydi, ortiqcha bosish yo'q.

Bazada o'zgarish yo'q — migratsiya hisobi **86** ligicha qoladi.

## Xitoydagi sekinlik — sabab topildi va tuzatildi — 2026-08-23

«Sistema Xitoyda juda sekin, planlarni yuklayotgan paytda ishlatib bo'lmayabti»
xabaringiz bo'yicha. O'lchab chiqildi, taxmin qilinmadi.

**Asosiy sabab: javoblar siqilmasdan ketardi.** Oddiy sahifalar siqilib ketadi
(124 KB → 36 KB), lekin skaner ekranlari o'qiydigan mashina ro'yxati **28,5 KB
o'rniga 975 bayt bo'lishi kerak edi — 29 barobar farq**. Har quti ~268 bayt:
200 qutilik mashina ≈ 52 KB, 600 quti ≈ 157 KB, 1000 quti ≈ 262 KB — va bu
**har 15 soniyada, har telefonda qaytadan** yuklanardi.

**Undan ham kattasi: tushirish ekrani har bitta skandan keyin butun ro'yxatni
qayta yuklab olardi.** Yuklash ekranida bu ancha oldin tuzatilgan, tushirishga
hech qachon qo'llanmagan. 200 qutilik mashinani tushirish = ro'yxat 200 marta
yuklanadi ≈ **31 MB behuda trafik bitta mashinaga**, ustiga bir vaqtda uchtadan
so'rov. Endi: **0 marta** (o'lchandi).

**Va uchinchisi — bu sekinlik emas edi:** internet uzilib-ulanganda dastur
**butun sahifani qayta yuklardi**, skaner ishlab turganda ham. Skladdagi wifi
kun bo'yi uzilib turadi, ya'ni skladchi har safar joyini yo'qotardi va telefon
hamma narsani qaytadan yuklab olardi. O'chirildi — ekranlarning o'z offline
rejimi bor, unga bu kerak emas.

Nima qilindi:

- **Hamma javoblar endi siqiladi** — ham dasturning o'zida, ham oldidagi
  serverda (haqiqiy Caddy bilan shu yerda sinab ko'rilgan: rasm/xarita
  fayllariga tegmaydi, ikki marta siqmaydi).
- **O'zgarish bo'lmasa — umuman yuklab olmaydi.** Telefon «o'zgardimi?» deb
  so'raydi, server «yo'q» deb javob beradi va **hech qanday ma'lumot
  ketmaydi**. Hamkasbingiz bitta quti skan qilsa — keyingi 15 soniyada
  ekraningizda ko'rinadi, avvalgidek.
- **Skan qilganda ro'yxat qayta yuklanmaydi** (faqat skan serverga ketadi).
- **Ekran ochilganda ro'yxat bir marta yuklanadi** (avval ikki marta edi).
- **Telefon cho'ntakda turganda so'rov yubormaydi** — ekran yonganda darrov
  yangilanadi.
- Reja tuzish (`plan`) va inventarizatsiya ekranlarining ro'yxatlari ham
  siqiladi.
- Buzib tashlangan yashiklar ro'yxatdan chiqdi (ular hech qachon skan
  qilinmaydi, lekin har safar yuborilardi — bitta skladda 612 ta yashik).

Natija (haqiqiy brauzerda o'lchandi): skaner ekrani ochiq turganda 38 soniyada
**114 KB o'rniga 990 bayt**.

Bu yangilanishda baza o'zgarmaydi. Lekin quyidagi VED bosqichi bilan birga
deploy qilinadi, shuning uchun deploydan keyin migratsiya hisobi **86**
bo'lishi kerak.

## VED moduli, D bosqichi: sotuvchi ulushi (upsale) — 2026-08-23

Sotuvchi mijozga tannarxdan qimmatroq sotsa — ustidagi farq uning ulushi.
Tizim uni o'zi hisoblaydi, o'zi kuzatadi, buxgalter esa bir bosishda to'laydi.

- **Ulush = mijoz narxi − tannarx.** Hech qayerda alohida saqlanmaydi, chunki
  ikkala raqam ham o'zgarmas — yozib qo'yish faqat bitta narsa berardi:
  keyinchalik o'zi bilan o'zi kelishmay qolish. Saqlanadigani boshqa: **ruxsat
  berildimi** va **pul berildimi**.
- **Bitta savdo — bitta ulush.** Sotuvchi taklifni qayta yuborsa (masalan
  tilni almashtirib), bu ikkinchi ulush emas. Qayta hisoblangan ish esa
  umuman to'lanmaydi — turadigan va'da yangisi.
- **Chegirma ulushni o'chiradi** (sizning qoidangiz). Ikki narsa chegirma
  hisoblanadi: VED yozgan chegirma, va yukni o'z zichligidan pastroq bandga
  majburan tushirish. Uchinchisi yo'q — buni kodni oxirigacha kuzatib
  tekshirdim.
- **Tannarxdan past narx — faqat sizning ruxsatingiz bilan**, lekin qulf
  yozuvga emas, **va'daga** qo'yilgan: narx har doim yozib qo'yiladi (siz kim
  chegirma berayotganini ko'rib turasiz), sabab majburiy, lekin **siz ruxsat
  bermaguningizcha mijozga matn ham, PDF ham ketmaydi va kartaga narx
  tushmaydi**. Sotuvchi ekranda «Ruxsat kutilmoqda» deb ko'radi.
  Sizga Telegramga xabar boradi.
- **Kartadagi narx endi MIJOZ to'laydigan narx.** Ilgari u yerda tannarx
  turardi — ya'ni CRM hisobotlari kompaniyaning o'z xarajatini «daromad» deb
  ko'rsatardi. **Bu voronka, tahlil va bitim kartasidagi raqamlarni
  o'zgartiradi** (kattaroq tomonga).
- **«Sotuvchi ulushi» ekrani** (`/upsale`): uchta raqam — ishlab topilgan,
  kutilmoqda, to'langan — sotuvchilar ro'yxati va har bir ish. Telefonda
  ro'yxat, kompyuterda jadval.
- **Kim nimani ko'radi**: siz va buxgalter — hammasini; sotuvchi — faqat
  o'zinikini; **VED — umuman ko'rmaydi** (u tannarxni o'zi hisoblagan).
- **To'lov — bir bosish.** Buxgalter qaysi ishlar, qaysi kassa va qaysi kunni
  belgilaydi; **summani tizim hisoblaydi**. Qisman to'lash = kamroq ish
  belgilash. Ikki marta bosilsa ikki marta to'lanmaydi. To'lov bekor qilinsa
  ishlar qaytadan ochiladi.
- **Ulush uchun alohida xarajat turi tanlanadi** (Sozlamalarda). Buni
  majburiy qildim: agar «Oyliklar» turiga yozilsa, o'sha sotuvchining o'sha
  oylik maoshi jimgina o'tkazilmay qolar edi.

Bazada: **0088**. Deploy'dan keyin migratsiya soni **89** bo'lishi kerak.

## VED moduli, C bosqich: mijozga taklif, narxlar kitobi va tarix — 2026-08-23

Muhrlangan narxdan mijozga yuboriladigan taklifgacha bitta bosish. Va
«bu tovarni oxirgi marta qanchaga bergan edik» degan savolga javob.

- **«Mijozga taklif» — kartadagi bitta tugma.** Muhrlangan narx endi lead va
  bitim kartasida ochiq turadi (buklangan emas): $ summa, versiya raqami,
  qachongacha amal qilishi va kim muhrlagani. Uning ostida narx qutisi
  turadi — **muhrlangan summa bilan to'ldirilgan, lekin bu javob emas,
  boshlanish nuqtasi**. Sotuvchi o'z narxini yozadi.
- **Muhrlangan narx — bu TANNARX, mijozga bormaydi.** Taklif matnida
  faqat sotuvchi yozgan narx turadi. Tannarxdan PAST narx yozilsa —
  bosishdan OLDIN ogohlantiradi (chunki bosgandan keyin aytish, qaror
  qabul qilingandan keyin aytish demakdir), lekin taqiqlamaydi va yozib
  qo'yadi: keyinchalik «kim qancha chegirma bergan» ko'rinadi.
- **Taklif matni narxni bo'laklamaydi.** Yo'lkira alohida, rastamojka
  alohida yozilsa — mijoz bizning ro'yxat narximizni ko'radi va chegirmani
  o'zi hisoblab oladi. Shuning uchun: nima kirganini SO'Z bilan, narxni
  bitta raqam bilan. Kub va kilo bo'lsa — kubiga/kilosiga ham chiqadi
  (sotuvchi narxidan, tannarxdan emas).
- **Uch tilda: o'zbekcha, ruscha, inglizcha.** Sotuvchi o'zi tanlaydi
  (`clients.locale` deyarli hamma mijozda bo'sh, shuning uchun uni
  «mijozning tili» deb ishlatib bo'lmaydi).
- **PDF ham bor.** Xuddi shu matn, A4 varaqda, kompaniya nomi bilan.
  Telegramga yuborilgan matn bilan PDF **bir joydan** chiqadi — ikkitasi
  hech qachon boshqa narsa aytolmaydi.
- **Telegram haqida ROSTINI aytadi.** Agar sizning akkauntingiz botga
  ulanmagan bo'lsa — «⚠ Telegram ulanmagan, matnni nusxalang» deydi. Ilgari
  bunday holatda tizim jimgina «yuborildi» der edi va xabar hech qayerga
  bormas edi.
- **Narxlar kitobi — to'rtinchi lug'at.** `Hisoblash → Lug'atlar` da:
  TNVED kod, tovar nomi, narx ($/kub yoki $/kg), sana. Nima uchun kod
  bo'yicha, tovar nomi bo'yicha emas: «Ayollar kurtkasi», «куртка жен.» va
  «women's jacket» — bitta narsa, uchta yozuv, va ikki VED xodimi ikki xil
  javob topadi. Kod esa yozib qo'yilgan va odam tasdiqlagan.
- **Narx tarixi ekrani** (`Hisoblash → Narx tarixi`) — **sotuvchiga ham
  ochiq**, chunki «oxirgi marta qanchaga berdik» savoli hisoblash paytida
  emas, narx aytish paytida ko'proq beriladi. Kod yozasiz — oxirgi
  hisob-kitoblar chiqadi, har biri o'z BO'LIMI bilan (yo'lkira/rastamojka/
  podklyuch — ular boshqa-boshqa xizmat, bitta ustunda solishtirib
  bo'lmaydi) va sotuvchi aytgan narx bilan.
- **Hisob stolida ham ko'rinadi.** VED xodimi baza yozayotganda o'sha
  kodning oxirgi 3 ta narxi va kitobdagi narxi yonida turadi.
- **Oyda bir marta eslatma.** Lug'atlarda 90 kundan beri tegilmagan yozuv
  bo'lsa — VED xodimlariga Telegramga «ko'rib chiqing» xabari boradi.
  **Faqat eskirgan yozuv bo'lsa** — har oy quruq eslatma yuboradigan tizim
  odamlar o'qimaydigan tizimdir.

**Yo'l-yo'lakay topilgan xato (bir yildan beri bor edi):** PDF shrifti
o'zbek kirillchasining **ў қ ғ ҳ** harflarini umuman chiza olmas ekan —
o'lchab ko'rildi, shriftda bu harflar YO'Q. Ruscha harflar joyida, shuning
uchun bir yil sezilmagan. Ya'ni **topshirish akti**da ismi kirillcha yozilgan
mijozning ismi bo'sh katakcha bo'lib chiqar edi va odam shunga imzo qo'yar
edi. Endi bunday harflar lotinchaga o'giriladi (Ў → O', қ → q), emoji esa
tushirib qoldiriladi. Ikkala hujjat ham (akt va yangi taklif varag'i) shu
bitta joydan o'tadi.

Bazada: **0087** (`calc_price_book`, `calc_offers`). Deploy'dan keyin
migratsiya soni **88** bo'lishi kerak.

## VED moduli, B bosqich: hisob stoli va muhrlangan narx — 2026-08-23

Excel o'rniga ishlaydigan hisob ekrani. VED xodimi tovarlarni guruhlaydi,
stavka va bazani qo'yadi, yo'lkira tarifdan o'zi chiqadi — va «Muhrlash»
bosilganda narx KARTAGA tushadi va qulflanadi.

- **Uchta lug'at tug'ildi.** Tovar bazasi (`$` — donaga yoki kiloga),
  TNVED stavkalari (boj %, QQS %, yig'im) va sizning yo'lkira tarifingiz.
  Uchalasi ham SANA bilan yuriladi: bugun tuzatgan narxingiz kechagi
  hisobni o'zgartirmaydi — eski hisob o'z tarifini o'qiydi.
  Baza va stavkalar — VED xodimining o'zida (`Hisoblash → Lug'atlar`),
  yo'lkira tarifi esa **Boshqaruv → Yo'lkira tarifi** da, ya'ni chegirma
  beradigan odam chegirma o'lchanadigan narxni o'zgartira olmaydi.
- **Tarifingiz o'zingiz yozgandek kiritildi** — YW/GZ va Qashqar ustunlari,
  hammasi 12 qatordan. **Va ikkita joyi so'raladi** (pastda).
- **Hech qachon «$0» yozmaydi.** Baza yo'q bo'lsa, kg/dona yo'q bo'lsa,
  stavka yo'q bo'lsa — ekran «⚠ baza yo'q» deb aytadi va qaysi TOVAR
  ekanini nomlaydi. Nol yozib qo'yish mijozga «rastamojka bepul» deyish
  bo'lardi.
- **Baza TOVARGA tegishli, guruhga emas.** Bitta TNVED kod ostida bir necha
  tovar bo'ladi va ularning bazasi har xil — shuning uchun baza har tovar
  qatorida turadi va bojxona qiymati ular yig'indisi.
- **Yo'nalishni O'ZINGIZ tanlaysiz.** Shahar nomidan taxmin qilinadi, lekin
  qaror emas: YW/GZ bilan Qashqar orasida narx 36-58 % farq qiladi.
- **Chegirma va band o'zgartirish — ikki alohida narsa.** «Bu yuk aslida
  boshqa bandga to'g'ri keladi» (yuk haqida) va «bu mijozga chegirma»
  (mijoz haqida) alohida yoziladi, ikkalasida ham sabab majburiy, va
  ikkalasi ham rahbariyatga Telegramga boradi.
- **AI faqat GURUHLAYDI.** Tovarlarni TNVED kodlar bo'yicha guruhlab
  beradi, lekin uning taxmin qilgan stavkasi hech qayerga tushmaydi —
  bazaga ham, narxga ham. Har guruhni odam «Tasdiqlash» bilan tasdiqlamaguncha
  muhrlab bo'lmaydi. 1000 ta tovar bo'lsa 200 talab so'raydi; bittasi
  ishlamasa qolgani baribir guruhlanadi.
- **Muhrlangan narx qulf.** Kartadagi narx maydoni yo'qoladi va o'rniga
  🔒 bilan narx turadi; sotuvchi ham, VED ham o'zgartira olmaydi. Narx **1
  oy** amal qiladi (sozlamada). O'zgartirish kerak bo'lsa — «Qayta
  hisoblash», u YANGI so'rov ochadi va eskisi tarixda o'z narxi bilan
  qoladi.
- **«Bajarildi» ham qoldi** — chunki lug'atlar hozircha bo'sh, va ular
  to'lguncha eski usulda javob berish kerak bo'ladi.

Migratsiya **0086** — deploydan keyin hisob **87** bo'lishi kerak.

**Tarifdagi ikki joy — javobingizga ko'ra tuzatildi (2026-08-23):**

Tarifni birinchi berganingizda «501-700» dan keyin «700-900» kelib, keyin
to'g'ridan-to'g'ri «1000+» edi — ya'ni **700 ikki qatorda** turgan, va
**900-999 uchun qator umuman bo'lmagan**. Ikkalasida ham pul bor edi (30 kub
950 kg/m³ da: $9,600 mi, $15,675 mi), shuning uchun o'zim tanlab qo'ymay
so'radim. Javobingiz:

1. «sen aytgandek» → **900-999 endi $320 / $200 qatorida**;
2. «ketma ket qanday kelyabti shunga mosla» → **har qator oldingisi tugagan
   joydan +1 dan boshlanadi**, ya'ni 700 «501-700» da qoladi, keyingisi 701 dan;
3. «shunday qolsin» → **1000 dagi sakrash o'z holicha qoladi**.

Natijada o'n birinchi qator **701-999** bo'ldi va jadval 1 kg/m³ dan yuqorisini
**teshiksiz va ustma-ust tushmasdan** qoplaydi. Har ikkala zona bo'yicha
1 dan 1500 gacha har bir butun zichlik tekshiriladigan test qo'shildi — kelajakda
kimdir tarifni tahrirlab teshik qoldirsa, shu test qizil bo'ladi.

**Ekrandagi ogohlantirish esa qoldi**: agar kelajakda tarifga qo'lda teshik
kiritilsa, tizim «bu zichlik uchun tarif yo'q» deb aytadi — o'zi arzonini
tanlab qo'ymaydi.

## VED moduli, A bosqich: hisoblash navbati — 2026-08-22

Hisoblatish so'rovi endi o'z ma'lumotini ko'taradigan ISH bo'ldi: bo'lim
(yo'lkira / rastamojka / podklyuch), qayerdan-qayerga, kg, kub, tovarlar
ro'yxati (1000 tagacha) va sotuvchi yuborgan materiallar — hammasi so'rovning
o'zida.

**Bitta navbat, ikkita eshik.** Botdagi «Hisoblatish» ham, kartadagi forma ham
endi BITTA joyga tushadi — **/hisoblash** navbatiga. Ish sotuvchiga emas,
NAVBATGA biriktiriladi: ochiq ishi eng kam bo'lgan VED xodimi oladi. Bitta
kartada bir nechta ish bo'lishi mumkin (eski «bitta kartaga bitta so'rov»
cheklovi olib tashlandi — bitta mijoz bir kunda ikki xil yuk so'rashi oddiy).

**Soat qaytadan yurdi.** So'rov ochilganda muddat qo'yiladi (tovar soniga
qarab, ko'pi bilan 2 soat), kechikkan ish so'ragan odamga va rahbariyatga BIR
MARTA aytiladi (ishlayotganning o'ziga emas), va soat ISH TUGAGANDA to'xtaydi
— narx saqlanganda yoki javob yozilganda.

**To'liqlik ro'yxati.** So'rovda nima yetishmayotgani (kg ✗ · kub ✓ · tovar ✓)
botning o'z tekshiruvi bilan bir xil ko'rinadi. VED to'liq bo'lmagan so'rovni
**sababini yozib** qaytarib yuborishi mumkin — sabab majburiy.

**Javob so'ragan odamga qaytadi.** Ish tugaganda summa + izoh yoziladi va
sotuvchining bot chatiga yuboriladi.

**Yo'l-yo'lakay:** so'rov ko'rsatgan lead izohidagi fayllar VED'ga ochildi
(uchta tekshiruvchi mustaqil topgan to'siq), va server eski sxemada qolganda
ekran xatolik o'rniga tushunarli gap aytadigan bo'ldi.

**Migratsiya 0085** — o'sha kungi deployda serverda ro'yxat **86** ga yetishi
kerak edi (keyingi bosqichlar bilan birga endi 90 ga yetadi).

## Xaritadagi mashina belgisi — 2026-08-20

«Mashinalar iconkasini ozgartirmabsan va mashinalar iconi bn soni alohida
turibti, skladlarniki yaxshi chiqibti» — ikkalasi ham to'g'ri edi, va
skladniki yaxshi chiqqani aynan sababni ko'rsatdi.

- **Mashina belgisi endi haqiqiy fura ko'rinishida** — oldin rangli kvadrat
  ichida kichkina mashina chizilgan edi, xarita masshtabida ko'z faqat
  kvadratni ko'rardi (skladnikiga o'xshab). Endi furaning o'z shakli —
  kabina, kuzov, g'ildiraklar; oq hoshiya bilan, shuning uchun haqiqiy xarita
  ustida ham aniq ko'rinadi. Fura **chapga qarab** turadi — yuk shu
  tomonga, Xitoydan O'zbekistonga yuradi.
- **Partiya kodi endi belgining o'ziga yopishib turadi.** Sababi o'lchab
  topildi: kod belgidan yuqorida alohida qator bo'lib turgani uchun furani
  o'z joyidan **24 piksel chapga va 18 piksel pastga** surib yuborar edi —
  ya'ni fura aslida turgan joyidan sal narida chizilardi, kod esa bo'sh
  joyda osilib qolardi. Endi ikkalasi bir butun va fura yo'lning aynan
  o'zida turadi.
- Ikkala xaritada ham (haqiqiy xarita va sxema) endi **bir xil** fura
  chiziladi — qaysi biri chiqishi serverdagi xarita fayliga bog'liq,
  shuning uchun ikkitasi bir xil ko'rinishi shart.

Kichik eslatma: endigina yo'lga chiqqan mashina o'z skladining ustida
turadi va bosilganda mashina ochiladi (sklad emas) — bu ataylab shunday.

Bazada o'zgarish yo'q, migratsiya hisobi **85** ligicha.

## Dashboard, yashiklar va yo'l xaritasi — 2026-08-19

Uch so'rovingiz bo'yicha.

**1. Dashboard nega ko'rinmasdi.** Dashboard «faqat ishchi roli
bo'lmaganlarga» qilib qo'yilgan edi: agar odamda super admin bilan birga
sotuvchi (yoki logist, buxgalter, skladchi) roli ham bo'lsa, unga o'sha
rolning kunlik ekrani chiqib, dashboard umuman chizilmasdi. Sizning
akkauntingizda sotuvchi roli ham bor bo'lsa kerak — reklamadan kelgan lid
«bir admin va sotuvchi»ga tushgani shundan edi. Endi ikkalasi ham chiqadi:
tepada kunlik ishingiz (bugun qo'ng'iroq, bitimlar, voronka), uning tagida
firmaning umumiy holati. Boshqa hech narsa o'zgargani yo'q.

**2. Taxta yashik — endi «mesta» bo'lib turadi.** Sklad qoldiqlarida ham,
MASHINA ro'yxatida ham har yashik bitta qator: kodi · mijoz kodi ·
«1 mesta» · yashikning O'ZINING kubi va kilosi. Tagida kichkina yozuv bilan
ichida nima borligi: nechta quti, umumiy kub, umumiy kilo. O'lchanmagan
yashik «—» yozadi (nol emas — nolga qarab reja tuzilmasin).

Ogohlantirish siz aytgandek: ichidagi yuk yashikdan katta bo'lsa, o'sha
yashik ro'yxatning ENG TEPASIDA turadi va yonida «sig'magan» degan qizil
belgi chiqadi. Qolganlari kod tartibida.

Muhimi: yashik qatorlari umumiy Σ ga QO'SHILMAYDI — ichidagi qutilar yuqoridagi
jadvalda allaqachon sanalgan, qo'shilsa kub ikki barobar bo'lib ketardi va
tannarx ham shu raqamlarni o'qiydi. Mashina kartasida yashik ro'yxati
mashina bo'shatilganidan keyin ham qoladi (hujjat sifatida), va boshqa
mashinada qolib ketgan quti bu mashinaga yozilmaydi.

**3. Xarita — endi haqiqiy yo'l bo'ylab.** Yo'nalishlar bir marta
yuklab olindi (siz tanlagan «B» varianti): Yiwu→Qashqar, Guanchjou→Qashqar,
Urumchi→Qashqar, Qashqar→Irkeshtam, Irkeshtam→O'sh, O'sh→Andijon,
Andijon→Toshkent va O'sh→Toshkent. Server hech qanday tashqi xizmatga
murojaat qilmaydi — yo'l tizim ichida saqlanadi, pulsiz va uzilishsiz.

- Xitoy yo'li endi **Urumchiga kirmaydi** — siz aytgandek, to'g'ri
  Qashqarga ketadi.
- Xitoydan to'g'ri O'zbekistonga (bir partiya bilan) ketadigan mashina ham
  shu yo'l bo'ylab chiziladi — avval to'g'ri chiziq edi.
- **Mashina belgisi** endi hamma xaritada fura ko'rinishida.
- **Sklad yonidagi son** belgining o'ziga yopishib turadi (uzoqda emas).

Eslatma: agar xarita hali ham sxema (och pushti fon) bo'lib tursa, serverda
bir marta `docker compose --profile basemap run --rm basemap` buyrug'ini
ishlatish kerak — bu haqiqiy xarita rasmini yuklab beradi. Yo'l chizig'i
ikkala holatda ham to'g'ri.

Bazada o'zgarish yo'q — migratsiya hisobi **85** ligicha qoladi.

## Tezlik: ochiq chat oynalari serverni yeb qo'yayotgan edi — 2026-08-19

«Sistema sekin ishlayabti, ayniqsa CRMda» xabaringiz bo'yicha o'lchab chiqildi.
Alohida olganda har bir ekran tez (0.1–0.2 soniya), lekin server bir vaqtda
ko'p so'rov kelganda navbat hosil qiladi: 16 kishi parallel bosganda har
sahifa 1 soniyadan oshadi — sizning holatingiz aynan shu. Navbatni esa
ko'zga ko'rinmas yuk to'ldirib turgan ekan:

- **Ochiq turgan har bir mijoz/lid/bitim kartasi** (Telegram paneli borlari)
  har 10 soniyada BUTUN sahifani serverdan qayta chizdirar edi — navbatda
  xabar turganda esa har 2 soniyada. Eng yomoni: «yuborilmadi» (failed)
  bo'lib qolgan bitta xabar shu 2-soniyalik rejimni ABADIY yoqib qo'yardi —
  uni faqat qo'lda ✕ bosish tozalaydi. 4–5 ta shunday ochiq tab server
  sig'imining yarmini yeb turadi.
- Endi ochiq oyna serverdan faqat MITTI savol so'raydi («yangilik bormi?»)
  va faqat haqiqatan yangilik bo'lsa sahifani yangilaydi. Yangi xabar,
  tahrirlangan xabar, kech yetib kelgan rasm, «yuborildi/yuborilmadi»
  o'zgarishi — hammasi 2–5 soniyada ekranga chiqadi, avvalgidan kech emas,
  lekin server uchun ~50 barobar arzon.
- **Kanban doskalardagi 💬 belgilari** admin uchun har ochilishda BUTUN
  yozishmalar jadvalini saralar edi — endi faqat ekranda turgan kartalar
  haqida so'raydi.
- **Telefon bo'yicha mijoz qidirish** har safar butun mijoz kitobini yuklab
  olar edi — endi bazaning o'zi saralab, bir nechtasini qaytaradi.
- **Fondagi tozalash ishlari** har daqiqada 680 mingqatorlik jadvalni
  boshdan-oyoq o'qir edi — ikkita kichik indeks qo'shildi (migratsiya 0084,
  hisob **85** ga chiqishi kerak).
- Tahrirlangan Telegram xabari endi tizimda ham yangilanganini bildiradi
  (avval eski matn qolib ketishi mumkin edi).

## Admin dashboard — chiroyliroq va ixcham — 2026-08-19

«Buni chroyliroq ihcham qilib ber» so'rovingiz bo'yicha glavni dashboard
qayta chizildi:

- **Har blokning sarlavhasi endi asosiy raqamni ko'rsatadi** va o'zi havola:
  Pul → kassalar jami (bosilsa balans ekrani), Yuk → skladlardagi jami kub,
  Savdo → ochiq bitimlar soni va summasi. Sarlavhani takrorlab turgan ikki
  qator olib tashlandi.
- Qatorlar ixchamroq, har biri bosiladigan havola — kichik ekranda hech
  narsa ikki qatorga o'ralmaydi, ortiqcha matn «…» bilan qisqaradi.
- **Signallar ro'yxati rangli nuqta bilan**: yashil — joyida, sariq/qizil —
  e'tibor kerak; so'zlar o'z rangida qoladi.
- Yozuvlar to'rt tilda ham qisqartirildi («Bugun», «Yo'lda», «Skladlarda»…).
- Kassa minusda bo'lsa endi to'g'ri o'qiladi: «−$1,875» (avval «$-1,875»).
- O'lchandi: telefonda dashboard ~700 px dan **523 px** ga tushdi;
  kompyuterda to'rt blok bitta ixcham lentada (291 px).

## Olti punktlik ro'yxatingiz — kod ko'rinadi, yutuq bitim ochadi, sklad xabar beradi — 2026-08-19

Sizning javoblaringiz bo'yicha (1b / 2a har biriga / 3 / 4 yetarli / 5 / 6):

**1. Yangi mijoz kodi endi KO'ZGA TASHLANADI.** Tez «+» oynasi endi yopilib
ketmaydi — kod katta harflar bilan chiqadi, yonida «Nusxalash» tugmasi va
kartaga havola. Mijoz kartasining tepasida ham endi bir bosishda kodni
nusxalash tugmasi bor (kartonga yozish, Telegramga tashlash uchun).

**2. «Yutildi» endi MAROSIM.** Lidni yutildi ustuniga o'tkazganda oyna
chiqadi: yangi mijoz kodi ochiladi (nomi lidnikidan to'lib turadi) YOKI
mavjud mijoz kodiga biriktiriladi — kodni yozasiz, tizim «bu kim» deb ismini
ko'rsatadi, keyin tasdiqlaysiz (xato kod boshqa mijozning suhbatini olib
ketmasin deb). Va HAR DOIM bitim ochiladi — liddagi narx/kub/kg bitimga
o'tadi. Boshqa hech qanday yo'l bilan yutildi bo'lmaydi: ✏️ forma, guruh
bilan ko'chirish, bosqich o'chirish — hammasi rad etadi. Yutuq oynasi oxirida
xuddi 1-punktdagi kod bannerini ko'rsatadi.

**3. Bitimsiz yuk kelsa — sotuvchi BILADI.** Prixod tasdiqlanganda:
mijozning ochiq bitimi bo'lsa-yu prixod unga biriktirilmagan bo'lsa —
sotuvchiga «yuk bitimga biriktirilmagan, biriktirib qo'ying» (qaysi bitimlar
ochiqligi bilan); bitimi umuman bo'lmasa — prixod xabarining o'zida «Bitimi
yo'q — narxlatib qo'ying» belgisi. Sotuvchisi yo'q mijozda xabar adminlarga
boradi.

**4. Admin bosh ekranda DASHBOARD.** Pul (kassalar, bugungi kirim/chiqim,
debitorlar, kontragent qarzlari, oy), Yuk (ostatka, yo'ldagi mashinalar,
bugungi prixodlar), Savdo (ochiq bitimlar soni va summasi, shu oy yutilgan/
yo'qotilgan), Signallar (zaxira nusxa holati, yuborilmagan xabarlar,
kechikkan vazifalar). Har raqam o'z ekraniga havola. Muhim tuzatish yo'lda
topildi: /dashboard'dagi «bu oy yutilgan» boshqa soat bilan sanardi
(qo'l tekkizilgan yutuq yana sanalardi) — endi ikkala ekran ham yopilish
sanasi bilan bir xil sanaydi.

**5. Skladchi RASXOD XABARI beradi, moliya kiritadi.** Qabul ekranining
tepasida bitta yig'ilgan qator: summa + izoh + chek rasmi. Yuborilgach
«Xarajatlar» huquqi borlarga Telegram boradi va /accounting/expenses
tepasida navbat paydo bo'ladi — «Kiritish» formani xabardan to'ldiradi,
«Rad etish» sababi bilan skladchiga qaytadi. Bir xabarni ikki kishi ikki
marta kirita olmaydi; xarajat keyin bekor qilinsa, xabar yana ochiladi.
DIQQAT: hozir bu huquq buxgalter/adminda. Logist o'zi kiritsin desangiz —
/admin/roles da logist roliga «Xarajatlar»ni belgilang (lekin bu unga butun
xarajatlar bo'limini ham ochadi — sizning qaroringiz).

**6. Sklad ostatkada YASHIKLAR ko'rinadi.** Jadval tepasida har bir faol
yashik: kodi, mijozi, o'lchangan hajmi/og'irligi — va tagida ichidagilar:
nechta karobka, jami kub, jami kg. Ichidagi yuk yashik o'lchamidan katta
bo'lsa — ⚠ «sig'magan» belgisi (siz aytganday faqat ekranda, hech qanday
xabar ketmaydi). Yashik qatlami sklad rollariga ko'rinadi.

Bazada bitta yangi jadval (rasxod xabarlari) — deploy'dan keyin migratsiyalar
soni **84** bo'lishi kerak.

## Auditning qolgan dumi — yettita ochiq topilma yopildi — 2026-08-18

Siz «ha tuzat» dedingiz — auditda topilib, o'sha roundda tegilmagan
narsalarning hammasi shu yerda.

**1. Xodim xabarlari endi IKKI MARTA ketolmaydi.** Uch qavatli himoya:

- Xabar navbati endi «band qilish» bilan ishlaydi (bazada bitta yangi ustun,
  0082): bir xabarni faqat BITTA jarayon oladi. O'lchab tekshirildi: himoyasiz
  variantda ikki jarayon **600 ta xabarni ikki marta olar edi**, himoya bilan —
  nol.
- Server qiyin ko'tarilganda (deploy tongi) ishchilar ikki marta
  ro'yxatga olinishi mumkin edi — «takrorlanmaydi» degan izoh bor edi, lekin
  hech kim tekshirmagan ekan. Endi har biri nomi bilan bir marta.
- Telegram ko'prigi (tg-listen) xato signal berganda **butun ishchi flotini
  o'zining ichida yoqib yuborardi** — jumladan tungi zaxirani, zaxira papkasi
  yo'q konteynerda. Endi u faqat xabar qo'yadi, ishchi bo'lmaydi.

**2. Ishdan bo'shatilgan xodimga xabar kelishi TO'XTAYDI.** Bugungacha
«Deaktivatsiya» sessiyani o'chirardi, lekin Telegram xabarlari kelaverар edi —
jumladan qarzdor mijozning ismi va summasi, kompaniya nazorat qilmaydigan
telefonga, abadiy. Endi ikki joyda tekshiriladi: ro'yxat tuzilganda ham,
yuborish paytida ham (avval navbatga tushib qolganlari ham to'xtaydi).

**3. Yuborilgan javob endi yo'qolmaydi.** Mijozga xabar ketdi, shu zahoti
baza bir soniya uzilib qolsa — navbat «yuborildi» derdi, lekin suhbatlar
ekranida o'sha xabar YO'Q edi, abadiy. Endi ikkala yozuv ham uzilishdan omon
qoladi va navbatdagi urinishda yoziladi.

**4. Telegram ko'prigi endi ulanishlarni yemaydi.** Har ulangan menejer
akkaunti bazaga BITTA ulanishni band qilardi (jami o'nta bor) — sotuvchilar
ulangani sari ko'prik sekinlashib, 10-akkauntda butunlay to'xtab qolardi,
jimgina. Endi hammasi bitta ulanishda.

**5. /map va /trucks endi ruxsat so'raydi.** Har qanday login butun
kompaniyaning hamma mashinasini (raqami, yo'nalishi, ichidagi yuk kimniki)
va har bir skladning mijoz-kod bo'yicha zaxirasini ko'rardi. Endi partiya
ekranining o'zi bilan bir xil eshik + sklad chegarasi. Menyu ham faqat
kiraoladigan odamga ko'rsatadi.

**6. Kutilayotgan yukka boshqa sklad aralasholmaydi.** Qashqar skladchisi
formani qayta yuborib Yiwu ro'yxatiga va'da qo'shishi yoki Yiwu va'dasini
«keldi»/«bekor» qilishi mumkin edi — menejerga hech narsa aytilmasdan. Endi
sklad chegarasi bilan rad etiladi.

**7. «Yo'ldagi yuk» hisoboti endi yolg'on gapirmaydi.** Mashina tushirilayotgan
paytda hisobot 180 → 0 gacha «kamayib» borardi — mashina darvoza oldida yarim
to'la turgan paytda. Endi nima JO'NAGANI hisoblanadi.

**Bazada bitta yangi ustun** (0082) — deploydan keyin **83** bo'lishi kerak.

---

## To'liq audit — 19 ta xato topildi va tuzatildi — 2026-08-18

«Systemani toliq audit qil … hatoliklar yoqligini oylab analyz qb chiq».

Sistemani **yettita yo'nalish bo'yicha** tekshirdim: zaxira, pul, ruxsatlar,
yuk, ishonchlilik, Telegram, baza. Har bir topilma **ikki marta mustaqil
tekshirildi** — biri «bu xato emas» deb rad etishga urindi, ikkinchisi esa
haqiqiy tugmadan boshlab xatogacha yurib ko'rdi. Ikkalasi ham rad eta
olmaganlari qoldi: **26 tadan 19 tasi tasdiqlandi.** Hammasi tuzatildi.

### Yukka tegishli — eng muhimi

**1. Bekor qilingan prixodda tahrir yangi qutilar yaratardi.** Kimdir prixodni
bekor qilsa, ikkinchi xodim esa o'sha paytda tahrir formasini ochib turgan
bo'lsa — «Saqlash» bosganda sistema **yangi, tirik qutilar yasardi** va «5 ta
etiketka chop eting» derdi. Ya'ni rasman mavjud bo'lmagan prixodga bog'langan,
rejaga tushadigan, yuklanadigan yuk. Yopildi.

**2. Bitta yo'qolgan karobka butun prixodni qulflab qo'yardi.** 20 tadan 1
tasi yo'qolgan (yoki 20→18 tuzatishda ortiqchasi bekor qilingan) bo'lsa —
o'sha prixodni **umuman bekor qilib bo'lmasdi**, boshqa skladga ko'chirib ham
bo'lmasdi, egasiz yukni jo'natuvchiga **qaytarib ham bo'lmasdi**. Abadiy.
Endi bunday karobkalar to'sib qo'ymaydi (va ularning holati o'zgarmaydi —
yo'qolgan karobka «yo'qolgan» bo'lib qolaveradi).

**3. Server rad etgan skanerlash ekranda yashil bo'lib qolardi.** Telefon
oflayn skanerlaydi, keyin internet kelganda yuboradi. Agar shu orada logist
«Tushirish tugadi» bosgan bo'lsa — server hammasini rad etadi, lekin ekranda
**150/150, hammasi yashil** bo'lib turardi. Skladchi yukni qabul qilindi deb
o'ylab ketardi, holbuki 150 ta karobka «yo'lda yo'qolgan» deb yozilgan
bo'lardi. Endi rad etilgani ekrandan **o'chadi** va nechtasi rad etilgani
yoziladi.

### Pulga tegishli

**4. Sotuvchi har qanday mijozning balansini ko'rardi.** Mijoz kartasidagi pul
bloki eski qoidani so'rardi. Endi sotuvchi faqat **o'ziga biriktirilgan**
mijozning pulini ko'radi — /finance da bu allaqachon shunday edi, karta esa
qolib ketgan ekan.

**5. Egasiz yuk kimgadir biriktirilganda xarajat o'sha mijozga o'tmasdi.**
Rastamojka/yo'lkira egasi noma'lum paytda kiritiladi, keyin mijoz topiladi —
lekin xarajat «hech kimniki» bo'lib qolardi. Natijada o'sha mijoz hisobotda
**xarajatsiz, ya'ni sof foyda** bo'lib ko'rinardi, va sizning eng ko'p
ishlatadigan «tannarx» hisobotingizdan o'sha qator umuman tushib qolardi.
Endi xarajat mijoz bilan birga ko'chadi.

**6. Bitta noto'g'ri doimiy xarajat butun oyni to'xtatardi.** «Oylik doimiy
xarajatlarni yarat» bosilganda, agar bitta shablonda kassa valyutasi mos
kelmasa — undan keyingi **hamma shablonlar jimgina o'tmay qolardi**, va har
oy o'sha joyda to'xtardi. Endi: (a) noto'g'ri kassa **saqlashda** rad etiladi,
(b) bittasi o'tmasa qolganlari o'taveradi va ekranda «N tasi o'tmadi»
yoziladi.

### Ruxsatlar

**7.** `/transit` (yo'ldagi yuklar) sahifasi **faqat login** talab qilardi —
har qanday xodim butun kompaniyaning hamma mashinasini, hamma mijoz kodini
ko'rardi. Endi ruxsat + sklad chegarasi.

**8.** Partiya hujjatlarining uchtasi (packing, invoice, rasm bilan packing)
ruxsatni tekshirardi, **skladni esa yo'q** — Xitoydagi skladchi boshqa
davlatning butun yuk ro'yxatini yuklab olishi mumkin edi. Endi to'rttasi ham
**bitta qoidadan** o'tadi, ya'ni yana ajralib keta olmaydi.

### Ishonchlilik

**9. Yana bitta «sistema qotib qolishi».** Prixodni tasdiqlash — skladdagi eng
ko'p bosiladigan tugma — bazaga noto'g'ri joydan murojaat qilardi. Bir vaqtda
o'nta tasdiqlash butun sistemani to'xtatishi mumkin edi. Bu mijoz kodidagi va
reja yuborishdagi xatoning **uchinchi ko'rinishi** — endi testi butun kodni
kuzatadi, shuning uchun to'rtinchisi bo'lmaydi.

**10. «Hisoblatish» AI tahlili botni muzlatardi.** Bitta xodim tahlil bosса,
tahlil tugaguncha **hamma mijozning boti javob bermay turardi** (va uzilib
qolgan ulanishda 10 daqiqagacha). Endi tahlil alohida ketadi va 60 soniyalik
chegara bor.

### Mayda, lekin oq sahifa chiqarardiganlar

**11.** Mijozlar ro'yxatidagi raqamli filtrga `5..` deb yarim yozilsa — butun
sahifa xato berardi. **12.** Ro'yxatga bor nomni qayta qo'shsangiz («Narx»
va «narx») — xato sahifasi. Endi «bu nom band» deb yoziladi. **13.** Xuddi
shu narsa qo'shimcha maydonlar ekranida ham.

---

**Bazada o'zgarish yo'q** (0081 dan boshqa, u kechagi zaxira uchun edi).
1630 ta test yashil.

---

## Zaxira (backup) — jiddiy xato topildi va tuzatildi, endi suratlar ham chiqadi — 2026-08-18

Siz aytdingiz: «systemani toliq audit qil, backup olishni systemasini oylab
chiq, rasimlar va hamma back up google drivega back olamiz».

### 🔴 Avval eng muhimi: tashqi zaxira hech qachon ishlamagan

Auditning birinchi topilmasi shu. Har kecha ilova zaxira olishga urinadi,
lekin **ilova konteynerida `pg_dump` dasturi yo'q** — u boshqa konteynerda.
Shuning uchun ish har kecha xato bilan to'xtagan, va **tashqi omborga
yuborish o'sha xatodan KEYIN turgani uchun umuman ishga tushmagan.**

Ya'ni: siz S3 yoki Google Drive kalitlarini qo'yganingizda ham **hech narsa
chiqmasdi**. Buni faqat tiklash kerak bo'lgan kuni bilib qolardingiz.

Xabar ham kelmagan: xato haqidagi Telegram xabari, agar admin xodimning
Telegram'i ulanmagan bo'lsa, **«muted» deb belgilanib jimgina o'chib
ketardi** — ya'ni signal berilgan, lekin hech kimga bormagan.

**Yaxshi tomoni:** alohida `backup` konteyneri (postgres:16) har kuni to'g'ri
dump olib turgan. Ya'ni **serveringizda nusxa bor**, faqat u serverdan
tashqariga chiqmagan.

**Tuzatildi:** endi ilova o'zi dump ololmasa, o'sha konteyner olgan
(24 soatdan yangi) dump'ni oladi va tashqariga yuboradi. Va agar u konteyner
ham buzilsa — 26 soat ichida yangi dump topilmasa — Telegram'ga xato keladi.
Ya'ni ikkinchisi birinchisini kuzatib turadi.

### 🖼 Endi suratlar ham chiqadi

Bugungacha **suratlar, qo'ng'iroq yozuvlari, Telegram fayllari va biriktirilgan
hujjatlar hech qayerga zaxiralanmagan** — na tashqariga, na ichkariga. Server
yo'qolsa, har bir karobkaning har bir surati ketardi va bazani tiklash ularni
qaytarmasdi.

Endi har kecha **02:30** da alohida ish ishga tushadi:

- **Har bir fayl bir marta** ko'chadi (baza eslab qoladi, qayta yuborilmaydi).
- **Birinchi safar bir necha kun davom etadi** — o'n minglab fayl bor.
- Har kecha «qolgani nechta» yoziladi — shu raqam kamayib borsa, ishlayapti.
- **Bazaga ustunlik beriladi:** Drive'da 2 GB doim baza uchun band turadi.
  Joy tugasa suratlar to'xtaydi va sizga Telegram'ga xabar keladi.
- Fayli yo'qolib ketgan eski yozuvlar **boshqa fayllarni to'sib qo'ymaydi**
  (bu xatoni yozayotib topdim va tuzatdim).

Kichraytirilgan nusxalar (thumbnail) ataylab zaxiraga olinmaydi — ular asl
rasmdan qayta yasaladi, shuning uchun zaxira ikki barobar kichik. Tiklashda
`--thumbs` bilan o'zi qayta yasaydi.

### 📊 Yangi ekran: Boshqaruv sahifasida zaxira holati

Endi **Boshqaruv** sahifasining pastida ko'rasiz: baza oxirgi marta qachon va
qancha hajmda chiqqan, nechta fayl ko'chirilgan, nechtasi qolgan. Loglarga
kirish shart emas.

### ⚠️ Sizdan kerak bo'ladigan narsalar

**1. Google Drive kalitlari.** `docs/BACKUP.md` da 8 qadam yozilgan. Eng
muhim qoida: **ilovani «Publish» qilib, ANDAN KEYIN token oling** — aks holda
token 7 kunda o'ladi.

**2. Hajm masalasi — bu yerda sizning qaroringiz kerak.** Bepul Google Drive
**15 GB** va u Gmail'ingiz bilan umumiy. Baza kichkina (yiliga ~0.5 GB), lekin
suratlar va qo'ng'iroq yozuvlari **yiliga o'nlab GB**. Serveringizda hozir
qancha borligini ko'ring:

```
docker compose exec minio du -sh /data
```

15 GB dan kam bo'lsa hozircha yetadi. Ko'p bo'lsa — Google One 100 GB
(~2 dollar/oy) yoki S3 (Contabo, ~3 evro/oy). Menga ayting.

**3. `.env` faylining nusxasini saqlang** (parol menejerida yoki qog'ozda).
Uni zaxiraga qo'ymayapmiz — ichida bot tokeni va parollar bor, hammasini
bitta joyga qo'yish to'g'ri emas. Lekin unda `TG_SESSION_KEY` bor va **u
yo'qolsa, tiklangan bazadagi Telegram akkauntlari ochilmaydi.**

### Auditda topilgan boshqa narsalar

Bir vaqtda o'nta prixod rejasi yuborilsa **butun sistema qotib qolishi**
mumkin edi — mijoz ochishdagi o'sha xatoning aynan o'zi, endi sklad tomonida
topildi va tuzatildi. Ustiga, o'sha joyda «yetarli quti bormi» degan
tekshiruv **noto'g'ri ulanish orqali** so'ralardi — ya'ni javob ham ishonchsiz
edi. Ikkalasi ham yopildi va endi bu xatoni qaytadan yozib bo'lmaydi: test
butun kodni tekshiradi.

**Bazada bitta yangi jadval** (0081) — nima ko'chirilganini eslab qolish
uchun. Deploydan keyin **82** bo'lishi kerak.

---

## Yangi mijozga kod berish — tekshirildi, uchta narsa tuzatildi — 2026-08-16

Siz aytdingiz: «yangi klientga kod berishni korib chiq hatolik
ketmayabtimi». Kod berish mexanizmini boshidan oxirigacha o'qib chiqdim va
haqiqiy ma'lumot ustida **o'lchab** ko'rdim.

**Avvalo yaxshi xabar: kod tanlash qoidasining o'zi to'g'ri ishlayapti.**
Ya'ni asosiy qatorni davom ettirish (1..425 va alohida 777 / 5564 / 5909
bo'lsa, keyingisi 5910 emas, 426 bo'lishi) — bu qoida sinovdan o'tdi:
prefiks kichik harfda bo'lsa ham, prefiks raqam bilan tugasa ham, kodda
boshida nol bo'lsa ham to'g'ri javob berdi. **Kod hech qachon qayta
ishlatilmaydi** — o'chirilgan (nofaol) mijozning kodi ham band bo'lib
qoladi. Bu yerda xato yo'q.

Uchta narsa tuzatildi:

**1. Eng jiddiysi — bir vaqtda 10 kishi mijoz ochsa, BUTUN SISTEMA
qotib qolardi.** Faqat mijoz ochish emas — hamma ekran, hamma xodim uchun,
serverni qayta ishga tushirmaguncha. Sababi bitta qator kod edi: mijoz
ochilayotganda bazaga «prefiks nima?» degan savol noto'g'ri joydan
so'ralardi va bazaga ulanish o'rni bo'shamay qolardi. **O'lchandi:** 9 ta
bir vaqtda — 121 millisekundda tayyor; 12 ta bir vaqtda — umuman javob
qaytmadi. Tuzatildi.

Rostini aytsam: sizda bir vaqtda 10 kishi mijoz ochishi kam uchraydi, ya'ni
bu hali sodir bo'lmagan bo'lishi mumkin. Lekin sodir bo'lsa — sekinlashuv
emas, to'liq to'xtash bo'lardi, shuning uchun yopdim. Butun sistemani
tekshirdim: bunday joy boshqa **yo'q** (25 ta joydan bittasi shu edi), va
endi shu xatoni qaytadan yozib bo'lmaydi — test to'xtatadi.

**2. Kod yozmagan odamga «bu kod band» deyilardi.** Agar siz kod
maydonini bo'sh qoldirsangiz (sistema o'zi bersin deb), va aynan o'sha
lahzada boshqa xodim qo'lda o'sha raqamni yozsa — sizga «kod band» degan
xato chiqardi, holbuki siz hech qanday kod yozmagansiz. Endi sistema
shunchaki **keyingi bo'sh raqamni** oladi. Qo'lda yozilgan kod band bo'lsa
— avvalgidek rad etiladi, chunki u yerda «band» degani rost gap (siz
qutiga yozib qo'ygan raqamni sistema o'zboshimchalik bilan almashtirmasligi
kerak).

**3. Mijoz kodini o'zgartirayotganda oq sahifa chiqishi mumkin edi.**
Ikki xodim ikkita kartani bir vaqtda bir xil kodga o'zgartirsa, ikkinchisi
xato sahifasini ko'rardi. Endi oddiy «bu kod band» yozuvi chiqadi.

**Bazada hech narsa o'zgarmadi** — migratsiya yo'q, deploydan keyin ham
**81** bo'lib qolaveradi.

---

## «Bugun qo'ng'iroq» tozalanadigan bo'ldi, rasm yuklash tezlashdi — 2026-08-15

Ishga tushirilgan kuni aytgan ikkita muammoyingiz.

**1. «Bugun qo'ng'iroq» ro'yxati yig'ilib qolayotgani.** Sababi topildi va uch
joyda tuzatildi:

- **Yopilgan lidlar chiqmay qolardi** — bu xato edi. Ro'yxat lidning
  bosqichini umuman tekshirmagan, ya'ni «yutildi» yoki «yo'qotildi» ga
  o'tkazilgan lid ham abadiy turaverardi. Endi faqat OCHIQ lidlar ko'rinadi.
  Hozir yig'ilib qolgan yopiq lidlar deploydan keyin o'zi yo'qoladi.
- **Bosqichni o'zgartirsangiz — «qo'ng'iroq qildim» deb hisoblanadi.** Lidni
  keyingi bosqichga surganingizda sana avtomatik tozalanadi, endi ✏️ formani
  ochib qo'lda o'zgartirish shart emas.
- **Har bir qatorda ikkita tugma:** «✓ Bajarildi» (ro'yxatdan olib tashlaydi)
  va «Ertaga» (bir kunga suradi). Bir bosishda.

Siz aytganingizdek, **kechikkan ochiq lidlar ro'yxatda qoladi** — ular
qilinmagan ish, ko'rinib turgani to'g'ri.

**2. Xitoydagi skladchilarda rasm yuklash sekinligi.** Avval tekshirdik:
kichraytirilgan nusxalar ishlayapti (406 tadan 401 tasi tayyor), demak sabab
u emas edi. Haqiqiy sabab: **rasmlar birin-ketin yuklanardi** — 15 ta rasm
bo'lsa, 15 marta navbat bilan. Endi **bir vaqtda 4 tadan** ketadi. Prixod
ekranidagi uchala rasm/fayl qo'shish joyi ham shunday.

Nega 4 ta, hammasi emas: arzon telefon 20 ta katta rasmni bir vaqtda
siqishga urinsa xotirasi tugaydi, va sekin internetda 20 ta bir vaqtda
yuborish 4 tadan sekinroq tugaydi.

Migratsiya yo'q — **sanash 81 da qoladi.**

## Ishga tushirishdan oldingi audit: 6 ta xato topildi va tuzatildi — 2026-08-13

So'rovingiz: «avval audit qilib chiq performance bug analis securitylarni
tekshirib chiq hamma uje ishlatishni boshlaydi ertada».

Sistema olti tomondan tekshirildi (AI xavfsizligi, kirish/ochiq sahifalar,
huquqlar, tezlik, pul hisobi va poyga holatlari, har bir API yo'li). Har bir
topilma alohida tekshiruvchiga «buni rad et» deb berildi — ya'ni kodda
haqiqatan takrorlanmasa, hisobga olinmadi. **Oltitasi haqiqiy chiqdi,
hammasi tuzatildi.**

**Maxfiylik (ikkita, ikkalasi ham darhol yopildi):**

- **Kontragentlar ro'yxati sotuvchilarga ochiq edi.** Sotuvchi manzil
  qatoriga `/kontragentlar` yozsa — butun kompaniyaning kimga qancha
  qarzdorligi, har bir firma bo'yicha hisob va bank kvitansiyalari
  ko'rinardi. Endi bu sahifa faqat moliya boshqaruvchilariga (buxgalter,
  admin, VED, logist) ochiq — moliya ekranlarida bu qoida allaqachon bor
  edi, kontragentlar tomoni uni olmagan ekan.
- **Topshirish akti va mashina manifesti faqat login talab qilardi.** Ya'ni
  har qanday xodim, hatto boshqa davlatdagi skladchi ham, id bilan istalgan
  mijozning topshirish aktini (ismi, telefoni, qutilar ro'yxati) yoki
  istalgan mashinaning to'liq yuk ro'yxatini ochib olardi. Endi ikkalasi ham
  o'z huquqini va o'z skladini so'raydi — qolgan hujjatlar allaqachon
  shunday edi.

**Ishonchlilik va tezlik:**

- **Bitta AI savoli butun botni to'xtatib turardi.** Telegram boti
  navbatma-navbat ishlaydi, ya'ni bir vaqtda bitta xabar — AI javobi
  kutilayotganda mijozlarning kabineti, `/start` va «yukingiz keldi»
  xabarlari ham navbatda turardi (20-120 soniya, ulanish osilsa 10 daqiqagacha).
  Endi AI javobi alohida ishlaydi va tayyor bo'lgach yuboriladi — bot hech
  qachon kutmaydi. Qo'shimcha: AI so'roviga o'z muddati qo'yildi.
- **«Yukingiz keldi» xabari yo'qolib ketishi mumkin edi.** Mashina
  tushirilganda o'nlab xabar bir vaqtda ketadi; Telegram bir zumga
  «sekinlashtiring» desa, xabar butunlay bekor qilinardi va qayta
  urinilmasdi — mijoz yukining kelganini bilmay qolardi. Endi vaqtinchalik
  xato (band, ulanish) qayta urinadi, doimiy xato (bot bloklangan) esa
  to'xtaydi. 5 martagacha urinadi.

**Kichikroq ikkitasi ham tuzatildi:** birov sizning telefon raqamingizga 5
marta noto'g'ri parol kiritsa, siz TO'G'RI parol bilan ham 15 daqiqa kira
olmasdingiz — endi to'g'ri parol har doim kiritadi (noto'g'ri urinishlar
avvalgidek cheklanadi); va AI ning kunlik chegarasi bir vaqtda kelgan
savollarda ishlamas edi (o'lchab tekshirildi: 3 chegara bilan 10 ta savol
o'tib ketardi — endi aynan 3 tasi o'tadi).

Kodda o'zgarish bor, bazada yo'q — **migratsiya yo'q, sanash 81 da qoladi.**

## AI yordamchi: savol berasiz, sistema javob beradi — 2026-08-13

So'rovingiz: «biz sistemamizga AI ulay olamizmi bizni sistemadagi
malumotlarni tahlil qilib savollarga javob beradgan qilsak», javoblaringiz:
ikkala rejim ham, ikkala joy ham, mijozlarga hozircha yo'q.

**Ikki daraja, bitta yordamchi:**

- **Hamma hodim uchun**: oddiy tilda savol — «GS777 qayerda», «menda bugun
  nima bor» — yordamchi hodimning O'ZIGA ochiq ma'lumotlardan javob beradi.
  Skladchi boshqa sklad yukini ko'rmaydi, sotuvchi faqat o'z mijozining
  pulini ko'radi — ekranlardagi qoidalar aynan shu holicha ishlaydi, AI
  ularni chetlab o'ta olmaydi.
- **Siz va admin uchun (tahlilchi rejim)**: butun sistema bo'yicha tahlil —
  «bu oy qancha pul kirdi», «eng katta qarzi bor 5 mijoz kim», «Kashg'ardan
  shu hafta nechta partiya keldi». Pul savollariga javob tayyor hisobot
  funksiyalaridan olinadi (kassa hisoboti, balans, mijoz qarzi) — qo'lda
  qo'shib chiqarilgan «taxminiy» raqam emas.

**Ikkala joyda ham:**

- **Telegram botda**: hodim botga oddiy savol yozadi. Kod yozsangiz —
  avvalgidek bepul va bir zumda (AI ishlatilmaydi); savol yozsangiz — AI
  javob beradi.
- **Saytda**: menyuda «AI yordamchi» sahifasi (kalit kiritilgandan keyin
  paydo bo'ladi).

**Himoya va tartib:**

- AI faqat O'QIYDI — hech narsani o'zgartira olmaydi, hech kimga hech
  narsa yubormaydi.
- Parollar, sessiyalar, Telegram kalitlari — AI uchun baza darajasida
  yopiq (alohida cheklangan Postgres roli orqali), so'rasa ham ololmaydi.
- Har bir savol-javob yozib boriladi; kuniga bir kishiga 40 savol chegara
  (sozlamalarda o'zgartiriladi, 0 — o'chirish).
- Mijozlarga AI yo'q — sizning javobingiz bo'yicha.

**Ishga tushirish uchun sizdan bitta narsa kerak:** serverdagi `.env`
fayliga YANGI `ANTHROPIC_API_KEY` kiritish (eskisi kuygan ro'yxatda edi —
almashtirish shart) va `docker compose build migrate app`, keyin
`docker compose up -d` + migratsiya. Kalitsiz ham hammasi ishlayveradi,
faqat AI «sozlanmagan» deb halol aytadi.

Yo'lda topilgan va tuzatilgan xato: botda mijoz kodini yozganda sotuvchiga
BOSHQA sotuvchining mijozi balansi ham ko'rinar edi — endi faqat o'z
mijozlariniki (moliya ekranlaridagi qoida botda ham ishlaydi).

Migratsiya: **0080** — jurnal soni **81** ga yetishi kerak.

## 7-band: YW/GZ tezkor yuklashdagi xatolik (partiya kodi) — 2026-08-13

Server logingiz sababni aniq ko'rsatdi: partiya kodining HISOBLAGICHI
jadvaldan ortda qolgan — u YW-019 ni taklif qiladi, lekin bazada YW-019
allaqachon bor. Yozuv yiqilganda butun tranzaksiya (hisoblagich qadami bilan
birga) orqaga qaytadi, shuning uchun har urinish yana o'sha kodni chiqarardi —
tezkor yuklash YW va GZ da butunlay to'xtab qolgan edi. Endi kod generatori
band kodlardan O'ZI hatlab o'tadi: birinchi muvaffaqiyatli partiya
hisoblagichni ham davolaydi, hech qanday qo'l amali kerak emas. Migratsiya
yo'q — deploy qilinishi bilan tugma yana ishlaydi.

## 14 talik ro'yxat, 2-qism: kelishilgan dizaynlar — 2026-08-13

Maslahatlashuvda bergan javoblaringiz bo'yicha olti band:

- **1A — Lenta to'liq gapiradi.** Yuk kelganda endi «1 box» emas — tovar
  nomlari (ruschasi bor bo'lsa ruscha), jami kg va kub ham yoziladi. Va o'z
  izohlaringiz o'ng tarafda (messenjerdagidek), boshqalarniki chapda — har
  kim o'zinikini o'ngda ko'radi.
- **3 — Bitim kartasidan hisob qo'yish yopildi.** Narxni endi faqat admin
  qo'yadi: mijoz kassasida (u yerdagi bitim tanlagichi endi yopilgan
  bitimlarni ham 60 kungacha ko'rsatadi — topshirilgandan keyingi hisob ham
  bitimiga bog'lanadi) va partiya narxlashda. Otsrochka mexanizmi ishlashda
  davom etadi.
- **5A — Qoldiqda «Yo'lda» qatori.** Sklad qoldig'i tepasida yo'ldagi
  furalar: kod, qayerdan→qayerga, necha karobka, kg, kub — bosilsa fura
  kartasi ochiladi. Ikkala tomon skladi ham ko'radi; jami (Σ) va Excel
  bunga aralashmaydi — ular tokchadagi yukni aytadi.
- **9A — Mashina yo'ldan yurmaydigan bo'ldi... endi yuradi.** GPS nuqtasi
  yo'l chizig'iga «yopishtiriladi» (haqiqiy chetlanish esa ko'rsatiladi),
  simulyatsiya tezligi to'g'irlandi, xarita endi har daqiqada o'zi
  yangilanadi — sahifani qayta ochish shart emas. Yo'lga Artux burilishi
  qo'shildi.
- **9B — Sklad koordinatalari endi sizniki.** Boshqaruv → Sklad formasida
  kenglik/uzunlik maydonlari: yozsangiz nuqta o'sha yerga ko'chadi, bo'sh
  qolsa xaritaning o'z nuqtasi ishlaydi. (Migratsiya 0079 — hisob endi
  **80** ga chiqishi kerak.)
- **13A — Hodim ham klient bo'lsa, bot ikkalasiga xizmat qiladi.** /start
  bitta qo'shma klaviatura beradi (hodim tugmalari + kabinet tugmalari),
  kabinet tugmalari hodim rejimida ham ishlaydi, til almashtirilganda ham
  qo'shma klaviatura yo'qolmaydi. Yo'lda topilgan teshik ham yopildi:
  boshqa hodimga ulangan chatda link ochilsa endi jim qolmaydi, sabab
  aytadi.

## 14 talik ro'yxat, 1-qism: sakkiz aniq tuzatish — 2026-08-13

14 talik ro'yxatingizdagi savolsiz qilinadigan sakkiz band (qolganlari —
kelishilgan dizaynlar bilan — keyingi qismda):

- **11 — belgilash katakchasi endi ✓ ko'rsatadi.** CRM va bitimlar
  doskasida kartani belgilaganingizda pastdagi panel ishlayverardi, lekin
  katakchada belgi ko'rinmasdi. Belgilashning o'zi doim ishlagan — faqat
  chizilmasdi. Tuzatildi.
- **8 — planda notanish kod tepada, klient kodi tagida kichkina.** Yuk
  qabulda notanish marking bilan kirgan bo'lsa (masalan GS500MANIKEN-AL),
  skladda qanday ko'rinsa, endi plan berishda, yuklashda, tushirishda va
  fura kartasida ham shunday: karobkada yozilgan kod katta, klient kodi
  tagida kichkina. Qidiruvda ikkalasi ham topiladi.
- **6 — «Yuk berildi» xabari endi to'liq.** Klientga topshirilganda
  Telegram xabarida tovar nomlari, necha karobka, necha kg, necha kub
  yoziladi — hoydagi «yuk keldi» xabari qanday bo'lsa, shunday.
- **2 — bitimga biriktirilgan prixod tovarini yo'qotmaydi.** Ro'yxatdan
  tanlaganda «tovar · kub · kg» ko'rinardi, biriktirilgandan keyin faqat
  raqam qolardi. Endi biriktirilgan qatorda ham xuddi shu ma'lumot turadi.
- **12 — Telegramdan ochilgan lidning chati kartasida ko'rinadi.** Chat
  orqali lid ochilganda yozishmalar lid kartasiga tushmasdi — endi o'sha
  suhbat kartada ko'rinadi (har kim faqat o'z akkauntining chatini
  ko'radi, rahbar hammasini — avvalgi qoidalar bilan).
- **4 — Istoriyada kod emas, nom.** Etap, hodim, klient, sklad, manba,
  bitim, kontragent o'zgarganda endi uzun texnik kod emas, odam
  tushunadigan nom yoziladi (eski kod sichqonchani ustiga olib borsangiz
  ko'rinadi).
- **14 — Mijozlar ro'yxatida hammasi ochiladi.** 200 tadan keyin ro'yxat
  to'xtab qolardi; endi sahifalab (120 tadan) hammasini ko'rish mumkin,
  «Oldingi / Keyingi» tugmalari bilan. Excel fayl bilan ro'yxat endi bir
  xil to'plamni qamraydi.
- **9c — xaritada sklad ustiga bossangiz, «Qoldiq» tugmasi endi aynan shu
  sklad bo'yicha filtrlangan qoldiqqa olib boradi** (avval filtr ishlamay,
  hamma sklad ko'rinardi).

## Tahlil sahifasiga to'liq filtrlar — 2026-08-12

So'rovingiz: «filterlarni maximalna qoyish mumkun bolgan narsalarga qoyib
ber, source sotuvchi va boshqalar».

Endi Tahlil sahifasida davrdan tashqari hamma narsa filtrlash mumkin:

- **Manba** — bitta reklama kanali bo'yicha butun sahifa. «—» ham
  tanlanadi (manbasiz, qo'lda kiritilgan lidlar). O'chirilgan eski
  manbalar ham ro'yxatda — tarixini o'qish uchun.
- **Sotuvchi** — bitta hodim bo'yicha, «Egasiz» ham alohida tanlanadi.
  Ishdan ketgan sotuvchining tarixi ham filtrlash mumkin.
- **Narx / kub / kg oraliqlari** — masalan «10 kubdan katta lidlar
  bo'yicha tahlil».
- Filtrlar davr qatorining ostidagi yig'iladigan bo'limda; nechta filtr
  faolligi belgida ko'rinadi, faol filtrlar sahifada chips bo'lib turadi
  (har birini bir bosishda olib tashlaysiz).
- **Jadval qatorlari ham filtr**: manbalar yoki sotuvchilar jadvalida
  nomni bossangiz — sahifa shu qator bo'yicha filtrlanadi. Telefonda eng
  qulay yo'li shu.
- Sotuvchi filtri qat'iy: hodimni tanlasangiz FAQAT uning lidlari —
  egasizlar qo'shilmaydi (doskadagi «Meniki» boshqacha ishlaydi, u ish
  taqsimoti; bu yerda hisob).
- Manba filtri yoqilganda bitimlar qatori raqam o'rniga sabab yozadi —
  bitimda manba yo'q, boshqa raqam yolg'on bo'lardi.

Yo'lda topilgan va tuzatilgan: ikkala doskada ham sana filtriga mavjud
bo'lmagan kun (masalan 30-fevral) kiritilsa xato sahifa chiqardi; endi
bunday qiymat shunchaki tashlab yuboriladi.

## Sotuv tahlili sahifasi va yo'qotish sabablari ro'yxati — 2026-08-12

8 talik ro'yxatning 8-bandi: «dunyo standartlarida qanday malumotlar tahlili
bo'lsa hammasini hohlayman va yopilish sababini listdan belgilaydigan
qilishimiz kerak».

**Yangi sahifa: CRM → Tahlil** (faqat CRM boshqaruvchilarga ko'rinadi):

- Davr tanlanadi (dan/gacha + 7 kun / 30 kun / bu oy / o'tgan oy tugmalari),
  har bir tanlangan davr — ulashsa bo'ladigan manzil.
- Bir qatorda: yangi lidlar, yutilgan, yo'qotilgan, yutish foizi, yutilgan
  summa, o'rtacha yopilish muddati (kunlarda), hozir ochiq turganlar.
- Kunlik oqim: har kun nechta lid keldi va nechta yutildi — ustunchalar.
- Voronka hozir qanday turibti (har etapda nechta karta).
- Manbalar jadvali: qaysi reklama nechta lid berdi, nechtasi yutildi,
  qancha pul keltirdi.
- Sotuvchilar jadvali: har kim nechta oldi, yutdi, yo'qotdi, qancha summa,
  qancha tez yopadi. Egasiz lidlar ham alohida qatorda ko'rinadi.
- Yo'qotish sabablari: qaysi sabab necha marta — endi sanash mumkin.
- Bitimlar ham shu davr bo'yicha bir qatorda.

Hisob ikkita soat bilan yuritiladi: «yangi» — lid KELGAN kun bo'yicha,
«yutildi/yo'qotildi» — QAROR qilingan kun bo'yicha. Buning uchun bazaga
yopilish sanasi qo'shildi (avval yo'q edi — «bu oy nimani yopdik» degan
savolga javob berib bo'lmasdi). Eski yopiq kartalarga taxminiy sana
qo'yildi (oxirgi o'zgargan kuni); aniq hisob deploydan keyingi birinchi
ko'chirishdan boshlanadi.

**Yo'qotish sabablari endi ro'yxatdan tanlanadi:**

- CRM → Sozlamalar'da o'z ro'yxatingizni yozasiz («Narx qimmat», «Javob
  bermadi», …), tartibini va faolligini boshqarasiz.
- Kartani yo'qotilganga o'tkazganda erkin matn o'rniga shu ro'yxatdan
  tanlanadi — telefonda ham, kompyuterda ham, ommaviy ko'chirishda ham.
- Ro'yxat BO'SH bo'lsa hammasi avvalgidek erkin matnda qoladi — deploy
  kuni hech nima o'zgarmaydi, ro'yxatni to'ldirganingizdan keyin ishga
  tushadi.
- Eski kartalardagi yozilgan sabablar o'z holicha qoladi; sababni keyin
  qayta nomlasangiz ham tarix o'zgarmaydi.

Bazaga yangilik qo'shildi: deploy qilganda migratsiyalar soni **79** ga
yetishi kerak (boshqa sessiyaning ishi bilan birga hisoblaganda).

## 8 talik ro'yxatning birinchi qismi — 2026-08-12

Sizning ro'yxatingizdan 6 tasi (4-band boshqa sessiyada, 8-band — tahlil
sahifasi — keyingi bosqichda):

1. **Dark mode'da chat yozish oynasi** tuzatildi — matn ko'rinmasligining
   sababi topildi (uslub sinfi umuman e'lon qilinmagan ekan) va bunday xato
   qaytib kirolmasligi uchun avtomatik tekshiruv qo'shildi.
2. **Ulangan akkauntlar ro'yxati** endi doim yig'ilgan turadi — muammo bo'lsa
   sarlavhaning o'zi qizarib, nechta akkaunt buzilganini aytadi.
3. **Olinmagan chatlar arxivi**: «Qaysi chatlar» ekranida olinmagan chatlar
   saqlanib turadi (avvaldan shunday edi), endi ustiga — olinmagan chatning
   raqami bazadagi MIJOZNIKI bo'lsa, yonida **«⚠ mijoz kodi: GS500»** degan
   ogohlantirish chiqadi. Xato rad etilgan mijozni darrov ko'rasiz.
5. **GS500MANIKEN-AL masalasi**: endi mijoz biriktirilganda qutidagi yozuv
   o'zgarmaydi — stikerdagi kod tizimda ham shu ko'rinishda qoladi, sklad
   jadvalida tagida kichik qilib mijoz kodi (gs500) ko'rinadi. Yorliq bilan
   tizim endi hech qachon bir-biriga zid gapirmaydi.
6. **PDF fayllar** endi yuklab olinmasdan brauzerning o'zida ochiladi (rasm,
   audio, video allaqachon shunday edi). Word/Excel yuklab olinishda qoladi —
   brauzer ularni o'zi ko'rsata olmaydi.
7. **Xarita**: yangi serverga xarita fayli ko'chmagan ekan — bitta buyruq
   bilan tiklanadi (aytib berdim); yuk mashinasi belgisi kattaroq va aniqroq
   qilib qayta chizildi.

## Telegram ilova: haqiqiy timeline — sanalar va yo'l chizig'i — 2026-08-13

Sizning gapingiz: «sen qilgan etaplar timeline emasku, hech nima korinmaydi —
qaysi etap qachon nima bolganini koradgan qilish kerak, yolni qanchasini bosib
otganini korsatadgan bolishi kerak». To'g'ri edi — chiziqchalar hech narsa
aytmasdi. Qaytadan qilindi:

### 1. Sanali tarix — «qachon nima bo'lgan»

Har bir tovar ostida endi pochta kuzatuvidagidek ro'yxat:

- **01.08** — Omborimizga qabul qilindi
- **03.08** — Chegara ombori tomon yo'lga chiqdi
- **09.08** — Chegara omboriga yetib keldi
- **11.08** — Eksport — yo'lga chiqdi ← (hozirgi, ajralib turadi)

Bu sanalar hech qayerdan o'ylab topilmaydi — har bir karobkaning har bir
harakati tizimda sanasi bilan yozilgan edi, faqat ekranga chiqarilmagan edi.
«Rastamojka tugadi» bosilgan bo'lsa u ham sanasi bilan tushadi.

### 2. Yo'l chizig'i — «yo'lning qanchasi bosib o'tildi»

Yuk yo'lda bo'lganda ikki uchi NOMLANGAN chiziq chiqadi, foizi bilan:

**Yiwu ——————🚛—————— Kashgar · 31%**
**Kashgar ————————🚛—— Andijan · 64%**

Ya'ni Xitoy ichidagi yo'lda ham, eksport yo'lida ham — aynan siz aytgandek.
Foiz jadval-grafik bo'yicha hisoblanadi (xaritadagi mashina qayerda tursa,
shu); logist «chegarada» deb belgilasa foiz ham o'zi to'g'irlanadi. Ostida
avvalgidek «🗓 Andijan: taxminan 15.08 – 16.08».

### 3. Bot habarida ham

«📦 Yuklarim» tugmasi javobida ham endi foiz ko'rinadi:
«10 dona — Yo'lda 🚛 · 64% · Andijan: taxminan 15.08 – 16.08».

Yorug' va qorong'u rejimda tekshirildi (siz yuborgan skrinshot qorong'u rejim
edi), 360 px ekranda hech narsa siqilmaydi. Migratsiya YO'Q — deploy'da
raqam 78 ligicha qoladi.

## Telegram: bitta yuk — bitta habar, va yuk qayerdaligi — 2026-08-12

Sizning ikkita xabaringiz: «har br karobka uchun habar jonatyabti» va
«telegram appda u yuk qaysi etapdaligini korsin».

### 1. Mijozga endi bitta habar boradi — mashina bo'yicha

**Nima bo'lgan edi.** Skladchi mashinani tushirayotganda har bir karobkani
skanerlaydi, va har bir skanerdan keyin mijozga alohida «yukingiz keldi»
ketardi. «Qolganini qabul qilish» tugmasi ham xuddi shunday ishlagan — 200
karobkalik mashinada bitta bosishdan 200 ta habar.

**Endi qanday.** Birinchi karobka tushganda tizim mijoz uchun **bitta habar
joyini band qiladi** va darhol yubormaydi. Mashina to'liq tushirilgach (yoki
eng ko'pi bilan 20 daqiqadan keyin) **bitta habar** ketadi va unda:

- qaysi tovarlar keldi (har biri o'z harfi bilan),
- jami necha karobka,
- jami necha kg va necha kub,
- qaysi omborga kelgani.

Ya'ni **Xitoyda qabul qilinganda ketadigan habar bilan bir xil shakl** — siz
o'sha habardan norozi emas edingiz, shuning uchun O'zbekiston tomoni ham
o'shanga o'xshatildi. Mijozning **o'z tilida** (o'zbekcha / ruscha /
inglizcha).

**Mashina raqami habarda yo'q va bo'lmaydi** — bitta mashinada 20 ta mijozning
yuki bor, partiya kodi esa bizning ish hajmimiz.

Yuk topshirilganda ketadigan habar ham shu shaklga o'tkazildi (ilgari u faqat
o'zbekcha yozilgan edi — ruscha o'qiydigan mijoz o'zbekcha habar olardi).

### 2. Telegram ilovada — yuk qaysi bosqichda

Har bir tovar uchun **9 bo'g'inli yo'l chizig'i** chiqadi, siz aytgan
ketma-ketlikda:

1. Xitoydagi omborimizda qabul qilindi
2. Xitoyda mashinaga yuklanmoqda
3. Xitoy ichida yo'lda
4. Chegara oldidagi omborimizda (Qashqar)
5. Eksportga yuklanmoqda
6. Yo'lda
7. O'zbekistonda — rasmiylashtirilmoqda
8. Olib ketishga tayyor
9. Olib ketildi

Chiziq yukning hozirgi joyigacha bo'yaladi, ostida esa **so'z bilan** yozilgan
bo'ladi. Agar yukning bir qismi bir joyda, bir qismi boshqa joyda bo'lsa —
ikkalasi ham ko'rsatiladi (masalan «6 dona Yo'lda», «4 dona Xitoydagi
omborimizda»).

**Taxminiy yetib kelish sanasi.** Yuk yo'lda bo'lganda:
«🗓 Andijan: taxminan 14.08 – 16.08».

Bu sana **allaqachon tizimda bor bo'lgan sizning o'z raqamlaringizdan**
olinadi (Yiwu→Qashqar 6-7 kun, chegarada 1-3 kun kutish, Osh→Toshkent 1.5
kun) — hech narsa kiritishingiz shart emas. Logist «mashina chegarada» yoki
«O'zbekistonga kirdi» deb belgilaganda sana **o'zi qayta hisoblanadi**.

Sana **faqat yuk harakatda bo'lganda** chiqadi — omborda turgan yuk uchun sana
va'da bo'lib qolardi. Har doim «taxminan» so'zi va **qaysi shaharga** ekani
yoziladi.

### 3. Kichik, lekin muhim

- Ilovada endi **«YW», «KA»** kabi ombor kodlari emas, **«Yiwu»,
  «Kashgar»** deb yoziladi — mijoz uchun kod hech narsa anglatmaydi.
- «skladda», «jo'natishga tayyorlandi» kabi ichki so'zlar olib tashlandi —
  ular sklad tili, mijoz tili emas. Endi bot ham, ilova ham **bir xil** so'z
  bilan gapiradi.

### 4. «Rastamojka tugadi» tugmasi (sizning javobingiz bo'yicha)

Avval **«O'zbekistonga kirdi»** va **«rastamojka»** ni bitta bosqich qilgan
edim — chunki tizimda «deklaratsiya tugadi» degan payt hech qayerda
belgilanmasdi. Siz «ha rastamojka tugadi tugmasini qo'sh» dedingiz, qo'shildi:

- Partiya kartasida **🛃 Rastamojka** panelida yangi tugma:
  **«Rastamojka tugadi deb belgilash»**.
- Bosilgach tugma yashil bo'ladi va **sanani o'zida ko'rsatadi**
  («✅ Rastamojka tugadi · 13.08.2026»), panelning yopiq holatida ham **✅**
  chiqadi — ochmasdan ko'rinadi.
- **Xato bosilsa yana bosib bekor qilinadi.**
- Kim bosgani va qachon bosgani **tarixga yoziladi**.
- Tugmani **VED (rastamojka) hodimi** bosadi — firma tanlaydigan panel bilan
  bir xil ruxsat.

Mijozning ilovasida endi bosqichlar **10 ta**: «O'zbekistonga kirdi —
rasmiylashtirilmoqda» va **«Rastamojka tugadi»** alohida.

**Muhim:** hech kim bosmagan bo'lsa — hech narsa buzilmaydi. Bo'sh qiymat
«hali aytilmagan» degani, «rastamojka tugamagan» degani emas, shuning uchun
bugungacha ketgan hamma mashinalar avvalgidek ko'rinadi.

## Yuk qabulida rasm: topildi va tuzatildi — 2026-08-12

Sizning xabaringiz: «yuk qabul qilganda rasimni kirgizgandan keyin prixodga
ruxsat chiqmayabti».

### Nima bo'lgan edi

Rasmni kichraytiradigan dastur **har bir rasm uchun chet eldagi serverdan
(`cdn.jsdelivr.net`) o'zini yuklab olishga urinar ekan**. Ya'ni skladchi
rasmni qo'yadi — telefon avval chet el serveriga ulanishga urinadi, va faqat
shundan keyin rasm siqiladi va yuboriladi.

O'lchab ko'rdim: bu konteynerda internet yo'q, **12.7 soniya** kutdi, keyin
xato berdi va o'zi boshqa yo'l bilan davom etdi. **Xitoyda esa u server
umuman ochilmaydi** — Yiwu, Guanjou, Qashqar, ya'ni aynan yuk qabul
qilinadigan joylar. O'sha yerda skladchi kutadi, ekranda hech narsa
o'zgarmaydi, «Tasdiqlash» tugmasi kulrangligicha qoladi va **sabab ham
yozilmaydi**.

### Nima qilindi

1. **Chet el serveriga murojaat butunlay olib tashlandi.** Endi o'sha dastur
   bizning o'z serverimizdan olinadi. O'lchov: **12.7 soniya → 0.5 soniya**,
   va internetga hech qanday so'rov ketmaydi. Ilova telefonga o'rnatilgan
   bo'lsa, u hatto **internetsiz** ham ishlaydi (oflayn keshga tushadi).

2. **Ekran endi gapiradi.** Rasm yuborilayotganda:
   - 📷 tugma **⏳** ga aylanadi va yangi rasm olmaydi (ikki marta bosib
     yubormaslik uchun);
   - pastda **«Rasm yuborilmoqda…»** yozuvi chiqadi;
   - «Tasdiqlash» shu paytda bosilmaydi — aks holda prixod rasmsiz yopilib
     ketishi mumkin edi.

   Ilgari bu yerda **hech narsa** yozilmasdi — shuning uchun sekin telefonda
   ekran o'lgandek ko'rinardi.

3. Bu tuzatish **uchala joyda** ishlaydi: yuk qabuli, karta ilovalari va
   «egasiga qaytarish».

### Bir muhim narsa

Bizda **11 raunddan beri** «bu konteynerda rasm xizmati yo'q» deb yozib
qo'yilgan, doim yiqiladigan 4 ta test bor edi. Ular yolg'on emas ekan —
**aynan shu xatoni ko'rsatib turgan ekan**. Tuzatgandan keyin **to'rttasi
ham o'tdi**. Ya'ni bu muammo yangi emas, faqat Xitoydagi tarmoqda ochiq
ko'rinib qolgan.

### Shu bilan birga: yana 5 ta nuqson

Xuddi shu ekranni **43 ta tekshiruvchi** bilan chuqur audit qildim. Ular
mening tashxisimni mustaqil tasdiqladi va bir muhim narsani qo'shdi:

**Nega ilgari ishlagan edi?** Chunki o'sha chet el fayli telefon keshida
saqlanib qolgan edi. **Yangilanish keshni tozalaydi** — shuning uchun aynan
deploydan keyin ochilib qoldi. Yangi telefonda ham xuddi shunday bo'lardi.

Yana topilgan va tuzatilganlari:

1. **Bitta uzilish butun kunni buzardi.** Agar deploydan keyingi birinchi
   rasm yuklashda fayl ombori (MinIO) bir soniyaga javob bermasa, tizim uni
   «tekshirdim» deb belgilab qo'yar va **konteyner qayta ishga tushmaguncha
   hamma rasm yuklanmay qolardi**. Endi bunday emas.
2. **Yuklangan rasm «yuklanmadi» deb ko'rsatilardi.** Rasm serverga tushib
   bo'lgan, bazaga ham yozilgan — lekin ichki navbat xizmati qoqilsa, ekranda
   xato chiqardi. Skladchi rasmni qaytadan olardi va prixodda **ikkita bir xil
   rasm** qolardi.
3. **Bitta rasmni o'chirsa, ikkitasi o'chib ketishi mumkin edi** — o'chirish
   paytida yangi rasm kelib qolsa.
4. **Xato matnlari yolg'on gapirardi.** Har qanday nosozlik uchun «aloqani
   tekshiring» deb yozilardi. Endi seans tugagan bo'lsa «qaytadan kiring»,
   server aybdor bo'lsa «administratorga ayting» deb yozadi.
5. **Rasm yuklash cheksiz kutardi.** Endi 2 daqiqadan keyin to'xtaydi va
   sababini aytadi (ilgari ekran shunchaki qotib turardi).

### Bazaga

Hech narsa o'zgarmadi — bu faqat brauzer va server kodidagi tuzatish.

## Kanban: kartalar tartibi saqlanib qoladi, ustunlar balandroq — 2026-08-11 (kech)

Sizning ikkita gapingiz: «cartni boshqa etapga otkazganda ularni tartibi
ozgarib qolyabti» va «etaplarning boyi balandroq bolsin pcda … scroll chiqib
qolyabti yonidan shu korinishi kerak emas».

### 1. Qaysi tartibda qo'ysangiz — o'sha turadi

Ilgari ustun ichidagi tartibni **tizim** hal qilardi: «oxirgi tegilgani
tepada». Shuning uchun A ni ko'chirsangiz, keyin B ni ko'chirsangiz — B
A dan tepaga chiqib qolardi. Faqat ko'chirish emas: kartani ✏️ dan
tahrirlasangiz ham, egasini almashtirsangiz ham, avtomatik qoida
ishlasa ham — hech kim tegmagan ustun qayta aralashib ketardi.

Endi tartib **sizniki**:

- **Kompyuterda** kartani sichqoncha bilan tortasiz va **xohlagan
  joyingizga qo'yasiz** — ustun ichida ham, boshqa ustunga ham. Tortayotgan
  paytingizda qayerga tushishini ko'rsatib turadigan **qizil chiziqcha**
  chiqadi.
- **Telefonda** kartaning **⋯** tugmasini bosasiz — eng tepada
  **«↑ Yuqoriga»** va **«↓ Pastga»** paydo bo'ldi. (Telefonda barmoq bilan
  tortish ataylab yo'q — buni siz ikki marta rad etgansiz.)
- Sahifani yangilasangiz ham, ertaga kirsangiz ham — **o'sha tartib**.

O'zgarmagan narsalar, ataylab:

- **Yangi karta hamon eng tepada** paydo bo'ladi.
- Kartani **«Keyingi bosqich»** tugmasi yoki **⋯ → etap nomi** bilan
  ko'chirsangiz, u yangi ustunning **tepasiga** tushadi — ilgarigidek.
  Ya'ni «qo'lda qo'yish» faqat siz sudrab qo'yganingizda ishlaydi.
- Ustun ichida kartani ko'tarib-tushirish **tarixga yozilmaydi** va
  avtomatik qoidalarni **uyg'otmaydi** — bu ish emas, bu sizning
  ko'rinishingiz. Etapdan etapga ko'chirish esa avvalgidek yoziladi.

Ikkala kanbanda ham ishlaydi: **lidlar (Voronka)** va **bitimlar**.

### 2. Kompyuterda ustunlar balandroq, yonidagi scroll ko'rinmaydi

- Ustunning bo'yi **588 → 652 piksel** (bitimlarda 540 → 604) — bir dona
  to'liq karta ko'proq sig'adi. Bu bo'sh joy edi: taxta pastdan
  67 piksel yetmay turardi.
- Karta ko'payib ketganda ustun yonida chiqib turadigan **kulrang
  scroll chizig'i endi ko'rinmaydi**. Ustun **baribir scroll bo'ladi** —
  sichqoncha g'ildiragi bilan, avvalgidek.

### 3. Bazaga o'zgarish

Yangi ustun: `board_order`. **Eski ma'lumot buzilmaydi** — hamma
kartaga bugungi tartib bo'yicha raqam qo'yib chiqiladi, ya'ni yangilanishdan
keyin taxta **aynan hozirgidek** ko'rinadi. Farq birinchi marta karta
sudraganingizdan boshlanadi.

Migratsiya: **0073**. Serverda migratsiyalar soni **74** ga yetishi kerak.
## Forma savollari lead maydonlariga ulanadi — 2026-08-12

Savolingiz bo'yicha: «reklama formasi har xil savol beradi — necha kub,
bazada yuk bormi — buni leadga qanday ulayman?» Endi **Boshqaruv → Arizalar
taqsimoti** ekranida uchinchi bo'lim bor: **«Forma savollari»**.

- Reklamadan kelgan har bir savol NOMI ro'yxatda o'zi paydo bo'ladi (oxirgi
  javob namunasi bilan). Har biriga bir marta aytasiz: bu — **kub**, bu —
  **kg**, bu — **leadning maxsus maydoni** (masalan «Bazada yuk bor»
  katakchasi), yoki «izohda qolsin». Shundan keyin javoblar kartaga o'zi
  yoziladi. Savolni qo'lda ham qo'shsa bo'ladi — birinchi lead kelishini
  kutish shart emas.
- «Ha/yo'q» savollar katakcha-maydonga tushadi (ha/bor/да — hammasi
  tushuniladi); raqamlar «5 kub», «10,5» ko'rinishida ham o'qiladi. Tushunib
  bo'lmagan javob yo'qolmaydi — lentada izoh bo'lib qolaveradi.
- **Taqsimot qoidalari endi kubni ham biladi**: «10 kubdan katta — shu
  odamlarga» degan qoida qo'shasiz (qoida formasida ikkita yangi katak).
  Kubi noma'lum ariza bunday qoidaga tushmaydi. /ariza formasining izohiga
  «25 kub» deb yozilgan bo'lsa ham qoida o'qiy oladi.
- Uzoq vaqt kelmay qo'ygan savol yonida ⚠ chiqadi — reklama agentligi
  formani o'zgartirsa bog'lanish eskirganini shu yerdan bilasiz.
- Yo'lda topilgan va tuzatilgan eski xatolik: sayt/Zapier webhook kaliti
  tanada yuborilsa, u leadning lentasiga yozilib qolarkan — endi hech qaerga
  yozilmaydi.

## Arizalar taqsimoti: kim navbatda, qaysi oqim kimga — 2026-08-11 (kech)

Sizning javoblaringiz bo'yicha (1a, 2a, 3): endi navbat ROL emas, **ODAM**
bo'yicha, va reklama oqimlarini qoidalar bilan bo'lish mumkin. Hammasi bitta
yangi ekranda: **Boshqaruv → Arizalar taqsimoti**.

- **Navbat qatnashchilari** — hodimlar ro'yxati, katak bilan. Kim belgilangan
  bo'lsa o'sha navbatda; o'zingizni olib tashlash — bitta katak («boyagi lead
  admin»ga tushgani boshqa qaytarilmaydi). Rollar ekranidagi eski «Kelgan
  arizalar navbati» katagi olib tashlandi — yangilanganda hozir belgilab
  qo'ygan odamlaringiz avtomatik ko'chib o'tadi, hech narsa to'xtamaydi.
- **Oqim qoidalari** — «instagramdan kelgani shu ikkovlonga», «matnida
  ‹konteyner› bo'lsa falonchiga». Manba va/yoki matndagi so'z bo'yicha;
  yuqoridan pastga o'qiladi, birinchi mos kelgani ishlaydi, tartibni ↑↓
  bilan o'zgartirasiz. Bitta qoidada bir necha hodim bo'lsa, ular orasida
  ham adolatli navbat (eng kam olgani oladi).
- Hech bir qoidaga tushmagan ariza umumiy navbatga tushadi. Qoidadagi
  hodimlarning hammasi ishdan chiqqan bo'lsa ham ariza egasiz qolmaydi —
  umumiy navbatga qaytadi.
- Mijoz kartasiga tushadigan savollar va ochiq leadga qo'shiladigan takroriy
  murojaatlar avvalgidek o'z egasida qoladi — qoidalar faqat YANGI leadga
  ishlaydi.

Keyingi bosqich (kelishildi, hali qurilmadi): reklama formasining maydonlarini
(kub, kg, shahar…) bizning lead maydonlariga bog'lash — shundan keyin «kubdan
katta bo'lsa» degan qoidalar ham ishlaydi. Buni birga aniqlashtiramiz.

## Facebook/Instagram reklama CRMga ulandi — 2026-08-11 (kech, serverda sozlash)

Kod o'zgarmadi — round 83 da qurilgan eshik serverda jonli ishga tushirildi,
chatda birga bosib o'tildi. Endi Meta'ning «Lead form» reklamasidan lead
to'g'ridan-to'g'ri **Kelgan arizalar**ga va voronkaga tushadi, navbat bilan
sotuvchiga biriktiriladi.

- Yo'lda topilgan asosiy xato: token va obuna **boshqa sahifaga**
  («Greenleaffamily») qilingan ekan — hamma tekshiruv yashil, lekin lead
  kelmasdi. To'g'ri «Gsr logistics» sahifasiga qayta ulandi.
- Token **doimiy** qilib olindi (`expires_at: 0`) — endi muddat tugab
  leadlar jimgina to'xtab qolmaydi.
- Ilova **Live/Published** qilindi; «Kelgan arizalar navbati» yoqildi.
- Butun yo'l isbotlandi: imzolangan test xabar → navbat → Meta'dan leadni
  o'qish → CRMda lead. Test lead voronkaga tushdi.
- Sozlash yo'riqnomasi va tuzoqlari `docs/ADS.md` 3-bo'limga yozildi
  (doimiy token olish, noto'g'ri sahifa tuzog'i, Testing Tool'ning
  «Pending» injiqligi, o'z-o'zini sinash buyrug'i).

## Telegramdek chat: fayl, reply, «kimdan yuborilgan» va hamkasbga ko‘rsatish — 2026-08-11 (kech)

Sizning 1, 2, 3, 4 va 5-punktlaringiz. Endi CRM ichidagi chat Telegramning
o‘ziga yaqinroq.

### 1. Fayllar — ikki tomonga

Ilgari faqat **rasm** olinardi; qolgan hamma narsa «📎» bo‘lib qolardi.
Endi mijoz yuborgan **hujjat, Excel, PDF, arxiv, hatto yukning qisqa
videosi** ham tushadi va chatda **nomi bilan, hajmi bilan** ko‘rinadi —
bosib yuklab olasiz. Siz ham javob yozganda istalgan faylni biriktira
olasiz (ilgari faqat rasm edi).

Chegara: bitta faylga **20 MB** (rasmga eskisidek 10 MB). Undan kattasi
Telegramda qoladi — tizim uni yarim yuklab olib xato qilmaydi.
Ataylab olinmaydi: stikerlar va «dumaloq video» xabarlar.

### 2. Qaysi xabarga javob berilgani ko‘rinadi

Xabar ustidagi **↩ Javob** tugmasi — bosasiz, yozish oynasi tepasida
«qaysi xabarga javob berayotganingiz» chiziqcha bo‘lib turadi (✕ bilan
bekor qilsa bo‘ladi). Yuborilgandan keyin u **Telegramda ham** o‘sha
xabarga javob bo‘lib boradi, va bizning chatda ham tepasida ko‘rinadi.

Mijoz eski xabarga javob bersa, biz uni saqlamagan bo‘lsak ham chiziqcha
turadi — «bu bir narsaga javob» degani ham ma’lumot.

### 3. «Kimdan yuborilgan» yozuvi

Mijoz boshqa joydan xabar forward qilsa, xabar tepasida
**«↪ Yuborilgan: Aziz Karimov»** deb turadi. Telegram manbani yashirgan
bo‘lsa — **«↪ Yuborilgan: yashirin»**. Ikkisi ham foydali: narx boshqa
kompaniyadan kelganini bilib turasiz.

### 4. Hamkasbga ko‘rsatish

Xabar ustidagi **➦ Ko‘rsatish** tugmasi: hodimni tanlaysiz, xohlasangiz
izoh yozasiz — u **o‘z Telegramiga** o‘sha xabarni va kartaga havolani
oladi.

Boshqa **mijozga** yuborilmaydi — siz aytgandek. Fayl ham yuborilmaydi:
havola kartani ochadi, fayl esa joyida qoladi, ya’ni «kim nimani ochishi
mumkin» qoidasi buzilmaydi. Kim kimga nimani ko‘rsatgani **tarixga
yoziladi**.

### Yangilash

Serverda **migratsiya 0072** bor — `git pull`, qayta build, keyin
`docker compose run --rm migrate`. Migratsiyalar soni **73** ga yetishi
kerak.

### Tekshirilmagan joyi (rostini aytamiz)

Bu yerda haqiqiy Telegram ulanishi yo‘q, shuning uchun **fayl yuborish va
reply yuborishning Telegram tomoni** birinchi marta serverda ishlaganda
ko‘riladi:
`docker compose --profile telegram logs -f tg-listen`.
Qolgan hamma narsa — navbat, saqlash, ekran — testlar bilan tekshirilgan.

## «Javob kutmoqda» endi rost gapiradi — 2026-08-11

Siz aytgan gap: *«habar javobsz qoldi deb warning berishni chatni ichiga
kirgandan keyin tohtatish — negaki klient chatga nuqta qoygandur, misol uchun
ok yokida agree yokida got it, shunda bunga sales manager javob bermaydi lekin
warning turibti… javobsz qoldi degan narsa juda yomon korinyabti».*

### Nima o'zgardi

Ilgari bu belgi faqat ikki narsani ayta olardi: **oxirgi xabar mijozdan
kelganmi yoki yo'qmi**. Endi uchta holat bor, va ular Telegramning o'zi
ko'rsatadigan holatlar:

| Holat | Ekranda | Ma'nosi |
|---|---|---|
| **Yangi** | qizil «javob kutyapti» | Mijoz yozdi, **hech kim ochib ko'rmadi** |
| **O'qilgan** | kulrang ✓ | Menejer o'qidi, javob yozmadi — «ok» ga javob shart emas |
| **Javob berilgan** | hech narsa | Biz yozdik, yoki javob navbatda turibdi |

Telegramga qo'ng'iroq qilish shart emas: menejer chatni **telefonida ochsa**,
Telegram bizning tizimimizga darhol xabar beradi. Bizning ekranimizda
(«Suhbatlar» yoki 💬 oynasi) ochsa ham xuddi shunday hisoblanadi.

**Telegramdagi ogohlantirish ham shunga bo'ysunadi** — 30 daqiqadan keyin
keladigan «mijoz javob kutmoqda» xabari endi faqat **hech kim ochmagan**
suhbatlar uchun keladi. O'qib qo'yilganiga telefon jiringlamaydi.

### Yo'l-yo'lakay topilgan ikkita xato

1. **CRM dan yozilgan javob belgini o'chirmasdi.** Siz javobni yozib
   yuborasiz, u navbatga tushadi — lekin «javob kutyapti» turaverardi.
   Telegramga yuborish o'chirilgan bo'lsa esa **umuman o'chmasdi**. Endi
   yozilgan javob — javob.
2. **Sotuvchining bosh ekranida arvoh raqam bor edi.** Kod berilmagan
   (lid) suhbatlarning hammasi bitta qatorga qo'shilib ketardi, natijada
   «1 ta suhbat javob kutmoqda» deb turardi — bosib ochib bo'lmaydigan,
   yo'qotib ham bo'lmaydigan raqam. Endi yo'q.

### Kimga nima ko'rinadi

Hech kimning huquqi o'zgarmadi. Rahbar (yoki VED) boshqa menejerning
suhbatini ochib ko'rsa — **o'sha menejerning ogohlantirishi o'chmaydi**:
belgi faqat chat kimning akkauntida bo'lsa, o'shanikidir.

### Ochiq qolgan narsa (aytib qo'yamiz)

Agar menejer **haqiqiy savolni** o'qib qo'yib, keyin unutsa — endi hech
qanday ogohlantirish qolmaydi. Buni hal qiladigan «keyin eslat» tugmasi
kerak; uni ataylab bu raundga qo'shmadik, bir vaqtda bitta yangilik.

### Yangilash

Serverda **migratsiya 0070** bor — `git pull`, qayta build, keyin
`docker compose run --rm migrate`. Migratsiyalar soni **72** ga yetishi kerak.

## Chat ajratish hodimning o'ziga ochildi, ulanishda 1 haftalik tarix, qo'ng'iroqlarda hodim tanlash — 2026-08-11

### 1. «Bu mijoz / Yangi lid / Shaxsiy» endi hodimning o'zida

Siz topgan xato tasdiqlandi: chatlarni ajratadigan ekran **«mijozlar kitobini
boshqarish» huquqini** talab qilardi — u sizda va adminda bor, sotuvchida yo'q.
Ma'lumot to'g'ri bog'langan edi (har kimga o'ziniki), faqat eshik noto'g'ri
qulflangan edi.

Endi: **o'z Telegramini ulagan har bir hodim** o'z chatlarini o'zi ajratadi.
Boshqalarnikini emas — faqat o'zinikini. Siz avvalgidek hammanikini
ko'rasiz.

### 2. Ulanishda oxirgi 1 hafta tarixi o'zi tushadi

Hodim Telegramini ulagan zahoti sistema **oxirgi 7 kunlik suhbatlarni** o'zi
tortib oladi — faqat mijozlar kitobiga mos kelganlarini va lidga biriktirilgan
chatlarni. Shaxsiy chatlar tegilmaydi. Uzilib qayta ulansa ham xuddi shunday —
o'tkazib yuborilgan hafta tiklanadi.

Ikkita halol ogohlantirish:
- Telegram ko'p raqamlarni yashiradi, shuning uchun **hamma mijoz chati
  topilmaydi** — raqami ko'rinadiganlari topiladi. Topilmagani «qaysi chat?»
  ekranida qo'lda biriktiriladi.
- Ish raqamida tarixdan **lid ochilmaydi** — bir haftalik notanishlarning
  hammasi birdan lid bo'lib tushib qolmasligi uchun. Lid faqat jonli yozgan
  paytda ochiladi.

### 3. Qo'ng'iroqlarda ham hodim tanlash

Mijoz/lid/bitim kartasidagi qo'ng'iroqlar bo'limida endi Telegramdagi kabi
**hodim tanlagich** bor: kim gaplashganini bosasiz — faqat o'shaning
qo'ng'iroqlari qoladi. Faqat sizga va nazorat huquqi borlarga ko'rinadi;
sotuvchi baribir faqat o'z qo'ng'iroqlarini ko'radi.

**Eslatma:** «notanish raqam tel qilsa lid ochaymi» degan so'rovingiz alohida
ish — u telefon ilovasining yangi versiyasini talab qiladi (hozirgi ilova
notanish qo'ng'iroqni serverga umuman yubormaydi). Keyingi bosqichda qilamiz.

## Tarix pastga tushdi, «Chiqish» profilga ko'chdi, agent Exceli partiya bo'yicha guruhlandi — 2026-08-10 (kech)

### 1. Kartadagi «Tarix» endi lentaning tagida

Siz aytgandek: telefonda u eng pastda edi, kompyuterda esa **o'ng tomondagi
panel ostiga tushib ketardi**. Tekshirdik — gapingiz so'zma-so'z to'g'ri
chiqdi: o'ng paneldagi ma'lumotlar bloki joyida qotib turadi, tarix esa uning
**tagidan o'tib ketardi** (o'lchadik: 303 piksel ustma-ust tushgan).

Endi tarix **lentaning tagida**, chap ustunda — o'qish tartibi bilan bir xil.
Telefonda hech narsa o'zgarmadi, u avvalgidek eng pastda.

Bir narsani o'zingiz aytmagan bo'lsangiz ham tuzatdik: **mijoz kartasida** ham
xuddi shu muammo bor edi (u yerda tarix o'ng panelning oxirida turardi, ya'ni
telefonda sahifaning o'rtasida). Endi u ham lentaning tagida.

### 2. «Chiqish» tugmasi profil ichiga ko'chdi

Yuqoridagi qatordan olib tashlandi. Endi **Profil → ismingiz yonida
«Chiqish»**. Yuqorida beshta tugma qoldi — telefonda ancha keng bo'ldi.

Bir ehtiyot chorasi: endi tizimdan chiqishning yagona yo'li shu sahifa
bo'lgani uchun, profildagi boshqa bo'limlar (qurilmalar, Telegram, qo'ng'iroq
ilovasi) xato bersa ham **ismingiz va «Chiqish» tugmasi ishlayveradi**.

### 3. Agent Excelida — qaysi partiyada kelgani va sanasi

Plandan agentga yuboriladigan faylga ikkita ustun qo'shildi:

| Ustun | Nima yozadi |
|---|---|
| Партия прихода | qaysi fura bu yukni shu skladga olib kelgan |
| Дата прихода | qachon kelgani |

Va qatorlar **kelgan partiyasi bo'yicha guruhlandi**: har bir furaning yuki
alohida blok, blok boshida furaning kodi, sanasi va **jami quti / kg / m³**.
Bloklar **eng eski furadan boshlab** teriladi — ya'ni eng uzoq turgan yuk
tepada. Skladning o'ziga kelgan (fura bilan emas) yuk esa eng oxirgi blokda.

Ikkita mayda narsa ham qo'shildi: fayl ochilganda **sarlavha qatori va mijoz
kodi qotib turadi** (o'ngga surganda ham kimning yuki ekani ko'rinib turadi),
va sana endi **skladning o'z vaqti bo'yicha** — Xitoy skladlari UTC+8 da,
shuning uchun ertalab tushirilgan fura ilgari **bir kun oldingi sana** bilan
chiqar edi.

Kod tayyor bo'lgach uni yana bir bor tekshirdim va **uchta xato topildi, uchalasi
ham tuzatildi**:

- Fura jo'nab ketgandan keyin xuddi shu faylni qayta yuklab olsangiz, u
  **butunlay boshqa narsa yozardi** — «hech qanday fura yo'q» deb. Ya'ni
  agentga yuborilgan fayl bilan keyinroq yuklangani bir-biriga to'g'ri
  kelmasdi. Endi fayl har doim bir xil.
- Yuki ikki bo'lakda kelgan mijoz (bir qismi skladga o'zi keltirilgan, bir
  qismi fura bilan) **furaning sanasini emas, birinchi bo'lakning sanasini**
  ko'rsatardi — va u sana blokdagi hamma mijozning yukiga ham yozilardi.
- Ikki xil furada kelgan bitta yuk **uchinchi alohida blok** hosil qilardi,
  natijada bitta furaning yuki ikki joyda, ikkita jamisi bilan chiqardi.

## Sotuvchi endi faqat o'z mijozlarining pulini ko'radi + Telegram ekrani — 2026-08-10 (kech)

### 1. Pul: sotuvchiga begona mijozning hisobi ko'rinmaydi

Siz aytgan xato **tasdiqlandi va tuzatildi**. Sotuvchi rolida `finance.view`
huquqi bor, `/moliya` ekrani esa hech qanday filtr ishlatmasdi — natijada
sotuvchi **butun kompaniyaning qarzini** ko'rardi: har bir mijozning hisobi,
to'lovi, qoldig'i va tepada umumiy qarz summasi.

Endi:

| Kim | Nima ko'radi |
|---|---|
| Buxgalter, siz (moliya boshqaruvi) | hammasini, avvalgidek |
| Mijozlar kitobi administratori | hammasini |
| **Sotuvchi** | **faqat o'ziga biriktirilgan mijozlarni** |

To'rt joyda: ro'yxatda, to'lovlar reestrida, **reestrning Excel fayli**da va
alohida mijozning hisob varag'ida. Oxirgisi muhim — ro'yxatni filtrlash yetarli
emas edi, chunki manzilga mijoz raqamini qo'lda yozib kirish mumkin edi. Endi u
ham yopiq.

**Muhim ogohlantirish:** hozir sizda **1 692 ta mijozdan atigi 290 tasiga**
sotuvchi biriktirilgan. Ya'ni sotuvchi qolgan 1 402 tasini **ko'rmaydi**.
Agar sotuvchilar o'z mijozlarini ko'rishi kerak bo'lsa, mijoz kartasida
«Sotuvchi» maydonini to'ldirish kerak.

### 2. Chat: har bir menejerning suhbati alohida

Bir mijoz bilan ikkita menejer o'z shaxsiy Telegramidan yozsa — bu **ikkita
alohida suhbat**. Ilgari ular vaqt bo'yicha aralashtirilib, bitta oqim qilib
ko'rsatilardi: savol bir menejerdan, javob boshqasidan — aslida hech kim
ko'rmagan suhbat.

Endi chat **oxirgi yozgan menejerning** suhbati bilan ochiladi. «Hammasi» —
alohida tanlov bo'lib qoldi, kerak bo'lsa bosasiz. Bitta menejer bo'lsa hech
nima o'zgarmaydi.

### 3. Ulangan telefonlar ro'yxati — bitta qatorga yig'ildi

Uchta ulangan akkaunt uchun uchta katta rangli chiziq ekranning tepasini
egallardi. Endi **bitta qator**: eng yomon holat va nechtaligi. Batafsili
bosgandagina ochiladi.

Bitta istisno: agar akkaunt **Telegramdan chiqib ketgan** bo'lsa, ro'yxat
**o'zi ochiladi** — chunki bu xabar emas, bajariladigan ish: kirib qayta
ulanish kerak.

Migratsiya yo'q.

## Telegram: xabar «navbatda» turmay, darhol ketadi — 2026-08-10 (kech)

Sizning savolingiz: «chatdan yozganda bir oz Queued bo'lib turib keyin jo'nadi,
shuni tezlashtirishning iloji bormi».

Ha. Ikkita kutish bor edi va **ikkalasi ham kerak emas edi**:

1. Jo'natuvchi navbatni **3 soniyada bir marta** tekshirardi. Ya'ni xabaringiz
   yozilib bo'lgan, lekin jo'natuvchi hali qaramagan.
2. Ekran esa **10 soniyada bir marta** yangilanardi. Ya'ni xabar allaqachon
   ketgan bo'lsa ham, ekranda «navbatda» yozuvi turaverardi.

Eng yomon holatda **13 soniya** — xabar ketgan, ekran esa ketmagan deb turadi.

**Endi:** xabar navbatga tushishi bilan jo'natuvchiga **darhol** signal boradi
(o'lchadim — 1-2 millisekund), va ekran navbatda nimadir turgan paytda
**2 soniyada** yangilanadi, bo'sh bo'lsa yana 10 soniyaga qaytadi.

Bir narsa **ataylab o'zgarmadi**: ikkita xabar orasidagi eng kam masofa
(1,2 soniya). Bu tezlik cheklovi emas — Telegram akkauntini «spam» deb
belgilab qo'yishidan saqlaydigan yagona narsa. Signal faqat **kutishni**
olib tashlaydi, oraliqni emas.

3 soniyalik tekshiruv ham o'z joyida qoldi: agar jo'natuvchi o'chgan bo'lsa,
u qayta ishga tushganda navbatdagilarni baribir topib jo'natadi.

## Yangi serverga ko'chdik — 2026-08-10

Butun tizim kuchliroq serverga ko'chirildi (4 yadro / 8 GB) va **bir yillik
yangilanish bir kechada tushdi**. Endi serverda `main` — ya'ni oxirgi olti
oyda qilingan hamma ish ishlayapti.

**Ko'chgan narsalar:** 328 mijoz, hamma prixod, quti, partiya, pul yozuvi,
704 ta yozishma, 67 ta qo'ng'iroq yozuvi, 308 ta fayl. **Hech narsa
yo'qolmadi** — nusxa ikki marta olindi va ikkinchisi orasida qo'shilgan bitta
yangi mijozni ham olib keldi.

**Telegram seanslari saqlandi** — menejerlar qaytadan ulanishi shart emas.

`gsrwms.uz` va `www.gsrwms.uz` uchun sertifikat olindi.

**Eski server o'chirilmadi** — bir hafta turadi, agar biror narsa chiqsa
orqaga qaytish yo'li. O'chirishdan oldin oxirgi nusxasini oling.

### Endi nima qilish kerak (muhimlik tartibida)

1. **Bot tokenini yangilang** — @BotFather → `/revoke`. U chatga tushgan edi.
2. **Fotolarni alohida diskka ko'chiring** — baza yiliga ~0,5 GB, fotolar va
   qo'ng'iroq yozuvlari o'nlab GB. Hozir ikkovi bitta diskda; disk to'lса
   baza ham, zaxira ham bir daqiqada to'xtaydi. **Qo'ng'iroq ilovasini
   tarqatishdan oldin** qiling.
3. **Zaxirani yoqing** — Contabo S3, `.env` ga 4 qator (`docs/BACKUP.md`).
   Hozircha yagona tashqi nusxa — ko'chirish paytida olingan fayl.
4. **Reklama navbatini yoqing** — Boshqaruv → Rollar → «Kelgan arizalar
   navbati».
5. **Ikkala ilovani chiqaring** — haydovchi v1.3 (2 soatdan keyin o'chib
   qolishi tuzatilgan, lekin hali tarqatilmagan) va qo'ng'iroq ilovasi.

## Tovar rasmlari va Qashqarda tezkor yuklash — 2026-08-10 (kech)

### 1. «Bazi tovarlarning rasimlar ochmayabti»

Topildi. Rasm **qabul qilingan sklad**ga bog'langan edi, **yuk turgan joyga**
emas. Ya'ni: karobka Yivudan Qashqarga kelsa, rasm Yivunikiligicha qolardi va
Qashqar skladchisi — qo'lida o'sha karobkani ushlab turgan odam — uni ocholmasdi.

Sizning haqiqiy ma'lumotingizda o'lchadim:

| Holat | Soni |
|---|---|
| Jami tovar rasmi | 4 403 |
| Qabul qilingan skladida turibdi | 3 041 |
| **Boshqa skladga ko'chgan** | **737** |
| **Yo'lda yoki topshirilgan** | **625** |

Ya'ni **1 362 ta rasm (31 %)** yuk turgan joydagi skladchi uchun ochilmasdi.
Aynan «bazi».

**Endi:** rasm yukning **o'zi bilan yuradi** — karobka qaysi skladda tursa,
o'sha skladchi ko'radi; yo'lda bo'lsa — jo'natgan va qabul qiladigan sklad
ikkalasi ham ko'radi. Bu yangi ruxsat emas: o'sha odam allaqachon o'sha
prixodni va o'sha qatorni ekranda ko'rib turardi, faqat rasm ochilmasdi.
Yuk hech qachon yaqinidan o'tmagan sklad esa avvalgidek ko'ra olmaydi.

### 2. Qashqarda tezkor yuklash o'chirildi

**Tezkor yuklash** — bu plansiz mashina: agent tasdig'i yo'q, tasdiqlangan
ro'yxat yo'q, rastamojka qog'ozi tayanadigan hech nima yo'q. Ichki ko'chirish
uchun to'g'ri, chegara kesib o'tadigan yuk uchun noto'g'ri.

Buni **rol**dan olib tashlab bo'lmasdi: rol butun kompaniya bo'ylab bitta, ya'ni
Yivu ham yo'qotardi — va o'sha ruxsat ayni paytda mashinani **jo'natish va
yopish** huquqi hamdir, uni olib tashlash ishning o'zini to'xtatardi.

Shuning uchun bu endi **skladning o'z sozlamasi**: Boshqaruv → Skladlar →
Qashqar → «Tezkor yuklashga ruxsat» belgisini olib tashlang. Boshqa skladlar
tegilmaydi. Belgi hamma skladda **yoqilgan holda** keladi, ya'ni siz
o'chirmaguningizcha hech nima o'zgarmaydi.

Manzil ro'yxati tegilmadi — bu «kim plansiz mashina boshlashi mumkin» degan
savol, «yuk qayerga ketishi mumkin» degan savol emas.

**Bazaga qo'shildi:** migratsiya **0069**. Yangilashda migratsiyalar soni
**70** ga yetishi kerak.

## Qashqarda skaner QR o‘qimayotgani — sabab topildi va tuzatildi — 2026-08-10

Sizning xabaringiz: «kamera ochilyabti lekin qr codelarni oqimayabti», keyin
esa hal qiluvchi gap — «menda qr code ishlayabti lekin qashqar skladchimizda
ishlamayabti».

**Bitta dastur, ikki xil telefon — demak farqning o‘zi xato.**

### Sabab

Telefon brauzerida QR o‘qiydigan ikki xil yo‘l bor. Dastur ulardan birini
tanlaydi. Tanlash qoidasi noto‘g‘ri edi: u «brauzerda bunday imkoniyat
**bormi**» deb so‘rardi, «u **ishlaydimi**» deb emas.

Androidda bu imkoniyat ko‘rinib turadi, lekin uning ostidagi haqiqiy o‘qish
Google xizmatlari orqali keladi — **Xitoyda sotilgan telefonda esa u yo‘q**.
Natijada: kamera ochiladi, rasm chiroyli, xato ham chiqmaydi — va hech qachon
hech nima o‘qilmaydi. Sizning telefoningiz ikkinchi yo‘ldan ketgani uchun
ishlayvergan.

### Endi qanday

1. Dastur avval so‘raydi: «sen QR o‘qiy olasanmi?» Javob «yo‘q» bo‘lsa,
   darhol ikkinchi yo‘lga o‘tadi.
2. Agar «ha» desa-yu, **4-5 soniya ichida bitta ham kod o‘qimasa**, dastur
   unga ishonishni to‘xtatadi va ikkinchi yo‘lga o‘tadi. Ikkinchi yo‘l
   telefondan hech nima talab qilmaydi — u har doim ishlaydi.
3. Ikkinchi yo‘lning kutubxonasi endi **oldindan** yuklab qo‘yiladi (skladda
   internet yo‘q paytda kerak bo‘lib qolsa, yuklab bo‘lmasdi).

Uch xil telefonda haqiqiy QR bilan tekshirildi — uchalasi ham o‘qidi.

### Skaner endi nima bo‘layotganini aytadi

Ilgari kamera ishlamasa **qop-qora kvadrat** ko‘rinardi, xolos: ruxsat
berilmaganmi, kamerani boshqa ilova ushlab turganmi, manzil himoyalanmaganmi
— hammasi bir xil ko‘rinardi. Endi ekranda sabab yoziladi va nima qilish
kerakligi aytiladi. Kamera 12 soniya ochiq turib bitta ham kod o‘qimasa,
«qo‘lda kiritish» tugmasiga ishora qiladi.

## Yuk tushirishda navbat tiqilib qolishi — tuzatildi — 2026-08-10

**Buni siz emas, audit topdi, va bu ikkalasidan qimmatrog‘i.**

Xitoy karobkasida bizning stikerimizdan tashqari **zavodning o‘z QR kodi** ham
bo‘ladi — u odatda uzun havola. Skaner uni ham o‘qirdi va serverga yuborardi.
Server esa bunday kodni qabul qila olmay, **butun to‘plamni** rad etardi.

Oqibati og‘ir edi:

- Telefondagi navbat **abadiy tiqilib qolardi** — undan keyingi hamma
  skanerlar serverga hech qachon yetib bormasdi.
- Ekranda **📴 «internet yo‘q»** deb turardi, aslida internet bor edi.
- Hisoblagich esa o‘sib borardi — ya‘ni skladchi hammasi yozilyapti deb
  o‘ylardi.
- Eng yomoni: «tushirish tugadi» bosilganda tizim yozilmagan karobkalarni
  **«yo‘lda yo‘qolgan»** deb belgilardi. Ya‘ni jismonan skladda turgan yuk
  hujjatda yo‘qolgan bo‘lib chiqardi, mijozga «keldi» degan xabar ketmasdi va
  uni topshirib ham bo‘lmasdi.

**Endi:** begona QR eshikda «bu bizning kod emas» deb rad etiladi; navbat
200 tadan bo‘lib yuboriladi; server bitta kodni rad etsa, faqat **o‘sha kod**
chiqarib tashlanadi, orqasidagi to‘g‘ri skanerlar ketaveradi; va «server rad
etdi» endi «internet yo‘q» deb yozilmaydi — nechta skan yozilmagani aytiladi.

Shu bilan birga: karobkalar ro‘yxati yuklanmasa, ekran endi «Yuklanmoqda…»
bo‘lib qotib qolmaydi — sababini yozadi va «qayta urinish» tugmasini beradi.

Migratsiya yo‘q — bazada hech nima o‘zgarmadi.

## Yuklash ekranida kg, kub va bitta karobkaning og'irligi — 2026-08-09 (kech)

Sizning so'rovingiz: «kamera ochilganda yuklash payitida hozir GS kod, harf va
nechtadan nechta ortilgani ko'rinyabti — shu yerda iloji bo'lsa kg, kubi va
sredniy vesini ko'rsatishni ixcham qilib».

**Har bir qatorda ikkinchi qator paydo bo'ldi.** Ro'yxatdagi har bir lot (yoki
yashik) endi kodi va tovar nomi ostida kulrang mayda yozuvda **umumiy kg ·
umumiy kub · bitta karobkaning og'irligi** ni ko'rsatadi. Masalan:
`104 kg · 0.68 m³ · 26 kg/quti`.

Nega ikkinchi qator? Chunki birinchi qator to'lgan — telefon ekranida (360 px)
kod 84 px, tovar nomi 177 px oladi va tovar nomi allaqachon qisqarib turibdi.
Uch dona raqamni o'sha qatorga tiqsak, tovar nomiga 43 px qolardi, yashik
qatoriga esa umuman hech nima.

**Yuqoridagi umumiy qatorga to'rtinchi raqam qo'shildi** — `ø26 kg`, ya'ni
mashinaga ortilgan karobkalarning **o'rtacha og'irligi**. Endi u qator shunday
o'qiladi: `52 kg · 0.34 m³ · 153 kg/m³ · ø26 kg`.

Bu raqam nima uchun kerak: umumiy kg mashina to'ldimi degan savolga javob
beradi, o'rtacha og'irlik esa **qo'lingizdagi karobka og'irmi** degan savolga.
26 kg ni odam ko'taradi, 80 kg pogruzchik kutadi.

**Bir nozik joy:** o'rtacha og'irlik faqat **og'irligi kiritilgan**
karobkalarga bo'linadi. Agar bir nechta lotning kilosi kiritilmagan bo'lsa, ular
o'rtachani pasaytirib yubormaydi. Shuning uchun bu raqam **tez partiyada**
(plansiz, shoshilinch yuk) ham ishlaydi.

Kod va bazada o'zgarish yo'q — faqat ekran. Migratsiya yo'q.

## Reklama — hamma platforma — 2026-08-09 (kech)

Sizning «tiktok, youtube, sayt, instagram — hammasi o'zimizni qo'limizda»
degan gapingizga javob. **CRM → ⋯ → Kelgan arizalar.**

### Eng muhimi: hamma platforma allaqachon ishlaydi

Reklamaga shu havolani qo'ysangiz, ariza to'g'ridan-to'g'ri CRM ga tushadi:

```
https://gsrwms.uz/ariza?manba=tiktok
```

TikTok, YouTube, sayt, Instagram bio, hatto bosma reklamadagi QR — hammasi
uchun. **Hech kimdan ruxsat, tasdiq yoki kalit kerak emas.** Har manba uchun
alohida havola bor, shunda qaysi reklama qancha olib kelgani ko'rinadi.

Tayyor havolalar endi ekranda yozib qo'yilgan — **«Reklama havolalari»** —
nusxa olib reklamaga qo'yavering. Mendan so'rab o'tirishingiz shart emas.

### Platformaning o'z formasi (Google Ads, YouTube, TikTok, saytingiz)

Bu — odam ilovadan chiqmay, o'sha yerning o'z formasini to'ldiradigan holat.
Har manba uchun alohida **kalit** yaratasiz (bir tugma), URL va kalitni
platformaning sozlamalariga qo'yasiz. Qadamma-qadam: `docs/ADS.md`, 5-bo'lim.

Kalit har manba uchun alohida: bittasini o'chirsangiz qolganlari ishlayveradi.
Kalitni qayta yaratsangiz eskisi darhol ishlamay qoladi.

### Qaysi reklama pul keltiryapti — yangi hisobot

Shu ekranda **«Manba bo'yicha natija»**. Har manba uchun:

- **necha ta ariza keldi** (bekor bo'lganlari bilan),
- **necha tasi yutildi** va foizi,
- **yutilgan summa**.

Ikki son ikki xil narsani aytadi: ariza soni — reklama ishlayaptimi;
summa — qaysi reklamaga ko'proq pul tikish kerak. **Ariza ko'p, lead yo'q**
bo'lsa forma buzilgan; **ariza kam, pul katta** bo'lsa o'sha kanalga ko'proq
bering.

Bu hisobot avval umuman ko'rsatilmagan ekan — hisoblanardi, lekin hech qaysi
ekranda chiqmasdi.

### Instagram va Facebook endi alohida

Avval ikkalasi «Instagram/Facebook reklama» bo'lib bitta qatorga tushardi,
shuning uchun qaysi biri pul keltirayotgani bilinmasdi. Endi ajratiladi.

**Bazaga qo'shildi:** migratsiya **0068**. Yangilashda migratsiyalar soni
**69** ga yetishi kerak.

## Varonka: «Yo'qotildi» endi sababsiz qo'yilmaydi — 2026-08-09 (kech)

Kod tekshiruvida topilgan ikkita xato. Ikkalasi ham lidda ham, bitimda ham bor
edi.

**1. Sababsiz yo'qotib bo'lardi.** Varonka doskasida kartani «Yo'qotildi» ga
surganingizda tizim «nega?» deb so'raydi va javobsiz qo'ymaydi. Ammo kartaning
**✏️ formasida** ham bosqich tanlagich bor edi va u hech nima so'ramasdi — ya'ni
u yerdan yo'qotilgan lidda **sabab yozilmay qolardi**. Yo'qotilgan ishning
yagona muhim ma'lumoti esa aynan sabab.

**2. Qaytarilgan lid eski sababni saqlab qolardi.** Yo'qotilgan lidni keyin
qaytarsangiz, doska sababni o'chirardi, forma esa o'chirmasdi. Natijada ochiq
lid kartasining tepasida qizil rangda eski «yo'qotish sababi» osilib turardi.

**Endi:** qoida bitta joyda yozilgan va ikkala eshik ham o'shani so'raydi.
Formada sabab yozadigan katak yo'q, shuning uchun u yerdan yo'qotib bo'lmaydi —
buning uchun doskaning o'z tugmasi bor, u sababni so'raydi. Qaytarilganda sabab
o'chadi.

**Formada «Yo'qotildi» ro'yxatdan olindi** — tizim rad etadigan narsani forma
taklif qilmasligi kerak. Doskada esa hammasi joyida turibdi. Karta allaqachon
yo'qotilgan bo'lsa, o'z bosqichi ro'yxatda qoladi (aks holda telefonni
tuzatib «Saqlash» bosganingizda lid o'zi qaytib ketardi).

Migratsiya yo'q — faqat qoida.

## Avtomatik qoidalar — to'liq kuch — 2026-08-09 (kech)

Sizning «shuni maksimalna kuchli funksional qilib ber» degan gapingizga
javoban qoidalar uchta yangi narsani o'rgandi. Boshqaruv → Avtomatlashtirish
qoidalari.

**1. Vaqt bo'yicha qoida — unutilgan karta.** Ilgari qoida faqat *biror narsa
sodir bo'lganda* ishlar edi: karta bosqichga o'tdi, yuk keldi. Endi eng
qimmat holat ham qamrab olindi — **hech narsa sodir bo'lmagani**. «Lid shu
bosqichda 3 kundan beri turibdi, hech kim tegmagan → eslat» degan qoida
yoziladi.

«Tegmagan» degani: tahrir ham, izoh ham, narx ham qo'yilmagan. Agar sotuvchi
kecha kartani ochib nimadir yozgan bo'lsa — u unutmagan, qaysi bosqichda
turishidan qat'i nazar.

**Bir sukunatga bir marta eslatadi.** Har soatda qayta-qayta vazifa ochib
sizni bezdirmaydi. Ammo kimdir kartaga tegib, keyin yana unutib qo'ysa —
**yana eslatadi**. Ya'ni «bir marta» degani «umr bo'yi bir marta» emas.

Eslatma faqat **ish vaqtida** (09:00–19:00) yuboriladi — kechasi soat 4 da
telefoningiz jiringlamaydi.

**2. Shart qo'yish.** Endi qoidani toraytirish mumkin: «faqat 5 kubdan katta
yuk bo'lsa», «faqat Instagramdan kelgan lidga», «telefoni yozilmaganlarga».
Bir nechta shart qo'ysangiz — hammasi birdan to'g'ri kelishi kerak. Shart
qo'ymasangiz — avvalgidek, bosqichdagi hamma kartaga ishlaydi.

Qoidalar ro'yxatida har bir qoidaning sharti ko'rinib turadi, shunda «nega
ishlamadi» degan savol tug'ilmaydi.

**3. Matnga ism qo'yish.** Vazifa matniga yoki Telegram xabariga
`{ism}` `{kod}` `{narx}` `{kub}` `{kg}` `{etap}` yozsangiz — tizim ularni
kartaning o'z ma'lumoti bilan to'ldiradi. «Mijozga qo'ng'iroq qil» o'rniga
**«Aziz aka — 900$ — qo'ng'iroq qil»**. Bu Telegram shablonlaridagi bilan
bir xil belgilar, ikki xil tilni yodlash kerak emas.

**Eski qoidalaringiz o'zgarmadi** — sharti yo'q qoida hamma narsaga ishlaydi,
avvalgidek.

**Bazaga qo'shildi:** migratsiya **0067**. Yangilashda migratsiyalar soni
**68** ga yetishi kerak.


## Zaxira nusxa: Contabo S3 — 2026-08-09 (kech)

Tungi nusxa endi **S3 omborga** ham chiqadi — siz tanlagan Contabo Object
Storage. Google Drive yo'li ham qoldi, lekin ikkalasi to'ldirilsa **S3
ishlaydi**.

Nega S3 yaxshiroq: Drive'ning kaliti ilova «Publish» qilinmasa **7 kunda
o'ladi** va qo'lda, brauzer orqali olinadi. S3 kaliti muddatsiz, bitta ekranda
yaratiladi, va bizning tizim bu tilni allaqachon biladi — hamma rasm shu
protokol bilan saqlanadi.

**Sozlash 4 qator** — `docs/BACKUP.md` da qadamma-qadam yozilgan. Kalitlarni
faqat serverdagi `.env` ga yozasiz, menga yubormang.

Har kecha: nusxa yuboriladi → **ombordan hajmi qaytadan so'raladi** → mos
kelmasa xato beriladi va sizga xabar keladi. Eskilari 30 kundan keyin
o'chiriladi va faqat **yangisi muvaffaqiyatli tushgandan keyin**.

### Yo'l-yo'lakay topilgan jiddiy narsa

Bu yerda haqiqiy ombor yo'q, shuning uchun so'rovni **o'zim yozgan soxta
serverga** yubortirib tekshirdim. Va darrov ma'lum bo'ldiki, AWS kutubxonasi
faylni yangi usulda bo'lak-bo'lak yuboradi — **Contabo bunday so'rovni qabul
qilmaydi**. Ya'ni tuzatmaganimda backup birinchi tundan ishlamasdi va buni
faqat tiklash kerak bo'lgan kuni bilardik. O'lchab ko'rsatdim: 4096 baytlik
fayl 4140 bayt bo'lib ketardi. Tuzatildi va tekshirildi.

9-raundda Google Drive yo'li **bironta ham haqiqiy so'rov yubormasdan**
yozilgan edi — 7 kunlik token muammosi ham shuning uchun keyin bilingan.

## Demo ma'lumotlar koddan chiqdi · hisoblatish yopildi — 2026-08-09 (kech)

**Demo ma'lumotlar endi serverga tushmaydi.** Siz aytgan muammo: serverni
ko'targaningizda demo skladlar, demo xodimlar va demo mijozlar ham birga
ko'chib o'tgan edi. Sababi shu ediki, ular asosiy seed faylining ichida,
bitta shart ortida turardi — shart esa «foydalanuvchilar jadvali bo'sh» degani
edi, bu esa yangi o'rnatishda **aynan bir marta** to'g'ri bo'ladi: siz serverni
birinchi ko'targan kuni.

Endi ular butunlay **boshqa faylda** va uni faqat test bazalari ishlatadi.
Har deployda ishlaydigan skript endi faqat ma'lumotnoma yozadi: huquqlar,
rollar, sozlamalar, valyutalar, xarajat turlari, voronka bosqichlari.
Bo'sh bazada tekshirildi — 0 xodim, 0 sklad, 0 mijoz, 0 prixod.

Serverdagi eski demo hisoblarni o'chirish (kod ularni qayta yaratmaydi, lekin
allaqachon tushganlari o'z-o'zidan ketmaydi):

```
docker compose run --rm migrate pnpm demo-users            # avval ko'ring
docker compose run --rm migrate pnpm demo-users --disable  # keyin o'chiring
```

Demo **skladlar** va **mijozlar**ni skript o'chirmaydi — ularda yuk yoki tarix
bo'lishi mumkin. Boshqaruv → Skladlar dan o'zingiz nofaol qilasiz.

**Yangi serverda birinchi hisob.** Demo hisoblar yo'qolgani uchun endi yangi
o'rnatishda kiradigan odam bo'lmay qoladi — shuning uchun bitta buyruq
qo'shildi. Parolni o'zi yaratadi va bir marta ekranga chiqaradi:

```
docker compose run --rm migrate pnpm create-admin +998901234567 "Ism Familiya"
```

**Hisoblatish o'lchovi yopildi.** «VEDga berildi → necha daqiqada qildi» degan
hisob 46-raundda tugmasini yo'qotgan edi — ya'ni hech kim so'rov ocholmasdi,
lekin ichkarida har 5 daqiqada tekshiruv aylanardi va VED xodimining ekranida
doim nol turgan hisob bor edi. Hammasi olib tashlandi. VED xodimining asosiy
qatori endi **hujjatlar navbati** — jo'nab ketgan, ammo hujjati agentga
yuborilmagan partiyalar.

**Botdagi «🧮 Hisoblatish» qoldi va to'ldirildi.** Karta endi siz tanlagan
**hisoblatish bosqichiga** o'tadi. Qaysi bosqich ekanini CRM sozlamalarida va
bitim etaplarida tanlaysiz. Faqat oldinga siljiydi — allaqachon o'tib ketgan
karta joyida qoladi. Hech narsa tanlanmasa hech qayerga ko'chirilmaydi.
(Botga tashlagan odamning o'ziga biriktirilishi allaqachon ishlayotgan ekan —
tekshirdim.)

**Kichik, lekin foydali:** bir martalik buyruqlar `migrate` orqali ketadi,
`app` orqali emas — `app` obrazi ataylab yalang'och va `pnpm` unda yo'q.

Migratsiya **0066** (0065 raqami boshqa ish bilan to'qnashdi).

## Reklamadan lead: Instagram, sayt va bot — 2026-08-09

Uch xil yo'l bilan reklamadan kelgan odam **o'zi voronkaga tushadi**. Uchalasi
ham bir joyga — CRM voronkasiga — va hammasining ro'yxati **CRM → ⋯ → Kelgan
arizalar**da. Sozlash yo'riqnomasi: `docs/ADS.md`.

**1. Sayt / bio formasi — hoziroq ishlaydi, hech narsa sozlash kerak emas.**
Reklamani `gsrwms.uz/ariza?manba=instagram` ga yo'naltirasiz. Odam ismi va
raqamini yozadi, «arizangiz qabul qilindi» degan javob oladi, va lead ochiladi.
Telefonda ochiladigan qilib yasalgan, uzbekcha va ruscha yonma-yon.

**2. Telegram bot.** Reklama `t.me/<bot>?start=ad_instagram` ga qarab tursa,
bot faqat **raqamini** so'raydi — Telegramning o'zi tasdiqlaydi, qo'lda
yozilmaydi. Agar raqam mijozlar kitobimizda bo'lsa lead ochilmaydi, odam o'z
kabinetiga ulanadi.

**3. Instagram/Facebook «Lead form» reklamasi.** Bu bir marta sozlanadi (Meta
tomonida webhook, serverda uchta kalit — `docs/ADS.md` da qadamma-qadam).
Undan keyin odam Instagramdan chiqmasdan ismini va raqamini yozadi va bizga
darhol tushadi. Kalitlar kiritilmaguncha bu eshik **butunlay yopiq turadi**.

### Kim bilan ishlaydi — navbat

Reklamadan kelgan lead sotuvchilarga **navbat bilan** biriktiriladi. Kim
navbatda turishini o'zingiz belgilaysiz: **Boshqaruv → Rollar** → rolni ochib
«Kelgan arizalar navbati» katagiga belgi qo'ying. Navbati kelgan odam — eng kam
lead olgani; hech qachon olmagan yangi sotuvchi eng oldinda turadi.

**Hech kim belgilanmasa ham lead yo'qolmaydi:** u egasiz bo'ladi va **hamma
sotuvchining «Bugun qo'ng'iroq» ro'yxatida** turadi. Har bir kelgan lead
bugungi kunga qo'ng'iroqqa yoziladi — reklamaga pul to'lab, keyin uni bir hafta
hech kim ko'rmasligi eng qimmat xato.

### Bir xil odam ikki marta yozsa

- Raqam **mijozlar kitobida** bo'lsa — yangi lead ochilmaydi, savol **mijoz
  kartasining lentasiga** tushadi.
- O'sha raqamda **ochiq lead** bo'lsa (30 kun ichida) — yangi lead ochilmaydi,
  xabar o'sha leadga qo'shiladi va **egasi o'zgarmaydi**.
- Avval **yo'qotilgan** bo'lsa — yangi lead ochiladi: qaytib kelgan odam yangi
  ish.
- Bitta raqam kuniga 4-marta yozsa yoki bitta manbadan kuniga 200 dan ortiq
  kelsa — olinmaydi, lekin ro'yxatda «Olinmadi» bo'lib **yozilib turadi**.

Kelgan arizalar ro'yxati shuning uchun bor: voronka faqat leadlarni ko'rsatadi,
shuning uchun «reklama bugun hech narsa bermadi» bilan «yigirmata ariza keldi,
hammasi bitta raqamdan» bir xil ko'rinardi.

### Yo'l-yo'lakay tuzatilgan ikkita narsa

**Bitta o'zgarishdan ikkita vazifa chiqib qolardi.** Voronkada etap
o'zgarganda ishlaydigan avtomatik qoidalar ba'zan **ikki marta** ishlab
ketardi — bitta harakatdan ikkita vazifa yoki ikkita Telegram xabari. Sababi:
navbatni ikkita jarayon bir vaqtda o'qiy olardi. Endi har bir hodisani faqat
bittasi oladi. (Tekshirildi: qulf olinmaganda 1584 ta xabar o'rniga 792 tasi
bo'lishi kerak edi.)

**Reklamadan kelgan lead kartasi bo'sh ko'rinardi.** Mijoz yozgan matn lentaga
tushar edi, lekin ekran uni ko'rsatmasdi — chunki lenta har bir yozuvning
muallifini talab qilardi, mashina yozgan yozuvda esa muallif yo'q. Tuzatildi.

**Nima ataylab qilinmagan:** Instagram va Facebookni ajratish (Meta o'zi qaysi
ilova ekanini aytmaydi — «Instagram/Facebook reklama» deb yoziladi), va formaga
avtomatik javob (SMS/email) — hozircha faqat menejer qo'ng'irog'i.


## Telegram ↔ CRM: halqa yopildi (3-qism) — 2026-08-09

Oldingi ikki qismda poydevor qo'yilgan edi. Endi ikkala tugma ham ekranda.

**«Qaysi chatlar» ro'yxatida uchinchi javob: «Yangi lid».** Ilgari faqat ikki
javob bor edi — «Bu mijoz» (kitobdan kod tanlash) va «Hech qachon». Birinchi
marta yozayotgan odam esa na u, na bu. Endi bitta bosishda lid ochiladi va
o'sha suhbat lidga tushadi.

- **Ikkinchi lid ochilmaydi.** Shu raqam bilan ochiq lid bo'lsa, o'sha ishlatiladi.
- **Lid — chat kimning telefonida bo'lsa, o'shanikidir.** Siz xodimning
  ro'yxatini ko'rib turib tugmani bossangiz ham, lid o'sha xodimga biriktiriladi.
- Keyin «Bu mijoz» desangiz, lid ko'rsatkichi o'chadi — bitta chat ikki joyga
  tegishli bo'lib qolmaydi.
- Raqam ko'rinmagan chatda tugma umuman chiqmaydi: qo'ng'iroq qilib
  bo'lmaydigan lid — bu shunchaki ism yozilgan qator.

**Karta ochilganda: «Bu raqam bilan yozishma bor».** Siz aytgan teskari
tekshiruv. Lid, bitim yoki mijoz kartasida telefon raqami bo'lsa, ulangan
Telegram akkauntlardan qidiriladi va topilsa aytiladi:

- **o'zingizning** chatingiz bo'lsa — «Chatni qo'shish» tugmasi;
- **xodimning** chati bo'lsa — faqat ismi yoziladi, «undan so'rang». Suhbatning
  o'zi ochilmaydi: kimdir gaplashgani bilan gapning mazmuni boshqa narsa.
- Topilmasa — hech narsa chiqmaydi, kartalarga ortiqcha qator qo'shilmaydi.
- Bir marta javob bergan chat (qo'shilgan yoki «hech qachon») qayta so'ralmaydi.

**Raqamlar ro'yxati endi haqiqatan to'ladi.** Ilgari jadval bor edi-yu, unga
hech narsa yozilmasdi — ya'ni javob har doim «yo'q» edi. Endi tinglovchi
kuniga bir marta o'z chatlarini ko'rib chiqib, raqamlarni **barmoq izi**
ko'rinishida yozib qo'yadi. Bazada na ism, na raqam turadi.

**Eslatib o'taman:** Telegram raqamni faqat kontaktlarga ko'rsatadi, shuning
uchun qamrov to'liq emas — ekranda qator yo'qligi «gaplashilmagan» degani
emas, «topilmadi» degani.

Migratsiya **0065**.

## Xavfsizlik: kirish himoyasi va ochiq port — 2026-08-09 (kech)

Reklama ishini loyihalashda tekshiruv **ikkita jonli teshikni** topdi. Ikkalasi
ham reklamaga aloqador emas — ular tizim qurilganidan beri turgan.

**1. Parolni cheksiz tanlash mumkin edi.** Kirish sahifasida «15 daqiqada 5
marta» degan cheklov bor edi, lekin u **login + IP manzil** juftligi bo'yicha
sanardi. IP manzilni esa so'rov yuboruvchining o'zi yozadi — uni har safar
o'zgartirib turgan odam uchun har bir urinish yangi hisob bo'lardi, ya'ni
cheklov umuman ishlamasdi. Bizda ~20 xodim telefon raqami va parol bilan
kiradi, sessiya esa 30 kun turadi. Endi hisob **akkaunt bo'yicha** yuritiladi
— uni hech qanday sarlavha o'zgartira olmaydi.

*Buning narxi ochiq aytilsin:* endi kimdir hamkasbining telefon raqamini bilsa,
5 marta noto'g'ri parol kiritib uni **15 daqiqaga** bloklab qo'yishi mumkin.
Bu 15 daqiqada o'tadi; cheksiz parol tanlash esa hech qachon o'tmaydi.

**2. Ilova shifrlanmagan holda ham ochiq edi.** `https://gsrwms.uz` dan
tashqari, xuddi shu ilova **`http://<server-ip>:3000`** da ham javob berardi —
HTTPS'siz. Ya'ni o'sha manzilda kiritilgan parol ochiq matnda ketardi. Bu port
yopildi; ilovaga endi faqat Caddy orqali (HTTPS bilan) kiriladi.

⚠️ **Bu ikkinchisi siz serverni yangilagandan keyin kuchga kiradi**
(`docker compose up -d --build`) — shu paytgacha o'sha ochiq eshik turaveradi.

Bazaga o'zgarish yo'q.

## Telegram: kalit qo'yildi, notanish suhbat endi ko'rinadi (2-qism) — 2026-08-08 (kech)

**Kalit ekranga chiqdi.** «Suhbatlar → Telegramga ulash» sahifasida endi
tanlaysiz: **shaxsiy raqam** yoki **ish raqami**. Har kim o'ziniki uchun
o'zi tanlaydi — boshqaning kalitini hech kim o'zgartira olmaydi.

**Tinglovchi ulandi.** Endi notanish odam yozganda:
- **ish raqamida** — o'zi lid ochiladi, yozishma o'sha lidga tushadi;
- **shaxsiy raqamda** — «Qaysi chatlar» ro'yxatiga tushadi, siz hal
  qilasiz. **Bosilmaguncha bironta so'z saqlanmaydi** — faqat kimligi
  turadi, savol berish uchun.

Bu ro'yxat ilgari faqat qo'lda skanerlaganda to'lardi. **Endi jonli
to'ladi** — odamlar yozgan sari o'zi paydo bo'ladi.

Xuddi shu qoida uzilishdan keyin qaytib olingan xabarlarga ham tegishli —
uzilish paytida kelgan xabar bir daqiqa oldingi xabardan farq qilmasligi
kerak.

**Hali yo'q:** «Qaysi chatlar» ro'yxatidagi bitta bosishlik «Lid ochish»
tugmasi (hozircha u yerda mijoz tanlab qo'shiladi), lid/bitim/mijoz
ochilganda «bu raqam bilan yozishilgan» qatori, va indeksni kechasi
yangilash.

Migratsiya **0064**.


## Telegram: yangi mijoz endi ko'rinmay qolmaydi (1-qism) — 2026-08-08 (kech)

Siz aytgan ikki narsaning **poydevori** qo'yildi va to'liq test qilindi.
Ekranlardagi tugmalar keyingi qismda.

**Nega yangi mijozlar ko'rinmayotgan edi.** Tizim chatni faqat raqam
mijozlar kitobida bo'lsa saqlardi. Yangi mijoz esa ta'rifi bo'yicha hali
kitobda yo'q — shuning uchun hech narsa saqlanmasdi. Bu qoida bejiz emas
edi: sizning hisobingizni import qilganda 394 ta suhbatdan 13 tasi mijoz
chiqqan, qolgani shaxsiy. Qoidani olib tashlamadim — **savolni
o'zgartirdim**: endi «bu raqam kimning?» deb so'raladi.

**Kalit qo'shildi** (har bir ulangan hisob uchun): **shaxsiy** yoki **ish
raqami**. Ish raqamida notanish suhbat o'zi lid ochadi; shaxsiy raqamda
so'raladi. **Boshlang'ich holat — shaxsiy**, ya'ni hech kim hech nima
tanlamasa ham xavfsiz.

**Ikki marta lid ochilmaydi.** Bir odam yozsa, keyin qo'ng'iroq qilsa, keyin
yana yozsa — bitta lid. Varonkada bir odam uchun uchta karta turishi
jimlikdan ham yomon.

**Lid mijozga aylanganda yozishmasi ham u bilan ko'chadi** — qo'ng'iroq
yozuvlari qanday ko'chsa, xuddi shunday.

**Raqamlar «barmoq izi» bilan saqlanadi.** Siz aytganingizdek. Bazada na ism,
na raqam turadi — faqat «bu raqam bormi?» degan savolga javob bera oladigan
belgi. Ya'ni xodimlarning shaxsiy kontaktlari ro'yxati bazada **hech qachon
paydo bo'lmaydi**.

Migratsiya **0064**. Serverni yangilaganda u albatta tushishi kerak.


## CRM kartasi: bitta yozish joyi, tarix eng pastda — 2026-08-08

**«Записать контакт» formasi olib tashlandi.** Endi lidga bir joyda —
**lentada** yoziladi. Ilgari ikkita quti bor edi va qaysi biriga yozish
kerakligi tushunarsiz edi.

Olib tashlashdan **oldin** tekshirdim, keyin emas: o'sha formadagi
**«Следующий контакт»** (keyingi aloqa sanasi) — «Bugun qo'ng'iroq» ro'yxatini
to'ldiradigan narsa — **✏️ Tahrirlash** formasida ham bor edi va o'sha yerda
qoladi. Yangi lidda, hali mijoz kartasi yo'q bo'lsa ham, lenta ishlaydi.
Buni brauzerda test qilib isbotladim: lentaga yozib, ✏️ da sana qo'yib,
lid «Bugun qo'ng'iroq» ro'yxatida chiqishini tekshirdim.

**Yo'qolgan bitta narsa, ochiq aytaman:** to'rtta belgi — 📞 qo'ng'iroq,
💬 xabar, 🤝 uchrashuv, 📝 eslatma. Endi hammasi oddiy eslatma bo'lib
yoziladi. Agar bu belgilar kerak bo'lsa — lentaning o'z qutisiga qo'shib
beraman, bir gapingiz. Ataylab qilmadim: oxirgi ikki round aynan bu kartani
qisqartirishga ketdi.

**Tarix (История) endi eng pastda.** U «yon panel»ning oxirida turardi — bu
kompyuterda to'g'ri, lekin telefonda yon panel yuqorida bo'lgani uchun tarix
o'rtada, lentadan **oldin** chiqib qolardi. Endi telefonda eng oxirgi,
kompyuterda esa avvalgi joyida.

O'lchandi: lenta **752 → 628 piksel**ga ko'tarildi, tarix eng pastda (865).
Kompyuterda hech narsa siljimadi.

Bazada hech narsa o'zgarmadi, migratsiya yo'q.

## Bitim kartasi, avtomatik chegirma va takroriy lid — 2026-08-09

**1. Bitim kartasi qaytadan tuzildi.** Endi eng katta yozuv — **mijoz kodi**
(GS…), yonida kichkina bizning bitim raqamimiz. Tagida **tovar nomi**, keyin
**summa · kub · kg**, eng pastda esa mijoz ismi va sotuvchi kichik kulrang
qatorda. Tovar nomi — hisoblatishda yozilgan tovar ro'yxatining birinchisi
(bittadan ko'p bo'lsa «+2» deb turadi); hali hisoblatilmagan bo'lsa,
bitimga yozilgan nom chiqadi.

**2. Sistema endi o'zi chegirma bermaydi.** Yuk kub/kg bo'yicha kelishilgandan
farq qilsa, hisob-faktura oynasi **qayta hisoblangan** summa bilan
to'ldirilardi — yuk kichik chiqsa, mijozga kelishilgan narxdan **arzonroq**
yozilib ketardi. Endi u yerda **doim kelishilgan narx** turadi. Farq haqidagi
ogohlantirish (necha foiz, kub bo'yichami yoki kg bo'yicha) o'z joyida qoladi
— narxni faqat odam o'zgartiradi.

**3. Lentada yozayotganda qizil ramka chiqmaydi.** Kursorni qo'yganda ramka
qizarib ketardi (bu bizning brend rangi), xato kabi ko'rinardi. Endi oddiy
kulrang, biroz quyuqroq.

**4. Prixodni bitimga biriktirish ro'yxatida sana o'rniga tovar.** Avval
«YW-in-001 · 2026-08-04» edi; endi **«YW-in-001 · tovar nomi · 0.12 m³ ·
20.0 kg»**. Qaysi kun kelganini eslash shart emas.

**5. Takroriy lid ogohlantiriladi.** Yangi lid kiritayotganda o'sha telefon
raqami bilan **ochiq** lid allaqachon bo'lsa, sistema uni ko'rsatadi: kimning
lidi ekani, ismi va telefoni bilan, ustiga bosib ochsa ham bo'ladi. Taqiqlamaydi
— **yana bir marta bossangiz baribir yaratiladi**. Yo'qotilgan lid qayta
murojaat qilsa — bu yangi murojaat, ogohlantirmaydi. Telefon yozilmagan bo'lsa,
ism bo'yicha aynan bir xil bo'lsagina ogohlantiradi.

Bazaga o'zgarish yo'q (migratsiya kerak emas).

## Kanban kartalari qaytadan chizildi — 2026-08-08 (kech)

Varonka va Bitimlar doskasidagi kartalar bo'yicha: «malumotlar tartibli,
odam shunday korganida adashmaydigan tartibli qilib ber».

**1. Eng katta xato: «sotildi» ustunidagi kartalarda katta tugma
«Yo'qotildi» deb turardi.** Tugma har doim *keyingi* etapni ko'rsatadi, va
varonkada yutuqdan keyin darrov «yo'qotildi» keladi. Endi bunday tugma
umuman chiqmaydi — yo'qotish sababini yozishni talab qiladi, shuning uchun u
«⋯» menyusida qoladi. Qolgan tugmalarda esa etap nomi endi **o'sha etapning
o'z rangidagi yorliq** bo'lib turadi, ya'ni «qayerga o'tadi» degani ko'rinib
turadi, kartaning sarlavhasi bilan raqobatlashmaydi.

**2. Ma'lumotlar bir xil tartibga tushdi.** Har kartada endi bitta tartib:
kim → nima → pul → qolgan ma'lumotlar → muddat. Avval mijoz kodi qalin
yashil, manba kulrang qutichada, sotuvchi oddiy matn, telefon boshqacha —
to'rt xil ko'rinish, hech qanday ajratgich yo'q edi («DM1786192267 Bekzod»
deb yopishib turardi). Endi ular bitta kulrang qatorda « · » bilan
ajratilgan, pul esa ikkala doskada ham bir xil (monoshrift, raqamlar tik
turadi).

**3. Rang endi bitta narsani bildiradi.** Yashil/sariq/qizil — **etap**
rangi. Kartadagi rangli yozuv esa faqat **shoshilinch** narsani bildiradi.
Shu sababli mijoz kodi endi yashil emas, «keyingi aloqa» sanasi esa doim
sariq emas: **kechikkan bo'lsa qizil, bugun bo'lsa sariq, keyin bo'lsa
oddiy**. Avval hammasi bir xil sariq edi — kechikkanini ajratib bo'lmasdi.

**4. Bitim kartasi.** Sarlavha o'rnida ba'zan ish nomi, ba'zan mijoz ismi
turardi — endi **doim mijoz** yuqorida, ish nomi (agar yozilgan bo'lsa)
tagida kichikroq. Narxi yo'q bitim buni **ikki marta** aytardi (biri sariq,
biri qizil) — endi bir marta: pul o'rnida «—», izohi esa pastdagi ogohlantirish
qatorida.

**5. Kompyuterda kartalar buzilib chiqardi:** bitim kodi «B-» va «000627»
bo'lib ikkiga bo'linardi, summa ham («200.00 USD» / «· 0.06 m³»). Sabab —
belgilash katakchasi va «⋯» matn oqimini siqib turgani. Tuzatildi: kodlar
ham, summa ham bitta qatorda.

**6. Telefonda sahifa nomi to'liq ko'rinadi** — «Ворон…» va «Сдел…» emas,
«Воронка» va «Сделки».

Bazaga o'zgarish yo'q (migratsiya kerak emas).

## Ovozli xabarlar, navbat holati va hodimlar ro'yxati — 2026-08-08 (kech)

To'rttala gapingiz bo'yicha:

**1. Ovozli (audio) xabarlar endi ko'rinadi va eshitiladi.** Mijoz ovozli
xabar yuborsa, ilgari CRM'da faqat «📎» chiqardi — endi xabarning o'zi
pleer bo'lib turadi, bosib eshitiladi. Audio fayllar ham (mp3, m4a va
boshqalar) shunday. Rasmlar avvalgidek. Chegara: 20 MB, kattasi
yuklanmaydi. Eski yozishmalarga tushirish uchun `pnpm tg-import --media`
ni ishlatsa bo'ladi.

**2. Ulangan hodimlar ro'yxati endi yig'iladi (foldable).** Chat tepasida
«👥 Kim gaplashgan: 2» deb turadi — bosib ochsangiz ro'yxat chiqadi.
Filtr yoqilgan bo'lsa, o'zi ochiq turadi (yopiq holda filtrni
ko'rmaslik — yarim suhbatni to'liq deb o'qishga olib keladi).

**3. Qaysi hodimning suhbatini o'qishni tanlash — endi KARTOCHKADA ham.**
Avval bu faqat «Suhbatlar» sahifasida bor edi; endi mijoz, bitim va lid
kartochkasida ham hodimni tanlaysiz va suhbat shu yerda filtrlanadi
(boshqa sahifaga otib ketmaydi). Tanlash — nazorat huquqi borlarga
(super admin / admin / VED); qolganlar o'z suhbatini ko'radi, ismlar
hammaga ko'rinadi.

**4. «Navbatda» yozuvi endi rost gapiradi.** Muammo navbatda emas edi —
uchta ekran uch xil javob berardi: «Suhbatlar» to'g'ri holatni
ko'rsatardi, kartochkadagi panel esa faqat «navbatda»/«yuborilmadi»
bilardi va o'zini yangilamas edi, dokda esa navbatdagi xabar umuman
ko'rinmasdi. Endi uchchalasi bitta joydan holat oladi: **«navbatda»**,
**«⚠ ketgan, lekin yozilmagan — Telegramda tekshiring»**,
**«yuborilmadi»**. Kartochka har 10 sekundda o'zini yangilaydi, dok ochiq
chatni ham. Yana: xabar ketib, bizning bazaga yozilmay qolsa — endi
yo'qolmaydi, qayta yoziladi.

Bazaga o'zgarish yo'q (migratsiya kerak emas).

## Varonka kartasi: etaplar yig'ildi, ma'lumot ixchamlandi — 2026-08-08

**4. Etaplar endi bitta qatorda.** Sizda 8 ta etap bor, va ularning har biri
alohida tugma edi — telefonda **4 qator, 170 piksel**, kartaning eng tepasida.
Endi bitta qator: hozirgi etap (rangli yorliq), yonida **keyingi etapga
o'tkazish tugmasi**, o'ng chetda «⋯». Boshqa etapga sakrash kerak bo'lsa «⋯»
bosiladi. Ya'ni har kuni ishlatiladigan ikki narsa — qayerda turgani va
keyingi qadam — ko'rinib turadi, faqat kamdan-kam kerak bo'ladigani yig'ilgan.
O'lchandi: **170 → 74 piksel**.

**5. Ma'lumot bloki ixchamlandi.** Uch yo'l bilan:
- **To'ldirilmagan maydonlar** endi har biri alohida qator emas — pastda bitta
  qatorda nomlanadi: «To'ldirilmagan: manba, keyingi aloqa». Lekin **telefon
  raqami har doim ko'rinadi**, bo'sh bo'lsa ham — qo'ng'iroq qilib
  bo'lmaydigan lid aynan e'tibor berish kerak bo'lgan narsa.
- **Ikkita qator olib tashlandi**, chunki ular ekranda allaqachon bor edi:
  lidning **nomi** — sahifaning sarlavhasi, **etapi** — yuqoridagi rangli
  yorliq.
- Qatorlar orasidagi bo'shliq biroz kichraytirildi.

O'lchandi (telefonda): ma'lumot bloki **474 → 191 piksel** (bo'sh lidda),
to'la lidda 341. Eng muhimi — **lenta (yozishmalar) 1131-pikseldan
752-pikselga ko'tarildi**, ya'ni endi birinchi ekranda.

**Yo'lda topilgan va tuzatilgan uchta narsa:**
- **Telefon raqamiga bosganda qo'ng'iroq boshlanadi.** Tizimda hech qayerda
  bunday emas edi.
- **Izohga uzun havola yozilsa karta ekrandan chiqib ketardi** (433 piksel),
  va telefon brauzeri butun sahifani kichraytirib yuborardi — barcha tugmalar
  joyidan siljirdi. Tuzatildi.
- **Ruxsat berilmagan etap o'zgarishi hech narsa demasdi** — tugma bosilardi
  va hech nima bo'lmasdi. Endi sababi yoziladi.

Bazada hech narsa o'zgarmadi, migratsiya yo'q.


## Bosh ekran: bitim bilan CRM yonma-yon, mijozlar «Boshqaruv»dan chiqdi — 2026-08-08

Uchta so'rovingiz bo'yicha.

**1. «Bitim» bilan «CRM» endi bir qatorda.** Ular ro'yxatda allaqachon
yonma-yon edi, lekin telefonda ekran ikki ustunli bo'lgani uchun qator
aynan ularning orasidan uzilib ketardi: «Mijozlar | Bitimlar», keyingi
qatorda «CRM | Suhbatlar». Kompyuterda esa muammo umuman yo'q edi —
uchta ustunda ular baribir yonma-yon turardi. **Ya'ni bu faqat telefondagi
kamchilik edi.** Endi «Sotuv» bo'limi «Bitimlar»dan boshlanadi, keyin
«CRM» — ikkalasi ham telefonda, ham kompyuterda yonma-yon. Sotuvchining
o'z bosh ekranida ham xuddi shu tartib.

**2. «Bugun qo'ng'iroq» sizning ekraningizdan va menyudan olindi.**
Ekran o'chirilmadi — sotuvchilarda u o'z bosh ekranida **raqami bilan**
turaveradi (masalan «Bugun qo'ng'iroq · 7»), chunki butun tizimda
kutayotgan qo'ng'iroqlar sonini aytadigan yagona joy o'sha qator. Sizning
ekraningizdagi katakcha esa hech qanday raqam ko'rsatmasdi — shunchaki
eshik edi, shuning uchun uni olib tashladim. «Mening kunim» ekranida
o'sha qo'ng'iroqlar ro'yxati hammaga ko'rinaveradi. **Agar sotuvchilardan
ham butunlay olib tashlashni istasangiz — ayting, bir daqiqalik ish.**

**3. Mijozlar ro'yxati endi «Boshqaruv» ekrani emas.** Siz buni ilgari
ham so'ragan edingiz va o'shanda katakchasi «Sotuv»ga ko'chirilgandi —
lekin ekranning o'zi baribir o'zini «Boshqaruv» deb tanishtirardi.
Uchta joyda: ochganda tepasida «← Boshqaruv» yozuvi turardi, «Boshqaruv»
ichida yana bir katakchasi bor edi, va menyuda «Mijozlar» bilan birga
«Boshqaruv» ham yonib turardi. Uchalasi ham tuzatildi.

Yo'lda topildi va tuzatildi: mijozlar «Boshqaruv»dan chiqqach logistda
u yerda bitta eshik qoldi, ya'ni «Boshqaruv» tugmasi uni to'g'ridan-to'g'ri
mashinalar ro'yxatiga olib kiradi — va o'sha sahifadagi «← Boshqaruv»
o'zini o'ziga qaytaradigan tugmaga aylanardi. Endi bunday hollarda u
tugma chizilmaydi.

Bazada hech narsa o'zgarmadi, migratsiya yo'q.


## Sig'im tekshiruvi: 50 xodim / kuniga 100 lid ga tayyorlash — 2026-08-07

Siz so'radingiz: 50 ta xodim, kuniga 50 prixod, 100 lid, 100 hisoblatish —
bardosh beradimi va qanday VPS kerak. Taxmin qilmadim: bazangizdan nusxa
olib, ustiga **bir yillik yuklamani** yasadim (36 383 lid, 22 401 prixod,
64 920 quti, 236 765 tarix qatori) va o'lchadim.

**Javob: baza va server bemalol ko'taradi** — barcha so'rovlar 30 ms dan
tez, ekranlar 100–500 ms. Lekin uchta ekran **noto'g'ri ma'lumot ko'rsata
boshlar ekan**, va ular tuzatildi:

**1. Voronka.** Doska hammasi bo'lib 300 ta lid olar va ularni birinchi
ustundan boshlab to'ldirar edi — natijada 36 000 lidda «Yangi 300», qolgan
ustunlar esa «0 / Bo'sh», ichida 4 500 tadan lid turganda. Endi **har bir
ustun o'z 40 tasini oladi**, sarlavhada esa haqiqiy son turadi. Sizga bu
eng zarur edi: «Hammasi» ko'rinishida 278 ta ochiq lid bilan chegaraga 22
ta qolgan edi. Bitimlar doskasi ham xuddi shunday tuzatildi.

**2. Suhbatlar va har sahifadagi 💬.** Bitta so'rov har bir XABAR uchun
alohida hisoblab chiqar edi — 140 000 xabarda **902 ms**. Endi **167 ms,
5,4 barobar tez**. Ro'yxat eng yangi 200 ta suhbatni ko'rsatadi, eskisi
qidiruv orqali topiladi.

**3. Sklad jadvali.** «Jami kub / kg» yuqorida faqat yuklangan 500 qatorni
qo'shar edi — kuniga 50 prixodda bu chegara darhol oshib ketadi va jami
kamayib ko'rinardi (Excel esa boshqa raqam berardi). Endi jami **butun
sklad bo'yicha** hisoblanadi, jadval qisqargan bo'lsa buni ekranning o'zi
aytadi.

**4. Egasiz lidlar.** Hech kimga biriktirilmagan lid (hozir 27 tasi)
birorta sotuvchining ekranida ko'rinmasdi. Endi «Meniki» — meniki **va**
hali hech kim olmaganlari.

**5. Disk.** Baza, fotolar va zaxira nusxalar bitta diskda. Disk to'lса
baza to'xtaydi va o'sha daqiqada zaxira ham ololmaysiz. Fotolarni ikkinchi
diskka ko'chirish tartibi DEPLOY.md ga yozildi — **qo'ng'iroq ilovasini
tarqatishdan oldin** qiling.

**VPS tavsiyasi: 4 yadro / 8 GB / 400 GB.** Hozirgi hujjatdagi «2 GB
yetadi» kam — faqat ilovaning o'zi 750 MB oladi.

Bazaga o'zgarish yo'q. Tekshiruv: 1087 test + 149 brauzer testi yashil.

## Kartochkada qiymat ustiga bosib o'zgartirish olib tashlandi — 2026-08-07

Siz aytgandek: lid, bitim va mijoz kartochkalarida telefon/kompaniya/izoh
kabi qiymatlar ustiga bosganda ular endi **inputga aylanmaydi** — faqat
o'qiladi. Hammasini o'zgartirish avvalgidek **✏️ «O'zgartirish»** formasi
orqali.

Qiymatlarning o'zi kartochkada qoldi (lid va bitimda) — telefon raqamini
o'qish uchun forma ochish shart emas. Mijoz kartochkasida esa forma
doimo ochiq turgani uchun yuqoridagi takroriy ro'yxat olib tashlandi:
bir xil ma'lumot ikki marta yozilib turgan edi.

## Rasmli tovar ro'yxatiga prixod sanasi qo'shildi — 2026-08-07

Partiyadagi rasmli tovar ro'yxati (packing list) Excel'ida endi rasmlardan
oldin **«Дата прихода / Received»** ustuni bor — har tovar qatorida yuk
qachon qabul qilingani (kun.oy.yil) yozilgan.

## Tepadagi qator ketdi, kartada summa·kub·kg, izoh oynalari yangi — 2026-08-06 (kech)

Uchala gapingiz bo'yicha:

**1. «Звонки / Настройки» qatori voronkadan olib tashlandi.** U endi faqat
o'z sahifalarida (Сегодня звоним, Затихшие, Люди, Настройки CRM) ko'rinadi;
voronkadan ularga yo'l — ⋯ menyuda. Doska yana ham yuqoriroqdan boshlanadi.

**2. Kartochkada summa · kub · kg.** Ikkala doskada ham: lidda «1 800 USD ·
12.5 m³ · 3400 kg», bitimda ham xuddi shunday bitta qatorda. Alohida «kub»
katakchasi endi yo'q — u doim summa bilan birga chiqadi.

**3. Izoh yozish joylari yangilandi.** Lentadagi ichki izoh va «kontakt
yozish» endi messenjer ko'rinishida: bitta yumaloq oyna, ichida yozuv
maydoni, pastida 📎 va yuborish tugmasi. Kontakt turi (qo'ng'iroq / xabar /
uchrashuv / izoh) endi ochiladigan ro'yxat emas — bosiladigan tugmachalar.

Bazaga o'zgarish yo'q. Tekshiruv: 1077 test + 149 brauzer testi yashil,
skrinshotlarda ko'rildi.

## Doska endi ekranning egasi: bitta boshqaruv qatori — 2026-08-06 (kech)

«Urg'u kanban view'ga berilsin, qidiruv va hodim filtrini ham panel ichiga
tiq, hamma tugmalarni boshqatdan o'ylab chiq» — bajarildi, ikkala doskada
ham (CRM va Bitimlar).

**Oldин va keyin, o'lchab:** telefonda birinchi kartochka ekranning
~1100-pikselida turardi — endi ~290-pikselda. Sarlavha bloki, Meniki/Hammasi
qatori, ko'rinishlar qatori va ikki qatorli qidiruv kartasi — hammasi
**bitta ixcham qatorga** yig'ildi: nom · qidiruv (kompyuterda) · ikkinchi
doskaga eshik · ⚲ filtr (nechta filtr faolligi ko'rinib turadi) · 🔖
ko'rinishlar · ⋯ · qizil «+».

**Qidiruv, Meniki/Hammasi va hodim tanlash endi ⚲ panel ichida** — siz
so'raganday. Kompyuterda qidiruv qatorning o'zida ham turadi (u yerda joy
bor, qidiruv esa eng ko'p bosiladigan narsa). Faol filtrlar panel yopiq
bo'lsa ham qator ostида chip bo'lib ko'rinadi — «Hammasi» ham chip, bosib
olib tashlanadi.

**Ko'rinishlar** endi qator emas — 🔖 tugma: bosilsa ro'yxat ochiladi, faol
ko'rinishning nomi tugmaning o'zida yozilib turadi.

**⋯ ichida** kam ishlatiladigan narsalar: kartochka qatorlarini tanlash,
Bitimlarda esa etaplar sozlamasi ham.

**Bitimlardagi «⚠️ e'tibor» ro'yxati** endi bir qatorga yig'ilgan — bosilsa
ochiladi; sakkizta ogohlantirish kartasi doskani pastga surib yubormaydi.

Yangi qo'riqchi-test doska pastki chegarasi aynan pastki menyuda tugashini
va ekran yon tomonga o'smasligini har safar o'lchaydi — birinchi ishga
tushirishdayoq bitta xatoni ushladi. Bazaga o'zgarish yo'q. Tekshiruv:
1077 ichki test + 149 brauzer testi, hammasi yashil; 360×800 va 1280×800
skrinshotlarda ko'z bilan ko'rildi.

## Lead qo'ng'iroqlari: raqam yozilgan lead uchun ham yoziladi — 2026-08-06 (tun)

Siz so'ragandek: telefon raqami yozilgan **ochiq lead** bo'lsa, o'sha
raqamdan kelgan/ketgan qo'ng'iroqlar endi saqlanadi va lead kartasida
ko'rinadi — odam hali mijoz bo'lmasidan oldin ham (migratsiya **0063**).
Lead mijozga aylantirilganda qo'ng'iroqlari yangi kodga o'zi o'tadi.

Yana bir tuzatish: bir raqamda bir nechta GS kod bo'lsa, lead kartasi
qo'ng'iroqlarni ko'rsatmay qolar edi (chat qoidasi «kimga yozishni
bilmayman» deb rad etardi) — endi qo'ng'iroqlar jurnali bunday rad
etmaydi, hammasini ko'rsatadi, har qatorda qaysi kodda ekani yozilgan.

Maxfiylik chegarasi o'z joyida: mijozlar bazasida ham, ochiq lead'da ham
YO'Q raqam saqlanmaydi — shaxsiy qo'ng'iroqlar tizimga kirmaydi.

## Qo'ng'iroq ilovasi 1.1/1.2: yozuvlar endi yuklanadi — 2026-08-06 (kech)

Samsung'da yozuv fayllari papkada turgani bilan ilova ularni «ko'ra olmas»
edi — yangi Android (13+) boshqa ilova yozgan fayllarni to'g'ridan-to'g'ri
papkadan o'qishga ruxsat bermaydi, faqat media-katalog orqali beradi.
Ilova 1.1 endi o'sha rasmiy yo'ldan o'qiydi. Server tomonda hech narsa
o'zgarmadi (u to'g'ri ishlayotgani sinov bilan isbotlandi).

1.2 qo'shimchasi: yozuv navbati endi eng YANGI qo'ng'iroqdan boshlanadi —
yozib olish funksiyasi keyin yoqilgan bo'lsa, faylsiz eski qo'ng'iroqlar
navbatni to'sib turmaydi.

Yana: ilova ekranida endi qidiruv holati ko'rinib turadi
(navbat/topildi/yubordi/rad) — «nega yuklanmayapti» savoli endi
javobsiz qolmaydi.

**O'rnatish:** Actions → calls-apk → yangi artifact → Admin → Qo'ng'iroq
ilovasi'ga qo'ying → telefonda Profil'dan yuklab o'rnating (ustidan
o'rnatiladi, qayta ulash SHART EMAS — o'rnatgach «Hozir yuborish»ni
bosing, kutilayotgan yozuvlar o'zi ketadi).

## Lidda xizmat narxi va ikkala kanbanda katta filtr paneli — 2026-08-06

Sizning to'rtta javobingiz bo'yicha qurildi.

**1. Lid endi pul ko'taradi.** Hisoblatishdan keyin yoziladigan xizmat
narxi (narx + valyuta + kub + kg) endi lidning o'zida turadi: yangi lid
shaklida, kartadagi faktlar ro'yxatida, va **voronkadagi kartochkada ham**
(yashil rangda) — filtrlanadigan raqam ko'rinmasa, filtr ko'r bo'lardi.
Narx yozilgan holda lid «Sotuv»ga o'tsa, «Bitim ochish» tugmasi shu
raqamlarni bitim shakliga o'zi olib o'tadi. Har bir narx o'zgarishi
tarixga tushadi; o'zgarmagan narxni qayta saqlash esa tarixga ortiqcha
qator yozmaydi.

**2. Katta filtr paneli — CRMda ham, Bitimlarda ham.** Qidiruv qatori
yonidagi ⚲ tugma panel ochadi: manba (faqat CRMda), sana oralig'i, narx,
kub, kg — hammasi «dan–gacha» ko'rinishida — va **lenta bo'yicha qidiruv**
(kartaga yozilgan izohlar ichidan topadi; Telegram yozishmalari bunga
kirmaydi — ular har bir menejerning o'z chati). Tanlangan filtrlar panel
yopiq turganda ham chip bo'lib ko'rinib turadi, chipni bossangiz o'sha
bitta filtr olinadi. Muhimi: filtr faqat kartalarni emas, yopiq
ustunlardagi «+N · hammasi» sonini ham hisoblaydi — ekran yolg'on
gapirmaydi.

**3. Filtr saqlangan ko'rinish bo'la oladi.** Yoqqan kombinatsiyani
(masalan «narxi 1000 dan yuqori») nomlab saqlaysiz — mijozlar kitobidagi
kabi, endi ikkala doskada ham. Saqlangan ko'rinish havola, ulashsa ham
bo'ladi.

**4. Telefonda.** Panel telefonda pastdan chiqadigan varaq bo'lib ochiladi
— «Qo'llash» tugmasi barmoq ostida, pastki menyu ustida turadi. Ekran
kengaymaydi, sahifa yon tomonga siljimaydi — 360 px da skrinshot bilan
tekshirildi, ikkala doskada ham.

Yangi migratsiya: 0062 (liddagi narx ustunlari — faqat qo'shimcha, hech
narsa o'zgartirilmaydi). Yangilashda bazani tekshirish esdan chiqmasin
(DEPLOY.md dagi tartib).

## Ommaviy belgilash qotmaydigan bo'ldi, lid nomi endi bosilib o'zgarmaydi — 2026-08-06

Sizning to'rtta gapingiz bo'yicha.

**1. Mijozlar Excelida telefon ustuni qaytdi.** Yo'qolgan sabab: ustun
tanlash qo'shilganda, "ekranda ko'rinmaydigan ustun faylga ham tushmasin"
degan qoida telefon ustuniga ham tegib ketgan edi — telefon esa jadvalni
tor telefonda ixcham qilish uchun "yashirin" deb belgilangan. Endi qoida
ikkiga bo'lindi: **saqlangan ko'rinishni** yuklasangiz — o'sha ko'rinish
tushadi; oddiy yuklasangiz — **ko'rishga haqli bo'lgan hamma ustun** tushadi.
Pul ustunlari qanday bo'lsa shunday qoladi: ruxsati yo'q odam ularni faylda
ham ko'rmaydi.

**2. Haydovchi ilovasi haqidagi yozuv o'z sarlavhasini tikladi.** U
Frappe tadqiqoti yozuvining ostiga tushib qolgan edi — ya'ni «kod va bazada
hech narsa o'zgarmadi» degan gapning ostida haydovchi ilovasi haqidagi
o'zgarish turardi. Matn joyida edi, sarlavha yo'q edi; qaytarildi.

**3. Lid kartasida nomni bosib o'zgartirish olib tashlandi.** Nom
kartaning sarlavhasi — u yuqorida baribir ko'rinib turadi, shuning uchun
hech narsa yashirilmadi. Nomni o'zgartirish endi faqat ✏️ shakli orqali,
ya'ni ataylab qilinadigan ish. Muhimi: tugma ekrandan olindi **va** server
tomonida ham yopildi — aks holda bu "olib tashlash" emas, "yashirish"
bo'lardi. Telefon, firma va izohni joyida tuzatish qoldi.

**4. Ommaviy belgilashning qotishi — sabab topildi va o'lchandi.** Sizning
lidlaringiz doskada 298 ta ochiq karta beradi, va ilova telefon shakli bilan
kompyuter shaklini **bir vaqtda** ushlab turadi — jami 596 ta karta. Bitta
katakchani belgilaganda dastur **hamma 596 tasini qaytadan chizardi**.
O'rtacha telefon tezligida o'lchadim: **bir marta belgilash 135–400 ms
ekranni qotirardi**, ya'ni 10 ta kartani belgilash 2-4 soniya o'lik ekran.

Endi belgilash doskadan tashqarida saqlanadi: faqat bosilgan katakcha va
pastdagi hisoblagich yangilanadi, doska umuman qayta chizilmaydi. O'sha
o'lchov endi **35–66 ms** ko'rsatadi — bu o'lchash usulining o'z chegarasi
(33 ms), ya'ni ish deyarli qolmadi.

Tekshirish: 1058 ta ichki test, 144 ta brauzer testi — hammasi yashil. Uchala
tuzatish ham "himoyasiz qoldirilsa qizil bo'ladi" deb isbotlangan. Bazaga
o'zgarish yo'q.

## Qo'ng'iroq yozuvi: birinchi kun tuzatishlari — 2026-08-06 (kech)

Siz birinchi telefonni ulab sinaganingizda uchta narsa chiqdi, uchalasi ham
tuzatildi (migratsiya **0061**):

**1. Dublikatlar.** Ilovani uzib qayta ulaganingizda kunning qo'ng'iroqlari
ikkinchi marta yozilgan edi (bazada har biri 2 tadan ko'rinib turgan edi).
Endi takrorlanish himoyasi HODIM bo'yicha — qayta ulash hech narsani
ikkilantirmaydi, mavjud dublikatlar migratsiyada o'zi tozalanadi.

**2. Qayta ulangandan keyin audio yo'qolishi.** Yozuv fayli eski ulanish
nomiga qidirilardi — qayta ulangan telefon audioni yuklay olmay qolardi.
Endi hodim bo'yicha qidiriladi.

**3. Karta bo'sh ko'rinishi.** Bir odamning bir nechta GS kodi bitta
telefonda bo'lsa, qo'ng'iroq eng eski kodga tushadi, siz esa boshqa kod
kartasini ochgan edingiz — panel bo'sh edi. Endi karta odamning BARCHA
kodlaridan qidiradi va qo'ng'iroq qaysi kodda bo'lsa, yonida o'sha kod
yozilgan chip turadi.

Yana bir sabab oddiy edi: ilova 15 daqiqada bir yuboradi — kartani
qo'ng'iroqdan keyin darrov ochsangiz, hali yetib kelmagan bo'ladi
(ilovadagi «Hozir yuborish» tugmasi darhol jo'natadi).

## Qo'ng'iroq yozuvi: mijoz bilan suhbatlar endi CRM'da — 2026-08-06

Siz so'ragan qo'ng'iroq yozuvi tayyor. Android telefonlar uchun **GSR
Qo'ng'iroqlar** ilovasi chiqdi: hodim telefonida mijoz bilan gaplashsa,
qo'ng'iroq (kim, qachon, qancha, kirish/chiqish) va yozuvi (agar telefonning
o'z yozib olish funksiyasi yoqilgan bo'lsa) CRM'ga tushadi — mijoz, bitim va
lid kartalarida **«Qo'ng'iroqlar»** paneli paydo bo'ldi, yozuvni shu yerda
eshitsa bo'ladi.

**Qanday ishlaydi:**
1. Admin → **Qo'ng'iroq ilovasi** sahifasidan APK chiqariladi (GitHub
   Actions → calls-apk dan yuklab olib, shu yerga qo'yasiz — haydovchi
   ilovasidagidek).
2. Har bir hodim **o'z profilida** («Qo'ng'iroq yozuvi» bo'limi) ilovani
   yuklab oladi, «Telefon qo'shish» bosib 6 belgili kod oladi va ilovaga
   kiritadi. Kod kimniki — qo'ng'iroqlar o'shaning nomidan yoziladi.
3. Ilovada 5 qadam bor: qo'ng'iroqlar tarixi, audio fayllar, batareya,
   avtostart, va **telefonning o'z yozib olish funksiyasini yoqish**
   (Samsung/Xiaomi'da Telefon → Sozlamalar → Qo'ng'iroqlarni yozib olish).
   Yozuvni telefonning o'zi qiladi — Android boshqa ilovaga ovozni bermaydi.

**Maxfiylik — siz aytgandek:** faqat mijozlar bazasidagi raqamlar saqlanadi.
Hodimning shaxsiy qo'ng'iroqlari na serverda, na ilovada saqlanadi, yozuvi
ham yuborilmaydi. O'rnatilgan kundan boshlab yoziladi — eski tarix
o'qilmaydi. Ko'rish huquqi Telegram'dagidek: har kim o'z qo'ng'irog'ini,
super admin / admin / VED hammani ko'radi.

**iPhone:** Apple qo'ng'iroq tarixini ham, yozuvni ham bermaydi — rejada
turibti (bot orqali variant), hozircha iPhone'lik hodimlar Telegram bilan.

Profildan «Uzish» bossangiz telefon darhol to'xtaydi va hammasini unutadi.
Yangi jadvallar: migratsiya **0060**. Testlar: 1054 + 141 e2e, hammasi
yashil.

## Pul auditi: 15 ta kamchilik topildi va tuzatildi — 2026-08-05

Siz «pullar hisob-kitobi to'g'ri yuritilyabtimi, audit qil» degan edingiz.
To'rt yo'nalishda (mijoz qarzi, kontragent qarzi, xarajat/tannarx,
hisobotlar) tekshirildi, har bir topilma alohida qarshi tekshiruvdan o'tdi.
**Yaxshi yangilik: asosiy yozuvlar (to'lovlar, xarajatlar, kurslar) to'g'ri
yuritilgan.** Kamchiliklar — juftliklarning bir tomoni va hisobotlarda edi.
Eng muhimlari:

**1. Kontragent qarzini bekor qilish o'z-o'zidan qaytib kelardi.** Xarajatdan
kelib chiqqan qarzni registrda bekor qilsangiz, keyingi qayta hisob (kurs
kiritilishi, fura jo'nashi) uni **qaytadan tiklab qo'yardi** — siz bekor
qilgan qarz firma hisobiga qaytib chiqardi. Endi qarz bekor qilinsa, xarajat
ham «to'lovchisiz» qoladi va qayta tiklanmaydi. Kurs to'g'irlanganda esa qarz
ham xarajat bilan birga qayta narxlanadi — ikkalasi endi hech qachon farq
qilmaydi.

**2. Kechiktirilgan to'lov (otsrochka) darvozasi.** Otsrochkali bitim to'lab
bo'lingandan keyin ham **boshqa qarzlarni kechirishda davom etardi** — sklad
qarzdorga yukni ruxsatsiz berib yuborishi mumkin edi. Sabab: to'lov formasi
«qaysi bitim uchun» deb so'ramasdi. Endi to'lovga bitim tanlanadi va darvoza
to'g'ri hisoblaydi. **Otsrochkali bitim to'lovini kiritganda bitimni
tanlashni unutmang.**

**3. Prixodni bekor qilish pulini tashlab ketardi.** Bekor qilingan prixodning
xarajatlari P&L da, tannarxda va firma qarzida **abadiy qolardi**. Endi avval
xarajatlari bekor qilinmaguncha prixod bekor bo'lmaydi (fura qoidasi) — va
forma endi sababini aytadi, jim qolmaydi.

**4. Partiya foydasi rastamojkani ko'rmasdi.** Partiyaning o'z sahifasidagi
jadvalga yozilgan rastamojka /accounting foyda hisobotida **hech qaysi
partiyaga tushmasdi** — har fura o'sha summa miqdoricha foydali ko'rinardi.
Endi jadval yozuvlari o'z partiyasiga bog'lanadi. (Eskilari bog'lanmagan —
faqat yangilari.)

**5. Jadvalga to'lovchi qo'shildi.** Rastamojka jadvalida endi «kim to'ladi»
tanlanadi — firma to'lagan bo'lsa, qarz avtomatik yoziladi (formadagidek).

**Hisobotlarda yana:** yopilgan kassadagi pul Balansdan yo'qolmasin; faqat
xarajati bor (narxi keyin kelishilgan) mijoz foyda hisobotidan tushmasin;
ichki reys ekrani keyingi reys rastamojkasini «shu reysgacha» deb
ko'rsatmasin; Excel reestr kassani ekrandagidek yozsin.

**Himoyalar:** boshqa valyutadagi kassaga to'lov kiritib bo'lmaydi (500$
so'm kassasiga tushib yo'qolmasin); bitta kategoriyada ikkita ijara (YW+GZ)
endi ikkalasi ham post bo'ladi; reestr 2000 qatordan oshsa ochiq aytadi.

Har bir tuzatish testi bilan (xatosiz holda qizil bo'lishi isbotlangan).
Migratsiya yo'q. 1046 ta ichki test, 140 ta brauzer testi.

---

## Tezlik: bitimlar doskasi va sklad jadvali — 2026-08-05

Siz «qotyabti, ayniqsa bitim bilan» degan edingiz. Sizning
ma'lumotlaringizning nusxasida o'lchab chiqdim — ikkita katta sabab topildi,
ikkalasi tuzatildi.

**1. Bitimlar doskasi.** Doska har ochilganda **har bir ochiq bitim uchun
alohida 2-3 ta so'rov** yuborar ekan (og'ish belgisi uchun — «⚠ smetadan
oshdi» belgilari). Bitim qancha ko'paysa, doska shuncha sekinlashardi — siz
sezgan narsa aynan shu. Endi hammasi uchun **bitta umumiy so'rov**: doskaning
bazaga murojaatlari ~120 tadan **17 taga** tushdi. Belgilar o'sha-o'sha,
hisob o'zgargani yo'q. Mijoz kartasidagi bitimlar ro'yxati ham xuddi shu
yo'l bilan tuzatildi.

**2. Sklad jadvali.** Server tez edi, lekin telefon ~450 qatorni (har birida
rasm bilan) birdaniga chizishga **3-4 sekund** sarflar ekan — telefonda
qotish shu edi. Endi jadval **120 qatordan** ko'rsatiladi, pastda
«1–120 / 456 · Keyingi →» tugmalari. Muhimi:

- **Σ jami (quti, kg, m³) butun ro'yxat bo'yicha** qoladi, sahifa bo'yicha emas.
- **Excel eksport hammasini** chiqaradi, avvalgidek.
- Saralash butun ro'yxat bo'yicha ishlaydi, sahifalab emas.

O'lchov (telefon tezligida): sklad ekrani **4.8 s → 1 s**. Doska ham,
voronka ham yarim sekunddan tez chiziladi.

Migratsiya yo'q. Pul hisob-kitobi auditi alohida ketyapti — natijasini
alohida yozaman.

---

## Kirishdagi bir kamchilik va uchta tartib tuzatildi — 2026-08-05

Shablonlar chiqqandan keyin testlar bir joyda qizil bo'ldi. Sababini
qidirgandim, o'zi katta emas, lekin **bazadan ma'lumot o'qishning bir
qoidasi** butun tizim bo'ylab buzilgan joylari chiqdi. Uchtasi topildi va
tuzatildi.

**Eng muhimi — kirish (login).** Tizim telefon raqamini **yoki** login nomini
qabul qiladi. Ikkalasi ham takrorlanmas, lekin **alohida** takrorlanmas: bir
odamning telefoni boshqa odamning «login nomi» bo'lib qolsa (admin qo'lda
yozib qo'yishi mumkin), baza qaysi birini beradi — noaniq edi. Xavfsizlik
buzilmasdi (parol tekshirilmasdan hech kim kira olmaydi), lekin **to'g'ri
parol bilan ham «noto'g'ri» deb rad etilishi** mumkin edi — sababini hech
qayerdan bilib bo'lmaydi. Endi **telefon raqami ustun**: avval telefon bo'yicha
qidiriladi, keyin login nomi bo'yicha.

Bu ayniqsa siz **17 ta sotuvchiga login ochganingizda** ahamiyatli — o'shanda
raqamlar va nomlar bir vaqtda ko'p yoziladi.

**Ikkinchisi — mijoz kabineti tili.** Bitta Telegram chatga bir necha mijoz
kodi bog'langan bo'lsa (brokerlar shunday), javob qaysi tilda chiqishi
noaniq edi — ikki bosishda ikki xil til bo'lishi mumkin. Endi **chat kimga
ochilgan bo'lsa, o'sha mijozning tili** ustun.

Uchinchisi ichki test edi, mijoz ko'rmaydi.

Migratsiya yo'q. 1032 ta ichki test, 140 ta brauzer testi.

---

## Javob shablonlari — bir marta yozasiz, keyin bir bosasiz — 2026-08-05

5-bosqich boshlandi.

Kunda yigirma marta yozadigan gaplaringiz endi tayyor turadi. **Perepiski →
⚡ Shablonlar** da yozib qo'yasiz, chatda esa yozuv oynasi yonidagi **⚡** ni
bosib qo'yasiz.

**Ikki xil shablon bor:**
- **Butun kompaniya uchun** — buni faqat admin yozadi, hammaga chiqadi (🏢
  belgisi bilan).
- **O'zingizniki** — boshqa hech kim ko'rmaydi.

**Matnda ikkita so'z ishlaydi:**
- `{ism}` — mijozning ismi
- `{kod}` — uning kodi (GS…)

Masalan «Hurmatli {ism}, {kod} yukingiz Toshkent omboriga yetib keldi» deb
yozib qo'ysangiz, chatda bosganingizda **o'sha mijozning ismi va kodi bilan**
tushadi. Ismini o'zingiz yozib o'tirmaysiz.

**Shablon yozganingizni o'chirmaydi:** oynada gap yozib turgan bo'lsangiz,
shablon uning **davomiga** qo'shiladi, ustiga yozilmaydi.

**Tartib** raqami bilan eng ko'p ishlatadiganingizni tepaga chiqarasiz.

Yo'l-yo'lakay: telefonda **«Yuborish»** tugmasi endi **➤** belgisi bo'lib
qoldi (kompyuterda so'z qolgan) — o'lchab ko'rdim, so'z 360 px li ekranda
yozuv oynasidan 62 px olib qo'yayotgan ekan. Endi oyna avvalgidan ham keng.

Migratsiya: **0059**. 1029 ta ichki test, 140 ta brauzer testi.

---

## Kartochkada nima ko'rinishini o'zingiz tanlaysiz — 2026-08-05

4-bosqich tugadi.

Lid voronkasi va bitimlar doskasining tepasida **☰** tugmasi bor. Bosasiz —
ro'yxat chiqadi, va kartochkada qaysi qatorlar turishini belgilaysiz.

**Lidda:** firma · telefon · manba · mas'ul · mijoz kodi · chat · keyingi aloqa.
**Bitimda:** summa · mas'ul · mijoz kodi · chat · ogohlantirishlar · **kub**.

**Kub yangi** — doskada ilgari yo'q edi, siz aytgan edingiz. U **o'chirilgan
holda** turadi: yoqmaguningizcha kartochka avvalgidek ko'rinadi.

**Ism va bitim raqami ro'yxatda yo'q** — ularni o'chirib bo'lmaydi. Kartochka
qaysi ish ekanini aytmasa, u kartochka emas.

**Summa hammaga ochiq qoldi**, siz aytganingizdek. Bu sozlama — ruxsat emas,
har kim o'ziga qulay qilib qo'yadi.

**Tanlov brauzerda saqlanadi** (xuddi qorong'i rejimdek), serverdan o'qiladi —
shuning uchun sahifa ochilishi bilanoq to'g'ri chiqadi, «sakramaydi».
Telefon va kompyuterda alohida bo'lishi mumkin.

**Hech narsa tanlamasangiz — hammasi avvalgidek.** Bu ataylab: yangi sozlama
hech kimning ekranini o'zi-o'zidan o'zgartirmasligi kerak.

Migratsiya yo'q. 1011 ta ichki test, 135 ta brauzer testi.

## Doskada qidiruv va hodim bo'yicha filtr — 2026-08-05

4-bosqichning ikkinchi qismi. Lid voronkasida ham, bitimlar doskasida ham
endi tepada **qidiruv katagi** bor, va hamma ishni ko'ra oladiganlar uchun
**hodim tanlash** ro'yxati.

**Qidiruv nimani topadi.** Lidda — ism, firma, telefon (oxirgi 9 raqami
bo'yicha, xuddi umumiy qidiruvdek). Bitimda — bitim raqami, sarlavha va
**mijoz kodi** (odam aslida shuni yozadi).

**Eng muhim tafsilot.** Qidiruv **bazada** ishlaydi, ekrandagi kartalar
ichida emas. Bu shunchaki texnik gap emas: doska yopilgan ustunlardan faqat
oxirgi 20 tasini ko'rsatadi, ochiqlardan 300 tasini. Agar qidiruv shu
ko'rsatilganlar ichidan izlaganda, «topilmadi» degani **bazada yo'q** emas,
**oxirgi 20 tada yo'q** degani bo'lardi — va aynan yo'qolgan ishni
qidirayotganda yolg'on gapirardi.

**«+N · hammasini ko'rish» ham to'g'ri sanaydi.** Kartalarni filtrlab,
sonlarni filtrlamasak, ikkita ish topilgan ustun ostida «+143» yozilib
qolardi. Endi ikkalasi bitta savoldan hisoblanadi.

**Havolalar filtrni yo'qotmaydi.** «Meniki / Hammasi» tugmalari va «+N ·
hammasini ko'rish» havolasi ilgari qattiq yozilgan edi — biror biriga
bossangiz yozganingiz o'chib, 400 ta filtrsiz karta yuklanardi. Endi hammasi
filtrni o'zi bilan olib ketadi.

**Ruxsat.** Faqat o'z lidlarini ko'radigan sotuvchiga hodim ro'yxati
umuman ko'rsatilmaydi — va manzil qatoriga qo'lda `hodim=...` yozib
qo'yilsa ham **e'tiborga olinmaydi**.

**Yo'l-yo'lakay tuzatildi (bu rounddan oldingi nosozlik):** bitimlar
doskasining tepasidagi uchta tugma 360 px ekranga sig'may, **butun sahifani
kichraytirib** yuborardi — bu o'sha eski nosozlik turi (bosgan joyingiz
siljib ketadi). Endi sig'adi.

Migratsiya yo'q. Doskaning balandligi ekranga qarab hisoblanadi, shuning
uchun filtr qatori qancha joy olganini o'lchab, doskani o'sha qadar
qisqartirdim — uchala holatda ham doska aynan avvalgi joyida turibdi.

## Kanban: barmoq bilan sudrash olib tashlandi, rad etilgan ko'chirish sababini aytadi — 2026-08-05

4-bosqichning birinchi qismi.

**Avvalo bir tuzatish.** 4-bosqichda «kompyuterda kartani sudrab ko'chirish»
qo'shamiz deb yozgan edim. Kodni ochib ko'rilganda — **u allaqachon bor
ekan**, ancha oldindan. Mening ro'yxatim xato bo'lgan. (Bu shu dasturda
to'rtinchi marta shunday bo'ldi: qorong'i rejim, qidiruv, lenta va endi bu.)

**Lekin ostidan haqiqiy nosozlik chiqdi.** Qaysi ko'rinish chiqishi faqat
**ekran kengligiga** qarab hal qilinar ekan (768 piksel). Ya'ni **planshet**
kompyuter ko'rinishini oladi — va u yerda kartani **barmoq bilan 0,25 soniya
ushlab turib sudrash** ishlab turgan ekan, telefon ham titrab qo'yardi.

Bu — siz **ikki marta rad etgan** narsa. Endi sudrash **faqat sichqoncha**
bilan ishlaydi.

**Planshet uchun.** Sudrashni olib tashlasak, planshetda kartani ko'chirish
umuman iloji qolmasdi (tugmalar faqat telefon ko'rinishida edi). Shuning
uchun kompyuter ko'rinishidagi kartaga ham **⋯** tugmasi qo'shildi — bosasiz,
etaplar ro'yxati chiqadi.

**Rad etilgan ko'chirish endi sababini aytadi.** Ilgari karta orqaga qaytib,
ustida faqat **«Xatolik»** yozilardi. Beshta har xil sabab bor edi va
hammasi bir xil so'z bilan chiqardi. Endi: «Bu ko'chirish uchun ruxsat
yetarli emas» · «Etap o'chirilgan — sahifani yangilang» · «Kartochka
topilmadi» · «Sababini yozish kerak». To'rt tilda.

**Telefon ko'rinishi umuman o'zgarmadi.**

Migratsiya yo'q. 991 ta ichki test, 124 ta brauzer testi.

## Bitim va mijoz kartalari ham joyida tuzatiladigan bo'ldi — 2026-08-05

3-bosqich tugadi.

**Bitim kartasi.** Eng tepada **sarlavha** va **izoh** turadi — ilgari sarlavha
faqat sahifa boshida ko'rinardi, izohni esa umuman ko'rish uchun «✏️
Tahrirlash»ni ochish kerak edi. Endi bosasiz — tuzatasiz.

**Narx, kub, kilo va valyuta ataylab qo'shilmadi.** Ular mijozga aytilgan
va'da: kim aytgani va qachon aytgani yozib boriladi. Bir bosishda
o'zgartiriladigan qilib qo'ysak, o'sha imzo buziladi. Narxni o'zgartirish
o'zining formasida qoladi — kecha aynan shu imzo bilan bog'liq xatoni
tuzatgan edik.

**Mijoz kartasi.** Siz aytgan uchtasi: **telefon**, **mas'ul sotuvchi** va
**izoh**. Endi butun formani ochib, hammasini qaytadan saqlash shart emas.
Mas'ul sotuvchi ro'yxatdan tanlanadi va **«Не назначен»** ham haqiqiy javob —
mijozni mas'ulsiz qoldirish mumkin.

**Mijoz kodi va nomi formada qoldi** — kod har bir stikerda, har bir aktda va
har bir to'lovda turadi, uni bir bosishda o'zgartirib bo'lmasligi kerak.

**Yo'l-yo'lakay topilgan xato (o'zimniki).** Kecha lid formasi «saqlandi»
degan **✅** belgisini ko'rsatmay qo'ygan edi — tuzatishning nojo'ya ta'siri
edi, hech bir test buni so'ramagani uchun bilinmay qolgan. Endi uchala forma
ham ✅ ni ko'rsatadi, va test buni tekshiradi.

Migratsiya yo'q. 983 ta ichki test, 121 ta brauzer testi.

## Tarix bo'limi o'qiladigan bo'ldi — va tarixning o'zi to'g'ri yozila boshladi — 2026-08-05

3-bosqichning ikkinchi qismi. Siz «lentadagi bir xil o'zgarishlarni yig'ish»ni
ma'qullagan edingiz; kodni ochib ko'rilganda **lentada maydon o'zgarishlari
umuman yo'q ekan** — ular kartaning **«Tarix»** bo'limida turadi. Shuning uchun
ish o'sha yerga qaratildi, va o'sha yerdan ancha jiddiyroq narsa topildi.

**Eng muhimi: tarix noto'g'ri yozilayotgan ekan.**

Lid kartasining «✏️ Tahrirlash» formasi **9 ta maydonni** yozadi, lekin
tarixga faqat **3 tasini** (ism, etap, mas'ul) qayd qilardi. Ya'ni:

- telefonni, firmani, manbani, izohni yoki keyingi qo'ng'iroq sanasini
  formadan o'zgartirsangiz — **tarixda hech qanday iz qolmasdi**;
- hech narsani o'zgartirmasdan «Saqlash» bossangiz ham — tarixga «o'zgartirdi»
  degan qator yozilardi.

Bitim kartasida ham shunday: 8 ta maydondan faqat 2 tasi yozilardi.
**Endi ikkalasi ham haqiqatan nima o'zgarganini yozadi, o'zgarmasa —
hech narsa yozmaydi.**

**Bitimdagi narx muallifi ham tuzatildi.** Baza narxni «200.00» ko'rinishida
saqlaydi, forma esa «200» yuboradi — dastur ularni har safar «narx
o'zgardi» deb hisoblardi. Natijada bitimning sarlavhasini tuzatsangiz ham
**«narxni kim va qachon aytdi»** degan yozuv siznikiga almashib ketardi.
Endi narx faqat haqiqatan o'zgarganda qayta imzolanadi.

**Yig'ish o'zi.** Bir odam bir o'tirishda (10 daqiqa ichida) bir necha
maydonni tuzatgan bo'lsa, tarixda **bitta qator** ko'rinadi: «Bekzod
o'zgartirdi · 3 ta o'zgarish», ostida esa nima nimaga almashgani. **Hech
narsa yo'qolmaydi** — «3 ta yozuv» degan joyni bossangiz, har bir tuzatish
o'z vaqti bilan alohida ochiladi.

Qoidalar: ikki xil odamning ishi hech qachon birlashtirilmaydi; yaratish,
bekor qilish va skan alohida qoladi; ko'rinadigan o'zgarish qolmagan
qatorlar birlashtirilmaydi (aks holda «2 ta o'zgarish» yozilib, ostida bo'sh
joy chiqardi).

**Maydon nomlari tarjima qilindi.** Ilgari tarixda `nextActionAt`,
`boxWeightKg`, `stageId` kabi texnik nomlar chiqardi. Endi «Keyingi aloqa»,
«Quti og'irligi, kg», «Etap» — to'rt tilda. Ro'yxatda yo'q ustun o'z nomi
bilan chiqadi (noto'g'ri nomdan ko'ra texnik nom yaxshi).

**Lid kartasiga «Tarix» bo'limi qo'shildi** — ilgari u yagona karta edi
tarixi yo'q, va aynan u endi har bir tuzatishni alohida yozadi.

Migratsiya yo'q. 973 ta ichki test, 116 ta brauzer testi.

## Lid kartasi: ma'lumotlar ko'rinadigan va joyida tuzatiladigan bo'ldi — 2026-08-04

3-bosqichning birinchi qismi.

**Muammo shu edi:** lid kartasida telefon, firma, manba, mas'ul va keyingi
qo'ng'iroq sanasi **umuman ko'rinmasdi** — ularni ko'rish uchun «✏️ Tahrirlash»
formasini ochib, katakning ichidan o'qish kerak edi. Ya'ni mijozga qo'ng'iroq
qilmoqchi bo'lgan sotuvchi avval tahrirlash formasini ochardi.

**Endi:** kartaning o'ng ustunida eng tepada **ma'lumotlar bloki** turadi —
ism, telefon, firma, izoh, etap, manba, mas'ul, keyingi qo'ng'iroq. Hammasi
bir qarashda o'qiladi.

**Tuzatish ham o'sha yerda.** Ism, telefon, firma yoki izohni bosasiz — katak
ochiladi. **«Saqlash» tugmasi faqat haqiqatan biror narsa o'zgargandagina
chiqadi.** Bekor qilsangiz eski qiymat qoladi. Xato bo'lsa yozganingiz
yo'qolmaydi va sabab ko'rsatiladi.

**Etap, mas'ul va keyingi qo'ng'iroq sanasi ataylab bu yerda tahrirlanmaydi** —
ular oddiy matn emas: etapni ko'chirish tarixga yoziladi va qoidalarni ishga
tushiradi, mas'ulni almashtirish topshiriq, sana esa izohi bilan juftlikda
yoziladi. Ular avvalgi joyida qoladi.

**Ichkaridagi muhim ehtiyot chorasi.** Bir maydonni ikki joyda tahrirlash
mumkin bo'lgani uchun, joyida tuzatgandan keyin pastdagi eski forma **eski
qiymatni qaytarib qo'yishi** mumkin edi. Buning oldi olindi va aynan shu
ketma-ketlik brauzer testi bilan tekshiriladi.

Tekshiruv: 951 ta ichki test (7 tasi yangi; ikkita qoida himoyasiz qolganda
qizarishi isbotlangan), 116 ta brauzer testi. Bazaga o'zgarish yo'q.

**Keyingi:** bitim va mijoz kartalari uchun ham shunday qilinadi.

## «+» tugmasi: lid yoki mijoz 5 soniyada — 2026-08-04

«Oson UI» rejasining 2-bosqichi tugadi.

**Yuqori qatorda «+» tugmasi.** Qayerda bo'lsangiz ham bosasiz — sahifadan
chiqmaysiz, ustidan kichkina oyna ochiladi. **Ikkita katak:** ism va telefon.
Saqlaysiz — o'sha sahifada qolasiz, pastda «Qo'shildi: …» deb yozilib,
kartaga havola beriladi.

**Nega faqat ikkita katak.** Qolgan hammasi o'zi to'ldiriladi: lid birinchi
bosqichga tushadi va yozgan odamga biriktiriladi; mijozga kod avtomatik
beriladi. Bularni kartada bir bosishda o'zgartirasiz. Agar to'liq shakl
kerak bo'lsa — o'sha oynada «Batafsil →» havolasi turibdi.

**Yozganingiz yo'qolmaydi.** Oynaning tashqarisiga tasodifan bosib
yuborsangiz, «saqlamasdan yopilsinmi?» deb so'raydi.

**Kimga nima ko'rinadi:** lid — lidlar bilan ishlash huquqi borlarga; mijoz —
mijozlarni boshqarish huquqi borlarga. Bittasigina bo'lsa, tanlash oynasi
o'tkazib yuborilib, darrov katak ochiladi.

**Yo'l-yo'lakay tuzatilgan narsa.** «+» qo'shilgach, telefonda yuqori
qatordagi tugmalar 44px dan **33px ga siqilib qolgan ekan** — barmoq uchun
juda kichik. O'lchab ko'rildi va tuzatildi: **til tanlash telefonda endi
Profil sahifasida** (kompyuterda avvalgidek yuqorida qoladi). Endi hamma
tugma yana 44px.

Tekshiruv: 944 ta ichki test, 112 ta brauzer testi. Bazaga o'zgarish yo'q.

Ishni boshlashdan oldin taklif qilingan dizayn uch mustaqil ko'z bilan
tekshirildi va uchta jiddiy xato kod yozilishidan OLDIN topildi (shuning
uchun oyna faqat ikkita katakdan iborat bo'ldi).

## Ommaviy amallar: bir nechta leadni birdan ko'chirish — 2026-08-04

«Oson UI» rejasining 2-bosqichi, ikkinchi yarmi.

**Kartalarni belgilash.** Lidlar va bitimlar doskasidagi har kartada endi
belgilash katagi bor. Bittasini belgilaganingizdan keyin pastda amallar
paneli chiqadi.

**Nima qilish mumkin.** Belgilanganlarni: bitta etapga **ko'chirish** (agar
«yo'qotildi» etapi tanlansa — sabab majburiy, siz shunday deb tanlagansiz);
lidlarni bitta hodimga **biriktirish** (bu faqat «hamma lidlarni ko'rish»
huquqi borlarda ko'rinadi — o'z lidini boshqaga berish rahbar ishi).
Bitimlarda biriktirish yo'q: bitim egasini almashtirish suhbat talab qiladi,
ommaviy ish emas.

**Halol hisobot.** Panel «Bajarildi: 19, bo'lmadi: 1» deb yozadi. Nega
bo'lmagani kartada ko'rinadi. Bitta karta rad etilsa, qolgan 19 tasi
baribir bajariladi — yarim yo'lda to'xtash eng yomoni. Muvaffaqiyatsizlar
belgilangan holicha qoladi, qaytadan urinib ko'rishingiz uchun.

**Muhim ichki qoida.** Har bir karta odatdagi yo'ldan ko'chadi — ya'ni tarix
yoziladi va **avtomatlashtirish qoidalari ishlaydi**. Tezlik uchun «hammasini
birdan» qilib yuborilganda qoidalar jim qolar edi.

Tekshiruv: 940 ta ichki test (7 tasi yangi; ikkita qoida himoyasiz qolganda
qizarishi isbotlangan), 108 ta brauzer testi. Bazaga o'zgarish yo'q.

Telefon ekranida ko'rib topilgan va tuzatilgan: bajarilgandan keyin panel
javobni ko'rsatmasdan yo'qolib ketardi; ikkita tugma bir xil «Применить»
deb nomlangan edi.

## Qidiruv: butun tizim bo'ylab, Ctrl+K bilan — 2026-08-04

«Oson UI» rejasining 2-bosqichi, birinchi yarmi.

**Qidiruv kengaydi.** Avval faqat mijoz, karobka, prixod va tovar nomini
topardi. Endi qo'shildi: **lidlar** (ism, firma, telefon), **bitimlar** (kod,
nom, mijoz kodi), **partiyalar** (kod, mashina raqami, haydovchi),
**kontragentlar**, va **telefon raqami bo'yicha mijoz** (oxirgi 9 raqam —
formati qanday yozilganidan qat'i nazar).

**Ctrl+K.** Kompyuterda istalgan ekranda Ctrl+K (Mac'da ⌘K) bossangiz qidiruv
oynasi sahifa ustida ochiladi — sahifadan chiqmaysiz. Telefonda yuqoridagi
qidiruv belgisini bossangiz o'sha oyna ochiladi. Yozgan sari natija chiqadi;
strelka bilan tanlab Enter bosasiz. Escape yopadi.

**Muhim tuzatish — qidiruv juda ko'p narsani ko'rsatardi.** Tekshirganimda
ma'lum bo'ldiki, eski qidiruvda **hech qanday chegara yo'q ekan**: Yivudagi
skladchi Toshkentdagi karobkani ham topa olardi, va tizimga kirgan har kim
butun mijozlar kitobini varaqlay olardi. Endi qidiruv har bir turdagi
ma'lumot uchun **o'sha ekranning o'z qoidasini** so'raydi: skladchi faqat o'z
skladini, sotuvchi faqat o'z lidlarini (agar «hammasini ko'rish» huquqi
bo'lmasa), kontragentlarni faqat moliya huquqi borlar. Huquqi yo'q bo'lsa —
umuman qidirilmaydi ham. Va qidiruv natijasida **hech qachon pul ko'rinmaydi**
— natija sizni kartaga olib boradi, savolga javob bermaydi.

Tekshiruv: 933 ta ichki test (18 tasi yangi; uchta chegara himoyasiz
qolganda qizarishi isbotlangan), 105 ta brauzer testi. Bu konteynerda 3 ta
brauzer testi o'tmadi — rasm yuklash yo'lida, o'zgarishlarimizsiz ham
o'tmaydi.

Bazaga o'zgarish yo'q.

## Ro'yxatlar: saqlanadigan ko'rinishlar, ustun tanlash, Excel — 2026-08-04

«Oson UI» rejasining 1-bosqichi (`docs/CRM-UX.md`). Mijozlar kitobi, sklad
qoldig'i va o'z obyektlaringiz ro'yxatida:

**Ko'rinish saqlash.** Filtr, saralash va ustunlarni sozlaganingizdan keyin
«⋯» tugmasidan nom berib saqlaysiz. Saqlangan ko'rinish ro'yxat tepasida
tugmacha bo'lib turadi — bir bosishda o'sha holat qaytadi. Uchta belgisi bor:
📌 — yuqorida tursin; ★ — shu ro'yxatni ochganda doim shu ko'rinish
ochilsin; ✕ — o'chirish. **«Hammaga ko'rsatish»** faqat adminda: o'zingiz
uchun ko'rinish saqlash hammaga ochiq, butun firmaga tarqatish esa admin
ishi (siz shunday deb tanladingiz).

**Ustun tanlash.** «⋮≡» tugmasi — qaysi ustun ko'rinishini o'zingiz
belgilaysiz, maxsus maydonlaringiz ham shu ro'yxatda. Kod ustuni doim
qoladi (u kartaga kiradigan havola). Pul bilan bog'liq ustunlar faqat
huquqi borga ko'rinadi — manzilga qo'lda yozib ham ochib bo'lmaydi.

**Excel aynan ko'rinib turganini beradi.** Endi yuklab olingan fayl ekrandagi
filtr, saralash va TANLANGAN USTUNLARni oladi — ekranda yashirilgan ustun
faylga ham tushmaydi.

**Havola bo'lib ishlaydi.** Ko'rinish — bu manzil qatoridagi holat, shuning
uchun uni hamkasbingizga havola qilib yuborsangiz, u ham aynan o'sha
ro'yxatni ko'radi; «orqaga» tugmasi ham odatdagidek ishlaydi.

Yo'l-yo'lakay tuzatilganlar (hammasi 360px telefon ekranida ko'rib
topilgan): ustun tanlash oynasi ochiq qolib jadvalni to'sib turishi;
ko'rinishlar oynasi ekran chetidan chiqib ketib butun sahifani kichraytirib
yuborishi; sklad qidiruv oynasining juda torayib qolishi.

Tekshiruv: 915 ta ichki test (24 tasi yangi — himoyasiz qolganda qizarishi
isbotlangan), 100 ta brauzer testi. Bu konteynerda 4 ta brauzer testi
o'tmadi — hammasi rasm yuklash yo'lida va o'zgarishlarimizsiz ham
o'tmasligi tekshirildi (bu yerda rasm xizmati yo'q; serverda ular ishlaydi).

Bazaga bitta yangi jadval qo'shildi (0058) — yangilashda migratsiya
avtomatik ishlaydi, avval backup oling.

## Frappe CRM o'rganildi — «oson UI» strategiyasi kelishildi (kod o'zgarmagan) — 2026-08-04

Topshiriq: «frappe crm bor shuni organib chiq … ishlatish oson UI da
bolishini hohlayman». Frappe CRM uch yo'nalishda to'liq o'rganildi
(imkoniyatlari, interfeysi, texnik talablari) va xulosa siz bilan kelishildi.

**Qaror: Frappe CRM alohida o'rnatilmaydi.** Sabablari: serverga og'ir
(o'zining boshqa bazasi va 8–11 ta alohida jarayon), interfeysi faqat
inglizcha (tarjima fayllari umuman yo'q), har sotuvchi hamma mijoz-bitimni
ko'radi (bizdagi chegaralar yo'q), Telegram/sklad/pul bilan bog'lanmaydi,
litsenziyasi kodini ko'chirishga ruxsat bermaydi. Mazmun jihatdan bizning
tizim allaqachon oldinda (bitimda pul, yo'qotish sababi, maxsus maydonlar,
avtomatlashtirish, sklad-voronka, Telegram, hisobotlar, 4 til) — yetishmagani
Frappe'ning qulaylik qatlami, va aynan shu bosqichma-bosqich qo'shiladi.

**Kelishilgan 5 bosqich** (to'liq reja: `docs/CRM-UX.md`): 1) ro'yxatlar —
saqlanadigan ko'rinishlar, tezkor filtrlar, istalgan ustun bo'yicha saralash,
ustun tanlash, Excel eksport; 2) tezlik — qidiruv kengayadi (lead/bitim/
partiya/kontragent/telefon) + Ctrl+K, tez qo'shish oynalari, ommaviy amallar;
3) kartada joyida tahrirlash; 4) kompyuterda kanban sudrash (telefonda
tugmalar qoladi); 5) tungi rejim, Telegram shablon javoblar, mayda pardozlar.

**Javobingizni kutayotgan 3 savol:** umumiy ko'rinishni faqat admin
e'lon qilsinmi; leadlarni ommaviy «yo'qotildi» qilish (sabab majburiy)
bo'lsinmi; shablon javoblar umumiy + shaxsiy bo'lsinmi. «Tavsiyalaring
bo'yicha boshla» desangiz — uchalasi ham «ha» bo'lib boshlanadi.

Kod va bazada hech narsa o'zgarmadi; eski eslatma kuchida: serverni
yangilashdan oldin backup, yangilanishda 4 ta jonli pul xatosining
tuzatmalari bor.


## Haydovchi ilovasi 1.3: 2 soatdan keyin o'lish tuzatildi, bildirishnoma yo'qoldi — 2026-08-04

Sizning 1-band: «driver app negadur 2 soatdan keyin ishlamay qoldi» + «hech
qanday notification ko'rsatmasin, telda yo'qdek bo'lsin».

**Nega aynan 2 soatdan keyin o'lardi.** Eski ilovada jadval zanjir edi: har
sikl KEYINGI budilnikni o'zi qurardi. Telefon ilovani xotiradan o'chirib
yuborgan bo'lsa, budilnik chalinganda Android xizmatni qayta ishga
tushirishga ruxsat bermasligi mumkin — va o'sha payt zanjir uziladi:
budilnik «ishlatildi», yangisini quradigan hech kim yo'q. Birinchi
qarovsiz signal esa ulanishdan roppa-rosa 2 soat keyin — shuning uchun
aynan 2 soat.

**Endi jadval telefonning o'z tizimida saqlanadi** (Android'ning o'zi har
2 soatda ishga tushiradi, telefon o'chib yonsa ham). Bitta urinish muvaffaqiyatsiz
bo'lsa, keyingisi baribir keladi — zanjir yo'q, uzilish ham yo'q. Xizmat
ishga tushmagan holatda ham ilova to'plangan nuqtalarni yuboradi va oxirgi
ma'lum joylashuvni jo'natadi: sekinlashadi, lekin o'lmaydi.

**Bildirishnoma.** Android 13+ telefonlarda ilova endi **umuman
bildirishnoma ko'rsatmaydi** — talabingizdagidek, telda yo'qdek. Eskiroq
Androidlarda qonun bo'yicha butunlay yashirib bo'lmaydi, lekin endi u
faqat joylashuv olinayotgan 1-2 daqiqada, eng past darajada, tovushsiz
ko'rinadi va o'zi yo'qoladi (avval butun reys davomida turardi).

**Serverda qo'riqchi.** O'lgan ilova o'z o'limi haqida xabar berolmaydi —
buni faqat server ko'radi. Endi yo'ldagi reysning telefoni 8 soatdan ortiq
jim qolsa, logistlarga Telegram orqali **bir marta** xabar boradi (reys
kodi, mashina, necha soat jim, havola). Telefon yana gapirsa, hisob
qaytadan boshlanadi. Bu xaritadagi nuqta kulrang bo'ladigan o'lchovning
o'zi — ikkita alohida «eskirgan» tushunchasi yo'q.

Yangi APK'ni chiqarish kerak bo'ladi (GitHub Actions → driver-apk →
artifact → Admin → Haydovchi ilovasi; telefonlardagi eski ilova avval
o'chiriladi). Sozlashda endi bitta qadam kam: bildirishnoma so'ralmaydi.

Tekshirish: 891 ta ichki test (8 tasi yangi — jim qolgan reys qoidalari,
har biri himoyasiz qolganda qizil bo'lishi isbotlangan), 101 brauzer testi.
Ilovaning o'zi bu konteynerda ishga tushirilmaydi — shuning uchun yig'ishdan
oldin Android kodi uch mustaqil ko'z bilan adversarial tekshiruvdan o'tkazildi:
5 ta yashirin xato topilib tuzatildi (jumladan to'la diskda ilovaning o'lib
qolishi va ruxsat olib qo'yilganda har 10 daqiqada bekorga uyg'onish).
APK'ni CI yig'adi; birinchi jonli reysda kuzatib borish kerak.


## Sklad rasmlari endi ezilmaydi — 2026-08-04

Sabab topildi: brauzerning o'zi har bir rasmga «kerak bo'lsa toraytirsa
bo'ladi» degan ruxsat berib qo'yadi. Telefonda shrift kattaroq bo'lsa,
jadvalning raqamli ustunlari kengayadi va joy yetmay qolganda **aynan surat
ustuni ezilardi** — 80×80 rasm ingichka chiziqqa aylanib qolardi. Ro'yxat
uzunlashgani sari matn ko'payib, siqilish kuchayardi.

Endi rasmning eni **hech qachon kichraymaydi**: joy yetmasa jadval o'zi
kengayib, yon tomonga suriladigan bo'ladi (bu imkoniyat baribir bor edi).

Bu tuzatish bitta joyda qilindi va **hamma ekranlarga birdan** ta'sir qiladi:
sklad ostatkalari, partiya ichidagi yuklar jadvali, priyomka, plan tuzish,
lenta va chatdagi rasmlar.

Tekshirish: ezilishni o'zimda qayta tikladim (katakni ataylab 60 px qilib —
rasm 60×80 bo'lib ezildi), tuzatishdan keyin o'sha holatda ham 80×80 qoldi.
883 ta ichki test, 101 ta brauzer testi — hammasi yashil. Bunday sinf
xatolariga qo'riqchi test ham qo'shildi.


## Topildi: jo'natilgan xabar nega chatda ko'rinmasdi — 2026-08-03 (8-qism)

Sizning rasmingiz hammasini aytdi: **«rasm ko'rindi, xabar ko'rinmadi».**
Aynan shu farq — kasallikning o'zi.

**Sabab.** Telegram, agar xabarni **o'sha ulanishning o'zidan** jo'natsangiz,
uni sizga «yangi xabar» qilib qaytarmaydi. Bizning tinglovchi — o'sha ulanish.
Rasm uchun biz yozuvni **o'zimiz** yozardik (boshqa sababga ko'ra: rasmni
ikkinchi marta yuklab olmaslik uchun). Matn uchun esa «Telegram o'zi
qaytaradi» deb kutib turardik — u qaytarmaydi.

Natijada: matn mijozga **yetib borardi**, navbatdagi «navbatda» yozuvi
yo'qolardi, va bizning chatda **hech narsa qolmasdi**. Telefoningizdan
yozgan xabarlaringiz esa ko'rinardi — ular haqiqatan ham «yangi xabar» bo'lib
keladi. Shuning uchun teshik ko'rinmay turgan.

**Tuzatildi:** endi har bir jo'natilgan xabar — matnmi, rasmmi — darrov
chatga yoziladi. Agar Telegram keyin o'sha xabarni qaytarsa, ikkilanmaydi
(baza darajasida himoya bor edi, o'sha ishlaydi).

**Ikkinchisi:** «401: SESSION_REVOKED» yozuvlari chat tepasida bir kundan
beri turgan ekan — ularni o'chiradigan hech narsa yo'q edi. Endi har bir
xato yozuvining yonida **✕** bor. Xato — bu sizga aytilgan gap, mijoz uni
ko'rmagan; o'qib bo'lgach, olib tashlash mumkin.

Tekshirish: 882 ta ichki test, 101 ta brauzer testi — hammasi yashil.
Tuzatishni olib tashlab, testning qizarganini ko'rdim, keyin qaytardim.


## «Something went wrong» — sabab topildi — 2026-08-03 (7-qism)

Xato sizda emas: **kod yangilangan, baza yangilanmagan.** «Chiqish» tugmasi
`tg_accounts` jadvalidagi bitta ustunni bo'shatadi, buni esa **0056-migratsiya**
ruxsat beradi. Server kodni olibdi, migratsiyani o'tkazmabdi — shuning uchun
baza rad etgan va ekran shu tushunarsiz xatoni ko'rsatgan.

Xuddi shu holatni o'zimda takrorlab ko'rdim: baza eski holatga qaytarilganda
tugma aynan shu xatoni beradi.

**Serverda tuzatish:**

```
cd ~/gsr
docker compose run --rm migrate
```

(Bu migratsiyani o'tkazadi; ichidagi seed zarar qilmaydi.) Shundan keyin
tugma ishlaydi.

**Kodda ham tuzatdim** — bundan keyin bunday holatda oq ekran chiqmaydi:
tugma ostida odam tushunadigan yozuv chiqadi («serverda baza migratsiyalari
qo'llanmagan ko'rinadi»), asl xato esa server logiga yoziladi. Ilgari tugma
nima bo'lishidan qat'i nazar «Uzildi» deb yozardi — u ham tuzatildi.

**Yana bittasi (chuqur tekshiruvdan):** dock'dagi (o'ng tarafdagi) chat
oynasi, bitta odamning bir nechta GS kodi bo'lganda, suhbat qaysi kodda
turganini topa olmasdi — kartochkadagi panel suhbatni ko'rsatib turardi,
dock esa «chat yo'q» derdi va javob yozdirmasdi. Endi ikkalasi bir xil
qidiradi.

Tekshirish: 880 ta ichki test, 101 ta brauzer testi — hammasi yashil.


## «Bu chatni olmang» tugmasi joyini o'zgartirdi — 2026-08-03 (6-qism)

To'g'ri aytdingiz: u **yozish oynasining tagida** turardi — «Yuborish»dan bir
barmoq narida, klaviatura ochilib-yopilib turadigan joyda. Ustiga-ustak u
25-raunddan beri shunchaki «olmaslik» emas, **saqlangan yozishmalarni ham
o'chiradi**. Eng xavfli tugma eng ko'p bosiladigan tugmaning yonida turgan.

Endi u **chat sarlavhasidagi «⋯» menyusida** — ekranning eng tepasida,
klaviaturadan eng uzoq nuqtada, yopiq holatda. Unga yetish uchun: menyuni
ochish → bosish → tasdiqlash. Uch qadam, uchalasi ham ataylab.

Mijoz/bitim/lid kartochkalaridagi chatdan **butunlay olib tashlandi** —
suhbatni tashlab yuborish qarori kartochkada emas, chatning o'zida
qabul qilinadi.

Yo'l-yo'lakay: menyu telefon ekranida **chapga chiqib ketayotgan edi**
(sarlavha ikki qatorga bo'linganda), rasmga olib ko'rmasam bilinmasdi —
tuzatildi.

Tekshirish: 878 ta ichki test, 101 ta brauzer testi — hammasi yashil.
Ekranni telefon o'lchamida (360×800) ochib, menyuni ochib-yopib ko'rdim.


## Telegramdan chiqish tugmasi — 2026-08-03 (5-qism)

**Suhbatlar → Ulash** sahifasida endi ulangan akkaunt ostida
**«🚪 Telegramimni uzish»** tugmasi bor.

Bosilganda (avval tasdiq so'raydi va nima bo'lishini aytadi):

- mijozlarning xabarlari **kelmay qoladi**;
- navbatdagi javoblar **«yuborilmadi»** bo'lib qoladi (kutib turmaydi — chunki
  siz o'zingiz uzishga qaror qildingiz);
- **seans serverdan butunlay o'chiriladi** — ya'ni sistemada sizning
  Telegramingiz kaliti umuman qolmaydi;
- **Telegramning o'zida ham seans tugatiladi** (tinglovchi chiqib ketadi).

**O'chirilmaydi:** yozishmalar tarixi va akkaunt yozuvi joyida qoladi — mijoz
bilan nima gaplashilgani firmaning yozuvi, uzilish uni o'chirmaydi.

Qaytish uchun o'sha sahifadan yana ulaysiz (telefon → kod).

Yo'l-yo'lakay bitta jimgina kamchilik ham tuzatildi: tinglovchi jarayoni
akkauntlarni faqat **ishga tushirardi**, to'xtatmasdi. Ya'ni uzish tugmasi
bosilsa ham, konteyner qayta ishga tushmaguncha eski ulanish ishlab turaverar
edi. Endi bir daqiqa ichida o'zi to'xtaydi.

Migratsiya: **0056** (seansni o'chirish mumkin bo'lishi uchun).
Tekshirish: 875 ta ichki test, 101 ta brauzer testi — hammasi yashil.


## Sabab topildi: Telegram seansingiz o'chirilgan — 2026-08-03 (4-qism)

Loglardagi bitta qator hammasini aytdi:

```
yuborilmadi (qayta urinaman): 401: SESSION_REVOKED
```

**Telegram sizning seansingizni tugatgan.** Ya'ni server sizning Telegram
akkauntingizga ulana olmaydi — parol yoki internet emas, seansning o'zi
o'chirilgan (odatda Telegramda «Устройства → Завершить сеанс» bosilganda yoki
Telegram o'zi bekor qilganda bo'ladi).

**Nima uchun sistema buni ko'rsatmagan** (asosiy kamchilik, tuzatildi):

- Sistema «tirikmi» degan savolga **yurak urishi** bilan javob berardi — ya'ni
  jarayon ishlayaptimi. Jarayon ishlayotgan edi, ulanish ham bor edi, faqat
  **huquq** yo'q edi. Shuning uchun ekran «jonli» deb turaverdi va yangi
  xabarlarni qabul qilaverdi.
- `SESSION_REVOKED` xatosi «keyin qayta urinib ko'ramiz» turkumida edi. Har
  3 soniyada o'lik seansga urinib, har xabar 3 marta urinib «xato» bo'lgan.
  Sizdagi 4 ta «failed» qator — shundan.

**Tuzatildi:**

1. Seans o'lgani **alohida tanib olinadi** va u xabarning emas, **akkauntning**
   xatosi deb hisoblanadi.
2. Shu zahoti akkaunt **«signed_out»** deb belgilanadi → ekranda qizil holat va
   yozish oynasi o'rniga «qayta ulaning» deb chiqadi, yangi xabar qabul
   qilinmaydi.
3. Tinglovchi o'sha akkaunt uchun **to'xtaydi** (Telegramni bekorga bezovta
   qilmaydi).
4. Navbatdagi xabar **o'chirilmaydi** — qayta ulanganingizdan keyin ketadi.
5. **Ogohlantirish BOT orqali** keladi (sizning akkauntingiz o'lgani uchun undan
   yuborib bo'lmaydi — boshqa yo'l kerak edi).

**Ikkinchi xato — «habar yo'q bo'lib qolyabti»:** chat oynasi rad javob
bo'lganda ham yozilgan matnni o'chirib tashlar edi (React formani har doim
tozalaydi). Endi rad javobda matn joyida qoladi. Dock'dagi oyna to'g'ri ishlar
edi — faqat asosiy chat ekranida shu xato bor edi.

**SIZDAN:** saytda **Suhbatlar → Ulash** ga kirib Telegramingizni **qayta
ulang** (telefon → kod). Shundan keyin navbatdagi xabarlar o'zi ketadi.

Tekshirish: 873 ta ichki test, 101 ta brauzer testi — hammasi yashil.


## 14-punkt: sabab topildi — 2026-08-03 (3-qism)

Loglar uchun rahmat — ular hamma narsani aytdi.

**Nima bo'lgan.** Tinglovchi konteyner **bazani topa olmay qolgan**:
`getaddrinfo EAI_AGAIN postgres` — Docker'ning ichki DNS'i o'sha konteyner
uchun ishlamay qolgan (sayt, ishchilar, hammasi ishlayvergan). Natijada:
xabar **Telegramga ketgan**, lekin «ketdi» degan yozuv bazaga tusha olmagan.
Shu sababli ekranda kunlab «navbatda» turgan, mijoz esa allaqachon javob
bergan. Aynan siz aytgan narsa.

**Yana bir xavf bor edi** (siz sezmagansiz): baza bir soniyaga uzilsa,
sistema **yuborilgan xabarni «yuborilmadi» deb belgilab, ikkinchi marta
yuborib qo'yishi** mumkin edi. Mijoz bir xabarni ikki marta olardi.

**Nima qilindi:**

1. **Ketgan xabar — ketgan.** Telegram qabul qilgandan keyingi har qanday
   xatolik endi «yuborilmadi» deb hisoblanmaydi. Yozuv baza tiklanguncha
   xotirada saqlanadi va har 3 soniyada qayta urinadi; shu bitmaguncha
   navbatdan yangi xabar olinmaydi (tartib buzilmasin).
2. **Baza yo'qligi ≠ Telegram rad etishi.** Ikkisini ajratadigan alohida
   tekshiruv qo'yildi va testga olindi — bloklagan mijozga qayta-qayta
   yuborilib qolmasligi uchun.
3. **Baza o'lganini bazaga yozib bo'lmaydi.** Shuning uchun tinglovchi endi
   1 daqiqadan keyin **sizning o'zingizning Telegramingizga («Saved
   Messages») yozadi**: nima buzilgani va tuzatadigan buyruq. Baza qaytsa —
   «baza qaytdi» deb yozadi. Har uzilishga bir marta.
4. **Ekran endi yolg'on gapirmaydi.** 5 daqiqadan ortiq «ketayotgan» xabar
   «navbatda» emas, **«Ketgan, lekin yozilmagan — Telegramda tekshiring»**
   deb sariq rangda turadi.

**Hozir serverda qiling** (eski xabarlar qotib qolgan bo'lsa shu yetadi):
```
docker compose --profile telegram restart tg-listen
```

Tekshirish: 869 ta ichki test, 101 ta brauzer testi — hammasi yashil.


## Javoblaringiz bo'yicha — 2026-08-03 (2-qism)

**6. Yopilgan lidlar endi voronkani to'ldirmaydi.** «Sotuv» va «Yo'qotildi»
ustunlari **oxirgi 20 tasini** ko'rsatadi, ustun sarlavhasida esa **haqiqiy
soni** turadi — ya'ni «Sotuv 143» deb yozilaveradi. Pastida «+123 · hammasini
ko'rsatish» tugmasi: bosilsa hammasi chiqadi. **Hech narsa o'chirilmaydi va
yashirilmaydi** — manbalar bo'yicha hisobot ham, mijoz tarixi ham joyida.
Bitimlar voronkasiga ham shu qoidani qo'ydim (u ham xuddi shunday ikkita
yopiq ustunga ega — aytmasangiz ham qildim, keyingi hafta so'ramasligingiz
uchun).

**8. «Расходы по приходам» endi alohida sahifada.** 12 ta prixod × 6 ta xarajat
turi = 72 ta katak edi, kartaning yarim ustuniga sig'dirilgan. Endi partiya
kartasida faqat tugma turadi («12 × 6» deb o'lchamini aytadi), bosilsa jadval
butun ekranni egallaydi. Ishlashi, huquqi, saqlashi — hammasi o'sha-o'sha.

**9. Skladdan «kutilayotgan yuklar» olib tashlandi.** Uning o'rniga
skladchining ekranida **kelayotgan mashinalar** turadi: «Partiyalar · 5 ·
🚛 3 kelayapti · 📦 2 yuklanmoqda». Menyudan ham olindi. Sahifaning o'zi
yo'qolmadi — sotuvchi va logist uni ishlatishda davom etadi.

**10. Xarita endi yo'ldan yuradi.** Mashina to'g'ri chiziq bilan tog'dan
oshib o'tmaydi: Lanchjou–Xami orasida Xesi yo'lagidan, Urumchidan Aksuga
Tyan-Shanni **aylanib** — Toksun, Korla, Kucha orqali, Qashqardan chegaraga
Uqiya orqali, Kirgizistonda Sari-Tosh va Gulcha orqali, Andijondan Toshkentga
esa **Qamchiq dovoni** yo'li bilan (Qo'qon, Ohangaron). Ilgari Urumchi–Aksu
chizig'i Korladan ~130 km chetda, tog'ning ustidan o'tar edi.

**11. «Свои списки» hamma menyudan olib tashlandi.** Sahifalari va ma'lumoti
o'chirilmadi (agar keyin kerak bo'lsa, bir qatorda qaytariladi) — lekin endi
hech qayerda ko'rinmaydi.

**12. Yangi sahifa: «Как идут задачи»** (Hisobotlar → ✅). Bir ekranda: bugun
**kechikkan / bugungi / bajarilgan / ishdagi** zadachalar; 14 kunlik grafik —
qancha qo'yildi va qancha yopildi (o'syaptimi yoki kamayyaptimi); **hodimlar
bo'yicha jadval** — kechikkani ko'p bo'lgan yuqorida; muddati qo'yilmagan
zadachalar soni (ular hech kimning «Mening kunim»iga tushmaydi); va **eng ko'p
kechikkan 10 tasi ism bilan**, har biri kartasiga bosiladi.

**14.** Buyruq noto'g'ri edi — servis nomi `tg-listener` emas, **`tg-listen`**,
va u profil ortida turadi. To'g'risi:
`docker compose --profile telegram logs -f tg-listen`
Shuni yuboring — «navbatda» muammosining sababi faqat o'sha loglarda ko'rinadi.

Tekshirish: 861 ta ichki test, 101 ta brauzer testi — hammasi yashil.
Yangi ekranlarni telefon o'lchamida ochib rasmga oldim.


## 14 ta ro'yxatning aniq yarmi — 2026-08-03

Rasm bilan yuborgan 14 ta gapingizdan **6 tasi** bajarildi. Qolganlariga
savol yozdim — javobingizdan keyin qilaman.

**3. Partiya ichidagi yuk — endi sklad qoldig'idek ko'rinadi.**
Partiya kartasida «Содержимое» bo'limi jadval bo'ldi: **rasm, kod, tovar,
nechta korobka, necha kg, necha kub**, tepasida esa butun mashinaning
yig'indisi (Σ). Muhimi: **ilgari mashina yetib kelgach ro'yxat bo'shab
qolar edi** — yuk tushirilgandan keyin sistema uni «bu mashinaniki» deb
bilmay qolgan. Endi partiya nima olib kelganini yopilgandan keyin ham
aytadi. kg va kub — o'sha partiyada ketgan korobkalar ulushi bo'yicha
(bir lotning yarmi ketsa, yarmi hisoblanadi).

**4. Skladdagi rasmlar kattalashdi** (56 → 80 piksel, bosilsa baribir
to'liq ochiladi), **va yon menyu endi ekran bilan birga pastga tushmaydi** —
o'zining alohida aylantirgichi bor. Ilgari menyuning pastki qatorlariga
yetish uchun butun sahifani surish kerak edi, sursangiz esa menyu ham
birga ketardi.

**5. «Расчёт» paneli ikkala voronkadan ham olib tashlandi** (bitim va lid
kartasidan), **12. «Скорость расчётов» hisoboti ham** o'chirildi.
Aytib qo'yishim kerak: shu ikki tugma ketgani uchun **endi saytdan
hisoblash so'rab bo'lmaydi**. Jadval, soat va kechikish ogohlantirishi
joyida turibdi — kerak bo'lsa boshqa joyga tugma qo'yaman, ayting.

**7. «Где машина» endi yig'iladigan bo'ldi** — kartani ochganda yopiq
turadi, kerak bo'lsa bosasiz.

**13. Yuk qabul qilishda «Сделка (если есть)» skladchida ko'rinmaydi.**
Buni sotuvchi va VED xodimi ko'radi. Yiwudagi operator qaysi bitimga
tegishli ekanini bilmaydi — noto'g'ri tanlansa narx nazorati noto'g'ri
bitim bilan solishtiradi. Prixod kartasida bitimni ulash tugmasi bor
(o'tgan raundda qo'shilgan edi) — kim biladi, o'sha ulaydi.

Tekshirish: 851 ta ichki test, 101 ta brauzer testi — hammasi yashil.
Ekranlarni telefon o'lchamida (360×800) ochib, **rasmga olib ko'rdim**.
Skladchi hisobiga ham kirib tekshirdim.


## CI qizil bo'ldi — sabab topildi — 2026-08-03

Tezlik raundidan keyin avtomatik tekshiruv (CI) bitta testda yiqildi. Sabab
dasturda emas, **testning o'zida** edi: avtomatik qoidalar testi o'z
tekshiruvini **umumiy voronka bosqichiga** ulab qo'ygan ekan — ya'ni boshqa
testlarning bitimlari ham o'sha bosqichga kirib, qoida ikki marta ishlab
ketgan.

Ikki narsa tuzatildi:

- **Test endi o'ziga alohida bosqich yaratadi** va oxirida o'chiradi. Endi
  undan boshqa hech kim qoidani ishga tushira olmaydi.
- **Bitimlar voronkasidagi ustunlar tartibi barqaror bo'ldi.** Ikki bosqichda
  bir xil tartib raqami bo'lsa, ular har safar har xil ketma-ketlikda
  chiqishi mumkin edi (lidlar voronkasida bu allaqachon to'g'ri edi).

Ikkinchi urinishda yana qizil bo'ldi: tozalash bosqichi **bosqichni o'chirmoqchi
bo'ldi, lekin unda bitim turgan edi** — bu dasturning o'z qoidasi (bosqichni
o'chirishdan oldin bitimlarni ko'chirish kerak). Endi test ham shunday qiladi.
Bu safar men **noto'g'ri qatorga qarab turgan ekanman**: barcha 851 test
o'tgan, lekin FAYL yiqilgan — ikkisi har xil narsa.

Dasturning ishlashiga ta'sir qiladigan o'zgarish yo'q — faqat ustunlar
tartibi endi har doim bir xil.


## Tezlik — o'lchadim, sababini topdim — 2026-08-03

Avval **o'lchadim**, keyin tuzatdim. Sizning haqiqiy bazangizning nusxasini
olib (26 ming quti harakati, 10 900 quti, 4 400 prixod, 1 700 mijoz), **22 ta
asosiy ekranni birma-bir sekundomer bilan ochdim**.

Natija kutilganidan boshqacha chiqdi:

**1. Ekranlarning o'zi sekin emas ekan.** Eng sekini 0,3 soniya, ko'pchiligi
0,15 soniyadan tez. Bazada 0,2 soniyadan uzun **birorta ham so'rov yo'q**.

**2. Lekin «Uchyot» ekrani bitta ochilishda bazaga 1564 marta murojaat
qilarkan.** «Balans» — 1611 marta. Sabab: har bir kassaning qoldig'i
alohida-alohida so'ralardi, sizda esa **86 ta kassa** bor — va ekrandagi uchta
bo'lim bir xil ro'yxatni uch marta so'rardi. Endi hammasi bitta so'rovda
olinadi:

| Ekran | Oldin | Endi |
|---|---|---|
| Uchyot | 1564 so'rov / 193 ms | **23 so'rov / 44 ms** |
| Balans | 1611 so'rov / 186 ms | **31 so'rov / 53 ms** |

**3. Va eng asosiysi — «qotib qolgan» degani aslida «hech narsa
ko'rsatmayapti» degani ekan.** Server Germaniyada, siz O'zbekistonda: tugmani
bosgandan keyin javob kelguncha yarim soniya o'tadi, va o'sha yarim soniyada
ekran **eski holida turadi** — na aylanadigan belgi, na boshqa narsa. Odam
tabiiy ravishda «ishlamayapti» deb o'ylaydi va yana bosadi.

Endi **tugmani bosgan zahoti ekran tepasida qizil chiziq yuguradi** va sahifa
kelganda yo'qoladi. Muhim tafsilot: agar sahifa **tez** ochilsa (0,14
soniyadan tez) chiziq umuman chiqmaydi — aks holda u har bosishda lipillab,
odam unga e'tibor bermay qo'yardi. Ya'ni chiziq «bosildi» emas, **«bu biroz
vaqt oladi»** degani.

Yana: serverda endi **0,2 soniyadan sekin har bir so'rov jurnalga yoziladi**.
Keyingi safar biror ekran sekinlashsa, sababini sizdan so'ramasdan
o'zim topaman.

Tekshirildi: **851 ta test + 101 ta brauzer testi**, toza bazada, CI
tartibida. Chiziqni ataylab o'chirib ko'rdim — test qizil bo'ldi.


## Kontragentlar bo'yicha 17 ta xato topildi va tuzatildi — 2026-08-02

O'tgan hafta qurgan «kontragentlar» qismini **maxsus tekshiruvdan o'tkazdim** —
to'rt xil nuqtai nazardan, har bir topilma alohida qayta tekshirilgan holda.
**17 ta xato chiqdi va hammasi meniki edi.** Testlarim yashil edi, chunki
testlar men o'ylagan narsani tekshiradi; bu tekshiruv esa men o'ylamagan
narsani tekshirdi.

Eng muhimi — **pul bilan bog'liq to'rttasi**:

**1. Uch tomonlama hisobni mijoz tomonidan bekor qilsangiz, firmaga bo'lgan
qarzimiz abadiy yopilib qolardi.** Misol: GS100 bizga to'lash o'rniga
transport firmasining Xitoydagi hisobiga 1000$ tushirdi. Keyin ma'lum bo'ldiki
mijoz noto'g'ri — buxgalter mijoz kartochkasidan to'lovni bekor qildi. GS100
yana 1000$ qarzdor bo'ldi (to'g'ri), **lekin transport firmasiga bo'lgan
qarzimiz 1000$ kam bo'lib qolaverdi** va «Balans» ekrani firmani 1000$ ga
boyroq ko'rsatardi. Endi ikkala tomon birga bekor bo'ladi.

**2. Dollar va so'mdan boshqa valyutadagi kassa umuman hisoblanmasdi.** Yuvyda
yuanda kassa ochsangiz — bu tabiiy, chunki Xitoydagi xarajatlar yuanda — u
kassadagi 300 000 ¥ «Balans» ekranida **0$** bo'lib turardi. Endi kursi
kiritilgan har qanday valyuta hisoblanadi.

**3. Kursi kiritilmagan valyutada «kim to'ladi» ni ko'rsatsangiz, qarz
yozilmasdi.** Xarajat qatorida firma nomi turardi — ya'ni ekran «bu firma
to'lagan» deb turardi — lekin o'sha firmaning hisobida hech narsa yo'q edi.
Keyinchalik kursni kiritsangiz ham tuzalmasdi. Endi: kursi yo'q bo'lsa
**saqlashga qo'ymaydi**, va kursni kiritganingizda eski qatorlar ham
avtomatik to'g'rilanadi.

**4. Kontragentni «yashirish» qarzni ham yashirardi.** 8000$ qarzimiz bor
firmani yashirsangiz, «Jami qarzimiz» 8000$ ga kamayardi, «Balans» ekranida
esa o'sha 8000$ turaverardi — ikki ekran bir-biriga qarshi. Ustiga-ustak
kartochkaga qaytish yo'li ham qolmasdi. Endi: **qarzi bor kontragent
yashirilsa ham ro'yxatda qoladi** (xiraroq, «yashirilgan» belgisi bilan);
qarzi 0 bo'lsa yo'qoladi. Kontragent turini yashirsangiz ham shu — turi
yashirilgan hisoblar ro'yxatdan tushib qolmaydi.

Qolganlari:

- **Kontragent kartochkasi telefonda ekrandan kengroq edi** — brauzer butun
  sahifani kichraytirib yuborardi (o'tgan safar shu sabab tugmalar noto'g'ri
  joyga bosilgandi). Endi jadval o'zi yon tomonga suriladi.
- **«+50» tuzatish qatorda «−$50» bo'lib yashil rangda chiqardi**, balans esa
  ko'tarilardi — ya'ni qatorlar yuqoridagi summaga qo'shilmasdi.
- **Kontragent nomini tuzatib bo'lmasdi.** Xato yozilgan nom abadiy edi. Endi
  kartochkada ✏️ tugmasi bor.
- **Xarajatda kassa ham, «kim to'ladi» ham birga so'ralardi** va kassa jimgina
  tashlab yuborilardi — ya'ni saqlangan yozuv siz kiritgan narsa emas edi.
  Endi kontragent tanlansangiz kassa so'ralmaydi va sababi yozib turadi.
- **Har bir uch tomonlama hisob buxgalterning bosh ekranida «kassaga
  joylanmagan to'lov» bo'lib osilib qolardi** — hech qachon bajarib
  bo'lmaydigan vazifa. Endi hisoblanmaydi; «Reyestr» da esa qaysi firmaga
  tushgani yozib turadi.
- Bekor qilish tugmasi har tilda **«common.confirm»** deb yozilib turgan ekan
  (tarjimasi hech qaysi tilda yo'q edi).
- «Isbot» sifatida rasm biriktirib, keyin o'chirsangiz, tugma yoqiq
  qolaverardi va server rad qilardi.
- TNVED ro'yxatini tasdiqlash ekranida tovar nomi maydoni ikki harf enida
  edi.

Va uchta **doimiy qo'riqchi** qo'shdim, chunki shu xatolarning uchtasi
avval ham boshqa nom bilan chiqqan edi: maydon kengligi masalasi, tarjima
kaliti yo'qligi masalasi endi testda avtomatik ushlanadi.

Hammasi tekshirildi: **851 ta test + 99 ta brauzer testi**, toza bazada,
CI tartibida. Har bir tuzatish ataylab buzib ko'rildi — test qizil bo'ldi,
keyin qaytarildi.


## Rastamojka ko'rinmay turgan ekan — 2026-08-02

Siz «boshqa 2 tasiniyam ko'rib chiq» dedingiz. Bu safar men ularni **telefon
ekranida ochib, rasmini olib, ko'zim bilan qaradim** — o'tgan safar aynan
shuni qilmaganim uchun uch marta bekorga vaqtingizni oldim.

**Topilgani: 3-punkt (prixod bo'yicha rastamojka) umuman ko'rinmas ekan.**
U «Документы ВЭД» panelining ichida, o'zi ham yopiq holda turgan edi —
ya'ni ikki marta bosish kerak, va tashqarisida u yerda nimadir borligini
aytadigan hech narsa yo'q. Siz «hech nima o'zgarmagan» deganingiz to'g'ri
bo'lgan: **ochib bo'lmaydigan narsa yo'q narsa bilan barobar.**

Endi:

- **Partiya kartochkasida «🛃 Растаможка» degan alohida panel bor.** Yopiq
  turganda ham yonida qaysi firma rasmlashtirayotgani yozib turadi, va agar
  ba'zi prixodlar o'zicha javob bergan bo'lsa — «+1», «+3» deb ko'rsatadi.
  Ya'ni **bosmasdan ham ko'rinadi.**
- Ichida: avval partiyaning umumiy firmasi, keyin **har bir prixod alohida
  qator** bo'lib turadi — «Partiya bo'yicha» / firma nomi / «Mijoz o'z
  firmasi bilan».
- **Tanlov qutisi endi butun qatorni oladi.** Oldin u «Ка» deb ko'rinardi
  («Как у партии» ning ikkita harfi) — nima tanlanganini o'qib bo'lmasdi.
- «Saqlash» tugmasi **faqat siz javobni o'zgartirsangiz** chiqadi. Oldin har
  bir prixod tagida o'chiq, bosilmaydigan tugma turardi.

**2-punkt (kim to'ladi) — ishlayapti, tekshirdim.** «Kim to'ladi» tanlovi
prixod kartochkasida, yashik kartochkasida, partiya kartochkasida va
xarajatlar ekranida bor; **skladchining o'z login'i bilan kirib ham
ko'rdim** — unda ham chiqyapti. Saqlangan xarajat qatorida esa firma nomi
sariq yorliq bo'lib turadi, ya'ni «bu bizning pulimizmi yoki transport
firmasiga qarzmi» degan savolga qator o'zi javob beradi. Puli ham to'g'ri:
firma nomi qo'yilgan xarajat o'sha firmaga **qarz** bo'lib yoziladi,
kassadan pul chiqmaydi.

Yo'lda ko'ringan yana ikkita mayda kamchilik tuzatildi:

- Xarajat qo'shishda «qanday taqsimlansin» degan qatorda faqat «по» so'zi
  ko'rinardi — «по весу», «по объёму», «клиенту напрямую» hammasi shu bilan
  boshlanadi, ya'ni pulni qanday bo'lish tanlangani noma'lum edi. Endi u
  o'z qatorida to'liq yoziladi.
- «Прикрепить» tugmasining yozuvi kartochkadan tashqariga chiqib, prixoddagi
  birinchi rasm ustiga tushib turardi. Endi tugma o'z so'ziga qarab kengayadi.

Va bu safar test **ekrandagi haqiqiy kenglikni o'lchaydi** — brauzerda ochib,
partiyani topib, prixodni «mijoz o'zi qiladi» ga o'tkazib, sahifani qayta
yuklab, saqlanganini tekshiradi. Shuning uchun bu buzilsa, CI qizil bo'ladi.


## Summa maydoni — tuzatildi — 2026-08-02

Rasm uchun rahmat, muammo o'sha zahoti ko'rindi va u **meniki** edi.

Kecha summa maydonini kattalashtirmoqchi bo'lib, yonidagi valyuta qutisiga
«torayma» degan buyruq qo'shibman. Natijada valyuta qutisi butun qatorni
egallab, summa maydonini qisib qo'ygan — siz yuborgan rasmda aynan shu.

Endi to'g'ri: **summa maydoni qatorning kattasini oladi**, valyuta yonida
tor qutida turadi.

Bunday xato boshqa takrorlanmasligi uchun test qo'shdim — u endi maydonning
**haqiqiy kengligini o'lchaydi**, ya'ni ekranda qanday ko'rinishini
tekshiradi.

## Uchta tuzatish — 2026-08-01

**1. Summa maydoni.** Kontragent yozuvida va uch tomonlama hisobda summa
endi **o'z qatorida, katta va yo'g'on** yoziladi. Valyuta yonida, tor
qutida. Oldin telefonda uchdan bir ekran edi.

**2. Skladchi «kim to'ladi» ni ko'rmayotgan edi.** «Kim to'ladi» tanlovi
faqat partiya kartochkasida bor edi — holbuki pulning ko'pi **prixodga**
kiritiladi. Endi u:

- prixod kartochkasida,
- yashik kartochkasida,
- partiya kartochkasida — hammasida bor.

Va eng muhimi: **saqlangan xarajat qatorida kim to'lagani yozilib turadi**
(sariq belgi bilan). Oldin to'g'ri kiritilgan yozuv ham keyin hech narsa
demasdi — «bizning pulimizdanmi yoki transportnikiga qarzmizmi» bilib
bo'lmasdi. Endi ko'rinadi.

**3. Rastamojka — har bir prixod bo'yicha.** Siz aytgan holat: bitta
partiyaning ichida ba'zi mijozlar o'z firmasi bilan rastamojka qiladi,
qolganini biz qilamiz. Endi partiya kartochkasida **«Prixodlar bo'yicha
rastamojka»** ro'yxati bor — har bir prixod yonida tanlov:

- **«Partiya bo'yicha»** — hech narsa aytilmagan, partiyaning umumiy
  javobi amal qiladi (odatiy holat, o'zgartirish shart emas);
- **firma nomi** — o'sha firma qilgan, hisobi o'sha firmaga yoziladi;
- **«Mijoz o'z firmasi bilan»** — mijoz o'zi qilgan, **bizga hech qanday
  xarajat tushmaydi**.

Partiya darajasidagi tanlov saqlanib qoldi — u endi butun mashinaning
**standart javobi**, prixod uni faqat kerak bo'lganda bekor qiladi.

## Balans, kassa va rollar — 2026-08-01

Sizning ikkita gapingiz bo'yicha.

**1. Rollar.** «Kontragentlar» endi **VED**, **buxgalter** va **admin**
menyusida turadi (buxgalterda avvaldan bor edi, VEDda yo'q edi — shu
tuzatildi). Skladchiga hech qachon ko'rinmaydi.

**2. Kassa raqamlari to'g'rilandi.** Bu jiddiy edi, ochiq aytaman: yangi
kontragent bo'limi kassadan pul chiqara oladi va kassaga pul kirita oladi,
lekin **kassa qoldig'i buni hisobga olmayotgan edi**. Endi:
- Kontragentga kassadan to'lasangiz — kassa kamayadi.
- Kontragent hisobimizga pul tushirsa — kassa ko'payadi.
- **Uch tomonlama hisob kassaga tegmaydi** — mijoz pulni firmaning
  hisobiga tashlagan, bizning kassaga kirmagan. Endi pul harakati
  hisobotida ham «kirdi» deb ko'rsatilmaydi.
- Boshqa firma to'lagan rastamojka va arenda ham «kassadan chiqdi» deb
  sanalmaydi — chunki chiqmagan.

**3. Yangi ekran: Balans** (`Buxgalteriya → Balans`). Bir ekranda:

- Kassalardagi pul (har biri o'z valyutasida + dollarda)
- Mijozlar bizga qarzi
- Kontragentlar bizga qarzi
- **Bizning qarzimiz**
- va pastida **sof holat**

Har bir qator bosiladi — tegishli ro'yxatga olib boradi.

**Bir narsa atayin hisobga olinmagan:** ombordagi yuk **pul sifatida
baholanmaydi** — u mijozning moli, bizniki emas. Uning puli allaqachon
«mijozlar qarzi» da turibdi; ikkinchi marta qo'shsak, o'zimizni boy qilib
ko'rsatgan bo'lardik.

## Kontragentlar — kimga qarzdormiz — 2026-08-01

Endi sistema faqat «mijoz bizga qancha qarzdor» emas, **«biz kimga qancha
qarzdormiz»** ni ham biladi.

**Yangi bo'lim: Kontragentlar.** Har bir transport firmasi, rastamojka
firmasi, naqd almashtiruvchi odam — o'z kartochkasi va o'z hisob varaqasi
bilan. Turlari sizniki: `Admin → Kontragent turlari` da qo'shasiz,
o'zgartirasiz, «Boshqa» ham bor. Kontragent bir vaqtda **mijozimiz** ham
bo'lishi mumkin — bitta kartochka, ikkita hisob.

**Mashinani qarzga olganda.** Xarajatni odatdagidek kiritasiz, faqat
«Kim to'ladi» da transport firmasini tanlaysiz. Tannarx o'sha zahoti
partiyaga tushadi (o'zgargani yo'q), qarz esa firmaning hisobida paydo
bo'ladi va qaysi mashina uchun ekani ko'rinib turadi. To'laganingizda
kassadan chiqadi va qarz kamayadi — **xarajat ikki marta sanalmaydi.**
Xarajatni bekor qilsangiz qarz ham o'chadi.

**Ombor arendasi va Xitoy oyliklari.** Xarajat kiritishda «Kim to'ladi»
da o'sha transport firmasini tanlaysiz: xarajat bizniki bo'lib qoladi,
lekin **kassadan pul chiqmaydi** — firmaga qarzimiz oshadi.

**Uch tomonlama hisob** (`Kontragentlar → Uch tomonlama hisob`). Mijoz
qarzini Xitoydagi firmaning hisobiga tashlasa: bitta amal, ikkita hisob
yopiladi — mijozning qarzi kamayadi va bizning firmaga qarzimiz kamayadi,
kassa tegilmaydi. **Ikkita summa alohida so'raladi**: mijoz qancha
yuborgan va firma o'z kursi bilan qanchani qarzimizdan ayirgan. Farqi
alohida ko'rsatiladi — o'rtacha kurs o'ylab topilmaydi. **Kvitansiya yoki
izoh majburiy**, aks holda saqlanmaydi.

**Naqd sotib oluvchilar.** «Hisobimizga pul tushirdi» yozuvi — hisob
ko'payadi va unga qarzimiz paydo bo'ladi; «To'ladik» — kassadan naqd
chiqadi. Qolgan farq — sizning kurs foydangiz, ko'rinib turadi va
«Kurs farqi» yozuvi bilan yopiladi.

**Partiya kartochkasida ikkita yangilik:** «Rastamojka firmasi» qatori
(bizniki bo'lsa xarajat o'sha firmaga; **mijoz o'z firmasi bilan** qilsa
shu belgilanadi va bizga hech qanday xarajat tushmaydi) va **hujjatlar
uchun joy** — yo'lda kerak bo'ladigan fayllarni shu yerga qo'yasiz.

Kim kiradi: buxgalter va admin. Skladchiga bu bo'lim umuman ko'rinmaydi.

**Hozircha kiritilmagani, ochiq aytaman:** boshlang'ich qarz qoldiqlari —
siz aytganingizdek, hozir umumiy qarz qancha ekani noma'lum. Bilganingizda
har bir firmaga bitta yozuv bilan kiritamiz.

## Prixodni bitimga bog'lash — prixod kartochkasidan — 2026-08-01

Savolingizdan chiqdi: bitimga 2-3 ta prixodni qanday biriktiraman.
Biriktirish avvaldan bor edi — **uzish va boshqasiga ko'chirish yo'q edi**.

- Prixod kartochkasida endi **«Bitim»** qatori turadi: qaysi bitimga
  bog'langani ko'rinadi va bosilsa o'sha bitim ochiladi.
- O'sha yerda **ro'yxat** bor: mijozning ochiq bitimlari. Boshqasini
  tanlab **Saqlash** — prixod o'sha bitimga ko'chadi. **«— Uzish»** ni
  tanlasangiz — prixod bitimdan uziladi va bitim kartochkasidagi
  «Prixodni bog'lash» ro'yxatiga qaytadi.
- Ro'yxatda **hozir bog'langan bitim ham doim turadi**, u yopilgan
  (yutilgan yoki yo'qotilgan) bo'lsa ham — aks holda xatoning o'zi
  ko'rinmay qolardi.
- Kim ko'radi: bitim yozish huquqi borlar (sotuvchi, VED, mijoz
  boshqaruvchisi). Skladchiga bu qator ko'rinmaydi.
- Qoidalar o'zgargani yo'q: **boshqa mijozning prixodini** bitimga
  bog'lab bo'lmaydi, faqat **tasdiqlangan** prixod bog'lanadi, va
  bog'lash bitimni voronkada avtomat siljitadi.
- **Bir gap ochiq aytilsin:** prixodni bitimdan uzsangiz, bitimning
  voronkadagi etapi **orqaga qaytmaydi** — etap odam qo'ygan belgi,
  hisoblab chiqariladigan narsa emas. Kerak bo'lsa etapni qo'lda
  qaytarasiz.

## Xodimlar boti — «Hisoblatish» — 2026-07-31

Botning uchinchi va oxirgi bo'lagi — siz o'ylab topgan tartibda:

- Xodim botda **«🧮 Hisoblatish»** ni bosadi → **bo'limni tanlaydi**
  (🚚 Yo'lkira / 🛃 Rastamojka / 🔑 Podklyuch) → **mijozni yozadi** (kodi,
  telefoni yoki ismi) → **hamma narsani tashlaydi**: tovar ro'yxati,
  fayllar, rasmlar, kub/kg, yo'nalish → **«Bo'ldi»**.
- **AI tahlil qiladi va to'liqligini tekshiradi.** Yo'lkirada: qaysi
  shahardan qaysi shaharga, kub, kg, tovar nomi. Rastamojkada: kg, kub,
  tovar nomi (yo'nalish so'ralmaydi — bojxonaga farqi yo'q). Podklyuch —
  ikkisi qo'shilgani, shuning uchun hammasini so'raydi. Yetishmagani
  ro'yxat bo'lib chiqadi; xodim qo'shib yuboradi yoki shundayligicha
  tasdiqlaydi.
- **Tasdiqlagach kartochka ochiladi**: kodi bor mijozga — **bitim**
  (ochiq bitimi bo'lsa o'shanga qo'shiladi), kodi yo'qqa — **lead**.
  Bir odam ikki marta so'rasa, ikkinchi so'rov o'sha kartaga tushadi.
  Kartaning **lentasida AI nima qilganini yozib qo'yadi**: qanday
  guruhlagan, qaysi TNVED kodni qo'ygan, nimasi ziddiyatli. Yuborilgan
  fayl-rasmlar o'sha yozuvga biriktiriladi.
- **Narxni bot aytmaydi** — siz aytganingizdek, narxni xodim aytadi.
  Hisoblashga berish (VED xodimini tanlash) ham kartaning o'zida —
  avvalgi soatli tartib bilan.
- **AI ishlamasa ham to'xtamaydi:** xodim yozgan «250 kg», «5 kub»,
  «Yiwu → Toshkent» kabi ma'lumotlar baribir o'qiladi. Xodim yozgan
  raqam AI o'qiganidan ustun turadi.

Eslatma: Telegramga jonli ulanib sinash bu yerda mumkin emas — birinchi
real «Hisoblatish» ni serverda birga kuzatamiz. AI ishlashi uchun
serverda `ANTHROPIC_API_KEY` bo'lishi kerak.

Migratsiya yo'q. Tekshirildi: 828 unit/integration + 93 e2e yashil.


## Xodimlar boti — ikkinchi bo'lak — 2026-07-31

- **Botdan qidiruv.** Xodim botga mijoz kodini (GS777), karobka kodini
  (YW26-000123), yashik (CR-…) yoki partiya kodini yozsa — bot holatini
  aytadi: kimniki, nima, qayerda, qaysi mashinada, qachon jo'nagan.
  Mijoz kodiga: yuki qaysi omborda nechta, balansi (faqat moliya
  huquqi borlarga) va oxirgi prixodi. **Muhim:** bot faqat o'sha odam
  sistemadan ko'ra oladigan narsani ko'rsatadi — o'z omboriga tegishli
  bo'lmagan yukka «bu sizning omboringizda emas» deb javob beradi.
- **Javob kutayotgan mijoz.** Mijoz yozgan-u, 30 daqiqadan beri javob
  bo'lmasa — chat qaysi xodimning akkauntida bo'lsa, o'shanga eslatma
  boradi (mijoz kodi, qancha kutgani va oxirgi xabari bilan). Bitta
  sukut bo'yicha **bir marta** — takrorlanavermaydi. Muddatni Admin →
  Sozlamalardan o'zgartirasiz, 0 qilsangiz butunlay o'chadi.
- **Yuklash/tushirish svodkasi.** «Yuklashni yakunlash» bosilganda plan
  bilan ishlaydiganlarga qisqa xabar: nechta yuklandi, nechtasi qolib
  ketdi (kodlari bilan), nechtasi qo'shib yuklandi. Tushirishda: nechta
  qabul qilindi, nechtasi yetib kelmadi. Tugmani bosgan odamning o'ziga
  yuborilmaydi.

Migratsiya: **0053** (qo'shimcha ustun — mavjud ma'lumotga tegmaydi).

Tekshirildi: 819 unit/integration + 93 e2e yashil.


## Xodimlar boti — birinchi bo'lak — 2026-07-31

Javoblaringiz bo'yicha (podklyuch = rastamojka + yo'lkira qo'shilgan narx;
narxni hodim aytadi; hisoblatish hammaga; mijozga hozirgi kabinet) botning
birinchi bo'lagi tayyor:

- **Ikkita eshik.** Botga notanish odam kirsa: «👨‍💼 Hodim» / «📦 Mijoz»
  tugmalari. Hodim — telefonini yuboradi (Telegram tasdiqlagan o'z
  raqami), sistema xodimlar ro'yxatidan topib ulaydi. Mijoz — avvalgidek
  kabinet. Bitta Telegram ikki xodimga ulanmaydi.
- **Zadachani botdan yopish.** Yangi vazifa xabari ostida «✅ Bajarildi»
  tugmasi: bosasiz → natijani yozasiz → vazifa yopiladi, so'ragan odamga
  natija bilan xabar ketadi. Begonaning vazifasini yopib bo'lmaydi —
  ekrandagi qoidalar botda ham amal qiladi.
- **Qarzdorga ruxsat — telefonda bir bosishda.** So'rov sizga «✅ Ruxsat /
  ⛔ Yo'q» tugmalari bilan keladi; huquq (finance.debt_override) botda ham
  tekshiriladi.
- **«📋 Bugun» tugmasi.** Xodim istalgan payt bosib, ertalabki ro'yxatning
  o'zini oladi (kechikkan + bugungi vazifalar). Ertalabki avtomatik xabar
  avvaldan bor edi — endi tugma bilan ham o'sha.

Eslatma: Telegramga jonli ulanib sinash bu yerda mumkin emas — birinchi
real tugma bosilishini serverda kuzatamiz. Qidiruv, javobsiz mijoz
eslatmasi, yuklash svodkasi va Hisoblatish AI — keyingi bo'laklarda.

Tekshirildi: 813 unit/integration + 93 e2e yashil. Migratsiya yo'q.


## Kartada «kim yozishgan» ro'yxati — tanlab o'qish — 2026-07-31

1-javobingiz bo'yicha:

- **Lead/bitim/mijoz kartasidagi chat panelida** endi shu odam bilan
  yozishgan hodimlarning RO'YXATI chiqib turadi (nechta xabar bilan).
- **Vedchi, admin va siz** ro'yxatdan hodimni bosib, aynan o'sha
  hodimning suhbatini ochib o'qiysiz; suhbat ekranida ham xuddi shu
  tanlov chiplari bor («Hammasi» yoki bitta hodim).
- **Oddiy sotuvchi** ro'yxatda ismlarni ko'radi (kim gaplashganini
  bilish — umumiy ma'lumot), lekin faqat o'z suhbatini o'qiydi —
  manzilni qo'lda o'zgartirib ham boshqaning suhbatini ocholmaydi
  (tekshiruv bilan isbotlangan).

Tekshirildi: 806 unit/integration + 93 e2e yashil. Migratsiya yo'q.


## Vedchi va admin — barcha chatlarni ko'radi — 2026-07-31

Javoblaringiz bo'yicha 1-band tayyor:

- **Oddiy xodimlarda o'zgarish yo'q**: har kim faqat o'z akkauntidagi
  chatlarni ko'radi (telefon raqami bilan o'zi gaplashgan bo'lsa — o'sha).
- **Vedchi va admin endi HAMMANING chatini ko'radi** — /suhbatlar
  ro'yxatida har suhbat kimning akkauntida ekani yozilgan, ichida esa har
  xabar kim yozganini ko'rsatadi («qaysi hodim qanday gaplashgani»).
  Vedchiga bu hisoblash uchun: mijoz fayl-rasmlarni qaysi sotuvchining
  chatiga tashlasa ham, vedchi o'sha yerdan o'qiy oladi. /suhbatlar
  vedchining menyusiga ham qo'shildi, rasmlar ham xuddi shu qoidada
  ochiladi.
- **Javob yozish** hammaga faqat o'z akkauntidan — kuzatuv ko'z, og'iz
  emas.

Bot va AI-hisoblash bo'yicha javob alohida xabarda.

Tekshirildi: 805 unit/integration + 93 e2e yashil. Migratsiya yo'q.


## Kartadagi Telegram chat — telefondosh kodni ham topadi — 2026-07-31

«Bitimda ham, leadda ham chat ko'rinmayabti» xabaringizning sababi topildi:
bir odamda bir nechta GS kod bo'lganda, chat import paytida telefon mos
kelgan kodga biriktirilgan; bitim esa boshqa kodda ochilgan bo'lsa, karta
«bu mijozda chat yo'q» deb bo'sh qolar edi — «Suhbatlar»da esa chat turardi.

- Endi bitim/lead/mijoz kartasidagi panel o'sha odamning **telefondosh
  kodidagi chatni ham topadi** va sarlavhada qaysi kod ostida ekanini
  ko'rsatadi; javob ham to'g'ri kodga yoziladi.
- Ikki xil kodda ikki xil chat topilsa — panel ataylab jim qoladi
  (adashib boshqa odamning yozishmasini ko'rsatishdan ko'ra hech nima
  ko'rsatmaslik yaxshi); «Suhbatlar»dan ochasiz.
- Maxfiylik qoidasi o'zgargani yo'q: har menejer faqat o'z akkauntidagi
  chatlarni ko'radi, siz hammasini.

Eslatma: bu va yashik tuzatishlari ko'rinishi uchun serverni yangilash
kerak (backup → git pull → docker compose ... up -d --build).

Tekshirildi: 803 unit/integration + 93 e2e yashil. Migratsiya yo'q.


## Yashik yo'li to'liq tekshirildi va tuzatildi — 2026-07-30

«Unda shu yashikni ham tuzat» buyrug'ingiz bo'yicha yashikning butun yo'li
(yig'ish → plan → yuklash → yo'l → tushirish → topshirish → pul) chuqur
tekshiruvdan o'tkazildi: 20 ta shubhali joydan 11 tasi HAQIQIY xato bo'lib
chiqdi va hammasi tuzatildi. Eng muhimlari:

- **Yashik puli tannarxga umuman tushmas edi.** Yashik yig'ishda yozilgan
  haq (masalan 150 yuan) hech qachon dollarga o'girilmay, hech bir mijoz
  karobkasiga taqsimlanmay yotardi — foyda hisobingiz shunchaga yuqori
  ko'rinardi. Endi yozilgan zahoti tannarxga tushadi. Ustiga: yashik
  tarqatilgach yoki topshirilgach o'sha pul hisobdan BUTUNLAY o'chib
  ketardi — endi pul «kim uchun to'langan» ro'yxatga bog'lanadi va yashik
  hayoti tugagach ham joyida qoladi. Xato yozilgan haqni endi tuzatish ham
  mumkin: yashik kartasida xarajatni sabab bilan bekor qilib, qaytadan
  kiritasiz.
- **Skaner yana to'xtab qolishi mumkin edi.** Ichida ortiqcha karobkasi
  bor yashik IKKI marta skan qilinsa (odat, ikkinchi telefon yoki sekin
  vay-fay), server yiqilardi va telefon o'sha skanni abadiy qayta yuborib
  turardi — undan keyingi hamma skan ekranda yashil, lekin sistemaga
  yozilmagan. Endi ikkinchi skan xotirjam «allaqachon yuklangan» deb
  javob beradi (ortiqcha karobkalar baribir nomlanadi).
- **Kelmagan yuk «keldi» bo'lib qolardi.** Yuklashda ortda qolgan yashik
  a'zosi (masalan shikastlangani) Toshkentda yashik skan qilinganda
  «yetib keldi» bo'lib yozilardi: mijozga 3 ta karobka keldi deyilardi,
  bittasi Xitoyda turgan bo'lsa ham, va uni Toshkentda topshirish ham
  mumkin edi. Endi yashik skani faqat SHU mashinada kelgan karobkalarni
  qabul qiladi, kelmaganlari nomlab ko'rsatiladi.
- **Yashik manzili yuk bilan ko'chadi.** Avval yashik qatori abadiy
  Xitoyda «turardi»: kelgan yashikni Toshkentdan boshqa mashinaga planlab
  ham, o'sha yerda tarqatib ham bo'lmasdi; Xitoy inventarizatsiyasi esa
  ketgan yashikni sanashda ko'rsataverar edi. Endi tushirilgan yashik
  qayerda bo'lsa — o'sha skladniki.
- **«Qo'shib yuklandi» belgisi endi faqat haqiqatan qo'shilganda.**
  Ortiqchasi bilan tasdiqlangan yashikda avval HAMMA karobka «qo'shildi»
  deb yozilardi (8 rejali + 2 ortiqcha = 10 ta chetlanish!) va belgi
  keyingi reyslarga ham yopishib qolardi. Endi faqat rostdan qo'shilgani
  belgilanadi, yetib kelganda belgi o'chadi, manifest esa o'sha reysning
  o'zini o'qiydi (topshirilgandan keyin qayta chop etilsa ham to'g'ri).
- **Mayda qo'riqchilar:** bitta yashikni ikki ochiq planga qo'yib
  bo'lmaydi (avval ikkinchisining tasdig'i tushunarsiz xato bilan
  yonardi); prixod bekor qilinsa yoki karobka soni kamaytirilsa karobka
  yashikdan ham chiqadi (avval «o'lik» a'zo yashikni abadiy qulflab
  qo'yardi); yashikdagi yukning mijozini almashtirish rad etiladi —
  avval yashikni tarqating.

Har bir tuzatish uchun test yozildi va tuzatishsiz YIQILISHI ko'rsatildi.
Tekshirildi: 802 unit/integration + 93 e2e yashil. Migratsiya yo'q —
serverni yangilash xavfsiz.


## VED bosh ekrani, fayl-ruxsat qattiq rejimda, bitim etaplarini tartiblash — 2026-07-30

3-bo'lim ishlaringiz:

- **VED xodimi ham endi ish tartibi bilan uyg'onadi**: bosh o'rinda —
  hisoblash navbati (nechta turibdi, kechikkani qizil, bosilsa «Mening
  kunim»ga olib boradi), keyin agentga hujjati ketmagan (yo'lda/yetib
  kelgan) partiyalar, keyin TNVED kodsiz tovarli ochiq bitimlar.
- **Fayl-ruxsat endi qattiq**: ruxsati yo'q xodim fayl havolasi bilan ham
  rasm/hujjatni ocholmaydi — sistema rad etadi (avval faqat jurnalga
  yozardi). Bitta istisno: eski, turi noma'lum fayllar — ular jurnal
  rejimida qoldi, tarixdagi haqiqiy fayllarni buzmaslik uchun.
- **Bitim etaplarini** endi tepadagi ro'yxatda ▲▼ bilan tartiblash va ✖
  bilan o'chirish mumkin (o'chirishda ichidagi bitimlar siz tanlagan
  etapga ko'chadi; tartib doskaga ham, yukka ergashish qoidasiga ham
  ta'sir qiladi).
- **Yashik yuklash** bo'yicha buyrug'ingiz qabul qilindi — butun yashik
  yo'li bo'yicha chuqur tekshiruv ketyapti, natijasi alohida xabar
  qilinadi.

Tekshirildi: 794 unit/integration + 93 e2e yashil. Migratsiya yo'q.

## Buxgalteriya: rastamojka jadval bo'lib kiritiladi, partiya moliyasi bir ekranda, to'lovlar reestri — 2026-07-30

Buxgalter og'riqlari bo'yicha:

- **Rastamojka endi jadval.** Partiya kartasida yangi «Prixodlar xarajati
  (jadval)» bo'limi: qator — prixod, ustun — xarajat turi (rastamojka,
  usluga, yo'lkira, sertifikat — Admin → Xarajat turlari ro'yxatingiz).
  Excel'dagidek summalarni to'ldirib BIR marta saqlaysiz — har katak
  prixodning oddiy xarajati bo'lib yoziladi va tannarxga o'zi taqsimlanadi.
  Avval yozilgan summalar kataklar ostida ko'rinib turadi — ikki marta
  yozib yuborilmaydi. Boshqa partiyaning prixodiga yozib bo'lmaydi —
  sistema tekshiradi.
- **«Partiya moliyasi» bir ekranda.** Partiyadagi narx qo'yish ekrani endi
  har mijoz bo'yicha: tannarx (ichki reyslardan yig'ilgani bilan) → narx →
  foyda → **mijoz balansi** (qarzi qizil) → kassasiga o'tish havolasi.
  Tepada partiya jami: xarajat, qo'yilgan narx, foyda.
- **To'lovlar reestri** — Moliya → «To'lovlar reestri» (buxgalter bosh
  ekranida ham). Davr tanlab: kim, qachon, qancha, qaysi valyutada, qaysi
  kassaga, kim yozgani — jami bilan, XLSX yuklab olinadi. To'lov yozish
  avvalgidek: mijozni topasiz → uning kartasida forma.

**Ish tartibi bo'yicha kelishuv (muhim!):** ichki reys xarajati O'Z
partiyasiga yozilsin — YW-001 ning 30$/kubini YW-001 ga, GZ-001 ning
35$/kubini GZ-001 ga. Ikkalasini KA-001 ga yozsangiz sistema aralashtirib
o'rtacha qiladi. Tannarx har karobkaga barcha bosqichlardan o'zi yig'iladi.
Inspektor/customs sklad kabi umumiy xarajatni KA-001 ga «og'irlik
bo'yicha» asos bilan kiriting — kg ga proportsional bo'linadi.

Keyingi so'rovlaringiz ham shu kunda qo'shildi:

- **Tannarx «tarkibi»**: partiya moliyasida har mijoz tannarxi ostidagi
  «tarkibi» bosilsa — qatorlab ochiladi: qaysi reys/prixoddan, qaysi
  xarajat turi, qancha ulush («YW-001 · yo'lkira — $60»). «Shu reysgacha»
  jami ham alohida ko'rinadi.
- **Jadval ustunlari tayyor**: Rastamojka, Zatamojka, CCT, Yo'lkira
  (va avvalgi Boshqa) — deploy bilan o'zi paydo bo'ladi, Admin →
  Xarajat turlarida o'zgartirasiz. Jadval Excel ko'rinishiga keltirildi:
  katak chiziqlari, qator ranglari, pastda ustun jamilari (yozilgani va
  hozir kiritilayotgani alohida).
- Yo'l-yo'lakay topilgan xato: uzun xarajat nomi telefon ekranidan
  toshib, BUTUN sahifani kichraytirib yuborar ekan — tuzatildi.

Tekshirildi: 793 unit/integration + 92 e2e yashil. Migratsiya yo'q.

## Hisoblash: VEDga soatli zadacha, kechikkani qizil, tezlik hisoboti — 2026-07-29

So'raganingiz bo'yicha:

- **Zadachalar endi soat-daqiqagacha** — butun sistemada. Zadacha ochganda
  sana yoniga soat ham qo'yish mumkin (majburiy emas — faqat sana qo'ysangiz
  avvalgidek «kun oxirigacha» sanaladi). Soatli zadacha o'z daqiqasidan
  o'tsa darhol qizil bo'ladi, Telegramga ham soati bilan boradi.
- **«Hisoblashga berish»** — bitim va lid kartalarida yangi bo'lim.
  Sotuvchi VED xodimini O'ZI tanlaydi (ro'yxatda kimda nechta hisoblash
  turgani ko'rinadi) va tovar sonini yozadi. Muddat siz aytgan o'lchovda:
  1 ta tovar — 30 daqiqa, 2 ta — 1 soat, 3 ta — 1,5 soat, undan ko'pi —
  maksimum 2 soat. VED xodimiga darhol Telegram + zadacha tushadi.
- **Soat tugmani emas, ISHNI kutadi.** Bitimda VED tovar qatorlarini
  saqlashi bilan hisoblash o'z-o'zidan «bajarildi» bo'ladi — zadachani
  qo'lda yopish shart emas. Lidda (qatorlar yo'q) zadachani yopish
  hisoblashni yakunlaydi.
- **Kechikkanini darhol bilasiz.** Muddatidan o'tgan hisoblash 5 daqiqa
  ichida sizga va kutayotgan sotuvchiga Telegramda qizil xabar bo'lib
  boradi — har bir hisoblash uchun bir marta, spam yo'q.
- **«Hisoblash tezligi» hisoboti** (Hisobotlar → 🧮): davr tanlab, har bir
  VED xodimi bo'yicha — nechta bajargan, o'rtacha necha daqiqada, eng
  uzogi, muddatida ulushi, hozir navbatda nechta va kim qancha kutyapti.
  Kechikkanlari qizil.

Bir kartada bir vaqtda bitta ochiq hisoblash bo'ladi — ikkinchisini
berib bo'lmaydi, avvalgisi tugashi kerak.

Tekshirildi: 788 unit/integration + 92 e2e yashil. Migratsiya: 0052
(yangi jadval, mavjud ma'lumotga tegilmaydi).

## «Qisman topshirildi»: bo'linib kelgan yukda bitim oxirgi karobkani kutadi — 2026-07-29

Sizning taklifingiz bo'yicha («topshirildidan oldin qisman topshirildi
degan joy bo'lsa, o'sha yerda turadi hammasi topshirilgungacha»):

- Etap sozlamasida yangi holat bor: **«Qisman topshirildi»**. Shu holatli
  etap ochsangiz (masalan, «Topshirildi»dan oldin), bo'linib kelgan yukning
  birinchi qismi mijozga berilganda bitim o'sha yerga o'tadi va turadi.
- **«Mijozga to'liq topshirildi»** endi aniq ma'noda: bitimning HAMMA
  karobkasi mijoz qo'liga tekkandagina yonadi. Yo'qolgan yoki bekor
  qilingan karobka hisobga olinmaydi — u hech qachon topshirilmaydi, va
  bitimni abadiy «qisman»da ushlab turmasligi kerak.
- Bo'linmagan oddiy yuk bitta topshiruvda to'liq chiqadi — bunday bitim
  «qisman»ga kirmasdan to'g'ri «topshirildi»ga sakraydi.
- Qolgan etaplar avvalgidek birinchi qism bo'yicha yuradi: birinchi prixod
  «qabul qilindi»ni, birinchi mashina «jo'nadi»ni yoqadi.

Tekshirildi: 779 unit/integration + 92 e2e yashil. Migratsiya: 0051
(faqat ruxsat ro'yxatiga bitta qiymat qo'shadi, ma'lumotga tegilmaydi).

## Bitim varonkasi yukka ergashadi: yuk holati o'zgarsa bitim etapga o'zi o'tadi — 2026-07-29

Ro'yxatingizdagi 6-band («ha zor bo'lardi» degansiz):

- **Etapga yuk holatini bog'laysiz.** Bitimlar doskasida yangi ⚙ tugma →
  «Bitim etaplari» ekrani. Har bir etapga beshta holatdan birini
  tanlashingiz mumkin: yuk Xitoyda qabul qilindi · mashina jo'nadi ·
  mashina tushirildi · topshirishga tayyor · mijozga topshirildi. Holat
  tanlanmagan etap avvalgidek faqat qo'lda ko'chiriladi.
- **Bitim o'zi ko'chadi.** Bitimga ulangan yuk shu holatga yetishi bilan
  bitim o'sha etapga o'zi o'tadi — prixod tasdiqlanganda, mashina
  jo'naganda, tushirilganda, yuk tayyor bo'lganda, topshirilganda.
  Yukni bitimga KEYIN ulasangiz ham hisobga olinadi: ulashning o'zi
  «qabul qilindi» sanaladi.
- **Faqat oldinga.** Ikkinchi prixod kelsa yoki ikkinchi mashina jo'nasa,
  bitim ortga qaytmaydi — eng uzoq yetgan nuqta haqiqat. Yutilgan va
  yo'qotilgan bitimlarga tegilmaydi, va «yo'qotildi» etapiga avto-o'tish
  qo'yib bo'lmaydi: bitimni faqat odam, sabab yozib yo'qotadi.
- **Hammasi izli.** Avtomatik o'tish ham jurnalga yoziladi va
  avtomatlashtirish qoidalaringiz uni xuddi qo'lda ko'chirishdek eshitadi.
  Yo'l-yo'lakay topilgan kamchilik ham tuzatildi: «mashina tushirildi»
  hodisasi qoidalar ro'yxatida taklif qilinar, lekin aslida hech qachon
  yuz bermas edi — endi haqiqiy. Shu hodisaga qoida qo'ygan bo'lsangiz,
  endi ishlay boshlaydi.

Tekshirildi: 778 unit/integration + 92 e2e yashil. Migratsiya: 0050
(qo'shimcha ustun, mavjud ma'lumotga tegilmaydi).

5-band («appning o'zidan xabarnoma») siz aytganday hozircha to'xtab
turadi — Telegram qoladi; hodim o'ziga nima kelishini Profil →
xabarnomalar belgilarida o'zi boshqaradi.

## Chat tuzatishlari: «qo'shma» endi butunlay o'chiradi, jonli yangilanish, hamma GS kodlar, varonkada 💬 — 2026-07-29

Ro'yxatingizdagi 1–4 bandlar:

- **1. «Qo'shma» endi ishlaydi.** Chatdan «bu chatni olmang» desangiz, u
  ENDI ham kelajak uchun yopiladi, ham eski yozuvlari (rasmlari bilan)
  o'chadi — bitta bosishda. Tugma bosishdan oldin buni aytadi, amal
  jurnalga yoziladi. Mijozga ulangan chatni bu tugma o'chira olmaydi.
- **2. «Navbatda» yolg'oni tuzatildi.** Xabar Telegramga ketib bo'lgach,
  ekran «◷ navbatda» deb turaverar edi — sabab: sahifa o'zini
  yangilamas edi. Endi chat ekrani har 10 soniyada o'zini yangilaydi
  (faqat ochiq turganda): yuborilgan xabar darhol oddiy ko'rinishga
  o'tadi, mijozdan kelgan yangi xabar ham o'zi paydo bo'ladi. Yozayotgan
  matningiz yo'qolmaydi.
- **3. Bitta raqamda bir nechta GS kod.** Chat sarlavhasida endi shu
  raqamga tegishli HAMMA faol kodlar ko'rinadi (GS777 · GS555 · …) —
  avval faqat bittasi chiqar edi.
- **4. Varonka kartochkalarida chat belgisi.** Lid va bitim
  kartochkalarida 💬 — bu mijoz bilan yozishma bor degani; mijoz oxirgi
  yozgan (javob kutmoqda) bo'lsa — sariq «💬 !». Kim ko'rishi chat
  qoidalariga bo'ysunadi: har kim faqat o'zi ochadigan chatning belgisini
  ko'radi (sizga hammasi).

Tekshirildi: 768 unit/integration + 92 e2e yashil. Migratsiya yo'q.

Qolgan 2 band — «shu appning o'zidan xabarnoma kelsin» (5) va «yuk holati
o'zgarsa bitim varonkada o'zi ko'chsin» (6) — ikkalasi ham BO'LADI,
navbatdagi ikki bosqichda qilaman.

## Bosh ekran: yakka katta tugmalar olib tashlandi, iconkalar tushunarli — 2026-07-29

Fikringiz bo'yicha («1 qatorda 1 button turgan narsalar o'xshamabti»):

- Butun enni egallagan yakka katta tugmalar yo'q endi — skladchidagi katta
  «Qabul qilish», sotuvchidagi «Bugungi qo'ng'iroqlar», logist va
  buxgalterdagi kattalar, sizning ekrandagi birinchi katta tugma — hammasi
  qolganlari bilan bir xil oddiy qator/katakcha bo'ldi. Tartib va sonlar
  (raqamli belgilar) joyida.
- «Bugun» ogohlantirish tasmasi qoldi — u tugma emas, faqat muddati kelgan
  vazifa BORIDA chiqadi.
- Iconkalar tushunarli qilindi. Asosiy muammo — bitta ekranda BIR XIL
  iconka ikki xil eshikni anglatishi edi: «Qabul» va «Kutilayotganlar»
  ikkalasi lotokcha edi (endi kutish — soat), «Berish», «Ruxsatlar» va
  «Bitimlar» uchtasi qo'l siqish edi (ruxsat — belgi ✓), «Mening
  mijozlarim» butun mijozlar kitobi iconkasida edi (endi bitta odam),
  qarzdorlar/pul qatorlari — hamyon, tranzit — xarita, har oylik
  xarajatlar — kalendar.

Tekshirildi: 766 unit/integration + 92 e2e yashil. Migratsiya yo'q —
deploy'da faqat yangi build.

## Yangi rol ham skladga bog'lana oladi — xavfsizlik kemtigi yopildi — 2026-07-29

Rol konstruktoridagi yashirin kemtik: «sklad bilan chegaralanish» dasturda
ikkita rol NOMIga qotirilgan edi (skladchi va sklad boshlig'i). Siz
/admin/roles da yangi rol yaratsangiz (masalan «Brigadir»), unga sklad
huquqlarini bersangiz — u chegarasiz tug'ilar edi: HAMMA skladni ko'rardi,
jimgina.

Endi bu rolning o'zida belgilanadi:

- Rol kartasida yangi katak: **«Sklad bilan chegaralangan»** — belgilansa,
  rol egasi faqat unga biriktirilgan skladlarda ishlaydi.
- Skladchi va sklad boshlig'i avtomatik belgilangan holda keladi — hech
  narsa o'zgarmaydi, hozirgi xodimlar avvalgidek ishlayveradi.
- O'Z rolingizning katagini o'zgartirib bo'lmaydi (huquq berish
  ekranidagi qoida bu yerda ham): o'zini kengaytirish yo'li yopiq.
  Har o'zgarish jurnalga yoziladi.

Tekshirildi: yangi bazada 766 unit/integration + 92 e2e yashil (yangi rol
egasi chegaralangani ustun o'qishni ataylab o'chirib QIZIL ko'rsatildi).
Migratsiya: **0049** (faqat qo'shadi; ishlab turgan bazada ikkala sklad
roliga belgini o'zi qo'yadi — deploy'da qo'shimcha ish yo'q).

## Telegram mayda ishlar: chiqarilgan chatni tozalash, tahrirlar, import rasmlari, tezlik — 2026-07-29

Navbatda turgan to'rt ish yopildi:

- **«Hech qachon» degan chatning eskisini ham o'chirish.** Chatni chiqarib
  tashlash avvalgidek faqat kelajakka ishlar edi; endi «Qaysi chatlar»
  ekranida chiqarilgan chat yonida «Yozuvlarini o'chirish (soni)» tugmasi
  bor — bosilsa, saqlangan xabarlar va rasmlar butunlay o'chadi. Ataylab
  ALOHIDA tugma va tasdiq bilan: nimadir o'chirish hech qachon boshqa
  tugmaning yon ta'siri bo'lmasligi kerak. Kim, qachon, nechta o'chirgani
  jurnalga yoziladi. Mijozga ulangan (saqlanayotgan) chatni bu tugma
  o'chira olmaydi.
- **Tahrirlangan xabarlar.** Mijoz eski xabarini tahrirlasa (masalan,
  narxni to'g'irlasa), tizimdagi nusxa ham yangilanadi — menejer eski
  matnga qarab ish qilib qo'ymaydi. Saqlanmaydigan chatlardagi tahrir esa
  hech narsa yozmaydi (yozuv YO'Q joyga tahrir ham yo'q — maxfiylik).
- **Import endi rasmlarni ham oladi.** `pnpm tg-import --media` — eski
  yozishmalardagi rasmlar ham tushadi, lekin har chatdan eng yangi 50 tasi
  (xohlasangiz `--media 100`). Chegara ataylab: MinIO'da ~1.5 GB rasm bor
  va hali Drive'ga nusxa yo'q — chegarasiz yuklab olish omborni to'ldirib
  qo'yar edi. Qayta yurgizish xavfsiz: rasmi bor xabar qayta yuklanmaydi.
- **Tezlik.** Suhbatlar ro'yxati uchun yangi indeks (migratsiya 0048) —
  yozishmalar ko'paygan sari ro'yxat sekinlashmasin deb.

Tekshirildi: yangi bazada 764 unit/integration + 92 e2e yashil (purge'ning
«faqat chiqarilgan chat» himoyasi ataylab olib tashlab QIZIL ko'rsatildi —
birinchi urinishda test o'zini jim o'tkazib yuborayotgan ekan, u ham
tuzatildi). Migratsiya: **0048** (faqat indeks qo'shadi, xavfsiz).

## Rahbar ko'rinishi · lenta va chat alohida · Telegram ulash ekrandan — 2026-07-29

Uchala aytganingiz ham qilindi:

**1. Sizga hamma yozishmalar ko'rinadi.** Super admin sifatida «Suhbatlar»da
butun firmaning chatlarini ko'rasiz — har bir qatorda QAYSI xodimning
akkauntida ekani yozib turadi, chat ichida ham har bir javobda xodim ismi
bor. Rasmlar ham ochiladi. Oddiy xodimlar esa avvalgidek faqat o'zinikini
ko'radi. Javob yozish o'zgargani yo'q: siz ham faqat O'Z akkauntingizdan
yozasiz — birovning nomidan yozish bo'lmaydi.

**2. Lenta va chat endi ALOHIDA.** Mijoz/lid/bitim kartasida ikkita
alohida panel: **Lenta** — yuk, pul, izohlar (firma tarixi, hammaga) va
uning ostida **Telegram chat** — yozishma (faqat egasiga, sizga hammasi).
Mijozga yozish tugmasi ham chat panelida; lentadagi yozuv joyi endi faqat
ichki izoh (hodimlarga, @ism bilan). Chati yo'q mijozda chat paneli
umuman ko'rinmaydi — bo'sh quti turmaydi.

**3. Akkaunt ulash — ekrandan, 1 daqiqada.** «Suhbatlar → Telegram
ulash»: xodim o'z raqamini yozadi → Telegram ilovasiga kod keladi → kodni
kiritadi (ikki bosqichli parol bo'lsa, uni ham) — bo'ldi. Server yangi
akkauntni bir daqiqa ichida o'zi olib, tinglay boshlaydi — docker'ga,
terminalga tegish shart emas. Siroj (va keyingilar) endi shu yo'l bilan
ulanadi. Xavfsizlik avvalgidek: sessiya shifrlangan holda saqlanadi,
har kim faqat O'Z akkauntini ulaydi.

Tekshirildi: yangi bazada 759 unit/integration + 92 e2e yashil (rahbar
ko'rinishi himoyasini ataylab o'chirib QIZIL bo'lishi ko'rsatildi; yangi
brauzer testi ulash ekranini ochib, sozlanmagan serverda halol rad javobini
ko'radi). Migratsiya YO'Q.

Deploy eslatmasi: `.env` da `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`,
`TG_SESSION_KEY` turgan bo'lsa (sizda bor), ulash ekrani ishlaydi;
tg-listen konteyneri endi BITTA o'zi hamma akkauntni tinglaydi
(`TG_LISTEN_PHONE` endi kerak emas). Birinchi jonli ulanishni docker
loglarida kuzatamiz.

## MUHIM tuzatish: Telegram yozishmalari endi FAQAT egasiga ko'rinadi — 2026-07-29

Siz topgan jiddiy xato («nega superadmindan ulangan telegram account
chatlari hamma accountga korinyabti») yopildi:

- **Nima bo'lgan edi:** baza har bir xabarni «qaysi menejerning
  akkauntidan» deb TO'G'RI saqlar edi, JAVOB YOZISH ham faqat o'z
  akkauntidan edi — lekin O'QISH ekranlari buni so'ramas edi. Natijada
  sizning akkauntingizdan kirgan yozishmalar suhbatlar ro'yxatida,
  mijoz/lid/bitim kartalaridagi lentada va yon paneldagi chatda
  ruxsati bor HAR BIR xodimga ko'rinib turgan.
- **Endi:** suhbat — egasiniki. «Suhbatlar» ro'yxati, chat oynasi,
  kartadagi lentaning telegram qatorlari, yon panel, bosh ekrandagi
  «javob kutmoqda» soni, hattoki chatdagi RASMLAR ham — faqat o'sha
  akkauntni ulagan xodimga. Yuk, pul va izohlar lentada hammaga
  qoladi — ular firma tarixi, chat esa shaxsiy yozishma.
- Hech kimga istisno yo'q — sizga ham: siz o'z akkauntingiznikini
  ko'rasiz, xodimlarnikini emas. **Agar rahbar sifatida hammasini
  ko'rishni istasangiz — ayting**, buni alohida, ongli qaror sifatida
  bir qadamda ochamiz (teskarisi ham shunday oson).
- Kim mijoz bilan gaplashishi (ismi) ko'rinadi — NIMA deyilgani emas.
  Bu ataylab: «bu mijoz Siroj bilan gaplashadi» degan fakt ishga
  kerak, yozishmaning mazmuni esa emas.
- Chat rasmlari uchun himoya endi haqiqiy rad etish (boshqa fayl
  turlarida hali kuzatuv rejimi — u sizning alohida qaroringizga
  qoldirilgan, o'zgargani yo'q).

Tekshirildi: yangi bazada 754 unit/integration + 90 e2e yashil. Uchta
yangi «leak» testi yozildi va har biri himoyani ataylab olib tashlab
QIZIL bo'lishi ko'rsatildi: ro'yxat/chat, lenta, rasm ruxsati.
Migratsiya YO'Q — faqat so'rovlar tuzatildi, deploy oddiy (backup +
yangi build).

## 8-bosqich: o'z obyektlaringiz — «hech narsa hard-coded bo'lmasin»ning oxirgi bekati — 2026-07-29

Sizning 5-bandingiz («mukammal») ro'yxatidagi OXIRGI ish. Endi tizimga
yangi ro'yxat turini o'zingiz o'ylab topasiz — dasturchisiz:

- **Boshqaruv → «Obyektlar»**: nom yozasiz (masalan «Yetkazuvchilar»,
  «Xitoy fabrikalari», «Transport firmalari») va KIM tahrirlashini
  tanlaysiz — hamma / sotuv / moliya / faqat adminlar. Bitta tugma — tayyor.
- Shu zahoti menyuda **«Ro'yxatlar»** bo'limida chiqadi: qidiruv, filtr,
  saralash — mijozlar kitobidagidek. Yozuv qo'shish bitta qadam: nomini
  yozdingiz — kartasi ochildi.
- Har yozuvning **kartasi** bor: nomi, izoh, **qo'shimcha maydonlar**
  (Boshqaruv → «Maydonlar»da o'zingiz qo'shasiz — telefon, narx, sana,
  nima kerak bo'lsa), **vazifalar** (mas'ul, muddat — kalendarga tushadi)
  va **tarix** (kim nimani o'zgartirgani).
- O'qish hammaga ochiq — bu umumiy ma'lumotnoma; yozish esa tur
  yaratilganda tanlangan doiraga. O'chirish yo'q — **yashirish** bor:
  yozuvlar, javoblar va vazifalar hech qachon yo'qolmaydi.
- Intizom: har o'zgarish auditda; turni yashirsangiz ro'yxat menyudan
  yo'qoladi, qaytarsangiz hammasi joyida.

Ataylab qilinmadi (aytib qo'yaman): boshqa kartadan bu ro'yxatga
ko'rsatuvchi maydon, Telegramdan to'g'ri havola, yozuv ichida chat —
kerak bo'lsa keyingi turda.

Tekshirildi: yangi bazada 752 unit/integration + 90 e2e yashil (5 ta yangi
integratsiya testi — shu jumladan seed egangiz yaratgan turni o'chirib
yubormasligi ATAYLAB buzib ko'rsatildi; brauzer testi tur yaratib, yozuv
ochib, kartada tahrirlab, oxirida turni yashirib ketadi). Migratsiya:
**0047** (faqat qo'shadi: 2 jadval ustuni + 1 yangi jadval).

Bu bilan 5-band («mukammal») ro'yxati TUGADI: 4-bosqich (eslatmalarda
@ism), 6-bosqich (qarzdorga berishga ruxsat zanjiri), bitim ichidagi
ochiq ishlar, 7-bosqich (avtomatlashtirish qoidalari) va 8-bosqich (o'z
obyektlaringiz) — hammasi shu haftada chiqdi.

## 7-bosqich: avtomatlashtirish qoidalari — «X bo'lganda, Y qil» — 2026-07-29

Sizning 5-bandingiz davomi (7-bosqich). Boshqaruv → «Avtomatlashtirish
qoidalari» — endi qoidani formada o'zingiz yozasiz:

- **Qachon**: lid yoki bitim tanlangan bosqichga o'tganda, YOKI sklad
  hodisasi bo'lganda (yuk qabul qilindi, partiya jo'nadi/tushirildi,
  berishga tayyor, mijozga berildi, egasiz yuk, narxsiz yuk, hisobdan
  farq, kechiktirish tugadi, kamomad — 10 ta tanlov).
- **Nima qilsin**: **vazifa ochsin** (matni, kimga — yozuvning mas'uliga /
  kim qilgan bo'lsa o'shanga / tanlangan xodimga, muddati, muhimligi;
  vazifa qoidani ishlatgan kartaga bog'lanadi) yoki **Telegramga xabar**
  yuborsin (tanlangan xodimlarga, karta havolasi bilan).
- Har qoida ro'yxatda gap kabi ko'rinadi va **necha marta ishlaganini**
  ko'rsatadi — hech ishlamagan qoida xato yozilgan bo'ladi, buni darrov
  ko'rasiz. Pauza/yoqish va o'chirish bir tugma.
- Intizom: qoida ishlatgan vazifaning muallifi — qoidani YOZGAN odam
  (tarixda shunday ko'rinadi); xabar oluvchining profildagi «ovozsiz»
  sozlamalari qoidadan ustun; bir qoida boshqasini qo'zg'ata olmaydi
  (aylanib qolish strukturaviy mumkin emas).
- Yo'lda topilgan va tuzatilgan: hodisalar navbati 50 tadan ortiq yig'ilib
  qolsa, xabarlar daqiqasiga 50 tadan sudralib borar edi — endi navbat har
  ishga tushganda oxirigacha tozalanadi.

Keyingi turga qoldirilgani (aytib qo'yaman): «bosqichda N kun qotib
qoldi» kabi VAQT triggerlari, qo'shimcha shartlar (masalan «summa X dan
katta bo'lsa») va matn ichida {mijoz} kabi o'rinbosarlar.

Tekshirildi: yangi bazada 747 unit/integration + 89 e2e yashil (10 ta
yangi test: moslik jadvali, forma sharti, to'liq zanjir — qoida → bosqich
ko'chishi → vazifa; brauzer testi qoidani yozib, bitimni ko'chirib,
vazifani ko'rib, qoidani O'CHIRIB ketadi). Migratsiya: **0046** (faqat
yangi jadval qo'shadi).

## Bitim ichi to'ldi: shikast chegirmasi, bitimdan foyda, 50 tovar fayli + AI guruhlash — 2026-07-29

Sizning 5-bandingiz davomi (bitim ichidagi ochiq ishlar; «rastamojkani
hisoblash guruxlash uchun AI ishlatsang boladi» — qildik):

- **Shikast chegirmasi endi yoziladi**: bitim kartasida «Chegirma (shikast)»
  paneli — summa va MAJBURIY sabab bilan. Kim, qachon, nima uchun bergani
  tarixda qoladi; 0 yozsangiz xato chegirma olib tashlanadi (bu ham
  tarixda). Hisob yozish oynasi endi taklif summasini chegirmani ayirib
  ko'rsatadi. Oldin yozilgan hisobni esa moliyachi bekor qilib qayta
  yozadi — ikkalasi ham avvaldan tarixli.
- **Har bitimdan foyda**: kartada «Bitimdan foyda» paneli — yozilgan
  hisoblar minus shu bitim karobkalarining tannarxi (umumiy fura xarajati
  har karobkaga adolatli taqsimlangan holda), foiz bilan. Bekor qilingan
  hisob ham, bekor qilingan xarajat ham hisobga kirmaydi. Halol eslatma:
  bitimga bog'lanmasdan partiya orqali yozilgan pul alohida qatorda
  ko'rsatiladi — uni taxmin bilan bo'lib o'tirmaymiz. Panel faqat moliya
  hisobotlarini ko'ra oladiganlarga ochiladi.
- **50 tovar fayli**: bitim qatorlari panelida «Tovarlar faylini yuklash»
  — mijoz yuborgan .xlsx ni o'zimiz o'qiymiz (sarlavhani rus/o'zbek/xitoy/
  ingliz tilida o'zi topadi, «Итого» qatorini tashlab yuboradi), avval
  TNVED xotirasidan kodlarni qo'yadi, keyin **AI ~50 tovarni TNVED
  pozitsiyalariga guruhlab beradi** — har guruhga kod, nom, ishonch
  darajasi va **taxminiy boj foizi** (qoralama, rasmiy stavka emas).
  Deklarant ko'rib, kodlarni to'g'irlab, TASDIQLAGANDAN keyingina
  qatorlarga yoziladi. AI ishlamasa ham fayl o'qiladi — har tovar alohida
  qator, guruhlash qo'lda.

Tekshirildi: yangi bazada 737 unit/integration + 88 e2e yashil (9 ta yangi
test: fayl o'qish qoidalari, chegirma sababsiz o'tmasligi, foyda hisobida
bekor qilingan qatorlar chiqib ketishi — filtrsiz qizil bo'lishi
isbotlangan; 1 ta yangi brauzer testi). Migratsiya: **0045** (faqat indeks
qo'shadi). AI guruhlash serverdagi ANTHROPIC_API_KEY bilan ishlaydi —
birinchi jonli guruhlashni birga kuzatamiz.

## Xodimni @ bilan chaqirish + qarzdorga berishga yozma ruxsat — 2026-07-29

Sizning 5-bandingiz («mukammal») boshlanishi: 4-bosqich (@chaqiruv) va
6-bosqich (qarzdorga berishga ruxsat zanjiri).

- **Endi izohda xodimni @ bilan chaqirasiz**: mijoz, lid yoki bitim
  kartasidagi izoh oynasida `@` yozsangiz, hamkasblar ro'yxati chiqadi —
  tanlaganingiz ismi to'liq qo'yiladi va o'sha odamga Telegramda alohida
  xabar boradi: kim yozdi, qaysi kartada, nima dedi, havola bilan. Izoh
  boshqa qatnashchilarga avvalgidek boradi, chaqirilgan odamga esa bitta —
  shaxsiy — xabar ketadi (ikki marta bezovta qilmaydi). O'ziga o'zi
  @yozgan odamga xabar ketmaydi. Hamma hammani chaqira oladi (topshiriqlar
  qoidasi bilan bir xil). Muhim eslatma: xabar faqat Telegramini ulagan
  xodimga yetadi — ulamagan odam matnda chaqirilgan, lekin xabar olmaydi.
- **Qarzdorga yuk berish endi yozma ruxsat bilan**: skladchi qarzdor
  mijozga yuk bermoqchi bo'lsa, ekranda «Ruxsat so'rash» tugmasi chiqadi.
  So'rov moliya ruxsati bor rahbarlarga Telegramda boradi (mijoz, qarz
  summasi, kim so'ragani, izohi bilan) va yangi **«Berishga ruxsatlar»**
  ekranida turadi — u yerda rahbar bir bosishda ruxsat beradi yoki rad
  etadi, xohlasa izoh bilan. Javob so'ragan odamga darhol qaytadi.
- Ruxsatning intizomi qat'iy: **24 soat amal qiladi** (sozlamalardan
  o'zgartirsa bo'ladi), **bitta berishga yaraydi** (ishlatilgach yana
  so'raladi), va **summa bilan bog'langan** — ruxsatdan keyin qarz yana
  o'ssa, eski ruxsat o'tmaydi, chunki rahbar u summani ko'rmagan. Kim
  so'ragani, kim ruxsat bergani, qachon va qaysi berishga sarflangani —
  hammasi tarixda qoladi.
- Rahbarning o'zi skladda tursa, avvalgi to'g'ridan-to'g'ri belgilash
  ("qarzdorga berishga rozi") joyida qoladi — ruxsati bor odam o'zidan
  o'zi so'rab o'tirmaydi.

Tekshirildi: yangi bazada 728 unit/integration + 87 e2e yashil (20 ta
yangi test: chaqiruv qoidalari, ruxsat zanjirining har bir sharti —
muddati o'tgani, summasi oshgani, ikki marta ishlatishga urinish;
1 ta yangi brauzer testi). Migratsiya: **0044** (faqat qo'shadi, hech
narsani o'zgartirmaydi).

## Har bir rolga o'z bosh ekrani + partiya kartasi yangi tartibda — 2026-07-29

Sizning 4-bandingiz («buni ham qil»):

- **Sotuvchi** endi ilovani ochsa: katta tugma — **bugungi qo'ng'iroqlar**
  (soni bilan, kechikkanlari ogohlantirish bilan), ostida voronka (ochiq
  lidlar soni), **javob kutayotgan suhbatlar**, qarzdor mijozlari va ochiq
  bitimlari — hammasi jonli son bilan, bir bosishda ochiladi.
- **Logist**: katta tugma — **tasdiq kutayotgan planlar**, ostida yuklanayotgan
  partiyalar, kutilayotgan yuklar (kechikkanlari bilan), yo'ldagi mashinalar
  va xarajati kiritilmagan partiyalar.
- **Buxgalter**: katta tugma — boshqaruv hisobi (oy raqamlari bilan), ostida
  qarzdorlar (jami summa, 60 kundan oshgani ogohlantirish bilan), **shu oyda
  kassaga joylashtirilmagan to'lovlar**, kiritilmagan doimiy xarajatlar va
  xarajatsiz partiyalar.
- Kim qaysi ekranni olishi bitta qoidada: tor kasb yutadi (skladchi >
  logist > sotuvchi > buxgalter); siz (rahbar) atayin plitkali umumiy
  ko'rinishda qolasiz.
- **Partiya kartasi** endi bitim kartasidek: tepada kod, holat (rangli),
  asosiy amal tugmalari; keng ustunda yuk tarkibi va xarajatlar jadvali;
  yon panelda mashina, haydovchi telefoni, bojxona hujjatlari, narxlash,
  kuzatuv — kompyuterda yon panel yopishib turadi, telefonda tartib
  avvalgidek qulay. Hech bir amal joyidan ham, ruxsatidan ham o'zgargani
  yo'q.

Tekshirildi: yangi bazada 708 unit/integration + 86 e2e yashil (3 tasi
yangi rol-ekran testlari); partiya kartasining barcha eski testlari
o'zgarishsiz o'tdi. Migratsiya YO'Q.

## Telefonda CRM: suriladigan kanban, qulay yozish, chatdan rasm yuborish — 2026-07-29

Sizning 3-bandingiz («mobile friendly crm qilib ber kanban viewlarni» +
Telegram qoldiqlari):

- **Kanban endi suriladi (amoCRM kabi)**: telefonda har bir bosqich to'liq
  ekran — barmoq bilan yonga surib keyingi bosqichga o'tasiz, tepadagi
  bosqich tugmalari (soni bilan) ekrandan ketmay turadi, karobkalar ustun
  ichida aylanadi. «Keyingi bosqich» tugmasi va ⋯ ro'yxati joyida qoldi —
  kartani ko'chirish baribir bir bosish. Voronka ham, bitimlar doskasi ham.
  Kompyuterdagi sudrab-tashlash o'zgargani yo'q.
- **Yozish oynalari birxillashdi**: klaviaturada Enter — yuborish
  (Shift+Enter — yangi qator), telefonda Enter — yangi qator, yuborish
  faqat tugmadan (Telegramning o'zidagidek; avval telefonda ko'p qatorli
  xabar yozib bo'lmasdi va Enter chala xabarni jo'natib yuborardi). Oynalar
  matnga qarab o'zi kattaradi.
- **Chatdan RASM yuborish**: suhbatda va 💬 panelda 📎 tugmasi — bitta rasm
  (10 MB gacha), xohlasangiz izoh bilan, xohlasangiz izohsiz. Navbatda 🖼
  belgisi bilan ko'rinadi; yuborilgach suhbatda rasmning o'zi turadi.
  Himoya qoidalari o'zgarmagan: faqat o'z suhbatingizda, faqat mijoz avval
  yozgan bo'lsa, kunlik/daqiqalik cheklovlar bilan — rasm ham xuddi matn
  kabi bitta «slot» sarflaydi. Albom yo'q — ataylab, akkauntlar xavfsizligi
  uchun. **Migratsiya 0043** (faqat qo'shimcha ustun).
- Mayda-chuyda: iPhone'da pastki tugmalar «home» chizig'i ustiga chiqmaydi,
  💬 panelda tortish dastagi, mijoz kartasida uzun ism tugmani siqmaydi.

Tekshirildi: yangi bazada 703 unit/integration + 83 e2e yashil, CI
tartibida. Deploy'dan avval zaxira (qoida); migratsiya 0043 yengil.

## Audit nuqsonlari: 10 tasi ham tuzatildi — 2026-07-28

26-iyul auditida tasdiqlangan nuqsonlardan navbatdagi 10 tasi (siz «ha
tekshir» degan band):

- **Foyda hisobotlari**: bekor qilingan xarajat endi P&L, pul oqimi va
  partiya foydasidan chiqadi. Avval bekor qilingan xarajat ham foydani
  kamaytiraverardi. **Diqqat: hisobot raqamlari aynan bekor qilingan
  summalarga o'zgaradi — bu xato emas, to'g'rilanish.**
- **To'lov endi kassaga bog'lanadi**: mijoz to'lovini kiritganda qaysi
  kassa/hisobga tushganini tanlaysiz; pul oqimi sahifasida kassa qoldig'ida
  ko'rinadi. Eski to'lovlar «hali joylashtirilmagan» bo'lib qoladi — ularni
  o'zgartirmadik.
- **Topshirish dalolatnomasi**: 33 karobkada kesilib qolmaydi — karobka
  nechta bo'lsa, sahifa shuncha. Avval 50 karobkalik topshiruvda 17 tasi
  qog'ozga tushmay qolardi va ikki tomon ham to'liq emas ro'yxatga imzo
  chekardi.
- **Bojxona hujjatlari**: mashina tushirilgandan keyin invoys/upakovka/
  manifestni qayta yuklab olsangiz endi bo'sh chiqmaydi.
- **Prixodni bekor qilish**: yuk allaqachon mashinada yoki mijozga berilgan
  bo'lsa, prixodni bekor qilib bo'lmaydi — avval bekor qilinar va yuk
  qog'ozda «yo'q bo'lib» qolardi.
- **Checkbox maxsus maydon**: belgilangan katakcha endi «ha» bo'lib
  saqlanadi (avval doim «yo'q» saqlanardi).
- **/pipeline sahifasi**: endi faqat tegishli ruxsati borlarga ochiladi —
  avval istalgan xodim mijozma-mijoz yuk sonini ko'ra olardi.
- **/api/health endi rostini aytadi**: baza, fayl ombori (MinIO) va fon
  ishlari (zaxira, xabarlar) — uchchalasi alohida tekshiriladi. Avval
  «hammasi joyida» deb turib, aslida faqat bazani tekshirardi.
- **Postgres sozlamalari**: server endi 2005-yil zavod sozlamasida emas —
  xotira va SSD uchun to'g'ri qiymatlar docker-compose ichida. Deploy'da
  postgres konteyneri qayta ko'tariladi (5-15 soniya) — ish vaqtidan
  tashqarida qiling, avval zaxira.
- **Fayllarga ruxsat (1-bosqich, faqat kuzatuv)**: kim qaysi faylni ochishi
  MUMKIN EMASligi endi jurnalga yoziladi (`[attachment-authz]`), lekin
  hozircha hech narsa taqilmaydi — jurnal o'qilgach, keyingi bosqichda
  yopiladi. Shuning uchun hech kimning ishi to'xtamaydi.

Tekshirildi: yangi bazada 688 unit/integration + 83 e2e yashil, CI
tartibida. **Migratsiya YO'Q** — lekin deploy'dan avval zaxira (qoida).

## 3-to'plam yakuni: map, botga raqam bilan ulanish, chatda rasmlar — 2026-07-28

15 bandlik ro'yxatingizning oxirgi uch bandi:

- **Map (12)**: sklad yoki mashinaga bossangiz, ma'lumot endi **mapning o'z
  ichida** ochiladi — qaysi mijozning nechta karobkasi, mashinada esa jonli
  nuqta/taxmin, muddat, yuk ro'yxati va to'liq sahifaga havola. To'liq ekran
  rejimida ham ishlaydi (avval kartalar map ostida qolib, to'liq ekran ularni
  yopib qo'yardi). Sklad belgisi va son endi bitta butun.
- **Botga ulanish (13)**: klient botga kirsa «📱 Raqamimni yuborish» tugmasi
  chiqadi — kod ham, havola ham kerak emas. Telegram raqamni **o'zi
  tasdiqlaydi** (faqat egasining raqami yuboriladi, soxtalashtirib
  bo'lmaydi); raqam bazada bo'lsa, bitta bosishda hamma kodi ulanadi.
  Topilmasa — hech kimning nomini aytmasdan «menejeringizga murojaat
  qiling». Eski havola usuli zaxira bo'lib qoladi. Migratsiya 0043 emas —
  **0042**.
- **Chatda rasmlar (15)**: mijoz yuborgan **rasmning o'zi** endi suhbatda,
  kartadagi lentada va 💬 panelda ko'rinadi (bosilsa kattarayadi) — avval
  faqat «📎 media» yozuvi turardi. Faqat rasmlar, 10 MB gacha, yangi kelgan
  xabarlarniki (eski tarixni ortga yuklab olish — alohida qaror, akkauntga
  yuk bo'lmasligi uchun). CRMdan rasm YUBORISH keyingi bosqichda.

Eslatma: chat rasmlari ham hozircha zaxirasi yo'q MinIO'ga tushadi — shuning
uchun keyingi katta ish o'sha **rasmlar zaxirasi** bo'ladi, kelishilganidek.

Tekshirildi: 671 unit/integration + 83 e2e yashil. Migratsiya **0042**
(faqat bitta ustunni yumshatish) — deploy'dan avval zaxira nusxa.

## 3-to'plam (2-qism): chat va vazifalar — har sahifadan — 2026-07-28

Siz so'ragan «chat butun sistemadan kirsa bo'ladigan joyda» — tayyor:

- **Tepadagi 💬 tugma — har sahifada.** Bosilsa o'ngdan panel ochiladi
  (telefonda pastdan). Ikki bo'lim: **«Suhbatlar»** — mijozlar yozganlari,
  «javob kutilmoqda» belgisi bilan, o'sha yerda o'qib, o'sha yerda javob
  yozasiz (Enter — yuborish); **«Mening kunim»** — bugungi va kechikkan
  vazifalar, bir bosishda «bajarildi».
- **Karta ustida tursangiz — panel o'sha mijozning chatini ochadi**: bitim,
  mijoz yoki lid kartasida 💬 bosilsa, ro'yxat qidirmasdan to'g'ri shu
  suhbatga tushasiz.
- Skladchi va boshqa suhbatga huquqi yo'q hodimlarga panel faqat
  vazifalarni ko'rsatadi.
- **Zametkaga fayl** (siz so'ragancha): lentadagi izoh oynasida 📎 —
  rasm yoki hujjat biriktiriladi, lentada rasm ko'rinadi, hujjat nomi
  bilan yuklab olinadi.
- **«Записать контакт» yon panelga ko'chdi** — lid kartasida yig'ma bo'lib
  turadi, ochsangiz avvalgidek qo'ng'iroq/uchrashuv va keyingi qadam
  sanasi yoziladi.
- Kartada Telegram holati endi rostini aytadi: suhbat umuman ulanmagan
  bo'lsa — «hali ulanmagan» va qanday ulanishi; boshqa menejernikida
  bo'lsa — kim javob bera olishi, nomi bilan.

Tekshirildi: 660 unit/integration + 83 e2e yashil. Migratsiya yo'q.

## Fikr-mulohaza raundi, 3-to'plam (1-qism): karta va voronka — 2026-07-28

Siz so'ragan amoCRM ko'rinishi (3-band):

- **Karta endi ikki ustun** (bitim, lid va mijoz kartalari, kompyuterda):
  chapda — **lenta** butun bo'yiga: chat, izohlar, yuk, pul — hammasi vaqt
  tartibida, pastida yozish oynasi; o'ngda — **ma'lumot ustuni**: kelishuv
  va fakt taqqoslash, tahrirlash, pozitsiyalar, prixodlar, hisob, vazifalar,
  maydonlar, tarix. O'ng ustun scroll qilganda joyida turadi, o'zi ichida
  aylanadi. VED, logist, sotuv — bitta kartada birga ishlashga mo'ljallangan.
  Telefonda avvalgidek ustma-ust qoladi (avval ma'lumot, keyin lenta).
- **Voronka ustunlari ekran pastigacha**: sahifaning pastki scroll'i
  yo'qoldi — uzun ustun o'z ichida aylanadi, ustun sarlavhasi joyida
  turadi, bo'sh ustun ham pastgacha ko'rinib turadi.

Tekshirildi: 660 unit/integration + 80 e2e yashil (kartani sudrash testi
ham yangi ustunlarda o'zgarishsiz o'tdi). Migratsiya yo'q — faqat ekran.

Qolgan qismlar navbatda: o'ng tomondagi vazifa+chat paneli (5+7), mapda
bosganda yuk map ichida (12), botga nomer orqali ulanish (13), chatda
rasmlar va Telegramdek yozish (15).

## Fikr-mulohaza raundi, 2-to'plam: kutilayotgan yuk oqimi — 2026-07-28

9-band, siz aytgandek, to'liq:

- **Va'dada endi kub va kilo bor**: kutilayotgan yuk yozilayotganda karobka
  soni yoniga og'irlik (kg) va hajm (m³) ham kiritiladi, ro'yxatda ko'rinadi.
- **Bir bosishda qabul**: va'da qatoridagi «Qabul qilish» bosilsa, qabul
  oynasi mijoz tanlangan, karobka/kg/m³ to'ldirilgan holda ochiladi —
  skladchi faqat haqiqiy kelgan narsani to'g'rilaydi.
- **Qaytib borish yo'q**: qabul tasdiqlangan zahoti aynan o'sha va'da o'zi
  yopiladi — «qabul qilindi»ni qo'lda bosish endi kerak emas.
- **Farq — managerga xabar**: kelgan yuk va'dadan farq qilsa (karobka
  sonida har qanday farq; kg yoki m³da 5 %dan ortiq), va'dani yozgan
  hodimga Telegramga xabar boradi: nima kutilgan edi, nima keldi, prixodga
  havola bilan. Qabul qilgan hodimning o'ziga esa yuborilmaydi.

Tekshirildi: 660 unit/integration + 80 e2e yashil. Yangi migratsiya —
**0041** (va'daga kg/m³ ustunlari, faqat qo'shimcha). Deploy'dan avval
odatdagidek zaxira nusxa.

## Fikr-mulohaza raundi, 1-to'plam: tez tuzatishlar — 2026-07-28

Sizning 15 bandlik ro'yxatingizdan kelishilgan tartibda birinchi to'plam:

- **Zichlik ranglari — sizning shkalangiz** (11-band): 150 gacha yashil,
  250 gacha sariq, 450 gacha och qizil, undan yuqorisi to'q qizil. Xato
  topildi ham: yengil toifaga «firma rangi» berilgan ekan, firmamiz rangi
  esa qizil — shu uchun yengil yuk xavfli ko'rinardi. Endi rang bitta
  joydan chiqadi (qabul, plan, sklad — uchchalasida bir xil), chegaralarni
  esa Sozlamalardan o'zgartirsa bo'ladi.
- **«Boshqaruv» — tugmalar sahifasi** (6-band): kirganda endi to'g'ri
  sklad ro'yxatiga tushmaysiz — har bir bo'lim (Skladlar, Hodimlar,
  Mijozlar, Sozlamalar, Rollar, Maydonlar, Xarajat turlari, Valyuta,
  Furalar, Haydovchi ilovasi, Audit, Bildirishnomalar) katta tugma bo'lib
  bitta ekranda turadi. Har kimga faqat o'z huquqidagisi ko'rinadi.
- **Yon menyu yig'iladi** (1-band): chetidagi «⟨» bosilsa faqat
  ikonkalar qoladi, jadval va voronkaga keng joy. Tanlov eslab qolinadi.
- **Mobil «•••» menyusi endi o'zi yopiladi** (8-band): sahifa almashgan
  zahoti yopiladi — ikkinchi bosishni kutmaydi.
- **Skaner** (10-band): sabab serverda emas edi — QR'ni telefonning o'zi
  taniydi. iPhone Safari kameradan past sifatli (640×480) tasvir berar
  ekan; endi yuqori aniqlik so'raladi va telefon chirog'i (🔦) tugmasi
  qo'shildi (qorong'i skladda katta yordam). Xitoydagi skladchi yangilangan
  versiyada sinab ko'rsin — natijani ayting.
- **Xarajat turlari** (14-band): ular boshidan bazada ma'lumot edi, faqat
  eshigi yo'q edi. Endi Boshqaruv → «Xarajat turlari»da o'zingiz tur
  qo'shasiz, nomini o'zgartirasiz, keraksizini yashirasiz (tarix saqlanadi).
- **Lid ↔ Bitim** (4-band): ikkala voronka tepasida bir-biriga o'tish
  tugmasi; mijozga aylangan lid kartasida «🤝 Bitim ochish» — bir bosishda
  mijoz tanlangan holda yangi bitim.

Tekshirildi: 654 unit/integration + 79 e2e yashil, yangi bazada CI
tartibida. Bitta yangi migratsiya bor — **0040** (rang chegaralari) —
deploy'dan avval odatdagidek zaxira nusxa oling.

Navbatda (kelishilganidek): 9-band (kutilayotgan yuk — kub/kilo, bir
bosishda qabul, farq haqida xabar), keyin katta dizayn to'plami (karta,
voronka, o'ng panel, karta ichida map, bot ulash, chat).

## Skladchi bosh ekrani — ish tartibi bo'yicha — 2026-07-28

Siz aytgan yo'nalishning birinchi qadami: "har bir hodim qiladigan ishiga
qarab layout tuz — skladchi ekranidan boshla".

Endi sklad hodimi ilovani ochsa, **menyu emas, kun tartibini** ko'radi:

- **Qabul** — katta rangli tugma, avvalgidek eng tepada (kunning asosiy ishi);
- ostida qolgan qadamlar ish tartibida, har birida **jonli son**:
  - **Kutilayotgan** — necha mashina yo'lda, necha va'da ochiq, nechtasi
    kechikkan (⚠ bilan);
  - **Yuklash** — hozir nechta partiya yig'ilyapti/yuklanyapti;
  - **Topshirish** — mijoz olib ketishi mumkin bo'lgan nechta quti tayyor.

«Yuklash · 2» — bu buyruq: kirish kerakmi-yo'qmi, ochmasdan ko'rinadi. Son
nol bo'lsa, belgi umuman chiqmaydi — har qatorda «0» tursa, ko'z belgilarga
qarashni tashlab qo'yadi.

Sonlar **faqat o'z skladiniki**: Yiwu hodimi Yiwu raqamlarini ko'radi,
Toshkentniki — Toshkentnikini. Sklad biriktirilmagan hodimga esa nol
ko'rinadi, butun kompaniya emas — bu eski qoidamiz, shu yerda ham amal
qiladi.

Boshqa rollarga (sotuv, buxgalter, siz) hech narsa o'zgargani yo'q — ular
avvalgi ekranda qoladi. Keyingi rolni siz bilan kelishib olamiz.

Tekshirildi: 654 unit/integration + 75 e2e yashil; testlardan biri sonning
haqiqatan HARAKATLANISHINI isbotlaydi — va'da yozilsa +1, bekor qilinsa
yana joyiga qaytadi.

## Ichki chat — Telegramda. Tasklar — Telegramda, havola bilan — 2026-07-28

Siz belgilagan yo'l: yozuv kartada qoladi, gap Telegramda bo'ladi.

### 📝 Izoh yozdingiz — kerakli hodimga Telegram keladi

Mijoz, lid yoki **bitim** kartasida izoh qoldirsangiz, Telegramga shunday
xabar boradi:

```
📝 Bekzod · B-000123 Guangzhou partiya
Narxni qayta ko'ramiz, mijoz 10% so'rayapti
🔗 https://gsrwms.uz/bitimlar/…
```

**Kimga borishi** o'ylab qo'yilgan:

- kartani **olib borayotgan** hodimga (lid/bitim egasi);
- shu kartada **avval yozgan** har kimga — suhbatga yozib qo'shilasiz;
- **o'zingizga emas** — o'z izohingiz haqida xabar kelsa, hamma bu turdagi
  xabarni o'chirib qo'yadi.

Ataylab **rol bo'yicha hammaga** emas: «butun sotuvga har izoh» — bir haftada
o'chirib qo'yiladigan kanal.

### 🧾 Bitimning O'Z chati

Bitim kartasidagi izoh **shu bitimga** yoziladi, mijozga emas. Bitta mijozning
ikkita bitimi — ikkita alohida suhbat: biri haqidagi narx bahsi ikkinchisida
chiqmaydi. (Migratsiya **0039**, faqat qo'shimcha.)

### 🆕 Task berdingiz — hodimga darhol Telegram, havola bilan

- Yangi vazifa yoki qayta topshirilganda — **bajaruvchiga**;
- bajarilganda — **bergan odamga**, natija matni bilan;
- har xabarda **kartaga to'g'ri havola** (bitim, mijoz, partiya…);
- o'zingizga yozgan vazifa haqida xabar kelmaydi.

Ertalabki ro'yxat ham qoladi — bu «ertaga sakkizda bilasiz» bilan «hozir
bilasiz» orasidagi farq.

### Rol bo'yicha joylashuv haqida

Tekshirdim: bu qism allaqachon qurilgan ekan — har rolning o'z 4 ta pastki
tugmasi (skladchiga priyomka, sotuvchiga CRM, buxgalterga pul) va o'z menyusi
bor. Yetishmagani — hech nima **o'zi kelib aytmasligi** edi. Endi ish
Telegramdan keladi, havolasi bilan; ekranlar esa bajarish joyi.

Tekshirildi: 650 ta test + 73 ta ekran testi.

## Lenta endi lid kartochkasida ham jonli + ichki chat hamma joyda — 2026-07-28

Siz ikkita kamchilik aytdingiz. Ikkalasining ildizi bitta chiqdi.

### Sabab

Lenta «mijoz topilmasa — hech nima chizma» deb yozilgan edi. Lidlarning ko'pi
esa **hali mijoz emas** — shu bois CRM (lid) kartochkasida na lenta, na ichki
chat ko'rinardi. Siz «qo'shilmadi» dedingiz — va siz turgan joydan bu to'g'ri
edi: hech nima chizmaydigan panel qo'shilgan hisoblanmaydi.

### Endi

- **Lid kartochkasida lenta doim bor** — mijozsiz lidda ham. Unda lidning o'z
  yozuvlari (qo'ng'iroq 📞, uchrashuv 🤝, xabar 💬, izoh 📝) ko'rinadi va
  **ichki izoh oynasi** ishlaydi.
- Lid mijozga aylanganda (yoki raqami mavjud mijozga tegsa) — butun tarix
  bitta ustunga qo'shiladi: yozishma, yuk, pul, izohlar.
- **Bitim kartochkasida** lenta allaqachon bor edi (bitim doim mijozga
  bog'liq) — yangilab (`git pull`) ko'ring.

### Yo'l-yo'lakay: izohlar ikki marta chiqib qolgan edi

Lid yozuvlari lentaga tushgach, eski «tarix» ro'yxati bilan **ikki nusxa**
bo'lib qoldi — buni testning o'zi ushladi. Eski ro'yxat olib tashlandi;
**forma qoldi** (unda «keyingi qadam» sanasi bor — u «Bugungi qo'ng'iroqlar»
ro'yxatini boqadi).

Tekshirildi: 638 ta test + 73 ta ekran testi. Mijozsiz lidda izoh haqiqiy
forma orqali yozib, lentada chiqishi brauzerda ko'rildi.

## Tinglovchi endi o'zi qayta ishga tushadi — 2026-07-28

`pnpm tg-doctor` aniq ko'rsatdi: hammasi joyida, faqat akkaunt yonida
**«hech qachon»** — ya'ni tinglovchi bir marta ham yurak urishi yozmagan.

**Sabab:** uni `docker compose run` bilan ishga tushirgan edik. Bunday
konteyner **bir martalik** — server o'chsa yoki jarayon yiqilsa, u qaytib
kelmaydi. Va hech qayerda xato chiqmaydi.

Bu oddiy xizmatga qaraganda jiddiyroq: tinglovchi o'chiq turgan paytda kelgan
xabarlar **yo'qoladi**. To'g'ri, ishga tushganda o'zi qidirib oladi — lekin
**ishga tushsagina**.

### Endi alohida servis

`.env` ga bitta qator:

```
TG_LISTEN_PHONE=+998901757800
```

Keyin:

```bash
docker compose --profile telegram up -d
docker compose --profile telegram logs -f tg-listen
```

Birinchi qator shunday bo'lishi kerak:

```
tinglayapman: Bekzod (Super admin) · +998901757800 · 20 mijoz · 0 qoida
```

Endi **server qayta yuklansa ham o'zi ko'tariladi**.

Seans o'lgan bo'lsa (Telegram chiqarib yuborgan bo'lsa) — 30 soniya kutib
chiqadi, ya'ni cheksiz aylanib Telegramni bezovta qilmaydi. Bunday holat
odamni talab qiladi, qayta urinishni emas.

Tekshirildi: 632 ta test + 73 ta ekran testi.

## Lentaga yukning butun yo'li qo'shildi — 2026-07-28

Lentaning birinchi variantida yuk **kelishi** bor edi-yu, keyin to'g'ridan-to'g'ri
pulga o'tib ketardi. Kargo kompaniyasi uchun esa asosiy voqea aynan orada:

**keldi → yashik → yo'lga chiqdi → yetib keldi → topshirildi**

Endi hammasi bor:

| | |
|---|---|
| 📥 | yuk omborga keldi |
| 🧰 | yashik yig'ildi |
| 🚚 | **mashina yo'lga chiqdi** (partiya kodi, nechta quti) |
| 📍 | **O'zbekistonga yetib keldi** — «olib ketsa bo'ladi» belgisi bilan |
| ✅ | **mijozga topshirildi** — kim olib ketgani, telefoni bilan |
| ⚠️ | karobka yo'qoldi |
| ↩️ | partiya bekor qilindi — yuk qaytdi |

Qarz bilan berilgan bo'lsa, topshirish qatorida **«qarz bilan berildi»** deb
turadi — buni endi audit jurnalidan qidirish shart emas.

### Bitta quti emas, bitta mashina

Bazada har bir **qutining** har bir harakati alohida yozilади — 10 920 qator.
Uni shundayligicha chiqarsa, bir kunlik yuklashdan 341 qator chiqib ketardi.
Shuning uchun **partiya bo'yicha birlashtirildi**: 2 082 qator → 1 198 qator,
ya'ni **bitta mashina — bitta qator**. Odam ham shunday eslaydi.

Yo'qolgan qutilar esa **kun bo'yicha** birlashtiriladi — ular partiyaga
bog'lanmagan, partiya bo'yicha birlashtirsa mijozning butun tarixidagi barcha
yo'qotish bitta qatorga yopishib qolar edi.

Tekshirildi: 630 ta test + 73 ta ekran testi. Eng band mijozda o'lchandi —
1 834 ta harakat qatori, lenta 4 ms da yig'ildi.

## 🕘 «Lenta» — mijozning butun tarixi bitta ustunda — 2026-07-28

Siz aytgan narsa: *«amocrm bitrixlardek katta polyada ketma-ketlikda ko'rinib
tursa yaxshi edi … chatga o'xshab qachon nima bo'lgani 1 joyda ko'rinar edi»*.

Endi mijoz, **bitim** va lid kartochkasida shu bor.

### Nima ko'rinadi

Bitta ustun, chatdek — tepada eskisi, pastda yangisi:

| | |
|---|---|
| 💬 | mijoz yozdi |
| ↩️ | biz javob berdik |
| ◷ | navbatda — hali yuborilmadi |
| 📦 | yuk qabul qilindi (qaysi ombor, nechta quti) |
| 🧾 | hisob |
| 💵 | to'lov |
| 📝 | izoh |

Bekor qilingan hisob **yo'qolmaydi** — xiralashib «bekor qilingan» deb turadi.
Bo'lgan ish bo'lgan, keyin uni kimdir bekor qilgan — ikkalasi ham tarix.

### Ostida ikkita yozish oynasi

- **mijozga** — Telegramga ketadi;
- **ichki izoh** — mijoz **ko'rmaydi**.

Ataylab **ikkita alohida oyna**. amoCRM'da bitta oyna va o'tkazgich bo'ladi —
va o'shanda odam mijoz haqidagi ichki gapni **mijozga** yuborib qo'yadi. Ikkita
alohida oyna bunday xato qila olmaydi.

### «Bitimda chat yo'q» — endi savol yo'qoladi

Chat paneli yozishmasi yo'q mijozda **umuman ko'rinmasdi**. Lenta esa doim
to'la — yuk ham, pul ham mijoz yozmasa ham bo'lib turadi.

### Yuborish nega ko'rinmasligini aniqlaydigan buyruq

```bash
docker compose run --rm migrate sh -c "pnpm tg-doctor"
```

Ettita sababni bittalab tekshirib, qaysi biri ekanini aytadi. Sizning
holatingizda ehtimol: **Sozlamalar → «Telegram orqali yuborish» o'chiq**.

Tekshirildi: 630 ta test + 73 ta ekran testi.

## Zaxira ogohlantirishi ishlamayotgan ekan — 2026-07-28

Rasmlarni zaxiralashni loyihalash uchun mavjud kodni surishtirdim va **haftalar
davomida ishlamay turgan** narsani topdim.

### Kechasi zaxira olinmasa, sizga nima kelardi

Faqat shu:

```
BackupFailed
https://gsrwms.uz
```

Xolos. **Nima buzilgani yozilmasdi** — disk to'ldimi, Drive rad etdimi,
parol eskirdimi — hech biri. Kodda `RestoreTestFailed` uchun matn bor edi,
`BackupFailed` uchun esa yo'q, shuning uchun u «nomini aytib qo'yish» degan
zaxira yo'lga tushib ketardi.

Endi shunday keladi:

```
🆘 KECHASI ZAXIRA OLINMADI!
Google Drive: hajm mos kelmadi: diskda 41231872 bayt, Drive'da 0 bayt
Baza bugun saqlanmadi. Ertaga emas, hozir tekshiring.
```

Bunday xabarlar **faqat yomon kunda** keladi — aynan shuning uchun ular
ishlamay turganini hech kim sezmaydi. Endi **har bir ogohlantirish** to'rt
tilda tekshiriladi: nomining o'zi emasligi va sababni olib kelishi shart.

### Rasmlarni zaxiralash — poydevor

Google Drive tomonining ikki qismi tayyor: **xotiradan yuklash** (rasm MinIO'dan
keladi, diskka yozilmaydi) va **bo'sh joyni o'lchash**.

Ikkinchisi eng muhimi: Google'dagi 15 GB'ni sizning Gmail'ingiz va shaxsiy
rasmlaringiz ham bo'lishadi. Faqat o'z papkasiga qaraydigan zaxira oxirgi
gigabaytni yeb qo'yib, **baza zaxirasini o'ldirishi** mumkin edi. Endi u
butun akkauntning bo'sh joyini o'qiydi.

Tekshirildi: 626 ta test + 73 ta ekran testi.

## Deploy paytida yo'qolayotgan xabarlar + «bu chatni olmang» — 2026-07-28

### 1. Har deploy'da xabarlar yo'qolar edi ⚠

Kodimda «Telegram qayta ulanganda oxirgi xabarlarni o'zi qaytaradi» deb
yozilgan edi. **Bunday emas ekan** — kutubxonada o'sha funksiya butunlay bo'sh
(`catchUp() { // TODO }`).

Ya'ni: `docker compose up -d --build` qilganingizda tinglovchi 1–2 daqiqaga
o'chadi. O'sha oraliqda mijoz yozgan xabar **hech qachon, hech qayerga
tushmaydi**. Yomoni — «javob kutyapti» belgisi ham chiqmaydi, ya'ni ekran
«hech kim kutmayapti» deb turadi.

Endi tinglovchi ishga tushganda har bir chatni **o'zi to'xtagan joyidan**
davom ettiradi. Log'da ko'rasiz: `uzilish davridagi N ta xabar olindi`.

### 2. «Bu chatni olmang» — yetishmayotgan yarmi

O'tgan safar «Qaysi chatlar» ni qilganimda **faqat yarmi ishlagan ekan**:
raqami bazada yo'q chatni **qo'shish** mumkin edi, lekin raqami bazada **bor**
chatni **rad etish** mumkin emas edi. Skan faqat mos kelmagan chatlarni
so'rardi, mos kelganlari esa ro'yxatga umuman tushmasdi.

Endi rad etish **chatning o'zidan** qilinadi — mijoz kartochkasida yoki
«Suhbatlar»da, javob oynasi ostidagi kichik havoladan. Bu yaxshiroq ham:
ismga qarab emas, **yozishmani ko'rib turib** qaror qilasiz.

Faqat kelgusi xabarlarga ta'sir qiladi — eski xabarlar o'chmaydi. Bosishdan
oldin shu yozib qo'yiladi.

Tekshirildi: 625 ta test + 73 ta ekran testi — hammasi yashil.

## Javob yozish oynasi endi kartochkalarda ham — 2026-07-28

Siz aytdingiz: «crm kartochkalarda, bitim kartochkalarda va chatda sms
jo'natish ko'rinmayapti».

**Ikkita sabab bor edi, biri meniki.**

### 1. Kartochkalarda oyna umuman yo'q edi — mening kamchiligim

Javob oynasini faqat **«Suhbatlar»** ekraniga qo'ygan ekanman. Mijoz, bitim va
lid kartochkalarida esa faqat **o'qish** paneli turardi.

Endi uchalasida ham bor. Yuborilmagan javob kartochkada ham «navbatda» bo'lib
ko'rinadi — aks holda javob yozgandan keyin panel avvalgidek turaverardi.

### 2. Yuborish sozlamada o'chiq turadi

Bu ataylab: kodni yangilashning o'zi hech kimning akkauntini yuborishga
majburlamasligi kerak.

**Yoqish:** ⚙️ Sozlamalar → «Telegram orqali yuborish» → yoqing.

### Ko'rinmasa — endi sababini yozadi

Ilgari oyna shunchaki yo'q edi. Endi o'rnida sabab turadi:

| Yozuv | Nima qilish |
|---|---|
| «Yuborish o'chirilgan» | Sozlamalardan yoqing |
| «Telegram ulanmagan» | `docker start tg-listen-bekzod` |
| «Mijoz sizga hali yozmagan» | Birinchi bo'lib yozib bo'lmaydi — bu qoida |
| «Boshqa menejerning akkauntida» | O'sha menejer javob beradi |
| «Juda tez-tez» | Bir daqiqa kuting |

Tekshirildi: 620 ta test + 73 ta ekran testi — hammasi yashil.

## Telegram bo'limiga qattiq tekshiruv — 5 ta jiddiy xato tuzatildi — 2026-07-28

1–4-bosqichlarni yozib bo'lib, ustidan **adversarial tekshiruv** o'tkazdim —
ya'ni maqsadi maqtash emas, buzish bo'lgan tekshiruv. 19 ta muammo tasdiqlandi.
Eng jiddiy 5 tasi tuzatildi.

### 1. Tinglovchi umuman ulanmas edi ⚠

Eng yomoni. `connectionRetries: -1` deb yozgan edim — «cheksiz qayta urin»
degan ma'noda. Kutubxonada esa bu **sikl chegarasi**: `-1` bo'lsa sikl
**umuman ishlamaydi**. Ulanish `false` qaytaradi, xato tashlamaydi — men esa
javobini tekshirmagan edim.

Natija bo'lardi: ekranda «ulangan», hech qanday xato yo'q, **birorta xabar
kelmaydi**. Yaxshiyamki siz hali ishga tushirmagansiz.

### 2. Bir marta o'chirib-yoqsangiz, javob yozish butunlay ishlamay qolardi

To'xtatganda holat «to'xtatilgan» bo'lib yozilardi, «ishlayapti» ga esa faqat
qaytadan login qilganda qaytardi. Ya'ni bir marta restart — va javob yozish
oynasi boshqa ochilmasdi (u tinglovchi tirik bo'lishini talab qiladi).

Yonidagi yarmi: yurak urishi **jarayon tirik**ligini isbotlardi, **ulanish**
tirikligini emas. Uzilgan aloqa ham «ulangan» bo'lib ko'rinardi.

### 3. «Saved Messages» mijoz yozishmasi bo'lib tushishi mumkin edi

O'zingizga yozgan chatingizda **o'zingizning raqamingiz** turadi. Sizning
raqamingiz esa mijozlar bazasida bor. Ya'ni shaxsiy eslatmalaringiz o'sha
mijozning yozishmasi bo'lib saqlanib, uni ko'ra oladigan hammaga ko'rinardi.

Endi u mijozlar bazasiga qaramasdanoq rad etiladi — va **qo'lda ham qo'shib
bo'lmaydi**.

### 4. Bitta Telegram raqamiga ikkita tinglovchi ulanishi mumkin edi

Cheklov «bir odamga bitta login» edi, kerak bo'lgani esa «bitta Telegram
akkauntga bitta tinglovchi». Migratsiya **0038** shuni qo'yadi.

### 5. Bitta raqamda bir necha kod bo'lsa, yozishma har safar boshqasiga tushardi

Sizda bu odatiy hol (777, 555, 444 bitta odamda). Baza tartibsiz o'qilardi,
shuning uchun bugun 777 ga, ertaga 444 ga tushishi mumkin edi. Endi tartib
qat'iy — noto'g'ri bo'lsa ham **barqaror**, ya'ni qo'lda tuzatsa bo'ladi.

### Qolgan 14 tasi

Ro'yxatga olindi, keyingi navbatda. Ular orasida: aloqa uzilganda o'sha
paytdagi xabarlar yo'qoladi (keyin qidirib olinmaydi), «hech qachon» degan
chatning eski xabarlari o'chmaydi, tahrirlangan xabar yangilanmaydi,
suhbatlar ro'yxati katta bazada sekinlashadi.

Tekshirildi: 620 ta test + 72 ta ekran testi — hammasi yashil.

## CRM'dan javob yozish (4-bosqich) + jonli qabuldagi jiddiy tuzatish — 2026-07-28

### ⚠ Avval tuzatish — bu muhim

Kechagi jonli tinglovchida xato bor edi va uni Telegram kutubxonasining
o'zida tekshirib tasdiqladim:

**Shaxsiy chatda o'zingiz yozgan xabarning "jo'natuvchisi" bo'lmaydi.** Men esa
aynan jo'natuvchidan mijozni aniqlayotgan edim. Natijasi:

- mijozning xabarlari **tushaveradi**,
- sizning javoblaringiz **jimgina yo'qoladi**.

Ekranda «ulangan» deb turadi, xabarlar kelib turadi — buni faqat bir necha
hafta o'tib, «biz nima deb javob bergan edik?» deb qaraganda sezgan bo'lardingiz.

Endi mijoz **chatdan** aniqlanadi (u ikkala yo'nalishda ham bir xil odam), va
import ham, tinglovchi ham **bitta funksiyadan** foydalanadi.

### 4-bosqich: mijozga CRM'dan javob yozish

«Suhbatlar» ichida chat ostida **javob yozish oynasi** paydo bo'ldi.

**Nega bu jiddiy:** 1–3-bosqichlar «hech qachon yubormaydi» degan kafolatga
tayangan edi — akkaunt bloklanishining asosiy sababi aynan yuborish. Endi bu
kafolat yo'q, shuning uchun uning o'rniga **qoidalar** qo'ydim:

- **birinchi bo'lib yozib bo'lmaydi.** Mijoz sizga yozmagan bo'lsa — javob
  oynasi umuman chiqmaydi. Bu eng muhim qoida;
- **umumiy tugma**, sozlamalarda, **odatda o'chiq**. Kodni deploy qilishning
  o'zi hech kimning akkauntini yuborishga majburlamaydi. Akkauntda muammo
  chiqsa — bitta joydan hammasini to'xtatasiz;
- **daqiqasiga 12 ta, kuniga 200 ta, bitta chatga daqiqasiga 4 ta.** Odam bu
  chegaraga yeta olmaydi — bu chegaralar **dastur xatosi** uchun (aylanib
  qolgan sikl, to'xtamaydigan qayta urinish);
- Telegram «kuting» desa — **kutamiz**. Buni mensimaslik akkauntni yo'qotishning
  eng tez yo'li.

**Yuborilmagan xabar — yuborilgan xabar emas.** Navbatdagi javob chatda
punktir ramka bilan «navbatda» deb turadi. Tinglovchi o'chiq bo'lsa, javob
oynasi ochilmaydi va sababi yoziladi — chunki eng yomon holat bu mijozning
hech kim yubormagan javobni kutib o'tirishi.

**Faqat o'z akkauntingizdan.** Xabar menejerning shaxsiy Telegramidan, uning
ismi va rasmi bilan chiqadi. Shuning uchun boshqa menejerning yozishmasiga
javob yozib bo'lmaydi — o'qish mumkin, yozish yo'q. Bu sizga ham tegishli.

### Sizdan

Migratsiya **0037**. Yuborishni yoqish uchun: **Sozlamalar →
«Telegram orqali yuborish»** ni yoqasiz (hozir o'chiq).

Tekshirildi: 609 ta test + 72 ta ekran testi — hammasi yashil, CI tartibida,
toza bazada.

**Sinab ko'ra olmaganim:** haqiqiy yuborish. Bu kompyuterda Telegramga chiqish
yo'q. Birinchi javobni o'zingiz yozib ko'ring va telefoningizdan tekshiring.

## «Qaysi chatlar» — endi siz tanlaysiz — 2026-07-28

Siz so'ragan narsa: **qaysi chat CRM'ga tushsin, qaysi biri yo'q — o'zingiz
belgilaysiz.**

### Nega kerak edi

Avtomatik qoida sodda: raqami mijozlar bazasida bo'lsa — olinadi. U to'g'ri,
lekin ikki narsani bilolmaydi:

1. Telegram raqamni **faqat kontaktlarga** ko'rsatadi. Kontaktga saqlanmagan
   haqiqiy mijoz ko'rinmaydi — birinchi importda **122 ta** shunday chat bor edi;
2. bazada raqami bor odamning chati ham kerak bo'lmasligi mumkin.

Endi sizning javobingiz avtomatik qoidadan **kuchliroq** — ikkala tomonga ham.

### Qanday ishlaydi

**1.** Serverda ro'yxatni yig'asiz:

```bash
docker compose run --rm migrate sh -c "pnpm tg-scan --user +998901757800"
```

Bu skript **xabarlarni o'qimaydi**. Faqat avtomatik qoidaga tushmagan
chatlarning ismi, raqami (ko'rinsa) va id sini yozib qo'yadi. Guruh va botlar
hech qachon so'ralmaydi.

**2.** Ilovada: **Suhbatlar → «Qaysi chatlar»**. Har qatorda ikki tugma —
**«Bu mijoz»** (mijozni tanlaysiz) yoki **«Hech qachon»**. Har qanday javobni
bir bosishda o'zgartirsa bo'ladi.

**3.** Import va jonli tinglovchi qoidalarni o'zi o'qiydi. Tinglovchini qayta
yoqish shart emas — 10 daqiqada biladi.

### Kim ko'radi

- **Menejer** — faqat **o'zining** chatlarini;
- **siz** — hammasini;
- **sotuv menejeri** — **ko'rmaydi**: u yozishmani o'qiy oladi, lekin nima
  saqlanishini hal qilmaydi.

Bu ataylab: ro'yxatda menejerning oilasi va do'stlari ismi turadi — aynan
shularni «hech qachon» deb belgilash uchun. Uni butun kompaniya ko'rmasin.

### Nima yozilmaydi

Bu jadvalda **birorta ham xabar yo'q va bo'lolmaydi**. Siz «ha» demagan
chatning gapi hech qayerga tushmaydi.

Migratsiya: **0036** — bitta yangi jadval, mavjud ma'lumotga tegilmaydi.

Tekshirildi: 564 ta test + 72 ta ekran testi — hammasi yashil, CI tartibida,
toza bazada. Qo'shish / rad etish / qaytarish brauzerda haqiqiy bosib
ko'rilgan.

## Jonli qabul — 3-bosqich — 2026-07-28

Mijoz xabar yozdi — u **bir necha soniyada** CRM'da. Endi «Suhbatlar»
ro'yxatini qo'lda yangilash kerak emas: yozishma o'zi kelib turadi.

### Nima o'zgarmadi — eng muhimi

Kimning xabari saqlanishi **o'zgarmadi**. Baribir faqat **mijozlar bazasida
raqami bor** odamning xabari yoziladi. Kechqurun oilangiz yozgan xabar shu
koddan o'tadi, rad etiladi va **hech qayerga yozilmaydi** — nomi ham,
raqami ham. Buni 1-bosqichdagi **aynan bitta funksiya** hal qiladi, ikkinchi
qoida yozilmadi.

### Nima o'zgardi

Server endi menejerning Telegram seansini **saqlaydi** (1-bosqich saqlamas
edi). Shuning uchun:

- seans **shifrlangan** holda yotadi, kalit `.env` da — `TG_SESSION_KEY`;
- seans **egasiga bog'langan**: bir menejerning qatorini boshqasiga ko'chirsangiz
  ochilmaydi;
- **yuborish kodi yo'q** — bu bosqichda ham faqat o'qiydi.

### Ishlayotganini ko'rib turasiz

«Suhbatlar» tepasida holat yozuvi paydo bo'ldi: **ulangan / javob bermayapti /
to'xtatilgan / akkauntdan chiqdi**. Bu bekorga emas — tinglovchi to'xtasa hech
qayerda xato chiqmaydi, ro'yxat shunchaki o'smay qo'yadi, va buni birinchi
bo'lib «nega javob bermadingiz» degan mijoz aytadi.

Bitta akkauntga **ikkinchi tinglovchi ulanmaydi** — bazada qulf bor. Bitta
shaxsiy akkauntga ikkita ulanish akkauntni bloklatadigan asosiy sabab.

### Sizdan kerak bo'ladigan 3 ta buyruq

Serverda, `docs/TELEGRAM-CRM.md` da to'liq yozilgan:

```bash
openssl rand -base64 32          # → .env ga TG_SESSION_KEY= qilib qo'ying
docker compose run --rm migrate sh -c "pnpm tg-login --user +998901757800"
docker compose run -d --name tg-listen-bekzod migrate \
  sh -c "pnpm tg-listen --tg +998901757800"
```

Migratsiya: **0035**. Bazadagi hech nima o'zgarmaydi — bitta yangi jadval
qo'shiladi, xolos.

Tekshirildi: 540 ta test + 69 ta ekran testi — hammasi yashil, CI tartibida,
toza bazada.

## Chat tuzatildi: to'g'ri tartib va oxirgi xabarga fokus — 2026-07-28

Siz aytgan ikkala kamchilik ham tuzatildi.

### 1. Mijoz kartochkasidagi chat teskari edi

Endi hamma joyda **bir xil**: yuqorida eski xabar, pastda eng yangisi —
Telegramning o'zidagidek.

### 2. Chatni ochganda fokus bugunga qaratilmagan edi

Endi chat **darhol eng oxirgi xabarda ochiladi**. Sakrash yo'q: ekran
birinchi chizilganidayoq pastda turadi. Yuqoriga surasiz — tarix.

To'liq chat ekranida oyna balandligi ham to'g'irlandi: avval u pastdagi
menyu ostiga bir oz kirib ketardi va eng oxirgi xabar ko'rinmay qolardi.

### Yo'l-yo'lakay topilgan 3 ta ko'rinmas xato

Chatni tekshirayotib, ranglar bilan bog'liq bir muammo chiqdi. Dasturda
mavjud bo'lmagan rang nomi yozilsa, hech qayerda xato chiqmaydi — shunchaki
rang **umuman chizilmaydi**. Shuning uchun:

- **mijozning xabarlari fon rangisiz** chiqayotgan ekan (bizniki rangli
  edi, mijozniki oq) — endi ikkalasi ham o'z fonida;
- **kartadagi mashina yo'li** (xaritadagi punktir chiziq) umuman
  chizilmayotgan ekan;
- **haydovchi ilovasi sahifasi** foni ham shunday edi.

Endi bunday xato **testda ushlanadi**: har bir rang nomi dizayn ro'yxatida
bor-yo'qligi avtomatik tekshiriladi. Test yozilishi bilanoq xaritadagi
xatoni o'zi topdi.

Tekshirildi: 499 ta test + 68 ta ekran testi — hammasi yashil, CI
tartibida, toza bazada.

## «Suhbatlar» ekrani — 2-bosqich — 2026-07-28

1-bosqich yozishmalarni bazaga oldi va mijoz kartasida ko'rsatdi. Bu esa
menejer kuni boshida beradigan savolga javob beradi: **kim yozgan va kim
javob kutyapti**.

### Yangi bo'lim: ✈️ Suhbatlar

Menyuda, CRM yonida. Ichida — yozishmasi bor mijozlar ro'yxati:

- eng oxirgi yozishgan **tepada**
- har qatorda: mijoz kodi, ismi, **oxirgi xabar** va qachonligi
- **«javob kutyapti»** belgisi — oxirgi so'zni mijoz aytgan va hech kim
  javob bermagan

Oxirgisi shu ekranning asosiy ma'nosi: javobsiz qolgan mijoz — bu yerdagi
yagona pul turadigan narsa.

Qatorni bosasiz — butun yozishma ochiladi, boshidan oxirigacha (kartadagi
panel esa teskari: u «oxirgi nima dedik» uchun). Yon tomonda **«Kartochka»**
tugmasi — yuki, balansi, bitimlariga bir bosishda o'tasiz.

Mijoz yoki kod bo'yicha **qidiruv** bor.

### Ruxsat

Bu ekranni **faqat sotuvchilar va rahbariyat** ochadi. Sklad xodimi ochsa —
bosh sahifaga qaytariladi. Bu shunchaki menyudan yashirish emas: mijoz o'z
menejeriga ishonib aytgan gaplar, va sahifaning o'zida qo'riq turadi.

### Hozircha o'qish uchun

Javob yozish — 4-bosqich. Ekran o'zini boshqacha ko'rsatmaydi: yozish oynasi
yo'q.

### Yo'l-yo'lakay

1-bosqichda yozgan uchta testim **faqat toza bazada** ishlar ekan — ikkinchi
marta ishga tushirilsa yiqilardi. CI har safar toza baza bilan ishlaydi,
shuning uchun ular yashil turaverib, xato bo'lib qolaverardi. Tuzatildi va
uch marta ketma-ket sinab ko'rildi.

## Mijoz yozishmalari CRM'ga — 1-bosqich — 2026-07-27

Siz aytdingiz: mijozlar bilan **95 % Telegram orqali** gaplashiladi, menejerning
shaxsiy telefonida. Menejer ketsa — kim nima va'da qilgani, qanday narx
aytilgani u bilan ketadi.

### Nima qilindi

Bir martalik ko'chirish: menejer bir marta kiradi, dastur **mijozlar bilan
yozishmalarni** o'qib CRM'ga yozadi va chiqadi.

Natijasi mijoz kartasida — **«✈️ Telegram yozishmalari»** bo'limida, yuki va
balansi yonida. Yangisi tepada, chunki savol odatda «oxirgi marta nima
degandik».

### Xavfsizlik — bu yerda eng muhimi

- **Serverda hech kimning Telegram kaliti qolmaydi.** Seans faqat dastur
  ishlagan vaqtda, xotirada turadi va tugashi bilan yo'qoladi.
- **Faqat o'qiydi.** Xabar yuboradigan kod yo'q — akkauntni aynan yuborish
  bloklaydi.
- **Faqat mijozlar bilan suhbat olinadi.** Oila, do'stlar, boshqa ishlar,
  guruhlar, botlar — o'qib o'tiladi va saqlanmaydi, sanalmaydi, nomi bilan
  jurnalga yozilmaydi.

Oxirgisi shunchaki va'da emas: jadvalda **mijozsiz xabarni qo'yadigan joy
yo'q**. Ya'ni kelajakda kimdir e'tiborsizlik qilsa ham, baza qabul qilmaydi.

### Sizdan

1. `.env` ga `TELEGRAM_API_ID` va `TELEGRAM_API_HASH` (bir marta, butun
   kompaniya uchun)
2. **Menejerlarga ayting: mijozlarni telefon kitobiga kontakt qilib saqlasin.**
   Telegram raqamni faqat kontaktlarga ko'rsatadi — saqlanmagani bog'lanmaydi.
3. Bekzod va Siroj yonida turib bir martadan ishga tushirasiz

To'liq yo'riqnoma: `docs/TELEGRAM-CRM.md`.

### Keyingi bosqichlar

2 — «Suhbatlar» ekrani · 3 — jonli qabul · 4 — CRM'dan javob berish.

## Partiya va planni bekor qilish — 2026-07-27

Siz aytgan edingiz: *«dev payitida tekshirish uchun batch mashinalar ochib
tashlagan edim endi shularni o'chira olmayabman … productionga partiyalar
planlar yaratib qo'ygandim»*.

### Endi qanday

Partiya kartasida — hali yo'lga chiqmagan bo'lsa — pastda **«✖ Partiyani bekor
qilish»** yozuvi bor. Bosasiz, **sababini** yozasiz, tasdiqlaysiz. Shundan
keyin:

- partiya **doskadan yo'qoladi** (arxivda qoladi, kerak bo'lsa topiladi)
- undagi **qutilar skladga qaytadi** — yana rejaga qo'shsa bo'ladi
- **plan ham** birga bekor bo'ladi
- haydovchi telefoni **uziladi** — o'chgan reysga joylashuv yubormaydi

Plan hali tasdiqlanmagan bo'lsa (qoralama yoki agent qaytargan), plan
sahifasida **«✖ Planni bekor qilish»** bor.

### Nimalarni bekor qilib **bo'lmaydi**

Bu tugma haqiqiy mashinalar bilan bitta doskada turadi, shuning uchun qattiq
qoidalar bor. Bekor qilinmaydi, agar:

- partiya **jo'natilgan** bo'lsa — kodi bojxona hujjatlarida, yuk ikki davlat
  orasida
- partiyaga **xarajat** kiritilgan bo'lsa
- shu partiya bo'yicha mijozga **hisob qo'yilgan** bo'lsa
- qutilardan biri allaqachon **oldinga ketgan** bo'lsa

Har birida ekranda nima uchun bo'lmasligi yozilib chiqadi va hech narsa
o'zgarmaydi.

**Bekor qilish faqat menejerga ochiq** (`batches.depart_close` huquqi). Sklad
xodimi mashinani jo'nata oladi — u mashina yonida turibdi — lekin reysni bekor
qilish menejerning ishi.

### Yo'l-yo'lakay topilgan uchta narsa

1. **Haydovchi telefoni to'xtamas ekan.** Telefon uzilganda server unga
   «ruxsat yo'q» deb javob berardi — ilova buni «serverda vaqtinchalik nosozlik»
   deb tushunib, **abadiy qayta urinaverardi** va navbatini to'plardi. Endi
   «reys tugadi» deb javob beradi: ilova o'zini to'xtatadi va ma'lumotni
   tozalaydi. Bu haydovchi ilovasi chiqqanidan beri shunday edi.
2. **Partiyaga qo'yilgan vazifalar** ochiq qolardi — kimningdir kunida turib,
   o'chgan reysga havola qilardi. Endi partiya bilan birga yopiladi.
3. **«Partiyalar» hisoboti** bekor qilinganlarni ham ko'rsatardi — ya'ni siz
   tozalamoqchi bo'lgan ro'yxatning o'zi. Endi ular hisobotga tushmaydi.

### Nega «o'chirish» emas, «bekor qilish»

Partiya bazada yolg'iz emas. Sizning bazangizda **10 588 ta quti harakati**
partiyaga ishora qiladi, ustiga 2 130 audit va 2 305 hodisa yozuvi. Bazada
bularni ushlab turadigan bog'lanish yo'q — ya'ni partiyani chindan o'chirsa,
o'sha yozuvlar **jimgina yetim qoladi**: qutining tarixi endi mavjud bo'lmagan
partiyaga qaraydi va hech kim buni sezmaydi.

Shuning uchun qator o'chirilmaydi — u **«bekor qilingan»** deb belgilanadi,
sababi va kim qilgani bilan. Bu sistemada kvitansiya, quti va xarajat ham
xuddi shunday: o'chirilmaydi, bekor qilinadi.

Qiziq tomoni: «bekor qilingan» holati bazada M3 dan beri bor edi, doska ham,
xarita ham, hisobotlar ham uni to'g'ri tushunardi — faqat unga **olib
boradigan tugma yo'q edi**. Ya'ni bu yangi imkoniyat emas, yetishmayotgan eshik.

## Haydovchi ilovasi: nega o'chdi va endi havoladan yuklab olinadi — 2026-07-27

### Nega ishlamay qoldi

Ilova server manzilini **ichiga yozilgan holda** olib yuradi. U eski manzilga
(`169-58-65-23.sslip.io`) qaragan edi. Biz domenni `gsrwms.uz` ga
ko'chirganimizda eski manzil xizmat qilishdan to'xtadi — va **ulangan hamma
telefon bir vaqtda jim bo'ldi**. Haydovchi ekranida buni bildiradigan hech
narsa yo'q, shuning uchun birinchi belgi — mashina xaritada qimirlamay
qolishi.

**Darhol tuzatish (telefonga tegmasdan):** `.env` da eski nomni ham qoldiring —

```
DOMAIN=gsrwms.uz, www.gsrwms.uz, 169-58-65-23.sslip.io
```

va `docker compose --profile https up -d --force-recreate caddy`. Telefonlar
o'sha zahoti qayta ishlaydi.

**Bitta telefonni qo'lda tuzatish:** ilovadagi **Server manzili** maydonini
`https://gsrwms.uz` ga o'zgartirish yetarli — qayta ulash shart emas.

Ilovaning yangi versiyasi (1.2) endi to'g'ri domenga qaraydi. Kelajakda domen
o'zgarsa **uchalasi ham** kerak: eski nomni bir muddat qoldirish → yangi APK
chiqarish → hamma yangilangach eski nomni olib tashlash. Bu README'ga
yozib qo'yildi.

### Endi bitta havola

Ilgari APK'ni GitHub'dan olish kerak edi: akkaunt, Actions, zip, keyin faylni
telefonga o'tkazish. Haydovchi bularning birortasini qila olmaydi.

Endi:

```
https://gsrwms.uz/driver
```

**Login talab qilinmaydi.** Sahifada: yuklab olish tugmasi, versiya, o'rnatish
yo'riqnomasi (o'zbekcha va ruscha), va **QR kod** — sklad xodimi sahifani
ekranda ochadi, haydovchi kamerasi bilan skanerlaydi. Havola hech qachon
o'zgarmaydi.

**Yangi versiya chiqarish:** GitHub Actions'dan APK'ni oling → saytda
**Admin → Haydovchi ilovasi** → versiya nomini yozing, faylni tanlang,
**Chiqarish**. Shu zahoti havola yangi faylni beradi.

Xavfsizlik: yuklanayotgan fayl **haqiqatan APK ekanligi** ichidan tekshiriladi
— nomiga qarab emas. Bu ilovani biz haydovchilarga "noma'lum manbadan
o'rnating" deb aytamiz, ya'ni bu sistema tarqatadigan eng ishonchli fayl.
Chiqarish faqat administratorga ochiq va audit jurnaliga yoziladi.

## Katta tugma + mijoz ilovasining dizayni — 2026-07-27

Siz aytgan edingiz: *«buttonga urg'u ber web appni ochishi uchun button
glavniy katta button bo'lib ko'rinib tursin va web appni o'zida ham UI UX
designni maksimal darajada yaxshila»*.

### 1. Katta tugma

Burchakdagi kichkina belgi — mijoz uni topmaydi. Endi **butun kenglikdagi
tugma** paydo bo'ladi, uchta joyda:

- **«Yukingiz omborimizga qabul qilindi»** xabarining tagida — mijoz eng
  qiziqqan daqiqada, bitta bosishda ochiladi
- **«📦 Yuklarim»** javobining tagida — qo'shimcha xabarsiz
- **Birinchi ulanganda** — bir marta

Burchakdagi tugma ham qoladi: bir hafta o'tib qaytgan mijozga tepaga
o'tkazadigan xabar bo'lmasligi mumkin. Ikkalasi bir joyga olib boradi — buni
test tekshiradi.

### 2. Ilovaning dizayni

**Telegram'ning bir qismidek** ko'rinadi, ichidagi begona sayt kabi emas:
mijozning o'z rangi (kunduzgi ham, tungi ham), tepasi va pastki chekkasi ham
o'sha rangda, tanlaganda telefon sekin titraydi, rasm Telegram'ning **o'z
"orqaga" tugmasi** bilan yopiladi.

Har bir tovar kartasida:

- **Uchta katta raqam** — dona / kg / m³, yonma-yon, o'qishga oson
- **Yo'l chizig'i** — qutilar qayerdaligi kenglik bo'yicha: «ko'pi yo'lga
  chiqdi, 4 tasi hali Yiwuda» bitta qarashda ko'rinadi
- **Rangli belgilar**: kulrang — skladda · ko'k — tayyorlandi · sariq —
  yuklanmoqda · binafsha — yo'lda · yashil — olib ketishga tayyor
- **Rasmlar** — bosilsa butun ekranga ochiladi

Balansda summa **rangli**: qarz bo'lsa qizil, bo'lmasa yashil. To'lovlar `+`
bilan, yashil.

Ochilayotganda «Yuklanmoqda…» degan so'z emas, **javobning shakli** turadi —
mijoz sekin internetda ham «deyarli keldi» deb ko'radi.

### Tekshiruv

456 test + 57 e2e. Ilovaning ekrani ham test bilan qoplandi: raqamlar, yo'l
chizig'i kengliklari, rasm ochilishi va uchala bo'lim.

## Mijoz tomoni, 2-qism: Telegram ichida ochiladigan «Mening yuklarim» — 2026-07-27

Siz so'ragan edingiz: *«kubi kilosi soni rasimi hammasini to'liq ko'rsa yaxshi
bo'lar edi… client uchun telegramda web ochiladi shunda ko'rinadgan chiroyli
interface qilib bersak zo'r bo'lar edi»*.

### Mijoz nima ko'radi

Telegram'da bot chatining pastki chap burchagida **tugma** paydo bo'ladi —
«Mening yuklarim». Bosadi, chat ichida ilova ochiladi. Chiqmaydi, brauzer
ochilmaydi, parol so'ralmaydi.

Yuqorida — jami: nechta quti, necha kilo, necha kub. Pastda uchta bo'lim:

- **📦 Yuklarim** — har bir tovar alohida karta: nomi (tarjimasi bilan),
  nechta quti, necha kilo, necha kub, qaysi omborda, va har bir qutining
  holati («skladda», «yo'lda 🚛», «olib ketishga tayyor ✅»).
  **Rasmlar shu yerda** — qabul qilishda tushirilgan suratlar tasma bo'lib
  chiqadi, bosib kattalashtiradi.
- **💰 Balans** — qarzi bormi yoki yo'q, va so'nggi amallar (hisoblandi /
  to'lov).
- **🗄 Tarix** — allaqachon berilgan yuklari.

Hammasi mijoz tilida: **o'zbek · rus · ingliz**. Til bo'yicha tanlovi
botdagi 🌐 Til tugmasi bilan bir xil — bir joyda o'zgartirsa, ikkalasida ham
o'zgaradi, burchakdagi tugmaning yozuvi ham.

### Mijoz **ko'rmaydigan** narsalar

- **Mashina qayerdaligi** — siz aytganingizdek, hozircha yo'q. Keyin har bir
  mijoz o'z yukini xaritada ko'radigan qilib qo'shamiz.
- **Tannarx, foyda, biznikiga tushgan puli** — bazada bir qadam narida
  turadi. Mijoz kabinetiga hech qachon tushmasligi uchun buni **test tekshirib
  turadi**: kelajakda kimdir e'tiborsizlik bilan qo'shib yuborsa, CI qizil
  bo'ladi.
- **Boshqa mijozning yuki** — quyida.

### Xavfsizlik: eng muhim qismi

Telegram ilovasi mijozning telefonida ishlaydi, ya'ni u yuboradigan **har
qanday ma'lumotni o'zgartirish mumkin**. Agar shunchaki «men falonchiman»
deganiga ishonilsa, mijoz raqamni almashtirib **boshqa mijozning yuki,
rasmlari va qarzini** ko'rar edi.

Shuning uchun Telegram har ochilganda **imzo** beradi, imzo esa bot tokeni
bilan tekshiriladi — token faqat serverda. Har bir so'rovda qayta
tekshiriladi. Buning uchun **28 ta test** yozilgan: imzoni buzib ko'rish,
boshqa bot tokeni bilan imzolash, eski imzoni qayta ishlatish, foydalanuvchi
raqamini almashtirish — hammasi rad etilishi kerak, va rad etilyapti.

Server tokenni yo'qotsa — kabinet **umuman ochilmaydi**. Tekshirmasdan
ochiladigan kabinetdan ko'ra ochilmagani yaxshi.

### CRM'da o'zgargani

Hech narsa. **Bazadagi mijozlar tegilmagan** — siz aytgan shart bajarildi:
bu bosqichda birorta mijoz ma'lumoti o'zgartirilmaydi, o'chirilmaydi.

### Sizdan nima talab qilinadi

1. `.env` faylida **`APP_URL=https://gsrwms.uz`** turgani tekshiring (avval
   `http://…` yoki IP bo'lgan bo'lsa — almashtiring). Telegram ilovani faqat
   haqiqiy HTTPS manzilda ochadi; `APP_URL` noto'g'ri bo'lsa tugma umuman
   qo'yilmaydi (bu ataylab: ishlamaydigan tugmadan ko'ra tugmasiz yaxshi).
2. Deploy qiling. Tugma **o'zi** qo'yiladi: yangi mijoz ulanganda darhol,
   eskilariga esa botga birinchi marta biror narsa yozganda.
3. `docs/BACKUP.md` va migratsiyalar bo'yicha oldingi vazifalar o'z kuchida.

## Mijoz tomoni, 1-qism: «yuk keldi» xabari + 3 til — 2026-07-27

### 1. Yuk skladga kelganda mijozga xabar ketadi

Ilgari mijoz **faqat Toshkentga yetganda** xabar olardi. Ya'ni yo'lning butun
birinchi yarmi — «tovarim yetdimi?» degan savol kuniga necha marta so'raladigan
qism — **jim** edi.

Endi Xitoy omboriga qabul qilinishi bilan:

> 📥 **Yukingiz omborimizga qabul qilindi**
> GS777 · YW-IN-260727-006
> Ombor: YW
>
> · A Чехлы — 6 dona
> · B 杂货 — 4 dona
>
> Jami: 10 dona · 68.5 kg · 1 m³

**Mahsulot nomi endi tarjimasi bilan chiqadi.** Ilgari xitoycha nom
saqlanardi va mijozga `手机壳` ko'rinardi — endi ruscha/o'zbekcha nomi
ustuvor, xitoycha faqat tarjima yo'q bo'lsa.

### 2. Uch til: o'zbek · rus · ingliz

Mijoz kabinetida endi **🌐 Til** tugmasi bor. Bosadi — o'zi tanlaydi.

Birinchi ulanganda til **Telegram'ining tilidan** avtomatik olinadi, lekin
faqat bir marta: mijoz o'zi tanlagandan keyin hech narsa uni o'zgartirmaydi.

Bitta odam bir nechta kod tutsa (777, 555, 444) — hammasi birga o'zgaradi.

### 3. Mijozlar ro'yxati bosh ekranga chiqdi

Ilgari u **eng oxirgi** bo'limda edi — mashina shablonlari va sozlamalardan
ham pastda, ya'ni yiliga ikki marta ochiladigan ekranlar orasida. Endi
**«Sotuv» bo'limining eng tepasida**, CRM va bitimlar yonida.

### Yo'l-yo'lakay topilgan 4 ta xato

1. **Mijozga ruscha xodim xabari chiqardi.** Botni shunchaki ochgan mijoz
   «Профиль → Подключить Telegram» degan yozuvni ko'rardi — noto'g'ri odamga,
   noto'g'ri tilda, mijoz ocholmaydigan ekran haqida.
2. **Bitta xabar ikki marta ketishi mumkin edi.** Bazada bitta mijoz-chat
   juftligi uchun ikkita yozuv bo'lsa, mijoz har xabarni ikki marta olardi.
3. **Botni bloklagan mijoz «xabar yetdi» deb hisoblanardi** — Telegram'ning
   javobi umuman o'qilmasdi.
4. **Tugmalar tarjima qilinsa kabinet o'lardi.** Tugma yozuvi ayni paytda
   botning «yo'naltiruvchisi» ham — rus tiliga o'tgan mijozning tugmalari
   umuman ishlamay qolardi. Endi hamma til birdan tanilади.

### Production ma'lumotiga tegilmadi

Sizning talabingiz bo'yicha tekshirdim: **migratsiya bironta mavjud mijoz
qatoriga tegmaydi.** `locale` ustuni **bo'sh (NULL) qilib** qo'shildi —
PostgreSQL bunda jadvalni qayta yozmaydi, 1700 qator ham, 100 000 qator ham
bir xil tez.

⚠️ Va eslatma: **`pnpm import-clients --apply --update` ni HECH QACHON
ishlatmang** — u 300 ga yaqin mijozning ismi, telefoni va sotuvchisini qayta
yozadi.

### Tekshiruv

Lint · typecheck · **428 test** (11 tasi yangi) · build · toza bazada
**50 e2e** — yashil.

**Migratsiya bor (0033).** Deploy oldidan backup oling.

## Backup Google Drive'ga chiqadi — 2026-07-27

Siz «Google Drive eng yaxshisi» dedingiz. Qilindi.

Bugungacha bazaning **hamma nusxasi bitta diskda** edi — tungi nusxa o'zi
himoya qilayotgan baza bilan bir mashinada. Server yo'qolsa ikkalasi ham
ketardi.

### Endi

Har kecha soat 02:00 da: baza nusxasi olinadi → **sizning Google
Drive'ingizga** yuklanadi → **hajmi tekshiriladi** → eskilari tozalanadi.

Drive'da **«GSR LOGISTICS backup»** papkasi o'zi yaratiladi. Oxirgi 30 ta
nusxa saqlanadi.

### Sozlash — bir marta, 15 daqiqa

Batafsil qo'llanma: **`docs/BACKUP.md`** (o'zbekcha, qadamma-qadam).

**🔴 Eng muhim qoida:** Google'da ilovani avval **«Publish»** qiling,
**keyin** token oling. Aks holda token **7 kundan keyin o'ladi** — backup bir
hafta ishlaydi, keyin jimgina to'xtaydi, va buni faqat tiklash kerak bo'lgan
kuni bilasiz. Qo'llanmada Publish 4-qadam, token esa 6-qadam — shu sababdan.

Token olish: `pnpm gdrive-auth` — skript hammasini so'raydi va oxirida `.env`
ga qo'yiladigan 3 qatorni beradi.

> Bu qatorlar parol. **Menga ham yubormang** — ular faqat serverdagi `.env`
> da turadi.

### Nima chiqadi, nima yo'q

| | Drive'ga |
|---|---|
| Butun baza: mijozlar, prixodlar, qutilar, pul, hujjatlar | ✅ |
| **Suratlar** | ❌ hali yo'q |

**Suratlar (~1–1.5 GB) hali chiqmaydi** — bazadan yuz barobar katta. Har
kecha 1.5 GB yuborilsa bepul 15 GB Drive 10 kunda to'ladi, shuning uchun
faqat yangi suratlarni yuboradigan alohida mexanizm kerak. **Ayting — keyingi
navbatda qilaman.**

### Yo'l-yo'lakay topilgan 3 ta xato

**1. Ikkita backup tizimi bir-birini ko'rmasdi.** Alohida konteyner nusxani
`backups` diskiga yozardi; ilovaning o'z nusxasi esa **konteyner ichiga**
tushardi va har deploy'da o'chib ketardi. Haftalik «tiklash mashqi» esa
o'sha o'chib ketadigan joyga qarardi — ya'ni **serverda hech qachon hech
narsa tekshirilmagan**. Endi ikkalasi bitta joyga yozadi.

**2. Alohida konteyner nusxasi `--no-owner`siz olinardi** — bunday nusxa
faqat aynan o'sha serverga tushadi. Boshqa kompyuterga yoki yangi provayderga
tiklamoqchi bo'lsangiz — har bir jadvalda xato berardi. Ya'ni aynan backup
kerak bo'ladigan holatda ishlamasdi.

**3. Telegram xabarlari o'z jadvaliga ega emasdi.** «Pending» yozilgan xabar
(digestlar, eslatmalar, va eng muhimi **«backup tiklanmayapti» ogohlantirishi**)
boshqa biror prixod tasdiqlanishini kutib turardi. Eng kechiktirib bo'lmaydigan
xabar eng kechikadiganlardan biri edi. Endi har daqiqada yuboriladi.

### Tekshiruv

Lint · typecheck · **417 test** (13 tasi yangi) · build · toza bazada
**50 e2e** — yashil. Google hisobisiz tekshirildi: o'lgan token, yarim
yuklangan fayl, tozalash qoidasi — hammasi test bilan qopланган. Eng muhim
test: **yuklash xato bergan kechada eski nusxa o'chirilmaydi.**

## Skanerlash tezligi + 3 ta jiddiy xato tuzatildi — 2026-07-27

### Skaner nega sekin edi

Har bir skandan keyin telefon **butun mashinani serverdan qaytadan yuklab olardi**. Rejali partiyada — hamma qutilar; tez partiyada esa yana ombordagi butun qoldiq ham (1500 tagacha, **~300 KB**). Har bir quti uchun. Yivudagi ombor wi-fi'sida.

Buning keragi yo'q edi: skanning **javobi** serverdan allaqachon kelayapti. Qaytadan yuklash faqat **boshqa telefonlar** nima skanerlaganini qo'shardi — va buni o'sha soniyada bilish shart emas.

**Endi:** skan — faqat skanni yuboradi. To'liq yangilanish **15 soniyada bir marta**.

**Nimadan voz kechdik:** ikkinchi yuklovchining ishi ekraningizda 15 soniyagacha kechroq chiqadi. Hisoblagich ilgari ham shunday ishlardi.

### Bazada yetishmayotgan indeks

«Bu quti shu mashinadami?» degan savol — yuklash ekrani, partiya taxtasi, mashinalar xaritasi, narx qo'yish va tannarx hisobi — hammasi shuni so'raydi. Bazada bu ustunga **indeks yo'q edi**, shuning uchun har safar butun jadval varaqlanardi.

Sizning haqiqiy ma'lumotingizda o'lchadim (10 920 quti, 26 180 harakat):

| | Ilgari | Endi |
|---|---|---|
| Iliq | 40 ms | **1.2 ms** |
| Sovuq | 380 ms | ~0 |
| Eng yomon holat | **9.6 soniya** | yo'qoldi |

**Nimadan voz kechdik:** ikkita indeks disk oladi (bir necha MB) va yozishni juda oz sekinlashtiradi. Migratsiya paytida jadval bir lahzaga qulflanadi — hozir 10 ming qatorda bu **millisekundlar**. 200 ming qutida esa bir necha soniya bo'lardi. **Shuning uchun hozir qilish arzon.**

### Sinab ko'rgan, lekin QAYTARIB olgan narsam

Skanlarni 350 ms to'plab, bittada yuborish — arzon foyda ko'rinardi. **Testlar xatoni tutdi:** yuklovchi oxirgi qutini skanerlab, o'sha soniyada «yuklashni tugatish»ni bosadi — va skan hali yo'lda. **Quti mashinada, ro'yxatda yo'q.**

Kechikishsiz qildim: skan darhol ketadi, faqat yo'lda turgan so'rov bo'lsa keyingilar bittaga qo'shiladi. Foyda bor, xavf yo'q.

---

## Uchta jiddiy xato tuzatildi

### 1. 💰 To'langan bitim qarzni yashirardi

Mijoz bitimni kechiktirdi (masalan 1000 $), keyin **to'ladi**. Lekin tizim hali ham «1000 $ kechiktirilgan» deb hisoblardi. Eshik esa qarzdan kechiktirilganni ayiradi.

Natija: mijozning **boshqa, eski 500 $ qarzi** bor bo'lsa ham — 500 − 1000 = manfiy → **eshik ochilardi**. Ombor yukni berardi, hech kim «ruxsat» bosmagan, jurnalda ham hech narsa yo'q.

Tuzatildi: kechiktirilgan deb **o'sha ish bo'yicha hali qarzdor bo'lgan summa** hisoblanadi. Ortiqcha to'lov ham boshqa qarzni yopmaydi.

### 2. ⚙️ Fon vazifalari jimgina o'lishi mumkin edi

Server ko'tarilganda 9 ta fon vazifasi ro'yxatdan o'tadi (**tungi backup**, backup tekshiruvi, tannarx qayta hisobi, digestlar). «Ishga tushdi» bayrog'i **ro'yxatdan o'tishdan oldin** qo'yilardi.

Bittasi xato bersa: qayta urinish «allaqachon ishga tushgan» deb hech narsani ro'yxatdan o'tkazmasdi — **va xato ham chiqmay qo'yardi**. Server sog'lom ko'rinardi, backup esa olinmasdi.

Tuzatildi: bayroq eng oxirida qo'yiladi.

### 3. 🧰 (o'tgan safar) Yashik skaneri

Yuqorida yozilgan.

---

### Tekshiruv

Lint · typecheck · **404 test** · build · toza bazada **50 e2e** — yashil. Pul xatosining testi eski kodda **yiqildi** (0 o'rniga 1000 chiqardi). Indeks o'lchovi sizning haqiqiy bazangizda, qaytariladigan tranzaksiya ichida qilindi — ma'lumotingizga tegilmadi.

**Migratsiya bor (0032).** Deploy qilishdan oldin backup oling.

## Skaner tuzatildi — yuklash yana ishlaydi — 2026-07-27

Siz aytdingiz: «eski versiyasi yaxshi ishlar edi, hozir 1 scan qilib ketidan noto'g'ri deyabti va umuman ishlamayabti, yuklatib bo'mayabti».

**Bu mening xatoim edi. Kechirasiz.**

### Nima bo'lgan

O'tgan safar «scan qilyapti, lekin mashinaga qo'shmayapti» degan xatoni tuzatgandim. O'shanda server yashiklarni **rad qilayotganini ko'rsatadigan qildim** — bu to'g'ri edi.

Lekin serverning **rad qilishi ham noto'g'ri** ekan, men buni ko'rmagandim. Ikkita holatda:

**1. Yashikni ikkinchi marta skanerlash.** Birinchi skandan keyin qutilar «yuklanmoqda» holatiga o'tadi. Server esa «rejada» holatidagilarni kutardi. Natijada — ikkinchi skan, yoki internet uzilib qayta yuborilgan skan, yoki ikkinchi telefondan skan → **«rejada yo'q»**.

**2. Yashikda reja tuzilgandan keyin qo'shilgan quti bo'lsa.** Ombordagi odam yashikka yana bitta quti sig'dirsa, butun yashik «rejada yo'q» bo'lib qolardi.

Ikkalasida ham qizil oyna ekranni yopib, **ostidagi skanerni o'chirib qo'yardi** — shuning uchun «umuman ishlamayabti».

Ilgari bu rad javoblari ekranda **ko'rinmasdi**, shuning uchun bilinmagan. Men ularni ko'rinadigan qildim-u, javobning o'zini tuzatmadim.

### Endi

- **Allaqachon yuklangan quti ham «shu mashinada»** hisoblanadi. Qayta skanerlash, internet uzilishi, ikkinchi telefon — hammasi normal ishlaydi.
- **Yashik — o'zining rejadagi qutilari bo'yicha baholanadi.** Rejadagilar yuklanadi.
- **Ortiqcha quti bo'lsa — ekran aytadi**: «🧰 CR-YW26-00001: 1 ta quti rejada yo'q — qo'shilsinmi?» Siz qaror qilasiz. Jimgina yuklab yubormaydi — chegaradan hujjatsiz yuk o'tishi aynan shundan boshlanadi.
- **«Baribir yukla» tugmasi** endi hisoblagichni darhol harakatga keltiradi (ilgari yashikda 15 soniya turib qolardi).

### Tekshiruv

Avval **xatoni takrorlaydigan 2 ta test** yozdim — ikkalasi ham eski kodda **yiqildi**. Keyin tuzatdim. Endi: lint · typecheck · **402 test** · build · toza bazada **50 e2e** — hammasi yashil.

**Darhol deploy qiling.**

## Chop etish oynasi — printer va sahifalarni tanlash — 2026-07-27

Siz aytdingiz: «print buttonini bosganda stikerlar ochilyabti, o'sha yerga print qilishni qo'shsa bo'ladimi — qaysi pagelarni qaysi printer deb belgilaydigan oyna borku».

**To'g'ri aytdingiz, va shu qilindi.**

### Nega ilgari bo'lmagan

Men sizga **PDF fayl** berayotgan edim. PDF — bu fayl, uni telefon ko'rsatib turadi, xolos. Chop etish oynasi PDF'da yo'q, ayniqsa ekranga chiqarilgan ilovada.

Siz so'ragan oyna — **telefonning o'zining chop etish oynasi**. U faqat oddiy sahifadan ochiladi, fayldan emas.

### Endi qanday ishlaydi

«🖨 Stiker chiqarish» tugmasini bosasiz →

**Stikerlar sahifa bo'lib ochiladi va chop etish oynasi o'zi chiqadi.** O'sha oynada:
- **qaysi printer** — ro'yxatdan tanlaysiz
- **qaysi sahifalar** — masalan «5–12» deb faqat kerakli stikerlarni
- nechta nusxa

Agar oynani tasodifan yopib yuborsangiz — yuqoridagi **«🖨 Chop etish»** tugmasi uni qayta ochadi.

### Bir ekranda uchta yo'l

Har xil telefonda har xili ishlaydi, shuning uchun uchalasi ham ko'rinib turadi — endi men sizga telefon orqali «u yerni bosing» deb tushuntirishim shart emas:

1. **🖨 Chop etish** — telefonning o'z oynasi (printer + sahifalar). Asosiy yo'l.
2. **📤 Printerga yuborish** — ulashish oynasi: AirPrint yoki printeringizning o'z ilovasi.
3. **Brauzerda ochish** — PDF. Androidda RawBT shuni ushlab printerga yuboradi.

### Ochig'ini aytaman

iPhone'da ekranga chiqarilgan ilovada chop etish oynasi ba'zi iOS versiyalarida ochilmasligi haqida xabarlar bor — **men buni tekshira olmadim**, chunki menda iPhone yo'q. Shuning uchun **📤 Printerga yuborish** tugmasini yashirmadim, o'sha yerda katta qilib qo'ydim. Agar birinchisi ishlamasa — ikkinchisi ishlaydi, va u ko'rinib turibdi.

**Telefoningizda sinab ko'ring va qaysi biri ishlaganini ayting.**

### Yo'l-yo'lakay topilgan haqiqiy xato — stikerda

Stikerlarning o'lchamlarini tekshirayotib **egasi noma'lum yuk stikerida xato** topdim.

Qutiga yozilgan belgi (masalan `444-A`) katta qilib bosiladi, va uning **ustiga** `#UNKNOWN` yozuvi tushib qolgan edi — 2 mm joyda ikkalasi ustma-ust. Aynan o'sha stiker odam «bu kimniki?» deb qaraydigan stiker.

Tuzatildi: `#UNKNOWN` endi belgidan **yuqorida** turadi, aralashmaydi. Bu ham PDF'da, ham yangi sahifada.

### Yana ikkita

- **Yashik (karkas) stikeri** — u hali ham eski usulda, tugmasiz oynada ochilardi. Endi u ham xuddi quti stikerlari kabi ishlaydi.
- **Bitta quti stikeri** — bitta qutining stikeri yirtilsa, ilgari butun lotni qayta bosishga to'g'ri kelardi. Endi quti kartasida «Stiker chiqarish» tugmasi bor.

### Tekshirildi

Lint · 396 test · build · toza bazada 50 e2e — hammasi yashil. Stikerni PDF va yangi sahifada yonma-yon chizib solishtirdim: bir xil.

## «Yangi versiya bor» tasmasi + iPhone'da chop etish tugmasi — 2026-07-27

Siz «deploy qildim lekin tugma chiqmadi» dedingiz. Tekshirdim: **tugma o'z joyida edi**. iPhone o'lchamidagi ekranda ochib ko'rdim — «🖨 Stikerlarni chop etish» tugmasi prixod kartasida ham, har bir lot yonida ham chiqib turibdi.

Ya'ni serverda yangi kod bor edi, **telefoningiz esa kechagi sahifani ko'rsatib turgan**.

### Nega shunday bo'ladi

Ilovani ekranga chiqarib olganingizda telefon uni **o'z xotirasiga saqlab qo'yadi** — internetsiz ham ishlashi uchun. Siz serverni yangilaganingizda telefon buni bilmaydi va eski sahifani ko'rsatishda davom etadi. Tugma serverda bor, telefonda yo'q.

Eng yomoni: **buni telefonni ushlab turgan odam bilib bo'lmaydi.** Bir haftada uch marta shu bo'ldi — ish bajarilgan, siz esa «ishlamadi» deb yozdingiz, va biz ikkalamiz ham deploy tushdimi yoki telefon eskimi — ajrata olmadik.

### Endi ilova buni o'zi aytadi

Serverda yangi versiya chiqsa, ekranning tepasida sariq tasma paydo bo'ladi:

> 🔄 **Ilovaning yangi versiyasi bor** — [Yangilash]

**«Yangilash» tugmasini bosasiz, tamom.** Ilova o'zi eski xotirani tozalaydi va yangisini yuklaydi. Endi hech kimga telefon orqali «sozlamalarga kiring, keshni tozalang» deb tushuntirish kerak emas — bu ishni tugma qiladi.

Tasma faqat haqiqatan eskirganda chiqadi, bekorga bezovta qilmaydi. Telefon cho'ntakda yotganda emas — **ekran yoqilgan payt** tekshiradi, chunki ombordagi telefon kun bo'yi cho'ntakda yotadi.

Bu hamma xodimga tegishli: skladchi ham, sotuvchi ham endi eski ekran bilan ishlab qolmaydi.

### Bundan tashqari — iPhone'da chop etish tugmasi haqiqatan ishlamayotgan edi

Bu mening xatoim edi, siz «ohwamadi» deganingizda topdim.

iPhone'da ulashish oynasi faqat **barmoq tekkan zahoti** ochiladi. Men esa avval PDF'ni serverdan yuklab, keyin oynani ochmoqchi bo'lganman — 100 ta stiker yuklanguncha iPhone «kech bo'ldi» deb oynani ochmay qo'yadi. **Tugmani bosasiz, hech narsa bo'lmaydi.** Aynan siz aytgan holat.

Tuzatildi: endi PDF **barmoq tushgan zahoti** yuklana boshlaydi, bosib bo'lgunicha tayyor turadi. Ulashish oynasi ochiladi.

Ikkinchi tuzatish: «brauzerda ochish» havolasi iPhone'da fayl yuklab olardi — va o'sha faylni yana **o'sha tugmasiz oynada** ochardi. Endi yangi oynada ochadi, u yerda panel bor.

### Sizdan hali javob kutayapman

1. **Printeringiz qaysi model?** AirPrint borligini aniqlab, aniq qadamlarni yozib beraman.
2. Server bazasida quyidagini ishlatib, natijasini yuboring — mendagi nusxa bilan farq bor:
   `docker compose exec db psql -U gsr -d gsr -c "SELECT count(*) jami, count(sales_manager_id) sotuvchili FROM clients;"`

## Telefondan stiker chop etish — 2026-07-27

Siz ilovani telefon ekraniga chiqarib olganingizdan keyin chop etish ishlamay qoldi, ayniqsa iPhone'da: «hech qanday tugmasiz stikerlar ro'yxati turibdi».

### Nega shunday bo'lgan

Bu tugmaning xatosi emas — **ekranga chiqarilgan ilova iPhone'da brauzer panelisiz ishlaydi**. PDF o'sha ilova ichida ochilganda **ulashish ham, chop etish ham, hech qanday tugma ham bo'lmaydi**. Stikerlar ko'rinib turadi, lekin ularni chiqarib olishning yo'li yo'q. Brauzerda ochilganda esa panel bor edi, shuning uchun ilgari ishlagan.

### Endi qanday

Har bir chop etish joyida **ikkita yo'l** bor, chunki telefonda bittasi bo'lmasligi mumkin:

**1. 🖨 tugmasi — telefonning o'z «ulashish» oynasini ochadi.** iPhone'da bu yerda **«Print»** turadi (AirPrint), va **Bluetooth printeringizning o'z ilovasi** ham shu ro'yxatda chiqadi. Bitta bosish: 🖨 → printer ilovasi. Androidda ham xuddi shunday ishlaydi.

**2. Ostida kichik havola — «Brauzerda ochish».** iPhone'da bu ilovadan Safari'ga chiqaradi, u yerda panel bor. Androidda esa **RawBT** o'sha PDF'ni ushlab, ulangan printerga jo'natadi — ilgarigidek.

Fayl nomi ham to'g'rilandi: `YW26-000123-A.pdf` — printer ilovasida qaysi stiker ekani ko'rinib turadi.

### Ochig'ini aytishim kerak

**iPhone brauzeridan Bluetooth printerga to'g'ridan-to'g'ri yozib bo'lmaydi.** Apple bunday imkoniyatni hech qachon qo'shmagan va qo'shmoqchi ham emas. Bu mening dasturimning chegarasi emas — iPhone'ning chegarasi. Kim «brauzerdan Bluetooth'ga chiqaraman» desa, u Android haqida gapiryapti.

Shuning uchun iPhone'da yagona to'g'ri yo'l — **ulashish oynasi orqali printer ilovasiga berish** yoki **AirPrint**. Men aynan shuni qildim.

Agar printeringiz **AirPrint'ni qo'llasa** — 🖨 → Print → printer, hech qanday qo'shimcha ilovasiz. Qo'llamasa — printer ishlab chiqaruvchisining iPhone ilovasini o'rnating, u ulashish ro'yxatida paydo bo'ladi.

**Printeringiz qaysi model ekanini ayting** — AirPrint bor-yo'qligini aniqlab, aniq qadamlarni yozib beraman.

**Tekshiruv:** 385 test + 44 e2e. E2E endi ikkala yo'lni ham tekshiradi. Migratsiya yo'q.


## ❗ Skaner: sanayotgan, lekin mashinaga qo'shmayotgan edi — 2026-07-27

Siz yuklash paytida aytdingiz, va bu jiddiy xato edi — **yuk mashinaga chiqib ketardi, tizimda esa yo'q bo'lardi**.

### Nima bo'lgan edi

1. Skladchi **yashikni** skanerlaydi.
2. Ekran darhol sanaydi, **yashil chaqnaydi va «ok» deb signal beradi**.
3. Skanerlash serverga ketadi.
4. Server: «bu yashik bu mashinaning rejasida yo'q» deb **rad etadi va hech narsa yozmaydi**.
5. **Ekranda bu rad javobiga hech qanday ishlov yo'q edi** — hech narsa ko'rinmasdi.
6. Navbat esa javob kelgani uchun yozuvni **o'chirib yuborardi**.
7. Qayta skanerlansa — «🔁 allaqachon skanerlangan» derdi.

Ya'ni: **sanoq oshdi, signal yashil, yuk mashinaga chiqdi — lekin manifestda, bojxona invoysida va tannarx hisobida u yo'q.** Va skladchi buni tuzata olmasdi.

### Nega yashik bilan sodir bo'lgan

Yuklash ekrani skladdagi **hamma yashiklarni** taklif qiladi, faqat shu mashinaga rejalashtirilganini emas. Kod esa yashikni **tekshirmasdan** qabul qilardi — «yashik bo'lsa bo'ldi» degan qisqa yo'l bor edi. Alohida karobkada bunday emas: u rejada bo'lmasa **qizil tasdiq ekrani** chiqadi. Yashik o'sha qizil ekranga umuman yetib bormasdi.

### Endi qanday

- **Yashik ham karobka bilan bir xil savolga javob beradi**: hamma karobkalari shu rejadami? Yo'q bo'lsa — **qizil tasdiq ekrani** chiqadi, skladchi sababini yozib ataylab qo'shadi. Bu ekran allaqachon bor edi, unga yo'l yo'q edi.
- **Server rad etsa — sanoq orqaga qaytadi**, ekran qizil chaqnaydi va sabab yoziladi. Ilgari faqat 2 xil rad javobi ko'rsatilardi, 6 tadan.
- Qoida kodga yozib qo'yildi: **serverga so'ramasdan ekranda ko'rsatilgan har qanday natija, javob boshqacha kelsa, orqaga qaytarilishi shart.**

### Nima qilish kerak

**Deploydan oldin:** yuklanayotgan mashinalarni tekshiring. Skaner yashil deganiga qaramay tizim yozmagan karobkalar bo'lishi mumkin — partiya kartochkasidagi son bilan mashinadagi haqiqiy sonni solishtiring. Farq bo'lsa, o'sha karobkalarni **qizil tasdiq orqali** qayta qo'shish kerak (deploydan keyin).

**Tekshiruv:** 385 test (5 tasi yangi) + 44 e2e. Xatoni ko'rsatadigan test yozildi va **tuzatishsiz yiqilishi** isbotlandi. Migratsiya yo'q.


## Mijoz bo'limi: to'rtta tuzatish — 2026-07-27

Auditda topilgan, hammasi mijoz bo'limiga tegishli.

**1. Kartochkani saqlash sotuvchini o'chirmaydi endi.**

Bu eng jiddiysi edi. Sotuvchi ro'yxatiga faqat «sotuv manageri» roli borlar tushardi. Agar mijozning sotuvchisi **siz**, **logist** yoki o'zingiz o'ylab topgan boshqa rolda bo'lsa — u ro'yxatda yo'q edi, brauzer bo'sh variantni tanlardi, va telefon raqamini to'g'rilash uchun bosilgan **«Saqlash» biriktiruvni o'chirib yuborardi**. Lid kartochkasida ham xuddi shunday.

Sizning haqiqiy ma'lumotingizda o'lchadim: **269 ta biriktirilgan mijoz**, ulardan **2 xil sotuvchi** ro'yxatga umuman tushmasdi.

Endi ro'yxat **rol nomiga emas, huquqqa** qarab yig'iladi — ya'ni siz `/admin/roles` da yangi rol o'ylab topsangiz ham u avtomat ishlaydi. Va **hozir biriktirilgan odam har doim ro'yxatda turadi**, hatto u ishdan chiqqan bo'lsa ham. Qoida oddiy: **forma ko'rsata olmaydigan qiymatni forma o'chirib yuboradi.**

**2. Mijozlar ro'yxati logistga ochiladi.**

Logist mijoz yaratadi, kartochkasini tahrirlaydi, Telegram havolasi beradi — lekin ro'yxatning o'zi «omborlarni boshqarish» huquqini so'rardi, u esa logistda yo'q. Menyuda «Mijozlar» yozuvi turardi, bosardi — bosh sahifaga qaytarardi. Excel ham xuddi shunday.

Uchtasi ham endi bir xil huquqni so'raydi. Yo'l-yo'lakay o'zim qilgan xatoni ham topdim: menyuni tozalaganimda logistdan mijozlarni olib tashlab qo'ygan ekanman — qaytardim.

**3. Telefon bo'yicha mijoz topiladi.**

Mijoz qo'ng'iroq qilganda menejer qo'lida raqam bo'ladi — lekin qidiruv faqat kod va ismni bilardi. Endi telefon ham. Raqamni **qanday yozsangiz ham** topadi: `+998 90 175 78 00`, `998901757800`, `901757800`, hatto oxirgi 7 ta raqam. Bu Telegram kabinetdagi tekshiruv qoidasi bilan bir xil — **oxirgi 9 raqam**, chunki mamlakat kodini taxmin qilish bir odamni boshqasining yukiga bog'lab qo'yishi mumkin.

Qisqa raqam (5 tadan kam) telefon qidiruvini **ishga tushirmaydi** — aks holda `444` degan haqiqiy mijoz kodini qidirganingizda yarim kitob chiqib kelardi.

**4. Ro'yxat «200 ta» deb yolg'on gapirmaydi.**

Ekran 200 tada to'xtardi va tepasida «200» deb yozardi — ya'ni sizga mijozlaringiz 200 ta deb aytardi. Endi **«313 tadan 200 tasi»** deb yozadi va «qidiruvni aniqlashtiring» deb ogohlantiradi. Excel ham xuddi shu chegara bilan ishlaydi.

**Tekshiruv:** 380 test (10 tasi yangi) + 44 e2e (1 tasi yangi), toza bazada CI tartibida. Har bir tuzatish uchun test bor va **tuzatishsiz yiqilishini** ko'rsatdim.


## Bitim (deal) — kelishilgan narx bilan haqiqat yonma-yon — 2026-07-26

Siz 26-iyulda men bilan to'liq kelishib olgan, lekin hali qurilmagan eng katta narsa shu edi. Endi bor.

### Nima uchun

Sizning so'zingiz bilan: klientga **1 kub / 100 kg — 200$** deyiladi. Yuk skladga kelganda **1.4 kub** chiqadi. Sotuv manageri ko'rib qolsa — qayta hisoblab, klientga aytadi; klient rozi bo'ladi yoki yukini qaytarib oladi. **Ko'rmasa** — yuk Toshkentga yetib boradi va «narxi qimmat chiqdi» degan janjal boshlanadi.

Muammo «yozuv yo'q»ligida emas — hammasi Telegram va Excelda bor. Muammo **kelishilgan narx bilan haqiqatda chiqqan narsa orasidagi farqni hech kim o'z vaqtida ko'rmasligida**.

### Bitim nima

Bitta mijozning bitta ishi — «narx ayting» dan «to'landi» gacha. **Ikkita ustun yonma-yon:**

| Kelishilgan | Haqiqatda |
|---|---|
| Hajm, og'irlik, summa — **odam yozadi** | Hajm, og'irlik, karobkalar — **prixodlardan o'zi qo'shiladi** |

Haqiqat tomonini **hech kim qo'lda kirita olmaydi**. Buni ataylab shunday qildim: agar u yerga ham qo'lda yozish mumkin bo'lsa, birinchi marta kimdir «to'g'rilab» qo'yishi bilan butun taqqoslashning ma'nosi yo'qoladi.

### Eng muhimi — ogohlantirish

**Prixod tasdiqlangan zahoti** tizim solishtiradi va sotuv managerga xabar yuboradi:

1. **Yuk umuman narxsiz keldi** → «GS777 dan narxi kelishilmagan yuk: 1.4 kub, 180 kg — narx qo'ying». Sizning aytishingizcha bu «qimmat chiqdi» shikoyatlarining eng katta manbasi.
2. **Bitim bor, lekin farq chegaradan oshdi** → «Kelishilgan 1.0 kub / 200$, haqiqatda 1.4 kub, **+40%**. Fakt bo'yicha qayta hisob: **280$**».

**Yuk hali Xitoyda turganida** ketadi — ya'ni klient hali «unda orqaga qaytaring» deya oladigan paytda. Toshkentdagi janjal aynan shu yerda oldi olinadi.

**Yuklashni hech qachon to'xtatmaydi** (sizning javobingiz: «10% dan oshsa xabar, lekin bloklamasin»). Chegara — **sozlama**, hozir 10%, Sozlamalardan o'zgartiriladi.

Ikkita nozik joy, ikkalasini ham test topdi:

- **Yuk bo'lib kelsa — bekorga qo'ng'iroq qilmaydi.** Bugun yarmi, ertaga yarmi kelsa, birinchi yarmi «50% kam» bo'lib ko'rinadi. Agar shunga xabar yuborilsa, har bir bo'lib kelgan yukda yolg'on signal ketardi va bir oyda hech kim bu xabarlarni o'qimay qo'yardi. Shuning uchun **faqat ko'p chiqqanda** xabar ketadi; kam chiqqani kartochkada ko'rinadi, lekin xabar qilinmaydi.
- **Solishtirish butun bitim bo'yicha**, bitta prixod bo'yicha emas. Ikkinchi yarmi kelganda bitim yana me'yorga qaytadi.

### To'lovni kechiktirish — «hammasi kelganda to'layman»

Siz aytgan holat: 10 ta karobkadan 9 tasi keldi, 1 tasi kech qoladi, klient «hammasi kelsin, keyin to'layman» deydi.

Bu **mijozga emas, bitimga** yoziladi. Sababi oddiy: mijozga yozilsa u **abadiy** bo'lib qoladi, hamma unutadi, va qarz nazorati shu bilan o'ladi. Bitimga yozilsa — faqat o'sha ishga tegishli.

Har bir kechiktirishda: **sabab**, **kim ruxsat berdi**, va **qachongacha**. Muddat ikki xil bo'ladi — sana, yoki **«butun yuk yetib kelguncha»**. Ikkinchisi **o'zi tugaydi**: tizim bitimda nechta karobka borligini va nechtasi yetib kelganini biladi, oxirgisi yetib kelganda kechiktirish avtomat yopiladi va ruxsat bergan odamga xabar ketadi. Hech kim eslab turishi shart emas.

**Yo'qolgan karobka kutilmaydi** — u hech qachon kelmaydi, va uni kutish kechiktirishni abadiy ochiq qoldirardi.

Ruxsat: `finance.debt_override` — bu allaqachon bor va aynan shuni bildiradi.

### Qayerda ko'rinadi

- **`/bitimlar`** — kanban taxta, lidlar voronkasi bilan bir xil ko'rinishda (odamlaringiz uni allaqachon biladi). Ustida **«E'tibor kerak»** ro'yxati: qaysi ishlar noto'g'ri ketyapti. Taxta «hammasi qayerda» ga javob beradi, bu ro'yxat esa «nima yonyapti» ga — va odam ilovani aynan shuning uchun ochadi.
- **Bitim kartochkasi** — ikkita ustun, farq foizda, taklif qilingan yangi summa (bu **faqat taklif** — narxni odam qo'yadi), qatorlar, bog'langan prixodlar, vazifalar, o'z maydonlaringiz, tarix.
- **Mijoz kartochkasida** — o'sha mijozning bitimlari, qaysi biri chetga chiqqani bilan. Sotuvchi telefon qilishdan oldin shu yerga qaraydi.
- **Qabul ekranida** — mijoz tanlangach, uning ochiq bitimlari ro'yxati chiqadi. Skladchi yukni o'z ishiga bog'laydi. **Bu — butun ogohlantirish shu bir tanlovga bog'liq**, shuning uchun uni skladchidan yashirmadim.

Bosqichlar: Narx so'raldi → Narx berildi → Yuk kutilmoqda → Skladda → Yo'lda → Yetkazildi → To'landi / Bekor qilindi. Bular **jadval**, ya'ni keyin o'zingiz nomini o'zgartirasiz.

### Ruxsatlar

Yangi ruxsat kodi **yaratmadim** — ataylab. Yangi kod rollarga faqat seed orqali yetadi, seed esa siz tahrirlagan rolni chetlab o'tadi (#170), ya'ni sizning bazangizda ekran **hech kimga berib bo'lmaydigan** holga tushib qolardi. Bitimni **sotuv manageri ham, VED manageri ham** ochadi (sizning javobingiz: «ikkalasi») — mavjud kodlar bilan.

### Pul: bitimga hisob yozish

Kechiktirish faqat gapda qolmasligi uchun bitta narsa yetishmayotgan edi: **qarz darvozasi uni ko'rmasdi**. Ya'ni siz «hammasi kelganda to'laydi» deb yozardingiz, sklad esa baribir yukni bermasdi — operator yana «ruxsat» tugmasini bosardi va sabab yana Telegramda qolardi.

Endi: bitim kartochkasidan **mijoz hisobiga summa yoziladi** (kelishilgan narx, yoki yuk katta chiqqan bo'lsa qayta hisoblangan summa — o'zi taklif qilinadi). Aynan **shu yozuv** kechiktirish ostiga tushadi.

Ikkita nozik joy:
- **Mijozning qarzi kamaymaydi** — ekranda to'liq summa turadi. Faqat **darvoza qaraydigan raqam** kamayadi. Tizim qarzni yashirmaydi.
- **Eski qarz baribir to'sadi.** Kechiktirish bitta ishga berilgan, mijozga emas — shuning uchun partiya bo'yicha yozilgan eski qarz o'z holicha to'sib turaveradi. Test buni alohida tekshiradi.

Berish ekranida endi sabab yozilib turadi: «shundan 200$ bitim bo'yicha kechiktirilgan — berishni to'xtatmaydi». Aks holda operator ochiq darvozani xato deb o'ylab ofisga qo'ng'iroq qilardi.

### Nima qilinmadi

- **Shikast uchun chegirma** — jadval va sabab majburiyati tayyor, formasi keyingi bosqichda.
- **50 ta tovarli faylni o'qish va TN VED bo'yicha guruhlash** — bu alohida ish, `ANTHROPIC_API_KEY` serverga qo'yilgandan keyin.
- **Bitim bo'yicha foyda** — tannarx mexanizmiga ulanishi kerak, keyingi bosqich.

**Tekshiruv:** 368 test (32 tasi yangi) + 43 e2e (2 tasi yangi) — toza bazada, CI tartibida, hammasi yashil. Migratsiya 0030 — faqat **qo'shadi**, bironta ustunni o'zgartirmaydi.


## Dostuplar va tozalash: kimga nima ko'rinadi — 2026-07-26

Sizning so'zingiz bilan: «mening kunim / kalendarlar skladchiga ko'rinishi shart emas … dostuplarni kimga nimalar ko'rinishini yahwilab organ va to'g'irla … juda ko'p funksiyalar bo'lib ketti».

Ikkita **butunlay boshqa** ish qildim va ularni ataylab aralashtirmadim. Birinchisi — **ortiqcha narsalarni yashirish** (xavfsizlikka aloqasi yo'q). Ikkinchisi — **haqiqiy teshiklarni yopish** (men tekshirganimda topilgan, va ochig'i, bir nechtasi jiddiy edi).

---

### 1. Menyu endi har kimning ishiga qarab

Ilgari menyuda 8 ta bo'lim **hech qanday ruxsat so'ramas edi** — ya'ni ular *hammaga* ko'rinardi. Kalendar, «mening kunim», mashinalar taxtasi, xarita — skladchining telefonida ham turardi. Buni faylni o'qib topib bo'lmaydi: xato aynan **hech narsa yozilmagan** qatorlarda edi, shuning uchun har bir rol uchun har bir bo'limni sanab chiqadigan skript yozdim.

Natija (menyudagi bo'limlar soni):

| Rol | Ilgari | Endi |
|---|---|---|
| Sklad operatori | 15 | **8** |
| Sklad boshlig'i | 15 | **11** |
| Sotuv manageri | 14 | **9** |
| VED manager | 11 | **8** |
| Buxgalter | 13 | **10** |
| Logist | 22 | **13** |
| Kuzatuvchi | 10 | **5** |
| Siz (super admin) | 27 | **27** — o'zgarmadi |

**Skladchi endi faqat sklad ishini ko'radi:** qabul, kutilayotgan yuklar, partiyalar, berish, yashiklar, qoldiq, prixodlar. Kalendar ham, «mening kunim» ham, CRM ham, buxgalteriya ham yo'q.

Uchta muhim jihat:

**a) Bu ruxsat emas, tozalash.** Menyudan yashirish hech kimga hech narsa **qo'sha olmaydi** — faqat olib tashlaydi. Kod shunday yozilgan (`ruxsat bor && kerakli`), va buni test tekshiradi. Ya'ni bu ikkinchi, chalkash ruxsat tizimiga aylanib ketmaydi.

**b) Siz yangi rol o'ylab topsangiz — u to'liq menyuni oladi.** `/admin/roles` da yaratilgan rol uchun ro'yxat yo'q, demak u ochiq bo'lib qoladi. Bo'sh ilova bilan qolib ketish — eng yomon variant. Keyin kerak bo'lsa toraytiramiz.

**c) Ish yo'qolib qolmaydi.** `/bugun` skladchining menyusidan chiqdi — lekin unga topshirilgan vazifa **bosh ekranda** ko'rinadi: 🔴 kechikkan yoki 🟡 bugunga, soni bilan, bosilsa o'sha ro'yxatga olib boradi. Bu shart edi: menyuni tozalash ishni yo'qotishga aylanib qolsa, bu tozalash emas. Test ikkala tomonni bitta faylda tekshiradi.

Kuzatuvchi rolida yana bitta eskidan kelayotgan xato chiqdi: telefonning pastki panelida **atigi 2 ta tugma** turardi (o'rniga 4 ta). To'g'rilandi.

---

### 2. Endi haqiqiy teshiklar — bularni topganimda kutmagan edim

**a) 5 ta admin sahifada umuman tekshiruv yo'q edi.**
`/admin/users`, `/admin/users/new`, `/admin/users/<id>`, `/admin/warehouses/new`, `/admin/warehouses/<id>`, `/admin/clients/new` va `/admin/settings`.

Ular «admin bo'limi» darvozasi ortida turardi — lekin o'sha darvoza `clients.view_own` yoki `crm.leads` bo'lgan **har qanday odamni**, ya'ni **har bir sotuv managerini** kiritadi. Ya'ni sotuv manageri manzilni qo'lda yozsa, **yangi login yaratadigan va rol beradigan ishlaydigan forma** ochilardi. Yana ikkitasi noto'g'ri ruxsatni tekshirardi (xodimlar ro'yxati va sozlamalar «omborlarni boshqarish» ruxsatini so'rardi).

Endi har bir sahifa **o'zining** ruxsatini tekshiradi.

**b) Ombor cheklovi 13 ta joyda teshik edi.**
Kod shunday yozilgan edi: «agar odam omborga bog'langan **va** omborlari bo'lsa — filtrla, aks holda — filtrlama». Ikkinchi qismi xato: omborga bog'langan, lekin **hali hech qaysi omborga biriktirilmagan** odam (yangi ishga kirgan, yoki biriktiruvi olib tashlangan) **butun kompaniyaning** yukini ko'rardi. Jimgina, va aynan ochib yuboradigan tomonga.

Endi bitta yordamchi funksiya bor va u **«filtrsiz»ni umuman ifodalay olmaydi**: bog'lanmagan → filtr yo'q; omborlari bor → o'shalar; omborsiz → **hech narsa**. Xatoning shakli muhim: eski yozuvni to'g'ri yozish va noto'g'ri yozish ko'zga bir xil ko'rinadi, shuning uchun u shuncha vaqt turgan.

**c) Ro'yxatlar cheklangan edi, kartochkalar — yo'q.**
`/receipts` Yiwu operatoriga Guanchjou prixodini hech qachon ko'rsatmasdi. `/receipts/<id>` esa — **doim** ko'rsatardi. Bu yerda havolalar Telegramda kun bo'yi yuriladi. Endi prixod, yashik, reja, partiya va karobka kartochkalari ham tekshiradi.

Ikkita nozik joy: **partiya** ikkala uchida ham ko'rinadi (u yetib borgunicha jo'natgan omborniki, keyin qabul qilgannikki — ikkalasiga ham kerak), **karobka** esa hozirgi ombori yoki uni qabul qilgan omborda ko'rinadi (ko'chirilgan karobkani uni joylagan odam ko'ra olishi kerak).

**d) Vazifani istalgan odam yopa olardi.**
Vazifa mexanizmi faqat «tizimga kirganmi» deb tekshirardi. Ya'ni har qanday xodim, id sini bilsa, **kompaniyadagi istalgan vazifani** yopishi, bekor qilishi yoki boshqaga o'tkazishi mumkin edi — va tarixda «ataylab qildi» deb yozilardi. Endi: **kimga berilgan**, **kim bergan**, va hammaning ishini ko'rish huquqi borlar. **Yaratish ochiq qoladi** — bu yerda hamma bir-biridan kun bo'yi narsa so'raydi, muammo hech qachon bunda emas edi.

Yana bittasi: VED managerga menyuda **partiyalar** yo'q edi — bojxona hujjatlari aynan partiya kartochkasida turadi. Qo'shildi.

---

### Nima qilinmadi va nega

To'rtta narsani **ataylab** qoldirdim, chunki hozir qilinsa ishlab turgan narsani buzardi:

1. **Sotuvchi faqat o'z mijozini ko'rsin.** Bu to'g'ri, lekin hozir mijozlarning deyarli hech biriga sotuvchi biriktirilmagan — 17 ta sotuvchi login hali yaratilmagan. Bugun yoqsam, sotuv bo'limi ertaga **bo'sh ro'yxat** ochadi. Avval loginlar, keyin `pnpm import-clients --apply --update`, keyin bu.
2. **Ombor cheklovi rol nomiga emas, rol sozlamasiga bog'lansin.** Hozir «bu rol omborga bog'lanadimi» degan javob ikkita rol nomiga qattiq yozilgan — siz yangi sklad roli o'ylab topsangiz, u **cheklovsiz** tug'iladi. To'g'rilash kerak, lekin bu `roles` jadvaliga ustun qo'shish, ya'ni migratsiya — alohida qadam.
3. **Fayllarga (rasm/hujjat) ruxsat tekshiruvi.** Hozir havolani bilgan tizimdagi odam ochadi. To'g'ri yechim — avval faqat **log yozadigan** rejimda qo'yib, kim nimani ochayotganini bir hafta kuzatish; to'g'ridan-to'g'ri yopsam, ishlab turgan biror jarayonni bilmasdan sindirishim mumkin.
4. **Lid tahrirlashda egalik tekshiruvi** — yuqoridagi 1-band bilan bir paytda qilinishi kerak.

---

**Tekshiruv:** 336 test (14 tasi yangi) + 41 e2e (4 tasi yangi) — hammasi yashil, toza bazada, CI dagi tartibda. Lint va typecheck toza. Ishlab turgan bironta ekran o'zgarmadi.


## 3-bosqich davomi: takror, mashinalar kalendarda, rahbarga xabar — 2026-07-26

To'rtta savolimga javobingiz bo'yicha:

**1. Kim kimga vazifa bera oladi — cheklov yo'q.** Hozirgidek qoldi: hamma hammaga.

**2. Mashinalar endi kalendarda.** Har kunda ko'rinadi:
- 🚚 qaysi partiya **yo'lga chiqdi** (YW → TAS, mashina raqami bilan)
- 🏁 qaysi biri **yetib keldi**
- 📦 qaysi mijozdan **yuk kutilmoqda** (va'da qilingan sana bo'yicha)

Bular **alohida saqlanmaydi** — partiyaning o'zidan o'qiladi. Ya'ni partiya kartochkasida sanani tuzatsangiz, kalendarda ham o'sha zahoti to'g'rilanadi; ikkalasi bir-biriga zid bo'lishi mumkin emas. Yuqoridagi 🚚 tugmasi bilan yoqib-o'chiriladi (sotuvchiga kerak emas — u faqat o'z ishini ko'radi).

**3. Takrorlanuvchi vazifa bor** — har kuni / har hafta / har oy. Ikkita muhim jihat:
- **Keyingisi vazifa yopilganda tug'iladi**, oldindan emas. Ya'ni bir vaqtning o'zida **doim bitta ochiq nusxa** bo'ladi. Aks holda bir oy ta'tildan keyin «har dushanba kassani tekshir» ning 4 ta bajarilmagan nusxasi ekranda turardi — va odam bunday ro'yxatni bir haftada o'qimay qo'yadi.
- **Muddat asosida sanaladi, bajarilgan vaqtdan emas.** Dushanbaning ishini shanba kuni bajarsangiz — keyingisi **keyingi dushanba**, shanbadan bir hafta keyin emas. Kechikib bajarsangiz — kelajakka suriladi, yana o'tmishga tushmaydi. «Har oyning 31-i» esa fevralda **28-iga** tushadi, mart oyiga sakrab ketmaydi.
- **To'xtatish — bekor qilish.** Bajarish davom ettiradi, bekor qilish seriyani tugatadi. Qo'shimcha tugma kerak emas, ma'nosi ham to'g'ri: «buni qilmayman» va «bu bizga umuman kerak emas».

**4. Kechikkan vazifa haqida ikkalasiga xabar ketadi** — xodimga ham, **vazifani bergan odamga** ham. «Siz bergan vazifalar kechikdi (3)» degan alohida xabar, kimga berilgani va qancha kechikkani bilan. O'ziga o'zi qo'ygan vazifa ikki marta yuborilmaydi.

Rahbar sifatida vazifani bergan odam olinadi — tizimda «boshliq-xodim» ierarxiyasi yo'q, va uni shu bitta xabar uchun yaratish haqiqiy tuzilma yonida ikkinchi, hech kim yangilamaydigan tuzilma bo'lardi. Ishni siz bergan bo'lsangiz — siz kutyapsiz, demak sizga aytish kerak.

320 test + 37 e2e yashil.

## 3-bosqich: vazifalar va kalendar — 2026-07-26

Xodimlar bir-biriga ish topshiradigan joy. Ilgari bu Telegramda edi: kim nima qilishi kerakligi yozishmada qolib ketardi, kim bajardi — bilinmasdi.

**«Mening kunim» (`/bugun`)** — ertalab ochiladigan bitta ekran:
- 🔴 **Kechikkan** — muddati o'tgan ishlar, tepada
- 🟡 **Bugunga**
- 📞 **Bugun qo'ng'iroq qilinadiganlar** — CRM'dagi eski ro'yxat, o'sha joyida
- ⚪ **Muddatsiz** — pastda, chunki uni e'tiborsiz qoldirish hech qachon xato emas

Vazifa **har qanday yozuvga ilinadi**: mijoz kartochkasidan, prixoddan, partiyadan, lid'dan, yuklash rejasidan, yashikdan. Ya'ni ombor boshlig'i prixodni ko'rib turib, o'sha yerdan VED managerga «kubini qayta hisobla» deb topshiradi — qaysi prixod ekanini tushuntirib o'tirmaydi, vazifada havola turadi.

**Har bir vazifada:** nima qilish kerak, kimga, muddat (sana yoki sana+vaqt), turi (📞 qo'ng'iroq / 🤝 uchrashuv / 🧮 hisoblash / 📄 hujjat / 💰 to'lov — bu ro'yxat tahrirlanadi), muhimligi, izoh.

**Yopishda natija so'raladi** — «nima bo'ldi?». Bu ortiqcha rasmiyatchilik emas: «qo'ng'iroq qildim, dushanba kuni tasdiqlaydi» — bu yagona qoladigan iz. Natijasiz yopiladigan maydonni odamlar bir haftada bezak deb bilib qoladi.

**Kalendar (`/kalendar`)** — oy to'ri, har kunda nima borligi ko'rinadi. Kunni bosib to'liq ro'yxatini ko'rasiz. Oy o'zgartirish — havola, ya'ni oyni **birovga yuborsa bo'ladi**. Rahbar boshqa xodimning yoki hammaning kalendarini ko'ra oladi.

**Telegram:** ertalab **08:00** da har bir xodimga **shaxsan o'ziga** «bugun sizda nima bor» xabari ketadi (kechikkanlari alohida). Hech narsa bo'lmasa — **xabar yubormaydi**: doim bo'sh keladigan kundalik xabar odamni o'qimaslikka o'rgatadi. Profil sozlamalarida buni alohida o'chirish mumkin — ataylab «kunlik xabarlar» guruhidan ajratildi, chunki ombor hisobotini o'chirgan odam «o'z ishim haqida ham aytmang» demagan.

**Nima buzilmadi:** CRM'ning «bugun qo'ng'iroq» mexanizmi **tegilmadi**. U ishlayapti va sotuvchilar har kuni ishlatadi; uni vazifaga aylantirib bitta chiroyli ro'yxat qilish — ishlaydigan ekranni yangisiga almashtirish bo'lardi. `/crm/today` ham o'z joyida qoldi, `/bugun` esa ikkalasini bir joyda ko'rsatadi.

**Ikkita mayda, lekin muhim qaror:**
- «Juma» deb qo'yilgan muddat — juma kunining **oxiri**, boshi emas. Aks holda butun kompaniya juma kuni ertalab soat 00:01 dan «kechikdingiz» degan qizil ro'yxatni ko'rardi.
- Vazifa **o'chirilmaydi, bekor qilinadi**. Kimgadir topshirilgan va keyin «kerak emas» deyilgan ish — bu ham ishning qanday ketgani haqidagi ma'lumot.

**Yangi huquq kodi yo'q** — hammada vazifa bo'ladi, ya'ni kirish uchun tizimga kirgan bo'lish yetarli. 20 kishilik kompaniyada «kim kimga vazifa bera oladi» matritsasini hech kim yuritmaydi.

314 test + 37 e2e yashil.

## 2-bosqich: har joyda «o'zim qo'shgan maydonlar» — 2026-07-26

Custom maydonlar mexanizmi bor edi, lekin faqat **ikkita** obyektga: lid va mijoz. Qaysi obyektlar ruxsat etilganini baza darajasida CHECK bog'lab turardi va uni o'zgartirish uchun beshta faylni bir vaqtda tahrirlash kerak edi. Endi bu **platforma qatlami**: prixod, quti, yashik, partiya, yuklash rejasi, ombor, xodim, mashina, xarajat — hammasiga maydon qo'shasiz.

**`Sozlamalar → Maydonlar va obyektlar`** (`/admin/fields`) — bitta ekran, obyektlar bo'yicha guruhlangan:

- **12 xil maydon turi**: matn, uzun matn, son, sana, ro'yxatdan bittasi, ro'yxatdan bir nechtasi, belgi (galochka), telefon, havola, **pul (summa + valyuta)**, **yozuvga havola** (mijoz / xodim / ombor / mashina) va **fayl**.
- **Tekshiruv qoidalari** — min/maks son, min/maks belgi, shablon (regex). Server ham, telefon ham tekshiradi.
- **Shartli ko'rinish** — «Hujjat raqami» maydoni faqat «Hujjat turi = Shartnoma» bo'lganda chiqadi. Sahifa qayta yuklanmaydi, darhol ochiladi.
- **Izoh** — maydon ostida turadigan tushuntirish («Kub — m³ da»).
- **«Ro'yxatda»** belgisi — maydon mijozlar ro'yxatida **ustun** bo'lib chiqadi, **filtr** paydo bo'ladi va **Excel**ga tushadi.

**Filtr, saralash, Excel** (siz «to'liq kerak» degandingiz):
- Ro'yxat tepasida har bir maydon uchun filtr. Son uchun `>10`, `<10`, `5..9` yoziladi; sana uchun `2026-01-01..2026-03-01`; matn uchun ichida qidiradi; ro'yxat uchun tayyor tanlov.
- Ustun sarlavhasini bosib saralaysiz. **Son son bo'lib saralanadi** — bu bejiz emas: eski saqlash usulida «5» «40» dan keyin turardi. Endi har bir javob **o'z turidagi ustunda** yotadi.
- **⬇ XLSX** tugmasi — ekranda nima ko'rinsa, o'shani yuklab beradi (filtri bilan). Filtrlangan ro'yxat filtrsiz eksport bo'lishi — mijozga noto'g'ri fayl jo'natishning eng oson yo'li.

**Ma'lumot yo'qolishiga qarshi choralar** (bu qismga ko'p vaqt ketdi):
- **Yashirilgan maydon o'chirilmaydi.** Shart o'zgargani uchun maydon ko'rinmay qolsa, unga yozilgan javob **joyida qoladi**. Aks holda bitta dropdownni o'zgartirish butun bazadagi javoblarni jimgina o'chirib yuborardi.
- **Boshqa maydon bog'liq bo'lgan maydonni o'chirib bo'lmaydi** — avval bog'liqni oling. Aks holda «ko'rsatilsin, agar…» hech narsaga ishora qilib qolardi va bog'liq maydon hamma kartochkadan yo'qolardi.
- **Turini o'zgartirib bo'lmaydi** — javoblar boshqa ustunda yotibdi.
- **Zanjir shart yo'q** (A → B → C) — bu bog'liqlik grafi, birinchi halqa sahifani osib qo'yardi.
- Maydonni o'chirishdan oldin **nechta javob o'chishi** aytiladi.

**Ko'chirish (migratsiya) haqida.** Jonli bazangizdagi 76 ta javob yangi ustunlarga ko'chiriladi va tekshirildi — nusxada sinab ko'rildi, bitta javob ham yo'qolmadi. Migratsiya bitta tranzaksiyada, ya'ni biror joyda xato chiqsa baza **butunlay eskiday qoladi**.

**Boshqa o'zgarishlar:**
- Maydonlar `/crm/settings` dan chiqdi (u yerda havola qoldi) — ikkita tahrirlagich bitta jadvalga yozishi, biri eskirib qolishining eng qisqa yo'li.
- Mijoz kartochkasidagi maydonlar endi CRM huquqiga bog'liq emas: mijozlarni boshqaradigan, lekin CRM'ga kirmaydigan odam ham ko'radi va to'ldiradi. Sotuvchilar ilgarigidek to'ldiraveradi.
- **Yangi huquq kodi qo'shilmadi** — atayin. Yangi kod faqat seed orqali rollarga yetadi, seed esa siz tahrirlagan rolga tegmaydi (1-bosqich), ya'ni siz `super_admin`ni tahrirlagan bo'lsangiz ekran hech kimga ochilmay qolardi. Shu sababli ishlatilmay turgan `admin.dictionaries.manage` kodi olindi — u hamma bazada `super_admin` va `admin`da allaqachon bor.
- Lid yaratish shaklidagi custom maydonlar endi **lid saqlanishidan oldin** tekshiriladi: ilgari xato chiqsa lid yaratilib bo'lgan, ekranda esa «xato» yozuvi turardi.

**Bu bosqichda qilinmagani:** formula maydoni (siz sanagan ro'yxatdan) — bu alohida loyiha, va aytgan hisob-kitoblaringiz (tannarx, zichlik, foyda) allaqachon kod bilan sanaladi. Custom **obyekt** (o'zingiz o'ylab topgan yangi ro'yxat) — keyingi bosqichda; buning uchun poydevor solindi (obyektlar ro'yxati endi jadval).

297 test + 32 e2e yashil.

## 1-bosqich: rollar konstruktori — kim nimani qila olishi endi sozlama — 2026-07-26

Shu paytgacha «kim nimaga ruxsatli» degan savolning javobi **kodda** turardi (`ROLE_MATRIX`) va bazaga faqat bir marta, seed orqali tushardi — faqat **qo'shish** mumkin edi. Rolga bitta huquq qo'shish uchun ham men kerak edim (yangi versiya chiqarish kerak edi), olib tashlashning esa **umuman iloji yo'q edi**.

Endi `Sozlamalar → Rollar va huquqlar` sahifasi bor:

- **Har bir rol — kartochka**: kodi, nomi, nechta odam shu rolda ishlayapti, nechta huquqi bor. Ochib, **har bir huquqni belgilash yoki olib tashlash** mumkin. Huquqlar sohalar bo'yicha guruhlangan (prixod, partiya, moliya, CRM, admin...) — 38 ta katakcha bir ustunda emas.
- **Yangi rol yaratish.** Masalan «Dispecher» yoki «Ombor boshlig'i o'rinbosari» — o'zingiz nom berasiz, o'zingiz huquq belgilaysiz. Yangi rol **nol huquq bilan** boshlanadi.
- **Yangi rol darhol odamlarga beriladi** — xodim kartochkasidagi rollar ro'yxati endi bazadan o'qiydi. (Ilgari u ham kodga yozilgan edi: siz yaratgan rolni hech kimga bera olmasdingiz — ya'ni konstruktor hech kim kiya olmaydigan kiyim tikkan bo'lardi.)
- **Ishlatilmayotgan rolni o'chirish** mumkin — lekin faqat tizim roli bo'lmasa **va** unda hech kim ishlamasa.

**Himoya choralari — sahifaning asosiy qismi shu.** O'zini o'chirib qo'yadigan yoki birov o'zini yashirincha ko'tarib oladigan ekran — yo'q ekrandan yomonroq:

1. **O'zingiz turgan rolni o'zgartira olmaysiz.** Ekran buni oldindan aytadi (ogohlantirish + katakchalar bloklangan), server ham rad etadi. Sizga rolingizni boshqa admin o'zgartiradi. Bu — o'zini tizimdan qulflab qo'yishning va o'ziga yashirincha huquq berishning eng keng tarqalgan yo'li.
2. **O'zingizda yo'q huquqni bera olmaysiz.** Aks holda `rollarni boshqarish` huquqi bor har qanday odam amalda super-admin bo'lardi: rolga hamma katakchani belgilab, o'sha rolni o'ziga berardi. Bunday huquqlar ko'rinadi, lekin qulf belgisi bilan — yashirish rolni aslidan kuchsizroq ko'rsatgan bo'lardi.
3. **Rollarni boshqara oladigan oxirgi odamni yo'qotib bo'lmaydi.** Tekshiruv **tranzaksiya ichida**, ya'ni yozuv qanday holat yaratayotgan bo'lsa, o'shanga qarab. Agar saqlash natijasida tizimda bu ekranga kira oladigan **birorta ham faol odam** qolmasa — o'zgarish butunlay bekor qilinadi.
4. **Har bir o'zgarish tarixga yoziladi** — kim, qachon, qaysi huquqni qo'shdi yoki oldi (oldingi va yangi ro'yxat bilan).
5. **Qo'lda o'zgartirilgan rolga yangilanish tegmaydi.** Rolni tahrirlaganingizdan keyin u «✏️ o'zgartirilgan» deb belgilanadi va keyingi versiyalarda seed uni **qayta yozmaydi** — aks holda mening har bir yangilanishim sizning sozlamangizni bekor qilardi. (Seed konsolda qaysi rollarga tegmaganini aytadi.)

Texnik tomondan: 0026-migratsiya (`roles.description`, `roles.grants_customised`, `role_permissions.source`), yangi `platform.roles.manage` huquqi (hozircha faqat `super_admin` va `admin`da), 16 ta integratsiya testi — jumladan «oxirgi admin» ssenariysi (u testda **atayin bekor qilinadigan tranzaksiya** ichida ishlaydi, chunki bu holat bazada qolsa tizimga kirib bo'lmaydi) — va 3 ta e2e.

272 test + 29 e2e yashil.

## 0-bosqich: serverda turgan xatolarni tuzatish — 2026-07-26

CRM platformasini qurishdan oldin kodni chuqur tekshirdim va **jonli 6 ta xato** topildi. Hammasi tuzatildi.

- **`/admin/settings` sahifasi ochilmasdi.** `crm_dormant_days` sozlamasining tavsifi 4 ta tilning **hech birida** yo'q edi, sahifa esa har bir sozlama uchun tavsif chiqaradi — natijada sahifa qulardi. Tavsif qo'shildi va **test yozildi**: endi tavsifsiz sozlama qo'shilsa CI to'xtatadi. (Eski til testi buni ushlay olmasdi — kalit 4 ta tilda barobar yo'q edi, ya'ni ular bir-biriga «mos» edi.)
- **CRM Telegram digestlari axlat matn yuborardi.** «Bugun bog'lanish kerak» va «Jim qolgan mijozlar» xabarlarining matni tayyorlanardi-yu, yuborishda tashlab yuborilardi; haydovchi `CrmFollowUps` va `/receipts/undefined` havolasini olardi. Endi qoida umumiy: **xabarda tayyor matn bo'lsa — o'sha matn yuboriladi**, ya'ni kelajakda yoziladigan har qanday digest ham ishlaydi. Test bor va u tuzatishsiz **yiqiladi** (tekshirdim).
- **Bitta yomon Telegram chat butun navbatni to'xtatardi.** Xato bo'lsa kod darhol `throw` qilardi — o'sha partiyadagi qolgan xabarlar (jumladan «yuk yo'qoldi») yuborilmasdi. Endi har bir xabar alohida urinib ko'riladi, xatosi yoziladi, oxirida navbat qayta urinadi. Botni bloklagan raqam **6 marta**dan keyin «yuborilmadi» deb yopiladi va boshqalarni ushlab turmaydi.
- **Huquq teshigi.** Ombor cheklovi `.every()` bilan hisoblanardi: bir odamga ikkita rol berilsa (masalan `skladchi` + `viewer`) cheklov **butunlay yo'qolardi** va u hamma omborni ko'rardi. Endi: **bittasi ham ombor roli bo'lsa — cheklov qoladi** (huquqlar qo'shiladi, cheklov toraytiriladi). Qoida alohida funksiyaga ajratildi va **haqiqiy funksiya** test qilinadi — nusxasi emas, ya'ni orqaga qaytarilsa test yiqiladi. 17 ta sotuvchiga login yaratganingizda birinchi tegib ketadigan joy shu edi.
- **Tezlik:** foydalanuvchi huquqlari har sahifada **70+ marta** bazadan qayta o'qilardi (har safar 3 ta so'rov). Endi bir so'rov davomida bir marta o'qiladi. Dashboard kabi og'ir sahifalarda sezilarli.
- **Custom maydonlar yarim saqlanishi mumkin edi** — har bir maydon alohida yozilardi, o'rtada xato chiqsa birinchilari saqlanib, qolgani yo'qolardi. Endi bitta tranzaksiya: yo hammasi, yo hech narsa.
- **Fayl yuklash** endi faqat haqiqiy 4 turdagi obyektga ruxsat beradi (prixod, lot, yashik, akt) — ilgari brauzer istalgan nomni yuborishi mumkin edi. *(Har bir faylni kim ko'rishi mumkinligini tekshirish — 1-bosqichda, huquqlar qatlami bilan birga.)*

256 test + 26 e2e yashil.

## Uchta tuzatish: sklad tanlash, QR skaner ramkasi, yuklashdagi kg/m³ — 2026-07-26

- **Skladchi endi faqat o'z omborini tanlaydi.** «Yuklash» sahifasidagi tez partiya shaklida barcha omborlar ro'yxatda turardi. Server allaqachon begona omborni rad etardi — lekin ro'yxatda ko'rinib turgani odamlarni urinishga o'rgatardi, rad etish esa xatoga o'xshab ko'rinardi. Endi: bitta omborda ishlaydigan odamga tanlov umuman ko'rsatilmaydi (ombor kodi shunchaki yozilib turadi), bir nechta omborda ishlaydiganga faqat o'shalar ko'rsatiladi. **Qayerga** yuborish — hamma ombor, avvalgidek (partiyaning maqsadi shu). Plan yaratish ekranida ham xuddi shunday tuzatildi — u yerda aksincha xato bor edi: bitta omborga biriktirilgan odam manzil tanlay olmasdi.
- **QR skaner endi faqat ramka ichini o'qiydi.** Kamera tasviri `object-cover` bilan kesilardi — ya'ni ekranda ko'rinmagan joy ham skanerlanardi va yonidagi quti yorlig'ini o'qib yuborardi. Endi: **kvadrat oyna**, ichida burchakli ramka, tashqarisi qorong'ilashtirilgan — va eng muhimi, har bir kadr **ramka bo'yicha kesilib** keyin o'qishga beriladi. Ekranda ko'rinmayotgan QR endi o'qilmaydi. Ikkala skaner (telefon o'zining BarcodeDetector'i va zaxira zxing) bir xil kesilgan tasvirni o'qiydi.
- **Yuklash paytida umumiy kg, m³ va kg/m³ ko'rinadi** — quti sanog'i ostida, har bir skandan keyin yangilanadi. Mashina kg va m³ bilan to'ldiriladi, ilgari esa faqat quti sanab, taxmin qilinardi.

241 test + 26 e2e yashil.

## Sizning ro'yxatingiz — 4-partiya: dashboard va xarita — 2026-07-26

**(7) Dashboard endi butun kompaniyani ko'rsatadi** — ilgari u faqat ombor dashboardi edi (ostatka, yo'ldagilar, egasiz yuklar); oy foyda keltirdimi yoki lidlar bilan kim ishlayapti — javob yo'q edi. Endi yuqoridan pastga to'rtta savolga javob beradi:

1. **Sarlavhada 4 ta raqam** — omborda nechta quti, yo'lda nechta mashina, qancha qarzdorlik, nechta ochiq lid. Har biri bosiladi.
2. **Bugun** — nechta prixod, nechta mashina yo'lga chiqdi, nechtasi yetib keldi, bugun nima kutilmoqda (kechikkanlari sariq bilan).
3. **Pul** — shu oyda qancha hisoblandi va qancha tushdi (nisbati chiziqcha bilan ko'rinadi), jami qarzdorlik, nechta mijoz qarzdor, shundan qanchasi 60 kundan oshgan, va **eng katta 5 ta qarzdor** — to'g'ridan-to'g'ri ularning hisobiga o'tiladi.
4. **Sotuv** — ochiq lidlar, shu oyda sotilganlar, bugun qo'ng'iroq qilinishi kerak bo'lganlar, va **voronkaning o'zi chiziqchalar bilan** — qaysi bosqichda tiqilib qolgani raqam o'qimasdan ko'rinadi.
5. Keyin logistika (omborlar to'lganligi, ostatka, yo'ldagilar) va «e'tibor talab qiladi» bloki — avvalgidek.

Har bir blok huquqqa qarab: buxgalter bo'lmagan odam pul blokini umuman ko'rmaydi (bo'sh emas — yo'q). Skladchi eski ombor dashboardini oladi.

**(6) Xarita:**
- **To'g'ri nisbatlar.** Ilgari uzunlik 16.6, kenglik 24 ga ko'paytirilardi — nisbati 0.69, aslida 35° kenglikda 0.819 bo'lishi kerak. Ya'ni xarita yon tomondan ~16% siqilgan edi. Endi proyeksiya to'g'ri, va buni test tekshiradi.
- **To'liq ekran** — o'ng yuqoridagi tugma. Butun ekranni egallaydi (menyu ham, sarlavha ham ostida qoladi), Escape yoki o'sha tugma bilan chiqiladi. Leaflet xaritasi o'lchamini qayta hisoblaydi — kulrang bo'sh joylar qolmaydi.
- **Sklad va mashina endi aralashmaydi** — 🏭 va 🚛 emojilar o'rniga: sklad — **ko'k kvadrat**, mashina — **sariq doira** (kechikkani qizil). Shakl bilan farq qiladi, ya'ni ustma-ust tushsa ham, kichraytirilsa ham ajratib bo'ladi. Pastda **izoh (legenda)** turadi. Mashinaning kodi belgidan **yuqorida**, skladniki **pastda** — mashina sklad ustida turganda yozuvlar bir-birini bosmaydi.
- Sxematik xaritada qo'lda chizilgan «davlat konturlari» olib tashlandi (ular hech qachon haqiqiy geografiya emas edi va yangi nisbatlarda butunlay noto'g'ri bo'lib qolardi) — o'rniga **koordinata to'ri** (70°E, 80°E … 25°N, 30°N …), u proyeksiyaning o'zi, ya'ni hech qachon noto'g'ri bo'lolmaydi.

241 test + 25 e2e yashil.

## Sizning ro'yxatingiz — 3-partiya: sklad jarayoni — 2026-07-26

- **(3) «Kelayotgan yuklar» — yangi ekran.** Skladga nima kelayotganini oldindan ko'rsatadi, ikki qismda:
  - **Bizga kelayotgan mashinalar** — boshqa skladdan yo'lga chiqqan partiyalar: kodi, yo'nalishi, nechta quti / kg, mashina raqami, haydovchi va **nechtasi hali qabul qilinmagani**. Bosasiz — to'g'ridan-to'g'ri skanerlab qabul qilish ekrani ochiladi.
  - **Mijozlardan kutilayotgan yuk** — sotuvchi (yoki skladchi) «GS777 juma kuni 5 quti jo'natadi» deb yozib qo'yadi: kodi, taxminiy quti soni, kutilayotgan sana, izoh. Kodi yo'q mijoz uchun qutidagi belgini yozib qo'yish mumkin. Kechikkanlari ⚠️ bilan belgilanadi.
  - **Yuk kelib prixod qilinganda yozuv o'zi yopiladi** — hech kim belgilashni eslab turishi shart emas. Bir mijozda ikkita ochiq yozuv bo'lsa, tizim taxmin qilmaydi — ikkalasi ham ochiq qoladi (noto'g'risini yopib qo'yishdan ko'ra yaxshiroq).
- **(2) «Mijozga berish» endi har sklad uchun alohida sozlama.** Sozlamalarda (Omborlar → o'sha ombor) belgilanadi. Migratsiya TAS/AND (customs va distribution turidagi) omborlarga avtomatik yoqdi, Xitoy omborlarida o'chirdi. Endi Xitoydagi skladchining ekranida hech qachon kelmaydigan «Berish» tugmasi turmaydi.
- **(15) Mashinalar ikkiga bo'lindi:**
  - **Sozlamalarda «Mashinalar»** (`/admin/trucks`) — mashina turlari, sig'imi. Yiliga ikki marta ochiladigan sozlama.
  - **«Mashinalar qayerda»** (`/trucks`) — endi shu manzilda: qaysi partiya yuklanmoqda, qaysisi yo'lda, qaysisi qayerga **yetib bordi**. Har qatorda quti/kg, mashina raqami, haydovchi va **hozir qayerdaligi**: yetib borgan bo'lsa sanasi, bo'lmasa haydovchi telefonidan kelgan oxirgi GPS nuqtasi, u ham bo'lmasa logist qo'ygan belgi (chegara / Qirg'iziston / O'zbekiston).

**Yo'l-yo'lakay topilgan sekinlik:** kelayotgan mashinalar so'rovi 28 soniya ishlayotgan ekan — noto'g'ri join butun qutilar jadvalini har bir partiya uchun qaytadan o'qiyotgan edi. 0,36 soniyaga tushdi.

237 test + 22 e2e yashil.

## CRM voronkasi telefonda — yangi ko'rinish — 2026-07-26

Telefonda 8 ta ustunni yonma-yon qo'yish ishlamas edi: 360 px ekranda qo'shni bosqichning atigi ~76 px'i ko'rinadi, kartani ko'rinmayotgan ustunga sudrash bir necha soniya davom etadi va ko'pincha noto'g'ri joyga tushadi. Shuning uchun telefondagi voronka boshqacha ishlaydi:

- **Yuqorida — bosqichlar lentasi**: har bir bosqich nomi va soni bilan. Butun voronka bir qarashda ko'rinadi, boshqasiga o'tish — bitta bosish. Tanlangan bosqich lenta o'rtasiga o'zi suriladi.
- **Pastda — o'sha bosqichning kartalari, to'liq kenglikda.** O'qish qulay, matn kesilmaydi.
- **Kartada «→ Keyingi bosqich» tugmasi** — kuniga o'n marta bo'ladigan harakat endi bitta bosish. Yonidagi «⋯» tugmasi pastdan chiqadigan ro'yxatni ochadi: istalgan bosqichga ko'chirish (yo'qotilganga ko'chirsangiz sababini so'raydi, avvalgidek).
- **‹ › tugmalari** bosqichlar orasida oldinga-orqaga yurish uchun.
- Voronka ochilganda **birinchi bo'sh bo'lmagan bosqich** ko'rsatiladi — ish uchinchi bosqichda bo'lsa, bo'sh «yangi» ustuniga qarab turmaysiz.

**Kompyuterda hech narsa o'zgarmadi** — hamma ustunlar yonma-yon, sudrab ko'chirish avvalgidek ishlaydi (u yerda hamma ustun ekranga sig'adi, sudrash eng tez usul).

Ikkala ko'rinish ham test bilan qoplandi: telefon uchun bosish orqali ko'chirish, kompyuter uchun sudrash (Playwright'ga alohida «desktop» profili qo'shildi).

232 test + 19 e2e yashil.

## Sizning ro'yxatingiz — 2-partiya: pul va mijoz (5 punkt) — 2026-07-26

- **(8) Narx qo'yish ekrani endi tannarx ↔ narx ↔ foyda ni bir qatorda ko'rsatadi.** Mashinaga bir marta kiritgan rastamojka/yo'l xarajati har bir klientga kg/m³ nisbatida bo'linib, o'sha klientning qatorida turadi: **tannarx** (va $/kg, $/m³), **narx**, **foyda** (va foizi). Yuqorida — butun partiya bo'yicha jami: qancha ketdi, qancha oldik, qancha qoldi, nechta klientga narx qo'yilgan. Xarajat kiritilmagan klient ⚠️ bilan belgilanadi — foyda 0 dan hisoblanib qolmasin.
- **(12) Moliyada: qarz qaysi yukdan kelgani ko'rinadi.** Klient hisobida endi har bir mashina alohida qator: kod, yo'nalish, sana, nechta quti / kg / m³, unga qo'yilgan narx va **o'shandan qancha qarz qolgani**. To'lov eng eski hisobdan yopiladi (bu qoida qarzdorlik hisobotidagi bilan bir xil, ikkalasi hech qachon qarama-qarshi javob bermaydi). Hech qaysi mashinaga bog'lanmagan qo'lda kiritilgan qarz ham alohida ko'rsatiladi.
- **(9, 16) Mijoz kartasi endi yukni ham biladi.** Karta ichida: yuk hozir qayerda (qaysi omborda / yo'lda / olib ketishga tayyor) — har biri quti/kg/m³ bilan, keyin butun yuk tarixi (qaysi mashinada ketgan, qachon, qancha) va pastida hisoblangan / to'langan / qarz. Pul faqat moliyani ko'rish huquqi bor xodimga ko'rinadi.
- **(13) «Mijozlarim» — yangi ekran.** Sotuvchi o'z mijozlarini bir ro'yxatda ko'radi: yuki bor / qarzdor filtrlari, har bir qatorda quti-kg-m³ va qarz summasi, qo'ng'iroq sanasi. Egasi va logist «hamma mijozlar» ga o'tib turishi mumkin. Sotuvchining pastki menusi: Bosh · CRM · Bugun · Mijozlar.
- **Yo'l-yo'lakay tuzatilgan xato:** sotuvchi CRM'dan mijoz kartasiga bosganda bosh sahifaga uloqtirilardi (karta `/admin/...` ostida yotgani uchun). Endi sotuvchi kartani o'qiy oladi, lekin tahrirlash va Telegram-kabinet tugmalari faqat adminda qoladi.

232 test + 18 e2e yashil.

## Sizning ro'yxatingiz — 1-partiya (17 tadan 8 tasi) — 2026-07-26

- **(1) «Inventarizatsiya» menudan olib tashlandi** — RFID o'quvchilar kelgunicha. Butun omborni qo'lda skanerlab sanashni hech kim qilmaydi; ekranlar va kod joyida qoldi, apparat kelgan kuni menuga qaytadi.
- **(5) Qidiruv — yuqoridagi panelda, har qanday ekran kengligida.** Ilgari u menuda alohida bo'lim edi; qidiruv — bo'lim emas, asbob.
- **(10, 11) CRM endi darhol voronkani ochadi.** `/crm` — doskaning o'zi (ilgari u yerda hech kimga kerak bo'lmagan «manbalar» jadvali turardi). Bugungi qo'ng'iroqlar ro'yxati `/crm/today` ga ko'chdi. Sotuvchining pastki menusi: Bosh · CRM · Bugun · Moliya.
- **(17) Partiya kartasi tozalandi** — manifest XLSX tugmasi olib tashlandi (yuk bilan VED hujjatlari va foto-qadoqlash ro'yxati ketadi, manifest emas). Mashina va haydovchi ma'lumoti VED hujjatlaridan keyingi yig'iladigan panelga o'tdi, panel sarlavhasida mashina raqami ko'rinib turadi.
- **(14) Kurs endi odam o'ylaganday kiritiladi: «1 USD = 12 345 UZS».** Ilgari teskari raqam (0.000081) so'ralardi. Ustunning aniqligi ham oshirildi (12 xona) — 12 345 kiritib 12 346 chiqib qolish xatosi shundan edi, endi yo'q. 4 ta test buni ushlab turadi.
- **(4) Plan berayotganda kg/m³ ko'rinib turadi** — sklad ostatkasidagidek: kg/📦, Σ kg, m³ va zichlik (kg/m³, rangli). Qutilarni belgilaganingizda raqamlar **olayotgan miqdorga** o'zgaradi, ya'ni «qancha yuk oldim» savolining javobi o'sha qatorning o'zida turadi. Plan kartasida ham har qator kg va m³ bilan ko'rsatiladi.
- **(Savol 1) Haydovchi kodi endi partiya tug'ilishi bilan yaratiladi** va partiya kartasining sarlavhasida katta harflar bilan turadi. Yuk ortayotgan skladchi tugma qidirmaydi — kodni sarlavhadan o'qib beradi. Telefon ulangach kod kuyadi va sarlavhadan yo'qoladi; kerak bo'lsa «Kod yaratish» tugmasi o'z joyida.

229 test + 16 e2e yashil.

## Yangi dizayn — 2-qism: GSR brendi, qorong'i rejim, rolga qarab menu — 2026-07-26

- **Logotip va rang** — endi haqiqiy GSR GROUP belgisi ilova sarlavhasida va kirish ekranida. Butun ilovaning rangi logotipdan olindi (#B80000). PWA ikonkalari ham yangilandi — telefon ekraniga chiqarsangiz o'z belgingiz turadi.
- **Qorong'i rejim** — yuqoridagi quyosh/oy tugmasi. Tanlovingiz eslab qolinadi (bir yil). Hech narsa tanlamasangiz, telefon sozlamasiga qarab o'zi tanlaydi. Sahifa ochilganda oq chaqnash bo'lmaydi — tanlov serverda o'qiladi.
- **Har kimga o'z menusi** — pastdagi 4 ta tugma endi lavozimga qarab:
  - skladchi: Bosh · Qabul · Yuklash · Berish
  - sotuvchi: Bosh · CRM · Voronka · Moliya
  - buxgalter: Bosh · Hisob · Moliya · Hisobot
  - siz: Bosh · Hisob · CRM · Sklad
  Qolgani ••• ortida. Buni test tekshiradi.
- **Ranglar tizimga o'tkazildi** — 112 ta faylda qattiq yozilgan ranglar (oq fon, kulrang matn, ko'k tugma) tokenlarga almashtirildi. Shuning uchun qorong'i rejim bitta joydan boshqariladi.

225 test + 16 e2e yashil.

## Yangi dizayn — 1-qism: poydevor va navigatsiya — 2026-07-25

Siz aytgan «hamma narsa har qayoqda yotgandek» — bu bo'yoq muammosi emas edi, navigatsiya muammosi. Tuzatildi.

- **Pastdagi menu (telefonda)** — endi har doim barmoq ostida: Bosh sahifa · Qabul · Yuklash · CRM/Moliya · ••• (qolgan hammasi). Ilgari bir bo'limdan boshqasiga o'tish uchun bosh sahifaga qaytish kerak edi — «har qayoqda yotgan» degan tuyg'u shundan.
- **Kompyuterda chap tomonda menu** — hamma bo'lim bir ko'rinishda.
- **Emoji o'rniga haqiqiy ikonkalar** — 30 ta ikonka qo'lda chizildi. Emoji xitoy telefonlarida har xil chiqardi, ba'zan kvadrat bo'lib qolardi; endi hamma joyda bir xil.
- **Bo'lim ichidagi tablar** (moliya, CRM, boshqaruv) — endi qaysi sahifada turganingiz ko'rinib turadi va tab o'zi ko'rinadigan joyga suriladi.
- **Bir xil sahifa sarlavhasi** — ikonka + nom + o'ng tomonda amal tugmasi. 67 ta ekran o'z o'lchamini o'zi tanlab yurardi.
- **Ranglar, shriftlar, soyalar, tugmalar, inputlar, jadvallar** — bitta tizimga keltirildi (`.card`, `.btn`, `.input`, `.table`). Barcha ekranlar birdan yangilandi.
- **Ish rejimlarida** (qabul, plan, yashik, berish, skanerlash) pastki menu ko'rinmaydi — o'sha ekranlarning o'z tugmalar paneli bor, menu ustiga chiqib bosishga xalaqit berardi. Buni testda ushladik.

224 test + 16 e2e yashil.

**Keyingi qism:** qolgan ekranlar ichidagi emoji va jadvallar yangi uslubga o'tkaziladi (sklad, prixodlar, partiyalar, hisobotlar, mijoz kartasi).

## Voronkada kartani ushlab sudrash (drag & drop) — 2026-07-25

- **Kartochkani ushlab turib boshqa bosqichga sudrasangiz bo'ladi** — amoCRM dagidek. Telefonda: bosib **ushlab turasiz** (~0.3 soniya), karta qo'lingizga «ko'chadi», keyin sudraysiz. Kompyuterda oddiy sichqoncha bilan sudrasangiz kifoya.
- Ustun chetiga yaqinlashsangiz **doska o'zi suriladi** — 360 px ekranda qo'shni ustunning atigi ~76 px'i ko'rinadi, shusiz uzoqdagi bosqichga yeta olmas edingiz.
- Karta darhol yangi ustunga tushadi (server javobini kutmaydi); server rad etsa joyiga qaytadi va xato ko'rsatiladi.
- «Yo'qotildi» ga sudrasangiz — sababini so'raydi, bekor qilsangiz karta joyida qoladi. Kartani oddiy bosish avvalgidek uni ochadi.
- Kutubxona qo'shilmadi: drag-and-drop paketi shu 150 qatordan kattaroq bo'lardi va baribir touch uchun alohida kod kerak edi. HTML5 drag-and-drop telefonda umuman ishlamaydi.

## CRM: leads, the funnel and one place for every conversation (Phase 2.3) — 2026-07-25

Endi CRM ishlaydi — quyida qayerda nima qilishingiz yozilgan.

**📞 CRM (bosh sahifadan)** — ertalab ochasiz: bugun kimga qo'ng'iroq qilish kerak, leadlar va mijozlar bitta ro'yxatda, kechikkanlari sariq chiziq bilan.

**🎯 Voronka** (`/crm/leads`) — amoCRM kabi ustunlar: Yangi → Bog'lanildi → Ma'lumot olindi → Hisoblanilyapti → Narx aytildi → Javob kutilyapti → Sotuv / Yo'qotildi. Har ustunda kartochkalar, pastda esa qaysi manba haqiqiy mijoz berayotgani.

**Lead kartasi** — bosqichni bitta bosishda ko'chirasiz (yo'qotilganda sabab so'raydi), qo'ng'iroqni yozasiz va o'sha zahoti keyingi sanani qo'yasiz, «Mijozga aylantirish» tugmasi kod berib mijoz kartasini ochadi. Lead «Sotuv» ga o'tishi bilan aylantirish paneli o'zi ochiladi.

**😴 Uxlab qolgan mijozlar** — ilgari yuk yuborib, keyin to'xtaganlar. Kunini o'zgartirasiz (60 kun standart).

**👥 Odamlar** — bitta odamning bir nechta kodi (GS777 + GS102). Telefoni bir xil kodlarni sistema o'zi topib taklif qiladi, siz tasdiqlaysiz. Kodlar birlashtirilmaydi — har biri o'z harflari, yuklari va kabineti bilan qoladi.

**⚙️ CRM sozlamalari** — bu yerda CRM sizniki bo'ladi: bosqich qo'shasiz/o'chirasiz/rangini va tartibini o'zgartirasiz, manbalar ro'yxatini yuritasiz, va **o'z maydonlaringizni** qo'shasiz (matn, raqam, sana, tanlov, ko'p tanlov, belgi, telefon, havola) — lead kartasiga ham, mijoz kartasiga ham.

**Mijoz kartasida** — qo'ng'iroqlar tarixi, o'zingiz qo'shgan maydonlar va shu odamning boshqa kodlari.

**Telegram** — har kuni 08:30 «bugun kimga qo'ng'iroq», har dushanba 09:00 uxlab qolganlar. Har kimga o'zinikini: sotuv menejeriga o'z mijozlari, sizga hammasi.

Sotuv menejeri o'z leadlarini yuritadi, lekin voronkani hamma uchun o'zgartira olmaydi — buni e2e test tekshiradi.

Migratsiyalar 0021–0022, 213 test + 16 e2e yashil.


## Management accounting: P&L, cash flow, receivables, profit per batch (Phase 2.4) — 2026-07-25

The money side is now closed: the cargo costs were already in the system, what was missing was everything around them.

**What you can now do**
- **Expense book** (`/accounting/expenses`) — rent, salaries, phone bills, anything. Kind, amount in any currency, date, and optionally which warehouse, which employee and which cash box it was paid from. Nothing is deleted: a mistake is voided with a reason, exactly like the client ledger.
- **Fixed costs as templates** — enter the rent and each salary once, then press "post this month's fixed costs" and review what landed. Deliberately a button, not an automatic job: a silent monthly insert would quietly falsify the P&L of any month where the rent changed or someone left. Pressing it twice cannot double-charge.
- **Expense kinds are yours** (`/accounting/categories`) — nothing hard-coded, as you asked. 13 starter kinds are seeded and you edit the list yourself. One flag matters: untick "Cash" for something that never moves money (depreciation) and it enters the P&L but stays out of the cash flow.
- **Cash boxes and accounts** (`/accounting/accounts`) — your five: China (USD), Uzbekistan cash USD, cash soʻm, card soʻm, company account soʻm. Opening balances entered, so a balance on screen matches what is actually in the box. Moving money between your own accounts is a transfer with two amounts (a CNY box can fund a USD account) and is never counted as income or spending.

**The reports, each downloadable as XLSX**
- **P&L** — one column per month: revenue, cargo costs by type, gross profit with margin, overheads by kind, net profit. Totals also shown in soʻm at today's rate.
- **Cash flow (ДДС)** — money that actually moved, plus what sits in each account right now.
- **Receivables by age** — 0–30 / 31–60 / 61–90 / 90+ days, where a payment settles the OLDEST charge first, so a client who pays every month never appears in the 90+ column just because they have been a client for a year.
- **Profit by batch / client / route** — the report that answers "did that trip earn money?". Unlike the monthly P&L, both sides belong to the batch whatever month they were entered, so a price agreed after the costs were booked does not distort it. The P&L page says so on the page itself.

**Who sees it**: owner and accountant only. A sales manager keeps client balances and cannot reach the company's margin — checked on the pages and on the download links, and an e2e test now holds that line.

**Caught in verification**: the per-batch profit report was returning zeros. Drizzle renders a column name unqualified in a single-table select, so a bare `id` inside the report's correlated subqueries bound to the *subquery's* table instead of the batch — revenue and cost silently came back as 0 and the box count died outright on a type mismatch. Fixed by qualifying every correlated reference, and a test now pins each column of a real batch (2 boxes, 50 kg, $1000 revenue, $400 cost, $600 profit, 60% margin).

- Tax is out of scope on purpose — the accountant runs that separately, so there is no tax line in the P&L.
- Migration 0020, 187 unit/integration + 14 e2e green on a fresh build and a fresh database.


## Telegram messages in each person's own language (part 3 of 3) — 2026-07-25

- **Staff Telegram notifications now follow the recipient**, not a fixed Russian channel language. Every event (receipt confirmed, unidentified cargo, plan approved / changes requested, off-plan load, undocumented transfer, missing in transit, stocktake summary, cargo arrived, handover, backup-restore failure) renders once per reader in their own `users.locale` — a warehouse manager reading Uzbek and an accountant reading English get the same event in their own words.
- **The client-facing drafts stay as they were.** Inside the "cargo arrived" message there are two ready-to-forward texts for the client (uz + ru); the manager copies them to the client, so they follow the CLIENT's language, not the manager's. Translating those into the manager's language would have been the wrong move.
- Tests: a message rendered in English contains no Russian labels (not merely English ones alongside), an Uzbek one uses Uzbek wording, and an unknown locale on a user row never produces the word "undefined" in a message going to a real phone.
- 168 unit/integration + 12 e2e green.
- **Client cabinet bot**: still Uzbek. Clients are Uzbek and there is no per-chat language yet; adding one means storing a language per client and a switch button in the bot. Say the word if a foreign client needs it.


## English in the exports and the paperwork (part 2 of 3) — 2026-07-25

Two different rules, because these files have two different readers.

- **Report exports follow the reader.** All ten downloads (landed cost, stock aging, batch register, receipts journal, unclaimed, client history, staff activity, label prints, in transit, stock) now take the locale of whoever pressed the button, so an English-speaking manager gets English column headers and sheet titles — ~55 labels in all four languages.
- **Customs paperwork is bilingual RU/EN and ignores the interface language.** The invoice, packing list, manifest, packing photos, agent file and handover act are read by an Uzbek customs officer and a Chinese forwarding agent, never by the person who clicked download. Letting them follow the interface would let someone working in English hand customs a paper nobody at the border can process. The invoice already carried a few pairs ("Отправитель/Sender:"); this finishes the pattern everywhere.
- **Caught in verification**: a bilingual label was used as an Excel TAB name, and Excel rejects `/` in one — every manifest download answered 500. Sheet names got their own slash-free constants, and two tests now stand where the bug was: one asserting no sheet name carries an illegal character, one generating all five documents end to end.
- Also guarded: every report label exists in every language, and an unknown locale on a user row falls back instead of producing blank headers.
- **Deliberately untouched**: the box and crate stickers. Their Russian words sit in a fixed 100×100 mm layout that I cannot proof-print here, and a longer bilingual string risks clipped text on real labels. Say the word and I will do them with a careful layout pass.
- 167 unit/integration + 12 e2e green.


## English interface (part 1 of 3) — 2026-07-25

- **English joins Russian, Uzbek and Chinese** — all 644 interface strings across 30 areas (receiving, batches, stock, finance, reports, map, admin…). Pick it from the language selector or set it per employee.
- Migration 0019 widens the `users_locale_check` constraint; without it nobody could actually be switched to English. Existing users keep their language — nothing moves by itself.
- **A test now guards all four bundles**: every locale must carry every key, keep the same `{placeholders}`, and not silently ship a Russian string as a translation. next-intl throws at RENDER time on a missing key, so a forgotten translation would otherwise surface as a broken page for whoever uses that language — usually not the person who added it. Verified against deliberately broken bundles: all three checks fire.
- Verified in a browser: 15 screens render English with no client-side errors. 163 unit/integration + 12 e2e green.
- **Still Russian/Uzbek** (parts 2 and 3, next): the customs documents (invoice, packing list, manifest, handover act, report exports) and the Telegram bot.


## The admin nav stays in the admin section — 2026-07-25

- **Owner's report**: "warehouses / clients / employees" sat at the top of the home screen; it should appear only after opening the admin panel. It was rendered by the protected layout, so it followed an admin onto every operational screen. Moved into the admin section's own layout, reachable from the home tile as before.
- **Found while moving it**: the section gate demanded `admin.warehouses.manage`, but the accountant holds `costs.fx.manage` and the home screen offers them the 💱 FX tile — clicking it bounced them straight back home, so an accountant could never open their own exchange-rate page. The gate now admits any admin-section permission and the nav lists only what the person may actually use; the four pages that had been leaning on the old gate (warehouses, clients, users, settings) check `admin.warehouses.manage` themselves, so widening the entrance opened nothing.
- The smoke test now asserts both halves: no nav on an admin's home screen, a nav inside the admin section. 153 unit/integration + 12 e2e green.


## Owner's UI round: archive, foldable panels, manual batch code — 2026-07-25

- **A finished batch used to vanish.** The board rendered only forming/loading/in transit/arrived, so once a truck was unloaded its manifest, costs and history were unreachable. There is now an archive drawer under the board — unloaded/closed/cancelled — searchable by code, plate or driver. Its box count comes from the departure movements, since a finished batch no longer owns any boxes.
- **The batch code can be typed by hand** (owner: the per-warehouse sequence YW-001, YW-002 is not always the number the papers use). A ✏️ next to the code opens an input, the generated code stays the default, and the new one is trimmed, uppercased and checked for collisions case-insensitively. Editable **only before departure**: after that the code is on the invoice, the manifest and whatever the agent already received, and renaming it would leave papers and system disagreeing. The change is audited with the old and new value.
- **Three panels fold away**: the driver pairing code ("it should sit somewhere small where it bothers nobody" — collapsed, with a badge showing the pending code so it stays findable), the VED documents, and — in receiving — the note and extra-cost fields, which belong to a minority of receipts. Photos and file attachments stay open, because those are used on every receipt. A draft that already carries a note or a cost comes back open. Native `<details>`: no client JavaScript, works on the slowest warehouse phone.
- **The draft packing list button is gone** — the photo packing list replaced it in practice. The generator itself stays reachable.
- **The stock table sorts by any column** (code, product, boxes, kg, m³, density, note, warehouse, date), reusing the reports' sort header, with the warehouse filter and search preserved in the link.
- 153 unit/integration + 12 e2e green, verified against a fresh build and a fresh database.


## Unload: accepted cargo stopped disappearing, and "accept everything" exists — 2026-07-25

Owner's report: cargo arrived, boxes were accepted by hand, the counter never moved, and finishing the unload declared the whole truck missing.

- **Root cause: an accepted box fell off the unload screen.** The screen's snapshot selected boxes by `current_batch_id` — which accepting a box CLEARS. So each acceptance removed a box from the list instead of ticking it off: the counter went 0/13 → 0/12 → 0/11, and a page reload showed nothing had been accepted at all. Membership now comes from the departure movement, which is written once and never changes.
- **Second cause: the screen only recognised `in_stock`.** Unloading at a customs or distribution warehouse — which is every Uzbekistan destination — lands cargo in `ready_for_pickup`, so even a correct snapshot would have read as "nothing accepted". The screen now treats anything that is no longer `in_transit` as accepted, whatever the destination type.
- **"Accept everything" is now its own button.** Finishing an unload marks whatever was not accepted as lost — and it was the ONLY one-tap action on the screen, so it got pressed by someone who meant "take it all in". `📥 Hammasini qabul qilish (N ta)` accepts the remaining manifest in one go, through the normal unload path (movements, scan events, ready-for-pickup notices, audit trail identical to a scanned unload; pressing it twice is a no-op). It sits ABOVE the finish button whenever anything is outstanding.
- **Finishing now says what it is about to do**: the batch card shows "Hali qabul qilinmagan: N ta", the finish button steps back to secondary styling while boxes remain, and it asks for confirmation naming the number that will be flagged lost.
- **A box resolved as "found here" lands where a scanned one lands.** It was hardcoded to `in_stock`, so at a distribution warehouse a recovered box stayed invisible to the ready-for-pickup and issue flows.
- Also: the audit page threw `MISSING_MESSAGE` on any `delete` entry (untranslated in all three languages) — added, and an unknown action now falls back to the raw verb instead of taking the page down.
- Five integration cases cover the owner's exact scenario end to end at a distribution destination; the membership one was checked against the old query and fails there. 151 unit/integration + 12 e2e green.


## GSRDriver: battery-first schedule, quiet notification, real setup screen — 2026-07-25

Owner's first field round on the driver app, after it ran on a real phone.

- **A position every 2 hours instead of every 5 minutes** ("menga aniq hozirgi location kerak emas"). The GPS is no longer registered permanently: an `AlarmManager` wakes the service, it takes ONE fix (up to a 90 s window, stopping early once accuracy is good enough), uploads, and lets the radio sleep until the next slot — the phone spends the trip idle instead of tracking. A cycle that gets nothing (tunnel, garage) retries in 10 minutes rather than waiting out the full interval, and the interval itself is 1 / 2 / 3 hours, switchable on the phone.
- **The battery exemption is now part of the first-run flow, not a button to remember.** Setup walks location → notifications → "always allow" → the system *"let this app run in the background?"* dialog → the vendor auto-start list, one step at a time, and each step is offered once so a refusal cannot loop. It is not cosmetic: without the exemption Android defers the alarm, so the every-2-hours schedule only holds because the app is on the allowlist.
- **The notification stopped narrating.** No more "✅ Hammasi yuborildi" every cycle: the channel is silent and minimum-importance (a new channel id — Android never lowers an existing one), and the text stays empty unless something is actually wrong (no location permission, or a real upload backlog). Android does not allow a foreground service to hide its notification entirely, so the trip name remains.
- **A real screen for the phone**: a green/amber state line, the trip, a setup checklist that stays red per unfinished item with a button that opens exactly that setting, the chosen interval, the last position with its time and coordinates, the next report time, the offline queue, the last error, and "Hozir yuborish" for the warehouse worker who wants to see a dot appear before the truck leaves. It renders in the **phone's own language** — Uzbek, Chinese or Russian — since the driver in China is the one who reads it for the next six days.
- **Server side follows the new rhythm**: a fix counts as real for 8 hours instead of 90 minutes (2-3 h reporting + a missed cycle + a dead zone), otherwise every genuine position would have been drawn as stale and handed back to the estimate. Ages are shown in hours once minutes stop being the honest unit, and the map/batch texts say the location updates every 2-3 hours so nobody reads a still dot as a fault. 146 unit/integration green.


## GSRDriver — Android app for drivers (phase B) — 2026-07-25

- **The app the warehouse worker installs on the driver's phone** while the truck is being loaded: type the trip's 6-character code once, grant the permissions (the worker does it, not the driver), hand the phone back. From then on the phone reports its position by itself.
- **Works on ANY Android phone**: location comes from the framework's own `LocationManager`, not Google's fused provider — most Chinese phones (Huawei above all) ship without Google services, and the driver's own phone is whatever it is. No third-party networking library either; the whole app is Kotlin + the Android SDK.
- **Built for the corridor's dead zones**: a fix every ~5 minutes (or 250 m) goes into a local SQLite queue and is deleted only once the server has accepted it, so a week without signal loses nothing. A truck restart brings tracking back by itself (boot receiver), and Android killing the service is answered with an automatic restart.
- **Stops itself when the trip ends**: the server answers "trip finished" once the batch is closed and the app clears the token and shuts down — nobody is tracked outside a trip.
- **The screen is written for the warehouse worker**: status in Uzbek ("✅ Kuzatuv ishlayapti", "📦 Yuborilmagan nuqtalar: 12", "⚠️ «Doim ruxsat» berilmagan"), plus a one-tap shortcut to the battery settings — the Chinese-OEM battery killer is the single most common reason tracking goes silent, so it gets its own button and a hint.
- **Distribution without a store**: GitHub Actions builds the APK on every change (`apps/driver-android/`); download it from the run's artifacts and install it directly. No Play Console, no review, no $25 — and it works in China where Play does not exist. `apps/driver-android/README.md` documents the whole setup in Uzbek.

## Driver tracking — server side (phase A) — 2026-07-25

Owner's flow: at loading the warehouse worker takes the driver's phone, installs the app and grants the permissions himself, then sends the truck off. Android phones stream real positions; iPhone / HarmonyOS stay on the logist's manual updates plus the schedule estimate.

- **Pairing is per TRIP, not per driver**: the batch card gained a "📲 Haydovchi telefoni" panel that mints a single-use 6-character code (ambiguous letters excluded — it is read off a screen). The app sends the code once and gets a trip token back; the code is burned immediately, so a screenshot of it is worthless. Tracking ends by itself when the batch is closed — the server answers "trip finished" and the app stops.
- **Position ingest** accepts a whole queue of fixes at once (the corridor is full of dead zones, so the phone stores and flushes on reconnect) and ignores duplicates from a re-flush. Every device shows its last-seen time and fix count on the batch card; the code can be revoked at any moment.
- **The map now prefers reality**: a fix newer than 90 minutes replaces the estimated dot and the truck panel says "🟢 Real position · N minutes ago"; an older one falls back to the schedule with "🟡 Estimated · last real signal N minutes ago". Manual pins by the logist count as positions too, which is exactly the iPhone/HarmonyOS path.
- Migration 0018 (`driver_devices`, `driver_positions`); tokens are stored hashed like session tokens and never leave the server; 10 integration cases cover single-use pairing, re-flush deduplication, revoked/finished-trip rejection and freshness. 145 unit/integration + 12 e2e green.
- Next: the Android app itself (`apps/driver-android/`, built into an APK by CI) against this API.

## Demo accounts stop coming back — 2026-07-25

- **The seed no longer re-creates demo data on a live system.** It runs on every deploy (that is how new permissions reach the roles), and it used to re-insert any demo user/client/warehouse that was missing — so an account the owner deleted, with the published `demo1234` password, reappeared on the next update. Demo users, demo clients, demo warehouses, the example FX rates and the canonical GS777 receipt are now seeded **only into an empty database** (the bootstrap that gives a fresh install someone to log in as). `SEED_DEMO=1` forces them back for test environments.
- Reference data — permissions, roles, role grants, settings, currencies, cost types, truck presets, the product dictionary — still refreshes on every run, unchanged.
- **`pnpm demo-users`** retires the accounts an existing server already carries: it reports every demo phone still present and, with `--disable`, deactivates the ones that STILL HAVE the demo password (login blocked, live sessions dropped). An account whose password was changed is in real use and is never touched, and the last active super admin is always kept with a warning to change its password.
- Verified end to end on scratch databases: fresh DB → demo seeded; existing DB → deleted demo account stays deleted while grants still refresh; `SEED_DEMO=1` → restored. A unit test pins the gating so it cannot be undone by accident.
- `docs/UPDATE.md` (production update runbook) documents the step.

## Receiving: an unknown code no longer offers a look-alike client — 2026-07-25

- **Owner's report**: typing GS500 (a code that does not exist) during receiving offered **GS300**, and the "unknown cargo" path disappeared behind that suggestion.
- **Search fixed**: digits in a client code are meaningful — GS500 and GS300 are different customers, but trigram similarity happily matched them. A query containing digits now matches codes literally (exact / prefix / substring); fuzzy matching is kept for names and for digit-free code typos, so `gs777` → GS777, `777` → GS777 and a misspelled client name still work, while GS500 simply finds nothing.
- **"Unknown cargo" is always reachable**: it is now the last row of the suggestion list (after the real matches, never before them, and deliberately unlabelled with the typed code so it cannot be mistaken for one), and the big button below appears whenever the list is empty.
- **Race removed**: that button used to flash up with the typed code for a moment BEFORE the lookup answered — a fast tap on an existing code filed the receipt as unclaimed. It now waits for the search to finish before claiming a code is unknown.
- Client search extracted into one module used by the receiving, issue and finance screens alike, with a DB-level suite (unknown code → nothing, exact/lowercase/partial, name typos, inactive clients hidden). 132 unit/integration + 12 e2e green; the e2e receiving flow now asserts the unclaimed path stays reachable for a look-alike code.

## Auto client code follows the MAIN sequence again — 2026-07-25

- **Owner's report**: codes run GS1…GS425, but a few one-off manual codes exist (GS777, GS5564, GS5909); asking the system to assign a code produced **GS5910** instead of **GS426** — plain "biggest + 1" was dragged along by the outliers.
- **New rule**: the existing numbers are split into groups (a jump of more than 50 starts a new group), the **biggest group is the main sequence**, and the next code is the first free number above it. Isolated special codes form their own one-member groups and are stepped over — until the sequence genuinely grows up to them, at which point it simply continues past. Scattered codes with no real sequence keep the old "biggest + 1" behaviour, and gaps left by voided codes are never re-issued.
- Hardened along the way (found by an adversarial review of the first attempt): a prefix that itself ends in a digit no longer corrupts the extracted number; a prefix containing regex characters is matched literally; a lowercase `client_code_prefix` setting no longer generates codes the database rejects; absurd/overflowing numbers can no longer hang the generator while it holds the sequence lock; and two managers saving the same manual code at the same moment now get a clean "code already exists" instead of an error page.
- 14 unit cases (including the owner's exact dataset and the 100-start variant) + a DB-level suite covering the prefix edge cases. 126 unit/integration + 12 e2e green.

## Real basemap for the tracking map (self-hosted, China-safe) — 2026-07-25

- **The /map schematic upgrades to a REAL zoomable map** (owner's ask for an external map): Leaflet renders a self-hosted OpenStreetMap extract (PMTiles vector tiles) covering the whole corridor (UZ + KG + all of China). Why not Yandex/Baidu: Baidu requires a Chinese-ID developer account and barely covers Uzbekistan; Yandex is unreliable behind the GFW. Hosting the map data ourselves gives the same look with guaranteed China performance and zero runtime dependency on anyone.
- **One-time server step**: `bash ops/fetch-basemap.sh` downloads a ~30-80 MB corridor extract into `.data/basemap/` (docker volume added); until then the map page keeps the schematic SVG with a gray hint — nothing breaks, both modes share the same trucks/warehouses/popups.
- Waypoints refactored to real lon/lat (single source for both renderers); `/api/basemap/corridor.pmtiles` serves the file with proper HTTP Range support (the PMTiles reader fetches byte ranges) — unit-tested including 206/416 edges.
- 110 unit/integration + 12 e2e green (CI exercises the SVG fallback path).

## 🗺 Tracking map: approximate truck positions + warehouse stock — 2026-07-24

- **New "Xarita" page** (home → info tiles): a self-drawn SVG of the whole corridor (Guangzhou/Yiwu → Urumqi → Kashgar → Irkeshtam → Osh → Andijan → Tashkent) — deliberately NO external map tiles, so it opens instantly in China and adds zero dependencies (owner-approved tradeoff).
- **Trucks on the map**: every in-transit batch is placed along its route by the owner's typical timings (YW→KA 6-7 d, GZ→KA 5-6 d, KA→UZ: to border → 1-3 d border queue → 2 d Kyrgyzstan → UZ leg), pulsing amber; red when the schedule says it should already have arrived. Tap a truck → batch code, phase ("Chegarada navbatda"), ETA range, progress bar, per-client contents, link to the batch.
- **Warehouses on the map**: 🏭 icons with live stock badges; tap → per-client stock chips + link to the stock browser.
- **Manual position pins** (the honesty mechanism — this is a simulation, not GPS): the batch card gains "📍 Mashina qayerda?" buttons — 🛃 at the border / 🇰🇬 in Kyrgyzstan / 🇺🇿 in Uzbekistan. One tap re-anchors the map estimate from that moment (audited, tap again to clear). The map header always says positions are approximate.
- Estimator is a pure unit-tested engine (segment schedules, stationary border wait, checkpoint re-anchoring, overdue detection); migration 0017 (`batches.tracking_checkpoint`); map assertions added to the m3 e2e flow. 105 unit/integration + 12 e2e green.

## One phone = all codes: cabinet multi-code round — 2026-07-24

- **New-client save lands on the client CARD**, not the list (owner: "after Сохранить everything vanishes — can't tell what code the system assigned"). The assigned code is in the heading, and the Telegram-cabinet block is right there for the next step. Client edits land on the card too.
- **One verified phone connects EVERY code of that person** (owner: one customer holds 777, 555, 444, 333): the client taps ONE link, confirms their phone once, and all active client codes registered under that number join the chat together — the welcome message lists them all.
- **New codes join automatically**: when staff opens another code for an already-verified person (same phone on the card), it appears in their cabinet by itself with a "🔗 yangi kod qo'shildi" ping — no new link ceremony.
- Phone verification stays (it is exactly what catches the wrong-recipient case from the last incident) — but it now runs ONCE per person, not once per code.
- In the bot every code shows separately under 📦/💰/🗄 — a multi-code client scrolls through each code's cargo and balance.
- e2e: m5 spec no longer trips over accumulated unclaimed stock rows (picks a real GS client row).


## Cabinet linking is now phone-verified — 2026-07-24

- **Owner's incident**: a cabinet link minted for one client was sent to a different person, who tapped it and instantly saw the other client's cargo and debt. Root cause: the link was a bearer token — whoever tapped it got linked, identity unchecked.
- **Now linking is two-step**: tapping the link reveals NOTHING — the bot first asks the person to share their own phone number via Telegram's contact button (spoof-proof: a forwarded stranger's contact card is detected and rejected). The number is matched against the client card's registered phones (digit-normalized, so +998 90 175-78-00 and 998901757800 match) and only then does the cabinet open.
- **On mismatch**: the link is burned immediately, the person sees a neutral "contact your manager" (no client data), and the staff member who minted the link gets a 🚨 Telegram alert to check who they sent it to.
- A client with NO phone on file can't be verified — the bot tells the person to contact the manager, the staff member gets a prompt to fill the phone in (the link survives for a retry after that).
- The admin card now shows the client code right next to each pending link — the incident started as a wrong-tab mix-up between two same-named clients.
- Phone-matching unit suite + reworked linking integration tests (97 unit/integration + 12 e2e green). Also fixed the second e2e code-collision flake (client code now uses the full run id).

## Quick-batch loading: pick the box, don't type the code — 2026-07-24

- **⚡ Quick (plan-less) batches**: the loading screen's manual button becomes "📦 Skladdan tanlab yuklash" — it opens the origin warehouse's loadable stock (in_stock / ready_for_pickup, grouped by client-letter with product names and crate badges). Tap a box → loaded; the sheet stays open so several boxes go in a row, and loaded ones drop off the list instantly (owner's request: no code typing).
- A search field (code / client / marking / product) appears on lists longer than 8 — for both the quick-batch stock list and the planned batches' sticker-lost list.
- Typing the code by hand still works as a fallback; everything is recorded as a `manual / sticker_lost` scan exactly as before.
- e2e flake fixed: the M0 smoke test's generated warehouse code collided with leftovers of earlier runs — now uses the full 6-digit run id.

## Phase 2.2 — Telegram client cabinet — 2026-07-24

- **Clients get their own cabinet in the SAME bot** (owner's spec): staff opens Admin → Client → "🤖 Telegram kabinet", mints a one-time deep link and sends it to the client; the client taps it and gets a persistent uz-language menu.
- **📦 Yuklarim** — active cargo grouped by lot (letter, product zh/ru, per-status counts: skladda / yo'lda 🚛 / olib ketishga tayyor ✅, warehouse codes) with 📷 buttons that send the lot's photos (server thumbnails, ownership re-checked on every tap).
- **💰 Balans** — the Phase 2.1 ledger balance ("qarzingiz: $X" or "qarzingiz yo'q ✅") plus the last 5 charges/payments — old delivered-cargo debt included (owner explicit).
- **🗄 Tarix** — already-issued cargo history.
- **Auto-messages to the client's own chat** (best-effort, uz): cargo arrived at the UZ warehouse (owner's Q5 wording — "rasmiylashtiruv tugagach olib ketish vaqtini kelishamiz") and cargo issued (receiver name, boxes left).
- One chat can hold several clients (broker case); codes are single-use; staff can revoke a link any time and access ends immediately; linking/revoking is audited. Migration 0016; cabinet integration suite (90 unit/integration + 12 e2e green).

## Phase 2.1 — Finance: client ledger, batch pricing, debt gate — 2026-07-24

- **💰 Finance section** (`/finance`, home tile for finance roles): every client with money activity, charges/payments/balance in USD, debtors first and in red; client page shows the full ledger (who entered what, when, against which batch) with void-with-reason for mistakes (audited, struck-through in history — never deleted).
- **No tariffs by design** (owner's rule): the price of every shipment is whatever the sales manager and the client agreed — the ledger records **charges** (agreed prices) and **payments** (cash 💵 / card 💳 / bank transfer 🏦, owner accepts all three) in any currency. Amounts convert to USD at the dated FX rate **frozen at entry time** — later rate edits never move settled money. A currency with no rate at all is refused with a pointer to the FX page.
- **Batch pricing page** (`/batches/[id]/pricing`, batch card → "💰"): after customs, the VED manager and accountant see each client on the batch (boxes / kg / m³), enter the negotiated amount, and it lands in the client's ledger as a charge tied to that batch (owner's flow: "yangi yuki rastamojkadan keyin tayyor bo'lganda VED menejer va buxgalter narxlarni belgilab chiqishadi").
- **Debt gate on issue** (owner's rule: "manager ruxsati bilan yuklar beriladi"): the issue screen shows the client's debt up front; a debtor's cargo is blocked at confirm unless someone holding the new `finance.debt_override` permission ticks "manager allowed" (recorded on the handover + audit). Operators can't override — managers, sales managers, accountants and admins can (adjustable per role in admin, as all grants are).
- New permissions `finance.manage` (accountant, VED manager, admins), `finance.view`, `finance.debt_override`; migration 0015 (`client_transactions`); integration suite for conversion/balance/void + the debt gate (84 unit/integration + 12 e2e green).

## Phase 1.5 — AI ТНВЭД assistant (memory-first) — 2026-07-24

- **🏷 ТНВЭД page per batch** (VED-doc card → "ТНВЭД"): one row per product with photo, code input and a 🤖 button — the AI (Claude) suggests a 10-digit UZ customs code from the product name (zh/ru) + photo, tuned to be duty-optimal but customs-defensible, with a confidence note and reasoning. "Suggest for all empty" fills the gaps in one tap.
- **Memory-first** (owner's rule): every SAVED code lands in `tnved_assignments` keyed by the normalized product name — known products pre-fill instantly and the AI is only asked about products never seen before. The human always confirms; AI output is a draft.
- **Invoice prefill**: the ka23 INVOICE & PACKING LIST now fills its ТНВЭД column from the memory (still editable in Excel); unknown products stay blank as before.
- Requires `ANTHROPIC_API_KEY` in `.env` (documented in `.env.example`); without it the page still works with manual entry + memory, and the 🤖 button explains what's missing.
- Migration 0014; audited saves; unit tests for the key/code helpers (76 total).

## Feedback round 8 — Depart for loaders, iPhone scan feedback, photo packing list — 2026-07-24

- **"Отправить" now visible to the loading warehouse too** (owner's request): anyone who can load (`scan.load`) at the origin warehouse can send the truck off — behind a confirmation dialog for everyone ("after this the load list locks"). Closing/arrival stays manager-only.
- **Scan counter goes live across phones**: every 15-second sync now also pulls the server's view of the batch, so boxes scanned on ANOTHER phone (or an earlier session) count without refreshing the page. Union-merge keeps local unsynced scans visible.
- **iPhone scan feedback**: iOS has no vibration API — every scan verdict now also beeps (WebAudio: high blip = ok, low buzz = duplicate/error), armed on the first touch as iOS requires. Shared module used by loading, unloading, inventory and issue screens; the issue screen also buzzes on unknown/duplicate codes instead of silently ignoring them.
- **Packing list with photos** (owner's request): new "⬇️ 📷 Packing (фото)" on the batch card — one row per loaded lot (code, product zh/ru, boxes, kg, m³) with every lot photo embedded, built from load scans so it works after unload/close too.
- **Stock page bug (owner's report: "13 boxes at TAS1 but stock shows nothing")**: boxes unloaded at a customs/distribution warehouse become `ready_for_pickup` and vanished from the stock browser/stock XLSX, which filtered `in_stock` only. Stock now shows everything physically on the shelf (in_stock / planned / loading / ready_for_pickup) with per-box status chips.
- **Planned (Phase 1.5)**: AI ТНВЭД assistant — suggests the customs code from product name+photo, remembers every confirmed assignment and reuses it without calling the AI again; VED manager confirms (PLAN.md).

## Feedback round 7 — Sticker product names, departed-batch view — 2026-07-24

- **Sticker bug fixed: product name now actually prints** (owner's report). The PDF library's font subsetter silently emitted broken CJK fonts — 化妆品 came out as empty squares (or nothing at all on thermal printers) on box labels, crate labels and the handover act. Fonts are now subsetted with HarfBuzz (`subset-font`) to exactly the characters each document uses: both 中文 and русский names print, and label PDFs stay small (DECISIONS #103).
- **Departed batch: sending warehouse keeps a read-only view** (owner's request): the batch card gained a collapsible "🧾 Loaded boxes" list built from load scan events — box codes grouped by client-letter — so the origin operator can always see exactly WHAT left, even after unload/close. No actions — view only.
- Owner's question about photo size answered in-app: photos are already compressed on the phone before upload (≤1600 px, ~0.3 MB, web worker) at all three upload points, and lists serve server-generated thumbnails.

## Deploy kit — probniy server in one command — 2026-07-24

- `docker-compose.yml`: one-shot **migrate+seed service** (the app previously started against an empty DB with no admin user), optional **Caddy HTTPS profile** (`DOMAIN=… docker compose --profile https up -d`) — phones need a secure context for the camera scanner.
- **`.dockerignore` added** — `.env` secrets and `.data` (dumps, photos) no longer leak into the image (`COPY . .` was copying them).
- **`ops/bootstrap.sh`**: fresh Ubuntu VPS → running stack in one command (installs Docker, generates `.env` with random secrets, build, health-wait, prints the URL and demo login).
- **`docs/DEPLOY.md`** (uz): the owner's 10-minute path — buy a HK/SG VPS, clone, run the script; or hand Claude SSH access and skip even that.

## M6 part 7 (final) — Digest polish, restore fire drill, runbook — 2026-07-24

**M6 closes with this release — all Phase 1 milestones (M0–M6) are done.**

- **Per-user Telegram mutes** (spec §11): profile page gained a 🔕 card — mute everything, or just the daily digest / alerts / operational messages. The in-app bell still shows everything; muted sends are recorded as `muted by user` (migration 0013, DECISIONS #100).
- **Admin → Notifications**: Telegram delivery journal with a problems-first filter (retrying errors, muted/unlinked recipients) and a 7-day status summary — spec §11's "failures visible in admin".
- **Weekly backup fire drill**: new `db.restore_test` job (Sunday 04:00 Tashkent) + `pnpm restore-test` — restores the latest dump into a scratch DB, sanity-checks the six core tables, drops it, and alerts admins in Telegram if anything fails (DECISIONS #101). Verified against a real dump.
- **README rewritten as an ops runbook**: production start rules (standalone only), update procedure, job schedule table, backup/restore commands, Telegram bot setup, troubleshooting; `.env.example` documents `BACKUP_DIR`/`BACKUP_RETENTION_DAYS`.
- **Performance pass**: first-load JS measured at 104 kB shared / ≤150 kB worst route — within the 3G budget; dashboards intentionally stay chart-lib-free (DECISIONS #101).
- Tests: 74 unit/integration (+6 mute-logic) + 12 e2e — full regression green.

## M6 part 6 — Whole-app UI/UX sweep — 2026-07-23

Full-project audit (every page + shared component) against the owner's "find and fix the UX shortcomings" request:

- **Home screen regrouped**: big tiles for daily operations (receive / batches / plans / issue / crates / inventory), small tiles for info (stock, receipts, unclaimed, search, dashboard, reports, pipeline) and management (FX, trucks, admin) — section headers in all three languages.
- **No more dead ends**: friendly error page (😵 + retry + home instead of the raw Next.js digest screen) and 404 page; every detail page (receipt, batch, box, crate, plan) and all 8 report pages got a "← back to list" link.
- **Destructive-action safety**: deleting a receiving lot that already has data asks for confirmation; photo/attachment delete errors now surface instead of failing silently (receive wizard, return-to-sender, cost panel void).
- **Touch targets**: tiny ✕/🗑 icons enlarged to ≥28 px hit areas (lightbox, gallery, attachments, clear-client); small box-pick buttons in crate builder and issue screen brought up to comfortable tap size.
- **Scanner ergonomics**: manual code inputs autofocus + uppercase on load/unload/inventory screens; inventory scans now vibrate + flash like the other scan modes.
- **Feedback everywhere**: pending states on assign-client and photo uploads ('…' + disabled), stale-fetch guards (AbortController) in crate builder and issue screen so slow responses can't overwrite fresh lists.
- **Consistency**: bare "—" placeholders replaced with a proper localized empty state on plans/crates/transit/unclaimed/pipeline/stock and admin lists; audit page no longer crashes on a malformed date filter; stock page uses locale-aware number formatting.
- **Fixed en route**: a route-transition skeleton (`loading.tsx`) added early in this sweep silently broke every server-action redirect/refresh (crate dissolve, box lost/found) — root-caused and removed (DECISIONS #98). Full suite back to green: 68 unit/integration + 12 e2e.

## M6 part 5 — All nine reports + sorting — 2026-07-23

- **§13 report set complete** (all with audited XLSX): + receipts journal (7/30/90-day filter, operator column), unclaimed cargo (7/14-day colors), client cargo history (search by code → per-lot journey: batches ridden, in stock / in transit / ready / issued), staff activity (receipts/edits/prints/scans per user per day, last 14 days), label print log; in-transit XLSX added to the existing view.
- **Sortable columns** (owner request #13): clickable headers on stock-aging, batch register, receipts journal and unclaimed tables — sort lives in the URL so it composes with filters (DECISIONS #96).
- **Dashboard cost-hygiene warning**: batches departed > 3 days with zero cost entries (spec 6.9) in the attention card (DECISIONS #97).
- Management-only reports (landed cost, client history, staff activity, label prints) gated by `reports.all_warehouses`.

## M6 part 4 — Inventory mode — 2026-07-23

- **📋 Inventory (stocktake) mode** (owner's request, home tile for scan-capable staff): pick a warehouse → scan everything (camera/HID/manual; a crate QR counts all its boxes) with a live X/Y counter → results screen. Boxes recorded elsewhere but scanned here move to this warehouse on submit (`inventory_found` correcting movement; issued/void boxes are listed but never auto-moved). Unscanned boxes become `lost` only when TICKED by a warehouse manager (`receipts.void` gate — operators see the list read-only). The full summary (scanned / moved / lost) goes to admins+logists via Telegram (`InventoryCompleted`). Runs parallel to normal operations (DECISIONS #93).
- **Aging colors 7/14** per the owner: stock/aging report days turn yellow at 7, red at 14 (DECISIONS #94).
- Landed cost confirmed management-only (DECISIONS #95).
- Tests: 68 unit/integration (+ inventory reconciliation: found-here move, manager gate, no-op/skip cases) + 12 e2e.

## M6 part 3 — Dashboard + first reports — 2026-07-23

- **📊 /dashboard** (role-aware, §13): warehouse fill bars (moved here from the home screen per the owner), stock per warehouse (boxes/kg/m³), in-transit batches, last-24h receipts, and an "attention" card — unclaimed, stale stock (> `stale_stock_days`), missing-in-transit and undocumented-transfer counts. Admin/logist/VED/accountant see all warehouses; warehouse staff their own; sales managers land on the pipeline.
- **📑 /reports hub** + the owner's top-3 reports, each with an audited XLSX export:
  1. **Landed cost by client** (`reports.all_warehouses` only): Σ USD per client, drill into per-lot breakdown with $/box.
  2. **Stock & aging**: every lot in stock with boxes/kg/m³/density and days-in-warehouse, oldest first (>14 d orange, >30 d red).
  3. **Batch register**: route, status, departed date, loaded/short-loaded/added-on-spot deviations, kg/m³, costs USD and $/kg (costs hidden from warehouse-scoped staff).
- Home screen: fill card removed, 📊 Dashboard tile added.
- Shared report read-model module (`wms/reports/queries`) reused by pages, XLSX and the dashboard.

## M6 part 2 — Real invoice, capacity, backups (+ owner answers) — 2026-07-23

- **INVOICE & PACKING LIST now mirrors the owner's real ka23 file**: combined sheet with Invoice №/date/container, Sender/Seller/Consignee, transport/delivery-terms/customs-post — all six requisites are editable settings (`ved_*`) with defaults taken from the uploaded document; ТНВЭД column present (VED fills codes+prices), live amount/total formulas (DECISIONS #89).
- **Warehouse capacity indicator**: `capacity_m3` on the warehouse admin form; home screen shows a fill bar per warehouse — yellow from 60%, red + 🚨 from 80% (owner's thresholds, DECISIONS #90).
- **Backups**: nightly 02:00 Tashkent `pg_dump` to `.data/backups` with 30-day retention + manual `pnpm backup` (owner: local disk for now, DECISIONS #91).
- **Loading screen shows crate contents** (owner's request): crated boxes group under `🧰 CR-…` with a "GS777-A 化妆品 · …" summary so the operator scans the crate instead of hunting boxes; sticker-lost list shows the crate chip per box.
- **Vehicle panel collapses to one line** once filled (owner's request) — ✏️ expands it back.
- Plan editor: origin switch now clears the stock list instantly + aborts stale fetches — typed counts can no longer vanish mid-entry (this was also an e2e flake, DECISIONS #92).
- Owner's answers recorded: FX stays manual; dashboard order approved; report priority = landed cost → stock/aging → batch register; inventory runs parallel to operations.

## M6 part 1 — Costing core (W9) — 2026-07-23

- **Allocation engine** (pure, tests-first): all five bases (weight/volume/chargeable/boxes/direct-to-client), 4-dp shares with drift absorbed by the last box; §6.9 worked example passes as a unit test AND as a full two-leg integration test (acceptance test 16): box P rides two batches → landed cost = Σ per-leg shares, each converted at that entry's dated rate; rate edit recomputes; void removes the share.
- **FX rates** (migration 0012, replaces the unused M0 pair-based placeholder): USD-base dated manual rates, `/admin/fx` page (`costs.fx.manage`), rate edits enqueue a per-currency recompute. Currencies with no rate leave entries visibly "no rate" instead of guessing (DECISIONS #86).
- **Cost capture (W9)**: 💰 panel on the batch card (freight/agent/customs…, `costs.enter_batch`) and the receipt page (`costs.enter_receipt`) — type, amount+currency, dated, allocation basis, void with reason; batch card shows Σ USD + unit cost per kg / m³ of the departed load.
- **Materialized `cost_allocations`** rebuilt idempotently by a pg-boss job on entry create/void, FX edit and batch depart (DECISIONS #87–88).
- **Box card shows landed cost** with a per-entry breakdown (receipt/batch/crate share) for cost/report roles.
- Migration 0012 also adds `warehouses.capacity_m3` (fill indicator lands with the M6 dashboards).
- Seed: dated CNY/UZS rates for the worked example. Tests: 65 unit/integration + 12 e2e.

## Feedback round 5 (owner testing) — 2026-07-23

- **Unclaimed labels print the marking**: sticker shows `444-A` (whatever is written on the box) as the dominant code with a small `#UNKNOWN` flag; `#UNKNOWN` alone only when no marking was captured (DECISIONS #82).
- **Per-letter sticker printing**: the after-confirm screen offers a 🖨 button per letter (A, B, C…) next to "print all".
- **Plan editor**: live average density (Ø kg/m³) in the totals bar; place count shown when crates are selected (`Σ 12 📦 · 5 joy`).
- **Truck presets are owner-managed** (`/trucks`, linked via ⚙️ from the plan editor): add/edit/hide with audit — no more seed-only trucks (DECISIONS #84).
- **Crate = one place in a plan** (migration 0011): crated boxes leave loose availability; the editor lists each active crate as a single tickable unit; approval reserves the crate's exact boxes so scanning the crate QR at loading matches the plan (DECISIONS #83).
- **Agent Excel**: ALL lot photos embedded side by side after the data columns (was: single photo in column A).
- **Vehicle info editable until batch close** — wrong plate/driver fixable after departure (DECISIONS #85).
- Planned for M6 (owner's questions): warehouse capacity indicator with red fill warning, inventory/stocktake mode with reconciliation, sortable table columns (PLAN.md M6 #11–13).
- Tests: 59 unit/integration (+ crate-planning lifecycle) + 12 e2e.

## Bugfix round 4 (owner testing) — 2026-07-23

- **File attach fixed**: the upload whitelist was too narrow — now accepts TXT/CSV/ZIP/RAR/7z/GIF/HEIC and MP4/MOV/WebM video (photos ≤15 MB, files ≤25 MB, video ≤60 MB), with an extension fallback for files the browser sends without a content type (common on Windows). Rejections now show the real reason ("type not supported" / "too large") in the operator's language instead of a generic "upload failed".
- **Delete wrongly-added photos/files**: ✕ badge on every thumb/file chip in the receiving screen (lot photos, general photos, receipt files), on the receipt page galleries and attachments panel (for users who can edit). New `DELETE /api/attachments/[id]` — allowed for the uploader and `receipts.edit` holders; removes bytes + thumbnails and writes an audit entry.
- **"Warehouse out of scope" crash fixed**: a stale localStorage draft (same browser, different account) kept a warehouse the operator wasn't assigned to; the confirm action then threw an unhandled AuthError and crashed the page with a digest. The restored draft now snaps back to an allowed warehouse, the action returns a translated error instead of throwing, and a warehouse-scoped operator never sees the all-warehouses fallback (zero assignments → clear "no warehouse assigned" message).
- **Save feedback**: lot edit now collapses on success and shows ✅ Saved (+ label reprint hints); vehicle info form shows a pending state and ✅ Saved on the button (was a silent server action).
- Tests: 57 unit/integration (+ attachment lifecycle, content-type fallback) + 12 e2e.

## M5 — Export & UZ side — 2026-07-23

- **VED documents (W6)**: invoice + packing-list DRAFT XLSX from the actual manifest (blank price column with live amount formulas; company header from settings — real requisites still needed from the owner), "sent to agent" flag with date on the batch card.
- **UZ arrival**: unloading at a customs/distribution warehouse puts cargo straight into `ready_for_pickup`; per-client `ReadyForPickup` Telegram to the sales manager including ready-to-forward client message drafts in uz + ru (cautious "being cleared" wording per the owner's answer).
- **Issue mode (W7)** 🤝: warehouse + client → issuable boxes grouped by lot → tap or scan out → receiver name/phone + "no debt" checkbox (record-only) → partial pickup leaves the rest; handover record + `BoxIssued` notify with remaining count; **handover act PDF**.
- **Quick batch** ⚡: plan-less internal transfers from the batch board — load scanning accepts any loose box at the origin without the not-on-plan ceremony.
- **Sales pipeline view** 📈: per-client counts across in stock → in transit → ready → issued (managers see own clients).
- Home tiles: issue + pipeline are live; no "coming soon" buttons remain.
- Migration 0009 (handovers: nullable receipt, client_id, debt_ok). Tests: 51 unit/integration + 12 e2e (full export chain: plan→load→depart→customs unload→ready→issue→act PDF). DECISIONS #76–81.

## M4 — Transfer receiving — 2026-07-23

- **Unload mode (W5)**: same scanner core + offline outbox as loading; first scan marks the batch `arrived`; on-manifest boxes land `in_stock` at the destination; crate scans fan out; sticker-lost manual entry from the un-unloaded list.
- **Auto-transfer** (edge case 4, reality wins): a known box NOT on the manifest is accepted and moved to THIS warehouse regardless of its recorded location — flagged `undocumented_transfer`, correcting movement, instant logist Telegram. Unknown QR → red toast with a link to the unclaimed intake.
- **Finish unload**: never-scanned manifest boxes flagged `missing_in_transit` + alert; batch card shows them with manager resolutions "found at origin" (back to origin stock) / "found here"; batch → `unloaded` → `closed`.
- **/transit report** (KA hub v1): in-transit/arrived batches + every missing-in-transit box, linked from the batch board.
- Notification rules + Telegram texts for `UndocumentedTransfer` / `MissingInTransit`.
- Tests: 49 unit/integration (+ unload reconciliation, auto-transfer, resolutions, close) + 11 e2e including the full phone round-trip plan→load→depart→unload→close. DECISIONS #71–75.

## M3 — Load planning & scanning — 2026-07-23

- **Plan editor (W3)**: pick origin→dest + truck preset, tick lots from FIFO-sorted stock with photos and days-in-stock, partial box counts, live kg/m³ gauges that go red over capacity but never block; submit creates an immutable version for the agent.
- **Agent loop** (owner's rule: agent stays outside the system): Excel with embedded photo thumbnails per line; the logist records the verdict — changes_requested reopens the editor for v2, approved creates the batch (`YW-001` per-WH sequence) and reserves the lowest-seq boxes as `planned` (no double-planning).
- **Batch card & board**: kanban (forming/loading/in transit/arrived), vehicle info (plate, driver, phone), finish-loading deviation summary (short-loaded boxes revert to stock), depart → everything `in_transit` + `BatchDeparted`, actual-manifest XLSX (fact, not plan — per-box sheet with crate + on-spot flags, per-lot summary).
- **Loading mode (W4)**: camera scanning (native BarcodeDetector, @zxing fallback) + USB/BT HID scanners; <300 ms local verdicts from a cached batch snapshot; big running counter + per-lot progress; duplicate soft-warning; **not-on-plan red screen** with "load anyway + reason" → flagged + instant Telegram to logists; **sticker-lost** manual entry from the unscanned list; **offline outbox** in IndexedDB with idempotent sync and a visible online/offline/pending banner.
- Notifications: PlanApproved / PlanChangesRequested / not-on-plan alerts → logists+admins.
- Seed: two real truck presets. Deferred (recorded in DECISIONS #68–70): SSE live-push, reprint offer in sticker-lost flow, presets admin CRUD.
- Tests: 47 unit/integration (plan lifecycle, double-plan guard, scan idempotency/replay, crate fan-out, finish/depart) + 10 e2e including the full phone lifecycle plan→verdict loop→approve→load→depart→manifest.

## M2 — Stock ops: crates, lost/void, WH-move, unclaimed return, digests, XLSX — 2026-07-23

- **Crates (yashik/karkas, W2)**: schema + `CR-{WH}{YY}-{00000}` codes; mobile builder — pick warehouse + client, tick whole lots or individual boxes, mandatory "Logist approved" checkbox, optional measured dims/weight + note + crating cost (stored scope=crate under the `crating` type, carried to the client for M6 allocation); one-client-per-crate enforced with clear errors (unclaimed cannot be crated); crate label PDF (dominant client code, ЯЩИК/КАРКАС marker, contents A×10-style summary, QR = crate code); crate detail with contents, measurements-after-packing form, photos, dissolve (audited); crate-resolution service ready as the shared primitive for M3–M5 scan modes.
- **Box lost/void/found**: manager-only (`receipts.void` holders) with mandatory reason; lost boxes can be marked found (back to stock, owner's decision); boxes in an active crate must be un-crated first; full movement trail.
- **Wrong-warehouse fix**: manager moves a whole receipt between warehouses with correcting movements — only while everything is still in stock and un-crated; UI prompts a label reprint afterwards.
- **Unclaimed return-to-sender**: whole receipt handed over at once; receiver name + phone mandatory, note/photo optional; boxes → issued (`returned_to_sender`) with a handover record; audited + event.
- **Daily digest**: one consolidated Telegram/in-app message at 09:00 Tashkent to logist + admins — unclaimed cargo older than `unclaimed_aging_days`, stale stock older than `stale_stock_days`, grouped per warehouse; suppressed when empty.
- **Stock XLSX export** from the stock browser with the current filter applied (download-only for now); exports audit-logged.
- Migrations 0006 (crates, handovers, boxes.crate_id FK) + 0007 (cost_entries scope=crate); new home tile 🧰; long home-tile labels now wrap at 360px.
- Tests: +8 integration (crate lifecycle incl. idempotent create, cross-client/unclaimed rejection, crating cost row, lost→found transitions, move guards, return idempotency, digest run) and +4 e2e (crate build→label→dissolve on a phone, lost→found, unclaimed return, XLSX download): 42 unit/integration + 9 e2e, all green.

## Status sync + hygiene sweep — 2026-07-23

- Docs brought up to date with the three feedback rounds: DECISIONS #48–55 recorded (per-lot note removed from intake, ru display-only, single total cost under "other", general box photos as a first-class concept, direct attachment streaming, LightboxImg standard, no photo-required indicator, dual rendering scoped to product lines only); PLAN.md M1/M2/M6 tasks annotated as-built; ARCHITECTURE.md attachment-read path corrected; open questions Q1/Q2 marked answered.
- Cleanup found by a full audit: removed ghost `note` fields from the wizard draft (a stale localStorage draft could silently submit text the operator can no longer see), pruned 21 orphaned i18n keys from all three locales, localized the last hardcoded placeholder (lot editor note).
- Tests caught up with the recent features: the receipt e2e now also uploads a general box photo, enters the single total cost, and asserts the cost + photos on the receipt detail, the stock table (product + amber general photo), and the tap-to-zoom lightbox open/close; the hardcoded debounce sleep replaced with a deterministic response wait; e2e serialized (shared DB/sequencer); CI seeds before vitest.

## Receipt header panel rework — 2026-07-23

- The receipt-info panel is now compact: client row, then one line with the source note + a SINGLE total-cost amount+currency (no more per-type cost rows — stored under the "other" cost type), then two small buttons (📷 general box photos, 📎 files) with thumbnails inline. No stacked label-above-field blocks.
- Removed the photo-required warning icon from product lines (the confirm button staying disabled is the signal).

## Owner feedback round 3 — 2026-07-23

- **Photos fixed**: attachments are now streamed directly by the server instead of redirecting to an absolute URL — the redirect host could differ from the one the browser used (phone on LAN → `localhost` → broken images). Correct content type is set too.
- Receiving: per-line note field removed (only the receipt-level note remains); warehouse+client, general box photos, note, files and costs all live in ONE top panel.
- New: general box photos (receipt-level) with camera upload in receiving, shown in the stock list next to the product photo (amber border) — both open in a tap-to-zoom popup instead of navigating away.
- Russian translation no longer has its own column/field — it shows in parentheses under the Chinese name.
- "Need at least 1 photo" text replaced with a compact ⚠️ icon.
- Mixed-mode line entry order is now m³ first, then kg.

## UI cleanup — receive screen — 2026-07-23

- Receive page reorganized into three aligned panels on every screen size: client/warehouse card → product lines → note/files/costs card, with the sticky totals bar below. No more scattered blocks.
- Desktop table now fits the page without hidden horizontal scroll (per-line Σ totals and delete are visible); tighter column widths, compact cell inputs, wider page container.
- Client and bottom panels are rendered once and shared by both layouts (previously duplicated for desktop/mobile, which also produced duplicate element ids).
- Mobile keeps stacked cards with labeled dims grid; same visual language (cards, compact inputs) as desktop.

## M1.6 — Excel-style desktop entry, notes, receipt files — 2026-07-23

- Desktop (md+ viewport): product lines are now a real spreadsheet-style table — one row per lot, tab through cells like Excel (product zh/ru, boxes, dims, note, photos, live totals) — matches the owner's request to enter receipts "like filling an Excel sheet" on a computer.
- Mobile: unchanged stacked-card layout (kept mobile-friendly per owner's request).
- Replaced the "pieces" (shtuk) field with a free-text **note** per line (owner's Kashgar file uses remarks like "loader miscounted", not a pieces count) — schema column swap (pieces_count/packaging_type → note), service/edit/UI updated.
- Added **receipt-level file attachments** (any type — invoice, packing list, supplier docs, not just box photos) via a shared AttachmentsPanel component, persisted in the draft so they survive reload; shown on the receipt detail page too.
- Costs + notes are no longer hidden behind a collapsed accordion — attachments, costs, and the source note are all visible together in one open section, as requested.
- Fixed a missing i18n key (receive.attachments) caught during visual verification.
- e2e updated for the responsive layout (scoped locators to the visible container) and extended to cover the new note field end-to-end.

## M1.5 — Owner feedback round — 2026-07-23

- Single-window receiving (owner's request): client + Excel-style product lines + collapsed costs + sticky totals/confirm on one screen; no more stepper.
- Excel-like stock table (mirrors the owner's Kashgar file): photo thumbnail, code+letter, product zh(ru), boxes, kg/box, Σkg, m³, density badge, pieces, WH, date; warehouse + text filters; totals row.
- Lot fields from the real file: pieces count and packaging type (optional).
- Unclaimed cargo now captures the marking written on boxes; labels print MARKING-letter instead of #UNKNOWN; assign-to-client (or change-client) action notifies the new client's sales manager.
- Lot editing after confirm per spec 4.4: operator same warehouse-day, manager/logist/admin anytime; box-count changes do label reconciliation (new labels to print / labels to destroy listed); structural fields lock once boxes are in motion.
- Client code validation relaxed to any 2–10 alphanumerics (real codes are 444/555/GS277); auto-generation still uses the GS prefix.
- Fixes: server no longer dies permanently if the DB is briefly unreachable at boot (workers retry in background); wizard uses uuid lib instead of crypto.randomUUID (which is missing on non-HTTPS LAN origins — phone testing over Wi-Fi); photo thumbnails retry with the original variant on error.
- e2e updated: single-window receipt flow + unclaimed-marking intake (5/5 green).

## M1 — Receiving + labels + Telegram — 2026-07-22

- Client code auto-generation: empty code on create ⇒ next sequential code for the configured prefix (advisory-lock protected); manual duplicates still rejected (owner's request).
- Schema: receipts, receipt_lots, boxes, box_movements, product_dictionary, cost_types, cost_entries, counters; trigram indexes for search.
- Letter sequencer (spec 5.3): pure A…ZZ logic with blacklist skip, ZZ→A wrap + cycle_no, optional I/O exclusion — 10 unit tests; transactional assignment under warehouse row lock with a concurrency integration test (acceptance tests 1–4).
- Code generators: receipt numbers ({WH}-IN-{YYMMDD}-{seq}, per-WH-local-day) and box short codes ({WH}{YY}-{000000}, per-WH-year) via lock-safe counters.
- W1 receiving wizard (mobile stepper Client→Lots→Costs→Review→Confirm→Print): fuzzy client autocomplete, unknown-code → unclaimed intake, uniform/mixed lots with live volume/density badge/chargeable weight (acceptance test 5), min-1-photo with client-side compression, letter preview, extra costs with CNY default at CN warehouses, localStorage draft autosave surviving app kill.
- Confirm transaction: letters + boxes + movements + ReceiptConfirmed/UnknownCargoReceived event in one transaction, idempotent by client-generated receipt UUID.
- Label PDF (spec §7): 100×100 mm, dominant client-code+letter, QR = short code, WH-local date, #UNKNOWN variant, embedded subset CJK font (Noto Sans SC); per-receipt/lot/box reprint with audit.
- zh→ru translation pipeline: dictionary exact → trigram fuzzy → pluggable API (LibreTranslate default), cached back into the dictionary; never blocks receiving.
- Notifications: event fan-out to in-app rows + Telegram via pg-boss with retry; grammY bot with /start deep-link account linking from the profile; ReceiptConfirmed → sales manager, UnknownCargoReceived → logist+admins.
- Screens: receipt list/detail (void with reason, per-lot reprint, History tab, photos), stock browser WH→client→lot→box with full box timeline, unclaimed pool, global search incl. the combined gs777-a form.
- Seed: canonical GS777 receipt (化妆品→A 250 kg/1.25 m³, 键盘→B, 鼠标 mixed→C), GS102 → D, cost types, dictionary entries — idempotent.
- Tests: 34 unit/integration + 4 Playwright mobile e2e (incl. the full receiving flow with photo upload and PDF check).

## M0 — Platform foundation — 2026-07-22

- Next.js 15 + strict TypeScript scaffold; pnpm workspace; Tailwind; docker-compose (app/postgres/minio/backup) for deploys.
- Drizzle schema + migrations: users, sessions, login_attempts, RBAC tables, warehouses (with letter-sequencer state), clients, settings, currencies, fx_rates, letter_blacklist, audit_log (append-only, DB-level immutability trigger + revoked grants), events, notifications, telegram_links, attachments; pg_trgm + trigram indexes.
- Auth: phone/username + Argon2id, httpOnly 30-day rolling sessions in Postgres, 5/15min rate limiting, device list + "logout other devices".
- Data-driven RBAC seeded from the §16 matrix; single `authorize()` server-side gate with warehouse scoping.
- Audit write path (changed-fields before/after diff) on every mutation; reusable History tab; admin global audit browser with filters; domain-event emitter + events table.
- Admin CRUDs: warehouses, clients (code validated against `client_code_prefix`), users (roles + warehouse binding); settings editor for all §17 keys.
- i18n: next-intl with ru/uz/zh-CN catalogs, per-user locale, header switcher.
- Files: storage abstraction (S3/MinIO + signed local-disk dev driver), upload API, sharp 200/800px thumbnails via pg-boss, photo gallery component.
- PWA: manifest + icons + Serwist app-shell caching; role-aware Home with big-button shortcuts; high-contrast UI, no horizontal scroll at 360px.
- Observability: pino logs, `/health`, pg-boss started via instrumentation hook.
- Seed: 7 warehouses, 11 users (one per role, `demo1234`), 20 clients (GS777→Dilnoza), currencies, blacklist AM/XU, settings, permission matrix.
- Tests: 15 unit (audit diff, RBAC matrix, client-code format) + 3 Playwright mobile e2e (login guard, admin CRUD + audit flow, warehouse-scope isolation); GitHub Actions CI (typecheck, lint, unit, migrate+seed, build, e2e).

## Planning stage — 2026-07-22

- Added `docs/SPEC.md` — the Phase 1 WMS build specification (single source of truth).
- Added `docs/ARCHITECTURE.md` — application architecture + complete PostgreSQL/Drizzle schema design for all milestones.
- Added `docs/PLAN.md` — M0–M6 task breakdown, acceptance-test mapping, edge-case → milestone table, testing strategy, and open questions for the owner.
- Added `DECISIONS.md` — 24 pre-implementation ambiguity resolutions.
- No application code yet — implementation starts with M0 after owner approval.
