import { eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentDrafts } from '../../platform/db/schema';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { caseRelayMarkOf } from './anchor-clock';
import { refreshCaseCard } from './case-card';
import { closeRelayedCase, readRelay, relayKeepsWeek, takeRelayBack, type RelayState } from './cases';
import { agentEngineReady } from './config';
import { AGENT_LIMITS } from './limits';
import { JOB_AGENT_EVENT, type AgentCaseAnswerJob } from './queues';

/**
 * A PERSON'S ANSWER REACHES THE CUSTOMER, OR SOMEBODY IS TOLD (stage 1b, the review of the fixes, SEND-2).
 *
 * The reply his answer went into is a draft like any other, and a draft can die: the customer writes at 08:10 what the
 * night held until 08:30 and the pump refuses the older reply; an answer with a figure waits for its ✅ and the reply to
 * the customer's next line takes its card; Telegram refuses it. The case stayed `relayed`, its card said «AI mijozga
 * javob yozdi», and the customer never read a word of it — while the person who answered believed he had.
 *
 * So whoever ends such a reply asks here what becomes of the answer (`cases.ts` `RELAY_END` reads it off the reply):
 *   - it went, it is still on its way, or a person took it back himself (❌, ✖) — it stands;
 *   - a person has written to the customer since he answered, or holds the chat (🙋) — the case is over, and its card says
 *     so;
 *   - otherwise the answer goes ONCE MORE: the case is `answered` again and its job is queued, which writes the reply to
 *     the customer's newest line (`handleCaseAnswer`, with its own waits and its own words when it cannot);
 *   - except where one more try would only be the same refusal — then it is `for_good`, and the app's minute sweep hands
 *     the question back to him with the reason (`case-answer-job.ts` `reopenStaleCaseAnswers`). The telling lives there
 *     because this file is loaded by the LISTENER too, which must not load the run.
 *
 * Asked by the draft writer (the superseded draft), the pump (every message that settles) and the sweep, which is the
 * net under every other door. Each move is one compare-and-set on the answer's token, so three askers make one move.
 */

/**
 * How long the answer waits before it goes again. Longer than a price's own countdown (two minutes): the reply to the
 * customer's new line is on its way first, and the answer must not take its place while it is — and, with the job's one
 * retry behind it, still inside the quarter of an hour after which the sweep takes a silent job for a dead one.
 */
const RELAY_AGAIN_S = 180;

/** Tries on ONE line of the customer's: the second reply that dies with him silent dies of something a third would too. */
const RELAY_TRIES = 2;

/**
 * Replies written from one answer in all. A customer who writes on before each of them could go is talking about
 * something else by now, and a person says it better — and nothing here may depend on a customer falling silent.
 */
const RELAYS_MAX = 6;

/** What became of the answer: nothing to do, over (a person), on its way again, or his to hear about. */
export type RelaySettled = 'stands' | 'closed' | 'again' | 'for_good';

/** Whether another try would only end the same way. A week after the question is the case's own end (`expired`). */
export function relayGivenUp(
  r: Pick<RelayState, 'failed' | 'handSinceLine' | 'triesOnNewest' | 'written' | 'askedAt'>,
  now: Date,
): boolean {
  return (
    // Telegram's own refusal of this person: a second copy is refused too, and costs the account.
    r.failed ||
    // A person's own line stands under the customer's: no reply of the AI's passes it, his or another's.
    r.handSinceLine ||
    r.triesOnNewest >= RELAY_TRIES ||
    r.written >= RELAYS_MAX ||
    now.getTime() - r.askedAt.getTime() > AGENT_LIMITS.calcAnswerMaxAgeMs
  );
}

export async function settleRelay(caseId: string, now: Date): Promise<RelaySettled> {
  if (!(await agentEngineReady())) return 'stands';
  const r = await readRelay(caseId);
  if (!r || r.end !== 'lost') return 'stands';
  if ((r.humanUntil !== null && r.humanUntil.getTime() > now.getTime()) || r.handSinceAnswer) {
    if (await closeRelayedCase(caseId, r.token, now)) await redraw(caseId);
    return 'closed';
  }
  if (relayGivenUp(r, now)) return 'for_good';
  const token = await takeRelayBack(caseId, r.token, now);
  if (token === null) return 'stands';
  await redraw(caseId);
  const job: AgentCaseAnswerJob = { kind: 'case_answer', managerUserId: r.managerUserId, peerId: String(r.peerId), caseId, token: String(token) };
  // retryLimit 0 like the door's own (case-answer.ts): a re-delivered model call is a second bill. A job that never
  // reaches the queue leaves the case `answered`, and the sweep hands it back to him in a quarter of an hour.
  await enqueue(JOB_AGENT_EVENT, job, { startAfter: RELAY_AGAIN_S, retryLimit: 0 }).catch((err: unknown) =>
    logger.error({ err, caseId }, '[agent] case answer not queued again'),
  );
  return 'again';
}

/**
 * The same, asked by whoever ended a DRAFT and does not know whether it carried an answer: most do not, and the mark
 * says so in one read by the draft's id. Never throws — the reply that took its place is written and the message is
 * settled, and the sweep asks again within the minute.
 */
export async function settleRelayOfDraft(draftId: string, now: Date): Promise<void> {
  try {
    const [d] = await db
      .select({ kind: agentDrafts.kind, policy: agentDrafts.policy })
      .from(agentDrafts)
      .where(eq(agentDrafts.id, draftId));
    const mark = d ? caseRelayMarkOf(d) : null;
    if (mark) await settleRelay(mark.caseId, now);
  } catch (err) {
    logger.warn({ err, draftId }, '[agent] lost relay not settled');
  }
}

/** The pump's side: a holding line of this draft's has gone — a reply already written from that case's answer keeps the week. */
export async function promiseWeek(holdingDraftId: string): Promise<void> {
  await relayKeepsWeek(holdingDraftId).catch((err: unknown) =>
    logger.warn({ err, draftId: holdingDraftId }, '[agent] relay not given its week'),
  );
}

/** Every copy of the case's card, in the words of where it now stands. A card that cannot be edited costs no move. */
async function redraw(caseId: string): Promise<void> {
  await refreshCaseCard(caseId).catch((err: unknown) => logger.warn({ err, caseId }, '[agent] case card not redrawn'));
}
