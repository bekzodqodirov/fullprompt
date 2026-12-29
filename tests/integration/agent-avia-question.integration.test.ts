import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * THE FLIGHT'S ADDRESS IS HIS (17 c), and the customer who asked for it is waiting — while everything else in the chat
 * goes on. The question used to be put on EVERY reply written after it, so each waited for a ✅: asked on Monday morning,
 * the customer got one message in thirty-seven hours. And a ✅ on any of those replies, whatever it said, ended the
 * question. Now only a reply that is about the address is held; the question stands until a PERSON has written, and he
 * hears of it by a line on the later card and one message a day — while an answer of his to ANOTHER question reaches the
 * customer over it.
 *
 * Told as whole conversations (`fixtures/agent-story.ts`): what the customer was sent, and what the pair read.
 */
const queue = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown) => {
    queue.jobs.push({ name, data });
    return null;
  }),
}));

import { db } from '@/modules/platform/db/client';
import { standingAviaQuestion } from '@/modules/wms/agent/record';
import type { DraftPolicyJson } from '@/modules/wms/agent/types';
import { agentStory, ask, compose, plus, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'AV');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const SEC = 1000;
const MIN = 60 * SEC;

beforeAll(() => s.setup(), 60_000);
afterEach(() => s.end());
afterAll(() => s.teardown(), 60_000);

/** One talk reply, tagged so no other chat of the day shares its words. */
const says = (text: string, extra: Record<string, unknown> = {}) => s.model([[compose(`${text} ${s.tag}.`, extra)]]);
/** The model puts a question to the pair and has nothing to say meanwhile. */
const asksOnly = (question: string) => s.model([[ask(question)], [silent()]]);

const QUOTE = 'Toshkentgacha avia 30 kg — taxminan $510. Muddat taxminan 3-5 kun. Boj va QQS alohida.';
/** Quoted the flight, the customer asks where to send his cargo: the card that asks the rahbar for the address. */
async function wantsTheAddress(clock = '10:00') {
  await s.begin(T(clock));
  await s.customer(
    T(clock),
    `Guanchjoudan aviada 30 kg kiyim yubormoqchiman, narxi qancha ${s.tag}?`,
    s.model([[{ name: 'avia_estimate', input: { weight_ref: 'w1' } }], [compose(QUOTE, { category: 'price' })]]),
  );
  await s.passes(plus(T(clock), 10 * MIN), { dense: 12 });
  expect(s.sent.map((m) => m.body)).toEqual([QUOTE]);
  const asked = await s.customer(
    plus(T(clock), 12 * MIN),
    `Yaxshi, aviada jo‘nataman. Manzilni bering ${s.tag}`,
    s.model([[{ name: 'avia_address', input: {} }], [compose(`Rahmat, ma’lumotlarni oldik ${s.tag}.`)]]),
  );
  await s.passes(plus(T(clock), 20 * MIN));
  expect((await s.draft(asked.draftId!)).status).toBe('pending');
  return asked.draftId!;
}
const policyOf = async (draftId: string) => (await s.draft(draftId)).policy as Partial<DraftPolicyJson>;
const reminders = async (userId = s.ids.boss) => (await s.noticesOf(userId)).filter((t) => t.startsWith('📍 Avia manzili hali berilmagan'));
const texts = () => s.sent.map((m) => m.body);
const ON_CARD = '📍 Mijoz avia manzilini hali kutyapti: ';

