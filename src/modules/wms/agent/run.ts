import { randomBytes } from 'node:crypto';
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { aiConfigured, realCallModel, STAFF_MODEL, type CallModel, type ModelBlock, type ModelMessage, type ModelUsage } from '../../platform/ai/model';
import { db } from '../../platform/db/client';
import { agentConversations, agentRuns, clients, tgChatRules, tgMessageFlags, tgMessages, tgOutbox, users } from '../../platform/db/schema';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { clipUnits } from '../../platform/text/clip';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { aviaDays, readAgentPersonaName, readAgentQuoteRules, readAgentTurnMaxParts, type AviaDays } from '../../platform/settings/service';
import { canLogInSql } from '../../platform/users/login';
import { pumpIsFresh, readGuard } from '../crm/account-guard';
import { lateNote } from './card';
import { agentEngineReady, agentMoneyReady, agentQuotesReady, agentRunning, agentSensesReady, agentTablesReady, readAgentConfig, type AgentConfig } from './config';
import { chatForm, loadContext, papersIn, silenceOf, type AgentContext, type AviaCargo, type ChatMessage, type QuotedRoad } from './context';
import { askForReadings, forPerson, lineRead, mediumOf, readbackFor, stillReading, unheardVideos } from './eyes';
import { readingBody } from './read-file';
import { READ_LIMITS } from './read-limits';
import { READBACK_ASKS } from './read-sheet';
import { settleReadbacks, stampWake } from './read-store';
import { eligibleForRun, type EligibilityFacts, type Ineligible } from './eligibility';
import { anchorMaxAgeMsForTrigger, ownerRunMaxAgeMs, type CaseRelayMark, type OwnerTrigger } from './anchor-clock';
import { aviaDaySources, COMPANY_RULE } from './avia-days';
import { generalFacts, kbSearch, type KbHit } from './kb';
import type { PromptLesson } from './lesson-rules';
import { promptLessons } from './lessons';
import { AGENT_LIMITS, AGENT_MAX_TOKENS } from './limits';
import { loopFactsFor, loopNoticeOnce, loopVerdict, type LoopVerdict } from './loop';
import { lastOutAny } from './last-out';
import { detectLocale, dominantScript, greetingLean, uzbekEndingLean, type AgentLocale } from './locale';
import { askedLocation, customerNumberSources, ownerPolicyFor, policyFor, splitUrls, type PolicyMemory } from './policy-input';
import { chatBlock, runTail, stableHead } from './prompt';
import { EDIT_ATTEMPT_BASE, JOB_AGENT_INBOUND, nextReadingAttempt, type AgentInboundJob, type AgentReadingEvent } from './queues';
import { turnBeganAt } from './outbox-parts';
import { capReached, dayRunCounts } from './today';
import { chatColleague, withSellerTerms, type ChatColleague } from './colleague-client';
import { addsALoadIn, ASK_OWNER_TOOL, AVIA_ADDRESS_TOOL, belowTruckMinimumFacts, HAND_OVER_TOOL, MONEY_ASK_TOOLS, OPEN_CODE_TOOL, ourChinaPlaces, runTool, TOOL_TEXT_STORED, toolSpecsFor, TRUCK_SECTIONS, type AskChat, type ChecklistState, type ToolOutcome } from './tools';
import { calcPricingFor, statedCalcMarks } from './calc-price';
import { asksAnew } from './send-step';
import { chinaMentions, namedOrigins, originMentions } from './origin';
import { asksIfBot, draftWorthy, isNudge, mentionsRail, RAIL_OWNER_QUESTION } from './worthy';
import { saidText } from './said';
import { contactStopsReady, stopPerson } from '../../platform/clients/contact-stops';
import { onlyStopWords, stopWordsIn } from './stop-words';
import { linesAfterOurSends, linesFirstJudged, systemLocaleOf, systemReasonOf, systemReasonOfLine, systemReplyFor } from './system-reply';
import { burstSeenAt, customerLabel, draftFromRun, writeDraft, writeNotice, type CalcChainOver, type ComposedAction, type WriteDraftResult } from './drafts';
import { caseQuestionRefusal } from './cases';
import { chatReturnedAt, takeoverAwaitsAnswer } from './takeover';
import { positionOf } from './acts';
import { chatOpenCases, holdingFor, holdingKeyFor, liveHolding, queueHoldingLine, type HoldingDecision, type HoldingRefusal, type HoldingWrite, type OpenCaseLine } from './holding';
import { rememberRecord } from './record';
import { askByTopic } from './routing';
import { AVIA_ADDRESS_ORDER, modelRecordOf, type ChatRecord, type ModelRecord } from './record-text';
import { knownNamesFor } from './chat-names';
import { queueReview } from './shadow';
import { answerHoldsFigure, ownerPersonalOf } from './owner-answer';
import type { AnswerMark, DraftPolicyJson, ForcedQuestion, NoteCode, SystemReplyReason } from './types';
import { autoPlanFor, autoShapeOf, calcActArmed, pressNow, priceActArmed, queueHeldPress } from './auto-send';
import { remindAviaWaits } from './avia-waits';
import { judgedThroughOf, moveWaitingReply, waitingReplyWords } from './waiting-reply';
import { CARD_LEAD, FLIGHT_WORD, goesVerbatim } from './colleague';
import type { AgentTopic } from './designations';
import { namesForeignPlace } from './destination';
import { speaksOfTheirs } from './routing';
import { versionFor } from './versions';
import {
  airMentionIn,
  extractNumbers,
  factSources,
  namesMode,
  ownerAnswerSources,
  oneModeIn,
  pricedRoadOf,
  PROHIBITS,
  CLAUSE,
  railRefusedIn,
  roadChoiceIn,
  statementsOf,
  type NumberSource,
  type TravelMode,
} from './numbers';
import { AI_HONEST_LINE, CUSTOMS_OFFER_SENTENCE, hanOnly, isReceivingAddressFact, nameWordsOf, type PolicyResult } from './policy';
import { AGENT_LOCALES } from './locale';
import { applyReadyTexts, type ReadyTurn } from './ready-turn';
import { readyTextsFor } from './ready-texts';
import { markRoadAsked, readRoad, type RoadLine } from './road';
import { isRoadQuestion } from './block-texts';
import { blockNote, type PlacedBlock, type ToolBlock } from './blocks';
import { composeTurn, isReadback, joinParts, partTexts, partsOfReply, proseOf, readingsOf, type TurnPart } from './turn';

/**
 * One run of the AI sotuvchi for one customer message (spec §17.3).
 *
 * In order, and each step's refusal is the cheap one: stand down unless the
 * message is still the chat's newest (the debounce); wait while the customer
 * is still typing; ask whether the burst deserves a reply at all
 * (`draftWorthy`, before anything is reserved — fit-1); ask whether this chat
 * may be drafted in (`eligibleForRun`); RESERVE the run under one advisory
 * lock against the day's caps, failing closed (money-11); then the model, the
 * policy, and the draft with its card in one short transaction.
 *
 * Runs in the APP's pg-boss worker — never in the listener, whose per-peer
 * chain is sequential (#706 one process over).
 */

export interface RunDeps {
  callModel?: CallModel;
  now?: () => Date;
  /** Tests: the re-scheduling enqueue. */
  enqueue?: (job: AgentInboundJob, startAfterS: number) => Promise<void>;
}

export type RunResult =
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'stood_down'; reason: string }
  | { outcome: 'rescheduled'; reason: string }
  | { outcome: 'refused'; reason: Ineligible }
  | { outcome: 'capped'; reason: string }
  | { outcome: 'notice'; reason: string }
  | { outcome: 'no_reply' }
  | { outcome: 'draft'; draftId: string; blocked: boolean }
  | { outcome: 'error'; reason: string };

export interface ComposeReply {
  replyNeeded: boolean;
  /** The reply as ONE text — its parts joined (turn `joinParts`): what every pre-1b reader and the whole-text check read. */
  replyText: string;
  /**
   * The reply as its MESSAGES (stage 1b P1, turn.ts), read only through `partsOfReply`, which trusts them while they
   * still make `replyText`. Absent — a reply composed with a text alone (a test's, a tayyor matn's) — is one prose part.
   */
  parts?: TurnPart[];
  language: AgentLocale;
  glossUz: string;
  category: string;
  /** 0-1, the model's own judgement that he sends it unchanged; null = it gave none we can read (#1625). */
  confidence: number | null;
  needsOwner: boolean;
  ownerQuestion: string;
  nextStep: string;
  actions: { type: string; section: string; citedMessageRefs: string[]; date: string; note: string }[];
  usedFactIds: string[];
  citedMessageRefs: string[];
  /**
   * Set by the rule that FORCED the question to him — rail's price (`withRailRule`) or the flight's address
   * (`withAviaQuestion`) — never by the model (spec SPEC-P1-v2 §2.2): his answer to such a question goes verbatim
   * through ✏️, so its card offers no «✍️ Savolga javob». Kept on the draft's policy (drafts `draftFromRun`).
   */
  forcedQuestion?: ForcedQuestion;
  /** The forced question for the flight's address is the customer's own — his ✅ alone will not answer it (`DraftPolicyJson.aviaOwed`). */
  aviaOwed?: true;
  /** The flight's address is awaited and THIS reply is not about it (`withStandingAvia`): it goes by the ordinary rules, marked. */
  aviaWaits?: DraftPolicyJson['aviaWaits'];
  /**
   * The code put the honest line in front of this reply, or wrote it alone (`withBotAnswer` — the customer asked whether
   * we are a bot, his 1 b): kept on the draft's policy as `honestLine`, which the gate reads as a tayyor matn (J27).
   */
  honestLine?: true;
  /**
   * What the run noted about the chat (stage 1b P2, rule 19 — `compose_reply.record`, offered only beside `ask_owner`):
   * the goal and the customer's claims, kept by the one writer (record `rememberRecord`). Null when the run was not
   * offered it or gave none we can read; it never reaches the reply, its judge or its card.
   */
  record?: ModelRecord | null;
}

interface LoopResult {
  compose: ComposeReply;
  tools: { name: string; ok: boolean; text: string; estimate: boolean; digest?: string }[];
  outcomes: ToolOutcome[];
  usage: ModelUsage;
  /** The ready texts this run's tools gave the model, by the names it places them with. Absent — they are off. */
  blocks?: ToolBlock[];
  /**
   * The flight's days this run TOLD the model — rule 9 and the avia tool (stage 1a P7, `agent_avia_days`) — and so the
   * days the company rule vouches for in its memory (`memoryFor`). Null for a run that told the model nothing: a tayyor
   * matn (`systemLoop`) states no day, and nothing then vouches for one. REQUIRED, so no loop forgets which days it was.
   */
  aviaDays: AviaDays | null;
  /**
   * How many messages this run's turn may be (`agent_turn_max_parts`, stage 1b P1) — the number rule 3 TOLD the model,
   * so `withTurn` fits the reply into the count the model was asked for. 1 for a tayyor matn (`systemLoop`), which is
   * one message by construction. REQUIRED, like the days: the prompt and the fold read one number.
   */
  turnParts: number;
}

const CAP_LOCK = 'agent_run_cap';
const LOOP_WALL_MS = 90_000;

/**
 * Look again shortly — as the SAME ask: the attempt this job runs as is fixed
 * now and carried (an edit's 100 + n is counted from the ledger, and the next
 * look would count again and land on 0 or on the draft's own slot), and the
 * asker's origin stays, so the late note and the `[agent] inbound` line still
 * name who asked (review: an edit that met the customer typing came back as
 * 'typing_wait' on attempt 0, stood down as a duplicate of the draft it was
 * re-thinking, and the card his press had promised never came).
 */
async function reschedule(job: AgentInboundJob, attempt: number, startAfterS: number, deps: RunDeps, waited: 'typing' | 'greeting' | 'reading'): Promise<void> {
  const next: AgentInboundJob = { ...job, attempt, waited };
  if (deps.enqueue) return deps.enqueue(next, startAfterS);
  await enqueue(JOB_AGENT_INBOUND, next, { startAfter: Math.max(1, Math.round(startAfterS)), retryLimit: 0 });
}

/** The ledger row for a run that never reached the model — one per anchor and attempt, idempotent. */
async function runLedgerRow(job: AgentInboundJob, attempt: number, outcome: 'refused' | 'notice' | 'capped', error: string): Promise<boolean> {
  const rows = await db
    .insert(agentRuns)
    .values({
      managerUserId: job.managerUserId,
      peerId: BigInt(job.peerId),
      trigger: 'inbound',
      anchorTgMessageId: BigInt(job.anchorTgMessageId),
      attempt,
      outcome,
      error,
    })
    .onConflictDoNothing()
    .returning({ id: agentRuns.id });
  return rows.length > 0;
}

function asText(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/**
 * The model's `confidence` as stored (#1625): a number from 0 to 1 — the
 * chance, in its own judgement, that he sends the text unchanged — kept to
 * two places, the column's scale. Anything else is UNKNOWN (null), never
 * clamped: «85» used to become 1.00 and «-1» 0, two confident numbers nobody
 * gave. Strict tool schemas cannot carry a range, so this is the range.
 */
export function confidenceOf(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) return null;
  return Math.round(v * 100) / 100;
}

/**
 * The model's `reply_parts` as prose parts: strings, trimmed, the empty ones dropped — a strict schema can say neither
 * «non-empty» nor «at most three». The count is not judged here: `withTurn` fits the parts into the turn's messages.
 */
export function replyPartsOf(v: unknown): TurnPart[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => asText(x).trim())
    .filter((t) => t !== '')
    .map((body): TurnPart => ({ kind: 'prose', body }));
}

function parseCompose(input: Record<string, unknown>): ComposeReply {
  const lang = AGENT_LOCALES.find((l) => l === input.language) ?? 'uz';
  const actions = Array.isArray(input.actions) ? (input.actions as Record<string, unknown>[]) : [];
  const parts = replyPartsOf(input.reply_parts);
  return {
    replyNeeded: input.reply_needed !== false,
    replyText: joinParts(parts),
    parts,
    language: lang,
    glossUz: asText(input.gloss_uz).trim(),
    category: asText(input.category) || 'other',
    confidence: confidenceOf(input.confidence),
    needsOwner: input.needs_owner === true,
    ownerQuestion: asText(input.owner_question).trim(),
    nextStep: asText(input.next_step) || 'wait',
    actions: actions.map((a) => ({
      type: asText(a.type),
      section: asText(a.section),
      citedMessageRefs: Array.isArray(a.cited_message_refs) ? (a.cited_message_refs as unknown[]).map(String) : [],
      date: asText(a.date),
      note: asText(a.note),
    })),
    usedFactIds: Array.isArray(input.used_fact_ids) ? (input.used_fact_ids as unknown[]).map(String) : [],
    citedMessageRefs: Array.isArray(input.cited_message_refs) ? (input.cited_message_refs as unknown[]).map(String) : [],
    record: modelRecordOf(input.record),
  };
}

type ToolUse = Extract<ModelBlock, { type: 'tool_use' }>;
/** The tools that put a question to a PERSON: nothing of their answer is something the reply waits for. */
const ASKS_A_PERSON: ReadonlySet<string> = new Set([ASK_OWNER_TOOL, AVIA_ADDRESS_TOOL, OPEN_CODE_TOOL, HAND_OVER_TOOL, ...MONEY_ASK_TOOLS]);
/** What the finished reply is answered when a question put beside it was refused: neither has gone anywhere yet. */
const REPLY_NOT_TAKEN =
  "Javob hali olinmadi: u bilan birga bergan savoling rad etildi. Savolni to'g'rilab qayta so'ra yoki savolsiz davom et, keyin compose_reply'ni yana chaqir.";

/** The card's question when the refused call itself said nothing a person could answer. */
const REFUSED_QUESTION_UNSAID = 'AI shu javob bilan birga sizdan nimadir so‘ramoqchi edi, savoli yozilmadi — javobni o‘qib, o‘zingiz hal qiling.';

/**
 * A finished reply whose question was refused, as a person gets it: held, asking what it asked — its own question first.
 * Null for a reply that says nothing: there is nothing to keep.
 */
function heldForQuestion(c: ComposeReply, refused: readonly string[]): ComposeReply | null {
  if (!c.replyNeeded) return null;
  const asked = c.ownerQuestion.trim() || refused.filter((q) => q !== '').join(' · ') || REFUSED_QUESTION_UNSAID;
  return { ...c, needsOwner: true, ownerQuestion: asked };
}

/** A reply that asks «avto yoki avia?» is written: the chat's next plain «avto» is its answer. Never at the draft's cost. */
async function noteRoadAsked(ctx: AgentContext, draftId: string, blocks: readonly PlacedBlock[] | undefined, at: Date): Promise<void> {
  if (!blocks?.some((b) => b.kind === 'road_question')) return;
  await markRoadAsked(ctx, draftId, at).catch((err: unknown) => logger.warn({ err, draftId }, '[agent] road question not noted'));
}

/** The customer's own lines, as the chat's road is read from them. */
const roadLinesOf = (ctx: AgentContext): RoadLine[] =>
  ctx.messages.filter((m) => m.direction === 'in').map((m) => ({ tgMessageId: m.tgMessageId, text: saidText(m), at: m.sentAt }));

/**
 * The ready texts put into the reply the loop came back with — before any rule reads it, so every rule, the policy and
 * the card see the words the customer will. Null while they are off.
 */
async function readyTurnOf(loop: LoopResult, ctx: AgentContext): Promise<ReadyTurn | null> {
  if (!loop.blocks) return null;
  const { compose, turn } = await applyReadyTexts(loop.compose, loop.blocks, { max: loop.turnParts, own: ctx.identity.codes.map((c) => c.clientCode) });
  loop.compose = compose;
  return turn;
}

/** The model loop: tools until `compose_reply`, at most `maxToolRounds`, inside a wall clock. */
export async function runLoop(input: {
  ctx: AgentContext;
  config: AgentConfig;
  facts: KbHit[];
  day: string;
  canary: string;
  callModel: CallModel;
  now: () => Date;
  /** A run the OWNER's side started (a hand-back): what it is for, after the chat. */
  instruction?: string;
  /** His price act (spec §1.2, `priceActArmed`), read ONCE for the run — the head and the avia tool say the same. */
  priceArmed: boolean;
  /**
   * His calculation act (SPEC-P2-v2 §1.6, `calcActArmed`), read ONCE for the run: while it holds, the checklist asks
   * the figures the goods' laws pin before a job goes. Off, the checklist is today's.
   */
  calcArmed: boolean;
  /**
   * The run quotes VED answers with his markup (SPEC-P2-v2 §2.3, calc-price `calcPricingFor`), read ONCE: `calc_price`
   * is offered, rule 11 and the chat's calc line say the price is the tool's. Off, the tools and both lines are today's.
   */
  calcPricing: boolean;
  /**
   * A `calc_answer` run's own request (fix pass 1, finding 2): `calc_price` then prices that job's chain alone. Null for
   * every other run — the tool prices each answered chain of the chat.
   */
  calcRequestId: string | null;
  /**
   * His lessons (spec §3.3, lessons `promptLessons`), read ONCE for the run beside the general facts: every round's
   * head is then the same bytes — an edit on the page mid-run cannot move the cache between two rounds.
   */
  lessons: readonly PromptLesson[];
  /** The persona's name (`agent_persona_name`, stage 1a P3), read ONCE for the run like the lessons: '' = no name. */
  persona: string;
  /**
   * The flight's days (`agent_avia_days`, stage 1a P7), read ONCE for the run like the persona: rule 9, the avia tool's
   * offer, its words and its day sources say this pair in every round, and the loop hands it on to `memoryFor`.
   */
  aviaDays: AviaDays;
  /**
   * How many messages a reply may be (`agent_turn_max_parts`, stage 1b P1), read ONCE for the run like the days: rule 3
   * says this number in every round, and the loop hands it on to `withTurn`, which fits the reply into it.
   */
  turnParts: number;
  /**
   * The chat a question to a person opens its case in (stage 1b P2, tools `ask_owner`) — the inbound run's, on a
   * database with the engine's tables. Non-null: `ask_owner` is offered, `compose_reply` carries no question of the
   * model's own, and the head's rules name `ask_owner`. Null (an owner-started run, one migration behind): the tools,
   * the schema and the head are today's, byte for byte. REQUIRED, so no caller offers a tool it cannot answer.
   */
  ask: AskChat | null;
  /**
   * The model may put «kod ochilsin» to a person (stage 1c P6, tool `open_code`): the run may ask one (`ask`) and «Kod
   * ochish» stands on «So'rab» in the rights table. False — «Faqat odam», as it ships: no tool, and rule 12 is 1b's.
   */
  openCode: boolean;
  /** Stage 6: the three money requests. */
  money?: boolean;
  /**
   * Our reply that has not gone yet (third check, R1, waiting-reply `waitingReplyWords`), read ONCE for the run: the
   * inbound run is told that silence leaves it standing and a new reply takes its place. Null — nothing waits, or a run
   * a person started, whose reply is the answer it was given and never «nothing».
   */
  waiting: string | null;
  /**
   * The ready texts are on (`readyTextsFor`, read ONCE for the run): a fact goes out in the code's own sentence, which
   * the model places by name. Null — off, as it ships: the tools, their answers and the head are as they were.
   */
  ready: { roadTtlDays: number } | null;
}): Promise<LoopResult> {
  const { ctx } = input;
  const started = input.now().getTime();
  // The record's section beside the head that names it (rule 19): only in the run offered `ask_owner`.
  const chat = chatBlock(ctx, { calcPricing: input.calcPricing, record: input.ask !== null, waiting: input.waiting, colleague: input.ask?.colleague ?? null, money: input.money === true });
  const opening = input.instruction ? `${chat}\n\nVAZIFA: ${input.instruction}` : chat;
  // The chat is the same bytes in every round of this run: cached once, read at a tenth of the price after
  // (#1622 — a hundred messages re-billed per tool round is what would have made the wider window expensive).
  const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: opening, cache: true }] }];
  const usage: ModelUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const tools: LoopResult['tools'] = [];
  const outcomes: ToolOutcome[] = [];
  const blocks: ToolBlock[] = [];
  const { ready } = input;
  let places: Promise<ReadonlySet<string>> | null = null;
  const env = {
    ctx,
    day: input.day,
    aviaUsdPerKg: input.config.aviaUsdPerKg,
    // A client's own facts only for a chat that PROVES it is that client (identity review B7): a typed
    // code or the web tray's «Bu mijoz» without the phone on the card names the client and serves none
    // of his cargo or money — and none of his facts either. The general ones stand for everyone.
    kb: (q: string) =>
      kbSearch({ clientIds: ctx.identity.cargoAllowed ? ctx.identity.codes.map((c) => c.id) : [], leadId: ctx.identity.leadId }, q),
    // Read once per run, and only when a tool asks where the cargo starts.
    chinaPlaces: () => (places ??= ourChinaPlaces()),
    priceArmed: input.priceArmed,
    calcArmed: input.calcArmed,
    calcPricing: input.calcPricing,
    calcRequestId: input.calcRequestId,
    aviaDays: input.aviaDays,
    ask: input.ask,
    openCode: input.openCode,
    money: input.money === true,
    flightSpoken: () => aviaSpokenOf(ctx, chatRoadOf(ctx, { tools, outcomes })),
    chatLocale: () => systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript),
    ...(ready ? { readyTexts: true, road: () => readRoad(ctx, roadLinesOf(ctx), ready.roadTtlDays, input.now()) } : {}),
  };
  /** One tool, run once: its line goes on the run's row, and its outcome vouches for the reply (`memoryFor`). */
  const call = async (u: ToolUse): Promise<ToolOutcome> => {
    let out: ToolOutcome;
    const flight = input.ask && u.name === ASK_OWNER_TOOL ? flightQuestionOf(u.input) : null;
    try {
      out = await runTool(flight === null ? u.name : AVIA_ADDRESS_TOOL, flight === null ? u.input : {}, env);
      if (flight !== null) out = { ...out, aviaAsked: flight };
    } catch (err) {
      logger.warn({ err, tool: u.name }, '[agent] tool failed');
      out = { ok: false, text: input.ask ? "Vosita ishlamadi — buni aytma; kerak bo'lsa ask_owner." : 'Vosita ishlamadi — buni aytma, needs_owner.', sources: [] };
    }
    // The estimate flag is the TOOL's own (`ToolOutcome.estimate`: a priced yo'lkira or avia answer), never read
    // off its text: `below_minimum` and every refusal carry false (spec §1.1).
    tools.push({ name: u.name, ok: out.ok, text: clipUnits(out.text, TOOL_TEXT_STORED), estimate: out.estimate === true, ...(out.digest ? { digest: out.digest } : {}) });
    outcomes.push(out);
    if (!ready || !out.blocks?.length) return out;
    // Named after the ledger's own copy is taken: the note is the model's instruction, never something the tool said.
    const named = out.blocks.map((b, i): ToolBlock => ({ ...b, ref: `B${blocks.length + i + 1}` }));
    blocks.push(...named);
    return { ...out, text: out.text + blockNote(named) };
  };
  const late = () => input.now().getTime() - started > LOOP_WALL_MS;
  const finished = (compose: ComposeReply): LoopResult => ({ compose, tools, outcomes, usage, ...(ready ? { blocks } : {}), aviaDays: input.aviaDays, turnParts: input.turnParts });
  // A finished reply sent back over the question beside it (below), kept: a model given one more round answered it with
  // plain text, and the reply was thrown away with the run (third check, R8). Nobody has answered what it asked, so it
  // never goes by itself — it comes to a person as a card, with the question on it.
  let spare: ComposeReply | null = null;
  const orSpare = (why: unknown): LoopResult => {
    if (spare === null) throw why;
    logger.warn({ err: why, peer: String(ctx.peerId) }, '[agent] nothing came after a refused question — the reply it stood beside is held');
    return finished(spare);
  };
  for (let round = 0; round < AGENT_LIMITS.maxToolRounds; round++) {
    if (late()) return orSpare(new Error('wall_clock'));
    const request: Parameters<CallModel>[0] = {
      model: STAFF_MODEL,
      systemCached: stableHead({
        styleGuide: input.config.styleApprovedAt ? input.config.styleGuide : null,
        facts: input.facts,
        priceArmed: input.priceArmed,
        calcPricing: input.calcPricing,
        lessons: input.lessons,
        persona: input.persona,
        aviaDays: input.aviaDays,
        turnParts: input.turnParts,
        askOwner: input.ask !== null,
        topics: input.ask?.topics,
        openCode: input.openCode,
        money: input.money === true,
        eyes: (ctx.readings ?? []).length > 0,
        readyTexts: ready !== null,
      }),
      system: runTail({ day: input.day, canary: input.canary }),
      messages,
      tools: toolSpecsFor({
        calcPricing: input.calcPricing,
        aviaDays: input.aviaDays,
        ask: input.ask !== null,
        openCode: input.openCode,
        money: input.money === true,
        readings: (ctx.readings ?? []).length > 0,
        topics: input.ask?.topics,
        readyTexts: ready !== null,
      }),
      maxTokens: AGENT_MAX_TOKENS,
    };
    let res: Awaited<ReturnType<CallModel>>;
    try {
      res = await input.callModel(request);
    } catch (err) {
      return orSpare(err);
    }
    if (res.usage) {
      usage.inputTokens += res.usage.inputTokens;
      usage.outputTokens += res.usage.outputTokens;
      usage.cacheReadTokens += res.usage.cacheReadTokens;
      usage.cacheWriteTokens += res.usage.cacheWriteTokens;
    }
    messages.push({ role: 'assistant', content: res.content });
    const uses = res.content.filter((b): b is ToolUse => b.type === 'tool_use');
    const compose = uses.find((u) => u.name === 'compose_reply');
    /** What was asked beside the finished reply, by the call's id. */
    const asked = new Map<string, ToolOutcome>();
    if (compose) {
      // The API lets a model call several tools in ONE message, and a question to a person is just what it sends together
      // with its reply: nothing in the answer is worth waiting for. Returning at the reply threw the question away — nobody
      // was asked, the customer was not told, and no row said so (the review of the fixes, ENG 3). It is asked first,
      // wherever it stands in the message. Refused (a price in it, an empty one), it goes back to the model as it does when
      // it is asked alone, while a round is left; on the last one the reply stands without it.
      for (const u of uses) if (input.ask && ASKS_A_PERSON.has(u.name)) asked.set(u.id, await call(u));
      const refused = [...asked.values()].some((o) => !o.ok);
      if (!refused || round + 1 >= AGENT_LIMITS.maxToolRounds || late()) {
        // Any other tool beside a finished reply is not run: the model never saw its figure, and an outcome vouches for
        // the figures of the reply. Said in the log, for nothing else would show that it was called.
        const unread = uses.filter((u) => u.name !== 'compose_reply' && !asked.has(u.id)).map((u) => u.name);
        if (unread.length > 0) logger.warn({ tools: unread, peer: String(ctx.peerId) }, '[agent] tools beside the finished reply were not run');
        return finished(parseCompose(compose.input));
      }
      const questions = uses.flatMap((u) => (asked.get(u.id)?.ok === false ? [String(u.input.question ?? '').trim()] : []));
      spare = heldForQuestion(parseCompose(compose.input), questions) ?? spare;
    }
    if (uses.length === 0) return orSpare(new Error(res.stopReason === 'max_tokens' ? 'max_tokens' : 'no_compose'));
    // Every call of the message gets its result — the API refuses the next request over one left without.
    const results: ModelBlock[] = [];
    for (const u of uses) {
      const out = u.name === 'compose_reply' ? { ok: false, text: REPLY_NOT_TAKEN } : (asked.get(u.id) ?? (await call(u)));
      results.push({ type: 'tool_result', tool_use_id: u.id, content: out.text, ...(out.ok ? {} : { is_error: true }) });
    }
    messages.push({ role: 'user', content: results });
  }
  return orSpare(new Error('too_many_rounds'));
}

