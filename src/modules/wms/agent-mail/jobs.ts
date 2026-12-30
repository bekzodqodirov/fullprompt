import type PgBoss from 'pg-boss';
import { eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { mailBox, mailDrafts } from '../../platform/db/schema';
import { clearSignal, raiseSignal } from '../../platform/diagnostics/signals';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { mailAccount, pullLetters } from '../../platform/mail/transport';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { readAgentConfig } from '../agent/config';
import { designated } from '../agent/designations';
import { mailConfig, mailPageUrl, mailReady } from './config';
import { answeredJobs, JOB_MAIL_WRITE, mayGoAlone, pressSend } from './decide';
import { claimWaiting, reapStalled, writeAnswer } from './run';
import { pullMail, type MailDraft } from './store';
import type { CallModel } from '../../platform/ai/model';

export const JOB_MAIL = 'agent.mail';
export const MAIL_SIGNAL = 'mail:box';
/** A box that cannot be read this long is told: letters are coming in and nobody sees them. */
const SILENT_MS = 30 * 60_000;

export const FAULT_WORDS: Record<string, string> = {
  login: 'pochta login yoki parolni qabul qilmayapti',
  connect: 'pochta serveriga ulanib bo‘lmayapti',
  broken: 'pochtani o‘qishda xatolik',
};

async function watchBox(now: Date): Promise<void> {
  const [box] = await db.select().from(mailBox);
  if (!box) return;
  if (box.error === null) return clearSignal(MAIL_SIGNAL).then(() => undefined);
  if (box.okAt && now.getTime() - box.okAt.getTime() < SILENT_MS && box.error !== 'login') return;
  const text = `📧 AI pochtasi ishlamayapti: ${FAULT_WORDS[box.error] ?? box.error}. Xatlar o‘qilmayapti.\n${mailPageUrl()}`;
  const raised = await raiseSignal(MAIL_SIGNAL, box.error);
  if (raised) await notifyStaffTelegram({ userIds: await designated('supervisor'), type: 'AgentMail', text });
}

/** Written, and — where he said «o'zi yuborsin» — sent when nothing speaks against it. */
export async function writeAndMaybeSend(draftId: string, deps: { callModel?: CallModel } = {}): Promise<MailDraft | null> {
  const done = await writeAnswer(draftId, deps);
  if (!done || done.createdBy !== null || !mayGoAlone(done) || !(await mailConfig()).auto) return done;
  const { outcome } = await pressSend({ draftId, actor: null }, { actorId: null, ip: null, userAgent: 'agent-mail' });
  if (outcome !== 'sent') logger.warn({ draftId, outcome }, '[mail] not sent by itself — it waits for a person');
  const [after] = await db.select().from(mailDrafts).where(eq(mailDrafts.id, draftId));
  return after ?? done;
}

/** One minute of the mailbox: what came, what is owed an answer, what the VED answered. */
export async function sweepMail(
  deps: { pull?: typeof pullLetters; now?: Date; write?: (draftId: string) => Promise<unknown> } = {},
): Promise<{ pulled: number; claimed: number }> {
  const idle = { pulled: 0, claimed: 0 };
  if (!(await mailReady())) return idle;
  const now = deps.now ?? new Date();
  await reapStalled(now);
  const config = await mailConfig();
  const account = mailAccount();
  const owner = (await readAgentConfig())?.ownerUserId;
  if (!config.on || !account || !owner) return idle;
  const pulled = await pullMail(account, owner, deps.pull);
  await watchBox(now);
  const claimed = await claimWaiting(now);
  // The model is not waited for here: the box is read again in a minute whatever it is thinking about.
  const write = deps.write ?? ((id: string) => enqueue(JOB_MAIL_WRITE, { draftId: id }, { retryLimit: 0 }));
  for (const id of claimed) await write(id);
  for (const { thread } of await answeredJobs()) {
    await notifyStaffTelegram({
      userIds: await designated('supervisor'),
      type: 'AgentMail',
      text: `🧮 VED hisobni tugatdi: ${thread.fromName ?? thread.fromAddress} (email).\nMijozga aytiladigan narxni sahifadagi «AIga ko‘rsatma» qatoriga yozing, AI xatni o‘zi tuzadi.\n${mailPageUrl(thread.id)}`,
    });
  }
  return { pulled, claimed: claimed.length };
}

/** Letters answered side by side: one long think must not hold the next customer. */
const WRITERS = 3;

export async function registerMailWorkers(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_MAIL);
  await boss.schedule(JOB_MAIL, '* * * * *');
  await boss.work(JOB_MAIL, async () => {
    const { pulled, claimed } = await sweepMail();
    if (pulled + claimed > 0) logger.info({ pulled, claimed }, 'mail');
  });
  await boss.createQueue(JOB_MAIL_WRITE);
  for (let i = 0; i < WRITERS; i++) {
    await boss.work<{ draftId: string }>(JOB_MAIL_WRITE, async (jobs) => {
      for (const job of jobs) await writeAndMaybeSend(job.data.draftId);
    });
  }
}
