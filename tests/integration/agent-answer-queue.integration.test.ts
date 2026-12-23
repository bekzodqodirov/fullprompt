import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * What an ordinary week did to HIS answers (the last look at stage 1b, played on a clock):
 *
 * - his second ✍️ answer in one chat, given while the card of his first waits for a ✅, came back to him six minutes
 *   later as «mijozga yetkazmadi»;
 * - «chegirma yo‘q», the commonest answer there is, was written in the one word the reply rules refuse;
 * - the card of his answer that asks for a ✅ showed neither the question he had answered nor what the customer wrote since;
 * - a price whose card had promised «o‘zi ketadi» stayed because a photo came, and nothing rang.
 *
 * The queue is played as pg-boss keeps it: a job queued with `startAfter` waits its time on the story's own clock.
 */
const queue = vi.hoisted(() => ({
  jobs: [] as { name: string; data: unknown }[],
  later: [] as { due: number; name: string; data: unknown }[],
}));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown, options?: { startAfter?: number }) => {
    if (options?.startAfter && options.startAfter > 1) queue.later.push({ due: Date.now() + options.startAfter * 1000, name, data });
    else queue.jobs.push({ name, data });
    return null;
  }),
}));

import type { CallModel } from '@/modules/platform/ai/model';
import { db } from '@/modules/platform/db/client';
import { agentAutoVerdicts } from '@/modules/platform/db/schema';
import { agentStory, ask, compose, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'AQ');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const MIN = 60_000;

beforeAll(() => s.setup(), 60_000);
afterEach(() => s.end());
afterAll(() => s.teardown(), 60_000);

/** Time in one-minute steps, a delayed job handed over on its own minute. */
async function to(clock: string, next = 0): Promise<void> {
  const until = T(clock, next).getTime();
  while (s.now.getTime() < until) {
    const now = s.now.getTime();
    queue.jobs.push(...queue.later.filter((j) => j.due <= now).map(({ name, data }) => ({ name, data })));
    queue.later = queue.later.filter((j) => j.due > now);
    await s.passes(new Date(Math.min(until, now + MIN)), { dense: 1000, coarse: 1 });
  }
}

/** What the model writes from each answer of his: whichever answer the request names last is the one it relays. */
const relays = new Map<string, string>();
const relayModel: CallModel = (async (req: Parameters<CallModel>[0]) => {
  const all = JSON.stringify(req, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
  let best = '';
  let where = -1;
  for (const words of relays.keys()) {
    const i = all.lastIndexOf(words);
    if (i > where) [best, where] = [words, i];
  }
  return s.model(() => (best ? [compose(relays.get(best)!)] : [silent()]))(req as never);
}) as CallModel;

const begin = async (clock: string, opts: { tariff?: boolean; prices?: boolean } = {}) => {
  queue.later = [];
  relays.clear();
  await s.begin(T(clock), opts);
  s.relayModel = relayModel;
};
/** He answers the i-th question of the chat; `reply` is what the model makes of his words. */
const answers = async (i: number, words: string, reply: string, clock: string) => {
  await to(clock);
  relays.set(words, reply);
  return s.answersCase((await s.cases())[i]!.id, words, s.boss, T(clock), relayModel);
};
const asks = (question: string) => s.model([[ask(question, '#1')], [silent()]]);
const says = (text: string) => s.model([[compose(text)]]);
const live = async () => (await s.drafts()).filter((d) => d.status === 'pending' || d.status === 'editing').map((d) => d.id);
const saidTo = () => s.sent.map((m) => m.body).join('\n');
const thrownBack = async () => (await s.noticesOf(s.ids.boss)).filter((n) => /yetkazmadi/u.test(n));

describe('two questions of one customer, both answered by him', () => {
  it('his second answer waits behind the card of his first and reaches the customer after it', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Sertifikat kerakmi ${s.tag}?`, asks('Shu tovarga sertifikat kerakmi?'));
    await to('10:03');
    await s.customer(T('10:03'), `Karta orqali to‘lasam bo‘ladimi ${s.tag}?`, asks('Karta orqali to‘lov qabul qilamizmi?'));
    // The first answer is overtaken by the second question, so its card asks for his ✅; the second comes a minute later.
    await answers(0, 'Ha, sertifikat kerak', `Ha, sertifikat kerak ${s.tag}.`, '10:10');
    const second = await answers(1, 'Ha, karta ham bo‘ladi', `Ha, karta orqali ham to‘lash mumkin ${s.tag}.`, '10:11');
    expect((second.receipt as { text?: string } | null)?.text).toContain('boshqa javob turibdi');

    // A quarter of an hour of nothing, and nothing is thrown back at him.
    await to('10:30');
    expect(await thrownBack()).toEqual([]);
    expect(saidTo()).not.toContain('karta orqali ham to‘lash mumkin');

    const [first] = await live();
    expect(await s.presses('send', first!, s.boss, T('10:31'))).toMatchObject({ ok: true });
    await to('10:50');
    for (const id of await live()) await s.presses('send', id, s.boss, T('10:50'));
    await to('11:00');
    const holding = expect.stringContaining('aniqlashtiryapman');
    expect(s.sent.map((m) => m.body)).toEqual([
      holding,
      holding,
      expect.stringContaining('sertifikat kerak'),
      expect.stringContaining('karta orqali ham to‘lash mumkin'),
    ]);
    expect(await thrownBack()).toEqual([]);
  }, 240_000);
});

describe('the card of his answer that asks for a ✅', () => {
  it('shows the question he answered and what the customer has written since', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Karta orqali to‘lasam bo‘ladimi ${s.tag}?`, asks('Karta orqali to‘lov qabul qilamizmi?'));
    await to('10:04');
    await s.customer(T('10:04'), `Yukni ertalab olib kelsam bo‘ladimi ${s.tag}?`, says(`Ha, ertalab olib kelishingiz mumkin ${s.tag}.`));
    await answers(0, 'Ha, bo‘ladi', `Ha, bo‘ladi ${s.tag}.`, '10:12');
    const [id] = await live();
    const card = await s.cardOf(id!, s.ids.boss);
    expect(card).toContain('✅ bosing');
    expect(card).toContain('Karta orqali to‘lasam bo‘ladimi');
    expect(card).toContain('Yukni ertalab olib kelsam bo‘ladimi');
    expect(card!.indexOf('Karta orqali')).toBeLessThan(card!.indexOf('Yukni ertalab'));
  }, 240_000);
});

