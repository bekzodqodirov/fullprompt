import { desc, eq, isNotNull, and, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { calcRequests, mailDrafts } from '../../platform/db/schema';
import { chatWindows, customerScriptOf, leadStageOf, measureCandidates, mediaOf, papersIn, type AgentContext, type ChatMessage, type ChatReading } from '../agent/context';
import { burstSince, lastAnswerOut } from '../agent/last-out';
import { sheetLine, sheetOf } from '../agent/read-sheet';
import { ensureReadings, readingsOf, type KeptFile } from '../agent/read-store';
import { messagesOf, newestIn, type MailFile, type MailMessage, type MailThread } from './store';

/**
 * A letter's conversation as the AI sotuvchi reads any chat (`AgentContext`), built by hand: the tools, the rules and
 * the policy are the same ones. What a mailbox cannot say is left empty — no address proves which client writes, so no
 * code, no cargo and no balance is ever served by e-mail.
 */

/** The agent's tables know a chat by a number. Telegram's own are positive, or short; these are far below any of them. */
const PEER_BASE = 8_000_000_000_000_000n;
export const mailPeer = (seq: bigint): bigint => -(PEER_BASE + seq);

/** A letter is longer than a chat line: the newest is read whole up to here, an older one is background. */
const NEWEST_CHARS = 7_000;
const OLDER_CHARS = 1_500;
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max)}\n(…xatning davomi qisqartirildi)`);

export function keptFiles(files: readonly MailFile[], messages: readonly MailMessage[]): KeptFile[] {
  const seq = new Map(messages.map((m) => [m.id, m.seq]));
  return files.map((f) => ({ attachmentId: f.id, tgMessageId: seq.get(f.messageId) ?? 0n, fileName: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes }));
}

/** The conversation's files put to the eyes (stage 2a) — true while any of them is still being read. */
export async function readFiles(thread: MailThread, ownerUserId: string): Promise<boolean> {
  const { messages, files } = await messagesOf(thread.id);
  const newest = newestIn(messages);
  const mine = files.filter((f) => f.messageId === newest?.id);
  if (mine.length === 0) return false;
  await ensureReadings({ managerUserId: ownerUserId, peerId: mailPeer(thread.seq) }, keptFiles(mine, messages));
  const views = await readingsOf(mine.map((f) => f.id));
  return [...views.values()].some((v) => v.status === 'queued' || v.status === 'reading');
}

/** The jobs this conversation's letters landed at the VED, newest first. */
async function calcsOf(threadId: string): Promise<AgentContext['openCalcs']> {
  const rows = await db
    .select({ id: calcRequests.id, section: calcRequests.section, at: calcRequests.requestedAt, done: calcRequests.completedAt, returned: calcRequests.returnReason })
    .from(mailDrafts)
    .innerJoin(calcRequests, eq(calcRequests.id, mailDrafts.calcRequestId))
    .where(and(eq(mailDrafts.threadId, threadId), isNotNull(mailDrafts.calcRequestId)))
    .orderBy(desc(calcRequests.requestedAt))
    .limit(5);
  return rows.map((r) => ({ requestId: r.id, section: r.section, createdAt: r.at, status: !r.done ? 'open' : r.returned ? 'returned' : 'answered' }));
}

export async function mailContext(thread: MailThread, ownerUserId: string): Promise<AgentContext> {
  const { messages: rows, files } = await messagesOf(thread.id);
  const kept = keptFiles(files, rows);
  const newest = newestIn(rows);
  const newestFirst = [...rows].reverse().map((m): ChatMessage => {
    const own = kept.filter((_, i) => files[i]!.messageId === m.id);
    const refused = m.refusedFiles.map((f) => f.name);
    const text = [cut(m.body, m.id === newest?.id ? NEWEST_CHARS : OLDER_CHARS), ...(refused.length > 0 ? [`[ochilmagan fayllar: ${refused.join(', ')}]`] : [])];
    return {
      ref: '',
      id: m.id,
      tgMessageId: m.seq,
      direction: m.direction,
      body: text.filter(Boolean).join('\n'),
      media: own[0] ? mediaOf(own[0].contentType, own[0].fileName) : null,
      fileName: own.length > 0 ? own.map((f) => f.fileName).join(', ') : null,
      sentAt: m.sentAt,
      autoSent: false,
      editedAt: null,
      ...(own.length > 0 ? { files: own } : {}),
    };
  });
  const { history, recent: messages } = chatWindows(newestFirst);
  const views = await readingsOf(messages.flatMap((m) => (m.files ?? []).map((f) => f.attachmentId)));
  let n = 0;
  const readings = messages.flatMap((m) =>
    (m.files ?? []).flatMap((f): ChatReading[] => {
      const v = views.get(f.attachmentId);
      // A person looked at the files and vouched for their figures; nobody else has.
      return v ? [{ ...v, ref: `R${++n}`, messageRef: m.ref, fileName: f.fileName, direction: m.direction, state: thread.filesConfirmedAt ? 'confirmed' : 'unconfirmed' }] : [];
    }),
  );
  const lead = [...messages].reverse().find((m) => m.direction === 'in') ?? null;
  if (thread.filesConfirmedAt && lead) {
    const sheet = sheetOf(papersIn({ readings }, 'confirmed'));
    if (sheet) lead.confirmed = sheetLine(sheet) || null;
  }
  return {
    managerUserId: ownerUserId,
    peerId: mailPeer(thread.seq),
    messages,
    history,
    anchor: lead,
    burst: burstSince(messages),
    lastOut: lastAnswerOut(messages),
    identity: { clientId: null, leadId: thread.leadId, strength: thread.leadId ? 'lead' : null, codes: [], customerName: thread.fromName, managerName: null, cargoAllowed: false },
    storedLocale: null,
    customerScript: customerScriptOf(messages),
    measures: measureCandidates(messages),
    openCalcs: await calcsOf(thread.id),
    ruleDecision: null,
    lastQuote: null,
    leadStage: thread.leadId ? await leadStageOf(thread.leadId) : null,
    readings,
  };
}

/** Conversations whose newest customer letter nobody has begun to answer, oldest first. */
export async function waitingThreads(limit: number): Promise<MailThread[]> {
  const rows = (await db.execute(sql`
    SELECT t.id FROM mail_threads t
      JOIN LATERAL (SELECT m.id, m.created_at FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in' ORDER BY m.seq DESC LIMIT 1) a ON true
     WHERE t.skipped IS NULL AND t.closed_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM mail_drafts d WHERE d.anchor_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM mail_drafts d WHERE d.thread_id = t.id AND d.status IN ('writing', 'sending'))
     ORDER BY a.created_at LIMIT ${limit}`)) as unknown as { id: string }[];
  const { threadOf } = await import('./store');
  return (await Promise.all(rows.map((r) => threadOf(r.id)))).filter((t): t is MailThread => t !== null);
}
