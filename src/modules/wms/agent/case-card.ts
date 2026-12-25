import { openCodeCardText, openCodeExtra } from './act-card';
import { openCodeFactsOf, type OpenCodeFacts } from './open-code';
import { and, asc, eq, gte, inArray, isNull, lte, not, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentActs, agentCases, agentDrafts, attachments, leads, notifications, tgMessageFlags, tgMessages, users } from '../../platform/db/schema';
import { isUuidShaped } from '../../platform/audit/fields';
import { logger } from '../../platform/logger';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { CUT_MARK, STAFF_TEXT_CAP } from '../../platform/notifications/staff-html';
import { actorGrants } from '../../platform/rbac/authorize';
import { MONEY_QUESTIONS } from './money-asks';
import { readAgentEscalateMinutes, readAgentWorkTime } from '../../platform/settings/service';
import { clipText } from '../../platform/telegram/format';
import { calcWorkspaceHref } from '../calc/card-door';
import { canReadTg, seesAllTg } from '../crm/conversations';
import { conversationHref } from '../crm/conversation-row';
import { mayOpenLead } from '../crm/lead-door';
import { DEPUTY_LINE } from './card-io';
import { caseTextFor, type CaseRole } from './case-sight';
import { goesVerbatim, lastFourOfCards } from './colleague';
import { claimCaseCard, claimCaseEscalation, noteToldRefusal, type CaseKind, type CaseStatus } from './cases';
import { agentEngineReady, agentInboxReady } from './config';
import { chatForm, chatIdentity, identityLabel, mediaOf, type ChatMessage } from './context';
import { topicSpec, type AgentTopic } from './designations';
import { normalizeDigits } from './digits';
import { HOLDING_REFUSAL_WORDS, liveHolding, type HoldingRefusal } from './holding';
import { carriesMoney } from './kb';
import { MASKED_PRICE, maskMoney, phonesIn } from './numbers';
import { OUTBOX_UNSETTLED, partKindSql, partNoSql } from './outbox-parts';
import { personLinesSince, personWroteSql, type PersonLine } from './person-wrote';
import { MEDIA_WORD, clipName } from './prompt';
import { PURGED_CARD_TEXT, editAgentCopies, type AgentCopy } from './purge';
import { caseRoutedSql, routeHoldersOf, type RouteHolder } from './routes';
import { cardReaders, cardRecipients, cardSightFor, mayApproveKnowledge, seatSpeakers, type CardSight } from './speakers';
import { workMinutesBetween } from './work-clock';

/**
 * The case card (stage 1b, P2 «Savollar»): the AI asked the person who speaks for this number a question it may not
 * answer itself (`ask_owner`, acts.ts), and this is what reaches that person's Telegram — the customer's lines the
 * question cites, the question, and two buttons: «✍️ Javob yozish» (the answer goes back to the customer through the AI,
 * P2e) and «🙋 Suhbat meniki» (the chat is his for a day — the draft card's own take). The chat's thread page rides as
 * the last line, which the drain lifts into a URL button (`takeOwnLink`).
 *
 * What it never holds (the never-list, the plan's line 39): a price, a discount or a date the machine states as ours.
 * The question cannot carry money (`caseQuestionRefusal` refuses it before a row exists), and the customer's own lines
 * are printed with every money figure masked (`maskMoney`, «(narx — suhbatda)») for EVERY reader — a seller-sight
 * supervisor and a VED-sight deputy read the same card, so law 4 holds by construction and the card needs no sight.
 * A date the CUSTOMER wrote stays: it is his, not ours. No time stamp is printed either (the draft card prints none).
 *
 * Drawn per READER, never per sight (which is why this is not `queueSeatCard`): the link is a property of the person —
 * only a reader the thread page would show the chat to gets one (`canReadTg`, and the supervision view `seesAllTg` or
 * the account's own holder; a lead-only chat also `mayOpenLead`), and a supervision reader's link names the account
 * (`?hodim=`) so the page opens on THIS number's thread, not on whoever spoke last.
 */

/**
 * What the customer was told, printed on the card while the case is open: the holding line sent, or on its way (alone,
 * or as the last message of a reply), or not — because none was written (`HoldingRefusal`, `failed`), or because the
 * one written died before it went (`died`). Read off the case's line every time a copy is drawn (`toldFrom`, review
 * SEND-4): the card once kept the words of its first copy, and said «yuboriladi» about a line that never left.
 */
export type CaseTold = { ok: true; withReply: boolean; sent?: true } | { ok: false; refusal: HoldingRefusal | 'failed' | 'died' } | null;

/** The refusals no decision names: a write of the line alone that threw, and a line that was written and never went. */
const OTHER_REFUSAL_WORDS: Record<'failed' | 'died', string> = {
  failed: 'yozishda xato bo‘ldi',
  died: 'yuborilmay to‘xtab qoldi',
};

/** The line a closed state prints in place of the told line — the card stays true after the answer moves it on. */
export const CASE_STATUS_LINES: Record<Exclude<CaseStatus, 'open'>, string> = {
  answered: '✍️ Javob olindi — AI mijozga javob yozadi.',
  // Prepared, not sent (review OWN-21): the reply waits, or went, on a card of its own.
  relayed: '↪️ Javob asosida AI mijozga javob yozdi — u alohida kartada.',
  // `closed` is a person's: a 🙋 on the chat (cases `closeCasesOfTakenChat`), or his own message to the customer
  // (`CASE_BY_HAND_LINE` says that one); `expired` is written by the week and by the customer's line grown too old for the
  // answer (`expireUnansweredCases`, `expireAnsweredCase`); `cancelled` by an answer that could not be relayed while the
  // same question was asked again on a newer card (`reopenAnsweredCase`).
  closed: '🙋 Suhbatni xodim o‘z qo‘liga oldi — bu savolga AI javob yozmaydi.',
  expired: '⌛ Javob muddati o‘tdi — AI mijozga yozolmaydi, o‘zingiz yozing.',
  cancelled: '✖️ Shu savol yangi kartada turibdi — javobni o‘sha yerda yozing.',
};

/**
 * The reply his answer went into did not reach the customer, or was cut between two of its messages, and is being written
 * once more (review SEND-2, `case-relay.ts`). Said, because the card has already told him «AI mijozga javob yozdi»:
 * whoever answered must not go on believing it.
 */
export const CASE_AGAIN_LINE = '🔁 AI yozgan javob mijozga to‘liq yetib bormadi — AI qayta yozadi.';

/** Over because a person wrote to the customer himself — nobody pressed 🙋, and the 🙋 line would say somebody had. */
export const CASE_BY_HAND_LINE = '✍️ Mijozga xodimning o‘zi yozdi — bu savolga AI javob yozmaydi.';

/**
 * …and under it his own lines, and what is left when they answer nothing. ANY line of a person's closes the question —
 * «👍» and «hozir» as well as the answer — and only a reader can tell which it was: the machine closes what it asked,
 * shows him the words it closed over, and says whose turn it is.
 */
