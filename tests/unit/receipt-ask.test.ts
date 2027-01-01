import { describe, expect, it } from 'vitest';
import { ASK_OPS, askKeyboard, askText, specialOf, type AskView } from '@/modules/platform/telegram/receipt-ask';
import { buttonsFor, parseCallback } from '@/modules/platform/telegram/staff-bot';
import { morningLists, morningText } from '@/modules/wms/receipts/ask-morning';
import type { QuestionRow } from '@/modules/wms/receipts/questions';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const view = (over: Partial<AskView> = {}): AskView => ({
  receiptId: ID, title: 'GS500 · prixod YW-1', cargo: 'x · 40 karobka', goods: null, goodsKnown: false, customs: null, tax: null, special: null, returned: null, waiting: false, next: null, ...over,
});

describe('a prixod’s questions in the bot', () => {
  it('draws only buttons the parser takes, with and without a card link', () => {
    for (const v of [view(), view({ special: ['battery', 'brand'], customs: 'client', tax: 'no', goods: 'y' })]) {
      const drawn = askKeyboard(v, 'https://gsrwms.uz').inline_keyboard.flat().flatMap((b) => ('callback_data' in b ? [b.callback_data] : []));
      for (const data of drawn) {
        expect(parseCallback(data), data).not.toBeNull();
        expect(data.length).toBeLessThanOrEqual(64);
      }
    }
    expect(askKeyboard(view(), null).inline_keyboard.flat().some((b) => 'url' in b)).toBe(false);
    for (const op of ASK_OPS) expect(parseCallback(`pq:${op}:${ID}`)).toEqual({ kind: 'receipt_ask', op, receiptId: ID });
    for (const bad of [`pq:zz:${ID}`, 'pq:o', `pq:o:${ID.toUpperCase()}`]) expect(parseCallback(bad)).toBeNull();
  });

  it('a mark that stands is drawn as the press that takes it off, so a repeated press changes nothing', () => {
    const data = askKeyboard(view({ special: ['battery'] }), null).inline_keyboard.flat().map((b) => ('callback_data' in b ? b.callback_data : ''));
    expect(data).toContain(`pq:xb:${ID}`);
    expect(data).toContain(`pq:sl:${ID}`);
    expect(specialOf('xb')).toEqual({ kind: 'battery', on: false });
    expect(specialOf('sr')).toEqual({ kind: 'brand', on: true });
    expect(specialOf('s0')).toBeNull();
  });

  it('says «not asked» in words, never as «no»', () => {
    expect(askText(view()).match(/so‘ralmagan/g)).toHaveLength(4);
    expect(askText(view({ tax: 'no', special: [] })).match(/so‘ralmagan/g)).toHaveLength(2);
    expect(askText(view({ goodsKnown: true }))).toContain('tarkib yozilgan');
  });

  it('the announcements carry the door', () => {
    expect(buttonsFor('ReceiptQuestions', { ask: true, receiptId: ID.toUpperCase() })).toEqual([[{ text: '📝 Savollarga javob', callback_data: `pq:o:${ID}` }]]);
    expect(buttonsFor('ReceiptQuestions', { asks: [{ receiptId: ID, label: 'GS5 · YW-1' }, { receiptId: 'junk' }] })).toEqual([[{ text: '📝 GS5 · YW-1', callback_data: `pq:o:${ID}` }]]);
    expect(buttonsFor('ReceiptQuestions', { receiptId: ID })).toBeNull();
  });
});

describe('who hears in the morning', () => {
  const TODAY = '2027-01-05';
  const row = (over: Partial<QuestionRow>) =>
    ({ receiptId: ID, number: 'YW-1', code: 'GS5', receivedAt: new Date('2027-01-04T08:00:00Z'), owed: [{ owner: 'ask', step: 'tax' }], turn: 'ask', askerId: 'seller', askerName: 'Dilnoza', late: 0, ...over }) as QuestionRow;
  const who = (r: QuestionRow, clerks = ['clerk']) => [...morningLists([r], { clerks, owners: ['boss'] }, TODAY).keys()].sort();

  it('the seller first, the malumotchi from a day late, the owner from the second', () => {
    expect(who(row({}))).toEqual(['seller']);
    expect(who(row({ late: 1 }))).toEqual(['clerk', 'seller']);
    expect(who(row({ late: 2 }))).toEqual(['boss', 'clerk', 'seller']);
  });
  it('a client nobody sells to is the malumotchi’s, and the owner’s while nobody holds the role', () => {
    expect(who(row({ askerId: null }))).toEqual(['clerk']);
    expect(who(row({ askerId: null }), [])).toEqual(['boss']);
  });
  it('today’s cargo and the VED’s work are nobody’s question', () => {
    expect(who(row({ receivedAt: new Date('2027-01-04T20:00:00Z') }))).toEqual([]);
    expect(who(row({ owed: [{ owner: 'ved', step: 'code' }], turn: 'ved', late: 3 }))).toEqual([]);
  });
  it('the worst is first, and another person’s prixod names its seller', () => {
    const rows = morningLists([row({ number: 'A' }), row({ number: 'B', late: 3 })], { clerks: ['clerk'], owners: [] }, TODAY).get('seller')!;
    expect(rows.map((r) => r.number)).toEqual(['B', 'A']);
    expect(morningText(rows, 'seller', 'L')).not.toContain('Dilnoza');
    expect(morningText(rows, 'clerk', 'L')).toContain('sotuvchi Dilnoza · 3 kun kechikdi');
  });
});
