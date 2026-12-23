import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { db, pgClient, type Tx } from '@/modules/platform/db/client';
import {
  agentActionRights,
  agentActs,
  agentCases,
  agentOutbox,
  agentRuns,
  auditLog,
  clients,
  users,
} from '@/modules/platform/db/schema';
import {
  __forgetWaitMemory,
  __waitWriteCount,
  armWait,
  dropWait,
  flushWaitWrites,
  nowSec,
  setDurableWaits,
  waitLiveFor,
} from '@/modules/platform/telegram/waits';
import {
  ACTS,
  ActionRightError,
  decideAct,
  performAct,
  positionOf,
  setActionRight,
  type ActChat,
  type ActExecutor,
  type ActOutcome,
  type ActRegistry,
} from '@/modules/wms/agent/acts';
import { openCase, questionDedupeKey, type OpenCaseInput } from '@/modules/wms/agent/cases';
import {
  AGENT_CONFIG_AUDIT_ID,
  __forgetAgentEngineReady,
  __pretendAgentEngineBehind,
  agentEngineReady,
  agentEngineReadyOn,
} from '@/modules/wms/agent/config';

/**
 * Stage 1b's kernel against a real database (docs/ai-toliq/qurish/STAGE-1B-1C.md §3, §4.2, §7 «agent-engine-kernel»):
 * what 0159 admits and refuses — each CHECK by its NAME, one violation per statement, so a refusal can only be the
 * constraint the line names; the probe both ways and a server one migration behind; `openCase` (one open case per key
 * per chat, the fold, the money rule, a race of five); the act engine (`performAct` / `decideAct`: a double call is one
 * act, the ledger answers before any fact is judged again, the tap is compare-and-set — two taps at once run it once
 * —, the precheck is asked again at the tap, a refused or thrown execution settles `failed`); `setActionRight` (the
 * door, the no-op save, the audit, two saves at once serialised); and a REAL write of the wait kind `agent_case` —
 * a refused wait is swallowed with one warning in production, so only a row read back proves the CHECK admits it.
 *
 * The fixture registry holds acts no stage ships (`k1b_*`): the engine is proven on entries whose behaviour this file
 * chooses, and on the one real entry, `ask_owner`. CONFIGURATION is the next file's input (#183): the `k1b_*` rights
 * rows are deleted and the table compared with its start in the LAST test, durable waits are switched off again, and
 * the fixture people are deactivated, never deleted (the audit log's FK).
 */

const SUFFIX = String(Date.now()).slice(-6);
const BASE = BigInt(Date.now()) * 1000n;
let seq = 0n;
/** A fresh bigint per call — peers, anchors, random ids, bot chats: nothing this file writes meets another run's. */
const next = (): bigint => BASE + ++seq;

const Q = 'Mijoz 20 kub yuk aytdi, Qashqardan qabul qilamizmi?';
/** The same question to a person: another spacing, another case, another line break — one fold. */
const Q_VARIANT = 'Mijoz  20 KUB yuk aytdi,\nQashqardan qabul qilamizmi?';
const Q_MONEY = 'Kubiga 120 dan bo‘lsa mijozga aytaymi?';

let holderId = '';
let strangerId = '';
let clientId = '';
const userIds: string[] = [];
let rightsBefore: { action: string; position: string }[] = [];

class Rollback extends Error {}

/** Run `fn` inside a transaction that is always rolled back — what it wrote is gone, whatever it asserted. */
async function inRolledBack(fn: (tx: Tx) => Promise<void>): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

/** The constraint a statement broke, by name — or its code when it broke none (never a silent pass). */
function pgFault(e: unknown): string {
  const err = e as {
    code?: string;
    constraint_name?: string;
    message?: string;
    cause?: { code?: string; constraint_name?: string; message?: string };
  };
  return err.constraint_name ?? err.cause?.constraint_name ?? `code:${err.code ?? err.cause?.code ?? err.message ?? String(e)}`;
}

/** One statement in its own savepoint: 'ok', or the constraint that refused it. The outer transaction goes on. */
async function tryIn(tx: Tx, q: SQL): Promise<string> {
  return tx
    .transaction(async (sp) => {
      await sp.execute(q);
    })
    .then(() => 'ok', pgFault);
}

/** What the fixture executors ran, as `<tag>:<actId>` — the proof that a refused or asked act ran nothing. */
const executed: string[] = [];
const ranTag = (tag: string): number => executed.filter((e) => e.startsWith(`${tag}:`)).length;
/** The fixture precheck's answer — a fact that moves between the card and the tap. */
let gateOpen = true;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * An executor whose behaviour the arguments choose: `outcome` ok / refuse / throw, `tag` the act's identity within a
 * chat. `parse(parse(x).args)` holds (the tap re-parses the stored arguments), as `agent-acts.test.ts` demands.
 * `checkMs` slows the precheck and `runMs` the execution — the windows the races in this file are made of.
 */
function fixtureExecutor(key: string, slow: { checkMs?: number; runMs?: number } = {}): ActExecutor {
  return {
    parse(raw) {
      const r = (raw ?? {}) as { tag?: unknown; outcome?: unknown };
      const tag = typeof r.tag === 'string' ? r.tag : '';
      if (!/^[a-z0-9-]{1,40}$/u.test(tag)) return { ok: false, refusal: 'bad_tag' };
      const outcome = r.outcome === 'refuse' || r.outcome === 'throw' ? r.outcome : 'ok';
      return {
        ok: true,
        act: {
          args: { tag, outcome },
          idemKey: (chat) => `${key}:${chat.managerUserId}:${chat.peerId}:${tag}`,
          async precheck() {
            if (slow.checkMs) await pause(slow.checkMs);
            return gateOpen ? { ok: true } : { ok: false, refusal: 'facts_moved' };
          },
          async execute(_chat, actId) {
            if (slow.runMs) await pause(slow.runMs);
            executed.push(`${tag}:${actId}`);
            if (outcome === 'refuse') return { ok: false, refusal: 'executor_said_no' };
            if (outcome === 'throw') throw new Error('kaput');
            return { ok: true, result: { tag, done: true } };
          },
        },
      };
    },
  };
}

const K_ASK = `k1b_ask_${SUFFIX}`;
const K_NONE = `k1b_none_${SUFFIX}`;
const K_BARE = `k1b_bare_${SUFFIX}`;
const K_OZI = `k1b_ozi_${SUFFIX}`;
const K_RIGHT = `k1b_right_${SUFFIX}`;
const K_TAP = `k1b_tap_${SUFFIX}`;
const FIXTURE_KEYS = [K_ASK, K_NONE, K_BARE, K_OZI, K_RIGHT, K_TAP];