export const CASE_BY_HAND_ADVICE = 'Bu javob bo‘lmasa, mijozga o‘zingiz yozing.';

/** His newest lines, and how much of each: a card is read in a notification, not a transcript. */
const HAND_LINES = 3;
const HAND_CHARS = 200;

/**
 * What a colleague sent that has no words. `MEDIA_WORD` speaks to the model about the CUSTOMER's («eshitilmagan»); a
 * sticker is stored with no file at all, and a photo's file may land seconds after its message — so a medium with no
 * file to name is called what it may be.
 */
const HAND_MEDIA: Record<string, string> = {
  photo: 'rasm',
  voice: 'ovozli xabar',
  audio: 'audio',
  document: 'fayl',
  other: 'stiker, rasm yoki video',
};

export function caseToldLine(told: CaseTold): string | null {
  if (told === null) return null;
  if (told.ok) {
    if (told.sent) return 'Mijozga kutish xabari yuborildi.';
    return told.withReply ? 'Mijozga kutish xabari javob bilan birga ketadi.' : 'Mijozga kutish xabari yuboriladi.';
  }
  const words = told.refusal === 'failed' || told.refusal === 'died' ? OTHER_REFUSAL_WORDS[told.refusal] : HOLDING_REFUSAL_WORDS[told.refusal];
  return `Mijozga kutish xabari ketmadi — ${words}.`;
}

/** The case's line as its rows hold it now: the draft it points at, that draft's holding row, the refusal kept beside it. */
export interface CaseLineNow {
  /** `agent_cases.told_refusal` — why none was written when it was asked. */
  refusal: string | null;
  draftStatus: string | null;
  /** A draft the code wrote for the line alone (`policy.system = 'holding'`), never a reply it rides. */
  alone: boolean;
  /** The holding part's own outbox row; null: the draft has none (undecided, dropped, or his ✏️ words went instead). */
  rowStatus: string | null;
}

/** Pure: what the customer was told, from those rows (`CaseTold`). */
export function toldFrom(l: CaseLineNow): CaseTold {
  if (l.rowStatus !== null) {
    if (l.rowStatus === 'sent' || l.rowStatus === 'unknown') return { ok: true, withReply: false, sent: true };
    if ((OUTBOX_UNSETTLED as readonly string[]).includes(l.rowStatus)) return { ok: true, withReply: !l.alone };
    return { ok: false, refusal: 'died' };
  }
  if (l.draftStatus !== null) {
    if (liveHolding(l.draftStatus)) return { ok: true, withReply: true };
    // Approved with no holding row: a person's own ✏️ words went in its place — the card says no word of a line.
    return l.draftStatus === 'approved' ? null : { ok: false, refusal: 'died' };
  }
  if (l.refusal === 'failed') return { ok: false, refusal: 'failed' };
  return l.refusal !== null && Object.hasOwn(HOLDING_REFUSAL_WORDS, l.refusal) ? { ok: false, refusal: l.refusal as HoldingRefusal } : null;
}

/** A topic in a card's heading — short, as an office says it. */
export const TOPIC_WORDS: Record<AgentTopic, string> = {
  customs: 'bojxona',
  logistics: 'logistika',
  money: 'to‘lov va pul',
  warehouse: 'sklad',
  card_number: 'karta raqami',
  payment_claims: 'to‘lov cheki',
  debt_request: 'qarzga so‘rov',
  callback: 'qo‘ng‘iroq',
  pickup: 'yukni olib ketish',
  buying: 'xarid',
  supervisor: 'boshqa savol',
  big_cargo: 'katta yuk',
  // Signals: nobody is ASKED about these, but a stored case may name any topic and a card must still have a head.
  seat_phone: 'AI raqami telefoni',
  reserve_phone: 'zaxira raqam telefoni',
  handover_seller: 'mijozni topshirish',
  big_customer: 'katta mijoz',
};

export interface CaseQuote {
  body: string;
  media: ChatMessage['media'];
  fileName: string | null;
}

export interface CaseCardInput {
  /** A money question's own lines (stage 6), already by what this reader may see. Absent: none. */
  money?: readonly string[];
  /** A complaint reads as one (stage 3a P5) — its head, what its buttons do, and how it ended. Absent: a question. */
  complaint?: { decision: string | null };
  label: string;
  question: string;
  status: CaseStatus;
  /** How a state with two stories came about: the answer goes `again`, a person wrote `by_hand`; else the fixed line. */
  story?: 'again' | 'by_hand' | null;
  /** This copy is the deputy's, and the case climbed to him (`escalated_at`). */
  deputy: boolean;
  /**
   * What the wait leads to, on every other copy (review OWN-12): the working minutes after which the deputy gets it
   * too, `climbed` once he has, null on an account with no deputy.
   */
  next: { climbsInMin: number } | 'climbed' | null;
  told: CaseTold;
  /** The question goes by ROUTES (3a): what this copy's reader is told of the others, in place of the two lines above. */
  routed?: string | null;
  /** A colleague's answer as this reader may read it, named (3a) — null where the case never went to one. */
  answered?: string | null;
  quotes: readonly CaseQuote[];
  /** What a person wrote to the customer by hand, oldest first — printed on a card closed over it (`by_hand`). */
  hand?: readonly CaseQuote[];
  /** The reader's own link to the chat's thread page — absolute, or null. */
  link: string | null;
}

/** One quoted line as the model read it (`chatForm`), money masked, on one line — media in the prompt's own words. */
export function quoteLine(q: CaseQuote): string {
  return printedLine(q, MEDIA_WORD);
}

function printedLine(q: CaseQuote, words: Record<string, string>): string {
  return `│ ${barLine(q, words, (t) => maskMoney(t, MASKED_PRICE))}`;
}

/** One line of the chat on one line, its text through `mask`. */
function barLine(q: CaseQuote, words: Record<string, string>, mask: (text: string) => string): string {
  const name = q.fileName && q.media === 'document' ? `: ${clipName(q.fileName)}` : '';
  const media = q.media ? `[${words[q.media] ?? 'media'}${name}]` : '';
  const body = mask(chatForm(q.body)).replace(/\s*\n\s*/gu, ' ').trim();
  const text = [media, body].filter((s) => s !== '').join(' ');
  return text === '' ? '—' : text;
}

/**
 * Pure: what a person wrote by hand, as a card or a notice prints it — the newest lines, money masked like the
 * customer's (the card needs no sight, see the head of this file) and masked BEFORE the cut, or half a price would pass
 * for a number. A reply on its way from the CRM and its stored copy stand side by side for a moment: one line.
 */
export function handLines(hand: readonly CaseQuote[]): string[] {
  const lines = hand.map((h) => clipText(printedLine(h, HAND_MEDIA), HAND_CHARS)).filter((l, i, all) => l !== all[i - 1]);
  return lines.length > HAND_LINES ? [`│ ${CUT_MARK}`, ...lines.slice(-HAND_LINES)] : lines;
}

