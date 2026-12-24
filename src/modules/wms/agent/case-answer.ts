import { isUuidShaped } from '../../platform/audit/fields';
import { eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentCases } from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { refreshCaseCard } from './case-card';
import { readsCaseMoney } from './case-sight';
import { answerCase, CASE_ANSWER_MAX, mintAnswerToken, readCase, type CaseStatus } from './cases';
import { colleagueTextRefusal, goesVerbatim } from './colleague';
import { agentEngineReady, agentRunning, readAgentConfig } from './config';
import type { DeciderActor } from './decide';
import type { AgentTopic } from './designations';
import { MASKED_PRICE } from './numbers';
import { answerTextRefusal, type AnswerContact } from './owner-answer';
import { JOB_AGENT_EVENT, type AgentCaseAnswerJob } from './queues';
import { openRouteOf, routeHoldersOf, type RouteStep } from './routes';
import { cardSightFor, maySpeakForSeat } from './speakers';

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
  | 'masked'
  /** A colleague's words (3a, colleague.ts): a price is the calculation's to say; too long; not a card number. */
  | 'colleague_money'
  | 'colleague_long'
  | 'verbatim_shape';

/**
 * AS WHAT a person answers: one of the account's speakers (1b's rules, whatever routes the case has), or a COLLEAGUE the
 * question was brought to (3a) — by his place in the case, never by a designation read today: whoever holds the card may
 * answer it, and nobody else may. `step` says whether the customer is his own.
 */
export type AnswersAs = { as: 'pair' } | { as: 'colleague'; step: RouteStep };

/** What the door knows of a question he may answer. */
export type CaseMay = { ok: true; managerUserId: string; topic: AgentTopic } & AnswersAs;

/** A refusal with what its words need: which contact or price was read, where the question went, and whose door it was. */
export interface CaseRefused {
  ok: false;
  code: CaseAnswerRefusal;
  contact?: AnswerContact;
  read?: string;
  status?: CaseStatus;
  /** Refused as a colleague: his words name no 🙋 and no page he may not open (`colleague-words.ts`). */
  colleague?: true;
}

/**
 * May `actor` answer this case NOW — asked at his press of «✍️ Javob yozish» (the bot arms its one-text wait only
 * then) and again when the text arrives. The account's speakers (`maySpeakForSeat`: the holder, and the pair
 * while the account is the AI seat) and a colleague the question was brought to (`answersAs`), on the AGENT's account only (callback data can be forged, so anybody else hears
 * «Topilmadi»), the AI running (an answer it could not relay is no answer — he writes to the customer himself), the
 * case still open. A case that moved on names WHERE it went (`status`), so the door can say what became of the
 * question instead of a bare «not live»: a redelivered answer meets its own `answered` and must not hear «yozilmadi».
 */
export async function caseAnswerable(
  actor: DeciderActor,
  caseId: string,
): Promise<CaseMay | CaseRefused> {
  if (!(await agentEngineReady())) return { ok: false, code: 'not_ready' };
  // A forged id never reaches postgres as a uuid (22P02 is a white page, not «Topilmadi»).
  const c = isUuidShaped(caseId) ? await readCase(caseId.toLowerCase()) : null;
  if (!c) return { ok: false, code: 'not_found' };
  const who = await answersAs(actor.id, c.id, c.managerUserId);
  if (who === null) return { ok: false, code: 'not_found' };
  const mark = who !== 'closed' && who.as === 'pair' ? {} : { colleague: true as const };
  const config = await readAgentConfig();
  if (!config || config.ownerUserId !== c.managerUserId) return { ok: false, code: 'not_found', ...mark };
  if (!agentRunning(config)) return { ok: false, code: 'agent_off', ...mark };
  if (c.kind !== 'question') return { ok: false, code: 'not_question', ...mark };
  if (c.status !== 'open') return { ok: false, code: 'not_live', status: c.status as CaseStatus, ...mark };
  // The question went on to the head, or he gave it back: said as a card no longer his, never as a case that ended.
  if (who === 'closed') return { ok: false, code: 'not_live', ...mark };
  return { ok: true, managerUserId: c.managerUserId, topic: c.topic as AgentTopic, ...who };
}

/**
 * Null: nobody of this case. `closed`: he was called once and his place is over — or his card has not gone to him yet
 * (his night), when there is nothing he could be answering.
 */
