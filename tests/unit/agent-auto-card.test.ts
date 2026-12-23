import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';
import zh from '../../messages/zh-CN.json';
import { AUTO_DISARM_KEYS, ERROR_KEYS, autoDisarmKey } from '@/app/(protected)/suhbatlar/ai/labels';
import { buttonsFor, parseCallback } from '@/modules/platform/telegram/staff-bot';
import {
  AUTO_BAD_LINE,
  AUTO_DISARM_WORDS,
  AUTO_DISARMED_LINE,
  AUTO_PAUSED_LINE,
  AUTO_PRESS_WORDS,
  AUTO_APPROVED_PREFIX,
  AUTO_SENT_PREFIX,
  AUTO_TAKEN_BACK_PREFIX,
  AUTO_UNSEEN_LINE,
  autoCountingDown,
  autoDisarmWords,
  autoPayload,
  autoRefusalWords,
  withAutoLine,
} from '@/modules/wms/agent/auto-card';
import { autoTicksOf } from '@/modules/wms/agent/auto-categories';
import { AUTO_REFUSAL_WORDS } from '@/modules/wms/agent/auto-gate';
import { FORCED_OFF_REASONS } from '@/modules/wms/agent/forced-off';
import { AUTO_CONFIG_WORDS, AUTO_FEEDBACK_WORDS, STOP_AUTO_WORDS, copyRang, countdownMayRide, type AutoCardState } from '@/modules/wms/agent/auto-send';
import { autoArmedWords, autoMediaWords, autoTodayWords } from '@/modules/wms/agent/bot-door';
import { cardExtra, POLICY_WORDS } from '@/modules/wms/agent/card';
import { renderDraftCardFull, type DraftRow } from '@/modules/wms/agent/card-io';

/**
 * «O'zi yuborish» on the card he reads and presses (docs/AI-SOTUVCHI.md
 * §18.3): the line its status carries per state, the payload the keyboard is
 * drawn from, the keyboard per state, and every button the parser takes.
 * Pure — the doors behind them are `agent-auto.integration.test.ts`.
 */

/** A Tashkent wall-clock time as the instant it is (UTC+5, no daylight saving). */
const tk = (local: string) => new Date(`${local}:00+05:00`);
const DUE = tk('2026-11-11T14:32');
const ID = '0193f0aa-0000-7000-8000-000000000001';

const auto = (over: Partial<AutoCardState>): AutoCardState => ({
  state: 'waiting',
  dueAt: DUE,
  outcome: null,
  reasons: [],
  feedback: null,
  ...over,
});

const row = (over: Record<string, unknown>) =>
  ({
    id: ID,
    status: 'pending',
    kind: 'reply',
    blocked: false,
    finalBody: null,
    proposedBody: 'Ha, Xitoydan olib kelamiz. Qanday yuk?',
    glossUz: null,
    needsOwner: false,
    ownerQuestion: null,
    actions: [],
    policy: { card: { customerLabel: 'GS777 · Ali', lastOut: null, customerLines: ['14:29 Xitoydan olib kelasizmi?'] } },
    actionStatus: null,
    actionError: null,
    decidedBy: null,
    updatedAt: tk('2026-11-11T14:30'),
    ...over,
  }) as unknown as DraftRow;

const pending = { status: 'pending', finalBody: null };
const labels = (rows: ReturnType<typeof buttonsFor>) => (rows ?? []).map((r) => r.map((b) => b.text));
const data = (rows: ReturnType<typeof buttonsFor>) => (rows ?? []).flat().map((b) => ('callback_data' in b ? b.callback_data : ''));

