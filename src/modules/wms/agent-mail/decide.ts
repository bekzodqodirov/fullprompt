import { and, eq, inArray, sql } from 'drizzle-orm';
import { v5 as uuidv5, v7 as uuidv7 } from 'uuid';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { attachments, calcRequests, leads, mailDrafts, mailMessages, mailThreads, users } from '../../platform/db/schema';
import { violatedUnique } from '../../platform/db/errors';
import { getStorage } from '../../platform/files/storage';
import { saveAttachment } from '../../platform/files/service';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { mailAccount, sendLetter } from '../../platform/mail/transport';
import { readyTextSettings } from '../../platform/settings/service';
import { clipUnits, storableText } from '../../platform/text/clip';
import { readAgentConfig } from '../agent/config';
import { calcFileCopyId } from '../agent/calc-files';
import { freightZoneOf } from '../agent/decide';
import { estimatesStand } from '../agent/estimate-check';
import { namesMoney } from '../agent/numbers';
import { ownerPolicyFor } from '../agent/policy-input';
import type { PolicyHit } from '../agent/policy';
import type { ComposedAction } from '../agent/types';
import { mailConfig, mayReadMail } from './config';
import { mailPeer } from './context';
import { quoted, replySubject } from './letter';
import { claimDraft, mailPolicy } from './run';
import { messagesOf, newestIn, threadOf, type MailDraft, type MailThread } from './store';
import { mailRunOf } from './types';

export const JOB_MAIL_WRITE = 'agent.mail-write';

export interface MailActor {
  id: string;
  roles: readonly string[];
}

export const PRESS_OUTCOMES = [
  'sent', 'unsure', 'forbidden', 'gone', 'moved', 'empty', 'too_long', 'blocked', 'price_moved', 'money_stopped', 'not_configured', 'calc_refused', 'later', 'login', 'refused', 'busy',
] as const;
export type PressOutcome = (typeof PRESS_OUTCOMES)[number];
export interface Press {
  outcome: PressOutcome;
  /** Why it is not sent — for `blocked`. */
  hits?: PolicyHit[];
}

const LETTER_NS = 'b1f0a6c2-0179-4e55-9d3a-51c7e8f2ab90';
export const OWN_MAX = 10_000;

/** The sender: replaceable by a test. */
let post: typeof sendLetter = sendLetter;
export function __setMailSender(next: typeof sendLetter | null): void {
  post = next ?? sendLetter;
}

