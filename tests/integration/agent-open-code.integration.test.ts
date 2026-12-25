import { randomInt } from 'node:crypto';
import 'dotenv/config';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * «✅ KOD OCHISH» (stage 1c P6): the customer decides to ship, the model names two of his lines, a PERSON presses, and
 * the code wins the lead and writes the code, the warehouse's address and the bot's link itself. Told as whole
 * conversations (`fixtures/agent-story.ts`): what the customer was sent, what the pair's card says, what the CRM holds.
 */
const queue = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown) => {
    queue.jobs.push({ name, data });
    return null;
  }),
}));
const bot = vi.hoisted(() => ({ url: 'https://t.me/gsr_story_bot?start=mijoz' as string | null }));
vi.mock('@/modules/platform/telegram/bot', async (original) => ({
  ...(await original<typeof import('@/modules/platform/telegram/bot')>()),
  mijozBotLink: async () => bot.url,
}));

import { db } from '@/modules/platform/db/client';
import { agentActionRights, agentActs, agentCodeOpens, clients, clientTransactions, deals, dealStages, kbFacts, leads, leadStages, notifications, users, expectedArrivals, receipts, tgChatRules, tgMessages, warehouses as warehousesTable } from '@/modules/platform/db/schema';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { ACT_LOST_MS, settleLostActs } from '@/modules/wms/agent/acts';
import { agentPress } from '@/modules/wms/agent/bot-door';
import { cancelLine } from '@/modules/wms/agent/code-cancel';
import { chatIdentity } from '@/modules/wms/agent/context';
import { HOLDING_LINES } from '@/modules/wms/agent/holding';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { inboxPress } from '@/modules/wms/agent/inbox-door';
import { sweepIdleCodes } from '@/modules/wms/agent/code-idle';
import { receivingAddressFacts } from '@/modules/wms/agent/kb';
import { openedCodeOf } from '@/modules/wms/agent/open-code';
import { setRight } from '@/modules/wms/agent/rights';
import { OPEN_CODE_REFUSED } from '@/modules/wms/agent/tools';
import { agentStory, compose, plus, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'OC');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const SEC = 1000;
const MIN = 60 * SEC;

const YIWU = '义乌市北苑街道测试路 77 号 GSR 仓库\n收货人: GSR 13800001111';
const GZ = '广州市白云区试验大道 5 号 GSR 仓库\n收货人: GSR 13900002222';
const factIds = { yiwu: '', gz: '' };
let retired: string[] = [];
let rightWas: typeof agentActionRights.$inferSelect | null = null;
const extraClients: string[] = [];
let phoneSeq = 0;
// The story moves the clock to the same days every run, so a number built from it repeats on a database that lives on.
const freshPhone = () => `+99893${randomInt(10_000, 100_000)}${String((phoneSeq += 1)).padStart(2, '0')}`;

/** The choice as he makes it, through the «Huquqlar» page's own door — no box of the old layer moves with it. */
const choose = (position: 'sorab' | 'odam') =>
  setRight(s.boss, 'open_code', position, { actorId: s.ids.boss }, { categories: [], openTick: async () => expect.unreachable() });

beforeAll(async () => {
  await s.setup();
  [rightWas = null] = await db.select().from(agentActionRights).where(eq(agentActionRights.action, 'open_code'));
  // Only this file's two warehouses are live while it runs: «which Yiwu» must have one answer.
  retired = (await receivingAddressFacts()).map((f) => f.id);
  if (retired.length) await db.update(kbFacts).set({ retiredAt: new Date() }).where(inArray(kbFacts.id, retired));
  await choose('sorab');
}, 60_000);
afterEach(() => s.end());
afterAll(async () => {
  s.end();
  await db.delete(kbFacts).where(inArray(kbFacts.id, [factIds.yiwu, factIds.gz].filter(Boolean)));
  if (retired.length) await db.update(kbFacts).set({ retiredAt: null }).where(inArray(kbFacts.id, retired));
  await db.delete(agentActionRights).where(eq(agentActionRights.action, 'open_code'));
  if (rightWas) await db.insert(agentActionRights).values(rightWas);
  if (extraClients.length) await db.delete(clients).where(inArray(clients.id, extraClients));
  await s.teardown();
}, 60_000);

