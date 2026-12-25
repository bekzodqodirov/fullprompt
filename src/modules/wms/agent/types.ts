import type { CalcFacts, CalcSection } from '../calc/intake';
import type { CaseRelayMark } from './anchor-clock';
import type { AgentTopic } from './designations';
import type { LessonSetMark } from './lesson-rules';
import type { PolicyMemory } from './policy-input';
import type { PolicyResult } from './policy';
import type { TurnPart } from './turn';

/** The shapes a draft row stores — shared by the writer, the card and the decision. */

export type ComposedAction =
  | {
      type: 'calc_submit';
      section: CalcSection;
      facts: CalcFacts;
      // No certificate: his 9 (2026-10-24) — the company obtains it itself, every agent job lands with it.
      /**
       * The cargo starts at none of our China warehouses (his third set «3»):
       * the landing takes the China column and its note says the factory leg
       * is extra. Decided by the run that wrote the reply which said so; an
       * action stored before it has none, which reads as false.
       */
      fromOurWarehouse: boolean;
      /** The goods were read off the customer's file and confirmed by them in text (stage 2a) — the VED's note says so. */
      fromFile?: boolean;
      /**
       * No destination was read and the truck job took Tashkent (his «T a», 2026-11-21): the landing's note says
       * «Manzil o‘qilmadi — Toshkent deb olindi, mijoz so‘zlarini tekshiring» to the VED. Absent — an action stored
       * before it, or a job whose destination was read — reads as read.
       */
      toCityAssumed?: boolean;
      /**
       * The customer's line the destination was READ from, cut around the city (calc-destination `evidenceOf`; the
       * lead's ruling on the T check, the final check F2): the VED's note, his card and the VED's two screens show it
       * beside the city, so a wrong reading is seen where the route is. Absent — taken, a rastamojka job, or an action
       * stored before it.
       */
      toCitySaid?: string;
      /** tg_messages ids the model cited — the only messages that reach the lenta (leak-12). */
      citedMessageIds: string[];
    }
  | { type: 'set_followup'; date: string; note: string }
  | { type: 'mute'; reason: string };

/**
 * Whether the calculation a draft landed was priced FROM our China warehouses
 * (his third set «3») — read off the draft's stored actions, the one record
 * of what the customer was told. Every reader asks this: the landing's zone
 * and note, and the price the VED's answer becomes («💵 Narx yozaman»), which
 * must say the same condition and that the factory leg is extra. `=== true`:
 * an action stored before the flag existed carries none, and none is no.
 */
export function calcFromOurWarehouse(actions: unknown): boolean {
  if (!Array.isArray(actions)) return false;
  return actions.some(
    (a: unknown) =>
      typeof a === 'object' &&
      a !== null &&
      (a as { type?: unknown }).type === 'calc_submit' &&
      (a as { fromOurWarehouse?: unknown }).fromOurWarehouse === true,
  );
}

/**
 * The job was submitted with a destination TAKEN, not said (his «T a», `calc_submit.toCityAssumed`): the VED priced it
 * to Tashkent, and every price that relays the VED's answer must say «Toshkentgacha» (review F2). `=== true`: an action
 * stored before the flag carries none, and none is no.
 */
export function calcDestinationTaken(actions: unknown): boolean {
  if (!Array.isArray(actions)) return false;
  return actions.some(
    (a: unknown) =>
      typeof a === 'object' &&
      a !== null &&
      (a as { type?: unknown }).type === 'calc_submit' &&
      (a as { toCityAssumed?: unknown }).toCityAssumed === true,
  );
}

/**
 * The customer's words a job's destination was read from (`calc_submit.toCitySaid`) — or null: taken, none, or an
 * action stored before the evidence was kept.
 */
export function calcDestinationSaid(actions: unknown): string | null {
  if (!Array.isArray(actions)) return null;
  for (const a of actions as unknown[]) {
    if (typeof a !== 'object' || a === null || (a as { type?: unknown }).type !== 'calc_submit') continue;
    const said = (a as { toCitySaid?: unknown }).toCitySaid;
    if (typeof said === 'string' && said.trim() !== '') return said;
  }
  return null;
}

