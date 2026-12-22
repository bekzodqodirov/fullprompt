# Zaxira nusxa (backup)

Bu hujjat egasi uchun. Bir marta sozlanadi, keyin har kecha o'zi ishlaydi.

## Nima uchun

Bugungacha bazaning **hamma nusxasi bitta diskda** turgan: tungi dump o'zi
himoya qilayotgan baza bilan bir mashinada. Server yo'qolsa — baza ham, nusxasi
ham ketadi.

Endi nusxa serverdan **chiqib ketadi**: baza har kuni sizning Telegramingizga,
xohlasangiz, rasmlar bilan birga tashqi omborga ham.

# 📲 Har kuni Telegramga — hech narsa sozlash shart emas

Har kuni **soat 21:00 da** (Toshkent) bazaning yangi zaxirasi olinadi va bot uni
bir necha daqiqada **bitta odamga** fayl qilib yuboradi. Ostida sanasi, soati va
hajmi yozilgan bo'ladi.

- **Kimga** — Boshqaruv → «Zaxira nusxa» da tanlanadi. Faqat super adminlardan
  biri bo'lishi mumkin va faqat super admin o'zgartiradi. Super admin bitta bo'lsa,
  tizim birinchi faylni unga yuboradi va shu odamni eslab qoladi. Bu odam ketsa,
  fayl **o'zidan-o'zi boshqaga o'tmaydi**: kimni tanlashni so'rab xabar keladi.
- **Hozir yuborish** — o'sha joydagi tugma: oxirgi zaxira darhol yuboriladi.
- **Katta fayl** — Telegram botga 50 MB dan katta faylni yuborgani qo'ymaydi, shuning
  uchun bunday zaxira `…dump.001`, `…dump.002` qismlarga bo'lib keladi. Tiklash uchun
  **hammasi** kerak.
- **Kelmasa** — 21:45 dan keyin adminlarga xabar keladi, sababi bilan: «🆘 21:00 DAGI
  ZAXIRA OLINMADI!» (serverda muammo) yoki «🆘 ZAXIRA FAYLI TELEGRAMGA BORMADI!» (zaxira
  bor, Telegramga ketmagan). Boshqaruvda ham qizil qatorda turadi.
- **«⚠️ Juda kichik»** — fayl oldingisidan ikki barobardan ko'proq kichik. Bojxona bazasini
  o'chirgan bo'lsangiz, bu tabiiy; aks holda saytda mijozlar va prixodlar joyidaligini
  darhol tekshiring.

> ⚠️ Fayl **parolsiz** (sizning tanlovingiz). Ichida butun baza bor: mijozlar, pul,
> bitimlar. Uni hech kimga yubormang; telefoningiz va Telegramingizga parol qo'ying.
>
> **Rasmlar va qo'ng'iroq yozuvlari bu faylda yo'q** — ular juda katta. Ular uchun
> quyidagi ikki variantdan biri kerak.

# Rasmlar uchun: tashqi ombor

## Ikkita variant bor

| | Google Drive | S3 ombor (Contabo) |
|---|---|---|
| Kalit muddati | Ilova «Publish» qilinmasa **7 kunda o'ladi** | **Yo'q** |
| Sozlash | 8 qadam, brauzer orqali token | 1 ekran, 4 qator `.env` |
| Bepul hajmi | **15 GB** (Gmail va Google Photos bilan BIRGA) | yo'q, ~3 evro/oy 250 GB |
| 100 GB narxi | Google One ~2 dollar/oy | Contabo ~3 evro/oy |

**Ikkalasi ham to'ldirilsa S3 ishlaydi.** Bu ataylab: ikkinchisiga o'tib ketish
degani — bir kechalik nusxa hech kim qaramaydigan joyga tushishi va «ishladi»
degan yozuv bir oydan beri buzuq turgan manzilni yashirishi.

## ⚠️ Hajm haqida — buni oldindan biling

Baza kichkina: yiliga ~0.5 GB. **Suratlar va qo'ng'iroq yozuvlari esa yiliga
o'nlab GB.** Bepul Google Drive 15 GB va u Gmail'ingiz bilan umumiy — ya'ni
suratlarni ham Drive'ga olsangiz, bir yilga yetmasdan to'ladi.

Serveringizdagi haqiqiy raqamni ko'ring:

```bash
docker compose exec minio du -sh /data
```

