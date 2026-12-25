import 'dotenv/config';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * STAGE 3b, THE SECOND PART, told as whole conversations: the code writes a figure's or an address's sentence, the
 * model only says where it stands (`{{B1}}`); a wording nobody approved waits for a person; the chat's road is asked
 * before the address goes; the night compares what was sent with what the code had written; and an action caught wrong
 * twice asks again before it acts. With the switch off nothing of it exists.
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
import {
  agentActionRights,
  agentActionSteps,
  agentBlockTexts,
  agentChatRoads,
  agentDrafts,
  agentFactChecks,
  agentOutbox,
  agentTurnBlocks,
  kbFacts,
  notifications,
  settings,
} from '@/modules/platform/db/schema';
import type { AuditContext } from '@/modules/platform/audit/service';
import { templateMd5, templateText } from '@/modules/wms/agent/block-texts';
import type { TemplateKind } from '@/modules/wms/agent/blocks';
import { markCheckSeen, openChecks, runFactCheck } from '@/modules/wms/agent/fact-check';
import { setStopMoney } from '@/modules/wms/agent/guard-settings';
import { agentRowById, sendFactsFor } from '@/modules/wms/agent/outbox-store';
import { purgeAgentChat } from '@/modules/wms/agent/purge';
import { receivingAddressFacts } from '@/modules/wms/agent/kb';
import { restoreStepped, storedRights } from '@/modules/wms/agent/rights';
import { noteMistake } from '@/modules/wms/agent/step-down';
import { setReadyTextsOn, textsWithdrawn, setTextApproval } from '@/modules/wms/agent/ready-texts';
import type { DraftPolicyJson } from '@/modules/wms/agent/types';
import { agentStory, compose, plus, storyAt, storyDay } from '../fixtures/agent-story';

const s = agentStory(queue, 'RT');
const DAY = storyDay();
const T = (clock: string, next = 0) => storyAt(DAY, clock, next);
const MIN = 60_000;
const NEW_KEYS = ['agent_ready_texts', 'agent_stop_money'];

const ctx = (): AuditContext => ({ actorId: s.ids.boss });
let settingsWere: (typeof settings.$inferSelect)[] = [];
let textsWere: (typeof agentBlockTexts.$inferSelect)[] = [];
let rightsWere: (typeof agentActionRights.$inferSelect)[] = [];
let retired: string[] = [];
let warehouse = '';
const ADDRESS = '浙江省义乌市稠城街道测试路88号 3栋 — 13711112222';

beforeAll(async () => {
  await s.setup();
  settingsWere = await db.select().from(settings).where(inArray(settings.key, NEW_KEYS));
  textsWere = await db.select().from(agentBlockTexts);
  rightsWere = await db.select().from(agentActionRights);
  await db.delete(agentBlockTexts);
  await db.delete(agentActionRights);
  await db.delete(settings).where(inArray(settings.key, NEW_KEYS));
  // One warehouse only while this file runs: «Yiwu» has one answer.
  retired = (await receivingAddressFacts()).map((f) => f.id);
  if (retired.length) await db.update(kbFacts).set({ retiredAt: new Date() }).where(inArray(kbFacts.id, retired));
  const [w] = await db
    .insert(kbFacts)
    .values({
      scope: 'general',
      kind: 'fact',
      question: 'Yiwu (Ivu) ombori manzili qanday?',
      answer: ADDRESS,
      source: 'owner',
      sourceRef: { seed: 'china_address_test@1' },
      approvedAt: new Date(),
      approvedBy: s.ids.boss,
    })
    .returning({ id: kbFacts.id });
  warehouse = w!.id;
}, 60_000);

afterEach(async () => {
  await db.delete(agentChatRoads).where(eq(agentChatRoads.managerUserId, s.ids.seat));
  await db.delete(agentActionSteps).where(inArray(agentActionSteps.action, ['tell_avia_price', 'tell_china_address']));
  await db.delete(agentActionRights);
  await db.delete(agentBlockTexts);
  await db.delete(settings).where(inArray(settings.key, NEW_KEYS));
  s.end();
});

