import 'dotenv/config';
import { and, desc, eq, inArray, like, ne, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The PUMP over whole hours and nights (stage 1b, the review of the fixes, SEND): what the customer really got, in which
 * order, and what the people were told about what he did not get. «Queued» proves nothing here — every one of these
 * defects was a message that stood in the queue as it should and then never left, or left out of its turn.
 *
 * - A PERSON'S ANSWER reaches the customer, or somebody is told: the reply it went into dies under the customer's next
 *   line, on a card nobody pressed, at Telegram's door, by a switch — and the answer goes again, or he hears why not;
 *   a person's own ❌, ✖, 🙋 and his own message to the customer stand.
 * - THE COUNTS: one place in the hour and the day for a reply of any length, one chat's replies in their order, the
 *   thirteenth of a chat's day at the hour its card names, the evening's held replies in the morning's day alone.
 * - THE ECHO: whoever answers our first message seconds after the second is a person.
 *
 * `pump` is the listener's own loop (`dueAgentRow` → `runAgentStep` → `applyAgentOutcome`) over a clock the test holds;
 * Telegram is the stored chat. The clock is a PAST day's: see `machineClock`. agent_config, agent_auto_config and the
 * settings are CONFIGURATION (#183): snapshotted and put back. Fixture users are deactivated, never deleted (the audit FK).
 */

const queued = vi.hoisted(() => ({ jobs: [] as { name: string; data: unknown }[] }));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown) => {
    queued.jobs.push({ name, data });
    return null;
  }),
}));

import type { CallModel, ModelRequest, ModelResponse } from '@/modules/platform/ai/model';
import { db } from '@/modules/platform/db/client';
import {
  agentActs,
  agentAutoChats,
  agentAutoConfig,
  agentCases,
  agentConfig,
  agentConversationRecord,
  agentConversations,
  agentDesignations,
  agentDrafts,
  agentLessons,
  agentOutbox,
  agentRuns,
  agentSendCaps,
  agentSignals,
  attachments,
  clients,
  notifications,
  roles,
  settings,
  tgAccountFloods,
  tgAccountGuard,
  tgAccounts,
  tgMessages,
  tgOutbox,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import { readAutoConfig, setAutoArmed, __restoreAutoConfig, type AutoConfig } from '@/modules/wms/agent/auto-send';
import { CASE_ANSWER_PROMPT, CASE_ANSWER_TAKEN, agentPress, agentText } from '@/modules/wms/agent/bot-door';
import { CASE_AGAIN_LINE, CASE_BY_HAND_LINE, CASE_STATUS_LINES } from '@/modules/wms/agent/case-card';
import { handleCaseAnswer, reopenStaleCaseAnswers, type CaseAnswerDeps } from '@/modules/wms/agent/case-answer-job';
import { settleCasesAnsweredByHand } from '@/modules/wms/agent/case-by-hand';
import { settleRelay } from '@/modules/wms/agent/case-relay';
import { claimCaseReminders } from '@/modules/wms/agent/cases';
import {
  __forgetAgentEngineReady,
  __forgetAgentToliq1aReady,
  __restoreAgentConfig,
  disarmAutoInTx,
  readAgentConfig,
  type AgentConfig,
} from '@/modules/wms/agent/config';
import { holdingSentence } from '@/modules/wms/agent/holding';
import { setHoldingOn } from '@/modules/wms/agent/signal-settings';
import { partKindSql } from '@/modules/wms/agent/outbox-parts';
import { JOB_AGENT_EVENT, JOB_AGENT_OWNER_ANSWER, type AgentCaseAnswerJob, type AgentOwnerAnswerJob } from '@/modules/wms/agent/queues';
import { handleInbound } from '@/modules/wms/agent/run';
import { stampAgentPump } from '@/modules/wms/crm/account-guard';
import { handleLessonRedraft } from '@/modules/wms/agent/lesson-job';
import { webCases } from '@/modules/wms/agent/web-cases';
import { cancelAgentReply } from '@/modules/wms/agent/web-thread';
import { agentStepStore, applyAgentOutcome, dueAgentRow } from '@/modules/wms/agent/outbox-store';
import { runAgentStep, type HeadMessage, type AgentTelegram } from '@/modules/wms/agent/send-step';
import { isNudge } from '@/modules/wms/agent/worthy';
import { tgErrorKind } from '@/modules/wms/crm/telegram-guard';
import { decideDraft } from '@/modules/wms/agent/decide';
import { expireStaleDrafts, retireOnHumanReply } from '@/modules/wms/agent/jobs';
import { __restoreSendCaps, readSendCaps } from '@/modules/wms/agent/send-caps';
import { sendsToday } from '@/modules/wms/agent/today';
import { inItsHour } from '../fixtures/story-clock';

const SUFFIX = String(Date.now()).slice(-6);
const PEER = BigInt(`86${SUFFIX}`);
let ownerId = '';
let colleagueId = '';
let accountId = '';
let clientId = '';
let agentSnapshot: AgentConfig | null = null;
let autoSnapshot: AutoConfig | null = null;
const SETTING_KEYS = ['tg_sending_enabled', 'agent_talk_hold_sec', 'agent_holding_on'] as const;
const settingsBefore = new Map<(typeof SETTING_KEYS)[number], unknown>();
let msgSeq = 9000n;
let botMsgSeq = 80_000;

/**
 * 14:00 in Tashkent, nine hours ago or more: the pump is walked over whole nights here, and every hour a test names — the
 * evening before, that day until 23:00 — is behind the database's own clock at whatever hour the suite runs.
 */
function machineClock(): Date {
  const latest = Date.now() - 9 * 3_600_000;
  const two = Math.floor((latest + 5 * 3_600_000) / 86_400_000) * 86_400_000 + 9 * 3_600_000;
  return new Date(two > latest ? two - 86_400_000 : two);
}
const T0 = machineClock();
const T1 = new Date(T0.getTime() + 30_000);
const HOLD_MS = 120_000;
const DAY_MS = 86_400_000;

/** Letters from the run's suffix — a text no other chat today shares (G10's fingerprint). */
const TAG = SUFFIX.split('')
  .map((d) => 'abcdefghij'[Number(d)])
  .join('');
/** The question the model puts to him — no money, no promise (cases `caseQuestionRefusal`). */
const Q = 'Suyuq atir olib kelamizmi?';
/** The customer's line every chat here starts from. */
const ASKED = `Salom, suyuq atir ham olib kelasizlarmi ${TAG}?`;
const NO = 'Yo‘q, suyuqlik olmaymiz';
const RELAY = `Afsuski, suyuq yuk olmaymiz ${TAG}.`;
const SENTENCE = holdingSentence('question', 'uz')!;

const j = (x: unknown) => JSON.stringify(x, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));

