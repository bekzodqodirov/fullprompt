import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { calcRequests, telegramLinks, users } from '../db/schema';
import { writeAudit } from '../audit/service';
import { actorGrants, userPermissions } from '../rbac/authorize';
import {
  acceptTask,
  answerAboutTask,
  askAboutTask,
  bindingsOf,
  byId as taskById,
  canActOnTask,
  cancelTask,
  completeTask,
  createTask,
  cutOnWord,
  forwardSourcesAgain,
  givenTasks,
  MAX_TASK_SOURCES,
  queueTaskSources,
  remindTask,
  rescheduleTask,
  TaskError,
  type TaskContext,
  type GivenTask,
  type TaskErrorCode,
  type TaskRow,
  telegramDue,
} from '../tasks/service';
import { reachOf, type Reach } from '../notifications/staff';
import type { DraftFile } from './task-draft';
import { DAY_BUTTONS } from '../tasks/digest';
import { logger } from '../logger';
import { notificationLabels, textLocaleOf } from '../notifications/labels';
import {
  arrivalWantsHisob,
  isReceiptArrival,
  RECEIPT_HISOB_BUTTON,
  receiptHisobPath,
} from '../notifications/receipt-arrival';
import { ASK_OPS, RECEIPT_ASK_BUTTON, type AskOp } from './receipt-ask';
import { RECEIPT_FILES_BUTTON } from './receipt-files';
import {
  appendLine,
  capStaffText,
  httpsOrigin,
  keyboardOf,
  staffTextHtml,
  urlRowsOf,
  withoutCallback,
} from '../notifications/staff-html';
import { allLabelVariants } from './client-labels';
import { buttonLabel } from './limits';
import { editMarkup, editText } from './send';

import { getSetting, SETTING_DEFAULTS } from '../settings/service';
import { canLogInSql, staffPhonesMatch } from '../users/login';
import { THREAD_PING_TYPES, threadOfPayload } from '../notifications/thread-ref';
import { isBacklog } from './lifecycle';
import { aiReadingWhole } from './reading-whole';
import type { OnceKey } from './once';
import { armWait, dropWait, nowSec, readWait, WAIT_REACH_S, waitVerdict } from './waits';

/**
 * The cabinet's phone rule (digits only, the last 9) lives in users/login.ts
 * since 0120, so the conversion door can ask the bot's own rule without
 * importing the bot; re-exported here for the bot's existing readers.
 */
export { staffPhonesMatch } from '../users/login';

/**
 * The STAFF side of the bot (owner's round: «endi telegram botni mukammal
 * qilishimiz kerak hodimlar ishlashi uchun»).
 *
 * Everything the bot DECIDES lives here and is integration-tested; the
 * grammy handlers in bot.ts are a thin shell that cannot be exercised
 * without a live Telegram (same split as the tg-import/listener scripts).
 *
 * One bot serves both audiences: a chat linked in `telegram_links` is a
 * member of staff, a chat in `client_telegram_links` is a customer, and an
 * unknown chat is offered the two doors («Hodim» / «Mijoz») — his answer 4:
 * the client door opens the existing cabinet, nothing more.
 */

export interface StaffChat {
  id: string;
  fullName: string;
  locale: string | null;
}

/** The staff member behind a chat — linked and a colleague now (`canLogIn`), or nobody. */
export async function staffForChat(chatId: bigint): Promise<StaffChat | null> {
  const [row] = await db
    .select({ id: users.id, fullName: users.fullName, locale: users.locale, live: canLogInSql() })
    .from(telegramLinks)
    .innerJoin(users, eq(telegramLinks.userId, users.id))
    .where(and(eq(telegramLinks.telegramChatId, chatId), eq(telegramLinks.status, 'linked')))
    .limit(1);
  if (!row || !row.live) return null;
  return { id: row.id, fullName: row.fullName, locale: row.locale };
}

/**
 * The staff member a Telegram-shared phone belongs to — a colleague NOW
 * (`canLogIn`: active AND a login; a payroll-only person's phone is the
 * accountant's note, never a key to the staff bot). The contact button shares
 * the sender's OWN verified number (the cabinet's spoof-proof rule), so
 * matching it against the login phone is the same trust the client link
 * already runs on.
 */
export async function staffByPhone(phone: string): Promise<StaffChat | null> {
  const rows = await db
    .select({ id: users.id, fullName: users.fullName, locale: users.locale, phone: users.phone })
    .from(users)
    .where(canLogInSql());
  const hit = rows.find((u) => u.phone !== null && staffPhonesMatch(phone, u.phone));
  return hit ? { id: hit.id, fullName: hit.fullName, locale: hit.locale } : null;
}

/**
 * Bind a chat to a staff member. Refuses a chat that already belongs to a
 * DIFFERENT colleague — two people cannot share one Telegram, and silently
 * re-pointing the row would move every future notification.
 */
/**
 * Mint a fresh one-time code for the profile's «ulash» / «qayta ulash» button.
 *
 * The rule, and it is the whole reason this is a function rather than three
 * lines in the action: a row that is ALREADY `linked` keeps its status and its
 * chat id. Flipping it to `pending` is what the obvious version does, and it
 * is a notification OUTAGE — every reader demands `status = 'linked'`, so from
 * the press until the person opens Telegram they are not a staff chat at all:
 * `staffForChat` answers null, the drain settles every queued notification
 * terminally `muted / telegram not linked`, and `muted` is excluded from
 * `notificationProblemCount`, so nothing on any screen ever says it happened.
 * Abandon the press and you are off Telegram for ever.
 *
 * Leaving the row alone costs nothing: `/start <code>` looks a code up by
 * `link_code` and refuses only a `revoked` row, so a code on a live link
 * redeems and `linkStaffChat` moves the chat — the old phone keeps working
 * right up to the moment the new one takes over, and then it is told.
 */
export async function mintTelegramLinkCode(userId: string): Promise<string> {
  const code = randomBytes(12).toString('base64url');
  const existing = await db.query.telegramLinks.findFirst({
    where: eq(telegramLinks.userId, userId),
  });
  if (existing?.status === 'linked') {
    await db.update(telegramLinks).set({ linkCode: code }).where(eq(telegramLinks.id, existing.id));
    return code;
  }
  await db
    .insert(telegramLinks)
    .values({ userId, linkCode: code, status: 'pending' })
    .onConflictDoUpdate({
      target: telegramLinks.userId,
      set: { linkCode: code, status: 'pending' },
    });
  return code;
}

export interface StaffLinkResult {
  /**
   * `not_colleague` (B8, Q5 a): the person behind the link or the phone can
   * no longer log in — told so, nothing written. Every caller SWITCHES over
   * the outcome: an `if (=== 'chat_taken')` lets a third member fall into the
   * success branch.
   */
  outcome: 'linked' | 'chat_taken' | 'not_colleague';
  /**
   * The chat this person was on BEFORE, when the link MOVED.
   *
   * The old phone keeps a staff keyboard whose buttons now fall through to the
   * cabinet and answer nothing — a working-looking bot that does nothing is
   * the shape rounds 89 and 97 were spent removing — so the caller, which is
   * the only layer holding a Telegram connection, tells it once.
   */
  previousChatId: bigint | null;
}

export async function linkStaffChat(
  userId: string,
  chatId: bigint,
  via: 'phone' | 'link_code' = 'phone',
): Promise<StaffLinkResult> {
  // B8: a colleague NOW (`canLogIn`, the login-person fence's own home).
  // `/start <code>` never asked it, so a deactivated person was told «✅
  // Ulandi» and got an audit row and a link row the bot then ignored.
  const [person] = await db.select({ live: canLogInSql() }).from(users).where(eq(users.id, userId)).limit(1);
  if (!person?.live) return { outcome: 'not_colleague', previousChatId: null };
  const holder = await db.query.telegramLinks.findFirst({
    where: eq(telegramLinks.telegramChatId, chatId),
  });
  if (holder && holder.userId !== userId) {
    return { outcome: 'chat_taken', previousChatId: null };
  }

  const own = await db.query.telegramLinks.findFirst({
    where: eq(telegramLinks.userId, userId),
  });
  const previousChatId =
    own?.telegramChatId && own.telegramChatId !== chatId ? own.telegramChatId : null;
  if (own) {
    await db
      .update(telegramLinks)
      .set({ telegramChatId: chatId, status: 'linked', linkedAt: new Date(), linkCode: null })
      .where(eq(telegramLinks.id, own.id));
  } else {
    await db
      .insert(telegramLinks)
      .values({ userId, telegramChatId: chatId, status: 'linked', linkedAt: new Date() });
  }
  await writeAudit(db, { actorId: userId }, {
    entityType: 'user',
    entityId: userId,
    action: 'update',
    // Which door it came through, because the history screen used to print
    // «linked_by_phone» for a link that arrived from the web's deep link.
    after: { telegram: via === 'phone' ? 'linked_by_phone' : 'linked_by_code' },
  });
  return { outcome: 'linked', previousChatId };
}

// ---------------------------------------------------------------------------
// The staff keyboard's labels, and the one predicate that says which of them
// must ESCAPE a live «Hisoblatish» collection.
// ---------------------------------------------------------------------------

export const BUGUN = '📋 Bugun';
export const HISOBLATISH = '🧮 Hisoblatish';
/**
 * The owner's own words, 2026-09-05: «telegramda AI ning o'zi tahminiy
 * hisoblab bersin rastamojka qancha bo'lishini».
 */
export const AI_RASTAMOJKA = '🤖 AI rastamojka';
/**
 * «zametkalarni qoyamiz … tanlaganda bot qayta jonatb berishi kerak» — the
 * library of things the office sends the same customers over and over.
 */
export const ZAMETKALAR = '📌 Zametkalar';
/** The advert lead's one button (0113) — named once, for the push and its tests. */
export const LEAD_CONTACTED_BUTTON = '📞 Bog‘landim';

/** The thread ping's one button (0127) — arms a one-text reply wait. */
export const THREAD_REPLY_BUTTON = '💬 Javob yozish';
/** The VED's bound «Hisoblash: …» task copy: a question to the seller, under that calculation (E3 a). */
export const ASK_SELLER_BUTTON = '❓ Sotuvchidan so‘rash';
/**
 * The owner's evening summary, on demand (his 7a: «har kuni 20:00 faqat
 * sizga»). Drawn only for the person the summary is for — `holatFor` — and
 * re-asked on every press, because a keyboard outlives the grant it was
 * drawn for.
 */
export const HOLAT = '📊 Holat';
/**
 * «hodimlar biriga ish buyura olishi kerak telegram orqali» (2026-10-06, his
 * 1b): the draft's own door. A LABEL is a router — never renamed, only moved.
 */
export const TOPSHIRIQ = '➕ Topshiriq';
/** His 5a: the open tasks this person gave by hand, with «🔔 Eslatish». */
export const MEN_BERGAN = '📤 Men bergan';

/** The two labels that open a collection — one list, so every reader agrees. */
export const CALC_ENTRY_LABELS = [HISOBLATISH, AI_RASTAMOJKA];

/**
 * Text that must NOT be filed as collection material.
 *
 * A live collection swallows every message, which is what makes forwarding a
 * packing list work — and it swallowed the buttons on the keyboard the seller
 * is looking at, so pressing one mid-collection answered with silence. The
 * exemption used to be two inline conditions in the handler; it is a NAMED
 * predicate here so the next button joins it in one edit instead of being
 * forgotten, and so a test can assert each escape by BEHAVIOUR rather than by
 * matching an expression that has to be rewritten every time.
 */
export function escapesIntake(text: string): boolean {
  const t = text.trim();
  return (
    CALC_ENTRY_LABELS.includes(t) ||
    t === BUGUN ||
    t === '/bugun' ||
    t === ZAMETKALAR ||
    t === '/zametka' ||
    t === HOLAT ||
    t === '/holat' ||
    t === '/aiquti' ||
    t === TOPSHIRIQ ||
    t === '/topshiriq' ||
    t === MEN_BERGAN ||
    t === '/berganlarim' ||
    // A chat that is both staff and client pressing «📦 Yuklarim» in the middle
    // of a collection had it filed as intake material (round C's scouts).
    isCabinetText(t)
  );
}

// ---------------------------------------------------------------------------
// Callback data — kept tiny (Telegram caps callback_data at 64 bytes).
// ---------------------------------------------------------------------------

/**
 * Is this text one of the CLIENT cabinet's buttons, in any language?
 *
 * The cabinet's button labels ARE its router (#264), and a chat that is both
 * staff and client (round 100, 13A) used to type them into the staff
 * catch-all, which answered «Topilmadi» and starved the cabinet for ever.
 * The match derives from the same dictionary as the keyboard, so a new
 * language joins both sides in one edit.
 */
export function isCabinetText(text: string): boolean {
  const wanted = text.trim();
  return (['btnCargo', 'btnBalance', 'btnHistory', 'btnLanguage', 'btnManager'] as const).some((key) =>
    allLabelVariants(key).includes(wanted),
  );
}

/**
 * Which menu /start owes this chat — decided in one testable place (round
 * 100, 13A). 'both' is the owner's own people who also ship cargo: reply
 * keyboards are exclusive in Telegram, so the only way both jobs stay on the
 * phone is ONE merged keyboard.
 */
export function startMenuFor(
  staff: StaffChat | null,
  clientCount: number,
): 'staff' | 'cabinet' | 'both' | 'entry' {
  if (staff && clientCount > 0) return 'both';
  if (staff) return 'staff';
  if (clientCount > 0) return 'cabinet';
  return 'entry';
}

