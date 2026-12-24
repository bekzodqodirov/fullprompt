import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_TEXT_CAP } from '@/modules/platform/notifications/staff-html';
import { AGENT_WAIT_TTL_MS } from '@/modules/platform/telegram/agent-bot';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { EDIT_PROMPT, OWN_TEXT_PLACED, ownTextPlaced } from '@/modules/wms/agent/bot-door';
import { aviaWaitsText } from '@/modules/wms/agent/avia-waits';
import { agentCardText, BLOCK_REMEDY, cardDrawsSend, hitWords, lateNote, LATE_CARD_MS, POLICY_WORDS } from '@/modules/wms/agent/card';
import { renderDraftCard, renderDraftCardFull, type DraftRow } from '@/modules/wms/agent/card-io';
import { stillAskedText, writesOn } from '@/modules/wms/agent/case-by-hand';
import { caseCardText, type CaseCardInput, type CaseQuote } from '@/modules/wms/agent/case-card';
import { HUMAN_TAKEOVER_HOURS } from '@/modules/wms/agent/limits';
import type { PolicyHit } from '@/modules/wms/agent/policy';
import { AVIA_ADDRESS_ORDER } from '@/modules/wms/agent/record-text';
import { pageDrawsSend } from '@/modules/wms/agent/web-page';

/**
 * What the owner reads on an AI draft card and presses (the 2026-10-29
 * incident: a blocked card with no ✅ and no way named, «✏️ O‘zim yozaman»
 * read as «answer the customer yourself», and his own Telegram reply retiring
 * the draft with 🙋's words). Pure: the card's text from a row, no database —
 * the doors behind it are `agent-card-flow.integration.test.ts`.
 */

/** A Tashkent wall-clock time as the instant it is (UTC+5, no daylight saving). */
const tk = (local: string) => new Date(`${local}:00+05:00`);

const row = (over: Record<string, unknown>) =>
  ({
    id: '0193f0aa-0000-7000-8000-000000000001',
    status: 'pending',
    kind: 'reply',
    blocked: false,
    finalBody: null,
    proposedBody: 'Assalomu alaykum! Qanday yordam bera olaman?',
    glossUz: null,
    needsOwner: false,
    ownerQuestion: null,
    actions: [],
    policy: { card: { customerLabel: 'Lid: Bobur', lastOut: null, customerLines: ['17:46 Assalomu alaykum'] } },
    actionStatus: null,
    actionError: null,
    decidedBy: null,
    updatedAt: tk('2026-10-29T18:10'),
    ...over,
  }) as unknown as DraftRow;

const block = (hit: PolicyHit) => ({ policy: { blocks: [hit], card: { customerLabel: 'Lid: Bobur', lastOut: null, customerLines: [] } } });

const card = {
  customerLabel: 'Lid: Bobur',
  title: '🤖 Javob qoralamasi',
  statusLine: null,
  blocks: [] as PolicyHit[],
  warnings: [] as PolicyHit[],
  notes: [] as string[],
  reply: 'Assalomu alaykum!',
  gloss: null,
  ledger: [],
  actions: [],
  ownerQuestion: null,
  lastOut: null,
  customerLines: [] as string[],
};

describe('a blocked card says what to do (C2)', () => {
  const hit: PolicyHit = { rule: 'G1', code: 'number_unsourced', detail: '4' };

  it('the header names the block, the reasons follow, and the remedy names THIS bot — ✏️, the text here, then ✅', () => {
    const text = agentCardText({ ...card, blocks: [hit] });
    const lines = text.split('\n');
    const head = lines.indexOf('⛔ Bu matn shunday yuborilmaydi (✅ yo‘q). Sabab:');
    expect(head).toBeGreaterThan(-1);
    expect(lines[head + 1]).toBe(`• ${hitWords(hit)}`);
    expect(lines[head + 2]).toBe(
      '👉 «✏️ O‘zgartirish»ni bosing va to‘g‘ri matnni shu botga yozing — men uni kartaga qo‘yaman, keyin ✅ Yuborish chiqadi. Mijozga Telegramda o‘zingiz yozsangiz, bu qoralama yopiladi.',
    );
    expect(text).not.toContain('tuzatish kerak');
  });

  it('a card with nothing blocked carries neither the header nor the remedy', () => {
    const text = agentCardText(card);
    expect(text).not.toContain('⛔');
    expect(text).not.toContain(BLOCK_REMEDY.bot);
  });

  it('the page names its own box, and a draft being edited lets its status line say where to write', () => {
    expect(renderDraftCard(row({ blocked: true, ...block(hit) }), null, [], { surface: 'web' })).toContain(BLOCK_REMEDY.web);
    expect(renderDraftCard(row({ blocked: true, ...block(hit) }), null, [], { surface: 'web' })).not.toContain('shu botga');
    const editing = renderDraftCard(row({ status: 'editing', blocked: true, ...block(hit) }), null);
    expect(editing).toContain('⛔ Bu matn shunday yuborilmaydi');
    expect(editing).not.toContain('👉');
  });

  it('the remedy fits the card: a 700-character blocked reply with every line still renders whole', () => {
    const blocks: PolicyHit[] = Array.from({ length: 6 }, (_, i) => ({ rule: 'G1', code: 'number_unsourced', detail: String(i) }));
    const text = agentCardText({ ...card, blocks, reply: 'R'.repeat(700), customerLines: ['Salom'] });
    expect(text).toContain('R'.repeat(700));
    expect(text).toContain(BLOCK_REMEDY.bot);
    expect(text.length).toBeLessThanOrEqual(3900);
  });
});