async function makeUser(name: string, role: string, tail: string): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99893${SUFFIX}${tail}`, fullName: name, passwordHash: 'x' })
    .returning({ id: users.id });
  const r = await db.query.roles.findFirst({ where: eq(roles.code, role) });
  await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
  return u!.id;
}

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

/** The same model, and every request it was sent — what the run showed it. */
function capturing(seen: ModelRequest[], steps: { name: string; input: Record<string, unknown> }[]): CallModel {
  const inner = scripted(steps);
  return (async (req: ModelRequest) => {
    seen.push(req);
    return inner(req);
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
      category: 'faq',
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

/**
 * The customer asks; the model puts the question to him (`ask_owner`, citing the customer's line) and then either
 * says something of its own (`reply`) or nothing at all (`reply_needed: false` — the line then goes ALONE).
 */
async function asks(opts: { reply?: string; line?: string; at?: Date; question?: string } = {}) {
  const at = opts.at ?? T0;
  const anchor = await inbound(opts.line ?? ASKED, at);
  const steps = [
    { name: 'ask_owner', input: { question: opts.question ?? Q, cited_message_refs: ['#1'] } },
    opts.reply ? compose(opts.reply) : compose('', { reply_needed: false, reply_parts: [] }),
  ];
  const out = await inItsHour(at, () =>
    handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
      { callModel: scripted(steps), now: () => at },
    ),
  );
  return { anchor, out };
}

async function chatCases() {
  return db
    .select()
    .from(agentCases)
    .where(and(eq(agentCases.managerUserId, ownerId), eq(agentCases.peerId, PEER)));
}
async function onlyCase() {
  const rows = await chatCases();
  expect(rows, j(rows)).toHaveLength(1);
  return rows[0]!;
}
async function caseRow(id: string) {
  const [c] = await db.select().from(agentCases).where(eq(agentCases.id, id));
  return c!;
}
async function draftOf(id: string) {
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, id));
  return d!;
}
/** The replies written from a person's answer to the case (`policy.caseRelay`), newest first. */
async function draftsOfCase(caseId: string) {
  return db
    .select()
    .from(agentDrafts)
    .where(and(eq(agentDrafts.peerId, PEER), sql`${agentDrafts.policy}->'caseRelay'->>'caseId' = ${caseId}`))
    .orderBy(desc(agentDrafts.createdAt), desc(agentDrafts.id));
}
async function outboxOf(draftId: string) {
  return db
    .select({ status: agentOutbox.status, body: agentOutbox.body, kind: partKindSql() })
    .from(agentOutbox)
    .where(eq(agentOutbox.draftId, draftId));
}
async function caseCards(caseId: string) {
  return db
    .select({ id: notifications.id, userId: notifications.userId, payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.type, 'AgentCase'), sql`${notifications.payload}->>'caseId' = ${caseId}`));
}
function textOf(payload: unknown): string {
  return String((payload as { text?: unknown } | null)?.text ?? '');
}
async function notices(userId: string = ownerId): Promise<string[]> {
  const rows = await db
    .select({ text: sql<string>`${notifications.payload}->>'text'` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentNotice')));
  return rows.map((r) => r.text);
}

/** His press of the card's ✍️ and his words: the bot's own two doors, then the job the answer queued. */
async function answers(caseId: string, text: string): Promise<AgentCaseAnswerJob> {
  const press = await agentPress(ownerId, 'i', caseId, undefined);
  expect(press, j(press)).toMatchObject({ toast: '✍️', reply: CASE_ANSWER_PROMPT, arm: { kind: 'agent_case', payload: { caseId } } });
  botMsgSeq += 1;
  queued.jobs.length = 0;
  const reply = await agentText(ownerId, { kind: 'agent_case', payload: { caseId } }, text, botMsgSeq);
  expect(reply?.text).toBe(CASE_ANSWER_TAKEN);
  const job = queued.jobs.find((x) => x.name === JOB_AGENT_EVENT);
  expect(job, 'his answer is queued for the relay').toBeDefined();
  return job!.data as AgentCaseAnswerJob;
}

async function relays(job: AgentCaseAnswerJob, reply: string, deps: Partial<CaseAnswerDeps> = {}) {
  const now = deps.now ?? (() => T1);
  return inItsHour(now(), () => handleCaseAnswer(job, { callModel: scripted([compose(reply)]), ...deps, now }));
}


async function clearChat() {
  await db
    .delete(agentConversationRecord)
    .where(and(eq(agentConversationRecord.managerUserId, ownerId), eq(agentConversationRecord.peerId, PEER)));
  await db.delete(agentActs).where(and(eq(agentActs.managerUserId, ownerId), eq(agentActs.peerId, PEER)));
  await db.delete(agentCases).where(and(eq(agentCases.managerUserId, ownerId), eq(agentCases.peerId, PEER)));
  await db.delete(agentOutbox).where(eq(agentOutbox.peerId, PEER));
  await db.delete(agentDrafts).where(eq(agentDrafts.peerId, PEER));
  await db.delete(agentRuns).where(eq(agentRuns.peerId, PEER));
  await db.delete(agentConversations).where(eq(agentConversations.peerId, PEER));
  await db.delete(agentSignals).where(and(eq(agentSignals.managerUserId, ownerId), eq(agentSignals.peerId, PEER)));
  await db.delete(agentAutoChats).where(eq(agentAutoChats.managerUserId, ownerId));
  await db.delete(tgOutbox).where(and(eq(tgOutbox.managerUserId, ownerId), eq(tgOutbox.peerId, PEER)));
  await db.delete(tgMessages).where(eq(tgMessages.peerId, PEER));
  await db.delete(notifications).where(and(eq(notifications.userId, ownerId), like(notifications.type, 'Agent%')));
}

beforeAll(async () => {
  agentSnapshot = await readAgentConfig();
  autoSnapshot = await readAutoConfig();
  for (const k of SETTING_KEYS) settingsBefore.set(k, await getSetting(k));
  __forgetAgentEngineReady();
  __forgetAgentToliq1aReady();
  ownerId = await makeUser(`Yetkazish egasi ${SUFFIX}`, 'super_admin', '51');
  colleagueId = await makeUser(`Yetkazish hamkasbi ${SUFFIX}`, 'super_admin', '52');
  const [acc] = await db
    .insert(tgAccounts)
    .values({
      managerUserId: ownerId,
      tgPhone: `+99896${SUFFIX}03`,
      sessionEnc: 'v1.x.y.z',
      status: 'active',
      lastSeenAt: new Date(),
      workAccount: true,
    })
    .returning({ id: tgAccounts.id });
  accountId = acc!.id;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `RL${SUFFIX}`, name: `Yetkazish Mijoz ${SUFFIX}`, phones: [`+99897${SUFFIX}12`], salesManagerId: ownerId })
    .returning({ id: clients.id });
  clientId = c!.id;
  await setSetting('tg_sending_enabled', true, ownerId);
  await setSetting('agent_talk_hold_sec', HOLD_MS / 1000, ownerId);
});

beforeEach(async () => {
  queued.jobs.length = 0;
  await clearChat();
  await setSetting('agent_holding_on', true, ownerId);
  await db
    .update(agentConfig)
    .set({
      mode: 'shadow',
      ownerUserId: ownerId,
      sessionExclusiveAt: new Date(),
      sessionExclusiveBy: ownerId,
      startedAt: new Date(Date.now() - 30 * DAY_MS),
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
      holdSec: HOLD_MS / 1000,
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
  await db.delete(clients).where(eq(clients.clientCode, `RL${SUFFIX}`));
  await __restoreAgentConfig(agentSnapshot);
  await __restoreAutoConfig(autoSnapshot);
  for (const [k, v] of settingsBefore) await setSetting(k as never, v as never, ownerId);
  await db.update(users).set({ active: false }).where(inArray(users.id, [ownerId, colleagueId]));
});

/* ---------------------------------------------------------------------------------- the pump, and a clock of its own */

const SEC = 1_000;
const MIN = 60_000;
const H = 3_600_000;
const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);
/** An hour of the Tashkent day `T0` stands in (`days` before or after it) — the night's own tests name their hours. */
function tashkent(days: number, hour: number, minute = 0): Date {
  const midnight = Math.floor((T0.getTime() + 5 * H) / DAY_MS) * DAY_MS - 5 * H;
  return new Date(midnight + days * DAY_MS + hour * H + minute * MIN);
}

/** What the customers got, in the order the pump sent it. */
const wentOut: { at: Date; body: string; peer: string }[] = [];
const bodies = () => wentOut.filter((w) => w.peer === String(PEER)).map((w) => w.body);
const show = () => j(wentOut.map((w) => [w.at.toISOString().slice(5, 19), w.peer.slice(-4), w.body]));
const cardSays = async (caseId: string) => textOf((await caseCards(caseId))[0]?.payload);
const statusLine = async (caseId: string) => (await cardSays(caseId)).split('\n').slice(0, 3).join(' ¦ ');

/** The chat as Telegram would answer the pump's look: the stored lines, newest first. */
async function headOf(peerId: bigint, limit: number): Promise<HeadMessage[]> {
  const rows = await db
    .select({ id: tgMessages.tgMessageId, direction: tgMessages.direction, body: tgMessages.body })
    .from(tgMessages)
    .where(and(eq(tgMessages.managerUserId, ownerId), eq(tgMessages.peerId, peerId)))
    .orderBy(sql`${tgMessages.tgMessageId} DESC`)
    .limit(limit);
  return rows
    .filter((r) => !deletedThere.has(r.id))
    .map((r) => ({ id: r.id, out: r.direction === 'out', text: r.body ?? '', media: false }));
}

/** Lines the customer deleted in Telegram while nobody listened: the pump's look does not find them, our copy still has them. */
const deletedThere = new Set<bigint>();

/** Telegram's refusal the next send meets, when a test sets one (its message is what `tgErrorKind` reads). */
let telegramSays: (() => Error) | null = null;

/** The listener's pump over the account from `from` to `to`, a beat a second — the real step, the real settle hook. */
async function pump(from: Date, to: Date, log: string[] = []): Promise<Date> {
  let t = from.getTime();
  const store = agentStepStore({ accountId, caughtUp: () => true, random: () => 0 });
  const account = { id: accountId, managerUserId: ownerId, managerName: 'x' };
  const tg: AgentTelegram = {
    history: (peer, limit) => headOf(peer, limit),
    readHistory: async () => {},
    setTyping: async () => {},
    markUnread: async () => {},
    upload: async () => ({}),
    sendFile: async () => {
      throw new Error('no file is sent in this suite');
    },
    send: async ({ body, peerId }) => {
      if (telegramSays) throw telegramSays();
      msgSeq += 1n;
      wentOut.push({ at: new Date(t), body, peer: String(peerId) });
      return { tgMessageId: msgSeq };
    },
  };
  while (t <= to.getTime()) {
    const now = new Date(t);
    // A story told on a clock of its own (`vi.useFakeTimers`): what a card says of the queue is read off `Date`.
    if (vi.isFakeTimers()) vi.setSystemTime(now);
    const row = await dueAgentRow(ownerId, now);
    if (row) {
      const out = await runAgentStep(row, { tg, store, classify: tgErrorKind, isNudge, now: () => now, random: () => 0 });
      log.push(`${now.toISOString().slice(5, 19)} ${row.draftId.slice(-4)}#${row.partNo} ${row.step} -> ${j(out)}`);
      await applyAgentOutcome(row, out, account, now);
      t += SEC;
      continue;
    }
    const [n] = await db.execute<{ at: string | null }>(
      sql`SELECT min(next_step_at) AS at FROM agent_outbox WHERE manager_user_id = ${ownerId}::uuid AND status = 'agent'`,
    );
    if (!n?.at) break;
    t = Math.max(t + SEC, new Date(n.at).getTime());
  }
  return new Date(t);
}

/** A person of the account types in the chat by hand (his phone) — the stored OUT line no outbox row sent. */
async function typesByHand(body: string, at: Date, hasMedia = false): Promise<void> {
  msgSeq += 1n;
  await db
    .insert(tgMessages)
    .values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'out', body, hasMedia, sentAt: at });
}

/** A press stamps its rows with the REAL clock: the ones written since the last look are put on the test's own, the rest keep their waits. */
const onTheirClock = new Set<string>();
async function onClock(at: Date): Promise<void> {
  const waiting = await db
    .select({ id: agentOutbox.id })
    .from(agentOutbox)
    .where(and(eq(agentOutbox.managerUserId, ownerId), inArray(agentOutbox.status, ['agent', 'parked'])));
  const fresh = waiting.map((r) => r.id).filter((id) => !onTheirClock.has(id));
  if (fresh.length === 0) return;
  await db.update(agentOutbox).set({ queuedAt: at, nextStepAt: at, releaseAt: null }).where(inArray(agentOutbox.id, fresh));
  for (const id of fresh) onTheirClock.add(id);
}

/** The customer writes at `at` and the run answers with `steps`, on the same clock. */
async function writes(
  line: string,
  at: Date,
  steps: { name: string; input: Record<string, unknown> }[],
  seen: ModelRequest[] = [],
): Promise<{ outcome: string; draftId?: string; reason?: string }> {
  const anchor = await inbound(line, plus(at, 59 * SEC));
  const out = await inItsHour(at, () =>
    handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
      { callModel: capturing(seen, steps), now: () => at },
    ),
  );
  await onClock(at);
  return out as { outcome: string; draftId?: string; reason?: string };
}

/** His ✍️ answer to the case and the relay it becomes, both at `at`. */
async function answerRelayed(caseId: string, answer: string, relay: string, at: Date): Promise<string> {
  const job = await answers(caseId, answer);
  // The door stamps the answer with the real clock; «he wrote by hand after it» is asked of the lines' own.
  await db.update(agentCases).set({ answeredAt: at }).where(eq(agentCases.id, caseId));
  const out = await relays(job, relay, { now: () => at });
  expect(out, j(out)).toMatchObject({ outcome: 'draft' });
  await onClock(at);
  // The answer's own job has run: whatever stands in the queue from here on was put there again.
  queued.jobs.length = 0;
  return (out as { draftId: string }).draftId;
}

/** The relay jobs waiting in the queue, and the wait each was given. */
const relayJobs = () =>
  queued.jobs.filter((x) => x.name === JOB_AGENT_EVENT && (x.data as { kind?: string }).kind === 'case_answer');

/** The queue's one relay job runs at `at` and writes `reply`. */
async function relayAgain(reply: string, at: Date) {
  const jobs = relayJobs();
  expect(jobs, 'the answer is queued again').toHaveLength(1);
  queued.jobs.length = 0;
  const out = await relays(jobs[0]!.data as AgentCaseAnswerJob, reply, { now: () => at });
  await onClock(at);
  return out;
}

/** One of the pair, pressing on the draft's card with the digest that card carries. */
const presser = () => ({ id: ownerId, roles: ['super_admin'], permissions: new Set<string>(['crm.leads.view_all']) });

/** What the ✅ on his card of this reply posts with the press. */
async function digestOf(draftId: string): Promise<string> {
  const [row] = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
  return (row!.payload as { digest: string }).digest;
}

async function pressesOnDraft(action: Parameters<typeof decideDraft>[2], draftId: string) {
  return decideDraft(presser(), draftId, action, { digest: await digestOf(draftId) }, { actorId: ownerId });
}

async function approves(draftId: string) {
  const out = await pressesOnDraft('send', draftId);
  expect(out, j(out)).toMatchObject({ ok: true });
}

/** What a reply's card says became of it: its line in ✅ or ✖ — the hour it names, or why it did not go. */
async function standsAs(draftId: string): Promise<string> {
  const [row] = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
  const text = textOf(row?.payload);
  return text.split('\n').find((l) => l.startsWith('✅') || l.startsWith('✖')) ?? `(bunday satr yo‘q) ${text}`;
}

beforeEach(async () => {
  wentOut.length = 0;
  deletedThere.clear();
  telegramSays = null;
  await dropOtherChats();
  // Talk goes at once here, as he runs it: the pump's own order is what these tests are about.
  await setSetting('agent_talk_hold_sec', 0, ownerId);
});
afterAll(dropOtherChats);

/* ------------------------------------------------------------------------------------- the account's other chats */

const OTHER = BigInt(`85${SUFFIX}`);

async function dropOtherChats(): Promise<void> {
  if (!ownerId) return;
  await db.delete(agentOutbox).where(and(eq(agentOutbox.managerUserId, ownerId), ne(agentOutbox.peerId, PEER)));
  await db.delete(agentDrafts).where(and(eq(agentDrafts.managerUserId, ownerId), ne(agentDrafts.peerId, PEER)));
  await db.delete(tgMessages).where(and(eq(tgMessages.managerUserId, ownerId), ne(tgMessages.peerId, PEER)));
}

/* ----------------------------------------------------------------------------------------------------- SEND-2 */

