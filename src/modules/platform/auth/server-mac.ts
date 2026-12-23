import { createHmac } from 'node:crypto';

/**
 * The ONE home of «a real server secret» and of a MAC under it.
 *
 * Two things in this app sign a value somebody else will hand back: the
 * download link (#1481 — a bearer for one path) and the AI card's ✅ digest
 * (stage 1b — the press must name the card the presser SAW). Both need the
 * same answer to «is there a key», and a second copy of that answer is the
 * place the two would one day disagree, so the rule lives here and both ask.
 *
 * The key is `SESSION_SECRET`, never a new variable: a variable nobody sets is
 * a key that is the empty string on the one machine that matters (peer-index's
 * reasoning). Every service in docker-compose reads the same `.env`, so the
 * app, `migrate` and `tg-listen` sign under one key.
 */

const MIN_SECRET = 8;

/**
 * Values that are in the repository and so are no secret: `.env.example`'s
 * line copied as it stands, and the local file driver's fallback. A MAC under
 * one is forgeable by anyone who has read this code.
 */
const PUBLISHED = new Set(['generate-a-long-random-string', 'dev-secret']);

/** The server's own secret, or null when there is none worth signing under (too short, or published). */
export function serverSecret(): string | null {
  const value = process.env.SESSION_SECRET ?? '';
  return value.length >= MIN_SECRET && !PUBLISHED.has(value) ? value : null;
}

/**
 * HMAC-SHA256 of `purpose:value` under the server secret, or null without one.
 * The purpose keeps two uses apart: a MAC minted for one can never be replayed
 * as the other's, even over the same value.
 */
export function serverMac(purpose: string, value: string): Buffer | null {
  const key = serverSecret();
  if (!key) return null;
  return createHmac('sha256', key).update(`${purpose}:${value}`).digest();
}
