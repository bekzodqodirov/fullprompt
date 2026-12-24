import { and, asc, eq, inArray, notInArray, or, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCases, agentConversationRecord, receipts } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { openComplaintOf, RELAY_UNREAD } from './cases';
import { agentEngineReady } from './config';
import { returnNoteOf } from './takeover';
import { answeredSinceSql, OUTBOX_TOLD, OUTBOX_WAITING, RULE_QUESTION_DAYS } from './outbox-parts';
import {
  aviaPartOf,
  aviaWaitingWords,
  goalOf,
  mergeClaims,
  oneLine,
  readClaims,
  RECORD_LIMITS,
  saleStageOf,
  storedClaims,
  type ChatRecord,
  type ModelRecord,
  type StandingAvia,
} from './record-text';

/**
 * SUHBAT YOZUVI — the conversation's record (stage 1b P2, plan §4.2; 0159 `agent_conversation_record`, the «mijoz
 * pasporti» seed): what the model keeps between runs about ONE chat — the customer's goal in one sentence, the facts
 * the customer stated, and the next step the last run named. Read here for the run's context (`loadRecord`) and the
 * AI page; written ONLY here (`rememberRecord`). The words and the rules over them are record-text.ts.
 *
 * Beside it, DERIVED and never stored: the sale stage (record-text `saleStageOf`, from the server's facts only — never
 * from the model) and the questions still waiting for a person (the chat's open cases, and the flight's address —
 * `standingAviaQuestion`). One migration behind (0159) there is no record: the run reads none and writes none.
 */

/** Whether any of `clientIds` has cargo with us — a confirmed prixod. */
export async function clientsHaveCargo(clientIds: readonly string[]): Promise<boolean> {
  if (clientIds.length === 0) return false;
  const [row] = await db
    .select({ one: sql<number>`1` })
    .from(receipts)
    .where(and(inArray(receipts.clientId, [...clientIds]), eq(receipts.status, 'confirmed')))
    .limit(1);
  return row !== undefined;
}

/**
 * The facts the stage is derived from that the context already holds (context `loadContext`): the chat names a client,
 * which of its codes the chat may speak of cargo for (`cargoAllowed` — a bind a person made by hand proves nothing, so
 * the stage never says «yuki bor» where the run may not say it either), a calculation open, a price told.
 */
export interface RecordFacts {
  client: boolean;
  cargoClientIds: readonly string[];
  calcOpen: boolean;
  priced: boolean;
}

/**
 * THE FLIGHT'S ADDRESS, STILL NOT GIVEN (his 17 c; review ENG-1). A question a RULE keeps for a person stands on a
 * DRAFT, and a draft ends with the customer's next line: «Xo‘p, rahmat» replaced the one card that asked, nothing in
 * the new run had a reason to ask again, and nobody wrote him an address after he had been told that somebody is
 * finding it out. So it is read as a fact of the CHAT: the newest draft of the week that carries the question (its own
 * mark — alone, or joined to rail's), while its customer has had no answer.
 *
 * What answers it is a PERSON (third check, D2): a line of ours written by hand since the one it stood on, or a person's
 * own words sent from any card (`answeredSinceSql`). No reply in the AI's words does — the rules keep the address out of
 * every one, whoever pressed its ✅. And that very draft approved and gone, where nobody but the code had asked for the
 * address (a flight merely quoted): he read the question on its card, and his ✅ is the end of it. Where the CUSTOMER
 * asked (`aviaOwed`, D3), the reply under it only promises the address: a bare ✅ sends the promise and the question
 * stands; his own words over it are the answer. What does not answer it either:
 * - ❌ — it says the REPLY was wrong. He has no address still;
 * - an approved reply whose rows all died in the queue, and one still WAITING there (`queuedFor`), which is the end of the
 *   question only if the customer's newer words let it leave.
 * 🙋 took the chat, and the question went with it.
 *
 * Every status is named in the read: with the date it is the index a chat's newest draft is found by.
 */