async function warehouses(): Promise<void> {
  await db.delete(kbFacts).where(inArray(kbFacts.id, [factIds.yiwu, factIds.gz].filter(Boolean)));
  const fact = async (question: string, answer: string) => {
    const [row] = await db
      .insert(kbFacts)
      .values({ scope: 'general', kind: 'fact', question, answer, source: 'owner', sourceRef: { seed: `china_address_test@1` }, approvedAt: new Date(), approvedBy: s.ids.boss })
      .returning({ id: kbFacts.id });
    return row!.id;
  };
  factIds.yiwu = await fact('Ivu (Yiwu) ombor manzili', YIWU);
  factIds.gz = await fact('Guanchjou (Guangzhou) ombor manzili', GZ);
}

const openCode = (commit = '#1', city = '#1') => ({ name: 'open_code', input: { commit_ref: commit, city_ref: city } });
const COMMIT = () => `Bo‘ldi, yukimni Yiwudan sizlar orqali jo‘nataman ${s.tag}`;

/** The customer decides, the model asks for the code and says its own polite line. */
async function decides(opts: { phone?: string | null; line?: string } = {}) {
  await warehouses();
  await s.begin(T('10:00'), { lead: { name: 'Kod Mijozi', phone: opts.phone === undefined ? freshPhone() : opts.phone } });
  const said = await s.customer(T('10:00'), opts.line ?? COMMIT(), s.model([[openCode()], [compose(`Ajoyib, rahmat ${s.tag}!`)]]));
  return { said, act: await actRow() };
}
const actRow = async () => (await db.select().from(agentActs).where(eq(agentActs.managerUserId, s.ids.seat)))[0];
const texts = () => s.sent.map((m) => m.body);

/** The case card a person holds now: its text, and every button's data. */
async function card(userId = s.ids.boss): Promise<{ text: string; data: string[] }> {
  const rows = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentCase')))
    .orderBy(notifications.createdAt, notifications.id);
  const payload = (rows.at(-1)?.payload ?? {}) as Record<string, unknown>;
  const drawn = (buttonsFor('AgentCase', payload) ?? []) as { callback_data?: string }[][];
  return { text: String(payload.text ?? ''), data: drawn.flat().flatMap((b) => (b.callback_data ? [b.callback_data] : [])) };
}
/** The press as the bot makes it, from the button's own data. */
async function taps(data: string, by = s.ids.boss, at = plus(s.now, 30 * SEC)) {
  await s.passes(at);
  const [, op, id, tail] = data.split(':');
  const out = await agentPress(by, op as never, id!, tail);
  await s.restamp(at);
  return out;
}
const lead = async () => (await db.select().from(leads).where(eq(leads.id, s.ids.lead)))[0]!;
const leadKind = async () =>
  (await db.select({ kind: leadStages.kind }).from(leads).innerJoin(leadStages, eq(leadStages.id, leads.stageId)).where(eq(leads.id, s.ids.lead)))[0]!.kind;
const clientOf = async () => {
  const l = await lead();
  return l.clientId ? (await db.select().from(clients).where(eq(clients.id, l.clientId)))[0]! : null;
};