describe('a reason is words, never a code (C3)', () => {
  it('an unreadable numeral says HOW it is written — the three kinds `unverifiableNumeral` answers', () => {
    expect(hitWords({ rule: 'G1', code: 'number_unverifiable', detail: 'word_numeral' })).toBe('o‘qib bo‘lmaydigan raqam bor: son so‘z bilan yozilgan');
    expect(hitWords({ rule: 'G1', code: 'number_unverifiable', detail: 'han_numeral' })).toBe('o‘qib bo‘lmaydigan raqam bor: son xitoycha ieroglif bilan yozilgan');
    expect(hitWords({ rule: 'G1', code: 'number_unverifiable', detail: 'other_script_digit' })).toBe(
      'o‘qib bo‘lmaydigan raqam bor: raqam boshqa yozuvdagi belgi bilan yozilgan',
    );
  });

  it('every member of the union has its words — read out of digits.ts, so a fourth kind cannot print raw', () => {
    const src = readFileSync('src/modules/wms/agent/digits.ts', 'utf8');
    const union = /export type UnverifiableNumeral =([^;]+);/u.exec(src)?.[1] ?? '';
    const kinds = [...union.matchAll(/'([a-z_]+)'/gu)].map((m) => m[1]!);
    expect(kinds.length, 're-anchor: the union moved').toBeGreaterThanOrEqual(3);
    for (const kind of kinds) {
      const words = hitWords({ rule: 'G1', code: 'number_unverifiable', detail: kind });
      expect(words, kind).not.toContain(kind);
    }
  });

  it('a script pair reads lotin / kirill / arab / xitoy, a language code its name', () => {
    expect(hitWords({ rule: 'G5', code: 'wrong_script', detail: 'latin→cyrillic' })).toBe(`${POLICY_WORDS.wrong_script}: lotin → kirill`);
    expect(hitWords({ rule: 'G5', code: 'wrong_script', detail: 'uz_cyrl→latin' })).toBe(`${POLICY_WORDS.wrong_script}: o‘zbekcha (kirill) → lotin`);
    expect(hitWords({ rule: 'G5', code: 'wrong_script', detail: 'arabic→han' })).toBe(`${POLICY_WORDS.wrong_script}: arab → xitoy`);
    expect(hitWords({ rule: 'G5', code: 'wrong_script', detail: 'ru→latin' })).toBe(`${POLICY_WORDS.wrong_script}: ruscha → lotin`);
  });

  it('a detail the tables do not know prints as it came — the card never throws over a reason', () => {
    expect(hitWords({ rule: 'G1', code: 'number_unverifiable', detail: 'roman_numeral' })).toBe(`${POLICY_WORDS.number_unverifiable}: roman_numeral`);
    expect(hitWords({ rule: 'G5', code: 'wrong_script', detail: 'klingon→latin' })).toBe(`${POLICY_WORDS.wrong_script}: klingon → lotin`);
    expect(hitWords({ rule: 'G5', code: 'wrong_script', detail: 'nonsense' })).toBe(`${POLICY_WORDS.wrong_script}: nonsense`);
    expect(hitWords({ rule: 'G1', code: 'number_unsourced', detail: '1 $' })).toBe(`${POLICY_WORDS.number_unsourced}: 1 $`);
  });

  it('an OLD stored draft with the raw codes reads the words on its next render', () => {
    const text = renderDraftCard(row({ blocked: true, ...block({ rule: 'G1', code: 'number_unverifiable', detail: 'word_numeral' }) }), null);
    expect(text).toContain('• o‘qib bo‘lmaydigan raqam bor: son so‘z bilan yozilgan');
    expect(text).not.toContain('word_numeral');
  });
});

describe('the editing status line says WHERE (C5)', () => {
  it('a blocked draft he is editing: into this bot, not the customer’s chat, and the ✅ after', () => {
    expect(renderDraftCard(row({ status: 'editing', blocked: true }), null)).toContain(
      '✏️ Matnni shu botga yozing (mijozning chatiga emas) — keyin ✅ chiqadi.',
    );
  });

  it('a sendable one says its ✅ still sends the AI’s words (C7)', () => {
    expect(renderDraftCard(row({ status: 'editing' }), null)).toContain(
      '✏️ Matnni shu botga yozing (mijozning chatiga emas) — yoki AI matnini ✅ bilan yuboring.',
    );
  });

  it('the old «O‘z matningizni yozing … oddiy xabar bilan» is gone', () => {
    expect(renderDraftCard(row({ status: 'editing' }), null)).not.toContain("O'z matningizni yozing");
  });
});

