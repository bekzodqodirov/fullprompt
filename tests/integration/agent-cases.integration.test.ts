import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The AI's question to a person, end to end against a real database (stage 1b P2, plan §4.2): the run's `ask_owner`
 * opens the CASE, and the customer is told by the holding line — riding the reply, or ALONE when the run has nothing
 * else to say — and the case's card says which; the card's ✍️ takes his answer and 🙋 takes the chat; the answer goes
 * back through the relay run (`case_answer`), a figure of his always as a card he presses; a newer customer line
 * supersedes the DRAFT that carried the line, never the case; an answer whose job died is given back after a quarter
 * of an hour; a relay keeps the week only when the line WENT; a case nobody answered in a week expires — told, both
 * times. And the line that went answers nothing: the customer's question stays the burst (last-out.ts).
 *
 * The CLOCK: the machine's side runs on `T0`, a daytime instant at least twenty minutes in the past (the gate refuses
 * the night) — agent-auto's own rule. agent_config, agent_auto_config and three settings are CONFIGURATION (#183):
 * snapshotted and put back. The test owner is never the AI seat, so every card and notice goes to him alone
 * (speakers `recipientsOf`). Fixture users are deactivated, never deleted (the audit FK).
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
import { db, pgClient, type Tx } from '@/modules/platform/db/client';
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
  attachments,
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
import { pressDueAutos, readAutoConfig, setAutoArmed, __restoreAutoConfig, type AutoConfig } from '@/modules/wms/agent/auto-send';
import {
  CASE_ANSWER_PROMPT,
  CASE_ANSWER_TAKEN,
  CASE_ANSWER_WAITS_CARD,
  CASE_ANSWER_WORDS,
  CASE_ANSWERED_ALREADY,
  agentCommand,
  agentPress,
  agentText,
  caseTakeWords,
} from '@/modules/wms/agent/bot-door';
import { CASE_BY_HAND_LINE, CASE_STATUS_LINES, caseToldLine, cardMissingCases } from '@/modules/wms/agent/case-card';
import {
  CASE_CHAT_BUSY_WORDS,
  CASE_EXPIRED_LINE,
  CASE_REOPEN_LINES,
  CASE_STALE_WORDS,
  expireWeekOldCases,
  handleCaseAnswer,
  reopenStaleCaseAnswers,
  type CaseAnswerDeps,
} from '@/modules/wms/agent/case-answer-job';
import { caseCustomerTold, lockCases, openCase, questionDedupeKey, reopenAnsweredCase } from '@/modules/wms/agent/cases';
import { decideDraft, submitOwnText, takeCaseChat } from '@/modules/wms/agent/decide';
import { ACT_LOST_MS, settleLostActs } from '@/modules/wms/agent/acts';
import {
  AUTO_OFF_CANCEL,
  __forgetAgentEngineReady,
  __forgetAgentToliq1aReady,
  __restoreAgentConfig,
  readAgentConfig,
  type AgentConfig,
} from '@/modules/wms/agent/config';
import { loadContext } from '@/modules/wms/agent/context';
import { morningFacts } from '@/modules/wms/agent/morning';
import { refreshCardForOutbox } from '@/modules/wms/agent/drafts';
import { chatOpenCases, holdingSentence, queueHoldingLine } from '@/modules/wms/agent/holding';
import { setHoldingOn } from '@/modules/wms/agent/signal-settings';
import { handleHandBack } from '@/modules/wms/agent/calc-loop';
import { insertTurnRows, mintRandomId, partKindSql } from '@/modules/wms/agent/outbox-parts';
import { agentStepStore, applyAgentOutcome, dueAgentRow } from '@/modules/wms/agent/outbox-store';
import { ANSWER_RUN_STALE_MS } from '@/modules/wms/agent/owner-answer';
import { agentSweep, retireOnHumanReply } from '@/modules/wms/agent/jobs';
import { rememberRecord } from '@/modules/wms/agent/record';
import { NEXT_STEP_WORDS, SALE_STAGE_WORDS, storedClaims } from '@/modules/wms/agent/record-text';
import { WEB_CASES_CAP, webCases } from '@/modules/wms/agent/web-cases';
import { JOB_AGENT_EVENT, type AgentCaseAnswerJob } from '@/modules/wms/agent/queues';
import { handleInbound } from '@/modules/wms/agent/run';
import { runAgentStep, type AgentTelegram, type HeadMessage } from '@/modules/wms/agent/send-step';
import { cancelAgentReply } from '@/modules/wms/agent/web-thread';
import { isNudge } from '@/modules/wms/agent/worthy';
import { stampAgentPump } from '@/modules/wms/crm/account-guard';
import { tgErrorKind } from '@/modules/wms/crm/telegram-guard';
import { inItsHour } from '../fixtures/story-clock';

const SUFFIX = String(Date.now()).slice(-6);
const PEER = BigInt(`87${SUFFIX}`);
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
const T1 = new Date(T0.getTime() + 30_000);
const HOLD_MS = 120_000;
const DUE = new Date(T1.getTime() + HOLD_MS + 1_000);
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
const HELLO = `Assalomu alaykum ${TAG}!`;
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
async function verdictOf(draftId: string) {
  const [v] = await db.select().from(agentAutoVerdicts).where(eq(agentAutoVerdicts.draftId, draftId));
  return v ?? null;
}
/** The chat's drafts the holding writer wrote — the line alone (holding `queueHoldingLine`). */
async function holdingDrafts() {
  return db
    .select()
    .from(agentDrafts)
    .where(and(eq(agentDrafts.peerId, PEER), sql`${agentDrafts.policy}->>'system' = 'holding'`));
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
async function notices(): Promise<string[]> {
  const rows = await db
    .select({ text: sql<string>`${notifications.payload}->>'text'` })
    .from(notifications)
    .where(and(eq(notifications.userId, ownerId), eq(notifications.type, 'AgentNotice')));
  return rows.map((r) => r.text);
}
async function parts(draftId: string): Promise<{ kind: string; body: string }[]> {
  return ((await draftOf(draftId)).policy as { parts?: { kind: string; body: string }[] }).parts ?? [];
}
async function inboundAgedBy(ms: number) {
  await db
    .update(tgMessages)
    .set({ sentAt: new Date(T1.getTime() - ms) })
    .where(and(eq(tgMessages.peerId, PEER), eq(tgMessages.direction, 'in')));
}

/** His press of the card's ✍️ and his words: the bot's own two doors, then the job the answer queued. */
async function answers(caseId: string, text: string, receipt: string = CASE_ANSWER_TAKEN): Promise<AgentCaseAnswerJob> {
  const press = await agentPress(ownerId, 'i', caseId, undefined);
  expect(press, j(press)).toMatchObject({ toast: '✍️', reply: CASE_ANSWER_PROMPT, arm: { kind: 'agent_case', payload: { caseId } } });
  botMsgSeq += 1;
  queued.jobs.length = 0;
  const reply = await agentText(ownerId, { kind: 'agent_case', payload: { caseId } }, text, botMsgSeq);
  expect(reply?.text).toBe(receipt);
  const job = queued.jobs.find((x) => x.name === JOB_AGENT_EVENT);
  expect(job, 'his answer is queued for the relay').toBeDefined();
  return job!.data as AgentCaseAnswerJob;
}

async function relays(job: AgentCaseAnswerJob, reply: string, deps: Partial<CaseAnswerDeps> = {}) {
  return handleCaseAnswer(job, { callModel: scripted([compose(reply)]), now: () => T1, ...deps });
}

async function recordOf() {
  const [r] = await db
    .select()
    .from(agentConversationRecord)
    .where(and(eq(agentConversationRecord.managerUserId, ownerId), eq(agentConversationRecord.peerId, PEER)));
  return r ?? null;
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
  await db.delete(agentAutoChats).where(eq(agentAutoChats.managerUserId, ownerId));
  await db.delete(tgMessages).where(eq(tgMessages.peerId, PEER));
  await db.delete(notifications).where(and(eq(notifications.userId, ownerId), like(notifications.type, 'Agent%')));
}

beforeAll(async () => {
  agentSnapshot = await readAgentConfig();
  autoSnapshot = await readAutoConfig();
  for (const k of SETTING_KEYS) settingsBefore.set(k, await getSetting(k));
  __forgetAgentEngineReady();
  __forgetAgentToliq1aReady();
  ownerId = await makeUser(`Savol egasi ${SUFFIX}`, 'super_admin', '31');
  colleagueId = await makeUser(`Savol hamkasbi ${SUFFIX}`, 'super_admin', '32');
  const [acc] = await db
    .insert(tgAccounts)
    .values({
      managerUserId: ownerId,
      tgPhone: `+99896${SUFFIX}02`,
      sessionEnc: 'v1.x.y.z',
      status: 'active',
      lastSeenAt: new Date(),
      workAccount: true,
    })
    .returning({ id: tgAccounts.id });
  accountId = acc!.id;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `CA${SUFFIX}`, name: `Savol Mijoz ${SUFFIX}`, phones: [`+99897${SUFFIX}11`], salesManagerId: ownerId })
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
  await db.delete(clients).where(eq(clients.clientCode, `CA${SUFFIX}`));
  await __restoreAgentConfig(agentSnapshot);
  await __restoreAutoConfig(autoSnapshot);
  for (const [k, v] of settingsBefore) await setSetting(k as never, v as never, ownerId);
  await db.update(users).set({ active: false }).where(inArray(users.id, [ownerId, colleagueId]));
});

