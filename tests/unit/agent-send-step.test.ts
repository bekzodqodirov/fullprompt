import { Api } from 'telegram';
import { FloodWaitError, RPCMessageToError } from 'telegram/errors';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { AGENT_LIMITS, dailySendCeiling, HUMAN_LIMITS, typingMs } from '@/modules/wms/agent/limits';
import { SEND_CAP_BOUNDS } from '@/modules/wms/agent/send-caps';
import {
  agentSendVerdict,
  choreographyPlan,
  inAgentLeadWindow,
  isTashkentNight,
  liveHeadVerdict,
  nextAgentLeadWindow,
  nextTashkentMidnight,
  nextTashkentMorning,
  releaseAt,
  runAgentStep,
  slotHold,
  verdictOutcome,
  type AgentOutboxRow,
  type AgentTelegram,
  type SendFacts,
  type SendTurn,
} from '@/modules/wms/agent/send-step';
import { draftWorthy, isNudge } from '@/modules/wms/agent/worthy';
import { eligibleForRun, type EligibilityFacts } from '@/modules/wms/agent/eligibility';
import { parseFloodSleep, pumpGate, tgErrorKind } from '@/modules/wms/crm/telegram-guard';

/**
 * How an approved reply leaves his account, decided without an account
 * (review build-3): the verdict, the live head, the typing, the steps, and
 * what every Telegram answer means for the account.
 */

function tgError(name: string): Error {
  return RPCMessageToError(
    new Api.RpcError({ errorCode: 400, errorMessage: name }),
    new Api.messages.SendMessage({ peer: 'me', message: 'x' }),
  );
}

const now = new Date('2026-10-24T10:00:00Z'); // 15:00 Tashkent

const facts: SendFacts = {
  now,
  agentOn: true,
  ownerUserId: 'u1',
  sendingEnabled: true,
  accountPaused: false,
  moneyStopped: false,
  floodUntil: null,
  caughtUp: true,
  anchorSentAt: new Date(now.getTime() - 10 * 60_000),
  anchorMaxAgeMs: AGENT_LIMITS.anchorMaxAgeMs,
  forgivenOut: new Set<bigint>(),
  ownSent: new Set<bigint>(),
  factGone: false,
  closing: false,
  anchorDeleted: false,
  anchorEditedSinceDraft: false,
  humanReplied: false,
  humanUntil: null,
  humanPressedAt: null,
  newerSubstantiveInbound: false,
  peerHasWritten: true,
  lastInboundAt: new Date(now.getTime() - 10 * 60_000),
  sendWindow: 'default',
  conversationMuted: false,
  ruleExcluded: false,
  identityChanged: false,
  offerStands: null,
  sentToChatToday: 0,
  sentLastHour: 0,
  sentToday: 0,
  dailyCeiling: 80,
  dayCap: 80,
  hourCap: 20,
  lastChatSendAt: null,
  lastAccountSendAt: null,
  accountGapMs: 15_000,
};

const row: AgentOutboxRow = {
  id: 'o1',
  draftId: 'd1',
  managerUserId: 'u1',
  peerId: 100n,
  clientId: 'c1',
  leadId: null,
  body: 'Assalomu alaykum! Yukingiz keldi.',
  randomId: 987654321n,
  replyToTgMessageId: null,
  answersTgMessageId: 50n,
  status: 'agent',
  partNo: 1,
  file: null,
  step: 'verify',
  nextStepAt: now,
  typingCount: 0,
  readDone: false,
  queuedAt: new Date(now.getTime() - 60_000),
  releaseAt: null,
  lastStepAt: null,
};

describe('the fuses (ban-11)', () => {
  it('never exceed what the human queue itself respects', () => {
    expect(AGENT_LIMITS.perDay).toBeLessThanOrEqual(HUMAN_LIMITS.perDay);
    expect(AGENT_LIMITS.perHour / 60).toBeLessThanOrEqual(HUMAN_LIMITS.perMinute);
    // One AI message per chat per 20 s is fewer than the human per-chat minute cap.
    expect(60_000 / AGENT_LIMITS.perChatGapMs).toBeLessThanOrEqual(HUMAN_LIMITS.perChatPerMinute);
    expect(AGENT_LIMITS.sendJitterMs[0]).toBeGreaterThanOrEqual(60_000 / HUMAN_LIMITS.perMinute);
  });

  it('…and so do the caps he may type (0148, spec §5.2): the bounds the page, the service and the CHECKs keep', () => {
    expect(SEND_CAP_BOUNDS.day.max).toBeLessThanOrEqual(HUMAN_LIMITS.perDay);
    expect(SEND_CAP_BOUNDS.hour.max / 60).toBeLessThanOrEqual(HUMAN_LIMITS.perMinute);
    expect(SEND_CAP_BOUNDS.hour.max).toBeLessThanOrEqual(100);
    expect(SEND_CAP_BOUNDS.day.min).toBe(1);
    expect(SEND_CAP_BOUNDS.hour.min).toBe(1);
    // The defaults sit inside the bounds — an empty box is never a cap the form itself would refuse.
    expect(AGENT_LIMITS.perDay).toBeLessThanOrEqual(SEND_CAP_BOUNDS.day.max);
    expect(AGENT_LIMITS.perHour).toBeLessThanOrEqual(SEND_CAP_BOUNDS.hour.max);
    // The migration's CHECKs say the same numbers.
    const sql = readFileSync('src/modules/platform/db/migrations/0148_agent_full_p1.sql', 'utf8');
    expect(sql).toContain(`"day_cap" IS NULL OR "day_cap" BETWEEN ${SEND_CAP_BOUNDS.day.min} AND ${SEND_CAP_BOUNDS.day.max}`);
    expect(sql).toContain(`"hour_cap" IS NULL OR "hour_cap" BETWEEN ${SEND_CAP_BOUNDS.hour.min} AND ${SEND_CAP_BOUNDS.hour.max}`);
  });

  it('types for 3-12 seconds by length', () => {
    expect(typingMs(0)).toBe(3_000);
    expect(typingMs(150)).toBe(7_000);
    expect(typingMs(700)).toBe(12_000);
    expect(choreographyPlan('x'.repeat(700), () => 0).typingCalls).toBe(3);
    expect(choreographyPlan('ok', () => 0).typingCalls).toBe(1);
  });

  it('ramps to his own average for 14 days, then to 80 (his Q11 ⭐)', () => {
    const started = new Date(now.getTime() - 3 * 86_400_000);
    const dayCap = AGENT_LIMITS.perDay;
    expect(dailySendCeiling({ startedAt: started, ownAverage: 23.7, rampPerDay: null, now, dayCap })).toBe(23);
    expect(dailySendCeiling({ startedAt: started, ownAverage: 0, rampPerDay: null, now, dayCap })).toBe(1);
    expect(dailySendCeiling({ startedAt: started, ownAverage: 500, rampPerDay: null, now, dayCap })).toBe(80);
    expect(dailySendCeiling({ startedAt: new Date(now.getTime() - 15 * 86_400_000), ownAverage: 5, rampPerDay: null, now, dayCap })).toBe(80);
    expect(dailySendCeiling({ startedAt: null, ownAverage: 5, rampPerDay: null, now, dayCap })).toBe(0);
  });

  it('…to HIS day cap when he typed one (0148): the ramp tops out at it, and after the ramp it IS the ceiling', () => {
    const started = new Date(now.getTime() - 3 * 86_400_000);
    expect(dailySendCeiling({ startedAt: started, ownAverage: 500, rampPerDay: null, now, dayCap: 150 })).toBe(150);
    expect(dailySendCeiling({ startedAt: started, ownAverage: 500, rampPerDay: null, now, dayCap: 40 })).toBe(40);
    expect(dailySendCeiling({ startedAt: new Date(now.getTime() - 15 * 86_400_000), ownAverage: 5, rampPerDay: null, now, dayCap: 150 })).toBe(150);
  });
});