afterAll(async () => {
  s.end();
  await db.delete(kbFacts).where(eq(kbFacts.id, warehouse));
  if (retired.length) await db.update(kbFacts).set({ retiredAt: null }).where(inArray(kbFacts.id, retired));
  if (textsWere.length) await db.insert(agentBlockTexts).values(textsWere);
  if (rightsWere.length) await db.insert(agentActionRights).values(rightsWere);
  if (settingsWere.length) await db.insert(settings).values(settingsWere);
  await s.teardown();
}, 60_000);

const approve = (kind: TemplateKind, yes = true) =>
  setTextApproval(s.boss, { kind, locale: 'uz', seen: templateMd5(kind, 'uz'), approve: yes }, ctx());
const blocksOf = (draftId: string) => db.select().from(agentTurnBlocks).where(eq(agentTurnBlocks.draftId, draftId));
const codesOf = (d: { policy: unknown }) =>
  [...((d.policy as DraftPolicyJson).blocks ?? []), ...((d.policy as DraftPolicyJson).warnings ?? [])].map((h) => h.code);

/** The customer asks the flight's price; the model places the code's sentence where the figure goes. */
async function asksFlight(when: Date, body: string | string[]) {
  await s.customer(
    when,
    `Guanchjoudan aviada 30 kg kiyim yubormoqchiman, narxi qancha ${s.tag}?`,
    s.model([[{ name: 'avia_estimate', input: { weight_ref: 'w1' } }], [compose(body as string, { category: 'price' })]]),
  );
  const [d] = await db.select().from(agentDrafts).where(and(eq(agentDrafts.managerUserId, s.ids.seat), eq(agentDrafts.peerId, s.peer), sql`${agentDrafts.policy} ? 'blocks'`)).orderBy(sql`${agentDrafts.createdAt} DESC`).limit(1);
  return d!;
}

describe('off: as it was', () => {
  it('the model’s own words go, no row of the new kind is written', async () => {
    await s.begin(T('10:00'));
    const QUOTE = 'Toshkentgacha avia 30 kg — taxminan $510. Muddat taxminan 3-5 kun. Boj va QQS alohida.';
    const d = await asksFlight(T('10:00'), QUOTE);
    await s.passes(plus(T('10:00'), 10 * MIN), { dense: 12 });
    expect(s.sent.map((m) => m.body)).toEqual([QUOTE]);
    expect(await blocksOf(d.id)).toEqual([]);
    expect(s.request()).not.toContain('B1');
    expect(await runFactCheck(T('08:20', 1), DAY)).toEqual({ told: 0, wrong: 0 });
  });
});

