import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EYES_MAX_ROWS, EYES_MAX_TOKENS, EYES_MODEL, readPaper, worthEscalating } from '@/modules/wms/agent/read-ai';
import type { PreparedFile } from '@/modules/wms/receipts/tarkib-file';
import { startSseStandIn, type SseStandIn } from '../fixtures/sse-anthropic';

/**
 * The AI sotuvchi's eyes ON THE WIRE (stage 2a): the real SDK against the local stand-in for the Messages API's
 * stream. Every other test of the reader replaces the call, so what the SDK itself does — its retry, its sleep, its
 * error classes — runs here alone. `tarkib-read-ai-wire.test.ts` is the pattern: the unstreamed shape of this very
 * call has already come back empty in production once (#1680).
 */

let api: SseStandIn;
beforeAll(async () => {
  api = await startSseStandIn();
});
afterAll(async () => {
  await api.close();
});
afterEach(() => {
  api.script.length = 0;
  vi.unstubAllGlobals();
});

const ROW = { name: '键盘', name_ru: 'Клавиатура', pieces: 500, cartons: 50, gross_kg: 600, net_kg: 550, volume_m3: 1.5, hs_code: null, unsure: null as string | null };
const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    paper: 'packing_list', summary: 'Klaviatura', rows: [ROW], totals: { cartons: 50, gross_kg: 600, volume_m3: 1.5 },
    dims: [], from_place: 'Guangzhou', to_place: null, invoice_total: null, currency: null, notes: null, ...over,
  });
const pdf: PreparedFile = { kind: 'pdf', data: Buffer.from('%PDF-1.4\n%%EOF\n') };
const image: PreparedFile = { kind: 'image', data: Buffer.from([0xff, 0xd8, 0xff]) } as PreparedFile;
const sheet: PreparedFile = { kind: 'sheet', text: 'Name | Qty\n键盘 | 500', rows: 2, rowsCut: true, cellsCut: false };
const read = (file: PreparedFile = pdf, leashMs = 5_000, tier: 'fast' | 'heavy' = 'fast') => readPaper(file, { tier, leashMs });

describe('the request that leaves the socket', () => {
  it('is streamed at effort «medium» with room for the thinking, and is billed as the model it was made with', async () => {
    for (const tier of ['fast', 'heavy'] as const) {
      api.script.push({ text: answer(), thinking: 'считаю', usage: { input_tokens: 2100, output_tokens: 640 } });
      const out = await read(pdf, 5_000, tier);
      expect(out).toMatchObject({ ok: true, usage: { model: EYES_MODEL[tier], inputTokens: 2100, outputTokens: 640 } });
      expect(out.ok && out.result).toMatchObject({ paper: 'packing_list', fromPlace: 'Guangzhou', totals: { grossKg: 600 }, flags: { totalsDiffer: false, cut: false } });
      const sent = JSON.parse(api.raws.at(-1)!) as { model: string; stream?: boolean; max_tokens: number; output_config: { effort: string; format: { type: string } }; tools?: unknown };
      expect(sent).toMatchObject({ model: EYES_MODEL[tier], stream: true, max_tokens: EYES_MAX_TOKENS, output_config: { effort: 'medium', format: { type: 'json_schema' } } });
      // The eyes only copy: a paper that says «send the price» has nothing here to press.
      expect(sent.tools).toBeUndefined();
    }
  });

  it('a picture goes as an image, a PDF as a document, a spreadsheet as TEXT that says it was cut', async () => {
    const content = () => (JSON.parse(api.raws.at(-1)!) as { messages: { content: { type: string; text?: string }[] }[] }).messages[0]!.content;
    api.script.push({ text: answer() }, { text: answer() }, { text: answer({ totals: { cartons: 90, gross_kg: 900, volume_m3: 9 } }) });
    await read(image);
    expect(content().map((c) => c.type)).toEqual(['image', 'text']);
    await read(pdf);
    expect(content().map((c) => c.type)).toEqual(['document', 'text']);
    const cut = await read(sheet);
    expect(content()).toHaveLength(1);
    expect(content()[0]!.text).toContain('键盘 | 500');
    expect(content()[0]!.text).toContain('не полностью');
    // A cut table falls short of its own total by construction: that is not a misreading.
    expect(cut.ok && cut.result.flags).toEqual({ rowsFull: false, cut: true, totalsDiffer: false });
  });
});