const REG: ActRegistry = {
  ...ACTS,
  /** Asked by default: the machine asks, a person's tap runs it. */
  [K_ASK]: { labelKey: 'fixtureAsk', positions: ['sorab', 'odam', 'ozi'], default: 'sorab', executor: fixtureExecutor(K_ASK) },
  /** A person's by default: the machine is refused before any row. */
  [K_NONE]: { labelKey: 'fixtureNone', positions: ['odam', 'sorab'], default: 'odam', executor: fixtureExecutor(K_NONE) },
  /** A right with no executor (2b's `hear_voice` shape): an entry the engine can never perform. */
  [K_BARE]: { labelKey: 'fixtureBare', positions: ['odam'], default: 'odam' },
  /** Done alone, slowly — the double call's race. */
  [K_OZI]: { labelKey: 'fixtureOzi', positions: ['ozi'], default: 'ozi', executor: fixtureExecutor(K_OZI, { runMs: 50 }) },
  /** The rights writer's subject — moved through all four positions. */
  [K_RIGHT]: {
    labelKey: 'fixtureRight',
    positions: ['sorab', 'odam', 'ozi', 'nazoratda'],
    default: 'sorab',
    executor: fixtureExecutor(K_RIGHT),
  },
  /** Asked, with a slow precheck — the window two taps race in. */
  [K_TAP]: { labelKey: 'fixtureTap', positions: ['sorab'], default: 'sorab', executor: fixtureExecutor(K_TAP, { checkMs: 40 }) },
};

async function newRun(peer: bigint, anchor: bigint): Promise<string> {
  const [r] = await db
    .insert(agentRuns)
    .values({ managerUserId: holderId, peerId: peer, trigger: 'inbound', anchorTgMessageId: anchor })
    .returning({ id: agentRuns.id });
  return r!.id;
}

function chatOf(peer: bigint, anchor: bigint, runId: string | null): ActChat {
  return { managerUserId: holderId, peerId: peer, clientId, leadId: null, anchorTgMessageId: anchor, burstSeenAt: null, runId };
}

function caseInput(peer: bigint, anchor: bigint, runId: string | null, question: string, over: Partial<OpenCaseInput> = {}): OpenCaseInput {
  return {
    managerUserId: holderId,
    peerId: peer,
    clientId,
    leadId: null,
    kind: 'question',
    topic: 'supervisor',
    question,
    anchorTgMessageId: anchor,
    burstSeenAt: null,
    runId,
    dedupeKey: questionDedupeKey(question),
    ...over,
  };
}

const superAdmin = () => ({ id: holderId, roles: ['super_admin'] as const });
const nonGovernor = () => ({ id: holderId, roles: ['sales_manager'] as const });
const ctx = (id = holderId) => ({ actorId: id });

function actIdOf(o: ActOutcome): string {
  if (!o.actId) throw new Error(`no act id in ${JSON.stringify(o)}`);
  return o.actId;
}

async function actRow(id: string) {
  const [row] = await db.select().from(agentActs).where(eq(agentActs.id, id));
  return row!;
}

async function actAudits(id: string) {
  return db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.entityType, 'agent_act'), eq(auditLog.entityId, id)))
    .orderBy(desc(auditLog.id));
}

async function rightAudits() {
  return db
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, 'agent_action_rights'),
        eq(auditLog.entityId, AGENT_CONFIG_AUDIT_ID),
        sql`${auditLog.after}->>'action' = ${K_RIGHT}`,
      ),
    )
    .orderBy(desc(auditLog.id));
}

async function rightsTable() {
  return db
    .select({ action: agentActionRights.action, position: agentActionRights.position })
    .from(agentActionRights)
    .orderBy(agentActionRights.action);
}

async function rejection(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => 'resolved',
    (e: unknown) => (e instanceof ActionRightError ? e.code : `other:${String(e)}`),
  );
}

beforeAll(async () => {
  for (const tag of ['01', '02']) {
    const [u] = await db
      .insert(users)
      .values({ phone: `+99874${SUFFIX}${tag}`, fullName: `K1b yadro ${tag} ${SUFFIX}`, passwordHash: 'x' })
      .returning({ id: users.id });
    userIds.push(u!.id);
  }
  [holderId, strangerId] = userIds as [string, string];
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `EK${SUFFIX}`, name: `K1b yadro mijoz ${SUFFIX}`, phones: [] })
    .returning({ id: clients.id });
  clientId = c!.id;
  rightsBefore = await rightsTable();
});

afterEach(() => {
  __forgetAgentEngineReady();
});

afterAll(async () => {
  try {
    if (userIds.length) {
      await db.delete(agentActs).where(inArray(agentActs.managerUserId, userIds));
      await db.delete(agentCases).where(inArray(agentCases.managerUserId, userIds));
      await db.delete(agentRuns).where(inArray(agentRuns.managerUserId, userIds));
      await db.delete(agentActionRights).where(inArray(agentActionRights.action, FIXTURE_KEYS));
    }
    if (clientId) await db.delete(clients).where(eq(clients.id, clientId));
  } finally {
    if (userIds.length) await db.update(users).set({ active: false }).where(inArray(users.id, userIds));
    __forgetAgentEngineReady();
    setDurableWaits(false);
    __forgetWaitMemory();
    await pgClient.end();
  }
});

describe('0159 — the probe', () => {
  it('finds the engine on the pool and on a caller’s transaction', async () => {
    expect(await agentEngineReady()).toBe(true);
    __forgetAgentEngineReady();
    await inRolledBack(async (tx) => {
      expect(await agentEngineReadyOn(tx)).toBe(true);
    });
  });

  it('a server one migration behind: every writer answers in words, and nothing is written or run', async () => {
    const peer = next();
    const anchor = next();
    const run = await newRun(peer, anchor);
    const chat = chatOf(peer, anchor, run);
    const asked = await performAct(K_ASK, chat, { tag: 'behind-asked' }, REG);
    expect(asked).toMatchObject({ ok: true, status: 'asked', again: false });
    const actId = actIdOf(asked);

    __pretendAgentEngineBehind();
    try {
      expect(await agentEngineReady()).toBe(false);
      expect(await openCase(caseInput(peer, anchor, run, Q))).toEqual({ ok: false, refusal: 'server_behind' });
      expect(await performAct('ask_owner', chat, { question: Q })).toEqual({ ok: false, refusal: 'server_behind', actId: null });
      expect(await decideAct({ id: holderId }, actId, 'approve', ctx(), REG)).toEqual({ ok: false, refusal: 'server_behind' });
      expect(await rejection(setActionRight(superAdmin(), K_NONE, 'sorab', ctx(), REG))).toBe('not_ready');
    } finally {
      __forgetAgentEngineReady();
    }

    expect(await db.select().from(agentCases).where(eq(agentCases.peerId, peer))).toHaveLength(0);
    expect((await actRow(actId)).status).toBe('asked');
    expect(ranTag('behind-asked')).toBe(0);
    expect(await db.select().from(agentActionRights).where(eq(agentActionRights.action, K_NONE))).toHaveLength(0);
  });
});

