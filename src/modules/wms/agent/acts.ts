import { handOverExecutor, isHandoverKind } from './handover-ask';
import { createHash } from 'node:crypto';
import { and, eq, gte, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { isUuidShaped } from '../../platform/audit/fields';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentActionRights, agentActionSteps, agentActs, agentCases, agentConversations } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { caseQuestionRefusal, closeActCase, COMPLAINT_DEDUPE_KEY, foldQuestion, questionDedupeKey, type OpenCaseRefusal } from './cases';
import { AGENT_CONFIG_AUDIT_ID, agentEngineReady, agentEngineReadyOn, agentReadyTextsReady, mayGovernAgent } from './config';
import { landedOpenCode, openCode } from './open-code';
import { ROUTE_LABELS, TOOL_LABELS } from './routing';
import { maySpeakForSeat } from './speakers';
import { honourQuoteExecutor } from './told-low';

/**
 * What the machine DOES — as opposed to what it says (stage 1b §4.0, «acts before speech»): one registry `ACTS`, one
 * ledger `agent_acts` (0159) and ONE executor, `performAct` for the machine and `decideAct` for a person's tap. Every
 * later stage adds an ENTRY here (1c `open_code`, 2b `hear_voice`, 3a `relay_answer`, part 4 `honour_quote`), never a
 * second list: what each act may do alone is its RIGHT, one row of `agent_action_rights` under the act's own key,
 * read by `positionOf` and written by `setActionRight` alone.
 *
 * The four positions (design §4, his rights per action): `ozi` — O‘zi, the machine does it; `nazoratda` —
 * Nazoratda, it does it and a person sees it after; `sorab` — So‘rab, it asks a person and does it on his tap;
 * `odam` — Faqat odam, it never does it (a missing row reads `odam`: today's behaviour, and a migration never flips
 * a choice he stored).
 *
 * An entry is {label key, the positions its row ALLOWS, the default} plus an OPTIONAL executor half — 2b's
 * `hear_voice` is a right with nothing to execute (no card, no tap: the ears read its position), and it is still an
 * entry so the «Huquqlar» list draws it. What `tests/unit/agent-acts.test.ts` demands: an entry that allows `sorab`
 * carries an executor (a person's tap runs it) — `relay_answer` alone is exempt, its tap is the relay draft's own ✅ —, every entry's label is in all four bundles, a fixed entry allows its
 * default alone, and every key `performAct` is called with in `src/` is an entry here.
 */

export const ACT_POSITIONS = ['ozi', 'nazoratda', 'sorab', 'odam'] as const;
export type ActPosition = (typeof ACT_POSITIONS)[number];

export function isActPosition(raw: string): raw is ActPosition {
  return (ACT_POSITIONS as readonly string[]).includes(raw);
}

export const ACT_STATUSES = ['asked', 'approved', 'done', 'refused', 'cancelled', 'failed'] as const;
export type ActStatus = (typeof ACT_STATUSES)[number];

/** The chat an act is done in, and the run that asked for it (null: a later stage's act from code). */
export interface ActChat {
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
  anchorTgMessageId: bigint;
  burstSeenAt: Date | null;
  runId: string | null;
}

export type ActCheck = { ok: true } | { ok: false; refusal: string };

export type ActRun =
  | { ok: true; result: Record<string, unknown>; caseId?: string | null }
  | { ok: false; refusal: string };

/**
 * One act, parsed: its stored arguments and the three things the executor does with them, closed over the TYPED
 * input (so the registry holds one shape for every act). `parse` MUST accept its own `args` — `decideAct` re-parses
 * the stored row at a tap, and `tests/unit/agent-acts.test.ts` holds every executor to `parse(parse(x).args)`.
 */
export interface ParsedAct {
  args: Record<string, unknown>;
  /** What makes a double call ONE act (`agent_acts.idem_key`, plain UNIQUE — a row under it answers as it stands). */
  idemKey(chat: ActChat): string;
  /** Facts as data, asked before the ledger row is written and again at a tap. Refused here = no row. */
  precheck(chat: ActChat, handle: Db | Tx): Promise<ActCheck>;
  /**
   * Does it. Called OUTSIDE any transaction and owns its own (1c's `winLead` must never be wrapped, #714); must be
   * idempotent on the act — a key of its own (`openCase`'s dedupe key, `winLead`'s token from the act id).
   */
  execute(chat: ActChat, actId: string, choice: ActChoice): Promise<ActRun>;
  /**
   * What the CARD must settle before the act may run — asked at the tap, before anything moves. A refusal here leaves
   * the act `asked`: the press was not a decision yet (1c: the phone already has a client, and the card must say so).
   */
  choose?(chat: ActChat, choice: ActChoice, handle: Db | Tx): Promise<ActCheck>;
}

