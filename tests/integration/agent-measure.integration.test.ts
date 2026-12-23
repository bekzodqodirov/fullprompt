import 'dotenv/config';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import {
  agentAutoVerdicts,
  agentCases,
  agentConfig,
  agentDesignations,
  agentDrafts,
  agentOutbox,
  agentRuns,
  agentWeeklyReports,
  clients,
  leadStages,
  leads,
  notifications,
  roles,
  settings,
  tgMessages,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { actorGrants } from '@/modules/platform/rbac/authorize';
import { __forgetAgentMeasureReady, __pretendAgentMeasureBehind, __restoreAgentConfig, readAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { agentKpi, agentKpiForReport } from '@/modules/wms/agent/kpi';
import { sendWeeklyReport } from '@/modules/wms/agent/weekly';
import { companyMoneySight } from '@/modules/wms/finance/scope';
import { receiveStamped, removeStamped } from '../fixtures/stamped-cargo';
import { dropDrainKicksSince } from './drain-kicks';

/**
 * The AI measured against the real tables (stage 9 P1/P2): every query runs, each figure is a LITERAL of what was
 * written, the Monday report goes once and its bracket is the number that was stored.
 *
 * Clocks are literals: the week is 9-15 November 2026 (Monday-Sunday), the report leaves on the 16th at 09:10
 * Tashkent. The config, the topic and the seat are CONFIGURATION (#183) and are put back.
 */
const SUFFIX = String(Date.now()).slice(-6);
const KICKS_FROM = new Date().toISOString();
const WEEK = { dan: '2026-11-09', gacha: '2026-11-15' };
const WEEKS = ['2026-11-09', '2026-11-16'];
const MONDAY = new Date('2026-11-16T04:10:00Z');
const NEXT_MONDAY = new Date('2026-11-23T04:10:00Z');
const TUESDAY = new Date('2026-11-10T07:00:00Z');

const ids = { holder: '', seat: '', boss: '', deputy: '', client: '' };
let superRoleId = '';
let configSnapshot: AgentConfig | null = null;
let topicSnapshot: (typeof agentDesignations.$inferSelect)[] = [];
let seatSnapshot: (typeof settings.$inferSelect) | undefined;
let weeksSnapshot: (typeof agentWeeklyReports.$inferSelect)[] = [];
const madeReceipts: string[] = [];
const madeLeads: string[] = [];
let peer = BigInt(`61${SUFFIX}00`);
let tg = 21_000n;
let random = BigInt(`61${SUFFIX}000`);

async function minted(label: string, n: number): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99897${SUFFIX}${String(n).padStart(2, '0')}`, fullName: `Olchov ${label} ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  return u!.id;
}

async function said(who: bigint, direction: 'in' | 'out', at: Date): Promise<bigint> {
  tg += 1n;
  await db.insert(tgMessages).values({ clientId: ids.client, managerUserId: ids.holder, peerId: who, tgMessageId: tg, direction, body: 'gap', sentAt: at });
  return tg;
}

/** The customer writes, and the machine's own reply reaches him `waitSec` later. */
async function talk(at: Date, waitSec: number, opts: { machine?: boolean; asks?: boolean } = {}): Promise<bigint> {
  peer += 1n;
  const anchor = opts.asks === false ? null : await said(peer, 'in', at);
  await reply(peer, new Date(at.getTime() + waitSec * 1000), anchor, opts.machine ?? true);
  return peer;
}

async function reply(who: bigint, at: Date, anchor: bigint | null, machine: boolean): Promise<void> {
  const [draft] = await db
    .insert(agentDrafts)
    .values({ managerUserId: ids.holder, peerId: who, clientId: ids.client, anchorTgMessageId: anchor ?? 1n, proposedBody: 'javob', status: 'approved', decidedAt: at, decidedBy: ids.holder, createdAt: at })
    .returning({ id: agentDrafts.id });
  if (machine) {
    await db
      .insert(agentAutoVerdicts)
      .values({ draftId: draft!.id, managerUserId: ids.holder, peerId: who, eligible: true, state: 'pressed', dueAt: at, pressedAt: at });
  }
  tg += 1n;
  random += 1n;
  await db.insert(agentOutbox).values({
    draftId: draft!.id,
    managerUserId: ids.holder,
    peerId: who,
    clientId: ids.client,
    body: 'javob',
    randomId: random,
    answersTgMessageId: anchor ?? 1n,
    tgMessageId: tg,
    status: 'sent',
    sentAt: at,
    queuedBy: ids.holder,
  });
  // Its own copy in the thread, as the listener writes it: never a person's line.
  await db.insert(tgMessages).values({ clientId: ids.client, managerUserId: ids.holder, peerId: who, tgMessageId: tg, direction: 'out', body: 'javob', sentAt: at });
}

async function cargo(m3: number, receivedAt: Date): Promise<void> {
  const made = await receiveStamped({ clientId: ids.client, actorId: ids.holder, sellerId: ids.seat, m3, kg: m3 * 100, receivedAt });
  madeReceipts.push(made.receiptId);
}

const reportsTo = (userId: string) =>
  db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentWeekly')))
    .orderBy(notifications.createdAt, notifications.id)
    .then((rows) => rows.map((row) => (row.payload as { text: string }).text));

async function clean(): Promise<void> {
  await db.delete(agentCases).where(eq(agentCases.managerUserId, ids.holder));
  await db.delete(agentOutbox).where(eq(agentOutbox.managerUserId, ids.holder));
  await db.delete(agentAutoVerdicts).where(eq(agentAutoVerdicts.managerUserId, ids.holder));
  await db.delete(agentDrafts).where(eq(agentDrafts.managerUserId, ids.holder));
  await db.delete(agentRuns).where(eq(agentRuns.managerUserId, ids.holder));
  await db.delete(tgMessages).where(eq(tgMessages.managerUserId, ids.holder));
  await db.delete(agentWeeklyReports).where(inArray(agentWeeklyReports.week, WEEKS));
  await db.delete(notifications).where(inArray(notifications.userId, [ids.holder, ids.boss, ids.deputy]));
  if (madeLeads.length > 0) await db.delete(leads).where(inArray(leads.id, madeLeads.splice(0)));
  if (madeReceipts.length > 0) await removeStamped(madeReceipts.splice(0));
}

beforeAll(async () => {
  process.env.APP_URL = process.env.APP_URL ?? 'https://gsrwms.uz';
  configSnapshot = await readAgentConfig();
  topicSnapshot = await db.select().from(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  [seatSnapshot] = await db.select().from(settings).where(eq(settings.key, 'agent_seat_user_id'));
  weeksSnapshot = await db.select().from(agentWeeklyReports).where(inArray(agentWeeklyReports.week, WEEKS));
  ids.holder = await minted('akkaunt', 1);
  ids.seat = await minted('orin', 2);
  ids.boss = await minted('rahbar', 3);
  ids.deputy = await minted('orinbosar', 4);
  superRoleId = (await db.query.roles.findFirst({ where: eq(roles.code, 'super_admin') }))!.id;
  await db.insert(userRoles).values({ userId: ids.boss, roleId: superRoleId });
  const [client] = await db
    .insert(clients)
    .values({ clientCode: `OL${SUFFIX}`, name: `Olchov mijoz ${SUFFIX}`, phones: [`+99896${SUFFIX}71`], salesManagerId: ids.seat })
    .returning({ id: clients.id });
  ids.client = client!.id;
  await db.update(agentConfig).set({ ownerUserId: ids.holder }).where(eq(agentConfig.id, 1));
  await db
    .insert(settings)
    .values({ key: 'agent_seat_user_id', value: ids.seat })
    .onConflictDoUpdate({ target: settings.key, set: { value: ids.seat } });
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  await db.insert(agentDesignations).values([
    { topic: 'supervisor', userId: ids.boss, rank: 1 },
    { topic: 'supervisor', userId: ids.deputy, rank: 2 },
  ]);
});

beforeEach(async () => {
  __forgetAgentMeasureReady();
  await clean();
});

afterAll(async () => {
  __forgetAgentMeasureReady();
  await clean();
  await dropDrainKicksSince(KICKS_FROM);
  if (weeksSnapshot.length > 0) await db.insert(agentWeeklyReports).values(weeksSnapshot);
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  if (topicSnapshot.length > 0) await db.insert(agentDesignations).values(topicSnapshot);
  await db.delete(settings).where(eq(settings.key, 'agent_seat_user_id'));
  if (seatSnapshot) await db.insert(settings).values(seatSnapshot);
  await __restoreAgentConfig(configSnapshot);
  const people = [ids.holder, ids.seat, ids.boss, ids.deputy].filter(Boolean);
  await db.delete(userRoles).where(and(eq(userRoles.roleId, superRoleId), inArray(userRoles.userId, people)));
  await db.update(clients).set({ active: false }).where(eq(clients.id, ids.client));
  await db.update(users).set({ active: false }).where(inArray(users.id, people));
});

describe('the period, as the tables say it', () => {
  it('counts chats by the day, who had a hand in them, and the wait to the first answer', async () => {
    // Twelve alone after 60 s, six the owner pressed after 600 s.
    for (let i = 0; i < 12; i += 1) await talk(TUESDAY, 60);
    for (let i = 0; i < 6; i += 1) await talk(TUESDAY, 600, { machine: false });
    // The machine answered, and later that day a person wrote there too.
    await said(await talk(TUESDAY, 60), 'out', new Date('2026-11-10T09:00:00Z'));
    // The machine answered, and a person was asked about it.
    const asked = await talk(TUESDAY, 60);
    await db.insert(agentCases).values({
      managerUserId: ids.holder,
      peerId: asked,
      clientId: ids.client,
      topic: 'supervisor',
      question: 'Savol',
      anchorTgMessageId: tg,
      askedAt: new Date('2026-11-10T08:00:00Z'),
      status: 'answered',
      answeredAt: new Date('2026-11-10T08:12:00Z'),
      answeredBy: ids.boss,
      answer: 'Javob',
      dedupeKey: `olchov:${SUFFIX}:${asked}`,
    });
    // A reminder nobody answered, and a chat of the week after: neither is a conversation of this week.
    await talk(TUESDAY, 60, { asks: false });
    await talk(new Date('2026-11-15T19:30:00Z'), 60); // 00:30 on Monday the 16th in Tashkent

    const kpi = await agentKpiForReport(WEEK);
    expect(kpi.since).toBe('2026-11-10');
    expect(kpi.conversations).toEqual({ n: 20, alone: 12, aloneShare: { n: 20, value: 60 } });
    expect(kpi.firstAnswer).toEqual({ medianMinutes: { n: 20, value: 1 }, fast: { n: 20, value: 70 } });
    expect(kpi.asked).toEqual({ n: 1, answered: 1, answerMinutes: { n: 1, value: null } });
  });

  it('a second answer in the afternoon is timed from the afternoon’s question', async () => {
    for (let i = 0; i < 20; i += 1) {
      const who = await talk(TUESDAY, 60);
      const again = await said(who, 'in', new Date('2026-11-11T05:00:00Z'));
      await said(who, 'in', new Date('2026-11-11T05:01:00Z'));
      await reply(who, new Date('2026-11-11T05:03:00Z'), again, true);
    }
    const kpi = await agentKpiForReport({ dan: '2026-11-11', gacha: '2026-11-11' });
    // Three minutes from the first of the two unanswered lines, never a day from the line answered on Tuesday.
    expect(kpi.firstAnswer).toEqual({ medianMinutes: { n: 20, value: 3 }, fast: { n: 20, value: 0 } });
  });

  it('the seat’s cargo is its own cartons of the week, and its leads stand at the step they reached', async () => {
    await talk(TUESDAY, 60);
    await cargo(5, new Date('2026-11-11T07:00:00Z'));
    await cargo(2.5, new Date('2026-11-15T18:30:00Z')); // 23:30 on Sunday in Tashkent: still this week
    await cargo(100, new Date('2026-11-15T19:30:00Z')); // 00:30 on Monday: the next one
    const [stage] = await db.select({ id: leadStages.id }).from(leadStages).where(eq(leadStages.kind, 'open')).orderBy(leadStages.sortOrder).limit(1);
    const rows = await db
      .insert(leads)
      .values([
        { name: `Olchov lid A ${SUFFIX}`, stageId: stage!.id, ownerId: ids.seat, createdAt: TUESDAY },
        { name: `Olchov lid B ${SUFFIX}`, stageId: stage!.id, ownerId: ids.seat, createdAt: TUESDAY, quotedVolumeM3: '3', quotedWeightKg: '400' },
        { name: `Olchov lid C ${SUFFIX}`, stageId: stage!.id, ownerId: ids.seat, createdAt: TUESDAY, clientId: ids.client },
      ])
      .returning({ id: leads.id });
    madeLeads.push(...rows.map((row) => row.id));

    const kpi = await agentKpiForReport(WEEK);
    expect(kpi.results!.ltl).toEqual({ receipts: 2, kg: 750, m3: 7.5 });
    expect(kpi.results!.ftl.receipts).toBe(0);
    // Nothing was charged for the cargo, so nobody has paid for it.
    expect(kpi.funnel!.map((row) => row.n)).toEqual([3, 2, 1, 1, 1, 0]);
    expect(kpi.quality).not.toBeNull();
  });

  it('the cost does not exist for a reader without the company’s money', async () => {
    await talk(TUESDAY, 60);
    const none = await agentKpi(WEEK, null);
    expect('cost' in none).toBe(false);
    const sight = companyMoneySight({ id: ids.boss, ...(await actorGrants(ids.boss)) });
    expect(sight).not.toBeNull();
    expect((await agentKpi(WEEK, sight)).cost).toMatchObject({ won: 0 });
  });

  it('before its first word there is nothing to measure', async () => {
    await cargo(5, new Date('2026-11-11T07:00:00Z'));
    expect(await agentKpiForReport(WEEK)).toMatchObject({ since: null, conversations: null, results: null });
  });
});

describe('the Monday report', () => {
  it('goes once to the pair, the cost to the money reader alone, and its bracket is what was STORED', async () => {
    await talk(TUESDAY, 60);
    await cargo(5, new Date('2026-11-11T07:00:00Z'));
    expect(await sendWeeklyReport(MONDAY)).toBe(2);
    expect(await sendWeeklyReport(new Date('2026-11-16T05:10:00Z'))).toBe(0);
    const [boss] = await reportsTo(ids.boss);
    const [deputy] = await reportsTo(ids.deputy);
    expect(boss).toContain('AI haftasi · 09.11–15.11');
    expect(boss).toContain('5 m³, 500 kg, 1 ta prixod');
    expect(boss).toContain('💵');
    expect(boss).toContain('/suhbatlar/ai/korsatkichlar?davr=otgan-hafta');
    expect(deputy).toContain('💬 Suhbat: 1');
    expect(deputy).not.toMatch(/💵|\$|korsatkichlar/u);

    // A prixod of that week is typed late: last week's number stays the one he was shown.
    await cargo(3, new Date('2026-11-12T07:00:00Z'));
    await talk(new Date('2026-11-17T07:00:00Z'), 60);
    expect(await sendWeeklyReport(NEXT_MONDAY)).toBe(2);
    const second = (await reportsTo(ids.boss))[1]!;
    expect(second).toContain('AI haftasi · 16.11–22.11');
    expect(second).toContain('Undan oldin: 5 m³, 500 kg, 1 ta prixod');
  });

  it('two sweeps at one moment send one report', async () => {
    await talk(TUESDAY, 60);
    const sent = await Promise.all([sendWeeklyReport(MONDAY), sendWeeklyReport(MONDAY)]);
    expect(sent.sort()).toEqual([0, 2]);
    expect(await reportsTo(ids.boss)).toHaveLength(1);
  });

  it('a week in which it was silent sends and stores nothing', async () => {
    await talk(new Date('2026-11-16T03:00:00Z'), 60);
    expect(await sendWeeklyReport(MONDAY)).toBe(0);
    expect(await db.select().from(agentWeeklyReports).where(eq(agentWeeklyReports.week, '2026-11-09'))).toHaveLength(0);
  });

  it('one migration behind: no message and no error', async () => {
    await talk(TUESDAY, 60);
    __pretendAgentMeasureBehind();
    expect(await sendWeeklyReport(MONDAY)).toBe(0);
  });

  it('a week is a Monday, by the table itself', async () => {
    await expect(db.execute(sql`INSERT INTO agent_weekly_reports (week, facts) VALUES ('2026-11-10', '{}'::jsonb)`)).rejects.toThrow();
  });
});
