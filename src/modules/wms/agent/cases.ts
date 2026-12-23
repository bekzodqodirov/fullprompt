import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, not, or, sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { violatedUnique } from '../../platform/db/errors';
import { agentCases, agentConversations, agentDrafts } from '../../platform/db/schema';
import { agentEngineReadyOn, agentInboxReady } from './config';
import { isAgentTopic, type AgentTopic } from './designations';
import { statesMoney } from './lesson-money';
import { CANCELLED_BY_HOLDER, OUTBOX_TOLD, OUTBOX_UNSETTLED, OUTBOX_WAITING, partKindSql } from './outbox-parts';
import { personWroteSql } from './person-wrote';
import { answeredByColleague, caseRoutedSql, climbRoutes, closeRoutes, openRoutesOf, reopenRoutes, routeHoldersOf } from './routes';
import { seatSpeakers } from './speakers';
import { OUTBOX_GOING } from './today';

/**
 * The ONE writer of `agent_cases` (0159; stage 1b §4.2): a question the machine puts to a PERSON lives here, beside
 * the reply — the reply draft goes on (with a holding line) while the case waits for his answer, up to a week. Every
 * later stage opens its cases through this file (3a's complaint and hand-over, stage 2's second «noto‘g‘ri»), so the
 * rules of a case — one open per key per chat, no money in the question, the engine's probe first — are stated once.
 *
 * The kinds the code may WRITE: 1b writes `question`, 1c's act ledger `act`, and stage 3a took the two 0159 had
 * reserved for it — `complaint` (P5) and `handover` (P3). `tests/unit/agent-engine-reserved.test.ts` holds this list
 * against the database's CHECK. Only a `question` is answered by words that go to the customer (`storeCaseAnswer`) and
 * settled by a person's own line (`closeCasesPersonAnswered`): the other three end by their own doors.
 */
export const CASE_KINDS = ['question', 'act', 'complaint', 'handover'] as const;
export type CaseKind = (typeof CASE_KINDS)[number];

/**
 * Every way a case moves, each with its one writer below:
 *   `open` → `answered` — he wrote an answer (`answerCase`: his ✍️ on the card, or a swipe-reply to it);
 *   `answered` → `relayed` — a reply draft carried it (`markCaseRelayed`, inside `createDraft`'s transaction);
 *   `answered` → `open` again — no reply could be written from it, or its job died (`reopenAnsweredCase`); or
 *     → `cancelled`, when a newer run already opened the same question in the same chat (one open per key);
 *   `relayed` → `answered` again — the reply died before it reached the customer (`takeRelayBack`): the answer is kept
 *     and goes once more, or he is told; `relayed` → `closed`, when a person has written there himself (`closeRelayedCase`);
 *   `open` | `answered` → `closed` — 🙋 took the chat (`closeCasesOfTakenChat`): a person speaks now;
 *   `open` → `closed` — a person of ours wrote to the customer himself after he asked (`closeCasesPersonAnswered`);
 *     `answered` → `closed` — the same, where the answer could not go under that person's line (`closeAnsweredByHand`);
 *   `open` → `expired` — a week and nobody answered (`expireUnansweredCases`); `answered` → `expired` — the customer's
 *     last line outgrew the run's clock before a reply could be written (`expireAnsweredCase`).
 * `relayed` is «a reply was written from it», never «he has read it»: what became of that reply is read off the reply
 * (`RELAY_END`), and one that never went is put right by `case-relay.ts` — a person's answer reaches the customer, or
 * somebody is told (review SEND-2).
 */
