import { randomBytes } from 'node:crypto';
import { and, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCases, agentConversations, agentDrafts, auditLog, clients, notifications, tgChatRules, tgPeerPulls } from '../../platform/db/schema';
import { seesAllClients } from '../../platform/clients/card-door';
import { logger } from '../../platform/logger';
import { actorGrants } from '../../platform/rbac/authorize';
import { readAgentNightPrices, readAgentTalkHoldSec, type AgentNightPrices } from '../../platform/settings/service';
import type { AgentOp as BotAgentOp } from '../../platform/telegram/staff-bot';
import { phoneSiblingClients } from '../client-cabinet/service';
import { hitWords, joinedBody } from './card';
import { leavesWords, sightedActionLines, stoppableReply } from './card-io';
import { answeredByWords, doerFor, heldWords, personNames, placedWordsRefusal } from './card-reader';
import { agentInboxReady, agentOwnerConnected, agentRunning, mayRunAgent, readAgentConfig, setAgentMode, AgentConfigError } from './config';
import {
  AUTO_CONFIG_WORDS,
  AUTO_FEEDBACK_WORDS,
  STOP_AUTO_WORDS,
  AutoConfigError,
  autoFeedback,
  autoPressedToday,
  workAccountOf,
  readAutoConfig,
  setAutoArmed,
  stopAuto,
  type AutoConfig,
} from './auto-send';
import { autoDisarmWords } from './auto-card';
import { autoTicksOfWaits, autoWaitsOf, type AutoTicks, type AutoWaits } from './auto-categories';
import { chatProof } from './context';
import {
  answerQuestion,
  decideDraft,
  releaseAnswering,
  releaseEditing,
  storeOwnerAnswer,
  submitOwnText,
  takeCaseChat,
  type AnswerRefusal,
  type DecideRefusal,
  type SupersededDetail,
  type WithdrawnReplies,
} from './decide';
import type { DraftHand } from './hand';
import { ANSWER_CONTACT_WORDS, CASE_CONTACT_WORDS, answerContactWords, answerHoldsFigure } from './owner-answer';
import { answeredByColleague, routeHoldersOf } from './routes';
import { pressOpenCode, pressResend } from './act-card';
import { PLAIN_CHOICE, positionOf } from './acts';
import { caseAnswerable, caseTypedRefusal, storeCaseAnswer, type CaseAnswerRefusal, type CaseRefused } from './case-answer';
import { CASE_STATUS_LINES } from './case-card';
import { goesVerbatim } from './colleague';
import {
  COLLEAGUE_SECOND_SEEN,
  COLLEAGUE_TAKEN,
  COLLEAGUE_TAKEN_FIGURE,
  COLLEAGUE_TAKEN_PAIR_FIRST,
  colleaguePrompt,
  colleagueRefusalWords,
  givenBack,
} from './colleague-words';
import { CASE_ANSWER_MAX, readCase, type CaseStatus } from './cases';
import {
  LESSON_WORDS,
  cancelLesson,
  confirmLesson,
  lessonEchoRow,
  lessonEchoText,
  lessonFromBot,
  lessonPrompt,
  lessonRefusalWords,
  lessonSavedWords,
  lessonTextRefusal,
  lessonWhyRow,
  openLesson,
  teachesOnDraft,
} from './lessons';
import { KbError, carriesMoney, moneyIn, personalBitsWithBook, writeKbFact, type KbRefusal } from './kb';
import { HUMAN_TAKEOVER_HOURS } from './limits';
import { extractNumbers } from './numbers';
import { knownNamesForMask } from './style';
import { knownNamesFor } from './chat-names';
import { priceDraftFromText, type PriceDraftResult } from './calc-loop';
import { relayWaitsInChat, withdrawRepliesFor, type RelayBehind } from './drafts';
import { digestTells, editHidesPrice, NO_KEY_LINE, notifySeatCard, priceWordsFor } from './seat-cards';
import type { AgentTopic } from './designations';
import { cardReaders, cardSightOf, mayApproveKnowledge, maySpeakForSeat, seatSpeakers, type CardSight } from './speakers';
import { sightWords } from './sight-words';
import { editAgentCopies, type AgentCopy } from './purge';
import { confirmTariff, TariffConfirmError, type TariffConfirmRefusal } from './tariff-watch';
import type { PolicyHit } from './policy';
import type { ComposedAction, DraftPolicyJson } from './types';

/**
 * The bot's side of the agent, as plain functions the grammY shell calls
 * (platform reaches wms by dynamic import — the startBoss crossing). Every
 * answer is WORDS: a refusal the person cannot read is a button that «does
 * nothing».
 */

/**
 * The press letters, DERIVED from the parser's own list (staff-bot `AGENT_OPS`, spec SPEC-P1-v2 §6) — a type only,
 * erased at compile time: restated by hand here, a letter the parser took and this door's `switch` did not know
 * compiled, and its press answered nothing.
 */
export type AgentOp = BotAgentOp;
/**
 * The one-text waits this door arms, each naming what it waits FOR: a draft (`draftId`) for ✏️ his text, ✍️ his answer
 * to a rule's question and 📝 his lesson; a calculation (`requestId`) for 💵 his price; a rule (`ruleId`) for 👤 a
 * stranger's code; a CASE (`caseId`) for ✍️ his answer to a question the AI asked with `ask_owner` (stage 1b).
 */
export type AgentWaitKind = 'agent_edit' | 'agent_price' | 'agent_code' | 'agent_answer' | 'agent_lesson' | 'agent_case';

export interface PressAnswer {
  toast: string;
  reply?: string;
  /** Inline buttons under `reply` — the question's own answer (the 📌 confirm, I3). */
  buttons?: { text: string; callback_data: string }[][];
  /**
   * A second message right after `reply`, on its own (C4): the draft's text
   * as it stands, so he can long-press it, copy it and change it — the bot
   * cannot put text into his typing box. A swipe-reply to it answers the
   * wait like one to the prompt.
   */
  followUp?: string;
  /** A one-text wait the shell arms (and drops the other agent waits). */
  arm?: { kind: AgentWaitKind; payload: Record<string, string> };
  /**
   * Drop the ✏️ wait — and the ✍️ wait (spec SPEC-P1-v2 §2.2) — only if it names THIS draft: a ✅, ❌ or 🙋 ended
   * the edit or the answer it was armed for (C7). A press that ENDS a card never drops a wait by its kind alone: ❌
   * and 🙋 did, and the words he had been asked for on another customer's card went down the ladder — the code lookup,
   * the paid assistant — with nothing said (third check, P1).
   */
  dropEditOf?: string;
  /**
   * Drop the ✍️ wait armed for a CASE — only if it names THIS case: «🙋 Suhbat meniki» on the case card closed it, and
   * a wait armed for another case (or a ✏️ armed on another chat's draft) stays his. A wait on a draft of the chat the
   * take just retired heals itself at the next text (`editStillLive` / `answerStillLive` read the retired draft).
   */
  dropCaseOf?: string;
  /**
   * Said when that wait WAS armed and this press dropped it — a ✅ refused
   * because the draft is gone: his next text would otherwise go down the
   * ladder (a code lookup, the AI assistant) while he meant it for the card.
   */
  editClosed?: string;
  /**
   * The draft whose WORDS a message of this answer carries — ✏️'s copy to
   * change, a refusal handing the text over to send by hand. The shell
   * records each such message on the draft's card row (`recordCardCopies`),
   * where the chat's purge blanks it like the card (review leak-9).
   */
  quotes?: { draftId: string; parts: ('reply' | 'followUp')[] };
  /**
   * The message this press was on has nothing left to press — a lesson's echo once it is saved or dropped (spec
   * SPEC-P1-v2 §3.2): the shell takes its buttons away. It is a plain `ctx.reply`, so no card row redraws it.
   */
  closeButtons?: boolean;
}

/** What his typed text is answered with — words, and a button under them when the words lead to one. */
export interface AgentTextAnswer {
  text: string;
  buttons?: { text: string; callback_data: string }[][];
}

/** A card in the other person's hands, when nothing at hand says whose (hand.ts) — `heldBy` names him everywhere else. */
export const HELD_WORDS = 'Bu kartani hozir hamkasbingiz ochgan — u tugatguncha kuting. Shoshilinch bo‘lsa: «🙋 Suhbat meniki».';

/**
 * ✏️ / his own words refused by law 4 (decide `price_hidden`, stage 1b P3): the card masked the reply's figure for this
 * speaker, or the typed words still carry the mask's placeholder. The page says the same (`errors.price_hidden`).
 */
export const PRICE_HIDDEN_WORDS =
  'Bu javobdagi narx sizga ko‘rinmaydi — matnni o‘zgartira olmaysiz, faqat ✅ yoki ❌. «(narx — suhbatda)» matnga qo‘shilmaydi.';

export const DECIDE_WORDS: Record<DecideRefusal, string> = {
  not_found: 'Qoralama topilmadi.',
  not_account_holder: 'Bu qoralamani faqat akkaunt egasi tasdiqlaydi (AI raqamida — «Kim javob beradi»dagi rahbar va o‘rinbosar).',
  agent_off: "AI sotuvchi o'chirilgan.",
  not_live: 'Bu qoralama endi faol emas.',
  editing: "Avval o'z matningizni yozing.",
  stale_card: "Karta o'zgargan — yangi kartadagi ✅ ni bosing.",
  policy_block: 'Bu matn shunday yuborilmaydi — «✏️ O‘zgartirish»ni bosing va to‘g‘ri matnni shu botga yozing.',
  listener_behind: "Telegram ko'prigi (tinglovchi) yangilanmagan — xabar ketmaydi. Serverda tg-listen'ni qayta quring.",
  sending_disabled: "CRM'dan Telegramga yuborish o'chirilgan (Sozlamalar) — javob ketmaydi. Matnni nusxalab o'zingiz yuboring.",
  // A newer card is coming (decide `redraftNewest`); the other answers are `SUPERSEDED_WORDS`.
  superseded: 'Mijoz yana yozdi — yangi qoralama tayyorlanadi.',
  taken_over: 'Mijozga shu akkauntdan allaqachon odam javob bergan.',
  budget_spent: "Bugungi AI yuborish chegarasi tugadi — matnni nusxalab o'zingiz yuboring.",
  // The two of a reply the night (or a lead's playbook) would hold to another day (the third check of the queue, 3, 8).
  budget_spent_then:
    'Javob bugun emas, keyinroq ketardi — o‘sha kunning AI yuborish chegarasida unga joy yo‘q. Matnni nusxalab o‘zingiz yuboring.',
  too_old_by_then:
    'Javob endi ertalab ketardi, unga qadar mijozning xabari juda eskiradi — navbatga qo‘yilmadi. Matnni nusxalab mijozga o‘zingiz yozing.',
  calc_not_queued: 'Hisoblatish navbatga tushmadi — javob yuborilmadi (sababi kartada).',
  calc_in_flight: '⏳ Hisoblatish hozir navbatga qo‘yilmoqda — bir daqiqadan keyin kartani qarang.',
  identity_changed: "Chat endi boshqa mijozga bog'langan (yoki hech kimga) — bu javob ketmaydi.",
  window_closed:
    "Bu lidni mijoz topuvchi agent topgan: unga faqat dushanba–shanba 10:00–17:00 da yoziladi, o'sha paytgacha mijozning xabari 24 soatdan eskiradi — javob navbatga qo'yilmadi. Ish vaqtida o'zingiz yozing.",
  // Only «o'zi yuborish»'s machine press meets it (decide `auto`): a person presses past a warning he read.
  auto_warning: '⏱ Kartada ogohlantirish bor — javob o‘zi ketmadi, o‘zingiz qaror qiling.',
  // Only the machine's press meets these two either (fix pass A, C2/C5): it lost to a stop or a disarm.
  auto_stopped: '⏸ To‘xtatildi — javob o‘zi ketmaydi.',
  auto_disarmed: '⏹ O‘zi yuborish o‘chirilgan — javobni o‘zingiz yuboring.',
  // A person's press after the machine's (fix pass A, C3) — ⏸'s own «kech» words, one sentence for both doors.
  auto_pressed: STOP_AUTO_WORDS.pressed,
  auto_sending: STOP_AUTO_WORDS.sending,
  auto_sent: STOP_AUTO_WORDS.sent,
  // The figure priced again at the press moved (spec §1.3): /admin/tarif or the avia rate changed since the draft.
  estimate_moved: 'Narx jadvali o‘zgardi — bu narx eskirdi, javob yuborilmadi. «✏️ O‘zgartirish» bilan to‘g‘ri narxni yozing yoki mijozga o‘zingiz javob bering.',
  // His 💵's request was replaced by a VED correction, or the AI's VED price no longer stands as quoted (SPEC-P2-v2 §2.5).
  offer_gone: '🔄 VED bu hisobni qayta hisoblayapti — bu narx endi amal qilmaydi, javob yuborilmadi. Yangi javob kelganda narx bering.',
  calc_price_moved: 'VED javobi yoki ustama o‘zgardi — bu narx yuborilmadi. Yangi narxni «💵 Narx yozaman» bilan bering yoki mijozga o‘zingiz javob bering.',
  // The gate's own two words (auto-gate `calc_owner_priced` / `calc_person_offer`) — neither the answer nor the markup moved.
  calc_owner_priced: 'Bu ishga narx 💵 bilan berilgan (yoki hozir yozilyapti) — o‘sha narx ustun, AI narxi yuborilmadi.',
  calc_person_offer: 'Kartada sotuvchining yangiroq narxi turibdi — o‘sha narx ustun, AI narxi yuborilmadi.',
  // Law 4 at the press (stage 1b P3): a speaker whose card masks the figure approves or refuses, never rewrites.
  price_hidden: PRICE_HIDDEN_WORDS,
  // The other person of the AI's number has the card open: every door that has the hand says whose and until when
  // (`heldBy`); these are the words without it.
  held_by_other: HELD_WORDS,
  // …and so does the text refused over a colleague's words (`wordsHeldBy`).
  colleague_words: placedWordsRefusal(null),
  // The customer's newest line has not been read yet (third check, R1): the reply stands, and the same ✅ is good in a
  // minute — or the card that is good then is another one.
  being_read: 'Mijoz hozirgina yozdi — AI o‘qiyapti, bir daqiqadan keyin yana bosing.',
  empty: "Javob bo'sh.",
};

/**
 * The two refusals that send the presser to «✏️ O‘zgartirish», for one whose copy hides the reply's price and so draws
 * no ✏️ (`editHidesPrice`, third check, nit 2): the same fact, and whose job the words are. Whole within a toast.
 */
const PRICE_BLIND_WORDS: Partial<Record<DecideRefusal, string>> = {
  policy_block: 'Bu matn shunday yuborilmaydi. Narxi sizga ko‘rinmagani uchun uni siz o‘zgartira olmaysiz — narxni ko‘radigan odam tuzatadi.',
  estimate_moved: 'Narx jadvali o‘zgardi — bu narx eskirdi, javob yuborilmadi. Narxi sizga ko‘rinmagani uchun yangisini narxni ko‘radigan odam yozadi.',
};

/** ✅ refused because the customer wrote again and no run will draft the newer message — he answers it. */
export const SUPERSEDED_NO_DRAFT = 'Mijoz yana yozdi — bu javob ketmaydi. Yangi xabariga o‘zingiz javob bering.';

/**
 * A ✅ refused as `superseded`, in the words of what the press found (decide
 * `SUPERSEDED_AS`): a customer who EDITED his line did not write again, and a
 * line whose reply he already approved is not his to answer a second time
 * (review). The page says the same through its own labels (web-actions).
 */
