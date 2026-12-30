import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import { sendSms, smsBalance, smsFate } from '@/modules/platform/sms/provider';
import { firstSmsText, SMS_ERRORS, smsBody, smsHour, smsParts, smsPhoneOf, smsTextValid, uzbekNumber } from '@/modules/wms/client-sms/text';

/** The SMS with a new client's code (0178): the words, the numbers, the hour, and what each answer of the service means. */
describe('the text, the number, the hour', () => {
  it('the first text is ONE SMS with a real code and a long bot name', () => {
    const text = firstSmsText('https://t.me/gsr_logistics_uz_bot?start=mijoz');
    expect(smsTextValid(text)).toBe(true);
    const body = smsBody(text, 'GS1234');
    expect(body).toContain('GS1234');
    expect(body).toContain('t.me/gsr_logistics_uz_bot?start=mijoz');
    expect(body).not.toMatch(/[{}]|https/);
    expect(smsParts(body)).toBe(1);
    // One letter outside Latin makes the whole SMS a 70-character one.
    expect([smsParts('a'.repeat(160)), smsParts('a'.repeat(161)), smsParts('я'.repeat(70)), smsParts('я'.repeat(71))]).toEqual([1, 2, 1, 2]);
    expect(smsTextValid('Kodingiz tayyor')).toBe(false);
  });

  it('only a number an Uzbek service reaches, never a guess at a country', () => {
    for (const raw of ['+998 90 175-78-00', '998901757800', '901757800', '(90) 175 78 00']) expect(uzbekNumber(raw)).toBe('998901757800');
    for (const raw of ['+86 138 0013 8000', '13800138000', '+7 701 123 45 67', '+490175780', '1757800', '', null]) expect(uzbekNumber(raw)).toBeNull();
    expect(smsPhoneOf(['+86 13800138000', '90 175 78 00'])).toBe('998901757800');
    expect(smsPhoneOf('901757800')).toBeNull();
  });

  it('a night’s code waits for 08:00 Tashkent', () => {
    const at = (iso: string) => smsHour(new Date(iso)).toISOString();
    expect(at('2026-12-30T02:59:00Z')).toBe('2026-12-30T03:00:00.000Z'); // 07:59
    expect(at('2026-12-30T03:00:00Z')).toBe('2026-12-30T03:00:00.000Z'); // 08:00
    expect(at('2026-12-30T16:59:00Z')).toBe('2026-12-30T16:59:00.000Z'); // 21:59
    expect(at('2026-12-30T17:00:00Z')).toBe('2026-12-31T03:00:00.000Z'); // 22:00
    expect(at('2026-12-30T20:00:00Z')).toBe('2026-12-31T03:00:00.000Z'); // 01:00 on the 31st
  });
});

