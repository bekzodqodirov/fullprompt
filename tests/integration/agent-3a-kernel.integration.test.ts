import 'dotenv/config';
import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Stage 3a's kernel against a real database: the ONE writer of `agent_case_routes` (two sweeps never call one person
 * twice; an answer and «menga tegishli emas» at the same moment have one winner; every way a case leaves `open` closes
 * its places), the calculators' turn, the facts `routePlan` judges, the settings' readers and «AI qutisi».
 *
 * Settings, designations and agent_config are CONFIGURATION (#183): put back in afterAll. Clocks are literals (#1790)
 * except where the database's own `now()` is the thing read.
 */
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));

import { db } from '@/modules/platform/db/client';
import {
  agentCaseRoutes,
  agentCases,
  agentConfig,
  agentDesignations,
  agentSignalAcks,
  agentSignals,
  notifications,
  roles,
  settings,
  telegramLinks,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { actorGrants } from '@/modules/platform/rbac/authorize';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import {
  SETTING_DEFAULTS,
  readAgentCaseOpenCap,
  readAgentComplaintRemindMinutes,
  readAgentRouting,
  readAgentSellerPriceDays,
  readAgentTakeoverAsk,
} from '@/modules/platform/settings/service';
import {
  answerCase,
  closeCasesOfTakenChat,
  expireUnansweredCases,
  mintAnswerToken,
  openCase,
  reopenAnsweredCase,
} from '@/modules/wms/agent/cases';
import {
  __forgetAgentInboxReady,
  __pretendAgentInboxBehind,
  __restoreAgentConfig,
  readAgentConfig,
  type AgentConfig,
} from '@/modules/wms/agent/config';
import { INBOX_KINDS, inboxCounts, inboxFor } from '@/modules/wms/agent/inbox';
import {
  dueRoutes,
  claimRoute,
  openRouteCounts,
  openRouteOf,
  openRoutes,
  openRoutesOf,
  releaseRoute,
  unclaimRoute,
} from '@/modules/wms/agent/routes';
import { nextCaseAssigneeInTx, routeFacts, routePlan, type RouteQuestion } from '@/modules/wms/agent/routing';
import { setAskSettings } from '@/modules/wms/agent/signal-settings';

const SUFFIX = String(Date.now()).slice(-6);
const NOW = new Date('2026-12-16T06:00:00Z');
const LATER = new Date('2026-12-16T06:20:00Z');
const PAST = new Date('2026-12-16T05:00:00Z');
const ASK_KEYS = [
  'agent_routing',
  'agent_case_open_cap',
  'agent_complaint_remind_minutes',
  'agent_takeover_ask',
  'agent_seller_price_days',
] as const;
const ids = { seat: '', boss: '', a: '', b: '', c: '', outsider: '' };
let peer = BigInt(`61${SUFFIX}00`);
let configWas: AgentConfig | null = null;
let designationsWas: (typeof agentDesignations.$inferSelect)[] = [];
const settingsWas = new Map<string, unknown>();

/** Labels are nobody's words: an active colleague called «birinchi» makes that word a staff name (G6) in every other suite. */
async function minted(label: string, n: number, role: string | null): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99879${SUFFIX}${n}`, fullName: `Quti ${label} ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  if (role) {
    const r = await db.query.roles.findFirst({ where: eq(roles.code, role) });
    await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
  }
  await db.insert(telegramLinks).values({ userId: u!.id, telegramChatId: `79${SUFFIX}${n}`, status: 'linked' } as never);
  return u!.id;
}

async function rawSetting(key: string): Promise<unknown> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  return row ? row.value : null;
}
async function putSetting(key: string, value: unknown): Promise<void> {
  if (value === null) await db.delete(settings).where(eq(settings.key, key));
  else await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}
async function designate(topic: string, people: readonly string[]): Promise<void> {
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, topic));
  if (people.length) await db.insert(agentDesignations).values(people.map((userId, i) => ({ topic, userId, rank: i + 1 })));
}

