/**
 * What the SMS says, to which number and when: pure, and safe for the browser. The service sends only a text it has
 * approved, so the owner keeps the approved words on /admin/sms; this is the one offered him to begin with.
 */

/** Both languages in one text (his word), Russian in Latin letters: a single Cyrillic one makes it a 70-character SMS. */
const FIRST = 'GSR LOGISTICS: yuk kodingiz / kod gruza: {code}. Yukni kuzatish / otslejivanie gruza: {link}';
export const SMS_TEXT_MAX = 500;

export const firstSmsText = (botUrl: string | null): string =>
  FIRST.replace('{link}', (botUrl ?? 't.me/BOT?start=mijoz').replace(/^https:\/\//u, ''));

/** A text without the code's place would tell a client nothing. */
export const smsTextValid = (text: string): boolean => text.includes('{code}') && text.length <= SMS_TEXT_MAX;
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
/** A code opened at night is told about at 08:00 Tashkent. */
export function smsHour(now: Date): Date {
  const local = new Date(now.getTime() + 5 * HOUR);
  const hour = local.getUTCHours();
  if (hour >= 8 && hour < 22) return now;
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (hour >= 22 ? 1 : 0));
  return new Date(day + 3 * HOUR);
}

/** Where a new code's SMS went, said on the screen that opened it. `off` is said nowhere. */
export type SmsOutcome = 'queued' | 'morning' | 'off' | 'no_phone' | 'failed';

/** Why an SMS did not go, as the screens name it. */
export const SMS_ERRORS = ['not_configured', 'key', 'balance', 'rejected', 'later', 'unsure', 'undelivered', 'inactive', 'no_phone', 'off', 'unknown'] as const;
export type SmsError = (typeof SMS_ERRORS)[number];
export const smsErrorOf = (raw: string | null): SmsError =>
  (SMS_ERRORS as readonly string[]).includes(raw ?? '') ? (raw as SmsError) : 'unknown';