describe('what the service answers', () => {
  let server: Server;
  let url = '';
  let reply: { status: number; body: unknown; hang?: boolean };
  let got: { path: string; headers: Record<string, unknown>; body: string }[] = [];
  const saved = process.env.DEVSMS_API_KEY;
  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        got.push({ path: `${req.method} ${req.url}`, headers: req.headers, body });
        if (reply.hang) return;
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  beforeEach(() => {
    got = [];
    process.env.DEVSMS_API_KEY = 'itest-key';
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.DEVSMS_API_KEY;
    else process.env.DEVSMS_API_KEY = saved;
  });
  const KEY = '3b241101-e2bb-4255-8caf-4136c566a962';
  const send = (status: number, body: unknown) => {
    reply = { status, body };
    return sendSms({ key: KEY, phone: '998901757800', text: 'kod GS777' }, { url });
  };

  it('taken: the documented shape, under our own key', async () => {
    expect(await send(200, { success: true, data: { id: 123, status: 'sent' } })).toEqual({ ok: true, ref: '123' });
    expect(got[0]!.path).toBe('POST /sms');
    expect(got[0]!.headers).toMatchObject({ authorization: 'Bearer itest-key', 'idempotency-key': KEY });
    expect(JSON.parse(got[0]!.body)).toEqual({ phone: '998901757800', message: 'kod GS777' });
  });

  it.each([
    ['a lost outcome is asked again, never sent anew', 502, { success: false, error_code: 'provider_outcome_unknown' }, 'unsure'],
    ['charged with no clear answer', 400, { success: false, error: 'Natija noma’lum', charged: true, sms_id: 5 }, 'unsure'],
    ['the first try still running', 409, { success: false, error_code: 'idempotency_request_in_progress' }, 'unsure'],
    ['a page instead of an answer', 500, '<html>', 'unsure'],
    ['too many a minute', 429, { success: false }, 'later'],
    ['a wrong key', 401, { success: false, error: 'token' }, 'key'],
    ['a blocked account', 403, { success: false, error_code: 'forbidden' }, 'key'],
    ['a text no template matches', 403, { success: false, error: 'Moderatsiya', charged: false, reject_streak: 1 }, 'rejected'],
    ['no money, by its sentence', 400, { success: false, error: 'Mablag‘ yetarli emas' }, 'balance'],
    ['no money, by its code', 422, { success: false, error_code: 'insufficient_balance' }, 'balance'],
    ['a bad number', 400, { success: false, error: 'phone' }, 'rejected'],
    ['taken and blocked at once', 200, { success: true, data: { id: 1, status: 'blocked' } }, 'rejected'],
  ])('%s', async (_, status, body, why) => {
    expect(await send(status, body)).toMatchObject({ ok: false, why });
  });

  it('its sentence never carries the number on to a screen', async () => {
    expect(await send(400, { success: false, error: 'Raqam 998901757800 xato' })).toMatchObject({ detail: 'Raqam … xato' });
  });

  it('silence is «unsure»; a closed door sent nothing', async () => {
    reply = { status: 200, body: {}, hang: true };
    expect(await sendSms({ key: KEY, phone: '998901757800', text: 'x' }, { url, leashMs: 200 })).toMatchObject({ why: 'unsure' });
    expect(await sendSms({ key: KEY, phone: '998901757800', text: 'x' }, { url: 'http://127.0.0.1:59871' })).toMatchObject({ why: 'later' });
  });

  it('the fate and the balance', async () => {
    for (const [status, fate] of [['delivered', 'delivered'], ['failed', 'failed'], ['blocked', 'failed'], ['sent', null], ['pending', null]] as const) {
      reply = { status: 200, body: { success: true, data: { status } } };
      expect(await smsFate('12', { url })).toBe(fate);
    }
    reply = { status: 200, body: { success: true, data: { balance: '5000.00' } } };
    expect(await smsBalance({ url })).toBe(5000);
    reply = { status: 200, body: { success: true, data: {} } };
    expect(await smsBalance({ url })).toBeNull();
  });
});

describe('the doors and the words', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('every door that mints a code queues the SMS; the book’s import never does', () => {
    const actions = read('src/app/(protected)/admin/clients/actions.ts');
    expect(actions.match(/await sendNewClientSms\(row\.id, actor\.id\)/g)).toHaveLength(2);
    const win = read('src/modules/wms/crm/service.ts');
    expect(win).toContain("if (minted) {\n      const { sendNewClientSms }");
    expect(win.indexOf('sms = await sendNewClientSms(')).toBeLessThan(win.indexOf('Everything pooled BEFORE the transaction (#714)'));
    for (const p of ['src/modules/platform/clients/service.ts', 'scripts/import-clients.ts']) expect(read(p)).not.toMatch(/client-sms|sendNewClientSms/);
  });

  it.each(['uz', 'ru', 'en', 'zh-CN'])('%s: every status and reason has words, and {code} is printed as it stands', (locale) => {
    const messages = JSON.parse(read(`messages/${locale}.json`));
    const g = messages.clientSms;
    for (const e of [...SMS_ERRORS, 'sent', 'too_soon', 'forbidden', 'server_behind']) expect(g.answer[e], e).toBeTruthy();
    const checked = read('src/modules/platform/db/migrations/0178_client_sms.sql').match(/"status" IN \(('pending', 'sending', 'sent'[^)]*)\)/)![1]!;
    for (const s of checked.replaceAll("'", '').split(', ')) expect(g.status[s], s).toBeTruthy();
    const t = createTranslator({ locale, messages, namespace: 'clientSms' });
    for (const key of ['textsHint', 'errorText']) expect(t(key as never)).toContain('{code}');
  });
});
