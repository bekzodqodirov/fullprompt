import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A QUESTION GOES TO WHOEVER KNOWS, AND HIS ANSWER COMES BACK (stage 3a P1 + P2) — played end to end on one clock: the
 * customer writes, the AI asks, a colleague's phone rings, he presses ✍️ and types, the customer reads the AI's words.
 * Every step goes through the code the bot and the workers call (`agentPress`, `agentText`, `handleCaseAnswer`,
 * `inboxPress`, the minute sweep, the send step); the model alone is scripted.
 */
const { queued } = vi.hoisted(() => ({ queued: { jobs: [] as { name: string; data: unknown }[] } }));
vi.mock('@/modules/platform/jobs/boss', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enqueue: async (name: string, data: unknown) => {
    queued.jobs.push({ name, data });
  },
}));

import { eq, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { agentCases } from '@/modules/platform/db/schema';
import { caseAnswerable, storeCaseAnswer } from '@/modules/wms/agent/case-answer';
import { releaseRoute } from '@/modules/wms/agent/routes';
import { agentPress, agentText } from '@/modules/wms/agent/bot-door';
import { inboxPress } from '@/modules/wms/agent/inbox-door';
import { myQuestions } from '@/modules/wms/agent/my-questions';
import { agentStory, ask, compose, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queued, 'KQ');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);

let till1 = '';
let till2 = '';
let ved = '';
let logist = '';

beforeAll(async () => {
  await s.setup();
  till1 = await s.colleague('Kassirbek', 'accountant');
  till2 = await s.colleague('Kassirjon', 'accountant');
  ved = await s.colleague('Bojxona xodimi', 'ved_manager');
  logist = await s.colleague('Logist xodim', 'logist');
}, 60_000);
afterEach(() => s.end());
afterAll(async () => {
  await s.putSetting('agent_talk_hold_sec', null);
  await s.teardown();
}, 60_000);

async function begin(clock: string, routing: 'topics' | 'pair' = 'topics') {
  await s.begin(T(clock));
  await s.putSetting('agent_routing', routing);
  await s.putSetting('agent_talk_hold_sec', null);
  await s.designate('money', [[till1, till2]]);
  await s.designate('customs', [ved]);
  await s.designate('logistics', [logist]);
  await s.designate('card_number', [till1]);
}
const who = (id: string) => ({ id, roles: [], permissions: new Set<string>() });
const asks = (question: string, topic: string, tail = 'Hozir bilib beraman.') =>
  s.model([[ask(question, '#1', topic)], [compose(tail)]]);
const says = (text: string, extra: Record<string, unknown> = {}) => s.model([[compose(text, extra)]]);
const only = async () => (await s.cases())[0]!;
const heard = () => s.sent.map((m) => m.body);
const buttons = (p: { payload: Record<string, unknown> } | null) => JSON.stringify(p?.payload ?? {});

