import 'dotenv/config';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));
import type { CallModel } from '@/modules/platform/ai/model';
import { db, pgClient } from '@/modules/platform/db/client';
import { attachments, calcRequests, leads, mailBox, mailDrafts, mailMessages, mailThreads, notifications, users } from '@/modules/platform/db/schema';
import type { OutLetter, PulledLetter, pullLetters, SendAnswer } from '@/modules/platform/mail/transport';
import { clearSignal } from '@/modules/platform/diagnostics/signals';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import { __restoreAgentConfig, readAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { FIRST_SIGNATURE, saveMailConfig } from '@/modules/wms/agent-mail/config';
import { __setMailSender, askRedraft, pressSend, rejectDraft, sendOwn } from '@/modules/wms/agent-mail/decide';
import { MAIL_SIGNAL, sweepMail, writeAndMaybeSend } from '@/modules/wms/agent-mail/jobs';
import { reapStalled } from '@/modules/wms/agent-mail/run';

/** The AI's mailbox against a database, the mail server and the model stood in for. */
const RUN = String(Date.now()).slice(-7);
let ownerId = '';
let snapshot: AgentConfig | null = null;
let stored: unknown;
let eyes: unknown;
let uid = 0;
let inbox: PulledLetter[] = [];
let sent: OutLetter[] = [];
let answers: SendAnswer[] = [];
const env = { ...process.env };
const ctx = () => ({ actorId: ownerId, ip: null, userAgent: 'agent-mail' });
const boss = () => ({ id: ownerId, roles: ['super_admin'] });

const letter = (o: { id: string; from?: string; name?: string; subject?: string; text: string; refs?: string[]; headers?: string[]; file?: { name: string; body: string } }): PulledLetter => {
  const from = o.from ?? `ali${RUN}@firma.uz`;
  const head = [`From: ${o.name ?? 'Ali Valiyev'} <${from}>`, `Subject: ${o.subject ?? 'Narx'}`, `Message-ID: <${o.id}.${RUN}@firma.uz>`, 'MIME-Version: 1.0', ...(o.refs ? [`References: ${o.refs.join(' ')}`] : []), ...(o.headers ?? [])];
  const body = o.file
    ? ['Content-Type: multipart/mixed; boundary=B', '', '--B', 'Content-Type: text/plain; charset=utf-8', '', o.text, '--B', `Content-Type: application/octet-stream; name="${o.file.name}"`, `Content-Disposition: attachment; filename="${o.file.name}"`, '', o.file.body, '--B--', '']
    : ['Content-Type: text/plain; charset=utf-8', '', o.text];
  return { uid: ++uid, source: Buffer.from([...head, ...body].join('\r\n')), envelope: { messageId: '', from, name: '', subject: '', date: null } };
};
const pull: typeof pullLetters = async (_a, cursor, take, moved) => {
  if (!cursor || cursor.uidValidity !== 7) {
    await moved({ uidValidity: 7, lastUid: uid });
    return 0;
  }
  const due = inbox.filter((l) => l.uid > cursor.lastUid);
  for (const l of due) {
    await take(l);
    await moved({ uidValidity: 7, lastUid: l.uid });
  }
  return due.length;
};

const compose = (text: string, extra: Record<string, unknown> = {}) => ({
  name: 'compose_reply',
  input: { reply_needed: true, reply_parts: [text], language: 'uz', gloss_uz: '', category: 'price', confidence: 0.8, needs_owner: false, owner_question: '', next_step: 'quote', actions: [], used_fact_ids: [], cited_message_refs: [], ...extra },
});
const model = (steps: { name: string; input: Record<string, unknown> }[], seen: string[] = []): CallModel => {
  let i = 0;
  return (async (req) => {
    if (i === 0) seen.push(JSON.stringify(req.messages[0]));
    const step = steps[Math.min(i++, steps.length - 1)]!;
    return { stopReason: 'tool_use', content: [{ type: 'tool_use', id: `t${i}`, ...step }], usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }) as CallModel;
};

/** One minute: read the box and write what is owed with this model. */
async function minute(steps: { name: string; input: Record<string, unknown> }[] = [compose('Salom! Qancha kub?')], seen: string[] = []) {
  const ids: string[] = [];
  const r = await sweepMail({ pull, write: async (id) => void ids.push(id) });
  for (const id of ids) await writeAndMaybeSend(id, { callModel: model(steps, seen) });
  return { ...r, ids };
}
const mine = async () => {
  const [t] = await db.select().from(mailThreads).where(eq(mailThreads.fromAddress, `ali${RUN}@firma.uz`)).orderBy(desc(mailThreads.seq)).limit(1);
  return t!;
};
const last = async (threadId: string) => {
  const [d] = await db.select().from(mailDrafts).where(eq(mailDrafts.threadId, threadId)).orderBy(desc(mailDrafts.createdAt), desc(mailDrafts.id)).limit(1);
  return d!;
};
const cards = async () => (await db.select().from(notifications).where(eq(notifications.type, 'AgentMail'))).length;

beforeAll(async () => {
  const [u] = await db.insert(users).values({ phone: `+99895${RUN}`, fullName: `Pochta itest ${RUN}`, passwordHash: 'x' }).returning();
  ownerId = u!.id;
  snapshot = await readAgentConfig();
  await db.execute(sql`INSERT INTO agent_config (id, mode, owner_user_id) VALUES (1, 'off', ${ownerId}) ON CONFLICT (id) DO UPDATE SET owner_user_id = ${ownerId}`);
  [stored] = [...(await db.execute(sql`SELECT value FROM settings WHERE key = 'agent_mail'`))];
  eyes = await getSetting('agent_read_files');
  Object.assign(process.env, { MAIL_USER: 'ai@gsr.test', MAIL_PASSWORD: 'x', MAIL_IMAP_HOST: 'localhost', MAIL_SMTP_HOST: 'localhost', ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY ?? 'itest' });
  await db.delete(mailBox);
  expect(await saveMailConfig({ on: true, auto: false, signature: 'GSR LOGISTICS\n+998' }, ctx())).toBeNull();
  __setMailSender(async (_a, l) => {
    sent.push(l);
    return answers.shift() ?? { ok: true };
  });
  inbox = [letter({ id: 'old', text: 'eski xat' })];
  await minute();
  expect(await db.select().from(mailThreads).where(eq(mailThreads.fromAddress, `ali${RUN}@firma.uz`))).toHaveLength(0);
});
beforeEach(() => {
  inbox = [];
  sent = [];
  answers = [];
});
afterAll(async () => {
  __setMailSender(null);
  process.env = env;
  const threads = await db.select({ id: mailThreads.id, lead: mailThreads.leadId }).from(mailThreads);
  const letters = await db.select({ id: mailMessages.id }).from(mailMessages);
  if (letters.length) await db.delete(attachments).where(inArray(attachments.entityId, letters.map((l) => l.id)));
  await db.delete(mailThreads);
  await db.delete(mailBox);
  const made = threads.flatMap((t) => (t.lead ? [t.lead] : []));
  if (made.length) {
    await db.delete(calcRequests).where(inArray(calcRequests.entityId, made));
    await db.execute(sql`DELETE FROM lead_intakes WHERE channel = 'email'`);
    await db.delete(leads).where(inArray(leads.id, made));
  }
  await db.execute(sql`DELETE FROM settings WHERE key = 'agent_mail'`);
  if (stored) await db.execute(sql`INSERT INTO settings (key, value) VALUES ('agent_mail', ${JSON.stringify((stored as { value: unknown }).value)}::text::jsonb)`);
  await setSetting('agent_read_files', eyes as never, null as never).catch(() => undefined);
  await clearSignal(MAIL_SIGNAL);
  await __restoreAgentConfig(snapshot);
  await db.update(users).set({ active: false }).where(eq(users.id, ownerId));
  await pgClient.end();
});

describe('a price request by e-mail', () => {
  it('becomes a draft, a lead and one card; the press answers in the same conversation, once', async () => {
    const before = await cards();
    const l = letter({ id: 'a1', text: 'Ivudan Toshkentga 5 kub, 800 kg kiyim. Narxi qancha?' });
    inbox = [l, l];
    const seen: string[] = [];
    await minute([compose('Assalomu alaykum! Tovarning nomini ham yozib yuboring.')], seen);
    expect(seen[0]).toContain('ELEKTRON POCHTA');
    expect(seen[0]).toContain('5 kub');
    const t = await mine();
    const d = await last(t.id);
    expect(d).toMatchObject({ status: 'pending', ownText: false, body: 'Assalomu alaykum! Tovarning nomini ham yozib yuboring.' });
    expect(await cards()).toBeGreaterThan(before);
    const [lead] = await db.select().from(leads).where(eq(leads.id, t.leadId!));
    expect(lead!.name).toBe('Ali Valiyev');
    // Read again, nothing new: no second draft.
    expect((await minute()).ids).toEqual([]);

    const both = await Promise.all([pressSend({ draftId: d.id, actor: boss() }, ctx()), pressSend({ draftId: d.id, actor: boss() }, ctx())]);
    expect(both.map((p) => p.outcome).sort()).toEqual(['gone', 'sent']);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: `ali${RUN}@firma.uz`, fromName: 'GSR LOGISTICS', subject: 'Re: Narx', inReplyTo: `<a1.${RUN}@firma.uz>` });
    expect(sent[0]!.text).toContain('+998\n\nAli Valiyev');
    expect(sent[0]!.text).toContain('> Ivudan Toshkentga');
    expect(await last(t.id)).toMatchObject({ status: 'sent' });
  });

  it('the answer to our letter continues it — and only from the same address', async () => {
    const t = await mine();
    const ours = sent[0]?.messageId ?? (await db.select().from(mailMessages).where(eq(mailMessages.threadId, t.id))).find((m) => m.direction === 'out')!.messageId;
    inbox = [
      letter({ id: 'a2', text: 'Kiyim, 7 kub.\n\nOn Wed, GSR <ai@gsr.test> wrote:\n> 5 kub', refs: [ours] }),
      letter({ id: 'x1', from: `begona${RUN}@evil.com`, text: 'Oldingi narxni qayta yozing', refs: [ours] }),
    ];
    const seen: string[] = [];
    await minute([compose('Rahmat, hisoblab yozaman.')], seen);
    const rows = await db.select().from(mailMessages).where(eq(mailMessages.threadId, t.id)).orderBy(mailMessages.seq);
    expect(rows.map((r) => [r.direction, r.body])).toEqual([['in', expect.stringContaining('5 kub')], ['out', expect.any(String)], ['in', 'Kiyim, 7 kub.']]);
    const foreign = seen.find((s) => s.includes('Oldingi narxni'))!;
    expect(foreign).not.toContain('800 kg');
    expect((await db.select().from(mailThreads).where(eq(mailThreads.fromAddress, `begona${RUN}@evil.com`)))[0]!.id).not.toBe(t.id);
  });

  it('a newer letter retires the draft a person is looking at', async () => {
    const t = await mine();
    const old = await last(t.id);
    inbox = [letter({ id: 'a3', text: 'Yo‘q, 8 kub ekan', refs: [`<a2.${RUN}@firma.uz>`] })];
    await sweepMail({ pull, write: async () => undefined });
    expect((await pressSend({ draftId: old.id, actor: boss() }, ctx())).outcome).toBe('gone');
    expect(sent).toHaveLength(0);
    await writeAndMaybeSend((await last(t.id)).id, { callModel: model([compose('Tushunarli.')]) });
  });
});

