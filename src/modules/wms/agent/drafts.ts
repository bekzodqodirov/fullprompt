import type { PlacedBlock } from './blocks';
import { insertTurnBlocks } from './turn-blocks';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type Tx } from '../../platform/db/client';
import { agentDrafts, agentOutbox, calcOffers, calcRequests, notifications } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { offerStandsSql, releasedOfferWhere } from '../calc/workspace';
import { autoPayload } from './auto-card';
import { countdownMayRide, countingDownSql, recordAutoVerdictInTx, settleSupersededAuto, type AutoPlan } from './auto-send';
import { cardAsks, cardDrawsSend, cardExtra, cardTeaches, digestBody, joinedBody } from './card';
import { deedsOf, renderDraftCardFull, type DraftRow } from './card-io';
import { LOST_WORDS_NOTE, personNames, soleReader } from './card-reader';
import { lockCaseForRelay, lockCases, markCaseRelayed, pointCaseHolding, pointCaseRelay } from './cases';
import { agentReadyTextsReady, agentAutoReady, agentRunning, readAgentConfig } from './config';
import { bindMoved, chatIdentity, identityLabel, type AgentContext, type ChatReading } from './context';
import { cardSightFor, mayApprove, recipientsOf, seatSpeakers, type CardSight } from './speakers';
import { estimatesStand } from './estimate-check';
import { quotedBy } from './after-sent';
import { handRanOut, placedWords } from './hand';
import { digestTells, editHidesPrice, notifySeatCard, priceWordsFor } from './seat-cards';
import { draftsOf, OUTBOX_WAITING, partKindSql, withdrawWaitingLoneLines } from './outbox-parts';
import { currencyBesideQuantity } from './digits';
import { carriesMoney } from './kb';
import { extractNumbers } from './numbers';
import type { PolicyMemory } from './policy-input';
import type { PolicyResult } from './policy';
import { clipName } from './prompt';
import { readingCardLine, unheard } from './read-file';
import { insertReadback } from './read-store';
import { readReasonWords } from './read-reasons';
import type { ReadSheet } from './read-sheet';
import { aviaPartOf } from './record-text';
import { partsOfReply, partsToStore } from './turn';
import type { LessonSetMark } from './lesson-rules';
import type { AnswerMark, CardMemory, ComposedAction, DraftPolicyJson, NoteCode, SystemReplyReason } from './types';
import { caseRelayMarkOf, type CaseRelayMark } from './anchor-clock';

export type { CardMemory, ComposedAction, DraftPolicyJson } from './types';
import type { ComposeReply } from './run';

/**
 * The drafts and their cards (spec §17.7).
 *
 * ONE live draft per chat (0138's partial UNIQUE): a newer customer message
 * SUPERSEDES the pending one and its card is re-pointed at the new draft and
 * edited in place, so his chat with the bot holds one card per customer, not
 * a scroll of stale ones (fit-9). An 'editing' draft is never superseded —
 * he is typing an answer to it — while its half hour runs (hand.ts); a ✏️ or
 * ✍️ whose time is over is a waiting card again, whatever the minute sweep has
 * come to yet. One exception: a reply that counts down to
 * «o'zi yuborish» never rides a copy that rang more than one hold ago, or one
 * the drain sent silently in the night (an edit rings nothing) — it gets a card
 * of its own, and the old copy is closed (auto-send `countdownMayRide`).
 */

export function customerLabel(ctx: AgentContext): string {
  return identityLabel(ctx.identity);
}

/** What became of a line's files (stage 2a), under it on the card: what the AI read, or why it did not. */
export function readingLines(ctx: Pick<AgentContext, 'readings'>, messageRef: string): string[] {
  const STATE = { unconfirmed: 'mijoz hali tasdiqlamagan', confirmed: 'mijoz tasdiqladi', corrected: 'mijoz «noto‘g‘ri» dedi' } as const;
  return (ctx.readings ?? [])
    .filter((r) => r.messageRef === messageRef)
    .map((r) => {
      const name = clipName(r.fileName);
      if (r.status === 'done' && r.result) return `📎 ${name} · 📝 AI o‘qigani: ${readingCardLine(r.result)} (${STATE[r.state]})`;
      if (r.status === 'queued' || r.status === 'reading') return `📎 ${name} · ⏳ o‘qilyapti`;
      return `📎 ${name} · ⚠️ o‘qilmadi: ${readReasonWords(r.reason)}`;
    });
}

/**
 * What the card keeps of the chat it answers. `since`: the customer's line a person was asked about — his answer may be
 * written hours later, over a burst holding only the newest word («rahmat»), so the card he is asked to approve shows
 * the chat from that line on: the question, and everything the customer has written after it (last look, F3).
 */
function cardMemory(ctx: AgentContext, since: bigint | null = null): CardMemory {
  const from = since === null ? [] : ctx.history.filter((m) => m.direction === 'in' && m.tgMessageId >= since);
  const lines = from.length > 0 ? from : ctx.burst;
  const when = (d: Date) => {
    const t = new Date(d.getTime() + 5 * 3_600_000);
    return `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
  };
  return {
    customerLabel: customerLabel(ctx),
    lastOut: ctx.lastOut?.body ?? null,
    customerLines: lines.flatMap((m) => [
      `${when(m.sentAt)} ${m.body || (m.media ? `[${m.media}]` : '—')}`,
      ...readingLines(ctx, m.ref),
    ]),
  };
}

/**
 * The copies of one draft's card, ONE per person — each person's NEWEST row naming the draft (stage 1b P3: a card may
 * stand in two bot chats, the supervisor's and, once escalated, the deputy's; and a draft can stand on two copies in
 * ONE chat since stage 1a — the morning re-judge rings a fresh copy, auto-send `ringCardAgain` — of which only the
 * newest is re-pointed, `refreshAgentCard` closing the older after the commit). Keyed by the lower-cased user id, the
 * form `recipientsOf` answers in.
 */
async function cardRowsFor(tx: Tx, draftId: string) {
  const rows = await tx
    .selectDistinctOn([notifications.userId], {
      id: notifications.id,
      userId: notifications.userId,
      payload: notifications.payload,
      status: notifications.status,
      sentAt: notifications.sentAt,
    })
    .from(notifications)
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`))
    .orderBy(notifications.userId, sql`${notifications.createdAt} DESC`);
  return new Map(rows.map((r) => [r.userId.toLowerCase(), r]));
}

export type WriteDraftResult =
  | { kind: 'written'; draftId: string; retargeted: boolean }
  | { kind: 'editing'; draftId: string }
  /**
   * The draft this one was to replace is no longer waiting for it — the question his ✍️ answer was for (`answers`),
   * or the reply his lesson was rewriting (`redrafts`) — or the AI's question his answer was for (`relayCase`) is no
   * longer answered by THIS answer (🙋, a newer answer of his, the week's end; `draftId` is then the case's id):
   * nothing was written.
   */
  | { kind: 'question_gone'; draftId: string }
  /**
   * The VED answer's run (`calcChain`) found ANOTHER reply live in the chat that it may not take over (fix pass 4;
   * `calcAnswerOverLive` 'held'): nothing written over it. The caller re-queues the price for when that reply is
   * decided (fix pass 5) and tells him once, with the 💵 door. His answer to the AI's question (`relayCase`) meets
   * the same when the live reply is his own work or carries a price (`relayHeldBy`).
   */
  | { kind: 'other_live'; draftId: string }
  /** …or a live reply that already states this very anchor's price (fix pass 5): nothing written, nothing to say. */
  | { kind: 'already_priced'; draftId: string };

/**
 * Every kind a draft may be WRITTEN with (`agent_drafts.kind`) — the code's closed list for that column. 0159 admits
 * three more a later stage was promised — `followup` and `greeting` (stage 8), `reminder` (no writer planned) —
 * RESERVED until their stage: `tests/unit/agent-engine-reserved.test.ts` holds this list against the migration's.
 */
export const DRAFT_KINDS = ['reply', 'price', 'hand_back'] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

