import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inboxTotals } from '@/modules/wms/agent/inbox';

describe('«AI qutisi»: the number on the tab is the number on «Hammasi»', () => {
  it('counts the «remember this?» cards where they are drawn: among the questions, and once', () => {
    const counts = { savol: 1, ruxsat: 2, shikoyat: 0, tekshiruv: 1, signal: 1, mine: 0 };
    expect(inboxTotals(counts, 1)).toEqual({ all: 6, by: { savol: 2, ruxsat: 2, shikoyat: 0, tekshiruv: 1, signal: 1 } });
    expect(inboxTotals(null, 2).all).toBe(2);
  });

  it('both places ask it', () => {
    const dir = 'src/app/(protected)/suhbatlar/ai';
    for (const file of ['page.tsx', 'inbox-section.tsx']) {
      expect(readFileSync(`${dir}/${file}`, 'utf8'), file).toContain('inboxTotals(');
    }
  });
});

describe('«Kunlik tekshiruv» shows the NEWEST sample, which on a Saturday is Friday’s', () => {
  // The rows carry their own dates; the sentence over them must not claim a day.
  const TODAY = { uz: /bugun/iu, ru: /сегодня/iu, 'zh-CN': /今天|今日/u, en: /today/iu };
  it.each(Object.entries(TODAY))('%s', (locale, today) => {
    const words = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agentAi as Record<string, string>;
    for (const key of ['sampleHint', 'sampleEmpty']) {
      expect(words[key], key).toBeTruthy();
      expect(words[key], key).not.toMatch(today);
    }
  });
});