/** What the card shows of the chat — kept on the draft, so a refresh needs no re-read. */
export interface CardMemory {
  customerLabel: string;
  lastOut: string | null;
  customerLines: string[];
  /**
   * A VED answer's price on the HOLDER's card (SPEC-P2-v2 §2.2, judge hands 11): «🧮 rastamojka: VED 1 234,56 $ ·
   * ustama 10 % → mijozga 1 359 $» — the one place the floor and the rule are printed (law 4: never the ledger, the
   * chat block or any prompt part). Absent = the reply quotes no VED price.
   */
  calcLine?: string;
}

export interface DraftPolicyJson {
  blocks: PolicyResult['blocks'];
  warnings: PolicyResult['warnings'];
  ledger: PolicyResult['ledger'];
  memory: PolicyMemory;
  card: CardMemory;
  /**
   * The newest edit of a burst line the run READ (drafts `burstSeenAt`, ISO; null = none edited then; absent = a draft
   * written before fix pass 5): what `answer_stale` measures the question's burst with when his ✍️ answer comes.
   */
  burstSeenAt?: string | null;
  notes: string[];
  /**
   * What each note IS, parallel to `notes` (stage 1a, K5): the auto layer reads a note by its code, never by its words
   * (auto-send `noteCodesOf`). Absent = a draft written before 1a — read as «notes nobody coded», a machine stop when
   * there are any.
   */
  noteCodes?: NoteCode[];
  /**
   * The reply is a tayyor matn the CODE wrote for a burst the model cannot answer (stage 1a P3, `system-reply.ts`): a
   * voice note, a photo or file, a Pashto message — or (stage 1b P2) a HOLDING line born approved (holding.ts). Absent =
   * the model's own reply. Read two ways (§10): the gate's `systemAck` is ⟨1a⟩'s three ACK reasons ONLY
   * (`SYSTEM_REPLY_REASONS`) — a holding line never meets the gate; «not the model's words» is any mark at all.
   */
  system?: SystemDraftMark;
  /**
   * The code put the honest line in front of the model's reply, or wrote it alone (stage 1a P3, run `withBotAnswer` —
   * the customer asked whether we are a bot). A tayyor matn like `system`: the gate holds a Persian or Chinese one for
   * his ✅ (`ready_text_unapproved`, J27). Absent = no honest line.
   */
  honestLine?: true;
  /**
   * A forcing rule put this question to him — rail's price, or the flight's address (spec SPEC-P1-v2 §2.2, run
   * `withRailRule` / `withAviaQuestion`): his answer goes verbatim through ✏️, so the card draws no «✍️ Savolga javob».
   * Absent = the model asked it itself (or no question at all).
   */
  forcedQuestion?: ForcedQuestion;
  /**
   * «✏️ O‘zgartirish» pressed: WHO is changing the words, and until when his press holds the draft for him (ISO;
   * hand.ts — the bot's own wait, half an hour). `on: 'page'`: the box is open on the AI page, so the bot waits for
   * no text and no line may send them to it. Read only while the draft is `editing`. Absent on one opened before stage
   * 1b: then nobody is held, as before.
   */
  editing?: { by: string; until: string; on?: 'page' };
  /**
   * Whose words the draft holds now: a person typed them — ✏️ in the bot, the page's box, a 💵 price — `by` whom and
   * when (ISO). Written in the statement that places the words (decide `submitOwnText`, calc-loop
   * `priceDraftFromText`), read through hand.ts `placedWords` alone: the AI's number has two people, and until this
   * mark only the audit log knew which of them a card was quoting. Absent = the AI's own words, or a person's from
   * before the mark: those name nobody and hold nobody.
   */
  ownText?: { by: string; at: string };
  /**
   * «✍️ Savolga javob» pressed: the draft is `editing`, waiting for his answer from `since` until `until` (ISO) —
   * §2.2. An `ownerAnswer` older than `since` belongs to an earlier press. `by`: who pressed (stage 1b — the AI's
   * number has two people; absent on a wait opened before it).
   */
  answering?: { since: string; until: string; by?: string };
  /**
   * His answer to the question as he typed it into the bot (§2.2) — a key no sender reads (decideDraft sends
   * `finalBody ?? proposedBody`): the redraft's instruction and the «📌/👤» offer under the acknowledgement.
   */
  ownerAnswer?: OwnerAnswer;
  /**
   * This draft is the AI's redraft of his ✍️ answer to `questionDraftId` (§2.2) — or, since stage 1b P2, of his answer
   * to the AI's question `caseId` (a case, never a draft: `questionDraftId` is then ''): what the auto layer asks of
   * it — the personal bits his answer named (`owner_personal`), the line the question answered (`answer_stale`) and
   * whether his answer held a figure (`owner_figure`).
   */
  fromAnswer?: AnswerMark;
  /**
   * A confirmed lesson is rewriting this reply («📝 Tuzatish» on a card still waiting for his ✅, spec SPEC-P1-v2
   * §3.4): the mark the rewrite must find to supersede it, and the moment it was queued (ISO) — the sweep hands a
   * rewrite that never came back in words. A newer lesson on the same card writes its own over it.
   */
  lessonRedraft?: { lessonId: string; at: string };
  /**
   * This draft is the AI's rewrite of `draftId` after a lesson (§3.4) — its card says so while the words are the
   * machine's, and `by` is whose lesson it was (absent on a rewrite from before stage 1b).
   */
  fromLesson?: { lessonId: string; draftId: string; by?: string };
  /**
   * The lessons the run that wrote this draft read (§3.7): a digest of the set and its newest lesson, so the rate
   * before and after a lesson can be read off the drafts. Absent = the run read none.
   */
  lessons?: LessonSetMark;
  /**
   * The reply a `calc_answer` run wrote on the VED's answer (SPEC-P2-v2 §2.3) — K2's week-long anchor clock and K1's
   * forgiven head read it (anchor-clock, outbox-store `chatFacts`). Absent = an ordinary reply.
   */
  /** `corrects`: the told quote this reply apologises for (stage 4 P4, `agent_quotes.id`). */
  calcAnswer?: { requestId: string; corrects?: string };
  /**
   * The reply HIS answer to an AI question made (stage 1b P2, a `case_answer` run — case-answer-job): which case it
   * relays, and whether the case's holding line went to the customer (`week`). K2's anchor clock gives the week only
   * then, and K1's forgiven head reads the mark either way (anchor-clock, outbox-store `chatFacts`). Carried into a
   * rewrite of the reply (his ✍️ answer to its forced question, his 📝 lesson). Absent = no case relayed.
   */
  caseRelay?: CaseRelayMark;
  /**
   * The reply is a card number carried exactly as a person typed it (stage 3a P2, judged L8): no model wrote or read it,
   * and no rule about the machine's figures applies — the pair's ✅ is the check, every time. Code alone sets it.
   */
  verbatim?: true;
  /**
   * What the reply settled on the card once it was SENT (SPEC-P2-v2 §2.4, §3.2; after-sent.ts) — the after-sent job's
   * last step writes it: its absence on a sent row is what the sweep's net re-queues. `offer` = the holder's card lines
   * («💳 Kartaga yozildi: 1 359 $» or why not), `stage` = the stage step's outcome code (for the record). Since stage 1b
   * one job runs per PART that went, so the mark grows part by part (`AfterSentMark.parts`).
   */
  afterSent?: AfterSentMark;
  /**
   * The turn's parts when it is MORE than one plain message (stage 1b P1, turn.ts): two or three prose parts, or a
   * part the code appended (`block`, `holding`). `proposed_body` is always these JOINED (`joinParts`), so every reader
   * that knows nothing of parts reads the turn it always read; the card, the press digest and the approval's outbox
   * rows read them through `partsOf`, which trusts them only while they still make the body. Absent = one prose part
   * — every draft written before 1b, and every one-message turn after it.
   */
  parts?: TurnPart[];
  /**
   * Since when this customer has waited for a PERSON (ISO): the first card nobody answered, when this draft only took
   * its place because he wrote again. The deputy's fifteen minutes are the customer's (escalate.ts), and counted from
   * each draft's own writing they began anew with every «Alo?». Written by `createDraft` alone. Absent = his wait began
   * with this card.
   */
  waitingSince?: string;
  /**
   * What a PERSON had placed on the card this draft took the place of, and what never reached the customer (third
   * check, P3): whose it was (null — placed before anybody recorded it), their words or their 💵, and the text. Each
   * copy says it to its own reader (card-io `notesOf`), and it goes on to the next card the machine writes until a
   * person decides one (drafts `lostWordsOf`). Written by `createDraft` alone.
   */
  lostWords?: { by: string | null; kind: 'words' | 'price'; text: string };
  /**
   * The line whose question this reply answers (a Telegram message id), once the reply's anchor has moved past it
   * (third check, R1 — waiting-reply.ts `moveWaitingReply`: the customer wrote on, and the run that read it found
   * nothing to answer). An edit or a deletion of THAT line still ends the reply, however far the chat has been read
   * since (decide `chatMoved`, outbox-store `chatFacts`). Absent = the anchor itself is the question.
   */
  asked?: string;
  /**
   * This reply's forced question for the flight's address was the CUSTOMER's own (third check, D3; run `withAviaRule`,
   * `withStandingAvia`): he asked where to send the cargo, and the reply under the question only promises the address. So
   * a bare ✅ — the words as they stand — does not answer it (record `standingAviaQuestion`). Absent: nobody asked — a
   * flight merely quoted — and his ✅ on that card is the end of the question.
   */
  aviaOwed?: true;
  /**
   * The flight's address is still waited for by this customer while this reply goes by itself (third check, D1; run
   * `withStandingAvia`): the question in its own words, since when (ISO), and whether the customer asked it (`aviaOwed` of
   * the card that did). It holds nothing back; the card says it (card-io) and the pair are reminded (avia-waits.ts).
   */
  aviaWaits?: { question: string; since: string; owed: boolean };
}