/** An open case in a chat of its own, with these people's places on it (due an hour ago unless said). */
async function caseWith(
  people: readonly string[],
  over: { kind?: 'question' | 'complaint'; topic?: 'customs' | 'money'; question?: string; notifyAfter?: Date; managerUserId?: string } = {},
): Promise<{ id: string; peerId: bigint; managerUserId: string }> {
  peer += 1n;
  const managerUserId = over.managerUserId ?? ids.seat;
  const opened = await openCase({
    managerUserId,
    peerId: peer,
    clientId: null,
    leadId: null,
    kind: over.kind ?? 'question',
    topic: over.topic ?? 'customs',
    question: over.question ?? 'Telefon chexoliga sertifikat kerakmi?',
    anchorTgMessageId: 1n,
    burstSeenAt: NOW,
    runId: null,
    dedupeKey: `quti-${peer}`,
  });
  if (!opened.ok) throw new Error(opened.refusal);
  await db.transaction((tx) =>
    openRoutes(opened.caseId, people.map((userId) => ({ userId, step: 'first' as const, notifyAfter: over.notifyAfter ?? PAST })), tx),
  );
  return { id: opened.caseId, peerId: peer, managerUserId };
}
const routesOf = (caseId: string) => db.select().from(agentCaseRoutes).where(eq(agentCaseRoutes.caseId, caseId));
const statusOf = async (caseId: string) =>
  (await db.select({ s: agentCases.status }).from(agentCases).where(eq(agentCases.id, caseId)))[0]!.s;
const viewerOf = async (id: string) => {
  const g = await actorGrants(id);
  return { id, roles: [...g.roles], permissions: g.permissions as ReadonlySet<string> };
};
async function clear(): Promise<void> {
  await db.delete(agentCases).where(inArray(agentCases.managerUserId, Object.values(ids)));
  await db.delete(agentSignals).where(like(agentSignals.dedupeKey, `quti-${SUFFIX}%`));
}

beforeAll(async () => {
  configWas = await readAgentConfig();
  designationsWas = await db.select().from(agentDesignations);
  for (const k of [...ASK_KEYS, AGENT_SEAT_KEY]) settingsWas.set(k, await rawSetting(k));
  ids.seat = await minted('AI raqami', 81, null);
  ids.boss = await minted('rahbar', 82, 'super_admin');
  // Never an everyday word: policy G6 warns on ONE word of a colleague's name, so «Quti birinchi», left able to sign in by
  // an interrupted run of this file, held every later reply saying «birinchi» — three red tests in agent-auto that read
  // as a clock fault.
  ids.a = await minted('Kutilgan', 83, null);
  ids.b = await minted('Kuttirgan', 84, null);
  ids.c = await minted('Kuzatgan', 85, null);
  ids.outsider = await minted('begona', 86, null);
});

beforeEach(async () => {
  __forgetAgentInboxReady();
  await clear();
  await db.delete(agentDesignations);
  await designate('supervisor', [ids.boss]);
  await putSetting(AGENT_SEAT_KEY, ids.seat);
  for (const k of ASK_KEYS) await putSetting(k, null);
  await db.update(agentConfig).set({ mode: 'off', ownerUserId: ids.seat }).where(eq(agentConfig.id, 1));
});

afterAll(async () => {
  __forgetAgentInboxReady();
  await clear();
  const all = Object.values(ids).filter(Boolean);
  await db.delete(agentDesignations);
  if (designationsWas.length) await db.insert(agentDesignations).values(designationsWas);
  for (const [k, v] of settingsWas) await putSetting(k, v);
  await __restoreAgentConfig(configWas);
  await db.delete(notifications).where(inArray(notifications.userId, all));
  await db.delete(telegramLinks).where(inArray(telegramLinks.userId, all));
  await db.delete(userRoles).where(inArray(userRoles.userId, all));
  await db.update(users).set({ active: false }).where(inArray(users.id, all));
});

