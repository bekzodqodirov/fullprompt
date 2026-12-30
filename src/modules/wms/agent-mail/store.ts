import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { v5 as uuidv5, v7 as uuidv7 } from 'uuid';
import { db } from '../../platform/db/client';
import { attachments, mailBox, mailDrafts, mailMessages, mailThreads } from '../../platform/db/schema';
import { FileValidationError, saveAttachment } from '../../platform/files/service';
import { unsafeByContent, unsafeByName } from '../../platform/files/unsafe';
import { logger } from '../../platform/logger';
import { MailError, pullLetters, type MailAccount, type MailCursor, type PulledLetter } from '../../platform/mail/transport';
import { clipUnits, storableText } from '../../platform/text/clip';
import { newPart, skipReason, type LetterFacts } from './letter';

const NS = '6f0d2c1e-0179-4b7a-8c5d-9a3e1f7b2d40';
const BODY_MAX = 20_000;
export const MAIL_FILES_MAX = 10;
/** The file of a letter that could not be opened itself. */
export const LETTER_ITSELF = 'xat';

const mimeType = (raw: string | undefined) => (raw ?? '').split(';')[0]!.trim().toLowerCase();

interface ReadLetter extends LetterFacts {
  files: { name: string; type: string; body: Buffer }[];
  unread: boolean;
}

/** One letter opened. A letter that breaks the parser is not lost: a person is told it came. */
export async function openLetter(p: PulledLetter): Promise<ReadLetter> {
  const fallback = (unread: boolean): ReadLetter => ({
    messageId: p.envelope.messageId || `<${createHash('sha256').update(p.source ?? `${p.uid}:${p.envelope.from}:${p.envelope.subject}`).digest('hex')}@local>`,
    refs: [],
    from: p.envelope.from,
    name: p.envelope.name,
    subject: p.envelope.subject,
    text: '',
    sentAt: p.envelope.date ?? new Date(),
    headers: new Map(),
    files: [],
    unread,
  });
  if (!p.source) return fallback(true);
  try {
    const { simpleParser } = await import('mailparser');
    const opts = { skipImageLinks: true, skipTextToHtml: true, maxHtmlLengthToParse: 2_000_000 };
    const m = await simpleParser(p.source, opts);
    // The parser makes text of a letter that is ALL HTML, and none of one whose HTML stands beside a file or a logo —
    // most letters with an invoice. Handed back alone, that HTML is read by the same rules and the same limits.
    const text =
      m.text ||
      (m.html ? (await simpleParser(Buffer.concat([Buffer.from('MIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n'), Buffer.from(m.html)]), opts)).text : '') ||
      '';
    const sender = m.from?.value[0];
    const headers = new Map<string, string>();
    for (const { key, line } of m.headerLines) headers.set(key, line.slice(line.indexOf(':') + 1).trim());
    const refs = [m.inReplyTo ?? '', ...(Array.isArray(m.references) ? [...m.references].reverse() : [m.references ?? ''])]
      .flatMap((r) => r.match(/<[^<>\s]+>/gu) ?? []);
    return {
      ...fallback(false),
      ...(m.messageId ? { messageId: m.messageId } : {}),
      refs: [...new Set(refs)].slice(0, 50),
      from: (sender?.address ?? p.envelope.from).trim().toLowerCase(),
      name: (sender?.name ?? p.envelope.name).trim(),
      subject: (m.subject ?? '').replace(/\s+/gu, ' ').trim(),
      text: text.replace(/\r\n?/gu, '\n').trim(),
      sentAt: m.date && !Number.isNaN(m.date.getTime()) && m.date.getTime() <= Date.now() + 60_000 ? m.date : new Date(),
      headers,
      // A picture the letter's own text draws (a logo in a signature) is no paper of the customer's.
      files: m.attachments
        .filter((a) => !a.related && !(a.contentDisposition === 'inline' && a.contentType.startsWith('image/')))
        .map((a) => ({ name: a.filename ?? 'fayl', type: mimeType(a.contentType), body: a.content })),
    };
  } catch (err) {
    logger.warn({ err, uid: p.uid }, '[mail] letter not parsed');
    return fallback(true);
  }
}

/** Keeps the letter's files under the message's id — minted from the letter, so a second attempt finds the first one's. */
async function keepFiles(messageUuid: string, files: ReadLetter['files'], uploadedBy: string): Promise<{ name: string; why: string }[]> {
  const refused: { name: string; why: string }[] = [];
  for (const [i, f] of files.entries()) {
    const name = clipUnits(storableText(f.name).replace(/[\\/]/gu, '_'), 200);
    const unsafe = unsafeByName(f.name, f.type) ?? unsafeByContent(f.body);
    if (unsafe || i >= MAIL_FILES_MAX) {
      refused.push({ name, why: unsafe ?? 'too_many' });
      continue;
    }
    const id = uuidv5(`${messageUuid}:${i}`, NS);
    const [held] = await db.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, id));
    if (held) continue;
    try {
      await saveAttachment(
        { entityType: 'mail_message', entityId: messageUuid, fileName: name, contentType: f.type, body: f.body, uploadedBy },
        { id, keyName: `m${id.replace(/-/gu, '')}`, asPaper: true },
      );
    } catch (err) {
      if (!(err instanceof FileValidationError)) throw err;
      refused.push({ name, why: err.code });
    }
  }
  return refused;
}