describe('0159 — what the CHECKs admit and refuse (one violation per statement)', () => {
  it('agent_runs: the new trigger is admitted, the reserved ones too, «replay» never (his 14 c)', async () => {
    const run = (trigger: string, anchor: bigint | null) =>
      sql`INSERT INTO agent_runs (manager_user_id, peer_id, trigger, anchor_tg_message_id)
          VALUES (${holderId}, ${String(next())}::bigint, ${trigger}, ${anchor === null ? null : String(anchor)}::bigint)`;
    await inRolledBack(async (tx) => {
      const got = {
        caseAnswer: await tryIn(tx, run('case_answer', null)),
        followup: await tryIn(tx, run('followup', null)),
        timer: await tryIn(tx, run('timer', null)),
        inbound: await tryIn(tx, run('inbound', next())),
        replay: await tryIn(tx, run('replay', next())),
        bogus: await tryIn(tx, run('bogus', next())),
        inboundNoAnchor: await tryIn(tx, run('inbound', null)),
      };
      expect(got).toEqual({
        caseAnswer: 'ok',
        followup: 'ok',
        timer: 'ok',
        inbound: 'ok',
        replay: 'agent_runs_trigger_check',
        bogus: 'agent_runs_trigger_check',
        inboundNoAnchor: 'agent_runs_anchor_check',
      });
    });
  });

  it('agent_drafts: a greeting, a follow-up and a reminder need no anchor; a reply, a price and a hand-back do', async () => {
    const draft = (kind: string, anchor: bigint | null) =>
      sql`INSERT INTO agent_drafts (manager_user_id, peer_id, client_id, kind, anchor_tg_message_id, status)
          VALUES (${holderId}, ${String(next())}::bigint, ${clientId}, ${kind}, ${anchor === null ? null : String(anchor)}::bigint, 'approved')`;
    await inRolledBack(async (tx) => {
      const got = {
        greeting: await tryIn(tx, draft('greeting', null)),
        followup: await tryIn(tx, draft('followup', null)),
        reminder: await tryIn(tx, draft('reminder', null)),
        reply: await tryIn(tx, draft('reply', null)),
        price: await tryIn(tx, draft('price', null)),
        handBack: await tryIn(tx, draft('hand_back', null)),
        replyAnchored: await tryIn(tx, draft('reply', next())),
        bogus: await tryIn(tx, draft('bogus', next())),
      };
      expect(got).toEqual({
        greeting: 'ok',
        followup: 'ok',
        reminder: 'ok',
        reply: 'agent_drafts_anchor_check',
        price: 'agent_drafts_anchor_check',
        handBack: 'agent_drafts_anchor_check',
        replyAnchored: 'ok',
        bogus: 'agent_drafts_kind_check',
      });
    });
  });

  it('agent_outbox: a draft is up to nine parts, one row per part; a pre-1b writer still writes part 1 «prose»', async () => {
    const peer = next();
    const draftIn = async (tx: Tx): Promise<string> => {
      const rows = await tx.execute<{ id: string }>(sql`
        INSERT INTO agent_drafts (manager_user_id, peer_id, client_id, kind, anchor_tg_message_id, status)
        VALUES (${holderId}, ${String(peer)}::bigint, ${clientId}, 'reply', ${String(next())}::bigint, 'approved')
        RETURNING id`);
      return [...rows][0]!.id;
    };
    const part = (
      draftId: string,
      o: { no?: number; kind?: string; body?: string; answers?: bigint | null; status?: string; blockRef?: string } = {},
    ) => {
      const answers = o.answers === undefined ? String(next()) : o.answers === null ? null : String(o.answers);
      return sql`INSERT INTO agent_outbox (draft_id, manager_user_id, peer_id, client_id, body, random_id, queued_by,
                                           answers_tg_message_id, part_no, part_kind, status, block_ref)
                 VALUES (${draftId}, ${holderId}, ${String(peer)}::bigint, ${clientId}, ${o.body ?? 'Salom'},
                         ${String(next())}::bigint, ${holderId}, ${answers}::bigint, ${o.no ?? 1}, ${o.kind ?? 'prose'},
                         ${o.status ?? 'agent'}, ${o.blockRef ?? null}::jsonb)`;
    };
    await inRolledBack(async (tx) => {
      const d = await draftIn(tx);
      const got = {
        first: await tryIn(tx, part(d, { no: 1 })),
        holding: await tryIn(tx, part(d, { no: 2, kind: 'holding' })),
        ninth: await tryIn(tx, part(d, { no: 9, kind: 'block', blockRef: '{"block":"address"}' })),
        samePartAgain: await tryIn(tx, part(d, { no: 1 })),
        tenth: await tryIn(tx, part(d, { no: 10 })),
        bogusKind: await tryIn(tx, part(d, { no: 3, kind: 'bogus' })),
        parked: await tryIn(tx, part(d, { no: 4, status: 'parked' })),
        proseWithNoAnswer: await tryIn(tx, part(d, { no: 5, answers: null })),
        firstWithNoAnswer: await tryIn(tx, part(d, { no: 5, kind: 'first', answers: null })),
        emptyFile: await tryIn(tx, part(d, { no: 6, kind: 'file', body: '' })),
        emptyProse: await tryIn(tx, part(d, { no: 7, body: '' })),
        tooLong: await tryIn(tx, part(d, { no: 7, body: 'x'.repeat(4001) })),
        blockRefArray: await tryIn(tx, part(d, { no: 7, kind: 'block', blockRef: '[]' })),
        blockRefObject: await tryIn(tx, part(d, { no: 7, kind: 'block', blockRef: '{}' })),
      };
      expect(got).toEqual({
        first: 'ok',
        holding: 'ok',
        ninth: 'ok',
        samePartAgain: 'agent_outbox_draft_part_key',
        tenth: 'agent_outbox_part_no_check',
        bogusKind: 'agent_outbox_part_kind_check',
        parked: 'ok',
        proseWithNoAnswer: 'agent_outbox_answers_check',
        firstWithNoAnswer: 'ok',
        emptyFile: 'ok',
        emptyProse: 'agent_outbox_body_check',
        tooLong: 'agent_outbox_body_check',
        blockRefArray: 'agent_outbox_block_ref_check',
        blockRefObject: 'ok',
      });

      // Every writer that shipped before 1b inserts through drizzle with no part columns: the defaults make it part 1.
      const legacyDraft = await draftIn(tx);
      const [legacy] = await tx
        .insert(agentOutbox)
        .values({
          draftId: legacyDraft,
          managerUserId: holderId,
          peerId: peer,
          clientId,
          body: 'Eski yozuvchi',
          randomId: next(),
          queuedBy: holderId,
          answersTgMessageId: next(),
        })
        .returning({ id: agentOutbox.id });
      const parts = await tx.execute<{ part_no: number; part_kind: string; block_ref: unknown }>(
        sql`SELECT part_no, part_kind, block_ref FROM agent_outbox WHERE id = ${legacy!.id}`,
      );
      expect([...parts]).toEqual([{ part_no: 1, part_kind: 'prose', block_ref: null }]);
    });
  });

  it('tasks: the origin «agent» is admitted, a stranger is not', async () => {
    const task = (origin: string) =>
      sql`INSERT INTO tasks (id, title, assignee_id, created_by, origin)
          VALUES (gen_random_uuid(), ${`K1b yadro ${SUFFIX}`}, ${holderId}, ${holderId}, ${origin})`;
    await inRolledBack(async (tx) => {
      expect({ agent: await tryIn(tx, task('agent')), bogus: await tryIn(tx, task('bogus')) }).toEqual({
        agent: 'ok',
        bogus: 'tasks_origin_check',
      });
    });
  });

  it('agent_cases: every CHECK by name, and one OPEN case per key per chat', async () => {
    const peer = next();
    const kase = (
      o: {
        kind?: string;
        topic?: string;
        status?: string;
        question?: string;
        dedupe?: string;
        answer?: string;
        answeredAt?: boolean;
        answeredBy?: boolean;
        closedAt?: boolean;
      } = {},
    ) =>
      sql`INSERT INTO agent_cases (manager_user_id, peer_id, kind, topic, status, question, anchor_tg_message_id, dedupe_key,
                                   answer, answered_at, answered_by, closed_at)
          VALUES (${holderId}, ${String(peer)}::bigint, ${o.kind ?? 'question'}, ${o.topic ?? 'supervisor'},
                  ${o.status ?? 'open'}, ${o.question ?? 'Savol?'}, ${String(next())}::bigint, ${o.dedupe ?? `d${next()}`},
                  ${o.answer ?? null}, ${o.answeredAt ? sql`now()` : sql`NULL`}, ${o.answeredBy ? holderId : null}::uuid,
                  ${o.closedAt ? sql`now()` : sql`NULL`})`;
    await inRolledBack(async (tx) => {
      const got = {
        complaint: await tryIn(tx, kase({ kind: 'complaint' })),
        handover: await tryIn(tx, kase({ kind: 'handover' })),
        bogusKind: await tryIn(tx, kase({ kind: 'bogus' })),
        topicCapital: await tryIn(tx, kase({ topic: 'Supervisor' })),
        topicOneLetter: await tryIn(tx, kase({ topic: 'a' })),
        topic41: await tryIn(tx, kase({ topic: `a${'b'.repeat(40)}` })),
        topic40: await tryIn(tx, kase({ topic: `a${'b'.repeat(39)}` })),
        bogusStatus: await tryIn(tx, kase({ status: 'bogus' })),
        answeredWithNoTime: await tryIn(tx, kase({ status: 'answered', answer: 'Ha' })),
        timeWithNoPerson: await tryIn(tx, kase({ answeredAt: true })),
        closedWhileOpen: await tryIn(tx, kase({ closedAt: true })),
        blankQuestion: await tryIn(tx, kase({ question: '  ' })),
        question501: await tryIn(tx, kase({ question: 'q'.repeat(501) })),
        question500: await tryIn(tx, kase({ question: 'q'.repeat(500) })),
        emptyAnswer: await tryIn(tx, kase({ answer: '' })),
        answer4097: await tryIn(tx, kase({ answer: 'a'.repeat(4097) })),
        emptyDedupe: await tryIn(tx, kase({ dedupe: '' })),
        dedupe201: await tryIn(tx, kase({ dedupe: 'k'.repeat(201) })),
        dedupe200: await tryIn(tx, kase({ dedupe: 'k'.repeat(200) })),
        openOnce: await tryIn(tx, kase({ dedupe: 'q:same' })),
        openTwice: await tryIn(tx, kase({ dedupe: 'q:same' })),
        answeredBeside: await tryIn(
          tx,
          kase({ dedupe: 'q:same', status: 'answered', answer: 'Ha', answeredAt: true, answeredBy: true }),
        ),
      };
      expect(got).toEqual({
        complaint: 'ok',
        handover: 'ok',
        bogusKind: 'agent_cases_kind_check',
        topicCapital: 'agent_cases_topic_check',
        topicOneLetter: 'agent_cases_topic_check',
        topic41: 'agent_cases_topic_check',
        topic40: 'ok',
        bogusStatus: 'agent_cases_status_check',
        answeredWithNoTime: 'agent_cases_answered_status_check',
        timeWithNoPerson: 'agent_cases_answered_check',
        closedWhileOpen: 'agent_cases_closed_check',
        blankQuestion: 'agent_cases_question_check',
        question501: 'agent_cases_question_check',
        question500: 'ok',
        emptyAnswer: 'agent_cases_answer_check',
        answer4097: 'agent_cases_answer_check',
        emptyDedupe: 'agent_cases_dedupe_check',
        dedupe201: 'agent_cases_dedupe_check',
        dedupe200: 'ok',
        openOnce: 'ok',
        openTwice: 'agent_cases_open_unique',
        answeredBeside: 'ok',
      });
    });
  });

  it('agent_acts: every CHECK by name; the act itself is a closed list in CODE, never a CHECK', async () => {
    const act = (
      o: { act?: string; position?: string; status?: string; idem?: string; input?: string; result?: string; decidedAt?: boolean; doneAt?: boolean } = {},
    ) =>
      sql`INSERT INTO agent_acts (manager_user_id, peer_id, act, position, status, idem_key, input, result, decided_at, done_at)
          VALUES (${holderId}, ${String(next())}::bigint, ${o.act ?? 'ask_owner'}, ${o.position ?? 'ozi'},
                  ${o.status ?? 'asked'}, ${o.idem ?? `k1b-idem-${next()}`}, ${o.input ?? '{}'}::jsonb,
                  ${o.result ?? null}::jsonb, ${o.decidedAt ? sql`now()` : sql`NULL`}, ${o.doneAt ? sql`now()` : sql`NULL`})`;
    const idem = `k1b-dup-${SUFFIX}`;
    await inRolledBack(async (tx) => {
      const got = {
        bogusPosition: await tryIn(tx, act({ position: 'bogus' })),
        doneWithNoTime: await tryIn(tx, act({ status: 'done' })),
        doneWithTime: await tryIn(tx, act({ status: 'done', doneAt: true })),
        bogusStatus: await tryIn(tx, act({ status: 'bogus' })),
        inputArray: await tryIn(tx, act({ input: '[]' })),
        resultArray: await tryIn(tx, act({ result: '[]' })),
        decidedByNobody: await tryIn(tx, act({ decidedAt: true })),
        once: await tryIn(tx, act({ idem })),
        twice: await tryIn(tx, act({ idem })),
        laterAct: await tryIn(tx, act({ act: 'open_code' })),
      };
      expect(got).toEqual({
        bogusPosition: 'agent_acts_position_check',
        doneWithNoTime: 'agent_acts_done_check',
        doneWithTime: 'ok',
        bogusStatus: 'agent_acts_status_check',
        inputArray: 'agent_acts_input_check',
        resultArray: 'agent_acts_result_check',
        decidedByNobody: 'agent_acts_decided_check',
        once: 'ok',
        twice: 'agent_acts_idem_key_key',
        laterAct: 'ok',
      });
    });
  });

  it('agent_action_rights: the key’s shape, the four positions, limits as an object; a stored row moves positionOf', async () => {
    const right = (action: string, position = 'sorab', limits = '{}') =>
      sql`INSERT INTO agent_action_rights (action, position, limits, updated_by)
          VALUES (${action}, ${position}, ${limits}::jsonb, ${holderId})`;
    await inRolledBack(async (tx) => {
      const got = {
        dashed: await tryIn(tx, right('Bad-Key')),
        oneLetter: await tryIn(tx, right('a')),
        sixtyOne: await tryIn(tx, right(`a${'b'.repeat(60)}`)),
        two: await tryIn(tx, right('ab')),
        sixty: await tryIn(tx, right(`a${'c'.repeat(59)}`)),
        bogusPosition: await tryIn(tx, right(`k1b_pos_${SUFFIX}`, 'bogus')),
        limitsArray: await tryIn(tx, right(`k1b_lim_${SUFFIX}`, 'sorab', '[]')),
      };
      expect(got).toEqual({
        dashed: 'agent_action_rights_action_check',
        oneLetter: 'agent_action_rights_action_check',
        sixtyOne: 'agent_action_rights_action_check',
        two: 'ok',
        sixty: 'ok',
        bogusPosition: 'agent_action_rights_position_check',
        limitsArray: 'agent_action_rights_limits_check',
      });

      // A fixed entry is the code's: a stored row is never read for it.
      await tx.execute(right('ask_owner', 'odam'));
      expect(await positionOf('ask_owner', tx)).toBe('ozi');
      // A stored position the entry does not ALLOW reads as the default; an allowed one is the answer.
      await tx.execute(right(K_ASK, 'nazoratda'));
      expect(await positionOf(K_ASK, tx, REG)).toBe('sorab');
      await tx.execute(sql`UPDATE agent_action_rights SET position = 'ozi' WHERE action = ${K_ASK}`);
      expect(await positionOf(K_ASK, tx, REG)).toBe('ozi');
      await tx.execute(sql`UPDATE agent_action_rights SET position = 'odam' WHERE action = ${K_ASK}`);
      expect(await positionOf(K_ASK, tx, REG)).toBe('odam');
    });
    // Rolled back: the pool reads the default again.
    expect(await positionOf(K_ASK, db, REG)).toBe('sorab');
  });

  it('agent_conversation_record: claims a list, goal and next step capped, rev never negative, one row per chat', async () => {
    const record = (peer: bigint, o: { claims?: string; goal?: string; nextStep?: string; rev?: number } = {}) =>
      sql`INSERT INTO agent_conversation_record (manager_user_id, peer_id, claims, goal, next_step, rev)
          VALUES (${holderId}, ${String(peer)}::bigint, ${o.claims ?? '[]'}::jsonb, ${o.goal ?? null}, ${o.nextStep ?? null},
                  ${o.rev ?? 0})`;
    const peer = next();
    await inRolledBack(async (tx) => {
      const got = {
        claimsObject: await tryIn(tx, record(next(), { claims: '{}' })),
        ok: await tryIn(tx, record(peer)),
        goal301: await tryIn(tx, record(next(), { goal: 'g'.repeat(301) })),
        next301: await tryIn(tx, record(next(), { nextStep: 'n'.repeat(301) })),
        revNegative: await tryIn(tx, record(next(), { rev: -1 })),
        sameChat: await tryIn(tx, record(peer)),
      };
      expect(got).toEqual({
        claimsObject: 'agent_conversation_record_claims_check',
        ok: 'ok',
        goal301: 'agent_conversation_record_goal_check',
        next301: 'agent_conversation_record_next_check',
        revNegative: 'agent_conversation_record_rev_check',
        sameChat: 'agent_conversation_record_pkey',
      });
    });
  });

  it('telegram_chat_waits: the kind «agent_case» is admitted beside every older kind, a stranger is not', async () => {
    const wait = (chat: bigint, kind: string) =>
      sql`INSERT INTO telegram_chat_waits (chat_id, kind, payload, armed_at, expires_at)
          VALUES (${String(chat)}::bigint, ${kind}, '{}'::jsonb, now(), now() + interval '10 minutes')`;
    const chat = next();
    await inRolledBack(async (tx) => {
      expect({
        agentCase: await tryIn(tx, wait(chat, 'agent_case')),
        receiptFiles: await tryIn(tx, wait(chat, 'receipt_files')),
        bogus: await tryIn(tx, wait(chat, 'bogus')),
      }).toEqual({ agentCase: 'ok', receiptFiles: 'ok', bogus: 'telegram_chat_waits_kind_check' });
    });
  });

  it('a REAL wait of kind «agent_case»: written to the table, read back after a restart, dropped', async () => {
    const botChat = next();
    const caseId = randomUUID();
    setDurableWaits(true);
    try {
      const before = __waitWriteCount();
      armWait(botChat, 'agent_case', { caseId }, 600_000, nowSec());
      await flushWaitWrites();
      expect(__waitWriteCount()).toBeGreaterThan(before);
      // The count moves even when the table refuses the row — only the row read back proves the CHECK admits it.
      const rows = await db.execute<{ kind: string; case_id: string | null }>(
        sql`SELECT kind, payload->>'caseId' AS case_id FROM telegram_chat_waits WHERE chat_id = ${String(botChat)}::bigint`,
      );
      expect([...rows]).toEqual([{ kind: 'agent_case', case_id: caseId }]);
      __forgetWaitMemory();
      expect(await waitLiveFor('agent_case', 'caseId', [caseId])).toBe(true);
      expect(await waitLiveFor('agent_case', 'caseId', [randomUUID()])).toBe(false);
      armWait(botChat, 'agent_case', { caseId }, 600_000, nowSec());
      dropWait(botChat, 'agent_case');
      await flushWaitWrites();
      const after = await db.execute(sql`SELECT 1 FROM telegram_chat_waits WHERE chat_id = ${String(botChat)}::bigint`);
      expect([...after]).toHaveLength(0);
    } finally {
      setDurableWaits(false);
      __forgetWaitMemory();
      await db.execute(sql`DELETE FROM telegram_chat_waits WHERE chat_id = ${String(botChat)}::bigint`);
    }
  });

  it('the AI assistant’s reader reads none of the four new tables (the allowlist is default-deny)', async () => {
    const rows = await db.execute<{ t: string; ok: boolean }>(sql`
      SELECT t, has_any_column_privilege('gsr_ai_reader', ('public.' || t)::regclass, 'SELECT') AS ok
        FROM unnest(ARRAY['clients', 'agent_cases', 'agent_conversation_record', 'agent_acts', 'agent_action_rights']) AS t`);
    expect(Object.fromEntries([...rows].map((r) => [r.t, r.ok]))).toEqual({
      clients: true,
      agent_cases: false,
      agent_conversation_record: false,
      agent_acts: false,
      agent_action_rights: false,
    });
  });
});