/**
 * Which button approved it: the plain ✅, «baribir» over the duplicates the card listed (`tail` names that list), or
 * «biriktirish» to one of them (`tail` is the end of that client's id).
 */
export interface ActChoice {
  mode: 'plain' | 'confirm' | 'attach';
  tail: string | null;
}

export const PLAIN_CHOICE: ActChoice = { mode: 'plain', tail: null };

export interface ActExecutor {
  parse(raw: unknown): { ok: true; act: ParsedAct } | { ok: false; refusal: string };
}

export interface ActSpec {
  /** The «Huquqlar» row's label (`agentAi.acts.<key>`, all four bundles). */
  labelKey: string;
  /** The positions the row ALLOWS — the select offers these and `setActionRight` refuses any other. */
  positions: readonly ActPosition[];
  /** Positions the page SHOWS and nobody may pick yet: what they do is built and waits for its day. */
  later?: readonly ActPosition[];
  /** Done alone only on the CUSTOMER's own word: the machine's call always leaves the act `asked` (code-alone.ts). */
  customerSays?: true;
  /** What a missing (or stale) row reads. */
  default: ActPosition;
  /** The position is the code's, never a row's (and the list does not draw it). */
  fixed?: true;
  executor?: ActExecutor;
}

export type ActRegistry = Readonly<Record<string, ActSpec>>;

/** Tests alone open what the page only shows, to prove it before anybody may pick it. */
let laterOpen = false;
export function __openLaterPositions(on: boolean): void {
  laterOpen = on;
}

function allows(spec: ActSpec, position: ActPosition): boolean {
  return spec.positions.includes(position) || (laterOpen && spec.later?.includes(position) === true);
}

/** The cap of message ids an act carries in its arguments (a citation list, never a transcript). */
const CITED_MAX = 20;

/** `taken_over`: a person took the chat with 🙋 — what it lacks is his to know now, and he is asked nothing about it. */
/** `identity`: the question asks about this customer's own cargo or money and the chat has not proved whose it is (3a). */
export type AskOwnerRefusal = Exclude<OpenCaseRefusal, 'server_behind'> | 'taken_over' | 'identity';

/**
 * `ask_owner` — the model's question to a person (§4 P2), a TOOL inside the run whose result the reply may rely on.
 * Position FIXED `ozi`: the question always goes; whether it may be answered by the machine is no right of the
 * customer's to hold. The case it opens is keyed by the folded question per CHAT (`questionDedupeKey`), the act by
 * the RUN as well — two runs asking the same are two acts and one case.
 */
const askOwner: ActExecutor = {
  parse(raw) {
    const r = (raw ?? {}) as { question?: unknown; citedMessageIds?: unknown; topic?: unknown };
    const question = typeof r.question === 'string' ? r.question.trim() : '';
    const refusal = caseQuestionRefusal(question);
    if (refusal) return { ok: false, refusal };
    const cited = Array.isArray(r.citedMessageIds)
      ? [...new Set(r.citedMessageIds.filter(isUuidShaped).map((id) => id.toLowerCase()))].slice(0, CITED_MAX)
      : [];
    // The topic (3a) is in the arguments only when it was said: with the routing off the row is 1b's, field for field.
    const label = [...ROUTE_LABELS, ...TOOL_LABELS].find((l) => l === r.topic);
    const args = { question, citedMessageIds: cited, ...(label ? { topic: label } : {}) };
    return {
      ok: true,
      act: {
        args,
        idemKey: (chat) =>
          `ask_owner:${chat.managerUserId}:${chat.peerId}:${chat.runId ?? `a${chat.anchorTgMessageId}`}:${md5(foldQuestion(question))}`,
        // The run asked «is this chat a person's» before its first call to the model; the 🙋 that came while the model was
        // thinking has already closed the chat's questions (cases `closeCasesOfTakenChat`). One opened after it stood
        // open for ever: its card in the hands of whoever took the chat, and with the deputy fifteen minutes later.
        async precheck(chat, handle): Promise<{ ok: true } | { ok: false; refusal: AskOwnerRefusal }> {
          const [conv] = await handle
            .select({ humanUntil: agentConversations.humanUntil })
            .from(agentConversations)
            .where(and(eq(agentConversations.managerUserId, chat.managerUserId), eq(agentConversations.peerId, chat.peerId)));
          const taken = conv?.humanUntil != null && conv.humanUntil.getTime() > Date.now();
          return taken ? { ok: false, refusal: 'taken_over' } : { ok: true };
        },
        async execute(chat) {
          // A complaining chat asks no colleague (stage 3a P5-7): the model hears the complaint is with the pair.
          // Dynamic, like every step whose modules are not this one's to load.
          const { complaintForQuestion } = await import('./complaint-case');
          const complaint = await complaintForQuestion(chat, { question, citedMessageIds: cited });
          if (complaint) return { ok: true, result: { ...complaint }, caseId: complaint.caseId };
          // Whom it goes to is judged there (stage 3a P1); with the routing off it is 1b's case, to the pair.
          const { openAskedCase } = await import('./case-open');
          const opened = await openAskedCase(chat, { question, label: label ?? 'other', citedMessageIds: cited });
          if (!opened.ok) return { ok: false, refusal: opened.refusal };
          return { ok: true, result: { caseId: opened.caseId, created: opened.created }, caseId: opened.caseId };
        },
      },
    };
  },
};