const DRY = `Quruq yuk ham olib kelasizlarmi ${TAG}?`;
const DRY_ANSWER = `Ha ${TAG}, quruq yuk olamiz. Yukingiz nima?`;

describe('a person’s answer reaches the customer, or somebody is told (review SEND-2)', () => {
  /** The question asked and the holding line sent, at `at`. */
  async function askedAndTold(at: Date): Promise<string> {
    await asks({ at });
    await onClock(at);
    await pump(plus(at, SEC), plus(at, MIN));
    expect(bodies(), show()).toEqual([SENTENCE]);
    return (await onlyCase()).id;
  }

  it('answered at 23:00 and nobody writes: it goes at the opening of the day', async () => {
    const caseId = await askedAndTold(tashkent(-1, 14));
    await answerRelayed(caseId, NO, RELAY, tashkent(-1, 23));
    await pump(tashkent(-1, 23), tashkent(0, 7));
    expect(bodies(), 'the night writes to nobody first').toEqual([SENTENCE]);
    await pump(tashkent(0, 7), tashkent(0, 8, 45));
    expect(bodies(), show()).toEqual([SENTENCE, RELAY]);
    expect(await caseRow(caseId)).toMatchObject({ status: 'relayed', closedAt: null });
    expect(relayJobs()).toEqual([]);
  });

  it('answered at 23:00, the customer writes at 08:10: his new line is answered, and the answer still reaches him', async () => {
    const caseId = await askedAndTold(tashkent(-1, 14));
    const first = await answerRelayed(caseId, NO, RELAY, tashkent(-1, 23));
    await pump(tashkent(-1, 23), tashkent(0, 8));
    queued.jobs.length = 0;
    await writes(DRY, tashkent(0, 8, 10), [compose(DRY_ANSWER)]);
    await pump(tashkent(0, 8, 10), tashkent(0, 8, 40));
    expect(bodies(), show()).toEqual([SENTENCE, DRY_ANSWER]);

    // The relay held for the morning died under the new line — and the answer is on its way again, said on the card.
    expect((await outboxOf(first)).map((r) => r.status)).toEqual(['cancelled']);
    const c = await caseRow(caseId);
    expect(c, await statusLine(caseId)).toMatchObject({ status: 'answered', answer: NO });
    expect(await cardSays(caseId)).toContain(CASE_AGAIN_LINE);
    expect(await cardSays(caseId)).not.toContain(CASE_STATUS_LINES.relayed);
    // …and on the page, where the question is waiting again.
    expect((await webCases({ id: ownerId, roles: [], permissions: new Set() })).cases.find((x) => x.id === caseId)?.cardText).toContain(CASE_AGAIN_LINE);

    const again = `Suyuq yukni esa olmaymiz ${TAG}.`;
    expect(await relayAgain(again, tashkent(0, 8, 45))).toMatchObject({ outcome: 'draft' });
    const [card] = await draftsOfCase(caseId);
    // The customer wrote since the question: the reply waits for a person's ✅ — which IS somebody told — or goes.
    if (card!.status === 'pending') await approves(card!.id);
    await onClock(tashkent(0, 8, 46));
    await pump(tashkent(0, 8, 46), tashkent(0, 9, 30));
    expect(bodies(), show()).toEqual([SENTENCE, DRY_ANSWER, again]);
    expect((await caseRow(caseId)).status).toBe('relayed');
    expect(bodies().filter((b) => b === SENTENCE), 'one promise, once').toHaveLength(1);
  });

  it('an answer with a figure waits on its card and the customer writes on: the answer comes back, its card says so', async () => {
    const caseId = await askedAndTold(T0);
    const figure = `Ha ${TAG}, qabul qilamiz, eng kami 50 kg.`;
    const first = await answerRelayed(caseId, figure, figure, T1);
    expect((await draftOf(first)).status, 'a figure of his waits for a ✅').toBe('pending');
    queued.jobs.length = 0;
    await writes(DRY, plus(T1, MIN), [compose(DRY_ANSWER)]);
    expect((await draftOf(first)).status).toBe('superseded');
    expect(await caseRow(caseId)).toMatchObject({ status: 'answered', answer: figure });
    expect(await cardSays(caseId)).not.toContain(CASE_STATUS_LINES.relayed);
    await pump(plus(T1, MIN), plus(T1, 5 * MIN));
    expect(await relayAgain(figure, plus(T1, 5 * MIN))).toMatchObject({ outcome: 'draft' });
    const live = (await draftsOfCase(caseId))[0]!;
    expect(live.status, 'and it is on a card again, for his ✅').toBe('pending');
    expect((await caseRow(caseId)).status).toBe('relayed');
    expect(await cardSays(caseId)).toContain(CASE_STATUS_LINES.relayed);
  });

  /** A figure of his: the reply it becomes waits on its card for a ✅. */
  const FIGURE = `Ha ${TAG}, qabul qilamiz, eng kami 50 kg.`;

  /** The question told, answered with a figure, the reply on its card. */
  async function onItsCard(at: Date = T0): Promise<{ caseId: string; relay: string }> {
    const caseId = await askedAndTold(at);
    const relay = await answerRelayed(caseId, FIGURE, FIGURE, plus(at, 10 * MIN));
    expect((await draftOf(relay)).status).toBe('pending');
    return { caseId, relay };
  }

  /** The question told by day, answered at 23:00, the reply in the queue for the morning. */
  async function heldForTheNight(): Promise<{ caseId: string; relay: string }> {
    const caseId = await askedAndTold(tashkent(-1, 14));
    const relay = await answerRelayed(caseId, NO, RELAY, tashkent(-1, 23));
    await pump(tashkent(-1, 23), tashkent(0, 8));
    expect((await outboxOf(relay)).map((r) => r.status)).toEqual(['agent']);
    return { caseId, relay };
  }

  /** What the case says about itself, to a reader of its card and to one of the notices. */
  const over = async (caseId: string) => ({
    status: (await caseRow(caseId)).status,
    jobs: relayJobs().length,
    notices: (await notices()).length,
  });

  describe('a person’s own word stands', () => {
    it('he writes to the customer by hand before the morning: the answer is not carried after him, and the card says who wrote', async () => {
      const { caseId, relay } = await heldForTheNight();
      await typesByHand(`Uzr, suyuqlik olmaymiz ${TAG}.`, tashkent(0, 8, 5));
      await pump(tashkent(0, 8, 5), tashkent(0, 9));
      expect(bodies(), show()).toEqual([SENTENCE]);
      expect((await outboxOf(relay)).map((r) => r.status)).toEqual(['cancelled']);
      expect(await over(caseId)).toEqual({ status: 'closed', jobs: 0, notices: 0 });
      expect(await cardSays(caseId)).toContain(CASE_BY_HAND_LINE);
    });

    it('…and while the reply waited on its card: the minute’s sweep closes it the same way', async () => {
      const { caseId, relay } = await onItsCard();
      await typesByHand(`Eng kami 50 kg ${TAG}.`, plus(T0, 20 * MIN));
      await retireOnHumanReply(ownerId, PEER, msgSeq);
      expect((await draftOf(relay)).status).toBe('taken_over');
      await reopenStaleCaseAnswers(plus(T0, 21 * MIN));
      expect(await over(caseId)).toEqual({ status: 'closed', jobs: 0, notices: 0 });
      expect(await cardSays(caseId)).toContain(CASE_BY_HAND_LINE);
    });

    it.each([
      ['on its card', () => onItsCard()],
      ['in the queue for the morning', () => heldForTheNight()],
    ])('🙋 over a reply %s: the case is his too, and its card says so', async (_where, waiting) => {
      const { caseId, relay } = await waiting();
      expect(await pressesOnDraft('human', relay)).toMatchObject({ ok: true });
      expect(await over(caseId)).toEqual({ status: 'closed', jobs: 0, notices: 0 });
      expect(await cardSays(caseId)).toContain(CASE_STATUS_LINES.closed);
      await pump(tashkent(0, 8, 5), tashkent(0, 9));
      await reopenStaleCaseAnswers(tashkent(0, 9));
      expect(bodies(), show()).toEqual([SENTENCE]);
      expect(await over(caseId)).toEqual({ status: 'closed', jobs: 0, notices: 0 });
    });

    it('he wrote «1 daqiqa» by hand and answered on the card hours later: the answer cannot go under his line — he is told', async () => {
      const caseId = await askedAndTold(T0);
      await typesByHand(`1 daqiqa ${TAG}`, plus(T0, 5 * MIN));
      const relay = await answerRelayed(caseId, NO, RELAY, plus(T0, 3 * H));
      await pump(plus(T0, 3 * H), plus(T0, 3 * H + 5 * MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
      expect((await draftOf(relay)).status).toBe('taken_over');
      await reopenStaleCaseAnswers(plus(T0, 3 * H + 6 * MIN));
      await reopenStaleCaseAnswers(plus(T0, 3 * H + 7 * MIN));
      expect(await over(caseId)).toEqual({ status: 'closed', jobs: 0, notices: 1 });
      const [told] = await notices();
      expect(told).toContain('qo‘lda yozilgan');
      expect(told).toContain(NO);
      expect(told).toContain('Mijozga o‘zingiz yozing');
      expect(await cardSays(caseId)).toContain(CASE_BY_HAND_LINE);
    });

    /** What the pair read of an answer nobody will carry after a colleague's own line: his words back, and no button — the card has none left. */
    async function endedByHand(caseId: string): Promise<void> {
      expect(await over(caseId)).toEqual({ status: 'closed', jobs: 0, notices: 1 });
      const [told] = await notices();
      expect(told).toContain(NO);
      expect(told).toContain('qo‘lda yozilgan');
      expect(told).toContain('mijozga o‘zingiz yozing');
      expect(told).not.toMatch(/Savol yana sizda|Javob yozish|Suhbat meniki/u);
      expect(await cardSays(caseId)).toContain(CASE_BY_HAND_LINE);
    }

    it('answered on the card in the minute a colleague wrote by hand: the question ends there, and he is not sent back to a card with nothing to press', async () => {
      const caseId = await askedAndTold(T0);
      const job = await answers(caseId, NO);
      await typesByHand(`1 daqiqa ${TAG}`, plus(T0, 5 * MIN));
      queued.jobs.length = 0;
      expect(await relays(job, RELAY, { now: () => plus(T0, 5 * MIN + SEC) })).toMatchObject({ outcome: 'refused', reason: 'human_active' });
      await endedByHand(caseId);
      // The minute's own sweeps find nothing left to close and nobody left to tell.
      await settleCasesAnsweredByHand(null, plus(T0, 6 * MIN));
      await reopenStaleCaseAnswers(plus(T0, 30 * MIN));
      await endedByHand(caseId);
      expect(bodies(), show()).toEqual([SENTENCE]);
    });

    it('…and the same when the answer’s job died with its process and the quarter of an hour finds it', async () => {
      const caseId = await askedAndTold(T0);
      await answers(caseId, NO);
      await db.update(agentCases).set({ answeredAt: plus(T0, 5 * MIN) }).where(eq(agentCases.id, caseId));
      await typesByHand(`1 daqiqa ${TAG}`, plus(T0, 5 * MIN));
      queued.jobs.length = 0;
      await reopenStaleCaseAnswers(plus(T0, 25 * MIN));
      await endedByHand(caseId);
    });

    it('his ❌ on the reply’s card: nothing is written again, now or by the sweep', async () => {
      const { caseId, relay } = await onItsCard();
      expect(await pressesOnDraft('reject', relay)).toMatchObject({ ok: true });
      await reopenStaleCaseAnswers(plus(T0, H));
      expect(await over(caseId)).toEqual({ status: 'relayed', jobs: 0, notices: 0 });
    });

    it('his ✖ on the reply in the queue: the same', async () => {
      const { caseId, relay } = await heldForTheNight();
      const [row] = await db.select({ id: agentOutbox.id }).from(agentOutbox).where(eq(agentOutbox.draftId, relay));
      await cancelAgentReply({ id: ownerId }, row!.id, { actorId: ownerId });
      await reopenStaleCaseAnswers(tashkent(0, 9));
      await pump(tashkent(0, 8, 5), tashkent(0, 9, 30));
      expect(bodies(), show()).toEqual([SENTENCE]);
      expect(await over(caseId)).toEqual({ status: 'relayed', jobs: 0, notices: 0 });
    });
  });

  describe('a colleague’s one word closed the question (the third check of the queue, 2)', () => {
    const STILL = `Atir masalasi nima bo‘ldi ${TAG}?`;
    const ADVICE = 'Bu javob bo‘lmasa, mijozga o‘zingiz yozing.';
    /** What the pair heard of a customer who writes on after his question was closed by hand. */
    const told = async () => (await notices()).filter((t) => t.includes('Mijoz yana yozdi'));

    /** The minute's look for a person's own line. */
    const settles = (at: Date) => settleCasesAnsweredByHand({ managerUserId: ownerId, peerId: PEER }, at);

    /** The customer read «aniqlashtiryapman»; three minutes later a colleague sent one word from his phone. */
    async function closedBy(word: string, hasMedia = false): Promise<string> {
      const caseId = await askedAndTold(T0);
      await typesByHand(word, plus(T0, 3 * MIN), hasMedia);
      await settles(plus(T0, 3 * MIN + SEC));
      expect((await caseRow(caseId)).status).toBe('closed');
      return caseId;
    }

    /** He writes on while the AI keeps out of the chat after a person's line. */
    async function writesOnAt(line: string, at: Date): Promise<void> {
      const out = await writes(line, at, [compose(DRY_ANSWER)]);
      expect(out, j(out)).toMatchObject({ outcome: 'refused', reason: 'human_active' });
    }

    it('the closed card prints what was written by hand and what is left to do, and nobody is rung', async () => {
      const caseId = await closedBy('👍');
      expect(await cardSays(caseId)).toContain(`${CASE_BY_HAND_LINE}\n│ 👍\n${ADVICE}`);
      expect(await notices()).toEqual([]);
    });

    it('…a sticker has no words to print: it is named', async () => {
      const caseId = await closedBy('', true);
      expect(await cardSays(caseId)).toContain(`${CASE_BY_HAND_LINE}\n│ [stiker, rasm yoki video]\n${ADVICE}`);
    });

    /** A reply a colleague typed in the CRM, still on its way: no stored message yet. */
    const typesInCrm = (body: string, at: Date) =>
      db.insert(tgOutbox).values({ clientId, managerUserId: ownerId, peerId: PEER, body, queuedBy: colleagueId, queuedAt: at });

    /** The same story from the CRM: his line closes the question before Telegram has it. */
    async function closedFromCrm(): Promise<string> {
      const caseId = await askedAndTold(T0);
      // The question is stamped by the database's clock: put on the story's, or the reply was typed before it.
      await db.update(agentCases).set({ askedAt: T0 }).where(eq(agentCases.id, caseId));
      await typesInCrm(`Bir daqiqa ${TAG}`, plus(T0, 3 * MIN));
      await settles(plus(T0, 3 * MIN + SEC));
      expect((await caseRow(caseId)).status).toBe('closed');
      return caseId;
    }

    it('…and a reply typed in the CRM and still on its way is his word too', async () => {
      const caseId = await closedFromCrm();
      expect(await cardSays(caseId)).toContain(`${CASE_BY_HAND_LINE}\n│ Bir daqiqa ${TAG}\n${ADVICE}`);
    });

    it('a photo is named by its file — the one he sent from the phone, and the one still on its way from the CRM', async () => {
      const caseId = await askedAndTold(T0);
      await db.update(agentCases).set({ askedAt: T0 }).where(eq(agentCases.id, caseId));
      await typesByHand('', plus(T0, 3 * MIN), true);
      const [stored] = await db
        .select({ id: tgMessages.id })
        .from(tgMessages)
        .where(and(eq(tgMessages.managerUserId, ownerId), eq(tgMessages.peerId, PEER), eq(tgMessages.direction, 'out'), eq(tgMessages.body, '')));
      const file = (entityType: string, entityId: string) => ({
        entityType,
        entityId,
        kind: 'photo',
        storageKey: `agent-relay-test/${TAG}/${entityType}`,
        fileName: 'a.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 10,
        uploadedBy: colleagueId,
      });
      const [, leaving] = await db
        .insert(attachments)
        .values([file('tg_message', stored!.id), file('tg_outbox', colleagueId)])
        .returning({ id: attachments.id });
      try {
        await db.insert(tgOutbox).values({
          clientId,
          managerUserId: ownerId,
          peerId: PEER,
          body: `mana ${TAG}`,
          attachmentId: leaving!.id,
          queuedBy: colleagueId,
          queuedAt: plus(T0, 4 * MIN),
        });
        await settles(plus(T0, 5 * MIN));
        expect(await cardSays(caseId)).toContain(`${CASE_BY_HAND_LINE}\n│ [rasm]\n│ [rasm] mana ${TAG}\n${ADVICE}`);
      } finally {
        await db.delete(tgOutbox).where(eq(tgOutbox.managerUserId, ownerId));
        await db.delete(attachments).where(like(attachments.storageKey, `agent-relay-test/${TAG}/%`));
      }
    });

    it.each([
      ['Ok, rahmat!', 0],
      [STILL, 1],
    ] as const)('…under which his own question still stands unanswered in the chat: «%s» after it rings %d time(s)', async (line, times) => {
      await closedFromCrm();
      await writesOnAt(line, plus(T0, 40 * MIN));
      expect(await told()).toHaveLength(times);
      expect(await notices()).toHaveLength(times);
    });

    it('the customer still asks forty minutes later, the AI keeps out: the pair hear it — once for that question, whatever he writes after', async () => {
      const caseId = await closedBy('👍');
      await writesOnAt(STILL, plus(T0, 40 * MIN));
      expect(await told()).toHaveLength(1);
      const [said] = await told();
      expect(said).toContain(Q);
      expect(said).toContain('│ 👍');
      expect(said).toContain(ADVICE);
      expect(said, 'no hour is promised').not.toMatch(/\d{1,2}:\d{2}/u);
      await writesOnAt(`Javobingiz bormi ${TAG}?`, plus(T0, 50 * MIN));
      expect(await told()).toHaveLength(1);
      expect(bodies(), show()).toEqual([SENTENCE]);
      expect((await caseRow(caseId)).status).toBe('closed');
    });

    it('he writes on before the minute’s look has closed the question: closed and told in the same minute', async () => {
      const caseId = await askedAndTold(T0);
      await typesByHand('👍', plus(T0, 3 * MIN));
      await writesOnAt(STILL, plus(T0, 3 * MIN + 30 * SEC));
      expect((await caseRow(caseId)).status).toBe('closed');
      expect(await told()).toHaveLength(1);
    });

    it('a second line by hand keeps the AI out for longer, and the customer’s question is still heard of', async () => {
      await closedBy('👍');
      await typesByHand(`hozir ${TAG}`, plus(T0, 100 * MIN));
      await writesOnAt(STILL, plus(T0, 200 * MIN));
      const [said] = await told();
      expect(said).toContain(`│ 👍\n│ hozir ${TAG}`);
    });

    it.each(['Ok, rahmat!', 'Xo‘p aka', 'Rahmat, tushundim', '👍'])('«%s» asks for nothing: nobody is rung', async (ack) => {
      await closedBy('👍');
      await writes(ack, plus(T0, 40 * MIN), [compose(DRY_ANSWER)]);
      expect(await notices()).toEqual([]);
    });

    it('a customer who was promised nothing is not reported: no holding sentence went', async () => {
      await setSetting('agent_holding_on', false, ownerId);
      await asks({ at: T0 });
      await onClock(T0);
      await pump(plus(T0, SEC), plus(T0, MIN));
      expect(bodies(), show()).toEqual([]);
      await typesByHand('👍', plus(T0, 3 * MIN));
      await settles(plus(T0, 3 * MIN + SEC));
      expect((await onlyCase()).status).toBe('closed');
      await writesOnAt(STILL, plus(T0, 40 * MIN));
      expect(await notices()).toEqual([]);
    });

    it('a chat a person took (🙋) is his: nobody is rung about it', async () => {
      await closedBy('👍');
      const until = plus(T0, DAY_MS);
      await db
        .insert(agentConversations)
        .values({ managerUserId: ownerId, peerId: PEER, humanUntil: until })
        .onConflictDoUpdate({ target: [agentConversations.managerUserId, agentConversations.peerId], set: { humanUntil: until } });
      await writesOnAt(STILL, plus(T0, 40 * MIN));
      expect(await notices()).toEqual([]);
    });

    it('he is being answered by hand already when the run looks: nobody is rung', async () => {
      await closedBy('👍');
      const anchor = await inbound(STILL, plus(T0, 41 * MIN));
      await typesInCrm(`Eng kami 50 kg ${TAG}.`, plus(T0, 40 * MIN + 20 * SEC));
      const out = await handleInbound(
        { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
        { callModel: scripted([compose(DRY_ANSWER)]), now: () => plus(T0, 41 * MIN) },
      );
      expect(out, j(out)).toMatchObject({ outcome: 'refused', reason: 'human_active' });
      expect(await notices()).toEqual([]);
    });

    it('a question closed two days ago is not what he writes about', async () => {
      const caseId = await closedBy('👍');
      await db.update(agentCases).set({ closedAt: plus(T0, -2 * DAY_MS) }).where(eq(agentCases.id, caseId));
      await writesOnAt(STILL, plus(T0, 40 * MIN));
      expect(await notices()).toEqual([]);
    });

    it('on the AI’s own account both of the pair hear of him: a question that is closed climbs to nobody', async () => {
      const deputyId = await makeUser(`Yetkazish o‘rinbosari ${SUFFIX}`, 'super_admin', '53');
      const seatBefore = await db.select().from(settings).where(eq(settings.key, AGENT_SEAT_KEY));
      const pair = eq(agentDesignations.topic, 'supervisor');
      const pairBefore = await db.select().from(agentDesignations).where(pair);
      try {
        await closedBy('👍');
        await db
          .insert(settings)
          .values({ key: AGENT_SEAT_KEY, value: ownerId })
          .onConflictDoUpdate({ target: settings.key, set: { value: ownerId } });
        await db.delete(agentDesignations).where(pair);
        await db.insert(agentDesignations).values([
          { topic: 'supervisor', userId: colleagueId, rank: 1 },
          { topic: 'supervisor', userId: deputyId, rank: 2 },
        ]);
        await writesOnAt(STILL, plus(T0, 40 * MIN));
        for (const id of [colleagueId, deputyId]) expect(await notices(id)).toEqual([expect.stringContaining('Mijoz yana yozdi')]);
      } finally {
        await db.delete(agentDesignations).where(pair);
        if (pairBefore.length > 0) await db.insert(agentDesignations).values(pairBefore);
        await db.delete(settings).where(eq(settings.key, AGENT_SEAT_KEY));
        if (seatBefore.length > 0) await db.insert(settings).values(seatBefore);
        await db.delete(notifications).where(inArray(notifications.userId, [colleagueId, deputyId]));
        await db.update(users).set({ active: false }).where(eq(users.id, deputyId));
      }
    });

    it('nobody could be told — the account’s holder signs in no more: the word is kept for the next line, not spent', async () => {
      await closedBy('👍');
      await db.update(users).set({ active: false }).where(eq(users.id, ownerId));
      try {
        await writesOnAt(STILL, plus(T0, 40 * MIN));
        expect(await notices()).toEqual([]);
      } finally {
        await db.update(users).set({ active: true }).where(eq(users.id, ownerId));
      }
      await writesOnAt(`Javobingiz bormi ${TAG}?`, plus(T0, 50 * MIN));
      expect(await told()).toHaveLength(1);
    });

    it('who has just read that his answer could not go after the line by hand is not rung again for the same question', async () => {
      const caseId = await askedAndTold(T0);
      const job = await answers(caseId, NO);
      await typesByHand(`1 daqiqa ${TAG}`, plus(T0, 5 * MIN));
      await relays(job, RELAY, { now: () => plus(T0, 5 * MIN + SEC) });
      expect(await notices()).toHaveLength(1);
      await writesOnAt(STILL, plus(T0, 40 * MIN));
      expect(await notices()).toHaveLength(1);
    });
  });

  describe('a customer who writes between two messages of the reply', () => {
    const HALVES = [`Afsuski, suyuq yuk olmaymiz ${TAG}.`, 'Boshqa yukingiz bormi?'];

    /** The reply of two messages, its first one sent, and his line before the second. */
    async function cutInTwo(): Promise<{ caseId: string; at: Date }> {
      const caseId = await askedAndTold(T0);
      const from = plus(T0, 10 * MIN);
      const job = await answers(caseId, NO);
      const out = await handleCaseAnswer(job, { callModel: scripted([compose('', { reply_parts: HALVES })]), now: () => from });
      expect(out, j(out)).toMatchObject({ outcome: 'draft' });
      await onClock(from);
      queued.jobs.length = 0;
      let at = from;
      while (bodies().length < 2) at = await pump(at, plus(at, SEC));
      // Eight seconds to read it and answer; the second message is still being typed.
      at = plus(at, 8 * SEC);
      await writes(DRY, at, [compose(DRY_ANSWER)]);
      await pump(at, plus(at, 2 * MIN));
      expect(bodies(), show()).toEqual([SENTENCE, HALVES[0], DRY_ANSWER]);
      expect((await caseRow(caseId)).status).toBe('answered');
      expect(await cardSays(caseId)).toContain(CASE_AGAIN_LINE);
      return { caseId, at: plus(at, 4 * MIN) };
    }

    it('the AI is told what he has read already, and writes the rest', async () => {
      const { caseId, at } = await cutInTwo();
      const [job] = relayJobs();
      queued.jobs.length = 0;
      const seen: ModelRequest[] = [];
      const out = await handleCaseAnswer(job!.data as AgentCaseAnswerJob, { callModel: capturing(seen, [compose(HALVES[1]!)]), now: () => at });
      expect(out, j(out)).toMatchObject({ outcome: 'draft' });
      expect(JSON.stringify(seen)).toContain('Shu javobdan bir qismi mijozga yuborilgan');
      const [card] = await draftsOfCase(caseId);
      if (card!.status === 'pending') await approves(card!.id);
      await onClock(at);
      await pump(at, plus(at, H));
      expect(bodies(), show()).toEqual([SENTENCE, HALVES[0], DRY_ANSWER, HALVES[1]]);
      expect(await over(caseId)).toEqual({ status: 'relayed', jobs: 0, notices: 0 });
    });

    it('nothing is left to say: the answer has reached him — nobody is told it did not, and nothing asks again', async () => {
      const { caseId, at } = await cutInTwo();
      const [job] = relayJobs();
      queued.jobs.length = 0;
      const out = await handleCaseAnswer(job!.data as AgentCaseAnswerJob, {
        callModel: scripted([compose('', { reply_needed: false, reply_parts: [] })]),
        now: () => at,
      });
      expect(out).toMatchObject({ outcome: 'no_reply' });
      for (const minutes of [1, 20, 40]) await reopenStaleCaseAnswers(plus(at, minutes * MIN));
      expect(await over(caseId)).toEqual({ status: 'relayed', jobs: 0, notices: 0 });
      expect(await cardSays(caseId)).toContain(CASE_STATUS_LINES.relayed);
    });

    it('…but «no reply needed» about an answer he has read nothing of is told, as ever', async () => {
      const { caseId } = await heldForTheNight();
      await writes(DRY, tashkent(0, 8, 10), [compose(DRY_ANSWER)]);
      await pump(tashkent(0, 8, 10), tashkent(0, 8, 40));
      const [job] = relayJobs();
      queued.jobs.length = 0;
      const out = await handleCaseAnswer(job!.data as AgentCaseAnswerJob, {
        callModel: scripted([compose('', { reply_needed: false, reply_parts: [] })]),
        now: () => tashkent(0, 8, 45),
      });
      expect(out).toMatchObject({ outcome: 'no_reply' });
      expect(await over(caseId)).toEqual({ status: 'open', jobs: 0, notices: 1 });
    });
  });

  describe('it never circles: what cannot go is told', () => {
    it('the line it answers is gone from Telegram: written twice, refused twice — then his again, with the reason, once', async () => {
      const { caseId } = await heldForTheNight();
      const [{ anchor }] = await db
        .select({ anchor: agentCases.anchorTgMessageId })
        .from(agentCases)
        .where(eq(agentCases.id, caseId)) as [{ anchor: bigint }];
      deletedThere.add(anchor);
      await pump(tashkent(0, 8), tashkent(0, 8, 40));
      expect((await caseRow(caseId)).status, 'the first refusal: it goes again').toBe('answered');
      const again = `Suyuq yukni olmaymiz, uzr ${TAG}.`;
      expect(await relayAgain(again, tashkent(0, 8, 45))).toMatchObject({ outcome: 'draft' });
      const [second] = await draftsOfCase(caseId);
      if (second!.status === 'pending') await approves(second!.id);
      await onClock(tashkent(0, 8, 46));
      await pump(tashkent(0, 8, 46), tashkent(0, 9, 30));
      expect(bodies(), show()).toEqual([SENTENCE]);
      expect(relayJobs(), 'the second refusal is the last').toEqual([]);

      for (const minute of [31, 32, 50]) await reopenStaleCaseAnswers(tashkent(0, 9, minute));
      expect(await over(caseId)).toEqual({ status: 'open', jobs: 0, notices: 1 });
      const [told] = await notices();
      expect(told).toContain('AI javobingizni mijozga yetkazmadi');
      expect(told).toContain('mijoz xabarini o‘chirib tashlagan');
      expect(told).toContain(NO);
      // …and the card asks him again, so his next answer has somewhere to go.
      expect((await agentPress(ownerId, 'i', caseId, undefined)).arm).toMatchObject({ kind: 'agent_case' });
    });

    it('Telegram itself refuses it: no second copy, he is told within the minute', async () => {
      const { caseId, relay } = await heldForTheNight();
      telegramSays = () => new Error('403: CHAT_WRITE_FORBIDDEN (caused by messages.SendMessage)');
      await pump(tashkent(0, 8), tashkent(0, 8, 40));
      expect((await outboxOf(relay)).map((r) => r.status)).toEqual(['failed']);
      expect(relayJobs()).toEqual([]);
      await reopenStaleCaseAnswers(tashkent(0, 8, 41));
      await reopenStaleCaseAnswers(tashkent(0, 8, 42));
      expect(await over(caseId)).toEqual({ status: 'open', jobs: 0, notices: 1 });
      expect((await notices())[0]).toContain('bu chatga yozib bo‘lmaydi');
    });

    it('a customer who writes on before every ✅: six replies are written from one answer at most, then he is told', async () => {
      const { caseId } = await onItsCard();
      let at = plus(T0, 10 * MIN);
      for (let n = 1; n <= 6; n++) {
        await writes(`${DRY} ${'a'.repeat(n)}`, plus(at, MIN), [compose(`${DRY_ANSWER} ${'b'.repeat(n)}`)]);
        if (n === 6) break;
        expect(await relayAgain(FIGURE, plus(at, 5 * MIN)), String(n)).toMatchObject({ outcome: 'draft' });
        at = plus(at, 10 * MIN);
      }
      expect(await draftsOfCase(caseId)).toHaveLength(6);
      expect(relayJobs(), 'a seventh is not written').toEqual([]);
      await reopenStaleCaseAnswers(plus(at, 2 * MIN));
      expect(await over(caseId)).toEqual({ status: 'open', jobs: 0, notices: 1 });
      expect((await notices())[0]).toContain('mijoz har safar yana yozdi');
    }, 60_000);

    it('nobody pressed its card for a day: he hears that the customer’s line is too old, not a second card', async () => {
      // Nobody told the customer anything: the reply keeps an ordinary reply's day.
      await setHoldingOn(presser(), false, { actorId: ownerId });
      await asks({ at: T0 });
      const caseId = (await onlyCase()).id;
      const relay = await answerRelayed(caseId, FIGURE, FIGURE, plus(T0, 10 * MIN));
      await expireStaleDrafts(plus(T0, 25 * H));
      expect((await draftOf(relay)).status).toBe('expired');
      await reopenStaleCaseAnswers(plus(T0, 25 * H));
      const [job] = relayJobs();
      queued.jobs.length = 0;
      const out = await handleCaseAnswer(job!.data as AgentCaseAnswerJob, { callModel: scripted([compose(FIGURE)]), now: () => plus(T0, 25 * H + 3 * MIN) });
      expect(out).toMatchObject({ outcome: 'skipped', reason: 'no_fresh_inbound' });
      expect(await over(caseId)).toEqual({ status: 'expired', jobs: 0, notices: 1 });
      expect(await cardSays(caseId)).toContain(CASE_STATUS_LINES.expired);
      expect((await notices())[0]).toContain('24 soat');
    });

    it('lost more than a week after the question: the case ends, and he is told to write himself', async () => {
      const { caseId, relay } = await onItsCard();
      await db.update(agentCases).set({ askedAt: plus(T0, -8 * DAY_MS) }).where(eq(agentCases.id, caseId));
      await db.update(agentDrafts).set({ status: 'expired' }).where(eq(agentDrafts.id, relay));
      await reopenStaleCaseAnswers(plus(T0, H));
      await reopenStaleCaseAnswers(plus(T0, H + MIN));
      expect(await over(caseId)).toEqual({ status: 'expired', jobs: 0, notices: 1 });
      expect(await cardSays(caseId)).toContain(CASE_STATUS_LINES.expired);
      expect((await notices())[0]).toContain('Mijozga o‘zingiz yozing');
    });
  });

  it('«o‘zi yuborish» switched off over a reply the machine had pressed: nobody else notices, so the sweep sends it again', async () => {
    const { caseId, relay } = await heldForTheNight();
    await db.transaction((tx) => disarmAutoInTx(tx, 'manual', ownerId, { takeBack: true }));
    expect((await outboxOf(relay)).map((r) => r.status)).toEqual(['cancelled']);
    expect((await caseRow(caseId)).status).toBe('relayed');
    await reopenStaleCaseAnswers(tashkent(0, 8, 31));
    expect(await over(caseId)).toEqual({ status: 'answered', jobs: 1, notices: 0 });
    expect(await cardSays(caseId)).toContain(CASE_AGAIN_LINE);
    const again = `Suyuq yukni olmaymiz, uzr ${TAG}.`;
    expect(await relayAgain(again, tashkent(0, 8, 35))).toMatchObject({ outcome: 'draft' });
    const [card] = await draftsOfCase(caseId);
    expect(card!.status, 'nothing goes by itself now: it is his to press').toBe('pending');
    await approves(card!.id);
    await onClock(tashkent(0, 8, 36));
    await pump(tashkent(0, 8, 36), tashkent(0, 9));
    expect(bodies(), show()).toEqual([SENTENCE, again]);
    expect(await over(caseId)).toEqual({ status: 'relayed', jobs: 0, notices: 0 });
  });

  it('asked by two at once — the pump’s hook and the sweep — it goes again once', async () => {
    const { caseId, relay } = await onItsCard();
    await db.update(agentDrafts).set({ status: 'superseded' }).where(eq(agentDrafts.id, relay));
    const at = plus(T0, 20 * MIN);
    const both = await Promise.all([settleRelay(caseId, at), settleRelay(caseId, at)]);
    expect([...both].sort()).toEqual(['again', 'stands']);
    expect(relayJobs()).toHaveLength(1);
  });

  it('the reply rewritten on its own card (📝) is the same answer: nothing is sent beside it', async () => {
    const { caseId, relay } = await onItsCard();
    const lesson = `Salomga avval salom bilan javob ber, keyin bitta savol ber ${TAG}.`;
    try {
      expect((await agentPress(ownerId, 'l', relay, undefined)).arm).toMatchObject({ kind: 'agent_lesson' });
      botMsgSeq += 1;
      const echo = await agentText(ownerId, { kind: 'agent_lesson', payload: { draftId: relay } }, lesson, botMsgSeq);
      const [, , id, token] = echo!.buttons![0]![0]!.callback_data.split(':');
      queued.jobs.length = 0;
      await agentPress(ownerId, 'y', id!, token);
      const job = queued.jobs.find((x) => x.name === JOB_AGENT_OWNER_ANSWER)!.data as AgentOwnerAnswerJob;
      queued.jobs.length = 0;
      const rewritten = `Assalomu alaykum ${TAG}! Ha, qabul qilamiz.`;
      const out = await handleLessonRedraft(job, { callModel: scripted([compose(rewritten)]), now: () => plus(T0, 15 * MIN) });
      expect(out, j(out)).toMatchObject({ outcome: 'draft' });
      expect((await draftOf(relay)).status).toBe('superseded');

      await reopenStaleCaseAnswers(plus(T0, 20 * MIN));
      expect(await over(caseId)).toEqual({ status: 'relayed', jobs: 0, notices: 0 });
      await approves((out as { draftId: string }).draftId);
      await onClock(plus(T0, 21 * MIN));
      await pump(plus(T0, 21 * MIN), plus(T0, H));
      expect(bodies(), show()).toEqual([SENTENCE, rewritten]);
    } finally {
      await db.delete(agentLessons).where(eq(agentLessons.createdBy, ownerId));
    }
  });

  it('the AI is told the question still waits while the customer has not read the answer — and not after he has', async () => {
    const waitingLine = (seen: ModelRequest[]) => /Javob kutilayotgan savollar[^\\]*/u.exec(JSON.stringify(seen))?.[0];
    const { relay } = await onItsCard();
    const seen: ModelRequest[] = [];
    // The very run that takes the card's place: without the line it would ask the pair the same thing a second time.
    await writes(DRY, plus(T0, 20 * MIN), [compose(DRY_ANSWER)], seen);
    expect(waitingLine(seen), 'the reply waits on its card').toContain(Q);
    expect((await draftOf(relay)).status).toBe('superseded');

    expect(await relayAgain(FIGURE, plus(T0, 30 * MIN))).toMatchObject({ outcome: 'draft' });
    await approves((await draftsOfCase((await onlyCase()).id))[0]!.id);
    await onClock(plus(T0, 31 * MIN));
    await pump(plus(T0, 31 * MIN), plus(T0, H));
    expect(bodies().at(-1), show()).toBe(FIGURE);
    const after: ModelRequest[] = [];
    await writes(`Rahmat ${TAG}`, plus(T0, 2 * H), [compose(`Marhamat ${TAG}.`)], after);
    expect(waitingLine(after)).toMatch(/: yo'q$/u);
  });
});

/* --------------------------------------------------------------------------- the places in the hour and in the day */

let otherChats = 0;

/** A chat of its own: a customer's line and an approved reply to it — already `sent` at `at`, or `parts` messages waiting since then. */
async function replyElsewhere(at: Date, parts: number, sent = false): Promise<string> {
  otherChats += 1;
  const peer = OTHER + BigInt(otherChats);
  msgSeq += 1n;
  const anchor = msgSeq;
  await db.insert(tgMessages).values({
    clientId,
    managerUserId: ownerId,
    peerId: peer,
    tgMessageId: anchor,
    direction: 'in',
    body: `Narxi qancha ${TAG}?`,
    sentAt: plus(at, -30 * SEC),
  });
  const [d] = await db
    .insert(agentDrafts)
    .values({ managerUserId: ownerId, peerId: peer, clientId, anchorTgMessageId: anchor, status: 'approved' })
    .returning({ id: agentDrafts.id });
  for (let n = 1; n <= parts; n++) {
    msgSeq += 1n;
    const when = at.toISOString();
    // `part_no` is written in SQL alone (outbox-parts.ts): a database one migration behind has no such column.
    const [row] = await db.execute<{ id: string }>(sql`
      INSERT INTO agent_outbox (draft_id, manager_user_id, peer_id, client_id, body, random_id, answers_tg_message_id,
                                status, queued_by, queued_at, next_step_at, part_no, sent_at, tg_message_id)
      VALUES (${d!.id}::uuid, ${ownerId}::uuid, ${String(peer)}::bigint, ${clientId}::uuid, ${`javob ${TAG} ${otherChats}/${n}`},
              ${String(BigInt(Date.now()) * 1_000_000n + msgSeq)}::bigint, ${String(anchor)}::bigint,
              ${sent ? 'sent' : n === 1 ? 'agent' : 'parked'}, ${ownerId}::uuid, ${when}::timestamptz, ${when}::timestamptz, ${n},
              ${sent ? when : null}::timestamptz, ${sent ? String(msgSeq) : null}::bigint)
      RETURNING id`);
    onTheirClock.add(row!.id);
  }
  return String(peer);
}

/** When the first message to that chat left, in whole minutes from `from`; Infinity when none did. */
function leftAfter(peer: string, from: Date): number {
  const first = wentOut.find((w) => w.peer === peer);
  return first ? Math.round((first.at.getTime() - from.getTime()) / MIN) : Infinity;
}

const GREET = `Assalomu alaykum ${TAG}! Aniqlashtirib beraman.`;

describe('a reply asks for one place, and its chat’s replies leave in their order (review SEND-3)', () => {
  it('a reply of two messages leaves within the hour, though one-message replies to other chats keep coming', async () => {
    const from = plus(T0, -3 * H);
    // The hour is full to its cap, a place falling free every three minutes — and somebody new asks for it every three.
    for (let n = 1; n <= 20; n++) await replyElsewhere(plus(from, -n * 3 * MIN), 1, true);
    const two = await replyElsewhere(from, 2);
    for (let m = 1; m <= 210; m += 3) await replyElsewhere(plus(from, m * MIN), 1);
    await pump(from, plus(from, 5 * H));
    expect(leftAfter(two, from), show()).toBeLessThanOrEqual(60);
    // Begun, it is finished: the second message waits for no place of its own.
    const [first, second] = wentOut.filter((w) => w.peer === two);
    expect(second!.at.getTime() - first!.at.getTime()).toBeLessThan(MIN);
  }, 180_000);

  it.each([
    ['the hour half empty', 10, 5],
    ['one place left in the hour', 19, 5],
    ['no place left — and one that falls free between the two', 20, 7],
  ])('the AI’s own reply is not overtaken by the answer to the question it asked: %s', async (_when, used, minutesAgo) => {
    for (let n = 0; n < used; n++) await replyElsewhere(plus(T0, -minutesAgo * MIN - n * SEC), 1, true);
    await asks({ at: T0, reply: GREET });
    const caseId = (await onlyCase()).id;
    await onClock(T0);
    await pump(plus(T0, SEC), plus(T0, 3 * MIN));
    await answerRelayed(caseId, NO, RELAY, plus(T0, 3 * MIN));
    await pump(plus(T0, 3 * MIN), plus(T0, 3 * H));
    // The customer reads them in the order they were written, and none is taken for a person's hand.
    expect(bodies(), show()).toEqual([GREET, SENTENCE, RELAY]);
  });

  it('a reply the day’s cap holds until midnight does not keep its chat silent once the cap is raised', async () => {
    const before = await readSendCaps();
    const dayCap = (n: number) => db.update(agentSendCaps).set({ dayCap: n }).where(eq(agentSendCaps.id, 1));
    try {
      await replyElsewhere(plus(T0, -2 * H), 1, true);
      await writes(DRY, T0, [compose(DRY_ANSWER)]);
      // He lowers the cap under a reply already approved: it waits for the day to turn…
      await dayCap(1);
      await pump(plus(T0, SEC), plus(T0, MIN));
      expect(bodies(), show()).toEqual([]);
      // …raises it, and the customer writes again.
      await dayCap(80);
      const next = `Ha ${TAG}, Guanchjoudan ham olamiz.`;
      await writes(`Guanchjoudan-chi ${TAG}?`, plus(T0, H), [compose(next)]);
      await pump(plus(T0, H), plus(T0, H + 5 * MIN));
      expect(bodies(), show()).toEqual([next]);
    } finally {
      await __restoreSendCaps(before);
    }
  });

  it.each([
    ['that same night', () => tashkent(-1, 23, 10)],
    ['five minutes before it goes', () => tashkent(0, 8, 25)],
  ])('a reply held for the morning does not hold back the answer to his next line: %s', async (_when, at) => {
    await asks({ at: tashkent(-1, 14) });
    await onClock(tashkent(-1, 14));
    await pump(tashkent(-1, 14), tashkent(-1, 14, 1));
    await answerRelayed((await onlyCase()).id, NO, RELAY, tashkent(-1, 22, 30));
    await pump(tashkent(-1, 22, 30), tashkent(-1, 23));
    await writes(DRY, at(), [compose(DRY_ANSWER)]);
    await pump(at(), plus(at(), 4 * MIN));
    expect(bodies(), show()).toEqual([SENTENCE, DRY_ANSWER]);
  });
});

describe('a wait the card promises is kept (review SEND-8)', () => {
  it('the thirteenth reply of a chat’s day: «08:30 da ketadi» — and at 08:30 it goes', async () => {
    const earlier = await inbound(`Salom ${TAG}`, plus(T0, -4 * H));
    for (let n = 0; n < 12; n++) {
      const [d] = await db
        .insert(agentDrafts)
        .values({ managerUserId: ownerId, peerId: PEER, clientId, anchorTgMessageId: earlier, status: 'approved' })
        .returning({ id: agentDrafts.id });
      msgSeq += 1n;
      const at = plus(T0, -(n + 2) * 15 * MIN);
      await db.insert(agentOutbox).values({
        draftId: d!.id,
        managerUserId: ownerId,
        peerId: PEER,
        clientId,
        body: `javob ${n}`,
        randomId: BigInt(Date.now()) * 1_000_000n + msgSeq,
        answersTgMessageId: earlier,
        status: 'sent',
        queuedBy: ownerId,
        queuedAt: at,
        nextStepAt: at,
        sentAt: at,
      });
    }
    const out = await writes(DRY, T0, [compose(DRY_ANSWER)]);
    await pump(plus(T0, SEC), plus(T0, MIN));
    // What the card prints as «08:30 da ketadi» — read off the row, the card's own clock being the real one.
    const [waiting] = await db.select({ at: agentOutbox.nextStepAt }).from(agentOutbox).where(eq(agentOutbox.draftId, out.draftId!));
    expect(waiting!.at).toEqual(tashkent(1, 8, 30));
    await pump(plus(T0, MIN), tashkent(1, 8, 45));
    expect(bodies(), show()).toEqual([DRY_ANSWER]);
    expect(wentOut[0]!.at.getTime()).toBeGreaterThanOrEqual(tashkent(1, 8, 30).getTime());
  });
});

describe('a card says only what the queue can keep (the third check of the queue, 3, 6, 7, 8)', () => {
  let caps: Awaited<ReturnType<typeof readSendCaps>>;
  beforeEach(async () => {
    caps = await readSendCaps();
    // Nothing goes by itself here: each reply waits on its card for his ✅, at the hour the story gives it.
    await setAutoArmed(presser(), false, { actorId: ownerId });
    vi.useFakeTimers({ toFake: ['Date'], now: tashkent(-2, 12) });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await __restoreSendCaps(caps);
  });
  const setCaps = (set: { dayCap?: number; hourCap?: number }) =>
    db.update(agentSendCaps).set(set).where(eq(agentSendCaps.id, 1));

  /** The customer writes at `asked`, the AI's reply waits on its card, and at `pressed` he presses ✅. */
  async function approvedAt(line: string, reply: string, asked: Date, pressed: Date) {
    vi.setSystemTime(asked);
    const { draftId } = await writes(line, asked, [compose(reply)]);
    vi.setSystemTime(pressed);
    const press = await pressesOnDraft('send', draftId!);
    // The press wrote its rows on the story's own clock: `onClock` has nothing to put right.
    const rows = await db.select({ id: agentOutbox.id }).from(agentOutbox).where(eq(agentOutbox.draftId, draftId!));
    for (const r of rows) onTheirClock.add(r.id);
    return { id: draftId!, press };
  }

  it('a ✅ at night that could leave only after his line is a day old: refused at the press, with the text to send himself', async () => {
    vi.setSystemTime(tashkent(-2, 8, 5));
    const { draftId } = await writes(DRY, tashkent(-2, 8, 5), [compose(DRY_ANSWER)]);
    vi.setSystemTime(tashkent(-2, 22, 50));
    const press = await agentPress(ownerId, 's', draftId!, await digestOf(draftId!));
    // No «✅ 08:30 da ketadi» — the hour would only have cancelled it.
    expect(press.toast).toBe('⛔ Javob yuborilmadi');
    expect(press.reply).toBe(
      'Javob endi ertalab ketardi, unga qadar mijozning xabari juda eskiradi — navbatga qo‘yilmadi. Matnni nusxalab mijozga o‘zingiz yozing.' +
        `\n\n${DRY_ANSWER}`,
    );
    expect(await outboxOf(draftId!)).toEqual([]);
    expect((await draftOf(draftId!)).status, 'his card still waits: ✏️, ❌ and 🙋 are his').toBe('pending');
    await pump(tashkent(-2, 22, 50), tashkent(-1, 12));
    expect(bodies(), show()).toEqual([]);
  });

  it('…and one whose line is still young in the morning is promised 08:30, and goes then', async () => {
    const reply = await approvedAt(DRY, DRY_ANSWER, tashkent(-2, 8, 40), tashkent(-2, 22, 50));
    expect(reply.press).toEqual({ ok: true, status: 'approved', sendAt: tashkent(-1, 8, 30), requestId: null });
    await pump(tashkent(-2, 22, 50), tashkent(-1, 8, 45));
    expect(bodies(), show()).toEqual([DRY_ANSWER]);
    expect(wentOut[0]!.at.getTime()).toBeGreaterThanOrEqual(tashkent(-1, 8, 30).getTime());
  });

  it('the answer a customer was promised keeps its week: the same ✅ is taken, and it goes in the morning', async () => {
    const asked = tashkent(-2, 8, 5);
    vi.setSystemTime(asked);
    // The question's own hour, as he runs the AI: the line «javobini shu yerga yozaman» goes by itself…
    await db.update(agentAutoConfig).set({ armedAt: tashkent(-2, 7), armedBy: ownerId, disarmedAt: null, disarmReason: null }).where(eq(agentAutoConfig.id, 1));
    await asks({ at: asked });
    await onClock(asked);
    await pump(asked, plus(asked, MIN));
    expect(bodies(), 'he was told the answer will come').toEqual([SENTENCE]);
    // …and the answer, late in the evening, waits for his ✅.
    vi.setSystemTime(tashkent(-2, 22, 45));
    await setAutoArmed(presser(), false, { actorId: ownerId });
    const relay = await answerRelayed((await onlyCase()).id, NO, RELAY, tashkent(-2, 22, 45));
    vi.setSystemTime(tashkent(-2, 22, 50));
    expect(await pressesOnDraft('send', relay)).toEqual({ ok: true, status: 'approved', sendAt: tashkent(-1, 8, 30), requestId: null });
    for (const r of await db.select({ id: agentOutbox.id }).from(agentOutbox).where(eq(agentOutbox.draftId, relay))) onTheirClock.add(r.id);
    await pump(tashkent(-2, 22, 50), tashkent(-1, 8, 45));
    expect(bodies(), show()).toEqual([SENTENCE, RELAY]);
  });

  it('the morning’s day is full: the ✅ at 23:00 is refused in words about the day it would leave in, not about today', async () => {
    await setCaps({ dayCap: 1 });
    const held = await replyElsewhere(tashkent(-2, 22, 30), 1);
    await db.update(agentOutbox).set({ releaseAt: tashkent(-1, 8, 30), nextStepAt: tashkent(-1, 8, 30) }).where(eq(agentOutbox.peerId, BigInt(held)));
    vi.setSystemTime(tashkent(-2, 19));
    const { draftId } = await writes(DRY, tashkent(-2, 19), [compose(DRY_ANSWER)]);
    vi.setSystemTime(tashkent(-2, 23));
    // Nothing has gone today: «bugungi chegara tugadi» would send him looking for a sender who does not exist.
    expect((await sendsToday(ownerId, null, tashkent(-2, 23), 1)).used).toBe(0);
    const press = await agentPress(ownerId, 's', draftId!, await digestOf(draftId!));
    expect(press.toast).toBe('⛔ Chegara tugadi');
    expect(press.reply).toBe(
      'Javob bugun emas, keyinroq ketardi — o‘sha kunning AI yuborish chegarasida unga joy yo‘q. Matnni nusxalab o‘zingiz yuboring.' +
        `\n\n${DRY_ANSWER}`,
    );
    expect(await outboxOf(draftId!)).toEqual([]);
  });

  it('…and by day a day that is spent is still today’s', async () => {
    await setCaps({ dayCap: 1 });
    await replyElsewhere(tashkent(-2, 10), 1, true);
    vi.setSystemTime(tashkent(-2, 14));
    const { draftId } = await writes(DRY, tashkent(-2, 14), [compose(DRY_ANSWER)]);
    const press = await agentPress(ownerId, 's', draftId!, await digestOf(draftId!));
    expect(press.reply).toBe(`Bugungi AI yuborish chegarasi tugadi — matnni nusxalab o'zingiz yuboring.\n\n${DRY_ANSWER}`);
  });

  it('held once more, to an hour his line would be too old at: it ends there and then, with the reason — never at that hour', async () => {
    await setCaps({ dayCap: 2 });
    const reply = await approvedAt(DRY, DRY_ANSWER, tashkent(-2, 19), tashkent(-2, 22, 40));
    expect(reply.press).toEqual({ ok: true, status: 'approved', sendAt: tashkent(-1, 8, 30), requestId: null });
    expect(await standsAs(reply.id)).toMatch(/^✅ Tasdiqlandi · .*08:30 da ketadi\.$/u);
    // The morning's two places go to others before it.
    for (const minute of [5, 10]) await replyElsewhere(tashkent(-1, 8, minute), 1, true);
    await pump(tashkent(-1, 8, 29), tashkent(-1, 8, 35));
    // Told at 08:30, when he can still write himself — not at the next one, where his card used to promise it.
    expect(await standsAs(reply.id)).toBe(
      '✖ Yuborilmadi — ketadigan vaqtigacha mijozning xabari 24 soatdan eski bo‘lib qolardi.',
    );
    await pump(tashkent(-1, 8, 35), tashkent(0, 9));
    expect(bodies(), show()).toEqual([]);
  });

  it('Telegram says «wait 40 minutes» at 21:45: no hour until the night names one, and that one is kept', async () => {
    telegramSays = () => {
      telegramSays = null;
      return new Error('420: FLOOD_WAIT_2400 (caused by messages.SendMessage)');
    };
    try {
      const reply = await approvedAt(DRY, DRY_ANSWER, tashkent(-1, 19), tashkent(-1, 21, 45));
      expect(reply.press).toMatchObject({ ok: true, sendAt: tashkent(-1, 21, 45) });
      await pump(tashkent(-1, 21, 45), tashkent(-1, 21, 50));
      expect(await standsAs(reply.id)).toBe('✅ Tasdiqlandi · navbatda — yuborish mumkin bo‘lishi bilan ketadi.');
      await pump(tashkent(-1, 21, 50), tashkent(-1, 22, 40));
      expect(await standsAs(reply.id)).toMatch(/^✅ Tasdiqlandi · .*08:30 da ketadi\.$/u);
      expect(bodies(), show()).toEqual([]);
      await pump(tashkent(-1, 22, 40), tashkent(0, 8, 45));
      expect(bodies(), show()).toEqual([DRY_ANSWER]);
      expect(wentOut[0]!.at.getTime()).toBeGreaterThanOrEqual(tashkent(0, 8, 30).getTime());
    } finally {
      // The wait is the ACCOUNT's, and its hour is ahead of every clock the other stories stand on.
      await db.delete(tgAccountFloods).where(eq(tgAccountFloods.accountId, accountId));
      await db.update(tgAccountGuard).set({ floodUntil: null }).where(eq(tgAccountGuard.accountId, accountId));
    }
  });

  it('an hour whose places are spent: the card names none of the minutes the pump looks again at', async () => {
    await setCaps({ hourCap: 2 });
    for (const minute of [20, 50]) await replyElsewhere(tashkent(-1, 10, minute), 1, true);
    const reply = await approvedAt(DRY, DRY_ANSWER, tashkent(-1, 10, 58), tashkent(-1, 11));
    for (let minute = 1; minute <= 16; minute += 5) {
      await pump(tashkent(-1, 11, minute - 1), tashkent(-1, 11, minute));
      expect(await standsAs(reply.id), `11:${minute}`).toBe('✅ Tasdiqlandi · navbatda — yuborish mumkin bo‘lishi bilan ketadi.');
    }
    await pump(tashkent(-1, 11, 16), tashkent(-1, 11, 40));
    expect(bodies(), show()).toEqual([DRY_ANSWER]);
    expect(wentOut[0]!.at.getTime()).toBeGreaterThanOrEqual(tashkent(-1, 11, 20).getTime());
  });

  it('a reply held for the morning, and a newer one of the AI’s own that went that night: nobody hears that he answered himself', async () => {
    const older = await approvedAt(DRY, DRY_ANSWER, tashkent(-1, 19), tashkent(-1, 22, 30));
    expect(older.press).toMatchObject({ ok: true, sendAt: tashkent(0, 8, 30) });
    // «??» asks nothing new, so the older reply still stands — and the customer, awake, is answered at once.
    const fresh = `Kechirasiz ${TAG}, quruq yukni olamiz. Yukingiz necha kub?`;
    const newer = await approvedAt('??', fresh, tashkent(-1, 23), tashkent(-1, 23, 2));
    expect(newer.press).toMatchObject({ ok: true, sendAt: tashkent(-1, 23, 2) });
    await pump(tashkent(-1, 23, 2), tashkent(0, 9));
    expect(bodies(), show()).toEqual([fresh]);
    expect(await standsAs(older.id)).toBe('✖ Yuborilmadi — mijozga AI orqali yangiroq javob ketdi.');
  });
});

describe('his answer does not wait behind the sentence it makes useless (the third check of the queue, 4)', () => {
  let caps: Awaited<ReturnType<typeof readSendCaps>>;
  beforeEach(async () => {
    caps = await readSendCaps();
    // As he runs the AI: the sentence goes by itself, and so does what is written from his answer.
    await db.update(agentAutoConfig).set({ armedAt: tashkent(-2, 7), armedBy: ownerId }).where(eq(agentAutoConfig.id, 1));
    vi.useFakeTimers({ toFake: ['Date'], now: tashkent(-1, 11) });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await __restoreSendCaps(caps);
  });

  /** An hour with two places, both taken a few minutes ago — the next is free at 11:20, the one after it at 11:50. */
  async function fullHour(dayCap?: number) {
    await db.update(agentSendCaps).set({ hourCap: 2, ...(dayCap ? { dayCap } : {}) }).where(eq(agentSendCaps.id, 1));
    for (const minute of [20, 50]) await replyElsewhere(tashkent(-1, 10, minute), 1, true);
  }
  /** The customer asks at `at` and the AI asks the person; the sentence stands in the queue, on the story's own clock. */
  async function asksAt(at: Date, line?: string, question?: string) {
    vi.setSystemTime(at);
    await asks({ at, line, question });
    await onClock(at);
  }

  it('the hour is full and the answer comes before the sentence left: the freed place is the answer’s', async () => {
    await fullHour();
    await asksAt(tashkent(-1, 11));
    await pump(tashkent(-1, 11), tashkent(-1, 11, 6));
    expect(bodies(), 'the sentence waits for a place').toEqual([]);
    vi.setSystemTime(tashkent(-1, 11, 6));
    await answerRelayed((await onlyCase()).id, NO, RELAY, tashkent(-1, 11, 6));
    await pump(tashkent(-1, 11, 6), tashkent(-1, 14));
    // «…aniqlashtiryapman» at 11:21 and the answer at 11:51 is what he used to read.
    expect(bodies(), show()).toEqual([RELAY]);
    expect(wentOut[0]!.at.getTime(), show()).toBeLessThan(tashkent(-1, 11, 30).getTime());
  });

  it.each([
    ['that nobody has answered', false, 'Mijozga kutish xabari yuborildi.'],
    ['whose own answer is not written yet', true, 'Javob olindi — AI mijozga javob yozadi.'],
  ])('…but the sentence stays while it speaks for another question, one %s', async (_name, answered, says) => {
    // The day has a place for the answer or for the sentence riding it, not both: the sentence keeps a row of its own.
    await fullHour(3);
    await asksAt(tashkent(-1, 11));
    const first = (await onlyCase()).id;
    await asksAt(tashkent(-1, 11, 2), DRY, 'Quruq yuk olib kelamizmi?');
    const other = (await chatCases()).find((c) => c.id !== first)!.id;
    vi.setSystemTime(tashkent(-1, 11, 6));
    if (answered) await answers(other, 'Ha, olamiz');
    const relay = await answerRelayed(first, NO, RELAY, tashkent(-1, 11, 6));
    await db.update(agentSendCaps).set({ dayCap: 100 }).where(eq(agentSendCaps.id, 1));
    await approves(relay);
    await pump(tashkent(-1, 11, 6), tashkent(-1, 14));
    expect([...bodies()].sort(), show()).toEqual([RELAY, SENTENCE].sort());
    expect([(await caseRow(other)).status, await statusLine(other)]).toEqual([answered ? 'answered' : 'open', expect.stringContaining(says)]);
  });

  it('…and under an answer held to the morning: a customer who writes at night is told', async () => {
    await asksAt(tashkent(-2, 21, 50));
    // The listener was down since; the answer comes past midnight, more than two hours after the customer's line.
    vi.setSystemTime(tashkent(-1, 0, 10));
    const relay = await relays(await answers((await onlyCase()).id, NO), RELAY, { now: () => tashkent(-1, 0, 10) });
    expect(relay, j(relay)).toMatchObject({ outcome: 'draft' });
    for (const r of await db.select({ id: agentOutbox.id }).from(agentOutbox).where(eq(agentOutbox.managerUserId, ownerId))) onTheirClock.add(r.id);
    expect(await standsAs((relay as { draftId: string }).draftId)).toMatch(/✅ Tasdiqlandi · .*08:30 da ketadi\./u);
    await inbound('?', tashkent(-1, 0, 16));
    await pump(tashkent(-1, 0, 20), tashkent(-1, 0, 30));
    expect(bodies(), show()).toEqual([SENTENCE]);
    await pump(tashkent(-1, 0, 30), tashkent(-1, 8, 45));
    expect(bodies(), show()).toEqual([SENTENCE, RELAY]);
  });
});

describe('a customer who answers our first message seconds after the second (review SEND-6)', () => {
  const TWO = [`Assalomu alaykum ${TAG}! Ha, olib kelamiz.`, 'Yukingiz necha kub va necha kg?'];

  /** Our reply in `parts`, his typing seen `typing` ms after our last message, his answer `after` ms after it. */
  async function answersAfter(replies: string[], typing: number | null, after: number) {
    const first = await inbound(`Yukim bor, olib kelasizlarmi ${TAG}?`, plus(T0, 59 * SEC));
    await inItsHour(T0, () =>
      handleInbound(
        { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(first), origin: 'live' },
        { callModel: scripted([compose('', { reply_parts: replies })]), now: () => T0 },
      ),
    );
    await onClock(T0);
    await pump(plus(T0, SEC), plus(T0, MIN));
    expect(bodies(), show()).toEqual(replies);
    const last = wentOut[wentOut.length - 1]!.at;
    if (typing !== null) {
      await db
        .insert(agentConversations)
        .values({ managerUserId: ownerId, peerId: PEER, peerTypingAt: plus(last, typing) })
        .onConflictDoUpdate({
          target: [agentConversations.managerUserId, agentConversations.peerId],
          set: { peerTypingAt: plus(last, typing) },
        });
    }
    const line = await inbound('5 kub, 800 kg kiyim', plus(last, after + MIN));
    const read = plus(last, after + 25 * SEC);
    return inItsHour(read, () =>
      handleInbound(
        { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(line), origin: 'live' },
        { callModel: scripted([compose(`Rahmat ${TAG}, yozib oldim. Yuk qayerdan ketadi?`)]), now: () => read },
      ),
    );
  }

  it('he was typing between the two: a person’s answer, three seconds after the second message', async () => {
    expect(await answersAfter(TWO, -SEC, 3 * SEC)).toMatchObject({ outcome: 'draft' });
  });

  it('nobody was seen typing: an answer that fast is still a machine’s', async () => {
    expect(await answersAfter(TWO, null, 3 * SEC)).toMatchObject({ outcome: 'refused', reason: 'echo' });
  });

  it('typing from before our first message says nothing about this answer', async () => {
    expect(await answersAfter(TWO, -10 * MIN, 3 * SEC)).toMatchObject({ outcome: 'refused', reason: 'echo' });
  });

  it('six seconds later nobody asks', async () => {
    expect(await answersAfter(TWO, null, 6 * SEC)).toMatchObject({ outcome: 'draft' });
  });
});

describe('small counts (review of the fixes, SEND)', () => {
  it('the reminder steps over a question somebody is writing to this second, and takes it the next minute', async () => {
    const waiting = async (n: number) =>
      (
        await db
          .insert(agentCases)
          .values({
            managerUserId: ownerId,
            peerId: PEER,
            clientId,
            topic: 'supervisor',
            question: `Savol ${n}?`,
            anchorTgMessageId: await inbound(`Savolim bor ${TAG} ${n}`, plus(T0, -2 * H)),
            askedAt: plus(T0, -H - n * MIN),
            cardedAt: plus(T0, -H),
            dedupeKey: `own:${TAG}:${n}`,
          })
          .returning({ id: agentCases.id, askedAt: agentCases.askedAt })
      )[0]!;
    const [held, free] = [await waiting(1), await waiting(2)];
    const claims = async () => (await claimCaseReminders(plus(T0, -30 * MIN), null)).filter((c) => c.managerUserId === ownerId).map((c) => c.askedAt);
    await db.transaction(async (tx) => {
      await tx.select().from(agentCases).where(eq(agentCases.id, held.id)).for('update');
      const late = new Promise<string>((r) => setTimeout(() => r('it waited for the other writer'), 3_000));
      expect(await Promise.race([claims(), late])).toEqual([free.askedAt]);
    });
    expect(await claims()).toEqual([held.askedAt]);
    expect(await claims(), 'each once').toEqual([]);
  });

  it('the customer is told after the answer was already written: the reply keeps the promised week, not a day', async () => {
    await asks({ at: T0 });
    await onClock(T0);
    const caseId = (await onlyCase()).id;
    // The person was quicker than the queue: the line «javobini shu yerga yozaman» leaves after his answer is written.
    const relay = await answerRelayed(caseId, `Ha ${TAG}, eng kami 50 kg.`, `Ha ${TAG}, eng kami 50 kg.`, plus(T0, MIN));
    await pump(plus(T0, MIN), plus(T0, 5 * MIN));
    expect(bodies(), show()).toEqual([SENTENCE]);

    const twoDays = plus(T0, 2 * DAY_MS);
    await expireStaleDrafts(twoDays);
    expect((await draftOf(relay)).status, 'its card still waits for his ✅').toBe('pending');
    await approves(relay);
    await onClock(twoDays);
    await pump(twoDays, plus(twoDays, H));
    expect(bodies(), show()).toEqual([SENTENCE, `Ha ${TAG}, eng kami 50 kg.`]);
  });

  it('nobody told him anything: such a reply keeps an ordinary reply’s day', async () => {
    await setHoldingOn(presser(), false, { actorId: ownerId });
    await asks({ at: T0 });
    const relay = await answerRelayed((await onlyCase()).id, `Ha ${TAG}, eng kami 50 kg.`, `Ha ${TAG}, eng kami 50 kg.`, plus(T0, MIN));
    await expireStaleDrafts(plus(T0, 2 * DAY_MS));
    expect((await draftOf(relay)).status).toBe('expired');
  });

  it.each([
    ['the evening’s day is spent: it leaves in the morning, and goes', 1, 0, { ok: true }],
    ['the morning’s day is spent by replies already held for it: refused at the press', 0, 1, { ok: false, code: 'budget_spent_then' }],
  ])('a ✅ at 23:00 asks the day the reply leaves in — %s', async (_which, sentThatDay, heldForMorning, answer) => {
    const before = await readSendCaps();
    try {
      await db.update(agentSendCaps).set({ dayCap: 1 }).where(eq(agentSendCaps.id, 1));
      for (let n = 0; n < sentThatDay; n++) await replyElsewhere(tashkent(-1, 15), 1, true);
      for (let n = 0; n < heldForMorning; n++) {
        const peer = await replyElsewhere(tashkent(-1, 22, 30), 1);
        await db.update(agentOutbox).set({ releaseAt: tashkent(0, 8, 30), nextStepAt: tashkent(0, 8, 30) }).where(eq(agentOutbox.peerId, BigInt(peer)));
      }
      await setAutoArmed(presser(), false, { actorId: ownerId });
      const out = await writes(DRY, tashkent(-1, 19), [compose(DRY_ANSWER)]);
      vi.useFakeTimers({ toFake: ['Date'], now: tashkent(-1, 23) });
      expect(await pressesOnDraft('send', out.draftId!)).toMatchObject(answer);
    } finally {
      vi.useRealTimers();
      await __restoreSendCaps(before);
    }
  });

  it('a reply the night holds for the morning is counted in the morning’s day alone', async () => {
    const cap = 80;
    const used = async (at: Date) => (await sendsToday(ownerId, null, at, cap)).used;
    await asks({ at: tashkent(-1, 14) });
    await onClock(tashkent(-1, 14));
    await pump(tashkent(-1, 14), tashkent(-1, 14, 1));
    await answerRelayed((await onlyCase()).id, NO, RELAY, tashkent(-1, 22, 30));
    await pump(tashkent(-1, 22, 30), tashkent(-1, 22, 40));
    expect(await used(tashkent(-1, 22, 41)), 'the line alone left that day').toBe(1);
    expect(await used(tashkent(0, 0, 30)), 'and the reply will leave this one').toBe(1);
    await pump(tashkent(0, 0, 30), tashkent(0, 9));
    expect(await used(tashkent(0, 9))).toBe(1);
  });
});