export const SUPERSEDED_WORDS: Record<SupersededDetail, string> = {
  redrafting: DECIDE_WORDS.superseded,
  no_draft: SUPERSEDED_NO_DRAFT,
  // A run would draft the line, and the chat is at a daily cap that run meets (decide `capReached`): no card comes.
  capped: 'Mijoz yana yozdi — bu javob ketmaydi. Bugungi AI chegarasi tugagan, yangi qoralama bo‘lmaydi — yangi xabariga o‘zingiz javob bering.',
  edited_redrafting: 'Mijoz xabarini tahrirladi — yangi qoralama tayyorlanadi.',
  edited_no_draft: 'Mijoz xabarini tahrirladi — bu javob ketmaydi. Unga o‘zingiz javob bering.',
  edited_capped: 'Mijoz xabarini tahrirladi — bu javob ketmaydi. Bugungi AI chegarasi tugagan, yangi qoralama bo‘lmaydi — unga o‘zingiz javob bering.',
  answered: 'Mijozning so‘nggi xabariga javob allaqachon tasdiqlangan — bu javob ketmaydi.',
};

/** A ✅ refused for good, though the text is right: he sends it himself — its toast, and the text comes under the words. */
const BY_HAND_TOASTS: Partial<Record<DecideRefusal, string>> = {
  budget_spent: '⛔ Chegara tugadi',
  budget_spent_then: '⛔ Chegara tugadi',
  too_old_by_then: '⛔ Javob yuborilmadi',
  sending_disabled: '⛔ Yuborish o‘chirilgan',
};

/** A ✅ refusal that RETIRED the draft (or found it gone): the edit armed for it is over. */
const RETIRING: ReadonlySet<DecideRefusal> = new Set(['superseded', 'taken_over', 'not_live', 'identity_changed']);

/**
 * How a figure is typed AGAIN after a refusal. The text that was refused
 * consumed the price wait (the shell drops it before the effect — the
 * redelivery rule, agent-bot `agentTextSlot`), so a plain retype reaches
 * nobody; a swipe-reply to the answer card names its own target
 * (`agentCardFor`), and a second 💵 arms the wait afresh. A refusal that
 * asks him to type again says one of the two, or it promises what the bot
 * does not do.
 */
export const PRICE_RETYPE = "Qaytadan: «💵 Narx yozaman» turgan kartaga javob (reply) qilib yozing yoki tugmani qayta bosing.";

/**
 * «💵 Narx yozaman»'s refusals, in his words (his 6 b: nothing is recorded,
 * so none of them speaks of an offer, a floor or a deal card). The ambiguous
 * figure's sentence is built from its two readings (`priceRefusalText`).
 */
const PRICE_WORDS: Record<Exclude<Exclude<PriceDraftResult, { ok: true }>['code'], 'ambiguous_number' | 'ai_price_sent'>, string> = {
  not_linked: "Bu hisob AI sotuvchi orqali yuborilmagan — narx javobi yozilmadi.",
  not_account_holder: 'Bu suhbatga narx yoza olmaysiz — u sizning akkauntingizda emas, «Kim javob beradi»da ham siz yo‘qsiz.',
  bad_number: `Narxni dollarda son bilan yozing, masalan: 1250. ${PRICE_RETYPE}`,
  editing_open: `Bu suhbatda siz yozayotgan javob bor — avval uni tugating yoki ❌ bilan yoping. Narx javobi yozilmadi. ${PRICE_RETYPE}`,
  no_anchor: "Bu chatda mijozning javob beriladigan xabari yo'q — narx javobi yozilmadi.",
  recalculated: "🔄 VED bu hisobni qayta hisoblayapti — eski javobga narx yozilmaydi. Yangi javob kelganda uning kartasidagi «💵 Narx yozaman» bilan narx bering.",
};

/**
 * What a refused «💵» says — an ambiguous figure asks back with both readings (his B4 a), never guesses. `sight` is the
 * PRESSER's (law 4, stage 1b P3): the price that already went is a client price, so the VED's sight reads that it went
 * and never its figure. Required — an optional sight would fail open.
 */
export function priceRefusalText(r: Exclude<PriceDraftResult, { ok: true }>, typed: string, sight: CardSight): string {
  // The AI already sent its price for this job (SPEC-P2-v2 §2.3): asked, never drafted on the first press.
  if (r.code === 'ai_price_sent') {
    const figure = sight === 'none' ? '' : ` (${r.total} $)`;
    // «💵 bilan yozilgan», never «narxingiz»: on the AI number the earlier 💵 may be the other speaker's (stage 1b P3).
    const sent = r.by === 'ai' ? `Mijozga AI narxi${figure} ketgan` : `Mijozga 💵 bilan yozilgan narx${figure} allaqachon ketgan`;
    return `${sent}; sizning narxingiz yuborilsinmi? Yuborilsin desangiz — «💵 Narx yozaman»ni qayta bosib, narxni yana bir marta yozing.`;
  }
  if (r.code !== 'ambiguous_number') return PRICE_WORDS[r.code];
  const { thousands, decimal } = r.readings;
  const shown = typed.trim();
  return decimal !== null
    ? `«${shown}» — ${thousands} dollarmi yoki ${decimal} dollarmi? Aniq yozing: ${thousands} yoki ${decimal}. ${PRICE_RETYPE}`
    : `«${shown}» — ${thousands} dollarmi? Unda shunday yozing: ${thousands}. ${PRICE_RETYPE}`;
}

/**
 * «💵 Narx yozaman»'s question and its answer: his
 * figure becomes ONE sentence in the customer's language, and once it REACHED
 * them the card carries it too (stage 4 reverses his 6 b — `quote-card.ts`
 * `ownerPriceStep`). Nothing is written before the message goes.
 */
export const PRICE_PROMPT =
  '💵 Mijozga beriladigan narxni dollarda yozing (masalan 1250). Men uni mijoz tilida bitta jumla qilib qoralama tayyorlayman, siz ✅ bosasiz. Mijozga yetgach narx kartaga ham yoziladi.';
export const PRICE_DRAFTED = '💵 Narx javobi tayyor — kartani tekshirib ✅ bosing.';

async function deciderFor(userId: string) {
  const grants = await actorGrants(userId);
  return { id: userId, roles: grants.roles, permissions: grants.permissions };
}

/**
 * What 🙋 says when it took approved replies back with it (ident fix F10):
 * «the chat is mine» cancels every reply still waiting in that chat — his
 * own ✏️ words and 💵 price among them, which the send step cannot tell from
 * the machine's — and the only other trace was an edit to an older card
 * further up the chat. Said on the press, in a message that stays.
 *
 * On the AI's number a queued reply may be the COLLEAGUE's words: those are counted by name, never as the presser's
 * own (`names`: lower-cased id → the name as the staff know it).
 */
export function humanTakeoverWords(
  withdrawn: WithdrawnReplies | undefined,
  names: ReadonlyMap<string, string> = new Map(),
): { toast: string; reply?: string } {
  const toast = `🙋 Suhbat ${HUMAN_TAKEOVER_HOURS} soat sizniki`;
  if (!withdrawn || withdrawn.total === 0) return { toast };
  const typed = [
    ...(withdrawn.own > 0 ? [`${withdrawn.own} tasi — o‘zingiz yozgan matn`] : []),
    ...withdrawn.others.map((o) => `${o.n} tasi — ${names.get(o.by) ?? 'hamkasbingiz'} yozgan matn`),
  ];
  const own = typed.length > 0 ? ` (${typed.join(', ')})` : '';
  return {
    toast: `${toast} — ${withdrawn.total} ta javob bekor qilindi`,
    reply: `${toast}. Tasdiqlangan, hali ketmagan ${withdrawn.total} ta javob bekor qilindi${own} — kerak bo‘lsa mijozga Telegramda o‘zingiz yozing.`,
  };
}

/** 🙋's words with the names of whoever's texts it took back. */
async function takeoverWords(withdrawn: WithdrawnReplies | undefined): Promise<{ toast: string; reply?: string }> {
  return humanTakeoverWords(withdrawn, await personNames((withdrawn?.others ?? []).map((o) => o.by)));
}

/** Whose hands the card is in, by name (hand.ts, card-reader `heldWords`). */
async function heldBy(hand: DraftHand): Promise<string> {
  return heldWords(hand, (await personNames([hand.by])).get(hand.by) ?? null);
}

/** `PRICE_BLIND_WORDS` where they are the true ones; null — this presser may rewrite the reply, and is told how. */
async function priceBlindWords(code: DecideRefusal, sight: CardSight, staffId: string, draftId: string): Promise<string | null> {
  const words = PRICE_BLIND_WORDS[code];
  if (!words || sight !== 'none') return null;
  const [d] = await db
    .select({ proposedBody: agentDrafts.proposedBody, finalBody: agentDrafts.finalBody, policy: agentDrafts.policy, kind: agentDrafts.kind })
    .from(agentDrafts)
    .where(eq(agentDrafts.id, draftId));
  return d && editHidesPrice(sight, staffId, d) ? words : null;
}

/** Whose words the card already holds, by name — the text that came for it without ✏️ was not kept. */
async function wordsHeldBy(by: string): Promise<string> {
  return placedWordsRefusal((await personNames([by])).get(by) ?? null);
}

/**
 * What a card that is over says while its approved reply has not left — a price for 08:30, a reply on its pace. «Faol
 * emas» alone read as «nothing is left to stop» to whoever pressed ❌ or 🙋 on a copy whose buttons outlived the
 * colleague's ✅, and the words went in the morning (third check, nit 3). So: when they leave, and where they can be
 * stopped — the page's own «Bekor qilish», and for somebody the page does not open for (the deputy), whom to ask.
 * Null: nothing of the card waits any more. Whole within a toast's 190 characters.
 */
async function stillLeaving(actor: { id: string; roles: readonly string[] }, draftId: string): Promise<string | null> {
  const reply = await stoppableReply(draftId);
  if (!reply) return null;
  const where = mayRunAgent(actor, await readAgentConfig())
    ? 'Ketmasin desangiz: «Suhbatlar → AI sotuvchi» sahifasida, «Tasdiqlangan, hali ketmagan» ro‘yxatida «Bekor qilish»ni bosing.'
    : 'Ketmasin desangiz, «AI sotuvchi» sahifasini ocha oladigan odamga ayting: «Bekor qilish» o‘sha yerda.';
  return `Bu javob allaqachon tasdiqlangan — ${leavesWords(reply)}. ${where}`;
}

