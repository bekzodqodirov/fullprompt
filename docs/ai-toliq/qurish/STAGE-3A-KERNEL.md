# Stage 3a — the kernel as built (for the builders of P1-P6)

K1-K8 of `STAGE-3A.md` §4.0. Read this instead of re-reading the kernel; the file headers say why.
**As shipped nothing changes**: `agent_routing = 'pair'`, or 0165 not there = stage 1b, word for word.

## The rules every package keeps
- `agentInboxReady()` on the pool BEFORE any transaction, `agentInboxReadyOn(tx)` inside one. Tests: `__pretendAgentInboxBehind()`, `__forgetAgentInboxReady()` (config.ts).
- Lock order: layer → live draft → cases by id → the case's routes → outbox.
- `agent_case_routes` is written by `routes.ts` alone; places close wherever `cases.ts` moves a case off `open` — do not close them yourself.
- No name, user id or role key: people come from designations.

## agent/routing.ts — who is asked (pure `routePlan`, readers beside it)
```ts
routeFacts(q: RouteQuestion, now): Promise<RouteFacts>      // POOL, before the tx
  RouteQuestion {…, complaint, colleagueUserId}   // `complaint`: the topic label said so, or the burst did
routePlan(f): RoutePlan
  | {kind:'pair', caseKind:'question'|'complaint', topic, allSkipped}   // 1b's case: no route rows
  | {kind:'routes', topic, step, first: NewRoute[], rota: string[]|null, climbTo: string[]}
  | {kind:'refused', reason:'identity', words: IDENTITY_WORDS}          // the tool's answer to the model
nextCaseAssigneeInTx(tx, pool): Promise<string|null>        // rota != null → exactly ONE of `first`
peopleFor(f), notifyAfterFor(userId, f), peopleOf(rows, readyAt?), topicPeople(topic, readyAt?)
ROUTE_LABELS, topicOfLabel(label): AgentTopic               // the ask_owner tool's closed list
```
Order: off → complaint → a question about a PRICE is `supervisor` (`asksPrice`; «pulim tushdimi» stays the cashiers') → the colleague's customer (money, head) → proof (`proof: 'cargo'` OR the question's own words, `asksOwnState`) → people. «Already asked» is `openCase`'s dedupe key, not the plan's. `climbTo` is informative: the climb reads the pair afresh.

## agent/routes.ts — the ONE writer (handle last)
```ts
openRoutes(caseId, NewRoute[] {userId, step:'first'|'climb'|'seller', notifyAfter}, tx): string[]  // added; one place per person for life
dueRoutes(now, limit, h, caseId?)   claimRoute(routeId, now, tx)   unclaimRoute(routeId, claimedAt, h)
setRouteNotification(routeId, notificationId, h)   setRouteTask(routeId, taskId, h)
climbRoutes(caseId, userIds, now, tx, {called})     // called:false = placed, his phone still to ring
closeColleagueRoutes(caseIds, now, tx)   closeRoute(routeId, now, tx)
routeHoldersOf(caseId, h)   answeredByColleague(caseId, by, pair, h)   caseRoutedSql   // «this case has places»
releaseRoute(caseId, userId, now, tx): boolean     // «menga tegishli emas»
openRouteOf(caseId, userId, h)   openRoutesOf(caseId, h)   openRouteCounts(userIds, h): Map
closeRoutes / reopenRoutes                         // cases.ts only
```

## agent/case-sight.ts, agent/inbox.ts — what is shown
```ts
caseTextFor({question, lines:[{text, from:'customer'|'us'}]}, {sight}, role:'pair'|'seller'|'colleague'): CaseText
readsCaseMoney(sight, role)   MASKED_SUM = '(summa)'
inboxFor(viewer: WebViewer, {kind?}, now?): InboxRow[]   inboxCounts(viewer, now?): InboxCounts (+ mine)
INBOX_KINDS = savol | ruxsat | shikoyat | tekshiruv | signal;  inboxKindOf, buttonsFor, INBOX_CAP 30, SIGNAL_SHOWN_MS 7 d
```
`openCase` refuses a figure in the question (`question_money`); the mask is the second lock.

## Buttons and jobs
- `aq:<op>:<id>[:<8 hex>]` (staff-bot.ts `INBOX_OPS`, kind `agent_inbox`, repeat rule `'cas'`) → `agent/inbox-door.ts` `inboxPress(userId, op, id, digest?, now?)` → `HANDLERS[op]: (userId, id, digest, now) => {toast, reply?, closeButtons?}`. `nm` and `ak` are built (P2, `signal-ack.ts` — `payload.signalId`); `sc gb ex cx` still answer `NOT_BUILT_WORDS`; replace your own entry. No keyboard draws an op before its handler exists (`agent-inbox-callbacks.test.ts`).
- `AGENT_EVENT` jobs `case_route {caseId}` / `case_closed {caseId}` → `case-route-job.ts` `handleCaseRoute` (rings the due places, asks the pair when nobody is left) / `handleCaseClosed` (redraws everybody's copy).
- `CASE_KINDS` = question, act, complaint, handover. `TASK_ORIGINS` += `agent` (0159's CHECK already admits it).
- Topics: `AGENT_TOPICS` in `designations.ts`, fourteen keys since the merge — ten of 3a, `seat_phone` and `reserve_phone` of 7, `handover_seller` and `big_customer` of 4/9 (those two `rowsOnly`: nobody picked = nobody asked) (`topicSpec(key)`: route, mode, proof). Customs with nobody picked is told to `vedRotaPool()`; the DOOR (`designatedRows`) still answers only the picked.
- Settings: `readAgentRouting`, `readAgentCaseOpenCap`, `readAgentComplaintRemindMinutes` (0 = never), `readAgentTakeoverAsk`, `readAgentSellerPriceDays`; the panel's writer `setAskSettings`.

## Who fills what
| Package | Fills |
|---|---|
| P1 — BUILT | see below |
| P2 — BUILT | see below |
| P3 | `handover.ts`: tasks with origin `agent`, `setRouteTask`; reuses `peopleFor` / `peopleOf` |
| P4 | `colleagueOf(identity, holderId)` → `RouteQuestion.colleagueUserId`; op `sc` |
| P5 | `takeover.ts` (sole writer of `agent_takeovers`), complaints — **`expireUnansweredCases` still expires a complaint after its week**; ops `gb`, `ex`, `cx` |
| P6 | the bot's `/aiquti`, the morning line and the evening sample over `inboxFor` / `inboxCounts` |

## P1 + P2 as built — what P3, P4 and P6 use
**A case is opened in one place**, `case-open.ts openAskedCase(chat, {topic, question, …}, now)`: facts → plan → `openCase` + `openRoutes` in one tx → the `case_route` job. A package that asks a person something new calls it; it never calls `openCase` beside it. `handOpenQuestionsToPair` (a complaint takes the standing questions from the colleagues) and `tellUnreachable` (once a topic a day) stand beside it.

**Who rings when** — `case-route-job.ts`: `deliverCaseRoutes(caseId)`, `deliverDueRoutes()` and `climbWaitingRoutes()` (both in the minute sweep, after 1b's `escalateWaitingCases` / `cardMissingCases`, which step over a routed case by `caseRoutedSql`), `climbRoutedCase`, `releaseCase` («↪️ Meniki emas»). `notified_at` null = he was never called: no card, no ✍️, no climb clock.

**Who may answer** — `case-answer.ts caseAnswerable(actor, caseId)` → `{as: 'pair'} | {as: 'colleague', step}`, by his PLACE and never by today's designation; `storeCaseAnswer` judges the place again under the case's lock. Both doors (bot, `/ai-savollar`) ask these two.

| For | Export |
|---|---|
| P3 | `peopleFor(PeopleFacts)`, `peopleOf(rows)`, `topicPeople(topic)` — reachable, in turn, with their open counts; `notifyAfterFor(userId, f)` = now, or the next working minute; `nextCaseAssigneeInTx(tx, pool)` = one of many, under the lock; `setRouteTask`; `openCalcOf(managerUserId, peerId)` = the chat's open calculation |
| P4 | `RouteQuestion.colleagueUserId` → `step: 'seller'`, whose card is read by `caseTextFor(…, 'seller')` (an `own` sight reads his customer's sums); `caseAnswerable`'s `step` carries it to the door. `openAskedCase` passes `colleagueUserId: null` today (case-open.ts) — fill it there. The op `sc` is empty |
| P6 | `myOpenQuestionCount(userId)` / `myQuestions(userId)` for a colleague (`/ai-savollar` is his page, `inboxFor` the pair's); `drawSample(day, cadence, {relaysOnly})` — the sample always draws the colleagues' relays, on the off days those alone; `openRouteCounts(userIds)` |
| all | `CASE_CHAT_BUSY_WORDS`, `colleague-words.ts` (what a colleague is told — never `CASE_ANSWER_WORDS`, which names pages he may not open) |

**A colleague's answer on its way** — `policy.fromAnswer.colleague {topic, theirs, forPair}` marks the draft; auto-send `colleagueHoldsOf` turns it into `COLLEAGUE_HOLDS` (`colleague_relay` = the act stands on «So‘rab», `positionOf('relay_answer')`; `colleague_unproven`; `colleague_for_pair` = the flight, an address, another city — run `answerForPair`), beside 1b's `owner_figure`. A card number is `policy.verbatim`: no model, no rule rewrites it, never by itself; afterwards every OUT line shows it as `CARD_SENT_WORDS` (`hideCardNumbers`), staff notes as the last four (`lastFourOfCards`).
The customs question and its answer are kept in the calculation's thread by `case-mirror.ts mirrorCustomsCase`, always at `sight: 'none'`. «📌/👤» under an answered card is `payload.kb`, the pair's only.
A new sentence for a colleague may name neither «VED narxi» nor «ustama» (`agent-sight-words.test.ts`).

**Tests**: `tests/fixtures/agent-story.ts` gained `colleague(name, role)`, `designate(topic, [ids | [together]])`, `presents(false)` (the chat loses its proof), `answersCase(...)`, `routes(caseId)`, `casePhone(caseId, userId)`, `jobsRun(only?)`; `putSetting` outlives `end()` — put it back in your `begin`.

**Open for P5**: a complaint opens a PAIR case (`kind 'complaint'`, key `COMPLAINT_DEDUPE_KEY`) whose card offers 🙋 alone; reminders, the give-back and its week are P5's.

## Merged with stages 2a, 3b, 4, 5, 7 and 9 (2026-12-23)

- **Migration 0165** (was minted 0160). Main's 0160-0164 came first; it re-makes none of their CHECKs.
- **«Yetkazish» lives on «Huquqlar».** `relay_answer` is chosen on 3b's page beside the other rights; 3a's own small
  form is gone. The page drew every non-fixed act but its save knew the rights alone, so `honour_quote` was refused
  `right_unknown` and a stored choice never showed: `rights.ts` `REGISTRY` now holds both, `storedActs()` reads them back.
- **The separate checker never sees a card number**: `shadow.ts` hides it in the reply and the manifest, and a verbatim
  reply (`policy.verbatim`) is not reviewed. The waiting reply's words given to the model hide it too.
- **A verbatim answer is never cut into a turn** (`withTurn` is for the model's words); it passes the policy and the loop
  detector like the rest.
- **A complaint beside an unread file does not wait for the file**: `sayReading` tends the complaint first, and says no
  «ko'rib chiqyapman» beside a complaint that stands.
- Figures read from a file stay unconfirmed whoever answers: a colleague's answer proves only what it says itself.
- **1c landed (the second pull of main)**: the seat's own mail is readdressed by `platform/notifications/seat-mail.ts`
  (nothing of 3a stands in for it), and `open_code` has its row on «Huquqlar» beside `relay_answer`. An act case is
  never routed by topic: it is the pair's, climbs by 1b's clock, and is taken back when the chat is taken over. It is
  owed its own waiting sentence (`code`) — never beside a standing complaint — and stays in the record's waiting list;
  the readers that leave a complaint out therefore say `<> 'complaint'`, not `= 'question'`.
- **A complaint hands the open questions to the head, it does not close them.** P1 handed them over, P5 closed them, and
  the P5 merge left both (the played routing test went red). One rule now: `handOpenQuestionsToPair`, at both openers.