describe('the status line per state (auto-card `withAutoLine`)', () => {
  it('counting down: the timer in Tashkent time, above whatever the pending line says', () => {
    expect(withAutoLine(null, auto({}), pending, true)).toBe('⏱ 14:32 da o‘zi ketadi — to‘xtatish uchun ⏸ bosing.');
    expect(withAutoLine('⚠️ boshqa qator', auto({}), pending, true)).toBe('⏱ 14:32 da o‘zi ketadi — to‘xtatish uchun ⏸ bosing.\n⚠️ boshqa qator');
  });

  it('no timer on a card with no ✅, on a draft he opened ✏️ on, or one carrying his own words', () => {
    expect(withAutoLine(null, auto({}), pending, false)).toBeNull();
    expect(withAutoLine(null, auto({}), { status: 'editing', finalBody: null }, true)).toBeNull();
    expect(withAutoLine(null, auto({}), { status: 'pending', finalBody: 'Mening matnim' }, true)).toBeNull();
    expect(autoCountingDown(auto({ dueAt: null }), pending, true)).toBe(false);
  });

  it('refused at the press: the gate’s reasons, each in its words — the card is his again', () => {
    const line = withAutoLine(null, auto({ state: 'refused', reasons: ['not_work_account', 'night'], outcome: 'not_work_account,night' }), pending, true);
    expect(line).toBe(`⏱ O‘zi ketmadi: ${AUTO_REFUSAL_WORDS.not_work_account}; ${AUTO_REFUSAL_WORDS.night} — o‘zingiz qaror qiling.`);
  });

  it('…and `decideDraft`’s refusal, a warning named by the policy’s own words, never a code', () => {
    expect(autoRefusalWords({ outcome: 'auto_warning:fingerprint', reasons: [] })).toBe(`${AUTO_PRESS_WORDS.auto_warning}: ${POLICY_WORDS.fingerprint}`);
    expect(autoRefusalWords({ outcome: 'stale_card', reasons: [] })).toBe(AUTO_PRESS_WORDS.stale_card);
    expect(autoRefusalWords({ outcome: 'policy_block:url,mention', reasons: [] })).toBe(AUTO_PRESS_WORDS.policy_block);
    // A gate refusal stored as codes alone (an older row) still reads as words.
    expect(autoRefusalWords({ outcome: 'too_long', reasons: [] })).toBe(AUTO_REFUSAL_WORDS.too_long);
    expect(autoRefusalWords({ outcome: 'no_such_code', reasons: [] })).toBe('sababi noma’lum');
    expect(autoRefusalWords({ outcome: null, reasons: [] })).toBe('sababi noma’lum');
    for (const code of ['auto_warning', 'stale_card', 'no_such_code']) expect(autoRefusalWords({ outcome: code, reasons: [] })).not.toContain(code);
  });

  it('⏸ and the layer’s «off» each say so on a live card; his own decision says nothing (its status speaks)', () => {
    expect(withAutoLine(null, auto({ state: 'stopped', outcome: 'pause' }), pending, true)).toBe(AUTO_PAUSED_LINE);
    expect(withAutoLine(null, auto({ state: 'stopped', outcome: 'disarmed' }), pending, true)).toBe(AUTO_DISARMED_LINE);
    expect(AUTO_PAUSED_LINE).toBe('⏸ To‘xtatildi — o‘zingiz qaror qilasiz.');
    for (const outcome of ['owner_send', 'owner_edit', 'owner_reject', 'owner_human']) {
      expect(withAutoLine('❌ Rad etildi.', auto({ state: 'stopped', outcome }), { status: 'rejected', finalBody: null }, false)).toBe('❌ Rad etildi.');
    }
    // A refused or paused row under a draft that is no longer live says nothing either.
    expect(withAutoLine('⌛ Muddati o‘tdi.', auto({ state: 'refused', outcome: 'night', reasons: ['night'] }), { status: 'expired', finalBody: null }, false)).toBe(
      '⌛ Muddati o‘tdi.',
    );
  });

  it('pressed: «🤖 O‘zi yuborildi (AI).» before the approved line of a reply that went, and his 👎 under it', () => {
    const approved = { status: 'approved', finalBody: null };
    // DELIBERATE EDIT (fix pass B, C6): the reply's outbox status is passed — «yuborildi» needs it to be 'sent'.
    expect(withAutoLine('✅ Yuborildi 11.11 14:33.', auto({ state: 'pressed' }), approved, false, 'sent')).toBe(`${AUTO_SENT_PREFIX} ✅ Yuborildi 11.11 14:33.`);
    expect(withAutoLine('✅ Yuborildi 11.11 14:33.', auto({ state: 'pressed', feedback: 'bad' }), approved, false, 'sent')).toBe(
      `${AUTO_SENT_PREFIX} ✅ Yuborildi 11.11 14:33.\n${AUTO_BAD_LINE}`,
    );
    expect(AUTO_BAD_LINE).toBe('👎 Xato deb belgilandi — bu suhbatda AI 30 kun o‘zi yozmaydi.');
  });

  it('a reply the machine pressed that never left — taken back, expired, failed: never «O‘zi yuborildi» (fix pass A)', () => {
    const approved = { status: 'approved', finalBody: null };
    for (const sendStatus of ['cancelled', 'expired', 'failed']) {
      expect(withAutoLine('✖ Yuborilmadi — o‘zingiz qaytarib oldingiz.', auto({ state: 'pressed' }), approved, false, sendStatus), sendStatus).toBe(
        `${AUTO_TAKEN_BACK_PREFIX} ✖ Yuborilmadi — o‘zingiz qaytarib oldingiz.`,
      );
    }
    // DELIBERATE EDIT (fix pass B, C6): «O‘zi yuborildi» for the reply that went and for no other — on its way,
    // Telegram's answer lost, no outbox row: the machine APPROVED it, and the base line says where it is.
    expect(withAutoLine('✅ Yuborildi 11.11 14:33.', auto({ state: 'pressed' }), approved, false, 'sent')).toBe(`${AUTO_SENT_PREFIX} ✅ Yuborildi 11.11 14:33.`);
    for (const sendStatus of ['agent', 'sending', 'unknown', null]) {
      expect(withAutoLine('✅ Tasdiqlandi · yuborilmoqda…', auto({ state: 'pressed' }), approved, false, sendStatus), String(sendStatus)).toBe(
        `${AUTO_APPROVED_PREFIX} ✅ Tasdiqlandi · yuborilmoqda…`,
      );
    }
    expect(AUTO_APPROVED_PREFIX).not.toMatch(/yuborildi/iu);
    expect(AUTO_TAKEN_BACK_PREFIX).not.toMatch(/yuborildi/iu);
  });

  it('a card that has not reached his Telegram yet says so instead of a clock — ⏸ still on it (fix pass A, C4)', () => {
    expect(withAutoLine(null, auto({ outcome: 'unseen' }), pending, true)).toBe(AUTO_UNSEEN_LINE);
    expect(AUTO_UNSEEN_LINE).not.toMatch(/\d\d:\d\d/u);
    expect(AUTO_UNSEEN_LINE).toContain('⏸');
  });

  it('on the page each of these lines asks its reader only for what that reader can do (review of the fixes, F14)', () => {
    // The card goes to the pair's Telegram; the page is read by others too, and it draws them neither ⏸ nor ✅.
    const page = (decides: boolean, over: Partial<AutoCardState>) => withAutoLine(null, auto(over), pending, true, null, 0, { decides });
    const unseen = page(false, { outcome: 'unseen' })!;
    expect(unseen).toContain('hali yetib bormadi');
    expect(unseen).not.toMatch(/Telegramingizga|⏸|\d\d:\d\d/u);
    expect(page(true, { outcome: 'unseen' })).toBe(`${unseen} To‘xtatish uchun ⏸ bosing.`);
    expect(page(true, {})).toBe('⏱ 14:32 da o‘zi ketadi — to‘xtatish uchun ⏸ bosing.');
    expect(page(false, {})).toBe('⏱ 14:32 da o‘zi ketadi.');
    for (const over of [
      { state: 'refused', reasons: ['night'], outcome: 'night' },
      { state: 'stopped', outcome: 'pause' },
      { state: 'stopped', outcome: 'disarmed' },
    ] satisfies Partial<AutoCardState>[]) {
      expect(page(true, over), over.outcome).toBe(withAutoLine(null, auto(over), pending, true));
      expect(page(true, over), over.outcome).toContain('o‘zingiz qaror qil');
      expect(page(false, over), over.outcome).toMatch(/^[⏱⏸] O‘zi ketmadi: .+\.$|^⏸ To‘xtatildi\.$|^⏸ O‘zi yuborish o‘chirildi\.$/u);
      expect(page(false, over), over.outcome).not.toContain('o‘zingiz qaror qil');
    }
  });

  it('no state (no row, an ineligible one, one migration behind): the line is the draft’s own', () => {
    expect(withAutoLine('x', null, pending, true)).toBe('x');
    expect(withAutoLine(null, undefined, pending, true)).toBeNull();
  });
});