describe('his own Telegram reply is not 🙋 (C6)', () => {
  it('no decider: he wrote to the customer himself — when, that the AI reply was cancelled, and the pause', () => {
    const text = renderDraftCard(row({ status: 'taken_over', updatedAt: tk('2026-10-29T18:10') }), null, [], { humanPauseMin: 120 });
    expect(text).toContain('✋ Siz mijozga Telegramda o‘zingiz yozdingiz (18:10) — AI javobi bekor qilindi. Oxirgi xabaringizdan keyin AI bu chatga 2 soat yozmaydi.');
  });

  it('the time is when he WROTE, not when the draft was retired (a ✅ pressed later, the sweep’s minute)', () => {
    const text = renderDraftCard(row({ status: 'taken_over', updatedAt: tk('2026-10-29T21:21') }), null, [], {
      humanPauseMin: 120,
      humanWroteAt: tk('2026-10-29T20:34'),
    });
    expect(text).toContain('✋ Siz mijozga Telegramda o‘zingiz yozdingiz (20:34) — AI javobi bekor qilindi.');
    expect(text).not.toContain('21:21');
  });

  it('a pause that is not whole hours reads in minutes', () => {
    const text = renderDraftCard(row({ status: 'taken_over' }), null, [], { humanPauseMin: 90 });
    expect(text).toContain('Oxirgi xabaringizdan keyin AI bu chatga 90 daqiqa yozmaydi.');
  });

  it('…and without the config the pause is not guessed', () => {
    const text = renderDraftCard(row({ status: 'taken_over', updatedAt: tk('2026-10-29T09:05') }), null);
    expect(text).toContain('✋ Siz mijozga Telegramda o‘zingiz yozdingiz (09:05) — AI javobi bekor qilindi.');
    expect(text).not.toContain('yozmaydi.');
  });

  it('a 🙋 press (a decider) says he took the chat, for the hours the press writes', () => {
    const text = renderDraftCard(row({ status: 'taken_over', decidedBy: '0193f0aa-0000-7000-8000-0000000000ff' }), null, [], { humanPauseMin: 120 });
    expect(text).toContain(`🙋 Suhbatni o‘zingizga oldingiz — AI bu chatga ${HUMAN_TAKEOVER_HOURS} soat yozmaydi.`);
    expect(text).not.toContain('Telegramda o‘zingiz yozdingiz');
  });

  it('the 🙋 press writes the hours the card promises — one constant (decide.ts)', () => {
    const src = readFileSync('src/modules/wms/agent/decide.ts', 'utf8');
    // DELIBERATE EDIT (stage 3a P5): the hours are counted from the press's one `now` — the take-over ledger's `until`
    // and the chat's `human_until` are compared by its buttons, and two readings of the clock never agreed. The constant,
    // which is what this test is about, stands.
    expect(src).toContain('new Date(now.getTime() + HUMAN_TAKEOVER_HOURS * 3_600_000)');
  });
});

describe('a card too long to show is blocked in its buttons too (C10 a)', () => {
  it('the cut card says «✅ yo‘q» and renderDraftCardFull says tooLong — the keyboard reads it', () => {
    const long = row({ finalBody: 'Ш'.repeat(3800) });
    const full = renderDraftCardFull(long, null);
    expect(full.tooLong).toBe(true);
    expect(full.text).toContain('✅ yo‘q');
    expect(renderDraftCardFull(row({}), null).tooLong).toBe(false);
  });

  it('the bot draws no ✅ over a payload the writers mark from it', () => {
    const payload = { draftId: '0193f0aa-0000-7000-8000-000000000001', digest: '0123abcd', live: true, blocked: true };
    const rows = buttonsFor('AgentDraft', payload) ?? [];
    expect(rows.flat().some((b) => 'callback_data' in b && b.callback_data.startsWith('ag:s:'))).toBe(false);
  });

  it('both writers of a card’s payload draw ✅ by the one rule, the cut included — refreshAgentCard and createDraft', () => {
    const io = readFileSync('src/modules/wms/agent/card-io.ts', 'utf8');
    const drafts = readFileSync('src/modules/wms/agent/drafts.ts', 'utf8');
    expect(io).toContain('cardDrawsSend({ blocked: d.blocked || tooLong || digestTells(sight, joinedBody(d), (d.actions ?? []) as unknown[]), status: d.status, ownText: d.finalBody !== null })');
    expect(io).toContain('blocked: !sendable');
    expect(drafts).toContain('cardDrawsSend({ blocked: row.blocked || tooLong || digestTells(sight, joinedBody(row), n.actions), status: row.status, ownText: false })');
    expect(drafts).toContain('blocked: !sendable');
  });
});

