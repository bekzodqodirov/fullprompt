import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The seat's card climbs to the deputy (stage 1b §4.3, his 5 b) against a real database: a draft of the AI seat that
 * waits for a person longer than `agent_escalate_minutes` of WORKING time (Mon-Sat 09:00-19:00 Tashkent, his q1 a) is
 * queued to the deputy too — once, claimed by `owner_reminded_at` — with the deputy's own sight (law 4) and the line
 * that says why it came; a draft still counting down its 2-minute hold or being pressed does not climb; the clock does
 * not run at night or on Sunday (4 a); the first press closes both copies; a newer reply in the same chat keeps the
 * climb it inherited; two sweeps at once queue one copy. The 30-minute «AI sizdan so‘radi» reminder leaves the seat
 * to the escalation while it runs, and covers it again when the switch is off.
 *
 * Clocks are LITERALS (#1790). agent_designations, agent_config and the four settings are CONFIGURATION (#183) — put
 * back in afterAll; fixture users are deactivated, never deleted (the audit FK).
 */

vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => {}),
}));

import { db } from '@/modules/platform/db/client';
import {
  agentAutoVerdicts,
  agentCases,
  agentConfig,
  agentConversations,
  agentDesignations,
  agentDrafts,
  notifications,
  roles,
  settings,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { AGENT_SEAT_KEY } from '@/modules/platform/settings/agent-seat';
import { readAgentEscalateMinutes } from '@/modules/platform/settings/service';
import { DEPUTY_LINE } from '@/modules/wms/agent/card-io';
import { CASE_STATUS_LINES, caseToldLine, writeCaseCard } from '@/modules/wms/agent/case-card';
import { openCase, questionDedupeKey } from '@/modules/wms/agent/cases';
import { __forgetAgentToliq1aReady, __restoreAgentConfig, readAgentConfig, type AgentConfig } from '@/modules/wms/agent/config';
import { decideDraft, takeCaseChat } from '@/modules/wms/agent/decide';
import { createDraft } from '@/modules/wms/agent/drafts';
import { escalateWaitingCases, escalateWaitingDrafts, escalatingSeat } from '@/modules/wms/agent/escalate';
import { agentSweep, remindOwnerQuestions } from '@/modules/wms/agent/jobs';
import { MASKED_PRICE } from '@/modules/wms/agent/numbers';
import type { PolicyMemory } from '@/modules/wms/agent/policy-input';

const SUFFIX = String(Date.now()).slice(-6);
let peerSeq = BigInt(`58${SUFFIX}00`);
let anchorSeq = 9_100n;
const ids = { seat: '', boss: '', deputy: '', other: '' };
let superRoleId = '';
let configSnapshot: AgentConfig | null = null;
let designationSnapshot: (typeof agentDesignations.$inferSelect)[] = [];
const SETTING_KEYS = [AGENT_SEAT_KEY, 'agent_escalate_minutes', 'agent_work_hours', 'agent_work_days'] as const;
const settingSnapshot = new Map<string, unknown>();
const escalateWas = process.env.AGENT_ESCALATE;

const memory: PolicyMemory = {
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
  canary: 'gsr-escalation',
};

async function minted(label: string, n: number): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99898${SUFFIX}${n}`, fullName: `Ko‘tarilish ${label} ${SUFFIX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  return u!.id;
}

function nextPeer(): bigint {
  peerSeq += 1n;
  return peerSeq;
}

async function rawSetting(key: string): Promise<unknown> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  return row ? row.value : null;
}

async function putSetting(key: string, value: unknown): Promise<void> {
  if (value === null) await db.delete(settings).where(eq(settings.key, key));
  else await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}

/** A reply draft of `manager` in chat `peer`, written by the one writer, then dated `createdAt` (a literal). */
async function draftAt(
  manager: string,
  peer: bigint,
  createdAt: string,
  opts: { body?: string; needsOwner?: boolean; supersedeStale?: 'owner_price'; relayCase?: { caseId: string; answerMessageId: bigint } } = {},
): Promise<string> {
  anchorSeq += 1n;
  const written = await createDraft({
    runId: null,
    managerUserId: manager,
    peerId: peer,
    clientId: null,
    leadId: null,
    identityStrength: null,
    anchorTgMessageId: anchorSeq,
    anchorEditedAt: null,
    kind: 'reply',
    body: opts.body ?? 'Assalomu alaykum! Yukingiz qayerdan chiqadi?',
    glossUz: null,
    language: 'uz',
    category: 'greeting',
    confidence: 0.9,
    nextStep: null,
    policy: {
      blocks: [],
      warnings: [],
      ledger: [],
      memory,
      card: { customerLabel: 'KO · Ko‘tarilish mijoz', lastOut: null, customerLines: ['Narxi qancha bo‘ladi?'] },
      notes: [],
    } as never,
    blocked: false,
    needsOwner: opts.needsOwner ?? false,
    ownerQuestion: opts.needsOwner ? 'Narxni aytaymi?' : null,
    actions: [] as never,
    citedMessageIds: [],
    offerId: null,
    supersedeStale: opts.supersedeStale ?? null,
    relayCase: opts.relayCase ?? null,
  });
  if (written.kind !== 'written') throw new Error(`no draft written: ${written.kind}`);
  await db.update(agentDrafts).set({ createdAt: new Date(createdAt) }).where(eq(agentDrafts.id, written.draftId));
  return written.draftId;
}

