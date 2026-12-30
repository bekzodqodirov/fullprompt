import { logger } from '../logger';

/**
 * The SMS service: smsapi.uz, the one the owner opened an account at (2026-12-30) after smsgram took no payment from
 * him. Paid ahead, no monthly fee; it sends only a text that matches a template its admin approved. Another service is
 * this file written again with its exports. The key is `SMSAPI_UZ_KEY` in the server's `.env`, typed there by him; it is
 * never logged, and neither is a phone.
 *
 * Its docs stand behind the account's login (read in the owner's browser, 2026-12-30): the answer is JSON with `success`,
 * a refusal carries a matching HTTP status and `error_code`, and `idempotency_key` makes a repeated request answer with
 * the first one's result, unpaid. What is neither yes nor no is `unsure`, written to the log to be read.
 */
const API = 'https://smsapi.uz/v1';
export const SMS_LEASH_MS = 20_000;

export type SmsAnswer =
  /** `scheduled`: taken and paid for, but the service itself holds it for the permitted hours (an «ad» template). */
  | { ok: true; ref: string | null; scheduled: boolean }
  /**
   * `later`    — it was certainly not sent, and the next try may succeed;
   * `unsure`   — asked, and no clear answer: it may have gone out, so only the SAME `id` may be asked again;
   * `key`      — the service refused US (a wrong key, a blocked account): a person's to fix;
   * `balance`  — no money on the account;
   * `rejected` — it refused this message (a text no template matches, a bad number).
   */
  | { ok: false; why: 'later' | 'unsure' | 'key' | 'balance' | 'rejected'; detail: string | null };

const key = (): string => (process.env.SMSAPI_UZ_KEY ?? '').trim();
export const smsConfigured = (): boolean => key() !== '';

/** The connection was never made, so nothing can have been sent. */
const NEVER_LEFT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

type Said = Record<string, unknown>;

/** For a person's eyes and the log: no phone, and never our key repeated back. */
const clean = (text: string): string => {
  const own = key();
  return (own ? text.replaceAll(own, '…') : text).replace(/\d{7,}/gu, '…').slice(0, 200);
};

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export async function sendSms(
  /** `id` names this one message to the service: letters, digits and `_ - . :`, at most 64. */
  sms: { phone: string; text: string; id: string },
  opts: { url?: string; leashMs?: number } = {},
): Promise<SmsAnswer> {
  let res: Response;
  let raw: string;
  try {
    res = await fetch(`${opts.url ?? API}/send.php`, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({ api_key: key(), phone: sms.phone, message: sms.text, idempotency_key: sms.id }),
      signal: AbortSignal.timeout(opts.leashMs ?? SMS_LEASH_MS),
      redirect: 'error',
    });
    raw = await res.text();
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code ?? '';
    logger.warn({ code: code || (err instanceof Error ? err.name : 'error') }, '[sms] no answer');
    return { ok: false, why: NEVER_LEFT.has(code) ? 'later' : 'unsure', detail: null };
  }
  let body: Said = {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Said;
  } catch {
    // A page instead of an answer: judged by its status alone.
  }
  if (res.ok && body.success === true) {
    const ref = body.queue_id;
    return { ok: true, ref: typeof ref === 'string' || typeof ref === 'number' ? String(ref).slice(0, 80) : null, scheduled: body.scheduled === true };
  }
  const detail = str(body.message) ? clean(str(body.message)) : null;
  logger.error({ status: res.status, answer: clean(raw) }, '[sms] not taken');
  const no = (why: Exclude<SmsAnswer, { ok: true }>['why']): SmsAnswer => ({ ok: false, why, detail });
  if (res.status === 429) return no('later');
  // Its own answer always says `success`; a gateway's page or a body cut short says nothing about the message.
  if (body.success !== false) return res.status === 401 ? no('key') : res.status === 402 ? no('balance') : no('unsure');
  const code = str(body.error_code).toUpperCase();
  if (res.status === 401 || code === 'INVALID_API_KEY') return no('key');
  if (res.status === 402 || code.includes('BALANCE')) return no('balance');
  // The service is down, the operator turned it back, or it is outside the hours (403 with a window): not sent, not paid.
  if (res.status === 503 || code === 'SMS_FAILED' || body.window_start !== undefined) return no('later');
  if (res.status >= 500) return no('unsure');
  // 400 a bad number or too long, 403 no approved template matches.
  return no('rejected');
}