describe('a crowded card leaves out what it can, in order, and never throws (review of C10 a)', () => {
  const ledger = (n: number, source = 'tarif: Yiwu → Toshkent, 1-100 kg/m³ zonasi') =>
    Array.from({ length: n }, (_, i) => ({ raw: `${100 + i} $`, kind: 'money', source }));
  const crowded = (over: { reply?: string; finalBody?: string; gloss?: string | null; ledger?: unknown[]; lastOut?: string | null; notes?: string[] }) =>
    row({
      proposedBody: over.reply ?? 'Assalomu alaykum! Qanday yordam bera olaman?',
      finalBody: over.finalBody ?? null,
      glossUz: over.gloss ?? null,
      policy: {
        blocks: [],
        warnings: [],
        notes: over.notes ?? [],
        ledger: over.ledger ?? [],
        card: { customerLabel: 'GS777 · Ali Valiyev', lastOut: over.lastOut ?? null, customerLines: ['17:46 narxi qancha?'] },
      },
    });

  it('OUR long last message is cut to its start — the short reply keeps its ✅ and is not called long', () => {
    const reply = 'Assalomu alaykum! Qanday yordam bera olaman?';
    const full = renderDraftCardFull(crowded({ reply, ledger: ledger(10), lastOut: 'Xitoydagi omborlarimiz manzili: '.repeat(100).slice(0, 3200) }), null);
    expect(full.tooLong).toBe(false);
    expect(full.text).toContain(reply);
    expect(full.text).toContain('• 109 $ (pul) — tarif');
    expect(full.text).toContain('ℹ️ Oxirgi javobimiz kartaga sig‘madi — boshi ko‘rsatildi (to‘liqi Telegram chatida).');
    expect(full.text).not.toContain('Javob juda uzun');
    expect(full.text.length).toBeLessThanOrEqual(3900);
  });

  it('the review’s own probe: a 690-character reply, its gloss and six figures beside a 1 600-character last message', () => {
    const reply = 'Ваш груз на складе в Иу, отправка через 3 дня, цена 250 долларов за куб. '.repeat(10).slice(0, 690).trim();
    const gloss = 'Yukingiz Yiwu omborida, 3 kunda jo‘natiladi, kubi 250 dollar. '.repeat(15).slice(0, 850).trim();
    for (const lastOutLength of [1600, 1800, 3750]) {
      const full = renderDraftCardFull(crowded({ reply, gloss, ledger: ledger(6), lastOut: 'L'.repeat(lastOutLength) }), null);
      expect(full.tooLong, String(lastOutLength)).toBe(false);
      expect(full.text).toContain(reply);
      expect(full.text).toContain(gloss);
    }
  });

  it('figures whose sources do not fit: the reply is whole, the card says the sources are missing, and no ✅', () => {
    const reply = 'Narxlar: ' + Array.from({ length: 45 }, (_, i) => `${100 + i} $`).join(', ');
    const full = renderDraftCardFull(crowded({ reply, ledger: ledger(45, 'tool:freight_quote — sayt narxi, 151-200 kg/m³ zonasi, Yiwu → Toshkent') }), null);
    expect(full.tooLong).toBe(true);
    expect(full.text).toContain(reply);
    expect(full.text).toContain('ℹ️ Kartada joy yo‘q — raqamlarning manbasi ko‘rsatilmadi, shuning uchun ✅ yo‘q.');
    expect(full.text).not.toContain('Javob juda uzun');
  });

  it('only a reply that itself does not fit is called «juda uzun»', () => {
    const full = renderDraftCardFull(crowded({ finalBody: 'O'.repeat(3800) }), null);
    expect(full.tooLong).toBe(true);
    expect(full.text).toContain('Javob juda uzun — kartaga sig‘maydi, ✅ yo‘q.');
  });

  it('his own 1 600 characters beside a 2 200-character last message fit — no throw, no block', () => {
    const full = renderDraftCardFull(crowded({ finalBody: 'O'.repeat(1600), lastOut: 'L'.repeat(2200) }), null);
    expect(full.tooLong).toBe(false);
    expect(full.text).toContain('O'.repeat(1600));
  });

  it('whatever the head carries, the card is returned within the cap — a writer never fails on a card', () => {
    const full = renderDraftCardFull(crowded({ finalBody: 'O'.repeat(3000), notes: ['N'.repeat(3800)] }), null);
    expect(full.tooLong).toBe(true);
    expect(full.text.length).toBeLessThanOrEqual(3700);
    expect(full.text.startsWith('🤖 Javob qoralamasi — GS777 · Ali Valiyev')).toBe(true);
  });

  it('…and never through an emoji: half of one is refused by jsonb, so the writer would fail on that very card', () => {
    // A reply longer than the room it is left, and the same one character later: the last cut halves one of the two.
    for (const shift of ['', 'x']) {
      const finalBody = `${shift}${'🙂'.repeat(1990)}`;
      const full = renderDraftCardFull(crowded({ finalBody, notes: ['N'.repeat(3800)] }), null);
      expect(full.tooLong).toBe(true);
      expect(full.text).toContain(`✉️ Javob:\n${shift}🙂`);
      expect(full.text).not.toContain(finalBody);
      expect(full.text.isWellFormed(), JSON.stringify(shift)).toBe(true);
    }
  });

  it('an editing card the fit took the ✅ from does not offer the AI’s ✅ in its status line', () => {
    const text = renderDraftCard(row({ status: 'editing', proposedBody: 'Ш'.repeat(3800) }), null);
    expect(text).toContain('✏️ Matnni shu botga yozing (mijozning chatiga emas) — keyin ✅ chiqadi.');
    expect(text).not.toContain('yoki AI matnini ✅ bilan yuboring');
  });
});

describe('one rule draws ✅ for the bot and the page (review: an editing draft with his words)', () => {
  it('a second ✏️ over his own words draws no ✅ — and its status line’s «keyin ✅ chiqadi» is true', () => {
    expect(cardDrawsSend({ blocked: false, status: 'editing', ownText: true })).toBe(false);
    expect(cardDrawsSend({ blocked: false, status: 'editing', ownText: false })).toBe(true);
    expect(cardDrawsSend({ blocked: false, status: 'pending', ownText: true })).toBe(true);
    expect(cardDrawsSend({ blocked: true, status: 'pending', ownText: false })).toBe(false);
    const text = renderDraftCard(row({ status: 'editing', finalBody: 'Ertaga aytaman.' }), null);
    expect(text).toContain('— keyin ✅ chiqadi.');
  });

  it('the page asks the same function', () => {
    for (const d of [
      { blocked: false, status: 'editing', ownText: true },
      { blocked: false, status: 'editing', ownText: false },
      { blocked: true, status: 'pending', ownText: false },
      { blocked: false, status: 'approved', ownText: false },
    ]) {
      expect(pageDrawsSend(d)).toBe(cardDrawsSend(d));
    }
  });
});

describe('the confirmation after his own text names what its ✅ also does (review of C9)', () => {
  it('a mute, a follow-up, a calculation — the card’s own lines', () => {
    const text = ownTextPlaced([
      { type: 'mute', reason: 'conversation_closed' },
      { type: 'set_followup', date: '2026-11-02', note: 'qo‘ng‘iroq' },
    ] as never, 'all');
    expect(text).toBe(`${OWN_TEXT_PLACED}\n\n✅ bilan birga:\n➕ 🔕 Bu chatda AI o‘chiriladi\n➕ 📅 Qayta aloqa: 2026-11-02 — qo‘ng‘iroq`);
  });

  it('a draft with no actions says only that his words are placed', () => {
    expect(ownTextPlaced([], 'all')).toBe(OWN_TEXT_PLACED);
  });
});

