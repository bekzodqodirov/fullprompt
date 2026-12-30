# AI pochtasi — zaproslarga email orqali javob

So'rov (2026-12-30): «ai agentni emailga ulashimiz kerak boladi zaproslarga usha yerda javob bersin». Migratsiya 0179.

## Yoqish

1. **Pochta tanlang.** Tavsiya: faqat zaproslar uchun alohida pochta. AI shu qutiga kelgan har bir xatni o'qiydi.
2. **«Ilova paroli» oling** (oddiy parol ishlamaydi).
   - Gmail: akkauntda ikki bosqichli tasdiqni yoqing, keyin https://myaccount.google.com/apppasswords da yangi parol yarating (16 harf).
   - Yandex: https://id.yandex.ru/security/app-passwords da «Почта» uchun parol; pochta sozlamalarida IMAP yoqilgan bo'lsin.
   - Mail.ru: akkaunt xavfsizligi → «Пароли для внешних приложений».
   - Boshqa pochta (o'z domeningiz): provayder bergan IMAP va SMTP server nomlari ham kerak.
3. **Serverdagi `.env`** ga yozing (parolni chatga yozmang):

   ```
   MAIL_USER=manzil@gmail.com
   MAIL_PASSWORD=ilova paroli
   ```

   O'z domeningiz bo'lsa yana `MAIL_IMAP_HOST=…` va `MAIL_SMTP_HOST=…`. Keyin `docker compose up -d --no-deps --force-recreate app`.
4. Saytda **Suhbatlar → 📧 Pochta**: imzoni yozing, «Pochtani o'qib, javob tayyorlasin»ni belgilang, Saqlash.
5. Boshqa pochtadan sinov zapros yuboring: 1-2 daqiqada Telegramga kartasi keladi. ✅ bosing va javob kelganini tekshiring.

Kartalar «Kim javob beradi» dagi rahbar va o'rinbosarga keladi. Faqat yoqilgandan keyin kelgan xatlar o'qiladi.

## Nima qiladi, nima qilmaydi

- Narxni faqat tarifdan yoki odamning ko'rsatmasidan aytadi; Telegramdagi hamma taqiq shu yerda ham bor.
- Mijoz kodi, yuk holati va balansni emaildan aytmaydi: manzilni istagan odam yozib qo'yishi mumkin.
- Pochtaning o'zidan (Gmail sahifasidan) yozgan javobingizni tizim ko'rmaydi: javobni «Pochta» sahifasidan yoki Telegramdan bering.
- Yuborilgan javob Gmail'da «Yuborilganlar»da ham ko'rinadi; boshqa pochtalarda ko'rinmasligi mumkin, sahifada esa hammasi turadi.
- «Ketgani noma'lum» xatni tizim qayta yubormaydi: avval «Yuborilganlar»ni tekshiring.

## Tuzilishi (dasturchi uchun)

`platform/mail/transport.ts` (IMAP, SMTP) → `wms/agent-mail/store.ts` (xat → yozishma) → `run.ts` (AI) → `decide.ts` `pressSend` (yagona chiqish) →
`jobs.ts` (har daqiqa). Qarorlar: DECISIONS #2175-#2184. Sinov serveri: GreenMail (haqiqiy IMAP/SMTP), 2026-12-30.
