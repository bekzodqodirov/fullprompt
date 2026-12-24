import 'dotenv/config';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Stage 3a §4.6 against a real database — what people SEE of the questions the AI asks them: who can be reached, the
 * test card, the switch that refuses a dead topic, `/aiquti`, the morning line's half about colleagues, and what a
 * sampled reply stands on in the reader's own sight (judged L19).
 *
 * Designations, settings and agent_config are CONFIGURATION (#183): put back in afterAll. Clocks are literals.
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
  agentDrafts,
  agentSamples,
  notifications,
  roles,
  settings,
  telegramLinks,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { actorGrants } from '@/modules/platform/rbac/authorize';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { readAgentRouting } from '@/modules/platform/settings/service';
import { agentInboxForBot, BOT_INBOX_EMPTY, hasAgentInbox } from '@/modules/wms/agent/bot-inbox';
import {
  __forgetAgentInboxReady,
  __pretendAgentInboxBehind,
  __restoreAgentConfig,
  readAgentConfig,
  type AgentConfig,
} from '@/modules/wms/agent/config';
import { designatedPeople } from '@/modules/wms/agent/designation-reach';
import { morningCases } from '@/modules/wms/agent/morning-cases';
import { inboxCounts, inboxFor } from '@/modules/wms/agent/inbox';
import { sampleView } from '@/modules/wms/agent/sample';
import { kimgaPanel } from '@/modules/wms/agent/signal-page';
import { setAskSettings } from '@/modules/wms/agent/signal-settings';
import { sendTestCard, TEST_CARD_TEXT } from '@/modules/wms/agent/test-card';

const SUFFIX = String(Date.now()).slice(-6);
/** A Wednesday, 11:00 in Tashkent; «yesterday» is the Tuesday. */
const NOW = new Date('2026-12-16T06:00:00Z');
const YESTERDAY = { from: new Date('2026-12-14T19:00:00Z'), to: new Date('2026-12-15T19:00:00Z') };
const ASK_KEYS = ['agent_routing', 'agent_work_time', 'agent_work_hours'];
const ids = { seat: '', boss: '', deputy: '', clerk: '', quiet: '', gone: '' };
let peer = BigInt(`62${SUFFIX}00`);
let configWas: AgentConfig | null = null;
let designationsWas: (typeof agentDesignations.$inferSelect)[] = [];
const settingsWas = new Map<string, unknown>();

/** Never an everyday word in a name: G6 warns on one word of a colleague's name in every other suite. */
async function minted(label: string, n: number, role: string | null, linked = true): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99876${SUFFIX}${n}`, fullName: `Qutisinov ${label} ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  if (role) {
    const r = await db.query.roles.findFirst({ where: eq(roles.code, role) });
    await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
  }
  if (linked) await db.insert(telegramLinks).values({ userId: u!.id, telegramChatId: `76${SUFFIX}${n}`, status: 'linked' } as never);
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
async function storedCase(over: Partial<typeof agentCases.$inferInsert>, routes: Partial<typeof agentCaseRoutes.$inferInsert>[] = []): Promise<string> {
  peer += 1n;
  const [c] = await db
    .insert(agentCases)
    .values({
      managerUserId: ids.seat,
      peerId: peer,
      kind: 'question',
      topic: 'logistics',
      status: 'open',
      question: 'Yuk qachon yetib keladi?',
      anchorTgMessageId: 1n,
      burstSeenAt: NOW,
      askedAt: new Date('2026-12-15T06:00:00Z'),
      dedupeKey: `qutisinov-${peer}`,
      ...over,
    } as never)
    .returning({ id: agentCases.id });
  for (const r of routes) {
    await db.insert(agentCaseRoutes).values({ caseId: c!.id, userId: ids.clerk, step: 'first', notifyAfter: new Date('2026-12-15T06:00:00Z'), ...r } as never);
  }
  return c!.id;
}
const viewerOf = async (id: string) => {
  const g = await actorGrants(id);
  return { id, roles: [...g.roles], permissions: g.permissions as ReadonlySet<string> };
};
async function clear(): Promise<void> {
  await db.delete(agentSamples).where(eq(agentSamples.managerUserId, ids.seat));
  await db.delete(agentCases).where(eq(agentCases.managerUserId, ids.seat));
  await db.delete(agentDrafts).where(eq(agentDrafts.managerUserId, ids.seat));
  await db.delete(notifications).where(inArray(notifications.userId, Object.values(ids)));
}

beforeAll(async () => {
  configWas = await readAgentConfig();
  designationsWas = await db.select().from(agentDesignations);
  for (const k of [...ASK_KEYS, AGENT_SEAT_KEY]) settingsWas.set(k, await rawSetting(k));
  ids.seat = await minted('Mashinaraqam', 81, null);
  ids.boss = await minted('Raisxon', 82, 'super_admin');
  // A deputy who may read no client price — the VED's own grants (law 4).
  ids.deputy = await minted('Muovinbek', 83, 'ved_manager');
  ids.clerk = await minted('Logistbek', 84, null);
  ids.quiet = await minted('Ulanmagan', 85, null, false);
  ids.gone = await minted('Ketganbek', 86, null);
  await db.update(users).set({ active: false }).where(eq(users.id, ids.gone));
});

beforeEach(async () => {
  __forgetAgentInboxReady();
  await clear();
  await db.delete(agentDesignations);
  await designate('supervisor', [ids.boss, ids.deputy]);
  for (const k of ASK_KEYS) await putSetting(k, null);
  await putSetting(AGENT_SEAT_KEY, ids.seat);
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
  await db.delete(telegramLinks).where(inArray(telegramLinks.userId, all));
  await db.delete(userRoles).where(inArray(userRoles.userId, all));
  await db.update(users).set({ active: false }).where(inArray(users.id, all));
});

describe('«Kim javob beradi» — who can really be asked', () => {
  it('a chosen person is shown whoever he is, with what stands between him and a card', async () => {
    await designate('logistics', [ids.clerk, ids.quiet, ids.gone]);
    await storedCase({}, [{}]);
    const people = (await designatedPeople()).get('logistics')!;
    expect(people.map((p) => [p.id, p.noLogin, p.noChat, p.open])).toEqual([
      [ids.clerk, false, false, 1],
      [ids.quiet, false, true, 0],
      // The routing drops him without a word; the page may not.
      [ids.gone, true, true, 0],
    ]);
  });

  it('the switch refuses a topic whose people are all out of reach, and names it; an empty topic goes to the pair', async () => {
    await designate('logistics', [ids.quiet, ids.gone]);
    const boss = (await viewerOf(ids.boss)) as never;
    const ctx = { actorId: ids.boss } as never;
    const on = { routing: 'topics', openCap: '5', complaintRemind: '30', takeoverAsk: true, sellerPriceDays: '30' };
    await expect(setAskSettings(boss, on, ctx)).rejects.toMatchObject({ code: 'topic_unreachable', topics: ['logistics'] });
    expect(await readAgentRouting()).toBe('pair');
    expect((await kimgaPanel(await viewerOf(ids.boss), await readAgentConfig())).blocked).toEqual(['logistics']);
    await designate('logistics', [ids.quiet, ids.clerk]);
    await setAskSettings(boss, on, ctx);
    expect(await readAgentRouting()).toBe('topics');
    // Already on: a person who lost his Telegram later must not lock the other boxes of the form.
    await designate('logistics', [ids.quiet]);
    await setAskSettings(boss, { ...on, openCap: '4' }, ctx);
  });

  it('a test card reaches the chosen person and nobody else may send one', async () => {
    await designate('logistics', [ids.clerk, ids.quiet]);
    const boss = await viewerOf(ids.boss);
    const ctx = { actorId: ids.boss } as never;
    await sendTestCard(boss, 'logistics', ids.clerk, ctx);
    const sent = await db.select().from(notifications).where(and(eq(notifications.userId, ids.clerk), eq(notifications.type, 'AgentTestCard')));
    expect(sent).toHaveLength(1);
    expect((sent[0]!.payload as { text: string }).text).toBe(TEST_CARD_TEXT);
    await expect(sendTestCard(boss, 'logistics', ids.quiet, ctx)).rejects.toMatchObject({ code: 'test_no_chat' });
    await expect(sendTestCard(boss, 'logistics', ids.deputy, ctx)).rejects.toMatchObject({ code: 'test_nobody' });
    await expect(sendTestCard(await viewerOf(ids.clerk), 'logistics', ids.clerk, ctx)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('/aiquti', () => {
  it('a colleague reads his own question with the figure hidden, and is sent to his own page', async () => {
    // Called: before his card is sent he is not asked yet (the test below).
    await storedCase({ question: 'Rastamojka 1 200 $ chiqadimi?' }, [{ notifiedAt: new Date('2026-12-15T06:00:00Z') }]);
    const text = await agentInboxForBot(await viewerOf(ids.clerk), NOW);
    expect(text).toContain('Rastamojka (summa) chiqadimi?');
    expect(text).not.toContain('1 200');
    expect(text).not.toContain('/suhbatlar/ai');
    expect(await agentInboxForBot(await viewerOf(ids.quiet), NOW)).toBe(BOT_INBOX_EMPTY);
  });

  it('a question that has not rung on his phone yet is not in his box: its answer would be refused as closed', async () => {
    const id = await storedCase({ question: 'Fura chegaradan qachon o‘tadi?' }, [{}]);
    const him = await viewerOf(ids.clerk);
    expect(await agentInboxForBot(him, NOW)).toBe(BOT_INBOX_EMPTY);
    expect(await inboxCounts(him, NOW)).toMatchObject({ savol: 0, mine: 0 });
    expect(await hasAgentInbox(him)).toBe(false);
    await db.update(agentCaseRoutes).set({ notifiedAt: NOW }).where(eq(agentCaseRoutes.caseId, id));
    expect(await agentInboxForBot(him, NOW)).toContain('chegaradan');
    expect(await inboxCounts(him, NOW)).toMatchObject({ savol: 1, mine: 1 });
    expect(await hasAgentInbox(him)).toBe(true);
  });

  it('the command is offered to whoever the AI asks, and to nobody else', async () => {
    expect(await hasAgentInbox(await viewerOf(ids.clerk))).toBe(false);
    await designate('logistics', [ids.clerk]);
    expect(await hasAgentInbox(await viewerOf(ids.clerk))).toBe(true);
    expect(await hasAgentInbox(await viewerOf(ids.boss))).toBe(true);
  });
});

describe('the morning line about colleagues', () => {
  it('yesterday’s questions, how they ended, and who is waited for now', async () => {
    await putSetting('agent_routing', 'topics');
    await designate('logistics', [ids.clerk, ids.quiet]);
    const at = (hhmm: string) => new Date(`2026-12-15T${hhmm}:00Z`);
    const answered = (min: string, end: string) => ({ notifiedAt: at(min), answeredAt: at(end), closedAt: at(end) });
    await storedCase({ status: 'answered', answeredAt: at('06:09'), answeredBy: ids.clerk, answer: 'Ertaga' }, [answered('06:00', '06:09')]);
    // Nobody answered in time: it climbed, and the pair answered.
    await storedCase({ status: 'closed', closedAt: at('08:00') }, [
      { closedAt: at('08:00') },
      { userId: ids.boss, step: 'climb', answeredAt: at('08:00'), closedAt: at('08:00') },
    ]);
    await storedCase({ topic: 'callback', kind: 'handover', status: 'closed', closedAt: at('08:00') }, [{ closedAt: at('08:00') }]);
    // The pair's own question is «Ochiq savollar»'s, never a colleague's.
    await storedCase({ topic: 'supervisor' });
    await storedCase({ kind: 'complaint' });
    await storedCase({ askedAt: new Date('2026-12-16T05:20:00Z') }, [{ notifiedAt: new Date('2026-12-16T05:20:00Z') }]);
    const c = (await morningCases(ids.seat, YESTERDAY, NOW))!;
    expect(c).toMatchObject({ asked: 2, answered: 1, minutes: 9, climbed: 1, expired: 0, handovers: 1, complaints: 1 });
    expect(c.waiting).toMatchObject({ n: 1, oldest: { topic: 'logistics', minutes: 40 } });
    expect(c.waiting.oldest!.who).toContain('Logistbek');
    expect(c.unreachable).toEqual([{ topic: 'logistics', name: expect.stringContaining('Ulanmagan'), why: 'no_chat' }]);
  });

  it('with questions still going to the pair, and one migration behind, it says nothing at all', async () => {
    await designate('logistics', [ids.quiet]);
    await storedCase({ topic: 'supervisor' });
    expect(await morningCases(ids.seat, YESTERDAY, NOW)).toMatchObject({ asked: 0, handovers: 0, waiting: { n: 0 }, unreachable: [] });
    __pretendAgentInboxBehind();
    expect(await morningCases(ids.seat, YESTERDAY, NOW)).toBeNull();
  });
});

describe('the evening sample says what a reply stands on', () => {
  async function relayed(): Promise<void> {
    peer += 1n;
    const [d] = await db
      .insert(agentDrafts)
      .values({
        managerUserId: ids.seat,
        peerId: peer,
        anchorTgMessageId: 1n,
        proposedBody: 'Bojxona 1 200 $ bo‘ladi',
        status: 'approved',
        policy: { ledger: [{ raw: '1 200 $', kind: 'money', source: 'tool' }], fromAnswer: { colleague: { by: ids.clerk } } },
      } as never)
      .returning({ id: agentDrafts.id });
    await storedCase({ status: 'relayed', answeredAt: NOW, answeredBy: ids.clerk, answer: '1 200 $ chiqadi', relayedDraftId: d!.id });
    await db.insert(agentSamples).values({ day: '2026-12-12', draftId: d!.id, managerUserId: ids.seat, peerId: peer, pos: 1 });
  }

  it('the colleague, his words and the question; a reader of no client price reads none of the figures', async () => {
    await relayed();
    const boss = await sampleView(await viewerOf(ids.boss), NOW);
    const row = boss.rows.find((r) => r.reply.startsWith('Bojxona'))!;
    expect(row).toMatchObject({ money: true, reply: 'Bojxona 1 200 $ bo‘ladi', basis: { kind: 'colleague', topic: 'logistics', answer: '1 200 $ chiqadi' } });
    expect((row.basis as { who: string }).who).toContain('Logistbek');

    const deputy = await sampleView(await viewerOf(ids.deputy), NOW);
    const masked = deputy.rows.find((r) => r.reply.startsWith('Bojxona'))!;
    expect(JSON.stringify(masked)).not.toContain('1 200');
    expect(masked.basis.kind).toBe('colleague');
  });

  it('days later the box still holds the newest sample — the number on the tab is the list under it', async () => {
    await relayed();
    const left = (await sampleView(await viewerOf(ids.boss), NOW)).rows.filter((r) => r.reply.startsWith('Bojxona'));
    const rows = await inboxFor(await viewerOf(ids.boss), { kind: 'tekshiruv' }, NOW);
    const [drawn] = await db.select({ id: agentSamples.draftId }).from(agentSamples).where(eq(agentSamples.managerUserId, ids.seat));
    const ours = rows.filter((r) => r.id === drawn!.id);
    expect(ours).toHaveLength(left.length);
    expect(left).toHaveLength(1);
    // It waits since the evening it was drawn, not since this morning.
    expect(ours[0]!.since < new Date('2026-12-12T19:00:00Z')).toBe(true);
  });
});