/**
 * THE registry. 1b's one entry; 1c adds `open_code`, 2b `hear_voice` (no executor), 3a `relay_answer`. A stored key
 * is never renamed (`agent_acts.act` and `agent_action_rights.action` hold it). An executor of ANOTHER module is reached
 * at the call, never read here: open-code.ts → cases.ts → … → this file is a circle, and whoever loads it from that side
 * met `openCode` before it existed (`tests/unit/agent-acts-load.test.ts`).
 */
export const ACTS = {
  ask_owner: { labelKey: 'askOwner', positions: ['ozi'], default: 'ozi', fixed: true, executor: askOwner },
  /**
   * A colleague's answer carried to the customer (3a P2, his 3a). No executor: the answer is carried by the relay's own
   * draft, and in `sorab` the tap that runs it is that draft card's ✅ — a second card beside it would ask one thing twice.
   */
  relay_answer: { labelKey: 'relayAnswer', positions: ['nazoratda', 'sorab'], default: 'nazoratda' },
  // «Nazoratda» is built (stage 5 P1) and opens once real codes have gone out through «So‘rab»: move it to `positions`.
  open_code: { labelKey: 'openCode', positions: ['sorab', 'odam'], later: ['nazoratda'], customerSays: true, default: 'odam', executor: { parse: (raw) => openCode.parse(raw) } },
  // Stage 4 P4: a told price the recalculation passed by a few dollars is kept (told-low). Done and reported, or a
  // person's — never `sorab`: the customer is told nothing, so there is nothing for a tap to hold back.
  honour_quote: { labelKey: 'honourQuote', positions: ['ozi', 'nazoratda', 'odam'], default: 'nazoratda', executor: { parse: (raw) => honourQuoteExecutor.parse(raw) } },
  /**
   * A request a PERSON must carry out — a call-back, a pickup at the factory, buying on the customer's behalf (3a P3):
   * a colleague gets a task. Never `sorab`: the task itself is a person's to take or refuse, a tap before it asks twice.
   */
  hand_over: { labelKey: 'handOver', positions: ['ozi', 'nazoratda', 'odam'], default: 'ozi', executor: { parse: (raw) => handOverExecutor.parse(raw) } },
} as const satisfies ActRegistry;

export type ActKey = keyof typeof ACTS;

/** The engine's own refusals — an executor's codes (its `parse`, `precheck` and `execute`) travel beside them. */
export const ACT_ENGINE_REFUSALS = [
  'server_behind',
  'not_an_act',
  'no_executor',
  'not_allowed',
  'refused',
  'cancelled',
  'failed',
] as const;
export type ActEngineRefusal = (typeof ACT_ENGINE_REFUSALS)[number];

export type ActOutcome =
  | { ok: true; actId: string; status: 'done'; result: Record<string, unknown>; again: boolean }
  | { ok: true; actId: string; status: 'asked'; again: boolean }
  /** A row under the key is APPROVED and not yet settled — a concurrent call is doing it now. */
  | { ok: true; actId: string; status: 'working'; again: true }
  | { ok: false; refusal: string; actId: string | null; error?: string | null };

type ActRow = typeof agentActs.$inferSelect;

/**
 * The position an act stands at: a fixed entry's own; else the stored row when the entry ALLOWS it; else the
 * default (a missing row, a row a later list no longer allows, a server one migration behind). On the caller's
 * handle — safe inside a transaction (#714).
 */
export async function positionOf(key: string, handle: Db | Tx = db, registry: ActRegistry = ACTS): Promise<ActPosition> {
  const spec = registry[key];
  if (!spec) return 'odam';
  if (spec.fixed) return spec.default;
  if (!(await agentEngineReadyOn(handle))) return spec.default;
  const [row] = await handle
    .select({ position: agentActionRights.position })
    .from(agentActionRights)
    .where(eq(agentActionRights.action, key))
    .limit(1);
  const stored = row?.position;
  return stored !== undefined && isActPosition(stored) && allows(spec, stored) ? stored : spec.default;
}

/**
 * The machine asks to do an act. In order: the engine's probe → the entry → its executor → its position (`odam`
 * refused, no row) → the arguments → a row already under the act's key answers AS IT STANDS (a double call is one
 * act) → the precheck (refused = no row) → the ledger row: `asked` under `sorab` (the caller draws the card and a
 * person's tap runs it), `approved` under `ozi`/`nazoratda`, executed at once and settled `done` or `failed`.
 * Never inside a transaction: the executor owns its own (`ParsedAct.execute`).
 */
