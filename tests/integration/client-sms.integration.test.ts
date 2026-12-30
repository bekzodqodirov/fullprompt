import 'dotenv/config';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));
import { db, pgClient } from '@/modules/platform/db/client';
import { clients, clientSms, notifications, users } from '@/modules/platform/db/schema';
import { createClient } from '@/modules/platform/clients/service';
import { clearSignal } from '@/modules/platform/diagnostics/signals';
import type { SmsAnswer } from '@/modules/platform/sms/provider';
import { createLead, winLead } from '@/modules/wms/crm/service';
import { __setSmsService, saveSmsConfig, sendClientSmsByHand, sendNewClientSms, sendTestSms, SMS_SIGNAL, smsConfig, sweepClientSms } from '@/modules/wms/client-sms/service';

/** The client's SMS against a database: one per new code, never two for one, and what a refusal leaves behind. */
const RUN = String(Date.now()).slice(-6);
const DAY = new Date('2026-12-30T07:00:00Z');
const NIGHT = new Date('2026-12-30T18:00:00Z');
let actorId = '';
let n = 0;
const made: string[] = [];
const madeLeads: string[] = [];
let stored: unknown;
const savedKey = process.env.DEVSMS_API_KEY;
const sent: { key: string; phone: string; text: string }[] = [];
let answers: SmsAnswer[] = [];
let fate: 'delivered' | 'failed' | null = null;
const ctx = () => ({ actorId, ip: null, userAgent: 'client-sms' });

const mint = async (phones: string[] = [`90${RUN}${++n % 10}`]) => {
  const row = await createClient({ clientCode: '', name: `SMS ${RUN} ${n}`, phones, salesManagerId: actorId }, ctx());
  made.push(row.id);
  return row;
};
const rowsOf = (clientId: string) => db.select().from(clientSms).where(eq(clientSms.clientId, clientId)).orderBy(clientSms.createdAt);
const due = (clientId: string) => db.update(clientSms).set({ notBefore: new Date(0) }).where(eq(clientSms.clientId, clientId));

beforeAll(async () => {
  const [u] = await db.insert(users).values({ phone: `+99893${RUN}7`, fullName: `SMS itest ${RUN}`, passwordHash: 'x' }).returning();
  actorId = u!.id;
  [stored] = [...(await db.execute(sql`SELECT value FROM settings WHERE key = 'client_sms'`))];
  // Rows another file's mints left waiting are not this file's to send.
  await db.update(clientSms).set({ status: 'failed', error: 'off' }).where(eq(clientSms.status, 'pending'));
});
beforeEach(async () => {
  process.env.DEVSMS_API_KEY = 'itest';
  sent.length = 0;
  answers = [];
  fate = null;
  __setSmsService({
    send: async (sms) => {
      sent.push(sms);
      return answers.shift() ?? { ok: true, ref: `r${sent.length}` };
    },
    fate: async () => fate,
  });
  expect(await saveSmsConfig({ on: true, text: 'Kod {code}. t.me/x' }, ctx())).toBeNull();
});
afterEach(() => __setSmsService(null));
afterAll(async () => {
  if (savedKey === undefined) delete process.env.DEVSMS_API_KEY;
  else process.env.DEVSMS_API_KEY = savedKey;
  await db.execute(sql`DELETE FROM settings WHERE key = 'client_sms'`);
  if (stored) await db.execute(sql`INSERT INTO settings (key, value) VALUES ('client_sms', ${JSON.stringify((stored as { value: unknown }).value)}::text::jsonb)`);
  await clearSignal(SMS_SIGNAL);
  await db.delete(clientSms).where(eq(clientSms.kind, 'test'));
  await db.delete(clientSms).where(inArray(clientSms.clientId, made));
  await db.update(clients).set({ active: false }).where(inArray(clients.id, made));
  await db.update(users).set({ active: false }).where(eq(users.id, actorId));
  await pgClient.end();
});

