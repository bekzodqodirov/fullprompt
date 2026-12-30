import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import { sendSms } from '@/modules/platform/sms/provider';
import { firstSmsText, SMS_ERRORS, SMS_HOURS, smsBody, smsHour, smsHoursValid, smsParts, smsPhoneOf, smsTextValid, smsTidy, uzbekNumber } from '@/modules/wms/client-sms/text';

/** The SMS with a new client's code (0178): the words, the numbers, the hour, and what each answer of the service means. */
describe('the text, the number, the hour', () => {
  it('the first text is ONE SMS with a real code and a long bot name', () => {
    const text = firstSmsText('https://t.me/gsr_logistics_uz_bot?start=mijoz');
    expect(smsTextValid(text)).toBe(true);
    const body = smsBody(text, 'GS1234');
    expect(body).toContain('GS1234');
    expect(body).toContain('t.me/gsr_logistics_uz_bot?start=mijoz');
    expect(body).not.toMatch(/[{}]/);
    expect(body.split('\n')).toHaveLength(4);
    expect(smsParts(body)).toBe(1);
    // One letter outside Latin makes the whole SMS a 70-character one.
    expect([smsParts('a'.repeat(160)), smsParts('a'.repeat(161)), smsParts('я'.repeat(70)), smsParts('я'.repeat(71))]).toEqual([1, 2, 1, 2]);
    expect(smsTextValid('Kodingiz tayyor')).toBe(false);
    expect([smsTextValid(`${'a'.repeat(153)}{code}`), smsTextValid(`${'a'.repeat(154)}{code}`)]).toEqual([true, false]);
    expect(smsTextValid(firstSmsText(null))).toBe(false);
  });

  it('only a number an Uzbek service reaches, never a guess at a country', () => {
    for (const raw of ['+998 90 175-78-00', '998901757800', '901757800', '(90) 175 78 00']) expect(uzbekNumber(raw)).toBe('998901757800');
    for (const raw of ['+86 138 0013 8000', '13800138000', '+7 701 123 45 67', '+490175780', '1757800', '', null]) expect(uzbekNumber(raw)).toBeNull();
    expect(smsPhoneOf(['+86 13800138000', '90 175 78 00'])).toBe('998901757800');
    expect(smsPhoneOf('901757800')).toBeNull();
  });

  it('the line breaks he typed stay, whatever the browser sends them as', () => {
    expect(smsTidy(' GSR \r\n Kod:  {code} \r\n')).toBe('GSR\nKod: {code}');
  });

  it('outside 09:00-18:00 Tashkent it waits for the next nine o’clock', () => {
    const at = (iso: string, hours = SMS_HOURS) => smsHour(new Date(iso), hours).toISOString();
    expect(at('2026-12-30T03:59:00Z')).toBe('2026-12-30T04:00:00.000Z'); // 08:59
    expect(at('2026-12-30T04:00:00Z')).toBe('2026-12-30T04:00:00.000Z'); // 09:00
    expect(at('2026-12-30T12:59:00Z')).toBe('2026-12-30T12:59:00.000Z'); // 17:59
    expect(at('2026-12-30T13:00:00Z')).toBe('2026-12-31T04:00:00.000Z'); // 18:00
    expect(at('2026-12-30T20:00:00Z')).toBe('2026-12-31T04:00:00.000Z'); // 01:00 on the 31st
    expect(at('2026-12-30T20:00:00Z', { from: 0, to: 24 })).toBe('2026-12-30T20:00:00.000Z');
    expect([{ from: 9, to: 9 }, { from: -1, to: 5 }, { from: 9, to: 25 }, { from: NaN, to: 9 }].some(smsHoursValid)).toBe(false);
  });
});

