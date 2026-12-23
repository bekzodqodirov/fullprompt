import { refusalWordOf } from './auto-gate';
import type { AutoCardState } from './auto-send';
import { POLICY_WORDS, type CardAutoPayload } from './card';
import type { AutoDisarmReason } from './config';
import type { DecideRefusal } from './decide';
import { forcedKindOf, type ForcedOffReason } from './forced-off';
import type { PolicyCode } from './policy';

/**
 * «O'zi yuborish» on the card he reads (docs/AI-SOTUVCHI.md §18.3) — PURE: the
 * line the card's status carries for the draft's auto state, in his words.
 * The renderer (card-io `renderDraftCardFull`) is the one caller, so the bot's
 * card and the page's card say the same sentence; the keyboard reads the
 * payload `cardExtra` writes from the same state (card.ts).
 *
 * Only what HE must know is said. A row his own press stopped, or that the
 * draft's own fate retired («gone»), says nothing: the draft's status line
 * already tells what happened to it.
 */

/** The time of day in Tashkent, «14:32». */
function clock(d: Date): string {
  const t = new Date(d.getTime() + 5 * 3_600_000);
  return `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}

/**
 * Why the MACHINE's ✅ was refused, as a short phrase for «⏱ O‘zi ketmadi: …»
 * — a Record over `decideDraft`'s refusals, so a new one is a compile error
 * here until somebody words it. A person's toast words (bot-door
 * `DECIDE_WORDS`) are sentences telling him what to press; this is the reason
 * a machine stood down.
 */
export const AUTO_PRESS_WORDS: Record<DecideRefusal, string> = {
  not_found: 'qoralama topilmadi',
  not_account_holder: 'qoralama boshqa akkauntniki',
  agent_off: 'AI sotuvchi o‘chirilgan',
  not_live: 'qoralama endi faol emas',
  editing: 'qoralama tahrirlanmoqda',
  stale_card: 'karta o‘zgargan',
  policy_block: 'qoida buzilgan',
  listener_behind: 'Telegram ko‘prigi (tinglovchi) yangilanmagan',
  sending_disabled: 'CRM’dan Telegramga yuborish o‘chirilgan',
  superseded: 'mijoz yana yozdi',
  taken_over: 'suhbat 🙋 bilan odamga o‘tgan',
  budget_spent: 'bugungi AI yuborish chegarasi tugagan',
  budget_spent_then: 'javob ketadigan kunning AI yuborish chegarasida joy yo‘q',
  calc_not_queued: 'hisoblatish navbatga tushmadi',
  calc_in_flight: 'hisoblatish navbatga qo‘yilmoqda',
  identity_changed: 'chat boshqa mijozga o‘tdi',
  window_closed: 'mijoz topuvchi agentning lidi — ish vaqti emas',
  too_old_by_then: 'javob ertalab ketardi, unga qadar mijozning xabari juda eskiradi',
  auto_warning: 'kartada ogohlantirish bor',
  // The press lost inside its own approval (fix pass A, C2/C5): a stop or a disarm landed first.
  auto_stopped: 'to‘xtatildi',
  auto_disarmed: 'o‘zi yuborish o‘chirilgan yoki raqam «Ish raqami» emas',
  // A person's words about a reply the machine already approved — the machine never meets them.
  auto_pressed: 'AI javobni allaqachon tasdiqlagan',
  auto_sending: 'javob yuborilmoqda',
  auto_sent: 'javob yuborilgan',
  estimate_moved: 'narx jadvali o‘zgargan — narx qayta tekshirilmagan',
  offer_gone: 'VED qayta hisoblayapti — narx endi amal qilmaydi',
  calc_price_moved: 'VED javobi yoki ustama o‘zgardi — narx endi amal qilmaydi',
  calc_owner_priced: 'bu ishga narx 💵 bilan berilgan — o‘sha narx ustun',
  calc_person_offer: 'kartada sotuvchining yangiroq narxi turibdi — o‘sha narx ustun',
  // A person's ✏️ only (law 4, stage 1b P3) — the machine's press never asks it.
  price_hidden: 'narx bosgan odamga ko‘rinmaydi',
  // …and so does a colleague's open card (hand.ts): the machine presses a `pending` draft alone.
  held_by_other: 'karta hamkasbda ochiq',
  // …and a text placed over a colleague's words: only a person's ✏️ or swipe-reply meets it.
  colleague_words: 'kartada hamkasb yozgan matn turibdi',
  // The machine's press meets it and waits (auto-send `pressOne`): no refused row carries it, and no card says it.
  being_read: 'mijoz hozirgina yozdi — AI o‘qiyapti',
  empty: 'javob bo‘sh',
};

/**
 * The card of a reply made of his ✍️ answer, when the customer wrote on between the question and the answer: the gate
 * holds it (auto-gate `answer_stale` — his answer may be about what was asked before), and the card of a refused PLAN
 * draws no reason at all, so he had answered and nobody told him that one more press was wanted (third check, R4).
 */
export const ANSWER_STALE_NOTE = 'Mijoz bu orada yana yozdi — ✅ bosing.';

/**
 * A gate code a stored row may carry — today's, one stage 1a retired (its row was written before the deploy), or one a
 * later package of the stage gave a rule (auto-gate `refusalWordOf`): each has its words.
 */
const isGateCode = (code: string): boolean => refusalWordOf(code) !== null;
const isDecideRefusal = (code: string): code is DecideRefusal => Object.hasOwn(AUTO_PRESS_WORDS, code);

/**
 * A refused press's reason, in words. The row says it two ways (auto-send
 * `pressOne`): a gate refusal is its codes (`reasons`, and joined by commas in
 * `outcome`); `decideDraft`'s refusal is `code` or `code:detail` — a warning's
 * detail is the policy's own codes, named in the policy's own words. A code
 * nothing here knows is said plainly, never printed.
 */
export function autoRefusalWords(state: Pick<AutoCardState, 'outcome' | 'reasons'>): string {
  const gate = state.reasons.filter(isGateCode);
  if (gate.length > 0) return gate.map((r) => refusalWordOf(r)!).join('; ');
  const outcome = state.outcome ?? '';
  const at = outcome.indexOf(':');
  const code = at < 0 ? outcome : outcome.slice(0, at);
  const detail = at < 0 ? '' : outcome.slice(at + 1);
  if (code.split(',').every(isGateCode) && code !== '') return code.split(',').map((r) => refusalWordOf(r)!).join('; ');
  if (!isDecideRefusal(code)) return 'sababi noma’lum';
  const words = AUTO_PRESS_WORDS[code];
  if (code === 'auto_warning' && detail) {
    const named = detail
      .split(',')
      .map((w) => (POLICY_WORDS as Record<string, string>)[w.trim() as PolicyCode])
      .filter((w): w is string => typeof w === 'string');
    return named.length > 0 ? `${words}: ${named.join('; ')}` : words;
  }
  return words;
}

/** The ⏸ line — said where his press stopped the machine's. */
export const AUTO_PAUSED_LINE = '⏸ To‘xtatildi — o‘zingiz qaror qilasiz.';
/** The layer was switched off while this reply waited: it is his card again. */
export const AUTO_DISARMED_LINE = '⏸ O‘zi yuborish o‘chirildi — bu javobni o‘zingiz qaror qilasiz.';
/** The prefix of an approved card the machine pressed — once its reply really went (Telegram took it). */
export const AUTO_SENT_PREFIX = '🤖 O‘zi yuborildi (AI).';
/**
 * …while the reply it approved is still on its way, or Telegram never said whether it arrived (fix pass B, C6):
 * «yuborildi» is said of a reply that went and of no other — never above «· yuborilmoqda…», never above
 * «❓ Yuborildimi — noma’lum», never before «✖ Yuborilmadi».
 */
export const AUTO_APPROVED_PREFIX = '🤖 AI o‘zi tasdiqladi.';
/**
 * …and of one whose reply never left (fix pass A, C3/C5): he took it back with ❌, 🙋 took the chat, a disarm took
 * back what the machine had not yet sent, Telegram refused it. «O‘zi yuborildi» above «✖ Yuborilmadi» said two
 * opposite things.
 */
export const AUTO_TAKEN_BACK_PREFIX = '🤖 AI o‘zi tasdiqlagan edi.';
/**
 * The press waits for the card (fix pass A, C4): the hold runs from the moment his Telegram showed THIS card, and
 * it has not yet — the staff bot's queue paused, an edit that did not land. No clock: none would be true.
 */
export const AUTO_UNSEEN_LINE =
  '⏱ Karta Telegramingizga hali yetib bormadi — u yetib borgach, kutish vaqtidan keyin javob o‘zi ketadi. To‘xtatish uchun ⏸ bosing.';
/**
 * …and as the PAGE says it (review of the fixes, F14): it names nobody's Telegram, because its reader may be the
 * deputy the card has not climbed to, or a super_admin outside the pair, to whom no card is coming at all.
 */
export const AUTO_UNSEEN_PAGE_LINE = '⏱ Karta Telegramga hali yetib bormadi — u yetib borgach, kutish vaqtidan keyin javob o‘zi ketadi.';
/** His 👎 on it — the chat leaves the layer for 30 days (auto-send `autoFeedback`). */
export const AUTO_BAD_LINE = '👎 Xato deb belgilandi — bu suhbatda AI 30 kun o‘zi yozmaydi.';

/** «⏱ 14:32 da o‘zi ketadi — to‘xtatish uchun ⏸ bosing». */
export function autoWaitingLine(dueAt: Date): string {
  return `⏱ ${clock(dueAt)} da o‘zi ketadi — to‘xtatish uchun ⏸ bosing.`;
}

/** «⏱ O‘zi ketmadi: <why> — o‘zingiz qaror qiling.» */
export function autoRefusedLine(state: Pick<AutoCardState, 'outcome' | 'reasons'>): string {
  return `⏱ O‘zi ketmadi: ${autoRefusalWords(state)} — o‘zingiz qaror qiling.`;
}

/** One of these lines without what it asks of its reader: each reads «<what happened> — <what to press or decide>.» */
function factOf(line: string): string {
  return `${line.slice(0, line.lastIndexOf(' — '))}.`;
}

/**
 * Is the card counting down to the machine's press — the ONE rule for the
 * line, the payload's `autoAt` and the page's ⏸: the row waits, the draft is
 * still the machine's pending reply (never one he opened ✏️ on), and the card
 * draws ✅ — a card that cannot show its whole reply never promises to send it
 * (the press refuses it too, auto-send `pressOne`).
 */
export function autoCountingDown(
  auto: Pick<AutoCardState, 'state' | 'dueAt'> | null | undefined,
  d: { status: string; finalBody: string | null },
  sendable: boolean,
): boolean {
  return auto?.state === 'waiting' && auto.dueAt !== null && d.status === 'pending' && d.finalBody === null && sendable;
}

/** Outbox states in which a reply the machine approved never reached the customer — and never will. */
const NEVER_LEFT: ReadonlySet<string> = new Set(['cancelled', 'expired', 'failed']);

/**
 * The pressed card's prefix by where its reply is (fix pass B, C6): went → «O‘zi yuborildi»; never left → «AI o‘zi
 * tasdiqlagan edi»; anything else — on its way, Telegram's answer lost, no outbox row — «AI o‘zi tasdiqladi».
 *
 * A turn of several messages (stage 1b P1) of which `partsSent` went has LEFT whatever became of the rest: it ended
 * unsent → «O‘zi yuborildi», and the status line beside it says «1/3 yuborildi». Still on its way → as before.
 */
export function autoPressedPrefix(sendStatus: string | null, partsSent = 0): string {
  if (sendStatus === 'sent') return AUTO_SENT_PREFIX;
  if (sendStatus !== null && NEVER_LEFT.has(sendStatus)) return partsSent > 0 ? AUTO_SENT_PREFIX : AUTO_TAKEN_BACK_PREFIX;
  return AUTO_APPROVED_PREFIX;
}

/**
 * The status line with the auto state folded in. `base` is the line the
 * draft's own status gives (card-io `statusLine`):
 *  - counting down → the timer, above whatever the pending line says — or, while
 *    the card has not reached his Telegram yet (`outcome` 'unseen'), that;
 *  - a live draft the press refused, ⏸ stopped, or the layer's «off» stopped
 *    → that sentence, above it — the card is his again;
 *  - an approved reply the machine pressed → the prefix on the approved line
 *    (`autoPressedPrefix`: «yuborildi» only once it went), and his 👎 under it;
 *  - anything else → the base line alone.
 */
export function withAutoLine(
  base: string | null,
  auto: AutoCardState | null | undefined,
  d: { status: string; finalBody: string | null },
  sendable: boolean,
  /** The reply's outbox status, when it has one — only a reply that went is «yuborildi». */
  sendStatus: string | null = null,
  /** How many messages of the reply's turn went (stage 1b P1) — 0 for a reply of one message not yet sent. */
  partsSent = 0,
  /**
   * The page's reader; null on every bot copy, which goes to the people who decide it. Somebody whose press would be
   * refused is told what happens and asked for nothing (review of the fixes, F14): the page draws them no ⏸ and no ✅,
   * and names under the card who does decide.
   */
  page: { decides: boolean } | null = null,
): string | null {
  if (!auto) return base;
  const said = (line: string) => (page !== null && !page.decides ? factOf(line) : line);
  const join = (...lines: (string | null)[]) => lines.filter((l): l is string => !!l).join('\n') || null;
  const live = d.status === 'pending' || d.status === 'editing';
  if (autoCountingDown(auto, d, sendable)) {
    if (auto.outcome !== 'unseen') return join(said(autoWaitingLine(auto.dueAt!)), base);
    if (page === null) return join(AUTO_UNSEEN_LINE, base);
    return join(page.decides ? `${AUTO_UNSEEN_PAGE_LINE} To‘xtatish uchun ⏸ bosing.` : AUTO_UNSEEN_PAGE_LINE, base);
  }
  if (live && auto.state === 'refused') return join(said(autoRefusedLine(auto)), base);
  if (live && auto.state === 'stopped' && auto.outcome === 'pause') return join(said(AUTO_PAUSED_LINE), base);
  if (live && auto.state === 'stopped' && auto.outcome === 'disarmed') return join(said(AUTO_DISARMED_LINE), base);
  if (d.status === 'approved' && auto.state === 'pressed') {
    const prefix = autoPressedPrefix(sendStatus, partsSent);
    return join(base ? `${prefix} ${base}` : prefix, auto.feedback === 'bad' ? AUTO_BAD_LINE : null);
  }
  return base;
}

/**
 * Can he still take back a reply the machine approved — ❌ «Bekor qilish» (fix pass A, C3)? The web cancel's own
 * rule (web-thread `cancellable`): still with the agent pump, and the customer's line not yet marked read.
 */
export function autoTakeBackable(o: { status: string; readDone: boolean } | null | undefined): boolean {
  return o?.status === 'agent' && o.readDone === false;
}

/**
 * The payload's auto fields (card `cardExtra`) — by the rules the line above
 * follows, so the keyboard and the words cannot disagree: ⏸ exactly while the
 * card counts down, 👎 under a reply the machine sent until he gave it, and ❌
 * «Bekor qilish» with 🙋 while the reply the machine approved can still be
 * taken back (fix pass A, C3).
 */
export function autoPayload(
  auto: AutoCardState | null | undefined,
  d: { status: string; finalBody: string | null },
  sendable: boolean,
  o: { status: string; readDone: boolean } | null = null,
): CardAutoPayload {
  const sent = auto?.state === 'pressed' && d.status === 'approved';
  return {
    autoAt: auto && autoCountingDown(auto, d, sendable) ? auto.dueAt!.toISOString() : null,
    autoSent: sent,
    autoBad: sent && auto?.feedback === 'bad',
    autoCancel: sent && autoTakeBackable(o),
  };
}

/**
 * A disarm reason as a kind: `forced: blocks` is `forced_blocks` — each of the machine's own «off»s said as
 * itself (fix pass B, C10) — and a forced tail no list knows is plain `forced`, said neutrally.
 */
export type AutoDisarmKind = Exclude<AutoDisarmReason, `forced: ${string}`> | `forced_${ForcedOffReason}` | 'forced';

/**
 * Why the layer was switched off, in his words — the bot's status line, and
 * the step-down alarm's «Sabab» (auto-send `autoDisarmAlarmText`). The page
 * says the same in the reader's language (labels `AUTO_DISARM_KEYS`).
 */
export const AUTO_DISARM_WORDS: Record<AutoDisarmKind, string> = {
  manual: 'qo‘lda o‘chirildi',
  agent_off: 'AI sotuvchi o‘chirildi',
  owner_changed: 'AI akkaunti almashtirildi',
  // A press is counted, never a delivery (fix pass B, C6): the reply may not have reached the customer.
  feedback: '7 kun ichida AI o‘zi tasdiqlagan 2 ta javobga «👎 Xato edi» bosildi',
  blocked: 'AI o‘zi javob tasdiqlagan mijoz akkauntni bloklagan',
  bot_question: '7 kun ichida o‘zi javob olgan 2 ta mijoz «botmisiz?» deb so‘radi',
  // The machine's own «off», each by its reason (forced-off, fix pass B, C10) — the alarm said the reason once;
  // this is what stays on the page and in «/agent».
  forced_account_paused: 'Telegram akkauntni chekladi — AI sotuvchi o‘zi o‘chdi',
  forced_flood_repeat: '24 soat ichida Telegram ikki marta kutishni buyurdi — AI sotuvchi o‘zi o‘chdi',
  forced_blocks: '7 kun ichida ikki mijoz akkauntni bloklagan — AI sotuvchi o‘zi o‘chdi',
  forced_telegram_notice: 'Telegramning xizmat akkaunti (777000) xabar yubordi — AI sotuvchi o‘zi o‘chdi',
  forced: 'AI sotuvchi o‘zi o‘chdi',
  // The account was set back to «Shaxsiy raqam» (fix pass A, C5) — arming needs «Ish raqami».
  not_work_account: 'raqam «Ish raqami» emas deb belgilandi',
};

/** The stored reason as its kind — `forced: blocks` is 'forced_blocks' (forced-off `forcedKindOf`); anything unknown is null. */
export function autoDisarmKind(reason: string | null): AutoDisarmKind | null {
  if (!reason) return null;
  if (reason.startsWith('forced:')) return forcedKindOf(reason);
  return Object.hasOwn(AUTO_DISARM_WORDS, reason) ? (reason as AutoDisarmKind) : null;
}

/** A stored disarm reason in words — never the raw code. */
export function autoDisarmWords(reason: string | null): string {
  const kind = autoDisarmKind(reason);
  return kind ? AUTO_DISARM_WORDS[kind] : 'sababi noma’lum';
}