/** What happens when nobody answers — `CASE_WEEK_MS`' own end said in both (cases `expireUnansweredCases`). */
export function caseNextLine(next: CaseCardInput['next']): string {
  if (next === 'climbed') return 'O‘rinbosarga ham yuborildi. Bir hafta ichida javob bo‘lmasa savol yopiladi.';
  if (next === null) return 'Bir hafta ichida javob bo‘lmasa savol yopiladi.';
  return `Javob bo‘lmasa, ish vaqtida ${next.climbsInMin} daqiqadan keyin o‘rinbosarga ham boradi; bir hafta ichida javob bo‘lmasa savol yopiladi.`;
}

/** What an open complaint asks of the pair. The reminder's minutes are not named: they are his setting, and may be 0. */
export const COMPLAINT_OPEN_LINE = 'Mijoz bilan o‘zingiz gaplashing. Hal bo‘lgach «✅ Yopildi» bosing — shungacha AI narx aytmaydi va va’da bermaydi.';
export const COMPLAINT_CLOSED_LINE = '✅ Shikoyat yopildi.';

/** What the complaining customer was told — `caseToldLine`, about the other sentence. */
export function complaintToldLine(told: CaseTold): string | null {
  if (told === null) return null;
  if (told.ok) return told.sent ? 'Mijozga «rahbarga yetkazdim» deb yozildi.' : 'Mijozga «rahbarga yetkazdim» degan xabar yuboriladi.';
  const words = told.refusal === 'failed' || told.refusal === 'died' ? OTHER_REFUSAL_WORDS[told.refusal] : HOLDING_REFUSAL_WORDS[told.refusal];
  return `Mijozga hech narsa yozilmadi — ${words}.`;
}

export function caseCardText(c: CaseCardInput): string {
  const head: string[] = [`${c.complaint ? '⚠️ Shikoyat' : '❓ AI so‘rayapti'} · ${clipText(c.label.trim() === '' ? '—' : c.label, 60)}`];
  if (c.complaint) {
    if (c.status === 'open') {
      head.push(`ℹ️ ${COMPLAINT_OPEN_LINE}`);
      const told = complaintToldLine(c.told);
      if (told) head.push(`ℹ️ ${told}`);
    } else {
      head.push(COMPLAINT_CLOSED_LINE);
      if (c.complaint.decision) head.push(`📝 Qaror: ${clipText(maskMoney(c.complaint.decision, MASKED_PRICE).replace(/\s*\n\s*/gu, ' '), 500)}`);
    }
  } else if (c.status === 'open') {
    if (c.routed) head.push(`ℹ️ ${c.routed}`);
    else if (c.deputy) head.push(`ℹ️ ${DEPUTY_LINE}`);
    else head.push(`ℹ️ ${caseNextLine(c.next)}`);
    const told = caseToldLine(c.told);
    if (told) head.push(`ℹ️ ${told}`);
  } else if (c.status === 'answered' && c.story === 'again') {
    head.push(CASE_AGAIN_LINE);
  } else if (c.status === 'closed' && c.story === 'by_hand') {
    head.push(CASE_BY_HAND_LINE, ...handLines(c.hand ?? []), CASE_BY_HAND_ADVICE);
  } else {
    head.push(CASE_STATUS_LINES[c.status]);
  }
  head.push('', maskMoney(c.question.trim(), MASKED_PRICE));
  if (c.money?.length) head.push(...c.money);
  if (c.answered) head.push(`✍️ ${c.answered}`);
  const fixed = head.join('\n');
  const tail = c.link ? `\n\n🔗 ${c.link}` : '';

  return `${fixed}${quotedBlock(c.quotes.map(quoteLine), STAFF_TEXT_CAP - fixed.length - tail.length - 40)}${tail}`;
}

/** «💬 Mijoz:» and the newest lines that fit in `room` characters. */
function quotedBlock(lines: readonly string[], room: number): string {
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (used + line.length + 1 > room) {
      const left = room - used - CUT_MARK.length - 4;
      if (left > 40) kept.unshift(clipText(line, left));
      kept.unshift(`│ ${CUT_MARK}`);
      break;
    }
    kept.unshift(line);
    used += line.length + 1;
  }
  return kept.length > 0 ? `\n\n💬 Mijoz:\n${kept.join('\n')}` : '';
}

/** What a colleague outside the pair is told when his part of the question is over (`null`: it still waits on him). */
export type ColleagueEnd =
  | { why: 'mine' } | { why: 'released' } | { why: 'moved' }
  | { why: 'other'; name: string | null }
  | { why: 'status'; status: Exclude<CaseStatus, 'open'>; byHand: boolean }
  | null;

export interface ColleagueCardInput {
  /** `CaseCardInput.money`, by this colleague's sight. */
  money?: readonly string[];
  topic: AgentTopic;
  /** The reader is this customer's own seller (step 'seller', stage 3a P4). */
  seller?: boolean;
  label: string;
  question: string;
  /** The customer's lines as THIS reader may read them (`caseTextFor`), oldest first. */
  lines: readonly string[];
  /** The open calculation a customs question is about — an address of the system, or null. */
  calcUrl: string | null;
  end: ColleagueEnd;
  link: string | null;
}

/** Pure: a question on a colleague's phone (§6.3) — no word of what the customer was told, nor of what others wrote him. */
export function colleagueCardText(c: ColleagueCardInput): string {
  const label = clipText(c.label.trim() === '' ? '—' : c.label, 60);
  const head = c.seller ? [`👤 Mijozingiz AI raqamiga yozdi — ${label}`] : [`❓ AI sotuvchi so‘rayapti — ${TOPIC_WORDS[c.topic]}`, label];
  const end = colleagueEndLine(c.end);
  if (end) head.push(end);
  head.push('', `Savol: ${c.question.trim()}`);
  if (c.money?.length) head.push(...c.money);
  if (c.calcUrl) head.push(`Hisob: ${c.calcUrl}`);
  const how =
    c.end !== null
      ? ''
      : c.seller
        ? '\n\nJavobni shu xabarga reply qilib yozing — AI mijozga yetkazadi. Yoki «📞 O‘zim bog‘lanaman»ni bosing.'
      : topicSpec(c.topic).mode === 'verbatim'
        ? '\n\nJavobni shu xabarga reply qilib yozing: faqat karta raqami va egasining ismi — mijozga yozganingizdek boradi.'
        : '\n\nJavobni shu xabarga reply qilib yozing. Narx yozmang — narx hisoblash orqali beriladi.';
  const fixed = head.join('\n');
  const tail = `${how}${c.link ? `\n\n🔗 ${c.link}` : ''}`;
  return `${fixed}${quotedBlock(c.lines.map((l) => `│ ${l}`), STAFF_TEXT_CAP - fixed.length - tail.length - 40)}${tail}`;
}