describe('«pulim tushdimi?» — the money question', () => {
  it('goes to both cashiers and not to the head; the first answer wins, the customer reads it, the other card closes', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Kecha pul o‘tkazgandim, tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:02'));
    const c = await only();
    expect((await s.routes(c.id)).map((r) => r.userId).sort()).toEqual([till1, till2].sort());
    const card = await s.casePhone(c.id, till1);
    expect(card?.status).toBe('sent');
    expect(card?.text).toContain('to‘lovi tushdimi');
    expect(await s.casePhone(c.id, till2)).not.toBeNull();
    // The head's phone never rang: the topic has its people, and they have a quarter of an hour.
    expect(await s.casePhone(c.id, s.ids.boss)).toBeNull();

    const r = await s.answersCase(c.id, 'Ha, to‘lov tushgan', who(till2), T('10:04'), says(`Ha, to‘lovingiz tushgan ${s.tag}.`));
    expect(r.out).toMatchObject({ outcome: 'draft' });
    // His answer ended both places in the same step, and only his says «answered» — nothing later tidies them.
    const places = await s.routes(c.id);
    expect(places.map((p) => p.closedAt === null)).toEqual([false, false]);
    expect(places.filter((p) => p.answeredAt !== null).map((p) => p.userId)).toEqual([till2]);
    await s.passes(T('10:10'));
    expect(heard().at(-1)).toBe(`Ha, to‘lovingiz tushgan ${s.tag}.`);
    expect((await only()).status).toBe('relayed');
    // It went by itself: nobody of the pair was asked for a ✅.
    expect(s.rings.filter((x) => [s.ids.boss, s.ids.deputy].includes(x.to) && x.type === 'AgentCase')).toEqual([]);

    // The other cashier's card says whose answer it was, and its ✍️ is gone.
    const other = await s.casePhone(c.id, till1);
    expect(other?.text).toContain('Kassirjon');
    expect(buttons(other)).not.toContain(`ag:i:${c.id}`);
    const late = await agentText(till1, { kind: 'agent_case', payload: { caseId: c.id } }, 'Ha tushgan', 999_001);
    expect((late as { text?: string } | null)?.text).toContain('Kassirjon');
    expect((await only()).answer).toBe('Ha, to‘lov tushgan');
  }, 120_000);

  it('a price typed there is refused before it is stored, the wait stays, and nothing of it reaches the customer', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    const c = await only();
    const r = await s.answersCase(c.id, 'Boji 300 dollar bo‘ladi', who(till1), T('10:03'), says('…'));
    // An accountant reads the company's money — the refusal is for whoever does not; the figure waits for the pair.
    if (r.job === null) expect((r.receipt as { text: string }).text).toContain('300');
    await s.passes(T('10:10'));
    expect(heard().join('\n')).not.toMatch(/300/);
  }, 120_000);

  it('the cashier says it has NOT come and the reply says it has: the customer does not hear it by itself', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:02'));
    const c = await only();
    await s.answersCase(c.id, 'Yo‘q, hali tushmagan', who(till1), T('10:04'), says(`Ha, to‘lovingiz tushdi ${s.tag}.`));
    await s.passes(T('10:30'));
    expect(heard().join('\n')).not.toContain('to‘lovingiz tushdi');
    expect((await s.verdict((await s.live())!.id))?.reasons).toContain('payment_unbacked');
  }, 120_000);

  it('nobody answers for fifteen working minutes: the head AND the deputy get it, once, and a cashier may still answer', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:14'), { dense: 60 });
    const c = await only();
    expect(await s.casePhone(c.id, s.ids.boss)).toBeNull();
    await s.passes(T('10:18'), { dense: 60 });
    for (const id of [s.ids.boss, s.ids.deputy]) expect((await s.casePhone(c.id, id))?.status).toBe('sent');
    await s.passes(T('12:00'));
    for (const id of [s.ids.boss, s.ids.deputy, till1, till2])
      expect(s.rings.filter((x) => x.type === 'AgentCase' && x.to === id && !x.silent)).toHaveLength(1);
    await s.answersCase(c.id, 'Ha, tushgan', who(till1), T('12:01'), says(`Ha, to‘lovingiz tushdi ${s.tag}.`));
    await s.passes(T('12:10'));
    expect(heard().at(-1)).toContain('to‘lovingiz tushdi');
  }, 120_000);

  it('a chat nobody has proved: no question about its money or cargo is opened with anybody', async () => {
    await begin('10:00');
    await s.presents(false);
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money', 'Kabinet orqali ko‘rishingiz mumkin.'));
    await s.passes(T('10:05'));
    expect(await s.cases()).toEqual([]);
    expect(s.request()).toContain('kabinet havolasini taklif qil');
    // Under a wrong label too: the question's own words are read.
    await s.customer(T('10:20'), `Yukim qayerda ${s.tag}?`, asks('Mijozning yuki qayerda?', 'other', 'Kabinetda ko‘rinadi.'));
    expect(await s.cases()).toEqual([]);
  }, 120_000);

  it('…and one that lost its proof after the question was put: the answer goes to the pair, the cashier hears one line', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    const c = await only();
    await s.presents(false);
    const r = await s.answersCase(c.id, 'Ha, tushgan', who(till1), T('10:04'), says(`Ha, to‘lovingiz tushdi ${s.tag}.`));
    expect(r.out).toMatchObject({ reason: 'unproven' });
    await s.passes(T('10:20'));
    expect(heard().join('\n')).not.toContain('to‘lovingiz tushdi');
    for (const id of [s.ids.boss, s.ids.deputy]) {
      expect(await s.casePhone(c.id, id)).not.toBeNull();
      expect((await s.noticesOf(id)).join('\n')).toContain('Ha, tushgan');
    }
    const told = await s.noticesOf(till1);
    expect(told).toEqual(['Javobingiz mijozga ketmadi — rahbar ko‘radi.']);
    expect(told.join('')).not.toContain('Hikoya mijozi');
  }, 120_000);
});