/** One press of an agent button. `staffId` is the chat's linked person — never an id from the button. */
export async function agentPress(staffId: string, op: AgentOp, id: string, digest: string | undefined): Promise<PressAnswer> {
  const actor = await deciderFor(staffId);
  const ctx = { actorId: staffId };
  // The answer is read by the PRESSER (law 4, his answer 17; review LEAK-1): below the owner's sight a refusal names
  // what happened to the price and never that it was the VED's figure with a markup (sight-words `sightWords`). The
  // sight is his stored grants — the one his card was drawn in (decide `price_hidden` asks the same).
  const sight = cardSightOf(actor.permissions);
  const refusal = (code: DecideRefusal) => sightWords(DECIDE_WORDS[code], sight);
  const refused = async (r: { code: DecideRefusal; hand?: DraftHand }): Promise<{ words: string; leaving: boolean }> => {
    const leaving = r.code === 'not_live' ? await stillLeaving(actor, id) : null;
    const words = leaving ?? (r.hand ? await heldBy(r.hand) : ((await priceBlindWords(r.code, sight, staffId, id)) ?? refusal(r.code)));
    return { words, leaving: leaving !== null };
  };
  // ✏️, ❌ and 🙋 on a card whose reply is on its way are told a place to go to — so the words stay in the chat too,
  // where a toast is gone in seconds.
  const refusedPress = async (r: { code: DecideRefusal; hand?: DraftHand }): Promise<PressAnswer> => {
    const { words, leaving } = await refused(r);
    return { toast: words.slice(0, 190), ...(leaving ? { reply: words } : {}) };
  };
  switch (op) {
    case 's': {
      const r = await decideDraft(actor, id, 'send', { digest: digest ?? null }, ctx);
      if (!r.ok) {
        const toast = BY_HAND_TOASTS[r.code];
        if (toast !== undefined) {
          const [d] = await db.select({ finalBody: agentDrafts.finalBody, proposedBody: agentDrafts.proposedBody }).from(agentDrafts).where(eq(agentDrafts.id, id));
          // In the PRESSER's sight (law 4, stage 1b P3): the deputy who is the VED reads «(narx — suhbatda)» where a
          // client price stands — the text to send by hand is then the holder's, as the card he pressed already said.
          const text = d ? priceWordsFor(sight, joinedBody(d)) : '';
          return { toast, reply: `${refusal(r.code)}\n\n${text}`, quotes: { draftId: id, parts: ['reply'] } };
        }
        if (r.code === 'stale_card') {
          // The press named a card that has changed since it was drawn — or one signed under a key that moved (the
          // deploy that brought the keyed digest, a rotated `SESSION_SECRET`; card `cardDigest`). Every copy is
          // redrawn in place with today's words and buttons, so the ✅ the toast sends him to is there to press. Only
          // a speaker reaches this code (`decideDraft` asks the door first), and a redraw is all it can cause.
          const { refreshAgentCard } = await import('./card-io');
          await refreshAgentCard(id).catch((err: unknown) => logger.warn({ err, draftId: id }, '[agent] stale card not redrawn'));
        }
        const words =
          r.code === 'superseded'
            ? sightWords(SUPERSEDED_WORDS[r.detail as SupersededDetail] ?? DECIDE_WORDS.superseded, sight)
            : (await refused(r)).words;
        return {
          toast: words.slice(0, 190),
          reply: r.code === 'listener_behind' ? refusal('listener_behind') : undefined,
          ...(RETIRING.has(r.code) ? { dropEditOf: id, editClosed: `✏️ ${words} Endi shu botga yozganingiz bu kartaga qo‘yilmaydi.` } : {}),
        };
      }
      const soon = !r.sendAt || r.sendAt.getTime() <= Date.now() + 60_000;
      // An edit he armed for this draft and did not use is over: the ✅ sent the card's words.
      return { toast: soon ? '✅ Yuborilmoqda' : `✅ ${leavesWords({ nextStepAt: r.sendAt!, releaseAt: r.sendAt! })}`, dropEditOf: id };
    }
    case 'e': {
      const r = await decideDraft(actor, id, 'edit', {}, ctx);
      if (!r.ok) return refusedPress(r);
      const [d] = await db.select({ finalBody: agentDrafts.finalBody, proposedBody: agentDrafts.proposedBody }).from(agentDrafts).where(eq(agentDrafts.id, id));
      // His words go as ONE message (turn `partsOf`): the box he copies from is the turn joined, never the card's
      // separator (stage 1b P1) — a separator pasted back would go to the customer as text.
      const current = d ? joinedBody(d) : '';
      return {
        toast: '✏️',
        reply: EDIT_PROMPT,
        // Telegram's own cap is 4 096; a text that long is a blocked one to shorten anyway.
        ...(current
          ? { followUp: current.length > 4000 ? `${current.slice(0, 4000)}…` : current, quotes: { draftId: id, parts: ['followUp'] } }
          : {}),
        arm: { kind: 'agent_edit', payload: { draftId: id } },
      };
    }
    case 'r':
    case 'h': {
      const r = await decideDraft(actor, id, op === 'r' ? 'reject' : 'human', {}, ctx);
      if (!r.ok) return refusedPress(r);
      // ❌ on a reply the machine approved took that reply back (decide `afterMachinePress`, fix pass A, C3).
      // …and a ✍️ armed for THIS draft is over too (spec §2.2): its question was decided.
      if (op === 'r') return { toast: r.status === 'cancelled' ? AUTO_TAKEN_BACK_TOAST : '❌ Rad etildi', dropEditOf: id };
      const taken = await takeoverWords(r.withdrawn);
      // 🙋 on a reply the machine approved and could no longer take back: the chat is his — and he hears where it is.
      const toast = r.autoReply ? `${taken.toast} — ${AUTO_REPLY_GONE[r.autoReply]}` : taken.toast;
      return { toast: toast.slice(0, 190), ...(taken.reply ? { reply: taken.reply } : {}), dropEditOf: id };
    }
    case 'p': {
      return {
        toast: '💵',
        // His 6 b: the figure goes to the customer only — the prompt promises nothing it does not do.
        reply: PRICE_PROMPT,
        arm: { kind: 'agent_price', payload: { requestId: id } },
      };
    }
    case 'g':
    case 'u':
    case 'z':
      return kbPress(staffId, op, id, digest);
    case 'n':
    case 'k':
    case 'x':
    case 'c':
    case 'b':
      return strangerPress(staffId, op, id, digest);
    case 'a': {
      // ⏸ — the machine's press stands down; the card is his again (auto-send `stopAuto` redraws it).
      const r = await stopAuto(staffId, id);
      return r.ok ? { toast: AUTO_STOPPED_TOAST } : { toast: STOP_AUTO_WORDS[r.code].slice(0, 190) };
    }
    case 'f': {
      // 👎 — the reply the machine sent was wrong: that chat leaves the layer for 30 days; two in a week
      // disarm it (its alarm comes to him and every super_admin as a message of its own).
      const r = await autoFeedback(actor, id);
      if (!r.ok) return { toast: AUTO_FEEDBACK_WORDS[r.code].slice(0, 190) };
      // 👎 arms NOTHING (spec SPEC-P1-v2 §3.5): a text wait armed here would take his next unrelated text — a
      // «GS777» lookup, a question for the AI yordamchi — and make it a rule in every prompt. Why it was wrong is
      // a button of its own, and only its press arms the lesson.
      const toast = r.disarmed ? AUTO_BAD_DISARMED_TOAST : AUTO_BAD_TOAST;
      // Why it was wrong is a lesson — knowledge, the supervisor's (stage 1b P3): the deputy's 👎 counts and offers
      // him no 📝 that the lesson's door would refuse.
      if (!(await teachesOnDraft(staffId, id))) return { toast, reply: `${toast}.\n${AUTO_BAD_WHY_NOT_YOURS}` };
      return { toast, reply: `${toast}.\n${AUTO_BAD_WHY}`, buttons: lessonWhyRow(id) };
    }
    case 't':
      return tariffPress(actor, id, digest);
    case 'j': {
      // «✍️ Savolga javob» (spec SPEC-P1-v2 §2.2): he answers the FACT, the AI writes the customer's words.
      const r = await answerQuestion(actor, id);
      if (!r.ok && r.hand) return { toast: (await heldBy(r.hand)).slice(0, 190) };
      // The card he pressed is an older copy: a person's own words stand there already, and they are told whose.
      if (!r.ok && r.code === 'person_words') {
        const reader = { id: staffId, sole: false, names: await personNames([r.wordsBy]) };
        const words = answeredByWords(doerFor(r.wordsBy, reader));
        return { toast: words.slice(0, 190), reply: words };
      }
      if (!r.ok) return { toast: ANSWER_WORDS[r.code].slice(0, 190), ...(r.code === 'not_question' ? { reply: ANSWER_WORDS.not_question } : {}) };
      return { toast: '✍️', reply: ANSWER_PROMPT, arm: { kind: 'agent_answer', payload: { draftId: id } } };
    }
    case 'l': {
      // «📝 Tuzatish» (§3.1): he says where the AI was wrong — a lesson for every chat, never this customer's words.
      const r = await openLesson(actor, id, 'bot');
      if (!r.ok) return { toast: LESSON_WORDS[r.code].slice(0, 190), ...(r.code === 'not_teachable' ? { reply: LESSON_WORDS.not_teachable } : {}) };
      return { toast: '📝', reply: lessonPrompt(r), arm: { kind: 'agent_lesson', payload: { draftId: id } } };
    }
    case 'y': {
      // «✅ Saqlash» under the echo — the id is the LESSON's, the digest its one-time token.
      const r = await confirmLesson(actor, id, digest, ctx);
      if (!r.ok) return { toast: LESSON_WORDS[r.code].slice(0, 190), ...(r.code === 'already' ? { closeButtons: true } : {}) };
      return { toast: '✅ Saboq saqlandi', reply: lessonSavedWords(r), closeButtons: true };
    }
    case 'v': {
      // «✖ Bekor» under the echo: the unconfirmed lesson is dropped.
      const r = await cancelLesson(actor, id, ctx);
      if (!r.ok) return { toast: LESSON_WORDS[r.code].slice(0, 190), ...(r.code === 'confirmed' ? { reply: LESSON_WORDS.confirmed, closeButtons: true } : {}) };
      return { toast: LESSON_DROPPED_TOAST, closeButtons: true };
    }
    case 'i': {
      // «✍️ Javob yozish» on a CASE card (stage 1b P2): the press only arms the wait. The answer is the next text, and
      // `storeCaseAnswer` asks every door again when it arrives — the press is no permission for later.
      const r = await caseAnswerable(actor, id);
      if (!r.ok && r.colleague) return { toast: (await colleagueGone(actor.id, id, r)).slice(0, 190) };
      if (!r.ok) return { toast: caseAnswerWords(r).slice(0, 190), ...(r.code === 'not_question' ? { reply: CASE_ANSWER_WORDS.not_question } : {}) };
      return { toast: '✍️', reply: r.as === 'colleague' ? colleaguePrompt(r.topic) : CASE_ANSWER_PROMPT, arm: { kind: 'agent_case', payload: { caseId: id.toLowerCase() } } };
    }
    case 'm': {
      // «🙋 Suhbat meniki» on a CASE card: the chat is his for HUMAN_TAKEOVER_HOURS exactly as by the draft card's 🙋 —
      // its live drafts withdrawn and its open questions closed in one transaction (`takeCaseChat`). A case card has
      // no draft of its own, so there is no machine reply of THIS card to report (the draft door's `autoReply`).
      const r = await takeCaseChat(actor, id, ctx);
      if (!r.ok) return { toast: sightWords(caseTakeWords(r), sight).slice(0, 190) };
      const taken = await takeoverWords(r.withdrawn);
      return { toast: taken.toast.slice(0, 190), ...(taken.reply ? { reply: taken.reply } : {}), dropCaseOf: id.toLowerCase() };
    }
    case 'o':
    case 'w':
    case 'q': {
      // The act card (stage 1c, `act-card.ts`): ✅ opens the code — over a phone that already has a client only with the
      // tail of the list the card showed —, 🔗 attaches the lead to the one named, ✖ refuses.
      const choice = op === 'w' ? ({ mode: 'attach', tail: digest ?? null } as const) : digest ? ({ mode: 'confirm', tail: digest } as const) : PLAIN_CHOICE;
      const r = await pressOpenCode(actor, id, op === 'q' ? 'refuse' : 'approve', choice, ctx);
      return { ...r, toast: r.toast.slice(0, 190) };
    }
    case 'd': {
      const { gone, ...r } = await pressResend(actor, id, ctx);
      return { ...r, toast: r.toast.slice(0, 190), ...(gone ? { closeButtons: true } : {}) };
    }
  }
}

/** «✖ Bekor» under a lesson's echo. */
export const LESSON_DROPPED_TOAST = '✖ Saboq saqlanmadi';

/** Under 👎's answer (§3.5): the way to say WHY — a button, never a wait armed by the 👎 itself. */
export const AUTO_BAD_WHY = 'Nima xato bo‘lganini yozsangiz, AI keyingi javoblarda hisobga oladi — «📝 Sababini yozish»ni bosing.';

/** Under the DEPUTY's 👎 (stage 1b P3): the lesson is the supervisor's — said, with no button his press would lose. */
export const AUTO_BAD_WHY_NOT_YOURS = 'Nima xato bo‘lganini saboq qilib AI raqamining rahbari yozadi («📝 Tuzatish»).';

/**
 * Would the writer refuse this text as a lesson — in words, or null (spec §3.2)? Asked by the text slot BEFORE it
 * consumes the wait, so a refused lesson leaves the wait armed and his next text is still the lesson. The draft is
 * read for its names — only for whoever may teach on that account (stage 1b P3, `mayApproveKnowledge`: the account or
 * its supervisor, never the deputy), the door the lesson's own writer asks.
 */
export async function lessonRefusalFor(staffId: string, draftId: string | undefined, text: string): Promise<string | null> {
  const [row] = draftId
    ? await db
        .select({ managerUserId: agentDrafts.managerUserId, peerId: agentDrafts.peerId, clientId: agentDrafts.clientId, leadId: agentDrafts.leadId })
        .from(agentDrafts)
        .where(eq(agentDrafts.id, draftId))
    : [];
  const d = row && (await mayApproveKnowledge(staffId, row.managerUserId)) ? row : null;
  const refused = await lessonTextRefusal(text, d);
  return refused ? lessonRefusalWords(refused) : null;
}

/**
 * «✍️ Savolga javob»'s question (spec SPEC-P1-v2 §2.2). Starts with «✍️»: the ladder's tests find it so. It says WHAT
 * to write — the fact, never the customer's reply — and where an address or a phone goes instead (✏️, verbatim).
 */
export const ANSWER_PROMPT =
  '✍️ Savolga javobingizni SHU BOTGA yozing (shu xabarga javob qilib yoki 30 daqiqa ichida oddiy xabar bilan) — faqat faktni yozing, mijozga AI o‘zi uning tilida javob yozadi. Manzil yoki telefon bo‘lsa — kartadagi «✏️ O‘zgartirish» bilan o‘zingiz yozing.';

/** The acknowledgement's first half — said to whoever answered, the deputy included. */
const ANSWER_TAKEN_LINE =
  '✅ Javobingiz olindi — AI javob yozmoqda. U o‘zi ketadi yoki kartasida sizdan ✅ so‘raydi — kartani ko‘rib qo‘ying. O‘zgartirmoqchi bo‘lsangiz, o‘sha kartadagi ⏸ / ✏️ / ❌ dan foydalaning.';

/** His answer taken (§2.2) — and what to press if he wants it changed: the card the AI writes, never this message. */
export const ANSWER_TAKEN =
  `${ANSWER_TAKEN_LINE}\n\n` +
  'Bilimga saqlaymi? 📌 — barcha mijozlar uchun, 👤 — faqat shu mijoz uchun. Narx saqlanmaydi — u faqat shu javobda ishlatiladi.';

/**
 * The deputy's acknowledgement (stage 1b P3): his answer is taken like anyone's, and «remember it» is knowledge —
 * the supervisor's, on the page's «Savollar» tab — so no «📌/👤» row is drawn under it for a press that would only
 * be refused.
 */
export const ANSWER_TAKEN_NO_KB = `${ANSWER_TAKEN_LINE}\n\nBilimga saqlashni rahbar hal qiladi («AI sotuvchi» sahifasi, «Savollar»).`;

/**
 * The CASE card's ✍️ question (stage 1b P2). Starts with «✍️» like the draft door's. A case card has no ✏️, so an
 * address or a phone goes through «🙋 Suhbat meniki»: he writes those to the customer himself, the AI never re-types
 * one (`answerTextRefusal`).
 */
export const CASE_ANSWER_PROMPT =
  '✍️ Savolga javobingizni SHU BOTGA yozing (shu xabarga yoki savol kartasiga javob qilib, yoki 30 daqiqa ichida oddiy xabar bilan) — faqat faktni yozing, mijozga AI o‘zi uning tilida javob yozadi. Manzil yoki telefon bo‘lsa — kartadagi «🙋 Suhbat meniki»ni bosib, mijozga o‘zingiz yozing.';

/**
 * His answer to a CASE taken (stage 1b P2). No «📌/👤» row under it: whether an answer becomes knowledge is decided
 * on the page's «Savollar» tab, where the answered case stands — the bot's row is a draft's (`kbPress` reads the
 * draft the answer rode on, and when the answer lands a case has none yet).
 */
export const CASE_ANSWER_TAKEN = `${ANSWER_TAKEN_LINE}\n\nBilimga saqlash kerak bo‘lsa — «AI sotuvchi» sahifasi, «Savollar» bo‘limi.`;

/**
 * …and while the chat's card that asks for the flight's address has to go first (drafts `relayWaitsInChat`, third check
 * R3): it carries the flight's price, or somebody's own words, and his answer comes after it. What to do, not «AI javob
 * yozmoqda» — nothing is being written until he decides that card.
 */
export const CASE_ANSWER_WAITS =
  '✅ Javobingiz olindi, lekin mijozga hali ketmaydi: shu mijozning avia manzilini so‘ragan kartasi qaroringizni kutyapti. Avval o‘sha kartani hal qiling (✅, ✏️ yoki ❌) — AI javobingizni shundan keyin o‘zi yozadi.';

/**
 * …and while a reply with a PRICE stands in front of it. One sentence for both of its states, because the receipt is read
 * after either may have changed: the price goes by itself when its two minutes are over, or its card waits for a press —
 * never «✅ kutyapti», which a card the rules hold back does not draw. No figure: whoever answered may be blind to prices.
 */
export const CASE_ANSWER_WAITS_PRICE =
  '✅ Javobingiz olindi, lekin mijozga hali ketmaydi: undan oldin shu mijozga yozilgan narx javobi turibdi. U o‘zi ketadi yoki kartasida qaroringizni kutyapti — kartani ko‘rib qo‘ying. AI javobingizni shundan keyin o‘zi yozadi.';

/** …and while any other card of the chat waits for a person — his own earlier answer, one he is rewriting (last look, F1). */
export const CASE_ANSWER_WAITS_CARD =
  '✅ Javobingiz olindi, lekin mijozga hali ketmaydi: undan oldin shu mijozga yozilgan boshqa javob turibdi. U o‘zi ketadi yoki kartasida qaroringizni kutyapti — kartani ko‘rib qo‘ying. AI javobingizni shundan keyin o‘zi yozadi.';

const CASE_ANSWER_WAITS_FOR: Record<RelayBehind, string> = {
  address: CASE_ANSWER_WAITS,
  price: CASE_ANSWER_WAITS_PRICE,
  card: CASE_ANSWER_WAITS_CARD,
};

/** A text that answered a ✍️ whose question is gone (§2.2 `answerStillLive`, a swipe-reply to its prompt). */
export const ANSWER_NOT_LIVE = 'Savol endi faol emas — javobingiz yozilmadi.';

/** The ✍️ press's and the answer's refusals, in his words. */
export const ANSWER_WORDS: Record<AnswerRefusal, string> = {
  masked: 'Javobda «(narx — suhbatda)» qoldi — bu kartada yashirilgan narx o‘rni. Narxni raqam bilan yozing yoki uni olib tashlang.',
  not_ready: 'Server hali yangilanmagan — keyinroq bosing.',
  not_found: 'Topilmadi',
  agent_off: "AI sotuvchi o'chirilgan.",
  not_live: 'Bu savol endi faol emas.',
  not_question: 'Bu savolga javobni «✏️ O‘zgartirish» bilan o‘zingiz yozing — AI uni qayta yozmaydi.',
  empty: "Javob bo'sh.",
  contact: ANSWER_CONTACT_WORDS,
  held_by_other: HELD_WORDS,
  // Told by whose words they are wherever the press knows (`agentPress` 'j').
  person_words: answeredByWords({ name: null }),
};

/**
 * The CASE card's ✍️ press and its answer refused, in his words (stage 1b P2). Three are the draft door's own
 * sentences; the contact refusal points at «🙋 Suhbat meniki» (a case card has no ✏️ — `CASE_CONTACT_WORDS`), and a
 * case is a question by construction, so `not_question` names a card that is not one.
 */
export const CASE_ANSWER_WORDS: Record<CaseAnswerRefusal, string> = {
  masked: ANSWER_WORDS.masked,
  not_ready: ANSWER_WORDS.not_ready,
  not_found: 'Savol topilmadi.',
  agent_off: ANSWER_WORDS.agent_off,
  not_live: ANSWER_WORDS.not_live,
  not_question: 'Bu karta savol emas — unga javob yozilmaydi.',
  empty: ANSWER_WORDS.empty,
  too_long: `Javob juda uzun — ${CASE_ANSWER_MAX} belgidan qisqaroq yozing.`,
  contact: CASE_CONTACT_WORDS,
  // Said to a colleague only (`colleagueRefusalWords`, which names the figure); here because every code has its words.
  colleague_money: 'Javobda narx bor — narx hisoblash orqali beriladi. Javobni narxsiz qayta yozing.',
  colleague_long: 'Javob juda uzun — qisqaroq yozing.',
  verbatim_shape: 'Faqat karta raqami va egasining ismini yozing.',
};

