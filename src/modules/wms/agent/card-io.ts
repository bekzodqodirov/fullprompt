import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentDrafts, agentOutbox, auditLog, notifications, tgMessageFlags, tgMessages, users } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { composeStaffMessage } from '../../platform/notifications/service';
import { keyboardOf, STAFF_TEXT_CAP } from '../../platform/notifications/staff-html';
import { editText } from '../../platform/telegram/send';
import { buttonsFor } from '../../platform/telegram/staff-bot';
import { clipUnits } from '../../platform/text/clip';
import { ANSWER_STALE_NOTE, autoCountingDown, autoPayload, withAutoLine } from './auto-card';
import { destinationNote } from './calc-destination';
import type { AutoCardState } from './auto-send';
import { agentCardText, BLOCK_REMEDY, cardAsks, cardDrawsSend, cardExtra, cardTeaches, CardTooLong, digestBody, joinedBody, lessonRewritingNow, type CardInput } from './card';
import { clock, doerFor, heldLine, LOST_WORDS_NOTE, lostWordsLine, personNames, placedLine, soleReader, type CardReader } from './card-reader';
import { lastFourOfCards } from './colleague';
import { AUTO_OFF_CANCEL, readAgentConfig } from './config';
import { anchorAgeWords, anchorMaxAgeMsFor } from './anchor-clock';
import { handOf, placedWords } from './hand';
import { HUMAN_TAKEOVER_HOURS } from './limits';
import { systemCardLine, systemGlossUz } from './system-reply';
import type { ComposedAction, DraftPolicyJson } from './types';
import { cancellable, CANCELLED_BY_HOLDER } from './web-thread';
import { openCalcCapFor } from '../../platform/settings/calc-cap';
import { outboxTurnRowFor, promisedHour } from './outbox-parts';
import { MASKED_PRICE, maskMoney } from './numbers';
import { AVIA_ADDRESS_ORDER, aviaAskedWords } from './record-text';
import { digestTells, editHidesPrice, NO_KEY_LINE, priceWordsFor } from './seat-cards';
import type { PolicyHit } from './policy';
import { cardSightFor, mayApprove, seatSpeakers, type CardSight, type Speakers } from './speakers';
import { sightWords } from './sight-words';

/**
 * The card's IO: render a draft's card from its STORED row and put it where
 * he reads it — the notification row (a copy not yet sent goes out with the
 * new words) and the Telegram copy already sent (edited in place, buttons
 * redrawn by the bot's own `buttonsFor`). Best-effort by nature: Telegram
 * refuses edits to a message older than 48 hours.
 */

export type DraftRow = typeof agentDrafts.$inferSelect;

/** What an approved reply's row says of its leaving: the pump's next step, and the hour it was held to, where it was. */
type Leaving = { nextStepAt: Date; releaseAt: Date | null };

/**
 * The approved reply a person may still stop (web-thread `cancellable`) — null once it may not be stopped, or when
 * nothing of the draft was approved. «Bu qoralama endi faol emas», the refusal of a card that is over, was said of a
 * price waiting for 08:00 too: whoever pressed ❌ or 🙋 on the old card read that nothing was left to stop, and the
 * words went in the morning (third check, P4 and nit 3). Both doors ask here before they say it.
 */
export async function stoppableReply(draftId: string): Promise<Leaving | null> {
  const o = await outboxTurnRowFor(draftId);
  return o && cancellable(o) ? o : null;
}

/**
 * The draft's reply as the card reads it: one outbox row — a turn of several parts read as ONE (outbox-parts
 * `outboxTurnRowFor`: its head, the turn's status, and how many of its parts went, of how many). A plain row (no
 * counts) is a turn of one.
 */
type OutboxRow = typeof agentOutbox.$inferSelect & { partNo?: number; partsSent?: number; partsOf?: number };

const SECTION_WORDS: Record<string, string> = {
  yolkira: "yo'lkira",
  rastamojka: 'rastamojka',
  podklyuch: 'podklyuch',
};

