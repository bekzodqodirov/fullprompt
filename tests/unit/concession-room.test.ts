import { describe, expect, it } from 'vitest';
import { dollarsWords, priceLessPercent } from '@/modules/wms/agent/calc-markup';

/** The arithmetic of the percent a PERSON presses on a discount card (stage 6 P1): the machine has none of its own. */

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