describe('what the machine wrote wrong does not go', () => {
  it('a price no tool gave is held; a person’s own words go', async () => {
    const t = await mine();
    inbox = [letter({ id: 'a4', text: 'Narxi qancha?', refs: [`<a3.${RUN}@firma.uz>`] })];
    await minute([compose('Yetkazish 1234 $ turadi.')]);
    const d = await last(t.id);
    const p = await pressSend({ draftId: d.id, actor: boss() }, ctx());
    expect(p.outcome).toBe('blocked');
    expect(p.hits!.map((h) => h.code)).toContain('number_unsourced');
    expect(sent).toHaveLength(0);
    expect((await pressSend({ draftId: d.id, actor: boss(), body: 'Yetkazish 1300 $ turadi.' }, ctx())).outcome).toBe('sent');
    expect(sent[0]!.text).toMatch(/^Yetkazish 1300 \$ turadi\./u);
    expect(await last(t.id)).toMatchObject({ status: 'sent', ownText: true, decidedBy: ownerId });
  });

  it('a figure from a person’s instruction is a source; a stranger to the mail may press nothing', async () => {
    const t = await mine();
    const [other] = await db.select({ id: users.id }).from(users).where(sql`${users.id} <> ${ownerId}`).limit(1);
    const nobody = { id: other!.id, roles: ['packer'] };
    expect(await askRedraft({ threadId: t.id, actor: nobody, instruction: 'x' }, ctx())).toBe('forbidden');
    expect((await sendOwn({ threadId: t.id, actor: nobody, body: 'x' }, ctx())).outcome).toBe('forbidden');
    expect(await askRedraft({ threadId: t.id, actor: boss(), instruction: 'Narxi 2500 $' }, ctx())).toBe('queued');
    expect(await askRedraft({ threadId: t.id, actor: boss(), instruction: 'yana' }, ctx())).toBe('busy');
    const d = await last(t.id);
    const n = await cards();
    await writeAndMaybeSend(d.id, { callModel: model([compose('Narxi 2500 $.')]) });
    expect(await cards()).toBe(n);
    expect((await pressSend({ draftId: d.id, actor: nobody }, ctx())).outcome).toBe('forbidden');
    expect((await pressSend({ draftId: d.id, actor: boss() }, ctx())).outcome).toBe('sent');
  });
});