- **15 GB dan kam bo'lsa** — bepul Drive hozircha yetadi.
- **Ko'p bo'lsa yoki qo'ng'iroq ilovasi tarqatilsa** — Google One 100 GB
  (~2 dollar/oy) oling, yoki S3 ga o'ting. Menga ayting, `.env` ni sozlaymiz.

Sistema **bazani suratlardan ustun qo'yadi**: Drive'da **2 GB doim baza uchun
band qilib turiladi**, suratlar unga tegmaydi. Joy tugasa suratlar to'xtaydi
va sizga Telegram'ga xabar keladi — jimgina to'xtamaydi.

---

# 1-variant: S3 ombor (Contabo) — tavsiya etiladi

## 1-qadam. Ombor yaratish

1. Contabo panelida **Object Storage** → **Create Object Storage**.
   Region: Yevropa (server ham o'sha yerda). Hajm: 250 GB yetadi.
2. Yaratilgach **S3 Object Storage** bo'limida:
   - **URL** (masalan `https://eu2.contabostorage.com`) — bu `ENDPOINT`.
   - **Access Key** va **Secret Key** — «S3 credentials» tugmasi ostida.
3. O'sha panelda **bucket** yarating, nomi masalan `gsr`.

## 2-qadam. Serverda `.env`

```
BACKUP_S3_ENDPOINT=https://eu2.contabostorage.com
BACKUP_S3_BUCKET=gsr
BACKUP_S3_KEY=<Access Key>
BACKUP_S3_SECRET=<Secret Key>
BACKUP_S3_REGION=auto
BACKUP_S3_PREFIX=gsr-backups
```

Keyin: `docker compose up -d app`

**Kalitlarni menga yubormang** — ular faqat serverdagi `.env` da turadi.

## 3-qadam. Tekshirish

Tungi nusxa soat 02:00 da (Toshkent) oladi. Kutmasdan tekshirish uchun
ertasi kuni loglarga qarang:

```
docker compose logs app | grep "offsite ok"
```

`where: "s3"`, fayl nomi va **bayt soni** ko'rinishi kerak. Bayt soni ombordan
**qaytadan so'rab** tasdiqlanadi — ya'ni yarim ketgan fayl «bo'ldi» deb
yozilmaydi, xato beradi va sizga xabar keladi.

Eskilari **30 kundan** keyin o'chiriladi (`BACKUP_RETENTION_DAYS`), va faqat
**yangisi muvaffaqiyatli tushgandan keyin** — nusxa tushmagan kechada eski
nusxa o'chirilmaydi.

---

# 2-variant: Google Drive (eski yo'l)

## ⚠️ Eng muhim qoida

**Ilovani «Publish» qilib, ANDAN KEYIN token oling.**

Google'da ilova «Testing» holatida turganda berilgan token **7 kundan keyin
o'ladi**. Soat ruxsat berilgan paytdan boshlanadi — keyin «Publish» qilsangiz
ham eski tokenni tiriltirmaydi. Backup bir hafta ishlaydi, keyin jimgina
to'xtaydi, va buni faqat tiklash kerak bo'lgan kuni bilasiz.

Shuning uchun quyidagi tartibni **buzmang**.

---

## 1-qadam. Google Cloud loyihasi

1. <https://console.cloud.google.com> ga kiring (gsr uchun ishlatadigan Gmail bilan).
2. Yuqorida **loyiha tanlash → NEW PROJECT** → nomi: `GSR Backup` → **CREATE**.

## 2-qadam. Drive API'ni yoqish

1. Chapdagi menyu → **APIs & Services → Library**.
2. Qidiruvga `Google Drive API` → ustiga bosing → **ENABLE**.

## 3-qadam. Ruxsat ekrani (Google Auth Platform)

1. Chapdagi menyu → **Google Auth Platform** → **Branding**.
2. **App name**: `GSR Backup`. **User support email**: o'zingizniki.
   **Logotip QO'YMANG** — logotip qo'yilsa Google tekshiruvga qo'yishi mumkin.
3. **Developer contact**: o'z pochtangiz → saqlang.

## 4-qadam. 🔴 PUBLISH — token olishdan OLDIN

1. **Google Auth Platform → Audience**.
2. **PUBLISH APP** tugmasini bosing → tasdiqlang.
3. Holat **«In production»** bo'lishi kerak. **«Testing» bo'lib qolmasin.**

Tekshiruv (verification) so'ralmaydi — biz eng tor ruxsatni ishlatamiz
(`drive.file`: ilova faqat **o'zi yaratgan** fayllarni ko'radi, sizning
boshqa fayllaringizga tegmaydi).

## 5-qadam. Klient yaratish

1. **Google Auth Platform → Clients → CREATE CLIENT**.
2. **Application type: Desktop app**. Nomi: `GSR server`. → **CREATE**.
3. **Client ID** va **Client secret** chiqadi — ularni yopmang, keyingi qadamda kerak.

## 6-qadam. Token olish (kompyuteringizda, bir marta)

Loyiha papkasida:

```bash
pnpm gdrive-auth
```

Skript so'raydi → Client ID va Client secret'ni qo'ying → bergan havolani
brauzerda oching → ruxsat bering → Google bergan kodni skriptga qaytaring.

Oxirida **3 qator** chiqadi.

## 7-qadam. Serverga qo'yish

O'sha 3 qatorni serverdagi `.env` fayliga qo'shing:

```bash
cd ~/gsr
nano .env          # 3 qatorni oxiriga qo'ying, saqlang (Ctrl+O, Enter, Ctrl+X)
docker compose up -d app
```

> ⚠️ Bu qatorlar **parol**. Hech kimga yubormang, menga ham. Ular faqat
> serverdagi `.env` da turadi — u git'ga tushmaydi.

## 8-qadam. Ishlayotganini tekshirish

Backup har kecha soat **02:00** (Toshkent) da ishlaydi. Kutmasdan tekshirish:

```bash
docker compose logs app --tail 100 | grep -i "backup\|offsite"
```

Ko'rinishi kerak: `db backup ok` va `offsite ok`.

Va Google Drive'ingizda **«GSR LOGISTICS backup»** papkasi paydo bo'ladi —
ichida `gsr-2026-07-27.dump` kabi fayllar.

---

## Nima saqlanadi, nima yo'q

Telegramga faqat **butun baza** boradi. Quyidagi jadval — tashqi ombor (S3 yoki
Drive) sozlanganda nima chiqishi:

| | Tashqi zaxiraga chiqadimi |
|---|---|
| Butun baza: mijozlar, prixodlar, qutilar, pul, hujjatlar | ✅ ha, har kecha |
| **Suratlar** (prixod fotolari, qadoqlash suratlari) | ✅ ha |
| **Qo'ng'iroq yozuvlari** | ✅ ha |
| **Telegram'dan kelgan fayl/rasm/ovoz** | ✅ ha |
| Biriktirilgan hujjatlar (hisob-faktura, dalolatnoma) | ✅ ha |
| Kichraytirilgan nusxalar (thumbnail) | ❌ ataylab — ular asl rasmdan qayta yasaladi |
| Haydovchi/qo'ng'iroq APK fayllari | ❌ ataylab — ular CI'da qayta yig'iladi |
| `.env` (parollar, kalitlar) | ❌ **yo'q — ataylab** |

### `.env` haqida alohida ogohlantirish

`.env` ni zaxiraga qo'ymayapmiz: unda bot tokeni, baza paroli va Telegram
sessiya kaliti bor, ularni Google'ga qo'yish — hammasini bitta joyga qo'yish.

**Lekin `TG_SESSION_KEY` yo'qolsa**, tiklangan bazadagi ulangan Telegram
akkauntlari ochilmaydi va menejerlar qaytadan ulanishlari kerak bo'ladi.
Shuning uchun: **`.env` ning bitta nusxasini parol menejeringizda yoki
qog'ozda saqlang.** Bu — bir martalik ish.

## Suratlar qanday ko'chadi

Har kecha **02:30** da (bazadan yarim soat keyin) alohida ish ishga tushadi:

- **Har bir fayl bir marta** ko'chadi. Nima ko'chganini baza eslab qoladi,
  shuning uchun serverni qayta ishga tushirish hech narsani buzmaydi.
- **Birinchi safar uzoq davom etadi** — o'n minglab fayl bor. Bir kechada
  hammasi emas, har kecha bir qismi ketadi va bir necha kunda tugaydi.
- Har kecha loglarda **«qolgani nechta»** yoziladi. Shu raqam kamayib
  borayotgan bo'lsa — ishlayapti.

Kutmasdan qo'lda yurgizish (birinchi safar shunday tezroq):

```bash
docker compose exec app node -e "1" >/dev/null 2>&1   # ilova tirikligini tekshirish
docker compose run --rm migrate pnpm backup-objects
```

Loglarni ko'rish:

```bash
docker compose logs app | grep "object backup"
```

> Bir-ikkita fayl «bo'lmadi» desa qo'rqmang: bu odatda bazada yozuvi bor,
> lekin fayli o'chib ketgan eski qatorlar. Ular boshqa fayllarni **to'sib
> qo'ymaydi** — qolganlari ko'chaveradi.

## Nechta nusxa saqlanadi

Drive'da oxirgi **30 tasi**. Eskisi o'chiriladi — lekin **faqat yangisi
muvaffaqiyatli yuklangandan keyin**. Yuklanmagan kechada hech narsa
o'chirilmaydi.

Serverda ham 30 kunlik nusxa qoladi — ularni alohida `backup` konteyneri oladi,
ilova o'chib qolsa ham. Telegramga kelgan fayllar o'chirilmaydi: ular sizning
yozishmangizda qoladi.

## Xato bo'lsa nima bo'ladi

Backup yoki yuklash xato bersa — Telegram'ga xabar keladi (`admin` rolidagi
xodimlarga). Buning ishlashi uchun Profil → ✈️ orqali Telegram ulangan
bo'lishi kerak.