export type BotCallback =
  /**
   * `list` — pressed on a LIST of tasks («📋 Bugun», the morning digest),
   * whose message stays and only loses that task's row; without it the
   * button was the single task's own message, which is closed whole.
   */
  | { kind: 'task_done'; taskId: string; list?: true }
  | { kind: 'approval'; approvalId: string; verdict: 'approved' | 'refused' }
  | { kind: 'entry'; who: 'staff' | 'client' }
  | { kind: 'calc'; step: CalcStep }
  | { kind: 'note'; step: NoteStep; noteId?: string; page?: number }
  /** «📞 Bog'landim» under an advert lead's push (0113). */
  | { kind: 'lead_contacted'; leadId: string }
  /** Stage 5 P5: «Katta mijoz» — pass the AI's client on, or leave him. */
  | { kind: 'big_customer'; signalId: string; pass: boolean }
  | { kind: 'mail'; draftId: string; send: boolean }
  /**
   * ✅/❌ on a calc↔prixod guess (0119). `requestTag` is the LAST 8 hex of
   * the request the message named (`linkAskTag`), so a press can never land
   * on a calculation the message did not show.
   */
  | { kind: 'calc_link'; receiptId: string; requestTag: string; verdict: 'confirm' | 'drop' }
  /*
   * The topshiriq round (docs/TELEGRAM-TOPSHIRIQ.md §4). Every kind carrying
   * a task id is anchored on its uuid like `t:`/`tb:` — an unanchored prefix
   * swallows look-alikes (review telegram-mechanics-25).
   */
  /** «👀 Qabul qildim» — `tk:<task>`. */
  | { kind: 'task_accept'; taskId: string }
  /** «⏰ Muddatni surish» — `tw:<task>`, which offers the choices below. */
  | { kind: 'task_wait'; taskId: string }
  /** A choice under ⏰ — `tp:<e|i|w|s>:<task>`: ertaga, indinga, 1 hafta, sana. */
  | { kind: 'task_postpone'; taskId: string; to: PostponeStep }
  /** «💬 Savol» — `tq:<task>`. */
  | { kind: 'task_question'; taskId: string }
  /** «💬 Javob berish», on the author's copy of a question — `tr:<task>`. */
  | { kind: 'task_reply'; taskId: string }
  /** «✅ Natijasiz», on the «write the result» prompt — `tn:<task>`. */
  | { kind: 'task_noresult'; taskId: string }
  /** «🔔 Eslatish», under «📤 Men bergan» — `te:<task>`. */
  | { kind: 'task_remind'; taskId: string }
  /** «🗑 Bekor qilish», under a task the author just made — `tc:<task>`. */
  | { kind: 'task_cancel'; taskId: string }
  /** «📤 Manbani yangi odamga yuborish», the author's after a reassign — `tf:<task>`. */
  | { kind: 'task_sources'; taskId: string }
  /** The draft's own controls — a CLOSED vocabulary, `d:<step>`. */
  | { kind: 'draft'; step: DraftStep }
  /** A colleague picked in «Kimga?» — `dk:<user>`. */
  | { kind: 'draft_pick'; userId: string }
  /** «📌 Topshiriq qilamizmi?» under a forwarded message — `fb:<task|search>`. */
  | { kind: 'forward'; step: ForwardStep }
  /**
   * «💬 Javob yozish» under a thread ping, «❓ Sotuvchidan so‘rash» under the
   * VED's bound calc task (the owner's E answers) — `jy`, carrying NO id: the
   * press resolves its OWN pressed message through the reply door, the same
   * resolver a swipe-reply uses, so nothing can be forged and a deploy between
   * the send and the press loses nothing.
   */
  | { kind: 'thread_reply' }
  /**
   * «➕ Shu so‘rovga qo‘shish» (docs/SAKKIZ-R3.md K12, his 1.9 a) — lines or
   * files onto a request the seller already sent: `ca:<request>` plain,
   * `cg:<request>` its restart twin («🗑 Ha, uni o‘chirib …», a live
   * collection is ended first), `cf:<request>` the offer under a forward or a
   * plain file, whose replied-to message becomes the first material.
   */
  | { kind: 'calc_add'; requestId: string; mode: 'plain' | 'restart' | 'replied' }
  /** «↩️ Bekor qilish» under an echo — `cu:<8 hex>`, the echo's own tag. */
  | { kind: 'calc_undo'; tag: string }
  /**
   * The AI sotuvchi's buttons (0138, docs/AI-SOTUVCHI.md §17.7) — ONE grammar
   * `ag:<op>:<uuid>[:<digest>]`. The id is a draft (s e r h g u z a f j l), a
   * calculation request (p), a tray rule (n k x c b), the agent's holder (t),
   * one of his lessons (y v), a question the machine put to a person (i m) or,
   * from 1c, an act (o q w d); the digest rides on ✅ and names what the card
   * SHOWED, so a press on a card that has since changed is refused (leak-3) —
   * on «✅ Tarif to'g'ri» (t) it is the stamp of the China column the notice was
   * sent with, on a lesson's «✅ Saqlash» (y) the lesson's one-time token.
   * `ag:` collides with nothing: `a:` is anchored to `[01]:`.
   */
  | { kind: 'agent'; op: AgentOp; id: string; digest?: string }
  /** «AI qutisi»'s buttons — `aq:` (0165, stage 3a). */
  | { kind: 'agent_inbox'; op: InboxOp; id: string; digest?: string }
  /**
   * «📎 Fayl qo‘shish» under a prixod's message — `pf:<receipt>` — and the
   * collection's own «✅ Bo‘ldi» and «↩️ Bekor qilish», `pf:ok:<receipt>` /
   * `pf:no:<receipt>` (0146, docs/PRIXOD-XABARI.md §C.5). Both carry their
   * prixod: a press under an EARLIER prixod's message must never close the
   * one that is open now. `pf:` collides with nothing: the cabinet's `ph:`
   * is its own two letters.
   */
  | { kind: 'receipt_files'; receiptId: string }
  | { kind: 'receipt_files_done'; receiptId: string }
  | { kind: 'receipt_files_cancel'; receiptId: string }
  /** A prixod's four questions — `pq:<op>:<receipt>` (0182, receipt-ask.ts). */
  | { kind: 'receipt_ask'; op: AskOp; receiptId: string };

/**
 * ✅ send · ✏️ edit · ❌ reject · 🙋 his · 💵 price · 🆕 lead · 👤 code · 🚫 personal · ✔ code confirmed ·
 * ↩ not that client · 📌 general · 👤 own · ✖ skip · ⏸ stop the machine's press (0145) · 👎 it sent wrong (0145) ·
 * ✅ the China tariff is right (0148, spec SPEC-P1-v2 §1.6) · ✍️ answer the AI's question (0148, §2.2 — `j`) ·
 * 📝 a lesson for the AI (0148, §3.1 — `l`) · ✅ save that lesson (`y`, with its token) · ✖ drop it (`v`).
 * Stage 1b's kernel takes the LAST six letters at once, so no later stage takes one twice
 * (docs/ai-toliq/qurish/STAGE-1B-1C.md §4.0): ✍️ answer a question the machine put to a person (`i`, the id is the
 * case) · 🙋 take that case's chat (`m`) — both drawn from 1b; ✅ / ✖ an act the machine asked to do (`o` / `q`) ·
 * 🔗 attach to the named code (`w`, the client's tail rides as the digest, like the echo's) · 🔁 resend a closing
 * turn (`d`) — drawn from 1c. No letter is left: stage 2 and 3a mint their own prefixes (`ar:`, `aq:`).
 */
export const AGENT_OPS = [
  's', 'e', 'r', 'h', 'p', 'n', 'k', 'x', 'c', 'b', 'g', 'u', 'z', 'a', 'f', 't', 'j', 'l', 'y', 'v',
  'i', 'm', 'o', 'q', 'w', 'd',
] as const;
export type AgentOp = (typeof AGENT_OPS)[number];

/**
 * «AI qutisi»'s own grammar, `aq:<two letters>:<uuid>[:<8 hex>]` (stage 3a K6) — `ag:`'s alphabet is spent, so this is
 * the home of every later STAFF-side button of the AI. A closed list: an op of a stage not built yet is answered by
 * nobody here, and a button that draws one is red in `agent-inbox-callbacks.test.ts`.
 *   nm — «Menga tegishli emas» (a case) · sc — «📞 O'zim bog'lanaman», the customer's own seller (a case) ·
 *   cx — close a complaint (a case) · gb — «🤖 AI davom etsin» · ex — «🙋 Yana 24 soat» (a take-over) ·
 *   ak — «👍 Tekshirdim» (a signal) ·
 *   kt — cancel a code and tell the customer · kw — cancel it, he writes himself · kr — «👍 To'g'ri» ·
 *   ky — close an idle code · kn — keep it (all five: a row of `agent_code_opens`, stage 5) ·
 *   fd — «⏸ Bugun o‘zi yozmasin» (stage 8, any row of the day's list) ·
 *   da / db / dn — a discount asked for: the first percent, the second, «Yo'q» (stage 6; the id is the case's).
 * Taken by a later stage, never to be reused: `dw` (6).
 */
export const INBOX_OPS = ['nm', 'gb', 'ex', 'sc', 'cx', 'ak', 'kt', 'kw', 'kr', 'ky', 'kn', 'fd', 'da', 'db', 'dn'] as const;
export type InboxOp = (typeof INBOX_OPS)[number];

/**
 * What a REPEAT of each press does (Q5 a, judge T14) — a Record over the
 * union, so a new callback kind is a compile error until somebody classifies
 * it. The bot keeps the backlog now, so every press can arrive twice (a crash
 * redelivery) or many times (taps into a bot that was not there):
 *   cas    — the service already refuses the second one (closed, accepted,
 *            decided, consumed);
 *   keyed  — a `pressKey` claim by the message pressed (fenced: the branch
 *            must carry one);
 *   prompt — it only asks (a second prompt, the wait keeps the earlier time);
 *   read   — it only shows something, once more.
 * `note` is 'read': a repeated send is one more copy of the note into the
 * presser's OWN chat, and save/cancel end the capture the first time; `draft`
 * is 'cas': the draft its due buttons finish is consumed by the first run.
 * `calc` is 'prompt' as a KIND and is classed per step below
 * (`CALC_STEP_REPEAT`); `calc_add` is 'keyed' for its restart form, whose
 * claim ends a live collection only once, and its plain form resumes the
 * request's own collection; `calc_undo` is 'cas' on the echo's `undone`.
 */
export const PRESS_REPEAT: Record<BotCallback['kind'], 'cas' | 'keyed' | 'prompt' | 'read'> = {
  task_done: 'prompt',
  approval: 'cas',
  entry: 'prompt',
  calc: 'prompt',
  note: 'read',
  lead_contacted: 'cas',
  big_customer: 'cas',
  // The draft leaves `pending` once, whichever press or page moved it (agent-mail decide).
  mail: 'cas',
  calc_link: 'cas',
  task_accept: 'cas',
  task_wait: 'prompt',
  task_postpone: 'keyed',
  task_question: 'prompt',
  task_reply: 'prompt',
  task_noresult: 'cas',
  task_remind: 'cas',
  task_cancel: 'cas',
  task_sources: 'keyed',
  draft: 'cas',
  draft_pick: 'prompt',
  forward: 'keyed',
  thread_reply: 'prompt',
  calc_add: 'keyed',
  calc_undo: 'cas',
  // Every agent press is decided by a CAS in its service: a draft that is no
  // longer pending, a rule already decided, an offer already written. The 📌
  // general fact's yes is the one two-press op, and its second press is a
  // button on the QUESTION carrying the arm's token (I3) — a press on the
  // card, redelivered or tapped twice into a bot that was down, only asks.
  // «✅ Tarif to'g'ri» (t) compares the column's stamp each time and only ever
  // moves the mark forward (agent tariff-watch `confirmTariff`): a second press
  // confirms what the first did. «✍️ Savolga javob» (j) and «📝 Tuzatish» (l) only
  // ASK: ✍️'s CAS moves a live question to «editing» (again on a repeat), 📝 stops a
  // countdown that is already stopped, and the wait each arms keeps the earlier
  // prompts — the answer, or the lesson, is the text after it. A lesson's «✅
  // Saqlash» (y) is a CAS on its one-time token — a second press confirms nothing
  // and queues no second rewrite — and «✖ Bekor» (v) deletes an unconfirmed
  // lesson once.
  agent: 'cas',
  // A prixod's questions: every answering button names the state it leaves behind; «o» and «g» only ask.
  receipt_ask: 'cas',
  // «AI qutisi»: every op settles one row by a compare-and-set (a place given back, a take-over ended, a complaint
  // closed, a signal ticked) — a second press finds it settled and says so.
  agent_inbox: 'cas',
  // Opening a prixod's file collection only ASKS (a second press re-sends the
  // prompt and keeps what it took); «✅ Bo‘ldi» and «↩️ Bekor qilish» end it
  // once — a second press finds nothing of that prixod's open and says so.
  receipt_files: 'prompt',
  receipt_files_done: 'cas',
  receipt_files_cancel: 'cas',
};

/** ⏰'s four answers. */
export const POSTPONE_STEPS = ['e', 'i', 'w', 's'] as const;
export type PostponeStep = (typeof POSTPONE_STEPS)[number];

/**
 * The draft's controls: the five due buttons (Bugun, Ertaga, Indinga,
 * Muddatsiz, Sana yozish), «🙋 O'zimga» and «🗑 Bekor qilish». Closed and
 * checked after the regex, like CALC_STEPS.
 */
export const DRAFT_STEPS = ['due_b', 'due_e', 'due_i', 'due_n', 'due_s', 'self', 'cancel'] as const;
export type DraftStep = (typeof DRAFT_STEPS)[number];

export const FORWARD_STEPS = ['task', 'search'] as const;
export type ForwardStep = (typeof FORWARD_STEPS)[number];

/** The add door's three prefixes → its mode (K12). One table, read by the parser. */
const ADD_MODES = { ca: 'plain', cg: 'restart', cf: 'replied' } as const;

/** The uuid-bearing task callbacks: prefix → kind. One table, read by the parser. */
const TASK_PREFIXES = {
  tk: 'task_accept',
  tw: 'task_wait',
  tq: 'task_question',
  tr: 'task_reply',
  tn: 'task_noresult',
  te: 'task_remind',
  tc: 'task_cancel',
  tf: 'task_sources',
} as const;

/**
 * The zametka buttons. `send` is a note id; the rest are the capture's own
 * controls and the list's paging. Every one of them has to be parseable HERE:
 * `parseCallback` is the one door, an unrecognised value falls through to the
 * cabinet's two regexes, matches neither, and then NOBODY calls
 * `answerCallbackQuery` — the button simply spins on the phone for fifteen
 * seconds with no error anywhere.
 */
export type NoteStep = 'send' | 'new' | 'save' | 'cancel' | 'share' | 'page';

/**
 * `go_*` are the RESTART confirmations: a section pressed while a collection
 * is live asks first and only then discards (sub-round C). `cert_y`/`cert_n`
 * SET the certificate answer (the legacy `cert` flipped it, and a press
 * delivered twice undid itself — it stays parseable for old messages and is
 * «eskirgan», #939), `ai` opens the AI-rastamojka door, `skip` moves past a
 * follow-up question the seller cannot answer.
 */
const CALC_STEPS = [
  'yolkira',
  'rastamojka',
  'podklyuch',
  'ai',
  'go_yolkira',
  'go_rastamojka',
  'go_podklyuch',
  'go_ai',
  // Item 13: the AI door asks rastamojka or podklyuch, and a podklyuch job
  // asks where the road starts — the tariff's two zones, as buttons.
  'aipk',
  'go_aipk',
  'zone_cn',
  'zone_kashgar',
  // The Horgos round (2026-09-29): a third zone, drawn only while the tariff
  // prices it (`zoneKeyboard`) — from 09.12.2026 by Kashgar's column (§9) —
  // refused in words if an old button is pressed.
  'zone_horgos',
  'cert',
  'skip',
  // A bare «50» answered with one tap (2026-10-09, judge UX4): [50 dona]
  // [50 kg] … — the button carries its POSITION among the pending question's
  // offers, never a figure, so a stale or forged press can only pick among
  // what that question offered (`IntakeState.offers`). Six at most
  // (`MAX_OFFERS`): two readings of «1,200» in three units.
  'pick_0',
  'pick_1',
  'pick_2',
  'pick_3',
  'pick_4',
  'pick_5',
  'done',
  'save',
  // docs/FAYL-OQISH.md §1.2: «👤 VED hisoblasin» — the AI door's landing when
  // the reading is not whole; the VED computes, the AI promises nothing.
  'to_ved',
  'more',
  'cancel',
  // 2026-10-21 (his 1.6 a, 1.13 c): read again after a transient AI
  // failure; answer «a second invoice arrived» — add its lines or replace.
  // The invoice and «boshqa zavod» answers, and the conflict buttons below,
  // were RETIRED by his 1a (docs/IKKI-ESHIK.md §1.3): still parsed, answered
  // «eskirgan — fayllar o‘zi solishtirildi».
  'reread',
  'inv_add',
  'inv_replace',
  // «Boshqa zavodning tovarlarimi?» (round-1 review, c4): a PDF or a sheet
  // the model reads, beside an Excel list — another factory's goods to add,
  // or the same goods, read for their totals.
  'other_add',
  'other_same',
  // Round 3 (docs/SAKKIZ-R3.md K12): «▶️ Yo‘q, davom etaman» re-prompts the
  // live stage (it was `more`, which threw a reviewed collection back to
  // material); the certificate pair carries its answer; «✖️» asks once
  // before it ends a collection (`cancel_y` is the «yes»); and a stored row
  // that a re-read file disagrees with is answered add / replace / leave it
  // to the VED — parsed like `pick_N`, by POSITION among the live conflicts
  // (three at most), never by a figure.
  'resume',
  // «▶️ Davom etamiz» under a burst's pause line (docs/IKKI-ESHIK.md §4.2):
  // the one ▶️ that TAKES — the burst parts its pressed message speaks for.
  'resume_take',
  'cert_y',
  'cert_n',
  'cancel_y',
  'conf_0_add',
  'conf_0_rep',
  'conf_0_ved',
  'conf_1_add',
  'conf_1_rep',
  'conf_1_ved',
  'conf_2_add',
  'conf_2_rep',
  'conf_2_ved',
] as const;

export type CalcStep = (typeof CALC_STEPS)[number];