function hhmm(d: Date): string {
  const t = new Date(d.getTime() + 5 * 3_600_000);
  return `${String(t.getUTCDate()).padStart(2, '0')}.${String(t.getUTCMonth() + 1).padStart(2, '0')} ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}

/**
 * When an approved reply leaves, as the bot's answers say it: the day with the hour — «08:30» alone, read at 23:00, does
 * not say which morning — and no hour for the next minute. An hour only where the reply was HELD to one (the ✅'s night,
 * or a hold the pump made: each writes `release_at` with the step): under Telegram's «wait 40 minutes», or in an hour
 * whose places are full, the step is only when the row is looked at again, and the reply goes when the wait ends.
 */
export function leavesWords(o: Leaving, now: Date = new Date()): string {
  if (o.nextStepAt.getTime() <= now.getTime() + 60_000) return 'yuborilmoqda';
  return o.releaseAt && o.nextStepAt.getTime() <= o.releaseAt.getTime() ? `${hhmm(o.nextStepAt)} da ketadi` : 'navbatda turibdi';
}

/** The time of day in Tashkent, «17:47» — what the line about his own reply names. */
/**
 * Where a card is read and what the renderer knows besides the row. The
 * bot's ✏️ arms a wait in the bot; the page's opens a box on the page — the
 * words name the door the reader has. `humanPauseMin` is the config's
 * `human_pause_min` (run `eligibilityFacts`: his own LAST message keeps the AI
 * out of the chat that long); absent, the line about his reply says nothing
 * of it. `humanWroteAt` is when his own reply that retired the draft was SENT
 * (`humanReplyAt`); absent, the row's own time stands in for it.
 */
export interface CardRenderOptions {
  surface?: 'bot' | 'web';
  humanPauseMin?: number | null;
  humanWroteAt?: Date | null;
  /**
   * The draft's «o'zi yuborish» state (auto-send `autoCardStateFor`) — the
   * seam the card's auto lines read. Absent or null: the ordinary card.
   */
  auto?: AutoCardState | null;
  /**
   * The holder's open-calc cap (`openCalcCapFor`, SPEC-P2-v2 §1.3) — read by the renderer that has a refusal to
   * name it in; absent, the words say the cap was reached without a figure (never a second constant).
   */
  openCalcCap?: number | null;
  /**
   * The card a calculation landed on while its reply did not go (`LANDED_UNSENT`, SPEC-P2-v2 §1.2) — a deal's code or
   * «lid …», read by the renderer that draws that line; absent, the line names no card.
   */
  landedLabel?: string | null;
  /**
   * Law 4 (speakers `CardSight`, his answer 17): which figures THIS reader may see on the card. Absent = `all`, the
   * card as it always was — the server's own renders (the machine press's fit check, his own text's answer) and the
   * account holder's copy. `own` draws no VED figure (`calcLine`) and reads the server's sentences in words that name
   * neither the VED's price nor the markup (`sightedInput`, sight-words `sightWords`); `none` reads the same words and no
   * money figure anywhere. The keyboard and the ✅'s digest never read this: they are built from the stored draft.
   */
  sight?: CardSight;
  /**
   * Stage 1b P3 (his 5 b, plan §4.3): this copy is the DEPUTY's, and the card reached the deputy because it waited past
   * `agent_escalate_minutes` of working time (agent/escalate.ts) — or took the place of one that did. The card says so
   * first (`DEPUTY_LINE`), while the draft still waits for a press: once it is decided the line would explain a wait that
   * is over. Absent: every other copy — the supervisor's, the holder's, the page's.
   */
  deputyLine?: boolean;
  /**
   * Who reads this copy (review OWN-1, card-reader.ts): a line that tells what a PERSON did says «siz» to that person
   * alone and his name to the other. Absent — the server's own renders, the ones that measure a card — the words read
   * as to its one reader.
   */
  reader?: CardReader | null;
  /** Who took the approved reply back (`CANCELLED_BY_HOLDER`), off the cancel's own audit row — read for that one line. */
  takenBackBy?: string | null;
  /** The page only: would this reader's press be taken? The countdown's lines ask nothing of one whose would not (F14). */
  decides?: boolean;
}

/**
 * The deputy's line on an escalated card (stage 1b P3; plan §6.3 proposes «⏰ {N} daqiqadan beri javobsiz (ish vaqti) —
 * siz ham javob bera olasiz»). Without the minutes on purpose: the line is drawn when the card climbs, again at every
 * redraw (an hour later the «15» would be wrong), and on the next draft that inherits the climb inside `createDraft`'s
 * transaction, where no setting may be read (#714). The chat, not the draft: an inherited card is new, its chat is not.
 */
export const DEPUTY_LINE =
  'Bu karta rahbarda ish vaqtida javobsiz turib qoldi — shuning uchun sizga ham keldi. Rahbar ham ko‘rib turibdi; kim birinchi bossa, o‘shaniki o‘tadi.';

/** «2 soat» for whole hours, «90 daqiqa» otherwise — the config is minutes, he reads time. */
function pauseWords(min: number): string {
  return min >= 60 && min % 60 === 0 ? `${min / 60} soat` : `${min} daqiqa`;
}

export const CANCEL_WORDS: Record<string, string> = {
  agent_off: "AI o'chirildi",
  owner_changed: "akkaunt o'zgardi",
  sending_disabled: "yuborish o'chirilgan",
  account_paused: "akkaunt to'xtatilgan",
  anchor_gone: "mijoz xabari o'chirildi",
  anchor_edited: 'mijoz xabarini o‘zgartirdi',
  anchor_superseded: 'mijoz yangi savol yozdi',
  human_replied: "o'zingiz javob berdingiz",
  // A newer reply of the agent's own went after the line this one answers (send-step `ownSent`) — written by the machine
  // or by a person's ✏️, it left as the AI's: nobody typed in the chat, and nobody is told that he did.
  agent_replied: 'mijozga AI orqali yangiroq javob ketdi',
  anchor_too_old: "xabar 24 soatdan eski",
  approval_too_old: 'tasdiq 6 soatdan eski',
  never_wrote: 'mijoz bu akkauntga yozmagan',
  muted: "chatda AI o'chirilgan",
  excluded: 'chat shaxsiy deb belgilangan',
  identity_changed: "chat boshqa mijozga o'tdi",
  // His 🙋 on another card of the same chat, pressed while this one waited (final review K2, decide.ts).
  taken_over: "suhbatni o'zingizga oldingiz (🙋)",
  fact_gone: 'ombor manzili o‘zgardi — bu manzil yuborilmadi',
  stopped_money: 'narxlar to‘xtatilgan — bu narx yuborilmadi',
  // The PDF row alone (stage 4, P3): the reply itself had gone.
  file_missing: 'PDF fayl saqlangan joyidan topilmadi',
  // Since his 6 b the one way a figure stops standing is a VED recalculation of its request (drafts `draftOfferStands`).
  offer_gone: 'VED qayta hisobladi — bu narx endi amal qilmaydi',
  // The machine's estimate priced again at the send gave another figure, or could not be priced (drafts `draftOfferStands`, §1.3).
  estimate_moved: 'narx jadvali o‘zgardi — bu narx yuborilmadi',
  // A VED answer's price priced again at the send no longer stood as quoted (drafts `draftOfferStands`, SPEC-P2-v2 §2.5).
  calc_price_moved: 'VED javobi yoki ustama o‘zgardi — bu narx yuborilmadi',
  // …refused because his own 💵 now stands on the job, or a person's newer offer on the card (fix pass 4: the gate's words).
  calc_owner_priced: 'bu ishga narxni 💵 bilan o‘zingiz bergansiz — AI narxi yuborilmadi',
  calc_person_offer: 'kartada sotuvchining yangiroq narxi turibdi — AI narxi yuborilmadi',
  // His own 💵 on the request the AI priced, while the AI's approved price still waited (calc-loop `priceDraftFromText`).
  owner_price: 'narxni o‘zingiz berdingiz (💵) — AI narxi yuborilmadi',
  // His newer 💵 on the same request while this one of his still waited (calc-loop `priceDraftFromText`, fix pass 1).
  owner_price_again: 'yangi narxingiz (💵) bilan almashtirildi',
  // The web cancel's own lastError (web-thread.ts) — keyed by the constant, so
  // a reworded value still has its word and never prints raw.
  [CANCELLED_BY_HOLDER]: 'o‘zingiz qaytarib oldingiz',
  // A disarm took back what the machine approved and had not yet sent (config `disarmAutoInTx`, fix pass A, C5).
  [AUTO_OFF_CANCEL]: 'o‘zi yuborish o‘chirildi',
  // A later part of a turn whose earlier part ended unsent (outbox-parts `cancelLaterParts`, stage 1b P1): the turn
  // ends there — the head of a turn is its first unsent part, so the card names this only by accident of a race.
  part_cancelled: 'oldingi xabar yuborilmadi',
};

/**
 * The same reasons told to somebody who did not do them (review OWN-1): `CANCEL_WORDS`' sentences that say «siz», with
 * the name of whoever did — or nobody's, where nothing records him (a reply typed on the number's own phone).
 */
const CANCEL_WORDS_OF: Record<string, (name: string | null) => string> = {
  human_replied: () => 'mijozga shu akkauntdan odam javob berdi',
  taken_over: () => 'suhbat «🙋 Suhbat meniki» bilan odamga o‘tdi',
  calc_owner_priced: () => 'bu ishga narx 💵 bilan berilgan — AI narxi yuborilmadi',
  owner_price: () => 'narx 💵 bilan berildi — AI narxi yuborilmadi',
  owner_price_again: () => 'yangi narx (💵) bilan almashtirildi',
  [CANCELLED_BY_HOLDER]: (name) => (name ? `${name} qaytarib oldi` : 'qaytarib olindi'),
};

/** The `policy.stale` a ✅ writes when it finds the chat moved (decide `SUPERSEDED_AS`). */
export type SupersededStale = 'no_redraft' | 'capped' | 'edited' | 'edited_no_redraft' | 'edited_capped' | 'answered';

/** «✍️ Savolga javob» pressed and waiting (spec §2.2) — the status line says where his answer goes. */
export const ANSWER_STATUS_LINE = '✍️ Javobingizni shu botga yozing — AI mijozga o‘zi yozadi.';
/** His answer is in and the AI is writing the customer's words (the queued redraft, §2.2). */
export const ANSWER_TAKEN_LINE = '✍️ Javobingiz olindi — AI javob yozmoqda.';

/**
 * On the reply the AI wrote FROM his answer (`policy.fromAnswer`, §2.2), while it is still the machine's words: the
 * acknowledgement points him at «AI yozgan karta», and this is how that card is told from any other.
 */
export const FROM_ANSWER_LINE = '✍️ Sizning javobingiz asosida yozildi.';

/** «📝 Tuzatish» saved on a card still waiting (spec §3.4): the AI is rewriting THIS reply — its ✅ still sends the old words. */
export const LESSON_REDRAFT_LINE = '📝 Saboq saqlandi — AI shu javobni qayta yozmoqda.';
/** On the reply the AI rewrote after his lesson (`policy.fromLesson`), while it is still the machine's words. */
export const FROM_LESSON_LINE = '📝 Sizning tuzatishingiz asosida qayta yozildi.';

/** The draft waits for his ✍️ answer (`policy.answering`, §2.2). */
export function answeringOf(d: Pick<DraftRow, 'status' | 'policy'>): { since: string; until: string } | null {
  if (d.status !== 'editing') return null;
  const a = ((d.policy ?? {}) as Partial<DraftPolicyJson>).answering;
  return a && typeof a.until === 'string' ? { since: typeof a.since === 'string' ? a.since : '', until: a.until } : null;
}

/**
 * His answer to THIS ✍️ is in — stored since the press (`ownerAnswer.at` ≥ `answering.since`): an answer kept from an
 * earlier ✍️ whose redraft did not come (the «📌/👤» offer reads it) is no answer to the question asked again.
 */
export function answeredNow(d: Pick<DraftRow, 'status' | 'policy'>): boolean {
  const a = answeringOf(d);
  const o = ((d.policy ?? {}) as Partial<DraftPolicyJson>).ownerAnswer;
  return a !== null && o !== undefined && typeof o.at === 'string' && o.at >= a.since;
}

/**
 * A draft retired with a reason of its own (`policy.stale`). The figure on it
 * stopped standing, not because the customer wrote again: a recalculation of
 * the chain a 💵 was typed on (calc-loop `retirePricesOf`), a new avia rate
 * (config `setAviaRate`). Or a ✅ found the chat moved and says how (decide
 * `redraftNewest`): an EDIT of the line is said as an edit, a line he already
 * approved a reply to as answered. Each said as itself — «Mijoz yana yozdi»
 * would send him looking for a message that is not there.
 */
export const STALE_WORDS: Record<
  | SupersededStale
  | 'recalc'
  | 'avia_rate'
  | 'markup'
  | 'owner_answered'
  | 'owner_lesson'
  | 'calc_answer'
  | 'owner_price'
  | 'case_answer',
  string
> = {
  recalc: '🔄 VED qayta hisoblayapti — bu narx endi amal qilmaydi. Yangi javob kelganda narx bering.',
  // His markup changed while the AI's VED price waited (config `setCalcMarkup`, SPEC-P2-v2 §2.1).
  markup: '💱 Ustama o‘zgardi — bu narx yuborilmaydi. Kerak bo‘lsa narxni 💵 bilan bering.',
  avia_rate: '💱 Avia tarifi o‘zgardi — bu narx eskirdi. Mijozga o‘zingiz javob bering.',
  // ✅ found the customer's newer message and no run will draft it:
  // «— yangi qoralama» would promise a card that never comes.
  no_redraft: '↪️ Mijoz yana yozdi — bu javob ketmaydi. Yangi xabariga o‘zingiz javob bering.',
  // …and a run would draft it, but the chat is at a daily cap: that run is refused, so nothing comes (decide `capReached`).
  capped: '↪️ Mijoz yana yozdi — bu javob ketmaydi. Bugungi AI chegarasi tugagan — yangi xabariga o‘zingiz javob bering.',
  // ✅ found the line EDITED — the customer changed his words, he did not write again.
  edited: '↪️ Mijoz xabarini tahrirladi — yangi qoralama.',
  edited_no_redraft: '↪️ Mijoz xabarini tahrirladi — bu javob ketmaydi. Unga o‘zingiz javob bering.',
  edited_capped: '↪️ Mijoz xabarini tahrirladi — bu javob ketmaydi. Bugungi AI chegarasi tugagan — unga o‘zingiz javob bering.',
  // ✅ found the newest line's own card already approved: telling him to answer it would be answering twice.
  answered: '↪️ Mijozning so‘nggi xabariga javob allaqachon tasdiqlangan — bu javob ketmaydi.',
  // His ✍️ answer was taken and the AI wrote the customer's reply on a card of its own (spec §2.2, drafts
  // `createDraft` with `answersDraftId`) — never «↪️ Mijoz yana yozdi», which is false here. Its own key:
  // `answered` above already says something else.
  owner_answered: '✍️ Javobingiz olindi — AI qayta yozdi (yangi kartada).',
  // His lesson was saved on this card and the AI rewrote the reply on a card of its own (§3.4, drafts `createDraft`
  // with `redrafts`) — never «↪️ Mijoz yana yozdi», which is false here.
  owner_lesson: '📝 Saboq bo‘yicha AI qayta yozdi (yangi kartada).',
  // The VED's word on the job was priced in this reply's place (calc-loop `handleCalcAnswer`, drafts `calcChain`): the
  // chain's own earlier price card (fix pass 4), or the machine's reply drafted before the answer (fix pass 5) — the
  // customer wrote nothing.
  calc_answer: '🧮 VED javob berdi — AI narx bilan yangi javob yozdi (yangi kartada), bu javob yuborilmaydi.',
  // His 💵 took this card's place (calc-loop `priceDraftFromText`, fix pass 4) — the customer wrote nothing.
  owner_price: '💵 Narxni o‘zingiz berdingiz — bu javob yuborilmadi (narxingiz yangi kartada).',
  // His answer to the AI's question (an `agent_cases` row, stage 1b P2) was written into the customer's reply in this
  // card's place (drafts `createDraft` with `relayCase`). Its own key and never `owner_answered`: owner-answer-job
  // reads THAT one on a superseded draft as «this ✍️ answer already made its reply» and drops the job.
  case_answer: '✍️ Savolga javobingiz olindi — AI mijozga yangi javob yozdi (yangi kartada), bu javob yuborilmaydi.',
};

/** The same, told to somebody who did not do it (review OWN-1) — `CANCEL_WORDS_OF`'s rule for a superseded card. */
const STALE_WORDS_OF: Record<string, (name: string | null) => string> = {
  owner_answered: (name) => `✍️ ${name ? `${name}ning javobi` : 'Savolga javob'} olindi — AI qayta yozdi (yangi kartada).`,
  owner_price: () => '💵 Narx berildi — bu javob yuborilmadi (narx yangi kartada).',
  case_answer: () => '✍️ Savolga javob olindi — AI mijozga yangi javob yozdi (yangi kartada), bu javob yuborilmaydi.',
};

/**
 * The marker a ✅ writes on `action_error` while it lands the draft's
 * calculation (decide `claimLanding`, ident fix F12) — here, beside its
 * words, so the card and the claim share one constant.
 */
export const LANDING_CLAIM = 'landing';

/**
 * …and the marker a press leaves when it LOST after its calculation landed (SPEC-P2-v2 §1.2: ⏸, 🙋 or a disarm
 * between the landing and the approval): the job is at the VED, linked, and the customer was told nothing. A later ✅
 * reuses the job (decide `noteIdFor`); ❌ leaves it at the VED.
 */
export const LANDED_UNSENT = 'landed_unsent';

/** The card's line for `LANDED_UNSENT` — on a live card, and on one he then ❌'d. */
export function landedUnsentLine(label: string | null | undefined, rejected = false): string {
  const where = label ? ` (${label})` : '';
  return rejected
    ? `🧮 Hisoblatish VEDda qoldi${where} — mijozga javob ketmadi.`
    : `🧮 VEDga tushdi${where} — mijozga javob ketmadi: ✅ bilan yuboring yoki ❌ (VED ishi qoladi).`;
}

/**
 * Why the VED queue did not take a calculation, in words (final review K26)
 * — the staff bot's own sentences for the same refusals (staff-handlers
 * `QUEUE_REFUSAL`), told as what HE can do about them: a job is never «sent
 * by hand from the card», there is no such door. And never «✏️ bilan
 * javob bering» about a refusal the next ✅ meets again (ident fix F12): ✏️
 * changes the words and keeps the calculation, so the landing is asked again
 * and refused the same way — what ends it is 🙋, the chat taken over and
 * answered from his own Telegram.
 */
const CALC_QUEUE_WORDS: Record<string, string> = {
  // The figure is the requester's own (`openCalcCapFor`, §1.3) — the seat's number while it holds, else 20 — and
  // is put in by `calcQueueWords` when the renderer read it; these are the words without it.
  too_many_open: 'VEDda bu akkauntning ochiq so‘rovlari chegaraga yetdi — VED birortasiga javob bergach ✅ ni qayta bosing',
  too_many_items: 'tovarlar juda ko‘p (1000 dan ortiq) — 🙋 bosing va mijozga Telegramda o‘zingiz javob bering',
  not_found: 'karta topilmadi — 🙋 bosing va mijozga Telegramda o‘zingiz javob bering',
  // The chat's lead was won or lost after it was bound (calc `leadTakesJobs`).
  lead_closed: 'bu chatning lidi yopilgan (yutilgan yoki yo‘qotilgan) — 🙋 bosing va mijozga Telegramda o‘zingiz javob bering',
  // Another press is landing this very job (decide `claimLanding`).
  [LANDING_CLAIM]: 'hozir navbatga qo‘yilmoqda — bir daqiqadan keyin kartani qarang',
  note_taken: 'bu material allaqachon boshqa so‘rovda',
  note_foreign: 'material boshqa kartaga tegishli',
  unauthenticated: 'siz tizimda emassiz',
  server_behind: 'server yangilanmoqda — biroz keyin ✅ ni qayta bosing',
};

/**
 * A queue refusal code in words; an unknown one says so plainly, never as a code. `cap`: the requester's open-calc
 * cap (`openCalcCapFor`) — the one figure «too many open» names.
 */
export function calcQueueWords(code: string | null | undefined, cap: number | null = null): string {
  if (code === 'too_many_open' && cap !== null) {
    return `VEDda bu akkauntdan ${cap} ta ochiq so‘rov turibdi — VED birortasiga javob bergach ✅ ni qayta bosing`;
  }
  return (code && CALC_QUEUE_WORDS[code]) ?? 'sababi noma’lum — biroz keyin ✅ ni qayta bosing';
}

/**
 * Telegram's refusal of a send, in words (K34). The row keeps Telegram's own
 * code (`last_error`) for the log; the card he reads never prints it.
 */
const SEND_FAIL_WORDS: readonly [RegExp, string][] = [
  [/PEER_FLOOD/u, 'Telegram akkauntni vaqtincha cheklagan (spam deb)'],
  [/USER_RESTRICTED/u, 'Telegram akkauntni cheklagan'],
  [/FROZEN_/u, 'Telegram akkauntni muzlatgan'],
  [/SESSION_REVOKED|AUTH_KEY_|SESSION_EXPIRED|USER_DEACTIVATED_BAN/u, 'Telegram sessiyasi tugagan — akkauntni qayta ulang'],
  [/USER_IS_BLOCKED/u, 'mijoz akkauntni bloklagan'],
  [/YOU_BLOCKED_USER/u, 'siz mijozni bloklagansiz'],
  [/USER_PRIVACY_RESTRICTED/u, 'mijozning maxfiylik sozlamasi yozishga ruxsat bermaydi'],
  [/INPUT_USER_DEACTIVATED|USER_DEACTIVATED/u, 'mijozning Telegram akkaunti o‘chirilgan'],
  [/CHAT_WRITE_FORBIDDEN/u, 'bu chatga yozib bo‘lmaydi'],
  [/PEER_ID_INVALID/u, 'chat topilmadi'],
  [/MESSAGE_EMPTY|MESSAGE_TOO_LONG|ENTITY_BOUNDS_INVALID|ENTITIES_TOO_LONG/u, 'Telegram matnni qabul qilmadi'],
];

/** A failed send's `last_error` in words; an unknown one says so plainly. */
export function sendFailWords(lastError: string | null | undefined): string {
  const text = (lastError ?? '').toUpperCase();
  for (const [re, words] of SEND_FAIL_WORDS) if (re.test(text)) return words;
  return 'Telegram rad etdi — chatni tekshiring';
}

/** Why an approved draft's actions did not all run, in words (K34): the calc queue's codes, else plainly. */
function actionFailWords(code: string | null | undefined, cap: number | null): string {
  if (code && CALC_QUEUE_WORDS[code]) return `hisoblatish navbatga tushmadi — ${calcQueueWords(code, cap)}`;
  return 'amal bajarilmadi — kartani tekshiring';
}

/** Their own ✏️, opened on the AI page: where the box is, on either surface — and that the bot waits for nothing. */
const PAGE_EDIT_LINE_BOT = '✏️ Karta sizda «AI sotuvchi» sahifasida ochiq — matnni o‘sha yerda yozing.';

/**
 * …on the page itself, with what leaving the box does (third check, nit 5): its own button gives the card back at once,
 * and a tab simply closed tells the server nothing — the card is theirs to the end of the half hour, the same minute
 * their colleague is told to wait for (card-reader `heldLine`).
 */
function pageEditLineWeb(until: Date | undefined): string {
  return (
    '✏️ Karta sizda ochiq — matnni shu sahifadagi oynaga yozing. «✏️ O‘zgartirish» oynani ochadi va yopadi: shu tugma bilan yopsangiz, karta darrov bo‘shaydi. ' +
    `Sahifadan shunchaki chiqib ketsangiz, karta ${until ? `${clock(until)} gacha` : 'yarim soat'} sizda band turadi.`
  );
}

/**
 * A waiting card's own words, told by whose they are (review F2d). The AI's rewrite after a lesson, and its reply to a
 * ✍️ answer, each say where they came from; a person's words over them say WHO typed them — to the other reader only:
 * the author knows, and words from before the mark name nobody.
 */
function waitingWordsLine(d: DraftRow, opts: CardRenderOptions): string | null {
  const words = placedWords(d);
  if (words === null) return writtenFromLine(d, opts);
  const by = words.by === null ? 'you' : doerFor(words.by, opts.reader);
  return by === 'you' ? null : placedLine(by.name, d.kind);
}

/**
 * The line about where the draft stands. `sendable` is whether the card's
 * keyboard draws ✅ (`cardDrawsSend` over the policy AND the card's fit): the
 * editing line offers the AI's ✅ only where there is one (review: a card cut
 * for length told him to press a button it did not draw).
 */
function statusLine(d: DraftRow, o: OutboxRow | null, opts: CardRenderOptions, sendable: boolean): string | null {
  switch (d.status) {
    case 'pending':
      // A ✅ whose calculation the queue refused (K26): the draft waits, and says why, for as long as it stands.
      // A press landing it right now (decide `claimLanding`) says so, never «did not reach the queue».
      if (d.actionError === LANDING_CLAIM) return `⏳ Hisoblatish ${CALC_QUEUE_WORDS[LANDING_CLAIM]}.`;
      if (d.actionError === LANDED_UNSENT) return landedUnsentLine(opts.landedLabel);
      if (d.actionStatus === 'failed') {
        return `⚠️ Hisoblatish navbatga tushmadi: ${calcQueueWords(d.actionError, opts.openCalcCap ?? null)}. Javob yuborilmadi.`;
      }
      // His lesson is rewriting this reply (§3.4) — until the rewrite lands, or his own words replace it (✏️).
      if (lessonRewritingNow(d)) return LESSON_REDRAFT_LINE;
      return waitingWordsLine(d, opts);
    case 'editing': {
      // The other person's copy (review OWN-1): whose hands the card is in and until when — «shu botga yozing» is
      // for whoever pressed, and only his chat waits for the text.
      const open = (d.policy ?? {}) as Partial<DraftPolicyJson>;
      const act = open.editing || !open.answering ? 'edit' : answeredNow(d) ? 'answered' : 'answer';
      const opener = doerFor((open.editing ?? open.answering)?.by, opts.reader);
      if (opener !== 'you') return heldLine(handOf(d), act, opener.name, placedWords(d) === null);
      // «✍️ Savolga javob» (spec SPEC-P1-v2 §2.2): he types the FACT, the AI writes the customer's words — the ✏️
      // line would tell him to type the customer's text. Once his answer is in, the AI is writing.
      if (answeringOf(d)) {
        if (answeredNow(d)) return ANSWER_TAKEN_LINE;
        return opts.surface === 'web' ? '✍️ Botda savolga javob kutilmoqda — javobni botga yozing.' : ANSWER_STATUS_LINE;
      }
      // Opened with the page's box (`on: 'page'`): the bot waits for no text of his, and must not ask for one.
      if (open.editing?.on === 'page') return opts.surface === 'web' ? pageEditLineWeb(handOf(d)?.until) : PAGE_EDIT_LINE_BOT;
      // He pressed ✏️ in the BOT — the words say where the text goes, never «the
      // customer's chat». A draft whose machine text could still go says so: its ✅
      // sends it (decide `decideDraft`).
      if (opts.surface === 'web') return '✏️ Botda tahrir boshlangan — to‘g‘ri matnni botga yoki shu yerda «✏️ O‘zgartirish» bilan yozing.';
      return sendable
        ? '✏️ Matnni shu botga yozing (mijozning chatiga emas) — yoki AI matnini ✅ bilan yuboring.'
        : '✏️ Matnni shu botga yozing (mijozning chatiga emas) — keyin ✅ chiqadi.';
    }
    case 'rejected':
      return d.actionError === LANDED_UNSENT ? `❌ Rad etildi. ${landedUnsentLine(opts.landedLabel, true)}` : '❌ Rad etildi.';
    case 'superseded':
      return (
        staleWords(d, opts) ??
        // A VED price the customer wrote past (SPEC-P2-v2 §2.3): the figure did not go — the next reply restates it, or says why.
        (quotesCalcPrice(d) ? CALC_PRICE_SUPERSEDED_LINE : '↪️ Mijoz yana yozdi — yangi qoralama.')
      );
    case 'expired':
      return '⌛ Muddati o‘tdi.';
    case 'taken_over': {
      // A PERSON decided it: his 🙋 stamps `decided_by` (decide `decideDraft`). No
      // decider: he wrote to the customer himself and that retired the draft
      // (jobs `retireOnHumanReply`, the sweep's step 2, decide `chatMoved`) —
      // the convention outbox-store's `human_pressed_ms` already reads. The
      // time is when he WROTE (review: the retire's own time is the ✅ press
      // on the `chatMoved` path, and the sweep's minute on its step 2); the
      // pause runs from his last message, as the run counts it.
      const taker = doerFor(d.decidedBy, opts.reader);
      if (d.decidedBy) {
        return taker === 'you'
          ? `🙋 Suhbatni o‘zingizga oldingiz — AI bu chatga ${HUMAN_TAKEOVER_HOURS} soat yozmaydi.`
          : `🙋 Suhbatni ${taker.name ?? 'hamkasbingiz'} o‘z qo‘liga oldi — AI bu chatga ${HUMAN_TAKEOVER_HOURS} soat yozmaydi. Sizdan hech narsa kerak emas.`;
      }
      // Written on the number's own phone: on the AI's number that is either of the two, and nothing says which.
      const pauseMin = opts.humanPauseMin ? pauseWords(opts.humanPauseMin) : null;
      const at = clock(opts.humanWroteAt ?? d.updatedAt);
      return taker === 'you'
        ? `✋ Siz mijozga Telegramda o‘zingiz yozdingiz (${at}) — AI javobi bekor qilindi.${pauseMin ? ` Oxirgi xabaringizdan keyin AI bu chatga ${pauseMin} yozmaydi.` : ''}`
        : `✋ Mijozga shu akkauntdan odam yozdi (${at}) — AI javobi bekor qilindi.${pauseMin ? ` Oxirgi xabardan keyin AI bu chatga ${pauseMin} yozmaydi.` : ''}`;
    }
    case 'approved': {
      if (!o) return d.actionStatus === 'failed' ? `⚠️ Bajarilmadi: ${actionFailWords(d.actionError, opts.openCalcCap ?? null)}.` : '✅ Tasdiqlandi.';
      // A turn of several messages of which some went (stage 1b P1): the line says how far it got — never «Yuborilmadi»
      // about a reply the customer has half of, never «Yuborildi» about one he has only half of.
      if ((o.partsOf ?? 1) > 1 && (o.partsSent ?? 0) > 0) return turnLine(d, o, o.partsSent ?? 0, o.partsOf ?? 1, opts);
      switch (o.status) {
        case 'agent':
        case 'sending':
          return `✅ Tasdiqlandi · ${waitingWords(o)}`;
        case 'sent':
          return `✅ Yuborildi ${o.sentAt ? hhmm(o.sentAt) : ''}.`;
        case 'failed':
          return `⚠️ Yuborilmadi: ${sendFailWords(o.lastError)}.`;
        case 'cancelled':
        case 'expired':
          return `✖ Yuborilmadi — ${cancelWords(d, o, opts)}.`;
        case 'unknown':
          return '❓ Yuborildimi — noma’lum. Telegramda tekshiring, qayta yuborilmaydi.';
      }
    }
  }
  return null;
}

/** The card that asked for the flight's address closed with nobody having given it: the reply is over, the question is not. */
const AVIA_LEFT_OPEN_LINE = 'Avia manzili savoli ochiq qoldi — manzilni mijozga o‘zingiz yozing.';

/**
 * The flight's address on a card that no longer asks for it (third check, D4), so the question is never only on a card
 * that is gone: the asking card itself, once a later reply took its place or its day ran out — it has no button left to
 * answer with — and every later card of the chat while the address is awaited (run `withStandingAvia`'s mark).
 */
function aviaStandingLine(d: DraftRow): string | null {
  const p = (d.policy ?? {}) as Partial<DraftPolicyJson>;
  if (p.aviaWaits) {
    return `${p.aviaWaits.owed ? 'Mijoz avia manzilini hali kutyapti' : 'Avia manzili hali berilmagan'}: ${aviaAskedWords(p.aviaWaits.question)}`;
  }
  const asked = p.forcedQuestion === 'avia' || (d.ownerQuestion ?? '').includes(AVIA_ADDRESS_ORDER);
  return asked && (d.status === 'superseded' || d.status === 'expired') ? AVIA_LEFT_OPEN_LINE : null;
}

/** Whose words the AI wrote this reply from — his answer to its question, or a lesson — while the words are still its own. */
function writtenFromLine(d: DraftRow, opts: CardRenderOptions): string | null {
  const { fromLesson, fromAnswer } = (d.policy ?? {}) as Partial<DraftPolicyJson>;
  if (fromLesson) {
    const by = doerFor(fromLesson.by, opts.reader);
    if (by === 'you') return FROM_LESSON_LINE;
    return by.name ? `📝 ${by.name}ning tuzatishi asosida qayta yozildi.` : '📝 Tuzatish asosida qayta yozildi.';
  }
  if (fromAnswer) {
    const by = doerFor(fromAnswer.by, opts.reader);
    if (by === 'you') return FROM_ANSWER_LINE;
    return by.name ? `✍️ ${by.name}ning javobi asosida yozildi.` : '✍️ Savolga berilgan javob asosida yozildi.';
  }
  return null;
}

/** Why the draft was superseded, in words — the ones that tell of a person's act by who did it (review OWN-1). */
function staleWords(d: DraftRow, opts: CardRenderOptions): string | undefined {
  const p = (d.policy ?? {}) as Partial<DraftPolicyJson> & { stale?: string };
  const code = p.stale ?? '';
  const told = STALE_WORDS_OF[code];
  if (told) {
    // The question's own answer names its person; a 💵 and a case's answer are on other rows, and name nobody here.
    const by = doerFor(code === 'owner_answered' ? p.ownerAnswer?.by : null, opts.reader);
    if (by !== 'you') return told(by.name);
  }
  return STALE_WORDS[code as keyof typeof STALE_WORDS];
}

/**
 * Where an approved reply that has not gone stands: on its way, promised for an hour, or waiting its turn. The hour is
 * the promise's own (outbox-parts `promisedHour`), never the next look of a wait that ends when it ends — Telegram's
 * «wait 40 minutes» at 21:45 read «22:25 da ketadi» and went at 08:30, and a full hour's card named a new time every
 * five minutes (the third check, 6). Which of the two waits it is the row does not say, so the words are true of both.
 */
function waitingWords(o: OutboxRow): string {
  if (o.nextStepAt.getTime() <= Date.now() + 60_000) return 'yuborilmoqda…';
  const at = promisedHour(o);
  return at ? `${hhmm(at)} da ketadi.` : 'navbatda — yuborish mumkin bo‘lishi bilan ketadi.';
}

/** Why a reply's row was cancelled or expired, in his words. */
function cancelWords(d: DraftRow, o: OutboxRow, opts: CardRenderOptions): string {
  const why = (o.lastError ?? '').split(':')[0]!.trim();
  // «Too old» in the age THIS draft's clock kept (SPEC-P2-v2 K2): a week for his 💵, never «24 soat» about it.
  if (why === 'anchor_too_old') return `xabar ${anchorAgeWords(anchorMaxAgeMsFor(d))} eski`;
  // …and one the pump would have held past that age (send-step `hold`): cut at the hold, hours before it would be old.
  if (why === 'too_old_by_then') return `ketadigan vaqtigacha mijozning xabari ${anchorAgeWords(anchorMaxAgeMsFor(d))} eski bo‘lib qolardi`;
  // What a person did, told by who did it (review OWN-1): the take-back's audit row names him; the rest name nobody.
  const doer = doerFor(why === CANCELLED_BY_HOLDER ? opts.takenBackBy : null, opts.reader);
  const told = CANCEL_WORDS_OF[why];
  return doer !== 'you' && told ? told(doer.name) : (CANCEL_WORDS[why] ?? 'bekor qilindi');
}

/**
 * The approved line of a turn of `of` messages of which `went` went (stage 1b P1) — the head (`o`) is the part that
 * did not: on its way, the last one sent (every part went), or where the turn ended. «1/3 yuborildi» first, so the
 * count reads the same whatever came after it; a part that ended the turn is named by its place.
 */
function turnLine(d: DraftRow, o: OutboxRow, went: number, of: number, opts: CardRenderOptions): string {
  const count = `${went}/${of} yuborildi`;
  const part = o.partNo ?? went + 1;
  switch (o.status) {
    case 'sent':
      return `✅ Yuborildi ${o.sentAt ? hhmm(o.sentAt) : ''} · ${of} ta xabar.`;
    case 'failed':
      return `⚠️ ${count} · ${part}-xabar yuborilmadi: ${sendFailWords(o.lastError)}.`;
    case 'cancelled':
    case 'expired':
      return `✖ ${count} · qolgani yuborilmadi — ${cancelWords(d, o, opts)}.`;
    case 'unknown':
      return `❓ ${count} · ${part}-xabar yuborildimi — noma’lum. Telegramda tekshiring, qayta yuborilmaydi.`;
    default:
      return `✅ Tasdiqlandi · ${count}, qolgani ${waitingWords(o)}`;
  }
}

/** What ✅ also does, one line per action — the card's, and the confirmation's after his own text (C9). */
export function actionLines(actions: ComposedAction[]): string[] {
  return actions.map((a) => {
    if (a.type === 'calc_submit') {
      // His third set «3»: a job priced from our Chinese warehouses says so on the card he approves.
      const ours = a.fromOurWarehouse === true ? ' · narx Xitoydagi omborimizdan, zavoddan omborgacha alohida' : '';
      // His «T a»: the destination the card he approves names — taken, or read and from which words — in the words the
      // VED's screens print beside the route (calc-destination `destinationNote`).
      const destination =
        a.toCityAssumed === true
          ? ` · ${destinationNote({ taken: true })}`
          : typeof a.toCitySaid === 'string' && a.toCitySaid !== ''
            ? ` · ${destinationNote({ taken: false, evidence: a.toCitySaid })}`
            : '';
      return `🧮 Hisoblatishga: ${SECTION_WORDS[a.section] ?? a.section} · lentaga ${a.citedMessageIds.length} ta xabar · kelib chiqish sertifikati: kompaniya o‘zi oladi${ours}${destination}`;
    }
    if (a.type === 'set_followup') return `📅 Qayta aloqa: ${a.date}${a.note ? ` — ${a.note}` : ''}`;
    return '🔕 Bu chatda AI o‘chiriladi';
  });
}

/**
 * The same lines as one reader may read them (law 4) — on the card, and under «Matningiz kartaga qo‘yildi», which
 * used to print them raw: a deputy who reads no price read it in the note of the follow-up (review of the fixes, F1).
 * A follow-up's NOTE is masked by itself, before the line is put together (F8): in a sentence that names money the
 * mask takes every plain figure, so the finished line «📅 Qayta aloqa: 2026-11-20 — 1 250 $ ga rozi» lost its DAY —
 * the one thing ✅ writes there — to a reader who may read any date.
 */
export function sightedActionLines(actions: readonly ComposedAction[], sight: CardSight): string[] {
  if (sight === 'all') return actionLines([...actions]);
  const line = (a: ComposedAction) => actionLines([a])[0]!;
  return actions.map((a) =>
    a.type === 'set_followup'
      ? line(a.note ? { ...a, note: priceWordsFor(sight, sightWords(a.note, sight, { inline: true })) } : a)
      : priceWordsFor(sight, sightWords(line(a), sight)),
  );
}

/** A reply quoting a VED answer's price (`memory.calcPrices`, SPEC-P2-v2 §2.3) — in the machine's words. */
export function quotesCalcPrice(d: Pick<DraftRow, 'policy' | 'finalBody'>): boolean {
  const m = ((d.policy ?? {}) as Partial<DraftPolicyJson>).memory;
  return d.finalBody === null && Array.isArray(m?.calcPrices) && m.calcPrices.length > 0;
}

/**
 * The «💳» lines the after-sent job recorded (SPEC-P2-v2 §2.4) — drawn on an approved card only, and only what was
 * stored: a list of strings, each already in his words (after-sent `offerLines`). Anything else stored there is none.
 */
export function afterSentLines(d: Pick<DraftRow, 'status' | 'policy'>): string[] {
  if (d.status !== 'approved') return [];
  const lines = ((d.policy ?? {}) as Partial<DraftPolicyJson>).afterSent?.offer;
  return Array.isArray(lines) ? lines.filter((l): l is string => typeof l === 'string' && l.length > 0) : [];
}

/** Its card's title (§2.3): the holder sees at a glance it is the VED's figure with his markup. */
export const CALC_PRICE_TITLE = '🧮 VED narxi + ustama';

/** …and with the markup EMPTY (his §00 A1: «ustama qo'ymasdan»): a card he is about to ✅ never says a markup was added. */
export const CALC_PRICE_TITLE_NONE = '🧮 VED narxi (ustamasiz)';

/** The title by the rule the stored prices were made on (`CalcPriceMark.rule`): `none` on every one — «ustamasiz». */
export function calcPriceTitle(d: Pick<DraftRow, 'policy'>): string {
  const marks = ((d.policy ?? {}) as Partial<DraftPolicyJson>).memory?.calcPrices;
  const none = Array.isArray(marks) && marks.length > 0 && marks.every((m) => (m as { rule?: unknown }).rule === 'none');
  return none ? CALC_PRICE_TITLE_NONE : CALC_PRICE_TITLE;
}

/** …and its card once the customer wrote past it. */
export const CALC_PRICE_SUPERSEDED_LINE = '↪️ VED narxi yuborilmadi — mijoz yana yozdi (yangi qoralama).';

const TITLES: Record<string, string> = {
  reply: '🤖 Javob qoralamasi',
  price: '💵 Narx javobi',
  hand_back: '🔁 VED qaytardi — mijozga savol',
};

/** How much of our last message a crowded card keeps — it is the context of the decision, not the decision. */
const LAST_OUT_SHOWN = 300;

/**
 * Who a crowded card speaks to: a reader who can shorten the reply with ✏️, one whose copy hides its price — he has no
 * ✏️ (seat-cards `editHidesPrice`), so he is told whose job it is — and anybody at all once the card is closed.
 */
type CutReader = 'editor' | 'blind' | 'closed';

/** What a crowded card says about the part it could not show — each names the part, never only «too long». */
const CUT_WORDS = {
  lastOut: 'Oxirgi javobimiz kartaga sig‘madi — boshi ko‘rsatildi (to‘liqi Telegram chatida).',
  ledger: {
    editor: 'Kartada joy yo‘q — raqamlarning manbasi ko‘rsatilmadi, shuning uchun ✅ yo‘q. Qisqaroq matnni «✏️ O‘zgartirish» bilan yozing.',
    blind: 'Kartada joy yo‘q — raqamlarning manbasi ko‘rsatilmadi, shuning uchun ✅ yo‘q. Narxi sizga ko‘rinmagani uchun qisqaroq matnni narxni ko‘radigan odam yozadi.',
    closed: 'Kartada joy yo‘q — raqamlarning manbasi ko‘rsatilmadi.',
  },
  reply: {
    editor: 'Javob juda uzun — kartaga sig‘maydi, ✅ yo‘q. Qisqaroq matnni «✏️ O‘zgartirish» bilan yozing.',
    blind: 'Javob juda uzun — kartaga sig‘maydi, ✅ yo‘q. Narxi sizga ko‘rinmagani uchun qisqaroq matnni narxni ko‘radigan odam yozadi.',
    closed: 'Javob juda uzun — kartaga sig‘madi.',
  },
} as const satisfies { lastOut: string; ledger: Record<CutReader, string>; reply: Record<CutReader, string> };

/** The way out of a blocked card for a reader who may not rewrite it (card.ts `BLOCK_REMEDY` is everybody else's). */
const BLIND_REMEDY =
  '👉 Narxi sizga ko‘rinmagani uchun bu matnni siz o‘zgartira olmaysiz — uni narxni ko‘radigan odam tuzatadi. Mijozga Telegramda o‘zingiz yozsangiz, bu qoralama yopiladi.';

/**
 * A text cut to its start — `clipUnits`, never `slice`: half an emoji is refused by jsonb, the card is a `payload.text`
 * written inside `createDraft`'s transaction, and the reply to the customer was lost with it (third check, P3's quote).
 */
function clipped(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${clipUnits(t, max).trimEnd()}…` : t;
}

