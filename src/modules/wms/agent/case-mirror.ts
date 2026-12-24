import { eq } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { db } from '../../platform/db/client';
import { crmActivities } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { insertThreadMessageInTx } from '../crm/thread';
import { maskPhones, readCaseFacts } from './case-card';
import { caseTextFor } from './case-sight';
import { lastFourOfCards } from './colleague';
import { openCalcOf } from './routing';

/** Fixed: a note's id is the question's (or the answer's) own, so a second run finds it and writes nothing. */
const MIRROR_NS = '7f2f0c1e-6a0f-5b0e-9d1a-3c6a51b0c0a5';

/**
 * A customs question a colleague was asked, kept where the calculation's people read (stage 3a P2): the question and the
 * answer as two notes of the open calculation's thread, by the account the chat is on.
 *
 * The thread is read by everybody who opens the calculation, whatever each may see of money, so BOTH are rendered at the
 * sight that sees none (judged L5) — whoever typed the answer — and carry no phone and no whole card number. They ping
 * nobody: the people of the question had their own card. A question that never went by the routing is 1b's and is not
 * copied anywhere; no open calculation, no thread to keep it in.
 *
 * Best effort: the answer is stored and on its way before this runs, and a note that failed is not worth its loss.
 */
export async function mirrorCustomsCase(caseId: string, token: string): Promise<number> {
  try {
    const facts = await readCaseFacts(caseId);
    if (!facts || facts.topic !== 'customs' || facts.routes.length === 0) return 0;
    const answer = facts.answer;
    if (!answer) return 0;
    const calc = await openCalcOf(facts.managerUserId, facts.peerId);
    if (!calc) return 0;
    const shown = (text: string) => lastFourOfCards(maskPhones(caseTextFor({ question: text, lines: [] }, { sight: 'none' }, 'colleague').question));
    const lines = [
      { id: uuidv5(`${facts.caseId}:question`, MIRROR_NS), body: `❓ AI so‘radi: ${shown(facts.question)}` },
      { id: uuidv5(`${facts.caseId}:answer:${token}`, MIRROR_NS), body: `✍️ ${facts.answeredBy?.name ?? 'Hamkasb'}: ${shown(answer)}` },
    ];
    let written = 0;
    // A transaction each: two notes of one would share `created_at`, and the thread would draw them in either order.
    for (const n of lines) {
      const [there] = await db.select({ id: crmActivities.id }).from(crmActivities).where(eq(crmActivities.id, n.id));
      if (there) continue;
      await db.transaction((tx) =>
        insertThreadMessageInTx(tx, { id: n.id, ref: { kind: 'calc', id: calc.id }, body: n.body, actorId: facts.managerUserId }),
      );
      written += 1;
    }
    return written;
  } catch (err) {
    logger.warn({ err, caseId }, '[agent] customs answer not kept in the calculation’s thread');
    return 0;
  }
}