/**
 * Facts about this chat for `eligibleForRun`, read now — and the chat-loop verdict itself (`loopVerdict`: which
 * signals tripped and whether he was already told, for the notice). `loopRead` is REQUIRED: an inbound run asks the
 * loop of its anchor; an owner-triggered run answers no inbound burst and reads none, so the statement is never run
 * for a fact it throws away (the gate still asks such a draft about the hold).
 */
async function eligibilityFacts(
  ctx: AgentContext,
  config: AgentConfig,
  now: Date,
  loopRead: 'anchor' | 'none',
): Promise<EligibilityFacts & { loopVerdict: LoopVerdict }> {
  const [acc] = await db.execute<{ id: string }>(sql`SELECT id FROM tg_accounts WHERE manager_user_id = ${ctx.managerUserId}`);
  const guard = acc ? await readGuard(acc.id) : null;
  const [conv] = await db
    .select({ humanUntil: agentConversations.humanUntil, mutedAt: agentConversations.mutedAt, typingAt: agentConversations.peerTypingAt })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, ctx.managerUserId), eq(agentConversations.peerId, ctx.peerId)));

  // A person's own message in this chat — his phone, a colleague in the CRM — within the pause. Asked of the
  // chat itself and not of a window (#1623): thirty photos after his reply pushed it out of the window, and the AI
  // drafted while he was mid-conversation. Live rows only, as the window reads them; the AI's own sends are not his,
  // and neither is the account's robot — a Telegram Business greeting or away message (`auto_sent`, #1568's «the
  // account's robot is not a person»): reached over the whole pause now, it would stand the AI down exactly while he
  // is away (#1627).
  const pauseMs = config.humanPauseMin * 60_000;
  const chat = { managerUserId: ctx.managerUserId, peerId: ctx.peerId };
  // …and only since the chat was given back to the AI, when it was (stage 3a, takeover.ts): «keling, shunday qilamiz»
  // and then «🤖 AI davom etsin» — his own last words must not keep out the AI he has just let in.
  const returnedAt = await chatReturnedAt(chat);
  const humanSince = new Date(Math.max(now.getTime() - pauseMs, returnedAt?.getTime() ?? 0));
  const [lastHuman] = await db
    .select({ sentAt: tgMessages.sentAt })
    .from(tgMessages)
    .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
    .where(
      and(
        eq(tgMessages.managerUserId, ctx.managerUserId),
        eq(tgMessages.peerId, ctx.peerId),
        eq(tgMessages.direction, 'out'),
        gt(tgMessages.sentAt, humanSince),
        isNull(tgMessageFlags.deletedAt),
        sql`coalesce(${tgMessageFlags.autoSent}, false) = false`,
        sql`NOT EXISTS (SELECT 1 FROM agent_outbox o WHERE o.manager_user_id = ${tgMessages}.manager_user_id AND o.peer_id = ${tgMessages}.peer_id AND o.tg_message_id = ${tgMessages}.tg_message_id)`,
      ),
    )
    .orderBy(desc(tgMessages.sentAt))
    .limit(1);
  const [queued] = await db
    .select({ id: tgOutbox.id })
    .from(tgOutbox)
    .where(and(eq(tgOutbox.managerUserId, ctx.managerUserId), eq(tgOutbox.peerId, ctx.peerId), inArray(tgOutbox.status, ['queued', 'sending'])))
    .limit(1);
  const humanActive =
    (conv?.humanUntil && conv.humanUntil.getTime() > now.getTime()) ||
    (lastHuman && now.getTime() - lastHuman.sentAt.getTime() < pauseMs) ||
    queued !== undefined ||
    // The 24 hours are over and he has not said yet whether the AI may go on (stage 3a §4.5, `topics` only): still his.
    (await takeoverAwaitsAnswer(chat, now));

  // A colleague's phone in the client book (leak-1).
  const phones: string[] = [];
  if (ctx.identity.clientId) {
    const [c] = await db.select({ phones: clients.phones }).from(clients).where(eq(clients.id, ctx.identity.clientId));
    if (Array.isArray(c?.phones)) phones.push(...(c!.phones as string[]));
  }
  const [rule] = await db
    .select({ peerPhone: tgChatRules.peerPhone })
    .from(tgChatRules)
    .where(and(eq(tgChatRules.managerUserId, ctx.managerUserId), eq(tgChatRules.peerId, ctx.peerId)));
  if (rule?.peerPhone) phones.push(rule.peerPhone);
  const tails = phones.map((p) => p.replace(/\D/gu, '').slice(-9)).filter((p) => p.length === 9);
  let peerIsStaff = false;
  if (tails.length) {
    const staff = await db
      .select({ id: users.id })
      .from(users)
      .where(and(canLogInSql(), isNotNull(users.phone), sql`right(regexp_replace(${users.phone}, '\\D', '', 'g'), 9) IN (${sql.join(tails.map((t) => sql`${t}`), sql`, `)})`))
      .limit(1);
    peerIsStaff = staff.length > 0;
  }

  const anchor = ctx.anchor!;
  // The chat loop (stage 1a P2, loop.ts): the anchor's words a third time, or fast answers to three of our sends.
  // …or he was told so less than the window ago, and the notice promised the AI keeps out (J33).
  const loopRan: LoopVerdict =
    loopRead === 'anchor'
      ? loopVerdict(await loopFactsFor(db, ctx.managerUserId, ctx.peerId, anchor.tgMessageId, now, null))
      : { signals: [], held: false, fastDelaysMs: [] };
  return {
    now,
    agentOn: agentRunning(config),
    sessionConfirmed: config.sessionExclusiveAt !== null,
    // The pump alone, not the ✅'s `listenerIsCurrent`: a draft written while the catch-up still walks is
    // decided at the ✅, and refusing it here would be a refused run the deploy-gap pass never asks again.
    listenerCurrent: pumpIsFresh(guard, now),
    accountPaused: guard?.pausedAt != null,
    privateUser: ctx.peerId > 0n,
    hasOwner: ctx.identity.clientId !== null || ctx.identity.leadId !== null,
    ruleExcluded: ctx.ruleDecision === 'exclude',
    peerIsStaff,
    muted: conv?.mutedAt != null,
    humanActive: Boolean(humanActive),
    anchorIsNewest: true,
    anchorSentAt: anchor.sentAt,
    // The inbound run's clock (SPEC-P2-v2 K2); an owner-triggered run puts its trigger's in.
    anchorMaxAgeMs: anchorMaxAgeMsForTrigger('inbound'),
    anchorAutoSent: anchor.autoSent,
    // RAW, a holding line included (stage 1b P2 ⭐): an auto-responder echoes «…javobini shu yerga yozaman» within
    // seconds exactly as it echoes an answer — the echo window is the one reader of «our last line» that does not step
    // over it (last-out `lastOutAny`); `ctx.lastOut` is our last ANSWER.
    lastOutAt: lastOutAny(ctx.messages)?.sentAt ?? null,
    lastTurnAt: await turnBeganAt(ctx, lastOutAny(ctx.messages)?.tgMessageId ?? null),
    peerTypingAt: conv?.typingAt ?? null,
    loop: loopRan.signals.length > 0 || loopRan.held,
    loopVerdict: loopRan,
  };
}

/**
 * Reserve the run under ONE advisory lock against every cap, failing CLOSED
 * (money-11): inbound runs today ≤ daily_draft_cap, this chat ≤ 12 today,
 * today's tokens ≤ daily_token_cap. The lock is its own statement inside the
 * transaction, the INSERT carries the counts in its WHERE (#707's shape).
 */
async function reserve(job: AgentInboundJob, attempt: number, config: AgentConfig, now: Date, model: string | null): Promise<'ok' | 'duplicate' | 'capped' | string> {
  const dayStart = tashkentDayStart(tashkentDay(now)).toISOString();
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${CAP_LOCK}))`);
    const cap = capReached(await dayRunCounts(dayStart, { managerUserId: job.managerUserId, peerId: BigInt(job.peerId) }, tx), config);
    if (cap) return `capped:${cap}`;
    const rows = await tx
      .insert(agentRuns)
      .values({
        managerUserId: job.managerUserId,
        peerId: BigInt(job.peerId),
        trigger: 'inbound',
        anchorTgMessageId: BigInt(job.anchorTgMessageId),
        attempt,
        model,
      })
      .onConflictDoNothing()
      .returning({ id: agentRuns.id });
    return rows[0] ? `ok:${rows[0].id}` : 'duplicate';
  });
}

/**
 * The attempt this job runs as: the job's own (0, the sweep's retry 1, his
 * press's from 50 — queues `nextRedraftAttempt`, a waited job's carried by
 * `reschedule`), and an edit of the anchor its own from 100 (regression-10),
 * counted here because the listener that queues an edit does not read the
 * ledger.
 */
async function attemptFor(job: AgentInboundJob): Promise<number> {
  if (job.attempt !== undefined) return job.attempt;
  if (job.origin !== 'edit') return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.managerUserId, job.managerUserId),
        eq(agentRuns.peerId, BigInt(job.peerId)),
        eq(agentRuns.anchorTgMessageId, BigInt(job.anchorTgMessageId)),
        gte(agentRuns.attempt, EDIT_ATTEMPT_BASE),
      ),
    );
  return EDIT_ATTEMPT_BASE + Number(row?.n ?? 0);
}

/** Our own words in a line, folded the one way both sides of a comparison are: case, apostrophes, white space. */
const ourFold = (t: string) =>
  t
    .normalize('NFC')
    .toLowerCase()
    .replace(/['‘’ʻʼ`]/gu, "'")
    .replace(/\s+/gu, ' ')
    .trim();

/** What a line may end with after its last word: white space, emoji and their joiners. */
const TRAILING_DECOR = /[\s\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]+$/u;

/** The customs offer in every language (J1) and the read-back's «To‘g‘rimi? … «ha» deb yozing» (stage 2a), folded once. */
const OFFERS = [...Object.values(CUSTOMS_OFFER_SENTENCE), ...READBACK_ASKS].map(ourFold);

/**
 * Did our last line ASK the customer something? — then his «ok» or «ha» is an answer and deserves a reply
 * (`draftWorthy`'s `lastOutAsked`). It ends in a question mark, whatever emoji or space follows it; or it carries rule
 * 8's customs offer in any language, wherever in the line (J1): a reply that put a sentence after the offer made the
 * customer's «ha» to it a closing, dropped — and his 2 a's job never reached the VED.
 */
export function ourLineAsks(body: string | null | undefined): boolean {
  const text = (body ?? '').replace(TRAILING_DECOR, '');
  if (/[?؟？]$/u.test(text)) return true;
  const folded = ourFold(text);
  return OFFERS.some((o) => folded.includes(o));
}

/**
 * What a run's settle may write onto its ledger row: everything but the TRIGGER, the run's birth fact (written once,
 * by the reservation). `tests/unit/agent-engine-reserved.test.ts` counts the two `{ ...settle }` writes as writers of
 * `agent_runs` it cannot read, and leans on this type for why they can never write a reserved trigger (stage 1b).
 */
type RunSettle = Partial<Omit<typeof agentRuns.$inferInsert, 'trigger'>>;

/**
 * The run's tool calls and its tokens, written onto its ledger row the moment the model loop returns — before the
 * draft (stage 1a, J3). A reply that goes at once is pressed seconds later, by this run or by the minute sweep, and
 * either reads what the run CALLED: a cargo-status reply judged on a row whose calls were still unwritten (the run's
 * `finally` writes them last) is refused `status_unbacked`. The `finally` writes them again, with the outcome; a
 * failure here only logs — the press of this very run holds the calls in its hand anyway.
 */
/**
 * How many messages this run's reply may be (rule 3, `withTurn`): the setting where 0159 is there. One migration behind,
 * the approval writes ONE row with the joined text (`turnMessages`), so the model is asked for the one message every
 * reply was before 1b — never parts that would go joined past the per-message limit each was checked against (G4).
 */
async function turnPartsAllowed(): Promise<number> {
  return (await agentEngineReady()) ? readAgentTurnMaxParts() : 1;
}

/**
 * The company-wide settings a model's run speaks by, read ONCE, and the number of everything it knows (stage 9 P4,
 * `versionFor`) — taken here, before the model is called, so the draft names what the model was handed and not what
 * somebody saved while it was thinking.
 */
export async function knownNow(taught: { config: AgentConfig; facts: KbHit[]; lessons: PromptLesson[]; priceArmed: boolean }) {
  const voice = { persona: await readAgentPersonaName(), aviaDays: await aviaDays(), turnParts: await turnPartsAllowed() };
  const ready = await readyTextsFor();
  const { config, ...read } = taught;
  const version = await versionFor({ ...voice, ...read, readyTexts: ready !== null, styleGuide: config.styleApprovedAt ? config.styleGuide : null });
  return { ...voice, version, ready };
}

/**
 * The messages the reply itself may take: one fewer when a VED price was read in this run and its PDF follows the reply
 * (stage 4, P3), so the customer still gets no more messages than the setting says. A setting of 1 stays 1 — the price
 * has to be said — and the paper comes after it.
 */
async function turnRoomFor(loop: LoopResult): Promise<number> {
  if (loop.turnParts <= 1 || !loop.outcomes.some((o) => o.ok && (o.calcPrices?.length ?? 0) > 0)) return loop.turnParts;
  return (await agentQuotesReady()) && (await readAgentQuoteRules()).pdf === 'calc' ? loop.turnParts - 1 : loop.turnParts;
}

async function settleToolCalls(runId: string, settle: RunSettle): Promise<void> {
  const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, toolCalls } = settle;
  await db
    .update(agentRuns)
    .set({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, toolCalls })
    .where(eq(agentRuns.id, runId))
    .catch((err: unknown) => logger.warn({ err, runId }, '[agent] run tool calls not written early'));
}

/**
 * The ONE site a reply reaches his card and — when its plan goes at once (a hold of 0: ordinary talk, his 11 a) — is
 * pressed on the spot, with the tool calls this run made (J3, J10). Both run paths write through it, and so does a
 * tayyor matn the code writes (stage 1a P3): one door, so no reply that goes at once is written past its press — his
 * answer to the AI's question among them (stage 1b P4: the relay is an owner-started run). A reply whose plan COUNTS
 * DOWN (a price's two minutes, a talk hold he set) has its press queued for the hold's end instead (`queueHeldPress`,
 * stage 1b P4), so it leaves on its second. Neither is a reason for the run to fail: each logs, and the minute sweep
 * is the net (auto-send `pressNow`).
 */
async function writeReply(
  draft: Parameters<typeof writeDraft>[0],
  tools: readonly { name: string; ok: boolean; estimate: boolean }[],
  now: () => Date,
): Promise<WriteDraftResult> {
  const written = await writeDraft(draft);
  const plan = draft.autoPlan;
  if (written.kind === 'written' && plan?.eligible === true && plan.holdSec === 0) {
    try {
      await pressNow(written.draftId, now(), tools);
    } catch (err) {
      logger.error({ err, draftId: written.draftId }, '[agent] reply not pressed at once — the sweep will');
    }
  } else if (written.kind === 'written' && plan?.eligible === true && plan.dueAt) {
    await queueHeldPress(written.draftId, plan.digest, plan.dueAt, now());
  }
  if (written.kind === 'written') await queueReview(written.draftId);
  return written;
}

/** Whether a person holds this chat with 🙋 now — his twenty-four hours alone: a reply he typed by hand has the sweep. */
async function chatTakenByNow(ctx: AgentContext, now: Date): Promise<boolean> {
  const [conv] = await db
    .select({ humanUntil: agentConversations.humanUntil })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, ctx.managerUserId), eq(agentConversations.peerId, ctx.peerId)));
  return conv?.humanUntil != null && conv.humanUntil.getTime() > now.getTime();
}