describe('agentSendVerdict', () => {
  it('lets a fresh approved reply go', () => {
    expect(agentSendVerdict(row, facts)).toEqual({ ok: true });
  });

  it.each([
    [{ agentOn: false }, 'agent_off'],
    [{ ownerUserId: 'u2' }, 'owner_changed'],
    [{ accountPaused: true }, 'account_paused'],
    [{ anchorDeleted: true }, 'anchor_gone'],
    [{ anchorEditedSinceDraft: true }, 'anchor_edited'],
    [{ humanReplied: true }, 'human_replied'],
    [{ humanUntil: new Date(now.getTime() + 23 * 3_600_000) }, 'human_replied'],
    [{ newerSubstantiveInbound: true }, 'anchor_superseded'],
    [{ anchorSentAt: new Date(now.getTime() - 25 * 3_600_000) }, 'anchor_too_old'],
    [{ peerHasWritten: false }, 'never_wrote'],
    [{ conversationMuted: true }, 'muted'],
    [{ ruleExcluded: true }, 'excluded'],
    [{ identityChanged: true }, 'identity_changed'],
    [{ offerStands: 'offer_gone' }, 'offer_gone'],
    // The machine's estimate priced again at the step moved (spec SPEC-P1-v2 §1.3).
    [{ offerStands: 'estimate_moved' }, 'estimate_moved'],
  ] as const)('refuses for good: %o → %s', (patch, reason) => {
    expect(agentSendVerdict(row, { ...facts, ...patch })).toEqual({ ok: false, final: true, reason });
  });

  it('his 🙋 refuses a reply already approved — for good, before any wait, and only while the chat is his (K2)', () => {
    const his = { ...facts, humanUntil: new Date(now.getTime() + 60_000) };
    const final = { ok: false, final: true, reason: 'human_replied' };
    // Night-held to the morning, flooded, or capped: the chat he took is still his, so the reply never goes.
    expect(agentSendVerdict(row, { ...his, floodUntil: new Date(now.getTime() + 3_600_000) })).toEqual(final);
    expect(agentSendVerdict(row, { ...his, sentToday: 80 })).toEqual(final);
    const night = new Date('2026-10-24T20:00:00Z'); // 01:00 Tashkent
    const atNight = { ...facts, now: night, anchorSentAt: new Date(night.getTime() - 3 * 3_600_000), lastInboundAt: null };
    const pressed = { ...row, queuedAt: new Date(night.getTime() - 60_000) };
    expect(agentSendVerdict(pressed, atNight), 'without 🙋 the night only holds it').toMatchObject({ final: false, reason: 'night' });
    expect(agentSendVerdict(pressed, { ...atNight, humanUntil: new Date(night.getTime() + 60_000) })).toEqual(final);
    // A day later the chat is the agent's again.
    expect(agentSendVerdict(row, { ...facts, humanUntil: new Date(now.getTime() - 1) })).toEqual({ ok: true });
  });

  it('his 🙋 withdraws what he approved at or before the press — never a ✅ he gives after it (K2’s follow-up)', () => {
    // 🙋 at 11:00, the chat his until 11:00 tomorrow; the row was approved at queuedAt.
    const pressedAt = new Date(now.getTime() - 4 * 3_600_000);
    const his = { ...facts, humanUntil: new Date(pressedAt.getTime() + 24 * 3_600_000), humanPressedAt: pressedAt };
    const final = { ok: false, final: true, reason: 'human_replied' };
    // His own price typed through «💵 Narx yozaman» at 14:59 and ✅'d: the man who took the chat chose to send it.
    expect(agentSendVerdict({ ...row, queuedAt: new Date(now.getTime() - 60_000) }, his)).toEqual({ ok: true });
    // A reply approved the evening before and night-held to 08:30 — that is the one the press withdrew.
    const evening = { ...row, queuedAt: new Date(pressedAt.getTime() - 12 * 3_600_000), releaseAt: new Date(pressedAt.getTime() - 2 * 3_600_000) };
    expect(agentSendVerdict(evening, { ...his, now: new Date(pressedAt.getTime() + 60_000) })).toEqual(final);
    // At the very instant of the press: withdrawn — a tie is the press's.
    expect(agentSendVerdict({ ...row, queuedAt: pressedAt }, his)).toEqual(final);
    // A takeover with no press on record withdraws everything, as before.
    expect(agentSendVerdict(row, { ...his, humanPressedAt: null })).toEqual(final);
  });

  it('refuses an approval older than six hours', () => {
    expect(agentSendVerdict({ ...row, queuedAt: new Date(now.getTime() - 7 * 3_600_000) }, facts)).toMatchObject({
      final: true,
      reason: 'approval_too_old',
    });
  });

  it('a night-held approval counts its six hours from the morning it was promised for (S2)', () => {
    // Approved at 23:00 Tashkent, held to 08:30, stepped at 09:00: 10 h after the press, 30 min after the release.
    const morning = new Date('2026-10-25T04:00:00Z'); // 09:00 Tashkent
    const held = {
      ...row,
      queuedAt: new Date('2026-10-24T18:00:00Z'), // 23:00
      releaseAt: new Date('2026-10-25T03:30:00Z'), // 08:30
    };
    const f = { ...facts, now: morning, anchorSentAt: new Date('2026-10-24T13:00:00Z'), lastInboundAt: null };
    expect(agentSendVerdict(held, f)).toEqual({ ok: true });
    // The same press with no hold recorded is the bug: cancelled at the 08:30 it was promised for.
    expect(agentSendVerdict({ ...held, releaseAt: null }, f)).toMatchObject({ final: true, reason: 'approval_too_old' });
    // Six hours past the morning is too old again.
    expect(agentSendVerdict(held, { ...f, now: new Date('2026-10-25T09:31:00Z') })).toMatchObject({
      final: true,
      reason: 'approval_too_old',
    });
  });

  it('the night rule holds a row a wait carried past 22:00 — unless the customer wrote within two hours (S3)', () => {
    const night = new Date('2026-10-24T18:00:00Z'); // 23:00 Tashkent
    const late = { ...row, queuedAt: new Date(night.getTime() - 60 * 60_000) }; // approved 22:00 by a flood's delay
    const f = { ...facts, now: night, anchorSentAt: new Date(night.getTime() - 3 * 3_600_000) };
    // He wrote three hours ago: a reply at 23:00 would wake him — 08:30 instead.
    expect(agentSendVerdict(late, { ...f, lastInboundAt: new Date(night.getTime() - 3 * 3_600_000) })).toEqual({
      ok: false,
      final: false,
      reason: 'night',
      until: new Date('2026-10-25T03:30:00Z'),
    });
    expect(agentSendVerdict(late, { ...f, lastInboundAt: null })).toMatchObject({ final: false, reason: 'night' });
    // Thirty minutes ago: he is awake and waiting.
    expect(agentSendVerdict(late, { ...f, lastInboundAt: new Date(night.getTime() - 30 * 60_000) })).toEqual({ ok: true });
    // Read and typing on his phone SECONDS ago: finishing is the less strange of the two.
    const asleep = { ...f, lastInboundAt: new Date(night.getTime() - 3 * 3_600_000) };
    expect(agentSendVerdict({ ...late, readDone: true, lastStepAt: new Date(night.getTime() - 20_000) }, asleep)).toEqual({
      ok: true,
    });
    // By day the rule says nothing.
    expect(agentSendVerdict(row, { ...facts, lastInboundAt: new Date(now.getTime() - 5 * 3_600_000) })).toEqual({ ok: true });
  });

  it('a reply whose read was before a wait of hours is a new message at night — held like any other', () => {
    // Read and typed by 21:55 Tashkent, then a SendMessage FLOOD_WAIT of two and a half hours: back at 00:25.
    const back = new Date('2026-10-24T19:25:00Z'); // 00:25 Tashkent
    const flooded = {
      ...row,
      step: 'send' as const,
      readDone: true,
      queuedAt: new Date('2026-10-24T16:50:00Z'), // approved 21:50
      lastStepAt: new Date('2026-10-24T16:55:20Z'), // the claim before the flooded send, 21:55
    };
    const f = {
      ...facts,
      now: back,
      anchorSentAt: new Date('2026-10-24T12:30:00Z'),
      lastInboundAt: new Date('2026-10-24T12:30:00Z'), // he wrote at 17:30, eleven hours ago
    };
    expect(agentSendVerdict(flooded, f)).toEqual({
      ok: false,
      final: false,
      reason: 'night',
      until: new Date('2026-10-25T03:30:00Z'),
    });
    // A restart's catch-up that kept a typing row waiting past 22:00: the same.
    const typing: AgentOutboxRow = { ...flooded, step: 'typing', lastStepAt: new Date('2026-10-24T16:58:00Z') };
    expect(
      agentSendVerdict(typing, { ...f, now: new Date('2026-10-24T17:05:00Z') }), // 22:05, seven minutes after its last step
    ).toMatchObject({ final: false, reason: 'night' });
    // Two minutes is the choreography's own length: inside it, the reply finishes.
    expect(
      agentSendVerdict({ ...flooded, lastStepAt: new Date(back.getTime() - AGENT_LIMITS.nightFinishMs) }, f),
    ).toEqual({ ok: true });
  });

  it('a verdict becomes the outcome the store writes', () => {
    expect(verdictOutcome(row, { ok: true })).toBeNull();
    expect(verdictOutcome({ readDone: true, partNo: 1 }, { ok: false, final: true, reason: 'account_paused' })).toEqual({
      kind: 'cancel',
      reason: 'account_paused',
      markUnread: true,
    });
    // A later part of a turn (stage 1b P1) is released already read — the first part read the chat, and its message
    // went: the chat is answered, so no badge is given back when the second is cancelled.
    expect(verdictOutcome({ readDone: true, partNo: 2 }, { ok: false, final: true, reason: 'account_paused' })).toEqual({
      kind: 'cancel',
      reason: 'account_paused',
      markUnread: false,
    });
    const until = new Date(now.getTime() + 60_000);
    expect(verdictOutcome(row, { ok: false, final: false, reason: 'night', until })).toEqual({
      kind: 'wait',
      nextStepAt: until,
      reason: 'night',
    });
  });

  it('waits — never cancels — for a flood, the catch-up, the gaps and the caps', () => {
    const flood = new Date(now.getTime() + 30_000);
    expect(agentSendVerdict(row, { ...facts, floodUntil: flood })).toEqual({
      ok: false,
      final: false,
      reason: 'flood_wait',
      until: flood,
    });
    expect(agentSendVerdict(row, { ...facts, caughtUp: false })).toMatchObject({ final: false, reason: 'not_caught_up' });
    expect(agentSendVerdict(row, { ...facts, lastChatSendAt: new Date(now.getTime() - 5_000) })).toMatchObject({
      final: false,
      reason: 'chat_gap',
    });
    expect(agentSendVerdict(row, { ...facts, lastAccountSendAt: new Date(now.getTime() - 5_000) })).toMatchObject({
      final: false,
      reason: 'account_gap',
    });
    expect(agentSendVerdict(row, { ...facts, sentLastHour: 20 })).toMatchObject({ final: false, reason: 'hour_cap' });
    expect(agentSendVerdict(row, { ...facts, sentToday: 23, dailyCeiling: 23 })).toMatchObject({
      final: false,
      reason: 'day_cap',
    });
    expect(agentSendVerdict(row, { ...facts, sentToChatToday: 12 })).toMatchObject({ final: false, reason: 'chat_day_cap' });
  });

  it('the hour and the day are HIS caps as read at this tick (0148, spec §5.2) — never the constant beside them', () => {
    // His hour cap of 30: the 21st send of the hour still goes; the 30th waits.
    expect(agentSendVerdict(row, { ...facts, hourCap: 30, sentLastHour: 20 })).toEqual({ ok: true });
    expect(agentSendVerdict(row, { ...facts, hourCap: 30, sentLastHour: 30 })).toMatchObject({ final: false, reason: 'hour_cap' });
    // A lower one binds below the constant.
    expect(agentSendVerdict(row, { ...facts, hourCap: 5, sentLastHour: 5 })).toMatchObject({ final: false, reason: 'hour_cap' });
    // His day cap of 150 past the ramp: the 81st send goes; past the 150th nothing goes until the day turns.
    expect(agentSendVerdict(row, { ...facts, dayCap: 150, dailyCeiling: 150, sentToday: 80 })).toEqual({ ok: true });
    expect(agentSendVerdict(row, { ...facts, dayCap: 150, dailyCeiling: 150, sentToday: 150 })).toMatchObject({
      final: false,
      reason: 'day_cap',
    });
    // The cap binds even where a ceiling read elsewhere says more.
    expect(agentSendVerdict(row, { ...facts, dayCap: 10, dailyCeiling: 80, sentToday: 10 })).toMatchObject({ final: false, reason: 'day_cap' });
  });

  /*
   * A reply of several messages (stage 1b P1) is judged once, at its first part. Judged one message at a time, a cap could
   * fall between two parts of one reply: the customer read half a sentence, and the other half — in flight, waiting for
   * the morning — held every other chat's reply behind it (review SEND-1, SEND-2).
   *
   * CHANGED by the review of the fixes (SEND-3): the first part asked for as many places as the reply has messages, and
   * never found them — every one-message reply that came after it took the one that fell free, for 145 minutes in the
   * reviewer's run, the answer to its own question among them. It asks for ONE, as they do; the reply then runs one or two
   * messages over. The ✅ door goes on counting the whole reply, so the day is overrun only by what the door never sees.
   */
  it('the first part of a reply asks the day and the hour for one place, however many messages follow it', () => {
    // One place is left today: the reply starts, of however many messages. None is left: it does not.
    expect(agentSendVerdict(row, { ...facts, sentToday: 79 })).toEqual({ ok: true });
    expect(agentSendVerdict(row, { ...facts, sentToday: 80 })).toMatchObject({ final: false, reason: 'day_cap' });
    // The ramp's ceiling is asked the same way.
    expect(agentSendVerdict(row, { ...facts, dailyCeiling: 3, sentToday: 2 })).toEqual({ ok: true });
    expect(agentSendVerdict(row, { ...facts, dailyCeiling: 3, sentToday: 3 })).toMatchObject({ final: false, reason: 'day_cap' });
    // The hour, which counts his own CRM replies too.
    expect(agentSendVerdict(row, { ...facts, sentLastHour: 19 })).toEqual({ ok: true });
    expect(agentSendVerdict(row, { ...facts, sentLastHour: 20 })).toMatchObject({ final: false, reason: 'hour_cap' });
  });

  it('a later part of a reply that began is never held by a count', () => {
    const second: AgentOutboxRow = { ...row, partNo: 2, readDone: true, step: 'typing', lastStepAt: new Date(now.getTime() - 1_000) };
    const full = { ...facts, sentToday: 80, sentLastHour: 20, sentToChatToday: 12 };
    // The same counts stop a reply from STARTING…
    expect(agentSendVerdict(row, full)).toMatchObject({ final: false });
    // …and never cut one that did.
    expect(agentSendVerdict(second, full)).toEqual({ ok: true });
    expect(agentSendVerdict({ ...second, partNo: 3 }, { ...full, sentToday: 81, sentLastHour: 21 })).toEqual({ ok: true });
    // What ends a reply still ends it between two parts, and what paces the account still paces it.
    expect(agentSendVerdict(second, { ...full, humanReplied: true })).toMatchObject({ final: true });
    expect(agentSendVerdict(second, { ...full, lastAccountSendAt: new Date(now.getTime() - 1_000) })).toMatchObject({
      final: false,
      reason: 'account_gap',
    });
  });

  it('a cap smaller than the reply still lets it out — a count paces the account, it never silences it', () => {
    expect(agentSendVerdict(row, { ...facts, hourCap: 1, sentLastHour: 0 })).toEqual({ ok: true });
    expect(agentSendVerdict(row, { ...facts, hourCap: 1, sentLastHour: 1 })).toMatchObject({ final: false, reason: 'hour_cap' });
    expect(agentSendVerdict(row, { ...facts, dayCap: 1, sentToday: 0 })).toEqual({ ok: true });
    expect(agentSendVerdict(row, { ...facts, dayCap: 1, sentToday: 1 })).toMatchObject({ final: false, reason: 'day_cap' });
  });

  it('a day cap waits until the reply can really go: the day turns, and the night’s own rule is asked of that midnight', () => {
    // 15:00 Tashkent, the customer wrote in the afternoon. The count falls free at midnight, but at midnight the night
    // would hold the reply to 08:30 — so 08:30 is what the card must say, not «00:00 da ketadi» (review of the fixes).
    expect(agentSendVerdict(row, { ...facts, sentToday: 80 })).toEqual({
      ok: false,
      final: false,
      reason: 'day_cap',
      until: nextTashkentMorning(now),
    });
    // 23:10 Tashkent, the customer wrote at 23:00: at midnight his line is an hour old and the night lets it go.
    const late = new Date('2026-10-24T18:10:00Z');
    const justNow = new Date('2026-10-24T18:00:00Z');
    expect(
      agentSendVerdict(
        { ...row, queuedAt: justNow },
        { ...facts, now: late, anchorSentAt: justNow, lastInboundAt: justNow, sentToday: 80 },
      ),
    ).toEqual({ ok: false, final: false, reason: 'day_cap', until: new Date('2026-10-24T19:00:00Z') });
    // An agent-sourced lead's chat has its own hours, and the hold is asked of them: from this Saturday, Monday 10:00 —
    // which only a reply on the week's clock can wait for (the describe below).
    const week = { ...facts, anchorMaxAgeMs: AGENT_LIMITS.calcAnswerMaxAgeMs };
    expect(agentSendVerdict(row, { ...week, sendWindow: 'agent_lead', sentToday: 80 })).toEqual({
      ok: false,
      final: false,
      reason: 'day_cap',
      until: new Date('2026-10-26T05:00:00Z'),
    });
    expect(nextTashkentMidnight(new Date('2026-10-24T18:59:59Z'))).toEqual(new Date('2026-10-24T19:00:00Z'));
    // At midnight itself the day HAS turned: the next one is a day away.
    expect(nextTashkentMidnight(new Date('2026-10-24T19:00:00Z'))).toEqual(new Date('2026-10-25T19:00:00Z'));
    expect(nextTashkentMidnight(new Date('2026-10-24T19:00:01Z'))).toEqual(new Date('2026-10-25T19:00:00Z'));
    // The chat's own cap keeps its morning.
    expect(agentSendVerdict(row, { ...facts, sentToChatToday: 12 })).toMatchObject({
      reason: 'chat_day_cap',
      until: nextTashkentMorning(now),
    });
  });

  /*
   * «✅ 08:30 da ketadi» about a line written at 08:05, pressed at 22:50 — and at 08:30 the reply was cancelled as too old
   * (the third check, finding 3). The day's clock on his line runs through the night as well, so a hold that would end past
   * it is a promise nobody can keep: the pump says no at the moment it would have made it.
   */
  describe('a hold is a promise only while the customer’s line will still be young enough at its hour', () => {
    const at2250 = new Date('2026-10-24T17:50:00Z'); // 22:50 Tashkent
    const askedAt = (iso: string) => ({ anchorSentAt: new Date(iso), lastInboundAt: new Date(iso) });
    const pressed: AgentOutboxRow = { ...row, queuedAt: new Date(at2250.getTime() - 60_000) };
    const night = { ...facts, now: at2250 };
    const never = { ok: false, final: true, reason: 'too_old_by_then' };
    const morning = new Date('2026-10-25T03:30:00Z'); // 08:30 Tashkent, the next day

    it('the night: 08:05 is refused at 22:50, 08:31 is held to 08:30', () => {
      expect(agentSendVerdict(pressed, { ...night, ...askedAt('2026-10-24T03:05:00Z') })).toEqual(never);
      expect(agentSendVerdict(pressed, { ...night, ...askedAt('2026-10-24T03:31:00Z') })).toEqual({
        ok: false,
        final: false,
        reason: 'night',
        until: morning,
      });
    });

    it('a full day, his or the chat’s: asked at 14:50 it waits for 08:30, asked at 08:05 it never could', () => {
      const early = askedAt('2026-10-24T03:05:00Z');
      for (const [full, reason] of [
        [{ sentToday: 80 }, 'day_cap'],
        [{ sentToChatToday: 12 }, 'chat_day_cap'],
      ] as const) {
        expect(agentSendVerdict(row, { ...facts, ...full }), reason).toEqual({ ok: false, final: false, reason, until: morning });
        expect(agentSendVerdict(row, { ...facts, ...full, ...early }), reason).toEqual(never);
      }
    });

    it('an agent-sourced lead on Saturday evening: Monday 10:00 is past the day’s clock', () => {
      const lead = { ...facts, now: new Date('2026-10-24T12:30:00Z'), sendWindow: 'agent_lead' as const, ...askedAt('2026-10-24T11:50:00Z') };
      expect(agentSendVerdict(row, lead)).toEqual(never);
      // On a weekday the same evening is held to 10:00 as before.
      const thursday = { ...lead, now: new Date('2026-10-22T12:30:00Z'), ...askedAt('2026-10-22T11:50:00Z') };
      expect(agentSendVerdict({ ...row, queuedAt: new Date('2026-10-22T12:20:00Z') }, thursday)).toEqual({
        ok: false,
        final: false,
        reason: 'agent_window',
        until: new Date('2026-10-23T05:00:00Z'),
      });
    });

    it('a reply on the week’s clock — his 💵, a VED answer, a promised relay — keeps its morning', () => {
      const week = { ...night, ...askedAt('2026-10-24T03:05:00Z'), anchorMaxAgeMs: AGENT_LIMITS.calcAnswerMaxAgeMs };
      expect(agentSendVerdict(pressed, week)).toEqual({ ok: false, final: false, reason: 'night', until: morning });
    });

    it('a flood wait and a full hour promise no hour, so they go on waiting', () => {
      const early = askedAt('2026-10-23T10:05:00Z'); // 23 h 55 min ago
      expect(agentSendVerdict(row, { ...facts, ...early, floodUntil: new Date(now.getTime() + 3_600_000) })).toMatchObject({
        final: false,
        reason: 'flood_wait',
      });
      expect(agentSendVerdict(row, { ...facts, ...early, sentLastHour: 20 })).toMatchObject({ final: false, reason: 'hour_cap' });
    });
  });

  it('a reply begun just before the night is not left in half by the hour (review SEND-2)', () => {
    // 21:57:50 Tashkent: a five-minute hold here ran past 22:00, and the night then kept the second part until 08:30.
    const late = new Date('2026-10-24T16:57:50Z');
    const first: AgentOutboxRow = { ...row, queuedAt: new Date(late.getTime() - 60_000) };
    const second: AgentOutboxRow = { ...first, partNo: 2, readDone: true, step: 'typing', lastStepAt: new Date(late.getTime() - 1_000) };
    const at = { ...facts, now: late, lastInboundAt: new Date(late.getTime() - 60_000), sentLastHour: 20 };
    expect(agentSendVerdict(second, at)).toEqual({ ok: true });
    expect(agentSendVerdict(first, at)).toMatchObject({
      final: false,
      reason: 'hour_cap',
    });
  });
});