describe('ask_owner — the case, the holding line, the card', () => {
  it('nothing else to say: the case and its act, the line goes ALONE, and the card says the customer was told', async () => {
    const { anchor, out } = await asks();
    expect(out, j(out)).toEqual({ outcome: 'no_reply' });

    const kase = await onlyCase();
    expect(kase).toMatchObject({
      kind: 'question',
      topic: 'supervisor',
      status: 'open',
      question: Q,
      clientId,
      anchorTgMessageId: anchor,
      dedupeKey: questionDedupeKey(Q),
    });
    expect(kase.runId).not.toBeNull();
    expect(kase.cardedAt).not.toBeNull();

    // The act the tool ran — at once («ozi», fixed), the server's own reading of the line the model cited.
    const acts = await db.select().from(agentActs).where(and(eq(agentActs.managerUserId, ownerId), eq(agentActs.peerId, PEER)));
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ act: 'ask_owner', status: 'done', position: 'ozi', caseId: kase.id, runId: kase.runId });
    const [line] = await db
      .select({ id: tgMessages.id })
      .from(tgMessages)
      .where(and(eq(tgMessages.peerId, PEER), eq(tgMessages.tgMessageId, anchor)));
    expect((acts[0]!.input as { args: { citedMessageIds: string[] } }).args.citedMessageIds).toEqual([line!.id]);

    // The line alone: an approved system draft of the chat, one holding part queued for the pump.
    const held = await holdingDrafts();
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ status: 'approved', proposedBody: SENTENCE, category: 'other', anchorTgMessageId: anchor });
    expect(held[0]!.policy).toMatchObject({ system: 'holding', caseId: kase.id });
    expect(kase.holdingDraftId).toBe(held[0]!.id);
    expect(await outboxOf(held[0]!.id)).toEqual([{ status: 'agent', body: SENTENCE, kind: 'holding' }]);
    // On its way to the line he asked on — written, not told: nobody has read anything yet.
    expect(await chatOpenCases(ownerId, PEER)).toMatchObject([{ id: kase.id, told: false, waitingOn: anchor, alone: true, died: false, byHand: false }]);

    // ONE card, to him: the question, the customer's own line, and what the customer was told.
    const cards = await caseCards(kase.id);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.userId).toBe(ownerId);
    const text = textOf(cards[0]!.payload);
    expect(text).toContain('❓ AI so‘rayapti');
    expect(text).toContain(`ℹ️ ${caseToldLine({ ok: true, withReply: false })}`);
    expect(text).toContain(Q);
    expect(text).toContain(ASKED);
    expect(cards[0]!.payload).toMatchObject({ caseId: kase.id, live: true });

    // The morning line counts it (stage 1b P2, «Ochiq savollar: N»).
    expect((await morningFacts('2026-12-01', ownerId, T1, { since: null })).openQuestions).toBe(1);
  });

  it('a reply of its own: the line RIDES it as the last part, the case points at that draft, no line alone', async () => {
    const { out } = await asks({ reply: HELLO });
    expect(out, j(out)).toMatchObject({ outcome: 'draft' });
    const draftId = (out as { draftId: string }).draftId;
    expect(await parts(draftId)).toEqual([
      { kind: 'prose', body: HELLO },
      { kind: 'holding', body: SENTENCE },
    ]);
    expect((await draftOf(draftId)).status).toBe('pending');

    const kase = await onlyCase();
    expect(kase.holdingDraftId).toBe(draftId);
    expect(await holdingDrafts()).toHaveLength(0);
    // Nobody pressed the reply: its line has not gone, does not wait in the queue, and has not died either.
    expect(await chatOpenCases(ownerId, PEER)).toMatchObject([{ id: kase.id, told: false, waitingOn: null, alone: false, died: false, byHand: false }]);

    const cards = await caseCards(kase.id);
    expect(cards).toHaveLength(1);
    expect(textOf(cards[0]!.payload)).toContain(`ℹ️ ${caseToldLine({ ok: true, withReply: true })}`);
    expect(textOf(cards[0]!.payload)).toContain(`ℹ️ ${caseToldLine({ ok: true, withReply: true })}`);
  });

  it('a line the AI may not send is not sent — and the card says why: «o‘zi yuborish» off', async () => {
    await db.update(agentAutoConfig).set({ armedAt: null, armedBy: null }).where(eq(agentAutoConfig.id, 1));
    const { out } = await asks();
    expect(out, j(out)).toEqual({ outcome: 'no_reply' });
    const kase = await onlyCase();
    expect(kase.holdingDraftId).toBeNull();
    expect(await holdingDrafts()).toHaveLength(0);
    const [card] = await caseCards(kase.id);
    expect(textOf(card!.payload)).toContain(`ℹ️ ${caseToldLine({ ok: false, refusal: 'not_armed' })}`);
    expect(card!.payload).toMatchObject({ live: true });
    expect((await onlyCase()).toldRefusal).toBe('not_armed');
  });

  it('…and «Kutish xabari» switched off, in its own words', async () => {
    await setSetting('agent_holding_on', false, ownerId);
    await asks();
    const kase = await onlyCase();
    expect(kase.holdingDraftId).toBeNull();
    expect(await holdingDrafts()).toHaveLength(0);
    const [card] = await caseCards(kase.id);
    expect(textOf(card!.payload)).toContain(`ℹ️ ${caseToldLine({ ok: false, refusal: 'off' })}`);
  });

  it('the line that WENT answers nothing: the customer’s question is still the burst, «our last answer» still none', async () => {
    const { anchor } = await asks();
    const [held] = await holdingDrafts();
    // The pump sent it: the outbox row is sent on a Telegram message, and the thread holds its copy.
    msgSeq += 1n;
    const sent = msgSeq;
    await db.update(agentOutbox).set({ status: 'sent', sentAt: T0, tgMessageId: sent }).where(eq(agentOutbox.draftId, held!.id));
    await db.insert(tgMessages).values({
      clientId,
      managerUserId: ownerId,
      peerId: PEER,
      tgMessageId: sent,
      direction: 'out',
      body: SENTENCE,
      sentAt: T0,
    });

    const ctx = await loadContext(ownerId, PEER, null);
    expect(ctx.messages.find((m) => m.tgMessageId === sent)).toMatchObject({ direction: 'out', holding: true });
    expect(ctx.lastOut, j(ctx.lastOut)).toBeNull();
    expect(ctx.burst.map((m) => m.tgMessageId)).toEqual([anchor]);
  });

  it('a newer customer line supersedes the DRAFT that carried the line — never the case — and the line rides the new one', async () => {
    const first = await asks({ reply: HELLO });
    const a = (first.out as { draftId: string }).draftId;
    const kase = await onlyCase();
    expect(kase.holdingDraftId).toBe(a);

    const later = await inbound(`Yana bitta savol ${TAG}: qadoqlab berasizlarmi?`, T1);
    const out = await handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(later), origin: 'live' },
      { callModel: scripted([compose(`Xo‘p, tushundim ${TAG}.`)]), now: () => T1 },
    );
    expect(out, j(out)).toMatchObject({ outcome: 'draft' });
    const b = (out as { draftId: string }).draftId;

    expect((await draftOf(a)).status).toBe('superseded');
    expect(await caseRow(kase.id)).toMatchObject({ status: 'open', holdingDraftId: b });
    expect((await parts(b)).at(-1)).toEqual({ kind: 'holding', body: SENTENCE });
    // One question, one card; nothing went alone.
    expect(await caseCards(kase.id)).toHaveLength(1);
    expect(await holdingDrafts()).toHaveLength(0);
  });

  it('a question whose run died before its card is carded by the sweep — once, with no word about a line', async () => {
    const anchor = await inbound(ASKED);
    const opened = await openCase({
      managerUserId: ownerId,
      peerId: PEER,
      clientId,
      leadId: null,
      kind: 'question',
      topic: 'supervisor',
      question: Q,
      anchorTgMessageId: anchor,
      burstSeenAt: null,
      runId: null,
      dedupeKey: questionDedupeKey(Q),
    });
    expect(opened).toMatchObject({ ok: true, created: true });
    const id = (opened as { caseId: string }).caseId;

    // Too young: its run may still be writing it.
    await cardMissingCases(new Date());
    expect(await caseCards(id)).toHaveLength(0);

    // Older than any run: the oldest the sweep reads (askedAt ascending).
    await db.update(agentCases).set({ askedAt: new Date('2001-01-01T05:00:00Z') }).where(eq(agentCases.id, id));
    expect(await cardMissingCases(new Date())).toBeGreaterThanOrEqual(1);
    const cards = await caseCards(id);
    expect(cards).toHaveLength(1);
    expect(textOf(cards[0]!.payload)).not.toContain('kutish xabari');
    expect(cards[0]!.payload).toMatchObject({ live: true });
    expect(textOf(cards[0]!.payload)).not.toContain('kutish xabari');
    expect((await caseRow(id)).cardedAt).not.toBeNull();

    await cardMissingCases(new Date());
    expect(await caseCards(id)).toHaveLength(1);
  });
});

describe('the flight’s address (his 17 c, review REG-1)', () => {
  it('«Ok, Guanchjoudan avia bilan jo‘nataman» — no word list reads it as asking where to send, and the model’s own question is on the reply’s card with the cargo', async () => {
    const anchor = await inbound('Ok, Guanchjoudan avia bilan jo‘nataman, 30 kg kiyim', T0);
    const out = await handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
      { callModel: scripted([{ name: 'avia_address', input: {} }, compose(`Rahmat, ma’lumotlarni oldik ${TAG}.`)]), now: () => T0 },
    );
    if (out.outcome !== 'draft') throw new Error(j(out));
    const d = await draftOf(out.draftId);
    // His ✏️ writes the address: the reply waits for him, and no case opens — a case's answer may carry no address.
    expect(d).toMatchObject({ status: 'pending', needsOwner: true });
    expect(d.ownerQuestion).toBe('Avia: 30 kg, qayerdan: Guangzhou — mijozga avia manzilini yozing (✏️).');
    expect((d.policy as { forcedQuestion?: string }).forcedQuestion).toBe('avia');
    expect(await chatCases()).toEqual([]);
    expect(await outboxOf(d.id)).toEqual([]);

    // He thanks us before anybody pressed (the review of the fixes, ENG 1): the new reply takes the old one's place, and
    // the old draft was the only thing that remembered he still waits for the address. The question used to be put on
    // this reply, and on every one after it, and each of them waited for a ✅ (third check, R6): it is marked now, and
    // goes by the ordinary rules.
    const seen: ModelRequest[] = [];
    const at = new Date(T0.getTime() + 180_000);
    const next = await inbound('Xo‘p, rahmat', new Date(at.getTime() + 59_000));
    const again = await handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(next), origin: 'live' },
      { callModel: capturing(seen, [compose(`Arzimaydi! ${TAG}`)]), now: () => at },
    );
    if (again.outcome !== 'draft') throw new Error(j(again));
    const d2 = await draftOf(again.draftId);
    expect(d2).toMatchObject({ needsOwner: false, ownerQuestion: null, proposedBody: `Arzimaydi! ${TAG}` });
    expect(d2.policy).not.toHaveProperty('forcedQuestion');
    expect(d2.policy).toMatchObject({ aviaWaits: { question: d.ownerQuestion, owed: true } });
    expect((await draftOf(d.id)).status).toBe('superseded');
    // The model is told a person writes it — in words that ask nothing of the model.
    const prompt = JSON.stringify(seen[0]);
    expect(prompt).toContain('«Avia: 30 kg, qayerdan: Guangzhou — avia manzilini xodim yozadi.»');
    expect(prompt).not.toContain('mijozga avia manzilini yozing');
  });
});

/**
 * What becomes of a holding line after it is written (review SEND-3, SEND-4, SEND-5): it is taken back with the layer
 * and with his switch, a line that dies unsent is owed again and the card never goes on promising it, and the week is
 * given for a sentence the customer HAS, not for one still waiting in the queue.
 */