/**
 * The after-sent job's record on its draft (§2.4, §3.2). Since stage 1b the job runs once per outbox row — per PART of a
 * turn — and each run merges into this one mark (after-sent.ts `mergeMark`): the offer lines of every part, in order, each
 * once; the stage ONCE, by the run that finds the turn settled.
 */
export interface AfterSentMark {
  /** ISO — when the job first wrote this mark. */
  at: string;
  offer: string[];
  /** The stage step's outcome code — absent while the turn has not settled (a later part still on its way). */
  stage?: string;
  /**
   * The parts (`agent_outbox.part_no`) whose `sent` the job has recorded. Absent on a mark written before 1b: that reply
   * was ONE row and its mark recorded everything — the part and the stage.
   */
  parts?: number[];
}

export type ForcedQuestion = 'rail' | 'avia';

/**
 * Every note a reply's card may carry, by what it says (stage 1a, K5) — one code per writer, so the gate can free the
 * one note that only informs him (`late`, auto-gate `EYE_ONLY_NOTES`) while every note that names something he must
 * decide keeps the reply his. A writer with no code here cannot write a note: `tests/unit/agent-note-codes.test.ts`
 * reads every writer under `agent/`.
 */
export const NOTE_CODES = [
  /** card `lateNote` — the customer waited past `LATE_CARD_MS` before the card was written. */
  'late',
  /** run `validateActions` — a job below the truck's minimum is never landed. */
  'calc_below_minimum',
  /** …a job whose checklist was not complete. */
  'calc_incomplete',
  /** …a second job beside one still open in this chat. */
  'calc_open',
  /** …a follow-up date that is not a real day within 60 days. */
  'followup_bad',
  /** run `railNote` — rail was asked in the chat; the price is his. */
  'rail',
  /** the website table and /admin/tarif disagree — the truck price was not said. */
  'tariff_mismatch',
  /** run `CALC_PRICE_UNSAID` — the VED answered and the reply states no price the tool made. */
  'calc_price_unsaid',
  /** run `CALC_PRICE_MANY` — several jobs' VED prices were offered to one reply. */
  'calc_price_many',
  /** run `ANSWER_STILL_HIS` — a forcing rule turned his answer's redraft back into a question. */
  'answer_still_his',
  /** calc-submit — a calculation of this cargo within 14 days: his ✅ opens a new request. */
  'calc_recent',
  /** calc-submit — a file in the job's window was not kept: the VED will not get it. */
  'calc_file',
  /** calc-loop — his 💵 price draft: the price goes to the customer only, nothing to the deal card. */
  'price_only_customer',
  /** drafts `createDraft` — the card took the place of words or a price a person had placed, and they did not go. */
  'own_words_replaced',
  /** auto-send `autoPlanFor` — the reply made of his ✍️ answer waits for a ✅: the customer wrote on meanwhile. */
  'answer_stale',
  /** run `PRICE_CORRECTION_NOTE` — the reply takes back a price the customer was told: a person taps it. */
  'price_correction',
] as const;

