import { and, desc, eq, gt, inArray, lte, notInArray, sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentDrafts, agentRuns, tgMessageFlags, tgMessages } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { clipUnits } from '../../platform/text/clip';
import { hideCardNumbers } from './colleague';
import type { AgentContext } from './context';
import { cardMemory } from './drafts';
import { askedLineOf, moveWaitingParts, waitingPartBodies } from './outbox-parts';
import { keptFileSql } from './outbox-store';
import { personWroteSince } from './person-wrote';
import { asksAnew } from './send-step';
import type { DraftPolicyJson } from './types';
import { isNudge } from './worthy';

/**
 * The reply that still WAITS while the customer writes on (stage 1b, the third check R1).
 *
 * A price counts two minutes down, a reply waits for a ✅, an approved one waits for the morning — and the customer,
 * told nothing yet, writes «Xo‘p, kutaman». The run of that line rightly answers nothing. But every door a reply leaves
 * by asks «has the customer asked again since?», and read that line as a new question: the price he was waiting for was
 * retired at its own hour, and nobody ever told him. The run is the reader that KNOWS: it read the line and found
 * nothing in it to answer. So the reply moves onto the line the run read (`moveWaitingReply`), and until a run has read
 * it a press waits a minute instead of throwing the reply away (`lineBeingRead`).
 */

type Draft = typeof agentDrafts.$inferSelect;

/**
 * The anchor of the newest earlier inbound run of this chat that JUDGED its burst — null when none did (system-reply
 * `linesFirstJudged`: the lines after it are the ones this run is the first to judge). Read off the ledger rows the run
 * writes, every one of them after `draftWorthy` and the tayyor matn's choice (`runLedgerRow`'s notice, skip, refusal and
 * cap; `reserve`'s row of a drafting run) — less the three that judged nothing that stands: a stand-down stored at the
 * write (`stood_down` — he was editing the card, the question was gone), eligibility's `not_newest` (a newer line came,
 * whose run judges this one with it), and an `error` (nothing it chose reached anybody; the sweep's retry judges the line
 * again). A run that stood down before judging — `not_newest` at the start, a duplicate, a wait for his typing — wrote
 * no row at all. The line's own earlier attempts count: an edit or a redraft of a line already judged tells nobody twice.
 *
 * `finished` is the same reading as a PRESS asks it — is anybody still about to speak for this line? A run in the middle
 * of its thinking has not judged it yet (`reserved`), and one that stood down at the write is done with it: nobody reads
 * it further, so nobody may be asked to wait for it.
 */
export async function judgedThroughOf(
  managerUserId: string,
  peerId: bigint,
  anchorId: bigint,
  opts: { finished?: boolean } = {},
): Promise<bigint | null> {
  const [row] = await db
    .select({ anchor: sql<string | null>`max(${agentRuns.anchorTgMessageId})::text` })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.managerUserId, managerUserId),
        eq(agentRuns.peerId, peerId),
        eq(agentRuns.trigger, 'inbound'),
        lte(agentRuns.anchorTgMessageId, anchorId),
        notInArray(agentRuns.outcome, opts.finished ? ['reserved', 'error'] : ['stood_down', 'error']),
        // …and not the row of a line that waits for its file to be read (stage 2a): the run it is woken for judges it.
        sql`NOT (${agentRuns.outcome} = 'refused' AND coalesce(${agentRuns.error}, '') IN ('not_newest', 'reading_wait'))`,
      ),
    );
  return row?.anchor == null ? null : BigInt(row.anchor);
}

/**
 * How long a press waits for the run that reads the customer's newest line. A run starts within seconds of the line and
 * takes a minute or two; past this nobody is reading it any more — a worker that stopped, a budget spent — and a press
 * answers as it always did.
 */
export const BEING_READ_MS = 5 * 60_000;

/**
 * Has the customer just written something this reply does not answer, that no run has judged yet? The only honest answer
 * then is «in a minute»: the run may find nothing in the line (the reply moves onto it and goes), or write a new reply
 * over it. «Asks anew» is the doors' own rule (`asksAnew`): a «??» or an «ok» stops no press, now as before.
 */