function colleagueEndLine(end: ColleagueEnd): string | null {
  if (end === null) return null;
  if (end.why === 'status') {
    if (end.status === 'closed') return end.byHand ? '✍️ Mijozga xodimning o‘zi yozdi — javob kerak emas.' : '🙋 Suhbatni xodim o‘z qo‘liga oldi — javob kerak emas.';
    return end.status === 'expired' ? '⌛ Savol muddati o‘tdi — javob kerak emas.' : 'Savol yopildi — javob kerak emas.';
  }
  if (end.why === 'mine') return '✅ Javobingiz qabul qilindi — AI mijozga yozadi.';
  if (end.why === 'released') return '↪️ Siz bu savolni qaytardingiz.';
  if (end.why === 'moved') return 'Savol rahbarga o‘tdi — sizdan javob kerak emas.';
  return `✅ ${end.name ?? 'Hamkasbingiz'} javob berdi.`;
}

/** Phone-shaped runs of a text, replaced: a colleague answers the question, he is not handed the customer (judged L10). */
export function maskPhones(text: string): string {
  const folded = normalizeDigits(text);
  const hits = phonesIn(folded);
  let out = folded;
  for (const h of [...hits].reverse()) out = `${out.slice(0, h.index)}(telefon)${out.slice(h.index + h.raw.length)}`;
  return hits.length === 0 ? text : out;
}

/** Everything a copy of the card is drawn from — read on the pool, never inside a transaction. */
export interface CaseFacts {
  caseId: string;
  managerUserId: string;
  peerId: bigint;
  status: CaseStatus;
  /** What the case is (kernel `agent_cases.kind`); a complaint is drawn, called and closed by its own rules. */
  kind: CaseKind;
  /** The complaint's decision, once written — null for every other kind (a question's answer is not printed). */
  decision: string | null;
  /** `CaseCardInput.story`. */
  story: 'again' | 'by_hand' | null;
  question: string;
  askedAt: Date;
  escalatedAt: Date | null;
  cardedAt: Date | null;
  /** What the customer was told, as the case's line stands NOW (`toldFrom`). */
  told: CaseTold;
  /** The chat's CURRENT name (`identityLabel`) — a lead won into a code since the question reads as the code. */
  label: string;
  quotes: CaseQuote[];
  /** What a person wrote to him by hand since — read for a case closed over it (`by_hand`), empty for every other. */
  hand: CaseQuote[];
  clientId: string | null;
  leadId: string | null;
  leadOwnerId: string | null;
  topic: AgentTopic;
  /** Whoever's answer the case holds, by name — a colleague's copy says who settled it. */
  answeredBy: { userId: string; name: string | null } | null;
  /** The stored answer, raw — read only for a routed question; every drawer passes it through its reader's sight. */
  answer: string | null;
  /** The reply that carries it. */
  relayedDraftId: string | null;
  /** Everybody the question was put to (3a); empty: 1b's case, the pair's alone. */
  routes: (RouteHolder & { name: string | null })[];
  /** The act this card is pressed for (kind `act`, stage 1c) — null on a question. */
  act: OpenCodeFacts | null;
}

/** The cited lines one case may print — the tool's own cap (acts.ts `CITED_MAX`). */
const QUOTES_MAX = 20;

interface FileOfLine {
  contentType: string | null;
  fileName: string | null;
}

/** Each stored message's first file — what its medium is named by. */
async function firstFiles(messageIds: readonly string[]): Promise<Map<string, FileOfLine>> {
  const first = new Map<string, FileOfLine>();
  if (messageIds.length === 0) return first;
  const files = await db
    .select({ entityId: attachments.entityId, contentType: attachments.contentType, fileName: attachments.fileName })
    .from(attachments)
    .where(and(eq(attachments.entityType, 'tg_message'), inArray(attachments.entityId, [...messageIds])))
    .orderBy(asc(attachments.createdAt));
  for (const f of files) if (!first.has(f.entityId)) first.set(f.entityId, f);
  return first;
}

function quoteOf(body: string, hasMedia: boolean, file: FileOfLine | null): CaseQuote {
  return {
    body,
    media: hasMedia ? (mediaOf(file?.contentType ?? null, file?.fileName ?? null) ?? 'other') : null,
    fileName: file?.fileName ?? null,
  };
}

/** What a person wrote to the customer by hand since he asked — one line more than is printed, so the cut can be said. */
async function handOf(row: typeof agentCases.$inferSelect): Promise<CaseQuote[]> {
  const lines = await personLinesSince(
    { managerUserId: row.managerUserId, peerId: row.peerId, tgMessageId: row.anchorTgMessageId, at: row.askedAt },
    HAND_LINES + 1,
    db,
  );
  const files = await firstFiles(lines.flatMap((l) => (l.hasMedia && l.messageId ? [l.messageId] : [])));
  // A CRM reply on its way has no message yet: its file is the queue's own.
  const leaving = lines.flatMap((l) => (l.attachmentId ? [l.attachmentId] : []));
  const queued =
    leaving.length === 0
      ? []
      : await db
          .select({ id: attachments.id, contentType: attachments.contentType, fileName: attachments.fileName })
          .from(attachments)
          .where(inArray(attachments.id, leaving));
  const fileOf = (l: PersonLine): FileOfLine | null =>
    (l.messageId ? files.get(l.messageId) : queued.find((f) => f.id === l.attachmentId)) ?? null;
  return lines.map((l) => quoteOf(l.body, l.hasMedia, fileOf(l)));
}

function citedIdsOf(input: unknown): string[] {
  if (typeof input !== 'object' || input === null) return [];
  const args = (input as Record<string, unknown>).args;
  if (typeof args !== 'object' || args === null) return [];
  const ids = (args as Record<string, unknown>).citedMessageIds;
  if (!Array.isArray(ids)) return [];
  return ids.filter((x): x is string => typeof x === 'string' && isUuidShaped(x)).map((x) => x.toLowerCase());
}