type CardPayload = { draftId?: string; text?: string; live?: boolean; peerId?: string };

/** `userId`'s copies of an AI card naming one of `draftIds`. */
async function copies(userId: string, draftIds: string[]): Promise<CardPayload[]> {
  const rows = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentDraft')));
  return rows.map((r) => r.payload as CardPayload).filter((p) => p.draftId !== undefined && draftIds.includes(p.draftId));
}

/** The question the seat's cases put to a person — no money (cases `caseQuestionRefusal`). */
const QUESTION = 'Suyuq atir olib kelamizmi?';

/**
 * An open question of the seat in chat `peer`, asked at `askedAt` and its card written at `cardedAt` (literals) by the
 * one writer of a first card — as the asking run writes it (case-card `writeCaseCard`), with no holding line (his switch off).
 */
async function caseCardedAt(peer: bigint, cardedAt: string, askedAt: string = cardedAt): Promise<string> {
  anchorSeq += 1n;
  const opened = await openCase({
    managerUserId: ids.seat,
    peerId: peer,
    clientId: null,
    leadId: null,
    kind: 'question',
    topic: 'supervisor',
    question: QUESTION,
    anchorTgMessageId: anchorSeq,
    burstSeenAt: null,
    runId: null,
    dedupeKey: questionDedupeKey(QUESTION),
  });
  if (!opened.ok) throw new Error(`no case opened: ${opened.refusal}`);
  await db.update(agentCases).set({ askedAt: new Date(askedAt) }).where(eq(agentCases.id, opened.caseId));
  expect(await writeCaseCard(opened.caseId, { refusal: 'off', now: new Date(cardedAt) })).toBe(1);
  return opened.caseId;
}

type CaseCopy = { caseId?: string; text?: string; live?: boolean };

/** `userId`'s copies of the question card of `caseId`. */
async function caseCopies(userId: string, caseId: string): Promise<CaseCopy[]> {
  const rows = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'AgentCase')));
  return rows.map((r) => r.payload as CaseCopy).filter((p) => p.caseId === caseId);
}

async function climbedAt(caseId: string): Promise<string | null> {
  const [row] = await db.select({ at: agentCases.escalatedAt }).from(agentCases).where(eq(agentCases.id, caseId));
  return row?.at ? row.at.toISOString() : null;
}

async function remindedAt(draftId: string): Promise<string | null> {
  const [row] = await db.select({ at: agentDrafts.ownerRemindedAt }).from(agentDrafts).where(eq(agentDrafts.id, draftId));
  return row?.at ? row.at.toISOString() : null;
}

/** A Tuesday (2026-11-17): 05:00Z is 10:00 in Tashkent. */
const TUE_10 = '2026-11-17T05:00:00.000Z';