/** Everything a new draft row carries — the machine's reply, a price, a hand-back question. */
export interface NewDraft {
  runId: string | null;
  /** The ready texts this reply carries (stage 3b, turn-blocks.ts) — written beside the row. */
  blocks?: PlacedBlock[];
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
  identityStrength: string | null;
  anchorTgMessageId: bigint;
  anchorEditedAt: Date | null;
  kind: DraftKind;
  body: string;
  glossUz: string | null;
  language: string | null;
  category: string | null;
  confidence: number | null;
  nextStep: string | null;
  policy: DraftPolicyJson;
  blocked: boolean;
  needsOwner: boolean;
  ownerQuestion: string | null;
  actions: ComposedAction[];
  citedMessageIds: string[];
  offerId: string | null;
  /**
   * «O'zi yuborish»'s plan (§18.3) — the INBOUND run's only (run `handleInbound`):
   * its verdict row is written beside the draft in this same transaction, before
   * the card is rendered, so the first card already carries the timer. Absent or
   * null: no row (an owner-triggered draft, 0145 not landed, a plan that failed).
   */
  autoPlan?: AutoPlan | null;
  /**
   * His ✍️ answer's redraft (spec SPEC-P1-v2 §2.2): the question draft it answers, and the bot message his answer
   * was. Inside this transaction THAT draft — and only while it still waits for this very answer (`editing`, its
   * `ownerAnswer` this message) — is superseded as decided by him (`decided_by`, `decided_at`, `stale:
   * 'owner_answered'`), though it is `editing`; anything else and nothing is written (`question_gone`). The redraft
   * gets a card of its own, a push: never a silent edit of the question far up the chat.
   */
  answers?: { draftId: string; messageId: number; decidedBy: string } | null;
  /**
   * His lesson's rewrite («📝 Tuzatish» on a card still waiting, spec §3.4): the reply it replaces. Inside this
   * transaction THAT draft — and only while it is still the machine's words waiting for his ✅ and still carries
   * this very lesson's mark (`policy.lessonRedraft`) — is superseded as decided by him (`decided_by`, `decided_at`,
   * `stale: 'owner_lesson'`); anything else (his ✅, ✏️, ❌ or 🙋, a newer customer line, a newer lesson) and nothing
   * is written (`question_gone`). The rewrite gets a card of its own, a push, and the old card is closed in words.
   */
  redrafts?: { draftId: string; lessonId: string; decidedBy: string } | null;
  /**
   * The VED answer's run (SPEC-P2-v2 §2.3; fix passes 4-5): the chain it prices, the anchor and the moment the VED
   * answered. Nothing the customer wrote started this run, so the chat's live reply is asked `calcAnswerOverLive`
   * under the chat's lock (a reply drafted while the model worked is seen too): the chain's own earlier price card, or
   * the machine's ordinary reply drafted BEFORE the answer, is replaced with words of its own (`stale: 'calc_answer'`)
   * — never «Mijoz yana yozdi», which nobody wrote; a reply already stating this anchor's price, and nothing is
   * written (`already_priced`); anything else, and nothing is written (`other_live`) — the caller re-queues.
   */
  calcChain?: CalcChainOver | null;
  /**
   * Why the live reply this one supersedes stopped standing, when the CUSTOMER did not write again (fix pass 4): his
   * 💵 (`owner_price`, calc-loop `priceDraftFromText`) — its card then says he priced it, never «Mijoz yana yozdi».
   */
  supersedeStale?: 'owner_price' | null;
  /**
   * The cases whose holding line rides THIS draft as its last part (stage 1b P2, holding.ts) — the question this run
   * opened, and an older open one whose line went down with a reply that never went (`superseded`): one sentence tells
   * the customer of all of them. Pointed at it inside this transaction (`agent_cases.holding_draft_id`), so a case and
   * the turn that tells the customer of it are one fact — and only where the case is still open and its line has not
   * gone already (`pointCaseHolding`). Pointed only when this draft is WRITTEN: a turn createDraft refuses carries no
   * line, and the live draft keeps the one it has.
   */
  holdingCaseIds?: readonly string[];
  /**
   * His answer to the AI's question (stage 1b P2, case-answer-job): the case it answers and the bot message his
   * answer was (`agent_cases.answer_message_id` — the answer's token). Inside this transaction THAT case — and only
   * while it is still `answered` by THIS answer, on this chat — is locked after the chat's live draft (takeChatInTx's
   * order: drafts → cases) and marked `relayed` with the new draft (`markCaseRelayed`); anything else (🙋, a newer
   * answer of his, the week's end) and nothing is written (`question_gone`). The chat's live reply is taken over only
   * while it is plainly the machine's words with no price in them (`relayHeldBy`), with words of its own (`stale:
   * 'case_answer'`) — never «Mijoz yana yozdi», which nobody wrote; his own work and a price stand and nothing is
   * written (`other_live`, `editing`): the caller asks again later. The reply gets a card of its own, a push.
   */
  relayCase?: { caseId: string; answerMessageId: bigint } | null;
  /** The «O‘qiganim» block this turn carries (stage 2a): its sheet, written beside the draft — one fact with it. */
  readback?: { sheet: ReadSheet; md5: string } | null;
}

/** The run's key for one standing anchor of a chain (§2.3): a later seal is its own key, a redelivery is the same. */
export function calcAnswerSourceKey(mark: { requestId: string; anchor: 'seal' | 'answer'; anchorId: string }): string {
  return `calc:${mark.requestId}:${mark.anchor === 'seal' ? mark.anchorId : 'answer'}`;
}

/** What the VED answer's run prices, as `calcAnswerOverLive` and the draft's own transaction ask it (fix pass 5). */
export interface CalcChainOver {
  /** Every request of the chain. */
  members: readonly string[];
  /** The standing anchor's key (`calcAnswerSourceKey`, the job's own): a reply that states it already prices it. */
  anchorKey: string | null;
  /** When the VED answered or sealed (the request's `completed_at`); null = unknown — no ordinary reply is taken over. */
  answeredAt: Date | null;
}

/** The live reply as `calcAnswerOverLive` reads it — the columns the draft's transaction selects. */
export interface LiveReplyShape {
  kind: string | null;
  policy: unknown;
  finalBody?: string | null;
  actions?: unknown;
  needsOwner?: boolean | null;
  offerId?: string | null;
  createdAt?: Date | null;
  /** What the address card's rule and the price's read beside them (`addressCard`, `carriesPrice`). */
  status?: string | null;
  proposedBody?: string | null;
  ownerQuestion?: string | null;
}

/**
 * The marks a run that ASKED for something of his leaves on the draft — his answer, his lesson, a question to him, his
 * answer to the AI's question (`caseRelay`, stage 1b P2: a VED price never takes the place of the reply that carries
 * it — the price waits for it to be decided).
 */
const HIS_MARKS = ['answering', 'ownerAnswer', 'fromAnswer', 'lessonRedraft', 'fromLesson', 'forcedQuestion', 'caseRelay'] as const;

/**
 * What the VED answer's run may do with the chat's live reply (SPEC-P2-v2 §2.3; check send-0 — fix pass 4 held every
 * other reply, and the price was then never written at all once that reply was decided). Pure; asked before the model
 * is paid AND inside the draft's transaction under the chat's lock:
 *
 *   already_priced — it already states THIS anchor's price (`memory.calcPrices`, an inbound run's `calc_price`):
 *                    nothing to write, and nothing to tell him — never «💵 bering» over a price already on its way;
 *   own_card       — the machine's own earlier price card of the same chain (`policy.calcAnswer`): replaced;
 *   takes_over     — the machine's ORDINARY reply drafted before the VED answered («javob kelishi bilan aytaman»):
 *                    the run reads the same burst and answers it with the price, so it takes that reply's place. Only
 *                    while it is plainly the machine's words: no ✏️ text, no act, no question to him, no offer, no
 *                    truck figure, no other job's price, no mark of his answer or his lesson;
 *   held           — anything else (his 💵, a hand-back, another job's price, a reply drafted after the answer — its run
 *                    was offered `calc_price` and answered otherwise): the caller waits for it to be decided.
 */
export function calcAnswerOverLive(live: LiveReplyShape, over: CalcChainOver): 'already_priced' | 'own_card' | 'takes_over' | 'held' {
  const policy = live.policy !== null && typeof live.policy === 'object' ? (live.policy as Record<string, unknown>) : {};
  const memory = policy.memory !== null && typeof policy.memory === 'object' ? (policy.memory as Record<string, unknown>) : {};
  const marks = (Array.isArray(memory.calcPrices) ? memory.calcPrices : []).filter(
    (m): m is { requestId: string; anchor: 'seal' | 'answer'; anchorId: string } =>
      m !== null && typeof m === 'object' && typeof (m as { requestId?: unknown }).requestId === 'string',
  );
  if (over.anchorKey !== null && marks.some((m) => calcAnswerSourceKey(m) === over.anchorKey)) return 'already_priced';
  if (live.kind !== 'reply' || (live.finalBody ?? null) !== null) return 'held';
  const own = policy.calcAnswer !== null && typeof policy.calcAnswer === 'object' ? (policy.calcAnswer as { requestId?: unknown }).requestId : undefined;
  if (typeof own === 'string') return over.members.includes(own) ? 'own_card' : 'held';
  if (over.answeredAt === null || !live.createdAt || !(live.createdAt.getTime() < over.answeredAt.getTime())) return 'held';
  if ((Array.isArray(live.actions) && live.actions.length > 0) || live.needsOwner === true || (live.offerId ?? null) !== null) return 'held';
  if (HIS_MARKS.some((k) => policy[k] !== undefined && policy[k] !== null)) return 'held';
  if (marks.some((m) => !over.members.includes(m.requestId))) return 'held';
  if (Array.isArray(memory.estimates) && memory.estimates.length > 0) return 'held';
  return 'takes_over';
}

