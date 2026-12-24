import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

/**
 * A sent part queues the reply's after-sent job; pg-boss must not start inside the test process — the job's NAME and
 * DATA are what this file asserts, so the queue is caught here.
 */
const queuedJobs = vi.hoisted(() => [] as { name: string; data: unknown }[]);
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async (name: string, data: unknown) => {
    queuedJobs.push({ name, data });
  }),
}));

import { db, pgClient, type Db, type Tx } from '@/modules/platform/db/client';
import {
  agentConversations,
  agentDrafts,
  agentOutbox,
  clients,
  notifications,
  tgAccountFloods,
  tgAccountGuard,
  tgAccounts,
  tgChatRules,
  tgMessages,
  tgOutbox,
  users,
} from '@/modules/platform/db/schema';
import {
  agentRowById,
  applyAgentOutcome,
  badgesToRestore,
  claimAgentSend,
  dueAgentRow,
  recoverAgentInFlight,
  sendFactsFor,
} from '@/modules/wms/agent/outbox-store';
import {
  cancelDraftRows,
  insertFileRow,
  insertTurnRows,
  outboxPartColumns,
  outboxTurnRowFor,
  outboxTurnRowsFor,
  outboxTurnsFor,
  partNoSql,
  partsNet,
  releaseNextPart,
  turnPartSentSql,
  turnReachedSql,
  turnStatusSql,
  turnTextSql,
} from '@/modules/wms/agent/outbox-parts';
import { PART_JOIN, turnSend, type PartKind, type TurnPart } from '@/modules/wms/agent/turn';
import type { AgentOutboxRow, StepOutcome } from '@/modules/wms/agent/send-step';
import { CANCELLED_BY_HOLDER, cancelAgentReply, cancellable, waitingAgentReplies } from '@/modules/wms/agent/web-thread';
import { deliveryOf } from '@/modules/wms/agent/web-page';
import { JOB_AGENT_AFTER_SENT } from '@/modules/wms/agent/queues';
import type { AlarmAccount } from '@/modules/wms/crm/account-alarm';

/**
 * A reply in PARTS (stage 1b P1, migration 0159) against a real database: the approval writes one outbox row per
 * part, part 1 `agent` and the rest `parked`; the pump takes `agent` rows only, so a part goes only after the one
 * before it was SENT (`releaseNextPart`, inside the write that marks it sent); a part that ends unsent ends its turn
 * (`cancelLaterParts`); the sweep's net (`partsNet`) repairs what a listener built before parts leaves behind; and
 * every reader reads the turn as ONE reply (`turnSend` in TypeScript, `turnStatusSql` & co. in SQL) — the two must
 * agree on every sequence of statuses a turn can hold, and the combinatorial test below walks all of them.
 *
 * Every chat here is a fresh peer of a fresh manager made by this file, and every manager its own pump queue
 * (`dueAgentRow` asks per manager), so nothing here reads another file's rows. `partsNet` is the one GLOBAL writer:
 * it runs only inside a transaction this file rolls back, and the one row a test needs it to move is written back by
 * hand from what it wrote (`netReleased`).
 */

const STAMP = Date.now();
const BASE = BigInt(STAMP) * 1000n;
let seq = 0n;
/** A peer id, a Telegram message id, a random_id — each fresh, never colliding with another file's. */
const next = () => BASE + ++seq;

const madeUsers: string[] = [];
const madeAccounts: string[] = [];
let clientId: string;

type OutboxStatus = 'agent' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'unknown' | 'expired' | 'parked';
type Step = 'verify' | 'read' | 'typing' | 'send';

interface Turn {
  draftId: string;
  peer: bigint;
  anchor: bigint;
  /** The turn's rows in part order. */
  ids: string[];
}

/** Rolls the transaction back after the body has read what it needs. */
class Rollback extends Error {}

async function inRolledBack<T>(body: (tx: Tx) => Promise<T>): Promise<T> {
  const box: { done: boolean; value?: T } = { done: false };
  await db
    .transaction(async (tx) => {
      box.value = await body(tx);
      box.done = true;
      throw new Rollback();
    })
    .catch((err: unknown) => {
      if (!(err instanceof Rollback)) throw err;
    });
  if (!box.done) throw new Error('the rolled-back body did not finish');
  return box.value as T;
}

async function makeManager(tag: string): Promise<{ userId: string; account: AlarmAccount }> {
  const n = madeUsers.length;
  const [user] = await db
    .insert(users)
    .values({ phone: `+99886${String(STAMP + n).slice(-7)}`, fullName: `Agent parts ${tag} ${STAMP}`, passwordHash: 'x' })
    .returning({ id: users.id, name: users.fullName });
  madeUsers.push(user!.id);
  const [acc] = await db
    .insert(tgAccounts)
    .values({
      managerUserId: user!.id,
      tgPhone: `+99887${String(STAMP + n).slice(-7)}`,
      sessionEnc: 'v1.x.y.z',
      status: 'active',
      lastSeenAt: new Date(),
    })
    .returning({ id: tgAccounts.id });
  madeAccounts.push(acc!.id);
  return { userId: user!.id, account: { id: acc!.id, managerUserId: user!.id, managerName: user!.name } };
}

/** The customer's line a turn answers — stored, as the approval's anchor always is. */
async function inbound(manager: string, peer: bigint, id: bigint, sentAt = new Date()): Promise<void> {
  await db.insert(tgMessages).values({
    clientId,
    leadId: null,
    managerUserId: manager,
    peerId: peer,
    tgMessageId: id,
    direction: 'in',
    body: 'Salom, yukim qayerda?',
    hasMedia: false,
    sentAt,
  });
}

async function draftFor(manager: string, peer: bigint, anchor: bigint, kind = 'reply'): Promise<string> {
  const [d] = await db
    .insert(agentDrafts)
    .values({ managerUserId: manager, peerId: peer, anchorTgMessageId: anchor, clientId, leadId: null, status: 'approved', kind })
    .returning({ id: agentDrafts.id });
  return d!.id;
}

