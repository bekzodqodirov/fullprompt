import 'dotenv/config';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * «Darhol» — the press (stage 1b P4, plan §4.4), against a real database: a reply that goes at once (talk, a hold of
 * 0 — his 11 a) is pressed inside the run that wrote it, his answer to the AI's question too (the relay is an
 * owner-started run, the same one door `writeReply`); a reply that counts down has its press QUEUED for the hold's
 * end (`JOB_AGENT_PRESS`), and that job, the minute sweep and the run all take the verdict row's one claim — whichever
 * comes first presses, the others find nothing. A press that finds the card a hold short defers to the card's own
 * clock and queues itself again; a job for a card re-planned since (another digest) presses nothing.
 *
 * The CLOCK: the machine's side runs on `T0`, a daytime instant at least twenty minutes in the past (the gate refuses
 * the night) — agent-auto's own rule. agent_config, agent_auto_config and three settings are CONFIGURATION (#183):
 * snapshotted and put back. Fixture users are deactivated, never deleted.
 */

const queued = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown; opts: Record<string, unknown> | undefined }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown, opts?: Record<string, unknown>) => {
    queued.jobs.push({ name, data, opts });
    return null;
  }),
}));

import type { CallModel, ModelRequest, ModelResponse } from '@/modules/platform/ai/model';
import { db } from '@/modules/platform/db/client';
import {
  agentActs,
  agentAutoChats,
  agentAutoConfig,
  agentAutoVerdicts,
  agentCases,
  agentConfig,
  agentConversationRecord,
  agentConversations,
  agentDrafts,
  agentOutbox,
  agentRuns,
  clients,
  notifications,
  roles,
  tgAccountGuard,
  tgAccounts,
  tgMessages,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import { PRESS_SLACK_S, pressDueAutos, pressNow, readAutoConfig, __restoreAutoConfig, type AutoConfig } from '@/modules/wms/agent/auto-send';
import { agentPress, agentText } from '@/modules/wms/agent/bot-door';
import { handleCaseAnswer } from '@/modules/wms/agent/case-answer-job';
import { __forgetAgentEngineReady, __restoreAgentConfig, readAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { JOB_AGENT_EVENT, JOB_AGENT_PRESS, type AgentCaseAnswerJob, type AgentPressJob } from '@/modules/wms/agent/queues';
import { handleInbound } from '@/modules/wms/agent/run';
import { stampAgentPump } from '@/modules/wms/crm/account-guard';

const SUFFIX = String(Date.now()).slice(-6);
const PEER = BigInt(`89${SUFFIX}`);
let ownerId = '';
let accountId = '';
let clientId = '';
let agentSnapshot: AgentConfig | null = null;
let autoSnapshot: AutoConfig | null = null;
const SETTING_KEYS = ['tg_sending_enabled', 'agent_talk_hold_sec', 'agent_holding_on'] as const;
const settingsBefore = new Map<(typeof SETTING_KEYS)[number], unknown>();
let msgSeq = 9000n;
let botMsgSeq = 90_000;

/** A daytime Tashkent instant at least twenty minutes before now (agent-auto's clock). */
function machineClock(): Date {
  const now = new Date(Date.now() - 20 * 60_000);
  const hour = (now.getUTCHours() + 5) % 24;
  if (hour >= 9 && hour < 20) return now;
  const t = new Date(now);
  t.setUTCHours(9, 0, 0, 0);
  if (t.getTime() > now.getTime()) t.setUTCDate(t.getUTCDate() - 1);
  return t;
}
const T0 = machineClock();
const HOLD_S = 120;
const DUE = new Date(T0.getTime() + HOLD_S * 1000 + 1_000);
const TAG = SUFFIX.split('')
  .map((d) => 'abcdefghij'[Number(d)])
  .join('');
const TALK = `Assalomu alaykum ${TAG}! Yukingiz qayerdan chiqadi?`;

const j = (x: unknown) => JSON.stringify(x, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));

async function inbound(body: string, at: Date = T0): Promise<bigint> {
  msgSeq += 1n;
  await db.insert(tgMessages).values({
    clientId,
    managerUserId: ownerId,
    peerId: PEER,
    tgMessageId: msgSeq,
    direction: 'in',
    body,
    sentAt: new Date(at.getTime() - 60_000),
  });
  return msgSeq;
}

function scripted(steps: { name: string; input: Record<string, unknown> }[]): CallModel {
  let i = 0;
  return (async (_req: ModelRequest): Promise<ModelResponse> => {
    const step = steps[Math.min(i, steps.length - 1)]!;
    i += 1;
    return {
      stopReason: 'tool_use',
      content: [{ type: 'tool_use', id: `t${i}`, name: step.name, input: step.input }],
      usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
    };
  }) as CallModel;
}

function compose(text: string, extra: Record<string, unknown> = {}) {
  return {
    name: 'compose_reply',
    input: {
      reply_needed: true,
      reply_parts: [text],
      language: 'uz',
      gloss_uz: '',
      category: 'qualification',
      confidence: 0.9,
      needs_owner: false,
      owner_question: '',
      next_step: 'qualify',
      actions: [],
      used_fact_ids: [],
      cited_message_refs: [],
      ...extra,
    },
  };
}

/** The customer writes; the model answers `reply` (talk). */
async function drafted(reply = TALK): Promise<string> {
  const anchor = await inbound(`Salom ${TAG}, yuk jo‘natmoqchiman, qanday qilamiz?`);
  const out = await handleInbound(
    { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
    { callModel: scripted([compose(reply)]), now: () => T0 },
  );
  expect(out, j(out)).toMatchObject({ outcome: 'draft' });
  return (out as { draftId: string }).draftId;
}

async function verdictOf(draftId: string) {
  const [v] = await db.select().from(agentAutoVerdicts).where(eq(agentAutoVerdicts.draftId, draftId));
  return v ?? null;
}
async function outboxRows(draftId: string) {
  return db.select({ id: agentOutbox.id }).from(agentOutbox).where(eq(agentOutbox.draftId, draftId));
}
function pressJobs() {
  return queued.jobs.filter((x) => x.name === JOB_AGENT_PRESS);
}
/** The card reached his Telegram at `at` — the drain's own stamp (agent-owner-answer's `shownAt`). */
async function shownAt(draftId: string, at: Date) {
  botMsgSeq += 1;
  const merge = { tg: { chatId: 7_900_000_000 + Number(SUFFIX), messageId: botMsgSeq }, shown: { draftId, at: at.toISOString() } };
  await db
    .update(notifications)
    .set({ status: 'sent', sentAt: at, payload: sql`${notifications.payload} || ${JSON.stringify(merge)}::jsonb` })
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
}

async function clearChat() {
  await db.delete(agentConversationRecord).where(and(eq(agentConversationRecord.managerUserId, ownerId), eq(agentConversationRecord.peerId, PEER)));
  await db.delete(agentActs).where(and(eq(agentActs.managerUserId, ownerId), eq(agentActs.peerId, PEER)));
  await db.delete(agentCases).where(and(eq(agentCases.managerUserId, ownerId), eq(agentCases.peerId, PEER)));
  await db.delete(agentOutbox).where(eq(agentOutbox.peerId, PEER));
  await db.delete(agentDrafts).where(eq(agentDrafts.peerId, PEER));
  await db.delete(agentRuns).where(eq(agentRuns.peerId, PEER));
  await db.delete(agentConversations).where(eq(agentConversations.peerId, PEER));
  await db.delete(agentAutoChats).where(eq(agentAutoChats.managerUserId, ownerId));
  await db.delete(tgMessages).where(eq(tgMessages.peerId, PEER));
  await db.delete(notifications).where(and(eq(notifications.userId, ownerId), like(notifications.type, 'Agent%')));
}

beforeAll(async () => {
  agentSnapshot = await readAgentConfig();
  autoSnapshot = await readAutoConfig();
  for (const k of SETTING_KEYS) settingsBefore.set(k, await getSetting(k));
  __forgetAgentEngineReady();
  const [u] = await db.insert(users).values({ phone: `+99893${SUFFIX}41`, fullName: `Darhol egasi ${SUFFIX}`, passwordHash: 'x' }).returning({ id: users.id });
  ownerId = u!.id;
  const r = await db.query.roles.findFirst({ where: eq(roles.code, 'super_admin') });
  await db.insert(userRoles).values({ userId: ownerId, roleId: r!.id });
  const [acc] = await db
    .insert(tgAccounts)
    .values({ managerUserId: ownerId, tgPhone: `+99896${SUFFIX}42`, sessionEnc: 'v1.x.y.z', status: 'active', lastSeenAt: new Date(), workAccount: true })
    .returning({ id: tgAccounts.id });
  accountId = acc!.id;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `DH${SUFFIX}`, name: `Darhol Mijoz ${SUFFIX}`, phones: [`+99897${SUFFIX}43`], salesManagerId: ownerId })
    .returning({ id: clients.id });
  clientId = c!.id;
  await setSetting('tg_sending_enabled', true, ownerId);
  await setSetting('agent_holding_on', true, ownerId);
});