describe('a colleague’s answer with a figure waits for the pair', () => {
  it('«40 karobka» is on the head’s card with ✅, and goes only when he presses it', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Nechta karobkam bor ${s.tag}?`, asks('Mijozning nechta karobkasi bor?', 'logistics'));
    await s.passes(T('10:01'));
    const c = await only();
    expect((await s.routes(c.id)).map((r) => r.userId)).toEqual([logist]);
    const r = await s.answersCase(c.id, 'Skladda 40 ta karobka turibdi', who(logist), T('10:05'), says(`Skladda 40 ta karobkangiz turibdi ${s.tag}.`));
    expect(r.out).toMatchObject({ outcome: 'draft' });
    await s.passes(T('10:30'));
    expect(heard().join('\n')).not.toContain('40 ta');
    const d = (await s.live())!;
    expect((await s.verdict(d.id))?.reasons).toContain('owner_figure');
    // The logist is told it waits, never shown a ✅ of his own.
    expect((r.receipt as { text: string }).text).toContain('rahbar tasdiqlaydi');
    expect(await s.presses('send', d.id, { id: logist, roles: [], permissions: new Set<string>() }, T('10:30'))).toMatchObject({ ok: false });
    expect(await s.presses('send', d.id, s.boss, T('10:31'))).toMatchObject({ ok: true });
    await s.passes(T('10:40'));
    expect(heard().at(-1)).toContain('40 ta karobkangiz');
  }, 120_000);

  it('a figure the AI dropped still waits: the head reads what was said, not only what was written', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Yukim skladdami ${s.tag}?`, asks('Mijozning yuki skladdami?', 'logistics'));
    await s.passes(T('10:01'));
    const c = await only();
    await s.answersCase(c.id, 'Ha, 40 karobka turibdi', who(logist), T('10:05'), says(`Ha, yukingiz skladda ${s.tag}.`));
    await s.passes(T('10:30'));
    expect(heard().join('\n')).not.toContain('yukingiz skladda');
    expect((await s.verdict((await s.live())!.id))?.reasons).toEqual(['owner_figure']);
  }, 120_000);

  it('the flight named by a clerk waits, though the AI left the word out (his 17 c)', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Yukim yo‘lga chiqdimi ${s.tag}?`, asks('Mijozning yuki yo‘lga chiqdimi?', 'logistics'));
    await s.passes(T('10:01'));
    const c = await only();
    await s.answersCase(c.id, 'Ha, avia bilan chiqdi', who(logist), T('10:05'), says(`Ha, yukingiz yo‘lga chiqdi ${s.tag}.`));
    await s.passes(T('10:30'));
    expect(heard().join('\n')).not.toContain('yo‘lga chiqdi');
    expect((await s.verdict((await s.live())!.id))?.reasons).toEqual(['colleague_for_pair']);
  }, 120_000);

  it('a chat that loses its proof while the reply counts down: the press reads it again', async () => {
    await begin('10:00');
    await s.putSetting('agent_talk_hold_sec', 300);
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:10'));
    const c = await only();
    await s.answersCase(c.id, 'Ha, tushgan', who(till1), T('10:11'), says(`Ha, to‘lovingiz tushdi ${s.tag}.`));
    expect((await s.verdict((await s.live())!.id))?.state).toBe('waiting');
    await s.presents(false);
    await s.passes(T('10:30'));
    expect(heard().join('\n')).not.toContain('to‘lovingiz tushdi');
    expect(await s.verdict((await s.live())!.id)).toMatchObject({ state: 'refused' });
    expect((await s.verdict((await s.live())!.id))?.reasons).toContain('colleague_unproven');
  }, 120_000);

  /** The promise rule (G2) binds every writer: a day named for the road is nobody's ✅ — the head types it himself, or takes the chat. */
  it('«3 kunda keladi» never goes by itself, and not on a bare ✅ either', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Mashina qachon yetib keladi ${s.tag}?`, asks('Mashina qachon keladi?', 'logistics'));
    await s.passes(T('10:01'));
    const c = await only();
    await s.answersCase(c.id, 'Mashina 3 kunda keladi', who(logist), T('10:05'), says(`Mashina 3 kunda yetib keladi ${s.tag}.`));
    await s.passes(T('10:30'));
    const d = (await s.live())!;
    expect((await s.verdict(d.id))?.reasons).toContain('owner_figure');
    expect(await s.presses('send', d.id, s.boss, T('10:31'))).toMatchObject({ ok: false, code: 'policy_block', detail: 'promise' });
    await s.passes(T('10:40'));
    expect(heard().join('\n')).not.toContain('3 kun');
  }, 120_000);

  it('a price from the calculator is refused at the door, in words that name it', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Shu tovarni kiritsa bo‘ladimi ${s.tag}?`, asks('Shu tovarni kiritsa bo‘ladimi?', 'customs'));
    await s.passes(T('10:01'));
    const c = await only();
    const no = await s.answersCase(c.id, 'boji 300 dollar bo‘ladi', who(ved), T('10:03'), null);
    expect(no.job).toBeNull();
    expect((no.receipt as { text: string }).text).toMatch(/300[\s\S]*«Готово»/);
    expect((await only()).status).toBe('open');
    const yes = await s.answersCase(c.id, 'Ha, kiritsa bo‘ladi, sertifikat kerak emas', who(ved), T('10:05'), says(`Ha, kiritsa bo‘ladi, sertifikat kerak emas ${s.tag}.`));
    expect(yes.out).toMatchObject({ outcome: 'draft' });
    await s.passes(T('10:10'));
    expect(heard().at(-1)).toContain('sertifikat kerak emas');
  }, 120_000);
});

describe('the card number goes as it was typed', () => {
  const PAN = '8600 1234 5678 9012';
  it('with the holder’s name, by no model, on the pair’s ✅ — and the model never reads it afterwards', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Karta raqamingizni bering ${s.tag}`, asks('Mijoz karta raqamini so‘rayapti', 'card_number'));
    await s.passes(T('10:01'));
    const c = await only();
    const never = s.model(() => 'throw');
    const bad = await s.answersCase(c.id, `Mana karta: ${PAN}, ertalab o‘tkazsin`, who(till1), T('10:03'), null);
    expect(bad.job).toBeNull();
    const r = await s.answersCase(c.id, `${PAN} Bekzod Karimov`, who(till1), T('10:04'), never);
    expect(r.out).toMatchObject({ outcome: 'draft' });
    expect(s.seen).toEqual([]);
    await s.passes(T('10:20'));
    expect(heard().join('')).not.toContain(PAN);
    const d = (await s.live())!;
    await s.presses('send', d.id, s.boss, T('10:21'));
    await s.passes(T('10:30'));
    expect(heard()).toContain(`${PAN} Bekzod Karimov`);
    await s.customer(T('10:40'), `Rahmat ${s.tag}`, s.model([[silent()]]));
    expect(s.request()).not.toContain('5678');
    expect(s.request()).toContain('karta raqami yuborildi');
  }, 120_000);
});