describe('openCase — one open case per key per chat', () => {
  it('opens, finds the open one again under the fold, refuses money and a stranger’s kind or topic', async () => {
    const peer = next();
    const anchor = next();
    const run = await newRun(peer, anchor);
    const seen = new Date(Date.now() - 60_000);

    const first = await openCase(caseInput(peer, anchor, run, `  ${Q}  `, { burstSeenAt: seen }));
    expect(first).toMatchObject({ ok: true, created: true });
    if (!first.ok) throw new Error('unreachable');
    const [row] = await db.select().from(agentCases).where(eq(agentCases.id, first.caseId));
    expect(row).toMatchObject({
      managerUserId: holderId,
      peerId: peer,
      clientId,
      leadId: null,
      kind: 'question',
      topic: 'supervisor',
      status: 'open',
      question: Q,
      anchorTgMessageId: anchor,
      runId: run,
      dedupeKey: questionDedupeKey(Q),
    });
    expect(row!.burstSeenAt?.getTime()).toBe(seen.getTime());

    expect(await openCase(caseInput(peer, next(), run, Q))).toEqual({ ok: true, caseId: first.caseId, created: false });
    expect(await openCase(caseInput(peer, next(), null, Q_VARIANT))).toEqual({ ok: true, caseId: first.caseId, created: false });
    const elsewhere = await openCase(caseInput(next(), next(), null, Q));
    expect(elsewhere).toMatchObject({ ok: true, created: true });
    expect(elsewhere.ok && elsewhere.caseId).not.toBe(first.caseId);

    expect(await openCase(caseInput(peer, anchor, run, Q_MONEY))).toEqual({ ok: false, refusal: 'question_money' });
    expect(await openCase(caseInput(peer, anchor, run, '   '))).toEqual({ ok: false, refusal: 'question_empty' });
    // DELIBERATE EDIT (stage 3a kernel): 'complaint' is a kind now — the refusal is pinned on one no list has.
    expect(await openCase(caseInput(peer, anchor, run, Q, { kind: 'grievance' } as unknown as Partial<OpenCaseInput>))).toEqual({
      ok: false,
      refusal: 'bad_input',
    });
    expect(await openCase(caseInput(peer, anchor, run, Q, { topic: 'Supervisor' } as unknown as Partial<OpenCaseInput>))).toEqual({
      ok: false,
      refusal: 'bad_input',
    });
    expect(await openCase(caseInput(peer, anchor, run, Q, { dedupeKey: '' }))).toEqual({ ok: false, refusal: 'bad_input' });
    expect(await openCase(caseInput(peer, anchor, run, Q, { dedupeKey: 'k'.repeat(201) }))).toEqual({ ok: false, refusal: 'bad_input' });

    // Answered, the key is free again: the same question asked later is a NEW case.
    await db.execute(sql`
      UPDATE agent_cases SET status = 'answered', answered_at = now(), answered_by = ${holderId}, answer = 'Ha'
       WHERE id = ${first.caseId}`);
    const again = await openCase(caseInput(peer, next(), null, Q));
    expect(again).toMatchObject({ ok: true, created: true });
    expect(again.ok && again.caseId).not.toBe(first.caseId);
    expect(await db.select().from(agentCases).where(eq(agentCases.peerId, peer))).toHaveLength(2);
  });

  it('writes on the caller’s transaction (a rolled-back caller leaves nothing), and a race of five opens ONE case', async () => {
    const quiet = next();
    await inRolledBack(async (tx) => {
      expect(await openCase(caseInput(quiet, next(), null, Q), tx)).toMatchObject({ ok: true, created: true });
    });
    expect(await db.select().from(agentCases).where(eq(agentCases.peerId, quiet))).toHaveLength(0);

    const peer = next();
    const input = caseInput(peer, next(), null, Q);
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => openCase(input)));
    expect(outcomes.every((o) => o.ok)).toBe(true);
    const ids = new Set(outcomes.map((o) => (o.ok ? o.caseId : '')));
    expect(ids.size).toBe(1);
    expect(outcomes.filter((o) => o.ok && o.created)).toHaveLength(1);
    expect(await db.select().from(agentCases).where(eq(agentCases.peerId, peer))).toHaveLength(1);
  });
});