/** An approved turn written by the approval's own writer (`insertTurnRows`). */
async function turn(input: {
  manager: string;
  parts: readonly TurnPart[];
  peer?: bigint;
  nextStepAt?: Date;
}): Promise<Turn> {
  const peer = input.peer ?? next();
  const anchor = next();
  await inbound(input.manager, peer, anchor);
  const draftId = await draftFor(input.manager, peer, anchor);
  const now = new Date();
  const ids = await db.transaction((tx) =>
    insertTurnRows(
      tx,
      {
        draftId,
        managerUserId: input.manager,
        peerId: peer,
        clientId,
        leadId: null,
        answersTgMessageId: anchor,
        queuedBy: input.manager,
        queuedAt: now,
        nextStepAt: input.nextStepAt ?? new Date(now.getTime() - 1000),
        releaseAt: null,
      },
      input.parts,
      next,
    ),
  );
  return { draftId, peer, anchor, ids };
}

interface RawPart {
  status: OutboxStatus;
  step?: Step;
  kind?: PartKind;
  body?: string;
  tg?: bigint | null;
  sentAt?: Date;
  readDone?: boolean;
  typingCount?: number;
  nextStepAt?: Date;
  stepClaimedAt?: Date | null;
  releaseAt?: Date | null;
}

/**
 * A turn in a state the pump reaches only over time (a part sent, one sending, one failed…), written row by row in
 * raw SQL — the three part columns are SQL-only (0159).
 */
async function rawTurn(input: {
  manager: string;
  parts: readonly RawPart[];
  peer?: bigint;
  anchor?: bigint;
  kind?: string;
  storeAnchor?: boolean;
}): Promise<Turn> {
  const peer = input.peer ?? next();
  const anchor = input.anchor ?? next();
  if (input.storeAnchor !== false) await inbound(input.manager, peer, anchor);
  const draftId = await draftFor(input.manager, peer, anchor, input.kind);
  const now = new Date();
  const ids: string[] = [];
  for (const [i, part] of input.parts.entries()) {
    const id = randomUUID();
    const sentAt = part.status === 'sent' ? (part.sentAt ?? now) : null;
    const due = part.nextStepAt ?? new Date(now.getTime() - 1000);
    await db.execute(sql`
      INSERT INTO agent_outbox
        (id, draft_id, manager_user_id, peer_id, client_id, body, random_id, answers_tg_message_id,
         status, step, next_step_at, queued_by, queued_at, release_at, part_no, part_kind,
         sent_at, tg_message_id, read_done, typing_count, step_claimed_at)
      VALUES
        (${id}::uuid, ${draftId}::uuid, ${input.manager}::uuid, ${String(peer)}::bigint, ${clientId}::uuid,
         ${part.body ?? `Qism ${i + 1}`}, ${String(next())}::bigint, ${String(anchor)}::bigint,
         ${part.status}, ${part.step ?? 'verify'}, ${due.toISOString()}::timestamptz,
         ${input.manager}::uuid, ${now.toISOString()}::timestamptz,
         ${part.releaseAt ? part.releaseAt.toISOString() : null}::timestamptz, ${i + 1}, ${part.kind ?? 'prose'},
         ${sentAt ? sentAt.toISOString() : null}::timestamptz, ${part.tg != null ? String(part.tg) : null}::bigint,
         ${part.readDone ?? false}, ${part.typingCount ?? 0},
         ${part.stepClaimedAt ? part.stepClaimedAt.toISOString() : null}::timestamptz)`);
    ids.push(id);
  }
  return { draftId, peer, anchor, ids };
}

/** The turn's rows in part order, with the block reference the SQL-only column holds. */
async function partRows(draftId: string, handle: Db | Tx = db) {
  return handle
    .select({ ...outboxPartColumns, blockRef: sql<unknown>`to_jsonb(${agentOutbox}) -> 'block_ref'` })
    .from(agentOutbox)
    .where(eq(agentOutbox.draftId, draftId))
    .orderBy(partNoSql());
}

async function rowOf(id: string): Promise<AgentOutboxRow> {
  const row = await agentRowById(id);
  if (!row) throw new Error(`no outbox row ${id}`);
  return row;
}

/** The thread's copies of what went to this chat — the echo `recordSent` writes. */
async function echoes(manager: string, peer: bigint): Promise<string[]> {
  const rows = await db
    .select({ body: tgMessages.body })
    .from(tgMessages)
    .where(and(eq(tgMessages.managerUserId, manager), eq(tgMessages.peerId, peer), eq(tgMessages.direction, 'out')))
    .orderBy(tgMessages.tgMessageId);
  return rows.map((r) => r.body ?? '');
}

/**
 * What the sweep's net writes to ONE row, written for real: the net runs inside a rolled-back transaction (it moves
 * every parked row in the database), and its result for this row alone is put back by hand.
 */
async function netReleased(rowId: string, now: Date): Promise<void> {
  const after = await inRolledBack(async (tx) => {
    await partsNet(now, tx);
    const [r] = await tx
      .select({
        status: agentOutbox.status,
        step: agentOutbox.step,
        readDone: agentOutbox.readDone,
        typingCount: agentOutbox.typingCount,
        nextStepAt: agentOutbox.nextStepAt,
        stepClaimedAt: agentOutbox.stepClaimedAt,
        releaseAt: agentOutbox.releaseAt,
        lastError: agentOutbox.lastError,
      })
      .from(agentOutbox)
      .where(eq(agentOutbox.id, rowId));
    return r!;
  });
  await db.update(agentOutbox).set(after).where(eq(agentOutbox.id, rowId));
}

const ctx = (accountId: string) => ({ accountId, caughtUp: () => true, random: () => 0 });

beforeAll(async () => {
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `XP${String(STAMP).slice(-8)}`, name: `Agent parts ${STAMP}`, phones: ['+998901112244'] })
    .returning({ id: clients.id });
  clientId = c!.id;
});

afterAll(async () => {
  if (madeUsers.length) {
    await db.delete(notifications).where(inArray(notifications.userId, madeUsers));
    await db.delete(agentOutbox).where(inArray(agentOutbox.managerUserId, madeUsers));
    await db.delete(tgOutbox).where(inArray(tgOutbox.managerUserId, madeUsers));
    await db.delete(agentDrafts).where(inArray(agentDrafts.managerUserId, madeUsers));
    await db.delete(agentConversations).where(inArray(agentConversations.managerUserId, madeUsers));
    await db.delete(tgChatRules).where(inArray(tgChatRules.managerUserId, madeUsers));
    await db.delete(tgMessages).where(inArray(tgMessages.managerUserId, madeUsers));
  }
  if (madeAccounts.length) {
    await db.delete(tgAccountFloods).where(inArray(tgAccountFloods.accountId, madeAccounts));
    await db.delete(tgAccountGuard).where(inArray(tgAccountGuard.accountId, madeAccounts));
    await db.delete(tgAccounts).where(inArray(tgAccounts.id, madeAccounts));
  }
  await db.delete(clients).where(eq(clients.id, clientId));
  for (const id of madeUsers) {
    // The holder's ✖ writes an audit row naming the person, and audit_log refuses a delete: that one stays, deactivated.
    await db
      .delete(users)
      .where(eq(users.id, id))
      .catch(() => db.update(users).set({ active: false }).where(eq(users.id, id)));
  }
  await pgClient.end();
});

