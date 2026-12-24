import { describe, expect, it } from 'vitest';
import {
  FRIDAY_DEFAULT_TEXTS,
  FRIDAY_LOCALES,
  FRIDAY_TEXT_MAX,
  fridayStepAt,
  fridayTextRefusal,
  nextGreetingDay,
} from '@/modules/wms/agent/friday-rules';

/** The Friday greeting's clock and its words (stage 8 P3). Tashkent is UTC+5 the whole year; 2031-01-03 is a Friday. */
const tashkent = (day: string, time: string) => new Date(`${day}T${time}:00+05:00`);

describe('the clock of a Friday', () => {
  it.each([
    ['08:29', 'none'],
    ['08:30', 'plan'],
    ['13:59', 'plan'],
    ['14:00', 'send'],
    ['17:29', 'send'],
    ['17:30', 'close'],
  ])('at %s the step is %s', (time, step) => {
    expect(fridayStepAt(tashkent('2031-01-03', time)).step).toBe(step);
  });

  it('does nothing on any other day, and the day is Tashkent’s', () => {
    expect(fridayStepAt(tashkent('2031-01-02', '15:00')).step).toBe('none');
    expect(fridayStepAt(tashkent('2031-01-04', '15:00')).step).toBe('none');
    // 23:30 UTC on Thursday is already Friday there, before the plan's hour.
    expect(fridayStepAt(new Date('2031-01-02T23:30:00Z'))).toEqual({ step: 'none', day: '2031-01-03' });
  });

  it('names the next greeting day: today until the window ends, the next Friday after', () => {
    expect(nextGreetingDay(tashkent('2031-01-01', '12:00'))).toBe('2031-01-03');
    expect(nextGreetingDay(tashkent('2031-01-03', '10:00'))).toBe('2031-01-03');
    expect(nextGreetingDay(tashkent('2031-01-03', '18:00'))).toBe('2031-01-10');
  });
});

describe('the words that may be approved', () => {
  it('the texts the page offers pass their own rule', () => {
    for (const l of FRIDAY_LOCALES) expect(fridayTextRefusal(FRIDAY_DEFAULT_TEXTS[l])).toBeNull();
  });

  it.each([
    ['', 'greeting_empty'],
    ['   ', 'greeting_empty'],
    ['Juma muborak! '.repeat(60), 'greeting_long'],
    ['Juma muborak! 10% chegirma', 'greeting_figure'],
    ['Juma muborak! gsrwms.uz', 'greeting_link'],
    ['Juma muborak! https://example.com', 'greeting_link'],
    ['Juma muborak! @gsr_bot', 'greeting_link'],
  ])('refuses «%s»', (text, why) => {
    expect(fridayTextRefusal(text)).toBe(why);
  });

  it('the length is counted in characters', () => {
    expect(fridayTextRefusal('a'.repeat(FRIDAY_TEXT_MAX))).toBeNull();
    expect(fridayTextRefusal('a'.repeat(FRIDAY_TEXT_MAX + 1))).toBe('greeting_long');
  });
});