/** How much of a person's lost words the next card quotes — the card they stood on, closed above it, keeps them whole. */
const LOST_SHOWN = 160;

/**
 * The stored notes as THIS reader reads them. One of them is about a person: «… yozgan matn mijozga KETMADI» names them
 * and quotes what they wrote (card-reader `lostWordsLine`; third check, P3) — masked by the reader's sight BEFORE the
 * cut, because half of a price is no figure to the mask — and it goes once a person has written over the machine's
 * words. Found by its own text and not by its place: an older row holds fewer codes than notes.
 */
function notesOf(d: DraftRow, opts: CardRenderOptions, sight: CardSight): string[] {
  const p = (d.policy ?? {}) as Partial<DraftPolicyJson>;
  const lost = p.lostWords;
  return (p.notes ?? []).flatMap((n) => {
    // «✅ bosing» is about a press still to be made: a card that has been decided does not ask for one.
    if (n === ANSWER_STALE_NOTE) return d.status === 'pending' ? [n] : [];
    if (n !== LOST_WORDS_NOTE || !lost) return [n];
    if (placedWords(d) !== null) return [];
    return [lostWordsLine(doerFor(lost.by, opts.reader), lost.kind, clipped(priceWordsFor(sight, lost.text.replace(/\s+/gu, ' ')), LOST_SHOWN))];
  });
}