describe('while the address is awaited', () => {
  it('ordinary talk goes by itself; the card carries the question, and the pair hear of it once a day', async () => {
    const asking = await wantsTheAddress();
    expect((await policyOf(asking)).aviaOwed).toBe(true);
    const hours = await s.customer(T('10:45'), `Yakshanba ishlaysizlarmi ${s.tag}?`, says('Yakshanbadan tashqari har kuni ishlaymiz'));
    await s.passes(T('10:50'));
    expect(texts().at(-1)).toContain('Yakshanbadan tashqari');
    const d = await s.draft(hours.draftId!);
    expect(d).toMatchObject({ status: 'approved', needsOwner: false });
    expect((d.policy as Partial<DraftPolicyJson>).forcedQuestion).toBeUndefined();
    expect((d.policy as Partial<DraftPolicyJson>).aviaWaits).toMatchObject({ question: expect.stringContaining('30 kg') });
    expect(await s.cardOf(hours.draftId!)).toContain(`${ON_CARD}Avia: 30 kg`);

    // The card that asked is gone and this one never rang: the pair are told, both of them, and by whom it is answered.
    for (const who of [s.ids.boss, s.ids.deputy]) expect(await reminders(who)).toHaveLength(1);
    const [told] = await reminders();
    expect(told).toContain('So‘ralgan: «Avia: 30 kg');
    expect(told).toContain('Manzilni mijozga o‘zingiz yozing');
    expect(told).not.toContain('Yakshanba');
    expect(s.rings.filter((r) => r.type === 'AgentNotice' && r.text.startsWith('📍') && !r.silent)).toHaveLength(2);

    // Once a day, however much he writes.
    await s.customer(T('11:15'), `Qanday hujjat kerak bo‘ladi ${s.tag}?`, says('Invoys va qadoq ro‘yxati bo‘lsa yaxshi'));
    await s.passes(T('11:20'));
    expect(texts().at(-1)).toContain('Invoys');
    expect(await reminders()).toHaveLength(1);
    await s.customer(T('09:45', 1), `Salom, ombor ochiqmi ${s.tag}?`, says('Ha, bugun ham ishlayapmiz'));
    await s.passes(T('09:50', 1));
    expect(await reminders()).toHaveLength(2);
    // The customer was told «aniqlashtiramiz» once, for the question — never again for the replies written meanwhile.
    expect(texts().filter((t) => /aniqla/i.test(t))).toHaveLength(1);
  }, 240_000);

  it('three days on it is no news: the card still says it, nobody is rung', async () => {
    const asking = await wantsTheAddress();
    // Asked three days ago, by the question's own date. The draft's `created_at` stays: told on a Tuesday the story's day
    // is last Friday, and three days before that is outside the week the question is looked for in (RULE_QUESTION_DAYS).
    await db.execute(sql`
      UPDATE agent_drafts SET policy = jsonb_set(policy, '{waitingSince}', to_jsonb(created_at - interval '73 hours')) WHERE id = ${asking}::uuid`);
    const hours = await s.customer(T('10:45'), `Yakshanba ishlaysizlarmi ${s.tag}?`, says('Yakshanbadan tashqari har kuni ishlaymiz'));
    expect((await policyOf(hours.draftId!)).aviaWaits).toBeDefined();
    expect(await reminders()).toHaveLength(0);
  }, 120_000);

  it('the card that asked closes with the question still open, when the next reply takes a card of its own', async () => {
    const asking = await wantsTheAddress();
    // A truck's price counts two minutes down on a card that rings.
    await s.customer(
      T('10:45'),
      `Mashinada Yiwudan Toshkentga 5 kub 1000 kg bo‘lsa qancha ${s.tag}?`,
      s.model((_n, req) => {
        const last = JSON.stringify(req.messages.at(-1), (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
        if (!last.includes('tool_result')) return [{ name: 'yolkira_estimate', input: { weight_ref: 'w2', volume_ref: 'v1' } }];
        const usd = /(\d[\d\s,]*) ?\$/.exec(last)?.[1]?.trim() ?? '0';
        return [compose(`5 kub, 1000 kg yukingiz uchun Toshkentgacha yo‘lkira taxminan ${usd} $ bo‘ladi. Boj va QQS alohida.`, { category: 'price' })];
      }),
    );
    expect((await s.draft(asking)).status).toBe('superseded');
    expect(await s.cardOf(asking)).toContain('Avia manzili savoli ochiq qoldi');
  }, 120_000);

  it('the customer falls silent: the card runs out after a day, and that is when they are told', async () => {
    const asking = await wantsTheAddress();
    await s.passes(T('10:00', 1), { coarse: 30 });
    expect(await reminders()).toHaveLength(0);
    await s.passes(T('11:00', 1), { dense: 20 });
    expect((await s.draft(asking)).status).toBe('expired');
    expect(await s.cardOf(asking)).toContain('Avia manzili savoli ochiq qoldi');
    expect(await reminders()).toHaveLength(1);
    await s.passes(T('12:00', 1), { dense: 20 });
    expect(await reminders()).toHaveLength(1);
  }, 180_000);

  it('his own ❌ is not answered with a reminder in the same minute', async () => {
    const asking = await wantsTheAddress();
    const line = await s.says(plus(T('10:45'), -10 * SEC), `Yakshanba ishlaysizlarmi ${s.tag}?`);
    expect(await s.presses('reject', asking, s.boss, T('10:45'))).toMatchObject({ ok: true });
    const hours = await s.runs(line, plus(T('10:45'), 5 * SEC), says('Yakshanbadan tashqari har kuni ishlaymiz'));
    // ❌ said the reply was wrong; the customer has no address still.
    expect((await policyOf((hours as { draftId: string }).draftId)).aviaWaits).toBeDefined();
    expect(await reminders()).toHaveLength(0);
    await s.customer(T('11:15'), `Qanday hujjat kerak bo‘ladi ${s.tag}?`, says('Invoys va qadoq ro‘yxati bo‘lsa yaxshi'));
    expect(await reminders()).toHaveLength(1);
  }, 120_000);
});

describe('what answers the question, and what does not', () => {
  /** One more ordinary question: does its reply still carry the question for the address? */
  const stillAsked = async (clock: string) => {
    const r = await s.customer(T(clock), `Necha kunda yetib boradi ${s.tag}?`, says('Avia taxminan 3-5 kun'));
    expect((await s.draft(r.draftId!)).needsOwner).toBe(false);
    return (await policyOf(r.draftId!)).aviaWaits !== undefined;
  };

  it('no reply in the AI’s own words does: a ✅ on another reply, one that went by itself, the code’s own line', async () => {
    await wantsTheAddress();
    const complaint = await s.customer(T('10:45'), `Nega bunaqa sekin ${s.tag}!`, says('Uzr so‘raymiz, tekshiramiz', { category: 'complaint' }));
    expect((await s.draft(complaint.draftId!)).status).toBe('pending');
    expect(await s.presses('send', complaint.draftId!, s.boss, T('10:50'))).toMatchObject({ ok: true });
    await s.passes(T('10:55'));
    expect(texts().at(-1)).toContain('Uzr so‘raymiz');
    expect(await stillAsked('11:00')).toBe(true);
    await s.passes(T('11:05'));
    await s.customer(T('11:10'), '', says('x'), { media: 'voice' });
    await s.passes(T('11:15'));
    expect(texts().at(-1)).toMatch(/ovozli/i);
    expect(await stillAsked('11:20')).toBe(true);
  }, 180_000);

  it('a ✅ on the very card that asked sends a promise, not the address — it is answered only where nobody had asked', async () => {
    const asking = await wantsTheAddress();
    expect(await s.presses('send', asking, s.boss, T('10:25'))).toMatchObject({ ok: true });
    await s.passes(T('10:30'));
    expect(texts().at(-1)).toContain('ma’lumotlarni oldik');
    expect(await stillAsked('10:45')).toBe(true);
    expect(await reminders()).toHaveLength(1);

    // The price act is off: every quoted flight asks him with its cargo. He approves the quote, and that is the end of it.
    await s.begin(T('10:00'), { prices: false });
    const quoted = await s.customer(
      T('10:00'),
      `Guanchjoudan aviada 30 kg kiyim yubormoqchiman, narxi qancha ${s.tag}?`,
      s.model([[{ name: 'avia_estimate', input: { weight_ref: 'w1' } }], [compose(QUOTE, { category: 'price' })]]),
    );
    expect(await policyOf(quoted.draftId!)).toMatchObject({ forcedQuestion: 'avia' });
    expect((await policyOf(quoted.draftId!)).aviaOwed).toBeUndefined();
    expect(await s.presses('send', quoted.draftId!, s.boss, T('10:05'))).toMatchObject({ ok: true });
    await s.passes(T('10:10'));
    expect(texts()).toContain(QUOTE);
    expect(await stillAsked('10:15')).toBe(false);
    expect(await reminders()).toHaveLength(0);
  }, 180_000);

  it('a person’s line written by hand does', async () => {
    await wantsTheAddress();
    await s.byHand('Avia manzilimiz: Guangzhou, Baiyun, 88-uy', T('10:40'));
    expect(await stillAsked('13:00')).toBe(false);
    expect(await reminders()).toHaveLength(0);
  }, 120_000);

  it('…and so do his own words sent from any card', async () => {
    await wantsTheAddress();
    const complaint = await s.customer(T('10:45'), `Nega bunaqa sekin ${s.tag}!`, says('Uzr so‘raymiz, tekshiramiz', { category: 'complaint' }));
    expect(await reminders()).toHaveLength(1);
    expect(await s.rewrites(complaint.draftId!, 'Uzr. Avia manzilimiz: Guangzhou, Baiyun, 88-uy', s.boss, T('10:50'))).toMatchObject({ ok: true });
    expect(await s.presses('send', complaint.draftId!, s.boss, T('10:51'))).toMatchObject({ ok: true });
    await s.passes(T('10:55'));
    expect(texts().at(-1)).toContain('Baiyun');
    expect(await stillAsked('11:00')).toBe(false);
  }, 120_000);

  it('a week does too: who asks again after it is told again that we are finding out, and he is asked anew', async () => {
    await wantsTheAddress();
    const told = () => texts().filter((t) => /aniqla/i.test(t)).length;
    const asksAgain = (clock: string) =>
      s.customer(T(clock), `Manzilni berasizmi ${s.tag}?`, s.model([[{ name: 'avia_address', input: {} }], [compose(`Rahmat, kutib turing ${s.tag}.`)]]));
    expect(told()).toBe(1);
    // The same day the sentence speaks for this question still: he is asked, the customer is not told twice.
    expect((await s.draft((await asksAgain('12:00')).draftId!)).needsOwner).toBe(true);
    await s.passes(T('12:10'));
    expect(told()).toBe(1);
    const stands = () => standingAviaQuestion(s.ids.seat, s.peer);
    expect(await stands()).not.toBeNull();

    // Nine days on: only a person's words answer the question, so without an end of its own the old sentence would
    // keep silent whoever asks this spring — and every reply until then would carry a line about a flight long gone.
    await db.execute(sql`UPDATE agent_drafts SET created_at = created_at - interval '9 days' WHERE peer_id = ${s.peer.toString()}::bigint`);
    expect(await stands()).toBeNull();
    expect((await s.draft((await asksAgain('13:00')).draftId!)).needsOwner).toBe(true);
    await s.passes(T('13:10'));
    expect(told()).toBe(2);
  }, 180_000);
});

describe('his answer to ANOTHER question, beside the address', () => {
  const ANSWER = 'Ha, kartaga to‘lasa bo‘ladi.';
  const CARD = `Kartaga to‘lasa bo‘ladimi ${'?'}`;
  const relays = () => says('Ha, kartaga to‘lasangiz bo‘ladi');
  const asksCard = (clock: string, next = 0) => s.customer(T(clock, next), CARD, asksOnly('Mijoz kartaga to‘lamoqchi, mumkinmi?'));

  it('goes to the customer over the card that asks for the address, and the address is still asked for', async () => {
    const asking = await wantsTheAddress();
    await asksCard('10:45');
    await s.passes(T('10:50'));
    const [c] = await s.cases();
    const said = await s.answersCase(c!.id, ANSWER, s.boss, T('11:00'), relays());
    await s.passes(T('11:05'));
    expect(texts().at(-1)).toContain('kartaga to‘lasangiz bo‘ladi');
    expect((await s.draft(asking)).status).toBe('superseded');
    expect((await s.cases())[0]!.status).toBe('relayed');
    const relay = (said.out as { draftId?: string }).draftId!;
    expect((await policyOf(relay)).aviaWaits).toBeDefined();
    expect(await s.cardOf(relay)).toContain(ON_CARD);
    expect(await reminders()).toHaveLength(1);
  }, 180_000);

  /** The flight's own price on the card that asks for the address — and his answer to the other question behind it. */
  async function answersBehindThePrice() {
    await s.begin(T('10:00'));
    const quoted = await s.customer(
      T('10:00'),
      `Guanchjoudan aviada 30 kg kiyim, narxi qancha? Manzilni ham bering ${s.tag}`,
      s.model([[{ name: 'avia_estimate', input: { weight_ref: 'w1' } }, { name: 'avia_address', input: {} }], [compose(QUOTE, { category: 'price' })]]),
    );
    expect(await policyOf(quoted.draftId!)).toMatchObject({ forcedQuestion: 'avia', aviaOwed: true });
    await asksCard('10:45');
    await s.passes(T('10:50'));
    const [c] = await s.cases();
    const said = await s.answersCase(c!.id, ANSWER, s.boss, T('11:00'), relays());
    expect((await s.draft(quoted.draftId!)).status).toBe('pending');
    expect((await s.cases())[0]!.status).toBe('answered');
    return { draftId: quoted.draftId!, receipt: JSON.stringify(said.receipt) };
  }

  it('waits for the flight’s own price, and goes after it: neither is lost, and the receipt says so', async () => {
    const quoted = await answersBehindThePrice();
    expect(quoted.receipt).toContain('Avval o‘sha kartani hal qiling');
    // However long he takes, the answer is neither thrown away nor given back.
    s.relayModel = relays();
    await s.passes(T('11:40'), { dense: 40 });
    expect((await s.cases())[0]!.status).toBe('answered');
    expect(texts().some((t) => t.includes('kartaga'))).toBe(false);

    expect(await s.presses('send', quoted.draftId, s.boss, T('11:41'))).toMatchObject({ ok: true });
    await s.passes(T('12:00'), { dense: 20 });
    expect(texts().filter((t) => t.includes('$510'))).toHaveLength(1);
    expect(texts().at(-1)).toContain('kartaga to‘lasangiz bo‘ladi');
    expect((await s.cases())[0]!.status).toBe('relayed');
  }, 240_000);

  it('…though not past the week an answer lives: then he hears that it did not reach the customer', async () => {
    await answersBehindThePrice();
    await db.execute(sql`UPDATE agent_cases SET asked_at = asked_at - interval '8 days' WHERE peer_id = ${s.peer.toString()}::bigint`);
    s.relayModel = relays();
    await s.passes(T('11:20'), { dense: 20 });
    expect((await s.cases())[0]!.status).not.toBe('answered');
    expect((await s.noticesOf(s.ids.boss)).filter((t) => t.includes('mijozga yetkazmadi'))).toHaveLength(1);
  }, 180_000);

  it('…even when his answer names our warehouse: no rule turns HIS words into a question he was never asked', async () => {
    await wantsTheAddress();
    await asksCard('10:45');
    await s.passes(T('10:50'));
    const [c] = await s.cases();
    const said = await s.answersCase(c!.id, 'Ha, omborga topshirganda kartaga to‘lasa bo‘ladi.', s.boss, T('11:00'), says('Ha, yukni omborimizga topshirganingizda kartaga to‘lasangiz bo‘ladi'));
    await s.passes(T('11:05'));
    expect(texts().at(-1)).toContain('omborimizga topshirganingizda');
    expect((await policyOf((said.out as { draftId?: string }).draftId!)).forcedQuestion).toBeUndefined();
    expect((await s.cases())[0]!.status).toBe('relayed');
  }, 180_000);

  it('…but a Chinese warehouse only the MODEL names beside his answer waits for him, as in every flight chat', async () => {
    // «Ivu omborimizga topshiring» states no phone, no Han street, no house number: the guard after the policy does not see
    // it, and the customer would hand a flight's cargo in where the trucks load.
    await wantsTheAddress();
    await asksCard('10:45');
    await s.passes(T('10:50'));
    const [c] = await s.cases();
    const said = await s.answersCase(c!.id, ANSWER, s.boss, T('11:00'), says('Ha, kartaga to‘lasangiz bo‘ladi. Yukni Ivu omborimizga topshiring'));
    await s.passes(T('11:10'));
    const relay = (said.out as { draftId?: string }).draftId!;
    expect(texts().some((t) => t.includes('Ivu omborimizga'))).toBe(false);
    expect((await s.draft(relay)).status).toBe('pending');
    expect((await policyOf(relay)).forcedQuestion).toBe('avia');
    // …and the card does not say that the AI will not write what he has just answered.
    expect(await s.cardOf(relay)).not.toContain('AI o‘zi yozmaydi');
    // His ✅ is his word on both: the answer goes.
    expect(await s.presses('send', relay, s.boss, T('11:11'))).toMatchObject({ ok: true });
    await s.passes(T('11:15'));
    expect(texts().at(-1)).toContain('Ivu omborimizga topshiring');
    expect((await s.cases())[0]!.status).toBe('relayed');
  }, 180_000);

  it('…and so does «our warehouse» with no city named, when his answer spoke of nothing but the payment', async () => {
    await wantsTheAddress();
    await asksCard('10:45');
    await s.passes(T('10:50'));
    const [c] = await s.cases();
    const said = await s.answersCase(c!.id, ANSWER, s.boss, T('11:00'), says('Ha, kartaga to‘lasangiz bo‘ladi. Yukni omborimizga topshiring'));
    await s.passes(T('11:10'));
    const relay = (said.out as { draftId?: string }).draftId!;
    expect(texts().some((t) => t.includes('omborimizga'))).toBe(false);
    expect((await s.draft(relay)).status).toBe('pending');
    expect((await policyOf(relay)).forcedQuestion).toBe('avia');
    expect(await s.presses('send', relay, s.boss, T('11:11'))).toMatchObject({ ok: true });
    await s.passes(T('11:15'));
    expect(texts().at(-1)).toContain('omborimizga topshiring');
    expect((await s.cases())[0]!.status).toBe('relayed');
  }, 180_000);

  it('…while the hand-over HE spoke of, and what we do with the cargo ourselves, go by themselves', async () => {
    await wantsTheAddress();
    for (const [clock, his, relay] of [
      ['11:00', 'Ha, omborga o‘zi olib kelsa ham bo‘ladi.', 'Ha, yukni omborimizga o‘zingiz olib kelsangiz ham bo‘ladi'],
      ['12:00', 'Ha, rasmini yuboramiz.', 'Ha, yukingiz omborga kelgach, rasmini yuboramiz'],
    ] as const) {
      await asksCard(clock);
      await s.passes(T(clock.replace(':00', ':05')));
      const [c] = (await s.cases()).filter((x) => x.status === 'open');
      const said = await s.answersCase(c!.id, his, s.boss, T(clock.replace(':00', ':10')), says(relay));
      await s.passes(T(clock.replace(':00', ':15')));
      expect(texts().at(-1)).toContain(relay);
      expect((await policyOf((said.out as { draftId?: string }).draftId!)).forcedQuestion).toBeUndefined();
    }
    expect((await s.cases()).map((x) => x.status)).toEqual(['relayed', 'relayed']);
  }, 240_000);

  it('with that card ❌-ed or run out, his answer goes by itself and no card says the AI will not write it', async () => {
    const asking = await wantsTheAddress();
    expect(await s.presses('reject', asking, s.boss, T('10:25'))).toMatchObject({ ok: true });
    await asksCard('10:45');
    await s.passes(T('10:50'));
    const said = await s.answersCase((await s.cases())[0]!.id, ANSWER, s.boss, T('11:00'), relays());
    await s.passes(T('11:05'));
    expect(texts().at(-1)).toContain('kartaga to‘lasangiz bo‘ladi');
    expect(await s.cardOf((said.out as { draftId?: string }).draftId!)).not.toContain('AI o‘zi yozmaydi');

    await wantsTheAddress();
    await s.passes(T('10:40', 1), { coarse: 30 });
    await asksCard('10:45', 1);
    await s.passes(T('10:50', 1));
    const again = await s.answersCase((await s.cases())[0]!.id, ANSWER, s.boss, T('11:00', 1), relays());
    await s.passes(T('11:05', 1));
    expect(texts().at(-1)).toContain('kartaga to‘lasangiz bo‘ladi');
    expect(await s.cardOf((again.out as { draftId?: string }).draftId!)).not.toContain('AI o‘zi yozmaydi');
  }, 300_000);
});
