import 'dotenv/config';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A complaint through its whole life (stage 3a P5, his 26 ⭐), played on the real run, press, pump and minute sweep: the
 * customer is told once, both of the pair get the card and are called again in working hours, the machine quotes nothing
 * meanwhile, 🙋 and the week leave it open, and the pair alone close it. Under `agent_routing = 'pair'` — stage 1b.
 */
const queue = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown) => {
    queue.jobs.push({ name, data });
    return null;
  }),
}));

import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentConversations, agentDrafts, agentTakeovers, notifications, users } from '@/modules/platform/db/schema';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { autoFactsFor } from '@/modules/wms/agent/auto-send';
import { agentCardFor, agentPress, agentText } from '@/modules/wms/agent/bot-door';
import { inboxPress } from '@/modules/wms/agent/inbox-door';
import { agentStory, ask, compose, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'SH');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const SORRY = 'Noqulaylik uchun uzr so‘raymiz. Murojaatingizni rahbarimizga yetkazdim.';

beforeAll(() => s.setup(), 60_000);
afterEach(() => s.end());
afterAll(() => s.teardown(), 60_000);

const says = (text: string, extra: Record<string, unknown> = {}) => s.model([[compose(`${text} ${s.tag}.`, extra)]]);
const texts = () => s.sent.map((m) => m.body);
interface CardPayload {
  text: string;
  complaint?: boolean;
  live?: boolean;
  tg: { chatId: number; messageId: number };
}
/** Every copy of the case's card a person was sent, oldest first. */
const cards = (userId: string, caseId: string) =>
  db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentCase'), sql`${notifications.payload}->>'caseId' = ${caseId}`))
    .orderBy(notifications.createdAt, notifications.id)
    .then((rows) => rows.map((r) => r.payload as unknown as CardPayload));
const complaints = async () => (await s.cases()).filter((c) => c.kind === 'complaint');

/** At 10:00 the customer complains; the model writes a reply of its own that must not matter. */
async function complains(routing: 'pair' | 'topics' = 'topics', at = T('10:00')) {
  await s.begin(at, { routing });
  const r = await s.customer(at, `Yukim ikki haftadan beri yo‘q, shikoyat qilmoqchiman ${s.tag}!`, says('Tushunaman, tekshiramiz', { category: 'complaint' }));
  return { r, c: (await complaints())[0] };
}