function tryCard(c: CardInput): string | null {
  try {
    return agentCardText(c);
  } catch (err) {
    if (err instanceof CardTooLong) return null;
    throw err;
  }
}

/**
 * The card as a reader below `all` may read it (law 4, his answer 17 «VED narxi va mijoz narxi birga — faqat sizda»).
 *
 * WORDS, `own` and `none` alike (review LEAK-1): every sentence the server wrote — the title, the status line, the
 * reasons, the notes, the ledger's sources, the actions, the question to him — is said by `sightWords`, which names
 * what happened and never that the price is the VED's figure with a markup («🧮 VED narxi + ustama» reads «🧮 Narx
 * javobi»). The parts somebody else wrote are never re-worded: the reply he approves and its gloss, our last reply, the
 * customer's lines.
 *
 * FIGURES, `none` only: every money figure in every part of its text becomes «(narx — suhbatda)» — the reply he
 * approves, the numbers line, the notes («💳 Kartaga yozildi: …»), our last reply, the customer's own lines (a customer
 * quoting our price back is our price). WIDER than the plan's §5 sentence (which named `lastOut` alone): every other
 * part carries the same figure, and a mask on one of five is no mask. What is left is what he approves — the words, the
 * goods, the volume, the days; he may still press ✅ on it (answer 17 «ha»). The figure is found by the policy's own
 * reader (numbers.ts `maskMoney`), never a regex here. A `number_unsourced` reason prints the ledger's raw figure,
 * which may carry no currency of its own («480»): the money raws are matched as written first, and only then is the
 * rest of the reason masked. `own` keeps every client figure — and loses the VED's line, which `renderDraftCardFull`
 * leaves out before this runs.
 */