describe('the approval writes one row per part', () => {
  it('numbers the parts from 1 with no hole, part 1 waiting and the rest parked, a block with its reference', async () => {
    const { userId } = await makeManager('insert');
    const ref = { factId: 'f1', md5: 'a'.repeat(32) };
    const t = await turn({
      manager: userId,
      parts: [
        { kind: 'prose', body: '  Birinchi  ' },
        { kind: 'prose', body: '   ' },
        { kind: 'holding', body: 'Bir daqiqa, tekshirib ko‘ryapman.' },
        { kind: 'block', body: 'Ombor manzili: Yiwu.', blockRef: ref },
        { kind: 'prose', body: 'Yana savol bo‘lsa yozing.', blockRef: { factId: 'f2', md5: 'b'.repeat(32) } },
        { kind: 'audio' as string as PartKind, body: 'Fayl' },
      ],
    });
    const rows = await partRows(t.draftId);
    expect(rows.map((r) => r.id)).toEqual(t.ids);
    expect(rows.map((r) => r.partNo)).toEqual([1, 2, 3, 4, 5]);
    expect(rows.map((r) => r.partKind)).toEqual(['prose', 'holding', 'block', 'prose', 'prose']);
    expect(rows.map((r) => r.body)).toEqual([
      'Birinchi',
      'Bir daqiqa, tekshirib ko‘ryapman.',
      'Ombor manzili: Yiwu.',
      'Yana savol bo‘lsa yozing.',
      'Fayl',
    ]);
    expect(rows.map((r) => r.status)).toEqual(['agent', 'parked', 'parked', 'parked', 'parked']);
    expect(rows.every((r) => r.step === 'verify')).toBe(true);
    // Only a BLOCK carries its reference — the prose part's stray one is not written.
    expect(rows.map((r) => r.blockRef)).toEqual([null, null, ref, null, null]);
    expect(new Set(rows.map((r) => String(r.randomId))).size).toBe(5);
    expect(new Set(rows.map((r) => r.nextStepAt.getTime())).size).toBe(1);
  });

  it('writes nothing for a turn whose every part is blank', async () => {
    const { userId } = await makeManager('blank');
    const t = await turn({ manager: userId, parts: [{ kind: 'prose', body: '  ' }, { kind: 'holding', body: '\n' }] });
    expect(t.ids).toEqual([]);
    expect(await partRows(t.draftId)).toEqual([]);
  });
});

describe('a parked part is invisible to the pump', () => {
  it('is never due and never claimed, however old its clock', async () => {
    const { userId } = await makeManager('parked');
    const t = await rawTurn({
      manager: userId,
      parts: [{ status: 'cancelled' }, { status: 'parked', nextStepAt: new Date(Date.now() - 3_600_000) }],
    });
    expect(await dueAgentRow(userId, new Date())).toBeNull();
    expect(await claimAgentSend(t.ids[1]!)).toBe(false);
    expect((await partRows(t.draftId))[1]!.status).toBe('parked');
  });
});

