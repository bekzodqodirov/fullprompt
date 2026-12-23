import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Who may speak for the AI's own number (stage 1b §4.3 and §5, his 5 b) against a real database. The pair on
 * «Kim javob beradi» (`supervisor`, rank 1 and rank 2) presses ✅ ❌ 🙋 ✏️ ✍️ ⏸ for the seat; a person outside
 * the pair is refused every one of them, a super_admin included; on a personal number nobody but its holder presses;
 * 📌 👤 ✖ and 📝 stay the rank-1 person's; 👎 on a card is the pair's, on the 20:10 sample an arming super_admin's
 * (J17 — the deputy does not open the AI page). Law 4: a deputy who cannot read a reply's price may ✅ or ❌ it and
 * never rewrite it (`price_hidden`). And every ACT of an approval runs as the holder while the press is the presser's
 * — the follow-up date here; the VED job is in the calc file, the China column's vouch in the auto file.
 *
 * Clocks are LITERALS where a fixture needs one (#1790). agent_config, agent_auto_config, the `supervisor`
 * designations, the seat setting and the CRM's send switch are CONFIGURATION (#183): put back in afterAll. Fixture
 * users are deactivated, never deleted (the audit FK).
 */

// No press of this file may enqueue anything on the real queue: every card write kicks the Telegram drain and a ✍️
// answer queues the owner-answer job.
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));

/** Who is signed in at the AI page: its actions ask the session, and a test has none. */
const page: { actor: { id: string; roles: string[]; permissions: Set<string> } | null } = { actor: null };
vi.mock('@/modules/platform/rbac/authorize', async (original) => ({
  ...(await original<typeof import('@/modules/platform/rbac/authorize')>()),
  getActor: async () => page.actor,
}));
vi.mock('@/modules/platform/auth/session', async (original) => ({
  ...(await original<typeof import('@/modules/platform/auth/session')>()),
  requestMeta: async () => ({ ip: null, userAgent: null }),
}));
/** The paths the page's actions refreshed: ONE of them, and the action's answer carries the page the person has open, drawn anew. */
const refreshed: string[] = [];
vi.mock('next/cache', async (original) => ({
  ...(await original<typeof import('next/cache')>()),
  revalidatePath: (path: string) => void refreshed.push(path),
}));

import { db } from '@/modules/platform/db/client';
import {
  agentAutoChats,
  agentAutoVerdicts,
  agentCalcLinks,
  agentCases,
  agentConfig,
  agentConversations,
  agentDesignations,
  agentDrafts,
  agentOutbox,
  agentRuns,
  agentSamples,
  auditLog,
  calcRequests,
  clients,
  dealStages,
  deals,
  notifications,
  roles,
  settings,
  tgAccountGuard,
  tgAccounts,
  tgChatRules,
  tgMessages,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { actorGrants } from '@/modules/platform/rbac/authorize';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import {
  AUTO_FEEDBACK_WORDS,
  STOP_AUTO_WORDS,
  __restoreAutoConfig,
  autoFeedback,
  readAutoConfig,
  type AutoConfig,
} from '@/modules/wms/agent/auto-send';
import {
  ANSWER_TAKEN,
  ANSWER_TAKEN_NO_KB,
  ANSWER_WORDS,
  AUTO_BAD_TOAST,
  AUTO_BAD_WHY,
  AUTO_BAD_WHY_NOT_YOURS,
  AUTO_STOPPED_TOAST,
  DECIDE_WORDS,
  EDIT_PROMPT,
  OWN_TEXT_PLACED,
  PRICE_DRAFTED,
  PRICE_HIDDEN_WORDS,
  agentPress,
  agentText,
  answerKbRow,
  releaseEdit,
} from '@/modules/wms/agent/bot-door';
import { BLOCK_REMEDY, cardDigest, digestBody } from '@/modules/wms/agent/card';
import { __forgetAgentToliq1aReady, __restoreAgentConfig, readAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { handleCaseAnswer } from '@/modules/wms/agent/case-answer-job';
import { releaseEditing } from '@/modules/wms/agent/decide';
import { createDraft } from '@/modules/wms/agent/drafts';
import { handIsNotAnothers, handOf, heldByOther, notHeldByOther, wordsNotAnothers, wordsOfOther } from '@/modules/wms/agent/hand';
import { releaseForgottenEdits } from '@/modules/wms/agent/jobs';
import { LESSON_WORDS, lessonWhyRow, openLesson, teachesOnDraft } from '@/modules/wms/agent/lessons';
import { HUMAN_TAKEOVER_HOURS } from '@/modules/wms/agent/limits';
import { MASKED_PRICE } from '@/modules/wms/agent/numbers';
import { handleOwnerAnswer, tellNoAnswerDraft } from '@/modules/wms/agent/owner-answer-job';
import type { PolicyMemory } from '@/modules/wms/agent/policy-input';
import { markSample } from '@/modules/wms/agent/sample';
import { NO_KEY_LINE } from '@/modules/wms/agent/seat-cards';
import { cardRecipients, mayApproveKnowledge, maySpeakForSeat } from '@/modules/wms/agent/speakers';
import type { ComposedAction } from '@/modules/wms/agent/types';
import {
  agentAutoStopAction,
  agentCaseAnswerAction,
  agentCaseTakeAction,
  agentDecideAction,
  agentEditCloseAction,
  agentEditOpenAction,
  agentLessonOpenAction,
  agentLessonSaveAction,
  agentOwnTextAction,
  type AgentActionResult,
} from '@/modules/wms/agent/web-actions';
import { ERROR_KEYS } from '@/app/(protected)/suhbatlar/ai/labels';
import * as webCasesModule from '@/modules/wms/agent/web-cases';
import { webCases } from '@/modules/wms/agent/web-cases';
import { AGENT_PAGE } from '@/modules/wms/agent/web-door';
import { webDrafts } from '@/modules/wms/agent/web-page';
import { stampAgentPump } from '@/modules/wms/crm/account-guard';

const SUFFIX = String(Date.now()).slice(-6);
let peerSeq = BigInt(`57${SUFFIX}00`);
let anchorSeq = 7_100n;
/** The seat (no role), the pair (a super_admin, a seller), a VED, a super_admin outside the pair, a nobody, a personal number. */
const ids = { seat: '', boss: '', deputy: '', ved: '', other: '', stranger: '', personal: '' };
const account = { seat: '', personal: '' };
const client = { seat: '', personal: '' };
let configSnapshot: AgentConfig | null = null;
let autoSnapshot: AutoConfig | null = null;
let designationSnapshot: (typeof agentDesignations.$inferSelect)[] = [];
let seatSettingWas: unknown = null;
let sendingWas = false;

/** A reply the bot priced: his 💵's shape — the figure on a `price` draft, nothing else stored. */
const PRICED = { kind: 'price', finalBody: null, proposedBody: 'Hisob tayyor: yo‘lkira narxi — 1 200 $.' } as const;
/** The 20:10 sample's day: any literal — the mark reads the row, never the clock. */
const SAMPLE_DAY = '2026-11-17';
const MEMORY: PolicyMemory = {
  language: 'uz',
  customerScript: 'latin',
  sources: [],
  allowedPhones: [],
  allowedUrls: [],
  mapUrls: [],
  askedLocation: false,
  hasEstimate: false,
  ownCodes: [],
  managerName: null,
  canary: 'gsr-supervisors',
};

async function minted(label: string, n: number, role: string | null): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99877${SUFFIX}${n}`, fullName: `So‘zlovchi ${label} ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  if (role) {
    const r = await db.query.roles.findFirst({ where: eq(roles.code, role) });
    await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
  }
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

/** «Kim javob beradi»: rank 1, then rank 2 — or nobody. */
async function designate(pair: readonly string[]): Promise<void> {
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  if (pair.length) await db.insert(agentDesignations).values(pair.map((userId, i) => ({ topic: 'supervisor', userId, rank: i + 1 })));
}

/** Every chat this file opened, both numbers — in the order the foreign keys want (outbox and links name the draft). */
async function clearChats(): Promise<void> {
  const numbers = [ids.seat, ids.personal].filter(Boolean);
  if (!numbers.length) return;
  await db.delete(agentOutbox).where(inArray(agentOutbox.managerUserId, numbers));
  await db.delete(agentCalcLinks).where(inArray(agentCalcLinks.managerUserId, numbers));
  await db.delete(agentCases).where(inArray(agentCases.managerUserId, numbers));
  await db.delete(agentSamples).where(inArray(agentSamples.managerUserId, numbers));
  await db.delete(agentAutoVerdicts).where(inArray(agentAutoVerdicts.managerUserId, numbers));
  await db.delete(agentDrafts).where(inArray(agentDrafts.managerUserId, numbers));
  await db.delete(agentRuns).where(inArray(agentRuns.managerUserId, numbers));
  await db.delete(agentAutoChats).where(inArray(agentAutoChats.managerUserId, numbers));
  await db.delete(agentConversations).where(inArray(agentConversations.managerUserId, numbers));
  await db.delete(tgMessages).where(inArray(tgMessages.managerUserId, numbers));
}

/**
 * A draft written straight into the table on a chat of its own, with the customer's line it answers: every send
 * re-reads that anchor (none = «superseded») and the chat's client (another = «identity_changed»). No card, no model.
 */
async function draftOn(manager: string, clientId: string, over: Partial<typeof agentDrafts.$inferInsert> = {}): Promise<string> {
  peerSeq += 1n;
  anchorSeq += 1n;
  await db.insert(tgMessages).values({
    clientId,
    managerUserId: manager,
    peerId: peerSeq,
    tgMessageId: anchorSeq,
    direction: 'in',
    body: 'Yukim qachon keladi?',
    sentAt: new Date(Date.now() - 60_000),
  });
  const [d] = await db
    .insert(agentDrafts)
    .values({
      managerUserId: manager,
      peerId: peerSeq,
      anchorTgMessageId: anchorSeq,
      clientId,
      status: 'pending',
      finalBody: 'Ertaga yetib keladi.',
      ...over,
    })
    .returning({ id: agentDrafts.id });
  return d!.id;
}

/** A draft through `createDraft`, so its card is written — never sent: no anchor stands behind it. */
async function cardedDraft(manager: string, actions: ComposedAction[] = [], over: { body?: string; onThePeerOf?: string } = {}): Promise<string> {
  peerSeq += 1n;
  anchorSeq += 1n;
  const written = await createDraft({
    runId: null,
    managerUserId: manager,
    peerId: over.onThePeerOf ? (await draftRow(over.onThePeerOf)).peerId : peerSeq,
    clientId: null,
    leadId: null,
    identityStrength: null,
    anchorTgMessageId: anchorSeq,
    anchorEditedAt: null,
    kind: 'reply',
    body: over.body ?? 'Assalomu alaykum! Yukingiz qayerdan chiqadi?',
    glossUz: null,
    language: 'uz',
    category: 'greeting',
    confidence: 0.9,
    nextStep: null,
    policy: {
      blocks: [],
      warnings: [],
      ledger: [],
      memory: MEMORY,
      card: { customerLabel: 'JF · So‘zlovchi mijoz', lastOut: null, customerLines: ['Narxi qancha bo‘ladi?'] },
      notes: [],
    } as never,
    blocked: false,
    needsOwner: false,
    ownerQuestion: null,
    actions: actions as never,
    citedMessageIds: [],
    offerId: null,
  });
  if (written.kind !== 'written') throw new Error(`no draft written: ${written.kind}`);
  return written.draftId;
}

/** A question the AI put to him (`cardAsks`): the ✍️ door's draft. */
function questionOn(): Promise<string> {
  return draftOn(ids.seat, client.seat, {
    finalBody: null,
    proposedBody: 'Bir daqiqa, aniqlab beraman.',
    needsOwner: true,
    ownerQuestion: 'Ombor yakshanba kuni ishlaydimi?',
  });
}

/** A reply the machine's ✅ sent (state `pressed`) — what 👎 marks; `sampled` puts it on the 20:10 sample too. */
async function sentByMachine(sampled = false): Promise<string> {
  const draft = await draftOn(ids.seat, client.seat, { status: 'approved', decidedBy: ids.seat, decidedAt: new Date() });
  const d = await draftRow(draft);
  await db.insert(agentAutoVerdicts).values({
    draftId: draft,
    managerUserId: ids.seat,
    peerId: d.peerId,
    eligible: true,
    state: 'pressed',
    dueAt: new Date(Date.now() - 60_000),
    pressedAt: new Date(Date.now() - 30_000),
  });
  if (sampled) await db.insert(agentSamples).values({ day: SAMPLE_DAY, draftId: draft, managerUserId: ids.seat, peerId: d.peerId, pos: 1 });
  return draft;
}

/** A countdown running on a live draft (state `waiting`) — what ⏸ stops. */
async function counting(draft: string, outcome: string | null = null): Promise<void> {
  const d = await draftRow(draft);
  await db.insert(agentAutoVerdicts).values({
    draftId: draft,
    managerUserId: d.managerUserId,
    peerId: d.peerId,
    eligible: true,
    state: 'waiting',
    dueAt: new Date(Date.now() + 120_000),
    outcome,
  });
}

async function draftRow(id: string) {
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, id));
  return d!;
}

/** The card as the page draws it for this person — their own grants, so a bare id does not hide the seat's cards. */
async function pageOf(userId: string, draft: string) {
  return (await webDrafts({ id: userId, ...(await actorGrants(userId)) })).pending.find((d) => d.id === draft)!;
}

/** Signed in on the AI page as this person, with the grants they hold. */
async function asPage(userId: string, work: () => Promise<void>): Promise<void> {
  const grants = await actorGrants(userId);
  page.actor = { id: userId, roles: [...grants.roles], permissions: grants.permissions as Set<string> };
  try {
    await work();
  } finally {
    page.actor = null;
  }
}

/** The digest the card carries — what a ✅ under it posts back (card `cardDigest`). */
async function digestOf(id: string): Promise<string> {
  const d = await draftRow(id);
  return cardDigest(digestBody(d), (d.actions ?? []) as unknown[]);
}

function outboxOf(draftId: string) {
  return db.select().from(agentOutbox).where(eq(agentOutbox.draftId, draftId));
}

async function verdictOf(draftId: string) {
  const [v] = await db.select().from(agentAutoVerdicts).where(eq(agentAutoVerdicts.draftId, draftId));
  return v!;
}

/** Who the approval's audit row names — the presser, whoever the acts ran as. */
async function approvalActor(draftId: string): Promise<string | null | undefined> {
  const [row] = await db
    .select({ actorId: auditLog.actorId })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, 'agent_draft'),
        eq(auditLog.entityId, draftId),
        eq(auditLog.action, 'status_change'),
        sql`${auditLog.after} ->> 'status' = 'approved'`,
      ),
    );
  return row?.actorId;
}

type CardPayload = { draftId?: string; digest?: string; teach?: boolean };
async function copies(userId: string, draftId: string): Promise<CardPayload[]> {
  const rows = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentDraft')));
  return rows.map((r) => r.payload as CardPayload).filter((p) => p.draftId === draftId);
}

/** The pair of answers the two readers give one person about one number. */
async function speaks(actorId: string, manager: string): Promise<[boolean, boolean]> {
  return [await maySpeakForSeat(actorId, manager), await mayApproveKnowledge(actorId, manager)];
}

/** The actor the 20:10 sample's page action hands `markSample` — his roles as the database holds them. */
async function asActor(id: string): Promise<{ id: string; roles: readonly string[] }> {
  return { id, roles: (await actorGrants(id)).roles };
}

const DOOR = /faqat akkaunt egasi tasdiqlaydi/;