describe('on: the code writes the sentence, the person approves the wording', () => {
  it('a wording nobody approved waits for a person', async () => {
    await s.begin(T('10:00'));
    await setReadyTextsOn(s.boss, true, ctx());
    const d = await asksFlight(T('10:00'), '{{B1}}');
    expect(d.proposedBody).toContain('30 kg');
    expect(d.proposedBody).toContain('510');
    expect(d.proposedBody).not.toContain('{{');
    expect(codesOf(d)).toContain('text_unapproved');
    await s.passes(plus(T('10:00'), 10 * MIN), { dense: 12 });
    // The customer hears that he is being answered — never the figure.
    expect(s.sent.map((m) => m.body).join()).not.toContain('510');
  });

  it('only the top person approves, and only the wording he was shown', async () => {
    const seen = templateMd5('price_avia', 'uz');
    const stranger = { ...s.boss, roles: ['sales_manager'] };
    await expect(setTextApproval(stranger, { kind: 'price_avia', locale: 'uz', seen, approve: true }, ctx())).rejects.toThrow('forbidden');
    await expect(setReadyTextsOn(stranger, true, ctx())).rejects.toThrow('forbidden');
    await expect(setTextApproval(s.boss, { kind: 'price_avia', locale: 'uz', seen: 'other', approve: true }, ctx())).rejects.toThrow('text_changed');
    expect(await approve('price_avia')).toBe(true);
    expect(await approve('price_avia')).toBe(false);
  });

  it('approved: it goes by itself; the night finds nothing — then a changed text, twice, takes the right down', async () => {
    await s.begin(T('10:00'));
    await setReadyTextsOn(s.boss, true, ctx());
    await approve('price_avia');
    const d = await asksFlight(T('10:00'), '{{B1}}');
    expect(codesOf(d)).toEqual([]);
    await s.passes(plus(T('10:00'), 10 * MIN), { dense: 12 });
    expect(s.sent.map((m) => m.body)).toEqual([d.proposedBody]);
    const [block, ...more] = await blocksOf(d.id);
    expect(more).toEqual([]);
    expect(block).toMatchObject({ kind: 'price_avia', tool: 'avia_estimate', peerId: s.peer });
    expect(block!.textId).not.toBeNull();

    const morning = T('08:20', 1);
    expect(await runFactCheck(morning, DAY)).toEqual({ told: 1, wrong: 0 });
    // Asked twice, it answers once.
    expect(await runFactCheck(morning, DAY)).toEqual({ told: 0, wrong: 0 });
    expect(await db.select().from(agentActionSteps).where(eq(agentActionSteps.action, 'tell_avia_price'))).toEqual([]);

    // Something changed the text on its way to the customer.
    await db.delete(agentFactChecks).where(eq(agentFactChecks.blockId, block!.id));
    await db.update(agentOutbox).set({ body: sql`replace(${agentOutbox.body}, '510', '410')` }).where(eq(agentOutbox.draftId, d.id));
    expect(await runFactCheck(morning, DAY)).toEqual({ told: 1, wrong: 1 });
    const viewer = { id: s.ids.boss, roles: s.boss.roles, permissions: s.boss.permissions };
    const mine = async () => (await openChecks(viewer, 100)).rows.filter((r) => r.day === DAY);
    const found = await mine();
    expect(found.map((r) => r.action)).toEqual(['tell_avia_price']);
    expect(await db.select().from(notifications).where(and(eq(notifications.type, 'AgentSignal'), sql`${notifications.payload}::text LIKE '%Tungi tekshiruv%'`, inArray(notifications.userId, [s.ids.boss, s.ids.seat])))).not.toEqual([]);
    // One mistake with a price is not yet a habit.
    expect((await storedRights()).get('tell_avia_price')).toBeUndefined();
    expect(await markCheckSeen({ id: s.ids.deputy, roles: ['sales_manager'] }, found[0]!.id)).toBe('forbidden');
    expect(await markCheckSeen(s.boss, found[0]!.id)).toBe('ok');
    expect(await markCheckSeen(s.boss, found[0]!.id)).toBe('already');
    expect(await mine()).toEqual([]);

    // The second, in another reply, marked by a person.
    await s.customer(
      T('11:00'),
      `Yana 40 kg kiyim bor, aviada narxi qancha ${s.tag}?`,
      s.model([[{ name: 'avia_estimate', input: { weight_ref: 'w1' } }], [compose('{{B1}}', { category: 'price' })]]),
    );
    await s.passes(T('11:10'), { dense: 12 });
    expect(s.sent).toHaveLength(2);
    const second = (await s.outbox()).at(-1)!.draftId!;
    expect(await noteMistake({ draftId: second, source: 'feedback', by: s.ids.boss, person: true }, T('11:20'))).toBe('tell_avia_price');
    expect((await storedRights()).get('tell_avia_price')).toBe('sorab');
    const [step] = await db.select().from(agentActionSteps).where(eq(agentActionSteps.action, 'tell_avia_price'));
    expect(step).toMatchObject({ reason: 'mistakes', hadChoice: false, restoredAt: null });
    const told = await db.select().from(notifications).where(and(eq(notifications.type, 'AgentForcedOff'), eq(notifications.userId, s.ids.boss)));
    expect(told.some((n) => JSON.stringify(n.payload).includes('Avia narxini aytish'))).toBe(true);

    // Now the same quote waits for him — until he gives the right back.
    await s.customer(
      T('11:30'),
      `Yana 50 kg kiyim bor, aviada narxi qancha ${s.tag}?`,
      s.model([[{ name: 'avia_estimate', input: { weight_ref: 'w1' } }], [compose('{{B1}}', { category: 'price' })]]),
    );
    await s.passes(T('11:40'), { dense: 12 });
    expect(s.sent).toHaveLength(2);
    await restoreStepped(s.boss, 'tell_avia_price', ctx());
    expect((await storedRights()).get('tell_avia_price')).toBeUndefined();
  });

  it('a wording withdrawn while the reply was counting down is not sent', async () => {
    await s.begin(T('10:00'));
    await setReadyTextsOn(s.boss, true, ctx());
    await approve('price_avia');
    const d = await asksFlight(T('10:00'), '{{B1}}');
    expect(codesOf(d)).toEqual([]);
    expect(await textsWithdrawn(d.id)).toBe(false);
    await approve('price_avia', false);
    expect(await textsWithdrawn(d.id)).toBe(true);
    await s.passes(plus(T('10:00'), 10 * MIN), { dense: 12 });
    expect(s.sent.filter((m) => m.body.includes('510'))).toEqual([]);
  });
});

