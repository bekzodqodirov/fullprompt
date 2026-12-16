import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentActs, agentCases, attachments, leads, notifications, tgMessageFlags, tgMessages } from '../../platform/db/schema';
import { isUuidShaped } from '../../platform/audit/fields';
import { logger } from '../../platform/logger';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { CUT_MARK, STAFF_TEXT_CAP } from '../../platform/notifications/staff-html';
import { actorGrants } from '../../platform/rbac/authorize';
import { clipText } from '../../platform/telegram/format';
import { canReadTg, seesAllTg } from '../crm/conversations';
import { conversationHref } from '../crm/conversation-row';
import { mayOpenLead } from '../crm/lead-door';
import { DEPUTY_LINE } from './card-io';
import { claimCaseCard, claimCaseEscalation, type CaseStatus } from './cases';
import { agentEngineReady } from './config';
import { chatForm, chatIdentity, identityLabel, mediaOf, type ChatMessage } from './context';
import { HOLDING_REFUSAL_WORDS, type HoldingRefusal } from './holding';
import { MASKED_PRICE, maskMoney } from './numbers';
import { MEDIA_WORD, clipName } from './prompt';
import { PURGED_CARD_TEXT, editAgentCopies, type AgentCopy } from './purge';
import { cardReaders, cardRecipients, seatSpeakers } from './speakers';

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

/** What the run did about the customer's holding line, printed on the card while the case is open. */
export type CaseTold = { ok: true; withReply: boolean } | { ok: false; refusal: HoldingRefusal | 'failed' } | null;

/** A thrown write of the line alone (`queueHoldingLine` failed) — the one refusal no decision names. */
const FAILED_WORDS = 'yozishda xato bo‘ldi';

/** The line a closed state prints in place of the told line — the card stays true after the answer moves it on. */
export const CASE_STATUS_LINES: Record<Exclude<CaseStatus, 'open'>, string> = {
  answered: '✍️ Javob olindi — AI mijozga javob yozadi.',
  relayed: '✅ Javob asosida AI mijozga javob tayyorladi.',
  // The one writer of `closed` is a 🙋 on the chat (cases `closeCasesOfTakenChat`); of `expired`, the week and the
  // customer's line grown too old for the answer (`expireUnansweredCases`, `expireAnsweredCase`); of `cancelled`, an
  // answer that could not be relayed while the same question was asked again on a newer card (`reopenAnsweredCase`).
  closed: '🙋 Suhbatni xodim o‘z qo‘liga oldi — bu savolga AI javob yozmaydi.',
  expired: '⌛ Javob muddati o‘tdi — AI mijozga yozolmaydi, o‘zingiz yozing.',
  cancelled: '✖️ Shu savol yangi kartada turibdi — javobni o‘sha yerda yozing.',
};

export function caseToldLine(told: CaseTold): string | null {
  if (told === null) return null;
  if (told.ok) return told.withReply ? 'Mijozga kutish xabari javob bilan birga ketadi.' : 'Mijozga kutish xabari yuboriladi.';
  const words = told.refusal === 'failed' ? FAILED_WORDS : HOLDING_REFUSAL_WORDS[told.refusal];
  return `Mijozga kutish xabari ketmadi — ${words}.`;
}

/** A `told` read back off a stored copy — only a shape this module writes; anything else reads as «nothing said». */
export function storedTold(value: unknown): CaseTold {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.ok === true && typeof v.withReply === 'boolean') return { ok: true, withReply: v.withReply };
  if (v.ok === false && typeof v.refusal === 'string') {
    const r = v.refusal;
    if (r === 'failed') return { ok: false, refusal: 'failed' };
    if (Object.hasOwn(HOLDING_REFUSAL_WORDS, r)) return { ok: false, refusal: r as HoldingRefusal };
  }
  return null;
}

export interface CaseQuote {
  body: string;
  media: ChatMessage['media'];
  fileName: string | null;
}

export interface CaseCardInput {
  label: string;
  question: string;
  status: CaseStatus;
  /** This copy is the deputy's, and the case climbed to him (`escalated_at`). */
  deputy: boolean;
  told: CaseTold;
  quotes: readonly CaseQuote[];
  /** The reader's own link to the chat's thread page — absolute, or null. */
  link: string | null;
}

/** One quoted line as the model read it (`chatForm`), money masked, on one line — media in the prompt's own words. */
export function quoteLine(q: CaseQuote): string {
  const name = q.fileName && q.media === 'document' ? `: ${clipName(q.fileName)}` : '';
  const media = q.media ? `[${MEDIA_WORD[q.media] ?? 'media'}${name}]` : '';
  const body = maskMoney(chatForm(q.body), MASKED_PRICE).replace(/\s*\n\s*/gu, ' ').trim();
  const text = [media, body].filter((s) => s !== '').join(' ');
  return `│ ${text === '' ? '—' : text}`;
}

