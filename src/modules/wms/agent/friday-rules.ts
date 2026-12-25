import { addDays, mondayOf, tashkentDay, tashkentMinute } from '../../platform/time/tashkent';

/**
 * «Juma tabrigi» — the half that decides and touches nothing (stage 8 P3, the bot's half; his answer 26 a). Pure and
 * client-safe: the page's form and the tick read one set of rules.
 */

/** The languages a greeting is written in. A client who reads the bot in English gets none, and the page counts them. */
export const FRIDAY_LOCALES = ['uz', 'ru'] as const;
export type FridayLocale = (typeof FRIDAY_LOCALES)[number];
export type FridayTexts = Record<FridayLocale, string>;

/** What the page offers before anybody has approved anything. Never sent from here: only an approved row is sent. */
export const FRIDAY_DEFAULT_TEXTS: FridayTexts = {
  uz: 'Juma muborak! GSR LOGISTICS jamoasi sizga tinchlik va baraka tilaydi. 🤲',
  ru: 'Джума мубарак! Команда GSR LOGISTICS желает вам мира и благополучия. 🤲',
};

export const FRIDAY_TEXT_MAX = 500;

export type FridayTextRefusal = 'greeting_empty' | 'greeting_long' | 'greeting_figure' | 'greeting_link';

/** A greeting greets: no figure (a price, a date, a phone) and no address to press. Null = fit to approve. */
export function fridayTextRefusal(text: string): FridayTextRefusal | null {
  const body = text.trim();
  if (!body) return 'greeting_empty';
  if ([...body].length > FRIDAY_TEXT_MAX) return 'greeting_long';
  if (/\p{N}/u.test(body)) return 'greeting_figure';
  if (/https?:|www\.|@\w|\b[\w-]+\.(?:uz|ru|com|me|net|org|cn|io)\b/iu.test(body)) return 'greeting_link';
  return null;
}

/** The three hours of a Friday, on Tashkent's clock. Planned before the 08:40 morning line, which names the number. */
export const FRIDAY_PLAN_FROM = '08:30';
export const FRIDAY_SEND_FROM = '14:00';
export const FRIDAY_SEND_TO = '17:30';

export type FridayStep = 'none' | 'plan' | 'send' | 'close';

const isFriday = (day: string) => addDays(mondayOf(day), 4) === day;

export function fridayStepAt(now: Date): { step: FridayStep; day: string } {
  const day = tashkentDay(now);
  if (!isFriday(day)) return { step: 'none', day };
  const clock = tashkentMinute(now).slice(11);
  if (clock < FRIDAY_PLAN_FROM) return { step: 'none', day };
  if (clock < FRIDAY_SEND_FROM) return { step: 'plan', day };
  return { step: clock < FRIDAY_SEND_TO ? 'send' : 'close', day };
}

/** The Friday an approval given NOW is first sent on: today's while the list can still be made, else the next one. */
export function nextGreetingDay(now: Date): string {
  const day = tashkentDay(now);
  const friday = addDays(mondayOf(day), 4);
  if (day < friday) return friday;
  const stillToday = day === friday && tashkentMinute(now).slice(11) < FRIDAY_SEND_FROM;
  return stillToday ? friday : addDays(friday, 7);
}