Eng ko'p uchraydigan xato — **token o'lgan** (`invalid_grant`). Sabab: 4-qadam
(Publish) bajarilmagan yoki tokendan keyin bajarilgan. Yechim: 4-qadamni
tekshiring, so'ng 6–7-qadamlarni qaytadan bajaring.

---

## Tiklash (restore)

Server yo'qolgan holatda:

1. Yangi serverda `docs/DEPLOY.md` bo'yicha tizimni ko'taring.
2. Eng oxirgi zaxirani oling: **Telegramdagi bot yozishmasidan**
   (`gsr-baza-2026-12-22-2100.dump`) yoki Google Drive / S3 ombordan.
   Telegramda qismlarga bo'lingan bo'lsa (`.001`, `.002`, …), **hamma** qismini
   bitta papkaga yuklab, birlashtiring:
   - Windows: birinchi qism (`.001`) ustida o'ng tugma → 7-Zip → «Объединить файлы…»;
   - serverda yoki Mac'da: `cat gsr-baza-2026-12-22-2100.dump.0* > gsr-baza-2026-12-22-2100.dump`
3. **Faylni serverga tashlang va butunligini tekshiring.** Kompyuteringizdan:
   `scp gsr-baza-2026-12-22-2100.dump root@<IP>:/root/gsr/`, keyin serverda — birinchi
   qatorga **o'z faylingiz nomini** yozing:

