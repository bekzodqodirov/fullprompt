import 'dotenv/config';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The whole life of 🙋 (stage 3a P5), played on the real run, press, pump and minute sweep: who holds the chat, how it
 * comes back — by a button, by a reply that carries a note, by ten minutes of silence — and what a customer who wrote
 * meanwhile is owed. Under `agent_routing = 'pair'` the same day must be stage 1b's: nobody is asked, no card is sent.
 */
const queue = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown) => {
    queue.jobs.push({ name, data });
    return null;
  }),
}));

import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentConversations, agentTakeovers, notifications, tgOutbox, users } from '@/modules/platform/db/schema';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { agentCardFor, agentPress, agentText } from '@/modules/wms/agent/bot-door';
import { __forgetAgentInboxReady, __pretendAgentInboxBehind } from '@/modules/wms/agent/config';
import { inboxPress } from '@/modules/wms/agent/inbox-door';
import { JOB_AGENT_INBOUND } from '@/modules/wms/agent/queues';
import { chatsHeldByPeople } from '@/modules/wms/agent/takeover';
import { agentStory, ask, compose, plus, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'SO');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const HOUR = 3_600_000;

beforeAll(() => s.setup(), 60_000);
afterEach(() => {
  s.end();
  __forgetAgentInboxReady();
});
afterAll(() => s.teardown(), 60_000);

const says = (text: string, extra: Record<string, unknown> = {}) => s.model([[compose(`${text} ${s.tag}.`, extra)]]);
const texts = () => s.sent.map((m) => m.body);
const ledger = () => db.select().from(agentTakeovers).where(eq(agentTakeovers.managerUserId, s.ids.seat)).orderBy(agentTakeovers.takenAt);
const humanUntil = async () =>
  (await db.select({ u: agentConversations.humanUntil }).from(agentConversations).where(eq(agentConversations.peerId, s.peer)))[0]?.u ?? null;