describe('the one writer of the places (routes.ts)', () => {
  it('two sweeps at once call each person once; an hour that has not come is nobody’s', async () => {
    const c = await caseWith([ids.a, ids.b]);
    const early = await caseWith([ids.c], { notifyAfter: LATER });
    // 3a P1: the claim moved from one statement over many rows to `claimRoute` per person, taken under the CASE's lock
    // (the lock order of routes.ts). Both sweeps read the same due list; each person is still called by one of them.
    const sweep = async () => {
      const called: string[] = [];
      for (const r of await dueRoutes(NOW, 500, db, c.id)) {
        await db.transaction(async (tx) => {
          await tx.select({ id: agentCases.id }).from(agentCases).where(eq(agentCases.id, r.caseId)).for('update');
          if (await claimRoute(r.id, NOW, tx)) called.push(r.userId);
        });
      }
      return called;
    };
    const [one, two] = await Promise.all([sweep(), sweep()]);
    expect([...one, ...two].sort()).toEqual([ids.a, ids.b].sort());
    expect(await dueRoutes(NOW, 500, db, c.id)).toEqual([]);
    expect(await dueRoutes(NOW, 500, db, early.id)).toEqual([]);
    expect((await routesOf(early.id))[0]!.notifiedAt).toBeNull();
  });

  it('one route claimed by two presses at once: one of them calls, and a failed call is given back once', async () => {
    const c = await caseWith([ids.a]);
    const id = (await routesOf(c.id))[0]!.id;
    const claim = () => db.transaction((tx) => claimRoute(id, NOW, tx));
    const got = await Promise.all([claim(), claim(), claim()]);
    expect(got.filter(Boolean)).toHaveLength(1);
    // Somebody else's stamp is not ours to take back.
    await unclaimRoute(id, LATER, db);
    expect(await claim()).toBeNull();
    await unclaimRoute(id, NOW, db);
    expect(await claim()).not.toBeNull();
  });

  it('a person is on a case once for its whole life — not called again after he gave it back', async () => {
    const c = await caseWith([ids.a]);
    const again = (userId: string) =>
      db.transaction((tx) => openRoutes(c.id, [{ userId, step: 'climb', notifyAfter: NOW }], tx));
    expect(await again(ids.a)).toEqual([]);
    expect(await db.transaction((tx) => releaseRoute(c.id, ids.a, NOW, tx))).toBe(true);
    expect(await db.transaction((tx) => releaseRoute(c.id, ids.a, NOW, tx))).toBe(false);
    expect(await again(ids.a)).toEqual([]);
    expect(await again(ids.b)).toEqual([ids.b]);
    expect((await openRoutesOf(c.id, db)).map((r) => r.userId)).toEqual([ids.b]);
    expect(await openRouteOf(c.id, ids.a, db)).toBeNull();
    expect((await openRouteCounts([ids.a, ids.b], db)).get(ids.b)).toBe(1);
  });

  it('an answer and a «not mine» at one moment: whichever is second finds the case as the first left it', async () => {
    for (let i = 0; i < 6; i++) {
      const c = await caseWith([ids.a, ids.b]);
      const [answered, released] = await Promise.all([
        answerCase(c.id, { by: ids.a, text: 'Kerak emas', token: mintAnswerToken(), now: NOW }),
        db.transaction((tx) => releaseRoute(c.id, ids.b, NOW, tx)),
      ]);
      expect(answered).not.toBeNull();
      const rows = await routesOf(c.id);
      expect(rows.every((r) => r.closedAt !== null)).toBe(true);
      expect(rows.find((r) => r.userId === ids.a)!.answeredAt).toEqual(NOW);
      const b = rows.find((r) => r.userId === ids.b)!;
      expect(b.answeredAt).toBeNull();
      expect(b.releasedAt !== null).toBe(released);
    }
  });

  it('the answer closes every place; an unwritten reply opens them again, but not the one given back', async () => {
    const c = await caseWith([ids.a, ids.b, ids.c]);
    await db.transaction((tx) => releaseRoute(c.id, ids.c, NOW, tx));
    const token = mintAnswerToken();
    // The supervisor answers over their heads: nobody's place says HE answered.
    await answerCase(c.id, { by: ids.boss, text: 'Kerak emas', token, now: NOW });
    expect((await routesOf(c.id)).filter((r) => r.answeredAt)).toHaveLength(0);
    expect(await openRoutesOf(c.id, db)).toEqual([]);
    expect(await db.transaction((tx) => openRoutes(c.id, [{ userId: ids.outsider, step: 'climb', notifyAfter: NOW }], tx))).toEqual([]);
    expect(await reopenAnsweredCase(c.id, token, LATER)).toBe('reopened');
    expect((await openRoutesOf(c.id, db)).map((r) => r.userId).sort()).toEqual([ids.a, ids.b].sort());
  });

  it('🙋 on the chat and the week’s end close the places with the case', async () => {
    const taken = await caseWith([ids.a]);
    await db.transaction((tx) => closeCasesOfTakenChat(tx, taken, NOW));
    const old = await caseWith([ids.b]);
    await db.update(agentCases).set({ askedAt: new Date('2025-01-02T00:00:00Z') }).where(eq(agentCases.id, old.id));
    await expireUnansweredCases(new Date('2025-01-03T00:00:00Z'), NOW);
    expect([await statusOf(taken.id), await statusOf(old.id)]).toEqual(['closed', 'expired']);
    for (const c of [taken, old]) expect(await openRoutesOf(c.id, db)).toEqual([]);
  });

  it('one migration behind: a case lives as in 1b — answered, reopened, with no place read or written', async () => {
    __pretendAgentInboxBehind();
    const c = await caseWith([ids.a]);
    const token = mintAnswerToken();
    expect(await answerCase(c.id, { by: ids.boss, text: 'Ha', token, now: NOW })).not.toBeNull();
    expect(await reopenAnsweredCase(c.id, token, NOW)).toBe('reopened');
    expect(await db.transaction((tx) => dueRoutes(NOW, 5, tx))).toEqual([]);
    __forgetAgentInboxReady();
    expect(await routesOf(c.id)).toEqual([]);
  });
});