describe('the card as rendered', () => {
  it('the first card carries the timer; the same row without a state is today’s card', () => {
    const text = renderDraftCardFull(row({}), null, [], { auto: auto({}) }).text;
    expect(text.split('\n')[1]).toBe('⏱ 14:32 da o‘zi ketadi — to‘xtatish uchun ⏸ bosing.');
    expect(renderDraftCardFull(row({}), null).text).not.toContain('o‘zi ketadi');
  });

  it('a card too long to show its reply never promises to send it', () => {
    const full = renderDraftCardFull(row({ proposedBody: 'Ш'.repeat(3800) }), null, [], { auto: auto({}) });
    expect(full.tooLong).toBe(true);
    expect(full.text).not.toContain('o‘zi ketadi');
  });
});

describe('the payload the keyboard is drawn from (card `cardExtra`, auto-card `autoPayload`)', () => {
  const extra = (a: AutoCardState | null, d = pending, sendable = true) =>
    cardExtra({ id: ID, body: 'x', actions: [], blocked: !sendable, live: d.status === 'pending' || d.status === 'editing', kind: 'reply', auto: autoPayload(a, d, sendable) });

  it('autoAt is the due time while it counts down — and null, written, otherwise (a refresh MERGES the payload)', () => {
    expect(extra(auto({})).autoAt).toBe(DUE.toISOString());
    for (const a of [null, auto({ state: 'stopped', outcome: 'pause' }), auto({ state: 'refused', outcome: 'night', reasons: ['night'] })]) {
      const e = extra(a);
      expect(e).toHaveProperty('autoAt', null);
      expect(e).toMatchObject({ autoSent: false, autoBad: false });
    }
    expect(extra(auto({}), pending, false).autoAt).toBeNull();
    // A writer that passes no state at all still writes the keys.
    expect(cardExtra({ id: ID, body: 'x', actions: [], blocked: false, live: true, kind: 'reply' })).toMatchObject({
      autoAt: null,
      autoSent: false,
      autoBad: false,
      autoCancel: false,
    });
  });

  it('noEdit is written on every card, said or not: a payload is merged over the last one’s, so a key left out keeps ✏️ off the next draft too (third check, nit 2)', () => {
    const card = { id: ID, body: 'x', actions: [], blocked: false, live: true, kind: 'reply' };
    expect(cardExtra(card)).toHaveProperty('noEdit', false);
    expect(cardExtra({ ...card, noEdit: true })).toHaveProperty('noEdit', true);
  });

  it('autoSent once the machine pressed an approved reply, autoBad once he said 👎', () => {
    const approved = { status: 'approved', finalBody: null };
    expect(extra(auto({ state: 'pressed' }), approved, false)).toMatchObject({ autoAt: null, autoSent: true, autoBad: false });
    expect(extra(auto({ state: 'pressed', feedback: 'bad' }), approved, false)).toMatchObject({ autoSent: true, autoBad: true });
    // Pressed but the draft not approved (a row the reclaim has yet to settle): nothing to judge.
    expect(extra(auto({ state: 'pressed' }), pending)).toMatchObject({ autoSent: false });
  });

  it('autoCancel while the reply the machine approved can still be taken back — the web cancel’s own rule (fix pass A, C3)', () => {
    const approved = { status: 'approved', finalBody: null };
    const withOutbox = (o: { status: string; readDone: boolean } | null) =>
      cardExtra({ id: ID, body: 'x', actions: [], blocked: true, live: false, kind: 'reply', auto: autoPayload(auto({ state: 'pressed' }), approved, false, o) });
    expect(withOutbox({ status: 'agent', readDone: false })).toMatchObject({ autoSent: true, autoCancel: true });
    for (const o of [{ status: 'agent', readDone: true }, { status: 'sending', readDone: true }, { status: 'sent', readDone: true }, { status: 'cancelled', readDone: false }, null]) {
      expect(withOutbox(o), JSON.stringify(o)).toMatchObject({ autoSent: true, autoCancel: false });
    }
    // A person's own approval: no auto fields at all.
    expect(extra(null, approved, false)).toMatchObject({ autoSent: false, autoCancel: false });
  });

  it('both writers of a card’s payload hand it the auto state — createDraft and refreshAgentCard', () => {
    const io = readFileSync('src/modules/wms/agent/card-io.ts', 'utf8');
    const drafts = readFileSync('src/modules/wms/agent/drafts.ts', 'utf8');
    // The redraw hands the reply's outbox row too: ❌ «Bekor qilish» while it can still be taken back (fix pass A).
    // And since stage 1b P3 each copy is drawn in ITS reader's sight (law 4, `cardSightFor`) — `sight` follows `auto`.
    expect(io).toMatch(/auto: autoPayload\(auto, d, sendable, o \?\? null\)/u);
    expect(io).toMatch(/renderDraftCardFull\(d, o \?\? null, extraNotes, \{[^}]*\bauto, sight \}\)/u);
    expect(drafts).toMatch(/auto: autoPayload\(auto, row, sendable\)/u);
    expect(drafts).toMatch(/renderDraftCardFull\(row, null, \[\], \{[^}]*\bauto, sight \}\)/u);
    const page = readFileSync('src/modules/wms/agent/web-page.ts', 'utf8');
    // …and the page's own reads beside it (fix pass 1 — the cap and the landed card the bot's copy names too).
    // The page's card at its reader's own sight (stage 1b P3, law 4) — and with the state, written across lines.
    expect(page).toMatch(/renderDraftCardFull\(d, o, \[\], \{\s*surface: 'web',\s*auto,[^}]*\bsight: reader\.sight,?\s*\}\)/u);
  });
});