describe('a new code', () => {
  it('goes once, in a minute, with the code in it', async () => {
    const c = await mint();
    expect(await sendNewClientSms(c.id, actorId, DAY)).toBe('queued');
    await sendNewClientSms(c.id, actorId, DAY);
    await due(c.id);
    expect(await sweepClientSms()).toBe(1);
    expect(await sweepClientSms()).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ phone: `99890${RUN}${n % 10}`, text: `Kod ${c.clientCode}. t.me/x` });
    expect(await rowsOf(c.id)).toMatchObject([{ status: 'sent', kind: 'auto', error: null }]);
  });

  it('winning a lead mints AND queues, for the AI’s own opening too; a win onto an old code does not', async () => {
    const { id } = await createLead({ name: `SMS lead ${RUN}`, phone: `+99891${RUN}1` }, ctx());
    madeLeads.push(id);
    const won = await winLead(id, { addressCard: 'skip' }, ctx());
    made.push(won.clientId);
    expect(['queued', 'morning']).toContain(won.sms);
    expect(await rowsOf(won.clientId)).toMatchObject([{ kind: 'auto' }]);
    const { id: id2 } = await createLead({ name: `SMS lead2 ${RUN}`, phone: `+99891${RUN}2` }, ctx());
    madeLeads.push(id2);
    expect((await winLead(id2, { attachCode: won.clientCode }, ctx())).sms).toBeUndefined();
    expect(await rowsOf(won.clientId)).toHaveLength(1);
  });

  it('switched off or with no Uzbek number: nothing is queued', async () => {
    const foreign = await mint(['+86 138 0013 8000']);
    expect(await sendNewClientSms(foreign.id, actorId, DAY)).toBe('no_phone');
    await saveSmsConfig({ ...(await smsConfig()), on: false }, ctx());
    const c = await mint();
    expect(await sendNewClientSms(c.id, actorId, DAY)).toBe('off');
    expect(await rowsOf(c.id)).toHaveLength(0);
  });

  it('at night it waits for the morning; a code cancelled by then is never told, a corrected number is the one used', async () => {
    const [a, b] = [await mint(), await mint()];
    for (const c of [a, b]) expect(await sendNewClientSms(c.id, actorId, NIGHT)).toBe('morning');
    expect(await sweepClientSms(new Date('2026-12-31T02:59:00Z'))).toBe(0);
    await db.update(clients).set({ active: false }).where(eq(clients.id, a.id));
    await db.update(clients).set({ phones: ['+998 94 000 00 01'] }).where(eq(clients.id, b.id));
    expect(await sweepClientSms(new Date('2026-12-31T03:00:00Z'))).toBe(1);
    expect(sent.map((s) => s.phone)).toEqual(['998940000001']);
    expect(await rowsOf(a.id)).toMatchObject([{ status: 'failed', error: 'inactive' }]);
  });
});