/**
 * A case answered already (stage 1b P2), told to a text or a press that meets it: the bot's backlog re-delivering
 * his own answer after a restart, his second answer, a colleague's answer a moment earlier. «Javob olingan» is true
 * in all three, «javobingiz yozilmadi» would be false in the first; and changing a taken answer goes through the
 * chat itself, never a second text (the relay is pinned on the first one's token).
 */
export const CASE_ANSWERED_ALREADY =
  '✍️ Bu savolga javob berilgan — AI mijozga javob yozmoqda. O‘zgartirmoqchi bo‘lsangiz: AI javobining kartasi kelganda undagi «🙋 Suhbat meniki»ni bosing, keyin mijozga o‘zingiz yozing.';

/** The second half of a TYPED answer's refusal: where the question went says nothing of the words he has just written. */
const CASE_ANSWER_LOST = 'Javobingiz yozilmadi.';

/**
 * …said only of words that were lost. A question answered already may be answered by THIS person — the bot's backlog
 * handing his own answer over a second time — and «yozilmadi» would be false of it (`CASE_ANSWERED_ALREADY`), also
 * after the AI has written the reply from it.
 */
async function answerWasLost(staffId: string, caseId: string, r: { code: CaseAnswerRefusal; status?: CaseStatus }): Promise<boolean> {
  if (r.code !== 'not_live' || !r.status || r.status === 'answered') return false;
  return (await readCase(caseId))?.answeredBy !== staffId;
}

/**
 * The CASE door refused (the ✍️ press, his typed answer), in words. A case that moved on is told by WHERE it went —
 * the line its card reads now (the edit may not have reached his copy yet) — and `answered` apart
 * (`CASE_ANSWERED_ALREADY`); every other refusal is its own sentence.
 */
export function caseAnswerWords(r: { code: CaseAnswerRefusal; status?: CaseStatus }): string {
  if (r.code === 'not_live' && r.status === 'answered') return CASE_ANSWERED_ALREADY;
  if (r.code === 'not_live' && r.status && r.status !== 'open') return CASE_STATUS_LINES[r.status];
  return CASE_ANSWER_WORDS[r.code];
}

/** Whose answer won the question, for the words of whoever came after. */
async function winnerOf(staffId: string, caseId: string): Promise<{ mine: boolean; answeredBy: string | null }> {
  const by = (await readCase(caseId.toLowerCase()))?.answeredBy ?? null;
  if (by === null || by === staffId) return { mine: by !== null, answeredBy: null };
  return { mine: false, answeredBy: (await personNames([by])).get(by) ?? null };
}

/** A COLLEAGUE's refusal at the case door (3a), with the winner named where the question was answered by somebody. */
async function colleagueGone(staffId: string, caseId: string, r: CaseRefused): Promise<string> {
  return colleagueRefusalWords(r, r.code === 'not_live' && r.status ? await winnerOf(staffId, caseId) : undefined);
}

/**
 * What his text is refused for BEFORE the bot consumes the wait — a phone, an address, and for a colleague a price, a
 * card number that is not one, too many words: he writes it again, and his next text is still the answer. Null: let
 * the store decide.
 */
export async function caseTypedRefusalWords(staffId: string, caseId: string | undefined, text: string): Promise<string | null> {
  if (!caseId) return null;
  const r = await caseTypedRefusal(await deciderFor(staffId), caseId, text);
  if (r === null) return null;
  if (r.colleague) return colleagueRefusalWords(r);
  return r.contact ? answerContactWords(r.contact, 'take') : null;
}

/** What a colleague hears for an answer that was taken: whether the head reads it first, and why. */
async function colleagueTakenWords(topic: AgentTopic, text: string): Promise<string> {
  if (goesVerbatim(topic, text)) return COLLEAGUE_TAKEN_PAIR_FIRST;
  if (answerHoldsFigure(text)) return COLLEAGUE_TAKEN_FIGURE;
  const { answerForPair } = await import('./run');
  return answerForPair(text) || (await positionOf('relay_answer')) === 'sorab' ? COLLEAGUE_TAKEN_PAIR_FIRST : COLLEAGUE_TAKEN;
}

/**
 * «🙋 Suhbat meniki» on a CASE card refused, in his words (stage 1b P2). A case that moved on is named by its own
 * status line — the one its card now reads (the edit may not have reached his copy yet); a case still live means the
 * take lost a race to another press on the same chat, so he is asked to press again; a purged case is not live.
 */
export function caseTakeWords(r: { code: DecideRefusal; detail?: string }): string {
  if (r.code === 'not_found') return CASE_ANSWER_WORDS.not_found;
  if (r.code === 'not_account_holder') {
    return 'Bu suhbatni faqat akkaunt egasi o‘z qo‘liga oladi (AI raqamida — «Kim javob beradi»dagi rahbar va o‘rinbosar).';
  }
  if (r.code !== 'not_live') return DECIDE_WORDS[r.code];
  const d = r.detail;
  if (d === 'relayed' || d === 'closed' || d === 'expired' || d === 'cancelled') return CASE_STATUS_LINES[d];
  if (d === 'open' || d === 'answered') return 'Karta o‘zgardi — «🙋 Suhbat meniki»ni yana bir bor bosing.';
  return CASE_ANSWER_WORDS.not_live;
}

/** The «📌/👤/✖» row under his taken answer — `kbPress`'s own ops (§2.3). Exported for the callback fence (#939). */
export function answerKbRow(draftId: string): { text: string; callback_data: string }[][] {
  return [
    [
      { text: '📌 Hammaga', callback_data: `ag:g:${draftId}` },
      { text: '👤 Shu mijoz uchun', callback_data: `ag:u:${draftId}` },
    ],
    [{ text: '✖ Saqlamaslik', callback_data: `ag:z:${draftId}` }],
  ];
}

/**
 * Is the draft a ✍️ wait names still waiting for his answer — one he may speak on (the pair, stage 1b P3), `editing`,
 * its mark not yet run out? Asked by the text slot before it consumes a PLAIN text (the `editStillLive` precedent): a
 * dead wait must not swallow the next thing he types (a «GS777» lookup, a question for the AI yordamchi).
 */
export async function answerStillLive(staffId: string, draftId: string | undefined, now: Date = new Date()): Promise<boolean> {
  if (!draftId) return false;
  const [d] = await db
    .select({ status: agentDrafts.status, policy: agentDrafts.policy, managerUserId: agentDrafts.managerUserId })
    .from(agentDrafts)
    .where(eq(agentDrafts.id, draftId));
  if (!d || !(await maySpeakForSeat(staffId, d.managerUserId))) return false;
  const until = ((d?.policy ?? {}) as Partial<DraftPolicyJson>).answering?.until;
  return d?.status === 'editing' && typeof until === 'string' && new Date(until).getTime() > now.getTime();
}

/**
 * Is the case a ✍️ wait names still waiting for his answer — one he may speak on, open, the agent running? Asked by
 * the text slot before it consumes a PLAIN text (the `answerStillLive` precedent): a dead wait must not swallow the
 * next thing he types. The answer's writer asks every door again (`storeCaseAnswer`).
 */
export async function caseStillLive(staffId: string, caseId: string | undefined): Promise<boolean> {
  if (!caseId) return false;
  return (await caseAnswerable(await deciderFor(staffId), caseId)).ok;
}

/**
 * Who took the chat with 🙋 while this question stood in it — on its own card, or on the reply's card beside it, which
 * closes the chat's questions with it. The case row names whoever ANSWERED and nobody else; the press is on the closed
 * case's audit row, `takenOver` with the actor (decide `takeChatInTx`), the record the send step dates a 🙋 by. Null: it
 * was closed by a line written in the customer's chat, which names nobody.
 */
async function caseTakenBy(caseId: string): Promise<string | null> {
  const [row] = await db
    .select({ by: auditLog.actorId })
    .from(auditLog)
    .where(and(eq(auditLog.entityType, 'agent_case'), eq(auditLog.entityId, caseId), sql`${auditLog.after}->>'takenOver' = 'true'`))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(1);
  return row?.by ?? null;
}

/**
 * Was it the COLLEAGUE of the pair who closed what this person is writing into — the reply (their ❌, 🙋 or ✅) or the
 * question (their answer was taken first, or their 🙋 took the chat — third check, P2)? Asked by the text slot once
 * the wait's draft or case is no longer live (review of the fixes, F13). «A dead wait lets a plain text go on down the
 * ladder» was written when one person alone could close a card: they knew, and their next text was about something
 * else. Since two answer for the AI's number the writer knows nothing of it, and their words became a code lookup or a
 * question to the assistant. So a plain text goes on to the card's own door here, which says in words where it went —
 * what a swipe-reply always heard. A press of their own, a line written in the customer's chat, the day's expiry: no
 * colleague is named, and the ladder has it.
 */
export async function closedByColleague(staffId: string, wait: { draftId?: string; caseId?: string }): Promise<boolean> {
  if (wait.draftId) {
    const [d] = await db
      .select({ by: agentDrafts.decidedBy, managerUserId: agentDrafts.managerUserId })
      .from(agentDrafts)
      .where(eq(agentDrafts.id, wait.draftId));
    return !!d && d.by !== null && d.by !== staffId && (await maySpeakForSeat(staffId, d.managerUserId));
  }
  const c = wait.caseId ? await readCase(wait.caseId) : null;
  if (!c || c.answeredBy === staffId) return false;
  // A colleague's place in a question (3a) ends without a press of his own — the climb took it on, another answered,
  // the chat was taken: whatever closed it, he is told, or his typed answer becomes a code lookup.
  if (!(await maySpeakForSeat(staffId, c.managerUserId))) {
    return (await routeHoldersOf(c.id, db)).some((h) => h.userId === staffId.toLowerCase() && !h.released);
  }
  const by = (c.status === 'closed' ? await caseTakenBy(c.id) : null) ?? c.answeredBy;
  return by !== null && by !== staffId && (await maySpeakForSeat(staffId, c.managerUserId));
}

/** «✅ Tarif to'g'ri»'s answers (spec SPEC-P1-v2 §1.6, tariff-watch `confirmTariff`). */
export const TARIFF_CONFIRM_WORDS: Record<TariffConfirmRefusal | 'ok' | 'not_yours', string> = {
  ok: '✅ Xitoy tarifi tasdiqlandi — narxli javoblar yana o‘zi ketishi mumkin',
  not_yours: 'Bu xabar sizga emas.',
  not_ready: 'Server hali yangilanmagan — keyinroq bosing.',
  // Stage 1b P3: the notice reaches the rahbar while the holder is the AI seat — the door did not widen with it.
  forbidden: 'Tarifni faqat AI sotuvchi akkaunti egasi yoki super admin tasdiqlaydi.',
  tariff_changed: 'Tarif xabardan keyin o‘zgardi — «/admin/tarif»ni qayta ko‘rib, «Suhbatlar → AI sotuvchi» sahifasida tasdiqlang.',
  // Only the page offers the pre-vouch (stage 4 «Sana»); a bot press never names a day.
  tariff_day: 'Bu sana uchun oldindan tasdiqlab bo‘lmaydi — «Suhbatlar → AI sotuvchi» sahifasini qayta oching.',
};

/**
 * «✅ Tarif to'g'ri» on the 14-day notice: the id is the person the copy went to (the holder, or the rahbar while the
 * holder is the AI seat — `tariff-watch.ts`), the digest the stamp of the China column it was sent with — a press from
 * another chat, or on a column written since, confirms nothing. Who may vouch is `confirmTariff`'s own door.
 */
async function tariffPress(actor: { id: string; roles: readonly string[] }, holderId: string, stamp: string | undefined): Promise<PressAnswer> {
  if (actor.id !== holderId || !stamp) return { toast: TARIFF_CONFIRM_WORDS.not_yours };
  try {
    const done = await confirmTariff(actor, stamp, { actorId: actor.id });
    // Said where it STAYS (review of 0148 as built): a toast is gone in seconds, and nothing in the chat would
    // record that the column was vouched for. The notice has nothing left to press. Said ONCE (fix pass 3): a column
    // already vouched for — this press delivered again, a second tap, the page's ✅ before it — is the toast alone.
    if (done === 'already') return { toast: TARIFF_CONFIRM_WORDS.ok, closeButtons: true };
    return { toast: TARIFF_CONFIRM_WORDS.ok, reply: `${TARIFF_CONFIRM_WORDS.ok}.`, closeButtons: true };
  } catch (err) {
    if (!(err instanceof TariffConfirmError)) throw err;
    const words = TARIFF_CONFIRM_WORDS[err.code];
    // «Tarif o'zgardi» is a two-step instruction — where to look, where to confirm: a message, never a toast alone.
    // Its button stays: the column typed back is the column the notice was sent with.
    return { toast: words.slice(0, 190), ...(err.code === 'tariff_changed' ? { reply: words } : {}) };
  }
}

/** ⏸'s answer. */
export const AUTO_STOPPED_TOAST = '⏸ To‘xtatildi — javobni o‘zingiz hal qilasiz';
/** ❌ «Bekor qilish» on a reply the machine approved, taken back before it left (fix pass A, C3). */
export const AUTO_TAKEN_BACK_TOAST = '❌ Bekor qilindi — javob mijozga ketmaydi';
/** 🙋 on a reply the machine approved that could no longer be taken back: where it is. */
const AUTO_REPLY_GONE: Record<'sending' | 'sent', string> = {
  sending: 'AI javobi allaqachon yuborilmoqda',
  sent: 'AI javobi allaqachon ketgan',
};
/** 👎's answers — the second one is the step-down (auto-send `autoFeedback`). */
export const AUTO_BAD_TOAST = '👎 Belgilandi — bu suhbatda AI 30 kun o‘zi yozmaydi';
export const AUTO_BAD_DISARMED_TOAST = '👎 Belgilandi — o‘zi yuborish o‘chirildi (7 kunda 2-marta)';

/**
 * ✏️'s question (2026-10-29): «O‘zim yozaman» and «oddiy xabar bilan» read as
 * «I will answer the customer myself», and he did — in the customer's chat,
 * which threw the draft away. So the words say WHERE: into this bot, not the
 * customer's chat, as a reply to the card or a plain message while the wait
 * lasts (agent-bot `AGENT_WAIT_TTL_MS`, 30 minutes), and that nothing reaches
 * the customer before his ✅. Starts with «✏️»: the ladder's tests find it so.
 */
export const EDIT_PROMPT =
  '✏️ Mijozga ketadigan to‘g‘ri matnni SHU BOTGA yozing — mijozning chatiga emas (shu kartaga javob qilib yoki 30 daqiqa ichida oddiy xabar bilan). Men uni kartaga qo‘yaman; mijozga faqat siz ✅ bosganda ketadi.';

/** His words are on the card. */
const OWN_TEXT_KEPT = '✏️ Matningiz kartaga qo‘yildi.';

/** …and may go — the button under this sentence is the card's own ✅. */
export const OWN_TEXT_PLACED = `${OWN_TEXT_KEPT} Mijozga yuborish uchun ✅ Yuborish ni bosing.`;

/**
 * The confirmation, with what its ✅ ALSO does (review): the button approves
 * the card, and the card carries the draft's actions — a mute, a
 * calculation, a follow-up — so a sentence naming only his words approved
 * side effects it did not show. The lines are the card's own, in the typist's own sight (`sightedActionLines`, law 4);
 * the sight is required — an optional one would fail open.
 */
export function ownTextPlaced(actions: readonly ComposedAction[], sight: CardSight): string {
  const lines = sightedActionLines(actions, sight);
  return lines.length === 0 ? OWN_TEXT_PLACED : `${OWN_TEXT_PLACED}\n\n✅ bilan birga:\n${lines.map((l) => `➕ ${l}`).join('\n')}`;
}