describe('the ✏️ button is «O‘zgartirish» (C1)', () => {
  it('his own word, the callback unchanged', () => {
    const payload = { draftId: '0193f0aa-0000-7000-8000-000000000001', digest: '0123abcd', live: true, blocked: false };
    const flat = (buttonsFor('AgentDraft', payload) ?? []).flat();
    expect(flat.map((b) => b.text)).toEqual(['✅ Yuborish', '✏️ O‘zgartirish', '❌ Kerak emas', '🙋 Suhbat meniki']);
    expect(flat.find((b) => b.text === '✏️ O‘zgartirish')).toMatchObject({ callback_data: `ag:e:${payload.draftId}` });
  });

  it('the page’s two buttons stop being synonyms — in all four bundles', () => {
    const uz = JSON.parse(readFileSync('messages/uz.json', 'utf8')) as { agentAi: Record<string, string> };
    expect(uz.agentAi.edit).toBe('O‘zgartirish');
    expect(uz.agentAi.human).toBe('Suhbat meniki');
    for (const locale of ['ru', 'zh-CN', 'en']) {
      const bundle = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as { agentAi: Record<string, string> };
      expect(bundle.agentAi.edit, locale).not.toBe(bundle.agentAi.human);
      expect(bundle.agentAi.edit, locale).not.toMatch(/сам|myself|自己/u);
    }
  });
});

describe('a late card says so (C11)', () => {
  const anchor = tk('2026-10-29T17:47');

  it('three minutes or less after the anchor: nothing — a card on time is not news', () => {
    expect(lateNote({ anchorSentAt: anchor, waitingSince: null, writtenAt: new Date(anchor.getTime() + LATE_CARD_MS), origin: 'pull' })).toBeNull();
  });

  it('the incident: 23 minutes, after he answered the stranger', () => {
    expect(lateNote({ anchorSentAt: anchor, waitingSince: null, writtenAt: tk('2026-10-29T18:10'), origin: 'pull' })).toBe(
      '⏱ Mijoz 23 daqiqadan beri javob kutyapti (chat lid yoki mijoz deb belgilangandan keyin yozildi)',
    );
  });

  it('a pull is answered at two doors, so its cause names neither one’s buttons (review: the web tray’s «Bu mijoz» read as the bot’s «👤 Mijoz — kod»)', () => {
    const note = lateNote({ anchorSentAt: anchor, waitingSince: null, writtenAt: tk('2026-10-29T18:10'), origin: 'pull' })!;
    // The bot's stranger card, and the web tray on /suhbatlar/qaysi (messages/uz.json `crm.chatAdd`, `crm.chatOpenLead`).
    const uz = JSON.parse(readFileSync('messages/uz.json', 'utf8')) as { crm: Record<string, string> };
    for (const button of ['🆕 Yangi lid', '👤 Mijoz — kod', uz.crm.chatAdd!, uz.crm.chatOpenLead!]) expect(note, button).not.toContain(button);
    expect(note).toContain('lid yoki mijoz');
  });

  it('his ✅/❌ asking the newest line again is his press, never «the AI looked again» (review: a press-made run read as the sweep)', () => {
    const note = lateNote({ anchorSentAt: anchor, waitingSince: null, writtenAt: tk('2026-10-29T17:57'), origin: 'redraft' });
    expect(note).toBe('⏱ Mijoz 10 daqiqadan beri javob kutyapti (✅/❌ bosilganda chat o‘zgargani uchun qayta yozildi)');
    expect(note).not.toContain('AI qayta tekshirganda');
  });

  it('the wait counts from the customer’s FIRST unanswered line, the cause from the job', () => {
    expect(lateNote({ anchorSentAt: anchor, waitingSince: tk('2026-10-29T17:40'), writtenAt: tk('2026-10-29T17:55'), origin: 'sweep' })).toBe(
      '⏱ Mijoz 15 daqiqadan beri javob kutyapti (AI qayta tekshirganda yozildi)',
    );
    expect(lateNote({ anchorSentAt: anchor, waitingSince: null, writtenAt: tk('2026-10-29T17:52'), origin: 'edit' })).toBe(
      '⏱ Mijoz 5 daqiqadan beri javob kutyapti (mijoz xabarini tahrirlagandan keyin)',
    );
  });

  it('a live or typing-wait run that is late names no cause it cannot know', () => {
    for (const origin of ['live', 'typing_wait', null] as const) {
      expect(lateNote({ anchorSentAt: anchor, waitingSince: null, writtenAt: tk('2026-10-29T17:57'), origin })).toBe('⏱ Mijoz 10 daqiqadan beri javob kutyapti');
    }
  });

  it('hours read as hours', () => {
    expect(lateNote({ anchorSentAt: anchor, waitingSince: null, writtenAt: tk('2026-10-29T21:00'), origin: 'live' })).toBe('⏱ Mijoz 3 soatdan beri javob kutyapti');
  });

  it('the inbound run passes the JOB’s origin — not a constant — into the note it writes first', () => {
    const run = readFileSync('src/modules/wms/agent/run.ts', 'utf8');
    const handle = run.slice(run.indexOf('export async function handleInbound('), run.indexOf('export async function __runsFor('));
    expect(handle).toContain('origin: job.origin');
    // DELIBERATE EDIT (stage 1a, J10): the run writes its reply through ONE write-and-press site (`writeReply`).
    expect(handle.indexOf('await writeReply({')).toBeGreaterThan(0);
    expect(handle.indexOf('notes.unshift(late)')).toBeLessThan(handle.indexOf('await writeReply({'));
  });
});

describe('the C10 b code has its words (the exhaustive Record)', () => {
  it('memory_missing is a sentence, not a code', () => {
    expect(hitWords({ rule: 'G1', code: 'memory_missing' })).toBe(POLICY_WORDS.memory_missing);
    expect(POLICY_WORDS.memory_missing).not.toMatch(/^[a-z_]+$/u);
  });
});