export async function performAct(
  key: string,
  chat: ActChat,
  raw: unknown,
  registry: ActRegistry = ACTS,
): Promise<ActOutcome> {
  if (!(await agentEngineReady())) return refused('server_behind');
  const spec = registry[key];
  if (!spec) return refused('not_an_act');
  if (!spec.executor) return refused('no_executor');
  const position = await positionOf(key, db, registry);
  if (position === 'odam') return refused('not_allowed');
  const parsed = spec.executor.parse(raw);
  if (!parsed.ok) return refused(parsed.refusal);
  const act = parsed.act;
  const idemKey = act.idemKey(chat);
  const stored = await actByKey(idemKey);
  if (stored) return outcomeOf(stored);
  const check = await act.precheck(chat, db);
  if (!check.ok) return refused(check.refusal);
  const status: ActStatus = position === 'sorab' || spec.customerSays ? 'asked' : 'approved';
  const [row] = await db
    .insert(agentActs)
    .values({
      managerUserId: chat.managerUserId,
      peerId: chat.peerId,
      act: key,
      position,
      status,
      idemKey,
      input: { args: act.args, chat: storedChat(chat) },
      runId: chat.runId,
    })
    .onConflictDoNothing({ target: agentActs.idemKey })
    .returning({ id: agentActs.id });
  if (!row) {
    // A concurrent call wrote the key between our read and our insert: its row is the act.
    const won = await actByKey(idemKey);
    return won ? outcomeOf(won) : refused('failed');
  }
  if (status === 'asked') return { ok: true, actId: row.id, status: 'asked', again: false };
  return settle(row.id, act, chat);
}

export type DecideActRefusal = 'server_behind' | 'act_gone' | 'forbidden' | 'not_an_act' | 'no_executor';

export type DecideActOutcome =
  | { ok: true; status: 'refused' }
  | { ok: true; status: 'done'; result: Record<string, unknown> }
  /** `choose`: the act still stands `asked` — the presser must first pick between what the card now shows. */
  | { ok: false; refusal: 'cancelled' | 'failed' | 'choose'; error: string }
  /** `status`: what the act is now, when it is no longer `asked` — said in words by the card. */
  | { ok: false; refusal: DecideActRefusal; status?: ActStatus };

/**
 * A person's tap on an act the machine ASKED for (`sorab`). The door is the seat's speakers' (`maySpeakForSeat` —
 * the account or the supervisor pair, §5); only an `asked` row moves, by compare-and-set, so a second tap — his and
 * a colleague's at once — finds it gone. `refuse` closes it. `approve` re-parses the stored arguments and asks the
 * precheck AGAIN (the facts may have moved since the card was drawn — a failure cancels the act in words), claims
 * the row `approved`, then executes outside any transaction and settles it. Each person's decision is audited
 * (`via: 'ai_act'`); the executor's own writes audit themselves.
 */
export async function decideAct(
  actor: { id: string },
  actId: string,
  verdict: 'approve' | 'refuse',
  ctx: AuditContext,
  registry: ActRegistry = ACTS,
  choice: ActChoice = PLAIN_CHOICE,
): Promise<DecideActOutcome> {
  if (!(await agentEngineReady())) return { ok: false, refusal: 'server_behind' };
  if (!isUuidShaped(actId)) return { ok: false, refusal: 'act_gone' };
  const [row] = await db.select().from(agentActs).where(eq(agentActs.id, actId)).limit(1);
  if (!row) return { ok: false, refusal: 'act_gone' };
  if (!(await maySpeakForSeat(actor.id, row.managerUserId))) return { ok: false, refusal: 'forbidden' };
  if (row.status !== 'asked') return { ok: false, refusal: 'act_gone', status: asStatus(row.status) };
  const spec = registry[row.act];
  if (!spec) return { ok: false, refusal: 'not_an_act' };
  if (!spec.executor) return { ok: false, refusal: 'no_executor' };
  if (verdict === 'refuse') {
    const moved = await moveAsked(actor.id, row, 'refused', null, ctx);
    return moved ? { ok: true, status: 'refused' } : { ok: false, refusal: 'act_gone' };
  }
  const chat = chatOfRow(row);
  const parsed = spec.executor.parse(argsOf(row));
  const check = parsed.ok ? await parsed.act.precheck(chat, db) : ({ ok: false, refusal: parsed.refusal } as const);
  if (!parsed.ok || !check.ok) {
    const error = !check.ok ? check.refusal : 'bad_input';
    const moved = await moveAsked(actor.id, row, 'cancelled', error, ctx);
    return moved ? { ok: false, refusal: 'cancelled', error } : { ok: false, refusal: 'act_gone' };
  }
  const chosen = (await parsed.act.choose?.(chat, choice, db)) ?? ({ ok: true } as const);
  if (!chosen.ok) return { ok: false, refusal: 'choose', error: chosen.refusal };
  if (!(await moveAsked(actor.id, row, 'approved', null, ctx))) return { ok: false, refusal: 'act_gone' };
  const settled = await settle(row.id, parsed.act, chat, choice);
  if (settled.ok && settled.status === 'done') return { ok: true, status: 'done', result: settled.result };
  return { ok: false, refusal: 'failed', error: (!settled.ok && settled.error) || 'failed' };
}