describe('«✅ Kod ochish»', () => {
  it('one tap: the lead is won, and the customer gets the code, that warehouse’s address and the bot', async () => {
    const phone = freshPhone();
    const { act } = await decides({ phone });
    expect(act).toMatchObject({ act: 'open_code', status: 'asked' });
    expect(await leadKind()).toBe('open');
    const before = await card();
    expect(before.text).toContain('🆕 Kod ochishga tayyor · Kod Mijozi');
    expect(before.text).toContain(phone);
    expect(before.text).toContain('Yiwudan sizlar orqali');
    expect(before.text).toContain(YIWU);
    expect(before.data).toEqual([`ag:o:${act!.id}`, `ag:q:${act!.id}`, expect.stringMatching(/^ag:m:/)]);
    // Nothing of it before the tap.
    await s.passes(T('10:05'));
    expect(texts().join('\n')).not.toMatch(/kodingiz:|义乌/);
    // …but he is told his code is being seen to: the case is no question, and is owed its own sentence all the same.
    expect(texts().join('\n')).toContain(HOLDING_LINES.code.uz);

    const r = await taps(before.data[0]!);
    const client = await clientOf();
    expect(r.toast).toContain(client!.clientCode);
    expect(await leadKind()).toBe('won');
    expect(client).toMatchObject({ salesManagerId: s.ids.seat, active: true });
    expect(await db.select().from(deals).where(eq(deals.clientId, client!.id))).toHaveLength(1);

    const had = s.sent.length;
    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    const turn = texts().slice(had);
    expect(turn).toHaveLength(3);
    expect(turn[0]).toContain(`Sizning kodingiz: ${client!.clientCode}.`);
    expect(turn[1]).toBe(YIWU);
    expect(turn[2]).toContain('t.me/gsr_story_bot');
    const after = await card();
    expect(after.text).toContain(`✅ Kod ochildi: ${client!.clientCode}`);
    // A code already open is taken back from its own card (stage 5), and nothing opens it again.
    expect(after.data.map((d) => d.slice(0, 6))).toEqual(['aq:kt:', 'aq:kw:']);

    // The card on an old phone screen, pressed again: nothing opens and nothing is written twice.
    await taps(before.data[0]!, s.ids.deputy);
    await s.passes(plus(s.now, 5 * MIN));
    expect((await clientOf())!.id).toBe(client!.id);
    expect(texts().slice(had)).toHaveLength(3);
  }, 240_000);

  it('a phone that already has a client: his code is offered first, and «yangi kod» only over the list he saw', async () => {
    const phone = freshPhone();
    const [old] = await db
      .insert(clients)
      .values({ clientCode: `OD${String(Date.now()).slice(-7)}`, name: 'Eski Mijoz', phones: [phone] })
      .returning();
    extraClients.push(old!.id);
    const { act } = await decides({ phone });
    const c = await card();
    expect(c.text).toContain(`⚠️ Bu raqamda mijoz bor: ${old!.clientCode} — Eski Mijoz`);
    expect(c.data[0]).toMatch(new RegExp(`^ag:w:${act!.id}:`));
    expect(c.data[1]).toMatch(new RegExp(`^ag:o:${act!.id}:[0-9a-f]{8}$`));

    // The plain button of a card drawn before he existed, and a list that has changed since: asked again, nothing opened.
    for (const data of [`ag:o:${act!.id}`, `ag:o:${act!.id}:00000000`]) {
      expect((await taps(data)).toast).toContain('Bu raqamda mijoz bor');
      expect(await leadKind()).toBe('open');
    }
    const had = s.sent.length;
    expect((await taps(c.data[0]!)).toast).toContain(old!.clientCode);
    expect((await lead()).clientId).toBe(old!.id);
    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    expect(texts().slice(had)[0]).toContain(old!.clientCode);
    expect((await card()).text).toContain(`✅ ${old!.clientCode} ga biriktirildi`);
    // He is the test's to delete, not the story's to put away.
    await db.delete(deals).where(eq(deals.clientId, old!.id));
    await db.update(leads).set({ clientId: null }).where(eq(leads.id, s.ids.lead));
  }, 240_000);

  it('«✖ Yo‘q»: the lead stays, the customer reads nothing of it, and his next «ha» is no second card', async () => {
    const { act } = await decides();
    expect((await taps(`ag:q:${act!.id}`)).toast).toContain('ochilmadi');
    expect(await leadKind()).toBe('open');
    await s.customer(plus(s.now, 2 * MIN), `Ha, Yiwudan jo‘nataman deyapman ${s.tag}`, s.model([[openCode('#3', '#3')], [openCode('#2', '#2')], [compose(`Tushunarli ${s.tag}.`)]]));
    expect(await db.select().from(agentActs).where(eq(agentActs.managerUserId, s.ids.seat))).toHaveLength(1);
    expect(texts().join('\n')).not.toMatch(/kodingiz:|义乌/);
  }, 240_000);

  it('a hidden number: the code opens with no phone, and no bot link goes — it could not open for him', async () => {
    const { act } = await decides({ phone: null });
    expect((await card()).text).toContain('📵 raqam yashirin');
    await taps(`ag:o:${act!.id}`);
    expect((await clientOf())!.phones).toEqual([]);
    const had = s.sent.length;
    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    expect(texts().slice(had)).toHaveLength(2);
    expect(texts().join('\n')).not.toContain('t.me/');
  }, 240_000);

  it('a reply already on its way to the lead when the code is opened still goes (K25)', async () => {
    const { act } = await decides();
    expect(texts()).toHaveLength(0);
    await taps(`ag:o:${act!.id}`, s.ids.boss, plus(s.now, SEC));
    expect(await leadKind()).toBe('won');
    await s.passes(plus(s.now, 8 * MIN), { dense: 10 });
    expect(texts().filter((t) => t.includes('Ajoyib, rahmat'))).toHaveLength(1);
    expect(texts().filter((t) => t.includes('Sizning kodingiz'))).toHaveLength(1);
    expect(texts()).toContain(YIWU);
  }, 240_000);

  it('the pair press at once: one client, one deal, one turn', async () => {
    const { act } = await decides();
    await s.passes(plus(s.now, 5 * MIN));
    await Promise.all([s.ids.boss, s.ids.deputy].map((by) => agentPress(by, 'o' as never, act!.id, undefined)));
    await s.restamp(s.now);
    const client = await clientOf();
    expect(await db.select().from(deals).where(eq(deals.clientId, client!.id))).toHaveLength(1);
    await s.passes(plus(s.now, 8 * MIN), { dense: 10 });
    expect(texts().filter((t) => t.includes('Sizning kodingiz'))).toHaveLength(1);
  }, 240_000);

  it('a press whose process died after the code opened is found by its own deal, never «failed»', async () => {
    const { act } = await decides();
    await taps(`ag:o:${act!.id}`);
    const client = await clientOf();
    const [deal] = await db.select({ id: deals.id }).from(deals).where(eq(deals.clientId, client!.id));
    // The act's own row as the deploy left it: pressed, not settled.
    await db.update(agentActs).set({ status: 'approved', result: null, doneAt: null, decidedAt: s.now }).where(eq(agentActs.id, act!.id));
    await settleLostActs(plus(s.now, ACT_LOST_MS + MIN));
    const [row] = await db.select().from(agentActs).where(eq(agentActs.id, act!.id));
    expect(row).toMatchObject({ status: 'done', result: { clientCode: client!.clientCode, dealId: deal!.id } });
  }, 240_000);

  it('the deputy may press; a colleague who is neither of the pair may not', async () => {
    const { act } = await decides();
    const [stranger] = await db
      .insert(users)
      .values({ phone: freshPhone(), fullName: 'Begona Xodim', passwordHash: 'x' })
      .returning({ id: users.id });
    expect((await taps(`ag:o:${act!.id}`, stranger!.id)).toast).toContain('⛔');
    expect(await leadKind()).toBe('open');
    await db.update(users).set({ active: false }).where(eq(users.id, stranger!.id));
    await taps(`ag:o:${act!.id}`, s.ids.deputy);
    expect(await leadKind()).toBe('won');
  }, 240_000);
});