describe('whose turn, and the facts of a plan', () => {
  it('three questions at once go to three calculators', async () => {
    const cases = await Promise.all([1, 2, 3].map(() => caseWith([])));
    const pool = [ids.a, ids.b, ids.c];
    const got = await Promise.all(
      cases.map((c) =>
        db.transaction(async (tx) => {
          const who = await nextCaseAssigneeInTx(tx, pool);
          await openRoutes(c.id, [{ userId: who!, step: 'first', notifyAfter: NOW }], tx);
          return who;
        }),
      ),
    );
    expect([...got].sort()).toEqual([...pool].sort());
  });

  const ask = (over: Partial<RouteQuestion> = {}): RouteQuestion => ({
    managerUserId: ids.seat,
    peerId: BigInt(`62${SUFFIX}00`),
    topic: 'customs',
    question: 'Sertifikat kerakmi?',
    burst: ['Sertifikat kerakmi?'],
    identity: { cargoAllowed: false, codes: [] },
    colleagueUserId: null,
    ...over,
  });

  it('as shipped nothing is routed; switched on, the topic’s own people are called and the pair is above them', async () => {
    await designate('customs', [ids.a, ids.b]);
    expect(routePlan(await routeFacts(ask(), NOW)).kind).toBe('pair');
    await putSetting('agent_routing', 'topics');
    const plan = routePlan(await routeFacts(ask(), NOW));
    expect(plan).toMatchObject({ kind: 'routes', climbTo: [ids.boss] });
    __pretendAgentInboxBehind();
    expect(routePlan(await routeFacts(ask(), NOW)).kind).toBe('pair');
  });

  it('a person at the cap, or with no Telegram, is stepped over; all of them — the pair, said aloud', async () => {
    await putSetting('agent_routing', 'topics');
    await putSetting('agent_case_open_cap', 1);
    await designate('money', [ids.a, ids.b]);
    const money = ask({ topic: 'money', identity: { cargoAllowed: true, codes: [] } });
    const called = async () => {
      const p = routePlan(await routeFacts(money, NOW));
      return p.kind === 'routes' ? p.first.map((r) => r.userId) : p;
    };
    expect(await called()).toEqual([ids.a]);
    await caseWith([ids.a]);
    expect(await called()).toEqual([ids.b]);
    await db.update(telegramLinks).set({ status: 'revoked' }).where(eq(telegramLinks.userId, ids.b));
    try {
      expect(await called()).toMatchObject({ kind: 'pair', allSkipped: true });
    } finally {
      await db.update(telegramLinks).set({ status: 'linked' }).where(eq(telegramLinks.userId, ids.b));
    }
  });

  // Judged P1-3: the kernel refused a second question of an open topic; it is now asked of the person who has the first.
  it('a second question of an open topic goes to whoever holds it, over his cap; a stranger’s money question asks nobody', async () => {
    await putSetting('agent_routing', 'topics');
    await putSetting('agent_case_open_cap', 1);
    await designate('customs', [ids.b, ids.a]);
    await designate('money', [ids.b]);
    const c = await caseWith([ids.a]);
    expect(routePlan(await routeFacts(ask({ peerId: c.peerId }), NOW))).toMatchObject({ kind: 'routes', rota: null, first: [{ userId: ids.a }] });
    expect(routePlan(await routeFacts(ask({}), NOW))).toMatchObject({ kind: 'routes', first: [{ userId: ids.b }] });
    expect(routePlan(await routeFacts(ask({ topic: 'money' }), NOW))).toMatchObject({ kind: 'refused', reason: 'identity' });
  });
});