describe('what the service answers', () => {
  let server: Server;
  let url = '';
  let reply: { status: number; body: unknown; hang?: boolean };
  let got: { path: string; headers: Record<string, unknown>; body: string }[] = [];
  const saved = process.env.SMSAPI_UZ_KEY;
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
    process.env.SMSAPI_UZ_KEY = 'itest-key';
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.SMSAPI_UZ_KEY;
    else process.env.SMSAPI_UZ_KEY = saved;
  });
  const send = (status: number, body: unknown) => {
    reply = { status, body };
    return sendSms({ phone: '998901757800', text: 'kod GS777 & t.me/x?start=mijoz', id: 'row.1' }, { url });
  };

  it('the request its docs show: form fields, the text whole', async () => {
    expect(await send(200, { success: true, message: 'SMS yuborildi.', queue_id: 12345, scheduled: false, balance: 15000 })).toEqual({ ok: true, ref: '12345', scheduled: false });
    expect(await send(200, { success: true, queue_id: 1, scheduled: true, send_after: '2026-12-31 09:00:00' })).toMatchObject({ ok: true, scheduled: true });
    expect(got[0]!.path).toBe('POST /send.php');
    expect(got[0]!.headers['content-type']).toContain('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(got[0]!.body))).toEqual({ api_key: 'itest-key', phone: '998901757800', message: 'kod GS777 & t.me/x?start=mijoz', idempotency_key: 'row.1' });
  });

  it.each([
    ['neither yes nor no is never «sent»', 200, { result: 'x' }, 'unsure'],
    ['a page instead of an answer', 200, '<html>login</html>', 'unsure'],
    ['a gateway’s page', 503, '<html>503</html>', 'unsure'],
    ['the service broke', 500, { success: false, message: 'x' }, 'unsure'],
    ['the service says it is down', 503, { success: false, message: 'x' }, 'later'],
    ['too many a minute', 429, {}, 'later'],
    ['a wrong key', 401, { success: false, error_code: 'INVALID_API_KEY' }, 'key'],
    ['no template matches: the text, not the key', 403, { success: false, message: 'Shablon tasdiqlanmagan' }, 'rejected'],
    ['outside the hours', 403, { success: false, category: 'ad', window_start: '09:00', window_end: '18:00' }, 'later'],
    ['no money', 402, { success: false, message: 'Balans yetarli emas' }, 'balance'],
    ['a bad number', 400, { success: false, error_code: 'INVALID_PHONE' }, 'rejected'],
    ['the operator turned it back', 400, { success: false, error_code: 'SMS_FAILED' }, 'later'],
  ])('%s', async (_, status, body, want) => {
    const answer = await send(status, body);
    expect(answer.ok ? 'ok' : answer.why).toBe(want);
  });

  it('neither the number nor the key it repeats goes on to a screen', async () => {
    expect(await send(400, { success: false, message: 'Raqam 998901757800 xato, itest-key' })).toMatchObject({ detail: 'Raqam … xato, …' });
  });

  it('silence is «unsure»; a closed door sent nothing', async () => {
    reply = { status: 200, body: {}, hang: true };
    expect(await sendSms({ phone: '998901757800', text: 'x', id: 'row.1' }, { url, leashMs: 200 })).toMatchObject({ why: 'unsure' });
    expect(await sendSms({ phone: '998901757800', text: 'x', id: 'row.1' }, { url: 'http://127.0.0.1:59871' })).toMatchObject({ why: 'later' });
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
    for (const e of [...SMS_ERRORS, 'sent', 'waiting', 'too_soon', 'forbidden', 'server_behind']) expect(g.answer[e], e).toBeTruthy();
    const checked = read('src/modules/platform/db/migrations/0178_client_sms.sql').match(/"status" IN \(('pending', 'sending', 'sent'[^)]*)\)/)![1]!;
    for (const s of checked.replaceAll("'", '').split(', ')) expect(g.status[s], s).toBeTruthy();
    const t = createTranslator({ locale, messages, namespace: 'clientSms' });
    for (const key of ['textsHint', 'errorText']) expect(t(key as never)).toContain('{code}');
  });
});