/**
 * What a REPEAT of each calc step does — `PRESS_REPEAT`'s question asked per
 * step, because one kind carries presses of every class. A `Record`, so a new
 * step without a class does not compile (Q5 a, re-check kernel-18):
 *   own    — acts only on the collection whose message carries it
 *            (`ownsPress`; `pick_N` only from the message that drew the live
 *            offers): the redelivered «✖️» of an older collection must not end
 *            the newer one, and an old offer must not apply the live
 *            `offers[n]`;
 *   keyed  — the restart: a press from the message that opened the live
 *            collection resumes it, and the dispatcher's `pressKey(…,
 *            'restart')` claim lets one message restart once;
 *   prompt — it only asks (a section, a zone the stage itself refuses once
 *            answered, ▶️, ⏭) or is «eskirgan» (the legacy `cert`, and the
 *            file questions his 1a retired — docs/IKKI-ESHIK.md §1.3);
 *   cas    — the service refuses the second one.
 */
export const CALC_STEP_REPEAT: Record<CalcStep, 'prompt' | 'cas' | 'keyed' | 'own'> = {
  yolkira: 'prompt',
  rastamojka: 'prompt',
  podklyuch: 'prompt',
  ai: 'prompt',
  aipk: 'prompt',
  go_yolkira: 'keyed',
  go_rastamojka: 'keyed',
  go_podklyuch: 'keyed',
  go_ai: 'keyed',
  go_aipk: 'keyed',
  zone_cn: 'prompt',
  zone_kashgar: 'prompt',
  zone_horgos: 'prompt',
  cert: 'prompt',
  skip: 'prompt',
  resume: 'prompt',
  // Acts only on the parked collection its pause line was drawn beside, and a
  // repeat takes nothing twice (each part is fenced by `repliedTaken`).
  resume_take: 'own',
  pick_0: 'own',
  pick_1: 'own',
  pick_2: 'own',
  pick_3: 'own',
  pick_4: 'own',
  pick_5: 'own',
  done: 'own',
  save: 'own',
  to_ved: 'own',
  more: 'own',
  cancel: 'own',
  cancel_y: 'own',
  reread: 'own',
  inv_add: 'prompt',
  inv_replace: 'prompt',
  other_add: 'prompt',
  other_same: 'prompt',
  cert_y: 'own',
  cert_n: 'own',
  conf_0_add: 'prompt',
  conf_0_rep: 'prompt',
  conf_0_ved: 'prompt',
  conf_1_add: 'prompt',
  conf_1_rep: 'prompt',
  conf_1_ved: 'prompt',
  conf_2_add: 'prompt',
  conf_2_rep: 'prompt',
  conf_2_ved: 'prompt',
};

/** The podklyuch door's «Yuk qayerdan chiqadi?» answers — one per zone the bot can name. */
export type ZoneStep = Extract<CalcStep, `zone_${string}`>;

/**
 * Each zone button: the tariff zone it lands on the request, the road it
 * writes onto the collection, and its label. His two seeded zones plus
 * «horgos», priced from 09.12.2026 by Kashgar's column (his «1 a»,
 * `TARIFF_ZONE_FOLLOWS`, docs/TARIF-ROYXAT.md §9) — the button appears while a
 * price exists, never before, because an unpriced zone is silently dropped at landing
 * (`requestCalc`) and the seller would be told «zona tanlanmagan» after
 * choosing one. Yiwu/Guangzhou cargo stays «cn» whichever border its truck
 * takes (his 21a); «horgos» is cargo whose road STARTS at Horgos (15c).
 */
export const AI_ZONE_ROUTES: Record<
  ZoneStep,
  { zone: string; fromCity: string; toCity: string; label: string }
> = {
  zone_cn: {
    zone: 'cn',
    fromCity: 'Xitoy (Yiwu/Guangzhou)',
    toCity: 'O‘zbekiston',
    label: '🇨🇳 Xitoydan (Yiwu, Guangzhou…) → O‘zbekiston',
  },
  zone_kashgar: {
    zone: 'kashgar',
    fromCity: 'Qashg‘ar',
    toCity: 'O‘zbekiston',
    label: '🏔 Qashg‘ardan → O‘zbekiston',
  },
  zone_horgos: {
    zone: 'horgos',
    fromCity: 'Horgos',
    toCity: 'O‘zbekiston',
    label: '📦 Horgos skladidan → O‘zbekiston',
  },
};

/** A pressed step IS a zone button — `hasOwn`, so `toString` is not one. */
export function isZoneStep(step: string): step is ZoneStep {
  return Object.hasOwn(AI_ZONE_ROUTES, step);
}

/**
 * A zone button pressed: the road to write, or the sentence that refuses it.
 * The keyboard draws only priced zones, but a button is a message that
 * outlives the tariff it was drawn from — a price deleted since is refused
 * here, in words, before anything is written (the landing's silent drop
 * stays as the last guard).
 */
export function zonePressAnswer(
  step: ZoneStep,
  priced: readonly string[],
): { ok: true; route: { zone: string; fromCity: string; toCity: string } } | { ok: false; text: string } {
  const r = AI_ZONE_ROUTES[step];
  if (!priced.includes(r.zone)) {
    return { ok: false, text: 'Bu yo‘nalish narxi hali kiritilmagan — boshqasini tanlang yoki bekor qiling.' };
  }
  return { ok: true, route: { zone: r.zone, fromCity: r.fromCity, toCity: r.toCity } };
}

export function parseCallback(data: string): BotCallback | null {
  if (data === 'e:s') return { kind: 'entry', who: 'staff' };
  // The thread reply (0127). Collides with none: `mg` stays the cabinet's.
  if (data === 'jy') return { kind: 'thread_reply' };
  if (data === 'e:c') return { kind: 'entry', who: 'client' };
  const calc = /^c:(\w+)$/.exec(data);
  if (calc && (CALC_STEPS as readonly string[]).includes(calc[1]!)) {
    return { kind: 'calc', step: calc[1] as (typeof CALC_STEPS)[number] };
  }
  const note = /^n:(new|save|cancel|share)$/.exec(data);
  if (note) return { kind: 'note', step: note[1] as NoteStep };
  const notePage = /^n:p(\d{1,3})$/.exec(data);
  if (notePage) return { kind: 'note', step: 'page', page: Number(notePage[1]) };
  const noteSend = /^n:([0-9a-f-]{36})$/.exec(data);
  if (noteSend) return { kind: 'note', step: 'send', noteId: noteSend[1]! };
  const task = /^t:([0-9a-f-]{36})$/.exec(data);
  if (task) return { kind: 'task_done', taskId: task[1]! };
  // Round C: the same «Bajarildi», pressed on a list of the day's tasks.
  const listed = /^tb:([0-9a-f-]{36})$/.exec(data);
  if (listed) return { kind: 'task_done', taskId: listed[1]!, list: true };
  // The topshiriq round's task buttons — two letters and the task's uuid.
  const taskButton = /^(t[a-z]):([0-9a-f-]{36})$/.exec(data);
  if (taskButton && Object.hasOwn(TASK_PREFIXES, taskButton[1]!)) {
    const kind = TASK_PREFIXES[taskButton[1] as keyof typeof TASK_PREFIXES];
    return { kind, taskId: taskButton[2]! };
  }
  const postpone = /^tp:([a-z]):([0-9a-f-]{36})$/.exec(data);
  if (postpone && (POSTPONE_STEPS as readonly string[]).includes(postpone[1]!)) {
    return { kind: 'task_postpone', to: postpone[1] as PostponeStep, taskId: postpone[2]! };
  }
  const draft = /^d:(\w+)$/.exec(data);
  if (draft && (DRAFT_STEPS as readonly string[]).includes(draft[1]!)) {
    return { kind: 'draft', step: draft[1] as DraftStep };
  }
  const pick = /^dk:([0-9a-f-]{36})$/.exec(data);
  if (pick) return { kind: 'draft_pick', userId: pick[1]! };
  const forward = /^fb:(\w+)$/.exec(data);
  if (forward && (FORWARD_STEPS as readonly string[]).includes(forward[1]!)) {
    return { kind: 'forward', step: forward[1] as ForwardStep };
  }
  // 0113: the seller says they reached the advert lead. `lc:` collides with
  // none of the cabinet's own three (`lang:`, `ph:`, `mg`).
  const contacted = /^lc:([0-9a-f-]{36})$/.exec(data);
  if (contacted) return { kind: 'lead_contacted', leadId: contacted[1]! };
  // Stage 5 P5: `bc:` collides with nothing — no other prefix here ends in «bc».
  const bigCustomer = /^bc:([yn]):([0-9a-f-]{36})$/.exec(data);
  if (bigCustomer) return { kind: 'big_customer', signalId: bigCustomer[2]!, pass: bigCustomer[1] === 'y' };
  // A letter's answer (0179): `ml:` is nobody else's.
  const mail = /^ml:([yn]):([0-9a-f-]{36})$/.exec(data);
  if (mail) return { kind: 'mail', draftId: mail[2]!, send: mail[1] === 'y' };
  // 0119: the VED's answer about one guess. `cl:` collides with nothing —
  // `c:` is anchored to one word, and `lc:` starts with its own letter.
  const calcLink = /^cl:([01]):([0-9a-f-]{36}):([0-9a-f]{8})$/.exec(data);
  if (calcLink) {
    return {
      kind: 'calc_link',
      receiptId: calcLink[2]!,
      requestTag: calcLink[3]!,
      verdict: calcLink[1] === '1' ? 'confirm' : 'drop',
    };
  }
  // Round 3's add door and the echo's undo. None collides: `c:` is anchored
  // to one word, `cl:` and `lc:` are their own letters, `ag:` is the AI
  // sotuvchi's, and the cabinet's `lang:` / `ph:` / `mg` are distinct.
  const add = /^(ca|cg|cf):([0-9a-f-]{36})$/.exec(data);
  if (add) return { kind: 'calc_add', requestId: add[2]!, mode: ADD_MODES[add[1] as keyof typeof ADD_MODES] };
  const undo = /^cu:([0-9a-f]{8})$/.exec(data);
  if (undo) return { kind: 'calc_undo', tag: undo[1]! };
  const agent = /^ag:([a-z]):([0-9a-f-]{36})(?::([0-9a-f]{8}))?$/.exec(data);
  if (agent && (AGENT_OPS as readonly string[]).includes(agent[1]!)) {
    return {
      kind: 'agent',
      op: agent[1] as AgentOp,
      id: agent[2]!,
      ...(agent[3] ? { digest: agent[3] } : {}),
    };
  }
  const inbox = /^aq:([a-z]{2}):([0-9a-f-]{36})(?::([0-9a-f]{8}))?$/.exec(data);
  if (inbox && (INBOX_OPS as readonly string[]).includes(inbox[1]!)) {
    return { kind: 'agent_inbox', op: inbox[1] as InboxOp, id: inbox[2]!, ...(inbox[3] ? { digest: inbox[3] } : {}) };
  }
  // A prixod's file collection (0146). Lowercase hex only — the row is drawn
  // lowercased (`buttonsFor`), so nothing drawn is refused here (#939).
  const files = /^pf:(?:(ok|no):)?([0-9a-f-]{36})$/.exec(data);
  if (files) {
    const kind = files[1] === 'ok' ? 'receipt_files_done' : files[1] === 'no' ? 'receipt_files_cancel' : 'receipt_files';
    return { kind, receiptId: files[2]! };
  }
  const ask = /^pq:([a-z0-9]{1,2}):([0-9a-f-]{36})$/.exec(data);
  if (ask && (ASK_OPS as readonly string[]).includes(ask[1]!)) {
    return { kind: 'receipt_ask', op: ask[1] as AskOp, receiptId: ask[2]! };
  }
  const approval = /^a:([01]):([0-9a-f-]{36})$/.exec(data);
  if (approval) {
    return {
      kind: 'approval',
      approvalId: approval[2]!,
      verdict: approval[1] === '1' ? 'approved' : 'refused',
    };
  }
  return null;
}

/**
 * Inline buttons a pending Telegram notification carries, by type. Attached
 * at SEND time so the notification rows stay plain data and a bot-less
 * deployment (no token) changes nothing.
 */