describe('told, carded, called', () => {
  it('the sentence goes once, both of the pair have the card, and it rings every half hour of the working day', async () => {
    const { c } = await complains();
    expect(c).toMatchObject({ kind: 'complaint', status: 'open' });
    await s.passes(T('10:05'));
    expect(texts()).toEqual([SORRY]);
    for (const id of [s.ids.boss, s.ids.deputy]) {
      const got = await cards(id, c!.id);
      expect(got).toHaveLength(1);
      expect(got[0]!.text).toContain('⚠️ Shikoyat');
      // The card quotes HIM, never the model's word for it.
      expect(got[0]!.text).toContain('shikoyat qilmoqchiman');
      expect(JSON.stringify(buttonsFor('AgentCase', got[0] as never))).toContain(`aq:cx:${c!.id}`);
    }

    // He goes on complaining: the same case, no second sentence.
    await s.customer(T('10:12'), `Menejeringizni chaqiring, shikoyatim bor ${s.tag}!`, says('Hozir', { category: 'complaint' }));
    await s.passes(T('10:20'));
    expect(await complaints()).toHaveLength(1);
    expect(texts()).toEqual([SORRY]);

    // Half an hour after the first card, and again after the second.
    await s.passes(T('10:29'), { dense: 9 });
    expect(await cards(s.ids.boss, c!.id)).toHaveLength(1);
    await s.passes(T('10:35'), { dense: 6 });
    expect(await cards(s.ids.boss, c!.id)).toHaveLength(2);
    expect(await cards(s.ids.deputy, c!.id)).toHaveLength(2);
    expect((await cards(s.ids.boss, c!.id))[1]!.text).toContain('Hali yopilmagan');
    await s.passes(T('11:05'), { dense: 1, coarse: 3 });
    expect(await cards(s.ids.boss, c!.id)).toHaveLength(3);
  }, 240_000);

  it('nobody is called at night, and the night’s hours count for nothing', async () => {
    const { c } = await complains('topics', T('18:45'));
    await s.passes(T('08:00', 1), { dense: 20, coarse: 15 });
    const evening = (await cards(s.ids.boss, c!.id)).length;
    // Fifteen working minutes were left of the evening: half an hour of work has not passed.
    expect(evening).toBe(1);
    // The day opens at nine: the other fifteen, and it rings.
    await s.passes(T('09:10', 1), { dense: 1, coarse: 5 });
    expect(await cards(s.ids.boss, c!.id)).toHaveLength(1);
    await s.passes(T('09:25', 1), { dense: 15 });
    expect(await cards(s.ids.boss, c!.id)).toHaveLength(2);
  }, 240_000);

  it('an interval made shorter at night still waits for the morning', async () => {
    const { c } = await complains('topics', T('18:30'));
    await s.putSetting('agent_complaint_remind_minutes', 60);
    await s.passes(T('20:00'), { dense: 1, coarse: 10 });
    // Half an hour of work has gone since the card: due by the new setting, and nobody is called at eight.
    await s.putSetting('agent_complaint_remind_minutes', 10);
    await s.passes(T('08:50', 1), { dense: 20, coarse: 30 });
    expect(await cards(s.ids.boss, c!.id)).toHaveLength(1);
    await s.passes(T('09:05', 1), { dense: 15 });
    expect(await cards(s.ids.boss, c!.id)).toHaveLength(2);
  }, 240_000);

  it('0 minutes = never called again; the card stands', async () => {
    const { c } = await complains();
    await s.putSetting('agent_complaint_remind_minutes', 0);
    await s.passes(T('12:00'), { dense: 3, coarse: 10 });
    expect(await cards(s.ids.boss, c!.id)).toHaveLength(1);
    expect((await complaints())[0]!.status).toBe('open');
  }, 240_000);
});