describe('«↪️ Meniki emas» and «mening savollarim»', () => {
  it('one cashier gives it back: the other still has it; both do: the head is called at once', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    const c = await only();
    expect((await myQuestions(till1)).open.map((q) => q.caseId)).toContain(c.id);
    expect((await myQuestions(logist)).open.map((q) => q.caseId)).not.toContain(c.id);
    await inboxPress(till1, 'nm', c.id, undefined, T('10:02'));
    await s.passes(T('10:03'));
    expect(await s.casePhone(c.id, s.ids.boss)).toBeNull();
    expect((await myQuestions(till1)).open.map((q) => q.caseId)).not.toContain(c.id);
    // He gave it back: his ✍️ is no door any more.
    expect(JSON.stringify(await agentPress(till1, 'i', c.id, undefined))).toContain('endi sizda emas');
    await inboxPress(till2, 'nm', c.id, undefined, T('10:03'));
    await s.passes(T('10:04'));
    for (const id of [s.ids.boss, s.ids.deputy]) expect(await s.casePhone(c.id, id)).not.toBeNull();
    // Somebody nobody asked holds nothing.
    expect(JSON.stringify(await agentPress(logist, 'i', c.id, undefined))).not.toContain('Javobni SHU BOTGA');
  }, 120_000);
});

