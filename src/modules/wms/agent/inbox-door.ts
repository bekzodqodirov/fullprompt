import type { InboxOp } from '../../platform/telegram/staff-bot';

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

export const NOT_BUILT_WORDS = 'Bu tugma hali tayyor emas';

const notBuilt: InboxHandler = async () => ({ toast: NOT_BUILT_WORDS });

/** «↪️ Meniki emas»: his own open place in the question, and nobody else's — a forwarded card presses nothing. */
const notMine: InboxHandler = async (userId, caseId, _digest, now) => {
  const { releaseCase } = await import('./case-route-job');
  return (await releaseCase(caseId, userId.toLowerCase(), now))
    ? { toast: '↪️ Qaytarildi', closeButtons: true }
    : { toast: 'Bu savol endi sizda emas', closeButtons: true };
};

/** Who fills which (docs/ai-toliq/qurish/STAGE-3A-KERNEL.md): P2 — nm, ak · P4 — sc · P5 — gb, ex, cx. */
const HANDLERS: Record<InboxOp, InboxHandler> = {
  nm: notMine,
  sc: notBuilt,
  gb: notBuilt,
  ex: notBuilt,
  cx: notBuilt,
  ak: notBuilt,
};

export async function inboxPress(userId: string, op: InboxOp, id: string, digest?: string, now: Date = new Date()): Promise<InboxPressOut> {
  return HANDLERS[op](userId, id, digest, now);
}