export type ActionRightRefusal = 'not_ready' | 'forbidden' | 'unknown_act' | 'fixed' | 'not_allowed';

export class ActionRightError extends Error {
  constructor(public readonly code: ActionRightRefusal) {
    super(code);
  }
}

/**
 * The ONE writer of `agent_action_rights`: an act's position, set on the «Huquqlar» list (1c) and, from 3b, on its
 * page. The door is `mayGovernAgent` — the predicate ⟨1a⟩ extracted from `setAgentSeat`, CALLED, never a role restated
 * (design §11.2). Only a position the entry ALLOWS; a fixed entry has no row. `limits` is not this writer's. A save
 * that changes nothing writes nothing (#502). Audited under the agent's config id.
 */
export async function setActionRight(
  actor: { id: string; roles: readonly string[] },
  key: string,
  position: string,
  ctx: AuditContext,
  registry: ActRegistry = ACTS,
): Promise<ActPosition> {
  if (!mayGovernAgent(actor)) throw new ActionRightError('forbidden');
  const spec = registry[key];
  if (!spec) throw new ActionRightError('unknown_act');
  if (spec.fixed) throw new ActionRightError('fixed');
  if (!isActPosition(position) || !allows(spec, position)) throw new ActionRightError('not_allowed');
  // Read BEFORE the transaction: the probe reaches the pool.
  if (!(await agentEngineReady())) throw new ActionRightError('not_ready');
  const steps = await agentReadyTextsReady();
  return db.transaction(async (tx) => {
    await lockRight(tx, key);
    const [before] = await tx
      .select({ position: agentActionRights.position })
      .from(agentActionRights)
      .where(eq(agentActionRights.action, key));
    if (before?.position === position) return position;
    await tx
      .insert(agentActionRights)
      .values({ action: key, position, updatedBy: actor.id })
      .onConflictDoUpdate({
        target: agentActionRights.action,
        set: { position, updatedBy: actor.id, updatedAt: sql`now()` },
      });
    // His own choice answers a step-down: from here the row is what he said, and mistakes are counted anew.
    if (steps) await closeStep(tx, key, actor.id);
    await writeAudit(tx, ctx, {
      entityType: 'agent_action_rights',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { action: key, position: before?.position ?? null },
      after: { action: key, position },
    });
    return position;
  });
}