/** The VED's job a letter asks for, landed once per draft however often the press is repeated. */
async function landJob(
  thread: MailThread,
  draft: MailDraft,
  action: Extract<ComposedAction, { type: 'calc_submit' }>,
  collectedBy: string,
  machine: boolean,
): Promise<string | null> {
  if (draft.calcRequestId) return draft.calcRequestId;
  const { landIntake } = await import('../calc/intake-land');
  const noteId = uuidv5(draft.id, LETTER_NS);
  const { messages, files } = await messagesOf(thread.id);
  let copied = 0;
  for (const f of files.slice(-10)) {
    const id = calcFileCopyId(noteId, f.id);
    try {
      const [held] = await db.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, id));
      if (!held) {
        const [row] = await db.select({ key: attachments.storageKey }).from(attachments).where(eq(attachments.id, f.id));
        const body = await getStorage().get(row!.key);
        await saveAttachment(
          { entityType: 'crm_activity', entityId: noteId, fileName: f.fileName, contentType: f.contentType, body, uploadedBy: collectedBy },
          { id, keyName: `c${id.replace(/-/gu, '')}` },
        );
      }
      copied += 1;
    } catch (err) {
      if (violatedUnique(err) !== null) copied += 1;
      else logger.warn({ err, file: f.id }, '[mail] a letter’s file not copied to the VED');
    }
  }
  const [me] = await db.select({ name: users.fullName }).from(users).where(eq(users.id, collectedBy));
  const [lead] = thread.leadId
    ? await db.select({ id: leads.id, name: leads.name, ownerId: leads.ownerId }).from(leads).where(eq(leads.id, thread.leadId))
    : [];
  const cited = messages.filter((m) => m.direction === 'in' && action.citedMessageIds.includes(m.id));
  const target = await landIntake({
    noteId,
    section: action.section,
    facts: action.facts,
    steps: [
      `AI sotuvchi mijozning emailidan yig'di: ${thread.fromAddress}.`,
      "Kelib chiqish sertifikati: kompaniya o'zi oladi",
      ...(action.fromOurWarehouse ? ['Narx Xitoydagi omborimizdan; zavoddan omborgacha olib kelish alohida.'] : []),
      ...(action.fromFile ? ['Tovarlar xatdagi fayldan o‘qildi (AI o‘qidi, xodim tasdiqladi) — asl fayl ilovada, tekshiring.'] : []),
      ...(action.toCityAssumed ? ['Manzil o‘qilmadi — Toshkent deb olindi, mijoz so‘zlarini tekshiring.'] : []),
    ],
    fileCount: copied,
    material: cited.map((m) => clipUnits(m.body, 3000)).filter(Boolean),
    collectedBy,
    collectedByName: me?.name ?? '',
    client: null,
    lead: lead ?? null,
    leadName: thread.fromName ?? thread.fromAddress,
    leadPhone: null,
    hasCertificate: true,
    freightZone: freightZoneOf(action),
    intakeDoor: null,
    machine,
  });
  if (!target.queued || !target.requestId) return null;
  if (target.kind === 'lead' && !thread.leadId) await db.update(mailThreads).set({ leadId: target.id }).where(eq(mailThreads.id, thread.id));
  await db.update(mailDrafts).set({ calcRequestId: target.requestId }).where(eq(mailDrafts.id, draft.id));
  return target.requestId;
}

/**
 * The one way a letter leaves: judged with the world of this moment, claimed, its VED job landed, sent, and written
 * into the conversation. `actor` null is the machine's own press («o'zi yuborsin»).
 */
