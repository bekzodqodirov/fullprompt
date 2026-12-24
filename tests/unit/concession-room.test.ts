import { describe, expect, it } from 'vitest';
import { concessionOf, concessionRoom, dollarsWords, markupPrice, priceLessPercent, type MarkupRule } from '@/modules/wms/agent/calc-markup';

/**
 * The room for a discount (stage 6 P1, his 23 c: «chegirma faqat ustamadan»). The floor is the VED's figure rounded UP to
 * a dollar, and nothing the machine gives alone may ever come under it — walked over every floor and rule, because one
 * rounding in the wrong direction is one job a night sold below its cost.
 */

const RULES: MarkupRule[] = [
  { kind: 'percent', hundredths: 1 },
  { kind: 'percent', hundredths: 300 },
  { kind: 'percent', hundredths: 750 },
  { kind: 'percent', hundredths: 1000 },
  { kind: 'percent', hundredths: 2500 },
  { kind: 'fixed', dollars: 1 },
  { kind: 'fixed', dollars: 7 },
  { kind: 'fixed', dollars: 50 },
  { kind: 'fixed', dollars: 333 },
];

describe('the room for a discount', () => {
  it('no markup is no room at all', () => {
    expect(concessionRoom({ baseCents: 100_000n, rule: { kind: 'none' } })).toBe(0n);
    expect(concessionRoom({ baseCents: 100_001n, rule: { kind: 'none' } })).toBe(0n);
  });

  it('literal figures: $1 000 and a $100 markup leave $100, of which half is $50', () => {
    const room = concessionRoom({ baseCents: 100_000n, rule: { kind: 'fixed', dollars: 100 } });
    expect(room).toBe(100n);
    expect(concessionOf(room, 50)).toBe(50n);
  });

  it('the floor is rounded UP: $1 000.01 is a floor of $1 001', () => {
    const base = 100_001n;
    const rule: MarkupRule = { kind: 'fixed', dollars: 100 };
    const told = markupPrice({ baseCents: base, rule }).clientDollars;
    expect(told - concessionRoom({ baseCents: base, rule })).toBe(1001n);
  });

  it('half of a room of one dollar is nothing to give', () => {
    expect(concessionOf(1n, 50)).toBeNull();
    expect(concessionOf(2n, 50)).toBe(1n);
    expect(concessionOf(0n, 50)).toBeNull();
    expect(concessionOf(-5n, 50)).toBeNull();
  });

  it('never under the floor, over every floor from $100 to $20 000 and nine markups', () => {
    let under = 0;
    let given = 0;
    for (let dollars = 100; dollars <= 20_000; dollars += 7) {
      for (const cents of [0n, 1n, 49n, 99n]) {
        const base = BigInt(dollars) * 100n + cents;
        for (const rule of RULES) {
          const told = markupPrice({ baseCents: base, rule }).clientDollars;
          const give = concessionOf(concessionRoom({ baseCents: base, rule }), 50);
          if (give === null) continue;
          given++;
          if (give < 1n || (told - give) * 100n < base) under++;
        }
      }
    }
    expect(given).toBeGreaterThan(50_000);
    expect(under).toBe(0);
  });
});

describe("a person's percent", () => {
  it('literal figures, rounded down in the customer\'s favour', () => {
    expect(priceLessPercent(1100n, 3)).toBe(1067n);
    expect(priceLessPercent(1100n, 5)).toBe(1045n);
    expect(priceLessPercent(333n, 3)).toBe(323n);
  });

  it('a percent out of its bounds is no price', () => {
    for (const p of [0, -1, 51, 2.5, Number.NaN]) expect(priceLessPercent(1100n, p), String(p)).toBeNull();
  });

  it('prints the thousands apart', () => {
    expect(dollarsWords(12_345n)).toContain('12');
    expect(dollarsWords(12_345n).replace(/\D/g, '')).toBe('12345');
  });
});