describe('the send chain', () => {
  it('releases each part read, at typing, a second or two after the one before it went — and holds the queue meanwhile', async () => {
    queuedJobs.length = 0;
    const { userId, account } = await makeManager('chain');
    const t0 = new Date();
    const at = (ms: number) => new Date(t0.getTime() + ms);
    const T = await turn({
      manager: userId,
      parts: [
        { kind: 'prose', body: 'Yukingiz Yiwu omborida.' },
        { kind: 'prose', body: 'Ertaga mashinaga yuklanadi.' },
        { kind: 'prose', body: 'Yana savolingiz bo‘lsa yozing.' },
      ],
      nextStepAt: at(-2000),
    });
    const O = await turn({ manager: userId, parts: [{ kind: 'prose', body: 'Boshqa mijozga javob.' }], nextStepAt: at(-1000) });
    const [T1, T2, T3] = T.ids as [string, string, string];

    expect((await dueAgentRow(userId, t0))?.id).toBe(T1);
    expect(await claimAgentSend(T1)).toBe(true);
    const tg1 = next();
    const report = await applyAgentOutcome(await rowOf(T1), { kind: 'sent', tgMessageId: tg1 }, account, t0);
    expect(report).toEqual({ final: true, markUnread: false, sessionDead: null });

    let rows = await partRows(T.draftId);
    expect(rows[0]).toMatchObject({ status: 'sent', tgMessageId: tg1 });
    expect(rows[0]!.sentAt?.getTime()).toBe(t0.getTime());
    expect(rows[1]).toMatchObject({ status: 'agent', step: 'typing', readDone: true, typingCount: 0 });
    const gap = rows[1]!.nextStepAt.getTime() - t0.getTime();
    expect(gap).toBeGreaterThanOrEqual(1000);
    expect(gap).toBeLessThanOrEqual(2000);
    expect(rows[1]!.stepClaimedAt?.getTime()).toBe(t0.getTime());
    expect(rows[1]!.releaseAt?.getTime()).toBe(t0.getTime());
    expect(rows[2]!.status).toBe('parked');
    expect(await echoes(userId, T.peer)).toEqual(['Yukingiz Yiwu omborida.']);
    expect(queuedJobs).toContainEqual({ name: JOB_AGENT_AFTER_SENT, data: { outboxId: T1 } });

    // A replay of the same outcome a minute later moves nothing and writes no second copy.
    const t2Due = rows[1]!.nextStepAt;
    await applyAgentOutcome(await rowOf(T1), { kind: 'sent', tgMessageId: tg1 }, account, at(60_000));
    rows = await partRows(T.draftId);
    expect(rows[0]!.sentAt?.getTime()).toBe(t0.getTime());
    expect(rows[1]!.nextStepAt.getTime()).toBe(t2Due.getTime());
    expect(rows[2]!.status).toBe('parked');
    expect(await echoes(userId, T.peer)).toHaveLength(1);

    // Part 2 is in flight and not yet due: the account's next reply waits behind it.
    expect(await dueAgentRow(userId, t0)).toBeNull();
    const due2 = new Date(t2Due.getTime() + 1);
    expect((await dueAgentRow(userId, due2))?.id).toBe(T2);
    expect(await claimAgentSend(T2)).toBe(true);
    await applyAgentOutcome(await rowOf(T2), { kind: 'sent', tgMessageId: next() }, account, due2);
    rows = await partRows(T.draftId);
    expect(rows[2]).toMatchObject({ status: 'agent', step: 'typing', readDone: true });
    const due3 = new Date(rows[2]!.nextStepAt.getTime() + 1);
    expect((await dueAgentRow(userId, due3))?.id).toBe(T3);
    expect(await claimAgentSend(T3)).toBe(true);
    await applyAgentOutcome(await rowOf(T3), { kind: 'sent', tgMessageId: next() }, account, due3);

    const turnRow = await outboxTurnRowFor(T.draftId);
    expect(turnRow).toMatchObject({ status: 'sent', partsSent: 3, partsOf: 3, partNo: 3 });
    expect(await echoes(userId, T.peer)).toEqual([
      'Yukingiz Yiwu omborida.',
      'Ertaga mashinaga yuklanadi.',
      'Yana savolingiz bo‘lsa yozing.',
    ]);
    // The turn is over: the next reply of the account is due.
    expect((await dueAgentRow(userId, new Date(due3.getTime() + 1)))?.id).toBe(O.ids[0]);
  });

  it('releases only the very next part, and only behind a part that went and in front of one still parked', async () => {
    const { userId } = await makeManager('cas');
    const status = async (t: Turn) => (await partRows(t.draftId)).map((r) => r.status);
    // The part did not go — its «sent» write matched nothing (an older listener left it «unknown»): nothing follows.
    const u = await rawTurn({ manager: userId, parts: [{ status: 'unknown' }, { status: 'parked' }] });
    expect(await releaseNextPart(db, u.ids[0]!, new Date(), 0)).toBeNull();
    expect(await status(u)).toEqual(['unknown', 'parked']);
    // A door stopped the part behind it while part 1 was on its way: the send releases nothing.
    const c = await rawTurn({ manager: userId, parts: [{ status: 'sent' }, { status: 'cancelled' }] });
    expect(await releaseNextPart(db, c.ids[0]!, new Date(), 0)).toBeNull();
    expect(await status(c)).toEqual(['sent', 'cancelled']);
    // Part 1's send is not part 2's: part 3 waits for the part in front of it.
    const n = await rawTurn({ manager: userId, parts: [{ status: 'sent' }, { status: 'sent' }, { status: 'parked' }] });
    expect(await releaseNextPart(db, n.ids[0]!, new Date(), 0)).toBeNull();
    expect(await status(n)).toEqual(['sent', 'sent', 'parked']);
    expect(await releaseNextPart(db, n.ids[1]!, new Date(), 0)).toBe(n.ids[2]);
  });
});

describe('a part that ends unsent ends its turn', () => {
  let manager: string;
  let account: AlarmAccount;
  beforeAll(async () => {
    const made = await makeManager('ends');
    manager = made.userId;
    account = made.account;
  });

  const statuses = async (t: Turn) => (await partRows(t.draftId)).map((r) => `${r.status}:${r.lastError ?? ''}`);

  it('a cancel of part 1 cancels every part behind it', async () => {
    const t = await rawTurn({ manager, parts: [{ status: 'agent' }, { status: 'parked' }, { status: 'parked' }] });
    const outcome: StepOutcome = { kind: 'cancel', reason: 'anchor_superseded', markUnread: false };
    expect(await applyAgentOutcome(await rowOf(t.ids[0]!), outcome, account)).toEqual({
      final: true,
      markUnread: false,
      sessionDead: null,
    });
    expect(await statuses(t)).toEqual(['cancelled:anchor_superseded', 'cancelled:part_cancelled', 'cancelled:part_cancelled']);
  });

  it('a failure of the part being sent cancels the rest, and gives the badge back', async () => {
    const t = await rawTurn({ manager, parts: [{ status: 'sending' }, { status: 'parked' }, { status: 'parked' }] });
    const outcome: StepOutcome = {
      kind: 'failed',
      reason: 'MESSAGE_TOO_LONG',
      error: { kind: 'message_final', code: 'MESSAGE_TOO_LONG' },
      markUnread: true,
    };
    expect(await applyAgentOutcome(await rowOf(t.ids[0]!), outcome, account)).toEqual({
      final: true,
      markUnread: true,
      sessionDead: null,
    });
    expect(await statuses(t)).toEqual(['failed:MESSAGE_TOO_LONG', 'cancelled:part_cancelled', 'cancelled:part_cancelled']);
  });

  it('a failure of part 2 cancels part 3 and leaves the sent part 1 alone', async () => {
    const t = await rawTurn({ manager, parts: [{ status: 'sent' }, { status: 'sending' }, { status: 'parked' }] });
    const outcome: StepOutcome = {
      kind: 'failed',
      reason: 'MESSAGE_EMPTY',
      error: { kind: 'message_final', code: 'MESSAGE_EMPTY' },
      markUnread: false,
    };
    await applyAgentOutcome(await rowOf(t.ids[1]!), outcome, account);
    expect(await statuses(t)).toEqual(['sent:', 'failed:MESSAGE_EMPTY', 'cancelled:part_cancelled']);
  });

  it('an unknown answer ends the turn: nothing follows a message nobody knows arrived', async () => {
    const t = await rawTurn({ manager, parts: [{ status: 'sending' }, { status: 'parked' }] });
    await applyAgentOutcome(await rowOf(t.ids[0]!), { kind: 'unknown', reason: 'timeout' }, account);
    expect(await statuses(t)).toEqual(['unknown:timeout', 'cancelled:part_cancelled']);
  });

  it('an outcome that moved nothing stops nothing — a part another process is sending keeps the ones behind it', async () => {
    const t = await rawTurn({ manager, parts: [{ status: 'sent' }, { status: 'sending' }, { status: 'parked' }] });
    await applyAgentOutcome(await rowOf(t.ids[1]!), { kind: 'cancel', reason: 'claim_lost', markUnread: false }, account);
    expect(await statuses(t)).toEqual(['sent:', 'sending:', 'parked:']);

    const u = await rawTurn({ manager, parts: [{ status: 'sent' }, { status: 'parked' }] });
    const failed: StepOutcome = {
      kind: 'failed',
      reason: 'MESSAGE_TOO_LONG',
      error: { kind: 'message_final', code: 'MESSAGE_TOO_LONG' },
      markUnread: false,
    };
    await applyAgentOutcome(await rowOf(u.ids[0]!), failed, account);
    expect(await statuses(u)).toEqual(['sent:', 'parked:']);
    // A lost answer replayed over a part that went is not a lost part.
    await applyAgentOutcome(await rowOf(u.ids[0]!), { kind: 'unknown', reason: 'timeout' }, account);
    expect(await statuses(u)).toEqual(['sent:', 'parked:']);
  });
});