export async function pressSend(
  input: { draftId: string; actor: MailActor | null; body?: string },
  ctx: AuditContext,
): Promise<Press> {
  if (input.actor && !(await mayReadMail(input.actor))) return { outcome: 'forbidden' };
  const [draft] = await db.select().from(mailDrafts).where(eq(mailDrafts.id, input.draftId));
  if (!draft || draft.status !== 'pending') return { outcome: 'gone' };
  const thread = await threadOf(draft.threadId);
  if (!thread) return { outcome: 'gone' };
  const account = mailAccount();
  if (!account) return { outcome: 'not_configured' };
  const { messages } = await messagesOf(thread.id);
  const letter = newestIn(messages);
  if (!letter || letter.id !== draft.anchorId) return { outcome: 'moved' };
  const typed = input.body === undefined ? null : storableText(input.body).replace(/\r\n?/gu, '\n').trim();
  const body = typed ?? draft.body;
  if (body === '') return { outcome: 'empty' };
  if (body.length > OWN_MAX) return { outcome: 'too_long' };
  const own = draft.ownText || (typed !== null && typed !== draft.body);
  const run = mailRunOf(draft.run);
  const config = await readAgentConfig();
  if (own) {
    if (!input.actor) return { outcome: 'forbidden' };
    // A person's own letter: only what would be wrong in anybody's hand — another customer's code, our inner numbers.
    const { blocks } = await ownerPolicyFor(body, [], null);
    const hits = blocks.filter((h) => h.code !== 'too_long');
    if (hits.length > 0) return { outcome: 'blocked', hits };
  } else {
    if (!run.memory || !config?.ownerUserId) return { outcome: 'blocked', hits: [{ rule: 'G1', code: 'memory_missing', detail: '' }] };
    const policy = await mailPolicy(
      { managerUserId: config.ownerUserId, peerId: mailPeer(thread.seq), identity: { clientId: null, leadId: thread.leadId, strength: null, codes: [], customerName: thread.fromName, managerName: null, cargoAllowed: false } },
      body,
      run.memory,
    );
    if (!policy.ok) return { outcome: 'blocked', hits: policy.blocks };
    const stands = await estimatesStand(run.memory.estimates, new Date());
    if (stands !== null && stands !== 'stands') return { outcome: 'price_moved' };
    if (namesMoney(body) && (await readyTextSettings()).stopMoney) return { outcome: 'money_stopped' };
  }
  const now = new Date();
  const [claimed] = await db
    .update(mailDrafts)
    .set({ status: 'sending', body, ownText: own, decidedBy: input.actor?.id ?? null, decidedAt: now, error: null })
    .where(and(eq(mailDrafts.id, draft.id), eq(mailDrafts.status, 'pending')))
    .returning();
  if (!claimed) return { outcome: 'gone' };
  const back = async (outcome: PressOutcome): Promise<Press> => {
    await db.update(mailDrafts).set({ status: 'pending', error: outcome }).where(and(eq(mailDrafts.id, draft.id), eq(mailDrafts.status, 'sending')));
    return { outcome };
  };
  const collector = input.actor?.id ?? config?.ownerUserId;
  try {
    // The letter says «sent for calculation», so the job goes first.
    for (const action of run.actions) {
      if (action.type !== 'calc_submit' || !collector) continue;
      if (!(await landJob(thread, claimed, action, collector, input.actor === null))) return await back('calc_refused');
    }
  } catch (err) {
    logger.warn({ err, draftId: draft.id }, '[mail] job not landed');
    return back('calc_refused');
  }
  const { signature } = await mailConfig();
  const subject = replySubject(letter.subject || thread.subject);
  const messageId = `<${draft.id}@${account.user.split('@')[1]}>`;
  const answer = await post(account, {
    to: thread.fromAddress,
    fromName: signature.split('\n')[0]!.trim() || 'GSR LOGISTICS',
    subject,
    text: `${body}${signature.trim() ? `\n\n${signature.trim()}` : ''}\n\n${quoted({ body: letter.body, name: thread.fromName, from: thread.fromAddress })}`,
    messageId,
    inReplyTo: letter.messageId,
    references: messages.slice(-20).map((m) => m.messageId),
  });
  if (!answer.ok && answer.why !== 'unsure') return back(answer.why);
  await db.transaction(async (tx) => {
    await tx
      .update(mailDrafts)
      .set(answer.ok ? { status: 'sent', sentAt: new Date() } : { status: 'unknown' })
      .where(and(eq(mailDrafts.id, draft.id), inArray(mailDrafts.status, ['sending', 'unknown'])));
    // An unsure letter is written too: the next answer must know what may already have been said.
    await tx
      .insert(mailMessages)
      .values({ id: uuidv7(), threadId: thread.id, direction: 'out', messageId, subject, body, sentAt: new Date() })
      .onConflictDoNothing();
    await writeAudit(tx, ctx, { entityType: 'mail_thread', entityId: thread.id, action: 'update', after: { mailSent: thread.fromAddress, via: input.actor ? 'person' : 'auto', ownText: own } });
  });
  return { outcome: answer.ok ? 'sent' : 'unsure' };
}

/** May this answer go with nobody's ✅? Only when nothing at all speaks against it. */
export function mayGoAlone(d: Pick<MailDraft, 'status' | 'body' | 'question' | 'instruction' | 'run'>): boolean {
  const run = mailRunOf(d.run);
  return d.status === 'pending' && d.body !== '' && !d.question && d.instruction === null && run.blocks.length === 0 && run.warnings.length === 0 && run.notes.length === 0 && run.category !== 'complaint';
}

