import 'dotenv/config';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** pg-boss is never started in this process: every job the code would queue is caught here. */
const queued = vi.hoisted(() => [] as { name: string; data: unknown; options: unknown }[]);
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown, options: unknown) => {
    queued.push({ name, data, options });
  }),
}));
/** The case's rows cannot be closed after a percent: the message is written, the closing transaction fails. */
const routes = vi.hoisted(() => ({ fail: false }));
vi.mock('@/modules/wms/agent/routes', async (original) => {
  const real = await original<typeof import('@/modules/wms/agent/routes')>();
  return {
    ...real,
    closeRoutes: vi.fn(async (...a: Parameters<typeof real.closeRoutes>) => {
      if (routes.fail) throw new Error('routes down');
      return real.closeRoutes(...a);
    }),
  };
});
import type { CallModel, ModelRequest, ModelResponse } from '@/modules/platform/ai/model';
import { db } from '@/modules/platform/db/client';
import {
  agentAutoConfig,
  agentAutoVerdicts,
  agentCalcLinks,
  agentConfig,
  agentConversations,
  agentDrafts,
  agentOutbox,
  agentQuotes,
  agentRuns,
  agentSendCaps,
  calcRequests,
  calcVersions,
  clients,
  deals,
  leadStages,
  leads,
  notifications,
  roles,
  settings,
  tgAccountGuard,
  tgAccounts,
  tgMessages,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import { handleAfterSent } from '@/modules/wms/agent/after-sent';
import { pressDueAutos, readAutoConfig, __restoreAutoConfig, type AutoConfig } from '@/modules/wms/agent/auto-send';
import { handleCalcAnswer } from '@/modules/wms/agent/calc-loop';
import { MARKUP_CONFIRMED_KEY } from '@/modules/wms/agent/calc-price';
import { readAgentConfig, __restoreAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { decideDraft } from '@/modules/wms/agent/decide';
import { handleInbound } from '@/modules/wms/agent/run';
import { type AgentCalcAnswerJob } from '@/modules/wms/agent/queues';
import { stampAgentPump } from '@/modules/wms/crm/account-guard';
import { agentActionRights, agentCases, agentConcessions, clientTransactions, paymentClaims } from '@/modules/platform/db/schema';
import { attachments } from '@/modules/platform/db/schema';
import { getStorage } from '@/modules/platform/files/storage';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { decideAttachmentRead } from '@/modules/wms/attachments/access';
import { matchClaim, openClaims, rejectClaim } from '@/modules/wms/finance/payment-claims';
import { voidTransaction } from '@/modules/wms/finance/service';
import { givePercent, refuseDiscount } from '@/modules/wms/agent/concession-press';
import { CONCEDE_WORDS } from '@/modules/wms/agent/tools';
import type { ActPosition } from '@/modules/wms/agent/acts';
import type { RightKey } from '@/modules/wms/agent/right-list';

/**
 * Stage 6, whole conversations against the database: the discount (P1), the balance (P2) and «qarzga» (P5) — what the
 * customer's line makes happen, what reaches a person, and what never leaves the machine. The model is a script; every
 * rule under it is the real one. «To‘ladim» and its cheque live in payment-claims.integration.test.ts.
 */
const RIGHTS_HERE: RightKey[] = ['give_discount', 'tell_balance'];
let rightsBefore: (typeof agentActionRights.$inferSelect)[] = [];
const SUFFIX = String(Date.now()).slice(-6);
let seq = BigInt(`86${SUFFIX}`) * 1000n;
const next = () => ++seq;
const peers: bigint[] = [];

function machineClock(): Date {
  const now = new Date(Date.now() - 20 * 60_000);
  const hour = (now.getUTCHours() + 5) % 24;
  if (hour >= 9 && hour < 20) return now;
  const t = new Date(now);
  t.setUTCHours(9, 0, 0, 0); // 14:00 Tashkent
  if (t.getTime() > now.getTime()) t.setUTCDate(t.getUTCDate() - 1);
  return t;
}
const T0 = machineClock();
const HOLD_MS = 120_000;
const FOUR = ['greeting', 'qualification', 'faq', 'status'];
const DAY = 86_400_000;

let holderId = '';
let colleagueId = '';
let accountId = '';
let stageId = '';
let agentSnapshot: AgentConfig | null = null;
let autoSnapshot: AutoConfig | null = null;
let sendingBefore = false;
let talkHoldBefore: unknown = 0;
/**
 * The account's day and hour of AI sends (0148's caps, CONFIGURATION — put back in `finally`): this file approves one
 * fresh holder's replies past the 80 of `AGENT_LIMITS.perDay`, and every chain it mints carries a «yubordim» SENT 40
 * minutes before T0 — past twenty of them the send step's hour cap waits. A ✅ past the day is `budget_spent`, a step
 * past the hour waits: neither is a subject here.
 */
let capsBefore: { dayCap: number | null; hourCap: number | null } = { dayCap: null, hourCap: null };
const SETTING_KEYS = ['agent_calc_markup_kind', 'agent_calc_markup_value', MARKUP_CONFIRMED_KEY, 'quote_valid_days', AGENT_SEAT_KEY];
const settingsBefore = new Map<string, unknown>();
const madeLeads: string[] = [];
const madeRequests: string[] = [];
const madeClients: string[] = [];

async function rawSetting(key: string): Promise<unknown> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  return row ? row.value : null;
}

async function putSetting(key: string, value: unknown): Promise<void> {
  if (value === null) await db.delete(settings).where(eq(settings.key, key));
  else await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}

async function markup(kind: 'none' | 'percent' | 'fixed', value: string, confirmed: string | null = null) {
  await putSetting('agent_calc_markup_kind', kind);
  await putSetting('agent_calc_markup_value', value);
  await putSetting(MARKUP_CONFIRMED_KEY, confirmed);
}

async function makeUser(name: string, role: string, tail: string): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99895${SUFFIX}${tail}`, fullName: name, passwordHash: 'x' })
    .returning({ id: users.id });
  const r = await db.query.roles.findFirst({ where: eq(roles.code, role) });
  await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
  return u!.id;
}

async function freshLead(owner: string | null = holderId): Promise<string> {
  const [l] = await db
    .insert(leads)
    .values({ name: `P6 pul lid ${SUFFIX}-${madeLeads.length + 1}`, stageId, ownerId: owner })
    .returning({ id: leads.id });
  madeLeads.push(l!.id);
  return l!.id;
}

interface Chat {
  peer: bigint;
  leadId: string;
  anchor: bigint;
}

/** A lead chat: the customer's request line, `ago` before T0. */
async function chatOn(leadId: string, body = 'Rastamojka qancha bo‘ladi? Kurtka 100 dona.', ago = 60 * 60_000): Promise<Chat> {
  const peer = next();
  peers.push(peer);
  const anchor = next();
  await db.insert(tgMessages).values({ leadId, managerUserId: holderId, peerId: peer, tgMessageId: anchor, direction: 'in', body, sentAt: new Date(T0.getTime() - ago) });
  return { peer, leadId, anchor };
}

/** A request on a card — linked to the chat (the AI submitted it) or not (a seller's own job on the same card). */
async function request(card: string, section: string, link: Chat | null, opts: { supersedes?: string; requestedAt?: Date } = {}): Promise<string> {
  const [r] = await db
    .insert(calcRequests)
    .values({
      entityType: 'lead',
      entityId: card,
      requestedBy: holderId,
      itemCount: 1,
      section,
      dueAt: new Date(Date.now() + 3_600_000),
      supersedesRequestId: opts.supersedes ?? null,
      requestedAt: opts.requestedAt ?? new Date(T0.getTime() - 50 * 60_000),
    })
    .returning({ id: calcRequests.id });
  madeRequests.push(r!.id);
  if (link) await db.insert(agentCalcLinks).values({ requestId: r!.id, rootRequestId: opts.supersedes ?? r!.id, managerUserId: holderId, peerId: link.peer });
  return r!.id;
}

/** The AI's submitting reply «yubordim», SENT after the request line (a draft, its outbox row, its Telegram line). */
async function submitted(chat: Chat, requestId: string, opts: { sent?: boolean; fromOurWarehouse?: boolean } = {}): Promise<bigint> {
  const ours = next();
  const at = new Date(T0.getTime() - 40 * 60_000);
  await db.insert(tgMessages).values({ leadId: chat.leadId, managerUserId: holderId, peerId: chat.peer, tgMessageId: ours, direction: 'out', body: 'Hisoblatishga yubordim, javob kelishi bilan aytaman.', sentAt: at });
  const [d] = await db
    .insert(agentDrafts)
    .values({
      managerUserId: holderId,
      peerId: chat.peer,
      leadId: chat.leadId,
      anchorTgMessageId: chat.anchor,
      status: 'approved',
      kind: 'reply',
      proposedBody: 'Hisoblatishga yubordim, javob kelishi bilan aytaman.',
      actions: [{ type: 'calc_submit', section: 'rastamojka', facts: {}, fromOurWarehouse: opts.fromOurWarehouse === true, citedMessageIds: [] }],
    })
    .returning({ id: agentDrafts.id });
  await db.insert(agentOutbox).values({
    draftId: d!.id,
    managerUserId: holderId,
    peerId: chat.peer,
    leadId: chat.leadId,
    body: 'Hisoblatishga yubordim, javob kelishi bilan aytaman.',
    randomId: next(),
    answersTgMessageId: chat.anchor,
    status: opts.sent === false ? 'agent' : 'sent',
    step: 'send',
    nextStepAt: at,
    queuedBy: holderId,
    sentAt: opts.sent === false ? null : at,
    tgMessageId: opts.sent === false ? null : ours,
  });
  await db.update(agentCalcLinks).set({ draftId: d!.id }).where(eq(agentCalcLinks.requestId, requestId));
  return ours;
}

/** The VED's «Готово» answer, `ago` before now (completed). */
async function answered(requestId: string, amount: string, opts: { currency?: string; ago?: number } = {}) {
  await db
    .update(calcRequests)
    .set({ completedAt: new Date(Date.now() - (opts.ago ?? 30 * 60_000)), completedVia: 'task', answerAmount: amount, answerCurrency: opts.currency ?? 'USD' })
    .where(eq(calcRequests.id, requestId));
}

/** The model, scripted: each step one tool call; every request it is sent is kept (the floor must be in none). */
function scripted(steps: { name: string; input: Record<string, unknown> }[], seen: ModelRequest[] = []): CallModel {
  let i = 0;
  return (async (req: ModelRequest): Promise<ModelResponse> => {
    seen.push(req);
    const step = steps[Math.min(i, steps.length - 1)]!;
    i += 1;
    return {
      stopReason: 'tool_use',
      content: [{ type: 'tool_use', id: `t${i}`, name: step.name, input: step.input }],
      usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
    };
  }) as CallModel;
}

let replySeq = 0;
const letters = (n: number) => String(n).split('').map((d) => 'abcdefghij'[Number(d)]).join('');
/** Each reply worded apart — G10's same-text fuse warns from the fourth chat, and a warning refuses every machine press. */
const priceReply = (figure: string) => `Rastamojka narxi ${figure} $ bo‘ladi, ${letters(Number(SUFFIX))}${letters(++replySeq)}.`;

const compose = (text: string) => ({
  name: 'compose_reply',
  input: {
    reply_needed: true,
    reply_parts: [text],
    language: 'uz',
    gloss_uz: '',
    category: 'price',
    confidence: 0.9,
    needs_owner: false,
    owner_question: '',
    next_step: 'quote',
    actions: [],
    used_fact_ids: [],
    cited_message_refs: [],
  },
});

const PRICED = (figure: string) => [{ name: 'calc_price', input: {} }, compose(priceReply(figure))];

let cardSeq = 700;
/** His Telegram shows this draft's card since `at` — what the staff drain writes when it sends it. */
async function shown(draftId: string, at: Date) {
  cardSeq += 1;
  const merge = { tg: { chatId: 7_900_000_000 + Number(SUFFIX), messageId: cardSeq }, shown: { draftId, at: at.toISOString() } };
  await db
    .update(notifications)
    .set({ status: 'sent', sentAt: at, payload: sql`${notifications.payload} || ${JSON.stringify(merge)}::jsonb` })
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
}

const draftOf = async (id: string) => (await db.select().from(agentDrafts).where(eq(agentDrafts.id, id)))[0]!;
const verdictOf = async (id: string) => (await db.select().from(agentAutoVerdicts).where(eq(agentAutoVerdicts.draftId, id)))[0] ?? null;
const outboxOf = async (id: string) => db.select().from(agentOutbox).where(eq(agentOutbox.draftId, id));
const person = () => ({ id: holderId, roles: ['super_admin'], permissions: new Set<string>(['crm.leads.view_all']) });

async function digestOf(draftId: string): Promise<string> {
  const [row] = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
  return (row!.payload as { digest: string }).digest;
}

async function armAuto(categories: string[] = [...FOUR, 'calc_price']) {
  await db
    .update(agentAutoConfig)
    .set({ armedAt: new Date(T0.getTime() - 3_600_000), armedBy: holderId, holdSec: HOLD_MS / 1000, perDay: null, maxChars: 400, minConfidence: '0.80', categories, disarmedAt: null, disarmReason: null })
    .where(eq(agentAutoConfig.id, 1));
}

/** The whole linked chain the VED answered: a lead chat, its request, the AI's sent «yubordim», the answer. */
async function answeredChain(amount = '1234.56', opts: { owner?: string | null; fromOurWarehouse?: boolean } = {}) {
  const leadId = await freshLead(opts.owner === undefined ? holderId : opts.owner);
  const chat = await chatOn(leadId);
  const requestId = await request(leadId, 'rastamojka', chat);
  const ours = await submitted(chat, requestId, { fromOurWarehouse: opts.fromOurWarehouse });
  await answered(requestId, amount);
  return { chat, requestId, ours };
}

/** The VED answer's run, on the machine's clock; its card reached him then. */
async function priceDraft(chainOf: { chat: Chat; requestId: string }, steps = PRICED('1359'), seen: ModelRequest[] = []) {
  const job: AgentCalcAnswerJob = {
    managerUserId: holderId,
    peerId: String(chainOf.chat.peer),
    requestId: chainOf.requestId,
    sourceKey: `calc:${chainOf.requestId}:answer`,
  };
  const out = await handleCalcAnswer(job, { callModel: scripted(steps, seen), now: () => T0 });
  expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
  const draftId = (out as { draftId: string }).draftId;
  await shown(draftId, T0);
  return draftId;
}

beforeAll(async () => {
  rightsBefore = await db.select().from(agentActionRights).where(inArray(agentActionRights.action, RIGHTS_HERE));
  agentSnapshot = await readAgentConfig();
  autoSnapshot = await readAutoConfig();
  if (!agentSnapshot || !autoSnapshot) throw new Error('0138/0145 are not applied on this database');
  sendingBefore = (await getSetting('tg_sending_enabled')) === true;
  // DELIBERATE EDIT (stage 1a, his 11 a): talk goes at once by default now; this file's subject is a reply that waits
  // its card, so its talk waits the price's own hold (`agent_talk_hold_sec`, put back below — #183).
  talkHoldBefore = await getSetting('agent_talk_hold_sec');
  for (const key of SETTING_KEYS) settingsBefore.set(key, await rawSetting(key));
  const [caps] = await db.select({ dayCap: agentSendCaps.dayCap, hourCap: agentSendCaps.hourCap }).from(agentSendCaps).where(eq(agentSendCaps.id, 1));
  capsBefore = { dayCap: caps?.dayCap ?? null, hourCap: caps?.hourCap ?? null };
  await db.update(agentSendCaps).set({ dayCap: 200, hourCap: 100 }).where(eq(agentSendCaps.id, 1));
  holderId = await makeUser(`P6 pul egasi ${SUFFIX}`, 'super_admin', '01');
  colleagueId = await makeUser(`P6 pul hamkasb ${SUFFIX}`, 'sales_manager', '02');
  const [acc] = await db
    .insert(tgAccounts)
    .values({ managerUserId: holderId, tgPhone: `+99886${SUFFIX}01`, sessionEnc: 'v1.x.y.z', status: 'active', lastSeenAt: new Date(), workAccount: true })
    .returning({ id: tgAccounts.id });
  accountId = acc!.id;
  const [s] = await db.insert(leadStages).values({ name: `P6 pul ${SUFFIX}`, kind: 'open', sortOrder: 9_301 }).returning({ id: leadStages.id });
  stageId = s!.id;
  await db
    .update(agentConfig)
    .set({
      mode: 'shadow',
      ownerUserId: holderId,
      sessionExclusiveAt: new Date(),
      sessionExclusiveBy: holderId,
      startedAt: new Date(Date.now() - 30 * DAY),
      dailyDraftCap: 150,
      dailyTokenCap: 3_000_000,
      humanPauseMin: 120,
    })
    .where(eq(agentConfig.id, 1));
  await setSetting('tg_sending_enabled', true, holderId);
  await setSetting('agent_talk_hold_sec', HOLD_MS / 1000, holderId);
  await putSetting('quote_valid_days', 30);
});

beforeEach(async () => {
  queued.length = 0;
  await armAuto();
  await db.delete(agentActionRights).where(inArray(agentActionRights.action, RIGHTS_HERE));
  await markup('percent', '10', 'percent:10');
  await putSetting(AGENT_SEAT_KEY, null);
  await stampAgentPump(accountId, true);
});

afterAll(async () => {
  try {
    if (peers.length) {
      await db.delete(paymentClaims).where(inArray(paymentClaims.peerId, peers));
      await db.delete(agentConcessions).where(inArray(agentConcessions.peerId, peers));
      await db.delete(agentCases).where(inArray(agentCases.peerId, peers));
      await db.delete(agentCalcLinks).where(inArray(agentCalcLinks.peerId, peers));
      await db.delete(agentQuotes).where(inArray(agentQuotes.peerId, peers));
      await db.delete(agentOutbox).where(inArray(agentOutbox.peerId, peers));
      await db.delete(agentDrafts).where(inArray(agentDrafts.peerId, peers));
      await db.delete(agentRuns).where(inArray(agentRuns.peerId, peers));
      await db.delete(agentConversations).where(inArray(agentConversations.peerId, peers));
      await db.delete(tgMessages).where(inArray(tgMessages.peerId, peers));
    }
    await db.delete(notifications).where(and(inArray(notifications.userId, [holderId, colleagueId]), like(notifications.type, 'Agent%')));
    if (madeRequests.length) {
      await db.update(calcRequests).set({ supersedesRequestId: null }).where(inArray(calcRequests.id, madeRequests));
      await db.delete(calcRequests).where(inArray(calcRequests.id, madeRequests));
    }
    if (madeLeads.length) await db.delete(leads).where(inArray(leads.id, madeLeads));
    if (madeClients.length) {
      await db.delete(clientTransactions).where(inArray(clientTransactions.clientId, madeClients));
      await db.delete(deals).where(inArray(deals.clientId, madeClients));
      await db.delete(clients).where(inArray(clients.id, madeClients));
    }
    if (stageId) await db.delete(leadStages).where(eq(leadStages.id, stageId));
    await db.delete(tgAccountGuard).where(eq(tgAccountGuard.accountId, accountId));
    await db.delete(tgAccounts).where(eq(tgAccounts.id, accountId));
  } finally {
    await db.delete(agentActionRights).where(inArray(agentActionRights.action, RIGHTS_HERE));
    if (rightsBefore.length) await db.insert(agentActionRights).values(rightsBefore);
    await __restoreAgentConfig(agentSnapshot);
    await __restoreAutoConfig(autoSnapshot);
    await setSetting('tg_sending_enabled', sendingBefore, null);
    await setSetting('agent_talk_hold_sec', talkHoldBefore as number, null);
    for (const [key, value] of settingsBefore) await putSetting(key, value);
    await db.update(agentSendCaps).set(capsBefore).where(eq(agentSendCaps.id, 1));
    await db.update(users).set({ active: false }).where(inArray(users.id, [holderId, colleagueId]));
  }
});

/** A reply of ours that WENT: the draft's outbox row sent, and its Telegram copy in the chat. */
async function wentOut(draftId: string, at: Date): Promise<bigint> {
  const [o] = await outboxOf(draftId);
  expect(o, 'an outbox row after the ✅').toBeDefined();
  const tgId = next();
  await db.update(agentOutbox).set({ status: 'sent', sentAt: at, tgMessageId: tgId }).where(eq(agentOutbox.id, o!.id));
  await db.insert(tgMessages).values({ leadId: o!.leadId, clientId: o!.clientId, managerUserId: holderId, peerId: o!.peerId, tgMessageId: tgId, direction: 'out', body: o!.body, sentAt: at });
  return tgId;
}

/** The customer writes again — a line newer than everything in the chat. */
async function customerSays(chat: { peer: bigint; leadId?: string; clientId?: string }, body: string, at = new Date(T0.getTime() - 2 * 60_000)): Promise<bigint> {
  const id = next();
  await db.insert(tgMessages).values({ leadId: chat.leadId ?? null, clientId: chat.clientId ?? null, managerUserId: holderId, peerId: chat.peer, tgMessageId: id, direction: 'in', body, sentAt: at });
  return id;
}

/** The tools' own answers the model read back (never the model's own words), from the requests it was sent. */
function toolTextOf(seen: ModelRequest[]): string {
  const results = (seen.at(-1)?.messages ?? []).flatMap((m) =>
    Array.isArray(m.content) ? m.content.filter((b) => (b as { type?: string }).type === 'tool_result') : [],
  );
  return JSON.stringify(results);
}

async function right(action: RightKey, position: ActPosition) {
  await db
    .insert(agentActionRights)
    .values({ action, position, updatedBy: holderId })
    .onConflictDoUpdate({ target: agentActionRights.action, set: { position } });
}

const quotesOf = (peer: bigint) => db.select().from(agentQuotes).where(eq(agentQuotes.peerId, peer)).orderBy(agentQuotes.createdAt);
const concessionsOf = (peer: bigint) => db.select().from(agentConcessions).where(eq(agentConcessions.peerId, peer)).orderBy(agentConcessions.createdAt);
const casesOf = (peer: bigint) => db.select().from(agentCases).where(eq(agentCases.peerId, peer)).orderBy(agentCases.askedAt);
const caseCards = async (caseId: string) =>
  (await db.select().from(notifications).where(inArray(notifications.userId, [holderId, colleagueId]))).filter((n) => JSON.stringify(n.payload).includes(caseId));

/** A VED answer of `ved` $, told at `ved` + 100 with his markup, and heard by the customer. */
async function told(ved = '1000', price = '1100') {
  await markup('fixed', '100', 'fixed:100');
  await putSetting(AGENT_SEAT_KEY, holderId);
  const c = await answeredChain(ved);
  await deliver(await priceDraft(c, PRICED(price)));
  const [q] = await quotesOf(c.chat.peer);
  expect(q).toMatchObject({ kind: 'calc', status: 'told', toldUsd: `${price}.00` });
  return { ...c, quoteId: q!.id };
}

/** ✅, Telegram took it, and the after-sent job ran. */
async function deliver(draftId: string, at = new Date(T0.getTime() - 60_000)) {
  const [had] = await outboxOf(draftId);
  if (!had) { const res = await decideDraft(person(), draftId, 'send', { digest: await digestOf(draftId) }, { actorId: holderId }); expect(res, JSON.stringify(res)).toMatchObject({ ok: true }); }
  await wentOut(draftId, at);
  const [o] = await outboxOf(draftId);
  expect(await handleAfterSent({ outboxId: o!.id })).toMatchObject({ outcome: 'done' });
}

let clock = 0;
/** The customer's line and the run it starts; `#n` in a step's input is the line itself. */
async function says(chat: { peer: bigint; leadId?: string; clientId?: string }, body: string, steps: { name: string; input: Record<string, unknown> }[], seen: ModelRequest[] = []) {
  clock += 1_000;
  const at = new Date(T0.getTime() - 30_000 + clock);
  const anchor = await customerSays(chat, body, at);
  const n = await db.select({ id: tgMessages.id }).from(tgMessages).where(eq(tgMessages.peerId, chat.peer));
  const mine = steps.map((s) => ({ ...s, input: Object.fromEntries(Object.entries(s.input).map(([k, v]) => [k, v === '#n' ? `#${n.length}` : v])) }));
  const out = await handleInbound({ managerUserId: holderId, peerId: String(chat.peer), anchorTgMessageId: String(anchor), origin: 'live' }, { callModel: scripted(mine, seen), now: () => new Date(at.getTime() + 20_000) });
  return { out, draftId: (out as { draftId?: string }).draftId ?? null };
}
const CONCEDE = { name: 'concede', input: { ask_ref: '#n' } };
const ASKED_REPLY = () => compose(`So‘radim, javobini shu yerga yozaman, ${letters(++replySeq)}.`);

describe('the discount (P1)', () => {
  it('«Nazoratda» and a markup: half of it once, the second ask has had its answer, and no figure of ours is in what the model reads', async () => {
    await right('give_discount', 'nazoratda');
    const c = await told();
    const seen: ModelRequest[] = [];
    const first = await says(c.chat, 'Qimmat ekan, arzonroq qilib bering', [CONCEDE, compose(priceReply('1050'))], seen);
    expect(first.out, JSON.stringify(first.out)).toMatchObject({ outcome: 'draft' });
    const [g] = await concessionsOf(c.chat.peer);
    expect(g).toMatchObject({ via: 'markup', status: 'given', givenUsd: '50.00', newTotalUsd: '1050.00' });
    const read = toolTextOf(seen);
    expect(read).toContain('1050');
    // The floor (1000), the markup (100) and what was given up (50) stay ours.
    for (const ours of [/\b1000\b/, /\b100\b/, /\b50\b/, /ustama/i]) expect(read).not.toMatch(ours);
    expect((await verdictOf(first.draftId!))!.reasons ?? []).not.toContain('right_asks');
    await deliver(first.draftId!, new Date(T0.getTime() + 40_000));
    expect((await quotesOf(c.chat.peer)).filter((q) => q.status === 'told').map((q) => q.toldUsd)).toEqual(['1050.00']);

    const again: ModelRequest[] = [];
    await says(c.chat, 'Yana ozgina tushiring, chegirma bering', [CONCEDE, compose(priceReply('1050'))], again);
    expect(toolTextOf(again)).not.toMatch(/102[0-9]/);
    expect(await concessionsOf(c.chat.peer)).toHaveLength(1);
    expect(await casesOf(c.chat.peer)).toHaveLength(0);
  });

  it('as it ships («So‘rab»): a card with 3 % and 5 %, one case for two asks; the press writes to the customer and never under the VED’s price', async () => {
    const c = await told();
    const { out } = await says(c.chat, 'Chegirma bormi?', [CONCEDE, ASKED_REPLY()]);
    expect(out, JSON.stringify(out)).not.toMatchObject({ outcome: 'failed' });
    const [g] = await concessionsOf(c.chat.peer);
    expect(g).toMatchObject({ via: 'card', status: 'asked', offeredPcts: '3,5' });
    const [q] = await casesOf(c.chat.peer);
    expect(q).toMatchObject({ kind: 'question', status: 'open' });
    const [card] = await caseCards(q!.id);

    expect(JSON.stringify(card?.payload)).toMatch(/1\s?100 \$/);
    expect(JSON.stringify(card?.payload)).not.toMatch(/\b1000\b/);
    await says(c.chat, 'Chegirma qilasizmi?', [CONCEDE, ASKED_REPLY()]);
    expect(await concessionsOf(c.chat.peer)).toHaveLength(1);

    const pressed = await givePercent(holderId, q!.id, 1, new Date(T0.getTime() + 60_000));
    expect(pressed.toast, JSON.stringify(pressed)).toContain('1 045 $');
    const [after] = await concessionsOf(c.chat.peer);
    expect(after).toMatchObject({ status: 'given', newTotalUsd: '1045.00', decidedBy: holderId });
    expect((await draftOf(after!.draftId!)).proposedBody).toMatch(/1\s?045/);
    // The other copy of the card, or a second tap.
    expect((await givePercent(holderId, q!.id, 0)).toast).toMatch(/yopilgan|allaqachon/);
  });

  it('«Yo‘q» stands: the customer who asks again is not carded a second time', async () => {
    const c = await told();
    await says(c.chat, 'Chegirma bormi?', [CONCEDE, ASKED_REPLY()]);
    const [q] = await casesOf(c.chat.peer);
    expect(await refuseDiscount(holderId, q!.id, new Date(T0.getTime() + 60_000))).toMatchObject({ closeButtons: true });
    const seen: ModelRequest[] = [];
    await says(c.chat, 'Baribir chegirma qiling', [CONCEDE, compose('Aytilgan narx kuchda.')], seen);
    expect(toolTextOf(seen)).toContain(CONCEDE_WORDS.decided.slice(0, 30));
    expect(await concessionsOf(c.chat.peer)).toHaveLength(1);
  });

  /** The customer asked, the card is out: its case. */
  async function carded(c: Awaited<ReturnType<typeof told>>) {
    await says(c.chat, 'Chegirma bormi?', [CONCEDE, ASKED_REPLY()]);
    return (await casesOf(c.chat.peer))[0]!.id;
  }
  const PRESSED = () => new Date(T0.getTime() + 60_000);

  it('a percent whose message never went is no concession: he may ask again, and a person decides again', async () => {
    const c = await told();
    const caseId = await carded(c);
    expect((await givePercent(holderId, caseId, 0, PRESSED())).toast).toMatch(/^✅/);
    const [g] = await concessionsOf(c.chat.peer);
    await db.update(agentOutbox).set({ status: 'cancelled' }).where(eq(agentOutbox.draftId, g!.draftId!));
    await right('give_discount', 'ozi');
    clock += 90_000;
    await says(c.chat, 'Chegirma qilasizmi?', [CONCEDE, ASKED_REPLY()]);
    // The markup would have paid for it; a deal a person has decided once stays a person's.
    expect((await concessionsOf(c.chat.peer)).map((r) => [r.via, r.status])).toEqual([['card', 'expired'], ['card', 'asked']]);
  });

  it('a person answered in his own words: the next ask is a person’s too, though the markup could give now', async () => {
    const c = await told();
    const caseId = await carded(c);
    await db.update(agentCases).set({ status: 'closed', closedAt: T0 }).where(eq(agentCases.id, caseId));
    await right('give_discount', 'ozi');
    await says(c.chat, 'Baribir chegirma qiling', [CONCEDE, ASKED_REPLY()]);
    expect((await concessionsOf(c.chat.peer)).map((g) => [g.via, g.status])).toEqual([['card', 'expired'], ['card', 'asked']]);
  });

  it('a press that died before its message: the card’s buttons still work', async () => {
    const c = await told();
    const caseId = await carded(c);
    await db.update(agentConcessions).set({ status: 'given', givenPct: '3', givenUsd: '33', newTotalUsd: '1067', decidedBy: holderId, decidedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(agentConcessions.caseId, caseId));
    expect((await givePercent(holderId, caseId, 1, PRESSED())).toast).toContain('1 045 $');
  });

  it('a percent under the VED’s price is not for a speaker who may not approve one; a smaller percent above it is', async () => {
    const c = await told('2200', '2300');
    const caseId = await carded(c);
    const roleOf = async (code: string) => (await db.query.roles.findFirst({ where: eq(roles.code, code) }))!.id;
    const as = async (code: string) => db.update(userRoles).set({ roleId: await roleOf(code) }).where(eq(userRoles.userId, holderId));
    await as('sales_manager');
    try {
      // 5 % of $2 300 is $2 185, under $2 200; 3 % is $2 231.
      expect((await givePercent(holderId, caseId, 1, PRESSED())).toast).toContain('ruxsatingiz yetmaydi');
      expect((await concessionsOf(c.chat.peer))[0]).toMatchObject({ status: 'asked', draftId: null });
      expect((await givePercent(holderId, caseId, 0, PRESSED())).toast).toContain('2 231 $');
    } finally {
      await as('super_admin');
    }
  });

  it('the price repeated keeps the card alive; another price told since kills it', async () => {
    const c = await told();
    const caseId = await carded(c);
    const [q] = await quotesOf(c.chat.peer);
    const copy = async (toldUsd: string, sec: number) => {
      const at = new Date(T0.getTime() + sec * 1_000);
      await db.update(agentQuotes).set({ status: 'superseded' }).where(and(eq(agentQuotes.peerId, c.chat.peer), eq(agentQuotes.status, 'told')));
      await db.insert(agentQuotes).values({ ...q!, id: undefined, outboxId: null, draftId: null, toldUsd, toldAt: at, createdAt: at });
    };
    await copy('1150', 40);
    expect((await givePercent(holderId, caseId, 1, PRESSED())).toast).toContain('eskirgan');
    await copy('1100', 45);
    expect((await givePercent(holderId, caseId, 1, PRESSED())).toast).toContain('1 045 $');
  });

  it('a line that asks for nothing cheaper opens no discount by itself, whatever the model says', async () => {
    await right('give_discount', 'ozi');
    const c = await told();
    await says(c.chat, 'Rahmat, narxni ko‘rdim', [CONCEDE, ASKED_REPLY()]);
    expect((await concessionsOf(c.chat.peer)).map((g) => g.via)).toEqual(['card']);
  });

  it('the case not closed after a percent: he is told the message waits for his ✅, and the discount stands', async () => {
    const c = await told();
    const caseId = await carded(c);
    routes.fail = true;
    try {
      const out = await givePercent(holderId, caseId, 0, PRESSED());
      expect(out.reply).toContain('hali yuborilmadi');
    } finally {
      routes.fail = false;
    }
    const [g] = await concessionsOf(c.chat.peer);
    expect(g).toMatchObject({ status: 'given' });
    expect((await givePercent(holderId, caseId, 1, PRESSED())).toast).toMatch(/allaqachon|yopilgan/);
    expect(await concessionsOf(c.chat.peer)).toHaveLength(1);
  });

  it('«Nazoratda» with no markup: a card, never the VED’s own figure cut', async () => {
    await right('give_discount', 'ozi');
    const c = await told();
    await markup('none', '', 'none');
    await says(c.chat, 'Chegirma bering', [CONCEDE, ASKED_REPLY()]);
    expect((await concessionsOf(c.chat.peer)).map((g) => g.via)).toEqual(['card']);
  });

  it('the VED’s own discount is on the calculation: the machine gives nothing on top', async () => {
    await right('give_discount', 'ozi');
    const c = await told();
    // The same calculation, sealed at the same total with the VED's own discount in it.
    const [v] = await db
      .insert(calcVersions)
      .values({ requestId: c.requestId, versionNo: 1, sealedAt: new Date(), sealedBy: holderId, validUntil: new Date(Date.now() + 10 * 86_400_000), section: 'rastamojka', totalUsd: '1000', customsUsd: '1000', freightUsd: '0', extrasUsd: '0', discountUsd: '10' })
      .returning({ id: calcVersions.id });
    expect(v).toBeDefined();
    await db.update(calcRequests).set({ completedVia: 'sealed', currentVersionNo: 1 }).where(eq(calcRequests.id, c.requestId));
    await says(c.chat, 'Chegirma bering', [CONCEDE, ASKED_REPLY()]);
    expect((await concessionsOf(c.chat.peer)).map((g) => g.via)).toEqual(['card']);
  });

  it('a line that is not the customer’s, and a chat with no price told: nothing is opened', async () => {
    const c = await told();
    const seen: ModelRequest[] = [];
    await says(c.chat, 'Yukim qachon yetib keladi?', [{ name: 'concede', input: { ask_ref: '#2' } }, compose('Arzimaydi.')], seen);
    expect(toolTextOf(seen)).toContain('#n');
    const fresh = await chatOn(await freshLead());
    await says(fresh, 'Chegirma bormi?', [CONCEDE, compose('Avval yukni hisoblaymiz.')], seen);
    expect(toolTextOf(seen)).toContain('aytilgan narx yo');
    expect([...(await concessionsOf(c.chat.peer)), ...(await concessionsOf(fresh.peer))]).toHaveLength(0);
  });
});

/** A proven chat of a client in the book, owing `owes` $. */
async function clientChat(owes: number | null, opts: { seller?: string | null } = {}) {
  const [cl] = await db
    .insert(clients)
    .values({ clientCode: `PM${SUFFIX}${madeClients.length + 1}`, name: `P6 pul mijoz ${letters(madeClients.length + 1)}`, phones: [`+99887${SUFFIX}${String(madeClients.length + 1).padStart(1, '0')}`], salesManagerId: opts.seller === undefined ? holderId : opts.seller })
    .returning({ id: clients.id, code: clients.clientCode });
  madeClients.push(cl!.id);
  if (owes !== null) {
    await db.insert(clientTransactions).values({ clientId: cl!.id, type: 'charge', amount: String(owes), currency: 'USD', rateToUsd: '1', amountUsd: String(owes), txDate: '2026-01-05', createdBy: holderId } as typeof clientTransactions.$inferInsert);
  }
  const peer = next();
  peers.push(peer);
  await db.insert(tgMessages).values({ clientId: cl!.id, managerUserId: holderId, peerId: peer, tgMessageId: next(), direction: 'in', body: 'Assalomu alaykum', sentAt: new Date(T0.getTime() - 3_600_000) });
  return { peer, clientId: cl!.id, code: cl!.code };
}
const BALANCE = (code: string, sum: string) => [{ name: 'own_balance', input: {} }, compose(`${code}: qarzingiz ${sum} $.`)];

describe('the balance (P2)', () => {
  it('asked, proven, his own, «Nazoratda»: the reply waits for nobody', async () => {
    await right('tell_balance', 'nazoratda');
    const c = await clientChat(250);
    const { draftId, out } = await says(c, 'Qarzim qancha?', BALANCE(c.code, '250'));
    expect(draftId, JSON.stringify(out)).not.toBeNull();
    expect((await verdictOf(draftId!))!, JSON.stringify((await verdictOf(draftId!))!.reasons)).toMatchObject({ state: 'waiting' });
    // The debt changed while the card waited its two minutes: the old figure stays with a person.
    await db.insert(clientTransactions).values({ clientId: c.clientId, type: 'payment', amount: '100', currency: 'USD', rateToUsd: '1', amountUsd: '100', txDate: '2026-01-06', createdBy: holderId } as typeof clientTransactions.$inferInsert);
    await shown(draftId!, T0);
    await pressDueAutos(new Date(T0.getTime() + 10 * 60_000));
    expect(await outboxOf(draftId!)).toHaveLength(0);
  });

  it.each([
    ['as it ships («So‘rab»)', 'sorab', 'Qarzim qancha?', 'own', 'right_asks'],
    ['nobody asked for it', 'ozi', 'Yukim qachon keladi?', 'own', 'money'],
    ['a colleague’s customer', 'ozi', 'Qarzim qancha?', 'colleague', 'money'],
  ] as const)('%s: a person sends it', async (_n, position, body, whose, reason) => {
    await right('tell_balance', position);
    await putSetting(AGENT_SEAT_KEY, null);
    const c = await clientChat(250, { seller: whose === 'own' ? holderId : colleagueId });
    const { draftId } = await says(c, body, BALANCE(c.code, '250'));
    expect(draftId).not.toBeNull();
    const v = (await verdictOf(draftId!))!;
    expect(v.state).not.toBe('waiting');
    expect(v.reasons).toContain(reason);
  });
});

describe('«qarzga» (P5)', () => {
  it('a question to the person of «Qarzga so‘raydi», the client’s money page on it, and no promise written', async () => {
    const c = await clientChat(250);
    await says(c, 'Yukni qarzga bersangiz bo‘ladimi?', [{ name: 'debt_request', input: { ask_ref: '#n' } }, ASKED_REPLY()]);
    const [q] = await casesOf(c.peer);
    // Shipped as «pair»: the head's, whatever its topic; the question's own words say what it is.
    expect(q).toMatchObject({ kind: 'question', clientId: c.clientId });
    expect(JSON.stringify((await caseCards(q!.id)).map((n) => n.payload))).toContain(`/finance/${c.clientId}`);
    const promises = await db.execute(sql`SELECT count(*)::int AS n FROM tasks WHERE origin = 'promise' AND entity_id = ${c.clientId}::uuid`);
    expect((promises as unknown as { n: number }[])[0]!.n).toBe(0);
  });
});

describe('«to‘ladim» and the cheque (P4)', () => {
  const actorOf = (id: string, permissions: string[]) => ({ id, warehouseScoped: false, warehouseIds: [] as string[], roles: [] as string[], permissions: new Set(permissions) });
  const pictures: { id: string; key: string }[] = [];

  /** The customer's newest line carries a picture with these bytes. */
  async function picture(chat: { peer: bigint; clientId: string }, bytes: string, body: string, at: Date) {
    const id = await customerSays(chat, body, at);
    const [m] = await db.select({ id: tgMessages.id }).from(tgMessages).where(and(eq(tgMessages.peerId, chat.peer), eq(tgMessages.tgMessageId, id)));
    await db.update(tgMessages).set({ hasMedia: true }).where(eq(tgMessages.id, m!.id));
    const key = `test/agent-money/${SUFFIX}/${pictures.length + 1}.jpg`;
    await getStorage().put(key, Buffer.from(bytes), 'image/jpeg');
    const [a] = await db
      .insert(attachments)
      .values({ entityType: 'tg_message', entityId: m!.id, kind: 'photo', storageKey: key, fileName: 'chek.jpg', contentType: 'image/jpeg', sizeBytes: bytes.length, uploadedBy: holderId })
      .returning({ id: attachments.id });
    pictures.push({ id: a!.id, key });
    return a!.id;
  }
  async function paid(clientId: string, amount = '100') {
    const [t] = await db
      .insert(clientTransactions)
      .values({ clientId, type: 'payment', amount, currency: 'USD', rateToUsd: '1', amountUsd: amount, txDate: tashkentDay(), createdBy: holderId })
      .returning({ id: clientTransactions.id });
    return t!.id;
  }
  const claimsOf = (clientId: string) => db.select().from(paymentClaims).where(eq(paymentClaims.clientId, clientId)).orderBy(paymentClaims.createdAt);
  const CLAIM = { name: 'payment_claim', input: { claim_ref: '#n' } };

  afterAll(async () => {
    if (!pictures.length) return;
    const ids = pictures.map((p) => p.id);
    await db.update(paymentClaims).set({ attachmentId: null }).where(inArray(paymentClaims.attachmentId, ids));
    await db.delete(attachments).where(inArray(attachments.id, ids));
    for (const p of pictures) await getStorage().delete(p.key);
  });

  it('a said payment is a claim and one card, never money; the same cheque twice is one claim, and a rejected one is not asked again', async () => {
    const c = await clientChat(250);
    const file = await picture(c, `chek-${SUFFIX}-1`, '', new Date(T0.getTime() - 31_000));
    await says(c, 'Pulni to‘ladim, 100$', [{ name: 'payment_claim', input: { claim_ref: '#n', photo_ref: '#2' } }, ASKED_REPLY()]);
    const [claim] = await claimsOf(c.clientId);
    expect(claim).toMatchObject({ status: 'open', saidAmount: '100$', attachmentId: file, transactionId: null });
    expect(claim!.imageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await db.select().from(clientTransactions).where(and(eq(clientTransactions.clientId, c.clientId), eq(clientTransactions.type, 'payment')))).toHaveLength(0);
    // As the routing ships every question is stored under «supervisor»: the card must know a claim by its question.
    expect(JSON.stringify((await caseCards(claim!.caseId!)).map((n) => n.payload))).toContain('/finance/reestr');

    await picture(c, `chek-${SUFFIX}-1`, '', new Date(T0.getTime() - 20_000));
    await says(c, 'Chekni yana tashladim, to‘ladim', [{ name: 'payment_claim', input: { claim_ref: '#n', photo_ref: '#4' } }, ASKED_REPLY()]);
    expect(await claimsOf(c.clientId)).toHaveLength(1);
    expect((await casesOf(c.peer)).filter((q) => q.kind === 'question')).toHaveLength(1);

    expect(await rejectClaim(claim!.id, '   ', holderId, T0)).toEqual({ ok: false, code: 'reason_required' });
    expect(await rejectClaim(claim!.id, 'Bankda ko‘rinmadi', holderId, T0)).toEqual({ ok: true, told: true });
    expect(await rejectClaim(claim!.id, 'yana', holderId, T0)).toEqual({ ok: false, code: 'already_decided' });
    await picture(c, `chek-${SUFFIX}-1`, '', new Date(T0.getTime() - 10_000));
    await says(c, 'Mana chek, to‘ladim', [{ name: 'payment_claim', input: { claim_ref: '#n', photo_ref: '#6' } }, ASKED_REPLY()]);
    expect(await claimsOf(c.clientId)).toHaveLength(1);
    expect((await casesOf(c.peer)).filter((q) => q.kind === 'question' && q.status === 'open')).toHaveLength(0);
  });

  it('«Topildi» points at a payment already entered: another client’s, a voided or a taken one is refused; its void re-opens the claim', async () => {
    const a = await clientChat(250);
    const b = await clientChat(90);
    for (const c of [a, b]) await says(c, 'Pulni to‘ladim', [CLAIM, ASKED_REPLY()]);
    const [ca] = await claimsOf(a.clientId);
    const [cb] = await claimsOf(b.clientId);
    const pay = await paid(a.clientId);
    expect((await openClaims())!.rows.find((r) => r.id === ca!.id)!.payments.map((p) => p.id)).toEqual([pay]);
    expect(await matchClaim(cb!.id, pay, holderId, T0)).toEqual({ ok: false, code: 'payment_gone' });
    expect(await matchClaim(ca!.id, pay, holderId, T0)).toEqual({ ok: true, told: true });
    expect((await openClaims())!.rows.map((r) => r.id)).not.toContain(ca!.id);

    // A second claim of the same client may not lean on the same payment.
    await db.update(agentCases).set({ status: 'cancelled' }).where(and(eq(agentCases.peerId, a.peer), eq(agentCases.status, 'open')));
    const [second] = await db
      .insert(paymentClaims)
      .values({ clientId: a.clientId, managerUserId: holderId, peerId: a.peer, tgMessageId: next(), saidText: 'yana to‘ladim' })
      .returning({ id: paymentClaims.id });
    expect(await matchClaim(second!.id, pay, holderId, T0)).toEqual({ ok: false, code: 'payment_taken' });

    await voidTransaction(pay, 'xato kiritilgan', { actorId: holderId }, { mayMoveTill: true });
    expect((await claimsOf(a.clientId))[0]).toMatchObject({ id: ca!.id, status: 'open', transactionId: null });
    expect(await matchClaim(ca!.id, pay, holderId, T0)).toEqual({ ok: false, code: 'payment_gone' });
  });

  it('«to‘lovingiz tushdi» is said only while his NEWEST claim is the one found', async () => {
    const c = await clientChat(250);
    await says(c, 'Pulni to‘ladim', [CLAIM, ASKED_REPLY()]);
    const [claim] = await claimsOf(c.clientId);
    expect(await matchClaim(claim!.id, await paid(c.clientId), holderId, T0)).toMatchObject({ ok: true });
    const FOUND = () => [compose(`To‘lovingiz tushdi, rahmat, ${letters(++replySeq)}.`)];
    const one = await says(c, 'Pulim tushdimi?', FOUND());
    expect((await verdictOf(one.draftId!))!.reasons ?? []).not.toContain('payment_unbacked');
    await db.insert(paymentClaims).values({ clientId: c.clientId, managerUserId: holderId, peerId: c.peer, tgMessageId: next(), saidText: 'yana to‘ladim' });
    const two = await says(c, 'Ikkinchisi ham tushdimi?', FOUND());
    expect((await verdictOf(two.draftId!))!.reasons).toContain('payment_unbacked');
  });

  it('an unproven chat makes no claim under anybody’s name — the question alone goes to a person', async () => {
    const c = await told();
    const before = (await db.select({ id: paymentClaims.id }).from(paymentClaims)).length;
    await says(c.chat, 'Pulni to‘ladim', [CLAIM, ASKED_REPLY()]);
    expect((await db.select({ id: paymentClaims.id }).from(paymentClaims)).length).toBe(before);
    expect((await casesOf(c.chat.peer)).filter((q) => q.kind === 'question')).toHaveLength(1);
  });

  it('the cheque opens for whoever settles payments, and no other picture of that chat does', async () => {
    const c = await clientChat(250);
    const cheque = await picture(c, `chek-${SUFFIX}-door`, '', new Date(T0.getTime() - 31_000));
    const other = await picture(c, `boshqa-${SUFFIX}`, 'Mana tovar', new Date(T0.getTime() - 40_000));
    const rowOf = async (id: string) => (await db.select().from(attachments).where(eq(attachments.id, id)))[0]!;
    const accountant = actorOf(colleagueId, ['finance.view', 'finance.manage']);
    expect((await decideAttachmentRead(accountant, await rowOf(cheque))).allow).toBe(false);
    await says(c, 'Pulni to‘ladim', [{ name: 'payment_claim', input: { claim_ref: '#n', photo_ref: '#3' } }, ASKED_REPLY()]);
    expect((await claimsOf(c.clientId))[0]!.attachmentId).toBe(cheque);
    expect(await decideAttachmentRead(accountant, await rowOf(cheque))).toMatchObject({ allow: true, rule: 'tg-payment-claim' });
    expect((await decideAttachmentRead(accountant, await rowOf(other))).allow).toBe(false);
    // The VED holds finance.manage and sees no kassa; a seller reads his own clients' ledgers only.
    expect((await decideAttachmentRead(actorOf(colleagueId, ['finance.view']), await rowOf(cheque))).allow).toBe(false);
  });
});