/**
 * Whether his answer to the AI's question (stage 1b P2, `NewDraft.relayCase`) must WAIT for the chat's live reply
 * instead of taking its place. His answer is about the customer's burst, so the reply it becomes answers that burst:
 * it takes the place of the machine's own words only — the asking turn itself («so'rab beraman»), or an ordinary reply
 * drafted since (its run read no more than his answer's run reads) — and only while they carry no PRICE
 * (`carriesPrice`): what the customer asked the price of stands in words his answer knows nothing about.
 * Anything of HIS stands: a 💵 price or a hand-back (not a `reply`), his ✏️ text, a question to him (`needsOwner`), an
 * offer, his ✍️ answer waiting or written up, a rule's question to him (`forcedQuestion`), the VED's answer written up
 * (`calcAnswer`), another answer of his to an AI question (`caseRelay`). A lesson's rewrite is the machine's words and
 * is taken over: his answer is the newer word. Pure; asked inside the draft's transaction under the chat's lock.
 *
 * The card that asks him for the FLIGHT'S ADDRESS is its own case (third check, R3): his answer to another question was
 * refused behind it twice and thrown away, in every flight chat, while the address waits for hours. With nothing of value
 * on it the relay takes its place — the question lives on the chat (record `standingAviaQuestion`), marked on the relay
 * itself; with the flight's price or his own words on it, neither may be lost, and the relay comes after it
 * (`relayWaitsInChat`).
 */
export function relayHeldBy(live: LiveReplyShape): boolean {
  const address = addressCard(live);
  if (address !== null) return address === 'keep';
  const policy = live.policy !== null && typeof live.policy === 'object' ? (live.policy as Record<string, unknown>) : {};
  if (live.kind !== 'reply' || (live.finalBody ?? null) !== null) return true;
  if (live.needsOwner === true || (live.offerId ?? null) !== null) return true;
  if (carriesPrice(live)) return true;
  return RELAY_HELD_MARKS.some((k) => policy[k] !== undefined && policy[k] !== null);
}

/** The marks of his own work `relayHeldBy` waits for — HIS_MARKS without the lesson's (a lesson rewrite is replaced). */
const RELAY_HELD_MARKS = ['answering', 'ownerAnswer', 'fromAnswer', 'forcedQuestion', 'calcAnswer', 'caseRelay'] as const;

/**
 * Does the chat's live reply carry a PRICE — whoever's: the machine's own figure (a truck or avia estimate, a VED price
 * it quotes), his 💵, an offer, his ✏️ words? The customer asked for it and it stands nowhere else: the relay's run reads
 * the question he answered, not the price asked after it, so a price it replaced was gone for good (`superseded`), and
 * the relay itself then waited for a ✅ — the customer got neither.
 *
 * Two readers, both the house's own. What the draft STORED (`quotedBy`, the reader that moves a lead to «AI narx aytdi»):
 * it knows a tool's figure however the words spell it. And the words that stand — his ✏️ ones, else the machine's — by
 * the same two that file a reply under «Narx» at the gate (auto-gate `autoClassOf`). Never lesson-money's `statesMoney`:
 * that one keeps a price out of the shared prompt and takes «narxni aytishim uchun necha kub?» for one, and an ordinary
 * question to the customer would then hold his answer back. Pure.
 */
export function carriesPrice(live: LiveReplyShape): boolean {
  const own = live.finalBody ?? null;
  if (quotedBy({ kind: live.kind ?? '', offerId: live.offerId ?? null, finalBody: own, policy: live.policy }) !== null) return true;
  const words = own ?? live.proposedBody ?? '';
  return carriesMoney(words) || currencyBesideQuantity(words);
}

/**
 * A live card that asks him for the flight's address and nothing else (run `withAviaQuestion`), as the relay meets it:
 * `bare` — the machine's words with no figure in them, nobody's hand on it: the relay takes its place; `keep` — a price
 * or any other figure, an offer, his own words, his work in progress: it must reach the customer first. Null — not such
 * a card (rail's price joined to the address is asked there too, and only he can say it).
 */
function addressCard(live: LiveReplyShape): 'bare' | 'keep' | null {
  const policy = live.policy !== null && typeof live.policy === 'object' ? (live.policy as Record<string, unknown>) : {};
  const question = (live.ownerQuestion ?? '').trim();
  if (policy.forcedQuestion !== 'avia' || question === '' || aviaPartOf(question) !== question) return null;
  const his = RELAY_HELD_MARKS.some((k) => k !== 'forcedQuestion' && policy[k] !== undefined && policy[k] !== null);
  const untouched = live.kind === 'reply' && live.status === 'pending' && (live.finalBody ?? null) === null && (live.offerId ?? null) === null;
  return untouched && !his && extractNumbers(live.proposedBody ?? '').length === 0 ? 'bare' : 'keep';
}

/**
 * What his answer to another question comes after: the card that asks for the flight's address, a reply with a price, or
 * another card of the chat that waits for a person — his own earlier answer asking for its ✅, one he is rewriting, a 💵
 * price of his.
 */
export type RelayBehind = 'address' | 'price' | 'card';

/**
 * Must his answer to another question come AFTER the reply that stands in this chat — the address card that must stay
 * (`addressCard`, `keep`), one that carries a price (`carriesPrice`), or any other card `relayHeldBy` keeps? Which of
 * them, the address first: such a card waits for HIM, whatever its price would do. Asked before the model is paid for a
 * relay that could not be written (case-answer-job), and by the receipt under his answer (bot-door), which tells him
 * what goes first. On the pool: the draft's own transaction asks `relayHeldBy` under the lock.
 *
 * The third is his own hand in front of itself (last look, F1): two questions answered a minute apart, the first answer
 * written up as a card for his ✅ — the second was refused three times behind it, thrown back to him as «javob
 * yozolmadi», and he wrote it again by hand. A card he is rewriting (`editing`) is kept by every run, whatever it holds.
 *
 * It cannot last: a price goes by itself, is decided on its card or runs out with it, his own card lives a day, and the
 * job asks no longer than an answer lives. Nor can two answers of his wait for each other — only one of them is a
 * draft, the other is not written.
 *
 * And only while the agent works for this account: switched off, nothing of the chat goes — not that card, not the
 * answer — and the run says so at once. Waiting, he would hear it a day later, when the card in front ran out.
 */
export async function relayWaitsInChat(chat: { managerUserId: string; peerId: bigint }): Promise<RelayBehind | null> {
  const [live] = await db
    .select({
      status: agentDrafts.status,
      kind: agentDrafts.kind,
      policy: agentDrafts.policy,
      proposedBody: agentDrafts.proposedBody,
      finalBody: agentDrafts.finalBody,
      offerId: agentDrafts.offerId,
      needsOwner: agentDrafts.needsOwner,
      ownerQuestion: agentDrafts.ownerQuestion,
    })
    .from(agentDrafts)
    .where(
      and(
        eq(agentDrafts.managerUserId, chat.managerUserId),
        eq(agentDrafts.peerId, chat.peerId),
        inArray(agentDrafts.status, ['pending', 'editing']),
      ),
    )
    .limit(1);
  const behind = live === undefined ? null : relayBehind(live);
  if (behind === null) return null;
  const config = await readAgentConfig();
  return agentRunning(config) && config.ownerUserId === chat.managerUserId ? behind : null;
}

function relayBehind(live: LiveReplyShape): RelayBehind | null {
  const address = addressCard(live);
  if (address !== null) return address === 'keep' ? 'address' : null;
  if (carriesPrice(live)) return 'price';
  return live.status === 'editing' || relayHeldBy(live) ? 'card' : null;
}

const CATEGORIES = ['greeting', 'status', 'faq', 'qualification', 'price', 'complaint', 'other'];

/**
 * Since when the customer has waited for a person, as the card his new line takes the place of hands it on
 * (`DraftPolicyJson.waitingSince`; review ENG-2): the wait that card had taken over itself, or its own writing — and
 * nothing of its own when it was going by itself (auto-send `countingDownSql`). Read under the chat's lock: no press
 * of that card can finish between this answer and its `superseded`.
 */
async function waitHandedOn(tx: Tx, live: { id: string; policy: unknown; createdAt: Date }, autoReady: boolean): Promise<string | null> {
  const since = (live.policy as DraftPolicyJson | null)?.waitingSince;
  if (since) return since;
  if (autoReady) {
    const [v] = await tx.execute<{ going: boolean }>(sql`SELECT ${countingDownSql(sql`${live.id}::uuid`, new Date())} AS going`);
    if (v?.going) return null;
  }
  return live.createdAt.toISOString();
}

/**
 * What a person had placed on the card a MACHINE's draft takes the place of (third check, P3): their ✏️ words or their
 * 💵 — replaced in silence they read as sent, and the person learned from the customer that they had not been. `fresh`
 * = placed on that very card: the new one says so and RINGS, a message of its own. A card nobody decided that said it
 * already hands the mark on without a second ring: the customer's next «alo?» replaces it too, and with the mark gone
 * the machine would press over a sentence nobody has read.
 */
function lostWordsOf(live: {
  kind: string;
  finalBody: string | null;
  proposedBody: string | null;
  policy: unknown;
}): { words: NonNullable<DraftPolicyJson['lostWords']>; fresh: boolean } | null {
  const placed = placedWords(live);
  if (placed) return { fresh: true, words: { by: placed.by, kind: live.kind === 'price' ? 'price' : 'words', text: joinedBody(live) } };
  const told = ((live.policy ?? {}) as Partial<DraftPolicyJson>).lostWords;
  return told ? { fresh: false, words: told } : null;
}