describe('while it stands', () => {
  it('talk goes, a price waits for a person — and once closed the machine quotes again', async () => {
    const { c } = await complains();
    await s.passes(T('10:05'));
    const talk = await s.customer(T('10:06'), `Ombor qayerda ${s.tag}?`, says('Ombor Toshkentda'));
    expect(talk.out).toMatchObject({ outcome: 'draft' });
    await s.passes(T('10:09'));
    expect(texts()).toEqual([SORRY, `Ombor Toshkentda ${s.tag}.`]);

    // The tool's figure, said as the tool priced it — a reply the machine sends by itself on any other day.
    const price = () =>
      s.model((_n, req) => {
        const last = JSON.stringify(req.messages.at(-1), (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
        if (!last.includes('tool_result')) return [{ name: 'yolkira_estimate', input: { weight_ref: 'w1', volume_ref: 'v1' } }];
        const usd = /(\d[\d\s,]*) ?\$/.exec(last)?.[1]?.trim() ?? '0';
        return [compose(`5 kub, 1000 kg yukingiz uchun Toshkentgacha yo‘lkira taxminan ${usd} $ bo‘ladi. Boj va QQS alohida.`, { category: 'price' })];
      });
    const held = await s.customer(T('10:10'), `Yiwudan Toshkentga 5 kub 1000 kg kiyim bor, yo‘lkira qancha bo‘ladi?`, price());
    expect(held.out).toMatchObject({ outcome: 'draft' });
    await s.passes(T('10:20'));
    // Not sent and not on its way: his card, with a person's ✅ on it.
    expect(texts().filter((t) => t.includes('$'))).toEqual([]);

    const done = await s.does(T('10:21'), () => inboxPress(s.ids.deputy, 'cx', c!.id));
    expect(done.toast).toContain('Shikoyat yopildi');
    expect((await complaints())[0]!.status).toBe('closed');
    expect((await cards(s.ids.boss, c!.id)).at(-1)!.text).toContain('yopil');
    const free = await s.customer(T('10:40'), `Yiwudan Toshkentga 5 kub 1000 kg kiyim bor, yo‘lkira qancha bo‘ladi, aytmadingiz?`, price());
    expect(free.out).toMatchObject({ outcome: 'draft' });
    await s.passes(T('10:50'));
    expect(texts().filter((t) => t.includes('5 kub, 1000 kg'))).toHaveLength(1);
    // Closed: it is not called again, and the words he wrote before the close open nothing.
    await s.passes(T('12:00'), { dense: 1, coarse: 10 });
    expect((await cards(s.ids.boss, c!.id)).filter((x) => x.text.includes('Hali yopilmagan'))).toHaveLength(0);
    expect(await complaints()).toHaveLength(1);
  }, 300_000);

  it('closed with no word of ours after his: his next ordinary line is answered, and the old words open nothing', async () => {
    const { c } = await complains();
    await s.passes(T('10:05'));
    await s.does(T('10:06'), () => inboxPress(s.ids.boss, 'cx', c!.id));
    // «Rahbarga yetkazdim» answers nothing, so his complaining line still stands in what this reply answers.
    const next = await s.customer(T('10:10'), `Ombor qayerda ${s.tag}?`, says('Ombor Toshkentda'));
    expect(next.out).toMatchObject({ outcome: 'draft' });
    await s.passes(T('10:15'));
    expect(texts()).toEqual([SORRY, `Ombor Toshkentda ${s.tag}.`]);
    expect((await complaints()).map((x) => x.status)).toEqual(['closed']);
  }, 180_000);

  it.each(['Tezroq javob bering', '??', 'Alo'])('«%s» after the sentence is still about the complaint: the machine’s own word for it waits', async (nudge) => {
    await complains();
    await s.passes(T('10:05'));
    await s.customer(T('10:06'), nudge, says('Yukingiz topiladi, xavotir olmang'));
    await s.passes(T('10:15'));
    expect(texts()).toEqual([SORRY]);
  }, 240_000);

  it('the reply to the complaining line itself waits for a person, also when the model called it an ordinary question', async () => {
    await s.begin(T('10:00'), { routing: 'topics' });
    const r = await s.customer(T('10:00'), `Yukim ikki haftadan beri yo‘q, shikoyat qilmoqchiman ${s.tag}!`, says('Hammasi joyida'));
    expect(r.out).toMatchObject({ outcome: 'draft' });
    await s.passes(T('10:20'));
    expect(texts()).toEqual([SORRY]);
    // Judged again now that he HAS the sentence — a press, a redraft: it answered him, it did not settle anything.
    const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.peerId, s.peer)).orderBy(desc(agentDrafts.createdAt)).limit(1);
    expect(await s.does(T('10:21'), () => autoFactsFor(d!, { at: T('10:21'), now: T('10:21') }))).toMatchObject({ complaint: true });
  }, 180_000);

  it('a question the model asks about it is the complaint, never a colleague’s', async () => {
    await s.begin(T('10:00'), { routing: 'topics' });
    await s.customer(T('10:00'), `Yukim yo‘qolgan, shikoyat qilaman ${s.tag}!`, s.model([[ask('Mijozning yuki yo‘qolgan, shikoyat qilyapti — nima deymiz?')], [silent()]]));
    await s.passes(T('10:05'));
    const all = await s.cases();
    expect(all.map((c) => c.kind)).toEqual(['complaint']);
    expect(texts()).toEqual([SORRY]);
  }, 180_000);

  it('🙋 does not close it; a colleague’s newer 🙋 is the one that counts, and the first one’s buttons give nothing away', async () => {
    const { c } = await complains();
    await s.passes(T('10:05'));
    await s.does(T('10:06'), () => agentPress(s.ids.boss, 'm', c!.id, undefined));
    expect((await complaints())[0]!.status).toBe('open');
    await s.does(T('10:30'), () => agentPress(s.ids.deputy, 'm', c!.id, undefined));
    const rows = await db.select().from(agentTakeovers).where(eq(agentTakeovers.managerUserId, s.ids.seat)).orderBy(agentTakeovers.takenAt);
    expect(rows.map((x) => [x.takenBy, x.returnedAt])).toEqual([
      [s.ids.boss, null],
      [s.ids.deputy, null],
    ]);
    const until = async () => (await db.select({ u: agentConversations.humanUntil }).from(agentConversations).where(eq(agentConversations.peerId, s.peer)))[0]!.u!.getTime();
    expect(await until()).toBe(rows[1]!.until.getTime());
    for (const op of ['gb', 'ex'] as const) {
      const out = await s.does(T('10:31'), () => inboxPress(s.ids.boss, op, rows[0]!.id));
      expect(out).toMatchObject({ closeButtons: true, toast: expect.stringContaining('Orinbosar') });
    }
    expect(await until()).toBe(rows[1]!.until.getTime());
    // Still called for: taking the chat is not settling it.
    await s.passes(T('11:10'), { dense: 1, coarse: 3 });
    expect((await cards(s.ids.deputy, c!.id)).some((x) => x.text.includes('Hali yopilmagan'))).toBe(true);
  }, 240_000);

  it('a week changes nothing: a question of that age lapses, a complaint stands', async () => {
    const { c } = await complains();
    await s.putSetting('agent_complaint_remind_minutes', 0);
    await s.passes(T('10:00', 9), { dense: 1, coarse: 360 });
    expect((await complaints()).map((x) => [x.id, x.status])).toEqual([[c!.id, 'open']]);
  }, 240_000);
});

