import { inArray } from 'drizzle-orm';
import { writeAudit } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { tgMessages } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { readAgentComplaintRemindMinutes, readAgentRouting, readAgentWorkTime } from '../../platform/settings/service';
import { drawCaseCard, readCaseFacts, refreshCaseCard, writeCaseCard } from './case-card';
import {
  CASE_ANSWER_MAX,
  claimComplaintReminder,
  closeComplaintInTx,
  COMPLAINT_KEY,
  lastComplaintClosedAt,
  openCase,
  openComplaintOf,
  readCase,
  saveComplaintDecisionInTx,
  standingComplaints,
} from './cases';
import { complaintIn } from './complaint';
import { agentInboxReady } from './config';
import type { ChatMessage } from './context';
import { queueHoldingLine, type HoldingRefusal } from './holding';
import type { AgentLocale } from './locale';
import { withdrawWaitingLoneLines } from './outbox-parts';
import { cardRecipients, maySpeakForSeat } from './speakers';
import { isWorkMoment, workMinutesBetween } from './work-clock';

/**
 * A COMPLAINT is the pair's, from its first word to «✅ Yopildi» (stage 3a P5, his 26 ⭐): the customer is told at once
 * that the head has it, both of the pair get the card together, it rings again every `agent_complaint_remind_minutes`
 * of working time, and until they close it the machine quotes nothing and promises nothing by itself (auto-gate
 * `complaint`). It has no week, 🙋 does not close it, and no colleague is asked about it.
 *
 * What raises it: the customer's own words (`complaint.ts`, the reader the gate already trusts) — read BEFORE the model
 * is called, so he is told in seconds and not after it — or the model's own `complaint` label. Never the model's word
 * for what happened: the card quotes him.
 *
 * The routing setting decides only whether a NEW one is opened (`topics`); one that stands is reminded, told and closed
 * whatever the setting says now — a card in somebody's hands is answered. Under `pair` with none open every reader here
 * says «no», and the chat is stage 1b's to the byte.
 */

/** What the card says under the customer's quoted words. Fixed: the model describes no complaint. */
export const COMPLAINT_QUESTION = 'Mijoz shikoyat qilyapti yoki odam so‘rayapti — xabarlarini o‘qing.';

interface ComplaintChat {
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
}

/** May a NEW complaint be opened now? Asked on the pool, before any transaction. */
async function complaintsOpen(): Promise<boolean> {
  return (await agentInboxReady()) && (await readAgentRouting()) === 'topics';
}

/**
 * The chat's complaint: the one that stands, or a new one. The questions of this chat that stand with colleagues leave
 * them for the head in the same transaction (L3) and stay OPEN there: he complained, he did not stop asking — a
 * question closed here would be answered by nobody. The one hand-over, `handOpenQuestionsToPair`, is the one `openAskedCase` uses too.
 */
async function openComplaint(
  chat: ComplaintChat,
  at: { runId: string | null; anchor: bigint; burstSeenAt: Date | null; now: Date },
): Promise<{ caseId: string; created: boolean } | null> {
  const { handOpenQuestionsToPair } = await import('./case-open');
  const out = await db.transaction(async (tx) => {
    const handed = await handOpenQuestionsToPair(chat, at.now, tx);
    const opened = await openCase(
      {
        ...chat,
        kind: 'complaint',
        topic: 'supervisor',
        question: COMPLAINT_QUESTION,
        anchorTgMessageId: at.anchor,
        burstSeenAt: at.burstSeenAt,
        runId: at.runId,
        dedupeKey: COMPLAINT_KEY,
      },
      tx,
    );
    if (!opened.ok) return null;
    // «Aniqlashtiryapman — javobini shu yerga yozaman», still waiting for its turn, would follow «rahbarga yetkazdim»:
    // two promises in a row, where the pair's own word is what he waits for now.
    if (opened.created) await withdrawWaitingLoneLines(tx, chat);
    return { opened, handed };
  });
  if (!out) return null;
  // The colleagues' cards say so and the pair gets the questions now, not at the sweep's next minute.
  if (out.handed.length > 0) {
    const { climbRoutedCase } = await import('./case-route-job');
    for (const id of out.handed) {
      await climbRoutedCase(id, at.now).catch((err: unknown) => logger.warn({ err, caseId: id }, '[agent] question not handed to the pair'));
    }
  }
  return { caseId: out.opened.caseId, created: out.opened.created };
}

/** His complaining lines the pair have not settled yet: written after they last closed one here. */
async function unsettled<T extends { sentAt: Date }>(chat: ComplaintChat, lines: readonly T[]): Promise<T[]> {
  const closedAt = await lastComplaintClosedAt(chat);
  return closedAt ? lines.filter((l) => l.sentAt.getTime() > closedAt.getTime()) : [...lines];
}

