import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCases, agentConversationRecord, receipts } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { agentEngineReady } from './config';
import { goalOf, mergeClaims, oneLine, readClaims, RECORD_LIMITS, saleStageOf, storedClaims, type ChatRecord, type ModelRecord } from './record-text';

/**
 * SUHBAT YOZUVI — the conversation's record (stage 1b P2, plan §4.2; 0155 `agent_conversation_record`, the «mijoz
 * pasporti» seed): what the model keeps between runs about ONE chat — the customer's goal in one sentence, the facts
 * the customer stated, and the next step the last run named. Read here for the run's context (`loadRecord`) and the
 * AI page; written ONLY here (`rememberRecord`). The words and the rules over them are record-text.ts.
 *
 * Beside it, DERIVED and never stored: the sale stage (record-text `saleStageOf`, from the server's facts only — never
 * from the model) and the questions still waiting for a person (the chat's open cases). One migration behind (0155)
 * there is no record: the run reads none and writes none.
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
 * The chat's record, its derived stage and its waiting questions — or null one migration behind (no table to read).
 * Three reads on the pool, each by an index: the record's primary key, the cases' chat index, a prixod of the codes.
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
        inArray(agentCases.status, ['open', 'answered']),
      ),
    )
    .orderBy(asc(agentCases.askedAt), asc(agentCases.id));
  const cargo = facts.client ? await clientsHaveCargo(facts.cargoClientIds) : false;
  return {
    goal: row?.goal ?? null,
    claims: storedClaims(row?.claims),
    nextStep: row?.nextStep ?? null,
    nextStepAt: row?.nextStepAt ?? null,
    rev: row ? row.rev : null,
    stage: saleStageOf({ client: facts.client, cargo, calcOpen: facts.calcOpen, priced: facts.priced }),
    waiting,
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

