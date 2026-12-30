import { desc, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { mailBox, mailDrafts, type MailDraftStatus } from '../../platform/db/schema';
import { eq } from 'drizzle-orm';
import { mediaOf } from '../agent/context';
import { readingCardLine } from '../agent/read-file';
import { readReasonWords } from '../agent/read-reasons';
import { readingsOf } from '../agent/read-store';
import { messagesOf, threadOf, type MailDraft, type MailMessage, type MailThread } from './store';

/** What the «Pochta» screens read. */

export const MAIL_TABS = ['kutyapti', 'hammasi', 'otkazilgan'] as const;
export type MailTab = (typeof MAIL_TABS)[number];
export const mailTabOf = (raw: unknown): MailTab => (MAIL_TABS as readonly unknown[]).includes(raw) ? (raw as MailTab) : 'kutyapti';

export interface MailRow {
  id: string;
  from: string;
  name: string | null;
  subject: string;
  skipped: string | null;
  lastInAt: Date;
  state: MailDraftStatus | 'new';
}

export async function mailRows(tab: MailTab): Promise<MailRow[]> {
  const rows = await db.execute<{ id: string; from_address: string; from_name: string | null; subject: string; skipped: string | null; last_in_at: string; state: MailDraftStatus | null }>(sql`
    SELECT t.id, t.from_address, t.from_name, t.subject, t.skipped, t.last_in_at::text, d.status AS state
      FROM mail_threads t
      LEFT JOIN LATERAL (SELECT status FROM mail_drafts WHERE thread_id = t.id ORDER BY created_at DESC, id DESC LIMIT 1) d ON true
     WHERE ${
       tab === 'otkazilgan'
         ? sql`t.skipped IS NOT NULL`
         : tab === 'hammasi'
           ? sql`t.skipped IS NULL`
           : sql`t.skipped IS NULL AND t.closed_at IS NULL AND (d.status IS NULL OR d.status IN ('writing', 'pending', 'sending', 'unknown', 'failed'))`
     }
     ORDER BY t.last_in_at DESC LIMIT 100`);
  return [...rows].map((r) => ({ id: r.id, from: r.from_address, name: r.from_name, subject: r.subject, skipped: r.skipped, lastInAt: new Date(r.last_in_at), state: r.state ?? 'new' }));
}

export async function mailBoxState(): Promise<{ address: string; okAt: Date | null; error: string | null } | null> {
  const [box] = await db.select().from(mailBox);
  return box ? { address: box.address, okAt: box.okAt, error: box.error } : null;
}

export interface LetterView extends MailMessage {
  files: { id: string; name: string; photo: boolean; read: string | null }[];
}

export async function mailThreadView(id: string): Promise<{ thread: MailThread; letters: LetterView[]; draft: MailDraft | null; calcId: string | null; readFigures: boolean } | null> {
  const thread = await threadOf(id);
  if (!thread) return null;
  const { messages, files } = await messagesOf(id);
  const views = await readingsOf(files.map((f) => f.id));
  const drafts = await db.select().from(mailDrafts).where(eq(mailDrafts.threadId, id)).orderBy(desc(mailDrafts.createdAt), desc(mailDrafts.id)).limit(50);
  return {
    thread,
    letters: messages.map((m) => ({
      ...m,
      files: files
        .filter((f) => f.messageId === m.id)
        .map((f) => {
          const v = views.get(f.id);
          const read = !v ? null : v.status === 'done' && v.result ? readingCardLine(v.result) : v.status === 'failed' || v.status === 'skipped' ? readReasonWords(v.reason) : '…';
          return { id: f.id, name: f.fileName, photo: mediaOf(f.contentType, f.fileName) === 'photo', read };
        }),
    })),
    draft: drafts[0] ?? null,
    calcId: drafts.find((d) => d.calcRequestId)?.calcRequestId ?? null,
    readFigures: thread.filesConfirmedAt === null && [...views.values()].some((v) => v.status === 'done'),
  };
}