/**
 * A text typed at a draft that is no longer live — answered, rejected,
 * expired, or retired by his own message in the customer's chat. Says that the
 * text went nowhere: «faol emas» alone left him wondering whether it was kept.
 */
export const OWN_TEXT_NOT_LIVE = 'Bu qoralama endi faol emas — matningiz hech qayerga yozilmadi.';
/** …the same after the hour a colleague's approved reply leaves at (`stillLeaving`). */
const OWN_TEXT_NOWHERE = 'Matningiz hech qayerga yozilmadi.';

/**
 * His typed text, for the agent: a reply (swipe) to an agent card names its
 * own target; otherwise the one live agent wait does. Null = not the agent's.
 */
export async function agentText(
  staffId: string,
  target: { kind: AgentWaitKind; payload: Record<string, string> } | null,
  text: string,
  /** His message in the bot chat — what a ✍️ answer is keyed by (§2.2). */
  messageId?: number,
): Promise<AgentTextAnswer | null> {
  if (!target) return null;
  const actor = await deciderFor(staffId);
  const ctx = { actorId: staffId };
  if (target.kind === 'agent_answer') {
    const draftId = target.payload.draftId!;
    const r = await storeOwnerAnswer(actor, draftId, text, messageId ?? 0, ctx);
    if (!r.ok) {
      if (r.contact) return { text: answerContactWords(r.contact) };
      return { text: r.code === 'not_live' ? ANSWER_NOT_LIVE : ANSWER_WORDS[r.code] };
    }
    if (!(await mayApproveKnowledge(staffId, r.managerUserId))) return { text: ANSWER_TAKEN_NO_KB };
    return { text: ANSWER_TAKEN, buttons: answerKbRow(draftId) };
  }
  if (target.kind === 'agent_case' && target.payload.takeoverId) {
    const { giveBackWithNote } = await import('./inbox-door');
    return { text: await giveBackWithNote(staffId, target.payload.takeoverId, text) };
  }
  if (target.kind === 'agent_case' && target.payload.purpose === 'close') {
    const { decideComplaint } = await import('./complaint-case');
    return { text: await decideComplaint(staffId, target.payload.caseId ?? '', text) };
  }
  if (target.kind === 'agent_case') {
    // His answer to a question the AI asked with `ask_owner` (stage 1b P2): stored on the CASE, its relay queued.
    const r = await storeCaseAnswer(actor, target.payload.caseId ?? '', text, messageId ?? null, ctx);
    if (!r.ok) {
      const caseId = target.payload.caseId ?? '';
      if (r.colleague) {
        const own = r.code === 'not_live' && r.status ? (await winnerOf(staffId, caseId)).mine : false;
        // A second text on his own answered question is mostly a correction: the pair read it, or he is told it went nowhere.
        const heard = own ? await (await import('./case-answer-job')).reportSecondAnswer(caseId, staffId, text) : 0;
        return { text: `${await colleagueGone(staffId, caseId, r)}${heard > 0 ? ` ${COLLEAGUE_SECOND_SEEN}` : own ? '' : `\n\n${givenBack(text)}`}` };
      }
      if (r.contact) return { text: answerContactWords(r.contact, 'take') };
      const lost = await answerWasLost(staffId, caseId, r);
      // A question that was put to colleagues may be won by one the pair has never seen on this card: his name, and
      // the words back (judged P2-6). A question of 1b's keeps its own sentences.
      if (r.code === 'not_live' && r.status === 'answered') {
        const won = await winnerOf(staffId, caseId);
        if (!won.mine && (await routeHoldersOf(caseId, db)).length > 0) {
          return { text: `✍️ Bu savolga javob olingan — ${won.answeredBy ?? 'boshqa xodim'} javob berdi.\n\n${givenBack(text)}` };
        }
      }
      return { text: `${caseAnswerWords(r)}${lost ? ` ${CASE_ANSWER_LOST}` : ''}` };
    }
    if (r.as === 'colleague') return { text: await colleagueTakenWords(r.topic, text) };
    const behind = await relayWaitsInChat(r);
    if (behind !== null) return { text: CASE_ANSWER_WAITS_FOR[behind] };
    return { text: (await mayApproveKnowledge(staffId, r.managerUserId)) ? CASE_ANSWER_TAKEN : ANSWER_TAKEN_NO_KB };
  }
  if (target.kind === 'agent_lesson') {
    // His lesson, typed after «📝» (§3.2): stored UNCONFIRMED and echoed — nothing reaches a prompt before «✅ Saqlash».
    const r = await lessonFromBot(actor, target.payload.draftId!, text, ctx);
    if (!r.ok) return { text: lessonRefusalWords(r) };
    return { text: lessonEchoText(r.text), buttons: lessonEchoRow(r.id, r.token) };
  }
  if (target.kind === 'agent_edit') {
    const draftId = target.payload.draftId!;
    const r = await submitOwnText(actor, draftId, text, ctx);
    // His text stays in his own chat — said, so he does not think it is on the card.
    if (!r.ok && r.hand) return { text: `${await heldBy(r.hand)} Matningiz kartaga qo‘yilmadi.` };
    if (!r.ok && r.wordsBy) return { text: await wordsHeldBy(r.wordsBy) };
    if (!r.ok && r.code === 'not_live') {
      const going = await stillLeaving(actor, draftId);
      return { text: going ? `${going} ${OWN_TEXT_NOWHERE}` : OWN_TEXT_NOT_LIVE };
    }
    if (!r.ok) return { text: sightWords(DECIDE_WORDS[r.code], cardSightOf(actor.permissions)) };
    // A ✅ only where the card draws one (C9): «tekshirib ✅ bosing» promised it over a text
    // the owner subset had blocked, and the card's ✅ was an edited message somewhere above.
    if (r.blocked || !r.digest) return { text: ownTextBlocked(r.blocks ?? []) };
    const sight = cardSightOf(actor.permissions);
    const acts = r.actions ?? [];
    // …and none where that ✅'s digest would tell the figure the card hides from this reader (LEAK-2, no server key).
    if (digestTells(sight, text, acts)) return { text: `${OWN_TEXT_KEPT}\n${NO_KEY_LINE}` };
    return { text: ownTextPlaced(acts, sight), buttons: [[{ text: '✅ Yuborish', callback_data: `ag:s:${draftId}:${r.digest}` }]] };
  }
  if (target.kind === 'agent_price') {
    const r = await priceDraftFromText(staffId, target.payload.requestId!, text);
    // The reply being typed there is a colleague's (the AI's number has two people): whose, and until when — «siz
    // yozayotgan javob … yoping» told this one to close the other's work (review of the fixes, F4).
    if (!r.ok && r.code === 'editing_open' && r.hand) return { text: `${await heldBy(r.hand)} Narx javobi yozilmadi. ${PRICE_RETYPE}` };
    return { text: r.ok ? PRICE_DRAFTED : priceRefusalText(r, text, cardSightOf(actor.permissions)) };
  }
  return { text: await codeEcho(staffId, target.payload.ruleId!, text) };
}

/**
 * His words are on the card and may NOT go, said with the reason and the way
 * to type them again — the wait was consumed by this text (the redelivery
 * rule), so «qayta yozing» names the two doors that still lead to the draft.
 */
export function ownTextBlocked(blocks: readonly PolicyHit[]): string {
  const why = blocks.length > 0 ? blocks.map((b) => hitWords(b)).join('; ') : 'matn kartaga sig‘maydi (juda uzun)';
  return `⛔ Matningiz kartaga qo‘yildi, lekin shunday yuborilmaydi: ${why}. Qisqartirib, kartaga javob (reply) qilib qayta yozing yoki «✏️ O‘zgartirish»ni qayta bosing.`;
}

/**
 * Is the draft a ✏️ wait names still one his text would land on — one he may
 * speak on (the pair, stage 1b P3 — `submitOwnText`'s own door), pending or
 * editing? Asked by the text slot before it consumes a plain text (C8): a
 * wait outlives its draft (nothing that retires a draft can reach the bot's
 * waits), and a dead one must not swallow the next thing he types.
 */
export async function editStillLive(staffId: string, draftId: string | undefined): Promise<boolean> {
  if (!draftId) return false;
  const [d] = await db
    .select({ status: agentDrafts.status, managerUserId: agentDrafts.managerUserId })
    .from(agentDrafts)
    .where(eq(agentDrafts.id, draftId));
  if (!d || !(await maySpeakForSeat(staffId, d.managerUserId))) return false;
  return d.status === 'pending' || d.status === 'editing';
}

/**
 * The bot's messages that carry a draft's WORDS (`PressAnswer.quotes`),
 * recorded on HIS card row of that draft as `payload.copies` — where the
 * chat's purge finds them and blanks them like the card (purge
 * `blankQuotedCopies`, review leak-9). Sent by `ctx.reply`, each was a copy of
 * the customer-facing text that no row named, and «🚫 Shaxsiy» left it
 * standing in his chat with the bot for ever. Every card row re-render merges
 * over the payload (`||`), so the list survives them.
 */
export async function recordCardCopies(staffId: string, draftId: string, copies: readonly { chatId: number; messageId: number }[]): Promise<void> {
  if (copies.length === 0) return;
  await db
    .update(notifications)
    .set({
      payload: sql`${notifications.payload} || jsonb_build_object('copies', coalesce(${notifications.payload}->'copies', '[]'::jsonb) || ${JSON.stringify(copies)}::jsonb)`,
    })
    .where(and(eq(notifications.userId, staffId), eq(notifications.type, 'AgentDraft'), sql`${notifications.payload}->>'draftId' = ${draftId}`));
}

/** Which agent card a swipe-reply answers — resolved from HIS OWN notification row by `payload.tg` (reply-door's rule). */
export async function agentCardFor(
  staffId: string,
  chatId: bigint,
  messageId: number,
  /**
   * The draft a ✍️ wait — or a 📝 wait (§3.1) — is armed for (spec §2.2): a swipe-reply to THAT draft's card is the
   * answer, or the lesson, the press asked for. To any other card — or with neither armed — it stays his verbatim
   * ✏️ text, as the ✏️ prompt tells him.
   */
  armedFor: { kind: 'agent_answer' | 'agent_lesson'; draftId: string } | null = null,
): Promise<{ kind: AgentWaitKind; payload: Record<string, string> } | null> {
  const [row] = await db
    .select({ type: notifications.type, payload: notifications.payload })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, staffId),
        sql`${notifications.type} IN ('AgentDraft', 'AgentCalcAnswered', 'AgentStranger', 'AgentCodeEcho', 'AgentCase')`,
        sql`(${notifications.payload}->'tg'->>'chatId') = ${String(chatId)}`,
        sql`(${notifications.payload}->'tg'->>'messageId') = ${String(messageId)}`,
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(1);
  if (!row) return null;
  const p = row.payload as Record<string, unknown>;
  // A swipe-reply IS an edit: `submitOwnText` takes a pending draft as well as an editing one — unless he pressed
  // «✍️ Savolga javob» or «📝 Tuzatish» on this very draft: then it is the answer, or the lesson, the press asked for.
  if (row.type === 'AgentDraft' && typeof p.draftId === 'string') {
    return armedFor && p.draftId === armedFor.draftId
      ? { kind: armedFor.kind, payload: { draftId: p.draftId } }
      : { kind: 'agent_edit', payload: { draftId: p.draftId } };
  }
  // A purged answer card (`live: false`) is no door: its link is gone with the chat.
  if (row.type === 'AgentCalcAnswered' && typeof p.requestId === 'string' && p.priceable === true && p.live !== false) {
    return { kind: 'agent_price', payload: { requestId: p.requestId } };
  }
  // A code typed as a reply to the stranger card (or to an echo card) after
  // «👤 Mijoz — kod»: the shell takes it only while that rule's code wait is
  // armed — a reply alone opens no echo.
  if ((row.type === 'AgentStranger' || row.type === 'AgentCodeEcho') && typeof p.ruleId === 'string') {
    return { kind: 'agent_code', payload: { ruleId: p.ruleId } };
  }
  // A swipe-reply to a case card is the case's (stage 1b P2), armed or not — the card asked the question. An open case
  // takes it as his answer; one that moved on (answered, closed, expired) is told where it went
  // (`caseAnswerWords`), and a purged one «Savol topilmadi». Never falling through: the reply door would call the
  // card «not replyable», and a redelivered answer would hear that it was not taken.
  // …and one to the card of a chat he took (stage 3a, takeover.ts) gives the chat back with that text as the note the AI
  // reads (§4.5) — his own words about what was agreed while it was his.
  if (row.type === 'AgentCase' && typeof p.takeoverId === 'string') {
    return { kind: 'agent_case', payload: { takeoverId: p.takeoverId } };
  }
  // …and one to a complaint's card is the DECISION, never an answer for the customer (stage 3a P5).
  if (row.type === 'AgentCase' && typeof p.caseId === 'string' && p.complaint === true) {
    return { kind: 'agent_case', payload: { caseId: p.caseId, purpose: 'close' } };
  }
  if (row.type === 'AgentCase' && typeof p.caseId === 'string') {
    return { kind: 'agent_case', payload: { caseId: p.caseId } };
  }
  return null;
}

/** The question a colleague answered and this very reply carries — null for a draft that carries none (1b's own flow). */
async function carriedAnswerOf(draftId: string): Promise<{ caseId: string; question: string; answer: string; answeredBy: string } | null> {
  if (!(await agentInboxReady())) return null;
  const [c] = await db
    .select({ id: agentCases.id, question: agentCases.question, answer: agentCases.answer, answeredBy: agentCases.answeredBy, topic: agentCases.topic, managerUserId: agentCases.managerUserId })
    .from(agentCases)
    .where(and(eq(agentCases.relayedDraftId, draftId), eq(agentCases.status, 'relayed')));
  if (!c?.answer || !c.answeredBy || goesVerbatim(c.topic as AgentTopic, c.answer)) return null;
  const pair = await seatSpeakers(c.managerUserId);
  if (!(await answeredByColleague(c.id, c.answeredBy, [pair.supervisor, pair.deputy], db))) return null;
  return { caseId: c.id, question: c.question, answer: c.answer, answeredBy: c.answeredBy };
}

