import { describe, expect, it } from 'vitest';
import type { StoredEstimate } from '@/modules/wms/agent/auto-money';
import { cardVerdict, QUOTE_SKIP_WORDS, statedEstimates } from '@/modules/wms/agent/quote-card';

const truck = (total: number, m3: number): StoredEstimate => ({ tool: 'yolkira_estimate', kg: 2000, m3, zone: 'cn', day: '2026-12-20', total, rate: total / m3, unit: 'm3' });

describe('statedEstimates — only a figure the sent words state', () => {
  it('keeps the stated one, once, and drops what was priced and never said', () => {
    const stored = [truck(2760, 12), truck(2760, 12), truck(3450, 15)];
    expect(statedEstimates('Yo‘lkira 2 760 $ bo‘ladi.', stored)).toEqual([truck(2760, 12)]);
    expect(statedEstimates('12 kub, 2000 kg.', stored)).toEqual([]);
    expect(statedEstimates('', stored)).toEqual([]);
  });
});

describe('cardVerdict — a person’s word on the card is never overwritten', () => {
  const card = { mayTouch: true, open: true, amount: null, currency: null, m3: null, kg: null };
  const quote = { m3: 12, kg: 2000 };
  const mine = { toldUsd: 2760, m3: 12, kg: 2000 };
  it('an empty quote and the machine’s own previous one are written', () => {
    expect(cardVerdict(card, null, quote)).toEqual({ write: true });
    expect(cardVerdict({ ...card, amount: 2760, currency: 'USD', m3: 12, kg: 2000 }, mine, { m3: 15, kg: 3000 })).toEqual({ write: true });
  });
  it.each([
    ['a colleague’s card', { mayTouch: false }, null, 'boshqa'],
    ['a closed card', { open: false }, null, QUOTE_SKIP_WORDS.closed],
    ['a typed price', { amount: 2500, currency: 'USD' }, null, QUOTE_SKIP_WORDS.person],
    ['the machine’s price corrected by hand', { amount: 2700, currency: 'USD' }, mine, QUOTE_SKIP_WORDS.person],
    ['the same number in another currency', { amount: 2760, currency: 'CNY' }, mine, QUOTE_SKIP_WORDS.person],
    ['a typed volume', { m3: 14 }, null, QUOTE_SKIP_WORDS.sizes],
    ['a volume corrected under the machine’s price', { amount: 2760, currency: 'USD', m3: 14, kg: 2000 }, mine, QUOTE_SKIP_WORDS.sizes],
  ])('%s is left alone', (_name, on, own, why) => {
    const v = cardVerdict({ ...card, ...on }, own, quote);
    expect(v.write).toBe(false);
    if (!v.write && why !== 'boshqa') expect(v.skip).toBe(why);
  });
});