export const CASE_STATUSES = ['open', 'answered', 'relayed', 'closed', 'expired', 'cancelled'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** The column's own bound (`agent_cases_question_check`). */
export const CASE_QUESTION_MAX = 500;

export type CaseQuestionRefusal = 'question_empty' | 'question_too_long' | 'question_money';

/**
 * Whether a question may go to a person as written. Law 4 binds every AI card (the contract's rule list): a case
 * card is drawn for the supervisor pair, money-free BY CONSTRUCTION, so a question that STATES money is refused here
 * rather than masked later — the model rewrites it without the figure (the person reads prices in the chat itself;
 * a measure — kub, kg, kun — may stay). Two readers, either refusing (fail-closed, the plan's §4 P2 rule) — ONE
 * sentence, `statesMoney` (lesson-money.ts), which the record's notes ask too: the lessons' money reader (`lessonShapeRefusal`, the one his «📝 Tuzatish» answers to — figures by kind, spelled
 * numerals in six languages, «сотку», «kubiga 120 dan») and a currency named anywhere beside a numeral anywhere
 * (`namesCurrency` ∧ `holdsNumeral`, whole text — wider than the per-sentence reader on purpose). A currency word
 * with no figure («necha dollar?», «so‘mda to‘laydimi?») states no money and goes.
 */
export function caseQuestionRefusal(question: string): CaseQuestionRefusal | null {
  const q = question.trim();
  if (q.length === 0) return 'question_empty';
  if ([...q].length > CASE_QUESTION_MAX) return 'question_too_long';
  if (statesMoney(q)) return 'question_money';
  return null;
}

/**
 * A question folded for its key: NFKC, lower case, every run of white space one space. Two runs that ask the same
 * thing in different spacing open ONE case (no second card, no second holding line); two different questions open
 * two. Local on purpose — `loop.ts`'s fold lives beside the notifications and a case key must not import them.
 */
export function foldQuestion(question: string): string {
  return question.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/**
 * The case key of a model's question: per CHAT (the unique index carries the chat), never per run — a second run
 * that asks the same while the first still waits finds the waiting case (its card is not drawn twice). DELIBERATE
 * deviation from the plan's «run id + folded question» (recorded in its «As built» and in DECISIONS): keyed by the
 * run, a burst answered twice would put the same question in front of him twice.
 */
/** A chat has ONE complaint open at a time, whatever words it came in (P5 opens by the same key). */
export const COMPLAINT_DEDUPE_KEY = 'complaint';

export function questionDedupeKey(question: string): string {
  return `q:${createHash('md5').update(foldQuestion(question)).digest('hex')}`;
}

export interface OpenCaseInput {
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
  kind: CaseKind;
  topic: AgentTopic;
  question: string;
  /** The customer line the asking run answered. */
  anchorTgMessageId: bigint;
  /** The newest customer line the asking run READ (the stale-answer rule). */
  burstSeenAt: Date | null;
  runId: string | null;
  dedupeKey: string;
}

export type OpenCaseRefusal = 'server_behind' | CaseQuestionRefusal | 'bad_input' | 'busy';

export type OpenCaseOutcome =
  | { ok: true; caseId: string; created: boolean }
  | { ok: false; refusal: OpenCaseRefusal };

/**
 * Open a case — or find the one already open under the same key in the same chat (`created: false`). Safe inside a
 * transaction: the probe asks the caller's handle (#714) and the INSERT's conflict is DO NOTHING, which aborts
 * nothing. The order of the two statements is the race's answer: a concurrent open either commits first (our insert
 * does nothing and the read finds it) or not at all; one that was ANSWERED between our insert and our read leaves no
 * open row, and the second insert opens the next case.
 */
export async function openCase(input: OpenCaseInput, handle: Db | Tx = db): Promise<OpenCaseOutcome> {
  if (!(await agentEngineReadyOn(handle))) return { ok: false, refusal: 'server_behind' };
  const refusal = caseQuestionRefusal(input.question);
  if (refusal) return { ok: false, refusal };
  if (!isAgentTopic(input.topic) || !CASE_KINDS.includes(input.kind)) return { ok: false, refusal: 'bad_input' };
  if (input.dedupeKey.length < 1 || input.dedupeKey.length > 200) return { ok: false, refusal: 'bad_input' };
  const question = input.question.trim();
  for (let attempt = 0; attempt < 2; attempt++) {
    const inserted = await handle
      .insert(agentCases)
      .values({
        managerUserId: input.managerUserId,
        peerId: input.peerId,
        clientId: input.clientId,
        leadId: input.leadId,
        kind: input.kind,
        topic: input.topic,
        question,
        anchorTgMessageId: input.anchorTgMessageId,
        burstSeenAt: input.burstSeenAt,
        runId: input.runId,
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing()
      .returning({ id: agentCases.id });
    if (inserted[0]) return { ok: true, caseId: inserted[0].id, created: true };
    const [open] = await handle
      .select({ id: agentCases.id })
      .from(agentCases)
      .where(
        and(
          eq(agentCases.managerUserId, input.managerUserId),
          eq(agentCases.peerId, input.peerId),
          eq(agentCases.dedupeKey, input.dedupeKey),
          eq(agentCases.status, 'open'),
        ),
      )
      .limit(1);
    if (open) return { ok: true, caseId: open.id, created: false };
  }
  return { ok: false, refusal: 'busy' };
}

/**
 * ONE QUESTION over an open case (the review of the fixes): is the customer still OWED the sentence that somebody is
 * checking? Four readings answer it, for the run before and after its reply (holding `chatOpenCases`) and for the
 * line's own write under its lock:
 *   told  (`caseLineToldSql`)      → no: he has read it, or is being given it this second;
 *   by hand (`casePersonWroteSql`) → no: a person of ours has written to him since he asked — and the question itself
 *                                    is settled (`closeCasesPersonAnswered`);
 *   otherwise yes, on his NEWEST line — and a row that only WAITS on an older one (`caseLineWaitingOnSql`) is taken
 *                                    back by whoever writes it there (outbox-parts `withdrawWaitingLoneLines`).
 * `told` is asked of the CHAT and not of the draft the case points at: one sentence answers for every question that
 * stood when it went, whichever of them its draft was written for. A line on a message OLDER than the question told
 * the customer nothing about it.
 */
export const caseLineToldSql = sql<boolean>`EXISTS (
  SELECT 1 FROM agent_outbox o
   WHERE o.manager_user_id = ${agentCases}.manager_user_id AND o.peer_id = ${agentCases}.peer_id
     AND o.answers_tg_message_id >= ${agentCases}.anchor_tg_message_id
     AND ${partKindSql(sql.raw('o'))} = 'holding'
     -- «Raqamingizni berdim» (3a P3) is about the call, not about what he asked.
     AND NOT EXISTS (SELECT 1 FROM agent_drafts s WHERE s.id = o.draft_id AND s.policy ->> 'line' = 'handover')
     AND o.status IN (${sql.join(OUTBOX_TOLD.map((s) => sql`${s}`), sql`, `)}))`;

/** The customer line the case's own holding row still WAITS to answer — text (a bigint), null when none waits. */
export const caseLineWaitingOnSql = sql<string | null>`(
  SELECT max(o.answers_tg_message_id)::text FROM agent_outbox o
   WHERE o.draft_id = ${agentCases}.holding_draft_id
     AND ${partKindSql(sql.raw('o'))} = 'holding'
     AND o.status IN (${sql.join(OUTBOX_WAITING.map((s) => sql`${s}`), sql`, `)}))`;

/**
 * The line was written and DIED in the queue — cancelled, too old, refused by Telegram — with no other row of that
 * draft on its way (review SEND-4). Not when a PERSON took it back (`CANCELLED_BY_HOLDER`): he has seen the sentence
 * and said no to it. That is all `last_error` is asked for. «Somebody has answered him meanwhile» is asked of the chat
 * (`casePersonWroteSql`) and never read off the reason: a line the AI's own relay of ANOTHER question went past dies of
 * a name of its own (`agent_replied`) and is owed still, and a person can write after a row had died of anything. A turn
 * whose words he replaced with ✏️ has no holding row at all, and is not this.
 */
export const caseLineDiedSql = sql<boolean>`(EXISTS (
  SELECT 1 FROM agent_outbox o
   WHERE o.draft_id = ${agentCases}.holding_draft_id
     AND ${partKindSql(sql.raw('o'))} = 'holding'
     AND o.status IN ('cancelled', 'expired', 'failed'))
  AND NOT EXISTS (
  SELECT 1 FROM agent_outbox o
   WHERE o.draft_id = ${agentCases}.holding_draft_id
     AND ${partKindSql(sql.raw('o'))} = 'holding'
     AND (o.status IN (${sql.join(OUTBOX_GOING.map((s) => sql`${s}`), sql`, `)}) OR o.last_error = ${CANCELLED_BY_HOLDER})))`;

/** A person of ours has written in the case's chat since the customer asked (person-wrote.ts — the one sentence for it). */
export const casePersonWroteSql = personWroteSql({
  manager: sql`${agentCases}.manager_user_id`,
  peer: sql`${agentCases}.peer_id`,
  afterTg: sql`${agentCases}.anchor_tg_message_id`,
  afterAt: sql`${agentCases}.asked_at`,
});

/**
 * Was the customer TOLD we are asking — the case's holding line sent, or perhaps sent? Asked by the relay job
 * (case-answer-job.ts) as it writes the reply carrying his answer: that reply keeps the week (`policy.caseRelay.week`,
 * anchor-clock.ts) only when the customer reads «javobini shu yerga yozaman» — else it answers within the ordinary 24
 * hours, as any reply does. A line still waiting to go is not told yet (review SEND-5): the week was once given on it,
 * and the line could die in the queue with the reply left free to go days later to somebody who was told nothing.
 */
export async function caseCustomerTold(caseId: string, handle: Db | Tx = db): Promise<boolean> {
  const [row] = await handle
    .select({
      told: sql<boolean>`EXISTS (
        SELECT 1 FROM agent_outbox o
         WHERE o.draft_id = ${agentCases}.holding_draft_id
           AND ${partKindSql(sql.raw('o'))} = 'holding'
           AND o.status IN ('sent', 'unknown'))`,
    })
    .from(agentCases)
    .where(eq(agentCases.id, caseId))
    .limit(1);
  return row?.told === true;
}

/**
 * Several cases of one chat locked in ONE order, their ids' (review DATA-3): a holding line's write took the newest
 * question first and a 🙋 closed them oldest first, so the two could wait for each other until postgres ended one —
 * the press, or the line. Every writer of more than one case goes through here before it writes.
 */
export async function lockCases(tx: Tx, caseIds: readonly string[]): Promise<void> {
  if (caseIds.length === 0) return;
  await tx.select({ id: agentCases.id }).from(agentCases).where(inArray(agentCases.id, [...caseIds])).orderBy(asc(agentCases.id)).for('update');
}

/**
 * Point cases at the draft that carries their holding line (§4.2: one line per case). Two callers: the holding line's
 * own draft (`holding.ts queueHoldingLine` — its case was locked and re-read `open` in that very transaction, so
 * nothing is asked again; the other open cases the same line answers for are pointed `openOnly`) and the reply draft a
 * line rode on as its last part (`drafts.ts createDraft` — a case may have been answered since the run read it, so
 * only an OPEN case is pointed: the line still goes, it was written for a question that stood when it was asked, and
 * an answered case's clock no longer needs it).
 *
 * Never OFF a draft whose own line the customer was TOLD (`OUTBOX_TOLD`): the case keeps pointing at the draft that
 * really told him, so the week (`caseCustomerTold`) and its card read what happened. A line that only waits is no
 * reason to stay: the newer draft answers his newest line, and the older row is taken back in the same transaction
 * (outbox-parts `withdrawWaitingLoneLines`) or — the last part of a reply he pressed — is ended by the pump, whichever
 * of the two replies goes first: the other is no longer the newest word in the chat, so he reads the sentence once.
 */
export async function pointCaseHolding(
  tx: Tx,
  caseIds: readonly string[],
  draftId: string,
  opts: { openOnly: boolean },
): Promise<void> {
  if (caseIds.length === 0) return;
  await lockCases(tx, caseIds);
  await tx
    .update(agentCases)
    .set({ holdingDraftId: draftId })
    .where(
      and(
        inArray(agentCases.id, [...caseIds]),
        opts.openOnly ? eq(agentCases.status, 'open') : undefined,
        sql`NOT EXISTS (
          SELECT 1 FROM agent_outbox o
           WHERE o.draft_id = ${agentCases}.holding_draft_id
             AND ${partKindSql(sql.raw('o'))} = 'holding'
             AND o.status IN (${sql.join(OUTBOX_TOLD.map((s) => sql`${s}`), sql`, `)}))`,
      ),
    );
}

/**
 * The once-only claim of a case's CARD (`carded_at`): the asking run takes it beside its reply, the minute sweep when
 * the run did not (a run that died between the case and its card) — one card per case, never two. True when this
 * caller holds the claim; a case no longer open is never carded (nobody is asked a question already answered).
 * `refusal`: why no holding line was written for it (`told_refusal`) — one fact with the card that says so.
 */
export async function claimCaseCard(tx: Tx, caseId: string, now: Date, refusal: string | null = null): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ cardedAt: now, toldRefusal: refusal })
    .where(and(eq(agentCases.id, caseId), isNull(agentCases.cardedAt), eq(agentCases.status, 'open')))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * The once-only claim of a case's SECOND call (`escalated_at`) — what `agent_drafts.owner_reminded_at` is for a draft:
 * on the seat that climbs, its card going to the deputy too (escalate.ts, his 5 b); on an account that does not, the
 * one half-hour reminder (jobs `remindOwnerQuestions`, his 14). Never both for one case: an account either climbs or
 * is reminded (`escalatingSeat`). True when this caller holds the claim; only a carded, open case is called again.
 */
export async function claimCaseEscalation(tx: Tx, caseId: string, now: Date): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ escalatedAt: now })
    .where(
      and(
        eq(agentCases.id, caseId),
        isNull(agentCases.escalatedAt),
        eq(agentCases.status, 'open'),
        sql`${agentCases.cardedAt} IS NOT NULL`,
      ),
    )
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * The same second call for a case that goes by ROUTES (stage 3a, judged P1-1): the head and the deputy together, once.
 * It asks no card first — a question whose people could not be reached at all climbs before anybody was carded — and
 * stamps the case's card if nobody had, so no other select reads it as «its run died».
 */