describe('the keyboard per state (staff-bot `agentButtons`)', () => {
  const base = { draftId: ID, digest: 'a1b2c3d4', live: true, blocked: false, kind: 'reply' };

  it('counting down: ⏸ first, then the same ✅ with its digest as «Hozir yubor», ✏️, ❌ 🙋', () => {
    const rows = buttonsFor('AgentDraft', { ...base, autoAt: DUE.toISOString() });
    expect(labels(rows)).toEqual([['⏸ To‘xtat', '✅ Hozir yubor'], ['✏️ O‘zgartirish'], ['❌ Kerak emas', '🙋 Suhbat meniki']]);
    expect(data(rows)).toEqual([`ag:a:${ID}`, `ag:s:${ID}:a1b2c3d4`, `ag:e:${ID}`, `ag:r:${ID}`, `ag:h:${ID}`]);
  });

  it('…a blocked one keeps ⏸ and no ✅', () => {
    expect(labels(buttonsFor('AgentDraft', { ...base, blocked: true, autoAt: DUE.toISOString() }))[0]).toEqual(['⏸ To‘xtat']);
  });

  it('not counting down (null, absent — an older payload): today’s keyboard', () => {
    const today = [['✅ Yuborish', '✏️ O‘zgartirish'], ['❌ Kerak emas', '🙋 Suhbat meniki']];
    expect(labels(buttonsFor('AgentDraft', { ...base, autoAt: null }))).toEqual(today);
    expect(labels(buttonsFor('AgentDraft', base))).toEqual(today);
  });

  it('a copy that hides the price from its reader (`noEdit`): every state without «✏️ O‘zgartirish», and no row left empty (third check, nit 2)', () => {
    const blind = { ...base, noEdit: true };
    const last = ['❌ Kerak emas', '🙋 Suhbat meniki'];
    expect(labels(buttonsFor('AgentDraft', blind))).toEqual([['✅ Yuborish'], last]);
    expect(labels(buttonsFor('AgentDraft', { ...blind, autoAt: DUE.toISOString() }))).toEqual([['⏸ To‘xtat', '✅ Hozir yubor'], last]);
    expect(labels(buttonsFor('AgentDraft', { ...blind, ask: true }))).toEqual([['✍️ Savolga javob'], ['✅ Yuborish'], last]);
    expect(labels(buttonsFor('AgentDraft', { ...blind, blocked: true }))).toEqual([last]);
    expect(labels(buttonsFor('AgentDraft', { ...blind, blocked: true, ask: true }))).toEqual([['✍️ Savolga javob'], last]);
    expect(labels(buttonsFor('AgentDraft', { ...base, noEdit: false }))[0]).toEqual(['✅ Yuborish', '✏️ O‘zgartirish']);
  });

  it('a closed card the machine sent: «👎 Xato edi», once — then nothing', () => {
    const closed = { ...base, live: false };
    expect(labels(buttonsFor('AgentDraft', { ...closed, autoSent: true, autoBad: false }))).toEqual([['👎 Xato edi']]);
    expect(data(buttonsFor('AgentDraft', { ...closed, autoSent: true }))).toEqual([`ag:f:${ID}`]);
    expect(buttonsFor('AgentDraft', { ...closed, autoSent: true, autoBad: true })).toBeNull();
    expect(buttonsFor('AgentDraft', { ...closed, autoSent: false })).toBeNull();
    expect(buttonsFor('AgentDraft', closed)).toBeNull();
  });

  it('a reply the machine pressed and that can still be taken back: ❌ «Bekor qilish» and 🙋, then 👎 (fix pass A, C3)', () => {
    const closed = { ...base, live: false, autoSent: true, autoCancel: true };
    expect(labels(buttonsFor('AgentDraft', closed))).toEqual([['❌ Bekor qilish', '🙋 Suhbat meniki'], ['👎 Xato edi']]);
    expect(data(buttonsFor('AgentDraft', closed))).toEqual([`ag:r:${ID}`, `ag:h:${ID}`, `ag:f:${ID}`]);
    expect(labels(buttonsFor('AgentDraft', { ...closed, autoBad: true }))).toEqual([['❌ Bekor qilish', '🙋 Suhbat meniki']]);
    // A person's own approval never draws them, whatever the key says.
    expect(buttonsFor('AgentDraft', { ...base, live: false, autoSent: false, autoCancel: true })).toBeNull();
  });

  it('every button of every state is one the parser takes, as the op it names', () => {
    const states = [
      { ...base, autoAt: DUE.toISOString() },
      { ...base, blocked: true, autoAt: DUE.toISOString() },
      { ...base, live: false, autoSent: true },
      { ...base, live: false, autoSent: true, autoCancel: true },
    ];
    for (const payload of states) {
      for (const cb of data(buttonsFor('AgentDraft', payload))) expect(parseCallback(cb), cb).toMatchObject({ kind: 'agent', id: ID });
    }
    expect(parseCallback(`ag:a:${ID}`)).toEqual({ kind: 'agent', op: 'a', id: ID });
    expect(parseCallback(`ag:f:${ID}`)).toEqual({ kind: 'agent', op: 'f', id: ID });
  });
});