describe('«chegirma yo‘q», his commonest answer', () => {
  it('reaches the customer: the request carries the words that say it and pass the reply rules', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Assalomu alaykum, chegirma bormi ${s.tag}?`, asks('Mijoz chegirma so‘rayapti — beramizmi?'));
    // A model that writes his answer in his own words unless it is told which words to take.
    const told = s.model((_n, req) => [
      compose(JSON.stringify(req, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)).includes('«narxlarimiz belgilangan»')
        ? `Narxlarimiz belgilangan ${s.tag}.`
        : `Hozircha chegirma yo‘q ${s.tag}.`),
    ]);
    s.relayModel = told;
    await to('10:05');
    await s.answersCase((await s.cases())[0]!.id, 'Yo‘q, hozircha chegirma yo‘q', s.boss, T('10:05'), told);
    await to('10:20');
    expect(saidTo()).toContain(`Narxlarimiz belgilangan ${s.tag}`);
    expect(await thrownBack()).toEqual([]);
  }, 240_000);
});

describe('a price whose card promised to go by itself, and stayed', () => {
  const said = (req: Parameters<CallModel>[0]) => JSON.stringify(req.messages.at(-1), (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
  const usdOf = (req: Parameters<CallModel>[0]) => /(\d[\d\s,]*) ?\$/u.exec(said(req))?.[1]?.trim() ?? '0';
  const price = () =>
    s.model((_n, req) =>
      said(req).includes('tool_result')
        ? [compose(`5 kub, 1000 kg yukingiz uchun Toshkentgacha yo‘lkira taxminan ${usdOf(req)} $ bo‘ladi. Boj va QQS alohida.`, { category: 'price' })]
        : [{ name: 'yolkira_estimate', input: { weight_ref: 'w1', volume_ref: 'v1' } }],
    );
  const rang = () => s.rings.filter((r) => r.to === s.ids.boss && !r.silent).length;
  const priceThenFile = async (asked: string, sent: string) => {
    await begin(asked);
    await s.customer(T(asked), `Yiwudan Toshkentga 5 kub 1000 kg kiyim bor, yo‘lkira qancha bo‘ladi ${s.tag}?`, price());
    expect((await live()).length).toBe(1);
    await to(sent);
    const before = rang();
    await s.customer(T(sent), `mana tovar ${s.tag}`, s.model(() => [silent()]), { media: 'file' });
    return before;
  };

  it('is told to whoever read the promise, once — the edit of the card rings nobody', async () => {
    const before = await priceThenFile('10:00', '10:01');
    await to('10:15');
    expect(saidTo()).not.toContain('800 $');
    expect(rang() - before).toBe(1);
    const told = async () => (await s.noticesOf(s.ids.boss)).filter((n) => n.includes('o‘zi ketmadi')).length;
    expect(await told()).toBe(1);
    // Refused again, whatever pressed it: the same reply is told once.
    const reply = (await live())[0]!;
    await db.update(agentAutoVerdicts).set({ state: 'waiting', claimedAt: null, dueAt: T('10:16') }).where(eq(agentAutoVerdicts.draftId, reply));
    await to('10:20');
    expect((await s.verdict(reply))?.state).toBe('refused');
    expect(await told()).toBe(1);
  }, 240_000);

  it('the same in the evening: heard that evening, once', async () => {
    const before = await priceThenFile('19:30', '19:31');
    await to('21:30');
    expect(rang() - before).toBe(1);
    await to('10:00', 1);
    expect(saidTo()).not.toContain('800 $');
  }, 240_000);
});