export function buttonsFor(type: string, payload: Record<string, unknown>): BotButton[][] | null {
  const taskId = typeof payload.taskId === 'string' && UUID.test(payload.taskId) ? payload.taskId : null;
  // The assignee's own copies: a fresh or handed-on task, a reminder, an
  // answer to their question — one set of buttons, chosen by ORIGIN.
  if ((type === 'TaskAssigned' || type === 'TaskReminder' || type === 'TaskAnswer') && taskId) {
    return assigneeButtons(taskId, payload);
  }
  // A staff thread's ping (the owner's E answers): one button that arms a
  // one-text wait — the same answer a swipe-reply gives, for whoever prefers
  // a button. Only a ping that names its thread: one sent before 0127 has no
  // `payload.thread` and could not be landed anywhere.
  // Its word in the language the ping's text was written in (`textLocaleOf`,
  // 0129 — a cargo ping's frame follows its recipient; every other ping is
  // Uzbek, and the uz word IS `THREAD_REPLY_BUTTON`, pinned by a test).
  if ((THREAD_PING_TYPES as readonly string[]).includes(type) && threadOfPayload(payload)) {
    return [[{ text: notificationLabels(textLocaleOf(payload)).threadReplyButton, callback_data: 'jy' }]];
  }
  // The author's copy of a question carries the one way to answer it.
  if (type === 'TaskQuestion' && taskId) {
    return [[{ text: '💬 Javob berish', callback_data: `tr:${taskId}` }]];
  }
  // A colleague moved the author's task: the sources go on only if the AUTHOR
  // says so (access-money-12).
  if (type === 'TaskReassigned' && taskId && payload.offerSources === true) {
    return [[{ text: '📤 Manbani yangi odamga yuborish', callback_data: `tf:${taskId}` }]];
  }
  // «Katta mijoz» (stage 5 P5): «O'tkazish» only when somebody is named to receive him.
  if (type === 'AgentSignal' && payload.ask === 'big_customer') {
    const signalId = typeof payload.signalId === 'string' && UUID.test(payload.signalId) ? payload.signalId : null;
    if (!signalId) return null;
    const stay: BotButton = { text: '🤖 AIda qolsin', callback_data: `bc:n:${signalId}` };
    return payload.canPass === true ? [[{ text: '🤝 O‘tkazish', callback_data: `bc:y:${signalId}` }, stay]] : [[stay]];
  }
  const agentRows = agentButtons(type, payload);
  if (agentRows) return agentRows;
  // An advert lead (0113): the one press that says «I reached them» from a
  // phone the system cannot see — a personal Telegram, a call with no app.
  if (type === 'InboundLeadArrived' && typeof payload.leadId === 'string') {
    return [[{ text: LEAD_CONTACTED_BUTTON, callback_data: `lc:${payload.leadId}` }]];
  }
  // The 08:00 digest carries the same buttons «📋 Bugun» draws (round C), from
  // the tasks it listed — so the push and the pull stay one thing.
  if (type === 'TasksDue' && Array.isArray(payload.tasks)) {
    return dayButtons(payload.tasks as DayTask[]);
  }
  // A letter's answer: sent or refused from here, changed on the page. A copy too long to read whole has no ✅.
  if (type === 'AgentMail' && typeof payload.mailDraftId === 'string' && UUID.test(payload.mailDraftId)) {
    const id = payload.mailDraftId.toLowerCase();
    return payload.sendable === true
      ? [[{ text: '✅ Yuborish', callback_data: `ml:y:${id}` }, { text: '❌ Kerak emas', callback_data: `ml:n:${id}` }]]
      : null;
  }
  // 0119: one row per prixod the VED is asked about, ✅ with its number, ❌
  // beside it. Only rows the parser will accept are drawn — an unparsed
  // callback is answered by nobody and spins for fifteen seconds (#939).
  if (type === 'CalcLinkAsk' && Array.isArray(payload.asks)) {
    const rows = (payload.asks as { receiptId?: unknown; req8?: unknown; number?: unknown }[])
      .filter(
        (ask): ask is { receiptId: string; req8: string; number?: unknown } =>
          typeof ask.receiptId === 'string' &&
          /^[0-9a-f-]{36}$/.test(ask.receiptId) &&
          typeof ask.req8 === 'string' &&
          /^[0-9a-f]{8}$/.test(ask.req8),
      )
      .slice(0, LINK_ASK_BUTTONS)
      .map((ask) => [
        {
          text: `✅ ${typeof ask.number === 'string' && ask.number ? ask.number : 'Prixod'}`.slice(0, 40),
          callback_data: `cl:1:${ask.receiptId}:${ask.req8}`,
        },
        { text: '❌', callback_data: `cl:0:${ask.receiptId}:${ask.req8}` },
      ]);
    return rows.length > 0 ? rows : null;
  }
  // The machine's answer about a request still open (docs/SAKKIZ-R3.md
  // §10.2.5, his proposal 2): «➕» opens the add collection on THAT request.
  // `add` is decided by the worker (`addFor`) — never on a closed request's
  // sentence — and only a uuid reaches `ca:`, the one shape the parser takes.
  if (type === 'CalcPrefilled' && payload.add === true && typeof payload.requestId === 'string' && UUID.test(payload.requestId)) {
    return [[{ text: '➕ Shu so‘rovga qo‘shish', callback_data: `ca:${payload.requestId.toLowerCase()}` }]];
  }
  // The questions' own messages (0182): one prixod, or the morning's list with a button for each.
  if (type === 'ReceiptQuestions') {
    // The client's own answer (0183): one press confirms it.
    if (typeof payload.receiptId === 'string' && UUID.test(payload.receiptId)) {
      const id = payload.receiptId.toLowerCase();
      const all = { text: RECEIPT_ASK_BUTTON, callback_data: `pq:o:${id}` };
      if (payload.clientSaid === 'ours' || payload.clientSaid === 'client') {
        return [[{ text: '✅ Tasdiqlash', callback_data: `pq:${payload.clientSaid === 'ours' ? 'cu' : 'cc'}:${id}` }], [all]];
      }
      if (payload.invoiceOffer === true) {
        return [
          [{ text: '✅ Invoys, qabul', callback_data: `pq:ia:${id}` }, { text: '❌ Invoys emas', callback_data: `pq:ix:${id}` }],
          [all],
        ];
      }
    }
    if (payload.ask === true && typeof payload.receiptId === 'string' && UUID.test(payload.receiptId)) {
      return [[{ text: RECEIPT_ASK_BUTTON, callback_data: `pq:o:${payload.receiptId.toLowerCase()}` }]];
    }
    const asks = (Array.isArray(payload.asks) ? (payload.asks as { receiptId?: unknown; label?: unknown }[]) : []).filter(
      (one): one is { receiptId: string; label?: unknown } => typeof one?.receiptId === 'string' && UUID.test(one.receiptId),
    );
    return asks.length > 0
      ? asks.map((one) => [{ text: `📝 ${String(one.label ?? '')}`.slice(0, 40), callback_data: `pq:o:${one.receiptId.toLowerCase()}` }])
      : null;
  }
  // «Prixod keldi» (0146, receipt-arrival.ts): the first of its two buttons —
  // the second is the card link the drain lifts into «🔗 Bitim biriktirish».
  // Keyed on the row being the NEW message (`dealState`), so a prixod message
  // written before the fold keeps the keyboard it never had; lowercased,
  // because that is the only shape the parser takes.
  // 0153: a row that carries the bitimsiz state gets «🧮 Hisoblatish» on its OWN
  // row after 📎 — a URL to the send page (never a callback, #939), only where a
  // calculation is the answer (`arrivalWantsHisob`) and only to an https origin.
  if (isReceiptArrival(type, payload) && typeof payload.receiptId === 'string' && UUID.test(payload.receiptId)) {
    const id = payload.receiptId.toLowerCase();
    // The questions first (0182): the seller answers them where the cargo is announced.
    const rows: BotButton[][] = [
      [{ text: RECEIPT_ASK_BUTTON, callback_data: `pq:o:${id}` }],
      [{ text: RECEIPT_FILES_BUTTON, callback_data: `pf:${id}` }],
    ];
    const origin = httpsOrigin(process.env.APP_URL);
    if (origin && arrivalWantsHisob(type, payload)) {
      rows.push([{ text: RECEIPT_HISOB_BUTTON, url: `${origin}${receiptHisobPath(id)}` }]);
    }
    return rows;
  }
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The AI sotuvchi's cards (0138). A draft card draws its four controls only
 * while the draft is live, and ✅ only when the policy found nothing (leak-3)
 * — with the digest of what the card shows. After he answered a question the
 * agent asked him, the card offers to remember the answer. Wherever the words
 * on the card are the machine's (payload `teach`, spec SPEC-P1-v2 §3.1) it
 * offers «📝 Tuzatish» — live or not: a reply that went, the «remember» card.
 * Every row drawn is one `parseCallback` accepts (#939: an unparsed press
 * spins for 15 s).
 */
function agentButtons(type: string, payload: Record<string, unknown>): BotButton[][] | null {
  const id = typeof payload.draftId === 'string' && UUID.test(payload.draftId) ? payload.draftId : null;
  if (type === 'AgentDraft' && id) {
    // «📝 Tuzatish»: he tells the AI where it was wrong (0148). Its own row on every card that carries it.
    const teach: BotButton[][] = payload.teach === true ? [[{ text: '📝 Tuzatish', callback_data: `ag:l:${id}` }]] : [];
    if (payload.kbAsk === true) {
      return [...keepAnswerRow(id), ...teach];
    }
    if (payload.live !== true) {
      // A reply he approved himself, as the machine wrote it: nothing left to press but the lesson.
      if (payload.autoSent !== true) return teach.length > 0 ? teach : null;
      // A reply «o'zi yuborish» pressed (0145): while it has not left, ❌ takes it back and 🙋 takes the chat
      // (payload `autoCancel`); «👎 Xato edi» once — then none.
      const rows: BotButton[][] = [];
      if (payload.autoCancel === true) {
        rows.push([
          { text: '❌ Bekor qilish', callback_data: `ag:r:${id}` },
          { text: '🙋 Suhbat meniki', callback_data: `ag:h:${id}` },
        ]);
      }
      if (payload.autoBad !== true) rows.push([{ text: '👎 Xato edi', callback_data: `ag:f:${id}` }]);
      rows.push(...teach);
      return rows.length > 0 ? rows : null;
    }
    const digest = typeof payload.digest === 'string' && /^[0-9a-f]{8}$/.test(payload.digest) ? payload.digest : null;
    const send = payload.blocked !== true && digest ? digest : null;
    const lastRow: BotButton[] = [{ text: '❌ Kerak emas', callback_data: `ag:r:${id}` }, { text: '🙋 Suhbat meniki', callback_data: `ag:h:${id}` }];
    // His own word for it (2026-10-29): «O‘zim yozaman» read as «I will answer the customer myself». Not on a copy that
    // hides the price from its reader (payload `noEdit`, stage 1b): that press is only ever refused, as on the page.
    const edit: BotButton[] = payload.noEdit === true ? [] : [{ text: '✏️ O‘zgartirish', callback_data: `ag:e:${id}` }];
    // Such a copy of a blocked card has nothing for its first row: a row with no button in it is not sent.
    const drawn = (rows: BotButton[][]) => rows.filter((r) => r.length > 0);
    // «O'zi yuborish» counting down (0145, payload `autoAt`): ⏸ first — the press that keeps the reply his —
    // then the same ✅ with its digest, named for what it does now. A card with no ✅ never counts down.
    if (typeof payload.autoAt === 'string' && payload.autoAt !== '') {
      const first: BotButton[] = [{ text: '⏸ To‘xtat', callback_data: `ag:a:${id}` }];
      if (send) first.push({ text: '✅ Hozir yubor', callback_data: `ag:s:${id}:${send}` });
      return drawn([first, edit, ...teach, lastRow]);
    }
    const first: BotButton[] = [];
    if (send) first.push({ text: '✅ Yuborish', callback_data: `ag:s:${id}:${send}` });
    first.push(...edit);
    // A question the AI raised itself (payload `ask`, spec SPEC-P1-v2 §2.2): he answers the FACT and the AI writes
    // the customer's words — never under a question a forcing rule put to him (rail's price, the flight's address).
    if (payload.ask === true) return drawn([[{ text: '✍️ Savolga javob', callback_data: `ag:j:${id}` }], first, ...teach, lastRow]);
    return drawn([first, ...teach, lastRow]);
  }
  // The AI's question to a person (stage 1b P2, `agent/case-card.ts`): «✍️ Javob yozish» arms the one-text wait his
  // answer arrives in, «🙋 Suhbat meniki» takes the chat — both only while the case waits (payload `live`); an
  // answered, closed or expired card keeps its link alone. The case's id lowercased: the parser's only shape.
  if (type === 'AgentCase' && payload.takeoverId !== undefined) {
    // A chat somebody took with 🙋 (stage 3a, `agent/takeover.ts`): the card that stays gives it back; the question at
    // the end of the 24 hours has two answers. The id is the LEDGER ROW's, never the chat's.
    const id = typeof payload.takeoverId === 'string' && UUID.test(payload.takeoverId) ? payload.takeoverId.toLowerCase() : null;
    if (!id || payload.live !== true) return null;
    return payload.takeoverStage === 'ask'
      ? [
          [
            { text: '🤖 Ha, davom etsin', callback_data: `aq:gb:${id}` },
            { text: '🙋 Yana 24 soat', callback_data: `aq:ex:${id}` },
          ],
        ]
      : [[{ text: '🤖 AI davom etsin', callback_data: `aq:gb:${id}` }]];
  }
  if (type === 'AgentCase') {
    // «Kod ochildi, xabar yetmadi» (stage 1c, `agent/open-code.ts alarmLostCodes`): one press sends what is missing.
    if (typeof payload.resendActId === 'string' && UUID.test(payload.resendActId)) {
      return [[{ text: '🔁 Qayta yuborish', callback_data: `ag:d:${payload.resendActId.toLowerCase()}` }]];
    }
    // A code the AI's number opened (stage 5): taken back, called right, or — standing without cargo — closed or kept.
    const opened = payload.codeOpen as { id?: unknown; kind?: unknown } | null | undefined;
    if (opened && typeof opened.id === 'string' && UUID.test(opened.id)) {
      const id = opened.id.toLowerCase();
      if (opened.kind === 'idle') {
        return [
          [
            { text: 'Yopish', callback_data: `aq:ky:${id}` },
            { text: 'Tursin', callback_data: `aq:kn:${id}` },
          ],
        ];
      }
      return [
        [{ text: '✖ Bekor qilish va mijozga aytish', callback_data: `aq:kt:${id}` }],
        [{ text: '✖ Bekor qilish (o‘zim yozaman)', callback_data: `aq:kw:${id}` }],
        ...(opened.kind === 'opened' ? [[{ text: '👍 To‘g‘ri', callback_data: `aq:kr:${id}` }]] : []),
      ];
    }
    const caseId = typeof payload.caseId === 'string' && UUID.test(payload.caseId) ? payload.caseId.toLowerCase() : null;
    if (!caseId) return null;
    // A colleague's answer carried to the customer (stage 3a): whoever approves knowledge may keep it — the draft
    // card's own three presses, by the reply that carried it.
    if (payload.live !== true && typeof payload.kb === 'string' && UUID.test(payload.kb)) return keepAnswerRow(payload.kb.toLowerCase());
    if (payload.live !== true) return null;
    // A colleague the question was put to (stage 3a): he answers it or gives it back — the chat is not his to take.
    if (payload.colleague === true) {
      // His own customer: he may also call him — the case becomes his task (stage 3a P4).
      if (payload.seller === true) {
        return [
          [
            { text: '✍️ Javob yozish', callback_data: `ag:i:${caseId}` },
            { text: '📞 O‘zim bog‘lanaman', callback_data: `aq:sc:${caseId}` },
          ],
          [{ text: '↪️ Meniki emas', callback_data: `aq:nm:${caseId}` }],
        ];
      }
      return [
        [
          { text: '✍️ Javob yozish', callback_data: `ag:i:${caseId}` },
          { text: '↪️ Meniki emas', callback_data: `aq:nm:${caseId}` },
        ],
      ];
    }
    // A complaint is closed, not answered (stage 3a P5): the pair settle it with the customer themselves.
    if (payload.complaint === true) {
      return [
        [
          { text: '🙋 Suhbat meniki', callback_data: `ag:m:${caseId}` },
          { text: '✅ Yopildi', callback_data: `aq:cx:${caseId}` },
        ],
      ];
    }
    // A hand-over nobody could be given (stage 3a P3): the pair do it themselves and say so.
    if (payload.closable === true) {
      return [
        [
          { text: '🙋 Suhbat meniki', callback_data: `ag:m:${caseId}` },
          { text: '✅ Yopildi', callback_data: `aq:cx:${caseId}` },
        ],
      ];
    }
    if (payload.noAnswer === true) return [[{ text: '🙋 Suhbat meniki', callback_data: `ag:m:${caseId}` }]];
    // «Kod ochish» (stage 1c): the press opens the code. A phone that already has a client offers him first, and
    // «baribir yangi» names the list its presser saw — another duplicate since is asked again (`chooseClient`).
    if (payload.act !== undefined && payload.act !== null) {
      const act = payload.act as { id?: unknown; dups?: unknown; dupTail?: unknown };
      if (typeof act.id !== 'string' || !UUID.test(act.id)) return null;
      const actId = act.id.toLowerCase();
      const tail8 = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f]{8}$/.test(t);
      const dups = (Array.isArray(act.dups) ? (act.dups as { tail?: unknown; code?: unknown }[]) : []).filter((d) => tail8(d.tail));
      const last = [
        { text: '✖ Yo‘q', callback_data: `ag:q:${actId}` },
        { text: '🙋 Suhbat meniki', callback_data: `ag:m:${caseId}` },
      ];
      if (!tail8(act.dupTail)) return [[{ text: '✅ Kod ochish', callback_data: `ag:o:${actId}` }], last];
      return [
        ...dups.map((d) => [{ text: `🔗 ${String(d.code)} ga biriktirish`, callback_data: `ag:w:${actId}:${String(d.tail)}` }]),
        [{ text: '🆕 Baribir yangi kod', callback_data: `ag:o:${actId}:${act.dupTail}` }],
        last,
      ];
    }
    // Stage 6: a discount asked for — `da` / `db` the first and the second percent of the case, `dn` «Yo'q».
    const raw = (payload.discount as { pcts?: unknown } | null | undefined)?.pcts;
    const pcts = Array.isArray(raw) ? raw.filter((p): p is number => typeof p === 'number').slice(0, 2) : [];
    const discount =
      pcts.length === 0
        ? []
        : [
            [
              ...pcts.map((p, i) => ({ text: `${p} %`, callback_data: `aq:${i === 0 ? 'da' : 'db'}:${caseId}` })),
              { text: '✖ Yo‘q', callback_data: `aq:dn:${caseId}` },
            ],
          ];
    return [
      ...discount,
      [
        { text: '✍️ Javob yozish', callback_data: `ag:i:${caseId}` },
        { text: '🙋 Suhbat meniki', callback_data: `ag:m:${caseId}` },
      ],
    ];
  }
  // A signal's one press (stage 3a): it leaves the inbox of everybody it was sent to.
  if (type === 'AgentSignal') {
    const signalId = typeof payload.signalId === 'string' && UUID.test(payload.signalId) ? payload.signalId.toLowerCase() : null;
    return signalId && payload.ackable === true ? [[{ text: '✅ Tekshirdim', callback_data: `aq:ak:${signalId}` }]] : null;
  }
  // The morning line of a day the bot greets on (stage 8): one press holds the whole day's list back.
  if (type === 'AgentMorning') {
    const planId = typeof payload.firstPlanId === 'string' && UUID.test(payload.firstPlanId) ? payload.firstPlanId.toLowerCase() : null;
    return planId ? [[{ text: '⏸ Bugun o‘zi yozmasin', callback_data: `aq:fd:${planId}` }]] : null;
  }
  // The website table's 14-day notice (0148, spec §1.6): «✅ Tarif to'g'ri» vouches for the column it was sent with.
  if (type === 'AgentTariffNotice') {
    const holder = typeof payload.holderId === 'string' && UUID.test(payload.holderId) ? payload.holderId : null;
    const stamp = typeof payload.fingerprint === 'string' && /^[0-9a-f]{8}$/.test(payload.fingerprint) ? payload.fingerprint : null;
    return holder && stamp ? [[{ text: '✅ Tarif to‘g‘ri', callback_data: `ag:t:${holder}:${stamp}` }]] : null;
  }
  const requestId = typeof payload.requestId === 'string' && UUID.test(payload.requestId) ? payload.requestId : null;
  // A purged answer card (`live: false`) offers no price: its link went with the chat.
  if (type === 'AgentCalcAnswered' && requestId && payload.priceable === true && payload.live !== false) {
    return [[{ text: '💵 Narx yozaman', callback_data: `ag:p:${requestId}` }]];
  }
  const ruleId = typeof payload.ruleId === 'string' && UUID.test(payload.ruleId) ? payload.ruleId : null;
  // A stranger or echo card that was answered is closed (`live: false`): its
  // buttons would be a second decision about a chat already decided (I1).
  if ((type === 'AgentStranger' || type === 'AgentCodeEcho') && payload.live === false) return null;
  if (type === 'AgentStranger' && ruleId) {
    return [
      [
        { text: '🆕 Yangi lid', callback_data: `ag:n:${ruleId}` },
        { text: '👤 Mijoz — kod', callback_data: `ag:k:${ruleId}` },
      ],
      [{ text: '🚫 Shaxsiy', callback_data: `ag:x:${ruleId}` }],
    ];
  }
  if (type === 'AgentCodeEcho' && ruleId && typeof payload.clientId === 'string' && UUID.test(payload.clientId)) {
    // Both buttons carry the ECHOED client's id TAIL (the random end — a v7 id's
    // head is its clock, shared by rows minted the same minute): a second code
    // typed later re-points the chat, and this older card must neither confirm
    // the newer one nor take it back.
    const tail = payload.clientId.slice(-8).toLowerCase();
    return [[{ text: '✅ Ha, shu mijoz', callback_data: `ag:c:${ruleId}:${tail}` }, { text: '↩ Yo‘q', callback_data: `ag:b:${ruleId}:${tail}` }]];
  }
  return null;
}