export async function claimRoutedEscalation(tx: Tx, caseId: string, now: Date): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ escalatedAt: now, cardedAt: sql`coalesce(${agentCases.cardedAt}, ${now.toISOString()}::timestamptz)` })
    .where(and(eq(agentCases.id, caseId), isNull(agentCases.escalatedAt), eq(agentCases.status, 'open')))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * Why no holding line was written, kept on a case whose card has not gone yet: by routes the card may be tomorrow
 * morning's, and it must still say that the customer was told nothing.
 */
export async function noteToldRefusal(caseId: string, refusal: string): Promise<void> {
  await db.update(agentCases).set({ toldRefusal: refusal }).where(and(eq(agentCases.id, caseId), eq(agentCases.status, 'open')));
}

/**
 * The half-hour reminder's claim over CASES (his 14, beside the drafts' own in jobs `remindOwnerQuestions`): every
 * open, carded case asked before `cutoff` and not yet called again — on every account but the one whose cards climb
 * (`exceptManager`: the seat, which the deputy's copy calls instead). One statement, so two sweeps at once claim each
 * case once — locked in `lockCases`' order, like every write of more than one case (review DATA-3): without it the claim
 * took them as the table lay, and a 🙋 closing the same chat's cases in their ids' order could wait for it while it waited
 * for the 🙋. One somebody is writing to this second is next minute's. Returns what it claimed, for the reminder's count
 * and the chat its notice names.
 */
export async function claimCaseReminders(
  cutoff: Date,
  exceptManager: string | null,
): Promise<{ managerUserId: string; peerId: bigint; askedAt: Date }[]> {
  // A case that went to its topic's people has its own climb (case-route-job.ts), and this claim is that climb's column.
  const inbox = await agentInboxReady();
  return db
    .update(agentCases)
    .set({ escalatedAt: sql`now()` })
    .where(
      inArray(
        agentCases.id,
        db
          .select({ id: agentCases.id })
          .from(agentCases)
          .where(
            and(
              eq(agentCases.status, 'open'),
              // A complaint calls by its own clock (`claimComplaintReminder`, stage 3a P5).
              ne(agentCases.kind, 'complaint'),
              isNull(agentCases.escalatedAt),
              sql`${agentCases.cardedAt} IS NOT NULL`,
              lt(agentCases.askedAt, cutoff),
              exceptManager === null ? undefined : ne(agentCases.managerUserId, exceptManager),
              inbox ? not(caseRoutedSql) : undefined,
            ),
          )
          .orderBy(asc(agentCases.id))
          .for('update', { skipLocked: true }),
      ),
    )
    .returning({ managerUserId: agentCases.managerUserId, peerId: agentCases.peerId, askedAt: agentCases.askedAt });
}

/** The column's own bound (`agent_cases_answer_check`) — Telegram's own limit on one message. */
export const CASE_ANSWER_MAX = 4096;

/**
 * A fresh answer TOKEN (`agent_cases.answer_message_id`), minted by the door for every answer it stores: a positive
 * 62-bit random number. Never the Telegram message id the answer came in — a bot message id is counted per CHAT, so
 * the supervisor's and the deputy's answers to one case could carry the same number, and the second would be taken
 * for the first's duplicate (the run's source key) or relay under its pin. The page's answer (no message at all)
 * mints the same way, so one door's token can never be mistaken for the other's. The message itself is the audit's.
 */
export function mintAnswerToken(): bigint {
  const n = randomBytes(8).readBigUInt64BE() & ((1n << 62n) - 1n);
  return n === 0n ? 1n : n;
}

/**
 * The case as stored — the one read the bot door and the relay job take of it. Null when there is none, or when the
 * engine's tables are not there yet (a card can outlive a rolled-back release; its press must not 42P01).
 */
export async function readCase(caseId: string, handle: Db | Tx = db): Promise<typeof agentCases.$inferSelect | null> {
  if (!(await agentEngineReadyOn(handle))) return null;
  const [row] = await handle.select().from(agentCases).where(eq(agentCases.id, caseId)).limit(1);
  return row ?? null;
}