describe('the live head (ban-3)', () => {
  const head = (msgs: [bigint, boolean, string, boolean?][]) =>
    msgs.map(([id, out, text, media]) => ({ id, out, text, media: media ?? false }));
  /** Nothing of ours since the anchor: nothing forgiven (SPEC-P2-v2 K1), and nothing the agent itself sent. */
  const NONE = { forgivenOut: new Set<bigint>(), ownSent: new Set<bigint>(), question: null, closing: false };
  const LIMIT = AGENT_LIMITS.headMessages;

  it('passes when nothing newer than the anchor, or only a nudge', () => {
    expect(liveHeadVerdict(head([[50n, false, 'yukim?']]), 50n, isNudge, LIMIT, NONE)).toEqual({ ok: true });
    expect(liveHeadVerdict(head([[51n, false, '??'], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, NONE)).toEqual({ ok: true });
  });

  it('stops when he answered himself, or the customer asked something new', () => {
    expect(liveHeadVerdict(head([[51n, true, 'keldi'], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, NONE)).toEqual({
      ok: false,
      reason: 'human_replied',
    });
    expect(liveHeadVerdict(head([[51n, false, 'narxi qancha?'], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, NONE)).toEqual({
      ok: false,
      reason: 'anchor_superseded',
    });
  });

  /*
   * A reply of 22:30 waited for the morning; he wrote «??» at 23:00 and the AI's newer reply went at once. At 08:30 the
   * older one was cancelled with «o'zingiz javob berdingiz» to a person who had written nothing (the third check, 7). It is
   * cancelled still — the customer has been answered — and the reason says by whom.
   */
  it('a newer reply of the AI’s own ends an older one — as the AI’s, never as a person’s', () => {
    const ours = (...ids: bigint[]) => ({ forgivenOut: new Set<bigint>(), ownSent: new Set(ids), question: null, closing: false });
    const byAgent = { ok: false, reason: 'agent_replied' };
    expect(liveHeadVerdict(head([[52n, true, 'Yukingiz yo‘lda.'], [51n, false, '??'], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, ours(52n))).toEqual(byAgent);
    // A person's line beside it, newer or older than the AI's: he answered, and that is what the card says.
    for (const lines of [
      [[53n, true, 'keldi'], [52n, true, 'Yukingiz yo‘lda.'], [50n, false, 'yukim?']],
      [[53n, true, 'Yukingiz yo‘lda.'], [52n, true, 'keldi'], [50n, false, 'yukim?']],
    ] as [bigint, boolean, string][][]) {
      const agentLine = lines.find(([, , text]) => text === 'Yukingiz yo‘lda.')![0];
      expect(liveHeadVerdict(head(lines), 50n, isNudge, LIMIT, ours(agentLine))).toEqual({ ok: false, reason: 'human_replied' });
    }
    // A question of his own that the AI's newer reply answered: his question is why the older one is not sent.
    expect(liveHeadVerdict(head([[52n, true, 'Ha.'], [51n, false, 'narxi qancha?'], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, ours(52n))).toEqual({
      ok: false,
      reason: 'anchor_superseded',
    });
    // What the head forgives it still forgives, the agent's or not (this turn's own earlier part).
    expect(
      liveHeadVerdict(head([[51n, true, 'Salom!'], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, { forgivenOut: new Set([51n]), ownSent: new Set([51n]), question: null, closing: false }),
    ).toEqual({ ok: true });
  });

  it('a photo, a voice note or a file after the question asks anew — its text is empty, not a nudge (S4)', () => {
    expect(liveHeadVerdict(head([[51n, false, '', true], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, NONE)).toEqual({
      ok: false,
      reason: 'anchor_superseded',
    });
    // «??» with a photo is still a photo.
    expect(liveHeadVerdict(head([[51n, false, '??', true], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, NONE)).toMatchObject({
      reason: 'anchor_superseded',
    });
    // A sticker reaches the head as no media (the adapter's rule): the «👍» it stands for.
    expect(liveHeadVerdict(head([[51n, false, ''], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, NONE)).toEqual({ ok: true });
  });

  it('a deleted anchor is noticed when the head reaches back to its place (S6)', () => {
    // Only older lines, or nothing at all: the question is gone.
    expect(liveHeadVerdict(head([[49n, true, 'salom']]), 50n, isNudge, LIMIT, NONE)).toEqual({ ok: false, reason: 'anchor_gone' });
    expect(liveHeadVerdict([], 50n, isNudge, LIMIT, NONE)).toEqual({ ok: false, reason: 'anchor_gone' });
    // Gone behind a nudge: «??» newer, the older line present, the anchor between them missing.
    expect(liveHeadVerdict(head([[52n, false, '??'], [49n, true, 'salom']]), 50n, isNudge, LIMIT, NONE)).toEqual({
      ok: false,
      reason: 'anchor_gone',
    });
    // A short head that holds it is fine.
    expect(liveHeadVerdict(head([[51n, false, '??'], [50n, false, 'yukim?']]), 50n, isNudge, LIMIT, NONE)).toEqual({ ok: true });
    // A FULL head of newer nudges cannot see that far back — the newer lines decide.
    expect(liveHeadVerdict(head([[53n, false, '??'], [52n, false, '!!'], [51n, false, '??']]), 50n, isNudge, 3, NONE)).toEqual({
      ok: true,
    });
  });

  /*
   * A reply whose anchor moved over «Xo‘p, kutaman» still answers the line BEFORE it (third check, R1): that line is the
   * one the head must hold. Asked of the anchor, a «kutaman» the customer took back would throw away the price he waits
   * for, and a question he deleted would be answered.
   */
  it('a reply moved over a line that asked nothing looks for the question it answers, not for that line', () => {
    const moved = { ...NONE, question: 50n };
    expect(liveHeadVerdict(head([[51n, false, 'Xo‘p, kutaman'], [50n, false, 'narxi?']]), 51n, isNudge, LIMIT, moved)).toEqual({ ok: true });
    // «kutaman» deleted, the question stands: the reply goes.
    expect(liveHeadVerdict(head([[50n, false, 'narxi?'], [49n, true, 'salom']]), 51n, isNudge, LIMIT, moved)).toEqual({ ok: true });
    // The question deleted, «kutaman» stands: nobody asks it any more.
    expect(liveHeadVerdict(head([[51n, false, 'Xo‘p, kutaman'], [49n, true, 'salom']]), 51n, isNudge, LIMIT, moved)).toEqual({
      ok: false,
      reason: 'anchor_gone',
    });
    // What came AFTER the line it rests on still decides as it always did.
    expect(liveHeadVerdict(head([[52n, false, 'narxi qancha?'], [51n, false, 'Xo‘p, kutaman'], [50n, false, 'narxi?']]), 51n, isNudge, LIMIT, moved)).toEqual({
      ok: false,
      reason: 'anchor_superseded',
    });
  });
});

describe('the night (his Q14 ⭐)', () => {
  it('knows Tashkent night', () => {
    expect(isTashkentNight(new Date('2026-10-24T17:30:00Z'))).toBe(true); // 22:30
    expect(isTashkentNight(new Date('2026-10-24T03:30:00Z'))).toBe(false); // 08:30
  });

  it('sends at once by day, at night only when the customer wrote within two hours', () => {
    const night = new Date('2026-10-24T18:00:00Z'); // 23:00 Tashkent
    expect(releaseAt(now, null, 'default')).toEqual(now);
    expect(releaseAt(night, new Date(night.getTime() - 30 * 60_000), 'default')).toEqual(night);
    expect(releaseAt(night, new Date(night.getTime() - 3 * 3_600_000), 'default')).toEqual(new Date('2026-10-25T03:30:00Z'));
    expect(nextTashkentMorning(new Date('2026-10-25T01:00:00Z'))).toEqual(new Date('2026-10-25T03:30:00Z'));
  });
});

/**
 * An agent-sourced lead's chat (the merge review): the client-finding agent's
 * playbook window, Monday-Saturday 10:00-17:00 Tashkent, no Sunday, Friday
 * 12:00-14:00 avoided — and no «wrote within two hours» exception. Every date
 * below is a literal wall-clock moment, never computed from the rule.
 */
describe('the agent lead window (clientScrapper playbook §2.2-§2.3)', () => {
  const T = (iso: string) => new Date(`${iso}+05:00`);

  it('is open Monday-Saturday 10:00-17:00 and nowhere else', () => {
    expect(inAgentLeadWindow(T('2026-10-27T10:00:00'))).toBe(true); // Tuesday, the first minute
    expect(inAgentLeadWindow(T('2026-10-27T16:59:59'))).toBe(true);
    expect(inAgentLeadWindow(T('2026-10-27T17:00:00'))).toBe(false); // the last minute is 16:59
    expect(inAgentLeadWindow(T('2026-10-27T09:59:59'))).toBe(false);
    expect(inAgentLeadWindow(T('2026-10-31T11:00:00'))).toBe(true); // Saturday
    expect(inAgentLeadWindow(T('2026-11-01T11:00:00'))).toBe(false); // Sunday
    expect(inAgentLeadWindow(T('2026-10-30T12:30:00'))).toBe(false); // Friday prayer
    expect(inAgentLeadWindow(T('2026-10-30T14:00:00'))).toBe(true);
    expect(inAgentLeadWindow(T('2026-10-29T12:30:00'))).toBe(true); // Thursday has no break
  });

  it('holds to the next opening: tomorrow 10:00, Monday after Saturday evening, 14:00 on a Friday noon', () => {
    // The review's probe: Thursday 19:56, the customer wrote half an hour ago — Friday 10:00, not «now».
    const probe = T('2026-10-29T19:56:00');
    expect(releaseAt(probe, new Date(probe.getTime() - 30 * 60_000), 'agent_lead')).toEqual(T('2026-10-30T10:00:00'));
    // …where every other chat goes at once (it is not yet 22:00).
    expect(releaseAt(probe, new Date(probe.getTime() - 30 * 60_000), 'default')).toEqual(probe);
    expect(nextAgentLeadWindow(T('2026-10-27T08:00:00'))).toEqual(T('2026-10-27T10:00:00'));
    expect(nextAgentLeadWindow(T('2026-10-31T17:30:00'))).toEqual(T('2026-11-02T10:00:00')); // Sat → Mon
    expect(nextAgentLeadWindow(T('2026-11-01T12:00:00'))).toEqual(T('2026-11-02T10:00:00')); // Sun → Mon
    expect(nextAgentLeadWindow(T('2026-10-30T12:10:00'))).toEqual(T('2026-10-30T14:00:00'));
    expect(nextAgentLeadWindow(T('2026-10-30T23:00:00'))).toEqual(T('2026-10-31T10:00:00')); // Fri night → Sat
    // Inside the window it is now — to the millisecond.
    const open = T('2026-10-28T11:22:33');
    expect(releaseAt(open, null, 'agent_lead')).toEqual(open);
  });

  it('the send step waits on it too — `agent_window`, never the night’s two-hour exception', () => {
    const evening = T('2026-10-29T19:56:00');
    const f = {
      ...facts,
      now: evening,
      anchorSentAt: new Date(evening.getTime() - 30 * 60_000),
      lastInboundAt: new Date(evening.getTime() - 30 * 60_000),
      sendWindow: 'agent_lead' as const,
    };
    const pressed = { ...row, queuedAt: new Date(evening.getTime() - 60_000) };
    expect(agentSendVerdict(pressed, f)).toEqual({ ok: false, final: false, reason: 'agent_window', until: T('2026-10-30T10:00:00') });
    expect(agentSendVerdict(pressed, { ...f, sendWindow: 'default' })).toEqual({ ok: true });
    // Inside the window nothing changes.
    expect(agentSendVerdict(row, { ...facts, sendWindow: 'agent_lead' })).toEqual({ ok: true });
  });
});

describe('runAgentStep', () => {
  function fakeTg(over: Partial<AgentTelegram> = {}): AgentTelegram & { calls: string[] } {
    const calls: string[] = [];
    return {
      calls,
      history: async () => {
        calls.push('history');
        return [{ id: 50n, out: false, text: 'yukim?', media: false }];
      },
      readHistory: async () => void calls.push('read'),
      setTyping: async () => void calls.push('typing'),
      markUnread: async () => void calls.push('unread'),
      send: async () => {
        calls.push('send');
        return { tgMessageId: 77n };
      },
      upload: async () => {
        calls.push('upload');
        return 'handle';
      },
      sendFile: async () => {
        calls.push('sendFile');
        return { tgMessageId: 78n };
      },
      ...over,
    };
  }
  const store = (claim = true) => ({ facts: async () => facts, fileFor: async () => 'file_missing' as const, claimSend: async () => claim });
  const deps = (tg: AgentTelegram, claim = true) => ({
    tg,
    store: store(claim),
    classify: tgErrorKind,
    isNudge,
    now: () => now,
    random: () => 0,
  });

  it('walks verify → read → typing → send', async () => {
    const tg = fakeTg();
    expect(await runAgentStep(row, deps(tg))).toMatchObject({ kind: 'advance', step: 'read' });
    expect(await runAgentStep({ ...row, step: 'read' }, deps(tg))).toMatchObject({
      kind: 'advance',
      step: 'typing',
      readDone: true,
    });
    expect(await runAgentStep({ ...row, step: 'typing', readDone: true }, deps(tg))).toMatchObject({
      kind: 'advance',
      step: 'send',
      typingCount: 1,
    });
    expect(await runAgentStep({ ...row, step: 'send', readDone: true }, deps(tg))).toEqual({
      kind: 'sent',
      tgMessageId: 77n,
    });
    expect(tg.calls).toEqual(['history', 'read', 'typing', 'history', 'send']);
  });

  it('cancels before the send when he answered on his phone, and asks to mark the chat unread', async () => {
    const tg = fakeTg({ history: async () => [{ id: 51n, out: true, text: 'keldi', media: false }] });
    expect(await runAgentStep({ ...row, step: 'send', readDone: true }, deps(tg))).toEqual({
      kind: 'cancel',
      reason: 'human_replied',
      markUnread: true,
    });
  });

  it('cancels when the AI’s own newer reply went meanwhile — and the reason is not «he answered himself» (7)', async () => {
    const tg = fakeTg({
      history: async () => [
        { id: 51n, out: true, text: 'Yukingiz yo‘lda.', media: false },
        { id: 50n, out: false, text: 'yukim?', media: false },
      ],
    });
    const d = { ...deps(tg), store: { facts: async () => ({ ...facts, ownSent: new Set([51n]) }), fileFor: async () => 'file_missing' as const, claimSend: async () => true } };
    expect(await runAgentStep(row, d)).toEqual({ kind: 'cancel', reason: 'agent_replied', markUnread: false });
    expect(tg.calls).not.toContain('send');
  });

  it('cancels when the live head no longer holds the question (S6)', async () => {
    const tg = fakeTg({ history: async () => [{ id: 49n, out: true, text: 'salom', media: false }] });
    expect(await runAgentStep(row, deps(tg))).toEqual({ kind: 'cancel', reason: 'anchor_gone', markUnread: false });
    expect(tg.calls).not.toContain('send');
  });

  it('never sends when the claim was lost (the agent went off between ticks)', async () => {
    const tg = fakeTg();
    expect(await runAgentStep({ ...row, step: 'send' }, deps(tg, false))).toMatchObject({ kind: 'cancel' });
    expect(tg.calls).not.toContain('send');
  });

  it('the claim and the send are ONE turn of the account’s send slot, taken after the live head (S12)', async () => {
    const tg = fakeTg();
    const order: string[] = [];
    const turns: { peerId: bigint; headAt: Date }[] = [];
    let clock = now.getTime();
    const turn: SendTurn = async (t, send) => {
      turns.push(t);
      order.push(`turn after ${tg.calls.join(',')}`);
      const out = await send();
      order.push(`turn done after ${tg.calls.join(',')}`);
      return out;
    };
    const d = {
      ...deps(tg),
      store: { facts: async () => facts, fileFor: async () => 'file_missing' as const, claimSend: async () => (order.push('claim'), true) },
      sendTurn: turn,
      now: () => new Date((clock += 1000)),
    };
    expect(await runAgentStep({ ...row, step: 'send', readDone: true }, d)).toEqual({ kind: 'sent', tgMessageId: 77n });
    // The head outside the slot; the claim and the send inside it, in that order.
    expect(order).toEqual(['turn after history', 'claim', 'turn done after history,send']);
    // The head's instant is taken BEFORE the call: a send that left while it was on its way counts against it.
    expect(turns).toEqual([{ peerId: row.peerId, headAt: new Date(now.getTime() + 2000) }]);
  });

  it('a turn the slot refuses makes no claim and no send — the row waits and reads its head again', async () => {
    const tg = fakeTg();
    let claimed = false;
    const until = new Date(now.getTime() + 5_000);
    const held: SendTurn = async () => ({ kind: 'wait', nextStepAt: until, reason: 'slot_held' });
    const d = {
      ...deps(tg),
      store: { facts: async () => facts, fileFor: async () => 'file_missing' as const, claimSend: async () => (claimed = true) },
      sendTurn: held,
    };
    expect(await runAgentStep({ ...row, step: 'send', readDone: true }, d)).toEqual({
      kind: 'wait',
      nextStepAt: until,
      reason: 'slot_held',
    });
    expect(claimed).toBe(false);
    expect(tg.calls).toEqual(['history']);
  });

  it('classifies every Telegram answer to the send', async () => {
    const send = (err: Error) => runAgentStep({ ...row, step: 'send' }, deps(fakeTg({ send: async () => Promise.reject(err) })));
    expect(await send(tgError('RANDOM_ID_DUPLICATE'))).toEqual({ kind: 'sent', tgMessageId: null });
    expect(await send(tgError('PEER_FLOOD'))).toMatchObject({ kind: 'failed', error: { kind: 'restricted', pause: 'peer_flood' } });
    expect(await send(tgError('USER_IS_BLOCKED'))).toMatchObject({ kind: 'failed', error: { kind: 'recipient_final' } });
    const flood = new FloodWaitError({ request: new Api.messages.SendMessage({ peer: 'me', message: 'x' }), capture: 30 });
    expect(await send(flood)).toMatchObject({ kind: 'flooded', seconds: 30 });
    expect(await send(new Error('Request timed out'))).toMatchObject({ kind: 'unknown' });
  });

  describe('a PDF part (stage 4)', () => {
    const pdf = { fileName: 'taklif.pdf', contentType: 'application/pdf', bytes: Buffer.from('%PDF-') };
    const fileRow = { ...row, step: 'send' as const, readDone: true, body: 'Narx taklifi', file: { offerId: 'o', attachmentId: 'a' } };
    const withFile = (tg: AgentTelegram, got: typeof pdf | 'offer_gone' | 'file_missing' = pdf, onClaim: () => void = () => {}) => ({
      ...deps(tg),
      store: {
        facts: async () => facts,
        fileFor: async () => got,
        claimSend: async () => {
          onClaim();
          return true;
        },
      },
    });

    it('is uploaded before the claim, then sent as a file — never as a text', async () => {
      const tg = fakeTg();
      expect(await runAgentStep(fileRow, withFile(tg, pdf, () => tg.calls.push('claim')))).toEqual({ kind: 'sent', tgMessageId: 78n });
      expect(tg.calls).toEqual(['history', 'upload', 'claim', 'sendFile']);
    });

    it('a paper whose offer no longer stands, or whose bytes are gone, is not sent', async () => {
      for (const reason of ['offer_gone', 'file_missing'] as const) {
        const tg = fakeTg();
        expect(await runAgentStep(fileRow, withFile(tg, reason))).toMatchObject({ kind: 'cancel', reason });
        expect(tg.calls).toEqual(['history']);
      }
    });

    it('an upload that failed is an ordinary retry — never «maybe sent»; a flood is the account’s', async () => {
      const upload = (err: Error) => {
        let claimed = false;
        const tg = fakeTg({ upload: async () => Promise.reject(err) });
        return runAgentStep(fileRow, withFile(tg, pdf, () => (claimed = true))).then((out) => ({ out, claimed }));
      };
      expect(await upload(new Error('Request timed out'))).toMatchObject({ out: { kind: 'wait', reason: 'file_not_uploaded' }, claimed: false });
      const flood = new FloodWaitError({ request: new Api.messages.SendMessage({ peer: 'me', message: 'x' }), capture: 30 });
      expect(await upload(flood)).toMatchObject({ out: { kind: 'flooded', seconds: 30, method: 'upload.SaveFilePart' }, claimed: false });
      expect(await upload(tgError('PEER_FLOOD'))).toMatchObject({ out: { kind: 'failed' }, claimed: false });
    });
  });
});

describe('the send slot asks again when a send’s turn comes (S12’s follow-up)', () => {
  const clear = { now, floodUntil: null, restrictedAt: null, peerSentAt: null };
  const headAt = new Date(now.getTime() - 1_500);

  it('lets a turn go when nothing ahead of it changed what it knows', () => {
    expect(slotHold(clear, headAt)).toBeNull();
    expect(slotHold(clear, null)).toBeNull();
    // A send to this chat BEFORE the head was read is in the head.
    expect(slotHold({ ...clear, peerSentAt: new Date(headAt.getTime() - 1) }, headAt)).toBeNull();
  });

  it('a wait the send ahead met holds every turn, a person’s and the agent’s, until it ends', () => {
    const until = new Date(now.getTime() + 300_000);
    expect(slotHold({ ...clear, floodUntil: until }, headAt)).toEqual({ reason: 'flood_wait', until });
    expect(slotHold({ ...clear, floodUntil: until }, null)).toEqual({ reason: 'flood_wait', until });
    expect(slotHold({ ...clear, floodUntil: new Date(now.getTime() - 1) }, null)).toBeNull();
  });

  it('a restriction the send ahead met holds every turn until the guard row has it — and not for ever', () => {
    const restrictedAt = new Date(now.getTime() - 1_000);
    expect(slotHold({ ...clear, restrictedAt }, null)).toMatchObject({ reason: 'slot_held' });
    expect(slotHold({ ...clear, restrictedAt }, headAt)).toMatchObject({ reason: 'slot_held' });
    const stale = new Date(now.getTime() - AGENT_LIMITS.slotRestrictedHoldMs - 1);
    expect(slotHold({ ...clear, restrictedAt: stale }, null)).toBeNull();
  });

  it('a person’s reply to the same chat that left after the agent read its head holds the agent’s turn', () => {
    const peerSentAt = new Date(headAt.getTime() + 1_200);
    expect(slotHold({ ...clear, peerSentAt }, headAt)).toEqual({
      reason: 'slot_held',
      until: new Date(now.getTime() + AGENT_LIMITS.slotRetryMs),
    });
    // A person's own reply is never held for the chat's other sends.
    expect(slotHold({ ...clear, peerSentAt }, null)).toBeNull();
  });
});

describe('what a Telegram error means for the account (ban-1)', () => {
  it('reads the errors gramjs builds', () => {
    expect(tgErrorKind(tgError('PEER_FLOOD'))).toMatchObject({ kind: 'restricted', pause: 'peer_flood' });
    expect(tgErrorKind(tgError('USER_RESTRICTED'))).toMatchObject({ kind: 'restricted', pause: 'restricted' });
    expect(tgErrorKind(tgError('FROZEN_METHOD_INVALID'))).toMatchObject({ kind: 'restricted', pause: 'frozen' });
    expect(tgErrorKind(tgError('AUTH_KEY_DUPLICATED'))).toMatchObject({ kind: 'session' });
    expect(tgErrorKind(tgError('USER_PRIVACY_RESTRICTED'))).toMatchObject({ kind: 'recipient_final' });
    expect(tgErrorKind(tgError('MESSAGE_TOO_LONG'))).toMatchObject({ kind: 'message_final' });
    expect(tgErrorKind(new Error('getaddrinfo EAI_AGAIN postgres'))).toMatchObject({ kind: 'db' });
  });

  it('gates every claim on the switch, the pause and the wait', () => {
    expect(pumpGate({ sendingEnabled: true, pausedAt: null, floodUntil: null, now })).toEqual({ ok: true });
    expect(pumpGate({ sendingEnabled: false, pausedAt: null, floodUntil: null, now })).toMatchObject({ reason: 'sending_disabled' });
    expect(pumpGate({ sendingEnabled: true, pausedAt: now, floodUntil: null, now })).toMatchObject({ reason: 'account_paused' });
    expect(
      pumpGate({ sendingEnabled: true, pausedAt: null, floodUntil: new Date(now.getTime() + 1000), now }),
    ).toMatchObject({ reason: 'flood_wait' });
  });

  it('reads gramjs’s own sleep line', () => {
    expect(parseFloodSleep('Sleeping for 12s on flood wait (Caused by messages.SendMessage)')).toEqual({
      seconds: 12,
      method: 'messages.SendMessage',
    });
    expect(parseFloodSleep('Connecting to 149.154.167.51')).toBeNull();
  });
});

describe('draftWorthy (fit-1)', () => {
  const m = (text: string | null, media: string | null = null) => ({ text, media });
  it('no run for stickers, photos without a caption, a closing after our statement', () => {
    expect(draftWorthy([m(null, 'sticker')], false)).toEqual({ worthy: false, reason: 'media_only' });
    expect(draftWorthy([m('rahmat'), m('👍')], false)).toEqual({ worthy: false, reason: 'closing' });
    expect(draftWorthy([m('ok')], true)).toEqual({ worthy: true, greetingOnly: false });
  });
  it('no run of the model for voice or Pashto; «are you a bot» is answered by a run since stage 1a (his 1 b)', () => {
    expect(draftWorthy([m(null, 'voice')], false)).toMatchObject({ reason: 'voice_only', notice: true });
    expect(draftWorthy([m('ستاسو بار څه وخت راځي')], false)).toMatchObject({ reason: 'pashto', notice: true });
    // DELIBERATE EDIT (stage 1a P3): the honest line is put in front of the run's reply (run `withBotAnswer`).
    expect(draftWorthy([m('Siz botmisiz?')], false)).toEqual({ worthy: true, greetingOnly: false });
  });
  it('a greeting-only burst is marked so the worker waits for the question', () => {
    expect(draftWorthy([m('Assalomu alaykum')], false)).toEqual({ worthy: true, greetingOnly: true });
    expect(draftWorthy([m('Assalomu alaykum'), m('5 kub yuk bor, qancha bo‘ladi?')], false)).toEqual({
      worthy: true,
      greetingOnly: false,
    });
  });
});

describe('eligibleForRun (§17.4)', () => {
  const f: EligibilityFacts = {
    now,
    agentOn: true,
    sessionConfirmed: true,
    listenerCurrent: true,
    accountPaused: false,
    privateUser: true,
    hasOwner: true,
    ruleExcluded: false,
    peerIsStaff: false,
    muted: false,
    humanActive: false,
    anchorIsNewest: true,
    anchorSentAt: new Date(now.getTime() - 60_000),
    anchorMaxAgeMs: AGENT_LIMITS.anchorMaxAgeMs,
    anchorAutoSent: false,
    lastOutAt: null,
    lastTurnAt: null,
    peerTypingAt: null,
    loop: false,
  };
  it('passes a fresh customer question', () => expect(eligibleForRun(f)).toEqual({ ok: true }));
  it.each([
    [{ agentOn: false }, 'agent_off'],
    [{ sessionConfirmed: false }, 'session_not_confirmed'],
    [{ listenerCurrent: false }, 'listener_behind'],
    [{ peerIsStaff: true }, 'staff_peer'],
    [{ humanActive: true }, 'human_active'],
    [{ anchorAutoSent: true }, 'auto_sent'],
    [{ lastOutAt: new Date(now.getTime() - 62_000) }, 'echo'],
    // Stage 1a P2: the chat loop detector replaced «the same line again» (`repeat`, which stopped the FIRST «Salom?»).
    [{ loop: true }, 'loop'],
    [{ anchorSentAt: new Date(now.getTime() - 25 * 3_600_000) }, 'too_old'],
  ] as const)('refuses %o → %s', (patch, reason) => {
    expect(eligibleForRun({ ...f, ...patch })).toEqual({ ok: false, reason });
  });

  it('a line seconds after ours is an echo — unless he was seen typing after ours (the merged-tree seam review, finding 7)', () => {
    const ours = new Date(f.anchorSentAt.getTime() - 3_000);
    // No typing seen, or a stamp from before our line: the 5-second echo, as before.
    expect(eligibleForRun({ ...f, lastOutAt: ours, peerTypingAt: null })).toEqual({ ok: false, reason: 'echo' });
    expect(eligibleForRun({ ...f, lastOutAt: ours, peerTypingAt: new Date(ours.getTime() - 1) })).toEqual({ ok: false, reason: 'echo' });
    // Typing at or after our line: a person answered — a robot never types (J8's principle).
    expect(eligibleForRun({ ...f, lastOutAt: ours, peerTypingAt: new Date(ours.getTime() + 1_000) })).toEqual({ ok: true });
    expect(eligibleForRun({ ...f, lastOutAt: ours, peerTypingAt: ours })).toEqual({ ok: true });
  });

  it('…after our reply BEGAN: a reply of two messages is answered from its first one on (review of the fixes, SEND-6)', () => {
    const last = new Date(f.anchorSentAt.getTime() - 3_000);
    const began = new Date(last.getTime() - 13_000);
    const turn = { ...f, lastOutAt: last, lastTurnAt: began };
    expect(eligibleForRun({ ...turn, peerTypingAt: new Date(last.getTime() - 1_000) })).toEqual({ ok: true });
    expect(eligibleForRun({ ...turn, peerTypingAt: began })).toEqual({ ok: true });
    // Typed before we said anything: it is no sign of an answer to what we said.
    expect(eligibleForRun({ ...turn, peerTypingAt: new Date(began.getTime() - 1) })).toEqual({ ok: false, reason: 'echo' });
    expect(eligibleForRun({ ...turn, peerTypingAt: null })).toEqual({ ok: false, reason: 'echo' });
  });
});
