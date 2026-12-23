import { describe, expect, it } from 'vitest';
import { AVIA_DAYS_DEFAULT } from '@/modules/platform/settings/service';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { openCodeCardText, openCodeExtra } from '@/modules/wms/agent/act-card';
import { closingLocaleOf, closingParts, codeLine, duplicatesTail, factMd5, idTail, warehouseFactFor } from '@/modules/wms/agent/closing';
import type { OpenCodeFacts } from '@/modules/wms/agent/open-code';
import { stableHead } from '@/modules/wms/agent/prompt';
import { openedCodeLine } from '@/modules/wms/agent/record-text';

/**
 * What an opened code writes to the customer (stage 1c P6, §4.6): three blocks the CODE builds, never the model — and
 * the card the pair decide on, whose «Mijozga ketadi:» is those same blocks.
 */
const YIWU = { id: '0190a000-0000-7000-8000-00000000aa01', question: 'Ivu (Yiwu) ombor manzili', answer: '义乌市测试路 7 号\n 唛头: GS…\n' };
const GZ = { id: '0190a000-0000-7000-8000-00000000aa02', question: 'Guanchjou ombor manzili', answer: '广州市白云区试验大道 5 号' };
const URL_ = 'https://t.me/gsr_bot?start=mijoz';

describe('closingParts', () => {
  it('code · address · bot, each a block; the address is the fact byte for byte and carries what it was read from', () => {
    const parts = closingParts({ code: 'GS1042', locale: 'uz', fact: YIWU, botUrl: URL_ });
    expect(parts.map((p) => p.kind)).toEqual(['block', 'block', 'block']);
    expect(parts[0]!.body).toBe('Sizning kodingiz: GS1042. Yetkazib beruvchingiz har bir qutiga shu kodni yozsin (markirovka).');
    expect(parts[1]!.body).toBe(YIWU.answer);
    expect(parts[1]!.blockRef).toEqual({ factId: YIWU.id, md5: factMd5(YIWU.answer) });
    expect(parts[2]!.body).toContain(URL_);
  });

  it('the flight builds no address, a customer the bot cannot open for gets no link', () => {
    const air = closingParts({ code: 'GS1042', locale: 'ru', fact: null, botUrl: null });
    expect(air).toHaveLength(1);
    expect(air[0]!.body).toBe('Ваш код: GS1042. Попросите поставщика написать его на каждой коробке (маркировка).');
    expect(air[0]!.blockRef ?? null).toBeNull();
  });

  it('a chat in a language with no approved wording is written to in one he can check', () => {
    expect([null, 'uz', 'uz_cyrl', 'ru', 'en', 'fa', 'zh'].map((l) => closingLocaleOf(l as never))).toEqual(['uz', 'uz', 'uz_cyrl', 'ru', 'en', 'en', 'en']);
    for (const l of ['uz', 'uz_cyrl', 'ru', 'en'] as const) expect(codeLine('GS7', l)).toContain('GS7');
  });
});

describe('warehouseFactFor — the city the customer named, or a question back', () => {
  const both = [YIWU, GZ];
  it.each([
    ['Yiwudan jo‘nataman', YIWU.id],
    ['из Гуанчжоу отправлю', GZ.id],
    ['义乌发货', YIWU.id],
  ])('«%s»', (line, id) => expect(warehouseFactFor(line, both)).toMatchObject({ ok: true, fact: { id } }));
  it.each([
    [null, 'none'],
    ['jo‘nataman', 'none'],
    ['Pekindan jo‘nataman', 'none'],
    ['Yiwu va Guanchjoudan', 'many'],
    ['Qashqardan', 'kashgar'],
    ['Yiwudan Qashqarga olib borib beraman', 'kashgar'],
  ])('«%s» → %s', (line, why) => expect(warehouseFactFor(line, both)).toEqual({ ok: false, why }));
  it('two live addresses for one city are his to tidy, never ours to pick', () => {
    expect(warehouseFactFor('Yiwudan', [YIWU, { ...YIWU, id: 'x' }])).toEqual({ ok: false, why: 'many' });
  });
});

const ACT = '0190a000-0000-7000-8000-0000000000ff';
const DUP = { id: '0190a000-0000-7000-8000-00001234abcd', code: 'GS323', name: 'Aziz aka' };
const act = (over: Partial<OpenCodeFacts> = {}): OpenCodeFacts =>
  ({
    actId: ACT,
    status: 'asked',
    error: null,
    result: null,
    leadName: 'Sardor',
    phone: '+998901112233',
    commitLine: 'Bo‘ldi,\n jo‘nataman',
    air: false,
    warehouse: 'Ivu (Yiwu)',
    factGone: false,
    duplicates: [],
    blocks: ['Kod…', YIWU.answer],
    ...over,
  }) as OpenCodeFacts;
