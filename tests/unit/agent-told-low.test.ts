import { describe, expect, it } from 'vitest';
import { toldLowVerdict } from '../../src/modules/wms/agent/quotes';
import { toldLowText } from '../../src/modules/wms/agent/told-low';

/** A price the AI told, and the VED's later figure (stage 4, P4): his ⭐ «≤ $50 — aytilgan narx qoladi». */
describe('a told price against the new one', () => {
  it.each([
    [1100, 1100, 'same'],
    [1100, 1099.99, 'lower'],
    [1100, 1100.01, 'honour'],
    [1100, 1150, 'honour'],
    [1100, 1150.01, 'correct'],
    // Binary floating point: 0.1 + 0.2 is no cent dearer than 0.3.
    [0.3, 0.1 + 0.2, 'same'],
  ] as const)('told %s, now %s → %s', (told, now, want) => {
    expect(toldLowVerdict({ told, now, keepUsd: 50 })).toBe(want);
  });

  it('«0» in the setting keeps nothing: a cent dearer is a correction', () => {
    expect(toldLowVerdict({ told: 100, now: 100.01, keepUsd: 0 })).toBe('correct');
  });

  it('a reader who may read no client price is told in words, with no figure', () => {
    const facts = { label: 'mijoz', told: 1100, now: 1150, outcome: 'kept' as const };
    expect(toldLowText(facts, true)).toContain('1 100 $');
    expect(toldLowText(facts, false)).not.toMatch(/\d/u);
  });

  it('a card that could not take the price is named, never called written', () => {
    const text = toldLowText({ label: 'mijoz', told: 1100, now: 1150, outcome: 'kept', skip: 'karta boshqa hodimniki' }, true);
    expect(text).toContain('Kartaga yozilmadi: karta boshqa hodimniki');
    expect(text).not.toContain('Kartaga ham');
  });
});
