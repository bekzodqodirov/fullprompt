import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * «Hamkasb mijozi» (stage 3a P4) over real rows and one clock: one of our sellers' customers writes to the AI's number.
 * He is served as anybody else, but his money goes to HIS seller first, the table price is not said beside a price that
 * seller gave, and «📞 O‘zim bog‘lanaman» turns the question into the seller's own task.
 */
const { queued } = vi.hoisted(() => ({ queued: { jobs: [] as { name: string; data: unknown }[] } }));
vi.mock('@/modules/platform/jobs/boss', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enqueue: async (name: string, data: unknown) => {
    queued.jobs.push({ name, data });
  },
}));

import { db } from '@/modules/platform/db/client';
import { agentConversations, agentDrafts, clients, dealStages, deals, tasks } from '@/modules/platform/db/schema';
import { handoverAllowed } from '@/modules/wms/agent/handover';
import { inboxPress } from '@/modules/wms/agent/inbox-door';
import { SELLER_PRICED } from '@/modules/wms/agent/tools';
import { agentStory, ask, compose, silent, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queued, 'HM');
const DAY = storyDay();
const T = (clock: string) => storyAt(DAY, clock);
let seller = '';
let cashier = '';
let stage = '';

const ownedBy = (id: string) => db.update(clients).set({ salesManagerId: id }).where(eq(clients.id, s.ids.client));
const dropRows = async () => {
  await db.delete(tasks).where(inArray(tasks.createdBy, [s.ids.seat, s.ids.boss, seller]));
  await db.delete(deals).where(eq(deals.clientId, s.ids.client));
};

beforeAll(async () => {
  await s.setup();
  seller = await s.colleague('Sotuvchibek', 'sales_manager');
  cashier = await s.colleague('Kassirbek', 'accountant');
  const [open] = await db.select({ id: dealStages.id }).from(dealStages).where(eq(dealStages.kind, 'open')).orderBy(dealStages.sortOrder).limit(1);
  stage = open!.id;
}, 60_000);
afterEach(async () => {
  await s.end();
  await dropRows();
  await ownedBy(s.ids.seat);
});
afterAll(() => s.teardown(), 60_000);

async function begin(routing: 'topics' | 'pair' = 'topics', owner = seller) {
  await s.begin(T('10:00'), { routing });
  await s.designate('money', [cashier]);
  await ownedBy(owner);
}
/** A price of the seller's own on the customer's open deal, given `days` ago. */
async function priced(days: number, ownerId = seller) {
  const at = new Date(T('10:00').getTime() - days * 86_400_000);
  await db.insert(deals).values({
    code: `HMD${Date.now() % 1e9}`,
    clientId: s.ids.client,
    ownerId,
    stageId: stage,
    title: 'Hikoya',
    quotedAmount: '700',
    quotedCurrency: 'USD',
    quotedAt: at,
    createdBy: seller,
  } as typeof deals.$inferInsert);
}
const estimate = { name: 'yolkira_estimate', input: { weight_ref: 'w1', volume_ref: 'v1' } };
const asksPrice = async () => {
  const says = compose('Yo‘lkira taxminan 800 $ bo‘ladi. Boj va QQS alohida hisoblanadi.', { category: 'price' });
  await s.customer(T('10:00'), `Yiwudan Toshkentga 5 kub 1000 kg yuk bor ${s.tag}, yo‘lkira qancha bo‘ladi?`, s.model([[estimate], [says]]));
  const [d] = await db.select().from(agentDrafts).where(and(eq(agentDrafts.managerUserId, s.ids.seat), eq(agentDrafts.peerId, s.peer)));
  return { tool: s.request(), draft: String(d?.proposedBody ?? '') };
};
const asksMoney = async () => {
  await s.customer(T('10:00'), `Pulim tushdimi ${s.tag}?`, s.model([[ask('Mijozning to‘lovi tushdimi?', '#1', 'money')], [silent()]]));
  await s.passes(T('10:02'));
  return (await s.cases())[0]!;
};

