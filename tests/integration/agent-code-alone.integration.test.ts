import { randomInt, randomUUID } from 'node:crypto';
import 'dotenv/config';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The code the machine opens ALONE (stage 5 P1, `nazoratda`): the code's own question under the reply, the customer's
 * plain «Ha» — and everything that is not that goes to a person's card, as «So‘rab» does. The position is not
 * selectable yet, so the file opens it for itself (`__openLaterPositions`).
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
import { agentActionRights, agentActs, agentCodeOpens, clients, settings, tgChatRules, deals, kbFacts, leads, leadStages, notifications } from '@/modules/platform/db/schema';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { __openLaterPositions } from '@/modules/wms/agent/acts';
import { agentPress } from '@/modules/wms/agent/bot-door';
import { receivingAddressFacts } from '@/modules/wms/agent/kb';
import { codeQuestion } from '@/modules/wms/agent/code-proof';
import { showMachineOpens } from '@/modules/wms/agent/code-alone';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { setRight } from '@/modules/wms/agent/rights';
import { agentStory, compose, plus, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'OA');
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
const choose = (position: 'sorab' | 'odam' | 'nazoratda') =>
  setRight(s.boss, 'open_code', position, { actorId: s.ids.boss }, { categories: [], openTick: async () => expect.unreachable() });

beforeAll(async () => {
  await s.setup();
  [rightWas = null] = await db.select().from(agentActionRights).where(eq(agentActionRights.action, 'open_code'));
  // Only this file's two warehouses are live while it runs: «which Yiwu» must have one answer.
  retired = (await receivingAddressFacts()).map((f) => f.id);
  if (retired.length) await db.update(kbFacts).set({ retiredAt: new Date() }).where(inArray(kbFacts.id, retired));
  __openLaterPositions(true);
  await choose('nazoratda');
}, 60_000);
afterEach(() => s.end());
afterAll(async () => {
  s.end();
  await db.delete(kbFacts).where(inArray(kbFacts.id, [factIds.yiwu, factIds.gz].filter(Boolean)));
  if (retired.length) await db.update(kbFacts).set({ retiredAt: null }).where(inArray(kbFacts.id, retired));
  await db.delete(agentActionRights).where(eq(agentActionRights.action, 'open_code'));
  if (rightWas) await db.insert(agentActionRights).values(rightWas);
  if (extraClients.length) await db.delete(clients).where(inArray(clients.id, extraClients));
  __openLaterPositions(false);
  await db.delete(tgChatRules).where(eq(tgChatRules.managerUserId, s.ids.seat));
  await s.teardown();
}, 60_000);

async function warehouses(): Promise<void> {
  await db.delete(kbFacts).where(inArray(kbFacts.id, [factIds.yiwu, factIds.gz].filter(Boolean)));
  const fact = async (question: string, answer: string) => {
    const [row] = await db
      .insert(kbFacts)
      .values({ scope: 'general', kind: 'fact', question, answer, source: 'owner', sourceRef: { seed: `china_address_alone@1` }, approvedAt: new Date(), approvedBy: s.ids.boss })
      .returning({ id: kbFacts.id });
    return row!.id;
  };
  factIds.yiwu = await fact('Ivu (Yiwu) ombor manzili', YIWU);
  factIds.gz = await fact('Guanchjou (Guangzhou) ombor manzili', GZ);
}

const openCode = (commit = '#1', city = '#1') => ({ name: 'open_code', input: { commit_ref: commit, city_ref: city } });
const COMMIT = () => `Bo‘ldi, yukimni Yiwudan sizlar orqali jo‘nataman ${s.tag}`;