beforeEach(async () => {
  queued.jobs.length = 0;
  await clearChat();
  await setSetting('agent_talk_hold_sec', HOLD_S, ownerId);
  await db
    .update(agentConfig)
    .set({
      mode: 'shadow',
      ownerUserId: ownerId,
      sessionExclusiveAt: new Date(),
      sessionExclusiveBy: ownerId,
      startedAt: new Date(Date.now() - 30 * 86_400_000),
      dailyDraftCap: 150,
      dailyTokenCap: 3_000_000,
      humanPauseMin: 120,
    })
    .where(eq(agentConfig.id, 1));
  await db
    .update(agentAutoConfig)
    .set({
      armedAt: new Date(T0.getTime() - 3_600_000),
      armedBy: ownerId,
      holdSec: HOLD_S,
      perDay: 30,
      maxChars: 400,
      minConfidence: '0.80',
      categories: ['greeting', 'qualification', 'faq', 'status'],
      disarmedAt: null,
      disarmReason: null,
    })
    .where(eq(agentAutoConfig.id, 1));
  await stampAgentPump(accountId, true);
});

afterAll(async () => {
  await clearChat();
  await db.delete(tgAccountGuard).where(eq(tgAccountGuard.accountId, accountId));
  await db.delete(tgAccounts).where(eq(tgAccounts.id, accountId));
  await db.delete(clients).where(eq(clients.clientCode, `DH${SUFFIX}`));
  await __restoreAgentConfig(agentSnapshot);
  await __restoreAutoConfig(autoSnapshot);
  for (const [k, v] of settingsBefore) await setSetting(k as never, v as never, ownerId);
  await db.update(users).set({ active: false }).where(inArray(users.id, [ownerId]));
});

