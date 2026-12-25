import { AGENT_LIMITS } from './limits';

/**
 * How old the customer's line a reply answers may be (SPEC-P2-v2 K2) — ONE clock, asked at all five places that
 * decide it: the owner-triggered run (`runOwnerTriggered`, by its trigger), the eligibility rule
 * (`eligibleForRun`'s REQUIRED `anchorMaxAgeMs`), his ✅ at the hour the reply would leave (`decideDraft`: a lead's
 * playbook window is `window_closed`, any other chat's morning `too_old_by_then`), the send step — of the send, and of
 * the hour a hold would end at (`SendFacts.anchorMaxAgeMs`) — and the sweep's expiry (`anchorMaxAgeMsSqlText`, the same
 * rule in SQL — a unit test holds the two to one grid).
 *
 * A reply the OWNER's side started on a VED answer — his 💵 (a price draft carrying its request,
 * `policy.priceRequestId`) or the machine's VED-answer reply (`policy.calcAnswer = {requestId}`, written by a
 * `calc_answer` run) — may answer a line up to a WEEK old (his §7 Q9 ⭐ a): the VED's answer comes when it comes,
 * and «24 hours» cancelled a 💵 he typed two days after the request.
 *
 * A reply HIS answer to an AI question made (stage 1b P2, `policy.caseRelay = {caseId, week}`, written by a
 * `case_answer` run) keeps the week only when the customer was TOLD he would get the answer — the case's holding
 * line went (`week`, decided at the relay from what the outbox holds, and raised when the line goes after it — cases
 * `relayKeepsWeek`): «javobini shu yerga yozaman» is a promise the week keeps, while a question nobody told the customer
 * about is an ordinary reply, 24 hours.
 *
 * Every other reply keeps the 24 hours.
 *
 * Imports only limits.ts: the listener's send step reads it.
 */

/** The two marks a stored draft carries — what the clock and the live head's forgiveness ask. */
export interface ClockedDraft {
  kind: string | null;
  policy: unknown;
}

function policyOf(d: ClockedDraft): Record<string, unknown> {
  return d.policy !== null && typeof d.policy === 'object' ? (d.policy as Record<string, unknown>) : {};
}

/** A reply a `calc_answer` run wrote on the VED's answer (`policy.calcAnswer = {requestId}`). */
export function isCalcAnswerDraft(d: ClockedDraft): boolean {
  const mark = policyOf(d).calcAnswer;
  return mark !== null && typeof mark === 'object' && typeof (mark as { requestId?: unknown }).requestId === 'string';
}

/**
 * The mark itself, to carry into a REWRITE of such a card (fix pass 4): his ✍️ answer's redraft and his 📝 lesson's
 * rewrite replace the VED answer's card, and keep its week (K2) and its forgiven head (K1) — the rewrite is still the
 * reply the VED's answer started. Null on any other draft.
 */
export function calcAnswerMarkOf(d: ClockedDraft): { requestId: string; corrects?: string } | null {
  if (!isCalcAnswerDraft(d)) return null;
  const mark = policyOf(d).calcAnswer as { requestId: string; corrects?: unknown };
  return { requestId: mark.requestId, ...(typeof mark.corrects === 'string' ? { corrects: mark.corrects } : {}) };
}

/**
 * The mark of a reply his answer to an AI question made (stage 1b P2): which case it relays, and whether the case's
 * holding line went to the customer (`week`). Carried into a REWRITE of that reply exactly as `calcAnswerMarkOf` is —
 * his ✍️ answer to the rewrite's own forced question and his 📝 lesson replace the relay's card and keep its week and
 * its forgiven head: the rewrite is still the reply his answer started.
 */
export interface CaseRelayMark {
  caseId: string;
  week: boolean;
}

/** A reply a `case_answer` run wrote on his answer to an AI question (`policy.caseRelay = {caseId, week}`). */
export function isCaseRelayDraft(d: ClockedDraft): boolean {
  const mark = policyOf(d).caseRelay;
  return mark !== null && typeof mark === 'object' && typeof (mark as { caseId?: unknown }).caseId === 'string';
}

/** The mark itself, to carry into a rewrite of such a card. `week` is true only when stored as the boolean true. */
export function caseRelayMarkOf(d: ClockedDraft): CaseRelayMark | null {
  if (!isCaseRelayDraft(d)) return null;
  const mark = policyOf(d).caseRelay as { caseId: string; week?: unknown };
  return { caseId: mark.caseId, week: mark.week === true };
}

/**
 * His 💵: a price draft that names the request his figure answers (calc-loop `priceDraftFromText`), or the percent he
 * pressed on a discount card (stage 6 P1) — a tariff-table price has no request, and the customer waits for it as long.
 */
export function isPriceRequestDraft(d: ClockedDraft): boolean {
  if (d.kind !== 'price') return false;
  const p = policyOf(d) as { priceRequestId?: unknown; concession?: { id?: unknown } | null };
  return typeof p.priceRequestId === 'string' || typeof p.concession?.id === 'string';
}