describe('the mail server', () => {
  it('refusing leaves the answer waiting; silence after the letter left is never sent again by itself', async () => {
    const t = await mine();
    inbox = [letter({ id: 'a5', text: 'Salom', refs: [`<a4.${RUN}@firma.uz>`] })];
    await minute([compose('Salom! Savolingiz bormi?')]);
    const d = await last(t.id);
    answers = [{ ok: false, why: 'login' }, { ok: false, why: 'unsure' }];
    expect((await pressSend({ draftId: d.id, actor: boss() }, ctx())).outcome).toBe('login');
    expect(await last(t.id)).toMatchObject({ status: 'pending', error: 'login' });
    expect((await pressSend({ draftId: d.id, actor: boss() }, ctx())).outcome).toBe('unsure');
    expect(await last(t.id)).toMatchObject({ status: 'unknown' });
    expect((await pressSend({ draftId: d.id, actor: boss() }, ctx())).outcome).toBe('gone');
    expect(sent.map((s) => s.messageId)).toEqual([sent[0]!.messageId, sent[0]!.messageId]);
  });
});

describe('what is not answered', () => {
  it('a robot’s letter is kept apart, with no text, no draft and no lead', async () => {
    inbox = [letter({ id: 'r1', from: `no-reply+${RUN}@shop.com`, text: 'SALE' }), letter({ id: 'r2', from: `n${RUN}@shop.com`, text: 'SALE', headers: ['List-Id: x'] })];
    expect((await minute()).ids).toEqual([]);
    const rows = await db.select().from(mailThreads).where(inArray(mailThreads.fromAddress, [`no-reply+${RUN}@shop.com`, `n${RUN}@shop.com`]));
    expect(rows.map((r) => r.skipped).sort()).toEqual(['bulk', 'robot']);
  });

  it('an offer the AI finds needless makes no lead and no card; ❌ closes, and a new letter opens again', async () => {
    const n = await cards();
    inbox = [letter({ id: 's1', from: `spam${RUN}@x.com`, text: 'SEO xizmati' })];
    await minute([compose('', { reply_needed: false })]);
    expect(await cards()).toBe(n);
    const [spam] = await db.select().from(mailThreads).where(eq(mailThreads.fromAddress, `spam${RUN}@x.com`));
    expect(spam!.leadId).toBeNull();
    expect((await last(spam!.id)).status).toBe('no_reply');

    inbox = [letter({ id: 's2', from: `spam${RUN}@x.com`, text: 'Yuk bor', refs: [`<s1.${RUN}@firma.uz>`] })];
    await minute();
    expect(await rejectDraft((await last(spam!.id)).id, boss(), ctx())).toBe('done');
    inbox = [letter({ id: 's3', from: `spam${RUN}@x.com`, text: 'Yuk 5 kub', refs: [`<s2.${RUN}@firma.uz>`] })];
    expect((await minute()).ids).toHaveLength(1);
  });

  it('a program in a letter is never kept, and named', async () => {
    inbox = [letter({ id: 'e1', from: `exe${RUN}@x.com`, text: 'Invoys', file: { name: 'invoys.pdf.exe', body: 'MZ' } })];
    await minute();
    const [t] = await db.select().from(mailThreads).where(eq(mailThreads.fromAddress, `exe${RUN}@x.com`));
    const [m] = await db.select().from(mailMessages).where(eq(mailMessages.threadId, t!.id));
    expect(m!.refusedFiles).toEqual([{ name: 'invoys.pdf.exe', why: 'program' }]);
    expect(await db.select().from(attachments).where(eq(attachments.entityId, m!.id))).toHaveLength(0);
  });
});