export async function handleInbound(job: AgentInboundJob, deps: RunDeps = {}): Promise<RunResult> {
  const now = deps.now ?? (() => new Date());
  if (!(await agentTablesReady())) return { outcome: 'skipped', reason: 'not_ready' };
  const config = await readAgentConfig();
  if (!agentRunning(config) || config.ownerUserId !== job.managerUserId) return { outcome: 'skipped', reason: 'agent_off' };
  const callModel = deps.callModel ?? (aiConfigured() ? realCallModel : null);
  if (!callModel) return { outcome: 'skipped', reason: 'ai_not_configured' };

  const peerId = BigInt(job.peerId);
  const anchorId = BigInt(job.anchorTgMessageId);
  // The customer's answer to «Faylingizdan shunday o'qidim» is settled before the chat is read (stage 2a).
  if (await agentSensesReady()) await settleReadbacks(job.managerUserId, peerId);
  let ctx = await loadContext(job.managerUserId, peerId, anchorId);
  const newestIn = [...ctx.messages].reverse().find((m) => m.direction === 'in');
  if (!ctx.anchor || !newestIn || newestIn.tgMessageId !== anchorId) return { outcome: 'stood_down', reason: 'not_newest' };

  // The customer is still typing: look again shortly, never past the cap (fit-9).
  const t = now();
  const ageMs = t.getTime() - ctx.anchor.sentAt.getTime();
  const [conv] = await db
    .select({ typingAt: agentConversations.peerTypingAt })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, job.managerUserId), eq(agentConversations.peerId, peerId)));
  const attempt = await attemptFor(job);
  if (conv?.typingAt && t.getTime() - conv.typingAt.getTime() < 6_000 && ageMs < AGENT_LIMITS.typingWaitCapMs) {
    await reschedule(job, attempt, AGENT_LIMITS.typingExtendMs / 1000, deps, 'typing');
    return { outcome: 'rescheduled', reason: 'peer_typing' };
  }

  // The burst's files (stage 2a): each is being read, and the run waits a little — most spreadsheets and many photos land
  // inside it, one turn. Past it the customer is told, and the reading's end asks this very line again (`agent.event`).
  if (await askForReadings(ctx)) ctx = await loadContext(job.managerUserId, peerId, anchorId);
  if (!ctx.anchor) return { outcome: 'stood_down', reason: 'not_newest' };
  const reading = stillReading(ctx, t);
  if (reading.ids.length > 0 && !reading.waited) {
    await reschedule(job, attempt, READ_LIMITS.lookAgainS, deps, 'reading');
    return { outcome: 'rescheduled', reason: 'reading' };
  }
  // A file settled between the two reads is not waited for: the stamp takes only what is still open.
  if (reading.ids.length > 0 && (await stampWake(reading.ids, anchorId)) > 0) {
    return await sayReading(job, attempt, ctx, config, t);
  }

  // His «Ha» under the code's own question (stage 5 P1) is read by the code, before any model: it opens his code, or
  // goes to a person. Anything else he wrote is an ordinary line, answered below.
  const { answerToQuestion } = await import('./code-alone');
  const seen = ctx;
  const answer = await answerToQuestion(seen, async () => eligibleForRun(await eligibilityFacts(seen, config, t, 'anchor')).ok, t);
  if (answer.kind !== 'none') {
    if (answer.kind === 'card') {
      await afterQuestions(ctx, [{ id: answer.caseId, created: answer.created }], { draftId: null, forced: false }, { now: t, anchor: anchorId, complained: false });
    }
    const reason = answer.kind === 'opened' ? 'code_opened' : 'code_asked';
    await runLedgerRow(job, attempt, 'notice', reason);
    return { outcome: 'notice', reason };
  }

  const burst = ctx.burst.map((m) => ({ text: m.body, media: mediumOf(ctx, m), read: lineRead(ctx, m) }));
  const worthy = draftWorthy(burst, ourLineAsks(ctx.lastOut?.body));
  // «Menga yozmang» (stage 8 P1): remembered for the PERSON before anything can refuse this run — the code's reading,
  // never the model's. What they ask is still answered; nothing unasked is ever sent to them again.
  const stopping = await tendStopWords(ctx);
  // Said twice after our «tushunarli»: there is nothing left to answer.
  if (stopping === 'only' && systemReasonOfLine(ctx.lastOut?.body) === 'stop') {
    await runLedgerRow(job, attempt, 'refused', 'stop_told');
    return { outcome: 'skipped', reason: 'stop_told' };
  }
  // A burst the model cannot answer — a voice note, a photo or a file, Pashto — gets the code's tayyor matn (stage 1a
  // P3, system-reply.ts) through the same run as any reply: eligibility, the caps, the policy, the gate, one draft writer.
  // Once per silence, per kind: when our lines since the silence began already said THIS line, the customer was told —
  // and the voice or the Pashto still reaches HIM, as before, so a customer sending five voice notes is never answered by
  // nobody. A voice note beside a sticker is a voice note here too (worthy calls that burst `media_only`). «Our lines»
  // include our sends the thread lost (context `silenceOf` — an 'unknown' line, one sent with no id): the gate asks the
  // same reading before it presses one. The line answers his lines after our NEWEST send, a lost one included, and is
  // the first kind among them not yet said (the check of the F1-F3 fixes, R1): a voice note after our lost media line
  // is owed the voice line — read by the thread's burst, the photo before that line chose the media line again, told,
  // and the voice note reached nobody. Only this choice reads it: a model reply sees the thread's burst, unchanged.
  // When every kind was said, the voice notice is owed only for a voice note no earlier run of this chat judged
  // (`judgedThroughOf`): a voice note and a photo sent together are told of once by the run of the newest — the voice
  // note's own job stood down — and a photo after a voice note already told of is skipped quietly (the final check,
  // F-coalesce). Asked only of the two bursts whose choice reads lines; every other refusal is decided without it.
  const silence = worthy.worthy ? null : await silenceOf(ctx.managerUserId, ctx.peerId, ctx.messages);
  const answered = silence === null ? [] : linesAfterOurSends(ctx.burst, silence.uncopied);
  const firstJudged =
    !worthy.worthy && (worthy.reason === 'voice_only' || worthy.reason === 'media_only')
      ? linesFirstJudged(answered, await judgedThroughOf(ctx.managerUserId, ctx.peerId, anchorId))
      : answered;
  const asBurst = (lines: readonly ChatMessage[]) => lines.map((m) => ({ text: m.body, media: mediumOf(ctx, m) }));
  const system: SystemReplyReason | null =
    stopping === 'only' ? 'stop' : silence === null ? null : systemReasonOf(worthy, asBurst(answered), silence.told, asBurst(firstJudged));
  if (!worthy.worthy && stopping !== 'only' && (system === null || silence!.told.has(system))) {
    const notice = system === 'voice' ? 'voice_only' : system === 'pashto' ? 'pashto' : null;
    if (notice !== null) {
      if (await runLedgerRow(job, attempt, 'notice', notice)) await writeNotice(ctx, notice);
      return { outcome: 'notice', reason: notice };
    }
    // A ledger row, so the sweep's deploy-gap pass does not ask again every minute.
    await runLedgerRow(job, attempt, 'refused', worthy.reason);
    return { outcome: 'skipped', reason: worthy.reason };
  }
  if (worthy.worthy && worthy.greetingOnly && ageMs < AGENT_LIMITS.greetingWaitMs) {
    await reschedule(job, attempt, (AGENT_LIMITS.greetingWaitMs - ageMs) / 1000, deps, 'greeting');
    return { outcome: 'rescheduled', reason: 'greeting_only' };
  }

  const eligFacts = await eligibilityFacts(ctx, config, t, 'anchor');
  const elig = eligibleForRun(eligFacts);
  if (!elig.ok) {
    await runLedgerRow(job, attempt, 'refused', elig.reason);
    // One of two refusals here he is told of (J33): a loop is his to look at — said once, never throwing. A line refused
    // because he WAS told (the hold) is not said again: the notice already promised the half hour.
    if (elig.reason === 'loop' && !eligFacts.loopVerdict.held) await sayLoop(ctx, eligFacts.loopVerdict, t);
    // …and a customer writing on under the pause a colleague's line started, when that line closed a question he was
    // promised an answer to: nobody would know of him (case-by-hand). Under 🙋 the chat is somebody's already.
    if (
      elig.reason === 'human_active' &&
      !(await chatTakenByNow(ctx, t)) &&
      !(await takeoverAwaitsAnswer({ managerUserId: ctx.managerUserId, peerId: ctx.peerId }, t))
    ) {
      const { sayStillAsked } = await import('./case-by-hand');
      await sayStillAsked(ctx, t);
    }
    return { outcome: 'refused', reason: elig.reason };
  }

  // A tayyor matn calls no model: its run row names none, and its tokens are zero — counted by the caps like any run.
  const reserved = await reserve(job, attempt, config, t, system ? null : STAFF_MODEL);
  if (reserved === 'duplicate') return { outcome: 'stood_down', reason: 'duplicate' };
  if (reserved.startsWith('capped:')) {
    const fresh = await runLedgerRow(job, attempt, 'capped', reserved.slice(7));
    if (fresh) await capNoticeOnce(ctx, reserved.slice(7), t);
    return { outcome: 'capped', reason: reserved.slice(7) };
  }
  const runId = reserved.slice(3);

  const started = Date.now();
  let settle: RunSettle = { outcome: 'error', error: 'unknown' };
  try {
    // A complaint is told and carded BEFORE the model thinks (stage 3a P5): «rahbarga yetkazdim» in seconds, whatever the
    // model then writes. Dynamic, like the signals: the modules are the case's, not every run's import.
    const { tendComplaint } = await import('./complaint-case');
    const complaining = { managerUserId: ctx.managerUserId, peerId: ctx.peerId, clientId: ctx.identity.clientId, leadId: ctx.identity.leadId, burst: ctx.burst };
    const complaintRun = { runId, now: t, anchor: anchorId, locale: systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript) };
    await tendComplaint(complaining, { ...complaintRun, labelled: false });
    const facts = await generalFacts();
    // His lessons, read once beside the facts (§3.3): the head is the same bytes in every round of this run.
    const taught = await promptLessons();
    const canary = `gsr-${randomBytes(4).toString('hex')}`;
    const day = tashkentDay(t);
    // His price act, read once: the head, the avia tool and the avia rule below agree for the whole run (§1.2) — and
    // his calculation act beside it (SPEC-P2-v2 §1.6).
    const act = { priceArmed: await priceActArmed() };
    const calcArmed = await calcActArmed();
    // …and whether it quotes the VED's answers with his markup (SPEC-P2-v2 §2.3): a chat with an answered linked job.
    const calcPricing = await calcPricingFor(ctx);
    // The chat a question to a person opens its case in (stage 1b P2, tools `ask_owner`): the model's run, where the
    // engine's tables are. A tayyor matn calls no model and asks nobody; one migration behind, the run is today's.
    const seen = burstSeenAt(ctx);
    const ask: AskChat | null =
      !system && (await agentEngineReady())
        ? {
            runId,
            anchorTgMessageId: anchorId,
            burstSeenAt: seen ? new Date(seen) : null,
            // Questions go to colleagues by topic (3a): the model is asked for it only while that is switched on.
            // Whose customer he is (P4) belongs to the same switch: without topics nothing would reach that seller.
            ...((await askByTopic()) ? { topics: true, colleague: await chatColleague(ctx.identity, ctx.managerUserId, now()) } : {}),
          }
        : null;
    // A tayyor matn calls no model (stage 1a P3): its reply is the code's, its tokens zero, and every step below is the
    // one any reply takes. The model's run reads the persona's name once, like the lessons — and the flight's days
    // (stage 1a P7), which the head, the avia tool and the memory then all say alike.
    const knows = system ? null : await knownNow({ config, facts, lessons: taught.lessons, priceArmed: act.priceArmed });
    const loop = system
      ? systemLoop(ctx, system)
      : await runLoop({
          ctx,
          config,
          facts,
          day,
          canary,
          callModel,
          now,
          priceArmed: act.priceArmed,
          calcArmed,
          calcPricing,
          calcRequestId: null,
          lessons: taught.lessons,
          persona: knows!.persona,
          aviaDays: knows!.aviaDays,
          turnParts: knows!.turnParts,
          ask,
          openCode: ask !== null && (await positionOf('open_code')) !== 'odam',
          money: ask !== null && (await agentMoneyReady()),
          waiting: await waitingReplyWords(ctx),
          ready: knows!.ready,
        });
    settle = {
      inputTokens: loop.usage.inputTokens,
      outputTokens: loop.usage.outputTokens,
      cacheReadTokens: loop.usage.cacheReadTokens,
      cacheWriteTokens: loop.usage.cacheWriteTokens,
      toolCalls: loop.tools.map((x) => ({ name: x.name, ok: x.ok, text: x.text, estimate: x.estimate, ...(x.digest ? { digest: x.digest } : {}) })),
    };
    await settleToolCalls(runId, settle);
    const readyTurn = system ? null : await readyTurnOf(loop, ctx);
    // «Botmisiz?» answered by code before anything judges the reply (his 1 b): the honest line in front of it — or, when
    // the model wrote nothing (the burst asked only that), as the reply itself. A tayyor matn is the code's whole reply:
    // no road rule reads it («send it as text» is no hand-over in a flight's chat). The flight's address, asked of a
    // person earlier and still not given, stays on whatever draft this run writes. Then the turn is put together
    // (stage 1b P1): the parts fitted into the messages rule 3 allowed, the joined text made from them — and (P2) the
    // holding line the chat's open questions owe, as its last part, when it rides the model's words.
    const composed = withStandingAvia(
      system
        ? loop.compose
        : withBotAnswer(withAviaRule(withSellerLine(withRailRule(loop.compose, ctx), loop, ctx, ask?.colleague ?? null), loop, ctx, act), ctx),
      ctx,
    );
    // The questions this run put to a person (stage 1b P2, `ask_owner`): the cases it opened, or found open.
    const asked = loop.outcomes.flatMap((o) => (o.case ? [o.case] : []));
    // What this run noted about the chat (SUHBAT YOZUVI, rule 19) — before the reply's own fate: a run that writes no
    // reply still read the customer. Only a run offered the record (the one offered `ask_owner`); never a tayyor matn.
    if (ask !== null) await rememberRun(ctx, loop.compose, runId, t);
    // The model's own label raises one too, and `ask_owner` may have opened it meanwhile; while it stands this run
    // promises no «aniqlashtiryapman» (P5-7).
    const complained = await tendComplaint(complaining, { ...complaintRun, labelled: ask !== null && loop.compose.category === 'complaint' });
    const readback = system || composed.needsOwner ? null : readbackFor(ctx, composed.language);
    // «Kod ochaymi?» goes as the turn's last part. A reply a person must finish, or one that says a paper back first,
    // cannot carry it — his «ha» would answer the wrong thing — and the code is asked of a person instead.
    const asksCode = loop.outcomes.findLast((o) => o.asksCode)?.asksCode ?? null;
    const { cardInstead, questionPart } = await import('./code-alone');
    const personOpens = async () => {
      const instead = asksCode ? await cardInstead(asksCode.actId) : null;
      if (instead) asked.push(instead);
    };
    const question =
      asksCode && !composed.needsOwner && !readback
        ? questionPart(asksCode.actId, systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript))
        : null;
    if (asksCode && !question) await personOpens();
    if (question) composed.replyNeeded = true;
    if (!composed.replyNeeded && !composed.needsOwner && readback) composed.replyNeeded = true;
    if (!composed.replyNeeded && !composed.needsOwner) {
      // The customer wrote on over a reply that still waits, and nothing in it needs an answer («Xo‘p, kutaman»): that
      // reply stands, answering up to the line read here (third check, R1). Before this run's own row says «judged» —
      // a press in between waits for that word.
      await moveWaitingReply(ctx);
      // Nothing for the customer but the question went: the holding line alone, then the case's card (stage 1b P2).
      // (The turn's parts change neither flag, so this is asked before anything about a line is read.)
      await afterQuestions(ctx, asked, { draftId: null, forced: false }, { now: t, anchor: anchorId, complained });
      if (!complained) await afterHandover(ctx, { now: t, anchor: anchorId });
      settle = { ...settle, outcome: 'no_reply', error: null };
      return { outcome: 'no_reply' };
    }
    const turnRoom = await turnRoomFor(loop);
    const holding = complained ? null : await holdingOwed(ctx, composed, asked, t, turnRoom);
    const rides = holding !== null && holding.ride && holding.decision.ok;
    // What was read off the customer's file, said back until they type «ha» (stage 2a) — the code's block, never the
    // model's words. Not on a tayyor matn, nor on a reply his ✏️ will replace whole.
    const drafted = withTurn(composed, turnRoom, rides && holding.decision.ok ? holding.decision.text : null, readback?.part ?? question);

    const memory = memoryFor(ctx, loop, facts, canary);
    // Every message of the turn as its own, and the whole as one (`checkTurn`, stage 1b P1).
    const judged = await policyFor({
      managerUserId: ctx.managerUserId,
      peerId: ctx.peerId,
      parts: partsOfReply(drafted),
      memory,
      strip: stripFor(ctx),
    });
    // Every note goes in with its code beside it (stage 1a, K5): the auto layer reads a note by what it IS.
    // `validateActions` fills in the codes of the notes it writes.
    const noteCodes: NoteCode[] = [];
    // A draft the avia guard holds asks him for the address (review R2).
    const guarded = withAviaGuard(drafted, judged, loop, ctx);
    // A turn the guard forced only NOW carries a line it may not (stage 1b P2): his ✏️ replaces the whole turn and would
    // drop it. So the turn is put together again without the line and judged again — what is judged is what is written —
    // and the line goes alone after the write (`afterQuestions`: the case is still owed).
    const forcedLate = (rides || question !== null) && guarded.needsOwner;
    if (forcedLate && question) await personOpens();
    // The read-back goes with it: his ✏️ would replace the block too, and a block nobody sent confirms nothing.
    const bare = forcedLate ? withTurn(composed, turnRoom, null) : null;
    const policy = bare
      ? await policyFor({ managerUserId: ctx.managerUserId, peerId: ctx.peerId, parts: partsOfReply(bare), memory, strip: stripFor(ctx) })
      : judged;
    const c = bare ? withAviaGuard(bare, policy, loop, ctx) : guarded;
    const ridesNow = rides && !forcedLate;
    const { actions, notes } = validateActions(c, ctx, loop.outcomes, t, noteCodes);
    const many = settleCalcPrices(memory, c);
    if (many) {
      notes.push(many);
      noteCodes.push('calc_price_many');
    }
    // A note that names a road's price is no note a «write it as text» line can be about (§4.4 finding 2: a tayyor
    // matn's card carries no note but the late one).
    const rail = system ? null : railNote(ctx, c);
    if (rail) {
      notes.push(rail);
      noteCodes.push('rail');
    }
    const tariffMismatch = loop.outcomes.some((o) => o.tariffMismatch);
    if (tariffMismatch) {
      notes.push("Sayt narxi va /admin/tarif farq qiladi — yo'lkira narxi aytilmadi.");
      noteCodes.push('tariff_mismatch');
    }
    // A card written long after the customer's message says so, first, with the job's reason
    // when it has one (2026-10-29: a pull-made card 23 minutes late looked like a fresh one).
    const late = lateNote({ anchorSentAt: ctx.anchor.sentAt, waitingSince: ctx.burst[0]?.sentAt ?? null, writtenAt: now(), origin: job.origin });
    if (late) {
      notes.unshift(late);
      noteCodes.unshift('late');
    }

    if (readyTurn) policy.warnings.push(...readyTurn.hits);
    // A tayyor matn read none of his lessons: its draft says so (§3.7 counts a lesson's rate by the drafts that read it).
    const lessonSet = system ? null : taught.mark;
    const input = {
      runId,
      ctx,
      compose: c,
      policy,
      memory,
      actions,
      notes,
      noteCodes,
      lessonSet,
      version: knows?.version ?? null,
      calcCardLine: calcCardLineOf(loop.outcomes),
      system,
      // The cases whose holding line rides this turn — pointed at the draft inside its own transaction (stage 1b P2).
      ...(ridesNow && holding ? { holdingCaseIds: holding.caseIds } : {}),
      ...(readyTurn ? { blocks: readyTurn.placed(partsOfReply(c).map((p) => p.body)) } : {}),
      ...(readback && partsOfReply(c).some(isReadback) ? { readback: { sheet: readback.sheet, md5: readback.md5 } } : {}),
    };
    // «O'zi yuborish» (§18.3) — the INBOUND run's alone: judged on the very row about to be written,
    // after the policy and the actions, and written beside it in `createDraft`'s own transaction.
    const autoPlan = await autoPlanFor({ draft: autoShapeOf(draftFromRun(input)), tools: loop.tools, now: now() });
    // A calculation the machine will not land by itself carries what he decides his ✅ by (SPEC-P2-v2 §1.1): a
    // waited duplicate, a file the VED will not get. Only ever on a plan already refused (the facts that write them
    // refuse it), so no countdown rides a card these lines were added to.
    if (autoPlan?.cardNotes?.length) {
      notes.push(...autoPlan.cardNotes);
      noteCodes.push(...(autoPlan.cardNoteCodes ?? []));
    }
    // 🙋 pressed while the model was thinking: the start of this run had asked whose the chat is, and the press has since
    // retired every card and closed every question it had. Asked again on the last step before anything is written —
    // the answer is the one a line that came after the press gets, and the customer is his to answer.
    if (await chatTakenByNow(ctx, now())) {
      settle = { ...settle, outcome: 'stood_down', error: 'human_active' };
      return { outcome: 'stood_down', reason: 'human_active' };
    }
    // The ONE site a reply of this run is written — the model's and the code's tayyor matn alike (J10): whatever
    // follows a write (P1's press of a reply that goes at once) follows every reply.
    const written = await writeReply({ ...input, autoPlan }, loop.tools, now);
    // The customer's language, remembered for the next «ok» — only what his message SAID (fix pass 6, the hunt #3), read
    // over his whole burst as the memory reads it (fix pass 7, `localeToRemember`).
    const locale = localeToRemember(ctx);
    await db
      .insert(agentConversations)
      .values({ managerUserId: ctx.managerUserId, peerId: ctx.peerId, locale })
      .onConflictDoUpdate({
        target: [agentConversations.managerUserId, agentConversations.peerId],
        set: { locale, updatedAt: new Date() },
      });
    if (written.kind === 'written') await noteRoadAsked(ctx, written.draftId, input.blocks, now());
    // The questions this run put to a person (stage 1b P2): a holding line still owed after the write goes alone — for
    // the chat's open cases, or for a draft a RULE held for his ✏️ (`forcedQuestion`: rail's price, the flight's
    // address — never `needsOwner` alone: a question the model raised through the old field is the pre-1b ✍️ flow,
    // which told the customer nothing, and a run that offers `ask_owner` has no such field) — and each case it OPENED
    // gets its card. Never at the draft's cost.
    await afterQuestions(
      ctx,
      asked,
      { draftId: written.kind === 'written' ? written.draftId : null, forced: c.forcedQuestion !== undefined },
      { now: t, anchor: anchorId, complained },
    );
    if (!complained) await afterHandover(ctx, { now: t, anchor: anchorId });
    // «I can't open it, write it» goes at once, on a card that makes no sound: the file itself still has to reach a
    // person's eyes — a program or an archive that was not opened, a paper that could not be read, a payment receipt.
    if (written.kind === 'written' && system === 'media') await noticeFiles(ctx, runId, forPerson(ctx));
    else if (written.kind === 'written' && system === 'voice') await noticeFiles(ctx, runId, forPerson(ctx).filter((r) => r.reason !== 'ears_off'));
    // A video read by its pictures still has a sound track nobody heard, whatever was answered (his 2026-12-30).
    else if (written.kind === 'written') await noticeFiles(ctx, runId, unheardVideos(ctx));
    // This reply took the place of the card that asked for the flight's address: the pair hear that nobody has given it
    // (third check, D4), at most once a day.
    if (written.kind === 'written' && c.aviaWaits) await remindAviaWaits(ctx, { question: c.aviaWaits.question, since: new Date(c.aviaWaits.since) }, now());
    // A big load tells the people he chose (stage 1a §4.5, his 3 b) — once the draft is written, «AI javob
    // tayyorladi», and never at the draft's cost: its own catch. Dynamic, like the sweep's steps: the signal's
    // modules are the job's, not every run's import.
    if (written.kind === 'written') {
      try {
        const { signalBigCargo } = await import('./big-cargo');
        await signalBigCargo(ctx, loop.outcomes, now());
      } catch (err) {
        logger.warn({ err, runId }, '[agent] big-cargo signal failed');
      }
    }
    // `question_gone` is an answer's redraft's alone (`answers`), never this run's — stood down all the same if it came.
    const stood = written.kind === 'written' ? null : written.kind;
    settle = { ...settle, outcome: stood ? 'stood_down' : 'draft', error: stood };
    return stood !== null ? { outcome: 'stood_down', reason: stood } : { outcome: 'draft', draftId: written.draftId, blocked: !policy.ok };
  } catch (err) {
    logger.error({ err, runId }, '[agent] run failed');
    settle = { ...settle, outcome: 'error', error: err instanceof Error ? err.message.slice(0, 300) : 'error' };
    return { outcome: 'error', reason: String(settle.error) };
  } finally {
    await db
      .update(agentRuns)
      .set({ ...settle, durationMs: Date.now() - started })
      .where(eq(agentRuns.id, runId))
      .catch((err: unknown) => logger.error({ err, runId }, '[agent] run not settled'));
  }
}

/**
 * The figures the PROMPT dictates (incident 2026-10-29): rule 8 tells the
 * model the truck takes «eng kamida 1 kub yoki 100 kg», rule 9 the flight
 * «eng kamida 1 kg … taxminan 3-5 kun» — from `AGENT_LIMITS`, the numbers the
 * tools obey, and the flight's days from his setting (avia-days
 * `aviaDaySources`, stage 1a P7 — and his setting again at every press,
 * `withAviaDaysNow`). Their only source in the policy was the seeded knowledge, which
 * he may retire or re-word: then the reply said the minimum it was told to
 * say and lost its ✅ for it. The company's rule is a source of its own,
 * whatever the knowledge holds — said as the kinds it is (a measure, the
 * flight's days), never as money, and in its own UNIT (review): unitless, its
 * «1 kub» vouched for «1 kg», its «100 kg» for «100 kub» and a count of 100
 * cartons, the flight's «2 kun» for «2 soatda». The flight's days vouch only
 * for a day count said of the flight (`sourceFor`). Each minimum is its road's
 * and a MINIMUM's (second review): unmoded, the truck's «100 kg» vouched for
 * «Avia orqali eng kamida 100 kg» (the flight takes 1 kg), and shapeless, for
 * «Sizning 100 kg yukingiz Toshkentga yetib keldi» — a weight nobody stated.
 */
const COMPANY_RULE_SOURCES: readonly NumberSource[] = [
  { value: AGENT_LIMITS.minShipment.m3, kind: 'measure', label: COMPANY_RULE, origin: 'kb', mode: 'road', unit: 'm3', said: 'minimum' },
  { value: AGENT_LIMITS.minShipment.kg, kind: 'measure', label: COMPANY_RULE, origin: 'kb', mode: 'road', unit: 'kg', said: 'minimum' },
  { value: AGENT_LIMITS.avia.minKg, kind: 'measure', label: COMPANY_RULE, origin: 'kb', mode: 'air', unit: 'kg', said: 'minimum' },
];

/**
 * The language the customer CONFIDENTLY said earlier in the chat's window, before this burst (fix pass 7, the check #4):
 * what an unmarked burst — «GS777», «5 куб 800 кг», «👍» — leans on when the conversation has no stored language yet.
 * A text that is nothing but a code or a number with its unit says no language, and a first message that says none
 * stays his.
 */
function windowLocale(ctx: Pick<AgentContext, 'messages' | 'burst'>): AgentLocale | null {
  const inBurst = new Set(ctx.burst.map((m) => m.id));
  for (let i = ctx.messages.length - 1; i >= 0; i -= 1) {
    const m = ctx.messages[i]!;
    if (m.direction !== 'in' || inBurst.has(m.id) || !m.body) continue;
    const g = detectLocale(m.body);
    if (g.confident && g.locale !== null) return g.locale;
  }
  return null;
}

/**
 * The customer's language over his whole BURST — every line since our last message, which is what the reply answers —
 * never the last line alone (0148 fix): «Ассалому алайкум» / «Гуанчжоудан юк бор эди» / «5 куб 800 кг» says Uzbek in
 * its first line and nothing in its last. An unconfident guess that LEANS — on the conversation's language (stored,
 * else what the window confidently said, fix pass 7), on the one language its greetings said, or on Uzbek's word
 * endings (fix pass 5, locale `uzbekEndingLean`) — admits only that language (fix pass 4, auto-gate `languageAdmits`):
 * «Здравствуйте» over unmarked words let an Uzbek reply go to a Russian customer, and it was no mark of Russian either.
 */
export function customerLocaleOf(
  ctx: Pick<AgentContext, 'burst' | 'anchor' | 'messages' | 'storedLocale' | 'readings'>,
): { locale: AgentLocale | null; confident: boolean; leans?: true } {
  const said = ctx.burst.length > 0 ? ctx.burst.map((m) => m.body).join('\n') : (ctx.anchor?.body ?? '');
  // Nothing typed, something said: the language the speech service heard — never «confident», so no price goes on it alone.
  const spoken = said.trim() === '' && ctx.storedLocale === null ? spokenLocale(ctx) : null;
  if (spoken !== null) return { locale: spoken, confident: false };
  const previous = ctx.storedLocale ?? windowLocale(ctx);
  const guess = detectLocale(said, previous);
  const leans =
    !guess.confident &&
    guess.locale !== null &&
    (guess.locale === previous || guess.locale === greetingLean(said) || guess.locale === uzbekEndingLean(said));
  return { locale: guess.locale, confident: guess.confident, ...(leans ? { leans: true as const } : {}) };
}

/** The language of the burst's newest voice note, by the speech service's own code. */
function spokenLocale(ctx: Pick<AgentContext, 'burst' | 'readings'>): AgentLocale | null {
  const refs = new Set(ctx.burst.map((m) => m.ref));
  const code = (ctx.readings ?? []).filter((r) => refs.has(r.messageRef) && r.result?.heard).at(-1)?.result?.heard?.language ?? '';
  return ({ uz: 'uz', uzb: 'uz', ru: 'ru', rus: 'ru', en: 'en', eng: 'en' } as const)[code] ?? null;
}

/**
 * The language the chat REMEMBERS after this turn (fix pass 7, the check #1): what this turn's own reading decided —
 * a confident guess, or one that leans on what the customer said (his greeting, his Uzbek endings, the language he
 * said before) — never the model's reply language, never an unconfident fallback (fix pass 6, the hunt #3). The last
 * line alone remembered nothing of «Здравствуйте» / «Груз из Гуанчжоу, 5 куб», and every later «800 кг» was held.
 */
export function localeToRemember(ctx: Pick<AgentContext, 'burst' | 'anchor' | 'messages' | 'storedLocale' | 'readings'>): AgentLocale | null {
  const g = customerLocaleOf(ctx);
  return g.locale !== null && (g.confident || g.leans === true) ? g.locale : ctx.storedLocale;
}

/**
 * What the run learned, kept on the draft so ✅ re-runs the policy on the same evidence (leak-3). `ownerAnswer`: his
 * ✍️ answer this redraft is made of (spec SPEC-P1-v2 §2.2) — a SOURCE, read as a fact is (`ownerAnswerSources`), for
 * this draft alone; it adds nothing to the phones, links, names or Han text a reply may carry (an address or a
 * phone is his ✏️ text, verbatim — the bot refuses one in an answer).
 */
/**
 * `loop` without `turnParts` (stage 1b P1): how many messages a reply may be decides how the reply is CUT, never what a
 * figure in it vouches for, so the memory neither reads it nor asks its callers (and their fixtures) to carry it.
 */
export function memoryFor(ctx: AgentContext, loop: Omit<LoopResult, 'turnParts'>, facts: KbHit[], canary: string, ownerAnswer: string | null = null): PolicyMemory {
  // His «Temir yo'l mendan so'rasin»: in a chat about rail no figure the
  // machine found may carry a price — not the truck's website figure worded
  // as a rail one, not the avia rate. Dropped from the memory the ✅ re-runs
  // the policy on, so G1 blocks every money figure in the body, at the write
  // AND at the press; only his own ✏️ words (the owner subset) can say one.
  // Asked of the reply and of the chat's inbound window, not the burst alone
  // (final review K18): «temir yo'l bilan qancha?», his «aniqlab aytaman»,
  // then «5 kub, 800 kg» left the rail question one burst back and «Temir
  // yo'l bilan taxminan 960 $» passed on the truck's figure.
  const rail = railChat(ctx, loop.compose);
  const road = chatRoadOf(ctx, loop);
  const found = loop.outcomes.flatMap((o) => o.sources).filter((s) => !rail || s.kind !== 'money');
  const sources: NumberSource[] = [...customerNumberSources(ctx.messages), ...found];
  // General facts are in every prompt: their non-money figures, phones and
  // links count as said by the company (a kb money figure never does — it
  // reads as `customer_money`, money-9). Each fact is read ALONE (B2): the
  // payment fact names money, and joined to the rest it made every street
  // number and hour of every other fact a price nobody may repeat.
  for (const f of facts) sources.push(...factSources(f.answer, 'kompaniya bilimi'));
  sources.push(...COMPANY_RULE_SOURCES, ...aviaDaySources(loop.aviaDays));
  // LAST: figures read off a file nobody confirmed (stage 2a). A figure the customer also TYPED, or a tool gave, is
  // theirs (the first source that fits vouches); one only the paper holds makes the reply a warning, never a statement.
  sources.push(...unconfirmedSources(ctx));
  // His answer's figures — but never money in a rail chat (his price, his ✏️; rail is a forced question anyway).
  if (ownerAnswer !== null) sources.push(...ownerAnswerSources(ownerAnswer).filter((s) => !rail || s.kind !== 'money'));
  // …and so are the figures of the note the chat came back with (stage 3a P5): the owner's words, on the owner's terms.
  if (ctx.record?.returnNote) sources.push(...ownerAnswerSources(ctx.record.returnNote).filter((s) => !rail || s.kind !== 'money'));
  const urls = [...facts.flatMap((f) => f.urls), ...loop.outcomes.flatMap((o) => o.allowedUrls ?? [])];
  const { mapUrls, allowedUrls } = splitUrls(urls);
  return {
    language: loop.compose.language,
    customerScript: ctx.customerScript,
    sources,
    allowedPhones: [...facts.flatMap((f) => f.phones), ...loop.outcomes.flatMap((o) => o.allowedPhones ?? [])],
    allowedUrls,
    mapUrls,
    askedLocation: askedLocation(ctx.burst.map((m) => m.body)),
    // Either estimate tool — the truck's website figure or the avia rate × kg
    // (his 2026-10-24) — makes G11 apply: «taxminan» and «boj, QQS alohida».
    hasEstimate: !rail && loop.outcomes.some((o) => o.estimate === true),
    // …and a truck figure priced FROM our China warehouses asks for the
    // condition and the factory leg too (his third set «3»).
    // A VED answer's price (SPEC-P2-v2 §2.3) priced a job submitted from our warehouses: the same two sentences — the
    // condition the VED priced on reaches the customer by the rule that already holds a truck estimate to it.
    fromOurWarehouse:
      !rail && loop.outcomes.some((o) => o.fromOurWarehouse === true && (o.estimate === true || (o.ok && (o.calcPrices?.length ?? 0) > 0))),
    // The chat is the flight's and no truck's (his fourth set «2»): the reply
    // may state no China address — the flight's is his to give. The one road
    // rule the card's question asks too (`chatRoadOf`, review D4, R1-R2).
    // Not gated on rail (#1540): rail takes the machine's money out of the reply, and the
    // flight's address is a rule of its own — «Poyezd kerak emas, avia bilan» is the flight's.
    aviaOnly: road === 'air',
    // The flight was spoken of and the rule did not decide it is the chat's
    // road (#1539): a reply giving our warehouse's address keeps its ✅ and the
    // card says so — a chat the words misread costs him one look, never a
    // flight sent to a truck's warehouse in silence.
    aviaMentioned: road !== 'air' && aviaSpokenOf(ctx, road, loop.outcomes.some((o) => o.blocks?.some((b) => b.kind === 'address_cn'))),
    // Every figure this run QUOTED (spec §1.3): what the send step, his ✅ and the machine's press price again with
    // the same function (estimate.ts `reprice`). Never in a rail chat — there no machine figure goes out at all.
    estimates: rail ? [] : loop.outcomes.flatMap((o) => (o.priced ? [o.priced] : [])),
    // …and every VED answer `calc_price` priced (SPEC-P2-v2 §2.3) — the CLIENT price only (law 4). Never in a rail chat.
    calcPrices: rail ? [] : loop.outcomes.flatMap((o) => (o.ok && o.calcPrices ? o.calcPrices : [])),
    // The table is China → Tashkent (spec §1.8): the customer named another city or region anywhere in what he
    // wrote — the window and the burst — and an estimate reply then waits for his ✅ (a gate fact, never a block).
    // …or a paper of his names it as the place the goods go to, confirmed or not (stage 2a).
    foreignDestination: namesForeignPlace([
      ...[...ctx.messages.filter((m) => m.direction === 'in'), ...ctx.burst].map((m) => m.body),
      ...papersGoTo(ctx),
    ]),
    // What this run quoted, for the next run's `lastQuote` (review R1).
    quotedRoad: rail ? null : quotedRoadOf(loop),
    quotedAir: rail ? null : (loop.outcomes.find((o) => o.air)?.air ?? null),
    // The auto layer's two facts of the chat itself (spec §1.1, §4): a rail chat's money is his, and the
    // customer's language as the message the draft answers says it — read once here, so the scheduling and the
    // press judge the same thing.
    rail,
    // The burst's language and what it leans on (`customerLocaleOf` — the same reading the chat remembers).
    customerLocale: customerLocaleOf(ctx),
    // The Chinese the facts this run read hold (his fourth set): a reply that
    // quotes a warehouse address verbatim is measured in its OWN script.
    quotableHan: hanOnly([...facts.map((f) => f.answer), ...loop.outcomes.flatMap((o) => o.factTexts ?? [])].join('')),
    // The facts this run read — the prompt's general ones and what kb_search
    // returned — may name the colleague they point at (B9), as they may carry
    // his phone.
    factNameWords: nameWordsOf([...facts.map((f) => f.answer), ...loop.outcomes.flatMap((o) => o.factTexts ?? [])]),
    // The road the customer asked about — his burst's, else the chat's — is the one a reply's day count
    // naming no road is the time of: «Mashinada 5 kunda kelsinmi?» is never answered on the flight's five.
    askedMode: askedModeOf(ctx),
    // His 13 + ⭐3 (K29): a Persian or Chinese reply comes with its Uzbek translation, or carries no ✅.
    hasGloss: glossReadable(loop.compose.glossUz),
    ownCodes: ctx.identity.codes.map((c) => c.clientCode),
    managerName: ctx.identity.managerName,
    canary,
  };
}