export type CallbackButton = { text: string; callback_data: string };
export type UrlButton = { text: string; url: string };
export type BotButton = CallbackButton | UrlButton;

/**
 * The assignee's buttons, by where the task came from (spec §2, review
 * telegram-mechanics-20/21) — read off the payload contract
 * (`taskButtonPayload`), because this function is pure and cannot ask the
 * row:
 *
 *   hand / NULL     [👀 Qabul qildim] [✅ Bajarildi] / [⏰ Muddatni surish] [💬 Savol]
 *   calc, bound     [❓ Sotuvchidan so‘rash] — a question to the seller under
 *                   that calculation (E3 a), never a task action; the URL row
 *                   the drain lifts off the 🔗 line stays beside it
 *   calc, unbound   [✅ Bajarildi] — a release ghost or a closed job closes normally
 *   calc_return     [👀] [✅] / [💬]
 *   promise         [👀] [✅] / [💬] — no ⏰: the date IS the client's promise
 *   automation      [✅] [⏰] — the author wrote a rule, not this task: no 👀,
 *                   no 💬 to somebody who knows nothing about it
 *   agent           [👀] [✅] / [⏰] — the AI handed the customer over (stage
 *                   3a): the pair wants to know it was taken, and a 💬 would
 *                   go to the AI's own account, where nobody reads it
 *
 * 👀 is gone once accepted, ⏰ on a repeating task (it would move the
 * series). Every press is re-checked on the server: a payload queued before
 * this round has no origin and reads as hand.
 */
export function assigneeButtons(taskId: string, payload: Record<string, unknown>): BotButton[][] | null {
  const origin = typeof payload.origin === 'string' ? payload.origin : null;
  if (origin === 'calc') {
    return payload.bound === true
      ? [[{ text: ASK_SELLER_BUTTON, callback_data: 'jy' }]]
      : [[{ text: '✅ Bajarildi', callback_data: `t:${taskId}` }]];
  }
  const accept = payload.accepted !== true && origin !== 'automation';
  const wait = payload.repeats !== true && origin !== 'promise' && origin !== 'calc_return';
  const ask = origin !== 'automation' && origin !== 'agent';
  const first: BotButton[] = [
    ...(accept ? [{ text: '👀 Qabul qildim', callback_data: `tk:${taskId}` }] : []),
    { text: '✅ Bajarildi', callback_data: `t:${taskId}` },
  ];
  const second: BotButton[] = [
    ...(wait ? [{ text: '⏰ Muddatni surish', callback_data: `tw:${taskId}` }] : []),
    ...(ask ? [{ text: '💬 Savol', callback_data: `tq:${taskId}` }] : []),
  ];
  return second.length > 0 ? [first, second] : [first];
}

/** ⏰'s choices, as the reply under the press. */
export function postponeKeyboard(taskId: string): CallbackButton[][] {
  return [
    [
      { text: 'Ertaga', callback_data: `tp:e:${taskId}` },
      { text: 'Indinga', callback_data: `tp:i:${taskId}` },
    ],
    [
      { text: '1 haftaga', callback_data: `tp:w:${taskId}` },
      { text: '📅 Sana yozish', callback_data: `tp:s:${taskId}` },
    ],
  ];
}

/** How many prixods one «Bu prixodlar hisobingizga tegishlimi?» carries buttons for. */
export const LINK_ASK_BUTTONS = 5;

/**
 * Which prixod a pressed «tegishlimi?» row was about — the receipt number on
 * its ✅ button, read off the keyboard BEFORE the row is removed. The row is
 * the only place the message named it; without this, three presses leave
 * three anonymous verdicts under a list whose rows have gone.
 */
export function pressedLinkAskLabel(markup: unknown, data: string): string | null {
  const rows = (markup as { inline_keyboard?: { text?: string; callback_data?: string }[][] })?.inline_keyboard ?? [];
  const row = rows.find((r) => r.some((button) => button.callback_data === data));
  const label = row?.find((button) => button.callback_data?.startsWith('cl:1:'))?.text ?? '';
  const number = label.replace(/^✅\s*/u, '').trim();
  return number || null;
}

/**
 * Settle one row of a «tegishlimi?» message (0119): the text keeps what it
 * said and gains the answer, NAMED — «✅ Tasdiqlandi — R-00123»; the pressed
 * row goes, every other row and any link row stay — `withoutCallback` takes
 * out exactly the row it names.
 */
export async function settleLinkAskRow(
  chatId: bigint,
  origin: { messageId: number; text: string; markup: unknown },
  data: string,
  line: string,
): Promise<void> {
  const number = pressedLinkAskLabel(origin.markup, data);
  const res = await editText({
    chatId,
    messageId: origin.messageId,
    html: appendLine(staffTextHtml(origin.text, 'CalcLinkAsk'), number ? `${line} — ${number}` : line),
    replyMarkup: keyboardOf(withoutCallback(origin.markup, data)),
  });
  if (!res.ok) logger.warn({ description: res.description }, 'calc link ask not updated');
}

/** A task a day list offers to close — its id and the words on the button. */
export interface DayTask {
  id: string;
  title: string;
  /**
   * The OPEN calc request this task carries the clock of, when it does
   * (telegram-mechanics-3): such a row is a link to the job's screen, never a
   * «✅» — a VED's calc jobs are priority 1 and timed, so they head the list,
   * and every press on them was a refusal.
   */
  calc?: string | null;
}

/** How many «✅» buttons a day list carries — one number, the digest's. */
export { DAY_BUTTONS };

/**
 * «✅ <title>» per task, one per row, overdue first (the caller's order).
 *
 * A NEW prefix, `tb:`, and not the task message's `t:`: the press on a list
 * must shrink the list (remove that one row) where the press on a task's own
 * message closes the message — and the handler learns which from the button
 * itself. Null when there is nothing to offer, so the caller sends no empty
 * keyboard (Telegram refuses one).
 */
export function dayButtons(
  tasks: DayTask[],
  appUrl: string | null | undefined = process.env.APP_URL,
): BotButton[][] | null {
  // A URL button only to an https origin: Telegram refuses anything else, and
  // a refused keyboard takes the whole message with it (staff-html's rule, and
  // its one test — `httpsOrigin`).
  const base = httpsOrigin(appUrl);
  const rows: BotButton[][] = [];
  for (const task of tasks) {
    if (rows.length >= DAY_BUTTONS) break;
    if (typeof task?.id !== 'string' || !/^[0-9a-f-]{36}$/.test(task.id)) continue;
    const label = buttonLabel(String(task.title ?? ''), 'Vazifa');
    if (typeof task.calc === 'string' && task.calc) {
      if (base && /^[0-9a-f-]{36}$/.test(task.calc)) {
        rows.push([{ text: `🧮 ${label}`, url: `${base}/hisoblash/${task.calc}` }]);
      }
      continue;
    }
    rows.push([{ text: `✅ ${label}`, callback_data: `tb:${task.id}` }]);
  }
  return rows.length > 0 ? rows : null;
}

// ---------------------------------------------------------------------------
// Two-step task completion: the button asks for the result, the next text
// message delivers it. In-memory with a TTL — single-process polling, same
// as the web connect flow's pending logins.
// ---------------------------------------------------------------------------

const PENDING_TTL_MS = 10 * 60_000;

/**
 * The message the «✅» was pressed on — what the close rewrites once the
 * result arrives (round C). Pressing changes NOTHING on it: the task is not
 * closed until the result is typed, and a message that said «Yopildi» while
 * the prompt was still waiting would be the lie this replaces.
 */
export interface PressedMessage {
  messageId: number;
  /** The message's plain text as Telegram holds it (callbackQuery.message). */
  text: string;
  /** Its keyboard at the moment of the press. */
  markup: unknown;
  kind: 'single' | 'list';
}

/**
 * What the next typed text IS, for a chat that pressed a task button
 * (docs/TELEGRAM-TOPSHIRIQ.md §4): the result of «✅ Bajarildi», the
 * assignee's «💬 Savol», the author's «💬 Javob berish», or a date typed
 * after «⏰ → 📅 Sana yozish» (telegram-mechanics-14). ONE map behind ONE
 * reader (`takeTaskPending`) — a second map for any of them would either
 * collide with the single-capture fence or sit below it and have the typed
 * date eaten as a result.
 */
export type PendingKind = 'result' | 'question' | 'answer' | 'reschedule' | 'reply';

export interface PendingTask {
  taskId: string;
  kind: PendingKind;
  /**
   * Was `origin` until 0124 gave a TASK an origin of its own (tasks/service.ts:
   * where the task came from). This is the MESSAGE the button was pressed on,
   * and two meanings under one name in one file read as one thing.
   */
  pressed: PressedMessage | null;
  /** The «write the result» prompt itself, whose «✅ Natijasiz» goes once used. */
  promptMessageId?: number | null;
  /**
   * A `'reply'` wait (the thread's «💬 Javob yozish»): the bot message the
   * press was on — the thread the next text lands in. `taskId` is then ''
   * (no task uuid is empty, so `takeTaskPendingFor` can never match it).
   */
  replyToMessageId?: number | null;
}

/*
 * The one wait, durable (0130, Q5 a): memory is still the reader, behind
 * `waits.ts`, which writes every arm and drop through to the table so a
 * deploy no longer forgets what the person was asked. A wait exists only once
 * its prompt is on the screen — every arm site sends the prompt FIRST and
 * passes the prompt's own `date` as `armedAt`.
 */

/** The text ladder's verdict: a BACKLOG text dated before the prompt is «early» and does not answer it. */
function textVerdict(entry: { armedAt: number; expiresAt: number }, atSec: number) {
  return waitVerdict(entry, atSec, isBacklog(atSec));
}

export function noteTaskPending(
  chatId: bigint,
  taskId: string,
  pressed: PressedMessage | null = null,
  kind: PendingKind = 'result',
  opts: { promptMessageId?: number | null; armedAt?: number } = {},
): void {
  armWait<PendingTask>(
    chatId,
    'task',
    { taskId, kind, pressed, promptMessageId: opts.promptMessageId ?? null, replyToMessageId: null },
    PENDING_TTL_MS,
    opts.armedAt ?? nowSec(),
    // The SAME target re-armed (a press handled twice, a second tap of a
    // button whose first was handled before the outage) keeps the earliest
    // prompt's time: the answer to the first prompt is never «early».
    (prev) => prev.taskId === taskId && prev.kind === kind,
  );
}

/**
 * «💬 Javob yozish» pressed: the next text is a reply to `replyToMessageId`.
 * In the SAME wait as every other — the one-map law: a second map would
 * collide with the single-capture fence — so it replaces whatever was armed,
 * exactly as `tq:` does.
 */
export function noteReplyPending(chatId: bigint, replyToMessageId: number, opts: { armedAt?: number } = {}): void {
  armWait<PendingTask>(
    chatId,
    'task',
    { taskId: '', kind: 'reply', pressed: null, promptMessageId: null, replyToMessageId },
    PENDING_TTL_MS,
    opts.armedAt ?? nowSec(),
    (prev) => prev.kind === 'reply' && prev.replyToMessageId === replyToMessageId,
  );
}

/**
 * A PEEK at the armed wait, when a message dated `atSec` would answer it.
 * Never deletes: only `takeTaskPending`, `takeTaskPendingFor` and
 * `dropTaskPending` change the wait.
 */
export function peekTaskPending(chatId: bigint, atSec: number = nowSec()): PendingTask | null {
  const entry = readWait<PendingTask>(chatId, 'task');
  if (!entry || textVerdict(entry, atSec) !== 'answers') return null;
  return pendingOf(entry.payload);
}

/**
 * The reply door's question (judge Q5H-3): the armed wait and how a message
 * dated `atSec` relates to it. An EARLY wait guards exactly like an armed one
 * — a backlog swipe-reply to the copy whose ✅ was pressed during the outage
 * must not become a question to the giver carrying the result text.
 */
export function peekTaskPendingAny(
  chatId: bigint,
  atSec: number,
): { pending: PendingTask; verdict: 'answers' | 'early' } | null {
  const entry = readWait<PendingTask>(chatId, 'task');
  if (!entry) return null;
  const verdict = textVerdict(entry, atSec);
  return verdict === 'expired' ? null : { pending: pendingOf(entry.payload), verdict };
}

/**
 * The text ladder's ONE door to a waiting answer. Deletes on read — which is
 * exactly why every keyboard label and every collector sits ABOVE its caller.
 * `atSec` is the MESSAGE's date: «answers» takes it, «expired» drops it, and
 * «early» (a backlog text written before the prompt existed) leaves the wait
 * armed — its prompt is on the screen, the real answer is still to come.
 */
export function takeTaskPending(chatId: bigint, atSec: number = nowSec()): PendingTask | null {
  const entry = readWait<PendingTask>(chatId, 'task');
  if (!entry) return null;
  const verdict = textVerdict(entry, atSec);
  if (verdict === 'early') return null;
  dropWait(chatId, 'task');
  return verdict === 'answers' ? pendingOf(entry.payload) : null;
}

/** A press on its own task's prompt older than this finds nothing — the hydrate's own bound. */
const PRESS_WAIT_MAX_S = WAIT_REACH_S;

/**
 * «✅ Natijasiz»'s door, NAMED and second on purpose (telegram-mechanics-13):
 * the press is on the PROMPT, but what it closes is the ORIGINAL message,
 * whose id, text and markup only the wait holds. It takes the wait only when
 * the wait is for THAT task — so a later «GS777» is a lookup again and not
 * the result of a task that is already closed.
 *
 * Neither «early» nor the TTL (judges TG-10/T17): the taskId match is the
 * proof — attached to its prompt, a press cannot precede it, and a local
 * clock ahead of Telegram's cannot misread it.
 */
export function takeTaskPendingFor(chatId: bigint, taskId: string): PendingTask | null {
  const entry = readWait<PendingTask>(chatId, 'task');
  if (!entry || entry.payload.taskId !== taskId) return null;
  dropWait(chatId, 'task');
  return nowSec() - entry.armedAt > PRESS_WAIT_MAX_S ? null : pendingOf(entry.payload);
}