export type NoteCode = (typeof NOTE_CODES)[number];

/** The bursts a tayyor matn answers (stage 1a P3): a voice note, a kept photo or file, Pashto — and «menga yozmang» (stage 8 P1). */
export const SYSTEM_REPLY_REASONS = ['voice', 'media', 'pashto', 'stop'] as const;

export type SystemReplyReason = (typeof SYSTEM_REPLY_REASONS)[number];

/**
 * Every mark a draft the CODE wrote may carry in `policy.system` (stage 1b P2): ⟨1a⟩'s three ACK reasons and the
 * holding line (`'holding'`, holding.ts — born approved, so it meets no gate and no person), and stage 1c's message that
 * carries a new code and our address (`'closing'`, open-code.ts — born of a person's tap).
 */
export const SYSTEM_DRAFT_MARKS = [...SYSTEM_REPLY_REASONS, 'holding', 'closing'] as const;
export type SystemDraftMark = (typeof SYSTEM_DRAFT_MARKS)[number];

export interface OwnerAnswer {
  text: string;
  /** ISO — when the bot took it. */
  at: string;
  /** His message in the bot chat — the run's source key (`answer:<draft>:<message>`). */
  messageId: number;
  /** Who answered (stage 1b: the AI's number has two people) — absent on an answer from before it. */
  by?: string;
}