/**
 * His answer to an open case: `open` → `answered` by compare-and-set, the answer and its TOKEN (`mintAnswerToken`)
 * stored beside him. The relay (`lockCaseForRelay`) and the run's source key (`case:<id>:<token>`) are pinned on the
 * token, so a job still running for an EARLIER answer of a case that was reopened and answered again finds the token
 * moved and writes nothing, and the new answer's job is not taken for a duplicate.
 * Null when the case is no longer open (the other of the pair answered a moment earlier, 🙋 closed it, the week ran
 * out) — or when the text cannot be stored; the caller refuses those in words first (`storeCaseAnswer`). No
 * `carded_at` is asked: an answer is an answer wherever he typed it.
 *
 * The places other people held in the case close with it (0165, `closeRoutes`) — in this transaction, or the inbox would
 * go on asking three people a question the fourth has answered.
 */
export async function answerCase(
  caseId: string,
  answer: { by: string; text: string; token: bigint; now: Date },
  handle: Db | Tx = db,
): Promise<{ managerUserId: string; peerId: bigint; question: string } | null> {
  const text = answer.text.trim();
  if (text.length === 0 || [...text].length > CASE_ANSWER_MAX) return null;
  return handle.transaction(async (tx) => {
    const [row] = await tx
      .update(agentCases)
      .set({ status: 'answered', answeredAt: answer.now, answeredBy: answer.by, answer: text, answerMessageId: answer.token })
      .where(
        // A complaint is closed, never answered: its decision is the pair's own note (`saveComplaintDecisionInTx`), and
        // an `answered` row is what the relay writes to the customer from.
        and(eq(agentCases.id, caseId), eq(agentCases.status, 'open'), notInArray(agentCases.kind, ['complaint', 'handover'])),
      )
      .returning({ managerUserId: agentCases.managerUserId, peerId: agentCases.peerId, question: agentCases.question });
    if (!row) return null;
    await closeRoutes([caseId], answer.now, { answeredBy: answer.by }, tx);
    return row;
  });
}

/**
 * The relay's lock, inside `createDraft`'s transaction AFTER the chat's live draft (the order 🙋's `takeChatInTx`
 * takes them in, drafts first): the case still `answered` with THIS answer's token, in THIS chat. False → no draft is
 * written (`question_gone`): he answered again (the newer token's own job relays it), 🙋 closed it, or the net reopened
 * it. The case row alone is locked, so a wait ends in postgres re-checking this very WHERE on the row it waited for
 * (one table, no join to lose — #1585).
 */
export async function lockCaseForRelay(
  tx: Tx,
  caseId: string,
  pin: { answerMessageId: bigint; managerUserId: string; peerId: bigint },
): Promise<boolean> {
  const [row] = await tx
    .select({ id: agentCases.id })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.id, caseId),
        eq(agentCases.status, 'answered'),
        eq(agentCases.answerMessageId, pin.answerMessageId),
        eq(agentCases.managerUserId, pin.managerUserId),
        eq(agentCases.peerId, pin.peerId),
      ),
    )
    .for('update');
  return row !== undefined;
}

/** The relay itself, in the transaction that wrote the reply carrying his answer: `answered` → `relayed`, the draft named. */
export async function markCaseRelayed(tx: Tx, caseId: string, draftId: string): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ status: 'relayed', relayedDraftId: draftId })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.status, 'answered')))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * The relay rewritten on its own card — his ✍️ to the draft's question, a 📝 lesson: the newer draft carries the same
 * mark (`policy.caseRelay`) and the case follows it, inside that draft's transaction. Otherwise the rewrite itself would
 * read as «the reply was lost» and the answer would be written a second time beside it.
 */
export async function pointCaseRelay(tx: Tx, caseId: string, draftId: string): Promise<void> {
  await tx
    .update(agentCases)
    .set({ relayedDraftId: draftId })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.status, 'relayed')));
}

/**
 * What became of the reply a person's answer went into — read off the draft the case points at and its messages, never
 * stored (review SEND-2):
 *   `waiting` — on its card, or one of its messages is still to go (a countdown, the queue, the night);
 *   `went`    — every message of it is in Telegram, or may be (`unknown`: nothing is ever sent twice);
 *   `his`     — a person took it back: ❌ on the card, ✖ on the reply. His decision, and it stands;
 *   `lost`    — none of these: a newer reply took its card, the pump or Telegram refused a message, the card ran out,
 *               a press about something else took it away. The customer has not read the answer, or read a piece of it —
 *               while the person who wrote it believes he has.
 */
export type RelayEnd = 'waiting' | 'went' | 'his' | 'lost';

/** NULL where the case points at none — purged, or the answer heard already (`answerWasHeard`): nothing is owed on it. */
const RELAY_END = sql<RelayEnd | null>`(
  SELECT CASE
      WHEN d.status IN ('pending', 'editing') THEN 'waiting'
      WHEN d.status = 'rejected' THEN 'his'
      WHEN EXISTS (
        SELECT 1 FROM agent_outbox o
         WHERE o.draft_id = d.id AND o.status IN (${sql.join(OUTBOX_UNSETTLED.map((x) => sql`${x}`), sql`, `)})) THEN 'waiting'
      WHEN EXISTS (SELECT 1 FROM agent_outbox o WHERE o.draft_id = d.id AND o.last_error = ${CANCELLED_BY_HOLDER}) THEN 'his'
      WHEN (
        SELECT bool_and(o.status IN ('sent', 'unknown')) FROM agent_outbox o
         WHERE o.draft_id = d.id AND ${partKindSql(sql.raw('o'))} <> 'holding') THEN 'went'
      ELSE 'lost'
    END
    FROM agent_drafts d WHERE d.id = ${agentCases}.relayed_draft_id)`;

/** The answer has not reached the customer: its reply still to go, or lost and about to be put right. */
export const RELAY_UNREAD = sql<boolean>`(${agentCases}.status = 'relayed' AND ${RELAY_END} IN ('waiting', 'lost'))`;

const RELAY_LOST = sql<boolean>`(${agentCases}.status = 'relayed' AND ${RELAY_END} = 'lost')`;

/** The replies written from this case's answer, `anchored` where asked (a scan of one table, asked only of a lost one). */
const relaysWritten = (anchored: ReturnType<typeof sql>) => sql<number>`(
  SELECT count(*)::int FROM agent_drafts t
   WHERE t.manager_user_id = ${agentCases}.manager_user_id AND t.peer_id = ${agentCases}.peer_id
     AND t.policy -> 'caseRelay' ->> 'caseId' = ${agentCases}.id::text AND ${anchored})`;

/**
 * The customer's newest line the run can SEE — the one a next try would answer. A line he deleted is nobody's anchor, and
 * counted here it would make every try look like the first one.
 */
const NEWEST_LINE = sql`(
  SELECT max(n.tg_message_id) FROM tg_messages n
   WHERE n.manager_user_id = ${agentCases}.manager_user_id AND n.peer_id = ${agentCases}.peer_id AND n.direction = 'in'
     AND NOT EXISTS (SELECT 1 FROM tg_message_flags f WHERE f.message_id = n.id AND f.deleted_at IS NOT NULL))`;