describe('closing it', () => {
  it('the pair alone; the decision is a reply to the card, kept for people and never sent', async () => {
    const { c } = await complains();
    await s.passes(T('10:05'));
    const [other] = await db
      .insert(users)
      .values({ phone: `+99890${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, fullName: 'Shikoyatga aloqasiz', passwordHash: 'x' })
      .returning({ id: users.id });
    try {
      expect((await s.does(T('10:06'), () => inboxPress(other!.id, 'cx', c!.id))).toast).toContain('faqat rahbar');
    } finally {
      await db.update(users).set({ active: false }).where(eq(users.id, other!.id));
    }
    expect((await complaints())[0]!.status).toBe('open');

    // ✍️ is no answer to a complaint: no words of his would go to the customer by it.
    const pen = await s.does(T('10:07'), () => agentPress(s.ids.boss, 'i', c!.id, undefined));
    expect(pen.arm).toBeUndefined();

    const [card] = await cards(s.ids.boss, c!.id);
    const door = await agentCardFor(s.ids.boss, BigInt(card!.tg.chatId), card!.tg.messageId);
    const heard = await s.does(T('10:08'), () => agentText(s.ids.boss, door!, 'Yetkazish bepul qilib berildi', 777));
    expect(heard?.text).toContain('Qaror saqlandi');
    expect((await complaints())[0]).toMatchObject({ status: 'closed', answer: 'Yetkazish bepul qilib berildi' });
    expect((await cards(s.ids.deputy, c!.id)).at(-1)!.text).toContain('Yetkazish bepul qilib berildi');
    await s.passes(T('10:20'));
    expect(texts()).toEqual([SORRY]);
    // Closed twice is said, not done.
    expect((await s.does(T('10:21'), () => inboxPress(s.ids.deputy, 'cx', c!.id))).toast).toContain('allaqachon');

    // A NEW complaint after it is a new case, with its own sentence.
    await s.customer(T('10:30'), `Yana shikoyatim bor ${s.tag}!`, says('Hozir', { category: 'complaint' }));
    await s.passes(T('10:35'));
    expect((await complaints()).map((x) => x.status).sort()).toEqual(['closed', 'open']);
    expect(texts()).toEqual([SORRY, SORRY]);
  }, 240_000);
});

it('under «pair» it is stage 1b’s day: no case, no sentence, no call — the reply is a card for ✅', async () => {
  const { r } = await complains('pair');
  expect(r.out).toMatchObject({ outcome: 'draft' });
  await s.passes(T('11:30'), { dense: 5, coarse: 10 });
  expect(await complaints()).toHaveLength(0);
  expect(texts()).toEqual([]);
}, 180_000);

it('«topics» switched back to «pair» while one stands: it is still called for and still closes', async () => {
  const { c } = await complains();
  await s.passes(T('10:05'));
  await s.putSetting('agent_routing', 'pair');
  await s.passes(T('10:36'), { dense: 1, coarse: 3 });
  expect(await cards(s.ids.boss, c!.id)).toHaveLength(2);
  expect((await s.does(T('10:37'), () => inboxPress(s.ids.boss, 'cx', c!.id))).toast).toContain('Shikoyat yopildi');
  expect((await complaints())[0]!.status).toBe('closed');
}, 180_000);