/**
 * One run's word on the chat's complaint — called before the model, and again after it with `labelled` (the model's own
 * `complaint`). Opens it when he complains, says the sentence it owes (once per complaint, judged by the case and not
 * by the run: a run that died after opening it is made good by the next), and gives it its card. Returns whether a
 * complaint stands, which is what the rest of the run asks: while it does, no «aniqlashtiryapman» of the machine's.
 *
 * Never at the reply's cost: a failure here is logged, and the gate still holds a complaining burst by its words.
 */
export async function tendComplaint(
  ctx: ComplaintChat & { burst: readonly ChatMessage[] },
  run: { runId: string | null; now: Date; anchor: bigint; locale: AgentLocale; labelled: boolean },
): Promise<boolean> {
  const chat: ComplaintChat = { managerUserId: ctx.managerUserId, peerId: ctx.peerId, clientId: ctx.clientId, leadId: ctx.leadId };
  try {
    const standing = await openComplaintOf(chat);
    let caseId = standing?.id ?? null;
    if (caseId === null) {
      const said = ctx.burst.filter((m) => m.direction === 'in');
      if (!run.labelled && !complaintIn(said.map((m) => m.body))) return false;
      if (!(await complaintsOpen())) return false;
      const fresh = await unsettled(chat, said);
      if (fresh.length === 0 || (!run.labelled && !complaintIn(fresh.map((m) => m.body)))) return false;
      // The line that complains; when only the model heard one, the line it was answering.
      const at = fresh.find((m) => complaintIn([m.body])) ?? fresh.at(-1)!;
      const opened = await openComplaint(chat, { runId: run.runId, anchor: at.tgMessageId, burstSeenAt: at.sentAt, now: run.now });
      if (!opened) return false;
      caseId = opened.caseId;
    }
    await tellAndCard(caseId, run);
    return true;
  } catch (err) {
    logger.error({ err, managerUserId: ctx.managerUserId }, '[agent] complaint not tended');
    return false;
  }
}

/** The sentence, then the card that says whether it went. A complaint `ask_owner` opened mid-run arrives here too. */
async function tellAndCard(caseId: string, run: { now: Date; anchor: bigint; locale: AgentLocale }): Promise<void> {
  let refusal: HoldingRefusal | 'failed' | null = null;
  let written = false;
  try {
    const w = await queueHoldingLine({ case: { id: caseId }, key: 'complaint', locale: run.locale }, { now: run.now, anchor: run.anchor });
    written = w.ok;
    if (!w.ok && w.refusal !== 'held' && w.refusal !== 'gone') refusal = w.refusal;
  } catch (err) {
    logger.warn({ err, caseId }, '[agent] the complaint’s sentence not written');
    refusal = 'failed';
  }
  const row = await readCase(caseId);
  if (!row || row.status !== 'open') return;
  if (row.cardedAt === null) await writeCaseCard(caseId, { refusal, now: run.now });
  else if (written) await refreshCaseCard(caseId);
}

/**
 * `ask_owner` in a chat that complains is no question to a colleague (P5-7, L3): the model is answered with the
 * complaint, open already or opened here. Null: it is an ordinary question. The run's own `tendComplaint` after the
 * model says the sentence and writes the card.
 */
export async function complaintForQuestion(
  chat: ComplaintChat & { anchorTgMessageId: bigint; burstSeenAt: Date | null; runId: string | null },
  asked: { question: string; citedMessageIds: readonly string[] },
): Promise<{ caseId: string; created: false } | null> {
  const standing = await openComplaintOf(chat);
  if (standing) return { caseId: standing.id, created: false };
  if (!(await complaintsOpen())) return null;
  const cited = asked.citedMessageIds.length
    ? await db
        .select({ body: tgMessages.body, sentAt: tgMessages.sentAt, peerId: tgMessages.peerId, managerUserId: tgMessages.managerUserId, direction: tgMessages.direction })
        .from(tgMessages)
        .where(inArray(tgMessages.id, [...asked.citedMessageIds]))
    : [];
  // The ids are the model's: only this chat's own lines of the customer's count.
  const his = cited.filter((m) => m.managerUserId === chat.managerUserId && m.peerId === chat.peerId && m.direction === 'in');
  const fresh = await unsettled(chat, his);
  if (!complaintIn([asked.question, ...fresh.map((m) => m.body ?? '')])) return null;
  const opened = await openComplaint(
    { managerUserId: chat.managerUserId, peerId: chat.peerId, clientId: chat.clientId, leadId: chat.leadId },
    { runId: chat.runId, anchor: chat.anchorTgMessageId, burstSeenAt: chat.burstSeenAt, now: new Date() },
  );
  // `created: false` whichever it was: the run writes the card itself, and a second one from the question's path would
  // be the question's.
  return opened ? { caseId: opened.caseId, created: false } : null;
}