/** A relayed case and the reply its answer went into — everything `case-relay.ts` decides from. */
export interface RelayState {
  caseId: string;
  managerUserId: string;
  peerId: bigint;
  /** The answer's token: both moves out of `relayed` are pinned on it. */
  token: bigint;
  answer: string;
  answeredBy: string | null;
  escalatedAt: Date | null;
  askedAt: Date;
  end: RelayEnd;
  draftStatus: string;
  /** A person holds the chat until then. */
  humanUntil: Date | null;
  /** A person wrote to the customer AFTER the answer was given: he speaks there himself now, and the answer is his own. */
  handSinceAnswer: boolean;
  /**
   * …or before it, and under the customer's newest line: he wrote «1 daqiqa» by hand and answered on the card later. That
   * answer is owed — and can never go by itself: neither the ✅ nor the pump lets a reply pass under a person's own line.
   */
  handSinceLine: boolean;
  /** Telegram itself refused a message of it. */
  failed: boolean;
  /** Why its first unsent message died, as the pump or the door wrote it. */
  diedOf: string | null;
  /** Replies already written from this answer to the customer's newest line — 0 once he has written on. */
  triesOnNewest: number;
  /** …and to any line of his. */
  written: number;
}

/** The state of one relay, or null: no such case, not `relayed` any more, or its draft purged. */
export async function readRelay(caseId: string): Promise<RelayState | null> {
  const [row] = await db
    .select({
      caseId: agentCases.id,
      managerUserId: agentCases.managerUserId,
      peerId: agentCases.peerId,
      token: agentCases.answerMessageId,
      answer: agentCases.answer,
      answeredBy: agentCases.answeredBy,
      escalatedAt: agentCases.escalatedAt,
      askedAt: agentCases.askedAt,
      end: RELAY_END,
      draftStatus: agentDrafts.status,
      humanUntil: agentConversations.humanUntil,
      // Telegram numbers a chat's lines in their order, so «since the answer» is «after the last line sent by then».
      handSinceAnswer: personWroteSql({
        manager: sql`${agentCases}.manager_user_id`,
        peer: sql`${agentCases}.peer_id`,
        afterTg: sql`greatest(${agentDrafts}.anchor_tg_message_id, (
          SELECT max(w.tg_message_id) FROM tg_messages w
           WHERE w.manager_user_id = ${agentCases}.manager_user_id AND w.peer_id = ${agentCases}.peer_id
             AND w.sent_at <= ${agentCases}.answered_at))`,
        afterAt: sql`${agentCases}.answered_at`,
      }),
      handSinceLine: personWroteSql({
        manager: sql`${agentCases}.manager_user_id`,
        peer: sql`${agentCases}.peer_id`,
        afterTg: sql`greatest(${agentDrafts}.anchor_tg_message_id, ${NEWEST_LINE})`,
        afterAt: sql`${agentCases}.answered_at`,
      }),
      failed: sql<boolean>`EXISTS (
        SELECT 1 FROM agent_outbox o WHERE o.draft_id = ${agentDrafts}.id AND o.status = 'failed')`,
      diedOf: sql<string | null>`(
        SELECT o.last_error FROM agent_outbox o
         WHERE o.draft_id = ${agentDrafts}.id AND o.status NOT IN ('sent', 'unknown') AND o.last_error IS NOT NULL
         ORDER BY o.part_no LIMIT 1)`,
      triesOnNewest: relaysWritten(sql`t.anchor_tg_message_id >= ${NEWEST_LINE}`),
      written: relaysWritten(sql`true`),
    })
    .from(agentCases)
    .innerJoin(agentDrafts, eq(agentDrafts.id, agentCases.relayedDraftId))
    .leftJoin(
      agentConversations,
      and(eq(agentConversations.managerUserId, agentCases.managerUserId), eq(agentConversations.peerId, agentCases.peerId)),
    )
    .where(and(eq(agentCases.id, caseId), eq(agentCases.status, 'relayed')))
    .limit(1);
  if (!row || row.end === null || row.token === null || row.answer === null) return null;
  return {
    ...row,
    end: row.end,
    token: row.token,
    answer: row.answer,
    triesOnNewest: Number(row.triesOnNewest),
    written: Number(row.written),
  };
}

/**
 * The answers whose reply was lost, asked since `since` — the sweep's net over every door that can end a reply without
 * knowing it carried one (the disarm, the agent switched off, a hand-back). A read; `case-relay.ts` settles each.
 */
export async function lostRelays(since: Date): Promise<string[]> {
  const rows = await db
    .select({ id: agentCases.id })
    .from(agentCases)
    .where(and(eq(agentCases.status, 'relayed'), gte(agentCases.askedAt, since), RELAY_LOST))
    .orderBy(asc(agentCases.id))
    .limit(50);
  return rows.map((r) => r.id);
}

/** «This answer, still relayed, and its reply still lost» — the pin of both moves below, so two settles make one. */
const lostUnder = (caseId: string, token: bigint) => and(eq(agentCases.id, caseId), eq(agentCases.answerMessageId, token), RELAY_LOST);

/**
 * The answer taken back from a reply that never reached the customer: `relayed` → `answered`, the words and whoever wrote
 * them kept, under a NEW token (the run's source key is the token's, and the old one has made its draft). Returned for the
 * job that carries it again; null when the reply came back to life or another settle was first. `answered_at` starts
 * again — it is the clock of the net under a job that dies (`staleAnsweredCases`), and this answer's job starts now. The
 * case goes on pointing at the reply that was lost: an answer with one behind it goes AGAIN, and its card says so.
 */
export async function takeRelayBack(caseId: string, token: bigint, now: Date): Promise<bigint | null> {
  const next = mintAnswerToken();
  const rows = await db
    .update(agentCases)
    .set({ status: 'answered', answeredAt: now, answerMessageId: next })
    .where(lostUnder(caseId, token))
    .returning({ id: agentCases.id });
  return rows.length > 0 ? next : null;
}

/**
 * The answer still waits its turn behind a card of the chat's (case-answer-job, third check R3): `answered_at` starts
 * again, so the net under a job that died (`staleAnsweredCases`) does not hand back an answer whose job is only waiting.
 * False — the case has moved on (🙋, another delivery), and there is nothing left to wait with.
 */
export async function keepAnswerWaiting(caseId: string, token: bigint, now: Date): Promise<boolean> {
  const rows = await db
    .update(agentCases)
    .set({ answeredAt: now })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.status, 'answered'), eq(agentCases.answerMessageId, token)))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * The case's holding line has just gone, and the reply to its answer was already written (a person quicker than the
 * queue): from here the customer reads «javobini shu yerga yozaman», so that reply keeps the week the line promises.
 * Its mark was decided as it was written, with the line still waiting (`caseCustomerTold`), and a card left for the
 * morning died of an ordinary reply's 24 hours. One statement on the reply the case points at; a second time changes
 * nothing.
 */
export async function relayKeepsWeek(holdingDraftId: string): Promise<void> {
  await db
    .update(agentDrafts)
    .set({ policy: sql`jsonb_set(${agentDrafts.policy}, '{caseRelay,week}', 'true'::jsonb)` })
    .where(
      and(
        inArray(
          agentDrafts.id,
          db
            .select({ id: agentCases.relayedDraftId })
            .from(agentCases)
            .where(and(eq(agentCases.holdingDraftId, holdingDraftId), eq(agentCases.status, 'relayed'))),
        ),
        sql`${agentDrafts}.policy -> 'caseRelay' ->> 'week' = 'false'`,
      ),
    );
}