/** One letter into its conversation. A second delivery of the same letter changes nothing. */
export async function keepLetter(l: ReadLetter, own: string, uploadedBy: string): Promise<'kept' | 'known' | 'skipped'> {
  const messageId = clipUnits(storableText(l.messageId), 900);
  const id = uuidv5(messageId, NS);
  const [known] = await db.select({ id: mailMessages.id }).from(mailMessages).where(eq(mailMessages.messageId, messageId));
  if (known) return 'known';
  const skipped = l.unread && l.from !== '' && l.from !== own ? null : skipReason(l, own);
  // A letter that names one of ours continues that conversation only from the same address: anybody may write any
  // reference in a header, and the AI's answer would then tell a stranger what was said to a customer.
  const [thread] =
    !skipped && l.refs.length > 0
      ? await db
          .select({ id: mailThreads.id })
          .from(mailMessages)
          .innerJoin(mailThreads, eq(mailThreads.id, mailMessages.threadId))
          .where(and(inArray(mailMessages.messageId, l.refs), eq(mailThreads.fromAddress, l.from), isNull(mailThreads.skipped)))
          .orderBy(desc(mailMessages.seq))
          .limit(1)
      : [];
  const refusedFiles = skipped
    ? []
    : [...(l.unread ? [{ name: LETTER_ITSELF, why: 'unread' }] : []), ...(await keepFiles(id, l.files, uploadedBy))];
  const body = skipped ? '' : clipUnits(storableText(thread ? newPart(l.text) : l.text), BODY_MAX);
  const subject = clipUnits(storableText(l.subject), 300);
  return db.transaction(async (tx) => {
    let threadId = thread?.id;
    if (!threadId) {
      threadId = uuidv7();
      await tx.insert(mailThreads).values({
        id: threadId,
        fromAddress: clipUnits(storableText(l.from), 300),
        fromName: clipUnits(storableText(l.name), 120) || null,
        subject,
        skipped,
        lastInAt: l.sentAt,
      });
    } else {
      await tx
        .update(mailThreads)
        .set({
          lastInAt: l.sentAt,
          closedAt: null,
          closedBy: null,
          // New papers are new figures: nobody has looked at them yet.
          ...(l.files.length > 0 ? { filesConfirmedAt: null, filesConfirmedBy: null } : {}),
        })
        .where(eq(mailThreads.id, threadId));
    }
    await tx.insert(mailMessages).values({ id, threadId, direction: 'in', messageId, subject, body, refusedFiles, sentAt: l.sentAt });
    return skipped ? 'skipped' : 'kept';
  });
}

/** Reads what is new in the box. The outcome is on `mail_box`, where the page and the alarm read it. */
export async function pullMail(
  account: MailAccount,
  uploadedBy: string,
  pull: typeof pullLetters = pullLetters,
): Promise<number> {
  const [box] = await db.select().from(mailBox);
  // Another address in `.env` is another box: its old letters are not requests to us either.
  const cursor: MailCursor | null = box && box.address === account.user ? { uidValidity: box.uidValidity, lastUid: box.lastUid } : null;
  const save = async (c: MailCursor) => {
    const set = { address: account.user, uidValidity: c.uidValidity, lastUid: c.lastUid };
    await db.insert(mailBox).values(set).onConflictDoUpdate({ target: mailBox.id, set });
  };
  let error: string | null = null;
  let n = 0;
  try {
    n = await pull(account, cursor, async (p) => void (await keepLetter(await openLetter(p), account.user, uploadedBy)), save);
  } catch (err) {
    if (!(err instanceof MailError)) logger.error({ err }, '[mail] box not read');
    error = err instanceof MailError ? err.fault : 'broken';
  }
  await db.execute(sql`
    INSERT INTO mail_box (address, uid_validity, last_uid, checked_at, ok_at, error)
    VALUES (${account.user}, 0, 0, now(), ${error === null ? sql`now()` : sql`NULL`}, ${error})
    ON CONFLICT (id) DO UPDATE SET checked_at = now(), error = ${error}
      ${error === null ? sql`, ok_at = now()` : sql``}`);
  return n;
}

export type MailThread = typeof mailThreads.$inferSelect;
export type MailMessage = typeof mailMessages.$inferSelect;
export type MailDraft = typeof mailDrafts.$inferSelect;
export interface MailFile {
  id: string;
  messageId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export async function threadOf(id: string): Promise<MailThread | null> {
  const [row] = await db.select().from(mailThreads).where(eq(mailThreads.id, id));
  return row ?? null;
}

export async function messagesOf(threadId: string): Promise<{ messages: MailMessage[]; files: MailFile[] }> {
  const messages = await db.select().from(mailMessages).where(eq(mailMessages.threadId, threadId)).orderBy(asc(mailMessages.seq));
  const files =
    messages.length === 0
      ? []
      : await db
          .select({ id: attachments.id, messageId: attachments.entityId, fileName: attachments.fileName, contentType: attachments.contentType, sizeBytes: attachments.sizeBytes })
          .from(attachments)
          .where(and(eq(attachments.entityType, 'mail_message'), inArray(attachments.entityId, messages.map((m) => m.id))))
          .orderBy(asc(attachments.createdAt), asc(attachments.id));
  return { messages, files: files.map((f) => ({ ...f, sizeBytes: Number(f.sizeBytes) })) };
}

/** The customer's newest letter — the one an answer answers. */
export const newestIn = (messages: readonly MailMessage[]): MailMessage | null => [...messages].reverse().find((m) => m.direction === 'in') ?? null;