export async function readCaseFacts(caseId: string): Promise<CaseFacts | null> {
  if (!isUuidShaped(caseId)) return null;
  const [read] = await db
    .select({
      row: agentCases,
      draftStatus: agentDrafts.status,
      alone: sql<boolean>`coalesce(${agentDrafts.policy} ->> 'system', '') = 'holding'`,
      rowStatus: sql<string | null>`(SELECT o.status FROM agent_outbox o
        WHERE o.draft_id = ${agentCases}.holding_draft_id AND ${partKindSql(sql.raw('o'))} = 'holding'
        ORDER BY ${partNoSql(sql.raw('o'))} DESC LIMIT 1)`,
      byHand: sql<boolean>`CASE WHEN ${agentCases}.status = 'closed' THEN ${personWroteSql({
        manager: sql`${agentCases}.manager_user_id`,
        peer: sql`${agentCases}.peer_id`,
        afterTg: sql`${agentCases}.anchor_tg_message_id`,
        afterAt: sql`${agentCases}.asked_at`,
      })} ELSE false END`,
    })
    .from(agentCases)
    .leftJoin(agentDrafts, eq(agentDrafts.id, agentCases.holdingDraftId))
    .where(eq(agentCases.id, caseId.toLowerCase()));
  if (!read) return null;
  const { row } = read;
  const managerUserId = row.managerUserId.toLowerCase();

  // The lines the model cited when it asked — on the act rows of THIS chat (the acts' chat index), every ask of
  // this case: the same question asked twice cites both bursts.
  const acts = await db
    .select({ input: agentActs.input })
    .from(agentActs)
    .where(
      and(
        eq(agentActs.managerUserId, row.managerUserId),
        eq(agentActs.peerId, row.peerId),
        eq(agentActs.caseId, row.id),
        eq(agentActs.act, 'ask_owner'),
      ),
    );
  const cited = [...new Set(acts.flatMap((a) => citedIdsOf(a.input)))].slice(0, QUOTES_MAX);

  // The customer's own lines only — never ours, never one the customer deleted; the anchor when nothing cited holds.
  const pick = (where: ReturnType<typeof and>) =>
    db
      .select({ id: tgMessages.id, body: tgMessages.body, hasMedia: tgMessages.hasMedia })
      .from(tgMessages)
      .leftJoin(tgMessageFlags, eq(tgMessageFlags.messageId, tgMessages.id))
      .where(
        and(
          eq(tgMessages.managerUserId, row.managerUserId),
          eq(tgMessages.peerId, row.peerId),
          eq(tgMessages.direction, 'in'),
          isNull(tgMessageFlags.deletedAt),
          where,
        ),
      )
      .orderBy(asc(tgMessages.sentAt), asc(tgMessages.tgMessageId));
  let msgs = cited.length > 0 ? await pick(and(inArray(tgMessages.id, cited))) : [];
  // A complaint cites nothing: it is his complaining line and what he wrote with it, up to the moment it was raised.
  if (row.kind === 'complaint') {
    msgs = (await pick(and(gte(tgMessages.tgMessageId, row.anchorTgMessageId), lte(tgMessages.sentAt, row.askedAt)))).slice(0, QUOTES_MAX);
  }
  if (msgs.length === 0) msgs = await pick(and(eq(tgMessages.tgMessageId, row.anchorTgMessageId)));

  const files = await firstFiles(msgs.filter((m) => m.hasMedia).map((m) => m.id));
  const quotes = msgs.map((m) => quoteOf(m.body ?? '', m.hasMedia, files.get(m.id) ?? null));

  const identity = await chatIdentity(managerUserId, row.peerId);
  const leadOwnerId =
    identity.leadId && !identity.clientId
      ? ((await db.select({ ownerId: leads.ownerId }).from(leads).where(eq(leads.id, identity.leadId)))[0]?.ownerId ?? null)
      : null;

  const holders = (await agentInboxReady()) ? await routeHoldersOf(row.id, db) : [];
  const named = [...new Set([...holders.map((h) => h.userId), ...(row.answeredBy && holders.length > 0 ? [row.answeredBy] : [])])];
  const names = new Map(
    named.length === 0 ? [] : (await db.select({ id: users.id, name: users.fullName }).from(users).where(inArray(users.id, named))).map((u) => [u.id, u.name]),
  );

  return {
    kind: row.kind as CaseKind,
    topic: row.topic as AgentTopic,
    answeredBy: row.answeredBy ? { userId: row.answeredBy, name: names.get(row.answeredBy) ?? null } : null,
    answer: holders.length > 0 ? row.answer : null,
    relayedDraftId: row.relayedDraftId,
    routes: holders.map((h) => ({ ...h, name: names.get(h.userId) ?? null })),
    caseId: row.id,
    managerUserId,
    peerId: row.peerId,
    status: row.status as CaseStatus,
    decision: row.kind === 'complaint' ? row.answer : null,
    // An answered case that still points at a reply lost that reply (cases `takeRelayBack`).
    story: row.status === 'answered' && row.relayedDraftId !== null ? 'again' : read.byHand ? 'by_hand' : null,
    question: row.question,
    askedAt: row.askedAt,
    escalatedAt: row.escalatedAt,
    cardedAt: row.cardedAt,
    told: toldFrom({ refusal: row.toldRefusal, draftStatus: read.draftStatus, alone: read.alone === true, rowStatus: read.rowStatus }),
    label: identityLabel(identity),
    quotes,
    hand: read.byHand ? await handOf(row) : [],
    clientId: identity.clientId,
    leadId: identity.leadId,
    leadOwnerId,
    act: row.kind === 'act' ? await openCodeFactsOf(row.id) : null,
  };
}

/** `?hodim=` before the fragment — the thread page's own filter, honoured only for a supervision reader. */
export function withHodim(href: string, managerUserId: string): string {
  const hash = href.indexOf('#');
  const path = hash < 0 ? href : href.slice(0, hash);
  const fragment = hash < 0 ? '' : href.slice(hash);
  return `${path}${path.includes('?') ? '&' : '?'}hodim=${encodeURIComponent(managerUserId)}${fragment}`;
}

/**
 * The reader's own link to the chat, or null: no address configured, a reader the thread page would not show this
 * chat to (the page's door `canReadTg`, then the conversation's own fence — supervision `seesAllTg` or the account's
 * holder), a lead-only chat the reader may not open (`mayOpenLead`), a chat bound to nothing. Never the AI page (J17).
 */
export async function caseLinkFor(
  readerId: string,
  facts: Pick<CaseFacts, 'managerUserId' | 'clientId' | 'leadId' | 'leadOwnerId'>,
): Promise<string | null> {
  const base = (process.env.APP_URL ?? '').replace(/\/$/u, '');
  if (base === '') return null;
  const grants = await actorGrants(readerId);
  if (!canReadTg(grants)) return null;
  const all = seesAllTg(grants);
  if (!all && readerId.toLowerCase() !== facts.managerUserId) return null;
  const kind = facts.clientId ? 'client' : 'lead';
  const openable =
    kind === 'lead' &&
    facts.leadId !== null &&
    mayOpenLead({ id: readerId.toLowerCase(), permissions: grants.permissions }, { ownerId: facts.leadOwnerId });
  const href = conversationHref({ kind, clientId: facts.clientId, leadId: facts.leadId, openable });
  if (!href) return null;
  return `${base}${all ? withHodim(href, facts.managerUserId) : href}`;
}

export interface CaseCopy {
  text: string;
  extra: Record<string, unknown>;
}

/** What an open case's wait leads to (`CaseCardInput.next`): the climb's own two facts — a deputy, and his minutes. */
export async function caseNextFor(facts: Pick<CaseFacts, 'managerUserId' | 'escalatedAt'>): Promise<CaseCardInput['next']> {
  if ((await seatSpeakers(facts.managerUserId)).deputy === null) return null;
  return facts.escalatedAt ? 'climbed' : { climbsInMin: await readAgentEscalateMinutes() };
}