/** «Kerak emas»: the letter gets no answer. A new letter from the same person opens it again. */
export async function rejectDraft(draftId: string, actor: MailActor, ctx: AuditContext): Promise<'done' | 'forbidden' | 'gone'> {
  if (!(await mayReadMail(actor))) return 'forbidden';
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(mailDrafts)
      .set({ status: 'rejected', decidedBy: actor.id, decidedAt: new Date() })
      .where(and(eq(mailDrafts.id, draftId), eq(mailDrafts.status, 'pending')))
      .returning();
    if (!row) return 'gone' as const;
    await tx.update(mailThreads).set({ closedAt: new Date(), closedBy: actor.id }).where(eq(mailThreads.id, row.threadId));
    await writeAudit(tx, ctx, { entityType: 'mail_thread', entityId: row.threadId, action: 'update', after: { mailClosed: true } });
    return 'done' as const;
  });
}

export type RedraftOutcome = 'queued' | 'forbidden' | 'gone' | 'busy' | 'too_long';
/** Another answer to the same letter: with a person's words of what to say, or with the files' figures vouched for. */
export async function askRedraft(
  input: { threadId: string; actor: MailActor; instruction: string; confirmFiles?: boolean },
  ctx: AuditContext,
): Promise<RedraftOutcome> {
  if (!(await mayReadMail(input.actor))) return 'forbidden';
  const instruction = storableText(input.instruction).trim();
  if (instruction.length > 2000) return 'too_long';
  const letter = newestIn((await messagesOf(input.threadId)).messages);
  if (!letter) return 'gone';
  if (input.confirmFiles) {
    await db.update(mailThreads).set({ filesConfirmedAt: new Date(), filesConfirmedBy: input.actor.id }).where(eq(mailThreads.id, input.threadId));
    await writeAudit(db, ctx, { entityType: 'mail_thread', entityId: input.threadId, action: 'update', after: { mailFilesConfirmed: true } });
  }
  const draft = await claimDraft(input.threadId, letter.id, { createdBy: input.actor.id, ...(instruction ? { instruction } : {}) });
  if (!draft) return 'busy';
  await db.update(mailThreads).set({ closedAt: null, closedBy: null }).where(eq(mailThreads.id, input.threadId));
  await enqueue(JOB_MAIL_WRITE, { draftId: draft.id }, { retryLimit: 0 });
  return 'queued';
}

/** A person's own letter where the AI wrote none. */
export async function sendOwn(input: { threadId: string; actor: MailActor; body: string }, ctx: AuditContext): Promise<Press> {
  if (!(await mayReadMail(input.actor))) return { outcome: 'forbidden' };
  const letter = newestIn((await messagesOf(input.threadId)).messages);
  if (!letter) return { outcome: 'gone' };
  if (input.body.trim() === '') return { outcome: 'empty' };
  if (input.body.length > OWN_MAX) return { outcome: 'too_long' };
  const draft = await claimDraft(input.threadId, letter.id, { createdBy: input.actor.id });
  if (!draft) return { outcome: 'busy' };
  await db.update(mailDrafts).set({ status: 'pending', body: storableText(input.body).trim(), ownText: true }).where(and(eq(mailDrafts.id, draft.id), eq(mailDrafts.status, 'writing')));
  return pressSend({ draftId: draft.id, actor: input.actor }, ctx);
}

/** The VED answered a job a letter landed: whoever answers the mail is told where to write the price. */
export async function answeredJobs(): Promise<{ thread: MailThread; requestId: string }[]> {
  const rows = await db
    .update(mailDrafts)
    .set({ run: sql`${mailDrafts.run} || '{"calcTold": true}'::jsonb` })
    .where(
      and(
        sql`NOT (${mailDrafts.run} ? 'calcTold')`,
        inArray(
          mailDrafts.calcRequestId,
          db.select({ id: calcRequests.id }).from(calcRequests).where(sql`${calcRequests.completedAt} IS NOT NULL AND ${calcRequests.completedAt} > now() - interval '7 days'`),
        ),
      ),
    )
    .returning({ threadId: mailDrafts.threadId, requestId: mailDrafts.calcRequestId });
  const out: { thread: MailThread; requestId: string }[] = [];
  for (const r of rows) {
    const thread = await threadOf(r.threadId);
    if (thread) out.push({ thread, requestId: r.requestId! });
  }
  return out;
}
