import { logger } from '../logger';

/**
 * The SMS service: DevSMS (https://devsms.uz/docs/api, v1) — no contract, no monthly fee, paid ahead. The owner's first
 * choice, smsgram, took no payment from him (2026-12-30); another service is this file written again with its exports.
 *
 * It sends only a text that matches a template its people approved. The key is `DEVSMS_API_KEY` in the server's `.env`,
 * typed there by him; it is never logged, and neither is a phone.
 */
const API = 'https://devsms.uz/api/v1';
export const SMS_LEASH_MS = 20_000;

export type SmsAnswer =
  | { ok: true; ref: string | null }
  /**
   * `later`    — it was certainly not sent, and the next try may succeed;
   * `unsure`   — asked, and no clear answer: ask again with the SAME key, text and phone, which can never send twice;
   * `key`      — the service refused US (a wrong key, a blocked account): a person's to fix;
   * `balance`  — no money on the account;
   * `rejected` — it refused this message (a text no template matches, a bad number).
   */
  | { ok: false; why: 'later' | 'unsure' | 'key' | 'balance' | 'rejected'; detail: string | null };

const key = (): string => (process.env.DEVSMS_API_KEY ?? '').trim();
export const smsConfigured = (): boolean => key() !== '';

/** The connection was never made, so nothing can have been sent. */
const NEVER_LEFT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

const headers = () => ({ authorization: `Bearer ${key()}`, accept: 'application/json', 'content-type': 'application/json' });

/** Its sentence for a person, without the number it may repeat. */
function detailOf(body: Said): string | null {
  const said = typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : null;
  return said ? said.replace(/\d{7,}/gu, '…').slice(0, 200) : null;
}

interface Said {
  success?: unknown;
  error?: unknown;
  message?: unknown;
  error_code?: unknown;
  charged?: unknown;
  data?: { id?: unknown; status?: unknown; balance?: unknown } | null;
}

/** `key`: the service answers a repeated one with the first result and charges nothing. */
export async function sendSms(sms: { key: string; phone: string; text: string }, opts: { url?: string; leashMs?: number } = {}): Promise<SmsAnswer> {
  let res: Response;
  try {
    res = await fetch(`${opts.url ?? API}/sms`, {
      method: 'POST',
      headers: { ...headers(), 'idempotency-key': sms.key },
      body: JSON.stringify({ phone: sms.phone, message: sms.text }),
      signal: AbortSignal.timeout(opts.leashMs ?? SMS_LEASH_MS),
      redirect: 'error',
    });
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code ?? '';
    logger.warn({ code: code || (err instanceof Error ? err.name : 'error') }, '[sms] no answer');
    return { ok: false, why: NEVER_LEFT.has(code) ? 'later' : 'unsure', detail: null };
  }
  const body = ((await res.json().catch(() => null)) ?? {}) as Said;
  const status = body.data?.status;
  if (res.ok && body.success === true && status !== 'failed' && status !== 'blocked') {
    return { ok: true, ref: body.data?.id == null ? null : String(body.data.id).slice(0, 80) };
  }
  const code = typeof body.error_code === 'string' ? body.error_code : '';
  const detail = detailOf(body);
  logger.error({ status: res.status, code }, '[sms] not taken');
  const no = (why: Exclude<SmsAnswer, { ok: true }>['why']): SmsAnswer => ({ ok: false, why, detail });
  if (res.ok) return no(body.success === true || body.success === false ? 'rejected' : 'unsure');
  if (res.status >= 500 || res.status === 409 || body.charged === true) return no('unsure');
  if (res.status === 429) return no('later');
  if (res.status === 401) return no('key');
  // Not enough money is a 400 with a sentence; v1's own code for it is not written down.
  if (res.status === 402 || /balance|funds|mablag|balans/iu.test(`${code} ${detail ?? ''}`)) return no('balance');
  // A refused text says it was not charged; a refused account or key says nothing of money.
  if (res.status === 403 && body.charged === undefined) return no('key');
  return no('rejected');
}

/** Did a message the service took reach the phone? `null` = it does not say yet. */
export async function smsFate(ref: string, opts: { url?: string } = {}): Promise<'delivered' | 'failed' | null> {
  try {
    const res = await fetch(`${opts.url ?? API}/sms/${encodeURIComponent(ref)}`, { headers: headers(), signal: AbortSignal.timeout(8_000), redirect: 'error' });
    if (!res.ok) return null;
    const status = ((await res.json()) as Said).data?.status;
    return status === 'delivered' ? 'delivered' : status === 'failed' || status === 'blocked' ? 'failed' : null;
  } catch {
    return null;
  }
}

/** So'm left on the account; null when it did not say. */
export async function smsBalance(opts: { url?: string } = {}): Promise<number | null> {
  if (!smsConfigured()) return null;
  try {
    const res = await fetch(`${opts.url ?? API}/balance`, { headers: headers(), signal: AbortSignal.timeout(6_000), redirect: 'error' });
    const left = ((await res.json()) as Said).data?.balance;
    const n = Number(left);
    return res.ok && left != null && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}