/**
 * Of the reply an `answered` case lost, some messages are with the customer: he wrote between two of them, and the rest
 * was not sent under his new line. The next run is told so (`handleCaseAnswer`), or he reads the same answer twice.
 */
export async function relayHeardInPart(caseId: string): Promise<boolean> {
  const [row] = await db
    .select({
      heard: sql<boolean>`EXISTS (
        SELECT 1 FROM agent_outbox o
         WHERE o.draft_id = ${agentCases}.relayed_draft_id AND ${partKindSql(sql.raw('o'))} <> 'holding'
           AND o.status IN ('sent', 'unknown'))`,
    })
    .from(agentCases)
    .where(and(eq(agentCases.id, caseId), eq(agentCases.status, 'answered')));
  return row?.heard === true;
}

/**
 * …and nothing is left to say: the messages that went were the answer. `answered` → `relayed` with no reply to point at —
 * what is with the customer is with him, and `RELAY_END` has nothing more to ask.
 */
export async function answerWasHeard(caseId: string, token: bigint): Promise<boolean> {
  const rows = await db
    .update(agentCases)
    .set({ status: 'relayed', relayedDraftId: null })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.status, 'answered'), eq(agentCases.answerMessageId, token)))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/** A person has written to the customer himself since: the answer is not carried after him, and the case is over. */
export async function closeRelayedCase(caseId: string, token: bigint, now: Date): Promise<boolean> {
  const rows = await db
    .update(agentCases)
    .set({ status: 'closed', closedAt: now })
    .where(lostUnder(caseId, token))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/** `handed`: a colleague's answer that could not go — the question is the PAIR's now, whoever it was put to first. */
export type ReopenOutcome = 'reopened' | 'handed' | 'superseded' | 'gone';

/**
 * An answer no reply could be written from goes back to him: `answered` → `open`, the answer cleared (an open case
 * carries none — the table's CHECKs), so its card draws ✍️ and 🙋 again and the notice that says why quotes what he
 * wrote. Pinned on the answer's token: a newer answer, a relay or a 🙋 since is left alone (`gone`). The key holds ONE
 * open case per question in a chat, so a run that asked the same while this one was answered has already opened the
 * next case: the reopen then breaks `agent_cases_open_unique`, and this case ends `cancelled` — the open one carries
 * the question (`superseded`). Pool only: that 23505 must not abort a caller's transaction.
 *
 * By routes (stage 3a, judged P2-2) an open case without an open place is one nobody is asked — the sweep's climb skips a
 * case that climbed already. So a COLLEAGUE's answer does not go back to him, who cannot see why it failed: his place
 * stays closed and the head and the deputy hold the question from here (`handed`, with the climb claimed). A pair's own
 * answer opens the places it closed, and the pair's where none of them opened.
 */
export async function reopenAnsweredCase(caseId: string, answerMessageId: bigint, now: Date): Promise<ReopenOutcome> {
  const pinned = () =>
    and(eq(agentCases.id, caseId), eq(agentCases.status, 'answered'), eq(agentCases.answerMessageId, answerMessageId));
  // Read on the pool BEFORE the transaction; the pin says that the answer judged here is the one taken back.
  const back = await handBackOf(caseId);
  try {
    return await db.transaction(async (tx) => {
      const rows = await tx
        .update(agentCases)
        .set({ status: 'open', answeredAt: null, answeredBy: null, answer: null, answerMessageId: null, relayedDraftId: null })
        .where(pinned())
        .returning({ id: agentCases.id });
      if (rows.length === 0) return 'gone';
      // The people the answer sent away are asked again (0165). A superseded case keeps them closed: the newer one has its own.
      if (back === null) return 'reopened';
      if (!back.colleague) {
        await reopenRoutes(caseId, tx);
        if ((await openRoutesOf(caseId, tx)).length > 0) return 'reopened';
      }
      await climbRoutes(caseId, back.pair, now, tx, { called: false });
      await claimRoutedEscalation(tx, caseId, now);
      return back.colleague ? 'handed' : 'reopened';
    });
  } catch (err) {
    if (violatedUnique(err) !== 'agent_cases_open_unique') throw err;
    const rows = await db
      .update(agentCases)
      .set({ status: 'cancelled', closedAt: now })
      .where(pinned())
      .returning({ id: agentCases.id });
    return rows.length > 0 ? 'superseded' : 'gone';
  }
}

/** Who takes the question back — null for a case that never went by routes (1b's, whose pair holds its card already). */
async function handBackOf(caseId: string): Promise<{ colleague: boolean; pair: string[] } | null> {
  const holders = await routeHoldersOf(caseId, db);
  if (holders.length === 0) return null;
  const [row] = await db.select({ by: agentCases.answeredBy, managerUserId: agentCases.managerUserId }).from(agentCases).where(eq(agentCases.id, caseId));
  if (!row) return null;
  const s = await seatSpeakers(row.managerUserId);
  const named = [s.supervisor, s.deputy].filter((x): x is string => x !== null);
  return {
    colleague: await answeredByColleague(caseId, row.by, [s.account, s.supervisor, s.deputy], db),
    pair: named.length > 0 ? named : [s.account],
  };
}

/**
 * …and asked before the reopen: a person of ours has written to the customer since he asked, so the question an answer
 * could not be carried for is SETTLED, not his again. Handed back it stood open until the next pass of
 * `closeCasesPersonAnswered`, a second later — and the notice sent him to a ✍️ its card no longer had (the third check
 * of the queue, 5). One statement, pinned like the reopen; false — nobody has written, or the case was decided since.
 */
export async function closeAnsweredByHand(caseId: string, answerMessageId: bigint, now: Date): Promise<boolean> {
  const rows = await db
    .update(agentCases)
    .set({ status: 'closed', closedAt: now })
    .where(
      and(
        eq(agentCases.id, caseId),
        eq(agentCases.status, 'answered'),
        eq(agentCases.answerMessageId, answerMessageId),
        eq(agentCases.kind, 'question'),
        casePersonWroteSql,
      ),
    )
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * An answered case whose reply can no longer be written — the customer's last line outgrew the run's clock (a day; the
 * week once the case's own holding line went) — ends `expired`, and he is told to write himself. Pinned like the reopen.
 */
export async function expireAnsweredCase(caseId: string, answerMessageId: bigint, now: Date): Promise<boolean> {
  const rows = await db
    .update(agentCases)
    .set({ status: 'expired', closedAt: now })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.status, 'answered'), eq(agentCases.answerMessageId, answerMessageId)))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/**
 * The week (§4.2, «up to a week»): an OPEN case asked before `cutoff` ends `expired` — nobody answered, so the reply it
 * waited for never comes, and the sweep tells the supervisor to write himself. Counted from the asking, whatever the
 * customer said since: a week is the case's own life. A QUESTION alone (stage 3a, P5-1): a complaint waits for the pair however
 * long it takes, and the other kinds end by their own doors. One statement — two sweeps at once expire each case once; it
 * returns what it expired, for the card and the notice.
 */
export async function expireUnansweredCases(
  cutoff: Date,
  now: Date,
): Promise<{ id: string; kind: string; managerUserId: string; peerId: bigint; question: string; escalatedAt: Date | null }[]> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(agentCases)
      .set({ status: 'expired', closedAt: now })
      // Locked in `lockCases`' order; one somebody is writing to this second is next minute's.
      .where(
        inArray(
          agentCases.id,
          tx
            .select({ id: agentCases.id })
            .from(agentCases)
            .where(and(eq(agentCases.status, 'open'), inArray(agentCases.kind, ['question', 'act']), lt(agentCases.askedAt, cutoff)))
            .orderBy(asc(agentCases.id))
            .for('update', { skipLocked: true }),
        ),
      )
      .returning({
        id: agentCases.id,
        kind: agentCases.kind,
        managerUserId: agentCases.managerUserId,
        peerId: agentCases.peerId,
        question: agentCases.question,
        // The notice goes where the card went: a case that climbed is the deputy's to hear about too.
        escalatedAt: agentCases.escalatedAt,
      });
    await closeRoutes(rows.map((r) => r.id), now, null, tx);
    await cancelActsOfCases(tx, rows.map((r) => r.id), 'expired');
    return rows;
  });
}

