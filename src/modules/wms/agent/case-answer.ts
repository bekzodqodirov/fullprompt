import { isUuidShaped } from '../../platform/audit/fields';
import { db } from '../../platform/db/client';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { refreshCaseCard } from './case-card';
import { answerCase, CASE_ANSWER_MAX, mintAnswerToken, readCase, type CaseStatus } from './cases';
import { agentEngineReady, agentRunning, readAgentConfig } from './config';
import type { DeciderActor } from './decide';
import { MASKED_PRICE } from './numbers';
import { answerTextRefusal, type AnswerContact } from './owner-answer';
import { JOB_AGENT_EVENT, type AgentCaseAnswerJob } from './queues';
import { maySpeakForSeat } from './speakers';

/**
 * His answer to an open case (stage 1b §4.2) — today's «✍️ Savolga javob» (decide `answerQuestion` /
 * `storeOwnerAnswer`) re-keyed from the question DRAFT to the CASE: the case is not a draft, so a newer customer line
 * supersedes the live reply and the question still stands, waiting for him up to a week. The press and the stored
 * answer ask the same rules (`caseAnswerable`); the redraft is the event worker's (case-answer-job), never the bot's
 * sequential poller's (round 101, #706).
 *
 * `not_question`: a case of another kind (1c's act ledger) is no question to answer. `too_long`: the column's own
 * bound — Telegram's one message — said in words before the database refuses it.
 */
export type CaseAnswerRefusal =
  | 'not_ready'
  | 'not_found'
  | 'agent_off'
  | 'not_live'
  | 'not_question'
  | 'empty'
  | 'too_long'
  | 'contact'
  | 'masked';

/**
 * May `actor` answer this case NOW — asked at his press of «✍️ Javob yozish» (the bot arms its one-text wait only
 * then) and again when the text arrives. The account's speakers alone (`maySpeakForSeat`: the holder, and the pair
 * while the account is the AI seat), on the AGENT's account only (callback data can be forged, so anybody else hears
 * «Topilmadi»), the AI running (an answer it could not relay is no answer — he writes to the customer himself), the
 * case still open. A case that moved on names WHERE it went (`status`), so the door can say what became of the
 * question instead of a bare «not live»: a redelivered answer meets its own `answered` and must not hear «yozilmadi».
 */
export async function caseAnswerable(
  actor: DeciderActor,
  caseId: string,
): Promise<{ ok: true; managerUserId: string } | { ok: false; code: CaseAnswerRefusal; status?: CaseStatus }> {
  if (!(await agentEngineReady())) return { ok: false, code: 'not_ready' };
  // A forged id never reaches postgres as a uuid (22P02 is a white page, not «Topilmadi»).
  const c = isUuidShaped(caseId) ? await readCase(caseId.toLowerCase()) : null;
  if (!c || !(await maySpeakForSeat(actor.id, c.managerUserId))) return { ok: false, code: 'not_found' };
  const config = await readAgentConfig();
  if (!config || config.ownerUserId !== c.managerUserId) return { ok: false, code: 'not_found' };
  if (!agentRunning(config)) return { ok: false, code: 'agent_off' };
  if (c.kind !== 'question') return { ok: false, code: 'not_question' };
  if (c.status !== 'open') return { ok: false, code: 'not_live', status: c.status as CaseStatus };
  return { ok: true, managerUserId: c.managerUserId };
}

/**
 * His typed answer: refused in words when it carries a phone, a link or Chinese text (the AI never re-types an
 * address — the way out is «🙋 Suhbat meniki», the case card's other button), else stored on the case by its
 * compare-and-set (`open` → `answered`, cases `answerCase`) with a fresh token and QUEUED. The door is asked BEFORE
 * the text is judged: a question that is gone is told where it went, never «write it without the phone». The token, not the
 * Telegram message, is what the relay and the run's source key are pinned on (cases `mintAnswerToken`); the bot's
 * message id, when the answer came through the bot, is the audit's (`messageId` null = the page). A job that never
 * queued, or died with the answer, is the sweep's to reopen in words (`ANSWER_RUN_STALE_MS`).
 */
export async function storeCaseAnswer(
  actor: DeciderActor,
  caseId: string,
  text: string,
  messageId: number | null,
  ctx: AuditContext,
  now: Date = new Date(),
): Promise<
  | { ok: true; managerUserId: string; peerId: bigint }
  | { ok: false; code: CaseAnswerRefusal; contact?: AnswerContact; status?: CaseStatus }
> {
  const body = text.trim();
  if (!body) return { ok: false, code: 'empty' };
  if ([...body].length > CASE_ANSWER_MAX) return { ok: false, code: 'too_long' };
  const may = await caseAnswerable(actor, caseId);
  if (!may.ok) return may;
  // What was read as the contact travels with the refusal, so the door's words can name it.
  const contact = answerTextRefusal(body);
  if (contact) return { ok: false, code: 'contact', contact };
  if (body.includes(MASKED_PRICE)) return { ok: false, code: 'masked' };
  const id = caseId.toLowerCase();
  const token = mintAnswerToken();
  const row = await db.transaction(async (tx) => {
    const answered = await answerCase(id, { by: actor.id, text: body, token, now }, tx);
    if (!answered) return null;
    await writeAudit(tx, ctx, {
      entityType: 'agent_case',
      entityId: id,
      action: 'update',
      before: { status: 'open' },
      after: { status: 'answered', token: String(token), ...(messageId !== null ? { messageId } : { via: 'page' }) },
    });
    return answered;
  });
  // The other of the pair answered a moment earlier, 🙋 closed it, the week ran out — between the check and the write.
  // Read again so the words say which: a colleague's answer is «javob olingan», never «yozilmadi».
  if (!row) {
    const fresh = await readCase(id);
    return { ok: false, code: 'not_live', ...(fresh ? { status: fresh.status as CaseStatus } : {}) };
  }
  try {
    await refreshCaseCard(id);
  } catch (err) {
    logger.warn({ err, caseId: id }, '[agent] case card not refreshed');
  }
  // The relay runs on the case's account (case-answer-job guards on it), never on the presser's.
  const job: AgentCaseAnswerJob = { kind: 'case_answer', managerUserId: row.managerUserId, peerId: String(row.peerId), caseId: id, token: String(token) };
  // retryLimit 0: a re-delivered model call is a second bill; the run's source key keeps one answer one draft.
  await enqueue(JOB_AGENT_EVENT, job, { retryLimit: 0 }).catch((err: unknown) => logger.error({ err, caseId: id }, '[agent] case answer not queued'));
  return { ok: true, managerUserId: row.managerUserId, peerId: row.peerId };
}