async function kbPress(staffId: string, op: 'g' | 'u' | 'z', draftId: string, digest: string | undefined): Promise<PressAnswer> {
  const [d] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, draftId));
  // Knowledge is the supervisor's, never the deputy's (stage 1b P3, `mayApproveKnowledge`): a fact is read in every
  // chat (📌) or every later reply to this customer (👤), so it waits for whoever answers for the account.
  if (!d || !(await mayApproveKnowledge(staffId, d.managerUserId))) return { toast: 'Topilmadi' };
  const p = (d.policy ?? {}) as Partial<DraftPolicyJson> & { kb?: string; kbToken?: string };
  // The card offers this only under an APPROVED answer of his own to a question the machine asked (card-io
  // `kbAsk`) — or under his ✍️ answer's acknowledgement, whatever became of the question since (spec §2.3: the
  // answer he typed is the fact). A forged press on anything else is refused.
  const ownWords = d.status === 'approved' && d.needsOwner && d.finalBody ? d.finalBody : null;
  const answered = typeof p.ownerAnswer?.text === 'string' && p.ownerAnswer.text.trim() !== '' ? p.ownerAnswer.text : null;
  // …or a colleague's answer this reply carried (stage 3a): his words as the case holds them, offered on the case's card.
  const routed = ownWords ?? answered ? null : await carriedAnswerOf(d.id);
  const factText = ownWords ?? answered ?? routed?.answer ?? null;
  const askedAs = routed ? routed.question : d.ownerQuestion;
  if (factText === null) return { toast: 'Topilmadi' };
  if (p.kb === 'saved' || p.kb === 'skipped') return { toast: 'Allaqachon hal qilingan' };
  // MERGED into the stored policy, never written over it from the read above: the question his ✍️ answer was for is
  // superseded by the redraft's own transaction seconds after the acknowledgement these buttons sit under (drafts
  // `createDraft`), and a whole-object write landing after it put `answering` back and took its `stale` line away.
  const setKb = async (kb: string, extra: Record<string, string> = {}) => {
    await db
      .update(agentDrafts)
      .set({ policy: sql`coalesce(${agentDrafts.policy}, '{}'::jsonb) || ${JSON.stringify({ kb, ...extra })}::jsonb` })
      .where(eq(agentDrafts.id, draftId));
    const { refreshAgentCard } = await import('./card-io');
    await refreshAgentCard(draftId);
    if (routed) await (await import('./case-card')).refreshCaseCard(routed.caseId);
  };
  if (op === 'z') {
    await setKb('skipped');
    return { toast: '✖ Saqlanmadi' };
  }
  if (op === 'g') {
    // A general fact is read in EVERY chat: the card's 📌 only ASKS (leak-2), and
    // the yes is a button on the question itself, carrying the arm's token (I3).
    // Two presses on the CARD — one press redelivered, or two taps into a bot
    // that was down — both only ask: neither can be the yes, because the
    // question they would be answering was not on the screen yet.
    const armed = p.kb === 'general_armed' && typeof p.kbToken === 'string' && /^[0-9a-f]{8}$/.test(p.kbToken) ? p.kbToken : null;
    if (!armed || digest !== armed) {
      const token = armed ?? randomBytes(4).toString('hex');
      if (!armed) await setKb('general_armed', { kbToken: token });
      return {
        toast: '📌 Tasdiqlang',
        reply: "📌 Bu javob BARCHA mijozlarga qo'llanadi. Rozi bo'lsangiz, pastdagi «📌 Ha, hammaga» tugmasini bosing.",
        buttons: [[{ text: '📌 Ha, hammaga', callback_data: `ag:g:${draftId}:${token}` }]],
      };
    }
  }
  let dropped = false;
  try {
    const answer = factText;
    const chatNames = await knownNamesFor(d);
    // A GENERAL fact is checked against EVERY name the client book and the
    // staff hold, as the page's own add form checks (`addGeneralFact`): his
    // answer to one customer can name another — and so can the model's question.
    const lowered = `${askedAs ?? ''}\n${answer}`.toLowerCase();
    const bookNames =
      op === 'g' ? (await knownNamesForMask(false)).filter((n) => lowered.includes(n.toLowerCase())) : [];
    const question = await keptQuestion(op, askedAs, answer, [...chatNames, ...bookNames]);
    dropped = Boolean(askedAs?.trim()) && question === null;
    await writeKbFact(
      {
        scope: op === 'g' ? 'general' : d.clientId ? 'client' : 'lead',
        clientId: op === 'g' ? null : d.clientId,
        leadId: op === 'g' ? null : d.clientId ? null : d.leadId,
        question,
        answer,
        locale: d.language,
        sourceRef: routed ? { draftId, caseId: routed.caseId, answeredBy: routed.answeredBy } : { draftId },
        knownNames: [...chatNames, ...bookNames],
      },
      { actorId: staffId },
    );
  } catch (err) {
    if (err instanceof KbError) {
      const figure = err.detail ? `«${err.detail}» — ` : '';
      const words: Record<KbRefusal, string> = {
        money: `${figure}narx. Narx bilimga yozilmaydi — narx «💵 Narx yozaman» orqali beriladi.`,
        // `keptQuestion` drops a question that would do this before it is written; said all the same.
        money_context: `${figure}savoldagi narx so‘zi bilan birga narx deb o‘qiladi — savolni «Bilimlar» sahifasida narx so‘zisiz yozing.`,
        personal: "Matnda mijoz ma'lumoti bor — «👤 Faqat shu mijoz» ni tanlang.",
        empty: "Matn bo'sh.",
        too_long: 'Matn juda uzun.',
        scope: "Bu chat mijoz yoki lidga bog'lanmagan.",
      };
      return { toast: '⚠️', reply: words[err.code] };
    }
    throw err;
  }
  await setKb('saved');
  const toast = op === 'g' ? '📌 Umumiy qoida saqlandi' : '👤 Shu mijoz uchun saqlandi';
  // Said where it stays (a toast vanishes): the fact went in WITHOUT the question he saw on the card.
  return dropped ? { toast, reply: `${toast} — ${QUESTION_DROPPED}` } : { toast };
}

/**
 * Why a remembered fact carries his answer alone — told when the card's
 * question was not kept (`keptQuestion`), with the way to give it one.
 */
export const QUESTION_DROPPED =
  'faqat javobingiz yozildi: savolda raqam, narx so‘zi yoki mijoz ma’lumoti bor edi. Savolni «Bilimlar» sahifasida ✎ bilan qo‘shishingiz mumkin.';

/**
 * The question a fact remembered from a card keeps. It is the MODEL's
 * account of ONE customer, never his words, so it stays only where it can
 * neither cost him the fact nor carry that customer into the knowledge
 * (ident fix F7/F8):
 *  - never one that states money, or that makes HIS answer's bare figure read
 *    as money beside it (P1: «Mijoz narx so‘rayapti» + «Ertaga 10 da VED
 *    hisoblab beradi» — the 10 is a price joined, `moneyIn` 'context'): the
 *    answer is saved alone rather than refused for words he did not write;
 *  - for a GENERAL fact (read in every chat, K6), never one that carries a
 *    figure («12 kub mebel» would vouch for somebody else's reply), a code, a
 *    phone or a name. A clean question stays: «Ha, bo‘ladi» with no subject,
 *    served to every chat, is the other way to be wrong.
 */
async function keptQuestion(
  op: 'g' | 'u',
  raw: string | null,
  answer: string,
  names: readonly string[],
): Promise<string | null> {
  const question = raw?.trim() || null;
  if (!question) return null;
  if (carriesMoney(question) || (moneyIn(question, answer) !== null && !carriesMoney(answer))) return null;
  if (op === 'g') {
    if (extractNumbers(question).length > 0) return null;
    if ((await personalBitsWithBook(question, names)).length > 0) return null;
  }
  return question;
}

/** A rule as the stranger and echo cards judge it — with the 0142 mark of the listener's own binding. */
type RuleRow = typeof tgChatRules.$inferSelect & { boundVia: string | null };
type ConvIdentity = { clientId: string | null; strength: string | null; updatedAt: Date } | undefined;

const tailOf = (id: string | null | undefined) => (id ?? '').slice(-8).toLowerCase();

/**
 * The rule a stranger or echo card names, read with its 0142 mark (chat-lead
 * `boundViaSql` — NULL, never 42703, one migration behind): a press must tell
 * the listener's own binding (nobody's answer) from a decision.
 */
async function ruleFor(ruleId: string): Promise<RuleRow | undefined> {
  const { boundViaSql } = await import('../crm/chat-lead');
  const [rule] = await db
    .select({ ...getTableColumns(tgChatRules), boundVia: boundViaSql })
    .from(tgChatRules)
    .where(eq(tgChatRules.id, ruleId));
  return rule;
}

/** The conversation's identity on the ACCOUNT the chat is on (`rule.managerUserId`) — never the presser's id. */
async function convIdentity(managerUserId: string, peerId: bigint): Promise<ConvIdentity> {
  const [conv] = await db
    .select({ clientId: agentConversations.identityClientId, strength: agentConversations.identityStrength, updatedAt: agentConversations.updatedAt })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, managerUserId), eq(agentConversations.peerId, peerId)));
  return conv;
}

/**
 * Is the chat's include the echo flow's OWN — the one its ✅ wrote, and that
 * nobody has decided over since (review I1)? The ✅ stamps the `decided_at`
 * it wrote onto the echo card it confirmed (`boundAt`); any later decision —
 * the web tray's «Bu mijoz» naming the very same client included — moves
 * `decided_at`, and the include is then somebody's deliberate answer that ↩
 * must not undo. The conversation's own `updated_at` cannot tell: every agent
 * write to the conversation moves that clock. The echo card is looked for on
 * every reader's copy (stage 1b P3, `cardReaders`): the ✅ stamps `boundAt` on
 * each live copy, and the copy may be the rahbar's.
 */
async function typedBindStands(managerUserId: string, rule: RuleRow, conv: ConvIdentity): Promise<boolean> {
  if (conv?.strength !== 'typed_code' || !conv.clientId) return false;
  if (rule.decision !== 'include' || rule.clientId !== conv.clientId || !rule.decidedAt) return false;
  const readers = await cardReaders(managerUserId);
  const [echo] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        inArray(notifications.userId, readers),
        eq(notifications.type, 'AgentCodeEcho'),
        sql`${notifications.payload}->>'ruleId' = ${rule.id}`,
        sql`${notifications.payload}->>'boundAt' = ${rule.decidedAt.toISOString()}`,
      ),
    )
    .limit(1);
  return echo !== undefined;
}

/**
 * What the echo flow bound, taken back — and nothing it did not bind (review
 * I1): the rule goes back to pending; every draft still waiting for his ✅
 * that was written under that client expires, because approving one later
 * would land its calculation on that client's deal and book the follow-up on
 * that client's card — the client he has just said this chat is NOT; and an
 * approved reply still WAITING to go (the night hold, the human delay) is
 * cancelled, `agent_off`'s compare-and-set on 'agent' (config.ts): the send
 * step claims a row by that same status, so a row already claimed is the
 * one in flight and is let finish. One home for both doors since the final
 * review's K7 (`withdrawRepliesFor`): the web tray's own undo (`decideChat`)
 * takes back the same — and a ✅ pressed between the two writes here is
 * cancelled by that hook once the rule is written. Keyed on the ACCOUNT; the
 * rule's `decided_by` names who pressed (`actorId` — the rahbar on the AI seat).
 */
async function withdrawTypedBind(managerUserId: string, rule: RuleRow, conv: ConvIdentity, actorId: string): Promise<boolean> {
  if (!(await typedBindStands(managerUserId, rule, conv))) return false;
  await withdrawRepliesFor({
    managerUserId,
    peerId: rule.peerId,
    clientId: conv!.clientId!,
    leadId: null,
    why: 'identity_changed: the typed code was taken back',
    note: "↩ Chat bu mijozga bog'lanmadi — javob ketmaydi.",
  });
  const { decideChat } = await import('../crm/chat-rules');
  await decideChat({ id: rule.id, decision: 'pending' }, { actorId });
  return true;
}

/**
 * Close the stranger or echo cards of one rule: the verdict line is appended
 * and the buttons go (`live: false` — `agentButtons` draws none), on the row a
 * copy not yet sent goes out with, and on the copies already sent (review I1:
 * a ✅ / ↩ that stays pressable after the decision is a second decision).
 * A copy the drain has not sent yet is never sent — a closed card arriving
 * after its own answer is noise (the approval copies' rule). A copy the drain
 * has CLAIMED (`sending`) carries no `tg` yet, so its edit is skipped here —
 * and the drain corrects it itself once sent (`correctAgentCopyInFlight`,
 * notifications/service.ts: the row is read again after its `tg` is written
 * and the copy edited to it). A press in the moment between is judged like
 * any late press, by the chat as it stands: a ✅ already true
 * writes nothing, a stranger button on a decided chat writes nothing, and a ↩
 * takes back only the flow's own bind — and hands the chat its stranger card
 * back. `lineFor` may return null to leave a card; `extraFor` adds to the
 * closed card's payload. EVERY reader's copy (stage 1b P3, `cardReaders`):
 * the account's own and the pair's — one decision closes them all, whoever
 * pressed.
 */
async function closeRuleCards(
  managerUserId: string,
  type: 'AgentStranger' | 'AgentCodeEcho',
  ruleId: string,
  lineFor: (clientId: string | undefined) => string | null,
  extraFor: (clientId: string | undefined) => Record<string, string> = () => ({}),
): Promise<void> {
  const readers = await cardReaders(managerUserId);
  const rows = await db
    .select({ id: notifications.id, payload: notifications.payload, userId: notifications.userId })
    .from(notifications)
    .where(
      and(
        inArray(notifications.userId, readers),
        eq(notifications.type, type),
        sql`${notifications.payload}->>'ruleId' = ${ruleId}`,
        sql`(${notifications.payload}->>'live') IS DISTINCT FROM 'false'`,
      ),
    );
  const closed: AgentCopy[] = [];
  for (const row of rows) {
    const payload = row.payload as Record<string, unknown>;
    const cid = typeof payload.clientId === 'string' ? payload.clientId : undefined;
    const line = lineFor(cid);
    if (line === null) continue;
    const patch = { ...extraFor(cid), live: false, text: `${typeof payload.text === 'string' ? payload.text : ''}\n\n${line}` };
    const [written] = await db
      .update(notifications)
      .set({
        payload: sql`${notifications.payload} || ${JSON.stringify(patch)}::jsonb`,
        status: sql`CASE WHEN ${notifications.status} = 'pending' THEN 'muted' ELSE ${notifications.status} END`,
        error: sql`CASE WHEN ${notifications.status} = 'pending' THEN 'answered before it was sent' ELSE ${notifications.error} END`,
      })
      // Still live: a card another decision closed since the read carries that decision's verdict.
      .where(and(eq(notifications.id, row.id), sql`(${notifications.payload}->>'live') IS DISTINCT FROM 'false'`))
      .returning({ payload: notifications.payload });
    if (!written) continue;
    // The payload as WRITTEN, never the one read above: the drain may merge
    // the copy's `tg` between the two — after its own re-read found the card
    // still open — and an edit built from the read would skip that copy, so
    // neither side would correct it (cards review). The UPDATE's own row is
    // the one both writes have landed on.
    closed.push({ id: row.id, type, payload: written.payload as Record<string, unknown>, userId: row.userId });
  }
  await editAgentCopies(closed).catch((err: unknown) => logger.warn({ err, ruleId }, '[agent] card copies not closed'));
}

/**
 * The stranger cards still asking about one chat, closed with `line` — for a
 * door outside the bot whose own act answered their question: chat-lead's
 * work-number binding (`phonelessLeadForChat`, the 2026-10-29 review — a card
 * a personal number posted stayed live after the switch to «Ish raqami», and
 * offered «🆕 Yangi lid» about a chat that already was one).
 */
export async function closeStrangerCards(managerUserId: string, ruleId: string, line: string): Promise<void> {
  await closeRuleCards(managerUserId, 'AgentStranger', ruleId, () => line);
}

/** A Telegram account of Telegram's own (`officialChat`) — no answer but «Shaxsiy». */
const OFFICIAL_CHAT_WORDS =
  "Bu Telegram'ning o'z xizmat akkaunti (kodlar, bildirishnomalar) — mijoz ham, lid ham emas. Faqat «🚫 Shaxsiy» bosish mumkin.";

/**
 * A chat ↩ leaves in question again gets a stranger card back when it has no
 * live one (review I1): the ✅ closed the first, the one-card-per-peer claim
 * is spent, and the listener stores nothing for a pending chat — without a
 * fresh card nothing in the bot could decide this chat again. It goes where
 * the first one went (stage 1b P3, `notifySeatCard`): the account, or its pair.
 */
async function reopenStrangerCard(ruleId: string): Promise<void> {
  const [rule] = await db.select().from(tgChatRules).where(eq(tgChatRules.id, ruleId));
  if (!rule || rule.decision !== 'pending') return;
  // One of Telegram's own accounts is no stranger to ask about (the sweep's
  // `officialPeerSql`): an old echo card's ↩ takes its bind back and posts nothing.
  const { officialChat } = await import('../crm/chat-rules');
  if (officialChat(rule.peerId)) return;
  const readers = await cardReaders(rule.managerUserId);
  const [live] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        inArray(notifications.userId, readers),
        eq(notifications.type, 'AgentStranger'),
        sql`${notifications.payload}->>'ruleId' = ${ruleId}`,
        sql`(${notifications.payload}->>'live') IS DISTINCT FROM 'false'`,
      ),
    )
    .limit(1);
  if (live) return;
  const { strangerCardText } = await import('./jobs');
  await notifySeatCard({
    managerUserId: rule.managerUserId,
    type: 'AgentStranger',
    text: `${strangerCardText(rule.peerTitle, rule.peerPhone)}\n\n↩ Oldingi bog'lash bekor qilindi — qaytadan tanlang.`,
    extra: { ruleId },
  });
}