export async function lineBeingRead(d: Pick<Draft, 'managerUserId' | 'peerId' | 'anchorTgMessageId'>, now: Date): Promise<boolean> {
  const newer = await db
    .select({
      tgMessageId: tgMessages.tgMessageId,
      body: tgMessages.body,
      sentAt: tgMessages.sentAt,
      // `${table}.id`, never `${tgMessages.id}`: inside the subquery an unqualified column binds to ITS table (#128).
      kept: keptFileSql(sql`${tgMessages}.id`).mapWith(Boolean),
    })
    .from(tgMessages)
    .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
    .where(
      and(
        eq(tgMessages.managerUserId, d.managerUserId),
        eq(tgMessages.peerId, d.peerId),
        eq(tgMessages.direction, 'in'),
        gt(tgMessages.tgMessageId, d.anchorTgMessageId),
        sql`${tgMessageFlags.deletedAt} IS NULL`,
      ),
    )
    .orderBy(desc(tgMessages.tgMessageId));
  const newest = newer[0];
  if (!newest || now.getTime() - newest.sentAt.getTime() > BEING_READ_MS) return false;
  const question = newer.find((m) => asksAnew({ text: m.body ?? '', media: m.kept }, isNudge));
  if (!question) return false;
  const judged = await judgedThroughOf(d.managerUserId, d.peerId, newest.tgMessageId, { finished: true });
  return judged === null || judged < question.tgMessageId;
}

/** The chat's reply that has not gone yet and may still go past the lines this run read. */
interface WaitingReply {
  draft: Draft;
  /** A card nobody has pressed yet; otherwise an approved reply with messages still in the queue. */
  live: boolean;
}

/**
 * The chat's newest reply, when it still waits and may go past the lines this run read. NEVER past a PERSON's line — a
 * colleague answered over it, and a reply that went after him would answer the customer twice — and never when the
 * question it answers has since been changed or taken back: it answers what is not asked any more.
 *
 * An older approved reply a newer draft has overtaken is not looked for: it stays on its line and dies there, as before.
 *
 * A reply of ANY kind: his own 💵 and the hand-back's question (`kind` price / hand_back) once kept their line here, so
 * «xo‘p, kutaman» ended them at his next ✅ — and his figure, dead with its card, still stood in the way of the machine's
 * (`ownerPricedChain`). What ends them besides is read off their calculation and not off this line, so it ends them after
 * the move as before; and no machine ever presses either — his ✅ comes on a card redrawn with what the customer wrote.
 */
async function waitingReplyFor(ctx: AgentContext, handle: Db | Tx, lock: boolean): Promise<WaitingReply | null> {
  if (!ctx.anchor) return null;
  const newest = handle
    .select()
    .from(agentDrafts)
    .where(
      and(
        eq(agentDrafts.managerUserId, ctx.managerUserId),
        eq(agentDrafts.peerId, ctx.peerId),
        // A holding line is no reply: it says one is coming. Nor is the message that carries a new code (stage 1c): it
        // answers the TAP, goes on whatever he writes meanwhile, and has no line to follow.
        sql`coalesce(${agentDrafts.policy}->>'system', '') NOT IN ('holding', 'closing')`,
      ),
    )
    .orderBy(desc(agentDrafts.createdAt), desc(agentDrafts.id))
    .limit(1);
  const [d] = lock ? await newest.for('update') : await newest;
  if (!d || d.anchorTgMessageId > ctx.anchor.tgMessageId) return null;
  const live = d.status === 'pending' || d.status === 'editing';
  if (!live && d.status !== 'approved') return null;

  const asked = askedLineOf(d.policy) ?? d.anchorTgMessageId;
  const lines = await handle
    .select({ tgMessageId: tgMessages.tgMessageId, sentAt: tgMessages.sentAt, editedAt: tgMessages.editedAt, deletedAt: tgMessageFlags.deletedAt })
    .from(tgMessages)
    .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
    .where(and(eq(tgMessages.managerUserId, d.managerUserId), eq(tgMessages.peerId, d.peerId), inArray(tgMessages.tgMessageId, [asked, d.anchorTgMessageId])));
  const from = lines.find((l) => l.tgMessageId === d.anchorTgMessageId);
  const question = lines.find((l) => l.tgMessageId === asked);
  if (!from || !question || question.deletedAt !== null) return null;
  if (question.editedAt !== null && (!d.anchorEditedAt || question.editedAt.getTime() > d.anchorEditedAt.getTime())) return null;

  if (await personWroteSince({ managerUserId: d.managerUserId, peerId: d.peerId, tgMessageId: d.anchorTgMessageId, at: from.sentAt }, handle)) return null;
  return { draft: d, live };
}

