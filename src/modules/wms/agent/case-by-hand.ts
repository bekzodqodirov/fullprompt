import { db, type Db, type Tx } from '../../platform/db/client';
import { agentSignals } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain } from '../../platform/notifications/staff';
import { clipText } from '../../platform/telegram/format';
import { CASE_BY_HAND_ADVICE, handLines, readCaseFacts, refreshCaseCard, type CaseFacts } from './case-card';
import { casesClosedByHand, closeCasesPersonAnswered } from './cases';
import { agentEngineReady } from './config';
import type { AgentContext } from './context';
import { normalizeDigits } from './digits';
import { MASKED_PRICE, maskMoney } from './numbers';
import { personWroteSince } from './person-wrote';
import { queueSeatCard } from './seat-cards';
import { isAddressWord } from './style';
import { isGreeting, isNudge } from './worthy';

/**
 * A person of ours answered the customer HIMSELF — on his phone, or from the CRM's own box — while the AI's question
 * about that customer still stood on a card (stage 1b P2; the review of the fixes, SEND 9). The draft beside it was
 * always retired («o‘zingiz javob berdingiz», jobs `retireOnHumanReply`); the question was not: after fifteen working
 * minutes it climbed to the deputy, and a week later the pair read «Mijozga javob ketmadi» about a customer who had his
 * answer the same morning.
 *
 * So every open question asked BEFORE his message is settled (cases `closeCasesPersonAnswered`) and its card says who
 * wrote and what (case-card `CASE_BY_HAND_LINE`), with nothing left to press. ANY line of his settles it: the machine
 * cannot tell an answer from «👍» or «hozir», and from that line on the AI keeps out of the chat for the pause — a
 * customer who was promised an answer and asks again inside it is answered by nobody. The pair hear of him instead,
 * once for that question (`sayStillAsked`).
 *
 * Two callers settle, the draft's own two: the hook the listener queues when it stores his line, and the minute sweep
 * for the line the hook never carried (a CRM reply on its way, a worker that died). A run only reads that he was
 * answered (holding `OpenCaseLine.byHand`) and owes him no holding line — except the one that finds the customer
 * writing on, which settles first: the question the minute has not reached yet is told of as well.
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

/**
 * How long a question closed by hand may still be what the customer writes about. The pause runs from a person's NEWEST
 * line, so a colleague who writes twice keeps the AI out past any count from the closing; a day later it is a new
 * conversation.
 */
const STILL_ASKED_MS = 24 * 3_600_000;

/** How much of a question the notice prints: it is on the closed card whole. */
const QUESTION_CHARS = 300;

/** Emoji with their skin tones and joiners: «ok👍🏻» and «rahmat 🙏🏼» say what the bare words say. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]/gu;

/**
 * Pure: do these lines of the customer's SAY something? «Ok, rahmat», «xo‘p aka», «??», a greeting and a sticker ask for
 * nothing — the house's own nudges (worthy `isNudge`), read word by word here: an acknowledgement is typed as two or
 * three of them. A photo, a voice note or a file always does.
 */