export async function standingAviaQuestion(managerUserId: string, peerId: bigint): Promise<StandingAvia | null> {
  // His ✅ on the asking card ends the question when the words under it are his own, or when nobody had asked (D3).
  const settles = sql`(NOT d.policy ? 'system' AND (d.final_body IS NOT NULL OR NOT d.policy ? 'aviaOwed'))`;
  const [d] = await db.execute<{ question: string | null; asked_at: string; queued_for: string | null; owed: boolean; anchor: string }>(sql`
    SELECT d.owner_question AS question, coalesce((d.policy ->> 'waitingSince')::timestamptz, d.created_at) AS asked_at,
           (SELECT max(coalesce(w.answers_tg_message_id, d.anchor_tg_message_id))::text FROM agent_outbox w
             WHERE w.draft_id = d.id AND w.status IN (${sql.join(OUTBOX_WAITING.map((s) => sql`${s}`), sql`, `)})
               AND ${settles}) AS queued_for,
           (d.policy ? 'aviaOwed') AS owed, d.anchor_tg_message_id::text AS anchor
      FROM agent_drafts d
     WHERE d.id = (
         SELECT dr.id FROM agent_drafts dr
          WHERE dr.status IN ('pending', 'editing', 'approved', 'rejected', 'superseded', 'expired', 'taken_over')
            AND dr.created_at >= now() - make_interval(days => ${RULE_QUESTION_DAYS}::int)
            AND dr.manager_user_id = ${managerUserId}::uuid AND dr.peer_id = ${peerId.toString()}::bigint
            AND (dr.policy ->> 'forcedQuestion' = 'avia'
                 OR (dr.policy ->> 'forcedQuestion' = 'rail' AND dr.owner_question ILIKE '%avia%' AND dr.owner_question ILIKE '%manzil%'))
          ORDER BY dr.created_at DESC, dr.id DESC LIMIT 1)
       AND d.status <> 'taken_over'
       AND NOT EXISTS (
         SELECT 1 FROM agent_drafts t
          WHERE t.manager_user_id = d.manager_user_id AND t.peer_id = d.peer_id AND t.status = 'taken_over' AND t.created_at > d.created_at)
       AND NOT (d.status = 'approved' AND ${settles} AND EXISTS (
         SELECT 1 FROM agent_outbox o WHERE o.draft_id = d.id AND o.status IN (${sql.join(OUTBOX_TOLD.map((s) => sql`${s}`), sql`, `)})))
       AND NOT ${answeredSinceSql({
         manager: sql`d.manager_user_id`,
         peer: sql`d.peer_id`,
         afterTg: sql`coalesce(d.anchor_tg_message_id, 0)`,
       })}`);
  if (!d?.question) return null;
  return {
    question: aviaPartOf(d.question),
    askedAt: new Date(d.asked_at),
    queuedFor: d.queued_for === null ? null : BigInt(d.queued_for),
    owed: d.owed,
    askedOn: BigInt(d.anchor),
  };
}

/**
 * The chat's record, its derived stage and its waiting questions — or null one migration behind (no table to read).
 * Four reads on the pool, each by an index: the record's primary key, the cases' chat index, the week's drafts by
 * status and date, a prixod of the codes.
 */