/** The day's limit for the length of one step. */
async function withLimit<T>(n: number, step: () => Promise<T>): Promise<T> {
  const [was] = await db.select().from(settings).where(eq(settings.key, 'agent_code_per_day'));
  const put = (value: unknown) => db.insert(settings).values({ key: 'agent_code_per_day', value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  await put(n);
  try {
    return await step();
  } finally {
    if (was) await put(was.value);
    else await db.delete(settings).where(eq(settings.key, 'agent_code_per_day'));
  }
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


/** The chat's own number, as Telegram told it to the listener. */
const chatNumber = async (phone: string | null) => {
  await db.delete(tgChatRules).where(eq(tgChatRules.managerUserId, s.ids.seat));
  if (phone) await db.insert(tgChatRules).values({ managerUserId: s.ids.seat, peerId: s.peer, decision: 'include', leadId: s.ids.lead, peerPhone: phone });
};
/** He decides, and the reply carries the code's own question to him. */
async function asked(opts: { proven?: boolean; before?: () => Promise<unknown> } = {}) {
  await warehouses();
  const phone = freshPhone();
  await s.begin(T('10:00'), { lead: { name: 'Kod Mijozi', phone } });
  await chatNumber(opts.proven === false ? null : phone);
  await opts.before?.();
  await s.customer(T('10:00'), COMMIT(), s.model([[openCode()], [compose(`Ajoyib, rahmat ${s.tag}!`)]]));
  await s.passes(T('10:05'));
  return { phone, act: await actRow() };
}
const never = () => s.model([]);
const machineOpens = () => db.select().from(agentCodeOpens).where(eq(agentCodeOpens.leadId, s.ids.lead));

describe('«Ha» opens the code', () => {
  it('question → «Ha» → one client, one deal, a won lead, the three parts, and the pair’s «🆕» card', async () => {
    const { act } = await asked();
    expect(act).toMatchObject({ act: 'open_code', status: 'asked', caseId: null });
    expect(texts().at(-1)).toBe(codeQuestion('uz'));
    expect((await card()).text).toBe('');
    expect(await leadKind()).toBe('open');

    const had = s.sent.length;
    await s.customer(plus(s.now, MIN), 'Ha', never());
    // The code read it: no model was asked anything.
    expect(s.seen).toHaveLength(0);
    expect(await leadKind()).toBe('won');
    const client = await clientOf();
    expect(client).toMatchObject({ salesManagerId: s.ids.seat, active: true });
    expect(await db.select().from(deals).where(eq(deals.clientId, client!.id))).toHaveLength(1);
    const [open] = await machineOpens();
    expect(open).toMatchObject({ openedBy: 'machine', clientId: client!.id });
    expect(open!.yesTgMessageId).not.toBeNull();
    const c = await card();
    expect(c.text).toContain("🆕 Kod ochildi (AI o'zi)");
    expect(c.text).toContain(client!.clientCode);
    expect(c.text).toContain('Mijoz: «Ha»');
    expect(c.text).toMatch(/Bugun: [1-9]\d*\/10/);
    expect(c.data[0]).toBe(`aq:kt:${open!.id}`);

    await s.passes(plus(s.now, 6 * MIN), { dense: 8 });
    const turn = texts().slice(had);
    expect(turn).toHaveLength(3);
    expect(turn[0]).toContain(`Sizning kodingiz: ${client!.clientCode}.`);
    expect(turn[1]).toBe(YIWU);

    // The second «Ha» is an ordinary line: one code stands.
    await s.customer(plus(s.now, MIN), 'Ha', s.model([[compose(`Xo‘p ${s.tag}.`)]]));
    expect(await machineOpens()).toHaveLength(1);
    expect(await showMachineOpens(s.now)).toBe(0);
  }, 240_000);

  it('anything that is not a plain yes opens nothing, and the model answers it', async () => {
    for (const line of ['Yo‘q, hali o‘ylab ko‘raman', 'Ha, lekin narxi qancha?']) {
      const { act } = await asked();
      await s.customer(plus(s.now, MIN), line, s.model([[compose(`Tushunarli ${s.tag}.`)]]));
      expect(await leadKind(), line).toBe('open');
      const [row] = await db.select().from(agentActs).where(eq(agentActs.id, act!.id));
      expect(row, line).toMatchObject({ status: 'cancelled', error: 'no_yes' });
      // He is not asked the same thing twice in a day: the next time a person decides.
      await s.customer(plus(s.now, 2 * MIN), COMMIT(), s.model([[openCode('#1', '#1')], [compose(`Rahmat ${s.tag}!`)]]));
      expect((await card()).data[0], line).toMatch(/^ag:o:/);
    }
  }, 240_000);
});

describe('…and what goes to a person', () => {
  it('a number that is not the chat’s own is never asked by the machine: the card, as «So‘rab»', async () => {
    const { act } = await asked({ proven: false });
    expect(texts()).not.toContain(codeQuestion('uz'));
    expect((await card()).data[0]).toBe(`ag:o:${act!.id}`);
  }, 240_000);

  it('a number that already has a client: the card with his code', async () => {
    const phone = freshPhone();
    const [old] = await db.insert(clients).values({ clientCode: `OE${String(Date.now()).slice(-7)}`, name: 'Eski', phones: [phone] }).returning();
    extraClients.push(old!.id);
    await warehouses();
    await s.begin(T('10:00'), { lead: { name: 'Kod Mijozi', phone } });
    await chatNumber(phone);
    await s.customer(T('10:00'), COMMIT(), s.model([[openCode()], [compose(`Rahmat ${s.tag}!`)]]));
    await s.passes(T('10:05'));
    expect(texts()).not.toContain(codeQuestion('uz'));
    expect((await card()).text).toContain(old!.clientCode);
  }, 240_000);

  it('the position moved back to «So‘rab» between the question and the «Ha»: a person decides', async () => {
    const { act } = await asked();
    await choose('sorab');
    try {
      await s.customer(plus(s.now, MIN), 'Ha', never());
      expect(await leadKind()).toBe('open');
      expect((await card()).data[0]).toBe(`ag:o:${act!.id}`);
    } finally {
      await choose('nazoratda');
    }
  }, 240_000);

  it('the day’s last place is another chat’s: his «Ha» is not lost, a person opens it', async () => {
    const { act } = await asked();
    await withLimit(1, async () => {
      const other = randomUUID();
      const [copy] = await db.select().from(agentActs).where(eq(agentActs.id, act!.id));
      // Another chat's act already on its way today takes the last place first.
      await db.insert(agentActs).values({
        ...copy!,
        id: other,
        idemKey: `test:${other}`,
        peerId: copy!.peerId + 1n,
        status: 'approved',
        input: { ...(copy!.input as object), confirm: { yes: '1', day: tashkentDay(s.now) } },
      });
      try {
        await s.customer(plus(s.now, MIN), 'Ha', never());
        expect(await leadKind()).toBe('open');
        expect((await card()).data[0]).toBe(`ag:o:${act!.id}`);
        await taps(`ag:o:${act!.id}`);
        expect(await leadKind()).toBe('won');
        // A person's tap is a person's open, whatever the customer wrote before it.
        expect((await machineOpens())[0]).toMatchObject({ openedBy: 'tap' });
      } finally {
        await db.delete(agentActs).where(eq(agentActs.id, other));
      }
    });
  }, 240_000);
});