describe('a listener restart', () => {
  it('marks the part it was sending unknown and ends its turn', async () => {
    const { userId } = await makeManager('restart');
    const t = await rawTurn({ manager: userId, parts: [{ status: 'sending' }, { status: 'parked' }, { status: 'parked' }] });
    expect(await recoverAgentInFlight(userId)).toEqual([t.ids[0]]);
    const rows = await partRows(t.draftId);
    expect(rows.map((r) => r.status)).toEqual(['unknown', 'cancelled', 'cancelled']);
    expect(rows[0]!.lastError).toBe('listener restarted while sending — check Telegram');
    expect(rows[1]!.lastError).toBe('part_cancelled');
  });
});

describe('a door that stops a whole reply', () => {
  it('cancels what still waits of each named turn, once, and answers one id per reply', async () => {
    const { userId, account } = await makeManager('doors');
    const d1 = await rawTurn({ manager: userId, parts: [{ status: 'agent' }, { status: 'parked' }] });
    const d2 = await rawTurn({ manager: userId, parts: [{ status: 'agent' }] });
    const reason = 'x'.repeat(600);
    const stopped = await cancelDraftRows(db, [d1.draftId, d1.draftId, d2.draftId], reason);
    expect([...stopped].sort()).toEqual([d1.draftId, d2.draftId].sort());
    const rows = [...(await partRows(d1.draftId)), ...(await partRows(d2.draftId))];
    expect(rows.every((r) => r.status === 'cancelled' && r.lastError?.length === 500)).toBe(true);
    expect(await cancelDraftRows(db, [d1.draftId, d2.draftId], 'again')).toEqual([]);
    expect(await cancelDraftRows(db, [], 'none')).toEqual([]);

    // A part on its way is not the door's to stop; what is parked behind it is, and stays stopped after it goes.
    const d3 = await rawTurn({ manager: userId, parts: [{ status: 'sending' }, { status: 'parked' }] });
    expect(await cancelDraftRows(db, [d3.draftId], 'o‘chirildi')).toEqual([d3.draftId]);
    expect((await partRows(d3.draftId)).map((r) => r.status)).toEqual(['sending', 'cancelled']);
    await applyAgentOutcome(await rowOf(d3.ids[0]!), { kind: 'sent', tgMessageId: null }, account);
    expect((await partRows(d3.draftId)).map((r) => r.status)).toEqual(['sent', 'cancelled']);
  });
});

describe('the sweep’s net for a turn an older listener left half-moved', () => {
  it('cancels what sits behind an unsent part and releases what follows a sent one — READ, from verify', async () => {
    const { userId } = await makeManager('net');
    const now = new Date();
    const s = new Date(now.getTime() - 600_000);
    const r = new Date(now.getTime() + 600_000);
    const A = await rawTurn({ manager: userId, parts: [{ status: 'cancelled' }, { status: 'parked' }, { status: 'parked' }] });
    const B = await rawTurn({ manager: userId, parts: [{ status: 'failed' }, { status: 'parked' }] });
    const C = await rawTurn({ manager: userId, parts: [{ status: 'sent' }, { status: 'unknown' }, { status: 'parked' }] });
    const D = await rawTurn({ manager: userId, parts: [{ status: 'sent' }, { status: 'expired' }, { status: 'parked' }] });
    const H = await rawTurn({ manager: userId, parts: [{ status: 'sent' }, { status: 'cancelled' }, { status: 'parked' }] });
    // Unsent ANYWHERE earlier ends the turn, even with a sent part right in front: the cancel goes first.
    const I = await rawTurn({ manager: userId, parts: [{ status: 'cancelled' }, { status: 'sent' }, { status: 'parked' }] });
    const E = await rawTurn({
      manager: userId,
      parts: [
        { status: 'sent', sentAt: s },
        { status: 'parked', step: 'typing', readDone: false, typingCount: 2, stepClaimedAt: s },
        { status: 'parked' },
      ],
    });
    const G2 = await rawTurn({ manager: userId, parts: [{ status: 'sent', sentAt: s }, { status: 'parked', releaseAt: r }] });
    const F = await rawTurn({ manager: userId, parts: [{ status: 'sent' }, { status: 'sending' }, { status: 'parked' }] });
    const G = await rawTurn({ manager: userId, parts: [{ status: 'agent' }, { status: 'parked' }] });

    const seen = await inRolledBack(async (tx) => {
      const result = await partsNet(now, tx);
      const read = async (t: Turn) => partRows(t.draftId, tx);
      return {
        result,
        A: await read(A),
        B: await read(B),
        C: await read(C),
        D: await read(D),
        H: await read(H),
        I: await read(I),
        E: await read(E),
        G2: await read(G2),
        F: await read(F),
        G: await read(G),
      };
    });

    for (const d of [A, B, C, D, H, I]) expect(seen.result.cancelled).toContain(d.draftId);
    for (const d of [E, G2]) expect(seen.result.released).toContain(d.draftId);
    for (const d of [E, G2, F, G]) expect(seen.result.cancelled).not.toContain(d.draftId);
    for (const d of [A, B, C, D, H, I, F, G]) expect(seen.result.released).not.toContain(d.draftId);

    const st = (rows: { status: string }[]) => rows.map((x) => x.status);
    expect(st(seen.A)).toEqual(['cancelled', 'cancelled', 'cancelled']);
    expect(st(seen.B)).toEqual(['failed', 'cancelled']);
    expect(st(seen.C)).toEqual(['sent', 'unknown', 'cancelled']);
    expect(st(seen.D)).toEqual(['sent', 'expired', 'cancelled']);
    expect(st(seen.H)).toEqual(['sent', 'cancelled', 'cancelled']);
    expect(st(seen.I)).toEqual(['cancelled', 'sent', 'cancelled']);
    expect(seen.C[2]!.lastError).toBe('part_cancelled');

    // Released as a new reply: from verify, its clock now, its choreography's marks cleared — and READ, because
    // part 1 read the customer's lines and reached them.
    expect(st(seen.E)).toEqual(['sent', 'agent', 'parked']);
    expect(seen.E[1]).toMatchObject({ step: 'verify', readDone: true, typingCount: 0, stepClaimedAt: null });
    expect(seen.E[1]!.nextStepAt.getTime()).toBe(now.getTime());
    expect(seen.E[1]!.releaseAt?.getTime()).toBe(s.getTime());
    // A later night hold stands: the approval's age counts from the latest of the two.
    expect(seen.G2[1]!.releaseAt?.getTime()).toBe(r.getTime());

    expect(st(seen.F)).toEqual(['sent', 'sending', 'parked']);
    expect(st(seen.G)).toEqual(['agent', 'parked']);

    // The net ran in a transaction this file rolled back: nothing of it stayed.
    expect(st(await partRows(E.draftId))).toEqual(['sent', 'parked', 'parked']);
  });
});