```bash
cd /root/gsr
FAYL=gsr-baza-2026-12-22-2100.dump
docker compose exec -T postgres rm -f /tmp/restore.dump
docker compose cp "$FAYL" postgres:/tmp/restore.dump && docker compose exec -T postgres pg_restore -f /dev/null /tmp/restore.dump && echo "FAYL BUTUN"
```

   **«FAYL BUTUN» chiqmasa, to'xtang**: nom noto'g'ri yozilgan yoki qismlardan biri
   yetishmaydi. Bazaga hali hech narsa bo'lmadi.

4. **Bazani almashtiring.** ⚠️ Serverdagi hozirgi baza **butunlay o'chadi**. Agar unda
   kerakli narsa bo'lsa, avval undan zaxira oling: `docker compose exec -T backup /backup.sh`.

```bash
# Ilova to'xtaydi; fayl butun bo'lmasa, baza o'chirilmaydi; bo'sh bazaga tiklanadi —
# ustidan tiklansa, eski va yangi yozuvlar aralashib ketadi
docker compose --profile telegram stop app tg-listen
docker compose exec -T postgres pg_restore -f /dev/null /tmp/restore.dump && docker compose exec -T postgres psql -U gsr -d postgres -c 'DROP DATABASE gsr WITH (FORCE)' -c 'CREATE DATABASE gsr' && docker compose exec -T postgres pg_restore -U gsr -d gsr --no-owner /tmp/restore.dump && echo "BAZA TIKLANDI"
```

   **Faqat «BAZA TIKLANDI» chiqsa**, davom eting: migratsiya, yangi zaxira, keyin ilova.