describe('the page draws ✅ by the bot’s rule (C7, C10 a)', () => {
  it('an editing draft with no words of his has ✅; with his words, blocked, or cut, it has none', () => {
    expect(pageDrawsSend({ blocked: false, status: 'pending', ownText: false })).toBe(true);
    expect(pageDrawsSend({ blocked: false, status: 'editing', ownText: false })).toBe(true);
    expect(pageDrawsSend({ blocked: false, status: 'editing', ownText: true })).toBe(false);
    expect(pageDrawsSend({ blocked: true, status: 'editing', ownText: false })).toBe(false);
    expect(pageDrawsSend({ blocked: true, status: 'pending', ownText: true })).toBe(false);
    expect(pageDrawsSend({ blocked: false, status: 'approved', ownText: false })).toBe(false);
  });

  it('the page asks it', () => {
    // The cards moved to a file of their own when «AI qutisi» began drawing them too (stage 3a P6).
    expect(readFileSync('src/app/(protected)/suhbatlar/ai/cards.tsx', 'utf8')).toContain('canSend={pageDrawsSend(d)}');
  });
});

describe('the ✏️ prompt promises what the wait does (C4)', () => {
  it('«N daqiqa ichida» is the wait’s own length, and the prompt starts with ✏️ (the ladder finds it so)', () => {
    expect(EDIT_PROMPT.startsWith('✏️')).toBe(true);
    expect(EDIT_PROMPT).toContain(`${AGENT_WAIT_TTL_MS / 60_000} daqiqa ichida`);
    expect(EDIT_PROMPT).toContain('mijozning chatiga emas');
  });
});

describe('what becomes of an approved reply is said as it is (the third check: 3, 6, 7)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const approved = (over: Record<string, unknown> = {}) => row({ status: 'approved', ...over });
  const outbox = (over: Record<string, unknown>) =>
    ({ status: 'agent', lastError: null, releaseAt: null, nextStepAt: new Date(), sentAt: null, readDone: true, ...over }) as never;
  /** The card's own status line — the hour, or its absence, is read there and not in the customer's quoted lines. */
  const said = (d: DraftRow, o: never) => {
    const line = renderDraftCard(d, o)
      .split('\n')
      .find((l) => /^(✅|✖|⚠️|❓) /u.test(l));
    expect(line, 're-anchor: the card’s status line').toBeDefined();
    return line!;
  };
  const at = (local: string) => vi.useFakeTimers({ toFake: ['Date'], now: tk(local) });

  it('a hold that ends at a promised hour names it; Telegram’s own wait and a full hour name none (6)', () => {
    at('2026-10-29T21:45');
    // The night, a full day: `release_at` IS the hour the reply was promised for.
    const morning = tk('2026-10-30T08:30');
    expect(said(approved(), outbox({ releaseAt: morning, nextStepAt: morning }))).toBe('✅ Tasdiqlandi · 30.10 08:30 da ketadi.');

    // «Wait 40 minutes» at 21:45 ends at 22:25 — inside the night, which holds the reply to 08:30: the card named an
    // hour nobody could keep. A full hour is the same: a place frees when it frees.
    const flood = said(approved(), outbox({ nextStepAt: tk('2026-10-29T22:25') }));
    expect(flood).toBe('✅ Tasdiqlandi · navbatda — yuborish mumkin bo‘lishi bilan ketadi.');
    // A second of it is still «on its way».
    expect(said(approved(), outbox({ nextStepAt: new Date(tk('2026-10-29T21:45').getTime() + 40_000) }))).toBe('✅ Tasdiqlandi · yuborilmoqda…');
  });

  it('a promise already kept is not made again: held to 08:30, then waiting its turn at 08:41 (6)', () => {
    at('2026-10-30T08:41');
    const line = said(approved(), outbox({ releaseAt: tk('2026-10-30T08:30'), nextStepAt: tk('2026-10-30T08:46') }));
    expect(line).toContain('navbatda');
    expect(line).not.toMatch(/\d\d:\d\d/u);
  });

  it('a reply half gone says how far it got — and, waiting its turn, no hour for the rest (6)', () => {
    at('2026-10-29T16:10');
    const part = { partNo: 2, partsOf: 3, partsSent: 1 };
    expect(said(approved(), outbox({ ...part, nextStepAt: tk('2026-10-29T16:15') }))).toBe(
      '✅ Tasdiqlandi · 1/3 yuborildi, qolgani navbatda — yuborish mumkin bo‘lishi bilan ketadi.',
    );
    const morning = tk('2026-10-30T08:30');
    expect(said(approved(), outbox({ ...part, releaseAt: morning, nextStepAt: morning }))).toBe('✅ Tasdiqlandi · 1/3 yuborildi, qolgani 30.10 08:30 da ketadi.');
  });

  it('ended by the AI’s own newer reply: nobody is told «o‘zingiz javob berdingiz» (7)', () => {
    const line = said(approved(), outbox({ status: 'cancelled', lastError: 'agent_replied' }));
    expect(line).toBe('✖ Yuborilmadi — mijozga AI orqali yangiroq javob ketdi.');
    // A person who did answer is still told so.
    expect(said(approved(), outbox({ status: 'cancelled', lastError: 'human_replied' }))).toBe("✖ Yuborilmadi — o'zingiz javob berdingiz.");
  });

  it('not held past the customer’s line’s age — in the age this reply’s own clock keeps (3)', () => {
    const cut = outbox({ status: 'cancelled', lastError: 'too_old_by_then' });
    expect(said(approved(), cut)).toBe('✖ Yuborilmadi — ketadigan vaqtigacha mijozning xabari 24 soatdan eski bo‘lib qolardi.');
    const week = approved({ policy: { caseRelay: { caseId: 'c', week: true } } });
    expect(said(week, cut)).toBe('✖ Yuborilmadi — ketadigan vaqtigacha mijozning xabari 7 kundan eski bo‘lib qolardi.');
  });

  it('every reason the pump ends a reply with has its sentence — «bekor qilindi» explains nothing', () => {
    const step = readFileSync('src/modules/wms/agent/send-step.ts', 'utf8');
    const union = /export type FinalRefusal =([\s\S]*?);\n/u.exec(step)?.[1] ?? '';
    const reasons = [...union.matchAll(/\| '([a-z_]+)'/gu)].map((m) => m[1]!);
    expect(reasons, 're-anchor: the union’s members').toEqual(expect.arrayContaining(['agent_off', 'agent_replied', 'too_old_by_then', 'calc_person_offer']));
    const mute = reasons.filter((reason) => said(approved(), outbox({ status: 'cancelled', lastError: reason })) === '✖ Yuborilmadi — bekor qilindi.');
    expect(mute).toEqual([]);
  });
});

