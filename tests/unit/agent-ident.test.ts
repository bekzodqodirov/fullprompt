// FIRST: the components compile to the classic `React.createElement`.
import '../fixtures/react-global';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NIGHT_SILENT_TYPES, sendsSilently } from '@/modules/platform/notifications/night';
import { UNMUTABLE_TYPES } from '@/modules/platform/notifications/mutes';
import { AgentWaitingBubble, agentWaitingText } from '@/components/agent-waiting-bubble';
import { renderDraftCard, type DraftRow } from '@/modules/wms/agent/card-io';
import { OPEN_CALC_CAP_PEOPLE } from '@/modules/platform/settings/calc-cap';
import { ownerQuestionReminderText } from '@/modules/wms/agent/jobs';

/**
 * The final review's identity/owner package (K28 …), as pure checks: what
 * the owner was promised and what a table or a function says, with no
 * database. The behaviour behind a database lives in
 * `tests/integration/agent-ident.integration.test.ts`.
 */

/** A Tashkent wall-clock time as the instant it is (UTC+5, no daylight saving). */
const tk = (local: string) => new Date(`${local}:00+05:00`);

describe('the agent’s cards at night (K28, his first-set 6 ⭐a)', () => {
  const night = tk('2026-10-25T02:00');
  const lateEvening = tk('2026-10-24T22:00');
  const morning = tk('2026-10-25T08:00');

  it('a draft, a stranger, a calc answer and a notice arrive WITHOUT a sound 22:00-08:00 — and ring by day', () => {
    for (const type of ['AgentDraft', 'AgentStranger', 'AgentCalcAnswered', 'AgentNotice']) {
      expect(sendsSilently(type, {}, night), type).toBe(true);
      expect(sendsSilently(type, {}, lateEvening), `${type} at 22:00`).toBe(true);
      expect(sendsSilently(type, {}, morning), `${type} at 08:00`).toBe(false);
    }
  });

  it('the three alarms stay LOUD at any hour — their silence costs the account', () => {
    for (const type of ['AgentForcedOff', 'TgAccountPaused', 'AgentCapReached']) {
      expect(sendsSilently(type, {}, night), type).toBe(false);
      expect(NIGHT_SILENT_TYPES.has(type), type).toBe(false);
    }
  });

  it('every night-silent agent type is one of the agent’s own cards — nothing else learned a quiet night', () => {
    const agentTypes = new Set<string>(UNMUTABLE_TYPES);
    // The quiet nights that are NOT the agent's, each added by its own round on purpose: the advert lead
    // (0113), and a client's own ✅ / ❌ under their cargo (0144 — customers press it whenever the push
    // reaches them, and nothing about a lot can be corrected at midnight). A type that is neither on this
    // list nor one of the agent's cards learned a quiet night by accident.
    // And «🧾 Tax refund» (0153, §J6): its sweep runs round the clock, the ring waits for the morning.
    const others = new Set(['InboundLeadArrived', 'ClientLotDisputed', 'ClientLotConfirmed', 'TaxRefundTruck']);
    for (const type of NIGHT_SILENT_TYPES) {
      if (others.has(type)) continue;
      expect(agentTypes.has(type), type).toBe(true);
    }
    for (const type of others) expect(NIGHT_SILENT_TYPES.has(type), type).toBe(true);
  });
});

describe('a card says why in words, never a code (K34, K26, K2)', () => {
  const row = (over: Record<string, unknown>) =>
    ({
      id: 'd',
      status: 'approved',
      kind: 'reply',
      finalBody: null,
      proposedBody: 'Yukingiz yo‘lda.',
      glossUz: null,
      needsOwner: false,
      ownerQuestion: null,
      actions: [],
      policy: {},
      actionStatus: null,
      actionError: null,
      ...over,
    }) as unknown as DraftRow;
  const outbox = (over: Record<string, unknown>) =>
    ({ status: 'failed', lastError: null, nextStepAt: new Date(), sentAt: null, ...over }) as never;

  it('a Telegram refusal of the send is a sentence — the code stays on the row for the log', () => {
    const text = renderDraftCard(row({}), outbox({ lastError: 'USER_IS_BLOCKED 400: USER_IS_BLOCKED (caused by messages.SendMessage)' }));
    expect(text).toContain('mijoz akkauntni bloklagan');
    expect(text).not.toContain('USER_IS_BLOCKED');
    const unknown = renderDraftCard(row({}), outbox({ lastError: 'Some gramjs stack trace 0x1f' }));
    expect(unknown).not.toContain('0x1f');
    expect(unknown).toContain('Telegram rad etdi');
  });

  it('a cancellation for a reason with no word of its own says «bekor qilindi», never the raw reason', () => {
    const text = renderDraftCard(row({}), outbox({ status: 'cancelled', lastError: 'weird_reason: details' }));
    expect(text).toContain('bekor qilindi');
    expect(text).not.toContain('weird_reason');
  });

  it('🙋 on another card cancels a waiting reply — and that card says so (K2)', () => {
    const text = renderDraftCard(row({}), outbox({ status: 'cancelled', lastError: 'taken_over: 🙋 he took the chat over for 24 hours' }));
    expect(text).toContain("suhbatni o'zingizga oldingiz");
  });

  it('a calculation the queue refused: the waiting draft and an approved one say the reason in words (K26)', () => {
    // The figure is the one the renderer read (`openCalcCapFor`, SPEC-P2-v2 §1.3) — the people's 20 here.
    const cap = { openCalcCap: OPEN_CALC_CAP_PEOPLE };
    const waiting = renderDraftCard(row({ status: 'pending', actionStatus: 'failed', actionError: 'too_many_open' }), null, [], cap);
    expect(waiting).toContain('20 ta ochiq so‘rov');
    expect(waiting).not.toContain('too_many_open');
    expect(waiting).not.toMatch(/Kartadan qo.lda yuboring/u);
    const approved = renderDraftCard(row({ actionStatus: 'failed', actionError: 'too_many_open' }), null, [], cap);
    expect(approved).toContain('20 ta ochiq so‘rov');
    // The seat's own number when that is the holder's cap — and with no cap read, words with no second constant.
    expect(renderDraftCard(row({ actionStatus: 'failed', actionError: 'too_many_open' }), null, [], { openCalcCap: 100 })).toContain('100 ta ochiq so‘rov');
    const unread = renderDraftCard(row({ actionStatus: 'failed', actionError: 'too_many_open' }), null);
    expect(unread).toContain('ochiq so‘rovlari chegaraga yetdi');
    expect(unread).not.toMatch(/\d+ ta ochiq/u);
    expect(approved).not.toContain('too_many_open');
    const thrown = renderDraftCard(row({ actionStatus: 'failed', actionError: 'relation "x" does not exist' }), null);
    expect(thrown).not.toContain('relation');
  });
});