beforeAll(async () => {
  __forgetAgentToliq1aReady();
  configSnapshot = await readAgentConfig();
  autoSnapshot = await readAutoConfig();
  designationSnapshot = await db.select().from(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  seatSettingWas = await rawSetting(AGENT_SEAT_KEY);
  sendingWas = (await getSetting('tg_sending_enabled')) === true;
  ids.seat = await minted('AI raqami', 71, null);
  ids.boss = await minted('rahbar', 72, 'super_admin');
  ids.deputy = await minted('o‘rinbosar', 73, 'sales_manager');
  ids.ved = await minted('VED', 74, 'ved_manager');
  ids.other = await minted('boshqa admin', 75, 'super_admin');
  ids.stranger = await minted('begona', 76, null);
  ids.personal = await minted('shaxsiy raqam', 77, null);
  for (const [who, n] of [['seat', 71], ['personal', 77]] as const) {
    const [acc] = await db
      .insert(tgAccounts)
      .values({ managerUserId: ids[who], tgPhone: `+99878${SUFFIX}${n}`, sessionEnc: 'v1.x.y.z', status: 'active', lastSeenAt: new Date() })
      .returning({ id: tgAccounts.id });
    account[who] = acc!.id;
  }
  const [c1] = await db
    .insert(clients)
    .values({ clientCode: `JF${SUFFIX}1`, name: `So‘zlovchi mijoz ${SUFFIX}`, salesManagerId: ids.seat })
    .returning({ id: clients.id });
  client.seat = c1!.id;
  const [c2] = await db
    .insert(clients)
    .values({ clientCode: `JF${SUFFIX}2`, name: `Shaxsiy mijoz ${SUFFIX}`, salesManagerId: ids.personal })
    .returning({ id: clients.id });
  client.personal = c2!.id;
  await setSetting('tg_sending_enabled', true, ids.seat);
});

beforeEach(async () => {
  __forgetAgentToliq1aReady();
  await clearChats();
  await db.delete(notifications).where(inArray(notifications.userId, Object.values(ids)));
  await db.update(clients).set({ nextActionAt: null }).where(eq(clients.id, client.seat));
  await putSetting(AGENT_SEAT_KEY, ids.seat);
  await designate([ids.boss, ids.deputy]);
  await db
    .update(agentConfig)
    .set({
      mode: 'shadow',
      ownerUserId: ids.seat,
      sessionExclusiveAt: new Date(),
      sessionExclusiveBy: ids.seat,
      // A literal, before every clock a press reads (#1790).
      startedAt: new Date('2026-09-01T00:00:00Z'),
      dailyDraftCap: 150,
      dailyTokenCap: 3_000_000,
    })
    .where(eq(agentConfig.id, 1));
  await stampAgentPump(account.seat, true);
  await stampAgentPump(account.personal, true);
});

afterAll(async () => {
  await clearChats();
  const everyone = Object.values(ids).filter(Boolean);
  await db.delete(notifications).where(inArray(notifications.userId, everyone));
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  if (designationSnapshot.length) await db.insert(agentDesignations).values(designationSnapshot);
  await putSetting(AGENT_SEAT_KEY, seatSettingWas);
  await __restoreAgentConfig(configSnapshot);
  await __restoreAutoConfig(autoSnapshot);
  await setSetting('tg_sending_enabled', sendingWas, ids.seat);
  await db.delete(tgAccountGuard).where(inArray(tgAccountGuard.accountId, Object.values(account).filter(Boolean)));
  await db.delete(tgAccounts).where(inArray(tgAccounts.id, Object.values(account).filter(Boolean)));
  await db.delete(clients).where(inArray(clients.id, Object.values(client).filter(Boolean)));
  await db.delete(userRoles).where(inArray(userRoles.userId, everyone));
  await db.update(users).set({ active: false }).where(inArray(users.id, everyone));
  __forgetAgentToliq1aReady();
});

describe('who speaks for the AI number (stage 1b §5)', () => {
  it('the pair speaks for the seat, the knowledge is rank 1’s alone, a personal number is its holder’s', async () => {
    expect(await speaks(ids.seat, ids.seat)).toEqual([true, true]);
    expect(await speaks(ids.boss, ids.seat)).toEqual([true, true]);
    expect(await speaks(ids.deputy, ids.seat)).toEqual([true, false]);
    // No role opens it — a super_admin outside the pair is nobody here (§11.2: nobody named in code).
    expect(await speaks(ids.other, ids.seat)).toEqual([false, false]);
    expect(await speaks(ids.stranger, ids.seat)).toEqual([false, false]);
    expect(await cardRecipients(ids.seat)).toEqual([ids.boss]);
    expect(await cardRecipients(ids.seat, { escalated: true })).toEqual([ids.boss, ids.deputy]);

    expect(await speaks(ids.personal, ids.personal)).toEqual([true, true]);
    expect(await speaks(ids.boss, ids.personal)).toEqual([false, false]);
    expect(await cardRecipients(ids.personal)).toEqual([ids.personal]);

    // The AI moved to a personal number: the screen's seat alone opens nothing, on either number.
    await db.update(agentConfig).set({ ownerUserId: ids.personal }).where(eq(agentConfig.id, 1));
    expect(await speaks(ids.boss, ids.seat)).toEqual([false, false]);
    expect(await speaks(ids.boss, ids.personal)).toEqual([false, false]);
    await db.update(agentConfig).set({ ownerUserId: ids.seat }).where(eq(agentConfig.id, 1));

    // No AI number named on the screen: the pair is nobody's pair.
    await putSetting(AGENT_SEAT_KEY, null);
    expect(await speaks(ids.boss, ids.seat)).toEqual([false, false]);
    expect(await speaks(ids.seat, ids.seat)).toEqual([true, true]);
  });

  it('with the pair the card goes to rank 1 alone, drawn to teach — and only rank 1 teaches on it', async () => {
    const draft = await cardedDraft(ids.seat);
    const boss = await copies(ids.boss, draft);
    expect(boss).toHaveLength(1);
    expect(boss[0]!.teach).toBe(true);
    expect(await copies(ids.seat, draft)).toHaveLength(0);
    expect(await copies(ids.deputy, draft)).toHaveLength(0);
    expect(await teachesOnDraft(ids.boss, draft)).toBe(true);
    expect(await teachesOnDraft(ids.deputy, draft)).toBe(false);
  });

  it('with «Rahbar va o‘rinbosar» empty only the holder presses and the card is his alone', async () => {
    await designate([]);
    expect(await speaks(ids.boss, ids.seat)).toEqual([false, false]);
    expect(await speaks(ids.deputy, ids.seat)).toEqual([false, false]);
    expect(await cardRecipients(ids.seat)).toEqual([ids.seat]);
    expect(await cardRecipients(ids.seat, { escalated: true })).toEqual([ids.seat]);
    const draft = await cardedDraft(ids.seat);
    const seat = await copies(ids.seat, draft);
    expect(seat).toHaveLength(1);
    expect(seat[0]!.teach).toBe(true);
    expect(await copies(ids.boss, draft)).toHaveLength(0);
    // ⟨1a⟩'s fallback people are the ALARM's («rahbar va o‘rinbosar» by role) — never the pair: a super_admin presses
    // nothing on the AI number until the screen names him.
    expect((await agentPress(ids.boss, 's', draft, await digestOf(draft))).toast).toMatch(DOOR);
    expect((await draftRow(draft)).status).toBe('pending');
  });
});

describe('the deputy’s presses (his 5 b)', () => {
  it('✅ sends from the AI number: the press, the outbox row and the audit are his', async () => {
    const draft = await draftOn(ids.seat, client.seat);
    expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/);
    const d = await draftRow(draft);
    expect([d.status, d.decidedBy]).toEqual(['approved', ids.deputy]);
    const out = await outboxOf(draft);
    expect(out).toHaveLength(1);
    expect([out[0]!.managerUserId, out[0]!.queuedBy, out[0]!.body]).toEqual([ids.seat, ids.deputy, 'Ertaga yetib keladi.']);
    expect(await approvalActor(draft)).toBe(ids.deputy);
  });

  it('a priced reply is his to ✅ too (his q7 a)', async () => {
    const draft = await draftOn(ids.seat, client.seat, PRICED);
    expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/);
    const d = await draftRow(draft);
    expect([d.status, d.decidedBy]).toEqual(['approved', ids.deputy]);
    expect(await outboxOf(draft)).toHaveLength(1);
  });

  it('❌ and 🙋 are his', async () => {
    const rejected = await draftOn(ids.seat, client.seat);
    expect((await agentPress(ids.deputy, 'r', rejected, undefined)).toast).toBe('❌ Rad etildi');
    const r = await draftRow(rejected);
    expect([r.status, r.decidedBy]).toEqual(['rejected', ids.deputy]);

    const taken = await draftOn(ids.seat, client.seat);
    expect((await agentPress(ids.deputy, 'h', taken, undefined)).toast).toBe(`🙋 Suhbat ${HUMAN_TAKEOVER_HOURS} soat sizniki`);
    const t = await draftRow(taken);
    expect([t.status, t.decidedBy]).toEqual(['taken_over', ids.deputy]);
    const [conv] = await db
      .select({ until: agentConversations.humanUntil })
      .from(agentConversations)
      .where(and(eq(agentConversations.managerUserId, ids.seat), eq(agentConversations.peerId, t.peerId)));
    expect(conv?.until?.getTime() ?? 0).toBeGreaterThan(Date.now());
    expect(await outboxOf(rejected)).toHaveLength(0);
    expect(await outboxOf(taken)).toHaveLength(0);
  });

  it('✏️, his own words, then ✅: the reply that leaves the AI number is what he typed', async () => {
    const draft = await draftOn(ids.seat, client.seat);
    const open = await agentPress(ids.deputy, 'e', draft, undefined);
    expect([open.toast, open.reply, open.followUp]).toEqual(['✏️', EDIT_PROMPT, 'Ertaga yetib keladi.']);
    expect(open.arm).toEqual({ kind: 'agent_edit', payload: { draftId: draft } });
    const placed = await agentText(ids.deputy, open.arm!, 'Ertaga yetib keladi, rahmat.');
    const button = placed?.buttons?.[0]?.[0];
    expect(button?.text).toBe('✅ Yuborish');
    const digest = button!.callback_data.split(':')[3];
    expect(digest).toBe(await digestOf(draft));
    expect((await agentPress(ids.deputy, 's', draft, digest)).toast).toMatch(/^✅/);
    const out = await outboxOf(draft);
    expect(out.map((o) => [o.body, o.queuedBy])).toEqual([['Ertaga yetib keladi, rahmat.', ids.deputy]]);
  });

  it('✍️: the deputy answers the AI’s question; whether it joins the knowledge stays rank 1’s', async () => {
    const asked = await questionOn();
    const open = await agentPress(ids.deputy, 'j', asked, undefined);
    expect(open.toast).toBe('✍️');
    expect(open.arm).toEqual({ kind: 'agent_answer', payload: { draftId: asked } });
    expect(await agentText(ids.deputy, open.arm!, 'Ombor yakshanba kuni ham ishlaydi.', 123)).toEqual({ text: ANSWER_TAKEN_NO_KB });

    const bossAsked = await questionOn();
    const bossOpen = await agentPress(ids.boss, 'j', bossAsked, undefined);
    expect(await agentText(ids.boss, bossOpen.arm!, 'Ombor yakshanba kuni ham ishlaydi.', 124)).toEqual({
      text: ANSWER_TAKEN,
      buttons: answerKbRow(bossAsked),
    });

    const third = await questionOn();
    expect((await agentPress(ids.other, 'j', third, undefined)).toast).toBe(ANSWER_WORDS.not_found.slice(0, 190));
    expect((await draftRow(third)).status).toBe('pending');
  });

  it('⏸: the deputy stops the countdown; a person outside the pair cannot', async () => {
    const draft = await draftOn(ids.seat, client.seat);
    await counting(draft);
    expect((await agentPress(ids.other, 'a', draft, undefined)).toast).toBe(STOP_AUTO_WORDS.not_account_holder.slice(0, 190));
    expect((await verdictOf(draft)).state).toBe('waiting');
    expect((await agentPress(ids.deputy, 'a', draft, undefined)).toast).toBe(AUTO_STOPPED_TOAST);
    const v = await verdictOf(draft);
    expect([v.state, v.outcome, v.stoppedBy]).toEqual(['stopped', 'pause', ids.deputy]);
  });
});

describe('a person outside the pair', () => {
  it('is refused every press — a super_admin too — and his refused press stops no countdown', async () => {
    const draft = await draftOn(ids.seat, client.seat);
    await counting(draft);
    expect((await agentPress(ids.other, 's', draft, await digestOf(draft))).toast).toMatch(DOOR);
    expect((await agentPress(ids.other, 'r', draft, undefined)).toast).toMatch(DOOR);
    expect((await agentPress(ids.stranger, 'h', draft, undefined)).toast).toMatch(DOOR);
    expect((await agentPress(ids.stranger, 'e', draft, undefined)).toast).toMatch(DOOR);
    expect((await agentText(ids.other, { kind: 'agent_edit', payload: { draftId: draft } }, 'Salom'))?.text).toMatch(DOOR);
    const d = await draftRow(draft);
    expect([d.status, d.decidedBy, d.finalBody]).toEqual(['pending', null, 'Ertaga yetib keladi.']);
    expect(await outboxOf(draft)).toHaveLength(0);
    expect((await verdictOf(draft)).state).toBe('waiting');
  });

  it('on the page the countdown asks them for nothing: the card goes to the pair’s Telegram and ⏸ is the pair’s (review of the fixes, F14)', async () => {
    // A deputy whose role opens every chat, so the page lists the card; the machine's own words, so it counts down.
    await designate([ids.boss, ids.ved]);
    const draft = await draftOn(ids.seat, client.seat, { finalBody: null, proposedBody: 'Ertaga yetib keladi.' });
    await counting(draft, 'unseen');
    const theirs = await pageOf(ids.other, draft);
    expect(theirs.speaks).toBe(false);
    expect(theirs.cardText).toContain('hali yetib bormadi');
    expect(theirs.cardText).not.toMatch(/Telegramingizga|⏸/u);
    // The deputy may stop it — and it is not the deputy's Telegram the card is on its way to before it climbs.
    const deputy = await pageOf(ids.ved, draft);
    expect(deputy).toMatchObject({ speaks: true, autoWaiting: true });
    expect(deputy.cardText).toContain('⏸ bosing');
    expect(deputy.cardText).not.toContain('Telegramingizga');
  });

  it('a stale ✅ redraws every copy for a speaker; an outsider’s stale ✅ draws nothing', async () => {
    const draft = await cardedDraft(ids.seat);
    const drawn = (await copies(ids.boss, draft))[0]?.digest;
    expect(drawn).toBe(await digestOf(draft));
    await db.execute(sql`
      UPDATE notifications SET payload = jsonb_set(payload, '{digest}', '"deadbeef"')
      WHERE user_id = ${ids.boss} AND type = 'AgentDraft' AND payload ->> 'draftId' = ${draft}`);
    expect((await agentPress(ids.other, 's', draft, 'deadbeef')).toast).toMatch(DOOR);
    expect((await copies(ids.boss, draft))[0]?.digest).toBe('deadbeef');
    expect((await agentPress(ids.deputy, 's', draft, 'deadbeef')).toast).toMatch(/Karta o.zgargan/);
    expect((await copies(ids.boss, draft))[0]?.digest).toBe(drawn);
    expect((await draftRow(draft)).status).toBe('pending');
  });
});

describe('a personal number', () => {
  it('stays its holder’s alone: the pair presses nothing there, the holder sends', async () => {
    await db.update(agentConfig).set({ ownerUserId: ids.personal, sessionExclusiveBy: ids.personal }).where(eq(agentConfig.id, 1));
    const draft = await draftOn(ids.personal, client.personal);
    const digest = await digestOf(draft);
    expect((await agentPress(ids.boss, 's', draft, digest)).toast).toMatch(DOOR);
    expect((await agentPress(ids.deputy, 'r', draft, undefined)).toast).toMatch(DOOR);
    expect((await agentPress(ids.boss, 'e', draft, undefined)).toast).toMatch(DOOR);
    expect((await draftRow(draft)).status).toBe('pending');
    expect((await agentPress(ids.personal, 's', draft, digest)).toast).toMatch(/^✅/);
    const d = await draftRow(draft);
    expect([d.status, d.decidedBy]).toEqual(['approved', ids.personal]);
  });
});

