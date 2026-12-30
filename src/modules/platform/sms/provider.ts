import { logger } from '../logger';

/**
 * The SMS service: smsapi.uz, the one the owner opened an account at (2026-12-30) after smsgram took no payment from
 * him. Paid ahead, no monthly fee; it sends only a text that matches a template its admin approved. Another service is
 * this file written again with its exports. The key is `SMSAPI_UZ_KEY` in the server's `.env`, typed there by him; it is
 * never logged, and neither is a phone.
 *
 * Its public page gives the request and not the answers — those stand behind the account's login. So a yes is taken
 * only when it plainly says yes, and whatever is neither yes nor no is `unsure`, written to the log to be read.
 */
const API = 'https://smsapi.uz/v1';
export const SMS_LEASH_MS = 20_000;

export type SmsAnswer =
  | { ok: true; ref: string | null }
  /**
   * `later`    — it was certainly not sent, and the next try may succeed;
   * `unsure`   — asked, and no clear answer: it may have gone out, so no machine asks again;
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

const YES = new Set<unknown>([true, 'true', 'success', 'ok', 'sent', 'queued', 'accepted']);
const NO = new Set<unknown>([false, 'false', 'error', 'fail', 'failed', 'rejected', 'blocked']);
const word = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : v);

function verdict(body: Said): boolean | null {
  const flags = [body.success, body.ok, body.status].map(word);
  if (flags.some((f) => NO.has(f)) || (typeof body.error === 'string' && body.error !== '')) return false;
  return flags.some((f) => YES.has(f)) ? true : null;
}

function sentence(body: Said): string | null {
  const said = [body.error, body.message, body.error_message, body.msg].find((v) => typeof v === 'string' && v !== '');
  return said ? clean(said as string) : null;
}

function refIn(body: Said): string | null {
  const from = typeof body.data === 'object' && body.data !== null ? { ...(body.data as Said), ...body } : body;
  const id = from.sms_id ?? from.message_id ?? from.id;
  return typeof id === 'string' || typeof id === 'number' ? String(id).slice(0, 80) : null;
}

export async function sendSms(sms: { phone: string; text: string }, opts: { url?: string; leashMs?: number } = {}): Promise<SmsAnswer> {
  let res: Response;
  let raw: string;
  try {
    res = await fetch(`${opts.url ?? API}/send.php`, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({ api_key: key(), phone: sms.phone, message: sms.text }),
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
  const said = verdict(body);
  if (res.ok && said === true) return { ok: true, ref: refIn(body) };
  const detail = sentence(body);
  logger.error({ status: res.status, answer: clean(raw) }, '[sms] not taken');
  const no = (why: Exclude<SmsAnswer, { ok: true }>['why']): SmsAnswer => ({ ok: false, why, detail });
  if (res.status >= 500 || (res.ok && said !== false)) return no('unsure');
  if (res.status === 429) return no('later');
  const told = detail ?? '';
  if (/shablon|template|шаблон|moder/iu.test(told)) return no('rejected');
  if (res.status === 402 || /balans|balance|баланс|mablag|funds|недостаточно/iu.test(told)) return no('balance');
  if (res.status === 401 || res.status === 403 || /api.?key|kalit|token|ключ|unauthori/iu.test(told)) return no('key');
  return no('rejected');
}