/**
 * The complaints nobody closed, called again (sweep step 2a''): a fresh copy that rings, to the whole pair, every
 * `agent_complaint_remind_minutes` of WORKING time — nobody is woken at night, and the night's hours count for nothing.
 * 0 = never. The claim is on the call before it, so two sweeps ring once. Returns how many rang.
 */
export async function remindComplaints(now: Date): Promise<number> {
  if (!(await agentInboxReady())) return 0;
  const every = await readAgentComplaintRemindMinutes();
  if (every <= 0) return 0;
  const work = await readAgentWorkTime();
  if (!isWorkMoment(now, work)) return 0;
  let rang = 0;
  for (const c of await standingComplaints()) {
    if (workMinutesBetween(c.calledAt, now, work) < every) continue;
    try {
      const facts = await readCaseFacts(c.id);
      if (!facts || facts.status !== 'open') continue;
      const copies = new Map<string, Awaited<ReturnType<typeof drawCaseCard>>>();
      for (const userId of await cardRecipients(facts.managerUserId, { escalated: true })) {
        copies.set(userId, await drawCaseCard(userId, facts, { deputy: false }));
      }
      const queued = await db.transaction(async (tx) => {
        if (!(await claimComplaintReminder(tx, c.id, c.calledAt, now))) return 0;
        let n = 0;
        for (const [userId, copy] of copies) {
          n += await queueStaffTelegram(tx, { userIds: [userId], type: 'AgentCase', text: `🔁 Hali yopilmagan\n${copy.text}`, extra: copy.extra });
        }
        return n;
      });
      if (queued > 0) rang += 1;
    } catch (err) {
      logger.warn({ err, caseId: c.id }, '[agent] complaint not reminded');
    }
  }
  if (rang > 0) await kickTelegramDrain();
  return rang;
}

export type ComplaintClose = { ok: true } | { ok: false; code: 'not_ready' | 'not_found' | 'not_allowed' | 'closed' };

/**
 * «✅ Yopildi» — the pair's alone, whoever holds the card. It closes AT ONCE: the decision's line is asked for after it
 * and may never come, and a complaint left open for a sentence nobody typed would go on ringing.
 */
export async function closeComplaint(userId: string, caseId: string, now: Date): Promise<ComplaintClose> {
  if (!(await agentInboxReady())) return { ok: false, code: 'not_ready' };
  const row = await readCase(caseId);
  if (!row || row.kind !== 'complaint') return { ok: false, code: 'not_found' };
  if (!(await maySpeakForSeat(userId, row.managerUserId))) return { ok: false, code: 'not_allowed' };
  const done = await db.transaction(async (tx) => {
    if (!(await closeComplaintInTx(tx, caseId, now))) return false;
    await writeAudit(tx, { actorId: userId }, {
      entityType: 'agent_case',
      entityId: caseId,
      action: 'status_change',
      before: { status: 'open' },
      after: { status: 'closed', via: 'complaint' },
    });
    return true;
  });
  if (!done) return { ok: false, code: 'closed' };
  await refreshCaseCard(caseId).catch((err: unknown) => logger.warn({ err, caseId }, '[agent] closed complaint’s card not redrawn'));
  return { ok: true };
}

/**
 * The decision, one line of the person's — after «✅ Yopildi», or as a reply to the card, which closes it as well.
 * Kept on the case for people; NOTHING of it goes to the customer, and the answer says so.
 */
export async function decideComplaint(userId: string, caseId: string, text: string, now: Date = new Date()): Promise<string> {
  const line = text.trim();
  if (line === '') return 'Qaror bo‘sh — bir qator yozing.';
  if ([...line].length > CASE_ANSWER_MAX) return `Qaror uzun — ${CASE_ANSWER_MAX} belgigacha yozing.`;
  const closed = await closeComplaint(userId, caseId, now);
  if (!closed.ok && closed.code !== 'closed') return COMPLAINT_CLOSE_WORDS[closed.code];
  const saved = await db.transaction(async (tx) => {
    if (!(await saveComplaintDecisionInTx(tx, caseId, userId, line, now))) return false;
    await writeAudit(tx, { actorId: userId }, {
      entityType: 'agent_case',
      entityId: caseId,
      action: 'update',
      before: { decision: null },
      after: { decision: line },
    });
    return true;
  });
  if (!saved) return 'Bu shikoyatning qarori allaqachon yozilgan.';
  await refreshCaseCard(caseId).catch((err: unknown) => logger.warn({ err, caseId }, '[agent] decided complaint’s card not redrawn'));
  return '📝 Qaror saqlandi — mijozga bormaydi. Mijozga javobni o‘zingiz yozing.';
}

export const COMPLAINT_CLOSE_WORDS: Record<Extract<ComplaintClose, { ok: false }>['code'], string> = {
  not_ready: 'Baza yangilanmagan — administratorga ayting',
  not_found: 'Topilmadi',
  not_allowed: 'Shikoyatni faqat rahbar yoki o‘rinbosar yopadi',
  closed: 'Shikoyat allaqachon yopilgan',
};
