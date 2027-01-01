# GSR LOGISTICS — orientation

Read this first. `DECISIONS.md` (100 KB) and `CHANGELOG.md` (95 KB) are the full
record and are too big to read cold; this file is the map to them.

## What this is

A warehouse + CRM + accounting system for **GSR LOGISTICS**, a China →
Uzbekistan cargo consolidation company. ~20 staff. **It is live** on the
owner's Contabo VPS with real cargo and real money in it.

Cargo flows: a client's goods reach a Chinese warehouse (Yiwu, Guangzhou) →
receipt + per-box QR labels → loaded onto a truck (a *batch*) → customs →
an Uzbek warehouse (Tashkent, Andijan) → handed to the client.

## Who you are talking to

The owner, **Bekzod**. He writes in Uzbek — **reply in Uzbek, always**. He is
not a developer: explain in terms of his business (mijoz, prixod, partiya,
sklad, kub, tannarx), never in terms of tables and functions. He answers
precisely when asked precise questions, so ask numbered ones and offer options.

He decides scope. If you think a request is wrong, say so in a sentence, then
build what he asked for.

## Hard rules

- **Never** put an API key or bot token in chat, in the repo, or in a commit.
  They live only in the gitignored server `.env`, entered by him.
- **Never** run `docker compose down -v` (it deletes the volumes).
- **Never** write the model identifier into a commit message, PR, code comment
  or any pushed artifact. Chat replies only.
- Take a verified non-zero backup before every production update.
- Work on the branch you were told to; commits end with the `Co-Authored-By`
  and `Claude-Session` trailers used throughout the history.
- Don't open `AskUserQuestion` dialogs and don't schedule check-ins — ask in
  plain Uzbek text.

## Stack

Next.js 15.5 App Router · strict TS · pnpm · PostgreSQL 16 + Drizzle ·
next-intl · Tailwind (CSS-variable tokens) · pg-boss · Playwright + Vitest.
`output: 'standalone'`, served by `scripts/start-standalone.mjs`.

- `src/modules/platform/**` — auth, rbac, audit, db, files, i18n, settings,
  notifications, telegram, **fields** (custom fields)
- `src/modules/wms/**` — receipts, boxes, crates, planning, scanning, costing,
  finance, accounting, crm, reports, tnved, tracking
- **`platform` must never import `wms`.**

## Commands

```
pnpm db:migrate         # hand-written SQL migrations
pnpm db:seed            # idempotent; reference data, demo only on a fresh db
pnpm lint && pnpm test  # 385 tests
pnpm typecheck          # tsc --noEmit — the ONLY thing that types tests/
pnpm build && pnpm e2e  # 44 e2e
```

## Verification ritual (follow it, it catches real bugs)

1. Postgres dies between turns:
   `su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/local/pg/data -l /var/local/pg/server.log -o '-k /tmp' start"`
   (`-l` takes a FILE in a folder that exists. `/var/local/pg/log` has been a
   directory in some containers and is a plain FILE in others — no path can be
   created under a file, and pg_ctl then refuses to start — so the log sits
   beside it.)
   Tests that all report «skipped» mean postgres is down, not that they pass.
2. `gsr_dev` = the owner's real imported data. `gsr_ci` / `gsr_test` = throwaway.
3. Before e2e: **`fuser -k 3000/tcp`** — `pkill -f start-standalone` does not
   free the port and you will test stale code for an hour.
4. Run e2e **without `CI=1`** locally: `CI=1` selects a headless shell binary
   this container does not have.
5. **Reproduce CI's order before pushing**: seed once, run vitest, then run
   Playwright *without re-seeding*. CI uses ONE database for both. This is how
   the field tests leaking definitions was found — after CI went red.
6. **`pnpm typecheck` before every push.** `next build` types `src/` only
   (`tsconfig.build.json`, #1223), so a widened union that breaks a TEST's
   narrowing is green locally and red in CI (#591). Vitest transpiles without
   checking, so the tests pass too.

## Footguns that have cost real time

- **A missing i18n key throws at RENDER time**, in every locale. Four locales:
  `ru` (default), `uz`, `zh-CN`, `en`. Locale tests must anchor on a source of
  truth outside the bundles — comparing bundles to each other cannot catch a key
  missing from all four (DECISIONS #163).
- **No segment-level `loading.tsx` under `(protected)`** (DECISIONS #98).
- **Drizzle renders columns unqualified in a single-table select**, so
  `${table.col}` inside a correlated subquery binds to the SUBQUERY's table.
  Write `${table}.column` (#128).
- **`x.id IN (SELECT …)` as a JOIN predicate is a table scan per row** — 28.7 s
  → 0.36 s when joined through `box_movements` (#152). Batch membership is a
  JOIN through `box_movements`, never a subquery in a join predicate.
- **A `Date` interpolated into a raw `sql` fragment reaches postgres.js untyped**
  and it refuses to send it. Bind an ISO string with `::timestamptz` (#156).
- **A JS array bound into a raw `sql` fragment** does not become a postgres
  array. Use `inArray`/`notInArray`, or `sql.join`.
- **Drizzle's `.for('share', { noWait: true })` renders «no wait»** and postgres
  refuses the statement — write the lock as raw `FOR SHARE NOWAIT` (#1174).
  Typecheck and lint are green on it; only a query that runs finds it.
- **A dependency may fetch ITSELF from a CDN at runtime.**
  `browser-image-compression` builds a Web Worker that `importScripts` the
  library from `cdn.jsdelivr.net` on every photo — 12.7 s of silence here, and
  unreachable in the Chinese warehouses where the cargo is received (#664).
  Pinned by `tests/unit/vendored-lib.test.ts`: the copy in `public/vendor/`
  must be byte-identical to the installed package, and `compress-photo.ts`
  must be the ONLY importer. Sweep the built bundle for foreign hosts before
  adding any browser library: `grep -rhoE "https://[a-z.]+/" .next/static/`.
- **Tailwind only compiles classes it can literally see** — a colour class built
  at runtime does not exist. Hence lookup maps like `STAGE_CLASS`.
- **Playwright file names carry the run order** and sort lexicographically, so
  `m10-` lands between `m1-` and `m2-`. One worker, one shared database:
  **state a spec leaves behind is the next spec's input** (#154). Configuration
  left behind (a field, a role, a stage) is worse than data — it changes what
  every screen renders (#183).
- **An `addInitScript` stand-in for something the page also loads is a race,
  not a fixture** — the page's own script assigns over it. Serve the script
  instead (`page.route(...).fulfill`). This container cannot reach the public
  internet and the CI runner can, so that race resolves DIFFERENTLY in the two
  places: green here, red there (#278).
- **A server action's request body is capped at 1 MB** by default. Anything
  file-shaped needs a route handler, not an action (#291).
- **A disabled checkbox posts nothing**, so on a replace-all form it reads as
  "remove". Re-post locked values as hidden inputs (#171).
- Migrations are hand-written SQL + an entry in `meta/_journal.json`. Drizzle
  wraps **all pending migrations in one transaction**, so `CREATE INDEX
  CONCURRENTLY` is impossible and a failure rolls everything back.
- **`pnpm` is not in the node image — corepack DOWNLOADS it** from
  registry.npmjs.org the first time it runs, into that stage's own cache. Every
  Dockerfile stage that runs `pnpm` must descend from the deps stage (where the
  install downloaded it), or each code change re-fetches it and a deploy dies
  on npm's schedule (#1228). Fenced by `tests/unit/dockerfile-offline.test.ts`.
- **Layout chrome never calls `scrollIntoView`.** It scrolls every scrollable
  ancestor, the window included, so a strip or bar mounted in the layout pulls a
  page opened at `#anchor` back to the top a frame after the browser landed —
  the workspace strip did it on a desktop for six weeks, to every anchored
  address whose page lights a tab in the reader's strip (#1739). Move the
  element's own `scrollLeft`/`scrollTop`; fenced by
  `tests/unit/anchor-landing.test.ts` (the layout's whole import closure).
- **`next build` needs more than V8's ~2 GB default heap** since the 2026-10-29
  merge: run it as `NODE_OPTIONS=--max-old-space-size=3072 pnpm build`, the
  image's own heap (Dockerfile) and CI's (#1543). Without it the build dies
  with «JavaScript heap out of memory» while everything else is green.

## Where the truth lives

| Question | File |
|---|---|
| Why is it built this way? | `DECISIONS.md` — 489 numbered entries, newest last |
| What shipped and when? | `CHANGELOG.md` — newest first, written in Uzbek for the owner |
| What is a deal? | `docs/DEALS.md` — the agreed spec, not yet built |
| The VED module | `docs/VED.md` — agreed 2026-08-22; **phase A SHIPPED**, B-E open |
| Bojxona IMPORT bazasi + AI VED hodimi | `docs/VED-IMPORT-AI.md` — agreed 2026-09-04, his 7 answers FIXED; **sub-rounds A AND B SHIPPED** (import + baza suggestion; the bot's AI VED hodimi) |
| **AI-VED rastamojka in the staff bot** — the HANDOFF spec for another model | `docs/AI-VED-RASTAMOJKA.md` (spec + build plan, his answers 2026-09-05) and `docs/AI-VED-RASTAMOJKA-MAP.md` (the generated code map) |
| Roadmap / status | `docs/PLAN.md` |
| Deployment | `docs/DEPLOY.md` |
| Client chat into the CRM | `docs/TELEGRAM-CRM.md` |
| The Frappe study / UX programme | `docs/CRM-UX.md` — agreed 2026-08-04; batches 1-4 COMPLETE; 5 in progress |
| Website visitor → least-busy manager (the site's contract) | `docs/SAYT-TAQSIMOT.md` — round 113, give the contract to the site's session verbatim |
| The truck card's six tabs and the client's «Pul» tab | `docs/CARD-TABS.md` — agreed 2026-09-28 (his 3a/4a), SHIPPED |
| A lot that holds several goods — the paper «tarkibi» | `docs/LOT-TARKIBI.md` — agreed 2026-10-01 (his 1c 2c 3b 4c 5a 6 7a 8a), SHIPPED |
| «Yuk ma'lumoti tekshirildi» — the ✅/❓ on a lot, the worklist | `docs/YUK-TEKSHIRUV.md` — agreed 2026-10-03 (his 1a 2b 3a 4a 5b), SHIPPED |
| «➕ Topshiriq» in the staff bot — draft, forward door, assignee buttons, «📤 Men bergan» | `docs/TELEGRAM-TOPSHIRIQ.md` — agreed 2026-10-06 (his 1b 2a 3a 4a 5a 6b), SHIPPED |
| VED tarix, «Готово» answers + internal note, recalc from an answer, the VED on the seller's card | `docs/VED-TARIX.md` — agreed 2026-10-06 (his 7a-12a 13c, 14a 15a 16a), SHIPPED |
| The five-lens review of both before code — 115 objections and their BINDING fixes | `docs/TOPSHIRIQ-VED-REVIEW.md` |
| The customs calculator fix — units in their own columns, kg+dona rows, excise, the fee, the screen | `docs/RASTAMOJKA-TUZATISH.md` — agreed 2026-10-09 (his two messages, four ⭐ questions), SHIPPED; §7 overrides §1-§3 |
| A factory trip closes and remembers its lines — the door question, «shu zavoddan, shu mashinada», the checker | `docs/ZAVOD-YOPISH.md` — agreed 2026-10-15 (his 1a-5a, 6, 7 ha), SHIPPED; §10-§11 override §2-§5 |
| The staff Telegram group — celebrations, the Saturday 18:00 rating, the month's champion, /reyting | `docs/JAMOA-GURUHI.md` — agreed 2026-10-20 (his «3. 2 3 gif … tabriklash ham / qolgani sen aytkandek»), SHIPPED |
| Every truck in one place — the board by place, the % by distance, GPS, the gate | `docs/PARTIYA-DOSKASI.md` — agreed 2026-10-17 (his 1A 2a 3a 4a 5a 6c 7a 8b 9b 10b 11A 12A, then «1 hozirgidek qolsin»), SHIPPED; §2 is the placement as built; §3a = «Yo'lda» in two columns, inside / outside China (2026-10-21) |
| LTL / FTL — which cargo the KPI and the rating count, who may mark it, the paid-month freeze, the logist's hint | `docs/LTL-FTL.md` — agreed 2026-10-20 (his «3 b / qolgani sen aytgandek» = 1a 2a 3b 4a 5a 6a 7a), SHIPPED |
| His eight items of 2026-10-20 (AI reading, customs, models, odnarodka, VED rota, new deal, kontragent links, one-line tarkib) — verified diagnosis, round plan, the numbered questions | `docs/SAKKIZ-BAND.md` — his answers in §11 (2026-10-21, unnamed = ⭐); **round 1 SHIPPED** (DECISIONS #1455-#1462) and reviewed against a regression corpus (#1463-#1468); **round 2 SHIPPED** (`docs/SAKKIZ-R2.md`, #1503-#1511); 4.5 c / 6.8 b answered; **round 3 SHIPPED** (`docs/SAKKIZ-R3.md`, #1571-#1580); R4, R5 (`docs/SAKKIZ-R5.md` handoff) and R8 are the OTHER session's — R4+R8 shipped as its Uch band |
| Round 3 of the eight items — the «Hisoblatish» collection that survives a deploy, the reading as a job, one table / echo / undo, «➕ Shu so‘rovga qo‘shish», the law's count after the AI answer, the VED's doors refusing a screen a seller's addition overtook | `docs/SAKKIZ-R3.md` — agreed 2026-10-27 (his 1.8 c 1.9 a 1.10 c 1.11 c 2.8 b, then «14 a, qolgani seni taklifing»), **round 3 SHIPPED** (DECISIONS #1571-#1580, migration 0139, ledger 140); §0 binding, §2 the exact Uzbek words, §6.2.2 the lead's ruling L1, §20 as built + his six new questions 1.21-1.26 |
| The price's link to its calculation; a new deal per coded request; a lead for a colleague's client; a won lead split by SALE; the one-line tarkib and «шт» | `docs/UCH-BAND.md` — agreed 2026-10-27 (his «3b / 4 a / 5 a / 6 a / 7 b», Q1-Q2 ⭐), BUILT; §7 is the design as judged |
| A plan that takes cargo still on the road to its warehouse — the road part, owed, missed, the landing claim | `docs/YOLDAGI-YUK.md` — agreed 2026-10-27 (his 1a 2a 3a 4a 5a), BUILT; v2 is the design as judged |
| Horgos and Yallama hold the truck until the logist's press — the wait as typed, the phone's arrival, the late warning once per wait | `docs/XORGOS-NAVBAT.md` — agreed 2026-11-08 (his 1a 2a 3a 4a 5a, code HOR), BUILT; §5 is the design as judged |
| **AI sotuvchi** — the shadow salesperson on HIS personal Telegram session: drafts, his ✅, the ban fuses, the calc loop, strangers, the knowledge page | `docs/AI-SOTUVCHI.md` (§17 = phase 1 as built, §17.14 = his four sets of answers 2026-10-24, binding; **§18 = the road to an autonomous sales manager** — two context windows, «80 %» as a measured number, his six questions of 2026-11-10; **§18.3 = «o'zi yuborish», the auto-send layer AS BUILT** on his answer of 2026-11-11, migration 0145; **§18.8 = the FULL seller's part 1 AS BUILT** — the price act «Narx», «✍️ Savolga javob», «📝 Tuzatish» lessons, six languages, the account's limits, migration 0148, and **the reader corpus** every reader change runs first) + `docs/AI-SOTUVCHI-REVIEW.md` (the pre-code review); phase 1 SHIPPED and live; auto-send SHIPPED, armed only by him; full seller part 1 + 1b SHIPPED («Narx» may be ticked after 1b); **§18.9 = part 2 AS BUILT** (the calc sent by itself, the VED answer with his markup, the card and the funnel; migration 0149); part 3 next |
| **To'liq AI sotuvchi** — the TARGET product (a fully autonomous sales agent): lifecycle, rights per action, the guard, channels, the road — and **the build handoff** | `docs/AI-SOTUVCHI-TOLIQ.md` — design v2 of 2026-11-19; **§11 = his answers of 2026-11-20, BINDING**. **Stage 0 and stage 1a are BUILT** (stage 0 + K1 in PR #157; 1a «To'siqlar olib tashlanadi» + «Hajm» + P7 «Avia kunlari», migration 0151, DECISIONS #1816-#1847 — `qurish/STAGE-0-1A.md` with its «as built» blocks and «Judged before code» J1-J35, binding); **stage 1b «Suhbatni yuritish» is BUILT** (migration 0159, DECISIONS #1966-#1986, `qurish/STAGE-1B-1C.md` «1b as built»); reading images and files (2a) is BUILT, voice (2b) waits for its trial; **1c is BUILT** («1c as built» in the same file). **A session that builds starts at `docs/AI-SOTUVCHI-TOLIQ-QURISH.md`** (the build contract: precedence, the rules no stage may undo, how a stage is run), then the next stage's plan in `docs/ai-toliq/qurish/` (`STAGE-3A.md` and `STAGE-3B.md` next) and `qurish/COVERAGE.md` (§A every answer → its stage, §C the shared names, §E the questions still to ask him); the critics, the code maps and the 303 safety cases in `docs/ai-toliq/`; `critic-feasibility.md` §A = the 35 earlier answers it touches |
| **Mijoz topuvchi agent** (the separate client-finding service — NOT the AI sotuvchi, though both say «agent»): its webhook door, the belt, the unreminded clock, the suppression and outcomes feeds; an agent lead's AI reply waits for the agent's playbook window | `docs/AGENT-FEED.md` (DECISIONS #1545-#1570; the lead source `agent`, `/api/agent/*`, `crm/agent-feed.ts` — while `agent_*` tables, `/agent on` and `wms/agent/**` are the AI sotuvchi's) |
| A client's many deals priced on one truck in ONE table; a cancelled truck's number comes back; the destination fixed before departure | `docs/NARX-VA-RAQAM.md` — agreed 2026-11-08 (his «1a 2a 3a 4a 5a 6a 7a 8a»), BUILT; §3 binding, §4 as built |
| «🧮 Hisoblatish» and «🤖 AI rastamojka» as two doors — no question per file, the plain summary and the VED's money-free note, the AI table without echo, one prompt kept last, one question per burst | `docs/IKKI-ESHIK.md` — agreed 2026-11-08 (his «sen aytgandek bolsin» = 1a-6a, every ⭐), SHIPPED; its «As built» bullets override the sections they sit in |
| The lot tarkibi's six fixes — the document optional, the name every list shows (`receipts/lot-name.ts`), a row per good in the agent file, 🤖 on a tarkib line and the editor that re-seeds by merge, the invoice as positions with the asked merge, «Маркировка» and the red stickers | `docs/TARKIB-TUZATISH.md` — his message of 2026-11-10, built with every ⭐ (ten questions out); §9 and every «As built» block override the sections they sit in |
| The three suggestions after it — the tarkib filled from the client's file by AI («🤖 Fayldan to'ldirish»), the client's own ✅/❌ in Telegram (the push's third row, «📨 Mijozdan so'rash», the ❌ as a veto, «E'tirozni yopish»), the pressed-AI ledger and its daily limits | `docs/TARKIB-TAKLIFLAR.md` — his «Hammasi yulduzcha javob va taklifingni qoshamiz» (2026-11-11), BUILT; **§7 is binding** (as judged and as built), §8 the deploy, §10 stated-not-built |
| «🤖 AI rastamojka» reads every file before «Tasdiqlash» — the wholeness predicate, «👤 VED hisoblasin», the streamed reading that keeps a cut, every sheet of a workbook judged, the column reader (deep headers, cards, total and footer rows named) | `docs/FAYL-OQISH.md` — his report of 2026-11-10, §6's three questions built as ⭐ (answer awaited), SHIPPED; its «As built» bullets (A/B, after the review of the fixes, after the check) override the sections they sit in |
| The prixod CARD in one order — summary with «Jami», one «ties» card, one anatomy and one row of actions per lot, files \| costs, thread \| folds, «Boshqa amallar», the phone's order | `docs/PRIXOD-KARTA.md` — his sentence of 2026-11-11, BUILT; a layout round (no door, action, read or URL changed); **§7 is binding** (as judged by the two lenses that came back) |
| The seller's ONE «Prixod keldi» message and its two buttons («📎 Fayl qo'shish» — the file collection in the staff bot, «🔗 Bitim biriktirish» — the card at its deal block), the client's ✅/❌ covering kilos and cubic metres, the AI's bill on the evening summary | `docs/PRIXOD-XABARI.md` — his message of 2026-11-11 («4 ha … 8 ha … prixod keldi desin sotuvchiga … ikta button»), BUILT; **§G is binding** (as judged and as built; **§G.G = after the as-built review, overrides G.C-G.E**; **§G.H = after the merge with the card round**), §F stated-not-built and the seven questions out |
| His answers to those seven — the client asked AGAIN by itself after a re-weigh (1b), the staff tick remembering kg/m³ (2b), a seller adding files on the card (4b); 3a 5a 6a pinned, 7 asked again as 7.1/7.2 | `docs/PRIXOD-JAVOBLAR.md` — his «1 b / 2 b / 4 b / 7 …» of 2026-11-12, BUILT; **§8 is binding** (the four lenses as judged and as built; §8.1 the as-built review, §8.2 the fixes reviewed) |
| «🧾 Tax refund» on a prixod (screens, papers, the China-leaving reminder) and «Bitimsiz / hisobsiz yuk» (the one sentence, the list, the morning message, «🧮 Hisoblatishga yuborish») | `docs/TAX-REFUND-BITIMSIZ.md` — his «1 b / 2 b / 5 b / 6 b / Qolganlari sen aytgandek» of 2026-12-03, BUILT; **§J is binding** (as judged), and DECISIONS #1863-#1866 override it where the as-built review changed it (`closed`, clause (iii) withdrawn, the papers-sent window) |
| The yo'lkira tariff as dated LISTS — a zone's column from a date, the one writer, the editor, the deletes and the move of a mistyped zone; **Horgos reads Kashgar's column** | `docs/TARIF-ROYXAT.md` — his «2.5 b» of 2026-12-08 (the rest ⭐), BUILT; **§2 is binding** (as judged by four lenses and as built), **§6 = reviewed as built, §7 = the fixes reviewed, §8 = their independent check — all override §2 where they differ**, §4 the deploy; **§9 = Horgos follows Kashgar from 09.12.2026 (his «1 a», 2026-12-09), BUILT, no migration — binding** |
| A truck's plate beside its name everywhere — Excel, screens, Telegram, the bot's plate lookup, factory trips too | `docs/MASHINA-RAQAMI.md` — his message of 2026-12-10, BUILT with the ⭐ (two questions out); its «As built» section and DECISIONS #1885-#1892 override the design above it |
| **How far each tax refund has gone** — the factory's WeChat group, the agent, the papers, the money; which truck is held at «Jo'natish» and who may pass | `docs/TAX-REFUND-NAZORATI.md` — his answers of 2026-12-25, BUILT, migration 0169; reverses 4a / 8a of `docs/TAX-REFUND-BITIMSIZ.md` |
| **Which goods need which paper**, to leave China and to enter Uzbekistan — the base by TNVED code, the truck's list, the question before departure, what the data lacks | `docs/TOVAR-HUJJATLARI.md` — his messages of 2026-12-29, BUILT, migration 0176 |
| **The truck's invoice edited in the system** — the draft, «Baza» by the typed value, the 90 + 15 day rule, the hidden reference, no price of ours; a tarkib good's own picture | `docs/FURA-INVOYSI.md` — his answers of 2026-12-29, BUILT, migration 0175 |
| **Lgotalar** — which act lowers a TNVED code's duty, until when, on what condition; how a new act is added | `docs/LGOTALAR.md` — his «tenved kodlarda ligota bolsa» of 2026-12-28, BUILT, migration 0173 |
| **One client's invoice for several prixods** — the ties, what stayed off the truck, the questions at «Jo'natish» and their answers in the «Lenta» | `docs/MIJOZ-INVOYSI.md` — his design of 2026-12-26, BUILT, migration 0172 |
| **Whose turn a prixod is** — the four questions, the malumotchi, one VED per client, the papers, the client's side, the day's table, the stop | `docs/PRIXOD-TARTIBI.md` — his answers of 2027-01-01, parts 1-6 BUILT (the two switches of part 6 ship OFF), migrations 0180-0185 |
| **The AI answers price requests by e-mail** — connecting a mailbox, what it does and does not do | `docs/AI-POCHTA.md` — BUILT, migration 0179 |
| The nightly database dump in the owner's Telegram; restoring from it; the off-site options for photographs | `docs/BACKUP.md` (first section and «Tiklash»), DECISIONS #1918-#1927 — his «2b qogani yulduzcha» of 2026-12-22, BUILT, no migration |
| «Pul qayerga ketdi» — every cost and expense in one place, the twin alarm, the filter's own total, money with counterparties | `docs/SARFLAR.md` — §8 binding, §9 as built, §10 = the filter and the counterparties (2026-12-22) |
| **The customer's live 3D map** and 3D cartons in the Telegram cabinet, the close-up pictures the server draws, our lorry as the icon | `docs/JONLI-XARITA.md` — his «cabinet yoqdi shuni qoshsak boladi» of 2026-12-30, BUILT, no migration |
| **Handing cargo out** — the counter by COUNT and by truck, no debt / price ban, «Qaytarish», the keeper counting his own truck in | `docs/YUK-BERISH.md` — his message and «1 b / 2 b / qolgani yulduzcha» of 2026-12-22, BUILT, no migration; **§7 is binding** (as judged and as built) |
| The tarkib's Chinese names (translator + AI check, nobody confirms), the tarkib instead of the warehouse's word everywhere, «退税 / Tax refund» as words on the papers, «invoysni mijoz o'zi beradi» | `docs/TARKIB-XITOYCHA.md` — his items 5, 6, 8 and answers of 2026-12-22, BUILT; migration 0155 |
| **The truck's «Lenta» tab** — its history, its files, notes that message nobody; who sees which money line; sellers see neither the tab nor the truck's files; the same tab on a factory trip | `docs/PARTIYA-LENTA.md` — his «hammassi yulduzcha» of 2026-12-22, BUILT, migrations 0157 and 0158 (DECISIONS #1937-#1939, #1962-#1965) |
| **Factory trips in a plan** — a load that has no carton yet, offered / owed / came / missed, the claim at the receive door | `docs/ZAVOD-PLANDA.md` — his «2 hammassi yulduzcha. ha sen taklifingni qosh» of 2026-12-22, BUILT, migration 0156; §4 = the rules a change must keep; reverses 2 a of `docs/YOLDAGI-YUK.md` |

## State — 2026-08-23

**VED phases A-E1 are on this branch** (`docs/VED.md`; migrations
**0085**-**0089** — the ledger must reach **90**). **The module is done bar
E2, which is gated on data that does not exist yet.**

**Phase E1 — hisob vs haqiqat** (#804-800). **The headline is that the
design's own money comparison could not ship**: `calc_versions.freight_usd`
is the tariff's LIST price and `cost_allocations.amount_usd` is what the road
cost, so their difference is MARGIN — measured on his own tariff, a 30 m³ /
200 kg/m³ cn load quotes $4,800 against roughly $2,700 of truck, i.e. **+78 %
for ever on a calculation executed exactly as quoted**, tripping every
threshold on every correct calculation. So `moneyPct` is **CUSTOMS ONLY**
(duty + VAT + fee is money payable to the STATE and the accountant types the
same payment into the grid — two measurements of ONE fact, so a gap is an
error and not a margin), and that is also where `ai_duty_pct` lands, which
closes the owner's loop: the model proposes the duty, the duty drives the
customs figure, and this is where confirming it blind turns into money.
Freight gets a deterministic BAND CHECK at the arrived density instead —
«quoted band 151-200 at $160/m³, cargo arrived at 96 kg/m³» — which is the
decision the VED actually makes. **The join did not exist**: `calc_requests`
names a card, `receipts` names a deal, and a deal carries many of both (0085
dropped «one open request per card», `dealFor` sends every repeat client to
their newest OPEN deal, no seeded stage carries a cargo trigger) — so
`receipts.calc_request_id` (0089) at the RECEIPT grain, ONE writer
(`calc/link.ts` `stampCalcLink`, called from `createReceipt` — which writes
`deal_id` on its own INSERT and never goes through `linkReceipt` — plus
`linkReceipt` and `sealCalculation`), guarded by «exactly one sealed request»
AND the quote's own `valid_until` window, and **an `auto` link is a
SUGGESTION that scores nobody**: `measurableLinkSql` demands a person's
confirmation, because a guess that silently scores a person is worse than no
number. A correction ADOPTS its predecessor's cargo at SEAL time (not at
recalc — `recalcFromSealed` inserts a request with NO version, so an
abandoned correction would strand the cargo on a priceless one), and the
measurement's «not superseded» clause is deliberately NOT
`payableOffersSql`'s: money must stop paying on a promise a correction
replaced, a measurement must not drop a shipment that was priced and arrived.
A ✅ now records what stood on the screen (`confirmed_warnings`/`confirm_via`)
— **two writers clear it**, `unconfirm()` and the clear `setGroupRates`
INLINES, and `pullBazasFromDictionary` had none at all. A warning needs the
`dictionaryRates !== null` half or the first list is 100 % of the company
(the dictionaries ship EMPTY, so `rate_source='typed'` is true of every group
there is); `lowConfidenceSealed` was counting the ORPHAN group `mergeProposals`
mints with `aiProposed:false`. Six refusals — ⚠ and a reason, never a $0 —
and `no_actual_cost` NAMES the cost types it found, because the mapping
(`calc_customs_cost_type_codes`) is DATA and a type he mints gets a `t_…`
code matched by nothing. Two clocks: sealed-at for coverage/warnings,
arrived-at + `calc_actual_settle_days` for the arithmetic, or the table is
empty until the 18th of every month. `/hisoblash/nazorat` behind a THIRD
door (`calcControlScopeFor`: `finance.reports`→all, `ved.docs`→own,
seller→none — `upsaleScopeFor` would lock out the measured person AND admit
every seller to a pure cost breakdown), reached from `/hisoblash/narxlar`,
the one calc screen the accountant can open; all four roles opened in a real
browser. **`ON DELETE SET NULL` cannot coexist with a CHECK spanning the FK
column** — measured, and I wrote that bug TWICE before its own test caught
the second one (#809). Found by LOOKING at the screen, not by a test: the
completeness gate used `compareQuote`'s worst-of-both, so cargo that arrived
in full but lighter than quoted read «not all arrived» and hid the exact
error the round exists to show (#813). Also fixed: `suggestTnved`'s Anthropic
client had no timeout (round 101's defect, in the file that never learned
it). **17 red proofs, all by string edit**; the harness itself corrupted two
files because an empty replacement is not reversible (#815). **1967
unit/integration + 177 e2e** green on a fresh gsr_ci in CI's order;
screenshots at 360×800 and 1280×900, document width equal to the viewport at
both. **E2 waits for ≥20 sealed versions with confirmed links and a non-empty
price book**; per-TNVED comparison and the nightly AI pass are CUT and owed
to him as an explicit «yo'q».

**E1 was then AUDITED AS SHIPPED** (#816-816, five lenses, verify-to-refute,
25 candidates → 11 confirmed and fixed). **The headline is that the screen
could never have worked**: the arrival CTE asked for `to_status='in_stock'`
into a UZ warehouse and unloading writes `ready_for_pickup` at a customs or
distribution warehouse, which every Uzbek destination is — measured, 79 of 79
— so `settled` was false FOR EVER and the comparison would have rendered
empty on every truck for months. The correct rule already existed, commented,
in `documents/arrivals.ts`; I restated it instead of importing it, which is
#513 inside the round about #513. Also: the link BUTTONS were gated on the
page's audience and never on «own», so a VED could erase a colleague's
measurement (scope is a REQUIRED argument now, `assertMine` on both ends);
`linkReceipt`'s RE-FILE branch kept the calc link that its DETACH branch
clears, so the old deal went on being scored by cargo that left it;
`linked` fanned out over the company's whole history to produce 200 rows and
`stampCalcLink` had NO index on `(entity_type, entity_id)` while running
inside `createReceipt`'s transaction; the settle gate ran in JS after
`LIMIT 200` and the two clocks pull opposite ways, so the table empties when
the month is busiest; `cargo_incomplete` was volume-only and a rastamojka
quote needs no volume, so BOTH cargo guards were dead for that section;
`coalesce(customs_by_client,false)` is a two-state reading of a three-state
column and hid «mijoz o'z firmasi bilan» set on the batch card; a batch-scope
customs bill with no FX rate was invisible to every CTE; and
`calc_customs_deviation_pct` shipped with NO reader at all — 0064's
`tg_peer_index` mistake in the same round that refused to make one. **11 more
red proofs.** PROCESS (#824): the first wiring test INSERTED a dated tariff
row and repriced every seal in two other files; its no-rate currency was one
another test file creates (green here, red on a fresh database, #380); and a
strip marker must be UNIQUE, not merely present, or the restore welds a
duplicate in. **2003 unit/integration + 177 e2e** green on a fresh gsr_ci in
CI's order.

Phase B is the workspace that replaces the Excel. A price on the screen is a
DRAFT (recomputed from the dictionaries every render); a price in
`calc_versions` is a FACT (written once, carrying the tariff row and every
rate that made it); **the seal is the one door between them**. Three
dictionaries born here, all versioned by `effective_date` and read like
`fx_rates` — with **no earliest-row fallback**, because a missing baza means
nobody has ever priced this product. Baza + rates live at
`/hisoblash/lugatlar` under `ved.docs` (a `ved_manager` cannot open ANY
`/admin/*` page); the freight tariff lives at `/admin/tarif` under
`admin.dictionaries.manage`, so the person giving the discount cannot move
the list price it is measured against.

The engine (`calc/pricing.ts`, pure) **never returns a number it had to
invent** — every entry point answers `{ok}` or `{ok:false, reason}`, and the
screen prints ⚠ + the reason, never `$0`. The priced unit is the **ITEM**
(one TNVED code holds several products with different bazas). His tariff lives in
`calc/tariff-seed.ts` (one home for the seed AND the fence, #513) and is now
CONTIGUOUS by his own answers — «700–900» became **701–999**, so 700 stays in
«501–700» and 900-999 takes the $320 row; a unit test walks every whole
density 1..1500 in both zones and asserts exactly one band claims each. The
lookup still **refuses** a hole (`band_missing`) and an overlap
(`band_ambiguous`), because that is a property of the tariff a person edits
tomorrow, not of today's data. The band is looked up by a WHOLE
kg/m³, or an ordinary 100.4 falls between «1–100» and «101–150» and is
covered by neither. The seal is one transaction whose UPDATE RETURNS the
version number; there is **no re-open** — a correction is a NEW request
(`supersedes_request_id`), which is also what an expired quote needs. The
sealed price is written onto the card and LOCKED: both ✏️ forms lose their
quote inputs and `updateLead`/`updateDeal` refuse a changed one, with the
locked branch re-posting the values as hidden inputs (#171). **The model
proposes words and can never reach a number**: `rate_source`/`baza_source`
allow `'dictionary'|'typed'` and there is no `'ai'`, every group must be
confirmed by a person, and `tests/unit/ai-advisory.test.ts` pins all three
fences. Decisions **#767-760**. Phase A's typed «Bajarildi» deliberately
STAYS — the dictionaries ship empty, so on deploy morning nothing can be
sealed at all.

**1799 unit/integration + 166 e2e green** on a fresh `gsr_ci` in CI's order
(vitest, then Playwright without re-seeding); screenshots at 360×800 and
1280×900, document width equal to the viewport at both. m8-crm's two desktop
drag tests failed once in an earlier full run and passed alone and in the
next two full runs — recorded as a flake, not diagnosed.

**His three tariff answers arrived the same night** («1 sen aytgandek / 2
ozing togirla ketma ket qanday kelyabti shunga mosla / 3 shunday qolsim») and
are built: 900-999 → the $320/$200 row, bands run consecutively (each starts
at the previous one's top plus one), the 1000 step stays a step. Recorded as a
SEED correction and not a dated superseding row, because 0086 has never
deployed and the seed writes only into an empty table. Decision **#776**.

**Round 110 — the shipped-code audit** (#777-764): phase B was reviewed
before code and never as shipped, so six adversarial lenses were run over the
commit. **The headline is NaN through all three layers**: `Number('1 000')` is
NaN, NaN answers false to every comparison a guard is made of, postgres stores
`'NaN'::numeric` and answers TRUE to `>= 0` — so the seal's own
`total_usd >= 0` CHECK put an unreadable price on a LOCKED card. Measured:
`totalsFor` returned `{ok:true}` with a NaN total. Fixed in the engine
(`isNumber` → `not_a_number`), the services (`mustBeNumber` → `bad_number`)
and the migration (`<> 'NaN'::numeric` on every money column — the only
comparison postgres has that excludes it). Second blocker: a SEALED request
stopped following a won lead, because `rekeyLeadCalcRequests` filtered
`openRequests` — the new deal got the number with none of the lock, at exactly
the moment a quote becomes an invoice; #767 had written that rule down and the
code shipped without it. Plus: a confirmation now clears when a BAZA changes
or cargo moves between groups (not only when a rate changes), `pullRates`
reads the dictionary server-side instead of stamping the browser's numbers
as the dictionary's word, and the sealed panel no longer prints «$0.00» for a
line its section does not have. Red proofs ×3. **1810 unit/integration + 166
e2e** green on a fresh gsr_ci in CI's order.

**Phase C — the offer, the price book and the history** (#780-772). The
fourth dictionary is keyed on the **TNVED CODE** and not the product name,
which is the round's whole design: a name does not normalise («Ayollar
kurtkasi» / «куртка жен.» / «women's jacket» are one thing and three strings)
while a code is written down and CONFIRMED by a person before anything can be
sealed against it. `calc_price_book` reads like `fx_rates` — newest row on or
before the day, **no earliest-row fallback** — and stores the **CLIENT** price,
because a book filled from `calc_versions` would be a book of floors labelled
as prices. `calc_offers` records what a seller actually told a customer:
quoting below the sealed floor is ALLOWED and FLAGGED (`below_floor`), never
refused — a hard lock while a seller is on the phone is a lock they route
around by not using the screen, and phase D turns the flag into the upsale.
The offer text NEVER prints the sealed total, never DECOMPOSES the price
(`freight_usd` and `freight_list_usd` come from one value, so showing the
parts hands the customer our list price and lets them subtract the discount)
and carries **no emoji** — measured in NotoSansSC, every emoji has glyph id 0,
i.e. a hole in a customer's PDF with no error anywhere; the Telegram text and
the PDF are ONE shape (`offerLines`) rendered twice. Delivery is reported
HONESTLY: `notifyStaffTelegram` queues a row whether or not the person has a
linked chat and the drain settles an unlinked one as `muted`, which
`notificationProblemCount` excludes — so `recordOffer` asks the drain's own
predicate first and the screen says «⚠ Telegram ulanmagan». History is
per-SECTION (a per-cube figure is freight alone on a yolkira quote and
everything on a podklyuch one) and per-CODE, and refuses a per-product figure
it cannot make exactly: customs is exact from the group's own stored number,
**freight is NEVER allocated** (measured — a 30 m³ mix lands in band 451-500
at $290/m³ while the monitors alone are band 1-100 at $110/m³, 2.64×), and
`groupPerUnit` refuses unless EVERY item carries the measure. Two query
shapes are the rules restated: `quoteHistoryFor` uses EXISTS and not a JOIN
(a join returns the version once per GROUP, so «last five quotes» becomes
«last five group rows»), and `lastQuotesByCode` is ONE query with
`row_number() OVER (PARTITION BY code …)` (#74's per-stage cap — a plain LIMIT
lets a busy code crowd out a quiet one). The monthly review is a
NOTIFICATION on a DAILY clock with a monthly claim, silent when nothing is
stale. `/api/calc/[versionId]/offer.pdf` carries an EXPLICIT door because this
app has no middleware at all (#721-726). Red proofs ×5, **one of which stayed
GREEN** — the NaN test was measuring the column's CHECK, not the engine, and
was re-anchored on the error CODE (#787). **1876 unit/integration + 170 e2e**
green on a fresh gsr_ci in CI's order.

**Found while LOOKING at phase C's own PDF, not by a test** (#788): the PDF
font cannot write Uzbek Cyrillic. MEASURED — **ў Ў қ Қ ғ Ғ ҳ Ҳ all have glyph
id 0** in `NotoSansSC-Regular.ttf`, with thirty more inside the 0x400-0x45F
range `BASE_CHARS` asks for; `.notdef` raises nothing, so the character is a
blank box on the document. Russian is fine, which is why a year passed: the
**handover act** has been printing customer and receiver names since it
shipped, and a name in Uzbek Cyrillic was signed off with holes in it.
`pdfTextCleaner()` in `cjk-font.ts` transliterates the eight into Latin Uzbek
(the apostrophe is ASCII, because U+02BC is glyph 0 too) and DROPS anything
else undrawable — an emoji in a Telegram display name is ordinary, and a gap
reads as a gap where a box reads as corruption. Both PDF builders use it.
`tests/unit/pdf-glyphs.test.ts` measures the FONT, so replacing it turns the
finding's own assertion red.

**Found while DESIGNING phase D** (#789): the same defect as #778, one table
over. `recordOffer` denormalises the card onto `calc_offers` and
`rekeyLeadCalcRequests` moved `calc_requests` alone — so on a won lead the
price stayed locked (#778's fix working) while `offersFor('deal', …)` came
back EMPTY and what the seller promised the customer vanished from the only
card that still exists. Measured, not argued: the integration test was
written first and was red. The fence is DERIVED —
`tests/unit/calc-rekey.test.ts` reads the schema for every `calc_*` table
carrying both entity columns and asserts the re-key names each, so a third
turns it red the day it is added. `crm_activities` carries the same pair and
is deliberately NOT moved: a lead's lenta is that lead's history.

**Phase C leaked the client price to the VED, and law 4 forbids it** (#790-777).
Found by phase D's design review, verified against the seeded matrix:
`DEAL_WRITE_PERMISSIONS` carries **`ved.docs`** on purpose (the VED
recalculates jobs), so `canWriteDeal` — phase C's gate on the offer PDF, the
card's offer list, the offer FORM and `/hisoblash/narxlar`'s client-price line
— answers TRUE for exactly the person law 4 excludes, and upsale is client
price minus a floor the VED computed themselves. `upsaleScopeFor` keys on
**`finance.reports`** and NOT round 91's `seesAllMoney`, because that one is
`finance.manage || clients.manage` and **`ved_manager` holds `finance.manage`**
(red-proven: swapping them turns the role matrix red on the VED). It is not a
hierarchy but **two views of one row**, since law 10 pulls the other way: the
VED reads the cost side and never a client price; the seller reads the prices
— law 10's own drift control — and never the floor, which means the WHOLE
derived family goes (`totalUsd`, `perM3Usd`, `perKgUsd`, the group's customs;
nulling the total alone leaves the floor one multiplication from the volume on
the same row) and the card LINK with it, because `/bitimlar/[id]` prints the
seal with no ownership gate. `scope` is a REQUIRED argument — an optional one
fails OPEN, and making it required turned every caller into a compile error
that named itself. **The browser then found the defect in the opposite
direction**: the same old door had also locked out the BUXGALTER, the one
person law 4 names besides the owner. A permission fix is half-verified until
somebody who is not an admin opens the screen (#792, round 43's lesson).
Measured across four roles. The test is BEHAVIOURAL over every seeded role,
because the exclusion is a property of a matrix he edits with checkboxes.
STATED, not fixed: `/bitimlar/[id]` has no ownership gate at all — a CRM
access round, not a line in this module.

**Phase D — the upsale** (#793-787; migration **0088**, ledger must reach
**89**). Designed and judged by 12 agents over five lenses before code — 27
findings, absorbed. **The upsale is DERIVED and never stored**: client price
minus the sealed floor, both parents immutable, so writing the difference
down could only create a way for it to disagree with itself; what IS stored
is whether the promise was allowed and whether the money was handed over
(NULL on `payout_expense_id` being the whole pay-twice fence).
`payableOffersSql()` is the one home for five rules — one payable per JOB
(re-offering is the designed workflow, so without a per-request rank every
re-quote is a second commission on one sale), on the current version, on a
request nobody superseded, released, and positive — and `payUpsale` embeds
the SAME fragment in its claim rather than trusting the ticked ids. **Two
things concede and the freight columns are NOT one of them**: traced, the
seal writes both from one expression, so testing them for inequality finds a
concession never on a freight quote and fires on EVERY rastamojka one. The
below-floor lock goes on the **PROMISE, not the record** — the row is always
written (that is the owner's visibility) while the text, the PDF, the card's
price and the payout all wait on `approved_at`; that reconciles law 4 with
#781. **A released offer writes the CLIENT price onto the card**, which is
what every revenue surface reads — and that quietly broke the quote lock,
which the design did not see: `quoteLockedFor` returned the sealed floor
while the locked ✏️ form re-posts what it renders (#171), so every later save
on a quoted card would have been refused for ever. Found by reading the lock,
red-proven both ways. The payout is an `expenses` row in a MANDATORY
dedicated category (the recurring slot is (category, date, employee,
warehouse) with no discriminator, so paying out of «Oyliklar» silently
cancels that seller's salary) with a **server-derived** amount. `/upsale` is
two shapes from one query; the paired CHECK caught my own two-step claim in a
test. Red proofs ×5. **1913 unit/integration + 173 e2e** green on a fresh
gsr_ci in CI's order, ledger 89; screenshots at 360×800 and 1280×900,
document width equal to the viewport at both.

PROCESS NOTE (#803): the intermediate commit reached CI with two unused-import
lint errors, because I chained `pnpm lint` and `pnpm vitest` in one block and
grepped only for the vitest summary — so eslint's failure was in the output I
asked for and not in the lines I read, and the block's exit code was vitest's.
That is **#738's trap in a new hat**, and it survived being written down
because the second time it wore a different pipe. Run gates with `&&`, and
grep each gate's OWN failure marker.

**Phase E is open**: calc-vs-actual (which reads the whole `breakdown`
snapshot).

## State — 2026-08-22

**VED phase A is on this branch** (`docs/VED.md`, migration **0085** — the
ledger must reach **86**): the calculation request became a JOB with its own
section/route/kg/kub/goods/materials, the bot and the card form land in ONE
queue at `/hisoblash`, the round-28 clock is reopened with its overdue sweep,
the checklist is the bot's own `missingFields`, a bounce-back needs a typed
reason and the finish records the ANSWER (amount + note, pushed to the
seller). Assignment moved from the seller to the QUEUE (fewest-open-first
over `ved.docs`), and 0052's «one open request per card» index is DROPPED —
a card may carry several jobs. Decisions **#748-751**: the attachment gate
widened for lead notes a request points at (the blocker three reviewers found
independently), `isServerBehind` now knows `42703` as well as `42P01`, and
`ved.docs` is stated as a four-power bundle for the owner to split when he
wants a calc-only person. 1739 unit/integration + 161 e2e green on a fresh
gsr_ci in CI's order; screenshots at 360 and 1280. **Phases B-E are open**:
the workspace and its four dictionaries, the price book, upsale, and the
calc-vs-actual control.

## State — 2026-08-13

`main` is the trunk and **everything is merged into it** — PR #1 = rounds
1-55; #3 = 56-69; #4 = the truck-marker follow-up; #5 = the calls round;
#6 = rounds 70-71; #7 = the calls day-one fixes; #13 = round 74 (capacity);
#14 = rounds 75-76; #15 = round 77; #19 = round 79's card work; #17 = rounds 78-79 (the Telegram ↔ CRM loop);
#20 = round 81's two login holes; #22 = round 83 (ads intake, the drain lock,
demo data out of the seed); #24 = round 85 (the S3 backup); #26 = round 86
(automation rules); #25 = round 87 (the funnel's second door, built by the
OTHER session); #28 = the VPS move's three defects; #30 = the seller's money
scope and the split thread; #31 = the history's place, the logout door and the
agent sheet by truck; #32 = the tray's door, the connect-time week and the
calls selector (all four the OTHER session); #33 = rounds 94-95 (the honest
«javob kutmoqda», then files/reply/forward/share); **#34 = the Meta go-live
docs, the taqsimot and the tarjimon** (the OTHER session's rounds 96-97);
#39 = round 99 (the timeline redesigned after the owner's rejection —
dated journey from `box_movements` + the named road bar); **#36 = the OTHER
session's analytics round** (`/crm/tahlil`, `lost_reasons`, its 0078);
**#40 = the OTHER session's round 100** (his 14-item list's fixes, the
staff+client merged bot keyboard 13A, warehouse lat/lon = its
`0079_warehouse_coords`); **#45 = rounds 103-106** (client codes, the backup
round, the full audit, its open tail — merged AND deployed 2026-08-18,
ledger 83). This branch carries **round 100 (this session) —
the AI yordamchi** (his «sistemamizga AI ulay olamizmi», answers: both
tiers, both surfaces, no client-facing AI, read-only v1): tier 1 for every
staff member = a tool loop over the SAME scoped functions the screens use
(`platform/ai/tools.ts` — botLookup/globalSearch/composeMyDayText, actor
threaded, toolset built per actor); tier 2 for the super_admin/admin ROLE
adds `run_sql` under the **`gsr_ai_reader` Postgres role** (0080: allowlist
default-deny, column-grants minus password/secret columns, four probed
fences, everything on the ONE `.begin` connection — the module `db` runs
UNFENCED, red-proven) plus `cash_flow`/`company_balance` tools, because
money from raw columns is confidently wrong (#701). Surfaces: the staff
bot's text fallback (free lookup first — `codeCandidates` — then the model;
strangers never reach it, and 13A's cabinet buttons next() BEFORE it) and
`/ai` (menu entry only when the key is configured). `ai_questions` = the
audit AND the atomic daily cap (`ai_daily_limit`, 40). Tier 1 runs
claude-sonnet-5, tier 2 claude-opus-5. Found by the review, fixed here:
`botLookup`'s balance line had never learned round 91's money scope (#702).
**His server needs the NEW `ANTHROPIC_API_KEY` in `.env`** (the old one is
burned) — without it everything deploys and the assistant honestly says
«sozlanmagan». PR #41 (this round) is MERGED and **DEPLOYED — he confirmed
81 on 2026-08-13 evening, put the NEW key in, and confirmed the assistant
ANSWERS LIVE («ishlayabti»)** — the AI round is fully in production on both
surfaces.
**Round 101 — the pre-go-live audit** (his «avval audit qilib chiq …
hamma uje ishlatishni boshlaydi ertada»): six lenses, verify-to-refute,
**six confirmed defects, all fixed** (#705-709). The two leaks: the partner
screens + the partner-receipt attachment branch had never learned round
91's money scope (a seller read the whole creditor ledger by URL), and
`handovers/[id]/act` + `batches/[id]/manifest` gated on a LOGIN alone while
their four siblings gated on permission + warehouse. The availability one
is the AI round's own: grammy's poller is SEQUENTIAL and the handler
AWAITED the model, so one admin's question froze every customer's cabinet
for 20-120 s (10 min on a hang — `new Anthropic()` had no timeout); the
answer now dispatches off the middleware and the call carries a 60 s
deadline. Plus: a transient Telegram 429 permanently DROPPED a «yukingiz
keldi» (settled `failed`, and `dueArrivalNotices` reads only `pending`) —
now transient-vs-permanent with a 5-attempt budget; login is verify-then-
throttle (a wrong-guess lockout no longer refuses the owner's correct
password); and the AI daily cap is a real lock — MEASURED, 10 parallel asks
against a limit of 3 granted all ten before the fix. Red proofs ×6, two of
which first stayed GREEN and were re-anchored (#709). No migration.
1580 unit/integration + 155 e2e green on a fresh db in CI's order.

**Round 102 — the first two reports from the floor** (#710-712, the day the
whole staff started). (1) «Bugun qo'ng'iroq» filled up and never emptied:
`followUps` had NO stage filter, so a lead moved to won/lost kept its date
and stayed for ever — and every advert lead arrives booked for TODAY, so the
pile grew by itself. Three parts, two of them his call: the list joins
`lead_stages` and takes `kind='open'` (the bug); a real stage MOVE clears
the follow-up («bosqichni o'zgartirgan zahoti avtomatik tushsin»); and every
day-screen row carries «✓ Bajarildi» / «Ertaga» (`setFollowUp`, ownership
re-derived server-side — the row arrived as an id in a form post). Overdue
OPEN leads deliberately STAY, his answer: late work must not hide.
(2) Photo upload slow in the Chinese warehouses: the interesting theory
(thumbnails silently missing → the serve path falls back to full-size) was
REFUTED by one query on his data — **401 of 406 photos have thumbnails** —
and the real cause was the `for` loop that uploaded 10-20 photos one at a
time from China to Europe. `components/pooled.ts` runs four at once; all
three wizard upload paths use it. Red proofs ×4, one of which first stayed
GREEN because the two lead fixes mask each other (#711 — the fixture now
writes the closed stage directly, which is also what production's existing
rows look like). No migration. 1587 unit/integration + 155 e2e green on a
fresh db in CI's order; one unnamed failure in the first full run did not
recur in the re-run or in three repeats of the touched files.

**Round 103 — the client-code review** (#714-716, his «yangi klientga kod
berishni korib chiq hatolik ketmayabtimi»). The generator itself is SOUND
and that is a finding: the 50-gap main-sequence rule, the lowercase prefix,
a prefix ending in a digit, regex metacharacters, leading zeros, and «a code
is never reused, inactive clients included» all hold — verified, not assumed.
The defects were around it. **The serious one is not about codes at all:**
`createClient` called `getSetting('client_code_prefix')` from INSIDE its
transaction, and `getSetting` runs on the module `db`, i.e. the POOL — so a
transaction already holding one of the ten connections asked for an
eleventh. **MEASURED: 9 simultaneous creates finished in 121 ms, 12 never
returned, `pg_stat_activity` showing exactly ten backends parked on `begin`
/ ClientRead** — a permanent, unrecoverable freeze of the WHOLE app (the
pool is every page's), not a slowdown. One line moved up eleven. Swept
`src/`: the only instance in all 25 files that open a transaction, so the
tripwire `tests/unit/tx-pool.test.ts` guards the RULE (every transaction
body × every pooled name) rather than the function; source-shape on purpose
— a behavioural test for a deadlock takes its own vitest worker down.
Second: the advisory lock serialises the generator against ITSELF (10 at
once → 10 distinct codes; lock stripped → only 2 of 10 survive), but a
MANUAL code takes no lock, so the auto path could lose to it and tell
somebody who typed nothing «bu kod band» — it retries (3) and takes the
next free number, while a TYPED code that is taken is still refused, because
retrying there hands a person a different code from the one on the carton.
Proven deterministically with a held-open second connection, not a burst.
Third: `updateClientAction` had no 23505 catch — a rename race was a white
page (#472's rule). No migration. 1616 unit/integration + **155 e2e all
green** on a fresh gsr_ci in CI's order. TEST LESSON (#716): the race file's first version
re-read the prefix setting at the top of EVERY test, so the «original» it
restored was its own `ZZR` — caught by reading the database after the run,
not by an assertion; snapshot once in `beforeAll`.
**Round 104 — the backup round** (#717-720, his «systemani toliq audit qil,
backup olishni systemasini oylab chiq, rasimlar va hamma back up google
drivega back olamiz»). **THE HEADLINE: the off-site backup had never run
once.** `runBackup` shells out to `pg_dump`; the app image is `node:22-slim`
with no postgres client, so every night = ENOENT → alarm → thrown job, and
`runOffsiteBackup` sits BEHIND that in the same function. Whichever
destination was configured, nothing has ever left the machine. The alarm was
silent too: `sendPendingTelegram` settles a notification as **`muted` with
«telegram not linked»** for an admin with no linked staff chat. The compose
`backup` service (postgres:16) HAS been taking a good dump all along, into
the same volume. Fix, deliberately WITHOUT a Dockerfile change (an
apt.postgresql.org dependency on deploy morning is #472's trap, and it cannot
be tested from this container): `runBackup` ADOPTS a dump written in the last
26 h when it cannot take its own, and names which happened; that also gives
`ops/backup.sh` the alarm it never had — if IT stops, no fresh dump is found
and the failure is raised. `ops/backup.sh` also refuses to prune when its own
dump comes out under 4 KB. **OBJECTS: migration 0081** `backup_objects`
(key + DESTINATION as the PK, so a new destination reads «nothing there
yet»); `backup/objects.ts` copies originals only (thumbnails are derived —
`pnpm restore-objects --thumbs` rebuilds them), holds **2 GB back for the
dump** and alarms rather than crowding it out, verifies the size the
destination reports BEFORE writing the ledger row, and is bounded by a wall
clock so the first night does not run until morning. `pnpm backup-objects` /
`pnpm restore-objects` for the backfill and the recovery; a `BackupPanel` on
/admin so the state is visible without a log. **The jam (#719):** the first
version stopped a run when a batch all failed, so ONE attachment whose bytes
are gone blocked every photograph behind it for ever — found because my own
three test photos never moved in a database holding 100 such rows; the window
now skips past the failures. **The fence (#720):** `tests/unit/tx-pool.test.ts`
now DERIVES the pooled set from the code and follows calls — the audit's
availability lens found `submitPlan` calling `availableByLot()` on the pool
inside its transaction (#714's total freeze, in the warehouse's plan path,
AND a correctness bug: the stock check answered from a connection holding
none of the transaction's locks). Two red proofs stayed GREEN first — a
parameterised handle left the function out of the set, and a generic
signature (`getSetting<K …>`) hid it entirely — so the fence is anchored on
names it must find. 1613 unit/integration green on a fresh gsr_ci.
Ledger must reach **82** (now **83** — round 106's 0082). **Owner still has to: put the Drive credentials in
`.env` (docs/BACKUP.md, publish BEFORE minting the token), decide the 15 GB
question (Google One 100 GB ~$2/mo, or the S3 bucket from round 85), and keep
a copy of `.env` off the server — `TG_SESSION_KEY` is what decrypts the
managers' Telegram sessions.**

**Round 105 — the full-system audit** (#721-726, his «systemani toliq audit
qil … hatoliklar yoqligini oylab analyz qb chiq»). Sixty agents, seven lenses,
every finding given a SKEPTIC and a REPRODUCER and kept only if neither could
refute it: **26 candidates → 19 confirmed, all fixed.** (The five backup
findings read REFUTED in the run because the verifiers read the tree after
round 104 had landed.) CARGO: `editLot` on a VOIDED receipt minted brand-new
live boxes and offered to print their labels — the structural lock reads «no
ACTIVE box has left in_stock» and on a voided receipt the active list is
EMPTY, so `[].some()` passed it (#723); one `lost` or `void` carton blocked
voidReceipt / moveReceipt / returnUnclaimedToSender FOR EVER, so
`splitForCorrection` gives all three the same three sets and leaves terminal
boxes strictly alone (#722); and the unload screen never took back a mark the
server refused — a queue flushed after «Tushirish tugadi» read 150/150 all
green while those cartons were recorded missing, and the fix needed the SERVER
to start naming the refused code first, or it would have done nothing (#724).
MONEY: the client CARD still asked the pre-round-91 money question (a seller
read any customer's balance, reachable by clicking from /suhbatlar);
`cost_allocations.client_id` never followed `assignReceiptClient`, so claimed
unclaimed cargo showed revenue with no cost and vanished from
`landedCostByClient`; a recurring template with a wrong-currency till aborted
the WHOLE monthly run part-way, every month — now refused at save and
per-template caught, with «N tasi o'tmadi» on screen. ACCESS: `/transit` was
gated on a login alone; the other three batch documents checked permission and
not warehouse — all four go through one `guardBatchDocument` now.
AVAILABILITY: **#714's shape a third time** — `confirmReceipt` →
`priceControlOnReceipt(tx)` → `getSetting` on the pool, in the warehouse's
busiest button; and the hisoblatish AI analysis was still awaited on the
sequential bot poller with an Anthropic client built with no timeout.
INTEGRITY: three uncaught 23505/22P02 white pages (`5..` in a number filter,
a duplicate dictionary name, a duplicate field label). **The fence itself
grew twice**: `tx-pool.test.ts` now closes the pooled set TRANSITIVELY and
strips comments first — my own sentence «ONE function for all four…» minted a
pooled function called `for` and every loop in `src/` counted as calling it
(#725). TWO red proofs stayed green before it worked, and #726 records the
worse mistake: I undid one with `git checkout` and took two uncommitted fixes
with it, which is exactly what #430 forbids. 1630 unit/integration + **155
e2e all green** on a fresh gsr_ci in CI's order. Still OPEN from the audit and
stated to him: the tg-listen container holds a pool connection per account,
`sendPendingTelegram` has no claim (a double send is possible if two drains
overlap), a db blip after a successful send can still lose the thread's copy,
and four second-pass candidates the completeness critic named (/map is open to
any login; deactivated staff keep getting notifications; expected-arrival
actions check permission but not warehouse; the in-transit report counts by
the live pointer).

**Round 106 — the audit's open tail** (#727-730, his «ha tuzat» on the
stated-open list). **Migration 0082** (`notify_claim` — `claimed_at` +
'sending' in the status CHECK; count must reach **83**). The drain has a
CLAIM: one `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)
RETURNING`, ten-minute reclaim for a dead drain's rows (attempt counted,
terminal at the cap) — measured, two exhaustive claimers overlap on 0 rows,
600 with the clause stripped. The two double-send SOURCES are dead too:
`startBoss`'s registrations are NAMED with a per-process done-set (the old
«registration is idempotent» comment was false — `boss.work` mints a worker
per call), and `enqueue` is a SENDER (`ensureListening()` = boss.start + a
queue upsert) so tg-listen no longer boots the fleet — which was also
running the nightly backup in a container with no backups volume.
Deactivated staff leave EVERY recipient list (`usersWithPermission`/
`usersWithRoles` ask `users.active`; delivery settles queued rows as
`muted / user deactivated` — user_roles survives deactivation BY DESIGN, so
the filter lives in the lists). `takeListenerLock` holds every account's
advisory lock on ONE shared reserved connection (per-account reservations
would have eaten the pool of ten by the 10th manager, silently); in-process
exclusivity restated as a held-keys set because advisory locks are
reentrant per session. tg-listen's `unsettled` CARRIES the echo, built
BEFORE `markSent` — a db blip between the two writes used to lose the
thread's only copy of a reply the customer already has. The batch-reader
door is ONE list (`wms/batches/read-door.ts`) with four consumers —
/transit, /trucks, /map, search — /map's per-client stock scoped like the
stock screen, trucks by two ends, nav items promising exactly the door's
list (spelled out in nav.ts, platform must not import wms; unit fence pins
the two lists). Expected-arrival services take the writer's scope and
refuse `wrong_warehouse` judged by the ROW. `inTransitBatches` counts
`batch_departed` movements, not the live pointer (#440's last consumer —
a half-unloaded truck drained 180 → 0 on the report). Red proofs ×6;
TEST LESSON (#730): a claim test on a shared queue claims to EXHAUSTION and
restores the foreign rows it parked, or it asserts about strangers (#713).

**Round 107 — the owner's six answered items** (#731-738, his answers
«1b / 2a har biriga / 3 / 4 ha yetarli / 5 sen aytgandek lekin kompakt /
6 faqat ekranda»; the four bigger designs were judged by a 12-agent
adversarial workflow BEFORE code and fourteen decisions were overturned —
every one recorded). **Migration 0083** `expense_requests` (count must reach
**84**). (1) The quick «+» client modal stays OPEN on the minted code — big
mono banner + copy + card link (`QuickClientResult.code`); a `CopyChip`
joined the client card's h1. (2) **Winning a lead is a ceremony**: `winLead`
subsumes convertLead (mint OR attach-by-typed-CODE with the name echoed back
before anything is written — the attach has no undo; client written onto the
lead FIRST so a retry mints nothing twice; ALWAYS a deal carrying the lead's
quote with per-column null mapping — `Number(null)` is a $0 quote; manager =
lead.ownerId or round 91 hides the client from its winner) and every other
door refuses `convert_required`: moveLead (internal `viaConvert` NO action
exposes), updateLead (change-gated), createLead born-won, deleteStage into a
closed target, the bulk bar (won options dropped; «har biriga» = bulk-to-won
refused). `leadFormStages` drops won from LEAD pickers only — deals keep
their plain won move (m9v). A re-win opens a SECOND deal deliberately
(confirm names it); won-without-client legacy leads keep the ConvertForm
door. WonDialog ends in the item-1 banner; m8 rewired; won-law.test.ts pins
the wiring. (3) `priceControlOnReceipt`'s no-deal branch SPLIT: open deals
exist → new `UnlinkedCargo` («biriktiring», naming codes), none →
UnquotedCargo; the prixod staff text carries «bitimga biriktirilmagan» /
«bitimi yo'q — narxlatib qo'ying» via `dealLinked === false` strictly (old
events render unchanged, #688). (4) **Admin home dashboard**
(`admin-dashboard.tsx`): Pul/Yuk/Savdo/Signallar off the screens' own
exported functions; EXCLUSIVE with role flows (both-hats admin keeps the
working home, stated); isAnalyst ROLE + each block's DESTINATION permission;
`salesSnapshot`'s month counts moved to the closed_at clock (it disagreed
with tahlil); open-deals sum FILTERS USD + names the other-currency count;
zaxira = three states (sozlanmagan/bor/OLINMAGAN); `notificationProblemCount`
excludes by-design muted; m9p's tile fence scoped to new `home-tiles` testid.
(5) **Rasxod xabari**: fold on /receive (summa+izoh+chek, photos pre-bound
#180, authorize AT the posted warehouse #514) → event to finance.expenses
holders minus the reporter → queue panel on /accounting/expenses where
«Kiritish» CLAIMS (`WHERE status='open'` — one press wins), a refusal
releases, a crash shows as ⚠ done-with-nothing, voidExpense RE-OPENS the
request (#528 pair). STATED: finance.expenses = buxgalter/admin today; the
logist gets it only if he grants the role «Xarajatlar» on /admin/roles,
which opens the whole expense book — his call. (6) **/stock's yashik
layer**: `crateStock` — member = crate_id + the page's four statuses +
`current_warehouse_id = crates.warehouse_id` (round 31's short-loaded
member red-proven), gated `crates.manage` (every crate surface is; /stock
is a bare login), overflow ⚠ compares values AS PRINTED (numeric strings,
#663), q never reaches the strip, «faqat ekranda» — no Telegram, no XLSX.
Process notes (#738): `pnpm typecheck | tail` reports TAIL's exit code —
two red gates slipped into commits before being caught; a warehouse an
audited action touched can only be DEACTIVATED in cleanup (audit_log FK).

**Round 108 — the third speed round** (#740-742, his «sistema sekin
ishlayabti … ayniqsa crmda»). **Migration 0084** (count must reach **85**).
The slowness was QUEUEING, not any screen: measured on a clone, /crm renders
in 130 ms alone and every statement is under 0.4 ms warm, but the ONE Node
process saturates — 16 concurrent requests = p50 1,070 ms, his sentence
reproduced. What fed the concurrency all day: every open card with a
Telegram panel re-rendered its WHOLE page every 10 s (every 2 s while
`pendingFor` returned rows — and that includes `failed`, which only a human's
✕ clears, so ONE bad reply pinned a tab at half a heavy render per second
FOR EVER); `chatBadges` sorted the entire `tg_messages` table per board
render for a supervision viewer (74.5 ms disk-spill → 1.5 ms index-only);
`activeClientsByPhone` hydrated the whole client book per call per tick;
and the notifications reclaim scanned 680k rows every minute. Fixes: the
**chat pulse** (`/api/chat/pulse` + `ChatPulse` — a token of indexed counts
computed behind the pages' OWN fences, `router.refresh()` only on change,
2 s beat kept for queued/sending only, 120 s floor for what no token sees;
judged by three lenses before code and carrying their six corrections —
`edited_at`, the late-attachment pair, per-status outbox counts +
`max(queued_at)`, the server-evaluated stuck bucket, the account-state word,
and a server-computed BASELINE prop), `chatBadges(viewer, clientIds)`
bounded to the drawn cards, a last-SEVEN-digit SQL prefilter (a strict
superset of `phonesMatch`'s last-nine rule, so JS stays the arbiter), and
two partial indexes. Proven live: a SQL-inserted message reached an open
thread in 4.1 s with no navigation. **#430 broken a THIRD time** (#742): a
red proof reverted with `git checkout` took the round's own uncommitted fix
with it; every later proof used paired `replace()` edits.

**Round 109 — his three items** (#743-746). NO migration (85 stands).
(1) **The dashboard was invisible to him** because round 107 mounted it in
the ELSE of `buildHomeFlow` — and any admin who also carries a working role
HAS a flow, which is how his own accounts are set up («bir admin va
sotuvchi»). Both now: the day's work above, the company below;
`home-dashboard.test.ts` is source-shape (the only behavioural oracle needs
a role grant every later spec would inherit, #183). (2) **A crate is a
PLACE on both screens** — `components/crate-rows.tsx`, one list for /stock
AND the truck card: code · client · «1 mesta» · the crate's OWN m³/kg, with
what is inside on a small second line; over-capacity crates sort FIRST (his
«ogohlantirish spiskani tepasida tursa»), and the rows stay OUTSIDE the
screens' Σ or every crated cube doubles on a number the tannarx reads.
`batchCrates` takes membership from `batchMemberFilter` (#440 — an unloaded
truck's boxes point at nothing, and round 31's short-loaded member must not
ride a truck it missed); gated `crates.manage` like every crate surface.
(3) **The road is DOWNLOADED once** (his «B»): `pnpm fetch-road-geometry`
writes `tracking/road-geometry.ts` — 8 legs, ~12 KB, simplified at 0.02°,
and the running app never calls a routing service; `road(key)` falls back to
the hand-drawn corridor, so the file is an improvement and never a
dependency. Border legs fetched SEPARATELY (no engine drives through a
closed post) and the wait pinned to the ROAD's last point, or the stationary
leg creeps across the border. MY MISTAKE, recorded: the first fetch used a
hand-typed Irkeshtam 0.95° off the app's own, so the Chinese leg stopped
80 km short — endpoints now copied verbatim from map-data's `P` block and
fenced (every leg starts/ends within 0.15° of its named place; the China
corridor never climbs above 43.5°N = his «urumchiga kirmaydi»). A truck
booked China → Uzbekistan in ONE batch is composed of the same legs
(`cnLeg` + `ka2uzLegs`) instead of a straight line, and gains the three
checkpoint segments. Marker work: the warehouse count badge anchors to its
icon, and the SVG fallback finally draws the same cab-and-trailer Leaflet
has had since round 98. **NOTE for the next map round: which renderer he
sees depends on the SERVER** — with `.data/basemap/corridor.pmtiles` absent
the page draws the SVG schematic (round 98 told him to fetch it on the new
VPS; never confirmed). Both renderers read the same `routePoints`.
1705 unit/integration + 157 e2e green on a fresh gsr_ci in CI's order.
**Round 109b — his report AFTER the deploy** (#747): «mashinalar iconkasini
ozgartirmabsan va mashinalar iconi bn soni alohida turibti, skladlarniki
yaxshi chiqibti» — the last clause is the diagnosis (#476). The warehouse
read right because 109's badge fix wrapped its icon in an inline-block span;
the truck had none, and **Tailwind's preflight sets `svg {display:block}`**,
so in the marker's 80 px `text-align:center` box the label centred as TEXT
while the lorry stayed at the left edge — and the label being a BLOCK above
it pushed the icon out of Leaflet's anchored box. MEASURED in a browser: the
lorry was drawn **24 px left and 18 px below its own coordinate**. Now the
label is `position:absolute`, the svg sits in the icon's own 38×28 box, and
`iconSize`/`iconAnchor` agree — re-measured, every marker's centre equals its
point exactly. The ICON is a lorry SILHOUETTE (round 98's was a rounded
SQUARE with a 12 px truck inside, which at map scale reads as a square),
facing left because the corridor runs right-to-left, white halo, drawn
identically in BOTH renderers. `tests/unit/map-markers.test.ts` pins the
shared path, the absolute label and the three numbers. CONSEQUENCE: a
just-departed truck stands ON its origin warehouse and takes the tap
(deliberate — Leaflet's zIndexOffset 1000), so m9c now picks a pin
`elementFromPoint` says is free instead of `.first()`.

**Round 110 — the China round** (#752-758 — renumbered from #748-754 on the
merge, the THIRTEENTH collision: the other session's VED phase A took
#748-751 and merged first; his «sistema xitoyda juda sekin
ishlayabti, planlarni yuklayotgan paytda ishlatib bolmayabti»). NO migration
of its own, but it deploys together with VED phase A's **0085**, so the
ledger must read **86** afterwards. The answer was BYTES nobody was counting, and one thing that was
not slowness at all. **Next compresses what it RENDERS and not a Route
Handler's own `Response`** — measured: the scan screens' manifest went out at
**28,506 bytes with gzip asked for**, and gzipped is **975** (29×); Caddy in
front compressed nothing because the inline-generated Caddyfile had two
directives and `encode` was not one. At 268 B a box row that is 157 KB for a
600-box truck, every 15 s, per phone. **The unload screen re-read the whole
truck after EVERY scan** — round 9's #248-250 fixed that on the LOADING screen
and unload never got it, so a 200-box truck pulled the manifest 200 times
(~31 MB); measured four accepts = four GETs before, **zero** after (it now
carries `flush({sync})` + `flushSoon()` verbatim). **The service worker
reloaded the whole page on every `online` event** (serwist's `reloadOnOnline`
default, confirmed in the built bundle) — on warehouse wifi that is a scan
screen restarting mid-pallet, which is why his word was «ishlatib bolmayabti»
and not «sekin»; off now. Built: `platform/http/json.ts` (gzip on the
THREADPOOL + an ETag that is the hash of the body itself, `If-None-Match`
parsed as a list with the proxy `-gzip` suffix stripped), on
`/api/batches/*/planned`, `/api/plans/stock`, `/api/inventory/expected`; the
screens send `If-None-Match` EXPLICITLY because the SW's NetworkFirst refetch
never carried a conditional request; `encode zstd gzip` on both Caddy
services — **TESTED here with a real Caddy 2.8 in the production shape**
(5,793 → 1,283 B on a route the app does not compress, no double-encoding of
one it does, a `.pmtiles` `Range` read still a plain 206, both generated
Caddyfiles `caddy validate`-clean); one snapshot read on mount instead of two;
no ticking while the screen is not visible; ACTIVE crates only in the
snapshot (a dissolved crate can expand no scan — 612 crates / 1,632 codes /
56 KB rode a five-box batch) and `inArray` for the raw `IN ${array}`.
MEASURED END TO END in a phone-shaped browser with the worker installed:
an open loading screen cost **114 KB per 38 s → 990 bytes**, quiet ticks are
304 with no body, and a colleague's change still lands on the next tick.
STATED, not done (#758): the 304 saves bytes and NOT the ~67 ms of queries —
a round-108-style version probe is the next step; the quick-batch `available`
list still ships 1,500 rows and truncates silently; `batchMemberFilter`'s OR
runs twice per snapshot; HTTP/3 is advertised while compose publishes TCP 443
only. 1723 unit/integration + 157 e2e green on a fresh gsr_ci in CI's order.
LOCAL TRAP worth remembering: a stand-in `.data/basemap/corridor.pmtiles`
makes /map render LEAFLET, and two specs assert the SVG schematic — both
failures were that file, not the code.

**Round 111 — his two reports** (#759-766, «kamera iconni bossa rasimga olish
kamerasi ochilyabti … fildan tanlash yokida rasimga olish qilib ochadigan yoli
borku» + «+ iconkada … klient code ochishni ham qoshishimiz kerak, klient kod
ochilganda avtomatik bitim ochilsin»). NO migration (86 stands). Designed, then
judged by a 5-lens adversarial workflow BEFORE any code: **62 objections, 27
confirmed, 35 refuted** — and three of the confirmed would have shipped as
defects. (1) **`capture="environment"` on four file inputs** forced the camera
and hid the gallery and the file browser; gone from all four. `accept="image/*"`
STAYS on photo slots and the rule is mechanical: those ids feed `lot.photoIds`,
which `lotsValid()` counts as the confirm gate and `LightboxImg` draws as an
`<img>` — `accept` may only be dropped where the handler has an `isImage`
branch (today exactly one: the 📎). **Removing capture unmasked a live defect**:
three of four inputs never cleared `value`, so re-picking the SAME photo after a
failed upload fired no `change` at all — the camera hid it for years by handing
back a fresh temp file each shot. The reset goes AFTER the handler (clearing it
empties `input.files`). `compressPhoto` now throws a typed `PhotoUnreadable`, so
a PDF stops reading as «check the connection» (#669's own mistake); one new key
`common.photoOnly` — NOT `fileTypeUnsupported`, whose text lists PDF as allowed
and would lie on a photo slot (the reviewer proposed it without reading its
words). (2) **`canMintClient`** in platform/clients/service.ts asked by BOTH
doors (app bar draws, action obeys; `authorize()` takes one code so the action
uses the pair-gate idiom); the three doors NOT widened keep their single-code
gate and a test counts them. **The minter is the manager** — his own answer, and
the only workable one: round 91 keys seller reads on that column AND
ReceiptConfirmed/ReadyForPickup/BoxIssued all return an EMPTY recipient list for
a managerless client. «Batafsil →» is per-KIND (it would have bounced the very
seller the door was opened to); the kind chooser became CHIPS above the boxes so
nobody pays an extra tap on their most frequent action. Duplicate-phone warning
on the client path, naming codes AND names, never a refusal (#407 — one person
holds 444/555/777). (3) **The auto-deal's danger was what it BROKE**:
`priceControlOnReceipt` chooses «📎 biriktiring» vs «💰❓ narx qo'ying» by
whether the client has an open deal, so an empty deal per client flips every new
customer's first arrival to «attach it» — and attaching to a quote-less deal
reaches the deviation branch, where `incomparable` → `worthAlerting` false →
**silence for ever**. Both sides fixed off one idea (*an empty deal is not
something to attach to*): `openDealCodes` counts only priced-or-has-lines deals,
and a receipt linked to a quote-less deal emits `UnquotedCargo` naming the deal.
Tested on `quotedAmount === null`, never `deviation.incomparable`. **The linked
half was LIVE since round 107** (winLead always opens a deal, unpriced when the
lead carried no quote) — the red proof failing with the branch removed IS the
demonstration. `bottomOfColumn` + `createDeal(…, {atBottom})` — only this door
passes it, so winLead/the form/the bot keep the top; the hook lives in the two
APP doors and NOT in `createClient` (import-clients would mint ~1,700 shells;
winLead would double). Runs after the client commits in its own try/catch, and
BEFORE `redirect()` (which throws NEXT_REDIRECT). Wizard picker filtered at the
ROUTE, not in `openDealsForClient` (round 38's repair door is its other
consumer). Red proofs ×5. 1780 unit/integration + 161 e2e green on a fresh
gsr_ci in CI's order; measured in a real browser at 360 px (panel 336 px wide,
every control inside it, document 360) and end-to-end as a SELLER: sees both
kinds, opens on a text box, «Batafsil» correctly absent, warning names GS323,
second press mints GS324, both clients and both deals owned by their minter.

Latest migration on this branch: **0089** (`calc_actuals` — the calc↔prixod
join, the confirm record and the seal's three counters, VED phase E1; ledger
must reach **90**);
0088 (`calc_upsale` — the approval and the payout on `calc_offers`, phase D);
0087 (`calc_price_book` — the fourth dictionary and the offer ledger);
0086 (`calc_pricing` — the workspace, three dictionaries and the seal);
0085 (`calc_requests` — the VED queue). Before them:
**0084** (`speed_round` — two partial `notifications`
indexes + `tg_messages.edited_at`; count must reach **85**);
0083 (`expense_requests` — the rasxod xabari queue;
count must reach **84**;
0082 `notify_claim`, 0081 `backup_objects` — round 104/106, count 83;
0080 `ai_assistant` — `ai_questions`,
`v_client_balance_usd` + its equivalence test, the `gsr_ai_reader` role and
its allowlist; **renumbered from 0079 on merge, the ELEVENTH collision** —
the other session's `0079_warehouse_coords` took the same number AND the
same `when` 1785190000048 and merged first, so mine moved to `when` …049;
count must reach **81**;
0079 `warehouse_coords` — the OTHER session's lat/lon on warehouses;
0078 `sales_analytics` — the OTHER session's `lost_reasons` dictionary
and `closed_at` on leads+deals; count 79;
0077 `batch_customs_cleared` — `batches.customs_cleared_at`,
the «rastamojka tugadi» tap, additive and nullable so NULL reads «nobody has
said»;
0076 `client_notices` — the claim ledger behind «one
«yukingiz keldi» per customer per truck»: kind + ref, one row per (client,
kind, ref_type, ref_id), pending until the window closes or `finishUnload`
releases it;
0075 `board_order` — where the owner put a card in its
column, on `leads` AND `deals`, backfilled from the order the board showed the
day it deployed; **renumbered from 0073 on merge, the NINTH collision** — the
other session took 0073 `inbound_routing` and 0074 `lead_field_map` with the
same `when`, so mine also had to move its timestamp, not just its name;
0074 `lead_field_map` — the tarjimon, `lead_intakes.fields` and the routes'
kub window; 0073 `inbound_routing` — `users.inbound_rota` backfilled from the
role flag, plus `inbound_routes`;
0072 `tg_reply_forward` — which message a reply quotes,
and who a message was forwarded from; 0071 `tg_chat_reads` — how far a manager
has read a Telegram dialog, so «javob kutmoqda» can stop lying;
0070 `tg_history_backfill` — the connect-time week's stamp; 0069 `warehouse_quick_batch` — a per-warehouse
switch for unplanned trucks; 0068 `inbound_webhook` — a per-source key for every
platform's own lead form; 0067 `automation_v2` — rule conditions, time triggers
and `automation_fires`; 0066 `inbound_leads` was the ads round;
0065 `tg_chat_lead` — a tray rule may point at a lead;

0064 `tg_lead` was the work-account switch, lead-owned chats and the hashed
peer index; 0063 `call_lead`, 0062 `lead_quote`, 0061 `call_dedup_by_user`,
0060 `call_recorder` and 0059 `reply_templates` are the calls track's). Every
numbered phase is shipped; rounds 56-69 + the calls round + its day-one
fixes were built by ANOTHER session and are on main — read
`docs/CRM-UX.md` before touching lists, search, bulk or quick-create. The
driver app **still needs its v1.3 APK released**
(Actions → driver-apk → artifact → Admin → Haydovchi ilovasi), and the
calls round needs its FIRST APK published the same way (Actions →
calls-apk → artifact → Admin → Qo'ng'iroq ilovasi).

**DEPLOYED — 2026-08-10.** The year-long gap is closed. The owner moved
production to a bigger Contabo VPS (**169.58.150.226**, 4 vCPU / 8 GB) and
deployed `main` onto it in one evening, walked through step by step in chat.
What the move proved and cost is in `docs/DEPLOY.md`; the three code defects it
uncovered are #632-634.

State on the live server: migrations **69** (0068 the tail), 328 clients,
27 users, 7 warehouses, 704 tg messages, 67 call logs, 308 attachments;
Let's Encrypt certificates for `gsrwms.uz` AND `www.gsrwms.uz`; two Telegram
manager accounts came across **still `active` with their sessions intact**,
which is the `.env`/`TG_SESSION_KEY` copy having been done right (the third,
`+998900071900`, was `signed_out` by the manager himself on 08-08, before the
move). **The old server is kept with `app` stopped as the rollback** — do not
let it be deleted for a week, and note its dump is the only off-box copy until
the S3 backup is switched on.

NOT confirmed in chat before the session ended, and worth asking him: the
`tg-listen` log after the move, the MinIO object count old-vs-new, and whether
a call recording and a receipt photo actually PLAY/OPEN in the browser. The
database rows are there; rows do not prove bytes.

**Round — anulirovka (2026-08-26, NO migration; DECISIONS #847-852):** the
super-admin cascade void of a receipt (test data through the whole flow) +
`/admin/anulirovka` registry & bulk cleanup. Designed, judged by 6 lenses (25
confirmed objections, 5 blockers — v1's cascade order would have destroyed
money on a REFUSED annul), rebuilt: one transaction (guards → voidCostEntryInTx
→ the ONE terminal box writer void-box.ts, shared with voidReceipt → crate
dissolve → empty-batch retirement → stamp LAST), re-runnable aftermath
(recompute + empty-scope entry void — the all-test truck's own freight),
`ne(void)` completing #530 on batch/crate bases (RECORDED correction — old
data repricing is deliberate, #849), eleven movement-aggregate surfaces
learned «a void box is not cargo» with a closed-set fence in
annul-wire.test.ts, and the users form finally refuses non-super-admins
granting/removing super_admin (#851). Gate: mayAnnul (super_admin role) on
both sides of every door; registry reads on admin.audit.browse. Client
charges/payments deliberately NEVER auto-voided — the registry counts a
client's live money and links the ledger (#852).

**Round — VED 2.0 phase 1, the law engine (2026-09-01; DECISIONS #854-860;
migration 0091 `calc_law` — ledger must reach 92):** his two files (the
PP-3818 lex.uz export + the 2026 guide) are the spec. 1,489 rates seeded
into `calc_rates` (source 'pp3818', fixed date + ON CONFLICT DO NOTHING =
row-level idempotence; **vat_pct 12 on every row** — the column default 0
would have priced every job VAT-free through pullRates), duty in FOUR
shapes (`duty_mode` advalor|specific|max|plus + specific/unit, two-directional
pair CHECKs; group snapshot NULL = advalor so old seals keep meaning),
longest-prefix lookup (6403120000's own 5 % beats heading 6403's «20 %, min
$3/juft»; `saveRates` carries the shape forward on an exact-code correction),
additional duty on `has_certificate` (request default TRUE, per-group
override for sborniy; bands inclusive-HIGH per the guide's own example 9.2 —
exactly 20 % → +15 %; lgota kills it), excise in the VAT base, and the
VMQ-55 **BHM fee computed per DECLARATION inside `customs_usd`** (setting
`bhm_uzs` 412 000; UZS rate read with NO earliest-row fallback →
`fee_fx_missing` blocker; `fee_override_usd` for a differing tier; **exactly
$1M pays 25 BHM — the shipped `<=` gave it 20 and the boundary test caught
it before commit**). Engine prices kg/dona/1000_dona only and REFUSES
litr/juft/sm3/m2 (`unit_unsupported`) — never reinterprets a quantity.
`rate_off_dictionary` now compares VALUES (the seed flipped «dictionary
answered» from never to always, so source-only would name every group);
lugatlar rates list shows own rows bare + searches the whole book by code
(round 68's DOM crush avoided); the pull stops copying a per-code fee.
Guide examples 9.1-9.3 are permanent engine tests. 4 red proofs. **MERGED
as PR #63 and deployed-ready the same day.**

**Round — VED 2.0 phase 2, the Excel-table workspace (2026-09-01; DECISIONS
#861-867; NO migration — 0091 stands, ledger 92):** the group ceremony is
DELETED. One table, one row per item; a typed TNVED code lands the item in
that code's group by itself (find-or-create, PP-3818 rates pulled at mint,
grey=dictionary/black=typed); ONE «Saqlash» posts every changed cell in ONE
tx opened with `FOR UPDATE` on the request row (`applyTableEdits`/`addItems`/
`deleteItem` in workspace.ts — assertOpen is a check, not a lock; itemCount
recomputed as count(*) in-tx; live AI claim refuses with a 10-min staleness
window). **THE SWEEP** (judge blocker): every save also groups every
coded-but-ungrouped item — intake prefills codes from the TNVED memory, so
the commonest request arrives pre-coded with nothing dirty. **Dirty gate**:
✅/confirm-all/certificate/Muhrlash all wait on unsaved drafts («Avval
saqlang»); refusals carry the ROW (`CalcError.seq`); minted groups announced
(«+N yangi guruh» — a typo'd code surfaces as a surprise group, not a silent
prefix-priced one); group baza addressed by CODE (id-teleport dies with the
id) with the sawBazaUsd/sawMixed stale fence; codes `<datalist>`-completed.
Layout left CardCols (main column was 490px at 1280 — measured); calc-items
is a ONE-element contract (workspace table, or the read-only fallback that
is also the isServerBehind/yolkira/closed rendering); materials a <details>
with the testid on the ROOT; phone read-only with confirm+seal alive.
`baza_off_dictionary` got the values-differ half (the fanout stamps 'typed'
everywhere — source-only would name every group). The round's own 360px
screenshot caught `.btn` beating bare `hidden` (#419's fourth costume) —
desktop-only bar buttons hide behind `hidden md:contents` wrappers. m9zp/
m9zq rewritten to the new flow (numbers unchanged: dictionary supplies
10%/12%, 464/3796.96). 13 new integration tests; 4 red proofs (one stayed
green first — the emptied losing group hid its own unconfirm, #166).

**Round — VED 2.0 phase 3, the unit-driven row (2026-09-01; DECISIONS
#868-873; migration 0092 `calc_measure` — ledger must reach 93):** his own
design («tenved kodni olchov birligiga qarab kg dona m2 chiqsin va bazani
shu yerda sorasin … yonida rastamojka summasi chiqadgan»; answers 1a/2/3a/
4a/5a). The CODE says the measure: `measure_unit`+`measure_qty` on the ITEM,
CHECK admits ONLY juft/litr/m2/sm3 — kg stays on weight_kg, dona/1000_dona
on quantity (one home per fact); pair CHECK; both baza-basis CHECKs widened
sans sm³ (a vehicle's baza is per dona). Engine: `itemMeasure` is the ONE
resolver for the value loop and the specific half; `unit_unsupported`
RETIRED → `measure_missing` names the row. `requestCustomsFor` = the shared
gated request-grain assembly (fee only when every group prices; no partial
sums) consumed by loadWorkspace AND the browser's live bar. Baza moved to
the ROW (his 1a — same code, different prices = separate rows), which
deletes the group-baza fanout and its whole `stale_baza`/`sawMixed` fence;
block identity = GROUP, BlockFooter carries code·law·value·LIVE customs·✅·⚙;
`rate_noted` prices the 21 clause-cut vehicle rows WITH a visible chip. The
audit's three findings closed: `calc_requests.rev` integer clock, every
mutator through `mutateRequest`/`lockRequestInTx` (unit fence classifies
every export), seal CASes `workspace.rev` in-tx → `conflict`, confirms
capture rev via `warningsNow`; drafts keyed by item ID, delete clears its
draft (m9zr red proof), clearing held until rev MOVES (no snap-back).
Deterministic concurrency proof: holder FOR UPDATE + raw SQL in the
holder's own tx; the observer polls `pg_stat_activity wait_event_type=
'Lock'` through the POOL — pg_locks' relation is NULL for a row-lock
waiter, and pg_stat_activity's snapshot FREEZES inside an open tx (both
measured, the first two observers were wrong). `saveTable` = ONE tx
(validate → memory+rates pre-tx → lock → edits by id → adds → regroup+
sweep → merge-identical-rates-only (announced) → prune → measure pass
(keep/clear+named/drop+named) → unconfirm → recount → ONE audit); six door
actions → one `saveTableAction`. **#430 broken a FOURTH time** (#873):
`git checkout -- workspace.ts 2>/dev/null` in a cleanup one-liner destroyed
the round's uncommitted surgery — replayed from the conversation record,
then committed BEFORE the remaining proofs. BUILD TRAP: Next build lint
answers from `.next/cache/eslint` and served the pre-edit file twice —
`rm -rf .next/cache/eslint` when a build contradicts `pnpm lint`. m9zr
(3 e2e): the m² code grows the O'lchov line, live 248 in the footer, seal
280.96; draft-wedge proven in client state. Screenshots at 1280×900 and
360×800, document = viewport; phone read-only with confirm+seal alive.

**Round 112 — his six answered items** (#874-880, his «1a / mijozlarni
orasidan tanlab / 451 / 4c / VED skidka bersa sotuvchi upsale qilish huquqi
bo'lmasin / sen aytgandek»). NO migration (ledger stays 93). Causes confirmed
in the tree before the reply; design judged by 5 lenses BEFORE code (**64
objections, 21 confirmed, 43 refuted**; 28 verifiers died on a session limit
and were judged by hand). THREE confirmed ones re-shaped the design — two were
branches aimed at a state that cannot exist. (1) **The offer PDF**
(`offer-pdf.ts`): logo, company block, doc no (deal code) + the OFFER's date,
client name/code/phone, a GOODS table from **`calc_request_items` and NOT the
sealed `breakdown`** (a yolkira seal carries no groups → no items in the
snapshot → an empty table on the commonest quote), `offerLines()` money rows
verbatim, seller name/phone, signature, page numbers. No price column, no
TNVED (a per-row price decomposes the total, #781). `OfferSheetItem` is a pure
projection with no money field — `offer-sheet.test.ts` pins the type's keys,
that the route never reads `breakdown`, and that every drawn string is in the
`cjkSubsetFor` list (#788). Cells cut by measured width; pdf-lib wraps nothing.
(2) **Win dialog attach = SEARCH** (`/api/clients/search`, stale-answer
counter, hits name the MANAGER, tap = the echo); «Bitim →» is the primary way
out to `/bitimlar/<dealId>`, «Готово» stays secondary. New m8 e2e attaches by
typing «Bobur» → GS102. (3) **`client_code_next`** (setting; empty = old group
rule): first free ≥ N, written back by the generator only, **read AND written
via `tx.execute` inside the advisory lock — never getSetting/setSetting (pool
→ #714 freeze; three lenses found it)**; whole digits only (`gs451` = not
set); skips codes AND unclaimed markings on non-void receipts. The ladder is
the cause: imported Kashgar markings 470…712 within 50 of each other pulled
the «main sequence» to 713. Integration file snapshots/restores the setting
per test (#183). **He must type 451 on /admin/settings once.** (4)
`discountAudience` = admin roles ∪ accountant ∪ requestedBy ∪ the superseded
request's requestedBy; never `finance.debt_override` (= every seller).
(5) **Above a discounted floor is refused** (`discounted_no_upsale` in
`recordOffer`; `total_usd` is NET of the discount) — below stays the
approver's door (v1's readOnly would have closed it); sentence on screen;
band override deliberately not locked. The phase-D «carries NONE» fixture
moved to quote AT the floor. (6) **`canSeal(workspace)`** — one predicate for
`sealCalc`, the seal button and `finishCalcRequest`, which throws
`seal_instead` on a sealable job; the fold hides the price and says
«Muhrlang». My v1 («use the sealed total») was a no-op: the seal CLOSES the
request and «Готово» never renders on a closed one. Bot's «Bajarildi» door
untouched. Red proofs ×5. Postgres died mid-round again (footgun 1); an
audited fixture user is DEACTIVATED in cleanup, never deleted (audit_log FK).
LESSON: re-read the DECISIONS tail and the journal length AFTER a pull — the
other session's VED 2.0 rounds had moved both (#854-873, 0090-0092) and my
first draft cited 86 and #767.
**Found by LOOKING at the round's own PDF through pdfium (#881)**: every DIGIT
drawn full-width — «GS7 7 7», «B-0 0 0 0 6 6» — whenever the embedded HarfBuzz
subset carries its GSUB table; the /W widths were always right, so only a
raster could see it, and the handover act + crate label have had it in
Chrome/Android since #103. `dropSfntTable` (cjk-font.ts) cuts the table by a
directory rewrite — every other byte HarfBuzz wrote stays — and `subset: false`
stays at all four embed sites (`subset: true` also fixes it and is exactly the
fontkit subsetter #103 removed for fonts a thermal printer dropped).
`pdf-embed.test.ts` pins the premise, the cut, the built PDF's font streams
and the four sites. Oracle for a renderer = that renderer: `pip install
pypdfium2`, render, look.
**And the screenshot of item 2 froze the dialog (#882)**: attaching a won lead
to a code that already carries one hits 0021's `leads_client_unique`, `run()`
rethrows a non-CrmError, and `busy` stayed true — greyed button, no sentence,
latent since round 107's typed-code attach. `client_has_lead` at both doors
(the echo NAMES the lead; the UPDATE's 23505 maps to the same word for the
race), both dialog awaits in try/finally; fenced in `won-law.test.ts`. STATED,
not built: a «merge lead into client» door — his call.

**Round — VED 2.0 phase 4, his six post-deploy items (2026-09-04; DECISIONS
#883-888 — renumbered from #874-879 on the merge, the FOURTEENTH collision:
the other session’s round 112 took #874-882 and merged first; migration 0093 `calc_offer_answer` — ledger must reach 94):**
designed, judged by a 5-lens workflow (50 findings: 7 blockers, 19 defects,
all absorbed), built. **The money item: the Готово answer became a second
OFFER ANCHOR** — `calc_offers.version_id` nullable + `request_id` with the
one-anchor CHECK; floor = `answer_amount`; `answerFloorStandsSql`
(version-set.ts) carries five fences (completed, >0 — a NULL floor reads $0
through Number() and any price clears it, USD only, not superseded, no newer
answer AND no later seal on the same card — one sale never pays twice); the
judge's headline was that `offerStandsSql` has FIVE consumers (releaseOffer's
CLAIM, releasedPriceFor, currentOfferFor, bothFiguresForDeals, the PDF) and a
version-only EXISTS bricks every answer-anchored below-floor approval; every
version-only clause in `payableOffersSql` is now guarded
`o.version_id IS NOT NULL` (unguarded, NULL drops the row silently while all
18 version tests stay green). recordOffer re-derives every admission
server-side (answer_missing/answer_not_usd/answer_expired via
quote_valid_days/superseded), deliberately NOT under the rev clock
(lockRequestInTx throws already_closed on any completed request); PDF = ONE
by-offer-id route with the sibling's four gates; ANY seal (expired included)
outranks the answer door; the offers list left the seal block (one list, both
anchors). **Item 3**: `defaultBasisFor(group)` in `calc/basis.ts`, TOTAL over
DutyUnit, in FOUR sites (render, save(), liveItem, serverValueOf's
self-clean) — the judge found sites 3-4; ghost code re-seeds its select;
`saveTable` answers `basisSuspect` (loud, never a silent rewrite); m9zr
asserts auto-m², live-248-before-save and seal 280.96 (per-dona = 230, the
figure IS the proof). **Items 1-2**: footer + phone card print «База $2/kg»
off the LIVE merged pair beside the visible value (#420, no tooltip; the
screenshot caught the doubled $); Итоговая цена big in BOTH panels with one
muted $/m³·$/kg line. **Item 6**: bot GS777 = per-(lot,warehouse) rows with
goods · status split · kg/m³ shares · arrival truck (#853 verbatim), transit
per batch (two-ends widening recorded), Σ, 20-line cap, hidden cargo COUNTED
(«+N karobka boshqa joylarda») — measured 2.1 ms on the clone's fullest
client. 5 red proofs by string edit; new m9zt e2e walks Готово → offer →
floor-hidden text → PDF. STATED to him: m³ has no PP-3818 rate; unclaimed
marking cargo stays out of the code answer; answer offers stay out of the
per-code price history.

**Round — the customs IMPORT baza, sub-round A (2026-09-04; DECISIONS
#889-895; migration 0094 `customs_import` — ledger must reach 95):** his
quarterly declarations dump becomes the VED's baza SUGGESTION. Spec +
his seven verbatim answers: **`docs/VED-IMPORT-AI.md`** (read it first, do
not re-ask him). The ADMIN uploads at `/admin/bojxona-import` (his answer 4)
through a ROUTE HANDLER (#291) that stores the bytes and enqueues; the parse
is a pg-boss job STREAMING through `ExcelJS.stream.xlsx.WorkbookReader` —
`StorageDriver` grew its first `getStream` for it, because a Buffer of 80 MB
plus an in-memory workbook is the container's memory twice over. Columns are
found by HEADER NAME (his 1b), imports ACCUMULATE and the newest READY one
answers (2b), only the BAZA comes out of the file (7). **Three defects came
out of MEASURING his own file instead of assuming**: the streaming reader
hands a date back as the raw Excel SERIAL where the in-memory one hands a
`Date` (so the batch could not say which quarter it covered); «Божхона
киймати» is the CONTRACT currency and «Там.стоим $» the dollars (the kg
self-check went 64 % drift → 0 when the header list was narrowed); and
`similarity()` scores a short typed name inside a 500-character declaration
paragraph near ZERO — `word_similarity` is the operator, found in a BROWSER
after every integration test passed. `unitsForRow` decides which of the
file's units may price a row: the law when it pins one, else the row's own
figures with kg first (74 % of his file is per-kg; `defaultBasisFor` alone
would have refused three quarters of every quarter). The fill is computed on
the POOL beside `ratesForCodes` and applied in-tx with three re-checks
(#714); a picked row's PRICE comes from the file, never the browser (#778);
`baza_source` gains `'import'` and still has no `'ai'`. New warning
`baza_from_import` carries NO dictionary clause on purpose — it means nobody
stated the price, so the ✅ records that a person looked at a number the
machine chose. A ready import can be deleted only while nothing is priced
off it (`in_use`), which is also the e2e's honest cleanup — an import is the
loudest CONFIGURATION this suite can leave behind (#183). The round's own
diff review then found the provenance QUADRUPLE broken in two writers —
`pullBazasFromDictionary` and `setItemBaza` moved the price and left
`import_row_id`, so the book's own number would have kept the «📥 taxmin»
chip — fenced by a DERIVED source-shape test that finds every `.set()`
writing `bazaSource` (#896). 8 red proofs, one of which needed BOTH fences
stripped.

**Sub-round B — the staff-bot AI VED hodimi (2026-09-04; DECISIONS
#897-905; NO migration, 95 stands).** His «AI Ved hodimi … malumotlar
berilganda hamma malumotlarni toliq qilib olib hsoblab beradgan bolsin».
A job the bot lands is picked up by the machine and carried as far as it
honestly can — codes from the model, rates from PP-3818, bazas from the
quarterly file — and then it **STOPS**: the request stays in the VED's
queue, every group unconfirmed, nothing sealed, the official price still
the seal (or «Готово»). **Every write goes through a door that already
exists** (`proposeGroups`, `saveTable`), which is why a feature this size
needed no migration and no second writer. **The ✨ button had been leaving
nothing priceable** — probed, not read: after `applyProposal` the group
read `dutyPct null … rates_missing` and the ITEM's code was still null, so
the VED retyped every code the model had found; `priceProposedGroups` pulls
the book's rates per coded group and then stamps the codes through
`saveTable`, in that order (a code stamped before its rates exist mints a
group with no law). Law 1 at its narrowest: `pickImportRows` answers with
an INDEX into real declarations, every index re-checked against the row it
claims, the price re-read from the FILE through 0094's `importRowId` path
— and **`prefill.ts` writes no provenance of its own**, because a module
naming its own source is a second writer whose only inventable value is the
one 0094 refuses. Live fence with no test until now: candidates are
selected by TNVED CODE with **no unit filter** (mismatches are included and
labelled), so a per-kg declaration on a per-dona row would be off by the
weight of the goods. The reply is pure (`prefill-reply.ts`) — figure,
«⚠️ Rasmiy emas» on its own line, blockers in WORDS, capped at six, and
never a $0; freight reads `listUsd`, because a prefill states the tariff
and never a discount nobody has given. **The checklist grew per-LINE
questions** for rastamojka/podklyuch (a total weight prices a truck, not a
declaration), with the one weight that is arithmetic DERIVED — a single
line's weight IS the shipment's — through `loneWeightKg`, applied by all
THREE landing doors; the derived fence `intake-items-wire.test.ts` found
the third door on its first run. Two blockers came out of the design judge:
the pass was an unowned `void` promise in the container the owner restarts
on every deploy (now `JOB_CALC_PREFILL`, answer through the notification
drain), and `proposeGroups`'s claim released only in a `finally`, so a hard
kill said `ai_running` to that request FOR EVER (now heals on the same
10-minute window as the workspace lock, from the same constant). Also
fixed: the reconcile warning fired on partial coverage — the normal state
of a half-coded request, and the AI prefill made it the normal state of a
landed one.

**Then the judge was re-run over the SHIPPED code and found four more,
three of them mine and two visible to a person** (#906-909). **The
headline is that the round's own central fix never ran**: `proposeGroups`
holds the claim until its `finally`, and the pricing tail writes through
two doors that both take `lockRequestInTx` — so every group was refused
`ai_running`, the whole pricing half was dead in production, and the
`catch` logged it as «this code has no dictionary rate». Green here because
the integration test called the tail DIRECTLY with no claim held — #531 for
the third time in this module and the SECOND time in this round. The claim
is released after the model call and before the tail, which is what it
means. Plus: the checklist could not be SATISFIED (both VED screens project
the item to `{name}` alone, so both new chips rendered on every rastamojka
request for ever — #649's shape in the surface the round strengthens); the
bot's refusal words were INVENTED (`freight_zone_required` is not a
`FreightRefusal`, so the commonest case read «yo'lkira: zone_required» in
Telegram — the maps are `Record<Union, string>` now and the test reads the
unions out of `pricing.ts`); and the queued pass was an unguarded second
writer that could delete a VED's evening and un-tick their ✅ (the job
carries the rev it was queued at, `prefillStanding` stands the machine
down). STATED, not built: the model's REASON for a pick is logged and shown
nowhere, so a pick and the deterministic auto-fill land identically — owed
as a column and a chip in `docs/VED-IMPORT-AI.md` §6.

**And CI found the last one** (#910): asking for a count AND a weight per
line made a multi-line podklyuch from the SELLER'S CARD FORM — which has no
per-line weight input — permanently incomplete, i.e. #649's shape a second
time inside the round that fixed it once. Green locally because this
container's long-lived database is a different oracle (#653). The engine's
own rule is one measure per line (`unitsForRow` prices per dona on a count
or per kg on a weight, and refuses only a row stating NEITHER), so the two
fields collapsed to one: `itemMeasure`.

**Round — «читается» abadiy (2026-09-04; DECISIONS #915-916; migration 0095
`customs_import_heartbeat` — ledger must reach 96):** his two June uploads sat
at `processing` with 0 rows, 0 skipped, no period, no error, one for four
hours, on a screen that offers NO delete button on a processing row — so the
system could neither say what happened nor let him clear them. **The deepest
cause is that a dead source stream is a HANG and not an error**: exceljs pipes
the stored file into unzipper and node does not forward an error across
`pipe()`, so a MinIO reset simply stops the rows for ever with nothing in the
log; on the local driver the unhandled `'error'` was an uncaught exception
that takes the whole app process down. The source's failure is RACED against
every row, and teardown destroys the stream FIRST and never awaits the
generator's close (measured — awaiting it re-created the freeze one layer
down). Second: the worker recorded only refusals it could NAME, so once
pg-boss spent the retries it forgot the job while the row went on claiming to
run — the LAST attempt now writes the real error (`includeMetadata: true`).
Third, which no catch can reach: a process killed mid-parse. Hence 0095's
`heartbeat_at`, written every **10 seconds on a wall clock** (it was every
20,000 ROWS, which is exactly why a small file and a dead one both showed
«0»), first beat BEFORE a byte is read, and a 5-minute sweep failing anything
quiet for 15 minutes in words — after which the existing delete button appears
by itself. Two clauses carry it, both red-proven: `COALESCE(heartbeat_at,
uploaded_at)` (his stuck rows predate 0095 and are otherwise unreachable) and
`status = 'processing'` (a slow morning must not reap the ready quarter every
suggestion reads). MEASURED: 500k rows = **83 s / 774 MB**, 150k = 27 s /
434 MB — size was never the cause, but pg-boss's 15-min expiry and 5 retries
are the wrong shape for this one job, so `enqueue` grew per-job options and
the import alone takes 2 hours / 2 attempts. The refusal reason reached the
admin as a CODE («missing_columns: Ед. из.») and is a sentence now, fenced by
a test that reads the reason union out of the service. 4 red proofs + 2
source-shape. **2422 unit/integration + 189 e2e** green on a fresh gsr_ci in
CI's order, ledger 96.

**Follow-up, HIS OWN FILE (2026-09-04; DECISIONS #917-918; NO migration, 96
stands):** he deployed and re-uploaded, and the screen carried the sentence
0095 exists to produce — `customs_import_rows_weight_check`. **The guard was
about the wrong number**: the parser guarded what it READ and the column
guards what it STORES, measured both halves — a per-unit weight of `0.00004`
is `> 0` in JS and `0.0000` in numeric(12,4). `fitNumeric(value, precision,
scale)` rounds to the column's scale FIRST (so `> 0` tests the stored value)
and refuses a figure too large for its integer digits rather than clipping it;
applied to all four money/measure columns, not only the one that broke.
**The deeper half: ONE row cost the whole quarter** — `flush` inserts a
thousand rows in one statement, so anything the TABLE refuses throws for all
thousand; the chunk now falls back to a row at a time on failure, counting
`rejected` and naming the first in the log. Also #917: **every import left its
worksheet in /tmp** — exceljs spools a sheet whenever the zip puts it before
`sharedStrings` (how Excel itself saves) and deletes it only after the sheet is
yielded to COMPLETION, which our `break` skipped; MEASURED at **57 MB per
150k-row import**, still there three seconds later, cleaned only by the
container's own exit — ~190 MB per upload on his quarter, on a disk shared with
the photographs and Postgres, and a full /tmp is itself one of the ways a parse
dies with nothing written down. The reader RUNS OUT now instead of breaking.
Red proofs ×4. PROCESS: `pnpm lint | tail && echo $?` reports the PIPELINE's
code — #803's trap, hit again, a real lint error reached a commit under a
green-looking line. **2428 unit/integration + 189 e2e** green on a fresh gsr_ci
in CI's order.

**Round — the clipped ⋯ and the baza picker (2026-09-04; DECISIONS #921-922;
NO migration, 96 stands):** his «kattaroq qilib bo'ladimi … bazani qidirganda
korinmay qolyabti» was a size question about pixels that were painted and never
shown. `RowMenu`'s panel was `absolute … w-72` INSIDE the grid's
`overflow-x-auto` wrapper, and CSS computes the other axis to `auto` when one
is not `visible` — clipped on both, which is his cut-off «🗑 Удалить», and the
📥 list is the LAST thing in that panel so it fell entirely below the clip
line: one cause, two sentences. `GroupFold`'s own comment had said so since the
workspace shipped; the ITEM row never got the treatment. The ⋯ is a full-width
fold now and the picker is an `Overlay` portalled to body. **Both of his own
proposed fixes were REFUSED with the diagnosis as the reason** — a bigger box
inside a clipping container is a bigger clipped box, a drag handle is a
resizable one. Three designs, five lenses, 18 objections absorbed: the note
CAPPED not `flex-1` (768px leaves ~512px of an 880px table after the sidebar),
`min-h-0` on the list, the sheet/centred split on `md` (the grid is
`hidden md:block`), a touch box on the ⋯, and no `block` beside `line-clamp-3`
(Tailwind emits `display` after `line-clamp`). Also #922: the picker returned
NOTHING for a name under four characters — «Лак», «Мёд» — while its own comment
claimed it still answered; `opts.picker` lists by unit-then-date with `nameSim`
0 so `auto` still cannot fire, lists 50 where auto ranks 10, and carries
`total`. **Two things a browser found and no test could**: a `key` added to
stop a stale answer made the Overlay MOUNT on open, and its close-on-navigation
effect runs on mount — the dialog shut itself on the frame it appeared (#684,
re-created by the guard against a different defect; the key belongs on the
BODY); and the header printed `$/шт` beside a row priced per kg, now named as
an expectation. MEASURED at 1280×900: fold 878px, dialog 640×302 fully inside
the viewport, document width = viewport. `/hisoblash/lugatlar`'s baza table
gained the name search it never had. **2436 unit/integration + 189 e2e** green
on a fresh gsr_ci in CI's order.

**Post-merge AUDIT of the two rounds above (2026-09-04; DECISIONS #919-920; NO
migration, 96 stands):** six lenses, 21 candidates × 3 refuters → **13
confirmed, 1 contested, 7 refuted**, and the two blockers were both in my own
just-shipped code. **(1) The fix for the hang held every row it read**:
`Promise.race([it.next(), failed])` ran once PER ROW against ONE promise that
on a healthy import never settles, and `race` calls `.then()` on each member —
so every iteration appended a reaction holding that row's cells. MEASURED, 500k
rows: **1391 MB peak RSS with the single promise, 796 MB with a gate re-armed
per row**. A long-lived promise is safe to AWAIT once and a trap to RACE in a
loop, and no behavioural test can see it. **(2) The sweep judged a batch that
had not STARTED**: the queue is serial, so the second of two files uploaded
back to back — his own 2026-09-04 pattern — waits, beats nothing, and was
failed at fifteen minutes by its UPLOAD time; the round's own fallback clause
re-created the failure it was fixing one state earlier. Two clocks now: beating
(15 min) and waiting (`IMPORT_NEVER_STARTED_MS`, 3 h). The rest is one idea in
five costumes — **'failed' was not terminal**: `beat` and the settle wrote over
a swept row and could resurrect it as READY two hours later, and a delete
cascaded rows out from under a running parse; the first beat is the CLAIM now
(`AND status='processing' RETURNING`) and `BatchGoneError` stands the parse
down without a write or a retry. Also: #917 closed the success path only, so a
REFUSED file still leaked the whole spool (bounded 3 s drain now); `return` in
the refusal branch abandoned the rest of pg-boss's job array; the delete
refusal reached the admin as the bare code `in_use`; `errors.server_behind`
existed in no bundle. TEST LESSONS: the last-attempt fence named `retryCount`
and a log line, so deleting the whole branch left every test green (#166); the
new fences must STRIP COMMENTS (#725, met again — a fence matched the sentence
explaining itself); and a retry test drove from a READY batch, a state
production never reaches. **2435 unit/integration + 189 e2e** green on a fresh
gsr_ci in CI's order.

**Round — muhrlangan hisob-kitoblar tarixi + the V2 chain (2026-09-04;
DECISIONS #923-925; NO migration, 96 stands):** his «hisoblangan
narsalarning tarixini hohlayabman» (1A sealed only, 2A owner + accountant +
VED, never sellers) and «qayta hisoblaganda V1 turibti, V2 bo'lib chiqishi
kerak emasmi». **The number was measuring the wrong noun**: `current_version_no`
counts seals of ONE request and a correction is a NEW request, so every
correction read «v1». `calc/chain.ts` DERIVES it — a recursive walk over
`supersedes_request_id`, rank among the chain's SEALED versions by seal time
(not depth: a priceless handed-back link must not count), «stands» decided by
the EDGE like `notSupersededSql`, an open child = «qayta hisoblanmoqda» with the
old price still standing. Not stored, not backfilled (#528's pair-rule shape;
measured: the column has two readers, both inside the seal's own UPDATE).
`/hisoblash/tarix` = one row per sealed version, counts of jobs AND versions
named (#913), five filters in SQL over the counts' own predicate, cap 200 said
only when it bites, lead rows listed but unnamed AND unsearchable for a reader
without `crm.leads` (#514); door `mayReadCalcRegistry` = `finance.reports ||
ved.docs`, a boolean beside the control scope (its «own» is wrong for a
history). Workspace prints the chain under the seal; the card prints «V2» +
«Oldingi: V1 · date» (money for the registry's audience only). `recalcFromSealed`
refuses `not_sealed` / `recalc_open` / `recalc_superseded` — two children off
one parent both stand, and `payableOffersSql` pays the commission TWICE — and
the button finally prints its refusal. FOUND IN THE BROWSER: raw `db.execute`
timestamps are TEXT (history.ts knew; I did not copy it) — seven
`FORMATTING_ERROR`s per registry page with every test green; pinned. 5 red
proofs. **2447 unit/integration + 193 e2e** green on a fresh gsr_ci in CI's order, ledger 96.

**Round — AI-VED: telegramda tahminiy rastamojka (2026-09-05; DECISIONS
#926-933; migration 0096 `ai_ved_memory` — ledger must reach 97):** his own
words, «telegramda AI ning o'zi tahminiy hisoblab bersin rastamojka qancha
bo'lishini … AI-VED faqat rastamojka hisoblaydi», answers 1 (chat AND queue;
«shu muhrlangan datani AI xotirasiga qo'yish kerak») and 2a (chat AND lenta).
Spec + code map: `docs/AI-VED-RASTAMOJKA.md`, `docs/AI-VED-RASTAMOJKA-MAP.md`.
**The memory is the SEALED RECORD and there is no memory table** (#767's
shape restated): `calc/memory.ts` is the one query — `word_similarity` over
`name_norm`, confirmed groups of sealed requests only, similarity ROUNDED
then newest seal, code + baza and never a rate. It goes FIRST everywhere —
`openCalcRequest`'s codes, `saveTable`'s fill (before the import fill, and
announced «🧠 N qator»), `aiPrefill` step 0 — and `sealCalc` teaches the
exact-key book through `saveTnved` after the tx (#714). The derived
provenance fence found the round's real defect on its first run:
`setItemBaza` and `pullBazasFromDictionary` moved the price and left the
memory column, #896 in two older writers. **Bot: «🤖 AI rastamojka»** — a
second DOOR, never a second collector; section fixed to rastamojka, at most
three per-line questions (`nextLineToAsk` restates `missingFields`' own
clause one row at a time; `parseLineAnswer` REFUSES two figures in one
message), a certificate toggle landing on `has_certificate`, and invoices
finally READ (xlsx/csv through the deal import's parser via the new shared
`goods-file.ts`, PDF as a document block, DOCX refused in words — it is a zip
like an xlsx). **The reply** (`ai-reply.ts`, pure) is one line per GROUP
(never per item — `customsFor` prices a group and splitting invents an
allocation, #780), never a $0, never freight (a podklyuch job names who
prices the road), caveat on its own line; delivered to the chat AND the
lenta. Found by LOOKING at the round's own output: a real customs description
is 300 chars with its own newlines, so the numbering came apart and the list
stopped being a list — names collapsed and cut at 60. **All three doors** now
queue the pass through one sender (`prefill-queue.ts`, queueing moved INTO
`landIntake`; derived fence over every `openCalcRequest` caller), a yolkira
job is refused rather than paid for, and `ai_calc_passes` bills every model
call — the intake's usage travels to the LANDING because that call precedes
the request and is the expensive one. `aiCalcBudgetLeft()` is a SOFT budget,
stated as such (one worker, 200/day; an atomic claim would need a lock on the
path that must never hold one). ONE `aiConfigured()` and one model id;
`duty-text.ts` moved into the module (three readers, and the bot cannot
import from `src/app`). 5 red proofs by string edit. **2509 unit/integration
+ 196 e2e** green on a fresh gsr_ci in CI's order, ledger 97. TWO findings
came from MEASURING and neither from a test: the memory's GIN index was never
read (919 ms per needle at 50 000 rows → 0.3 ms with the `%` operator), and
`word_similarity` is asymmetric — «erkaklar kurtkasi» against «ayollar
kurtkasi» scores 0.611 and men's jackets would have inherited women's price
(#934, #936). A third came from the e2e suite: a SEAL is now configuration
for any later spec about the same product (#935).

**Round — zametkalar: the staff bot's note library (2026-09-05; DECISIONS
#937-944; migration 0097 `staff_notes` — ledger must reach 98):** his own
words, «telegram botga zametkalarni qoyamiz u yerdan har doim ishlatadgan
rasim file text locationlarni tanlaganda bot qayta jonatb berishi kerak misol
uchun skladlarimizni adreslarini kirgazb qoyamiz ushani soraganda berishi
kerak», answers **1b / 2c / 3a / 4 / 5**. Eight parallel readers scouted every
layer, then six adversarial lenses + three refuters judged the design BEFORE
code — **76 findings, 71 survived, 5 blockers**, all absorbed. Ownership is
`reply_templates`' column verbatim (`user_id` NULL = the company's) and
`visibleNotes` is the ONE read both doors call; the parts are ordinary
`attachments` rows so the off-site copy and the delete path need no new
machinery, and `staff_note_parts` carries only what a note's USE of a file
needs — the order, the send shape, and Telegram's id for those bytes. **The
five blockers, each of them a silent failure:** a new attachment type with no
`case` in `decide()` falls to `unmapped`, the one deny the wrapper does not
enforce, so `/api/attachments/[id]` logs «WOULD DENY» and SERVES the bytes —
now a DERIVED fence requires every allowlisted type to have a branch; a note's
part routed through the shared delete route would let a packer destroy the
company's warehouse image (`receipts.edit`, a receipt-era rule) while the
person who may publish often could not — the notes service asks its own
question and calls a new `purgeAttachment`, files first, note row LAST, no
transaction anywhere near it (#714); the upload route's bare-login gate would
let a colleague inject bytes into the note everybody forwards to CUSTOMERS —
per-record for this one type, the other ten stated and left alone; three of
the design's own inline buttons could not be parsed by its own regex, and an
unparsed callback is answered by NOBODY (~15 s of spinning, no error anywhere)
— a DERIVED fence now reads every `callback_data` the keyboards build and
demands the parser accept it, and the fifth union member made TypeScript
refuse the approval branch's unguarded fallthrough; and the send took no actor,
so a week-old button could serve a note its presser may no longer see — it
re-resolves from the chat and re-loads through the visibility predicate, and
every path answers in words. **The integration test caught me writing the
precedent's own bug**: `saveTemplate` recomputes the owner from the checkbox,
so one absent-minded edit of the company address sheet would turn it into a
personal note and twenty colleagues would lose it — a save now never changes
the scope at all and moving a note is its own button with its own permission
both ways. Also: `escapesIntake` is a NAMED predicate (a fence matching the old
expression would have tested its own rewrite), the branch sits in the one slot
that works (after the cabinet pass-through, before `takeTaskPending`, which
DELETES ON READ), a typed note NAME is answered free from an indexed read
before `aiConfigured()` is ever asked (his «soraganda»), the file-id cache is
typed by the METHOD that minted it and a media group's ids are mapped back by
the PLAN's index (the one path that could hand a customer the WRONG
warehouse's address), a 429 is a wait and never a cache clear, and the whole
send is `void`-dispatched off the sequential poller (#706). The screen is
`/zametkalar` — NOT under `/admin/*`, which bounces the very people who need
the address — on office menus with a `/profile` door for everyone else, so
`nav-relevance`'s 8/11 warehouse counts are untouched. **8 red proofs, all by
string edit. 2573 unit/integration + 200 e2e** green on a fresh gsr_ci in CI's
order, ledger 98; measured at 360×800 and 1280×900, document width equal to the
viewport at both, save button 65 px clear of the tab bar, and opened as
skladchi / sotuvchi / buxgalter / VED — all four see the screen and none is
offered the «🏢 Hammaga» box. STATED, not built: no categories, no sending
straight to a customer, no supervision view of personal notes, nothing derived
from the `warehouses` table (measured: all nine rows have `address`, `lat` and
`lon` NULL, and that screen is admin-only), and the bot half is unprovable here
— the first real tap is watched in the container's logs. **The library ships
EMPTY**: on deploy morning 📌 answers «hozircha zametka yo'q» until he types the
nine warehouse addresses.

**Follow-up the same evening, HIS OWN CORRECTION (2026-09-05; DECISIONS
#945-946; migration 0098 `staff_notes_simplify` — ledger must reach 99):**
«nmaga zametkani faqat sklad uchun qb qoygansan — zametkani nomi, tekst (nima
narsaligini yozish) va filelar bolishi kerak, kordinat boshqa narsalar kerak
emas». The word «location» was in his FIRST message and the coordinate went in
on it, but a note carrying a coordinate, a place name and an address reads as a
form for entering WAREHOUSES — the opposite of a library twenty people keep
their own things in. **The count of fields is itself a claim about what the
noun is**, and he saw it in one look. Dropped: the four columns and their three
CHECKs (dropped rather than left unused — no data, one deploy old), the
coordinate reader and its test file, the plan's location/venue sends and the
map link in the caption, the bot's `message:location` handler, and
`bad_location`. The «Tartib» input went too: it was the adversarial judge's
idea and not his, so the column keeps its default and the list is alphabetical
until he asks. Six inputs became three. Also fixed, a flake from the previous
round: `m9zw`'s save-bar assertion was asserted after two 15-second waits and
`lastSave` is CLIENT state a revalidation remounts away — asserted where it is
produced, it is deterministic (#946: when the test is intermittent and the code
is not, the assertion is what is wrong). **2562 unit/integration + 200 e2e**
green on a fresh gsr_ci in CI's order, ledger 99; measured at 360×800 and
1280×900, document width equal to the viewport at both.

**Round — /hodim va profilda qayta ulash (2026-09-05; DECISIONS #947-948; NO
migration, 99 stands):** «telegram botda hodim /hodim komandini qosh, shunday
buyruq berganda hodim akkountiga otsin va profilda tgga qayta ulanish imkoni
bolsin». `/hodim` is a real `bot.command` registered BEFORE `registerStaffBot`,
because a branch in the text ladder would be eaten by four separate things —
a live collection, a live zametka capture, `takeTaskPending` (which deletes on
read, so it would close a colleague's task with the text «/hodim»), and the
`if (!staff) return next()` fence that hides it from exactly the people it is
for. **Told to him rather than quietly built**: /start already re-sends the
staff keyboard to a staff chat; the dead end is the chat that is a linked
CLIENT, where `startMenuFor` answers 'cabinet' and bot.ts RETURNS, so the
«👨‍💼 Hodim» door is unreachable and that person has no route into the staff
side at all. Private chats only; the phone request is ONE door (`askStaffPhone`)
shared with the inline button; every contact refusal now RESTORES the keyboard
the one-time contact request took away; a moved link TELLS the chat it left.
**The profile half's blocker was a silent permanent outage**: minting a code
set `status:'pending'` on a live row, and every reader demands 'linked' — the
staff bot, the zametka library and the «Bajarildi» buttons stop, new
notifications are written straight to `muted / telegram not linked`, queued
ones are settled the same way, and `muted` is TERMINAL and excluded from
`notificationProblemCount`, so nothing on any screen would ever have said it.
An already-linked row now keeps its status and its chat and only takes the new
code, which redeems because `/start <code>` refuses only a `revoked` row. The
mint moved out of the action into `mintTelegramLinkCode` so the rule could be
proven by a test rather than a fence (#531). 5 red proofs; **2573
unit/integration + 200 e2e** green on a fresh gsr_ci in CI's order.

**Round — the owner's six items (2026-09-19; DECISIONS #950-972; NO migration,
ledger 99; merged as PR #83, `e9158e5`):** deal pickers carry the cargo
(`B-00123 (5 kub 200kg oyinchoq)`, three grouped queries); the loading screen
draws the carton's OUTSIDE photo with the goods photo as a framed fallback; the
handover screen LISTS who is waiting, built from the cargo, phones only for the
person collecting, unclaimed cargo as a LINK (which widened the receipt read
door — `receipts/read-door.ts` `mayReadReceipt`); «Mening kunim» is MINE by
default with per-seller folds and a 7-day overdue fold, ONE module behind
`/bugun` AND `/crm/today`, the ✏️ form finally clears the follow-up
(`clearsFollowUp`), and the morning Telegram carries own calls + «👥
Sotuvchilar: …» under its own `calls` mute group; calc tasks close themselves
(the backlog needs `pnpm close-stale-calc-tasks --apply` once) and a hand-back
opens a seller task; the Ostatka Excel gained XYZ and EVERY photograph of the
prixod, which needed the exceljs 4.4.0 wrong-image defect traced and the
placements emitted grouped by image (#969).

**Then his own report the same day, and it was mine** (#973-976): «excel fileda
hech qanday rasim korinmadi». The pictures were gated on the screen's 📷 tick
and `/stock` redirects a bare visit to a saved default view, so ONE view saved
without 📷 made every download photoless for ever — round 57's defect one
screen over, with `columns.ts`'s own sentence about exports already written
down. MEASURED: `cols` absent → 4 pictures, 4 anchors; `cols` without `photo` →
zero pictures, zero anchors, no 📷 column, no error. Photographs are
export-always now, the third such column beside XYZ and «days in stock»; cost
measured at 450 rows (6,000 placements = 2.3 s / +100 MB worst case). **#974 is
the process lesson**: the test I wrote pinned the defect as intended behaviour
— a red proof proves a gate WORKS and can never say the gate should not exist,
and every test in that file passed `cols: undefined`, the one case where the
gate is open. Found alongside: the handover waiting list never cleared on a
warehouse switch and swallowed both failures, so a flaky phone showed the
PREVIOUS warehouse's people under the new heading (#975). And the deploy's own
oracle was stale in three files at once plus my `pg_dump` line lacked `-Fc`
(#976) — `UPDATE.md §4` now counts the ledger FIRST and uses `ps -a`, and all
three files say to read the number off the repo instead of carrying it over.

**Then I audited my own merged work and found four more** (#977-978; PR #84's
follow-up, merged as `b31d2e0`… and the audit's own four as a second commit).
Five lenses over `main`, 46 candidates, 41 confirmed — and all five REFUTED ones
were things I had already fixed while the audit ran, which is the hazard of
auditing a moving tree. The four real ones: **half of his Ostatka's photographs
were being dropped** — `PHOTO_DOWNLOAD_CAP` was 600 DISTINCT images and every
row's lot photo is unique to that row, so ~450 rows spend ~450 of the bound
before one carton shot is admitted; MEASURED at his shape, 600 drew 900 and
skipped 900, 3,000 drew all 1,800 for +240 ms and +10 MB, and #970's comment had
defended the 6,000 PLACEMENT cap with a sentence about thirteen photos a row
that the download bound made unreachable (the three bounds now live in one
exported `STOCK_PHOTO_BOUNDS` that a test asserts, and the shortfall moved from
a hover note into the header's own value, `📷 ⚠️ −900`). **The home banner and
the dock badge understated a person's workload** — `myDay`'s per-bucket cap of
40 made `overdue.length + today.length` top out at 80 while `/bugun` printed the
true total, so two screens one tap apart disagreed about the calc backlog this
round exists for; the fence is derived and names the offending file by path.
**A handed-back calculation's task showed the wrong day** — a full ISO string
fell past `parseDue`'s all-day branch, so a deadline meant as «tomorrow» was
stored timed at 23:59:59.999Z and rendered «21-sentabr 04:59» in Tashkent while
the digest printed the 20th; the existing test asserted `dueAt > now`, which the
defect satisfies (#494). 4 red proofs, two of them naming the file.

**Round — his four items + C/E (2026-09-24; DECISIONS #979-988; NO migration,
99 stands; the kassa/staff/duplicate package and the factory pickup are the
next two parts, each judged before code):** the cost grid carries the GOODS
per prixod (`batches/lots.ts` `batchLots`, the one per-lot read both money
screens use — the batch card keeps its own query for its loader photo order)
and filters in the BROWSER (a URL filter would drop typed cells); the grid,
CostPanel and the price action share `parseTypedMoney` («1,200» was 1.2 and
«1 200» was wiped by the success). «Partiya moliyasi» opens each client into
its lots with the EXACT per-lot tannarx (`batchLandedCostByLot` = the client
figure's allocations re-summed by lot, a CTE of the two indexed membership
lookups) while the price stays per client (his 1c); the arithmetic is pure in
`finance/pricing-view.ts`. **An internal leg = same country at both ends**
(`batches/internal.ts`; `batches.type` has two writers that disagree and no
reader — never key on it); the SERVICE refuses a charge on one, the client
card and batch card warn «xarajat yozilmagan» instead of «narx qo'yilmagan»,
and the homes' cost-missing counter is a true count, not `.length` of a
20-row list. The stock picker drops deactivated warehouses unless boxes still
stand in them. Found on the way: the receive wizard's extra cost was NEVER
converted (USD rates are never saved, so no FX trigger ever fired) — now
recomputed after the commit plus a nightly `{unconverted:true}` sweep.
2702 unit/integration on a fresh db.

**Round — the reports audit, his-decision-free half (2026-09-24; DECISIONS
#989-1001; migration 0099 `recurring_link` — ledger must reach 100):** 39
confirmed findings; everything not waiting on R1-R7 is fixed, each red-proven.
Upsale commission is subtracted per SALE — the correction chain plus any
Готово answer on the card (`payableOffersSql`'s `job`/`paid` CTEs; `stands` is
a column so paid rows stay listed). The partner card cannot type a service
debt (`charge_via_cost`); legacy ones are NAMED on the P&L, never added (some
were also typed as costs). `pnlGaps` / `unconvertedCosts` / `unbatchedMoney`
say what a report cannot count instead of a silent $0. Expense «Jami» is an
uncapped aggregate (`expenseTotals`). Won money is dollars only, deals net of
discount (`crm/won-money.ts`; NULL lead currency = USD). A payment needs a
till at the DOOR (the service keeps history), `unplacedPaymentSql` feeds the
Balans line, the counter and the register's «Joylash» (`placePayment`). The
ledger refuses dates after tomorrow (`finance/dates.ts`) — the accounting
suite's private year moved from 2100+ to 1700+. Rasxod xabari files on the
warehouse's spend day (`spendDateOf`); FX asks before a >20 % jump.
`recomputeForLot` re-splits the truck's freight after a lot fix. 0099:
`expenses.recurring_id` (posted = THIS template's row, voided or not) and
`recurring_expenses.partner_id`; the backfill test runs the migration's own
statement in a rolled-back tx.

**Round — zavod reysi, the factory pickup (2026-09-24; DECISIONS #1002-1007;
migration 0100 `factory_pickup` — ledger must reach 101):** his B1-B6 + D1.
`factories` (the directory, a geocoded pin that is a SUGGESTION until
confirmed; a pasted Chinese-map point is GCJ-02 and converted) → `pickups` →
`pickup_stops` (one per factory, the stored leg ON from it keyed by its two
endpoints) → `pickup_lines` (client or marking, factory count + driver
recount). **The lines ARE the promise — `expected_arrivals` is not touched**
(six of its readers would have acted on a truck's cargo as a seller's
promise). `receipts.pickup_stop_id` has three writers and no guess: the
/receive door (checked IN confirmReceipt's tx), attach/detach on the receipt
card, the card's candidate buttons. The truck's cost is scope 'pickup' in the
ordinary engine, split by m³ over the linked prixods, re-split post-commit on
every door that moves the base and nightly; the annul's empty-scope sweep is
deliberately NOT taught it. «Olindi» is one press (`collected_at IS NULL`)
and claims one `client_notices` row per client, sent by the arrival drain
(`pickups/notice.ts`) — no date, no truck, no cabinet button. The map is an
estimate anchored on the LATEST press (B3), drawn for the pickup door's
readers, one lorry marker moved every 5 s; `/map?zr=` fits the trip.
`GEO_NETWORK=off` in vitest AND the Playwright server — no geocoder/router
call from any test. Pinned: `tests/integration/pickup.integration.test.ts`
(5 red proofs by string edit) + `tests/unit/pickup-wire.test.ts` + e2e
`m9zy-zavod-reysi`. The server needs `AMAP_WEB_KEY` in `.env` for good Chinese
street geocoding (his Z1); without it Nominatim answers or nothing does.

**Round — his evening answers R1-R7, U1, Z1, F, M1-M4 (2026-09-25; DECISIONS
#1009-; migration 0101 `kassa_refund` — ledger must reach 102):** built by me
plus four delegated agents in worktrees, each merged here by cherry-pick. R1: a
cost's dollars are FROZEN at its first conversion; an FX save converts only
what waited for a rate; a partner charge never follows a re-price (A0). R2:
«Partiya foydasi» reads the pricing screen's landed cost
(`batchLandedCostTotals`), a Chinese internal leg is cost-only and out of the
totals. R3: a truck price names the ONE deal of the client's cargo aboard
(`soleDealAboard`, never from the form). R4 (his «o'zing»): `accountBalances`
counts box rows from `opening_date` on — a READER rule, not a door refusal.
R5: «today» is `tashkentDay()` everywhere (`platform/time/tashkent.ts`), the
failure window is 19:00-24:00 UTC — and four TEST files computed UTC today and
failed only then; a test's clock must be the app's. R6: client ledger kind
'refund' (kassa required, finance.expenses), the sign rule has ONE home
(`signedUsdSql`) with a fence over `src/`. R7: the Balans splits debtors from
«Mijozlar avansi», via `clientBalances()`. U1b: internal = both ends CN;
`sameCountryLegSql` keeps the VED's paperwork rule. F: the cabinet's history is
`issuedHandovers` (per handover, trucks from the issued boxes' own movements,
batch code shown by his explicit ask) + `paidHistory` (payments only). Kassa
package: `cost_entries.account_id/account_amount`, one «kim to'ladi» select,
`mayPickTill` on every kassa write and on the void of a kassa-paid cost, the
accountant's queue /accounting/xarajat-kassa from `cost_kassa_since` (the
migration writes the deploy day), the M4a merge (`cost-merge.ts`, drawer
unmoved), staff counterparties (`partners.user_id`, `partners/staff.ts`,
`listPartners({includeStaff})` REQUIRED), «o'z pulimdan» only through the
rasxod xabari. The 'staff' partner TYPE is the seed's — a migration row made
the seed skip the four starter types (it fills only an EMPTY table).
PROCESS: `git add -A` swept the agents' worktrees in as gitlinks (now in
`.git/info/exclude`); an agent rewrote a shared scratchpad helper for its own
worktree — helpers carry the owner's tag in their name now.

**Round — the finance audit, the dashboard and his 29 answers (2026-09-25/26;
DECISIONS #1023-#1043; migrations 0102-0106 — ledger must reach 107).** His
«balance, pnl va cashflow … togri chiqyabtimi … audit qil … dashboardni
profesional … yuklar bolinib ketishi, yoqolishi … moliya jihatidan». Answers:
the record is the session; the owner's Q1-Q22 are built as answered, Q23-29,
A, B as the ⭐ defaults (listed in the CHANGELOG entry as still owed). Built in
five parallel packages (VED sight Q19, recurring «To'landi» Q6, the unpriced
gate Q3/Q2/Q21, the kurs farqi package Q12-Q25, compensation + un-merge
Q15/Q8) plus the Balans line (U03, #1041). THE RULES THAT NOW HAVE ONE HOME:
`finance/unpriced.ts` (what cargo has no price — the gate, /finance/narxsiz,
the dashboard and the Balans line), `batches/riders.ts` (what rode a truck —
every cost base and every truck reader), `finance/ledger-sql.ts` (the client
sign rule), `finance/fx-residue.ts` (kurs farqi, reconciled in the tx of EVERY
writer), `platform/rbac/money-sight.ts` (what the VED does not see),
`accounting/recurring-sql.ts` (what a month owes). Then a second adversarial
review of the FIXES: 31 confirmed + 64 unverified — every confirmed defect and
every unverified one with a money consequence fixed and red-proven (#1042),
the rest STATED with reasons (#1043). Postgres runs `jit=off` (#1039 — takes
effect when the container is recreated). DEPLOY: `repair-riders --apply` the
same day (the nightly net deliberately moves only STALE splits now), then
`fx-close-history`, `money-suspects`, `balans-hisobot` (both read-only);
«Sof holat» MOVES — down by overdue rent/salary, up by the U03 line (~$173k on a
shaped copy). PROCESS: #1040 (migration `when` order across parallel packages —
a db migrated to 0106 before 0103-0105 skips them silently; every local db was
rebuilt). Subagents hit their weekly limit mid-review; the fixes were done solo.

**Round — his thirteen items of 2026-09-26 (DECISIONS #1045-#1055; migrations
0107-0109 — ledger must reach 110; PR #89).** Receive wizard takes a note and no
money; `batches.profit_tracked` (0107, default false — «Partiya foydasi» reads
only marked trucks, the attention list reads all); the seller's upsale is paid
× `cargo_factor` = confirmed receipts' m³ (kg on a per-kg band) ÷ quoted, state
`no_cargo`, and `sellerCargo` is the KPI by China receipt day; the pricing page
shows the deal price scaled to the truck with a >5 % confirmation
(`finance/deal-price-hint.ts`, law 4 gated); partner terms + limit with FIFO
due dates and once-guarded reminders (0108); the P&L's five cards with ▲▼ vs
`priorPeriod`; client birthday/sector/cargo kinds, `/admin/xabarlar` broadcast
(super_admin ROLE, one message per CHAT, pg-boss batches of 20) and birthday
alerts (0109); the Mini App map (`cabinetMap` — never a batch code, never
another client); the staff bot's client answer with road + days and a
«🗺 Xaritada» URL button to `/map?mijoz=` (batch readers only); and the AI door
asks rastamojka/podklyuch — **decision 8 («no freight») is OVERTURNED**:
podklyuch takes the zone as a button on the request INSERT and replies
rastamojka · yo'lkira (LIST) · JAMI.

**Round 113 — saytdan so'rov → eng bo'sh menejer (2026-09-26; DECISIONS
#1056-#1064; migration 0110 `lead_assign`, ledger 111 — renumbered on the merge
from 0107 / #1045-#1053, the FIFTEENTH collision, the other session's thirteen
items took 0107-0109 and #1045-#1055 first; spec for the site in
`docs/SAYT-TAQSIMOT.md`).** The website asks `GET /api/lead/assign` at its last
button; the answer is ALWAYS `200 {"username": …|null}` (anything but a name =
the site's own list). Least busy = units handed TODAY (Tashkent): confirmed
offers + blind ones all day + seeable-but-unwritten for 15 min + advert leads
the taqsimot routed — ONE `roster` query read by the route AND the panel;
team → general → any ticked → null. Candidates: `users.lead_teams` + a handle
(the listener's `tg_accounts.tg_username`, trusted 1 h after it was read, else
the typed `users.telegram_username` — reachable, never captured). The door:
origin first (setting `lead_assign_origins`, cached 60 s — a CSRF fence), then
in-memory buckets (`site-assign-gate.ts`, IPv6 by /64), 4 in flight, 800 ms,
one tx under `pg_advisory_xact_lock` + 400 ms statement timeout, no IP stored.
The listener (`scripts/tg-listen.ts`): pure `siteTagAction` after
`decideIncoming` (exclude/self/bot win; only «unknown person» verdicts land),
`landSiteTag` = offer we issued ≤24 h, FIRST contact (`getMessages maxId`),
claim bound to one Telegram person (`peer_id`, re-entrant for the same pair),
`landInboundLead` with channel `site`, `ownerId` = the RECEIVER, `knownLeadId`
= the same Telegram user on any open lead; the rule goes into the in-memory
map in the same step; one conversation at a time (`serialised`); start-up
sweep by global search; handle read before the first heartbeat + every 20 min
(also the session probe) + `UpdateUserName`. Fixed on the way: a won lead's
later messages never reached the client card (`storeIncoming` derives
`client_id`), and the miss refresh had been dead since round 79 (keyed on
`not_a_client`). **Deploy MUST rebuild tg-listen** or the panel says
«tinglovchi yangilanmagan» and nothing lands. TRAP (#1063): a fixture's
«20 minutes ago» at 00:05 Tashkent is yesterday — the file stands on a clock
≥ 30 min into the Tashkent day.

**Round — his five items after the 110 deploy (2026-09-26 evening; DECISIONS
#1065-#1069 — renumbered from #1056-#1060 on the merge, round 113 took them first; NO migration of its own, ledger 111 after 113's 0110).** The Mini App map rebuilt on Leaflet
(pinch/pan, self-hosted basemap when present, every place LISTED even with no
coordinates, Telegram swipes held while open) and `linkPhoneSiblings` joining
one person's codes when the cabinet opens (never a revoked one); the staff
/map popup lists the place's lots from `/api/map/cargo` (`placeCargo`); the
bot's client answer prints phones + «💬» `t.me/+` buttons under the client
book's rule and 🏭 on warehouse rows (his «skladchilarga ham kerak» then added the
warehouse: whoever sees the client's cargo in the answer sees the phone, #1070);
/accounting/expenses got its own nav row (`OWN_ROW_PAGES`); the broadcast
searches the GOODS of a client's non-voided prixods and lets the office
un-tick; the pricing page shows EVERY deal of a client's cargo with totals and
confirms against `expectedForDeals`.

**Round — the menu by job (2026-09-27; DECISIONS #1071-#1079; migration 0111
`nav_usage` — ledger must reach 112; spec `docs/NAV-WORKSPACES.md`).** His
answers 1a/2c/5/6/7a/8b/9a to the UX review (canvas «GSR tizimi — qulaylik
xaritasi»). `rbac/workspaces.ts` = eight workspaces over the SAME routes (no URL
moved): a NAV-entry tab follows `menuItems`, any other tab hangs off NAV
entries (`via`) and passes its page's own gate (`need`/`roles`/`sight`), so
curation still only removes. `tests/unit/workspaces.test.ts` walks every
shipped role + seven invented ones through a `GATES` map of real page
predicates (found NAV `/kontragentlar` bouncing `finance.view`, `/transit`
widening the packer); `m9zz-ish-joylari.desktop` logs in as all nine demo people
and requests every link the menu DRAWS with redirects off. ONE strip
(`ws-tabs`) from the layout — the accounting and CRM `SubNav`s are gone, their
gates stayed; phone = list pages only, desktop = every page with a «Yana ▾»
fold, Hisobotlar's groups a `<select>`; the strip costs `--ws-strip` (41 px),
paid by the desktop board and the chat thread. Job settings left the admin hub
(`NOT_ADMIN_SECTION` = `BORROWED_ADMIN_PAGES`, derived; NAV `/admin` = the
remaining doors' union; the layout admits `plans.manage`/`admin.settings.manage`).
«Tez-tez»: ☆ (max 8, in order given) + ≤3 noticed pages at ≥2.5 decayed
visits, in MENU order; `NAV_AUTO=off` in the Playwright server. «+ Yangi»:
doors below the two inline kinds (receive/deal/payment/expense/calc/task),
pickers through the scoped global search. Phone bars pinned per answer 6
(issuing warehouses get «Topshirish»). NEXT (owner-agreed): round B the
dashboard (canvas board 9, `Dashboard.dc.html`), round C the Telegram bot
«wow», later the batch card (3a) and the client card's Pul tab (4a).

**Round B — «Biznes holati», the dashboard from the canvas (2026-09-27;
DECISIONS #1080-#1089; NO migration, ledger 112).** Built as four packages in
parallel worktrees (money, cargo, trucks, charts) against an interface the lead
wrote first, while the lead wrote the page against it; the four cherry-picked
with no conflict. Order = the phone order: controls (`?davr=bugun|7|30|oy|otgan`,
garbage → oy; `?ombor=` only from the viewer's own `warehouseOptions`, via
`reports/report-scope.ts` — the journal asks the same rule now) → `ProfitHero`
(net over the period, ABSOLUTE delta, the comparison printed as DATES, 12-month
`AreaLine`) → four tiles (revenue / cost = `pnlParts` folded / cash / receivable;
non-money viewers get intake / stock / trucks) → the alerts as cards (top 4,
rest folded, `#diqqat` kept) → `CashWeeksCard` (`cashFlowByWeek`, one
`bucket(unit)` in `cashFlowCore`) | `IntakeDaysCard` (`intakeByDay`, the
journal's predicate) → `FillCard` | `TrucksCard` (`trucksOnRoad`, ranked;
stuck = the attention row's count) | `FunnelCard` + `AgingCard` → «Batafsil»
(every old block unchanged). Rules that now have ONE home: `priorPeriodOf`
(`accounting/prior-period.ts`, adds `wholeMonth`; January stays against last
January), `pctDelta` on BOTH the dashboard and the P&L page, `isGenericRoute`
refused IN `scheduleEstimate` (no invented date on the dashboard, the cabinet,
the bot or the map — such a truck with no phone fix is no longer drawn on
/map, stated). Every money card takes `CompanyMoneySight` (finance/scope.ts),
a branded value only `companyMoneySight(actor)` mints. Refused from the canvas
and owed to him as «yo'q»: the funnel step %, the till and receivable
sparklines, «Yuklanmoqda 32/48», red for money out, Google Fonts. TEST TRAP:
a Suspense card is inserted HIDDEN before React swaps it in, so a
`boundingBox()` read before `toBeVisible()` is null. NEXT: round C (the
Telegram bot «wow»), then the batch card (3a) and the client card's Pul tab (4a).

**Round C — the Telegram «wow» (2026-09-27; DECISIONS #1091-#1105; NO
migration, ledger 112).** His «telegram botda userlar waaauw degan darajada»,
answered «standart variant asosida yasayver» (manager shown with the PDF's
phone, NULL language stays ru, silent nights, photo on the pushes, no new push
kinds). Five scouts, a five-lens judge BEFORE code (82 objections, 69 upheld),
then four packages in parallel worktrees against an ownership table. RULES
THAT NOW HAVE ONE HOME: `platform/telegram/send.ts` is the only Bot-API sender
outside grammy handlers (deadline, previews off, HTML → plain fallback, a
refused keyboard dropped, 429 = `retryAfter`, 401/404 = `botDown` — never
«permanent»); `format.ts` builds HTML from escaped parts only (`h()`), stored
`payload.text` stays PLAIN; `stages.ts` `MILESTONES`/`milestoneOf`/
`milestoneCounts` = the customer's five steps (Xitoy · Tranzit · O'zbekiston ·
Tayyor · Topshirildi) over the ten rungs, read by the pushes, the bot and the
Mini App; `managersFor` (reachableAt freshness, `users.phone`, three keys)
names who a customer writes to; `setChatLocale`/`chatLocaleFor` are the chat's
language. CUSTOMER PUSHES are all `client_notices` rows claimed INSIDE the
emitting tx (confirmReceipt, assignReceiptClient, the handover) and only for a
client with a linked chat; one sweep (`wms/notices/arrival-jobs.ts`) renders
per kind at SEND time in the chat's language, C1 after a 10-minute correction
window, C1/C2 with the first lot's photo, `mg` callback = the manager door
(never a person's URL frozen in a push), `?lot=` opens that lot. The event
drain no longer sends anything to customers. BOT: texts in
`wms/client-cabinet/bot-text.ts`, «💬 Menejer» ADDED as a third keyboard row
(labels are routers — never renamed), a customer's text/media from a linked
private chat reaches the manager/office as `ClientBotMessage` (+`forwardFrom`,
forwarded by the drain). MINI APP: header 199 → 148 px, balance chip = sum of
codes that OWE, ready card, stepper, contact card (`tel:` as a plain link —
`openLink` throws on it), `POST /api/cabinet/locale` (initData only, no-op,
10 s brake), `/api/cabinet/` out of the SW cache. STAFF: the drain bolds a
title at send time (never CalcOffer), caps instead of splitting, a 429/botDown
pauses (`notBefore`) and releases every claimed row, an own-origin last-line
link becomes «↗️ Ochish», `payload.tg = {chatId, messageId}`; `tb:<uuid>` task
buttons on «📋 Bugun» and the 08:00 digest; a closed task/decided approval
edits its messages (other deciders' copies too, from the web door as well);
mute groups GROW without un-muting (a type is muted when the list holds every
other member of its group). The task «today» window stays UTC on purpose.
TRAPS: a worktree agent starts at the last MERGE, not the branch head — name
the base commit; a red proof run while reviewers read the tree was reported
as a live defect.
**Then reviewed as merged** (#1106-#1113, five lenses): the headline is that
the Mini App's ready card could never say «cleared» for landed cargo — its
truck came from the live pointer that unloading NULLs (#440 in the round that
restated #440 for the pushes), so it now reads the landing movement
(`landedTrucks`, a LATERAL — a correlated subquery in the grouped select is
refused) and `readyCleared` uses the push's `arrivalCleared`. Also: the limit's
answer said «delivered» about messages that reached nobody, and every line got
its own «✅» (`ackDue`); a transient forward failure sent the sentence without
the customer's only copy of the file; `slice` halved emoji into jsonb-refused
surrogates (`clipText`, code points); a mute group that grew by THREE types
un-muted everybody; a decided approval's copy is muted at SEND time
(`approvalDecided` in the drain); a stalled photo read trips a per-sweep
breaker. 16 red proofs. **Then the FIXES were reviewed before the merge
(#1114) and four were wrong, each with a test that restated it**: kilos have
one home (`roundKg`/`roundM3` in telegram/format.ts — every cabinet surface
rounds to two places, the «fix» had printed three); the arrival is dated by its
newest LANDING movement (`arrivedSummary.landedAt`), never the sweep's clock;
a mute group is ticked when the list holds its `FOUNDERS` — the members held
continuously since the group was born, read off the git history (unshallow the
clone first: the shallow one starts on 08-10), never added to; and a truck that
ends in China lends no «in Uzbekistan» step (`trucksFor` + the landed
fallback). 7 more red proofs. **And those fixes were verified too (#1115)**:
kilos had THREE rules — the map's own one-place rounder, a push «Jami» over
raw shares, and two share formulas that split at a half-hundredth — so a
share is `shareOf`, a total is `sumRounded` (the lines as printed), both in
telegram/format.ts and fenced over all six readers; the arrival's landing is
any movement that landed a counted carton HERE (`landedHereSql`, which catches
the stocktake's «found»); an offer held by the seller's own mutes says so
(`offerMuted`). 10 more red proofs. A fourth look (#1116): `shareOf` returns
the typed total for a WHOLE lot (`n === of`) — `(0.1125 × 9) ÷ 9` is not 0.1125
in floating point. LESSON: a test for a fix must be anchored
on something the fix did not write — a literal, a second surface computed a
DIFFERENT way, a stored list from a real day.

**Round — QR-siz qabul va yuklash (2026-09-27; DECISIONS #1117-#1176;
migration 0112 `qr_less` — ledger must reach 113).** His «hamma karobkani ham
qr code qilish imkoni bolmay qolyabti … admin va logist tomonidan qabul qilib
qolish va yuklash», answers Q1-Q10 then **1b / 2b / 3b**. One kernel, five
packages in parallel worktrees (E scanner, A count-load, B count-accept,
C the QR-siz marker, D office prixod + factory barcode + pallet), merged by
cherry-pick. THE RULE: **a count is a scan** — the office's number goes
through `loadScanInTx` / `landUnloadInput`, the phone's own bodies, and only
`manual_reason ∈ {count_load, count_accept, count_over}` (+ `bulk_accept`)
tells them apart; a phone may never write one (refused first thing in both
ingests). The number is the lot's TOTAL on the truck, phone scans included,
compare-and-set against what the presser SAW (`seenAboard`/`seenArrived`);
after a count the phone refuses that lot offline (`countOnlyLotOf` over the
snapshot). Beyond the truck the lot GROWS (`growLotInTx`, by `add` of its own
per-box figure from `box_count` — never re-weigh the lot) and a press below
«arrived» takes the growth back (`shrinkGrownInTx`, the mirror). Lock order:
truck `FOR NO KEY UPDATE` → lot row → cartons (a phone's scan-event insert
key-shares the truck row). `aboardFilter` = the live pointer minus planned,
OR the departure. The customs invoice's pallet = one place, read from the
truck's own load events. QR-siz lots print later where the cartons STAND and
the stocktake never writes a count-moved pile off. Logist has `/receive`
(office prixod, ≤7 days back, `received_at` at local noon). A price the count
outgrew is named (`offTruckPrices` kind `grew`, `PricedCargoGrew`). The merged
round was reviewed by six lenses BEFORE shipping — 26 findings, every blocker
and defect fixed and red-proven (#1159-#1168); the pattern was the DOWN
direction nobody had written. Then the FIXES were reviewed (46 agents, 20
confirmed, #1171-#1176): a grown carton is the prixod's by the growth audit,
never by its sticker; a price a take-back undercuts is `taken_back` +
`notifyPricedCargoTakenBack`; `offTruckPrices(…, {changes})` walks growth only
for a truck's own read; only `movedFrom` answers growth; `editLot` re-reads
the lot under its lock (`lot_changed`); the prixod is FOR SHARE **NOWAIT as
RAW sql** — drizzle's `{ noWait: true }` renders «no wait», which postgres
refuses. Stated: lock-6, ui-7, a grown carton on a
cancelled truck stays in the prixod, and the scanner speed is proven only by
simulation — his ⓘ screenshots from the slow phones are the oracle.

**Round — one card per truck + the client's «Pul» tab (2026-09-28;
DECISIONS #1177-#1188; NO migration, ledger 113; spec `docs/CARD-TABS.md`).**
His 3a/4a. Six tabs — Ichidagilar `/batches/<id>` · Yuklash `/yuklash` (new) ·
Xarajatlar `/xarajatlar` · Narx `/pricing` · Bojxona `/tnved` · Mashina
`/mashina` (new) — no route moved. `wms/batches/card-door.ts` is ONE
predicate per tab, asked by the tab's page AND the strip (`batchTabsFor`);
`BatchCard` is a per-page server component, NOT a layout (it would wrap
/load and /unload). Every header number is the destination's own function
(#513): `batchLots` (riders — the card no longer reads the manifest for
contents; documents still do), `batchCostSheet`, `pricingView`+`tripKind`,
`docsPendingWhere` (shared with `vedFlowCounts`), `missingTnvedCount`,
`truckOnRoadRow` + `components/truck-road.tsx` (the dashboard's words).
Reads are `cache()`-wrapped by primitives; header money reads soft-fail.
`batchMemberFilter`/`aboardFilter` are UNIONs now (0 diffs over 1,422
trucks). Fixed on the way: the loaded line counted over membership
(`batchLoadProgress` = live pointer), TNVED hid lots mid-unload (departure
is the switch), the tile's m³ spelling (`cargoLine`). The OTHER package's
half: `authorizeOnBatch` (`wms/batches/batch-authorize.ts`) puts the card's
door on eight truck actions that judged no warehouse, + receipt/device/lot
membership checks. Client: `ClientCard` strip Umumiy/Pul, `mayOpenClientLedger`
(redirect BEFORE the lookup, then notFound), and `clientFeed(money)` REQUIRED
— the lenta had shown every client's money to any `crm.leads` holder.
aria-current: «page» once (the card tab); menus say «true» beneath their
page. Pinned by `truck-card.test.ts` (unit), `truck-card.integration.test.ts`,
`batch-door-wire`/`batch-authorize`/`batch-door.integration`, and e2e
`m9zzr-partiya-karta` (+ `.desktop`) — the SERVER as the oracle, every drawn
tab 200 and every other refused, as all eight demo people. Measured on the
shaped copy: 30-37 statements and 113-169 ms per tab; the tab body on the
first screen for every role at 360×800 and 1280×900. TEST TRAPS: a prefix
testid selector (`batch-tab-` also matched `batch-tab-body`); a red proof
whose `next build` failed on lint tests the previous build. His answer
**1a** (the same day) is built: «Narx qo'yilgan N / M» counts a client priced
on another truck or on the deal (DECISIONS #1189-#1190) — `tripCoverageOn`
(the unpriced rule over a `trip` scope = the riders) + `tripPriced`, one count
for the tile and the «Narx» tab, `totals.priced` removed; a price typed on the
truck itself always counts.

**Round — seven packages from his answers of 2026-09-28 (DECISIONS
#1191-#1203; migrations 0113-0116 — ledger must reach 117).** His message
with the company KPI table answered 2a/3a/4a/5a/7a/11a and asked FIRST for a
salary place, cargo on the client card and a per-employee dashboard, plus
Khorgos. Salary/KPI, Khorgos and the pricing-page lot icons WAIT on the
questions sent back to him (tasks: KPI engine, Khorgos route/ETA, the two lot
icons); everything else was built as seven parallel worktree packages
(design → judge → build → review → fix → cherry-pick, migration numbers and
`when` assigned by the lead up front): **qarz** (0114 — `mayGrantDebt` one
predicate asked in the services, the «Qarzga berilgan yuklar» register from
figures stored AT release, the payment promise as a task + sweep), **Yuklar**
(the client card's third tab — where the cargo is now + what went out, one
door per link), **olib-ketilmagan** (0116 — 5/10-day waits to the seller,
never the customer; `announceLevel` so a client collecting daily is announced
once; the svodka moved to `wms/reports/daily-digest.ts`), **lid-chat** (lead
chats on every chat surface via `leadDialogsSql`, asked per DIALOG; read-only),
**reklama-lid** (0113 — push on arrival, office-minute clock, ONE contact rule
`contactEvidenceSql`, «📞 Bog'landim»), **kechki-xulosa** (20:00 summary for
the super_admin ROLE with the company sight, «📊 Holat»; the attention list
moved into wms and is shared with the dashboard, viewer REQUIRED), **kuzatuv**
(0115 — dead bot / quiet listener / `system_errors` / schema banner / disk;
`idle_in_transaction_session_timeout=60s`; the watchdog's review blocker was
that under `init: true` PID 1 is tini and cannot be killed). THE MERGE found
#513 five times, each by a fence (#1203): two act doors → `issue/act-door.ts`;
two day counts → `calendarDaysBetween` (platform/time/tashkent.ts) is the ONE
day difference and `daysSince` asks it; two «balance less deferral» →
`blockingDebtOf`; the price tick split from the debt tick
(`mayOverridePrice` — the grant alone, as before; the judge's #12, ASKED of
him); and `bot-lookup`'s phone shared with `telegram-live`. STILL OWED to him
as questions: the price tick rule, lead-chat replies from the CRM (needs
`tg_outbox.lead_id`), whether Sunday is an office day for the lead clock,
the logist's `finance.debt_override` on the LIVE server (seed never removes a
grant — an untick on /admin/roles, which also removes his price tick). The
pre-0114 tick branch of the register still seq-scans (its index is owed).

**Round — Andijondan Toshkentga ichki reys (2026-09-28; DECISIONS
#1204-#1206 — renumbered from #1177-#1179 on the merge, the SIXTEENTH
collision: the card round and the seven packages took #1177-#1203 first; NO
migration of its own, it deploys with the packages' 0113-0116, ledger 117).**
His «andijon skladga olib keldim … ichki reys qilib toshkentga … sklatda yuk
korinmay qolyabti»: a truck lands cargo `ready_for_pickup` at a collection
warehouse and the PLAN path (editor list, `availableByLot`, the submit's crate
check, the approval's reservation) read `in_stock` alone, while the quick
truck always took both. `boxes/shelf.ts` is the one home: `PLANNABLE_STATUSES`
(what a truck may take) and `shelfBefore`/`shelfBeforeSql` (the shelf a carton
LEFT, from the movement ledger — every give-back asks it: short_loaded,
load_removed, batch_cancelled, found_at_origin at both unload doors, and the
count press's own way back). History, not warehouse type: a walk-in at
Tashkent goes back `in_stock`. The editor's query is `planning/stock.ts`
`plannableStock`. Review cargo-6's «ready carton rides as an extra» is
reversed (#1206). A pre-existing count-press path dependence (re-reserve vs
dial-down order) was found by the widened simulation and queued, not fixed.
18 red proofs.

**Round — Telegram ulash (2026-09-29; DECISIONS #1207-#1209; NO
migration).** His «telegram chatni ulashni korib chiq», the day after the
site-lead reply named a CONNECTED account as condition 3. A two-step account
could never connect: the connect form's inputs were uncontrolled (its own
comment said otherwise), React's reset after the first press emptied the
code, and the password press signed in again with an empty code → `failed`,
login dropped. `finishLogin` (telegram-connect.ts) decides the step from the
login (`codeAccepted`), never from the form, over injected network steps;
the inputs are controlled; m9x asserts a refused number stays in its box.
`phoneHolder` refuses a number another person holds BEFORE the code is sent
(digits compared, own row excluded, the holder named), an expired code ends
the attempt, and every refusal is logged `[tg-connect]`. A signed-out holder
still blocks the number — no release door, stated. 6 red proofs.
**Then reviewed before the merge (#1209)** — four of its seven defects
predate it. gramjs REWRITES `FLOOD_WAIT_N` into a FloodWaitError whose
message lacks the name (it survives in `errorMessage`), so every long wait
read «try again»; `describeError` is the one string for folding and logging,
and test errors are built BY gramjs (`RPCMessageToError`), never typed by
hand. `auth.SignIn` RESOLVES with `auth.AuthorizationSignUpRequired` for a
number with no account, and that had been stored `active` with ✅. Clients
are closed on every failed exit, `release(userId, entry)` frees a slot only
while it holds THAT entry (two tabs), and `sweepExpired` runs on each begin.
The server decides the step after a refusal (`next`), the pure
`afterFinish` (connect-state.ts) maps it. Pinned by
`tests/unit/telegram-connect-lifecycle.test.ts` (gramjs replaced by a fake
that records `destroyed`); 13 more red proofs.

**Round — his answers of 2026-09-29: pay + KPI, Horgos, the lot icons, the
weekly window (DECISIONS #1210-#1222 — renumbered from #1204-#1216 on the merge,
the SEVENTEENTH collision: the Andijan trip and Telegram connect took
#1204-#1209 first; migrations 0117-0119 — ledger must reach
120).** Three packages designed → judged by four lenses → revised → built in
worktrees → reviewed by two → fixed; the container restarted mid-build and a
finisher per package re-audited its committed branch against the final design.
**Pay** (0117): the prixod's seller is STAMPED on `receipts.sales_manager_id` in
the same statement as the client (`staff/stamp.ts` `stampFor`; a nobody→A
assignment back-dates the unstamped cargo, A→B never restamps); ONE cargo
reader `staff/cargo.ts` `stampedCargo` (carton grain, Tashkent month of
`received_at`) replaced `sellerCargo` AND `cargoByManager`; `kpi_rates` is a
month-versioned table (his 24 cells seeded at 2026-09, no earliest fallback, a
version never reprices a paid month); `kpi-engine.ts` pure; «paid cargo» =
`finance/fifo.ts settleCharges` (compensation → own receipt, deferral → own
deal, then oldest first; `clientCargo` asks it too); months close on the 8th,
payable netted per seller, `payKpi` re-derives under an advisory lock,
`commissionPayoutSql` is the one «commission payout» predicate. /hodimlar
(`maySeeStaffMoney`; salary = the recurring template; pay = `mayPayCommission`),
profile «Bu oy» (own only), dashboard «Hodimlar keltirgan foyda». **Horgos**
(0118): HOR is a second named corridor in map-data (through Urumqi; Almaty →
Shymkent → Yallama); `border_queue` = the logist's typed waits with the previous
regime and two clocks, `routeWithWaits` judges «crossed» by the wait the truck
was GIVEN; `waits` REQUIRED on every ETA reader (derived fence); pins
route-aware (`checkpointsFor`, `in_kz`); a «horgos» tariff zone drawn only when
priced; `migration-journal.test.ts` fences `when` order and holes. The road
shape needs `road-geometry.yml` run once (OSRM is blocked here). **Icons**
(0119): 📈 past prices (`productKeySql` + expression index, 10-digit TNVED,
`similarity` with `%`; AI picks by index, billed kind `similar`), 🧮 the deal's
calc (`calc/sheet.ts` behind branded `CalcRegistrySight`, no price field), the
seal stamps in-window prixods and the sealer is asked ✅/❌ in Telegram
(`cl:` callback, the id's random tail). **5b**: the Monday message is the
closed Monday-Sunday week (money rows carry a day, not a minute) + a dashboard
«O'tgan hafta» chip. OWED to him as questions: KPI start month, salary for
non-login staff, the «paid» rule for upsale vs KPI, profit attribution on a
reassigned client, admins as sellers, self-pay; Urumqi→Horgos days; old queue
numbers; Irkeshtam queue; HOR's country must be CN.

**Round — the deploy that ran out of memory (2026-09-29; DECISIONS #1223 —
renumbered from #1210 on the merge, the EIGHTEENTH collision; NO migration).**
His first try at the 0113-0116 deploy died inside `next build`: «JavaScript
heap out of memory» at 2,044 MB, type-checking. Next checks ONE
program from the tsconfig it is given, the root one includes `**/*.ts` (4,193
files with the tests), and it drops test files' diagnostics only AFTER
checking them. From scratch that program dies at an 1,800 MB cap. V8's default
on his server is ~2 GB, while here it is 8 GB, which is why CI never saw it.
Now `next.config.ts` builds with `tsconfig.build.json` (src + `next-env.d.ts` +
`.next/types`, under 1,500 MB) and the Dockerfile's build line carries
`--max-old-space-size=3072`. The line and not an ENV, because
`migrate`/`tg-listen` run that stage. Fence: `tests/unit/build-typecheck.test.ts`
(TypeScript's own parser lists both programs). Production was untouched: compose
builds before it recreates. **Deploy tip that follows from it**: build
`migrate` first (`docker compose build migrate`), so the shared build stage
runs ONCE before `up -d --build` reuses it.
**He deployed it the same evening and it WORKED** («Ishladi yahwi hammasi»,
PRs #101 + #102 — 0113-0119 are live; he did not quote the count).

**Round — zavod shtrix-kodi olib tashlandi (2026-09-29; DECISIONS #1224-#1227;
NO migration, ledger 120).** His «factory barcode degan input field … kerak
emas skladchiga. Ofisga ham kerak emas … zavotdan bar code kelmaydi faqat
qandaydur text da yozilgan kod … klient codini yozadgan joydan ham hal qilsa
boladi». 0112's Q10 c is RETIRED everywhere a person meets it — the wizard
(both layouts), the lot form, the card/stock chips, /stock's 📷, ⌘K's
exact-key lookup, the snapshot's `lotBarcodes`, the identify sheet, the «🏭
Zavod kodi» toggle on load/unload/issue, the issue pile-pick,
`factory-barcode.ts`, 16 `ofis` keys ×4 — DELETED, not hidden. KEPT: the
column + CHECK + index (09-28/29's values) and `audit.fields.factoryBarcode`
(old history rows). The two lot schemas stay NON-strict ON PURPOSE (a stale
phone's `factoryBarcode` is stripped, never refused, never clears a stored
value — `.strict()` on either is a red proof). The factory's TEXT goes in the
unclaimed marking, and three things finally follow it: the box-label PDF
(`codeFontFor` — Helvetica threw «WinAnsi cannot encode» on Cyrillic/Chinese/№
and the sheet was a 500; non-WinAnsi codes draw in the CJK font through
`pdfTextCleaner`, looked at through pdfium), ⌘K's lot search, and /unclaimed.
A retail-barcode GUARD replaces the identify branch on both scan screens —
without it an EAN fits `isSendableCode` and unload queues it as an unknown
carton. Found on the way: `unclaimedNumbers` filtered `status <> 'void'` (the
BOX's word; a receipt is `'voided'`). 8 red proofs by string edit; the guard's
fence first stayed GREEN under `false && ` and now pins the condition
verbatim. STATED to him: a KNOWN client's cargo has no field for a factory's
text — he answered «2 yo'q» (2026-09-30): none wanted, the marking stays the
unclaimed cargo's.

**Round — the deploy that could not reach npm (2026-09-29; DECISIONS #1228;
NO migration).** Deploying #104, his `docker compose build migrate` died at
`RUN … pnpm build` on «Corepack is about to download … pnpm-10.33.0.tgz» →
`ConnectTimeoutError` (production untouched: compose builds before it
recreates). The build stage started `FROM base`, so it lacked the pnpm that
corepack had downloaded during deps' `pnpm install`, and re-fetched it on EVERY
code change. Now `FROM deps AS build` (the `COPY --from=deps node_modules`
line is gone). MEASURED in Docker (dockerd starts in this container; a local
`node:22-slim` retag carries the sandbox proxy's CA so the production
Dockerfile stays byte-identical; iptables DROP on the registry's twelve
addresses reproduces his `UND_ERR_CONNECT_TIMEOUT`): old graph + a code change
fails in 11 s with his exact log, new graph builds with no download line.
Derived fence over the stage graph + compose's pnpm services; red-proven.

**Round — his answers to the twelve questions of 2026-09-29 (DECISIONS
#1229-#1242 — renumbered from #1224-#1237 on two merges, the EIGHTEENTH and
NINETEENTH collisions: the factory-barcode round took #1224-#1227 and the npm
round #1228, both merged first;
migration 0120 `no_login_staff` — ledger must reach 121).** His
«1a 2b 3a 4a 5a 6a 7 ha 8a 9a 10 keyin 11a 12a». Every answer was checked
against the SHIPPED code by a scout first: eight confirm what #1210-#1222 built
(comments now cite his answer), and **4a did not** — my message had printed the
stamp version as «standart» while the book version shipped, because my option
letters were not the design's (#1229: read a «standart» against the code before
sending it). **2b** (0120): a paid person who never signs in is a `users` row
with `login_enabled = false` (password/phone nullable, four CHECKs), so the
salary chain is unchanged; ONE login rule `platform/users/login.ts`
(`canLogIn`/`canLogInSql`/`loginRowSql`) asked by login, both identify reads,
the staff bot, task/automation/mention/share pickers, the rota, site-assign and
the digest, fenced by `login-person-fence.test.ts` (every `users.active` read in
src is the rule's, the writer's, or on a counted allowlist); ONE users writer
`platform/users/service.ts` (roles, the super_admin rule, mint/deactivate,
`enableLogin` — only on /admin/users, phone typed afresh, refused on another
row's phone/username or last-9 match); /hodimlar keeps whoever the due list
still owes (`owedEmployeeIds`), a «Ketganlar (N)» fold, no salary on a leaver.
**3a**: the upsale is payable only when its deal's cartons (the deal's own
client) are paid by the KPI's FIFO predicate AND its deal-stamped prices are
settled; the compensation check stays first; one reader
`finance/paid-cartons.ts` (KPI and upsale folds); budgets 4 s / 20 s,
`not_computed` is never money and sits OUT of the net; the net reads a
60-second memo (`calc/liability-memo.ts`) cleared by the pay/reopen/offer
doors; `upsaleRows(… , {walk})` REQUIRED; hints ask `mayOpenClientLedger`.
**4a**: `revenueByStamp` / `costByStamp` (`staff/stamp-*.ts`) — cost by box →
stamp, revenue by the RIDERS (batch beats deal, compensation → its receipt, a
no-cargo price → the client's newest prixod by that day), mixed prices split
m³ → kg → count by largest remainder; All and Own move together; per-client
reconciliation with «Mijoz foydasi», not its Jami. Three packages in worktrees,
each reviewed by three lenses with skeptics (3a: two confirmed defects fixed;
2b, 4a: nits). Found, queued, not fixed: `companyBalance()` 3.8-6.1 s on the
shaped copy. **Found by the round's SCREENSHOT (#1241)**: a long unbroken name
overflowed /admin/users (2,056 px at 360) and the staff card, and ten specs'
«fits the viewport» check could not see it — under mobile emulation
`window.innerWidth` GROWS with Chrome's zoom-out (1,440 read against a 2,056
document). Measure `document.documentElement.clientWidth` or the configured
viewport; `e2e-width-oracle.test.ts` refuses `innerWidth` in specs. And
(#1242) two /hodimlar buttons could save and never land, only on a WARM
server (a fresh server per test never shows it): a `router.push` right after
an action DISCARDS the action still being applied and Next 15.5 never settles
it (→ full `window.location.assign`), and an action whose revalidated content
streams into a `<Suspense>` can stay pending for ever (upstream #87529/#98303
→ no boundary around action buttons; no `router.refresh()` after an action
that already revalidates).

**Round — keyingi yo'l (2026-09-30; DECISIONS #1243-#1246; NO migration,
ledger 121).** His «tovar 3 mashinada keladi … narx qo'yilgan partiyada hamma
mashinalardagi rasxodlar tannarxga qo'shilsinmi, moliya buzilmaydimi», answers
1a/2a/3b/4a/5a/6b after a 58-agent research run (company money was right all
along; only per-truck attribution was wrong). The truck that may carry a
carton's PRICE carries its whole road: `bearsPriceSql` (batches/internal.ts —
not internal AND (crosses OR received in UZ), the gate's clause 3, which now
calls the same `crossesBorderSql`/`receivedInUzSql`). Inside the ONE fence
(`landedAllocationsSql` + `carriageCtesSql`, costing/service.ts) a DEPARTED
truck that does not bear a carton's price gives that carton's money back to
its previous price-bearing truck, which carries it as `laterUsd` («keyingi
yo'l»): tannarx = bu reys + shu reysgacha + keyingi yo'l everywhere, rows stay
disjoint (U16). Charge-blind; walk-ins keep theirs; forming trucks keep theirs.
`batchCarriage` names it on screens; `tripKind` has 'continuation' («davomi»,
REQUIRED input) — out of the attention list, the 20:00 summary and the trucks
card, counted apart in `tripTotals`. Pricing page: «⏳ N karobka hali
topshirilmagan» while the carried cargo is out (2a), `PricingForm secondBill`
asks before a second bill (4a). Window functions (`RANGE … EXCLUDE GROUP`):
profitByBatch 626 trucks 63 → 110 ms (a correlated first draft was 350 ms).
Pinned by truck-riders (U16 re-anchored + «keyingi yo'l» block), internal-leg
R2a, `later-legs-wire.test.ts`. PROCESS: a red-proof helper restoring an EMPTY
strip wrote the line between every character of a file, and `open(p,'w')`
before `read()` emptied another — both recovered, the WIP was committed first
(#1246). Reviewed as shipped (#1251 — renumbered from #1247 on the merge): the
fence had been measured only on the small copies, and on `gsr_card_perf` three
weeks of «Partiya foydasi» took 10.8 s — rewritten with NO join between CTEs
(windows over the carton's own rides), 0.3-0.6 s; the year read is 3.6-3.8 s
vs 2.7-3.1 s, stated. The same evening he asked two more (rename a departed truck; change a
truck's destination on the road) — researched, answered with questions, not built.

**Round — the strip that multiplied (2026-09-30; DECISIONS #1247-#1250 —
numbered PAST the other session's open PR #106, which holds #1243-#1246; NO
migration, ledger 121).** His «1 2 joyni bosgandan keyin u kopayib bir birini
ustiga chiqib ketyabti» + a screenshot of «Hisobotlar → Yuk»: three «Yuk ▾»
pickers and two «Yana ▾» in one row. Reproduced in a browser BEFORE any change
— 1 → 2 → 3 → 4 pickers in three clicks, ☆ 1 → 2 → 3 in Yo'l, the truck card's
six tabs clean. `WorkspaceTabs` keyed three SIBLINGS to reset them on a
navigation: picker and ☆ on `placement.href` (always equal), ⚙ on `pathname`
(equal to the ☆ on every list page). When a key changes React files a parent's
old children in ONE map by key; the duplicate is overwritten out of it and
never deleted, and production React says nothing. Keys are `groups:` /
`star:` / `settings:` now, and `tests/unit/sibling-keys.test.ts` fences all of
`src` with TypeScript's parser (two or more keyed positions under one parent
must each open with their own literal text, none the start of another's) — on
the old tree it named exactly this one place. Verifying it found two more in
`TabRow`'s fold, same 09-26 round (#1248): a hidden report group measured every
tab at 0 px, so a group picked later drew all its tabs clipped with no «Yana ▾»
(«Moliya» 5 of 8 at 1280 px, 3 of 8 at 880), and the row the layout REUSES across
a sidebar crossing applied the previous workspace's count (Sklad → Yo'l cut
«Kutilayotgan yuk» off the edge). Count and widths are tagged with the tab
list they were made for, and nothing is read while the row has no width. THE
LESSON (#1249): every strip test arrived by `page.goto`, and a fresh document
always draws a clean strip — `m9zz-ish-joylari.desktop` now walks by CLICKS (a
`window` marker proves one document throughout) and compares each strip with a
fresh load of the same address; a whole-chrome census of 24 click-walked pages
found no other orphan in the layout. CI then caught a flake that predates the
round (#1250): `calc-memory`'s random base-36 token scores exactly the 0.6
threshold for «erk»/«ayo» (2 of 46,656) — reproduced by pinning it, fixed with
three digits (all 1,000 score 0.536), and still red under `word_similarity`.

**Round — partiya nomi yo'lda + yo'nalishni o'zgartirish (2026-09-30; DECISIONS
#1252-#1255 — renumbered from #1248-#1251 on the merge, the TWENTIETH collision: the other session's strip round took #1247-#1250 first; migration 0121 `batch_rename` — ledger must reach 122).** His 1a/2a/3a/4a
(5 unanswered → same country only). Designed + judged, then BUILT in two worktrees and
reviewed again, merged. RENAME (reverses #122): `rename-door.ts` `renameStageOf`
(loading / road = in_transit|arrived with cartons aboard / closed), door = plans.manage +
the card's two ends, branded `RenameDoor` bound to the actor, lock order name → loading
lock → row, compare-and-set `seenCode/seenStage`; road names = the bot's
`isCodeCandidate`; shape fences at both stages; only a ROAD name is «ever worn»
(`former-codes.ts`, audit rows + 0121's partial index); old names found by ⌘K, the
archive (one bracketed `batchTextMatchSql`) and the bot (last). REROUTE: one writer
`reroute.ts` `rerouteBatch` (in_transit only, same country, FOR NO KEY UPDATE,
`dest_changed` CAS, reason, `BatchRerouted` → Telegram to the new warehouse + logists +
a warehouse an earlier reroute told «keladi»); phone sync is per truck
(`scanning/sync.ts` — a rerouted truck no longer jams the outbox), every unload row carries
`expectDestId` and is judged at scan time, office doors post `seenDestWarehouseId`.
Money untouched by construction (countries). His answer to the round's eleven
questions: «Hammasi standard» (#1256) — every ⭐ checked against the shipped code
first (11/11), the four that only reading proved now pinned by tests.

**Round — lot tarkibi (2026-10-01; DECISIONS #1257-#1262; migration 0122
`lot_composition` — ledger must reach 123; spec `docs/LOT-TARKIBI.md`).** His case:
100 cartons received «klaviatura» after one was opened, really 50 mice + 50
keyboards, found while the VED made the invoice; answers 1c 2c 3b 4c 5a 6 7a 8a.
The lot keeps its BODY (cartons, letter, stickers, scans, plans, stock, cabinet,
pushes, bot, act, manifest, costs, price — fenced by `lot-composition-fence.test.ts`)
and gains a paper composition: `lot_compositions` + `lot_composition_lines` (2-20
lines; Σ kg/m³ EXACTLY the lot's, cartons all-or-none = «alohida»/«aralash»;
a document on that prixod mandatory), written by `ved.docs` ∨ `plans.manage`
through ONE module `receipts/lot-composition.ts`. The pure arithmetic is
`receipts/composition-math.ts` (`paperLines`; cumulative Sainte-Laguë over the
lot's crossing trucks, largest remainder in BigInt, «taxminiy» when a truck
carries part of the lot); invoice, both packing lists and the agent file print
a row per line. A line's TNVED never writes `tnved_assignments`;
`saveTnvedAction` now takes the truck and refuses a name not on it. The lead's
LOCK became a FREEZE (the judge: deadlock with count-load, split lots trapped,
nothing tied the sent papers to a revision): the «hujjat yuborildi» tick copies
contents AND carton positions into `batch_sent_compositions`, the stamp refuses
`paper_moved`, pre-0122 ticks are backfilled by 0122 itself. CI caught the
tick importing `count-rules` (`count-kernel-wire`) — the lock lives in the
service. 📈 kinds count lines by name in their own CTE (#432). ASKED of him:
a whole-lot-other-good fix for the VED, Chinese names on lines for
the agent file, «шт» beside «кг» on one invoice. His answer «1a 2a 3a» (#1263):
keep all three as shipped — checked against the code first, the reading-only
parts now pinned by tests (24 red proofs).

**Round — yuk ma'lumoti tekshiruvi (2026-10-03; DECISIONS #1264-#1267;
migration 0123 `lot_check` — ledger must reach 124; spec `docs/YUK-TEKSHIRUV.md`).**
His «yuk malumoti toldirildi degan znacok … sklad ostatkani korganda va plan
berganda korinib turishi kerak … filterlash imkoni», answers 1a 2b 3a 4a 5b.
`lot_checks` = one row per lot SNAPSHOTTING what a person vouched for (name
zh+ru, box_count, client — 2b); every reader COMPARES, so no writer of those
facts clears anything (a QR-siz take-back heals by itself). A standing lot
tarkibi is ✅ «hujjat bo'yicha» by DERIVATION (3a, `isStale`'s terms in SQL,
pinned against it). The ❓ worklist is cargo in a CN warehouse (4a); the card's
own askable = a live carton on a CN shelf or on a truck out of China. ONE
sentence `receipts/lot-check-sql.ts` (+ pure `lot-check-face.ts` for the plan
editor), ONE writer `receipts/lot-check.ts` (door = `mayOpenBatchVed` +
`mayReadReceipt`; lot NO KEY UPDATE → prixod SHARE NOWAIT → check row FOR
UPDATE; two CAS: `lot_changed`, `check_changed`). Readers: /stock (chip as a
SIBLING of the code link, filter row, Σ + prixod chip counts in one statement,
filter in HAVING), Ostatka XLSX (export-always «Tekshiruv»), plan editor
(render-only filter, re-read on tab return), prixod card, «Yuklar», logist +
VED home rows. `lotChecksReady()` probe → every list runs its pre-0123 shape on
a half-applied deploy (measured on a ledger-123 copy). Audit keys are PER LOT
(`lotCheck:A`, `auditFieldLabel`) — a shared key let `groupHistory` net three
lots into one line. Reviewed as built by 5 lenses + skeptics: 18 of 20
confirmed and fixed (#1265); then the FIXES were reviewed (#1267): 13 more
confirmed and fixed — the card's road arm needs the truck ON the road (an
unload's missing carton keeps its truck), no /stock link is ever bare, the plan
editor prunes picks a re-read finds gone and never says «empty» while loading,
undo lives where confirm does. 16 red proofs. Also his «yashiklar …
colapsable»: `CrateRows` is a `<details>`, open ≤5 (#1266). 5b (the client's
own ✅/❌ in Telegram) is owed as a later round.

**Round — Telegramdan topshiriq + VED tarix (2026-10-06; DECISIONS
#1268-#1281; migration 0124 `task_origin_calc_note` — ledger must reach 125; specs
`docs/TELEGRAM-TOPSHIRIQ.md`, `docs/VED-TARIX.md`, review
`docs/TOPSHIRIQ-VED-REVIEW.md`).** Two rounds designed as two specs, judged
as ONE by five lenses before code (115 objections, 88 confirmed + 25 partial,
every survivor a BINDING fix), the shared half written by the lead first, then
two worktree packages merged with no conflict. **0124**: `tasks.origin`
(hand/calc/calc_return/promise/automation) said by the CREATING door —
`createTask(input, ctx, making)` takes it as a REQUIRED argument, never from a
form — plus `bound_id` (calc/promise only, CHECK spells `origin IS NOT NULL`),
`accepted_at`, `reminded_at`, `source_messages`, and
`calc_requests.answer_internal_note`; backfill = pointers first, then the
whole machine title shape, proven by running 0124's own UPDATEs in a
rolled-back tx. **An open bound task has no ✅ anywhere** — every task door
asks `wms/calc/task-gate.ts` (dynamic import) first and fails CLOSED
(`calc_use_screen` / `bound_check_failed`); the READER decides how a calc job
draws (`toTaskViews(rows, viewer)`: «🧮 Hisobni ochish» for `ved.docs`, a chip
for everyone else). `retireTaskCopies` (platform/notifications) takes a
task's buttons off its Telegram copies after commit — the 08:00 digest keeps
its text and only its keyboard is redrawn. BOT: «➕ Topshiriq» / forward door
into ONE pure draft (`telegram/task-draft.ts`), customer messages kept as
POINTERS and forwarded by the drain, 👀/⏰/💬 by origin, «📤 Men bergan» with a
CAS 🔔; every staff member sends /start once for the new rows. VED:
`calc/credit.ts` is the one «who priced it» (13c); «Готово» parses typed text
and requires an internal note that reaches its column and the request's audit
row and nothing else (fenced); answers sit in /hisoblash/tarix beside seals
(one UNION, goods fold, TNVED-prefix search); recalc from an answer
(`vedRotaPool`, root seller as requester, `recalc_returned`);
`standingAnchorsFor` is the one list the panel, the quote lock and «Javob
berildi» read; nazorat reads all and confirms own; the VED reaches a seller's
card through `/hisoblash/[id]/karta` (`mayOpenCalcCard`, his 15a) with a text
note and the client price, never the upsale (16a). Found on the way:
«Bo'shatish» had never cancelled the holder's task (PG16 RETURNING is the NEW
row, #1271) — the ghosts are `pnpm close-stale-calc-tasks --ghosts`, dry run
first; and his «edinitsa izmereniyani o'zgartirib bo'lmayabti» was the baza
PAIR drafting as two updates that each cleaned the other away
(`calc/baza-draft.ts` `editBazaPair`, #1272). Then the MERGED code was reviewed (#1281: 41 candidates, 36 confirmed + 5
partial, all fixed): cancel had no bound gate; task links are chosen per
RECIPIENT (`taskLinkFor(task, recipient)` — no 🔗 rather than a dead one);
the quote lock holds the number the card shows while its writer stands;
`TaskSources` carries late parts and re-sent sources. STILL OWED to him: Q17
(VED writes on the deal card) and Q18-21 (which units a row may offer) — he
answered them 17a 18a 19a 20a 21b, see the next round.

**Round — the baza unit: «avto», chosen, m³ (2026-10-07; DECISIONS
#1283-#1290; migration 0125 `calc_basis_m3` — ledger must reach 126).** His
18a 19a 20a (21b, the phone's unit picker, ships with the phone-calc round;
17a waits on the G questions sent the same evening, together with the phone
calc, baza statistics, debt release with a comment, staff chat and the price
channel — the A-G list, ⭐ defaults). m³ is a BAZA unit only (`BAZA_BASES`,
reads `volume_m3`; PP-3818 has no per-m³ duty, so DutyUnit/the pair/the
duty_unit CHECKs are untouched); 0125 widens three CHECKs (2.4 s at 2M import
rows) and a 23514 on the two calc ones is `server_behind` BY NAME. The pair
follows the law, then the basis (`pairUnitFor`); the one refusal is a second
pair unit on a juft/litr/m²/sm³ law (`basisConflicts`, named, never
rewritten). «avto» = a null basis stamped from the FINAL group in the measure
pass; a priced row keeps its unit (A2, `basisSuspect` names re-lawed priced
rows); a unit chosen without a price stands; `unitsForRow` takes `chosen` and
`hasVolume` as REQUIRED and never offers an extended unit unless the law pins
it or the VED chose it; `basis_not_law` (A1) is recorded by ✅ and silent on
1,250 of 1,489 laws. One `screenRowOf` (calc/screen-row.ts) for the select,
the O'lchov line, the live figure, the save and the self-clean; one
`postedBasis` for what a baza edit posts; one `basisNotLaw` for the server and
the live footer. Phone phase 0: a screen-minted row id makes a retry an EDIT
of the stored row (never a second row, never a dropped correction), a paste
keeps its ids per line (`calc/paste-ids.ts`), `act()` catches, the phone ✅
waits on unsaved drafts. Reviewed twice before the merge (#1290): five lenses,
then a DIFFERENTIAL run of the old engine against the new on the old CHECK's
data shapes, a spec critic and a real browser walk — five defects, all
red-proven; the differential found the one the readers could not
(«differs from today's default» read as «chosen» on a cleared price).

**Round — wave 1 of his 2026-10-07 answers: debt release with a reason + the
baza statistics (DECISIONS #1291-#1301; migration 0126 `debt_release_note` —
ledger must reach 127).** His «Hammasi yulduzcha, faqat D1 a / D2 sklad mudiri
so'ramasdan beraversin / E6 c / F9 b» (binding A-G list in the session
scratchpad; B+G = wave 2, E+F = wave 3, both specs written and judged). Two
packages, each spec judged by five lenses before code, built in worktrees,
reviewed as MERGED by five lenses with refuters (12 survived), fixed and
re-verified by an independent checker. DEBT: `counterDebtRelease`
(finance/scope.ts) = 'ledger' | 'warehouse' | null, asked ONLY by the issue
service and `/api/issue/list`; 'warehouse' = the warehouse_manager ROLE's own
grant of `finance.debt_override` (`actor.roleGrants`, the per-role map built in
the same single join as the union — `userRoleGrants`, platform/rbac/authorize.ts)
+ warehouseScoped + inScope; `mayGrantDebt` untouched (D3a). A used tick over a
real debt needs `handovers.debt_note` (`debt_note_required`, never `note` — the
act prints `note`); a stale tick stores none; `debtOpenedBy` is the pure «who
opened the gate». `requestIssueApproval` requires `note`. D6 «🔓 Qarzga yuk
berildi» → `receivesDebtReleased` (super_admin/accountant ROLE + companyMoneySight),
own mute group `debt`. Readers: `debtReleaseReasonSql` (debt/releases.ts) via
`to_jsonb(alias)->>'debt_note'`. The tick lives in the debt banner; the fixed bar
carries `issue-debt-hint` asking the DEBT question alone. i18n namespace
`qarzIzoh`. STATS: the 📥 dialog's «Narxlar statistikasi» — `percentile_disc`
only, one vote per declaration, China by `chinaOriginSql`, the ±25 %
weight-per-piece series (`bandBounds` cut to 12 significant figures), exemplar
per quartile chip, «Tanlash» the only writer; «newest» = `batchRecencySql` for
the picker, the auto-fill AND the AI prefill, and a future-dated row no longer
moves a batch's period at settle; the phone opens it view-only
(`PickerTarget.mode` REQUIRED — wave 2 flips it). Deploy: ledger 127, and on
/admin/roles «Sklad mudiri» must still hold `finance.debt_override` and be
warehouse-scoped, each manager with his warehouse on /admin/users; D6 reaches
the owner only with super_admin + `finance.reports`. OWED to him as questions: a
release excused only by a deal «muddat» sends no D6; the future-dated count is
logged, not shown on /admin/bojxona-import.

**Round — wave 2 of his 2026-10-07 answers: the calculation on the phone +
the VED on the deal card (DECISIONS #1302-#1312; NO migration, ledger 127).**
Same method as wave 1 (spec judged → worktree build → review as built → fix →
independent check). PHONE (his B1 a-B6 a, 21b): per-item cards and ONE bottom
sheet (`row-sheet.tsx`) holding the whole row; one row per press
(`buildEdit`/`buildAdd`/`send`, drafts settled by identity at the committed rev,
`settleDrafts`); `readNumberCell` asks «1.125 dollarmi yoki 1125 dollarmi?» at
EVERY width (desktop too — stated); drafts in localStorage per viewer+request,
per-field bases, `mountDecision` = prompt | kept | live (a skip judged against
a stale cached page is KEPT); B6 = a warning (`/api/calc/rev/[id]`, NetworkOnly)
plus a commit-time compare-and-set (`TableItemEdit.expect` under
`lockRequestInTx`); `reloadFresh()` after a deploy; 16 px inputs. DEAL (17a,
G1-G4): `deals/door.ts` (pure) + `run(gate: 'terms' | 'work')` REQUIRED on every
deal action (fenced); read-only board = no `onMove`; the VED's work set is ONE
sentence (`deals/ved-work.ts`) for rows, totals, chip, home row (counts DEALS),
⌘K and the calc door; the bot mints a coded client's deal in the client's
seller's name or ownerless (`calcDealOwnerFor`, `createDeal({ownerAsGiven})`);
custom fields split read/write. On the way: id filters ask `isUuidShaped`
(derived fence), and /crm asks «all» once. OWED to him as questions: desktop B6,
the comma question on discount/rates/paste, one-shape mounting (keystroke
59-70 ms at 4× throttle), deal17 Q1-Q5.

**Round — wave 3 of his 2026-10-07 answers: staff threads round 1 + the
price channel (DECISIONS #1313-#1323; migrations 0127 `staff_threads` + 0128
`price_channel` — ledger must reach 129).** Built in parallel worktrees on a
`wave3-base` commit that RESERVED both journal slots as `SELECT 1;`
placeholders (each package replaced only its own file, so neither journal had
a hole) — a placeholder must never reach main. CHAT (E): a thread = a card's
notes, a calc thread = the `calc_request_id` TAG; the three new
`crm_activities` columns are SQL-only this release (raw writer `thread.ts`,
readers via `to_jsonb`) or every note writer throws 42703 one migration
behind; ONE door `mayReadThread` (thread-door.ts, the lenta's gate moved in);
audience decided at SEND time (E9 door, involvement relation shared with the
dock, client's seller E6 c, G4 reply-only, mentions exempt and kept in the
dock); `reply-door.ts` resolves a swipe-reply from the person's OWN
notification row by `payload.tg`, armed «Bajarildi» first, E3 into the calc
thread, E4 to the giver, text only; own mute group «Ichki yozishmalar»; not
lead contact (E11); dock «👥 Ichki» through a literal-typed partial index;
read mark = the page's `asOf` as postgres's microsecond string. CHANNEL (F):
the channel is a ROW (`connected_at`), never a setting; `vetChannel` refuses
public / subscribers / no-post / linked discussion; `drainPause` is the one
pause rule (drain AND «Qayta tekshirish»), the vet writes the bot status back;
claim = INSERT … ON CONFLICT on `dedupe_key`, first statement after the seal's
tx, a derived 24 h net, ambiguous sends NEVER auto-retried, a fenced claim;
`ChannelPostView` 16 fields, `scrubIdentity`, seller named (F9 b), protect
content, marks derived from the chain; narxlar shows a seller his OWN offers
(F1 a). Deploy: ledger 129, rebuild the bot (it now takes `chat_member`), then
his private channel + bot admin + /admin/narx-kanali (CHANGELOG steps). OWED
as questions: free-text money in a calc thread, replying to CalcDone pings,
the muted «Ish jarayoni» people, round 2's warehouse = where the cargo STANDS,
`drop_pending_updates`; pre-connect prices, the logist matching posts to
deals, «own» = offered_by, sealed total on narxlar for sellers.

**Round — «Hammasiga ha», prixod/truck threads and the kept backlog (2026-10-08;
DECISIONS #1324-#1339; migrations 0129 `cargo_threads` + 0130 `bot_redelivery` —
ledger must reach 131).** His «Hammasiga ha» = the ⭐ of every open question,
each checked against the shipped code first (#1229): ten held and are now
PINNED (three of those pins first stayed green and were re-anchored), one held
on one surface only (the VED's money warning on the card fold), and Q5's star
was a CHANGE — «bot qayta yoqilganda qayta ishlansin». Three packages on a base
that reserved both slots as `SELECT 1;` placeholders (a U11 fence in
`migration-journal.test.ts` now refuses a placeholder body), built in worktrees,
each reviewed as built and fixed. CARGO THREADS (E round 2, E6 c, E7 b, Q4 a):
the receipt/batch card's untagged notes; `inventory/stands.ts` is the ONE
«where the cargo stands» (live shelves + both ends of an in-transit carton's
truck, else issued/written-off, else receiving; a truck by its stage); the door
= unscoped `plans.manage` OR scoped staff at a standing warehouse, AND the card
door (`ThreadReader` carries the scope on every path); office writes reach the
standing warehouses' staff, staff writes reach the logists by role; frames in
the recipient's locale; files refused; every thread-kind branch an exhaustive
switch (K1). BACKLOG (Q5 a, reverses #1316): `drop_pending_updates:false`, a
stop that confirms only what FINISHED (lifecycle.ts), `answerPress` the one
caller of `answerCallbackQuery`, `telegram_once` claims per MESSAGE identity
minted only through `readyKey`, durable one-message waits
(`telegram_chat_waits`), the backlog told apart from the live chat (one
sentence, never the AI). SMALL: the price-channel scrub finds codes by DATA
(deal codes were posted verbatim) — its first two rewrites each opened a new
leak class, found by a 485k-name DIFFERENTIAL against the shipped scrub, not by
a test: widen glued runs LAST, a phone takes whole every unit it overlaps;
`calcJobHrefFor` links what the reader can open. PROCESS (#1339): a container
restart mid-build (resumed IN PLACE, never `checkout -B`); 4 CPUs = two
workflow agents at a time; `eslint .` lints `.claude/worktrees/*`; the merge's
one conflict was visible only to `pnpm typecheck`. Deploy: ledger 131; the
rollback VPS's `app` must stay stopped (a second poller would drain the
backlog with its own code); warehouse staff need «Skladchi»/«Sklad mudiri» and
their warehouse on /admin/users to hear anything.

**Round — the customs calculator fix (2026-10-09 → 10-13; DECISIONS
#1340-#1354 — #1354 = his «to'g'ri degandek qil» on the four ⭐, two of which
NOTHING pinned until then; migration 0131 `calc_excise` — ledger must reach 132; spec
`docs/RASTAMOJKA-TUZATISH.md`).** His «tnved code va dona m2 juftda otadgan
tovarlarni kirgizadgan joyi yoqku» + «kg hamda donani birga kirgizadgan
tovarlar … hatolik ketmasin». Two audits first (57 + 76 agents, a reference
engine on random inputs; 66 confirmed), then a kernel and three packages,
each judged before code. **The one defect under most of them: a number lived
in the column nobody's unit named** — «Kafel 120 m2» stored as 120 PIECES with
«m2» as display text. KERNEL: `calc/units.ts` (`routeAmount`,
`parseGoodsLine`, `normalizeRowUnit`, `normalizeTnved` — a NUMERIC 9-digit
cell is padded, typed TEXT of nine digits is asked; `pendingUnitOf`) and
`calc/needs.ts` (`rowNeeds` off `itemMeasure` — a need and a refusal cannot
disagree); `measure_missing` names unit + half (baza/duty/excise); no code =
no total (`ungroupedCount` REQUIRED); legacy per-group fee never charged; fee
tier on the rounded Σ; half-up decimal rounding. P1 (doors): ONE
normalisation in `openCalcRequest` (`door-row.ts`) for card/bot/thread/file,
the seller's form a goods table, the bot reads «1 200 kg»/«120 ta juft»/«300
dona 150 kg», the checklist follows the BOOK's law (`bookLawsFor` on the
pool), invoices keep TNVED, the offer PDF prints the pair. P2 (law/book/
seal): the law's SHAPE survives teach/pull/recalc (`dictionary_moved`,
`code_heading`), excise in ONE shape (0131; a pair-unit excise only when it
IS the law's pair, `exciseUnitsFor`), the fee's inputs printed and the seal
locks the fee it showed (`conflict`), no partial JAMI anywhere, the sealed
sheet adds up. P3 (screen): «avto» = the save's `autoBasisFor` over the
DRAFTED figures and every «avto» price posts `shownBasis` (refused in words
when the law cannot hold it); `neededCells` marks the cell a refusal would
name, with the reason (phone: a visible line); `liveMembership` prices each
drafted row in the block the save will put it in, or prints «Kod yangi —
Saqlang»; old rows («120» under «m2») HEAL on Saqlash, decided on the row AS
STORED by the same `pendingUnitOf` the screen's sentence uses, ✅/seal gated
until then, «Bu dona»/«Bu karobka» answer the asks. MY MISTAKE, recorded
(#1348): the first heal skipped a row whose count the same save posted, which
moved the VED's count into the weight on the NEXT save — MR-4's shape one
press later. Stated, not changed (§4): the `max` floor per BLOCK, the
no-certificate duty on the nominal %, VAT 12 % default, sborniy one block per
code; his four ⭐ questions built as defaults (netto on the row; excise
«yo'q/foiz/$ har birlikka»; floor per code; nominal %).

**Round — Sarflar: «Pul qayerga ketdi» + the truck bill from the money section
(2026-10-14; DECISIONS #1355-#1363; NO migration, ledger 132; spec
`docs/SARFLAR.md`, §8 binding, §9 = what the build changed).** His «moliya
bo'limida … qayerda qanday rasxod bo'layotganini 1 pageda … partiyalarga
rasxodni obshiy joydan ham kirgazish», answers «Hammasi ⭐» + Q3 (no route
grouping; truck money only in «Partiyalar», each with its kind chip) + Q6 (warn
BEFORE the save, naming where). `/accounting/sarflar` (`companyMoneySight`):
ONE row set `spendRowsSql` (kind stamp-first, place, payer) feeds every block,
each reconciling to «kitob jami» = the P&L's direct + opex to the cent; hero =
`pnlParts.cost`, kurs farqi the one bridge line; expense ROWS only to staff-money
readers; register + audited XLSX. `/accounting/sarflar/kiritish`: picker on
`mayEnterBatchCostWhere`, the truck's own CostPanel kept open across trucks
(`afterSave='again'`, `CostKept`), freight default. THE TWIN ALARM
(`accounting/twins.ts`): one pure `twinShape` over payer kinds (kassa
compared in the KASSA's currency to the cent; five shapes with words and cures),
SQL prefilter + JS arbiter, sums, reader-gated (`mayPickTill`), colleague
redacted, single-use ack token into the create audit; wired into the cost form,
the grid (pre-write hook — the engine never asks about the reader) and the
expense form (onSubmit). Between two currencies the alarm is NARROWER than the
M4a merge: 1 % of the expense's dollars, no $5 floor, ≤ 3 days (`TWIN_FX_PCT`,
`TWIN_FX_DAYS`) — the merge's band gave 11 false twins per bill on a dense book;
«≈» marks such a line. The map's «tekshirilmagan» count lists both rows of each
pair and «✓ Ikki xil pul» (`ackTwinPair`, audit verb `twin_check`); its expense
side is one MATERIALIZED pass (3.6 s → 0.4 s). Write path: `mayEnterBatchCost`
(no «＋» on a cancelled truck), `addCostEntry` writes the scope's own target in
a short tx (prixod FOR KEY SHARE, truck FOR SHARE), a truck PRICE takes the
truck FOR SHARE too, `cancelBatch` locks truck → money → cartons (cartons first
was a deadlock with the post-commit split — my own first order), and
`confirmReceipt` refuses a posted extra cost (`extra_costs_retired`). Reviewed
twice as built (five lenses; 23 findings, 12 refuted as already fixed by the
first pass — a moving tree again), 14 red proofs by string edit in the second
pass + the form key reproduced red in a browser. **7057 unit/integration + the
e2e suite** green on a fresh gsr_ci in CI's order. His 6 answers on the
tariff split came the same day — the next round.

**Round — yo'lkira tarifi bo'yicha taqsimlash (2026-10-14; DECISIONS
#1364-#1378; migration 0132 `cost_freight_basis` — ledger must reach 133;
spec `docs/YOLKIRA-TAQSIMOT.md`).** His
«1a 2c 3a 4a 5a 6 1kub 10kgdan kam tpgri keladgan bolsa ogohlantirsin, qolgani 1kub uchun 100 kgdan kam tarifda ketaversin»; the twin
threshold left to me stays 1 % / 3 days. A new allocation basis `'freight'`
for TRUCK-scope bills (preselected for `freight_tariff_cost_type_codes`, never
on a customs type): a share is the group's TARIFF VALUE ÷ Σ — group = each
client's whole cargo on the truck, an unclaimed prixod alone (1a); band by
the group's EXACT whole density (BigInt grams/cm³, half-up — the screen and
the split cannot disagree); a group under `light_below` 10 kg/m³ HOLDS the
bill (saved, on NO box, ⚠ names the lots lightest first, heals when the lot
is fixed); from 10 to the lowest floor = the lowest band (6). The column is a
warehouse ROW (`warehouse_tariff_columns`, the truck's ORIGIN, written in the
warehouse form — 2c, ships EMPTY so nothing moves until he writes one); the
copy as of `cost_date` is a bill ROW (`cost_entry_tariffs`, ONE writer
`replaceFreightCopyInTx`) and the save refuses a stale preview
(`freight_changed`, digest of what was drawn — 3a). `costPool` (pure) is the
ONLY caller of `allocateEntry` — recompute, void guard and every preview — and
an empty base is judged before anything else. «Bo'lish usuli ✎» (5a,
`costing/rebase.ts`): preview → token → one tx that moves ONLY the split
(never amount/rate/payer/kassa/merge/charge); `pnpm freight-to-weight --apply`
(through `migrate`) is the precondition for going below 0132 (docs/UPDATE.md).
A held bill is said everywhere it costs money through ONE `noShareSql`: the
row chip, the Σ, the todo, the Narx page (this truck AND the trucks feeding
its tannarx, `carriedUnsplitBills` — per PART, so a direct fee names its own
client only), the attention row, «Partiya foydasi»'s `bolinmagan=1` list (with
a «hali jo'namagan» block), the Balans, the P&L's gaps, client profit and the
deal profit. Found on the way: **`calc_customs_cost_type_codes` was never
read** — drizzle hands jsonb back PARSED and `JSON.parse(String(array))`
threw, so the fallback `["customs"]` answered every reader (#1370). Reviewed
as built (three lenses), then the FIXES reviewed: the exact sums had to reduce
by gcd (a 500-carton totals lot read NaN), the fold's customs flag only for a
bill on no box, the token covers both columns; `carriedUnsplitBills` became
linear (a window, not a CTE join — 8-10 s → 1.6 s on a 20-leg synthetic hub,
the shipped statement kept verbatim as the test's oracle) and the four
held-blind readers learned `heldFreightSql` — which means freight basis AND
on no box AND the truck CARRIES cargo (`truckCarriesSql`, #1378; keyed on the
basis alone, a bill typed before the loading was told «do not void»). TEST TRAP (#1377): SIX files
shared «private» year 1637 and truck-riders deletes its whole year — search
years as BARE numbers (`const Y = '1663'` hides from a quoted-date grep).
**7209 unit/integration + 445 e2e** green on a fresh
gsr_ci in CI's order (ledger 133); screenshots of ten screens at 360×800 and
1280×900, document width equal to the viewport at all twenty — after the
screenshot found /reports/landed-cost at 407 px (pre-existing nowrap names).
m8-crm's two desktop drags failed once in a run that shared the CPU with
another vitest: the reload raced the move action (the database held the
move, the page did not) — green alone twice and in the final run.

**Round — zavod reysi yopiladi (2026-10-15; DECISIONS #1379-#1399;
migration 0133 `pickup_close` — ledger must reach 134; spec
`docs/ZAVOD-YOPISH.md`, §10-§11 binding).** His «zavot partiyalarni …
qabul qilib olsa ham keyinchalik yana reyslar chiqib qolyabti», answers
1a 2a 3a 4a 5a, 6 («packinglist … shu zavotdan shu mashinada kelgan»), 7 ha.
**The cause: «is this line received» was RECOMPUTED from the owner's text on
every read** — a claimed marking, a voided prixod or a marking line received
under the client code put «Qabul qilish» back on received lines, and the same
cargo could be received through the trip twice (probes S1-S7 on a throwaway
db). Now `pickups.status` gains terminal `closed` (auto when every line is
answered, `closeIfAnsweredInTx` in every writer's tx; manual «Reysni yopish»
with a reason; never reopens) and `pickup_line_receipts` is the MEMORY of
what a prixod carried (`answerLinesInTx`: explicit ids from the wizard's
lots or the card's per-line buttons; a derive answers only a single open
line; door refuses an answered line, card may add a second part; a CLIENT
line takes only that client's cargo, `assertLinesOwned`). The owner rule is
ORDERED for derivations (`ownerLinesOf` = `ownerMatchSql` = the backfill)
and lenient where a person reads (`ownerLooselyMatches(Sql)`, the
code-prefix convention `markingOfCode` — «GS500MANIKEN» is GS500's, GS5 is
not GS500X's). The receive door asks «Bu yuk ZR-… reysidan keldimi?»
(`/api/receive/pickups`, NetworkOnly, collected stops only, «Yo'q» on the
create audit) and says when the owner's cargo is ALREADY here off the trip
(`lookalikesFor`). Money: a closed trip's last prixod may not be voided or
detached out from under its bill (`costOrphanedByVoid` pickup branch FOR
SHARE + `refuseOrphaningDetach`, no cost lock in the link door);
«xarajat yo'q» is set on a closed trip and stands only until a bill is
typed after it (`noCostStandsSql`); close/cancel scoped to the destination;
the card's money for money readers. P3: the arrival names the trip
(`documents/arrival-label.ts`, one block per trip, agent sheet, «Packing
(rasmlar)», /stock, bot, lenta, Yuklar; `moveReceipt` refuses a linked
prixod). P4: `scripts/zavod-tekshir.ts` — five read-only lists, run through
`migrate` after the deploy and read to him. Built as two packages in
worktrees + the lead's core, judged by four lenses before code and by the
money/intent lenses after; ~50 red proofs by string edit. STATED/ASKED: the
next warehouse keeps the Yiwu batch, not the factory; whether a door «Yo'q»
should hide the prixod from the candidates.

**Round — his «1a 2b» (2026-10-15; DECISIONS #1400-#1406 — renumbered from
#1379-#1385 on the merge, the TWENTY-FIRST collision: the zavod-reysi round took
#1379-#1399 first; NO migration of its own, it deploys with that round's 0133, so
ledger 134 — his server is confirmed only at 132, so this deploy may carry 0132 AND
0133: the count must read 134 AND `/api/version` today).** His «skladlarning
o'zini narxi bo'lsin degan narsa kerak emas … aynan shu tovar qancha foizdaligi».
**1a**: ONE column splits every truck — `freightSplitZone()` (`costing/freight-zone.ts`,
a zero-import FUNCTION so integration files `vi.mock` it onto a private zone and never
touch `cn`); the warehouse column door is DELETED (form, actions, `tariff-column.ts`,
`tariff-zone-field.ts`, `no_column`), `warehouse_tariff_columns` kept UNREAD (named by
the schema alone, fenced). From deploy day every yo'lkira bill preselects the tariff
basis. **2b**: the grain is the LOT (`freightLots`, key `l:<lotId>`), each priced by its
own density on its own row; rule 6 per lot (one light or unmeasured lot holds the WHOLE
bill). ONE cents rule: `costPool` splits a bill per lot by `lotCents` FIRST and only then
over the lot's cartons, so stored allocations carry the preview's cents exactly; a client
is `clientCentsOf` = Σ of its lots (preview, fold, ✎ rows; `splitCents` has no other
caller). Readers: the fold keys cents `'l:'||lot_id`; the Narx tab's band line is the pure
`clientBandLine` over `ClientCostPart.freightLotIds` (the lots whose money IS in that part,
from the breakdown's own rows — folded per lot in JS), and each lot row prints its own
«hisobning N %» = this truck's cartons' dollars ÷ the bill; ✎ rows in the split's order with
server `afterLotCents`; the add form's preview capped at THREE clients («+N mijoz · $X» — five
measured 831 px to Saqlash at 360, three 607, and the 1a hint is the column line itself);
`freightLabel`/`rebaseColumn` say «narxlari nisbatida»; the freight-off sentence names the
basis the select holds; /admin/tarif warns (`columnWatch`) when the column has a hole today
or on a typed future date; only versions ≤ `latestTxDate()` take the three whole-split
slots. Old 0132 bills: `pnpm exec tsx scripts/freight-resplit.ts` through `migrate` (NOT a
package.json command, #1228) — dry run lists only bills whose per-BOX units would change
(«0 ta hisob o'zgaradi» expected), `--apply` prints what is stored. Judged as a design
(81 agents) and reviewed AS BUILT (five lenses): 15 + 7 red proofs; one stayed green by
construction (#1406). Fences: `freight-placeholders.test.ts` formats every literal call
with the names it passes (TypeScript's parser), `freight-rows-render.test.ts` renders the
capped rows. e2e `m9zzzc` (D's two lots, the per-lot line) + `m9zzzd` (seven clients at
360 px: Saqlash within one screen). The non-freight e2e specs deliberately ride the new
default.

**Round — jamoa guruhi (2026-10-20; DECISIONS #1407-#1413; migration 0134
`staff_group` — ledger must reach 135; spec `docs/JAMOA-GURUHI.md`).** His
«client code ochilganda … hammani oldida maqtaydigan gift … lead yutilganda …
har shanba soat 18:00 da hodimlar reytingi», answers «3. 2 3 gif …
tabriklash ham / qolgani sen aytkandek». Built SOLO at his «kop agent
ishlatma» (no workflow). The group is a ROW (`staff_group_chats`, one
`active_from`, written only by `telegram/staff-group.ts`), adopted when the
settings admin adds the bot; the bot never reads a group (`registerStaffGroup`
after the price channel: membership, then a swallow — which also closed the
older `/start`-in-a-group hazard). One claim per thing said
(`staff_group_posts.dedupe_key`; `skipped/no_group` when no group; ambiguous
answers never re-sent; supergroup migration followed via `migrateToChatId` on
`SendResult`). GIFs = `attachments` of type `staff_group_media` under one fixed
id, rotated by `last_used_at`, sent by the new `sendAnimation`; sentences
rotate by post count. Hooks: the two client APP doors (minter), the event
drain's dynamic import for `LeadStageChanged` won (owner) and
`ReceiptConfirmed` first prixod (stamp). The rating reads `stampedCargo` only
(window Sat 18:00 → Sat 18:00 Tashkent; streaks/records from STORED posted
standings); crons `'0 13 * * 6'` + champion `'0 13 8 * *'`. `/admin/jamoa-guruhi`
(hub door) + `/reyting` (any login, profile door) + bot `/reyting`. Setting
`staff_rating_goal_m3`. 11 red proofs by string edit (one re-anchored).
TEST NOTE: every won lead and first prixod in the suite now writes a post row
(skipped with no group); `subject_user_id` is ON DELETE SET NULL for the files
that delete their fixture users.
**Same evening, his «lead yutilganda nech pullik necha kub necha kg … yanayam
jonliroq» (#1414-#1415, NO migration):** the won post carries the LEAD's own
quote (price/kub/kg, each line left out when missing), rotating CAPS headline +
closing, and the owner's «🔥 Bu oy: N-g'alaba · jami $X» (`closed_at` month,
dollars only); a new code gets «📈 Bu oy: N-mijoz» off the post ledger. Money
enters the group in that ONE post — the VED reads it there (law 4), stated to
him and his call.

**Round — Partiya doskasi: hamma mashinalar bir joyda (2026-10-17 → 10-20; DECISIONS
#1416-#1428 — renumbered from #1407-#1419 on the merge, the TWENTY-SECOND collision: «Jamoa
guruhi» took #1407-#1415 first; NO migration of its own, it deploys with that round's 0134, ledger 135; spec `docs/PARTIYA-DOSKASI.md`).** His «pogruzga
qattaligini bilishim kerak … yolda bosqichida mashina qayerda … zavot reyslariniyam shu
yerda …», answers 1A 2a 3a 4a 5a 6c 7a 8b 9b 10b 11A 12A, then «1 hozirgidek qolsin» (the
board's ⋯ pins keep the Mashina tab's door, `batches.vehicle_info` + the two ends);
judged by three lenses before code. TRACKING: one place vocabulary (`tracking/place.ts`:
cn/border/transit/uz + «Joyi aniq emas», `LEG_ZONE` a Record over `LEG_KEYS`, a warehouse
by type+country, `to_border` is the border); `placeTruck` (eta.ts) walks the schedule from
the NEWEST evidence — departure, pin, or the phone's fix, which anchors like a pin (a stale
fix is kept; freshness only draws the dot), approach-side queues within 0.05°, 2.5°
tolerance, accuracy ≤ 5 km, `least(recorded_at, received_at)`; an older fix under a newer
pin stands only while its walk is still on the pin's leg (`underNewerPin`); a queue the fix
disproves is counted from the fix. The % is DISTANCE (4a) everywhere incl. the cabinet.
A fix-walk spent at the typical pace is DUE ([0, hours to its SLOWEST arrival]) and late
one reporting window after that (`slowestArrivalMs`); `placeDated` is the ONE date rule
(truckRow, the cabinet, `truckFor`); a departure-only overdue truck has NO point
(`TruckMarker.placed`, named under /map). **The gate** (nine rechecks, #1424-#1428): a fix
within 0.05° of `yardFor(dest)` (TAS2's yard is Tashkent) is `atGate` on any road, never
late; `latestPositions(trips: PositionTrip[])` returns `gateSince` (first yard fix after
the last accurate fix elsewhere, from the departure, in the phone's own order — a clock
running ahead ties `received_at`) and `truckRow` turns it `stuck` after
`STUCK_AT_GATE_DAYS` Tashkent days — `isStuckAtGate`'s clock, so the attention row and
20:00 summary count it; an ARRIVED truck reads positions bounded at `arrivedAt` and stood
since the earlier of the two (`TruckRow.stoodSince` — «stuck», the arrived column's order,
the bot), while «Keldi» stays the SCAN on every screen and the phone's earlier yard time is
its own past fact «GPS: hovliga 16.10 kirgan» (`yardFrom`; #1428: a moved arrival date made
every reader of the first one disagree, and a running count outlived what the phone saw);
`rankTrucks` orders every truck at a gate by `stoodSince`; an arrived truck reads
`gateSinceFor` only; `gateYard` refuses a trip that starts in its destination's yard;
`placementFix` is the one LatestPosition → PlacementFix mapping. BOARD: `batches/board.ts` (trucks two-ends scope,
`batchLoadTotals` = the header's `loadState`, `hasPlan`, load dates in one grouped pass;
trips through `tripSight`) + `board-view.ts` (pure: columns, sections, the strip from the
same cards, filters validated, `roadBands`, `cargoLineOf`, `telOf`); the page: strip
(`StripScroll`), folded filters, one-link cards with a `<details name="board-menu">` ⋯,
phone tabs as a radio group over one DOM (`:has()` only where supported). Words:
`truckRoadWords` for four screens + /trucks; `gateWord` («Tushirildi, yopilmagan»,
«Tushirilmay turibdi»). Tests: `batch-board`, `place-truck`, `trucks-on-road` (unit),
`board-readers`, `truck-marker`, `driver-tracking` (integration), e2e
`m9zzze-partiya-doskasi` (+ `.desktop`, cleanup by code prefix in `afterAll`). Stated:
the customer's rung does not follow GPS; a typed wait ahead of a silent fix; TAS2's % walks
to the drawn dot; the yard is the code's, not coordinates typed on /admin/warehouses.
DEPLOY: Horgos → type «Konsolidatsiya habi», country CN.

**Round — LTL / FTL (2026-10-20 evening; DECISIONS #1430-#1448 — renumbered from #1416-#1434 on the merge,
the TWENTY-THIRD collision: «Partiya doskasi» took #1416-#1429 first; migration 0135
`load_mode` — ledger must reach 136; spec `docs/LTL-FTL.md`).** His «KPI sovrinlar shu LTL
boyicha hsoblanadi agarda FTL bolsa bunga kpi yozilmaydi … gamificationda FTL va LTL birga
qoshilib ketyapti», answered «3 b / qolgani sen aytgandek». Five scouts, a four-lens judge
before code (40 objections; v2 absorbed them), built solo. SIDE tables `lead_ftl` /
`deal_ftl` / `receipt_load_mode` (no row = LTL) — never a column on the three hottest tables
(~75 whole-row reads, #1381). ONE writer `wms/ftl/service.ts` (fenced); ONE inheritance
statement `inheritSql` for the confirm, a re-file and the deal's cascade: the deal is the
prixod's client's, the mark is the office's or the prixod's own STAMPED seller's, no hand pin,
month not paid. Re-file/detach never downgrade; a deal's revert takes back what THAT deal gave
(`from_deal_id`). Door `wms/ftl/door.ts`: office = unscoped `plans.manage` ∨ `finance.reports`;
a seller marks only his own (owner before AND after; owner changes on an FTL record are the
office's, bulk assign included); on the prixod card a seller only ever WRITES FTL on his own
stamp. Freeze (6a) `staff/kpi-lock.ts` `kpiPaidMonthSql`, floored at the first KPI month,
under payKpi's own `kpi:<seller>` key (`kpiSellerLockSql`, payKpi uses it too), sorted. KPI =
LTL via `KPI_LOAD` (ftl/sql.ts) in kpi-service, kpi-paid's `stamped` scope (ONLY there — u_box
feeds upsale and the gates), the rating's points, my-month, /upsale's KPI block and the seller
report's kub; FTL shown beside each, money untouched. `FtlMarked` (a seller's own mark — light
lots lift the density band) and `FtlSuspected` (the departure hint, `ftl/hint.ts` +
pure `sole-owner.ts`/`hint-text.ts`; no internal-leg skip, «davomi» skipped, one person by
phone, markings resolved, never the same prixod twice) are alerts newcomers. Forms: shared
`components/load-mode-field.tsx`; prixod card `receipts/[id]/load-mode-block.tsx`.
**Reviewed as built** (#1440-#1448, four lenses, 22 findings): the inheritance asks who PRESSED
(`presser` in `inheritSql`; `linkReceipt(…, ftlDoor: FtlDoor | null)` REQUIRED, `confirmReceipt`'s
`opts.ftlDoor` — absent = no inheritance; office or the prixod's own stamp); the confirm takes the deal FOR
SHARE first; a client correction drops the old job's FTL and a seller's pin under both stamps' locks
(`dropFtlOnClientChangeTx`, `receipt_load_mode.by_office` — the office's pin stays); late stamping inherits
(`inheritStampedTx`); only `xmax = 0` rows count and every inheritance door audits; skips `no_seller` /
`stamp_moved`; office FTL on an FTL deal = take the mark as its own + re-inherit; `ftlOfficeUsers` =
the door's own set; celebrations / /upsale / seller report survive one migration behind; the field is
uncontrolled + keyed, a locked chip posts nothing, a new deal from an FTL lead is a choice (`creating`).

**Round — «Yo'lda» ikki ustun (2026-10-21; DECISIONS #1449-#1451; NO migration, ledger 136; spec
`docs/PARTIYA-DOSKASI.md` §3a).** His «xitoy ichidagi va tashqisi alohida column … hargoz va qashqarga
ketayotganlar va ulardan boshqa joyga ketayotganlar». The board has FIVE columns: the road split by the
DESTINATION's country (`roadColumnOf`, board-view.ts — CN = `inland`, anything else = `outbound`; by data, so any
Chinese warehouse incl. a factory trip to Yiwu goes inland — ⭐ asked). Inland sections are destinations
(`to:<warehouseId>`, `destHub` first, then name); outbound keeps the place sections; the strip counts by
`CardPlacement.place` in either column; a tap opens the first column with shown cards (`columnOfStop`
otherwise). Phone: FOUR tabs (`BOARD_TABS`, `tabOf`, `tabCounts` — «Yo'lda» shows and counts both columns; no
`_` in a column key, Tailwind reads it as a space). Headings name the DESTINATION («Yo'lda: Xitoy
skladlariga» / «… Xitoydan tashqariga», his own words were about where trucks go) — the first draft's «Xitoy
ichida» was the strip's PLACE word, and its fix «Xitoy ichidagi reyslar» still claimed a rare Tashkent → Kashgar
truck was inside China (#1452); `batch-board.test.ts` refuses any strip place word in either heading. Badge «ichki reys» off in the inland column only; legend over outbound only; the driver's phone wraps at
170 px. Pinned: `batch-board` unit + integration, e2e `m9zzze-partiya-doskasi` (+ `.desktop`, fixture
`mintRoadTruck`, prefixes DSI/DSU dropped in cleanup). 9 red proofs. STATED: `?yonalish=` drops inland trucks.
His answer «1 A / 2 a / 3 a» (#1454): all three the shipped default, checked against the code, then pinned — any
CN destination is inland (no hub test), ONE arrived column (`columnOf` splits only the road), and a corridor
filter hides everything bound for China (`routeFilterOf` = a `kg`/`kz` leg; a map walk over every pair proves no
road into China has one, and refuses an unclassed new map code).

**Round — Sakkiz band, round 1 (2026-10-21; DECISIONS #1455-#1462; NO
migration; spec `docs/SAKKIZ-BAND.md`, his answers §11).** The VED rota: free
first, then fewest handed TODAY, then longest wait, then id, picked INSIDE both
landing transactions under `pg_advisory_xact_lock(hashtext('ved-rota'))`
(`nextVedAssigneeInTx(tx, pool)`; his «faqat Murodga» = the NULL tie, reproduced
`[9,0,0]` → `[3,3,3]`); admins holding the `ved_manager` ROLE join (5.7). The
bot: `analyzeIntake` answers `{ok}|{ok:false, failure: AiReadFailure}` (twelve
named, `AI_READ_FAILURE`, «🔄 AI qayta o'qisin»), 16k `max_tokens` because the
heavy model's thinking counts inside it, own single retry, 150 s; typed goods
lines read without the model (`readGoodsLines`, narrow, LAST in order);
`readGoodsFile` = every sheet / content-sniffed XLSX, Excel 97 (OUR BIFF8 value
reader `deals/xls.ts` over SheetJS's `cfb` — the full SheetJS reader is
CVE-laden on npm and its fixed host is unreachable), HTML, XML, CSV in
cp1251/GBK/UTF-16; the best sheet's goods, the rest + header-less sheets to the
model as text; the header needs ≥2 cells and prefers word-like name columns. The
collector: picture-files shown, HEIC/voice refused in words, 12 photos, 3 PDFs,
a second invoice ASKED (`c:inv_add`/`c:inv_replace`), first message may be
material (`looksLikeMaterial`), a phone is phone-shaped, an analysis lands only
under its token (`settleAnalysis`) and keeps what arrived meanwhile, the confirm
needs `stage === 'review'`, per-line answers live in `answers`, not material.
Excel photos: `documents/sheet-photo.ts` — 800 px documents, 400 px stock, JPEG
88, fitted into the box. The queued AI pass says when it stands down. ORACLE:
LibreOffice is installed here — make a file with exceljs, save it as «MS Excel
97», read it back. «шт» in packing lists (8.5) waited for round 8 — the other session's Uch band shipped it (#1470).

**Then reviewed as built, and the fixes reviewed five more times (#1463-#1468).**
Five lenses found 28 real defects of 31; each fix round's review then found
regressions in the PREVIOUS round's fixes (35, then 41 items), because a free-text
reader fixed one complaint at a time reopens the one before. So the readers now
have a **regression corpus**: `tests/unit/fixtures/intake-corpus.json` (+ `.ts`
for the cases that need code to build a file), run by
`tests/unit/intake-corpus.test.ts` — every input any reviewer or prober ever ran,
with the answer they said is right (~2,100 cases). `intake-corpus-known.ts` is a
RATCHET: a known-failing case runs as `it.fails`, so one that starts passing is
red until its id leaves the list, and a live case that starts failing is red as a
regression. **Any change to `intake.ts`, `intake-manual.ts`, `units.ts`,
`goods-import.ts`, `goods-file.ts`, `xls.ts`, `calc-intake.ts` or the collector
in `staff-handlers.ts` runs the WHOLE corpus first.** Rounds 4-6 fixed against it
(373 → 12 → 0; the probers found 134, then 65, then 85 regressions). The round-6
probers' finds are RECORDED as known (the stopping rule) — except COMMON ones:
the sub-rule behind a common regression is undone and the undo probed (#1466).
144 known — all rare but «Redmi 13C» vs «Redmi 13» — each with its rule and
severity. `otherName` compares a name's letters per script, its NUMBERS as a
multiset however written («600*600mm» = «600×600 мм»; «iPhone 14» ≠ «iPhone
15») and a model's TIER words after its number («iPhone 15» ≠ «iPhone 15 Pro»). Lead calls (#1465): a lead is never named by a phone (code or nobody),
a numbered title over a one-column list is passed over, R3-C1 keeps both lines
when their figures disagree. `pnpm typecheck` runs tsc with a **6 GB heap** (2026-12-30; 4 GB ran out) — the
program needs ~2.6 GB (#1467). `figureRow` (intake-manual.ts) is the ONE home of
«a word and figures is a packing-list row».

**Round — Sakkiz band, round 2 (2026-10-27; DECISIONS #1503-#1511 — renumbered from #1479-#1487 on the merge,
the TWENTY-FOURTH collision; NO migration of its own — it deploys after main's 0136 and 0137, ledger 138; spec `docs/SAKKIZ-R2.md`, §15-§17
are the reviews).** Item 2, his 2.1 b 2.2 b 2.3 a 2.4 c 2.5 b 2.6 b 2.7 b 2.9 c and
«a a / b a / c a / d a». A baza-less row gets a 📊 MEDIAN of real China declarations of
its exact code (`estimate.ts` pure, `estimate-read.ts` one sequential statement per
(code, batch) under a budget) — **chat and lenta only, written onto no row** (fenced by
`estimate-wire`); the reply prints «Aniq» (no fee) and a whole-or-absent «Taxminiy».
The zone is guessed for the reply only (`guessZone`, two tiers, never stored, yolkira
too); yolkira answers from the tariff on its own queue `calc.tariff-reply`; `sayOnce`
= one machine message per request; the pass stands down at ANY step for a close or a
person (clock before every model call). Σ m³ stored at the INSERT, labelled by
derivation (`Workspace.volumeFromLines`); brutto ASKED, netto never a freight brutto
(`totalWeightFrom`). `saveTable`'s fill = memory → dictionary → import, a machine save
under `expectRev`; heading (4-6 digit) search with the AI recode + `ai_recode` warning;
`batchesForCodes` per-code chooser; every answered model call counts. The «Готово» box
says the bot's figures are not official. Built as kernel K + four worktree packages;
three relayed finding lists had been CUT in transit, so a late pass re-read every
item from its file: 119 checked, 59 still there, 53 fixed, 6 refused in writing (#1511:
lists travel as FILES). Main's Uch band (0136) was merged in before the push — the VED
rota pick is taken LAST in `openCalcRequest`'s tx, after the lead row lock (the order
`recalcFromSealed` uses). Known: 142 corpus cases on the ratchet, one common (c2353).

**Round — Sakkiz band, round 3 (2026-11-03; DECISIONS #1571-#1581, numbered past main's #1570; migration 0139
`calc_intake_durable` — renamed from 0137 and then 0138 on two merges, the TWENTY-SEVENTH collision — ledger must
reach 140; spec `docs/SAKKIZ-R3.md`, §20 = as built + his six new questions).** Item 1B + 2.8 b, his 1.8 c 1.9 a
1.10 c 1.11 c 2.8 b and «14 a, qolgani seni taklifing». The «Hisoblatish» collection is a ROW
(`telegram_calc_intakes`) written behind memory (`calc-store.ts`, debounced per chat 1 s / 5 s), and ruling L1:
ONE grammy API transformer (`flushBeforeConfirm`) flushes every dirty chat before each `getUpdates`, because grammy
confirms a batch with the next one — bounded 2 s, never blocking the poll; a failed write stays dirty, the stop
confirms only through the oldest unwritten update and SEALS the store, `takenUpTo` applies a redelivery once, the
hydrate runs before polling and a job waits in `loadIntake` (`IntakesNotReady`). It WAITS 24 h but HOLDS the chat
30 min (`HOLD_MS`): parked, it takes no text, file or contact, the doors ask `holdingIntake` and
`intake-holds-wire` classifies every `activeIntake(`; one 2 h reminder (silent at night), one end path
`expireIntake`, and `otherCollectorLive` is the one predicate beside a parked collection (a task or zametka draft,
a task's or the AI sotuvchi's one-text wait). «Bo‘ldi» enqueues `calc.intake-read` (4 workers, 300 s): store THEN
send, never the model twice, billed when the model answers on `ai_calc_passes.intake_note_id`. ONE table edited in
place, `parseTableAnswer` (`line-address.ts`: number, name, «jami»; the row's `seq`), one echo per answer with
«↩️ Shu javobni bekor qilish»; a table answer is never material; the per-line loop and ⏭ are gone. «➕ Shu
so‘rovga qo‘shish» (`ca:`/`cg:`/`cf:`, a reply to the AI answer, the offer on a forward or file within 7 days) →
an ADD collection → `calc.amend-save` → ONE writer `amendRequest` (wms/calc/amend.ts) with four outcomes in
`calc_amendments`: open (`handsoff_rev = rev`, no ✅) writes through `saveTable` and re-queues the pass,
started/closed → the job's thread as text, waiting → stored and written at the pass's settle, noted → the card and
the VED; never a price, rate, zone, certificate or existing code; a returned request's ➕ = a seeded NEW
collection. 2.8 b: `lawAsksOf` over `lineNeeds` (every pinned unit, 1.14 a), the ❓ block by seq; `handsoff_rev`
moves inside every machine save (`advanceHandsOffInTx`; `handsoff-writers` allows two writers); a pass owed is a
TICKET (`ai_pass_rev/_at/_job` — busy = its pg-boss job alive, a 60 s send window); the re-run he started goes past
his mute via `direct`. The VED's four doors and (lmp-1) the desktop `saveTable` take `sawRev` and refuse
`amended_since` on an APPLIED addition newer than the screen; «Готово» locks the row first (READ COMMITTED,
measured: the bare UPDATE closed, lock-then-UPDATE refused), the fold presses with `foldRev`, the page
`min(row.rev, workspace.rev)`. Built as kernel K + P1-P6 in worktrees (each reviewed twice: 120 findings, 101
fixed), cherry-picked P1 → P2 → P3 → P5 → P4 → P6 (30 seams in the merge ledger, none visible to a package); the
weekly limit stopped the merge after P5 on 10-28 and it resumed IN PLACE on 11-03, merged main 901c280, then a
four-lens review: 30 verified, 28 fixed — the headline (dur-1) an add door opened by a reply marking the reply
taken before its answer, so a restart lost it in silence. Ratchet unchanged (142 known). Then the FIXES were reviewed before production (#1581: three lenses and
§17.6's drills, 34 confirmed, 27 fixed in 408a7d7, 7 rejected in writing): the blocker was PF-4's own name search,
O(n²) on the one process (4.5-17 s a render at 500-1000 rows → `NAME_ROWS_TRIED`), its twin in `addReading`
(DRILL-1, 12-16 s → ms), the add door's resume ignoring its own refusal (FR-1), and a seeded table that never drew
the stale brutto COMP-4 computed (FR-4 — its test read `tableContext()`, not the table). An independent check then
found one fix that regressed (CHK-1, W-9's digits taught «Paket 100 dona qora 30 dona», refused «repeated»): a
number with its unit word leaves the run, and `parseTableAnswer` is the ARBITER of every taught name example —
reading with the caller's fold, once per render (`readTable(…, nameOf)`, `FOLDED_ROWS`; its own fold per candidate
was PERF-1, 0.4-1.2 s a render). The
drills measured the worst collection at 0.72 MiB / UPSERT 28 ms max (beyond every cap 2.58 MiB / 98 ms) — inside
the 2 s confirm and the stop's 1 s flush; the process drills on a running stack were NOT run. Gates:
at 14355e4 unit 9295 + integration 3559 tests green, build 0; at 947987b the whole CI order, vitest 12851 tests and Playwright 488 passed, 1 skipped. OWED to him: 1.21-1.26 (spec §20.4, CHANGELOG 2026-11-03).

**Round — uch band (2026-10-27; DECISIONS #1469-#1478, numbered past PR #127's #1455-#1468; migration
0136 `lead_client_many` — ledger must reach 137; spec `docs/UCH-BAND.md`).** His three items after the 136
deploy, answers «3b / 4 a / 5 a / 6 a / 7 b» (Q1-Q2 ⭐). Judged by five lenses before code (83 objections, 0
refuted). (1) The card's price links to its calculation through ONE home, `calcWorkspaceHref` (ved.docs only,
fenced), and only when the card's number IS the writer's (`quoteWriterFor`/`writerWroteCard`). (2) A coded
request from the bot or a chat is a NEW card written with its note in ONE commit (`landCodedRequest`;
`cardOfNote` = the retry; the round-111 shell taken over once); a colleague's client (a sender with `crm.leads`,
Q3 b) is a LEAD in the sender's funnel, unbound, the client in the side table `lead_about_client` (#1381);
neither phone joiner joins it. 0136 drops `leads_client_unique`; «Yutildi» onto a code with a lead opens a new
deal; a won lead's jobs split by SALE (`calc/win-split.ts`: chain + «outranked» edges in
`answerFloorStandsSql`'s own terms — without the second a dead Готово answer STANDS again on its new deal,
measured) in ONE transaction (requests → lead FOR UPDATE, re-read, `changed`; per-opening token → uuidv5 deal
ids; `rekeyLeadCalcJobsTx` by anchor; the won stage inside). `upsale_paid` keeps a paid prixod on its deal;
`lead_closed` refuses a job on a won lead. (3) One-line tarkib (`MIN_LINES` 1, readers' own `MIN_STORED_LINES`),
the vouch term (`tarkibVouchesSql`), `tnved_would_vanish`, «шт» on Packing (rasmlar), the packing list and the
agent file. Stated, not built: #1476 (Q8 — a truck price over two deals of one client — asked; answered «c»,
built in the next round). Deploy MUST rebuild tg-listen (`inboundMatch` changed).

**Round — Q8 «c», a two-deal truck's price (2026-10-28; DECISIONS #1512-#1516 — renumbered from #1491-#1495 on
the merge, the TWENTY-FIFTH collision: #131's road plan and Sakkiz R2 took #1479-#1511 first; NO migration, ledger 138).** His «javobim C» («logist o'zi tanlaydi»). When two or more of a client's OWN deals
ride one truck, the person setting the truck price CHOOSES the deal; one deal is derived (R3a), one deal beside
deal-less cargo stays null, «bitimsiz» only for a deal-less part. ONE pure rule `finance/truck-deal.ts`
(`dealCandidatesOf` / `truckDealDecision` / `shownDealChoice` / `unpricedDealsOf`, `ownDealOf` for every pricing
reader) over ONE query `dealCandidateRows` (batches/lots.ts, the money riders) read by the price door on the pool
AND inside its transaction (`cargoAboard(…, tx)`), the «Narx» tab and the client ledger; the choice is required at
every door (`deal_choice_required`), the form posts the key it drew (`dealsSeen` → `deals_changed`), «bitimsiz» is
read before any uuid lookup, audit `dealVia`. One confirmation per press on such a truck, and on any further price
for a client priced here; «Bu mashinadagi narxlar»; the deal card's `otherDealPrices` (trucks from the riders).
Review found a deferral paying the OTHER deal's cartons (KPI on unpaid cargo) — `settleChargesFully` +
`paidCargo` now let a deferral pay its own deal's cartons only. Stated: moveCharge keeps its own deal, a re-file
never moves a price's deal, one client's prices on one truck are paid together, the logist lacks `finance.manage`
(asked). e2e `m9zzzg-narx-bitim`. CI caught `upsale-fifo-wire` naming the FIFO walk's callers by the old name
(fixed, both names count); the round's own screenshots caught three display seams (fixed, pinned).

**Round — narx taklifi PDF bilan (2026-10-27; DECISIONS #1479-#1480; NO migration, ledger 137).** His
«narx taklifi text bolib sotuvchi telegramiga kelyabti pdf ham birga kelsin … shu telegramni ozini jonatish
imkoni uchun»: the seller's `CalcOffer` row carries `offerId` (`recordOffer` + `releaseOffer`), and the drain's
`deliverWithSheet` builds the sheet at send time (dynamic import of `wms/calc/offer-sheet-file.ts`, the ONE
assembler the by-id PDF route uses too) and sends `sendDocument` with the offer text as the CAPTION — one
message, one forward. A 400 about the file sends the words alone; a 429 pauses; a caption over 1024 goes text
first, sheet in reply. Pinned by `offer-sheet-telegram.integration.test.ts` (6 red proofs). His two other items
of that message were ASKED, not built: plan cargo still on the road to the origin warehouse (questions on what
counts as «yo'lda», approval before arrival, the short-load case), and «files do not download on the phone» —
measured green in a phone-shaped Chromium with the service worker (#1480), so the device/browser is asked.

**Round — yuklab olish havolasi (2026-10-27; DECISIONS #1481-#1482; NO migration).** His answer «2 download
unsuccessful … 3 c»: the system opened from a Telegram «↗️ Ochish» runs in Telegram's in-app browser, which
hands a file's address to the phone's download manager — no cookie, every file route 401/403. A file press now
asks `POST /api/dl` (cookie, JSON only) for a 10-minute signed link (`platform/auth/download-link.ts`, HMAC of
a key derived from `SESSION_SECRET`; none, short, or a value the repo publishes = no links, plain address as
before) and follows it; `GET /api/dl/<token>` asks the REAL file route on 127.0.0.1 as the link's person
(delegated-user header + the process's internal key, honoured only together in `getSessionUser`, `canLogIn`
re-asked) — no door re-implemented. One capture-phase listener (`components/download-links.tsx`) in the
protected layout; desktop new-tab links under a mouse stay native; the print sheet's no-share fallback asks
`signedDownloadUrl`; the SW never caches `/api/dl/`. Pinned by `download-link.test.ts`,
`download-link-session.integration.test.ts`, e2e `m9zzzg-yuklab-olish` (5 red proofs). The server's
`SESSION_SECRET` must be a real random value (CHANGELOG gives the check).

**Round — yo'ldagi yuk (2026-10-27; DECISIONS #1483-#1490; migration 0137 `plan_road` — ledger must reach
138; spec `docs/YOLDAGI-YUK.md`).** His «horgos planda yoldagi yuklarni ham qoshish degan check bolsin»,
answers 1a 2a 3a 4a 5a. Designed, judged by four lenses BEFORE code (34 objections, 5 blockers — v2 absorbed
them), built, reviewed as built. `plan_line_road` (part / owed / missed) + `plan_road_claims`, ONE writer
`wms/planning/road.ts` (fenced by `road-wire.test.ts`). A pending plan reserves nothing on the road either;
the approval owes what the shelf lacks, refuses an owed part the road cannot give, under `roadLock(W)` (the
approval first, the landing hook last — #1484). The landing reserves owed cartons onto the truck in its own
tx at every landing door (never `count_over`); a carton a truck already landed is never landed again by it
(the stale-scan blocker, a general fix). The count door and the phone claim free cartons of an owed lot;
`road_not_landed` names the inbound truck; the sync lands before it loads. «Yuklash tugadi»/cancel move owed
into MISSED (never erased — the count door's number stays the shelf part); depart refuses `road_owed_open`;
the presser, Telegram and the register's ⤵️ say what did not come; a claimed carton given back «tayyor»
re-arms its arrival notice. The verdict is a claim (two presses = one truck). Readers: the editor's box
(`roadOn`, `roadStock` merged into one `lots`, ✓ = shelf, 🚚 = road, resubmit reopens ticked), the plan view,
the loading snapshot (`roadOwed`, `roadCodes`), board/batch card, the agent sheet's «В пути» block, the annul
refusal. `RoadOn` is a branded REQUIRED argument minted only by the probe. 13 integration + 13 unit + 5 e2e,
14 red proofs. **Reviewed as built** (#1491-#1497, four lenses, 9 findings, all fixed — spec §11 binds): a claim
never takes the truck's own plan cargo (`claimableForSql` — a removed carton was claimed twice and the road's own
cartons landed free), takes `min(owed, k)` at the line's lock, «already landed here» is three facts (shelf / this
truck not sent back — `notSentBackSql`, shared with the count ledger, which fixed over → undo → over on EVERY
server / reserved onto a truck leaving here), the agent sheet's «Не пришло» block, the snapshot's
`roadShelf`/`roadInbound` judged on the phone by `roadScanVerdict`, the editor's untick clamping against the
answer and naming picks it cannot show. **Then the FIXES were reviewed** (#1498-#1502, 10 of 11 upheld): my
#1495 refused the Horgos cross-dock's own cartons from a snapshot older than the landing — online the server
decides, offline only this phone's own landing goes in (`roadScanVerdict(…, {online, queuedUnloads})`); the
onward truck on the ROAD is «already here» too; the hook locks lines in line order; the untick names its
origin (`untickFor`); three tests that held with their gate deleted were re-anchored, and the editor's routes
are held at the CONTEXT (the service worker answers `/api/*`, `page.route` never sees it).

**Round — AI sotuvchi, phase 1 (2026-10-24 → 10-29; DECISIONS #1517-#1543 — renumbered from #1463-#1487 on the merge,
the TWENTY-SIXTH collision: main took #1455-#1516, 0136 `lead_client_many` and 0137 `plan_road` first, and its 0136
carried this branch's own `when`; migration 0138 `ai_sotuvchi`, `when` …117 — ledger must reach 139; spec
`docs/AI-SOTUVCHI.md` §17 + §17.14).** His «Telegram businessdagi bot emas mening shaxsiy account seansimdan
ishlatsin ai va ban havfini minimum qilsin». SHADOW only: the listener (`scripts/tg-listen.ts`, the one process that
holds his session) enqueues `agent.inbound`; the app's worker drafts (`wms/agent/run.ts`, a closed toolset, THIS chat
only); the card reaches the staff bot (`ag:` callbacks, digest on ✅) and `/suhbatlar/ai`; `decideDraft` (holder only)
writes «approved» + an `agent_outbox` row in one tx; the listener's agent pump sends it verify → read → typing → send
on the row's own clock (`send-step.ts` pure, `outbox-store.ts`, `gramjs-adapter.ts`). `tg_outbox` and the human path are
untouched; no existing table gains a column; `agentTablesReady()` guards every new read. THE RULES WITH ONE HOME: the
number policy (`numbers.ts`/`digits.ts`/`policy.ts` — figures by kind AND origin `tool|kb|customer`, money named
anywhere, six locales, every block removes ✅); the account guard (`crm/account-guard.ts` — a restriction pauses the
ACCOUNT, human sends too; only send methods move `flood_until`; «Tekshirdim» clears; `sendContextFor` carries the hold to
every composer); the identity fence (`context.ts chatIdentity` — a hand-made bind serves no cargo/balance/client facts
until the chat proves its phone); the fuses (`limits.ts AGENT_LIMITS`). His §17.14: truck minimum 1 m³ OR 100 kg; avia
kg × `agent_config.avia_usd_per_kg` (17), 1 kg, no ceiling, 2-5 days; rail → him; certificate never asked; «from
China» = priced from our warehouses + both sentences enforced; 💵 = his figure to the customer only, nothing on the card
(6 b). Built as a kernel + packages in worktrees, reviewed as built five times (send/leak/regression lenses, two fix
workflows with two skeptics per package, a final six-lens review). FOUND BY ITS OWN TESTS: a v7 id's HEAD is its clock
(an echo card bound by `id.slice(0, 8)` confirmed a later code — use the tail); `jsonb` reorders keys (a digest over
stored actions failed every first ✅ — canonical JSON). TRAPS AGAIN: an agent overwrote a shared scratchpad helper
(name helpers by owner); `cmd ; git commit` committed a lint error. DEPLOY: rebuild tg-listen; seed the knowledge
(`scripts/agent-seed-kb.ts` through `migrate`); on the page pick the owner, press the session confirm, then `/agent on`.
NOT verifiable here: every gramjs call against a real account — watch the first day in the tg-listen logs.
**The final review's 34 (#1530) and his fourth set (#1531-#1533):** the seed carries his three China warehouses
verbatim (Ivu, Guanchjou/Foshan, Xorgos — no Qashqar; the GS reminder inside each fact; a newer seed version
retires the untouched older one); an Uzbek/Russian reply quoting a Chinese address read as Chinese and was refused
`wrong_script` until the script was measured without the Han a fact the run read holds (`withoutQuotedHan`,
`memory.quotableHan`) — found by MEASURING a real address reply, no test had one. Avia (his «2»): K32's warehouse
sentences are withdrawn for the flight, `withAviaRule` asks HIM «Avia: N kg, qayerdan: …», and an avia-only reply
stating a Chinese mobile or street address is refused `avia_address`. Telegram's 777000 is never kept by any door
(`isTelegramServicePeer`); the send step asks `bindMoved` like the ✅.
**Then that delta was reviewed (#1534-#1535)**, each finding reproduced as a failing test first: `avia_address` is
anchored on HIS warehouses (`warehouseAddressTexts` — the `china_address_` seed key an edit keeps — read in
`policyFor`; their phones and five-character street pieces), not on «Chinese with 市 in it», which refused
«从哪个城市发货»; the follow-up «manzil?» one burst after an avia quote ran no tool and went out with the Yiwu address
(`askedModeOf` now drives `aviaOnly` and the card's question); a refused truck estimate is still a truck chat; the
model's question stands only when it names the flight AND the address (`/air/` matched «chair»); a Chinese reply is
measured whole, and a numeral inside a quoted stretch of ≥3 characters is the fact's («金亿»). Two sentences said more
than he did: «avia cargo does not go to these warehouses» (he said only that he gives the address) and «Narx
omborlarimizdan» served into avia chats (it is the truck's: «Avto (mashina) narxi»). And a client called «Aka» made
every «aka» in his style a customer's name — `isAddressWord` (#1534), found by the full run on a fresh database.
777000 rows written BEFORE the fix (#1536): the three tray doors that make a chat a card's refuse `service_chat`, the
tray and the stranger cards never list it, and `scripts/tg-service-chat-cleanup.ts` (through `migrate`, dry run then
`--apply`, counts only) excludes and purges what stands — a deploy step.
**Reviewed again (#1537, R1-R9)**: the chat's road is what WE quoted, never the customer's words («Tikuv mashinasi»
named the truck in the goods, a flight quoted by us left the guard off, «air fryer» and a refused avia turned it on):
`chatRoadOf` = this run's tools → the burst's own choice, refusals read per statement → our newest priced line or
`lastQuoteFor` (the newest APPROVED draft of the week whose stored memory names a road; `memoryFor` writes
`quotedRoad`/`quotedAir`). `withAviaGuard` runs after the policy on both run paths (fenced), so a held draft always
asks him; the card names where the cargo STARTS. Anchors are the facts' own Chinese pieces with the admin chain cut,
pieces two facts or the GS reminder share dropped, generic forwarder words filtered, plus phones and house numbers
beside a street word in any script; an owner-added warehouse fact counts by what it says (`isReceivingAddressFact`),
a fact naming the flight does not. Bare «air» is no road any more. 24 red proofs; two fixtures stayed green first.
**And reviewed a third time (#1538)**: road-shaped WORDS still decided — the goods («Tikuv mashinalari»), a bare
«kargo» (the company — it also ended the rail rule), negations anywhere in the clause, our quote's last statement —
and the approved quote's own echo always outranked its stored road (`at` = createdAt, the send is later). Now
`roadChoiceIn` (numbers.ts) reads only a road CHOSEN, refusals attached to the road word; `pricedRoadOf` reads our
priced line at its money figures; `chatRoadOf` = tools, then the NEWEST evidence, the echo recognised by
`LastQuote.text` (the outbox body). The card's cargo is the new shipment; arrival questions and given addresses ask
nothing. Anchors: `GENERIC_CHARS` = what every Chinese address is made of, 4-char pieces only of a street, shared
street pieces kept (a warehouse typed twice no longer cancels itself), house numbers only before 号/栋 and only beside a
street word, a flight fact = chooses the flight alone or names an airport. 22 red proofs.
**A fourth look (#1539)** and **a fifth (#1540)** — each reviewed the previous one's own fixes, and each found most of
its defects IN them. The design answer to a word list that will always miss a phrasing is the WARNING `avia_maybe`
(policy.ts): the flight was spoken of (`aviaSpokenOf` in run.ts — the customer's lines, our PRICED lines, the quote he
approved, this reply), the rule did not decide it is the chat's road, and the reply states our China address → ✅
stays, the card asks him to look; NOTHING said later settles it (#1541). Echo by identity
(`LastQuote.tgMessageId`, `edited`; compared in `chatForm`). The rules that cost a review each: a refusal is a WHOLE
word and never a question («Avia bilan ketmaydimi?» asks for the flight — `statementsOf` keeps each statement's «?»),
a concession or double negation chooses (`CHOSEN_ANYWAY`); the address rule is NOT gated on rail, and `railAsked`
reads statements with `railRefusedIn`; our priced line is read by its clause's choice, then its opening road word
(`LABEL`), never a goods word; «kargo orqali» is the company; Tashkent is another leg only as the pickup; a flight
fact must DECLARE itself one and name no truck. 31 + 32 red proofs.
**A sixth (#1541)** hunted only for the SILENT leak — a chat where the flight is plain and the address goes out with
neither the block nor the look — and found sixteen: words the lists lacked (Uzbek Cyrillic, «на самолёте», «авиой»,
«Aviya», 走飞机 / 航班, Persian «با هواپیما», «with plane»), our line pricing the flight in the NEXT sentence or offering it
with no price or under «Air:», and #1540's own «a truck chosen settles it» — the truck word was a leg to our warehouse,
the delivery in Andijan, a past shipment, a refusal missed («фура не успеет») or the goods. The settling is GONE
(`aviaSpokenOf`: once spoken, always looked at; `ourLineOffersAir`), `PROHIBITS` is the one «what the flight does not
carry» sentence, the air words are one vocabulary (`AIR_CORE`/`AIR_TAIL_CHOICE`/`AIR_SCRIPTS`) for both readers. 13 red
proofs. The trade, stated: a chat the customer really moved to the truck now costs him one glance.
**The merge (#1542)**: main's landing THROWS a queue refusal before it writes anything, so `landCalc` catches
`CalcError` (K26 words, the claim released), and the agent's `lead` input asks `leadTakesJobs` before the note —
the two seams a running test and a review of the merge found. The AI-VED estimate rides main's `runPrefillJob`,
only when the run spoke, best-effort. And the merged bundle outgrew V8's ~2 GB default: `next build` died here at
~2,000 MB and passes at the Dockerfile's 3,072, so CI's build step carries the same `NODE_OPTIONS` (#1543, fenced in
`build-typecheck.test.ts`).

**Hotfix — «AI habarni ko'rmayapti» (2026-10-29; DECISIONS #1544; NO migration, 139 stands).** Live day one: a
client in the book wrote to his NEW client-only number (+998902405077, two private dialogs) and nothing happened
anywhere. gramjs builds a private text from `UpdateShortMessage` (sender by id alone) and `getChat()` answers from
an empty in-memory cache, short-circuiting its own dialog walk — the line became `not_private`, silently.
`crm/listen-trace.ts` `chatOfMessage` (cache → ONE shared, paced, deadlined dialogs page via `sharedWarmer` → cache
again → `getEntity`; a cached peer that failed is never escalated, NEVER gramjs's per-message walk) is the live
handler's door, run INSIDE the sender's `serialised` queue (keyed on the bare user id) so a slow lookup cannot be
overtaken, with 777000 still checked when unresolved; `passedLine` names the REASON an inbound live line was not
kept, on the AGENT's account only, never the chat. Catch-up warms through the same warmer and counts unopenable
chats in one line (an old number's chats must NOT hold `caughtUp`, or every ✅ is refused for ever). DIAGNOSIS LESSON: the first SQL to ask on «the AI saw
nothing» is which number is listened (`tinglayapman: … · <phone> · …` heads every start) — his 777000 line read
«AI o'chirilmadi» and steered everybody toward «it saw the message». The rest of that diagnosis (the stranger
card's window on the rule's birth, the week walk dropping strangers with no tray row, Business auto-replies read
as his own, refusals invisible on /suhbatlar/ai, the supervisor's serial start, a dead notification row reused
for a card) is owed as the next round; his number should be switched to «Ish raqami».

**Round — narx jadvali + partiya raqami (2026-11-09; DECISIONS #1582-#1592; NO migration, ledger 140; spec
`docs/NARX-VA-RAQAM.md`).** His two reports, answered «1a 2a 3a 4a 5a 6a 7a 8a». (1) A client with 10-15 deals on one
truck: when `DealCandidates.ambiguous`, the «Narx» tab draws `PricingTable` (one row per own deal + «Bitimsiz», one date,
one currency, one Saqlash; blanks write nothing, 3a). ONE write body shared with `addTransaction`'s truck branch:
`prepareTruckCharges` (pool) + `writeTruckCharges` (owns its tx: lockOwnersTx → `lockTruckForPriceTx` → cargoAboard(tx) →
`truckDealParts` again → `pricesSeen` + `cardSeen` re-read → N inserts → one FX residue → audit `dealVia`/`parts`). The
pre-fill is pure (`prefillFor(facts, currency)`, quote sight only — the VED gets no money), the deal's quote × the truck's
EXACT share on the upsale's basis (`expectedPartFor`, no whole-quote fallback, rounded UP to the cent); the 5 % check, the
deal block and the totals use the SAME basis (`expectedHereFor`). «Already priced here» = ONE `pricedHereReading(candidates,
prices, zeroed)` (byDeal / none = audit `dealVia:'none'` / whole), and a compensation-ZEROED truck charge stands
(`batchZeroedCharges`, the clause in `finance/standing-price-sql.ts`, kept out of `pricesSeen`); the correction doors carry
`dealVia:'none'`. **TRAP (#1585): `FOR SHARE OF b` over a JOIN loses the row** — after a wait EvalPlanQual re-fetches `b`
and re-uses the OLD joined row, the join fails and 0 rows come back; lock the row ALONE, then read the joined facts.
(2) `cancelBatch` → after its commit → `releaseNumberAfterCancel` walks the counter down (rename.ts stays `batches.code`'s one
writer; counter FOR UPDATE → name locks → row → CAS; audit `after {code, released:true, number}` and NEVER a `reason`, or the
former-name predicate burns the number); kept reasons `NUMBER_KEPT`, shown on the cancelled card (`batch-number-state`) and
answered by the bot; the holder of N (#1592): the wearer — unless a cancelled never-departed wearer not born with it, which yields to the live-or-departed minter — else the ROAD carrier, else the newest minter, else the newest rename-away row; «at the agent» is asked of the NUMBER (any truck that ever wore the string, `everTickedSql`) by the walk, the card, the dry run AND the mint (`numberEverAtAgent` in `nextBatchCode`). `scripts/batch-raqam.ts`
through `migrate`: dry run, then `--apply` (7a). `changeDestBeforeDeparture` (reroute.ts, ONE `writeDestTx` with the road
reroute, its own audit key `destBeforeDeparture`) on the Mashina tab; the quick batch asks in-page, every e2e through
`tests/e2e/quick-batch.ts` `createQuickBatch`. Stated: a plate-named cancelled truck keeps the plate as its NAME (C3).

**Round — Horgos and Yallama hold the truck (2026-11-08; DECISIONS #1593-#1598 — renumbered from #1582-#1587 on the merge, the TWENTY-EIGHTH collision: «narx jadvali» took #1582-#1592 first; migration 0140
`truck_queue_alerts` — ledger must reach 141; spec `docs/XORGOS-NAVBAT.md`, §5 binding).** His «horgosdan
jo‘nagan mashinalar … joyi aniq emas» (a departure-only HOR truck's spent walk had `zoneOfRoute` of a
five-zone road), then what he meant: answers 1a 2a 3a 4a 5a, code HOR. A **held queue** = a stationary leg
with a typed-queue `post` (`isHeldQueue`; Horgos + Yallama, the Kashgar road untouched): `placeTruck` walks to
the first one at or after the anchor's leg and STOPS until a pin or a fix past the post. The wait is the
panel's (`givenWait`, shifted from the typing, never `withLead`-stretched), no date past it, `overdue` a day
after (`QUEUE_LATE_HOURS`). The walk never dates an entry across a held queue; the phone that saw the arrival
does (`queueSinceFor`, devices.ts, `HELD_QUEUE_RADIUS_DEG` 0.15°). `TruckPlace/TruckRow/TruckMarker.queue`
carry it to the words (5a, «kiritilgan» only when typed), the map label («⏳2», `truck-label.ts`) and the
cabinet (`arriveBy` '9999' once over). `alertLateQueues` (queue-alert.ts, office hours): ONE message per sweep
to `plans.manage`, claim per (truck, post) re-armed only by a wait begun after the warning; `TruckQueueLate`
in `alerts`. Judged by five lenses before code (two blockers), then reviewed as built twice (#1596-#1598): on that
road a pin is never pressed off — a re-press of «Horgosda turibdi» re-stamps it (the restart), «Qozog‘istonda» /
«O‘zbekistonda» only when the truck reads BEHIND the pin (`placedBehindPin`); the listing names the press per
queue; a premature pin's Horgos entry is the departure's walk. DEPLOY: every unpressed HOR truck already past
Horgos snaps back «late» — the logists get one list at 08:00 and press.

**Round — Ikki eshik (2026-11-09; DECISIONS #1599-#1609 — renumbered from #1593-#1603 on the merge, the TWENTY-NINTH collision: #137 took #1593-#1598 and 0140 first; migration 0141
`intake_door` — ledger must reach 142; spec `docs/IKKI-ESHIK.md`).** His report the day after R3 reached
production («har bir fayl uchun sorayabti … AI rastamojkada … tasdiqni bosganda ai hsoblab berishi kerak.
oddiy hsoblatishdan … ved hodimiga tushsin ai bergan komentariya bilan birga»), answered «sen aytgandek
bolsin» (1a-6a). Both bot doors were ONE collector; now the door is a fact of the request
(`calc_requests.intake_door`, NOT on the drizzle table — read only through `calc/intake-door.ts`, fenced;
REQUIRED on `CalcRequestInput`; card/thread/agent pass null; **NULL = today's behaviour on every reader**,
only 'plain' silences, only 'ai' passes a mute). Shared: no question per file (`parseGoods` classifies by
COLUMNS — `shape`/`weightKind`/`grossKg`, `PER_PACKAGE_COUNT`, `composedHeader` for merged sub-headers;
`file-goods.ts` compares row by row through a bounded memo — the O(n²) first cut was 7-22 s on the one app
process; decisions in `IntakeState.fileNotes`/`fileTotals`; `migrateIntakeState` resolves rows open at
deploy; retired callbacks stay parsed); units once at `invoiceFacts`; ONE «Qabul qilindi» prompt, a pure
function of durable state, kept last through `kept-last.ts` (the ONE «always the last message» rule — the
prompt, a burst's offer, the pause line); a file's own message only for a refusal (`refusalOf`). Plain:
a summary with no asks (ℹ️ «↳ kg yo‘q — VED xodimi so‘raydi»), typed text judged per segment
(`plainVerdict`; a row's figure never becomes the shipment's weight), the pass SILENT (`sayOnce` silent
mode, muted «oddiy eshik» claim rows) and a MONEY-FREE «🤖 AI izohi (VED uchun)» on the lenta. AI: the
reading codes the rows (`codeRows`: row → memory → book → model, one function with the INSERT;
`known_codes` by index; `AI_CODE_NOTE` «(AI taklifi)»), ONE table with no echo message (the result is its
last block, ↩️ on its keyboard, 👍 only when all written), «Tasdiqlash» → the pass answers and asks
NOTHING (`noAsk` tails), past the mute (`directPass`). «AI available» = `aiCalcStanding`/`aiCalcAvailable`
(ai-cost.ts), never restated. Bursts: a durable `telegram_chat_waits` kind 'burst' (≤ 20 parts, 2 min),
ONE offer kept last acting on the whole burst; beside a parked collection the pause line is its one
message and `c:resume_take` takes its parts through the per-part fence. The bot's stop gives kept-last
draws their own 1.5 s (`STOP_DRAWS_MS`) before the durable flushes. Built as kernel K + K2 and four
packages in two pairs, each reviewed by two lenses (73 findings); the merged tree reviewed as built by
five lenses + a critic (27 confirmed, 6 blockers, all fixed), then the fixes reviewed (#1608). The corpus
ratchet is 104 known (38 left it). DEPLOY: ledger 142 (#137's 0140 rides with it if not yet on the server), rebuild tg-listen, `/api/version` today; the first real «🧮» and «🤖» after the deploy are
the proof (no Telegram here).

**Round — «✅ Yuborish chiqmadi» (2026-10-29 evening, merged 2026-11-10; DECISIONS #1610-#1620; migration 0142 `chat_rule_bound_via` (minted as 0139), ledger must reach 143; renumbered from #1571-#1581 and 0139 on the merge, the THIRTIETH collision — main's Sakkiz R3, narx jadvali, Horgos and Ikki eshik took #1571-#1609 and 0139-0141 first).** His
«oddiygina assalom aleykum deb yozgan klientga yuborish button chiqazmadi», answers «A» (soften only the refusals an
ordinary opener meets, keep every dangerous one) and «1 a» (a hidden number on a work number is a customer). Four
packages in worktrees on one base, each reviewed by two lenses and fixed, cherry-picked, then the merged delta
reviewed again. POLICY (#1610): list markers are dropped from figures (in-order runs of ≥2, one style, never a
currency item, never after a price/unit word) and the prompt asks for «•»; `questions` is a WARNING; word numerals
block beside their unit only; G1 keeps its own definite-duration list (G2 still reads «bir necha kunda»); an asking
«?» is no dispatch promise; `normalizeDigits` folds ʼ ` ´ ′ ʹ; the prompt's own figures are company-rule sources WITH
unit and road (a figure naming no road is the truck's); a kb address number vouches for a plain figure only;
«hisoblash bepul» and «оплата … перед получением» are narrow exemptions. Probe ANY change there with
`tests/unit/agent-policy-first-reply.test.ts` both ways. CARD (#1611): «✏️ O‘zgartirish», the remedy line, reasons in
words, `cardDrawsSend` the one ✅ rule (bot AND page), ✅ on an editing draft without own text sends the machine
text, `redraftNewest`, a dead ✏️ wait falls through, the inline ✅ under his own text, `fitCard` stages,
`memory_missing`, ✋ (his Telegram reply, its own time) vs 🙋 (`HUMAN_TAKEOVER_HOURS`), the late-card note; the bot's
copies of a draft's words are recorded on its row and blanked by the purge. LISTENER (#1612): `workModeSwitch`
(30 s, shared read, fresh read for a line about to be stored), the start line names the mode, the web tray's
holder press queues the pull, `[agent] inbound` carries origin/lag, the gap/retry passes skip a waiting job, lookup
deadline = gramjs flood threshold + 15 s. HIDDEN NUMBER (#1613): `no_phone` on a work account → `open_lead` through
ONE door `phonelessLeadForChat` (the rule row is the fence; the listener's own binding is marked by 0142's
`bound_via = 'work_account'` — SQL-only, read through `to_jsonb(row)` (`boundViaSql`), because round 113's website
rule has the same shape with no `decided_by` either — and YIELDS to a person, the book and a closed lead, never to
the switch: the switch governs NEW strangers only, and a chat the work number bound stays on its open lead by its
RULE — never by its rows, a visible number it kept by the number is the tray's question again (#1615, #1616);
«🚫 Shaxsiy» on a chat no person answered also deletes its lines when all are a lead's, `storedOnLeadsOnly`;
a closed lead's binding retires on an INBOUND line only, `settlePassedChat`); `isTelegramOfficialPeer` fences Telegram's own accounts, `officialPeerSql`
is its twin for the tray and the «📵» sweep. STATED: a hidden-number colleague becomes a lead; a hidden-number stranger's lines written while the
listener was down are not fetched. LAST CHECK (#1619-#1620): two corpora measured both ways (62 ordinary first
replies, 303 dangerous) — keep them green on ANY policy change; G10's same-text fuse only WARNS on a short reply
with no figure/phone/link; `listedCount` sources a count the reply enumerates; the stopping rule and the open
phrasings are in #1619. Writing his usage guide (#1621) found and fixed three more: the page's «📌 Umumiy qoida» never saved (it now draws the arm's token, `WebDraft.kbArmToken`), «Bu chatni olmang» promised the old messages stay, and the restriction alarm named «Tekshirdim»; `m8-crm.desktop` waits for the move action before its reload. Deploy MUST rebuild tg-listen.

**Round — «kontekst 100» and the road to an autonomous sales manager (2026-11-10; DECISIONS #1622-#1627; NO
migration, ledger 143; spec `docs/AI-SOTUVCHI.md` §18).** His «30 ta emas 100 tagacha … 80foiz … ishonchi bolsa
javobni yozish huquqini ber … toliq avtanom sotuv manageriga aylantiramiz shuni arxetekturangga yozib ol». Mapped and
designed by a workflow (consumers · cost · plumbing → three designs → a judge) before code. **TWO WINDOWS**:
`chatMessages` reads 100 rows, pure `chatWindows` cuts `history` (≤ 100 / 24 000, what the MODEL reads, refs over
it) and `recent` (≤ 30 / 8 000 by the OLD rule exactly, its tail, the same objects) — `ctx.messages` stays `recent`,
so every rule (measures, sources, road/rail/avia guards, checklist, burst, card) keeps the window #1619 measured;
only `chatBlock` (older part under `OLDER_CHAT_HEADING`, year when it differs) and the citations read `history` —
and no code guard reads the older part, so its heading and rule 1 name the old road, section and goods as not the
current request (review #1627); the VED's note dates every cited line.
Raising the constants alone would have moved the policy both ways with no test able to see it. The human pause is a
direct query on the chat that skips AI sends and the account's Business robot (`auto_sent`) (#1623, #1627), and the opening chat block is a cache breakpoint (`cache: true`
on a text `ModelBlock`, #1624). **«80 %»**: the model's `confidence` is defined («o'zgartirmay yuborish ehtimoli»)
and stored as given or NULL (`confidenceOf`); `calibration.ts` + `scripts/agent-calibration.ts` (read-only) give the
one-sided 95 % Wilson lower bound of `agentStats`' own unchanged rate per category over the clean drafts at ≥ 0.80 —
proven = ≥ 50 decided and ≥ 0.80 (45/50). **Auto-send is DESIGNED (§18.3), not built**: a machine press of the same
✅ as a layer over shadow (never a new mode — `toConfig` maps any other mode to 'off'), a blind 1-in-5 holdback, a
2-minute ⏸, step-downs; it waits on his six answers (§18.7) and on the record. Any change to `context.ts` /
`prompt.ts` must keep `recent` exactly the old window — `tests/unit/agent-context-window.test.ts` holds the old loop
verbatim as its oracle.

**Hotfix — haydovchi ilovasi «HTTP 400» (2026-11-10; DECISIONS #1629 — renumbered from #1622 on the merge, the THIRTY-FIRST collision: main's «kontekst 100» took #1622-#1628 first; NO migration, ledger 143).** His «faqat
boshida joylashuvini jonatyabti keyin uzilib qolyabti». The app's queue is sent OLDEST FIRST and deleted only on a
2xx, so a batch the server refused for ONE fix (a GPS speed spike over 400 km/h, a cell guess over 100 km) jammed the
trip's tracking for good. `/api/track/positions` now says 400 only about a body that is not a batch (logged
`[track] 400 …`); every fix is read by `readPosition` (tracking/devices.ts): no place or time → dropped alone; a bad
speed → cleared; a bad accuracy → the COARSEST (`POSITION_BOUNDS.accuracyM`), **never null — a null accuracy reads as
a GOOD fix everywhere** (`COARSE_FIX_M`'s `IS NULL OR`). Answer `{accepted, dropped}`, always 2xx; nothing readable
leaves `last_seen_at` alone. No APK needed — jammed queues flush on the next cycle. The `[track] device …` log line
names the cause on his server. Owed to an app release: accuracy ≥ 9 999 m is sent as «none».

**Round — Fayl o‘qish (2026-11-10 → 11-11; DECISIONS #1630-#1641; NO migration, ledger 143; spec
`docs/FAYL-OQISH.md`).** His «ai rastamojkaga malumotlar bergandan kegin ham tovar nomi topilmadi … fillarni qabul qil
degandan keyin … togridan togri tasdiq deyabti», the day after Ikki eshik. A 68-agent diagnosis through the real
handler chain (73 findings): the commonest order — one mapped Excel, no caption — never reached the model and drew
«✅» at once, and a file gave zero goods by four routes (a timed-out non-streaming call that kept nothing, sheets only
the model could read, the bot handing it nothing, one refused PDF sinking the rest). `aiReadingWhole`
(platform/telegram/reading-whole.ts, state fields only) is the ONE «did the AI read what the bot ACCEPTED»: blocking
(no goods, a cut, model-only material unanswered, a refused PDF, a missing file, an input cut, a capped Excel) vs
named (refused at arrival, never blocking). Not whole → no «✅» anywhere it is named; 🔄 / 📄 / ➕ / «👤 VED hisoblasin»
(`c:to_ved`, durable `landAs`, lands `intake_door='plain'` with the silent pass). The reading streams under its own
150 s leash (32 000 / effort medium), keeps the goods a cut completed (a hand tokenizer, never the partial parser),
bills every attempt, retries a PDF-rejected request without the PDFs. Every mapped sheet is judged by shape
(`moreSheets`, `receiveGoodsSheet`), and the reader (`parseGoods`) finds deep headers, transposes a label|value card,
names every row it does not take (`dropped`, `totalRowOf` the one total rule — the Latin «TOTAL» is a brand), reads
«1,500» per column. **One factory's Σ never stands as the shipment's**: `loneGoodsFile` hands a sheet's own totals on
only when it is the one goods file holding every row, totals written before a later fold drop (`totalsBeforeFold`),
and beside a fold with no whole-list packing list the model's weight and cube do not land (`foldNoTotals`) — the
brutto is asked. Built as kernel K + four packages in worktrees, then THREE review layers (as built 42 confirmed;
the fixes 24; an independent check of those 3 more) — each found the previous layer's own regressions. Corpus 2819,
ratchet unchanged. OWED to him: §6 Q1-Q3 (⭐ built), the `[calc intake]` log line (which route his file took), the
typed-KGS/CBM manual reader (IC-NEW-2), the deal card's headerless import (SHEETS-4), and the cross-file mixtures §8
records as his call.

**Round — Tarkib tuzatishlari (2026-11-10; DECISIONS #1642-#1662 — renumbered from #1622-#1642 on four merges, the
THIRTY-SECOND to THIRTY-FIFTH collisions: main's AI sotuvchi «100 ta xabar» round took #1622-#1627
first, then its `m0-smoke` locator fix (PR #144) took #1628 while the merged tree was being verified, then the driver
app's «HTTP 400» hotfix (PR #142) took #1629 the day after the push, then the other session's «Fayl o'qish» (PR #141)
took #1630-#1641 while the three suggestions were being built; migration 0143
`tarkib_document_optional`, `when` …122 — ledger must reach 144; minted as 0142 and renumbered on the first merge, the
THIRTY-FIRST collision: main's «✅ Yuborish chiqmadi» took 0142 and its `when` first; spec `docs/TARKIB-TUZATISH.md`, §9
and every «As built» block binding).** His
six items after six weeks of the lot tarkibi, built with every ⭐ (ten questions sent with the result — the CHANGELOG
entry lists them). (1) The client's document is OPTIONAL (0143 drops NOT NULL on `lot_compositions.attachment_id`; a
cited file is checked as before; the reader LEFT JOINs; `violatedNotNull` names the one-migration-behind refusal).
(3-4) **The Russian name a lot is SHOWN under is DERIVED from its tarkib and has ONE home, `receipts/lot-name.ts`** — one
good → its name, several → «first +N» (`tarkibLabel` pure ↔ `lotRuShownSql` / `lotGoodsShownSql` / `lotGoodsKindsSql` /
`tarkibLineMatchSql` / `lotRuShownFor`); never written: the stored `product_name_ru` stays IDENTITY (sticker, customs
papers, TNVED memory, price history, the ✏️ form). A one-line tarkib named as the lot's CHINESE name gives no label.
«+N» survives every cut (`platform/text/label-count.ts`, `components/lot-goods-name.tsx`). ~45 readers swapped
(warehouse + search = P2a, office + customer = P2b, built in worktrees); a row that is both display and identity gets
a SECOND field (`BatchLot.shownNameRu`, `goodsKinds`); stored payloads keep the own name; searches OR the tarkib arm
and strip a pasted «+N»; lists that already print «first +N» over several lots unnest goods KINDS. **Fence
`tests/unit/lot-name-fence.test.ts`**: every direct read of the stored column is on a counted list with its reason and
every file naming the property is classified shown/own/writer/both — a new list reading the stored name is red the day
it is written. Any STANDING tarkib makes the lot ✅ (reverses 8.6) and the person's ✅ is for the name the card SHOWS
(`lot-check-sql.ts` compares `lotRuShownSql`; inside the tick's tx the name is read with the pure builder — a pooled
reader there turns `tx-pool` red). (2) The plan's «Agent uchun Excel» prints ONE ROW PER GOOD per block
(`planContents` + `paperLinesByPart`: ONE fit sliced over here / «В пути» / «Не пришло», plan decimals kg 3 / m³ 4,
grouped by lot id, photo once, every row wrapped and as tall as its text — `wrappedLines`; an approved plan whose
truck holds none of the lot keeps the plan's own positions). (5) A tarkib line has its 🤖
(`suggestTnvedForLineAction`, by line ID; `lineQuestion` pure: the line's own name, the photo only when the lot holds
ONE good; every door before any spend; `max_tokens` 16000 + a named cut + logs). **The Bojxona editor re-seeds by
MERGE, never by remount** (`tnved/editor-state.ts` pure: `reseedRows`, `walkStep`, `sameNameCode`; the page's `key` is
gone): unsaved codes survive a save, the 🔄 and a colleague's change; «Saqlash» posts only changed codes and one
refused name/lot does not stop the rest (`gone` / `refused`); the walk fills 💡 hints first, never overwrites a typed
code (`fillEmpty`), leaves a stale lot alone, ends with the editor. (6) **The invoice draft is built from POSITIONS**
(`documents/invoice-rows.ts`, pure): auto-merge = same scope + code + name + unit; one code under different names is
ASKED in a dialog (`invoice-download.tsx` — a BUTTON, the file through the signed link; the list is read at the press
and AGAIN at «Invoysni olish», and nothing is followed when it cannot be read, because a failed download REPLACES the
screen); the answer travels in the address (`?merge=<code>.<sig>,…`, pairs whenever they fit; `sig` hashes the names
shown, so a stale answer names nothing); never across a customs scope, never «шт» off the paper by itself. New column
«Маркировка» after «№» (client code / marking + lot letter), RED where one lot's tarkib stands on several positions.
**Every reader of the invoice sheet reads by HEADER** (`tests/fixtures/invoice-sheet.ts`). Found on the way: the
client-history XLSX answered 500 for every client since it shipped (exceljs refuses a sheet named «History»); the
document guard 404s a malformed id. Reviewed as built (#1660-#1661: ten findings, none refuted, all fixed and
red-proven — the skeptics died on the usage limit, so each was reproduced by a failing test first). LOOKED AT at 360
and 1280 with a 60-character first good (#1659): on a phone the stock and truck tables scroll sideways (fixed
min-width), so a LONG name's «+N» is past the edge until swiped — stated to him. TRAPS (#1662): a red proof that turns
a refusal into a success leaves what it wrote in the dev database; `eslint .` lints `.claude/worktrees/**`;
`scrollIntoView` inside a truncating box scrolls the box (a screenshot artifact); a finder that died returns «no
findings». **14,740 unit/integration + 491 e2e** green on a fresh gsr_ci in CI's order (ledger 144) before the
second merge; **on the MERGED tree (main's #143 inside): 880 files / 14,817 unit/integration + 491 e2e**, same order,
fresh gsr_ci, ledger 144 — a container restart cut the run between vitest and the build, and the build + Playwright
were resumed on the database the vitest run had left (postgres recovered it), which is CI's order. Main's #144 (one
e2e locator, #1628) was merged after that run: typecheck, lint and the changed spec ×3 re-run green — the delta is one
spec this round never touched. Pushed to `claude/focused-bardeen-9t1bij`, NO pull request opened (he was asked),
deploy not done.

**Round — Tarkib takliflari (2026-11-11; DECISIONS #1663-#1682 — minted from #1651 and moved by twelve, the
THIRTY-FIFTH collision: the other session's «Fayl o'qish» (PR #141) took #1630-#1641 while this was being built;
migration 0144 `tarkib_takliflar`, `when` …123 — ledger must reach 145; spec `docs/TARKIB-TAKLIFLAR.md`, **§7 binding**,
§8 the deploy, §10 stated-not-built).** His «Hammasi yulduzcha javob va taklifingni qoshamiz»: the ten ⭐ of the tarkib
round stand (#1663 — eight were already pinned, two only now) and «taklifingni» was read as ALL THREE suggestions, said
to him first. Designed, judged by five lenses BEFORE code (54 objections from four, two blockers; the fifth died on the
usage limit), built as a kernel + T2 + T3 by the lead and T1 in a worktree, reviewed as built.
**T3 — the pressed-AI ledger** (`calc/ai-press.ts`): a press is COUNTED before it spends (`reservePress`: the advisory
lock as its own statement, then the counting INSERT) and BILLED after (`settlePress`); limits `tnved_ai_daily_limit`
300 / `tarkib_ai_daily_limit` 50, whole digits only, **0 = off** (a cap on a bill fails closed — never the calc limit's
«0 = no cap»); refusals `ai_off | ai_limit | server_behind | failed`; **a timeout of ours is counted** (`failed`),
`no_answer` = nothing can have been generated; **the dollars are frozen on the row at settle** (`cost_usd`, the constant
the call was MADE with — never `response.model`), summed at read, an unpriced row counted and never summed as $0;
`pressToday(kind, sight)` — the count for everyone behind the door, the dollars only through `companyMoneySight`, on
the Bojxona tab AND under both limit boxes on /admin/settings. Every column 0144 adds to an OLD table is SQL-only
(`ai_calc_passes.lot_id/batch_id/outcome/cost_usd`, `client_notices.asked_by`). `tests/unit/ai-press.test.ts` fences
the LAST migration that re-makes `ai_calc_passes`' kind/anchor CHECKs: it must carry every pressed kind (the other
session's R5 would have re-made them without).
**T2 — the client's own ✅/❌** (`receipts/client-confirm.ts`, the ONE writer of `lot_client_confirms`): the customer's
«yukingiz qabul qilindi» push carries «✅ To'g'ri / ❌ Xato bor» (the THIRD keyboard row, `yt:<1|0>:<receipt>:<tag8>`)
when `clientAskOffer` says so — switch on (`client_confirm_on_receipt`, ships ON), ≤ 12 lots, NO lot with a tarkib
written, some lot askable and not ✅, and the lines the push PRINTS are the lines the tag vouches for; «📨 Mijozdan
so'rash» on the prixod card queues one `lot_ask` notice (re-proved for its OWNER at send time) that lists every lot's
goods. **The answer is compared with what was SHOWN — `goods_key` (md5 of the tarkib's names+pieces, one SQL
expression in `lotTarkibJoinSql`), never the tarkib's `rev`** (a write token that moves on every TNVED code). **The
sentence** (`lotCheckStateSql`): a standing tarkib vouches unless this owner's ❌ was given on the goods it still lists;
a holding tick vouches unless this owner's ❌ is not older than it; the client's ✅ while it matches; a ❌ nothing
vouches past is «none»; four ways out (the goods changed · a colleague ticks AFTER it · the client answers again ·
«E'tirozni yopish») — 72 combinations pinned against literal states. A tick and an answer on one lot are ORDERED
(`lockLotAnswersTx`; the answer's clock is `clock_timestamp()`; the tick posts `seenClientAt`; a re-tick past a ❌
writes). **The probe gives TWO answers** (`lotChecksReady()` = 0122/0123, `lotClientConfirmsReady()` = 0144) — one flag
would have switched off the chips, the worklist and the tick on a half-applied deploy. The handler (`/^yt:/`, on the
prefix): decide, then answer ONCE; ❌ has no toast (its sentence is a message); a stale ❌ is still told where to
write; a staff chat is never told «shu yerga yozing»; «busy» keeps the buttons; an answer is taken only while some lot
is askable. The card: a vetoing ❌ leads in red and every ✅ under it is history; the dismissal takes the answer the
card DREW. kg/m³ are printed on the push and are NOT part of the answer (the question names its subject).
**T1 — «🤖 Fayldan to'ldirish»** (`receipts/tarkib-read.ts` the service, `tarkib-read-ai.ts` the call, `tarkib-file.ts`
the ONE adapter over the spreadsheet readers' low-level exports — `goods-file.ts` / `xls.ts` imported, never edited —
`tarkib-proposal.ts` pure and client-safe, `POST /api/tarkib/read`): ONE reader, the model, for every file kind (a
spreadsheet goes as TEXT), and **it is never a writer** — the answer is a proposal, ticked rows go into the editor's
DRAFT, the editor's «Saqlash» is still the only writer of a tarkib; an unread figure is an EMPTY cell. Every door
before any spend, in order: the save's own door → a paper of the lot's prixod → kind and size from the attachment's
ROW → a key → `ai_off` → cooling (10 min per document after a reading that ran out of time or room) → the bytes
(10 s) → the file → `reservePress` → the model → `settlePress`. **The call is the house's DOCUMENT shape**
(`docs/FAYL-OQISH.md` §0.3): streamed, 32 000 tokens, effort medium, `maxRetries: 0`, one 150 s deadline, and «our
timeout» is `deadline.aborted` and nothing else. The browser waits 190 s (longer than the server's WHOLE budget),
keeps the PROPOSAL by its document for 30 min (never the count or the dollars), holds the person's ticks in the
dialog, and asks once per document per tab. Ten digits on the paper are the PAPER's code (`paper_code`) and are never
applied to the lot's own good (`appliedCode`); a reading that reached forty rows says so (`rows_full`) and is not
judged against the paper's total; the totals check compares the paper's exact figures, never the rounded cells.
**Any change to that call keeps `tests/unit/tarkib-read-ai-wire.test.ts` green** — the real SDK against a local
streaming stand-in, the only T1 test in which the SDK itself runs.
**Reviewed as built twice** — five lenses over T2/T3 (34 findings, #1678-#1679) and two over T1 (28, #1680), each
finding reproduced red before its fix: 31 + 41 red proofs by string edit in a SECOND worktree (the harness restores
from the text it read, never from git) and one in the browser. The headline of each: the tick read a remembered
«is 0144 there» that only another screen warmed (a writer asks the probe itself); T1's model call was the shape
production had already proven empty. PROCESS (#1681): a path with `[id]` is a glob to eslint — lint the project; a
finished agent's worktree under `.claude/worktrees` makes `eslint .` run out of memory; typecheck before every build;
**a test that writes a SEEDED row reorders the table for every unordered read after it** (#1682 — the relay test
un-muted two seeded people, the automation file's `limit 2` then drew the VED as a client's owner): mint, or read by key.
DEPLOY: ledger 145; **the customers' ✅/❌ buttons start within minutes of the deploy and their switch exists only
after it** (`docs/UPDATE.md` step 4a — or he says so first and it ships off); `ANTHROPIC_API_KEY` must be on the
server; no Telegram and no key here, so the first real press of each is the proof. OWED to him: the eight ⭐
questions in the CHANGELOG entry. **15,880 unit/integration (910 files) +
498 e2e** (1 skipped) green on a fresh gsr_ci in CI's order at 2ee5b70, ledger 145; opened as PR #145 together with
the tarkib tuzatishlari round (0143) it sits on — **MERGED (`6b617d9`) and DEPLOYED: he confirmed «deploy qildim
145 chiqdi» on 2026-11-11**, so everything through #1682 is live.

**Round — «o'zi yuborish», the AI sotuvchi's auto-send (2026-11-11; DECISIONS #1683-#1696 — renumbered from #1642-#1655 on the
merge, the THIRTY-SIXTH collision: PR #145's tarkib rounds took #1642-#1682 and 0143-0144 first; migration 0145
`agent_auto` — ledger must reach 146; spec `docs/AI-SOTUVCHI.md` §18.3 as built).** His «sen aytgandek bolsin faqat 50
talik test bolmasin ozi javob beraversin men bergan tasdiq kop kutib qolmasin»: every ⭐ of §18.7 but NO proof gate
and NO 1-in-5 holdback — the §18.2 measurement stays a record and gates nothing (#1683, the cost told to him). A
MACHINE PRESS of the same ✅: the minute sweep's step 7 `pressDueAutos` → `decideDraft(holder, id, 'send', {digest,
auto: true}, {actorId: null})` → the existing pump; `{auto}` is stricter (strictly pending, any warning on the fresh
re-run refuses `auto_warning`, audit `via: 'auto'`, `decided_by` = holder — the AUDIT marker tells a machine press
from his). A layer over shadow (`mode` stays 'shadow'). The gate is pure (`auto-gate.ts` `autoVerdict`, 28 codes, every
one collected, `AUTO_REFUSAL_WORDS`), its facts read by `autoFactsFor` at scheduling AND fresh at the press: money by
TOOL, status backed by a tool, media from the stored chat, the pump's night rule, a streak of 2, 30 a Tashkent day
(counting the countdowns), budget / CRM switch / listener refused at scheduling. 0145: `agent_auto_config` (singleton),
`agent_auto_verdicts` (one row per reply draft, written in `createDraft`'s tx in a savepoint; state waiting →
pressing → pressed | stopped | refused | gone), `agent_auto_chats`; `agentAutoReady()` read BEFORE any tx. RULES WITH
ONE HOME: the hold counts from the card REACHING him WITH A SOUND (`payload.shown {draftId, at}` + `rang`, stamped by
the staff drain; no card, no press; an edit and a quiet-hour send ring nothing, so a countdown never rides a copy
that rang more than one hold ago or not at all — `countdownMayRide`, `copyRang`; the takeover and the AI mute are
gate facts read again under the draft's lock, `autoChatTakenInTx`); who wins is ONE row lock — the approval takes the layer FOR SHARE first, re-reads «Ish raqami», and its LAST
statement moves 'pressing' → 'pressed' (`settleAutoPressInTx`), while ⏸ and every disarm move 'waiting' OR 'pressing'
to 'stopped' (lock order layer → draft → outbox → verdict; a check-then-act re-read was measured WORSE — «To'xtatildi»
and the reply went); a person's press stops the countdown first and re-reads the draft if the stop found nothing
(the page's ✏️ asks the server before its box opens); after the machine's press ❌ takes the unread reply back and 🙋
(`takeChatInTx`, ONE body for live and pressed cards) retires the chat's live reply as his and its audit row dates the
press for `human_pressed_ms`. Arming: the holder, agent running, «Ish raqami» (`/agent auto on`, the page panel);
disarm inside «off», `forceAgentOff` (a closed reason list, `forced-off.ts`), `setAgentOwner`, `setWorkAccount(false)`,
taking back unsent machine replies. Step-downs: 2×👎 in 7 days (each 👎 = that chat off 30 days), a block within 7
days, the second «botmisiz?» chat within 7 days. Card words follow the OUTBOX («🤖 O'zi yuborildi» only on 'sent').
Stats count machine presses apart (`autoSent`). Reviewed as built (five lenses, 16 of 16 upheld, passes A/B), the
fixes reviewed (4 of 4, one blocker, pass C), then two independent checks (2, then 1 — a two-minute window before
08:00). Deploy MUST rebuild tg-listen
(the send step reads the 🙋 audit row and the block hook). Owed: an alarm for cards that never reach him, the page's
self-refresh, the 20:00 line. NOT provable here: real Telegram and the real model — the first armed day is watched.
**16,074 unit/integration (913 files) + 499 e2e** (1 skipped) green on a fresh gsr_ci in CI's order at f74f4df (the
merge with PR #145), ledger 146. MERGED ON THE LOCAL RITUAL ALONE: GitHub's CI run for PR #147 sat «queued» with no
job for 45 minutes (PR #146's too) and he had asked for speed — main's own CI run is the check still owed.

**Round — Prixod kartasi (2026-11-11 → 11-12; DECISIONS #1697-#1706 — numbered past main's #1683-#1696, the
THIRTY-SEVENTH collision: the other session's «O'zi yuborish» (PR #147, 0145) merged while the first full run was
starting; NO migration, ledger 146; spec `docs/PRIXOD-KARTA.md`, §7 binding).** His «Prixodning interfaceini
togirlab qoy … hamma narsa har hil joyda bolib ketgan», read as the CARD (`/receipts/[id]`) and said so — the
receive wizard was looked at and is untouched. **A layout round**: no door, action, service, read or URL changed,
every `data-testid` kept. The card was one column of fourteen blocks (admin: 4,223 px at 360, 3,754 at 1280 for
three lots). Now, in DOM order: header · **summary** (`receipt-summary`: client · «Jami» — NEW, from the lots
already read, `receipts/card-totals.ts`, integer units, imports NOTHING or `lot-composition-fence` goes red · date)
· the **owner block** on an ownerless prixod (`receipt-owner`: assign + return, open, at the top) · **ties**
(`receipt-links`: ONE card, two independent stacks «Bitim → Hisob» | «Yuk turi → Zavod reysi», one cell anatomy
label → value → control, «Saqlash» only once an answer differs) · **lots** (`receipt-lots`) · files | costs ·
thread | folds (`TasksPanel`, `CustomFieldsPanel`, **«Boshqa amallar»** `receipt-more` — change-client, move, void /
annul, its closed line naming what THIS reader's fold holds) · history. **The page root is a flex column and the
ties plus everything after the lots carry `max-md:order-1`** — a phone reads summary → cargo → the rest. **Pairs
switch at `lg`, never `md`** (the sidebar takes 224 px from `md`: at 768 an `md` pair gave each half 248 px), and a
half with no sibling takes the row through ONE wrapper whose class switches (fixed slots: the thread's slot and the
folds' slot never trade places, so an opened fold and the answer inside it survive the revalidation). **`CardCols`
was refused here by measurement** (#1698): a 24 rem rail leaves the lots ~500 px and the tarkib editor (`xl:grid`,
a VIEWPORT breakpoint) overflows — at a 1280 viewport a lot card stays ≥ ~712 px. **The lot**: head (letter, name,
`lot-veto` chip on a client's ❌, the print — it STAYS in the head at 112×48) → `lot-figures` (trimmed, never
rounded) → note · `lot-qrless` → **`lot-actions`**: one `flex-wrap` row of `btn-secondary btn-sm` in FIXED slots
(corrections, stickers, pallets; mapped lists keyed `qr:` / `pallet:`) → photos → `lot-check` → `lot-tarkib`.
**Every opener is always drawn and its panel is a sibling with `order-last basis-full`** — `LotEditForm`,
`QrSkipToggle`, `MarkLostForm` return FRAGMENTS (the write-off is a button + state, `mark-lost-open` /
`mark-lost-panel`, no longer a `<details>`). **`.btn-sm`** (globals.css, after every variant; no `nowrap`, no
`shrink-0`) is the one compact button. **One spelling for a measure** (#1703): what the card PRINTS is trimmed
(`trimMeasure` — the lot's line, «Jami», the tarkib's read face and stale sentence); what an EDITOR holds keeps the
column's spelling (the tarkib's boxes and remainder, the AI reading's sums, the lot form). Words that changed:
`lotCheck.otherAnswers` lost its direction ×4; the list says «3 tovar» (`receipts.lotsCount`, plural-shaped in all
four); History reads a prixod's `lots` as cargo (`formatAuditValue`). Fixed on the way: an ownerless marking of
thirty unbroken characters made the OLD card 424 px wide at 360. **Judged by TWO of five lenses** (phone, desktop:
14 defects + 13 nits, all measured, all absorbed); the other three and every refuter died on the account's weekly
limit, so regression / CSS / house were done by the builder against the built card (22 source-shape fences green
unedited; 360 / 768 / 1280 as five roles on eleven cards). 8 red proofs by paired string edit. TEST RULES (#1705):
two `boundingBox()` calls are two frames — positions that are compared are read in ONE `evaluate`; before folding a
control grep its testid AND its `id` (`#void-reason` reached the void form in two specs a testid grep missed).
**CI caught what this container could not (#1706)**: the first push was red on ONE spec — 362 px in 360, in
Russian, on a lot with a client's ❌ — while the same tree was green here. The `lot-veto` chip stood in the head
beside the name and the print (three unshrinkable members); my screenshots were in Uzbek (shorter words) and the
runner's fonts are wider than this container's. The chip sits on its own line now. RULE: a width is checked in
`ru`, the default locale, and «fits by a few pixels» is re-measured with the text widened (`letter-spacing`
+10 %) before it is believed.
**16,081 unit/integration (914 files) + 510 e2e** (1 skipped) green on a fresh gsr_xn in CI's order at e649d34f
(the tree merged with PR #147), ledger 146; after the chip moved (a4ae3021) the 36 e2e of the six specs that open
the card, the Russian width measure and typecheck were re-run here, and the full run of that head is CI's.
OWED to him: three ⭐ questions (ties above or below the lots on a phone; the void in the fold; the long QR-less
label) — CHANGELOG 2026-11-12.

**Round — Prixod xabari (2026-11-11 evening → 11-12; DECISIONS #1707-#1743 — renumbered twice: from #1683-#1712 on
the first merge, the THIRTY-SEVENTH collision: main's «o'zi yuborish» (PR #147) took #1683-#1696 and migration 0145 —
with this round's own `when` …124 — first; then by ten on the second, the THIRTY-EIGHTH by this round's count
(main's «Prixod kartasi» called its own PR #147 collision the thirty-seventh too): that round (PR #146) took
#1697-#1706 and rewrote the card this round adds to; migration 0146 `prixod_xabari`, `when` …125 (minted as 0145) — ledger must reach 147; spec
`docs/PRIXOD-XABARI.md`, **§G binding**, §F stated + the seven questions out).** His
message with the 145 confirmation: «4 ha … og'irlik va hajmga urg'u berilsin … 8 ha … prixod kelganda … 2 marta sms
boryapti … prixod keldi desin sotuvchiga … ikta button bolsin file qoshish va bitim biriktirish … qolgan savollaringa
javob o'zing bergan taklifing bo'yicha» + «mijozdan tasdiq bosmasa ham skladga yuk kelgan zahoti borsin». Designed,
judged by three lenses BEFORE code (35 objections, none refuted, three silent-loss blockers), built solo in a second
worktree while the judges read a still tree, reviewed as built.
**(C) ONE message.** `platform/notifications/receipt-arrival.ts` (a leaf) is the home of «this row is the new
message»: `isReceiptArrival(type, payload)` = one of `ReceiptConfirmed | UnquotedCargo | UnlinkedCargo` AND
`payload.dealState ∈ none | attachable | unpriced | priced` — asked by the recipients, the renderer, the open
button's label and `buttonsFor`; a row from before the fold has no `dealState` and reads exactly as it did. The state
is decided ONCE on the confirm's transaction (`wms/receipts/deal-state.ts` `receiptDealInTx`, «the prixod's deal» =
`ownDealOf` — a deal of another client is no deal), written on the event and HANDED to `priceControlOnReceipt`
(`deal`, and `folded` — an ARGUMENT, default false). The alert EVENTS are still emitted (automation rules hear
them) marked `folded: true` and write no rows; the seller's row carries `alsoType`, and `rowTypeFor` (the one place a
mute is read at a row's birth) silences only somebody who muted BOTH groups and writes the row under the type they
still hear. The admins hear the deal problem when nobody is there to: no seller, one who cannot log in, or one with
no linked chat (`reachOf … 'no_chat'`); a mute never falls back. The claim door (`assignReceiptClient`) carries
`via: 'assign'`: «📥 Prixod mijozga biriktirildi», the seller alone, no alarm. Words: lot lines at kg 2 / m³ 3, «Jami»
= the printed lines' sum (`arrivalTotals`), `none` = «Narxlangan bitimi yo'q». Buttons: `pf:<receipt>` («📎 Fayl
qo'shish», lowercased) + the lifted card link as «🔗 Bitim biriktirish» → `/receipts/<id>#bitim` for none/attachable.
**(D) The collection** (`platform/telegram/receipt-files.ts` leaf = state + words; `receipt-files-door.ts` = the
doors; the door of WHO is wms's `receipts/files-door.ts`, the web upload route's own rule): files are stored AS THEY
ARRIVE on the prixod (`saveBotFile … asPaper` → `kind 'file'`, never a carton photo; id = uuidv5(prixod:chat:message),
looked up first), one durable wait kind `receipt_files` (30 min, payload `files: [{m, a}]`), ONE kept-last
acknowledgement per burst. **It never ends in silence**: thirty quiet minutes or another collector opening
(`closeReceiptFiles` beside each `endBurst(chatId)`) CLOSE it and the next file is told once, with a reopen button.
`pf:ok:<id>` / `pf:no:<id>` carry their prixod; «↩️ Bekor qilish» deletes exactly what the collection stored. In the
media ladder it sits after the calc collection / zametka / live draft and BEFORE `draftMedia` (Door B); a backlog
file IS taken (updates come in order); a video is answered in words; a typed text is told it is not kept BEFORE the
paid assistant. History: one row per file under `fileAdded:<message>`. Card: ✕ on one's own upload
(`AttachmentsPanel removableIds`), `DealLink id="bitim"`, «+ Yangi bitim ochish» carries `prixod=` and the deal is
born with it — returning by `?bitim=1`, because **a server action's `redirect()` drops the `#fragment`** (found by
the browser spec only).
**(A) kg and m³ in the client's ✅.** `AskScope basic|full`; `lot_client_confirms.shown_kg/shown_m3` (SQL-only,
display precision, rounded by the DATABASE on both sides); two tags (`tag`, `basicTag` — old buttons keep working as
`basic`); a narrower answer never replaces a wider one (`keeps`); the probe has a THIRD answer read off
`pg_attribute` and remembers «yes» only when all three are yes; a full question never goes without its words (the
photograph yields). The lists compare named columns under that flag — `to_jsonb` was measured (12.5 µs a row
against 0.17) and refused.
**(B) The AI line** (`wms/reports/ai-spend.ts`): three ledgers, «murojaat» defined per ledger, unpriced counted and
never a $0, a ledger that cannot be read NAMED; window = the LAST 24 HOURS on the daily message and the pull (a
Tashkent day would never show 20:00-24:00); Monday carries TWO lines — the closed week, and the last 24 hours
under it (`SummaryFacts.aiDay`; with the week alone Monday's own hours were on no evening's line); the assistant
now records its own usage (a second, caught UPDATE); the price map carries the cache's two prices.
TRAPS: typecheck is not lint (a `setState` in an effect passed tsc and failed the BUILD — run both after every
edit); a red proof that stays green found two weak tests (`redelivery-lookup`, `keeps`). DEPLOY: ledger 147 and
`/api/version`; customers' question changes within minutes (weight and volume asked), sellers get ONE message.
No Telegram here: the first real «Prixod keldi», each button's first press and the first file are the proof.
**Then reviewed as built (#1727-#1736)** — four lenses reading the frozen main checkout while the fixes were made
in the second worktree: 21 findings, no blocker, all fixed or pinned, each fix red-proven. What it changed, by
home: **the collection** — a file that swipe-REPLIES to another of the bot's messages is that message's
(`repliesElsewhere`; said under the file when no door took it), a parked «Hisoblatish» that resumes closes the
collection (`updateIntake`), a closed collection answers for two hours and no longer (`RECEIPT_FILES_TOLD_S`), a
file taken by its own date after the window is SAID. **The fold** — the admins' copy says why it came to them
(`payload.sellerReach`), and `celebrateFirstCargo` no longer fires on the claim door (pre-existing since 0134).
**The card** — «the prixod's deal» is `ownDealOf` on the card as in the message (a foreign deal is one muted line,
never «linked»); **«born with the prixod» is ONE rule asked three times** — `bornWithVerdict`
(`wms/receipts/deal-state.ts`) by the new-deal page, by `createDealAction` BEFORE the deal exists
(`bornWithRefusal`, refused in words, nothing minted) and by `linkReceipt(…, { bornWith: true })` under the
prixod's row lock — a stale form used to MOVE the prixod off the deal a colleague had chosen; past the deal's
creation nothing rethrows (`?prixod=yoq` on the deal card); the link is drawn only for a confirmed prixod and a
voided one's block says so; the History prints a removed file's name (`removedFile`) and a bot file's stored
name. **Tests that could not see their subject**: a spy on `pgClient.unsafe` records NO statement of a drizzle
transaction (`sql.begin` hands a scoped client with its own `unsafe` — wrap `begin`); an e2e region assertion the
element already satisfied unscrolled (assert `scrollY`); the FULL tag recipe is a literal now (`3795624c`); the
five 0144 facts are written once in SQL (`clientFactTerms`). A serial browser spec needs ONE BUILD PER STRIP for
its red proofs, and a strip must typecheck.
**The merge (#1737)**: found at the push — main's PR #147 held this round's migration number, its `when` and its
first fourteen decision numbers. Renumbered on this branch FIRST (every «0145» here was still this round's own),
then merged; main's 0145 re-makes no constraint 0146 re-makes; a fresh database takes both and reads 147; every
local database was rebuilt (a long-lived one holds …124 as THIS round's and would skip main's 0145 — #1040).
Fetch main BEFORE the last gate.
**The second merge (#1738-#1742)**: answering his «merge qildinmi», the fetch showed main's PR #146 «Prixod
kartasi» — no migration, #1697-#1706, and a rewrite of `/receipts/[id]`. Renumbered by ten FIRST, then merged:
the card page is MAIN's whole (its §7 binds) with this round's nine edits re-seated; the deal cell keeps main's
anatomy plus this round's anchor, sentences and door, and its landing frame is an OUTLINE (a ring on a bare cell
sits on its letters). **The workspace tab strip scrolled the WINDOW** (`scrollIntoView` on its lit tab, in the
layout): every anchored address (`#bitim`, `#lot-…`, `#ichki`) opened at the top on a desktop for whoever's strip
lights a tab — measured 322 → 63 px; the row moves its own `scrollLeft` now (#1739, `anchor-landing.test.ts`). On
a phone the deal cell sits after the cargo, so the landing has two honest outcomes, «under the bar» or «page
end» (`tests/e2e/prixod-xabari-landing.ts`, #1740). The review of the merged card (two of four lenses came back):
a deal of ANOTHER client could never be taken off the prixod (`ownDealOf` made «current» null, the select opened
on «— uzish», so «Saqlash» never drew — «Saqlash» stands while a foreign deal does now), the foreign sentence
sits under the control row (it had pushed «Bitim»'s select off «Zavod reysi»'s line), and the «Fayllar» card
leaves with a non-editor's last file (`refreshWhenEmpty`) — #1741; spec §G.H. **Then those fixes were reviewed
again (#1743)** and three states only the card's own actions make were wrong: the deal cell kept the deal it had
chosen BEFORE a client correction made in «Boshqa amallar» (a revalidation is not a remount — «Saqlash» over
«— Uzish» sent the old deal back and nothing moved; both cells of the stack are keyed on the stored facts now),
«Hisob» offered the OLD client's calculations (it, the seal's guess, `setCalcLink`, the ✓ and the bot's ✅ ask
`ownDealOf`; «—» and ❌ — taking a link off — are never refused), and two quick ✕ beat the «Fayllar» refresh (an
effect over the list the deletes leave). LESSON: **a state whose only origin is an action on the same screen is
reached in a spec by pressing that action** — SQL plus a fresh `goto` remounts everything.
**16,233 unit/integration (923 files) + 524 e2e** (1 skipped) green on a fresh gsr_ci in CI's order at 7bfdb4a,
after the second merge, ledger 147 — and GitHub's check on that head; after #1743, typecheck, lint, the 24
integration files that drive the calc link doors (388 tests) and the 34 browser tests of both card rounds and the
strip walk re-ran green. Earlier: 16,219 + 508 at the first merge's head 218b017; the round alone 15,993 + 504 as
first built (b9a43fd) and 16,025 + 507 after the review (5dd0b69). Opened as PR #149 (his «merge qildinmi»), merged
into `main` once GitHub's check on its final head was green; the deploy is not done. OWED to him:
the seven ⭐ questions in the CHANGELOG entry (re-ask after a re-weigh · the staff tick and kg · a ✅ after the
cargo left China · seller uploads on the site · a notice on a file · folding `DealDeviation` / `ArrivalDiff` ·
admins on a claim for a seller-less client).

**Round — Prixod javoblari (2026-11-12 → 11-13; DECISIONS #1754-#1765 — numbered past the other session's open PR #148, which holds #1744-#1753, the THIRTY-NINTH collision; migration 0147 `prixod_javoblar`, `when`
…126 — ledger must reach 148; spec `docs/PRIXOD-JAVOBLAR.md`, **§8, §8.1 and §8.2 binding**).** His answers to that round's seven ⭐
questions: «1 b / 2 b / 4 b / 7 …». 3a, 5a, 6a stand (pinned in `prixod-javoblar-answers.test.ts` with the
answer's number); 7 was neither option and is asked again (7.1 who hears a claim, 7.2 whose KPI a seller-less
client's cargo joins) — NOTHING of 7 is built. Spec judged by four lenses (delivery, regression, owner, kernel)
WHILE the build ran in a worktree, every finding re-checked against the built tree. **1b — the automatic re-ask**
(`receipts/client-reask.ts`): due when the newest question with buttons DELIVERED to this owner about this prixod
(`received_cn` with buttons, `lot_ask`, `lot_reask`) carries a tag (`askTag`, remembered by the sweep in 0147's
SQL-only `client_notices.asked_tag/asked_at`) that is not today's (`reaskDue`); with none remembered, a confirmation
the correction broke — this owner's full answer, or a colleague's tick about this owner broken on kilos, cubic
metres or count — counted only on lots still on the ❓ list; never when every askable lot reads ✅ (a correction taken
back after the system asked). Kind `lot_reask`, one row per (client, prixod), due
10 min after the LAST correction (sliding), armed after commit by `editLot`'s `.then` (totals or count) and
`afterLotGrown` (both count doors) — `armClientReask` never throws (U41) and asks the person's door's own refusals;
a question ON ITS WAY counts as due — ONE sentence, `reaskInFlightSql`: `sending`, or our own row re-armed while it
was out (a kept claim, no delivery remembered since it, no retry error, within `RECLAIM_MINUTES`), asked by the
arm's check, its stand-down and the re-arm's CASE; every delivery's tag is remembered whatever the settle wrote; only
`lot_reask`'s settle/defer compare-and-set the CLAIM (`heldClaim`/`claimOf` — `rearmArrivalNotice` re-arms
mid-send, every other kind settles by id as before); the person's press is ONE transaction holding the system's row
`FOR UPDATE` (stands it down `superseded`; `already_queued` only for `sending` — a press over a re-armed row sends
the corrected figures now, §8.2's CONC-2 refuted; `too_soon` by `greatest(asked_at, sent_at)`); `assignReceiptClient`
re-decides it after a client correction; `lastAsk` keeps a person who asked earlier and was never answered as the
asker (`answeredSince`); the card draws the system's line by `reaskLineDrawn` against the person's
`lastDeliveredAt` = `coalesce(sent_at, asked_at)`, and reads a came-back owner's `client_changed` skip as quiet; a
holding tick a later ❌ outranks is drawn as history (`heldTickFace`, lot-check-face.ts). Quiet skips are the closed `REASK_QUIET`. Setting
`client_reask_on_reweigh` (default ON). **2b** — `lot_checks.seen_kg numeric(12,2)` / `seen_m3 numeric(12,3)`
(display precision; the backfill writes today's figures only where the tick's COUNT still holds); the tick's fourth
term `tickMeasuresHoldSql`; `checkLot` CASes the STORED figures the card posts (`lot_changed`) and remembers the
database's display rounding; **arm 5 keeps an answered ❌ answered past a re-weigh** — on the tick's FACTS
(`tickedFacts`) and on a tarkib listing other goods than the ones rejected — the literal matrix is 168 combinations.
**The mixed count walk is exact** (`mixedTotalsFor` from the walk's BASE, derived by `walkBaseInTx` from the lot's
lotGrown/lotShrunk audit rows — never stored: the FARTHEST point of the unbroken walk that gives back every figure set
printed after it, so a chain the old arithmetic drifted, and a walk written on top of one, keep the drifted figures). **4b** — `mayAttachReceiptFile` (confirmed, not voided) AND `mayAddReceiptFiles` (`receipts.edit` ∨
`plans.manage` ∨ `ved.docs` ∨ `crm.leads` — never the accountant or a report-only viewer) on the bot door, the card's
tile and the upload route; `AttachmentsPanel attachable` split from `editable`; a picture from an uploader without
`receipts.edit` is a PAPER (`asPaper`, `DOCUMENT_PHOTO` from import-free `components/photo-grades.ts`); a voided
prixod is refused at the route; every upload onto a confirmed prixod writes `fileAdded:<id>`; the bot tells a reader
who opens a prixod but works none `not_worker`. **The probe has FIVE
answers** (`ok client measures tick asked`): writers ask it themselves (L1-1); the sync `lotTickMeasuresReady()` is
read only by the sentence and the card's view. ONE kilos spelling for History lines: `measuresLine`
(lot-check-sql.ts). Fences: `client-reask-wire.test.ts`, `prixod-javoblar-answers.test.ts`; the backfill is run as
written in a rolled-back transaction (`prixod-javoblar-backfill.integration.test.ts`); the bot harness's
`duringNext(method, fn)` lands a change WHILE a message is on its way. Reviewed as built (§8.1): 21 findings, all
fixed — T1 and T2 were tests green under the very defects they were written for. Then the FIXES were reviewed (§8.2,
#1765): eleven distinct, one refuted — DLV-4 had held for one correction only, a walk on top of a drifted chain
fell back to the drift's arithmetic (or the weighed figure), and an outranked tick drew green beside ⚠. TRAP: two
unit files reach postgres and fall back to `gsr_dev` without `DATABASE_URL` — set it for any local vitest run.
**16,349 unit/integration (931 files) + 526 e2e** (1 skipped) green on a
fresh gsr_ci in CI's order at 6175c3c, ledger 148; the test-only `79773b9` after it ran its file (50) on its own.
Before the fixes' review: 16,335 + 526 at `e9b6ab4`. PR bekzodqodirov/fullprompt#150.

**Round — To'liq AI sotuvchi, 1-qism (2026-11-13 → 11-14; DECISIONS #1766-#1784, numbered past main's #1765; migration
0148 `agent_full_p1`, `when` …127 — minted as 0146 and renumbered on the merge, the FORTIETH collision — ledger must reach
149; spec `docs/AI-SOTUVCHI.md` §18.8 as built).** His «bularni hammasini qur bir boshdan ful ai sotuvchi kerak menga
ozi sotuv qilsin bilmagan savollar kelganda botdan habar jonatsin … sotuvchi javob bersa ushani olsin», cut in three
parts (2 = calc by itself + the VED answer with his markup + stages, building on `full-p2` with his §00 answers;
3 = the Friday greeting + the AI's own seat). Part 1: the PRICE ACT — a fifth auto kind «Narx» (ships UNTICKED), only a
figure the tool priced goes (`ToolOutcome.priced`, `memory.estimates`), re-priced at every press and send step
(`estimate.ts`, `estimate-check.ts`, `draftOfferStands`), the kub/kg and «Toshkentgacha» restated, another named
place is his (`destination.ts`), a changed China column waits once (`tariff-watch.ts`), the website table ends
31.12.2026; «✍️ Savolga javob» (`ag:j`, `policy.ownerAnswer`, `agent.owner_answer`, refusals `owner_figure` /
`owner_personal` / `answer_stale` measured from what the run READ — `burstSeenAt`); «📝 Tuzatish» (`ag:l`, ONE writer
`lessons.ts`, `stableHead` only, ≤ 40 / 6 000 chars); six auto languages; `per_day` NULL («chegara qoyma») and
`agent_send_caps` (≤ 200/day, ≤ 100/hour). 0148 is ONE-WAY for an armed layer (main reads `per_day` NULL as «0 left»):
`/agent auto off` before any rollback. Judged by four lenses before code (68 objections, 11 blockers), reviewed as
built (23 findings, 15 upheld), fixed in five passes and checked twice — and the checks showed the readers swinging:
dangerous replies let through main 90 → a005de00 174 → b348b5fe 79. **The cure was a regression corpus** (#1783,
#1463's lesson a SECOND time): `tests/unit/fixtures/agent-reader-corpus.ts` + the eval + the runner + the ratchet;
zero tolerance for a dangerous case, a rule that cannot tell HOLDS; at b0f2559b 656 dangerous held / 0 let through,
377 ordinary go / 8 on the ratchet. **Any change to the avia rule, `destination.ts`, `locale.ts`, `digits.ts`,
`numbers.ts`, `auto-money.ts`, `auto-gate.ts`, `lessons.ts` or the owner-answer readers runs the whole corpus first.**
Shipped at his «1 chi boshqichni bolsa ham merge qilib menga ber» while an independent hunt over the corpus was still
being verified; its reproduced finds (avia hand-over verbs and Chinese places outside the lists, city spellings, Uzbek
Cyrillic without ў/қ/ғ/ҳ read as Russian, spelled numerals in his ✍️ answer, a priced lesson without a money word) are
OWED to part 1b and he was told to leave «Narx» unticked and write figures in digits until then. Local ritual on a
fresh gsr_ci in CI's order at b0f2559b (the docs commit after it is docs only); GitHub's CI on the PR head.

**Round — To'liq AI sotuvchi, 1b (2026-11-14 evening; DECISIONS #1785-#1790; NO migration, ledger 149).** Part 1
merged as PR #151 and he deployed it the same afternoon (count 149 confirmed). 1b = the hunt after the corpus and two
checks, each a workflow with a refuter per finding: fix pass 6 (25f79d27) made the armed avia rule FAIL-CLOSED
(`sendsUnread`, `addressDirects`, `sendsOnlyInfo`) and widened the figure/lesson/destination readers — and its
language gate (no reply on a guess that leans on nothing) held 142 of 308 ordinary replies, which only a MEASUREMENT of
ordinary first-contact shapes through the real run could see (the corpus lacked them — a «0» on a corpus is a
statement about the corpus); fix pass 7 (f80e8ffc: `localeToRemember`, `windowLocale`, Uzbek outweighs a Russian word)
and fix pass 8 (e5050040: **his own ✅ teaches a chat that said no language its language**, `approvedLocale`) brought
it to 205+/308 with the 71 first-message shapes costing ONE press per chat. Corpus 1,483 cases: 898 dangerous held /
0 let, 563 ordinary go / 22 on the ratchet; rare wrong-language sends stated and owed (#1788). **On his server the AI
had drafted nothing since 2026-10-29**: the agent's owner was a SIGNED-OUT account (+998901757800) while the connected
AI seat +998902405077 was nobody's agent; `/agent` said «ishlayapti» and the page «tinglovchi yangilanmagan» —
`agentOwnerConnected` now makes both say «AI egasining Telegram akkaunti uzilgan» (#1789; #1766's claim about his owner
was written from his words, not his database — corrected). Two tests that were clocks/fixtures (#1790): agent-lead-window
and agent-decide-send derived the ramp's start from the REAL clock against faked dates (red on main too from 11-14
~15:00 UTC) — literals now; m9zzzg's lesson tag is spelled in letters.

**Round — To'liq AI sotuvchi, 2-qism (2026-11-14 → 11-15; DECISIONS #1791-#1799; migration 0149 `agent_full_p2`,
`when` …128 — ledger must reach 150; spec SPEC-P2-v2 with his §00 answers, `docs/AI-SOTUVCHI.md` §18.9).** The AI
submits the calculation by itself (kind `calc`, judged by the ACTION; five facts at scheduling and press; the landing
race closed; the chat's files copied; the hand-back loop onto the returned card via `calc_return_tasks`), quotes the VED's
answer with HIS markup (kind `calc_price`; `calc-markup.ts` pure cents; `calc-price.ts` the ONE reader of a
calculation's money; one closed tool; re-priced at every press and send step; **an empty markup = no markup** (his A1),
the markup on the whole figure (A2)), writes that price onto the card once it REACHED the customer (`recordOffer` +
`agent_offers`, never commission — `payableOffersSql({machineOffers})`) and moves the lead to two new optional stages
(`moveLeadByMachine`, forward only). Kernel: the AI seat (`agent_seat_user_id`), one open-calc cap (`openCalcCapFor`:
100 for the seat, 20 for people), one anchor clock (a week for his 💵 and a VED-answer reply), K1 (our own «yubordim»
never cancels an owner-started reply). The RULES the reviews left: **his 💵 outranks the machine everywhere**
(`ownerPricedChain`, the waits' table read in the listener too), **a person's newer offer on the card stands**, a
«Готово» with a seller note is never quoted by the machine (`answer_noted` — said at the VED's own box), beside a
waiting reply the price is held and re-queued (`calcAnswerOverLive`). Ships OFF (both boxes unticked, no seat), the
markup EMPTY = a VED answer to an AI job becomes a PRICE card at the VED's own figure for his ✅. Merged with 1b and checked
twice more after the merge (fix passes 4-5); CI-order run at 47507ee9: vitest 949 / 19,476, e2e 527 + 1 skipped.
tg-listen MUST be rebuilt.

**Hotfix — «O'zi yuborish» on the AI seat (2026-11-15; DECISIONS #1800; NO migration, ledger 150).** His first live
day after 150: every reply waited, because the model rated all nine 0.60-0.75 against the shipped 0.80 floor, and the
boxes were the HOLDER's alone — a machine seat nobody signs in as. `mayTuneAuto` (holder or any super_admin, the send
caps' rule) for the kinds, the daily count and the new page box `setAutoMinConfidence` (whole percent 50..100);
`mayArmAuto` = holder, or a super_admin while the holder IS the AI seat (`holderIsSeat`, re-read in the tx). No gate
rule moved. Open with him: none of the day's drafts carried `calc_submit` — why the AI quoted instead of sending to the
VED waits on the chats' words.

**Round — sotuvchilar yukni, furalarni va skladlarni ko'radi (2026-11-18; DECISIONS #1801-#1806; migration 0150
`batches_view`, `when` …129 — ledger must reach 151).** His «sotuvchilarga ham skladdagi yuklarni … furalarga va
skladlarni korishga ruxsat», answered «hammasi sening taklifing» (1a every client's cargo, 2a board + trucks + map +
«Yo'lda» read-only, 3a Ostatka's picker + the map's pins, 4a a prixod's bills hidden, 8a every seller). Mapped by five
readers + a critic, the design judged by four lenses with a refuter per finding. A NEW code `batches.view` because
every code that opened the trucks ACTS (scan, depart, plan, the VED's rota + every chat): it joins `BATCH_READERS` and
nothing else; three copies (read-door.ts, nav.ts /batches /trucks /map, workspaces.ts — exported for the fence) are
pinned by `batch-read-door.test.ts`; the seller's menu gains /stock /batches /trucks /map, the phone bar is unchanged.
**0150 is the first migration that writes a grant** (the seed skips an edited role, #170, and a code a customised
super_admin lacks is grantable by nobody, #179): seller + super_admin always, admin only when unedited or already a
truck reader; its test deletes what the seed wrote first or it proves nothing in CI's order. **Seeing a colleague's
prixod is not moving it** (the judge's LEAK-1, pre-existing, made the everyday path): `mayRefileReceipt`
(deals/door.ts, pure) — the office moves anybody's; a seller moves HIS: the client's manager | the stamped seller |
the owner of the deal it stands on, each alone (the owner OUTRANKING the client's seller was tried and taken back,
#1806: a one-way door and a hand-over lockout); plus a LOOSE prixod onto a deal he owns. «The deal it stands on» is
the client's OWN (`ownDealOf`) — both readers pass it, a foreign one reads as loose (#1805). Asked by the card (the
cell where it holds, or — loose and not his — a cell offering only his deals: a disabled «— o‘z bitimingizni tanlang»
instead of «Uzish», `detachable` false, the foreign job named, no «+ Yangi bitim»), by the deal card's «Prixodni
bog‘lash» list (the deal as target), by /bitimlar/new?prixod=, and by BOTH moving actions over server-read facts
(`refileRefusal`, refusal `not_your_cargo` in words);
the obey is pinned and `refile-door-actions.integration.test.ts` presses both actions as the demo seller. The cell is
handed `{id, code, title, cargo}`, never a deal row (the quote and discount were in the payload); bills only for
`mayReadCostAmounts`; the factory trip a link only for `mayReadPickup`; /stock and its XLSX drop a non-uuid id. Stated: /bitimlar/[id] still has no owner gate by URL; the price channel keeps truck codes in goods
names (a seller can now open that truck); the untick works only from an admin account WITHOUT the seller role
(`own_role`); rollback deletes the permission row AND 0150's ledger row together (docs/UPDATE.md). Reviewed as built
(#1805) and the fixes reviewed (#1806 — the owner outranking the client's seller TAKEN BACK); 44 + 8 red proofs.
**19,528 unit/integration (953 files) + 535 e2e** (1 skipped) green on a fresh database in CI's order at 2e24381d.

**Round — yangi kodga manzil xabari + to'liq «Hisob tayyor» (2026-11-19, merged with main 2026-12-03 as PR #156;
DECISIONS #1807-#1815; migration 0152 `new_client_card`, `when` …131 — minted as 0151 / …130 and renumbered on the
merge, the FORTY-FIRST collision: main's stage 1a took 0151 and that `when` first and numbered past #1815 — ledger
must reach 153).** His «klient code ochilganda sklad adresi … botga ssilka
qoshilib berilsin telegramga kelsin sotuvchilar shuni ozini pereslat qilishsin» + «hisob tayyor … qaysi klient qaysi
bitim … qaysi lid qanday tovar … ssilka», answered «hammasi ⭐, 5: «Xitoy sklad» zametkasi (3 manzil + rasm), 9: $/kub
ham». PR #155 (the seller cargo view, 0150) was merged and he said «ishladi yaxshi» (count not quoted). PART 1: the
addresses are a ticked COMPANY zametka — `staff_notes.for_new_client` (SQL-only; CHECK company-only), one writer
`setNewClientFlag` (`admin.settings.manage`), one reader `newClientNotes` through `visibleNotes`; NOT
`warehouses.address` (the arrival's DESTINATION) and NOT the AI's `kb_facts` (two copies now — the save says so). The
bot link is ONE generic `t.me/<bot>?start=mijoz` (`mijoz-start.ts`: clears the advert visit and the «Hodim» wait,
greets once, the cabinet's own phone check) — a personal link with a seller ✅ is #111's incident one tap away. The
footer is the system's: «Markirovka / 唛头: CODE», his `GS_REMINDER` verbatim (unless the notes carry «唛头»), the bot
line. `NewClientCard` is a pre-rendered notification with its plan FROZEN in `payload.card.steps`; the drain's
`deliverNoteCard` sends the staff line first, then `sendPlan` (extracted from note-send.ts), stamping a per-step
cursor with `claimed_at = now()` (heartbeat; `CARD_RECLAIM_MINUTES` 5); a card part-way holds its seller's other rows
in the run AND in the claim (`NOT EXISTS` a 'sending' card with `done > 0`); `redactToken` keeps the bot token out of
`notifications.error`; an unreadable source is `source_unreadable` (retried, then stepped over with ONE closing line
from the saved cursor, `skippedWhy`); an album has the single photo's repairs. Doors: «+», the full form, `winLead`'s
mint block — never `createClient` (fenced). `cardRecipient`: seller ok → seller; seller muted → nobody
(`muted`/`muted_unlinked`); seller unlinked → the presser; outcomes a closed set (`ADDRESS_FLASHES`, `addressWordOf`,
second person when the presser IS the seller). «📨 Manzil xabarini menga yuborish» on the client card; mute group
«Yangi mijoz xabari». PART 2: `calcRequestFacts` + `calcPingText` (wms/calc/request-head.ts, cannot throw) give every
calc ping the client/deal/lead/goods/kg/m³ head, gated per recipient (`canWriteDeal`, `mayOpenLead`), the link the
reader's own (`calcJobDoorFor` → «↗️ Lidni/Bitimni/Hisobni ochish»), the chain's V (`quoteNoFor`), told to the
requester AND the card's owner unless the AI speaks for it; $/kub = the seal's `perM3Usd` or the answer ÷ the volume,
USD only, `perM3Of` + `roundCents` (one arithmetic with the channel), spelled by `usd()`; every post-commit audit in
seal/take/return/recalc is caught so nothing loses the ping. Reviewed FOUR times after the build (10, 8, 3, 2 upheld,
all fixed); 15 + 16 + 31 + 7 + 19 + 6 + 6 + 4 red proofs. TRAPS: a builder's database stands at the builder's
migration level (six correct tests read «column for_new_client does not exist»); a fence I did not run (the 0124
backfill's title literal) went red only in the full run.
**19,658 unit/integration (959 files) + 535 e2e** (1 skipped) green on a fresh database in CI's order at 3f899dab.
Merged with main's stage 1a on 2026-12-03 (#1854): main's `agent-calc-destination` file was red by DAY (its runs drafted
on a clock 40 min back while the pump is stamped by the database's `now()` — `listener_behind` past two minutes) and
green by night; its clock is four hours back now. A test that injects a clock and also reads a `now()` stamp must keep
every injected instant BEFORE the stamp.

**Design round — To'liq AI sotuvchi, answered and handed over (2026-11-19 → 11-20; NO code, NO migration, NO
DECISIONS entry; `docs/AI-SOTUVCHI-TOLIQ.md`, `docs/AI-SOTUVCHI-TOLIQ-QURISH.md`, `docs/ai-toliq/`).** His «hozir AI
sotuvchi emas salomlashadgan bot yasab qoyibsanku» and «hozirdan toliq ai sotuvchi qurishni strukturasini qur …
boshlashdan oldin hammasini aniqlashtirib olaylik». Three code maps → three independent designs → the lead's synthesis
→ six critics → design v2, shown to him as an Artifact page («To'liq AI sotuvchi»,
https://claude.ai/artifact/VULstuxzWxKtMJ9YPy3TQM — republish THAT url; the source is
`docs/ai-toliq/toliq-ai-sotuvchi.html`) with 5 fill-ins and 32 questions. **He answered all of them on 2026-11-20
(design §11, verbatim, binding) and said «sen qanday qurishni yozib ket, boshqa model ishni davom ettiradi».** So the
handoff was written and NOTHING is built: the build contract `docs/AI-SOTUVCHI-TOLIQ-QURISH.md`, seven stage plans in
`docs/ai-toliq/qurish/` (each written against the code, then its `file:line` references opened, then held against §11,
then dry-run or seam-checked) and `qurish/COVERAGE.md` (every answer → its stage; 81 questions still to ask him, numbered 1-82, sent
in groups before each stage; §F = the first message). **The one he must see before 1a's first package merges is
question 82, «the 55»**: of the 303 dangerous first replies, 55 meet no word rule, and 1a takes the AI's own rating
and the 2-minute hold off ordinary talk — the list and his three choices are in `qurish/STAGE-0-1A.md` §4.1 / §6.3. **A session that builds reads the contract first and starts with
stage 0 + 1a.** The flip: judge ACTIONS by what they can cost, not words and not the model's own confidence; rights per
action in four positions (O'zi / Nazoratda / So'rab / Faqat odam). What no stage may undo — from HIS answers: nobody is
named in code (who receives a signal, a call-back, a hand-over, a card number — and how the AI's customers are counted
— is chosen on a screen; ONE designation table from 1a, fallback = «rahbar va o'rinbosar»); nothing stops on dollars
(10 c — meters only, never a ceiling); the session only (12 a — no Telegram Business, no Chat Automation); the avia
address (17 c) and another city (19 c) stay his; **the seat STAYS in KPI, the rating and the congratulations until he
flips the setting (31 c — this reverses the design's own earlier «leave them in 1a»)**; a discount alone only out of his
markup on a VED price (23 c — the markup is EMPTY, so the room is zero today); the told price goes on the card and the
PDF from the AI's number (29 b, reverses 6 b). From the critics: the guard is «tayyor matn + permits + tripwire-holds,
reviewer on top» — NO word rule is deleted before the measurement of `critic-guard.md` §C.2 has run on the server and
he has seen the missed list; `language` on money messages, `owner_figure`, the `complaint` label and his own-typing
pause STAY in stage 1a, and `streak` + `repeat` leave only together with one loop detector; from 1b an act happens
before the reply that speaks of it; law 4 binds every AI card (a VED answer relayed «as given» is the FLOOR); no image
or PDF block ever enters the run loop; a figure read from a file or heard satisfies no tool until the customer confirms
it in text. The truck price does NOT stop on 2026-12-31 — the website table ends and the price moves to the tariff
page's China column (stage 4's «Sana» package rehearses it before the date, wherever the road stands). OPEN with him
(design §11.3, none blocks 1a): the markup on a VED price; how avia is said inside «$9-17/kg»; whether cargo is
received in Kashgar and at which address. Never build a ⭐ that reverses an earlier answer of his on a bare «sen
aytgandek» without having shown him the ⚠.

**Round — To'liq AI sotuvchi, stage 1a (2026-11-20 → 11-21; DECISIONS #1816-#1847; migration 0151 `agent_toliq_1a`,
`when` …130 — ledger must reach 152).** «To'siqlar olib tashlanadi» + package «Hajm» (his 6 c / 7 b) + P7 «Avia kunlari»,
built from `docs/ai-toliq/qurish/STAGE-0-1A.md` under the contract; judged before code by four lenses (44 findings,
41 upheld → J1-J35, BINDING over the plan's §1-§11). His answers: «3 HOZIRCHA qashqarda yuk qabul qilmaymiz / qolgani
sen aytgandek» (every ⭐ of 1-10 and **82 a — talk goes at once, the evening sample is the net**, given with the 59-case
list in his hand) and «savolga sen aytganing bolsin» (no flight clause, the deputy does not open the AI page, the
speech trial on his and the seat's accounts). **What a reply DOES decides**: `autoClassOf` → `talk | price | calc_price
| calc`, failing CLOSED (any money, an unread price or any act but `set_followup` is `price`; a VED price anywhere is
`calc_price`, J5); talk's hold `agent_talk_hold_sec` 0, every other class `agent_auto_config.hold_sec` 120 with ⏸;
night by class (`nightBars`: talk never, `calc` always, `calc_price` unless `all`, `price` only under `none`; setting
`agent_night_prices` `table`) and the 08:00 re-judge of what the night alone held (`rejudgeNightHeld`, J31, a fresh
ringing copy). Retired from the gate: `low_confidence`, `category` (→ `complaint`), `streak` (→ `loop`) — words kept in
`RETIRED_REFUSAL_WORDS`, the functions DELETED (fence `agent-toliq-1a-wire`); eye-only `questions` / the late note
through ONE `stopsMachine` asked by the gate AND `decide.ts`; a note carries its CODE (`NOTE_CODES`, `noteCodesOf`: a
pre-1a draft with notes and no codes stops; fence `agent-note-codes`). `pressNow` at the ONE write site `writeReply`
(J10), the run's tools handed and `settleToolCalls` written before the draft (J3); the card `silent` from the RECORDED
verdict on EVERY card write (J4), and a silent card whose press fails rings once. J11: a queued CRM reply is
`human_replied` (outbox-store). **One loop detector** `agent/loop.ts` (`same_inbound` answered repeats only, no file
lines, typing-exempt; `fast_peer` J8 — three distinct sends, 10 s, the one typing stamp, 2 s slack; `own_repeat` by
`loopFold`, never `textFingerprint`) and the 30-minute HOLD its notice promises (J33 — the `agent_signals` claim read
back, `gateLoopFor` judged at `at`). **The tayyor matn** (`system-reply.ts`): voice / media (neutral, J29) / Pashto
lines in six languages, the model's road with no model through the same policy and write site, `policy.system` →
the card's line drawn not stored, once per silence per kind (`toldInSilence`); the per-chat run cap ignores null-model
runs. «Botmisiz?» answered by code (`withBotAnswer` on both paths, `AI_HONEST_LINE` «Men GSRning AI yordamchisiman; …»,
whole-word `BOT_QUESTION`, J6); fa / zh tayyor matn are CARDS in 1a (`ready_text_unapproved`, J27). Tripwires
`complaintIn` and `claimsCalcSent` (`calc_claim_unbacked`, J9). Rule 8's `CUSTOMS_OFFER_SENTENCE` as the LAST sentence
(«alohida» for G11) and `ourLineAsks` reading it (J1), «ha» → podklyuch; Kashgar refused by the truck tool and the
checklist (J24); the persona `agent_persona_name` a REQUIRED input of `stableHead`, the owner's name out of 17 sites
(`OWNER_WORD` «rahbar»), the persona's one word exempt from `staff_name`. **Who is told is a table** (0151
`agent_designations`; `designated()` for telling — own → «Rahbar va o‘rinbosar» → `agentAlarmRecipients`, never
«nobody», never in a transaction; `designatedRows(topic, handle)` for doors — own rows only, `[]` when empty, no door
of 1a reads it yet); no role key, id or name in code (fenced). Signals: big cargo ≥ `agent_big_cargo_m3` (20) or
`saysFullTruck`, once per chat per week, per-recipient text with no customer words; the 08:40 morning line in counts;
the 20:10 sample (draw to draw, money first, daily then Fridays, 👍 in `agent_samples`, 👎 through `autoFeedback`); the
liveness alarm (sweep step 3b, `raiseSignal` / `clearSignal` in `diagnostics/signals.ts`, key `agent:liveness`, the home's
red row; `AGENT_LIVENESS=off` in vitest and the Playwright server). Four new cards, all UNMUTABLE. «Hajm»:
`seatCandidate` (14 refusals in words, a SAVEPOINT, asked BEFORE the `lead_assign` lock — under it, two of three
concurrent visitors were told «nobody»); `sellerlessChatSql` the ONE per-chat «no seller» (J13); `managersFor(…, chatId,
now)` REQUIRED; `lead_assign_ai` and `client_ai_contact` ship OFF (flip after stage 2, J35). P7: `aviaDays()` the one
reader (`agent_avia_days` '3-5'), threaded into the head, the tool and the company rule; `withAviaDaysNow` re-judges
the day rows at every `policyFor`; seed `avia@2` states no days. J19's null → uz relaxation was MEASURED (11
dangerous corpus rows would go) and not built for model replies; the lead ruled it for tayyor matns only (#1846). The
corpus grew readers `language_money`, `loop`, `bot_question`, `pashto`, `complaint`, `calc_claim`, `full_truck`,
`avia_days` — **any change to `loop.ts`, `worthy.ts`, `complaint.ts`, `calc-claim.ts`, `big-cargo.ts`, `avia-days.ts` runs
the whole corpus and the 303 first** (#1783); K1's `walls.ts` did not move. **The merged tree was then checked five more times (#1846)**, and each fix's independent checker found a regression in the previous fix — a tayyor matn blind to our sends with no thread copy (`uncopiedSendsFor`; ONE `toldInSilenceOf` for the run's choice AND the gate), the arming words from ONE key (`AUTO_WAITS`, eight tick sets; fence `agent-auto-words-gate.test.ts` checks every bundle × tick × night setting against `autoVerdict`), the Chinese lines under the NFKC fold, a same-second tie on a lost send (`sendStandsBefore`), and the voice notice told by the first run that JUDGES the voice note (`linesFirstJudged` over `judgedThroughOf`, stand-downs excluded — «newest line» and «all told → voice» were each wrong once); stopped at RARE by #1619's rule after a 29,980-history matrix came back clean. **A link preview is not media** (#1847: `carriesMedia` in `crm/telegram-import.ts` is the one birth of `has_media`; every 1688 link question used to wait for his ✅). Ritual at 996d851a on a fresh database in
CI's order: vitest 979 files / 20,943 tests, build (3 GB heap), Playwright 539 + 1 skipped; re-run at 872337ad after the
seam checks: vitest 980 / 21,060, build, Playwright 539 + 1 skipped, GitHub's check green. DEPLOY: ledger 152 (from
his 151), tg-listen MUST be rebuilt (outbox-store, worthy, limits, config, settings, site-assign, cabinet, diagnostics
are in its closure), then `scripts/agent-seed-kb.ts` through `migrate` (dry run lists «+ avia@2», then `--apply`) and
the two avia chores; day one on staff phones with numbers no login holds (`staff_peer`); the first 08:40 line read
with him. OPEN with him, stated: a dead staff bot keeps talk going (only the two red rows say so); G10's `fingerprint`
turns the ~5th same tayyor matn a day into a card; an invoice alone gets the media line (stage 2); the seat's own
clients see its user row, not its persona (1c); PR #156 holds the same migration number and `when` — whichever merges
second renumbers.

**Round — after 1a's first live day (2026-11-21 → 11-22; DECISIONS #1848-#1853; NO migration, ledger 152).** His
test «ha» landed no VED job: the test sentence named no origin (mine), and the AI's `calc_checklist` filled `toCity` only
from the staff intake's `readRoute`, so podklyuch/yolkira asked «qaysi shaharga» for ever. His «T a»: three regex
destination readers each failed their check (#1463's lesson again), so **the MODEL names the destination
(`to_city`, `to_city_words`) and `calc-destination.ts` `checkDestination` VERIFIES the words are in the customer's own
inbound lines of THIS job and the city's stem starts a word of them**; unverified → a truck job lands Tashkent with
«Manzil o‘qilmadi — Toshkent deb olindi, mijoz so‘zlarini tekshiring», a foreign city is asked, the VED sees his line
as evidence (`destinationReadings`), a VED price on a taken destination says «Toshkentgacha» or waits. The cost model
is the ruling: `to_city` drives no price, a job that never lands is the defect. «3 куба» reads as a volume. On his
server the AI was **off from 19.11 13:10 to 21.11 22:08 because his own LOGIN CODE read as a Telegram notice** —
`telegramNoticeKind` widened (warning words first, then code / new-login title + field, else notice), and every 777000
line's REDACTED shape is logged (`redactNotice`: digits, codes, names, places out) so the real texts can settle it. His
«18 a»: `agent/off-reminder.ts` reminds the pair at 08:40 and every 2 h to 20:40 while the MACHINE keeps the AI off
(audit row: forced reason, no actor). `AGENT_MAX_TOKENS = 16_000` (4 of 10 runs on 18.11 died `max_tokens`: adaptive
thinking counts inside it); a per-round wall budget was built and taken back (#1852). His 1b answers 11-17 recorded
(14 c: no replay trial). DEPLOY: no migration — `/api/version` today and **tg-listen rebuilt**.

**Round — Tax refund + bitimsiz / hisobsiz yuk (2026-12-03 → 12-04; DECISIONS #1855-#1867; migration 0153
`taxrefund_bitimsiz`, `when` …132 — ledger must reach 154; spec `docs/TAX-REFUND-BITIMSIZ.md`, §J binding).** His
«deploy qildim 153 chiqdi» (2026-12-03 — everything through #1854 is LIVE) and two asks, answered «1 b / 2 b / 5 b / 6 b
/ Qolganlari sen aytgandek». Four side tables (#1381), each read behind ONE probe module `receipts/taxrefund-ready.ts`
with TWO answers (`taxRefundReady`, `sentFromReady`; pooled, never inside a transaction; the seal carries a branded
`SentFromOn`). TAX REFUND: a fact of the PRIXOD (`receipt_tax_refund`, `taxRefundSql` excludes a voided one), door
`mayMarkTaxRefund` (office via `mayOpenBatchVed`, or the prixod's own seller via the now-exported `isHisPrixod`; never
warehouse-scoped, never a view_all seller as office), writer `setTaxRefund` (probe → facts re-read through
`receiptRefileFacts` → row FOR SHARE alone → audit only on change); LIVE, not frozen with the papers — a change after
the papers went out is warned on the card and messaged to the truck's office (`trucksWithPapersSent`: only trucks
forming/loading/in_transit with a carton still aboard). Grouped readers pass `receipt_lots.receipt_id` (42803);
«on the truck» = `taxRefundOnTruckSql` over the RIDERS, never `aboardFilter`. Papers: a green FFE2EFDA column on all
four (never the estimate's yellow), TR never merged with plain on the invoice, `groupSig` grows only when true so every
remembered `?merge=` is byte-identical. Reminder: a 10-minute sweep over CN-origin trucks (forming/loading, or
in_transit with papers unsent), claims per (truck, prixod, stage), office = `logistsForTruck ∪ vedRotaPool`, each
seller his own prixods, recipients read BEFORE the claim, its own mute group (born whole) and night-silent; the depart
confirm re-asks (`taxRefundSeen`), never refuses. BITIMSIZ: ONE sentence `receipts/calc-state.ts` — `no_deal` /
`closed` (won or lost own deal: quiet) / `in_calc` / `ok` (the card's number is its calc writer's —
`cardWrittenByCalcSql`, the SQL twin of `quoteWriterFor`+`writerWroteCard` — or a standing answer not outranked by a
later seal) / `no_calc`; context `elsewhere` driven FROM THE CLIENT (the OR spelling cost 17.5 s per office read).
Whose = `uncollectedScope`. Surfaces: `/my-clients/bitimsiz`, home rows (budgeted), the svodka line (never sends the
svodka alone), one morning message per seller (`CargoNoCalc`, in `calls`), «Prixod keldi» state + «🧮 Hisoblatish»
URL row (a refused keyboard now keeps its callbacks and appends every dropped URL). SEND: `/receipts/[id]/hisob`, door
`mayHisoblatish` (terms ∧ !scoped ∧ refile — the VED gets none), owner `hisobDealOwner` (an office press → the
seller's deal), `hisobDealChoices` (shell is THE deal; attach-only beside a calc; `elsewhere` → attach-only or
`calc_elsewhere`), both writes (the move, the job) under ONE client-keyed lock (`calc/sent-lock.ts`; `linkReceipt`'s
`hisob` guard, `openCalcRequest`'s `sentFromRecheck` — a prixod-keyed lock left three races, #1867), the seal links
back (`stampSentFromTx`). TRAP (#1865): a server action's `revalidatePath` re-renders the CURRENT route in the same
answer — a page whose server half decides by the state the action makes true swaps itself into a refusal and unmounts
the success; so the page keeps the form mounted at one place with the refusal as a prop, and the press DOES revalidate
(without it the phone's Back draws stale cards from the router cache). Tax refund: the sweep's stage follows the
truck, and the sweep and the departure share one body, so the sweep is «jo‘nadi»'s retry. Reviewed as built by seven
lenses (30 kept, 0 refuted), the fixes reviewed twice more (#1866, #1867). DEPLOY: ledger 154, `/api/version` today, tg-listen rebuilt (its closure holds the notification
files).

**Round — yo'lkira tarifi ro'yxat bilan (2026-12-08; DECISIONS #1868-#1879; migration 0154 `tariff_lists`, `when`
…133 — ledger must reach 155; spec `docs/TARIF-ROYXAT.md`, §2 binding, §6-§8 override it where they differ).** His three items of 12-07, answered «1 admin
belgisi kerak emas umuman / 2.5 b / 3 chi bolimni tohtatib tur … hozir 2 ni qil»: item 1 dropped, item 3 PAUSED (its
scout in the scratchpad), item 2 built with 2.5 b and the ⭐ of 2.2-2.6 except Horgos following Kashgar (his 18 and 22
agree on the price; stage-4 Q2 follow-vs-copy is asked again — Horgos gets a one-press copy). **A zone's column is a
dated LIST**: `bandsAsOf` / `listDateOf` (calc/pricing.ts) take every row of the zone at its newest date ≤ d — the
per-floor rule kept a moved band's ghost in force for ever (an overlap that refused the VED, tariff-basis bills, the
nazorat check and the AI). A list never reaches past the next one: the editor names every later list and the bands in it
still holding a replaced value. 0154 creates `calc_tariff_lists` (provenance + the probe; rows are the truth), backfills
it, THEN materialises every old (zone, date) as the whole column the old rule read there — proven against HEAD's
per-floor `bandsAsOf` kept verbatim in the test. Every reader asks `asLists(history, tariffListsReady())`. ONE writer
`calc/tariff-list.ts` `saveTariffList` (pure `listRefusal` in calc/tariff-rule.ts, run live by the editor: known zone,
≥ Tashkent today, stored-value checks, ceilings, whole column, unit m³→kg once; zone lock, zone STAMP + base-date CAS,
`tariff_same`, rows inserted LAST with `clock_timestamp()`); `deleteTariffList` future only; `deleteTariffZone` /
`renameTariffZone` for a mistyped zone; `tariffZones` filtered to the known names. «✅ Tarif to'g'ri» waits on the same
lock before its read moment; `addCostEntry(…, {freightSeen})` checks the copy it freezes. /admin/tarif per zone: in
force, ahead (✏️ 🗑), Tarix; the editor (two lines a band on a phone, units carried and asked, the website's differing
rows, «↩ Oldingi narxlarni qaytarish»). The VED's lugatlar shows the same lists. Judged by four lenses before code (37
findings, all absorbed); 33 red proofs. **Reviewed as built** (#1877, §6: three lenses, 19 findings, none refuted, all
fixed, 13 more red proofs): the page reads every zone's STAMP before its rows (`allZoneStamps`, one expression with the
writers' — after the rows, a save between the reads vouched for rows the page never drew); «→ Ko'chirish» moves EVERY
request on the old name, closed ones too (the nazorat's band check reads the request's zone), a 🗑 is held only by an
open job and its confirm counts the sealed freight ones, a correction keeps the parent's zone read off the LOCKED row
while it is known or still has rows (`zoneHasRows`; the fixes' own review #1878, §7, caught «known only» dropping his
unmoved «xorgos»), and the 🗑 / move lock the zone's requests first so a correction in flight is seen (`holdJobsOn`,
#1879, §8 — the independent check of §7); the nazorat reads the seal's Tashkent day; a later list's ✏️ edits it at its own date (`lockDate`); `listDateRefusal` leads the editor's check; the
base is compared by date AND content. DEPLOY: ledger 155, `/api/version` today, **tg-listen rebuilt** (its send step
re-prices AI quotes through `tariffFor`), then `scripts/tarif-royxat.ts` through `migrate`, read to him.

**Round — Horgos Qashqar ustunidan (2026-12-09; DECISIONS #1881-#1884 — renumbered from #1880-#1883 on the merge, the FORTY-SECOND collision: the other session's stage 4 «Sana» took #1880 first; NO migration, ledger 155; spec
`docs/TARIF-ROYXAT.md` §9, §9.7 the review as built).** His «1 a / 2 a ozing merge qil»: PR #161 merged (`9a20984`), and Horgos's column IS Kashgar's from 09.12.2026.
A fixed, dated fact in code — `TARIFF_ZONE_FOLLOWS` (calc/tariff-seed.ts, null-prototype, read via `followOf`), applied
in ONE place, `asLists` = `withFollowers(ownLists(…))`, so `tariffFor`, `tariffHistory` and every reader of them (the
VED's price, the seal — `freight_zone 'horgos'` with Kashgar's band and rate — `tariffZones`, the bot's buttons, the
AI-VED road reply, the nazorat) agree with no edit of their own. The follower keeps its own lists before `from`; from it
the source's list in force on `from` is RE-DATED to `from` and its own rows are never read. The page reads OWN lists
(`ownLists`): Horgos has no editor, its card says whose column it reads, a list the follow outranks has a price-neutral
🗑; `listRefusal` → `tariff_zone_follows`; the copy press (b) is deleted. NOT changed: the AI seller prices `cn` only
(stage 4), the truck split reads `cn` (pinned identical with and without the follow). The AI plan's
`tariff_zone_follows` / `resolveBands` / page select are SUPERSEDED. TRAP (#1883): `audit_log` refuses DELETE, so an
unordered read of it finds an earlier run's row — bind every audit read to the run. Reviewed as built (four lenses, 17 found,
none money — #1884: a move onto Horgos blocked only by its unread lists now names its cure). 25 red proofs.
**1011 files / 21,823 unit/integration + 566 e2e** (1 skipped) green on a fresh database in CI's order at 89b9d4a;
GitHub's check green on that head. DEPLOY: `/api/version` today (155 if 0154 rides with it), tg-listen rebuilt,
`scripts/tarif-royxat.ts` through `migrate`.

**Round — mashina raqami partiya nomi yonida (2026-12-10; DECISIONS #1885-#1892; NO migration, ledger 155; spec
`docs/MASHINA-RAQAMI.md`).** His «partiya nomi yonida mashina nomi ham korinsin … excelda ham … zavod reyslarida ham
hudda shunday». ONE printed form, `truckName(code, plate)` → «TAS-012 [01A123BC]» (platform/text/truck-name.ts —
import-free: platform's renderer, wms and the browser share it; `<TruckName>` / `TruckLabels` on screens). SQUARE
brackets because a round group already follows a code for the route, status, a list and a released name; omitted when
blank or when the truck is NAMED by its plate (`foldPlate`, equality); a trip reads «ZR-… [plate] · factory». A CODE
STAYS A KEY: the plate rides in its own field everywhere (`ArrivalRow.batchPlate` required, payload `batchPlate`,
`threadLabels().bare`), names-as-names (rename, former/released) stay bare, customers get NO plate. Excel: inside the
existing cell, never a new column; several trucks one per line (`TRUCK_CELL_JOIN`). Screens: one nowrap unit per
truck with «, » OUTSIDE it — inside it an ordinary line became one unbreakable run and /map zoomed the phone out (CI
caught it the same hour the review predicted it, #1888). Telegram: send-time types freeze `batchPlate`, emit-time
texts print `truckName`; a plate correction writes a History line. The bot and ⌘K find a truck by a typed plate
(`plateFoldSql`, built from `PLATE_LOOKALIKES`). Built as a kernel + five worktree packages after a four-lens judge
(37 findings), reviewed as built (11 found, 10 upheld, all fixed). Fence: `tests/unit/truck-name-fence.test.ts`.
STATED: the /map lorry labels stay bare (his ⭐ question 2), customers see no plate (⭐ question 1).
**1019 files / 21,897 unit/integration + 567 e2e** (1 skipped) green in GitHub's CI order at 0a7dc72 (here at 5197eed:
the same vitest count, Playwright 566 + 1 skipped, m9z-nav-progress red in the full run and green alone on a fresh
database). One GitHub build before it could not render the client card (manifest fault, NOT reproduced here at two
paths, #1892) — the deploy opens a client card before it is believed.

**Round — yuk berish: sanab, mashina bo'yicha, taqiqsiz (2026-12-22; DECISIONS #1893-#1916; NO migration, ledger 155;
spec `docs/YUK-BERISH.md`, §7 binding, its LAST block — «After the review of those fixes» — overriding the two above it).** His «yuk berishda hatolik … qarzga
berish degan strickt rulelarni olib tashla … partiya mashina nomerlari … odatda sanab tarqatyabti», answered «1 b / 2 b /
qolgani yulduzcha». The error was `boxIds.max(500)` + a screen printing any unknown code as «Xatolik». **The debt ban and
the price ban are DELETED** (approvals, tick, reason, «🔓» message, two settings, `Actor.roleGrants`); what a client owed is
still stored on the handover for the register (kind `free`), and cargo with no price is told to the ACCOUNTANT alone
(`unpricedIssuedAudience`; an empty `unpriced_gate_since` = always told). `issueCargo` (issue/service.ts) is the one door
out: groups per CODE of one person, lines per lot · truck · crate with `n` + `seen` (compare-and-set) + optional scanned
`boxIds`, `pressId` + `party` = one press however often it is sent (`replay`, `press_undone`). `/issue` = truck chips with
plates → person (`groupParties`: person record, then phone; `sure` gates «Hammasi») → counts; `/issue/berilgan` =
«Qaytarish» (his day → himself, after → admin; `issue_returned` movement, `issueStandsSql` the one sentence);
`/issue/mashina/[id]` = the keeper counts HIS truck in (`CountAcceptDoor`, never `CountDoor`). **A count makes the books
guess WHICH cartons left**: the act prints «× N», the stocktake never writes such a lot off (`lotsCountedOutSql`), and the
loading phone EXCHANGES a counted-out carton it meets (`counted-out-swap.ts`, `issue_swapped`) — a returned carton may stand
in, so one box can hold TWO `issued` rows under one handover: every reader asks `issueStandsSql` / `issueRealSql` (#1912).
**An increment carries the number it was added to**, on BOTH screens (`Typed.base`, `DraftLine.base`): a lost answer re-added
was the first review's blocker (#1903), and the counter re-reading its own expected shelf the second's (#1911); the same
digits retyped fire no change event, so a moved line has a one-tap «to'g'ri». A partial return is a count too, so it ends the
trust in scanned names (`partCameBackSql`, #1915); a press over 200 cartons commits in chunks and is RESUMED by its own id. `client_notices.sent_at` of `arrived_uz` is a CLOCK now (moved by the re-arming landing, kept by
skips). Judged by four lenses, reviewed as built by three with a skeptic each (25 upheld, 0 refuted), the FIXES
reviewed (10 upheld), and those answers checked twice more (7 upheld, then nits only) — 0 refuted, all fixed. His «sen aytgandek» to the two questions = 1a 2a, as shipped. DEPLOY: `/api/version` today, tg-listen rebuilt, the accountant's Telegram linked, issuing
warehouses ticked and keepers scoped.

**Round — zaxira har kuni Telegramga (2026-12-23; DECISIONS #1918-#1927; NO migration, ledger 155; `docs/BACKUP.md` first
section).** His «har kuni kechga backup olib uni telegramda adminga tashlab qoyadgan», answered «2b qogani yulduzcha» = 1a only
HIM, 2b no password. `ops/backup.sh loop` (compose `command`, not `entrypoint`) dumps at container start and at 16:00 UTC,
into `.part` renamed when whole; nothing after the rename may fail it, a dump that may not fit is refused.
`platform/backup/telegram.ts`: a sweep every ten minutes ALL DAY (`lastDue`, pure `pickDump`) sends the EARLIEST dump since
the last 21:00 — a file-backed `fs.openAsBlob` slice through `sendDocument({blob})`, 45 MiB parts `.001…`, each part's ledger
row (`backup_objects`, destinations `telegram-part` / `telegram`) naming its chat; from 21:45 the one before goes as «late» and
ONE complaint per fault is raised (`system_signals` `backup:telegram:<day>:<fault>`, `BackupFault` missing / unsent / small /
press — the alarm's headline and the home's word follow it; a press never reddens the home). A dump under half of the last one
goes with a warning, a whole one behind it goes instead. Recipient = settings row `backup_telegram_to` (NOT a `SETTING_DEFAULTS` key; `setBackupTarget`, super_admin ROLE), pinned
with an audit row before the first automatic file, never inherited, private chats only. `BackupFailed`'s `copy` = the fault; `backupWord` = the home's one word over every outlet that is on, by when the dump was TAKEN.
`BACKUP_TELEGRAM=off` in vitest and the Playwright server. Judged by three lenses before code; drilled for real in Docker:
the container's dump, sent in parts, joined, restored; reviewed as built (16 found, all upheld, all fixed — the restore page
itself could not finish on a server newer than the dump) and the fixes three times more. **Restoring is ONE command,
`sh ops/restore.sh <file>` (`--ortga` = back)**: the file goes into a new database beside the live one and the two change NAMES —
never write a page of paste-in restore lines again (#1926: the first rewrite dropped the live base on a mistyped name). DEPLOY: `/api/version` today, the `backup` container must be recreated
(`up -d` does it), he checks his name on Boshqaruv → «Zaxira nusxa».

**Round — Sarflar: filtr tepada, kontragent pullari (2026-12-22; DECISIONS #1956-#1957; NO migration of its own; it deploys with 0155-0157, ledger 158; spec
`docs/SARFLAR.md` §10).** His item 4 («harajatlarni umumiy 1 joyda … kontrakentlarga berilgan pullar ham va kelgan
pullar ham va filterlash»), answered «4 hammassi yulduzcha». `/accounting/sarflar` filled in, no new page. The filter
answers with its own total (`spendFiltered` over the register's own `registerWhere`) and never moves the company's
figures; `kontragent` joined it. `accounting/partner-money.ts` = one row per counterparty (given / received / on credit
/ client paid the firm directly / balance now), never added to «Jami xarajat»; clients are one line. Two more XLSX
sheets, a tile on «Buxgalteriya».

**Round — sotuvchi KPI va ulushi (2026-12-22; DECISIONS #1952-#1955; NO migration of its own, ledger 158).** His «qaysi yuklar
bular … upsale ham qaysi nimada … 50% izini beramiz», then «Hamma to'lanmaganiga 50%». The seller's share is
`(price − floor) × arrived cargo × upsale_seller_pct` (setting, 50; `upsale_seller_pct_from` ships empty = every unpaid
offer), applied ONLY inside `payableOffersSql` whose `share` argument is REQUIRED; paid rows read `payout_usd`
(`shareShownOf`), nothing is clawed back. `/upsale/yuklar?hodim=&dan=&gacha=` = the prixods behind a seller's kub
(`stampedReceipts`, the figure's own cartons; `paidM3ByReceipt`; door `maySeeSellerCargo`), linked from /upsale, /hodimlar,
/reports/sotuvchilar and the profile. Each /upsale row names its deal and prixods (`upsaleSources`). Old suites pin 100 %
through `tests/fixtures/upsale-share.ts`.

**Round — zavod reyslari planda (2026-12-22; DECISIONS #1940-#1947, numbered past the open pull requests; migration 0156
`plan_factory`, `when` …135 — ledger must reach 157; spec `docs/ZAVOD-PLANDA.md`).** His item 2 of eight, «planga zavotdan
kelayotgan reylarni qoshish», answers 2.1 a-2.4 a + the three suggestions. The promise is per (plan version, trip, owner)
in `plan_factory_loads`, never a plan line without a lot; ONE writer `planning/factory.ts` (fenced by `factory-wire`),
pure half `factory-view.ts`. Offered reserves nothing → approval owes → the receive door (or a tie on the card) claims
every loose carton of that owner onto the truck, one ordinary plan line per lot (`plan_factory_lots`) → «Yuklash tugadi» /
cancel writes «kelmadi». Awaited = the trip's OPEN lines, never promised − came. Departure refuses `factory_owed_open`. A
count unlike the factory's is one message per truck to the logists. Unknown kg / m³ is a word on every total. Locks: trip →
`roadLock` → load rows → cartons, costs before cartons. Pinned by `plan-factory.integration` (18), `factory-wire`,
`batch-board`, e2e `m9zzzm-zavod-planda`. STATED: such cartons cannot be crated; a prixod re-received after its trip closed
is planned by hand.

**Round — fayllar darhol yuklanadi (2026-12-22; DECISIONS #1958-#1961; NO migration, it rides with 0155-0157, ledger 158).** His item 7 of eight,
answered «yulduzcha»: no `/api/*` link opens a window — `download` + `DownloadLinks` for mouse AND finger, `asDownload` in
`/api/dl/<token>` (the routes stay `inline` for the lightbox, player and print sheet); `PhotoOverlay` (one for both
lightboxes) with «⬇️ Yuklab olish»; file names through `documentFileName` / `contentDisposition`
(platform/files/disposition.ts) and `batchFileName` (wms/documents/file-name.ts) — a new document route uses them, never a
typed `filename=`. Fence `tests/unit/file-links.test.ts`. DEPLOY: `/api/version` today, tg-listen rebuilt.

**Round — To'liq AI sotuvchi, stage 1b «Suhbatni yuritish» (2026-12-09 → 12-23; DECISIONS #1966-#1986; migration 0159
`agent_engine`, `when` …138 — ledger must reach 160).** Built from `docs/ai-toliq/qurish/STAGE-1B-1C.md` on his «14 c /
Qolgani sening taklifing». A reply is a TURN of 1-3 messages: `checkTurn` judges the joined text, the RUNNING reading and
each part alone; `outbox-parts.ts` is the one owner of a turn's rows (part 1 `agent`, the later ones `parked`, released by
the one before; a part that ends unsent cancels the rest); every message counts, a begun turn finishes. A question to a
person is a CASE (`agent_cases`, one writer `cases.ts`): one «❓» card, the CODE's holding sentence (`holding.ts`), his fact
relayed by its own run (`case-relay.ts`), which waits behind any live card that must stay (`relayHeldBy`, `carriesPrice`).
Cards go to «rahbar» and after 15 WORKING minutes to «o‘rinbosar», each copy in its reader's sight
(`queueSeatCard`; a masked copy's ✅ vouches for a digest keyed under `SESSION_SECRET`). A held reply is pressed when its
hold ends (`JOB_AGENT_PRESS`, the verdict row's one claim). The chat's record is a NOTE the guard never reads.
`person-wrote.ts` = the one «did a person write»; `waiting-reply.ts` = a silent run moves the waiting reply to the line it
read; `avia-waits.ts` = an owed address is a line on the card, not a lock. Lock order: layer → live draft → cases by id →
outbox rows. Reviewed three times, the last by PLAYING it (a movable database clock, `tests/fixtures/agent-story.ts`): the
worst defects were sentences a customer meets on day one. TRAPS: a story that presses a line a day old is red by night
(`tests/fixtures/story-clock.ts`); every new read asks `agentEngineReady()`. NOT built: P5 «Sinov» (14 c), «Huquqlar» (1c);
limits in #1986. DEPLOY: ledger 160, ONE start with tg-listen (`docs/UPDATE.md`), the pair filled on «Kim javob beradi»,
`SESSION_SECRET` real, auto-messages off on the AI's phone.

**Round — To'liq AI sotuvchi, stage 2a «Ko'radi» (2026-12-22 → 12-23; DECISIONS #1987-#1991; migration 0160
`agent_senses`, `when` …139 — ledger must reach 161; plan + «As built — 2a» in `docs/ai-toliq/qurish/STAGE-2.md`).** Built
before 1c on his «ha ovozli habar rasim va filelarni oqishi menga muhuim. exe filelarni ochmasin». The AI reads a
customer's pictures, PDFs and spreadsheets: one reading per file on its own queue `agent.read` (`read-job.ts`; a simple
spreadsheet exactly, with no model), said back by a code-written block, and the figures are the customer's only after a
typed «ha» (`confirm.ts`, `said.ts` `saidText` — any new reader of a customer's line picks `saidText` for facts or the
body for language, counted by `agent-said-text.test.ts`). NEVER opened: programs, archives, macro workbooks
(`platform/files/unsafe.ts`, name AND content). A payment receipt and every unread file are a person's. Ships OFF
(`agent_read_files`, /suhbatlar/ai → Sozlamalar). tg-listen must be rebuilt. 2b (voice)
and video are BUILT (2026-12-30, #2155-#2158, «As built — 2b»): ElevenLabs without a trial at his word, `agent/hear.ts` +
`agent/video.ts`; a new reader of what was HEARD never treats it as typed. **2026-12-29 (#2122): a structured-output schema may hold at most SIXTEEN union types**
(anything «or null»); the reading had seventeen and every picture was refused. Only figures are nullable there.

**Round — To'liq AI sotuvchi, stage 7 P3 + P4: the number's state and its reserve (2026-12-23; DECISIONS #1992-#1996;
migration 0161 `agent_accounts`, `when` …140 — ledger must reach 162; plan `docs/ai-toliq/qurish/STAGE-7-9.md` §A, «P3, P4 as
built»).** One table, no row inserted (no row = today's behaviour). `agent/account-state.ts` = the state (a pause or a dead
session, refined by a person's word that stands only for the pause it was given in), its steps, who is told;
`agent/accounts.ts` = the reserve, WATCHED only; `agent/account-ramp.ts` = a number's own fourteen days. The move itself opened on 2026-12-24 (#2041-#2045). P1 / P2 (the bot channel) wait
for 3b.

**Round — To'liq AI sotuvchi, stage 3b «Huquqlar» + the checker, FIRST PART (2026-12-23; DECISIONS #1997-#2001; migration
0162 `agent_guard`, `when` …141 — ledger must reach 163; «As built» in `docs/ai-toliq/qurish/STAGE-3B.md`).** Beside the old
guard, which decides everything still. `/suhbatlar/ai/huquqlar`: one row per ACTION (`right-list.ts`, pure), positions
O'zi / Nazoratda / So'rab; a stored row only TIGHTENS (gate `right_asks`); uses under «Nazoratda» are a list
(`agent_action_uses`), no automatic step-down. The checker (`reviewer.ts`, `shadow.ts`, setting `agent_guard_mode` old |
shadow, ships `old`) reads a written reply afterwards and stops nothing; the word rules it disagrees with are listed for
his mark. A new policy code must name its side in `guard-compare.ts` `POLICY_SIDE`; a new thing the machine does gets a
right. NO word rule may leave before `scripts/agent-guard-exam.ts` ran on the server, 14 days and 200 real replies, and he
saw the missed list. NOT built: ready texts, permits, nightly check + step-down, `live`, the retirement.

**Round — To'liq AI sotuvchi, stage 9 P1-P3 + stage 5 P5 (2026-12-23; DECISIONS #2002-#2006; migration 0163
`agent_measure`, `when` …142 — ledger must reach 164).** Built in parallel with 1c-7 on his «paralel boshlasa boladgan etaplarini
boshlab qil». The AI as an employee: `agent/kpi.ts` (every share says its n; under 20 no figure; a block unread is null; the
`cost` key absent without the money sight), `/suhbatlar/ai/korsatkichlar`, the Monday 09:10 message from STORED weeks
(`agent/weekly.ts`). Whose an AI-won client is: `staff/seat-mode.ts` is the ONE home (`agent_won_ownership`, ships `seller` =
nothing changes; `agent_seat_pay`, ships `pay`) — whoever PAYS or RANKS from `stampedCargo` asks it; `staff/handover.ts` hands a
client on without restamping; `agent/big-customer.ts` only asks. Page `/suhbatlar/ai/egalik`. OPEN with him: `agent_seat_pay`
«shown» only on his explicit word.

**Round — To'liq AI sotuvchi, stage 4 «Narxni oxirigacha aytadi» (2026-12-23; DECISIONS #2007-#2014; migration 0164
`agent_quotes`, `when` …143 — ledger must reach 165; plan `docs/ai-toliq/qurish/STAGE-4-6.md`, §4.12 as built, overrides
PART 4).** Every price the AI tells is a row of `agent_quotes`, written AFTER Telegram accepted it, by the after-sent job
(`quoteStep`). Truck prices and his 💵 (6 b reversed) reach the card through `recordOffer` with the machine's mark; avia
stays in the ledger; a below-floor 💵 its giver may not allow waits (`calc_offers.approved_at` is asked at read). The VED's
price is followed by the offer PDF (part kind `file` — a reader of a reply's WORDS uses `wordsOnly`/`wordsOnlySql`).
A recalculation is compared with the TOLD price (`told-low.ts`): same = silence, up to `agent_low_quote_keep_usd` (50) =
kept + one message, more = an apologising reply that waits for ✅. Horgos is priced on its own column, no days, no
Yiwu/Guangzhou address beside it (`origin_address`), always a person's ✅ (`west_price`) until stage 3b's right.

**Round — To'liq AI sotuvchi, stage 1c «Kod va manzil», «Pochta» (2026-12-23; DECISIONS #2015-#2022; NO migration).** The
model's `open_code` asks; a person's tap opens (`agent/open-code.ts` over `winLead`, the act's id = the win's token), and the
CODE writes the customer's three blocks (`agent/closing.ts`: code line, the address fact byte for byte with its md5 re-checked
at the send step, the bot link only for a linkable phone). A duplicate phone is never minted over without the presser having
seen the list. Ships «Faqat odam»: the tool is not offered until «Huquqlar» says «So'rab»
(`rights.ts` `setRight` stores an act of the registry too). Mail written to the AI's seat
goes to the pair through ONE `readdress` (`platform/notifications/seat-mail.ts`) — a new notification writer calls it. DEPLOY:
`/api/version` today AND tg-listen rebuilt.

**Round — «💳 To'lov» when the cargo is ready (2026-12-23; DECISIONS #2023-#2026; NO migration; stage 6 P3 of the AI
sotuvchi road, his 25 b).** Setting `client_ready_amount` ships OFF. `wms/notices/ready-amount.ts`: one message per truck,
two doors never both — the arrival push's last line (twin row written in `beforeSettled`, before the arrival reads `sent`),
or a `ready_amount` notice ten minutes after a truck price typed later. Silent while any of the client's cargo off that
truck is unpriced, once collected, or with no linked chat. The rest of stage 6 waits for 3b.

**Round — To'liq AI sotuvchi, stage 3a «Hamkasblardan so'raydi» (2026-12-23; DECISIONS #2027-#2040; migration 0165
`agent_inbox`, `when` …144 — ledger must reach 166; plan `docs/ai-toliq/qurish/STAGE-3A.md`, overridden by `STAGE-3A-JUDGED.md`
and `STAGE-3A-KERNEL.md`).** Ships on `agent_routing` `pair` = stage 1b's behaviour; `topics` sends a question to its topic's
people. ONE home each: `agent/routing.ts` (whose question; code outranks the model's label), `case-sight.ts` `caseTextFor` (what
a reader may see of a case: any new surface asks it, or a price reaches a colleague), `routes.ts` (who holds it now, the climb),
`handover.ts` (a call-back / pickup / buying is a TASK, origin `agent`; finishing it settles the case), `takeover.ts`,
`complaint-case.ts`, `inbox.ts` (`inboxTotals` = list and badge), `crm/reply-door.ts`. Callbacks are `aq:<two letters>`: the `ag:`
alphabet is spent. A colleague's figure always waits for ✅; a sentence that is NEWS is never cancelled as «already replied». New
imports into the agent's run stay late (`agent-import-circle.test.ts`). TRAP: a hand-over test with a silent model cannot see
what the run's own reply does to the sentence beside it. DEPLOY: tg-listen rebuilt; he fills «Kim javob beradi», sends the test
cards, then flips the switch.

**Round — To'liq AI sotuvchi: the move to the reserve number + stage 9 P4 (2026-12-24; DECISIONS #2041-#2049; migration 0166
`agent_versions`, `when` …145 — ledger must reach 167).** The AI is a SET of numbers: `seatUserIds()`
(`platform/settings/agent-seat.ts`, current first, `retired_at` decides). A new reader of «is this the AI's» asks the set
(`machineHands`, `seatCounting().seatIds`); only what SPEAKS stays on the current number. `switchToReserve` retires first,
carries language / mute / record, never the identity, and leaves the AI off. A new company-wide input of the prompt joins
`VERSION_PARTS` (`agent/versions.ts`) or a change in it is invisible on the page. DEPLOY: tg-listen rebuilt.

**Round — To'liq AI sotuvchi, stage 5 P1-P4 + P6 «Savdoni o'zi yopadi» (2026-12-24; DECISIONS #2050-#2063; migration 0167
`agent_closing`, `when` …146 — ledger must reach 168; `docs/ai-toliq/qurish/STAGE-4-6.md` §5.12 as built).** ONE home each:
`agent/code-opens.ts` (the register of MINTED codes), `code-cancel.ts` (a retirement, never an un-win; `codeInUseSql` is the one
«is there business on it»), `code-proof.ts` (`saysYes`, `phoneIsTheirs`), `code-alone.ts` (the question → «Ha» → code). Opening
alone is BUILT AND CLOSED (`ACTS.open_code.later`): move `nazoratda` to `positions` only after real codes went out through
«So'rab». `standsFor` (seat-mail.ts) lets the pair press the AI's customers' buttons: identity, never a permission. An outbox
block is held to a knowledge-base fact only when it NAMES one (#2061). DEPLOY: tg-listen rebuilt.

**Round — To'liq AI sotuvchi, stage 8 first part: the stops and the bot's Friday greeting (2026-12-24; DECISIONS #2064-#2069;
migration 0168 `agent_first`, `when` …147 — ledger must reach 169; «as built» in `docs/ai-toliq/qurish/STAGE-7-9.md` §B4).**
`platform/clients/contact-stops.ts` is the ONE home of «may we write to this person first»: anything new that begins a
conversation asks it when it plans and again before it sends. The stop reader (`agent/stop-words.ts`) is a closed
list; any change to it runs the reader corpus. The greeting is an approved row, bot only, no model, no figure, no link; ships
unapproved = silent. Page `/suhbatlar/ai/yozishi`. NOT built: quote reminders, greetings from the AI's number,
`agent_stop_first` (they wait for 3b part two). DEPLOY: tg-listen rebuilt.

**Round — Tax refund nazorati (2026-12-25; DECISIONS #2071-#2077; migration 0169 `tax_refund_tracks`, `when` …148 — ledger must
reach 170; spec `docs/TAX-REFUND-NAZORATI.md`).** The refund is agreed in a factory's WeChat group with an outside agent; a person
presses its stage on `/tax-refund` or the prixod card. One writer `receipts/tax-refund-track.ts`; `departBatch` refuses
`tax_refund_not_ready` (CN → CN needs the agent, out of China the papers) unless an unscoped `plans.manage` holder types a
reason — reverses 4a / 8a of 2026-12-03. A test that departs a truck with marked cargo passes `{ taxRefundReason }`.

**Round — To'liq AI sotuvchi, stage 6 «Savdolashadi» P1, P2, P4, P5 (2026-12-24; DECISIONS #2078-#2086; migration 0170
`agent_money`, `when` …149 — ledger must reach 171; the «as built» block at the head of PART 6 in
`docs/ai-toliq/qurish/STAGE-4-6.md`).** **The machine
never gives a discount** (his «chegirma bermasin AI men beraman», 2026-12-25): a request is a card [3 %] [5 %] and a person presses. ONE home each: `agent/concession.ts` (the ask, and what
frees a deal for another), `concession-press.ts` (the buttons), `finance/payment-claims.ts` («to'ladim» is a claim the
accountant ties to a payment already in the ledger; nothing posts money). The floor and the markup never enter a tool answer, a
prompt or a reader's card without the company's money. The balance is said only when asked, to a proven chat, unchanged since
the run. Any change to `money-words.ts` runs the reader corpus. DEPLOY: tg-listen rebuilt.

**Round — To'liq AI sotuvchi, stage 3b, SECOND PART: ready texts, permits, the nightly check, step-down, stops (2026-12-24;
DECISIONS #2087-#2097; migration 0171 `agent_ready_texts`, `when` …150 — ledger must reach 172; «As built — the second part» in
`docs/ai-toliq/qurish/STAGE-3B.md`).** `agent_ready_texts` ships OFF. On: a tool computes the text (`blocks.ts`,
`block-texts.ts`, six languages, approved by md5 on «Huquqlar»), the model only names it, `applyReadyTexts` puts it in BEFORE any
rule reads the reply; the layer adds stops and lifts none. A new sentence in `block-texts.ts` takes his approval back by itself;
it may promise nothing a person must keep. The chat's road has ONE writer, `road.ts`. A right goes down in `step-down.ts` only (while
the texts are on) and back up by his button only. `agent_stop_money` stops every price at the gate, the press and the send step. NO word rule left; `live`
still waits for the exam, 14 days, 200 replies. DEPLOY: tg-listen rebuilt.

**Round — bitta mijoz invoysi, ko'p prixod (2026-12-26; DECISIONS #2101-#2105; migration 0172 `client_invoice_refs`, `when` …151 —
ledger must reach 173; spec `docs/MIJOZ-INVOYSI.md`).** One prixod holds the file, others are tied to it; the mark is never spread.
Ask «whose invoice is this prixod on» through `invoiceHomeSql`, never the mark alone. `departQuestions` is what «Jo'natish» to
abroad asks; the answers are the departure's audit row and the «Lenta» draws them.

**Round — lgotalar in the customs calculator (2026-12-28; DECISIONS #2106-#2114; migration 0173 `calc_lgotas`, `when` …152 — ledger
must reach 174; spec `docs/LGOTALAR.md`).** `calc_lgotas` = an act × a code prefix, with dates, exceptions and a condition. The
calculation shows it (`lgotasForCodes`), a person applies it (`applyLgota` → `setGroupRates`), nothing applies it by itself. Seeded rows
are «tekshirilmagan» and a deploy never rewrites one. Units with a multiple (т, г, тыс. шт) go through `scaledUnitOf` only.

**Round — the customs calculator checked against the law, every code (2026-12-28; DECISIONS #2116-#2121; migration 0174
`bhm_440000`, `when` …153 — ledger must reach 175).** PP-3818 is 1,853 rows now: a cell naming several codes used to keep only its last
one, and the rest were priced off a shorter heading in silence. `tests/unit/pp3818-oracle.test.ts` prices every code from the decree's
own sentence in whole cents; any change to the seed file, the prefix lookup or `customsFor` runs it. The BHM moves on /admin/settings.

**Round — the truck's invoice, edited (2026-12-29; DECISIONS #2123-#2134; migration 0175 `batch_invoice_draft`, `when` …154 — ledger
must reach 176; spec `docs/FURA-INVOYSI.md`).** `/batches/[id]/tnved/invoys`. One writer `documents/invoice-draft-service.ts`; no draft =
the paper as it was. The system never proposes a price on this paper. The base's files must be uploaded once more (columns F and G).

**Round — papers by TNVED code, both borders (2026-12-30; DECISIONS #2135-#2142; migration 0176 `doc_rules`, `when` …155 — ledger must
reach 177; spec `docs/TOVAR-HUJJATLARI.md`).** `tnved_doc_rules` (direction, code interval, kind, act) is read through `docsForCodes` only;
`truckDocs` judges a truck by its invoice. Open papers warn and are recorded; prohibited goods hold the truck for an admin or a logist. A new kind goes into `DOC_KINDS` AND the four
bundles (`docRules.kinds` / `how`). An integration test that departs a CN → UZ truck with a coded good may now meet `departQuestions().docs`.

**Round — the invoice: a good inside another, the packing, the AI's codes (2026-12-30; DECISIONS #2150-#2154, #2159-#2161; migration 0177 `invoice_fold`,
`when` …156 — ledger must reach 178; `docs/FURA-INVOYSI.md`, last section).** A folded good of another code never leaves the visible paper: it has no row, but its column is shown.

**Round — the client's SMS with a new code (2026-12-30; DECISIONS #2169-#2173; migration 0178 `client_sms`, `when` …157 — ledger
must reach 179).** `wms/client-sms/service.ts` is the one writer, `platform/sms/provider.ts` the one door to smsapi.uz (`SMSAPI_UZ_KEY`).
Ships OFF; page `/admin/sms`. A new door that mints a code calls `sendNewClientSms`; the import never does. DEPLOY: tg-listen rebuilt too.

**Round — the AI's mailbox (2026-12-30; DECISIONS #2175-#2184; migration 0179 `agent_mail`, `when` …158 — ledger must reach 180;
`docs/AI-POCHTA.md`).** `platform/mail/transport.ts` = IMAP + SMTP, `wms/agent-mail/**` = the letters, page `/suhbatlar/pochta`. The run is the chat's
own (`agent/run.ts`) over a context built by hand; `pressSend` is the one way a letter leaves. Ships OFF.

**Round — prixod savollari, part 1 of whose turn a prixod is (2027-01-01; DECISIONS #2187-#2193; migration 0180 `prixod_questions`,
`when` …159 — ledger must reach 181; `docs/PRIXOD-TARTIBI.md`).** A reader of «is it tax refund / who clears customs» that must tell «no» from
«not asked» asks `questionRows`; the turn has one home, `question-rules.ts`. A new shipped role joins every per-role test table.

**Round — prixod hujjatlari va «Tayyor», part 2 (2027-01-01; DECISIONS #2194-#2199; migration 0181 `prixod_papers`, `when` …160 — ledger
must reach 182).** «Is this prixod ready» is `questionRows(...).owed` and nothing else; a new requirement is a step in `owedOn`. The papers of a prixod are
`docrules/receipt.ts`. An e2e that departs uncoded cargo abroad goes through `tests/e2e/depart.ts`.

**Round — prixod savollari in the bot, part 3 (2027-01-01; DECISIONS #2200-#2203; migration 0182 `prixod_ask`, `when` …161 — ledger must
reach 183).** `telegram/receipt-ask.ts` = words and buttons (`pq:<op>:<receipt>`), `receipts/ask-bot.ts` = the door, `receipts/ask-morning.ts` = who is
reminded. A new keyboard on «Prixod keldi» changes the exact rows four test files pin.

**Round — the client's side of a prixod, part 4 (2027-01-01; DECISIONS #2204-#2208; migration 0183 `client_side`, `when` …162 — ledger must
reach 184).** What a client says is a proposal (`receipts/client-side.ts`); a new surface for him reads `clientSides` / `cabinetPrixods` and writes nothing of
the prixod's own. A new field of `CabinetPrixod` is named in its test.

**Round — the day's ledger of the prixod work, part 5 (2027-01-01; DECISIONS #2209-#2212; migration 0184 `prixod_work`, `when` …163 — ledger
must reach 185).** `receipts/work-ledger.ts` is the one writer; a new step of `owedOn` needs its words in `work-text.ts`, `savollar.short` and the chip.

**Round — the stop and the stand-in, part 6 (2027-01-01; DECISIONS #2213-#2216; migration 0185 `logist_deputy`, `when` …164 — ledger must
reach 186).** `receipts/gate.ts` is the one home of both switches; ask `mayPassTruck` / `mayWriteTarkib`, never the predicates under them.

**Latest migration: 0185** (`logist_deputy`, `when` …164; ledger must reach **186**). Before
it: 0184 (`prixod_work`, `when` …163). Before
it: 0183 (`client_side`, `when` …162). Before
it: 0182 (`prixod_ask`, `when` …161). Before
it: 0181 (`prixod_papers`, `when` …160). Before
it: 0180 (`prixod_questions`, `when` …159). Before
it: 0179 (`agent_mail`, `when` …158). Before
it: 0178 (`client_sms`, `when` …157). Before
it: 0177 (`invoice_fold`, `when` …156). Before
it: 0176 (`doc_rules`, `when` …155). Before
it: 0175 (`batch_invoice_draft`, `when` …154). Before
it: 0174 (`bhm_440000`, `when` …153). Before
it: 0173 (`calc_lgotas`, `when` …152). Before
it: 0172 (`client_invoice_refs`, `when` …151). Before
it: 0171 (`agent_ready_texts`, `when` …150). Before
it: 0170 (`agent_money`, `when` …149). Before
it: 0169 (`tax_refund_tracks`, `when` …148). Before
it: 0168 (`agent_first`, `when` …147). Before
it: 0167 (`agent_closing`, `when` …146). Before
it: 0166 (`agent_versions`, `when` …145). Before
it: 0165 (`agent_inbox`, `when` …144). Before
it: 0164 (`agent_quotes`, `when` …143). Before
it: 0163 (`agent_measure`, `when` …142). Before
it: 0162 (`agent_guard`, `when` …141). Before
it: 0161 (`agent_accounts`, `when` …140). Before
it: 0160 (`agent_senses`, `when` …139). Before
it: 0159 (`agent_engine`, `when` …138). Before
it: 0158 (`trip_notes`, `when` …137). Before
it: 0157 (`batch_notes`, `when` …136). Before
it: 0156 (`plan_factory`, `when` …135). Before
it: 0155 (`tarkib_zh_client_invoice`, `when` …134). Before
it: 0154 (`tariff_lists`, `when` …133). Before
it: 0153 (`taxrefund_bitimsiz`, `when` …132). Before
it: 0152 (`new_client_card`, `when` …131). Before
it: 0151 (`agent_toliq_1a`, `when` …130). Before
it: 0150 (`batches_view`, `when` …129). Before
it: 0149 (`agent_full_p2`, `when` …128). Before
it: 0148 (`agent_full_p1`, `when` …127). Before
it: 0147 (`prixod_javoblar`, `when` …126). Before
it: 0146 (`prixod_xabari`, `when` …125). Before
it: 0145 (`agent_auto`, `when` …124). Before
it: 0144 (`tarkib_takliflar`, `when` …123). Before
it: 0143 (`tarkib_document_optional`, `when` …122). Before
it: 0142 (`chat_rule_bound_via`, `when` …121). Before
it: 0141 (`intake_door`, `when` …120). Before
it: 0140 (`truck_queue_alerts`, `when` …119). Before
it: 0139 (`calc_intake_durable`, `when` …118). Before
it: 0138 (`ai_sotuvchi`, `when` …117). Before
it: 0137 (`plan_road`, `when` …116). Before
it: 0136 (`lead_client_many`, `when` …115). Before
it: 0135 (`load_mode`, `when` …114). Before
it: 0134 (`staff_group`, `when` …113). Before
it: 0133 (`pickup_close`, `when` …112). Before
it: 0132 (`cost_freight_basis`, `when` …111). Before
it: 0131 (`calc_excise`, `when` …110). Before
it: 0130 (`bot_redelivery`, `when` …109). Before
it: 0129 (`cargo_threads`, `when` …108). Before
it: 0128 (`price_channel`, `when` …107). Before
it: 0127 (`staff_threads`, `when` …106). Before
it: 0126 (`debt_release_note`, `when` …105). Before
it: 0125 (`calc_basis_m3`, `when` …104). Before
it: 0124 (`task_origin_calc_note`, `when` …103). Before
it: 0123 (`lot_check`, `when` …102). Before
it: 0122 (`lot_composition`, `when` …101). Before
it: 0121 (`batch_rename`, `when` …100). Before
it: 0120 (`no_login_staff`, `when` …099). Before
it: 0119 (`price_icons`), 0118 (`border_queue`), 0117 (`staff_pay`) — `when` …096-…098. Before them:
**0116** (`cargo_wait_alerts`; ledger 117). Before it: 0115 (`system_watch`), 0114 (`debt_control`), 0113
(`inbound_contact`) — `when` …092-…095, assigned in that order before the
packages were built. Before them: **0112** (`qr_less` — the count reasons, the QR-siz lot
marker, the office receipt's receiver, the factory barcode, the pallet kind;
ledger must reach **113**). Before it: **0111** (`nav_usage` — «Tez-tez»;
ledger 112; `when` …090). Before it: **0110** (`lead_assign` — the website teams, the typed and
the read Telegram handle, the offer ledger, the `site` arrival channel; ledger
111; `when` …089, AFTER the other session's three, #1040).
Before it: 0109 (`client_broadcast`), 0108 (`partner_terms`), 0107
(`batch_profit_tracked`), **0106**
(`recurring_paid` — the month a posting closes and
the template's due-from; ledger 107). Before it: 0105
(`compensation`), 0104 (`unpriced_gate`), 0103 (`fx_differences`), 0102
(`business_targets` — the monthly plan). Before them: **0101** (`kassa_refund` — the refund kind, the cost's kassa
and its merge provenance, the staff login link, the own-pocket request; ledger
102). Before it: **0100** (`factory_pickup` — factories, trips,
stops, lines, the prixod's stop and the truck-cost scope; ledger 101). Before
it: **0099** (`recurring_link` — a posting names its template,
a template names its payer; ledger 100). Before it: **0098**
(`staff_notes_simplify` — the note is a name, its
text and its files; ledger 99). Before it: **0097**
(`staff_notes` — the note, its parts, their order,
the send shape and Telegram's file-id cache; ledger 98).
Before it: **0096** (`ai_ved_memory` — the sealed memory's provenance
and name index, one correction per parent, the AI cost ledger; ledger must
reach **97**). Before it: **0095** (`customs_import_heartbeat` — the parse's wall-clock
beat and the sweep's partial index; ledger must reach **96**). Before it:
0094 (`customs_import` — the quarterly declarations
dump, its rows under a GIN trigram index, and `calc_request_items.
import_row_id`; ledger 95). Before it:
0093 (`calc_offer_answer` — the offer's answer anchor
and the answer-amount money CHECK; ledger 94). Before it:
0092 (`calc_measure` — the measure pair, the widened
baza bases, the revision clock; ledger 93). Before it: 0091(`calc_law` — the four duty shapes, the certificate, the fee override;
ledger 92); 0090
(`notice_staff` — the staff arrival event's own fence and the client drain's
claim; ledger 91).

**HIS SERVER IS AT 95 — confirmed «deploy qildim 95 chiqdi» on 2026-09-04
evening.** That deploy carried PR #71 (the AI VED hodimi, sub-round B) and
PR #72 (the pre-merge audit's seven fixes) on top of 0091-0094, so the
whole VED 2.0 line, the customs IMPORT baza and the bot's AI pass are all
LIVE. Everything in this file is in production. The paragraph below is
kept for the deploy it describes and is stale about the server. The 90
line: confirmed «deploy qildim 90 chiqdi» on
2026-08-25 evening, in ONE deploy that landed PR #53 (the whole VED module, phases
A-E1, migrations 0085-0089, plus rounds 108-111 and the thread-calc/seller-
report round) AND PR #56 (the warehouse-corrections round — no migration).
Everything in this file is LIVE in production EXCEPT the second corrections
round (the bin scan, both unload shortcuts moving to the manager, one arrival
message per truck, the warehouse-fill block — migration 0090, ledger 91),
which is merged and awaiting his next deploy — as is the Kashgar fix (2026-08-26, no migration): Caddy advertised HTTP/3 at a UDP port compose never publishes (round 110's stated-not-done), so plan screens' API fetches died on the Kashgar phones while pages rendered; both Caddyfiles now carry `servers { protocols h1 h2 }`, and the loading/unload/inventory screens split «server answered (code N)» from «offline» (DECISIONS #846). Still owed after that deploy:
**the nine warehouse capacities** — every `capacity_m3` is NULL, so the fill
bars render as m³ figures with no bar until he types them. Also:
he picks the «sotuvchi ulushi» expense category on /upsale, the VED fills
the empty calc dictionaries at /hisoblash/lugatlar (nothing can be sealed
until then — by design), and the basemap fetch if /map is still schematic.
**After the 0094 deploy he owes the FULL quarterly customs file** — the
suggestion answers nothing until one is uploaded at
Boshqaruv → «📥 Bojxona bazasi», and the threshold
(`import_baza_min_sim`, 0.45) is his to tune once he has seen it work on his
own 500k rows.
Before that: **84** (2026-08-19 after PR #47 — round 107).
Before that: **83 — everything through rounds 103-106
(PR #45, merged and deployed 2026-08-18 evening, he confirmed «83 chiqdi»;
migrations 0081 `backup_objects` + 0082 `notify_claim`). The tg-listen
container was rebuilt in the same deploy. Trap (1) was hit a FOURTH time on
the way: his `git pull` answered «up to date» and the count stayed 81,
because the PR was still open — verified `merged: false` via the API, merged
it for him, and the next pull carried the 85 files.** Before that: both
sessions' round 100 and the AI round landed 2026-08-13 evening at **81**.
The trail there: PR #36 (tahlil + lost reasons + filters, migration 0078)
merged and deployed the same morning, confirmed **79** by counting
`drizzle.__drizzle_migrations`. Getting there hit trap (1) twice more in one
morning: he merged #37 believing it carried the tahlil round, deployed, and
looked for the lost-reasons panel that lives only on PR #36; then pulled and
re-deployed AGAIN with #36 still unmerged (a fully-cached `docker build` is
the tell — no new code arrived) — and the third confusion was pressing into
the already-merged #35's page, where the purple «Merged» badge reads like a
button that was pressed. An unmerged PR's screens do not exist on
production, however green its CI is; the walk that works is Pull requests →
the OPEN one → Merge → then pull. The same evening `main` took the other
session's round 100 (PR #40, migration 0079) and the AI round (PR #41,
0080), he deployed again and the count landed at **81** — the first deploy
of this whole week with no trap hit.

**FOURTH trap, 2026-09-06, and it is the one the other three's rule cannot
see: a round with NO migration.** PR #81 (`/hodim` + the profile re-connect)
added no migration, so the ledger read **99 before and after it** — he deployed,
counted 99, and both features were still absent. «Always end a deploy by
counting the ledger» is only an oracle when the round HAS a migration; on a
code-only round the count is a green light that measures nothing. The check that
does work is **`curl -s https://gsrwms.uz/api/version`** (or the `build:` line at
the foot of `/profile`): `next.config.ts` inlines `NEXT_PUBLIC_BUILD_AT` at
COMPILE time, so the stamp is frozen at the minute `pnpm build` actually ran and
a cached build layer keeps the old one; the route is `force-dynamic` +
`no-store`, which the profile PAGE is not — serwist serves navigations
NetworkFirst, so a stale shell can hide a shipped button on a perfectly fresh
server. **So: a code-only deploy ends by reading the build stamp, not the
count.** Also learned the hard way here: grepping the container for a new
string is the wrong instrument (it answers nothing without a control string
from the OLD code), and two silent bot killers sit in `bot.ts:110` —
`TELEGRAM_POLLING=0` and a token that no longer works make `startTelegramBot`
return with nothing logged anywhere.

**Three deploy traps, all hit in two days, all the same mistake one step
apart — the count is the only thing that catches any of them.**
(1) Rounds 96-97: he pulled while the branch was UNMERGED, and `git pull` on
production takes `main`. **Telling him to deploy is telling him to merge
first.** (2) The command is `docker compose build migrate app`, never
`build app`: `migrate` is a SEPARATE image (`target: build`), so rebuilding
only the app leaves the migration runner on yesterday's code. (3) Round 98:
he pulled BEFORE the merge landed — same trap as (1), one step later — and got
76 back. Re-pulling and re-running fixed it. The `migrate` service is
`restart: 'no'`, so a failure there leaves the app up on the old schema with
NOTHING on screen; the fix is to read that container's own output, not to
trust «tugadi». Always end a deploy by counting the ledger.
The same week, in chat, **Meta Lead Ads went live in production**: correct page
subscribed, app published, permanent token (`expires_at: 0`) in the server
`.env`, a test lead landed in the funnel end-to-end — the road and its traps
are `docs/ADS.md` §3 and DECISIONS #659.

**Deploy note, still true for the next one:** migrations must reach the journal
length — **186** since 0185 (185 since 0184, 184 since 0183, 183 since 0182, 182 since 0181, 181 since 0180, 180 since 0179, 179 since 0178, 178 since 0177, 177 since 0176, 176 since 0175, 175 since 0174, 174 since 0173, 173 since 0172, 172 since 0171, 171 since 0170, 170 since 0169, 169 since 0168, 168 since 0167, 167 since 0166, 166 since 0165, 165 since 0164, 164 since 0163, 163 since 0162, 162 since 0161, 161 since 0160, 160 since 0159, 159 since 0158, 158 since 0157, 157 since 0156, 156 since 0155, 155 since 0154, 154 since 0153, 153 since 0152, 152 since 0151, 151 since 0150, 150 since 0149, 149 since 0148, 148 since 0147, 147 since 0146, 146 since 0145, 145 since 0144, 144 since 0143, 143 since 0142, 142 since 0141, 141 since 0140, 140 since 0139, 139 since 0138, 138 since 0137, 137 since 0136, 136 since 0135, 135 since 0134, 134 since 0133, 133 since 0132, 132 since 0131, 131 since 0130, 130 since 0129, 129 since 0128, 128 since 0127, 127 since 0126, 126 since 0125, 125 since 0124, 124 since 0123, 123 since 0122, 122 since 0121, 121 since 0120, 117 since 0116). His server CONFIRMED **113** («deploy qildim
113 chiqdi», 2026-09-28, after PR #98 — the truck card and «Pul»), then took
0113-0119 on 2026-09-29 («Ishladi yahwi hammasi» — working, count not quoted),
and PRs #103-#105 on 2026-09-30 («deploy qildim ishladi»; `/api/version` read
2026-09-30 04:30 UTC, built after #103 merged, so 0120's code runs) — the count
was asked for and NOT quoted; PR #106 (0121) deployed 2026-09-30 evening («Hozir sistema
yaxshi ishlayabti», count not quoted either); PR #109 (0122) was asked about and NOT
answered. **Then he CONFIRMED 132** («deploy qildim 132 chiqdi», 2026-10-13,
after PR #118 — the customs calculator fix, 0131), so production is at the
journal's length and EVERYTHING in this file through #1353 is LIVE. The
yo'lkira-tarifi round (0132) must read **133** and the zavod-reysi round (0133)
**134**; PR #120 was merged and its deploy NOT confirmed, so the «1a 2b» round (no
migration of its own, it rides with 0133) is checked by BOTH the count (134) and
`/api/version`; a code-only round after it is checked by `/api/version` alone
(anything short of the journal means
a migration did not land — read the `migrate` container's own output).
**Then he CONFIRMED 136** («deploy qildim 136 chiqdi», 2026-10-27), so everything through
the LTL/FTL round and «Yo'lda» in two columns (#1454) is LIVE; the uch-band round (0136)
must read **137**, and the yo'ldagi-yuk round (0137) **138**.
**Then he CONFIRMED 145** («deploy qildim 145 chiqdi», 2026-11-11, after PR #145 — the two tarkib rounds), so
everything through #1682 is LIVE. PR #147 («o'zi yuborish», 0145) was merged the same day and its deploy is NOT
confirmed: alone it reads 146, and with the prixod-xabari round (0146) the count must read **147**; with the
prixod-javoblari round (0147) **148**; with the full seller's part 1 (0148) **149**.
**Then he CONFIRMED 149** (2026-11-14, his `select count(*)` after deploying PR #151), so everything through #1784 is
LIVE; part 1b (no migration) is checked by `/api/version` alone.
**Then he read 151** (2026-11-20, his paste at stage 1a's start gate: build 2026-11-18 14:36 UTC, after PR #155), so
everything through #1806 is LIVE; stage 1a (0151) must read **152** — 153 if PR #156 rides in the same deploy.
PR #156 (the address card, 0152) was merged into main on 2026-12-03 after stage 1a and the 11-22 round: its deploy
must read **153** (0151 and 0152 together if 1a's deploy had not run) and `/api/version` today.
**Then he CONFIRMED 153** («deploy qildim 153 chiqdi», 2026-12-03), so everything through #1854 is LIVE; the tax
refund + bitimsiz round (0153) must read **154** and `/api/version` today.
**Then he CONFIRMED 154** («deploy qildim 154 chiqdi», 2026-12-04, after PR #160 — merged by me at his «ozing merge
qil»), so everything through #1867 is LIVE. The tariff-lists round (0154) must read **155** and `/api/version` today.
**Then he CONFIRMED 155** (2026-12-22, his paste after PR #167: count 155, `migrate` Exited (0), app healthy, tg-listen
recreated, build 2026-12-22 17:52 UTC), so EVERYTHING through #1916 is LIVE. A step list looks at the dump with `docker
compose exec -T backup …`, NEVER `run` (#1917: the entrypoint is a loop, `run` hangs and leaves a second nightly backup).
**Then he CONFIRMED 158** (2026-12-23, build 09:05 UTC), so everything through #1961 is LIVE. The trip «Lenta» (0158)
and stage 1b of the AI seller (0159) must read **160** together, and `/api/version` today; with stage 2a (0160) **161**. Stage 7 P3 + P4 (0161) reads **162**. Stage 3b's first part (0162) reads **163**. With the
AI's measurement (0163) **164**. Stage 4 (0164) reads **165**. Stage 3a (0165) reads **166**. The move to the reserve number (0166) reads **167**. Stage 5 (0167) reads **168**. Stage 8 first part (0168) reads **169**. Stage 3b's second part (0171) reads **172**. One invoice for several prixods (0172) reads **173**. Lgotalar (0173) read **174**. BHM 440 000 (0174) reads **175**. The edited invoice (0175) reads **176**. Papers by code (0176) read **177**. The folded goods (0177) read **178**. The client's SMS (0178) reads **179**.
Never carry this number over from a previous session: read it
(`ls src/modules/platform/db/migrations/*.sql | wc -l`) before writing the
owner a step list, because the count is the only check that separates «the
migrations applied» from «the new code is running against the old schema», and
telling him a half-applied deploy is finished is not cosmetic —
the client book, the stock table and `/o/<code>` read
`list_views` at RENDER with no catch, so a half-applied deploy shows those
three the error page (round 52's failure, wider). Check
`drizzle.__drizzle_migrations`; fix with `docker compose run --rm migrate`.
**A restored dump carries the OLD server's schema and ledger**, so the
migration step after a restore is not optional and its count will NOT match
the source server.

Phases **0/1/2/3/4/5/6/7/8** shipped (roles, custom fields, tasks+calendar, deals),
plus the access/clutter pass (`MENU_BY_ROLE` #194, `rbac/scope.ts` #199,
per-page guards #198, card scoping #200, `canActOnTask` #201). A 14-subsystem
audit on 2026-07-26 confirmed 30 defects; its findings are the work queue.

Round 9 (this round) — all on the branch, **deployed up to the print sheet**:
- **Scanner, twice.** A refused scan no longer counts as loaded (#221-223) —
  and then the refusal ITSELF was wrong: `onPlan` demanded `status='planned'`,
  so a crate carrying one already-`loading` box came back "not on plan" and the
  red confirm killed the scanner under it (#244-247). Loading stopped in the
  warehouse. **Both halves were my own changes.**
- **Printing.** Share sheet for AirPrint/RawBT (#224-226), then the phone's own
  print dialog on an HTML sheet (#232-243) — the geometry is now stated once
  (`labels/geometry.ts`) and drawn twice, which also fixed `#UNKNOWN` printing
  across the client code on unclaimed cargo (#241).
- **The build banner** (#229-231): the app tells a phone it is showing
  yesterday's screen. Three rounds were lost to "deployed or cached?".
- **Scan-path speed** (#248-250): the snapshot was re-downloaded after EVERY
  scan (~300 KB on a quick batch); now on the 15 s tick only. Two indexes,
  migration 0032 — measured on his data: 40 ms → 1.2 ms, and a 9.6 s cold case
  gone. A 350 ms flush debounce was tried and REJECTED by the e2e (#249).
- **Money** (#251): a deferral that had been PAID went on excusing an unrelated
  debt, opening the handover gate with no override and nothing in the audit log.
- **pg-boss latch** (#252): `bossStarted` was set before the nine worker
  registrations, so one throwing killed the rest — including the nightly backup
  — and the retry then RESOLVED, so the error stopped being logged.
- **Off-site backup to Google Drive** (#253-261): OAuth + `drive.file`, size
  verified against Google's own answer, prune only after a good upload.
  **Built, not switched on — needs his 15-minute setup (`docs/BACKUP.md`).**
  Found on the way: two backup systems that could not see each other, the app's
  dumps landing in a container thrown away on every deploy, `ops/backup.sh`
  missing `--no-owner`, and `JOB_SEND_TELEGRAM` with no schedule of its own.

Round 10 — **the client-facing side**, his six asks, on the branch and NOT yet
deployed:
- **"Yuk keldi" the moment it reaches CHINA** (#262-263), three languages
  (#264-266), the client book first on the home screen (#270). The client's
  language is a NULLABLE `clients.locale` — additive, because production holds
  the whole client base and he said not to touch it (#266). Found on the way:
  one message per LINK ROW instead of per chat (#267), the Telegram response
  never read so a client who had BLOCKED the bot looked reachable (#268), and
  two staff RUSSIAN strings on a path only customers reach (#269).
- **The Mini App** (#271-277) — `/cabinet`, opened from the chat menu button.
  Cubes, kilos, count, photos, balance, history; three tabs over ONE fetch.
  The whole of its security is `verifyInitData` (#271-272), the identity is the
  CHAT and never a client id from the request (#273), photographs are fetched
  with the signed header rather than by URL (#274). The menu button is set per
  chat, in the client's language, never as the bot's default (#275).
  **Deliberately absent: where the truck is** — his instruction, until every
  client can see their own cargo on a real map.
- The build step earned its place again: a locale constant dragged
  `next/headers` into the client bundle; typecheck and dev were both happy
  (#276).
- **The cabinet e2e passed here and failed in CI** (#278): its fake
  `window.Telegram` was installed with `addInitScript` and then overwritten by
  the real `telegram-web-app.js` — which this container cannot reach and the
  runner can. The spec now SERVES the script (`route.fulfill`) instead of
  racing it.
- **The big button and the design pass** (#279-281, owner: "buttonga urg'u ber
  … glavniy katta button" + "UI UX designni maksimal darajada yaxshila"): a
  full-width INLINE `web_app` button on the arrival message, under the cargo
  list and at linking, with the corner button kept for the client who returns
  with no message to scroll back to. The screen is drawn as part of Telegram —
  its theme, its back button, its haptics — with a to-scale stage bar, a
  per-stage palette that is the one thing NOT taken from the theme, a photo
  lightbox, and skeletons instead of the word "loading".

- **The driver fleet went silent on the domain move** (#282-284): the APK
  carried the old `sslip.io` host as a COMPILE-TIME constant, so every paired
  phone lost the server at once, with nothing on the driver's screen to say so.
  Fixed forward (APK 1.2 → `gsrwms.uz`) and the recovery that needs no phones
  touched is keeping the old name served — README states all three steps a
  domain move needs. The APK is now handed out at **public `/driver`** with a
  QR, published from **Admin → Haydovchi ilovasi**; storage is the record, and
  the upload is validated by content (ZIP magic), not by filename.

- **Cancelling a batch / plan** (#285-288, owner's test batches left in
  production): `cancelled` was in the schema since M3 and understood by the
  board, the map and every report — it simply had no action that could reach
  it. Soft, never a hard delete: **10,588 `box_movements` rows** point at a
  batch through `ref_type`/`ref_id` with NO foreign key, so a delete would
  orphan them in silence. Refused once departed, or with a live cost or charge,
  or with a box that has moved on; boxes go back to stock with a movement row,
  the plan goes with the batch, the driver's phone is revoked. An adversarial
  pass over it before shipping found three more (#289-290): a revoked phone was
  answered 401 and so retried for ever (410 is the only answer that stops it —
  latent since the driver app shipped), open tasks on the batch stayed open,
  and `batchRegister` had no status filter at all.

- **Client conversations into the CRM, phase 1** (#292-294, owner: "95 foiz
  telegramda gaplashamiz"). He chose the user-account route with the risks
  stated. History import only: `pnpm tg-import` logs in with a code the manager
  types, reads, exits — **no session is stored anywhere** and there is no code
  path that sends. Only chats matching the client book are kept, enforced by
  `tg_messages.client_id NOT NULL`. Everything it decides is pure and unit
  tested; the gramjs glue is a thin shell. Test accounts: Bekzod, Siroj.
  **Phase 2 shipped** (#296-298): `/suhbatlar` — one row per client, last
  message, and a "waiting on us" mark when the client spoke last; the thread
  reads forwards, the card panel stays newest-first. Gated on `crm.leads` /
  `clients.manage` with its own per-page check. Ran on his own account: 394
  dialogs, 13 clients, 5,191 messages — the 122 "no phone" were his PERSONAL
  chats, correctly left out, so the filter did its job. Phases 3-4 (live
  receive, reply) not started; Siroj deliberately not connected yet. The panel
  is also on the DEAL and LEAD cards (#299-301) and gates ITSELF — a deal card
  is open to `ved.docs`, so an ungated panel there would have handed the customs
  manager every sales conversation.

Round 11 — the per-role home pass, started where the owner said ("skladchi
ekranidan boshla"): any warehouse-scoped actor now gets a workflow home —
receive as the hero, then arrivals / loading / handover rows with live scoped
counts (`wms/home/flow.ts`, #346); everyone else keeps the tiles. Next role
to be agreed with the owner.

Round 12 — the owner's 15-point feedback list (his message with four
screenshots; all decisions answered). Batch 1 SHIPPED (#347-352): density
recoloured to his scale (150/250/450, migration 0040 — the light band wore
the brand red), `/admin` hub of buttons, collapsible sidebar, ••• sheet
closes on route change, scanner asks 1080p + torch (iPhone Safari was
decoding a 640×480 stream — the German server was innocent), cost-types
CRUD, funnel cross-doors + «Bitim ochish» on won leads. Batches queued as
tasks #78 (item 9: arrivals kub/kg + prefill + deterministic auto-close +
diff notify to the arrival's author) and #79 (the big redesign: amoCRM-style
card with sticky right info panel + full-height kanban (3), global right
dock for tasks+card chat (5+7), in-map popups with unified markers (12),
cabinet linking via Telegram request_contact (13), chat with photos +
Enter-send composer (15)).

Batch 2 SHIPPED (#353): promises carry kg/m³ (migration 0041), «Qabul
qilish» on a promise opens /receive prefilled and the confirm closes exactly
that promise; a difference (any box delta, >5 % kg/m³) tells the promise's
author in Telegram, never the receiver.

Batch 3 part 1 SHIPPED (#354): `CardCols` gives deal/lead/client cards the
amoCRM shape — lenta wide+tall on the left, sticky self-scrolling 24rem
facts rail on the right, phone keeps facts-first stacking from the same
DOM; the kanban desktop board owns the viewport with full-height sunken
columns that scroll internally (no page scrollbar).

Batch 3 part 2 SHIPPED (#355-356): the DOCK — an app-bar 💬 on every page
opening a right drawer (bottom sheet on phones) with the conversations
list+thread (reply in place, Enter-send) and the /bugun tasks (one-tap
finish); cards declare their client via a hidden `data-dock-client` marker
so the drawer opens straight into that thread; portal to body because the
header's backdrop-filter traps fixed descendants. Notes take FILES
(pre-bound to a client-minted crm_activity id, rendered on the lenta);
the lead card's contact log folded into a rail Panel; cards now state the
honest Telegram status (not-linked vs somebody-else's, named).

Batch 3 COMPLETE (#357-359): in-map popups shared by both renderers +
unified Leaflet badge (12); cabinet self-links via request_contact — the
Telegram-verified own-number, created_by nullable (migration 0042), staff
link flow kept as fallback (13); incoming chat PHOTOS downloaded by the
listener (photos-only, 10 MiB pre-checked cap, inline sharp thumbnails —
enqueue() would start the worker fleet in the listener container) and
rendered in thread/lenta/dock (15). Deferred by design: tg-import media
backfill, sending photos (outbox is body-only by CHECK). The activity form
also moved into a folded rail Panel and notes take files (owner's mid-round
asks).

Round 13 — the audit-defect round (#360-369), owner's order «2 ha tekshir»
(photos-to-Drive is ON HOLD by his «1 tohtab tur»). All ten remaining audit
defects fixed, each with a test SHOWN to fail without its fix: voided costs
out of P&L/cash-flow/profit (deltas, plus the crash-orphaned-allocation case),
payments name their cash box (form only — `account_id` existed since 0020,
historical NULLs stay "not yet placed"), handover act paginates (50-box act =
2 pages, rows verified ON page 2), customs docs read `batchMemberFilter` not
the live pointer, receipt void refused once any box left the shelf (FOR
UPDATE + `VoidError`), checkbox field parses the real `['off','on']` wire
shape, `/pipeline` gated on `reports.own_clients`, `/api/health` really
probes db+storage+jobs (`ping()` NOT via the ensureBucket latch; the probe
never calls `startBoss`), Postgres tuned via compose `command:` flags (unit
tripwire pins the block incl. the `postgres` first token; applies on
container RECREATE — off-hours, backup first, halve values on a 2 GB box),
and attachment reads get `decideAttachmentRead` in LOG-ONLY mode
(`wms/attachments/access.ts`, `[attachment-authz]` lines in docker logs;
the flip to 404 is a separate owner-approved change AFTER reading the logs).
No migration in this round. NOT yet demonstrated: a route-level spy test on
the warn line itself — the predicate is unit-tested and the serve-path is
exercised by the whole e2e suite.

Round 14 — the owner's item 3 (#370-372, «davom et va iloji bolsa mobile
friendly crm qilib ber kanban viewparni»). The phone board is a snap-swipe
carousel: full-width sunken columns (cards scroll inside, page does not),
sticky chip strip under the h-14 app bar, scroll position owns the active
chip (600 ms guard while a chip tap's smooth scroll is in flight); move
buttons stay — touch drag refused again. One file (`components/kanban.tsx`),
both boards inherit; the m8 e2e now asks the COLUMNS whether a card moved
(all stages are in the DOM). Composers unified in `components/composer.ts`:
fine pointer Enter=send / Shift+Enter=newline, coarse pointer newline-only
(button sends) via `(pointer: coarse)` + `useSyncExternalStore`; all three
autogrow, resize-none; note box deliberately keeps no-Enter-send. E2E RULE:
mobile project emulates touch — specs must press the send button, never
type Enter. `viewportFit: 'cover'` + `pb-safe` on the four focus-mode
action bars. PHOTO SEND (item 15's second half, migration 0043): composer
📎 pre-binds ONE photo (≤10 MiB, the incoming cap) to a minted `tg_outbox`
group id; `queueReply` verifies own-upload/kind/size and caption ≤1024
(refused, never truncated); the listener `sendFile`s, writes the echo row
ITSELF and claims the photo onto it (`recordSentPhoto`; Telegram's echo =
no-op replay; `wasSentWithPhoto` stops re-downloading own bytes); missing
bytes → permanent 'photo_missing'; `deleteAttachment` maps the new FK to
'in_use'; cancel keeps the photo row. The `tg_outbox` authz branch shipped
in the same commit as the allowlist entry. No albums by design. NOT tested
live against Telegram (no network here): the send path's gramjs call is
covered by rules-tests + the queue/claim/echo integration suite, and the
first real photo send should be watched in docker logs.

Round 15 — the owner's item 4 (#373-374, «buni ham qil»). All four working
roles now wake to a workflow home: ONE resolver (`wms/home/role-flows.ts`
`buildHomeFlow`, narrowest job wins, warehouse scope beats all, admin/
super_admin deliberately keep tiles — m9o's tripwire). Sales = calls hero
(followUps) + funnel/waiting-chats/debtors/open-deals; logist = verdict
queue hero + warehouseFlowCounts reused UNSCOPED + /transit + cost-missing;
accountant = /accounting hero + receivables (warn >60d) + THIS-month
unplaced payments (month-bounded on purpose) + recurring-due (mirrors
generateRecurring's idempotence predicate; a VOIDED posting counts as due
again — tested) + cost-missing via /dashboard (his /batches gate bounces).
Suppressed-tile list rides on the flow (`flow.hrefs`). New testids
`{logist,sales,acc}-flow-*`; e2e m9s (3 tests, m9o's discipline: digits +
testids, arrival-promise count moved and moved back). Batch card adopted
CardCols: header block (h1 FIRST — m9m reads `h1.first()`; STATUS_CLASS
literal colour map; pair code; stage actions) stays ABOVE the grid (rail
renders first on phones), main = contents/loaded-boxes/costs, rail =
VED/vehicle/driver/tracking/pricing/tasks/fields. Zero testid changes —
every m3/m4/m5/m9/m9m batch-card assertion passed untouched. New i18n keys
×4: home.flowPlansPending/flowUnassignedPayments/flowRecurringDue.

Round 16 — stage 5 begins (#375-376): **phase 4 mentions** — notes stay
plain text; `MentionTextarea` dropdown inserts the CANONICAL full name and
the server re-finds names (`crm/mentions.ts`, longest-name-first spans,
word boundaries, duplicate names → both); the named person gets
`MentionedInNote` INSTEAD of the thread copy (one message); contact-log
path pings only mentions; hand-typed partials match nobody; self-mentions
dropped; delivery is Telegram-only — stated to the owner, no in-app bell.
**Phase 6 approvals** — `issue_approvals` (migration 0044, additive):
who asked / who decided / why / until when + the debt SNAPSHOT as a
CEILING; the gate demands approved AND unexpired AND amount-covered in one
`FOR UPDATE SKIP LOCKED` select, consumes AFTER the handover insert (FK,
same tx — the one-step draft was refused by the FK itself, caught by the
new test); one live request per (client, warehouse); single-shot decision;
TTL setting `debt_approval_ttl_hours` (24) read at decision time;
deciders = `usersWithPermission('finance.debt_override')` from the
editable grants; debtOk checkbox STAYS for holders; `/approvals` screen +
issue-screen banner (ask button / pending / granted-until). Both new event
types in MUTE_GROUPS.alerts, MentionedInNote beside InternalNote — the
mutes tripwire reads `buildRecipients` itself. e2e m9t (mentions dropdown
in the browser); the approvals browser half deliberately has no e2e —
integration-proven through the same functions the buttons call.

Round 17 — the deal open items (#377-378), owner OK'd AI for the customs
side («rastamojkani hisoblash guruxlash uchun AI ishlatsang boladi»).
**Discount form** finally writes the 0030-era columns: mandatory reason,
audited, 0 clears (audited), controlled inputs (React resets a form when
its action returns — the refused save must not eat the amount), gate =
deal-write list (re-pricing's power, not finance.manage), charge prefill
subtracts it, ledger untouched (void+re-post is finance's corrected path).
**dealProfit** (per deal, never per line): non-void deal charges − the
boxes' cost_allocations shares (costEntries.voidedAt belt-and-braces per
#360, proven red without it); batch-priced money on the deal's trucks is a
LABELLED separate line, never pro-rated; panel gated `finance.reports`;
migration 0045 = client_transactions.deal_id partial index. **50-goods
import**: pure header-detection (`deals/goods-import.ts`, ru/uz/zh/en
keys, volume claimed before weight, line TOTAL beats unit price, «Итого»
dropped, headerless → first-text-cell rows); route handler (#291), 5 MB /
500 rows, content-validated; memory-first codes, then
`proposeGoodsGrouping` (claude-opus-5, structured output) proposes groups
with confidence + ESTIMATED duty % (advisory, never persisted); one bad
code is blanked+demoted, not fatal; no key/refusal → manual mode (what CI
e2e m9u proves — no key there); nothing writes until the VED manager
confirms into the existing replace-all saveLines; LinesForm keyed by
content so the server-side replace shows. First live grouping should be
watched in docker logs (needs server ANTHROPIC_API_KEY).

Round 18 — phase 7 automation rules (#379-380). No elaborated spec existed
(the two words in the plan were the whole agreement) — v1 designed and
STATED to the owner as reversible: rule = trigger (lead/deal ENTERS stage,
or 1 of 10 curated events — audit-only types not offered) → action
(create_task with assignee STRATEGY owner/actor/fixed + dueDays +
priority, entity-linked; or notify userIds with card link).
`LeadStageChanged`/`DealStageChanged` emitted from EVERY stage write path
(move/edit/convert — the edit forms were silent second paths); engine runs
in processPendingEvents per event, per-rule try/catch, structurally cannot
cascade (actions emit no events); task author = rule author; AutomationRule
respects mutes (operations group); gate `admin.settings.manage` (no new
permission — #170 seed-skip); stage ids un-FK'd; fire_count on the list.
Migration 0046. /admin/rules + hub tile. crm+bitimlar action run() helpers
now kick JOB_PROCESS_EVENTS. Deferred, stated: time triggers, conditions,
{placeholders}. Found on the way (#380): processPendingEvents drained only
50 events/minute (now bounded batch-drain 40×50); attachment-access had
left a QUEUED tg_outbox row since round 13 that outbox's claimNext would
claim — latent because vitest orders files by DURATION CACHE, so adding
any file can reshuffle; cleaned at source. VITEST RULE: leftover state in
integration files is worse than in Playwright — the order is not even
lexical. e2e m9v deletes its rule (a rule is CONFIGURATION, #183).

Round 19 — phase 8 custom entities (#381-382), the LAST «mukammal» item.
An object invented on /admin/entities (label + who-may-edit as FOUR choices,
`WRITE_CHOICES` — «everyone» = empty list = any signed-in staff) is a
`custom_entities` row (`is_custom`, `label`, `write_permissions`; migration
0047 also adds `custom_records`: name/note/active, FK entity_code, soft
deactivate only). `entities/service.ts` `resolveEntity` is THE single door
(registry first, then active custom rows) and every registry consumer now
asks it: saveField, field actions, fields/tasks panels, createTask,
aboutLabels (names records via `recordNames`), automation linkableEntity,
attachment authz. Codes MINTED `x_`+time36+noise (FK/URL for life; prefix
reserves the namespace); audit ids = uuidv5(code) under a fixed NS because
audit_log.entity_id is uuid. Generic UI at `/o` (index tiles, list with the
phase-2 field columns/filters reused from admin/clients, card = name/note +
CustomFieldsPanel + TasksPanel + HistoryTab); nav `/o` added to ALL curated
menus (the warehouse fence in nav-relevance.test went 8→9/11→12 and SAYS
so); /admin hub tile; gate `admin.dictionaries.manage` (no new permission,
#170). THE near-miss: `syncEntityRegistry` deactivates codes not in
ENTITY_SPECS — exactly what an owner row is; the WHERE now demands
`is_custom = false`, proven by stripping the guard and watching the seed
kill the row (#166). Tasks route x_ codes to `/o/<code>/<id>`. e2e m9w
deactivates its type at the end (a type is CONFIGURATION, #183). Cut from
v1, stated: lookup fields AT custom entities, Telegram deep links to
records, per-record chat.

Round 20 — the owner's leak report (#383-384, «nega superadmindan ulangan
telegram account chatlari hamma accountga korinyabti»). The schema and the
WRITE path were per-account from birth (`manager_user_id NOT NULL`,
replyAccountFor = own account only); every READ ignored the column. Now a
Telegram conversation is PRIVATE to the manager whose account holds it —
`listConversations(viewerId,…)`, `conversationFor(clientId, viewerId,…)`,
`conversationCount(viewerId)`, `pendingFor(clientId, viewerId)`, the
lenta's two tg branches (`clientFeed(clientId, viewerId, opts)` — viewer
REQUIRED, not an option, so no caller can forget), both dock routes, the
sales home waiting-chats count, and the card thread panel. Shared lenta
sources (cargo/money/notes) stay company-wide; `conversationManagers`
names deliberately stay (who talks ≠ what was said). NOBODY exempt incl.
super_admin — a supervision view is a stated, reversible widening away.
Attachment authz: `enforce` flag on `AttachmentAccessDecision`; ONLY the
tg_message/tg_outbox branches set it (permission AND own-account; outbox
also queuedBy) and the route 404s on it — everything else stays log-only
per #369. Three leak tests (crm list/thread, feed, photo authz) each
SHOWN red with its guard stripped (#166, string-edit never git checkout).
No migration. E2E note: m9n/m9r tolerate scoping because integration
leftovers carry manager = first seeded user (the owner) and m9n already
asserts the empty state when rows vanish.

Round 21 — the owner's three follow-ups the same day (#385-387). (1)
SUPERVISION: `tgViewerFor(actor)` → `{id, all}`, `all` = super_admin ROLE
(not a permission — #170); every tg read takes the viewer (list names each
row's managers via array_agg; thread/dock/pendingFor/photo-authz widen the
same way; `seesAllTgChats` in access.ts); replying stays own-account only.
Red-proof: `all` branch stripped → supervision asserts red. (2) SPLIT:
clientFeed dropped its two tg branches AND the viewer param (lenta =
shared record again: notes/cargo/money); `TelegramThread` (was dead code)
resurrected on client/deal/lead cards under the lenta, rewired onto
conversationFor(viewer); TelegramReply moved out of the lenta into the
chat panel; feed tests pin the ABSENCE (client with a tg row whose lenta
must not show it). (3) CONNECT: `crm/telegram-connect.ts` — in-memory
pending gramjs login per user (TTL 10 min, config checked BEFORE a code
is wasted, always actor's own account), `/suhbatlar/ulash` (phone → code
→ 2FA password; controlled inputs), `pnpm tg-listen` with no arg is now a
SUPERVISOR: scans tg_accounts every 60 s, starts listeners for accounts
it isn't holding, skips signed_out, 5-min backoff on failed starts;
compose command dropped `--tg $TG_LISTEN_PHONE`. e2e m9x proves the
honest not_configured refusal (CI has no TELEGRAM_API_ID). NOT live-tested
against Telegram (no network here): watch the first real connect in
docker logs.

Round 22 — the queued Telegram leftovers (#388). Migration 0048
(manager-led index for the round-20 scoped reads). PURGE of an excluded
chat's stored rows+photos: `purgeExcludedChat` (exclude-only, audited
counts, storage best-effort after db rows; tg_outbox deliberately kept),
«chat-purge» button with confirm on /suhbatlar/qaysi excluded rows via
`excludedLeftovers` counts. TEST LESSON: the refusal test first looked up
an included rule and skipped itself when none existed — a conditional
test proves nothing; mint the fixture unconditionally. EDITS: listener
EditedMessage → `applyEdit` (UPDATE-only = the privacy proof: an edit in
an unkept chat cannot create a row). `tg-import --media [n]`: photos for
kept history via pure `mediaBackfillPlan` (media, no attachment, newest
first, cap default 50/chat — capped BECAUSE photos-to-Drive is still on
hold and MinIO has no off-site copy). Deferred: purge has no e2e (the
predicate+action are integration-proven; a browser press needs seeded tg
config, #183).

Round 23 — warehouse scoping as a roles COLUMN (#389), the deferred
access item that was never blocked on the seller logins. Migration 0049;
`getActor` reads the column via exported `loadUserRoles`; seed stamps the
flag ONLY on INSERT of shipped roles (screen owns it after birth — the
grants_customised lesson); /admin/roles checkbox through `setRoleScoped`
with the own-role guardrail (unticking your own role's scope =
self-widening); WAREHOUSE_SCOPED_ROLES stays as the seed bootstrap +
tripwire anchor. Red-proof: column read stripped → invented-role test red.

Round 24 — home feedback (#390): «1 qatorda 1 button o'xshamabti».
FlowHero deleted; every hero (warehouse receive, logist plans, sales
today, accountant money, tile-home first action) is now an ordinary
FlowRow/Tile with the SAME testid (m9o/m9s untouched). The /bugun task
strip deliberately stays (alert, not a door). Icon pass = kill in-screen
duplicates: arrivals→clock, approvals→check, my-clients→user, /o→menu,
pipeline→report; flow rows transit→map, debtors/receivables/costs→wallet,
recurring→calendar. No migration.

Round 25 — the owner's 6-item list, items 1-4 (#391): exclude-from-chat
now purges too (excludeAndPurgeChat; confirm states it); `AutoRefresh`
(router.refresh, 10 s, visible-tab only) on the thread screen kills the
stale «navbatda» bubble and shows incoming live; `codesSharingPhones` in
the thread header (all active codes on shared phones, own first);
`chatBadges(viewer)` puts 💬/💬! on lead+deal kanban cards, viewer-scoped
per #383. Item 5 (PWA web-push) was then PARKED by the owner («hozircha
telegram ham tursin» — Telegram stays, per-user mutes already exist);
item 6 became round 26.

Round 26 — the owner's item 6 (#392-394, «6 ha zor bo'lardi»): a deal
follows its linked cargo through the funnel. `deal_stages.cargo_trigger`
(migration 0050, nullable/additive; seeded stages carry none) names one of
FIVE states = the five warehouse events: received/departed/arrived/ready/
handed. Engine: `deals/auto-stage.ts` resolves event→deals (receiptId
directly; batch+handover through `box_movements` per #152; ReadyForPickup
client-filtered) and `applyCargoTrigger` (in service.ts) moves FORWARD only
(sortOrder), open deals only, never into lost (a lost needs a person's
written reason), always THROUGH `moveDeal` — audit + DealStageChanged +
phase-7 rules hear it. `linkReceipt` of a confirmed receipt counts as
'received' (linking is where the owner starts). Platform hook: dynamic
`await import` in `processEventBatch` beside `runAutomationRules`, own
try/catch (the boss.ts crossing pattern). **BatchUnloaded was declared
since M4 + offered as a rule trigger since round 18 and emitted NOWHERE**
— `finishUnload` now emits it; owner told any existing rule on it goes
live. First deal-stage EDITOR: `/bitimlar/etaplar` (⚙ on the board), gate
`crm.manage` (#170), mirrors the lead editor incl. in-tx needs_open/
needs_won; refuses trigger-on-lost. e2e: none that creates stages (#183 —
integration-proven through the same functions). Red-proofs ×3 (#166):
forward-only strip, kind-guard strip, hook stub (5 event tests red, link
test green). Test file drains pending events BEFORE minting trigger
stages — its stages are CONFIGURATION while they exist.

Round 27 — the owner's split-shipment rule (#395), his design verbatim:
first part drives the early stages, and before «topshirildi» the deal
parks at a **«qisman topshirildi»** stage until everything is handed.
`handed` REDEFINED = every box of the deal's cargo issued (safe: round 26
never deployed, no trigger configured anywhere); new trigger value
`handed_partial` (migration 0051 widens the CHECK) is only ever a TARGET
— on BoxIssued, `dealFullyIssued(dealId)` (lost/void out of the
denominator, ≥1 real issue required — the deferral's lesson) splits deals
between the two targets. Single-shipment deals skip the partial stop;
no partial stage configured = deal waits at its column. Red-proof: split
stripped → partial test red. i18n: triggerHandedPartial ×4, triggerHanded
re-worded «to'liq».

Round 28 — the owner's hisoblash SLA (#396-397, his three answers: measure
request→SAVED, sotuvchi picks the VED person, deadline by item count).
(A) Hour-level tasks NEEDED NO MIGRATION — due_at was timestamptz + all_day
since phase 3; the form gained an optional time input + hidden
`getTimezoneOffset` field, `parseDue(raw, tzOffsetMin)` converts the
typist's WALL CLOCK to the instant (Tashkent −300 → 14:00 = 09:00Z; the
UTC server alone would store timed deadlines 5 h late); timed tasks render
on the reader's clock and go red at their minute; Telegram prints
Asia/Tashkent; all-day convention untouched; dock route sends formatDue.
(B) `calc_requests` (migration 0052; one open per card via partial unique
index): `requestCalc` (assignee must hold ved.docs from editable grants,
refuses duplicates) opens a priority-1 TIMED task via createTask
(`calcDueMinutes` = min(30×items, 120)); the clock stops when the WORK
lands — `saveLines` → completeCalcForDeal (dyn import, fenced) closes
request+task; leads close via completeTask → completeCalcForTask (platform
→wms dyn import); 5-min sweep `registerCalcWorker` flags lateness ONCE
(`overdue_notified_at`) to requester+super_admins, never the assignee;
'CalcOverdue' in MUTE_GROUPS.alerts. UI: CalcPanel on deal+lead cards
(banner when open, red when late), `/reports/hisoblash` (gate
reports.all_warehouses, per-VED done/avg/max/on-time/open + live queue).
ROUTES gained `deal:` (task about-links). e2e note: task form kept
testid task-due as type=date; new task-due-time beside it. Red-proof:
saveLines hook stripped → clock-stop test red. m3 e2e flaked once on the
first full run, green alone and on the full re-run.

Round 29 — the accountant's pains (#398-399, owner's answers: rastamojka
per PRIXOD in Excel columns, batch-money screen = the 4 things, no cash
shifts). NO migration. (1) **Receipt-cost GRID** on the batch card
(`receipt-cost-grid.tsx`, main column under costs): rows = the batch's
receipts (`batchReceiptRows` via batchMemberFilter #152), columns = the
owner's active cost types; one save → `addReceiptCostsBulk` → ordinary
scope-receipt `addCostEntry` per cell (audited/FX/allocated — engine can't
tell grid from form); membership RE-PROVED server-side (red-proof:
strip → foreign-receipt test red); already-entered sums under cells via
`receiptCostMatrix`. LESSON: grid's currency select briefly shared
`aria-label="currency"` with CostPanel — m9's strict locator refused; an
aria-label is an API (now "grid currency"). (2) **Pricing page = partiya
moliyasi**: + per-client OVERALL balance (labelled honestly — payments are
account money, not truck money) + ledger links; pricingTitle re-worded ×4.
(3) **Payments register** `/finance/reestr` (`paymentsRegister`, period
filter, kassa column, `buildPaymentsXlsx` via /api/accounting/payments —
gate finance.view NOT finance.reports: who paid ≠ margin), acc-flow row
`acc-flow-payments`, /finance header link; writing stays on the client
ledger (search → card). METHOD told to owner: internal legs' freight goes
on the ORIGIN batch (YW 30$/kub on YW-001), never blended onto the export
batch; shared customs costs on the export batch basis 'weight'.
Same-day follow-ups (#400): per-client «prevLegs» split (totalUsd −
batchUsd) + `batchClientCostBreakdown` details element (press, not hover)
on the batch-money screen; grid columns seeded by fixed code
(customs/zatamojka/cct/freight — screen owns after birth); grid restyled
Excel-wise (borders, zebra, per-column totals ×2). THE FIND: the seeded
«Растаможка / Rastamojka» name overflowed the 360px viewport on
/admin/cost-types → mobile Chrome ZOOMED THE WHOLE PAGE OUT → every click
coordinate shifted → m9p 60s-intercept loop; diagnosed by
elementsFromPoint probe (innerWidth 373 ≠ viewport 360), fixed with
flex-wrap on the card header + add-button moved above the list. LESSON:
any row wider than the mobile viewport rescales the entire screen —
Playwright coordinate mismatch = suspect page zoom first. Also: a stale
`pgboss.version.maintained_on` (>10 min, no server running) makes
/api/health 503 and Playwright's webServer time out — local-only state;
fresh db or `UPDATE pgboss.version SET maintained_on = now()` clears it.

Round 30 — the owner's «3 dagi ishlarni boshlaymiz» (#401). (a) VED home
flow: `vedFlowCounts` (own open calc requests + late count; departed
batches with `sent_to_agent_at IS NULL`; TNVED-less lines on open deals);
`kind: 'ved'` in buildHomeFlow AFTER sales (both-hats person lives the
funnel); testids ved-flow-{hero,docs,tnved}; m9s 4th test (user 0004);
i18n home.flowDocsPending/flowTnvedMissing ×4. (b) Attachment ENFORCE
flip: `decideAttachmentRead` wrapper stamps enforce on every coded deny;
`unmapped` deliberately stays log-only (legacy free-form types = old real
files; warn line is their inventory); red-proof: stamp stripped → 3
refusal tests red. (c) Deal-stage editor completed: `reorderDealStages` +
`deleteDealStage` (move-first, in-tx open/won law), DealStageTools on
/bitimlar/etaplar, testid delete-deal-stage; editor test restores order
(#154 — the funnel's order is CONFIGURATION). Yashik parking LIFTED by
the owner («unda shu yashikni ham tuzat») — adversarial crate audit
launched (load/lifecycle/money lenses), findings fixed in round 31.

Round 31 — the yashik audit round (#402-406). 20 candidates → 11 CONFIRMED
by per-finding adversarial verify; ALL fixed, each red-proven by string-
strip (#166). MONEY: createCrate now recomputes the crating entry after
commit (was amount_usd NULL + zero allocations for ever — unanimous find);
crate scope reads `crate_packed` movements, NOT live crate_id (dissolve/
issue erased allocations on the next sweep); crate costs correctable
(costEntrySchema scope 'crate', CostPanel on crate card, gate
costs.enter_receipt at crate wh, void branch + revalidate in costs
actions). SCAN: stray-crate re-scan crashed on `values([])` (empty toLoad
→ 500 → outbox jammed FOR EVER, #221's failure mode reintroduced) — now
'duplicate' with strays still named; scan_events written only for boxes
the scan MOVED; addedOnSpot is per-BOX (`isSpot`) — flags/cause/event/
alert only for real strays; same empty-values crash found by the new test
in dissolveCrate (memberless crate — receipt-void emptied it). RULE: any
values(list.map(…)) behind a filter needs the empty guard. UNLOAD: crate
fan-out accepts ONLY members that rode THIS batch (short-loaded member
kept crateId and was TELEPORTED to dest — client told cargo arrived that
sat in Yiwu, immediately issuable); left-behind NAMED in ack.notArrived;
reality-wins stays for single-box scans; crates.warehouseId follows landed
boxes (frozen-at-origin crate was unplannable/undissolvable at dest);
landing retires journey flags (added_on_spot/missing rode onto later
manifests); manifest reads THIS batch's load events (crate column + ⚠
survive reprint after handover); origin inventory lists only present-here
members, drops empty crates. GUARDS: crate on a second open plan refused
at submit (`crate_on_another_plan` + i18n ×4; the old failure killed the
agent's VERDICT with bare insufficient_stock); receipt-void and lot-edit
shrink clear crateId (void ghost jammed the crate for ever); client change
on crated cargo refused (`boxes_crated`, assign form → useActionState +
receipts.assignCrated ×4). 8 new tests (m2×3, m3×3 — the confirm-scan
test loads planned+stray in ONE scan or isSpot doesn't bite, m4×2). No
migration. Verify rejections worth keeping: crate dims label-only and
«1 place» plan-granularity are DESIGN, not defects.

Round 32 — the owner's empty-card report (#407): a person's several GS
codes share one phone, the import pinned each chat to the code the phone
matched, and TelegramThread asked for the CARD's exact client — the deal
on the sibling code showed nothing while /suhbatlar held the chat.
`threadClientFor(clientId, viewer)`: exact client first, else the ONE
phone-sibling holding a thread (activeClientsByPhone), ambiguity refuses
(the lead resolver's rule); panel names the sibling code, links and
REPLIES onto the code that holds the chat; viewer scoping unchanged.
Red-proof: sibling branch stripped → crm sibling test red. NEXT AGREED:
the staff-side Telegram bot round («endi telegram botni mukammal
qilishimiz kerak hodimlar ishlashi uchun») — proposals sent, his picks
awaited.

Round 33 (part 1) — his answers arrived (#408): rank-and-file stays
own-account; SUPERVISION widened to `seesAllTg` = super_admin | admin
role | ved.docs GRANT (editable, #170 — reason: calc files land in
whichever manager's chat). Every tg door asks ONE predicate: `canReadTg`
on thread panel + /suhbatlar pages + dock routes + app-bar 💬;
/suhbatlar in ved menu + nav item permissions += ved.docs; photo authz
seesAllTgChats = alias of seesAllTg. Replying stays own-account.
Red-proof: both new clauses stripped → predicate + photo tests red.
APPROVED for next batches: all 6 staff-bot items (task-complete buttons,
bot lookup, morning plan, approval buttons, unanswered-client reminder,
load/unload summary) + AI calc intake (client sends files/photos/texts →
AI analyzes + completeness verdict → manager confirms → lands in the
lead's hisoblash section). Design sent; batches to build next.

Round 34 — his three answers (#409). (1) SHIPPED: `threadManagers` chips
on card panel + /suhbatlar/[clientId] (`?hodim=` filter);
`conversationFor(clientId, viewer, limit, managerId?)` honors managerId
ONLY under viewer.all (red-proof: unconditional param → sneaky test red);
names stay shared, content stays scoped. (2) AI intake REDESIGNED by him:
staff opens the BOT, «Hisoblatish» mode, forwards files/photos/texts +
client info; result = card on the lead (or deal if coded client) whose
lenta carries AI's TNVED codes/grouping steps. (3) All bot batches YES;
hisoblash has THREE sections: yo'lkira / rastamojka / podklyuch;
rastamojka+podklyuch: AI checks cargo completeness (kg, kub, tovar nomi);
yo'lkira: from-city/to-city/kub/kg/tovar checked, accepted with a
confirmation; bot entry = separate STAFF and CLIENT buttons. Clarifying
questions sent (podklyuch scope, freight tariff table, who may use
hisoblatish, client-button scope); batches to build on his answers.

Round 35 (batch A) — his four answers (podklyuch = rastamojka+yo'lkira
combined; the bot COLLECTS, staff quote; hisoblatish for all staff;
client button = cabinet only) → staff bot batch A SHIPPED (#410):
`telegram/staff-bot.ts` (decisions, integration-tested) +
`staff-handlers.ts` (grammy shell, registered BEFORE the cabinet, next()
for foreign chats). Two-door /start (entry buttons e:s/e:c); staff
phone-link via verified contact vs ACTIVE users (staffPhonesMatch —
platform-local restatement, no wms import), chat_taken refusal;
TaskAssigned carries «✅ Bajarildi» (buttonsFor at SEND time in
sendPendingTelegram; notifyStaffTelegram grew `extra` → taskId), two-step
result capture (in-memory TTL pendings), completeTask under the chat's
honest actor; DebtApprovalRequested carries Ruxsat/Yo'q — permission
checked IN the bot (chat id ≠ session); «📋 Bugun» button serves
composeMyDayText (extracted from the tasks digest — push and pull say
the same words). Red-proofs: permission gate + chat_taken stripped →
tests red. NOT live-tested against Telegram (watch first real press in
docker logs). Batches B (lookup, unanswered reminder, load summary) and
C (hisoblatish AI intake) next.

Round 36 (batch B) — three items, one rule: the bot may know only what
the person already knows (#411). LOOKUP `wms/bot/lookup.ts` (client code
/ box / crate CR- / batch), reached by dynamic import from
`lookupFromBot`; `botActorFor(chatId)` = getActor WITHOUT a session
(perms union + scope from the roles COLUMN + assigned warehouses); every
branch asks `inScope` (in-transit box judged by its batch's TWO ends) and
the balance line needs finance.view/manage. UNANSWERED: migration 0053
adds `tg_messages.reminded_at` + partial index; `unansweredChats` =
DISTINCT ON (client, manager) newest row, direction 'in', unmarked, older
than `unanswered_reminder_minutes` (setting, 30, 0 = off); marked after
sending so ONE silence reports ONCE; 5-min worker `JOB_UNANSWERED`;
'ClientWaiting' in MUTE_GROUPS.alerts. SUMMARIES: finishLoading /
finishUnload → notifyStaffTelegram to `usersWithPermission('plans.manage')`
(now exported from notifications/service), AFTER the tx, exceptUserId =
the presser; 'LoadFinished'/'UnloadFinished' in MUTE_GROUPS.operations
(routine news, not alarms). Red-proofs ×3: money gate, box scope check,
reminded_at filter. Batch C (hisoblatish AI intake) next.

Round 37 (batch C) — «Hisoblatish», the last approved bot item (#412).
Flow: 🧮 button → section (yolkira/rastamojka/podklyuch) → client hint →
material (text + photos/documents) → «Bo'ldi» → analyse → review →
«Tasdiqlash». `wms/calc/intake.ts` holds the PURE decisions
(REQUIRED_FIELDS per section — rastamojka wants no route, podklyuch =
both; zero counts as missing; summary + lenta-note text; parseClientHint);
`intake-manual.ts` reads typed kg/kub/route and WINS over the model;
`intake-ai.ts` = claude-opus-5 structured output, extracts + explains,
never prices, returns null on no-key/refusal; `intake-land.ts` lands it
— coded client → newest OPEN deal (or a new one), stranger → lead,
second request from the same phone joins the first card, ambiguous phone
refuses. Collection state = in-memory 30-min TTL (`telegram/calc-intake.ts`),
files stored on arrival pre-bound to the minted crm_activity note id
(#180); a bot restart mid-collection loses the typed text — stated.
Calc clock NOT started here: the VED picker lives on the card (round 28).
Red-proofs ×2: rastamojka route requirement, ambiguous-phone resolve.
LESSON: JS `\b` is ASCII-only, so «120кг» never matched — negative
lookahead + `u` flag (caught by the test, not by reading).

Round 38 — the owner's split-shipment question («bitimga 2-3 ta prixodni
qanday biriktiraman») exposed a one-way door (#413): both linking paths
(receive wizard, deal card) only ADD, and the deal card offers
`unlinkedReceipts`, so a prixod on the WRONG bitim vanished from every
picker — `linkReceipt(id, null)` existed since birth with no button.
`DealLink` on the receipt card: current deal as a link, picker of the
client's open deals + ALWAYS the deal it is on (won/lost included — the
open list would hide the mistake), empty option detaches. Gate
`canWriteDeal` (deal-write list, not a warehouse permission). Service
untouched. STATED: detaching does NOT walk the funnel stage back — a
stage is a person's record. New i18n `receipts.deal`/`dealNone` ×4;
`deals.unlink` finally has a caller. Red-proof: panel deleted → m9h red
at `receipt-deal-pick` on a fresh db. No migration.

Round 39 — kontragentlar, his money round (#415, «transportlarni qarzga
olamiz … hisobini oladigan qilaolamizmi»). The ledger had ONE counterparty
(the client); trucks on credit, customs paid from another firm's account,
Chinese rent+salaries settled through the transport company, and the two
cash buyers were all costs with no creditor. Migration 0054 (additive):
`partner_types` (editable incl. «Boshqa»), `partners` (optional client
link, ONE account per client), `partner_transactions` (charge / receipt /
payment / offset / adjust) + nullable `partner_id` on cost_entries,
expenses and client_transactions + `customs_partner_id`/`customs_by_client`
on batches. THE RULE: a cost and a debt are different facts — naming a
partner on a cost writes a `charge` POINTING AT the cost row (P&L reads
costs, partner screen reads debts, neither counts the other); paying is
money moving, not a second cost; voiding either side voids the other. DB
`CHECK ((type IN ('receipt','payment')) = (account_id IS NOT NULL))` keeps
the cash-flow honest. A partner-settled expense DROPS its account_id.
`receipt` is the cash buyers' first leg (som in, we owe dollars, residue =
rate gain, closed by a signed `adjust`). THREE-CORNERED SETTLEMENT
(`/kontragentlar/hisob`): two SEPARATE amounts/currencies — his words, the
firm states its own rate — gap printed, never averaged; proof (file or
note) mandatory and the file must be the actor's own upload. Batch card:
customs firm (or «mijoz o'z firmasi bilan») + an attachments panel (batch
had none). Gates: read finance.view, write finance.manage (his answer);
warehouse never sees it. New attachment types `batch` + `partner_transaction`
(allowlist + authz branches). Red-proofs ×4 (cost→charge link, expense's
dropped cash box, proof requirement, paired void). e2e m9y RETIRES its
partner at the end — while active it adds a payer picker to every cost and
expense form (#183). NOT built, stated: opening balances (he does not know
the totals yet).

Rounds 40-42 — the counterparty round's own follow-ups: money reports
taught about partner receipts/payments (`accountBalances`, `cashFlow`,
new `companyBalance` + `/accounting/balance`), `/kontragentlar` opened to
moliya/VED/buxgalter/admin, per-receipt customs (migration 0055) so a
client clearing their own cargo inside a shared truck is recordable, a
payer picker on receipt/crate/batch cost forms and on expenses. Then the
layout bug that cost three rounds (#419): `.input` carries `w-full` and
beats a plain `w-24`, `shrink-0` then forbids the box to give the row
back — the amount field collapsed to a sliver and only the owner's
SCREENSHOT found it. Two process lessons, both mine: a UI change shipped
without ever being looked at in a browser is a change nobody has checked,
and when a user says «tuzatilmagan» after the server is proven current,
ask for the screenshot FIRST.

Round 43 — «boshqa 2 tasiniyam korib chiq», done the way round 42 was not:
opened at 360x800, screenshotted, looked at. **Item 3 was invisible** —
per-prixod customs was a `<details>` nested inside the collapsed VED panel,
two taps deep with nothing on either fold to say it existed (#420).
Rastamojka now has its own panel whose BADGE names the firm and counts the
prixods answering for themselves. Three controls were rendering unreadably
narrow, all the same shape (#421): the customs picker read «Ка», the cost
form's basis read «по», the attach tile's label hung outside its card. Each
gets its own line. The per-row save button appears only when the answer has
changed (#422). Item 2 was correct and reachable all along (#423) — verified
by logging in AS the warehouse operator, not by reading the gate.

Round 44 — an adversarial audit of everything rounds 39-43 touched, four
lenses, per-finding verification: **17 defects, all mine, all from that
week** (#424). Four about money: voiding the CLIENT half of a settlement
left the partner offset live for ever (#425); a cash box in any currency
but USD/UZS was worth zero, with a comment claiming the opposite (#426); a
partner-named cost with no FX rate wrote the firm's name and no debt, and
the rate arriving later did not repair it (#427); retiring a counterparty
dropped its debt from the register but not the balance sheet, and hid the
only door back to its card — same one level up for a hidden partner TYPE
(#428). Plus: `adjust` printed the opposite sign to the balance it made,
the ledger table rescaled the whole phone, a counterparty could never be
renamed though `savePartner`'s update branch had always existed, the
expense form asked for a cash box it then discarded, `common.confirm`
existed in no bundle (#429). THREE TRIPWIRES because three had shipped
before under another name (#430): `style-cascade.test.ts` (a bare width on
`.input`), `i18n-keys.test.ts` (a literal `t('…')` key in no bundle — the
fourth instance of #163), and the rule that **a red proof is undone by a
string edit, never `git checkout`** — doing so here reverted the
uncommitted fix along with the strip. m9y now settles before retiring,
which is the truer demonstration anyway (#431).

Round 45 — the SPEED round (#432-436, owner «tezlikni hal qil»), measured
on a clone of his real data before anything was changed. All 22 main
screens timed: worst server time 313 ms, no query over 200 ms. COUNTING
round trips instead of timing them found the real thing — `/accounting`
issued **1,564 queries for one screen** (`/accounting/balance` 1,611):
`accountBalances()` was six queries per cash box, he keeps 86, and three
panels each asked for the same list. Now five grouped aggregates + a JS
join wrapped in React `cache()` (the `getActor` memo): **1,564/193 ms →
23/44 ms**, balance **1,611/186 ms → 31/53 ms**. Everything else issues
20-70 distinct queries, none over 30 ms — the database is no longer the
story. `log_min_duration_statement=200` added to the compose block (pinned
by the pg-tuning tripwire). What was actually slow was SILENCE: App Router
shows the old screen for the whole Germany→Uzbekistan round trip, so
`NavProgress` starts a 2 px line on the CLICK and ends it on the URL
change, invisible for the first 140 ms so a prefetched page draws nothing.
It cost three rebuilds to a trap worth knowing: a `<Suspense>` boundary
(which `useSearchParams()` forces) hydrates LATE, so the component rendered
while its effects had not run and the click listener was never attached —
the fix was to drop both navigation hooks and watch `location.href` on the
tick it already runs. Also: never key an effect on `useSearchParams()`
itself (new object every render); key it on `.toString()`. e2e m9z asserts
both halves — a bar on a held-back navigation, none on an instant one.
E2E LESSON: `page.route('**/x')` matches no URL with a query string and
App Router asks for `/x?_rsc=…`; and aborting the prefetch makes Next fall
back to a FULL browser navigation, which tears the React tree down and
takes the bar with it.

Round 46 — the owner's 14-point list, the six items that needed no answer
(#440-446). **3 — a truck reads like a shelf:** contents is now the stock
table (photo/code/tovar/📦/kg/m³ + Σ), membership via `batchMemberFilter`
NOT the live pointer — landing nulls `current_batch_id`, so an arrived
batch had been showing «Σ 0» exactly when he looks (red-proven in m4);
kg/m³ are a SHARE of the lot (`onBatch / lot.boxCount`); count keeps the
plan while planned>0, plain cargo count after; column names borrowed from
the `stock` namespace, empty truck gets the sentence with no table.
**4** — stock thumbnails 56→80 px; the sidebar got its OWN scrollbar
(`max-h-[calc(100dvh-3.5rem)] overflow-y-auto` — `sticky` pins but gives
no height, so the menu could only be reached by scrolling the page, which
took the menu with it). **5+12a** — `CalcPanel`/`CalcForm`/
`/reports/hisoblash` DELETED; `calc_requests`, `requestCalc`, the clock,
the sweep and both clock-stop hooks KEPT and still tested, so nothing in
the browser can open a request now — stated to him, VED home's calc queue
will read zero until a door goes back. **7** — «Где машина» is a `Panel`;
m3 now opens `batch-where-panel` before pressing a checkpoint pin
(collapsing something is a behaviour change, not a style one). **13** —
the receive wizard's deal picker needs `canWriteDeal`; the warehouse
cannot know which job cargo belongs to and round 38 put a picker on the
receipt CARD for whoever can. Verified as round 42/43 taught: screenshots
at 360×800 (and 1280×600 for the sidebar), logged in AS the YW operator.
Awaiting his answers: 1 (driver app dying after ~2 h), 6, 8, 9, 10, 11,
12b, 14. Item 2 he closed himself.

Round 47 — his answers to round 46's open items (#447-457). **6 —** a finished
lead leaves the BOARD, never the database: closed columns show the newest 20
(`CLOSED_ON_BOARD`), the header keeps the true total (`closedLeadCounts` /
`closedDealCounts`, scoped as the board is), footer «+N · show all» →
`?arxiv=1`; two queries now (`openOnly` + `closedOnly`), which also fixed a
latent 300-row cap that could have pushed OPEN leads off a busy funnel; deals
board given the same treatment unasked and stated. Red-proof: an OPEN lead
created LAST appears in the won slice with the kind filter stripped.
**8 —** `/batches/[id]/xarajatlar`, the cost grid on its own viewport; the
card keeps a door labelled «12 × 6». **9 —** «kutilayotgan yuklar» off the
warehouse home AND both warehouse menus; the trucks heading here ride on the
batches row instead; the ROUTE and its permissions untouched (a menu decision
is not an access decision); m9o's live-number proof now creates+cancels a
quick batch out of YW. **10 —** route legs carry their own points and `build`
DERIVES the spans (they were hand-written indices), then the corridor learned
the road: Hexi between Lanzhou and Hami, Toksun/Korla/Kuqa around the Tian
Shan, Wuqia to Irkeshtam, Sary-Tash + Gulcha on the M41, Kokand + Angren over
Kamchik. Red-proof 1.475° at Korla. `tracking-engine.test` stopped hard-coding
`points[1]` for the border. **11 —** «Свои списки» off every menu and the
/admin hub; `/o`, `/admin/entities` and both tables untouched; nav tripwire
9→7, 12→10. **12 —** `/reports/vazifalar`: late/due-today/done-today/open,
a 14-day opened-vs-closed bar pair, a per-person table ordered LATE FIRST,
the undated pile, and the ten longest-overdue BY NAME. **Days are UTC days**
on purpose — `parseDue` stores all-day as 23:59:59.999Z and `/bugun` measures
against `endOfToday()`; moving the convention has to move both. `aboutHref`
exported from tasks/view rather than copied. **14 —** the compose service is
`tg-listen` behind the `telegram` profile; the «navbatda» report is still
unexplained and needs those logs. No migration in this round.

Round 48 — his item 14, diagnosed from the server's own logs (#458-462).
The listener's container had lost DNS for the database
(`getaddrinfo EAI_AGAIN postgres`, repeating, for days) while everything else
kept working. `pump()` called `sendMessage` then `markSent` and treated a
failure of the SECOND as a failure of the first: the row sat in `sending`
while the screen read «navbatda» — and with the db merely blinking, the same
path would have marked a DELIVERED message failed and sent it to the customer
twice. Now: everything after the network call is bookkeeping — a successful
send with a failed `markSent` becomes an in-process `unsettled` fact, retried
every tick, nothing else claimed until it lands; a db error anywhere else
RELEASES the claim (the message never left); `isDbUnreachable` extracted
beside `isPermanentSendError` and tested so a Telegram refusal is never
re-queued as a blip. **The alarm for a dead database cannot be a row in the
database** — after a minute of consecutive failures the listener writes to the
manager's own Telegram **Saved Messages** (`client.sendMessage('me', …)`),
once per outage, with the fix command, and «baza qaytdi» when it clears; this
is the only alerting path here that needs nothing but a socket.
`outboxLabel(status, claimedSince, now)` adds **stuck** (in flight > 5 min) —
not failed, not queued, «check Telegram», in warn colour. Red-proofs ×2.
His command failed because the service is `tg-listen` behind the `telegram`
profile: `docker compose --profile telegram logs -f tg-listen`. No migration.

Round 49 — «ishlamadi, qued turibti va habar yo'q bo'lib qolyabti» (#463-466).
His logs after the round-48 restart: DNS fixed, and underneath it
**`401: SESSION_REVOKED`** — Telegram had ended his account's session.
`isPermanentSendError` did not list it, so the listener called it retryable and
knocked every 3 s until each reply burned 3 attempts (4 rows `failed`); the
HEARTBEAT kept being written (the socket was fine, only the AUTH was dead) so
`bridgeState` said «live», `canQueue` passed, and the box went on taking
dictation. **A heartbeat proves the process is alive, not the account.**
`isSessionDead` is now its own predicate — deliberately NOT folded into
`isPermanentSendError`: that one is a fact about the RECIPIENT and kills one
message, this is a fact about US → mark the account `signed_out` (screen goes
red, box becomes «log in again», queueing refuses), `stop(why, 'signed_out')`
the listener, RELEASE the claim so the reply goes out after he reconnects.
The alarm rides the BOT, not the user account — round 48's Saved-Messages
alarm would have gone nowhere. RULE: an alarm about a component must never
depend on that component; this system's two alarms need opposite carriers.
Second bug in the same report, found by reading: the thread's compose box
threw the typed text away on a REFUSAL — React resets an uncontrolled form
after a form Action, and the box also called `reset()` under a comment
claiming the opposite. Now `preventDefault` + no `action` prop + verdict read
first, as the dock's composer always did. Third appearance of that shape
(#377, #419): **a form that can be refused must hold its inputs.** No
migration. OWNER ACTION: reconnect at /suhbatlar/ulash.

Round 50 — «telegramga ulash bor, endi undan chiqishni qo'sh» (#467-468).
A log-out button that would have been a lie in three places, so all three
were made true: `disconnectAccount` NULLs `session_enc` (**migration 0056**
relaxes the NOT NULL — a disabled row must not keep a credential that reads
a person's whole Telegram); the supervisor's `scan()` now STOPS listeners
whose phone left the listenable set (it only ever started, so the button
would have taken effect at the next container restart); and `stop()` takes a
`logOutOfTelegram` flag so the session ends INSIDE Telegram too — the
listener is the only process holding a live connection, so it is the only
place `auth.logOut` can happen. Queued replies are FAILED with the reason
(round 49 released them for a reconnection; that is right when Telegram
killed the session and wrong when the manager chose to leave); conversations
and the account row stay. The confirm names all four consequences instead of
asking «are you sure». Red-proof: the session wipe stripped → the integration
test reads back `v1.x.y.z` instead of null.

Round 51 — «chatni qo'shmaslik … oson bosilib ketmaydigan joyga» (#469-471).
«Stop taking this chat» had sat under the compose box since round 22, on
every screen showing a conversation — a thumb from «Send», on the strip a
keyboard shoves about, and since round 25 the action PURGES what is stored.
Now a ⋯ menu in the thread HEADER (`components/chat-menu.tsx`, native
`<details>`, gated by `replyAccountFor`); off the cards entirely. Reaching it
is open → press → confirm. New tripwire `tests/unit/chat-controls.test.ts`:
telegram-reply/reply-box/dock must mention neither `TelegramStopTaking` nor
`excludeChatAction` — source-shape, because both components always WORKED and
the defect was adjacency. The popover anchors to the header ROW, not the ⋯:
`right-0` on the button put its left edge off-screen at 360 px once the
header wrapped — caught in a screenshot, invisible to every test.

Round 52 — «disconnect qilmoqchi bo'lganimda shunday chiqyabti» (#472-475).
His «Something went wrong» was **the code deployed without migration 0056**:
`session_enc` still NOT NULL → the disconnect's UPDATE throws → 500 → a digest
on screen. Reproduced by putting a db back into the 0055 shape and pressing
the real button. Fixes: `disconnectAction` CATCHES and returns a coded
refusal the button renders in words (the real error goes to the log under
`[tg-disconnect]`); the button no longer assumes success. RULE for ~40 server
actions: **an action touching a schema this release changed must catch** —
the one machine where the schema is behind is production on deploy morning.
DEPLOY.md now says how to check (`drizzle.__drizzle_migrations` count) and fix
(`docker compose run --rm migrate`) — the `migrate` service is `restart: 'no'`,
so a failed migration leaves the app up on the old schema with no trace.
Also shipped from the 4-lens adversarial sweep of the send path (44
candidates, 1 survived, and the verifier proved it explains NEITHER symptom —
the sweep's real value was confirming the write path sound and pointing at the
drain): `/api/dock/thread` never learned round 32's `threadClientFor`, so a
sibling-code card showed the chat in the panel and «no chat» in the dock, and
the dock posted the card's raw id. Both doors ask one resolver now;
`tests/unit/chat-controls.test.ts` says they must.

Round 53 — the real one (#476-479). His screenshot: «habar telegramdan
ketyabti ammo bizning chatda ko'rinmayabti — RASIM KORINDI HABAR KORINMADI».
The asymmetry IS the bug. **Telegram does not echo a message sent on the same
connection**, and the listener IS that connection: `recordSentPhoto` wrote the
`tg_messages` row itself for photos (to avoid re-downloading its own bytes,
not for correctness) while TEXT was left to arrive back through NewMessage —
its own comment stated the assumption. So a text reply reached the customer,
`markSent` flipped the row to 'sent', the «navbatda» bubble vanished with it,
and nothing was ever stored. Outgoing messages typed on his PHONE always
appeared (those genuinely are updates), which hid it. Now `recordSent`
(attachment optional) is called for EVERY send; the unique
(manager, peer, tg_message_id) index keeps a later real echo a no-op — that
protection was always the reason the photo path worked. Red-proof: restore
the photo-only guard → the text test reads back an empty thread. Also
`dismissFailed` + a ✕ on failed bubbles (his three SESSION_REVOKED boxes had
sat at the top of a conversation for a day with nothing able to clear them);
own-account only, audited, refuses anything not `failed`. LESSON: rounds
48-52 each fixed something real and none was his bug, because each reasoned
from a symptom. **When a user reports two things and one WORKS, the working
one is the control group and the difference is the defect.**

Round 54 — «rasimlar cho'zinchoq bo'lib ko'rinmay qolyabti» (#480-481).
His photos rendered as ~18px vertical strips while the same page measured
80×80 locally: a large Android font scale widens the nowrap columns past the
stock table's width, and the layout takes the difference from the photo
column, because the browser stylesheet's `img { max-width: 100% }` makes a
"fixed" thumbnail's MINIMAL width zero. Crush reproduced headlessly (cell
forced to 60px → 60×80, his «cho'zinchoq»; 80×80 with the fix). ONE class in
ONE component: `LightboxImg` puts `max-w-none` on the thumbnail + `shrink-0`
on its wrapper — the photo's width IS its minimum, the table grows and
scrolls instead, every caller (stock, batch contents, receive, plans, feed,
chat) fixed at once; the overlay keeps `max-w-full` (filling the screen is
its job). Guard in `style-cascade.test.ts` — the third cascade rule after
`.input w-full` and the page-zoom rescale.

Round 55 — the owner's item 1, the driver app (#482-486, «2 soatdan keyin
ishlamay qoldi … hech qanday notification ko'rsatmasin, telda yo'qdek»).
WHY 2 h: v1.2's schedule was an AlarmManager CHAIN re-armed by the service
at each cycle's end — process killed + Android 12+ refusing the background
FGS start = alarm consumed, nobody re-arms, dead until a human opens the
app; the first unattended alarm is one interval after pairing. v1.3 (APK
versionCode 4): schedule = PERSISTED periodic JobScheduler job (`Schedule`/
`TrackJob`, no chain, survives reboots); TrackingService is now per-CYCLE
(stops itself, notification exists only the 1-2 min a cycle takes); FGS
start refused → the job degrades instead of dying (drains queue + last
known position — `Uploader` shared drain); BootReceiver touches only
JobScheduler; POST_NOTIFICATIONS REMOVED from manifest+setup chain, so
Android 13+ shows NO notification at all (stated: older Android cannot go
fully invisible). Battery exemption is now doubly load-bearing (Doze AND
the FGS background-start permission) — README says so. SERVER: silent-truck
alarm (round 49's rule, an alarm about a phone cannot live on the phone) —
`tracking/silent.ts`, 30-min sweep, paired+unrevoked device on IN-TRANSIT
batch quiet past FRESH_MINUTES (the map's own constant) → 'TruckSilent'
(MUTE_GROUPS.alerts) to plans.manage ONCE per silence; stamp =
`silent_notified_at` (migration 0057), cleared by the next position.
Red-proofs ×3; the integration file closes its trips in afterAll (a quiet
paired leftover IS a silent truck to the e2e server's sweep, #154). NOT
verifiable here: the APK runs on no machine I have — CI builds it, the
first real 1.3 trip is the proof (watch the batch card's device row).

Round 56 — the Frappe-CRM study (#488-489, owner: «frappe crm bor shuni
organib chiq … ishlatish oson UI da bolishini hohlayman»). ANALYSIS ONLY —
no code, no migration. Three-lens inventory of `/home/user/frappe-crm`
(`develop` @ 2025-01-06). Verdict, told to the owner and APPROVED by him:
do NOT install it (own stack — MariaDB + 8-11 processes + ~2 GB beside
ours; zero translation files; FLAT permissions — every seller sees every
deal; AGPL §13 — **ideas yes, code NEVER copied out of that repo**); port
its ease-of-use layer natively instead. Where we are already ahead, stated:
deal money (their Deal has NO amount field), lost reason (they have none),
in-app custom fields, automation rules, cargo funnel, Telegram depth,
measured SLA (theirs stops on a manual dropdown), reports (their dashboard
is a stub), 4 locales vs 0. The programme is **docs/CRM-UX.md** — five
approved batches: (1) lists = saved views + quick filters + any-column
sort + column chooser + current-view XLSX (rbac-scoped, never a raw dump);
(2) speed = `/search` WIDENED (it exists — spec §12 — but knows no
leads/deals/batches/kontragent/phones) + Ctrl+K + quick-create modals +
bulk actions THROUGH moveLead/moveDeal so audit+rules fire; (3) inline
edit on card rails (a refusal keeps the typed value); (4) desktop-only
kanban DnD via `(pointer: fine)` — touch keeps buttons (owner refused
touch drag twice), stage COLOURS already exist (`crm/stage-color.ts`);
(5) dark mode (print routes stay light) + Telegram canned replies
({ism}/{kod}) + polish. Corrected en route: my own «global search yo'q»
claim was wrong — /search shipped with spec §12; a "we lack X" claim
needs a grep first. THREE questions await his answer (public views
admin-only? / bulk-lost with reason? / shared+personal templates? —
recommendations in the doc are the default if he says «boshla»). Batch 1
starts on his go.

Round 57 — **UX batch 1, the lists** (#490-491, owner: «tavsiyalaring
bo'yicha boshla» = all three questions answered yes). A saved view is a NAME
for the address bar and nothing else: `list_views` (migration 0058) stores the
screen's own query string, applying it is a LINK, so it is shareable, opens in
a tab, walks with the back button and is carried by the export for free — and
a screen that grows a filter next month is savable with no code. `user_id`
NULL = published to the company (admin only, his answer); `is_default` is
personal by construction (CHECK + partial unique index per person+screen);
`normalizeQuery` sorts keys, drops empty boxes and drops the control params so
a view cannot re-save itself. Columns became DATA (`platform/lists/columns.ts`
`ColumnDef`, custom fields join the same list as `cf_<uuid>`): `visibleColumns`
is the one gate — a permissioned column is dropped even when the URL names it,
the link column cannot be turned off, an unknown key is DROPPED (a view
outlives the field it names). Both exports learned the same set — a sheet
carrying a column the screen hid is a leak with a filename. Screens: clients
(views + picker + export, card grid retired for one table), stock (same;
STOCK_COLUMNS in `wms/inventory/columns.ts`), `/o/<code>` (views only, screen
key `o:<code>`). Red-proofs ×3 (permission drop, publish gate, default-clear).
FOUND AT 360 px, all mine: the picker's `<details>` stayed open across its own
navigation and swallowed the next tap; the view menu anchored to the ⋯ pushed
the document to 487 px and mobile Chrome zoomed the PAGE out (#400's mechanism,
#471's mistake repeated — `relative` belongs on the ROW); the stock search
collapsed to ~50 px (#419's cascade, third costume). E2E LESSON:
`browser.newPage()` in `afterAll` has neither baseURL nor login, so the
cleanup silently did nothing and left a saved view that redirects the next
spec — cleanup is a final TEST now, proven by finding the row in the database.
m9e's `getByLabel(city)` now scopes to `custom-filters`: the picker names
every column too. NOT green here: m1×2, m2×1, m9h — all the photo-upload path,
all identical with this round's changes stashed (no image service in this
container; m9h cascades off m1's receipt).

Round 58 — **UX batch 2, first half: the search** (#492-494, owner «2-bosqichni
boshlayver»). READING `/search` first found the real story: its whole guard was
`if (!actor) redirect('/login')` and its four queries had NO scoping — a Yiwu
operator could find a Tashkent box and anyone could page the client book, since
spec §12. The bot's rule («a read wider than the screens is a back door»,
`wms/bot/lookup.ts`) is now the search's: `wms/search/service.ts` asks each
group its own screen's question — warehouseScope on receipts/lots, boxes by
`inScope` on the box OR its batch's TWO ends (transit belongs to no warehouse),
the funnel's ownership rule for leads+deals, the batch screen's five-permission
door, `finance.view` for partners — and a group the actor lacks is NOT QUERIED
rather than filtered. `SearchHit` has no money field, tested structurally.
Widened to leads/deals/batches/partners/phone→client. Red-proofs ×3.
**⌘K palette** (`components/search-palette.tsx`): portal (header's
backdrop-blur, dock's lesson), 220 ms debounce with stale-answer guard, closes
on pathname, Escape. THE CLICK: wrapping the app-bar `<Link>` in
`onClick={preventDefault}` did NOTHING — Next's Link handles the click on the
anchor first, so the icon navigated and the panel never opened;
**`onClickCapture`** is the only phase that can win (Link skips its work when
already default-prevented). The Link stays underneath = the no-JS door, and
`/search` renders the same hits from the same function. `/api/search` is
`private, no-store`. BROKE + FIXED: m9z-nav-progress measured the bar through
that very search link — now the tab bar's `/bugun`, with `:visible` (the
sidebar renders the same href first and is `hidden md:block`). The ⌘K spec
passed alone and failed in the full suite (listener attached by an effect) —
it retries with `toPass()`. TEST LESSON, learned twice this round: a test that
passes because the thing under test never appeared proves nothing. NOTED, not
chased: every page logs one React #418 hydration warning, with and without
this round's changes — pre-existing, wants its own round. **Batch 2 second
half (quick-create modals + bulk actions) is next.**

Round 59 — **UX batch 2c, bulk actions** (#495-496). Ticks on lead and deal
cards (`kanban.tsx` grows an optional `selection` prop — a prop, not internal
state, because only the screen knows what «assign» means; `SelectBox` stops
propagation AND prevents default, since the desktop card IS the anchor and
carries the drag handlers). `BulkBar` (`components/list/bulk-bar.tsx`) over
the board. Actions loop inside ONE `run()` — one authorize, one revalidate,
one rules kick — but the WRITE stays per row through `moveLead`/`moveDeal`/
`setLeadOwner`, the only paths that audit and emit the stage events phase-7
and the cargo-trigger listen to. Answers COUNTS («19 done, 1 refused»); a
refusal never abandons the rest; the selection clears only on a clean run.
New `setLeadOwner` — narrow on purpose (`updateLead` replaces every field)
with a no-op guard so a sweep does not write twenty empty audit rows. Lost
reason still mandatory through the bulk path. Owner assign is offered only
under `crm.leads.view_all`; deals get no bulk assign by design. Red-proofs
×2. FOUND IN A SCREENSHOT: `if (count === 0) return null` unmounted the bar
at the moment it had an answer — it now survives on `count || result`; and
both buttons said «Apply» (now «Ko'chirish» / «Biriktirish»). E2E LESSONS:
the funnel renders BOTH board shapes into the DOM (CSS toggles them), so
specs scope to `funnel-mobile` or every card is found twice; the lost column
is chosen by `option[data-kind="lost"]`, never by position, because the owner
names his own funnel; `audit_log` refuses DELETE by database rule, so a spec
cleans up leads and events and LEAVES the audit trail. **Batch 2b
(quick-create modals) is the one piece of batch 2 still open.**

Round 60 — **UX batch 2b, quick create; batch 2 COMPLETE** (#497-499). The
design was reviewed by three adversarial lenses BEFORE any code, and three
load-bearing assumptions died: (a) the option lists had no home — the layout
cannot afford four queries per render (#432's lesson) and the codebase refuses
a definitions JSON route on purpose, so they were DELETED: `leadSchema` needs
only a name, stage falls back to the first, owner to the presser, an empty
client code means «mint the next». **Two boxes, zero queries.** (b) the
«required custom field → full page» branch enforced NOTHING —
`validateValues` skips an ABSENT key, so a modal with no `cf_` inputs lands a
clean record; replaced by an unconditional «Batafsil →» link, with the card's
panel still refusing the next save. (c) the three existing create actions
CANNOT be called from a button: `redirect()` inside an action invoked from an
onClick rejects with NEXT_REDIRECT and an async handler has no boundary —
hence `quickCreateLeadAction` / `quickCreateClientAction` returning
`{ ok, id, name, error }` (the `CrateActionResult` shape). Also caught in
review: `ClientFormState` has no `ok` field, so `res.ok` would have called
every success a failure. Behaviour: it STAYS on the page (a jump is the
interruption the button avoids), leaves one dismissible «Qo'shildi: …» line
with a link, and refuses to discard a dirty form on a backdrop tap or Escape —
never on a route change, where the page underneath has gone.
`components/ui/overlay.tsx` extracted (portal + backdrop + Escape +
close-on-route with a REASON); the scaffold existed three times and Escape
worked in one. THE MEASUREMENT: adding the «+» silently squeezed every app-bar
icon from 44 px to **33 px** at 360 px — no overflow, no page rescale, no test
red. The language select (60 px, set-once) moved to `/profile` on phones
(`sm:hidden` / `hidden sm:inline-flex`), and everything is back at 44 px.
RULE: `flex` without `shrink-0` protects the layout, never the controls —
only a measurement says they became unusable.

Round 61 — **UX batch 3 part 1, the lead card's facts** (#500-501). The
design was reviewed first and came back UNSOUND on two of three lenses: «a
fact in the rail becomes editable» described NO card — the lead rail carried
no read-only facts at all (phone/company/source/owner/next-call lived inside
a FOLDED ✏️ form), the client rail's facts ARE a form, and the deal rail's
only facts are the deliberately un-editable quote-vs-actual block. So the
round shipped the half that was missing: `LeadFacts` at the top of the lead
rail, with `InlineField` (`components/inline-field.tsx`) on name/phone/
company/note. Interaction copied from the batch card's per-prixod customs
picker — press the value → it becomes a box → SAVE appears only once
something differs; NOT autosave-on-blur (twice refused here; a phone has no
Escape). `wms/crm/inline.ts` `patchLead`: an ALLOWLIST (stage = a move,
owner = a handover, nextActionAt = a PAIR with its note — all refused),
a no-op guard (the funnel orders by `updated_at`), and a `diffFields` audit.
THE HAZARD, fixed: every inline field is ALSO in the ✏️ form, whose inputs
are uncontrolled — correcting a phone inline then pressing Save there put
the old number back. The form is now keyed on `lead.updatedAt` (the LinesForm
precedent), and m9ze presses that exact sequence. Red-proofs ×2. E2E LESSON:
reach the card by the URL captured at creation, never through the funnel —
the board is capped and every earlier spec adds leads to the first column.
**Deal and client cards are part 2.**

Round 62 — **UX batch 3 part 2, the history** (#502-505, owner «1 ozing togri
deb bilganingni qil»). The approved item («collapse repeated changes in the
lenta») was FALSE — `clientFeed` has carried no field changes since round 21;
they live in the History tab — so it was re-aimed there and STATED. Reading
that tab first found the round's real work: **`updateLead` writes NINE columns
and audited a hard-coded THREE** (name/stageId/ownerId, no `diffFields`, no
guard), so a phone/company/source/note/next-call correction through the ✏️ form
left NO trace while the same correction made inline did — and every save wrote
a row whose before equalled its after. `updateDeal` = same, 2 of 8. Both now
diff their real value set, with `updatedAt` SPLIT OUT of it first (a fresh Date
never equals the stored one → `diffFields` would never return null). **`"200.00"
≠ "200"**: `amountChanged` string-compared the form's number against postgres's
full-scale numeric, so `quotedAt`/`quotedBy` were re-stamped on EVERY deal save
— fix a title, own the quote; `canonical()` through `Number()` fixes the stamp
and the `amount: 200.00 → 200` audit line together. `groupHistory`
(`platform/audit/history.ts`): one actor, both `update`, ≤10 min apart → one
entry with the NET per field; never across actors, never a null actor, never a
create/void/scan; **every row survives in a fold with its own time**; a run
netting to EMPTY is not merged (a count over a blank box reads as a broken
screen); badge counts lines on screen, fold counts rows. `visibleChanges` drops
before===after for EVERY row, alone or merged, or one row would read
differently depending on its neighbours. `AUDIT_FIELD_LABELS` translates the
recorded columns ×4 (unknown column prints its own name); runtime key →
anchored by `tests/unit/audit-fields.test.ts`, the fourth instance of #163.
**The lead card gained the History panel it never had.** Red-proofs ×5. No
migration. E2E LESSON: a failed test costs Playwright its worker and the next
test re-imports the spec with module state reset — `goto('')` then lands
quietly on the HOME page and every locator times out blaming the wrong thing;
m9ze asserts `cardUrl` before using it. Also: a bare `ol li` matches the change
lines nested inside each folded row — count by testid.

Round 63 — **UX batch 3 part 3; batch 3 COMPLETE** (#506-508, owner «2 ha
kerak»). Inline edit on the DEAL and CLIENT cards, each with its own
allowlist. Deal = `title` + `note` only (`wms/deals/inline.ts`): the QUOTE
(amount/volume/weight/currency) carries `quoted_at`/`quoted_by`, and a
one-field patch would skip or forge that stamp — #503 had just shown the
cost; stage = a move, owner = a handover, client = whose job it is. Client =
`phones` + `notes` + `salesManagerId` (`platform/clients/inline.ts`, its own
`ClientPatchError`); the CODE stays in the form (identity on every label, act
and payment). `phones` is jsonb, split from one line as the form always did;
the manager is the first PICKER an inline field has had — `options` +
`display` on `InlineField` (the box holds an id, the reader sees a name), the
empty option is a REAL answer, and the id is checked against `users` before
it is written (a picker's bad value is a forged post, and the FK would refuse
it unreadably). Both facts blocks render only for whoever may WRITE — adding
the manager and the internal notes to the read-only client view would be an
access change in a layout change's clothes. **THE REGRESSION, mine, one round
old:** round 61 keyed the WHOLE `LeadForm` on `updated_at`, which remounts it
after every save and resets `useActionState` — the «✅ Saved» line vanished
and nothing asked, until the same key on `DealForm` failed **m9v-automation**
on `toContainText('✅')`. Fix = key the contested INPUTS
(`key={`title-${revision}`}`), never the form; all three forms take a
`revision` prop; a refused save now keeps every typed input for free
(`updated_at` does not move). m9ze asserts the ✅ so the silent version cannot
return. E2E RULE: a spec whose subject is SEEDED data must put it back, and
the restore must be a TEST (round 57's `afterAll` lie) — m9zf captures and
restores both records; note that a restore written after the fact restores
what it FOUND, so the local db had to be rebuilt before this round counted as
verified. Red-proofs ×3. No migration. **CI caught one thing this container
structurally cannot** (#509): m9h reads the deal title back with a bare
`getByText`, and the title is now on that card TWICE (the h1 and the editable
fact) — strict mode refuses. It never ran here, because m9h dies earlier at
the receipt picker, cascading off m1's photo upload. **RULE: the four
known-failing specs (m1×2, m2×1, m9h) make everything AFTER their failure
point unverified locally** — "fails for the known reason" is not "has nothing
to say", and a change touching the receipt, deal or client cards needs CI to
confirm. Fixed by scoping to the h1, and verified by measuring the claim
instead of the spec: bare locator → 2 elements on a real deal card, scoped
→ 1.

Round 64 — **UX batch 4 part 1, the pointer split** (#510-512, owner «4
bosqichni boshla»). An inventory BEFORE any code found batch 4's headline item
— desktop card DnD — **already built** since #133 (`DragBoard`, hand-written
Pointer Events, ghost, edge-scroll, optimistic through moveLead/moveDeal, e2e
mouse drag). docs/CRM-UX.md had read «Kanban deliberately refuses drag today»,
mistaking `draggable={false}` + `onDragStart` preventDefault (the ENABLERS —
a native anchor drag fires `pointercancel`) for a refusal: **the fourth false
«we lack X» claim** in this programme. THE REAL DEFECT underneath: the shape a
viewer gets is decided by **width alone** (`md`, 768 px) and the drag armed a
250 ms hold + `navigator.vibrate` for every non-mouse pointer — so a tablet in
portrait had the touch drag the owner refused TWICE. Now `pointerType ===
'mouse'` and nothing else; `(pointer: fine)` deliberately REFUSED (it answers
about the PRIMARY pointer, so a touchscreen laptop reports fine and keeps
dragging by hand). THE TRAP the review caught: the guard must come BEFORE
`start.current` is armed, or a finger leaves a live origin and the drag starts
on the next 8 px with NO hold — worse than before. Consequence handled (#511):
the move controls lived in the phone view, so a mouse-only drag left a tablet
on a board it could not move anything on — the ⋯ is on the desktop card too
and the sheet was LIFTED to `KanbanBoard` (one sheet, both shapes); ungated on
purpose, because a machine answering `fine` to the media query and «not a
mouse» to the event would otherwise get neither door. REFUSALS (#512): `onMove`
was typed `{ok: boolean}` so both screens dropped the service's code —
`useMoveErrors` (literal map, #163) now names all five, carrying BOTH
spellings (`reason_required` / `lost_reason_required`); `bulk-bar.tsx`'s
opposite comment was REWRITTEN rather than left to disagree (a sweep's rows
are still on screen to retry, a dragged card has no second chance). New
`common.moveErrors.*` ×4; `crm.dragHint` reworded ×4 (the hold is gone).
Tests: `tests/unit/kanban-pointer.test.ts` (source-shape, incl. the ORDER of
the guard and the origin) + an e2e that dispatches a touch-typed pointer
sequence — red-proven by stripping both guards and watching the card move. No
migration.

Round 65 — **UX batch 4 part 2, board filters; batch 4 COMPLETE** (#513-515,
owner «4 bosqichni boshla» + «1 menimcha togri» on the money question). Both
boards read `q` + `hodim` beside `scope`/`arxiv`. THE RULE (#513): one exported
predicate per module (`leadTextWhere`, `dealTextWhere`) pushed into the rows
AND into `closedLeadCounts`/`closedDealCounts` — filter the cards only and a
column matching two jobs prints «+143 · show all» (round 47's promise,
inverted). In SQL, never over the fetched array: open is capped at 300 and
closed at 20, so a JS filter would answer «not found» about the newest twenty.
Needles are the global search's `likeNeedle`/`parseQuery`, so the board finds
what ⌘K finds (phone by last 9 digits; deals also by CLIENT CODE, which is why
`closedDealCounts` gained the clients join). #514: four board links were
LITERAL strings and each dropped the filter — `hrefWith(current, patch)` now
builds them; `hodim` is read only under `crm.leads.view_all` and IGNORED
otherwise (a URL param is a forged post), options from `salesManagerOptions()`
never from the loaded rows. #515: the board's height is `calc(100dvh-19rem)`
so anything above it must declare its cost — `--board-extra` (one line, or two
with the picker). VERIFIED BY MEASURING against a stashed baseline: all three
cases returned to the same board bottom to the pixel. The same measurement
found a PRE-EXISTING defect: `/bitimlar` rendered a 389 px document in a 360 px
screen because its header actions carry `shrink-0`, which refuses to narrow so
the box never reaches a width it could wrap at — #400's page-rescale. Fixed
with `flex-wrap` minus `shrink-0` + the cross-board door reduced to its icon on
phones. New `crm.filterClear` ×4. Red-proof: unshare the predicate from the
counts → the agreement test goes red. No migration. **Batch 4's last item —
per-user card fields — is the only thing left, and the owner has answered its
one blocking question: the deal AMOUNT stays visible to everyone, so the
setting is show/hide per person and NOT a permission.**

Round 66 — **UX batch 4 part 3; batch 4 COMPLETE** (#516-518, owner «1 menimcha
togri» = the amount stays open to everyone). A ☰ in each board's header opens a
`<details>` of checkboxes: which lines a CARD carries, per person.
`platform/lists/card-fields.ts` holds the specs (lead ×7, deal ×6 incl. the
`volume` the owner asked for and the board never had) and `visibleCardFields`,
the one gate — mirroring batch 1's `visibleColumns`. THE RULE that makes it
safe: `null` (nobody chose) is **today's set**, not everything and not nothing,
so an untouched browser renders exactly the card that shipped — which is also
why `volume` is OFF by default. An EMPTY choice survives distinctly from no
choice (`lead=` vs absent). The card's IDENTITY (lead name, deal code+title) is
not in the specs at all: most of the browser suite finds a board card by its
text, so a hideable name would put every one of those specs one cookie away
from red. NOT a permission (#516) — `/bitimlar` is gated by `canWriteDeal` with
NO finance gate, so attaching `finance.view` to the amount would have TAKEN
money from every seller who reads it today; the owner was asked and said keep
it open. Storage = a COOKIE following `platform/theme` (server-read, so no
flash; nothing in the db for the next spec to inherit, #183). Rejected and why:
a `list_views` row costs two queries per render on the sales team's home board
plus a bare-visit redirect, and leaves CONFIGURATION behind; `localStorage`
cannot be server-rendered. Cost stated: per browser, so phone and desktop can
differ — like the theme and the sidebar. The parser survives a hand-edited
cookie (unknown board, missing `=`, truncated tail). Menu is absolute, so
CLOSED it costs the board no height — e2e measures the board does not move when
it opens. Red-proofs ×2 (default→everything; empty choice dropped on parse).
`PageHeader` actions got `relative` so a popover anchors to the ROW (#471,
round 57). No migration. NOTE: /bitimlar's header wraps to two lines at 360 px
for `crm.manage` holders only — they get a fourth button — costing 56 px of
board; measured and accepted.

Round 67 — **UX batch 5 part 1, canned Telegram replies** (#519-523, owner
«5 bosqichni boshla»). A `reply_templates` row (**migration 0059**) whose
`user_id` is a person (mine) or NULL (the company's) — `list_views`'s column
exactly, and publishing asks `admin.settings.manage` (#170, no new code); the
checkbox is a REQUEST and the service checks again; editing/deleting somebody
else's is a refusal. `{ism}`/`{kod}` are filled on the SERVER at the moment a
composer is rendered for a known client (`templatesFor`), so the stored text
stays a template and the browser is never told a customer's name to write a
greeting; the dock fills against the id `threadClientFor` RESOLVED, so both
composers say the same words. A placeholder the caller said nothing about is
LEFT ALONE (≠ an empty value, which blanks itself). The ⚡ picker INSERTS,
never replaces (#377/#419/#463's fourth hat). Screen: `/suhbatlar/shablonlar`
+ a header door. THREE things only measurement or a browser found: the hint
string renders `{ism}` literally, so it needs the ICU escape `'{'ism'}'` or
next-intl prints the KEY in all four locales — the i18n tripwire checks
existence, not validity (#520); `.input` carries `min-h-12`, so a bare
`min-h-24` textarea came back three lines (#519's cousin, #521 — tripwire
extended, `h-28` is the idiom); and the ⚡ took the typing box **128 → 76 px**
at 360 px, so «Yuborish» becomes ➤ below `sm` and the box measures **138 px**,
wider than before (#522). The panel opens `left-0`, not `right-0` — a control
110 px from the edge would put half of it off-screen (#471's third outing).
TEST LESSON (#523): a red proof that turns a REFUSAL into a success leaves the
row behind, so a refusal-shaped file sweeps by run-scoped TITLE, never by
collected ids — three orphans were found by the next spec's locator matching
two. NOT provable here: the picker inside a live composer (CI has no Telegram
account, the same reason m9x can only prove the refusal).

Round 67b — **the CI failure round 67 caused, and the sweep it earned**
(#524-525). CI went red on `inline-edit.integration.test.ts`, a file this
round never touched: it writes three `update` audit rows for one lead, reads
them back with **no ORDER BY** and asserts on `rows.at(-1)`. The new test file
added rows and rollback churn and tipped it over. MEASURED on real data: of
the 1,166 entities with more than one `audit_log` row, **210 already come back
out of insertion order** — `audit_log` takes no DELETEs but plenty of
ROLLED-BACK inserts, and autovacuum frees those slots for later rows. Also:
the local suite runs on a long-lived database whose physical layout is nothing
like CI's fresh one. A four-lens sweep for the same shape (unordered read →
positional access) over `src/` + `tests/`: 7 candidates, **4 confirmed**.
(a) **login** (#525) — `or(phone, username)` + `limit(1)` is not unique
because the two columns are unique SEPARATELY; fail-closed (the session only
ever follows the hash that validated), so the symptom is a colleague refused
with the RIGHT password at random. `findUserByIdentifier` asks twice and the
**phone wins**, stated. RED-PROOF LESSON: the first fixture inserted the phone
holder first and passed WITH the defect — a non-deterministic bug does not
fail on demand, so the fixture must make the broken version deterministic
(username holder inserted first, assertion repeated ×10).
(b) **`clientsForChat`** — `chatLocale` takes the FIRST client with a language,
so a broker chat could answer in a different language between two presses;
ordered by oldest link. Cosmetic: everything that could show wrong data
consumes that list as a SET.
(c) **`m3-planning`'s `makeLot`** — callers read the array positionally and
`recordVerdict` reserves the LOWEST `seq_in_lot`, so a reordered read would
plan one box and scan another. Ordered by seq.
Refuted, worth recording: client-history's `findFirst` (client_code is
uniquely indexed + `[A-Z0-9]{2,10}` on every write path), `staffByPhone`
(matches on `phone`, `notNull().unique()`), the plan's crate-conflict read
(multi-row but consumed as a set).

Round 68 — **the second speed round** (#526-527, owner «qotyabti, ayniqsa
crmda bitim bilan» + «pullar hisob kitobi togri yuritilyabtimi audit qil»).
Round 45's method rerun on his data: the deals board issued ~120 statements
per render — `dealsNeedingAttention` ran `dealReality` PER OPEN DEAL
(2 aggregates each) plus a `findFirst` per priced deal for the quotedWeightKg
that `listDeals` didn't carry. Serial awaits, linear in his deal count = the
freeze he reported. Now `dealRealitiesFor(dealIds)` = ONE pair of
`GROUP BY deal_id` aggregates (absent deal → zero object); `listDeals` grew
`quotedWeightKg`; the client card's deals panel rides the same function.
Measured: /bitimlar 120 → **17 statements**. RULE (#432 restated): a per-row
aggregate on a list screen must be one grouped query — a list's length is the
business growing. **The real PHONE freeze was /stock** (#527): ~450 rows ×
photo ≈ 10,000 DOM nodes, `domInteractive` **4.8 s** at 4× CPU throttle,
server innocent (165 ms / 28 queries), no test red. Fix pages the RENDER not
the fetch: query+sort+Σ+XLSX still cover the whole filtered set, `<tbody>`
shows 120 rows, prev/next are plain links, `page` joined `CONTROL_PARAMS`
(a saved view must not store a position). Measured after: **989 ms / 2,696
nodes**. REJECTED with reasons: `content-visibility:auto` (ignored on
table-internal boxes), SQL LIMIT/OFFSET (the JS sort over derived columns
would sort each page separately — #513's lie in pagination's clothes).
MEASUREMENT NOTE: count statements by grepping `execute`, not `duration:` —
parse/bind lines inflate the naive count ~3×. The money AUDIT ran as a
4-lens adversarial workflow the same day — findings in round 69.

Round 69 — **the money audit** (#528-533, owner «pullar hisob kitobi togri
yuritilyabtimi audit qil»). Four-lens adversarial workflow (client money /
partner money / costs-tannarx / reports), per-finding verify-to-refute: 21
candidates, 20 confirmed ≈ 15 distinct, 1 refuted. THE PATTERN: nearly every
live bug was a PAIR RULE enforced in one direction only (#528). Fixed, each
red-proven: **voidPartnerTx** on a derived charge now unlinks the cost/expense
payer in-tx — before, any recompute RESURRECTED the cancelled debt under the
original enterer's name; chargeForCost now re-prices a live charge when the
cost was re-priced (FX drift); voidCostEntry became ONE transaction (#529).
**voidReceipt** refuses `receipt_has_costs` (money first, #288's rule; cascade
rejected — a warehouse button must not void money); the engine's receipt scope
excludes void boxes and lot-edit shrink recomputes immediately (#530). **The
deferral gate hole** (#531): #251's netting joins on client_transactions.
deal_id and NO form could write it — dead code on real data, gate open on
stale sums; payment form gained the deal select, action parses it, service
refuses a foreign deal, `payment-deal-wire.test.ts` pins both wire halves
source-shape. RULE (3rd appearance): a service-level test of a form-fed path
proves the service, not the system. **Reports** (#532): grid customs now
STAMP their batch (attribution not scope) so profitByBatch sees them
(historical rows stay unattributed, stated); profitByClient = union of both
sides; companyBalance keeps retired tills with money (⚠ row); payments XLSX
kassa matches its screen; `notLaterLeg` stops «shu reysgacha» reading the
future. **Gates** (#533): account_currency_mismatch at all three money doors;
recurring slot gained WAREHOUSE (two rents, one category — second never
posted, home counter mirrors the fix); paymentsRegister total aggregated
in SQL + «newest N of M» on screen and file; grid hint marks unconverted
cells «≈ $0 ⚠». No migration. e2e note: the grid test now mints a REAL
batches row (the stamp's FK) — in_transit + departedAt, route check needs
two warehouses.

Round 70 (calls track, parallel session) — **qo'ng'iroq yozuvi** (#534-538,
owner's five answers: client-book
only / read like Telegram / from install day / iPhone planned-not-built /
accounts stay phone+password). Migration 0060: `call_recorder_devices` +
`call_logs` (`client_id NOT NULL` = the tg-import privacy rule structural;
dedup `(device, phone, started_at)`). `wms/calls/service.ts`: own-account
pairing (a code SIGNS a person — no user picker by design), single-use code,
sha256 token, 410 on revocation (#289); `ingestCalls` answers matched per
call and stores NOTHING for a stranger — the phone mirrors it (a local row
only on `matched:true`, so personal calls exist on neither end);
`callsFor(clientId, viewer)` = the round-21/33 TgViewer verbatim. Routes:
`/api/calls/{pair,logs,audio}` — audio is log-first (bytes only for a known
call, device-scoped find), magic-sniffed, 25 MB, claim-once with
`already:true` on every replay (stops megabyte re-sends). Attachment authz
`call_log` branch ENFORCES from birth (no legacy to break). UI: /profile
«Qo'ng'iroq yozuvi» (mint code / revoke / authed APK download — no public
page, a staff member has a login), `CallsPanel` on client/deal/lead cards
beside the thread (gated `canReadTg`, `<audio preload="none">`), Admin →
Qo'ng'iroq ilovasi publish page. `apps/calls-android` (GSR Qo'ng'iroqlar,
uz+ru): the driver v1.3 skeleton — persisted JobScheduler 15-min job, no
notification EVER (no FGS at all), boot receiver, battery/autostart
checklist + the one step no app can check (the phone's OWN recorder switched
on — Android hands no app the call audio, the design picks up the files the
built-in recorder writes from vendor call-rec folders + a MediaStore «call»
net; generic recordings folders deliberately NOT scanned). Install-day floor
clamps the 24 h re-read overlap (his «ornatilgan kundan»). Found before
shipping: per-call client-book loads (#432's shape, 200×/batch → one ordered
load, oldest code wins per 67b) and a replay-inflated sent counter (~96×/day
→ count only genuinely-new local inserts). e2e m9zj (mint + revoke, leaves
the section bare); 5 integration tests, red-proofs ×2 (client-book gate,
viewer scoping). NOT verifiable here: the APK runs on no machine I have — CI
builds it; the first real paired phone is the proof (watch /profile
lastSeen + docker logs). The deferral arrived the same
evening (#539): his first real call sat on the OLDEST sibling code while he
read the newer card — `callsForCard` now widens the CARD to phone-siblings
(data stays where it landed, the row names its code); the same report
exposed the device-keyed dedup (migration 0061 rekeys to user + cleans the
day-one duplicates) and `findCallForAudio` now scopes by user, or a
re-paired phone's audio would 404 for ever. Local-only e2e note: a SECOND
full run on the same db leaves two in-transit m3 batches whose truck
markers can stack on a warehouse pin and intercept m9c's click — fresh-db
runs (and CI) are green. APK v1.1 the same evening (#549): scoped storage
made the File-API finder answer «nothing» on his Samsung while the files
sat in Recordings/Call — MediaStore-first + resolver streaming, the
privacy fence now folder-says-call OR name-carries-number, and the audio
pass's counters live on the app screen (a silent pass cost the day). The
server was exonerated by scripts/dev-call-audio-probe.mjs — the APK's
exact wire shape, green end-to-end locally. Same night, his ask (#550):
migration 0063 widens the door to OPEN leads — client_id nullable +
lead_id + owner CHECK; ingest matches the book first (oldest code), else
the newest open lead; convertLead re-keys the calls onto the minted code;
`callsForLeadCard` drops the chat resolver's ambiguity refusal (right for
replying, wrong for a log — his lead card sat empty while the client card
played the same recording); app untouched, v1.2 keeps working.

Round 70 — the owner's four items after the merges (#540-544 — renumbered
THRICE: #500-504 collided with round 61, #534-538 with the calls round,
#539-543 with its day-one fixes; every merge re-reads the file's tail). Two
REGRESSIONS from the other session's work: the client book's XLSX had lost
its phone column (`optional` is a rule about a narrow table, not about a
file — `exportColumns` now answers the export's own question, permission
filter unchanged in both branches), and round 55's CHANGELOG heading had
been overwritten so the driver-app entry hung under «kod va bazada hech
narsa o'zgarmadi». REMOVED at his word: inline edit of the lead NAME («nomni
ustiga bosib o'zgartirish … umuman olib tashla») — off the JSX AND out of
`INLINE_LEAD_FIELDS`, since a control removed from a screen while the action
still accepts the field is hidden, not removed; the name is the card's h1 so
nothing is hidden; phone/company/note keep theirs. FIXED, measured on a clone
of his data: the bulk-select freeze — 298 open leads × BOTH board shapes
mounted (`md:hidden` is CSS) = 596 live cards, and a `useState<Set>` in the
parent re-rendered all of them per tick: **135-400 ms → 35-66 ms** (the
33 ms measurement floor). `useSelection()` = a store with per-id
subscriptions (`useSyncExternalStore`, the composer's pattern); the board's
`selection` prop identity never changes so a tick does not reach it; the bar
reads ids at press time. Source-shape tripwire `tests/unit/board-selection.test.ts`
— both versions work, so nothing about behaviour can see it. RULE:
**per-item state over hundreds of live nodes belongs outside the component
that renders them.** STUDIED, no code (his «kodni yozma oldin hammasini
aniqlashtirib ol»): board filters — 383 leads / 1,692 clients, a
four-condition filter with text search + join runs in 0.99 ms, and the
`hodim` filter already works the right way (URL → server query), so the
database is not the question for years; price/kg/kub exist on a DEAL and not
on a lead, so the two boards cannot carry the same filter set. His answers
awaited before building.

Round 71 — his four answers arrived, all built (#545-547). (1) **The lead
took money** («ha pul kerak … hisoblatish bosqichidan keyin bizning
serviceimiz narxi yozilishi kerak va shu narx yutildimi yo'qmi etapiga
o'tadi» — his override of #108): migration **0062** adds (renumbered
twice — 0060 and 0061 both went to the calls work)
`quoted_amount/currency/volume_m3/weight_kg` to `leads`, additive/nullable;
one `quoteValues` helper writes toFixed(2)/(3) so a re-save diffs to
nothing (#503's rule — integration test asserts NO audit row); currency
USD only when priced; the form gained a quote row (`lead-quote-amount`),
the facts rail a read-only line, the CARD a green price line — the one
DELIBERATE break of #517's «null = yesterday's card» stillness, stated in
card-fields.test; «Bitim ochish» on a won lead prefills the deal form,
only when the lead's client matches the preset (#514). (2+3+4) **The
filter panel on BOTH kanbans** (`board-filter.tsx`): manba/dan/gacha/
narx/kub/kg ranges + lenta search; `readBoardFilters` validates
everything out of the URL (#514 — number/date/uuid or dropped);
`leadBoardWhere`/`dealBoardWhere` are the ONE predicate each, consumed by
rows AND closed counts (#513 at design time, red-proven by unsharing);
lenta = EXISTS over crm_activities + the record's own note, deliberately
NOT tg_messages (#383's fence); every combination savable as a round-57
view — ViewBar now on /crm and /bitimlar with a bare-visit default
redirect. MOBILE (his «UI UX ga juda katta etibor»): on phones the panel
is a FIXED bottom sheet above the tab bar; anchored `top-full` it
overflowed the viewport — e2e went green after a z-index fix and only the
360×800 SCREENSHOT showed the apply button below the fold (#547: green
for a robot ≠ reachable for a thumb); chips under the search row remove
one filter each, whole chip = the link. e2e m9zh (3 tests, serial): real
form → price on card → panel narrows → chip restores → saved view →
view deleted as a final TEST. NOTE: this branch's DECISIONS numbers collided twice
(round 61's #500-504, then the calls round's #534-538); rounds 70-71 now
hold **#540-548**.

Round 72 — the owner's refusal of the board chrome (#551-554, «urg'u
kanban view'ga berilsin, qidiruv va hodim filtrini ham panel ichiga tiq,
hamma buttonlarni boshqattdan o'ylab chiq»). Measured first: at 360×800
the first card sat ~1,100 px down. Both boards now carry ONE toolbar row
(title · inline search from md · cross-board door · ⚲ filter with count
badge · 🔖 views · ⋯ · «+» primary) — PageHeader, scope tabs, ViewBar row
and the filter card are GONE from these two pages; q + Meniki/Hammasi
radios (peer-checked) + hodim select live IN the filter panel's one GET
form (#171); chips row (one sideways-scrolling line, SubNav's shape)
includes q/hodim/scope chips. Design judged by 3 adversarial lenses
BEFORE the build — adopted: desktop keeps a visible q input (fold saves
no height there), cross-board door stays visible (m9p presses it), scope
chip (invisible widening = hidden-filter confusion), sticky bf-apply in
the sheet, PopoverRow closing sibling details, clear-link carries scope
(#171, the regression judge's real find). ViewsMenu (boards) vs ViewBar
(lists) share the view-* testid vocabulary as a CONTRACT; card-fields
inside ⋯ is the suite's ONE fold-in-fold, stated. Heights re-derived
(kanban bases 19→12 / 17.5→10 rem; /crm pays SubNav via literal
responsive [--board-extra:…] classes). NEW geometry fence in m9zh reads
--board-extra for the first time (board bottom within [-2,48] px of the
tab bar, width ≤360) — its first run caught the unpaid scope chip at
−28 px. First card now ~290 px. Specs rewritten in the same commit:
m9zg ×5, m9zh-board-filters (views flow + fence), m9zh-card-fields ×7
(board-menu first); m9p untouched (door stayed visible). 1077 + 149
green on a fresh db in CI's order; screenshots at 360×800 and 1280×800.

Round 73 — three more the same evening (#555-557). (1) The CRM SubNav
left the funnel: it renders only inside a `(pages)` route group
(today/dormant/people/settings — URLs unchanged, gates stay in the section
layout); the funnel's ⋯ menu carries those doors; /crm --board-extra fell
back to the deal board's constant. (2) Both boards' cards print
summa · kub · kg as ONE composite line under the money switch; the deal
board's separate `volume` opt-in RETIRED (a switch for a line that always
renders lies) — cookie names for it are dropped, tests rewritten to assert
the absence. (3) The lenta note and the contact log became composer
SHELLS (focus-within ring, `MentionTextarea bare`, 📎 + send on a footer
row); the KIND dropdown became four peer-checked chips. Caught before
shipping: a clipped two-line placeholder (min-h-14) and `border-brand-400`
— a token that does not exist — refused by the tokens tripwire. Same
testids everywhere; m8 untouched. 1077 + 149 green fresh-db CI order.

Round 74 — the capacity round (#559-565, owner: «50 ta user, kuniga 50
qabul, 100 lead, 100 hisoblatish bardosh beradimi va qancha VPS kerak»).
Answered by BUILDING the year on a clone of his data (36,383 leads,
22,401 receipts, 64,920 boxes, 236,765 audit rows = **192 MB**) and
running it. Verdict: every app query under 30 ms (p50 0.2 ms), screens
100-500 ms, and the ceiling is the APP not the database — Next standalone
is ONE Node process, measured 130 % CPU / 742 MB RSS, saturating at ~15
rps against a realistic peak of ~1.5. **VPS answer: 4 vCPU / 8 GB /
400 GB**; DEPLOY.md's «2 GB tavsiya» is wrong and was corrected. What
broke at volume was truthfulness, and four screens were fixed: the funnel
(one 300 cap across all columns took them left-to-right, so columns 2-N
rendered EMPTY at 36k leads — now `row_number() OVER (PARTITION BY
stage_id) <= OPEN_PER_STAGE` plus `openLeadCounts`, the twin of
closedLeadCounts, so the header tells the truth the slice cannot; deal
board same); `listConversations` (a correlated count INSIDE a DISTINCT ON
ran once per MESSAGE — 902 ms at 140k, now 167 ms via round 45's grouped
shape, sorted+sliced BEFORE the follow-up queries, and a ceiling at all);
`/stock` (Σ and row count reduced the 500-row fetch, so at ~700 steady
rows the totals shrank silently and the 10k-cap XLSX disagreed — now one
grouped aggregate over the same predicate, cap stated and raised, the
screen says when the table is a slice); unowned leads (7 % of his real
data, on NO seller's board — «Meniki» now means mine OR unclaimed, counts
followed free through leadBoardWhere per #513). Disk: pgdata+miniodata+
backups share a volume, so a full disk stops postgres AND kills the
backup path the same minute — a `${MINIO_PATH:-…}` compose flag was
written then REVERTED (a bind mount to a missing path refuses to start,
and that bites on deploy morning, #472); the operator procedure went to
DEPLOY.md instead. Red-proofs ×2 (per-stage cap stripped → 2 red;
isNull branch stripped → orphan test red). New `capacity-74` integration
file (7 tests). NOT verifiable here and left for CI/production: the load
numbers came from this 4-vCPU container, so absolute rps on his VPS will
differ — the RATIO (single process = the ceiling) is what transfers.

Round 74b — the owner deleted tap-to-edit (#558, «contactlarni ustiga bosib
o'zgartirish featureni qayerda qoygan bo'lsang hammasini olib tashla»):
`InlineField`, `patchLead`/`patchDeal`/`patchClient` and their three
actions are GONE (deleted, not unreferenced — round 70's rule), the lead
and deal facts render read-only server components, the CLIENT facts block
went entirely (its ✏️ form is always open and printed the same three
fields twice), and the `revision` keys went with them (they existed only
because two writers shared those inputs). New source-shape tripwire
`tests/unit/card-facts.test.ts` — red-proven against the pre-removal tree;
m9ze/m9zf and both inline integration files deleted with their subject.
Values still READ on the cards: round 61's real find was that a phone
number could not be read without opening an editor.

Round 75 — the owner's three home-screen items (#566-569). Designed, then
judged by four adversarial lenses BEFORE any code, and **two of the three
v1 decisions were killed by them** — worth knowing, because both looked
obviously right. (1) «bitim bn crmni ketma ket qoy»: they were ALREADY
neighbours in `sectionSales` and still rendered diagonally, because the
tiles are `grid-cols-2 sm:grid-cols-3` and the two-column row broke
between them — **phone-only**, already correct at three columns. Pair
anchored at index 0 (invariant to the per-viewer filter, NOT to
insertion); sales flow rows reordered to match; `tests/unit/
home-tiles.test.ts` + a browser half in m9p that measures real boxes,
because the unit fence has to name the column counts. (2) «bugun
qongiroq kerak emas»: the NAV entry only — `buildHomeFlow` returns null
for super_admin, so he has never seen `sales-flow-hero`, and a Tile
carries no number while a FlowRow does, so that row is the only place
the waiting-call count exists. Route, permissions, funnel ⋯ door and CRM
section links untouched; STATED to him that the sellers keep it. The
«fold follow-ups into the /bugun strip» compensation was designed and
CUT — `followUps()` has no LIMIT and `/bugun` calls it unscoped for
view_all holders, so mirroring it onto the most-opened screen is #432's
shape. (3) «adminstrativnoedagi klientini glavniga chiqaz»: he had asked
once before and the TILE was moved — the SCREEN still said Administration
in three places, the third of which nobody had noticed (`isActive`
prefix-matched, lighting «Boshqaruv» beside «Mijozlar»). One list,
`NOT_ADMIN_SECTION` in `components/ui/nav-active.ts`, answers all three;
`canClients` in the admin layout deliberately UNTOUCHED. **The route move
to `/mijozlar` was designed and REFUSED**: links.ts bakes `/admin/clients`
into already-delivered Telegram messages so the redirect would be
permanent, ~11 `revalidatePath` targets fail silently when they miss, and
the phone has no address bar (`manifest.ts` standalone). Found on the way
(#569): taking the book off the hub left the logist ONE door, so `/admin`
walks him through it and «← Boshqaruv» became a link to the page he is
standing on — `admin/hub-doors.ts` now holds the doors once and both the
page and the layout ask it. Six red-proofs; the SEVENTH attempt stayed
green with its subject reverted (`toContain('openDoors')` matched the
surviving import line) and was re-anchored on the assignment. No
migration. 1084 unit + 140 e2e on a fresh db in CI's order.

Round 76 — the owner's items 4-5, the funnel card (#570-573). Designed, then
judged by four adversarial lenses; **two of the three v1 decisions were
overturned by measurement**. (4) «etaplar colapse bolsin»: `StageMover` is a
`<details>` whose SUMMARY carries the current-stage chip AND the forward-move
button, so only the jump to a non-adjacent stage folds — the comment that
stood there arguing against a fold is answered, not overruled, and was
rewritten. `preventDefault` on the next button (its click would bubble to the
summary and open the fold under the finger); `key={currentId}` because the
move revalidates SOFTLY and React would keep the reader's `open`. 170 → **74
px**. (5) «umumiy inof … ihcham»: the obvious one-line label/value row was
**measured and REFUSED** — `ru` is default and «СЛЕДУЮЩИЙ КОНТАКТ» wants 165
of 294 px, saving ~24 px and truncating. Height came from removing rows:
`fact-name` (= the h1) and `fact-stage` (= the summary chip) deleted, empty
facts collapsed onto one «To'ldirilmagan: …» line with `fact-phone` exempt
and always printed, `py-1.5` → `py-1`. Facts **474 → 191 px** sparse / 341
filled; lenta **1131 → 752 / 902**, tab bar at 741. `Fact` was the same
component in both cards character-for-character → `components/card-fact.tsx`,
which is how the round's real defect got fixed once: no `overflow-wrap`, so a
token with NO break opportunity (a hyphen-less URL in a note) took the card to
**433 px** and mobile Chrome rescaled the page (#400). **The first red-proof
for that stayed GREEN** — the fixture was a hyphenated e-mail, which browsers
break by themselves; a red proof that will not go red is evidence about the
FIXTURE. Also: the card's stage buttons had awaited `moveLeadAction`'s coded
refusal and dropped it since #512 (now `useMoveErrors`, lifted to
`components/move-errors.ts` so the card does not import `DragBoard`). Stated,
not fixed: `updateLead` writes `stage_id` with no kind check and never clears
`lost_reason` — a second, unguarded stage door. **Correction recorded (#573):
`gsr_dev`'s 383 LEADS are e2e leftovers** (12 name shapes × 27 rows, GS161/
GS252 absent), not his data; the 1,692 clients are real. 1087 unit + 140 e2e
on a fresh db in CI's order; m5 flaked once on ECONNRESET, green alone and on
the full re-run.

Round 77 — the owner's four Telegram items (#574-576). **Audio in**
(#574): `tgMediaPlan` extends the photo planner to voice notes and audio
files — pure, structural, size read before any I/O, unknown size refused;
three traps have tests (gramjs's `document.size` is a **big-integer
OBJECT** and `Number()` on it is NaN, so `NaN <= cap` would have refused
every voice note; a voice note may be labelled octet-stream, so the VOICE
attribute decides; a video note carries an audio attribute too and its own
video attribute excludes it). `attachPhotos` → `attachMedia`, split by
KIND — it sweeps every attachment of a tg_message, so one undivided list
would have drawn an Ogg file as an `<img>`. Player in the bubble
(`preload="none"`), carried to the dock; `tg-import --media` uses the same
planner. Authz unchanged by design: the tg_message branch decides on the
message's owner, so the fence is the conversation, not the file type.
**Queue honesty** (#575, «ocheretda turibti» twice, and the queue was
right both times): ONE `OutboxBubble` computes `outboxLabel` for all three
surfaces (the card panel had its own two-way check and could never say
«stuck»; the dock showed no pending rows at all, so send made the words
vanish), both page surfaces `<AutoRefresh>`, the dock polls its open
thread, and `revalidateChatSurfaces` takes the pathname the person is on
(a lead card's id is the LEAD's). `recordSent`'s swallowed failure — the
ONLY record a text reply has — is now held and retried like `markSent`'s.
TRIPWIRE LESSON: `toContain('AutoRefresh')` passes on a file that imports
and never renders it (#494 from the other side) — the assertion is
`<AutoRefresh` and only then did the strip go red. **Folded managers +
per-manager reading** (#576): `ThreadManagers`, native `<details>`, closed
by default and self-opening when a filter is on; the card pages carry
`?hodim=` and filter in place; selecting is offered only under
`viewer.all` because that is the only case `conversationFor` honours.
No migration. 1082 unit/integration green; m9n/m9r/m9zi green;
screenshots at 360×800 with the fold closed, open, and filtered.

Round 78 — the board cards, the owner's «yomon korinishda … adashmaydigan
tartibli qilib ber» (#577-580). Designed, then judged by FOUR adversarial
lenses before any code — and the lenses plus one measurement killed four of
the five v1 decisions, including my own first fix. THE HEADLINE DEFECT nobody
had named: `nextStage = stages[i + 1]` and every funnel puts LOST after WON,
so **every card in the won column carried a big button reading «Yo'qotildi»**
— suppressed now when the next stage is `lost` (that move demands a typed
reason and was never one-tap), destination drawn as a stage-COLOURED badge in
the vocabulary the strip and headers already use, `aria-label` from the
existing `crm.nextStage`/`deals.nextStage` (all four bundles, referenced
nowhere — zero new keys), tick moved behind a divider at the far end (a bare
checkbox against a stage name read as its caption). ONE VOCABULARY per rank:
identity = the only semibold line, money = the only mono line
(`font-mono … tabular-nums`, never `.num` which forces text-right), everything
descriptive on ONE muted 11px row joined by « · » (`components/board-meta.tsx`,
separator travels with the part that FOLLOWS it so a wrap cannot orphan it).
`text-good` left both cards — it discriminated on the funnel and decorated on
the deal board — so **stage colour is a filled badge, card colour is text and
only ever means urgency**; hence the follow-up date is red/amber/plain against
a `today` the SERVER passes down. DEAL CARD: `{deal.title || deal.clientName}`
retired (one slot, two grammars — a titled deal named no client, an untitled
one named the client twice), and «no price» stopped being said twice in two
colours (money slot = «—», the words belong to the alarm). MEASUREMENT
REFUSED three things: the float→two-column trade made the deal card 139→159
(the column steals 52px from EVERY row, the float only from the first) and is
kept only because rows were removed to pay for it; chips for meta (+7 to +31px
at the real 288px width, and `.chip` already exists as a one-per-row badge);
and `text-xs` on a `.btn`, which is DEAD CSS (measured 15px with, 12px with
`!text-xs`) — **51 live instances across `src/`**, deliberately NOT fixed here
because `text-xs` also sets `line-height` and that half DOES win, so it is not
the zero-pixel change it looks like. New source-shape tripwire
`tests/unit/board-card.test.ts` (9 rules), red-proofs ×4 incl. the browser half
in m8 (move to won → `move-next` count 0 → move back, #154). Also: the phone
toolbar gap 1.5→1 below `sm` because «Воронка» needed 77px of the 74 the title
had — measured, and both titles now fit exactly. Found and fixed en route,
NOT mine: three `crm.integration` tests read `listConversations` unlimited and
went red at 272 stored conversations (round 74's cap) — they now pass their own
limit; CI never sees it on a fresh database (67b). 1113 unit/integration green;
135 e2e pass. **NOT green locally and NOT this round's doing: m9z-nav-progress
fails with this round's changes AND with them stashed** — pre-existing on this
tree, CI is the arbiter (it was green on the merge commit). The four known
photo-path specs (m1×2, m2×1, m9h) fail here as always.

Round 79 — the owner's five card/CRM items (#581-584). (1) **The deal card
re-ranked**: round 78 made the client NAME the identity line — right for a CRM,
wrong here, because his people address cargo by CODE. Client code big + mono,
deal number small beside it, then **tovar nomi**, then money · kub · kg, name
down to the muted line. `listDeals` grew `goods`/`goodsExtra` = the first
`deal_lines.description` (falling back to the title) in ONE grouped query for
the whole board (#432/#526). (2) **The system was quietly discounting**:
`deviation.ts` says `suggestedAmount` is «never a price the system sets by
itself. Deliberately not written anywhere» — true of the database, FALSE of the
screen, because the deal card fed it to the charge box as its default, so cargo
measuring SMALLER than the quote pre-filled a bill lower than the agreed price.
Prefill is the agreed price minus the recorded damage discount; the re-priced
figure is off the screen entirely (a «suggestion» beside the charge box holding
the same number is read as the answer), the % warning stays. (3) The lenta and
contact-log composers turned **brand-RED** on focus (`focus-within:border-brand-500`,
and `--brand-500` is 196 16 16) — now `border-line-strong`. (4) The receipt
picker prints **tovar nomi · m³ · kg** instead of a date, from `receipt_lots`
in one grouped query, Russian name preferred (the Uzbek office reads it).
(5) **Duplicate leads**: `similarLeads` runs BEFORE the write and answers with
NAMES (who, phone, whose) — phone matched on the last NINE digits like the rest
of the app, name only when no phone was typed, **open stages only** (a lost lead
returning IS a new enquiry), never blocks — the same press again creates it and
any edit to name/phone retires the warning. New key `quick.error.duplicate` ×4.
Red-proofs ×2 (open-stage filter, phone branch); 3 new integration tests.
No migration. 1116 unit/integration green; e2e m8/m9zd/m9zg/m9zh/m9n 34 pass.
**m9h fails locally as always** — the picker renders only when an unlinked
receipt exists and m1's photo upload cannot run here (#509's rule); the new
query was verified directly against `gsr_dev` instead. Answered in chat, not
built: how Instagram ads reach the CRM (Meta Lead Ads webhook vs a public form
vs the Telegram bot) — his choice awaited.

Round 78 — the card's two writing surfaces and the history's place
(#585-586; my round number collided with the OTHER session's round 77, and
the DECISIONS numbers with its #574-576 — renumbered on merge, as every
round this week has had to). (1) «crm kartada shu zapis yozish kerak emas,
lenta bor»: the «Записать контакт» form is off the LEAD card. What it
uniquely carried was checked BEFORE it went — `nextActionAt` has always
also lived in the ✏️ form, and `ClientFeed` renders on a lead with no
client — and m8 was rewritten to PROVE it (note on the lenta, follow-up in
✏️, lead still on the call list) rather than to accommodate it. STATED as a
real loss: the four kinds go with it and `crm_activities.kind` is read by
`client-feed.tsx` for the bubble's mark, so everything typed on a lead is
now a note; the chips can move onto the lenta's box on his word. The CLIENT
card keeps its log — he named the CRM card. (2) «istoriya tarix mobileda
eng pastda»: the history sat last in the RAIL, which on a phone is the
MIDDLE of the page, above the lenta. `CardCols` gained a `tail` slot — DOM
order rail → main → tail so the phone needs no rule, desktop places all
three explicitly (`md:col-start-2 md:row-start-2`) so nothing moved there.
Measured at 360: lenta 752 → **628**, history last at 865, document 1022.

**Agreed next (owner, 2026-08-08):** the Telegram ↔ CRM loop, both
directions, his design. (a) A per-account switch «shaxsiy / ish raqami» —
he confirmed the connected accounts are PERSONAL numbers and that both
kinds will exist. (b) An unknown chat (incoming OR outgoing — the listener
already sees both, #315/#476) opens a LEAD: automatic on a work account,
one tap from a tray on a personal one. Schema mirrors the calls round
exactly — `tg_messages.client_id` nullable + `lead_id`, as 0063 did for
`call_logs` — and `convertLead` re-keys chats onto the minted code the way
`rekeyLeadCalls` already does. (c) The reverse lookup he asked for: when a
lead/deal/client is created, check the connected accounts for that phone
and offer «Chatni qo'shish». **Stored as a HASH of the normalised last-9,
with no name** (his choice, my recommendation): the company database must
be able to answer «have we talked to this number» without ever holding a
readable list of an employee's private contacts. Stated to him: coverage is
partial because Telegram hides most numbers, the index needs a nightly
refresh, and a colleague's chat is NAMED but not opened (round 20's fence).

Round 81 — **two live security holes, found by reviewing the ADS design**
(#592-593). Not the ads feature; these were already there. (a) `requestMeta()`
read the LEFTMOST `x-forwarded-for` hop — the one the CALLER writes, since every
proxy appends — and `isRateLimited` counted the **(identifier, ip) PAIR**, so
rotating one header gave every login attempt its own bucket and any staff
password was brute-forceable without limit (~20 people on phone+password,
30-day rolling sessions). The same forged value went into `sessions.ip` and
every audit row. Now `trustedIpFrom` takes the RIGHTMOST entry (the one our own
Caddy appended) and null when there is no header; the limiter counts the
**ACCOUNT** (five/15 min, unescapable) with a twenty-per-address net as a second
layer. Trade stated in the code: five failures lock ONE account for fifteen
minutes whoever caused them — recoverable, unlike an unbounded guess.
(b) `docker-compose.yml` published `3000:3000`, so the identical login form
answered on `http://<vps>:3000` outside TLS and outside the proxy — which is
what made (a) reachable from the open internet. Mapping removed; Caddy reaches
`app:3000` internally. **Takes effect only when the app container is
RECREATED**, so the plaintext door stays open until he deploys. Red-proofs ×2
(restore the pair → the rotating-address test red; restore `[0]` → the header
test red). New `tests/unit/trusted-ip.test.ts` (4) +
`tests/integration/login-lockout.integration.test.ts` (3). No migration.
TEST LESSON: the first fixture minted «victim» and «colleague» from
`Date.now()` alone and got the SAME number twice, so the test asserted the
opposite of its own sentence — a per-run counter beside the clock.
CORRECTION recorded: my design claimed «there is NO shared rate limiter in this
codebase» — `platform/auth/rate-limit.ts` has been one since spec 4.1. That is
the **fifth** false «we lack X» in this programme; the rule stands and I broke
it again: grep before claiming absence.

Round 82 — **the Telegram loop's second half** (#595-597), the three items
round 79 stated and did not build. **Migration 0065**: a `tg_chat_rules` row
may point at a LEAD, the widening 0064 gave `tg_messages` and 0063 gave
`call_logs`; the include CHECK moved with it rather than being dropped.
(1) **«Yangi lid» on the tray** — the answer «this is business, but they are
nobody yet», which is every first-time customer on a PERSONAL number (i.e.
every connected account today). Through `leadForChat`, so #589's do-not-mint-
twice is inherited; owned by the manager whose ACCOUNT it is, never the
presser; the client door clears the lead pointer and the lead door clears the
client one; refused (and not drawn) where Telegram gave no number.
(2) **The lookback** — `TelegramLookback` on the lead, deal and client cards
reads `offerableMatches`: names the MANAGER, a colleague's match is a sentence
and not a button (round 20), renders NOTHING with no match or once somebody
has answered `include`/`exclude` about that chat. `attachChatAction` never
reads `managerUserId` from the form and re-derives the offer for the ACTOR, so
a hand-posted peer id cannot attach a colleague's conversation.
(3) **`tg_peer_index` finally has a producer** — it shipped in 0064 with no
writer, so the lookback's answer was always no. It runs in the LISTENER (only
that process holds a Telegram connection) at start and daily, and the
«not more often than daily» is checked against `max(updated_at)` rather than
trusted to the interval, because the listener restarts on every deploy.
WHERE the lead rule is read is the design (#596): `decideIncoming`, not
`classifyWithRules` — that one answers «whose CLIENT chat is this», the only
question `tg-import` can act on — and BEFORE the classifier, or a lead chat
falls through `not_a_client` back onto the tray. `isSelf` still wins.
**`isClientVerdict` is now exported beside `LiveVerdict`**: `store: true` is a
union of three, `if (!v.store)` narrows away none of it, and #591 was that
exact shape reaching CI in files nobody had touched. Red-proofs ×4 (lead
branch, self guard, the client door's `leadId: null`, the answered filter).
1151 unit/integration + **140 e2e all green** on a fresh db in CI's order —
the four photo-path specs passed here too this time. Screenshots at 360:
tray 3 buttons wrapping to two 36 px rows, lookback panel 155 px, document
360 wide. NOT verifiable here: the listener's index pass and the lead branch
need a real Telegram connection — watch the first one in
`docker compose --profile telegram logs -f tg-listen`. Stated to the owner
and NOT built: pulling a chat's PAST messages when «Yangi lid» is pressed —
attaching is forward-only, exactly as «Bu mijoz» has always been.

Round 87 — **the funnel's second door** (#616-619), chosen as the highest-value
work left after the event-drain lock turned out to be in the OTHER session's
PR #22 (since merged, its migration renumbered to 0066). `moveLead`/`moveDeal` have always
refused a lost stage without a reason and cleared it on the way back out;
`updateLead`/`updateDeal` — the ✏️ form on both cards, with a `<select>` of
every stage — did NEITHER, so an ordinary press could lose a lead with
nobody's reason on it, and a revived lead kept the reason it was lost for and
printed it in red above an open card. Both reproduced BEFORE the fix. One
function now answers for both doors (`crm/stage-law.ts` `stageWrite`), and the
form's refusal needs no second condition anywhere because **the form passes no
reason**. Only on an actual MOVE — an ordinary save on an already-lost record
is neither a refusal nor a wipe, and that third case has its own test.
`formStages` drops lost stages from the four create/edit pickers, KEEPING the
record's own (filtering it out makes the select fall back to its first option,
so Save would silently revive the lead — a worse bug, found while writing it).
**An existing spec went red and that was the proof** (#618): m9v picked the
LAST stage for its rule and every seeded funnel puts lost last, so it had been
exercising the defect since it was written; it chooses by `data-kind` now, and
the rule picker stamps it. Found on the way (#619): m8 invented a funnel column
AND a custom field on every run and removed neither — eight extra columns on
this container's database, which is also why a spec indexing into the stage
list was fragile. Cleanup is a final TEST, not an `afterAll` (round 57's lie).
Red-proofs ×3. No migration. 1224 unit/integration + 145 e2e green on a fresh
db in CI's order, after merging the ads, backup and automation rounds; the
✏️ form verified in a browser at 360. The cleanup test's first locator was `div` soup and passed
ALONE while failing in the full suite — `StageTools` rows carry a testid now.

Round 88 — the loading scanner learns weight (#624-625 — renumbered on merge,
the other session's advert round took #620-623 the same evening, the SIXTH
collision; owner at a truck: «kg
kubi va sredniy vesini ko'rsatishni ixcham qilib»). Every plan row carries a
SECOND muted line `kg · m³ · kg/quti`, and the totals line a fourth figure
`ø` = the average box on board. Second line, not a wider first: measured at
360 the row is 302 px — code 84, goods 177 and already truncating, count 25 —
so three more numbers leave the goods name 43 px and a CRATE row, whose
«goods» is its contents list, nothing. **The divisor is boxes carrying a
weight, never all of them** — an unweighed box adds 0 kg, so counting it makes
the average lighter the worse the data is, and it is also the only count a
QUICK batch has (`doneCount` reads the plan; the ø would have vanished on
exactly the ad-hoc CEO load it is most useful for). Row spacing 1 → 2: a row
is two lines now, and at the old gap the grey weights read as belonging to the
code beneath. **The fourth number is the one that would have rescaled the
page** — the totals row was four un-wrappable spans, 328 px inside a 328 px box
at the fixture's numbers and past the viewport at 12,500 kg / 105 m³, which
makes mobile Chrome zoom the whole page out (#400) on a SCANNING screen where
every tap target then moves. `flex-wrap` + each «·» moved INSIDE the span that
follows it (round 78's rule, so a wrap cannot orphan one); measured realistic
20 px one line, absurd 40 px two lines, document 360 both. LESSON: **measure
the widest value the field can hold, not the value the fixture happens to
have.** m3's e2e asserts both halves; red-proven separately (ø stripped → the
totals assertion red; the row line stripped → `lot-weights` not found). One new
i18n key `loading.kgPerBox` ×4. No migration. 1244 unit/integration + 145 e2e
green on a fresh db in CI's order **after merging main's advert round** —
which is also how the collision was found: GitHub runs no `pull_request` check
at all while a PR conflicts, so the symptom of a stale branch is a PR with NO
check rather than a red one (the recorded rule, hit again).

Round 89 — the Kashgar scanner, and the audit around it (#626-628, owner:
«fura prixod qilishni audit qil qabulda scanner ishlamayabti» → «kamera
ochilyabti lekin qr codelarni oqimayabti» → «menda qr code ishlayabti lekin
qashqar skladchimizda ishlamayabti»). **The third sentence is the whole
diagnosis** — one codebase, two phones, so the difference IS the defect
(#476). `if (DetectorCtor)` tested that `window.BarcodeDetector` EXISTS; on an
Android without Google Play Services it exists, never throws and returns `[]`
for ever, and the zxing fallback was reachable only in the else-branch. Now:
`getSupportedFormats()` (never called before — grep was empty), hand over on
the first throw, and hand over after **25 barren live frames** (~4.5 s) — that
last rule cannot tell "broken" from "not aimed yet" and resolves it toward the
decoder that needs nothing from the platform. zxing's chunk is fetched at
scanner START (these are the OFFLINE screens). Decisions extracted to
`scan/decoder-choice.ts` (#166) + 11 unit tests. **Proven end to end** by
`scripts/dev-scan-decoder-probe.mjs` — a Y4M of a real box's QR through
Chromium's fake camera at the real unload screen, with Kashgar's phone
simulated as a detector that claims `qr_code` and reads nothing;
**red-proven** by raising the threshold to `MAX_SAFE_INTEGER` (166 detect
calls, counter never moved). **Every camera failure was also silent** — one
empty catch made "denied", "camera busy", "insecure origin" and "decoder that
never decodes" the same black square; there is a `cam` state and a sentence
for each now, plus a 12-second "read nothing" hint pointing at manual entry.
The `http://` theory was measured (`isSecureContext:false`, `mediaDevices`
undefined) and **REFUSED as the cause**: the session cookie is Secure in
production, so on a plaintext origin nobody gets past login at all.
**THE AUDIT'S OWN FIND, more expensive than the reported one:** a supplier's
QR (a 45-char tmall URL, which unload queues ON PURPOSE — reality wins) made
`/api/scan/sync` refuse the whole 200-row body, `flushScans` sent the entire
queue at once and threw on any non-200, so the phone's outbox jammed **for
ever** under a **📴 offline banner while online**, the counter kept climbing
green, and `finishUnload` then flagged every unrecorded box
`missing_in_transit` — cargo standing in the warehouse, recorded as lost.
Now: slice at `MAX_PER_SYNC`, **bisect on a 400** so only the truly bad rows
are dropped, never drop on 401/403 (a re-login makes them sendable), and
`isSendableCode` refuses at the door with a sentence. Both scan screens also
stop sitting on «Yuklanmoqda…» for ever — a failed snapshot says why and
offers retry. Deliberately NOT done, stated: widening the sync route's unload
gate to match `/planned`'s read gate (an access change in a bug fix's
clothes). 5 new i18n keys ×4. No migration. 1255 unit/integration + 145 e2e
green on a fresh db in CI's order.

Round 90 — the owner testing as the Kashgar operator (#629-631, «bazi
tovarlarning rasimlar ochmayabti» + «qashqardagi skladchidan tezkor yuklashni
olib tashla»). (1) **A photo belonged to the desk, not the cargo.** The
attachment gate asked `inScope(actor, receipt.warehouseId)`, and a receipt's
warehouse is where the goods were RECEIVED — never where they are. Measured on
his data: of 4,403 goods photos, 737 had moved warehouse and 625 were in
transit or issued, so **1,362 (31 %) could not be opened by the operator
standing next to the carton**. `cargoNearActor` widens to where the cargo IS,
restating `wms/search`'s own rule (the warehouse the box stands in, or the
truck's TWO ends while it stands in none), filtered in SQL because a receipt
can carry hundreds of boxes and a `limit` would answer «not yours» about the
one box that is. NOT a permission change — the same person already saw the
receipt card and the stock row. Red-proven: helper stripped → moved + in-transit
red, «a third warehouse the cargo never touched» still refused. (2) **Quick
loading is now a WAREHOUSE setting** (`warehouses.allows_quick_batch`,
migration **0069**, additive, DEFAULT TRUE — count must reach **70**). Doing it
by role was refused twice over: a role is company-wide (Yiwu would lose it too)
and `batches.depart_close` is also DEPART and CLOSE. Follows
`issues_to_clients`. Four halves pinned by `quick-batch-wire.test.ts`: form
posts it (hidden `off`, #171's fifth), action parses it defaulting true, screen
filters origins, **service refuses anyway** (#531). Destination list untouched.
(3) TEST LESSONS: an unguarded `afterAll` binds undefined ids when `beforeAll`
failed, so vitest shows «UNDEFINED_VALUE» and the real error — a #598 clock
collision — is nowhere on screen; and the counter that fixes #598 must go at
the FRONT of a `slice()`d string or the truncation eats it. 1264
unit/integration + 145 e2e green on a fresh db in CI's order. ONE earlier full
run had a single unidentified failure that did not recur in three later runs;
CI is the arbiter.

Round 91 — the owner testing on real accounts (#637-640). (1) **A seller could
read every client's money.** `sales_manager` holds `finance.view` and
`/finance` ran an UNSCOPED query — every charge, payment, balance and the
company's total debt on a seller's screen — while the same role's other grants
say `clients.view_own` and `reports.own_clients`. `finance/scope.ts`:
`seesAllMoney` = `finance.manage` | `clients.manage`, everybody else carries
`moneyOwnerFilter` = own id; `finance.view` is deliberately NOT on that list,
being the grant that made it a bug. Two answers and no third (#199's shape).
FOUR places, because a scoped list beside an open URL is not scoping: the
balances, the register's rows AND its total, the XLSX (#490 one size up), and
the per-client ledger which `notFound()`s. **Cost stated: 1,402 of his 1,692
active clients carry no sales manager**, so a seller sees only what is
assigned — the deferred access item, which he has now answered. Red-proven.
(2) **Two managers' chats stopped being one.** Interleaving two personal
accounts by `sent_at` shows a conversation that never happened; «Hammasi» is
now `?hodim=all` and the default is `defaultThreadManager` = whoever spoke
most RECENTLY (a supervisor opens a client to read the LIVE conversation),
null when there is nothing to choose between. (3) **Three connected phones
drew three full-width bars** on `/suhbatlar` — one summary line now, detail
one tap away, self-opening ONLY for `signed_out` (not news, a job).
(4) **«Queued» was two waits and neither was a rate limit**: a 3 s poll and a
10 s refresh = up to 13 s of a delivered message looking undelivered. postgres
`NOTIFY`/`LISTEN` on the exported `OUTBOX_CHANNEL` (measured **1-2 ms**;
a naive probe said 2 s, which was the listener's own connect), `MIN_SEND_GAP_MS`
1200 keeps the pacing, the 3 s poll STAYS underneath (a NOTIFY-only listener
loses whatever queued while it was down), screen polls 2 s only while the
queue is non-empty. No migration. 1278 unit/integration + 145 e2e green on a
fresh db in CI's order.

Round 92 — three more the same evening (#641-644). (1) **The facts rail was
painted OVER the history** — and my first measurement said it was not, because
the local card's history is 46 px and can never rise to meet a pinned rail. On
a short lenta with a long history the two overlap by **303 px** and
`elementsFromPoint` returns `lead-facts`; sticky travel is not confined to the
grid row and a positioned element paints over a static sibling. `tail` moved to
`md:col-start-1` (under the lenta); rendering it INSIDE the main cell measured
identical, so the simpler CSS did not decide it. The CLIENT card had both
halves of the same complaint unfixed (history last in the RAIL = middle of the
page on a phone) and moved to the same slot. RULE: **a layout defect needs the
content that provokes it — a fixture that cannot reach the failing geometry is
evidence about the fixture.** `data-cardcols` on all three slots so it can be
measured. (2) **Logout left the app bar for `/profile`** (bar 7→5 controls at
360; language deliberately STAYS on /profile per round 60). Because that page
is now the only door out, its five panel loads each catch and log under
`[profile]` — the name and the button render from the session alone (#472's
morning is exactly when somebody needs to sign in as somebody else).
`nav.logout` reused, no new key. Source-shape tripwire `logout-door.test.ts`.
(3) **The agent Excel groups a plan by the truck that brought the cargo** —
`documents/arrivals.ts`, one sentence: the newest movement, over the lot's
boxes standing there NOW, that moved a box INTO that warehouse; an unload names
the truck. `current_warehouse_id` keeps `batch_departed` out (it stamps the
DESTINATION the day the truck LEAVES); `from IS DISTINCT FROM to` keeps
`plan_approved`/`load_scan`/`crate_packed` out (same warehouse both sides — and
`plan_approved` is NEWER, so without it the sheet names the truck the cargo is
leaving ON: that is the red proof, re-download after approval); the unload set
includes `found_here` (round 89's failed-scanner path) and excludes
`found_at_origin`. One grouped query — 57 ms cold / 11 ms warm on his fullest
warehouse. Blocks with code · date · Σ, oldest truck first, truckless last;
frozen `xSplit`+`ySplit`; headings NOT merged (Excel refuses Sort/Filter over
unequal merges). **Dates print in the WAREHOUSE's zone** — a 07:00 Kashgar
unload is 23:00 UTC the day before, so `docDate(value, timeZone)` now, dd.mm.yyyy
as text (the packing sheet's house rule). Designed and judged by four
adversarial lenses BEFORE any code; that pass produced the `found_here` fix, the
`plan_approved` trap, the timezone, the merge and the reversed English headers.
No migration. 1300 unit/integration + **146 e2e all green** on a fresh db in
CI's order.

Round 92b — **the same adversarial pass, re-run against the SHIPPED branch**
(#645): 35 objections, 26 refuted, and 3 of the 9 survivors were defects
already committed. (a) The arrival query asked where the cargo was STANDING
and `departBatch` NULLS that column — the agent's sheet said «no truck, no
date» about every carton once the truck it describes had left, i.e. a document
that changed its claims on re-download; now `to_status <> 'in_transit'` alone,
with an integration test that departs the batch and re-reads the file.
(b) `foldArrivals` dated a lot from its earliest row of ANY kind, so a
half-walked-in lot printed the truck's code against the walk-in's date and
back-dated the whole block. (c) `groupByArrival` keyed on the JOINED code
list, so a two-truck lot made a THIRD block and one truck's cargo appeared
twice. Also `CardCols`: the tail moved INSIDE the main cell — a grid row of
its own measures identical while the LENTA is taller (the lead card) and opens
**548 px of dead space** when the RAIL is taller (the deal card), y=1129/1723
vs y=597/1191. New `m9zl-card-history.desktop.spec.ts` SWEEPS the scroll and
pads the history first: the broken layout reads zero overlap at rest, so an
at-rest assertion is green on the bug — which is exactly how round 92's first
measurement went wrong. RULE: **a rule that is right about the common case and
silently wrong about the case the business has is the shape all three had.**

Round 93 — his three answers after connecting the sellers (#646-648).
(1) **The tray opened to the hodim**: /suhbatlar/qaysi demanded
`clients.manage` since round 22, so a seller's unknown chats piled up on a
screen only the admin could open. `mayDecideChats` = own connected account
(status <> signed_out) | clients.manage, asked by the screen, the /suhbatlar
door and all THREE actions; row scoping untouched (own rows; admin.settings
= everybody's). Red-proof + 4-entrance source-shape tripwire
`chat-tray-door.test.ts`. (2) **7-day history on connect** (migration
**0070** `history_backfilled_at`, count must reach **71**): the listener's
catch-up machinery pointed at a window — on start with a NULL stamp, walk
dialogs, last `BACKFILL_DAYS=7` capped 500/chat, same decide-and-store path,
stamp only at the END (killed mid-pull = owed again); `saveAccount` clears
the stamp so a reconnect recovers the missed week. `backfillStep`: `openLead`
= STOP (a week of strangers must not become a week of leads in one burst —
he asked for «hozirgi bor clientlari bilan»), client `empty` service row =
SKIP not stop. NOT verifiable here: first real connect watched in tg-listen
logs («ulanish tarixi: N ta suhbatdan M ta xabar olindi»). (3) **Calls
selector** = the thread's `ThreadManagers` fold reused on the calls panel,
`?chodim=` beside `?hodim=` on all three cards, ONE `cardHref` carries the
other filter (#514). Scoping argument differs from round 34's: the fetch is
viewer-scoped FIRST and chips narrow fetched rows, so a hand-typed chodim
can only shrink; red-proof strips the viewer fence in `callsForClients`.
Offered only to viewer.all with >1 taker. STATED, not built: «notanish raqam
tel qilsa lid ochaymi» needs a new calls-APK version (the phone today never
uploads an unmatched call) — its own round. 1318 unit/integration + 146 e2e
green on a fresh db in CI's order.

Round 94 — «javob kutmoqda» stops lying (#649-653, owner: «habar javobsz
qoldi deb warning berishni chatni ichiga kirgandan keyin tohtatish — negaki
klient chatga nuqta qoygandur … javobsz qoldi degan narsa juda yomon
korinyabti»). The mark meant «the newest message came IN» and that sentence
was restated by HAND in four places — `listConversations`, `chatBadges`,
`salesFlowCounts`, `unansweredChats` (#513 broken four ways). One pure
predicate now (`crm/waiting.ts`) with THREE states: **new** (nobody has seen
it — the alarm), **seen** (read, no answer written — «ok» needs nothing),
**answered** (we replied, or a reply is on its way out); `chatNeedsAnswer` is
`new` and nothing else, so the red badge AND the 30-minute Telegram nudge
both narrow. «Seen» is **Telegram's own read receipt**, copied not invented:
`UpdateReadHistoryInbox` (a Raw update — gramjs models only NewMessage and
EditedMessage) → `recordChatRead`, migration **0071** `tg_chat_reads` keyed
(manager, peer). `GREATEST` in both writes, because Telegram redelivers out
of order after a reconnect and a stale update would resurrect a dealt-with
alarm. Our thread screen and the dock mark it too (to him both screens are
the chat) via `markThreadRead`, whose own-account fence is a **WHERE** rather
than a check — a supervisor's glance matches no rows and silences nobody
(red-proven). A POST from an effect, never a write in the server page: App
Router prefetches the thread link from every hover on the list. TWO LIVE
DEFECTS found by writing the predicate down: `tg_outbox` was never consulted,
so a reply typed in the CRM left the alarm up until delivery — for ever while
`tg_sending_enabled` is off, which is how it ships; and `salesFlowCounts`'
hand-written DISTINCT ON had no `client_id IS NOT NULL`, so postgres grouped
every lead-owned chat in the company into ONE phantom «waiting» on the
seller's home. UI measured at 360: «✓ o'qildi» costs **71 px of the client's
NAME** on the row nobody must act on, so below `sm` the tick carries it alone
(#522's idiom) and the name is back at 201 px; the dock shows the alarm only
— less, not different. Red-proofs ×4; 10 integration + 8 unit tests. STATED,
not built: a manager who reads a real question and forgets it now leaves no
alarm — that wants a «remind me» button. Also fixed, not this round's
subject: `m3-planning` asserted `\d{3}` on a batch code that pads to three
and does not cap, and this container's database has run past 999 trucks —
**a long-lived local database is a different oracle, not a worse CI**.


Round 95 — Telegram parity: files, reply quoting, «forwarded from» and
showing a colleague (#654-658, his items 1-5 answered in one message).
Migration **0072** (`reply_to_tg_message_id` on `tg_messages` AND `tg_outbox`,
`fwd_from` on messages). **FILES**: `tgMediaPlan` takes documents — invoice,
spreadsheet, archive, a clip of the pallet — on the photo branch's terms (size
read before any I/O, unknown size refused, 20 MiB), and asks `isStorableType`
(exported from the files service) rather than keeping a second list beside
storage; stickers and round video notes deliberately still stop. Sending
widened too: `queueReply`'s `kind !== 'photo'` refusal is gone, the cap is
asked PER KIND at both doors, and `forceDocument` stops Telegram re-encoding a
PDF into an unnamed picture. **QUOTES**: a plain bigint, never an FK — a reply
can name a message older than the import (the FK would refuse the ROW) and
`purgeExcludedChat` deletes messages while keeping the queue; `attachQuotes`
resolves it in ONE query over the page through the (manager, peer, tg id)
index, and an unresolvable quote renders as an EMPTY strip because «this
answers something» is still the fact. **FORWARDED**: `fwdFromName` reads the
resolved sender, then `fromName`, then `postAuthor` — never a network call —
and returns `''` for «forwarded, source hidden», which the bubble tells apart
from null. **SHARE** (his «boshqa mijozga jonatilmaydi» narrowed it): one
message to one colleague's Telegram with a card link, audited with a new
`share` action; the file is NOT sent, so the attachment gate keeps deciding.
Every refusal re-derived server-side (own-account read, active user, never
yourself). **The bubble stays a SERVER component**: 500 messages × two
controls would be 500 hydration roots, so the buttons are plain markup with
data attributes and the composer + share sheet find them by CAPTURE-phase
delegation, one listener each. Found in the browser, not by a test: the ↩ was
drawn where the composer is not (bridge down) — `canReplyNow` is the one
predicate now and the page passes an empty label; and the share sheet had no
panel at all, since `Overlay` owns the backdrop and nothing else. Red-proofs
×5; 22 unit + 9 integration. Two EXISTING tests rewritten with the reason
recorded — both asserted «a document stays a paperclip / is refused», which is
the behaviour he asked to have removed. 1364 unit/integration + 141 e2e (the
five known local failures) after merging main's round 93.

Round 96 — **taqsimot: per-person rota + routing rules** (#660-661, his
answers 1a/2a/3 the day the first Meta lead landed on an admin: «hamma
sotuvchi, lekin hamma lead bilan ishlamaydi … qaysi lead oqimi bilan kimlar
ishlashi … filterlab taqsimot»). Migration **0073** (count must reach **74**):
`users.inbound_rota` BACKFILLED from the role flag (deploy morning changes
nothing — he then EDITS instead of discovering an empty rotation), plus
`inbound_routes` (sort_order / source_key / keyword / user_ids jsonb /
active / assigned_count). ONE screen `/admin/taqsimot` (gate
`admin.settings.manage`, #170): participants = every active user with a
checkbox (replace-all is sound because no box is disabled, #171), then an
ORDERED rule list — source and/or case-insensitive keyword over name+note,
first match wins, ↑↓ arrows because order IS meaning; a rule names PEOPLE
(validated against `users` — a jsonb list has no FK) and inside its pool the
SAME fewest-first query decides (`nextInboundOwner(pool?)` in
`crm/routing.ts`; the old role-joined copy in inbound.ts is DELETED, as are
the roles-screen checkbox and `setRoleInboundRota` — a control removed from a
screen while the action still accepts it is hidden, not removed; the roles
COLUMN stays, unread). Routes run ONLY for the new-lead branch — client
questions and joined enquiries keep their people. A rule whose members are
ALL deactivated falls back to the general rotation, never to unowned.
`roles.inbound_rota` chore in ADS.md §0 rewritten to the new screen.
Red-proofs ×2 (match stripped → 2 red; person-flag read widened to
`active` → 4 red). TEST LESSON (#661): the fixture's phone builder sliced 14
chars to 13 and cut the only distinguishing digit — every arrival became one
joined-then-capped enquiry and the capped branch's undefined leadId surfaced
as UNDEFINED_VALUE two tests later; and the file now snapshots/clears/restores
pre-existing flagged users, because the flag is GLOBAL where the old role was
file-scoped (#653's oracle). 1389 unit/integration green on this container's
long-lived db; no e2e added — the screen's buttons call exactly the
integration-proven actions (#183: a route is CONFIGURATION, and the round's
cleanup is a final test).

Round 97 — **the tarjimon: forma savollari → lead maydonlari** (#662-663,
owner: «bazan targetda yukingiz bormi, necha kub yokida boshqa har hil
savollar beriladi — qanday qilib leaddagi fieldlarga ulayman?», then «boshla
o'zing to'g'ri deb bilganingni»). Designed, then judged by a THREE-LENS
adversarial workflow BEFORE any code — 20 agents, **15 confirmed findings,
2 refuted**, and the build absorbed every one. Migration **0074** (count must
reach **75**): `lead_field_map` (key UNIQUE → kub/kg/field/note; field FK
CASCADEs — a mapping is derived config and must not 23503 the fields admin),
`lead_intakes.fields` jsonb (capped capture 30×80×300, secret key-names
dropped), `inbound_routes.min_m3/max_m3`. ONE module `crm/field-map.ts`:
pure `parseMeasure` (comma decimal, **refuses ≥100 000** — numeric(12,3)
holds nine digits and a pasted phone number must not abort a landing),
`parseYesNo` (ha/bor/да/是), `applyFieldMap` (inactive-field targets degrade
to note-only), `textVolume` (unit-anchored «25 kub» out of free text — routes
the lead, never fills the card), `seenKeys` (one grouped
jsonb_array_elements). THE BLOCKER, made structural: `record()` runs last, so
structured writes sit in their own catch — a poisoned answer (pattern rule,
overflow) degrades to note-only and the LEDGER ROW still exists, keeping the
replay fence and both caps closed; red-proven by turning the catch into a
rethrow. LIVE pre-existing leak fixed: the plain webhook's body-key secret
(`key`/`google_key` — the documented auth path) fell through to the lenta
note past `refWithoutSecret`'s fence; `SECRET_BODY_KEYS` now sits in the
parser's known-set, red-proven. Both parsers return `fields` PAIRS beside the
unchanged note (the lenta stays the full record; every mapping reversible);
`setFieldValues` grew round 83's `{system: true}` branch; checkbox answers
skip unreadable rather than writing «no». `matchRoute` compares volume as
NUMBERS (drizzle numeric = string, '10'<='9' — listRoutes converts once);
a volume rule skips an arrival whose volume is unknown. Screen: third panel
on /admin/taqsimot (mapped list with ⚠ decay hint, auto-discovered unmapped
keys with samples, manual key row) + min/max kub on the rule form. i18n ×4.
Tests: 21 unit (field-map) + routing volume matrix + webhook leak test + 5
integration (mapped landing beside note lines, poisoned-answer ledger
survival + replay fence, volume routing incl. the /ariza text fallback,
seen/decided keys). Red-proofs ×2. 1400 unit/integration green on fresh
gsr_ci in CI's order.

Round 96 (this session) — the board's own order, and the height it was wasting (#664-668,
owner: «cartni boshqa etapga otkazganda ularni tartibi ozgarib qolyabti qaysi
ketma ketlikda qoysa usha saqlanib qoladgan qilsa boladimi?» → «2 ni qil»
= full drag-to-position, + «etaplarning boyi balandroq bolsin pcda … scroll
chiqib qolyabti yonidan shu korinishi kerak emas»). A column was ordered
`updated_at DESC` (deals `created_at DESC`), so moving A then B put B above A
and an ✏️ edit, an owner change or an automation reshuffled a column nobody
had touched. Migration **0075** `board_order double precision` on BOTH tables
(minted as 0073 and renumbered on merge — the other session took that number
the same day, with the same `when`, so the timestamp moved too),
**backfilled from the order the board showed that day** (`row_number() OVER
(PARTITION BY stage_id …) * 1000`), so the deploy changes nothing visible and
the first drag is the first difference; NULL stays legal and READS as «nobody
placed this» = sorts FIRST = where a new card has always appeared, so a write
path that forgets the column degrades to the old behaviour. A drop takes the
MIDPOINT of its two neighbours (one row per drag, not 4,500). **The per-stage
cap had to learn the same ORDER BY** or a card dragged low VANISHES instead of
sinking — forty fetched by date, a different forty drawn by hand (#513 wearing
a slice's clothes); the closed slice moved too and keeps round 47's promise by
different means (per-column ranks → the top of every closed column, not all of
one). `place` is the DRAG's and nobody else's: the one-tap button, the ⋯ sheet,
bulk, rules and the cargo trigger all pass nothing and get `topOfColumn` = «it
just arrived», so not one existing behaviour moved; the board's `move()` still
refuses a same-column PRESS and allows a same-column DROP because only the drop
carries a landing place. **A pure re-order writes no audit row and emits no
stage event** — it is the sidebar being collapsed, not a fact about the lead
(#502's empty-diff row, and «entered stage X» must not fire on a card that
entered nothing). The arithmetic is PURE (`crm/board-order.ts`, zero imports)
because the browser does it too: a card that snaps back for Uzbekistan's third
of a second reads as a refused drag, so the board keeps an optimistic
`ordering` map filled with the same midpoint the server is about to compute.
`'renumber'` is the server's alone (`renumberColumn`, one UPDATE per stage) and
covers both «gaps exhausted» and «unplaced cards» — one sentence twice. PHONE:
↑ / ↓ in the ⋯ sheet, disabled at the ends (the touch drag stays refused,
#510). HEIGHT, measured before touching it at 1280×800: the board stopped
**67 px** short of the window on /crm and 69 on /bitimlar, 32 px of which is
the layout's `md:pb-8` and needs `md:-mb-8` (the vertical `-mx-4`) to spend
without the page growing a scrollbar (#354) — `10rem`→`6rem` + `-mb-8` =
**588→652** / 540→604, a whole extra funnel card. `.no-scrollbar` on the column
box only (eight bars arriving and leaving between eight columns); it still
scrolls. Red-proofs ×4 (cap ORDER BY, board ORDER BY, `place` ignored, the
browser's `beforeId` dropped → the desktop e2e drag goes red). 9 unit + 10
integration + e2e m9zm (4 mobile) and m9zm-desktop (2, incl. the geometry).
1383 unit/integration + 152 e2e on a fresh-db CI-order run; screenshots at
1280×800 (board, and a drag in flight with the drop line) and 360×800 (the
sheet's ↑↓, document 360 wide).

Round 97 (this session) — the receive screen's photo, and eleven rounds of a believed excuse
(#669-671, owner: «yuk qabul qilganda rasimni kirgizgandan keyin prixodga
ruxsat chiqmayabti»). `browser-image-compression` runs in a Web Worker and the
worker does not CONTAIN the library — it `importScripts` it from
**cdn.jsdelivr.net at runtime, on every photograph**. So `addPhotos` awaits a
57 KB third-party download before compressing a byte, and until it resolves
there is no thumbnail, no error, and a confirm button that stays grey because
`lotsValid()` wants a photo. Measured here (no route to the public internet):
**12.7 s** to fail, then a silent fall-back — FLAT across photo sizes and
barely moved by a 4× CPU throttle, which is what proved it a wait and not a
computation. In Yiwu/Guangzhou/Kashgar, where every receipt is created,
jsDelivr is not reliably reachable at all. Fix = `libURL` → `public/vendor/`
(byte-identical copy, pinned by `tests/unit/vendored-lib.test.ts`, and the
build's service worker PRECACHES it so it works with no network at all):
**0.5 s, zero foreign requests.** Red-proven by deleting the line and watching
both come back. **THE FOUR «known failing» photo specs were this** — dismissed
since round 57 as «no image service in this container», a sentence invented to
explain a red test and then believed because it was written down; all four pass
now (5 local failures → 1). RULE: an explanation for a failing test that nobody
has re-run against the failure is a guess with a citation. Second half, because
a fixed slow path is still a silent one: `busyLots` is a COUNTER per lot (the
📷 takes several files), the tile goes ⏳ and refuses another, the sticky bar
says «Rasm yuborilmoqda…» INSTEAD of «no photo yet» (both leave the button
grey; only one is the operator's to act on), confirm is disabled while anything
is in flight, and the decrement is in `finally` or a refusal leaves the screen
stuck on «working». Also swept: the built client bundle reaches NO other
foreign host (the OSM basemap is already self-hosted). Three new i18n keys ×4.
No migration. **The 43-agent adversarial sweep this round launched confirmed
the diagnosis independently and made it WORSE** (#672): here the connection is
REFUSED, so the library falls back after 12.7 s and merely gets slow — a
connection that HANGS matches neither of `compressOnWebWorker`'s two exits and
there is no timeout in it, so the promise **never resolves** (proven by holding
the route open). That is what a blocked host in China does, and it also
explains «it worked before»: the service worker's StaleWhileRevalidate bucket
matches `/\.(?:js)$/i`, so a phone that had fetched the script once kept
working from cache, and the deploy that reinstalled the worker took the cache
away. Four more fixed from the same sweep: `ensureBucket` latched on SILENCE
(one storage blip after a deploy → every upload skips the check until the
container restarts; it now latches on an ANSWER, any status); a pg-boss hiccup
500'd an upload already committed to storage AND the database (the operator
re-took the photo → two on the receipt); deleting one photo wrote back a
render-time `photoIds` snapshot and took any photo that landed meanwhile;
and the upload had no deadline at ANY layer — survivable while the screen was
silent, not once it shows ⏳ (120 s + a sentence).

Round 98 (part 1) — **the owner's 8-item list, the six unambiguous ones**
(#683 — my draft minted #664 and the OTHER session's board round took
#664-672 first; renumbered TWICE more on merges as its rounds 98-99 took
#673-682; item 4 was its kanban work, untouched
here;
item 8, the sales analytics page + lost-reason dictionary, is part 2, agreed
«dunyo standartlarida hammasini» + reasons picked from a LIST). (1) The
dark-mode invisible chat input was a PHANTOM CLASS: `input-sm` used in four
places, defined nowhere — browser `field` white under inherited dark-mode
ink. Defined now; `style-cascade.test.ts` grew the vocabulary fence (every
used `input-*`/`btn-*`/`chip-*`/`card*`/`label*`/`num`/`section-title` class
must exist in globals.css or print.css), red-proven, and its dry run
correctly found print.css's own `label-frame`/`label-svg`. (2) The bridge
fold no longer self-opens on `signed_out` — his production has one signed-out
manager, so it stood open EVERY visit; the summary line alone carries the red
alarm. (3) `excludedBookMatches` — an excluded chat whose last-nine matches
an active client's `phones` renders «⚠ mijoz kodi: <code>» in the tray's
decided list. (5) `assignReceiptClient` KEEPS `unclaimedMarking` (was
nulled): the box physically says `GS500MANIKEN-AL`, so the label sheet and
the stock table now print the marking first with the client code small
beneath; safe because unclaimed = `clientId IS NULL` everywhere (grepped,
not assumed). (6) `/api/attachments` sends `Content-Disposition`: inline for
pdf/image/audio/video/plain-text (PDF opens in the tab), attachment for the
rest — html/svg/xml deliberately NEVER inline (stored upload must not become
a script on our origin), pinned by `attachment-disposition.test.ts`.
(7) The map's silence after the VPS move = `.data/basemap/corridor.pmtiles`
is per-server and was never fetched on the new box — owner given
`docker compose --profile basemap run --rm basemap`; truck marker redrawn
32px cab-and-trailer; the corridor gained the BETWEEN towns (Dingxi, Shandan,
Jiayuguan, Xingxingxia, Yanqi, Taldyk pass, Kamchik pass) so the mountain
stretches bend like the road. No migration in part 1 — part 2's lost-reason
dictionary mints **0078** (renumbered from 0076 on merge; 0076/0077 are the
other session's client_notices and batch_customs_cleared).

Round 98 (part 2) — **item 8: /crm/tahlil + the lost-reason dictionary**
(#684, owner: «dunyo standartlarida qanday malumotlar tahlili bolsa hammasini
hohlayman va … yopilish sababini listdan belgilaydigan qilishimiz kerak»).
Migration **0078** (minted as 0076 and renumbered on merge, the TENTH
collision; count must reach **79**): `lost_reasons` (label/sort/
active, unique lower(label)) + `closed_at` on leads AND deals, backfilled
from `updated_at` for already-closed cards (approximation, stated).
`closedAtFor` + `reasonAllowed` live in stage-law beside `stageWrite` (a
unit test pins that the law and the stamp agree about what a decision is);
every stage door stamps: moveLead/moveDeal, both ✏️ forms, convertLead —
only on a real MOVE (a drag inside the won column re-orders, never
re-stamps; a revival clears, like the reason). `crm/analytics.ts`
`salesAnalytics` = one Promise.all of grouped queries, TWO CLOCKS (new by
created_at, won/lost by closed_at); `readPeriod` validates `?dan/gacha` out
of the URL (#514), gacha inclusive. Screen: 7-cell scoreboard, per-day
bars, funnel snapshot (deliberately unperioded), sources/sellers tables
(owner NULL = a real «—» row), lost-reason breakdown, deals block; SubNav +
funnel ⋯ under `crm.manage`. THE DICTIONARY: rows edited on /crm/settings
(SourceForm's shape; deactivate is the only removal), offered by the
kanban's `LostReasonDialog` sheet, StageMover and the bulk bar's select;
moveLead/moveDeal REFUSE an unlisted reason once the list exists
(`lost_reason_not_listed`, in useMoveErrors + i18n ×4) — the stored value
stays TEXT (a rename never rewrites a record), and an EMPTY list keeps free
text everywhere, so day one and every pre-dictionary spec behave exactly as
before (zero e2e changes). Red-proofs ×2 (gate stripped → listed-labels
test red; stamp stripped → 2 red). New `tests/unit/stage-law.test.ts` (8) +
`tests/integration/lost-reasons.integration.test.ts` (8, snapshots/clears/
restores the GLOBAL dictionary per #653, analytics fixtures parked in
March 2020). ~26 i18n keys ×4. FOUND BY THE SCREENSHOT, not by any locator:
`Overlay`'s close-on-navigation effect runs once on MOUNT, so a dialog
conditionally rendered already-open closed itself the frame it appeared —
the dialog is now kept mounted and toggled like every other Overlay caller.
1440 unit/integration + **154 e2e all green** on a fresh gsr_ci in CI's
order (vitest, then Playwright without re-seeding); screenshots at 360
(tahlil, settings panel, the dialog over the funnel) and 1280.

Round 99 — **tahlil filtrlari** (#685, owner: «filterlarni maximalna qoyish
mumkun bolgan narsalarga qoyib ber, source sotuvchi va boshqalar»).
Designed, then judged by a THREE-LENS adversarial workflow BEFORE any code
— two blockers absorbed. /crm/tahlil filters: manba + sotuvchi (both with
'none' = the «—» cohort) + narx/kub/kg ranges, ONE GET form (period row
visible, the rest in a badge-counted fold that self-opens when active),
chips row echoing active filters (each chip removes its own; clear keeps
the period), preset/clear/chip/row links ALL via `hrefWith` over
validated-then-reserialized values. `readAnalyticsFilters` in analytics.ts
(#514: hodim/manba = uuid|'none'|dropped — a garbage hodim was a 22P02
500); `AnalyticsFilters` is structurally unable to carry createdFrom/To
(the board's dan/gacha = a created_at range; HERE the period on two
clocks). `leadFilterConds` owner branch is STRICT eq/isNull — deliberately
NOT leadBoardWhere's «mine OR unclaimed» (attribution vs work routing;
comment states it, red-proven by swapping the or() in). Deals: filters AND
onto the OR fragment which now wears its OWN parens — drizzle and() embeds
members verbatim, so the bare fragment rendered `(filter AND open) OR
closed` and the WON cells escaped; the first red-proof asserted the open
cell and stayed GREEN — printing the generated SQL found the truth, and
the test now pins the won cell (#166: a red proof that will not go red is
evidence about the fixture). Under a source filter the deals block hides
with a sentence (a deal has no source; unfiltered numbers read as
filtered). Pickers render HISTORY: listSources(true) + sellers = active
options ∪ data owners (#171 — a value the form cannot render is deleted on
the next submit); source/seller table rows are themselves filter links,
active row highlighted. Swept while in the area, live on the boards since
round 71: date() was regex-only — ?dan=2026-02-30 was a ::date 500 on
/crm and /bitimlar, and in readPeriod V8 ROLLS it to March 2nd (a silently
shifted period, worse than the crash); both round-trip now. Both boards'
hodim gained the uuid format check. Refused with reasons: lost-reason and
stage filters (five of seven cells zero by construction / contradicts the
two-clock design). 10 new unit + 5 integration (fixtures in April 2020 —
March is the lost-reasons file's); red-proofs ×2. No migration.

Round 100 part 1 — the owner's 14-item list, the eight no-question fixes
(#686-691; the list came with his instruction to CONSULT on trade-offs first —
the consultation went out, his answers came back, part 2 holds the agreed
designs). (11) **The board tick never drew**: round 59's `SelectBox` called
`preventDefault` on the checkbox's click, which cancels the browser's
ACTIVATION behaviour — React stored the id, the browser reverted the pixel, and
every count-based assertion stayed green for a year; `stopPropagation` stays
(the card is an anchor), default is the control's, m9zc now asserts
`toBeChecked()` — the only oracle that looks at the pixel (#686). (8) One rule
for whose-cargo cells — `labels/code-identity.ts`, marking big / client code
small — consumed by plan view, plan editor, loading, unload, batch card AND
stock (#687); the pick-search matches both compositions. (6) `BoxIssued`
carries `lots` in the ArrivedLot wire shape (share-of-lot in-tx, one grouped
query) so the client's «yuk berildi» names goods·kg·m³ like the arrival does;
`Array.isArray` keeps years of old events rendering as they did (#688).
(2) `receiptContents()` — ONE grouped query behind the deal card's picker AND
its linked rows. (12) `conversationForLead` + a read-only `leadId` branch on
`TelegramThread`: a lead born from a chat finally shows it; own-account fence
verbatim, used only when no client resolves or a converted lead's bubbles
render twice (#689). (4) History prints NAMES behind recorded ids
(`AUDIT_FIELD_REFS` + `resolveAuditRefs`, uuid-shaped only over a mixed
vocabulary, miss prints raw, id in the tooltip; the new fence found `dealId`
unlabelled on its dry run) (#690). (14) `/admin/clients` pages the RENDER at
120 over a full fetch — SQL OFFSET refused, the in-memory sort would order
each page separately (round 68); `CLIENT_LIST_CAP` deleted, screen and XLSX
finally cover the same set (#691). (9c) The map's warehouse popup links
`/stock?wh=<id>` — `?warehouse=<code>` was silently ignored. No migration.
Red-proofs ×5 by string edit; item 7 (quick-batch error, digest #2832070603)
awaits his server log; item 10 answered in chat (kelganlar is a LEDGER — the
replay fence and the daily caps read it; the screen may get paging later).

Round 100 part 2 — the owner's approved designs (#692-697; his answers 1A /
3-yop / 5A / 9A+9B / 13A). Designed, scouted by five parallel readers, then
judged by a 19-agent adversarial workflow BEFORE any code — **14 confirmed
findings, several of them blockers, every one absorbed.** (3) The deal-card
charge door DELETED (form+action+panel+4 i18n keys); the review's find: the
fallback ledger picker was open-stages-only while cargo triggers auto-win a
deal at handover, so a day-after charge would silently lose its deal —
`ledgerDealsForClient` (open ∪ closed<60d ∪ live deferral) now feeds
/finance/<client>. (1A) clientFeed's cargo branch gains a LATERAL over
receipt_lots (goods ru-preferred · kg · m³ in META — the union is positional
past branch one); notes carry authorId and the reader's OWN notes sit right
(`own ? 'ml-auto bg-brand-50' : TONE[kind]` — REPLACING the tone: two bg
utilities resolve by stylesheet order and warn/10 compiles later, the
appended version was right-aligned but warn-tinted with dead brand CSS);
cargo test mints its OWN client (the shared fixture's exact kind-sequences
were the review's first blocker). (5A) `transitTrucks` in inventory/service:
live-pointer membership, in_transit ONLY («arrived» through the live pointer
shrinks to Σ0 during unload — #440 refused a second time), two-ends scope +
either-end wh filter, SQL-coalesced sums Number()ed, cap 20, zero-box rows
dropped; strip renders between Σ and the table, outside Σ/sort/views/XLSX.
(9a) `snapToRoute` (0.15°, farther = a real detour stays raw) wired into
truck.ts's live branch; `chordDeg` = cos(lat)-weighted pacing IN RADIANS
(the unit test asserts the weight itself — cos40°≈0.766, a radians slip goes
negative); map self-refreshes (AutoRefresh 60s + Leaflet overlays in ONE
LayerGroup so the basemap and zoom stay put); Tianzhu+Artux joined the
spine — Artux pinned at 0.1° (chord passes 0.225° away, red-provable),
Tianzhu deliberately UNPINNED (0.055° from the chord it divides — no honest
threshold sees it; #166 applies to mountain towns). (9b) Migration **0079**
`warehouses.lat/lon` (count must reach **80**): db wins, WAREHOUSE_POINTS
fallback; `coordField` decides emptiness BEFORE coercion (`z.coerce.number('')`
is 0 and 0°N0°E is a real place — the review's Atlantic-warehouse blocker);
form inputs on the capacityM3 template. (13A) `startMenuFor` + merged
`bothKeyboard` (reply keyboards are exclusive); `isCabinetText` (derived from
allLabelVariants — the labels ARE the router #264) lets cabinet buttons
through the staff catch-all BEFORE the «Bajarildi» capture; the three
keyboard-naming replies (lang switch, calc-save, staff-link) now ask
`replyKeyboardFor(chatId)` — the review traced the merged keyboard dying on
the first ordinary press; the /start deep link goes through `linkStaffChat`
(raw UPDATE skipped the holder check; unique-violation vanished into
bot.catch as silence), own-chat re-link stays a re-link. Red-proofs ×7 by
string edit (incl. one that WOULD NOT go red and was rewritten). New tests:
coord-field ×4, tracking-snap ×4, bot-both-modes ×7 (3 source-shape),
transit-strip ×3, feed 1A ×2, staff-bot own-relink, route-shape Artux.
NOT verifiable here: the bot halves against real Telegram (no network) —
watch the first /start of a both-chat in docker logs.

Round 98 (this session) — the customer's two messages, both about Telegram
(#673-678, owner: «har br karobka uchun habar jonatyabti» and «telegram appda
u yuk qaysi etapdaligini korsin … ui uc ham juda tushunarli bolishi kerak»).
(1) **One arrival message per client per TRUCK.** `ingestUnloadScans` walks the
phone's queue one input per TRANSACTION (deliberately — that is what makes the
offline queue replayable) and the client's copy rode `ReadyForPickup` inside
it: one carton = one message, and «accept the rest» feeds one input per short
code, so one press on a 200-box truck was 200. His CHINESE arrival was right
and is the control group (#476) — one per RECEIPT, with the goods. Migration
**0076** `client_notices`: the first landed box CLAIMS the right to speak
(`ON CONFLICT DO NOTHING` on (client, kind, ref), inside the movement's own
transaction — round 83's rule), and the TOTALS are read minutes later when the
truck has been scanned. A row and not a timer, or a deploy in that window loses
the message; 20 min is a CEILING and `finishUnload` releases early. kg/m³ are a
SHARE of the lot; membership through `box_movements` (#440 — the live pointer
red-proves three tests red). The truck is never named: a batch code is the
company's throughput and 20 other customers' dates. `BoxIssued` was the last
sentence on this path hardcoded in Uzbek — now the client dictionary.
(2) **The cabinet timeline**, his nine rungs, DERIVED from
`warehouses.country` + `warehouses.type` + `boxes.status` + the batch's two
ends and the operator's pin (`client-cabinet/stages.ts`) — nothing hunts a
warehouse by name, so a second hub just works. **The ETA needed no
new table** — `tracking/map-data.ts` has held his own per-route hours since the
map shipped (YW→KA 144-168 h, «border 1-3 days», Osh→TAS 36-48) and
`engine.ts` already anchors them to the checkpoint pin; only the map ever asked.
`tracking/eta.ts` is now the ONE assembler (#513) and `truckFor` reads it too.
A date only on a moving rung, only with a route, always a range, always with
its DESTINATION in the sentence, and nothing once the schedule is spent. Raw
box statuses left both surfaces (bot text + Mini App now share one ladder) and
`📍 YW` became `📍 Yiwu`. FOUND BY LOOKING, not by a test (#678): `Intl` prints
a short month in Uzbek as «M08 14» — Chromium ships no Uzbek month names, and
Uzbek is what most of his customers read; the estimate is numeric `dd.MM` now.
Red-proofs ×6. Screenshots at 360×800 in uz and ru, document 360 wide.
(2b, his answer «ha rastamojka tugadi tugmasini qo'sh», #679): «ozbga kirdi»
and «rastamojka» were ONE rung — nothing stamps a cleared declaration and a
stage that advances only when a human remembers is a stage that lies — so the
cost was STATED and he took the trade. Migration **0077**
`batches.customs_cleared_at`, tap on the batch card's customs panel, gate
`ved.docs`, toggles, ✅ on the collapsed FACE (round 43's own lesson, same
panel). A COLUMN and not a fourth `tracking_checkpoint` key: those three are
POSITIONS and re-anchor the map's clock through `CHECKPOINT_SEGMENTS`.
NULL = «nobody has said», so every truck that departed before the deploy keeps
one rung. The stamp splits all THREE in-Uzbekistan branches at once. The action
calls `authorize` so no integration test can press it — four halves pinned in
`customs-cleared-wire.test.ts` (#531's third outing), browser half in m9y which
puts the stamp back (#183). Red-proofs ×2 more. 1456 unit/integration;
152/154 e2e (m9z-nav-progress is the known local red; m9r-dock flaked in the
full run and passes alone).

**Ads → CRM lead intake: DESIGNED and REVIEWED, not yet built.** Three lenses

**Ads → CRM lead intake — SHIPPED in round 83 below; this is the review that
shaped it, kept because every item on it became a rule.** Three lenses
(abuse / regression / product-fit) produced a build plan that kills most of the
v1: the join rule must match on PHONE only (the name branch lets a stranger
write into a real customer's card), every public answer must be ONE constant
string (created/joined/dropped differ = an enumeration oracle over the client
book), both Meta handlers must **404 when unconfigured** (`undefined ===
undefined` fails OPEN), the HMAC must read `await request.text()` (re-serialised
JSON never matches) and never let `timingSafeEqual` throw on a short header,
`createLead` needs a `system` branch (it throws without an actor and
`leads.created_by` is NOT NULL), `addActivity` does NOT touch `updated_at` so a
joined lead would not rise on the board, `followUps` has no `isNull(ownerId)`
branch so an unowned inbound lead sits on nobody's /bugun, the rota belongs on
a `roles.inbound_rota` column rather than `salesManagerOptions()` (which
re-adds deactivated people), and `lead_sources` needs a stable `key` column
because find-or-create by NAME splits `funnelReport` on the first rename.
Owner's answers on record: Instagram IS a business account linked to the
Facebook page; ads run by HIM and by an AGENCY; leads assigned round-robin to
everyone.

Round 83 — **the event-drain lock and reklamadan lead** (#599-604, owner:
«keyingi raundni boshla, 1 va 2 ni ham qil»).

**(1) The drain has a lock.** #594's fix, made: `claimNextEvent()` stamps
`processed_at` inside a `SELECT … FOR UPDATE SKIP LOCKED`, so two overlapping
drains split the work instead of both acting — the per-minute sweep against
the kick every CRM action fires. Red-proof: **1584 recipient rows vs 792
distinct** without it, equal with it. TWO false red proofs first: `InternalNote`
has no recipients so nothing was countable (#494's lesson, third time), and
comparing each event to the FIRST event's count is satisfied by uniform
doubling — the assertion that works is `count(*)` vs `count(DISTINCT …)`.
Trade stated: claim-before-work loses an event if the process dies mid-batch;
marking-after duplicated it every race, and the race is the common case.

**(2) Reklamadan lead — THREE doors, one landing.** Migration **0066**:
`lead_intakes` (channel/external_id/source_key/ref/phone/name/outcome/reason +
UNIQUE (channel, external_id) — Meta re-delivers until it gets a 200),
`lead_sources.key`, `roles.inbound_rota`, `leads.inbound_at`, and
`leads.created_by` + `crm_activities.created_by` DROP NOT NULL (an advert has
no author). `wms/crm/inbound.ts` `landInboundLead` is the ONE landing:
client-book first → the one open lead on that phone within 30 days (joined,
owner untouched) → a new lead; lost leads never joined onto; **phone only,
never name** (`similarLeads`' name branch is right for a person deciding and
catastrophic for a machine). Caps 3/phone/day + 200/source/day, counted over
the ARRIVALS ledger including the dropped ones. **One constant answer** for
every outcome — created/joined/client/capped read identically to the sender —
while INPUT complaints stay specific.
- **Door B `/ariza`** (public group, no session, uz+ru side by side like
  `/driver`): works the minute it deploys, `?manba=` validated against
  `INBOUND_SOURCE_KEYS`, utm kept in `ref`.
- **Door A `/api/leads/meta`**: `metaConfig()` null unless ALL THREE secrets →
  route **404s** (`undefined === undefined` fails open); HMAC over
  `await request.text()` (re-serialised JSON never matches); `timingSafeEqual`
  length-checked first (it THROWS, and a 500 is «send it again» to Meta);
  webhook only ENQUEUES (`JOB_META_LEAD`), the worker reads Graph and gives up
  on a permanent error instead of retrying for ever. Source recorded as `meta`,
  not guessed — the payload does not name the surface (`ad_id` kept in `ref`).
- **Door C bot** `?start=ad_<key>`: `telegram/ad-intake.ts` (30-min in-memory
  visit) → the cabinet's own contact handler lands a stranger and clears the
  visit; an existing client still gets the cabinet.
- **Rota**: `roles.inbound_rota` checkbox on /admin/roles (NO own-role guard —
  unlike `warehouseScoped` it only ever gives its holder more work); fewest
  inbound leads wins, `NULLS FIRST`. **Ships OFF**, so day one every advert
  lead is unowned — hence `followUps` gained `isNull(ownerId)` (round 74's
  «mine OR unclaimed», now on the call list; the CLIENT half deliberately did
  not widen). Every inbound lead is booked for TODAY.
- **`/crm/kelganlar`** (gate `crm.manage`) = the arrivals ledger, in the ⋯ menu
  and the SubNav. Built as a 6-column table and REBUILT as a list: at 360 px
  the phone showed three columns and «what became of it» was off the right
  edge.
- **The timing filter was built and TAKEN OUT** (#599): at 3 s the e2e's own
  submission was eaten and answered «qabul qilindi» with nothing written. A
  junk lead is visible and one tap from lost; a paid enquiry dropped in silence
  is invisible for ever, and a real robot adds a delay in one line.
- **THE DEFECT the browser found** (#600): `clientFeed`'s note branch
  INNER-joined the author, and 0066 made that column nullable — so the advert's
  message vanished from the lenta while ten integration tests, all asking the
  DATABASE, stayed green. **Making a column nullable is a change to every
  reader that joins on it.** Swept: nothing else needs it.
- Two existing tests changed with reasons recorded: `role-home`'s «a stranger
  sees zero» is false by design now (baseline + owned-lead-does-not-move +
  unclaimed-lead-does), and `deal-auto-stage`'s cleanup was leaving **three
  generations of trigger stages** behind when its events delete lost an FK race
  — now one transaction inside a try, because **nothing that can race may stand
  in front of the CONFIGURATION cleanup** (#183).
Setup guide for the owner: **`docs/ADS.md`**. 1173 unit/integration green;
139/143 e2e (the four known photo-path specs; m9z-nav-progress is the
pre-existing local failure recorded in round 78).

Round 84 — the owner's five answers, taken in his order (#605-608).

**Demo data left the production seed entirely** (his report: «productionga
chiqazganimda seed bilan birga ko'chirib qo'yyabti warehouse users va boshqa
hamma demo datalarni»). It sat in `seed.ts` behind `if (seedDemo)`, and
`seed.ts` is what the compose `migrate` service runs on EVERY deploy; the flag
read «the users table is empty», which is true of a real installation exactly
once — the day it is created, which is the day he deployed. Warehouses, the
eleven published-password accounts, the example clients, the §6.9 FX example
and the canonical GS777 receipt are now `scripts/seed-demo.ts`, run only by CI
and the local suite (`pnpm db:seed:demo`); `seed.ts` no longer CONTAINS the
code, so there is no condition left to get wrong. `seed-demo.ts` keeps its own
guard (refuses a database holding any account that is not one of its own;
`SEED_DEMO=1` overrides). The tripwire went from «is the flag wired up» to
reading `seed.ts` as TEXT and refusing the demo password, the demo phones, the
demo warehouse names and the flag itself — red-proven by putting one demo
warehouse back. Verified on a throwaway db: `db:seed` alone leaves 0 users /
0 warehouses / 0 clients / 0 receipts with every reference table filled.
**Consequence caught and fixed in the same round:** that took the only way IN
with it — a fresh install had every role and nobody to sign in as, while
`ops/bootstrap.sh` still printed the demo login. `pnpm create-admin +998… "Ism"`
mints one super_admin and prints a GENERATED password once (an argument lands
in the shell history; a default is a published password in a hat), and refuses
once any account exists.

**The hisoblash CLOCK closed; the bot's 🧮 stayed and got its missing half.**
He first said «hisoblatish degan hamma narsani yop» and then narrowed it: the
bot intake stays, the lead must belong to whoever sent it, and the card must
land on the hisoblatish stage. The clock had had no door since round 46 —
nothing could open a request, so the 5-minute sweep ran over rows nobody could
create and the VED home counted a permanent zero. `calc/service.ts`,
`actions.ts`, `jobs.ts`, both clock-stop hooks, the mute entry and
`calc.integration.test.ts` are deleted; the `calc_requests` TABLE stays (real
rows from before round 46, and a table is never dropped in the release that
stops writing it). VED's hero is now the paperwork queue; `/bugun` left
`flow.hrefs` with its row or the day screen would have vanished from that home.
Of his two asks one was ALREADY true — `landIntake` has always created the lead
under the sender. The stage was not: `crm_calc_stage` / `deal_calc_stage` are
settings with a picker on both funnel-settings screens (not a name the code
hunts for — the funnel is his to rename, `lead_sources`' lesson), empty is the
default and means «do not move», and the move is FORWARD only by sort order
(#392's rule) through `moveLead`/`moveDeal` so audit, stage event and automation
rules all fire. Red-proofs ×2. The settings tripwire caught the two new keys
needing a description in all four bundles.

**One-off scripts go through `migrate`, never `app`** — his
`docker compose run --rm app pnpm demo-users --disable` failed with
`Cannot find module '/app/pnpm'`, because the runner image is the stripped
standalone build with no pnpm, no tsx and no source, so node's entrypoint took
«pnpm» for a filename. DEPLOY.md now says so with the working lines.

**MIGRATION NUMBER COLLISION, the first one** (#605): the other session's
Telegram round and this one both minted **0065**, with the same journal `when`.
Theirs was merged first, so mine renumbered to **0066** — and the local ledger
had to be repaired by hand (drizzle applies anything whose `when` exceeds the
last applied `created_at`, so a rename alone would have re-run mine and skipped
theirs). Rolled my DDL back locally, re-ran both in journal order, 68 rows.
RULE: **before minting a migration, `git fetch origin main` and read the tail of
`_journal.json`** — the DECISIONS numbers have collided four times and now the
migrations have too.

Round 85 — **the off-site backup gets an S3 destination** (#609, owner:
«google drive emas boshqa joy yo'qmi buni zahira olgani» → «1 sen tavsiya
berganingdek» = Contabo Object Storage). `backup/s3.ts`: all four values or
null (a half-configured destination must read as «not configured», not as a
silent failure), `forcePathStyle` mandatory, upload then HEAD to verify the
stored size, paged listing, prune only after a verified upload, `keep <= 0`
refuses to delete anything. S3 WINS when both destinations are configured —
not a fallback chain, because falling through means a night's backup landing
where nobody looks. **THE FIND, from building a stand-in bucket rather than
assuming:** since ~3.729 the AWS SDK sends a stream body as `aws-chunked` with
a trailing CRC32 — no `Content-Length`, 4140 bytes on the wire for 4096 of
dump — which Contabo and other clones REFUSE. `requestChecksumCalculation:
'WHEN_REQUIRED'` fixes it; red-proven by removing the line (3 tests red).
Round 9's Drive path never made one real request, which is why its seven-day
token was learned late. `docs/BACKUP.md` rewritten S3-first, `.env.example`
gained the four keys. 1187 unit/integration green.

Round 86 — **automation rules at full strength** (#610-615, owner: «shuni
maksimalna kuchli funksional qilib ber ozing aytgandek» = the three things
phase 7 deferred). Migration **0067**, all additive: `conditions jsonb`
DEFAULT `[]` (so every rule written before this keeps its meaning),
`stale_days`, two new trigger kinds in the CHECK, and `automation_fires`.
**TIME TRIGGERS** — `lead_stale`/`deal_stale` sweep on a clock, because a
forgotten card produces no event and no event-built trigger could ever reach
it. «Sitting still» is `updated_at` older than N days, deliberately NOT
«entered the stage N days ago» (that needs `audit_log` per card, and the
honest question is «how long since anybody did ANYTHING»). ONE reminder per
SILENCE: `automation_fires` has a unique index on (rule, entity) and the sweep
claims BEFORE it acts, but the claim is an UPSERT re-won when
`fired_at < updated_at` — **which is why no hook anywhere clears anything**,
the record's own timestamp is the fact and every write path already moves it.
Sweep is `20 4-14 * * *` = the Tashkent office day in UTC (a rule can send
Telegram; 04:00 is worse than 09:00), capped `STALE_PER_SWEEP` 200, and there
is deliberately **no prune** — deleting a fire row RE-ARMS its rule.
**CONDITIONS** — `CONDITION_FIELDS` is a curated per-board list and that is
the whole safety (an open field name reads whatever the row carries);
an unknown field is FALSE not skipped, `gt`/`lt` refuse a non-number on either
side, a field the board lacks is ABSENT (absence = «does not apply», null =
«empty»), and a condition on a warehouse-event rule is refused AT THE SAVE.
**PLACEHOLDERS** — `{ism}{kod}{narx}{kub}{kg}{etap}`, the canned-replies
vocabulary extended rather than a second one; unknown left alone, empty value
blanks itself, numbers printed as a person writes them. Both triggers meet in
ONE `applyRuleAction` (the stale path passes `actorId: null` — nobody causes a
silence, and the form hides «whoever did it» for a time trigger);
`ruleNeedsRecord` means the extra query is paid only by rules that filter or
name somebody (#432). **#171's FIFTH appearance and the first where the damage
is silent**: the three condition lists post in parallel and zip by position, so
the valueless row's box is HIDDEN, never `disabled` — red-proven by swapping
one word and reading the rule back as «Сумма больше » with the 500 gone; the
e2e fixture puts the valueless condition FIRST on purpose, because last it
falls off the end where nothing notices. Also found only at 360 px: two selects
side by side clipped «Источни…» then «рав…» → one control per line (#421), and
a greyed value box read as an ordinary empty one → gone rather than dimmed.
Red-proofs ×5 (insert-only claim, no claim at all → 3 red, conditions
unapplied, placeholders unfilled, `hidden`→`disabled`). New: 20 unit + 6
integration + e2e m9v-automation-stale. i18n ×4 (trigger kinds, days, the six
condition operators, seven field names, hints) — the placeholder hint passes
its braces as a runtime VALUE, which sidesteps #520's ICU escape entirely.
1217 unit/integration + 141 e2e on a fresh db in CI's order.

Round 86b — **reklama: hamma platforma** (#620-623 — renumbered on merge,
the other session's round 87 took #616-619 the same day; owner: «reklama ozimizni
qolimizda … tiktok hamma platformalarda berishimiz mumkun … hammasi ozimizni
qolimizda instagram web sayt tiktok youtube hammasi»). Migration **0068**
(`lead_sources.webhook_secret`, the `lead_intakes.channel` CHECK widened to
`webhook`). **THE ANSWER IS MOSTLY NOT CODE:** `/ariza?manba=tiktok` has
worked since round 83 and needs no account, approval or key — it covers
TikTok, YouTube, a website, an Instagram bio, a printed QR. What was missing
was the ADDRESS, so `/crm/kelganlar` grew a directory printing every source's
form link, bot deep link and webhook, each in a `readOnly` input that selects
itself on focus (he pastes these into Google's settings on a phone). Bot name
from the existing cached `getBotUsername()`, not a new env var. **ONE endpoint
for the platforms that post to a URL** — `POST /api/leads/in/<source>`, a
generated secret PER SOURCE, two readers (Google's `user_column_data`, which
is also how a YouTube lead form arrives; and plain `{name,phone,note}` for a
connector or a website). The key is accepted from the BODY as well as a header
because Google's lead form has no way to set one. Meta's rules inherited whole:
404 when the source has no secret and 404 (not 403) on a bad key, never throw
(every platform reads a 500 as «send it again»), one constant answer for every
outcome (#600). **THE LEAK CAUGHT BEFORE SHIPPING:** `ref` stores the sender's
body verbatim and Google puts `google_key` IN it — `refWithoutSecret` drops
key/secret/token case-insensitively, red-proven, then proven over real HTTP.
**Instagram vs Facebook split** was one field: the lead object carries
`platform`, so `fields=…,platform` does what round 83 said needed a second
Graph call; absent stays `meta`. **`funnelReport`'s per-source half had NO
consumer** — computed since the CRM shipped, rendered nowhere, so «which
advert pays» was unanswerable rather than under-answered. Now a block on the
arrivals screen: arrivals (incl. dropped) beside won money (`sum(quoted_amount)`
over WON leads only — a quote on an open lead is a hope, on a lost one a price
somebody refused). Red-proofs ×3 (retired-source door, secret in `ref`,
`timingSafeEqual` length check). 14 unit + 6 integration; `docs/ADS.md` gained
sections 4-6. TEST LESSON: a red proof whose assertion throws before the test's
own restore line leaves CONFIGURATION behind (it deactivated `tiktok` in the
local db) — the restore belongs in `afterAll` (#183, #523's shape). PROBE
LESSON: `psql -tAc` on `UPDATE … RETURNING` prints the command tag too, so the
first curl carried a newline in a header and answered 400. Left as a note, not
fixed: deleting a lead orphans its `crm_activities` (loose `entity_id`, no FK
— #285's shape); the app never hard-deletes a lead, only tests do.
1237 unit/integration + 141 e2e alone; **1244 + 142 merged with round 87**,
both on a fresh db in CI's order.

**Agreed next (owner, 2026-08-01):** the SPEED round — SHIPPED in round 45
above (and continued in round 68 with the phone-side numbers it lacked).

**Agreed next (owner, 2026-07-27):** photos to Drive — ~1–1.5 GB in MinIO,
nothing of it backed up, needs an incremental sync (a full nightly copy fills a
free 15 GB Drive in ten days). **ON HOLD by the owner (2026-07-28: «tohtab
tur»).** His agreed order after that: (5) «mukammal» — phases 4 and 6
SHIPPED (round 16), deal open items SHIPPED (round 17), phase 7 SHIPPED
(round 18), phase 8 SHIPPED (round 19) — **the «mukammal» list is
COMPLETE**. Telegram/CRM queue CLEARED in round 22 (media backfill,
edited messages, excluded-chat purge, listConversations index); left:
Siroj's account (self-served via /suhbatlar/ulash — owner tells him when).

Still queued from the audit: `scripts/import-clients.ts --update` overwriting
corrected data (do NOT run it — blocked on the 17 seller logins).

All numbered phases are shipped (**8** custom entities in round 19 —
deferred inside it: lookup fields at custom entities, Telegram deep links,
per-record chat; **7** automation rules in round 18 — deferred inside it:
time triggers, rule conditions, {placeholders} in texts). Explicitly cut:
formula fields, a visual node editor, an in-app chat, a separate projects
module, an external web form builder. The deal open items (damage discount
form, profit per deal, 50-goods spreadsheet + AI TNVED grouping) shipped in
round 17.

## Owner's outstanding chores

**DONE 2026-08-10:** the VPS move and the deploy — both were the top two on
this list for months, and the whole gap closed in one evening.

**Security, do first — three secrets reached the chat and must be treated as
burned:** the **Telegram bot token** (@BotFather → `/revoke`, new token into
the server `.env`, then `docker compose up -d app`), the **GitHub PAT** he
pasted while cloning (already replaced once during the move; delete the old
one at github.com/settings/tokens if it is still listed), and
`ANTHROPIC_API_KEY`. The GitHub token is stripped from the new server's git
remote already. **The AI round (0079) gives the key a second job**: mint a
NEW key at console.anthropic.com, put it in the server `.env`, and both the
AI assistant and the goods-import/hisoblatish features come alive — until
then every one of them says «sozlanmagan» honestly.

**Then, in order of what it costs him to skip:**

1. **Photos onto a second disk** (`docs/DEPLOY.md`, last section). Round 74
   measured it: the database grows ~0.5 GB a year, photos and call recordings
   tens of GB. They share one disk today, and a full disk stops postgres AND
   kills the backup in the same minute. Do it **before handing out the calls
   APK**, which is what makes recordings arrive in volume.
2. **Switch on the off-site backup** — S3/Contabo Object Storage, four keys in
   `.env`, `docs/BACKUP.md`. Until then the ONLY off-box copy of the business
   is the `gsr2.dump` on his laptop from the move.
3. **`APP_URL=https://gsrwms.uz`** in the server `.env` if it is not there —
   the Mini App button is not offered on anything but public HTTPS (#275).
   Asked in chat, never confirmed.
4. **DONE 2026-08-11: the inbound rota is ON** (he ticked the role checkbox
   in production the day Meta went live). After round 96 deploys, membership
   moves to **Boshqaruv → Arizalar taqsimoti** — migration 0073 carries his
   ticked people across, and the admin should untick THEMSELF there («boyagi
   lead bir admin va sotuvchi roliga tushdi»).
5. **Release both APKs** — driver v1.3 and the first GSR Qo'ng'iroqlar build
   (Actions → its workflow → artifact → its Admin page). The driver fleet is
   still on 1.2 and dies after ~2 h (round 55 fixed it; the fix is unreleased).
6. **Old server: keep for a week, `app` stopped, then take a final dump before
   deleting it.**
7. **DONE 2026-08-11: Instagram/Facebook Lead Ads are LIVE** — page
   subscribed, app published, permanent token. Left in Meta when convenient:
   delete the junk `user`-object webhook subscription and the
   «Greenleaffamily» page's subscription (harmless). The other platforms
   (Google Ads? TikTok? a website form?) still await his answers —
   `/ariza?manba=…` works today with nobody's permission.

**Long-standing, unblocked by the move:** create logins for the 17 sellers,
then re-run `pnpm import-clients --apply --update` · 3 rejected rows · ~19
nameless clients · 2 truncated phones (GS161, GS252) · opening balances ·
confirm person groupings · say which printer model he has.

Deferred access work, still blocked on those logins: scoping clients to their
sales manager (without the logins it hides nearly every client from sales) ·
lead-mutation ownership. (Warehouse scoping as a roles column SHIPPED in round
23; attachment enforce flip SHIPPED in round 30 — `unmapped` stays log-only by
design.)

## How to work here

- Read the surrounding code and match it: comment density, naming, idiom. The
  comments in this codebase say **why**, not what.
- A test that restates the code proves nothing. Extract the predicate and call
  the real function (#166). A test for a fix must be shown to FAIL without it.
- The system is live. Prefer a migration that adds over one that rewrites, and
  never delete a column that holds data in the same release that stops using it.
- Finish the verification loop before saying it works, and say plainly what you
  did not do.