const buttons = (a: OpenCodeFacts, extra: Record<string, unknown> = {}) =>
  ((buttonsFor('AgentCase', { caseId: YIWU.id, live: true, ...openCodeExtra(a), ...extra }) ?? []) as { text: string; callback_data: string }[][]).flat();

describe('the pair’s card', () => {
  it('names the lead, the number, his words on one line, the warehouse, and exactly what the customer will read', () => {
    const text = openCodeCardText({ act: act(), note: null, link: null });
    expect(text).toContain('🆕 Kod ochishga tayyor · Sardor');
    expect(text).toContain('📞 +998901112233');
    expect(text).toContain('Mijoz: «Bo‘ldi, jo‘nataman»');
    expect(text).toContain(`Mijozga ketadi:\nKod…\n—\n${YIWU.answer}`);
    expect(buttons(act()).map((b) => b.callback_data)).toEqual([`ag:o:${ACT}`, `ag:q:${ACT}`, `ag:m:${YIWU.id}`]);
  });

  it('a duplicate is named and offered first; every button fits Telegram’s 64 bytes', () => {
    const a = act({ duplicates: [DUP] });
    expect(openCodeCardText({ act: a, note: null, link: null })).toContain('⚠️ Bu raqamda mijoz bor: GS323 — Aziz aka');
    const drawn = buttons(a);
    expect(drawn[0]).toEqual({ text: '🔗 GS323 ga biriktirish', callback_data: `ag:w:${ACT}:1234abcd` });
    expect(drawn[1]).toEqual({ text: '🆕 Baribir yangi kod', callback_data: `ag:o:${ACT}:${duplicatesTail([DUP.id])}` });
    for (const b of drawn) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
    expect(idTail(DUP.id)).toBe('1234abcd');
  });

  it('the list’s stamp is the SET’s: the order does not matter, one more client does', () => {
    expect(duplicatesTail(['b', 'A'])).toBe(duplicatesTail(['a', 'B']));
    expect(duplicatesTail(['a', 'b'])).not.toBe(duplicatesTail(['a', 'b', 'c']));
  });

  it('decided, it says what happened, promises nothing more and keeps no button', () => {
    const done = act({ status: 'done', result: { clientCode: 'GS1042', minted: true } as OpenCodeFacts['result'] });
    const text = openCodeCardText({ act: done, note: 'eslatma', link: null });
    expect(text).toContain('✅ Kod ochildi: GS1042 · Sardor');
    expect(text).not.toMatch(/Mijozga ketadi|eslatma/);
    expect(buttonsFor('AgentCase', { caseId: YIWU.id, live: false, ...openCodeExtra(done) })).toBeNull();
    expect(openCodeCardText({ act: act({ status: 'refused' }), note: null, link: null })).toContain('✖ Kod ochilmadi');
  });

  it('a hidden number and a flight are said', () => {
    const text = openCodeCardText({ act: act({ phone: null, air: true, warehouse: null }), note: null, link: null });
    expect(text).toContain('📵 raqam yashirin — kod telefonsiz ochiladi');
    expect(text).toContain('✈️ Avia — manzil yuborilmaydi, o‘zingiz yozasiz');
  });
});

const HEAD = { askOwner: true, styleGuide: null, facts: [], priceArmed: false, calcPricing: false, lessons: [], persona: '', aviaDays: AVIA_DAYS_DEFAULT, turnParts: 3 };

describe('what the model is told', () => {
  it('while the act is his alone the prompt does not know the tool exists', () => {
    const head = (openCode: boolean) => JSON.stringify(stableHead({ ...HEAD, openCode }));
    expect(head(false)).not.toContain('open_code');
    expect(head(true)).toContain('open_code');
  });

  it('an opened code is in the chat’s record with where its message stands', () => {
    const c = { code: 'GS1042', openedAt: new Date('2026-12-20T06:00:00Z'), noAddress: false };
    expect(openedCodeLine({ ...c, message: 'sent' })).toContain('kod va manzil mijozga yuborildi — qaytadan yuborma');
    expect(openedCodeLine({ ...c, message: 'going', noAddress: true })).toContain('kod hozir yuborilmoqda');
    expect(openedCodeLine({ ...c, message: 'lost' })).toContain('YETMADI');
  });
});