describe('the facts a part’s send is decided from', () => {
  it('forgives the turn’s own earlier parts and the chat’s holding lines, and counts turns per chat and messages per account', async () => {
    const { userId, account } = await makeManager('facts');
    // A fixed instant, so the day and the hour are this file's: every send below falls inside both.
    const NOW = new Date(Date.UTC(2026, 2, 10, 8, 0, 0));
    const at = (k: number) => new Date(NOW.getTime() - 60_000 + 1000 * k);
    const peer = next();
    const anchor = next();
    await inbound(userId, peer, anchor, new Date(NOW.getTime() - 300_000));
    const [y1, z1, z2, x1] = [next(), next(), next(), next()];
    await rawTurn({ manager: userId, peer, anchor, storeAnchor: false, parts: [{ status: 'sent', kind: 'holding', tg: y1, sentAt: at(0) }] });
    await rawTurn({
      manager: userId,
      peer,
      anchor,
      storeAnchor: false,
      parts: [
        { status: 'sent', tg: z1, sentAt: at(1) },
        { status: 'sent', tg: z2, sentAt: at(2) },
      ],
    });
    const X = await rawTurn({
      manager: userId,
      peer,
      anchor,
      storeAnchor: false,
      parts: [{ status: 'sent', tg: x1, sentAt: at(3) }, { status: 'agent' }],
    });
    const W = await rawTurn({ manager: userId, peer, anchor, storeAnchor: false, kind: 'hand_back', parts: [{ status: 'agent' }] });
    const ids = (s: ReadonlySet<bigint>) => [...s].map(String).sort();

    const fx = await sendFactsFor(await rowOf(X.ids[1]!), NOW, ctx(account.id));
    expect(ids(fx.forgivenOut)).toEqual([x1, y1].map(String).sort());
    expect(fx.humanReplied).toBe(false);
    expect(fx.sentToChatToday).toBe(2);
    expect(fx.sentLastHour).toBe(4);
    expect(fx.sentToday).toBe(4);
    expect(fx.lastChatSendAt?.getTime()).toBe(at(2).getTime());
    expect(fx.lastAccountSendAt?.getTime()).toBe(at(3).getTime());

    // An owner-started draft (his hand-back question) forgives every own send past the anchor, as before parts.
    const fw = await sendFactsFor(await rowOf(W.ids[0]!), NOW, ctx(account.id));
    expect(ids(fw.forgivenOut)).toEqual([y1, z1, z2, x1].map(String).sort());
    expect(fw.sentToChatToday).toBe(3);
    expect(fw.lastChatSendAt?.getTime()).toBe(at(3).getTime());
  });
});

describe('a message that carries a reference, and the fact it quotes', () => {
  it('only a block that QUOTES a fact can lose one: the read-back of a customer’s file goes', async () => {
    const { userId, account } = await makeManager('ref');
    const goneFor = async (part: TurnPart) => {
      const t = await turn({ manager: userId, parts: [part] });
      return (await sendFactsFor(await rowOf(t.ids[0]!), new Date(), ctx(account.id))).factGone;
    };
    expect(await goneFor({ kind: 'block', body: 'O‘qiganim: 12 karobka', blockRef: { readback: 'a'.repeat(32) } })).toBe(false);
    // The code's own question before it opens a code alone (stage 5 P1).
    expect(await goneFor({ kind: 'block', body: 'Kod ochaymi?', blockRef: { ask: randomUUID() } })).toBe(false);
    expect(await goneFor({ kind: 'prose', body: 'Xo‘p' })).toBe(false);
    // The control: a warehouse address whose fact is not in the book is still stopped.
    expect(await goneFor({ kind: 'block', body: 'Manzil', blockRef: { factId: randomUUID(), md5: 'x' } })).toBe(true);
  });

  it('the offer’s PDF, queued behind the reply that told its price, goes too', async () => {
    const { userId, account } = await makeManager('pdf');
    const t = await rawTurn({ manager: userId, parts: [{ status: 'sent', tg: next() }] });
    const file = await db.transaction((tx) =>
      insertFileRow(
        tx,
        { id: randomUUID(), draftId: t.draftId, ref: { offerId: randomUUID(), attachmentId: randomUUID() }, caption: 'Narx taklifi', now: new Date(), delayMs: 0 },
        next,
      ),
    );
    if (!('id' in file)) throw new Error(`no file row: ${file.skipped}`);
    const row = await rowOf(file.id);
    expect(row.file).not.toBeNull();
    expect((await sendFactsFor(row, new Date(), ctx(account.id))).factGone).toBe(false);
  });
});