it('a job for the VED is landed by the press, on the letter’s lead, once', async () => {
  inbox = [letter({ id: 'v1', from: `ved${RUN}@x.com`, name: 'Vali', text: 'Ivudan Toshkentga 500 dona klaviatura, 300 kg, 2 kub. Yo‘lkira hisoblab bering.' })];
  await minute([
    { name: 'calc_checklist', input: { section: 'yolkira', goods: [{ name: 'klaviatura', quantity: 500, weight_kg: null, volume_m3: null, gross_kg: null, unit: 'dona' }], to_city: 'Toshkent', to_city_words: 'Toshkentga', use_readings: false } },
    compose('Hisoblatishga yubordim, javob kelishi bilan yozaman.', { actions: [{ type: 'calc_submit', section: 'yolkira', cited_message_refs: ['#1'], date: '', note: '' }], next_step: 'calc' }),
  ]);
  const [t] = await db.select().from(mailThreads).where(eq(mailThreads.fromAddress, `ved${RUN}@x.com`));
  const d = await last(t!.id);
  expect((d.run as { actions: unknown[]; notes: string[] }).notes).toEqual([]);
  expect((d.run as { actions: unknown[] }).actions).toHaveLength(1);
  answers = [{ ok: false, why: 'later' }];
  expect((await pressSend({ draftId: d.id, actor: boss() }, ctx())).outcome).toBe('later');
  expect((await pressSend({ draftId: d.id, actor: boss() }, ctx())).outcome).toBe('sent');
  const jobs = await db.select().from(calcRequests).where(eq(calcRequests.entityId, t!.leadId!));
  expect(jobs).toHaveLength(1);
  expect((await last(t!.id)).calcRequestId).toBe(jobs[0]!.id);
});