/**
 * The words of the chat's reply that has not gone — what the run is told before it decides (prompt `chatBlock`): silence
 * lets them go, a new reply stands in their place. Null when nothing waits, when what waits would not go past this run's
 * line anyway, and while a person is changing the words by hand (his to finish — the run stands down for him). Null for a
 * card a person started, too: the figure he typed is nobody's until he ✅-es it, and a model that had read it could say it.
 * A colleague's bank card waiting for the pair's ✅ is hidden as in the chat itself (context.ts): no model reads the number.
 */
export async function waitingReplyWords(ctx: AgentContext): Promise<string | null> {
  const waiting = await waitingReplyFor(ctx, db, false);
  if (!waiting) return null;
  const { draft, live } = waiting;
  if (live && (draft.kind !== 'reply' || draft.status !== 'pending')) return null;
  if (live) return clipUnits(hideCardNumbers(draft.finalBody ?? draft.proposedBody ?? '').trim(), 900) || null;
  return clipUnits(hideCardNumbers((await waitingPartBodies(draft.id)).map((b) => b.trim()).join('\n')), 900) || null;
}

/**
 * A run that found nothing to answer in the customer's newest lines leaves the reply that still waits STANDING: it now
 * answers up to the line this run READ (the third check, R1) — never to one that came while the model was thinking,
 * which has its own run. The live card's draft, or the messages of a reply already approved (`agent` / `parked`; one in
 * Telegram's hands is past moving, and a holding line stays on the line it was told for).
 *
 * Nothing else moves: the countdown keeps its hour, the machine's verdict and a person's ✅ stand as they were, and the
 * card is redrawn without a sound where it prints the customer's words. The question itself is remembered (`asked`) —
 * an edit or a deletion of it still ends the reply, however far the chat has been read since.
 *
 * Called before the run writes its own row, so a press never reads «judged» over a reply that has not moved yet. Never
 * at the run's cost: unmoved, the reply meets its press as it did before, and is written again there.
 */
export async function moveWaitingReply(ctx: AgentContext): Promise<string | null> {
  const read = ctx.anchor;
  if (!read) return null;
  let moved: string | null = null;
  try {
    moved = await db.transaction(async (tx) => {
      const waiting = await waitingReplyFor(ctx, tx, true);
      if (!waiting) return null;
      const { draft: d, live } = waiting;
      // Every message of an approved one has left: there is nothing to keep alive, and its record stays what it was.
      if (!live && (await moveWaitingParts(tx, d.id, read.tgMessageId)) === 0) return null;
      const newer = ctx.messages.filter((m) => m.direction === 'in' && m.tgMessageId > d.anchorTgMessageId);
      const seen = [d.anchorEditedAt, read.editedAt, ...newer.map((m) => m.editedAt)].reduce<Date | null>(
        (a, b) => (b && (!a || b.getTime() > a.getTime()) ? b : a),
        null,
      );
      const policy = (d.policy ?? {}) as DraftPolicyJson;
      const patch = {
        asked: (askedLineOf(d.policy) ?? d.anchorTgMessageId).toString(),
        ...(policy.card
          ? { card: { ...policy.card, customerLines: [...(policy.card.customerLines ?? []), ...cardMemory({ ...ctx, burst: newer }).customerLines] } }
          : {}),
      };
      await tx
        .update(agentDrafts)
        .set({
          anchorTgMessageId: read.tgMessageId,
          anchorEditedAt: seen,
          policy: sql`coalesce(${agentDrafts.policy}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
          updatedAt: new Date(),
        })
        .where(eq(agentDrafts.id, d.id));
      return d.id;
    });
  } catch (err) {
    logger.warn({ err, peer: String(ctx.peerId) }, '[agent] the waiting reply was not moved');
    return null;
  }
  if (moved !== null) {
    const id = moved;
    const { refreshAgentCard } = await import('./card-io');
    await refreshAgentCard(id).catch((err) => logger.warn({ err, draftId: id }, '[agent] moved reply: card refresh failed'));
  }
  return moved;
}