describe('a question closed over a line written by hand (the third check, 2)', () => {
  const line = (body: string, media: CaseQuote['media'] = null, fileName: string | null = null): CaseQuote => ({ body, media, fileName });
  const closed = (hand: readonly CaseQuote[], over: Partial<CaseCardInput> = {}) =>
    caseCardText({
      label: 'Lid: Bobur',
      question: 'Atir olamizmi?',
      status: 'closed',
      story: 'by_hand',
      deputy: false,
      next: null,
      told: null,
      quotes: [],
      hand,
      link: null,
      ...over,
    });
  const ADVICE = 'Bu javob bo‘lmasa, mijozga o‘zingiz yozing.';
  /** The lines between who wrote and what is left to do. */
  const printed = (hand: readonly CaseQuote[]) => {
    const lines = closed(hand).split('\n');
    const from = lines.findIndex((l) => l.startsWith('✍️'));
    const to = lines.indexOf(ADVICE);
    expect(to, 're-anchor: the advice stands under his words').toBeGreaterThan(from);
    return lines.slice(from + 1, to);
  };

  it('the card says who wrote, what he wrote and whose turn it is — then the question it was', () => {
    expect(closed([line('👍')]).split('\n')).toEqual([
      '❓ AI so‘rayapti · Lid: Bobur',
      '✍️ Mijozga xodimning o‘zi yozdi — bu savolga AI javob yozmaydi.',
      '│ 👍',
      ADVICE,
      '',
      'Atir olamizmi?',
    ]);
    // Over because the chat was taken with 🙋: nobody's words are asked for there.
    expect(closed([line('👍')], { story: null })).not.toContain(ADVICE);
  });

  it.each([
    ['photo', '', null, '│ [rasm]'],
    ['photo', 'mana shu', 'a.jpg', '│ [rasm] mana shu'],
    ['voice', '', 'voice.ogg', '│ [ovozli xabar]'],
    ['audio', '', 'a.mp3', '│ [audio]'],
    ['document', '', 'royxat.xlsx', '│ [fayl: royxat.xlsx]'],
    ['other', '', null, '│ [stiker, rasm yoki video]'],
  ] as const)('what has no words is named: %s «%s»', (media, body, file, said) => {
    expect(printed([line(body, media, file)])).toEqual([said]);
  });

  it('money is not on the card — nor half of it, where a long line is cut', () => {
    expect(printed([line('Yo‘l kira 1 200$ bo‘ladi')])).toEqual(['│ Yo‘l kira (narx — suhbatda) bo‘ladi']);
    for (let pad = 180; pad <= 200; pad++) {
      const [said] = printed([line(`${'a'.repeat(pad)} 14500$ bo‘ladi`)]);
      expect(said, String(pad)).not.toMatch(/\d/u);
      expect([...said!].length, String(pad)).toBeLessThanOrEqual(200);
    }
  });

  it('his newest three, and the cut is said; a reply seen on its way and stored is one line', () => {
    const many = ['bir', 'ikki', 'uch', 'to‘rt'].map((w) => line(w));
    expect(printed(many)).toEqual(['│ … (qisqartirildi)', '│ ikki', '│ uch', '│ to‘rt']);
    expect(printed(many.slice(1))).toEqual(['│ ikki', '│ uch', '│ to‘rt']);
    expect(printed([line('hozir'), line('hozir')])).toEqual(['│ hozir']);
  });

  it('a talkative day still fits one message, with its link', () => {
    const long = (n: number) => Array.from({ length: n }, (_, i) => line(`${i} ${'so‘z '.repeat(200)}`));
    const text = closed(long(4), { quotes: long(20), link: 'https://example.test/suhbatlar/1' });
    expect(text.length).toBeLessThanOrEqual(STAFF_TEXT_CAP);
    expect(text).toContain(ADVICE);
    expect(text.endsWith('🔗 https://example.test/suhbatlar/1')).toBe(true);
  });

  it.each([
    'Ok, rahmat', 'Xo‘p', "Xo'p aka", 'Xoʻp, rahmat', 'Bo‘pti, kelishdik', 'Ha', 'Tushundim, rahmat aka', 'Рахмат, хорошо', 'Спасибо, понятно!',
    'Thank you', '好的，谢谢', 'ممنون، سپاس', 'Assalomu alaykum', 'Салом!', '??', 'Алло', 'Javob bering', '👍', 'ok👍🏻', 'Rahmat 🙏🏼🙏🏼', '❤️', '',
  ])('«%s» asks for nothing', (body) => {
    expect(writesOn([{ body, media: null }])).toBe(false);
  });

  it.each([
    'Atir masalasi nima bo‘ldi?', 'Xo‘p, qancha turadi?', 'Rahmat, lekin javob qani', 'Olib kelasizlarmi', '50 kg', 'А что с духами?', '那香水呢？', 'Ok 👍🏻 qachon?',
  ])('«%s» does', (body) => {
    expect(writesOn([{ body, media: null }])).toBe(true);
  });

  it('a photo, a voice note or a file asks by itself; a sticker does not; among several lines one is enough', () => {
    for (const media of ['photo', 'voice', 'audio', 'document']) expect(writesOn([{ body: '', media }]), media).toBe(true);
    expect(writesOn([{ body: '', media: 'other' }])).toBe(false);
    expect(writesOn([{ body: 'mana', media: 'other' }]), 'a video with a caption').toBe(true);
    expect(writesOn([{ body: 'Ok, rahmat', media: null }, { body: 'Qachon keladi?', media: null }])).toBe(true);
    expect(writesOn([{ body: 'Ok', media: null }, { body: 'rahmat', media: null }])).toBe(false);
    expect(writesOn([])).toBe(false);
  });

  it('the pair read who, why the AI is silent, what was asked, what was written — and that it is theirs now', () => {
    expect(stillAskedText('Lid: Bobur', ['Atir olamizmi?'], [line('👍')]).split('\n')).toEqual([
      '✍️ Mijoz yana yozdi — Lid: Bobur',
      'AI javob yozmadi: bu chatga xodim o‘zi yozgan.',
      'AI so‘ragan savol: «Atir olamizmi?»',
      'Xodim yozgani:',
      '│ 👍',
      `Savol shu bilan yopilgan. ${ADVICE}`,
    ]);
  });

  it('…of two questions both are named; his line gone since leaves no empty heading; no money and no nameless title', () => {
    const text = stillAskedText('', ['Atir olamizmi?', 'Mijoz 1 200$ so‘rayapti, bo‘ladimi?'], []);
    expect(text.split('\n')).toEqual([
      '✍️ Mijoz yana yozdi — —',
      'AI javob yozmadi: bu chatga xodim o‘zi yozgan.',
      'AI so‘ragan savol: «Atir olamizmi?»',
      'AI so‘ragan savol: «Mijoz (narx — suhbatda) so‘rayapti, bo‘ladimi?»',
      `Savollar shu bilan yopilgan. ${ADVICE}`,
    ]);
  });
});

