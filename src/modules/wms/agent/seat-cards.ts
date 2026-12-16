import { db, type Db, type Tx } from '../../platform/db/client';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { MASKED_PRICE, maskMoney } from './numbers';
import { cardRecipients, cardSightFor, type CardSight } from './speakers';

/**
 * Every agent card that is not a draft's own — a notice, a cap, a calc answer, a stranger, a code echo, a lesson's
 * redraft, the tariff notice — goes where the draft's card goes (stage 1b P3, docs/ai-toliq/qurish/STAGE-1B-1C.md
 * §4.3): `cardRecipients(managerUserId)`, i.e. the holder on a person's own account, and the designated supervisor
 * while the holder IS the AI seat (nobody signs in as the seat: a card in its own chat is a card nobody reads). The
 * draft's card has its own writer (`drafts.ts createDraft`, which re-points rows); everything else comes through
 * here, and `tests/unit/agent-speakers-wire.test.ts` lists the sites that may still name a recipient by hand.
 *
 * Law 4 (§5, his answer 17): a card that carries money is drawn per reader's sight (`text` as a function); a card
 * that carries none passes one string and reads no grants at all.
 */
export interface SeatCardInput {
  /** The account the card is about: the chat's `managerUserId`, or the agent's holder for an account-wide card. */
  managerUserId: string;
  type: string;
  /** The words — one string for every reader, or per reader's sight when the card carries a figure. */
  text: string | ((sight: CardSight) => string);
  /**
   * The payload beside the words. Per RECIPIENT when a button names who the card was sent to — the tariff notice's
   * «✅ Tarif to'g'ri» confirms only from the chat it went to (`bot-door.ts tariffPress`).
   */
  extra?: Record<string, unknown> | ((userId: string) => Record<string, unknown>);
  /** The deputy beside the supervisor (§4.3's escalation). Absent = not escalated. */
  escalated?: boolean;
  /**
   * One more reader the routing would not reach: the person whose OWN act the card answers — a code the deputy typed
   * is echoed to the deputy as well (bot-door `codeEcho`). Read with his own sight like everyone else; the caller has
   * already asked `maySpeakForSeat` of him.
   */
  alsoTo?: string;
}

/**
 * Queue the card on the caller's handle — inside a transaction, its recipients AND their sight are read on that
 * transaction (#714, `tests/unit/tx-pool.test.ts`: the handle LAST with the pool as its default, the shape that fence
 * reads as «pooled only when nobody passes one»). Returns how many rows went `pending` (muted ones are written and not
 * counted), exactly like `queueStaffTelegram`; never kicks the drain — the caller does, after its commit.
 */
export async function queueSeatCard(input: SeatCardInput, handle: Db | Tx = db): Promise<number> {
  const routed = await cardRecipients(input.managerUserId, { escalated: input.escalated === true }, handle);
  const recipients = input.alsoTo ? [...new Set([...routed, input.alsoTo.toLowerCase()])] : routed;
  const texts = new Map<CardSight, string>();
  let queued = 0;
  for (const userId of recipients) {
    let text: string;
    if (typeof input.text === 'string') {
      text = input.text;
    } else {
      const sight = await cardSightFor(userId, handle);
      const drawn = texts.get(sight) ?? input.text(sight);
      texts.set(sight, drawn);
      text = drawn;
    }
    const extra = typeof input.extra === 'function' ? input.extra(userId) : input.extra;
    queued += await queueStaffTelegram(handle, { userIds: [userId], type: input.type, text, ...(extra ? { extra } : {}) });
  }
  return queued;
}

/** The same card outside any transaction: queued on the pool, then the drain is kicked (`notifyStaffTelegram`'s shape). */
export async function notifySeatCard(input: SeatCardInput): Promise<number> {
  const queued = await queueSeatCard(input);
  if (queued > 0) await kickTelegramDrain();
  return queued;
}

/**
 * Words that may hold a client price — the reply, his answer, a held price, the customer's own lines — as one reader may
 * read them (law 4, his answer 17): the VED's sight (`none`) reads them with every money figure masked
 * (numbers.ts `maskMoney`), a seller and the owner read them whole. Never for the VED figure itself: who may read THAT
 * is the caller's own branch (`all` and `none`, never `own`).
 */
export function priceWordsFor(sight: CardSight, text: string): string {
  return sight === 'none' ? maskMoney(text, MASKED_PRICE) : text;
}

/**
 * Whether these words hold a money figure this reader may not read (law 4) — true only for the VED's sight (`none`) and
 * only when `priceWordsFor` would mask something. It is the door of ✏️ and of «his own words» for such a speaker
 * (decide.ts `price_hidden`): a text he cannot see whole is a text he cannot rewrite, while ✅ and ❌ — which send or drop
 * the words exactly as the machine wrote them — stay his (his answer 7 a).
 */
export function hidesPrice(sight: CardSight, text: string): boolean {
  return sight === 'none' && maskMoney(text, MASKED_PRICE) !== text;
}