describe('the press at once (a hold of 0)', () => {
  it('talk is pressed inside the run that wrote it — no job, nothing for the sweep', async () => {
    await setSetting('agent_talk_hold_sec', 0, ownerId);
    const id = await drafted();
    const v = await verdictOf(id);
    expect(v, j(v)).toMatchObject({ eligible: true, state: 'pressed' });
    expect(await outboxRows(id)).toHaveLength(1);
    expect(pressJobs()).toEqual([]);
  });

  it('his answer to the AI’s question leaves in seconds too: the relay is pressed in its own run', async () => {
    await setSetting('agent_talk_hold_sec', 0, ownerId);
    const anchor = await inbound(`Salom ${TAG}, suyuq atir ham olib kelasizlarmi?`);
    const asked = await handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
      {
        callModel: scripted([
          { name: 'ask_owner', input: { question: 'Suyuq atir olib kelamizmi?', cited_message_refs: ['#1'] } },
          compose('', { reply_needed: false, reply_parts: [] }),
        ]),
        now: () => T0,
      },
    );
    expect(asked, j(asked)).toEqual({ outcome: 'no_reply' });
    const [kase] = await db.select().from(agentCases).where(and(eq(agentCases.managerUserId, ownerId), eq(agentCases.peerId, PEER)));
    expect((await agentPress(ownerId, 'i', kase!.id, undefined)).arm).toMatchObject({ kind: 'agent_case' });
    botMsgSeq += 1;
    queued.jobs.length = 0;
    await agentText(ownerId, { kind: 'agent_case', payload: { caseId: kase!.id } }, 'Yo‘q, suyuqlik olmaymiz', botMsgSeq);
    const job = queued.jobs.find((x) => x.name === JOB_AGENT_EVENT)!.data as AgentCaseAnswerJob;
    const out = await handleCaseAnswer(job, { callModel: scripted([compose(`Afsuski, suyuq yuk olmaymiz ${TAG}.`)]), now: () => new Date(T0.getTime() + 30_000) });
    expect(out, j(out)).toMatchObject({ outcome: 'draft' });
    const id = (out as { draftId: string }).draftId;
    expect(await verdictOf(id)).toMatchObject({ eligible: true, state: 'pressed' });
    expect(await outboxRows(id)).toHaveLength(1);
  });
});