/**
 * The flight's address is his own to give (17 c), and since the third check a later reply does not wait for it: the card
 * that asked is gone, so the cards that stand after it are the only place he still reads the question (R2/R6).
 */
describe('the flight’s address question on a card that is not about it', () => {
  const question = `Mijozga avia narxi aytilgan (Avia: 12 kg, qayerdan: Ivu). — ${AVIA_ADDRESS_ORDER}`;
  const waits = (owed: boolean) => row({ policy: { aviaWaits: { question, since: '2026-12-21T05:12:00.000Z', owed } } });
  const linesOf = (d: DraftRow, sight: 'all' | 'own' | 'none' = 'all') =>
    renderDraftCardFull(d, null, [], { sight })
      .text.split('\n')
      .filter((l) => l.startsWith('📍'));

  it('one line, the question without the order to press ✏️ — that ✏️ belongs to a card that is gone', () => {
    expect(linesOf(waits(true))).toEqual(['📍 Mijoz avia manzilini hali kutyapti: Mijozga avia narxi aytilgan (Avia: 12 kg, qayerdan: Ivu).']);
    // Nobody asked for it: the line does not say the customer waits.
    expect(linesOf(waits(false))).toEqual(['📍 Avia manzili hali berilmagan: Mijozga avia narxi aytilgan (Avia: 12 kg, qayerdan: Ivu).']);
    expect(linesOf(row({}))).toEqual([]);
  });

  it('at the reader’s own sight: whoever may not read a price reads none in it (law 4)', () => {
    const dear = row({ policy: { aviaWaits: { question: `Mijoz 204 $ ni ko‘rdi. — ${AVIA_ADDRESS_ORDER}`, since: '2026-12-21T05:12:00.000Z', owed: true } } });
    expect(linesOf(dear)[0]).toContain('204 $');
    expect(linesOf(dear, 'none')).toEqual(['📍 Mijoz avia manzilini hali kutyapti: Mijoz (narx — suhbatda) ni ko‘rdi.']);
  });

  it('the reminder names the chat and the question, and no figure: it goes to both of them at one sight (law 4)', () => {
    expect(aviaWaitsText('Lid: Bobur', `Mijoz 204 $ ni ko‘rdi. — ${AVIA_ADDRESS_ORDER}`).split('\n')).toEqual([
      '📍 Avia manzili hali berilmagan — Lid: Bobur',
      'So‘ralgan: «Mijoz (narx — suhbatda) ni ko‘rdi.»',
      'Manzilni mijozga o‘zingiz yozing. Yozganingizdan keyin bu eslatma kelmaydi.',
    ]);
    // Masked before the cut: the half of a price that fits reads as a whole one.
    const long = aviaWaitsText('', `${'a'.repeat(295)} 1200 $ dedi. — ${AVIA_ADDRESS_ORDER}`);
    expect(long.split('\n')[0]).toBe('📍 Avia manzili hali berilmagan — —');
    expect(long).not.toMatch(/\d/u);
  });

  it('the card that asked, once it is closed, says the question stands and whose hand the address waits for', () => {
    const LEFT = '📍 Avia manzili savoli ochiq qoldi — manzilni mijozga o‘zingiz yozing.';
    const asked = (over: Record<string, unknown>) => row({ needsOwner: true, ownerQuestion: question, policy: { forcedQuestion: 'avia' }, ...over });
    expect(linesOf(asked({ status: 'superseded' }))).toEqual([LEFT]);
    expect(linesOf(asked({ status: 'expired' }))).toEqual([LEFT]);
    // While it lives it asks by itself, and a person who pressed ❌ or 🙋 on it knows: neither is told again.
    for (const status of ['pending', 'editing', 'rejected', 'taken_over', 'approved']) expect(linesOf(asked({ status })), status).toEqual([]);
    // Another question's card leaves nothing open about an address.
    expect(linesOf(row({ needsOwner: true, ownerQuestion: 'Shanba ishlaysizmi?', status: 'superseded' }))).toEqual([]);
  });
});
