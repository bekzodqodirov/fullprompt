# Stage 3a — the kernel as built (for the builders of P1-P6)

K1-K8 of `STAGE-3A.md` §4.0. Read this instead of re-reading the kernel; the file headers say why.
**As shipped nothing changes**: `agent_routing = 'pair'`, or 0160 not there = stage 1b, word for word.

## The rules every package keeps
- `agentInboxReady()` on the pool BEFORE any transaction, `agentInboxReadyOn(tx)` inside one. Tests: `__pretendAgentInboxBehind()`, `__forgetAgentInboxReady()` (config.ts).
- Lock order: layer → live draft → cases by id → the case's routes → outbox.
- `agent_case_routes` is written by `routes.ts` alone; places close wherever `cases.ts` moves a case off `open` — do not close them yourself.
- No name, user id or role key: people come from designations.

## agent/routing.ts — who is asked (pure `routePlan`, readers beside it)
```ts
routeFacts(q: RouteQuestion, now): Promise<RouteFacts>      // POOL, before the tx
  RouteQuestion {managerUserId, peerId, topic, question, burst, identity:{cargoAllowed, codes}, colleagueUserId}
routePlan(f): RoutePlan
  | {kind:'pair', caseKind:'question'|'complaint', topic, allSkipped}   // 1b's case: no route rows
  | {kind:'routes', topic, step, first: NewRoute[], rota: string[]|null, climbTo: string[]}
  | {kind:'refused', reason:'identity'|'already_asked', words}          // the tool's answer to the model
nextCaseAssigneeInTx(tx, pool): Promise<string|null>        // rota != null → exactly ONE of `first`
peopleFor(f), notifyAfterFor(userId, f), peopleOf(rows, readyAt?), topicPeople(topic, readyAt?)
ROUTE_LABELS, topicOfLabel(label): AgentTopic               // the ask_owner tool's closed list
```
Order: off → complaint → a question naming money is `supervisor` → the colleague's customer (money, head) → cargo proof → topic already open → people. Rule 5 is not asked of `supervisor` («boshqa» is every subject; 1b's dedupe key stands).

## agent/routes.ts — the ONE writer (handle last)
```ts
openRoutes(caseId, NewRoute[] {userId, step:'first'|'climb'|'seller', notifyAfter}, tx): string[]  // added; one place per person for life
claimDueRoutes(now, limit, tx): CaseRoute[]   claimRoute(routeId, now, tx)   unclaimRoute(routeId, claimedAt, h)
setRouteNotification(routeId, notificationId, h)   setRouteTask(routeId, taskId, h)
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
- `aq:<op>:<id>[:<8 hex>]` (staff-bot.ts `INBOX_OPS`, kind `agent_inbox`, repeat rule `'cas'`) → `agent/inbox-door.ts` `inboxPress(userId, op, id, digest?, now?)` → `HANDLERS[op]: (userId, id, digest, now) => {toast, reply?, closeButtons?}`. All answer `NOT_BUILT_WORDS`; replace your own entry. No keyboard draws an op before its handler exists (`agent-inbox-callbacks.test.ts`).
- `AGENT_EVENT` jobs `case_route {caseId}` / `case_closed {caseId}` → `case-route-job.ts` `handleCaseRoute` / `handleCaseClosed`, stubs.
- `CASE_KINDS` = question, act, complaint, handover. `TASK_ORIGINS` += `agent` (0159's CHECK already admits it).
- Topics: `AGENT_TOPICS` in `designations.ts`, ten keys (`topicSpec(key)`: route, mode, proof). Customs with nobody picked is told to `vedRotaPool()`; the DOOR (`designatedRows`) still answers only the picked.
- Settings: `readAgentRouting`, `readAgentCaseOpenCap`, `readAgentComplaintRemindMinutes` (0 = never), `readAgentTakeoverAsk`, `readAgentSellerPriceDays`; the panel's writer `setAskSettings`.

## Who fills what
| Package | Fills |
|---|---|
| P1 | `acts.ts askOwner`: facts → plan → `openCase` + `openRoutes` in one tx; `case-route-job.ts`; the climb to `climbTo` after `agent_escalate_minutes` WORKING minutes from `notified_at`; «xabar yetmayapti» once a topic a day on `allSkipped`; the sweep over `claimDueRoutes`. **`escalateWaitingCases` and `cardMissingCases` do not know routes yet** — they must step over a routed case |
| P2 | the answer door (an open place `openRouteOf`, or the pair), `/ai-savollar`, the inbox page; ops `nm`, `ak` |
| P3 | `handover.ts`: tasks with origin `agent`, `setRouteTask`; reuses `peopleFor` / `peopleOf` |
| P4 | `colleagueOf(identity, holderId)` → `RouteQuestion.colleagueUserId`; op `sc` |
| P5 | `takeover.ts` (sole writer of `agent_takeovers`), complaints — **`expireUnansweredCases` still expires a complaint after its week**; ops `gb`, `ex`, `cx` |
| P6 | the bot's `/aiquti`, the morning line and the evening sample over `inboxFor` / `inboxCounts` |
