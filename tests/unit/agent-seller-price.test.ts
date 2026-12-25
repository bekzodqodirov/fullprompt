import { describe, expect, it } from 'vitest';
import { colleagueOfCards, sellerPriceStands, withSellerTerms, type SellerPrice } from '@/modules/wms/agent/colleague-client';
import { machineMayTouch } from '@/modules/wms/agent/machine-owner';
import { withSellerLine } from '@/modules/wms/agent/run';

/** «Hamkasb mijozi» (stage 3a P4), its pure half. */
const now = new Date('2026-12-23T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const price = (p: Partial<SellerPrice> = {}): SellerPrice => ({ amount: 100, at: daysAgo(3), ai: false, ...p });

describe('does his seller’s price stand', () => {
  it.each([
    ['nothing given', [], 30, false],
    ['given this week', [price()], 30, true],
    ['on the last day', [price({ at: daysAgo(30) })], 30, true],
    ['a day past it', [price({ at: daysAgo(31) })], 30, false],
    ['undated on an open card', [price({ at: null })], 30, true],
    ['the machine’s own', [price({ ai: true })], 30, false],
    ['the machine’s, and a person’s', [price({ ai: true }), price()], 30, true],
    ['no figure', [price({ amount: null }), price({ amount: 0 })], 30, false],
    ['switched off', [price()], 0, false],
  ] as const)('%s', (_n, prices, days, stands) => {
    expect(sellerPriceStands([...prices], days, now)).toBe(stands);
  });
});

describe('whose customer it is', () => {
  const me = 'seat';
  const none = { client: null, deals: [], lead: null };
  it.each([
    ['his client', { ...none, client: { sellerId: 'ali' } }, 'ali'],
    ['our own client', { ...none, client: { sellerId: me } }, null],
    ['nobody’s client', { ...none, client: { sellerId: null } }, null],
    ['our client, his deal', { ...none, client: { sellerId: me }, deals: [{ ownerId: 'ali', clientSellerId: me }] }, 'ali'],
    ['his lead', { ...none, lead: { ownerId: 'ali' } }, 'ali'],
    ['an unowned lead', { ...none, lead: { ownerId: null } }, null],
  ])('%s', (_n, cards, who) => expect(colleagueOfCards(cards, [me])).toBe(who));

  it('a colleague is named exactly where the machine may not touch a card', () => {
    for (const sellerId of [null, me, 'ali', 'vali']) {
      expect(colleagueOfCards({ ...none, client: { sellerId } }, [me]) !== null).toBe(!machineMayTouch({ kind: 'client', sellerId }, [me]));
      expect(colleagueOfCards({ ...none, lead: { ownerId: sellerId } }, [me]) !== null).toBe(!machineMayTouch({ kind: 'lead', ownerId: sellerId }, [me]));
    }
  });
});

describe('«aniq shartlarni menejeringiz aytadi»', () => {
  const LINE = 'Aniq shartlarni menejeringiz Ali aytadi.';
  it('ends the reply, but a question stays the last thing said', () => {
    expect(withSellerTerms('Kubi 110 dollar.', 'uz', 'Ali')).toBe(`Kubi 110 dollar.\n${LINE}`);
    expect(withSellerTerms('Kubi 110 dollar. Necha kub yukingiz bor?', 'uz', 'Ali')).toBe(`Kubi 110 dollar.\n${LINE}\nNecha kub yukingiz bor?`);
    expect(withSellerTerms('Necha kub?', 'uz', 'Ali')).toBe(`${LINE}\nNecha kub?`);
  });
  it('is said once, and not at all in a language nobody approved it in', () => {
    const once = withSellerTerms('Kubi 110 dollar.', 'uz', 'Ali');
    expect(withSellerTerms(once, 'uz', 'Ali')).toBe(once);
    for (const l of ['fa', 'zh'] as const) expect(withSellerTerms('x.', l, 'Ali')).toBe('x.');
  });
  it('rides only a reply that priced off the table, for the manager the card names', () => {
    const c = { replyNeeded: true, replyText: 'Kubi 110 dollar.', language: 'uz', glossUz: '', parts: [{ kind: 'prose', body: 'Kubi 110 dollar.' }] } as never;
    const priced = { tools: [{ ok: true, estimate: { x: 1 } }] } as never;
    const ctx = { identity: { managerName: 'Ali' } } as never;
    const ali = { userId: 'u', name: 'Ali', priced: false };
    expect(withSellerLine(c, priced, ctx, ali).replyText).toContain(LINE);
    expect(withSellerLine(c, { tools: [{ ok: true }] } as never, ctx, ali)).toBe(c);
    expect(withSellerLine(c, priced, ctx, { ...ali, name: 'Vali' })).toBe(c);
    expect(withSellerLine(c, priced, ctx, null)).toBe(c);
  });
});