describe('the holding line after it is written', () => {
  const lineOf = async (draftId: string) => (await db.select().from(agentOutbox).where(eq(agentOutbox.draftId, draftId)))[0]!;
  /** The row settles as the pump leaves it, and the pump's own hook runs (settle-hooks `refreshCardForOutbox`). */
  async function settles(draftId: string, set: Partial<typeof agentOutbox.$inferInsert>) {
    const o = await lineOf(draftId);
    await db.update(agentOutbox).set(set).where(eq(agentOutbox.id, o.id));
    await refreshCardForOutbox(o.id);
  }
  const cardSays = async (caseId: string) => textOf((await caseCards(caseId))[0]!.payload);

  it('sent: the card says so — and only then is the customer told, so only then does an answer keep the week', async () => {
    await asks();
    const kase = await onlyCase();
    // Queued, not sent: his answer now is an ordinary reply's, a day old at most (review SEND-5).
    expect(await caseCustomerTold(kase.id)).toBe(false);
    await settles(kase.holdingDraftId!, { status: 'sent', sentAt: T0, tgMessageId: 9_001n });
    expect(await caseCustomerTold(kase.id)).toBe(true);
    expect(await cardSays(kase.id)).toContain('ℹ️ Mijozga kutish xabari yuborildi.');
  });

  it('it dies in the queue: the card says the customer was not told, and the next run owes it again (review SEND-4)', async () => {
    await asks();
    const kase = await onlyCase();
    const first = kase.holdingDraftId!;
    await settles(first, { status: 'cancelled', lastError: 'anchor_superseded' });
    expect(await cardSays(kase.id)).toContain('ℹ️ Mijozga kutish xabari ketmadi — yuborilmay to‘xtab qoldi.');
    expect(await cardSays(kase.id)).not.toContain('yuboriladi');
    expect(await chatOpenCases(ownerId, PEER)).toMatchObject([{ id: kase.id, told: false, waitingOn: null, died: true }]);

    // He wrote again, and the AI has nothing else to say to him: the sentence goes now.
    const again = await inbound(`Alo? ${TAG}`, new Date(T0.getTime() + 60_000));
    await handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(again), origin: 'live' },
      { callModel: scripted([compose('', { reply_needed: false, reply_parts: [] })]), now: () => new Date(T0.getTime() + 60_000) },
    );
    const now = await caseRow(kase.id);
    expect(now.holdingDraftId).not.toBe(first);
    expect(await outboxOf(now.holdingDraftId!)).toEqual([{ status: 'agent', body: SENTENCE, kind: 'holding' }]);
  });

  it('«o‘zi yuborish» off takes the lone line back with the machine’s own replies, and the question’s card says so (review SEND-3)', async () => {
    await asks();
    const kase = await onlyCase();
    expect(await cardSays(kase.id)).toContain('Mijozga kutish xabari yuboriladi.');
    // The switch he presses, not its transaction alone: the card is what tells him the customer was promised nothing.
    await setAutoArmed({ id: ownerId, roles: ['super_admin'] }, false, { actorId: ownerId });
    expect(await lineOf(kase.holdingDraftId!)).toMatchObject({ status: 'cancelled', lastError: expect.stringContaining(AUTO_OFF_CANCEL) });
    expect(await cardSays(kase.id)).toContain('Mijozga kutish xabari ketmadi — yuborilmay to‘xtab qoldi.');
  });

  it('his switch off takes it back too — a line riding a reply stays with its reply — and the card says so', async () => {
    await asks();
    const kase = await onlyCase();
    await setHoldingOn({ id: ownerId, roles: ['super_admin'] }, false, { actorId: ownerId });
    expect((await lineOf(kase.holdingDraftId!)).status).toBe('cancelled');
    expect(await cardSays(kase.id)).toContain('Mijozga kutish xabari ketmadi — yuborilmay to‘xtab qoldi.');
  });

  it('«/agent off» typed in the bot takes the waiting messages back — and every card that promised one says so (SEND 11, ENG 6)', async () => {
    // The page's «O‘chirish» redrew them; the bot's own switch counted the messages it had taken off the queue and left
    // the question's card promising the sentence, and the reply's card «yuborilmoqda…», for good.
    const { out } = await asks({ reply: HELLO });
    const reply = (out as { draftId: string }).draftId;
    await decideDraft({ id: ownerId, roles: ['super_admin'], permissions: new Set(['crm.leads.view_all']) }, reply, 'send', {}, { actorId: ownerId });
    await refreshCardForOutbox((await lineOf(reply)).id); // the ✅ redraws the card it stands under
    const replyCard = async () => {
      const [n] = await db
        .select({ payload: notifications.payload })
        .from(notifications)
        .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${reply}`));
      return textOf(n?.payload);
    };
    const kase = await onlyCase();
    expect((await outboxOf(reply)).map((o) => o.status)).toEqual(['agent', 'parked']);
    expect(await cardSays(kase.id)).toContain('javob bilan birga ketadi');
    expect(await replyCard()).toContain('✅ Tasdiqlandi ·'); // «yuborilmoqda…», or the morning it is held to
    expect(await agentCommand(ownerId, 'off')).toContain('Navbatdan olindi: 1,');
    expect((await outboxOf(reply)).map((o) => o.status)).toEqual(['cancelled', 'cancelled']);
    expect(await cardSays(kase.id)).toContain('Mijozga kutish xabari ketmadi — yuborilmay to‘xtab qoldi.');
    expect(await cardSays(kase.id)).not.toContain('birga ketadi');
    expect(await replyCard()).toContain("✖ Yuborilmadi — AI o'chirildi.");
  });
});

/**
 * IS THIS CUSTOMER STILL OWED THE SENTENCE (the review of the fixes: SEND 1, 4, 5, 7, 10 and ENG 1, 2)? Told — no. A
 * person of ours has written since the question — no: he has his answer. Otherwise yes, once, and on his NEWEST line.
 * What the customer got is asked here, so every test runs the PUMP, on a clock of its own: a row «queued» has told
 * nobody anything yet, and the row the last fix queued died in the queue every time.
 */
describe('the sentence is owed once — and never after a person has answered', () => {
  const MIN = 60_000;
  const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);
  const YESTERDAY = plus(T0, -DAY_MS);
  const HAND = 'Suyuq yuk olmaymiz, faqat quruq yuk.';
  const NEXT_Q = `Quruq yukka qancha kun ketadi ${TAG}?`;
  const NEXT_A = `Yukingiz necha kub, ayting ${TAG}.`;
  const NOTHING = [compose('', { reply_needed: false, reply_parts: [] })];
  const his = { get id() { return ownerId; }, roles: ['super_admin'], permissions: new Set<string>(['crm.leads.view_all']) };
  /** Every message Telegram took, in the order it took them. */
  const wentOut: { at: Date; body: string; peer: string }[] = [];
  const bodies = () => wentOut.map((w) => w.body);
  const show = () => j(wentOut.map((w) => [w.at.toISOString().slice(5, 19), w.peer.slice(-4), w.body]));
  const cardSays = async (caseId: string) => textOf((await caseCards(caseId))[0]?.payload);

  /** Steps the account's queue from `from` to `to` in one-second beats, as the listener's pump does. */
  async function pump(from: Date, to: Date): Promise<void> {
    let t = from.getTime();
    const store = agentStepStore({ accountId, caughtUp: () => true, random: () => 0 });
    const account = { id: accountId, managerUserId: ownerId, managerName: 'x' };
    while (t <= to.getTime()) {
      const now = new Date(t);
      const row = await dueAgentRow(ownerId, now);
      if (!row) {
        const [n] = (await db.execute(sql`SELECT min(next_step_at) AS at FROM agent_outbox WHERE manager_user_id = ${ownerId}::uuid AND status = 'agent'`)) as unknown as { at: string | null }[];
        if (!n?.at) return;
        t = Math.max(t + 1000, new Date(n.at).getTime());
        continue;
      }
      const tg: AgentTelegram = {
        history: async (peerId, limit): Promise<HeadMessage[]> => {
          const rows = await db
            .select({ id: tgMessages.tgMessageId, direction: tgMessages.direction, body: tgMessages.body })
            .from(tgMessages)
            .where(and(eq(tgMessages.managerUserId, ownerId), eq(tgMessages.peerId, peerId)))
            .orderBy(sql`${tgMessages.tgMessageId} DESC`)
            .limit(limit);
          return rows.map((r) => ({ id: r.id, out: r.direction === 'out', text: r.body ?? '', media: false }));
        },
        readHistory: async () => {},
        setTyping: async () => {},
        markUnread: async () => {},
        upload: async () => ({}),
        sendFile: async () => {
          throw new Error('no file is sent in this suite');
        },
        send: async ({ body, peerId }) => {
          msgSeq += 1n;
          wentOut.push({ at: now, body, peer: String(peerId) });
          return { tgMessageId: msgSeq };
        },
      };
      await applyAgentOutcome(row, await runAgentStep(row, { tg, store, classify: tgErrorKind, isNudge, now: () => now, random: () => 0 }), account, now);
      t += 1000;
    }
  }
  /** The customer writes and the run answers him, both at `at` — and the machine's press, stamped by the real clock, is put on it. */
  async function writes(line: string, at: Date, steps: { name: string; input: Record<string, unknown> }[]) {
    const anchor = await inbound(line, plus(at, 59_000));
    const out = await handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
      { callModel: scripted(steps), now: () => at },
    );
    await onClock(at);
    return { anchor, out };
  }
  async function onClock(at: Date): Promise<void> {
    const on = at.toISOString();
    await db.execute(sql`UPDATE agent_outbox SET queued_at = ${on}::timestamptz, next_step_at = ${on}::timestamptz WHERE manager_user_id = ${ownerId}::uuid AND status IN ('agent', 'parked') AND queued_at > ${plus(at, 5 * MIN).toISOString()}::timestamptz`);
  }
  /** A person of the account types in the chat on his phone — the stored OUT line no send of ours answers for. */
  async function typesByHand(body: string, at: Date): Promise<void> {
    msgSeq += 1n;
    await db.insert(tgMessages).values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'out', body, sentAt: at });
  }
  /** Other chats of the account, so the day's and the hour's counts have something to count. */
  const OTHER = BigInt(`88${SUFFIX}`);
  let chats = 0n;
  async function otherChat(reply: { sentAt: Date } | { parts: number; at: Date }): Promise<bigint> {
    chats += 1n;
    msgSeq += 1n;
    const peerId = OTHER + chats;
    const anchor = msgSeq;
    if ('at' in reply) {
      await db.insert(tgMessages).values({ clientId, managerUserId: ownerId, peerId, tgMessageId: anchor, direction: 'in', body: 'Narxi qancha?', sentAt: plus(reply.at, -30_000) });
    }
    const [d] = await db
      .insert(agentDrafts)
      .values({ managerUserId: ownerId, peerId, clientId, anchorTgMessageId: anchor, status: 'approved', decidedBy: ownerId, decidedAt: 'at' in reply ? reply.at : reply.sentAt })
      .returning({ id: agentDrafts.id });
    const row = { draftId: d!.id, managerUserId: ownerId, peerId, clientId, answersTgMessageId: anchor, queuedBy: ownerId };
    if ('sentAt' in reply) {
      await db.insert(agentOutbox).values({ ...row, body: 'x', randomId: BigInt(Date.now()) * 1000n + msgSeq, status: 'sent', sentAt: reply.sentAt });
      return peerId;
    }
    await db.transaction((tx) =>
      insertTurnRows(
        tx,
        { ...row, leadId: null, queuedAt: reply.at, nextStepAt: reply.at, releaseAt: null },
        Array.from({ length: reply.parts }, (_x, i) => ({ kind: 'prose' as const, body: `xabar ${i + 1}` })),
        mintRandomId,
      ),
    );
    return peerId;
  }

  beforeEach(async () => {
    wentOut.length = 0;
    await setSetting('agent_talk_hold_sec', 0, ownerId);
  });
  afterEach(async () => {
    await setSetting('agent_talk_hold_sec', HOLD_MS / 1000, ownerId);
    const others = sql`manager_user_id = ${ownerId}::uuid AND peer_id > ${String(OTHER)}::bigint AND peer_id <= ${String(OTHER + chats)}::bigint`;
    await db.execute(sql`DELETE FROM agent_outbox WHERE ${others}`);
    await db.execute(sql`DELETE FROM agent_drafts WHERE ${others}`);
    await db.execute(sql`DELETE FROM tg_messages WHERE ${others}`);
  });

  describe('a person ended it (SEND 1)', () => {
    it('the line died, a person answered by hand, the customer writes the next day: the reply goes alone', async () => {
      await asks({ at: YESTERDAY });
      // The customer adds a line before the pump's first step, so the sentence dies unsent.
      await inbound(`30 karobka, shisha idishda ${TAG}`, plus(YESTERDAY, 64_000));
      await pump(plus(YESTERDAY, 5_000), plus(YESTERDAY, 15_000));
      const [dead] = await db.select().from(agentOutbox).where(eq(agentOutbox.peerId, PEER));
      expect(dead).toMatchObject({ status: 'cancelled', lastError: 'anchor_superseded' });
      await typesByHand(HAND, plus(YESTERDAY, 20 * MIN));
      await writes(NEXT_Q, T0, [compose(NEXT_A)]);
      await pump(plus(T0, 2_000), plus(T0, 2 * MIN));
      expect(bodies(), show()).toEqual([NEXT_A]);
    });

    it('a person answered by hand while the line still waited: it does not go with the next reply', async () => {
      await asks({ at: YESTERDAY });
      await typesByHand(HAND, plus(YESTERDAY, 2_000));
      await pump(plus(YESTERDAY, 3_000), plus(YESTERDAY, 30_000));
      await writes(`Rahmat. ${NEXT_Q}`, T0, [compose(NEXT_A)]);
      await pump(plus(T0, 2_000), plus(T0, 2 * MIN));
      expect(bodies(), show()).toEqual([NEXT_A]);
    });

    it('a person’s own message lands between the reply and its line: the line is not owed after it', async () => {
      await asks({ at: YESTERDAY, reply: HELLO });
      await onClock(YESTERDAY);
      for (let s = 1; s < 60 && wentOut.length === 0; s += 1) await pump(plus(YESTERDAY, s * 1000), plus(YESTERDAY, s * 1000));
      expect(bodies(), show()).toEqual([HELLO]);
      await typesByHand(HAND, plus(wentOut[0]!.at, 1_000));
      await pump(plus(wentOut[0]!.at, 2_000), plus(YESTERDAY, 3 * MIN));
      await writes(`Rahmat. ${NEXT_Q}`, T0, [compose(NEXT_A)]);
      await pump(plus(T0, 2_000), plus(T0, 2 * MIN));
      expect(bodies(), show()).toEqual([HELLO, NEXT_A]);
    });

    for (const how of ['✖ on the page', '❌ on the card'] as const) {
      it(`the reply that carried it is taken back with ${how}: the next reply does not bring the line`, async () => {
        const { out } = await asks({ reply: HELLO });
        const draftId = (out as { draftId: string }).draftId;
        // Nothing holds a talk reply: the machine has pressed it already.
        expect((await draftOf(draftId)).status).toBe('approved');
        if (how === '✖ on the page') {
          const [head] = await db.select({ id: agentOutbox.id }).from(agentOutbox).where(and(eq(agentOutbox.draftId, draftId), eq(agentOutbox.status, 'agent')));
          await cancelAgentReply(his, head!.id, { actorId: ownerId });
        } else {
          await decideDraft(his, draftId, 'reject', {}, { actorId: ownerId });
        }
        expect(await outboxOf(draftId)).toMatchObject([{ status: 'cancelled' }, { status: 'cancelled' }]);
        const at = plus(T0, MIN);
        await writes(NEXT_Q, at, [compose(NEXT_A)]);
        await pump(plus(at, 2_000), plus(at, 2 * MIN));
        expect(bodies(), show()).toEqual([NEXT_A]);
      });
    }

    it('…but the AI’s own relay of another answer is no person: a line it cut short is owed still', async () => {
      await asks({ at: T0 });
      await pump(plus(T0, 1_000), plus(T0, MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
      const first = await onlyCase();
      // His answer to the first question is on its way when the customer asks the second.
      const at = plus(T0, 2 * MIN);
      const relay = await relays(await answers(first.id, NO), RELAY, { now: () => at });
      expect(relay, j(relay)).toMatchObject({ outcome: 'draft' });
      const second = await inbound(`Shisha idish bo‘ladimi ${TAG}?`, plus(at, 60_000));
      await handleInbound(
        { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(second), origin: 'live' },
        { callModel: scripted([{ name: 'ask_owner', input: { question: 'Shisha idish bo‘ladimi?', cited_message_refs: ['#1'] } }, ...NOTHING]), now: () => plus(at, 1_000) },
      );
      const asked = (await chatCases()).find((c) => c.id !== first.id)!;
      expect(asked.holdingDraftId).not.toBeNull();
      // The relay's message lands after the second question: to the pump's live head that is «ours, newer than the line's».
      msgSeq += 1n;
      await db.update(agentOutbox).set({ status: 'sent', sentAt: plus(at, 2_000), tgMessageId: msgSeq }).where(eq(agentOutbox.draftId, (relay as { draftId: string }).draftId));
      await db.insert(tgMessages).values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'out', body: RELAY, sentAt: plus(at, 2_000) });
      await pump(plus(at, 3_000), plus(at, 60_000));
      const [cut] = await db.select().from(agentOutbox).where(eq(agentOutbox.draftId, asked.holdingDraftId!));
      expect(cut).toMatchObject({ status: 'cancelled', lastError: 'agent_replied' });

      wentOut.length = 0;
      const later = plus(at, 3 * MIN);
      await writes(NEXT_Q, later, [compose(NEXT_A)]);
      await pump(plus(later, 2_000), plus(later, 3 * MIN));
      expect(bodies(), show()).toEqual([NEXT_A, SENTENCE]);
    });
  });

  describe('he wrote again before it left (SEND 4, SEND 5)', () => {
    it('the line waits for the hour’s count: the reply to his next question carries it, and it goes once', async () => {
      for (let i = 0; i < 20; i += 1) await otherChat({ sentAt: plus(T0, -50 * MIN - i * 1000) });
      await asks({ at: T0 });
      await pump(plus(T0, 1_000), plus(T0, MIN));
      expect(bodies(), show()).toEqual([]);
      const at = plus(T0, 75_000);
      await writes(NEXT_Q, at, [compose(NEXT_A)]);
      await pump(plus(at, 1_000), plus(at, 25 * MIN));
      expect(bodies(), show()).toEqual([NEXT_A, SENTENCE]);
      // One line in the queue for one question: the one that only waited was taken back when the reply was written.
      const rows = await db.select({ status: agentOutbox.status }).from(agentOutbox).where(and(eq(agentOutbox.peerId, PEER), eq(agentOutbox.body, SENTENCE)));
      expect(rows.map((r) => r.status).sort()).toEqual(['cancelled', 'sent']);
    });

    it('…and when he only nudged («??»), which ends no waiting line, he still reads it once', async () => {
      for (let i = 0; i < 20; i += 1) await otherChat({ sentAt: plus(T0, -50 * MIN - i * 1000) });
      await asks({ at: T0 });
      await pump(plus(T0, 1_000), plus(T0, MIN));
      expect(bodies(), show()).toEqual([]);
      const at = plus(T0, 75_000);
      await writes('??', at, [compose(NEXT_A)]);
      await pump(plus(at, 1_000), plus(at, 25 * MIN));
      expect(bodies(), show()).toEqual([NEXT_A, SENTENCE]);
    });

    it('the line died and the AI has nothing else to say: it goes alone, answering his newest line', async () => {
      await asks({ at: T0 });
      const more = await inbound(`30 karobka, shisha idishda ${TAG}`, plus(T0, 64_000));
      await pump(plus(T0, 5_000), plus(T0, 15_000));
      expect(bodies(), show()).toEqual([]);
      await handleInbound(
        { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(more), origin: 'live' },
        { callModel: scripted(NOTHING), now: () => plus(T0, 25_000) },
      );
      await pump(plus(T0, 26_000), plus(T0, 30 * MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
      const kase = await onlyCase();
      expect((await draftOf(kase.holdingDraftId!)).anchorTgMessageId).toBe(more);
      expect(await cardSays(kase.id)).toContain('ℹ️ Mijozga kutish xabari yuborildi.');
    });

    it('…and one that only waits is taken back and written on the newest line — never two rows of one sentence', async () => {
      for (let i = 0; i < 20; i += 1) await otherChat({ sentAt: plus(T0, -50 * MIN - i * 1000) });
      await asks({ at: T0 });
      await pump(plus(T0, 1_000), plus(T0, MIN));
      const { anchor } = await writes(`30 karobka, shisha idishda ${TAG}`, plus(T0, 75_000), NOTHING);
      const held = await holdingDrafts();
      expect(held.map((d) => d.anchorTgMessageId === anchor).sort()).toEqual([false, true]);
      const live = held.find((d) => d.anchorTgMessageId === anchor)!;
      expect(await outboxOf(live.id)).toMatchObject([{ status: 'agent' }]);
      expect(await outboxOf(held.find((d) => d !== live)!.id)).toMatchObject([{ status: 'cancelled' }]);
      expect((await onlyCase()).holdingDraftId).toBe(live.id);
      await pump(plus(T0, 76_000), plus(T0, 25 * MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
    });

    for (const dead of [true, false]) {
      it(`a question the rule keeps for him (rail) ${dead ? 'after a line that died' : 'with nothing owed before it'}: one sentence`, async () => {
        if (dead) await asks({ at: T0 });
        const more = await inbound(`Temir yo‘l bilan qancha bo‘ladi ${TAG}?`, plus(T0, 64_000));
        await pump(plus(T0, 5_000), plus(T0, 15_000));
        await handleInbound(
          { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(more), origin: 'live' },
          { callModel: scripted([compose(`Temir yo‘l bo‘yicha yukingiz necha kub ${TAG}?`)]), now: () => plus(T0, 25_000) },
        );
        await pump(plus(T0, 26_000), plus(T0, 30 * MIN));
        expect(bodies(), show()).toEqual([SENTENCE]);
      });
    }
  });

  describe('the day’s count (SEND 7)', () => {
    it('an accepted reply of two messages keeps its places: with 78 of 80 gone the line waits for another day', async () => {
      for (let i = 0; i < 78; i += 1) await otherChat({ sentAt: plus(T0, -90 * MIN - i * 1000) });
      const peer = await otherChat({ parts: 2, at: T0 });
      await asks({ at: T0 });
      const kase = await onlyCase();
      expect(await cardSays(kase.id)).toContain('Mijozga kutish xabari ketmadi — bugungi AI yuborish chegarasi tugagan.');
      await pump(plus(T0, 1_000), plus(T0, 10 * MIN));
      expect(wentOut.filter((w) => w.peer === String(peer)).map((w) => w.body), show()).toEqual(['xabar 1', 'xabar 2']);
      expect(bodies()).not.toContain(SENTENCE);
    });

    it('on a spent day the card does not promise a sentence that will never go', async () => {
      for (let i = 0; i < 80; i += 1) await otherChat({ sentAt: plus(T0, -90 * MIN - i * 1000) });
      await asks({ at: T0 });
      const kase = await onlyCase();
      expect(await holdingDrafts()).toHaveLength(0);
      expect(await cardSays(kase.id)).toContain('Mijozga kutish xabari ketmadi — bugungi AI yuborish chegarasi tugagan.');
      expect(await cardSays(kase.id)).not.toContain('yuboriladi');
    });

    it('a reply takes no line the day has no place for — and goes without it', async () => {
      for (let i = 0; i < 79; i += 1) await otherChat({ sentAt: plus(T0, -90 * MIN - i * 1000) });
      // The machine presses by the wall clock: run at night, it would hold the reply for the real morning — another day's
      // place, and this day would seem to have one left for the sentence.
      vi.useFakeTimers({ toFake: ['Date'], now: T0 });
      try {
        await asks({ reply: HELLO, at: T0 });
      } finally {
        vi.useRealTimers();
      }
      await pump(plus(T0, 1_000), plus(T0, 10 * MIN));
      // The day's last place is the reply's: with the sentence in it, the turn would have waited for tomorrow whole.
      expect(bodies(), show()).toEqual([HELLO]);
      expect(await cardSays((await onlyCase()).id)).toContain('bugungi AI yuborish chegarasi tugagan');
    });
  });

  describe('a person answered the question itself, by hand (SEND 9)', () => {
    const cardIs = async (caseId: string) => (await caseCards(caseId))[0]!.payload as { text: string; live?: boolean };

    it('the question is settled: its card says who wrote and asks nobody, and the week ends in no «javob ketmadi»', async () => {
      await asks({ at: T0 });
      await pump(plus(T0, 1_000), plus(T0, MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
      const kase = await onlyCase();
      await typesByHand(HAND, plus(T0, 20 * MIN));
      await retireOnHumanReply(ownerId, PEER, msgSeq);

      const settled = await caseRow(kase.id);
      expect(settled.status).toBe('closed');
      expect(settled.closedAt).not.toBeNull();
      const card = await cardIs(kase.id);
      expect(card.text).toContain(CASE_BY_HAND_LINE);
      // Nobody pressed 🙋, and there is nothing left to press.
      expect(card.text).not.toContain(CASE_STATUS_LINES.closed);
      expect(card.live).toBe(false);
      // The next run is told of no waiting question, and the week finds none: he had his answer the same morning.
      expect((await loadContext(ownerId, PEER, null)).record?.waiting).toEqual([]);
      await db.update(agentCases).set({ askedAt: new Date(T0.getTime() - 9 * DAY_MS) }).where(eq(agentCases.id, kase.id));
      await expireWeekOldCases(T1);
      expect((await caseRow(kase.id)).status).toBe('closed');
      expect(await notices()).toEqual([]);
    });

    it('the hook never heard of it (a CRM reply, a restart): the minute sweep settles it', async () => {
      await asks({ at: T0 });
      const kase = await onlyCase();
      await typesByHand(HAND, plus(T0, 20 * MIN));
      await agentSweep(new Date());
      expect((await caseRow(kase.id)).status).toBe('closed');
      expect((await cardIs(kase.id)).text).toContain(CASE_BY_HAND_LINE);
    });

    it('our own sentence settles nothing, nor does a message written BEFORE he asked', async () => {
      await typesByHand('Assalomu alaykum, eshitaman.', YESTERDAY);
      const before = msgSeq;
      await asks({ at: T0 });
      await pump(plus(T0, 1_000), plus(T0, MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
      const kase = await onlyCase();
      await retireOnHumanReply(ownerId, PEER, msgSeq);
      await retireOnHumanReply(ownerId, PEER, before);
      await agentSweep(new Date());
      expect((await caseRow(kase.id)).status).toBe('open');
      expect((await cardIs(kase.id)).live).toBe(true);
    });

    it('his answer already taken on the card is not thrown away by his own line in the chat', async () => {
      await asks({ at: T0 });
      const kase = await onlyCase();
      await answers(kase.id, NO);
      await typesByHand('Bir daqiqa', plus(T0, 20 * MIN));
      await retireOnHumanReply(ownerId, PEER, msgSeq);
      expect((await caseRow(kase.id)).status).toBe('answered');
    });
  });

  describe('the flight’s address is a question of the CHAT until somebody answers it (ENG 1, ENG 2)', () => {
    const FLIGHT = 'Ok, Guanchjoudan avia bilan jo‘nataman, 30 kg kiyim';
    const TAKEN = `Rahmat, ma’lumotlarni oldik ${TAG}.`;
    const ADDRESS = `Avia yuk manzili: Guangzhou, Baiyun, ombor 5 ${TAG}.`;
    const WHEN = `Rahmat. Hujjat kerakmi ${TAG}?`;
    const PAPERS = `Yuk hujjati bormi, ayting ${TAG}.`;
    const STILL = 'Avia: 30 kg, qayerdan: Guangzhou — mijozga avia manzilini yozing (✏️).';
    /** The run's draft, whole. */
    async function drafted(out: Awaited<ReturnType<typeof handleInbound>>) {
      if (out.outcome !== 'draft') throw new Error(j(out));
      return draftOf(out.draftId);
    }
    /** He flies: the model hands the address over, and the reply waits for a person's ✏️. */
    async function flies(at: Date) {
      const d = await drafted((await writes(FLIGHT, at, [{ name: 'avia_address', input: {} }, compose(TAKEN)])).out);
      expect(d).toMatchObject({ status: 'pending', needsOwner: true, ownerQuestion: STILL });
      return d;
    }
    const forced = (d: typeof agentDrafts.$inferSelect) => (d.policy as { forcedQuestion?: string }).forcedQuestion ?? null;
    /** A reply about something else while the address is awaited (third check, D1): nobody is asked on it, and it is marked. */
    const marked = (d: typeof agentDrafts.$inferSelect, question = STILL) => {
      expect(d).toMatchObject({ needsOwner: false, ownerQuestion: null });
      expect(forced(d)).toBeNull();
      expect(d.policy).toMatchObject({ aviaWaits: { question, owed: true } });
    };
    /** …and nothing waits any more: the reply carries no mark either. */
    const settled = (d: typeof agentDrafts.$inferSelect) => {
      expect(d).toMatchObject({ needsOwner: false, ownerQuestion: null });
      expect(forced(d)).toBeNull();
      expect(d.policy).not.toHaveProperty('aviaWaits');
    };
    /** A voice note of the customer's, as the listener stores it: the message and its file. */
    async function voiceNote(at: Date): Promise<bigint> {
      msgSeq += 1n;
      const [row] = await db
        .insert(tgMessages)
        .values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'in', body: '', hasMedia: true, sentAt: plus(at, -1_000) })
        .returning({ id: tgMessages.id });
      await db.insert(attachments).values({
        entityType: 'tg_message',
        entityId: row!.id,
        kind: 'file',
        storageKey: `${VOICES}/${row!.id}`,
        fileName: 'voice_1.oga',
        contentType: 'audio/ogg',
        sizeBytes: 10,
        uploadedBy: ownerId,
      });
      return msgSeq;
    }
    const VOICES = `agent-cases-test/${SUFFIX}`;
    afterEach(async () => {
      await db.delete(attachments).where(like(attachments.storageKey, `${VOICES}/%`));
    });

    it('a person’s ✏️ wrote it and it went: the next question is the AI’s own again', async () => {
      const d = await flies(T0);
      await decideDraft(his, d.id, 'edit', {}, { actorId: ownerId });
      await submitOwnText(his, d.id, ADDRESS, { actorId: ownerId });
      await decideDraft(his, d.id, 'send', {}, { actorId: ownerId });
      await onClock(plus(T0, MIN));
      await pump(plus(T0, MIN), plus(T0, 3 * MIN));
      expect(bodies(), show()).toContain(ADDRESS);
      const at = plus(T0, 5 * MIN);
      const next = await drafted((await writes(WHEN, at, [compose(PAPERS)])).out);
      settled(next);
      await pump(plus(at, 1_000), plus(at, 3 * MIN));
      expect(bodies().at(-1), show()).toBe(PAPERS);
    });

    it('…and one whose answer died in the queue still stands: the customer has no address yet, and asking again is asked again', async () => {
      const d = await flies(T0);
      await decideDraft(his, d.id, 'edit', {}, { actorId: ownerId });
      await submitOwnText(his, d.id, ADDRESS, { actorId: ownerId });
      await decideDraft(his, d.id, 'send', {}, { actorId: ownerId });
      await db.update(agentOutbox).set({ status: 'cancelled', lastError: 'anchor_superseded' }).where(eq(agentOutbox.draftId, d.id));
      marked(await drafted((await writes(WHEN, plus(T0, 5 * MIN), [compose(PAPERS)])).out));
      const asks2 = await drafted((await writes('Manzilni bering', plus(T0, 9 * MIN), [compose(TAKEN)])).out);
      expect(asks2).toMatchObject({ status: 'pending', needsOwner: true, ownerQuestion: STILL });
      expect(forced(asks2)).toBe('avia');
    });

    it('a person wrote it by hand in the chat: nobody is asked again', async () => {
      await flies(YESTERDAY);
      await typesByHand(ADDRESS, plus(YESTERDAY, 20 * MIN));
      await retireOnHumanReply(ownerId, PEER, msgSeq);
      settled(await drafted((await writes(WHEN, T0, [compose(PAPERS)])).out));
    });

    it('🙋 took the chat: the question went with it', async () => {
      const d = await flies(YESTERDAY);
      await decideDraft(his, d.id, 'human', {}, { actorId: ownerId });
      // The hours the chat was theirs have run out.
      await db.update(agentConversations).set({ humanUntil: plus(T0, -MIN) }).where(eq(agentConversations.peerId, PEER));
      settled(await drafted((await writes(WHEN, T0, [compose(PAPERS)])).out));
    });

    it('❌ on the reply is no answer to the customer: the address is awaited still, and the next reply says so on its card', async () => {
      const d = await flies(T0);
      await decideDraft(his, d.id, 'reject', {}, { actorId: ownerId });
      marked(await drafted((await writes(WHEN, plus(T0, 5 * MIN), [compose(PAPERS)])).out));
    });

    it('his own ✏️ answer still in the queue when the customer writes on: the address is awaited again — unless he only nudged', async () => {
      const d = await flies(T0);
      await decideDraft(his, d.id, 'edit', {}, { actorId: ownerId });
      await submitOwnText(his, d.id, ADDRESS, { actorId: ownerId });
      await decideDraft(his, d.id, 'send', {}, { actorId: ownerId });
      // Before it leaves he nudges: the answer still goes, so nobody is asked for it twice.
      const nudged = await drafted((await writes('??', plus(T0, MIN), [compose(PAPERS)])).out);
      settled(nudged);
      // Then something of his own: the pump ends the waiting answer, and he would be left with no address at all.
      marked(await drafted((await writes(WHEN, plus(T0, 2 * MIN), [compose(PAPERS)])).out));
      await pump(plus(T0, 2 * MIN), plus(T0, 5 * MIN));
      expect(bodies(), show()).not.toContain(ADDRESS);
      expect((await outboxOf(d.id)).map((r) => r.status)).toEqual(['cancelled']);
    });

    it('neither another question’s answer nor the code’s own line for a voice note answers it', async () => {
      // One question of the AI's own waits with a person; then he flies, and that reply is turned down.
      await asks({ at: T0 });
      await pump(T0, plus(T0, MIN));
      const kase = await onlyCase();
      const d = await flies(plus(T0, 2 * MIN));
      await decideDraft(his, d.id, 'reject', {}, { actorId: ownerId });
      // The first question's answer goes to him: it says nothing of the flight, and it is not held for it either.
      const told = plus(T0, 4 * MIN);
      const relay = await drafted((await relays(await answers(kase.id, NO), RELAY, { now: () => told }))!);
      expect(relay).toMatchObject({ needsOwner: false, ownerQuestion: null });
      await decideDraft(his, relay.id, 'send', {}, { actorId: ownerId });
      await onClock(told);
      await pump(plus(told, 1_000), plus(told, 3 * MIN));
      expect(bodies().at(-1), show()).toBe(RELAY);
      // A voice note: the code writes «send it as text», which takes the card's place — and gives nobody an address.
      const at = plus(told, 5 * MIN);
      const voice = await voiceNote(at);
      const heard = await drafted(
        await handleInbound(
          { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(voice), origin: 'live' },
          { callModel: scripted([]), now: () => at },
        ),
      );
      expect(heard.policy).toMatchObject({ system: 'voice' });
      marked(heard);
      await onClock(at);
      await pump(plus(at, 1_000), plus(at, 4 * MIN));
      expect(bodies().at(-1), show()).toBe(heard.proposedBody);
      marked(await drafted((await writes(WHEN, plus(at, 6 * MIN), [compose(PAPERS)])).out));
    });

    it('the VED sends a job back, and the AI’s question to the customer takes the card’s place: it goes, and the address is awaited still', async () => {
      await flies(T0);
      const VOLUME = `Yukingiz necha kub, ayting ${TAG}.`;
      const back = await handleHandBack(
        { requestId: randomUUID(), managerUserId: ownerId, peerId: String(PEER), reason: 'Hajmi aytilmagan' },
        { callModel: scripted([compose(VOLUME)]), now: () => plus(T0, 5 * MIN) },
      );
      const d = await drafted(back);
      expect(d.proposedBody).toBe(VOLUME);
      marked(d);
    });

    it('five lines about one address: the customer is told once that somebody is finding out', async () => {
      const lines = ['Avia bilan 30 kg kiyim jo‘nataman, Guanchjoudan. Manzil qanaqa?', 'Alo?', 'Manzilni bering', 'Hoy', 'Javob bormi?'];
      for (const [i, line] of lines.entries()) {
        const at = plus(T0, i * 4 * MIN);
        const d = await drafted((await writes(line, at, [{ name: 'avia_address', input: {} }, compose(TAKEN)])).out);
        expect(d).toMatchObject({ status: 'pending', needsOwner: true });
        await pump(plus(at, 1_000), plus(at, 3 * MIN));
      }
      expect(bodies(), show()).toEqual([SENTENCE]);
    });

    /**
     * The same question through the wrong tool (ENG 5): `ask_owner` is what a model reaches for when it asks a person
     * anything, whatever its rules say of the flight. A case's answer may hold no address, and the code asks for it on
     * the reply's card anyway — so there were two live cards for one question, and the case stayed open after the address
     * had gone.
     */
    describe('asked through «ask_owner» (ENG 5)', () => {
      const LINE = 'Avia bilan 30 kg kiyim, Guanchjoudan. Manzil qanaqa?';
      const WORDS = 'Mijoz avia yuk uchun manzil so‘rayapti, qaysi manzilni beray?';
      const ask = (question: string) => ({ name: 'ask_owner', input: { question, cited_message_refs: ['#1'] } });

      // The code reads the first line as asking where to send, and asks by itself; the second only the model understood.
      it.each([LINE, FLIGHT])('one question, one card: the reply’s — in the model’s words, with the cargo, and told to the customer once («%s»)', async (line) => {
        const d = await drafted((await writes(line, T0, [ask(WORDS), compose(TAKEN)])).out);
        expect(d).toMatchObject({ status: 'pending', needsOwner: true, ownerQuestion: `${WORDS} · ${STILL}` });
        expect(forced(d)).toBe('avia');
        expect(await chatCases()).toEqual([]);
        await pump(plus(T0, 1_000), plus(T0, 3 * MIN));
        expect(bodies(), show()).toEqual([SENTENCE]);
        // The customer writes on about something else and the model does not ask again: the reply goes, and carries the
        // question whole — the model's words with it, for they may ask more than the address.
        marked(await drafted((await writes(WHEN, plus(T0, 5 * MIN), [compose(PAPERS)])).out), `${WORDS} · ${STILL}`);
        await pump(plus(T0, 5 * MIN + 1_000), plus(T0, 8 * MIN));
        // …and when it does ask again, in either way, there is still one question on one card.
        const again = await drafted((await writes('Manzilni kutyapman', plus(T0, 9 * MIN), [ask(WORDS), { name: 'avia_address', input: {} }, compose(TAKEN)])).out);
        expect(again).toMatchObject({ status: 'pending', needsOwner: true, ownerQuestion: `${WORDS} · ${STILL}` });
        expect(await chatCases()).toEqual([]);
        await pump(plus(T0, 9 * MIN), plus(T0, 12 * MIN));
        expect(bodies(), show()).toEqual([SENTENCE, PAPERS]);
      });

      it.each([
        ['Avia bilan 30 kg kiyim, Guanchjoudan. Sug‘urta bormi?', 'Avia yukiga sug‘urta qilamizmi?'],
        // An address, and not the one he sends to: the case’s answer may say it.
        ['Avia bilan 30 kg kiyim, Guanchjoudan. Toshkentda qayerdan olaman?', 'Avia yuk Toshkentda qaysi manzildan olinadi?'],
      ])('…while a question about something else in a flight’s chat is a case as ever: «%s»', async (line, question) => {
        const { out } = await writes(line, T0, [ask(question), ...NOTHING]);
        expect((await onlyCase()).question, j(out)).toBe(question);
        expect(await holdingDrafts()).toHaveLength(1);
      });

      it('…and one that states a price is refused as every question is: no card carries it', async () => {
        const seen: ModelRequest[] = [];
        const anchor = await inbound(LINE, plus(T0, 59_000));
        const out = await handleInbound(
          { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
          { callModel: capturing(seen, [ask('Avia manzilini bering, narxi 510 $ dedim'), compose(TAKEN)]), now: () => T0 },
        );
        const d = await drafted(out);
        expect(JSON.stringify(seen[1])).toContain('Savolni puldan holi qayta yoz.');
        expect(d).toMatchObject({ status: 'pending', needsOwner: true, ownerQuestion: STILL });
        expect(await chatCases()).toEqual([]);
      });
    });
  });

  /**
   * A question to a person put in the SAME message as the finished reply (ENG 3). The API lets a model call several tools
   * at once, and a question waits for no answer — `avia_address` has not even an input — so it is just what a model sends
   * together with `compose_reply`. The run returned at the reply: nobody was asked, and nothing anywhere said so.
   */
  describe('a question in one message with the reply (ENG 3)', () => {
    type Step = { name: string; input: Record<string, unknown> };
    const ask = (question = Q): Step => ({ name: 'ask_owner', input: { question, cited_message_refs: ['#1'] } });
    /** A model that answers with SEVERAL tool calls in one message: each inner list is one message, the last repeats. */
    function together(messages: Step[][], seen: string[] = []): CallModel {
      let i = 0;
      return (async (req: ModelRequest): Promise<ModelResponse> => {
        seen.push(JSON.stringify(req.messages));
        const steps = messages[Math.min(i, messages.length - 1)]!;
        i += 1;
        return {
          stopReason: 'tool_use',
          content: steps.map((s, n) => ({ type: 'tool_use' as const, id: `t${i}_${n}`, name: s.name, input: s.input })),
          usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
        };
      }) as CallModel;
    }
    async function hears(line: string, callModel: CallModel) {
      const anchor = await inbound(line, plus(T0, 59_000));
      const out = await handleInbound(
        { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
        { callModel, now: () => T0 },
      );
      await onClock(T0);
      return { anchor, out };
    }
    /** The tools the run's own row says it called. */
    async function toolsOfRun(): Promise<string[]> {
      const [run] = await db.select({ calls: agentRuns.toolCalls }).from(agentRuns).where(eq(agentRuns.peerId, PEER));
      return ((run?.calls ?? []) as { name: string }[]).map((c) => c.name);
    }

    it('nothing else to say to him: a person is asked, and the customer is told so', async () => {
      const { anchor, out } = await hears(ASKED, together([[ask(), ...NOTHING]]));
      expect(out, j(out)).toEqual({ outcome: 'no_reply' });
      const kase = await onlyCase();
      expect(kase).toMatchObject({ status: 'open', question: Q, anchorTgMessageId: anchor });
      expect(textOf((await caseCards(kase.id))[0]?.payload)).toContain(Q);
      expect(await toolsOfRun()).toEqual(['ask_owner']);
      await pump(plus(T0, 1_000), plus(T0, 2 * MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
    });

    it('a reply beside it, whichever the model wrote first: the sentence rides the reply', async () => {
      const { out } = await hears(ASKED, together([[compose(HELLO), ask()]]));
      expect(out, j(out)).toMatchObject({ outcome: 'draft' });
      expect((await onlyCase()).question).toBe(Q);
      await pump(plus(T0, 1_000), plus(T0, 2 * MIN));
      expect(bodies(), show()).toEqual([HELLO, SENTENCE]);
    });

    it('the flight’s address asked beside the reply: the reply waits for a person, with the cargo in the question', async () => {
      const line = 'Ok, Guanchjoudan avia bilan jo‘nataman, 30 kg kiyim';
      const { out } = await hears(line, together([[compose(`Rahmat, ma’lumotlarni oldik ${TAG}.`), { name: 'avia_address', input: {} }]]));
      if (out.outcome !== 'draft') throw new Error(j(out));
      expect(await draftOf(out.draftId)).toMatchObject({
        status: 'pending',
        needsOwner: true,
        ownerQuestion: 'Avia: 30 kg, qayerdan: Guangzhou — mijozga avia manzilini yozing (✏️).',
      });
      await pump(plus(T0, 1_000), plus(T0, 5 * MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
    });

    it('a question that may not go as it is written comes back to the model, reply and all — and goes once it is rewritten', async () => {
      const seen: string[] = [];
      const priced = 'Mijoz 500 $ ga suyuq atir olib kelamizmi deyapti, nima deymiz?';
      const { out } = await hears(ASKED, together([[ask(priced), ...NOTHING], [ask()], [...NOTHING]], seen));
      expect(out, j(out)).toEqual({ outcome: 'no_reply' });
      expect((await onlyCase()).question).toBe(Q);
      expect(seen[1]).toContain('Savolni puldan holi qayta yoz');
      // The API refuses a turn that leaves a tool call without its result: the reply has one too.
      for (const id of ['t1_0', 't1_1']) expect(seen[1]).toContain(`"tool_use_id":"${id}"`);
      await pump(plus(T0, 1_000), plus(T0, 2 * MIN));
      expect(bodies(), show()).toEqual([SENTENCE]);
    });

    it('…and a model that never rewrites it still ends with its own reply, not with an error', async () => {
      const priced = 'Mijoz 500 $ ga suyuq atir olib kelamizmi deyapti, nima deymiz?';
      const { out } = await hears(ASKED, together([[ask(priced), compose(HELLO)]]));
      expect(out, j(out)).toMatchObject({ outcome: 'draft' });
      expect(await chatCases()).toEqual([]);
      await pump(plus(T0, 1_000), plus(T0, 2 * MIN));
      expect(bodies(), show()).toEqual([HELLO]);
    });

    it('a price tool beside a finished reply vouches for nothing: the model never saw its figure, so the reply waits for a person', async () => {
      const line = 'Guanchjoudan Toshkentga avia bilan 30 kg kiyim bor, narxi qancha?';
      const said = `30 kg yukingiz uchun Toshkentgacha avia taxminan 510 $ bo'ladi. ${TAG}`;
      const { out } = await hears(line, together([[{ name: 'avia_estimate', input: { weight_ref: 'w1' } }, compose(said, { category: 'price' })]]));
      expect(out, j(out)).toMatchObject({ outcome: 'draft' });
      expect(await toolsOfRun()).toEqual([]);
      await pump(plus(T0, 1_000), plus(T0, 5 * MIN));
      expect(bodies(), show()).toEqual([]);
    });
  });

  /**
   * 🙋 pressed while the model is still thinking (ENG 4). The run had read «nobody has taken this chat» before its first
   * call; the press retired every card and closed every question the chat had — and then the run wrote its own: a question
   * that climbs to the deputy and a live card, in a chat a person speaks in for the day.
   */
  describe('🙋 while a run is working (ENG 4)', () => {
    const OTHER_Q = 'Shisha idishdagi yukni olamizmi?';
    const liveCards = () =>
      db
        .select({ id: agentDrafts.id, status: agentDrafts.status, body: agentDrafts.proposedBody })
        .from(agentDrafts)
        .where(and(eq(agentDrafts.peerId, PEER), inArray(agentDrafts.status, ['pending', 'editing'])));
    /** The first question is with a person; the customer writes on, and 🙋 comes just before the model's `at`-th answer. */
    async function takenBefore(at: number, steps: { name: string; input: Record<string, unknown> }[]) {
      await asks();
      await pump(plus(T0, 1_000), plus(T0, 2 * MIN));
      const first = await onlyCase();
      const on = plus(T0, 3 * MIN);
      const anchor = await inbound(`30 karobka, shisha idishda ${TAG}`, plus(on, 59_000));
      const model = scripted(steps);
      let calls = 0;
      const out = await handleInbound(
        { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
        {
          callModel: (async (req: ModelRequest): Promise<ModelResponse> => {
            calls += 1;
            if (calls === at) expect((await takeCaseChat(his, first.id, { actorId: ownerId })).ok).toBe(true);
            return model(req);
          }) as CallModel,
          now: () => on,
        },
      );
      expect(calls, 'the press came while the run was working').toBeGreaterThanOrEqual(at);
      await onClock(on);
      await pump(plus(on, 1_000), plus(on, 5 * MIN));
      return { first, out };
    }

    it('nobody is asked anything after it, and no card is written into the chat he took', async () => {
      const { first, out } = await takenBefore(1, [{ name: 'ask_owner', input: { question: OTHER_Q, cited_message_refs: ['#1'] } }, compose(NEXT_A)]);
      expect((await chatCases()).map((c) => [c.id, c.status])).toEqual([[first.id, 'closed']]);
      expect(await liveCards()).toEqual([]);
      expect(out, j(out)).toEqual({ outcome: 'stood_down', reason: 'human_active' });
      expect(bodies(), show()).toEqual([SENTENCE]);
    });

    it('a question asked a moment before it is closed with the rest, and the reply that was coming is not written', async () => {
      const { out } = await takenBefore(2, [{ name: 'ask_owner', input: { question: OTHER_Q, cited_message_refs: ['#1'] } }, compose(NEXT_A)]);
      expect((await chatCases()).map((c) => [c.question, c.status]).sort()).toEqual([[OTHER_Q, 'closed'], [Q, 'closed']]);
      expect(await liveCards()).toEqual([]);
      expect(out, j(out)).toEqual({ outcome: 'stood_down', reason: 'human_active' });
      expect(bodies(), show()).toEqual([SENTENCE]);
    });
  });

  it('✏️ over the reply that carried it (SEND 10): the question’s card stops promising the line', async () => {
    await setSetting('agent_talk_hold_sec', HOLD_MS / 1000, ownerId);
    const { out } = await asks({ reply: HELLO });
    const draftId = (out as { draftId: string }).draftId;
    const kase = await onlyCase();
    expect(await cardSays(kase.id)).toContain('javob bilan birga ketadi');
    await decideDraft(his, draftId, 'edit', {}, { actorId: ownerId });
    await submitOwnText(his, draftId, `${HELLO} Hozir aniqlab beraman.`, { actorId: ownerId });
    await decideDraft(his, draftId, 'send', {}, { actorId: ownerId });
    await onClock(T1);
    await pump(T1, plus(T1, 2 * MIN));
    expect(bodies(), show()).toEqual([`${HELLO} Hozir aniqlab beraman.`]);
    expect(await cardSays(kase.id)).not.toContain('javob bilan birga ketadi');
  });
});