export async function loadRecord(managerUserId: string, peerId: bigint, facts: RecordFacts): Promise<ChatRecord | null> {
  if (!(await agentEngineReady())) return null;
  const [row] = await db
    .select()
    .from(agentConversationRecord)
    .where(and(eq(agentConversationRecord.managerUserId, managerUserId), eq(agentConversationRecord.peerId, peerId)));
  const waiting = await db
    .select({ question: agentCases.question, askedAt: agentCases.askedAt })
    .from(agentCases)
    .where(
      and(
        eq(agentCases.managerUserId, managerUserId),
        eq(agentCases.peerId, peerId),
        // A complaint is no question of the AI's: it has its own line of the record (stage 3a P5, P3-5).
        // An act waiting for its ✅ (1c) stays among them: he waits for it, and the model must not ask it twice.
        // A hand-over is a request, not a question: its own line too, or «qayta so'rama» would stand over his address.
        notInArray(agentCases.kind, ['complaint', 'handover']),
        // …and one whose answer is written and has not reached him (review SEND-2): «relayed» is about the reply, and the
        // customer still waits — asked again, the pair would get a second card about what one of them has answered.
        or(inArray(agentCases.status, ['open', 'answered']), RELAY_UNREAD),
      ),
    )
    .orderBy(asc(agentCases.askedAt), asc(agentCases.id));
  const complaint = await openComplaintOf({ managerUserId, peerId }, db);
  const avia = await standingAviaQuestion(managerUserId, peerId);
  if (avia) waiting.push({ question: aviaWaitingWords(avia.question), askedAt: avia.askedAt });
  waiting.sort((a, b) => a.askedAt.getTime() - b.askedAt.getTime());
  const [{ openedCodeOf }, { recordHandovers }] = await Promise.all([import('./open-code'), import('./handover')]);
  // A code that was taken back left the chat with no client — and the older lines still name it, so the record says so.
  const opened = await openedCodeOf(managerUserId, peerId);
  const code = facts.client || opened?.message === 'cancelled' ? opened : null;
  const cargo = facts.client ? await clientsHaveCargo(facts.cargoClientIds) : false;
  return {
    goal: row?.goal ?? null,
    claims: storedClaims(row?.claims),
    nextStep: row?.nextStep ?? null,
    nextStepAt: row?.nextStepAt ?? null,
    rev: row ? row.rev : null,
    stage: saleStageOf({ client: facts.client, cargo, calcOpen: facts.calcOpen, priced: facts.priced }),
    waiting,
    avia,
    returnNote: await returnNoteOf({ managerUserId, peerId }),
    complaintSince: complaint?.askedAt ?? null,
    handovers: await recordHandovers({ managerUserId, peerId }, new Date()),
    code,
  };
}

export interface RememberInput {
  managerUserId: string;
  peerId: bigint;
  runId: string | null;
  /** The record the run READ (its context) — the compare-and-set's revision and the claims the merge starts from. */
  seen: ChatRecord;
  /** The model's record; null for a run that was not offered one (an owner-started run): only the step moves. */
  record: ModelRecord | null;
  /** The step the run named (`compose_reply.next_step`). */
  nextStep: string;
  refOf: (ref: string) => string | null;
  now: Date;
}

/**
 * The ONE writer of `agent_conversation_record`. A compare-and-set on the revision the run read: a run whose chat moved
 * on (another run wrote first) writes nothing — the next run reads the newer record and notes again. Never throws: the
 * record is the run's memory, never a reason for its reply to fail. True when written.
 */
export async function rememberRecord(input: RememberInput): Promise<boolean> {
  try {
    const goal = goalOf(input.record) ?? input.seen.goal;
    const claims = mergeClaims(input.seen.claims, readClaims(input.record, input.refOf, input.now));
    const nextStep = oneLine(input.nextStep, RECORD_LIMITS.goal) || null;
    const values = {
      goal,
      claims,
      nextStep,
      nextStepAt: nextStep ? input.now : null,
      updatedRunId: input.runId,
      updatedAt: input.now,
    };
    if (input.seen.rev === null) {
      const rows = await db
        .insert(agentConversationRecord)
        .values({ managerUserId: input.managerUserId, peerId: input.peerId, rev: 1, ...values })
        .onConflictDoNothing()
        .returning({ rev: agentConversationRecord.rev });
      if (rows.length > 0) return true;
    } else {
      const rows = await db
        .update(agentConversationRecord)
        .set({ ...values, rev: input.seen.rev + 1 })
        .where(
          and(
            eq(agentConversationRecord.managerUserId, input.managerUserId),
            eq(agentConversationRecord.peerId, input.peerId),
            eq(agentConversationRecord.rev, input.seen.rev),
          ),
        )
        .returning({ rev: agentConversationRecord.rev });
      if (rows.length > 0) return true;
    }
    logger.info({ managerUserId: input.managerUserId, peer: String(input.peerId) }, '[agent] record not written: another run wrote it first');
    return false;
  } catch (err) {
    logger.warn({ err, managerUserId: input.managerUserId }, '[agent] record not written');
    return false;
  }
}