/**
 * Answers left `answered` since before `cutoff` (`ANSWER_RUN_STALE_MS`, the drafts' own net `releaseForgottenAnswers`):
 * the job that should have relayed one died with its process (a deploy mid-run). Its token is still the case's, so
 * the sweep reopens it (`reopenAnsweredCase`, pinned on the token read here — an answer given since is never touched).
 * A read; the reopen is the writer.
 */
export async function staleAnsweredCases(cutoff: Date): Promise<
  {
    id: string;
    managerUserId: string;
    peerId: bigint;
    question: string;
    answer: string;
    answerMessageId: bigint;
    answeredBy: string | null;
    escalatedAt: Date | null;
  }[]
> {
  const rows = await db
    .select({
      id: agentCases.id,
      managerUserId: agentCases.managerUserId,
      peerId: agentCases.peerId,
      question: agentCases.question,
      answer: agentCases.answer,
      answerMessageId: agentCases.answerMessageId,
      answeredBy: agentCases.answeredBy,
      escalatedAt: agentCases.escalatedAt,
    })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.status, 'answered'),
        lte(agentCases.answeredAt, cutoff),
        isNotNull(agentCases.answer),
        isNotNull(agentCases.answerMessageId),
      ),
    );
  return rows.flatMap((r) => (r.answer !== null && r.answerMessageId !== null ? [{ ...r, answer: r.answer, answerMessageId: r.answerMessageId }] : []));
}

/**
 * The acts behind cases a 🙋 or the week's end closed («Kod ochish»): there is no card left to press them on. Case row
 * first, act second, as at a tap. (`acts.ts` reads this file at load, so its writer is asked for here, not imported.)
 */
async function cancelActsOfCases(handle: Db | Tx, caseIds: readonly string[], error: 'taken_over' | 'expired'): Promise<void> {
  if (caseIds.length === 0) return;
  const { cancelAskedActs } = await import('./acts');
  await cancelAskedActs(handle, { caseIds }, error);
}

/** A «Kod ochish» case a tap decided: its card is answered. The caller holds the row's lock (`acts.ts moveAsked`). */
export async function closeActCase(tx: Tx, caseId: string): Promise<void> {
  await tx.update(agentCases).set({ status: 'closed', closedAt: sql`now()` }).where(eq(agentCases.id, caseId));
}

/** A case a 🙋 closed, and the status it was closed from (its audit row's `before`). */
export type ClosedCase = { id: string; was: 'open' | 'answered' | 'relayed' };

/**
 * 🙋 took the chat — from a case card or a draft card, on the pressed one's chat: every case still waiting there,
 * `open` or `answered`, ends `closed` (a person speaks now; the AI asks nothing and relays nothing) — and so does a
 * `relayed` one whose reply this very press took off its card or out of the queue: the answer is not going, and a card
 * left saying «AI mijozga javob yozdi» would say it did (review SEND-2). A relay that went, or is in Telegram's hands,
 * stays `relayed`. LAST in `takeChatInTx`, after the drafts — the order a relay
 * takes them in (`lockCaseForRelay`): a relay that locked first finishes and the take finds the case `relayed`; one that
 * comes after finds it `closed` and writes nothing (`question_gone`). The statuses are read and locked in ONE
 * statement, in `lockCases`' order, before the one write: an UPDATE per status let an answer handed back between the two
 * (`reopenAnsweredCase`) slip through open in a chat a person had taken (review DATA-4). The audit wants the status it
 * was closed FROM, which is the one read. The probe asks the caller's handle (a missing table would abort its transaction) — one migration
 * behind there is no case to close.
 *
 * What the take ends is what the AI asked FOR ITSELF — its questions, and 1c's `act`s (stage 3a, P5-1). A complaint is
 * not answered by somebody taking the chat: it stands, and calls the pair, until they press «✅ Yopildi».
 */
export async function closeCasesOfTakenChat(
  tx: Tx,
  chat: { managerUserId: string; peerId: bigint },
  now: Date,
): Promise<ClosedCase[]> {
  if (!(await agentEngineReadyOn(tx))) return [];
  const waiting = await tx
    .select({ id: agentCases.id, was: agentCases.status })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.managerUserId, chat.managerUserId),
        eq(agentCases.peerId, chat.peerId),
        inArray(agentCases.kind, ['question', 'act']),
        or(inArray(agentCases.status, ['open', 'answered']), RELAY_LOST),
      ),
    )
    .orderBy(asc(agentCases.id))
    .for('update');
  if (waiting.length === 0) return [];
  await tx
    .update(agentCases)
    .set({ status: 'closed', closedAt: now })
    .where(inArray(agentCases.id, waiting.map((c) => c.id)));
  await closeRoutes(waiting.map((c) => c.id), now, null, tx);
  await cancelActsOfCases(tx, waiting.map((c) => c.id), 'taken_over');
  return waiting.map((c) => ({ id: c.id, was: c.was as ClosedCase['was'] }));
}

/**
 * A person of ours has written to the customer since he asked (`casePersonWroteSql`): the OPEN question is settled —
 * `open` → `closed`, as a 🙋 on the chat does, only nobody pressed one. Without it the case kept calling: the deputy
 * after fifteen minutes, the week's «Mijozga javob ketmadi» about a customer who had his answer the same morning
 * (review SEND 9), and «Savolingizni aniqlashtiryapman» under the next reply (SEND 1). An `answered` case is left to
 * its relay: a person's written answer waits there, and only the relay's own rules may drop it.
 *
 * `chat` null — every chat (the sweep's net under a hook that was lost). Locked in `lockCases`' order, one somebody is
 * writing to this second left for the next minute, one statement. Returns what it closed, for their cards.
 */
export async function closeCasesPersonAnswered(
  chat: { managerUserId: string; peerId: bigint } | null,
  now: Date,
): Promise<string[]> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(agentCases)
      .set({ status: 'closed', closedAt: now })
      .where(
        inArray(
          agentCases.id,
          tx
            .select({ id: agentCases.id })
            .from(agentCases)
            .where(
              and(
                eq(agentCases.status, 'open'),
                eq(agentCases.kind, 'question'),
                chat === null ? undefined : and(eq(agentCases.managerUserId, chat.managerUserId), eq(agentCases.peerId, chat.peerId)),
                casePersonWroteSql,
              ),
            )
            .orderBy(asc(agentCases.id))
            .for('update', { skipLocked: true }),
        ),
      )
      .returning({ id: agentCases.id });
    const ids = rows.map((r) => r.id);
    await closeRoutes(ids, now, null, tx);
    return ids;
  });
}

