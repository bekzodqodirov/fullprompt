import type { InboxOp } from '../../platform/telegram/staff-bot';
import { closeComplaint, COMPLAINT_CLOSE_WORDS } from './complaint-case';
import { giveBack, holdLonger, personName, RETURN_NOTE_MAX, type LastLineAnswer, type ReturnRefusal } from './takeover';

/**
 * «AI qutisi»'s doors: one press on an `aq:` button, or the same press from the page (stage 3a). WHO pressed is
 * re-derived here from his row and never from the button — a card is forwarded, and a chat id is not a session: an
 * op about a case asks `openRouteOf` (his own open place) or `maySpeak` (the account's people), as `ag:i` does.
 *
 * Every op is a RECORD entry, so an op added to the grammar is a compile error until somebody answers it. An op whose
 * package is not built yet says so in words: a press is never silence (#939).
 */

export interface InboxPressOut {
  toast: string;
  /** Said in the chat too, when a toast is too small for it. */
  reply?: string;
  /** The message pressed has nothing left to press. */
  closeButtons?: boolean;
}

export type InboxHandler = (userId: string, id: string, digest: string | undefined, now: Date) => Promise<InboxPressOut>;



/** «↪️ Meniki emas»: his own open place in the question, and nobody else's — a forwarded card presses nothing. */
const notMine: InboxHandler = async (userId, caseId, _digest, now) => {
  const { releaseCase } = await import('./case-route-job');
  return (await releaseCase(caseId, userId.toLowerCase(), now))
    ? { toast: '↪️ Qaytarildi', closeButtons: true }
    : { toast: 'Bu savol endi sizda emas', closeButtons: true };
};

/** «✅ Tekshirdim» on a signal: whoever it was sent to (signal-ack.ts). */
const ack: InboxHandler = async (userId, signalId, _digest, now) => {
  const { ackSignal } = await import('./signal-ack');
  const done = await ackSignal(userId, signalId, now);
  if (done === 'not_yours') return { toast: 'Bu xabar sizga emas' };
  if (done === 'not_ready') return { toast: 'Server hali yangilanmagan — keyinroq bosing' };
  return { toast: done === 'acked' ? '✅ Tekshirildi' : 'Allaqachon tekshirilgan', closeButtons: true };
};

/** What the pair hears when the chat is no longer the card's to give (L16): named, so nobody presses it twice. */
async function returnRefusalOut(r: { code: ReturnRefusal; heldBy?: string }): Promise<InboxPressOut> {
  switch (r.code) {
    case 'not_ready':
      return { toast: 'Baza yangilanmagan — administratorga ayting' };
    case 'not_found':
      return { toast: 'Topilmadi', closeButtons: true };
    case 'not_allowed':
      return { toast: 'Bu suhbatni faqat rahbar yoki o‘rinbosar qaytaradi' };
    case 'returned':
      return { toast: 'Suhbat allaqachon AI’ga qaytgan', closeButtons: true };
    case 'moved': {
      const name = r.heldBy ? await personName(r.heldBy) : null;
      return { toast: name ? `Suhbat ${name}da — bu tugma eskirgan` : 'Suhbat holati o‘zgargan — bu tugma eskirgan', closeButtons: true };
    }
  }
}

/** What happens to the customer's last line now that the chat is the AI's — said, or he waits for a reply nobody owes. */
export const RETURNED_LINE_WORDS: Record<LastLineAnswer, string> = {
  queued: '🤖 Suhbat AI’ga qaytdi — mijozning oxirgi xabariga hozir javob tayyorlaydi.',
  none: '🤖 Suhbat AI’ga qaytdi — mijozning keyingi xabariga javob beradi.',
  too_old: '🤖 Suhbat AI’ga qaytdi. Mijozning oxirgi xabari eski — unga o‘zingiz yozing, AI keyingisiga javob beradi.',
  spent: '🤖 Suhbat AI’ga qaytdi. Mijozning oxirgi xabariga AI qayta yozolmaydi — unga o‘zingiz yozing.',
};

/** «🤖 AI davom etsin» / «🤖 Ha, davom etsin». */
const giveBackPress: InboxHandler = async (userId, id, _digest, now) => {
  const r = await giveBack(userId, id, now);
  if (!r.ok) return returnRefusalOut(r);
  return { toast: '🤖 Suhbat AI’ga qaytdi', reply: RETURNED_LINE_WORDS[r.line], closeButtons: true };
};

/**
 * A swipe-reply to his take-over card: the chat goes back WITH what he agreed («narxni 210 dedim»). The note is the
 * AI's to read, never the customer's (record-text), and a figure in it is his (numbers, origin `owner`) — a reply that
 * says it still comes to a card.
 */
