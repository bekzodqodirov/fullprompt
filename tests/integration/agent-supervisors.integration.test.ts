import 'dotenv/config';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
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
vi.mock('next/cache', async (original) => ({
  ...(await original<typeof import('next/cache')>()),
  revalidatePath: () => {},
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
  clients,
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
  EDIT_PROMPT,
  PRICE_HIDDEN_WORDS,
  agentPress,
  agentText,
  answerKbRow,
  releaseEdit,
} from '@/modules/wms/agent/bot-door';
import { cardDigest, digestBody } from '@/modules/wms/agent/card';
import { __forgetAgentToliq1aReady, __restoreAgentConfig, readAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { handleCaseAnswer } from '@/modules/wms/agent/case-answer-job';
import { createDraft } from '@/modules/wms/agent/drafts';
import { handIsNotAnothers, handOf, heldByOther, notHeldByOther } from '@/modules/wms/agent/hand';
import { LESSON_WORDS, lessonWhyRow, openLesson, teachesOnDraft } from '@/modules/wms/agent/lessons';
import { HUMAN_TAKEOVER_HOURS } from '@/modules/wms/agent/limits';
import { MASKED_PRICE } from '@/modules/wms/agent/numbers';
import { tellNoAnswerDraft } from '@/modules/wms/agent/owner-answer-job';
import type { PolicyMemory } from '@/modules/wms/agent/policy-input';
import { markSample } from '@/modules/wms/agent/sample';
import { NO_KEY_LINE } from '@/modules/wms/agent/seat-cards';
import { cardRecipients, mayApproveKnowledge, maySpeakForSeat } from '@/modules/wms/agent/speakers';
import { agentEditOpenAction } from '@/modules/wms/agent/web-actions';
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
async function cardedDraft(manager: string): Promise<string> {
  peerSeq += 1n;
  anchorSeq += 1n;
  const written = await createDraft({
    runId: null,
    managerUserId: manager,
    peerId: peerSeq,
    clientId: null,
    leadId: null,
    identityStrength: null,
    anchorTgMessageId: anchorSeq,
    anchorEditedAt: null,
    kind: 'reply',
    body: 'Assalomu alaykum! Yukingiz qayerdan chiqadi?',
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
    actions: [] as never,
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
async function counting(draft: string): Promise<void> {
  const d = await draftRow(draft);
  await db.insert(agentAutoVerdicts).values({
    draftId: draft,
    managerUserId: d.managerUserId,
    peerId: d.peerId,
    eligible: true,
    state: 'waiting',
    dueAt: new Date(Date.now() + 120_000),
  });
}

async function draftRow(id: string) {
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, id));
  return d!;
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
      expect(await agentEditOpenAction(draft)).toEqual({ ok: true });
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
});