export function sightedInput(input: CardInput, sight: CardSight): CardInput {
  if (sight === 'all') return input;
  const said = (t: string) => sightWords(t, sight);
  const saidInline = (t: string) => sightWords(t, sight, { inline: true });
  const mask = sight === 'none' ? (t: string) => maskMoney(t, MASKED_PRICE) : (t: string) => t;
  const moneyRaws =
    sight !== 'none'
      ? []
      : input.ledger
          .filter((e) => e.kind === 'money')
          .map((e) => e.raw.trim())
          .filter((r) => r !== '')
          // The longest first: «1 480 $» is matched before «480».
          .sort((a, b) => b.length - a.length);
  const maskHit = (h: PolicyHit): PolicyHit => {
    if (!h.detail) return h;
    let detail = saidInline(h.detail);
    for (const raw of moneyRaws) {
      if (detail === raw || detail.startsWith(`${raw} `)) {
        detail = MASKED_PRICE + detail.slice(raw.length);
        break;
      }
    }
    return { ...h, detail: mask(detail) };
  };
  return {
    ...input,
    title: mask(said(input.title)),
    statusLine: input.statusLine === null ? null : mask(said(input.statusLine)),
    blocks: input.blocks.map(maskHit),
    warnings: input.warnings.map(maskHit),
    notes: input.notes.map((n) => mask(said(n))),
    reply: mask(input.reply),
    gloss: input.gloss === null ? null : mask(input.gloss),
    ledger: input.ledger.map((e) => ({
      ...e,
      raw: sight === 'none' && e.kind === 'money' ? MASKED_PRICE : mask(e.raw),
      source: e.source === null ? null : mask(saidInline(e.source)),
    })),
    actions: input.actions.map((a) => mask(said(a))),
    ownerQuestion: input.ownerQuestion === null ? null : mask(said(input.ownerQuestion)),
    standing: input.standing ? mask(said(input.standing)) : null,
    lastOut: input.lastOut === null ? null : mask(input.lastOut),
    customerLines: input.customerLines.map(mask),
    ...(typeof input.remedy === 'string' ? { remedy: said(input.remedy) } : {}),
  };
}