describe('what a refusal leaves', () => {
  const queued = async () => {
    const c = await mint();
    await sendNewClientSms(c.id, actorId, DAY);
    await due(c.id);
    return c;
  };

  it('an unclear answer is asked again under the SAME key, number and words — whatever the card says by then', async () => {
    const c = await queued();
    answers = [{ ok: false, why: 'unsure', detail: null }];
    await sweepClientSms();
    await db.update(clients).set({ phones: ['+998 94 000 00 02'] }).where(eq(clients.id, c.id));
    await saveSmsConfig({ on: true, text: 'Boshqa {code}' }, ctx());
    await due(c.id);
    expect(await sweepClientSms()).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it('never a clear answer: it stops, and says it does not know', async () => {
    const c = await queued();
    answers = Array.from({ length: 9 }, () => ({ ok: false, why: 'unsure', detail: null }) as const);
    for (let i = 0; i < 9; i++) {
      await due(c.id);
      await sweepClientSms();
    }
    expect(sent).toHaveLength(6);
    expect(await rowsOf(c.id)).toMatchObject([{ status: 'unknown' }]);
  });

  it('no money: the rest are not tried, the admins hear it ONCE, and after the top-up all go under new keys', async () => {
    await clearSignal(SMS_SIGNAL);
    const told = async () => (await db.select().from(notifications).where(eq(notifications.type, 'SmsStopped'))).length;
    const before = await told();
    const [a, b] = [await queued(), await queued()];
    answers = [{ ok: false, why: 'balance', detail: 'yetarli emas' }, { ok: false, why: 'balance', detail: null }];
    await sweepClientSms();
    expect(sent).toHaveLength(1);
    const once = await told();
    expect(once).toBeGreaterThan(before);
    await sweepClientSms();
    expect(await told()).toBe(once);
    for (const c of [a, b]) await due(c.id);
    expect(await sweepClientSms()).toBe(2);
    expect(new Set(sent.map((s) => s.key)).size).toBe(4);
  });

  it('a process that died with the request out: asked again under the same key', async () => {
    const c = await queued();
    const [row] = await rowsOf(c.id);
    await db.execute(sql`UPDATE client_sms SET status = 'sending', body = 'Kod X', claimed_at = now() - interval '10 minutes' WHERE id = ${row!.id}::uuid`);
    expect(await sweepClientSms()).toBe(1);
    expect(sent).toEqual([{ key: row!.sendKey, phone: row!.phone, text: 'Kod X' }]);
  });

  it('switched off with one waiting: it is dropped, not kept for the day it is switched on', async () => {
    const c = await queued();
    await saveSmsConfig({ ...(await smsConfig()), on: false }, ctx());
    await sweepClientSms();
    expect(await rowsOf(c.id)).toMatchObject([{ status: 'failed', error: 'off' }]);
  });
});

describe('by hand', () => {
  it('an old client’s goes at once, even switched off; a second press and two at once pay once', async () => {
    await saveSmsConfig({ ...(await smsConfig()), on: false }, ctx());
    const c = await mint();
    const both = await Promise.all([sendClientSmsByHand(c.id, actorId), sendClientSmsByHand(c.id, actorId)]);
    expect(both.sort()).toEqual(['sent', 'too_soon']);
    expect(await sendClientSmsByHand(c.id, actorId)).toBe('too_soon');
    expect(sent).toHaveLength(1);
  });

  it('one waiting for the morning is the one sent; a refusal may be pressed again at once', async () => {
    const c = await mint();
    await sendNewClientSms(c.id, actorId, NIGHT);
    await db.update(clientSms).set({ notBefore: new Date(Date.now() + 3_600_000) }).where(eq(clientSms.clientId, c.id));
    expect(await sendClientSmsByHand(c.id, actorId)).toBe('sent');
    expect(await rowsOf(c.id)).toHaveLength(1);
    const d = await mint();
    answers = [{ ok: false, why: 'rejected', detail: null }];
    expect(await sendClientSmsByHand(d.id, actorId)).toBe('rejected');
    expect(await sendClientSmsByHand(d.id, actorId)).toBe('sent');
  });

  it('the phone it never reached is said, and the one it did', async () => {
    const [a, b] = [await mint(), await mint()];
    await sendClientSmsByHand(a.id, actorId);
    fate = 'delivered';
    await sweepClientSms();
    expect((await rowsOf(a.id))[0]!.status).toBe('delivered');
    fate = 'failed';
    await sendClientSmsByHand(b.id, actorId);
    await sweepClientSms();
    expect(await rowsOf(b.id)).toMatchObject([{ status: 'failed', error: 'undelivered' }]);
  });

  it('the test SMS, and a switch that needs a key and a text', async () => {
    expect(await sendTestSms('90 123 45 67', actorId)).toBe('sent');
    expect(sent[0]).toMatchObject({ phone: '998901234567', text: 'Kod GS000. t.me/x' });
    expect(await sendTestSms('123', actorId)).toBe('no_phone');
    expect(await saveSmsConfig({ on: true, text: null }, ctx())).toBe('no_text');
    expect(await saveSmsConfig({ on: true, text: 'kodsiz' }, ctx())).toBe('bad_text');
    delete process.env.DEVSMS_API_KEY;
    expect(await saveSmsConfig({ on: true, text: 'Kod {code}' }, ctx())).toBe('not_configured');
    expect(await sendClientSmsByHand((await mint()).id, actorId)).toBe('not_configured');
  });
});
