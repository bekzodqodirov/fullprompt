import { logger } from '../logger';

/**
 * Speech to text (stage 2b): ONE door to the service the owner chose — ElevenLabs, his 2026-12-30 word, without the
 * planned trial. Plain `fetch`, no SDK. The key is `ELEVENLABS_API_KEY` in the server's `.env`, typed there by him;
 * without it nothing is sent anywhere. Never throws, and never logs the audio, the words or the key.
 */

const URL_STT = 'https://api.elevenlabs.io/v1/speech-to-text';
/** $0.22 an hour of audio, both models (2026-12). */
const USD_PER_SEC = 0.22 / 3600;
export const STT_LEASH_MS = 40_000;
export const STT_MODEL = 'elevenlabs-scribe';

export type Transcript =
  | { ok: true; text: string; language: string | null }
  /** `key` — the service refused US (a wrong key, or no money left on the account): a person's to fix, not the file's. */
  | { ok: false; code: 'key' | 'timeout' | 'failed' };

const key = (): string => (process.env.ELEVENLABS_API_KEY ?? '').trim();
export const sttConfigured = (): boolean => key() !== '';
export const sttUsd = (seconds: number): number => Math.max(0, seconds) * USD_PER_SEC;

/**
 * The newer model hears two languages in one breath and writes figures as digits — how his customers speak. Should the
 * service refuse the request as formed (a retired name, an option it no longer takes), the older one is asked plainly.
 */
const ASKS: readonly Record<string, string | readonly string[]>[] = [
  { model_id: 'scribe_v3', secondary_language_codes: ['uz', 'ru'], numbers_format: 'digits', tag_audio_events: 'false', timestamps_granularity: 'none' },
  { model_id: 'scribe_v2', tag_audio_events: 'false', timestamps_granularity: 'none' },
];

export async function transcribe(audio: Buffer, opts: { leashMs?: number; url?: string } = {}): Promise<Transcript> {
  const signal = AbortSignal.timeout(opts.leashMs ?? STT_LEASH_MS);
  for (const [i, ask] of ASKS.entries()) {
    try {
      const form = new FormData();
      for (const [name, value] of Object.entries(ask)) for (const v of [value].flat()) form.append(name, v as string);
      form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/ogg' }), 'voice.ogg');
      const res = await fetch(opts.url ?? URL_STT, { method: 'POST', headers: { 'xi-api-key': key() }, body: form, signal });
      if (res.ok) {
        const got = (await res.json()) as { text?: unknown; language_code?: unknown };
        if (typeof got.text !== 'string') return { ok: false, code: 'failed' };
        return { ok: true, text: got.text.trim(), language: typeof got.language_code === 'string' ? got.language_code.toLowerCase() : null };
      }
      await res.body?.cancel().catch(() => undefined);
      logger.error({ status: res.status, model: ask.model_id }, '[stt] the service refused');
      if (res.status === 401 || res.status === 402 || res.status === 403) return { ok: false, code: 'key' };
      if (![400, 404, 422].includes(res.status) || i === ASKS.length - 1) return { ok: false, code: 'failed' };
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.name : 'error' }, '[stt] no answer');
      return { ok: false, code: signal.aborted ? 'timeout' : 'failed' };
    }
  }
  return { ok: false, code: 'failed' };
}