describe('words — every code said, never printed', () => {
  it('the disarm reasons: one map for the bot, the page’s keys in all four bundles for every kind', () => {
    expect(Object.keys(AUTO_DISARM_KEYS).sort()).toEqual(Object.keys(AUTO_DISARM_WORDS).sort());
    expect(autoDisarmWords('forced: SESSION_REVOKED')).toBe(AUTO_DISARM_WORDS.forced);
    expect(autoDisarmWords('feedback')).toBe(AUTO_DISARM_WORDS.feedback);
    expect(autoDisarmWords('weird')).toBe('sababi noma’lum');
    expect(autoDisarmKey('forced: SESSION_REVOKED')).toBe(AUTO_DISARM_KEYS.forced);
    expect(autoDisarmKey('weird')).toBe('autoOff.unknown');
    expect(autoDisarmKey(null)).toBeNull();
    type Tree = { [k: string]: string | Tree };
    const get = (tree: Tree, path: string) => path.split('.').reduce<unknown>((n, k) => (n as Tree | undefined)?.[k], tree);
    for (const [locale, bundle] of Object.entries({ ru, uz, en, zh } as Record<string, Tree>)) {
      for (const key of [...Object.values(AUTO_DISARM_KEYS), 'autoOff.unknown']) {
        expect(typeof get(bundle, `agentAi.${key}`), `${locale} agentAi.${key}`).toBe('string');
      }
    }
  });

  it('every refusal of the three auto doors has its OWN page code in ERROR_KEYS (web-actions `agentAuto…`)', () => {
    const keys = ERROR_KEYS as Record<string, string>;
    for (const code of Object.keys(AUTO_CONFIG_WORDS)) expect(keys[`auto_${code}`], `auto_${code}`).toBe(`errors.auto_${code}`);
    for (const code of Object.keys(STOP_AUTO_WORDS).filter((c) => c !== 'not_ready')) expect(keys[`auto_stop_${code}`], code).toBe(`errors.auto_stop_${code}`);
    for (const code of Object.keys(AUTO_FEEDBACK_WORDS).filter((c) => c !== 'not_ready')) expect(keys[`auto_fb_${code}`], code).toBe(`errors.auto_fb_${code}`);
    const actions = readFileSync('src/modules/wms/agent/web-actions.ts', 'utf8');
    expect(actions).toMatch(/`auto_stop_\$\{r\.code\}`/u);
    expect(actions).toMatch(/`auto_fb_\$\{r\.code\}`/u);
    expect(actions).toMatch(/`auto_\$\{err\.code\}`/u);
  });

  it('every forced «off» is said as its own reason — never «cheklandi» about a block or Telegram’s notice (fix pass B, C10)', () => {
    expect(autoDisarmWords('forced: account_paused')).toBe(AUTO_DISARM_WORDS.forced_account_paused);
    expect(autoDisarmWords('forced: flood_repeat')).toBe(AUTO_DISARM_WORDS.forced_flood_repeat);
    expect(autoDisarmWords('forced: blocks')).toBe(AUTO_DISARM_WORDS.forced_blocks);
    expect(autoDisarmWords('forced: telegram_notice')).toBe(AUTO_DISARM_WORDS.forced_telegram_notice);
    expect(autoDisarmWords('forced: blocks')).toContain('bloklagan');
    expect(autoDisarmWords('forced: telegram_notice')).toContain('777000');
    for (const r of FORCED_OFF_REASONS.filter((x) => x !== 'account_paused')) expect(autoDisarmWords(`forced: ${r}`), r).not.toMatch(/chekla/iu);
    // A tail no list knows (an old row) is said neutrally, never as a restriction.
    expect(autoDisarmWords('forced: SESSION_REVOKED')).toBe('AI sotuvchi o‘zi o‘chdi');
    // The page: one key per reason, distinct words in every bundle.
    for (const r of FORCED_OFF_REASONS) expect(autoDisarmKey(`forced: ${r}`)).toBe(`autoOff.forced_${r}`);
    expect(autoDisarmKey('forced: SESSION_REVOKED')).toBe('autoOff.forced');
    for (const [locale, bundle] of Object.entries({ ru, uz, en, zh })) {
      const off = (bundle as { agentAi: { autoOff: Record<string, string> } }).agentAi.autoOff;
      const words = [...FORCED_OFF_REASONS.map((r) => off[`forced_${r}`]), off.forced];
      expect(new Set(words).size, locale).toBe(words.length);
    }
  });

  it('the forced reasons are ONE list: every reason a caller switches the agent off with is in it, and every one is used', () => {
    const alarm = readFileSync('src/modules/wms/crm/account-alarm.ts', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, '');
    const used = [...alarm.matchAll(/agentOffFor\(account, '([a-z_]+)'\)/gu)].map((m) => m[1]);
    expect(new Set(used)).toEqual(new Set(FORCED_OFF_REASONS));
    expect(alarm).toMatch(/async function agentOffFor\(account: AlarmAccount, reason: ForcedOffReason\)/u);
    expect(readFileSync('src/modules/wms/agent/config.ts', 'utf8')).toMatch(/export async function forceAgentOff\(reason: ForcedOffReason\)/u);
  });

  it('👎 on a reply nobody can find says so — never «o‘zi yuborilmagan» about one a purge took (fix pass B, C7)', () => {
    expect(AUTO_FEEDBACK_WORDS.not_found).toBe('Bu javob topilmadi.');
    expect(AUTO_FEEDBACK_WORDS.not_found).not.toBe(AUTO_FEEDBACK_WORDS.not_sent);
    expect(uz.agentAi.errors.auto_fb_not_found).not.toBe(uz.agentAi.errors.auto_fb_not_sent);
  });

  const FOUR = ['greeting', 'qualification', 'faq', 'status'];
  /** Stage 1a's defaults: talk at once, a table price at night (his ⭐ a of questions 82 and 1). */
  const TALK = { talkHoldSec: 0, nightPrices: 'table' as const };

  it('arming says the numbers the press keeps', () => {
    // DELIBERATE EDIT (review D3): the price hold is said only beside a ticked price — «Narx» ticked here.
    expect(autoArmedWords({ holdSec: 120, perDay: 30, categories: [...FOUR, 'price'] }, TALK)).toContain('2 daqiqa');
    expect(autoArmedWords({ holdSec: 90, perDay: 30, categories: [...FOUR, 'price'] }, TALK)).toContain('90 soniya');
    expect(autoArmedWords({ holdSec: 120, perDay: 30, categories: FOUR }, TALK)).toContain('30 ta');
  });

  it('…and «no daily count» as such, never «at most null a day» (0148, his «7 chegara qoyma»)', () => {
    const words = autoArmedWords({ holdSec: 120, perDay: null, categories: FOUR }, TALK);
    expect(words).toContain('Kunlik chegara yo‘q');
    expect(words).not.toMatch(/null|ko‘pi bilan\s+ta/u);
    expect(autoTodayWords(7, null)).toBe('7, chegara yo‘q');
    expect(autoTodayWords(7, 30)).toBe('7/30');
  });

  it('«the price stays yours» is said only while the price box is not ticked — never a promise the next reply breaks', () => {
    // DELIBERATE EDIT (stage 1a, J22): a reply with a question in it goes by itself now (`questions` only informs him),
    // so «savolli javoblar» left the sentence — the page's own words say «shikoyat har doim sizga qoladi».
    expect(autoArmedWords({ holdSec: 120, perDay: null, categories: FOUR }, TALK)).toContain('narx va shikoyat har doim sizga qoladi');
    const priced = autoArmedWords({ holdSec: 120, perDay: null, categories: [...FOUR, 'price'] }, TALK);
    expect(priced).not.toContain('narx va shikoyat');
    expect(priced).toContain('VED narxi va shikoyat har doim sizga qoladi');
    expect(priced).toContain('o‘zi ketadi');
  });

  it('arming says what the page says (stage 1a, J22): talk at once — or after his hold — day and night; a price waits with ⏸; the night as he set it', () => {
    // DELIBERATE EDIT (review D3): the hold and the night are said for the TICKED prices — both ticked here.
    const BOTH = [...FOUR, 'price', 'calc_price'];
    const now = autoArmedWords({ holdSec: 120, perDay: null, categories: BOTH }, TALK);
    expect(now).toContain('oddiy javob darhol o‘zi ketadi — kechasi ham (AI hech qachon birinchi yozmaydi)');
    expect(now).toContain('Narx kartada 2 daqiqa kutadi');
    expect(now).toContain('⏸');
    expect(now).toContain('kechasi jadval narxi ketadi, VED narxi ertalab');
    expect(now).not.toMatch(/tunda yo‘q|savolli/u);
    const held = autoArmedWords({ holdSec: 120, perDay: null, categories: BOTH }, { talkHoldSec: 90, nightPrices: 'none' });
    expect(held).toContain('oddiy javob 90 soniya kutib o‘zi ketadi');
    expect(held).toContain('kechasi hech qaysi narx o‘zi ketmaydi — ertalab');
    expect(autoArmedWords({ holdSec: 120, perDay: null, categories: BOTH }, { talkHoldSec: 0, nightPrices: 'all' })).toContain('kechasi jadval va VED narxi ketadi');
  });

  it('a reply to a photo or a file stays his, the tayyor matn to it goes — said whatever he ticked (the merged-tree seam review, finding 3)', () => {
    // DELIBERATE EDIT (the independent check of the seam fixes, F2): the clause names the calculation and the VED price
    // as the exceptions they are when he ticked them — so it is the clause for HIS ticks, never one fixed sentence.
    for (const categories of [FOUR, [...FOUR, 'price'], [...FOUR, 'calc'], [...FOUR, 'calc_price'], [...FOUR, 'price', 'calc_price', 'calc']]) {
      const words = autoArmedWords({ holdSec: 120, perDay: null, categories }, TALK);
      expect(words, categories.join(',')).toContain(autoMediaWords(autoTicksOf(categories)));
      // DELIBERATE EDIT (the check of the F1-F3 fixes, R3): the AI's reply to a voice note beside his text stays his too.
      expect(words, categories.join(',')).toContain('rasm, ovoz yoki fayl kelgan xabarga AI yozgan javob sizga qoladi');
      // Never the old promise that every reply to a photo stays his.
      expect(words, categories.join(',')).not.toMatch(/rasm yoki faylga javob[^;]*har doim/u);
    }
  });

  it('…and never two opposite things (review D3): nothing ticked says no price goes; one box ticked names only its own night', () => {
    // Nothing ticked: no price, no calculation goes — so no hold and no night for one; the price stays his.
    const none = autoArmedWords({ holdSec: 120, perDay: null, categories: FOUR }, TALK);
    expect(none).toContain('narx va shikoyat har doim sizga qoladi');
    expect(none).not.toMatch(/Narx kartada|keyin o‘zi ketadi|kechasi (?:jadval|VED|hech qaysi)/u);
    // A talk hold above 0 still names ⏸ — the one button that stops a reply when no price box is ticked.
    expect(autoArmedWords({ holdSec: 120, perDay: null, categories: FOUR }, { talkHoldSec: 90, nightPrices: 'table' })).toContain(
      'oddiy javob 90 soniya kutib o‘zi ketadi (⏸ bilan to‘xtatasiz)',
    );
    // «Narx» alone: its own night half, never the VED price it does not send. DELIBERATE EDIT (the independent check of
    // the seam fixes, F3): what waits is named by WHICH price — the page's `{waits}` select says the same words.
    const table = autoArmedWords({ holdSec: 120, perDay: null, categories: [...FOUR, 'price'] }, TALK);
    expect(table).toContain('Yo‘lkira va avia narxi kartada 2 daqiqa kutadi, keyin o‘zi ketadi — to‘xtatish uchun ⏸ bosing; kechasi jadval narxi ham ketadi.');
    expect(table).not.toMatch(/VED narxi (?:ertalab|ham ketadi|o‘zi ketmaydi)/u);
    expect(autoArmedWords({ holdSec: 120, perDay: null, categories: [...FOUR, 'price'] }, { talkHoldSec: 0, nightPrices: 'none' })).toContain(
      'kechasi jadval narxi o‘zi ketmaydi — ertalab',
    );
    // «VED narxi» alone: under «table» it waits for the morning; under «all» it goes.
    const ved = autoArmedWords({ holdSec: 120, perDay: null, categories: [...FOUR, 'calc_price'] }, TALK);
    expect(ved).toContain('kechasi VED narxi o‘zi ketmaydi — ertalab');
    expect(ved).not.toContain('jadval narxi');
    expect(autoArmedWords({ holdSec: 120, perDay: null, categories: [...FOUR, 'calc_price'] }, { talkHoldSec: 0, nightPrices: 'all' })).toContain(
      'kechasi VED narxi ham ketadi',
    );
    // «Hisoblatish» alone: it waits the price hold (`holdSecFor`), with no price night beside it.
    const calc = autoArmedWords({ holdSec: 120, perDay: null, categories: [...FOUR, 'calc'] }, TALK);
    expect(calc).toContain('Hisoblatish kartada 2 daqiqa kutadi, keyin o‘zi ketadi — to‘xtatish uchun ⏸ bosing.');
    expect(calc).not.toMatch(/Narx kartada|kechasi (?:jadval|VED|hech qaysi)/u);
  });
});