describe('a turn read as one reply — SQL and TypeScript agree', () => {
  const STATUSES: readonly OutboxStatus[] = ['agent', 'sending', 'sent', 'failed', 'cancelled', 'unknown', 'expired', 'parked'];

  it('on every sequence of one to three parts', async () => {
    const { userId } = await makeManager('combinatorial');
    onTestFinished(async () => {
      await db.delete(agentOutbox).where(eq(agentOutbox.managerUserId, userId));
      await db.delete(agentDrafts).where(eq(agentDrafts.managerUserId, userId));
    });
    const sequences: OutboxStatus[][] = [];
    const walk = (prefix: OutboxStatus[], len: number) => {
      if (prefix.length === len) {
        sequences.push(prefix);
        return;
      }
      for (const s of STATUSES) walk([...prefix, s], len);
    };
    for (let len = 1; len <= 3; len++) walk([], len);
    expect(sequences).toHaveLength(8 + 64 + 512);
    sequences.push([]); // a draft with no rows at all

    const peer = next();
    const anchor = next();
    const drafts = await db
      .insert(agentDrafts)
      .values(
        sequences.map(() => ({
          managerUserId: userId,
          peerId: peer,
          anchorTgMessageId: anchor,
          clientId,
          leadId: null,
          status: 'approved',
        })),
      )
      .returning({ id: agentDrafts.id });
    const byDraft = new Map<string, OutboxStatus[]>(drafts.map((d, i) => [d.id, sequences[i]!]));
    const body = (s: OutboxStatus, i: number) => `p${i + 1}-${s}`;

    const now = new Date().toISOString();
    const values = [...byDraft].flatMap(([draftId, statuses]) =>
      statuses.map(
        (status, i) => sql`(${randomUUID()}::uuid, ${draftId}::uuid, ${userId}::uuid, ${String(peer)}::bigint,
          ${clientId}::uuid, ${body(status, i)}, ${String(next())}::bigint, ${String(anchor)}::bigint, ${status},
          'verify', ${now}::timestamptz, ${userId}::uuid, ${now}::timestamptz, ${i + 1}, 'prose',
          ${status === 'sent' ? now : null}::timestamptz)`,
      ),
    );
    for (let i = 0; i < values.length; i += 300) {
      await db.execute(sql`
        INSERT INTO agent_outbox
          (id, draft_id, manager_user_id, peer_id, client_id, body, random_id, answers_tg_message_id, status,
           step, next_step_at, queued_by, queued_at, part_no, part_kind, sent_at)
        VALUES ${sql.join(values.slice(i, i + 300), sql`, `)}`);
    }

    const draftIds = [...byDraft.keys()];
    const read = await db.execute<{
      id: string;
      status: string | null;
      part_sent: boolean;
      reached: boolean;
      all_text: string | null;
      sent_text: string | null;
    }>(sql`
      SELECT d.id::text AS id,
             ${turnStatusSql(sql.raw('d.id'))} AS status,
             ${turnPartSentSql(sql.raw('d.id'))} AS part_sent,
             ${turnReachedSql(sql.raw('d.id'))} AS reached,
             ${turnTextSql(sql.raw('d.id'), { sentOnly: false })} AS all_text,
             ${turnTextSql(sql.raw('d.id'), { sentOnly: true })} AS sent_text
        FROM agent_drafts d
       WHERE d.id IN (${sql.join(
         draftIds.map((id) => sql`${id}::uuid`),
         sql`, `,
       )})`);
    const turns = await outboxTurnsFor(draftIds);
    const got = new Map(read.map((r) => [r.id, r]));
    expect(got.size).toBe(draftIds.length);

    const mismatches: string[] = [];
    for (const [draftId, statuses] of byDraft) {
      const name = `[${statuses.join(',')}]`;
      const row = got.get(draftId)!;
      const model = turnSend(statuses.map((status, i) => ({ partNo: i + 1, status })));
      const status = model?.status ?? null;
      const sent = statuses.filter((s) => s === 'sent').length;
      const reached = deliveryOf(status, sent) === 'sent';
      const allText = statuses.length ? statuses.map(body).join(PART_JOIN) : null;
      const sentText = sent ? statuses.map(body).filter((_, i) => statuses[i] === 'sent').join(PART_JOIN) : null;
      if (row.status !== status) mismatches.push(`${name} status ${row.status} ≠ ${status}`);
      if (row.part_sent !== sent > 0) mismatches.push(`${name} partSent ${row.part_sent}`);
      if (row.reached !== reached) mismatches.push(`${name} reached ${row.reached} ≠ ${reached}`);
      if (row.all_text !== allText) mismatches.push(`${name} text ${row.all_text}`);
      if (row.sent_text !== sentText) mismatches.push(`${name} sent text ${row.sent_text}`);
      const loaded = turns.get(draftId);
      if (statuses.length === 0) {
        if (loaded) mismatches.push(`${name} loaded a turn with no rows`);
      } else if (!loaded || loaded.status !== status || loaded.sent !== sent || loaded.of !== statuses.length) {
        mismatches.push(`${name} outboxTurnsFor ${loaded?.status}/${loaded?.sent}/${loaded?.of}`);
      }
    }
    expect(mismatches).toEqual([]);

    // The agreement above could hold on a rule both sides got wrong: these are the readings stated outright.
    const pin = (statuses: OutboxStatus[]) => {
      const draftId = [...byDraft].find(([, s]) => s.join() === statuses.join())![0];
      const r = got.get(draftId)!;
      return `${r.status}/${r.part_sent}/${r.reached}`;
    };
    expect(pin(['sent', 'parked', 'parked'])).toBe('agent/true/false');
    expect(pin(['failed', 'sent'])).toBe('failed/true/true');
    expect(pin(['sent', 'unknown', 'cancelled'])).toBe('unknown/true/false');
    expect(pin(['cancelled', 'parked'])).toBe('cancelled/false/false');
    expect(pin(['expired', 'expired'])).toBe('expired/false/false');
    expect(pin(['sending', 'parked'])).toBe('sending/false/false');
    expect(pin(['parked'])).toBe('agent/false/false');
    expect(pin(['sent', 'sent', 'sent'])).toBe('sent/true/true');
    expect(pin(['sent', 'cancelled'])).toBe('cancelled/true/true');
    expect(pin([])).toBe('null/false/false');
    const textOf = (statuses: OutboxStatus[]) => got.get([...byDraft].find(([, s]) => s.join() === statuses.join())![0])!;
    expect(textOf(['sent', 'parked', 'parked']).all_text).toBe('p1-sent\n\np2-parked\n\np3-parked');
    expect(textOf(['sent', 'parked', 'parked']).sent_text).toBe('p1-sent');
    expect(textOf([]).all_text).toBeNull();
  });
});

