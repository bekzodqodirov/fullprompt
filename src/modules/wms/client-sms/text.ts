/**
 * What the SMS says, to which number and when: pure, and safe for the browser. The service sends only a text it has
 * approved, so the owner keeps the approved words on /admin/sms; this is the one offered him to begin with.
 */

/** Both languages in one text (his word), Russian in Latin letters: a single Cyrillic one makes it a 70-character SMS. */
const FIRST = 'GSR LOGISTICS\nYuk kodi / Kod gruza: {code}\nYukni kuzatish / Otsledit gruz:\n{link}';
/** The service takes no longer message. */
export const SMS_TEXT_MAX = 160;

export const firstSmsText = (botUrl: string | null): string =>
  FIRST.replace('{link}', botUrl ?? 'https://t.me/BOT?start=mijoz');

/** A text without the code's place tells a client nothing, and one with BOT left in it sends him to a stranger's bot. */
export const smsTextValid = (text: string): boolean => text.includes('{code}') && !/t\.me\/BOT\b/u.test(text) && smsBody(text, 'GS12345').length <= SMS_TEXT_MAX;
/** As the template is compared: its line breaks kept, the spaces nobody sees not. */
export const smsTidy = (raw: string): string => raw.replace(/\r\n?/gu, '\n').replace(/[^\S\n]+/gu, ' ').replace(/ ?\n ?/gu, '\n').trim();
export const smsBody = (text: string, code: string): string => text.replaceAll('{code}', code);

/** How many SMS this text costs. */
export function smsParts(text: string): number {
  const wide = /[^\x20-\x7E\n]/u.test(text);
  const n = [...text].length;
  const [one, more] = wide ? [70, 67] : [160, 153];
  return n <= one ? 1 : Math.ceil(n / more);
}

/** A number an Uzbek SMS service can reach, as it wants it (998XXXXXXXXX), or null. Never a guess at a country. */
export function uzbekNumber(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/gu, '');
  if (digits.length === 12 && digits.startsWith('998')) return digits;
  return digits.length === 9 && !raw.trim().startsWith('+') ? `998${digits}` : null;
}

/** The first number on the card an SMS can reach. */
export function smsPhoneOf(phones: unknown): string | null {
  if (!Array.isArray(phones)) return null;
  for (const one of phones) {
    const n = uzbekNumber(one);
    if (n) return n;
  }
  return null;
}

const HOUR = 3_600_000;
/** Tashkent hours an SMS may go in: `from` <= hour < `to`. The law holds adverts to 09:00-18:00 (PQ-265); a service message is free, the hours are ours. */
export interface SmsHours {
  from: number;
  to: number;
}
export const SMS_HOURS: SmsHours = { from: 9, to: 18 };
export const smsHoursValid = (h: SmsHours): boolean =>
  Number.isInteger(h.from) && Number.isInteger(h.to) && h.from >= 0 && h.from < h.to && h.to <= 24;

/** `now` when an SMS may go now, else the next moment it may. */
export function smsHour(now: Date, { from, to }: SmsHours): Date {
  const local = new Date(now.getTime() + 5 * HOUR);
  const hour = local.getUTCHours();
  if (hour >= from && hour < to) return now;
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (hour >= to ? 1 : 0));
  return new Date(day + (from - 5) * HOUR);
}

/** Where a new code's SMS went, said on the screen that opened it. `off` is said nowhere. */
export type SmsOutcome = 'queued' | 'waiting' | 'off' | 'no_phone' | 'failed';

/** Why an SMS did not go, as the screens name it. */
export const SMS_ERRORS = ['not_configured', 'key', 'balance', 'rejected', 'later', 'inactive', 'no_phone', 'off', 'unknown'] as const;
export type SmsError = (typeof SMS_ERRORS)[number];
export const smsErrorOf = (raw: string | null): SmsError =>
  (SMS_ERRORS as readonly string[]).includes(raw ?? '') ? (raw as SmsError) : 'unknown';