/**
 * A COLLEAGUE gave the answer — somebody asked by the case's route, not the pair (stage 3a P2, judged L4). Judged when
 * the relay is written and again when it is about to go by itself.
 */
export interface ColleagueMark {
  topic: AgentTopic;
  /** The answer speaks of the customer's own cargo or money (routing `speaksOfTheirs`): only a proven chat hears it. */
  theirs: boolean;
  /** It names the flight, one of our addresses, a hand-over or another city — the pair reads it first (run `answerForPair`). */
  forPair: boolean;
}

export interface AnswerMark {
  /** Present when the answer is a colleague's; absent for the pair's own, and for every answer of stage 1b. */
  colleague?: ColleagueMark;
  /** The question draft his ✍️ answer answered (§2.2) — '' when the question was a case (`caseId`), never a draft. */
  questionDraftId: string;
  /**
   * The AI's question his answer answered (stage 1b P2, `agent_cases.id`), the relay's case — absent on a ✍️ answer to
   * a question draft. The `question*` fields below are then the CASE's: its anchor, and how far the run that opened it
   * had seen its burst (`agent_cases.burst_seen_at`) as both the edit it was drafted over and the moment it was read.
   */
  caseId?: string;
  /** Who gave the answer — the card says «sizning javobingiz» to nobody else (card-reader.ts). Absent = unrecorded. */
  by?: string;
  /** The customer line the question answered (`agent_drafts.anchor_tg_message_id`), a bigint as text. */
  questionAnchor: string;
  /**
   * The edit of that line the QUESTION was drafted over (`agent_drafts.anchor_edited_at`, ISO; null = none): an
   * edit later than it — made while he was answering — is a line he never answered (`answer_stale`).
   */
  questionAnchorEditedAt: string | null;
  /**
   * How far the QUESTION's run had seen its burst (owner-answer-job `questionSeenAt`: the newest edit of a burst line
   * it read, ISO — its `created_at` for a question written before fix pass 5; null = no line edited when read, or a
   * mark written before fix pass 3 — any edit reads as later): a line of the question's burst edited or deleted after
   * it is a line he never answered.
   */
  questionDraftedAt: string | null;
  /** What `ownerPersonalOf` found in his answer — another customer, or this chat's code to a chat not proven. */
  personal: string[];
  /**
   * His answer held a figure — a digit, a number in words, a Chinese numeral (`answerHoldsFigure`): the reply made of
   * it always comes back to him as a card (`owner_figure`, his Q2 a ⭐), whoever vouched for the figure it states.
   */
  figures: boolean;
}