/** Starting a task draft discards a waiting answer (spec §3): a draft's text is never a result. */
export function dropTaskPending(chatId: bigint): void {
  dropWait(chatId, 'task');
}

function pendingOf(entry: PendingTask): PendingTask {
  return {
    taskId: entry.taskId,
    kind: entry.kind,
    pressed: entry.pressed ?? null,
    promptMessageId: entry.promptMessageId ?? null,
    // Rebuilt field by field — a field not copied here arrives as nothing.
    replyToMessageId: entry.replyToMessageId ?? null,
  };
}

/**
 * The pressed message, once the task is closed (round C).
 *
 * A task's own message becomes its record: its text, «✅ Yopildi — <result>»
 * under it, the «Bajarildi» button gone and its «↗️ Ochish» kept. A LIST
 * («📋 Bugun», the morning digest) keeps its text and loses only that task's
 * row, so the next press on it is the next task. Both are edits, and both are
 * best-effort — Telegram will not edit a message older than 48 hours, and a
 * button that outlives its task only answers «allaqachon yopilgan».
 *
 * The markup and text are a SNAPSHOT from the press, up to ten minutes old,
 * and the after-commit retire is told to skip this message so the two edits
 * do not race (review tasks-3). So a list is redrawn from what STANDS — every
 * other `tb:` row whose task closed or moved in those minutes goes too, or
 * the snapshot brings back a ✅ the retire had just taken off — and a task's
 * own message that another door closed first is left alone: that door's
 * retire already wrote the real outcome on it, and «✅ Yopildi» over a
 * «🗑 Bekor qilindi» is a lie.
 */
export async function closeTaskMessage(
  chatId: bigint,
  pending: Pick<PendingTask, 'taskId' | 'pressed'>,
  result: string,
  outcome: 'done' | 'already_closed',
): Promise<void> {
  const pressed = pending.pressed;
  if (!pressed) return;
  if (pressed.kind !== 'list' && outcome === 'already_closed') return;
  const res =
    pressed.kind === 'list'
      ? await editMarkup({
          chatId,
          messageId: pressed.messageId,
          replyMarkup: keyboardOf(
            await listRowsStanding(chatId, withoutCallback(pressed.markup, `tb:${pending.taskId}`)),
          ),
        })
      : await editText({
          chatId,
          messageId: pressed.messageId,
          html: appendLine(
            staffTextHtml(pressed.text, 'TaskAssigned'),
            result ? `✅ Yopildi — ${result}` : '✅ Yopildi',
          ),
          replyMarkup: keyboardOf(urlRowsOf(pressed.markup)),
        });
  if (!res.ok) logger.warn({ description: res.description }, 'task message not updated');
}

/**
 * A day list's rows as they stand NOW: a `tb:` row stays while its task is
 * open and still this chat's person's (the digest is their own list — the
 * retire's rule, review tasks-4); every other row (a link, the 🧮 to a job)
 * is kept as it was. ONE query over the ids the markup names.
 */
async function listRowsStanding(chatId: bigint, rows: InlineRows): Promise<InlineRows> {
  const idOf = (row: InlineRows[number]) => {
    for (const button of row) {
      const m = typeof button.callback_data === 'string' ? /^tb:([0-9a-f-]{36})$/.exec(button.callback_data) : null;
      if (m) return m[1]!;
    }
    return null;
  };
  const ids = [...new Set(rows.map(idOf).filter((id): id is string => id !== null))];
  if (ids.length === 0) return rows;
  const staff = await staffForChat(chatId);
  if (!staff) return rows.filter((row) => idOf(row) === null);
  const open = (await db.execute(sql`
    SELECT id FROM tasks
     WHERE id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
       AND status = 'open' AND assignee_id = ${staff.id}`)) as unknown as { id: string }[];
  const standing = new Set(open.map((row) => row.id));
  return rows.filter((row) => {
    const id = idOf(row);
    return id === null || standing.has(id);
  });
}

type InlineRows = ReturnType<typeof withoutCallback>;

/**
 * Settle the advert-lead push a «📞 Bog'landim» was pressed on (0113): the
 * text keeps what it said and gains who reached the lead; the pressed button
 * goes and the «↗️ Ochish» link row STAYS — an edit must never leave a
 * message with less to open than it had (`urlRowsOf`'s rule, via
 * `withoutCallback`, which removes exactly that one row).
 */
export async function closeLeadMessage(
  chatId: bigint,
  origin: { messageId: number; text: string; markup: unknown },
  leadId: string,
  line: string,
): Promise<void> {
  const res = await editText({
    chatId,
    messageId: origin.messageId,
    html: appendLine(staffTextHtml(origin.text, 'InboundLeadArrived'), line),
    replyMarkup: keyboardOf(withoutCallback(origin.markup, `lc:${leadId}`)),
  });
  if (!res.ok) logger.warn({ description: res.description }, 'lead message not updated');
}

/** Settle one copy of «Katta mijoz»: the question keeps its words and gains the answer; both buttons go, the link stays. */
export async function closeBigCustomerMessage(
  chatId: bigint,
  origin: { messageId: number; text: string; markup: unknown },
  signalId: string,
  line: string,
): Promise<void> {
  const left = withoutCallback({ inline_keyboard: withoutCallback(origin.markup, `bc:y:${signalId}`) }, `bc:n:${signalId}`);
  const res = await editText({
    chatId,
    messageId: origin.messageId,
    html: appendLine(staffTextHtml(origin.text, 'AgentSignal'), line),
    replyMarkup: keyboardOf(left),
  });
  if (!res.ok) logger.warn({ description: res.description }, 'big-customer message not updated');
}

/** Settle one copy of a letter's card: its words stay, the answer goes under them, and the two buttons go. */
export async function closeMailMessage(chatId: bigint, origin: { messageId: number; text: string; markup: unknown }, draftId: string, line: string, settled: boolean): Promise<void> {
  const left = settled
    ? withoutCallback({ inline_keyboard: withoutCallback(origin.markup, `ml:y:${draftId}`) }, `ml:n:${draftId}`)
    : ((origin.markup as { inline_keyboard?: ReturnType<typeof withoutCallback> } | undefined)?.inline_keyboard ?? []);
  const res = await editText({ chatId, messageId: origin.messageId, html: appendLine(staffTextHtml(origin.text, 'AgentMail'), line), replyMarkup: keyboardOf(left) });
  if (!res.ok) logger.warn({ description: res.description }, 'mail message not updated');
}

/**
 * «Hodim» pressed and the phone asked for — armed AFTER the prompt
 * (`askStaffPhone`), at the prompt's own date.
 */
export function noteStaffEntry(chatId: bigint, armedAt: number = nowSec()): void {
  armWait(chatId, 'staff_entry', {}, PENDING_TTL_MS, armedAt, () => true);
}

/**
 * Expiry only (judges TG-3/Q5H-8): a contact is the person's OWN number,
 * never «an unrelated text», and the one-time «📱» keyboard can be pressed
 * before the new prompt arrives.
 */
export function takeStaffEntry(chatId: bigint, atSec: number = nowSec()): boolean {
  const entry = readWait(chatId, 'staff_entry');
  if (!entry) return false;
  dropWait(chatId, 'staff_entry');
  return waitVerdict(entry, atSec, false) === 'answers';
}

/**
 * Forget an earlier «👨‍💼 Hodim» press — for a door that asks for the number
 * on the CABINET's behalf (`?start=mijoz`, review CUST-2): the contact it asks
 * for must not be taken by the staff handler first and refused as a stranger.
 */
export function dropStaffEntry(chatId: bigint): void {
  dropWait(chatId, 'staff_entry');
}

/** The grants alone — `userPermissions`, the one home of the join `actorGrants` reads. */
const permissionsOf = userPermissions;

/**
 * `getActor` for a chat instead of a session — the SAME three answers
 * (permissions union, warehouse scope from the roles COLUMN per #199/0049,
 * assigned warehouses), because a bot read that is wider than the screen's
 * read is a back door. Never invents an admin: no chat, no actor.
 */
export async function botActorFor(chatId: bigint): Promise<
  | (StaffChat & {
      permissions: Set<string>;
      roles: string[];
      warehouseScoped: boolean;
      warehouseIds: string[];
    })
  | null
> {
  const staff = await staffForChat(chatId);
  if (!staff) return null;
  // The role CODES ride along for the decisions made on a role rather than a
  // grant: whether the AI assistant's analyst tier opens (round 21's shape —
  // supervision breadth is super_admin/admin, not a permission) and whether
  // «📊 Holat» is this person's (the owner's evening summary). `actorGrants`
  // is `getActor`'s own body, so the chat is exactly the person on the screen.
  return { ...staff, ...(await actorGrants(staff.id)) };
}

/**
 * "Where is it?" from the bot. The wms lookup is reached by dynamic import —
 * platform never imports wms statically (the startBoss crossing).
 */
export async function lookupFromBot(
  chatId: bigint,
  query: string,
): Promise<{ text: string; mapClientCode?: string; phones?: string[] } | null> {
  const actor = await botActorFor(chatId);
  if (!actor) return null;
  const { botLookupAnswer } = await import('../../wms/bot/lookup');
  return botLookupAnswer(actor, query);
}

/**
 * Is «📊 Holat» this chat's? The ONE door (`readsOwnerSummary`: the super_admin
 * role and the company's money sight) asked by the keyboard, the command
 * menu and the handler alike. The predicate lives in wms and is reached by
 * dynamic import — platform never imports wms statically (the startBoss
 * crossing). False for a chat that is not a linked member of staff.
 */
export async function holatFor(chatId: bigint): Promise<boolean> {
  const actor = await botActorFor(chatId);
  if (!actor) return false;
  const { readsOwnerSummary } = await import('../../wms/reports/owner-summary-door');
  return readsOwnerSummary(actor);
}

/** Is «/aiquti» offered in this chat's menu? wms decides (`hasAgentInbox`); a failed question offers nothing. */
export async function aiQutiFor(chatId: bigint): Promise<boolean> {
  const actor = await botActorFor(chatId);
  if (!actor) return false;
  const { hasAgentInbox } = await import('../../wms/agent/bot-inbox');
  return hasAgentInbox(actor);
}

/** «/aiquti»: what the AI waits for from this person, in his own sight. Null for a chat that is nobody's of ours. */
export async function aiQutiFromBot(chatId: bigint): Promise<string | null> {
  const actor = await botActorFor(chatId);
  if (!actor) return null;
  const { agentInboxForBot } = await import('../../wms/agent/bot-inbox');
  return agentInboxForBot(actor);
}

/**
 * The evening summary for the chat that pressed «📊 Holat» — the door and the
 * compose in wms (`ownerSummaryForActor` asks it before a single figure is
 * read). `not_linked` for a stranger, `refused` for a member of staff the door
 * does not admit; the text for the owner, the same words the 20:00 push sends.
 */
export async function ownerSummaryFromBot(
  chatId: bigint,
): Promise<{ status: 'ok'; text: string } | { status: 'not_linked' | 'refused' }> {
  const actor = await botActorFor(chatId);
  if (!actor) return { status: 'not_linked' };
  const { ownerSummaryForActor } = await import('../../wms/reports/owner-summary');
  const summary = await ownerSummaryForActor(actor);
  return summary ? { status: 'ok', text: summary.text } : { status: 'refused' };
}

/**
 * A staff question the free paths could not answer, put to the AI assistant
 * under the chat's honest actor. Null when the chat is not a linked member of
 * staff — a customer's text must never reach the model or the question
 * ledger (their AI is the cabinet, and there deliberately is none).
 */
export async function assistantFromBot(
  chatId: bigint,
  question: string,
): Promise<import('../ai/assistant').AskOutcome | null> {
  const actor = await botActorFor(chatId);
  if (!actor) return null;
  const { askAssistant } = await import('../ai/assistant');
  return askAssistant({ actor, question, surface: 'bot' });
}

/**
 * The company's client-code prefix («GS»), as the customer readers
 * (`parseClientHint`, `looksLikeMaterial`) take it: a code is the COMPANY's
 * shape, not any letters before digits. Read once per handler call, on the
 * pool and never inside a transaction (#714). An unreadable setting answers
 * the shipped default and says so in the log — the reader still has a shape,
 * and the database being down fails the landing on its own anyway.
 */
export async function clientCodePrefix(): Promise<string> {
  try {
    return String((await getSetting('client_code_prefix')) ?? '').trim();
  } catch (err) {
    logger.warn({ err }, '[calc-intake] client_code_prefix unreadable — the default is used');
    return SETTING_DEFAULTS.client_code_prefix;
  }
}

/**
 * What the ✅ says about the landed request (as-built review DOORS-2,
 * DOORS-3) — read on the pool AFTER the landing committed, so BOTH senders
 * (the press, the sweep's resumed landing) say what the ROW says, which is
 * what the pass will do: the door the landing actually wrote (NULL when 0141
 * was not there yet, §0.4, or the read fails — today's words), and, on an
 * «🤖» request whose answer was queued, whether the pass will have a model
 * today (`aiCalcAvailable`, the one rule the table's closing read): with none
 * the table said «… so‘rov VED ga tushadi», and the ✅ must not say «AI
 * hisoblayapti» under it.
 */
async function landedWordsOf(
  requestId: string | null | undefined,
  replyQueued: boolean | undefined,
): Promise<{ door: 'plain' | 'ai' | null; aiAvailable: boolean; items: number | null }> {
  if (!requestId) return { door: null, aiAvailable: false, items: null };
  let door: 'plain' | 'ai' | null = null;
  try {
    const { requestIntakeDoor } = await import('../../wms/calc/intake-door');
    door = await requestIntakeDoor(requestId);
  } catch (err) {
    logger.warn({ err, requestId }, '[calc-intake] the landed request’s door not read — today’s words');
  }
  // The row's item count too (docs/FAYL-OQISH.md §1.3 b, zero-03): an «🤖»
  // request with no goods is never promised the AI's figure, and the count is
  // the ROW's — a retried landing's request was opened by an earlier press.
  let items: number | null = null;
  try {
    const [row] = await db.select({ items: calcRequests.itemCount }).from(calcRequests).where(eq(calcRequests.id, requestId)).limit(1);
    items = row ? row.items : null;
  } catch (err) {
    logger.warn({ err, requestId }, '[calc-intake] the landed request’s item count not read');
  }
  if (door !== 'ai' || replyQueued !== true) return { door, aiAvailable: false, items };
  try {
    const { aiCalcAvailable } = await import('../../wms/calc/ai-cost');
    return { door, aiAvailable: await aiCalcAvailable(), items };
  } catch (err) {
    logger.warn({ err }, '[calc-intake] AI availability unreadable — the ✅ promises no AI figure');
    return { door, aiAvailable: false, items };
  }
}

/**
 * Land a confirmed «Hisoblatish» on a card. Everything it decides — which
 * client the typed hint names, deal or lead, what the note says — lives in
 * wms and is tested there; this is the crossing.
 */