describe('the knowledge is rank 1’s — never the deputy’s', () => {
  it('📌 👤 ✖ refuse the deputy, even with rank 1’s token; rank 1 arms 📌 and skips', async () => {
    const draft = await draftOn(ids.seat, client.seat, {
      status: 'approved',
      decidedBy: ids.boss,
      decidedAt: new Date(),
      needsOwner: true,
      finalBody: 'Ombor yakshanba kuni ham ishlaydi.',
    });
    for (const op of ['g', 'u', 'z'] as const) expect((await agentPress(ids.deputy, op, draft, undefined)).toast).toBe('Topilmadi');
    const kb = async () => ((await draftRow(draft)).policy as { kb?: string }).kb;
    expect(await kb()).toBeUndefined();
    const armed = await agentPress(ids.boss, 'g', draft, undefined);
    expect(armed.toast).toBe('📌 Tasdiqlang');
    const token = armed.buttons?.[0]?.[0]?.callback_data.split(':')[3];
    expect(token).toMatch(/^[0-9a-f]{8}$/);
    expect((await agentPress(ids.deputy, 'g', draft, token)).toast).toBe('Topilmadi');
    expect(await kb()).toBe('general_armed');
    expect((await agentPress(ids.boss, 'z', draft, undefined)).toast).toBe('✖ Saqlanmadi');
    expect(await kb()).toBe('skipped');
  });

  it('📝: the deputy opens no lesson; rank 1 does', async () => {
    const draft = await draftOn(ids.seat, client.seat, { finalBody: null, proposedBody: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?' });
    expect((await agentPress(ids.deputy, 'l', draft, undefined)).toast).toBe(LESSON_WORDS.not_found.slice(0, 190));
    const open = await agentPress(ids.boss, 'l', draft, undefined);
    expect(open.toast).toBe('📝');
    expect(open.arm).toEqual({ kind: 'agent_lesson', payload: { draftId: draft } });
  });
});

describe('👎 — the pair’s on a card, an arming super_admin’s on the 20:10 sample (J17)', () => {
  it('the deputy’s 👎 on a card marks it; the reason to teach is rank 1’s to write', async () => {
    const draft = await sentByMachine();
    expect(await agentPress(ids.deputy, 'f', draft, undefined)).toEqual({
      toast: AUTO_BAD_TOAST,
      reply: `${AUTO_BAD_TOAST}.\n${AUTO_BAD_WHY_NOT_YOURS}`,
    });
    expect((await verdictOf(draft)).feedback).toBe('bad');
  });

  it('rank 1’s 👎 offers «📝 Sababini yozish»', async () => {
    const draft = await sentByMachine();
    expect(await agentPress(ids.boss, 'f', draft, undefined)).toEqual({
      toast: AUTO_BAD_TOAST,
      reply: `${AUTO_BAD_TOAST}.\n${AUTO_BAD_WHY}`,
      buttons: lessonWhyRow(draft),
    });
    expect((await verdictOf(draft)).feedback).toBe('bad');
  });

  it('a nobody is refused on the card; the deputy cannot mark the sample (he never opens the page)', async () => {
    const draft = await sentByMachine(true);
    expect(await autoFeedback({ id: ids.stranger, roles: [] }, draft)).toEqual({ ok: false, code: 'not_account_holder' });
    expect((await agentPress(ids.stranger, 'f', draft, undefined)).toast).toBe(AUTO_FEEDBACK_WORDS.not_account_holder.slice(0, 190));
    expect(await markSample(await asActor(ids.deputy), { day: SAMPLE_DAY, draftId: draft, mark: 'bad' })).toEqual({ ok: false, code: 'forbidden' });
    expect(await markSample(await asActor(ids.deputy), { day: SAMPLE_DAY, draftId: draft, mark: 'good' })).toEqual({ ok: false, code: 'forbidden' });
    expect((await verdictOf(draft)).feedback).toBeNull();
  });

  it('⟨1a⟩’s sample marker still gives 👎 — a super_admin who arms the layer, in the pair or not', async () => {
    const draft = await sentByMachine(true);
    expect(await markSample(await asActor(ids.other), { day: SAMPLE_DAY, draftId: draft, mark: 'bad' })).toEqual({ ok: true, disarmed: false });
    expect((await verdictOf(draft)).feedback).toBe('bad');
    const [mark] = await db
      .select({ mark: agentSamples.mark, by: agentSamples.markedBy })
      .from(agentSamples)
      .where(and(eq(agentSamples.day, SAMPLE_DAY), eq(agentSamples.draftId, draft)));
    expect(mark).toEqual({ mark: 'bad', by: ids.other });

    const good = await sentByMachine(true);
    expect(await markSample(await asActor(ids.boss), { day: SAMPLE_DAY, draftId: good, mark: 'good' })).toEqual({ ok: true, disarmed: false });
    expect((await verdictOf(good)).feedback).toBeNull();
  });
});

describe('every act of an approval runs as the holder (stage 1b §4.3)', () => {
  it('the deputy’s ✅ sets the follow-up through the CRM’s own door as the AI number; the press stays his', async () => {
    const draft = await draftOn(ids.seat, client.seat, { actions: [{ type: 'set_followup', date: '2026-12-30', note: '' }] as never });
    expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/);
    const d = await draftRow(draft);
    expect([d.status, d.decidedBy, d.actionStatus, d.actionError]).toEqual(['approved', ids.deputy, 'done', null]);
    const [c] = await db.select({ next: clients.nextActionAt }).from(clients).where(eq(clients.id, client.seat));
    expect(c?.next).toBe('2026-12-30');
    // The CRM's door asked about the AI number's own client — a seller deputy, with no `view_all`, would be refused
    // `not_yours` on a client that is not his, and the follow-up would silently never be set.
    const [followUp] = await db
      .select({ actorId: auditLog.actorId, after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'client'), eq(auditLog.entityId, client.seat), eq(auditLog.action, 'update')))
      .orderBy(desc(auditLog.createdAt))
      .limit(1);
    expect(followUp).toEqual({ actorId: ids.seat, after: { nextActionAt: '2026-12-30' } });
    expect(await approvalActor(draft)).toBe(ids.deputy);
  });
});

/**
 * «Siz» on a card is only ever whoever DID the thing (review OWN-1): a card that climbed hangs in both chats, and every
 * redraw used to tell each of them that he had done what the other did — and let the deputy ✅ the AI's words while the
 * supervisor was correcting them.
 */