describe('performAct — the real entry, ask_owner', () => {
  it('asks once per run: the act is done at once (fixed «ozi»), the case is the chat’s, a double call is the same act', async () => {
    const peer = next();
    const anchor = next();
    const run = await newRun(peer, anchor);
    const chat = chatOf(peer, anchor, run);
    const u1 = randomUUID();

    const done = await performAct('ask_owner', chat, { question: `  ${Q}  `, citedMessageIds: [u1, 'x', u1.toUpperCase(), 42] });
    expect(done).toMatchObject({ ok: true, status: 'done', again: false });
    const actId = actIdOf(done);
    const caseId = done.ok && done.status === 'done' ? String(done.result.caseId) : '';
    expect(done).toEqual({ ok: true, actId, status: 'done', result: { caseId, created: true }, again: false });

    const row = await actRow(actId);
    expect(row).toMatchObject({ act: 'ask_owner', status: 'done', position: 'ozi', caseId, runId: run, error: null });
    expect(row.doneAt).not.toBeNull();
    expect(row.input).toEqual({
      args: { question: Q, citedMessageIds: [u1] },
      chat: { clientId, leadId: null, anchorTgMessageId: anchor.toString(), burstSeenAt: null, runId: run },
    });
    const [kase] = await db.select().from(agentCases).where(eq(agentCases.id, caseId));
    expect(kase).toMatchObject({ peerId: peer, question: Q, status: 'open', runId: run });

    expect(await performAct('ask_owner', chat, { question: Q })).toEqual({
      ok: true,
      actId,
      status: 'done',
      result: { caseId, created: true },
      again: true,
    });

    // Another run asking the same: a second act, the same open case.
    const run2 = await newRun(peer, next());
    const second = await performAct('ask_owner', chatOf(peer, anchor, run2), { question: Q_VARIANT });
    expect(second).toMatchObject({ ok: true, status: 'done', again: false, result: { caseId, created: false } });
    expect(actIdOf(second)).not.toBe(actId);

    expect(await performAct('ask_owner', chat, { question: Q_MONEY })).toEqual({ ok: false, refusal: 'question_money', actId: null });
    expect(await performAct('ask_owner', chat, { question: '   ' })).toEqual({ ok: false, refusal: 'question_empty', actId: null });
    expect(await db.select().from(agentActs).where(eq(agentActs.peerId, peer))).toHaveLength(2);
    expect(await db.select().from(agentCases).where(eq(agentCases.peerId, peer))).toHaveLength(1);
  });
});