/**
 * Two hands on one chat's questions at the same instant (review DATA-2, DATA-3, DATA-4). Each test holds a row lock on a
 * connection of its own and lets the other writer run into it: what is asked is what stands once both have finished.
 */
describe('a chat’s questions under two writers at once', () => {
  /** One more waiting question of the chat, straight into the table. */
  async function waitingCase(over: Partial<typeof agentCases.$inferInsert> = {}): Promise<string> {
    const anchor = await inbound(`Yana bir savol ${TAG} ${++extra}`, T0);
    const [row] = await db
      .insert(agentCases)
      .values({ managerUserId: ownerId, peerId: PEER, clientId, topic: 'supervisor', question: `Savol ${extra}?`, anchorTgMessageId: anchor, dedupeKey: `own:${TAG}:${extra}`, ...over })
      .returning({ id: agentCases.id });
    return row!.id;
  }
  let extra = 0;
  const his = { get id() { return ownerId; }, roles: [], permissions: new Set<string>() };
  /** Until some backend waits for a lock another holds — the second writer has reached the row. */
  async function untilBlocked(): Promise<void> {
    for (let i = 0; i < 200; i += 1) {
      const [row] = [...(await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`))];
      if (Number(row?.n) > 0) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('nobody waited for the lock');
  }
  /** `held` run inside a transaction of its own connection, committed only once `then` has run. */
  async function while_(held: (tx: Tx) => Promise<void>, then: () => Promise<void>): Promise<void> {
    await db.transaction(async (tx) => {
      await held(tx);
      await then();
    });
  }

  it('🙋 while a holding line is being written: the line does not go into the chat he took', async () => {
    const id = await waitingCase();
    let taken!: ReturnType<typeof takeCaseChat>;
    let draftId = '';
    await while_(
      async (tx) => {
        // The holding write's own order: the case locked, then its draft and its row — not yet committed.
        await lockCases(tx, [id]);
        const [d] = await tx
          .insert(agentDrafts)
          .values({ managerUserId: ownerId, peerId: PEER, clientId, anchorTgMessageId: 1n, status: 'approved', decidedBy: ownerId, decidedAt: T0, proposedBody: SENTENCE, policy: { system: 'holding' } as never })
          .returning({ id: agentDrafts.id });
        draftId = d!.id;
        await tx.insert(agentOutbox).values({ draftId, managerUserId: ownerId, peerId: PEER, clientId, body: SENTENCE, randomId: BigInt(Date.now()) * 1000n + 7n, answersTgMessageId: 1n, queuedBy: ownerId });
      },
      async () => {
        taken = takeCaseChat(his, id, { actorId: ownerId });
        await untilBlocked();
      },
    );
    expect((await taken).ok).toBe(true);
    expect(await outboxOf(draftId)).toMatchObject([{ status: 'cancelled' }]);
    expect((await caseRow(id)).status).toBe('closed');
  });

  it('several questions are locked in one order, so a line and a 🙋 never wait for each other', async () => {
    const [first, second] = [await waitingCase(), await waitingCase()].sort();
    let line!: ReturnType<typeof queueHoldingLine>;
    await while_(
      (tx) => lockCases(tx, [first!]),
      async () => {
        // The line is for the LATER id, with the earlier among its others: it must stop at the earlier, holding nothing.
        line = queueHoldingLine({ case: { id: second!, others: [first!] }, key: 'question', locale: 'uz' }, { now: T0, anchor: msgSeq });
        await untilBlocked();
        const free = await db.transaction((tx) => tx.execute(sql`SELECT id FROM agent_cases WHERE id = ${second}::uuid FOR UPDATE SKIP LOCKED`));
        expect([...free]).toHaveLength(1);
      },
    );
    expect(await line).toMatchObject({ ok: true });
  });

  it('an answer handed back while the chat is being taken: closed with the rest, never left open', async () => {
    const [open, answered] = [
      await waitingCase(),
      await waitingCase({ status: 'answered', answer: NO, answeredBy: ownerId, answeredAt: T0, answerMessageId: 88_001n }),
    ];
    let taken!: ReturnType<typeof takeCaseChat>;
    await while_(
      (tx) => lockCases(tx, [open]),
      async () => {
        taken = takeCaseChat(his, open, { actorId: ownerId });
        await untilBlocked();
        // The sweep's net reopens it in that very moment (its job died with its process).
        expect(await reopenAnsweredCase(answered, 88_001n, T0)).toBe('reopened');
      },
    );
    expect((await taken).ok).toBe(true);
    expect([(await caseRow(open)).status, (await caseRow(answered)).status]).toEqual(['closed', 'closed']);
  });
});

/** The ledger's net (review DATA-7): an act whose process died before its settle does not stand «being done» for ever. */
describe('an act that died with its process', () => {
  it('a question whose case it did open is done, with the case; anything else is lost; a fresh one is left alone', async () => {
    const anchor = await inbound(`Savol bor ${TAG}`, T0);
    const act = async (question: string, createdAt: Date) => {
      const [a] = await db
        .insert(agentActs)
        .values({ managerUserId: ownerId, peerId: PEER, act: 'ask_owner', position: 'ozi', status: 'approved', idemKey: `lost:${TAG}:${question}`, input: { args: { question } }, createdAt })
        .returning({ id: agentActs.id });
      return a!.id;
    };
    const old = new Date(T0.getTime() - ACT_LOST_MS - 60_000);
    const [ran, never, fresh] = [await act(Q, old), await act('Ombor ochiqmi?', old), await act('Narx qancha turadi?', new Date(T0.getTime() - 60_000))];
    const opened = await openCase({
      managerUserId: ownerId, peerId: PEER, clientId, leadId: null, kind: 'question', topic: 'supervisor', question: Q,
      anchorTgMessageId: anchor, burstSeenAt: null, runId: null, dedupeKey: questionDedupeKey(Q),
    });
    if (!opened.ok) throw new Error(opened.refusal);
    await settleLostActs(T0);
    const rows = await db.select().from(agentActs).where(inArray(agentActs.id, [ran, never, fresh]));
    const of = (id: string) => rows.find((r) => r.id === id)!;
    expect(of(ran)).toMatchObject({ status: 'done', caseId: opened.caseId });
    expect(of(never)).toMatchObject({ status: 'failed', error: 'lost', caseId: null });
    expect(of(fresh).status).toBe('approved');
  });
});

describe('the card’s buttons', () => {
  it('🙋 takes the chat: the case closes, its card says so, and ✍️ is refused after; a stranger moves nothing', async () => {
    await asks();
    const kase = await onlyCase();

    const stranger = await agentPress(colleagueId, 'm', kase.id, undefined);
    expect(stranger.toast).toBe(caseTakeWords({ code: 'not_account_holder' }).slice(0, 190));
    const strangerAnswer = await agentPress(colleagueId, 'i', kase.id, undefined);
    expect(strangerAnswer.toast).toBe(CASE_ANSWER_WORDS.not_found.slice(0, 190));
    expect(strangerAnswer.arm).toBeUndefined();
    expect((await caseRow(kase.id)).status).toBe('open');

    const took = await agentPress(ownerId, 'm', kase.id, undefined);
    expect(took, j(took)).toMatchObject({ dropCaseOf: kase.id });
    const closed = await caseRow(kase.id);
    expect(closed.status).toBe('closed');
    expect(closed.closedAt).not.toBeNull();
    const [card] = await caseCards(kase.id);
    expect(textOf(card!.payload)).toContain(CASE_STATUS_LINES.closed);
    expect(card!.payload).toMatchObject({ live: false });

    const late = await agentPress(ownerId, 'i', kase.id, undefined);
    expect(late.toast).toBe(CASE_STATUS_LINES.closed.slice(0, 190));
    expect(late.arm).toBeUndefined();
  });
});

describe('his answer — the relay', () => {
  it('✍️ takes his words; the relay drafts in the chat, the reply that carried the line gives way, the case is relayed', async () => {
    const first = await asks({ reply: HELLO });
    const a = (first.out as { draftId: string }).draftId;
    const kase = await onlyCase();

    const job = await answers(kase.id, NO);
    if (job.kind !== 'case_answer') throw new Error(job.kind);
    expect(job).toMatchObject({ kind: 'case_answer', managerUserId: ownerId, peerId: String(PEER), caseId: kase.id });
    const answered = await caseRow(kase.id);
    expect(answered).toMatchObject({ status: 'answered', answeredBy: ownerId, answer: NO });
    expect(String(answered.answerMessageId)).toBe(job.token);
    expect(textOf((await caseCards(kase.id))[0]!.payload)).toContain(CASE_STATUS_LINES.answered);
    // A second ✍️ on an answered case: said, and nothing armed.
    const again = await agentPress(ownerId, 'i', kase.id, undefined);
    expect(again.toast).toBe(CASE_ANSWERED_ALREADY.slice(0, 190));
    expect(again.arm).toBeUndefined();

    const out = await relays(job, RELAY);
    expect(out, j(out)).toMatchObject({ outcome: 'draft', blocked: false });
    const r = (out as { draftId: string }).draftId;
    expect(await caseRow(kase.id)).toMatchObject({ status: 'relayed', relayedDraftId: r });
    // The line rode a reply nobody pressed: the relay keeps the day, not the week.
    expect((await draftOf(r)).policy).toMatchObject({
      caseRelay: { caseId: kase.id, week: false },
      fromAnswer: { caseId: kase.id, figures: false },
    });
    const old = await draftOf(a);
    expect(old.status).toBe('superseded');
    expect(old.policy).toMatchObject({ stale: 'case_answer' });

    const runs = await db.select().from(agentRuns).where(and(eq(agentRuns.peerId, PEER), eq(agentRuns.trigger, 'case_answer')));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ sourceKey: `case:${kase.id}:${job.token}`, outcome: 'draft' });

    const [card] = await caseCards(kase.id);
    expect(textOf(card!.payload)).toContain(CASE_STATUS_LINES.relayed);
    expect(card!.payload).toMatchObject({ live: false });

    // The same job delivered twice drafts once.
    expect(await relays(job, RELAY)).toBeNull();
    expect(await notices()).toEqual([]);
  });

  it('an answer with a figure comes back as a card — the machine never presses it', async () => {
    await asks();
    const kase = await onlyCase();
    const job = await answers(kase.id, 'VED 1200$ hisobladi, shuni ayting');
    const out = await relays(job, `Narxi taxminan 1200 $ bo‘ladi ${TAG}.`);
    expect(out, j(out)).toMatchObject({ outcome: 'draft', blocked: false });
    const r = await draftOf((out as { draftId: string }).draftId);
    expect((r.policy as { ledger: unknown[] }).ledger).toEqual([
      expect.objectContaining({ kind: 'money', origin: 'owner', source: 'savolga berilgan javob' }),
    ]);
    expect(r.policy).toMatchObject({ fromAnswer: { caseId: kase.id, figures: true } });
    const v = await verdictOf(r.id);
    expect(v!.eligible).toBe(false);
    expect(v!.reasons).toContain('owner_figure');
    await pressDueAutos(DUE);
    expect(await db.select().from(agentOutbox).where(eq(agentOutbox.draftId, r.id))).toHaveLength(0);
    expect((await verdictOf(r.id))!.state).not.toBe('pressed');
  });

  /** The card he is writing his own text into (✏️), and the same card once he has turned it down. */
  const editing = (draftId: string) => db.update(agentDrafts).set({ status: 'editing' }).where(eq(agentDrafts.id, draftId));

  // It used to be tried once more and handed back, and he wrote the same answer a second time (last look, F1).
  it('a card he is rewriting stands in front: his answer waits, said, with no model paid — and goes once that card is decided', async () => {
    const first = await asks({ reply: HELLO });
    const a = (first.out as { draftId: string }).draftId;
    const kase = await onlyCase();
    await editing(a);
    const job = await answers(kase.id, NO, CASE_ANSWER_WAITS_CARD);

    const requeued: AgentCaseAnswerJob[] = [];
    const deps: Partial<CaseAnswerDeps> = {
      requeue: async (data: AgentCaseAnswerJob) => {
        requeued.push(data);
      },
    };
    const unpaid: Partial<CaseAnswerDeps> = { ...deps, callModel: async () => expect.unreachable('no model is paid for an answer that waits') };
    for (let look = 0; look < 3; look += 1) {
      expect(await relays(job, RELAY, unpaid)).toEqual({ outcome: 'stood_down', reason: 'other_live' });
    }
    // The same job each time: a wait is no attempt, so it never runs out of them.
    expect(requeued).toEqual([job, job, job]);
    expect((await caseRow(kase.id)).status).toBe('answered');
    expect(await notices()).toEqual([]);

    await db.update(agentDrafts).set({ status: 'rejected', decidedBy: ownerId, decidedAt: T1 }).where(eq(agentDrafts.id, a));
    expect(await relays(requeued[2]!, RELAY, deps)).toMatchObject({ outcome: 'draft' });
    expect((await caseRow(kase.id)).status).toBe('relayed');
  });

  it('…and one he opens while the AI is writing, twice: one more try, then the question is his again — told why', async () => {
    const first = await asks({ reply: HELLO });
    const a = (first.out as { draftId: string }).draftId;
    const kase = await onlyCase();
    const job = await answers(kase.id, NO);

    const requeued: AgentCaseAnswerJob[] = [];
    const writes = scripted([compose(RELAY)]);
    const deps: Partial<CaseAnswerDeps> = {
      requeue: async (data: AgentCaseAnswerJob) => {
        requeued.push(data);
      },
      // Nothing stood in front when the job began; he pressed ✏️ while the model was at it.
      callModel: async (req) => {
        await editing(a);
        return writes(req);
      },
    };
    expect(await relays(job, RELAY, deps)).toEqual({ outcome: 'stood_down', reason: 'editing' });
    expect(requeued).toEqual([{ ...job, attempt: 1 }]);
    expect((await caseRow(kase.id)).status).toBe('answered');
    expect(await notices()).toEqual([]);

    await db.update(agentDrafts).set({ status: 'pending' }).where(eq(agentDrafts.id, a));
    expect(await relays(requeued[0]!, RELAY, deps)).toEqual({ outcome: 'stood_down', reason: 'editing' });
    expect(requeued).toHaveLength(1);
    expect(await caseRow(kase.id)).toMatchObject({ status: 'open', answer: null, answeredBy: null, answerMessageId: null });
    const told = await notices();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(CASE_CHAT_BUSY_WORDS);
    expect(told[0]).toContain(CASE_REOPEN_LINES.reopened);
    expect(told[0]).toContain(NO);
    expect(textOf((await caseCards(kase.id))[0]!.payload)).toContain(`ℹ️ ${caseToldLine({ ok: true, withReply: true })}`);
  });

  it('an answer whose job died is given back after a quarter of an hour, said; the dead job’s late delivery writes nothing', async () => {
    await asks();
    const kase = await onlyCase();
    const job = await answers(kase.id, NO);
    await db
      .update(agentCases)
      .set({ answeredAt: new Date(Date.now() - ANSWER_RUN_STALE_MS - 60_000) })
      .where(eq(agentCases.id, kase.id));

    expect(await reopenStaleCaseAnswers(new Date())).toBeGreaterThanOrEqual(1);
    expect(await caseRow(kase.id)).toMatchObject({ status: 'open', answer: null, answeredBy: null, answeredAt: null, answerMessageId: null });
    const told = await notices();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(CASE_STALE_WORDS);
    expect(told[0]).toContain(CASE_REOPEN_LINES.reopened);
    expect(told[0]).toContain(NO);
    expect(textOf((await caseCards(kase.id))[0]!.payload)).toContain(`ℹ️ ${caseToldLine({ ok: true, withReply: false })}`);

    expect(await relays(job, RELAY)).toBeNull();
    expect(await db.select().from(agentRuns).where(and(eq(agentRuns.peerId, PEER), eq(agentRuns.trigger, 'case_answer')))).toHaveLength(0);
  });
});

describe('the week', () => {
  it('a relay keeps the week when the holding line WENT: a two-day-old line is still answered', async () => {
    await asks();
    const kase = await onlyCase();
    await db.update(agentOutbox).set({ status: 'sent', sentAt: T0, tgMessageId: 9_002n }).where(eq(agentOutbox.draftId, kase.holdingDraftId!));
    expect(await caseCustomerTold(kase.id)).toBe(true);
    await inboundAgedBy(2 * DAY_MS);

    const job = await answers(kase.id, NO);
    const out = await relays(job, RELAY);
    expect(out, j(out)).toMatchObject({ outcome: 'draft' });
    expect((await draftOf((out as { draftId: string }).draftId)).policy).toMatchObject({ caseRelay: { caseId: kase.id, week: true } });
    expect((await caseRow(kase.id)).status).toBe('relayed');
  });

  it('…and without it a two-day-old line is no reply to write: the case expires, and he is told to write himself', async () => {
    await asks({ reply: HELLO });
    const kase = await onlyCase();
    expect(await caseCustomerTold(kase.id)).toBe(false);
    await inboundAgedBy(2 * DAY_MS);

    const job = await answers(kase.id, NO);
    expect(await relays(job, RELAY)).toEqual({ outcome: 'skipped', reason: 'no_fresh_inbound' });
    const expired = await caseRow(kase.id);
    expect(expired.status).toBe('expired');
    expect(expired.closedAt).not.toBeNull();
    const told = await notices();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(CASE_EXPIRED_LINE);
    expect(told[0]).toContain(NO);
    expect(textOf((await caseCards(kase.id))[0]!.payload)).toContain(CASE_STATUS_LINES.expired);
  });

  it('a question nobody answered in a week expires — never at night — the card says so, and the pair is told', async () => {
    await asks();
    const kase = await onlyCase();
    await db.update(agentCases).set({ askedAt: new Date(Date.now() - 9 * DAY_MS) }).where(eq(agentCases.id, kase.id));

    // 23:00 in Tashkent: the expiry waits for the morning.
    expect(await expireWeekOldCases(new Date('2026-12-14T18:00:00Z'))).toBe(0);
    expect((await caseRow(kase.id)).status).toBe('open');

    expect(await expireWeekOldCases(T1)).toBeGreaterThanOrEqual(1);
    const c = await caseRow(kase.id);
    expect(c.status).toBe('expired');
    expect(c.closedAt).not.toBeNull();
    const told = await notices();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain('⌛ AI savoliga bir hafta javob bo‘lmadi');
    expect(told[0]).toContain(Q);
    expect(textOf((await caseCards(kase.id))[0]!.payload)).toContain(CASE_STATUS_LINES.expired);
    // An expired question takes no answer.
    expect((await agentPress(ownerId, 'i', kase.id, undefined)).toast).toBe(CASE_STATUS_LINES.expired.slice(0, 190));
  });
});

describe('SUHBAT YOZUVI — the record', () => {
  const GOAL = `Suyuq atirni Toshkentga olib kelish ${TAG}`;

  it('a run notes the goal and the customer’s claims (never money) and its step; the next run reads them beside the waiting question', async () => {
    const anchor = await inbound(ASKED);
    const first = await handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(anchor), origin: 'live' },
      {
        callModel: scripted([
          { name: 'ask_owner', input: { question: Q, cited_message_refs: ['#1'] } },
          compose('', {
            reply_needed: false,
            reply_parts: [],
            next_step: 'wait',
            record: {
              goal: GOAL,
              claims: [
                { kind: 'goods', text: 'suyuq atir', message_ref: '#1' },
                { kind: 'other', text: 'Byudjeti 500 $', message_ref: '#1' },
                { kind: 'volume', text: '3 kub', message_ref: '#9' },
              ],
            },
          }),
        ]),
        now: () => T0,
      },
    );
    expect(first, j(first)).toEqual({ outcome: 'no_reply' });
    const kase = await onlyCase();
    const rec = await recordOf();
    expect(rec).toMatchObject({ goal: GOAL, nextStep: 'wait', rev: 1, updatedRunId: kase.runId });
    // The money note is gone; the line the model cited is the server's reading of «#1», an unknown ref none.
    expect(storedClaims(rec!.claims)).toEqual([
      { kind: 'goods', text: 'suyuq atir', tgMessageId: String(anchor), at: T0.toISOString() },
      { kind: 'volume', text: '3 kub', tgMessageId: null, at: T0.toISOString() },
    ]);

    const later = await inbound(`Yana bitta savol ${TAG}: qachon yetib keladi?`, T1);
    const seen: ModelRequest[] = [];
    const out = await handleInbound(
      { managerUserId: ownerId, peerId: String(PEER), anchorTgMessageId: String(later), origin: 'live' },
      {
        callModel: capturing(seen, [
          compose(`Xo‘p, tushundim ${TAG}.`, { next_step: 'quote', record: { goal: '', claims: [{ kind: 'volume', text: '5 kub', message_ref: '#2' }] } }),
        ]),
        now: () => T1,
      },
    );
    expect(out, j(out)).toMatchObject({ outcome: 'draft' });
    const prompt = JSON.stringify(seen[0]);
    expect(prompt).toContain('SUHBAT YOZUVI');
    expect(prompt).toContain(`- Maqsad: ${GOAL}`);
    expect(prompt).toContain('suyuq atir (#1)');
    expect(prompt).toContain(`«${Q}»`);
    // A client with no prixod yet: the stage is the server's, never the model's.
    expect(prompt).toContain(SALE_STAGE_WORDS.client);
    expect(prompt).not.toContain('Byudjeti');

    // The second run's note takes the first's place by its kind; the goal it left empty stays.
    const rec2 = await recordOf();
    expect(rec2).toMatchObject({ goal: GOAL, nextStep: 'quote', rev: 2 });
    expect(storedClaims(rec2!.claims).map((c) => `${c.kind}:${c.text}`)).toEqual(['goods:suyuq atir', 'volume:5 kub']);
  });

  it('the one writer compares and sets: a run that read an older record writes nothing over a newer one', async () => {
    await inbound(ASKED);
    const ctx = await loadContext(ownerId, PEER, null);
    expect(ctx.record, j(ctx.record)).toMatchObject({ rev: null, goal: null, claims: [] });
    const base = { managerUserId: ownerId, peerId: PEER, runId: null, seen: ctx.record!, nextStep: 'qualify', refOf: () => null, now: T0 };
    expect(await rememberRecord({ ...base, record: { goal: GOAL, claims: [] } })).toBe(true);
    // Two runs read «no record yet»; the second finds the first's row and stands down.
    expect(await rememberRecord({ ...base, record: { goal: 'Boshqa maqsad', claims: [] } })).toBe(false);
    const fresh = await loadContext(ownerId, PEER, null);
    expect(await rememberRecord({ ...base, seen: fresh.record!, record: { goal: `${GOAL} — yangi`, claims: [] } })).toBe(true);
    // The read of rev 1 is stale now.
    expect(await rememberRecord({ ...base, seen: fresh.record!, record: { goal: 'Eski o‘qish', claims: [] } })).toBe(false);
    expect(await recordOf()).toMatchObject({ goal: `${GOAL} — yangi`, rev: 2 });
  });

  it('an owner-started run moves the step alone — the goal and the claims are the inbound runs’', async () => {
    await asks();
    await db
      .update(agentConversationRecord)
      .set({ goal: GOAL, claims: [{ kind: 'goods', text: 'suyuq atir', tgMessageId: null, at: T0.toISOString() }] })
      .where(and(eq(agentConversationRecord.managerUserId, ownerId), eq(agentConversationRecord.peerId, PEER)));
    const before = await recordOf();
    const kase = await onlyCase();
    expect(before).toMatchObject({ nextStep: 'qualify', rev: 1 });
    const job = await answers(kase.id, NO);
    const out = await handleCaseAnswer(job, { callModel: scripted([compose(RELAY, { next_step: 'close' })]), now: () => T1 });
    expect(out, j(out)).toMatchObject({ outcome: 'draft' });
    const after = await recordOf();
    expect(after).toMatchObject({ goal: GOAL, nextStep: 'close', rev: 2 });
    expect(after!.claims).toEqual(before!.claims);
  });
});

describe('«Savollar» on the AI page (web-cases)', () => {
  it('a backlog: the longest waiting are drawn, the rest are counted — and no card is looked for among the notifications (review DATA-1)', async () => {
    await db.insert(agentCases).values(
      Array.from({ length: WEB_CASES_CAP + 3 }, (_, i) => ({
        managerUserId: ownerId,
        peerId: PEER,
        topic: 'supervisor',
        question: `Savol ${i}?`,
        anchorTgMessageId: BigInt(i + 1),
        askedAt: new Date(T0.getTime() - (WEB_CASES_CAP + 3 - i) * 60_000),
        dedupeKey: `cap:${TAG}:${i}`,
      })),
    );
    const seen: string[] = [];
    const real = pgClient.unsafe.bind(pgClient);
    const spy = vi.spyOn(pgClient, 'unsafe').mockImplementation(((query: string, ...rest: never[]) => {
      seen.push(query);
      return (real as (q: string, ...r: never[]) => unknown)(query, ...rest);
    }) as never);
    const { cases, total } = await webCases({ id: ownerId, roles: [], permissions: new Set() });
    spy.mockRestore();
    expect([cases.length, total]).toEqual([WEB_CASES_CAP, WEB_CASES_CAP + 3]);
    expect(cases[0]!.cardText).toContain('Savol 0?');
    expect(seen.length).toBeGreaterThan(WEB_CASES_CAP);
    expect(seen.filter((q) => /\bnotifications\b/u.test(q))).toEqual([]);
  });

  const viewer = (id: string, roles: string[] = []) => ({ id, roles, permissions: new Set<string>() });

  it('lists the account’s waiting question in the bot’s own words, with the chat’s record; buttons for its speakers alone', async () => {
    await asks();
    const kase = await onlyCase();
    const [card] = await caseCards(kase.id);

    const own = (await webCases(viewer(ownerId))).cases.filter((c) => c.id === kase.id);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ status: 'open', answerable: true, takeable: true, answer: null });
    // The bot's card, less its link line — the page links the chat itself.
    expect(own[0]!.cardText).toBe(textOf(card!.payload).replace(/\n\n🔗 .*$/su, ''));
    expect(own[0]!.cardText).toContain(`ℹ️ ${caseToldLine({ ok: true, withReply: false })}`);
    expect(own[0]!.chatHref).toBe(`/suhbatlar/${clientId}`);
    expect(own[0]!.record).toMatchObject({ nextStep: NEXT_STEP_WORDS.qualify, claims: [] });

    // Another account's reader lists none of it; the supervision view lists it with no button (not its speaker).
    expect((await webCases(viewer(colleagueId))).cases.some((c) => c.id === kase.id)).toBe(false);
    const supervised = (await webCases(viewer(colleagueId, ['super_admin']))).cases.find((c) => c.id === kase.id);
    expect(supervised).toMatchObject({ answerable: false, takeable: false });

    // Answered, it stays listed until the relay — his words beside it, no ✍️ left.
    await answers(kase.id, NO);
    const waiting = (await webCases(viewer(ownerId))).cases.find((c) => c.id === kase.id);
    expect(waiting).toMatchObject({ status: 'answered', answer: NO, answerable: false, takeable: true });
    expect(waiting!.cardText).toContain(CASE_STATUS_LINES.answered);
  });
});