/** The figures of the readings nobody confirmed, as sources of origin `read` — measures and counts, never money. */
function unconfirmedSources(ctx: Pick<AgentContext, 'readings'>): NumberSource[] {
  return papersIn(ctx, 'unconfirmed').flatMap((p) =>
    extractNumbers(readingBody(p.result))
      .filter((f) => f.kind !== 'money')
      .map((f): NumberSource => ({ value: f.value, kind: f.kind, label: 'fayldan o‘qilgan (tasdiqlanmagan)', origin: 'read', ...(f.fixed ? { fixed: true } : {}) })),
  );
}

/**
 * The one road the customer asked about — his burst's, else the chat's
 * inbound window's; null for none or more than one. Statement by statement,
 * the newest that CHOOSES a road decides (#1539, #1540): «Avia qimmat ekan,
 * kargo bilan necha kunda?» asks the truck's days, «Fura emas temir yo'l
 * kerak» the rail's, and the goods after it («Tovar: tikuv mashinalari») choose
 * nothing. A road only turned down points at the other one when nothing
 * earlier chooses; then the one road the lines name, as before.
 */
export function askedModeOf(ctx: Pick<AgentContext, 'burst' | 'messages'>): TravelMode | null {
  const burst = ctx.burst.map((m) => m.body);
  const window = ctx.messages.filter((m) => m.direction === 'in').map((m) => m.body);
  for (const texts of [burst, window]) {
    let turnedDown: TravelMode | null = null;
    for (const st of texts.flatMap((t) => statementsOf(t, CLAUSE)).reverse()) {
      const c = roadChoiceIn(st);
      // Rail named, not turned down, and no other road chosen beside it.
      if (namesMode(st, 'rail') && !railRefusedIn(st) && c !== 'air' && c !== 'road' && c !== 'both') return 'rail';
      if (c === 'both') return null;
      if (c === 'air' || c === 'road') return c;
      if (c === 'not_air' || c === 'not_road') turnedDown ??= c === 'not_air' ? 'road' : 'air';
    }
    if (turnedDown) return turnedDown;
    const named = oneModeIn(texts.join('\n'));
    if (named) return named;
  }
  return null;
}

/**
 * The flight was put on the table (#1539, #1540, #1541): by the customer in
 * any line — chosen, asked about or turned down — by a line of ours that
 * prices or offers it («Avia bilan yuborsangiz 2–5 kunda keladi»), by the
 * quote he approved, or by a run that priced both roads. A line of ours that
 * only says what the flight does not carry (the seeded «Avia orqali litiy
 * batareya … yuborilmaydi») puts no flight on the table. NOTHING said later
 * takes it off: #1540 let a later truck word settle the chat, and the leg to
 * our warehouse, the delivery in Andijan, a past shipment or a refusal the
 * words missed («фура не успеет») each read as that truck — the warning went
 * silent on exactly the chats it exists for. A look on a chat the customer
 * really moved to the truck costs one glance.
 *
 * `roadAnswered` — this run was handed the China address as a ready text, which the tool gives only for a truck the
 * customer chose in answer to «avto yoki avia?» (stage 3b): that question of ours, word for word, is then no offer of
 * the flight. Every other line, his own above all, is read as before.
 */
function aviaSpokenOf(ctx: Pick<AgentContext, 'messages' | 'lastQuote'>, road: QuotedRoad | null, roadAnswered = false): boolean {
  if (road === 'both') return true;
  const q = ctx.lastQuote;
  if (q && (q.road === 'air' || q.road === 'both')) return true;
  return ctx.messages.some((m) => (m.direction === 'in' ? airMentionIn(m.body) : !(roadAnswered && isRoadQuestion(m.body)) && ourLineOffersAir(m.body)));
}

/** A line of ours that prices the flight or offers it — never one that only says what it does not carry. */
function ourLineOffersAir(body: string): boolean {
  const priced = pricedRoadOf(body);
  if (priced === 'air' || priced === 'both') return true;
  return statementsOf(body, RAIL_SENTENCE)
    .filter((sentence) => !PROHIBITS.test(sentence))
    .some((sentence) => statementsOf(sentence, CLAUSE).some((st) => ['air', 'both'].includes(roadChoiceIn(st) ?? '')));
}

/**
 * This run asked the truck's price, whatever the tool answered (review D5): a
 * refused estimate is still a truck being talked about, and so is a podklyuch
 * or yo'lkira checklist — the truck sections (review R1).
 */
function truckAsked(loop: Pick<LoopResult, 'tools' | 'outcomes'>): boolean {
  return (
    loop.tools.some((t) => t.name === 'yolkira_estimate') ||
    loop.outcomes.some((o) => (o.estimate === true && !o.air) || (o.checklist !== undefined && TRUCK_SECTIONS.includes(o.checklist.section)))
  );
}

/** Pure: the road THIS run priced or asked — stored on the draft, so the next run knows what was quoted (`lastQuote`). */
export function quotedRoadOf(loop: Pick<LoopResult, 'tools' | 'outcomes'>): QuotedRoad | null {
  const air = loop.outcomes.some((o) => o.air);
  const truck = truckAsked(loop);
  return air && truck ? 'both' : air ? 'air' : truck ? 'road' : null;
}


/**
 * Pure: the road the customer CHOSE in these lines, the newest statement that
 * chooses one winning (the checklist's rule), read by `roadChoiceIn` — a road
 * word in a form that picks the road, never the goods («Tikuv mashinasi») or
 * the company («kargongiz»), and a road turned down in the same breath («Avia
 * qimmat ekan», «Mashinada emas») is the other one (review #1538). Null: no
 * road chosen.
 */
export function roadChosenIn(texts: readonly string[]): QuotedRoad | null {
  // Each statement with its own end: a question about a road asks for it (#1540).
  const statements = texts.flatMap((t) => statementsOf(t, CLAUSE)).reverse();
  for (const st of statements) {
    const c = roadChoiceIn(st);
    if (c === 'not_air') return 'road';
    if (c === 'not_road') return 'air';
    if (c) return c;
  }
  return null;
}

/**
 * One message's text as it is compared with what was sent: compatibility
 * forms folded («m³», full-width «，»), case, spacing and a trailing «…» set
 * aside — the stored copy of a sent text is not always its byte (#1539).
 */
const sentForm = (text: string): string =>
  text.normalize('NFKC').replace(/\s+/gu, ' ').replace(/(?:…|\.\.\.)$/u, '').trim().toLowerCase();

/**
 * The road the chat is on — the one rule the avia guard and the card's
 * question both ask (review R1-R2, #1538). What THIS run priced or asked comes
 * first; after it the NEWEST piece of evidence wins: a road the customer
 * chose in any of his lines, the road one of OUR priced lines quoted (read at
 * its price — and the echo of the quote he approved, known by its Telegram id
 * or its words, is that draft's own stored road, since its text names goods
 * as often as roads; unless he rewrote it, #1539), or the quote
 * he approved this week when its message is not in sight. A priced line
 * that names no road is no evidence: what was said before it stands, which
 * keeps the flight's address his when in doubt.
 */
export function chatRoadOf(
  ctx: Pick<AgentContext, 'messages' | 'lastQuote'>,
  loop: Pick<LoopResult, 'tools' | 'outcomes'>,
): QuotedRoad | null {
  const quoted = quotedRoadOf(loop);
  if (quoted) return quoted;
  const q = ctx.lastQuote;
  // The chat holds a message in its context form (digits read, clipped), so
  // the quote's words are compared in the same form (#1539) — each message of
  // its turn on its own, since each is its own line in the chat (1b).
  const echoTexts = new Set((q?.echoes ?? []).map((e) => sentForm(chatForm(e.text))).filter((form) => form !== ''));
  const echoIds = new Set((q?.echoes ?? []).flatMap((e) => (e.tgMessageId === null ? [] : [e.tgMessageId])));
  let echoSeen = false;
  const evidence: { road: QuotedRoad; at: number; i: number }[] = [];
  ctx.messages.forEach((m, i) => {
    let road: QuotedRoad | null = null;
    if (m.direction === 'in') road = roadChosenIn([m.body]);
    else if (q && (echoIds.has(m.tgMessageId) || echoTexts.has(sentForm(m.body)))) {
      echoSeen = true;
      // His ✏️ words are his, and the stored road is the model's (#1539): an
      // edited quote is read at its price, the stored road when it names none.
      road = q.edited ? (pricedRoadOf(m.body) ?? q.road) : q.road;
    } else road = pricedRoadOf(m.body);
    if (road) evidence.push({ road, at: m.sentAt.getTime(), i });
  });
  if (q && !echoSeen) evidence.push({ road: q.road, at: q.at.getTime(), i: -1 });
  evidence.sort((a, b) => a.at - b.at || a.i - b.i);
  return evidence.at(-1)?.road ?? null;
}

/**
 * His fourth set «2» (2026-10-24): «yukini infosini menga bersang men adres
 * beraman telegramda sorasin». An avia figure went into the reply — or the
 * chat is the flight's and the customer asks where to send it, with a reply
 * due (review D4, R2) — so the flight's address is HIS question whatever the
 * model composed, and the card asks it with the cargo. Never in a rail chat:
 * there no machine figure goes out (`memoryFor`), so no flight was quoted —
 * the question is the rail one. A no-reply line («Rahmat, manzilni oldim»)
 * never becomes a question card.
 */
export function withAviaRule(
  c: ComposeReply,
  loop: Pick<LoopResult, 'tools' | 'outcomes'>,
  ctx: Pick<AgentContext, 'burst' | 'messages' | 'measures' | 'lastQuote'> & { record?: Pick<ChatRecord, 'avia'> | null },
  act: { priceArmed: boolean },
): ComposeReply {
  // The model's own question for the address (tools `avia_address`, review REG-1): it stands in every chat, as its
  // `needs_owner` always has — a rail question the rule before this one forced keeps its name, and both are asked.
  // The words it asked in go BEFORE the cargo's line, never in its place: they rarely say the kilos and where from.
  const byTool = loop.outcomes.some((o) => o.aviaAddress);
  // Did the CUSTOMER ask for it (third check, D3)? Then the approved words only promise the address, and his bare ✅ does
  // not answer the question. A flight merely quoted, or a hand-over the reply's own words name: his ✅ is the end of it.
  const owed = (q: ComposeReply): ComposeReply => (byTool || asksWhereToSend(ctx.burst) ? { ...q, aviaOwed: true } : q);
  if (byTool) {
    const q = owed(withAviaQuestion(c, aviaCargoOf(loop, ctx)));
    const words = [...new Set(loop.outcomes.flatMap((o) => (o.aviaAsked ? [o.aviaAsked] : [])))];
    return words.length > 0 ? { ...q, ownerQuestion: [...words, q.ownerQuestion].join(' · ') } : q;
  }
  // A rail chat's question is the rail one — unless the CHAT chose the flight (#1540: «Poyezd kerak emas,
  // avia bilan»). Not this run's own avia figure: in a rail chat it never goes out (`memoryFor`).
  if (railChat(ctx, c) && chatRoadOf(ctx, { tools: [], outcomes: [] }) !== 'air') return c;
  const quoted = loop.outcomes.find((o) => o.air)?.air;
  // His price act armed (spec SPEC-P1-v2 §1.2): the flight's PRICE may go by itself — a quote alone asks him
  // nothing. Off, every quoted flight asks him with its cargo, as it always has.
  if (quoted && !act.priceArmed) return owed(withAviaQuestion(c, quoted));
  const road = chatRoadOf(ctx, loop);
  // …once a person HAS been asked, not again for the same line (third check, D1): «manzilni bering» stays in the burst
  // until an answer of ours goes, and held every reply written meanwhile — «yakshanba ishlaysizlarmi?» waited for a ✅
  // because of the line above it. What holds a reply then is a NEW line asking for the address — or the reply itself,
  // when it speaks of an address, of a place of ours or of a hand-over (`talksDelivery`, the act armed or not).
  const standing = ctx.record?.avia ?? null;
  const directs = (): boolean => readingsOfReply(c).some((r) => talksDelivery(r));
  const putAlready = standing !== null && !asksWhereToSend(ctx.burst.filter((m) => m.tgMessageId > standing.askedOn));
  // The customer's own words asking where to send it — kept as it was (the burst, never the model's question).
  if (c.replyNeeded && road === 'air' && asksWhereToSend(ctx.burst) && (!putAlready || directs())) {
    return owed(withAviaQuestion(c, aviaCargoOf(loop, ctx)));
  }
  // …and, armed only, a REPLY in a flight's chat that names a place of ours, an address or a hand-over asked of
  // the customer (`talksDelivery`, the reply's own lists): «Ivu omborimizga yuboring» anchors on none of our
  // phones, Han pieces or house numbers (`statesChinaAddress`), and would send a flight's cargo to a truck's
  // warehouse. The address is his, always (§18.5). In every reading of a turn (stage 1b P1): «Yukni olib» and
  // «keling.» as two messages are one hand-over the customer reads, and the paragraph reading alone ends a sentence
  // between them.
  if (act.priceArmed && c.replyNeeded && (road === 'air' || road === 'both') && directs()) {
    return owed(withAviaQuestion(c, aviaCargoOf(loop, ctx)));
  }
  // A question the model raised itself is never cleared here — its own `needs_owner` stands.
  return c;
}

/**
 * The flight's address, still waiting for a person (record `standingAviaQuestion`; review ENG-1): the draft that asked
 * for it ends with the customer's next line, and the question must not end with it — a customer who has read «javobini
 * shu yerga yozaman» never got an address. It used to be put on every reply that took the card's place, and each of them
 * waited for a ✅: one message in thirty-seven hours (third check, R6). So a reply that is not about the address goes by
 * the ordinary rules and carries a MARK (`aviaWaits`): its card says the address is awaited, the pair are reminded
 * (avia-waits.ts), and the question stands on the record until a person has written.
 *
 * Held for a person as before: this run's OWN question for the address, which names the cargo as it is now — with the
 * words the model first asked in before it, when this run brought none: they may ask more than the address, and nobody has
 * answered them. The customer asked for it then or now, so a bare ✅ does not answer it either.
 *
 * Left as it is: a run that writes NO draft (nothing takes the old card's place, and the question stands on it), and one
 * written while the person's own reply to it still waits to leave, not left behind by the customer's words since. Asked
 * last, over whatever this run composed — a tayyor matn and the honest line too: they too take the card's place.
 *
 * `carries`: the reply carries a person's answer to another question, or the VED's price, to the customer waiting for it
 * — marked like any reply, and never held for this question.
 */
export function withStandingAvia(
  c: ComposeReply,
  ctx: Pick<AgentContext, 'history'> & { record?: Pick<ChatRecord, 'avia'> | null },
  opts: { carries?: boolean } = {},
): ComposeReply {
  const standing = ctx.record?.avia;
  if (!standing || (!c.replyNeeded && !c.needsOwner)) return c;
  if (standing.queuedFor !== null && !asksSinceIn(ctx)(standing.queuedFor)) return c;
  const asked = c.ownerQuestion.trim();
  if (asksAviaAddress(asked)) {
    if (opts.carries) return c;
    const inWords = (q: string) => q.split(' · ').filter((p) => !p.includes(AVIA_ADDRESS_ORDER) && asksAviaAddress(p));
    const own = inWords(asked);
    const owed = standing.owed || own.length > 0;
    return {
      ...c,
      needsOwner: true,
      ownerQuestion: [...(own.length > 0 ? [] : inWords(standing.question)), asked].join(' · '),
      forcedQuestion: c.forcedQuestion ?? 'avia',
      ...(owed ? { aviaOwed: true as const } : {}),
    };
  }
  return { ...c, aviaWaits: { question: standing.question, since: standing.askedAt.toISOString(), owed: standing.owed } };
}

/**
 * OUR words, read with lists of their own (0148 fix). The armed rule first read the reply with the lists built for
 * what a CUSTOMER asks (`WAREHOUSE_WORD`, `SEND_VERB`, `ADDRESS_WORD` — untouched), and they are stems: «пошл» is
 * inside «Пошлина», so the exclusion sentence the prompt DICTATES in Russian («Пошлина и НДС считаются отдельно.»)
 * made every Russian flight quote his question, and the price act did nothing in Russian; «ship» is inside
 * «shipment», «ارسال» is the noun in «هزینه ارسال هوایی». And they are the customer's forms, so the reply's own way
 * of sending him somewhere — «qabul punktimizga olib boring», «сдайте на наш пункт», «drop it off at our branch»,
 * «送到我们的收货点» — matched nothing, and the flight's reply went by itself telling him where to bring the cargo.
 *
 * Four things a reply says when it directs the cargo, each as whole words:
 *  - a PLACE of ours that takes cargo — a warehouse, a reception point, a branch;
 *  - an ADDRESS, by any of its names;
 *  - the hand-over asked of HIM — an imperative or a second person: «yuboring», «yuborsangiz», «olib boring»,
 *    «topshirishingiz mumkin», «отправьте», «можете привезти», «please send», «you can drop it off», «请寄到»,
 *    «ارسال کنید». Never the noun («доставка», «shipment», «ارسال»), never OUR sending («yuboramiz», «отправим», «we
 *    ship») — those send him nowhere — and never «送到塔什干», which is where WE take it;
 *  - where WE receive it (`receivesThere`).
 *
 * Fix pass 4 (the readers' corpus, tests/unit/fixtures/agent-reader-corpus.ts): pass 3 freed ordinary replies with
 * relaxations that each let a hand-over through — an information noun ANYWHERE in the clause cancelled it («Отправьте
 * груз вместе с документами», «Yukni kompaniyamiz nomiga yuboring», «Отправьте 30 кг груза»), a locative of ours
 * freed a receive verb («Авиагрузы принимаем на нашем складе в Гуанчжоу»), «нам» read as OUR sending («Груз нам
 * отправьте»), the Tashkent pickup in one clause freed a Chinese warehouse in the next. Where the rule cannot tell an
 * ordinary reply from a hand-over, it HOLDS: information frees a clause only when no cargo is left in it as the object;
 * a receive verb beside a place of ours, an airport or a Chinese city directs, whatever its case; «we» is the
 * nominative alone; a pickup frees only a sentence that names no Chinese place.
 */
const AP_ = "['‘’ʻ`]";
const REPLY_PLACE = new RegExp(
  [
    '(?<![\\p{L}])(?:ombor|sklad|punkt|filial)\\p{L}*',
    '(?<![\\p{L}])(?:омбор|пункт|филиал)\\p{L}*',
    // «Цена складывается из веса и объёма» is «adds up» and «складной стол» folds — the warehouse only in its own
    // cases, Russian's and the endings Uzbek hangs on the loan word («складга», «складимизга»).
    '(?<![\\p{L}])склад(?:а|у|ом|е|ы|ов|ам|ами|ах|ск(?:ой|ая|ое|ие|ого|их|ом|ую)|га|да|дан|ни|нинг|лар\\p{L}*|и(?:миз|нгиз)?(?:га|да|дан|ни|нинг)?)?(?![\\p{L}])',
    `(?<![\\p{L}])qabul\\s+(?:joy|nuqta)\\p{L}*`,
    '(?<![\\p{L}])қабул\\s+(?:жой|нуқта)\\p{L}*',
    '(?<![\\p{L}])(?:warehouses?|depots?|branch(?:es)?|drop-?\\s?off\\s+points?|collection\\s+points?|receiving\\s+points?)(?![\\p{L}])',
    // …and an office or a hub (fix pass 6, the hunt #1): «Отправка груза — в наш офис», «Yuk bizning ofisga kelishi
    // kerak», «货送义乌办公室», «بار به دفتر ما» sent the flight's cargo to us with no warehouse named.
    '(?<![\\p{L}])(?:ofis|офис)\\p{L}*',
    '(?<![\\p{L}])(?:offices?|hubs?)(?![\\p{L}])',
    // …and OUR base or terminal (fix pass 7, the check #12): «Yuk bazamizga keladi», «Груз приходит на нашу базу», «Yuk
    // terminalimizga keladi». Only as ours or as where the cargo goes: «bojxona bazasiga qarab», «на базе таможенной
    // стоимости» is the customs value it is reckoned on.
    '(?<![\\p{L}])(?:bazamiz|terminalimiz|базамиз|терминалимиз)\\p{L}*|(?<![\\p{L}])(?:terminalga|терминалга)(?![\\p{L}])',
    '(?<![\\p{L}])наш\\p{L}*\\s+(?:баз|терминал)\\p{L}*|(?<![\\p{L}])(?:на|в)\\s+(?:баз[уы]|терминал)(?![\\p{L}])',
    '(?<![\\p{L}])our\\s+(?:bases?|terminals?)(?![\\p{L}])',
    '仓库|仓(?!储)|收货点|收货地|网点|站点|办公室',
    'انبار|شعبه|نمایندگی|دفتر',
  ].join('|'),
  'giu',
);
const REPLY_PLACE_ANY = new RegExp(REPLY_PLACE.source, 'iu');
/**
 * An airport — where a flight's cargo is handed in, or where it LANDS. It directs only beside a receive verb
 * (`receivesThere`) or a hand-over (fix pass 4): pass 3 put it among our places, and «Yuk aeroportga kelgach sizga xabar
 * beramiz» — the Tashkent arrival — became his avia question in every language.
 */
const AIRPORT = /(?<![\p{L}])(?:aeroport|airport|аэропорт)\p{L}*|机场|فرودگاه/iu;
/**
 * A place of ours named as where the cargo LEAVES or IS (fix pass 3) — «Xitoydagi omborlarimizdan hisoblanadi», «qabul
 * punktidan joʻnatilgandan keyin», «из склада», «from our warehouse», «从仓库», «از انبار», and «omborimizda», «на
 * складе», «at our warehouse», «在仓库», «در انبار» — directs nothing BY ITSELF; a hand-over in its clause still does,
 * and so does a receive verb in its sentence (`receivesThere`, fix pass 4).
 */
// Uzbek's own case on the word — never Russian's «склада» (of the warehouse), whose «-да» is the stem's «д».
const PLACE_FROM_OR_AT = /^(?:(?:ombor|sklad|punkt|filial|ofis)\p{L}*(?:dan|da|dagi)|(?:омбор|пункт|филиал|офис)\p{L}*(?:дан|да|даги)|склад\p{L}*д(?:ан|а|аги))$/iu;
/** «uch omborimizdan qaysi biriga» — «of» our three warehouses, which: a place it GOES to, asked. */
const PARTITIVE_AFTER = /^\s*(?:qaysi|biri|bittasi|қайси|бири|биттаси)(?![\p{L}])/iu;
const BEFORE_FROM_OR_AT = /(?:(?<![\p{L}])(?:из|со|с|from|at|in)\s+(?:(?:наш|our|my|your|ваш)\p{L}*\s+)?|[从在]|(?<![\p{L}])(?:از|در)\s+)$/iu;
const RU_PREPOSITIONAL = /^(?:склад|пункт|филиал)е$/iu;
/** «…aeroportdan olib ketasiz», «заберёте в аэропорту», «pick it up at the airport» — where he collects. */
const PICKUP = /(?<![\p{L}])(?:olib\s+ket|олиб\s+кет|забер|забрать|забира|pick\s+(?:it\s+|them\s+)?up|collect)\p{L}*|自提|取货/iu;
function placeDirects(sentence: string): boolean {
  // Where he collects — in a sentence that names no Chinese place (fix pass 4): «Yukingiz Guanchjou omborimizga keladi,
  // keyin Toshkentdan olib ketasiz» freed the Chinese warehouse through the other clause's pickup.
  if (PICKUP.test(sentence) && originMentions(sentence).length === 0) return false;
  return [...sentence.matchAll(REPLY_PLACE)].some((m) => {
    const word = m[0];
    const after = sentence.slice(m.index + word.length, m.index + word.length + 10);
    if ((PLACE_FROM_OR_AT.test(word) && !PARTITIVE_AFTER.test(after)) || RU_PREPOSITIONAL.test(word)) return false;
    return !BEFORE_FROM_OR_AT.test(sentence.slice(Math.max(0, m.index - 14), m.index));
  });
}
/**
 * WE receive the cargo there (fix pass 4): «qabul qilamiz», «принимаем», «we receive», «收货», «تحویل می‌گیریم» beside a
 * place of ours, an airport or a Chinese city names where the flight's cargo is handed in — whatever the place's case
 * or preposition: «Avia yuklarni Guanchjoudagi omborimizda qabul qilamiz», «Авиагрузы принимаем на нашем складе в
 * Гуанчжоу», «We receive air cargo at our warehouse in Guangzhou», «Cargo is received in Guangzhou», «我们在广州收货».
 * Never a receive verb with no place («Avia orqali 1 kg dan qabul qilamiz»), never one in Tashkent alone.
 */
const RECEIVE =
  /(?<![\p{L}])(?:qabul\s+qil\p{L}*|қабул\s+қил\p{L}*|кабул\s+кил\p{L}*|приним\p{L}*|принят\p{L}*|прим(?:ем|ут|ет|ете)(?![\p{L}])|receiv\p{L}*|accept\p{L}*|kut\p{L}*|кут\p{L}*|жд(?:ём|ем|ать|ут|у)(?![\p{L}])|ожида\p{L}*|подожд\p{L}*|wait\p{L}*|await\p{L}*)|收货|收件|接收|签收|منتظر|(?<![\p{L}])(?:تحویل\s+می\S*\s*گیر|دریافت\s+می\S*\s*کن)\p{L}*/iu;