describe('the address goes after the road is known', () => {
  const ASKS = [[{ name: 'receiving_address', input: { city_ref: '#1' } }], [compose('{{B1}}')]];

  async function start(flight = false) {
    await s.begin(T('10:00'));
    await setReadyTextsOn(s.boss, true, ctx());
    await approve('road_question');
    await approve('address_cn');
    await s.customer(T('10:00'), `Yiwudagi sklad manzilini bering${flight ? ', aviada jo‘nataman' : ''} ${s.tag}`, s.model(ASKS as never));
    await s.passes(T('10:10'), { dense: 12 });
  }
  const road = async () => (await db.select().from(agentChatRoads).where(and(eq(agentChatRoads.managerUserId, s.ids.seat), eq(agentChatRoads.peerId, s.peer))))[0];

  it('asked, answered «avto», given word for word', async () => {
    await start();
    expect(s.sent.map((m) => m.body)).toEqual([templateText('road_question', 'uz')]);
    expect(await road()).toMatchObject({ status: 'asked' });
    await s.customer(T('10:20'), 'avto', s.model(ASKS as never));
    await s.passes(T('10:30'), { dense: 12 });
    expect(await road()).toMatchObject({ status: 'confirmed', road: 'road' });
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1]!.body).toContain(ADDRESS);

    // The customer’s chat is removed: what the new layer kept of it goes too.
    await purgeAgentChat(s.ids.seat, s.peer);
    expect(await road()).toBeUndefined();
    expect(await db.select().from(agentTurnBlocks).where(eq(agentTurnBlocks.peerId, s.peer))).toEqual([]);
  });

  it('a flight never gets the truck’s address', async () => {
    await start(true);
    expect(s.sent.map((m) => m.body).join()).not.toContain('测试路');
    expect((await s.outbox()).map((o) => o.body).join()).not.toContain('测试路');
  });
});

describe('«Narxlarni to‘xtatish»', () => {
  it('a machine’s price already on its way is not sent; one a person pressed goes', async () => {
    await s.begin(T('10:00'));
    await setReadyTextsOn(s.boss, true, ctx());
    await approve('price_avia');
    await asksFlight(T('10:00'), '{{B1}}');
    await s.passes(plus(T('10:00'), 10 * MIN), { dense: 12 });
    const [row] = await s.outbox();
    const facts = async () => (await sendFactsFor((await agentRowById(row!.id))!, T('10:05'), { accountId: s.ids.account, caughtUp: () => true, random: () => 0 } as never)).moneyStopped;
    expect(await facts()).toBe(false);
    await setStopMoney(s.boss, s.ids.seat, true, ctx());
    expect(await facts()).toBe(true);
    await db.execute(sql`UPDATE agent_action_uses SET released_by = 'person' WHERE draft_id = ${row!.draftId}::uuid`);
    expect(await facts()).toBe(false);
  });
});