export function writesOn(lines: readonly { body: string; media: string | null }[]): boolean {
  return lines.some((m) => {
    if (m.media !== null && m.media !== 'other') return true;
    const body = normalizeDigits(m.body).replace(EMOJI, ' ');
    if (isNudge(body) || isGreeting(body)) return false;
    const words = body.split(/[\s.,!?;:()،؛؟。、]+/u).filter((w) => w !== '');
    // «xo‘p», «bo‘pti»: the nudge list spells them with one apostrophe or none, a phone with any.
    return !words.every((w) => isNudge(w) || isNudge(w.replace(/['‘’ʻ]/gu, '')) || isAddressWord(w));
  });
}

/** Pure: what the pair read. No hour — nobody knows when the AI answers him next — and none of the customer's words. */
export function stillAskedText(label: string, questions: readonly string[], hand: CaseFacts['hand']): string {
  const lines = handLines(hand);
  return [
    `✍️ Mijoz yana yozdi — ${clipText(label.trim() === '' ? '—' : label, 60)}`,
    'AI javob yozmadi: bu chatga xodim o‘zi yozgan.',
    // Masked before the cut, like the card's own lines: half a price would pass for a number.
    ...questions.map((q) => `AI so‘ragan savol: «${clipText(maskMoney(q.trim(), MASKED_PRICE), QUESTION_CHARS)}»`),
    ...(lines.length > 0 ? ['Xodim yozgani:', ...lines] : []),
    `${questions.length > 1 ? 'Savollar' : 'Savol'} shu bilan yopilgan. ${CASE_BY_HAND_ADVICE}`,
  ].join('\n');
}

type ChatOfCase = Pick<CaseFacts, 'managerUserId' | 'peerId' | 'clientId' | 'leadId'>;

/** One message about a question closed by hand, ever, whichever of the two says it first (loop `loopNoticeOnce`'s claim). */
async function claimQuestion(handle: Db | Tx, caseId: string, chat: ChatOfCase, at: Date): Promise<boolean> {
  const claimed = await handle
    .insert(agentSignals)
    .values({
      topic: 'case_by_hand',
      managerUserId: chat.managerUserId,
      peerId: chat.peerId,
      leadId: chat.leadId,
      clientId: chat.clientId,
      facts: { caseId },
      dedupeKey: `case_by_hand:${caseId}`,
      createdAt: at,
    })
    .onConflictDoNothing({ target: agentSignals.dedupeKey })
    .returning({ id: agentSignals.id });
  return claimed.length > 0;
}

/**
 * The pair have just read, in another message, that this question ended over a line written by hand (case-answer-job
 * `giveBackAndTell`): the customer writing on is not told of it again. Never throws — a claim lost is one message more.
 */
export async function questionTold(caseId: string, chat: { managerUserId: string; peerId: bigint }, at: Date): Promise<void> {
  try {
    if (await agentEngineReady()) await claimQuestion(db, caseId, { ...chat, clientId: null, leadId: null }, at);
  } catch (err) {
    logger.warn({ err, caseId }, '[agent] question closed by hand not marked as told');
  }
}

/** Thrown inside the claims' transaction to take them back: nobody was queued the notice. */
class NoticeUnheard extends Error {}

/**
 * The customer writes on and the AI keeps out of the chat after a person's line (run.ts, the `human_active` refusal):
 * was he promised an answer to a question that line closed? Then the pair hear of him ONCE for that question — not when
 * a person has written again since, nor for a question he was promised nothing about, and not for «ok, rahmat». The
 * claims and the message stand or fall together. Never throws: the refusal stands either way.
 */
export async function sayStillAsked(
  ctx: Pick<AgentContext, 'managerUserId' | 'peerId' | 'anchor' | 'burst' | 'identity'>,
  at: Date,
): Promise<void> {
  const { managerUserId, peerId, anchor } = ctx;
  const chat = { managerUserId, peerId };
  try {
    if (!anchor || !(await agentEngineReady())) return;
    await settleCasesAnsweredByHand(chat, at);
    const asked = (await casesClosedByHand(chat, new Date(at.getTime() - STILL_ASKED_MS))).filter((c) =>
      writesOn(ctx.burst.filter((m) => m.tgMessageId > c.anchorTgMessageId)),
    );
    if (asked.length === 0) return;
    if (await personWroteSince({ ...chat, tgMessageId: anchor.tgMessageId, at: anchor.sentAt }, db)) return;
    const facts: CaseFacts[] = [];
    for (const c of asked) {
      const read = await readCaseFacts(c.id);
      if (read) facts.push(read);
    }
    const queued = await db.transaction(async (tx) => {
      const fresh: CaseFacts[] = [];
      for (const f of facts) {
        const whose = { ...chat, clientId: ctx.identity.clientId, leadId: ctx.identity.leadId };
        if (await claimQuestion(tx, f.caseId, whose, at)) fresh.push(f);
      }
      const first = fresh[0];
      if (!first) return 0;
      const n = await queueSeatCard(
        {
          managerUserId,
          type: 'AgentNotice',
          text: stillAskedText(first.label, fresh.map((f) => f.question), first.hand),
          extra: { peerId: String(peerId) },
          // Both of them: the question is closed, so nothing climbs to the deputy after fifteen minutes.
          escalated: true,
        },
        tx,
      );
      if (n === 0) throw new NoticeUnheard();
      return n;
    });
    if (queued > 0) await kickTelegramDrain();
  } catch (err) {
    if (err instanceof NoticeUnheard) logger.info({ peer: String(peerId) }, '[agent] customer still asking not told: nobody gets the notice');
    else logger.warn({ err, peer: String(peerId) }, '[agent] customer still asking not told');
  }
}