/**
 * Write a draft and its card in ONE short transaction: the chat's live
 * draft is superseded (unless he is editing it), the new row inserted, and
 * the card either re-points the old card's row or is queued fresh. The drain
 * is kicked — and a sent copy edited — only after the commit.
 */
export async function createDraft(n: NewDraft): Promise<WriteDraftResult> {
  let superseded = null as string | null;
  // The superseded draft's own copy, left naming it because the new reply counts down and may not ride it.
  let closeOld = false as boolean;
  // The verdicts' table may be one migration behind; asked on the pool, so before the transaction (#714).
  const autoReady = await agentAutoReady();
  const blocksReady = n.blocks !== undefined && n.blocks.length > 0 && (await agentReadyTextsReady());
  const out = await db.transaction(async (tx): Promise<WriteDraftResult> => {
    // Since when the customer has waited for a person, when this draft only takes the place of a card nobody answered.
    let waitingSince = null as string | null;
    // …and what a PERSON had written on that card, which this draft takes the place of unsent.
    let lost = null as ReturnType<typeof lostWordsOf>;
    const [live] = await tx
      .select({
        id: agentDrafts.id,
        status: agentDrafts.status,
        kind: agentDrafts.kind,
        policy: agentDrafts.policy,
        proposedBody: agentDrafts.proposedBody,
        finalBody: agentDrafts.finalBody,
        actions: agentDrafts.actions,
        needsOwner: agentDrafts.needsOwner,
        ownerQuestion: agentDrafts.ownerQuestion,
        offerId: agentDrafts.offerId,
        createdAt: agentDrafts.createdAt,
        ownerRemindedAt: agentDrafts.ownerRemindedAt,
      })
      .from(agentDrafts)
      .where(
        and(
          eq(agentDrafts.managerUserId, n.managerUserId),
          eq(agentDrafts.peerId, n.peerId),
          inArray(agentDrafts.status, ['pending', 'editing']),
        ),
      )
      .for('update');
    // Somebody is typing for this chat: his words are coming, so nothing takes the draft's place. Not once the hand's
    // half hour is over — nobody is writing then, and a customer's line that stood down for it was answered by nobody.
    const typing = live?.status === 'editing' && !handRanOut(live, new Date());
    // The VED answer's run: what it may do with the live reply, asked here under the chat's lock (fix pass 5).
    const calcOver = live && n.calcChain ? calcAnswerOverLive(live, n.calcChain) : null;
    if (n.answers) {
      // The question waits for THIS answer, or the redraft writes nothing: a ✅, ❌ or 🙋 on it, his ✏️ words, a
      // newer answer, the sweep handing it back — each decided it first.
      const [q] = await tx
        .select({ id: agentDrafts.id })
        .from(agentDrafts)
        .where(
          and(
            eq(agentDrafts.id, n.answers.draftId),
            eq(agentDrafts.managerUserId, n.managerUserId),
            eq(agentDrafts.peerId, n.peerId),
            eq(agentDrafts.status, 'editing'),
            // Still waiting for an answer: his ✏️ after it took the mark away (decide `decideDraft` 'edit').
            sql`${agentDrafts.policy} ? 'answering'`,
            sql`${agentDrafts.policy}->'ownerAnswer'->>'messageId' = ${String(n.answers.messageId)}`,
          ),
        )
        .for('update');
      if (!q || live?.id !== q.id) return { kind: 'question_gone', draftId: n.answers.draftId };
      const at = new Date();
      await tx
        .update(agentDrafts)
        .set({
          status: 'superseded',
          decidedBy: n.answers.decidedBy,
          decidedAt: at,
          updatedAt: at,
          policy: sql`(coalesce(${agentDrafts.policy}, '{}'::jsonb) - 'answering') || ${JSON.stringify({ stale: 'owner_answered' })}::jsonb`,
        })
        .where(eq(agentDrafts.id, q.id));
      superseded = q.id;
      closeOld = true;
    } else if (n.redrafts) {
      const [q] = await tx
        .select({ id: agentDrafts.id })
        .from(agentDrafts)
        .where(
          and(
            eq(agentDrafts.id, n.redrafts.draftId),
            eq(agentDrafts.managerUserId, n.managerUserId),
            eq(agentDrafts.peerId, n.peerId),
            eq(agentDrafts.status, 'pending'),
            // Still the machine's words: his ✏️ text since is his own, and is never rewritten under him.
            isNull(agentDrafts.finalBody),
            sql`${agentDrafts.policy}->'lessonRedraft'->>'lessonId' = ${n.redrafts.lessonId}`,
          ),
        )
        .for('update');
      if (!q || live?.id !== q.id) return { kind: 'question_gone', draftId: n.redrafts.draftId };
      const at = new Date();
      await tx
        .update(agentDrafts)
        .set({
          status: 'superseded',
          decidedBy: n.redrafts.decidedBy,
          decidedAt: at,
          updatedAt: at,
          policy: sql`(coalesce(${agentDrafts.policy}, '{}'::jsonb) - 'lessonRedraft') || ${JSON.stringify({ stale: 'owner_lesson' })}::jsonb`,
        })
        .where(eq(agentDrafts.id, q.id));
      superseded = q.id;
      closeOld = true;
    } else if (n.relayCase) {
      // His answer to the AI's question (stage 1b P2): the case still answered by THIS answer (its token), locked AFTER
      // the chat's live draft (takeChatInTx's order: drafts → cases) — or nothing is written: a 🙋, a newer answer of
      // his, the week's end each decided it first.
      const pin = { answerMessageId: n.relayCase.answerMessageId, managerUserId: n.managerUserId, peerId: n.peerId };
      if (!(await lockCaseForRelay(tx, n.relayCase.caseId, pin))) return { kind: 'question_gone', draftId: n.relayCase.caseId };
      if (live && typing) return { kind: 'editing', draftId: live.id };
      if (live && relayHeldBy(live)) return { kind: 'other_live', draftId: live.id };
      if (live) {
        await tx
          .update(agentDrafts)
          .set({
            status: 'superseded',
            updatedAt: new Date(),
            policy: sql`coalesce(${agentDrafts.policy}, '{}'::jsonb) || ${JSON.stringify({ stale: 'case_answer' })}::jsonb`,
          })
          .where(eq(agentDrafts.id, live.id));
        superseded = live.id;
        closeOld = true;
      }
    } else if (live && typing) {
      return { kind: 'editing', draftId: live.id };
    } else if (live && calcOver === 'already_priced') {
      return { kind: 'already_priced', draftId: live.id };
    } else if (live && calcOver === 'held') {
      return { kind: 'other_live', draftId: live.id };
    } else if (live) {
      // A reason of its own when the customer did not write: the VED's word on the chain (its own earlier card, or the
      // machine's reply drafted before the answer, which the price takes the place of — fix pass 5), or his 💵.
      const stale = n.calcChain ? 'calc_answer' : (n.supersedeStale ?? null);
      await tx
        .update(agentDrafts)
        .set({
          status: 'superseded',
          updatedAt: new Date(),
          ...(stale ? { policy: sql`coalesce(${agentDrafts.policy}, '{}'::jsonb) || ${JSON.stringify({ stale })}::jsonb` } : {}),
        })
        .where(eq(agentDrafts.id, live.id));
      superseded = live.id;
      // Nobody has answered him yet, so his wait goes on (`DraftPolicyJson.waitingSince`): the deputy's minutes are the
      // customer's, not this draft's. His 💵 is a person at work, and a reply that was going by itself waited for
      // nobody — it hands on only the wait it took over.
      if (!n.supersedeStale) waitingSince = await waitHandedOn(tx, live, autoReady);
      // His newer 💵 over what stood there is a person's own act; every other draft here is the machine's.
      if (!n.supersedeStale) lost = lostWordsOf(live);
    }
    // Who is shown the card (stage 1b P3, §4.3), read on THIS transaction (#714). The deputy keeps a chat he was
    // brought into: a draft that takes the place of an escalated one inherits its escalation (`owner_reminded_at`, the
    // claim `agent/escalate.ts` writes) — else the customer's next line would close the deputy's copy with nothing in
    // its place, and only the supervisor who left the first one unanswered would be shown the next. Only on an account
    // WITH a deputy: elsewhere that column is the one-off reminder's claim, and a newer draft is a new thing to remind
    // about, as before 1b.
    const speakers = await seatSpeakers(n.managerUserId, tx);
    const inherited = live?.ownerRemindedAt && speakers.deputy !== null ? live.ownerRemindedAt : null;
    const [draft] = await tx
      .insert(agentDrafts)
      .values({
        runId: n.runId,
        managerUserId: n.managerUserId,
        peerId: n.peerId,
        clientId: n.clientId,
        leadId: n.clientId ? null : n.leadId,
        identityStrength: n.identityStrength,
        anchorTgMessageId: n.anchorTgMessageId,
        anchorEditedAt: n.anchorEditedAt,
        kind: n.kind,
        proposedBody: n.body,
        glossUz: n.glossUz,
        language: n.language,
        category: n.category && CATEGORIES.includes(n.category) ? n.category : 'other',
        confidence: n.confidence === null ? null : n.confidence.toFixed(2),
        nextStep: n.nextStep,
        policy: {
          ...n.policy,
          ...(waitingSince ? { waitingSince } : {}),
          ...(lost
            ? {
                lostWords: lost.words,
                notes: [LOST_WORDS_NOTE, ...(n.policy.notes ?? [])],
                noteCodes: ['own_words_replaced', ...(n.policy.noteCodes ?? [])],
              }
            : {}),
        },
        blocked: n.blocked,
        needsOwner: n.needsOwner,
        ownerQuestion: n.ownerQuestion,
        actions: n.actions,
        citedMessageIds: n.citedMessageIds,
        offerId: n.offerId,
        ownerRemindedAt: inherited,
      })
      .returning();
    const row = draft as DraftRow;
    // The cases this turn's holding line is for (stage 1b P2): pointed at it in the draft's own transaction. A line of
    // theirs written ALONE that still waits is taken back with it (review SEND-5) — this reply says the same sentence,
    // and he read it twice, the first behind his own next question. Cases first, then the rows: the order every writer
    // of the two takes them in.
    if (n.holdingCaseIds && n.holdingCaseIds.length > 0) {
      await lockCases(tx, n.holdingCaseIds);
      await withdrawWaitingLoneLines(tx, { managerUserId: n.managerUserId, peerId: n.peerId });
      await pointCaseHolding(tx, n.holdingCaseIds, row.id, { openOnly: true });
    }
    if (blocksReady && n.blocks) await insertTurnBlocks(tx, row, n.blocks);
    if (n.readback) {
      await insertReadback(tx, { draftId: row.id, managerUserId: n.managerUserId, peerId: n.peerId, sheet: n.readback.sheet, md5: n.readback.md5 });
    }
    // …and the case his answer was for, relayed by THIS draft — one fact with it. It was locked `answered` above, so a
    // refusal here is no state the code can reach: the throw takes the draft back with it.
    if (n.relayCase && !(await markCaseRelayed(tx, n.relayCase.caseId, row.id))) throw new Error('agent case relay lost its lock');
    // A rewrite of such a reply (his ✍️ on its card, a 📝 lesson) carries the same mark, and the case follows it here:
    // the card it takes the place of is not an answer that was lost (case-relay.ts).
    const relayed = n.relayCase ? null : caseRelayMarkOf(row);
    if (relayed) await pointCaseRelay(tx, relayed.caseId, row.id);
    // The auto verdict beside its draft, in a savepoint: a refused insert costs the plan, never the draft.
    // …and over a person's lost words the machine waits for a person whatever its plan said: pressed at once, the reply
    // would be on its way before the card that says so had rung — recorded as any note on a card is (auto-gate `notes`).
    const plan: AutoPlan | null | undefined =
      lost && n.autoPlan ? { ...n.autoPlan, eligible: false, reasons: [...new Set([...n.autoPlan.reasons, 'notes' as const])], dueAt: null } : n.autoPlan;
    const auto = plan ? await recordAutoVerdictInTx(tx, row, plan) : null;
    // ONE card per person it is shown to (§4.3: the holder on a personal account; on the AI seat the supervisor and,
    // once escalated, the deputy), each drawn at THAT person's sight (law 4, §5: a VED never reads a price on it, a
    // seller never the VED's figure) and with THAT person's right to teach (`knows` — 📝 is knowledge, the
    // supervisor's and never the deputy's, speakers `mayApprove`) — and, on the deputy's copy of an inherited
    // escalation, why it reached the deputy (`deputy`, card-io `DEPUTY_LINE`).
    // …and by who did what the card tells (card-reader.ts): a reply written from one of the pair's answer says «sizning»
    // to him alone. The names are read on this transaction, and only when the draft carries such a mark.
    const names = await personNames(deedsOf(row), tx);
    const drawnCard = (readerId: string, sight: CardSight, knows: boolean, deputy: boolean): { text: string; extra: Record<string, unknown> } => {
      const reader = { id: readerId, sole: soleReader(speakers, readerId), names };
      // A card too long to show what ✅ approves draws no ✅ — the text says so, and the keyboard agrees (card-io). The
      // length is the recipient's own: a figure masked for the VED is a longer text than the figure.
      const { text, tooLong } = renderDraftCardFull(row, null, [], { reader, deputyLine: deputy, auto, sight });
      const sendable = cardDrawsSend({ blocked: row.blocked || tooLong || digestTells(sight, joinedBody(row), n.actions), status: row.status, ownText: false });
      const extra = {
        ...cardExtra({
          id: row.id,
          // The text the press digest is over (card `digestBody`) — the parts with their separator, exactly what
          // `decideDraft` recomputes from the stored row: the raw body here would draw a three-part turn's ✅ with
          // a digest its own press never matches (A12's `stale_card` for ever, stage 1b P1). The STORED words at
          // every sight, never a masked text: a press approves what goes.
          body: digestBody(row),
          actions: n.actions,
          blocked: !sendable,
          live: true,
          kind: row.kind,
          // The first card already carries the timer (⏸ and «✅ Hozir yubor»).
          auto: autoPayload(auto, row, sendable),
          // A question the model raised (spec §2.2) offers «✍️ Savolga javob».
          ask: cardAsks(row),
          // The machine's words offer «📝 Tuzatish» (§3.1) — never a 💵 price, which is his own figure — to whoever
          // may teach on this account (a lesson reaches every chat: the account or its supervisor, stage 1b P3).
          teach: knows && cardTeaches(row),
          // Law 4: whoever may not read the reply's price may not rewrite it — no ✏️ on that copy.
          noEdit: editHidesPrice(sight, readerId, row),
        }),
        // A reply that goes at once arrives without a sound (stage 1a §4.2) — only what waits for him rings. Asked of
        // the verdict as RECORDED (J4): a plan whose row the savepoint refused has no press coming, and its card must
        // ring. Written on EVERY card, true or false: a re-pointed row merges this payload into the old one (below), and
        // a key written only when true would silence the next draft's card — the one that waits for him. A press that
        // does not go after all takes the silence back (auto-send `ringSilentCard`).
        silent: auto?.state === 'waiting' && n.autoPlan?.holdSec === 0,
      };
      return { text, extra };
    };
    // His answer's redraft never rides the question's card (§2.2), nor his lesson's rewrite the card it replaces
    // (§3.4), nor the reply his answer to the AI's question became the card it takes the place of (stage 1b P2): a push
    // of its own, the old copies closed after.
    const olds = live && !n.answers && !n.redrafts && !n.relayCase ? await cardRowsFor(tx, live.id) : null;
    let retargeted = false;
    for (const userId of recipientsOf(speakers, inherited !== null)) {
      const { text, extra } = drawnCard(
        userId,
        await cardSightFor(userId, tx),
        mayApprove(userId, speakers),
        inherited !== null && userId === speakers.deputy,
      );
      const old = olds?.get(userId) ?? null;
      olds?.delete(userId);
      // A reply that counts down rides only a copy that rang within one hold (the final check, auto-send
      // `countdownMayRide`; a copy sent silently in the night never rang — the second check): an edit rings
      // nothing, so on an older copy it gets a card of its own — a push — and the old copy is closed after the
      // commit, naming the draft it showed. Asked of each person's own copy. Nor does a reply that took the place of a
      // person's own words (`lostWordsOf`): their card stays as they left it, closed, and the new one rings under it.
      const ride = !old || (!lost?.fresh && (auto?.state !== 'waiting' || !n.autoPlan || countdownMayRide(old, n.autoPlan)));
      if (old && !ride) closeOld = true;
      if (old && ride) {
        // The old card becomes the new one: its row now names the new draft,
        // and a copy already in Telegram is edited after the commit.
        await tx
          .update(notifications)
          .set({ payload: sql`${notifications.payload} || ${JSON.stringify({ ...extra, text })}::jsonb` })
          .where(eq(notifications.id, old.id));
        retargeted = true;
        continue;
      }
      await queueStaffTelegram(tx, { userIds: [userId], type: 'AgentDraft', text, extra });
    }
    // A copy in the chat of somebody the new card is NOT shown to (the pair changed; an escalation not inherited) is
    // left naming the superseded draft — closed after the commit, like a copy that could not ride.
    if (olds && olds.size > 0) closeOld = true;
    return { kind: 'written', draftId: row.id, retargeted };
  });
  if (out.kind === 'written') {
    // The superseded draft's «o'zi yuborish» row leaves the layer (fix pass A, C4) — after the commit: inside,
    // it would take the verdict after the draft, the opposite of every disarm's order.
    if (superseded) {
      await settleSupersededAuto(superseded).catch((err: unknown) => logger.warn({ err, draftId: superseded }, '[agent] superseded auto not settled'));
    }
    await kickTelegramDrain();
    // The old copy, closed: «↪️ Mijoz yana yozdi — yangi qoralama», no live button (card-io `statusLine`) — or, for
    // the question his ✍️ answer was for, «✍️ Javobingiz olindi — AI qayta yozdi» (STALE_WORDS `owner_answered`), for
    // the reply his lesson rewrote, «📝 Saboq bo‘yicha AI qayta yozdi» (`owner_lesson`), and for the reply his answer to
    // the AI's question took the place of, «✍️ Savolga javobingiz olindi — AI mijozga yangi javob yozdi» (`case_answer`).
    // …and on the ride path too: a draft can stand on TWO copies since stage 1a (the morning re-judge rings a fresh
    // copy of a night card, auto-send `ringCardAgain`), and the ride re-points only the newest — the older copy still
    // names the superseded draft and would keep its countdown and its ✅ for a reply that will never go. The redraw
    // reaches every row still naming it, and finds none on a draft that had one copy.
    if ((closeOld || out.retargeted) && superseded) {
      const { refreshAgentCard } = await import('./card-io');
      await refreshAgentCard(superseded).catch((err: unknown) => logger.warn({ err }, '[agent] old card not closed'));
    }
    if (out.retargeted) {
      const { refreshAgentCard } = await import('./card-io');
      await refreshAgentCard(out.draftId).catch((err: unknown) => logger.warn({ err }, '[agent] card not edited'));
    }
    // The case's own card says its answer became a reply («✅ Javob asosida AI mijozga javob tayyorladi», case-card
    // `CASE_STATUS_LINES.relayed`) — every copy, the supervisor's and the deputy's.
    if (n.relayCase) {
      const { refreshCaseCard } = await import('./case-card');
      const caseId = n.relayCase.caseId;
      await refreshCaseCard(caseId).catch((err: unknown) => logger.warn({ err, caseId }, '[agent] case card not edited'));
    }
    // The reply this one took the place of may have carried a person's answer (an answer with a figure waits for its ✅,
    // and the customer writes on meanwhile): the answer goes again after this reply, or he is told (review SEND-2).
    if (superseded) {
      const { settleRelayOfDraft } = await import('./case-relay');
      await settleRelayOfDraft(superseded, new Date());
    }
  }
  return out;
}