```bash
docker compose run --rm migrate
# Yangi server o'zining BO'SH bazasidan olgan zaxiralarni chetga suring, tiklanganidan yangisini oling
docker compose exec -T backup sh -c 'mkdir -p /backups/eski && mv /backups/gsr-*.dump /backups/eski/ 2>/dev/null; /backup.sh'
docker compose --profile https --profile telegram up -d
docker compose exec -T postgres rm -f /tmp/restore.dump
```

   Tiklangach, `gsr-baza-….dump` faylini `/root/gsr` dan o'chirib tashlang.

5. **Suratlarni qaytaring** — S3 yoki Drive sozlangan bo'lsa, va faqat baza
   tiklangandan KEYIN (fayl nomlari bazadagi yozuvlar bilan bog'lanadi):

```bash
docker compose run --rm migrate pnpm restore-objects --thumbs
```

`--thumbs` kichraytirilgan nusxalarni qayta yasaydi. Ular zaxirada yo'q,
chunki asl rasmdan qayta yasaladi — shuning uchun zaxira ikki barobar
kichik.

> Tiklashdagi `--no-owner` tufayli dump har qanday postgres'ga tushadi — `gsr`
> roli bo'lmagan mashinaga ham.

> Dump ichida jadval huquqlari bor, lekin **`gsr_ai_reader` roli klasterga
> tegishli** va dump bilan ko'chmaydi — uni 1-qadam yaratadi (tizim birinchi marta
> ko'tarilganda). 1-qadamsiz tiklansa, `role "gsr_ai_reader" does not exist` degan
> qatorlar chiqadi va «BAZA TIKLANDI» yozilmaydi: ma'lumotlar to'liq tushgan bo'ladi, lekin avval 1-qadamni
> bajarib, 4-qadamni qaytadan qilgan ma'qul.
> U bo'lmasa AI yordamchining tahlil (SQL) qismi ishlamaydi va buni o'zi
> halol aytadi («fence unavailable»); qolgan hamma narsa ishlayveradi.

## Tiklash mashqi (fire drill)

Har yakshanba tizim oxirgi dump'ni tekshiradi. Ilova konteynerida
`pg_restore` yo'q, shuning uchun u yerda **to'liq tiklash o'tkazilmaydi** —
uning o'rniga fayl **haqiqatan pg_dump formatida ekani** va **kutilmaganda
kichrayib qolmagani** tekshiriladi (bu ikkinchisi muhim: yarim bo'sh dump
fayl sifatida mutlaqo soz ko'rinadi).

To'liq mashqni yiliga bir-ikki marta **qo'lda** o'tkazing — bu zaxirangiz
haqiqatan ishlashining yagona isboti:

```bash
docker compose cp <oxirgi dump> postgres:/tmp/drill.dump
docker compose exec postgres psql -U gsr -c "CREATE DATABASE gsr_drill"
docker compose exec postgres pg_restore -U gsr -d gsr_drill --no-owner /tmp/drill.dump
docker compose exec postgres psql -U gsr -d gsr_drill -c "select count(*) from clients"
docker compose exec postgres psql -U gsr -c "DROP DATABASE gsr_drill"
```

Oxirgi qator — **mijozlar soni**. U bugungi songa yaqin bo'lsa, zaxira soz.

## Kim dump oladi

Hammasi bitta papka (`/backups`) bilan ishlaydi:

1. **`backup` konteyneri** (postgres:16) — ishga tushganda bittasini, keyin har kuni
   **21:00 da** (Toshkent) oladi; olinmasa, 10 daqiqadan keyin yana urinadi. Diskda joy
   kam bo'lsa olmaydi: baza ham shu diskda, disk to'lsa baza to'xtaydi. Ilova o'chib
   qolsa ham ishlaydi. **Amalda ishlaydigani shu.**
2. **Ilovaning kechki ishi** — o'sha faylni Telegramga olib boradi (har 10 daqiqada
   qaraydi, shuning uchun 21:00 da deploy bo'lib qolsa ham fayl yo'qolmaydi).
3. **Ilovaning tungi ishi** — o'zi dump olishga urinadi; ilova obrazida
   postgres asboblari yo'q, shuning uchun u **1-punktdagi dump'ni oladi** va
   tashqi omborga yuboradi.

Ya'ni: birinchisi olsa ham, olmasa ham — **uchinchisi 26 soat ichida yangi
dump topolmasa Telegram'ga xato yozadi.** Shu bilan birinchisining jimgina
buzilib qolishi ham ko'rinadi.