/** The anchor's maximum age for this stored draft, in ms. */
export function anchorMaxAgeMsFor(d: ClockedDraft): number {
  return isCalcAnswerDraft(d) || isPriceRequestDraft(d) || caseRelayMarkOf(d)?.week === true
    ? AGENT_LIMITS.calcAnswerMaxAgeMs
    : AGENT_LIMITS.anchorMaxAgeMs;
}

/**
 * Every trigger a run may be WRITTEN with (`agent_runs.trigger`) — the code's closed list for that column. 0159 admits
 * more: the triggers a later stage was promised (`channel`, `followup`, `campaign`, and `reading`, `act_result`,
 * `staff_event`, `timer` with no writer planned), RESERVED until their stage — `tests/unit/agent-engine-reserved.test.ts`
 * holds this list against the migration's, and the difference must be exactly the reserved ones. `style` is 0138's
 * own word, with no writer today; `case_answer` is 1b's relay of his answer to a case.
 */
export const RUN_TRIGGERS = ['inbound', 'owner_edit', 'calc_answer', 'hand_back', 'style', 'case_answer'] as const;
export type RunTrigger = (typeof RUN_TRIGGERS)[number];

/** The owner-triggered runs (run.ts `runOwnerTriggered`). */
export type OwnerTrigger = Extract<RunTrigger, 'hand_back' | 'calc_answer' | 'owner_edit' | 'case_answer'>;

/**
 * The anchor's maximum age for a run that has no draft yet — by what started it, and (`caseWeek`) whether the reply it
 * writes relays a case whose holding line went: the relay itself, and a rewrite of one (an `owner_edit` run carrying
 * the relay's mark, `caseRelayMarkOf`). A `case_answer` run with no week is an ordinary reply's 24 hours.
 */
export function anchorMaxAgeMsForTrigger(trigger: OwnerTrigger | 'inbound', caseWeek = false): number {
  return trigger === 'calc_answer' || caseWeek ? AGENT_LIMITS.calcAnswerMaxAgeMs : AGENT_LIMITS.anchorMaxAgeMs;
}

/**
 * The clock an owner-triggered run keeps (run.ts `runOwnerTriggered`) — and so the age the «too old» of the job that
 * tells him names (owner-answer-job, lesson-job, case-answer-job). A REWRITE carrying a VED answer's mark takes the
 * week; so does a relay of his answer to a case whose holding line went, and a rewrite of one; every other run is its
 * trigger's clock. ONE home for the run and its words, or a refusal says «24 soatdan» about a week (K2).
 */
export function ownerRunMaxAgeMs(input: {
  trigger: OwnerTrigger;
  calcAnswer?: { requestId: string } | null;
  caseRelay?: CaseRelayMark | null;
}): number {
  return anchorMaxAgeMsForTrigger(input.calcAnswer ? 'calc_answer' : input.trigger, input.caseRelay?.week === true);
}

/**
 * Was this reply started by the OWNER's side (K1)? His 💵 (kind `price`), the VED hand-back's question (kind
 * `hand_back`), the machine's reply to a VED answer (`policy.calcAnswer`), or the reply his answer to an AI question
 * made (`policy.caseRelay`, stage 1b P2 — week or not: the asking turn's own prose and its holding line went after the
 * line the case was asked about, and the relay must not read them as «he answered himself»). Such a reply anchors on
 * the customer's newest INBOUND line, and our own earlier send after that line — the AI's «hisoblatishga yubordim,
 * javob kelishi bilan aytaman» — must not cancel it. A PERSON's send after the line still does: only the agent's own
 * sends are forgiven. Every other reply keeps today's rule: two inbound replies approved for one burst must not both
 * go.
 */
export function ownerStartedDraft(d: ClockedDraft): boolean {
  return d.kind === 'price' || d.kind === 'hand_back' || isCalcAnswerDraft(d) || isCaseRelayDraft(d);
}

/**
 * The same clock as `anchorMaxAgeMsFor`, in SQL over a stored `agent_drafts` row under `alias` (the sweep's expiry,
 * a bulk UPDATE). A constant alias only — it is spliced into the statement.
 */
export function anchorMaxAgeMsSqlText(alias: 'd'): string {
  return (
    `(CASE WHEN jsonb_typeof(${alias}.policy -> 'calcAnswer' -> 'requestId') = 'string'` +
    ` OR (${alias}.kind = 'price' AND (jsonb_typeof(${alias}.policy -> 'priceRequestId') = 'string'` +
    ` OR jsonb_typeof(${alias}.policy -> 'concession' -> 'id') = 'string'))` +
    ` OR (jsonb_typeof(${alias}.policy -> 'caseRelay' -> 'caseId') = 'string'` +
    ` AND (${alias}.policy -> 'caseRelay' -> 'week') = 'true'::jsonb)` +
    ` THEN ${AGENT_LIMITS.calcAnswerMaxAgeMs} ELSE ${AGENT_LIMITS.anchorMaxAgeMs} END)`
  );
}

/** «24 soatdan» / «7 kundan» — the age a refusal names, in the clock's own unit. */
export function anchorAgeWords(maxAgeMs: number): string {
  const day = 24 * 60 * 60_000;
  if (maxAgeMs % day === 0 && maxAgeMs > day) return `${maxAgeMs / day} kundan`;
  return `${Math.round(maxAgeMs / 3_600_000)} soatdan`;
}
