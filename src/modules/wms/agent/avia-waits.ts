import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentDrafts, agentSignals } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain } from '../../platform/notifications/staff';
import { clipText } from '../../platform/telegram/format';
import { tashkentDay } from '../../platform/time/tashkent';
import { agentEngineReady } from './config';
import { chatIdentity, identityLabel } from './context';
import { MASKED_PRICE, maskMoney } from './numbers';
import { standingAviaQuestion } from './record';
import { aviaAskedWords } from './record-text';
import { queueSeatCard } from './seat-cards';

/**
 * The flight's address is his to give (17 c), and the card that asked him for it is GONE — a later reply took its place
 * and went by itself on a card that never rang, or the customer fell silent and the day ran out (third check, R2/R6).
 * The question still stands (record `standingAviaQuestion`) and nothing on his phone says so. So the pair hear of it:
 * one message a chat a Tashkent day, for three days, until a person of ours writes to the customer.
 *
 * Two callers, both at the moment a card goes: the run that wrote a reply over the question (run `withStandingAvia`'s
 * mark, a relay's included), and the sweep that let the asking card run out (jobs `expireStaleDrafts`). Never his own
 * ❌ or 🙋: he pressed it, he knows.
 */

/** How long the question is news. Past it the chat's cards still carry its line, and nobody is rung for it. */
export const AVIA_REMIND_MS = 72 * 3_600_000;
/** His own ❌ on the asking card: a reminder this soon after it would answer his press. */
const JUST_PRESSED_MS = 60_000;
/** How much of the question the notice prints. */
const QUESTION_CHARS = 300;

/** Pure: what the pair read. Masked before the cut (half a price would pass for a number); none of the customer's words, no hour. */
export function aviaWaitsText(label: string, question: string): string {
  return [
    `📍 Avia manzili hali berilmagan — ${clipText(label.trim() === '' ? '—' : label, 60)}`,
    `So‘ralgan: «${clipText(maskMoney(aviaAskedWords(question).trim(), MASKED_PRICE), QUESTION_CHARS)}»`,
    'Manzilni mijozga o‘zingiz yozing. Yozganingizdan keyin bu eslatma kelmaydi.',
  ].join('\n');
}

/** Thrown inside the claim's transaction to take it back: nobody was queued the notice (case-by-hand's rule). */
class NoticeUnheard extends Error {}

type Chat = { managerUserId: string; peerId: bigint };

/**
 * Tell the pair, at most once a day. The claim and the message stand or fall together; the night delivers it without a
 * sound like every notice. Never throws: the reply it follows, and the sweep, stand either way.
 */
export async function remindAviaWaits(chat: Chat, wait: { question: string; since: Date }, at: Date): Promise<void> {
  try {
    if (at.getTime() - wait.since.getTime() >= AVIA_REMIND_MS || !(await agentEngineReady())) return;
    const [pressed] = await db
      .select({ id: agentDrafts.id })
      .from(agentDrafts)
      .where(
        and(
          eq(agentDrafts.managerUserId, chat.managerUserId),
          eq(agentDrafts.peerId, chat.peerId),
          eq(agentDrafts.status, 'rejected'),
          gt(agentDrafts.decidedAt, new Date(at.getTime() - JUST_PRESSED_MS)),
          inArray(sql`${agentDrafts.policy} ->> 'forcedQuestion'`, ['avia', 'rail']),
        ),
      )
      .limit(1);
    if (pressed) return;
    const identity = await chatIdentity(chat.managerUserId, chat.peerId);
    const queued = await db.transaction(async (tx) => {
      const claimed = await tx
        .insert(agentSignals)
        .values({
          topic: 'avia_waits',
          managerUserId: chat.managerUserId,
          peerId: chat.peerId,
          leadId: identity.leadId,
          clientId: identity.clientId,
          facts: { since: wait.since.toISOString() },
          dedupeKey: `avia_waits:${chat.managerUserId}:${chat.peerId}:${tashkentDay(at)}`,
          createdAt: at,
        })
        .onConflictDoNothing({ target: agentSignals.dedupeKey })
        .returning({ id: agentSignals.id });
      if (claimed.length === 0) return 0;
      const n = await queueSeatCard(
        {
          managerUserId: chat.managerUserId,
          type: 'AgentNotice',
          text: aviaWaitsText(identityLabel(identity), wait.question),
          extra: { peerId: String(chat.peerId) },
          // Both of them: no card stands behind this that would climb to the deputy after fifteen minutes.
          escalated: true,
        },
        tx,
      );
      if (n === 0) throw new NoticeUnheard();
      return n;
    });
    if (queued > 0) await kickTelegramDrain();
  } catch (err) {
    if (err instanceof NoticeUnheard) logger.info({ peer: String(chat.peerId) }, '[agent] avia address still owed: nobody gets the notice');
    else logger.warn({ err, peer: String(chat.peerId) }, '[agent] avia address still owed: not told');
  }
}

/** Cards that ran out unanswered (jobs `expireStaleDrafts`): the ones whose question for the address still stands are told of. */
export async function remindExpiredAvia(chats: readonly Chat[], at: Date): Promise<void> {
  for (const chat of chats) {
    try {
      const standing = await standingAviaQuestion(chat.managerUserId, chat.peerId);
      if (standing) await remindAviaWaits(chat, { question: standing.question, since: standing.askedAt }, at);
    } catch (err) {
      logger.warn({ err, peer: String(chat.peerId) }, '[agent] expired avia question not read');
    }
  }
}