/**
 * Pure: what one of the pair is told on a question that went to colleagues first — who was asked and what came of it,
 * and, to one who was called FIRST for the topic himself, what the wait leads to. Null: nothing went by routes.
 */
export function routedLineFor(
  readerId: string,
  f: Pick<CaseFacts, 'routes' | 'escalatedAt'>,
  o: { minutes: number; waited: (from: Date) => number; calling?: boolean },
): string | null {
  if (f.routes.length === 0) return null;
  const me = readerId.toLowerCase();
  const others = f.routes.filter((r) => r.step !== 'climb' && r.userId !== me);
  const who = (rs: readonly { name: string | null }[]) => rs.map((r) => r.name ?? '—').join(', ');
  const mine = f.routes.find((r) => r.userId === me);
  const called = o.calling === true || mine?.step === 'climb';
  if (!called && mine) {
    return f.escalatedAt
      ? 'Rahbar va o‘rinbosarga ham yuborildi. Bir hafta ichida javob bo‘lmasa savol yopiladi.'
      : `Javob bo‘lmasa, ish vaqtida ${o.minutes} daqiqadan keyin rahbar va o‘rinbosarga ham boradi; bir hafta ichida javob bo‘lmasa savol yopiladi.`;
  }
  const waiting = others.filter((r) => r.open && r.notifiedAt !== null);
  if (waiting.length > 0) {
    const first = new Date(Math.min(...waiting.map((r) => r.notifiedAt!.getTime())));
    return `⏰ ${Math.max(1, o.waited(first))} daqiqadan beri javobsiz (${who(waiting)}) — siz ham javob bera olasiz.`;
  }
  const back = others.filter((r) => r.released);
  if (back.length > 0) return `↪️ ${who(back)} «menga tegishli emas» dedi — javob sizdan.`;
  const never = others.filter((r) => r.notifiedAt === null);
  if (never.length > 0 && never.length === others.length) return `Belgilangan hodimga xabar yetmadi (${who(never)}) — javob sizdan.`;
  return 'Bu savol endi sizda — javob sizdan.';
}

/** Why his part is over, for a colleague's own copy — or null while it waits on him. */
export function colleagueEndFor(readerId: string, f: Pick<CaseFacts, 'status' | 'story' | 'answeredBy' | 'routes'>): ColleagueEnd {
  const me = readerId.toLowerCase();
  const mine = f.routes.find((r) => r.userId === me);
  if (mine?.released) return { why: 'released' };
  if (f.status === 'open') return mine?.open ? null : { why: 'moved' };
  if (f.status === 'answered' || f.status === 'relayed') {
    return f.answeredBy?.userId === me ? { why: 'mine' } : { why: 'other', name: f.answeredBy?.name ?? null };
  }
  return { why: 'status', status: f.status, byHand: f.story === 'by_hand' };
}

/** Only the code's own three questions carry money lines — an ordinary question reads nothing more than it did. */
const asksMoney = (f: Pick<CaseFacts, 'kind' | 'question'>) => f.kind === 'question' && MONEY_QUESTIONS.includes(f.question);

/**
 * The copy of somebody OUTSIDE the pair: the topic, the customer, the question and the customer's own lines as his sight
 * reads them today (`caseTextFor`, never what the row held when he was asked — judged L10, L19); no phone but where the
 * customer is his; no link to the chat he may not open — his own page `/ai-savollar` instead.
 */
async function drawColleagueCard(readerId: string, facts: CaseFacts): Promise<CaseCopy> {
  const me = readerId.toLowerCase();
  const mine = facts.routes.find((r) => r.userId === me);
  const role: CaseRole = mine?.step === 'seller' ? 'seller' : 'colleague';
  const sight = await cardSightFor(readerId);
  const seen = colleagueText(facts, sight, role);
  const base = (process.env.APP_URL ?? '').replace(/\/$/u, '');
  const calc =
    base !== '' && facts.topic === 'customs' && facts.status === 'open' ? await (await import('./routing')).openCalcOf(facts.managerUserId, facts.peerId) : null;
  const money = asksMoney(facts) ? await (await import('./money-card')).moneyCardFor(readerId, facts, sight, 'colleague') : null;
  // Whoever is picked for customs need not hold `ved.docs`: he gets no link to a page that would send him home.
  const calcHref = calc ? calcWorkspaceHref(await actorGrants(readerId), calc.id) : null;
  return {
    text: colleagueCardText({
      topic: facts.topic,
      seller: role === 'seller',
      ...(money ? { money: money.lines } : {}),
      ...seen,
      calcUrl: calcHref ? `${base}${calcHref}` : null,
      end: colleagueEndFor(readerId, facts),
      link: base === '' ? null : `${base}/ai-savollar`,
    }),
    extra: {
      caseId: facts.caseId,
      managerUserId: facts.managerUserId,
      peerId: String(facts.peerId),
      // `agentButtons`: «✍️ Javob yozish» and «↪️ Meniki emas», never 🙋 — the chat is the pair's to take (judged P2-4).
      colleague: true,
      // His own customer (step 'seller'): he may take the talk itself — «📞 O‘zim bog‘lanaman» (`aq:sc`).
      ...(role === 'seller' ? { seller: true } : {}),
      live: facts.status === 'open' && mine?.open === true,
    },
  };
}

/** The case as one person outside the pair may read it — the card's and his page's one rendering. */
export function colleagueText(
  facts: Pick<CaseFacts, 'question' | 'quotes' | 'label' | 'topic'>,
  sight: CardSight,
  role: CaseRole,
): { label: string; question: string; lines: string[] } {
  const seen = caseTextFor(
    { question: facts.question, lines: facts.quotes.map((q) => ({ from: 'customer' as const, text: barLine(q, MEDIA_WORD, (t) => t) })) },
    { sight },
    role,
  );
  const phones = role === 'seller' || topicSpec(facts.topic).proof === 'phone';
  const hide = (t: string) => (phones ? t : maskPhones(t));
  // The question is the model's, written off the customer's words: on one line, or a line he dictated reads as ours.
  return { label: hide(facts.label), question: hide(seen.question.trim().replace(/\s*[\n\r\u2028\u2029]\s*/gu, ' ')), lines: seen.lines.map((l) => hide(l.text)) };
}

/** Whose the stored answer is: a colleague the question was put to, never one of the pair (whose own answer they know). */
function colleaguesAnswer(facts: Pick<CaseFacts, 'answeredBy' | 'routes'>, pair: { supervisor: string | null; deputy: string | null }): boolean {
  const by = facts.answeredBy?.userId.toLowerCase();
  if (!by || by === pair.supervisor?.toLowerCase() || by === pair.deputy?.toLowerCase()) return false;
  return facts.routes.some((r) => r.userId === by);
}