export async function landCollectedIntake(
  chatId: bigint,
  staffId: string,
  staffName: string,
): Promise<{
  kind: 'deal' | 'lead';
  id: string;
  label: string;
  /** The lead's owner (null on a deal) — what `landingLinkFor` asks the card door about. */
  leadOwnerId: string | null;
  queued?: boolean;
  requestId?: string | null;
  /** Why not, when it did not (audit A38) — the bot turns it into a sentence. */
  queueError?: string | null;
  /** Whether the machine's reply was queued — the ✅'s wording (judge concurrency-8). */
  replyQueued?: boolean;
  /** What the landing did — the ✅'s words (docs/UCH-BAND.md §7). */
  outcome?: string;
  /** On a lead about a colleague's client: whose client it is. */
  about?: { clientCode: string; sellerName: string | null } | null;
  /** The landed request's door as its ROW reads (`landedWordsOf`) — what the ✅ says. */
  door: 'plain' | 'ai' | null;
  /** On an «🤖» request whose answer was queued: whether the pass has a model today. */
  aiAvailable: boolean;
  /** The landed request's item count, as its row reads. */
  items?: number | null;
  /** The AI door's job landed for the VED alone, and the row says so (docs/FAYL-OQISH.md §1.3 b). */
  ved?: { reason: string; filesOnCard?: boolean } | null;
} | null> {
  const { activeIntake, collectionDoor, intakeClientLabel, typedCodesOwn } = await import('./calc-intake');
  const state = activeIntake(chatId);
  if (!state) return null;
  const intake = await import('../../wms/calc/intake');
  const { landIntake, resolveIntakeClient } = await import('../../wms/calc/intake-land');

  const hint = intake.parseClientHint(state.clientHintRaw, { prefix: await clientCodePrefix() });
  const client = hint ? await resolveIntakeClient(hint) : null;
  // The ONE home that decides how the job lands (docs/FAYL-OQISH.md §1.3 a,
  // door-aipass-home) — for the press and for the sweep's resume alike, from
  // the durable state: on the AI door's first or seeded collection, the press
  // that chose the VED (`landAs`), or a reading that is not whole (a row from
  // before the round carries no choice), lands with the «🧮» door. Its pass
  // then prepares the card for the VED and is silent toward the seller — the
  // existing machinery, no migration — and a later «➕» re-passes silently
  // too, so the AI figure the ⭐ rejected cannot come back through the add door
  // (door-ved-then-add).
  const door = collectionDoor(state);
  const rows = (state.facts.goods ?? []).length;
  const whole = aiReadingWhole(state, rows);
  const toVed = door === 'ai' && !state.amend && (state.landAs === 'ved' || !whole.whole);
  const vedOf = async () => {
    const { inputCutOfState } = await import('./calc-dialog');
    const inputCut = await inputCutOfState(state);
    return {
      reason: intake.vedLandingReason(state, whole, inputCut),
      note: intake.vedLandingNote(state, whole, inputCut, rows),
    };
  };
  const ved = toVed ? await vedOf() : null;
  const landed = await landIntake({
    // Which of the two doors collected it (docs/IKKI-ESHIK.md §0.1) — a
    // seeded collection its source's, NULL included (§0.3) — written on the
    // request for every later reader. ONE home for the collection's door
    // (`collectionDoor`, as-built review DOORS-3): a seeded one's is the
    // `seedDoor` its open read off the source's immutable row, the value its
    // chat words already followed — a second read here could fail and land a
    // plain chat's request as legacy, its estimate then sent to the seller.
    // A legacy source (every request before 0141, the card form's, the
    // thread's, the agent's) gives NULL: never «🤖» by the collection's flag,
    // which for a legacy source is only `openSeeded`'s «a customs section».
    intakeDoor: toVed ? 'plain' : door,
    // A person's collection, never the AI seller's machine press (SPEC-P2-v2 §1.8): the stage moves as it always did.
    machine: false,
    // The record stays honest (§1.3 a): the card says the AI door collected
    // it and why the AI did not compute — and a cut reading that lands as it
    // is (the plain door's) says the list is not whole (as-built review OWNER-3).
    doorNote: ved?.note ?? (state.aiCut ? intake.cutNoteText(state.aiCut) : null),
    // The files the bot refused at arrival, named for the VED (WORDS-2).
    refusedFiles: state.refusedFiles ?? [],
    noteId: state.noteId,
    section: state.section,
    // A code the seller typed lands as his own, never as the model's
    // proposal it replaced (review PF-ADV-11).
    facts: state.facts.goods ? { ...state.facts, goods: typedCodesOwn(state.facts.goods, state.lineAnswers) } : state.facts,
    // What the bot decided about each FILE as it arrived (docs/IKKI-ESHIK.md
    // §1.2.5 — the Excel-vs-Excel decisions, «N ta tovar o‘qildi», a packing
    // list's totals), then its notes on the reading (the lines an Excel kept
    // out), then the model's — as the lenta has always carried them; the
    // summary prints them apart.
    steps: [...(state.fileNotes ?? []), ...state.notes, ...state.steps],
    // Law 11: the words themselves go onto the card, not only what the
    // parser made of them — the per-line answers included, labelled, since
    // they are kept out of the material the totals are read from.
    material: [...state.material, ...state.answers],
    fileCount: state.fileCount,
    collectedBy: staffId,
    collectedByName: staffName,
    client,
    // A prospect's card is named by whatever staff typed — on ONE line, the
    // phone left to its own column (round-2 review, C8/C9: a two-line hint
    // named the lead «Ali aka\n+998 …»); the phone, when one was typed, is
    // what a second request will find it by. Only the lines that ARE the
    // hint's phone or code leave the name — judged against what THIS hint
    // took (round-3 review, R3-C4), so «Ali aka 2» keeps its «2».
    leadName: intakeClientLabel(state.clientHintRaw, hint) ?? 'Hisoblatish (nomsiz)',
    leadPhone: hint?.phone ?? null,
    // Only the AI door offers the toggle; every other collection lands the
    // column's own default, which is what it landed before this round.
    hasCertificate: state.hasCertificate,
    // The AI podklyuch door's «qayerdan?» answer; every other door has none.
    freightZone: state.route?.zone ?? null,
    // No usages: every reading was billed by its job the moment the model
    // answered, on this collection's note, and the landing ATTACHES those
    // rows to the request it opens (docs/SAKKIZ-R3.md §7.2.9).
  });
  // The request just landed is offered at once (docs/IKKI-ESHIK.md §4.3): the
  // offer list is cached a minute per chat, so the files he forwards right
  // after the ✅ met a list that did not know it yet. Both senders — the press
  // and the sweep's resumed landing — come through here.
  const { forgetAddOffers } = await import('./calc-amend');
  forgetAddOffers(chatId);
  const words = await landedWordsOf(landed.queued ? landed.requestId : null, landed.replyQueued);
  // The VED words only where the ROW says the «🧮» door: a request an earlier
  // press opened with another door is what the pass will follow.
  // «VED xodimi fayllarni ko‘rib» only where a file reached the card — a file
  // past 20 MB is never stored (as-built review WORDS-2); `fileCount` counts
  // exactly the stored ones.
  return { ...landed, ...words, ved: ved && words.door === 'plain' ? { reason: ved.reason, filesOnCard: state.fileCount > 0 } : null };
}

/**
 * The link the ✅ after a «Hisoblatish» prints — chosen for the SENDER, never
 * one literal for everyone: a stranger's lead is created under whoever sent it,
 * and the VED holds no `crm.leads`, so the CRM card bounced him; so did
 * warehouse staff, and a seller whose request joined a colleague's lead by
 * phone.
 *
 * The rule is `calcJobHrefFor`, reached by dynamic import (platform never
 * imports wms statically). Absolute — it goes into a Telegram message. Null =
 * NO link line. Any throw is null too: a link nobody could check is not sent,
 * and the reply goes out anyway, because the landing has already committed.
 */
export async function landingLinkFor(
  staffId: string,
  target: { kind: 'deal' | 'lead'; id: string; leadOwnerId: string | null; requestId?: string | null },
): Promise<string | null> {
  try {
    const permissions = await userPermissions(staffId);
    const { calcJobHrefFor } = await import('../../wms/calc/card-door');
    const href = calcJobHrefFor(
      { id: staffId, permissions },
      {
        entityType: target.kind,
        entityId: target.id,
        leadOwnerId: target.leadOwnerId,
        requestId: target.requestId ?? null,
      },
    );
    if (!href) return null;
    return `${(process.env.APP_URL ?? '').replace(/\/$/, '')}${href}`;
  } catch (err) {
    logger.warn({ err, staffId }, '[calc-intake] landing link not resolved — the reply goes without one');
    return null;
  }
}

/**
 * Every answer a task door can give the bot, in words — a `Record` over the
 * service's closed list, so a code nobody wrote a sentence for is a compile
 * error HERE and never a throw into `bot.catch` after a person typed their
 * result (the review's blocker, telegram-mechanics-1).
 */
export type BotTaskResult = 'done' | 'not_linked' | TaskErrorCode;

export const TASK_ANSWERS: Record<BotTaskResult, string> = {
  done: '✅ Bajarildi.',
  not_linked: 'Ulanmagan.',
  unauthenticated: 'Ulanmagan.',
  validation: 'Ma’lumot to‘g‘ri emas.',
  bad_bound: 'Vazifa noto‘g‘ri bog‘langan.',
  unknown_entity: 'Vazifa noma’lum yozuvga bog‘langan.',
  half_pointer: 'Vazifa yozuvga to‘liq bog‘lanmagan.',
  no_assignee: 'Bunday hodim topilmadi.',
  assignee_no_login: 'Bu hodim tizimga kirmaydi — unga vazifa berib bo‘lmaydi.',
  assignee_inactive: 'Bu hodim ishdan ketgan.',
  repeat_needs_due: 'Takrorlanadigan vazifaga muddat kerak.',
  not_created: 'Vazifa yaratilmadi — qaytadan urinib ko‘ring.',
  bad_due_date: 'Sanani tushunmadim.',
  not_found: 'Vazifa topilmadi.',
  not_yours: 'Bu vazifa sizniki emas.',
  already_closed: 'Bu vazifa yopilgan.',
  calc_use_screen: 'Bu hisoblash ishi — hisoblash sahifasida yakunlang.',
  bound_check_failed: 'Tekshirib bo‘lmadi — birozdan keyin qaytadan urinib ko‘ring.',
  bound_clock: 'Bu muddat mijozning to‘lov va’dasi — uni surib bo‘lmaydi.',
  repeat_series: 'Takrorlanadigan vazifa muddatini saytda o‘zgartiring — butun qator suriladi.',
  not_assignee: 'Bu vazifa endi sizda emas.',
  already_accepted: 'Allaqachon qabul qilingan.',
  not_author: 'Bu vazifani siz bermagansiz.',
  remind_too_soon: 'Yaqinda eslatilgan — 30 daqiqadan keyin qayta urinib ko‘ring.',
  not_remindable: 'Bu vazifaga eslatma yuborib bo‘lmaydi.',
  not_askable: 'Bu vazifa bo‘yicha savol yuborib bo‘lmaydi.',
  empty_text: 'Bo‘sh xabar.',
  nothing_to_send: 'Yuboradigan narsa yo‘q — vazifa hozir sizda yoki unda xabar yo‘q.',
  // Q5 a: this exact message or press already did it (a redelivery, a repeat tap).
  already_done: 'Bu allaqachon bajarilgan — qayta yuborilmadi.',
};

/** The chat's honest actor, as the task service wants it — never a synthetic admin. */
async function taskCtxFor(chatId: bigint): Promise<TaskContext | null> {
  const staff = await staffForChat(chatId);
  if (!staff) return null;
  return { actorId: staff.id, actor: { id: staff.id, permissions: await permissionsOf(staff.id) } };
}

/** One door, run as the chat's person; every refusal comes back as its code. */
async function asChat<T>(chatId: bigint, door: (ctx: TaskContext) => Promise<T>): Promise<
  { result: 'done'; value: T } | { result: Exclude<BotTaskResult, 'done'>; value?: undefined }
> {
  const ctx = await taskCtxFor(chatId);
  if (!ctx) return { result: 'not_linked' };
  try {
    return { result: 'done', value: await door(ctx) };
  } catch (err) {
    if (err instanceof TaskError) return { result: err.code };
    throw err;
  }
}

/** The pressed message, as the after-commit retire must skip it. */
function pressedRef(chatId: bigint, pressed: { messageId: number } | null | undefined) {
  return pressed ? { chatId: Number(chatId), messageId: pressed.messageId } : null;
}

/**
 * Close a task from the bot, as the person the CHAT belongs to. The service
 * enforces whose task it is (`canActOnTask`) — the bot only supplies an
 * honestly-identified actor, never a synthetic admin.
 */
export async function completeTaskFromBot(
  chatId: bigint,
  taskId: string,
  result: string,
  pressed?: { messageId: number } | null,
): Promise<BotTaskResult> {
  return (await asChat(chatId, (ctx) => completeTask(taskId, result, ctx, { pressed: pressedRef(chatId, pressed) })))
    .result;
}

export async function acceptTaskFromBot(chatId: bigint, taskId: string): Promise<BotTaskResult> {
  return (await asChat(chatId, (ctx) => acceptTask(taskId, ctx))).result;
}

/**
 * The four doors whose effect is not already a CAS carry a `once` key
 * (Q5 a) — REQUIRED, the house idiom: an optional key fails open, and the
 * compile error named every caller. `null` is the honest answer of a server
 * one migration behind, and of a test calling the door directly.
 */
export async function rescheduleTaskFromBot(
  chatId: bigint,
  taskId: string,
  due: { dueAt: Date; allDay: boolean },
  once: OnceKey | null,
): Promise<BotTaskResult> {
  return (await asChat(chatId, (ctx) => rescheduleTask(taskId, due, ctx, { once }))).result;
}

export async function cancelTaskFromBot(
  chatId: bigint,
  taskId: string,
  pressed?: { messageId: number } | null,
): Promise<BotTaskResult> {
  return (await asChat(chatId, (ctx) => cancelTask(taskId, '', ctx, { pressed: pressedRef(chatId, pressed) })))
    .result;
}

/** «📤 Manbani yangi odamga yuborish» — and whether the holder will hear it (review bot-13). */
export async function sourcesFromBot(chatId: bigint, taskId: string, once: OnceKey | null): Promise<ReachedResult> {
  const out = await asChat(chatId, (ctx) => forwardSourcesAgain(taskId, ctx, { once }));
  return out.result === 'done' ? { result: 'done', ...out.value } : { result: out.result };
}

/** A door that also says whether the other side will hear it, and who that is. */
export interface ReachedResult {
  result: BotTaskResult;
  reach?: Reach;
  name?: string | null;
}

export async function remindTaskFromBot(chatId: bigint, taskId: string): Promise<ReachedResult> {
  const out = await asChat(chatId, (ctx) => remindTask(taskId, ctx));
  return out.result === 'done' ? { result: 'done', ...out.value } : { result: out.result };
}

/** `writtenAt` — when the person WROTE it: a late copy says «🕒 Yozilgan» (§3.8). */
export async function askFromBot(
  chatId: bigint,
  taskId: string,
  text: string,
  once: OnceKey | null,
  writtenAt?: Date | null,
): Promise<ReachedResult> {
  const out = await asChat(chatId, (ctx) => askAboutTask(taskId, text, ctx, { once, writtenAt }));
  return out.result === 'done' ? { result: 'done', ...out.value } : { result: out.result };
}

export async function answerFromBot(
  chatId: bigint,
  taskId: string,
  text: string,
  once: OnceKey | null,
  writtenAt?: Date | null,
): Promise<ReachedResult> {
  const out = await asChat(chatId, (ctx) => answerAboutTask(taskId, text, ctx, { once, writtenAt }));
  return out.result === 'done' ? { result: 'done', ...out.value } : { result: out.result };
}

/**
 * The checks a task button's PRESS makes before anything waits for typing
 * (the review's blocker, telegram-mechanics-1): the old `t:` ✅ on a calc
 * job asked for a result, the person typed one, and only then did the
 * service refuse — into a rethrow, so they heard silence. Now the press loads
 * the task and refuses at once, in words, with the job's link when it is an
 * open calc request.
 *
 * `who` is the press's own question: anybody who may act on the task (✅),
 * its assignee (💬 Savol), or its author (💬 Javob berish).
 */
export type PressCheck =
  | { ok: true; task: TaskRow }
  | { ok: false; result: Exclude<BotTaskResult, 'done'>; requestId?: string };

export async function taskPressCheck(
  chatId: bigint,
  taskId: string,
  who: 'act' | 'assignee' | 'author',
): Promise<PressCheck> {
  const ctx = await taskCtxFor(chatId);
  if (!ctx) return { ok: false, result: 'not_linked' };
  const task = await taskById(taskId);
  if (!task) return { ok: false, result: 'not_found' };
  if (task.status !== 'open') return { ok: false, result: 'already_closed' };
  if (who === 'act' && !canActOnTask(task, ctx.actor)) return { ok: false, result: 'not_yours' };
  if (who === 'assignee' && task.assigneeId !== ctx.actorId) return { ok: false, result: 'not_assignee' };
  if (who === 'author' && task.createdBy !== ctx.actorId) return { ok: false, result: 'not_author' };
  let binding;
  try {
    binding = (await bindingsOf([task])).get(task.id) ?? null;
  } catch (err) {
    logger.warn({ err, taskId }, '[staff-bot] bound check at press failed — refusing');
    return { ok: false, result: 'bound_check_failed' };
  }
  if (binding?.kind === 'calc' && binding.open) {
    return { ok: false, result: 'calc_use_screen', requestId: binding.recordId };
  }
  return { ok: true, task };
}