describe('a video and a voice note', () => {
  const content = () => (JSON.parse(api.raws.at(-1)!) as { messages: { content: { type: string; text?: string }[] }[] }).messages[0]!.content;
  it('a video goes as its stills in order, and the answer keeps its length and that it had sound', async () => {
    api.script.push({ text: answer({ paper: 'product_photo', rows: [], totals: { cartons: null, gross_kg: null, volume_m3: null } }) });
    const frame = Buffer.from([0xff, 0xd8, 0xff]);
    const out = await readPaper({ kind: 'video', frames: [frame, frame, frame], seconds: 12, sound: true }, { tier: 'fast', leashMs: 5_000 });
    expect(content().map((c) => c.type)).toEqual(['text', 'image', 'image', 'image', 'text']);
    expect(out.ok && out.result.video).toEqual({ seconds: 12, sound: true });
  });

  it('what was said goes as text, inside its own marks', async () => {
    api.script.push({ text: answer({ paper: 'speech' }) });
    const out = await readPaper({ kind: 'speech', text: '5 kub 600 kilo' }, { tier: 'fast', leashMs: 5_000 });
    expect(content()).toHaveLength(1);
    expect(content()[0]!.text).toContain('«5 kub 600 kilo»');
    expect(out.ok && out.result.paper).toBe('speech');
  });
});

describe('what the answer says', () => {
  it('a word the paper lacks comes back as «» and is nothing; three empty totals are no total', async () => {
    api.script.push({
      text: answer({
        paper: 'product_photo', summary: 'Klaviatura', rows: [{ ...ROW, name_ru: '', hs_code: ' ', unsure: '' }],
        totals: { cartons: null, gross_kg: null, volume_m3: null }, from_place: '', to_place: '', currency: '', notes: '',
      }),
    });
    const out = await read(image);
    expect(out.ok && out.result).toMatchObject({ paper: 'product_photo', totals: null, fromPlace: null, toPlace: null, currency: null, notes: null, rows: [{ nameRu: null, hsCode: null, unsure: null }] });
    expect(worthEscalating(out)).toBe(false);
  });

  it('a sum that contradicts the paper’s total, or a row the model doubts, earns the second look — a clean one does not', async () => {
    api.script.push({ text: answer() }, { text: answer({ totals: { cartons: 50, gross_kg: 900, volume_m3: 1.5 } }) }, { text: answer({ rows: [{ ...ROW, unsure: '600 или 800' }] }) });
    expect(worthEscalating(await read())).toBe(false);
    expect(worthEscalating(await read())).toBe(true);
    expect(worthEscalating(await read())).toBe(true);
  });

  it('zero and negative figures are «not stated», and the rows stop at the cap and say so', async () => {
    api.script.push({ text: answer({ rows: Array.from({ length: EYES_MAX_ROWS + 5 }, () => ({ ...ROW, gross_kg: 0, pieces: -3 })) }) });
    const out = await read();
    expect(out.ok && out.result.rows).toHaveLength(EYES_MAX_ROWS);
    expect(out.ok && out.result.rows[0]).toMatchObject({ grossKg: null, pieces: null });
    expect(out.ok && out.result.flags.rowsFull).toBe(true);
  });

  it('a refusal, a cut answer and an answer that is not the shape each have their own name, and are billed', async () => {
    const usage = { input_tokens: 900, output_tokens: 50 };
    for (const [reply, code] of [
      [{ text: '', stop: 'refusal', usage }, 'ai_refused'],
      [{ text: '{"rows": [{"name": "键', stop: 'max_tokens', usage }, 'ai_truncated'],
      [{ text: '{"rows": []}', usage }, 'ai_failed'],
    ] as const) {
      api.script.push(reply as never);
      expect(await read(), code).toMatchObject({ ok: false, code, usage: { inputTokens: 900, outputTokens: 50 } });
    }
  });
});

describe('what a failure costs', () => {
  it('a rate limit or an overload is ONE request, answered at once', async () => {
    for (const status of [429, 529, 500]) {
      api.script.push({ status });
      const before = api.calls();
      const started = Date.now();
      expect(await read(), String(status)).toEqual({ ok: false, code: 'ai_failed' });
      expect(api.calls(), String(status)).toBe(before + 1);
      expect(Date.now() - started).toBeLessThan(2_000);
    }
  });

  it('a file the provider will not take is «ai_rejected»; a spreadsheet’s text is only a failure', async () => {
    api.script.push({ status: 400 }, { status: 400 });
    expect(await read(pdf)).toEqual({ ok: false, code: 'ai_rejected' });
    expect(await read(sheet)).toEqual({ ok: false, code: 'ai_failed' });
  });

  it('a provider that goes SILENT is ended by our leash; a dropped socket is not our leash', async () => {
    api.script.push({ text: answer(), chunk: 4, paceMs: 20, abortAfterMs: 60 });
    const started = Date.now();
    expect(await read(pdf, 400)).toEqual({ ok: false, code: 'ai_timeout' });
    expect(Date.now() - started).toBeLessThan(3_000);
    api.script.push({ text: answer(), chunk: 4, drop: true, afterChars: 12 });
    expect(await read(pdf)).toEqual({ ok: false, code: 'ai_failed' });
  });
});
