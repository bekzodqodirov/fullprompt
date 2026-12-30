import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sttConfigured, transcribe } from '@/modules/platform/ai/transcribe';

/** The speech request on a real socket: what is sent, and what each refusal of the service means. */
let url = '';
const script: { status: number; body?: unknown; hang?: boolean }[] = [];
const seen: { key: string | undefined; body: string }[] = [];
const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    seen.push({ key: req.headers['xi-api-key'] as string | undefined, body: Buffer.concat(chunks).toString('latin1') });
    const r = script.shift() ?? { status: 500 };
    if (r.hang) return;
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(r.body ?? {}));
  });
});
beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  vi.stubEnv('ELEVENLABS_API_KEY', ' test-key ');
});
afterAll(() => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  server.close();
});
afterEach(() => {
  script.length = 0;
  seen.length = 0;
});
const ask = (leashMs?: number) => transcribe(Buffer.from('OggS'), { url, ...(leashMs ? { leashMs } : {}) });

describe('speech to text', () => {
  it('sends the audio with the key and both languages, and hands back the words', async () => {
    script.push({ status: 200, body: { text: ' 5 kub yuk bor ', language_code: 'UZB' } });
    expect(await ask()).toEqual({ ok: true, text: '5 kub yuk bor', language: 'uzb' });
    expect(seen[0]!.key).toBe('test-key');
    expect(seen[0]!.body).toContain('scribe_v3');
    expect(seen[0]!.body.match(/name="secondary_language_codes"/gu)).toHaveLength(2);
    expect(seen[0]!.body).toContain('OggS');
  });

  it('a request the service will not take as formed is asked once more, plainly', async () => {
    script.push({ status: 422 }, { status: 200, body: { text: 'salom' } });
    expect(await ask()).toMatchObject({ ok: true, text: 'salom' });
    expect(seen[1]!.body).toContain('scribe_v2');
    expect(seen[1]!.body).not.toContain('secondary_language_codes');
  });

  it('a refused key is named as one and asked once; an outage and a silence are not the key', async () => {
    script.push({ status: 401 });
    expect(await ask()).toEqual({ ok: false, code: 'key' });
    script.push({ status: 503 });
    expect(await ask()).toEqual({ ok: false, code: 'failed' });
    script.push({ status: 200, body: { hang: 1 } });
    expect(await ask()).toEqual({ ok: false, code: 'failed' });
    expect(seen).toHaveLength(3);
    script.push({ status: 200, hang: true });
    expect(await ask(150)).toEqual({ ok: false, code: 'timeout' });
  });

  it('no key, no ears', () => {
    expect(sttConfigured()).toBe(true);
    vi.stubEnv('ELEVENLABS_API_KEY', ' ');
    expect(sttConfigured()).toBe(false);
  });
});