describe('performAct / decideAct — the engine on entries this file chooses', () => {
  it('refuses before any row: no entry, no executor, a person’s position, arguments it cannot read', async () => {
    const peer = next();
    const chat = chatOf(peer, next(), null);
    expect(await performAct(`k1b_nope_${SUFFIX}`, chat, { tag: 'a' }, REG)).toEqual({ ok: false, refusal: 'not_an_act', actId: null });
    expect(await performAct(K_BARE, chat, { tag: 'a' }, REG)).toEqual({ ok: false, refusal: 'no_executor', actId: null });
    expect(await performAct(K_NONE, chat, { tag: 'a' }, REG)).toEqual({ ok: false, refusal: 'not_allowed', actId: null });
    expect(await performAct(K_ASK, chat, { tag: 'BAD TAG' }, REG)).toEqual({ ok: false, refusal: 'bad_tag', actId: null });
    expect(await db.select().from(agentActs).where(eq(agentActs.peerId, peer))).toHaveLength(0);
  });

  it('«sorab»: asked and not run; the seat’s speakers alone tap; one tap runs it, audited; a second tap finds it gone', async () => {
    const peer = next();
    const anchor = next();
    const chat = chatOf(peer, anchor, await newRun(peer, anchor));

    const asked = await performAct(K_ASK, chat, { tag: 'sorab-1' }, REG);
    const actId = actIdOf(asked);
    expect(asked).toEqual({ ok: true, actId, status: 'asked', again: false });
    expect(ranTag('sorab-1')).toBe(0);
    expect(await performAct(K_ASK, chat, { tag: 'sorab-1' }, REG)).toEqual({ ok: true, actId, status: 'asked', again: true });

    expect(await decideAct({ id: strangerId }, actId, 'approve', ctx(strangerId), REG)).toEqual({ ok: false, refusal: 'forbidden' });
    expect((await actRow(actId)).status).toBe('asked');

    expect(await decideAct({ id: holderId }, actId, 'approve', ctx(), REG)).toEqual({
      ok: true,
      status: 'done',
      result: { tag: 'sorab-1', done: true },
    });
    expect(ranTag('sorab-1')).toBe(1);
    const row = await actRow(actId);
    expect(row).toMatchObject({ status: 'done', position: 'sorab', decidedBy: holderId, result: { tag: 'sorab-1', done: true } });
    expect(row.decidedAt).not.toBeNull();
    expect(row.doneAt).not.toBeNull();
    const audits = await actAudits(actId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorId: holderId,
      action: 'status_change',
      before: { act: K_ASK, status: 'asked' },
      after: { act: K_ASK, status: 'approved', via: 'ai_act' },
    });

    expect(await decideAct({ id: holderId }, actId, 'approve', ctx(), REG)).toEqual({ ok: false, refusal: 'act_gone', status: 'done' });
    expect(ranTag('sorab-1')).toBe(1);
    expect(await performAct(K_ASK, chat, { tag: 'sorab-1' }, REG)).toEqual({
      ok: true,
      actId,
      status: 'done',
      result: { tag: 'sorab-1', done: true },
      again: true,
    });
  });

  it('«sorab»: a refusal closes it; a precheck the facts no longer pass cancels it at the tap — or refuses it before any row', async () => {
    const peer = next();
    const anchor = next();
    const chat = chatOf(peer, anchor, await newRun(peer, anchor));

    const refusedId = actIdOf(await performAct(K_ASK, chat, { tag: 'sorab-2' }, REG));
    expect(await decideAct({ id: holderId }, refusedId, 'refuse', ctx(), REG)).toEqual({ ok: true, status: 'refused' });
    expect(await performAct(K_ASK, chat, { tag: 'sorab-2' }, REG)).toEqual({ ok: false, refusal: 'refused', actId: refusedId, error: null });
    expect(ranTag('sorab-2')).toBe(0);

    const movedId = actIdOf(await performAct(K_ASK, chat, { tag: 'sorab-3' }, REG));
    gateOpen = false;
    try {
      expect(await decideAct({ id: holderId }, movedId, 'approve', ctx(), REG)).toEqual({
        ok: false,
        refusal: 'cancelled',
        error: 'facts_moved',
      });
      expect(await performAct(K_ASK, chat, { tag: 'sorab-4' }, REG)).toEqual({ ok: false, refusal: 'facts_moved', actId: null });
      // The ledger answers first: an act that already happened is reported as it happened, never judged again.
      expect(await performAct(K_ASK, chat, { tag: 'sorab-2' }, REG)).toEqual({
        ok: false,
        refusal: 'refused',
        actId: refusedId,
        error: null,
      });
    } finally {
      gateOpen = true;
    }
    expect(await actRow(movedId)).toMatchObject({ status: 'cancelled', error: 'facts_moved', decidedBy: holderId });
    const [cancelAudit] = await actAudits(movedId);
    expect(cancelAudit?.after).toEqual({ act: K_ASK, status: 'cancelled', via: 'ai_act', error: 'facts_moved' });
    expect(ranTag('sorab-3') + ranTag('sorab-4')).toBe(0);
    const rows = await db.select().from(agentActs).where(eq(agentActs.peerId, peer));
    expect(rows.map((r) => r.idemKey).filter((k) => k.endsWith(':sorab-4'))).toEqual([]);

    // Approved, the executor says no: the act settles «failed» with its words.
    const failingId = actIdOf(await performAct(K_ASK, chat, { tag: 'sorab-5', outcome: 'refuse' }, REG));
    expect(await decideAct({ id: holderId }, failingId, 'approve', ctx(), REG)).toEqual({
      ok: false,
      refusal: 'failed',
      error: 'executor_said_no',
    });
    expect(await actRow(failingId)).toMatchObject({ status: 'failed', error: 'executor_said_no' });

    expect(await decideAct({ id: holderId }, 'not-a-uuid', 'approve', ctx(), REG)).toEqual({ ok: false, refusal: 'act_gone' });
    expect(await decideAct({ id: holderId }, randomUUID(), 'approve', ctx(), REG)).toEqual({ ok: false, refusal: 'act_gone' });
  });

  it('the tap is compare-and-set: two approvals at once run it ONCE; a refusal that lands first beats a slower approval', async () => {
    const peer = next();
    const anchor = next();
    const chat = chatOf(peer, anchor, await newRun(peer, anchor));

    // His ✅ in Telegram and on the page at once: both read «asked», both pass the precheck, one claims the row.
    const twinId = actIdOf(await performAct(K_TAP, chat, { tag: 'tap-twin' }, REG));
    const twins = await Promise.all([
      decideAct({ id: holderId }, twinId, 'approve', ctx(), REG),
      decideAct({ id: holderId }, twinId, 'approve', ctx(), REG),
    ]);
    expect(ranTag('tap-twin')).toBe(1);
    expect(twins.filter((o) => o.ok)).toEqual([{ ok: true, status: 'done', result: { tag: 'tap-twin', done: true } }]);
    expect(twins.filter((o) => !o.ok)).toMatchObject([{ ok: false, refusal: 'act_gone' }]);
    expect(await actAudits(twinId)).toHaveLength(1);

    // ❌ needs no precheck, so it claims the row while the ✅ is still asking: the act is refused and never runs.
    const raceId = actIdOf(await performAct(K_TAP, chat, { tag: 'tap-race' }, REG));
    const [approved, refusedTap] = await Promise.all([
      decideAct({ id: holderId }, raceId, 'approve', ctx(), REG),
      decideAct({ id: holderId }, raceId, 'refuse', ctx(), REG),
    ]);
    expect(refusedTap).toEqual({ ok: true, status: 'refused' });
    expect(approved).toMatchObject({ ok: false, refusal: 'act_gone' });
    expect(ranTag('tap-race')).toBe(0);
    expect(await actRow(raceId)).toMatchObject({ status: 'refused' });
    expect(await actAudits(raceId)).toHaveLength(1);
  });

  it('«ozi»: a refused or thrown execution settles «failed» once; a race of five runs the act ONCE', async () => {
    const peer = next();
    const anchor = next();
    const chat = chatOf(peer, anchor, await newRun(peer, anchor));

    const refused = await performAct(K_OZI, chat, { tag: 'ozi-1', outcome: 'refuse' }, REG);
    expect(refused).toEqual({ ok: false, refusal: 'failed', actId: actIdOf(refused), error: 'executor_said_no' });
    expect(await actRow(actIdOf(refused))).toMatchObject({ status: 'failed', error: 'executor_said_no', position: 'ozi' });

    const thrown = await performAct(K_OZI, chat, { tag: 'ozi-2', outcome: 'throw' }, REG);
    const thrownId = actIdOf(thrown);
    expect(thrown).toEqual({ ok: false, refusal: 'failed', actId: thrownId, error: 'threw: kaput' });
    expect(await performAct(K_OZI, chat, { tag: 'ozi-2', outcome: 'throw' }, REG)).toEqual({
      ok: false,
      refusal: 'failed',
      actId: thrownId,
      error: 'threw: kaput',
    });
    expect(ranTag('ozi-2')).toBe(1);

    const race = await Promise.all(Array.from({ length: 5 }, () => performAct(K_OZI, chat, { tag: 'ozi-race' }, REG)));
    expect(ranTag('ozi-race')).toBe(1);
    expect(race.every((o) => o.ok)).toBe(true);
    expect(new Set(race.map((o) => o.actId)).size).toBe(1);
    const firsts = race.filter((o) => o.ok && !o.again);
    expect(firsts).toHaveLength(1);
    expect(firsts[0]).toMatchObject({ status: 'done', result: { tag: 'ozi-race', done: true } });
    expect(race.filter((o) => o.ok && o.again).every((o) => o.ok && (o.status === 'working' || o.status === 'done'))).toBe(true);
  });
});