export async function giveBackWithNote(userId: string, id: string, text: string, now: Date = new Date()): Promise<string> {
  const note = text.trim();
  if ([...note].length > RETURN_NOTE_MAX) return `Izoh uzun — ${RETURN_NOTE_MAX} belgigacha yozing. Suhbat hozircha sizda.`;
  const r = await giveBack(userId, id, now, note);
  if (!r.ok) return (await returnRefusalOut(r)).toast;
  return `${RETURNED_LINE_WORDS[r.line]}\n📝 Izohingiz AI’ga berildi, mijozga ko‘rinmaydi.`;
}

/** «🙋 Yana 24 soat». */
const holdLongerPress: InboxHandler = async (userId, id, _digest, now) => {
  const r = await holdLonger(userId, id, now);
  if (!r.ok) return returnRefusalOut(r);
  return { toast: '🙋 Suhbat yana 24 soat sizda — AI yozmaydi', closeButtons: true };
};

/**
 * «✅ Yopildi» on a complaint. The decision is asked for in words and no wait is armed: it is optional, and a wait would
 * file his next text here — a client's code, a question — as the decision of a complaint already closed. A reply to the
 * card says it (bot-door `agentCardFor`), now or tomorrow.
 */
const closeComplaintPress: InboxHandler = async (userId, id, _digest, now) => {
  const r = await closeComplaint(userId, id, now);
  // The same «✅ Yopildi» stands on a hand-over nobody could be given (stage 3a P3): no decision is asked for there.
  if (!r.ok && r.code === 'not_found') {
    const { closeHandover } = await import('./handover');
    return HANDOVER_CLOSED[await closeHandover(userId, id, now)];
  }
  if (!r.ok) return { toast: COMPLAINT_CLOSE_WORDS[r.code], ...(r.code === 'closed' ? { closeButtons: true } : {}) };
  return {
    toast: '✅ Shikoyat yopildi',
    reply: '✅ Shikoyat yopildi. Qaror nima bo‘lganini saqlamoqchi bo‘lsangiz, shikoyat kartasiga javob qilib bir qator yozing — mijozga bormaydi.',
  };
};

const HANDOVER_CLOSED: Record<'closed' | 'not_found' | 'not_yours' | 'has_task', InboxPressOut> = {
  closed: { toast: '✅ Yopildi', closeButtons: true },
  not_found: { toast: 'Allaqachon yopilgan', closeButtons: true },
  not_yours: { toast: 'Buni faqat rahbar yoki o‘rinbosar yopadi' },
  has_task: { toast: 'Bu iltimos bo‘yicha topshiriq bor — topshiriqdan yoping' },
};

/** Who fills which (docs/ai-toliq/qurish/STAGE-3A-KERNEL.md): P2 — nm, ak · P4 — sc · P5 — gb, ex, cx. */
const HANDLERS: Record<InboxOp, InboxHandler> = {
  nm: notMine,
  sc: async (userId, id, digest, now) => (await import('./handover')).sellerCalls(userId, id, digest, now),
  gb: giveBackPress,
  ex: holdLongerPress,
  cx: closeComplaintPress,
  ak: ack,
  // A code the AI's number opened (stage 5): code-press.ts.
  kt: async (...a) => (await import('./code-press')).cancelAndTell(...a),
  kw: async (...a) => (await import('./code-press')).cancelSilently(...a),
  kr: async (...a) => (await import('./code-press')).rightCode(...a),
  ky: async (...a) => (await import('./code-press')).closeIdle(...a),
  kn: async (...a) => (await import('./code-press')).keepIdle(...a),
  // Stage 8: the day's greetings are held back; nothing of the chats themselves changes.
  fd: async (userId, id, _digest, now) => {
    const r = await (await import('./friday')).takeDayOff(userId, id, now);
    if (r.ok) return { toast: `⏸ Bugun yozilmaydi (${r.n} mijoz)`, closeButtons: true };
    if (r.code === 'forbidden') return { toast: 'Buni faqat rahbar yoki o‘rinbosar to‘xtatadi' };
    return { toast: 'Bugungi ro‘yxat allaqachon yuborilgan yoki to‘xtatilgan', closeButtons: true };
  },
  da: async (userId, id, _d, now) => (await import('./concession-press')).givePercent(userId, id, 0, now),
  db: async (userId, id, _d, now) => (await import('./concession-press')).givePercent(userId, id, 1, now),
  dn: async (userId, id, _d, now) => (await import('./concession-press')).refuseDiscount(userId, id, now),
};

export async function inboxPress(userId: string, op: InboxOp, id: string, digest?: string, now: Date = new Date()): Promise<InboxPressOut> {
  return HANDLERS[op](userId, id, digest, now);
}