/**
 * The reply whose answer this reader may put into the knowledge (stage 3a P2, plan §4.2) — the draft's id, since the
 * press, its arm and its «saved» are the draft card's own (bot-door `kbPress`). Offered once the answer was carried;
 * never a card number, never a text the knowledge refuses for its money, never twice.
 */
async function kbOfferOf(readerId: string, facts: CaseFacts): Promise<string | null> {
  if (facts.status !== 'relayed' || facts.relayedDraftId === null || facts.answer === null) return null;
  if (goesVerbatim(facts.topic, facts.answer) || carriesMoney(facts.answer)) return null;
  if (!(await mayApproveKnowledge(readerId, facts.managerUserId))) return null;
  const [d] = await db.select({ kb: sql<string | null>`${agentDrafts.policy}->>'kb'` }).from(agentDrafts).where(eq(agentDrafts.id, facts.relayedDraftId));
  return d && d.kb !== 'saved' && d.kb !== 'skipped' ? facts.relayedDraftId : null;
}

/** `calling`: the copy of somebody the climb is putting on the case this very moment — his place is written with it. */
export async function drawCaseCard(readerId: string, facts: CaseFacts, opts: { deputy: boolean; calling?: boolean }): Promise<CaseCopy> {
  if (facts.routes.length > 0 && opts.calling !== true && !(await cardReaders(facts.managerUserId)).includes(readerId.toLowerCase())) {
    return drawColleagueCard(readerId, facts);
  }
  let routed: string | null = null;
  if (facts.routes.length > 0 && facts.status === 'open') {
    const [work, minutes] = await Promise.all([readAgentWorkTime(), readAgentEscalateMinutes()]);
    const until = facts.escalatedAt ?? new Date();
    routed = routedLineFor(readerId, facts, { minutes, calling: opts.calling, waited: (from) => workMinutesBetween(from, until, work) });
  }
  const link = await caseLinkFor(readerId, facts);
  if (facts.act) {
    const open = facts.status === 'open' && facts.act.status === 'asked';
    return {
      text: openCodeCardText({ act: facts.act, note: !open ? null : opts.deputy ? DEPUTY_LINE : caseNextLine(await caseNextFor(facts)), link }),
      extra: { ...openCodeExtra(facts.act), caseId: facts.caseId, managerUserId: facts.managerUserId, peerId: String(facts.peerId), live: open },
    };
  }
  const said = facts.answer !== null && colleaguesAnswer(facts, (await seatSpeakers(facts.managerUserId)));
  const answered = said
    ? `${facts.answeredBy?.name ?? 'Hamkasb'}: ${clipText(lastFourOfCards(caseTextFor({ question: facts.answer!, lines: [] }, { sight: await cardSightFor(readerId) }, 'pair').question), 600)}`
    : null;
  const kb = said ? await kbOfferOf(readerId, facts) : null;
  const complaint = facts.kind === 'complaint';
  const money = asksMoney(facts) ? await (await import('./money-card')).moneyCardFor(readerId, facts, await cardSightFor(readerId), 'pair') : null;
  const text = caseCardText({
    ...(money ? { money: money.lines } : {}),
    ...(complaint ? { complaint: { decision: facts.decision } } : {}),
    answered,
    label: facts.label,
    question: facts.question,
    status: facts.status,
    story: facts.story,
    deputy: opts.deputy,
    routed,
    next: facts.status === 'open' && !opts.deputy && routed === null && !complaint ? await caseNextFor(facts) : null,
    told: facts.told,
    quotes: facts.quotes,
    hand: facts.hand,
    link,
  });
  return {
    text,
    extra: {
      caseId: facts.caseId,
      // The chat the card is about — `purge.ts chatCardsWhere` blanks it by these two when the chat is purged.
      managerUserId: facts.managerUserId,
      peerId: String(facts.peerId),
      // The buttons are drawn only while the case waits (`agentButtons`); an answered card keeps its link alone.
      live: facts.status === 'open',
      // «📌/👤/✖» under a colleague's answer — on a copy whose reader approves knowledge, and always said: a copy
      // drawn again after the choice loses the row.
      ...(facts.routes.length > 0 ? { kb } : {}),
      // A case that is no question has no answer to type: its card offers the chat alone.
      ...(facts.kind === 'question' || complaint ? {} : { noAnswer: true }),
      // A hand-over nobody could be given: the pair do it and close it here; one with a task ends at the task.
      ...(facts.kind === 'handover' && !facts.routes.some((r) => r.task) ? { closable: true } : {}),
      // Its own buttons («✅ Yopildi», no «✍️ Javob yozish») — absent on a question, whose row stays 1b's to the byte.
      ...(complaint ? { complaint: true } : {}),
      ...(money?.discount ? { discount: money.discount } : {}),
    },
  };
}

/**
 * The FIRST card of a case — once (`claimCaseCard` stamps `carded_at` in the same transaction as the rows), to the
 * pair the number's cards go to today (`cardRecipients`). Each copy is drawn on the pool before the transaction (the
 * link asks the reader's grants); inside it the recipients are read again and a copy goes only to a person it was
 * drawn for — a designation changed in between gets the next card, never a copy drawn for somebody else. `refusal`: why
 * the asking run wrote no holding line for it — kept on the case with the claim, for every later copy.
 */
export async function writeCaseCard(caseId: string, opts: { refusal?: HoldingRefusal | 'failed' | null; now?: Date } = {}): Promise<number> {
  const read = await readCaseFacts(caseId);
  if (!read || read.status !== 'open' || read.cardedAt !== null) return 0;
  const refusal = opts.refusal ?? null;
  if (read.routes.length > 0) {
    // Its people are called by the case's own clock (3a) — now if it is their hour; the reason no line went waits with it.
    if (refusal) await noteToldRefusal(read.caseId, refusal);
    const { deliverCaseRoutes } = await import('./case-route-job');
    return deliverCaseRoutes(read.caseId, opts.now ?? new Date());
  }
  const facts: CaseFacts = { ...read, told: read.told ?? (refusal ? { ok: false, refusal } : null) };
  // A complaint goes to the whole pair at once (his 26 ⭐): there is no «first him, then the deputy» about it.
  const whole = { escalated: facts.kind === 'complaint' };
  const recipients = await cardRecipients(facts.managerUserId, whole);
  const drawn = new Map<string, CaseCopy>();
  for (const userId of recipients) drawn.set(userId.toLowerCase(), await drawCaseCard(userId, facts, { deputy: false }));
  const now = opts.now ?? new Date();
  const queued = await db.transaction(async (tx) => {
    if (!(await claimCaseCard(tx, facts.caseId, now, refusal))) return null;
    let n = 0;
    for (const userId of await cardRecipients(facts.managerUserId, whole, tx)) {
      const copy = drawn.get(userId.toLowerCase());
      if (!copy) {
        logger.warn({ caseId: facts.caseId, userId }, '[agent] case card: a recipient appeared mid-write — gets the next card');
        continue;
      }
      n += await queueStaffTelegram(tx, { userIds: [userId], type: 'AgentCase', text: copy.text, extra: copy.extra });
    }
    return n;
  });
  if (queued === null) return 0;
  if (queued === 0) logger.warn({ caseId: facts.caseId }, '[agent] case card reached nobody');
  else await kickTelegramDrain();
  return queued;
}