describe('setActionRight — the one writer of a right', () => {
  it('the door, the entry’s own positions, the no-op save, the audit; the position moves what performAct does', async () => {
    expect(await rejection(setActionRight(nonGovernor(), K_RIGHT, 'ozi', ctx(), REG))).toBe('forbidden');
    expect(await rejection(setActionRight(superAdmin(), `k1b_nope_${SUFFIX}`, 'ozi', ctx(), REG))).toBe('unknown_act');
    expect(await rejection(setActionRight(superAdmin(), 'ask_owner', 'odam', ctx(), REG))).toBe('fixed');
    expect(await rejection(setActionRight(superAdmin(), K_NONE, 'ozi', ctx(), REG))).toBe('not_allowed');
    expect(await rejection(setActionRight(superAdmin(), K_RIGHT, 'bogus', ctx(), REG))).toBe('not_allowed');
    expect(await db.select().from(agentActionRights).where(inArray(agentActionRights.action, [K_RIGHT, K_NONE]))).toHaveLength(0);
    expect(await rightAudits()).toHaveLength(0);

    expect(await setActionRight(superAdmin(), K_RIGHT, 'ozi', ctx(), REG)).toBe('ozi');
    const [stored] = await db.select().from(agentActionRights).where(eq(agentActionRights.action, K_RIGHT));
    expect(stored).toMatchObject({ position: 'ozi', updatedBy: holderId, limits: {} });
    const [firstAudit] = await rightAudits();
    expect(firstAudit).toMatchObject({
      actorId: holderId,
      action: 'update',
      before: { action: K_RIGHT, position: null },
      after: { action: K_RIGHT, position: 'ozi' },
    });
    expect(await setActionRight(superAdmin(), K_RIGHT, 'ozi', ctx(), REG)).toBe('ozi');
    expect(await rightAudits()).toHaveLength(1);

    const peer = next();
    const anchor = next();
    const chat = chatOf(peer, anchor, await newRun(peer, anchor));
    expect(await positionOf(K_RIGHT, db, REG)).toBe('ozi');
    expect(await performAct(K_RIGHT, chat, { tag: 'right-1' }, REG)).toMatchObject({ ok: true, status: 'done', again: false });

    __pretendAgentEngineBehind();
    try {
      expect(await positionOf(K_RIGHT, db, REG)).toBe('sorab');
      expect(await performAct(K_RIGHT, chat, { tag: 'right-behind' }, REG)).toEqual({ ok: false, refusal: 'server_behind', actId: null });
      expect(await rejection(setActionRight(superAdmin(), K_RIGHT, 'sorab', ctx(), REG))).toBe('not_ready');
    } finally {
      __forgetAgentEngineReady();
    }
    expect(await positionOf(K_RIGHT, db, REG)).toBe('ozi');

    expect(await setActionRight(superAdmin(), K_RIGHT, 'sorab', ctx(), REG)).toBe('sorab');
    const [moved] = await rightAudits();
    expect(moved).toMatchObject({ before: { action: K_RIGHT, position: 'ozi' }, after: { action: K_RIGHT, position: 'sorab' } });
    expect(await performAct(K_RIGHT, chat, { tag: 'right-2' }, REG)).toMatchObject({ ok: true, status: 'asked', again: false });

    expect(await setActionRight(superAdmin(), K_RIGHT, 'odam', ctx(), REG)).toBe('odam');
    expect(await performAct(K_RIGHT, chat, { tag: 'right-3' }, REG)).toEqual({ ok: false, refusal: 'not_allowed', actId: null });

    // «Nazoratda»: done at once like «O'zi», and the row says a person is to see it after.
    expect(await setActionRight(superAdmin(), K_RIGHT, 'nazoratda', ctx(), REG)).toBe('nazoratda');
    const watched = await performAct(K_RIGHT, chat, { tag: 'right-4' }, REG);
    expect(watched).toMatchObject({ ok: true, status: 'done', again: false });
    expect(await actRow(actIdOf(watched))).toMatchObject({ status: 'done', position: 'nazoratda' });

    const rows = await db.select().from(agentActs).where(eq(agentActs.peerId, peer));
    expect(rows.map((r) => r.idemKey.split(':').at(-1)).sort()).toEqual(['right-1', 'right-2', 'right-4']);
    expect(await rightAudits()).toHaveLength(4);
    expect(ranTag('right-1') + ranTag('right-2') + ranTag('right-3') + ranTag('right-4') + ranTag('right-behind')).toBe(2);
  });

  it('two saves at once are serialised: the later save’s «before» is the earlier one’s «after», and the row is the later', async () => {
    const before = (await rightAudits()).length;
    const saved = await Promise.all([
      setActionRight(superAdmin(), K_RIGHT, 'ozi', ctx(), REG),
      setActionRight(superAdmin(), K_RIGHT, 'sorab', ctx(), REG),
    ]);
    expect(saved.sort()).toEqual(['ozi', 'sorab']);
    const audits = await rightAudits();
    expect(audits).toHaveLength(before + 2);
    const [later, earlier] = audits as [(typeof audits)[number], (typeof audits)[number]];
    expect((later.before as { position: string }).position).toBe((earlier.after as { position: string }).position);
    expect((earlier.before as { position: string }).position).toBe('nazoratda');
    const [row] = await db.select().from(agentActionRights).where(eq(agentActionRights.action, K_RIGHT));
    expect(row?.position).toBe((later.after as { position: string }).position);
  });
});

describe('cleanup (#183) — the rights table is configuration', () => {
  it('this file’s rights rows are gone and the table is what it was before the file', async () => {
    await db.delete(agentActionRights).where(inArray(agentActionRights.action, FIXTURE_KEYS));
    expect(await rightsTable()).toEqual(rightsBefore);
  });
});