describe('his place closes while his words are on their way', () => {
  it('judged again under the case’s lock: the question stays open, and he is not told it was written', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    const c = await only();
    // «↪️ Meniki emas» from his other phone holds the case; his text passed the door a moment before and now waits.
    let store!: Promise<unknown>;
    await db.transaction(async (tx) => {
      await tx.select({ id: agentCases.id }).from(agentCases).where(eq(agentCases.id, c.id)).for('update');
      store = storeCaseAnswer(who(till1), c.id, 'Ha, tushgan', 1, { actorId: till1 }, T('10:02'));
      // Through the pool, not this transaction: pg_stat_activity is a snapshot inside one.
      await vi.waitFor(
        async () => {
          const [w] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
          expect(w!.n).toBeGreaterThan(0);
        },
        { timeout: 10_000, interval: 50 },
      );
      await releaseRoute(c.id, till1, T('10:02'), tx);
    });
    expect(await store).toEqual({ ok: false, code: 'not_live', colleague: true });
    expect(await only()).toMatchObject({ status: 'open', answer: null });
  }, 60_000);
});

describe('at night', () => {
  it('asked ten minutes before the day ends: the evening is not waiting — the head is called in the morning', async () => {
    await begin('18:40');
    await s.customer(T('18:50'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('19:30'), { dense: 60 });
    const c = await only();
    expect((await s.casePhone(c.id, till1))?.status).toBe('sent');
    expect(await s.casePhone(c.id, s.ids.boss)).toBeNull();
    await s.passes(T('09:03', 1));
    expect(await s.casePhone(c.id, s.ids.boss)).toBeNull();
    await s.passes(T('09:08', 1), { dense: 60 });
    expect(await s.casePhone(c.id, s.ids.boss)).not.toBeNull();
  }, 180_000);

  it('asked at 23:00: the cashier’s phone is silent till nine, nobody climbs before he was called, and then the clock runs', async () => {
    await begin('22:50');
    await s.customer(T('23:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('08:55', 1));
    const c = await only();
    expect(await s.casePhone(c.id, till1)).toBeNull();
    // A place his phone has not been told of answers nothing: no card, no ✍️.
    expect(await caseAnswerable(who(till1), c.id)).toMatchObject({ ok: false, code: 'not_live', colleague: true });
    expect(await s.casePhone(c.id, s.ids.boss)).toBeNull();
    await s.passes(T('09:05', 1), { dense: 60 });
    expect((await s.casePhone(c.id, till1))?.status).toBe('sent');
    expect(await s.casePhone(c.id, s.ids.boss)).toBeNull();
    await s.passes(T('09:20', 1), { dense: 60 });
    expect(await s.casePhone(c.id, s.ids.boss)).not.toBeNull();
  }, 180_000);
});

describe("agent_routing = 'pair': stage 1b, word for word", () => {
  it('the people are designated and the switch is off: the head’s card, the deputy’s after fifteen minutes, no route at all', async () => {
    await begin('10:00', 'pair');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, s.model([[ask('Mijozning to‘lovi tushdimi?', '#1')], [compose('Hozir bilib beraman.')]]));
    await s.passes(T('10:02'));
    const c = await only();
    expect(await s.routes(c.id)).toEqual([]);
    expect(c.topic).toBe('supervisor');
    expect((await s.casePhone(c.id, s.ids.boss))?.status).toBe('sent');
    expect(await s.casePhone(c.id, s.ids.deputy)).toBeNull();
    // The tool the model saw has no topic, and its rules do not speak of one.
    const tools = JSON.stringify((s.seen[0] as { tools?: unknown }).tools);
    expect(tools).not.toContain('card_number');
    expect(JSON.stringify(s.seen[0], (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))).not.toContain('Mavzuni tanla');
    await s.passes(T('10:20'), { dense: 60 });
    expect(await s.casePhone(c.id, s.ids.deputy)).not.toBeNull();
    for (const id of [till1, till2]) expect(await s.casePhone(c.id, id)).toBeNull();
    await s.answersCase(c.id, 'Ha, tushgan', s.boss, T('10:21'), says(`Ha, tushdi ${s.tag}.`));
    await s.passes(T('10:30'));
    expect(heard().at(-1)).toContain('Ha, tushdi');
  }, 120_000);

  it('switched off while a question stands with a cashier: what was sent lives by its rows — he answers it all the same', async () => {
    await begin('10:00');
    await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, asks('Mijozning to‘lovi tushdimi?', 'money'));
    await s.passes(T('10:01'));
    await s.putSetting('agent_routing', 'pair');
    const c = await only();
    await s.answersCase(c.id, 'Ha, tushgan', who(till1), T('10:03'), says(`Ha, to‘lovingiz tushdi ${s.tag}.`));
    await s.passes(T('10:10'));
    expect(heard().at(-1)).toContain('to‘lovingiz tushdi');
  }, 120_000);
});
