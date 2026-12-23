import { describe, expect, it } from 'vitest';
import { endOfTashkentDay, estimateValidUntil, sameTold, toldLowVerdict } from '@/modules/wms/agent/quotes';

describe('the told price against the new one', () => {
  it.each([
    [1000, 1000, 'same'],
    [1000, 900, 'lower'],
    [1000, 1000.01, 'honour'],
    [1000, 1049.99, 'honour'],
    [1000, 1050, 'honour'],
    [1000, 1050.01, 'correct'],
    // 0.1 + 0.2 arithmetic must not move the boundary: 1050.10 − 1000.10 is 50 to the cent.
    [1000.1, 1050.1, 'honour'],
  ] as const)('told %s, now %s → %s', (told, now, verdict) => {
    expect(toldLowVerdict({ told, now, keepUsd: 50 })).toBe(verdict);
  });

  it('a keep of zero keeps nothing', () => {
    expect(toldLowVerdict({ told: 100, now: 100.01, keepUsd: 0 })).toBe('correct');
  });
});

describe('until when a told price holds', () => {
  const told = new Date('2026-12-28T10:00:00Z');
  it('N days', () => {
    expect(estimateValidUntil(told, 7, null).toISOString()).toBe('2027-01-04T10:00:00.000Z');
  });
  it('never past the last Tashkent day of its own list', () => {
    expect(estimateValidUntil(told, 7, '2026-12-31').toISOString()).toBe('2026-12-31T18:59:59.999Z');
    expect(estimateValidUntil(told, 1, '2026-12-31').toISOString()).toBe('2026-12-29T10:00:00.000Z');
  });
  it('the day ends at Tashkent midnight', () => {
    expect(endOfTashkentDay('2026-12-31').toISOString()).toBe('2026-12-31T18:59:59.999Z');
  });
  it('the same money is half a cent apart at most', () => {
    expect(sameTold(10, 10.004)).toBe(true);
    expect(sameTold(10, 10.01)).toBe(false);
  });
});