async function lockRight(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`agent_action_rights:${key}`}))`);
}

const openStepOf = (key: string) => and(eq(agentActionSteps.action, key), isNull(agentActionSteps.restoredAt));

async function closeStep(tx: Tx, key: string, by: string): Promise<void> {
  await tx.update(agentActionSteps).set({ restoredBy: by, restoredAt: sql`clock_timestamp()` }).where(openStepOf(key));
}

export type StepDownReason = 'mistakes' | 'single_mistake';

export interface StepEvidence {
  draftId: string;
  source: string;
  at: string;
}

/**
 * The machine takes a right back from ITSELF (stage 3b §4.6): the action moves to «So‘rab», and what it stood on is
 * kept for the restore button. Never upwards, and nothing where the action already waits for a person or its list has
 * no «So‘rab». `authorId` fills the row's author when nobody had chosen (the column asks for a person); who really
 * moved it is the audit row's null actor and the step itself. False: there was nothing to take back.
 */
export async function stepDownRight(
  input: { key: string; authorId: string; reason: StepDownReason; evidence: StepEvidence[] },
  registry: ActRegistry,
): Promise<boolean> {
  const { key } = input;
  const spec = registry[key];
  if (!spec || spec.fixed || !spec.positions.includes('sorab')) return false;
  if (!(await agentReadyTextsReady())) return false;
  return db.transaction(async (tx) => {
    await lockRight(tx, key);
    const [row] = await tx
      .select({ position: agentActionRights.position, updatedBy: agentActionRights.updatedBy })
      .from(agentActionRights)
      .where(eq(agentActionRights.action, key));
    const stored = row && isActPosition(row.position) && spec.positions.includes(row.position) ? row.position : null;
    const from = stored ?? spec.default;
    if (from === 'sorab' || from === 'odam') return false;
    await tx
      .insert(agentActionRights)
      .values({ action: key, position: 'sorab', updatedBy: row?.updatedBy ?? input.authorId })
      .onConflictDoUpdate({ target: agentActionRights.action, set: { position: 'sorab', updatedAt: sql`now()` } });
    await closeStep(tx, key, input.authorId);
    await tx.insert(agentActionSteps).values({
      action: key,
      fromPosition: from,
      hadChoice: stored !== null,
      toPosition: 'sorab',
      reason: input.reason,
      evidence: input.evidence,
    });
    await writeAudit(tx, { actorId: null }, {
      entityType: 'agent_action_rights',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { action: key, position: stored },
      after: { action: key, position: 'sorab', by: 'machine', stepReason: input.reason },
    });
    return true;
  });
}

/**
 * «Qaytarish» — his answer to a step-down: the action stands exactly where it stood, a row he never wrote included
 * (it is removed, so a later default still reaches it). False: nothing was stepped down, or a colleague answered first.
 */
export async function restoreRight(
  actor: { id: string; roles: readonly string[] },
  key: string,
  ctx: AuditContext,
  registry: ActRegistry,
): Promise<boolean> {
  if (!mayGovernAgent(actor)) throw new ActionRightError('forbidden');
  const spec = registry[key];
  if (!spec) throw new ActionRightError('unknown_act');
  if (!(await agentReadyTextsReady())) throw new ActionRightError('not_ready');
  return db.transaction(async (tx) => {
    await lockRight(tx, key);
    const [step] = await tx.select().from(agentActionSteps).where(openStepOf(key));
    if (!step) return false;
    const back = isActPosition(step.fromPosition) && spec.positions.includes(step.fromPosition) ? step.fromPosition : null;
    if (step.hadChoice && back !== null) {
      await tx
        .update(agentActionRights)
        .set({ position: back, updatedBy: actor.id, updatedAt: sql`now()` })
        .where(eq(agentActionRights.action, key));
    } else {
      await tx.delete(agentActionRights).where(eq(agentActionRights.action, key));
    }
    await closeStep(tx, key, actor.id);
    await writeAudit(tx, ctx, {
      entityType: 'agent_action_rights',
      entityId: AGENT_CONFIG_AUDIT_ID,
      action: 'update',
      before: { action: key, position: 'sorab' },
      after: { action: key, position: step.hadChoice ? back : null, by: 'restore' },
    });
    return true;
  });
}

function refused(refusal: string): ActOutcome {
  return { ok: false, refusal, actId: null };
}

function md5(text: string): string {
  return createHash('md5').update(text).digest('hex');
}

async function actByKey(idemKey: string): Promise<ActRow | undefined> {
  const [row] = await db.select().from(agentActs).where(eq(agentActs.idemKey, idemKey)).limit(1);
  return row;
}

function asStatus(raw: string): ActStatus {
  return (ACT_STATUSES as readonly string[]).includes(raw) ? (raw as ActStatus) : 'failed';
}

/** A row already under the key, read as the call's outcome: `again` — the caller did not cause it. */
function outcomeOf(row: ActRow): ActOutcome {
  switch (asStatus(row.status)) {
    case 'done':
      return { ok: true, actId: row.id, status: 'done', result: objectOf(row.result), again: true };
    case 'asked':
      return { ok: true, actId: row.id, status: 'asked', again: true };
    case 'approved':
      return { ok: true, actId: row.id, status: 'working', again: true };
    case 'refused':
      return { ok: false, refusal: 'refused', actId: row.id, error: row.error };
    case 'cancelled':
      return { ok: false, refusal: 'cancelled', actId: row.id, error: row.error };
    case 'failed':
      return { ok: false, refusal: 'failed', actId: row.id, error: row.error };
  }
}

/**
 * Execute an APPROVED act and settle its row: `done` with the result (and the case it opened), or `failed` with
 * the executor's refusal code or the exception's first words. Both settles are compare-and-set on `approved`, so a
 * row something else settled meanwhile is never written over.
 */
async function settle(actId: string, act: ParsedAct, chat: ActChat, choice: ActChoice = PLAIN_CHOICE): Promise<ActOutcome> {
  let ran: ActRun;
  try {
    ran = await act.execute(chat, actId, choice);
  } catch (err) {
    logger.error({ err, actId }, '[agent] act failed');
    ran = { ok: false, refusal: `threw: ${String((err as Error)?.message ?? err).slice(0, 200)}` };
  }
  if (ran.ok) {
    const caseId = ran.caseId ?? null;
    await db
      .update(agentActs)
      .set({ status: 'done', result: ran.result, doneAt: sql`now()`, ...(caseId ? { caseId } : {}) })
      .where(and(eq(agentActs.id, actId), eq(agentActs.status, 'approved')));
    return { ok: true, actId, status: 'done', result: ran.result, again: false };
  }
  await db
    .update(agentActs)
    .set({ status: 'failed', error: ran.refusal })
    .where(and(eq(agentActs.id, actId), eq(agentActs.status, 'approved')));
  return { ok: false, refusal: 'failed', actId, error: ran.refusal };
}

/** The question went to the customer himself: the act waits for his word, and `confirm` is how it is known again. */
export async function awaitCustomer(actId: string): Promise<void> {
  await db
    .update(agentActs)
    .set({ input: sql`${agentActs.input} || '{"confirm":{}}'::jsonb` })
    .where(and(eq(agentActs.id, actId), eq(agentActs.status, 'asked')));
}

/**
 * The customer's own word on an act that waited for it (stage 5 P1). `mayTake` is the caller's own
 * question (the position, the day's limit), asked in ONE transaction with the act's move from `asked` to `approved`; a
 * refusal = the act stays as it stood. The
 * arguments and the precheck are asked again first, exactly as on a person's tap, and the act runs outside it.
 */
export async function runAskedAct(
  actId: string,
  mayTake: (tx: Tx) => Promise<string | null>,
  said: { yes: string; day: string; at: Date },
  registry: ActRegistry = ACTS,
): Promise<ActOutcome> {
  const [row] = await db.select().from(agentActs).where(eq(agentActs.id, actId)).limit(1);
  if (!row || row.status !== 'asked') return refused('act_gone');
  const parsed = registry[row.act]?.executor?.parse(argsOf(row));
  if (!parsed) return refused('no_executor');
  if (!parsed.ok) return refused(parsed.refusal);
  const chat = chatOfRow(row);
  const check = await parsed.act.precheck(chat, db);
  if (!check.ok) return refused(check.refusal);
  const chosen = (await parsed.act.choose?.(chat, PLAIN_CHOICE, db)) ?? ({ ok: true } as const);
  if (!chosen.ok) return refused(chosen.refusal);
  const why = await db.transaction(async (tx) => {
    const no = await mayTake(tx);
    if (no !== null) return no;
    const moved = await tx
      .update(agentActs)
      .set({
        status: 'approved',
        // The pair of columns goes together: the seat is who acts here, and `confirm` is what says a machine did.
        decidedBy: row.managerUserId,
        decidedAt: said.at,
        input: sql`${agentActs.input} || ${JSON.stringify({ confirm: { yes: said.yes, day: said.day } })}::jsonb`,
      })
      .where(and(eq(agentActs.id, row.id), eq(agentActs.status, 'asked')))
      .returning({ id: agentActs.id });
    if (moved.length === 0) return 'act_gone';
    await writeAudit(tx, { actorId: null }, {
      entityType: 'agent_act',
      entityId: row.id,
      action: 'status_change',
      before: { act: row.act, status: 'asked' },
      after: { act: row.act, status: 'approved', via: 'customer_yes' },
    });
    return null;
  });
  if (why !== null) return refused(why);
  return settle(row.id, parsed.act, chat);
}

/** An act's own work is seconds, and the run that asked for it minutes: one still «being done» after this is lost. */
export const ACT_LOST_MS = 15 * 60_000;

/**
 * The ledger's net (review DATA-7): an act whose process died between its row and its settle — a deploy, a kill — stood
 * «being done» for ever, and nothing looked. The minute sweep settles it by what is there: a question whose case the
 * act did open is `done`, with the case it opened (the case card reads the cited lines off it); anything else is
 * `failed`, `lost`. Never run again from here: whether it ran is what nobody knows. Returns how many it settled.
 */
export async function settleLostActs(now: Date): Promise<number> {
  if (!(await agentEngineReady())) return 0;
  const cutoff = new Date(now.getTime() - ACT_LOST_MS).toISOString();
  const lost = await db
    .select()
    .from(agentActs)
    .where(and(eq(agentActs.status, 'approved'), sql`coalesce(${agentActs.decidedAt}, ${agentActs.createdAt}) < ${cutoff}::timestamptz`))
    .limit(50);
  for (const a of lost) {
    const args = (a.input as { args?: { question?: unknown; kind?: unknown } } | null)?.args;
    const question = args?.question;
    // A hand-over's case names its act (handover `handoverKey`); its task is the hand-over sweep's to finish.
    const keys =
      a.act === 'ask_owner' && typeof question === 'string'
        ? [questionDedupeKey(question), COMPLAINT_DEDUPE_KEY]
        : a.act === 'hand_over' && isHandoverKind(args?.kind)
          ? [`h:${args.kind}:${a.id}`]
          : null;
    const [opened] =
      keys !== null
        ? await db
            .select({ id: agentCases.id })
            .from(agentCases)
            .where(
              and(
                eq(agentCases.managerUserId, a.managerUserId),
                eq(agentCases.peerId, a.peerId),
                inArray(agentCases.dedupeKey, keys),
                gte(agentCases.askedAt, a.createdAt),
              ),
            )
            .limit(1)
        : [];
    // A code is the one act whose loss is visible to the customer: its deal says whether it opened. Found done with no
    // message written, it is the lost-code alarm's (`alarmLostCodes`) in this same sweep.
    const won = a.act === 'open_code' ? await landedOpenCode(a) : null;
    if (won) {
      const { recordLostOpen } = await import('./code-opens');
      await recordLostOpen(a, won);
      await db
        .update(agentActs)
        .set({ status: 'done', result: { ...won }, doneAt: now })
        .where(and(eq(agentActs.id, a.id), eq(agentActs.status, 'approved')));
      continue;
    }
    await db
      .update(agentActs)
      .set(opened ? { status: 'done', caseId: opened.id, result: { caseId: opened.id }, doneAt: now } : { status: 'failed', error: 'lost' })
      .where(and(eq(agentActs.id, a.id), eq(agentActs.status, 'approved')));
  }
  if (lost.length > 0) logger.warn({ n: lost.length }, '[agent] acts settled by the sweep — their process died with them');
  return lost.length;
}

/** An act still `asked` whose card is gone — nobody can press it any more, and left standing it answers «already asked». */
export async function cancelAskedActs(handle: Db | Tx, which: { caseIds: readonly string[] } | { actId: string }, error: string): Promise<void> {
  if ('caseIds' in which && which.caseIds.length === 0) return;
  await handle
    .update(agentActs)
    .set({ status: 'cancelled', error })
    .where(and('actId' in which ? eq(agentActs.id, which.actId) : inArray(agentActs.caseId, [...which.caseIds]), eq(agentActs.status, 'asked')));
}

/** The card an `asked` act is pressed on. */
export async function setActCase(actId: string, caseId: string): Promise<void> {
  await db.update(agentActs).set({ caseId }).where(eq(agentActs.id, actId));
}

/** What an act already done left behind, rewritten while `standing` still holds. False = somebody moved it first. */
export async function rewriteActResult(handle: Db | Tx, actId: string, result: Record<string, unknown>, standing: readonly SQL[] = []): Promise<boolean> {
  const moved = await handle.update(agentActs).set({ result }).where(and(eq(agentActs.id, actId), ...standing)).returning({ id: agentActs.id });
  return moved.length > 0;
}

/** A person's move of an `asked` act, compare-and-set, audited in the same transaction. False = it was gone. */
async function moveAsked(
  actorId: string,
  row: ActRow,
  to: 'approved' | 'refused' | 'cancelled',
  error: string | null,
  ctx: AuditContext,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Its case first (a 🙋 and the week's end lock the case, then cancel its act): the card is answered by this press.
    const [asked] = row.caseId
      ? await tx.select({ status: agentCases.status }).from(agentCases).where(eq(agentCases.id, row.caseId)).for('update')
      : [];
    if (asked && asked.status !== 'open') return false;
    const moved = await tx
      .update(agentActs)
      .set({ status: to, decidedBy: actorId, decidedAt: sql`now()`, ...(error ? { error } : {}) })
      .where(and(eq(agentActs.id, row.id), eq(agentActs.status, 'asked')))
      .returning({ id: agentActs.id });
    if (moved.length === 0) return false;
    if (row.caseId) await closeActCase(tx, row.caseId);
    await writeAudit(tx, ctx, {
      entityType: 'agent_act',
      entityId: row.id,
      action: 'status_change',
      before: { act: row.act, status: 'asked' },
      after: { act: row.act, status: to, via: 'ai_act', ...(error ? { error } : {}) },
    });
    return true;
  });
}

/** The chat half of a ledger row's `input`, as `performAct` wrote it (bigints as strings — jsonb holds no bigint). */
function storedChat(chat: ActChat): Record<string, string | null> {
  return {
    clientId: chat.clientId,
    leadId: chat.leadId,
    anchorTgMessageId: chat.anchorTgMessageId.toString(),
    burstSeenAt: chat.burstSeenAt ? chat.burstSeenAt.toISOString() : null,
    runId: chat.runId,
  };
}

function objectOf(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function argsOf(row: ActRow): Record<string, unknown> {
  return objectOf(objectOf(row.input).args);
}

/** The act's chat, read back from its row — the columns for the account and the peer, the stored half for the rest. */
export function chatOfRow(row: ActRow): ActChat {
  const c = objectOf(objectOf(row.input).chat);
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
  const anchor = str(c.anchorTgMessageId);
  const seen = str(c.burstSeenAt);
  return {
    managerUserId: row.managerUserId,
    peerId: row.peerId,
    clientId: str(c.clientId),
    leadId: str(c.leadId),
    anchorTgMessageId: anchor !== null && /^\d+$/u.test(anchor) ? BigInt(anchor) : 0n,
    burstSeenAt: seen !== null && !Number.isNaN(Date.parse(seen)) ? new Date(seen) : null,
    runId: str(c.runId) ?? row.runId,
  };
}