/**
 * Every copy of the card, drawn again from the case as it stands — after the answer, the take, the climb, the week,
 * and once its holding line went or died (`refreshCasesHeldBy`). Rows of the people who may hold a copy
 * (`cardReaders`), the told line and the deputy line derived now; a copy that would read the same is left alone, and one
 * the purge blanked is never drawn again (the guard in the UPDATE — the purge deletes the case, so a read after it finds
 * nothing, and the guard covers the purge landing between the read and the write).
 */
export async function refreshCaseCard(caseId: string): Promise<number> {
  const facts = await readCaseFacts(caseId);
  if (!facts) return 0;
  // …and everybody it was ever put to: a colleague's copy is redrawn as HIS, whatever ended the question (judged P2-1).
  const readers = [...new Set([...(await cardReaders(facts.managerUserId)), ...facts.routes.map((r) => r.userId)])];
  const rows = await db
    .select({ id: notifications.id, userId: notifications.userId, payload: notifications.payload })
    .from(notifications)
    .where(
      and(
        eq(notifications.type, 'AgentCase'),
        inArray(notifications.userId, readers),
        sql`${notifications.payload}->>'caseId' = ${facts.caseId}`,
      ),
    );
  if (rows.length === 0) return 0;
  // On a complaint `escalated_at` is the clock of its last call (cases `claimComplaintReminder`), not a climb.
  const deputy = facts.escalatedAt && facts.kind !== 'complaint' ? (await seatSpeakers(facts.managerUserId)).deputy : null;
  const copies: AgentCopy[] = [];
  for (const r of rows) {
    const payload = (r.payload ?? {}) as Record<string, unknown>;
    const { text, extra } = await drawCaseCard(r.userId, facts, {
      deputy: deputy !== null && r.userId.toLowerCase() === deputy.toLowerCase(),
    });
    if (payload.text === text && payload.live === extra.live && (payload.kb ?? null) === (extra.kb ?? null) && Boolean(payload.codeOpen) === Boolean(extra.codeOpen)) continue;
    const [updated] = await db
      .update(notifications)
      .set({ payload: sql`${notifications.payload} || ${JSON.stringify({ ...extra, text })}::jsonb` })
      .where(and(eq(notifications.id, r.id), sql`(${notifications.payload}->>'text') IS DISTINCT FROM ${PURGED_CARD_TEXT}`))
      .returning({ id: notifications.id, type: notifications.type, payload: notifications.payload, userId: notifications.userId });
    if (updated) copies.push({ id: updated.id, type: updated.type, payload: (updated.payload ?? {}) as Record<string, unknown>, userId: updated.userId });
  }
  return editAgentCopies(copies);
}

/**
 * A draft that some question's card speaks of settled, or was withdrawn, or had its words replaced: the questions that
 * point at it say what became of their line. Found by the question's own pointer and never by the draft's parts (review
 * SEND-10): after his ✏️ the turn holds no line at all, and the card went on saying it goes with the reply.
 */
export async function refreshCasesHeldBy(draftId: string): Promise<void> {
  if (!(await agentEngineReady())) return;
  const rows = await db
    .select({ id: agentCases.id })
    .from(agentCases)
    .where(and(eq(agentCases.holdingDraftId, draftId), eq(agentCases.status, 'open')));
  for (const r of rows) {
    await refreshCaseCard(r.id).catch((err: unknown) => logger.warn({ err, caseId: r.id }, '[agent] case card not redrawn'));
  }
}

/**
 * The case's CLIMB (his 5 b, the draft card's own rule — escalate.ts `escalateDraft`, one table over): the seat's
 * case card unanswered for the working minutes goes to the DEPUTY too. His copy is drawn on the pool — the told line
 * as it stands, and the deputy line — then ONE short transaction asks that he is still the deputy and takes
 * the case's once-only claim (`claimCaseEscalation`: open, carded, not yet called again) before it queues the copy,
 * so two sweeps at once climb once, and an answer or a take that landed in between climbs nothing. After the commit
 * every copy is drawn again (the supervisor's keeps its words — the deputy line is the deputy's alone) and the drain
 * is woken; the copy carries no `silent`, so it rings. A deputy with no linked chat still counts as climbed — the
 * claim is the fact that the card WENT to him (the draft climb's rule).
 */
export async function climbCaseCard(caseId: string, deputy: string, now: Date): Promise<boolean> {
  const facts = await readCaseFacts(caseId);
  if (!facts || facts.status !== 'open' || facts.escalatedAt !== null || facts.cardedAt === null) return false;
  const copy = await drawCaseCard(deputy, facts, { deputy: true });
  const queued = await db.transaction(async (tx) => {
    if ((await seatSpeakers(facts.managerUserId, tx)).deputy !== deputy) return null;
    if (!(await claimCaseEscalation(tx, facts.caseId, now))) return null;
    return queueStaffTelegram(tx, { userIds: [deputy], type: 'AgentCase', text: copy.text, extra: copy.extra });
  });
  if (queued === null) return false;
  if (queued === 0) logger.warn({ caseId: facts.caseId }, '[agent] climbed case card queued for nobody');
  await refreshCaseCard(facts.caseId).catch((err: unknown) =>
    logger.warn({ err, caseId: facts.caseId }, '[agent] climbed case card not redrawn'),
  );
  await kickTelegramDrain();
  return true;
}

/** A case whose run died before its card — written by the sweep once the run has surely given up. */
export const CASE_CARD_LATE_MS = 10 * 60_000;

export async function cardMissingCases(now: Date = new Date()): Promise<number> {
  if (!(await agentEngineReady())) return 0;
  const inbox = await agentInboxReady();
  const rows = await db
    .select({ id: agentCases.id })
    .from(agentCases)
    .where(and(eq(agentCases.status, 'open'), isNull(agentCases.cardedAt), lte(agentCases.askedAt, new Date(now.getTime() - CASE_CARD_LATE_MS)),
        // Routed cases have their own caller, and one whose people sleep has no card yet on purpose (judged P1-1).
        inbox ? not(caseRoutedSql) : undefined))
    .orderBy(asc(agentCases.askedAt))
    .limit(50);
  let written = 0;
  for (const r of rows) {
    try {
      if ((await writeCaseCard(r.id, { now })) > 0) written++;
    } catch (err) {
      logger.warn({ err, caseId: r.id }, '[agent] missing case card not written');
    }
  }
  return written;
}