/** What a press on a stranger card hears once the chat is no longer pending — whoever decided it. */
function decidedWords(rule: RuleRow): string {
  if (rule.decision === 'exclude') return "Bu chat allaqachon shaxsiy deb belgilangan — karta eskirgan.";
  if (rule.clientId) return "Bu chat allaqachon mijozga bog'langan — karta eskirgan.";
  return "Bu chat allaqachon lid sifatida ochilgan — karta eskirgan.";
}

/**
 * The stranger card's buttons (§17.11): a lead, a client by its code (echoed
 * first), or personal. The card is an answer to a chat still IN QUESTION,
 * and only to one: once the chat is decided — here, or on the web tray, whose
 * door closes no card of the bot's — a press on it is late (a live copy
 * nobody closed, a backlog press), and a late press is never a second
 * decision (review I1).
 *
 * In question = `pending`, or the listener's OWN binding (chat-lead
 * `isMachineBinding` — a work number's hidden-number lead, his «1 a»): that
 * binding is nobody's answer, so a press on its chat is the FIRST decision
 * and wins (the 2026-10-29 review — it was refused «allaqachon hal
 * qilingan», and the AI went on drafting for a chat he called private).
 * «🆕 Yangi lid» makes the binding his, «👤 Mijoz — kod» moves the chat onto
 * the client. «🚫 Shaxsiy» on ANY chat no person answered — the binding, or
 * a question beside which a work number kept the lines by the number — also
 * deletes what was stored of it on the listener's say-so, a lead's lines and
 * never a client's (`storedOnLeadsOnly`; `purgeExcludedChat`,
 * `excludeAndPurgeChat`'s rule). Telegram's own accounts (`officialChat`)
 * take no answer but «Shaxsiy», in words.
 */
async function strangerPress(
  staffId: string,
  op: 'n' | 'k' | 'x' | 'c' | 'b',
  ruleId: string,
  echoedTail: string | undefined,
): Promise<PressAnswer> {
  const rule = await ruleFor(ruleId);
  // Who answers for the chat (stage 1b P3, his 5 b): the account itself, or — on the AI seat — its rahbar and
  // o'rinbosar, and nobody else. Everything below is keyed on the ACCOUNT (`holderId`): the conversation, the pull, the
  // bind, every copy of the cards; `ctx` names who pressed.
  if (!rule || !(await maySpeakForSeat(staffId, rule.managerUserId))) return { toast: 'Topilmadi' };
  const holderId = rule.managerUserId;
  const ctx = { actorId: staffId };
  const { decideChat, officialChat, openLeadForChat, purgeExcludedChat } = await import('../crm/chat-rules');
  const { isMachineBinding, nobodyDecided, storedOnLeadsOnly } = await import('../crm/chat-lead');
  if (officialChat(rule.peerId) && (op === 'n' || op === 'k' || op === 'c')) {
    await closeRuleCards(holderId, 'AgentStranger', ruleId, () => '↪️ Telegram xizmati — mijoz emas.');
    await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, () => '↪️ Telegram xizmati — mijoz emas.');
    return { toast: '⚠️ Telegram xizmati', reply: OFFICIAL_CHAT_WORDS };
  }
  const machine = isMachineBinding(rule);
  if (op === 'n' || op === 'k' || op === 'x') {
    if (rule.decision !== 'pending' && !machine) {
      await closeRuleCards(holderId, 'AgentStranger', ruleId, () => '↪️ Bu chat boshqa joyda hal qilingan.');
      // The same answer again (a redelivered press) is not a refusal — it is done.
      if (op === 'n' && rule.decision === 'include' && rule.leadId && !rule.clientId) return { toast: '🆕 Lid allaqachon ochilgan' };
      if (op === 'x' && rule.decision === 'exclude') return { toast: '🚫 Allaqachon shaxsiy' };
      return { toast: '⚠️ Allaqachon hal qilingan', reply: decidedWords(rule) };
    }
  }
  if (op === 'x') {
    // What is stored of a chat no person had answered was kept on the
    // listener's say-so — its own binding, or a work number's lead by the
    // number while this card's question still stood (the second 2026-10-29
    // review: «saqlanmaydi» answered and the lines stayed) — and «Shaxsiy»
    // takes that past too, as the conversation's own «qo'shma» does. Never
    // a client's line (`storedOnLeadsOnly`), and never past a person's answer
    // (a ↩ is one). Asked BEFORE the press writes its own.
    const purgeable = nobodyDecided(rule) && (await storedOnLeadsOnly(holderId, rule.peerId));
    await decideChat({ id: ruleId, decision: 'exclude' }, ctx);
    const purged = purgeable ? await purgeExcludedChat(ruleId, ctx) : null;
    await db
      .update(agentConversations)
      .set({ identityClientId: null, identityStrength: null, updatedAt: new Date() })
      .where(and(eq(agentConversations.managerUserId, holderId), eq(agentConversations.peerId, rule.peerId)));
    await closeRuleCards(holderId, 'AgentStranger', ruleId, () => '🚫 Shaxsiy deb belgilandi.');
    await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, () => '🚫 Chat shaxsiy deb belgilandi.');
    return {
      toast: '🚫 Shaxsiy — saqlanmaydi',
      ...(purged && purged.messages > 0 ? { reply: `🗑 Lidga saqlangan ${purged.messages} ta xabar o‘chirildi.` } : {}),
    };
  }
  if (op === 'n') {
    try {
      // The «📵» card's lead goes by name (his Q18 ⭐) — the one door that may.
      await openLeadForChat(ruleId, ctx, { phoneless: 'agent_stranger' });
    } catch (err) {
      return { toast: '⚠️', reply: `Lid ochilmadi: ${(err as { code?: string }).code ?? (err instanceof Error ? err.message : '')}` };
    }
    await queuePull(holderId, rule.peerId, staffId);
    await closeRuleCards(holderId, 'AgentStranger', ruleId, () => '🆕 Lid ochildi.');
    await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, () => '🆕 Chat lid sifatida ochildi.');
    return { toast: '🆕 Lid ochildi' };
  }
  if (op === 'k') {
    return { toast: '👤', reply: 'Mijoz kodini yozing (masalan GS777).', arm: { kind: 'agent_code', payload: { ruleId } } };
  }
  const conv = await convIdentity(holderId, rule.peerId);
  if (op === 'b') {
    // An OLDER card's ↩ speaks for the code IT showed: the newer echo stands.
    if (echoedTail && conv?.clientId && tailOf(conv.clientId) !== echoedTail) {
      await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, (cid) => (tailOf(cid) === echoedTail ? '↪️ Eskirgan — keyin boshqa kod yozilgan.' : null));
      return { toast: 'Bu karta eskirgan' };
    }
    // ↩ takes back what the echo flow wrote — the rule as well as the
    // conversation (I1 A): clearing the conversation alone left the rule
    // naming the client the owner had just said this chat is NOT…
    const withdrawn = await withdrawTypedBind(holderId, rule, conv, staffId);
    // …and nothing it did not write: a chat decided since (here, on the web
    // tray, even «Bu mijoz» for this very client) is that decision's. The
    // listener's own binding decided nothing.
    if (!withdrawn && rule.decision !== 'pending' && !machine) {
      await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, () => '↪️ Eskirgan — chat boshqa joyda hal qilingan.');
      return { toast: 'Chat boshqa joyda hal qilingan', reply: decidedWords(rule) };
    }
    await db
      .update(agentConversations)
      .set({ identityClientId: null, identityStrength: null, updatedAt: new Date() })
      .where(and(eq(agentConversations.managerUserId, holderId), eq(agentConversations.peerId, rule.peerId)));
    await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, () => "↩ Bekor qilindi — chat bu mijozga bog'lanmadi.");
    await reopenStrangerCard(ruleId);
    return { toast: '↩ Bekor qilindi' };
  }
  // 'c' — the echo was right: the chat is this client's, by a code HE typed.
  if (!conv?.clientId) return { toast: 'Kod topilmadi — qaytadan yozing' };
  // The card confirms the code IT showed (leak-4): a newer typed code needs its own card.
  if (!echoedTail || tailOf(conv.clientId) !== echoedTail) return { toast: 'Kod o‘zgargan — oxirgi kartani tasdiqlang' };
  const confirmed = conv.clientId;
  if (rule.decision === 'include' && rule.clientId === confirmed) {
    // Already this client's (a redelivered ✅, or the web tray said the same):
    // nothing is written twice, and the bind stays whoever made it.
    await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, (cid) => (cid === confirmed ? '✅ Chat shu mijozga bog‘langan.' : '↪️ Eskirgan — boshqa kod tasdiqlandi.'));
    await closeRuleCards(holderId, 'AgentStranger', ruleId, () => '👤 Mijozga bog‘langan.');
    return { toast: '✅ Allaqachon bog‘langan' };
  }
  // …and only a chat still in question: a decision made since the echo — on
  // the web tray, before or after the code was typed — is newer than this
  // card (a backlog ✅ never undoes it). The pending rule's own clock is
  // asked too: the web tray may have put the chat back in question after the
  // echo, and its last word is «ask again», not «this client». The
  // listener's own binding is no decision: its clock is the machine's, and
  // the code he typed wins over it.
  if (
    (rule.decision !== 'pending' && !machine) ||
    (rule.decision === 'pending' && rule.decidedAt && rule.decidedAt.getTime() > conv.updatedAt.getTime())
  ) {
    await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, () => '↪️ Eskirgan — chat boshqa joyda hal qilingan.');
    return { toast: 'Chat boshqa joyda hal qilingan', reply: "Bu chat kod yozilgandan keyin boshqa joyda (Qaysi chatlar) hal qilingan — karta eskirgan." };
  }
  await decideChat({ id: ruleId, decision: 'include', clientId: confirmed }, ctx);
  // The decision as it was WRITTEN — stamped on the card it confirms, so a ↩
  // later can tell this bind from one somebody made over it (typedBindStands).
  const [bound] = await db.select({ decidedAt: tgChatRules.decidedAt }).from(tgChatRules).where(eq(tgChatRules.id, ruleId));
  await db
    .update(agentConversations)
    .set({ identityStrength: 'typed_code', updatedAt: new Date() })
    .where(and(eq(agentConversations.managerUserId, holderId), eq(agentConversations.peerId, rule.peerId)));
  await queuePull(holderId, rule.peerId, staffId);
  await closeRuleCards(
    holderId,
    'AgentCodeEcho',
    ruleId,
    (cid) => (cid === confirmed ? '✅ Tasdiqlandi — chat shu mijozga bog‘landi.' : '↪️ Eskirgan — boshqa kod tasdiqlandi.'),
    (cid): Record<string, string> => (cid === confirmed && bound?.decidedAt ? { boundAt: bound.decidedAt.toISOString() } : {}),
  );
  await closeRuleCards(holderId, 'AgentStranger', ruleId, () => '👤 Mijozga bog‘landi.');
  return { toast: '✅ Bog‘landi' };
}

/** What the echo card says about cargo and money in this chat — the same proof the agent's tools will ask. */
function proofLine(proof: Awaited<ReturnType<typeof chatProof>>, chatPhone: string | null): string {
  if (proof === 'phone') return '✔ Chat raqami kartada — AI bu chatda yuk va qarzni ayta oladi.';
  if (proof === 'cabinet') return "✔ Mijoz botdagi kabinetini o'z raqami bilan ulagan — AI yuk va qarzni ayta oladi.";
  // A hidden number can never be on a card: closed by construction (his Q19 ⭐).
  if (!chatPhone) return "📵 Chat raqami yashirin — AI bu chatda yuk va qarzni AYTMAYDI (mijoz botdagi kabinetini o'z raqami bilan ulamaguncha).";
  return "⚠️ Chat raqami kartada yo'q — AI bu chatda yuk va qarzni AYTMAYDI (raqam kartaga qo'shilmaguncha).";
}

/** The typed code, echoed before anything is written (leak-4, winLead's idiom). */
async function codeEcho(staffId: string, ruleId: string, text: string): Promise<string> {
  const code = text.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,10}$/u.test(code)) return 'Kod bitta so‘z bo‘lishi kerak, masalan GS777.';
  const rule = await ruleFor(ruleId);
  // The pair's door, as the stranger card's own (`strangerPress`): keyed on the account, `staffId` is who typed.
  if (!rule || !(await maySpeakForSeat(staffId, rule.managerUserId))) return 'Topilmadi.';
  const holderId = rule.managerUserId;
  const conv = await convIdentity(holderId, rule.peerId);
  // A code is asked about a chat still in question — the listener's own
  // binding included (`strangerPress`) — or one the flow itself bound (a
  // second code typed after a ✅, I1 B). A chat the web tray decided while
  // the wait was armed is that decision's (review I1): no echo, no card whose
  // ✅ could undo it.
  const ownBind = await typedBindStands(holderId, rule, conv);
  const { isMachineBinding } = await import('../crm/chat-lead');
  if (rule.decision !== 'pending' && !ownBind && !isMachineBinding(rule)) return decidedWords(rule);
  const [client] = await db
    .select({ id: clients.id, code: clients.clientCode, name: clients.name, phones: clients.phones, salesManagerId: clients.salesManagerId })
    .from(clients)
    .where(eq(clients.clientCode, code));
  if (!client) return `${code} — bunday kod yo'q.`;
  // A second code withdraws what the first one bound (I1 B) — the chat is in
  // question again until THIS echo is confirmed — and every older echo card
  // loses its buttons.
  if (ownBind) await withdrawTypedBind(holderId, rule, conv, staffId);
  await closeRuleCards(holderId, 'AgentCodeEcho', ruleId, () => '↪️ Eskirgan — yangi kod yozildi.');
  await db
    .insert(agentConversations)
    .values({ managerUserId: holderId, peerId: rule.peerId, identityClientId: client.id })
    .onConflictDoUpdate({
      target: [agentConversations.managerUserId, agentConversations.peerId],
      set: { identityClientId: client.id, identityStrength: null, updatedAt: new Date() },
    });
  const siblings = await phoneSiblingClients(client.id);
  const proof = await chatProof(holderId, rule.peerId, siblings.map((s) => s.id), rule.peerPhone);
  const phones = Array.isArray(client.phones) ? (client.phones as string[]).join(', ') : '';
  // The client's own numbers only to whoever may read them on his card (review LEAK-3, card-door): on the AI's number
  // the pair types codes of clients that are not theirs, and the proof line below already says whether they match.
  const phonesFor = async (readerId: string): Promise<string> => {
    if (readerId.toLowerCase() === holderId.toLowerCase()) return phones || '—';
    const { permissions } = await actorGrants(readerId);
    const his = client.salesManagerId?.toLowerCase() === readerId.toLowerCase() && (permissions.has('clients.view_own') || permissions.has('crm.leads'));
    return seesAllClients({ permissions }) || his ? phones || '—' : 'yashirin (mijoz sizniki emas)';
  };
  // The pair's card (stage 1b P3) — and the person who typed the code, wherever the routing would not reach him: the
  // ✅ that confirms it is his next press.
  await notifySeatCard({
    managerUserId: holderId,
    type: 'AgentCodeEcho',
    text: async (_sight, reader) =>
      `👤 Shu mijozmi?\n${client.code} · ${client.name}\nKartadagi raqamlar: ${await phonesFor(reader.id)}\nChat raqami: ${rule.peerPhone ?? 'yashirin'}\n\n${proofLine(proof, rule.peerPhone)}`,
    extra: { ruleId, clientId: client.id },
    alsoTo: staffId,
  });
  return '👆 Tekshiring va tasdiqlang.';
}

/**
 * One stranger's chat pulled into the CRM by the listener (tg_peer_pulls, one
 * open per chat — a second ask while one is open is the same ask). The web
 * tray's answer asks through here too (chat-rules `pullForAgent`).
 */