describe('what never goes', () => {
  it('Kashgar, a city with no warehouse of ours and no city at all are questions to the customer, never a card', async () => {
    for (const [line, why] of [
      [`Qashqardan jo‘nataman ${s.tag}`, 'kashgar'],
      [`Pekindan jo‘nataman ${s.tag}`, 'city'],
      [`Bo‘ldi, sizlar orqali jo‘nataman ${s.tag}`, 'city'],
    ] as const) {
      const { act } = await decides({ line });
      // The model was told WHY, so its next words are the question.
      expect(s.request(), line).toContain(JSON.stringify(OPEN_CODE_REFUSED[why]!).slice(1, -1));
      expect(act, line).toBeUndefined();
      expect((await card()).text, line).toBe('');
    }
  }, 240_000);

  it('an address edited after the card: the tap refuses, and nothing is opened on a stale warehouse', async () => {
    const { act } = await decides();
    await db.update(kbFacts).set({ retiredAt: new Date() }).where(eq(kbFacts.id, factIds.yiwu));
    expect((await taps(`ag:o:${act!.id}`)).toast).toContain('manzili');
    expect(await leadKind()).toBe('open');
  }, 240_000);

  it('an address edited while the messages are on their way is not sent; the pair are told and one press sends the new one', async () => {
    const { act } = await decides();
    await s.passes(T('10:05'));
    await taps(`ag:o:${act!.id}`);
    const had = s.sent.length;
    const fresh = `${YIWU}\nYangi eshik 2`;
    await db.update(kbFacts).set({ answer: fresh }).where(eq(kbFacts.id, factIds.yiwu));
    await s.passes(plus(s.now, 8 * MIN), { dense: 10 });
    expect(texts().slice(had).join('\n')).toContain('Sizning kodingiz');
    expect(texts()).not.toContain(YIWU);
    const alarm = await card();
    expect(alarm.text).toContain('xabar mijozga yetmadi');
    expect(alarm.data).toEqual([`ag:d:${act!.id}`]);
    await taps(alarm.data[0]!);
    await s.passes(plus(s.now, 8 * MIN), { dense: 10 });
    expect(texts()).toContain(fresh);
    // The code itself had reached him: said once.
    expect(texts().filter((t) => t.includes('Sizning kodingiz'))).toHaveLength(1);
  }, 240_000);

  it('the flight: the code goes, the address is his to write', async () => {
    const { act } = await decides({ line: `Yiwudan aviada jo‘nataman, bo‘ldi ${s.tag}` });
    expect((await card()).text).toContain('✈️ Avia — manzil yuborilmaydi');
    await taps(`ag:o:${act!.id}`);
    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    expect(texts().join('\n')).toContain('Sizning kodingiz');
    expect(texts().join('\n')).not.toContain('义乌');
  }, 240_000);

  it('«Faqat odam»: the tool is not offered and a call of it opens nothing', async () => {
    await choose('odam');
    try {
      const { act } = await decides();
      expect(act).toBeUndefined();
      expect(s.seen[0]!.tools!.map((t) => t.name)).not.toContain('open_code');
    } finally {
      await choose('sorab');
    }
  }, 120_000);
});

