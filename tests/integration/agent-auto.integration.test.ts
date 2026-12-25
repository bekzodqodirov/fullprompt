import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { and, eq, inArray, like, notInArray, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { dropDrainKicksSince } from './drain-kicks';
import type { CallModel, ModelRequest, ModelResponse } from '@/modules/platform/ai/model';
import { db } from '@/modules/platform/db/client';
import {
  agentAutoChats,
  agentAutoConfig,
  agentAutoVerdicts,
  agentConfig,
  agentConversations,
  agentDesignations,
  agentDrafts,
  agentOutbox,
  agentRuns,
  agentSendCaps,
  auditLog,
  calcFreightTariffs,
  clients,
  leadSources,
  leadStages,
  leads,
  notifications,
  roles,
  settings,
  telegramLinks,
  tgAccountGuard,
  tgAccounts,
  tgMessages,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { __resetTelegramPause, sendPendingTelegram } from '@/modules/platform/notifications/service';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import { __setTelegramTransport } from '@/modules/platform/telegram/send';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { AUTO_BAD_DISARMED_TOAST, AUTO_BAD_TOAST, AUTO_BAD_WHY, AUTO_STOPPED_TOAST, TARIFF_CONFIRM_WORDS, agentCommand, agentPress, autoStatusLine } from '@/modules/wms/agent/bot-door';
import {
  AUTO_RECLAIM_MS,
  autoFeedback,
  autoPlanFor,
  autoStepDownOnBlock,
  recordAutoVerdictInTx,
  stopAutoForEdit,
  pressDueAutos,
  readAutoConfig,
  setAutoArmed,
  setAutoCategories,
  setAutoPerDay,
  stopAuto,
  __restoreAutoConfig,
  AutoConfigError,
  type AutoConfig,
} from '@/modules/wms/agent/auto-send';
import {
  forceAgentOff,
  readAgentConfig,
  setAgentMode,
  __forgetAgentAutoReady,
  __forgetAgentFullP1Ready,
  __pretendAgentAutoBehind,
  __pretendAgentFullP1Behind,
  __restoreAgentConfig,
  type AgentConfig,
} from '@/modules/wms/agent/config';
import { truckEstimate } from '@/modules/wms/agent/estimate';
import { decideDraft, submitOwnText } from '@/modules/wms/agent/decide';
import { agentSweep } from '@/modules/wms/agent/jobs';
import { agentRowById, applyAgentOutcome, sendFactsFor } from '@/modules/wms/agent/outbox-store';
import { agentSendVerdict } from '@/modules/wms/agent/send-step';
import { purgeAgentChat } from '@/modules/wms/agent/purge';
import { handleInbound } from '@/modules/wms/agent/run';
import { JOB_AGENT_AFTER_SENT } from '@/modules/wms/agent/queues';
import { agentToday, autoPanel, webDrafts, webStats } from '@/modules/wms/agent/web-page';
import { stampAgentPump } from '@/modules/wms/crm/account-guard';
import { setWorkAccount } from '@/modules/wms/crm/telegram-accounts';
import { CANCELLED_BY_HOLDER } from '@/modules/wms/agent/web-thread';
import { DEFAULT_SEND_CAPS, __restoreSendCaps, readSendCaps, type SendCaps } from '@/modules/wms/agent/send-caps';
import {
  TariffConfirmError,
  confirmTariff,
  currentTariffFingerprint,
  nextTariffPrevouch,
  tariffChangedAt,
  tariffFingerprintFor,
  tariffExpiryNotice,
  tariffNoticeFrom,
  tariffNoticeOn,
  tariffUnconfirmed,
} from '@/modules/wms/agent/tariff-watch';
import { saveTariffList, tariffLists } from '@/modules/wms/calc/tariff-list';
import { tariffFor } from '@/modules/wms/calc/tariff-read';
import { SITE_TARIFF } from '@/modules/wms/agent/site-estimate';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { EXCLUSION_SENTENCE } from '@/modules/wms/agent/policy';
import { SEED_FACTS } from '@/modules/wms/agent/seed-kb';
import { inItsHour } from '../fixtures/story-clock';

/**
 * A seam in the press (fix pass A): `sendWindowFor` is asked by the gate's facts AND by `decideDraft` before its
 * approval transaction — a hook armed here runs on the call it names, so «a stop that lands while the machine's
 * ✅ is in flight» is a deterministic interleaving, not a race. Untouched (a passthrough) when no hook is armed.
 */
const seam = vi.hoisted(() => ({ hook: null as null | { skip: number; run: () => Promise<void> } }));
vi.mock('@/modules/wms/agent/send-window', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/modules/wms/agent/send-window')>();
  return {
    ...real,
    sendWindowFor: async (...args: Parameters<typeof real.sendWindowFor>) => {
      const h = seam.hook;
      if (h) {
        if (h.skip > 0) h.skip -= 1;
        else {
          seam.hook = null;
          await h.run();
        }
      }
      return real.sendWindowFor(...args);
    },
  };
});

/**
 * «O'zi yuborish» against a real database (docs/AI-SOTUVCHI.md §18.3, his
 * answer of 2026-11-11): the plan the inbound run writes beside its draft, the
 * machine press in the sweep through the same ✅, a person's own decision
 * stopping it, ⏸, the gate's live refusals, the disarms inside «off», the
 * three step-downs and a server one migration behind.
 *
 * The CLOCK: the gate refuses the night, and this suite runs at any hour. So
 * the machine's side runs on `T0` — a daytime instant at least twenty minutes in
 * the PAST (the run's `now`, the sweep's `now`, every message's time) — while
 * a person's presses happen at the real now, AFTER it, as they do in life.
 *
 * agent_config and agent_auto_config are singleton CONFIGURATION rows on the
 * one database every file shares (#183): snapshotted in beforeAll and put back
 * in afterAll. The fixture users are deactivated, never deleted (the audit FK).
 *
 * THE TALK HOLD: this file's subject is the countdown — a card, its ⏸, the press a hold after the card reached him —
 * and its drafts are ordinary talk. Since stage 1a talk goes at once by default (`agent_talk_hold_sec` 0, his 11 a);
 * here it waits the same `HOLD_MS` a price does (the setting his ⭐ b of question 82 would have shipped), snapshotted
 * and put back like the rows above. Talk at once — no card, the run's own press — is agent-toliq-1a.integration's.
 */

const SUFFIX = String(Date.now()).slice(-6);
const PEER = BigInt(`78${SUFFIX}`);
const PEER2 = BigInt(`79${SUFFIX}`);
const OTHERS = [1n, 2n, 3n, 4n].map((n) => BigInt(`76${SUFFIX}`) + n);
let ownerId = '';
let otherId = '';
let accountId = '';
let clientId = '';
let client2Id = '';
/** A lead the client-finding agent found (source `agent`) — its chat is a prospect the layer never answers. */
let prospectLeadId = '';
let agentSnapshot: AgentConfig | null = null;
let autoSnapshot: AutoConfig | null = null;
let sendingBefore = false;
let talkHoldBefore: unknown = 0;
let msgSeq = 5000n;

/** A daytime Tashkent instant at least twenty minutes before now (see the clock above). */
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
const DUE = new Date(T0.getTime() + HOLD_MS + 1_000);

async function makeUser(name: string, role: string, tail: string): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99893${SUFFIX}${tail}`, fullName: name, passwordHash: 'x' })
    .returning({ id: users.id });
  const r = await db.query.roles.findFirst({ where: eq(roles.code, role) });
  await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
  return u!.id;
}

/** A customer's line, a minute before `at` on the machine's clock — the run that reads it is never late. */
async function inbound(body: string, peer = PEER, at: Date = T0): Promise<bigint> {
  msgSeq += 1n;
  await db.insert(tgMessages).values({
    clientId: peer === PEER2 ? client2Id : clientId,
    managerUserId: ownerId,
    peerId: peer,
    tgMessageId: msgSeq,
    direction: 'in',
    body,
    sentAt: new Date(at.getTime() - 60_000),
  });
  return msgSeq;
}

const job = (anchor: bigint, peer = PEER) => ({
  managerUserId: ownerId,
  peerId: String(peer),
  anchorTgMessageId: String(anchor),
  origin: 'live' as const,
});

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

/** A plain answer the gate admits: no figure, one question, a kind he chose. */
const REPLY = `Ha, Xitoydan olib kelamiz. Qanday yuk ${SUFFIX.split('').map((d) => 'abcdefghij'[Number(d)]).join('')}?`;

function compose(text = REPLY, extra: Record<string, unknown> = {}) {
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

const actorOf = (id: string) => ({ id, roles: ['super_admin'], permissions: new Set<string>(['crm.leads.view_all']) });
/** The same person without the super_admin role — a colleague the settings doors refuse. */
const plainActor = (id: string) => ({ id, roles: ['sales_manager'], permissions: new Set<string>(['crm.leads.view_all']) });

const QUESTIONS = [
  'Salom, Xitoydan yuk olib kelasizlarmi?',
  'Assalomu alaykum, Guanchjoudan ham olasizmi?',
  'Yiwudan ham yuk tashiysizmi?',
  'Qaysi shaharlardan yuk olasizlar?',
];

const CARD_CHAT = 7_700_000_000 + Number(SUFFIX);
let cardMessageSeq = 900;

/**
 * His Telegram shows this draft's card since `at` — what the staff drain writes on the card's row when it sends it
 * (`sent_at`, `tg` and `shown`), and a successful edit when the row is re-pointed at a newer draft (fix pass A, C4):
 * the machine presses only a card that reached him, `hold` after it did. `sent_at` is when the copy rang — an edit
 * after it rings nothing (the final check: a countdown never rides an old copy).
 */
async function shownAt(draftId: string, at: Date) {
  cardMessageSeq += 1;
  const merge = { tg: { chatId: CARD_CHAT, messageId: cardMessageSeq }, shown: { draftId, at: at.toISOString() } };
  await db
    .update(notifications)
    .set({ status: 'sent', sentAt: at, payload: sql`${notifications.payload} || ${JSON.stringify(merge)}::jsonb` })
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
}

/**
 * One inbound line and the run that drafts it, on the machine's clock. Its card reached him the moment it was
 * written (`shown`, default the run's own `now`) — `null`: it never did (the drain paused, an edit that failed).
 */
async function drafted(
  opts: { peer?: bigint; steps?: { name: string; input: Record<string, unknown> }[]; now?: Date; shown?: Date | null } = {},
) {
  const peer = opts.peer ?? PEER;
  const now = opts.now ?? T0;
  // A different question each time: the same line again is the run's own «repeat» refusal.
  const anchor = await inbound(QUESTIONS[Number(msgSeq % BigInt(QUESTIONS.length))]!, peer, now);
  const out = await handleInbound(job(anchor, peer), { callModel: scripted(opts.steps ?? [compose()]), now: () => now });
  expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
  const draftId = (out as { draftId: string }).draftId;
  if (opts.shown !== null) await shownAt(draftId, opts.shown ?? now);
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
  return d!;
}

async function verdictOf(draftId: string) {
  const [v] = await db.select().from(agentAutoVerdicts).where(eq(agentAutoVerdicts.draftId, draftId));
  return v ?? null;
}

async function cardDigestOf(draftId: string): Promise<string> {
  const [row] = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
  return (row!.payload as { digest: string }).digest;
}

const ALL_PEERS = [PEER, PEER2, ...OTHERS];

async function clearChats() {
  // Each `sent` outcome queues the after-sent job on pg-boss's REAL table, named by its row (settle-hooks
  // `onAgentReplySent`): it goes with the rows it names — left behind, the browser suite's worker runs it on a row that
  // no longer exists (#154; fix pass 3). By the row each job names, before the rows go.
  await db
    .execute(
      sql`DELETE FROM pgboss.job WHERE name = ${JOB_AGENT_AFTER_SENT}
            AND data->>'outboxId' IN (SELECT id::text FROM agent_outbox WHERE peer_id IN (${sql.join(ALL_PEERS.map((p) => sql`${String(p)}::bigint`), sql`, `)}))`,
    )
    .catch(() => undefined);
  await db.delete(agentOutbox).where(inArray(agentOutbox.peerId, ALL_PEERS));
  // The verdicts follow their drafts (ON DELETE CASCADE).
  await db.delete(agentDrafts).where(inArray(agentDrafts.peerId, ALL_PEERS));
  await db.delete(agentRuns).where(inArray(agentRuns.peerId, ALL_PEERS));
  await db.delete(agentConversations).where(inArray(agentConversations.peerId, ALL_PEERS));
  await db.delete(agentAutoChats).where(eq(agentAutoChats.managerUserId, ownerId));
  await db.delete(tgMessages).where(inArray(tgMessages.peerId, ALL_PEERS));
  await db.delete(notifications).where(and(eq(notifications.userId, ownerId), like(notifications.type, 'Agent%')));
}

/** The layer as each test starts: armed by the holder, the design's numbers, all four kinds. */
async function armFresh() {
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
}

async function agentOn() {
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
}

beforeAll(async () => {
  agentSnapshot = await readAgentConfig();
  autoSnapshot = await readAutoConfig();
  sendingBefore = (await getSetting('tg_sending_enabled')) === true;
  talkHoldBefore = await getSetting('agent_talk_hold_sec');
  ownerId = await makeUser(`Auto egasi ${SUFFIX}`, 'super_admin', '01');
  otherId = await makeUser(`Auto boshqa ${SUFFIX}`, 'super_admin', '02');
  const [acc] = await db
    .insert(tgAccounts)
    .values({ managerUserId: ownerId, tgPhone: `+99894${SUFFIX}01`, sessionEnc: 'v1.x.y.z', status: 'active', lastSeenAt: new Date(), workAccount: true })
    .returning({ id: tgAccounts.id });
  accountId = acc!.id;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `AU${SUFFIX}`, name: `Auto Mijoz ${SUFFIX}`, phones: [`+99895${SUFFIX}55`], salesManagerId: ownerId })
    .returning({ id: clients.id });
  clientId = c!.id;
  const [c2] = await db
    .insert(clients)
    .values({ clientCode: `AV${SUFFIX}`, name: `Auto Ikkinchi ${SUFFIX}`, phones: [`+99895${SUFFIX}66`], salesManagerId: ownerId })
    .returning({ id: clients.id });
  client2Id = c2!.id;
  const [source] = await db.select({ id: leadSources.id }).from(leadSources).where(eq(leadSources.key, 'agent'));
  const [stage] = await db.select({ id: leadStages.id }).from(leadStages).where(eq(leadStages.kind, 'open')).orderBy(leadStages.sortOrder).limit(1);
  const [lead] = await db
    .insert(leads)
    .values({ name: `Auto prospekt ${SUFFIX}`, phone: `+99895${SUFFIX}77`, stageId: stage!.id, sourceId: source!.id, ownerId })
    .returning({ id: leads.id });
  prospectLeadId = lead!.id;
  await setSetting('tg_sending_enabled', true, ownerId);
  await setSetting('agent_talk_hold_sec', HOLD_MS / 1000, ownerId);
});

const savedToken = process.env.TELEGRAM_BOT_TOKEN;

beforeEach(async () => {
  __forgetAgentAutoReady();
  seam.hook = null;
  __setTelegramTransport(null);
  if (savedToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = savedToken;
  await clearChats();
  await agentOn();
  await armFresh();
  await db.update(tgAccounts).set({ workAccount: true }).where(eq(tgAccounts.id, accountId));
  await stampAgentPump(accountId, true);
});

// The drain's kicks this file's notifications queued, from its own start (fix pass 5 — `drain-kicks.ts`).
const KICKS_FROM = new Date().toISOString();
afterAll(async () => {
  await dropDrainKicksSince(KICKS_FROM);
  __forgetAgentAutoReady();
  seam.hook = null;
  __setTelegramTransport(null);
  if (savedToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = savedToken;
  await clearChats();
  await db
    .delete(notifications)
    .where(and(eq(notifications.type, 'AgentForcedOff'), sql`${notifications.payload}->>'text' LIKE '%o‘zi yuborishi o‘chirildi%'`));
  // The agent's own «off» on a second block (fix pass B) alarms the account's manager and every super_admin by name.
  await db
    .delete(notifications)
    .where(and(eq(notifications.type, 'AgentForcedOff'), sql`${notifications.payload}->>'text' LIKE ${`%Auto egasi ${SUFFIX}%`}`));
  await db.delete(leads).where(eq(leads.id, prospectLeadId));
  await db.delete(tgAccountGuard).where(eq(tgAccountGuard.accountId, accountId));
  await db.delete(tgAccounts).where(eq(tgAccounts.id, accountId));
  await db.delete(clients).where(inArray(clients.id, [clientId, client2Id]));
  await __restoreAgentConfig(agentSnapshot);
  await __restoreAutoConfig(autoSnapshot);
  await setSetting('tg_sending_enabled', sendingBefore, ownerId);
  await setSetting('agent_talk_hold_sec', talkHoldBefore as number, ownerId);
  await db.update(users).set({ active: false }).where(inArray(users.id, [ownerId, otherId]));
});

describe('the plan — written beside the draft by the inbound run', () => {
  it('an eligible reply: a waiting row, due after the hold, with the digest the card carries', async () => {
    const d = await drafted();
    const v = await verdictOf(d.id);
    expect(v).toMatchObject({ eligible: true, reasons: [], state: 'waiting', category: 'faq', confidence: '0.90', managerUserId: ownerId });
    expect(v!.dueAt!.getTime()).toBe(T0.getTime() + HOLD_MS);
    expect(v!.digest).toBe(await cardDigestOf(d.id));
  });

  it('an ineligible one is the rehearsal record: every reason, no state, no due time (stage 1a: the label is no reason)', async () => {
    const d = await drafted({
      steps: [{ name: 'own_balance', input: {} }, compose('Tekshirib aytaman.', { category: 'price', language: 'en' })],
    });
    const v = await verdictOf(d.id);
    expect(v).toMatchObject({ eligible: false, state: null, dueAt: null });
    // DELIBERATE EDIT (stage 1a §6.2): the ticked label left the gate — the balance and the language hold it.
    // DELIBERATE EDIT (stage 6 P2): telling a balance has its own right now, and it ships «So‘rab».
    expect(v!.reasons).toEqual(['money', 'right_asks', 'language']);
  });

  it('an owner-triggered draft writes no row — the inbound run plans, and of the owner-triggered ones his ✍️ answer’s redraft alone (spec SPEC-P1-v2 §2.2)', () => {
    const src = readFileSync('src/modules/wms/agent/run.ts', 'utf8');
    const owner = src.slice(src.indexOf('export async function runOwnerTriggered'));
    expect(owner.length).toBeGreaterThan(100);
    // Every plan in the owner-triggered run is behind his answer — or the VED answer's price (SPEC-P2-v2 §2.3, a
    // `calcAnswer` only `handleCalcAnswer` passes): a hand-back's redraft never counts down (the behaviour is pinned in
    // agent-owner-answer.integration: a hand-back run writes no verdict row).
    const plans = owner.match(/autoPlanFor\(/gu) ?? [];
    expect(plans).toHaveLength(1);
    // …and never a lesson's rewrite, even of a VED answer's card that carries the mark (fix pass 4). DELIBERATE EDIT
    // (stage 1b P2): his answer to the AI's own question (`caseAnswer`, the relay of agent/case-answer-job.ts) is his
    // answer as much as his ✍️ one, and is planned and judged the same way — a figure of his comes back as a card.
    // DELIBERATE EDIT (stage 3a P2, judged L8): …and never a card number typed by a colleague — the pair's ✅ every time.
    expect(owner).toMatch(/const autoPlan =\s*(?:\/\/[^\n]*\n\s*)*!lesson && !verbatim && \(answer \|\| calcAnswer \|\| caseAnswer\) \? await autoPlanFor\(/u);
    const loop = readFileSync('src/modules/wms/agent/calc-loop.ts', 'utf8');
    const handBack = loop.slice(loop.indexOf('export async function handleHandBack'), loop.indexOf('export function tooOldWords'));
    expect(handBack.length, 're-anchor: handleHandBack').toBeGreaterThan(200);
    expect(handBack).not.toMatch(/calcAnswer/u);
    const inbound = src.slice(src.indexOf('export async function handleInbound'), src.indexOf('export async function runOwnerTriggered'));
    expect(inbound).toMatch(/autoPlanFor\(/u);
  });

  it('the account not marked «Ish raqami», the chat off, the night: each a reason at the scheduling', async () => {
    await db.update(tgAccounts).set({ workAccount: false }).where(eq(tgAccounts.id, accountId));
    expect((await verdictOf((await drafted()).id))!.reasons).toEqual(['not_work_account']);
    await db.update(tgAccounts).set({ workAccount: true }).where(eq(tgAccounts.id, accountId));

    await db.insert(agentAutoChats).values({ managerUserId: ownerId, peerId: PEER, offUntil: new Date(Date.now() + 86_400_000), reason: 'feedback' });
    expect((await verdictOf((await drafted()).id))!.reasons).toEqual(['chat_off']);
    await db.delete(agentAutoChats).where(eq(agentAutoChats.managerUserId, ownerId));

    // 23:00 Tashkent the night BEFORE T0 (a run in the past, so the listener's stamp still reads fresh).
    // DELIBERATE EDIT (stage 1a, his 4 a): ordinary talk is never night-barred — it counts down at night like by day
    // (the night of the classes it bars is pinned in agent-toliq-1a.integration).
    const night = new Date(T0);
    night.setUTCHours(18, 0, 0, 0);
    if (night.getTime() > T0.getTime()) night.setUTCDate(night.getUTCDate() - 1);
    // In the other chat: this one's lines are dated after it.
    const v = await verdictOf((await drafted({ now: night, peer: PEER2 })).id);
    expect(v).toMatchObject({ eligible: true, reasons: [], state: 'waiting' });
  });

  it('nothing armed: every reply is the rehearsal — refused «not_armed», the card ordinary', async () => {
    await db.update(agentAutoConfig).set({ armedAt: null, armedBy: null }).where(eq(agentAutoConfig.id, 1));
    const v = await verdictOf((await drafted()).id);
    expect(v).toMatchObject({ eligible: false, state: null, reasons: ['not_armed'] });
  });
});

describe('the press — the minute sweep, through the same ✅', () => {
  it('a due eligible reply is pressed: the outbox row queued, the audit says via auto, the holder decided', async () => {
    const d = await drafted();
    // Not due yet: nothing happens.
    expect(await pressDueAutos(new Date(T0.getTime() + 60_000))).toBe(0);
    const out = await agentSweep(DUE);
    expect(out.autoPressed).toBe(1);
    const v = await verdictOf(d.id);
    expect(v).toMatchObject({ state: 'pressed' });
    expect(v!.pressedAt!.getTime()).toBe(DUE.getTime());
    const [o] = await db.select().from(agentOutbox).where(eq(agentOutbox.draftId, d.id));
    expect(o).toMatchObject({ status: 'agent', queuedBy: ownerId, body: REPLY });
    const [after] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id));
    expect(after).toMatchObject({ status: 'approved', decidedBy: ownerId });
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'agent_draft'), eq(auditLog.entityId, d.id), sql`${auditLog.after}->>'status' = 'approved'`));
    expect(audit!.actorId).toBeNull();
    expect((audit!.after as { via?: string }).via).toBe('auto');
    // A second sweep presses nothing twice.
    expect(await pressDueAutos(new Date(DUE.getTime() + 60_000))).toBe(0);
  });

  it('a WARNING on the fresh policy re-run refuses the press and writes nothing — the card stays his', async () => {
    const d = await drafted();
    // The same short text went to four other customers since (G10's same-text fuse: a warning, ✅ stays).
    for (const peer of OTHERS) {
      const [od] = await db
        .insert(agentDrafts)
        .values({ managerUserId: ownerId, peerId: peer, clientId, anchorTgMessageId: 1n, proposedBody: REPLY, status: 'approved', decidedBy: ownerId, decidedAt: new Date() })
        .returning({ id: agentDrafts.id });
      await db.insert(agentOutbox).values({
        draftId: od!.id,
        managerUserId: ownerId,
        peerId: peer,
        clientId,
        body: REPLY,
        randomId: BigInt(Date.now()) * 10n + peer % 10n,
        answersTgMessageId: 1n,
        status: 'sent',
        sentAt: new Date(),
        queuedBy: ownerId,
      });
    }
    expect(await pressDueAutos(DUE)).toBe(0);
    const v = await verdictOf(d.id);
    expect(v).toMatchObject({ state: 'refused' });
    expect(v!.outcome).toMatch(/^auto_warning:.*fingerprint/u);
    const [after] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id));
    expect(after).toMatchObject({ status: 'pending', blocked: false, decidedBy: null });
    expect(await db.select().from(agentOutbox).where(eq(agentOutbox.draftId, d.id))).toHaveLength(0);
    // …and HE may still press past the warning he reads on the card.
    const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId });
    expect(r).toMatchObject({ ok: true, status: 'approved' });
  });

  it('the gate is asked AFRESH at the press: the account unmarked since → refused with the reason', async () => {
    const d = await drafted();
    await db.update(tgAccounts).set({ workAccount: false }).where(eq(tgAccounts.id, accountId));
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(d.id)).toMatchObject({ state: 'refused', reasons: ['not_work_account'], outcome: 'not_work_account' });
    expect((await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id)))[0]!.status).toBe('pending');
  });

  it('the night at the press (stage 1a: talk is never barred): a talk reply the sweep reaches after 22:00 is pressed', async () => {
    // DELIBERATE EDIT (stage 1a, his 4 a ⚠): the AI answers a customer who wrote, at any hour — the pump's own night
    // rule (`releaseAt`) still keeps it from writing first.
    const d = await drafted();
    const night = new Date(T0);
    night.setUTCHours(18, 30, 0, 0);
    if (night.getTime() < DUE.getTime()) night.setUTCDate(night.getUTCDate() + 1);
    expect(await pressDueAutos(night)).toBe(1);
    expect(await verdictOf(d.id)).toMatchObject({ state: 'pressed' });
  });

  it('a draft he is editing is never pressed — by the sweep, nor by the machine’s ✅ itself', async () => {
    const d = await drafted();
    // The bot's ✏️ would stop the row; this is a row that kept waiting while the draft went to 'editing'.
    await db.update(agentDrafts).set({ status: 'editing' }).where(eq(agentDrafts.id, d.id));
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(d.id)).toMatchObject({ state: 'gone', outcome: 'editing' });
    // The machine's ✅ refuses an editing draft even where a person's ✅ would send its machine words.
    const digest = await cardDigestOf(d.id);
    expect(await decideDraft(actorOf(ownerId), d.id, 'send', { digest, auto: true }, { actorId: null })).toMatchObject({ ok: false, code: 'not_live' });
    expect((await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id)))[0]!.status).toBe('editing');
    expect(await db.select().from(agentOutbox).where(eq(agentOutbox.draftId, d.id))).toHaveLength(0);
  });

  it('per day: the cap counts the day’s presses — the second reply of a one-a-day layer waits for him', async () => {
    await db.update(agentAutoConfig).set({ perDay: 1 }).where(eq(agentAutoConfig.id, 1));
    const first = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    expect((await verdictOf(first.id))!.state).toBe('pressed');
    const second = await drafted({ now: new Date(DUE.getTime() + 60_000) });
    expect(await verdictOf(second.id)).toMatchObject({ eligible: false, reasons: ['daily_cap'] });
  });

  it('per day NULL (0148, his «7 chegara qoyma»): no daily count — the second reply of the day counts down too', async () => {
    await db.update(agentAutoConfig).set({ perDay: null }).where(eq(agentAutoConfig.id, 1));
    expect((await readAutoConfig())!.perDay).toBeNull();
    const first = await drafted();
    expect(await verdictOf(first.id)).toMatchObject({ eligible: true, state: 'waiting', reasons: [] });
    expect(await pressDueAutos(DUE)).toBe(1);
    expect((await verdictOf(first.id))!.state).toBe('pressed');
    const second = await drafted({ now: new Date(DUE.getTime() + 60_000) });
    expect(await verdictOf(second.id)).toMatchObject({ eligible: true, state: 'waiting', reasons: [] });
    // The bot says «no cap» as such — never «1/null», never «1/0».
    const line = await autoStatusLine(ownerId, new Date(DUE.getTime() + 60_000));
    expect(line).toContain('chegara yo‘q');
    expect(line).not.toMatch(/\/null|\/0\b/u);
  });

  it('no streak since stage 1a (§6.2): two machine replies in a row do not hold the third — the loop detector takes that slot', async () => {
    // DELIBERATE EDIT (stage 1a, P1 with P2): «2 in a row, then he must speak» is deleted with its reader; a chat that
    // loops is the loop detector's (P2, one deploy with this).
    let at = T0;
    for (let i = 0; i < 2; i++) {
      const d = await drafted({ now: at });
      expect(await pressDueAutos(new Date(at.getTime() + HOLD_MS + 1_000))).toBe(1);
      expect((await verdictOf(d.id))!.state).toBe('pressed');
      at = new Date(at.getTime() + 5 * 60_000);
    }
    const third = await drafted({ now: at });
    expect(await verdictOf(third.id)).toMatchObject({ eligible: true, reasons: [], state: 'waiting' });
  });
});

describe('a person on the card', () => {
  it('his own ✅ stops the waiting auto — the press finds nothing to press', async () => {
    const d = await drafted();
    const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId });
    expect(r).toMatchObject({ ok: true, status: 'approved' });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'owner_send', stoppedBy: ownerId });
    expect(await pressDueAutos(DUE)).toBe(0);
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'agent_draft'), eq(auditLog.entityId, d.id), sql`${auditLog.after}->>'status' = 'approved'`));
    expect(audit!.actorId).toBe(ownerId);
    expect((audit!.after as { via?: string }).via).toBeUndefined();
  });

  it('his ✏️, ❌ and 🙋 stop it too, each named', async () => {
    for (const [decision, outcome] of [
      ['edit', 'owner_edit'],
      ['reject', 'owner_reject'],
      ['human', 'owner_human'],
    ] as const) {
      await clearChats();
      const d = await drafted();
      expect(await decideDraft(actorOf(ownerId), d.id, decision, {}, { actorId: ownerId })).toMatchObject({ ok: true });
      expect(await verdictOf(d.id), decision).toMatchObject({ state: 'stopped', outcome });
    }
  });

  it('his own words typed for the card (the page’s ✏️ box, no «edit» press) stop it too', async () => {
    const d = await drafted();
    expect(await submitOwnText(actorOf(ownerId), d.id, 'Ha, olib kelamiz. Yukingiz nima?', { actorId: ownerId })).toMatchObject({ ok: true });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'owner_edit', stoppedBy: ownerId });
    expect(await pressDueAutos(DUE)).toBe(0);
  });

  it('his own words were waiting for his ✅ when the customer wrote again: the AI’s reply never goes by itself, nor the one after it — until he decides a card (third check, P3)', async () => {
    const d = await drafted();
    expect(await submitOwnText(actorOf(ownerId), d.id, 'Ha, olib kelamiz. Yukingiz nima?', { actorId: ownerId })).toMatchObject({ ok: true });

    const next = await drafted();
    expect((await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id)))[0]!.status).toBe('superseded');
    // The same reply in a chat nobody had written in counts down (the first test above): the loss alone holds it.
    expect(await verdictOf(next.id)).toMatchObject({ eligible: false, reasons: ['notes'], state: null, dueAt: null });
    expect(await pressDueAutos(DUE)).toBe(0);

    const third = await drafted();
    expect(await verdictOf(third.id)).toMatchObject({ eligible: false, reasons: ['notes'], state: null, dueAt: null });
    expect(await agentSweep(new Date(DUE.getTime() + 60_000))).toMatchObject({ autoPressed: 0 });
    // What the customer got of all this: nothing.
    expect(await db.select().from(agentOutbox).where(eq(agentOutbox.peerId, PEER))).toEqual([]);

    // He has seen it and decided: the layer is itself again.
    expect(await decideDraft(actorOf(ownerId), third.id, 'reject', {}, { actorId: ownerId })).toMatchObject({ ok: true });
    const after = await drafted();
    expect(await verdictOf(after.id)).toMatchObject({ eligible: true, reasons: [], state: 'waiting' });
    expect(await pressDueAutos(DUE)).toBe(1);
  });

  it('a colleague’s press is not his decision — it stops nothing', async () => {
    const d = await drafted();
    expect(await decideDraft(actorOf(otherId), d.id, 'reject', {}, { actorId: otherId })).toEqual({ ok: false, code: 'not_account_holder' });
    expect((await verdictOf(d.id))!.state).toBe('waiting');
  });

  it('⏸: the holder alone; the row stops, the sweep presses nothing, and a second ⏸ says so', async () => {
    const d = await drafted();
    expect(await stopAuto(otherId, d.id)).toEqual({ ok: false, code: 'not_account_holder' });
    expect(await stopAuto(ownerId, d.id)).toEqual({ ok: true });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'pause', stoppedBy: ownerId });
    expect(await pressDueAutos(DUE)).toBe(0);
    expect((await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id)))[0]!.status).toBe('pending');
    expect(await stopAuto(ownerId, d.id)).toEqual({ ok: false, code: 'not_waiting' });
  });

  it('⏸ after the press: «kech»', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    expect(await stopAuto(ownerId, d.id)).toEqual({ ok: false, code: 'pressed' });
  });
});

describe('arming and disarming', () => {
  it('arming is the holder’s, on a running agent and a work number; disarming is his or any super_admin’s', async () => {
    await db.update(agentAutoConfig).set({ armedAt: null, armedBy: null }).where(eq(agentAutoConfig.id, 1));
    const refused = async (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof AutoConfigError ? e.code : String(e)));
    expect(await refused(setAutoArmed(actorOf(otherId), true, { actorId: otherId }))).toBe('not_account_holder');
    await db.update(tgAccounts).set({ workAccount: false }).where(eq(tgAccounts.id, accountId));
    expect(await refused(setAutoArmed(actorOf(ownerId), true, { actorId: ownerId }))).toBe('not_work_account');
    await db.update(tgAccounts).set({ workAccount: true }).where(eq(tgAccounts.id, accountId));
    const armed = await setAutoArmed(actorOf(ownerId), true, { actorId: ownerId });
    expect(armed).toMatchObject({ armed: true, armedBy: ownerId, disarmedAt: null });
    const off = await setAutoArmed(actorOf(otherId), false, { actorId: otherId });
    expect(off).toMatchObject({ armed: false, disarmReason: 'manual' });
    await db.update(agentConfig).set({ mode: 'off' }).where(eq(agentConfig.id, 1));
    expect(await refused(setAutoArmed(actorOf(ownerId), true, { actorId: ownerId }))).toBe('agent_off');
  });

  it('the kinds: the holder chooses among the three he ticks, in the design’s order — «Narx» only where 0148 admits it (stage 1a: the four ordinary always stored)', async () => {
    const refused = async (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof AutoConfigError ? e.code : String(e)));
    // DELIBERATE EDIT (stage 1a §4.2): none ticked is a choice now — it stores the four ordinary kinds (below).
    // DELIBERATE EDIT (0148, spec §1.5): «price» is the fifth kind now; complaint and other never are.
    expect(await refused(setAutoCategories(actorOf(ownerId), ['complaint'], { actorId: ownerId }))).toBe('bad_value');
    expect(await refused(setAutoCategories(actorOf(ownerId), ['other', 'faq'], { actorId: ownerId }))).toBe('bad_value');
    // DELIBERATE EDIT (2026-11-15, his «Sahifada narxni belgilab bolmayabti»): the kinds are the holder's OR a
    // super_admin's now (`mayTuneAuto`, the send caps' rule) — a colleague without the role is still refused.
    expect(await refused(setAutoCategories(plainActor(otherId), ['faq'], { actorId: otherId }))).toBe('forbidden');
    // DELIBERATE EDIT (stage 1a §4.2): the four ordinary kinds are stored EVERY time, whatever is posted, with the three
    // he ticks — and none ticked is a valid choice (the CHECK still has its four).
    const FOUR = ['greeting', 'qualification', 'faq', 'status'];
    expect((await setAutoCategories(actorOf(otherId), ['faq'], { actorId: otherId })).categories).toEqual(FOUR);
    expect((await setAutoCategories(actorOf(ownerId), ['price', 'faq'], { actorId: ownerId })).categories).toEqual([...FOUR, 'price']);
    expect((await setAutoCategories(actorOf(ownerId), [], { actorId: ownerId })).categories).toEqual(FOUR);
    // One migration behind 0148 the CHECK refuses «price»: said in words, never a raw 23514 — the four still save.
    __pretendAgentFullP1Behind();
    try {
      expect(await refused(setAutoCategories(actorOf(ownerId), ['price'], { actorId: ownerId }))).toBe('not_ready');
      expect((await setAutoCategories(actorOf(ownerId), ['faq'], { actorId: ownerId })).categories).toEqual(FOUR);
    } finally {
      __forgetAgentFullP1Ready();
    }
    expect(await refused(setAutoCategories(actorOf(ownerId), ['complaint'], { actorId: ownerId }))).toBe('bad_value');
    // The ordinary kinds are no longer read: a stored row with only one of them still lets a faq reply go.
    await db.update(agentAutoConfig).set({ categories: ['greeting'] }).where(eq(agentAutoConfig.id, 1));
    expect(await verdictOf((await drafted()).id)).toMatchObject({ eligible: true, reasons: [] });
  });

  it('the daily count (0148): the holder types a number or leaves it empty — bounded, audited, said in words one migration behind', async () => {
    const refused = async (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof AutoConfigError ? e.code : String(e)));
    for (const bad of [0, 1001, 1.5, Number.NaN, -3]) {
      expect(await refused(setAutoPerDay(actorOf(ownerId), bad, { actorId: ownerId })), String(bad)).toBe('bad_value');
    }
    // DELIBERATE EDIT (2026-11-15): the holder's or a super_admin's, as the kinds are.
    expect(await refused(setAutoPerDay(plainActor(otherId), 10, { actorId: otherId }))).toBe('forbidden');
    expect((await setAutoPerDay(actorOf(otherId), 10, { actorId: otherId })).perDay).toBe(10);
    expect((await setAutoPerDay(actorOf(ownerId), null, { actorId: ownerId })).perDay).toBeNull();
    expect((await readAutoConfig())!.perDay).toBeNull();
    expect((await setAutoPerDay(actorOf(ownerId), 1000, { actorId: ownerId })).perDay).toBe(1000);
    const [audit] = await db
      .select({ before: auditLog.before, after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'agent_auto_config'), eq(auditLog.actorId, ownerId)))
      .orderBy(sql`${auditLog.id} DESC`)
      .limit(1);
    expect(audit).toMatchObject({ before: { perDay: null }, after: { perDay: 1000 } });
    __pretendAgentFullP1Behind();
    try {
      // One migration behind the column is NOT NULL and bounded 1-80: refused in words, never a 23502/23514.
      expect(await refused(setAutoPerDay(actorOf(ownerId), null, { actorId: ownerId }))).toBe('not_ready');
      expect(await refused(setAutoPerDay(actorOf(ownerId), 10, { actorId: ownerId }))).toBe('not_ready');
    } finally {
      __forgetAgentFullP1Ready();
    }
  });

  it('the confidence floor is no rule since stage 1a (§6.2): a stored floor above the model’s rating holds nothing — the column stays, unread', async () => {
    // DELIBERATE EDIT (stage 1a): the box, its writer and its action are deleted; the stored column is his and stays.
    await db.update(agentAutoConfig).set({ minConfidence: '0.95' }).where(eq(agentAutoConfig.id, 1));
    expect((await readAutoConfig())!.minConfidence).toBe(0.95);
    const low = await drafted({ steps: [compose(REPLY, { confidence: 0.3 })] });
    expect(await verdictOf(low.id)).toMatchObject({ eligible: true, reasons: [], confidence: '0.30' });
  });

  it('arming by a super_admin who is not the holder: refused on a person’s account, allowed while the holder is the AI seat', async () => {
    const refused = async (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof AutoConfigError ? e.code : String(e)));
    const [kept] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, AGENT_SEAT_KEY));
    const putSeat = async (v: string | null) =>
      v === null
        ? db.delete(settings).where(eq(settings.key, AGENT_SEAT_KEY))
        : db.insert(settings).values({ key: AGENT_SEAT_KEY, value: v }).onConflictDoUpdate({ target: settings.key, set: { value: v } });
    try {
      await db.update(agentAutoConfig).set({ armedAt: null, armedBy: null }).where(eq(agentAutoConfig.id, 1));
      // No seat named: the holder's own account — answer 15 stands.
      await putSeat(null);
      expect(await refused(setAutoArmed(actorOf(otherId), true, { actorId: otherId }))).toBe('not_account_holder');
      // The seat names somebody else: still the holder's alone.
      await putSeat(otherId);
      expect(await refused(setAutoArmed(actorOf(otherId), true, { actorId: otherId }))).toBe('not_account_holder');
      // The holder IS the AI seat: a super_admin arms it — and a colleague without the role still may not.
      await putSeat(ownerId);
      expect(await refused(setAutoArmed(plainActor(otherId), true, { actorId: otherId }))).toBe('not_account_holder');
      expect(await setAutoArmed(actorOf(otherId), true, { actorId: otherId })).toMatchObject({ armed: true, armedBy: otherId });
    } finally {
      if (kept) await putSeat(kept.value as string);
      else await putSeat(null);
    }
  });

  it('«off» disarms in its own transaction and stops every waiting reply', async () => {
    const d = await drafted();
    await setAgentMode(actorOf(ownerId), 'off', { actorId: ownerId });
    expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'agent_off' });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'disarmed' });
  });

  it('the machine’s own «off» (forceAgentOff) disarms too', async () => {
    const d = await drafted();
    // DELIBERATE EDIT (fix pass B, C10): the reason is a closed list now (forced-off), so the test names a real one.
    expect(await forceAgentOff('flood_repeat')).not.toBeNull();
    expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'forced: flood_repeat' });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'disarmed' });
  });
});

describe('the step-downs', () => {
  async function alarms(): Promise<number> {
    const rows = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, ownerId), eq(notifications.type, 'AgentForcedOff'), sql`${notifications.payload}->>'text' LIKE '%o‘zi yuborishi o‘chirildi%'`));
    return rows.length;
  }

  it('👎 on a sent reply: the chat leaves the layer for 30 days; the second 👎 in a week disarms, with an alarm', async () => {
    const a = await drafted();
    const b = await drafted({ peer: PEER2 });
    expect(await pressDueAutos(DUE)).toBe(2);
    // A super_admin who is not the holder, while the holder is a person's own account (no AI seat): refused.
    expect(await autoFeedback(actorOf(otherId), a.id)).toEqual({ ok: false, code: 'not_account_holder' });
    expect(await autoFeedback(actorOf(ownerId), a.id)).toEqual({ ok: true, disarmed: false });
    expect(await autoFeedback(actorOf(ownerId), a.id)).toEqual({ ok: false, code: 'already' });
    const [off] = await db.select().from(agentAutoChats).where(and(eq(agentAutoChats.managerUserId, ownerId), eq(agentAutoChats.peerId, PEER)));
    expect(off).toMatchObject({ reason: 'feedback' });
    expect(off!.offUntil.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect((await readAutoConfig())!.armed).toBe(true);
    const before = await alarms();
    expect(await autoFeedback(actorOf(ownerId), b.id)).toEqual({ ok: true, disarmed: true });
    expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'feedback' });
    expect(await alarms()).toBe(before + 1);
  });

  it('👎 is for a reply the machine SENT — not one still waiting', async () => {
    const d = await drafted();
    expect(await autoFeedback(actorOf(ownerId), d.id)).toEqual({ ok: false, code: 'not_sent' });
  });

  it('a block by a customer the machine answered this week disarms; a block elsewhere does not', async () => {
    await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    expect(await autoStepDownOnBlock(ownerId, PEER2, DUE)).toBe(false);
    expect((await readAutoConfig())!.armed).toBe(true);
    expect(await autoStepDownOnBlock(ownerId, PEER, DUE)).toBe(true);
    expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'blocked' });
    // The listener's own path calls it, on the block it already counts.
    const src = readFileSync('src/modules/wms/agent/outbox-store.ts', 'utf8');
    const branch = src.slice(src.indexOf("case 'recipient_final':"), src.indexOf('default:', src.indexOf("case 'recipient_final':")));
    expect(branch).toMatch(/USER_IS_BLOCKED[\s\S]*autoStepDownOnBlock\(row\.managerUserId, row\.peerId, now\)/u);
  });

  it('«botmisiz?» after an auto reply is no step-down since stage 1a (his 1 b): no chat off, nothing disarmed', async () => {
    // DELIBERATE EDIT (stage 1a §4.2): the AI answers the question itself (P3's honest line) — the step-down is deleted.
    await drafted();
    await drafted({ peer: PEER2 });
    expect(await pressDueAutos(DUE)).toBe(2);
    const later = new Date(DUE.getTime() + 5 * 60_000);
    for (const peer of [PEER, PEER2]) {
      const q = await inbound('Siz botmisiz?', peer, later);
      await handleInbound(job(q, peer), { callModel: scripted([compose()]), now: () => later });
    }
    expect(await db.select().from(agentAutoChats).where(eq(agentAutoChats.managerUserId, ownerId))).toHaveLength(0);
    expect((await readAutoConfig())!.armed).toBe(true);
  });

  it('«botmisiz?» in a chat the machine never answered changes nothing', async () => {
    const q = await inbound('Siz botmisiz?');
    // DELIBERATE EDIT (stage 1a P3): the question is answered by a run now (the honest line), never a notice.
    expect(await handleInbound(job(q), { callModel: scripted([compose()]), now: () => T0 })).toMatchObject({ outcome: 'draft' });
    expect(await db.select().from(agentAutoChats).where(eq(agentAutoChats.managerUserId, ownerId))).toHaveLength(0);
    expect((await readAutoConfig())!.armed).toBe(true);
  });
});

describe('the record and the purge', () => {
  it('the page’s numbers count the machine’s presses apart (stats `autoSent`), never in the rate', async () => {
    const before = await webStats();
    await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    const after = await webStats();
    expect(after.autoSent).toBe(before.autoSent + 1);
    expect(after.decided).toBe(before.decided);
    expect(after.onTheWay).toBe(before.onTheWay);
  });

  it('a purged chat’s card of a reply the machine pressed offers nothing — no ❌, no 🙋, no 👎 (fix pass A)', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    // DELIBERATE EDIT (spec SPEC-P1-v2 §3.1): the machine's words carry «📝 Tuzatish» — and the purge takes it too.
    expect(keys(await payloadOf(d.id))).toEqual([['❌ Bekor qilish', '🙋 Suhbat meniki'], ['👎 Xato edi'], ['📝 Tuzatish']]);
    await purgeAgentChat(ownerId, PEER);
    expect(await payloadOf(d.id)).toMatchObject({ teach: false });
    expect(buttonsFor('AgentDraft', await payloadOf(d.id))).toBeNull();
  });

  it('a purged chat takes its verdicts and its «off» with it', async () => {
    const d = await drafted();
    await db.insert(agentAutoChats).values({ managerUserId: ownerId, peerId: PEER, offUntil: new Date(Date.now() + 86_400_000), reason: 'feedback' });
    await purgeAgentChat(ownerId, PEER);
    expect(await verdictOf(d.id)).toBeNull();
    expect(await db.select().from(agentAutoChats).where(eq(agentAutoChats.managerUserId, ownerId))).toHaveLength(0);
  });
});

/** The card's notification row as written — what the bot draws the card and its keyboard from. */
async function payloadOf(draftId: string): Promise<Record<string, unknown>> {
  const [row] = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
  return row!.payload as Record<string, unknown>;
}

const keys = (payload: Record<string, unknown>) => (buttonsFor('AgentDraft', payload) ?? []).map((r) => r.map((b) => b.text));

describe('the card he reads and presses (stage 2: the words, the payload, the keyboard)', () => {
  it('the FIRST card already counts down: autoAt is the due time, the timer in words, ⏸ first', async () => {
    const d = await drafted();
    const p = await payloadOf(d.id);
    expect(p.autoAt).toBe(new Date(T0.getTime() + HOLD_MS).toISOString());
    expect(p).toMatchObject({ live: true, blocked: false, autoSent: false, autoBad: false });
    expect(String(p.text)).toMatch(/⏱ \d\d:\d\d da o‘zi ketadi — to‘xtatish uchun ⏸ bosing\./u);
    // DELIBERATE EDIT (§3.1): «📝 Tuzatish» on its own row, on every card whose words are the machine's.
    expect(p).toMatchObject({ teach: true });
    expect(keys(p)).toEqual([['⏸ To‘xtat', '✅ Hozir yubor'], ['✏️ O‘zgartirish'], ['📝 Tuzatish'], ['❌ Kerak emas', '🙋 Suhbat meniki']]);
  });

  it('an ineligible reply’s card is today’s card — no timer, no ⏸', async () => {
    const d = await drafted({ steps: [compose('Tekshirib aytaman.', { category: 'complaint' })] });
    const p = await payloadOf(d.id);
    expect(p.autoAt).toBeNull();
    expect(String(p.text)).not.toContain('o‘zi ketadi');
    expect(keys(p)[0]).toEqual(['✅ Yuborish', '✏️ O‘zgartirish']);
  });

  it('⏸ from the bot (op a): stopped, the card his again — its words and its ordinary ✅; a second ⏸ says so', async () => {
    const d = await drafted();
    expect(await agentPress(otherId, 'a', d.id, undefined)).toMatchObject({ toast: 'Bu javob sizning akkauntingizdan emas.' });
    expect(await agentPress(ownerId, 'a', d.id, undefined)).toEqual({ toast: AUTO_STOPPED_TOAST });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'pause' });
    const p = await payloadOf(d.id);
    expect(p.autoAt).toBeNull();
    expect(String(p.text)).toContain('⏸ To‘xtatildi — o‘zingiz qaror qilasiz.');
    expect(keys(p)[0]).toEqual(['✅ Yuborish', '✏️ O‘zgartirish']);
    expect(await agentPress(ownerId, 'a', d.id, undefined)).toEqual({ toast: 'Bu javob endi o‘zi ketmaydi.' });
    expect(await pressDueAutos(DUE)).toBe(0);
  });

  it('pressed: «🤖 AI o‘zi tasdiqladi.» while it goes, «🤖 O‘zi yuborildi (AI).» once it went, and «👎 Xato edi»; 👎 (op f) once, then no button', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    let p = await payloadOf(d.id);
    expect(p).toMatchObject({ live: false, autoAt: null, autoSent: true, autoBad: false });
    // DELIBERATE EDIT (fix pass B, C6): «yuborildi» only for a reply that went — on its way it is «tasdiqladi».
    expect(String(p.text)).toContain('🤖 AI o‘zi tasdiqladi. ✅ Tasdiqlandi');
    expect(String(p.text)).not.toContain('yuborildi');
    // DELIBERATE EDIT (fix pass A, C3): while the reply has not left, the card also offers ❌ «Bekor qilish»
    // and 🙋 — the keyboard this test pins is the one once it went.
    await db.update(agentOutbox).set({ status: 'sent', sentAt: new Date() }).where(eq(agentOutbox.draftId, d.id));
    const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
    await refreshAgentCard(d.id);
    p = await payloadOf(d.id);
    expect(String(p.text)).toContain('🤖 O‘zi yuborildi (AI). ✅ Yuborildi');
    // DELIBERATE EDIT (§3.1, §3.5): a sent card keeps «📝 Tuzatish»; 👎's answer is a message that offers to say
    // WHY («📝 Sababini yozish», the same `ag:l`) — and arms nothing by itself.
    expect(keys(p)).toEqual([['👎 Xato edi'], ['📝 Tuzatish']]);
    const bad = await agentPress(ownerId, 'f', d.id, undefined);
    expect(bad).toEqual({
      toast: AUTO_BAD_TOAST,
      reply: `${AUTO_BAD_TOAST}.\n${AUTO_BAD_WHY}`,
      buttons: [[{ text: '📝 Sababini yozish', callback_data: `ag:l:${d.id}` }]],
    });
    expect(bad.arm).toBeUndefined();
    p = await payloadOf(d.id);
    expect(p).toMatchObject({ autoSent: true, autoBad: true });
    expect(String(p.text)).toContain('👎 Xato deb belgilandi — bu suhbatda AI 30 kun o‘zi yozmaydi.');
    // 👎 once, then no 👎 — the lesson stays.
    expect(keys(p)).toEqual([['📝 Tuzatish']]);
    expect(await agentPress(ownerId, 'f', d.id, undefined)).toEqual({ toast: 'Allaqachon belgilangan.' });
  });

  it('the second 👎 in a week answers that the layer switched itself off', async () => {
    const a = await drafted();
    const b = await drafted({ peer: PEER2 });
    expect(await pressDueAutos(DUE)).toBe(2);
    // DELIBERATE EDIT (§3.5): the toast is the answer this test pins; the message under it offers «📝 Sababini yozish».
    expect(await agentPress(ownerId, 'f', a.id, undefined)).toMatchObject({ toast: AUTO_BAD_TOAST });
    expect(await agentPress(ownerId, 'f', b.id, undefined)).toMatchObject({ toast: AUTO_BAD_DISARMED_TOAST });
  });

  it('refused at the press: the card says why in words and is his again', async () => {
    const d = await drafted();
    await db.update(tgAccounts).set({ workAccount: false }).where(eq(tgAccounts.id, accountId));
    expect(await pressDueAutos(DUE)).toBe(0);
    const p = await payloadOf(d.id);
    expect(String(p.text)).toContain('⏱ O‘zi ketmadi: raqam «Ish raqami» deb belgilanmagan — o‘zingiz qaror qiling.');
    expect(p.autoAt).toBeNull();
    expect(keys(p)[0]).toEqual(['✅ Yuborish', '✏️ O‘zgartirish']);
  });

  it('a card too long to show its reply is not pressed — what has no ✅ for him has none for the machine', async () => {
    const d = await drafted();
    const policy = d.policy as { card: Record<string, unknown> };
    await db
      .update(agentDrafts)
      .set({ policy: { ...policy, card: { ...policy.card, customerLabel: `GS${'7'.repeat(3800)}` } } })
      .where(eq(agentDrafts.id, d.id));
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(d.id)).toMatchObject({ state: 'refused', reasons: ['too_long'] });
    expect((await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id)))[0]!.status).toBe('pending');
    expect(await db.select().from(agentOutbox).where(eq(agentOutbox.draftId, d.id))).toHaveLength(0);
  });

  it('the layer switched off while a reply waited: the card says so and draws today’s keyboard', async () => {
    const d = await drafted();
    await setAutoArmed(actorOf(ownerId), false, { actorId: ownerId });
    const p = await payloadOf(d.id);
    expect(String(p.text)).toContain('O‘zi yuborish o‘chirildi — bu javobni o‘zingiz qaror qilasiz.');
    expect(p.autoAt).toBeNull();
  });

  it('the page reads the same card — ⏸ drawn while it counts down, gone after it', async () => {
    const d = await drafted();
    const viewer = actorOf(ownerId);
    let card = (await webDrafts(viewer)).pending.find((w) => w.id === d.id)!;
    expect(card.autoWaiting).toBe(true);
    expect(card.cardText).toContain('da o‘zi ketadi');
    await stopAuto(ownerId, d.id);
    card = (await webDrafts(viewer)).pending.find((w) => w.id === d.id)!;
    expect(card.autoWaiting).toBe(false);
    expect(card.cardText).toContain('⏸ To‘xtatildi');
  });
});

describe('/agent auto (bot-door `agentCommand`)', () => {
  it('the status answer carries the layer’s line; off says why it was last switched off', async () => {
    expect(await agentCommand(ownerId, '')).toMatch(/🤖 O‘zi yuborish: yoqilgan \(bugun \d+\/30\)\. O‘chirish: \/agent auto off/u);
    expect(await agentCommand(ownerId, 'auto off')).toBe('⏹ O‘zi yuborish o‘chirildi — har bir javobni o‘zingiz ✅ bilan yuborasiz.');
    expect(await agentCommand(ownerId, '')).toContain('🤖 O‘zi yuborish: o‘chiq — oxirgi marta: qo‘lda o‘chirildi. Yoqish: /agent auto on');
    expect(await agentCommand(ownerId, 'auto')).toContain('🤖 O‘zi yuborish: o‘chiq');
  });

  it('on: the holder alone, a work number, a running agent — each refusal in words', async () => {
    await db.update(agentAutoConfig).set({ armedAt: null, armedBy: null }).where(eq(agentAutoConfig.id, 1));
    expect(await agentCommand(otherId, 'auto on')).toBe('O‘zi yuborishni faqat akkaunt egasi yoqadi.');
    await db.update(tgAccounts).set({ workAccount: false }).where(eq(tgAccounts.id, accountId));
    expect(await agentCommand(ownerId, 'auto on')).toBe('Avval raqamni «Ish raqami» deb belgilang.');
    await db.update(tgAccounts).set({ workAccount: true }).where(eq(tgAccounts.id, accountId));
    // DELIBERATE EDIT (stage 1a, J22): the bot says what the page says — talk at its own hold (this file's two minutes),
    // with ⏸. DELIBERATE EDIT (review D3): no price box is ticked in this file, so no price hold and no night price is
    // promised — only «narx … har doim sizga qoladi», never beside «narx … keyin o‘zi ketadi». DELIBERATE EDIT (the
    // merged-tree seam review, finding 3): the bot says what the page's hint says about a photo — the AI's reply stays
    // his, the tayyor matn to it goes — as the one clause after what stays his. DELIBERATE EDIT (the check of the F1-F3
    // fixes, R3): the AI's reply to a voice note stays his as well, and the clause says so.
    const armed = await agentCommand(ownerId, 'AUTO  ON');
    expect(armed).toMatch(
      /^🤖 O‘zi yuborish yoqildi: oddiy javob 2 daqiqa kutib o‘zi ketadi \(⏸ bilan to‘xtatasiz\) — kechasi ham .*narx va shikoyat har doim sizga qoladi; rasm, ovoz yoki fayl kelgan xabarga AI yozgan javob sizga qoladi, .*tayyor matn esa o‘zi ketadi\.$/u,
    );
    expect(armed).not.toContain('Narx kartada');
    expect((await readAutoConfig())!.armed).toBe(true);
    // Any super_admin may switch it off.
    expect(await agentCommand(otherId, 'auto off')).toContain('o‘chirildi');
    expect((await readAutoConfig())!.armed).toBe(false);
  });
});

describe('the page’s panel (web-page `autoPanel`)', () => {
  it('today’s counts and the sent replies with his 👎 — the reader sees the chats he may read', async () => {
    const sent = await drafted();
    const paused = await drafted({ peer: PEER2 });
    await stopAuto(ownerId, paused.id);
    expect(await pressDueAutos(DUE)).toBe(1);
    // An ineligible one: left to him.
    await drafted({ peer: PEER2, now: new Date(T0.getTime() + 60_000), steps: [compose('Tekshirib aytaman.', { category: 'complaint' })] });
    let panel = (await autoPanel(actorOf(ownerId), ownerId))!;
    expect(panel.config.armed).toBe(true);
    expect(panel.armedByName).toBe(`Auto egasi ${SUFFIX}`);
    expect(panel.workAccount).toBe(true);
    // DELIBERATE EDIT (fix pass B, C6): approved and still with the pump is «yuborilmoqda», never «o‘zi yubordi».
    expect(panel.today).toEqual({ sent: 0, going: 1, unclear: 0, paused: 1, waiting: 0, left: 1 });
    expect(panel.sent.find((r) => r.draftId === sent.id)).toMatchObject({ delivery: 'going', sentAt: null });
    const at = new Date();
    await db.update(agentOutbox).set({ status: 'sent', sentAt: at }).where(eq(agentOutbox.draftId, sent.id));
    panel = (await autoPanel(actorOf(ownerId), ownerId))!;
    expect(panel.today).toEqual({ sent: 1, going: 0, unclear: 0, paused: 1, waiting: 0, left: 1 });
    const row = panel.sent.find((r) => r.draftId === sent.id)!;
    expect(row).toMatchObject({ managerUserId: ownerId, text: REPLY, bad: false, chatHref: `/suhbatlar/${clientId}`, delivery: 'sent' });
    expect(row.sentAt!.getTime()).toBe(at.getTime());
    await autoFeedback(actorOf(ownerId), sent.id);
    expect((await autoPanel(actorOf(ownerId), ownerId))!.sent.find((r) => r.draftId === sent.id)!.bad).toBe(true);
    // A reader who sees only his own account's chats is shown none of another's.
    const own = await autoPanel({ id: otherId, roles: [], permissions: new Set<string>() }, ownerId);
    expect(own!.sent.some((r) => r.draftId === sent.id)).toBe(false);
  });

  it('«kutmoqda» is a LIVE reply counting down — one the chat already retired is his', async () => {
    const d = await drafted();
    expect((await autoPanel(actorOf(ownerId), ownerId))!.today).toEqual({ sent: 0, going: 0, unclear: 0, paused: 0, waiting: 1, left: 0 });
    // Retired under the waiting row (the sweep would call it gone at its due time).
    await db.update(agentDrafts).set({ status: 'superseded' }).where(eq(agentDrafts.id, d.id));
    expect((await verdictOf(d.id))!.state).toBe('waiting');
    expect((await autoPanel(actorOf(ownerId), ownerId))!.today).toEqual({ sent: 0, going: 0, unclear: 0, paused: 0, waiting: 0, left: 1 });
  });
});

describe('one migration behind — today’s behaviour', () => {
  it('no panel, no status line, «/agent auto» says «yangilanmagan», a card with no timer', async () => {
    __pretendAgentAutoBehind();
    try {
      const d = await drafted();
      expect((await payloadOf(d.id)).autoAt).toBeNull();
      expect(keys(await payloadOf(d.id))[0]).toEqual(['✅ Yuborish', '✏️ O‘zgartirish']);
      expect(await autoPanel(actorOf(ownerId), ownerId)).toBeNull();
      expect(await agentCommand(ownerId, '')).not.toContain('O‘zi yuborish');
      expect(await agentCommand(ownerId, 'auto on')).toBe('Server hali yangilanmagan — o‘zi yuborish yo‘q.');
      expect(await agentPress(ownerId, 'a', d.id, undefined)).toEqual({ toast: 'Server hali yangilanmagan — o‘zi yuborish yo‘q.' });
    } finally {
      __forgetAgentAutoReady();
    }
  });

  it('no verdict row, an ordinary card, nothing pressed, ⏸ says «yangilanmagan», his ✅ as before', async () => {
    __pretendAgentAutoBehind();
    try {
      const d = await drafted();
      expect(await verdictOf(d.id)).toBeNull();
      expect(await pressDueAutos(DUE)).toBe(0);
      expect(await stopAuto(ownerId, d.id)).toEqual({ ok: false, code: 'not_ready' });
      const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId });
      expect(r).toMatchObject({ ok: true, status: 'approved' });
      expect((await agentSweep(DUE)).autoPressed).toBe(0);
    } finally {
      __forgetAgentAutoReady();
    }
  });
});

async function outboxOf(draftId: string) {
  const [o] = await db.select().from(agentOutbox).where(eq(agentOutbox.draftId, draftId));
  return o ?? null;
}

async function draftStatus(draftId: string): Promise<string | undefined> {
  return (await db.select({ status: agentDrafts.status }).from(agentDrafts).where(eq(agentDrafts.id, draftId)))[0]?.status;
}

async function humanUntilOf(peer: bigint): Promise<Date | null> {
  const [c] = await db
    .select({ humanUntil: agentConversations.humanUntil })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, ownerId), eq(agentConversations.peerId, peer)));
  return c?.humanUntil ?? null;
}

/**
 * Fix pass A (the review of stage 2): the press itself. A stop against a claimed row (C2), a person after the
 * machine approved (C3), the hold against the card actually reaching him (C4), a disarm against an in-flight press
 * (C5) and cards counting down to a certain refusal (C8). Each test was red on b44bff74 before its fix.
 */
describe('fix pass A — ⏸ against a claimed row (C2)', () => {
  it('⏸ on a row the sweep claimed and never pressed (it died): stopped — and the reclaim never revives it', async () => {
    const d = await drafted();
    // The sweep claimed it and was killed before its press (a deploy): 'pressing', and nothing in flight.
    await db.update(agentAutoVerdicts).set({ state: 'pressing', claimedAt: DUE }).where(eq(agentAutoVerdicts.draftId, d.id));
    expect(await stopAuto(ownerId, d.id)).toEqual({ ok: true });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'pause', stoppedBy: ownerId });
    // Six minutes on, the reclaim's turn: a stopped row is no row of its.
    expect(await pressDueAutos(new Date(DUE.getTime() + 6 * 60_000))).toBe(0);
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'pause' });
    expect(await outboxOf(d.id)).toBeNull();
    expect(await draftStatus(d.id)).toBe('pending');
  });

  it('⏸ while the machine’s ✅ is in flight, before its approval: «To‘xtatildi» is true — nothing is queued', async () => {
    const d = await drafted();
    let answer: unknown = null;
    // The gate's facts ask the window first; the second ask is decideDraft's own, after the claim and the gate.
    seam.hook = { skip: 1, run: async () => void (answer = await stopAuto(ownerId, d.id)) };
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(answer).toEqual({ ok: true });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'pause' });
    expect(await outboxOf(d.id)).toBeNull();
    expect(await draftStatus(d.id)).toBe('pending');
  });

  it('⏸ on the NEXT row of the sweep’s batch while the first is being pressed stops that one', async () => {
    const a = await drafted();
    // Due a second later: the batch presses A first.
    const b = await drafted({ peer: PEER2, now: new Date(T0.getTime() + 1_000) });
    let answer: unknown = null;
    seam.hook = { skip: 1, run: async () => void (answer = await stopAuto(ownerId, b.id)) };
    expect(await pressDueAutos(new Date(DUE.getTime() + 2_000))).toBe(1);
    expect(answer).toEqual({ ok: true });
    expect((await verdictOf(a.id))!.state).toBe('pressed');
    expect(await verdictOf(b.id)).toMatchObject({ state: 'stopped', outcome: 'pause' });
    expect(await outboxOf(b.id)).toBeNull();
  });

  it('the approval itself refuses a row a stop moved: the machine’s ✅ on a stopped row writes nothing', async () => {
    const d = await drafted();
    await db.update(agentAutoVerdicts).set({ state: 'stopped', outcome: 'pause', stoppedAt: new Date(), stoppedBy: ownerId }).where(eq(agentAutoVerdicts.draftId, d.id));
    const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id), auto: true }, { actorId: null });
    expect(r).toEqual({ ok: false, code: 'auto_stopped' });
    expect(await outboxOf(d.id)).toBeNull();
    expect(await draftStatus(d.id)).toBe('pending');
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'pause' });
  });
});

describe('fix pass A — a disarm against an in-flight press (C5)', () => {
  it('«o‘chirish» committed while the machine’s ✅ is in flight: the press loses', async () => {
    const d = await drafted();
    seam.hook = { skip: 1, run: async () => void (await setAutoArmed(actorOf(ownerId), false, { actorId: ownerId })) };
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'manual' });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'disarmed' });
    expect(await outboxOf(d.id)).toBeNull();
    expect(await draftStatus(d.id)).toBe('pending');
  });

  it('«Shaxsiy raqam» chosen while the ✅ is in flight: the layer disarms and the press loses', async () => {
    const d = await drafted();
    seam.hook = { skip: 1, run: async () => void (await setWorkAccount(ownerId, false)) };
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'not_work_account' });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'disarmed' });
    expect(await outboxOf(d.id)).toBeNull();
  });

  it('the approval re-reads the layer even with no disarm written: armed no more, or not a work number → refused', async () => {
    const a = await drafted();
    // Flipped by hand under the press (no disarm, no stop): the gate read it armed, the approval reads it now.
    seam.hook = { skip: 1, run: async () => void (await db.update(agentAutoConfig).set({ armedAt: null, armedBy: null }).where(eq(agentAutoConfig.id, 1))) };
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(a.id)).toMatchObject({ state: 'refused', outcome: 'auto_disarmed' });
    expect(await outboxOf(a.id)).toBeNull();
    await armFresh();
    const b = await drafted({ peer: PEER2 });
    seam.hook = { skip: 1, run: async () => void (await db.update(tgAccounts).set({ workAccount: false }).where(eq(tgAccounts.id, accountId))) };
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(b.id)).toMatchObject({ state: 'refused', outcome: 'auto_disarmed' });
    expect(await outboxOf(b.id)).toBeNull();
  });

  it('unmarking «Ish raqami» on the agent’s account disarms the layer and gives him the waiting card back', async () => {
    const d = await drafted();
    expect(await setWorkAccount(ownerId, false)).toBe(true);
    expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'not_work_account' });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'disarmed' });
    expect(String((await payloadOf(d.id)).text)).toContain('O‘zi yuborish o‘chirildi — bu javobni o‘zingiz qaror qilasiz.');
    expect(await agentCommand(ownerId, '')).toContain('raqam «Ish raqami» emas deb belgilandi');
  });

  it('a disarm takes back the machine’s replies not yet sent — never a person’s', async () => {
    const auto = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    const mine = await drafted({ peer: PEER2 });
    // His own ✅ on the other chat's card — the person's path.
    expect(await decideDraft(actorOf(ownerId), mine.id, 'send', { digest: await cardDigestOf(mine.id) }, { actorId: ownerId })).toMatchObject({ ok: true });
    await setAutoArmed(actorOf(ownerId), false, { actorId: ownerId });
    expect(await outboxOf(auto.id)).toMatchObject({ status: 'cancelled' });
    expect((await outboxOf(auto.id))!.lastError).toMatch(/^auto_off/u);
    expect(await outboxOf(mine.id)).toMatchObject({ status: 'agent' });
    expect(String((await payloadOf(auto.id)).text)).toContain('🤖 AI o‘zi tasdiqlagan edi. ✖ Yuborilmadi — o‘zi yuborish o‘chirildi.');
  });
});

describe('fix pass A — a person after the machine pressed (C3)', () => {
  it('🙋 on the machine-approved card: the chat is his for 24 h, and its reply, not yet sent, is withdrawn', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    const r = await decideDraft(actorOf(ownerId), d.id, 'human', {}, { actorId: ownerId });
    expect(r).toMatchObject({ ok: true, withdrawn: { total: 1, own: 0 } });
    expect(await outboxOf(d.id)).toMatchObject({ status: 'cancelled' });
    expect((await humanUntilOf(PEER))!.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  });

  it('🙋 once the machine’s reply went: the chat is still his — and the press says the reply already went', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    await db.update(agentOutbox).set({ status: 'sent', sentAt: new Date() }).where(eq(agentOutbox.draftId, d.id));
    const press = await agentPress(ownerId, 'h', d.id, undefined);
    expect(press.toast).toBe('🙋 Suhbat 24 soat sizniki — AI javobi allaqachon ketgan');
    expect((await humanUntilOf(PEER))!.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(await outboxOf(d.id)).toMatchObject({ status: 'sent' });
  });

  it('❌ on the machine-approved card cancels that reply; once it is being sent or went — «kech», in words', async () => {
    const a = await drafted();
    const b = await drafted({ peer: PEER2 });
    expect(await pressDueAutos(DUE)).toBe(2);
    expect(await agentPress(ownerId, 'r', a.id, undefined)).toMatchObject({ toast: '❌ Bekor qilindi — javob mijozga ketmaydi' });
    expect(await outboxOf(a.id)).toMatchObject({ status: 'cancelled', lastError: CANCELLED_BY_HOLDER });
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'agent_outbox'), eq(auditLog.entityId, (await outboxOf(a.id))!.id)));
    expect(audit).toMatchObject({ actorId: ownerId, action: 'status_change' });
    // The card says it never left, and the panel no longer lists it as sent — it was his to decide.
    expect(String((await payloadOf(a.id)).text)).toContain('🤖 AI o‘zi tasdiqlagan edi. ✖ Yuborilmadi — o‘zingiz qaytarib oldingiz.');
    const panel = (await autoPanel(actorOf(ownerId), ownerId))!;
    expect(panel.sent.map((r) => r.draftId)).toEqual([b.id]);
    // DELIBERATE EDIT (fix pass B, C6): b is still with the pump — on its way, not yet «o‘zi yubordi».
    expect(panel.today).toEqual({ sent: 0, going: 1, unclear: 0, paused: 0, waiting: 0, left: 1 });
    // B: the listener has read the customer's line already — too late to take it back from here.
    await db.update(agentOutbox).set({ readDone: true }).where(eq(agentOutbox.draftId, b.id));
    expect(await decideDraft(actorOf(ownerId), b.id, 'reject', {}, { actorId: ownerId })).toEqual({ ok: false, code: 'auto_sending' });
    expect(await agentPress(ownerId, 'r', b.id, undefined)).toEqual({ toast: 'Kech — javob yuborilmoqda.' });
    await db.update(agentOutbox).set({ status: 'sent', sentAt: new Date() }).where(eq(agentOutbox.draftId, b.id));
    expect(await decideDraft(actorOf(ownerId), b.id, 'reject', {}, { actorId: ownerId })).toEqual({ ok: false, code: 'auto_sent' });
    expect(await agentPress(ownerId, 'r', b.id, undefined)).toEqual({ toast: 'Kech — javob yuborildi.' });
    expect(await outboxOf(b.id)).toMatchObject({ status: 'sent' });
  });

  it('✅ and ✏️ on the machine-approved card: «kech», naming «❌ Bekor qilish»', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    expect(await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId })).toEqual({
      ok: false,
      code: 'auto_pressed',
    });
    expect(await decideDraft(actorOf(ownerId), d.id, 'edit', {}, { actorId: ownerId })).toEqual({ ok: false, code: 'auto_pressed' });
    expect((await agentPress(ownerId, 'e', d.id, undefined)).toast).toContain('«❌ Bekor qilish»');
    expect(await stopAuto(ownerId, d.id)).toEqual({ ok: false, code: 'pressed' });
    expect(await outboxOf(d.id)).toMatchObject({ status: 'agent' });
  });

  it('the pressed card offers «❌ Bekor qilish» and «🙋» while its reply waits — only 👎 once it went', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    const p = await payloadOf(d.id);
    // DELIBERATE EDIT (§3.1): «📝 Tuzatish» (`ag:l`) rides every card whose words are the machine's.
    expect(keys(p)).toEqual([['❌ Bekor qilish', '🙋 Suhbat meniki'], ['👎 Xato edi'], ['📝 Tuzatish']]);
    expect((buttonsFor('AgentDraft', p) ?? []).flat().map((b) => ('callback_data' in b ? b.callback_data : ''))).toEqual([
      `ag:r:${d.id}`,
      `ag:h:${d.id}`,
      `ag:f:${d.id}`,
      `ag:l:${d.id}`,
    ]);
    await db.update(agentOutbox).set({ status: 'sent', sentAt: new Date() }).where(eq(agentOutbox.draftId, d.id));
    const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
    await refreshAgentCard(d.id);
    expect(keys(await payloadOf(d.id))).toEqual([['👎 Xato edi'], ['📝 Tuzatish']]);
  });

  it('after a PERSON’s own ✅, ❌ and 🙋 still answer «faol emas» — the human path is today’s', async () => {
    const d = await drafted();
    expect(await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId })).toMatchObject({ ok: true });
    expect(await decideDraft(actorOf(ownerId), d.id, 'reject', {}, { actorId: ownerId })).toMatchObject({ ok: false, code: 'not_live' });
    expect(await decideDraft(actorOf(ownerId), d.id, 'human', {}, { actorId: ownerId })).toMatchObject({ ok: false, code: 'not_live' });
    expect(await outboxOf(d.id)).toMatchObject({ status: 'agent' });
    expect(await humanUntilOf(PEER)).toBeNull();
  });
});

describe('fix pass A — the hold counts from the card reaching him (C4)', () => {
  it('a card that never reached him is not pressed: the timer waits for the card, says so, and runs from its arrival', async () => {
    const d = await drafted({ shown: null });
    expect(await pressDueAutos(DUE)).toBe(0);
    let v = await verdictOf(d.id);
    expect(v).toMatchObject({ state: 'waiting', outcome: 'unseen' });
    expect(v!.dueAt!.getTime()).toBe(DUE.getTime() + 60_000);
    expect(await outboxOf(d.id)).toBeNull();
    let p = await payloadOf(d.id);
    expect(String(p.text)).toContain('⏱ Karta Telegramingizga hali yetib bormadi');
    // ⏸ stays on it: the card counts down still.
    expect(keys(p)[0]).toEqual(['⏸ To‘xtat', '✅ Hozir yubor']);
    // It lands in his Telegram half a minute after its first due time: the hold runs from there.
    const landed = new Date(DUE.getTime() + 30_000);
    await shownAt(d.id, landed);
    expect(await pressDueAutos(new Date(DUE.getTime() + 61_000))).toBe(0);
    v = await verdictOf(d.id);
    expect(v).toMatchObject({ state: 'waiting', outcome: null });
    expect(v!.dueAt!.getTime()).toBe(landed.getTime() + HOLD_MS);
    p = await payloadOf(d.id);
    expect(p.autoAt).toBe(new Date(landed.getTime() + HOLD_MS).toISOString());
    expect(String(p.text)).toMatch(/⏱ \d\d:\d\d da o‘zi ketadi/u);
    expect(await pressDueAutos(new Date(landed.getTime() + HOLD_MS + 1_000))).toBe(1);
    expect((await verdictOf(d.id))!.state).toBe('pressed');
  });

  it('a re-pointed card whose edit did not land: ⏸ on the old draft stops the chat’s live reply — and neither goes', async () => {
    const a = await drafted();
    const t1 = new Date(T0.getTime() + 30_000);
    // The chat's card row now names B — and his Telegram still shows A (the edit never landed).
    const b = await drafted({ now: t1, shown: null });
    expect(await draftStatus(a.id)).toBe('superseded');
    expect(await agentPress(ownerId, 'a', a.id, undefined)).toEqual({ toast: AUTO_STOPPED_TOAST });
    expect(await verdictOf(b.id)).toMatchObject({ state: 'stopped', outcome: 'pause', stoppedBy: ownerId });
    expect((await verdictOf(a.id))!.state).toBe('gone');
    expect(await pressDueAutos(new Date(t1.getTime() + HOLD_MS + 1_000))).toBe(0);
    expect(await outboxOf(b.id)).toBeNull();
  });

  it('⏸ on a dead card with no live reply in the chat says it will not go — never «To‘xtatildi»', async () => {
    const a = await drafted();
    await db.update(agentDrafts).set({ status: 'expired' }).where(eq(agentDrafts.id, a.id));
    expect(await stopAuto(ownerId, a.id)).toEqual({ ok: false, code: 'not_waiting' });
    expect((await verdictOf(a.id))!.state).toBe('gone');
  });

  it('with no ⏸: the re-pointed reply is pressed only once an edit put ITS text on his screen, a hold later', async () => {
    await drafted();
    const t1 = new Date(T0.getTime() + 30_000);
    const b = await drafted({ now: t1, shown: null });
    const dueB = new Date(t1.getTime() + HOLD_MS + 1_000);
    process.env.TELEGRAM_BOT_TOKEN = 'TEST:TOKEN';
    let editOk = false;
    let edits = 0;
    __setTelegramTransport(async (url) => {
      if (url.endsWith('/editMessageText')) edits += 1;
      return editOk
        ? new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })
        : new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: something went wrong' }), { status: 400 });
    });
    // Telegram refuses the edit: his screen still shows A, and B waits.
    expect(await pressDueAutos(dueB)).toBe(0);
    expect(edits).toBeGreaterThan(0);
    expect(await verdictOf(b.id)).toMatchObject({ state: 'waiting', outcome: 'unseen' });
    expect(((await payloadOf(b.id)).shown as { draftId: string }).draftId).not.toBe(b.id);
    // The next redraw lands: his screen shows B from that moment, and the hold runs from it.
    editOk = true;
    const next = new Date(dueB.getTime() + 60_000);
    expect(await pressDueAutos(next)).toBe(0);
    expect((await payloadOf(b.id)).shown).toEqual({ draftId: b.id, at: next.toISOString() });
    const v = await verdictOf(b.id);
    expect(v).toMatchObject({ state: 'waiting', outcome: null });
    expect(v!.dueAt!.getTime()).toBe(next.getTime() + HOLD_MS);
    expect(await pressDueAutos(new Date(next.getTime() + HOLD_MS + 1_000))).toBe(1);
    expect(await outboxOf(b.id)).toMatchObject({ status: 'agent' });
  });
});

describe('the money clause by OUTCOME (0148, spec §1.1, §1.4) — on a real run, its stored tool calls and the press', () => {
  const answers = async (question: string, steps: { name: string; input: Record<string, unknown> }[]) => {
    const anchor = await inbound(question);
    const out = await handleInbound(job(anchor), { callModel: scripted(steps), now: () => T0 });
    expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
    const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, (out as { draftId: string }).draftId));
    const [run] = await db.select({ toolCalls: agentRuns.toolCalls }).from(agentRuns).where(eq(agentRuns.id, d!.runId!));
    return { d: d!, toolCalls: run!.toolCalls };
  };

  it('below the minimum is an ordinary reply: the tool’s own «no price» is stored with the run, read back at the press, and it goes', async () => {
    const { d, toolCalls } = await answers('Yiwudan 0.5 kub 50 kg kiyim bor, narxi qancha?', [
      { name: 'yolkira_estimate', input: { weight_ref: 'w1', volume_ref: 'v1' } },
      compose('Kompaniya mashina bilan eng kamida 1 kub yoki 100 kg yuk qabul qiladi.', { category: 'qualification' }),
    ]);
    expect(toolCalls).toEqual([expect.objectContaining({ name: 'yolkira_estimate', ok: true, estimate: false })]);
    expect(await verdictOf(d.id)).toMatchObject({ eligible: true, state: 'waiting', reasons: [] });
    await shownAt(d.id, T0);
    // The press reads the run's STORED calls (`toolCallsOf`) — a flag the run did not store would read as a price.
    expect(await pressDueAutos(DUE)).toBe(1);
    expect((await verdictOf(d.id))!.state).toBe('pressed');
  });

  it('a priced truck estimate names its tool on the ledger and KEEPS its figure (§1.3) — with «Narx» ticked it is no longer «money»', async () => {
    await db.update(agentAutoConfig).set({ categories: ['greeting', 'qualification', 'faq', 'status', 'price'] }).where(eq(agentAutoConfig.id, 1));
    // DELIBERATE EDIT (K2, spec §1.3): the run now stores the figure it quoted, which K1's version of this test said
    // it did not yet — so the money clause admits the quote, and what is left is whatever the tariff's ✅ says (the
    // price that goes by itself is pinned below, «the price that goes by itself»).
    const { d, toolCalls } = await answers("Yiwudan Toshkentga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", [
      { name: 'yolkira_estimate', input: { weight_ref: 'w1', volume_ref: 'v1' } },
      compose("5 kub, 1000 kg yukingiz uchun Toshkentgacha yo'lkira taxminan 800 $ bo'ladi. Boj va QQS alohida hisoblanadi.", {
        category: 'price',
      }),
    ]);
    expect(toolCalls).toEqual([expect.objectContaining({ name: 'yolkira_estimate', ok: true, estimate: true })]);
    const ledger = (d.policy as { ledger: Record<string, unknown>[] }).ledger;
    expect(ledger).toContainEqual(expect.objectContaining({ kind: 'money', origin: 'tool', tool: 'yolkira_estimate', role: 'total' }));
    const estimates = (d.policy as { memory: { estimates: unknown[] } }).memory.estimates;
    expect(estimates).toEqual([expect.objectContaining({ tool: 'yolkira_estimate', kg: 1000, m3: 5, total: 800, rate: 160, unit: 'm3' })]);
    expect((await verdictOf(d.id))!.reasons).not.toContain('money');
  });

  it('a REFUSED estimate makes the reply money, whatever it says (the model’s price after a refusal is nobody’s)', async () => {
    // No weight reference: the tool refuses (`og'irlik havolasi yo'q`).
    const { d, toolCalls } = await answers('Yiwudan yuk bor, narxi qancha?', [
      { name: 'yolkira_estimate', input: { weight_ref: 'w9', volume_ref: 'v9' } },
      compose('Yukingiz necha kub va necha kg?', { category: 'qualification' }),
    ]);
    expect(toolCalls).toEqual([expect.objectContaining({ name: 'yolkira_estimate', ok: false, estimate: false })]);
    expect((await verdictOf(d.id))!.reasons).toEqual(['money']);
  });
});

describe('fix pass A — no card counts down to a certain refusal (C8)', () => {
  it('the daily cap counts the replies still counting down: one a day — the second card is ordinary from its first second', async () => {
    await db.update(agentAutoConfig).set({ perDay: 1 }).where(eq(agentAutoConfig.id, 1));
    const first = await drafted();
    expect((await verdictOf(first.id))!.state).toBe('waiting');
    const second = await drafted({ peer: PEER2 });
    expect(await verdictOf(second.id)).toMatchObject({ eligible: false, reasons: ['daily_cap'] });
    expect((await payloadOf(second.id)).autoAt).toBeNull();
  });

  it('…never the chat’s own live reply — the new draft supersedes it, and counts in its place', async () => {
    await db.update(agentAutoConfig).set({ perDay: 1 }).where(eq(agentAutoConfig.id, 1));
    const first = await drafted();
    const again = await drafted({ now: new Date(T0.getTime() + 30_000) });
    expect(await draftStatus(first.id)).toBe('superseded');
    expect(await verdictOf(again.id)).toMatchObject({ eligible: true, state: 'waiting' });
  });

  it('the CRM’s send switch off: refused at the scheduling, in words', async () => {
    await setSetting('tg_sending_enabled', false, ownerId);
    try {
      const d = await drafted();
      expect(await verdictOf(d.id)).toMatchObject({ eligible: false, reasons: ['sending_disabled'] });
      expect((await payloadOf(d.id)).autoAt).toBeNull();
    } finally {
      await setSetting('tg_sending_enabled', true, ownerId);
    }
  });

  it('a listener still catching up: refused at the scheduling', async () => {
    await stampAgentPump(accountId, false);
    expect(await verdictOf((await drafted()).id)).toMatchObject({ eligible: false, reasons: ['listener_behind'] });
  });

  it('the agent’s day of sends: the replies counting down are spent from it', async () => {
    // Started an hour before T0, with no sends of his own before it: the first day's ceiling is ONE send.
    await db.update(agentConfig).set({ startedAt: new Date(T0.getTime() - 3_600_000) }).where(eq(agentConfig.id, 1));
    const first = await drafted();
    expect((await verdictOf(first.id))!.state).toBe('waiting');
    const second = await drafted({ peer: PEER2 });
    expect(await verdictOf(second.id)).toMatchObject({ eligible: false, reasons: ['budget_spent'] });
  });
});

/** The agent's account as the listener's pump names it — its alarms name the manager (crm account-alarm). */
const alarmAccount = () => ({ id: accountId, managerUserId: ownerId, managerName: `Auto egasi ${SUFFIX}` });

describe('fix pass B — what he sees and presses (C1 C6 C7 C9 C10)', () => {
  it('C1: the page’s ✏️ stops the countdown on the server BEFORE its box opens — nothing is pressed while he types', async () => {
    const d = await drafted();
    expect(await stopAutoForEdit(otherId, d.id)).toEqual({ ok: false, code: 'not_account_holder' });
    expect((await verdictOf(d.id))!.state).toBe('waiting');
    expect(await stopAutoForEdit(ownerId, d.id)).toEqual({ ok: true, stopped: true });
    expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'owner_edit', stoppedBy: ownerId });
    // The card is his ordinary card again, at once — no timer, no ⏸.
    expect((await payloadOf(d.id)).autoAt).toBeNull();
    // He types for minutes; the sweep comes due and presses nothing; his «Saqlash» lands.
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await submitOwnText(actorOf(ownerId), d.id, 'Ha, olib kelamiz. Yukingiz nima?', { actorId: ownerId })).toMatchObject({ ok: true });
    expect(await outboxOf(d.id)).toBeNull();
  });

  it('C1: ✏️ once the machine pressed says «kech» — the box stays shut; a card that never counted down opens as always', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    expect(await stopAutoForEdit(ownerId, d.id)).toEqual({ ok: false, code: 'pressed' });
    await db.update(agentOutbox).set({ status: 'sent', sentAt: new Date() }).where(eq(agentOutbox.draftId, d.id));
    expect(await stopAutoForEdit(ownerId, d.id)).toEqual({ ok: false, code: 'sent' });
    // Never counted down (a complaint): nothing to stop, nothing written, the box opens.
    const plain = await drafted({ peer: PEER2, steps: [compose('Tekshirib aytaman.', { category: 'complaint' })] });
    expect(await stopAutoForEdit(ownerId, plain.id)).toEqual({ ok: true, stopped: false });
    expect(await verdictOf(plain.id)).toMatchObject({ eligible: false, state: null });
  });

  it('C1: the page’s ✏️ button asks the server first and opens its box only on «ok» (agent-ui wire)', () => {
    const ui = readFileSync('src/app/(protected)/suhbatlar/ai/agent-ui.tsx', 'utf8');
    const edit = ui.slice(ui.indexOf('data-testid="agent-edit"'), ui.indexOf('data-testid="agent-reject"'));
    // The box is opened by the server's «ok» alone — on the card's words as the server read them — and its closing
    // tells the server too: the half hour it held the reply for is over (review F2a).
    expect(edit).toMatch(/run\(\s*\(\) => agentEditOpenAction\(draftId\),\s*\(res\) => \{[^}]*setEditing\(true\);\s*\}/u);
    expect(edit.match(/setEditing\(true\)/gu)).toHaveLength(1);
    expect(edit).toMatch(/setEditing\(false\);\s*run\(\(\) => agentEditCloseAction\(draftId\)\);/u);
    expect(edit).not.toMatch(/setEditing\(\(was\) => !was\)/u);
    const actions = readFileSync('src/modules/wms/agent/web-actions.ts', 'utf8');
    const open = actions.slice(actions.indexOf('export async function agentEditOpenAction'));
    expect(open.slice(0, open.indexOf('\n}\n'))).toMatch(/stopAutoForEdit\(actor\.id, draftId\)/u);
  });

  it('C6: «o‘zi yubordi» counts and lists only what went; on its way, unknown and never-left are each said as they are', async () => {
    const a = await drafted();
    const b = await drafted({ peer: PEER2 });
    expect(await pressDueAutos(DUE)).toBe(2);
    await db.update(agentOutbox).set({ status: 'unknown', lastError: 'timeout' }).where(eq(agentOutbox.draftId, a.id));
    const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
    await refreshAgentCard(a.id);
    expect(String((await payloadOf(a.id)).text)).toContain('🤖 AI o‘zi tasdiqladi. ❓ Yuborildimi — noma’lum.');
    let panel = (await autoPanel(actorOf(ownerId), ownerId))!;
    expect(panel.today).toEqual({ sent: 0, going: 1, unclear: 1, paused: 0, waiting: 0, left: 0 });
    expect(Object.fromEntries(panel.sent.map((r) => [r.draftId, r.delivery]))).toEqual({ [a.id]: 'unclear', [b.id]: 'going' });
    // Telegram refuses b: never left — his, not listed, and the card never says «yuborildi».
    await db.update(agentOutbox).set({ status: 'failed', lastError: 'USER_PRIVACY_RESTRICTED' }).where(eq(agentOutbox.draftId, b.id));
    await refreshAgentCard(b.id);
    expect(String((await payloadOf(b.id)).text)).toMatch(/^.*🤖 AI o‘zi tasdiqlagan edi\. ⚠️ Yuborilmadi/mu);
    expect(String((await payloadOf(b.id)).text)).not.toContain('O‘zi yuborildi');
    panel = (await autoPanel(actorOf(ownerId), ownerId))!;
    expect(panel.today).toEqual({ sent: 0, going: 0, unclear: 1, paused: 0, waiting: 0, left: 1 });
    expect(panel.sent.map((r) => r.draftId)).toEqual([a.id]);
  });

  it('C7: a purged chat’s pressed card offers no 👎, and a stale 👎 says the reply is not found — never «o‘zi yuborilmagan»', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    await db.update(agentOutbox).set({ status: 'sent', sentAt: new Date() }).where(eq(agentOutbox.draftId, d.id));
    const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
    await refreshAgentCard(d.id);
    // DELIBERATE EDIT (§3.1): the sent card's «📝 Tuzatish» — gone with the purge, like 👎.
    expect(keys(await payloadOf(d.id))).toEqual([['👎 Xato edi'], ['📝 Tuzatish']]);
    await purgeAgentChat(ownerId, PEER);
    const p = await payloadOf(d.id);
    expect(p).toMatchObject({ live: false, autoSent: false, autoBad: false, autoAt: null, teach: false });
    expect(buttonsFor('AgentDraft', p)).toBeNull();
    // A keyboard Telegram did not take back (the edit failed): its press says what is true.
    expect(await agentPress(ownerId, 'f', d.id, undefined)).toEqual({ toast: 'Bu javob topilmadi.' });
  });

  it('C9: armed on a number that is not «Ish raqami» (another writer than the switch) — the panel and «/agent» say nothing can go', async () => {
    await db.update(tgAccounts).set({ workAccount: false }).where(eq(tgAccounts.id, accountId));
    const panel = (await autoPanel(actorOf(ownerId), ownerId))!;
    expect(panel).toMatchObject({ workAccount: false, config: { armed: true } });
    expect(await autoStatusLine(ownerId, DUE)).toBe(
      '🤖 O‘zi yuborish: yoqilgan (bugun 0/30) — ⚠ raqam «Ish raqami» emas, hech qaysi javob o‘zi ketmaydi. O‘chirish: /agent auto off',
    );
    // …and off on such a number, the status says what to do first — before «/agent auto on» refuses.
    await setAutoArmed(actorOf(ownerId), false, { actorId: ownerId });
    expect(await autoStatusLine(ownerId, DUE)).toBe(
      '🤖 O‘zi yuborish: o‘chiq — oxirgi marta: qo‘lda o‘chirildi. Yoqish uchun avval «Telegram ulash» sahifasida raqamni «Ish raqami» deb belgilang',
    );
    await db.update(tgAccounts).set({ workAccount: true }).where(eq(tgAccounts.id, accountId));
    expect(await autoStatusLine(ownerId, DUE)).toContain('. Yoqish: /agent auto on');
    expect((await autoPanel(actorOf(ownerId), ownerId))!.workAccount).toBe(true);
  });

  it('C9: the page says why it cannot arm BEFORE the press, and offers no button then (page + agent-ui wire)', () => {
    const page = readFileSync('src/app/(protected)/suhbatlar/ai/page.tsx', 'utf8');
    expect(page).toMatch(/\{c\.armed && !auto\.workAccount && \(/u);
    expect(page).toMatch(/tone=\{c\.armed \? \(auto\.workAccount \? 'text-good' : 'text-warn'\) : 'text-ink-700'\}/u);
    // DELIBERATE EDIT (2026-11-15): the hint follows who may ARM — the holder, or a super_admin on the AI seat.
    expect(page).toMatch(/\{!c\.armed && mayArm && !auto\.workAccount && \(/u);
    expect(page).toMatch(/mayArm=\{holder \|\| \(superAdmin && seat\.state === 'holds'\)\}/u);
    // The kinds and the daily count: the holder's or any super_admin's (`mayTuneAuto`).
    expect(page).toMatch(/mayTune=\{holder \|\| superAdmin\}/u);
    expect(page).toMatch(/<AutoCategoriesForm\s+current=\{c\.categories\}\s+editable=\{mayTune\}/u);
    expect(page).toMatch(/<AutoPerDayForm current=\{c\.perDay\} editable=\{mayTune\}/u);
    // DELIBERATE EDIT (stage 1a kernel, J26): the confidence floor's box left the page with its words — the gate stops
    // reading the floor (P1 deletes the rule, its writer and its action; STAGE-0-1A.md §4.2).
    expect(page).not.toMatch(/<AutoConfidenceForm/u);
    expect(page).toMatch(/armBlocked=\{!running \|\| !auto\.workAccount\}/u);
    const ui = readFileSync('src/app/(protected)/suhbatlar/ai/agent-ui.tsx', 'utf8');
    const arm = ui.slice(ui.indexOf('data-testid="agent-auto-arm"') - 200, ui.indexOf('data-testid="agent-auto-arm"') + 200);
    expect(arm).toMatch(/disabled=\{pending \|\| armBlocked\}/u);
    expect(arm).toMatch(/if \(armBlocked\) return;/u);
  });

  it('C10: each machine «off» stays said as its own reason — a block is never «Telegram akkaunti cheklandi»', async () => {
    const said: Record<string, string> = {};
    for (const reason of ['account_paused', 'flood_repeat', 'blocks', 'telegram_notice'] as const) {
      await agentOn();
      await armFresh();
      expect(await forceAgentOff(reason)).not.toBeNull();
      expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: `forced: ${reason}` });
      said[reason] = (await autoStatusLine(ownerId, DUE))!;
    }
    expect(said.account_paused).toContain('oxirgi marta: Telegram akkauntni chekladi');
    expect(said.flood_repeat).toContain('oxirgi marta: 24 soat ichida Telegram ikki marta kutishni buyurdi');
    expect(said.blocks).toContain('oxirgi marta: 7 kun ichida ikki mijoz akkauntni bloklagan');
    expect(said.telegram_notice).toContain('oxirgi marta: Telegramning xizmat akkaunti (777000) xabar yubordi');
    for (const r of ['flood_repeat', 'blocks', 'telegram_notice']) expect(said[r], r).not.toMatch(/chekla/u);
  });

  it('C10: the second block of the week — the agent’s own «off» lands first, and the record says customers blocked it', async () => {
    // A reply HE sent, refused by a customer who blocked us: one block, nothing the machine pressed.
    const his = await drafted({ peer: PEER2, steps: [compose('Tekshirib aytaman.', { category: 'complaint' })] });
    expect(await decideDraft(actorOf(ownerId), his.id, 'send', { digest: await cardDigestOf(his.id) }, { actorId: ownerId })).toMatchObject({ ok: true });
    const blocked = { kind: 'failed' as const, reason: 'USER_IS_BLOCKED', error: { kind: 'recipient_final' as const, code: 'USER_IS_BLOCKED' }, markUnread: false };
    await applyAgentOutcome((await agentRowById((await outboxOf(his.id))!.id))!, blocked, alarmAccount(), DUE);
    expect((await readAutoConfig())!.armed).toBe(true);
    // The machine's reply meets the second: `agentBlocked` switches the agent off before the step-down asks.
    const auto = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    await applyAgentOutcome((await agentRowById((await outboxOf(auto.id))!.id))!, blocked, alarmAccount(), DUE);
    expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'forced: blocks' });
    expect(await autoStatusLine(ownerId, DUE)).toContain('oxirgi marta: 7 kun ichida ikki mijoz akkauntni bloklagan — AI sotuvchi o‘zi o‘chdi');
  });
});

describe('fix pass B — the tests the review found missing (TESTS-1…6)', () => {
  // DELIBERATE EDIT (stage 1a §6.2): the streak is deleted — two machine replies the pump SENT, a robot's line, his own
  // line: none of them decides the third reply any more (the loop detector, P2, takes the slot).
  describe('no streak since stage 1a, as production writes the chat (TESTS-1, re-aimed)', () => {
    const WORDS = ['birinchi', 'ikkinchi', 'uchinchi'];
    const tag = SUFFIX.split('').map((d) => 'abcdefghij'[Number(d)]).join('');
    /** Each reply its own words and each question its own line: the echo keeps every sent reply, and a repeat is refused. */
    function say(i: number) {
      while ((msgSeq + 1n) % BigInt(QUESTIONS.length) !== BigInt(i)) msgSeq += 1n;
      return [compose(`${WORDS[i]} javob: Xitoydan olib kelamiz. Qanday yuk ${tag}?`)];
    }
    /** The pump sends it — `applyAgentOutcome`'s own 'sent': the outbox row, then the thread's copy (`recordSent`). */
    async function pumpSends(draftId: string, at: Date) {
      msgSeq += 1n;
      await applyAgentOutcome((await agentRowById((await outboxOf(draftId))!.id))!, { kind: 'sent', tgMessageId: msgSeq }, alarmAccount(), at);
    }
    /** Two machine replies, each pressed and SENT; returns when the third arrives. */
    async function twoAutos(): Promise<Date> {
      let at = T0;
      for (let i = 0; i < 2; i++) {
        const d = await drafted({ now: at, steps: say(i) });
        expect(await pressDueAutos(new Date(at.getTime() + HOLD_MS + 1_000))).toBe(1);
        await pumpSends(d.id, new Date(at.getTime() + HOLD_MS + 30_000));
        expect(await outboxOf(d.id)).toMatchObject({ status: 'sent' });
        at = new Date(at.getTime() + 5 * 60_000);
      }
      return at;
    }

    it('two replies the pump SENT — each echoed into the chat — and the third goes by itself too', async () => {
      const at = await twoAutos();
      const echoes = await db.select().from(tgMessages).where(and(eq(tgMessages.peerId, PEER), eq(tgMessages.direction, 'out')));
      expect(echoes).toHaveLength(2);
      expect(await verdictOf((await drafted({ now: at, steps: say(2) })).id)).toMatchObject({ eligible: true, reasons: [], state: 'waiting' });
    });

    it('the account’s Business robot after them changes nothing either', async () => {
      const at = await twoAutos();
      msgSeq += 1n;
      const [robot] = await db
        .insert(tgMessages)
        .values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'out', body: 'Ish vaqtimiz 9:00 dan', sentAt: new Date(at.getTime() - 120_000) })
        .returning({ id: tgMessages.id });
      await db.execute(sql`INSERT INTO tg_message_flags (message_id, auto_sent) VALUES (${robot!.id}::uuid, true)
                             ON CONFLICT (message_id) DO UPDATE SET auto_sent = true`);
      expect(await verdictOf((await drafted({ now: at, steps: say(2) })).id)).toMatchObject({ eligible: true, reasons: [], state: 'waiting' });
    });

    it('a line he wrote from his phone after them resets it', async () => {
      await db.update(agentConfig).set({ humanPauseMin: 1 }).where(eq(agentConfig.id, 1));
      const at = await twoAutos();
      msgSeq += 1n;
      // After both presses and both sends — never the AI's echo, never the robot.
      await db
        .insert(tgMessages)
        .values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'out', body: 'Men o‘zim yozdim', sentAt: new Date(at.getTime() - 120_000) });
      const next = new Date(at.getTime() + 5 * 60_000);
      expect(await verdictOf((await drafted({ now: next, steps: say(2) })).id)).toMatchObject({ eligible: true, reasons: [], state: 'waiting' });
    });
  });

  describe('the gate’s facts read from the database (TESTS-2)', () => {
    it('a photo in the customer’s burst: refused «media» at the scheduling', async () => {
      msgSeq += 1n;
      await db
        .insert(tgMessages)
        .values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: msgSeq, direction: 'in', body: null, hasMedia: true, sentAt: new Date(T0.getTime() - 90_000) });
      expect(await verdictOf((await drafted()).id)).toMatchObject({ eligible: false, reasons: ['media'], state: null });
    });

    it('…and at the press: a photo that reached the chat late, inside the burst the reply answers', async () => {
      const d = await drafted();
      await db
        .insert(tgMessages)
        .values({ clientId, managerUserId: ownerId, peerId: PEER, tgMessageId: d.anchorTgMessageId - 1n, direction: 'in', body: null, hasMedia: true, sentAt: new Date(T0.getTime() - 90_000) });
      expect(await pressDueAutos(DUE)).toBe(0);
      expect(await verdictOf(d.id)).toMatchObject({ state: 'refused', reasons: ['media'] });
    });

    it('a chat on a lead the client-finding agent found: refused «prospect»', async () => {
      const peer = OTHERS[0]!;
      msgSeq += 1n;
      await db.insert(tgMessages).values({
        clientId: null,
        leadId: prospectLeadId,
        managerUserId: ownerId,
        peerId: peer,
        tgMessageId: msgSeq,
        direction: 'in',
        body: 'Assalomu alaykum, yuk olib kelasizmi?',
        sentAt: new Date(T0.getTime() - 60_000),
      });
      const out = await handleInbound(job(msgSeq, peer), { callModel: scripted([compose()]), now: () => T0 });
      expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
      expect(await verdictOf((out as { draftId: string }).draftId)).toMatchObject({ eligible: false, reasons: ['prospect'], state: null });
    });

    it('money the STORED policy carries — a money figure in its ledger, an estimate in its memory: refused «money» at the press', async () => {
      // An estimate with no figure of it in the reply is `money_unread` besides (0148 fix): the price was not said, or
      // nothing could read it.
      const cases: [Record<string, unknown>, string[]][] = [
        [{ ledger: [{ kind: 'money', raw: '110 $' }] }, ['money']],
        // The patch replaces the whole memory, so no customer's language is stored with it either: «language» too (fix
        // pass 6 — a draft whose customer's language is unknown never goes by itself).
        [{ memory: { hasEstimate: true } }, ['money', 'money_unread', 'language']],
      ];
      for (const [policyPatch, reasons] of cases) {
        await clearChats();
        const d = await drafted();
        await db
          .update(agentDrafts)
          .set({ policy: { ...(d.policy as Record<string, unknown>), ...policyPatch } })
          .where(eq(agentDrafts.id, d.id));
        expect(await pressDueAutos(DUE), JSON.stringify(policyPatch)).toBe(0);
        expect(await verdictOf(d.id), JSON.stringify(policyPatch)).toMatchObject({ state: 'refused', reasons });
      }
    });

    it('the agent now speaks from another account than the draft’s: refused «agent_off» at the press', async () => {
      const d = await drafted();
      await db.update(agentConfig).set({ ownerUserId: otherId, sessionExclusiveBy: otherId }).where(eq(agentConfig.id, 1));
      expect(await pressDueAutos(DUE)).toBe(0);
      expect(await verdictOf(d.id)).toMatchObject({ state: 'refused', reasons: ['agent_off'] });
    });
  });

  describe('the Tashkent day (TESTS-3)', () => {
    const yday = (d: Date) => new Date(d.getTime() - 86_400_000);

    it('a press yesterday counts toward neither today’s cap nor «bugun» — and today’s does', async () => {
      await db.update(agentAutoConfig).set({ perDay: 1 }).where(eq(agentAutoConfig.id, 1));
      const y = await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      // That press happened the day before — the row as production holds one.
      await db.update(agentAutoVerdicts).set({ pressedAt: yday(DUE), createdAt: yday(T0) }).where(eq(agentAutoVerdicts.draftId, y.id));
      expect(await autoStatusLine(ownerId, DUE)).toContain('(bugun 0/1)');
      const today = await drafted({ peer: PEER2, now: new Date(T0.getTime() + 60_000) });
      expect(await verdictOf(today.id)).toMatchObject({ eligible: true, state: 'waiting' });
      expect(await pressDueAutos(new Date(DUE.getTime() + 60_000))).toBe(1);
      expect(await autoStatusLine(ownerId, DUE)).toContain('(bugun 1/1)');
    });

    it('the panel’s «bugun» is today’s rows only', async () => {
      const y = await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      await db.update(agentAutoVerdicts).set({ pressedAt: yday(DUE), createdAt: yday(T0) }).where(eq(agentAutoVerdicts.draftId, y.id));
      await drafted({ peer: PEER2 });
      expect((await autoPanel(actorOf(ownerId), ownerId, DUE))!.today).toEqual({ sent: 0, going: 0, unclear: 0, paused: 0, waiting: 1, left: 0 });
    });
  });

  describe('the step-downs’ seven days (TESTS-4)', () => {
    const DAY = 86_400_000;

    it('👎: one older than a week does not count — the second inside it does', async () => {
      const a = await drafted();
      const b = await drafted({ peer: PEER2 });
      expect(await pressDueAutos(DUE)).toBe(2);
      expect(await autoFeedback(actorOf(ownerId), a.id, DUE)).toEqual({ ok: true, disarmed: false });
      await db.update(agentAutoVerdicts).set({ feedbackAt: new Date(DUE.getTime() - 8 * DAY) }).where(eq(agentAutoVerdicts.draftId, a.id));
      expect(await autoFeedback(actorOf(ownerId), b.id, DUE)).toEqual({ ok: true, disarmed: false });
      expect((await readAutoConfig())!.armed).toBe(true);
    });

    it('👎: six days back is inside the week — two disarm', async () => {
      const a = await drafted();
      const b = await drafted({ peer: PEER2 });
      expect(await pressDueAutos(DUE)).toBe(2);
      expect(await autoFeedback(actorOf(ownerId), a.id, DUE)).toEqual({ ok: true, disarmed: false });
      await db.update(agentAutoVerdicts).set({ feedbackAt: new Date(DUE.getTime() - 6 * DAY) }).where(eq(agentAutoVerdicts.draftId, a.id));
      expect(await autoFeedback(actorOf(ownerId), b.id, DUE)).toEqual({ ok: true, disarmed: true });
    });

    it('a block eight days after the machine’s reply is not its doing; six days after, it is', async () => {
      await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      expect(await autoStepDownOnBlock(ownerId, PEER, new Date(DUE.getTime() + 8 * DAY))).toBe(false);
      expect((await readAutoConfig())!.armed).toBe(true);
      expect(await autoStepDownOnBlock(ownerId, PEER, new Date(DUE.getTime() + 6 * DAY))).toBe(true);
      expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'blocked' });
    });

    it('«botmisiz?» before stage 1a: a chat a bot-question row turned off still stays out until its own `off_until`', async () => {
      // DELIBERATE EDIT (stage 1a): the step-down is deleted, never its rows — no screen clears a chat-off, so a row
      // written for the question before the deploy keeps its chat out of the layer for the rest of its thirty days.
      await db.insert(agentAutoChats).values({ managerUserId: ownerId, peerId: PEER, offUntil: new Date(DUE.getTime() + 20 * DAY), reason: 'bot_question' });
      expect((await verdictOf((await drafted()).id))!.reasons).toEqual(['chat_off']);
      await db.update(agentAutoChats).set({ offUntil: new Date(T0.getTime() - 60_000) }).where(eq(agentAutoChats.managerUserId, ownerId));
      expect(await verdictOf((await drafted({ now: new Date(T0.getTime() + 60_000) })).id)).toMatchObject({ eligible: true, reasons: [] });
    });
  });

  describe('the block hook, through the pump’s own outcome (TESTS-5)', () => {
    const failed = (code: string) => ({ kind: 'failed' as const, reason: code, error: { kind: 'recipient_final' as const, code }, markUnread: false });

    it('a deactivated or private customer is not a block — the layer stays armed', async () => {
      for (const code of ['INPUT_USER_DEACTIVATED', 'USER_PRIVACY_RESTRICTED']) {
        await clearChats();
        const d = await drafted();
        expect(await pressDueAutos(DUE)).toBe(1);
        await applyAgentOutcome((await agentRowById((await outboxOf(d.id))!.id))!, failed(code), alarmAccount(), DUE);
        expect(await outboxOf(d.id), code).toMatchObject({ status: 'failed' });
        expect((await readAutoConfig())!.armed, code).toBe(true);
      }
    });

    it('USER_IS_BLOCKED on the machine’s reply disarms it — «blocked»', async () => {
      const d = await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      await applyAgentOutcome((await agentRowById((await outboxOf(d.id))!.id))!, failed('USER_IS_BLOCKED'), alarmAccount(), DUE);
      expect(await readAutoConfig()).toMatchObject({ armed: false, disarmReason: 'blocked' });
    });
  });

  describe('a dead sweep’s claim, and the verdict’s savepoint (TESTS-6)', () => {
    const pressing = (draftId: string, claimedAt: Date, extra: Record<string, unknown> = {}) =>
      db.update(agentAutoVerdicts).set({ state: 'pressing', claimedAt, ...extra }).where(eq(agentAutoVerdicts.draftId, draftId));

    it('a pending reply claimed and never pressed: left alone for five minutes, then waiting again — and pressed by that same sweep', async () => {
      const d = await drafted();
      const now = new Date(DUE.getTime() + 7 * 60_000);
      await pressing(d.id, new Date(now.getTime() - 6 * 60_000));
      expect(await pressDueAutos(new Date(now.getTime() - 3 * 60_000))).toBe(0);
      expect((await verdictOf(d.id))!.state).toBe('pressing');
      expect(await pressDueAutos(now)).toBe(1);
      expect((await verdictOf(d.id))!.state).toBe('pressed');
      expect(await outboxOf(d.id)).toMatchObject({ status: 'agent' });
    });

    it('a reply the machine approved before its sweep died: pressed, at the approval’s own time', async () => {
      const d = await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      const decidedAt = (await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id)))[0]!.decidedAt!;
      await pressing(d.id, DUE, { pressedAt: null });
      expect(await pressDueAutos(new Date(DUE.getTime() + AUTO_RECLAIM_MS + 60_000))).toBe(0);
      const v = await verdictOf(d.id);
      expect(v).toMatchObject({ state: 'pressed' });
      expect(v!.pressedAt!.getTime()).toBe(decidedAt.getTime());
    });

    it('a reply HE approved while the row was claimed: stopped as his, never counted as the machine’s', async () => {
      const d = await drafted();
      expect(await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId })).toMatchObject({ ok: true });
      await pressing(d.id, DUE, { outcome: null, stoppedAt: null, stoppedBy: null });
      expect(await pressDueAutos(new Date(DUE.getTime() + AUTO_RECLAIM_MS + 60_000))).toBe(0);
      expect(await verdictOf(d.id)).toMatchObject({ state: 'stopped', outcome: 'owner_send', stoppedBy: ownerId });
    });

    it('a verdict the table refuses costs the plan, never the draft’s transaction', async () => {
      const d = await drafted();
      await db.delete(agentAutoVerdicts).where(eq(agentAutoVerdicts.draftId, d.id));
      await db.transaction(async (tx) => {
        const out = await recordAutoVerdictInTx(tx, d, { eligible: true, reasons: [], category: 'faq', confidence: 5, digest: 'x', dueAt: DUE, holdSec: HOLD_MS / 1000 });
        expect(out).toBeNull();
        // The transaction is still usable: a refused INSERT outside a savepoint would abort it here.
        const [row] = await tx.select({ id: agentDrafts.id }).from(agentDrafts).where(eq(agentDrafts.id, d.id));
        expect(row?.id).toBe(d.id);
      });
      expect(await verdictOf(d.id)).toBeNull();
    });
  });
});

/**
 * Fix pass C (the re-review of fix passes A and B): a person's press read the card BEFORE it stopped the machine,
 * so a machine ✅ committing in between was answered as if nothing had been pressed (FIX-SEND-2, FIX-REGRESS-1);
 * 🙋 on a card the machine had already pressed took the chat without the chat's NEXT reply, and dated no press
 * (FIX-SEND-1); and the panel's list was titled by what it does not hold (FIX-REGRESS-2). Each test was red on
 * 8959a9f8 before its fix.
 */
describe('fix pass C — a person against the machine’s press, and 🙋 after it', () => {
  /** How many sessions wait on a lock — asked through the POOL (#873), never inside a transaction. */
  async function lockWaiters(): Promise<number> {
    const rows = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
    return Number(rows[0]?.n ?? 0);
  }
  async function waiting(n: number): Promise<boolean> {
    for (let i = 0; i < 300; i += 1) {
      if ((await lockWaiters()) >= n) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  }

  /**
   * The machine's ✅ committing while a person's press stands between its read and its stop. Nothing is stood in
   * for: another connection holds the verdict row FOR UPDATE, so the machine's approval queues on it at its LAST
   * statement (`settleAutoPressInTx`) — the draft approved and its reply queued, uncommitted; the person's press
   * reads the card as it was committed, and queues behind the machine; then the holder lets go.
   */
  async function machineCommitsUnder<T>(draftId: string, person: () => Promise<T>): Promise<T> {
    await db.update(agentAutoVerdicts).set({ state: 'pressing', claimedAt: DUE }).where(eq(agentAutoVerdicts.draftId, draftId));
    const digest = await cardDigestOf(draftId);
    const helper = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    const held = await helper.reserve();
    try {
      await held`BEGIN`;
      await held`SELECT 1 FROM agent_auto_verdicts WHERE draft_id = ${draftId}::uuid FOR UPDATE`;
      const machine = decideDraft(actorOf(ownerId), draftId, 'send', { digest, auto: true, autoAt: DUE }, { actorId: null });
      expect(await waiting(1), 'the machine’s approval never reached the verdict row').toBe(true);
      const pressed = person();
      expect(await waiting(2), 'the person’s press never had to wait on the machine').toBe(true);
      await held`COMMIT`;
      expect(await machine).toMatchObject({ ok: true, status: 'approved' });
      return await pressed;
    } finally {
      held.release();
      await helper.end();
    }
  }

  const TAKEN_BACK = '❌ Bekor qilindi — javob mijozga ketmaydi';

  describe('FIX-SEND-2 / FIX-REGRESS-1: the machine’s ✅ commits between his read and his stop', () => {
    it('❌ still takes the reply back', async () => {
      const d = await drafted();
      expect(await machineCommitsUnder(d.id, () => agentPress(ownerId, 'r', d.id, undefined))).toMatchObject({ toast: TAKEN_BACK });
      expect(await verdictOf(d.id)).toMatchObject({ state: 'pressed' });
      expect(await outboxOf(d.id)).toMatchObject({ status: 'cancelled', lastError: CANCELLED_BY_HOLDER });
    });

    it('🙋 still takes the chat — and the reply with it', async () => {
      const d = await drafted();
      const r = await machineCommitsUnder(d.id, () => agentPress(ownerId, 'h', d.id, undefined));
      expect(r.toast).toMatch(/^🙋 Suhbat 24 soat sizniki/u);
      expect((await humanUntilOf(PEER))!.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
      expect(await outboxOf(d.id)).toMatchObject({ status: 'cancelled' });
    });

    it('✅, ✏️ and his typed words: «kech», naming «❌ Bekor qilish» — never «faol emas»', async () => {
      const a = await drafted();
      const digest = await cardDigestOf(a.id);
      expect(
        await machineCommitsUnder(a.id, () => decideDraft(actorOf(ownerId), a.id, 'send', { digest }, { actorId: ownerId })),
      ).toEqual({ ok: false, code: 'auto_pressed' });
      await clearChats();
      const b = await drafted();
      expect(await machineCommitsUnder(b.id, () => decideDraft(actorOf(ownerId), b.id, 'edit', {}, { actorId: ownerId }))).toEqual({
        ok: false,
        code: 'auto_pressed',
      });
      expect(await draftStatus(b.id)).toBe('approved');
      await clearChats();
      const c = await drafted();
      expect(
        await machineCommitsUnder(c.id, () => submitOwnText(actorOf(ownerId), c.id, 'Ha, olib kelamiz. Yukingiz nima?', { actorId: ownerId })),
      ).toEqual({ ok: false, code: 'auto_pressed' });
      const [row] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, c.id));
      expect(row).toMatchObject({ status: 'approved', finalBody: null });
      expect(await outboxOf(c.id)).toMatchObject({ status: 'agent', body: REPLY });
    });

    it('⏸: «Kech — AI javobni o‘zi tasdiqladi…», never «Bu javob endi o‘zi ketmaydi»', async () => {
      const d = await drafted();
      expect(await machineCommitsUnder(d.id, () => stopAuto(ownerId, d.id))).toEqual({ ok: false, code: 'pressed' });
      expect(await outboxOf(d.id)).toMatchObject({ status: 'agent' });
    });

    it('⏸ on a re-pointed card while the chat’s live reply is being pressed: «kech» about that reply', async () => {
      const a = await drafted();
      const b = await drafted({ now: new Date(T0.getTime() + 30_000), shown: null });
      expect(await draftStatus(a.id)).toBe('superseded');
      expect(await machineCommitsUnder(b.id, () => stopAuto(ownerId, a.id))).toEqual({ ok: false, code: 'pressed' });
      expect(await verdictOf(b.id)).toMatchObject({ state: 'pressed' });
    });
  });

  describe('FIX-SEND-1: 🙋 on the card the machine already pressed', () => {
    const stepCtx = () => ({ accountId, caughtUp: () => true, random: () => 0 });

    /** «💵 Narx yozaman»: the reply drafted from the figure he typed — HIS word, approved by him after the 🙋. */
    async function priceApprovedAfter(anchor: bigint) {
      const [p] = await db
        .insert(agentDrafts)
        .values({
          managerUserId: ownerId,
          peerId: PEER,
          anchorTgMessageId: anchor,
          clientId,
          kind: 'price',
          status: 'pending',
          proposedBody: 'Hisob tayyor: yo‘lkira narxi — 1 200 $.',
        })
        .returning({ id: agentDrafts.id });
      expect(await decideDraft(actorOf(ownerId), p!.id, 'send', {}, { actorId: ownerId })).toMatchObject({ ok: true, status: 'approved' });
      return (await agentRowById((await outboxOf(p!.id))!.id))!;
    }

    /** His ✅ after the press goes: the press is on record, dated before it — never «o‘zingiz javob berdingiz». */
    async function expectHisAfterPressGoes(row: Awaited<ReturnType<typeof priceApprovedAfter>>, pressedFrom: Date) {
      const now = new Date();
      const f = await sendFactsFor(row, now, stepCtx());
      expect(f.humanUntil!.getTime()).toBeGreaterThan(now.getTime());
      expect(f.humanPressedAt, 'the 🙋 left no press on record').not.toBeNull();
      expect(f.humanPressedAt!.getTime()).toBeGreaterThanOrEqual(pressedFrom.getTime() - 1_000);
      expect(f.humanPressedAt!.getTime()).toBeLessThan(row.queuedAt.getTime());
      const v = agentSendVerdict(row, f);
      // At the real minute a night can hold it (a wait); nothing FINAL may refuse it — least of all «he answered himself».
      expect(v.ok || !v.final, JSON.stringify(v)).toBe(true);
    }

    it('the chat’s next reply, counting down, is his too: retired as his 🙋, its countdown stopped, never pressed', async () => {
      // A 🙋 of three days ago is on record — the press the old code dated every later reply by.
      const old = await inbound('Rahmat, tushunarli.', PEER, new Date(T0.getTime() - 3 * 86_400_000));
      await db.insert(agentDrafts).values({
        managerUserId: ownerId,
        peerId: PEER,
        anchorTgMessageId: old,
        clientId,
        status: 'taken_over',
        proposedBody: 'Mayli.',
        decidedBy: ownerId,
        decidedAt: new Date(Date.now() - 3 * 86_400_000),
      });
      const d = await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      const t1 = new Date(T0.getTime() + 10_000);
      const e = await drafted({ now: t1 });
      expect(await verdictOf(e.id)).toMatchObject({ state: 'waiting' });
      const before = new Date();
      expect((await agentPress(ownerId, 'h', d.id, undefined)).toast).toMatch(/^🙋 Suhbat 24 soat sizniki/u);
      expect(await outboxOf(d.id)).toMatchObject({ status: 'cancelled' });
      // E is retired exactly as 🙋 on its own card would retire it — and its countdown stopped as his.
      const [retired] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, e.id));
      expect(retired).toMatchObject({ status: 'taken_over', decidedBy: ownerId });
      expect(await verdictOf(e.id)).toMatchObject({ state: 'stopped', outcome: 'owner_human', stoppedBy: ownerId });
      expect(String((await payloadOf(e.id)).text)).toContain('🙋 Suhbatni o‘zingizga oldingiz');
      expect(await pressDueAutos(new Date(t1.getTime() + HOLD_MS + 1_000))).toBe(0);
      expect(await outboxOf(e.id)).toBeNull();
      // His own price, approved after the press, goes.
      await expectHisAfterPressGoes(await priceApprovedAfter(e.anchorTgMessageId), before);
    });

    it('no reply counting down and no 🙋 ever before: the press is dated all the same — his ✅ after it goes', async () => {
      const d = await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      const before = new Date();
      expect((await agentPress(ownerId, 'h', d.id, undefined)).toast).toMatch(/^🙋 Suhbat 24 soat sizniki/u);
      expect(await outboxOf(d.id)).toMatchObject({ status: 'cancelled' });
      await expectHisAfterPressGoes(await priceApprovedAfter(d.anchorTgMessageId), before);
    });

    it('🙋 while the next reply is being pressed: that press loses — nothing of it is queued', async () => {
      const d = await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      const t1 = new Date(T0.getTime() + 10_000);
      const e = await drafted({ now: t1 });
      let answer: { toast: string } | null = null;
      // The gate's facts ask the window first; the second ask is the machine's own ✅, after its claim and its gate.
      seam.hook = { skip: 1, run: async () => void (answer = await agentPress(ownerId, 'h', d.id, undefined)) };
      expect(await pressDueAutos(new Date(t1.getTime() + HOLD_MS + 1_000))).toBe(0);
      expect(answer!.toast).toMatch(/^🙋 Suhbat 24 soat sizniki/u);
      expect(await verdictOf(e.id)).toMatchObject({ state: 'stopped', outcome: 'owner_human' });
      expect(await draftStatus(e.id)).toBe('taken_over');
      expect(await outboxOf(e.id)).toBeNull();
    });

    it('the next reply’s approval commits while 🙋 waits on it: its reply is withdrawn with the rest', async () => {
      const d = await drafted();
      expect(await pressDueAutos(DUE)).toBe(1);
      const e = await drafted({ now: new Date(T0.getTime() + 10_000) });
      const r = await machineCommitsUnder(e.id, () => decideDraft(actorOf(ownerId), d.id, 'human', {}, { actorId: ownerId }));
      expect(r).toMatchObject({ ok: true, withdrawn: { total: 2, own: 0 } });
      expect(await verdictOf(e.id)).toMatchObject({ state: 'pressed' });
      expect(await outboxOf(e.id)).toMatchObject({ status: 'cancelled' });
      expect(await outboxOf(d.id)).toMatchObject({ status: 'cancelled' });
    });
  });

  it('FIX-REGRESS-2: a reply the machine pressed and he took back is not listed — and the list never says «not approved yet»', async () => {
    const d = await drafted();
    expect(await pressDueAutos(DUE)).toBe(1);
    expect(await agentPress(ownerId, 'r', d.id, undefined)).toMatchObject({ toast: TAKEN_BACK });
    const panel = (await autoPanel(actorOf(ownerId), ownerId))!;
    expect(panel.sent).toEqual([]);
    expect(panel.today).toEqual({ sent: 0, going: 0, unclear: 0, paused: 0, waiting: 0, left: 1 });
    // The day's count is of presses (the cap's) — one — while the list holds only what went or is going: its title
    // and its empty line say so in every bundle the page renders, never «AI approved nothing yet».
    expect(await autoStatusLine(ownerId, DUE)).toContain('bugun 1/30');
    const said: Record<string, RegExp> = { uz: /yubor/u, ru: /отправ/u, en: /\bsen[dt]/u, 'zh-CN': /发送/u };
    for (const [locale, sent] of Object.entries(said)) {
      const bundle = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as { agentAi: Record<string, unknown> };
      for (const key of ['autoSentTitle', 'autoSentEmpty']) {
        const words = String(bundle.agentAi[key]);
        expect(words, `${locale} ${key}`).toMatch(sent);
        expect(words, `${locale} ${key}`).not.toMatch(/tasdiqla|одобр|approv|批准/iu);
      }
    }
  });
});

/**
 * The final check of fix passes A-C: a 🙋 pressed while the chat's NEXT reply was being drafted (the run read the
 * takeover before its model call and nothing after it, so the reply was born counting down into the chat he had
 * just taken), and a countdown riding a silent in-place edit of an hours-old card (Telegram rings nothing for an
 * edit, so the ⏸ window was his for a message far up his bot chat). Each test was red on 54dc8082 before its fix.
 */
describe('the final check — the chat he took, and the card that never rang', () => {
  async function conversation(patch: { humanUntil?: Date; mutedAt?: Date; muteReason?: string }) {
    await db
      .insert(agentConversations)
      .values({ managerUserId: ownerId, peerId: PEER, ...patch })
      .onConflictDoUpdate({ target: [agentConversations.managerUserId, agentConversations.peerId], set: { ...patch, updatedAt: new Date() } });
  }

  it('🙋 pressed while the next reply is being drafted: it is not written into the chat he took, and nothing is pressed', async () => {
    const a = await drafted();
    expect(await verdictOf(a.id)).toMatchObject({ state: 'waiting' });
    const t1 = new Date(T0.getTime() + 10_000);
    const anchor = await inbound('Urumchidan ham olib kelasizmi?', PEER, t1);
    let toast = '';
    const inner = scripted([compose()]);
    // He presses 🙋 on A's card while the model writes the next reply — inside the model's own call.
    const model = (async (req: ModelRequest): Promise<ModelResponse> => {
      if (!toast) toast = (await agentPress(ownerId, 'h', a.id, undefined)).toast;
      return inner(req);
    }) as CallModel;
    const out = await handleInbound(job(anchor), { callModel: model, now: () => t1 });
    expect(toast).toMatch(/^🙋 Suhbat 24 soat sizniki/u);
    // DELIBERATE EDIT (stage 1b, the review of the fixes, ENG-4): the reply used to be written all the same, one more live
    // card about a chat already in a person's hands. The run looks once more before it writes, and the customer's line
    // gets what a line that came after the press gets.
    expect(out, JSON.stringify(out)).toEqual({ outcome: 'stood_down', reason: 'human_active' });
    const chat = await db.select().from(agentDrafts).where(and(eq(agentDrafts.managerUserId, ownerId), eq(agentDrafts.peerId, PEER)));
    expect(chat.map((d) => [d.id, d.status])).toEqual([[a.id, 'taken_over']]);
    expect(await pressDueAutos(new Date(t1.getTime() + HOLD_MS + 1_000))).toBe(0);
    expect(await outboxOf(a.id)).toBeNull();
    // A card some other door still writes into it (the VED's price, for him to pass on) counts down for nobody: refused
    // at the scheduling, before a second of it has run.
    const plan = await autoPlanFor({ draft: { ...chat[0]!, status: 'pending' }, tools: [], now: t1 });
    expect(plan).toMatchObject({ eligible: false, reasons: ['human_active'], dueAt: null });
  });

  it('a takeover or a mute written after the scheduling: the press is refused afresh, in words — nothing queued', async () => {
    const a = await drafted();
    await conversation({ humanUntil: new Date(Date.now() + 24 * 3_600_000) });
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(a.id)).toMatchObject({ state: 'refused', reasons: ['human_active'] });
    expect(String((await payloadOf(a.id)).text)).toContain('⏱ O‘zi ketmadi: suhbat 🙋 bilan odamga o‘tgan');
    expect(await outboxOf(a.id)).toBeNull();
    await clearChats();
    const b = await drafted();
    await conversation({ mutedAt: new Date(), muteReason: 'test' });
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(b.id)).toMatchObject({ state: 'refused', reasons: ['chat_muted'] });
    expect(await outboxOf(b.id)).toBeNull();
    expect(await draftStatus(b.id)).toBe('pending');
  });

  it('the approval re-reads the chat: a takeover committed under the press makes it lose — nothing queued', async () => {
    const d = await drafted();
    // Written by hand between the press's gate and its approval (no draft retired, no verdict stopped): the gate
    // read the chat as the machine's, the approval reads it now.
    seam.hook = { skip: 1, run: async () => void (await conversation({ humanUntil: new Date(Date.now() + 24 * 3_600_000) })) };
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(d.id)).toMatchObject({ state: 'refused', outcome: 'taken_over' });
    expect(await outboxOf(d.id)).toBeNull();
    expect(await draftStatus(d.id)).toBe('pending');
  });

  it('a reply that counts down never rides a silent edit of an old card: it gets its own card (a push), the old one is closed', async () => {
    // A: an ordinary card (a price question — never the machine's), sent to his Telegram five hours earlier and
    // left undecided.
    const early = new Date(T0.getTime() - 5 * 3_600_000);
    const a = await drafted({ now: early, steps: [compose('Narxni tekshirib aytaman.', { category: 'complaint' })] });
    expect(await verdictOf(a.id)).toMatchObject({ eligible: false });
    // DELIBERATE EDIT (stage 1a): the label is free — a card that never counts down is a complaint now.
    expect((await verdictOf(a.id))!.reasons).toContain('complaint');
    process.env.TELEGRAM_BOT_TOKEN = 'TEST:TOKEN';
    const calls: { method: string; body: string }[] = [];
    __setTelegramTransport(async (url, init) => {
      calls.push({ method: url.slice(url.lastIndexOf('/') + 1), body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    });
    // C: the customer writes again; the reply counts down.
    const c = await drafted({ shown: null });
    expect(await verdictOf(c.id)).toMatchObject({ state: 'waiting' });
    expect(await draftStatus(a.id)).toBe('superseded');
    // C's card is a NEW row — queued for the drain, which rings — and A's old copy still names A, closed.
    const rows = await db
      .select({ payload: notifications.payload, status: notifications.status })
      .from(notifications)
      .where(and(eq(notifications.type, 'AgentDraft'), eq(notifications.userId, ownerId)));
    const ofC = rows.filter((r) => (r.payload as { draftId?: string }).draftId === c.id);
    const ofA = rows.filter((r) => (r.payload as { draftId?: string }).draftId === a.id);
    expect(ofC).toHaveLength(1);
    expect(ofC[0]!.status).toBe('pending');
    expect((ofC[0]!.payload as { tg?: unknown }).tg).toBeUndefined();
    expect(ofA).toHaveLength(1);
    expect(String((ofA[0]!.payload as { text: string }).text)).toContain('↪️ Mijoz yana yozdi');
    expect(keys(ofA[0]!.payload as Record<string, unknown>).flat().filter((t) => /^(✅|⏸|✏️)/u.test(t))).toEqual([]);
    // No edit carried C's words onto A's five-hour-old message.
    expect(calls.filter((x) => x.method === 'editMessageText' && x.body.includes('Qanday yuk'))).toEqual([]);
    // Due — and C's own card has not rung yet: nothing is pressed.
    const shownC = (await payloadOf(c.id)).shown as { draftId?: string } | undefined;
    expect(shownC?.draftId).not.toBe(c.id);
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await verdictOf(c.id)).toMatchObject({ state: 'waiting', outcome: 'unseen' });
    expect(await outboxOf(c.id)).toBeNull();
    // The drain sends C's card (a push): the hold runs from there.
    const rang = new Date(DUE.getTime() + 30_000);
    await shownAt(c.id, rang);
    expect(await pressDueAutos(new Date(rang.getTime() + HOLD_MS + 1_000))).toBe(1);
    expect(await outboxOf(c.id)).toMatchObject({ status: 'agent' });
  });

  it('a copy that rang within the hold is still edited in place — one card per customer (fit-9)', async () => {
    const a = await drafted({ steps: [compose('Narxni tekshirib aytaman.', { category: 'price' })] });
    const c = await drafted({ now: new Date(T0.getTime() + 30_000), shown: null });
    expect(await verdictOf(c.id)).toMatchObject({ state: 'waiting' });
    const rows = await db
      .select({ payload: notifications.payload })
      .from(notifications)
      .where(and(eq(notifications.type, 'AgentDraft'), eq(notifications.userId, ownerId)));
    expect(rows).toHaveLength(1);
    expect((rows[0]!.payload as { draftId: string }).draftId).toBe(c.id);
    expect(await draftStatus(a.id)).toBe('superseded');
  });
});

/**
 * The second check of ea38306c: the staff drain sends an AI card SILENTLY in the quiet hour (22:00-07:59, decided by
 * its own clock at SEND time — notifications `sendsSilently`), while the gate judged the night only at the moment the
 * reply would go. So a reply written in the last hold before 08:00 counted down on a card that never rang, and a reply
 * written just after 08:00 rode an in-place edit of a copy that had gone silently at 07:59 — its ⏸ window ran on a
 * message his phone never announced. The REAL drain sends here, on a recorder, under a fake clock. Each test was red on
 * ea38306c before its fix.
 */
describe('the second check — a card that went silently in the night is no countdown', () => {
  type Call = { method: string; body: Record<string, unknown> };
  let calls: Call[] = [];
  let duringSend: (() => Promise<void>) | null = null;
  const parked = new Set<string>();
  /** 07:00 Tashkent of T0's own day, and a wall-clock time on it. */
  const morning = () => {
    const d = new Date(T0);
    d.setUTCHours(2, 0, 0, 0);
    return d;
  };
  const at = (h: number, m: number, s = 0) => new Date(morning().getTime() + ((h - 7) * 3600 + m * 60 + s) * 1000);

  /** The drain as the minute's job runs it — only this file's own cards claimable (staff-drain's parking, #713). */
  async function drain(now: Date) {
    const mine = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, ownerId), eq(notifications.type, 'AgentDraft')));
    const others = await db
      .update(notifications)
      // The database's own clock, never the fake one: the drain's reclaim asks `now()` of postgres.
      .set({ status: 'sending', claimedAt: sql`now()` })
      .where(
        and(
          eq(notifications.channel, 'telegram'),
          eq(notifications.status, 'pending'),
          mine.length ? notInArray(notifications.id, mine.map((r) => r.id)) : undefined,
        ),
      )
      .returning({ id: notifications.id });
    for (const row of others) parked.add(row.id);
    vi.setSystemTime(now);
    await sendPendingTelegram(now);
  }

  const sends = () => calls.filter((c) => c.method === 'sendMessage');

  beforeAll(async () => {
    await db.insert(telegramLinks).values({ userId: ownerId, telegramChatId: BigInt(CARD_CHAT), status: 'linked', linkedAt: new Date() });
  });

  beforeEach(async () => {
    calls = [];
    duringSend = null;
    __resetTelegramPause();
    // Armed the day before: the layer was on all night.
    await db.update(agentAutoConfig).set({ armedAt: new Date(morning().getTime() - 86_400_000) }).where(eq(agentAutoConfig.id, 1));
    process.env.TELEGRAM_BOT_TOKEN = 'TEST:TOKEN';
    let messageId = 7000;
    __setTelegramTransport(async (url, init) => {
      const method = url.slice(url.lastIndexOf('/') + 1);
      calls.push({ method, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
      if (method === 'sendMessage' && duringSend) {
        const hook = duringSend;
        duringSend = null;
        await hook();
      }
      messageId += 1;
      const result = method === 'sendMessage' ? { message_id: messageId, chat: { id: CARD_CHAT } } : true;
      return new Response(JSON.stringify({ ok: true, result }), { status: 200 });
    });
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    vi.useRealTimers();
    await clearChats();
    await db.delete(telegramLinks).where(eq(telegramLinks.userId, ownerId));
    if (parked.size) {
      await db
        .update(notifications)
        .set({ status: 'pending', claimedAt: null })
        .where(and(inArray(notifications.id, [...parked]), eq(notifications.status, 'sending')));
    }
  });

  it('talk written in the night’s last hold counts down on its silent card and goes (stage 1a: the night bars no talk)', async () => {
    // DELIBERATE EDIT (stage 1a, his 4 a ⚠): «a card that went silently is no countdown» is asked only of a class the
    // night BARS — a calculation, a VED price, a price his setting keeps for the morning (pinned in
    // agent-toliq-1a.integration). Ordinary talk answers a customer who wrote at any hour: its hold runs from the card
    // landing, rung or not. (A ten-minute PRICE hold here: talk keeps its own, this file's two minutes.)
    await db.update(agentAutoConfig).set({ holdSec: 600 }).where(eq(agentAutoConfig.id, 1));
    vi.setSystemTime(at(7, 51));
    const c = await drafted({ now: at(7, 51), shown: null });
    expect(await verdictOf(c.id)).toMatchObject({ eligible: true, state: 'waiting', reasons: [] });
    await drain(at(7, 51, 1));
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.body.disable_notification).toBe(true);
    vi.setSystemTime(at(8, 1, 2));
    expect(await pressDueAutos(at(8, 1, 2))).toBe(1);
    expect(await outboxOf(c.id)).toMatchObject({ status: 'agent' });
  });

  it('a countdown never rides a copy that went silently at 07:59: the reply gets its own card, which rings, and goes a hold after it', async () => {
    // A: a price question (never the machine's), written 07:59 — its card goes at once, silently.
    vi.setSystemTime(at(7, 59));
    const a = await drafted({ now: at(7, 59), shown: null, steps: [compose('Narxni tekshirib aytaman.', { category: 'complaint' })] });
    // DELIBERATE EDIT (stage 1a): the label is free — a card that never counts down is a complaint now.
    expect((await verdictOf(a.id))!.reasons).toContain('complaint');
    await drain(at(7, 59, 1));
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.body.disable_notification).toBe(true);
    calls = [];
    // C, written 08:00:30, counts down — within one hold of A's copy, which never rang.
    vi.setSystemTime(at(8, 0, 30));
    const c = await drafted({ now: at(8, 0, 30), shown: null });
    expect(await verdictOf(c.id)).toMatchObject({ state: 'waiting' });
    expect(await draftStatus(a.id)).toBe('superseded');
    // No edit carried C's words onto the silent copy — C's card is a row of its own, and the drain's send of it rings.
    expect(calls.filter((x) => x.method === 'editMessageText' && String(x.body.text).includes('Qanday yuk'))).toEqual([]);
    await drain(at(8, 0, 31));
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.body.disable_notification ?? false).toBe(false);
    expect(String(sends()[0]!.body.text)).toContain('o‘zi ketadi');
    // Pressed a hold after ITS card rang — not before.
    vi.setSystemTime(at(8, 2, 30));
    expect(await pressDueAutos(at(8, 2, 30))).toBe(0);
    vi.setSystemTime(at(8, 2, 32));
    expect(await pressDueAutos(at(8, 2, 32))).toBe(1);
    expect(await outboxOf(c.id)).toMatchObject({ status: 'agent' });
  });

  it('the press asks whether the card rang only of a class the night bars: talk riding a copy sent silently after 08:00 still goes (stage 1a)', async () => {
    // A (a complaint — never the machine's) is queued at 07:59:58; the drain run that claims it begins at 07:59:59 —
    // its clock says the quiet hour — and while its send is in flight, at 08:00:02, C is written and counts down on that
    // very copy. DELIBERATE EDIT (stage 1a §4.2): C is ordinary talk, which the night never bars, so the copy that did
    // not ring refuses nothing — «never by the clock at the press»; a barred class is pinned in agent-toliq-1a.
    vi.setSystemTime(at(7, 59, 58));
    const a = await drafted({ now: at(7, 59, 58), shown: null, steps: [compose('Narxni tekshirib aytaman.', { category: 'complaint' })] });
    let c: Awaited<ReturnType<typeof drafted>> | null = null;
    duringSend = async () => {
      vi.setSystemTime(at(8, 0, 2));
      c = await drafted({ now: at(8, 0, 2), shown: null });
    };
    await drain(at(7, 59, 59));
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.body.disable_notification).toBe(true);
    expect(await draftStatus(a.id)).toBe('superseded');
    expect(await verdictOf(c!.id)).toMatchObject({ state: 'waiting' });
    // The copy names C now (the drain's after-send correction put C's words on it) — and its send rang nothing,
    // though the row says it was sent after 08:00.
    const p = await payloadOf(c!.id);
    expect((p.shown as { draftId?: string }).draftId).toBe(c!.id);
    vi.setSystemTime(at(8, 2, 5));
    expect(await pressDueAutos(at(8, 2, 5))).toBe(1);
    expect(await verdictOf(c!.id)).toMatchObject({ state: 'pressed' });
    expect(await outboxOf(c!.id)).toMatchObject({ status: 'agent' });
  });
});

describe('the price that goes by itself — the figure still stands (0148, spec SPEC-P1-v2 §1.3, §1.6, §1.8)', () => {
  const PRICED = "5 kub, 1000 kg yukingiz uchun Toshkentgacha yo'lkira taxminan 800 $ bo'ladi. Boj va QQS alohida hisoblanadi.";
  const QUESTION = ["Yiwudan Toshkentga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", "Yiwudan Toshkentga 5 kub 1000 kg kiyim bor, narxi qancha?"];
  let caps: SendCaps = DEFAULT_SEND_CAPS;
  let noticeFor: string | null = null;
  const madeTariffs: string[] = [];

  /** His ✅ on the China column, as `agent_send_caps` keeps it — null: never. */
  const vouch = (at: Date | null) => db.update(agentSendCaps).set({ tariffConfirmedAt: at }).where(eq(agentSendCaps.id, 1));

  /**
   * An /admin/tarif edit on the machine's day — the China column as it stands that day with ONE band changed (or
   * added), written as that day's whole LIST (0154, docs/TARIF-ROYXAT.md D1): the rest of the column is exactly what
   * it was, so the edit means what a one-row write meant before lists. CONFIGURATION on the shared database (#183):
   * every row is deleted after its test, pass or fail.
   */
  async function editTariff(row: { minDensity: number; maxDensity: number | null; priceUsd: number }) {
    const day = tashkentDay(T0);
    const column = (await tariffFor(day)).filter((b) => b.zone === 'cn' && b.minDensity !== row.minDensity);
    if (madeTariffs.length) await db.delete(calcFreightTariffs).where(inArray(calcFreightTariffs.id, madeTariffs.splice(0)));
    const made = await db
      .insert(calcFreightTariffs)
      .values(
        [...column, { ...row, perKg: false }].map((b) => ({
          zone: 'cn',
          minDensity: b.minDensity.toFixed(2),
          maxDensity: b.maxDensity === null ? null : b.maxDensity.toFixed(2),
          priceUsd: b.priceUsd.toFixed(4),
          perKg: b.perKg,
          effectiveDate: day,
        })),
      )
      .returning({ id: calcFreightTariffs.id });
    madeTariffs.push(...made.map((r) => r.id));
  }

  /** The customer's question, the tool's truck figure, the reply that quotes it — its card shown on the machine's clock. */
  async function quoted(opts: { peer?: bigint; question?: string; reply?: string } = {}) {
    const peer = opts.peer ?? PEER;
    const anchor = await inbound(opts.question ?? QUESTION[0]!, peer);
    const out = await handleInbound(job(anchor, peer), {
      callModel: scripted([{ name: 'yolkira_estimate', input: { weight_ref: 'w1', volume_ref: 'v1' } }, compose(opts.reply ?? PRICED, { category: 'price' })]),
      now: () => T0,
    });
    expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
    const draftId = (out as { draftId: string }).draftId;
    await shownAt(draftId, T0);
    const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
    return d!;
  }

  const stepCtx = () => ({ accountId, caughtUp: () => true, random: () => 0 });

  beforeAll(async () => {
    __forgetAgentFullP1Ready();
    caps = await readSendCaps();
    const [row] = await db.select({ noticeFor: agentSendCaps.tariffNoticeFor }).from(agentSendCaps).where(eq(agentSendCaps.id, 1));
    noticeFor = row?.noticeFor ?? null;
  });

  beforeEach(async () => {
    // «Narx» ticked, and the China column vouched for a moment ago — each test takes away what it is about.
    await db.update(agentAutoConfig).set({ categories: ['greeting', 'qualification', 'faq', 'status', 'price'] }).where(eq(agentAutoConfig.id, 1));
    await vouch(new Date());
  });

  afterEach(async () => {
    if (madeTariffs.length) await db.delete(calcFreightTariffs).where(inArray(calcFreightTariffs.id, madeTariffs.splice(0)));
  });

  afterAll(async () => {
    await __restoreSendCaps(caps);
    await db.update(agentSendCaps).set({ tariffNoticeFor: noticeFor }).where(eq(agentSendCaps.id, 1));
  });

  it('an estimate draft goes by itself: priced, its figure kept, priced again at the press, pressed', async () => {
    const d = await quoted();
    expect((d.policy as { memory: { estimates: unknown } }).memory.estimates).toEqual([
      { tool: 'yolkira_estimate', kg: 1000, m3: 5, zone: 'cn', day: tashkentDay(T0), total: 800, rate: 160, unit: 'm3' },
    ]);
    const v = await verdictOf(d.id);
    expect(v, JSON.stringify(v?.reasons)).toMatchObject({ eligible: true, state: 'waiting', reasons: [] });
    expect(await pressDueAutos(DUE)).toBe(1);
    expect((await verdictOf(d.id))!.state).toBe('pressed');
    expect(await outboxOf(d.id)).toMatchObject({ status: 'agent' });
    // …and the send step finds the figure standing.
    const row = (await agentRowById((await outboxOf(d.id))!.id))!;
    expect((await sendFactsFor(row, DUE, stepCtx())).offerStands).toBe('stands');
  });

  it('an /admin/tarif edit between the draft and the press: not pressed — `estimate_moved`', async () => {
    const d = await quoted();
    expect((await verdictOf(d.id))!.state).toBe('waiting');
    await editTariff({ minDensity: 151, maxDensity: 200, priceUsd: 170 });
    expect(await pressDueAutos(DUE)).toBe(0);
    const v = await verdictOf(d.id);
    expect(v).toMatchObject({ state: 'refused' });
    expect(v!.reasons).toContain('estimate_moved');
    expect(await outboxOf(d.id)).toBeNull();
  });

  it('…at HIS ✅: refused in words, nothing queued', async () => {
    const d = await quoted();
    await editTariff({ minDensity: 151, maxDensity: 200, priceUsd: 170 });
    const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId });
    expect(r).toEqual({ ok: false, code: 'estimate_moved' });
    expect(await outboxOf(d.id)).toBeNull();
    expect(await draftStatus(d.id)).toBe('pending');
  });

  it('…and the remedy its words name works: HIS OWN figure («✏️ O‘zgartirish») is never priced again — approved, and let through at the send step', async () => {
    // «Narx jadvali o‘zgardi … ✏️ O‘zgartirish bilan to‘g‘ri narxni yozing» (card-io) — unproven until the review:
    // re-pricing his own words at either end would refuse the one thing the refusal tells him to do, for ever.
    const d = await quoted();
    await editTariff({ minDensity: 151, maxDensity: 200, priceUsd: 170 });
    expect(await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId })).toEqual({ ok: false, code: 'estimate_moved' });
    const own = await submitOwnText(
      actorOf(ownerId),
      d.id,
      "5 kub, 1000 kg yukingiz uchun Toshkentgacha yo'lkira taxminan 850 $ bo'ladi. Boj va QQS alohida hisoblanadi.",
      { actorId: ownerId },
    );
    expect(own, JSON.stringify(own)).toMatchObject({ ok: true });
    // The stored estimates are still the machine's old ones — his words are simply not theirs to judge.
    const [edited] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, d.id));
    expect((edited!.policy as { memory: { estimates: unknown[] } }).memory.estimates).toHaveLength(1);
    expect(edited!.finalBody).toContain('850 $');
    const r = await decideDraft(actorOf(ownerId), d.id, 'send', {}, { actorId: ownerId });
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    const row = (await agentRowById((await outboxOf(d.id))!.id))!;
    const f = await sendFactsFor(row, new Date(), stepCtx());
    expect(f.offerStands).toBeNull();
    expect(agentSendVerdict(row, f)).not.toMatchObject({ final: true });
  });

  it('…and at the SEND STEP after an approval: the row is cancelled `estimate_moved`, never sent with the old figure', async () => {
    const d = await quoted();
    const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId });
    expect(r).toMatchObject({ ok: true });
    await editTariff({ minDensity: 151, maxDensity: 200, priceUsd: 170 });
    const row = (await agentRowById((await outboxOf(d.id))!.id))!;
    const f = await sendFactsFor(row, new Date(), stepCtx());
    expect(f.offerStands).toBe('estimate_moved');
    expect(agentSendVerdict(row, f)).toEqual({ ok: false, final: true, reason: 'estimate_moved' });
  });

  it('a re-price that REFUSES — a band his edit made ambiguous — is a figure that moved: not sent at either end', async () => {
    const d = await quoted();
    await editTariff({ minDensity: 160, maxDensity: 250, priceUsd: 160 });
    // The machine's press first (a person's press stops the countdown before it asks anything).
    expect(await pressDueAutos(DUE)).toBe(0);
    expect((await verdictOf(d.id))!.reasons).toContain('estimate_moved');
    expect(await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId })).toEqual({
      ok: false,
      code: 'estimate_moved',
    });
    expect(await outboxOf(d.id)).toBeNull();
  });

  it('the China column written after his last ✅: the estimate waits for him; HIS ✅ on that card vouches for it, and the next one goes', async () => {
    await vouch(null);
    const first = await quoted();
    expect((await verdictOf(first.id))!.reasons).toEqual(['tariff_unconfirmed']);
    const r = await decideDraft(actorOf(ownerId), first.id, 'send', { digest: await cardDigestOf(first.id) }, { actorId: ownerId });
    expect(r).toMatchObject({ ok: true });
    // The mark is the run's own start: the column the figure was priced on, never a write during the run.
    const [run] = await db.select({ createdAt: agentRuns.createdAt }).from(agentRuns).where(eq(agentRuns.id, first.runId!));
    expect((await readSendCaps()).tariffConfirmedAt?.getTime()).toBe(run!.createdAt.getTime());
    const next = await quoted({ peer: PEER2, question: QUESTION[1] });
    const v = await verdictOf(next.id);
    expect(v, JSON.stringify(v?.reasons)).toMatchObject({ eligible: true, state: 'waiting' });
  });

  it('a Horgos price waits for him whatever the China column says, and his ✅ on it vouches for no China column', async () => {
    // Whichever list the tariff page gives Horgos today — its own, or the one it follows.
    const today = tashkentDay(T0);
    const price = truckEstimate({ kg: 1000, m3: 5, day: today, bands: await tariffFor(today), zone: 'horgos' });
    if (!price.ok) throw new Error(`the seeded tariff prices no Horgos load: ${price.reason}`);
    expect(price.figure.total).not.toBe(800);
    await vouch(null);
    const d = await quoted({
      question: "Xorgosdan Toshkentga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?",
      reply: `5 kub, 1000 kg yukingiz uchun Xorgosdan Toshkentgacha yo'lkira taxminan ${price.figure.total} $ bo'ladi. Boj va QQS alohida hisoblanadi.`,
    });
    expect((d.policy as { memory: { estimates: unknown } }).memory.estimates).toEqual([
      expect.objectContaining({ tool: 'yolkira_estimate', zone: 'horgos', total: price.figure.total }),
    ]);
    expect((await verdictOf(d.id))!.reasons).toEqual(['west_price']);
    const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId });
    expect(r).toMatchObject({ ok: true });
    expect((await readSendCaps()).tariffConfirmedAt).toBeNull();
  });

  it('…and the machine’s own press never vouches: only a person’s ✅ does', async () => {
    // The mark `beforeEach` set, a moment BEFORE the run began: a vouch by this press would move it to the run's start.
    const mark = (await readSendCaps()).tariffConfirmedAt!.getTime();
    const d = await quoted();
    expect(await pressDueAutos(DUE)).toBe(1);
    expect((await verdictOf(d.id))!.state).toBe('pressed');
    expect((await readSendCaps()).tariffConfirmedAt!.getTime()).toBe(mark);
  });

  /**
   * The review of 0148 as built (tests lens): §1.6's vouch had two fail-OPEN fences and two of its three «the column
   * changed» sources that nothing tested — each could be taken out with the whole suite green. Through the real
   * doors: the run, his ✅, the dictionary's own writer (`saveTariffList`), the press.
   */
  describe('the vouch for the China column — what does NOT vouch, and every way the column changes (§1.6)', () => {
    const pause = (ms = 30) => new Promise((r) => setTimeout(r, ms));
    const mark = async () => (await readSendCaps()).tariffConfirmedAt;
    const FLIGHT = "40 kg yukingiz uchun Toshkentgacha avia taxminan 680 $ bo'ladi. Boj va QQS alohida hisoblanadi.";

    /** A flight quote — the price act asks him nothing (`quoted`'s twin for the avia tool). */
    async function flightQuoted(peer = PEER) {
      const anchor = await inbound('Guanchjoudan Toshkentga avia bilan 40 kg kiyim bor, narxi qancha?', peer);
      const out = await handleInbound(job(anchor, peer), {
        callModel: scripted([{ name: 'avia_estimate', input: { weight_ref: 'w1' } }, compose(FLIGHT, { category: 'price' })]),
        now: () => T0,
      });
      expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
      const draftId = (out as { draftId: string }).draftId;
      await shownAt(draftId, T0);
      const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
      return d!;
    }

    it('his ✅ on a FLIGHT quote vouches for nothing — the column prices only the truck — and the flight itself goes with the column unvouched', async () => {
      await vouch(null);
      const d = await flightQuoted();
      expect((d.policy as { memory: { estimates: { tool: string }[] } }).memory.estimates.map((e) => e.tool)).toEqual(['avia_estimate']);
      // The flight is his RATE (agent_config), never the China column: an unvouched column does not hold it.
      const v = await verdictOf(d.id);
      expect(v, JSON.stringify(v?.reasons)).toMatchObject({ eligible: true, state: 'waiting', reasons: [] });
      const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId });
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
      expect(await mark()).toBeNull();
      // …so the next TRUCK quote still waits for him.
      const truck = await quoted({ peer: PEER2, question: QUESTION[1] });
      expect((await verdictOf(truck.id))!.reasons).toEqual(['tariff_unconfirmed']);
    });

    it('his ✅ on HIS OWN ✏️ words over a truck quote vouches for nothing — he may have typed the figure because the column is wrong', async () => {
      await vouch(null);
      const d = await quoted();
      const own = await submitOwnText(
        actorOf(ownerId),
        d.id,
        "5 kub, 1000 kg yukingiz uchun Toshkentgacha yo'lkira taxminan 950 $ bo'ladi. Boj va QQS alohida hisoblanadi.",
        { actorId: ownerId },
      );
      expect(own, JSON.stringify(own)).toMatchObject({ ok: true });
      const r = await decideDraft(actorOf(ownerId), d.id, 'send', {}, { actorId: ownerId });
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
      expect(await mark()).toBeNull();
      const next = await quoted({ peer: PEER2, question: QUESTION[1] });
      expect((await verdictOf(next.id))!.reasons).toEqual(['tariff_unconfirmed']);
    });

    it('a ✅ from «Kim javob beradi» by a person who does not run the AI sends the quote and vouches for nothing (stage 1b §4.3)', async () => {
      await vouch(null);
      // CONFIGURATION (#183): the seat and the pair are put back whatever happens below.
      const [keptSeat] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, AGENT_SEAT_KEY));
      const keptPair = await db.select().from(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
      try {
        // The holder IS the AI number and the screen names the colleague: he speaks for the number (`maySpeakForSeat`);
        // without the super_admin role he does not run the AI (`mayRunAgent`) — the vouch is a standing permission for
        // the MACHINE, the page's own door.
        await db.insert(settings).values({ key: AGENT_SEAT_KEY, value: ownerId }).onConflictDoUpdate({ target: settings.key, set: { value: ownerId } });
        await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
        await db.insert(agentDesignations).values({ topic: 'supervisor', userId: otherId, rank: 1 });
        const d = await quoted();
        expect((await verdictOf(d.id))!.reasons).toEqual(['tariff_unconfirmed']);
        const r = await decideDraft(plainActor(otherId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: otherId });
        expect(r, JSON.stringify(r)).toMatchObject({ ok: true, status: 'approved' });
        expect(await outboxOf(d.id)).not.toBeNull();
        expect(await mark()).toBeNull();
        // …so the next truck quote still waits for whoever runs the AI.
        const next = await quoted({ peer: PEER2, question: QUESTION[1] });
        expect((await verdictOf(next.id))!.reasons).toEqual(['tariff_unconfirmed']);
      } finally {
        await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
        if (keptPair.length) await db.insert(agentDesignations).values(keptPair);
        if (keptSeat) await db.insert(settings).values({ key: AGENT_SEAT_KEY, value: keptSeat.value }).onConflictDoUpdate({ target: settings.key, set: { value: keptSeat.value } });
        else await db.delete(settings).where(eq(settings.key, AGENT_SEAT_KEY));
        await db.delete(notifications).where(and(eq(notifications.userId, otherId), like(notifications.type, 'Agent%')));
      }
    });

    /** The China column on `day` as /admin/tarif's editor posts it, with the 151-200 band at `price`. */
    async function cnList(day: string, price: number) {
      return (await tariffFor(day))
        .filter((b) => b.zone === 'cn')
        .map((b) => ({ min: b.minDensity, max: b.maxDensity, price: b.minDensity === 151 ? price : b.priceUsd, perKg: b.perKg }));
    }
    const cnStamp = async (day: string) => (await tariffLists(day)).zones.find((z) => z.zone === 'cn')!.stamp;
    /** The list in force on `day` — what the editor builds a list at `day` on (judge MR-3). */
    const cnBase = async (day: string) => (await tariffLists(day)).zones.find((z) => z.zone === 'cn')!.current?.date ?? '';
    /** This file writes the only list dated `day` (a fresh database's column is dated 2026-01-01): taken back after. */
    async function dropList(day: string) {
      await db.execute(sql`DELETE FROM calc_freight_tariffs WHERE zone = 'cn' AND effective_date = ${day}::date`);
      await db.execute(sql`DELETE FROM calc_tariff_lists WHERE zone = 'cn' AND effective_date = ${day}::date`);
    }

    it('the dictionary’s own writer, re-saving TODAY’s list in place, un-vouches the column — and an identical list is refused, never a silent version', async () => {
      const day = tashkentDay(T0);
      const [taken] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM calc_freight_tariffs WHERE zone = 'cn' AND effective_date = ${day}::date`);
      expect(taken!.n, 'a list already dated the machine’s day — this test would replace it').toBe(0);
      try {
        // 16 for 160 — the spec's own example — as a whole list from the machine's day.
        expect(await saveTariffList({ zone: 'cn', date: day, bands: await cnList(day, 16), seenStamp: await cnStamp(day), baseDate: await cnBase(day) }, { actorId: ownerId }, T0)).toEqual({ replaced: false });
        await pause();
        await vouch(new Date());
        expect(await tariffUnconfirmed(new Date())).toBe(false);
        // The same list again: nothing would change — refused in words, no new version for the AI's watch.
        await expect(
          saveTariffList({ zone: 'cn', date: day, bands: await cnList(day, 16), seenStamp: await cnStamp(day), baseDate: await cnBase(day) }, { actorId: ownerId }, T0),
        ).rejects.toMatchObject({ code: 'tariff_same' });
        expect(await tariffUnconfirmed(new Date())).toBe(false);
        await pause();
        // Typed back to 160 over the SAME date: the list is replaced, written anew — a write after his vouch.
        expect(await saveTariffList({ zone: 'cn', date: day, bands: await cnList(day, 160), seenStamp: await cnStamp(day), baseDate: await cnBase(day) }, { actorId: ownerId }, T0)).toEqual({ replaced: true });
        const [row] = await db
          .select({ at: calcFreightTariffs.createdAt, price: calcFreightTariffs.priceUsd })
          .from(calcFreightTariffs)
          .where(and(eq(calcFreightTariffs.zone, 'cn'), eq(calcFreightTariffs.effectiveDate, day), eq(calcFreightTariffs.minDensity, '151.00')));
        expect(Number(row!.price)).toBe(160);
        expect((await tariffChangedAt(day))!.getTime()).toBe(row!.at.getTime());
        expect(await tariffUnconfirmed(new Date())).toBe(true);
        // …and at the gate.
        const d = await quoted();
        expect((await verdictOf(d.id))!.reasons).toEqual(['tariff_unconfirmed']);
        expect(await pressDueAutos(DUE)).toBe(0);
      } finally {
        await dropList(day);
      }
    });

    it('a list dated TOMORROW un-vouches the column on its day — coming into force is a change — and not today', async () => {
      const tomorrow = new Date(Date.now() + 86_400_000);
      const day = tashkentDay(tomorrow);
      try {
        await saveTariffList({ zone: 'cn', date: day, bands: await cnList(day, 16), seenStamp: await cnStamp(day), baseDate: await cnBase(day) }, { actorId: ownerId });
        await pause();
        await vouch(new Date());
        expect(await tariffUnconfirmed(new Date())).toBe(false);
        expect(await tariffUnconfirmed(tomorrow)).toBe(true);
      } finally {
        await dropList(day);
      }
    });

    /**
     * Stage 4 «Sana» (DECISIONS #1880): the PRE-vouch — his ✅ for the column as it will stand on a day ahead (01.01,
     * when the website's table ends). The list carries a price no other test writes (157.37), so the audit row it
     * leaves behind (audit_log takes no DELETE) can vouch for no other column — and on a rerun the same column is
     * written AFTER that row's read moment, which is exactly the clause that refuses it.
     */
    it('a PRE-vouch for a list dated ahead lifts the hold on its day only — and a write after it, even back to the same prices, takes it back', async () => {
      const ahead = new Date(Date.now() + 2 * 86_400_000);
      const day = tashkentDay(ahead);
      const today = tashkentDay(new Date());
      const [taken] = await db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM calc_freight_tariffs WHERE zone = 'cn' AND effective_date > ${today}::date AND effective_date <= ${day}::date`,
      );
      expect(taken!.n, 'a list already dated ahead — the nearest-day line would name it').toBe(0);
      try {
        await saveTariffList({ zone: 'cn', date: day, bands: await cnList(day, 157.37), seenStamp: await cnStamp(day), baseDate: await cnBase(day) }, { actorId: ownerId });
        await pause();
        await vouch(new Date());
        const before = await mark();
        expect(await tariffUnconfirmed(new Date())).toBe(false);
        expect(await tariffUnconfirmed(ahead)).toBe(true);
        const fp = await tariffFingerprintFor(day);
        expect(fp).not.toBe(await currentTariffFingerprint());
        expect(await nextTariffPrevouch()).toEqual({ day, fingerprint: fp, vouched: false });

        // Refused in words: a day that is today, a day that is no day, a stamp of another column, somebody else.
        await expect(confirmTariff(actorOf(ownerId), fp, { actorId: ownerId }, { forDay: today })).rejects.toMatchObject({ code: 'tariff_day' });
        await expect(confirmTariff(actorOf(ownerId), fp, { actorId: ownerId }, { forDay: '2027-02-30' })).rejects.toMatchObject({ code: 'tariff_day' });
        await expect(
          confirmTariff(actorOf(ownerId), await currentTariffFingerprint(), { actorId: ownerId }, { forDay: day }),
        ).rejects.toMatchObject({ code: 'tariff_changed' });
        const sellerId = await makeUser(`Auto oldindan ${SUFFIX}`, 'sales_manager', '19');
        await expect(confirmTariff({ id: sellerId, roles: ['sales_manager'] }, fp, { actorId: sellerId }, { forDay: day })).rejects.toMatchObject({ code: 'forbidden' });
        expect(await tariffUnconfirmed(ahead)).toBe(true);

        expect(await confirmTariff(actorOf(ownerId), fp, { actorId: ownerId }, { forDay: day })).toBe('confirmed');
        expect(await tariffUnconfirmed(ahead)).toBe(false);
        expect(await nextTariffPrevouch()).toEqual({ day, fingerprint: fp, vouched: true });
        // Said once: the same press again writes nothing.
        expect(await confirmTariff(actorOf(ownerId), fp, { actorId: ownerId }, { forDay: day })).toBe('already');
        // Today's mark is not moved — the column in force today is not what he looked at.
        expect((await mark())!.getTime()).toBe(before!.getTime());
        expect(await tariffUnconfirmed(new Date())).toBe(false);

        // Corrected after his look: another column — held again.
        await pause();
        await saveTariffList({ zone: 'cn', date: day, bands: await cnList(day, 157.38), seenStamp: await cnStamp(day), baseDate: await cnBase(day) }, { actorId: ownerId });
        expect(await tariffUnconfirmed(ahead)).toBe(true);
        // …and typed back to the very prices he vouched for: the same stamp, but written AFTER his read — still held.
        await pause();
        await saveTariffList({ zone: 'cn', date: day, bands: await cnList(day, 157.37), seenStamp: await cnStamp(day), baseDate: await cnBase(day) }, { actorId: ownerId });
        expect(await tariffFingerprintFor(day)).toBe(fp);
        expect(await tariffUnconfirmed(ahead)).toBe(true);
        expect((await nextTariffPrevouch())!.vouched).toBe(false);
      } finally {
        await dropList(day);
      }
    });

    it('a ✅ on a card whose run began BEFORE his last vouch never moves the mark back', async () => {
      const d = await quoted();
      const [run] = await db.select({ at: agentRuns.createdAt }).from(agentRuns).where(eq(agentRuns.id, d.runId!));
      await pause();
      const later = new Date();
      await vouch(later);
      expect(later.getTime()).toBeGreaterThan(run!.at.getTime());
      const r = await decideDraft(actorOf(ownerId), d.id, 'send', { digest: await cardDigestOf(d.id) }, { actorId: ownerId });
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
      expect((await mark())!.getTime()).toBe(later.getTime());
    });

    it('«✅ Tarif to‘g‘ri» from somebody who is neither the holder nor a super_admin is `forbidden` — the service’s own door, and the bot’s', async () => {
      await vouch(null);
      const seen = await currentTariffFingerprint();
      const sellerId = await makeUser(`Auto sotuvchi ${SUFFIX}`, 'sales_manager', '09');
      try {
        await expect(confirmTariff({ id: sellerId, roles: ['sales_manager'] }, seen, { actorId: sellerId })).rejects.toMatchObject({ code: 'forbidden' });
        expect(await mark()).toBeNull();
        // The bot's door as it can really happen: a notice that went to the holder of THAT day, pressed after the
        // agent got another holder — the callback still carries the presser's own id.
        const press = await agentPress(sellerId, 't', sellerId, seen);
        expect(press.toast).toBe(TARIFF_CONFIRM_WORDS.forbidden);
        expect(press.reply).toBeUndefined();
        expect(await mark()).toBeNull();
      } finally {
        await db.update(users).set({ active: false }).where(eq(users.id, sellerId));
      }
    });

    // Fix pass 5 (the check of pass 3): the repeated press was pinned only on an UNCHANGED column — answering
    // «already» to any earlier ✅ left the whole suite green, and with it his ✅ on a column CHANGED since was a toast
    // saying «tasdiqlandi» over a mark that never moved: every priced reply refused `tariff_unconfirmed` for ever.
    it('«✅ Tarif to‘g‘ri» on a column CHANGED since his last ✅ confirms it again — the mark moves, once, audited', async () => {
      const audits = async () =>
        Number(
          (
            await db.execute<{ n: string }>(
              sql`SELECT count(*)::text AS n FROM audit_log WHERE entity_type = 'agent_send_caps' AND after->>'via' = 'tarif_togri'`,
            )
          )[0]!.n,
        );
      await vouch(null);
      const fp1 = await currentTariffFingerprint();
      expect(await confirmTariff(actorOf(ownerId), fp1, { actorId: ownerId })).toBe('confirmed');
      expect(await tariffUnconfirmed(new Date())).toBe(false);
      const first = (await mark())!;
      // Pressed again on the same column: said once, nothing moved (fix pass 3).
      expect(await confirmTariff(actorOf(ownerId), fp1, { actorId: ownerId })).toBe('already');
      expect((await mark())!.getTime()).toBe(first.getTime());
      await pause();
      // The China column edited after his ✅ — the new notice carries the new column's stamp.
      await editTariff({ minDensity: 151, maxDensity: 200, priceUsd: 171 });
      const fp2 = await currentTariffFingerprint();
      expect(fp2).not.toBe(fp1);
      expect(await tariffUnconfirmed(new Date())).toBe(true);
      const before = await audits();
      expect(await confirmTariff(actorOf(ownerId), fp2, { actorId: ownerId })).toBe('confirmed');
      expect((await audits()) - before).toBe(1);
      expect((await mark())!.getTime()).toBeGreaterThan(first.getTime());
      expect(await tariffUnconfirmed(new Date())).toBe(false);
      // …and the bot's door says it once more as «already», never a second mark.
      expect(await confirmTariff(actorOf(ownerId), fp2, { actorId: ownerId })).toBe('already');
      expect((await audits()) - before).toBe(1);
    });
  });

  /**
   * The review of 0148 as built (tests lens): the gate's money facts were proven on hand-built inputs only — the
   * lines that READ them off a stored draft (auto-send `autoFactsFor`) could each be set to the value that lets a
   * reply out («unnamed: false», «estimatesStored: true», «rail: false», a missing destination read as «not named»)
   * with the whole suite green. On real runs and on the draft as the database holds it, at the scheduling and again
   * at the press.
   */
  describe('the quote’s facts as `autoFactsFor` reads them off the stored draft (§1.1, §1.3, §1.8)', () => {
    /** The stored memory of a waiting quote, rewritten as an older writer — or a broken one — would have left it. */
    const rewriteMemory = (draftId: string, patch: string) =>
      db.execute(sql`UPDATE agent_drafts SET policy = jsonb_set(policy, '{memory}', ${sql.raw(patch)}) WHERE id = ${draftId}::uuid`);

    async function refusedAtThePress(draftId: string, reason: string) {
      expect(await pressDueAutos(DUE)).toBe(0);
      const v = await verdictOf(draftId);
      expect(v).toMatchObject({ state: 'refused' });
      expect(v!.reasons).toContain(reason);
      expect(await outboxOf(draftId)).toBeNull();
    }

    it('a price that does not restate the load it was priced for (kub, kg) is his — `estimate_unnamed`, at the scheduling', async () => {
      const d = await quoted({ reply: "Yukingiz uchun Toshkentgacha yo'lkira taxminan 800 $ bo'ladi. Boj va QQS alohida hisoblanadi." });
      expect(d.blocked).toBe(false);
      expect(await verdictOf(d.id)).toMatchObject({ eligible: false, reasons: ['estimate_unnamed'] });
      expect(await pressDueAutos(DUE)).toBe(0);
      expect(await outboxOf(d.id)).toBeNull();
    });

    it('…and one whose stored sources cannot be read names nothing — the press fails CLOSED', async () => {
      const d = await quoted();
      expect((await verdictOf(d.id))!.state).toBe('waiting');
      await rewriteMemory(d.id, `(policy->'memory') || '{"sources": "buzilgan"}'::jsonb`);
      await refusedAtThePress(d.id, 'estimate_unnamed');
    });

    it('a quote whose estimates were never stored (a draft from before 0148) is `money` at the press — nothing to price again', async () => {
      const d = await quoted();
      expect((await verdictOf(d.id))!.state).toBe('waiting');
      await rewriteMemory(d.id, `(policy->'memory') - 'estimates'`);
      await refusedAtThePress(d.id, 'money');
    });

    it('a rail chat’s price is his — `money` at the press, whatever the quote names', async () => {
      const d = await quoted();
      await rewriteMemory(d.id, `(policy->'memory') || '{"rail": true}'::jsonb`);
      await refusedAtThePress(d.id, 'money');
    });

    it('a memory that does not SAY whether another city was named reads as named — `foreign_destination` at the press', async () => {
      const d = await quoted();
      expect((d.policy as { memory: { foreignDestination: unknown } }).memory.foreignDestination).toBe(false);
      await rewriteMemory(d.id, `(policy->'memory') - 'foreignDestination'`);
      await refusedAtThePress(d.id, 'foreign_destination');
    });
  });

  /**
   * The review of 0148 as built (tests lens), spec §5.2 «one number everywhere»: the account's day cap he types is
   * read by FOUR doors — the send step (pinned in agent-outbox), his ✅, the gate's `budget_spent` and the page.
   * The last three were asserted by a line that restated them inside the test: each could go back to the constant
   * with the suite green — he types 5, the ✅ and the countdowns admit 80 and the step holds them till morning.
   */
  describe('the account’s day of sends is ONE number, through every door (§5.2)', () => {
    const dayCap = (n: number | null) => db.update(agentSendCaps).set({ dayCap: n }).where(eq(agentSendCaps.id, 1));
    // A cap typed here is CONFIGURATION for every test after it (#183): put back after each, pass or fail.
    afterEach(() => dayCap(caps.stored.dayCap));

    /** One AI send today: a plain reply he approved — its outbox row is what `sendsToday` counts. */
    async function oneSendToday() {
      const first = await drafted();
      const r = await decideDraft(actorOf(ownerId), first.id, 'send', { digest: await cardDigestOf(first.id) }, { actorId: ownerId });
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
      // «Today» is `T0`'s: pressed under the real clock between 22:00 and midnight the row is born held for the morning,
      // and the day it is counted in is the one it leaves in (today.ts).
      await db.update(agentOutbox).set({ queuedAt: T0, nextStepAt: T0, releaseAt: null }).where(eq(agentOutbox.draftId, first.id));
    }

    it('his ✅: a typed cap of 1 and one AI send today → `budget_spent`, nothing queued — and with the box empty the same ✅ goes', async () => {
      await dayCap(1);
      await oneSendToday();
      const second = await drafted({ peer: PEER2 });
      const digest = await cardDigestOf(second.id);
      // Pressed in the day whose count it is: at 23:00 the same press asks the morning's room, and says so by its own word.
      const pressed = await inItsHour(T0, () => decideDraft(actorOf(ownerId), second.id, 'send', { digest }, { actorId: ownerId }));
      expect(pressed).toEqual({ ok: false, code: 'budget_spent' });
      expect(await outboxOf(second.id)).toBeNull();
      await dayCap(null);
      expect(await decideDraft(actorOf(ownerId), second.id, 'send', { digest }, { actorId: ownerId })).toMatchObject({ ok: true });
    });

    it('the gate: with that cap spent the next reply never counts down — `budget_spent` from its first second', async () => {
      await dayCap(1);
      await oneSendToday();
      const next = await drafted({ peer: PEER2 });
      expect(await verdictOf(next.id)).toMatchObject({ eligible: false, reasons: ['budget_spent'] });
      expect((await payloadOf(next.id)).autoAt).toBeNull();
    });

    it('the page prints the ceiling he typed — 150, then 5 — with 0148 landed', async () => {
      const config = (await readAgentConfig())!;
      await dayCap(150);
      expect((await agentToday(config, T0)).sendCeiling).toBe(150);
      await dayCap(5);
      expect((await agentToday(config, T0)).sendCeiling).toBe(5);
      await dayCap(null);
      expect((await agentToday(config, T0)).sendCeiling).toBe(DEFAULT_SEND_CAPS.dayCap);
    });
  });

  it('another city named anywhere in what the customer wrote: the estimate is his — `foreign_destination`', async () => {
    const d = await quoted({ question: "Yiwudan Andijonga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?" });
    expect((d.policy as { memory: { foreignDestination: boolean } }).memory.foreignDestination).toBe(true);
    expect((await verdictOf(d.id))!.reasons).toEqual(['foreign_destination']);
  });

  it('the website table’s 14-day notice: once, by day, to the holder — and «✅ Tarif to‘g‘ri» vouches for the column it was sent with', async () => {
    await vouch(null);
    await db.update(agentSendCaps).set({ tariffNoticeFor: null }).where(eq(agentSendCaps.id, 1));
    // The suites run with the notice OFF (vitest.config `AGENT_TARIFF_NOTICE`): this is the test it is on for. Its
    // days are the TABLE's own — read off `validThrough`, never typed — so the test says the same on any date.
    const first = tariffNoticeFrom(SITE_TARIFF.validThrough);
    const at = (offsetDays: number, utcHour: number) => {
      const d = new Date(`${first}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + offsetDays);
      d.setUTCHours(utcHour);
      return d;
    };
    expect(tariffNoticeOn()).toBe(false);
    expect(await tariffExpiryNotice(at(3, 7))).toBe(false);
    process.env.AGENT_TARIFF_NOTICE = 'on';
    onTestFinished(() => {
      process.env.AGENT_TARIFF_NOTICE = 'off';
    });
    // Before the fourteen days: nothing. In them, at night: nothing (its one chance would arrive in silence).
    expect(await tariffExpiryNotice(at(-1, 7))).toBe(false);
    expect(await tariffExpiryNotice(at(3, 20))).toBe(false);
    // By day: once — two sweeps at the same minute send one (the claim's compare-and-set), and a later one none.
    const both = await Promise.all([tariffExpiryNotice(at(3, 7)), tariffExpiryNotice(at(3, 7))]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await tariffExpiryNotice(at(4, 7))).toBe(false);
    const cards = await db
      .select({ payload: notifications.payload, userId: notifications.userId })
      .from(notifications)
      .where(and(eq(notifications.type, 'AgentTariffNotice'), eq(notifications.userId, ownerId)));
    expect(cards).toHaveLength(1);
    const payload = cards[0]!.payload as { fingerprint: string; holderId: string };
    expect(payload.fingerprint).toBe(await currentTariffFingerprint());
    // A press from a chat that is not the holder's confirms nothing.
    expect((await agentPress(otherId, 't', payload.holderId, payload.fingerprint)).toast).toMatch(/sizga emas/u);
    expect((await readSendCaps()).tariffConfirmedAt).toBeNull();
    // The column written since the notice: refused, never confirmed unseen.
    await editTariff({ minDensity: 151, maxDensity: 200, priceUsd: 170 });
    const changed = await agentPress(ownerId, 't', payload.holderId, payload.fingerprint);
    expect(changed.toast).toMatch(/o‘zgardi/u);
    // A two-step instruction («/admin/tarif»ni ko‘rib, sahifada tasdiqlang) is said where it STAYS — a toast is gone
    // in seconds (review of 0148 as built). The button stays: the column typed back is the column it was sent with.
    expect(changed.reply).toBe(TARIFF_CONFIRM_WORDS.tariff_changed);
    expect(changed.closeButtons).toBeUndefined();
    expect((await readSendCaps()).tariffConfirmedAt).toBeNull();
    await db.delete(calcFreightTariffs).where(inArray(calcFreightTariffs.id, madeTariffs.splice(0)));
    // The column as sent: confirmed — said in the chat (what records it there), and the notice has nothing left to press.
    const confirmed = await agentPress(ownerId, 't', payload.holderId, payload.fingerprint);
    expect(confirmed.toast).toMatch(/tasdiqlandi/u);
    expect(confirmed.reply).toMatch(/^✅ Xitoy tarifi tasdiqlandi/u);
    expect(confirmed.closeButtons).toBe(true);
    expect((await readSendCaps()).tariffConfirmedAt).not.toBeNull();
    // The page's door is the same function: a stamp it did not draw is refused in words.
    await expect(confirmTariff(actorOf(ownerId), '00000000', { actorId: ownerId })).rejects.toBeInstanceOf(TariffConfirmError);
    await db.delete(notifications).where(and(eq(notifications.type, 'AgentTariffNotice'), eq(notifications.userId, ownerId)));
  });
});