describe('the turn as one row', () => {
  it('names its head, how many parts went, and when the last one did', async () => {
    const { userId } = await makeManager('row');
    const mid = await turn({
      manager: userId,
      parts: [
        { kind: 'prose', body: 'Bir' },
        { kind: 'prose', body: 'Ikki' },
        { kind: 'prose', body: 'Uch' },
      ],
    });
    expect(await outboxTurnRowFor(mid.draftId)).toMatchObject({
      id: mid.ids[0],
      partNo: 1,
      status: 'agent',
      readDone: false,
      partsSent: 0,
      partsOf: 3,
      lastSentAt: null,
    });

    const s = new Date(Date.now() - 5000);
    const half = await rawTurn({ manager: userId, parts: [{ status: 'sent', sentAt: s }, { status: 'parked' }] });
    const halfRow = await outboxTurnRowFor(half.draftId);
    expect(halfRow).toMatchObject({ id: half.ids[1], partNo: 2, status: 'agent', readDone: true, partsSent: 1, partsOf: 2 });
    expect(halfRow!.lastSentAt?.getTime()).toBe(s.getTime());

    const done = await rawTurn({ manager: userId, parts: [{ status: 'sent' }, { status: 'sent' }] });
    expect(await outboxTurnRowFor(done.draftId)).toMatchObject({ id: done.ids[1], partNo: 2, status: 'sent', partsSent: 2 });

    const none = await rawTurn({ manager: userId, parts: [] });
    expect(await outboxTurnRowFor(none.draftId)).toBeNull();
    expect((await outboxTurnRowsFor([])).size).toBe(0);
    const both = await outboxTurnRowsFor([mid.draftId, none.draftId]);
    expect([...both.keys()]).toEqual([mid.draftId]);
  });
});

describe('the read badge given back', () => {
  it('is the turn’s first part’s alone', async () => {
    const { userId } = await makeManager('badge');
    const t = await rawTurn({
      manager: userId,
      parts: [
        { status: 'cancelled', readDone: true },
        { status: 'cancelled', readDone: true },
      ],
    });
    expect((await badgesToRestore(userId, new Date())).map((b) => b.id)).toEqual([t.ids[0]]);
  });
});

describe('the holder’s ✖ on the chat', () => {
  let holder: string;
  let other: string;
  beforeAll(async () => {
    holder = (await makeManager('holder')).userId;
    other = (await makeManager('other')).userId;
  });
  const audit = () => ({ actorId: holder });
  const refusal = async (outboxId: string) => {
    try {
      await cancelAgentReply({ id: holder }, outboxId, audit());
      return 'cancelled';
    } catch (err) {
      return (err as { code?: string }).code ?? String(err);
    }
  };

  it('on the head of an unread turn stops the whole turn', async () => {
    const t = await turn({
      manager: holder,
      parts: [
        { kind: 'prose', body: 'Bir' },
        { kind: 'prose', body: 'Ikki' },
        { kind: 'prose', body: 'Uch' },
      ],
    });
    expect(await cancelAgentReply({ id: holder }, t.ids[0]!, audit())).toEqual({ draftId: t.draftId, clientId, leadId: null });
    const rows = await partRows(t.draftId);
    expect(rows.every((r) => r.status === 'cancelled' && r.lastError === CANCELLED_BY_HOLDER)).toBe(true);
  });

  it('is never a parked part’s by itself', async () => {
    const t = await turn({
      manager: holder,
      parts: [
        { kind: 'prose', body: 'Bir' },
        { kind: 'prose', body: 'Ikki' },
      ],
    });
    expect(await refusal(t.ids[1]!)).toBe('too_late');
    expect((await partRows(t.draftId)).map((r) => r.status)).toEqual(['agent', 'parked']);
  });

  it('comes too late once a part went — released by the send, or by the sweep’s net', async () => {
    const bySend = await rawTurn({ manager: holder, parts: [{ status: 'sent' }, { status: 'parked' }] });
    expect(await releaseNextPart(db, bySend.ids[0]!, new Date(), 0)).toBe(bySend.ids[1]);
    const released = await rowOf(bySend.ids[1]!);
    expect(released).toMatchObject({ status: 'agent', step: 'typing', readDone: true });
    expect(cancellable(released)).toBe(false);
    expect(await refusal(bySend.ids[1]!)).toBe('too_late');

    const byNet = await rawTurn({ manager: holder, parts: [{ status: 'sent' }, { status: 'parked' }] });
    await netReleased(byNet.ids[1]!, new Date());
    const netRow = await rowOf(byNet.ids[1]!);
    expect(netRow).toMatchObject({ status: 'agent', step: 'verify' });
    expect(cancellable(netRow)).toBe(false);
    expect(await refusal(byNet.ids[1]!)).toBe('too_late');
    expect((await partRows(byNet.draftId)).map((r) => r.status)).toEqual(['sent', 'agent']);
  });

  it('is the holder’s alone, on a row that exists', async () => {
    const t = await turn({ manager: other, parts: [{ kind: 'prose', body: 'Boshqa' }] });
    expect(await refusal(t.ids[0]!)).toBe('not_account_holder');
    expect(await refusal(randomUUID())).toBe('not_found');
  });
});

describe('the waiting replies on the chat', () => {
  it('lists each turn’s messages in part order, soonest turn first, a parked part at its head’s time', async () => {
    const { userId } = await makeManager('waiting');
    const now = Date.now();
    const B = await turn({ manager: userId, parts: [{ kind: 'prose', body: 'B1' }], nextStepAt: new Date(now + 10_000) });
    const C = await rawTurn({
      manager: userId,
      parts: [
        { status: 'sent', body: 'C1' },
        { status: 'agent', body: 'C2', nextStepAt: new Date(now + 30_000) },
        { status: 'parked', body: 'C3', nextStepAt: new Date(now - 5000) },
      ],
    });
    const A = await turn({
      manager: userId,
      parts: [
        { kind: 'prose', body: 'A1' },
        { kind: 'prose', body: 'A2' },
        { kind: 'prose', body: 'A3' },
      ],
      nextStepAt: new Date(now + 60_000),
    });
    const waiting = await waitingAgentReplies({ clientId }, { id: userId });
    expect(waiting.map((w) => w.id)).toEqual([B.ids[0], C.ids[1], C.ids[2], A.ids[0], A.ids[1], A.ids[2]]);
    expect(waiting.map((w) => w.status)).toEqual(['agent', 'agent', 'parked', 'agent', 'parked', 'parked']);
    expect(waiting[2]!.nextStepAt.getTime()).toBe(now + 30_000);
  });
});