/**
 * The card at its fullest that fits, and whether it still carries everything
 * ✅ approves. The card never cuts what he decides on (card.ts: the reply and
 * its gloss, every figure beside its source), so the parts go in order of
 * what they are:
 *  1. everything;
 *  2. our LAST message cut to its start — context, not the decision: a long
 *     one (an address list, a price table) used to take the ✅ off an ordinary
 *     reply and blame the reply's length (review);
 *  3. the figures' sources left out — the reply is whole, what each figure
 *     stands on is not, so no ✅;
 *  4. the reply itself cut — no ✅;
 *  5. never a throw: `createDraft` renders inside its transaction and
 *     `submitOwnText` after its write, and a card is not a reason for either
 *     to fail — the title, the status and the note, with what of the reply fits.
 */
function fitCard(input: CardInput, reader: CutReader): { text: string; tooLong: boolean } {
  const whole = tryCard(input);
  if (whole !== null) return { text: whole, tooLong: false };
  const lastOutCut = input.lastOut !== null && input.lastOut.trim().length > LAST_OUT_SHOWN;
  const crowded: CardInput = lastOutCut
    ? { ...input, lastOut: clipped(input.lastOut!, LAST_OUT_SHOWN), notes: [...input.notes, CUT_WORDS.lastOut] }
    : input;
  if (lastOutCut) {
    const text = tryCard(crowded);
    if (text !== null) return { text, tooLong: false };
  }
  if (input.ledger.length > 0) {
    const text = tryCard({ ...crowded, ledger: [], customerLines: [], notes: [...crowded.notes, CUT_WORDS.ledger[reader]] });
    if (text !== null) return { text, tooLong: true };
  }
  // The reply is ≤ 700 by G4 and his own ≤ 4 000; a card this long carries a reply nobody may send from it.
  const note = CUT_WORDS.reply[reader];
  const cut = tryCard({
    ...input,
    reply: clipped(input.reply, 1500),
    gloss: input.gloss ? clipped(input.gloss, 800) : null,
    ledger: [],
    lastOut: null,
    customerLines: [],
    notes: [...input.notes, note],
  });
  if (cut !== null) return { text: cut, tooLong: true };
  const head = [`${input.title} — ${input.customerLabel}`, ...(input.statusLine ? [input.statusLine] : []), `ℹ️ ${note}`, '', '✉️ Javob:'].join('\n');
  return { text: clipUnits(`${head}\n${clipped(input.reply, STAFF_TEXT_CAP - 200 - head.length)}`, STAFF_TEXT_CAP - 200), tooLong: true };
}

/**
 * The card's text from the stored draft (and its outbox row, once approved),
 * and whether it had to leave out a part ✅ approves: such a card is not one
 * to approve from (card.ts), so `tooLong` is a block every writer of the
 * card's buttons carries (`cardDrawsSend`) — the text says «✅ yo'q», the
 * keyboard agrees, and so does the editing line above them.
 */
