import { serverSecret } from '../../platform/auth/server-mac';
import { db, type Db, type Tx } from '../../platform/db/client';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { MASKED_PRICE, maskMoney } from './numbers';
import { soleReader, type CardReader } from './card-reader';
import { cardSightFor, recipientsOf, seatSpeakers, type CardSight } from './speakers';

/** One recipient, as `card-reader.ts doerFor` reads him — the names of whoever the card tells about are the caller's. */
export type SeatReader = Pick<CardReader, 'id' | 'sole'>;

/**
 * Every agent card that is not a draft's own — a notice, a cap, a calc answer, a stranger, a code echo, a lesson's
 * redraft, the tariff notice — goes where the draft's card goes (stage 1b P3, docs/ai-toliq/qurish/STAGE-1B-1C.md
 * §4.3): `cardRecipients(managerUserId)`, i.e. the holder on a person's own account, and the designated supervisor
 * while the holder IS the AI seat (nobody signs in as the seat: a card in its own chat is a card nobody reads). The
 * draft's card has its own writer (`drafts.ts createDraft`, which re-points rows); everything else comes through
 * here, and `tests/unit/agent-speakers-wire.test.ts` lists the sites that may still name a recipient by hand.
 *
 * Law 4 (§5, his answer 17): a card that carries money is drawn per reader's sight (`text` as a function), and so is
 * one that tells what a person did (review OWN-1); a card that does neither passes one string and reads no grants.
 */
export interface SeatCardInput {
  /** The account the card is about: the chat's `managerUserId`, or the agent's holder for an account-wide card. */
  managerUserId: string;
  type: string;
  /**
   * The words — one string for every reader, or drawn per reader: in his sight when the card carries a figure, and to
   * HIM when it tells what a person did (card-reader.ts — «javobingiz» is only ever the answerer's own copy's word).
   */
  text: string | ((sight: CardSight, reader: SeatReader) => string | Promise<string>);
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
  const speakers = await seatSpeakers(input.managerUserId, handle);
  // `cardRecipients`' own rule, over the speakers read once: they also say whose the card's one reader is.
  const routed = recipientsOf(speakers, input.escalated === true);
  const recipients = input.alsoTo ? [...new Set([...routed, input.alsoTo.toLowerCase()])] : routed;
  let queued = 0;
  for (const userId of recipients) {
    const text =
      typeof input.text === 'string'
        ? input.text
        : await input.text(await cardSightFor(userId, handle), { id: userId, sole: soleReader(speakers, userId) });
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

/**
 * Would the ✅'s own digest TELL this reader the figure his copy hides (review LEAK-2)? The digest is over the stored
 * words — it has to be, a press approves what goes — and it travels in the button. Under the server's key nobody can
 * compute it (card `cardDigest`); with no key worth the name (`SESSION_SECRET` unset, or the example file's own value)
 * it is a public hash, and the hidden price is found by trying figures until one matches. Then a copy that hides a price
 * carries no ✅ and says why; every other copy, and every card without a price, is as it was.
 */
export function digestTells(sight: CardSight, text: string): boolean {
  return serverSecret() === null && hidesPrice(sight, text);
}

/** …and what that copy says instead of the ✅ — the cure is one line of the server's `.env`. */
export const NO_KEY_LINE = '🔒 ✅ bu nusxada chiqmaydi: serverda SESSION_SECRET sozlanmagan — narxli javobni narxni ko‘radigan odam tasdiqlaydi.';