/** What a run hands the draft writer. */
export interface RunDraftInput {
  runId: string;
  blocks?: PlacedBlock[];
  ctx: AgentContext;
  compose: ComposeReply;
  policy: PolicyResult;
  memory: PolicyMemory;
  actions: ComposedAction[];
  notes: string[];
  /** What each note IS, parallel to `notes` (stage 1a, K5) — stored beside them, read by the auto layer. */
  noteCodes: NoteCode[];
  kind?: 'reply' | 'hand_back';
  /** His ✍️ answer behind this redraft (spec §2.2) — kept on its policy for the auto layer (`owner_personal`, `answer_stale`). */
  fromAnswer?: AnswerMark | null;
  /** His lesson behind this rewrite (§3.4) — its card says so. */
  fromLesson?: { lessonId: string; draftId: string } | null;
  /** The lessons this run read (§3.7, lessons `promptLessons`) — null when it read none. */
  lessonSet?: LessonSetMark | null;
  /** What the AI knew when it wrote this (stage 9 P4, versions `versionFor`) — null when no model wrote it. */
  version?: number | null;
  /** The VED answered the job this reply is about (SPEC-P2-v2 §2.3) — kept as `policy.calcAnswer` (K2's clock, K1's head). */
  calcAnswer?: { requestId: string; corrects?: string } | null;
  /** The holder's card line for the VED prices the run's `calc_price` quoted (§2.2) — `policy.card.calcLine`. */
  calcCardLine?: string | null;
  /** The reply is the code's tayyor matn for this burst (stage 1a P3, system-reply.ts) — kept as `policy.system`. */
  system?: SystemReplyReason | null;
  /** The cases whose holding line this turn carries as its last part (stage 1b P2) — `NewDraft.holdingCaseIds`. */
  holdingCaseIds?: readonly string[];
  /** The sheet this turn's read-back block printed (stage 2a) — `NewDraft.readback`. */
  readback?: { sheet: ReadSheet; md5: string } | null;
  /** The case his answer to the AI's question relays, and whether its holding line went (stage 1b P2) — `policy.caseRelay`. */
  caseRelay?: CaseRelayMark | null;
  /** A card number carried as typed (stage 3a P2) — `policy.verbatim`. */
  verbatim?: boolean;
  /** The customer's line a person was asked about, on the redraft or relay of his answer: the card shows the chat from it on. */
  cardSince?: bigint | null;
}