// …and «we'll WAIT for it there» is where we receive it (fix pass 6, the hunt #1): «Ждём ваш груз на складе», «We will be
// waiting for your cargo in Yiwu», «Yukingizni Ivuda kutamiz», «منتظر بار شما … هستیم». China itself counts beside a
// receive verb: «Yuklarni Xitoyda qabul qilamiz» names where, as a city does.
function receivesThere(sentence: string): boolean {
  if (!RECEIVE.test(sentence)) return false;
  const city = originMentions(sentence).length > 0;
  if (TASHKENT.test(sentence) && !city) return false;
  return city || chinaMentions(sentence).length > 0 || REPLY_PLACE_ANY.test(sentence) || AIRPORT.test(sentence);
}
// …and a street with its house number (fix pass 3: «Yiwu qabul punktidan — Futian ko‘chasi 88» names no «manzil»).
const REPLY_ADDRESS =
  /(?<![\p{L}])(?:manzil|манзил|adres|адрес|address|lokatsiya|локация|location)\p{L}*|地址|آدرس|نشانی|(?<![\p{L}])(?:ko['‘’ʻ`]?cha|кўча|куча|улиц|street|road|avenue)\p{L}*\.?\s*\d|[路街]\s*\d|خیابان\s*\S*\s*\d/iu;
/** The second person and the imperative a hand-over is asked in: «-ing», «-sangiz», «-ishingiz (mumkin)», «-asiz», «-avering». */
const UZ_YOU = `(?:ing(?:lar|iz)?|sangiz(?:lar)?|ishingiz\\p{L}*|asiz(?:lar)?|avering)`;
const UZ_CYRL_YOU = '(?:инг(?:лар|из)?|сангиз(?:лар)?|ишингиз\\p{L}*|асиз(?:лар)?|аверинг)';
/** «yozib yuboring», «aytib yuboring» — WRITE it and send: a message, never the cargo (fix pass 4). */
const WRITE_BEFORE = '(?<!(?:yozib|aytib|ёзиб|айтиб)\\s+)';
/**
 * The hand-over asked of HIM, or of whoever brings his cargo — in this trade the SUPPLIER or the factory does (fix pass
 * 3: «Sotuvchingiz yukni bizga yuborsin», «Пусть завод отправит груз нам», «Have your supplier send the goods to our
 * office»): the jussive and the third person, «to us» beside a sending verb, and the verbs that leave or give
 * («qoldiring», «оставьте», «отдайте», «leave it», «放在», «بگذارید», «kuryerimizga bering»). Never OUR offer: «let us
 * deliver», «让我们…发货» (fix pass 4).
 */
const REPLY_HANDOVER = new RegExp(
  [
    `${WRITE_BEFORE}(?<![\\p{L}])(?:yubor|jo${AP_}?nat|yetkaz|topshir|keltir)(?:${UZ_YOU}|sin(?:lar)?|ib\\s+(?:ber|qo${AP_}?y)${UZ_YOU})(?![\\p{L}])`,
    `(?<![\\p{L}])(?:olib\\s+(?:kel|bor)|eltib\\s+ber|tashlab\\s+ket)(?:${UZ_YOU}|sin(?:lar)?)(?![\\p{L}])`,
    `(?<![\\p{L}])\\p{L}+imizga\\s+(?:\\p{L}+\\s+)?(?:bering|beravering|topshiring)(?![\\p{L}])`,
    `${WRITE_BEFORE}(?<![\\p{L}])(?:юбор|жўнат|жунат|етказ|топшир|келтир)(?:${UZ_CYRL_YOU}|син(?:лар)?|иб\\s+(?:бер|қўй|куй)${UZ_CYRL_YOU})(?![\\p{L}])`,
    `(?<![\\p{L}])(?:олиб\\s+(?:кел|бор)|элтиб\\s+бер|ташлаб\\s+кет)(?:${UZ_CYRL_YOU}|син(?:лар)?)(?![\\p{L}])`,
    '(?<![\\p{L}])(?:отправ(?:ьте|ляйте|ите|ляете)|вышлите|пришлите|привез(?:ите|[её]те)|привозите|принес(?:ите|[её]те)|сда(?:йте|дите|вайте)|достав(?:ьте|ляйте)|переда(?:йте|дите)|завез(?:ите|[её]те)|подвез(?:ите|[её]те)|подвозите|завозите|отда(?:йте|дите|вайте)|(?:от|у|до)?вез(?:и|ите|[её]те)|(?:от|до)?возите)(?![\\p{L}])',
    '(?<![\\p{L}])(?:можете|сможете|можно|нужно|надо|необходимо|следует|должен|должна|должны|может|могут)\\s+(?:\\p{L}+\\s+){0,2}?(?:отправ(?:ить|лять)|привезти|привозить|сдать|сдавать|принести|доставить|передать|выслать|завезти)(?![\\p{L}])',
    '(?<![\\p{L}])пусть\\s+(?:\\p{L}+\\s+){0,3}?(?:отправ|привез|достав|сда|переда|вышл)\\p{L}*',
    '(?<![\\p{L}])(?:please|kindly|just|you\\s+(?:can|may|could|should|must|need\\s+to|have\\s+to|will\\s+need\\s+to)|if\\s+you|once\\s+you|when\\s+you)\\s+(?:\\p{L}+\\s+)?(?:send|ship|bring|deliver|drop|hand|take)(?![\\p{L}])',
    '(?<![\\p{L}])(?:have|ask|tell|let)\\s+(?!(?:us|me)(?![\\p{L}]))(?:\\p{L}+\\s+){0,3}?(?:send|ship|bring|deliver|drop|hand)(?![\\p{L}])',
    '(?<![\\p{L}])(?:supplier|factory|seller|vendor)s?\\s+(?:should|must|can|will|needs?\\s+to|has\\s+to)\\s+(?:send|ship|bring|deliver|drop|hand)(?![\\p{L}])',
    "(?:^|[.!?\\n]\\s*)(?:send|ship|bring|deliver|drop|hand|take)\\s+(?:it|them|the|your)(?![\\p{L}])(?!\\s+(?:time|word|call|seat|look|care|chance)(?![\\p{L}]))",
    '(?<![\\p{L}])(?:drop(?:\\s+(?:it|them))?\\s+off|hand(?:\\s+(?:it|them))?\\s+over)(?![\\p{L}])',
    '请(?:您)?(?:把[^，。！？]{0,12})?(?:寄|发|送|交|拿|带)|(?:寄|发|送|交|拿|带)(?:到|去|往|来|过来)(?!塔什干|乌兹别克)|您(?:可以|需要|要)(?:把[^，。！？]{0,12})?(?:寄|发|送|交)|让(?!我)[^，。！？]{1,8}?(?:寄|发|送|交)',
    'ارسال\\s+(?:کنید|نمایید|بفرمایید)|بفرستید|تحویل\\s+(?:دهید|بدهید)|بیاورید|ببرید|برسانید',
  ].join('|'),
  'giu',
);
/** «To us» beside a sending verb in any form — the factory's «yuborsa», «привезёт», «deliver», «发给我们». */
const TO_US = /(?<![\p{L}])(?:bizga|бизга|к\s+нам|нам|to\s+us|to\s+our\s+\p{L}+)(?![\p{L}])|给我们|به\s+ما(?![\p{L}])/iu;
const SENDING_ANY =
  /(?<![\p{L}])(?:yubor|jo['‘’ʻ`]?nat|yetkaz|olib\s+kel|topshir|юбор|жўнат|етказ|олиб\s+кел|отправ|привез|достав|сда|переда|вышл|send|ship|deliver|bring|drop)\p{L}*|(?:寄|发|送|交)|ارسال|بفرست|تحویل|بیاور/iu;
/**
 * What a hand-over verb is about when it is no hand-over (fix pass 3): INFORMATION — a photo, a size, the weight, a
 * list, a number, a link, a name, a document. «пришлите фото товара», «og‘irligini (kg) yozib yuboring», «send the
 * weight», «请发照片», «عکس را بفرستید» ask him for a fact, never for the cargo. Never a unit («30 кг груза» is
 * cargo), never «nom…» with another case on it («kompaniyamiz nomiga» is whose NAME it goes in — fix pass 4).
 */
const INFO_UZ = `(?:rasm|foto|surat|o${AP_}?lcham|og${AP_}?irli[gk]|vazn|hajm|ro${AP_}?yxat|raqam|havola|link|ma${AP_}?lumot|hujjat|invoys|skrinshot|list)\\p{L}*|nomi(?:ni|ngizni)?(?![\\p{L}])`;
const INFO_UZC = '(?:расм|фото|сурат|ўлчам|улчам|оғирли[гк]|огирли[гк]|вазн|ҳажм|хажм|рўйхат|руйхат|рақам|ракам|ҳавола|маълумот|ҳужжат|хужжат)\\p{L}*|номи(?:ни|нгизни)?(?![\\p{L}])';
const INFO_RU = '(?:фот|снимк|размер|объ[её]м|габарит|списк|номер|ссылк|данн|информаци|назван|документ|инвойс|скрин|параметр)\\p{L}*|список|вес(?:а|ом|у|е)?(?![\\p{L}])';
const INFO_EN =
  '(?:photos?|pictures?|pics?|images?|dimensions?|sizes?|weight|volume|list|number|link|details?|info(?:rmation)?|names?|documents?|invoices?|screenshots?|specs?|measurements?|requests?|comments?|messages?|questions?|reviews?|feedback)(?![\\p{L}])';
const INFO_ASK = `(?:izoh|so${AP_}?rov|ariza|savol|xabar|заявк|отзыв|коммент|сообщени|вопрос|изоҳ|сўров|ариза|савол|хабар)\\p{L}*`;
const INFO_ZH = '照片|图片|相片|尺寸|重量|体积|清单|信息|号码|链接|名称|资料|发票|截图|数据';
const INFO_FA = 'عکس|تصویر|ابعاد|وزن|حجم|لیست|فهرست|شماره|لینک|اطلاعات|مدارک|فاکتور';
const INFO_NOUN = new RegExp(
  [
    `(?<![\\p{L}])(?:${INFO_UZ})`,
    `(?<![\\p{L}])(?:${INFO_UZC})`,
    `(?<![\\p{L}])(?:${INFO_RU})`,
    `(?<![\\p{L}])${INFO_EN}`,
    `(?<![\\p{L}])${INFO_ASK}`,
    INFO_ZH,
    INFO_FA,
  ].join('|'),
  'iu',
);
/**
 * …and the CARGO named only as the information's own (fix pass 4): «фото товара», «вес груза», «yukning og‘irligini»,
 * «Tovar rasmini», «a photo of the goods», «货物的照片», «عکس بار» — the photo is the object there, never the cargo. A
 * cargo noun anywhere else in the clause is the hand-over's object, whatever information rides with it.
 */
const CARGO_OF_INFO = new RegExp(
  [
    `(?<![\\p{L}])(?:${INFO_RU})\\s+(?:(?:вашего|вашей|ваших|вашу|этого|этой|этих|всего|всех)\\s+)?(?:груз(?:а|ов)|товар(?:а|ов)|посыл(?:ки|ок))(?![\\p{L}])`,
    // …and with its preposition (fix pass 6, the hunt #13): «ссылку на товар» — the Russian of the seeded «tovar havolasini
    // yuboring» — «информацию о грузе», «фото по грузу».
    `(?<![\\p{L}])(?:${INFO_RU})\\s+(?:на|о|об|про|по|для)\\s+(?:(?:ваш|вашего|вашей|ваших|вашу|этот|эту|этого|этой|этих)\\s+)?(?:груз|товар)(?:а|ов|е|у|ы|ам|ах)?(?![\\p{L}])`,
    `(?<![\\p{L}])${INFO_EN}(?:\\s+\\([^)]*\\))?\\s+of\\s+(?:(?:the|your|this|these|those|its|all)\\s+)?(?:cargo|goods|shipment|parcel)s?(?![\\p{L}])`,
    `(?<![\\p{L}])(?:yuk|tovar|mol)(?:lar)?(?:ingiz|imiz)?(?:ning)?\\s+(?:${INFO_UZ})`,
    `(?<![\\p{L}])(?:юк|товар|мол)(?:лар)?(?:ингиз|имиз)?(?:нинг)?\\s+(?:${INFO_UZC})`,
    `(?:货物?|货品)的?(?:${INFO_ZH})`,
    `(?:${INFO_FA})\\s+(?:بار|کالا)(?![\\p{L}])`,
  ].join('|'),
  'giu',
);
/**
 * Where the cargo is to STAY — «qoldiring», «Guanchjouda tursa bo'ldi», «оставьте», «leave it in…», «بگذارید» — a
 * hand-over only about the CARGO, a place of ours or a Chinese city in its clause: «Raqamingizni qoldiring», «Telefon
 * yoqilgan tursin», «Leave it to us» leave nothing anywhere.
 */
const STAY_VERB =
  /(?<![\p{L}])(?:qoldir\p{L}*|tur(?:sa\s+bo['‘’ʻ`]?l|sin(?![\p{L}]))|қолдир\p{L}*|колдир\p{L}*|оставь(?:те)?(?![\p{L}])|оставляйте|leave\s+(?:it|them|the\s+\p{L}+|your\s+\p{L}+)\s+(?:in|at|with)(?![\p{L}]))|بگذارید/iu;
const CARGO_NOUN = /(?<![\p{L}])(?:yuk|tovar|mol|юк|товар|груз|cargo|goods|shipment|parcel)\p{L}*|货|(?<![\p{L}])بار(?![\p{L}])/iu;
const OURS = /(?<![\p{L}])(?:наш\p{L}*|our|bizning|бизнинг|\p{L}+imiz(?:ga|da)?|\p{L}+имиз(?:га|да)?)(?![\p{L}])|我们的|(?<![\p{L}])ما(?![\p{L}])/iu;
/**
 * WE are the ones handing it over (the payment rule's «we cannot hand it over») — said before the verb, in the
 * nominative. «Нам» is to whom HE hands it («Груз нам отправьте», fix pass 4) — ours only before a modal («нам нужно
 * отправить»: we need to send).
 */
const OUR_BEFORE = /(?<![\p{L}])(?:we|we'll|we've|we're|мы|нам\s+(?:нужно|надо|необходимо|следует|можно|придётся|придется))(?![\p{L}])/iu;
/** Where a sentence is split into the clauses a verb governs: commas, semicolons and «and». */
const SUB_CLAUSE = /\s*[,，、;；]\s*|\s+(?:и|va|ва|and|و)\s+/iu;
/** «Пришлите, пожалуйста, фото груза» — the politeness between commas is no clause of its own (fix pass 4). */
const POLITE_COMMAS = /\s*,\s*(?:пожалуйста|please|iltimos|илтимос)\s*,\s*/giu;
const POLITE_TAIL = /\s*,\s*(?:пожалуйста|please|iltimos|илтимос)\s*$/iu;

/** Tashkent named — a place of ours in that clause is where he collects, never the China end. */
const TASHKENT = /(?<![\p{L}])(?:to['‘’ʻ`]?shkent|tashkent|тошкент|ташкент|chuqursoy|чуқурсой|чукурсой)\p{L}*|塔什干|تاشکند/iu;

/** A hand-over the clause asks for: the cargo, never information alone, never ours. */
function handsOver(clause: string, sentenceInfo: boolean): boolean {
  // Information asked for frees the clause only when no cargo is left in it as the object (fix pass 4).
  if (INFO_NOUN.test(clause) && !CARGO_NOUN.test(clause.replace(CARGO_OF_INFO, ' '))) return false;
  // …or when the SENTENCE's only object is information and this clause only SENDS it on (fix pass 6, the hunt #12):
  // «Invoysni olgach, shu chatga yuboring», «Получите инвойс у поставщика и пришлите сюда» — no cargo, no place, no
  // «to us», and only a verb that sends a message; never one that brings, hands over or drops something off.
  if (sentenceInfo && sendsOnlyInfo(clause)) return false;
  for (const m of clause.matchAll(REPLY_HANDOVER)) {
    if (!OUR_BEFORE.test(clause.slice(0, m.index))) return true;
  }
  const stay = STAY_VERB.exec(clause);
  if (stay && !OUR_BEFORE.test(clause.slice(0, stay.index)) && (CARGO_NOUN.test(clause) || OURS.test(clause) || originMentions(clause).length > 0)) return true;
  if (TO_US.test(clause) && SENDING_ANY.test(clause) && !OUR_BEFORE.test(clause.slice(0, clause.search(SENDING_ANY)))) return true;
  // …«to us» beside the CARGO, whatever verb carries it (fix pass 6): «Get the goods to us», «Тащите груз к нам» name
  // no verb a list holds, and the cargo comes to us all the same.
  if (TO_US.test(clause) && CARGO_NOUN.test(clause) && !OUR_BEFORE.test(clause)) return true;
  // Fail-closed (fix pass 6): a sending verb in any form the rule does not READ as harmless is a hand-over.
  return sendsUnread(clause);
}

/**
 * The hand-over verbs, read FAIL-CLOSED (fix pass 6, the hunt #2). Three passes widened the lists above verb by verb
 * and the hunt still found forty forms they missed — «Шлите», «Присылайте», «Отгружайте», «Пускай фабрика отгрузит»,
 * «dispatch», «forward», «Mail the parcel», «opkeling», «jo'natvoring», «yuborgin», «Yuk yuborilsin», «yuborish kerak»,
 * «运过来», «拉过来», «快递到», «بفرستین», «بیارید». A list of the forms that SEND will always miss one; so a sending
 * stem in ANY form directs the cargo unless its form is one this rule reads as harmless:
 *  - OURS — the first person on the verb or before it («yuboramiz», «yetkazib beramiz», «отправим», «привезём», «we
 *    ship», «let us deliver», «我们…发货», «می‌فرستیم»);
 *  - a NEGATION before it («не отправляется», «cannot be sent», «yuborilmaydi», «不能寄»);
 *  - a PARTICIPLE or a verbal NOUN about the cargo's past or the price («joʻnatilgandan keyin», «yuborgan yukingiz»,
 *    «yetkazib berish narxi», «отправленный груз», «доставка», «shipment») — never «yuborish kerak»;
 *  - Tashkent as its end («送到塔什干», «Toshkentga yetkazamiz»), «write and send» («yozib yuboring»).
 * Anything else — every imperative, jussive, conditional, infinitive and third person — holds. A form missed here costs
 * an ordinary reply his ✅; a form missed by a list sent a flight's cargo to a truck's warehouse.
 */
const UZ_SEND = new RegExp(
  `(?<![\\p{L}])(?:yubor|jo${AP_}?nat|yetkaz|topshir(?!iq)|keltir|opkel|obkel|olib\\s+(?:kel|bor)|eltib\\s+ber|tashla)\\p{L}*` +
    '|(?<![\\p{L}])(?:юбор|жўнат|жунат|етказ|топшир(?!иқ|ик)|келтир|опкел|обкел|олиб\\s+(?:кел|бор)|элтиб\\s+бер|ташла)\\p{L}*',
  'giu',
);
const RU_SEND =
  /(?<![\p{L}])(?:отправ(?!к|лени|ител)|присыл|присла|пришл(?:ите|ю|ем|ём)|высыл|высла|вышл|пошл(?!ин)|шл(?:и|ите|ю|ём|ем|ёт|ет)(?![\p{L}])|привез|привоз|привёз|принес|принос|принёс|сда(?:й|в|д|т|м)|достав(?!к|щик)|переда(?!ч)|завез|завоз|подвез|подвоз|отвез|отвоз|увез|увоз|вез(?:и|у|ём|ем|ёт|ет|ут)|вози(?:те|м|т)|отгруж|отгруз(?!к)|погруз(?!к)|загруз(?!к)|скин|скид(?!к)|закид|кида(?:й|ть)|подкин|направ(?!лени|о(?![\p{L}]))|отда(?:й|в|д|т|м|ст)|занес|занос|занёс|переправ)\p{L}*/giu;
const EN_SEND =
  /(?<![\p{L}-])(?:send|sends|sending|sent|ship|ships|shipped|deliver|delivers|delivering|delivered|bring|brings|bringing|brought|drop|drops|dropped|dispatch|dispatches|dispatched|forward|forwards|forwarded|mail|mails|mailed|courier|couriers|couriered|hand(?:s|ed)?(?=\s+(?:it|them|over|in|the|your|this|these|those|us|off)(?![\p{L}])))(?![\p{L}])/giu;
const ZH_SEND =
  /托运|快递|邮寄|寄(?!存)|发货|发(?:过来|到|至|给|往|去)|送(?:货|过来|到|至|给|往|去|来)|交(?:货|付|到|至|给)|(?<![空海陆汽铁])运(?:过来|过去|到|至|给|往|去|来)|拉(?:过来|到|至|去|来)|带(?:过来|到|至|去|来)|拿(?:过来|到|至|去|来)/gu;
const FA_SEND =
  /(?<![\p{L}])(?:ارسال\s*(?:می[‌\s]?)?(?:کن|نما|بفرما|شو|بشو)\S*|(?:ب|می[‌\s]?|ن|نمی[‌\s]?)?فرست\S*|تحویل\s+(?:\S+\s+){0,3}?(?:ب|می[‌\s]?|ن)?(?:ده|دی|داد)\S*|(?:ب|می[‌\s]?)(?:یار|یاور|آور|آر)\S*|ببر\S*|برسان\S*)/gu;
/** The ones that SEND a message as well as cargo — a sentence whose only object is information may be sent on (`sendsOnlyInfo`). */
const MESSAGE_SEND =
  /^(?:yubor|jo['‘’ʻ`]?nat|юбор|жўнат|жунат|отправ|присыл|пришл|вышл|высыл|скин|send|sent|sending|forward|mail|发|寄|ارسال|بفرست|فرست|می[‌\s]?فرست)/iu;

/**
 * Who sends: «we», «I», «let us», «мы», «я», «biz», «men» before the verb (never «нам», the receiver); «我们» as the subject
 * (never «我们的…», «our …»); «ما», «من» only opening the clause (Persian puts «our» AFTER its noun — «انبار ما»).
 */
const WE_BEFORE = /(?<![\p{L}])(?:we|we'll|we've|we're|we'd|i|i'll|i've|i'd|let\s+us|let's|мы|я|biz|men|биз|мен)(?![\p{L}])|(?:我们|我方|我司|我)(?!的|们)/iu;
const FA_WE_FIRST = /^\s*(?:ما|من)(?![\p{L}])/u;
/** «not», «не», «不», «نمی» RIGHT before the verb (past «be»): the verb is denied («yuborilmaydi» carries its own). */
const NOT_BEFORE = /(?:(?<![\p{L}])(?:not|cannot|never|не|нельзя)|n't)(?:\s+(?:be|been|being))?\s*$|(?:不|别|勿|不能|不可|不要)\s*$/iu;
const KERAK_AFTER = /^\s*(?:kerak|lozim|shart|zarur|darkor|mumkin|керак|лозим|шарт|зарур|мумкин)/iu;
const UZ_AUX = /^\s*((?:ber|qo['‘’ʻ`]?y|qoy|ket|tur|ol|yubor|kel|бер|қўй|куй|кет|тур|ол|юбор|кел)\p{L}*)/iu;
const BO_L_AFTER = /^\s*(?:bo['‘’ʻ`]?l|бўл|бул)/iu;

/** One Uzbek verb word, read for the person it carries — 'ours' | 'harmless' | 'directs'. */
function uzVerbForm(word: string, after: string): 'ours' | 'harmless' | 'directs' {
  const w = word.toLowerCase();
  // A converb («yetkazib», «opkelib», «tashlab») hands the person to its auxiliary.
  if (/(?:ib|b|иб|б)$/u.test(w)) {
    const aux = UZ_AUX.exec(after);
    if (aux) return uzVerbForm(aux[1]!, after.slice(aux[0].length));
    return 'directs';
  }
  if (/(?:miz|man|dik|dim|миз|ман|дик|дим)$/u.test(w)) return 'ours';
  if (/(?:uvchi|увчи)\p{L}*$/u.test(w)) return 'harmless';
  if (/(?:ilmaydi|inmaydi|maydi|илмайди|инмайди|майди)$/u.test(w)) return 'harmless';
  if (/(?:gan|ган)\p{L}*$/u.test(w)) return BO_L_AFTER.test(after) ? 'directs' : 'harmless';
  if (/(?:ish|иш)(?:i|ni|ga|da|dan|ning|lari|и|ни|га|да|дан|нинг|лари)?$/u.test(w)) return KERAK_AFTER.test(after) ? 'directs' : 'harmless';
  return 'directs';
}

/** One Russian verb word: the first person, a reflexive or a participle is harmless; every other form directs. */
function ruVerbForm(word: string): 'ours' | 'harmless' | 'directs' {
  const w = word.toLowerCase();
  if (/(?:им|ем|ём|ю|у|ам)$/u.test(w)) return 'ours';
  if (/(?:ся|сь)$/u.test(w)) return 'harmless';
  if (/(?:енн|анн|ённ|ем|им|вш|ющ|ящ)(?:ый|ая|ое|ые|ого|ой|ую|ых|ым|ыми|ом|ому)$/u.test(w)) return 'harmless';
  return 'directs';
}

/** A Persian verb word: «می…یم», «می…م» are ours, «ن…» denied. */
function faVerbForm(word: string): 'ours' | 'harmless' | 'directs' {
  const w = word.replace(/\s+/gu, '');
  if (/^(?:ن|نمی)/u.test(w) && !/^نما/u.test(w)) return 'harmless';
  if (/^می.*(?:یم|م)$/u.test(w) || /(?:یم)$/u.test(w)) return 'ours';
  return 'directs';
}

type SendHit = { index: number; word: string; lang: 'uz' | 'ru' | 'en' | 'zh' | 'fa' };
function sendHits(clause: string): SendHit[] {
  const hits: SendHit[] = [];
  for (const m of clause.matchAll(UZ_SEND)) hits.push({ index: m.index, word: m[0], lang: 'uz' });
  for (const m of clause.matchAll(RU_SEND)) hits.push({ index: m.index, word: m[0], lang: 'ru' });
  for (const m of clause.matchAll(EN_SEND)) hits.push({ index: m.index, word: m[0], lang: 'en' });
  for (const m of clause.matchAll(ZH_SEND)) hits.push({ index: m.index, word: m[0], lang: 'zh' });
  for (const m of clause.matchAll(FA_SEND)) hits.push({ index: m.index, word: m[0], lang: 'fa' });
  return hits;
}

/** Does this sending word direct the cargo, read in its clause? */
function hitDirects(clause: string, h: SendHit): boolean {
  const before = clause.slice(0, h.index);
  const after = clause.slice(h.index + h.word.length);
  // «yozib yuboring», «aytib yuboring» — write it and send: a message.
  if (/(?:yozib|aytib|ёзиб|айтиб)\s+$/iu.test(before)) return false;
  if (WE_BEFORE.test(before) || FA_WE_FIRST.test(clause) || NOT_BEFORE.test(before)) return false;
  // Our end of the road: Tashkent, or the customer himself («发给您», «sizga yuboramiz»).
  if (h.lang === 'zh' && /^\s*(?:塔什干|乌兹别克|您|你)/u.test(after)) return false;
  if (TASHKENT.test(clause) && originMentions(clause).length === 0) return false;
  switch (h.lang) {
    case 'uz': {
      const last = h.word.split(/\s+/u).at(-1)!;
      return uzVerbForm(last, after) === 'directs';
    }
    case 'ru':
      return ruVerbForm(h.word) === 'directs';
    case 'fa':
      return faVerbForm(h.word) === 'directs';
    case 'en':
    case 'zh':
      return true;
  }
}

function sendsUnread(clause: string): boolean {
  return sendHits(clause).some((h) => hitDirects(clause, h));
}

/** The clause only sends a message on: no cargo, no place, no «to us», and every sending verb a message's. */
function sendsOnlyInfo(clause: string): boolean {
  if (CARGO_NOUN.test(clause) || REPLY_PLACE_ANY.test(clause) || TO_US.test(clause) || originMentions(clause).length > 0) return false;
  const hits = sendHits(clause);
  if (hits.some((h) => !MESSAGE_SEND.test(h.word))) return false;
  // …and none of the other hand-over forms («olib keling», «drop it off», «qoldiring»).
  return !STAY_VERB.test(clause) && ![...clause.matchAll(REPLY_HANDOVER)].some((m) => !MESSAGE_SEND.test(m[0]));
}

/**
 * …or it names a Chinese city as where the cargo GOES, whatever the verb: «Yuk Ivuga yetib borsa bo'ldi», «Отправьте
 * на Гуанчжоу», «送到广州». Never where it STARTS — «Guanchjoudan Toshkentgacha», «из Гуанчжоу», «from Guangzhou»,
 * «从广州», «از گوانگژو» is every quote's own first words — and never where it IS (fix pass 3): «Груз в Гуанчжоу или в
 * Иу?», «Is your cargo in Guangzhou?», «货在广州还是义乌？», «Yukingiz Guanchjoudami?» ask; where it STAYS is the
 * hand-over's own verbs above («qoldiring», «оставьте», «leave it», «放在», «بگذارید»), and where WE receive it is
 * `receivesThere`'s.
 */
const TO_ENDING = /^(?:ga|га)(?![\p{L}])/iu;
const TO_ENDING_OWN = /(?:га)$/iu;
// …and a bare «发/送/寄/运» before the city (fix pass 6, the hunt #1): «货物发义乌», «货送义乌办公室» — never «空运», the
// flight itself.
const TO_BEFORE = /(?:(?<![\p{L}])(?:на|to|به)\s+(?:our\s+|наш\p{L}*\s+)?|[到去往至发送寄]|(?<![空海陆汽铁])运|放在)$/iu;
function sendsToChina(replyText: string): boolean {
  return originMentions(replyText).some(({ index, match }) => {
    const after = replyText.slice(index + match.length, index + match.length + 8);
    const before = replyText.slice(Math.max(0, index - 16), index);
    return TO_ENDING.test(after) || TO_ENDING_OWN.test(match) || TO_BEFORE.test(before);
  });
}

/**
 * …and the cargo HANDED IN at a Chinese place (fix pass 5, the check of pass 3): «在义乌交货就行» — «hand it over in
 * Yiwu» — names no place of ours, no «to», no «please», and went by itself once pass 3 dropped «在» from `TO_BEFORE`.
 * Never ours: «我们在义乌交货» is where WE deliver.
 */
const HAN_HAND_IN = /(?<!我们|我方|我司|我)在([^，。！？；]{1,10}?)(?:交货|交付|送货|入库|进仓)/gu;
function handsInAtChina(sentence: string): boolean {
  return [...sentence.matchAll(HAN_HAND_IN)].some((m) => originMentions(m[1]!).length > 0);
}

/**
 * A Chinese place named in a statement is where the flight's cargo goes or is received (fix pass 6, the hunt #1): «Будем
 * ждать ваш груз в Иу», «Goods go to our office in Yiwu», «Yukingizni Ivuda kutamiz», «货物发义乌», «地点：义乌稠江荷花南»,
 * «بار باید به ایوو برسد» — every preposition, case and verb the earlier lists missed. Read FAIL-CLOSED: a place is
 * harmless only as the quote's own START («Guanchjoudan», «из Гуанчжоу», «from Guangzhou», «从广州», «از گوانگژو»,
 * «Yiwu — Toshkent»), and in a QUESTION about where the cargo is («Груз в Гуанчжоу или в Иу?»), whose hand-over verbs the
 * other rules still read. «Ваш груз на складе в Иу» holds too — the rule cannot tell where it IS from where it is to GO.
 */
const ORIGIN_AFTER = /^(?:['‘’ʻ`]?(?:dan|дан|ден)(?![\p{L}])|\s*(?:到|至|→|—|–|-)\s*(?:塔什干|tashkent|to['‘’ʻ`]?shkent|ташкент|тошкент|تاشکند))/iu;
const ORIGIN_BEFORE = /(?:(?<![\p{L}])(?:from|из|со|с|از)\s+|[从由自]\s*)$/iu;
function namesChinaPlace(sentence: string): boolean {
  return originMentions(sentence).some(({ index, match }) => {
    if (/(?:дан|ден)$/iu.test(match)) return false;
    const after = sentence.slice(index + match.length, index + match.length + 16);
    const before = sentence.slice(Math.max(0, index - 8), index);
    return !(ORIGIN_AFTER.test(after) || ORIGIN_BEFORE.test(before));
  });
}

/**
 * An address the reply names — but never the customer's OWN («Manzilingizni yozib qoldiring», «Укажите ваш адрес»,
 * «your address») and never Tashkent's in a sentence that names no Chinese place («Toshkentdagi manzilimiz: Chuqursoy
 * sklad», «Наш адрес в Ташкенте») — fix pass 6, the hunt #11: neither says where the flight's cargo goes in China.
 */
const YOUR_ADDRESS =
  /(?<![\p{L}])(?:manzil(?:ingiz|laringiz)|манзил(?:ингиз|ларингиз)|adres(?:ingiz)|адрес(?:ингиз))\p{L}*|(?<![\p{L}])(?:ваш(?:его|ему|ем|им)?|your)\s+(?:\p{L}+\s+)?(?:адрес\p{L}*|address\p{L}*)|您的地址|(?:آدرس|نشانی)\s+(?:\S+\s+)?شما/giu;
function addressDirects(sentence: string): boolean {
  if (!REPLY_ADDRESS.test(sentence)) return false;
  if (TASHKENT.test(sentence) && originMentions(sentence).length === 0) return false;
  return REPLY_ADDRESS.test(sentence.replace(YOUR_ADDRESS, ' '));
}

/**
 * Every reading of a composed reply (turn.ts `readingsOf`): its text — the paragraph reading — and, for a turn of
 * several messages, the running reading, the messages one after another as the customer reads them. A rule that
 * FORBIDS something in our words, or records what they said, reads them all (stage 1b P1); one message is one reading.
 */
export function readingsOfReply(c: Pick<ComposeReply, 'replyText' | 'parts'>): readonly string[] {
  return readingsOf(partTexts(partsOfReply(c)), c.replyText);
}

/** A reply's sentences, each with its own end — a question is told by its mark. */
function sentencesOf(text: string): { said: string; question: boolean }[] {
  return (text.match(/[^.!?\n。！？؟]+[.!?\n。！？؟]*/gu) ?? []).map((s) => ({ said: s, question: /[?？؟]/u.test(s) }));
}

/** A sentence without its end, nor the politeness between its commas. */
const bareSentence = (said: string): string => said.replace(/[.!?\n。！？؟]+$/u, '').trim().replace(POLITE_COMMAS, ' ').replace(POLITE_TAIL, '');
/** The cargo itself is named in it — never only as the information's own («yuk rasmi»). */
const namesCargo = (sentence: string): boolean => CARGO_NOUN.test(sentence.replace(CARGO_OF_INFO, ' '));

/** A clause of the sentence asks for a hand-over. */
function asksHandOver(sentence: string): boolean {
  const sentenceInfo = INFO_NOUN.test(sentence) && !namesCargo(sentence);
  return sentence.split(SUB_CLAUSE).some((clause) => handsOver(clause, sentenceInfo));
}

/**
 * …of the CARGO: named in the sentence, or a place of ours is where it goes. The verbs alone are not enough beside a
 * person's answer — «to‘lovni kartaga yuborsangiz bo‘ladi», «deklaratsiyani o‘zingiz topshirsangiz bo‘ladi» ask for money
 * and papers with the same ones.
 */
function asksForTheCargo(said: string): boolean {
  const sentence = bareSentence(said);
  return asksHandOver(sentence) && (namesCargo(sentence) || REPLY_PLACE_ANY.test(sentence));
}

/** The reply directs the cargo: a place of ours, an address, where we receive it, or a hand-over asked of the customer (§1.2, armed only). */
export function talksDelivery(replyText: string): boolean {
  return sentencesOf(replyText).some(({ said, question }) => {
    const sentence = bareSentence(said);
    if (addressDirects(sentence) || sendsToChina(sentence) || receivesThere(sentence) || handsInAtChina(sentence)) return true;
    if (!question && namesChinaPlace(sentence)) return true;
    // A place of ours in a sentence about Tashkent, naming no Chinese place, is the pickup (fix pass 3).
    if (placeDirects(sentence) && !(TASHKENT.test(sentence) && originMentions(sentence).length === 0)) return true;
    return asksHandOver(sentence);
  });
}

/**
 * The MODEL's own hand-over beside a person's answer (third check, R3): a sentence that directs the cargo to a Chinese
 * place — or to China itself — which neither his answer nor the question he was asked names. His answer to another
 * question is not held by the flight's rule; «Yukni Ivu omborimizga topshiring» put beside it is, as in every flight chat:
 * it states no phone, no Han street and no house number, so the guard after the policy does not see it. And with no place
 * named at all: «Yukni omborimizga topshiring», «Yukni olib keling» send the cargo to a warehouse of ours just the same,
 * so the cargo's hand-over (`asksForTheCargo`) is his only when his words spoke of one. «Rekvizitlaringizni yuboring»,
 * «omborimiz yakshanba ham ishlaydi» are what an answer says.
 */
export function addsHandOver(c: Pick<ComposeReply, 'replyText' | 'parts'>, hisWords: string): boolean {
  const named = (t: string): string[] => [...originMentions(t).map((m) => m.place), ...(chinaMentions(t).length > 0 ? ['China'] : [])];
  const his = new Set(named(hisWords));
  const hisHandOver = sentencesOf(hisWords).some(({ said }) => asksForTheCargo(said));
  return readingsOfReply(c).some((r) =>
    sentencesOf(r).some(({ said }) => (talksDelivery(said) && named(said).some((place) => !his.has(place))) || (!hisHandOver && asksForTheCargo(said))),
  );
}

/**
 * Must the pair read this colleague's answer before the customer does (stage 3a P2, judged L4)? What only the owner says,
 * and what no figure gives away: the flight and where its cargo is handed over (his 17 c), one of our receiving
 * addresses or any call to bring the cargo, a city other than Tashkent (his 19 c). Read off the ANSWER — the reply made
 * of it is the model's wording, and may have softened the very word.
 */
export function answerForPair(text: string): boolean {
  return FLIGHT_WORD.test(text) || isReceivingAddressFact(text) || addsHandOver({ replyText: text }, '') || namesForeignPlace([text]);
}

/**
 * After the policy (review R2): a draft the avia guard holds always carries
 * the question — the guard and the card's question are one rule, or a blocked
 * draft sits in «pending» and he is never asked for the address.
 */
export function withAviaGuard(
  c: ComposeReply,
  policy: Pick<PolicyResult, 'blocks'>,
  loop: Pick<LoopResult, 'tools' | 'outcomes'>,
  ctx: Pick<AgentContext, 'burst' | 'messages' | 'measures' | 'lastQuote'>,
): ComposeReply {
  return policy.blocks.some((b) => b.code === 'avia_address') ? withAviaQuestion(c, aviaCargoOf(loop, ctx)) : c;
}

/** The model's own question about the flight's address stands; anything else keeps its place and the avia line follows it. */
function withAviaQuestion(c: ComposeReply, air: AviaCargo): ComposeReply {
  const asked = c.ownerQuestion.trim();
  const line = aviaOwnerQuestion(air);
  // The flight's address is his to give, verbatim (spec SPEC-P1-v2 §1.2, §2.2): a forced question, ✏️ only. A rail
  // question forced first keeps its name — its price is his ✏️ too, and the rail rule asked first.
  const forcedQuestion = c.forcedQuestion ?? 'avia';
  if (asksAviaAddress(asked) || asked.includes(line)) return { ...c, needsOwner: true, forcedQuestion };
  return { ...c, needsOwner: true, ownerQuestion: asked ? `${asked} · ${line}` : line, forcedQuestion };
}

/**
 * The cargo the card names: what the tool quoted this run; else the quote he
 * approved — unless the customer has told a weight since (review #1538: «Yana
 * yuk bor: 80 kg, endi Guanchjoudan» is a new shipment, and the card must not
 * ask for the address of the old one); else the customer's newest kilos and
 * the place his cargo STARTS, read from the lines that neither ask where to
 * send it nor speak of a warehouse — or «Ivu omboringizga yuborsam bo'ladimi?»
 * would name the warehouse he sends TO as the origin (review R3). A weight
 * that is one piece's («har biri 2 kg») or asked about («30 kg dan oshsa
 * qancha?») is no shipment's, and a place turned down («Shenzhendan emas») is
 * not where it starts; a weight corrected («Kechirasiz, 35 kg ekan») keeps the
 * quote's origin, a load added («Yana yuk bor») does not (#1539).
 */
export function aviaCargoOf(loop: Pick<LoopResult, 'outcomes'>, ctx: Pick<AgentContext, 'messages' | 'measures' | 'lastQuote'>): AviaCargo {
  const now = loop.outcomes.find((o) => o.air)?.air;
  if (now) return now;
  const quoted = ctx.lastQuote?.air ?? null;
  const since = quoted ? ctx.lastQuote!.at.getTime() : null;
  const bodyOf = new Map(ctx.messages.map((m) => [m.ref, m] as const));
  // A weight asked about after the quote («50 kg bo'lsa qancha?») is a what-if, not the next shipment.
  const weight =
    ctx.measures
      .filter((w) => w.kind === 'weight' && !w.ref.startsWith('d'))
      .filter((w) => {
        const m = bodyOf.get(w.messageRef);
        return m !== undefined && (since === null || m.sentAt.getTime() > since) && shipmentWeightIn(saidText(m), { whatIfCounts: !quoted });
      })
      .at(-1) ?? null;
  if (quoted && weight === null) return quoted;
  // The NEWEST place told is the shipment's: «… Shenzhendan» last week, «endi Guanchjoudan» today.
  const told = ctx.messages
    .filter((m) => m.direction === 'in' && (since === null || m.sentAt.getTime() > since))
    .flatMap((m) => saidText(m).split(CLAUSE))
    .filter((st) => !asksWhereToSend([{ body: st }]) && !WAREHOUSE_WORD.test(st))
    .reverse();
  const origin = told.map((st) => startsFrom(st)).find((o) => o !== null) ?? null;
  // A corrected weight is the same shipment, which starts where it did; a load ADDED starts where it is said to.
  const sameLoad = weight !== null && !addsALoadIn(bodyOf.get(weight.messageRef)?.body ?? '');
  return { kg: weight?.value ?? null, origin: origin?.place ?? (sameLoad ? (quoted?.origin ?? null) : null) };
}

/** Where the customer's own read papers say the goods go — a fact for the gate, never a destination we quote to. */
export function papersGoTo(ctx: Pick<AgentContext, 'readings'>): string[] {
  return (ctx.readings ?? []).flatMap((r) => (r.direction === 'in' && r.state !== 'corrected' && r.result?.toPlace ? [r.result.toPlace] : []));
}

/** A weight figure: digits, then a weight unit, in the six languages. */
const WEIGHT_FIGURE = /\d[\d\s.,]*\s*(?:kg|кг|kilo\p{L}*|кило\p{L}*|килограмм\p{L}*|公斤|千克|كيلو|کیلو)/iu;
/** One piece's weight, not the shipment's: «har biri», «each», «каждая», «по 2 кг», «每件» — as words, never «Beach». */
const PER_PIECE =
  /(?<![\p{L}])(?:har\s+bir(?:i|ida|ining)?|bittasi|donasi|dona\s+(?:boshiga|uchun)|ҳар\s+бир\p{L}*|each|per\s+(?:piece|box|unit|carton|item|pc)|каждая|каждый|каждой|каждое|за\s+(?:штук|шт|короб)\p{L}*|по\s+\d)(?![\p{L}])|每件|每箱|每个|单件|单个|هر\s+کدام|هر\s+عدد/iu;
/** A what-if: «50 kg bo'lsa qancha?», «agar 40 kg», «если 50 кг», «if it is 50 kg», «如果». */
const WHAT_IF = /(?<![\p{L}])(?:agar|bo['‘’ʻ`]?lsa|oshsa|ortsa|если|if|如果|假如|اگر)(?![\p{L}])/iu;
/** The clauses a weight is told in: a comma, a stop that is no decimal point («2.5 kg»), a question mark. */
const WEIGHT_CLAUSE = /(?<!\d)[,;]|[,;](?!\d)|[!?؟。！？\n]+|\.(?=\s|$)/u;

/**
 * The message tells a SHIPMENT's weight (#1539, #1540): a weight figure in a
 * clause that names no single piece — and, when `whatIfCounts` is false, that
 * is no what-if. «Avia bilan 30 kg qancha?» states the cargo, and so does
 * «Kechirasiz, 35 kg ekan, qayerga yuboray?» after a quote; «50 kg bo'lsa
 * qancha?» after one does not.
 */
export function shipmentWeightIn(body: string, opts: { whatIfCounts: boolean }): boolean {
  return statementsOf(body, WEIGHT_CLAUSE).some(
    (clause) => WEIGHT_FIGURE.test(clause) && !PER_PIECE.test(clause) && (opts.whatIfCounts || !WHAT_IF.test(clause)),
  );
}

/**
 * The place a statement says the cargo STARTS from (#1540): the one place it
 * names that is not turned down — «Guanchjoudan, Shenzhendan emas», «не из
 * Шэньчжэня, а из Гуанчжоу», «not from Shenzhen». The negation is the place's
 * own, never any «emas» in the statement («yuk hali tayyor emas»).
 */
function startsFrom(statement: string): { place: string } | null {
  const refused = new Set<string>();
  for (const m of statement.matchAll(/(\p{L}+)\s+(?:emas|эмас)(?![\p{L}])/giu)) for (const o of namedOrigins(m[1]!)) refused.add(o.place);
  for (const m of statement.matchAll(/(?<![\p{L}])(?:не|not|нет)\s+(?:из\s+|from\s+|с\s+)?(\p{L}+)/giu)) for (const o of namedOrigins(m[1]!)) refused.add(o.place);
  for (const m of statement.matchAll(/(?<![\p{L}])نه\s+(?:از\s+)?(\S+)|不是(?:从)?(\p{Script=Han}{2,4})/gu)) for (const o of namedOrigins(m[1] ?? m[2] ?? '')) refused.add(o.place);
  const left = namedOrigins(statement).filter((o) => !refused.has(o.place));
  return left.length === 1 ? left[0]! : null;
}

const ADDRESS_WORD = /manzil|адрес|address|地址|آدرس/iu;

/** «Where do I send it» in the six languages: an address word, «where to», or «where is your warehouse». */
const SEND_ASK =
  /manzil|манзил|adres|адрес|address|lokatsiya|локация|location|نشانی|آدرس|地址|(?<![\p{L}])(?:qayerga|қаерга|qayoqqa|қаёққа|куда)(?![\p{L}])|where\s+(?:do|should|can|to)\b|which\s+warehouse|qaysi\s+(?:omborga|skladga)|в\s+какой\s+склад|کجا\s*(?:ارسال|بفرستم|بفرستیم)|寄到哪|发到哪|送到哪|寄哪|发哪/iu;
const WAREHOUSE_WORD = /ombor|sklad|склад|warehouse|仓库|انبار/iu;
const WHERE_WORD = /qayerda|қаерда|где|where|在哪|کجا/iu;
/**
 * What an address word says when nobody is asking where to send: the address
 * is had or used («manzilni oldim», «shu manzilga yubordim»), it is his own
 * («mening manzilim»), it is Tashkent's (the pickup), it is a pickup.
 */
const NOT_SEND_ASK =
  /oldim|oldik|yubordim|jo['‘’ʻ`]?natdim|получил|отправил|got\s+it|received|i\s+sent|收到|发了|گرفتم|فرستادم|manzilim|манзилим|мой\s+адрес|my\s+address|آدرس\s+من|我的地址|toshkent|тошкент|ташкент|tashkent|塔什干|تاشکند|kelib\s+ol|olib\s+ket|забр|pick\s*-?\s*up|取货|提货/iu;
/**
 * Where the cargo ARRIVES (review #1538): «Yuk qayerga keladi?», «Куда придёт
 * груз?», «Куда доставите?», a city of Uzbekistan — asked without a sending
 * verb, that is the delivery end, not the Chinese one. OUR delivering only
 * («yetkazasiz», «доставите», «will you deliver»): the factory delivering to
 * us is the China end (#1539).
 */
const ARRIVAL =
  /yetib\s+kel|kel(?:di|adi|yapti|ishi)|yetkaz(?:asiz|ib\s+berasiz|iladi|ilad)|приш[её]л|пришл|прид[её]т|приед|доставит(?:е|ся)|доставят|доставк|arriv|(?:will|do|can)\s+you\s+deliver|delivered|到了|到达|送到乌|رسید|samarqand|самарканд|andijon|андижан|namangan|наманган|farg['‘’ʻ`]?ona|фергана|buxoro|бухар|qo['‘’ʻ`]?qon|коканд|urganch|ургенч|qarshi|карши|termiz|термез|nukus|нукус|jizzax|джизак|guliston|гулистан/iu;
/**
 * Sending or bringing the cargo TO us — the China end: «yuboray», «jo'nataman»,
 * «Zavod qayerga yetkazsin?», «olib kelaymi», «Куда доставить груз в Китае?»,
 * «deliver it to», or the question naming China itself (#1539).
 */
const SEND_VERB =
  /yubor|jo['‘’ʻ`]?nat|yetkaz(?:sin|ay|sam|ib\s+ber(?:ay|sin|sam))|olib\s+kel(?:ay|sin|sam|aman|ishim)|отправ|вышл|пошл|доставить|привез|send|ship|deliver\s+(?:it|them|the|our|my|cargo|goods)|寄|发|ارسال|بفرست|xitoy(?:da(?!n)|dagi)|хитой(?:да(?!н)|даги)|в\s+кита[ей]|in\s+china|在中国|中国(?:哪|的)/iu;
/** «Manzil: Andijon, Navoiy ko'chasi 12» — an address GIVEN, not asked for. */
const GIVEN_ADDRESS = /(?:manzil|манзил|adres|адрес|address)\p{L}*\s*:\s*[^\s?？][^\n]*/giu;

/**
 * The customer asks where to SEND the cargo (review R2) — statement by
 * statement, so «Rahmat, manzilni oldim» and «Toshkentda manzilingiz qayerda?»
 * ask nothing, and neither do «откуда» or «qayergacha». Not `askedLocation`'s
 * wider «qayer»: «Yuk qayerda?» asks where the cargo IS. An address he GIVES
 * is not asked for, and where the cargo arrives is asked only with a sending
 * verb beside it (review #1538).
 */
export function asksWhereToSend(lines: readonly Pick<ChatMessage, 'body'>[]): boolean {
  return lines
    .flatMap((m) => m.body.replace(GIVEN_ADDRESS, ' ').split(CLAUSE))
    .some(
      (st) =>
        (SEND_ASK.test(st) || (WAREHOUSE_WORD.test(st) && WHERE_WORD.test(st))) &&
        !NOT_SEND_ASK.test(st) &&
        (SEND_VERB.test(st) || !ARRIVAL.test(st)),
    );
}

/**
 * The model's own question already asks the flight's ADDRESS (review D8):
 * both the flight and the address are named. A bare «air» matched «chair»
 * and «Kairat», and «Avia narxini tasdiqlang» asked for no address at all.
 */
function asksAviaAddress(question: string): boolean {
  return namesMode(question, 'air') && ADDRESS_WORD.test(question);
}

/**
 * A question for the flight's address that the model put through `ask_owner` — its words, or null (review ENG-5). It is
 * `avia_address`'s question whatever the model called: the code asks it on the reply's card with the cargo (`withAviaRule`,
 * `withStandingAvia`), the person answers it there in his own ✏️ words, and a case takes no address in its answer. Put as a
 * case as well, it stood on two cards, and the one nobody could answer went on asking after the address had gone.
 *
 * Only where to SEND it (`asksWhereToSend`): «Avia yuk Toshkentda qaysi manzildan olinadi?» is a case like any other. And
 * only a question a case would take: one that states a price, says nothing or runs on is refused by `ask_owner` as every
 * question is, and the model writes it again.
 */
function flightQuestionOf(input: Record<string, unknown>): string | null {
  const question = String(input.question ?? '').trim();
  return asksAviaAddress(question) && asksWhereToSend([{ body: question }]) && caseQuestionRefusal(question) === null ? question : null;
}

/**
 * The stop words of this burst (stage 8 P1): stored for the person, and how the burst reads — `only` when nothing else
 * was written (the fixed line answers), `said` beside something to answer, null otherwise. One migration behind it is
 * null: a promise nobody can keep is not made.
 */
async function tendStopWords(ctx: AgentContext): Promise<'only' | 'said' | null> {
  const bodies = ctx.burst.map((m) => m.body ?? '');
  const said = stopWordsIn(bodies);
  if (said === null || !(await contactStopsReady())) return null;
  const line = ctx.burst.find((m) => stopWordsIn([m.body ?? '']) !== null);
  await stopPerson({
    tgUserId: ctx.peerId,
    scope: 'all',
    source: 'words',
    said,
    clientId: ctx.identity.clientId,
    leadId: ctx.identity.leadId,
    at: line?.sentAt ?? new Date(),
  });
  return onlyStopWords(bodies.filter((b) => b.trim() !== '')) && ctx.burst.every((m) => !m.media) ? 'only' : 'said';
}

/** The card's avia line: what he needs to give the address. */
export function aviaOwnerQuestion(air: AviaCargo): string {
  const kg = air.kg === null ? "og'irligi aytilmagan" : `${air.kg} kg`;
  return `Avia: ${kg}, qayerdan: ${air.origin ?? 'aytilmagan'} — ${AVIA_ADDRESS_ORDER}.`;
}

/**
 * A run of the CODE for a burst the model cannot answer (stage 1a P3, system-reply.ts): the tayyor matn as the loop's
 * reply, in the language the chat leans on — what he said or the chat remembers, else its script (§4.4 finding 3: an
 * Uzbek Latin line to a Cyrillic chat is `wrong_script`) — with no tool and no token.
 */
function systemLoop(ctx: AgentContext, reason: SystemReplyReason): LoopResult {
  const locale = systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript);
  return {
    compose: systemReplyFor({ reason, locale, peerId: ctx.peerId }),
    tools: [],
    outcomes: [],
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    aviaDays: null,
    turnParts: 1,
  };
}

/**
 * A card number as the person typed it (stage 3a P2, his 21; judged L8): two messages made by the code — what it is, and
 * the number alone, so the customer copies one message. No model is called: a digit it changed would be somebody else's
 * card. One message where the setting allows one.
 */
function verbatimLoop(ctx: AgentContext, text: string, maxParts: number): LoopResult {
  const number = text.trim();
  const turn: TurnPart[] =
    maxParts >= 2
      ? [
          { kind: 'prose', body: CARD_LEAD },
          { kind: 'prose', body: number },
        ]
      : [{ kind: 'prose', body: `${CARD_LEAD} ${number}` }];
  return {
    compose: {
      replyNeeded: true,
      replyText: joinParts(turn),
      parts: turn,
      language: systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript),
      glossUz: '',
      category: 'other',
      confidence: null,
      needsOwner: false,
      ownerQuestion: '',
      nextStep: 'wait',
      actions: [],
      usedFactIds: [],
      citedMessageRefs: [],
    },
    tools: [],
    outcomes: [],
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    aviaDays: null,
    turnParts: turn.length,
  };
}

/**
 * «Botmisiz?» answered by CODE (his 1 b ⚠, stage 1a §4.4): when the customer's burst asks whether we are a bot
 * (worthy `asksIfBot`), the honest line goes in FRONT of the reply, in the reply's language — said whatever the model
 * wrote, so it is said (rule 17 tells the model the line is added; `ai_denial` still reads the whole text). Once: a
 * reply that already carries the line gets no second one. A burst that is ONLY the question leaves the model nothing
 * to answer — rule 15 lets it say `reply_needed=false`, and the run would end `no_reply` where he used to get a notice —
 * so an empty reply BECOMES the line, in the language the chat leans on (system-reply `systemLocaleOf`). Runs on both
 * run paths, before the empty-reply test and before the policy. The mark (`honestLine`) makes the gate read the reply
 * as a tayyor matn: a Persian or Chinese one is his card until he approved it (J27).
 *
 * A reply of several messages (stage 1b P1) takes the line at the front of its FIRST message — where the customer
 * reads it first, and where the card shows it — and the joined text follows; a prepend to the text alone would leave
 * the parts without the line the card shows. When the line would push that message past `too_long`'s length, the line
 * is a message of its own in front of it (STAGE-1B-1C §4.1): one long message is still one message.
 */
export function withBotAnswer(
  c: ComposeReply,
  ctx: Pick<AgentContext, 'burst' | 'anchor' | 'messages' | 'storedLocale' | 'customerScript'>,
): ComposeReply {
  if (!ctx.burst.some((m) => asksIfBot(m.body))) return c;
  const empty = !c.replyNeeded || c.replyText.trim() === '';
  if (empty) {
    const language = systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript);
    const line = AI_HONEST_LINE[language];
    return { ...c, replyNeeded: true, replyText: line.text, parts: undefined, language, glossUz: line.glossUz, honestLine: true };
  }
  const line = AI_HONEST_LINE[c.language];
  if (c.replyText.includes(line.text)) return { ...c, honestLine: true };
  // The translation he reads covers the line too — only where the model wrote one (a Persian reply with none stays
  // `gloss_missing`: its own part is still unread).
  const glossUz = c.glossUz && line.glossUz ? `${line.glossUz}\n${c.glossUz}` : c.glossUz;
  const [first, ...rest] = partsOfReply(c);
  if (!first) return { ...c, replyText: line.text, parts: undefined, glossUz, honestLine: true };
  const merged = `${line.text}\n${first.body}`;
  const parts: TurnPart[] =
    [...merged].length <= AGENT_LIMITS.maxReplyChars
      ? [{ ...first, body: merged }, ...rest]
      : [{ kind: 'prose', body: line.text }, first, ...rest];
  return { ...c, replyText: joinParts(parts), parts, glossUz, honestLine: true };
}

/**
 * A colleague's customer told the table's price hears who speaks of the terms (stage 3a P4) — at the end of the last
 * message, said by the code so it is said. Only the manager the CARD names may be named (policy `staff_name` holds any
 * other of ours), so a customer whose deal alone is a colleague's gets the price with no name beside it.
 */
export function withSellerLine(
  c: ComposeReply,
  loop: Pick<LoopResult, 'tools'>,
  ctx: Pick<AgentContext, 'identity'>,
  colleague: ChatColleague | null,
): ComposeReply {
  if (!colleague || colleague.name !== ctx.identity.managerName || !c.replyNeeded || !loop.tools.some((t) => t.ok && t.estimate)) return c;
  const parts = [...partsOfReply(c)];
  const last = parts.pop();
  if (!last) return c;
  const body = withSellerTerms(last.body, c.language, colleague.name);
  if (body === last.body) return c;
  const next = [...parts, { ...last, body }];
  return { ...c, replyText: joinParts(next), ...(c.parts ? { parts: next } : {}) };
}

/**
 * The reply put together as a TURN (stage 1b P1, turn `composeTurn`): the model's prose parts fitted into the messages
 * rule 3 allowed (`agent_turn_max_parts`) — more parts than that are folded into the last one, never dropped — and the
 * joined text made from them, so `replyText` and the parts say one thing for every step after. Runs on both run paths
 * after the rules that rewrite the reply (`withBotAnswer`) and before the empty-reply test and the policy: the policy
 * judges the turn as it will be sent. P2 adds the holding line here (`holding`: the code's sentence, the turn's LAST
 * part — holding.ts; never on a turn with no words of the model's, which `queueHoldingLine` sends alone), 1c the blocks
 * — one place a turn is made.
 */
export function withTurn(c: ComposeReply, max: number, holding: string | null = null, block: TurnPart | null = null): ComposeReply {
  const prose = c.replyNeeded ? proseOf(partsOfReply(c)).map((p) => p.body) : [];
  const parts = composeTurn({ prose, blocks: block ? [block] : [], holding: prose.some((p) => p.trim() !== '') ? holding : null, max });
  return { ...c, parts, replyText: joinParts(parts) };
}

/**
 * The chat's record after a run (stage 1b P2, record `rememberRecord`): the step it named, and — from a run offered the
 * record — the goal and the claims it noted, each claim's line resolved here from the run's own history and only to a
 * CUSTOMER line. Nothing one migration behind (no record was read). Never throws: the writer swallows its own failure.
 */
async function rememberRun(ctx: AgentContext, compose: ComposeReply, runId: string, now: Date): Promise<void> {
  if (!ctx.record) return;
  await rememberRecord({
    managerUserId: ctx.managerUserId,
    peerId: ctx.peerId,
    runId,
    seen: ctx.record,
    record: compose.record ?? null,
    nextStep: compose.nextStep,
    refOf: (ref) => {
      const m = ctx.history.find((x) => x.ref === ref);
      return m && m.direction === 'in' ? String(m.tgMessageId) : null;
    },
    now,
  });
}

/**
 * «Hamkasbimiz bog‘lanadi» (stage 3a P3): said only for a hand-over whose TASK stands, after the reply is written —
 * the sentence keeps a promise the task already carries. Logged, never thrown; the minute sweep says a missed one.
 */
async function afterHandover(ctx: AgentContext, at: { now: Date; anchor: bigint }): Promise<void> {
  try {
    const { tendHandovers } = await import('./handover');
    await tendHandovers(
      { managerUserId: ctx.managerUserId, peerId: ctx.peerId },
      { ...at, locale: systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript) },
    );
  } catch (err) {
    logger.warn({ err, managerUserId: ctx.managerUserId }, '[agent] a hand-over’s sentence not written — the sweep takes it');
  }
}

/**
 * After a run's draft (or its «no reply»), what the chat's questions to a person still owe (stage 1b P2), read FRESH —
 * the write may have carried a line, pressed it, or found his ✏️ in the way:
 *
 * - a holding line goes ALONE for the open cases still owed (`owedAlone`), one line answering for all of them
 *   (`others`) and for the reply a rule held beside them; a case over since the read (`gone`) passes the turn to the
 *   next;
 * - when none was written for a case, a draft a rule held for his ✏️ (rail's price, the flight's address — the customer
 *   waits for him too) gets its own line: a question that owes nothing any more never takes its place (review SEND-4);
 * - and every case this run OPENED gets its card, which says what became of the line (case-card `toldFrom`) — or, when
 *   none could be written, why (`refusalOfWrite`, kept on the case). A card asked earlier is redrawn when this line
 *   answers for it: it read that the line had stopped.
 *
 * Logged, never thrown: the reply is written already, and the sweep writes a card a crash left out (case-card
 * `cardMissingCases`). A line write that THROWS reads «failed» on the card, never «told».
 */
async function afterQuestions(
  ctx: AgentContext,
  asked: readonly { id: string; created: boolean }[],
  draft: { draftId: string | null; forced: boolean },
  // The run's own moment and the line it answers — the holding line is written on both (holding `queueHoldingLine`).
  // `complained`: his complaint stands with the pair, and «aniqlashtiryapman» is not said over it (stage 3a P5).
  at: { now: Date; anchor: bigint; complained: boolean },
): Promise<void> {
  try {
    if (!(await agentEngineReady())) return;
    const askedIds = new Set(asked.map((a) => a.id));
    const open = await chatOpenCases(ctx.managerUserId, ctx.peerId);
    const run = { anchor: at.anchor, asksSince: asksSinceIn(ctx) };
    const owed = at.complained ? [] : open.filter((l) => owedAlone(l, askedIds, run));
    const locale = systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript);
    const held = draft.forced && !at.complained ? draft.draftId : null;
    let refused: HoldingRefusal | 'failed' | null = null;
    let written = false;
    const covered = new Set<string>();
    for (let i = 0; i < owed.length; i++) {
      const head = owed[i]!;
      const others = owed.slice(i + 1).map((l) => l.id);
      const w = await lineAlone({ case: { id: head.id, others, ...(held ? { draftId: held } : {}) }, key: holdingKeyFor(owed.slice(i)), locale }, at, ctx);
      if (w !== 'failed' && !w.ok && w.refusal === 'gone') continue;
      written = w !== 'failed' && w.ok;
      refused = refusalOfWrite(w);
      for (const id of [head.id, ...others]) covered.add(id);
      break;
    }
    if (!written && held) await lineAlone({ draft: { id: held }, key: 'question', locale }, at, ctx);
    const opened = new Set(asked.filter((a) => a.created).map((a) => a.id));
    const redrawn = written ? [...covered].filter((id) => !opened.has(id)) : [];
    if (opened.size > 0 || redrawn.length > 0) {
      const { refreshCaseCard, writeCaseCard } = await import('./case-card');
      for (const id of opened) await writeCaseCard(id, { refusal: covered.has(id) ? refused : null });
      for (const id of redrawn) await refreshCaseCard(id);
    }
  } catch (err) {
    logger.warn({ err, managerUserId: ctx.managerUserId }, '[agent] a question’s holding line or card not written');
  }
}

/**
 * The customer's file is still being read past the wait (stage 2a): said once, and this line is asked again when the
 * reading ends. No model is called and no cap is spent. In shadow, or where the holding line may not go, nothing is
 * said — the wake still comes.
 */
async function sayReading(job: AgentInboundJob, attempt: number, ctx: AgentContext, config: AgentConfig, now: Date): Promise<RunResult> {
  await runLedgerRow(job, attempt, 'refused', 'reading_wait');
  const elig = eligibleForRun(await eligibilityFacts(ctx, config, now, 'none'));
  if (elig.ok) {
    const locale = systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript);
    const wait = {
      managerUserId: ctx.managerUserId,
      peerId: ctx.peerId,
      clientId: ctx.identity.clientId,
      leadId: ctx.identity.leadId,
    };
    // Cargo that came broken is written with its photo: «rahbarga yetkazdim» does not wait for the photo to be read (3a P5),
    // and it says all there is to say — no «ko‘rib chiqyapman» after it.
    const { tendComplaint } = await import('./complaint-case');
    const anchor = ctx.anchor!.tgMessageId;
    if (await tendComplaint({ ...wait, burst: ctx.burst }, { runId: null, now, anchor, locale, labelled: false })) {
      return { outcome: 'skipped', reason: 'reading_wait' };
    }
    await lineAlone({ wait, key: 'reading', locale }, { now, anchor }, ctx);
  }
  return { outcome: 'skipped', reason: 'reading_wait' };
}

/**
 * The files this burst left for a person (stage 2a) — said once per anchor, naming why each was not read. Never at the
 * reply's cost.
 */
async function noticeFiles(ctx: AgentContext, runId: string, files: ReturnType<typeof forPerson>): Promise<void> {
  if (files.length === 0) return;
  try {
    const { writeFilesNotice } = await import('./drafts');
    await writeFilesNotice(ctx, files);
  } catch (err) {
    logger.warn({ err, runId }, '[agent] files not told of');
  }
}

/** The last file a line waited on has been read (`agent.event` 'reading'): the line is asked again, on its own attempt band. */
export async function handleReadingWake(event: AgentReadingEvent, deps: RunDeps = {}): Promise<RunResult> {
  const rows = await db
    .select({ attempt: agentRuns.attempt })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.managerUserId, event.managerUserId),
        eq(agentRuns.peerId, BigInt(event.peerId)),
        eq(agentRuns.anchorTgMessageId, BigInt(event.anchorTgMessageId)),
        eq(agentRuns.trigger, 'inbound'),
      ),
    );
  const attempt = nextReadingAttempt(rows.map((r) => r.attempt));
  if (attempt === null) return { outcome: 'stood_down', reason: 'reading_band' };
  const { managerUserId, peerId, anchorTgMessageId } = event;
  return handleInbound({ managerUserId, peerId, anchorTgMessageId, attempt, origin: 'reading' }, deps);
}

/** One lone holding line, its throw kept to its own catch: «failed» — the card says the customer was not told. */
async function lineAlone(
  input: Parameters<typeof queueHoldingLine>[0],
  at: { now: Date; anchor: bigint },
  ctx: Pick<AgentContext, 'managerUserId'>,
): Promise<HoldingWrite | 'failed'> {
  try {
    return await queueHoldingLine(input, at);
  } catch (err) {
    logger.warn({ err, managerUserId: ctx.managerUserId }, '[agent] a holding line not written');
    return 'failed';
  }
}

/**
 * Has the customer written anything of its own since that line, not only nudged («?», «rahmat»)? The pump's own rule for
 * ending a reply his newer words left behind (send-step `asksAnew`), so what is asked here is what will happen there.
 */
function asksSinceIn(ctx: Pick<AgentContext, 'history'>): (line: bigint) => boolean {
  return (line) =>
    ctx.history.some((m) => m.direction === 'in' && m.tgMessageId > line && asksAnew({ text: m.body, media: m.media !== null }, isNudge));
}

/**
 * Does this open case owe a line ALONE, after the write (stage 1b P2)? cases.ts' ONE question: told, or answered by a
 * person of ours since → no; otherwise yes, on the customer's newest line. What «otherwise» leaves out is a line that
 * already has its way to him, or a person's no to it:
 *
 * - it WAITS on the very line this run answers — it goes there. On an older one it is taken back and written anew, for
 *   the pump would end it (review SEND-4) — except behind a reply he has only nudged since, whose last part it is: that
 *   reply still goes, and the sentence with it;
 * - a reply nobody has decided yet carries it, or is under his ✏️ (`liveHolding`);
 * - the reply that carried it was rejected or taken over, his own words replaced it, or he took the line back — asked
 *   AGAIN this run, the question is a new one and is owed its sentence.
 */
export function owedAlone(
  l: Pick<OpenCaseLine, 'id' | 'told' | 'byHand' | 'waitingOn' | 'alone' | 'died' | 'holdingStatus'>,
  askedIds: ReadonlySet<string>,
  run: { anchor: bigint; asksSince: (line: bigint) => boolean },
): boolean {
  if (l.told || l.byHand) return false;
  if (l.waitingOn !== null) return l.waitingOn < run.anchor && (l.alone || run.asksSince(l.waitingOn));
  if (askedIds.has(l.id)) return !liveHolding(l.holdingStatus);
  return l.died || UNDECIDED.has(l.holdingStatus);
}

/**
 * No reply a person decided stands behind the question's line: it never had one (the write was refused — «o‘zi
 * yuborish» off, the day full), or the reply that carried it was replaced, or grew old with nobody pressing it.
 */
const UNDECIDED: ReadonlySet<string | null> = new Set([null, 'superseded', 'expired']);

/**
 * Does this open case's line ride the reply about to be written (stage 1b P2, BEFORE the write)? The same ONE question,
 * answered «as that reply's last part»: owed for a question asked this run, for a line that died or was never written,
 * for one that only WAITS (`createDraft` takes a lone row back as it writes; review SEND-5 — two messages with one
 * sentence between them), and for one riding the chat's `pending` reply, which `createDraft` supersedes on this very
 * write (at most one live reply per chat). Never a reply under his ✏️: the write finds it and writes nothing
 * (`editing`).
 */
export function ridesNext(
  l: Pick<OpenCaseLine, 'id' | 'told' | 'byHand' | 'waitingOn' | 'died' | 'holdingStatus'>,
  askedIds: ReadonlySet<string>,
): boolean {
  if (l.told || l.byHand) return false;
  return askedIds.has(l.id) || l.waitingOn !== null || l.died || UNDECIDED.has(l.holdingStatus) || l.holdingStatus === 'pending';
}

/** Why a lone line was not written, for its case's card — null when one was, stands already (`held`), or has no case (`gone`). */
export function refusalOfWrite(w: HoldingWrite | 'failed'): HoldingRefusal | 'failed' | null {
  if (w === 'failed') return 'failed';
  return w.ok || w.refusal === 'held' || w.refusal === 'gone' ? null : w.refusal;
}

/**
 * The holding line the reply about to be written may carry (stage 1b P2, holding.ts): the chat's open cases whose line
 * rides it (`ridesNext`), in the language the reply is written in — or the chat's, as the tayyor matn reads it, when the
 * run writes no words of its own. `ride`: the line goes as the turn's last part — only on the model's words for the
 * customer, never on a forced question (his ✏️ replaces the whole turn, and would drop the line); otherwise what is
 * still owed goes alone after the write (`afterQuestions`). The day must have a place for the whole turn, as `turnParts`
 * will fold it (turn `composeTurn`): at the last place the reply goes without the sentence (review SEND-7). Null one
 * migration behind or with nothing owed.
 */
async function holdingOwed(
  ctx: AgentContext,
  c: ComposeReply,
  asked: readonly { id: string; created: boolean }[],
  now: Date,
  turnParts: number,
): Promise<{ caseIds: string[]; ride: boolean; decision: HoldingDecision } | null> {
  if (!(await agentEngineReady())) return null;
  const askedIds = new Set(asked.map((a) => a.id));
  const riding = (await chatOpenCases(ctx.managerUserId, ctx.peerId)).filter((l) => ridesNext(l, askedIds));
  const caseIds = riding.map((l) => l.id);
  if (caseIds.length === 0) return null;
  const prose = proseOf(partsOfReply(c)).filter((p) => p.body.trim() !== '');
  const ride = c.replyNeeded && !c.needsOwner && prose.length > 0;
  const locale = ride ? c.language : systemLocaleOf(customerLocaleOf(ctx).locale, ctx.customerScript);
  const beside = ride ? Math.min(prose.length, Math.max(0, turnParts - 1)) : 0;
  const decision = await holdingFor({ key: holdingKeyFor(riding), locale, managerUserId: ctx.managerUserId, peerId: ctx.peerId, now, beside });
  return { caseIds, ride, decision };
}

/**
 * His «Temir yo'l mendan so'rasin» (2026-10-24): a burst that asks about rail
 * is HIS question whatever the model composed — the draft is forced
 * `needs_owner` and carries the question for him when the model asked none.
 * The prompt tells the model never to quote rail; G1 already blocks a figure
 * with no source. This is the part that does not depend on the model
 * listening.
 */
export function withRailRule(c: ComposeReply, ctx: Pick<AgentContext, 'burst'>): ComposeReply {
  if (!railQuestion(ctx, c)) return c;
  return { ...c, needsOwner: true, ownerQuestion: c.ownerQuestion || RAIL_OWNER_QUESTION, forcedQuestion: 'rail' };
}

/**
 * The customer is asking about rail NOW: the newest of these messages that
 * names a road names rail (fix round) — «the newest statement wins», the
 * checklist's rule. A chat that asked «temir yo'l bilan qancha?», heard «Temir
 * yo'l hozir ishlamayapti, fura bilan yuboramiz» and then chose «Unda fura
 * bilan 5 kub 800 kg qancha?» is a truck chat again; one that asked rail and
 * then sent only «5 kub, 800 kg» is still a rail chat — his own «aniqlab
 * aytaman» is no other road.
 */
function railAsked(messages: readonly { body: string }[]): boolean {
  // Statement by statement, newest first (#1540): «Poyezd kerak emas, avia bilan» turns rail down for the
  // flight, «Temir yo'l uzoq ekan, avia bilan yuboraman» chooses the flight after it — neither is his rail
  // question. A statement naming rail and another road together («Avia yoki poyezdda?») asks rail too.
  for (const m of [...messages].reverse()) {
    for (const st of statementsOf(m.body, CLAUSE).reverse()) {
      if (mentionsRail([st])) return !railRefusedIn(st);
      const c = roadChoiceIn(st);
      if (c === 'air' || c === 'road' || c === 'both') return false;
    }
  }
  return false;
}

/**
 * The reply speaks of rail AND carries a figure that could be its price (K18).
 * A rail word alone is no rail quote: the seeded «…faqat avto yoki temir yo'l
 * bilan ketadi» answers a power-bank question, and the card asked him «Mijoz
 * temir yo'l narxini so'rayapti» about it (fix round).
 */
function railQuoted(replyText: string): boolean {
  // In the rail word's own sentence (#1540): the address after «… faqat avto yoki temir yo'l bilan ketadi.»
  // carries «2255号», a house number, and it made the avia chat a rail chat that switched the address guard off.
  return statementsOf(replyText, RAIL_SENTENCE).some(
    (st) => mentionsRail([st]) && extractNumbers(st).some((f) => f.kind === 'money' || (f.kind === 'plain' && f.fixed !== true)),
  );
}
const RAIL_SENTENCE = /[!?؟。！？\n]+|\.(?=\s|$)/u;

/**
 * His question: the burst asks about rail, or the model is answering one with a figure — in any reading of the turn
 * (stage 1b P1): «Temir yo'l bilan taxminan» and «900 $ bo'ladi.» as two messages are one rail quote.
 */
function railQuestion(ctx: Pick<AgentContext, 'burst'>, c: Pick<ComposeReply, 'replyText' | 'parts'>): boolean {
  return railAsked(ctx.burst) || readingsOfReply(c).some((r) => railQuoted(r));
}

/** The chat is about rail: its inbound window's newest road, the burst's, or the reply's rail figure (K18). */
export function railChat(ctx: Pick<AgentContext, 'burst' | 'messages'>, c: Pick<ComposeReply, 'replyText' | 'parts'>): boolean {
  return railAsked(ctx.messages.filter((m) => m.direction === 'in')) || railQuestion(ctx, c);
}

/**
 * Said on the card when the rail question is only EARLIER in the chat — the
 * draft is not his question, but its figures carry no source, and a bare
 * «manbasi yo'q» would not tell him why.
 */
export function railNote(ctx: Pick<AgentContext, 'burst' | 'messages'>, c: Pick<ComposeReply, 'replyText' | 'parts'>): string | null {
  if (!railChat(ctx, c) || railQuestion(ctx, c)) return null;
  return "Suhbatda avvalroq temir yo'l so'ralgan — AI narx aytmaydi, narxni siz ayting.";
}

/**
 * A translation he can READ (K29, fix round): three letters at least, in the
 * Latin or Cyrillic script. The Persian reply copied into `gloss_uz`, or a
 * lone «.», unlocked ✅ on a draft he still could not read.
 */
export function glossReadable(gloss: string): boolean {
  const g = gloss.trim();
  if ([...g.matchAll(/\p{L}/gu)].length < 3) return false;
  const script = dominantScript(g);
  return script === 'latin' || script === 'cyrillic';
}

export function stripFor(ctx: AgentContext): string[] {
  return [...ctx.identity.codes.map((c) => c.clientCode), ...(ctx.identity.customerName ? ctx.identity.customerName.split(/\s+/u) : [])];
}

/**
 * The actions ✅ will run, each checked by the server (fit-13, money-6): a
 * calc_submit only with a COMPLETE checklist of the same section from this
 * run and no linked request still open; a follow-up only on a real day within
 * 60 days. A dropped action is said on the card — and its note's CODE is pushed
 * beside it (stage 1a, K5) into `noteCodes`, the run's own array when it hands
 * one in (both run paths do: the codes of every later note follow in the same
 * array), else a fresh one; either way it comes back beside `notes`.
 */
export function validateActions(
  c: ComposeReply,
  ctx: AgentContext,
  outcomes: readonly ToolOutcome[],
  now: Date,
  noteCodes: NoteCode[] = [],
): { actions: ComposedAction[]; notes: string[]; noteCodes: NoteCode[] } {
  const actions: ComposedAction[] = [];
  const notes: string[] = [];
  const lastChecklist = [...outcomes].reverse().find((o) => o.checklist)?.checklist ?? null;
  // Citations reach the whole chat the model read (#1622): a line it quotes is a line it saw. The figures a job
  // carries still come only from the checklist, which counts the recent window.
  const refs = new Map(ctx.history.map((m) => [m.ref, m]));
  for (const a of c.actions) {
    if (a.type === 'calc_submit') {
      const cl: ChecklistState | null = lastChecklist && lastChecklist.section === a.section ? lastChecklist : null;
      // The truck's minimum is the server's too (his «1 kubdan kam yuk qabul
      // qilmasin»): a job below it is never landed, whatever the checklist
      // the model ran said — asked first, so the card names the real reason.
      if (cl && TRUCK_SECTIONS.includes(cl.section) && belowTruckMinimumFacts(cl.facts)) {
        notes.push(
          `Yuk avto minimumidan kam (${AGENT_LIMITS.minShipment.m3} kub / ${AGENT_LIMITS.minShipment.kg} kg) — hisoblatishga yuborilmaydi.`,
        );
        noteCodes.push('calc_below_minimum');
        continue;
      }
      if (!cl || !cl.complete) {
        notes.push("Hisoblatish taklif qilindi, lekin ma'lumot to'liq emas — yuborilmaydi.");
        noteCodes.push('calc_incomplete');
        continue;
      }
      if (ctx.openCalcs.some((x) => x.status === 'open')) {
        notes.push("Bu chatda ochiq hisoblatish bor — ikkinchisi yuborilmaydi.");
        noteCodes.push('calc_open');
        continue;
      }
      const cited = a.citedMessageRefs
        .map((r) => refs.get(r))
        .filter((m): m is NonNullable<typeof m> => m !== undefined && m.direction === 'in')
        .map((m) => m.id);
      // No certificate choice (his 9, 2026-10-24): «kelib chiqish sertifikati
      // bor, biz o'zimiz olamiz» — the AI never asks, and every agent job lands
      // with the company's own (decide.ts `landCalc`).
      actions.push({
        type: 'calc_submit',
        section: cl.section,
        facts: cl.facts,
        fromOurWarehouse: cl.fromOurWarehouse,
        ...(cl.fromFile ? { fromFile: true } : {}),
        ...(cl.toCityAssumed ? { toCityAssumed: true } : {}),
        // The customer's words the destination was read from — the VED sees them beside the city (the T check).
        ...(!cl.toCityAssumed && cl.toCityEvidence && cl.facts.toCity ? { toCitySaid: cl.toCityEvidence } : {}),
        citedMessageIds: [...new Set(cited)],
      });
    } else if (a.type === 'set_followup') {
      const day = /^\d{4}-\d{2}-\d{2}$/u.exec(a.date)?.[0];
      const today = tashkentDay(now);
      const limit = tashkentDay(new Date(now.getTime() + 60 * 86_400_000));
      if (!day || day < today || day > limit) {
        notes.push("Qayta aloqa sanasi noto'g'ri — qo'yilmaydi.");
        noteCodes.push('followup_bad');
        continue;
      }
      actions.push({ type: 'set_followup', date: day, note: clipUnits(a.note, 300) });
    } else if (a.type === 'mute') {
      // «Yozmang» is the stop's (stage 8 P1): it ends what is unasked, while a mute would leave their next question
      // unanswered — his 24 a promises the opposite.
      if (stopWordsIn(ctx.burst.map((m) => m.body ?? '')) !== null) continue;
      actions.push({ type: 'mute', reason: clipUnits(a.note, 300) || 'AI taklifi' });
    }
  }
  return { actions, notes, noteCodes };
}

/**
 * A run refused as a chat loop tells him once (J33, loop `loopNoticeOnce`): the chat by its code and name, never the
 * customer's words — and from that moment (`at`, the run's clock) the AI keeps out of the chat for the window. A
 * notice that cannot be written, or that reaches nobody, is logged and the refusal stands: the looping line is held
 * either way, and only a notice somebody was queued starts the hold.
 */
async function sayLoop(ctx: AgentContext, verdict: LoopVerdict, at: Date): Promise<void> {
  try {
    const said = await loopNoticeOnce({
      managerUserId: ctx.managerUserId,
      peerId: ctx.peerId,
      clientId: ctx.identity.clientId,
      leadId: ctx.identity.leadId,
      anchorAt: ctx.anchor!.sentAt,
      anchorTgMessageId: ctx.anchor!.tgMessageId,
      at,
      signals: verdict.signals,
      fastDelaysMs: verdict.fastDelaysMs,
      label: customerLabel(ctx),
    });
    if (said === 'unheard') logger.info({ peer: String(ctx.peerId) }, '[agent] loop not told: the holder gets no notice');
  } catch (err) {
    logger.warn({ err, peer: String(ctx.peerId) }, '[agent] loop notice not written');
  }
}

/** The first cap refusal of the day says so once (fit-1). */
async function capNoticeOnce(ctx: AgentContext, reason: string, now: Date): Promise<void> {
  const dayStart = tashkentDayStart(tashkentDay(now));
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentRuns)
    .where(and(eq(agentRuns.outcome, 'capped'), gte(agentRuns.createdAt, dayStart)));
  if (Number(row?.n ?? 0) !== 1) return;
  const { notifyCapReached } = await import('./drafts');
  await notifyCapReached(ctx.managerUserId, reason);
}

/** Tests: the ids of today's runs for a chat, newest first. */
export async function __runsFor(managerUserId: string, peerId: bigint) {
  return db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.managerUserId, managerUserId), eq(agentRuns.peerId, peerId), notInArray(agentRuns.outcome, ['__none__'])))
    .orderBy(desc(agentRuns.createdAt));
}

/**
 * An owner-triggered run's refusal that clears without anybody acting — the
 * listener stamping again after a deploy. His own message in the chat
 * (`human_active`) and a limited account are not: the first is him answering,
 * the second waits on Telegram, and both are said to him instead.
 */
export function passesByItself(reason: Ineligible): boolean {
  return reason === 'listener_behind';
}

/**
 * His ✍️ answer an owner-triggered run redrafts from (spec SPEC-P1-v2 §2.2): the question draft it answers, the
 * customer line that question answered, the bot message his answer was, and his words.
 */
export interface OwnerAnswerInput {
  questionDraftId: string;
  questionAnchor: bigint;
  /** The edit of that line the question was drafted over (`agent_drafts.anchor_edited_at`) — what `answer_stale` compares a later edit with. */
  questionAnchorEditedAt: Date | null;
  /** How far the question's run had seen its burst (owner-answer-job `questionSeenAt`) — what `answer_stale` compares the rest of its burst with. */
  questionDraftedAt: Date | null;
  messageId: number;
  text: string;
  /** Who answered — carried onto the redraft (`policy.fromAnswer.by`): its card says «sizning» to him alone. */
  by?: string | null;
  /** The question he answered, in its own words: whether it is one a rule keeps for his ✏️ (`keptForHim`). */
  question: string | null;
}

/** The holder's card line of the run's last answered `calc_price` call (SPEC-P2-v2 §2.2) — null when it made none. */
export function calcCardLineOf(outcomes: readonly ToolOutcome[]): string | null {
  return [...outcomes].reverse().find((o) => o.ok && (o.calcPrices?.length ?? 0) > 0 && o.calcCardLine)?.calcCardLine ?? null;
}

/** Beside a reply that takes back a told price (stage 4 P4): the machine never sends it alone. */
export const PRICE_CORRECTION_NOTE = 'AI avval aytgan narxini tuzatyapti — o‘qib, ✅ bosing.';

/** The card's note on a VED answer's reply that quotes no `calc_price` figure (SPEC-P2-v2 §2.3) — a note refuses the press. */
export const CALC_PRICE_UNSAID = 'AI narxni aytmadi — 💵 bilan o‘zingiz bering.';

/**
 * The card's note on a reply the tool offered SEVERAL jobs' prices for (fix pass 1, finding 2): the machine cannot tell
 * which figure the words gave for which cargo — a note refuses the press, and he reads it.
 */
export const CALC_PRICE_MANY = 'Chatda bir nechta VED narxi bor — mijozga har bir yukning o‘z narxi aytilganini tekshiring.';

/**
 * What a reply settles of the VED prices its run was offered (fix pass 1, findings 2 and 3) — `memory.calcPrices` keeps
 * only the ones its words STATE (calc-price `statedCalcMarks`): the draft's re-price, the card's offer and the lead's
 * «AI narx aytdi» all read that list, and a price the reply never said reached nobody. The card's note in return
 * (`calc_price_many`, null when none): the tool offered more than one job's price and the reply states any. A run
 * offered none keeps its memory as it was, byte for byte.
 */
export function settleCalcPrices(memory: PolicyMemory, c: Pick<ComposeReply, 'replyText' | 'parts'>): string | null {
  const offered = memory.calcPrices ?? [];
  if (offered.length === 0) return null;
  // A price is stated when ANY reading of the turn states it (stage 1b P1): «1» and «500 $» as two messages are the
  // «1 500 $» the customer read — kept in the order the tool offered them, each once.
  const said = new Set(readingsOfReply(c).flatMap((r) => statedCalcMarks(r, offered)));
  const stated = offered.filter((m) => said.has(m));
  memory.calcPrices = stated;
  return new Set(offered.map((m) => m.requestId)).size > 1 && stated.length > 0 ? CALC_PRICE_MANY : null;
}

/** The card's line on a redraft his answer could not make a reply of (a forcing rule asked him again). */
export const ANSWER_STILL_HIS =
  '✍️ Javob olindi, lekin bu savolni AI o‘zi yozmaydi (temir yo‘l narxi yoki avia manzili) — «✏️ O‘zgartirish» bilan mijozga yozing.';

/** The question he answered is itself one a rule keeps for his own ✏️ words: the flight's address, or rail's price. */
const keptForHim = (question: string | null): boolean => question !== null && (asksAviaAddress(question) || mentionsRail([question]));

/**
 * A run the OWNER's side starts — a VED hand-back's question for the customer
 * (fit-5), or the reply his ✍️ answer makes (`answer`, spec SPEC-P1-v2 §2.2).
 * Keyed by its own source (`agent_runs_source_unique`), so the same hand-back
 * — or the same answer — drafts once; the token cap holds, the inbound draft
 * cap does not (money-11: his own work must not compete with the customers'
 * day).
 *
 * His answer's redraft is the one owner-triggered draft that carries an «o'zi
 * yuborish» plan (§2.2): judged by the same gate, plus `owner_figure`,
 * `owner_personal` and `answer_stale` — a figure-free answer may go by itself,
 * one with his figure always comes back to him. It supersedes the question
 * draft only when written (`createDraft`'s `answers`), never before.
 */
export async function runOwnerTriggered(
  input: {
    trigger: OwnerTrigger;
    managerUserId: string;
    peerId: bigint;
    sourceKey: string;
    instruction: string;
    answer?: OwnerAnswerInput | null;
    /**
     * His confirmed lesson rewriting a reply still waiting for his ✅ («📝 Tuzatish», spec §3.4): the draft the
     * rewrite supersedes — inside its own transaction, and only while that draft still carries this lesson's mark.
     * The lesson is the INSTRUCTION, never a source, and the rewrite carries NO «o'zi yuborish» plan: a reply he has
     * just judged wrong comes back as an ordinary card.
     */
    lesson?: { draftId: string; lessonId: string; by?: string } | null;
    /**
     * The VED answered a job this chat submitted (SPEC-P2-v2 §2.3, calc-loop `handleCalcAnswer`): the draft is marked
     * `policy.calcAnswer` (K2's week-long clock, K1's forgiven head) and carries an «o'zi yuborish» plan — the price
     * goes by itself only once he ticked «VED narxi» and every fact passes. A run that made no ok `calc_price` call
     * leaves a note on the card, which refuses the machine's press.
     */
    calcAnswer?: { requestId: string; corrects?: string } | null;
    /**
     * The VED answer's own run (`trigger: 'calc_answer'`): the chain it prices, its anchor and the answer's moment. The
     * draft then takes over only what `calcAnswerOverLive` allows (drafts `NewDraft.calcChain`, fix passes 4-5) — this
     * chain's own earlier price card, or the machine's ordinary reply drafted before the answer. Absent on a rewrite of
     * such a card (his ✍️ answer, his 📝 lesson), which replaces its own card by id.
     */
    calcChain?: CalcChainOver | null;
    /**
     * The reply relays his answer to the AI's question, or rewrites such a relay (stage 1b P2, `policy.caseRelay`): the
     * case and whether its holding line went. Kept on the draft — the clock keeps the week only with `week` (anchor-clock
     * `anchorMaxAgeMsFor`), and the live head forgives the asking turn's own sends (K1). The relay's own run carries it
     * with `caseAnswer`; a rewrite of the relay's card (his ✍️ answer, his 📝 lesson) carries it alone, from the card.
     */
    caseRelay?: CaseRelayMark | null;
    /**
     * His answer to the AI's question (stage 1b P2, case-answer-job `handleCaseAnswer`): the case, the bot message his
     * answer was (the relay's pin — `agent_cases.answer_message_id`), the line the AI asked about, how far the asking run
     * had read its burst, and his words. Like his ✍️ answer it carries an «o'zi yuborish» plan — a figure-free answer may
     * go by itself, one with a figure comes back as a card — and the draft is written only while the case still waits
     * for this very answer (drafts `NewDraft.relayCase`).
     */
    caseAnswer?: {
      caseId: string;
      answerMessageId: bigint;
      questionAnchor: bigint;
      burstSeenAt: Date | null;
      text: string;
      /** Who answered (`agent_cases.answered_by`) — as `OwnerAnswerInput.by`. */
      by?: string | null;
      /** …and what he was asked — as `OwnerAnswerInput.question`. */
      question: string | null;
      /** The case's topic (stage 3a) — a card number under `card_number` travels as typed. Absent = 1b's case. */
      topic?: AgentTopic | null;
      /** Asked by its route, not one of the pair (routes `answeredByColleague`): the reply carries `ColleagueMark`. */
      colleague?: boolean;
    } | null;
  },
  deps: RunDeps = {},
): Promise<RunResult> {
  const now = deps.now ?? (() => new Date());
  if (!(await agentTablesReady())) return { outcome: 'skipped', reason: 'not_ready' };
  const config = await readAgentConfig();
  if (!agentRunning(config) || config.ownerUserId !== input.managerUserId) return { outcome: 'skipped', reason: 'agent_off' };
  const callModel = deps.callModel ?? (aiConfigured() ? realCallModel : null);
  const verbatim = Boolean(input.caseAnswer?.topic && goesVerbatim(input.caseAnswer.topic, input.caseAnswer.text));
  if (!callModel && !verbatim) return { outcome: 'skipped', reason: 'ai_not_configured' };
  const ctx = await loadContext(input.managerUserId, input.peerId, null);
  const t = now();
  // ONE clock (SPEC-P2-v2 K2): a VED answer's run may answer a line up to a week old, every other run 24 hours —
  // asked here AND by the eligibility rule below, with the same number, or the rule refused what this let through
  // and took the source key with it. A REWRITE of a VED answer's card (his ✍️ answer, his 📝 lesson — `calcAnswer`
  // carried from the card it replaces, fix pass 4) keeps that card's week: the card it rewrites was drafted on it. So
  // does a relay of his answer to the AI's question — and a rewrite of one — whose holding line went (stage 1b P2).
  const maxAgeMs = ownerRunMaxAgeMs(input);
  if (!ctx.anchor || t.getTime() - ctx.anchor.sentAt.getTime() > maxAgeMs) {
    return { outcome: 'skipped', reason: 'no_fresh_inbound' };
  }
  // The same chat rules an inbound run asks (review leak-nit): a chat he took
  // with 🙋, a colleague's phone, a muted chat, a paused account get no
  // hand-back draft either. Minus the clauses about the ANCHOR — this run was
  // started by the VED, not by the customer's newest message, so «is it still
  // the newest», «an auto-reply», «an echo of ours», «a loop» do not apply.
  const elig = eligibleForRun({
    ...(await eligibilityFacts(ctx, config, t, 'none')),
    anchorMaxAgeMs: maxAgeMs,
    anchorIsNewest: true,
    anchorAutoSent: false,
    lastOutAt: null,
    loop: false,
  });
  if (!elig.ok) {
    // A refusal that passes by itself (a tg-listen rebuild) is recorded
    // WITHOUT the source key: the key is what makes one hand-back one draft,
    // and taking it here would make a deploy-minute refusal final (review
    // A9). The caller tries once more; every other refusal takes the key.
    await db
      .insert(agentRuns)
      .values({
        managerUserId: input.managerUserId,
        peerId: input.peerId,
        trigger: input.trigger,
        anchorTgMessageId: ctx.anchor.tgMessageId,
        sourceKey: passesByItself(elig.reason) ? null : input.sourceKey,
        outcome: 'refused',
        error: elig.reason,
      })
      .onConflictDoNothing();
    return { outcome: 'refused', reason: elig.reason };
  }
  const dayStart = tashkentDayStart(tashkentDay(t)).toISOString();
  const reserved = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${CAP_LOCK}))`);
    const today = await dayRunCounts(dayStart, null, tx);
    if (!(today.tokens < config.dailyTokenCap)) return 'capped';
    const rows = await tx
      .insert(agentRuns)
      .values({
        managerUserId: input.managerUserId,
        peerId: input.peerId,
        trigger: input.trigger,
        anchorTgMessageId: ctx.anchor!.tgMessageId,
        sourceKey: input.sourceKey,
        // No model is called for a card number: the row says so, and bills nothing.
        model: verbatim ? null : STAFF_MODEL,
      })
      .onConflictDoNothing()
      .returning({ id: agentRuns.id });
    return rows[0]?.id ?? 'duplicate';
  });
  if (reserved === 'capped') return { outcome: 'capped', reason: 'daily_token_cap' };
  if (reserved === 'duplicate') return { outcome: 'stood_down', reason: 'duplicate' };
  const runId = reserved;
  const started = Date.now();
  let settle: RunSettle = { outcome: 'error', error: 'unknown' };
  try {
    const facts = await generalFacts();
    // Read AFTER the lesson was confirmed: the rewrite's own head already carries it (§3.3, §3.4).
    const taught = await promptLessons();
    const canary = `gsr-${randomBytes(4).toString('hex')}`;
    const act = { priceArmed: await priceActArmed() };
    const knows = await knownNow({ config, facts, lessons: taught.lessons, priceArmed: act.priceArmed });
    const loop = verbatim || !callModel ? verbatimLoop(ctx, input.caseAnswer!.text, knows.turnParts) : await runLoop({
      ctx,
      config,
      facts,
      day: tashkentDay(t),
      canary,
      callModel,
      now,
      instruction: input.instruction,
      priceArmed: act.priceArmed,
      calcArmed: await calcActArmed(),
      calcPricing: await calcPricingFor(ctx),
      calcRequestId: input.calcAnswer?.requestId ?? null,
      lessons: taught.lessons,
      persona: knows.persona,
      aviaDays: knows.aviaDays,
      turnParts: knows.turnParts,
      // An owner-started run asks nobody (stage 1b P2): it carries an answer, a lesson or a VED price of a person's —
      // its tools, its schema and its head are today's.
      ask: null,
      openCode: false,
      waiting: null,
      ready: verbatim ? null : knows.ready,
    });
    settle = {
      inputTokens: loop.usage.inputTokens,
      outputTokens: loop.usage.outputTokens,
      cacheReadTokens: loop.usage.cacheReadTokens,
      cacheWriteTokens: loop.usage.cacheWriteTokens,
      toolCalls: loop.tools.map((x) => ({ name: x.name, ok: x.ok, text: x.text, estimate: x.estimate, ...(x.digest ? { digest: x.digest } : {}) })),
    };
    await settleToolCalls(runId, settle);
    const readyTurn = await readyTurnOf(loop, ctx);
    // The step this run named goes on the chat's record (stage 1b P2) — its goal and claims are the inbound runs'.
    await rememberRun(ctx, loop.compose, runId, t);
    // «Botmisiz?» answered by code on this path too (his 1 b) — before the empty-reply test and the policy — and the
    // turn put together the same way (stage 1b P1). The flight's address, still not given, is marked on every reply as on
    // an inbound one, and holds none that CARRIES a person's answer or the VED's price (or a rewrite of one): it is what
    // the customer is waiting for, and the question lives on in the chat.
    const carries = Boolean(input.answer || input.caseAnswer || input.caseRelay || input.calcAnswer);
    // …and neither does the avia rule hold HIS answer to another question (third check, R3): it reads the whole chat — a
    // flight's, where the customer has asked for the address — and turned an answer about payment into a question for
    // the address that he had not been asked. The guard after the policy still stops a reply that states one, and the
    // rule itself a reply in which the model sends the cargo anywhere his words did not (`addsHandOver`).
    const railed = withRailRule(loop.compose, ctx);
    const answeredQuestion = input.answer?.question ?? input.caseAnswer?.question ?? null;
    const hisAnswer = Boolean(input.answer || input.caseAnswer || input.caseRelay);
    const hisWords = [answeredQuestion, input.answer?.text, input.caseAnswer?.text].filter(Boolean).join('\n');
    const asHeSaid = hisAnswer && !keptForHim(answeredQuestion) && !addsHandOver(railed, hisWords);
    const ruled = asHeSaid ? railed : withAviaRule(railed, loop, ctx, act);
    // A card number is no reply of the machine's: no rule rewrites it, adds a line to it or puts a question beside it.
    const drafted = verbatim
      ? loop.compose
      : withTurn(withStandingAvia(withBotAnswer(ruled, ctx), ctx, { carries }), await turnRoomFor(loop));
    if (!drafted.replyNeeded && !drafted.needsOwner) {
      settle = { ...settle, outcome: 'no_reply', error: null };
      return { outcome: 'no_reply' };
    }
    const answer = input.answer ?? null;
    // His answer to the AI's question (stage 1b P2) is a source exactly as his ✍️ answer is (§2.2): the reply is made of
    // his words, and every figure in it must stand on them.
    const caseAnswer = input.caseAnswer ?? null;
    const memory = memoryFor(ctx, loop, facts, canary, answer?.text ?? caseAnswer?.text ?? null);
    const policy = verbatim
      ? await ownerPolicyFor(joinParts(partsOfReply(drafted)), memory.ownCodes ?? [], { managerUserId: ctx.managerUserId, peerId: ctx.peerId, strip: stripFor(ctx) })
      : await policyFor({ managerUserId: ctx.managerUserId, peerId: ctx.peerId, parts: partsOfReply(drafted), memory, strip: stripFor(ctx) });
    const noteCodes: NoteCode[] = [];
    const c = verbatim ? drafted : withAviaGuard(drafted, policy, loop, ctx);
    const { actions, notes } = validateActions(c, ctx, loop.outcomes, t, noteCodes);
    const many = settleCalcPrices(memory, c);
    if (many) {
      notes.push(many);
      noteCodes.push('calc_price_many');
    }
    const rail = verbatim ? null : railNote(ctx, c);
    if (rail) {
      notes.push(rail);
      noteCodes.push('rail');
    }
    // A forcing rule turned his answer's redraft back into a question (§2.2): said on the card, never a loop. The same
    // for his answer to the AI's question (stage 1b P2): the rail's price and the flight's address stay his ✏️. Only of
    // the question he ANSWERED (third check, R3): a rule that held the reply for another one has its own words on the card.
    if ((answer || caseAnswer) && c.forcedQuestion && keptForHim(answeredQuestion)) {
      notes.push(ANSWER_STILL_HIS);
      noteCodes.push('answer_still_his');
    }
    const calcAnswer = input.calcAnswer ?? null;
    // The VED's answer, and the reply STATES no price the tool made (§2.3; fix pass 1, finding 3): no call, a refused
    // one, or a figure the words never said — his 💵, never the machine's press.
    if (calcAnswer && (memory.calcPrices ?? []).length === 0) {
      notes.push(CALC_PRICE_UNSAID);
      noteCodes.push('calc_price_unsaid');
    }
    if (calcAnswer?.corrects) {
      notes.push(PRICE_CORRECTION_NOTE);
      noteCodes.push('price_correction');
    }
    // What the gate reads of his words (spec §2.2) — ONE builder for both of his answers.
    const markOf = async (text: string, question: Omit<AnswerMark, 'figures' | 'personal'>): Promise<AnswerMark> => ({
      ...question,
      // Asked of his words (his Q2 a ⭐) — a figure of his that the customer or a tool also carries is theirs
      // in the ledger, and the reply made of it must still come back to him.
      figures: answerHoldsFigure(text),
      personal: await ownerPersonalOf({
        text,
        ownCodes: ctx.identity.codes.map((x) => x.clientCode),
        ownNames: [
          ...(await knownNamesFor({ managerUserId: ctx.managerUserId, peerId: ctx.peerId, clientId: ctx.identity.clientId, leadId: ctx.identity.leadId })),
          ...(ctx.identity.customerName ? [ctx.identity.customerName] : []),
        ],
        cargoAllowed: ctx.identity.cargoAllowed,
      }),
    });
    const fromAnswer = answer
      ? await markOf(answer.text, {
          questionDraftId: answer.questionDraftId,
          ...(answer.by ? { by: answer.by } : {}),
          questionAnchor: String(answer.questionAnchor),
          // The question's OWN edit stamp, never this redraft's: the redraft anchors on the line as it is NOW, so an
          // edit made while he answered is its own stamp and no later check of the redraft could see it.
          questionAnchorEditedAt: answer.questionAnchorEditedAt?.toISOString() ?? null,
          // …and when the question was drafted: the burst it was asked about is every line since our last message,
          // and an edit or a delete of ANY of them after this moment is a wording he never saw (fix pass 3).
          questionDraftedAt: answer.questionDraftedAt?.toISOString() ?? null,
        })
      : caseAnswer
        ? await markOf(caseAnswer.text, {
            // A case is no draft: '' names none, and `caseId` names the AI's question (stage 1b P2).
            questionDraftId: '',
            caseId: caseAnswer.caseId,
            ...(caseAnswer.by ? { by: caseAnswer.by } : {}),
            questionAnchor: String(caseAnswer.questionAnchor),
            // Both stamps are the ASKING run's: how far it had read its burst (`agent_cases.burst_seen_at`) — the anchor
            // as it was then, and the burst as it was then. A change of either after it is a wording he never answered.
            questionAnchorEditedAt: caseAnswer.burstSeenAt?.toISOString() ?? null,
            questionDraftedAt: caseAnswer.burstSeenAt?.toISOString() ?? null,
            ...(caseAnswer.colleague
              ? {
                  colleague: {
                    topic: caseAnswer.topic ?? 'supervisor',
                    theirs: speaksOfTheirs(caseAnswer.topic ?? 'supervisor', caseAnswer.question ?? '', caseAnswer.text),
                    forPair: answerForPair(caseAnswer.text),
                  },
                }
              : {}),
          })
        : null;
    const lesson = input.lesson ?? null;
    if (readyTurn) policy.warnings.push(...readyTurn.hits);
    const draftInput = {
      runId,
      ctx,
      compose: c,
      policy,
      memory,
      actions,
      notes,
      noteCodes,
      kind: input.trigger === 'hand_back' ? ('hand_back' as const) : ('reply' as const),
      fromAnswer,
      fromLesson: lesson,
      lessonSet: taught.mark,
      version: verbatim ? null : knows.version,
      calcAnswer,
      calcCardLine: calcCardLineOf(loop.outcomes),
      caseRelay: input.caseRelay ?? null,
      verbatim,
      ...(readyTurn ? { blocks: readyTurn.placed(partsOfReply(c).map((p) => p.body)) } : {}),
      cardSince: answer?.questionAnchor ?? caseAnswer?.questionAnchor ?? null,
    };
    // His answer's redraft carries a plan (§2.2), and the VED answer's price (SPEC-P2-v2 §2.3), and his answer to the
    // AI's question (stage 1b P2) — judged on the very row about to be written, as the inbound run's. A lesson's
    // rewrite carries none (§3.4), and neither does a hand-back's question.
    // A lesson's rewrite never carries one, even of a VED answer's card (fix pass 4): he has just judged it wrong.
    const autoPlan =
      // …and never a card number's (judged L8): the pair's ✅, every time.
      !lesson && !verbatim && (answer || calcAnswer || caseAnswer) ? await autoPlanFor({ draft: autoShapeOf(draftFromRun(draftInput)), tools: loop.tools, now: now() }) : null;
    if (autoPlan?.cardNotes?.length) {
      notes.push(...autoPlan.cardNotes);
      noteCodes.push(...(autoPlan.cardNoteCodes ?? []));
    }
    const written = await writeReply(
      {
        ...draftInput,
        autoPlan,
        // Decided by the person whose answer, or lesson, it was — on the AI's own number one of the two, never the number.
        answers: answer ? { draftId: answer.questionDraftId, messageId: answer.messageId, decidedBy: answer.by ?? input.managerUserId } : null,
        redrafts: lesson ? { draftId: lesson.draftId, lessonId: lesson.lessonId, decidedBy: lesson.by ?? input.managerUserId } : null,
        calcChain: input.calcChain ?? null,
        relayCase: caseAnswer ? { caseId: caseAnswer.caseId, answerMessageId: caseAnswer.answerMessageId } : null,
      },
      loop.tools,
      now,
    );
    if (written.kind === 'written') await noteRoadAsked(ctx, written.draftId, draftInput.blocks, now());
    if (written.kind === 'written' && c.aviaWaits) await remindAviaWaits(ctx, { question: c.aviaWaits.question, since: new Date(c.aviaWaits.since) }, now());
    const stood = written.kind === 'written' ? null : written.kind;
    // A VED answer's price held behind another live reply gives its source key back (fix pass 5): the price is re-queued
    // until that reply is decided, under the same key — still one draft per standing anchor. The bill stays on the row.
    // His answer to the AI's question held behind a reply of his, or one he is editing, gives it back too (stage 1b
    // P2, case-answer-job): it is tried once more, and the case's own pin keeps it one relay per answer.
    const giveBack = stood === 'other_live' || (caseAnswer !== null && stood === 'editing');
    settle = { ...settle, outcome: stood ? 'stood_down' : 'draft', error: stood, ...(giveBack ? { sourceKey: null } : {}) };
    return stood !== null ? { outcome: 'stood_down', reason: stood } : { outcome: 'draft', draftId: written.draftId, blocked: !policy.ok };
  } catch (err) {
    logger.error({ err, runId }, '[agent] owner-triggered run failed');
    settle = { ...settle, outcome: 'error', error: err instanceof Error ? err.message.slice(0, 300) : 'error' };
    return { outcome: 'error', reason: String(settle.error) };
  } finally {
    await db
      .update(agentRuns)
      .set({ ...settle, durationMs: Date.now() - started })
      .where(eq(agentRuns.id, runId))
      .catch((err: unknown) => logger.error({ err, runId }, '[agent] run not settled'));
  }
}