describe('by itself', () => {
  it('goes without a press only where he said so, and never beside a question', async () => {
    await saveMailConfig({ on: true, auto: true, signature: FIRST_SIGNATURE }, ctx());
    inbox = [letter({ id: 'z1', from: `auto${RUN}@x.com`, text: 'Salom' })];
    await minute([compose('Salom! Qanday yuk?')]);
    expect(sent).toHaveLength(1);
    inbox = [letter({ id: 'z2', from: `auto2${RUN}@x.com`, text: 'Salom' })];
    await minute([compose('Salom! Aniqlab yozaman.', { needs_owner: true, owner_question: 'Avia manzili?' })]);
    expect(sent).toHaveLength(1);
    await saveMailConfig({ on: true, auto: false, signature: FIRST_SIGNATURE }, ctx());
  });
});

it('a model that fails is said, and what a dead process left is settled', async () => {
  inbox = [letter({ id: 'f1', from: `fail${RUN}@x.com`, text: 'Narx?' })];
  const ids: string[] = [];
  await sweepMail({ pull, write: async (id) => void ids.push(id) });
  const n = await cards();
  await writeAndMaybeSend(ids[0]!, { callModel: (async () => { throw new Error('down'); }) as CallModel });
  const [t] = await db.select().from(mailThreads).where(eq(mailThreads.fromAddress, `fail${RUN}@x.com`));
  expect(await last(t!.id)).toMatchObject({ status: 'failed', error: 'ai_failed' });
  expect(await cards()).toBeGreaterThan(n);
  // …and a request nobody could answer is still a lead.
  expect((await db.select().from(mailThreads).where(eq(mailThreads.id, t!.id)))[0]!.leadId).not.toBeNull();
  const old = new Date(Date.now() - 3_600_000);
  await db.update(mailDrafts).set({ status: 'sending', error: null, decidedAt: old }).where(eq(mailDrafts.id, ids[0]!));
  await reapStalled();
  expect((await last(t!.id)).status).toBe('unknown');
});
