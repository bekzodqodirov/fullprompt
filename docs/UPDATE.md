# Production yangilash (real ma'lumotlar bilan)

> Serverda ishlab turgan tizimni yangilash tartibi. Ma'lumotlar saqlanadi —
> migratsiyalar faqat yangi jadval/ustun qo'shadi, seed esa mavjud
> foydalanuvchi/klient/prixodlarga tegmaydi (parollar ham o'zgarmaydi).

## 1. Zaxira nusxa (majburiy, 20 soniya)

```bash
cd ~/gsr                    # loyiha papkasi
docker compose exec -T backup /backup.sh
docker compose exec -T backup sh -c 'ls -lh /backups | tail -3'
```

Yangi `gsr-YYYYMMDD-HHMMSS.dump` fayli ko'rinishi kerak (o'lchami 0 bo'lmasin).

`backup` xizmatida faqat `exec` ishlating, `run` emas: `run` har kecha zaxira oladigan IKKINCHI nusxani yoqib, o'sha
yerda osilib qolishi mumkin (DECISIONS #1917). `docker compose ps -a` da `gsr-backup-run-…` turgan bo'lsa, u shundan
qolgan; `docker rm -f <nomi>` bilan o'chiriladi — zaxira fayllari alohida joyda, ularga tegmaydi.
Nusxani kompyuteringizga ham olib qo'ying:

```bash
docker compose cp backup:/backups ./backup-$(date +%F)
```

## 2. Yangi kodni olish

```bash
git pull
```

Chiqqan ro'yxatda `src/modules/platform/db/migrations/` ostida yangi `.sql`
fayllar bo'lsa — bu normal, ular 3-qadamda avtomatik qo'llanadi.

## 3. Yangilash

```bash
docker compose build migrate
docker compose --profile https up -d --build
```

Birinchi qator kodni bir marta quradi, ikkinchisi o'sha natijani qayta
ishlatadi — og'ir qurish serverda faqat bir marta yuradi. 2026-09-29 dagi
deploy qurish paytida xotira yetmay to'xtagan edi (DECISIONS #1223).

> **Qurish «Corepack is about to download … registry.npmjs.org …» va
> `ConnectTimeoutError` bilan to'xtasa** — server npm saytiga ulana olmayapti.
> Sayt bu paytda eski versiyada ishlab turadi: yangi versiya qurilmaguncha
> hech bir konteyner almashtirilmaydi. 2026-09-29 dan boshlab faqat kod
> o'zgargan yangilanish npm'ga murojaat qilmaydi (DECISIONS #1228). npm
> faqat quyidagi hollarda kerak bo'ladi: `package.json` o'zgargan bo'lsa
> (yangi buyruq qo'shilgani ham hisob), `pnpm-lock.yaml` o'zgargan bo'lsa,
> Docker Hub'da `node:22-slim` yangilangan bo'lsa yoki build keshi
> tozalangan bo'lsa. Unda ulanishni tekshiring va bir necha daqiqadan keyin
> qayta urining:
> `curl -sS -m 15 -o /dev/null -w '%{http_code}\n' https://registry.npmjs.org/`
> → `200` chiqsa, qurishni qaytaring.

Nima bo'ladi: yangi image quriladi → `migrate` xizmati migratsiyalarni
qo'llaydi va seedni ishga tushiradi (yangi ruxsatlar shu yerda tarqaladi) →
ilova qayta ishga tushadi. Umumiy vaqt: 2-5 daqiqa, sayt shu davrda qisqa
uzilishi mumkin.

> `--profile https` — domen/HTTPS bilan ishlayotgan server uchun. Agar
> HTTPS'siz ishlatayotgan bo'lsangiz, profilsiz `docker compose up -d --build`.

## 4. Tekshirish

```bash
# 1) MIGRATSIYALAR QO'LLANDIMI — buni birinchi sanang. Yarim qo'llangan
#    deployda ilova ko'tariladi, lekin mijoz kitobi, ostatka va /o/<kod>
#    xato sahifasini ko'rsatadi (52-raund).
docker compose exec -T postgres psql -U gsr -d gsr \
  -tAc "select count(*) from drizzle.__drizzle_migrations"
#    ==> repodagi migratsiya fayllari soniga TENG bo'lishi shart:
#        ls src/modules/platform/db/migrations/*.sql | wc -l
#    Kam chiqsa: docker compose run --rm migrate  (va CHIQISHINI o'qing)

# 2) `ps` emas, `ps -a` — `migrate` ishini tugatib chiqib ketgan, shuning
#    uchun oddiy `ps` da ko'rinmaydi va xatosi ham ko'rinmaydi.
docker compose ps -a                 # hammasi Up, migrate = Exited (0)
docker compose logs --tail=40 app    # xatolik yo'qligiga ishonch

# 3) Yangi kod chindan ketdimi. Migratsiyasiz raundda sanash hech nimani
#    tekshirmaydi (to'rtinchi deploy tuzog'i) — build vaqtini o'qing.
curl -s https://gsrwms.uz/api/version; echo
```

> `tg-listen` (Telegram ko'prigi) `telegram` profilida, shuning uchun
> `--profile https up -d --build` unga TEGMAYDI — u eski image bilan ishlab
> turadi. Kod o'zgargan raundda uni ham yangilang:
> `docker compose --profile telegram up -d --build tg-listen`, keyin bir
> daqiqa `docker compose --profile telegram logs -f tg-listen`.

Brauzerda: saytni **Ctrl+F5** bilan oching → **Profil** sahifasi pastida
`build: ...` sanasi bugungi bo'lsin. Keyin bitta prixod va bitta partiyani
ochib ko'ring.

### Balans hisoboti (Balansni ochishdan OLDIN)

Balansda «Narxi hali yozilmagan yukka sarflangan» qatori paydo bo'lgan
deploydan keyin (U03) — Balansni ochishdan oldin shu buyruqni yurgizing va
chiqqan matnni chatga tashlang:

```bash
docker compose run --rm migrate pnpm balans-hisobot
```

U faqat o'qiydi — bazaga hech narsa yozmaydi (har bir ulanish «read only»
rejimida ochiladi). Balansning har bir qatorini, yangi qatorning hisobini
ikkala qoida bo'yicha (kartadagi narx), topshirishdagi taqiqdan oldin
narxsiz topshirilgan yukni va qatorga kirmagan hamma narsani chiqaradi.
Bir necha qator bir kunda o'zgaradi — shu hisobot bilan har bir qatorning
raqamini oldindan bilasiz.

### Zavod reysi tekshiruvi (0133 — «zavod reysi yopiladi»)

Shu raunddan keyin zavod reysi yopiladi va prixod qaysi qatorni qabul
qilganini eslab qoladi (`docs/ZAVOD-YOPISH.md`). Eski ekranlar nima qoldirib
ketganini faqat sizning bazangiz biladi — shuning uchun:

1. **Migratsiyalar 134 bo'lishi shart** (yuqoridagi sanash). Kam chiqsa —
   davom etmang, avval `docker compose run --rm migrate` va uning chiqishini
   o'qing.
2. **Tekshiruvni yurgizing** — faqat o'qiydi, bazaga hech narsa yozmaydi
   (ulanish «read only» rejimida ochiladi):

   ```bash
   docker compose run --rm migrate pnpm exec tsx scripts/zavod-tekshir.ts
   ```

   Chiqqan matnni to'liq chatga tashlang. Besh ro'yxat:
   1. bitta qatorni bir nechta tirik prixod qabul qilgan — yuk ikki marta
      qabul qilingan bo'lishi mumkin;
   2. ochiq reyslardagi qabul qilinmagan qatorlar (logist qabul qiladi yoki
      «Reysni yopish» bilan sababini yozib yopadi), yonida — skladda ALLAQACHON
      turgan, reysga bog'lanmagan prixodlar: «biriktiring, qayta qabul
      qilmang»;
   3. reysga bog'langan, lekin hech bir qatorga javob bermaydigan prixodlar;
   4. **ehtimol**: qabul qilingan qator egasining shu skladdagi, reysga
      bog'lanmagan prixodi — zavoddan olingandan keyingi 21 kun ichida, reys
      orqali qabul qilinishidan OLDIN ham, KEYIN ham. Eski ekranda eng ko'p
      uchragan ikki marta qabul aynan shu: yuk avval oddiy prixod bilan
      qabul qilingan, reys esa ro'yxatda qolgan va yana «Qabul qilish»
      bosilgan. Har satrda zavod/haydovchi sanog'i va ikkala prixodning
      karobka soni — egizakmi yoki alohida yukmi, odam hal qiladi;
   5. yopilgan reys: xarajat bor, tirik prixod yo'q — pul hech bir karobkaga
      tushmagan (yuksiz qo'lda yopilgan reys yoki deploydan oldingi holat;
      endi yopilgan reysning yagona prixodini bekor qilish yoki reysdan
      ajratish rad etiladi).

   **Bu besh ro'yxat egasiga o'qib berilmaguncha hech kim «tuzatildi»
   demaydi.** Skript hech narsani o'zi hal qilmaydi: ikki prixoddan qaysi biri
   haqiqiysini faqat odam biladi.
3. **Deploy oynasi — bir marta, deploydan darhol keyin.** Migratsiya yurgan
   daqiqalarda sayt hali ESKI kodda ishlaydi; o'sha paytda reysga bog'langan
   prixod qaysi qatorni qabul qilganini eslab qolmagan bo'ladi. U 3-ro'yxatda
   «egasining qatori hali ochiq — bog‘lanish eslab qolinmagan» deb chiqadi.
   Shunday prixod chiqsa, quyidagini **bir marta** yurgizing — u migratsiyaning
   o'z eslab qolish qadamini faqat eslab qolinmagan TIRIK bog'langan
   prixodlar uchun qaytaradi, keyin hamma qatori qabul qilingan reyslarni
   yopadi (ikkalasi ham qayta yurgizilsa hech narsa o'zgarmaydi):

   ```bash
   docker compose exec -T postgres psql -U gsr -d gsr -v ON_ERROR_STOP=1 <<'SQL'
   BEGIN;
   -- ZAVOD-HEAL-MEMORY-BEGIN
   INSERT INTO "pickup_line_receipts" ("line_id", "receipt_id", "created_at")
   SELECT pl."id", r."id", coalesce(r."confirmed_at", r."created_at")
     FROM "receipts" r
     JOIN "pickup_lines" pl ON pl."stop_id" = r."pickup_stop_id"
    WHERE r."pickup_stop_id" IS NOT NULL
      AND r."voided_at" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "pickup_line_receipts" had WHERE had."receipt_id" = r."id")
      AND CASE WHEN EXISTS (SELECT 1 FROM "pickup_lines" ml
                             WHERE ml."stop_id" = pl."stop_id" AND ml."client_id" IS NULL
                               AND btrim(coalesce(ml."marking", '')) <> ''
                               AND lower(btrim(ml."marking")) = lower(btrim(r."unclaimed_marking")))
               THEN pl."client_id" IS NULL
                    AND lower(btrim(coalesce(pl."marking", ''))) = lower(btrim(r."unclaimed_marking"))
               ELSE pl."client_id" IS NOT NULL AND pl."client_id" = r."client_id"
          END
   ON CONFLICT DO NOTHING;
   -- ZAVOD-HEAL-MEMORY-END
   -- ZAVOD-HEAL-CLOSE-BEGIN
   WITH "closing" AS (
     SELECT p."id", p."status" AS "was", p."dest_warehouse_id",
            (SELECT max(coalesce(r."confirmed_at", r."created_at"))
               FROM "pickup_stops" ps
               JOIN "pickup_lines" pl ON pl."stop_id" = ps."id"
               JOIN "pickup_line_receipts" plr ON plr."line_id" = pl."id"
               JOIN "receipts" r ON r."id" = plr."receipt_id" AND r."voided_at" IS NULL
              WHERE ps."pickup_id" = p."id") AS "at"
       FROM "pickups" p
      WHERE p."status" IN ('planned', 'on_road', 'arrived')
        AND EXISTS (
          SELECT 1 FROM "pickup_stops" ps
            JOIN "pickup_lines" pl ON pl."stop_id" = ps."id"
           WHERE ps."pickup_id" = p."id"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "pickup_stops" ps
            JOIN "pickup_lines" pl ON pl."stop_id" = ps."id"
           WHERE ps."pickup_id" = p."id"
             AND NOT EXISTS (
               SELECT 1 FROM "pickup_line_receipts" plr
                 JOIN "receipts" r ON r."id" = plr."receipt_id" AND r."voided_at" IS NULL
                WHERE plr."line_id" = pl."id"
             )
        )
   ), "closed" AS (
     UPDATE "pickups" p
        SET "status" = 'closed',
            "close_kind" = 'auto',
            "closed_at" = c."at",
            "updated_at" = now()
       FROM "closing" c
      WHERE p."id" = c."id"
     RETURNING p."id", c."was", p."dest_warehouse_id"
   )
   INSERT INTO "audit_log" ("entity_type", "entity_id", "action", "before", "after", "warehouse_id")
   SELECT 'pickup', c."id", 'status_change',
          jsonb_build_object('status', c."was"),
          jsonb_build_object('status', 'closed', 'closeKind', 'auto', 'backfill', true),
          c."dest_warehouse_id"
     FROM "closed" c;
   -- ZAVOD-HEAL-CLOSE-END
   COMMIT;
   SQL
   ```

   `INSERT 0 N` qatorlarini o'qing: birinchisi — nechta qator eslab qolindi,
   ikkinchisi — nechta reys yopildi. Keyin 2-qadamdagi tekshiruvni **qayta**
   yurgizing: o'sha prixodlar 3-ro'yxatdan chiqishi kerak; agar u ikkinchi
   qabul bo'lsa, endi 1-ro'yxatda ko'rinadi.

   **Faqat deploydan darhol keyin, logistlar kartadan prixod bog'lashni
   boshlamasidan oldin.** Yangi kod ham ba'zan qatorsiz bog'laydi (bir egada
   ikkita ochiq qator bo'lsa, qaysi biri kelganini odam tanlaydi) — keyinroq
   yurgizilsa, bu buyruq o'sha joyda odam o'rniga taxmin qiladi.

## 5. Demo hisoblarni yopish (bir marta)

Server birinchi marta bo'sh bazadan ko'tarilgani uchun unda demo hisoblar
(`+998900000001…011`, paroli `demo1234`) qolgan bo'lishi mumkin. Ularni
tekshirish va yopish:

```bash
docker compose run --rm migrate pnpm demo-users            # faqat ro'yxat
docker compose run --rm migrate pnpm demo-users --disable  # yopish
```

Skript **paroli o'zgartirilgan** hisoblarga tegmaydi (ular ishlatilyapti
degani) va oxirgi faol super-adminni ham qoldiradi — o'sha hisobning
parolini saytdan o'zgartirib qo'ying. Yopilgan hisob kira olmaydi, ochiq
sessiyalari ham uziladi.

> Yangi versiyada seed demo hisoblarni **faqat bo'sh bazaga** yozadi, shuning
> uchun yopgan/o'chirgan hisoblaringiz keyingi yangilanishlarda qaytmaydi.

## 6. Haydovchi ilovasi (APK)

APK GitHub'da avtomatik yig'iladi — serverga hech narsa o'rnatilmaydi:
repo → **Actions** → **driver-apk** → oxirgi ✅ ish → **Artifacts** →
`GSRDriver-apk`. Batafsil: `apps/driver-android/README.md`.

> **Muhim:** har bir CI yig'ilishi APK'ni yangi kalit bilan imzolaydi, shuning
> uchun yangi versiyani eskisining **ustiga o'rnatib bo'lmaydi** (Android
> "imzo mos kelmadi" deydi). Telefonda eski GSRDriver bo'lsa: avval **o'chirib
> tashlang**, keyin yangisini o'rnating va reys kodini qaytadan kiriting.
> Ilova har reysda skladda yangi kod bilan ulanadigani uchun bu qo'shimcha ish
> emas. Ustiga-ustma yangilash kerak bo'lsa — doimiy imzo kalitini GitHub
> secret sifatida qo'shish kerak, ayting, sozlab beraman.

## 7. Xarita (ixtiyoriy, bir marta)

```bash
docker compose --profile basemap run --rm basemap
docker compose up -d app
```

## Yo‘lkira: bitta jadval va har bir lot (2026-10-15) — tekshiruv tartibi

Bu raundning o‘zida migratsiya yo‘q — u yuqoridagi «zavod reysi yopiladi»
raundining 0133 si bilan bitta deployda chiqadi. **Va 2026-10-14 dagi deploy (PR #120,
migratsiya 0132) qilinmagan bo‘lsa, shu deploy uni ham olib keladi** — shuning
uchun tekshiruv ikkalasi: migratsiyalar soni VA build vaqti (yuqoridagi §4
tartibida).

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin avval `docker compose build migrate`, so‘ng
   `docker compose --profile https up -d --build`.
3. **Sonni o‘qing** — repo’dagi fayllar soniga teng bo‘lishi kerak
   (`ls src/modules/platform/db/migrations/*.sql | wc -l`, bu raundda
   **134**), #120 avval deploy qilingan bo‘lsa ham, qilinmagan bo‘lsa ham:

   ```bash
   docker compose exec -T postgres psql -U gsr -d gsr -tAc \
     "SELECT count(*) FROM drizzle.__drizzle_migrations"
   ```

   134 dan kam chiqsa — `docker compose run --rm migrate` ning o‘z chiqishini
   o‘qing va `docker compose ps -a` da `migrate` = `Exited (0)` ekanini
   tekshiring. Kam son bilan qoldirilsa, yangi kod eski bazada ishlaydi va
   har bir mashinada «server yangilanmagan» chiqadi.
4. **Build vaqtini o‘qing**: `curl -s https://gsrwms.uz/api/version` —
   bugungi vaqt chiqishi kerak.
5. **Faqat shundan keyin** — bir martalik qayta bo‘lish ro‘yxati. U
   **faqat o‘qiydi** va faqat lot bo‘yicha bo‘linganda o‘zgaradigan
   hisoblarni ko‘rsatadi (yangi kod saqlagan hisoblar o‘zgarmaydi, ular
   ro‘yxatga tushmaydi):

   ```bash
   docker compose run --rm migrate pnpm exec tsx scripts/freight-resplit.ts
   ```

   **«0 ta hisob o‘zgaradi» chiqsa — hech narsa qilinmaydi** (kutilgani shu:
   0132 da skladlarga ustun yozilmagan edi). Ro‘yxat chiqsa — bir marta lot
   bo‘yicha qayta bo‘ling (summa, kurs, kassa, kontragent qarzi, saqlangan
   tarif nusxasi o‘zgarmaydi; eski «Qashqar» ustunida saqlangan hisob o‘z
   ustunida qoladi va faqat lot bo‘yicha bo‘linadi):

   ```bash
   docker compose run --rm migrate pnpm exec tsx scripts/freight-resplit.ts --apply
   ```

   `--apply` dan keyin skript bazada AYNAN yozilganini o‘qib chiqaradi;
   «⚠ changed since the list was read» chiqsa — ro‘yxatni qayta oling.
   Ro‘yxatda `HELD (GS…-B)` degan qator bo‘lsa — o‘sha lot 1 kubga 10 kg dan
   yengil yoki kub/kg yozilmagan: lot prixod kartasida to‘g‘rilanmaguncha bu
   mashinaning yo‘lkirasi hech kimning tannarxiga tushmaydi (⚠ bilan ko‘rinib
   turadi). Lotni to‘g‘rilang — hisob o‘zi bo‘linadi.
6. **/admin/tarif ni oching** — tepada ⚠ bo‘lmasligi kerak. ⚠ chiqsa,
   «Yiwu / Guangzhou → Toshkent» ustunida teshik yoki ikki qatorga tushgan
   zichlik bor: shu holatda yo‘lkira hech bir mashinada tarif bo‘yicha
   bo‘linmaydi, ⚠ qaysi sanadan va qaysi zichlik ekanini aytadi.

`package.json` buyrug‘i qilinmagani ataylab: `package.json` o‘zgarsa image
qurilishi npm saytiga ulanadi (DECISIONS #1228).

## Jamoa guruhi (2026-10-20, 0134) — tekshiruv tartibi

Bu raundda migratsiya bor: **0134** — deploydan keyin son **135** bo‘ladi.
Yuqoridagi «134 bo‘lishi shart» qatorlari o‘z raundlari uchun yozilgan; bu
deploydan keyin to‘g‘ri son — repo’dagi fayllar soni
(`ls src/modules/platform/db/migrations/*.sql | wc -l`, ya’ni **135**).

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin avval `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`
   (bot app ichida ishlaydi — u ham qayta quriladi).
3. Sonni o‘qing — **135**. Kam chiqsa, `docker compose run --rm migrate` ning
   o‘z chiqishini o‘qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Telegramda botni hodimlar guruhiga **o‘zingiz** qo‘shing, keyin Boshqaruv →
   «Jamoa guruhi» → «Sinov xabari». Guruhda xabar chiqmasa, sahifadagi
   xabarlar ro‘yxatidagi xatoni o‘qing va
   `docker compose logs --since 10m app | grep staff-group` ni yuboring.

## Uch band (2026-10-27, 0136) — tekshiruv tartibi

Bu raundda migratsiya bor: **0136** — deploydan keyin son **137** bo‘ladi
(repo’dagi fayllar soni: `ls src/modules/platform/db/migrations/*.sql | wc -l`).

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin avval `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build` —
   **tg-listen ham qayta qurilsin**: sayt va reklama lidlarining «shu raqamdagi
   lidga qo‘shish» qoidasi o‘zgardi.
3. Sonni o‘qing — **137**. Kam chiqsa, `docker compose run --rm migrate` ning
   o‘z chiqishini o‘qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Sinov: CRM’da bitta lidni mavjud mijoz kodiga «Yutildi» qiling — «bu kodda lid
   bor» demasligi va yangi bitim ochishi kerak.

## AI sotuvchi tayyor matnlari va to‘xtatish tugmasi (2026-12-24, 0171) — tekshiruv tartibi

Migratsiya **0171**. **tg-listen albatta qayta qurilsin.** Tayyor matnlar **o‘chiq** chiqadi.

1. Zaxira, `git pull`, keyin: `docker compose build migrate && docker compose --profile telegram --profile https up -d --build`
2. Sanang: `docker compose exec -T postgres psql -U gsr -d gsr -tAc 'select count(*) from drizzle.__drizzle_migrations'` va
   `ls src/modules/platform/db/migrations/*.sql | wc -l` — ikkala son teng; `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
3. «Suhbatlar → AI sotuvchi → Huquqlar» → «Tayyor matnlar»: har tilni o‘qib «Tasdiqlash»ni bosing. Forscha va xitoycha
   matn ostida o‘zbekcha ma’nosi bor.
4. «Tayyor matnlarni yoqish». O‘zingizning boshqa raqamingizdan narx va manzil so‘rab ko‘ring.
5. «⛔ Narxlarni to‘xtatish»ni bosib, narx so‘rang: karta sizga kelishi va o‘zi ketmasligi kerak. Keyin qayta yoqing.

**O‘chirish:** «Tayyor matnlar» → «O‘chirish»: AI avvalgidek yozadi.

## AI sotuvchi chegirma, qarz va «to‘ladim» (2026-12-24, 0170) — tekshiruv tartibi

Migratsiya **0170**. **tg-listen albatta qayta qurilsin.** Bot ham yangilanadi (foiz tugmalari).

1. Yuqoridagi 1-4-qadamlar (zaxira, `git pull`, qurish, sanash), keyin:
   `docker compose --profile telegram --profile https up -d --build`
2. Bazadagi son repodagi migratsiyalar soniga teng bo‘lsin:
   `ls src/modules/platform/db/migrations/*.sql | wc -l` va
   `docker compose exec -T postgres psql -U gsr -d gsr -tAc 'select count(*) from drizzle.__drizzle_migrations'`.
3. «Suhbatlar → AI sotuvchi → Kim javob beradi» → «To‘lov cheklari»: buxgalterni tanlang. Bo‘sh qolsa, «Pul tushdimi»
   mavzusidagilarga boradi.
4. Boshqa raqamdan AI raqamiga narx so‘rang, keyin «chegirma bormi?» deb yozing. Sizga foiz tugmali karta kelishi kerak.
5. Xohlasangiz «Huquqlar» da «Mijozga qarzini aytish» ni «Nazoratda» qiling. Chegirmani AI
   o‘zi bera olmaydi, u doim sizdan so‘raydi.

**O‘chirish:** «Mijozga qarzini aytish» ni «So‘rab» ga qaytaring. Eski versiyaga qaytish mumkin: ikki yangi jadval joyida qolaveradi.

## «Yozmang» deganlar va juma tabrigi (2026-12-24, 0168) — tekshiruv tartibi

Migratsiya **0168**. **tg-listen albatta qayta qurilsin** (AI raqamini bloklagan mijozni u yozib qo‘yadi). Bot ham yangilanadi.

1. Zaxira (§1), `git pull`, `docker compose build migrate`, so‘ng ilova va tg-listen bitta buyruqda.
2. Bazadagi son `ls src/modules/platform/db/migrations/*.sql | wc -l` bilan teng; `/api/version` bugungi vaqt.
3. **Suhbatlar → AI sotuvchi → «O‘zi yozishi»**: tabrik «Tasdiqlanmagan» deb turadi, demak hech kimga bormaydi.
4. Botga o‘z raqamingizdan «menga yozmang» deb yozing. Bot «yetkazildi» deydi, ismingiz ro‘yxatda chiqadi (raqamingiz mijoz sifatida botga ulangan bo‘lsin). Keyin «Olib tashlash».
5. Tabrik kerak bo‘lsa: ikkala matnni o‘qing va «Tasdiqlash». Birinchi juma ertalab xabardagi sonni ko‘ring; kutilganidan
   ko‘p bo‘lsa «⏸ Bugun yozmasin». 14:00 dan keyin sahifadagi «Oxirgi 30 kun» qatorini o‘qing.

**0168 dan PASTGA qaytish**: avval sahifada «To‘xtatish». Jadvallar qolaveradi, eski kod ularni o‘qimaydi. Diqqat: eski kod
«yozmang» deganlarni bilmaydi, ommaviy xabar ularga ham ketadi.

## AI sotuvchi savdoni yopadi (2026-12-24, 0167) — tekshiruv tartibi

Migratsiya **0167**. **tg-listen albatta qayta qurilsin.**

1. Yuqoridagi 1-4-qadamlar (zaxira, `git pull`, qurish, sanash), keyin:
   `docker compose --profile telegram --profile https up -d --build`
2. Bazadagi son repodagi migratsiyalar soniga teng bo‘lsin:
   `ls src/modules/platform/db/migrations/*.sql | wc -l` va
   `docker compose exec -T postgres psql -U gsr -d gsr -tAc 'select count(*) from drizzle.__drizzle_migrations'`.
3. «Suhbatlar → AI sotuvchi → Sozlamalar» da «Mijozga kod ochish» ni ko‘rib chiqing (yuksiz kun, «Kutilayotgan yuk»).
4. Boshqa raqamdan AI raqamiga yuk yuborishingizni yozing va kodni kartadagi tugma bilan oching. Shu kartada
   «✖ Bekor qilish va mijozga aytish» ni bosing: raqamga «undan foydalanmang» degan xabar kelsin, mijoz kartasi o‘chsin.

**O‘chirish:** «Yuksiz kunlar» ni 0 qiling, «Kutilayotgan yuk» belgisini oling. Kod ochish «Huquqlar» da qoladi.

## AI zaxira raqamga o‘tadi (2026-12-24, 0166) — tekshiruv tartibi

Migratsiya **0166**. **tg-listen albatta qayta qurilsin.**

1. Yuqoridagi 1-4-qadamlar (zaxira, `git pull`, qurish, sanash), keyin:
   `docker compose --profile telegram --profile https up -d --build`
2. Bazadagi son repodagi migratsiyalar soniga teng bo‘lsin:
   `ls src/modules/platform/db/migrations/*.sql | wc -l` va
   `docker compose exec -T postgres psql -U gsr -d gsr -tAc 'select count(*) from drizzle.__drizzle_migrations'`.
3. «Suhbatlar → AI sotuvchi → AI ko‘rsatkichlari»: birinchi AI javobidan keyin «AI qachon o‘zgargan» qatori chiqadi.
4. Zaxira SIM hali yo‘q bo‘lsa, boshqa ish yo‘q. Bor bo‘lsa: uni alohida foydalanuvchi ostida ulang va «Zaxira raqam» da
   tanlang. **Tugmani sinash uchun bosmang**: u AI ni chindan ham ko‘chiradi.

**Raqam bloklanganda:** «AI’ni zaxira raqamga o‘tkazish» → yangi raqamni tasdiqlang → AI ni yoqing → «Xabarlar» → «Faqat AI
raqamiga yozganlar» ga yangi raqamni yozib yuboring.

**Eski versiyaga qaytish:** ko‘chishdan keyin qaytilsa, eski versiya eski raqam yutgan mijozlarni AI’niki deb bilmaydi.

## AI sotuvchi hamkasblardan so‘raydi (2026-12-23, 0165) — tekshiruv tartibi

Migratsiya **0165**. **tg-listen albatta qayta qurilsin.** Bot ham yangilanadi (`aq:` tugmalari, `/aiquti`).

1. Yuqoridagi 1-4-qadamlar (zaxira, `git pull`, qurish, sanash), keyin:
   `docker compose --profile telegram --profile https up -d --build`
2. Bazadagi son repodagi migratsiyalar soniga teng bo‘lsin:
   `ls src/modules/platform/db/migrations/*.sql | wc -l` va
   `docker compose exec -T postgres psql -U gsr -d gsr -tAc 'select count(*) from drizzle.__drizzle_migrations'`.
3. «Suhbatlar → AI sotuvchi → Kim javob beradi»: har mavzuga xodim tanlang. Har birida «xabar yetadi» yozuvi tursin.
4. «🔔 Sinov kartasi» ni har bir xodimga yuboring — Telegramiga kelsin.
5. «AI savollari kimga boradi» → «Mavzuning o‘z xodimlariga».
6. Boshqa raqamdan AI raqamiga «yukim qayerda, nega kechikdi?» deb yozing. Karta logistga boradi, uning javobi mijozga ketadi.

**O‘chirish:** 5-qadamni «Rahbar va o‘rinbosarga» ga qaytaring. Eski versiyaga qaytishdan oldin ham shunday qiling: ochiq
savollar bazada qoladi, lekin eski versiya xodimlarning tugmalarini bilmaydi.

## AI sotuvchi narxni oxirigacha aytadi (2026-12-23, 0164) — tekshiruv tartibi

Migratsiya **0164**: deploydan keyin son **165**. **tg-listen albatta qayta qurilsin.**

1. Yuqoridagi 1-4-qadamlar (zaxira, `git pull`, qurish, sanash), keyin:
   `docker compose --profile telegram --profile https up -d --build`
2. Sanang: `docker compose exec -T postgres psql -U gsr -d gsr -tAc 'select count(*) from drizzle.__drizzle_migrations'` → **165**.
3. «Suhbatlar → AI sotuvchi → Sozlamalar → Aytilgan narx» ni ko‘rib chiqing (kartaga yozish, PDF, necha kun, saqlanadigan farq).
4. Boshqa raqamdan AI raqamiga narx so‘rang. Javob ketgach lid kartasida «AI aytgan narx» chiqishi kerak.

**O‘chirish:** 3-qadamdagi «Jadval narxini … yozsin» va «PDF ham borsin» belgilarini olib tashlang.

## AI hodim sifatida o‘lchanadi (2026-12-23, 0163) — tekshiruv tartibi

Migratsiya: **0163**, son **164** bo‘ladi; `curl -s https://gsrwms.uz/api/version` BUGUNGI vaqtni ko‘rsatishi kerak. Hech
qanday sozlama o‘zi almashmaydi.

1. «AI sotuvchi» → «Ko‘rsatkichlar» ochilsin. AI hali kam gaplashgan bo‘lsa «kam ma’lumot» deyishi to‘g‘ri.
2. «AI sotuvchi» → «AI mijozlari kimniki»: tanlov «oddiy sotuvchidek» turishi kerak.
3. «Birinchi yukdan keyin xodimga o‘tadi» ni tanlasangiz, avval «Kim javob beradi» da «AI mijozlari kimga beriladi»
   ro‘yxatini to‘ldiring: bo‘sh bo‘lsa mijoz AIda qoladi va sizga kuniga bir marta xabar keladi.
4. Birinchi haftalik xabar keyingi dushanba 09:10 da keladi.

Orqaga qaytish: eski versiya yangi jadvalni ko‘rmaydi, hech narsani o‘chirish shart emas. Tanlov «sotuvchidek» dan boshqa
bo‘lgan bo‘lsa, eski versiya AI ni yana oddiy sotuvchidek hisoblaydi.

## AI sotuvchi «Huquqlar» va javob tekshiruvchisi (2026-12-23, 0162) — tekshiruv tartibi

Migratsiya **0162**: deploydan keyin son **163**. **tg-listen albatta qayta qurilsin.** Tekshiruvchi **o‘chiq** chiqadi.

1. Zaxira, `git pull`, keyin: `docker compose build migrate && docker compose --profile telegram --profile https up -d --build`
2. Sanang: `docker compose exec -T postgres psql -U gsr -d gsr -tAc 'select count(*) from drizzle.__drizzle_migrations'` → **163**;
   `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
3. «Suhbatlar → AI sotuvchi → Huquqlar» ochilsin. Hech narsa tanlanmasa, AI avvalgidek ishlaydi.
4. Shu sahifada «Javob tekshiruvchisi»ni yoqing → «Saqlash».
5. O‘lchov. Avval necha marta so‘rashini ko‘ring (pul ketmaydi):
   `docker compose run --rm migrate pnpm exec tsx scripts/agent-guard-exam.ts`
   Keyin ishga tushiring (3030 ta pullik so‘rov; avval 200 tasini sinab ko‘ring):
   `docker compose run --rm migrate pnpm exec tsx scripts/agent-guard-exam.ts --yes --max-calls 200`
   Oxirida davom ettirish buyrug‘i chiqadi (`--run …`), to‘xtagan joyidan ketadi.
6. Natija: `docker compose run --rm migrate pnpm exec tsx scripts/agent-guard-report.ts` — chiqqanini menga yuboring.

**O‘chirish:** 4-qadamdagi belgini oling. Huquqni qaytarish: o‘sha qatorda «O‘zi»ni tanlang.

## AI sotuvchi fayllarni o‘qiydi (2026-12-23, 0160) — tekshiruv tartibi

Migratsiya **0160**: deploydan keyin son **161**. **tg-listen albatta qayta qurilsin.** O‘qish **o‘chiq** chiqadi.

1. Yuqoridagi 1-4-qadamlar (zaxira, `git pull`, qurish, sanash), keyin:
   `docker compose --profile telegram --profile https up -d --build`
2. Sanang: `docker compose exec -T postgres psql -U gsr -d gsr -tAc 'select count(*) from drizzle.__drizzle_migrations'` → **161**.
3. «Suhbatlar → AI sotuvchi → Sozlamalar → Fayllarni o‘qish»: «Mijoz yuborgan fayllarni AI o‘qisin» ni belgilang → «Saqlash».
4. Boshqa raqamdan AI raqamiga bitta packing list yuboring. «Faylingizdan shunday o‘qidim…» kelishi kerak; «ha» deb yozing.
5. Suhbatda fayl ostida «👁 packing list · …» chiqadi. Logda: `docker compose logs --since 10m app | grep agent-read`

**O‘chirish:** 3-qadamdagi belgini olib tashlang — hammasi avvalgidek ishlaydi, hech narsa qaytarilmaydi.

## AI sotuvchi suhbatni yuritadi (2026-12-23, 0159) — tekshiruv tartibi

Migratsiya: **0159**. Zavod reysining «Lenta»si (0158) hali deploy qilinmagan bo‘lsa, u ham shu safar birga keladi. Ikkala
holatda ham deploydan keyin son **160** bo‘ladi, `curl -s https://gsrwms.uz/api/version` BUGUNGI vaqtni ko‘rsatishi kerak.
Avval zaxira nusxa oling (1-bo‘lim).

**Bu safar hammasi BITTA buyruqda ko‘tariladi**, tg-listen bilan birga:

```
cd ~/gsr && git pull
docker compose build migrate && docker compose --profile https --profile telegram up -d --build
```

Ilova yangilanib, tg-listen eski qolsa, mijozga uch xabardan faqat birinchisi boradi va sizning javoblaringiz ketmaydi;
sahifa buni ko‘rsatmaydi.

1. `.env` da `SESSION_SECRET` haqiqiy tasodifiy qiymat bo‘lsin: `grep -c '^SESSION_SECRET=generate-a-long-random-string' .env`
   — **0** chiqishi kerak. Bo‘lmasa narxi yopiq kartada ✅ chiqmaydi.
2. «AI sotuvchi» → «Kim javob beradi» → «Rahbar va o‘rinbosar»: avval o‘zingiz, keyin o‘rinbosar. Belgilanmaguncha
   kartalar faqat AI egasiga boradi. Ikkalasi ham xodimlar botiga ulangan bo‘lishi kerak.
3. AI telefonida Telegram’ning salomlashuv va «yo‘qman» avto-xabarlari o‘chiq bo‘lsin: yoqilgan bo‘lsa, AI o‘sha chatni
   «odam javob berdi» deb o‘tkazib yuboradi.
4. Birinchi kun qarang: to‘xtagan javob kartasida sababi yozilgan; «❓» karta «Savollar» da ham bor; mijozga «…javobini
   shu yerga yozaman» ketgan bo‘lsa, o‘sha savol ro‘yxatda turishi shart.
5. Deploydan oldin kelgan kartani bossangiz, bir marta «eskirgan» deydi va qayta chiziladi — yana bosing.

Orqaga qaytish: avval botda **`/agent off`**. Eski versiyaga o‘tishdan OLDIN navbatda kutib turgan qismlar bekor qilinsin:

```
docker compose exec -T postgres psql -U gsr -d gsr -c "UPDATE agent_outbox SET status='cancelled', last_error='rollback' WHERE status='parked'"
```

0159 ni va uning jurnaldagi qatorini o‘chirmang: u faqat qo‘shadi, eski versiya uni ko‘rmaydi.

## AI raqamining holati va zaxira (2026-12-23, 0161) — tekshiruv tartibi

Migratsiya: **0161**, son **162**; `/api/version` BUGUNGI vaqtni ko‘rsatsin. tg-listen ham qayta qurilsin (buyruq yuqoridagi bilan bir xil).

1. «AI sotuvchi» → «Kim javob beradi»: «AI raqamining telefoni kimda» va «Zaxira telefoni kimda» qatorlarini to‘ldiring.
   Bo‘sh tursa, xabar rahbar va o‘rinbosarga boradi.
2. «AI sotuvchi» → «Sozlamalar»: «Raqam holati» va «Zaxira raqam» ko‘rinishi kerak. Raqam soz bo‘lsa, holat tugmalari chiqmaydi.
3. Zaxira raqam faqat kuzatiladi: AI undan yozmaydi va o‘tkazish tugmasi hali yo‘q.

Orqaga qaytish xavfsiz: eski versiya bu jadvalni o‘qimaydi. 0161 ni va uning jurnaldagi qatorini o‘chirmang.

## Fayllar darhol yuklanadi (2026-12-22, migratsiyasiz) — tekshiruv tartibi

O‘zining migratsiyasi YO‘Q; pastdagi 0155, 0156 va «Lenta»ning 0157 migratsiyasi bilan birga chiqadi, son **158** bo‘ladi. Kod yangilanishi: `curl -s https://gsrwms.uz/api/version` BUGUNGI vaqtni
ko‘rsatishi kerak. **tg-listen ham qayta qurilsin**
(`docker compose --profile https --profile telegram up -d --build`).

- **Sinov (2 daqiqa, telefonda va kompyuterda):** bitta partiyaning invoysini bosing — yangi oyna ochilmaydi, fayl
  «TAS-012 01A123BC invoys.xlsx» kabi nom bilan tushadi. Prixoddagi rasmni bosing — kattalashadi, pastida
  «⬇️ Yuklab olish» turadi.
- Eski ekran ochiq turgan bo‘lsa, sahifani bir marta yangilang.

## Tarkib xitoycha, mijoz invoysi (2026-12-22, 0155) — tekshiruv tartibi

Bitta migratsiya: **0155** — deploydan keyin son **156** bo‘ladi, `curl -s https://gsrwms.uz/api/version` BUGUNGI vaqtni
ko‘rsatishi kerak. **tg-listen ham qayta qurilsin.** Avval zaxira nusxa oling.

1. Tarkibi bor prixodni oching: 10 daqiqa ichida tovar nomi oldida xitoychasi paydo bo‘ladi. Chiqmasa —
   `docker compose logs app | grep tarkib-zh` va serverdagi `ANTHROPIC_API_KEY`ni tekshiring (kalitsiz tarjimonning
   tekshirilmagan so‘zi turadi).
2. Rejadan agent Excelini yuklang: qatorlar «键盘 (Клавиатура)», tax refund prixodda oldida «退税 / Tax refund».
3. Prixod kartasida «Invoysni mijoz o‘zi beradi»ni bosing, faylni yuklang; mashinaning «Bojxona» bo‘limida o‘sha
   invoys turishi, bizning invoysda esa bu yuk bo‘lmasligi kerak.

Orqaga qaytish: eski kod yangi ustun va jadvalga tegmaydi, migratsiyani qaytarish shart emas.

## Zaxira har kuni Telegramga (2026-12-23, migratsiyasiz) — tekshiruv tartibi

Migratsiya yo‘q: son o‘zgarmaydi, yangi kod ketganini `/api/version` ko‘rsatadi. Bu yangilanishda **`backup` konteyneri
ham almashadi** (endi zaxirani har kuni 21:00 da oladi), buni 3-qadam o‘zi qiladi.

1. Zaxira va hajmi:
   ```bash
   cd ~/gsr && docker compose exec -T backup /backup.sh
   cd ~/gsr && docker compose exec -T backup sh -c 'ls -lh /backups | tail -3'
   ```
2. Eski «run» dan qolgan ortiqcha nusxalar bo‘lsa, o‘chiring (ro‘yxat bo‘sh chiqsa — yo‘q ekan):
   ```bash
   docker ps -a --format '{{.Names}}' | grep backup-run
   docker rm -f <chiqqan nomlar>
   ```
3. Yangilash: `git pull`, keyin
   `docker compose build migrate && docker compose --profile https --profile telegram up -d --build`
4. Zaxira konteyneri yangi tartibga o‘tganini ko‘ring — bugungi sana bilan `backup.sh: /backups/gsr-….dump (… bytes)`
   qatori chiqishi kerak:
   ```bash
   docker compose logs --tail=3 backup
   curl -s https://gsrwms.uz/api/version; echo
   ```
5. Saytda **Boshqaruv → «Zaxira nusxa»**: «Kimga» da o‘z ismingiz turganini ko‘ring (yo‘q bo‘lsa — tanlab, saqlang).
   Birinchi fayl deploydan keyin 10-15 daqiqa ichida o‘zi keladi; kutmaslik uchun «Hozir yuborish»ni bosing.
6. Ertasi kuni 21:05-21:15 da navbatdagi fayl kelishi kerak.

Keyinchalik faqat `ops/backup.sh` o‘zgargan bo‘lsa, `up -d` uni konteynerga yetkazmaydi:
`docker compose up -d --force-recreate backup`.

Faylni tiklash tartibi — `docs/BACKUP.md` → «Tiklash».

## Zavod reyslari planda (2026-12-22, 0156) — tekshiruv tartibi

1. Migratsiyalar soni repodagi fayllar soniga teng (4-bo'lim), `/api/version` bugungi vaqt.
2. Reja → «+»: sklad tanlanganda pastda «🏭 Zavoddan keladigan yuk» chiqadi (shu skladga ochiq reys bo'lsa).
3. Bitta reysni belgilab yuboring, rejada u «Zavoddan keladigan yuk» bo'limida turadi; agent Excelini oching.
4. Tasdiqlang: mashina kartasida «🏭 zavoddan kutilmoqda» qatori chiqadi.
5. O'sha reys qabul qilingandan keyin karobkalar mashinaning rejasida o'zi paydo bo'ladi.

## Yuk berish — sanab, taqiqsiz (2026-12-22, migratsiyasiz) — tekshiruv tartibi

Migratsiya YO‘Q — son o‘zgarmaydi (**155**). Kod yangilanishi: `curl -s https://gsrwms.uz/api/version` BUGUNGI vaqtni
ko‘rsatishi kerak. **tg-listen ham qayta qurilsin**
(`docker compose --profile https --profile telegram up -d --build`) — xodimlarga boradigan xabarlar o‘zgardi.

- **Darhol o‘zgaradigan narsa:** qarzdorga va narxi yozilmagan yukka hech kim to‘siq bo‘lmaydi. Narxsiz berilgan yuk
  haqida faqat buxgalterga xabar boradi — buxgalterning Telegrami ulangan bo‘lsin (Boshqaruv → Foydalanuvchilar). Ulanmagan
  bo‘lsa, xabar «Hisobotlar» huquqi bor hammaga boradi.
- **Omborlar:** Boshqaruv → Omborlar da mijozga yuk beradigan omborlarda (Toshkent, Andijon) «Bu omborda mijozga yuk beriladi» belgisi
  tursin — skladchi faqat shu omborlarda mashinani o‘zi sanab qabul qila oladi. Skladchiga ombori biriktirilgan bo‘lsin.
- **Sinov (5 daqiqa, skladchi telefonida):** «Berish»ni oching → tepada mashina raqamlari ko‘rinadi → bitta mijozni ochib,
  soniga 1 yozing → «Berish — 1 karobka» → «Akt (PDF)» ochilsin → «↩️ Qaytarish» bosib, sababini yozib qaytaring.
  «Berilganlar»da ikkalasi ham ko‘rinadi.
- **Ochiq turgan eski ekran:** deploy paytida «Berish» ekrani ochiq turgan telefonda bir marta sahifani yangilash kerak.
- **Eski Telegram xabarlari:** «Ruxsat / Yo‘q» tugmasi bosilsa, «Endi ruxsat kerak emas» deb javob beradi.
- **Mijoz kartasini bitta oching** — sababi pastdagi bo‘limda.

## Mashina raqami partiya nomi yonida (2026-12-10, migratsiyasiz) — tekshiruv tartibi

Migratsiya YO‘Q — son o‘zgarmaydi (0154 serveringizda bo‘lmasa, u bilan birga keladi: pastdagi 0154 bo‘limi, son
**155**). Kod yangilanishi: `curl -s https://gsrwms.uz/api/version` BUGUNGI vaqtni ko‘rsatishi kerak. **tg-listen ham
qayta qurilsin** (`docker compose --profile telegram up -d --build tg-listen`) — xodimlarga boradigan xabarlar
o‘zgardi.

- **Sinov:** mashina raqami yozilgan biror partiyani oching — sarlavhada nom yonida raqam belgisi chiqadi. Shu
  partiya bilan bog‘liq rejaning «Agent uchun Excel» faylida blok sarlavhasi «Партия прихода: KAS-012 [01A123BC] · …»
  ko‘rinishida bo‘ladi. Botga mashina raqamini yozing — o‘sha partiya chiqadi.
- Mashina raqami hali yozilmagan partiyalarda hech narsa o‘zgarmaydi — faqat nom chiqadi.
- **Mijoz kartasini bitta oching** (Mijozlar → istalgan mijoz). GitHub tekshiruvida bir marta qurilgan sayt mijoz
  kartasida «Произошла ошибка» bergan, keyingi qurilishda bermagan (DECISIONS #1892). Agar shu xato chiqsa — faqat
  qurish bosqichini qaytadan bajaring (npm'dan hech narsa yuklamaydi):

  ```bash
  cd ~/gsr && date > .qayta-qurish && docker compose build migrate
  cd ~/gsr && docker compose --profile https up -d --build
  ```

## Horgos — Qashqar narxi bilan (2026-12-09, migratsiyasiz) — tekshiruv tartibi

Migratsiya YO‘Q. Agar 0154 hali serveringizda bo‘lmasa, bu o‘zgarish u bilan birga keladi — pastdagi 0154 bo‘limining
qadamlarini bajaring (son **155** bo‘ladi) va 5-6-qadamlarda quyidagilarga qarang. 0154 allaqachon bor bo‘lsa — bu
oddiy kod yangilanishi: son o‘zgarmaydi, faqat `curl -s https://gsrwms.uz/api/version` BUGUNGI vaqtni ko‘rsatishi
kerak. **tg-listen ham qayta qurilsin** (`docker compose --profile telegram up -d --build tg-listen`).

- **5-qadam (faqat o‘qish skripti)** Horgos uchun shunday yozadi: «horgos — «kashgar» ustunidan o‘qiydi, 09.12.2026
  dan». Agar Horgosga ilgari o‘z narxi yozilgan bo‘lsa — 09.12.2026 gacha bo‘lgan kunlar uchun «tarix» bo‘lib qoladi,
  09.12.2026 va undan keyingi sanalisi «O‘QILMAYDI» deb chiqadi (sahifada 🗑 bor, o‘chirsangiz hech qaysi narx o‘zgarmaydi).
  Oxirgi qatorda 09.12.2026 dan boshlab muhrlangan Horgos hisob-kitoblaridan nechtasining bandi hozirgi Qashqar
  ustunida yo‘qligi yoziladi — deploydan keyin darhol, narx o‘zgartirilmasdan yurgizilsa, odatda 0.
- **6-qadam (sinov):** Horgos kartasida jadval YO‘Q — o‘rniga «🔗 Narxi «Qashqar → Toshkent» bilan bir xil — 09.12.2026
  dan» yozuvi chiqadi. Qashqar kartasida «Horgos ham shu narx bilan hisoblanadi» yozuvi bor. Botda «📦 Horgos
  skladidan → O‘zbekiston» tugmasi paydo bo‘ladi.

## Yo‘lkira tarifi — ro‘yxat bilan (2026-12-08, 0154) — tekshiruv tartibi

Bitta migratsiya bor: **0154** — deploydan keyin son **155** bo‘ladi (serveringizda hozir 154). Yangi jadval
`calc_tariff_lists` qo‘shiladi va eski tarif qatorlari **ro‘yxatlarga** aylantiriladi: har bir sanada o‘sha kuni amalda
bo‘lgan butun ustun yoziladi. Narxlar bir tiyin ham o‘zgarmaydi — o‘tgan har bir kun oldingidek hisoblanadi.
**tg-listen ham qayta qurilsin**: AI sotuvchining narxni yuborishdan oldingi tekshiruvi tarifni o‘zi o‘qiydi; eski
tg-listen yangi ro‘yxatni eski qoida bilan o‘qib, AI javoblarini to‘xtatib qo‘yishi mumkin.

1. **Zaxira (§1)**, hajmi 0 bo‘lmasin:

   ```bash
   cd ~/gsr && docker compose exec -T backup /backup.sh
   cd ~/gsr && docker compose exec -T backup sh -c 'ls -lh /backups | tail -3'
   ```

2. **PR merge qilinganidan KEYIN**:

   ```bash
   cd ~/gsr && git pull
   cd ~/gsr && ls src/modules/platform/db/migrations/*.sql | wc -l     # ==> 155
   ```

3. **Yangilash**:

   ```bash
   cd ~/gsr && docker compose build migrate
   cd ~/gsr && docker compose --profile https up -d --build
   cd ~/gsr && docker compose --profile telegram up -d --build tg-listen
   ```

   Deploy ketayotganda tarif sahifasidan narx **saqlamang**: eski kod bilan saqlangan bitta qator yangi kodda butun
   ro‘yxat bo‘lib qoladi.

4. **Tekshirish**:

   ```bash
   cd ~/gsr && docker compose exec -T postgres psql -U gsr -d gsr -tAc "select count(*) from drizzle.__drizzle_migrations"   # ==> 155
   cd ~/gsr && docker compose ps -a                 # migrate = Exited (0)
   curl -s https://gsrwms.uz/api/version; echo      # BUGUNGI vaqt
   ```

5. **Tarif qanday turibdi — faqat o‘qish** (narxlarni o‘zgartirishdan OLDIN; chiqishini menga yuboring):

   ```bash
   cd ~/gsr && docker compose run --rm migrate pnpm exec tsx scripts/tarif-royxat.ts
   ```

   Har bir yo‘nalish uchun ro‘yxatlar chiqadi: qaysi biri hozir amalda, qaysilari kelajak sanaga yozilgan (bugundan
   kiritilgan tuzatish o‘sha sanadan ishlamaydi — o‘sha ro‘yxatni ham tuzatish kerak), qaysi ustunda xato bor, va
   «⚠ RO‘YXATDA YO‘Q» — xato yozilgan yo‘nalishlar (masalan Horgos boshqacha yozilgan bo‘lsa; sahifada «→ Ko‘chirish»
   bor).

6. **Sinov:** Boshqaruv → Yo‘lkira tarifi. Yiwu/Guangzhou va Qashqar yo‘nalishlarida bitta «Hozir amalda» jadvali
   chiqishi kerak; Horgosda esa jadval o‘rniga «🔗 Narxi «Qashqar → Toshkent» bilan bir xil» yozuvi (2026-12-09 dan
   keyingi kod bilan). «✏️ Yangi narxlar» ni bosing — jadval to‘lib ochiladi; hech narsa saqlamasdan «Bekor qilish».

**Orqaga qaytarish kerak bo‘lsa:** birorta yangi ro‘yxat saqlangandan keyin bu bir tomonlama. Eski kod tarifni eski
qoida bilan o‘qiydi: yangi ro‘yxatda olib tashlangan qator eski sanadan qaytib keladi. **`drizzle.__drizzle_migrations`
dagi 0154 qatorini O‘CHIRMANG** va 0154 ni qayta yurgizmang. Eski kodda tarif sahifasidan narx kiritmang. Yangi kodga
qaytgandan keyin ustunni «✏️ Yangi narxlar» orqali bugundan qayta saqlang.

## Tax refund belgisi va bitimsiz yuk (2026-12-04, 0153) — tekshiruv tartibi

Bitta migratsiya bor: **0153** — deploydan keyin son **154** bo‘ladi (serveringizda hozir 153). To‘rtta yangi jadval
qo‘shiladi (tax refund belgisi, uning eslatmalari, «hisoblatishga yuborilgan» prixodlar, ertalabki xabar hisobi);
mavjud jadvallarning birontasiga ham ustun qo‘shilmaydi. **tg-listen ham qayta qurilsin** — u yangilangan xabar
kodini o‘z ichiga oladi.

1. **Zaxira (§1)**, hajmi 0 bo‘lmasin:

   ```bash
   cd ~/gsr && docker compose exec -T backup /backup.sh
   cd ~/gsr && docker compose exec -T backup sh -c 'ls -lh /backups | tail -3'
   ```

2. **PR merge qilinganidan KEYIN**:

   ```bash
   cd ~/gsr && git pull
   cd ~/gsr && ls src/modules/platform/db/migrations/*.sql | wc -l     # ==> 154
   ```

3. **Yangilash**:

   ```bash
   cd ~/gsr && docker compose build migrate
   cd ~/gsr && docker compose --profile https up -d --build
   cd ~/gsr && docker compose --profile telegram up -d --build tg-listen
   ```

4. **Tekshirish**:

   ```bash
   cd ~/gsr && docker compose exec -T postgres psql -U gsr -d gsr -tAc "select count(*) from drizzle.__drizzle_migrations"   # ==> 154
   cd ~/gsr && docker compose ps -a                 # migrate = Exited (0)
   curl -s https://gsrwms.uz/api/version; echo      # BUGUNGI vaqt
   ```

5. **Sinov — tax refund:** bitta Xitoydagi prixodni oching → «Bog‘lanishlar» kartasida o‘ngda «🧾 Tax refund» → belgini
   qo‘ying. Ostatka (`/stock`) da shu yuk yonida yashil «Tax refund» belgisi, «🧾» filtri ishlashi kerak. Shu yuk
   yuklanayotgan Xitoy mashinasining kartasida sariq ogohlantirish chiqadi; 10 daqiqa ichida logist va VED’ga Telegram
   keladi. Agent Excel’i va invoysda «Tax refund» ustuni och yashil. Sinovdan keyin belgini olib tashlang.
6. **Sinov — bitimsiz yuk:** «Mijozlarim» → «Bitimsiz» yorlig‘i ochilsin. Sotuvchi o‘z yukini, ofis hammasini ko‘radi.
   Ertalab 09:05 da sotuvchiga bitta xabar keladi (faqat ❌/⚠️ yuki bo‘lsa).
7. **Sinov — «🧮 Hisoblatishga yuborish»:** bitimsiz prixod kartasidagi tugma → sahifa → «Yuborish» → «✅ VEDga
   yuborildi». VED navbatida (`/hisoblash`) ish paydo bo‘ladi va boshida «📦 Prixod R-… →» yozuvi turadi.

**Orqaga qaytarish kerak bo‘lsa:** eski kod yangi jadvallarni o‘qimaydi va hech narsa buzilmaydi — jadvallarni
qoldiring; **`drizzle.__drizzle_migrations` dagi 0153 qatorini O‘CHIRMANG**. Eski kodda tax refund belgisi, bitimsiz
ro‘yxat va «🧮» tugmasi ko‘rinmaydi; qo‘yilgan belgilar bazada saqlanib turadi va yangi kodga qaytganda yana chiqadi.

## Yangi kodga manzil xabari va to‘liq «Hisob tayyor» (2026-12-03, 0152) — tekshiruv tartibi

Bitta migratsiya bor: **0152** — deploydan keyin son **153** bo‘ladi (AI sotuvchi 1a ning **0151** migratsiyasi hali
serveringizda bo‘lmasa, shu deploy ikkalasini birga qo‘yadi — son baribir **153**). Zametkalar jadvaliga bitta ustun
qo‘shiladi («🆕 Yangi mijozga yuborilsin» belgisi). Bu PR o‘zi tg-listen ni o‘zgartirmaydi; lekin pastdagi 11-22 va 1a
bo‘limlari hali bajarilmagan bo‘lsa, ulardagi **tg-listen ni qayta qurish** qadamini ham shu deployda qiling.

1. **Zaxira (§1)**, hajmi 0 bo‘lmasin:

   ```bash
   cd ~/gsr && docker compose exec -T backup /backup.sh
   cd ~/gsr && docker compose exec -T backup sh -c 'ls -lh /backups | tail -3'
   ```

2. **PR merge qilinganidan KEYIN**:

   ```bash
   cd ~/gsr && git pull
   cd ~/gsr && ls src/modules/platform/db/migrations/*.sql | wc -l     # ==> 153
   ```

3. **Yangilash**:

   ```bash
   cd ~/gsr && docker compose build migrate
   cd ~/gsr && docker compose --profile https up -d --build
   cd ~/gsr && docker compose --profile telegram up -d --build tg-listen   # 11-22 / 1a hali qilinmagan bo‘lsa
   ```

4. **Tekshirish**:

   ```bash
   cd ~/gsr && docker compose exec -T postgres psql -U gsr -d gsr -tAc "select count(*) from drizzle.__drizzle_migrations"   # ==> 153
   cd ~/gsr && docker compose ps -a                 # migrate = Exited (0)
   curl -s https://gsrwms.uz/api/version; echo      # BUGUNGI vaqt
   ```

5. **Belgini qo‘ying:** Zametkalar → «Xitoy sklad» → «🆕 Yangi mijozga yuborilsin». Belgi qo‘yilmaguncha yangi kodga
   xabar manzilsiz ketadi va sotuvchiga «⚠ Manzil zametkasi belgilanmagan» deb aytiladi. Belgi qo‘yganingizda AI
   sotuvchining bilimi haqida eslatma chiqadi — u yerdagi manzillar alohida nusxa.
6. Sinov: «+» bilan sinov mijoz oching (telefon bilan). Staff botda avval ko‘rsatma, keyin manzil xabari kelishi kerak.
   Xabar ostidagi botga ssilkani boshqa telefondan bosib ko‘ring: bot salomlashib raqam so‘raydi. Sinov mijozni keyin
   o‘chirib qo‘ying.
7. Sinov: VED bitta hisobni muhrlasin yoki «Готово» bossin — sotuvchiga mijoz, bitim yoki lid, tovarlar va $/kub bilan
   xabar kelishi kerak; tugma «↗️ Bitimni ochish» yoki «↗️ Lidni ochish» deb yoziladi.

**Orqaga qaytarish kerak bo‘lsa:** eski kod yangi ustunni o‘qimaydi va hech narsa buzilmaydi — ustunni qoldiring.
Eski kodda «🆕» belgisi ham, manzil xabari ham bo‘lmaydi; navbatda qolgan manzil xabaridan faqat sotuvchiga
ko‘rsatma qatori ketadi (manzil qismi ketmaydi) — kerak bo‘lsa, yangi kodga qaytgach kartadagi «📨» bilan qayta oling.

## AI sotuvchi: manzil, kirish kodi, eslatma (2026-11-22) — tekshiruv tartibi

Migratsiya **yo'q**, son **152** bo'lib qoladi. Shuning uchun kod yangilanganini `/api/version` dagi vaqt ko'rsatadi.
**tg-listen qayta qurilishi SHART**: kirish kodini tanish va uning logi shu konteynerda.

1. **Zaxira (§1)**, hajmi 0 bo'lmasin:

   ```bash
   cd ~/gsr && docker compose exec -T backup /backup.sh
   cd ~/gsr && docker compose exec -T backup sh -c 'ls -lh /backups | tail -3'
   ```

2. **PR merge qilinganidan KEYIN**:

   ```bash
   cd ~/gsr && git pull
   cd ~/gsr && ls src/modules/platform/db/migrations/*.sql | wc -l     # ==> 152
   ```

3. **Yangilash**:

   ```bash
   cd ~/gsr && docker compose build migrate
   cd ~/gsr && docker compose --profile https up -d --build
   ```

4. **Tekshirish**:

   ```bash
   cd ~/gsr && docker compose exec -T postgres psql -U gsr -d gsr -tAc "select count(*) from drizzle.__drizzle_migrations"   # ==> 152
   cd ~/gsr && docker compose ps -a                 # migrate = Exited (0)
   curl -s https://gsrwms.uz/api/version; echo      # BUGUNGI vaqt bo'lishi shart (migratsiya yo'q — son o'zgarmaydi)
   ```

5. **tg-listen**:

   ```bash
   cd ~/gsr && docker compose --profile telegram up -d --build tg-listen
   cd ~/gsr && docker compose --profile telegram logs -f tg-listen
   ```

   «tinglayapman: …» qatori chiqsin, keyin Ctrl+C. Telegram AI raqamiga biror xabar yuborganda logda
   `[agent] 777000 login: …` yoki `[agent] 777000 notice: …` qatori chiqadi. Unda raqam va kodlar yo'q, faqat qolip bor.
   Bu qatorni menga yuborsangiz, tanishni aniqlashtiraman:

   ```bash
   cd ~/gsr && docker compose --profile telegram logs tg-listen 2>&1 | grep "777000" | tail -5
   ```

6. **AI yoqilganini tekshiring**: «Suhbatlar → AI sotuvchi» da «ishlayapti» turibdimi?

7. **Sinov** (login'ga yozilmagan raqamdan): «Ivudan Toshkentga 3 kub 450 kg kiyim, narxi qancha?» → narx va
   rastamojka taklifi → «ha» → AI tovar soni yoki og'irligini so'raydi → «200 dona» → «hisoblatishga yubordim» →
   karta. «Hisoblatish» belgilangan bo'lsa, 2 daqiqadan keyin ish «Hisoblash (VED) → Navbat» ga o'zi tushadi; belgilanmagan
   bo'lsa, AI raqamining telefonidagi hodim botidan ✅ bosing. Ikkinchi sinov: manzilsiz, «Ivudan 3 kub 450 kg kiyim» →
   ish «Toshkent deb olindi» izohi bilan tushadi.

**Orqaga qaytarish** — kodni qaytaring va tg-listen'ni ham qayta quring. Bazada o'zgarish yo'q.

## To‘liq AI sotuvchi, 1a (2026-11-21, 0151) — tekshiruv tartibi

Bitta migratsiya bor: **0151** — deploydan keyin son **152** bo‘ladi (serveringizda hozir 151). Uchta yangi jadval:
kimga xabar boradi («Kim javob beradi»), bir marta aytiladigan signallar, kechki tekshiruv belgilari. Mavjud jadvalga
ustun qo‘shilmaydi va hech bir cheklov qayta yozilmaydi — orqaga qaytarish oson (pastda). **tg-listen QAYTA QURILISHI
SHART** (CRMdan yuborilgan javobni AI ko‘rishi, yangi sabab so‘zlari va sayt taqsimoti shu konteynerda). Deploydan
keyin bilim bazasiga **bitta buyruq** yuritiladi (avia muddati).

> Agar shu deployda boshqa raund ham bo‘lsa (PR #156 — uning migratsiyasi 0152 bo‘lib qayta raqamlanadi), son **153**
> bo‘ladi. Sonni har doim repodan o‘qing (2-qadam), eslab qolganingizdan emas.

1. **Zaxira (§1)** — hajmi 0 emasligini tekshiring:

   ```bash
   cd ~/gsr && docker compose exec -T backup /backup.sh
   cd ~/gsr && docker compose exec -T backup sh -c 'ls -lh /backups | tail -3'
   ```

   Eng yangi `gsr-YYYYMMDD-HHMMSS.dump` bugungi va o‘lchami 0 emas bo‘lsin. Bo‘lmasa — to‘xtang, davom etmang.

2. **PR merge qilinganidan KEYIN** (GitHub’da PR sahifasida binafsha «Merged»), yangi kodni oling va fayllarni sanang:

   ```bash
   cd ~/gsr && git pull
   cd ~/gsr && ls src/modules/platform/db/migrations/*.sql | wc -l     # ==> 152
   ```

   151 chiqsa — PR hali merge qilinmagan (birinchi deploy tuzog‘i): merge qiling, keyin `git pull` ni qaytaring.

3. **Yangilash** — avval `migrate`, keyin qolgani (og‘ir qurish bir marta yuradi):

   ```bash
   cd ~/gsr && docker compose build migrate
   cd ~/gsr && docker compose --profile https up -d --build
   ```

4. **Tekshirish**:

   ```bash
   cd ~/gsr && docker compose exec -T postgres psql -U gsr -d gsr -tAc "select count(*) from drizzle.__drizzle_migrations"
   #    ==> 152. Kam chiqsa: cd ~/gsr && docker compose run --rm migrate   (va CHIQISHINI o‘qing)
   cd ~/gsr && docker compose ps -a                 # hammasi Up, migrate = Exited (0)
   cd ~/gsr && docker compose logs --tail=40 app    # xatolik yo‘qligiga ishonch
   curl -s https://gsrwms.uz/api/version; echo      # bugungi vaqt
   ```

5. **tg-listen** (u `telegram` profilida — 3-qadam unga tegmaydi):

   ```bash
   cd ~/gsr && docker compose --profile telegram up -d --build tg-listen
   cd ~/gsr && docker compose --profile telegram logs -f tg-listen
   ```

   Bir daqiqa kuzating: «tinglayapman: … · +998902405077 · …» qatori chiqsin va xato bo‘lmasin. Keyin Ctrl+C.

6. **Bilim — avia muddati** (tg-listen’dan keyin, boshqa hamma narsadan oldin). Avval faqat ko‘rish, keyin yozish:

   ```bash
   cd ~/gsr && docker compose run --rm migrate pnpm exec tsx scripts/agent-seed-kb.ts            # ro‘yxatda «+ avia@2» bo‘lishi SHART
   cd ~/gsr && docker compose run --rm migrate pnpm exec tsx scripts/agent-seed-kb.ts --apply    # «inserted: … avia@2»
   ```

   Bu `avia@2` ni qo‘shadi (kun yozilmagan) va o‘zgartirilmagan eski `avia@1` ni («2–5 kun, reys bo‘lsa 2 kun») o‘chiradi.
   Bu buyruqgacha eski bilim har bir chatda «2-5 kun»ni to‘g‘ri deb hisoblatadi. Keyin ikki ish (birga):
   - «Suhbatlar → AI sotuvchi → Bilimlar»: avia haqida **o‘zingiz yozgan yoki tahrirlagan** bilimda kun soni bo‘lsa —
     kunni olib tashlang yoki o‘chiring (buyruq unga tegmaydi, u turguncha o‘sha kunlar to‘g‘ri hisoblanadi).
   - ✅ingizni kutib turgan, buyruqdan OLDIN yozilgan javoblarda «2-5» yoki «reys bo‘lsa 2 kun» bo‘lsa — ❌ yoki ✏️.

7. **Sahifa — «Suhbatlar → AI sotuvchi»** (bir martalik sozlash):
   - «Sozlamalar» → «O‘zi yuborish»: «Qaysi javoblar o‘zi ketadi» da **uchta** katak (Narx, Hisoblatish (VEDga), VED
     narxi (ustama bilan)); «AI ishonchi kamida (%)» katagi **yo‘q**; yangi uchta: «Oddiy javob kutishi (soniya)» — 0,
     «Narx kutishi (soniya)» — 120, «Kechasi (22:00–08:00) narxlar» — «jadval narxi ketadi, VED narxi ertalab».
     **«VED narxi» ni belgilamang** (ustama savoliga javobgacha).
   - «Kim javob beradi»: «Rahbar va o‘rinbosar» — birinchi o‘zingiz, ikkinchi o‘rinbosar → «Saqlash»; «Katta yuk
     signali» — kimga borsin → «Saqlash». Shu bo‘limdagi «AI akkauntining Telegrami (kartalar shu yerga keladi)»
     «ulangan» bo‘lsin.
   - «AI sotuvchining ismi» → ism → «Saqlash».
   - **AI raqamining (+998902405077) o‘z telefonidagi Telegramdan** hodim botiga bir marta `/hodim` yuboring — narx
     kartalari shu chatga keladi. Ulanmasa, narxlar hech kimning ekraniga yetmay kutib qoladi.
   - Saqlanganini tekshirish (ixtiyoriy):

     ```bash
     cd ~/gsr && docker compose exec -T postgres psql -U gsr -d gsr -c "SELECT d.topic, d.rank, u.full_name FROM agent_designations d JOIN users u ON u.id = d.user_id ORDER BY 1, 2"
     ```

8. **Birinchi kun — avval xodimlar telefonida.** Login’ga yozilmagan raqamdan (ikkinchi SIM, qarindoshning telefoni)
   yozing — xodimning o‘z raqamiga AI ataylab javob bermaydi va u hech narsani tekshirmaydi. Bitta oynada kuzating:

   ```bash
   cd ~/gsr && docker compose logs -f app | grep -E "\[agent\]"
   ```

   To‘rtta sinov, har birining kartasini o‘qing: (1) «3 kub 450 kg, narxi qancha?» → narx va oxirida «Xohlasangiz,
   rastamojkani ham alohida hisoblab beraymi?»; keyin «ha» → AI ma’lumot so‘raydi, ish «Hisoblash (VED) → Navbat»ga
   tushadi; (2) faqat rasm → bir-ikki daqiqada tayyor matn; (3) faqat ovozli xabar → tayyor matn; (4) faqat «botmisiz?» →
   «Men GSRning AI yordamchisiman; kerak bo‘lsa menejerni chaqiraman.» Keyin tg-listen logida to‘rt yuborishni ko‘ring.
   Xohlasangiz, birinchi kun «Oddiy javob kutishi» 120, birinchi ertalabki hisobotdan keyin 0.

9. **Birinchi ertalab** 08:40 — «🌅 AI sotuvchi, kecha …» xabarini birga o‘qiymiz (CHANGELOG’dagi tartibda). Ertasi kuni
   «oldin/keyin» uchun (faqat o‘qiydi, hech narsa yozmaydi):

   ```bash
   cd ~/gsr && docker compose run --rm migrate pnpm exec tsx scripts/agent-stage0.ts volume --days 7
   ```

«Saytdan so‘rovlar → AI sotuvchiga» va «AI raqamini ko‘rsatish» **o‘chiq** qoladi — 2-bosqichdan keyin o‘zingiz yoqasiz.

**Orqaga qaytarish kerak bo‘lsa** — «Agar biror narsa buzilsa» bo‘limidagidek (zaxira → eski commit → build), tg-listen’ni
ham. Uchta jadval va yangi sozlamalar eski kodga xalaqit bermaydi; **`drizzle.__drizzle_migrations` dagi 0151 qatorini
O‘CHIRMANG** — jadvallar baribir turadi, keyingi oldinga deployda 0151 qayta yurmaydi va shunday bo‘lishi kerak. Eski
kodda bilib qo‘yish kerak bo‘lgan uch narsa: (1) 1a da saqlangan «loop» / «complaint» sabablari kartada «sababi
noma’lum» bo‘lib chiqadi; (2) «Qaysi javoblar o‘zi ketadi» ni 1a da saqlagan bo‘lsangiz, eski kod to‘rtta oddiy katakni
belgilangan deb o‘qiydi — qutini oching va tekshiring; «AI ishonchi kamida (%)» o‘z qiymati bilan qaytadi; (3) `avia@2`
bilimi qoladi, eski kod o‘z kunlarini («2-5 kun») aytadi — zarari yo‘q.

## Sotuvchilar yukni, furalarni va skladlarni ko‘radi (2026-11-18, 0150) — tekshiruv tartibi

Bitta migratsiya bor: **0150** — deploydan keyin son **151** bo‘ladi. Yangi huquq `batches.view` qo‘shiladi va
**«Sales manager»** hamda **«Super admin»** rollariga beriladi (Boshqaruv → Rollar’da qo‘lda o‘zgartirilgan bo‘lsa ham).
«Admin» roliga — u qo‘lda o‘zgartirilmagan bo‘lsa yoki allaqachon furalarni ko‘ra olsa. Telegram bot qayta qurilishi
shart emas.

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin `docker compose build migrate`, so‘ng `docker compose --profile https up -d --build`.
3. Sonni o‘qing — **151**. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
4. Kim oldi — `docker compose exec -T postgres psql -U gsr -d gsr -c "SELECT r.code FROM role_permissions rp JOIN roles r
   ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.code = 'batches.view' ORDER BY 1"` —
   `admin`, `sales_manager`, `super_admin` (yoki admin’siz — yuqoridagi shart).
5. Sinov: sotuvchi bilan kiring — menyuda Ostatka, Partiyalar, Mashinalar, Xarita bor; boshqa sotuvchining mijozi
   prixodini oching — «Bitim» katagi ham, xarajat summalari ham yo‘q.

**Orqaga qaytarish kerak bo‘lsa:** eski kod `batches.view` ni tanimaydi va «Sales manager» / «Admin» rollarini
Rollar sahifasida saqlashni rad etadi (boshqa hech narsa buzilmaydi). Ikki yo‘l: qatorlarni qoldiring (kod qaytguncha
o‘sha ikki rol tahrirlanmaydi), yoki ikkalasini BIRGA o‘chiring —
`DELETE FROM permissions WHERE code = 'batches.view';` va
`DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1785190000129;` — faqat birinchisini o‘chirsangiz, keyingi
deployda 0150 qayta ishlamaydi va qo‘lda o‘zgartirilgan sotuvchi roli bu huquqni hech qachon olmaydi.

## To‘liq AI sotuvchi, 2-qism (2026-11-15, 0149) — tekshiruv tartibi

Bitta migratsiya bor: **0149** — deploydan keyin son **150** bo‘ladi. Ikkita yangi jadval (AI yozgan narxlar belgisi va
qaytarilgan hisob vazifalari), «o‘zi yuborish» turlariga «Hisoblatish» va «VED narxi» qo‘shiladi (**belgilanmagan**).
Mavjud jadvalga ustun qo‘shilmaydi. **tg-listen QAYTA QURILISHI SHART.**

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`.
3. Sonni o‘qing — **150**. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
4. «Suhbatlar → AI sotuvchi» sahifasi:
   - **Ustama**: foiz yoki qat’iy summa yozing, «✅ Ustama to‘g‘ri» ni bosing (bo‘sh qolsa — ustamasiz).
   - **«Bu akkaunt — AI sotuvchi»** (super admin, bir marta) — AI egasi +998902405077 bo‘lganda.
   - «Hisoblatish» va «VED narxi» kataklari — xohlaganingizda belgilaysiz.
5. «CRM → Sozlamalar»: «AI birinchi javob berdi» va «AI narx aytdi» bosqichlarini tanlang (ixtiyoriy).
6. Kuzating: `docker compose logs -f app | grep -E "\[agent\]"` — birinchi o‘zi yuborilgan hisoblatish va birinchi VED narxi.

## To‘liq AI sotuvchi, 1b (2026-11-14, migratsiyasiz) — tekshiruv tartibi

Migratsiya **yo‘q** — son **149** bo‘lib qoladi. Shuning uchun sanash bu deployni tekshirmaydi: **`/api/version`
bugungi kechki vaqtni** ko‘rsatishi shart (to‘rtinchi deploy tuzog‘i). tg-listen’ni ham qayta quring (bir buyruq).

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`.
3. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt. Son — 149.
4. «Suhbatlar → AI sotuvchi» sahifasi: agar AI egasining Telegrami uzilgan bo‘lsa, endi sariq yozuv buni aniq aytadi
   («AI egasining Telegram akkaunti uzilgan …»). Egasi ulangan akkaunt bo‘lishi kerak (+998902405077).
5. Botga +998902405077 dan `/agent` — «🤖 AI sotuvchi ishlayapti» chiqishi kerak (uzilgan bo‘lsa — «⚠ … uzilgan»).
6. Endi «Narx» katagini belgilash mumkin. Birinchi mashina narxi ✅ ingizni yoki «✅ Tarif to‘g‘ri» ni kutadi.
7. Yangi chatda tili aniq bo‘lmagan birinchi xabarning javobi ✅ ni kutadi; ✅ bosganingizdan keyin shu chatdagi keyingi
   javoblar o‘zi ketadi.

## To‘liq AI sotuvchi, 1-qism (2026-11-14, 0148) — tekshiruv tartibi

Bitta migratsiya bor: **0148** — deploydan keyin son **149** bo‘ladi (repo’dagi fayllar soni:
`ls src/modules/platform/db/migrations/*.sql | wc -l`). Agar serveringizda 0145-0147 hali yo‘q bo‘lsa, ular shu
deployda birga o‘tadi — son baribir **149** (ularning bo‘limlari pastda). Migratsiya mavjud jadvalga ustun
qo‘shmaydi: ikkita yangi jadval (saboqlar va akkaunt chegaralari), «o‘zi yuborish» turlariga «Narx» qo‘shiladi
(**belgilanmagan holda**), kunlik o‘zi yuborish soni «chegara yo‘q» bo‘ladi (bitta tarix yozuvi bilan) va botning
ikkita yangi kutish turi.

**tg-listen QAYTA QURILISHI SHART**: yuborish qadami endi narxni yuborish oldidan qayta hisoblaydi va akkaunt
chegaralarini yangi jadvaldan o‘qiydi.

**Orqaga qaytarish haqida (muhim):** 0148 dan keyin ilovani ESKI versiyaga qaytarsangiz, «o‘zi yuborish» hech qanday
xabarsiz to‘xtaydi — har bir javob «kunlik chegara tugadi» deb qoladi. Qaytarishdan OLDIN botda `/agent auto off`
yozing.

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build` (bu tg-listen’ni ham qayta quradi).
3. Sonni o‘qing — **149**. Kam chiqsa, `docker compose run --rm migrate` ning o‘z chiqishini o‘qing.
   (Son 148 bo‘lib qolsa — 0148 o‘tmagan — tizim avvalgidek ishlaydi: «Narx» katagi, «Saboqlar» va chegaralar
   kartasi ko‘rinmaydi, ✍️/📝 bosilsa «Server hali yangilanmagan — keyinroq bosing» deydi; migratsiya o‘tgach, qayta ishga tushirmasdan
   yangisiga o‘tadi.)
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Botga **+998902405077 akkauntidan** bir marta `/hodim` yuboring (savollar va kartalar shu akkauntga keladi).
6. Sinov («Suhbatlar → AI sotuvchi» sahifasi va bot):
   - Sahifada «🤖 O‘zi yuborish» blokida beshta katak (salomlashish, aniqlashtirish, ma’lumot, yuk holati, **Narx**)
     — «Narx» belgilanmagan; kunlik son «chegara yo‘q»; yangi «Akkauntni himoya chegaralari» kartasi (kuniga 200,
     soatiga 100 dan oshmaydi). Bu kartada «✅ Tarif to‘g‘ri» tugmasi ham bor.
   - Ish raqamidan boshqa telefondan yozing: «Salom, Yiwudan 5 kub 800 kg kiyim bor, Toshkentgacha qancha?» — karta
     narx bilan keladi va ✅ ingizni kutadi («Narx» belgilanmagan). ✅ bossangiz ketadi.
   - Mijoz AI bilmaydigan savol bersin (masalan «Suyuq atir olib kelasizlarmi?») — karta «❓ Sizdan savol: …» va
     **«✍️ Savolga javob»** tugmasi bilan keladi. Bosing, «Ha, olamiz» deb yozing — «✅ Javobingiz olindi — AI javob
     yozmoqda», bir daqiqada yangi karta: «✍️ Sizning javobingiz asosida yozildi».
   - Istalgan AI kartasida **«📝 Tuzatish»** ni bosing, «Mijozga har doim yukning rasmini so‘ra» deb yozing —
     bot qaytaradi «📝 Saboq: …» va «✅ Saqlash». Saqlang — sahifadagi «Saboqlar» bo‘limida ko‘rinadi.
   - **«Narx» katagini hozircha belgilamang** — avia chatlar va shahar nomlari bo‘yicha oxirgi tekshiruv topgan
     holatlar **1b** tuzatishida keladi. 1b dan keyin: «Narx» katagini belgilang va «✅ Tarif to‘g‘ri» ni bosing (yoki
     birinchi narx kartasiga ✅ bosing) — mashina va avia narxi qoidalar ruxsat bersa 2 daqiqadan keyin o‘zi ketadi.
7. Kuzating (birinchi kun): `docker compose logs -f app | grep -E "\[agent\]"` — birinchi «✍️» javob, birinchi
   saboq bo‘yicha qayta yozish («lesson rewrite») va birinchi o‘zi ketgan narx shu yerda ko‘rinadi.

## Prixod javoblari (2026-11-13, 0147) — tekshiruv tartibi

Bitta migratsiya bor: **0147** — deploydan keyin son **148** bo‘ladi (repo’dagi fayllar soni:
`ls src/modules/platform/db/migrations/*.sql | wc -l`). Agar serveringizda 0145 yoki 0146 hali yo‘q bo‘lsa, ular
shu deployda birga o‘tadi — son baribir **148** (0146 ning bo‘limi pastda; 0145 niki va uning «tg-listen qayta
quriladi» talabi — CHANGELOG’da). Migratsiya faqat qo‘shadi: xodim qo‘ygan ✅ ga ikkita ustun (eslab qolingan kg va
kub — **hozirgi qiymatlar bilan to‘ldiriladi**, shuning uchun deploy kuni hech bir ✅ o‘zgarmaydi) va mijozga borgan
savolga ikkita ustun (nima so‘ralgani va qachon). Mavjud ma’lumot o‘zgarmaydi.

**Deploydan OLDIN biling:** deploydan keyin biror lotning og‘irligi, hajmi yoki quti soni o‘zgartirilsa va mijozga
shu prixod haqida **deploydan keyin** tugmali savol borgan bo‘lsa (yoki xodimning «✅ To‘g‘ri»si shu tuzatishdan
buzilsa) — **10 daqiqadan keyin mijozga yangi savol o‘zi boradi** («🔄 Yukingiz ma’lumoti yangilandi…»). Bu sizning
«1 b» javobingiz. Deploydan OLDIN borgan savollarni tizim eslamaydi — ular uchun savol o‘zi bormaydi (xodimning ✅ i
yoki mijozning og‘irlik va hajm bilan bergan ✅ i shu tuzatishdan buzilmagan bo‘lsa), lot avvalgidek «Mijozdan
so‘rash» bilan so‘raladi. Sozlama (`client_reask_on_reweigh`)
faqat deploydan keyin paydo bo‘ladi; xohlamasangiz — deploy tugagan zahoti Boshqaruv → Sozlamalar’da o‘chiring
(birinchi savol eng tez birinchi tuzatishdan 10 daqiqa keyin ketadi — vaqt yetadi).

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`.
   (Bu raundning o‘zida **tg-listen** o‘zgarmagan; bu buyruq uni ham qayta quradi — zarari yo‘q.)
3. Sonni o‘qing — **148**. Kam chiqsa, `docker compose run --rm migrate` ning o‘z chiqishini o‘qing.
   (Son 147 bo‘lib qolsa — 0147 o‘tmagan — tizim ishlaydi, faqat avtomatik savol bormaydi va xodimning ✅ i kg/kubni
   eslamaydi; migratsiya o‘tgach, **qayta ishga tushirmasdan** o‘zi yangisiga o‘tadi.)
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Sinov (bitta prixodda, 25 daqiqa):
   - Telegrami ulangan mijozga Xitoy skladida prixod qiling. 10 daqiqadan keyin mijozga «Yukingiz qabul qilindi»
     xabari ✅/❌ bilan boradi (avvalgidek). **Shu xabar borguncha kuting.**
   - Endi shu lotni ✏️ bilan oching va og‘irligini o‘zgartiring (masalan 40 → 41 kg). Prixod kartasidagi
     «Mijozdan so‘rash» blokida darhol: «Yuk ma’lumoti o‘zgardi — mijozdan HH:MM da o‘zi qayta so‘raladi».
   - 10 daqiqadan keyin mijozga yangi savol boradi: tepasida «🔄 Yukingiz ma’lumoti yangilandi — iltimos, qayta
     tekshirib tasdiqlang.», ostida 41 kg. Kartada: «Ma’lumot o‘zgargani uchun mijozdan o‘zi qayta so‘raldi: HH:MM»;
     tarixda «Telegram · ma’lumot o‘zgargani uchun o‘zi qayta so‘raldi · 1 lot».
   - Mijoz «✅» bossa — lot ✅; kartada «tizim yuborgan savoldagi tugma orqali».
   - Boshqa lotda xodim «✅ To‘g‘ri» qo‘ysin, keyin ✏️ bilan og‘irligini o‘zgartiring — lot «o‘zgardi» bo‘lib ❓ ga
     qaytadi («… og‘irlik yoki hajm»); eski og‘irlikni qaytarsangiz — yana ✅.
   - Sotuvchi akkauntida prixod kartasini oching — «Fayllar»da 📎 qo‘shish bor; rasm yuklasa, u «Fayllar»da hujjat
     bo‘lib turadi (karobka rasmlari orasida emas), tarixda fayl nomi bilan yozuv chiqadi.

## Prixod xabari (2026-11-11, 0146) — tekshiruv tartibi

Bitta migratsiya bor: **0146** — deploydan keyin son **147** bo‘ladi (repo’dagi fayllar soni:
`ls src/modules/platform/db/migrations/*.sql | wc -l`). **147 — ikki raund bilan:** `main`da bu raunddan oldin
AI sotuvchining «o‘zi yuborish» raundi (migratsiya **0145**) turibdi; u hali deploy qilinmagan bo‘lsa, shu
deployda birga o‘tadi (uning o‘z bo‘limi va ogohlantirishi — CHANGELOG’da). Shu deploy `main`dagi «Prixod
kartasi» raundini ham olib keladi (migratsiyasiz — prixod kartasining ko‘rinishi o‘zgaradi). Migratsiya faqat qo‘shadi: mijoz javobiga ikkita
ustun (tasdiqlangan og‘irlik va hajm), AI yordamchi daftariga beshta ustun (model va tokenlar) va botning
«kutish» jadvalidagi ruxsat etilgan turlar ro‘yxatiga bitta yangi tur. Mavjud ma’lumot o‘zgarmaydi.

**Deploydan OLDIN biling (uchta narsa birdan o‘zgaradi):**
- Mijozga boradigan «Yukingiz qabul qilindi» xabaridagi savol endi **og‘irlik va hajmni ham** so‘raydi
  («Tovar nomi, quti soni, og‘irligi (kg) va hajmi (m³) to‘g‘rimi?»). Deploydan 10 daqiqa oldin qabul
  qilingan prixodlar xabari ham shu yangi savol bilan ketadi.
- Sotuvchiga endi **bitta** xabar boradi («📥 Prixod keldi — …») — avvalgi ikkitasi o‘rniga. Deploy paytida
  navbatda turgan eski xabarlar eski ko‘rinishda (ikkita bo‘lib) boradi — bu to‘g‘ri, bir martalik.
- Kechki 20:00 xulosasida yangi qator: «🤖 AI (oxirgi 24 soat): ≈ $… · N murojaat». Dushanbadagi haftalik
  xulosada ikki qator bo‘ladi: «🤖 AI (hafta): …» va uning ostida «🤖 AI (oxirgi 24 soat): …».

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`.
   (Bot `app` ichida ishlaydi va u bilan birga yangilanadi. Bu raundning o‘zida **tg-listen** o‘zgarmagan,
   lekin birga keladigan «o‘zi yuborish» raundi (0145) uni **talab qiladi** — bu buyruq uni ham qayta quradi.)
3. Sonni o‘qing — **147**. Kam chiqsa, `docker compose run --rm migrate` ning o‘z chiqishini o‘qing.
   (Son 146 bo‘lib qolsa — 0145 o‘tgan, 0146 o‘tmagan — tizim ishlaydi, faqat savol eski ko‘rinishda,
   og‘irliksiz boradi; migratsiya
   o‘tgach, **qayta ishga tushirmasdan** o‘zi yangisiga o‘tadi.)
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Sinov (bitta prixodda, 10 daqiqa):
   - Sotuvchisi bor (va o‘sha sotuvchining Telegrami botga ulangan) mijozga Xitoy skladida prixod qiling.
     Bir daqiqa ichida sotuvchining Telegramiga **bitta** xabar keladi: «📥 Prixod keldi — …», mijoz, lotlar
     (nomi, quti, kg, m³), bitim holati va ostida ikki tugma: **«📎 Fayl qo‘shish»** va **«🔗 Bitim
     biriktirish»** (bitimi bor prixodda ikkinchi tugma «↗️ Ochish» bo‘ladi).
   - «🔗 Bitim biriktirish» → prixod kartasi «Bitim» bo‘limida ochiladi (birinchi marta brauzer login so‘rasa
     — kiring va tugmani yana bosing). Mijozning bitimi bo‘lmasa — «+ Yangi bitim ochish»: bitim ochiladi va
     shu prixod unga o‘zi biriktiriladi.
   - «📎 Fayl qo‘shish» → bot «Fayllarni shu yerga yuboring» deydi → 1-2 ta fayl yoki rasm yuboring (forward
     ham bo‘ladi) → «📎 …: 2 ta fayl biriktirildi» → «✅ Bo‘ldi». Prixod kartasidagi «Fayllar»da shu fayllar
     turadi; tarixda «Fayl qo‘shildi … · Telegram» yozuvi bor. Xato fayl ketgan bo‘lsa — «↩️ Bekor qilish».
   - 10 daqiqadan keyin mijozga boradigan xabarda yangi savol (og‘irlik va hajm bilan) va «✅ / ❌» turadi;
     «✅» bosilgach prixod kartasida «✅ Mijozning o‘zi Telegramda tasdiqladi — nomi, quti soni, og‘irligi va
     hajmi» chiqadi. Shu lotning og‘irligini ✏️ bilan o‘zgartirsangiz — «o‘zgardi — qayta so‘rang» bo‘ladi.
   - Ertasi 20:00 dagi xulosada «🤖 AI (oxirgi 24 soat): …» qatori (AI umuman ishlatilmagan kunda qator
     chiqmaydi).
6. Sotuvchisi yo‘q mijozning bitimsiz prixodi haqidagi ogohlantirish, avvalgidek, adminlarga boradi — endi
   «📥 Prixod keldi» ko‘rinishida va ikki tugma bilan. Sotuvchisi bor, lekin Telegrami botga **ulanmagan**
   bo‘lsa ham adminlarga boradi (avval bunday holda hech kim eshitmasdi). Adminga borgan xabarda nega unga
   kelgani yozilgan bo‘ladi: «👤 Mijozning sotuvchisi yo‘q — sizga yuborildi» yoki «👤 Sotuvchi … bu xabarni
   ololmaydi … — sizga yuborildi». Ikkinchisi chiqsa — o‘sha sotuvchi botga /start yuborib, telefonini
   ulasin (yoki ishdan ketgan bo‘lsa, mijozlarini boshqa sotuvchiga o‘tkazing).

## Tarkib takliflari (2026-11-11, 0144) — tekshiruv tartibi

Bitta migratsiya bor: **0144** — deploydan keyin son **145** bo‘ladi (repo’dagi fayllar soni:
`ls src/modules/platform/db/migrations/*.sql | wc -l`). Agar serveringizda 0143 hali yo‘q bo‘lsa, ikkalasi
birga o‘tadi — son baribir **145**. Migratsiya faqat qo‘shadi: bitta yangi jadval (mijozning Telegramdagi
javobi) va AI hisobiga to‘rtta ustun; mavjud ma’lumot o‘zgarmaydi.

**Deploydan OLDIN biling:** deploy tugagan zahoti, Telegrami ulangan har bir mijozga boradigan «Yukingiz qabul
qilindi» xabarining tagida **«✅ To‘g‘ri / ❌ Xato bor»** tugmalari chiqa boshlaydi (yuk Xitoyda yoki yo‘ldagi
mashinada bo‘lsa, lotga tarkib yozilmagan bo‘lsa, lotlar 12 tadan oshmasa) — deploydan 10 daqiqa oldin qabul
qilingan prixodlar uchun ham, ya’ni birinchi tugmali xabar 1-2 daqiqada ketishi mumkin. Sozlama
(`client_confirm_on_receipt`) **faqat deploydan keyin** paydo bo‘ladi — oldindan o‘chirib bo‘lmaydi.
Xohlamasangiz: deploydan oldin ayting (o‘chiq holda chiqariladi) yoki pastdagi **4a-qadam**ni darhol bajaring.

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`.
   (Bu buyruq **tg-listen**ni ham qayta quradi — alohida hech narsa qilish shart emas; bot `app` ichida
   ishlaydi va u bilan birga yangilanadi.)
3. Sonni o‘qing — **145**. Kam chiqsa, `docker compose run --rm migrate` ning o‘z chiqishini o‘qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
4a. **Tugmalarni xohlamasangiz — hozir, kechiktirmay:** Boshqaruv → Sozlamalar → `client_confirm_on_receipt` →
   «Yo‘q» → Saqlash. Shunda mijozga xabar avvalgidek (tugmasiz) boradi; kartadagi «📨 Mijozdan so‘rash»
   ishlayveradi.
5. Ko‘zga ko‘rinadigan belgi: **Boshqaruv → Sozlamalar** → `tnved_ai_daily_limit` qutisi ostida «Bugun:
   N / 300 marta» satri turadi (satr yo‘q bo‘lsa — migratsiya o‘tmagan); u yerda taxminiy dollar ham
   ko‘rinadi. Mashinaning «Bojxona» bo‘limida ham shunday satr bor («Bugun AI: N / 300 marta») — lekin faqat
   ichida yuki bor mashinada (bo‘sh mashinada u chizilmaydi, shuning uchun belgini Sozlamalar’dan qarang).
6. Sinov (bitta prixodda, 10 daqiqa):
   - Telegrami ulangan mijozga **Xitoy skladida** (Iu, Guanchjou, Xorgos…) yangi prixod qiling — 10 daqiqadan
     keyin mijozga boradigan xabar tagida «✅ To‘g‘ri / ❌ Xato bor» chiqishi kerak; «✅» bosilsa — «Sklad
     qoldig‘i»da shu lot ✅ bo‘ladi. (Toshkent yoki Andijonda qilingan prixodga tugma chiqmaydi — bu to‘g‘ri:
     O‘zbekistondagi yuk haqida so‘ralmaydi.) O‘z Telegramingiz xodim sifatida ham ulangan bo‘lsa, «❌» dan
     keyin «mas’ul xodimlarga xabar berildi» chiqadi («shu yerga yozing» emas) — bu ham to‘g‘ri;
   - prixod kartasida «📨 Mijozdan so‘rash» → mijozga lotlar ro‘yxati (tarkibi bilan) boradi; kartada
     «So‘rov yuborilgan: …» yoziladi; mijoz «❌» bossa — sotuvchi va logistlarga Telegram xabari keladi, kartada
     qizil «❌ Mijoz … «xato bor» dedi» turadi va «E’tirozni yopish» tugmasi chiqadi;
   - prixod kartasi → lot → «🧩 Tarkibi» → hujjatni tanlang → «🤖 Fayldan to‘ldirish» — AI o‘qigan qatorlar
     oynada chiqadi, keraklilarini belgilab «Qo‘llash», so‘ng o‘zingiz «Saqlash» (AI o‘zi hech narsa saqlamaydi).
     Buning uchun serverning `.env` faylida `ANTHROPIC_API_KEY` bo‘lishi kerak — bo‘lmasa «sozlanmagan» deydi.
7. Limitlar: Boshqaruv → Sozlamalar → `tnved_ai_daily_limit` (300) va `tarkib_ai_daily_limit` (50) — butun
   son yoziladi, **0 — o‘chirilgan** degani.

## Tarkib tuzatishlari (2026-11-10, 0143) — tekshiruv tartibi

Bitta migratsiya bor: **0143** — deploydan keyin son **144** bo‘ladi (repo’dagi fayllar soni:
`ls src/modules/platform/db/migrations/*.sql | wc -l`). Migratsiya bitta ustunni «majburiy emas» qiladi
(tarkibning hujjati), hech qanday ma’lumotni o‘zgartirmaydi.

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`.
3. Sonni o‘qing — **144**. Kam chiqsa, `docker compose run --rm migrate` ning o‘z chiqishini o‘qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Sinov (bitta prixodda, 5 daqiqa):
   - prixod kartasi → lot → «🧩 Tarkibi» → ikki tovar yozing va **hujjat tanlamasdan** saqlang — saqlanishi kerak;
   - «Sklad qoldig‘i»da shu lotning nomi «Birinchi tovar +1» bo‘lib turishi kerak;
   - shu lotni rejaga qo‘shib «Agent uchun Excel»ni oling — har bir tovar alohida qatorda;
   - mashina → «Bojxona» → tarkib qatorining yonida 🤖 tugmasi bor;
   - «Invoys» tugmasi: bir xil TNVED kodli, nomi har xil tovarlar bo‘lsa oyna ochiladi («Qo‘shish / Alohida»);
     faylda «№» dan keyingi «Маркировка» ustunida mijoz kodi va lot harfi turadi, bitta lot bir necha
     qatorga bo‘lingan bo‘lsa — qizilda.

## «✅ Yuborish chiqmadi» tuzatishi (2026-10-29 kechqurun, 0142)

Bitta migratsiya bor: **0142** (avval 0139 edi) — deploydan keyin son **143** bo‘ladi (repo’dagi fayllar soni:
`ls src/modules/platform/db/migrations/*.sql | wc -l`). O‘zgarish ham ilovada, ham **tg-listen**da — ikkalasi ham
qayta qurilishi kerak.

1. Zaxira (§1).
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`.
3. Sonni o‘qing — **143**. Kam chiqsa, `docker compose run --rm migrate` ning o‘z chiqishini o‘qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Tinglovchi yangi kodda ekanini birinchi qatoridan bilasiz:
   `docker compose --profile telegram logs --since 5m tg-listen | grep tinglayapman`
   Qatorda endi raqam turi bor: `… · ish raqami · …` yoki `… · shaxsiy raqam · …`. Raqam turi yo‘q bo‘lsa,
   tg-listen qayta qurilmagan.
6. Sinov: hodim bo‘lmagan, «olinmasin» deb belgilanmagan raqamdan ish raqamiga «Assalomu alaykum» deb yozing.
   Botda kelgan kartada «✅ Yuborish» bo‘lishi kerak. Kech kelgan bo‘lsa, sababi logda:
   `docker compose logs --since 10m app | grep "\[agent\] inbound"` (`origin`, `lagMs`).

## «AI habarni ko‘rmayapti» tuzatishi (2026-10-29, migratsiyasiz)

Migratsiya yo‘q — son **139** bo‘lib qoladi, shuning uchun son yangilanishni ko‘rsatmaydi (to‘rtinchi tuzoq).
O‘zgarish asosan **tg-listen**da, demak u albatta qayta qurilishi kerak.

1. Zaxira (§1).
2. `git pull`, keyin `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build`.
3. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
4. Tinglovchi yangi kodda ekanini logdan bilasiz:
   `docker compose --profile telegram logs --since 5m tg-listen | grep catch-up`
   Endi 8 ta uzun «Could not find the input entity» xatosi o‘rniga **bitta** qator chiqadi:
   «catch-up: N ta saqlangan suhbat bu Telegram akkauntda ochilmadi …». Eski matn chiqsa, tg-listen qayta
   qurilmagan.
5. Mijoz yozganda logda `GS… ← in` yoki «· o‘tkazildi …: <sabab>» qatori chiqadi:
   `docker compose --profile telegram logs --since 5m tg-listen | tail -20`

## AI sotuvchi (2026-10-29, 0138) — tekshiruv tartibi

Bu raundda migratsiya bor: **0138** — deploydan keyin son **139** bo‘ladi
(repo’dagi fayllar soni: `ls src/modules/platform/db/migrations/*.sql | wc -l`).
Uch band (0136) va yo‘ldagi yuk (0137) hali deploy qilinmagan bo‘lsa, shu deploy
ularni ham olib keladi — son baribir **139**. Yangi kalit kerak emas: AI
yordamchining kaliti va Telegram sozlamalari `.env`’da allaqachon bor.

1. Zaxira (§1) — hajmi 0 emasligini tekshiring.
2. `git pull`, keyin avval `docker compose build migrate`, so‘ng
   `docker compose --profile https --profile telegram up -d --build` —
   **tg-listen albatta qayta qurilsin**: AI sotuvchining javoblarini u yuboradi.
   Eski tinglovchi bilan sahifada «tinglovchi yangilanmagan» chiqadi va ✅
   ishlamaydi.
3. Sonni o‘qing — **139**. Kam chiqsa, `docker compose run --rm migrate` ning
   o‘z chiqishini o‘qing.
4. `curl -s https://gsrwms.uz/api/version` — bugungi vaqt.
5. Bilimlar (uchta Xitoy omborining manzili, AI qoidalari). Birinchi buyruq
   faqat ko‘rsatadi, ikkinchisi yozadi:

   ```bash
   docker compose run --rm migrate pnpm exec tsx scripts/agent-seed-kb.ts
   docker compose run --rm migrate pnpm exec tsx scripts/agent-seed-kb.ts --apply
   ```

6. Telegram’ning xizmat chati (777000 — kirish kodlari, ogohlantirishlar)
   CRM’da saqlanib qolgan bo‘lsa, uni tozalash. Birinchi buyruq faqat sanaydi,
   ikkinchisi tozalaydi:

   ```bash
   docker compose run --rm migrate pnpm exec tsx scripts/tg-service-chat-cleanup.ts
   docker compose run --rm migrate pnpm exec tsx scripts/tg-service-chat-cleanup.ts --apply
   ```

7. Tinglovchi ishlayaptimi — bir daqiqa qarang (chiqish: Ctrl+C):
   `docker compose --profile telegram logs -f tg-listen`
8. Saytda: **Suhbatlar → AI sotuvchi → Sozlamalar** — akkaunt egasini tanlang
   va seansni tasdiqlang; keyin staff botda `/agent on`. AI soya rejimida
   ishlaydi: siz ✅ bosmaguningizcha mijozga hech narsa ketmaydi. Darhol
   to‘xtatish: botda `/agent off`.

**0138 dan PASTGA qaytish**: avval botda `/agent off`. AI sotuvchi jadvallari
bazada qoladi, eski kod ularni o‘qimaydi — boshqa hech narsa qilish shart emas.

## Agar biror narsa buzilsa

Avvalgi ishlaydigan holatga qaytish (kod):

```bash
git log --oneline -5                 # ishlagan commit'ni toping
git checkout <commit>
docker compose --profile https up -d --build
```

**0143 dan (tarkib tuzatishlari) PASTGA qaytishdan oldin — o‘qing.** Eski kod har bir
tarkibda hujjat bor deb hisoblaydi. Hujjatsiz saqlangan tarkib eski kodda prixod kartasida
**ko‘rinmay qoladi** (uni tahrirlab ham, o‘chirib ham bo‘lmaydi) va rejadagi «Agent uchun
Excel»ga tushmaydi — invoysda esa qatorlari chiqaveradi. Qaytishdan oldin sanang; soni nol
bo‘lmasa — avval shu tarkiblarga hujjat biriktiring yoki menga yuboring:

```bash
docker compose exec -T postgres psql -U gsr -d gsr -tAc \
  "SELECT count(*) FROM lot_compositions WHERE attachment_id IS NULL"
```

**0136 dan (uch band) PASTGA qaytishdan oldin — o‘qing.** Migratsiya bir
tomonlama: «bir mijozga bitta lid» indeksi olib tashlangan, va bir mijozda ikki
lid bo‘lsa uni qayta qo‘yib bo‘lmaydi — eski kod indekssiz ham ishlaydi. Lekin
eski kod **bitta qatorli tarkibni ko‘rmaydi** (lot butun holda hujjatga chiqadi)
va «hamkasb mijozi haqidagi lid»ni oddiy lid deb biladi. Qaytishdan oldin
sanang va soni nol bo‘lmasa, menga yuboring:

```bash
docker compose exec -T postgres psql -U gsr -d gsr -tAc \
  "SELECT count(*) FROM (SELECT lot_id FROM lot_composition_lines GROUP BY lot_id HAVING count(*) = 1) x"
docker compose exec -T postgres psql -U gsr -d gsr -tAc \
  "SELECT count(*) FROM batch_sent_compositions WHERE jsonb_array_length(lines) = 1"
docker compose exec -T postgres psql -U gsr -d gsr -tAc \
  "SELECT count(*) FROM lead_about_client"
```

**0132 dan (yo‘lkira tarifi bo‘yicha taqsimlash) PASTGA qaytishdan oldin —
majburiy.** Eski kod «yo‘lkira tarifi bo‘yicha» bo‘lingan xarajatni tanimaydi:
uni ko‘rsatgan har bir xarajat kartasi xato sahifasini beradi va kechki
tekshiruv bunday xarajatni karobka soniga teng bo‘lib yuboradi. Shuning uchun
avval o‘sha xarajatlarni og‘irlik bo‘yicha bo‘lishga o‘tkazing:

```bash
docker compose stop app                                         # yangi xarajat yozilmasin
# zaxira nusxa oling (1-bo‘lim) va hajmi 0 emasligini tekshiring
docker compose run --rm migrate pnpm freight-to-weight          # ro‘yxat, hech narsa o‘zgarmaydi
docker compose run --rm migrate pnpm freight-to-weight --apply  # hammasi og‘irlik bo‘yicha
docker compose exec -T postgres psql -U gsr -d gsr -tAc \
  "SELECT count(*) FROM cost_entries WHERE allocation_basis = 'freight' AND voided_at IS NULL"
# ==> 0 chiqishi SHART. Faqat shundan keyin git checkout <eski commit>.
```

Ma'lumotni tiklash (faqat kerak bo'lsa — shu paytgacha yozilganlar fayldagi holatga qaytadi):

```bash
sh ops/restore.sh                             # serverdagi zaxiralar ro‘yxati
sh ops/restore.sh gsr-YYYYMMDD-HHMMSS.dump    # ro‘yxatdan tanlangani
```

Dastur faylni tekshiradi, HA deb yozishingizni kutadi va hozirgi bazani o'chirmaydi — yonida saqlab qo'yadi; qaytarish:
`sh ops/restore.sh --ortga`. Batafsil: `docs/BACKUP.md` → «Tiklash». `pg_restore --clean` bilan ustidan tiklamang: eski va yangi yozuvlar aralashib qoladi va
`migrate` keyin umuman o‘tmaydi.

## Nima uchun xavfsiz

- **Migratsiyalar** faqat qo'shadi: `CREATE TABLE` / `ADD COLUMN`. Hech qanday
  `DROP`/`DELETE`/ma'lumot ko'chirish yo'q.
- **Seed** har safar ishlaydi, lekin: mavjud telefon raqamli foydalanuvchi
  qayta yaratilmaydi va **paroli o'zgarmaydi**; mavjud klient/sklad kodlari
  `onConflictDoNothing` bilan o'tkazib yuboriladi; namunaviy GS777 prixodi
  allaqachon bor bo'lsa umuman yaratilmaydi. Seed'ning asosiy foydasi —
  yangi ruxsatlar (masalan `finance.manage`) rollarga tarqalishi.
- **Fayllar/rasmlar** MinIO volume'ida qoladi, image qayta qurilishi ularga
  tegmaydi.

---

## Mijozlar ro'yxatini bazaga yuklash (bir martalik)

Ro'yxat repoda: `data/clients-import.tsv` (303 qator). Skript **avval faqat hisobot beradi**, hech narsa yozmaydi — bu jonli baza, xato qilsa yuk boshqa mijozga bog'lanib qolishi mumkin.

```bash
cd ~/gsr                 # yoki repo qayerda bo'lsa

# 0) Kodni yangilash. `migrate` konteyner OBRAZ ichida yuradi, ya'ni
#    skript obrazga build paytida tushadi — pull qilgach REBUILD shart,
#    aks holda "Command import-clients not found" chiqadi.
git fetch origin
git checkout claude/gsr-logistics-wms-phase1-o8h4en
git pull --ff-only
docker compose build migrate

# 1) Ko'rish: nima tushadi, nima tushmaydi (hech narsa yozilmaydi)
docker compose run --rm migrate pnpm import-clients

# 2) Yozish: mavjud kodlarga tegmaydi, faqat yo'qlarini qo'shadi
docker compose run --rm migrate pnpm import-clients --apply
```

`--update` ni faqat **ataylab** ishlating: u mavjud kartalardagi ism va telefonni fayldagisiga almashtiradi.

```bash
docker compose run --rm migrate pnpm import-clients --apply --update
```

**«Command not found» chiqsa** — obraz eski. `docker compose build migrate` ni qayta yurgizing.
**`git pull` «Already up to date» desa** — boshqa branchdasiz. `git branch --show-current` bilan tekshiring; yuqoridagi `git checkout` qatori shuni tuzatadi.

**Nima bo'ladi:**
- Telefon `+998XXXXXXXXX` ko'rinishiga keltiriladi (xitoy raqami `+86...`)
- Ismi yo'q qatorga kodning o'zi ism bo'lib qo'yiladi — keyin qo'lda tuzatasiz
- «sotuvchi» ustuni mijoz kartasidagi **«Sotuvchi»** maydoniga tushadi (CRM custom field). Sotuvchining login akkaunti bo'lsa, mijoz o'sha xodimga biriktiriladi ham; akkaunt ochilgandan keyin `--apply --update` bilan qayta yurgizsangiz bog'lanadi
- Bir xil kod ikki marta yozilgan bo'lsa — birinchisi olinadi, ikkinchisi hisobotda ko'rsatiladi
- Kirilcha kod (`аднаротка Б`) tushmaydi — kod faqat lotin harf/raqamdan iborat bo'lishi kerak, hisobotda chiqadi