export async function queuePull(managerUserId: string, peerId: bigint, requestedBy: string = managerUserId): Promise<void> {
  await db
    .insert(tgPeerPulls)
    .values({ managerUserId, peerId, requestedBy })
    .onConflictDoNothing()
    .catch((err: unknown) => logger.warn({ err }, '[agent] pull not queued'));
}

/**
 * «/agent», «/agent on», «/agent off» — the bot's kill switch (spec §1, his 16 ⭐) — and «/agent auto
 * on|off», «o'zi yuborish»'s own switch (§18.3). The status answer carries the layer's line.
 */
export async function agentCommand(staffId: string, arg: string): Promise<string> {
  const actor = await deciderFor(staffId);
  const config = await readAgentConfig();
  if (!config) return "AI sotuvchi hali o'rnatilmagan (baza yangilanmagan).";
  const want = arg.trim().toLowerCase();
  const [head, sub = ''] = want.split(/\s+/u);
  if (head === 'auto') return autoCommand(actor, staffId, sub, config.ownerUserId);
  if (want === 'off' || want === 'on') {
    try {
      const r = await setAgentMode(actor, want === 'on' ? 'shadow' : 'off', { actorId: staffId });
      if (want === 'off' && (r.expiredDraftIds.length > 0 || r.cancelledOutboxIds.length > 0)) {
        const { refreshAgentCard } = await import('./card-io');
        for (const id of r.expiredDraftIds) await refreshAgentCard(id).catch(() => {});
        // …and what the switch took off the queue, as the page's own «O‘chirish» does (web-actions `agentModeAction`): a
        // reply's card would go on saying «yuborilmoqda», and a question's would go on promising the customer a
        // sentence nobody will send (review SEND 11, ENG 6).
        const { refreshCardForOutbox } = await import('./drafts');
        for (const id of r.cancelledOutboxIds) await refreshCardForOutbox(id).catch(() => {});
      }
      return want === 'on'
        ? '🤖 AI sotuvchi yoqildi — har bir javobni o‘zingiz tasdiqlaysiz.'
        : `⏹ AI sotuvchi o'chirildi. Navbatdan olindi: ${r.cancelledOutboxIds.length}, qoralamalar: ${r.expiredDraftIds.length}.`;
    } catch (err) {
      if (err instanceof AgentConfigError) {
        const words: Record<string, string> = {
          forbidden: "Bu buyruq faqat AI egasi yoki super admin uchun.",
          not_account_holder: "Yoqishni faqat Telegram akkaunti AI'ga ulangan odam qiladi.",
          no_owner: "Avval «Suhbatlar → AI sotuvchi» sahifasida akkaunt tanlang.",
          session_not_confirmed: "Avval sahifada «Eski serverda Telegram sessiyasi yo'q qilindi» ni tasdiqlang.",
          owner_not_connected: "AI egasining Telegram akkaunti ulanmagan.",
          not_ready: 'Baza yangilanmagan.',
        };
        return words[err.code] ?? err.code;
      }
      throw err;
    }
  }
  const running = agentRunning(config);
  // «Yoqilgan» is not «ishlayapti» when the owner's Telegram is signed out: the listener runs only on connected
  // accounts, so nothing is drafted (2026-11-14, his server — two weeks of silence under «ishlayapti»).
  const signedOut = running && !(await agentOwnerConnected(config.ownerUserId));
  const status = signedOut
    ? '⚠ AI sotuvchi yoqilgan, lekin uning Telegram akkaunti uzilgan — xabarlarga javob yozilmaydi. ' +
      '«Suhbatlar → AI sotuvchi» sahifasida AI ni o‘chiring, «Kimning akkaunti»da ulangan akkauntni tanlang, ' +
      'keyin shu akkauntdan /agent on.'
    : running
      ? '🤖 AI sotuvchi ishlayapti (soya rejimi). O‘chirish: /agent off'
      : "⏹ AI sotuvchi o'chiq. Yoqish: /agent on";
  // One migration behind there is no layer and no line — the answer is today's.
  const auto = await autoStatusLine(config.ownerUserId);
  return auto ? `${status}\n${auto}` : status;
}

/**
 * «🤖 O‘zi yuborish: yoqilgan (bugun N/30)» or «… o‘chiq» with why it was last
 * switched off — null when 0145 has not landed. The day's count is the
 * account's the agent speaks from, the one the per-day cap counts.
 *
 * The number is asked too (fix pass B, C9): armed on an account not marked
 * «Ish raqami», the gate refuses every reply — «yoqilgan» alone would promise
 * what cannot happen; and off on such an account, «Yoqish: /agent auto on»
 * names what to do first.
 */
export async function autoStatusLine(ownerUserId: string | null, now: Date = new Date()): Promise<string | null> {
  const auto = await readAutoConfig();
  if (!auto) return null;
  const work = ownerUserId ? await workAccountOf(ownerUserId) : false;
  if (auto.armed) {
    const today = ownerUserId ? await autoPressedToday(ownerUserId, now) : 0;
    const warn = work ? '' : ` — ⚠ ${AUTO_NOT_WORK_WORDS}`;
    return `🤖 O‘zi yuborish: yoqilgan (bugun ${autoTodayWords(today, auto.perDay)})${warn}. O‘chirish: /agent auto off`;
  }
  const why = auto.disarmReason ? ` — oxirgi marta: ${autoDisarmWords(auto.disarmReason)}` : '';
  const on = ownerUserId && !work ? 'Yoqish uchun avval «Telegram ulash» sahifasida raqamni «Ish raqami» deb belgilang' : 'Yoqish: /agent auto on';
  return `🤖 O‘zi yuborish: o‘chiq${why}. ${on}`;
}

/** Armed on a number that is not «Ish raqami»: nothing goes by itself (fix pass B, C9). */
export const AUTO_NOT_WORK_WORDS = 'raqam «Ish raqami» emas, hech qaysi javob o‘zi ketmaydi';

/** «/agent auto on|off» — `setAutoArmed` decides who may (arm: the holder; disarm: he or a super_admin). */
async function autoCommand(
  actor: { id: string; roles: readonly string[] },
  staffId: string,
  sub: string,
  ownerUserId: string | null,
): Promise<string> {
  if (sub !== 'on' && sub !== 'off') {
    return (await autoStatusLine(ownerUserId)) ?? AUTO_CONFIG_WORDS.not_ready;
  }
  try {
    const c: AutoConfig = await setAutoArmed(actor, sub === 'on', { actorId: staffId });
    return sub === 'on'
      ? autoArmedWords(c, { talkHoldSec: await readAgentTalkHoldSec(), nightPrices: await readAgentNightPrices() })
      : '⏹ O‘zi yuborish o‘chirildi — har bir javobni o‘zingiz ✅ bilan yuborasiz.';
  } catch (err) {
    if (err instanceof AutoConfigError) return AUTO_CONFIG_WORDS[err.code];
    throw err;
  }
}

/** «N/30», or «N, chegara yo‘q» when the layer counts no day (0148, his «7 chegara qoyma»). */
export function autoTodayWords(today: number, perDay: number | null): string {
  return perDay === null ? `${today}, chegara yo‘q` : `${today}/${perDay}`;
}

/** «2 daqiqa» / «90 soniya» — a hold as he reads it (the page's `holdWords`). */
function holdWords(sec: number): string {
  return sec % 60 === 0 ? `${sec / 60} daqiqa` : `${sec} soniya`;
}

/** What the night lets go by itself, by his setting — the page's own three sentences (`agentAi.autoNight.*`). */
const NIGHT_PRICE_WORDS: Record<AgentNightPrices, string> = {
  none: 'hech qaysi narx o‘zi ketmaydi — ertalab',
  table: 'jadval narxi ketadi, VED narxi ertalab',
  all: 'jadval va VED narxi ketadi',
};

/**
 * The night as it concerns the price boxes he TICKED (the gate's `nightBars`): his setting's own sentence when both
 * are ticked, one price's half when only one is — never «VED narxi ertalab» about a price that never goes by itself.
 * Null when neither is ticked: no price goes, day or night.
 */
function nightPriceWords(price: boolean, vedPrice: boolean, night: AgentNightPrices): string | null {
  if (price && vedPrice) return NIGHT_PRICE_WORDS[night];
  if (price) return night === 'none' ? 'jadval narxi o‘zi ketmaydi — ertalab' : 'jadval narxi ham ketadi';
  if (vedPrice) return night === 'all' ? 'VED narxi ham ketadi' : 'VED narxi o‘zi ketmaydi — ertalab';
  return null;
}

/**
 * A photo, a file or a voice note (the page's `agentAi.autoHint` says the same, the merged-tree seam review's finding
 * 3): the model's reply to a burst that carried one stays his (the gate's `media` — it cannot open what it answers),
 * while the code's own «write it as text» line to it goes by itself (`systemAck` is never asked `media`). Both halves
 * name the voice note (the check of the F1-F3 fixes, R3): the gate's `burstMedia` counts every kept file of the burst,
 * a voice note beside his text included, and words naming only a photo or a file promised that reply would go. Two replies
 * are not asked it as a burst's file either, and the words name them only when they may go at all (the independent
 * check of the seam fixes, F2): a calculation sent to the VED (the burst's invoice IS the job's material and goes with
 * it) and the VED's price (asked over the files newer than the job's landing — the request's own went with the job).
 */
export function autoMediaWords(t: AutoTicks): string {
  const except =
    t.calc && t.ved ? 'hisoblatishga yuborish va VED narxi' : t.calc ? 'hisoblatishga yuborish' : t.ved ? 'VED narxi' : null;
  const exception = except ? ` (${except} bundan mustasno — so‘rov bilan VEDga ketgan fayl ${t.calc && t.ved ? 'ularni' : 'uni'} to‘xtatmaydi)` : '';
  return `rasm, ovoz yoki fayl kelgan xabarga AI yozgan javob sizga qoladi${exception}, rasm, ovoz yoki faylga «yozib yuboring» degan tayyor matn esa o‘zi ketadi`;
}

/**
 * What waits on its card, by the boxes he ticked — keyed by the page's own `{waits}` select (`autoWaitsOf`, the one
 * words source), so the two name the same replies: each ticked box, a price by WHICH price («yo‘lkira va avia narxi»,
 * «VED narxi», «narx» for both).
 */
const WAITS_WORDS: Record<AutoWaits, string> = {
  none: '',
  table: 'yo‘lkira va avia narxi',
  ved: 'VED narxi',
  prices: 'narx',
  calc: 'hisoblatish',
  table_calc: 'yo‘lkira va avia narxi hamda hisoblatish',
  ved_calc: 'VED narxi va hisoblatish',
  all: 'narx va hisoblatish',
};

/**
 * What always stays his, by the same key (SPEC-P2-v2 §4.4): a complaint, and each price whose box he did NOT tick — the
 * truck/avia estimate and the VED's answer with his markup are two boxes; «narx» is said to stay only while neither is.
 */
const STAYS_WORDS: Record<AutoWaits, string> = {
  none: 'narx va shikoyat',
  calc: 'narx va shikoyat',
  table: 'VED narxi va shikoyat',
  table_calc: 'VED narxi va shikoyat',
  ved: 'yo‘lkira va avia narxi va shikoyat',
  ved_calc: 'yo‘lkira va avia narxi va shikoyat',
  prices: 'shikoyat',
  all: 'shikoyat',
};

/**
 * What arming promises — the page's own sentence (`agentAi.autoArmConfirm`, `autoNumbers`), so the bot and the page
 * never tell him two things (stage 1a, J22): ordinary talk goes by itself at once — or after the hold he set — day and
 * night, and the AI never writes first; a ticked price or calculation waits on its card with ⏸, at night as his setting
 * says; a complaint and every unticked price stay his; a reply to a photo or a file stays his while the tayyor matn to
 * it goes. What may go and what stays is built from the STORED kinds, through the one key the page selects on
 * (`autoWaitsOf`) — never a promise the next reply breaks.
 */
export function autoArmedWords(
  c: Pick<AutoConfig, 'holdSec' | 'perDay' | 'categories'>,
  talk: { talkHoldSec: number; nightPrices: AgentNightPrices },
): string {
  const day = c.perDay === null ? 'Kunlik chegara yo‘q' : `Kuniga ko‘pi bilan ${c.perDay} ta`;
  const key = autoWaitsOf(c.categories);
  const ticks = autoTicksOfWaits(key);
  const goes = [
    ...(ticks.table ? ['taxminiy yo‘lkira va avia narxi qoidalar ruxsat bersa o‘zi ketadi'] : []),
    // Whatever the markup — an empty one quotes the VED's own figure (his §00 A1, fix pass 4).
    ...(ticks.ved ? ['VED javobidagi narx (sozlamadagi ustama bilan, bo‘sh bo‘lsa ustamasiz) qoidalar ruxsat bersa o‘zi ketadi'] : []),
    ...(ticks.calc ? ['hisoblatish so‘rovi qoidalar ruxsat bersa VEDga o‘zi ketadi (kechasi — ertalab)'] : []),
  ];
  const kept = [`${STAYS_WORDS[key]} har doim sizga qoladi`, autoMediaWords(ticks), ...goes].join('; ');
  // A talk hold above 0 waits on its card like a price does: ⏸ is said with it, or a text with no price box ticked
  // would never name the button that stops a reply.
  const talkGoes = talk.talkHoldSec === 0 ? 'darhol o‘zi ketadi' : `${holdWords(talk.talkHoldSec)} kutib o‘zi ketadi (⏸ bilan to‘xtatasiz)`;
  // The price hold is said only for what may go by itself under it — a ticked price box, a ticked calculation (the
  // gate's `holdSecFor`: every class but talk waits the price hold) — and the night only for the ticked prices: with
  // nothing ticked, «narx … o‘zi ketadi» beside «narx … har doim sizga qoladi» told him two opposite things (review D3).
  const waits = WAITS_WORDS[key];
  const night = nightPriceWords(ticks.table, ticks.ved, talk.nightPrices);
  const held = waits
    ? `${waits.charAt(0).toUpperCase()}${waits.slice(1)} kartada ${holdWords(c.holdSec)} kutadi, keyin o‘zi ketadi — to‘xtatish uchun ⏸ bosing${night ? `; kechasi ${night}` : ''}. `
    : '';
  return (
    `🤖 O‘zi yuborish yoqildi: oddiy javob ${talkGoes} — kechasi ham (AI hech qachon birinchi yozmaydi). ` +
    held +
    `${day}; ${kept}.`
  );
}

/**
 * Another agent press while a ✍️ waits on a DIFFERENT question (spec SPEC-P1-v2 §2.2, one agent wait at a time): that
 * question goes back to him, its card saying so, the lines that stood down for it asked again (decide
 * `releaseAnswering`). A draft he may speak on only (the pair, stage 1b P3) — the wait was armed in his chat, but the id
 * is still checked.
 */
export async function releaseAnswer(staffId: string, draftId: string): Promise<void> {
  const [d] = await db.select({ managerUserId: agentDrafts.managerUserId }).from(agentDrafts).where(eq(agentDrafts.id, draftId));
  if (!d || !(await maySpeakForSeat(staffId, d.managerUserId))) return;
  await releaseAnswering(draftId, { note: '✍️ Javob yozish to‘xtatildi — savol yana javob kutmoqda.', redraft: true, by: staffId });
}

/**
 * A second ✏️ elsewhere: the first draft is no longer being edited — never silently re-targeted (leak-6). A draft he
 * may speak on only (the pair, stage 1b P3); the UPDATE is keyed on the account the door was asked about, and on the
 * hand (hand.ts): his half hour ran out and a colleague has it open since — that ✏️ or ✍️ is not his to close.
 */
export async function releaseEdit(staffId: string, draftId: string): Promise<void> {
  const [d] = await db.select({ managerUserId: agentDrafts.managerUserId }).from(agentDrafts).where(eq(agentDrafts.id, draftId));
  if (!d || !(await maySpeakForSeat(staffId, d.managerUserId))) return;
  // Its sentence is read by both of them (review OWN-1): what became of the card, not who moved on.
  await releaseEditing(draftId, { why: 'closed', by: staffId });
}