/** The take-over's cards on a person's phone, oldest first. */
const cards = (userId: string) =>
  db
    .select({ payload: notifications.payload, id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentCase'), sql`${notifications.payload} ? 'takeoverId'`))
    .orderBy(notifications.createdAt, notifications.id)
    .then((rows) => rows.map((r) => ({ id: r.id, ...(r.payload as { text: string; takeoverStage: string; live: boolean; tg: { chatId: number; messageId: number } }) })));
const inboundJobs = () => queue.jobs.filter((j) => j.name === JOB_AGENT_INBOUND);

/** A question asked at 10:00 and its chat taken from the question's card two minutes later. */
async function takenAt1002(routing: 'pair' | 'topics') {
  await s.begin(T('10:00'), { routing });
  await s.customer(T('10:00'), `Deklaratsiyani o‘zim topshirsam bo‘ladimi ${s.tag}?`, s.model([[ask('Mijoz deklaratsiyani o‘zi topshirmoqchi, mumkinmi?')], [silent()]]));
  const [c] = await s.cases();
  const press = await s.does(T('10:02'), () => agentPress(s.ids.boss, 'm', c!.id, undefined));
  expect(press.toast).toContain('24 soat');
  return c!;
}

describe('🙋, then a day later', () => {
  it('nobody answers «AI davom ettirsinmi?»: ten minutes on, the AI answers the customer’s last line itself', async () => {
    const c = await takenAt1002('topics');
    const [row] = await ledger();
    expect(row).toMatchObject({ takenBy: s.ids.boss, caseId: c.id, returnedAt: null, askedAt: null });
    expect(row!.until.getTime() - row!.takenAt.getTime()).toBe(24 * HOUR);
    // The two clocks are one: a button acts only while they agree.
    expect((await humanUntil())!.getTime()).toBe(row!.until.getTime());
    // His card stays in the chat with the way back on it.
    const [mine] = await cards(s.ids.boss);
    expect(mine).toMatchObject({ takeoverStage: 'taken', live: true });
    expect(await cards(s.ids.deputy)).toHaveLength(0);

    await s.byHand(`Assalomu alaykum, men rahbarman ${s.tag}`, T('10:05'));
    // While he holds it nobody asks him anything, and the machine is silent.
    const early = await s.customer(T('16:00'), `Ombor soat nechagacha ishlaydi ${s.tag}?`, says('Soat oltigacha'));
    expect(early.out).toMatchObject({ outcome: 'refused' });
    await s.passes(T('16:30'));
    expect((await cards(s.ids.boss)).map((x) => x.takeoverStage)).toEqual(['taken']);

    // The day after he writes again; at 10:02 the hold is over.
    const late = await s.customer(T('09:50', 1), `Yakshanba ham ochiqmisiz ${s.tag}?`, says('Ha'));
    expect(late.out).toMatchObject({ outcome: 'refused' });
    await s.passes(T('10:01', 1));
    expect(await cards(s.ids.boss)).toHaveLength(1);
    s.inboundModel = says('Yakshanbadan tashqari har kuni ochiqmiz');
    await s.passes(T('10:04', 1));
    const asked = (await cards(s.ids.boss))[1]!;
    expect(asked).toMatchObject({ takeoverStage: 'ask', live: true });
    expect(asked.text).toContain('AI davom ettirsinmi?');
    // One question, to him alone, and the machine waits for his word though `human_until` is behind.
    expect(await cards(s.ids.deputy)).toHaveLength(0);
    expect([...(await chatsHeldByPeople(s.ids.seat, s.now))]).toEqual([String(s.peer)]);
    const before = texts().length;
    await s.passes(T('10:11', 1));
    expect(await cards(s.ids.boss)).toHaveLength(2);
    expect(texts()).toHaveLength(before);

    await s.passes(T('10:20', 1), { dense: 10 });
    expect(texts().slice(before)).toEqual([`Yakshanbadan tashqari har kuni ochiqmiz ${s.tag}.`]);
    const [back] = await ledger();
    expect(back!.returnedAt).not.toBeNull();
    // Nobody gave it back, so nobody's name stands on it.
    expect(back!.returnedBy).toBe(s.ids.seat);
    expect(await humanUntil()).toBeNull();
    expect((await cards(s.ids.boss))[1]).toMatchObject({ live: false, text: expect.stringContaining('AI suhbatni davom ettirdi') });
    expect(await chatsHeldByPeople(s.ids.seat, s.now)).toEqual(new Set());
  }, 240_000);

  it('…and the night’s minutes are not his to answer in: asked in the evening, it goes on in the morning', async () => {
    await s.begin(T('18:58'), { routing: 'topics' });
    const r = await s.customer(T('18:58'), `Salom ${s.tag}`, says('Assalomu alaykum'));
    await s.presses('human', r.draftId!, s.boss, T('18:59'));
    // 24 hours: 18:59 the day after, a minute before the working day ends.
    await s.says(T('18:50', 1), `Bormisiz ${s.tag}?`);
    await s.passes(T('19:00', 1));
    expect((await cards(s.ids.boss)).map((x) => x.takeoverStage)).toEqual(['taken', 'ask']);
    await s.passes(T('21:00', 1));
    expect((await ledger())[0]!.returnedAt).toBeNull();
  }, 240_000);

  it('he writes to the customer instead of pressing: the question is withdrawn and the chat stays his', async () => {
    await takenAt1002('topics');
    await s.says(T('09:50', 1), `Yakshanba ham ochiqmisiz ${s.tag}?`);
    await s.passes(T('10:04', 1));
    expect((await cards(s.ids.boss)).at(-1)).toMatchObject({ takeoverStage: 'ask', live: true });
    await s.byHand(`Yakshanba dam olamiz ${s.tag}`, T('10:08', 1));
    queue.jobs.length = 0;
    await s.passes(T('10:20', 1), { dense: 20 });
    const [row] = await ledger();
    expect(row).toMatchObject({ returnedAt: null, askedAt: null });
    expect((await cards(s.ids.boss)).at(-1)).toMatchObject({ live: false, text: expect.stringContaining('odam yozdi') });
    expect(inboundJobs()).toHaveLength(0);
  }, 240_000);

  it('«🙋 Yana 24 soat» keeps it from the press, once', async () => {
    await takenAt1002('topics');
    await s.says(T('09:50', 1), `Yakshanba ham ochiqmisiz ${s.tag}?`);
    await s.passes(T('10:04', 1));
    const [row] = await ledger();
    const r = await s.does(T('10:06', 1), () => inboxPress(s.ids.boss, 'ex', row!.id));
    expect(r.toast).toContain('yana 24 soat');
    expect((await humanUntil())!.getTime()).toBe(T('10:06', 1).getTime() + 24 * HOUR);
    await s.passes(T('10:30', 1), { dense: 30 });
    expect((await ledger())[0]).toMatchObject({ returnedAt: null, askedAt: null });
    // The same card pressed again answers nothing any more.
    const again = await s.does(T('10:31', 1), () => inboxPress(s.ids.boss, 'ex', row!.id));
    expect(again.closeButtons).toBe(true);
    expect((await humanUntil())!.getTime()).toBe(T('10:06', 1).getTime() + 24 * HOUR);
  }, 240_000);
});

describe('«🤖 AI davom etsin»', () => {
  it('gives the chat back with his note, and the AI answers though he wrote a minute before', async () => {
    await takenAt1002('topics');
    await s.byHand(`Hozir qarayman ${s.tag}`, T('10:20'));
    const line = await s.says(T('10:21'), `Yakshanba ham ochiqmisiz ${s.tag}?`);
    await s.byHand(`Bir daqiqa ${s.tag}`, T('10:22'));
    const last = await s.says(T('10:23'), `Xo‘p, kutaman, yakshanbachi ${s.tag}?`);
    expect(last).toBeGreaterThan(line);
    const [card] = await cards(s.ids.boss);
    s.inboundModel = says('Yakshanbadan tashqari har kuni ochiqmiz');
    // The swipe-reply to his card, through the door the bot asks.
    const door = await agentCardFor(s.ids.boss, BigInt(card!.tg.chatId), card!.tg.messageId);
    expect(door).toMatchObject({ kind: 'agent_case' });
    const heard = await s.does(T('10:24'), () => agentText(s.ids.boss, door!, 'Hujjatini o‘zi topshiradigan bo‘ldi', 501));
    expect(heard?.text).toContain('Izohingiz AI’ga berildi');
    expect((await ledger())[0]).toMatchObject({ returnedBy: s.ids.boss, returnNote: 'Hujjatini o‘zi topshiradigan bo‘ldi' });
    expect(await humanUntil()).toBeNull();
    const before = texts().length;
    await s.passes(T('10:30'));
    // The run was not stopped by his own 10:22 line, and neither was the send step.
    expect(texts().slice(before)).toEqual([`Yakshanbadan tashqari har kuni ochiqmiz ${s.tag}.`]);
    expect(s.request()).toContain('Hujjatini o‘zi topshiradigan bo‘ldi');
    // The note is for the AI: nothing of it was sent.
    expect(texts().join('\n')).not.toContain('topshiradigan');
  }, 180_000);

  it('a line he writes AFTER giving it back is him talking again: the approved reply stops', async () => {
    await takenAt1002('topics');
    await s.says(T('10:20'), `Yakshanba ham ochiqmisiz ${s.tag}?`);
    s.inboundModel = says('Yakshanbadan tashqari har kuni ochiqmiz');
    const [row] = await ledger();
    const out = await s.does(T('10:21'), () => inboxPress(s.ids.boss, 'gb', row!.id));
    expect(out).toMatchObject({ closeButtons: true, reply: expect.stringContaining('oxirgi xabariga hozir javob tayyorlaydi') });
    const before = texts().length;
    await s.byHand(`Yo‘q, o‘zim yozaman ${s.tag}`, plus(T('10:21'), 1_000));
    await s.passes(T('10:40'));
    expect(texts()).toHaveLength(before);
  }, 180_000);

  it('a reply a person queued from the CRM still outranks the machine’s after the return', async () => {
    await takenAt1002('topics');
    await s.says(T('10:20'), `Yakshanba ham ochiqmisiz ${s.tag}?`);
    s.inboundModel = says('Yakshanbadan tashqari har kuni ochiqmiz');
    const [row] = await ledger();
    await s.does(T('10:21'), () => inboxPress(s.ids.boss, 'gb', row!.id));
    const [q] = await db
      .insert(tgOutbox)
      .values({ managerUserId: s.ids.seat, clientId: s.ids.client, peerId: s.peer, body: 'CRM javobi', queuedBy: s.ids.boss, queuedAt: plus(T('10:21'), 1_000) })
      .returning({ id: tgOutbox.id });
    try {
      const before = texts().length;
      await s.passes(T('10:40'));
      expect(texts()).toHaveLength(before);
    } finally {
      await db.delete(tgOutbox).where(eq(tgOutbox.id, q!.id));
    }
  }, 180_000);

  it('nobody but the pair, and nothing twice', async () => {
    await takenAt1002('topics');
    const [row] = await ledger();
    // Any other colleague, whatever he may do elsewhere. (The seat itself IS the holder and may.)
    const [other] = await db
      .insert(users)
      .values({ phone: `+99890${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, fullName: 'Suhbatga aloqasiz', passwordHash: 'x' })
      .returning({ id: users.id });
    try {
      expect((await s.does(T('10:05'), () => inboxPress(other!.id, 'gb', row!.id))).toast).toContain('faqat rahbar');
    } finally {
      await db.update(users).set({ active: false }).where(eq(users.id, other!.id));
    }
    expect(await humanUntil()).not.toBeNull();
    await s.does(T('10:06'), () => inboxPress(s.ids.deputy, 'gb', row!.id));
    expect((await ledger())[0]!.returnedBy).toBe(s.ids.deputy);
    expect((await s.does(T('10:07'), () => inboxPress(s.ids.boss, 'gb', row!.id))).toast).toContain('allaqachon');
    expect(await ledger()).toHaveLength(1);
  }, 120_000);
});

it('a colleague’s newer 🙋 wins: the first one’s old button gives nobody’s chat away', async () => {
  await takenAt1002('topics');
  const [first] = await ledger();
  // The deputy takes it over from a card of his own an hour later: the first take-over was given back meanwhile.
  await s.does(T('10:30'), () => inboxPress(s.ids.boss, 'gb', first!.id));
  const r = await s.customer(T('11:00'), `Menga shikoyat kitobi kerak emas, ombor qayerda ${s.tag}?`, says('Ombor Toshkentda'));
  await s.presses('human', r.draftId!, s.deputy, T('11:01'));
  const rows = await ledger();
  expect(rows.map((x) => x.takenBy)).toEqual([s.ids.boss, s.ids.deputy]);
  const until = await humanUntil();
  for (const op of ['gb', 'ex'] as const) {
    const out = await s.does(T('11:05'), () => inboxPress(s.ids.boss, op, first!.id));
    expect(out).toMatchObject({ toast: expect.stringContaining('Orinbosar'), closeButtons: true });
  }
  expect((await humanUntil())!.getTime()).toBe(until!.getTime());
  expect((await ledger()).at(-1)!.returnedAt).toBeNull();
}, 180_000);

describe('what stage 1b did, still done', () => {
  it('under «pair» nobody is asked and no card is sent; at the 24th hour the chat is simply the AI’s', async () => {
    await takenAt1002('pair');
    // The ledger is written under both: only what it CREATES is the routing's.
    expect(await ledger()).toHaveLength(1);
    expect(await cards(s.ids.boss)).toHaveLength(0);
    expect(await chatsHeldByPeople(s.ids.seat, s.now)).toEqual(new Set());
    const held = await s.customer(T('09:50', 1), `Yakshanba ham ochiqmisiz ${s.tag}?`, says('Ha'));
    expect(held.out).toMatchObject({ outcome: 'refused' });
    await s.passes(T('10:20', 1), { dense: 30 });
    expect(await cards(s.ids.boss)).toHaveLength(0);
    expect((await ledger())[0]).toMatchObject({ askedAt: null, returnedAt: null });
    const next = await s.customer(T('10:30', 1), `Ombor qayerda ${s.tag}?`, says('Ombor Toshkentda'));
    expect(next.out).toMatchObject({ outcome: 'draft' });
    await s.passes(T('10:35', 1));
    expect(texts().at(-1)).toBe(`Ombor Toshkentda ${s.tag}.`);

    // The routing switched on the same day: the AI has been answering here since, so nobody is asked whether it may.
    await s.putSetting('agent_routing', 'topics');
    await s.says(T('11:00', 1), `Rahmat, yana bitta savolim bor ${s.tag}`);
    await s.passes(T('11:20', 1), { dense: 20 });
    expect(await cards(s.ids.boss)).toHaveLength(0);
    expect((await ledger())[0]!.askedAt).toBeNull();
  }, 240_000);

  it('the ask is his own switch too', async () => {
    await takenAt1002('topics');
    await s.putSetting('agent_takeover_ask', false);
    await s.says(T('09:50', 1), `Yakshanba ham ochiqmisiz ${s.tag}?`);
    await s.passes(T('10:20', 1), { dense: 30 });
    expect((await cards(s.ids.boss)).map((x) => x.takeoverStage)).toEqual(['taken']);
    const next = await s.customer(T('10:30', 1), `Ombor qayerda ${s.tag}?`, says('Ombor Toshkentda'));
    expect(next.out).toMatchObject({ outcome: 'draft' });
  }, 240_000);

  it('one migration behind: 🙋 takes the chat as before and leaves no row', async () => {
    __pretendAgentInboxBehind();
    await takenAt1002('topics');
    expect(await humanUntil()).not.toBeNull();
    __forgetAgentInboxReady();
    expect(await ledger()).toHaveLength(0);
  }, 120_000);
});

it('a take-over whose last line is past answering tells the pair instead of writing', async () => {
  await takenAt1002('topics');
  // The line came with the 🙋's own day and nobody answered it; a day and a half later the chat is given back.
  await s.says(T('10:03'), `Yakshanba ham ochiqmisiz ${s.tag}?`);
  const [row] = await ledger();
  const out = await s.does(T('10:10', 1), () => inboxPress(s.ids.boss, 'gb', row!.id));
  expect(out.reply).toContain('eski');
  expect(inboundJobs()).toHaveLength(0);
}, 240_000);

it('what each card offers', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const said = (stage: string, live = true) => JSON.stringify(buttonsFor('AgentCase', { takeoverId: id, takeoverStage: stage, live }) ?? null);
  expect(said('taken')).toContain(`aq:gb:${id}`);
  expect(said('taken')).not.toContain('aq:ex:');
  expect(said('ask')).toContain(`aq:gb:${id}`);
  expect(said('ask')).toContain(`aq:ex:${id}`);
  expect(said('ask', false)).not.toContain('aq:');
});


it('a crowd of old take-overs never stands in front of the chat whose customer waits', async () => {
  await takenAt1002('topics');
  // Sixty chats taken earlier that went quiet, and sixty asked about and then taken AGAIN: neither can be asked or
  // resumed, and either used to fill all fifty places of its step on every minute.
  const at = (h: number) => new Date(T('10:02').getTime() - h * HOUR);
  const row = (n: number, taken: Date, asked: Date | null) => ({
    managerUserId: s.ids.seat,
    peerId: s.peer + BigInt(1000 + n),
    takenBy: s.ids.boss,
    takenAt: taken,
    until: new Date(taken.getTime() + 24 * HOUR),
    askedAt: asked,
  });
  for (let n = 0; n < 60; n += 1) {
    await db.insert(agentTakeovers).values(row(n, at(30), null));
    await db.insert(agentTakeovers).values(row(100 + n, at(60), at(35)));
    await db.insert(agentTakeovers).values(row(100 + n, at(34), null));
  }
  await s.says(T('09:50', 1), `Yakshanba ham ochiqmisiz ${s.tag}?`);
  await s.passes(T('10:04', 1));
  const mine = async () => (await ledger()).find((r) => r.peerId === s.peer)!;
  const asked = await mine();
  expect(asked.askedAt).not.toBeNull();
  // Written last in the table, or an unordered LIMIT answers with it by luck and proves nothing.
  await db.delete(agentTakeovers).where(eq(agentTakeovers.id, asked.id));
  await db.insert(agentTakeovers).values(asked);
  await s.passes(T('10:20', 1), { dense: 20 });
  expect((await mine()).returnedAt).not.toBeNull();
}, 240_000);