describe('the settings of stage 3a', () => {
  it('a stored value that is not its shape reads as the shipped one', async () => {
    for (const k of ASK_KEYS) await putSetting(k, 'xyz');
    expect([
      await readAgentRouting(),
      await readAgentCaseOpenCap(),
      await readAgentComplaintRemindMinutes(),
      await readAgentTakeoverAsk(),
      await readAgentSellerPriceDays(),
    ]).toEqual([
      SETTING_DEFAULTS.agent_routing,
      SETTING_DEFAULTS.agent_case_open_cap,
      SETTING_DEFAULTS.agent_complaint_remind_minutes,
      SETTING_DEFAULTS.agent_takeover_ask,
      SETTING_DEFAULTS.agent_seller_price_days,
    ]);
    await putSetting('agent_case_open_cap', 21);
    expect(await readAgentCaseOpenCap()).toBe(5);
  });

  it('the panel’s save lands in every reader; one bad box writes none of them; a colleague may not', async () => {
    const boss = (await viewerOf(ids.boss)) as never;
    const ctx = { actorId: ids.boss } as never;
    const good = { routing: 'topics', openCap: '7', complaintRemind: '0', takeoverAsk: false, sellerPriceDays: '45' };
    await expect(setAskSettings(boss, { ...good, sellerPriceDays: '0' }, ctx)).rejects.toMatchObject({ code: 'bad_seller_days' });
    expect(await readAgentRouting()).toBe('pair');
    await expect(setAskSettings((await viewerOf(ids.a)) as never, good, ctx)).rejects.toMatchObject({ code: 'forbidden' });
    await setAskSettings(boss, good, ctx);
    expect([
      await readAgentRouting(),
      await readAgentCaseOpenCap(),
      await readAgentComplaintRemindMinutes(),
      await readAgentTakeoverAsk(),
      await readAgentSellerPriceDays(),
    ]).toEqual(['topics', 7, 0, false, 45]);
  });
});