/**
 * The second check of ea38306c: the staff drain sends an AI card SILENTLY in the quiet hour (22:00-07:59, decided at
 * SEND time), so a copy that went at 07:59 never rang — and a countdown that rides it, or a card of its own sent
 * then, holds his ⏸ window on a message his phone never announced.
 */
describe('a countdown rides only a copy that rang (auto-send `copyRang`, `countdownMayRide`)', () => {
  const plan = (written: Date) => ({ dueAt: new Date(written.getTime() + 120_000), holdSec: 120 });
  const sent = (at: string, payload: Record<string, unknown>) => ({ status: 'sent', sentAt: tk(at), payload });

  it('the drain’s own record is the fact: a send it made silently never rang, whenever the row says it was sent', () => {
    // A drain run that began at 07:59:59 sends the copy at 08:00 — silently, decided by the run's own clock.
    expect(copyRang({ sentAt: tk('2026-11-12T08:00'), payload: { rang: false } })).toBe(false);
    expect(copyRang({ sentAt: tk('2026-11-12T07:59'), payload: { rang: true } })).toBe(true);
    // Never sent: nothing rang.
    expect(copyRang({ sentAt: null, payload: { rang: true } })).toBe(false);
  });

  it('a copy sent before the drain recorded it: the drain’s night rule, asked of the moment it was sent', () => {
    expect(copyRang({ sentAt: tk('2026-11-12T07:59'), payload: {} })).toBe(false);
    expect(copyRang({ sentAt: tk('2026-11-11T22:00'), payload: {} })).toBe(false);
    expect(copyRang({ sentAt: tk('2026-11-12T08:00'), payload: {} })).toBe(true);
    expect(copyRang({ sentAt: tk('2026-11-11T21:59'), payload: null })).toBe(true);
  });

  it('a copy sent silently at 07:59 is never ridden by a countdown written at 08:00 — though it went within one hold', () => {
    expect(countdownMayRide(sent('2026-11-12T07:59', { rang: false }), plan(tk('2026-11-12T08:00')))).toBe(false);
    expect(countdownMayRide(sent('2026-11-12T07:59', {}), plan(tk('2026-11-12T08:00')))).toBe(false);
    // One that rang within the hold is ridden, as before; one that rang longer ago is not.
    expect(countdownMayRide(sent('2026-11-12T08:00', { rang: true }), plan(tk('2026-11-12T08:01')))).toBe(true);
    expect(countdownMayRide(sent('2026-11-12T08:00', {}), plan(tk('2026-11-12T08:01')))).toBe(true);
    expect(countdownMayRide(sent('2026-11-12T08:00', { rang: true }), plan(tk('2026-11-12T08:05')))).toBe(false);
    // A copy not yet sent: its send is the drain's, after a daytime scheduling (the gate refuses a night one).
    expect(countdownMayRide({ status: 'pending', sentAt: null, payload: {} }, plan(tk('2026-11-12T08:00')))).toBe(true);
  });
});