export function renderDraftCardFull(
  d: DraftRow,
  o: OutboxRow | null,
  extraNotes: string[] = [],
  opts: CardRenderOptions = {},
): { text: string; tooLong: boolean } {
  const p = (d.policy ?? {}) as Partial<DraftPolicyJson>;
  const card = p.card ?? { customerLabel: '—', lastOut: null, customerLines: [] };
  const live = d.status === 'pending' || d.status === 'editing';
  // Law 4 (§5): the VED's line is the `all` reader's alone; below it the server's words name no VED price and no markup,
  // and `none` reads no money anywhere (`sightedInput`).
  const sight = opts.sight ?? 'all';
  const acts = (d.actions ?? []) as ComposedAction[];
  // A reader whose copy hides the reply's price has no ✏️ on it (the bot's keyboard, the page's `canEdit`) — so no
  // sentence of the card may send him to one (stage 1b).
  const blind = opts.reader ? editHidesPrice(sight, opts.reader.id, d) : false;
  const input = (sendable: boolean): CardInput => ({
    customerLabel: card.customerLabel,
    title: d.kind === 'reply' && quotesCalcPrice(d) ? calcPriceTitle(d) : (TITLES[d.kind] ?? TITLES.reply!),
    // «O'zi yuborish» folded in (auto-card `withAutoLine`): the timer while it counts down, the reason it
    // did not go, ⏸, the layer's «off», «🤖 O‘zi yuborildi» on the approved line and his 👎.
    statusLine: withAutoLine(
      statusLine(d, o, opts, sendable),
      opts.auto,
      d,
      sendable,
      o?.status ?? null,
      o?.partsSent ?? 0,
      opts.surface === 'web' ? { decides: opts.decides ?? true } : null,
    ),
    blocks: live ? (p.blocks ?? []) : [],
    warnings: p.warnings ?? [],
    // The VED price's own line (§2.2) — the holder's card only, and never one of the notes the gate counts.
    // …a tayyor matn's own line (stage 1a P3, J33): what the customer sent and that the code answered — drawn from
    // `policy.system` here, never stored as a note (a note outside the eye-only list would stop the very reply it
    // explains);
    // …and once the reply WENT, what it settled on the card (§2.4): «💳 Kartaga yozildi: 1 359 $», or why not.
    // …and, first of all on the deputy's copy of a card that climbed (stage 1b P3), why it reached the deputy.
    notes: [
      ...(opts.deputyLine && d.status === 'pending' ? [DEPUTY_LINE] : []),
      ...(card.calcLine && sight === 'all' ? [card.calcLine] : []),
      ...systemLines(p, o),
      ...afterSentLines(d),
      ...notesOf(d, opts, sight),
      ...(digestTells(sight, joinedBody(d), acts) ? [NO_KEY_LINE] : []),
      ...extraNotes,
    ],
    // The turn as the press approves it (card `digestBody`): its parts with the separator between them — he sees
    // the split he approves (stage 1b P1); one part draws the body as it always was.
    // A card number is whole on the card he approves it from, and four digits on every redraw after (judged L8).
    reply: live ? digestBody(d) : lastFourOfCards(digestBody(d)),
    gloss: d.finalBody ? null : d.glossUz,
    ledger: d.finalBody ? [] : (p.ledger ?? []),
    actions: actionLines(acts),
    ownerQuestion: d.needsOwner ? d.ownerQuestion : null,
    standing: aviaStandingLine(d),
    lastOut: card.lastOut,
    customerLines: card.customerLines,
    // An editing draft's status line already says where to write.
    remedy: d.status === 'editing' ? null : blind ? BLIND_REMEDY : BLOCK_REMEDY[opts.surface ?? 'bot'],
  });
  const drawn = (tooLong: boolean) => cardDrawsSend({ blocked: d.blocked || tooLong, status: d.status, ownText: d.finalBody !== null });
  // The mask goes in BEFORE the fit: «(narx — suhbatda)» is longer than most figures, and the card that is measured
  // is the one this reader gets — so its `tooLong`, and the ✅ that follows it, are this reader's own. What ✅ also does
  // is masked act by act (`sightedActionLines`), never as finished lines.
  const seen = (sendable: boolean): CardInput => ({ ...sightedInput(input(sendable), sight), actions: sightedActionLines(acts, sight) });
  const cutReader: CutReader = !live ? 'closed' : blind ? 'blind' : 'editor';
  const first = fitCard(seen(drawn(false)), cutReader);
  // The fit took the ✅ away: the editing line above it must not still offer one — and a card counting
  // down to the machine's press must not promise to send what it cannot show (auto-card `autoCountingDown`).
  return first.tooLong && drawn(false) && (d.status === 'editing' || autoCountingDown(opts.auto, d, true))
    ? fitCard(seen(false), cutReader)
    : first;
}

/** A tayyor matn's card line (system-reply `systemCardLine`) — «ketdi» once its outbox row is sent. */
function systemLines(p: Partial<DraftPolicyJson>, o: OutboxRow | null): string[] {
  const reason = p.system;
  if (reason !== 'voice' && reason !== 'media' && reason !== 'pashto' && reason !== 'stop') return [];
  return [systemCardLine(reason, o?.status === 'sent', systemGlossUz(reason))];
}

/** The card's text alone — `renderDraftCardFull` for a reader that draws no buttons. */
export function renderDraftCard(d: DraftRow, o: OutboxRow | null, extraNotes: string[] = [], opts: CardRenderOptions = {}): string {
  return renderDraftCardFull(d, o, extraNotes, opts).text;
}

/**
 * When his own reply that retired the draft was sent — the first message he
 * wrote after its anchor that is not the agent's own send and not deleted:
 * `chatMoved`'s predicate, and the sweep's step 2's.
 */
async function humanReplyAt(d: DraftRow): Promise<Date | null> {
  const [first] = await db
    .select({ sentAt: tgMessages.sentAt })
    .from(tgMessages)
    .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
    .where(
      and(
        eq(tgMessages.managerUserId, d.managerUserId),
        eq(tgMessages.peerId, d.peerId),
        eq(tgMessages.direction, 'out'),
        gt(tgMessages.tgMessageId, d.anchorTgMessageId),
        isNull(tgMessageFlags.deletedAt),
        // `${table}.column` inside the subquery, never `${tgMessages.tgMessageId}` (#128).
        sql`NOT EXISTS (SELECT 1 FROM agent_outbox o WHERE o.manager_user_id = ${tgMessages}.manager_user_id AND o.tg_message_id = ${tgMessages}.tg_message_id)`,
      ),
    )
    .orderBy(tgMessages.tgMessageId)
    .limit(1);
  return first?.sentAt ?? null;
}

/** The card the draft's landed job sits on, through its link (`agent_calc_links.draft_id`): «B-…» or «lid …». */
async function landedCardLabel(draftId: string): Promise<string | null> {
  const rows = (await db.execute(sql`
    SELECT r.entity_type, d.code, l.name
      FROM agent_calc_links k
      JOIN calc_requests r ON r.id = k.request_id
      LEFT JOIN deals d ON r.entity_type = 'deal' AND d.id = r.entity_id
      LEFT JOIN leads l ON r.entity_type = 'lead' AND l.id = r.entity_id
     WHERE k.draft_id = ${draftId}::uuid
     ORDER BY k.created_at DESC
     LIMIT 1
  `)) as unknown as { entity_type: string; code: string | null; name: string | null }[];
  const row = rows[0];
  if (!row) return null;
  return row.entity_type === 'deal' ? row.code : row.name ? `lid «${row.name}»` : 'lid';
}

/**
 * The two facts a card reads only for the one line that names them (SPEC-P2-v2 §1.3, §1.2) — the holder's open-calc
 * cap on «too many open», and the card a landed-but-unsent job sits on. ONE reader for the bot's copy
 * (`refreshAgentCard`) and the page's (web-page `webDrafts`): the figure the card names is the same on both (fix pass
 * 1 — the page printed the figure-less words).
 */
export async function cardReadsFor(d: Pick<DraftRow, 'id' | 'managerUserId' | 'actionError'>): Promise<{ openCalcCap: number | null; landedLabel: string | null }> {
  return {
    openCalcCap: d.actionError === 'too_many_open' ? await openCalcCapFor(d.managerUserId) : null,
    landedLabel: d.actionError === LANDED_UNSENT ? await landedCardLabel(d.id) : null,
  };
}

/** One reader's copy of a card: the payload a notification row carries, its text included. */
export type CardCopy = ReturnType<typeof cardExtra> & { kbAsk: boolean; text: string };

/**
 * The draft's card, read once and drawn for any reader (stage 1b P3): the stored draft, its outbox turn, «o'zi
 * yuborish»'s state, the facts one line needs, and who speaks for its account. `draw(readerId, …)` is the card as ONE
 * reader may read it — «siz» only where he did the thing himself (card-reader.ts), law 4 (`sight`, §5: the VED never
 * reads a price on it, a seller never the VED's figure), the right to teach (`knows`, speakers `mayApprove`: 📝 and
 * «remember this answer» are the account's or its supervisor's, never the deputy's) and, on the deputy's copy of a
 * card that climbed, why it came (`deputyLine`). The keyboard's digest is the stored draft's whoever reads.
 *
 * ONE drawer for every redraw of every copy (`refreshAgentCard`) and for the copy a climb sends to the deputy
 * (agent/escalate.ts): a copy that arrives by escalation reads exactly as the next redraw draws it. On the pool — the
 * refresh and the climb draw outside every transaction (#714). Null when the draft is gone.
 */