describe('«AI qutisi»', () => {
  // A colleague's place is in his box once his card was sent, never before: until then the answer door refuses him.
  const called = (caseId: string) => db.update(agentCaseRoutes).set({ notifiedAt: NOW }).where(eq(agentCaseRoutes.caseId, caseId));
  const signal = async (managerUserId: string, n: number) => {
    const [s] = await db
      .insert(agentSignals)
      .values({ topic: 'big_cargo', managerUserId, peerId: peer, dedupeKey: `quti-${SUFFIX}-${n}`, createdAt: NOW })
      .returning({ id: agentSignals.id });
    return s!.id;
  };

  it('the pair reads the whole of the account; a colleague his own place, its money masked; a stranger nothing', async () => {
    const his = await caseWith([ids.a]);
    await called(his.id);
    // `openCase` refuses a figure in the question; the mask is the second lock, for a row some other door stored.
    await db.update(agentCases).set({ question: 'Rastamojka 1 200 $ chiqadimi?' }).where(eq(agentCases.id, his.id));
    const other = await caseWith([ids.b]);
    const complaint = await caseWith([], { kind: 'complaint' });
    const sig = await signal(ids.seat, 1);
    const mine = new Set([his.id, other.id, complaint.id, sig]);

    const boss = (await inboxFor(await viewerOf(ids.boss), {}, LATER)).filter((r) => mine.has(r.id));
    expect(new Set(boss.map((r) => r.id))).toEqual(mine);
    expect(boss.find((r) => r.id === complaint.id)!.kind).toBe('shikoyat');
    expect(boss.find((r) => r.id === his.id)!.text).toContain('1 200 $');
    expect(boss.find((r) => r.id === his.id)!.waitsOn[0]).toContain('Kutilgan');

    const a = await inboxFor(await viewerOf(ids.a), {}, LATER);
    expect(a.map((r) => r.id)).toEqual([his.id]);
    // Masked, and in the word for a person who cannot open the chat.
    expect(a[0]!.text).toBe('Rastamojka (summa) chiqadimi?');
    expect(a[0]!.chatHref).toBeNull();
    expect(a[0]!.buttons).toContain('not_mine');

    expect(await inboxFor(await viewerOf(ids.outsider), {}, LATER)).toEqual([]);
    await db.transaction((tx) => releaseRoute(his.id, ids.a, NOW, tx));
    expect(await inboxFor(await viewerOf(ids.a), {}, LATER)).toEqual([]);
  });

  it('the counts are the lists’ own, kind by kind; a ticked signal leaves both', async () => {
    await called((await caseWith([ids.a])).id);
    await called((await caseWith([ids.a, ids.b], { kind: 'complaint' })).id);
    const sig = await signal(ids.seat, 2);
    // The seat's own holder: one account, so nothing another file left behind is in either number.
    const seat = await viewerOf(ids.seat);
    const same = async () => {
      const counts = await inboxCounts(seat, LATER);
      for (const k of INBOX_KINDS) expect([k, (await inboxFor(seat, { kind: k }, LATER)).length]).toEqual([k, counts[k]]);
      return counts;
    };
    const before = await same();
    expect(before).toMatchObject({ savol: 1, shikoyat: 1, mine: 0 });
    await db.insert(agentSignalAcks).values({ signalId: sig, ackedBy: ids.boss });
    expect((await same()).signal).toBe(before.signal - 1);
    expect((await inboxCounts(await viewerOf(ids.a), LATER)).mine).toBe(2);
  });

  it('one migration behind: 1b’s cases for the pair, nothing for a colleague, no error', async () => {
    const c = await caseWith([ids.a]);
    __pretendAgentInboxBehind();
    expect((await inboxFor(await viewerOf(ids.boss), { kind: 'savol' }, LATER)).map((r) => r.id)).toContain(c.id);
    expect(await inboxFor(await viewerOf(ids.a), {}, LATER)).toEqual([]);
    expect((await inboxCounts(await viewerOf(ids.a), LATER)).mine).toBe(0);
  });
});