describe('the waiting bubble keeps its label readable at 360 px (K34)', () => {
  it('the header wraps, and the cancel’s refusal takes a line of its own', () => {
    const html = renderToStaticMarkup(h(AgentWaitingBubble, { body: 'Javob', text: '🤖 08:30 da ketadi', action: h('span', { 'data-x': 1 }) }));
    const header = /<div class="([^"]*)"><span class="min-w-0 flex-1">/u.exec(html)?.[1] ?? '';
    expect(header, 're-anchor: the bubble header').not.toBe('');
    expect(header.split(/\s+/u)).toContain('flex-wrap');
    const button = readFileSync('src/components/agent-cancel-button.tsx', 'utf8');
    // The refusal is an item of the ROW (`contents`) on a whole line (`basis-full`), never beside the button.
    expect(button).toMatch(/<span className="contents">/u);
    expect(button).toMatch(/className="order-last basis-full[^"]*" data-testid="agent-cancel-error"/u);
  });

  it('the page’s cap hint says what it counts — every run, and what 0 does', () => {
    const uz = JSON.parse(readFileSync('messages/uz.json', 'utf8')) as { agentAi: Record<string, string> };
    expect(uz.agentAi.numDraftsHint).toBe('AI kuniga necha marta ishga tushadi (0 — umuman ishlamaydi).');
  });
});

describe('the thread names the hour a waiting reply was promised — and no other (the third check, 6)', () => {
  const LOCALES = ['ru', 'uz', 'en', 'zh-CN'] as const;
  const crm = (locale: string) =>
    (JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as { crm: Record<string, string> }).crm;
  /** The bundle's own words, as next-intl fills them. */
  const says = (locale: string) => (key: string, values?: Record<string, string>) =>
    (crm(locale)[key] ?? `MISSING ${key}`).replace('{time}', values?.time ?? '');
  const now = tk('2026-10-24T21:45');

  it('held to 08:30: the hour; Telegram’s «wait 40 minutes»: no hour in any language; due now: being sent', () => {
    const held = { nextStepAt: tk('2026-10-25T08:30'), promised: true };
    const flooded = { nextStepAt: tk('2026-10-24T22:25'), promised: false };
    const due = { nextStepAt: tk('2026-10-24T21:45'), promised: false };
    expect(agentWaitingText(held, says('uz'), now)).toBe('🤖 25.10 08:30 da ketadi');
    expect(agentWaitingText(flooded, says('uz'), now)).toBe('🤖 Navbatda — yuborish mumkin bo‘lishi bilan ketadi');
    for (const locale of LOCALES) {
      expect(agentWaitingText(held, says(locale), now), locale).toContain('08:30');
      const said = agentWaitingText(flooded, says(locale), now);
      expect(said, locale).not.toMatch(/MISSING|\d/u);
      // …and it is not «being sent»: nothing leaves for the next forty minutes.
      expect(said, locale).not.toBe(crm(locale).agentSending);
      expect(agentWaitingText(due, says(locale), now), locale).toBe(crm(locale).agentSending);
    }
  });
});

describe('his unanswered question’s reminder (K30, his 14)', () => {
  it('is a count — no customer, no code, no line of the chat', () => {
    const text = ownerQuestionReminderText(3);
    expect(text).toContain('30 daqiqa');
    expect(text).toContain('3 ta');
    expect(text).not.toMatch(/GS\d|«[^»]*»\s*:/u);
  });
});