/** The refusal of a press, as the sentence under the button — with the job's door when there is one. */
export function pressRefusalText(check: Extract<PressCheck, { ok: false }>, appUrl = process.env.APP_URL): string {
  const words = TASK_ANSWERS[check.result];
  if (check.result === 'calc_use_screen' && check.requestId) {
    const base = (appUrl ?? '').replace(/\/$/, '');
    return `${words}\n${base}/hisoblash/${check.requestId}`;
  }
  return words;
}

/**
 * A task door's refusal as the sentence under the press or the typed answer —
 * with the job's own page when the refusal is an open calc job (review
 * bot-12): «hisoblash sahifasida yakunlang» without the page is half an
 * answer, and only the ✅ press used to carry it. The binding is read ONLY on
 * that refusal; a read that fails still says the words.
 */
export async function refusalFor(taskId: string, result: Exclude<BotTaskResult, 'done'>): Promise<string> {
  if (result !== 'calc_use_screen') return TASK_ANSWERS[result];
  try {
    const task = await taskById(taskId);
    const binding = task ? (await bindingsOf([task])).get(task.id) : undefined;
    return pressRefusalText({ ok: false, result, requestId: binding?.kind === 'calc' ? binding.recordId : undefined });
  } catch (err) {
    logger.warn({ err, taskId }, '[staff-bot] calc job of a refusal not read');
    return TASK_ANSWERS[result];
  }
}

/** What an old «✅ Ruxsat / ⛔ Yo‘q» is answered with: the ban it asked about is gone (2026-12-22). */
export const NO_APPROVAL_NEEDED = 'Endi ruxsat kerak emas — yuk ruxsatsiz beriladi';

/**
 * An old permission request a decider pressed: its text, the sentence under
 * it, and no buttons left. Whoever presses and whatever became of the request
 * — nothing is decided any more, so nothing is looked up. The link goes too:
 * the page it opened is gone.
 */
export async function settleRetiredApproval(
  chatId: bigint,
  pressed: { messageId: number; text: string },
): Promise<void> {
  const res = await editText({
    chatId,
    messageId: pressed.messageId,
    html: appendLine(staffTextHtml(pressed.text, 'DebtApprovalRequested'), `ℹ️ ${NO_APPROVAL_NEEDED}`),
    replyMarkup: keyboardOf(null),
  });
  if (!res.ok) logger.warn({ description: res.description }, 'retired approval message not updated');
}

// ---------------------------------------------------------------------------
// Topshiriq — the draft's decisions (docs/TELEGRAM-TOPSHIRIQ.md §3-6). The
// collection itself is task-draft.ts (pure, in memory); what it READS and
// WRITES is here, where an integration test reaches it.
// ---------------------------------------------------------------------------

/** One colleague in «Kimga?». */
export interface DraftPerson {
  id: string;
  name: string;
  /** Given a task by this author by hand in the last 90 days — sorted first. */
  recent: boolean;
  /**
   * «📵»: the bot cannot reach them at all (no linked chat). ONLY that: a
   * person's MUTE is their own setting, and this list is read by every
   * colleague (review access-money-24) — a mute is told to the author after
   * the pick, in the ⚠ line, and nowhere else.
   */
  noChat: boolean;
}

/** How many colleagues «Kimga?» draws before a typed name has to narrow it. */
export const PEOPLE_SHOWN = 40;

/**
 * «Kimga?» — every colleague who can sign in (`canLogIn`, his 2a: everybody
 * to everybody; a person who never signs in cannot be given work, as on the
 * web), the author's recent assignees first, then alphabetically, the author
 * themself left to «🙋 O'zimga». A typed name in this stage narrows it.
 */
export async function draftPeople(authorId: string, filter: string | null = null): Promise<DraftPerson[]> {
  const rows = (await db.execute(sql`
    SELECT u.id, u.full_name AS name,
           (SELECT max(t.created_at) FROM tasks t
             WHERE t.created_by = ${authorId} AND t.assignee_id = u.id
               AND t.origin = 'hand' AND t.created_at > now() - interval '90 days') AS last_given,
           EXISTS (SELECT 1 FROM telegram_links l
                    WHERE l.user_id = u.id AND l.status = 'linked' AND l.telegram_chat_id IS NOT NULL) AS linked
      FROM users u
     WHERE ${canLogInSql('u')} AND u.id <> ${authorId}
     ORDER BY last_given DESC NULLS LAST, u.full_name`)) as unknown as {
    id: string;
    name: string;
    last_given: string | Date | null;
    linked: boolean;
  }[];
  const needle = (filter ?? '').trim().toLocaleLowerCase();
  return rows
    .filter((row) => !needle || row.name.toLocaleLowerCase().includes(needle))
    .slice(0, PEOPLE_SHOWN)
    .map((row) => ({ id: row.id, name: row.name, recent: row.last_given !== null, noChat: !row.linked }));
}

/** «Kimga?», as buttons: two per row, «🙋 O‘zimga» and «🗑 Bekor qilish» last. */
export function peopleKeyboard(people: DraftPerson[]): CallbackButton[][] {
  const rows: CallbackButton[][] = [];
  for (let i = 0; i < people.length; i += 2) {
    rows.push(
      people.slice(i, i + 2).map((person) => ({
        text: buttonLabel(`${person.noChat ? '📵 ' : ''}${person.name}`, 'Hodim'),
        callback_data: `dk:${person.id}`,
      })),
    );
  }
  rows.push([{ text: '🙋 O‘zimga', callback_data: 'd:self' }]);
  rows.push([{ text: '🗑 Bekor qilish', callback_data: 'd:cancel' }]);
  return rows;
}

/** The due buttons (spec §3) — pressing one CREATES the task, no extra confirm. */
export function dueKeyboard(): CallbackButton[][] {
  return [
    [
      { text: 'Bugun', callback_data: 'd:due_b' },
      { text: 'Ertaga', callback_data: 'd:due_e' },
    ],
    [
      { text: 'Indinga', callback_data: 'd:due_i' },
      { text: 'Muddatsiz', callback_data: 'd:due_n' },
    ],
    [{ text: '📅 Sana yozish', callback_data: 'd:due_s' }],
    [{ text: '🗑 Bekor qilish', callback_data: 'd:cancel' }],
  ];
}

/** Door B's question under a forwarded message (spec §3). */
export function forwardKeyboard(opts: { search: boolean } = { search: true }): CallbackButton[][] {
  // «🔍 Qidirish» searches ONE text: a burst of several has no one text to
  // search (docs/IKKI-ESHIK.md §4.1), so its offer draws the task button alone.
  return [
    [
      { text: '📌 Topshiriq qilish', callback_data: 'fb:task' },
      ...(opts.search ? [{ text: '🔍 Qidirish', callback_data: 'fb:search' }] : []),
    ],
  ];
}

/** The pick, checked: a colleague who can sign in — never a stranger's id from a forged press. */
export async function draftAssignee(userId: string): Promise<{ id: string; name: string } | null> {
  const [row] = await db
    .select({ id: users.id, name: users.fullName, live: canLogInSql() })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row && row.live ? { id: row.id, name: row.name } : null;
}

export type DraftCreated =
  | {
      ok: true;
      taskId: string;
      title: string;
      assigneeId: string;
      assigneeName: string;
      reach: Reach;
      self: boolean;
    }
  | { ok: false; result: Exclude<BotTaskResult, 'done'> };

/**
 * The draft becomes a task — through the ONE writer, `createTask`, under the
 * chat's honest actor, `origin: 'hand'` (spec §4): title and note from what
 * was typed, the author's own messages as the sources, no entity pointer
 * (his 6b: a GS777 in the text is text, nothing is guessed), and the audit
 * row says it came through Telegram. The files are queued for the web AFTER
 * the task exists, as a job (telegram-mechanics-26), so a deploy mid-download
 * leaves a retry and not a task whose voice note never arrived.
 */
export async function createTaskFromDraft(
  chatId: bigint,
  draft: {
    assigneeId: string;
    title: string;
    note: string;
    sources: { chatId: number; messageId: number }[];
    files: DraftFile[];
  },
  due: { dueAt: string; tzOffsetMin: number | null },
): Promise<DraftCreated> {
  const ctx = await taskCtxFor(chatId);
  if (!ctx) return { ok: false, result: 'not_linked' };
  let task: TaskRow;
  try {
    task = await createTask(
      {
        title: draft.title,
        note: draft.note,
        typeId: null,
        assigneeId: draft.assigneeId,
        dueAt: due.dueAt,
        tzOffsetMin: due.tzOffsetMin,
        priority: 2,
        entityType: null,
        entityId: null,
        repeatUnit: null,
        repeatEvery: 1,
      },
      { actorId: ctx.actorId },
      { origin: 'hand', sourceMessages: draft.sources, via: 'telegram' },
    );
  } catch (err) {
    if (err instanceof TaskError) return { ok: false, result: err.code };
    throw err;
  }
  if (draft.files.length > 0) await queueTaskFiles(task.id, ctx.actorId!, draft.files);
  const self = task.assigneeId === ctx.actorId;
  const reach: Reach = self
    ? 'ok'
    : ((await reachOf([task.assigneeId], 'TaskAssigned')).get(task.assigneeId) ?? 'no_chat');
  return {
    ok: true,
    taskId: task.id,
    title: task.title,
    assigneeId: task.assigneeId,
    assigneeName: task.assigneeName ?? '—',
    reach,
    self,
  };
}

/** A task's files, handed to the download worker (tasks/files-job.ts). */
async function queueTaskFiles(taskId: string, uploadedBy: string, files: DraftFile[]): Promise<void> {
  const { enqueue } = await import('../jobs/boss');
  const { JOB_TASK_FILES } = await import('../tasks/files-job');
  await enqueue(JOB_TASK_FILES, { taskId, uploadedBy, files }).catch((err: unknown) => {
    // The task stands and its Telegram copy carries the forwards; only the
    // web copy of the bytes is missing, and the log says which.
    logger.error({ err, taskId, files: files.length }, '[tasks] file download not queued');
  });
}

/** What became of a late album part: taken, refused at the source cap, or the task is no longer open. */
export type LatePart = 'added' | 'cap' | 'closed';

/**
 * A late album part, after the task was made (telegram-mechanics-17): it
 * joins the task's sources (so a reassign by the author forwards it too), is
 * queued for the web, and goes to the task's holder — the drain's `forwards`
 * carried only the parts that had arrived. Only the AUTHOR's own open task,
 * and never past the source cap; a refusal is answered by its reason so the
 * author can be told (review bot-11).
 *
 * THROUGH THE DRAIN, as a `TaskSources` row to the holder the UPDATE itself
 * returns (review bot-11): a direct forward could reach the assignee before
 * the assignment's own text, which is often still queued, and went to the
 * holder the task had when it was MADE — after a reassign, the wrong person.
 */
export async function appendLatePart(
  chatId: bigint,
  linger: { taskId: string },
  part: { messageId: number; file: DraftFile | null },
): Promise<LatePart> {
  const staff = await staffForChat(chatId);
  if (!staff) return 'closed';
  const source = { chatId: Number(chatId), messageId: part.messageId };
  const appended = (await db.execute(sql`
    UPDATE tasks
       SET source_messages = coalesce(source_messages, '[]'::jsonb) || ${JSON.stringify([source])}::jsonb,
           updated_at = now()
     WHERE id = ${linger.taskId} AND created_by = ${staff.id} AND status = 'open'
       AND jsonb_array_length(coalesce(source_messages, '[]'::jsonb)) < ${MAX_TASK_SOURCES}
    RETURNING id, title, assignee_id, origin, bound_id, entity_type, entity_id`)) as unknown as {
    id: string;
    title: string;
    assignee_id: string;
    origin: string | null;
    bound_id: string | null;
    entity_type: string | null;
    entity_id: string | null;
  }[];
  const task = appended[0];
  if (!task) {
    const [row] = (await db.execute(sql`
      SELECT (status = 'open' AND created_by = ${staff.id}
              AND jsonb_array_length(coalesce(source_messages, '[]'::jsonb)) >= ${MAX_TASK_SOURCES}) AS full
        FROM tasks WHERE id = ${linger.taskId}`)) as unknown as { full: boolean }[];
    return row?.full ? 'cap' : 'closed';
  }
  if (part.file) await queueTaskFiles(linger.taskId, staff.id, [part.file]);
  if (task.assignee_id !== staff.id) {
    await queueTaskSources(
      {
        id: task.id,
        title: task.title,
        assigneeId: task.assignee_id,
        origin: task.origin,
        boundId: task.bound_id,
        entityType: task.entity_type,
        entityId: task.entity_id,
      },
      [source],
      '📎 Albomning qolgan qismi',
    );
  }
  return 'added';
}

/** How many «🔔» buttons «📤 Men bergan» carries — the rest are on the web. */
export const GIVEN_BUTTONS = 8;

/**
 * «📤 Men bergan» (his 5a): the open tasks this person gave by hand,
 * newest first, «🔴» late, «👀» accepted, «⏳» not yet seen — on deploy day
 * every one reads «⏳», which is true: nobody has pressed 👀 yet.
 */
export function givenListText(list: { rows: GivenTask[]; total: number }, now: Date = new Date()): string {
  if (list.total === 0) return '📤 Siz bergan ochiq vazifa yo‘q.';
  const lines = list.rows.map((row) => {
    const late = row.dueAt !== null && row.dueAt.getTime() < now.getTime();
    const mark = late ? '🔴' : row.accepted ? '👀' : '⏳';
    const due = row.dueAt ? telegramDue(row.dueAt, row.allDay, now) : 'muddatsiz';
    // A web title may be 200 characters, and twenty of them passed Telegram's
    // 4 096: the reply threw into bot.catch and the person heard silence
    // (review bot-9). A list line is a reminder, the title is on the site.
    return `${mark} ${row.assigneeName ?? '—'} · ${due} · ${cutOnWord(row.title, GIVEN_TITLE_MAX, '…')}`;
  });
  const more = list.total > list.rows.length ? `\n… va yana ${list.total - list.rows.length} ta (saytda)` : '';
  // …and the whole is capped too: a long name per row must not undo the cut.
  return capStaffText(
    `📤 Siz bergan ochiq vazifalar (${list.total})\n\n${lines.join('\n')}${more}\n\n` +
      '🔴 kechikkan · 👀 qabul qilingan · ⏳ hali ko‘rilmagan',
  );
}

/** «📌/👤/✖»: what becomes of an answer that reached a customer — the draft's own presses, wherever they are drawn. */
function keepAnswerRow(draftId: string): BotButton[][] {
  return [
    [
      { text: '📌 Umumiy qoida', callback_data: `ag:g:${draftId}` },
      { text: '👤 Faqat shu mijoz', callback_data: `ag:u:${draftId}` },
    ],
    [{ text: '✖ Saqlamaslik', callback_data: `ag:z:${draftId}` }],
  ];
}

/** How much of a title one «📤 Men bergan» line carries. */
export const GIVEN_TITLE_MAX = 80;

export function givenButtons(rows: GivenTask[]): CallbackButton[][] | null {
  const out = rows
    .slice(0, GIVEN_BUTTONS)
    .map((row) => [{ text: `🔔 ${buttonLabel(row.title, 'Vazifa')}`, callback_data: `te:${row.id}` }]);
  return out.length > 0 ? out : null;
}

export async function givenFromBot(
  chatId: bigint,
): Promise<{ text: string; buttons: CallbackButton[][] | null } | null> {
  const staff = await staffForChat(chatId);
  if (!staff) return null;
  const list = await givenTasks(staff.id);
  return { text: givenListText(list), buttons: givenButtons(list.rows) };
}