/**
 * …and the questions of one chat a person's own line closed since `since`, whose asker had READ that we are finding out
 * (`caseLineToldSql`), oldest first: what the pair hear of when he writes on and the AI keeps out of the chat
 * (case-by-hand `sayStillAsked`). A question he was promised nothing about is not among them. With the line each was
 * asked over — only what he writes AFTER it is writing on.
 */
export async function casesClosedByHand(
  chat: { managerUserId: string; peerId: bigint },
  since: Date,
): Promise<{ id: string; anchorTgMessageId: bigint }[]> {
  return db
    .select({ id: agentCases.id, anchorTgMessageId: agentCases.anchorTgMessageId })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.managerUserId, chat.managerUserId),
        eq(agentCases.peerId, chat.peerId),
        eq(agentCases.kind, 'question'),
        eq(agentCases.status, 'closed'),
        gte(agentCases.closedAt, since),
        casePersonWroteSql,
        caseLineToldSql,
      ),
    )
    .orderBy(asc(agentCases.askedAt), asc(agentCases.id));
}

/* ——— Complaints (stage 3a P5; complaint-case.ts decides, this file writes) ——— */

/** One open complaint per chat: every complaining line of his lands on the same case until the pair close it (P5-7). */
export const COMPLAINT_KEY = 'complaint';

/** The line of his the complaint's own sentence answered, once he has it — text (a bigint), null while it has not gone. */
const complaintToldUpToSql = sql<string | null>`(
  SELECT max(o.answers_tg_message_id)::text FROM agent_outbox o
   WHERE o.draft_id = ${agentCases}.holding_draft_id
     AND o.status IN (${sql.join(OUTBOX_TOLD.map((s) => sql`${s}`), sql`, `)}))`;

/**
 * The chat's complaint standing open — null one migration behind the engine. Asked by the gate, the record, the
 * holding lines and `ask_owner`: while it stands the AI promises nothing and quotes nothing by itself.
 */
export async function openComplaintOf(
  chat: { managerUserId: string; peerId: bigint },
  handle: Db | Tx = db,
): Promise<{ id: string; askedAt: Date; anchor: bigint; toldUpTo: bigint | null } | null> {
  if (!(await agentEngineReadyOn(handle))) return null;
  const [row] = await handle
    .select({ id: agentCases.id, askedAt: agentCases.askedAt, anchor: agentCases.anchorTgMessageId, told: complaintToldUpToSql })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.managerUserId, chat.managerUserId),
        eq(agentCases.peerId, chat.peerId),
        eq(agentCases.dedupeKey, COMPLAINT_KEY),
        eq(agentCases.kind, 'complaint'),
        eq(agentCases.status, 'open'),
      ),
    )
    .limit(1);
  return row ? { id: row.id, askedAt: row.askedAt, anchor: row.anchor, toldUpTo: row.told === null ? null : BigInt(row.told) } : null;
}

/**
 * When the pair last closed a complaint of this chat — null: never. What he wrote before it is settled: with «o‘zi
 * yuborish» off no line of ours stands between, so his burst still holds the words, and without this his next «rahmat»
 * would open the same complaint again.
 */
export async function lastComplaintClosedAt(chat: { managerUserId: string; peerId: bigint }): Promise<Date | null> {
  if (!(await agentEngineReadyOn(db))) return null;
  const [row] = await db
    .select({ closedAt: agentCases.closedAt })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.managerUserId, chat.managerUserId),
        eq(agentCases.peerId, chat.peerId),
        eq(agentCases.kind, 'complaint'),
        isNotNull(agentCases.closedAt),
      ),
    )
    .orderBy(sql`${agentCases.closedAt} DESC`)
    .limit(1);
  return row?.closedAt ?? null;
}

/** «✅ Yopildi»: the complaint ends — once; a second press, or one racing it, finds nothing open. The door asked who. */
export async function closeComplaintInTx(tx: Tx, caseId: string, now: Date): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ status: 'closed', closedAt: now })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.kind, 'complaint'), eq(agentCases.status, 'open')))
    .returning({ id: agentCases.id });
  if (rows.length === 0) return false;
  await closeRoutes([caseId], now, null, tx);
  return true;
}

/**
 * A hand-over ends with its task, or by the pair's own ✅ where nobody could be given one (stage 3a P3-2). False — it
 * had ended already. `answeredBy`: whose place counts as the answer; null when the work was called off.
 */
export async function closeHandoverInTx(tx: Tx, caseId: string, now: Date, answeredBy: string | null = null): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ status: 'closed', closedAt: now })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.kind, 'handover'), eq(agentCases.status, 'open')))
    .returning({ id: agentCases.id });
  if (rows.length === 0) return false;
  await closeRoutes([caseId], now, answeredBy ? { answeredBy } : null, tx);
  return true;
}

/** «📞 O‘zim bog‘lanaman»: the seller's question becomes the work he took. Under the caller's lock and its own checks. */
export async function questionToHandoverInTx(tx: Tx, caseId: string): Promise<void> {
  await tx
    .update(agentCases)
    .set({ kind: 'handover', topic: 'callback' })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.kind, 'question'), eq(agentCases.status, 'open')));
}

/**
 * What was decided, in one line of the pair's own — kept on the CLOSED complaint (his ⭐: «qaror bir qatorda»), read by
 * people on the card and never sent to the customer. Once: a decision written is not overwritten by a later line.
 */
export async function saveComplaintDecisionInTx(tx: Tx, caseId: string, by: string, text: string, now: Date): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ answer: text.slice(0, CASE_ANSWER_MAX), answeredBy: by, answeredAt: now })
    .where(and(eq(agentCases.id, caseId), eq(agentCases.kind, 'complaint'), eq(agentCases.status, 'closed'), isNull(agentCases.answer)))
    .returning({ id: agentCases.id });
  return rows.length > 0;
}

/** The complaints standing open with a card in somebody's hands, and when each last called. */
export async function standingComplaints(): Promise<{ id: string; calledAt: Date }[]> {
  const rows = await db
    .select({ id: agentCases.id, cardedAt: agentCases.cardedAt, escalatedAt: agentCases.escalatedAt })
    .from(agentCases)
    .where(and(eq(agentCases.kind, 'complaint'), eq(agentCases.status, 'open'), isNotNull(agentCases.cardedAt)))
    .orderBy(asc(agentCases.cardedAt));
  return rows.map((r) => ({ id: r.id, calledAt: r.escalatedAt ?? r.cardedAt! }));
}

/**
 * One more call about a standing complaint, claimed on the call it follows (compare-and-set) — two sweeps at once ring
 * once. `escalated_at` is that clock: on a question it says the deputy was brought in, and a complaint goes to the whole
 * pair at once and never climbs, so on this kind the column has no other meaning.
 */
export async function claimComplaintReminder(tx: Tx, caseId: string, calledAt: Date, now: Date): Promise<boolean> {
  const rows = await tx
    .update(agentCases)
    .set({ escalatedAt: now })
    .where(
      and(
        eq(agentCases.id, caseId),
        eq(agentCases.kind, 'complaint'),
        eq(agentCases.status, 'open'),
        // To the millisecond: what a Date carries of the microseconds the column keeps.
        sql`date_trunc('milliseconds', coalesce(${agentCases.escalatedAt}, ${agentCases.cardedAt})) = ${calledAt.toISOString()}::timestamptz`,
      ),
    )
    .returning({ id: agentCases.id });
  return rows.length > 0;
}