export function caseCardText(c: CaseCardInput): string {
  const head: string[] = [`❓ AI so‘rayapti · ${clipText(c.label.trim() === '' ? '—' : c.label, 60)}`];
  if (c.status === 'open') {
    if (c.deputy) head.push(`ℹ️ ${DEPUTY_LINE}`);
    const told = caseToldLine(c.told);
    if (told) head.push(`ℹ️ ${told}`);
  } else {
    head.push(CASE_STATUS_LINES[c.status]);
  }
  head.push('', maskMoney(c.question.trim(), MASKED_PRICE));
  const fixed = head.join('\n');
  const tail = c.link ? `\n\n🔗 ${c.link}` : '';

  // The customer's lines, newest kept: walk back from the newest until the cap (the draft card's own walk).
  const room = STAFF_TEXT_CAP - fixed.length - tail.length - 40;
  const lines = c.quotes.map(quoteLine);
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
  const quoted = kept.length > 0 ? `\n\n💬 Mijoz:\n${kept.join('\n')}` : '';
  return `${fixed}${quoted}${tail}`;
}

/** Everything a copy of the card is drawn from — read on the pool, never inside a transaction. */
export interface CaseFacts {
  caseId: string;
  managerUserId: string;
  peerId: bigint;
  status: CaseStatus;
  question: string;
  askedAt: Date;
  escalatedAt: Date | null;
  cardedAt: Date | null;
  /** The chat's CURRENT name (`identityLabel`) — a lead won into a code since the question reads as the code. */
  label: string;
  quotes: CaseQuote[];
  clientId: string | null;
  leadId: string | null;
  leadOwnerId: string | null;
}