describe('a held reply — pressed on its second, once', () => {
  it('is not pressed in the run; its press is queued for the hold’s end and presses it once — the sweep after finds nothing', async () => {
    const id = await drafted();
    const v = await verdictOf(id);
    expect(v, j(v)).toMatchObject({ eligible: true, state: 'waiting' });
    expect(v!.dueAt!.getTime()).toBe(T0.getTime() + HOLD_S * 1000);
    expect(await outboxRows(id)).toHaveLength(0);
    expect(pressJobs()).toEqual([
      { name: JOB_AGENT_PRESS, data: { draftId: id, digest: v!.digest }, opts: { startAfter: HOLD_S + PRESS_SLACK_S, retryLimit: 0 } },
    ]);
    const job = pressJobs()[0]!.data as AgentPressJob;
    await shownAt(id, T0);

    // Early, or for another card: nothing.
    expect(await pressNow(id, new Date(T0.getTime() + 60_000), undefined, job.digest)).toBeNull();
    expect(await pressNow(id, DUE, undefined, 'not-this-card')).toBeNull();
    expect((await verdictOf(id))!.state).toBe('waiting');

    expect(await pressNow(id, DUE, undefined, job.digest)).toBe('pressed');
    expect(await verdictOf(id)).toMatchObject({ state: 'pressed' });
    expect(await outboxRows(id)).toHaveLength(1);

    await pressDueAutos(DUE);
    expect(await pressNow(id, DUE, undefined, job.digest)).toBeNull();
    expect(await verdictOf(id)).toMatchObject({ state: 'pressed' });
    expect(await outboxRows(id)).toHaveLength(1);
  });

  it('the sweep first, the job after: pressed once', async () => {
    const id = await drafted();
    const job = pressJobs()[0]!.data as AgentPressJob;
    await shownAt(id, T0);
    await pressDueAutos(DUE);
    expect(await verdictOf(id)).toMatchObject({ state: 'pressed' });
    expect(await pressNow(id, DUE, undefined, job.digest)).toBeNull();
    expect(await verdictOf(id)).toMatchObject({ state: 'pressed' });
    expect(await outboxRows(id)).toHaveLength(1);
  });

  it('a card that reached him late moves the press to ITS clock, and the press queues itself again for then', async () => {
    const id = await drafted();
    const job = pressJobs()[0]!.data as AgentPressJob;
    const late = new Date(T0.getTime() + 30_000);
    await shownAt(id, late);
    queued.jobs.length = 0;
    const at = new Date(T0.getTime() + HOLD_S * 1000 + PRESS_SLACK_S * 1000);
    expect(await pressNow(id, at, undefined, job.digest)).toBe('deferred');
    const v = await verdictOf(id);
    expect(v).toMatchObject({ state: 'waiting' });
    expect(v!.dueAt!.getTime()).toBe(late.getTime() + HOLD_S * 1000);
    expect(pressJobs()).toEqual([
      {
        name: JOB_AGENT_PRESS,
        data: { draftId: id, digest: job.digest },
        opts: { startAfter: Math.ceil((v!.dueAt!.getTime() - at.getTime()) / 1000) + PRESS_SLACK_S, retryLimit: 0 },
      },
    ]);
    expect(await pressNow(id, new Date(v!.dueAt!.getTime() + 1_000), undefined, job.digest)).toBe('pressed');
    expect(await outboxRows(id)).toHaveLength(1);
  });
});