export async function agentCardDrawer(
  draftId: string,
  extraNotes: string[] = [],
): Promise<{
  draft: DraftRow;
  speakers: Speakers;
  draw: (readerId: string, sight: CardSight, knows: boolean, deputyLine: boolean) => CardCopy;
} | null> {
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
  if (!d) return null;
  // The reply as ONE row however many messages it is (stage 1b P1) — the card says «1/3 yuborildi».
  const o = await outboxTurnRowFor(draftId);
  // His own reply's time and the pause it starts — read only for the one line that names them.
  const ownReply = d.status === 'taken_over' && !d.decidedBy;
  const humanPauseMin = ownReply ? ((await readAgentConfig())?.humanPauseMin ?? null) : null;
  const humanWroteAt = ownReply ? await humanReplyAt(d) : null;
  // «O'zi yuborish»'s state — every redraw keeps the timer, the reason or the 👎 (null one migration behind).
  const { autoCardStateFor } = await import('./auto-send');
  const auto = await autoCardStateFor(draftId);
  // The open-calc cap and a landed job's card — read only for the one line that names each (§1.3, §1.2).
  const { openCalcCap, landedLabel } = await cardReadsFor(d);
  const live = d.status === 'pending' || d.status === 'editing';
  const body = digestBody(d);
  const kb = ((d.policy ?? {}) as { kb?: string }).kb;
  // The card as ONE reader may read it (law 4, §5; stage 1b P3 — the seat's card reaches the pair, and the deputy
  // may be a VED): its text, and the ✅ its own fit allows. The keyboard's digest is the stored draft's either way.
  // And as one reader may TEACH on it (`knows`, speakers `mayApprove`): 📝 and «remember this answer» are knowledge —
  // the account's or its supervisor's, never the deputy's — so the deputy's copy draws neither.
  const speakers = await seatSpeakers(d.managerUserId);
  // Whose deeds the card tells, by name — for the copy of whoever did not do them (review OWN-1).
  const takenBackBy = o ? ((await takenBackByOf([o])).get(o.id) ?? null) : null;
  const names = await personNames([...deedsOf(d), takenBackBy]);
  const draw = (readerId: string, sight: CardSight, knows: boolean, deputyLine: boolean): CardCopy => {
    const reader = { id: readerId, sole: soleReader(speakers, readerId), names };
    const { text, tooLong } = renderDraftCardFull(d, o ?? null, extraNotes, { surface: 'bot', reader, takenBackBy, deputyLine, humanPauseMin, humanWroteAt, openCalcCap, landedLabel, auto, sight });
    const sendable = cardDrawsSend({ blocked: d.blocked || tooLong || digestTells(sight, joinedBody(d), (d.actions ?? []) as unknown[]), status: d.status, ownText: d.finalBody !== null });
    return {
      ...cardExtra({
        id: d.id,
        body,
        actions: (d.actions ?? []) as unknown[],
        blocked: !sendable,
        live,
        kind: d.kind,
        auto: autoPayload(auto, d, sendable, o ?? null),
        // «✍️ Savolga javob» while the question is live (spec §2.2) — and gone once his answer is in: the AI is
        // writing, and a second ✍️ would ask a question it is already answering.
        ask: cardAsks(d) && !answeredNow(d),
        // «📝 Tuzatish» wherever the words are the machine's (§3.1) — gone, like ✍️, once the AI is rewriting.
        teach: knows && cardTeaches(d) && !answeredNow(d),
        // Law 4: whoever may not read the reply's price may not rewrite it — no ✏️ on that copy.
        noEdit: editHidesPrice(sight, readerId, d),
      }),
      // After he answered the agent's question himself and it went out, the
      // card offers to REMEMBER the answer (spec §7.1.4) — once.
      kbAsk: knows && d.status === 'approved' && d.needsOwner && d.finalBody !== null && kb !== 'saved' && kb !== 'skipped',
      text,
    };
  };
  return { draft: d, speakers, draw };
}

/** Everybody a card's own row names as having done something it tells — the ids `personNames` reads. */
export function deedsOf(d: Pick<DraftRow, 'decidedBy' | 'policy'>): (string | null | undefined)[] {
  const p = (d.policy ?? {}) as Partial<DraftPolicyJson>;
  return [d.decidedBy, p.ownText?.by, p.editing?.by, p.answering?.by, p.ownerAnswer?.by, p.fromAnswer?.by, p.fromLesson?.by, p.lostWords?.by];
}

/**
 * Who took each of these replies back — the cancel's audit row (decide `afterMachinePress`, web-thread
 * `cancelAgentReply`: both write it in the cancel's own transaction, keyed by the outbox row). Asked only of rows whose
 * reason says a person did; a cancel whose audit names nobody is told without a name.
 */
export async function takenBackByOf(rows: readonly Pick<OutboxRow, 'id' | 'lastError'>[], handle: Db | Tx = db): Promise<Map<string, string>> {
  const ids = rows.filter((o) => o.lastError === CANCELLED_BY_HOLDER).map((o) => o.id);
  if (ids.length === 0) return new Map();
  const found = await handle
    .select({ outboxId: auditLog.entityId, actorId: auditLog.actorId })
    .from(auditLog)
    .where(and(eq(auditLog.entityType, 'agent_outbox'), inArray(auditLog.entityId, ids), eq(auditLog.action, 'status_change')))
    .orderBy(asc(auditLog.createdAt));
  return new Map(found.flatMap((f) => (f.outboxId && f.actorId ? [[f.outboxId, f.actorId] as const] : [])));
}

/**
 * Re-render the draft's card and put it everywhere it is: the notification
 * row's payload (so an unsent copy goes out current) and the sent Telegram
 * message (edited, with the buttons `buttonsFor` draws for its new state) —
 * each copy as ITS reader may read it (`agentCardDrawer`).
 *
 * An edit Telegram took is what his screen now shows: the row's `shown` names
 * this draft from `now` (kept, when it already did) — «o'zi yuborish» runs its
 * hold from there (fix pass A, C4; auto-send `cardShownAt`). An edit that
 * failed leaves `shown` on the draft his screen still carries.
 */
export async function refreshAgentCard(draftId: string, extraNotes: string[] = [], opts: { now?: Date } = {}): Promise<void> {
  const drawer = await agentCardDrawer(draftId, extraNotes);
  if (!drawer) return;
  const { draft: d, speakers } = drawer;
  const rows = await db
    .select({ id: notifications.id, userId: notifications.userId, locale: users.locale })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.userId))
    .where(and(eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`))
    .orderBy(desc(notifications.createdAt));
  for (const row of rows) {
    // Asked per row, on the pool — the refresh runs outside every transaction (it edits Telegram).
    const sight = await cardSightFor(row.userId);
    const knows = mayApprove(row.userId, speakers);
    // The deputy's copy of a card that climbed says why it came (`DEPUTY_LINE`): the climb's claim is on the draft
    // (`owner_reminded_at`, agent/escalate.ts — inherited by the draft that takes an escalated one's place), and only
    // an account WITH a deputy reads it so: elsewhere that column is the one-off reminder's claim.
    const deputyLine = d.ownerRemindedAt !== null && speakers.deputy !== null && row.userId.toLowerCase() === speakers.deputy;
    const extra = drawer.draw(row.userId, sight, knows, deputyLine);
    const [written] = await db
      .update(notifications)
      .set({ payload: sql`${notifications.payload} || ${JSON.stringify(extra)}::jsonb` })
      .where(eq(notifications.id, row.id))
      .returning({ payload: notifications.payload });
    if (!written) continue;
    // The payload as WRITTEN, never one read before it: a `tg` the drain
    // merged after the rows were listed — once its own after-send re-read had
    // found the card unchanged — is the copy this edit must reach, or neither
    // side corrects it (cards review; notifications/service
    // `correctAgentCopyInFlight`).
    const payload = written.payload as Record<string, unknown>;
    const tg = payload.tg as { chatId?: unknown; messageId?: unknown } | undefined;
    const chatId = Number(tg?.chatId);
    const messageId = Number(tg?.messageId);
    if (!process.env.TELEGRAM_BOT_TOKEN || !Number.isFinite(chatId) || !Number.isInteger(messageId)) continue;
    const message = composeStaffMessage('AgentDraft', payload, row.locale);
    const res = await editText({ chatId, messageId, html: message.html, replyMarkup: keyboardOf(buttonsFor('AgentDraft', payload)) });
    if (!res.ok) {
      logger.warn({ draftId, description: res.description }, '[agent] card copy not edited');
      continue;
    }
    // His screen shows THIS draft now — only while the row still names it (a newer draft re-pointed it since
    // stamps its own once ITS edit lands), and from the first time it did.
    const at = (opts.now ?? new Date()).toISOString();
    await db
      .update(notifications)
      .set({
        payload: sql`${notifications.payload} || jsonb_build_object('shown', CASE
            WHEN ${notifications.payload}->'shown'->>'draftId' = ${draftId} THEN ${notifications.payload}->'shown'
            ELSE jsonb_build_object('draftId', ${draftId}::text, 'at', ${at}::text) END)`,
      })
      .where(and(eq(notifications.id, row.id), sql`${notifications.payload}->>'draftId' = ${draftId}`));
  }
  // The questions whose line this reply carries, or carried (stage 1b P2): their own cards say what became of it (review
  // SEND-4) — whoever settled it, the pump, a disarm, a cancel, a newer reply, his ✏️ (SEND-10). A line sent alone has no
  // card of its own, and only this.
  const { refreshCasesHeldBy } = await import('./case-card');
  await refreshCasesHeldBy(draftId);
}
