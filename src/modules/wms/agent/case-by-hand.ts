import { logger } from '../../platform/logger';
import { refreshCaseCard } from './case-card';
import { closeCasesPersonAnswered } from './cases';
import { agentEngineReady } from './config';

/**
 * A person of ours answered the customer HIMSELF — on his phone, or from the CRM's own box — while the AI's question
 * about that customer still stood on a card (stage 1b P2; the review of the fixes, SEND 9). The draft beside it was
 * always retired («o‘zingiz javob berdingiz», jobs `retireOnHumanReply`); the question was not: after fifteen working
 * minutes it climbed to the deputy, and a week later the pair read «Mijozga javob ketmadi» about a customer who had his
 * answer the same morning.
 *
 * So every open question asked BEFORE his message is settled (cases `closeCasesPersonAnswered`) and its card says who
 * wrote (case-card `CASE_BY_HAND_LINE`), with nothing left to press. If the customer's question is still not answered he
 * asks it again, and the AI asks again: a new question, a new card.
 *
 * Two callers, the draft's own two: the hook the listener queues when it stores his line, and the minute sweep for the
 * line the hook never carried (a CRM reply on its way, a worker that died). A run does not settle anything — it only
 * reads that he was answered (holding `OpenCaseLine.byHand`) and owes him no holding line.
 */
export async function settleCasesAnsweredByHand(
  chat: { managerUserId: string; peerId: bigint } | null,
  now: Date = new Date(),
): Promise<number> {
  if (!(await agentEngineReady())) return 0;
  const closed = await closeCasesPersonAnswered(chat, now);
  for (const id of closed) {
    await refreshCaseCard(id).catch((err: unknown) => logger.warn({ err, caseId: id }, '[agent] settled case card not redrawn'));
  }
  return closed.length;
}