beforeAll(async () => {
  __forgetAgentToliq1aReady();
  process.env.AGENT_ESCALATE = 'on';
  configSnapshot = await readAgentConfig();
  designationSnapshot = await db.select().from(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  for (const key of SETTING_KEYS) settingSnapshot.set(key, await rawSetting(key));
  ids.seat = await minted('seat', 61);
  ids.boss = await minted('rahbar', 62);
  ids.deputy = await minted('orinbosar', 63);
  ids.other = await minted('boshqa', 64);
  const r = await db.query.roles.findFirst({ where: eq(roles.code, 'super_admin') });
  superRoleId = r!.id;
  await db.insert(userRoles).values({ userId: ids.boss, roleId: superRoleId });
  // The seat is the AI's own account and the one the agent runs on (`seatSpeaksFor`): the setting AND the holder.
  await db.update(agentConfig).set({ ownerUserId: ids.seat }).where(eq(agentConfig.id, 1));
});

beforeEach(async () => {
  __forgetAgentToliq1aReady();
  process.env.AGENT_ESCALATE = 'on';
  await putSetting(AGENT_SEAT_KEY, ids.seat);
  await putSetting('agent_escalate_minutes', 15);
  await putSetting('agent_work_hours', '09:00-19:00');
  await putSetting('agent_work_days', '1-6');
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  await db.insert(agentDesignations).values([
    { topic: 'supervisor', userId: ids.boss, rank: 1 },
    { topic: 'supervisor', userId: ids.deputy, rank: 2 },
  ]);
  // Each case's drafts are its own: an earlier case's draft still pending would be a candidate of a later sweep.
  await db
    .update(agentDrafts)
    .set({ status: 'expired' })
    .where(and(inArray(agentDrafts.managerUserId, [ids.seat, ids.other]), inArray(agentDrafts.status, ['pending', 'editing'])));
  // …and its questions: an earlier test's open question would be a candidate of a later case sweep.
  await db
    .update(agentCases)
    .set({ status: 'cancelled', closedAt: new Date() })
    .where(and(inArray(agentCases.managerUserId, [ids.seat, ids.other]), inArray(agentCases.status, ['open', 'answered'])));
  await db.delete(notifications).where(inArray(notifications.userId, [ids.seat, ids.boss, ids.deputy, ids.other]));
});

afterAll(async () => {
  if (escalateWas === undefined) delete process.env.AGENT_ESCALATE;
  else process.env.AGENT_ESCALATE = escalateWas;
  const fixture = [ids.seat, ids.boss, ids.deputy, ids.other].filter(Boolean);
  if (fixture.length > 0) {
    // No countdown of this file is left for another file's minute sweep to press, and no pending draft for its
    // 30-minute reminder to find.
    await db.delete(agentAutoVerdicts).where(inArray(agentAutoVerdicts.managerUserId, fixture));
    await db.delete(agentCases).where(inArray(agentCases.managerUserId, fixture));
    await db.delete(agentConversations).where(inArray(agentConversations.managerUserId, fixture));
    await db
      .update(agentDrafts)
      .set({ status: 'expired' })
      .where(and(inArray(agentDrafts.managerUserId, fixture), inArray(agentDrafts.status, ['pending', 'editing'])));
  }
  for (const key of SETTING_KEYS) await putSetting(key, settingSnapshot.get(key) ?? null);
  await db.delete(agentDesignations).where(eq(agentDesignations.topic, 'supervisor'));
  if (designationSnapshot.length > 0) await db.insert(agentDesignations).values(designationSnapshot);
  await __restoreAgentConfig(configSnapshot);
  if (fixture.length > 0) {
    await db.delete(notifications).where(inArray(notifications.userId, fixture));
    if (superRoleId) await db.delete(userRoles).where(and(eq(userRoles.roleId, superRoleId), inArray(userRoles.userId, fixture)));
    await db.update(users).set({ active: false }).where(inArray(users.id, fixture));
  }
  __forgetAgentToliq1aReady();
});

describe('a seat card climbs to the deputy after 15 working minutes', () => {
  it('premise: the seat speaks through a pair, the climb is on, fifteen minutes', async () => {
    expect(await escalatingSeat()).toEqual({ seat: ids.seat, deputy: ids.deputy });
    expect(await readAgentEscalateMinutes()).toBe(15);
  });

  it('once, after fifteen working minutes: the deputy gets the card with the line that says why, the boss keeps his', async () => {
    const id = await draftAt(ids.seat, nextPeer(), TUE_10);
    expect(await copies(ids.boss, [id])).toHaveLength(1);
    expect(await copies(ids.deputy, [id])).toHaveLength(0);

    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:14:00.000Z'))).toBe(0);
    expect(await remindedAt(id)).toBeNull();
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:16:00.000Z'))).toBe(1);
    expect(await remindedAt(id)).toBe('2026-11-17T05:16:00.000Z');

    const deputy = await copies(ids.deputy, [id]);
    expect(deputy).toHaveLength(1);
    expect(deputy[0]!.text).toContain(DEPUTY_LINE);
    expect(deputy[0]!.live).toBe(true);
    const boss = await copies(ids.boss, [id]);
    expect(boss).toHaveLength(1);
    expect(boss[0]!.text).not.toContain(DEPUTY_LINE);

    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:20:00.000Z'))).toBe(0);
    expect(await copies(ids.deputy, [id])).toHaveLength(1);
  });

  it('nothing climbs at night and the clock stops there: due at 18:45, a card climbs at 09:00; from 18:55, at 09:11', async () => {
    // 18:30 on Tuesday: its fifteen minutes are up at 18:45, but a sweep that first meets it at 19:30 must not send a
    // colleague a card at night (4 a) — it waits for the morning.
    const due = await draftAt(ids.seat, nextPeer(), '2026-11-17T13:30:00.000Z');
    // 18:55: five working minutes tonight, ten more tomorrow.
    const id = await draftAt(ids.seat, nextPeer(), '2026-11-17T13:55:00.000Z');
    for (const at of ['2026-11-17T14:00:00.000Z', '2026-11-17T14:30:00.000Z', '2026-11-18T03:59:00.000Z']) {
      expect(await escalateWaitingDrafts(new Date(at))).toBe(0);
    }
    expect(await remindedAt(due)).toBeNull();
    expect(await escalateWaitingDrafts(new Date('2026-11-18T04:00:00.000Z'))).toBe(1);
    expect(await remindedAt(due)).toBe('2026-11-18T04:00:00.000Z');
    expect(await escalateWaitingDrafts(new Date('2026-11-18T04:09:00.000Z'))).toBe(0);
    expect(await remindedAt(id)).toBeNull();
    expect(await escalateWaitingDrafts(new Date('2026-11-18T04:11:00.000Z'))).toBe(1);
    expect(await remindedAt(id)).toBe('2026-11-18T04:11:00.000Z');
  });

  it('Sunday is not a working day: a card due on Saturday waits for Monday 09:00; from 18:50 on Saturday, 09:06', async () => {
    const due = await draftAt(ids.seat, nextPeer(), '2026-11-21T12:40:00.000Z');
    const id = await draftAt(ids.seat, nextPeer(), '2026-11-21T13:50:00.000Z');
    for (const at of ['2026-11-22T07:00:00.000Z', '2026-11-22T13:00:00.000Z']) {
      expect(await escalateWaitingDrafts(new Date(at))).toBe(0);
    }
    expect(await escalateWaitingDrafts(new Date('2026-11-23T04:00:00.000Z'))).toBe(1);
    expect(await remindedAt(due)).toBe('2026-11-23T04:00:00.000Z');
    expect(await escalateWaitingDrafts(new Date('2026-11-23T04:04:00.000Z'))).toBe(0);
    expect(await escalateWaitingDrafts(new Date('2026-11-23T04:06:00.000Z'))).toBe(1);
    expect(await remindedAt(id)).toBe('2026-11-23T04:06:00.000Z');
  });

  it('a draft counting down its hold, being pressed or being edited does not climb; an overdue or stopped countdown does', async () => {
    const counting = await draftAt(ids.seat, nextPeer(), TUE_10);
    const pressing = await draftAt(ids.seat, nextPeer(), TUE_10);
    const overdue = await draftAt(ids.seat, nextPeer(), TUE_10);
    const stopped = await draftAt(ids.seat, nextPeer(), TUE_10);
    const editing = await draftAt(ids.seat, nextPeer(), TUE_10);
    const verdict = async (draftId: string, state: 'waiting' | 'pressing' | 'stopped', dueAt: string) => {
      const [d] = await db.select({ peerId: agentDrafts.peerId }).from(agentDrafts).where(eq(agentDrafts.id, draftId));
      await db.insert(agentAutoVerdicts).values({
        draftId,
        managerUserId: ids.seat,
        peerId: d!.peerId,
        eligible: true,
        state,
        dueAt: new Date(dueAt),
      });
    };
    await verdict(counting, 'waiting', '2026-11-17T05:20:00.000Z');
    await verdict(pressing, 'pressing', '2026-11-17T05:10:00.000Z');
    await verdict(overdue, 'waiting', '2026-11-17T05:10:00.000Z');
    await verdict(stopped, 'stopped', '2026-11-17T05:02:00.000Z');
    await db.update(agentDrafts).set({ status: 'editing' }).where(eq(agentDrafts.id, editing));

    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:16:00.000Z'))).toBe(2);
    expect(await remindedAt(counting)).toBeNull();
    expect(await remindedAt(pressing)).toBeNull();
    expect(await remindedAt(editing)).toBeNull();
    expect(await remindedAt(overdue)).toBe('2026-11-17T05:16:00.000Z');
    expect(await remindedAt(stopped)).toBe('2026-11-17T05:16:00.000Z');
    expect(await copies(ids.deputy, [counting, pressing, editing])).toHaveLength(0);
    expect(await copies(ids.deputy, [overdue, stopped])).toHaveLength(2);
  });

  it('a forgotten ✏️ climbs too: its half hour over, the same sweep gives the card back and asks the deputy', async () => {
    const id = await draftAt(ids.seat, nextPeer(), TUE_10);
    const mark = JSON.stringify({ editing: { by: ids.boss, until: '2026-11-17T05:32:00.000Z' } });
    await db
      .update(agentDrafts)
      .set({ status: 'editing', policy: sql`${agentDrafts.policy} || ${mark}::jsonb` })
      .where(eq(agentDrafts.id, id));
    const statusOf = async () => (await db.select({ status: agentDrafts.status }).from(agentDrafts).where(eq(agentDrafts.id, id)))[0]!.status;

    // 10:31 — a minute is left: the reply is the supervisor's, and nobody else is asked about it.
    await agentSweep(new Date('2026-11-17T05:31:00.000Z'));
    expect([await statusOf(), (await copies(ids.deputy, [id])).length]).toEqual(['editing', 0]);

    // 10:32 — no text came, and the fifteen working minutes were over long ago.
    await agentSweep(new Date('2026-11-17T05:32:00.000Z'));
    expect(await statusOf()).toBe('pending');
    const deputy = await copies(ids.deputy, [id]);
    expect(deputy).toHaveLength(1);
    expect(deputy[0]!.live).toBe(true);
    expect(deputy[0]!.text).toContain(DEPUTY_LINE);
  });

  it('only the seat climbs, and only through a pair: another account, or a pair with no deputy, waits as before', async () => {
    const others = await draftAt(ids.other, nextPeer(), TUE_10);
    const seats = await draftAt(ids.seat, nextPeer(), TUE_10);
    expect(await copies(ids.other, [others])).toHaveLength(1);
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:16:00.000Z'))).toBe(1);
    expect(await remindedAt(others)).toBeNull();
    expect(await remindedAt(seats)).not.toBeNull();

    await db.delete(agentDesignations).where(eq(agentDesignations.userId, ids.deputy));
    __forgetAgentToliq1aReady();
    expect(await escalatingSeat()).toBeNull();
    const alone = await draftAt(ids.seat, nextPeer(), TUE_10);
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:16:00.000Z'))).toBe(0);
    expect(await remindedAt(alone)).toBeNull();
    expect(await copies(ids.deputy, [alone])).toHaveLength(0);
  });

  it('the minutes are his setting: at thirty the card waits thirty working minutes', async () => {
    await putSetting('agent_escalate_minutes', 30);
    const id = await draftAt(ids.seat, nextPeer(), TUE_10);
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:16:00.000Z'))).toBe(0);
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:29:00.000Z'))).toBe(0);
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:31:00.000Z'))).toBe(1);
    expect(await remindedAt(id)).toBe('2026-11-17T05:31:00.000Z');
  });

  it('the first press wins: the deputy closes it, both copies stop offering buttons, the boss’s press finds it gone', async () => {
    const id = await draftAt(ids.seat, nextPeer(), TUE_10);
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:16:00.000Z'))).toBe(1);

    const pressed = await decideDraft({ id: ids.deputy, roles: [], permissions: new Set() }, id, 'reject', {}, { actorId: ids.deputy });
    expect(pressed).toMatchObject({ ok: true, status: 'rejected' });
    const [row] = await db.select({ status: agentDrafts.status, decidedBy: agentDrafts.decidedBy }).from(agentDrafts).where(eq(agentDrafts.id, id));
    expect(row).toEqual({ status: 'rejected', decidedBy: ids.deputy });

    const deputy = await copies(ids.deputy, [id]);
    const boss = await copies(ids.boss, [id]);
    expect(deputy).toHaveLength(1);
    expect(boss).toHaveLength(1);
    expect(deputy[0]!.live).toBe(false);
    expect(boss[0]!.live).toBe(false);
    expect(deputy[0]!.text).not.toContain(DEPUTY_LINE);

    const late = await decideDraft({ id: ids.boss, roles: ['super_admin'], permissions: new Set() }, id, 'reject', {}, { actorId: ids.boss });
    expect(late).toMatchObject({ ok: false, code: 'not_live' });
  });

  it('a newer reply in the same chat keeps the climb: both copies move to it, nothing climbs twice', async () => {
    const peer = nextPeer();
    const first = await draftAt(ids.seat, peer, TUE_10);
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:16:00.000Z'))).toBe(1);
    const second = await draftAt(ids.seat, peer, '2026-11-17T05:01:00.000Z', { body: 'Qaysi shahardan yuborasiz?' });

    const [old] = await db.select({ status: agentDrafts.status }).from(agentDrafts).where(eq(agentDrafts.id, first));
    expect(old!.status).toBe('superseded');
    expect(await remindedAt(second)).toBe('2026-11-17T05:16:00.000Z');

    const deputy = await copies(ids.deputy, [first, second]);
    expect(deputy).toHaveLength(1);
    expect(deputy[0]!.draftId).toBe(second);
    expect(deputy[0]!.text).toContain(DEPUTY_LINE);
    expect(deputy[0]!.text).toContain('Qaysi shahardan yuborasiz?');
    const boss = await copies(ids.boss, [first, second]);
    expect(boss).toHaveLength(1);
    expect(boss[0]!.draftId).toBe(second);

    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:40:00.000Z'))).toBe(0);
    expect(await copies(ids.deputy, [first, second])).toHaveLength(1);
  });

  // Every line the customer adds while nobody answers him is a new draft (one live draft per chat). Counted from each
  // draft's own writing, the minutes began again with every «Alo?», and the deputy heard of him the later the more he
  // asked: written at 10:00, 10:12 and 10:24, at 10:40 (review ENG-2).
  describe('the minutes are the customer’s: they began with the first card nobody answered', () => {
    const at = (hhmm: string) => new Date(`2026-11-17T${hhmm}:00.000Z`);
    const card = (peer: bigint, hhmm: string, opts: Parameters<typeof draftAt>[3] = {}) =>
      draftAt(ids.seat, peer, `2026-11-17T${hhmm}:00.000Z`, { needsOwner: true, ...opts });
    const verdict = async (draftId: string, peerId: bigint, state: 'waiting' | 'pressing') => {
      // «Counting down» is a fact of the real clock where a reply is written: due two minutes from now.
      const dueAt = new Date(Date.now() + 120_000);
      await db.insert(agentAutoVerdicts).values({ draftId, managerUserId: ids.seat, peerId, eligible: true, state, dueAt });
    };

    it('three lines, twelve minutes apart: the deputy is asked fifteen minutes after the FIRST, and once', async () => {
      const peer = nextPeer();
      const first = await card(peer, '05:00');
      const second = await card(peer, '05:12', { body: 'Tushunarli, aniqlashtiramiz.' });
      expect(await escalateWaitingDrafts(at('05:14'))).toBe(0);
      expect(await escalateWaitingDrafts(at('05:16'))).toBe(1);
      const deputy = await copies(ids.deputy, [first, second]);
      expect(deputy).toHaveLength(1);
      expect(deputy[0]).toMatchObject({ draftId: second, live: true });
      expect(deputy[0]!.text).toContain(DEPUTY_LINE);

      // …and his third line is the deputy's too, with nothing climbing twice.
      const third = await card(peer, '05:24', { body: 'Hozir javob beramiz.' });
      for (const later of ['05:24', '05:36', '05:40', '05:54']) expect(await escalateWaitingDrafts(at(later))).toBe(0);
      expect(await remindedAt(third)).toBe('2026-11-17T05:16:00.000Z');
      expect((await copies(ids.deputy, [first, second, third])).map((c) => c.draftId)).toEqual([third]);
    });

    it('a card somebody decided, or a reply that went, ends his wait: the next one has fifteen minutes of its own', async () => {
      const [refused, answered] = [nextPeer(), nextPeer()];
      const wrong = await card(refused, '05:00');
      const pressed = await decideDraft({ id: ids.boss, roles: ['super_admin'], permissions: new Set() }, wrong, 'reject', {}, { actorId: ids.boss });
      expect(pressed).toMatchObject({ ok: true, status: 'rejected' });
      const went = await card(answered, '05:00');
      await db.update(agentDrafts).set({ status: 'approved', decidedBy: ids.boss, decidedAt: at('05:10') }).where(eq(agentDrafts.id, went));

      const next = [await card(refused, '05:12'), await card(answered, '05:12')];
      for (const early of ['05:16', '05:26']) expect(await escalateWaitingDrafts(at(early)), early).toBe(0);
      expect(await escalateWaitingDrafts(at('05:28'))).toBe(2);
      for (const id of next) expect(await remindedAt(id)).toBe('2026-11-17T05:28:00.000Z');
    });

    it('a reply on its way by itself waited for nobody — but it does not hide the card that waited before it', async () => {
      for (const state of ['waiting', 'pressing'] as const) {
        const alone = nextPeer();
        await verdict(await draftAt(ids.seat, alone, TUE_10), alone, state);
        const asked = await card(alone, '05:12');
        // 10:00 a question to a person · 10:10 an ordinary reply counting down · 10:12 a question again.
        const between = nextPeer();
        await card(between, '05:00');
        await verdict(await draftAt(ids.seat, between, at('05:10').toISOString()), between, state);
        const again = await card(between, '05:12');

        expect(await escalateWaitingDrafts(at('05:14')), state).toBe(0);
        expect(await escalateWaitingDrafts(at('05:16')), state).toBe(1);
        expect([await remindedAt(again), await remindedAt(asked)], state).toEqual(['2026-11-17T05:16:00.000Z', null]);
        expect(await escalateWaitingDrafts(at('05:28')), state).toBe(1);
        expect(await remindedAt(asked), state).toBe('2026-11-17T05:28:00.000Z');
      }
    });

    it('a card written because a PERSON acted — his 💵, his answer relayed — counts from its own writing', async () => {
      const [priced, relayed] = [nextPeer(), nextPeer()];
      await card(priced, '05:00');
      const caseId = await caseCardedAt(relayed, TUE_10);
      await draftAt(ids.seat, relayed, TUE_10);
      await db
        .update(agentCases)
        .set({ status: 'answered', answeredAt: at('05:12'), answeredBy: ids.boss, answer: 'Olamiz.', answerMessageId: 77n })
        .where(eq(agentCases.id, caseId));

      const his = [
        await card(priced, '05:12', { supersedeStale: 'owner_price' }),
        await card(relayed, '05:12', { relayCase: { caseId, answerMessageId: 77n } }),
      ];
      expect(await escalateWaitingDrafts(at('05:16'))).toBe(0);
      expect(await escalateWaitingDrafts(at('05:28'))).toBe(2);
      for (const id of his) expect(await remindedAt(id)).toBe('2026-11-17T05:28:00.000Z');
    });
  });

  it('two sweeps at once queue one copy — the claim is re-read under the row lock, not the read before it (#599)', async () => {
    const id = await draftAt(ids.seat, nextPeer(), TUE_10);
    const at = new Date('2026-11-17T05:16:00.000Z');
    // Deterministic, not a race left to the scheduler (the debt-control precedent): a second connection holds the
    // draft's row, so BOTH sweeps read it unclaimed and BOTH claims queue behind the lock; released, the second
    // re-reads what the first committed. Two unsynchronised sweeps rarely overlap, and a test that only sometimes
    // overlaps proves nothing (#166).
    const helper = postgres(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/gsr_dev', {
      max: 1,
      onnotice: () => {},
    });
    const held = await helper.reserve();
    let sweeps: Promise<[number, number]>;
    try {
      await held`BEGIN`;
      await held`SELECT id FROM agent_drafts WHERE id = ${id} FOR UPDATE`;
      sweeps = Promise.all([escalateWaitingDrafts(at), escalateWaitingDrafts(at)]);
      let waiting = 0;
      // Observed through the POOL: pg_stat_activity freezes inside an open transaction.
      for (let i = 0; i < 250 && waiting < 2; i += 1) {
        const rows = await db.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'
             AND query ILIKE '%agent_drafts%' AND pid <> pg_backend_pid()`);
        waiting = Number(rows[0]?.n ?? 0);
        if (waiting < 2) await new Promise((r) => setTimeout(r, 20));
      }
      expect(waiting, 'both sweeps must be queued on the claim').toBe(2);
      await held`COMMIT`;
    } finally {
      held.release();
      await helper.end();
    }
    const [a, b] = await sweeps!;
    expect(a + b).toBe(1);
    expect(await copies(ids.deputy, [id])).toHaveLength(1);
  });

  it('law 4: the deputy reads the card in his own rights — a price he may not see is masked, the boss sees it', async () => {
    const id = await draftAt(ids.seat, nextPeer(), TUE_10, { body: 'Kub uchun narx 350 $ bo‘ladi.' });
    expect(await escalateWaitingDrafts(new Date('2026-11-17T05:16:00.000Z'))).toBe(1);
    const [boss] = await copies(ids.boss, [id]);
    const [deputy] = await copies(ids.deputy, [id]);
    expect(boss!.text).toMatch(/350 \$/u);
    expect(deputy!.text).toContain(MASKED_PRICE);
    expect(deputy!.text).not.toMatch(/350/u);
  });
});

describe('a seat’s QUESTION card climbs the same way (stage 1b P2), its clock started by the card', () => {
  it('once, fifteen working minutes after the CARD — never the question: the deputy’s copy says why and what the customer was told', async () => {
    // Asked at 09:40, carded at 10:00: at 10:14 the question is half an hour old and the card fourteen minutes.
    const id = await caseCardedAt(nextPeer(), TUE_10, '2026-11-17T04:40:00.000Z');
    // The first copy says what the wait leads to (review OWN-12), and the redraw after the climb that it has.
    expect((await caseCopies(ids.boss, id)).map((c) => c.text)).toEqual([expect.stringContaining('ish vaqtida 15 daqiqadan keyin o‘rinbosarga ham boradi')]);
    expect(await caseCopies(ids.deputy, id)).toHaveLength(0);

    expect(await escalateWaitingCases(new Date('2026-11-17T05:14:00.000Z'))).toBe(0);
    expect(await climbedAt(id)).toBeNull();
    expect(await escalateWaitingCases(new Date('2026-11-17T05:16:00.000Z'))).toBe(1);
    expect(await climbedAt(id)).toBe('2026-11-17T05:16:00.000Z');

    // Off the case itself (`told_refusal`) — never off the first copy: the deputy's is drawn from the same fact.
    const told = caseToldLine({ ok: false, refusal: 'off' })!;
    const deputy = await caseCopies(ids.deputy, id);
    expect(deputy).toHaveLength(1);
    expect(deputy[0]!.text).toContain(DEPUTY_LINE);
    expect(deputy[0]!.text).toContain(told);
    expect(deputy[0]!.text).toContain(QUESTION);
    expect(deputy[0]!.live).toBe(true);
    const boss = await caseCopies(ids.boss, id);
    expect(boss).toHaveLength(1);
    expect(boss[0]!.text).not.toContain(DEPUTY_LINE);
    expect(boss[0]!.text).toContain(told);
    expect(boss[0]!.text).toContain('ℹ️ O‘rinbosarga ham yuborildi.');

    expect(await escalateWaitingCases(new Date('2026-11-17T05:40:00.000Z'))).toBe(0);
    expect(await caseCopies(ids.deputy, id)).toHaveLength(1);
  });

  it('the clock stops at night: a card from 18:55 climbs at 09:11 the next morning, not before', async () => {
    const id = await caseCardedAt(nextPeer(), '2026-11-17T13:55:00.000Z');
    for (const at of ['2026-11-17T14:30:00.000Z', '2026-11-17T20:00:00.000Z', '2026-11-18T04:09:00.000Z']) {
      expect(await escalateWaitingCases(new Date(at))).toBe(0);
    }
    expect(await climbedAt(id)).toBeNull();
    expect(await escalateWaitingCases(new Date('2026-11-18T04:11:00.000Z'))).toBe(1);
    expect(await climbedAt(id)).toBe('2026-11-18T04:11:00.000Z');
  });

  it('two sweeps at once queue one copy (the claim, `escalated_at`)', async () => {
    const id = await caseCardedAt(nextPeer(), TUE_10);
    const at = new Date('2026-11-17T05:16:00.000Z');
    const [a, b] = await Promise.all([escalateWaitingCases(at), escalateWaitingCases(at)]);
    expect(a + b).toBe(1);
    expect(await caseCopies(ids.deputy, id)).toHaveLength(1);
  });

  it('the first 🙋 wins: the deputy takes the chat, both copies say so and stop offering buttons, the boss’s press finds it gone', async () => {
    const id = await caseCardedAt(nextPeer(), TUE_10);
    expect(await escalateWaitingCases(new Date('2026-11-17T05:16:00.000Z'))).toBe(1);

    const took = await takeCaseChat({ id: ids.deputy, roles: [], permissions: new Set() }, id, { actorId: ids.deputy });
    expect(took).toMatchObject({ ok: true, status: 'closed' });
    const [row] = await db.select({ status: agentCases.status }).from(agentCases).where(eq(agentCases.id, id));
    expect(row!.status).toBe('closed');
    for (const who of [ids.boss, ids.deputy]) {
      const copy = await caseCopies(who, id);
      expect(copy).toHaveLength(1);
      expect(copy[0]!.text).toContain(CASE_STATUS_LINES.closed);
      expect(copy[0]!.text).not.toContain(DEPUTY_LINE);
      expect(copy[0]!.live).toBe(false);
    }

    const late = await takeCaseChat({ id: ids.boss, roles: ['super_admin'], permissions: new Set() }, id, { actorId: ids.boss });
    expect(late).toMatchObject({ ok: false, code: 'not_live', detail: 'closed' });
    // A person outside the pair is refused before anything is read about the chat.
    const stranger = await takeCaseChat({ id: ids.other, roles: [], permissions: new Set() }, id, { actorId: ids.other });
    expect(stranger).toMatchObject({ ok: false, code: 'not_account_holder' });
  });
});

describe('the 30-minute reminder and the climb split the seat between them', () => {
  // A literal Tuesday noon in 2001: no draft of any other file is that old, so the reminder's UPDATE meets only ours.
  const NOON = new Date('2001-01-02T07:00:00.000Z');

  it('while the climb runs, the reminder leaves the seat to it; the climb then takes the card', async () => {
    const peer = nextPeer();
    const id = await draftAt(ids.seat, peer, '2001-01-02T06:00:00.000Z', { needsOwner: true });
    await remindOwnerQuestions(NOON);
    expect(await remindedAt(id)).toBeNull();
    const notices = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, ids.boss), eq(notifications.type, 'AgentNotice')));
    expect(notices).toHaveLength(0);
    expect(await escalateWaitingDrafts(NOON)).toBe(1);
    expect(await copies(ids.deputy, [id])).toHaveLength(1);
  });

  it('with the climb switched off, the reminder covers the seat as before', async () => {
    process.env.AGENT_ESCALATE = 'off';
    const peer = nextPeer();
    const id = await draftAt(ids.seat, peer, '2001-01-02T06:00:00.000Z', { needsOwner: true });
    expect(await escalatingSeat()).toBeNull();
    expect(await escalateWaitingDrafts(NOON)).toBe(0);
    await remindOwnerQuestions(NOON);
    expect(await remindedAt(id)).not.toBeNull();
    const notices = await db
      .select({ payload: notifications.payload })
      .from(notifications)
      .where(and(eq(notifications.userId, ids.boss), eq(notifications.type, 'AgentNotice')));
    expect(notices.map((n) => (n.payload as CardPayload).peerId)).toContain(String(peer));
    expect(await copies(ids.deputy, [id])).toHaveLength(0);
  });

  it('every test server runs with the climb off (#183): vitest and the Playwright server both say so', () => {
    for (const file of ['vitest.config.ts', 'playwright.config.ts']) {
      expect(readFileSync(file, 'utf8')).toMatch(/env: \{[^}]*AGENT_ESCALATE: 'off'/u);
    }
  });
});