describe('a card two people read (review OWN-1)', () => {
  /** The card as it hangs after the climb: the supervisor's copy, and the deputy's beside it (agent/escalate.ts). */
  async function climbed(draft: string): Promise<string> {
    await db.insert(notifications).values(
      [ids.boss, ids.deputy].map((userId) => ({ userId, channel: 'telegram', type: 'AgentDraft', status: 'sent', payload: { draftId: draft, text: '—' } })),
    );
    await db.update(agentDrafts).set({ ownerRemindedAt: new Date('2026-11-17T06:00:00Z') }).where(eq(agentDrafts.id, draft));
    return draft;
  }
  const textOf = async (userId: string, draft: string): Promise<string> =>
    String(((await copies(userId, draft))[0] as { text?: unknown } | undefined)?.text ?? '');
  const both = async (draft: string) => ({ boss: await textOf(ids.boss, draft), deputy: await textOf(ids.deputy, draft) });
  const name = (label: string) => `So‘zlovchi ${label} ${SUFFIX}`;
  /** The machine's own words, waiting on both copies — ones the policy lets through (a ✅ re-runs it). */
  const machineDraft = async () =>
    climbed(
      await draftOn(ids.seat, client.seat, {
        finalBody: null,
        proposedBody: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?',
        language: 'uz',
        policy: { blocks: [], warnings: [], ledger: [], memory: MEMORY, notes: [] },
      }),
    );
  /** The editor's half hour is over: the mark's end, moved into the past. */
  const runOut = (draft: string) =>
    db
      .update(agentDrafts)
      .set({ policy: sql`jsonb_set(${agentDrafts.policy}, '{editing,until}', to_jsonb(${new Date(Date.now() - 1_000).toISOString()}::text))` })
      .where(eq(agentDrafts.id, draft));

  it('🙋: «o‘zingizga oldingiz» to whoever pressed, his name to the other', async () => {
    const draft = await machineDraft();
    expect((await agentPress(ids.deputy, 'h', draft, undefined)).toast).toMatch(/^🙋/u);
    const t = await both(draft);
    expect(t.deputy).toContain('🙋 Suhbatni o‘zingizga oldingiz');
    expect(t.boss).toContain(`🙋 Suhbatni ${name('o‘rinbosar')} o‘z qo‘liga oldi — AI bu chatga ${HUMAN_TAKEOVER_HOURS} soat yozmaydi. Sizdan hech narsa kerak emas.`);
    expect(t.boss).not.toContain('o‘zingizga');
  });

  it('✏️: the other reads who is changing the words and until when, and can neither send nor open them meanwhile', async () => {
    const draft = await machineDraft();
    expect((await agentPress(ids.boss, 'e', draft, undefined)).toast).toBe('✏️');
    const t = await both(draft);
    expect(t.boss).toContain('✏️ Matnni shu botga yozing');
    expect(t.deputy).toMatch(new RegExp(`✏️ ${name('rahbar')} AI matnini o‘zgartirmoqda — \\d\\d:\\d\\d gacha siz hech narsa bosmang\\.`, 'u'));
    expect(t.deputy).not.toContain('shu botga yozing');

    // His ✅ would send the very words the supervisor is correcting; his ✏️ would take the card out of his hands.
    for (const op of ['s', 'e'] as const) {
      const r = await agentPress(ids.deputy, op, draft, await digestOf(draft));
      expect([op, r.toast]).toEqual([op, expect.stringContaining(name('rahbar'))]);
      expect(r.arm).toBeUndefined();
    }
    const typed = await agentText(ids.deputy, { kind: 'agent_edit', payload: { draftId: draft } }, 'Boshqa matn.');
    expect(typed?.text).toContain(name('rahbar'));
    expect(await outboxOf(draft)).toEqual([]);
    expect(await draftRow(draft)).toMatchObject({ status: 'editing', finalBody: null });

    // The editor himself is held by nobody: his ✅ still sends the AI's words, as if ✏️ had not been pressed.
    expect((await agentPress(ids.boss, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/u);
  });

  it('two ✏️ in the same second: one of them has the card, the other is told whose it is — whichever landed first', async () => {
    for (let i = 0; i < 4; i += 1) {
      const draft = await machineDraft();
      const [a, b] = await Promise.all([agentPress(ids.boss, 'e', draft, undefined), agentPress(ids.deputy, 'e', draft, undefined)]);
      const by = (((await draftRow(draft)).policy as { editing: { by: string } }).editing.by);
      const [winner, loser] = by === ids.boss ? [a, b] : [b, a];
      expect([winner.toast, winner.arm?.kind]).toEqual(['✏️', 'agent_edit']);
      expect([loser.toast.includes(name(by === ids.boss ? 'rahbar' : 'o‘rinbosar')), loser.arm]).toEqual([true, undefined]);
    }
  });

  it('✏️ left open holds the other for the wait’s half hour and no longer; ❌ and 🙋 are never held', async () => {
    const forgotten = await machineDraft();
    await agentPress(ids.boss, 'e', forgotten, undefined);
    await runOut(forgotten);
    expect((await agentPress(ids.deputy, 's', forgotten, await digestOf(forgotten))).toast).toMatch(/^✅/u);

    for (const op of ['r', 'h'] as const) {
      const held = await machineDraft();
      await agentPress(ids.boss, 'e', held, undefined);
      await agentPress(ids.deputy, op, held, undefined);
      expect([op, (await draftRow(held)).status]).toEqual([op, op === 'r' ? 'rejected' : 'taken_over']);
    }
  });

  it('a second card opened by the first editor never closes the card a colleague has open since', async () => {
    const draft = await machineDraft();
    await agentPress(ids.boss, 'e', draft, undefined);
    await runOut(draft);
    expect((await agentPress(ids.deputy, 'e', draft, undefined)).toast).toBe('✏️');
    // The supervisor moves on to another card: his old wait is dropped, the deputy's ✏️ stands.
    await releaseEdit(ids.boss, draft);
    expect((await draftRow(draft)).status).toBe('editing');
    await releaseEdit(ids.deputy, draft);
    expect((await draftRow(draft)).status).toBe('pending');
    expect(((await draftRow(draft)).policy as { editing?: unknown }).editing).toBeUndefined();
  });

  it('📝 on a reply a colleague has open: the lesson is taken, and the reply stays in his hands', async () => {
    const draft = await machineDraft();
    await agentPress(ids.deputy, 'e', draft, undefined);
    const before = await draftRow(draft);
    expect(await openLesson(await asActor(ids.boss), draft, 'bot')).toEqual({ ok: true, live: false, after: null, holder: true });
    expect(await draftRow(draft)).toMatchObject({ status: 'editing', policy: before.policy });

    // His half hour over, the same press closes the forgotten ✏️ and the lesson may rewrite the reply.
    await runOut(draft);
    expect(await openLesson(await asActor(ids.boss), draft, 'bot')).toMatchObject({ ok: true, live: true });
    expect((await draftRow(draft)).status).toBe('pending');
  });

  it('the page’s ✏️ box stays shut while a colleague has the reply open — said before he types, not at «Saqlash»', async () => {
    const draft = await machineDraft();
    await agentPress(ids.deputy, 'e', draft, undefined);
    page.actor = { id: ids.boss, roles: ['super_admin'], permissions: new Set() };
    try {
      expect(await agentEditOpenAction(draft)).toEqual({ ok: false, error: 'held_by_other' });
      await runOut(draft);
      expect(await agentEditOpenAction(draft)).toMatchObject({ ok: true });
    } finally {
      page.actor = null;
    }
  });

  it('✍️: the other reads whose answer is being written, then whose answer it was', async () => {
    const asked = await climbed(await questionOn());
    const open = await agentPress(ids.boss, 'j', asked, undefined);
    expect(open.toast).toBe('✍️');
    const waiting = await both(asked);
    expect(waiting.boss).toContain('✍️ Javobingizni shu botga yozing');
    expect(waiting.deputy).toMatch(new RegExp(`✍️ ${name('rahbar')} savolga javob yozmoqda — \\d\\d:\\d\\d gacha siz hech narsa bosmang\\.`, 'u'));
    for (const op of ['s', 'e', 'j'] as const) {
      const r = await agentPress(ids.deputy, op, asked, await digestOf(asked));
      expect([op, r.toast]).toEqual([op, expect.stringContaining(name('rahbar'))]);
      expect(r.arm).toBeUndefined();
    }

    await agentText(ids.boss, open.arm!, 'Ombor yakshanba kuni ham ishlaydi.', 321);
    const taken = await both(asked);
    expect(taken.boss).toContain('✍️ Javobingiz olindi — AI javob yozmoqda.');
    expect(taken.deputy).toContain(`✍️ ${name('rahbar')}ning javobi olindi — AI mijozga javob yozmoqda.`);
    expect(taken.deputy).not.toContain('Javobingiz');
  });

  it('❌ on a reply the machine approved: «o‘zingiz qaytarib oldingiz» to whoever took it back, his name to the other', async () => {
    const draft = await climbed(await sentByMachine());
    const d = await draftRow(draft);
    await db.insert(agentOutbox).values({
      draftId: draft,
      managerUserId: ids.seat,
      peerId: d.peerId,
      clientId: client.seat,
      body: 'Ertaga yetib keladi.',
      randomId: BigInt(Date.now()),
      answersTgMessageId: d.anchorTgMessageId,
      nextStepAt: new Date(Date.now() + 60_000),
      queuedBy: ids.seat,
    });
    await agentPress(ids.deputy, 'r', draft, undefined);
    const t = await both(draft);
    expect(t.deputy).toContain('✖ Yuborilmadi — o‘zingiz qaytarib oldingiz.');
    expect(t.boss).toContain(`✖ Yuborilmadi — ${name('o‘rinbosar')} qaytarib oldi.`);
  });

  it('the reply the AI wrote from one of them’s answer: «sizning» to him, his name to the other', async () => {
    const asked = await climbed(await questionOn());
    const open = await agentPress(ids.deputy, 'j', asked, undefined);
    await agentText(ids.deputy, open.arm!, 'Ombor yakshanba kuni ham ishlaydi.', 322);
    const q = await draftRow(asked);
    expect((q.policy as { ownerAnswer?: { by?: string } }).ownerAnswer?.by).toBe(ids.deputy);
    const redraft = await createDraft({
      runId: null,
      managerUserId: ids.seat,
      peerId: q.peerId,
      clientId: null,
      leadId: null,
      identityStrength: null,
      anchorTgMessageId: q.anchorTgMessageId,
      anchorEditedAt: null,
      kind: 'reply',
      body: 'Assalomu alaykum! Ha, yakshanba kuni ham ochiqmiz.',
      glossUz: null,
      language: 'uz',
      category: 'faq',
      confidence: 0.9,
      nextStep: null,
      policy: {
        blocks: [],
        warnings: [],
        ledger: [],
        memory: MEMORY,
        card: { customerLabel: 'JF · So‘zlovchi mijoz', lastOut: null, customerLines: ['Yakshanba ishlaysizlarmi?'] },
        notes: [],
        fromAnswer: { questionDraftId: asked, by: ids.deputy, questionAnchor: String(q.anchorTgMessageId), questionAnchorEditedAt: null, questionDraftedAt: null, figures: false, personal: [] },
      } as never,
      blocked: false,
      needsOwner: false,
      ownerQuestion: null,
      actions: [] as never,
      citedMessageIds: [],
      offerId: null,
      answers: { draftId: asked, messageId: 322, decidedBy: ids.deputy },
    } as Parameters<typeof createDraft>[0]);
    if (redraft.kind !== 'written') throw new Error(`no redraft: ${redraft.kind}`);
    // The new card, drawn inside its own transaction, and the question's card it replaced.
    const fresh = await both(redraft.draftId);
    expect(fresh.boss).toContain(`✍️ ${name('o‘rinbosar')}ning javobi asosida yozildi.`);
    expect(fresh.deputy).toContain('✍️ Sizning javobingiz asosida yozildi.');
    const old = await both(asked);
    expect(old.boss).toContain(`✍️ ${name('o‘rinbosar')}ning javobi olindi — AI qayta yozdi (yangi kartada).`);
    expect(old.deputy).toContain('✍️ Javobingiz olindi — AI qayta yozdi (yangi kartada).');
  });

  it('the notice that an answer made no reply: «Javobingiz» to the answerer — who hears it too — his name to the other', async () => {
    const asked = await questionOn();
    const q = await draftRow(asked);
    const notices = async (userId: string) =>
      (await db.select({ payload: notifications.payload }).from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentNotice')))).map(
        (r) => String((r.payload as { text?: unknown }).text),
      );
    await tellNoAnswerDraft(q, { text: 'Yakshanba ham ochiqmiz.', by: ids.deputy }, 'AI xato qildi');
    expect(await notices(ids.boss)).toEqual([expect.stringContaining(`\n${name('o‘rinbosar')}ning javobi: «Yakshanba ham ochiqmiz.»`)]);
    expect(await notices(ids.deputy)).toEqual([expect.stringContaining('\nJavobingiz: «Yakshanba ham ochiqmiz.»')]);

    await db.delete(notifications).where(inArray(notifications.userId, [ids.boss, ids.deputy]));
    // The same for a question of the AI's (a case) the deputy answered after it climbed: the switch is off, no reply.
    const [kase] = await db
      .insert(agentCases)
      .values({
        managerUserId: ids.seat,
        peerId: q.peerId,
        topic: 'other',
        status: 'answered',
        question: 'Yakshanba ishlaysizmi deb so‘rayapti.',
        anchorTgMessageId: q.anchorTgMessageId,
        escalatedAt: new Date('2026-11-17T06:00:00Z'),
        cardedAt: new Date('2026-11-17T05:00:00Z'),
        answeredAt: new Date(),
        answeredBy: ids.deputy,
        answer: 'Yakshanba ham ochiqmiz.',
        answerMessageId: 77_001n,
        dedupeKey: `own1:${asked}`,
      })
      .returning({ id: agentCases.id });
    await db.update(agentConfig).set({ mode: 'off' }).where(eq(agentConfig.id, 1));
    await handleCaseAnswer({ kind: 'case_answer', managerUserId: ids.seat, peerId: String(q.peerId), caseId: kase!.id, token: '77001' });
    const [toBoss] = await notices(ids.boss);
    const [toDeputy] = await notices(ids.deputy);
    expect(toBoss).toContain(`✍️ AI ${name('o‘rinbosar')} bergan javobni mijozga yetkazmadi`);
    expect(toBoss).toContain('Berilgan javob: «Yakshanba ham ochiqmiz.»');
    expect(toDeputy).toContain('✍️ AI javobingizni mijozga yetkazmadi');
    expect(toDeputy).toContain('Javobingiz: «Yakshanba ham ochiqmiz.»');
  });

  it('…and it never points at the ✏️ of a card somebody has decided since: that button is gone (review of the fixes, F10)', async () => {
    const notices = async (userId: string) =>
      (await db.select({ payload: notifications.payload }).from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentNotice')))).map(
        (r) => String((r.payload as { text?: unknown }).text),
      );
    const EDIT_BUTTON = 'Kartadagi «✏️ O‘zgartirish»';
    const answered = async (messageId: number) => {
      const asked = await questionOn();
      const open = await agentPress(ids.deputy, 'j', asked, undefined);
      expect((await agentText(ids.deputy, open.arm!, 'Yakshanba ham ochiqmiz.', messageId))?.text).toBe(ANSWER_TAKEN_NO_KB);
      return asked;
    };
    const job = (draftId: string, messageId: number) => handleOwnerAnswer({ kind: 'owner_answer', managerUserId: ids.seat, draftId, messageId } as never);

    // The card still waits: its ✏️ is there to press.
    const waiting = await answered(8_801);
    await tellNoAnswerDraft(await draftRow(waiting), { text: 'Yakshanba ham ochiqmiz.', by: ids.deputy }, 'AI xato qildi');
    expect(await notices(ids.boss)).toEqual([expect.stringContaining(EDIT_BUTTON)]);
    await db.delete(notifications).where(inArray(notifications.userId, [ids.boss, ids.deputy]));

    // The rahbar closed it while the AI was to write from the deputy's answer.
    const closed = await answered(8_802);
    expect((await agentPress(ids.boss, 'r', closed, undefined)).toast).toBe('❌ Rad etildi');
    expect(await job(closed, 8_802)).toBeNull();
    for (const who of [ids.boss, ids.deputy]) {
      const [said] = await notices(who);
      expect(said).toContain('✍️ AI mijozga javob yozmadi');
      expect(said).not.toContain(EDIT_BUTTON);
      expect(said).toContain('Bu karta yopilgan — kerak bo‘lsa mijozga Telegramda o‘zingiz yozing.');
    }
    await db.delete(notifications).where(inArray(notifications.userId, [ids.boss, ids.deputy]));

    // The customer wrote again and a newer card stands in the same chat: that one has the ✏️.
    const old = await answered(8_803);
    const { peerId } = await draftRow(old);
    await db.update(agentDrafts).set({ status: 'superseded' }).where(eq(agentDrafts.id, old));
    await db
      .insert(agentDrafts)
      .values({ managerUserId: ids.seat, peerId, anchorTgMessageId: 9_990_001n, clientId: client.seat, status: 'pending', proposedBody: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?' });
    expect(await job(old, 8_803)).toBeNull();
    const [said] = await notices(ids.deputy);
    expect(said).not.toContain(EDIT_BUTTON);
    expect(said).toContain('Bu karta yopilgan — mijozga shu chatning yangi kartasidan yozing.');
  });

  it('💵 over a reply a colleague has open says who and until when; once that half hour is over the price is taken (review of the fixes, F4)', async () => {
    const draft = await machineDraft();
    expect((await agentPress(ids.deputy, 'e', draft, undefined)).toast).toBe('✏️');
    const { peerId } = await draftRow(draft);
    const [stage] = await db.select({ id: dealStages.id }).from(dealStages).orderBy(dealStages.sortOrder).limit(1);
    const [deal] = await db
      .insert(deals)
      .values({ code: `JF-${SUFFIX}`, clientId: client.seat, stageId: stage!.id, createdBy: ids.seat })
      .returning({ id: deals.id });
    const [req] = await db
      .insert(calcRequests)
      .values({ entityType: 'deal', entityId: deal!.id, requestedBy: ids.seat, itemCount: 1, section: 'podklyuch', dueAt: new Date(Date.now() + 3_600_000) })
      .returning({ id: calcRequests.id });
    await db.insert(agentCalcLinks).values({ requestId: req!.id, rootRequestId: req!.id, managerUserId: ids.seat, peerId });
    const price = async (who: string) => String((await agentText(who, { kind: 'agent_price', payload: { requestId: req!.id } }, '1250'))?.text);
    try {
      const refused = await price(ids.boss);
      const { editing } = (await draftRow(draft)).policy as { editing: { until: string } };
      const until = new Date(editing.until).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' });
      expect(refused).toContain(`✏️ ${name('o‘rinbosar')} bu javobni o‘zgartirmoqda — ${until} gacha kuting.`);
      expect(refused).toContain('Narx javobi yozilmadi.');
      expect(refused).not.toContain('siz yozayotgan');
      // Whoever has it open is told of their own reply, as before.
      expect(await price(ids.deputy)).toContain('Bu suhbatda siz yozayotgan javob bor');

      await runOut(draft);
      expect(await price(ids.boss)).toBe(PRICE_DRAFTED);
      expect((await draftRow(draft)).status).toBe('superseded');
      const [priced] = await db.select().from(agentDrafts).where(and(eq(agentDrafts.peerId, peerId), eq(agentDrafts.status, 'pending')));
      expect([priced!.kind, priced!.finalBody]).toEqual(['price', null]);
      expect(priced!.proposedBody).toMatch(/narxi — 1\s250\s\$\.$/u);
      // The figure is the words of whoever typed it: a colleague's text never takes its place unasked, and is told whose it is.
      const over = await agentText(ids.deputy, { kind: 'agent_edit', payload: { draftId: priced!.id } }, 'Hisob hali tayyor emas.');
      expect(over?.text).toContain(name('rahbar'));
      expect([(await draftRow(priced!.id)).finalBody, (await draftRow(priced!.id)).proposedBody]).toEqual([null, priced!.proposedBody]);
    } finally {
      await db.delete(agentCalcLinks).where(eq(agentCalcLinks.requestId, req!.id));
      await db.delete(calcRequests).where(eq(calcRequests.id, req!.id));
      await db.delete(deals).where(eq(deals.id, deal!.id));
    }
  });

  it('the hand in SQL answers exactly as the pure rule, mark by mark', async () => {
    const now = new Date('2026-11-17T09:00:00Z');
    const soon = new Date(now.getTime() + 60_000).toISOString();
    const past = new Date(now.getTime() - 60_000).toISOString();
    const [me, other] = [ids.boss, ids.deputy];
    const marks: [string, string, Record<string, unknown>][] = [
      ['no mark', 'editing', {}],
      ['a pending draft with a mark left on it', 'pending', { editing: { by: other, until: soon } }],
      ['his own ✏️', 'editing', { editing: { by: me, until: soon } }],
      ['the other’s ✏️', 'editing', { editing: { by: other, until: soon } }],
      ['the other’s ✏️, an upper-case id', 'editing', { editing: { by: other.toUpperCase(), until: soon } }],
      ['the other’s ✏️, run out', 'editing', { editing: { by: other, until: past } }],
      ['the other’s ✍️', 'editing', { answering: { since: past, until: soon, by: other } }],
      ['a ✍️ from before stage 1b', 'editing', { answering: { since: past, until: soon } }],
      ['his ✏️ over the other’s ✍️', 'editing', { editing: { by: me, until: soon }, answering: { since: past, until: soon, by: other } }],
    ];
    for (const [what, status, policy] of marks) {
      const draft = await draftOn(ids.seat, client.seat, { status: status as 'editing', policy });
      const row = await draftRow(draft);
      const hit = async (cond: ReturnType<typeof notHeldByOther>) =>
        (await db.select({ id: agentDrafts.id }).from(agentDrafts).where(and(eq(agentDrafts.id, draft), cond))).length === 1;
      expect([what, await hit(notHeldByOther(me, now))]).toEqual([what, heldByOther(row, me, now) === null]);
      // «His to close»: a mark of his, or one that names nobody — the time does not matter.
      const hand = handOf({ status: 'editing', policy });
      expect([what, await hit(handIsNotAnothers(me))]).toEqual([what, hand === null || hand.by === me]);
    }
  });

  it('a line nobody recorded the person of names nobody: somebody wrote from the AI number’s own phone', async () => {
    const draft = await climbed(await draftOn(ids.seat, client.seat, { finalBody: null, proposedBody: 'Ertaga yetib keladi.', status: 'taken_over', decidedBy: null }));
    const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
    await refreshAgentCard(draft);
    const t = await both(draft);
    for (const text of [t.boss, t.deputy]) {
      expect(text).toContain('✋ Mijozga shu akkauntdan odam yozdi');
      expect(text).not.toContain('Siz mijozga');
    }
    // A personal number has one reader — the words stay his own.
    const own = await draftOn(ids.personal, client.personal, { finalBody: null, proposedBody: 'Ertaga yetib keladi.', status: 'taken_over', decidedBy: null });
    await db.insert(notifications).values({ userId: ids.personal, channel: 'telegram', type: 'AgentDraft', status: 'sent', payload: { draftId: own, text: '—' } });
    await refreshAgentCard(own);
    expect(await textOf(ids.personal, own)).toContain('✋ Siz mijozga Telegramda o‘zingiz yozdingiz');
  });

  /**
   * Whose WORDS the card holds (review of the fixes, F2-F7): the hand says who is typing now, the draft's own mark says
   * who typed what already stands on it — so no copy calls a colleague's words the AI's or the reader's, and nobody's
   * text replaces a colleague's in silence.
   */
  describe('whose words the card holds', () => {
    const BOSS_WORDS = 'Yukingiz Yivudan chiqadimi? Aniqlab beramiz.';
    const DEPUTY_WORDS = 'Yuk hozir qayerda turibdi?';
    const type = (who: string, draft: string, text: string) => agentText(who, { kind: 'agent_edit', payload: { draftId: draft } }, text);
    /** ✏️ pressed in the bot and the words typed there: they stand on the card, waiting for a ✅ from either. */
    const typed = async (who: string, draft: string, text: string) => {
      expect((await agentPress(who, 'e', draft, undefined)).toast).toBe('✏️');
      const said = await type(who, draft, text);
      expect(said?.text).toContain(OWN_TEXT_PLACED);
      return draft;
    };

    it('a waiting card names whose words it carries — to the other reader only, and never the AI’s own', async () => {
      const draft = await machineDraft();
      const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
      await refreshAgentCard(draft);
      for (const text of Object.values(await both(draft))) expect(text).not.toContain('So‘zlovchi');

      await typed(ids.deputy, draft, DEPUTY_WORDS);
      const t = await both(draft);
      expect(t.boss).toContain(DEPUTY_WORDS);
      expect(t.boss).toContain(`✏️ Bu matnni ${name('o‘rinbosar')} yozgan — AI emas.`);
      expect(t.deputy).toContain(DEPUTY_WORDS);
      expect(t.deputy).not.toContain('yozgan — AI emas');

      // Words from before the mark name nobody: both copies read as they did.
      const old = await climbed(await draftOn(ids.seat, client.seat, { finalBody: DEPUTY_WORDS, policy: { blocks: [], warnings: [], ledger: [], memory: MEMORY, notes: [] } }));
      await refreshAgentCard(old);
      for (const text of Object.values(await both(old))) expect(text).not.toContain('yozgan — AI emas');
    });

    it('a text that comes without ✏️ never replaces a colleague’s words: refused, the colleague named; after ✏️ it does', async () => {
      const draft = await machineDraft();
      // The supervisor's ✏️ ran out; the deputy opened the card and placed their words; the supervisor's text comes late.
      await agentPress(ids.boss, 'e', draft, undefined);
      await runOut(draft);
      await typed(ids.deputy, draft, DEPUTY_WORDS);
      const late = await type(ids.boss, draft, BOSS_WORDS);
      expect(late?.text).toContain(name('o‘rinbosar'));
      expect(late?.text).toContain('✏️ O‘zgartirish');
      expect(await draftRow(draft)).toMatchObject({ status: 'pending', finalBody: DEPUTY_WORDS });

      // ✏️ shows the words that stand there — and whoever has read them may write over them.
      const open = await agentPress(ids.boss, 'e', draft, undefined);
      expect(open.followUp).toBe(DEPUTY_WORDS);
      expect((await type(ids.boss, draft, BOSS_WORDS))?.text).toContain(OWN_TEXT_PLACED);
      expect((await draftRow(draft)).finalBody).toBe(BOSS_WORDS);
      expect((await both(draft)).deputy).toContain(`✏️ Bu matnni ${name('rahbar')} yozgan — AI emas.`);

      // One's own words are corrected as before, ✏️ or not.
      expect((await type(ids.boss, draft, `${BOSS_WORDS} Rahmat.`))?.text).toContain(OWN_TEXT_PLACED);
      expect((await draftRow(draft)).finalBody).toBe(`${BOSS_WORDS} Rahmat.`);
    });

    it('the page’s «Saqlash» over a colleague’s placed words is refused with the colleague’s name', async () => {
      const draft = await machineDraft();
      await asPage(ids.boss, async () => {
        expect(await agentEditOpenAction(draft)).toMatchObject({ ok: true });
        await runOut(draft); // the box was forgotten for half an hour
        await typed(ids.deputy, draft, DEPUTY_WORDS);
        expect(await agentOwnTextAction(draft, BOSS_WORDS)).toEqual({ ok: false, error: 'colleague_words', name: name('o‘rinbosar') });
      });
      expect(await draftRow(draft)).toMatchObject({ status: 'pending', finalBody: DEPUTY_WORDS });
      // The refusal's own way on: ✏️ pressed again, over the words he has now been told about.
      await asPage(ids.boss, async () => {
        expect(await agentEditOpenAction(draft)).toEqual({ ok: true, text: DEPUTY_WORDS });
        expect(await agentOwnTextAction(draft, BOSS_WORDS)).toMatchObject({ ok: true });
      });
      expect(await draftRow(draft)).toMatchObject({ status: 'pending', finalBody: BOSS_WORDS });
    });

    it('the page’s ✏️ takes the reply as the bot’s does: while its box is open nobody sends the text being corrected', async () => {
      const draft = await machineDraft();
      await asPage(ids.boss, async () => {
        expect(await agentEditOpenAction(draft)).toEqual({ ok: true, text: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?' });
      });
      // Both copies say where it is — and whose, to the other.
      const seen = await both(draft);
      expect(seen.boss).toContain('«AI sotuvchi» sahifasida ochiq');
      expect(seen.deputy).toContain(name('rahbar'));

      const sent = await agentPress(ids.deputy, 's', draft, await digestOf(draft));
      expect(JSON.stringify(sent)).toContain(name('rahbar'));
      expect(await outboxOf(draft)).toEqual([]);
      expect((await draftRow(draft)).status).toBe('editing');

      // His words saved, the card waits for a ✅ from either of them, as after the bot's ✏️.
      await asPage(ids.boss, async () => {
        expect(await agentOwnTextAction(draft, BOSS_WORDS)).toMatchObject({ ok: true });
      });
      await agentPress(ids.deputy, 's', draft, await digestOf(draft));
      expect((await outboxOf(draft)).map((o) => o.body)).toEqual([BOSS_WORDS]);
    });

    it('closing the page’s box gives the reply back at once — and closes neither his ✏️ in the bot nor a colleague’s', async () => {
      const draft = await machineDraft();
      await asPage(ids.boss, async () => {
        await agentEditOpenAction(draft);
        expect(await agentEditCloseAction(draft)).toEqual({ ok: true });
      });
      expect(await draftRow(draft)).toMatchObject({ status: 'pending' });
      expect((await both(draft)).deputy).not.toContain(name('rahbar'));

      // Opened on the page, then taken up in the bot: the bot waits for the text now, and the box closing is not its end.
      await asPage(ids.boss, async () => {
        await agentEditOpenAction(draft);
        await agentPress(ids.boss, 'e', draft, undefined);
        expect(await agentEditCloseAction(draft)).toEqual({ ok: true });
      });
      expect((await draftRow(draft)).status).toBe('editing');

      await runOut(draft);
      await agentPress(ids.deputy, 'e', draft, undefined);
      await asPage(ids.boss, async () => {
        expect(await agentEditCloseAction(draft)).toEqual({ ok: true });
      });
      expect((await draftRow(draft)).status).toBe('editing');
      expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/u);
    });

    it('his page says what leaving the box does: the button frees the card at once, a page simply closed keeps it until the minute his colleague is told (third check, nit 5)', async () => {
      const draft = await machineDraft();
      await asPage(ids.boss, async () => {
        await agentEditOpenAction(draft);
      });
      // One end of the half hour on both screens — the colleague reads it as the time to wait for.
      const until = / (\d{2}:\d{2}) gacha siz hech narsa bosmang/u.exec((await both(draft)).deputy)?.[1];
      expect(until).toBeDefined();
      const mine = (await pageOf(ids.boss, draft)).cardText;
      expect(mine).toContain('«✏️ O‘zgartirish» oynani ochadi va yopadi: shu tugma bilan yopsangiz, karta darrov bo‘shaydi.');
      expect(mine).toContain(`Sahifadan shunchaki chiqib ketsangiz, karta ${until} gacha sizda band turadi.`);

      // The tab closed on an open box tells the server nothing: the card is his for the rest of the half hour…
      expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toContain(`${until} gacha kuting`);
      expect(await outboxOf(draft)).toEqual([]);
      // …and nobody's after it.
      await runOut(draft);
      expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/u);
    });

    it('with the AI off the page’s box still opens, closes and saves — ✅ alone waits for the AI — and it holds the card all the same', async () => {
      const setMode = (mode: 'off' | 'shadow') => db.update(agentConfig).set({ mode }).where(eq(agentConfig.id, 1));
      const saved = await machineDraft();
      const open = await machineDraft();
      await setMode('off');
      try {
        await asPage(ids.boss, async () => {
          expect(await agentEditOpenAction(saved)).toEqual({ ok: true, text: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?' });
          expect(await agentEditCloseAction(saved)).toEqual({ ok: true });
          expect((await draftRow(saved)).status).toBe('pending');
          await agentEditOpenAction(saved);
          expect(await agentOwnTextAction(saved, BOSS_WORDS)).toMatchObject({ ok: true });
          expect(await agentEditOpenAction(open)).toMatchObject({ ok: true });
        });
        expect(await draftRow(saved)).toMatchObject({ status: 'pending', finalBody: BOSS_WORDS });
        await agentPress(ids.boss, 's', saved, await digestOf(saved));
        expect(await outboxOf(saved)).toEqual([]);
        // The bot's ✏️ would make the next text in the chat a reply: refused while the AI is off, as it always was.
        expect((await agentPress(ids.boss, 'e', saved, undefined)).toast).toContain("AI sotuvchi o'chirilgan");
        expect((await draftRow(saved)).status).toBe('pending');
      } finally {
        await setMode('shadow');
      }
      // Switched on again: the words that waited go with a ✅, and a box still open is still in its owner's hands.
      expect((await agentPress(ids.boss, 's', saved, await digestOf(saved))).toast).toMatch(/^✅/u);
      expect((await outboxOf(saved)).map((o) => o.body)).toEqual([BOSS_WORDS]);
      expect(JSON.stringify(await agentPress(ids.deputy, 's', open, await digestOf(open)))).toContain(name('rahbar'));
      expect(await outboxOf(open)).toEqual([]);
    });

    it('🙋 counts as «o‘zingiz yozgan» the presser’s words alone, and names whose the others were', async () => {
      const first = await machineDraft();
      await typed(ids.boss, first, BOSS_WORDS);
      expect((await agentPress(ids.boss, 's', first, await digestOf(first))).toast).toMatch(/^✅/u);
      const peerId = (await draftRow(first)).peerId;
      const second = await climbed(await draftOn(ids.seat, client.seat, { peerId, finalBody: null, proposedBody: 'Yana savolingiz bormi?', language: 'uz' }));
      const r = await agentPress(ids.deputy, 'h', second, undefined);
      expect((await outboxOf(first)).map((o) => o.status)).toEqual(['cancelled']);
      expect(r.reply).toContain(`(1 tasi — ${name('rahbar')} yozgan matn)`);
      expect(r.reply).not.toContain('o‘zingiz yozgan matn');

      // The same words taken back by the person who typed them are still «your own».
      const mine = await machineDraft();
      await typed(ids.boss, mine, BOSS_WORDS);
      await agentPress(ids.boss, 's', mine, await digestOf(mine));
      const next = await climbed(await draftOn(ids.seat, client.seat, { peerId: (await draftRow(mine)).peerId, finalBody: null, proposedBody: 'Yana savolingiz bormi?', language: 'uz' }));
      expect((await agentPress(ids.boss, 'h', next, undefined)).reply).toContain('(1 tasi — o‘zingiz yozgan matn)');
    });

    it('✍️ is neither drawn nor accepted on a question card that already holds a person’s words', async () => {
      const draft = await climbed(await questionOn());
      const answers = async (userId: string) =>
        (buttonsFor('AgentDraft', (await copies(userId, draft))[0] as Record<string, unknown>) ?? []).flat().filter((b) => 'callback_data' in b && String(b.callback_data).startsWith('ag:j:')).length;
      const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
      await refreshAgentCard(draft);
      expect([await answers(ids.boss), await answers(ids.deputy)]).toEqual([1, 1]);

      await typed(ids.boss, draft, BOSS_WORDS);
      expect([await answers(ids.boss), await answers(ids.deputy)]).toEqual([0, 0]);
      // …and a copy still showing the button: the words stay, and the press says whose they are.
      const press = await agentPress(ids.deputy, 'j', draft, undefined);
      expect(press.arm).toBeUndefined();
      expect(press.reply ?? press.toast).toContain(name('rahbar'));
      expect((await agentPress(ids.boss, 'j', draft, undefined)).arm).toBeUndefined();
      expect(await draftRow(draft)).toMatchObject({ status: 'pending', finalBody: BOSS_WORDS });
    });

    it('✏️ pressed again over a person’s words: the other copy, a late ✅ and the release never call them the AI’s', async () => {
      const draft = await machineDraft();
      await typed(ids.boss, draft, BOSS_WORDS);
      expect((await agentPress(ids.boss, 'e', draft, undefined)).toast).toBe('✏️');
      const held = (await both(draft)).deputy;
      expect(held).toMatch(new RegExp(`✏️ ${name('rahbar')} kartadagi matnni o‘zgartirmoqda — \\d\\d:\\d\\d gacha siz hech narsa bosmang\\.`, 'u'));
      expect(held).not.toContain('AI matnini');
      // The editor's own ✅ while the box is open for their words: write them first (2026-10-29), as before.
      expect((await agentPress(ids.boss, 's', draft, await digestOf(draft))).toast).toBe(DECIDE_WORDS.editing);

      // Let go: the card comes back with the words it holds, named for what they are.
      await releaseEdit(ids.boss, draft);
      const freed = await both(draft);
      expect(freed.deputy).toContain(BOSS_WORDS);
      expect(freed.deputy).not.toContain('AI matni yana');
      expect(freed.boss).not.toContain('AI matni yana');

      // Left open past its half hour, it holds the words back from nobody's ✅.
      await agentPress(ids.boss, 'e', draft, undefined);
      await runOut(draft);
      expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/u);
      expect((await outboxOf(draft)).map((o) => o.body)).toEqual([BOSS_WORDS]);
    });

    it('a ✅ that finds the reply unsendable writes that on the words it judged — never over the words or the hand of a colleague that landed meanwhile', async () => {
      // A machine reply with no stored memory cannot be checked again at ✅ (`memory_missing`): the press writes the
      // block on the card. Deterministic, not left to the scheduler (the escalation file's precedent): a second
      // connection holds the row, the colleague's press queues on it first and the ✅ — which has read the AI's text
      // by then — behind it.
      const unsendable = () =>
        draftOn(ids.seat, client.seat, {
          finalBody: null,
          proposedBody: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?',
          language: 'uz',
          policy: { blocks: [], warnings: [], ledger: [], notes: [] },
        }).then(climbed);
      const meanwhile = async (draft: string, first: () => Promise<unknown>) => {
        const digest = await digestOf(draft);
        const helper = postgres(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/gsr_dev', { max: 1, onnotice: () => {} });
        const held = await helper.reserve();
        // Observed through the POOL: pg_stat_activity freezes inside an open transaction.
        const queued = async (n: number) => {
          for (let i = 0; i < 250; i += 1) {
            const [row] = await db.execute<{ n: number }>(sql`
              SELECT count(*)::int AS n FROM pg_stat_activity
               WHERE datname = current_database() AND wait_event_type = 'Lock'
                 AND query ILIKE '%agent_drafts%' AND pid <> pg_backend_pid()`);
            if (Number(row?.n) >= n) return;
            await new Promise((r) => setTimeout(r, 20));
          }
          throw new Error(`${n} presses never queued on the draft`);
        };
        let colleague: Promise<unknown>;
        let press: ReturnType<typeof agentPress>;
        try {
          await held`BEGIN`;
          await held`SELECT id FROM agent_drafts WHERE id = ${draft} FOR UPDATE`;
          colleague = first();
          await queued(1);
          press = agentPress(ids.boss, 's', draft, digest);
          await queued(2);
          await held`COMMIT`;
        } finally {
          held.release();
          await helper.end();
        }
        await colleague;
        return press;
      };

      // Their words landed: the card is theirs now, checked as theirs, and the ✅ is told to read it again.
      const words = await unsendable();
      expect((await meanwhile(words, () => type(ids.deputy, words, DEPUTY_WORDS))).toast).toBe(DECIDE_WORDS.stale_card);
      expect(await draftRow(words)).toMatchObject({
        status: 'pending',
        finalBody: DEPUTY_WORDS,
        blocked: false,
        policy: { blocks: [], ownText: { by: ids.deputy } },
      });
      expect((await both(words)).boss).toContain(`✏️ Bu matnni ${name('o‘rinbosar')} yozgan — AI emas.`);

      // Their ✏️ landed: the block is true of the AI's text and says so, and the reply stays in their hands.
      const hand = await unsendable();
      await meanwhile(hand, () => agentPress(ids.deputy, 'e', hand, undefined));
      expect(await draftRow(hand)).toMatchObject({ status: 'editing', blocked: true, policy: { editing: { by: ids.deputy } } });
      expect((await agentPress(ids.boss, 's', hand, await digestOf(hand))).toast).toContain(name('o‘rinbosar'));
    });

    it('the words’ mark in SQL answers exactly as the pure rule, case by case', async () => {
      const soon = '2026-11-17T09:01:00.000Z';
      const at = '2026-11-17T08:00:00.000Z';
      const [me, other] = [ids.boss, ids.deputy];
      const cases: [string, 'pending' | 'editing', string | null, Record<string, unknown>][] = [
        ['the AI’s own words', 'pending', null, {}],
        ['a person’s, unmarked', 'pending', 'Matn', {}],
        ['mine', 'pending', 'Matn', { ownText: { by: me.toUpperCase(), at } }],
        ['the other’s', 'pending', 'Matn', { ownText: { by: other, at } }],
        ['the other’s, my ✏️ open', 'editing', 'Matn', { ownText: { by: other, at }, editing: { by: me, until: soon } }],
        ['the other’s, their ✏️ open', 'editing', 'Matn', { ownText: { by: other, at }, editing: { by: other, until: soon } }],
        ['the other’s, a mark of mine left on a pending row', 'pending', 'Matn', { ownText: { by: other, at }, editing: { by: me, until: soon } }],
      ];
      for (const [what, status, finalBody, policy] of cases) {
        const draft = await draftOn(ids.seat, client.seat, { status, finalBody, policy });
        const row = await draftRow(draft);
        const hit = (await db.select({ id: agentDrafts.id }).from(agentDrafts).where(and(eq(agentDrafts.id, draft), wordsNotAnothers(me)))).length === 1;
        expect([what, hit]).toEqual([what, wordsOfOther(row, me) === null]);
      }
    });
  });

  /**
   * A hand nobody holds any more (review of the fixes, F3 and F11): its half hour is over, or its person no longer
   * speaks for the number. A draft left `editing` climbs to nobody and stands every new line of the customer down, so
   * the minute sweep gives the card back to the pair — and both copies say why.
   */
  describe('a hand nobody holds any more is given back', () => {
    const statusOf = async (draft: string) => (await draftRow(draft)).status;
    /** The reply to the customer's next line in the same chat, as the run writes it. */
    const nextReply = async (draft: string) => {
      const d = await draftRow(draft);
      anchorSeq += 1n;
      return createDraft({
        runId: null,
        managerUserId: d.managerUserId,
        peerId: d.peerId,
        clientId: d.clientId,
        leadId: null,
        identityStrength: null,
        anchorTgMessageId: anchorSeq,
        anchorEditedAt: null,
        kind: 'reply',
        body: 'Qaysi shahardan yuborasiz?',
        glossUz: null,
        language: 'uz',
        category: 'greeting',
        confidence: 0.9,
        nextStep: null,
        policy: { blocks: [], warnings: [], ledger: [], memory: MEMORY, card: { customerLabel: 'JF', lastOut: null, customerLines: [] }, notes: [] } as never,
        blocked: false,
        needsOwner: false,
        ownerQuestion: null,
        actions: [] as never,
        citedMessageIds: [],
        offerId: null,
      });
    };

    it('✏️ nobody finished: a colleague’s copy and the writer’s say so, and it waits for either’s ✅ again', async () => {
      const draft = await machineDraft();
      await agentPress(ids.boss, 'e', draft, undefined);
      await releaseForgottenEdits(new Date(Date.now() + 29 * 60_000));
      expect(await statusOf(draft)).toBe('editing');
      await releaseForgottenEdits(new Date(Date.now() + 31 * 60_000));
      expect(await statusOf(draft)).toBe('pending');
      for (const text of Object.values(await both(draft))) {
        expect(text).toContain('✏️ Yarim soatda yangi matn kelmadi — AI matni yana qaror kutmoqda.');
      }
      expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/u);
    });

    it('✏️ pressed again since the sweep looked keeps its own half hour', async () => {
      const draft = await machineDraft();
      await agentPress(ids.boss, 'e', draft, undefined);
      const seen = ((await draftRow(draft)).policy as { editing?: unknown }).editing;
      await runOut(draft);
      await agentPress(ids.boss, 'e', draft, undefined);
      expect(await releaseEditing(draft, { why: 'ran_out', seen })).toBe(false);
      expect(await statusOf(draft)).toBe('editing');
    });

    it('the customer’s next line gets its reply the moment the half hour is over, and never while it runs', async () => {
      const draft = await machineDraft();
      await agentPress(ids.boss, 'e', draft, undefined);
      expect(await nextReply(draft)).toEqual({ kind: 'editing', draftId: draft });
      await runOut(draft);
      expect((await nextReply(draft)).kind).toBe('written');
      expect(await statusOf(draft)).toBe('superseded');
    });

    it('its person taken off the pair, or gone from the company: given back within the minute, never the half hour', async () => {
      for (const leaves of ['taken off the pair', 'gone from the company'] as const) {
        await designate([ids.boss, ids.deputy]);
        const draft = await machineDraft();
        await agentPress(ids.boss, 'e', draft, undefined);
        const q = await climbed(await questionOn());
        await agentPress(ids.boss, 'j', q, undefined);
        // Both still speak for the number: the sweep takes nothing out of anybody's hands.
        await releaseForgottenEdits(new Date());
        expect([await statusOf(draft), await statusOf(q)]).toEqual(['editing', 'editing']);

        if (leaves === 'taken off the pair') await designate([ids.deputy]);
        else await db.update(users).set({ active: false }).where(eq(users.id, ids.boss));
        try {
          await releaseForgottenEdits(new Date());
          expect([leaves, await statusOf(draft), await statusOf(q)]).toEqual([leaves, 'pending', 'pending']);
          expect(await textOf(ids.deputy, draft)).toContain('✏️ Matnni o‘zgartirayotgan odam endi bu raqamdan yozmaydi — AI matni yana qaror kutmoqda.');
          expect(await textOf(ids.deputy, q)).toContain('✍️ Javob yozayotgan odam endi bu raqamdan yozmaydi — savol yana sizda.');
          expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/u);
        } finally {
          await db.update(users).set({ active: true }).where(eq(users.id, ids.boss));
        }
      }
    });
  });

  /**
   * A person's words or price stand on the card, and the AI writes once more (third check, P3): the customer added a
   * line, or the run was already thinking when they were typed. Its reply takes the card's place — a ✅ on an answer to
   * an older line is refused anyway — but never in silence: both readers are told whose words did not go and what they
   * were, on a card that rings, and the machine does not press that reply by itself.
   */
  describe('words and prices a person placed are never replaced in silence (third check, P3)', () => {
    const PLACED = 'Yukingiz yo‘lda, ertaga aniq yozamiz.';
    const AI_TEXT = 'Assalomu alaykum! Yukingiz qaysi shahardan chiqadi?';
    /** ✏️ and the words, as the bot takes them. */
    const place = async (who: string, draft: string, text: string) => {
      expect((await agentPress(who, 'e', draft, undefined)).toast).toBe('✏️');
      expect((await agentText(who, { kind: 'agent_edit', payload: { draftId: draft } }, text))?.text).toContain(OWN_TEXT_PLACED);
    };
    /** The customer's next line and the AI's reply to it, as the run writes it — one the machine was ready to press at once. */
    const goesOn = async (draft: string, line = 'alo?'): Promise<string> => {
      const d = await draftRow(draft);
      anchorSeq += 1n;
      await db.insert(tgMessages).values({ clientId: client.seat, managerUserId: ids.seat, peerId: d.peerId, tgMessageId: anchorSeq, direction: 'in', body: line, sentAt: new Date() });
      const written = await createDraft({
        runId: null,
        managerUserId: d.managerUserId,
        peerId: d.peerId,
        clientId: d.clientId,
        leadId: null,
        identityStrength: null,
        anchorTgMessageId: anchorSeq,
        anchorEditedAt: null,
        kind: 'reply',
        body: AI_TEXT,
        glossUz: null,
        language: 'uz',
        category: 'greeting',
        confidence: 0.95,
        nextStep: null,
        policy: { blocks: [], warnings: [], ledger: [], memory: MEMORY, card: { customerLabel: 'JF', lastOut: null, customerLines: [line] }, notes: [] } as never,
        blocked: false,
        needsOwner: false,
        ownerQuestion: null,
        actions: [] as never,
        citedMessageIds: [],
        offerId: null,
        autoPlan: { eligible: true, reasons: [], category: 'greeting', confidence: 0.95, digest: cardDigest(AI_TEXT, []), dueAt: new Date(), holdSec: 0 },
      });
      if (written.kind !== 'written') throw new Error(`no draft written: ${written.kind}`);
      return written.draftId;
    };
    /** Every reply card one person holds, oldest first: which draft it draws, whether it rang, whether it is open. */
    const held = async (who: string) =>
      (
        await db
          .select({ payload: notifications.payload })
          .from(notifications)
          .where(and(eq(notifications.userId, who), eq(notifications.type, 'AgentDraft')))
          .orderBy(notifications.createdAt, notifications.id)
      ).map((r) => {
        const p = r.payload as { draftId?: string; silent?: boolean; live?: boolean };
        return { draftId: p.draftId, silent: p.silent ?? false, live: p.live ?? true };
      });
    const flat = (text: string) => text.replace(/\s+/gu, ' ');

    it.each(['alo?', 'Narxi nima bo‘ldi?', 'Yukim 4 kub bo‘ldi'])(
      'his ✏️ words and the customer’s «%s»: a new card rings on both phones, says whose words did not go and quotes them, and the machine does not press it',
      async (line) => {
        const draft = await machineDraft();
        await place(ids.boss, draft, PLACED);
        const next = await goesOn(draft, line);

        expect((await draftRow(draft)).status).toBe('superseded');
        const t = await both(next);
        expect(t.boss).toContain(`Siz yozgan matn mijozga KETMADI: «${PLACED}».`);
        expect(t.deputy).toContain(`${name('rahbar')} yozgan matn mijozga KETMADI: «${PLACED}».`);
        expect(t.deputy).not.toContain('Siz yozgan');
        // The AI's own reply is still the one they decide.
        for (const text of [t.boss, t.deputy]) expect(text).toContain(AI_TEXT);
        // A message of its own on each phone, never a silent edit of the card his words stood on.
        for (const who of [ids.boss, ids.deputy]) {
          expect(await held(who)).toEqual([
            { draftId: draft, silent: false, live: false },
            { draftId: next, silent: false, live: true },
          ]);
          expect(await textOf(who, draft)).toContain(PLACED);
        }
        expect(await verdictOf(next)).toMatchObject({ eligible: false, state: null, dueAt: null, reasons: expect.arrayContaining(['notes']) });
        expect(await outboxOf(next)).toEqual([]);
      },
    );

    it('an emoji where the quote is cut: the reply to the customer is written all the same — half of one is refused by jsonb, and the draft went with its card', async () => {
      // One character apart, so the cut — wherever it stands — falls inside an emoji of one of the two.
      for (const hello of ['Rahmat', 'Rahmat!']) {
        const draft = await machineDraft();
        await place(ids.boss, draft, `${hello}${'🙂'.repeat(120)}`);
        const next = await goesOn(draft);
        expect((await draftRow(draft)).status).toBe('superseded');
        const t = await both(next);
        expect(t.boss).toContain(`Siz yozgan matn mijozga KETMADI: «${hello}🙂`);
        expect(t.deputy).toContain(AI_TEXT);
      }
    });

    it('…and «alo?» once more: the card still says it, the machine still waits for a person, and no phone rings again', async () => {
      const draft = await machineDraft();
      await place(ids.boss, draft, PLACED);
      const first = await goesOn(draft);
      const second = await goesOn(first);
      const t = await both(second);
      expect(t.boss).toContain(`Siz yozgan matn mijozga KETMADI: «${PLACED}».`);
      expect(t.deputy).toContain(`${name('rahbar')} yozgan matn mijozga KETMADI: «${PLACED}».`);
      expect(await verdictOf(second)).toMatchObject({ eligible: false, state: null });
      for (const who of [ids.boss, ids.deputy]) expect((await held(who)).map((c) => c.draftId)).toEqual([draft, second]);
    });

    it('a person decided the card that said it: the next one says nothing of it, and the machine works on', async () => {
      const draft = await machineDraft();
      await place(ids.boss, draft, PLACED);
      const told = await goesOn(draft);
      expect((await agentPress(ids.deputy, 'r', told, undefined)).toast).toMatch(/^❌/u);
      const after = await goesOn(told);
      expect(Object.values(await both(after)).join('\n')).not.toContain('KETMADI');
      expect(await verdictOf(after)).toMatchObject({ eligible: true, state: 'waiting' });
    });

    it('the AI’s own words under a newer reply of its own: nothing was lost, nothing is said, the machine may press', async () => {
      const next = await goesOn(await machineDraft());
      expect(Object.values(await both(next)).join('\n')).not.toContain('KETMADI');
      expect(await verdictOf(next)).toMatchObject({ eligible: true, state: 'waiting' });
    });

    /** A VED job of this chat, and the price a person types on its answer (💵). */
    const withJob = async (draft: string, work: (price: (who: string, figure: string) => Promise<string>) => Promise<void>) => {
      const { peerId } = await draftRow(draft);
      const [stage] = await db.select({ id: dealStages.id }).from(dealStages).orderBy(dealStages.sortOrder).limit(1);
      const [deal] = await db
        .insert(deals)
        .values({ code: `JF-P3-${SUFFIX}`, clientId: client.seat, stageId: stage!.id, createdBy: ids.seat })
        .returning({ id: deals.id });
      const [req] = await db
        .insert(calcRequests)
        .values({ entityType: 'deal', entityId: deal!.id, requestedBy: ids.seat, itemCount: 1, section: 'podklyuch', dueAt: new Date(Date.now() + 3_600_000) })
        .returning({ id: calcRequests.id });
      await db.insert(agentCalcLinks).values({ requestId: req!.id, rootRequestId: req!.id, managerUserId: ids.seat, peerId });
      try {
        await work(async (who, figure) => String((await agentText(who, { kind: 'agent_price', payload: { requestId: req!.id } }, figure))?.text));
      } finally {
        await db.delete(agentCalcLinks).where(eq(agentCalcLinks.requestId, req!.id));
        await db.delete(calcRequests).where(eq(calcRequests.id, req!.id));
        await db.delete(deals).where(eq(deals.id, deal!.id));
      }
    };
    /** The chat's live draft — a 💵 is found by it, the door answers in words. */
    const liveOf = async (draft: string) => {
      const { peerId } = await draftRow(draft);
      const [d] = await db.select().from(agentDrafts).where(and(eq(agentDrafts.peerId, peerId), inArray(agentDrafts.status, ['pending', 'editing'])));
      return d!;
    };

    it('his 💵: the price is quoted to him with the way to give it again, masked for whoever does not read prices — and a second 💵 stands', async () => {
      await designate([ids.boss, ids.ved]);
      const draft = await climbed(
        await draftOn(ids.seat, client.seat, { finalBody: null, proposedBody: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?', language: 'uz', policy: { blocks: [], warnings: [], ledger: [], memory: MEMORY, notes: [] } }),
      );
      await withJob(draft, async (price) => {
        expect(await price(ids.boss, '1250')).toBe(PRICE_DRAFTED);
        const priced = (await liveOf(draft)).id;
        // Fifteen working minutes without a ✅: the deputy holds a copy too.
        await climbed(priced);
        const next = await goesOn(priced, 'Narxi nima bo‘ldi?');

        const boss = flat(await textOf(ids.boss, next));
        expect(boss).toMatch(/Siz yozgan narx mijozga KETMADI: «[^»]*1 250 \$/u);
        expect(boss).toContain('«💵 Narx yozaman»');
        const ved = flat(await textOf(ids.ved, next));
        // (The fixture's surname is the run's number, and the mask reads any number on this copy as a figure.)
        expect(ved).toMatch(/So‘zlovchi rahbar .+ yozgan narx mijozga KETMADI: «/u);
        expect(ved).toContain(MASKED_PRICE);
        expect(ved).not.toMatch(/1 ?250/u);
        expect(await verdictOf(next)).toMatchObject({ eligible: false, state: null });

        // The way the card names works on the first press, and that price goes.
        expect(await price(ids.boss, '1300')).toBe(PRICE_DRAFTED);
        const again = (await liveOf(draft)).id;
        expect(await textOf(ids.boss, again)).not.toContain('KETMADI');
        expect((await agentPress(ids.boss, 's', again, await digestOf(again))).toast).toMatch(/^✅/u);
        expect((await outboxOf(again)).map((o) => flat(String(o.body)))).toEqual([expect.stringContaining('1 300 $')]);
      });
    });
  });
});

/**
 * A press on the page is answered on the card it was made on: the sentence — and the words typed under it — live in that
 * card (agent-ui `useAction`). An action that refreshes hands back the page drawn anew in the same answer, so a refusal
 * that means «this card is over» took itself off the screen, with whatever the person had typed: an empty list, exactly
 * as after a ✅ that went (third check, P4). What a refresh takes away is measured here — the paths, and the page's own
 * lists; that the browser keeps a card nobody refreshed is the browser's half.
 */
describe('the page: a refusal that ends the card is read on the card (third check, P4)', () => {
  type DrawnAs = 'pending' | 'questions' | 'waiting' | 'case' | null;
  const drawnAs = async (id: string): Promise<DrawnAs> => {
    const d = await webDrafts(page.actor!);
    for (const list of ['pending', 'questions', 'waiting'] as const) if (d[list].some((x) => x.id === id)) return list;
    return (await webCases(page.actor!)).cases.some((c) => c.id === id) ? 'case' : null;
  };
  /** One press on the page: its answer, whether the open page was refreshed with it, and what the page would draw now. */
  const press = async (who: string, id: string, work: () => Promise<AgentActionResult>) => {
    let out: { res: AgentActionResult; paths: string[]; now: DrawnAs } | null = null;
    await asPage(who, async () => {
      refreshed.length = 0;
      const res = await work();
      out = { res, paths: [...refreshed], now: await drawnAs(id) };
    });
    return out!;
  };
  const decide = (who: string, id: string, decision: 'send' | 'reject' | 'human', digest: string | null = null) =>
    press(who, id, () => agentDecideAction(id, decision, digest));
  /** He writes on — six minutes ago unless said: past the wait for the run that reads the line (third check, R1). */
  const writesAgain = async (draft: string, agoMs = 6 * 60_000) => {
    const d = await draftRow(draft);
    anchorSeq += 1n;
    await db
      .insert(tgMessages)
      .values({ clientId: client.seat, managerUserId: ids.seat, peerId: d.peerId, tgMessageId: anchorSeq, direction: 'in', body: 'Alo, necha kunda keladi?', sentAt: new Date(Date.now() - agoMs) });
  };
  /** «❓» — the AI's question about a chat, carded and open. */
  const caseOn = async (): Promise<string> => {
    const q = await draftRow(await draftOn(ids.seat, client.seat, { status: 'approved', decidedBy: ids.seat, decidedAt: new Date() }));
    const [c] = await db
      .insert(agentCases)
      .values({
        managerUserId: ids.seat,
        peerId: q.peerId,
        topic: 'other',
        status: 'open',
        question: 'Suyuqlik ham olamizmi deb so‘rayapti.',
        anchorTgMessageId: q.anchorTgMessageId,
        cardedAt: new Date(),
        dedupeKey: `p4:${q.id}`,
      })
      .returning({ id: agentCases.id });
    return c!.id;
  };
  const WORDS = 'Yukingiz yo‘lda, ertaga aniq yozamiz.';

  it('✅ after the customer wrote again: «bu javob ketmaydi» stands on the card — the page is not swapped under it', async () => {
    const draft = await draftOn(ids.seat, client.seat);
    const digest = await digestOf(draft);
    await writesAgain(draft);
    const out = await decide(ids.boss, draft, 'send', digest);
    expect(out.res.error).toMatch(/^superseded/u);
    expect(out).toMatchObject({ paths: [], now: null });
    expect(await outboxOf(draft)).toEqual([]);
  });

  it('…and while the AI is still reading that line: the page says so in its own words, and the card stays as it was', async () => {
    const draft = await draftOn(ids.seat, client.seat);
    const digest = await digestOf(draft);
    await writesAgain(draft, 20_000);
    const out = await decide(ids.boss, draft, 'send', digest);
    expect(out.res).toEqual({ ok: false, error: 'being_read' });
    expect(ERROR_KEYS.being_read).toBe('errors.being_read');
    expect((await draftRow(draft)).status).toBe('pending');
  });

  it.each(['send', 'reject', 'human'] as const)('%s on a card a colleague has already closed: the refusal is read on it', async (decision) => {
    const draft = await draftOn(ids.seat, client.seat);
    const digest = await digestOf(draft);
    expect((await agentPress(ids.deputy, 'h', draft, undefined)).toast).toMatch(/^🙋/u);
    const out = await decide(ids.boss, draft, decision, digest);
    expect(out).toEqual({ res: { ok: false, error: 'not_live' }, paths: [], now: null });
  });

  it('his own words, saved after a colleague took the chat: they stay in the box, under the sentence', async () => {
    const draft = await draftOn(ids.seat, client.seat, { finalBody: null, proposedBody: 'Assalomu alaykum!' });
    expect((await press(ids.boss, draft, () => agentEditOpenAction(draft))).res).toMatchObject({ ok: true });
    expect((await agentPress(ids.deputy, 'h', draft, undefined)).toast).toMatch(/^🙋/u);
    const out = await press(ids.boss, draft, () => agentOwnTextAction(draft, WORDS));
    expect(out).toEqual({ res: { ok: false, error: 'not_live' }, paths: [], now: null });
    // …and ✏️ on it says so on the card too, before a word is typed.
    expect(await press(ids.boss, draft, () => agentEditOpenAction(draft))).toEqual({ res: { ok: false, error: 'not_live' }, paths: [], now: null });
  });

  it('⏸ on a reply that is with the customer already: «kech» is read, the page is not swapped', async () => {
    const draft = await sentByMachine();
    const out = await press(ids.boss, draft, () => agentAutoStopAction(draft));
    expect(out.res.error).toMatch(/^auto_stop_/u);
    expect(out).toMatchObject({ paths: [], now: null });
  });

  /** 📝 opens a box ON the card he pressed (agent-ui `LessonButton`): a refresh that takes the card takes the box he was given. */
  it.each([
    ['agent', 'waiting', { ok: true, message: STOP_AUTO_WORDS.pressed }],
    ['sent', null, { ok: true }],
  ] as const)('📝 on a card the machine has answered meanwhile (its reply: %s): the box it opened stays, «kech» over it', async (status, now, res) => {
    const draft = await sentByMachine();
    await db.update(agentDrafts).set({ finalBody: null, proposedBody: 'Ertaga yetib keladi.' }).where(eq(agentDrafts.id, draft));
    const d = await draftRow(draft);
    await db.insert(agentOutbox).values({
      draftId: draft,
      managerUserId: ids.seat,
      peerId: d.peerId,
      clientId: client.seat,
      body: 'Ertaga yetib keladi.',
      randomId: BigInt(Date.now()) * 10n + d.peerId % 10n,
      answersTgMessageId: d.anchorTgMessageId,
      status,
      nextStepAt: new Date(Date.now() + 60_000),
      sentAt: status === 'sent' ? new Date() : null,
      queuedBy: ids.seat,
    });
    expect(await press(ids.boss, draft, () => agentLessonOpenAction(draft))).toEqual({ res, paths: [], now });
    // …and so does a lesson the door refuses: what he typed is nowhere else.
    expect(await press(ids.boss, draft, () => agentLessonSaveAction(draft, 'Narxni 900 $ deb ayt.'))).toMatchObject({
      res: { ok: false, error: 'lesson_money' },
      paths: [],
      now,
    });
  });

  it('an answer to the AI’s question, typed after a colleague took the chat: the words stay, the refusal over them', async () => {
    const kase = await caseOn();
    expect((await agentPress(ids.deputy, 'm', kase, undefined)).toast).toMatch(/^🙋/u);
    const out = await press(ids.boss, kase, () => agentCaseAnswerAction(kase, 'Ha, suyuqlik ham olamiz.'));
    expect(out).toEqual({ res: { ok: false, error: 'case_not_live' }, paths: [], now: null });
    // Its other button speaks of the question too: «bu qoralama…» was said over a card that has no draft on it.
    expect(await press(ids.boss, kase, () => agentCaseTakeAction(kase))).toEqual({ res: { ok: false, error: 'case_over' }, paths: [], now: null });
  });

  it('🙋 on a question: the chat is his, and the card stays to say for how long — the list draws it no more', async () => {
    const kase = await caseOn();
    const out = await press(ids.boss, kase, () => agentCaseTakeAction(kase));
    expect(out).toEqual({ res: { ok: true }, paths: [], now: null });
  });

  it('a refusal that leaves the card standing refreshes it: the page draws what changed under the sentence', async () => {
    const draft = await draftOn(ids.seat, client.seat, { finalBody: null, proposedBody: 'Assalomu alaykum!' });
    const old = await digestOf(draft);
    expect((await agentPress(ids.deputy, 'e', draft, undefined)).toast).toBe('✏️');
    expect((await agentText(ids.deputy, { kind: 'agent_edit', payload: { draftId: draft } }, WORDS))?.text).toContain(OWN_TEXT_PLACED);
    const stale = await decide(ids.boss, draft, 'send', old);
    expect(stale).toMatchObject({ res: { ok: false }, now: 'pending' });
    expect(stale.paths).toContain(AGENT_PAGE);
    const over = await press(ids.boss, draft, () => agentOwnTextAction(draft, 'Yuk qayerda turibdi?'));
    expect(over).toMatchObject({ res: { ok: false, error: 'colleague_words', name: expect.stringContaining('o‘rinbosar') }, now: 'pending' });
    expect(over.paths).toContain(AGENT_PAGE);

    // A question a colleague has answered is still on the page — with that answer under it.
    const kase = await caseOn();
    await asPage(ids.boss, async () => {
      await agentCaseAnswerAction(kase, 'Ha, suyuqlik ham olamiz.');
    });
    const twice = await press(ids.boss, kase, () => agentCaseAnswerAction(kase, 'Yo‘q.'));
    expect(twice).toMatchObject({ res: { ok: false, error: 'case_answered' }, now: 'case' });
    expect(twice.paths).toContain(AGENT_PAGE);
  });

  /**
   * A colleague's ✅ a moment ago, the reply not gone yet: it can still be stopped — from another list of the page
   * («Tasdiqlangan, hali ketmagan»), which his card is not on. So the sentence says the words are going and where
   * «Bekor qilish» stands; swapped for a fresh page, the card would go with the sentence and nothing would say either.
   */
  it('a colleague approved it and it has not left: the card says the words are going, and where they can be stopped', async () => {
    const going = { res: { ok: false, error: 'not_live_going' }, paths: [], now: 'waiting' };
    const draft = await draftOn(ids.seat, client.seat);
    expect((await agentPress(ids.deputy, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/u);
    expect(await press(ids.boss, draft, () => agentOwnTextAction(draft, WORDS))).toEqual(going);
    expect(await press(ids.boss, draft, () => agentEditOpenAction(draft))).toEqual(going);
    expect(await decide(ids.boss, draft, 'reject')).toEqual(going);
    expect(await decide(ids.boss, draft, 'human')).toEqual(going);

    // The same of an answer he read on «Savollar»: the row that stops it stands on «Kutilmoqda».
    const asked = await questionOn();
    expect((await agentPress(ids.deputy, 'e', asked, undefined)).toast).toBe('✏️');
    await agentText(ids.deputy, { kind: 'agent_edit', payload: { draftId: asked } }, WORDS);
    expect((await agentPress(ids.deputy, 's', asked, await digestOf(asked))).toast).toMatch(/^✅/u);
    expect(await decide(ids.boss, asked, 'reject')).toEqual(going);

    // Once it is with the customer no button stops it, and none is promised.
    await db.update(agentOutbox).set({ status: 'sent', readDone: true, sentAt: new Date() }).where(eq(agentOutbox.draftId, draft));
    expect(await decide(ids.boss, draft, 'reject')).toEqual({ res: { ok: false, error: 'not_live' }, paths: [], now: null });
  });

  it('a press that did what it says refreshes, as before', async () => {
    const draft = await draftOn(ids.seat, client.seat);
    const out = await decide(ids.boss, draft, 'send', await digestOf(draft));
    expect(out).toMatchObject({ res: { ok: true }, now: 'waiting' });
    expect(out.paths).toContain(AGENT_PAGE);
  });

  it('whether the card still stands could not be read: a press that was done is answered as done, and the page is drawn anew', async () => {
    const kase = await caseOn();
    const read = vi.spyOn(webCasesModule, 'caseStillDrawn').mockRejectedValueOnce(new Error('the connection was terminated'));
    try {
      const out = await press(ids.boss, kase, () => agentCaseAnswerAction(kase, 'Ha, suyuqlik ham olamiz.'));
      expect(read).toHaveBeenCalledTimes(1);
      expect(out).toMatchObject({ res: { ok: true }, now: 'case' });
      expect(out.paths).toContain(AGENT_PAGE);
    } finally {
      read.mockRestore();
    }
  });
});

/**
 * «Faol emas» about a reply that still goes (third check, nit 3). A copy can keep its buttons past the colleague's ✅ —
 * the edit that closes every copy was lost, or this press came a second before it — and ❌ or 🙋 there read «Bu qoralama
 * endi faol emas.»: nothing is left to stop. The price left at 08:30. The press stops nothing, so it says when the words
 * leave and where they can be stopped, in a message that stays: a place to go to is not for a toast alone.
 */
describe('the bot: the card is over and its reply has not left (third check, nit 3)', () => {
  const uz = JSON.parse(readFileSync('messages/uz.json', 'utf8')) as { agentAi: { waitingTitle: string }; crm: { agentCancel: string } };
  /** 08:30 in Tashkent on a day no run will see — so the stamp below is written out, never worked out by the test. */
  const MORNING = new Date('2099-01-02T03:30:00Z');
  const LEAVES = '02.01 08:30 da ketadi';
  const WORDS = 'Yukingiz yo‘lda, ertaga aniq yozamiz.';
  /** A reply this person approved, held to the morning — the hour it waits for and the hour it was promised, as the ✅ writes them. */
  const heldToMorning = async (by: string): Promise<string> => {
    const draft = await draftOn(ids.seat, client.seat);
    expect((await agentPress(by, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/u);
    await db.update(agentOutbox).set({ nextStepAt: MORNING, releaseAt: MORNING }).where(eq(agentOutbox.draftId, draft));
    return draft;
  };

  it.each(['r', 'h'] as const)('%s: when it leaves, and the button of the page that stops it', async (op) => {
    const draft = await heldToMorning(ids.deputy);
    const out = await agentPress(ids.boss, op, draft, undefined);
    expect(out.reply).toContain(LEAVES);
    expect(out.reply).toContain(`«${uz.agentAi.waitingTitle}»`);
    expect(out.reply).toContain(`«${uz.crm.agentCancel}»`);
    expect(out.reply).not.toContain('faol emas');
    // Whole in the toast too — Telegram's limit is 200 characters.
    expect(out.toast).toBe(out.reply);
    // The press stopped nothing, and the button it names is there: on that list, his to press.
    expect((await outboxOf(draft)).map((o) => o.status)).toEqual(['agent']);
    await asPage(ids.boss, async () => {
      const row = (await webDrafts(page.actor!)).waiting.find((d) => d.id === draft);
      expect(row).toMatchObject({ speaks: true, outbox: { status: 'agent', readDone: false } });
    });
  });

  it('the page does not open for the deputy: he is told whom to ask, never sent to a door that turns him away', async () => {
    const draft = await heldToMorning(ids.boss);
    for (const op of ['r', 'h', 'e'] as const) {
      const out = await agentPress(ids.deputy, op, draft, undefined);
      expect(out.reply, op).toContain(LEAVES);
      expect(out.reply, op).toContain('sahifasini ocha oladigan odamga ayting');
      expect(out.reply, op).not.toContain(uz.agentAi.waitingTitle);
      expect(out.toast, op).toBe(out.reply);
    }
  });

  it('✅ and ✏️ hear it too — and a text typed as a reply to that card, that it went nowhere', async () => {
    const draft = await heldToMorning(ids.deputy);
    expect((await agentPress(ids.boss, 's', draft, await digestOf(draft))).toast).toContain(LEAVES);
    const opened = await agentPress(ids.boss, 'e', draft, undefined);
    expect(opened.reply).toContain(LEAVES);
    expect(opened.arm).toBeUndefined();
    const typed = await agentText(ids.boss, { kind: 'agent_edit', payload: { draftId: draft } }, WORDS);
    expect(typed?.text).toContain(LEAVES);
    expect(typed?.text).toContain('Matningiz hech qayerga yozilmadi.');
    expect((await outboxOf(draft)).map((o) => o.body)).toEqual(['Ertaga yetib keladi.']);
  });

  it('it leaves this minute: no hour is named', async () => {
    const draft = await heldToMorning(ids.deputy);
    await db.update(agentOutbox).set({ nextStepAt: new Date() }).where(eq(agentOutbox.draftId, draft));
    const out = await agentPress(ids.boss, 'r', draft, undefined);
    expect(out.reply).toContain('yuborilmoqda');
    expect(out.reply).not.toContain('da ketadi');
  });

  // Telegram's «wait 40 minutes» and an hour whose places are full move the step alone (outbox-store `applyAgentOutcome`):
  // it is when the row is looked at again, and the reply goes when the wait ends — next morning, if the night began first.
  it.each([
    { waits: 'Telegram said wait, or the hour is full', promised: null },
    { waits: 'the morning came and it waits its turn', promised: new Date('2099-01-02T03:00:00Z') },
  ])('$waits: it stands in the queue — the next look at its row is no hour to promise', async ({ promised }) => {
    const draft = await heldToMorning(ids.deputy);
    await db.update(agentOutbox).set({ releaseAt: promised }).where(eq(agentOutbox.draftId, draft));
    for (const op of ['r', 'h', 'e'] as const) {
      const out = await agentPress(ids.boss, op, draft, undefined);
      expect(out.reply, op).toContain('navbatda turibdi');
      expect(out.reply, op).not.toContain('da ketadi');
      expect(out.reply, op).toContain(`«${uz.crm.agentCancel}»`);
      expect(out.toast, op).toBe(out.reply);
    }
  });

  it.each([
    { was: 'with the customer', set: { status: 'sent', readDone: true, sentAt: new Date() } },
    { was: 'stopped already', set: { status: 'cancelled', lastError: 'holder' } },
  ])('$was: nothing is left to stop, and nothing is promised', async ({ set }) => {
    const draft = await heldToMorning(ids.deputy);
    await db.update(agentOutbox).set(set).where(eq(agentOutbox.draftId, draft));
    for (const op of ['r', 'h', 'e'] as const) expect(await agentPress(ids.boss, op, draft, undefined), op).toEqual({ toast: 'Bu qoralama endi faol emas.' });
    expect(await agentText(ids.boss, { kind: 'agent_edit', payload: { draftId: draft } }, WORDS)).toEqual({
      text: 'Bu qoralama endi faol emas — matningiz hech qayerga yozilmadi.',
    });
  });
});

describe('law 4: a deputy who cannot read the price never rewrites it (his q7 a)', () => {
  it('a VED deputy: ✏️ and his own text refused `price_hidden`; ✅ approves', async () => {
    await designate([ids.boss, ids.ved]);
    const draft = await draftOn(ids.seat, client.seat, PRICED);
    expect((await agentPress(ids.ved, 'e', draft, undefined)).toast).toBe(PRICE_HIDDEN_WORDS.slice(0, 190));
    expect((await draftRow(draft)).status).toBe('pending');
    expect(await agentText(ids.ved, { kind: 'agent_edit', payload: { draftId: draft } }, 'Hisob tayyor.')).toEqual({ text: PRICE_HIDDEN_WORDS });
    expect((await draftRow(draft)).finalBody).toBeNull();
    expect((await agentPress(ids.ved, 's', draft, await digestOf(draft))).toast).toMatch(/^✅/);
    const d = await draftRow(draft);
    expect([d.status, d.decidedBy, d.finalBody]).toEqual(['approved', ids.ved, null]);
    expect((await outboxOf(draft)).map((o) => o.body)).toEqual([PRICED.proposedBody]);
  });

  it('with no server key worth the name, a copy that hides the price carries no ✅ — its digest would tell it (review LEAK-2)', async () => {
    await designate([ids.boss, ids.ved]);
    const priced = await draftOn(ids.seat, client.seat, PRICED);
    await db.insert(notifications).values(
      [ids.boss, ids.ved].map((userId) => ({ userId, channel: 'telegram', type: 'AgentDraft', status: 'sent', payload: { draftId: priced, text: '—' } })),
    );
    const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
    const sends = async (userId: string) => {
      const [payload] = (await copies(userId, priced)) as Record<string, unknown>[];
      const rows = buttonsFor('AgentDraft', payload!) ?? [];
      return { send: rows.flat().some((b) => 'callback_data' in b && String(b.callback_data).startsWith('ag:s:')), text: String(payload!.text) };
    };
    await refreshAgentCard(priced);
    expect([(await sends(ids.boss)).send, (await sends(ids.ved)).send]).toEqual([true, true]);

    // The example file's own value, and none at all: a digest anybody can compute over candidate figures.
    for (const secret of ['generate-a-long-random-string', '']) {
      vi.stubEnv('SESSION_SECRET', secret);
      try {
        await refreshAgentCard(priced);
        const [boss, ved] = [await sends(ids.boss), await sends(ids.ved)];
        expect([secret, boss.send, ved.send]).toEqual([secret, true, false]);
        expect(ved.text).toContain(NO_KEY_LINE);
        expect(ved.text).toContain(MASKED_PRICE);
        expect(boss.text).not.toContain(NO_KEY_LINE);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });

  it('a code the deputy types for somebody else’s client: the proof line, never the client’s numbers (review LEAK-3)', async () => {
    const phone = `+998931${SUFFIX}`;
    const [theirs] = await db
      .insert(clients)
      .values({ clientCode: `JF${SUFFIX}3`, name: `Boshqaning mijozi ${SUFFIX}`, salesManagerId: ids.personal, phones: [phone] })
      .returning({ id: clients.id });
    peerSeq += 1n;
    const [rule] = await db
      .insert(tgChatRules)
      .values({ managerUserId: ids.seat, peerId: peerSeq, decision: 'pending', peerPhone: null })
      .returning({ id: tgChatRules.id });
    try {
      await agentText(ids.deputy, { kind: 'agent_code', payload: { ruleId: rule!.id } }, `JF${SUFFIX}3`);
      const echo = async (userId: string) =>
        (await db.select({ payload: notifications.payload }).from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentCodeEcho')))).map(
          (r) => String((r.payload as { text?: unknown }).text),
        )[0];
      const [toDeputy, toBoss] = [await echo(ids.deputy), await echo(ids.boss)];
      expect(toDeputy).toContain('Kartadagi raqamlar: yashirin (mijoz sizniki emas)');
      expect(toDeputy).not.toContain(phone);
      expect(toDeputy).toContain('Chat raqami: yashirin');
      // The rahbar here is a super_admin: the whole client book is his to read.
      expect(toBoss).toContain(`Kartadagi raqamlar: ${phone}`);
    } finally {
      await db.delete(agentConversations).where(eq(agentConversations.peerId, peerSeq));
      await db.delete(tgChatRules).where(eq(tgChatRules.id, rule!.id));
      await db.delete(clients).where(eq(clients.id, theirs!.id));
    }
  });

  it('a deputy who reads it may rewrite it — never with «(narx — suhbatda)» in it', async () => {
    const draft = await draftOn(ids.seat, client.seat, PRICED);
    const open = await agentPress(ids.deputy, 'e', draft, undefined);
    expect([open.toast, open.followUp]).toEqual(['✏️', PRICED.proposedBody]);
    expect(await agentText(ids.deputy, open.arm!, `Yo‘lkira narxi ${MASKED_PRICE}.`)).toEqual({ text: PRICE_HIDDEN_WORDS });
    const d = await draftRow(draft);
    expect([d.status, d.finalBody]).toEqual(['editing', null]);
  });

  /** The ACT of a reply carries the price here, its words none: the date a follow-up is set for, and why. */
  const FOLLOW: ComposedAction = { type: 'set_followup', date: '2026-11-20', note: 'mijoz 1 250 $ narxga rozi, seshanba kuni qo‘ng‘iroq' };
  const FOLLOW_MASKED = `📅 Qayta aloqa: 2026-11-20 — mijoz ${MASKED_PRICE} narxga rozi, seshanba kuni qo‘ng‘iroq`;
  /** A reply with no price in its words, on both copies: the rahbar's, and the VED's, who reads no client price. */
  async function hung(actions: ComposedAction[] = []): Promise<string> {
    const draft = await draftOn(ids.seat, client.seat, {
      finalBody: null,
      proposedBody: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?',
      language: 'uz',
      policy: { blocks: [], warnings: [], ledger: [], memory: MEMORY, notes: [] },
      actions: actions as never,
    });
    await db.insert(notifications).values(
      [ids.boss, ids.ved].map((userId) => ({ userId, channel: 'telegram', type: 'AgentDraft', status: 'sent', payload: { draftId: draft, text: '—' } })),
    );
    return draft;
  }
  const cardOf = async (userId: string, draft: string): Promise<Record<string, unknown>> => ((await copies(userId, draft))[0] ?? {}) as Record<string, unknown>;
  /** What a copy's keyboard offers, in its order: 's' ✅, 'e' ✏️, 'l' 📝 (the rahbar's, over the machine's words), 'r' ❌, 'h' 🙋. */
  const pressesOn = (payload: Record<string, unknown>): string[] =>
    (buttonsFor('AgentDraft', payload) ?? []).flat().map((b) => ('callback_data' in b ? String(b.callback_data).split(':')[1]! : ''));
  /** The page as that person opens it: their own grants, not a bare id — the list of a seat's drafts asks them. */
  const typeOver = async (who: string, draft: string, text: string) => {
    expect((await agentPress(who, 'e', draft, undefined)).toast).toBe('✏️');
    return agentText(who, { kind: 'agent_edit', payload: { draftId: draft } }, text);
  };

  it('what ✅ also does is read at the typist’s own sight under «Matningiz kartaga qo‘yildi», as on the card (review of the fixes, F1)', async () => {
    await designate([ids.boss, ids.ved]);
    const draft = await hung([FOLLOW]);
    const toVed = String((await typeOver(ids.ved, draft, 'Assalomu alaykum, yukingiz qayerdan chiqadi?'))?.text);
    expect(toVed).toBe(`${OWN_TEXT_PLACED}\n\n✅ bilan birga:\n➕ ${FOLLOW_MASKED}`);
    expect(toVed).not.toContain('250');
    // …and whoever may read the price reads it whole.
    const toBoss = String((await typeOver(ids.boss, draft, 'Assalomu alaykum, yuk qayerda turibdi?'))?.text);
    expect(toBoss).toContain('➕ 📅 Qayta aloqa: 2026-11-20 — mijoz 1 250 $ narxga rozi');
  });

  it('the day of a follow-up is read at every sight — the price is in its note (review of the fixes, F8)', async () => {
    await designate([ids.boss, ids.ved]);
    const draft = await hung([FOLLOW]);
    const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
    await refreshAgentCard(draft);
    const line = async (userId: string) => String((await cardOf(userId, draft)).text).split('\n').find((l) => l.includes('Qayta aloqa'));
    expect(await line(ids.ved)).toContain(FOLLOW_MASKED);
    expect(await line(ids.boss)).toContain('2026-11-20 — mijoz 1 250 $ narxga rozi');
  });

  it('with no server key, an ACT that hides the price takes the ✅ off as the reply’s own words do: the digest covers both (review of the fixes, F9)', async () => {
    vi.stubEnv('SESSION_SECRET', '');
    try {
      const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
      const sends = (payload: Record<string, unknown>) =>
        (buttonsFor('AgentDraft', payload) ?? []).flat().some((b) => 'callback_data' in b && String(b.callback_data).startsWith('ag:s:'));
      await designate([ids.boss, ids.ved]);
      const draft = await hung([FOLLOW]);
      await refreshAgentCard(draft);
      const [boss, ved] = [await cardOf(ids.boss, draft), await cardOf(ids.ved, draft)];
      expect([sends(boss), sends(ved)]).toEqual([true, false]);
      expect(ved.text).toContain(NO_KEY_LINE);
      expect(boss.text).not.toContain(NO_KEY_LINE);
      // The page of the same person carries it no more than the card does.
      expect([(await pageOf(ids.ved, draft)).digest, (await pageOf(ids.ved, draft)).blocked]).toEqual(['', true]);
      expect((await pageOf(ids.boss, draft)).digest).not.toBe('');
      // Nor does the sentence under the words they typed: it says who can send instead.
      const typed = await typeOver(ids.ved, draft, 'Assalomu alaykum, yukingiz qayerdan chiqadi?');
      expect(typed?.buttons).toBeUndefined();
      expect(typed?.text).toContain('✏️ Matningiz kartaga qo‘yildi.');
      expect(typed?.text).toContain(NO_KEY_LINE);
      expect(typed?.text).not.toContain('Mijozga yuborish uchun ✅');
      // …and the card a reply is BORN with: the VED as the one the first card goes to.
      await designate([ids.ved, ids.boss]);
      const born = await cardedDraft(ids.seat, [FOLLOW]);
      expect(sends(await cardOf(ids.ved, born))).toBe(false);
      expect(sends(await cardOf(ids.ved, await cardedDraft(ids.seat)))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a price the VED deputy typed is the deputy’s own to correct — in the bot and on the page; the card masks it all the same (review of the fixes, F12)', async () => {
    await designate([ids.boss, ids.ved]);
    const draft = await hung();
    const FIRST = 'Yo‘lkira 500 $ bo‘ladi, 3 kunda chiqadi.';
    const SECOND = 'Yo‘lkira 550 $ bo‘ladi, 3 kunda chiqadi.';
    expect((await typeOver(ids.ved, draft, FIRST))?.text).toContain(OWN_TEXT_PLACED);
    const again = await agentPress(ids.ved, 'e', draft, undefined);
    expect([again.toast, again.followUp]).toEqual(['✏️', FIRST]);
    expect((await agentText(ids.ved, { kind: 'agent_edit', payload: { draftId: draft } }, SECOND))?.text).toContain(OWN_TEXT_PLACED);
    expect((await draftRow(draft)).finalBody).toBe(SECOND);
    const onPage = () => pageOf(ids.ved, draft);
    expect([(await onPage()).canEdit, (await onPage()).body]).toEqual([true, SECOND]);
    // Law 4 is about the reader's sight, not whose hand it was: every copy of theirs masks the figure still.
    const card = String((await cardOf(ids.ved, draft)).text);
    expect(card).toContain(MASKED_PRICE);
    expect(card).not.toContain('550');
    expect((await onPage()).cardText).toContain(MASKED_PRICE);
    expect((await onPage()).cardText).not.toContain('550');

    // A price a COLLEAGUE typed over it is hidden from them as the AI's is, and never theirs to rewrite.
    expect((await typeOver(ids.boss, draft, 'Yo‘lkira 700 $ bo‘ladi, 3 kunda chiqadi.'))?.text).toContain(OWN_TEXT_PLACED);
    expect((await agentPress(ids.ved, 'e', draft, undefined)).toast).toBe(PRICE_HIDDEN_WORDS.slice(0, 190));
    expect([(await onPage()).canEdit, (await onPage()).body]).toEqual([false, '']);
    // …and the button follows whose words they are: none under the colleague's price (third check, nit 2).
    expect([pressesOn(await cardOf(ids.ved, draft)), pressesOn(await cardOf(ids.boss, draft))]).toEqual([['s', 'r', 'h'], ['s', 'e', 'r', 'h']]);
  });

  /** A draft on both copies — the rahbar's and the VED's — drawn as it stands. */
  async function onBoth(over: Partial<typeof agentDrafts.$inferInsert>): Promise<string> {
    const draft = await draftOn(ids.seat, client.seat, over);
    await db.insert(notifications).values(
      [ids.boss, ids.ved].map((userId) => ({ userId, channel: 'telegram', type: 'AgentDraft', status: 'sent', payload: { draftId: draft, text: '—' } })),
    );
    const { refreshAgentCard } = await import('@/modules/wms/agent/card-io');
    await refreshAgentCard(draft);
    return draft;
  }
  const PRICED_REPLY = { finalBody: null, proposedBody: PRICED.proposedBody, language: 'uz' } as const;

  it('a copy that hides the price offers no «✏️ O‘zgartirish»: that reader may not rewrite it, and the page hides it too (third check, nit 2)', async () => {
    await designate([ids.boss, ids.ved]);
    const priced = await onBoth(PRICED);
    expect([pressesOn(await cardOf(ids.ved, priced)), pressesOn(await cardOf(ids.boss, priced))]).toEqual([['s', 'r', 'h'], ['s', 'e', 'r', 'h']]);
    expect([(await pageOf(ids.ved, priced)).canEdit, (await pageOf(ids.boss, priced)).canEdit]).toEqual([false, true]);
    // No price in the words: theirs to rewrite, as anybody's.
    const free = await onBoth({ ...PRICED_REPLY, proposedBody: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?' });
    expect(pressesOn(await cardOf(ids.ved, free))).toEqual(['s', 'e', 'r', 'h']);
  });

  it('the card a priced reply is BORN with, and the next one that rides the same message: ✏️ goes and comes back with the price (third check, nit 2)', async () => {
    await designate([ids.ved, ids.boss]);
    const first = await cardedDraft(ids.seat, [], { body: PRICED.proposedBody });
    expect(pressesOn(await cardOf(ids.ved, first))).toEqual(['s', 'l', 'r', 'h']);
    // The customer goes on: the next draft of the same chat takes the same message, its payload merged into the old one.
    const next = await cardedDraft(ids.seat, [], { onThePeerOf: first });
    expect(await copies(ids.ved, first)).toEqual([]);
    expect(pressesOn(await cardOf(ids.ved, next))).toEqual(['s', 'e', 'l', 'r', 'h']);
  });

  it('a priced reply the policy blocked: the copy that hides the price says who can correct it, and names no button that is not on it (third check, nit 2)', async () => {
    await designate([ids.boss, ids.ved]);
    const draft = await onBoth({
      ...PRICED_REPLY,
      blocked: true,
      policy: { blocks: [{ rule: 'G9', code: 'memory_missing' }], warnings: [], ledger: [], memory: MEMORY, notes: [] } as never,
    });
    const [ved, boss] = [await cardOf(ids.ved, draft), await cardOf(ids.boss, draft)];
    expect([pressesOn(ved), pressesOn(boss)]).toEqual([['r', 'h'], ['e', 'l', 'r', 'h']]);
    expect(ved.text).toContain('⛔ Bu matn shunday yuborilmaydi');
    expect(ved.text).not.toContain('✏️');
    expect(ved.text).toContain('narxni ko‘radigan odam');
    expect(boss.text).toContain(BLOCK_REMEDY.bot);
    // The page of the same two people, whose ✏️ was already told apart.
    expect((await pageOf(ids.ved, draft)).cardText).not.toContain('✏️');
    expect((await pageOf(ids.boss, draft)).cardText).toContain(BLOCK_REMEDY.web);
  });

  it('his ✅ refused by the policy, or by a tariff that moved: nobody is sent to a button his card does not draw (third check, nit 2)', async () => {
    await designate([ids.boss, ids.ved]);
    const pressed = async (who: string, over: Partial<typeof agentDrafts.$inferInsert>) => {
      const draft = await onBoth(over);
      const { toast } = await agentPress(who, 's', draft, await digestOf(draft));
      await db.update(agentDrafts).set({ status: 'expired' }).where(eq(agentDrafts.id, draft));
      return toast;
    };
    // Nothing stored to check the words against: the policy refuses at the press.
    const unchecked = { ...PRICED_REPLY, policy: { blocks: [], warnings: [], ledger: [], notes: [] } as never };
    // An estimate no tariff of today answers with: «the price has moved».
    const moved = {
      ...PRICED,
      policy: {
        blocks: [],
        warnings: [],
        ledger: [],
        memory: { ...MEMORY, estimates: [{ tool: 'yolkira_estimate', kg: 1000, m3: 5, zone: 'cn', day: '2026-11-20', total: 1, rate: 1, unit: 'm3' }] },
        notes: [],
      } as never,
    };
    for (const [over, says] of [
      [unchecked, 'Bu matn shunday yuborilmaydi'],
      [moved, 'Narx jadvali o‘zgardi'],
    ] as const) {
      const [toVed, toBoss] = [await pressed(ids.ved, over), await pressed(ids.boss, over)];
      expect(toBoss).toContain(says);
      expect(toBoss).toContain('✏️ O‘zgartirish');
      expect(toVed).toContain(says);
      expect(toVed).not.toContain('✏️');
      expect(toVed).toContain('narxni ko‘radigan odam');
      // The toast is all of it — Telegram cuts at 200 characters, and nothing else says the rest.
      expect(toVed).toMatch(/\.$/u);
    }
  });
});