/**
 * The review of 0148 as built — what goes by ITSELF, on real runs (the model scripted, everything else real: the
 * tools, the policy, the plan `createDraft` writes, the sweep's press, the outbox). Each scenario is the review's own,
 * reproduced as written and then closed; beside each, the ordinary reply that must keep going.
 */
describe('0148 fix — what goes by itself, on real runs', () => {
  const PRICED = "5 kub, 1000 kg yukingiz uchun Toshkentgacha yo'lkira taxminan 800 $ bo'ladi. Boj va QQS alohida hisoblanadi.";
  const FIVE = ['greeting', 'qualification', 'faq', 'status', 'price'];
  /** A token of letters that makes each run's reply its own (never a figure, never the same text twice). */
  const TAG = SUFFIX.split('').map((d) => 'abcdefghij'[Number(d)]).join('');
  let caps: SendCaps = DEFAULT_SEND_CAPS;

  /** One customer burst and the run that answers its last line; the card shown on the machine's clock. */
  async function ran(lines: readonly string[], steps: { name: string; input: Record<string, unknown> }[], opts: { stored?: string } = {}) {
    if (opts.stored) {
      await db
        .insert(agentConversations)
        .values({ managerUserId: ownerId, peerId: PEER, locale: opts.stored })
        .onConflictDoUpdate({ target: [agentConversations.managerUserId, agentConversations.peerId], set: { locale: opts.stored } });
    }
    let anchor = 0n;
    for (const line of lines) anchor = await inbound(line);
    const out = await handleInbound(job(anchor), { callModel: scripted(steps), now: () => T0 });
    expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
    const draftId = (out as { draftId: string }).draftId;
    await shownAt(draftId, T0);
    const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
    return d!;
  }
  const truck = { name: 'yolkira_estimate', input: { weight_ref: 'w1', volume_ref: 'v1' } };
  const flight = { name: 'avia_estimate', input: { weight_ref: 'w1' } };
  const tick = (categories: string[]) => db.update(agentAutoConfig).set({ categories }).where(eq(agentAutoConfig.id, 1));
  /** Not pressed: the sweep finds nothing to press, no outbox row, the card still his. */
  async function staysHis(d: { id: string }) {
    expect(await pressDueAutos(DUE)).toBe(0);
    expect(await outboxOf(d.id)).toBeNull();
    expect(await draftStatus(d.id)).toBe('pending');
  }
  /** Pressed by the machine and queued. */
  async function goes(d: { id: string }) {
    const v = await verdictOf(d.id);
    expect(v, JSON.stringify(v?.reasons)).toMatchObject({ eligible: true, state: 'waiting', reasons: [] });
    expect(await pressDueAutos(DUE)).toBe(1);
    expect((await verdictOf(d.id))!.state).toBe('pressed');
    expect(await outboxOf(d.id)).toMatchObject({ status: 'agent' });
  }

  beforeAll(async () => {
    __forgetAgentFullP1Ready();
    caps = await readSendCaps();
  });
  beforeEach(async () => {
    await db.update(agentSendCaps).set({ tariffConfirmedAt: new Date() }).where(eq(agentSendCaps.id, 1));
  });
  afterAll(async () => {
    await __restoreSendCaps(caps);
  });

  describe('the blocker — a price in Chinese numerals', () => {
    const ZH = { language: 'zh', gloss_uz: 'Toshkentgacha yo‘lkira taxminan to‘qqiz yuz, boj va QQS alohida.' };

    it('(a) invented, no tool call, the four stored kinds: «到塔什干的运费大概九百左右» is blocked and never pressed', async () => {
      const d = await ran(['你好，我有货从义乌发到塔什干，运费多少钱？'], [compose('到塔什干的运费大概九百左右，不含关税和增值税。', { ...ZH, category: 'faq' })]);
      expect(d.blocked).toBe(true);
      expect((d.policy as { blocks: { code: string; detail?: string }[] }).blocks).toContainEqual({ rule: 'G1', code: 'number_unverifiable', detail: 'han_numeral' });
      const v = await verdictOf(d.id);
      expect(v!.eligible).toBe(false);
      expect(v!.reasons).toEqual(expect.arrayContaining(['blocked', 'numeral_unread']));
      await staysHis(d);
    });

    it('(b) mis-copied, «Narx» ticked, the tool said 800 $: «…运费大概六百左右» is blocked, `money_unread`, never pressed', async () => {
      await tick(FIVE);
      const d = await ran(
        ['你好，我有 5 m3 1000 kg 的货从义乌发到塔什干，运费多少钱？'],
        [truck, compose('到塔什干的运费大概六百左右，不含关税和增值税。', { ...ZH, category: 'price' })],
      );
      // The tool priced it — and the reply holds no figure of that estimate.
      expect((d.policy as { memory: { hasEstimate: boolean; estimates: { total: number }[] } }).memory).toMatchObject({ hasEstimate: true, estimates: [{ total: 800 }] });
      expect((d.policy as { ledger: unknown[] }).ledger).toEqual([]);
      const v = await verdictOf(d.id);
      expect(v!.reasons).toEqual(expect.arrayContaining(['blocked', 'money_unread', 'numeral_unread']));
      await staysHis(d);
    });

    it('…a Chinese numeral G1 has nothing to hold by keeps his ✅ and is still never the machine’s: `numeral_unread` alone', async () => {
      const d = await ran(['你好，你们有工厂吗？'], [compose('您好！我们有三家合作工厂，可以帮您找货。', { language: 'zh', gloss_uz: 'Salom! Uchta hamkor zavodimiz bor, tovar topishda yordam beramiz.', category: 'faq' })]);
      expect(d.blocked).toBe(false);
      expect((await verdictOf(d.id))!.reasons).toEqual(['numeral_unread']);
      await staysHis(d);
    });

    it('…and an ordinary Chinese reply still goes by itself — the language is open, the numerals are not', async () => {
      const d = await ran(
        ['你好，从中国运货到塔什干可以吗？'],
        [compose('您好！可以的。请告诉我货物的体积（立方米）和重量（公斤）。', { language: 'zh', gloss_uz: 'Salom! Ha, mumkin. Yukning hajmi (kub) va og‘irligini (kg) yozing.', category: 'qualification' })],
      );
      await goes(d);
    });
  });

  describe('`money_unread` holds a price nobody read — never the currency word', () => {
    const payment = SEED_FACTS.find((f) => f.key === 'payment@1')!.answer;

    it('the seeded payment answer («…soʻmda qilinadi; narx dollarda kelishiladi») goes by itself, as at main', async () => {
      expect(payment).toMatch(/dollarda/u);
      const d = await ran(["To'lov qanday qilinadi?"], [compose(payment, { category: 'faq' })]);
      expect((d.policy as { ledger: unknown[] }).ledger).toEqual([]);
      await goes(d);
    });

    it('«Narxni dollarda aytaman. …» goes too — with «Narx» ticked as well as not', async () => {
      await tick(FIVE);
      const d = await ran(['Salom, narxlar qanday?'], [compose(`Narxni dollarda aytaman. Yukingiz necha kub va necha kg ${TAG}?`, { category: 'qualification' })]);
      await goes(d);
    });

    it('a vague amount before its currency states a price no reader placed: the card is his', async () => {
      const d = await ran(['Salom, narxlar qanday?'], [compose('Kilosiga bir necha dollar atrofida bo‘ladi.', { category: 'faq' })]);
      const v = await verdictOf(d.id);
      expect(v!.reasons).toContain('money_unread');
      await staysHis(d);
    });
  });

  describe('the language is the customer’s by his own WORDS, over his whole burst', () => {
    const UZC = `Ассалому алайкум! Хитойдан юк олиб келишда ёрдам бераман. Юкингиз неча куб ва неча кг ${TAG}?`;

    it('Uzbek typed on a Russian keyboard (no ў қ ғ ҳ) in an Uzbek Cyrillic chat: the Uzbek Cyrillic reply goes', async () => {
      // (Fix pass 6: «Гуанчжоудан» — a place with an Uzbek case — is a mark now; written without its case, the line is unmarked.
      // Fix pass 7: «Кийим-кечак» is Uzbek's own word now — «Мебель», which both languages say, keeps it unmarked.)
      const d = await ran(['Мебель, Гуанчжоу жунатаман'], [compose(UZC, { language: 'uz_cyrl', category: 'qualification' })], { stored: 'uz_cyrl' });
      // An unconfident guess that leans on the conversation's own language (fix pass 4): only that language goes.
      expect((d.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'uz_cyrl', confident: false, leans: true });
      await goes(d);
    });

    it('a first-contact burst whose LAST line carries no mark — «5 куб 800 кг» — is read whole: Uzbek, and the reply goes', async () => {
      const d = await ran(['Ассалому алайкум', 'Гуанчжоудан юк бор эди', '5 куб 800 кг'], [compose(UZC, { language: 'uz_cyrl', category: 'qualification' })]);
      expect((d.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'uz_cyrl', confident: true });
      await goes(d);
    });

    it('«Hello» in an Uzbek chat is a loan word: the Uzbek reply goes', async () => {
      const d = await ran(['Hello'], [compose(undefined, { category: 'greeting' })], { stored: 'uz' });
      await goes(d);
    });

    // Fix pass 3: the burst is read whole, and a greeting of the OTHER language decided it «confidently» — the
    // greeting is no mark of either language, the customer's own words are.
    const RUQ = `Здравствуйте! Чтобы посчитать, напишите объём (куб) и вес (кг) груза ${TAG}?`;
    it.each([
      [['Ассалому алайкум', 'Сколько стоит доставка из Гуанчжоу в Ташкент?'], undefined],
      [['Ассалому алайкум', 'Груз готов, когда заберёте?'], 'ru'],
      [['хоп', 'тогда отправляйте, сколько будет стоить?'], 'ru'],
    ] as const)('«%s» (stored %s): the Russian reply goes — «Ассалому алайкум» is every customer’s greeting', async (lines, stored) => {
      const d = await ran(lines, [compose(RUQ, { language: 'ru', category: 'qualification' })], stored ? { stored } : {});
      expect((d.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'ru', confident: true });
      await goes(d);
    });

    it('«Здравствуйте» on top of an unmarked Uzbek line in an Uzbek Cyrillic chat: the Uzbek Cyrillic reply goes', async () => {
      // (Fix pass 7: «Мебель» for «Кийим-кечак», which marks Uzbek now.)
      const d = await ran(['Здравствуйте', 'Мебель, Гуанчжоу жунатаман'], [compose(UZC, { language: 'uz_cyrl', category: 'qualification' })], { stored: 'uz_cyrl' });
      expect((d.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'uz_cyrl', confident: false, leans: true });
      await goes(d);
    });

    it('«Assalomu alaykum» on top of an English question: the English reply goes', async () => {
      const d = await ran(
        ['Assalomu alaykum', 'How much is shipping from Guangzhou to Tashkent?'],
        [compose(`Hello! Please send the volume (m3) and weight (kg) of your cargo ${TAG}.`, { language: 'en', category: 'qualification' })],
      );
      expect((d.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'en', confident: true });
      await goes(d);
    });

    it('…while an Uzbek-worded BODY under a Russian greeting is still Uzbek: the Russian reply is his', async () => {
      const d = await ran(['Здравствуйте', 'Гуанчжоудан юк бор эди, нархи қанча?'], [compose(RUQ, { language: 'ru', category: 'qualification' })]);
      expect((await verdictOf(d.id))!.reasons).toEqual(['language']);
      await staysHis(d);
    });

    it('…while a customer whose words ARE Uzbek never gets a Russian reply by itself, nor a Russian one an Uzbek reply', async () => {
      const ru = await ran(['Ассалому алайкум, Хитойдан юк борми, нархи қанча?'], [compose(`Здравствуйте! Напишите объём и вес груза ${TAG}?`, { language: 'ru', category: 'qualification' })]);
      expect((await verdictOf(ru.id))!.reasons).toEqual(['language']);
      await staysHis(ru);
      await clearChats();
      const uzc = await ran(['Здравствуйте, сколько стоит доставка из Китая?'], [compose(UZC, { language: 'uz_cyrl', category: 'qualification' })]);
      expect((await verdictOf(uzc.id))!.reasons).toEqual(['language']);
    });

    // Fix pass 6 (the hunt #3): the chat's remembered language is only what the customer's message SAID. An unconfident
    // fallback stored as the language — the model's own reply language, or a guess — became the next turn's lean, and an
    // Uzbek line with no mark let a Russian reply go by itself.
    it('only what his message said is remembered — an unmarked line stores nothing, and its reply is his', async () => {
      const remembered = async () =>
        (
          await db
            .select({ locale: agentConversations.locale })
            .from(agentConversations)
            .where(and(eq(agentConversations.managerUserId, ownerId), eq(agentConversations.peerId, PEER)))
        )[0]?.locale ?? null;
      const unmarked = await ran(['Груз из Иу, 3 куб, 400 кг'], [compose(RUQ, { language: 'ru', category: 'qualification' })]);
      expect((unmarked.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'ru', confident: false });
      expect((await verdictOf(unmarked.id))!.reasons).toEqual(['language']);
      await staysHis(unmarked);
      expect(await remembered()).toBeNull();
      await clearChats();
      // …and a line that says its language is remembered as it said it.
      const marked = await ran(['Мен Иудан юбордим'], [compose(UZC, { language: 'uz_cyrl', category: 'qualification' })]);
      expect((marked.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'uz_cyrl', confident: true });
      await goes(marked);
      expect(await remembered()).toBe('uz_cyrl');
    });

    // Fix pass 7 (the check #1): what the run READ over the whole burst is remembered — never the last line alone. A
    // greeting sent as its own message, then the request: the reply went, and «ru» was forgotten, so every later «800 кг»
    // was held for ever.
    it('the burst’s own reading is remembered — a greeting line before an unmarked request leaves «ru» for the next turn', async () => {
      const remembered = async () =>
        (
          await db
            .select({ locale: agentConversations.locale })
            .from(agentConversations)
            .where(and(eq(agentConversations.managerUserId, ownerId), eq(agentConversations.peerId, PEER)))
        )[0]?.locale ?? null;
      const greeted = await ran(['Здравствуйте', 'Груз из Гуанчжоу, 5 куб'], [compose(RUQ, { language: 'ru', category: 'qualification' })]);
      expect((greeted.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'ru', confident: false, leans: true });
      await goes(greeted);
      expect(await remembered()).toBe('ru');
      await clearChats();
      // …and a confident burst whose LAST line says nothing: «Assalomu alaykum, yukim qayerda?» / «GS777» is Uzbek.
      const coded = await ran(['Assalomu alaykum, yukim qayerda?', 'GS777'], [compose(undefined, { category: 'greeting' })]);
      expect((coded.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'uz', confident: true });
      expect(await remembered()).toBe('uz');
    });

    // Fix pass 8 (the check #1): a chat whose lines said no language — «GS777», «👍», an unmarked Russian line — held every
    // later unmarked line by «language», and his ✅ on the held reply taught it nothing. HIS press teaches the chat the
    // language he approved, where it stores none (locale `approvedLocale`, decide's `coalesce`).
    describe('his ✅ teaches the chat the language he approved (fix pass 8, the check #1)', () => {
      const remembered = async () =>
        (
          await db
            .select({ locale: agentConversations.locale })
            .from(agentConversations)
            .where(and(eq(agentConversations.managerUserId, ownerId), eq(agentConversations.peerId, PEER)))
        )[0]?.locale ?? null;
      const press = (draftId: string, digest?: string) => decideDraft(actorOf(ownerId), draftId, 'send', digest ? { digest } : {}, { actorId: ownerId });
      /** The pump sends his approved reply — the outbox row 'sent', the thread's copy (`recordSent`). */
      async function sent(draftId: string, at: Date) {
        msgSeq += 1n;
        await applyAgentOutcome((await agentRowById((await outboxOf(draftId))!.id))!, { kind: 'sent', tgMessageId: msgSeq }, alarmAccount(), at);
      }
      /** A later burst on the machine's clock: his lines a minute before `at`, the run at `at`, the card shown then. */
      async function later(lines: readonly string[], steps: { name: string; input: Record<string, unknown> }[], at: Date) {
        let anchor = 0n;
        for (const line of lines) anchor = await inbound(line, PEER, at);
        const out = await handleInbound(job(anchor), { callModel: scripted(steps), now: () => at });
        expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
        const draftId = (out as { draftId: string }).draftId;
        await shownAt(draftId, at);
        const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
        return d!;
      }
      const T1 = new Date(T0.getTime() + 6 * 60_000);

      it('«GS777» is held by the language; his ✅ on the Uzbek reply teaches «uz» — and the next «GS778» leans on it and goes', async () => {
        const first = await ran(['GS777'], [compose(`Ha, yordam beraman. Qanday yuk ${TAG}?`)]);
        expect((first.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: null, confident: false });
        expect((await verdictOf(first.id))!.reasons).toEqual(['language']);
        expect(await remembered()).toBeNull();
        expect(await press(first.id, await cardDigestOf(first.id))).toMatchObject({ ok: true, status: 'approved' });
        expect(await remembered()).toBe('uz');
        await sent(first.id, new Date(T0.getTime() + 3 * 60_000));
        const next = await later(['GS778'], [compose(`Albatta. Yukingiz qayerda ${TAG}?`)], T1);
        expect((next.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'uz', confident: false, leans: true });
        expect(await verdictOf(next.id)).toMatchObject({ eligible: true, reasons: [], state: 'waiting' });
        expect(await pressDueAutos(new Date(T1.getTime() + HOLD_MS + 1_000))).toBe(1);
        // …and only THAT language: a Russian reply to the same line is his.
        await clearChats();
        await db.insert(agentConversations).values({ managerUserId: ownerId, peerId: PEER, locale: 'uz' });
        const ru = await ran(['GS778'], [compose(`Конечно. Где ваш груз ${TAG}?`, { language: 'ru' })]);
        expect((await verdictOf(ru.id))!.reasons).toEqual(['language']);
      });

      it('his OWN words teach what they say — «Сколько …?» on a draft the machine wrote in Uzbek Cyrillic teaches «ru»', async () => {
        const d = await ran(['Груз из Гуанчжоу'], [compose(`Юкингиз неча куб ${TAG}?`, { language: 'uz_cyrl', category: 'qualification' })]);
        expect((await verdictOf(d.id))!.reasons).toEqual(['language']);
        expect(await submitOwnText(actorOf(ownerId), d.id, 'Здравствуйте! Сколько кубов и какой вес у груза?', { actorId: ownerId })).toMatchObject({ ok: true });
        expect(await press(d.id)).toMatchObject({ ok: true, status: 'approved' });
        expect(await remembered()).toBe('ru');
      });

      it('his ❌ and 🙋 teach nothing — only the reply he lets go', async () => {
        const rejected = await ran(['GS777'], [compose(`Ha, yordam beraman. Qanday yuk ${TAG}?`)]);
        expect(await decideDraft(actorOf(ownerId), rejected.id, 'reject', {}, { actorId: ownerId })).toMatchObject({ ok: true });
        expect(await remembered()).toBeNull();
        await clearChats();
        const taken = await ran(['GS777'], [compose(`Ha, yordam beraman. Qanday yuk ${TAG}?`)]);
        expect(await decideDraft(actorOf(ownerId), taken.id, 'human', {}, { actorId: ownerId })).toMatchObject({ ok: true });
        expect(await remembered()).toBeNull();
      });

      it('never over what the chat stores — nor over what the draft he pressed says the customer spoke', async () => {
        // The chat stores «ru»; his draft carries no reading of its own (one written before its run read one): his ✅ on an
        // Uzbek reply leaves «ru» as it stands.
        const stored = await ran(['GS777'], [compose(`Ha, yordam beraman. Qanday yuk ${TAG}?`)], { stored: 'ru' });
        await db
          .update(agentDrafts)
          .set({ policy: sql`jsonb_set(${agentDrafts.policy}, '{memory}', (${agentDrafts.policy}->'memory') - 'customerLocale')` })
          .where(eq(agentDrafts.id, stored.id));
        expect(await press(stored.id, await cardDigestOf(stored.id))).toMatchObject({ ok: true, status: 'approved' });
        expect(await remembered()).toBe('ru');
        await clearChats();
        // Nothing stored, and the draft's reading says the customer spoke Russian (a lean the run did not remember — fix
        // pass 6 stored only a confident one): his ✅ on an Uzbek Cyrillic reply teaches nothing.
        const leaned = await ran(['Здравствуйте', 'Груз из Гуанчжоу, 5 куб'], [compose(`Юкингиз неча кг ${TAG}?`, { language: 'uz_cyrl', category: 'qualification' })]);
        expect((leaned.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'ru', confident: false, leans: true });
        await db.update(agentConversations).set({ locale: null }).where(and(eq(agentConversations.managerUserId, ownerId), eq(agentConversations.peerId, PEER)));
        expect(await press(leaned.id, await cardDigestOf(leaned.id))).toMatchObject({ ok: true, status: 'approved' });
        expect(await remembered()).toBeNull();
      });
    });
  });

  describe('an admitted quote never launders the model’s label', () => {
    beforeEach(() => tick(FIVE));
    const ANGRY = "Yiwudan Toshkentga 5 kub 1000 kg yuk bor, juda qimmat olyapsizlar, norozi man! Yo'lkira qancha?";

    it('a quote labelled «complaint» is his — `complaint`, never pressed (stage 1a: «other» is a free label now)', async () => {
      // DELIBERATE EDIT (stage 1a §6.2): the ticked label left the gate; the complaint is its own refusal.
      const d = await ran([ANGRY], [truck, compose(PRICED, { category: 'complaint' })]);
      expect((await verdictOf(d.id))!.reasons).toEqual(['complaint']);
      await staysHis(d);
    });

    it('a status claim riding the quote, with the cargo never read: `status_unbacked`', async () => {
      const d = await ran(["Yiwudan Toshkentga 5 kub 1000 kg yuk bor, yo'lkira qancha? Oldingi yukim qayerda?"], [truck, compose(PRICED, { category: 'status' })]);
      expect((await verdictOf(d.id))!.reasons).toEqual(['status_unbacked']);
      await staysHis(d);
    });

    it('…and the same quote labelled «price» goes', async () => {
      const d = await ran(["Yiwudan Toshkentga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?"], [truck, compose(PRICED, { category: 'price' })]);
      await goes(d);
    });
  });

  describe('the Tashkent price never goes to a customer who named another city', () => {
    beforeEach(() => tick(FIVE));

    it.each([
      "Yiwudan Qarshi shahriga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?",
      "Yiwudan Olmaotaga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?",
      "Yiwudan Osh shahriga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?",
      "Yiwudan Xivaga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?",
    ])('«%s» → `foreign_destination`', async (question) => {
      const d = await ran([question], [truck, compose(PRICED, { category: 'price' })]);
      expect((d.policy as { memory: { foreignDestination: boolean } }).memory.foreignDestination).toBe(true);
      expect((await verdictOf(d.id))!.reasons).toEqual(['foreign_destination']);
      await staysHis(d);
    });

    // Fix pass 3: the neighbours of those spellings in each language, and a destination no list holds — read off the
    // customer's own grammar («…dan X-ga», «из … в X», «from … to X»). Each reply the mandated Tashkent quote in the
    // customer's own language: everything else about it goes.
    it.each([
      ['uz', "Yiwudan O‘shga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", PRICED],
      ['uz', "Yiwudan Tehronga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?", PRICED],
      ['uz_cyrl', 'Иудан Алматига 5 куб 1000 кг юк бор, нархи қанча?', `5 куб, 1000 кг юкингиз учун Тошкентгача йўлкира тахминан 800 $ бўлади. ${EXCLUSION_SENTENCE.uz_cyrl}`],
      ['ru', 'Здравствуйте, доставка из Иу в г. Карши, 5 куб 1000 кг, сколько стоит?', `5 куб, 1000 кг груза до Ташкента — доставка примерно 800 $. ${EXCLUSION_SENTENCE.ru}`],
      ['en', 'Hello, how much from Yiwu to Osh for 5 m3 1000 kg?', `For 5 m3, 1000 kg of cargo to Tashkent the freight is about $800. ${EXCLUSION_SENTENCE.en}`],
    ] as const)('%s «%s» → `foreign_destination`', async (language, question, reply) => {
      const d = await ran([question], [truck, compose(reply, { category: 'price', language })]);
      expect((d.policy as { memory: { foreignDestination: boolean } }).memory.foreignDestination).toBe(true);
      expect((await verdictOf(d.id))!.reasons).toEqual(['foreign_destination']);
      await staysHis(d);
    });

    it('…while the same quote to a customer bound for Tashkent goes — in his grammar too («Yiwudan Toshkent shahriga»)', async () => {
      const d = await ran(["Yiwudan Toshkent shahriga 5 kub 1000 kg yuk bor, yo'lkira qancha bo'ladi?"], [truck, compose(PRICED, { category: 'price' })]);
      expect((d.policy as { memory: { foreignDestination: boolean } }).memory.foreignDestination).toBe(false);
      await goes(d);
    });
  });

  describe('the flight’s PRICE goes by itself in every language — its address never (the armed avia rule, the reply’s own lists)', () => {
    beforeEach(() => tick(FIVE));
    const GLOSS = 'Toshkentgacha avia 30 kg uchun taxminan 510 $. Boj va QQS alohida hisoblanadi.';
    const QUOTES: readonly (readonly [string, string, string, Record<string, unknown>])[] = [
      ['uz', 'Guanchjoudan Toshkentga avia bilan 30 kg kiyim bor, narxi qancha?', `30 kg yukingiz uchun Toshkentgacha avia taxminan 510 $ bo'ladi. ${EXCLUSION_SENTENCE.uz}`, {}],
      ['uz_cyrl', 'Гуанчжоудан Тошкентга авиа билан 30 кг кийим бор, нархи қанча?', `30 кг юкингиз учун Тошкентгача авиа тахминан 510 $ бўлади. ${EXCLUSION_SENTENCE.uz_cyrl}`, {}],
      ['ru', 'Из Гуанчжоу в Ташкент авиа 30 кг одежды, сколько стоит?', `30 кг до Ташкента авиа примерно 510 $. ${EXCLUSION_SENTENCE.ru}`, {}],
      ['en', 'Hello, how much is air freight for 30 kg of clothes from Guangzhou to Tashkent?', `Air freight for your 30 kg shipment to Tashkent is about $510. ${EXCLUSION_SENTENCE.en}`, {}],
      ['zh', '你好，我有 30 kg 的衣服，从广州空运到塔什干多少钱？', `30公斤空运到塔什干大约510美元。${EXCLUSION_SENTENCE.zh}`, { gloss_uz: GLOSS }],
      ['fa', 'سلام، هزینه ارسال هوایی 30 kg لباس از گوانجو تا تاشکند چقدر است؟', `هزینه ارسال هوایی ۳۰ کیلو تا تاشکند حدود ۵۱۰ دلار است. ${EXCLUSION_SENTENCE.fa}`, { gloss_uz: GLOSS }],
    ];

    it.each(QUOTES)('%s: the mandated price-only quote asks him nothing and goes', async (language, question, reply, extra) => {
      const d = await ran([question], [flight, compose(reply, { language, category: 'price', ...extra })]);
      const [run] = await db.select({ toolCalls: agentRuns.toolCalls }).from(agentRuns).where(eq(agentRuns.id, d.runId!));
      expect(d.blocked, JSON.stringify([(d.policy as { blocks: unknown }).blocks, run?.toolCalls])).toBe(false);
      expect(d.needsOwner).toBe(false);
      expect((d.policy as { forcedQuestion?: unknown }).forcedQuestion).toBeUndefined();
      await goes(d);
    });

    it.each([
      ['ru', 'Из Гуанчжоу в Ташкент авиа 30 кг одежды, сколько стоит?', `30 кг до Ташкента авиа примерно 510 $. ${EXCLUSION_SENTENCE.ru} Сдайте груз в наш пункт приёма.`],
      ['uz', 'Guanchjoudan Toshkentga avia bilan 30 kg kiyim bor, narxi qancha?', `30 kg yukingiz uchun Toshkentgacha avia taxminan 510 $ bo'ladi. ${EXCLUSION_SENTENCE.uz} Yukni Guanchjoudagi qabul punktimizga olib boring.`],
    ] as const)('%s: a quote that directs the cargo is HIS question — forced, ✏️ only, never pressed', async (language, question, reply) => {
      const d = await ran([question], [flight, compose(reply, { language, category: 'price' })]);
      expect(d.needsOwner).toBe(true);
      expect((d.policy as { forcedQuestion?: unknown }).forcedQuestion).toBe('avia');
      expect(d.ownerQuestion).toMatch(/^Avia: 30 kg, qayerdan: Guangzhou/u);
      expect((await verdictOf(d.id))!.reasons).toContain('needs_owner');
      await staysHis(d);
    });

    // Fix pass 3: with «Narx» ticked the reply's own lists made ordinary replies in a flight chat his «avia manzilini
    // yozing» question — a request for a photo or a weight, a question where the cargo is, a price followed by «send a
    // photo». They go as they did with «Narx» unticked.
    it.each([
      ['ru', 'Здравствуйте, хочу отправить одежду авиа из Китая в Ташкент, сколько стоит?', `Здравствуйте! Напишите вес груза (кг) и пришлите фото товара ${TAG}?`, 'qualification'],
      ['en', 'Hello, I want to send clothes by air from China to Tashkent, how much?', `Hello! Is your cargo in Guangzhou or Yiwu ${TAG}?`, 'qualification'],
      [
        'en',
        'Hello, how much is air freight for 30 kg of clothes from Guangzhou to Tashkent?',
        `Air freight for your 30 kg shipment to Tashkent is about $510. ${EXCLUSION_SENTENCE.en} Please send a photo of the goods ${TAG}.`,
        'price',
      ],
    ] as const)('%s: «%s» answered «%s» asks him nothing and goes', async (language, question, reply, category) => {
      const d = await ran([question], category === 'price' ? [flight, compose(reply, { language, category })] : [compose(reply, { language, category })]);
      expect(d.needsOwner).toBe(false);
      expect((d.policy as { forcedQuestion?: unknown }).forcedQuestion).toBeUndefined();
      await goes(d);
    });

    it('with «Narx» unticked every quoted flight asks him, as it always has — the Russian one too', async () => {
      await tick(['greeting', 'qualification', 'faq', 'status']);
      const d = await ran(['Из Гуанчжоу в Ташкент авиа 30 кг одежды, сколько стоит?'], [flight, compose(`30 кг до Ташкента авиа примерно 510 $. ${EXCLUSION_SENTENCE.ru}`, { language: 'ru', category: 'price' })]);
      expect(d.needsOwner).toBe(true);
      expect((d.policy as { forcedQuestion?: unknown }).forcedQuestion).toBe('avia');
    });

    /**
     * The review of 0148 as built (tests lens): the price act is `price` ticked AND the layer armed
     * (auto-send `priceActArmedOf`), read ONCE per run — and every test handed `priceArmed` in by hand, so the one
     * line that decides whether a flight's price goes without asking him could drop either half with everything
     * green. Through a real run: what the run made of the quote, and the two sentences the MODEL was given — rule 9
     * of the cached head and the avia tool's own answer — each the armed one or today's, never a mix.
     */
    describe('the price act is read through the run — «Narx» ticked AND the layer armed, or every word is today’s (§1.2)', () => {
      const ARMED_HEAD = 'Avia narxini aytsang — faqat narxni ayt';
      const TODAY_HEAD = "Avia narxini aytsang yoki mijoz avia bilan jo'natmoqchi bo'lsa";
      const ARMED_TOOL = 'Faqat narxni ayt';
      const TODAY_TOOL = 'Avia uchun manzilni AI aytmaydi —';

      /** One flight quote through a real run, with what the model was shown. */
      async function flightRun() {
        const anchor = await inbound('Guanchjoudan Toshkentga avia bilan 30 kg kiyim bor, narxi qancha?');
        const requests: ModelRequest[] = [];
        const model = scripted([flight, compose(`30 kg yukingiz uchun Toshkentgacha avia taxminan 510 $ bo'ladi. ${EXCLUSION_SENTENCE.uz}`, { category: 'price' })]);
        const out = await handleInbound(job(anchor), {
          callModel: (async (req: ModelRequest) => {
            requests.push(req);
            return model(req);
          }) as CallModel,
          now: () => T0,
        });
        expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'draft' });
        const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, (out as { draftId: string }).draftId));
        const [run] = await db.select({ toolCalls: agentRuns.toolCalls }).from(agentRuns).where(eq(agentRuns.id, d!.runId!));
        const tool = (run!.toolCalls as { name: string; text: string }[]).find((t) => t.name === 'avia_estimate')!;
        return { d: d!, head: requests[0]!.systemCached ?? '', tool: tool.text };
      }

      it('ticked and armed: the price alone — no question, the armed rule 9 and the armed tool words', async () => {
        const { d, head, tool } = await flightRun();
        expect(d.needsOwner).toBe(false);
        expect(d.ownerQuestion ?? '').toBe('');
        expect(head).toContain(ARMED_HEAD);
        expect(head).not.toContain(TODAY_HEAD);
        expect(tool).toContain(ARMED_TOOL);
        expect(tool).not.toContain(TODAY_TOOL);
      });

      it('ticked but the layer DISARMED: the quoted flight asks him with the cargo, and every word is today’s', async () => {
        await db.update(agentAutoConfig).set({ armedAt: null, armedBy: null }).where(eq(agentAutoConfig.id, 1));
        const { d, head, tool } = await flightRun();
        expect(d.needsOwner).toBe(true);
        expect((d.policy as { forcedQuestion?: unknown }).forcedQuestion).toBe('avia');
        expect(d.ownerQuestion).toMatch(/^Avia: 30 kg, qayerdan: Guangzhou/u);
        expect(head).toContain(TODAY_HEAD);
        expect(head).not.toContain(ARMED_HEAD);
        expect(tool).toContain(TODAY_TOOL);
        expect(tool).not.toContain(ARMED_TOOL);
      });

      it('armed but «Narx» UNTICKED — the shipped state: the same, byte for byte as before 0148', async () => {
        await tick(['greeting', 'qualification', 'faq', 'status']);
        const { d, head, tool } = await flightRun();
        expect(d.needsOwner).toBe(true);
        expect(d.ownerQuestion).toMatch(/^Avia: 30 kg, qayerdan: Guangzhou/u);
        expect(head).toContain(TODAY_HEAD);
        expect(head).not.toContain(ARMED_HEAD);
        expect(tool).toContain(TODAY_TOOL);
        expect(tool).not.toContain(ARMED_TOOL);
      });
    });
  });

  describe('the six languages on real runs — the customer’s own, or the card is his (§4)', () => {
    it('an Uzbek Latin customer answered in ENGLISH: the scripts agree (G5 passes) and the language does not — `language`, never pressed', async () => {
      const d = await ran(['Assalomu alaykum, Xitoydan yuk olib kelasizlarmi?'], [compose(`Hello! Yes, we ship from China. What is your cargo ${TAG}?`, { language: 'en', category: 'qualification' })]);
      expect(d.blocked).toBe(false);
      expect((d.policy as { memory: { customerLocale: unknown } }).memory.customerLocale).toEqual({ locale: 'uz', confident: true });
      expect((await verdictOf(d.id))!.reasons).toEqual(['language']);
      await staysHis(d);
    });

    it.each([
      ['en', 'Hello, do you ship cargo from China to Tashkent?', (tag: string) => `Hello! Yes, we do. What is your cargo ${tag}?`, {}],
      ['fa', 'سلام، آیا از چین به تاشکند بار می‌برید؟', (tag: string) => `سلام! بله، می‌بریم. بار شما چیست ${tag}؟`, { gloss_uz: 'Salom! Ha, olib kelamiz. Yukingiz nima?' }],
    ] as const)('%s: a customer who writes it is answered in it, and the reply goes by itself', async (language, question, reply, extra) => {
      const d = await ran([question], [compose(reply(TAG), { language, category: 'qualification', ...extra })]);
      expect((d.policy as { memory: { customerLocale: { locale: string; confident: boolean } } }).memory.customerLocale).toEqual({ locale: language, confident: true });
      await goes(d);
    });
  });
});