/** The register's row, and the press on its buttons as the bot makes it. */
const opened = async () => (await db.select().from(agentCodeOpens).where(eq(agentCodeOpens.clientId, (await clientOf())!.id)))[0]!;
const kt = async (op: 'kt' | 'kw' | 'kr' | 'ky' | 'kn', id: string, by = s.ids.boss) => {
  const at = plus(s.now, 30 * SEC);
  await s.passes(at);
  const out = await inboxPress(by, op, id, undefined, at);
  await s.restamp(at);
  return out;
};
const dealKind = async (clientId: string) =>
  (await db.select({ kind: dealStages.kind, reason: deals.lostReason }).from(deals).innerJoin(dealStages, eq(dealStages.id, deals.stageId)).where(eq(deals.clientId, clientId)))[0]!;

describe('«✖ Bekor qilish» — a code opened by mistake (stage 5 P2)', () => {
  it('before it left: the customer never reads the code; the card, the deal and the chat are taken back', async () => {
    const { act } = await decides();
    await s.passes(T('10:05'));
    await taps(`ag:o:${act!.id}`);
    const client = (await clientOf())!;
    const row = await opened();
    expect(row).toMatchObject({ openedBy: 'tap', clientCode: client.clientCode, leadId: s.ids.lead });
    // Only his own people: the button on a forwarded card is no key.
    const [stranger] = await db.insert(users).values({ phone: freshPhone(), fullName: 'Begona Xodim', passwordHash: 'x' }).returning({ id: users.id });
    expect((await inboxPress(stranger!.id, 'kt', row.id, undefined, s.now)).toast).toContain('⛔');
    await db.update(users).set({ active: false }).where(eq(users.id, stranger!.id));

    const had = s.sent.length;
    const r = await inboxPress(s.ids.boss, 'kt', row.id, undefined, s.now);
    await s.restamp(s.now);
    expect(r.toast).toBe(`↩️ ${client.clientCode} bekor qilindi`);
    await s.passes(plus(s.now, 8 * MIN), { dense: 10 });
    expect(texts().slice(had).join('\n')).not.toContain(client.clientCode);

    const [after] = await db.select().from(clients).where(eq(clients.id, client.id));
    expect(after).toMatchObject({ active: false, clientCode: client.clientCode });
    expect(await leadKind()).toBe('lost');
    const deal = await dealKind(client.id);
    expect(deal.kind).toBe('lost');
    expect(deal.reason).toBeTruthy();
    // The chat is a stranger's again: no code, no cargo, no card of his.
    const who = await chatIdentity(s.ids.seat, s.peer);
    expect(who).toMatchObject({ clientId: null, codes: [], cargoAllowed: false });
    expect((await kt('kw', row.id)).toast).toContain('allaqachon');
    // A line stored late still names the dead card (a listener holding yesterday's rule in memory): it serves nobody.
    await db.update(tgMessages).set({ clientId: client.id }).where(and(eq(tgMessages.managerUserId, s.ids.seat), eq(tgMessages.peerId, s.peer)));
    expect(await chatIdentity(s.ids.seat, s.peer)).toMatchObject({ clientId: null, codes: [], cargoAllowed: false });
  }, 240_000);

  it('after it left: one line says not to use it, and two presses at once write it once', async () => {
    const { act } = await decides();
    await s.passes(T('10:05'));
    await taps(`ag:o:${act!.id}`);
    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    const client = (await clientOf())!;
    expect(texts().join('\n')).toContain(client.clientCode);
    const row = await opened();
    const had = s.sent.length;
    const both = await Promise.all([inboxPress(s.ids.boss, 'kt', row.id, undefined, s.now), inboxPress(s.ids.deputy, 'kt', row.id, undefined, s.now)]);
    expect(both.filter((b) => b.toast.startsWith('↩️'))).toHaveLength(1);
    await s.restamp(s.now);
    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    expect(texts().slice(had)).toEqual([cancelLine(client.clientCode, 'uz')]);
    // The record tells the next run that the code he may repeat is dead.
    expect(await openedCodeOf(s.ids.seat, s.peer)).toMatchObject({ code: client.clientCode, message: 'cancelled' });
    // …and nothing resends it.
    expect((await taps(`ag:d:${act!.id}`)).toast).not.toContain('✅');
  }, 240_000);

  it('after a move to the reserve number the pair still cancels it, and the number the AI left writes to nobody', async () => {
    const { act } = await decides();
    await s.passes(T('10:05'));
    await taps(`ag:o:${act!.id}`);
    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    const row = await opened();
    const had = s.sent.length;
    const [fresh] = await db
      .insert(users)
      .values({ phone: `+99877${String(randomInt(1_000_000, 10_000_000))}`, fullName: `Zaxira raqam ${s.tag}`, passwordHash: 'x' })
      .returning({ id: users.id });
    const speaksFrom = async (id: string) => {
      await db.execute(sql`UPDATE settings SET value = to_jsonb(${id}::text) WHERE key = ${AGENT_SEAT_KEY}`);
      await db.execute(sql`UPDATE agent_config SET owner_user_id = ${id}::uuid WHERE id = 1`);
    };
    await db.execute(sql`INSERT INTO agent_accounts (manager_user_id, role, retired_at) VALUES (${s.ids.seat}::uuid, 'retired', now())`);
    await db.insert(tgChatRules).values({ managerUserId: fresh!.id, peerId: s.peer, decision: 'include', clientId: row.clientId });
    await speaksFrom(fresh!.id);
    try {
      const out = await inboxPress(s.ids.boss, 'kt', row.id, undefined, s.now);
      expect(out.toast).toContain('↩️');
      const [closed] = await db.select().from(agentCodeOpens).where(eq(agentCodeOpens.id, row.id));
      expect({ by: closed!.cancelledBy, told: closed!.cancelTold }).toEqual({ by: s.ids.boss, told: false });
      const told = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.userId, s.ids.boss), sql`${notifications.payload}->>'text' LIKE ${`%${row.clientCode} bekor qilindi%o‘zingiz yozib qo‘ying%`}`));
      expect(told).toHaveLength(1);
      // The same person's chat with the new number no longer names the retired client either.
      expect(await db.select().from(tgChatRules).where(eq(tgChatRules.managerUserId, fresh!.id))).toEqual([]);
    } finally {
      await speaksFrom(s.ids.seat);
      await db.execute(sql`DELETE FROM agent_accounts WHERE manager_user_id = ${s.ids.seat}::uuid`);
      await db.delete(tgChatRules).where(eq(tgChatRules.managerUserId, fresh!.id));
      await db.update(users).set({ active: false }).where(eq(users.id, fresh!.id));
    }
    expect(texts().slice(had)).toEqual([]);
  }, 240_000);

  it('a code with business on it is not cancelled', async () => {
    const { act } = await decides();
    await taps(`ag:o:${act!.id}`);
    const client = (await clientOf())!;
    const row = await opened();
    const [charge] = await db
      .insert(clientTransactions)
      .values({ clientId: client.id, type: 'charge', amount: '10', currency: 'USD', rateToUsd: '1', amountUsd: '10', txDate: '1688-03-01', createdBy: s.ids.boss })
      .returning({ id: clientTransactions.id });
    try {
      expect((await kt('kt', row.id)).toast).toContain('to‘lov');
      expect((await opened()).cancelledAt).toBeNull();
      expect(await leadKind()).toBe('won');
      expect((await clientOf())!.active).toBe(true);
    } finally {
      await db.delete(clientTransactions).where(eq(clientTransactions.id, charge!.id));
    }
  }, 240_000);

  it('a person’s own switched-off client is no business of this rule', async () => {
    const { act } = await decides();
    await taps(`ag:o:${act!.id}`);
    const client = (await clientOf())!;
    await db.update(clients).set({ active: false }).where(eq(clients.id, client.id));
    expect((await chatIdentity(s.ids.seat, s.peer)).clientId).toBe(client.id);
  }, 240_000);
});