describe('the price', () => {
  it('no price of his seller’s stands: the table is said, and who tells the exact terms', async () => {
    await begin();
    const { tool, draft } = await asksPrice();
    expect(tool).not.toContain(SELLER_PRICED);
    expect(draft).toContain('800 $');
    expect(draft).toContain('Aniq shartlarni menejeringiz Sotuvchibek');
  }, 60_000);

  it('his seller priced him this week: the tool states no figure; a month-old price has worn off', async () => {
    await begin();
    await priced(3);
    expect((await asksPrice()).tool).toContain(SELLER_PRICED);
    await s.end();
    await dropRows();

    await begin();
    await priced(60);
    expect((await asksPrice()).tool).not.toContain(SELLER_PRICED);
  }, 60_000);

  it('the machine’s own customer, an unproven chat, and the shipped routing name no colleague', async () => {
    const cases: [string, () => Promise<void>][] = [
      [s.ids.seat, () => begin('topics', s.ids.seat)],
      [seller, async () => (await begin(), await s.presents(false))],
      [seller, () => begin('pair')],
    ];
    for (const [owner, arrange] of cases) {
      await arrange();
      await priced(3, owner);
      const { tool, draft } = await asksPrice();
      expect(tool).not.toContain(SELLER_PRICED);
      expect(draft).not.toContain('Sotuvchibek');
      await s.end();
      await dropRows();
    }
  }, 90_000);
});

describe('«pulim tushdimi?»', () => {
  it('goes to his seller and not to the cashier; silence climbs to the pair', async () => {
    await begin();
    const c = await asksMoney();
    expect((await s.routes(c.id)).map((r) => [r.userId, r.step])).toEqual([[seller, 'seller']]);
    expect(await s.casePhone(c.id, cashier)).toBeNull();
    const card = await s.casePhone(c.id, seller);
    expect(card?.text).toContain('to‘lovi tushdimi');
    expect(card?.payload).toMatchObject({ seller: true });
    await s.passes(T('10:25'));
    expect((await s.routes(c.id)).map((r) => r.userId)).toContain(s.ids.boss);
    expect((await s.routes(c.id)).map((r) => r.userId)).not.toContain(cashier);
  }, 90_000);

  it('the machine’s own customer: the cashier, as before', async () => {
    await begin('topics', s.ids.seat);
    const c = await asksMoney();
    expect((await s.routes(c.id)).map((r) => [r.userId, r.step])).toEqual([[cashier, 'first']]);
  }, 60_000);

  it('«O‘zim bog‘lanaman»: his task, the customer told by name; a second press and a stranger’s make nothing', async () => {
    await begin();
    const c = await asksMoney();
    expect((await s.does(T('10:03'), () => inboxPress(cashier, 'sc', c.id, undefined, T('10:03')))).reply).toBeUndefined();
    const out = await s.does(T('10:04'), () => inboxPress(seller, 'sc', c.id, undefined, T('10:04')));
    expect(out).toMatchObject({ toast: '📞 Sizda', closeButtons: true });
    expect(await s.does(T('10:05'), () => inboxPress(seller, 'sc', c.id, undefined, T('10:05')))).toMatchObject({ toast: 'Topshiriq allaqachon sizda' });
    await s.passes(T('10:08'));

    const mine = await db.select().from(tasks).where(eq(tasks.assigneeId, seller));
    expect(mine).toMatchObject([{ origin: 'agent', status: 'open' }]);
    expect(mine[0]!.note).toContain('Pulim tushdimi');
    expect((await s.cases())[0]).toMatchObject({ id: c.id, kind: 'handover', status: 'open' });
    expect(out.reply).not.toContain('⚠️');
    expect(s.sent.filter((m) => m.body.includes('Sotuvchibek') && m.body.includes('bog‘lanadi'))).toHaveLength(1);
    // It is his now: nothing climbs over a call he has taken.
    await s.passes(T('10:40'));
    expect((await s.routes(c.id)).filter((r) => r.closedAt === null).map((r) => r.userId)).toEqual([seller]);
  }, 90_000);
});

it('a chat a person holds hands nothing over', async () => {
  await begin();
  await asksMoney();
  const chat = { managerUserId: s.ids.seat, peerId: s.peer };
  expect(await handoverAllowed(chat, db)).toEqual({ ok: true });
  await db
    .insert(agentConversations)
    .values({ ...chat, humanUntil: T('12:00') })
    .onConflictDoUpdate({ target: [agentConversations.managerUserId, agentConversations.peerId], set: { humanUntil: T('12:00') } });
  expect(await handoverAllowed(chat, db)).toEqual({ ok: false, refusal: 'taken_over' });
}, 60_000);