/**
 * How far the run had seen its burst when it READ it (fix pass 5): the newest edit of a burst line it read, ISO — or
 * null, no line of it edited then. `answer_stale` measures a later edit or deletion of the question's burst against it
 * (owner-answer-job `questionSeenAt`): the question's own `created_at` is the INSERT after the model call, and a line
 * the customer corrected WHILE the model was writing the question was older than it — his answer to the old wording
 * went by itself. Both stamps are the listener's own (`applyEdit`), so the comparison never crosses two clocks.
 */
export function burstSeenAt(ctx: Pick<AgentContext, 'burst'>): string | null {
  const at = Math.max(...ctx.burst.map((m) => m.editedAt?.getTime() ?? Number.NEGATIVE_INFINITY));
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/**
 * The row a run's reply becomes — ONE builder for the writer and for the
 * «o'zi yuborish» plan the inbound run computes before writing (auto-send
 * `autoShapeOf`), so the gate judges the very draft that is stored.
 */
export function draftFromRun(input: RunDraftInput): NewDraft {
  const { ctx, compose, policy } = input;
  // The turn's messages (stage 1b P1, turn.ts) — stored only when the turn is more than one plain message: the body
  // below is always them joined, so a reader that knows nothing of parts reads the turn it always read, and `partsOf`
  // trusts them only while they still make that body.
  const parts = partsToStore(partsOfReply(compose));
  return {
    runId: input.runId,
    ...(input.blocks?.length ? { blocks: input.blocks } : {}),
    managerUserId: ctx.managerUserId,
    peerId: ctx.peerId,
    clientId: ctx.identity.clientId,
    leadId: ctx.identity.leadId,
    identityStrength: ctx.identity.strength,
    anchorTgMessageId: ctx.anchor!.tgMessageId,
    anchorEditedAt: ctx.anchor!.editedAt,
    kind: input.kind ?? 'reply',
    body: compose.replyText,
    glossUz: compose.glossUz || null,
    language: compose.language,
    category: compose.category,
    confidence: compose.confidence,
    nextStep: compose.nextStep,
    policy: {
      blocks: policy.blocks,
      warnings: policy.warnings,
      ledger: policy.ledger,
      memory: input.memory,
      card: { ...cardMemory(ctx, input.cardSince), ...(input.calcCardLine ? { calcLine: input.calcCardLine } : {}) },
      burstSeenAt: burstSeenAt(ctx),
      notes: input.notes,
      noteCodes: input.noteCodes,
      // Which forcing rule put the question to him (rail's price, the flight's address — §2.2): his ✏️ only.
      ...(compose.forcedQuestion ? { forcedQuestion: compose.forcedQuestion } : {}),
      // …whether the customer had asked for the address himself, and an address awaited beside a reply about something else.
      ...(compose.aviaOwed ? { aviaOwed: true as const } : {}),
      ...(compose.aviaWaits ? { aviaWaits: compose.aviaWaits } : {}),
      ...(input.fromAnswer ? { fromAnswer: input.fromAnswer } : {}),
      ...(input.fromLesson ? { fromLesson: input.fromLesson } : {}),
      ...(input.lessonSet ? { lessons: input.lessonSet } : {}),
      ...(input.version ? { version: input.version } : {}),
      ...(input.calcAnswer ? { calcAnswer: input.calcAnswer } : {}),
      ...(input.caseRelay ? { caseRelay: input.caseRelay } : {}),
      ...(input.verbatim ? { verbatim: true as const } : {}),
      // A tayyor matn the code wrote (stage 1a P3): the whole reply, or the honest line in front of the model's.
      ...(input.system ? { system: input.system } : {}),
      ...(compose.honestLine ? { honestLine: true as const } : {}),
      ...(parts ? { parts } : {}),
    },
    blocked: !policy.ok,
    needsOwner: compose.needsOwner,
    ownerQuestion: compose.ownerQuestion || null,
    actions: input.actions,
    citedMessageIds: compose.citedMessageRefs
      .map((r) => ctx.history.find((m) => m.ref === r)?.id)
      .filter((x): x is string => typeof x === 'string'),
    offerId: null,
    ...(input.holdingCaseIds?.length ? { holdingCaseIds: input.holdingCaseIds } : {}),
    ...(input.readback ? { readback: input.readback } : {}),
  };
}

/** The machine's reply to the chat, from a run. */
export async function writeDraft(
  input: RunDraftInput & {
    /**
     * The «o'zi yuborish» plan (auto-send `autoPlanFor`): the inbound run's, and — of the owner-triggered ones —
     * only his ✍️ answer's redraft (spec §2.2).
     */
    autoPlan?: AutoPlan | null;
    /** His ✍️ answer's redraft: the question it answers (`NewDraft.answers`). */
    answers?: NewDraft['answers'];
    /** His lesson's rewrite: the reply it replaces (`NewDraft.redrafts`). */
    redrafts?: NewDraft['redrafts'];
    /** The VED answer's run: the chain it prices — what it may take over (`NewDraft.calcChain`). */
    calcChain?: NewDraft['calcChain'];
    /** His answer to the AI's question: the case it relays (`NewDraft.relayCase`). */
    relayCase?: NewDraft['relayCase'];
  },
): Promise<WriteDraftResult> {
  return createDraft({
    ...draftFromRun(input),
    autoPlan: input.autoPlan ?? null,
    answers: input.answers ?? null,
    redrafts: input.redrafts ?? null,
    calcChain: input.calcChain ?? null,
    relayCase: input.relayCase ?? null,
  });
}

export { cardMemory };

/**
 * Since stage 1a the first voice note or Pashto message of a silence is answered with a tayyor matn and its card IS the
 * notice (system-reply.ts); these words come only for the bursts after it, while the customer's last answer from us is
 * still that line. «Botmisiz?» left: it is answered (run `withBotAnswer`).
 */
const NOTICE_WORDS: Record<string, string> = {
  voice_only: "🎤 Mijoz yana ovozli xabar yubordi — AI eshitmaydi, «yozib yuboring» deb aytilgan. O'zingiz javob bering.",
  pashto: "🌐 Mijoz yana pushtu tilida yozdi — «fors yoki rus tilida yozing» deb aytilgan. O'zingiz javob bering.",
};

/**
 * A message the agent refuses to draft for honesty's sake (Q3, Q4 ⭐) — he is
 * told, once per anchor. The card quotes the customer's lines, so it names
 * its chat (`peerId`, the key the purge's `chatCardsWhere` matches a notice
 * by): without it a purged chat left its own words standing on this card.
 */
export async function writeNotice(ctx: AgentContext, reason: string): Promise<void> {
  const head = NOTICE_WORDS[reason] ?? `AI javob yozmadi: ${reason}`;
  const quoted = ctx.burst.slice(-3).map((m) => m.body || (m.media ? `[${m.media}]` : '—'));
  // The pair's card (stage 1b P3, `seat-cards.ts`), at each reader's sight: a customer quoting our price back is our
  // price, so a reader with sight `none` reads his lines masked, as on the draft's own card (card-io `sightedInput`).
  await notifySeatCard({
    managerUserId: ctx.managerUserId,
    type: 'AgentNotice',
    text: (sight) =>
      [head, customerLabel(ctx), ...quoted.map((l) => `│ ${priceWordsFor(sight, l)}`)].join('\n'),
    extra: { peerId: String(ctx.peerId) },
  });
}

/**
 * The customer's files a person has to see (stage 2a): a program or an archive nobody opened, a paper that could not be
 * read, a payment receipt — each with its reason. The money on a receipt is a person's to check: nothing of it is told
 * to the customer, and the card repeats no figure of it.
 */
export async function writeFilesNotice(ctx: AgentContext, files: readonly ChatReading[]): Promise<void> {
  const mute = (f: ChatReading) => f.status === 'done' && unheard(f.result) && f.result?.paper !== 'payment_receipt';
  const receipt = files.some((f) => f.status === 'done' && !mute(f));
  const head = receipt ? '💳 Mijoz to‘lov cheki yubordi' : files.every(mute) ? '🎬 Mijoz video yubordi, gapini AI eshitmadi' : '📎 Mijoz fayli o‘qilmadi';
  const lines = files.map((f) => `📎 ${clipName(f.fileName)} — ${mute(f) ? 'videoning ovozini eshitib ko‘ring' : f.status === 'done' ? 'to‘lov cheki, pulni o‘zingiz tekshiring' : readReasonWords(f.reason)}`);
  await notifySeatCard({
    managerUserId: ctx.managerUserId,
    type: 'AgentNotice',
    text: [`${head} — o‘zingiz qarang.`, customerLabel(ctx), ...lines].join('\n'),
    extra: { peerId: String(ctx.peerId) },
  });
}

/**
 * The first refusal of the day for a cap — said once (fit-1). In the cap's own words (today `CAP_WORDS`): the token
 * cap is a loop guard he may raise, never «the AI budget» (stage 1a §4.6 — nothing stops on dollars, his 10 c).
 */
export async function notifyCapReached(ownerUserId: string, reason: string): Promise<void> {
  // No figure on it: one text for every reader of the pair (`seat-cards.ts`).
  // Dynamic: the cap's words live beside the caps (today.ts), a module this one has no other edge to.
  const { capWordOf } = await import('./today');
  await notifySeatCard({
    managerUserId: ownerUserId,
    type: 'AgentCapReached',
    text: `⛔ AI sotuvchi: ${capWordOf(reason)} tugadi — qolgan xabarlarga bugun o'zingiz javob bering. Chegarani «Suhbatlar → AI sotuvchi» sahifasida o'zgartirish mumkin (xohlasangiz oshiring).`,
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * A VED correction replaced this request — some request names it as
 * `supersedes_request_id` (`notSupersededSql`'s rule, the money side's: a
 * correction exists, so the promise no longer stands, sealed or not). The ONE
 * question both ends of a 💵 ask: the door before a figure is drafted on it
 * (calc-loop `priceDraftFromText`) and the send step before an approved one
 * goes (`draftOfferStands`) — asked at one end only, the door drafted a reply
 * the step was certain to cancel.
 */
export async function requestRecalculated(requestId: string): Promise<boolean> {
  const [newer] = await db
    .select({ id: calcRequests.id })
    .from(calcRequests)
    .where(eq(calcRequests.supersedesRequestId, requestId))
    .limit(1);
  return newer !== undefined;
}

/**
 * What the send step, his ✅ and the press hear of a draft's figure: it stands, a VED recalculation took it, its table
 * moved, or a VED answer's price no longer stands as it was quoted (SPEC-P2-v2 §2.5).
 */
export type OfferStanding = 'stands' | 'offer_gone' | 'estimate_moved' | 'calc_price_moved' | 'calc_owner_priced' | 'calc_person_offer';

/**
 * A draft's figure still stands; null when the draft carries none — a REASON, never a boolean (spec SPEC-P1-v2
 * §1.3), so the send step cancels each in its own words.
 *
 * His 💵 (two anchors). Since his 6 b a 💵 writes no offer row — the figure answers the REQUEST it was typed on
 * (`policy.priceRequestId`), and it stops standing the moment a VED recalculation supersedes that request
 * (`notSupersededSql`'s rule, the money side's: a correction exists, so the promise no longer stands — sealed or
 * not). Without this an approval he made before the recalc, waiting in agent_outbox (the night hold, the gaps),
 * went out with the old figure: there was no offer to be gone (answers review). A draft from before 6 b still
 * carries an offer row, asked as before. Either is `offer_gone` («VED qayta hisobladi»), the 💵's alone.
 *
 * The MACHINE's figures (§1.3): a draft whose memory keeps the estimates it quoted, and whose words are still the
 * machine's (no `finalBody` — his ✏️ text is his own figure), prices each again with the same function on today's
 * tariff and avia rate (`estimatesStand`) — `estimate_moved` when any moved or the re-price refused, never an
 * exception (this runs in the listener). A machine draft written before the estimates were kept answers null, as
 * it always did.
 */
export async function draftOfferStands(draftId: string, now: Date = new Date()): Promise<OfferStanding | null> {
  const [draft] = await db
    .select({
      offerId: agentDrafts.offerId,
      kind: agentDrafts.kind,
      policy: agentDrafts.policy,
      finalBody: agentDrafts.finalBody,
      managerUserId: agentDrafts.managerUserId,
      peerId: agentDrafts.peerId,
    })
    .from(agentDrafts)
    .where(eq(agentDrafts.id, draftId));
  const priced = draft?.kind === 'price' ? ((draft.policy ?? {}) as { priceRequestId?: unknown }).priceRequestId : undefined;
  if (typeof priced === 'string' && UUID.test(priced)) {
    if (await requestRecalculated(priced)) return 'offer_gone';
    if (!draft!.offerId) return 'stands';
  }
  if (draft?.offerId) {
    const [row] = await db
      .select({ id: calcOffers.id })
      .from(calcOffers)
      .where(and(eq(calcOffers.id, draft.offerId), releasedOfferWhere(), offerStandsSql()));
    return row !== undefined ? 'stands' : 'offer_gone';
  }
  if (!draft || draft.finalBody !== null) return null;
  const memory = ((draft.policy ?? {}) as Partial<DraftPolicyJson>).memory;
  // A VED answer's price the machine quoted (SPEC-P2-v2 §2.5), whatever the draft's kind: priced again for each stored
  // request — the same anchor, the same rule, the same total — or `calc_price_moved`. A later seal or a newer answer on
  // the card, the quote's clock, a concession, a markup edit: each stops it here. Never a throw (the listener).
  if (Array.isArray(memory?.calcPrices) && memory.calcPrices.length > 0) {
    const standing = await calcPricesStandFor(draft, memory.calcPrices, now);
    if (standing !== 'stands') return standing;
    if (!Array.isArray(memory.estimates) || memory.estimates.length === 0) return 'stands';
  }
  return estimatesStand(memory?.estimates, now);
}

/**
 * `calcPricesStanding` by dynamic import, each reason in its own words (fix pass 4): HIS 💵 on the job
 * (`calc_owner_priced`) or a person's newer offer on the card (`calc_person_offer`) — the gate's two words — and
 * anything else `calc_price_moved`. A load or a read that fails answers «moved», never a throw in the send step.
 */
async function calcPricesStandFor(
  draft: { managerUserId: string; peerId: bigint },
  marks: unknown,
  now: Date,
): Promise<'stands' | 'calc_price_moved' | 'calc_owner_priced' | 'calc_person_offer'> {
  try {
    const { calcPricesStanding } = await import('./calc-price');
    const standing = await calcPricesStanding(marks, { managerUserId: draft.managerUserId, peerId: draft.peerId }, now);
    if (standing === 'stands') return 'stands';
    if (standing === 'owner_priced') return 'calc_owner_priced';
    if (standing === 'person_offer') return 'calc_person_offer';
    return 'calc_price_moved';
  } catch (err) {
    logger.warn({ err, peer: String(draft.peerId) }, '[agent] calc price not re-priced at the send');
    return 'calc_price_moved';
  }
}

/**
 * The replies a chat's OLD owner was written for, taken back with the bind
 * (final review K7; review I1's rule): every draft still waiting for his ✅
 * under that client — or that lead — expires, because approving it later
 * would land its calculation on that card and send that customer's name and
 * codes into a chat that is no longer theirs; and an approved reply still
 * WAITING to go (the night hold, the human delay) is cancelled by
 * `agent_off`'s compare-and-set on 'agent' — the send step claims a row by
 * that same status, so a row already claimed is the one in flight and is let
 * finish (its next step asks the chat again). A turn's later parts (`parked`,
 * stage 1b P1) are cancelled with it — behind a part in flight too: they are
 * the same reply to the same old owner. The cards say so, one per reply. The
 * bot's ↩ names the bind it takes back; the tray's doors ask the chat's
 * identity instead (`withdrawMovedReplies`).
 *
 * The DRAFTS first, then the waiting rows (ident fix F3): a ✅ committing
 * between the two writes is then caught by the second — its draft was still
 * 'pending' when the expire looked, so it either lost the expire's
 * compare-and-set or its row is already there for the cancel to find. The
 * other order let an approval slip between them: the cancel found no row yet,
 * the expire found the draft already 'approved'.
 */
export async function withdrawRepliesFor(input: {
  managerUserId: string;
  peerId: bigint;
  /** The bind being taken back: its client, or — with no client — its lead. */
  clientId: string | null;
  leadId: string | null;
  /** The outbox row's `last_error`: `identity_changed: …` (card-io's CANCEL_WORDS key). */
  why: string;
  /** The line every withdrawn card gains. */
  note: string;
}): Promise<{ expired: string[]; cancelled: string[] }> {
  if (!input.clientId && !input.leadId) return { expired: [], cancelled: [] };
  const ownedOutbox = input.clientId
    ? eq(agentOutbox.clientId, input.clientId)
    : and(isNull(agentOutbox.clientId), eq(agentOutbox.leadId, input.leadId!));
  const ownedDraft = input.clientId
    ? eq(agentDrafts.clientId, input.clientId)
    : and(isNull(agentDrafts.clientId), eq(agentDrafts.leadId, input.leadId!));
  const expired = await db
    .update(agentDrafts)
    .set({ status: 'expired', updatedAt: new Date() })
    .where(
      and(
        eq(agentDrafts.managerUserId, input.managerUserId),
        eq(agentDrafts.peerId, input.peerId),
        ownedDraft,
        inArray(agentDrafts.status, ['pending', 'editing']),
      ),
    )
    .returning({ id: agentDrafts.id });
  const cancelled = await db
    .update(agentOutbox)
    .set({ status: 'cancelled', lastError: input.why })
    .where(
      and(
        eq(agentOutbox.managerUserId, input.managerUserId),
        eq(agentOutbox.peerId, input.peerId),
        ownedOutbox,
        inArray(agentOutbox.status, [...OUTBOX_WAITING]),
      ),
    )
    .returning({ draftId: agentOutbox.draftId });
  return withdrawn(expired.map((d) => d.id), draftsOf(cancelled), input.note);
}

/** The withdrawn replies' cards say so — every one, whichever door took them back. */
async function withdrawn(expired: string[], cancelled: string[], note: string): Promise<{ expired: string[]; cancelled: string[] }> {
  const ids = [...expired, ...cancelled];
  if (ids.length > 0) {
    const { refreshAgentCard } = await import('./card-io');
    for (const id of ids) {
      await refreshAgentCard(id, [note]).catch((err: unknown) =>
        logger.warn({ err, draftId: id }, '[agent] withdrawn draft card not refreshed'),
      );
    }
  }
  return { expired, cancelled };
}

/**
 * The replies a chat's decision made somebody else's, taken back — asked of
 * the chat's identity AFTER the rule was written (ident fix F1/F11), by the
 * one rule the ✅ asks (`bindMoved`). Whatever the tray's door — «↩»,
 * another code, «Yangi lid», a card's «Chatni qo'shish» — a reply still
 * written for the person the chat now is stays (a phone sibling of the same
 * customer, fit-12; the client a won lead became, K25), and every other one
 * goes. A door that compared the old rule's client with the new one's took
 * back replies the ✅ would have let through, and missed the doors that
 * never asked at all.
 *
 * Drafts first, then the waiting rows — `withdrawRepliesFor`'s order (F3).
 * A chat the agent holds nothing for asks no identity at all.
 */
export async function withdrawMovedReplies(input: {
  managerUserId: string;
  peerId: bigint;
  /** The outbox row's `last_error`: `identity_changed: …` (card-io's CANCEL_WORDS key). */
  why: string;
  /** The line every withdrawn card gains. */
  note: string;
}): Promise<{ expired: string[]; cancelled: string[] }> {
  const live = await db
    .select({ id: agentDrafts.id, clientId: agentDrafts.clientId, leadId: agentDrafts.leadId })
    .from(agentDrafts)
    .where(
      and(
        eq(agentDrafts.managerUserId, input.managerUserId),
        eq(agentDrafts.peerId, input.peerId),
        inArray(agentDrafts.status, ['pending', 'editing']),
      ),
    );
  const waitingNow = () =>
    db
      .select({ id: agentOutbox.id, clientId: agentOutbox.clientId, leadId: agentOutbox.leadId })
      .from(agentOutbox)
      .where(
        and(
          eq(agentOutbox.managerUserId, input.managerUserId),
          eq(agentOutbox.peerId, input.peerId),
          inArray(agentOutbox.status, [...OUTBOX_WAITING]),
        ),
      );
  if (live.length === 0 && (await waitingNow()).length === 0) return { expired: [], cancelled: [] };
  const now = await chatIdentity(input.managerUserId, input.peerId);
  const goneDrafts = live.filter((d) => bindMoved(d, now)).map((d) => d.id);
  const expired = goneDrafts.length
    ? await db
        .update(agentDrafts)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(and(inArray(agentDrafts.id, goneDrafts), inArray(agentDrafts.status, ['pending', 'editing'])))
        .returning({ id: agentDrafts.id })
    : [];
  // Read AFTER the expire: an approval that committed meanwhile has its row here (F3). Every part of a turn carries
  // its approval's client and lead (decide.ts `insertTurnRows`), so a turn's waiting parts are judged alike.
  const goneRows = (await waitingNow()).filter((o) => bindMoved(o, now)).map((o) => o.id);
  const cancelled = goneRows.length
    ? await db
        .update(agentOutbox)
        .set({ status: 'cancelled', lastError: input.why })
        .where(and(inArray(agentOutbox.id, goneRows), inArray(agentOutbox.status, [...OUTBOX_WAITING])))
        .returning({ draftId: agentOutbox.draftId })
    : [];
  return withdrawn(expired.map((d) => d.id), draftsOf(cancelled), input.note);
}

/** The card of the draft this outbox row carries is re-rendered with the outcome. */
export async function refreshCardForOutbox(outboxId: string): Promise<void> {
  const [row] = await db
    .select({ draftId: agentOutbox.draftId, status: agentOutbox.status, kind: partKindSql() })
    .from(agentOutbox)
    .where(eq(agentOutbox.id, outboxId));
  if (!row) return;
  try {
    const { refreshAgentCard } = await import('./card-io');
    await refreshAgentCard(row.draftId);
  } catch (err) {
    logger.warn({ err, outboxId }, '[agent] card not refreshed');
  }
  // A message that died unsent may have been a person's answer on its way to the customer: it goes again, or he is told
  // (review SEND-2). After the card, and never in its place.
  const { promiseWeek, settleRelayOfDraft } = await import('./case-relay');
  if (row.kind === 'holding' && (row.status === 'sent' || row.status === 'unknown')) await promiseWeek(row.draftId);
  await settleRelayOfDraft(row.draftId, new Date());
}