/** The cited lines one case may print — the tool's own cap (acts.ts `CITED_MAX`). */
const QUOTES_MAX = 20;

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
  const [row] = await db.select().from(agentCases).where(eq(agentCases.id, caseId.toLowerCase()));
  if (!row) return null;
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
  if (msgs.length === 0) msgs = await pick(and(eq(tgMessages.tgMessageId, row.anchorTgMessageId)));

  const withMedia = msgs.filter((m) => m.hasMedia).map((m) => m.id);
  const firstFile = new Map<string, { contentType: string | null; fileName: string | null }>();
  if (withMedia.length > 0) {
    const files = await db
      .select({ entityId: attachments.entityId, contentType: attachments.contentType, fileName: attachments.fileName })
      .from(attachments)
      .where(and(eq(attachments.entityType, 'tg_message'), inArray(attachments.entityId, withMedia)))
      .orderBy(asc(attachments.createdAt));
    for (const f of files) if (!firstFile.has(f.entityId)) firstFile.set(f.entityId, f);
  }
  const quotes: CaseQuote[] = msgs.map((m) => {
    const file = firstFile.get(m.id) ?? null;
    return {
      body: m.body ?? '',
      media: m.hasMedia ? (mediaOf(file?.contentType ?? null, file?.fileName ?? null) ?? 'other') : null,
      fileName: file?.fileName ?? null,
    };
  });

  const identity = await chatIdentity(managerUserId, row.peerId);
  const leadOwnerId =
    identity.leadId && !identity.clientId
      ? ((await db.select({ ownerId: leads.ownerId }).from(leads).where(eq(leads.id, identity.leadId)))[0]?.ownerId ?? null)
      : null;

  return {
    caseId: row.id,
    managerUserId,
    peerId: row.peerId,
    status: row.status as CaseStatus,
    question: row.question,
    askedAt: row.askedAt,
    escalatedAt: row.escalatedAt,
    cardedAt: row.cardedAt,
    label: identityLabel(identity),
    quotes,
    clientId: identity.clientId,
    leadId: identity.leadId,
    leadOwnerId,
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
export async function caseLinkFor(readerId: string, facts: CaseFacts): Promise<string | null> {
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

export async function drawCaseCard(readerId: string, facts: CaseFacts, opts: { told: CaseTold; deputy: boolean }): Promise<CaseCopy> {
  const link = await caseLinkFor(readerId, facts);
  const text = caseCardText({
    label: facts.label,
    question: facts.question,
    status: facts.status,
    deputy: opts.deputy,
    told: opts.told,
    quotes: facts.quotes,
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
      told: opts.told,
    },
  };
}

/**
 * The FIRST card of a case — once (`claimCaseCard` stamps `carded_at` in the same transaction as the rows), to the
 * pair the number's cards go to today (`cardRecipients`). Each copy is drawn on the pool before the transaction (the
 * link asks the reader's grants); inside it the recipients are read again and a copy goes only to a person it was
 * drawn for — a designation changed in between gets the next card, never a copy drawn for somebody else.
 */
export async function writeCaseCard(caseId: string, opts: { told: CaseTold; now?: Date }): Promise<number> {
  const facts = await readCaseFacts(caseId);
  if (!facts || facts.status !== 'open' || facts.cardedAt !== null) return 0;
  const recipients = await cardRecipients(facts.managerUserId);
  const drawn = new Map<string, CaseCopy>();
  for (const userId of recipients) drawn.set(userId.toLowerCase(), await drawCaseCard(userId, facts, { told: opts.told, deputy: false }));
  const now = opts.now ?? new Date();
  const queued = await db.transaction(async (tx) => {
    if (!(await claimCaseCard(tx, facts.caseId, now))) return null;
    let n = 0;
    for (const userId of await cardRecipients(facts.managerUserId, {}, tx)) {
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
 * Every copy of the card, drawn again from the case as it stands — after the answer, the take, the climb, the week.
 * Rows of the people who may hold a copy (`cardReaders`), each with the told line its first copy carried and the
 * deputy line derived now; a copy the purge blanked is never drawn again (the guard in the UPDATE — the purge deletes
 * the case, so a read after it finds nothing, and the guard covers the purge landing between the read and the write).
 */
export async function refreshCaseCard(caseId: string): Promise<number> {
  const facts = await readCaseFacts(caseId);
  if (!facts) return 0;
  const readers = await cardReaders(facts.managerUserId);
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
  const deputy = facts.escalatedAt ? (await seatSpeakers(facts.managerUserId)).deputy : null;
  const copies: AgentCopy[] = [];
  for (const r of rows) {
    const payload = (r.payload ?? {}) as Record<string, unknown>;
    const { text, extra } = await drawCaseCard(r.userId, facts, {
      told: storedTold(payload.told),
      deputy: deputy !== null && r.userId.toLowerCase() === deputy.toLowerCase(),
    });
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
 * The told line the case's copies carry — the FIRST one written. What the customer was told is one fact whoever
 * reads the card, so the deputy's copy prints the supervisor's line; null while no copy exists. Read over the
 * people who may hold a copy (`cardReaders`), which is also the index (`notifications_user_idx`).
 */
async function storedToldOfCase(caseId: string, readers: readonly string[]): Promise<CaseTold> {
  if (readers.length === 0) return null;
  const [row] = await db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(
      and(
        eq(notifications.type, 'AgentCase'),
        inArray(notifications.userId, [...readers]),
        sql`${notifications.payload}->>'caseId' = ${caseId}`,
      ),
    )
    .orderBy(asc(notifications.createdAt))
    .limit(1);
  return storedTold(((row?.payload ?? {}) as Record<string, unknown>).told);
}

/**
 * The told line a case's card carries, for a reader outside the bot (the AI page's «Savollar») — the same first copy
 * the bot redraws from, so the page and the card say the same thing about what the customer was told.
 */
export async function caseToldOf(caseId: string, managerUserId: string): Promise<CaseTold> {
  return storedToldOfCase(caseId, await cardReaders(managerUserId));
}

/**
 * The case's CLIMB (his 5 b, the draft card's own rule — escalate.ts `escalateDraft`, one table over): the seat's
 * case card unanswered for the working minutes goes to the DEPUTY too. His copy is drawn on the pool — the told line
 * the first copy carries, and the deputy line — then ONE short transaction asks that he is still the deputy and takes
 * the case's once-only claim (`claimCaseEscalation`: open, carded, not yet called again) before it queues the copy,
 * so two sweeps at once climb once, and an answer or a take that landed in between climbs nothing. After the commit
 * every copy is drawn again (the supervisor's keeps its words — the deputy line is the deputy's alone) and the drain
 * is woken; the copy carries no `silent`, so it rings. A deputy with no linked chat still counts as climbed — the
 * claim is the fact that the card WENT to him (the draft climb's rule).
 */
export async function climbCaseCard(caseId: string, deputy: string, now: Date): Promise<boolean> {
  const facts = await readCaseFacts(caseId);
  if (!facts || facts.status !== 'open' || facts.escalatedAt !== null || facts.cardedAt === null) return false;
  const told = await storedToldOfCase(caseId, await cardReaders(facts.managerUserId));
  const copy = await drawCaseCard(deputy, facts, { told, deputy: true });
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
  const rows = await db
    .select({ id: agentCases.id })
    .from(agentCases)
    .where(and(eq(agentCases.status, 'open'), isNull(agentCases.cardedAt), lte(agentCases.askedAt, new Date(now.getTime() - CASE_CARD_LATE_MS))))
    .orderBy(asc(agentCases.askedAt))
    .limit(50);
  let written = 0;
  for (const r of rows) {
    try {
      if ((await writeCaseCard(r.id, { told: null, now })) > 0) written++;
    } catch (err) {
      logger.warn({ err, caseId: r.id }, '[agent] missing case card not written');
    }
  }
  return written;
}