async function answersAs(actorId: string, caseId: string, managerUserId: string): Promise<AnswersAs | 'closed' | null> {
  if (await maySpeakForSeat(actorId, managerUserId)) return { as: 'pair' };
  const mine = (await routeHoldersOf(caseId, db)).find((r) => r.userId === actorId.toLowerCase());
  if (!mine) return null;
  // A place the CLIMB gave belongs to whoever is of the pair now: one who left it holds no right through his old card.
  if (!mine.open || mine.notifiedAt === null || mine.step === 'climb') return 'closed';
  return { as: 'colleague', step: mine.step };
}

/**
 * What his typed words are refused for before they are stored, or null. What was read — the phone, the price — travels
 * with the refusal, so the door's words can name it.
 */
async function typedRefusal(actorId: string, may: CaseMay, body: string): Promise<CaseRefused | null> {
  const mark = may.as === 'colleague' ? { colleague: true as const } : {};
  if (may.as === 'colleague') {
    const readsMoney = readsCaseMoney(await cardSightFor(actorId), may.step === 'seller' ? 'seller' : 'colleague');
    const refused = colleagueTextRefusal(body, { topic: may.topic, readsMoney });
    if (refused) return { ok: false, code: refused.code, ...(refused.code === 'colleague_money' ? { read: refused.read } : {}), ...mark };
  }
  // A card number is digits in a row and is carried as typed — the phone reader is not asked about it.
  const contact = goesVerbatim(may.topic, body) ? null : answerTextRefusal(body);
  if (contact) return { ok: false, code: 'contact', contact, ...mark };
  if (body.includes(MASKED_PRICE)) return { ok: false, code: 'masked', ...mark };
  return null;
}

/**
 * The same look, asked by the bot BEFORE it consumes the wait: a price or a phone in his text is told to him and his
 * next text is still the answer. Null: nothing to refuse, or a question that is gone — the store says where to.
 */
export async function caseTypedRefusal(actor: DeciderActor, caseId: string, text: string): Promise<CaseRefused | null> {
  const may = await caseAnswerable(actor, caseId);
  const body = text.trim();
  if (!may.ok || !body) return null;
  return typedRefusal(actor.id, may, body);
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
  { ok: true; managerUserId: string; peerId: bigint; topic: AgentTopic; as: 'pair' | 'colleague' } | CaseRefused
> {
  const body = text.trim();
  if (!body) return { ok: false, code: 'empty' };
  if ([...body].length > CASE_ANSWER_MAX) return { ok: false, code: 'too_long' };
  const may = await caseAnswerable(actor, caseId);
  if (!may.ok) return may;
  const refused = await typedRefusal(actor.id, may, body);
  if (refused) return refused;
  const id = caseId.toLowerCase();
  const token = mintAnswerToken();
  const row = await db.transaction(async (tx) => {
    // Judged again under the case's own lock (P2-3): the climb, or his own «Meniki emas», may have closed his place since.
    if (may.as === 'colleague') {
      await tx.select({ id: agentCases.id }).from(agentCases).where(eq(agentCases.id, id)).for('update');
      const mine = await openRouteOf(id, actor.id, tx);
      if (!mine || mine.notifiedAt === null) return null;
    }
    const answered = await answerCase(id, { by: actor.id, text: body, token, now }, tx);
    if (!answered) return null;
    await writeAudit(tx, ctx, {
      entityType: 'agent_case',
      entityId: id,
      action: 'update',
      before: { status: 'open' },
      after: { status: 'answered', ...(may.as === 'colleague' ? { by: 'colleague' } : {}), token: String(token), ...(messageId !== null ? { messageId } : { via: 'page' }) },
    });
    return answered;
  });
  // The other of the pair answered a moment earlier, 🙋 closed it, the week ran out — between the check and the write.
  // Read again so the words say which: a colleague's answer is «javob olingan», never «yozilmadi».
  if (!row) {
    const fresh = await readCase(id);
    const status = fresh?.status as CaseStatus | undefined;
    // Still open: only his PLACE closed between the two looks (the climb took the question on).
    return { ok: false, code: 'not_live', ...(status && status !== 'open' ? { status } : {}), ...(may.as === 'colleague' ? { colleague: true } : {}) };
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
  if (may.topic === 'customs') await (await import('./case-mirror')).mirrorCustomsCase(id, String(token));
  return { ok: true, managerUserId: row.managerUserId, peerId: row.peerId, topic: may.topic, as: may.as };
}