describe('a code that opened: the cargo it promises, and the one that never comes (stage 5 P3, P6)', () => {
  const awaited = async (clientId: string) => db.select().from(expectedArrivals).where(eq(expectedArrivals.clientId, clientId));
  // One database for every file, and another file leaves an active «… Yiwu» behind: two warehouses of a place are nobody's.
  let others: string[] = [];
  beforeAll(async () => {
    const rows = await db
      .update(warehousesTable)
      .set({ active: false })
      .where(and(eq(warehousesTable.active, true), eq(warehousesTable.country, 'CN'), sql`${warehousesTable.name} ~* 'yiwu|ivu|义乌' AND ${warehousesTable.code} <> 'YW'`))
      .returning({ id: warehousesTable.id });
    others = rows.map((r) => r.id);
  });
  afterAll(async () => {
    if (others.length > 0) await db.update(warehousesTable).set({ active: true }).where(inArray(warehousesTable.id, others));
  });

  it('the warehouse he named waits for his cargo with his own figures, and a cancel takes the promise back', async () => {
    const { act } = await decides({ line: `Bo‘ldi, 12 kub 2400 kg yukimni Yiwudan sizlar orqali jo‘nataman ${s.tag}` });
    await taps(`ag:o:${act!.id}`);
    const client = (await clientOf())!;
    const rows = await awaited(client.id);
    expect(rows).toHaveLength(1);
    const [yiwu] = await db.select({ code: warehousesTable.code }).from(warehousesTable).where(eq(warehousesTable.id, rows[0]!.warehouseId));
    expect(yiwu!.code).toBe('YW');
    expect({ kg: Number(rows[0]!.weightKg), m3: Number(rows[0]!.volumeM3), note: rows[0]!.note, by: rows[0]!.createdBy, status: rows[0]!.status }).toEqual({
      kg: 2400,
      m3: 12,
      note: 'AI: mijoz aytgani',
      by: s.ids.seat,
      status: 'waiting',
    });
    const row = await opened();
    expect(row.expectedArrivalId).toBe(rows[0]!.id);
    expect((await card()).text).toContain('Kutilayotgan yuk');
    expect((await kt('kw', row.id)).toast).toContain('↩️');
    expect((await awaited(client.id))[0]!.status).toBe('cancelled');
  }, 240_000);

  it('the flight promises no warehouse anything', async () => {
    const { act } = await decides({ line: `Bo‘ldi, avia orqali 40 kg yuk jo‘nataman ${s.tag}` });
    expect(act).toBeTruthy();
    await taps(`ag:o:${act!.id}`);
    expect(await awaited((await clientOf())!.id)).toHaveLength(0);
  }, 240_000);

  it('60 days without cargo: asked once, «Tursin» keeps it, «Yopish» closes it and writes the customer nothing', async () => {
    const { act } = await decides();
    await taps(`ag:o:${act!.id}`);
    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    const row = await opened();
    const day = (n: number) => new Date(row.openedAt.getTime() + n * 86_400_000);
    const mine = async () => (await db.select().from(agentCodeOpens).where(eq(agentCodeOpens.id, row.id)))[0]!;
    await sweepIdleCodes(day(59));
    expect((await mine()).idleAskedAt).toBeNull();

    // Business on the code: never offered, whatever its age.
    const [charge] = await db
      .insert(clientTransactions)
      .values({ clientId: row.clientId, type: 'charge', amount: '10', currency: 'USD', rateToUsd: '1', amountUsd: '10', txDate: '1688-03-02', createdBy: s.ids.boss })
      .returning({ id: clientTransactions.id });
    await sweepIdleCodes(day(61));
    expect((await mine()).idleAskedAt).toBeNull();
    await db.delete(clientTransactions).where(eq(clientTransactions.id, charge!.id));

    await sweepIdleCodes(day(61));
    expect((await mine()).idleAskedAt).not.toBeNull();
    const c = await card();
    expect(c.text).toContain(`🕸 ${row.clientCode}`);
    expect(c.text).toContain('61 kundan beri');
    expect(c.data).toEqual([`aq:ky:${row.id}`, `aq:kn:${row.id}`]);
    const cards = async () => (await db.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.userId, s.ids.boss), sql`${notifications.payload}->>'text' LIKE ${`%🕸 ${row.clientCode}%`}`))).length;
    const before = await cards();
    await sweepIdleCodes(day(62));
    expect(await cards()).toBe(before);

    const had = s.sent.length;
    expect((await kt('kn', row.id)).toast).toContain('turadi');
    expect((await mine()).cancelledAt).toBeNull();
    expect((await kt('ky', row.id)).toast).toContain('yopildi');
    expect(await mine()).toMatchObject({ cancelReason: 'idle', cancelTold: false });
    await s.passes(plus(s.now, 5 * MIN), { dense: 5 });
    expect(s.sent.length).toBe(had);
  }, 240_000);

  it('a prixod confirmed while the cancel is on its way wins: the code stays', async () => {
    const { act } = await decides();
    await taps(`ag:o:${act!.id}`);
    const row = await opened();
    const [yw] = await db.select({ id: warehousesTable.id }).from(warehousesTable).where(eq(warehousesTable.code, 'YW'));
    let receiptId = '';
    let press: ReturnType<typeof kt> | undefined;
    try {
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT 1 FROM clients WHERE id = ${row.clientId}::uuid FOR SHARE`);
        press = kt('kt', row.id);
        await vi.waitFor(
          async () => {
            const [w] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM clients%FOR UPDATE%'`);
            expect(w!.n).toBeGreaterThan(0);
          },
          { timeout: 20_000, interval: 50 },
        );
        const [receipt] = await tx
          .insert(receipts)
          .values({ clientId: row.clientId, warehouseId: yw!.id, status: 'confirmed', receivedAt: new Date(), receivedBy: s.ids.boss, createdBy: s.ids.boss } as never)
          .returning({ id: receipts.id });
        receiptId = receipt!.id;
      });
      expect((await press!).toast).toContain('yuk yoki to‘lov');
      expect((await opened()).cancelledAt).toBeNull();
      expect((await clientOf())!.active).toBe(true);
    } finally {
      await press?.catch(() => undefined);
      if (receiptId) await db.delete(receipts).where(eq(receipts.id, receiptId));
    }
  }, 240_000);

  it('a prixod on the code: neither cancelled nor offered', async () => {
    const { act } = await decides();
    await taps(`ag:o:${act!.id}`);
    const row = await opened();
    const [yw] = await db.select({ id: warehousesTable.id }).from(warehousesTable).where(eq(warehousesTable.code, 'YW'));
    const [receipt] = await db
      .insert(receipts)
      .values({ clientId: row.clientId, warehouseId: yw!.id, status: 'confirmed', receivedAt: new Date(), receivedBy: s.ids.boss, createdBy: s.ids.boss } as never)
      .returning({ id: receipts.id });
    try {
      expect((await kt('kt', row.id)).toast).toContain('yuk yoki to‘lov');
      await sweepIdleCodes(new Date(row.openedAt.getTime() + 90 * 86_400_000));
      expect((await opened()).idleAskedAt).toBeNull();
      await db.update(receipts).set({ status: 'voided' }).where(eq(receipts.id, receipt!.id));
      expect((await kt('kw', row.id)).toast).toContain('↩️');
    } finally {
      await db.delete(receipts).where(eq(receipts.id, receipt!.id));
    }
  }, 240_000);
});
