import { isUuidShaped } from '../../platform/audit/fields';
import { logger } from '../../platform/logger';
import { quietHour } from '../../platform/telegram/send';
import { ownerRunMaxAgeMs } from './anchor-clock';
import { HAND_BACK_RETRY_S } from './calc-loop';
import { doerFor, personNames } from './card-reader';
import { refreshCaseCard } from './case-card';
import {
  caseCustomerTold,
  expireAnsweredCase,
  expireUnansweredCases,
  readCase,
  reopenAnsweredCase,
  staleAnsweredCases,
  type ReopenOutcome,
} from './cases';
import { agentEngineReady } from './config';
import { chatIdentity, identityLabel } from './context';
import { AGENT_LIMITS } from './limits';
import { MASKED_PRICE, maskMoney } from './numbers';
import { ANSWER_RUN_STALE_MS, ownerAnswerInstruction } from './owner-answer';
import { answerNoDraftWhy } from './owner-answer-job';
import { JOB_AGENT_EVENT, type AgentEventJob } from './queues';
import { passesByItself, runOwnerTriggered, type RunDeps, type RunResult } from './run';
import { notifySeatCard, priceWordsFor, type SeatReader } from './seat-cards';
import type { CardSight } from './speakers';

/**
 * The worker's side of `JOB_AGENT_EVENT {case_answer}` (stage 1b P2, docs/ai-toliq/qurish/STAGE-1B-1C.md §4.2): the
 * reply his answer to the AI's question makes, drafted by the owner-triggered run under the source key
 * `case:<case>:<token>` — the token is the answer's own (`agent_cases.answer_message_id`), so a job delivered twice
 * drafts once and a job for an answer since replaced finds another token on the case and stands down.
 *
 * The words are read from the CASE, never from the job: the job names the case and the token, and the case holds what
 * he wrote. The case goes `answered` → `relayed` inside the draft's own transaction (drafts `NewDraft.relayCase`,
 * compare-and-set on the token), never before.
 *
 * Every outcome that is not a draft is SAID and leaves the case somewhere he can act from (his answer must never wait
 * on a card that is not coming):
 * - the customer's last line outgrew the run's clock (a day; the week once the case's own holding line went) → the case
 *   ends `expired` and he is told to write himself — no answer of his can reach that line through the AI any more;
 * - a refusal that passes by itself (a tg-listen rebuild), or a reply of the chat's own still waiting for him (or one he
 *   is editing) → tried ONCE more after `HAND_BACK_RETRY_S`, the hand-back's precedent; the run gave its source key
 *   back for exactly that (run.ts `giveBack`);
 * - anything else → the case is his again (`reopenAnsweredCase`: ✍️ and 🙋 back on its card), or, when the AI asked
 *   the same question again meanwhile, it is `cancelled` and the open one carries it.
 * A case decided since (🙋, the sweep's own reopen, another delivery's relay) is that decision's to speak about: silent.
 */

export interface CaseAnswerDeps extends RunDeps {
  /** Tests: the retry's sender (pg-boss's `enqueue` otherwise). */
  requeue?: (job: AgentEventJob, startAfterS: number) => Promise<void>;
}

/**
 * The relay waited behind the chat's own reply twice — one waiting for a ✅ or one being edited: the answer cannot go
 * while that card stands (one reply per chat at a time). Read by the pair (review OWN-20): whoever's card it is, it is
 * the card that has to be settled first; what to do with the question itself is the notice's last line.
 */
export const CASE_CHAT_BUSY_WORDS = 'bu chat bo‘yicha boshqa karta qaror kutyapti — avval o‘shani hal qiling';

/** The job died with its process (a deploy mid-run) and the sweep's net found the answer still waiting. */
export const CASE_STALE_WORDS = 'AI javob yozolmadi (ish to‘xtab qoldi)';

/** Where the case stands after a reopen, said as the notice's last line (`reopenAnsweredCase`'s outcomes). */
export const CASE_REOPEN_LINES: Record<Exclude<ReopenOutcome, 'gone'>, string> = {
  reopened: 'Savol yana sizda: kartadagi «✍️ Javob yozish» bilan qayta javob bering yoki «🙋 Suhbat meniki» bilan o‘zingiz yozing.',
  superseded: 'Savol yangi kartada turibdi — javobni o‘sha yerda yozing yoki «🙋 Suhbat meniki» bilan o‘zingiz yozing.',
};

/**
 * An expired card keeps no button (case-card `drawCaseCard`: ✍️ and 🙋 are an OPEN case's), and its «🔗 Suhbat» exists
 * only for a reader the thread page would show the chat to — so the line names no button at all.
 */
export const CASE_EXPIRED_LINE = 'Mijozga o‘zingiz yozing.';

/** Why his answer made no reply, in words: the owner answer's words, except a chat busy with his own card (79). */
export function caseNoDraftWhy(out: RunResult, maxAgeMs: number): string | null {
  if (out.outcome === 'stood_down' && (out.reason === 'other_live' || out.reason === 'editing')) return CASE_CHAT_BUSY_WORDS;
  return answerNoDraftWhy(out, maxAgeMs);
}

/** Whether the outcome says the customer's line is too old for any relay — the case can only expire. */
function tooOldForRelay(out: RunResult): boolean {
  return (out.outcome === 'skipped' && out.reason === 'no_fresh_inbound') || (out.outcome === 'refused' && out.reason === 'too_old');
}

/** Whether one more try may clear it by itself — the listener stamping again, or the chat's own card being decided. */
function worthOneRetry(out: RunResult): boolean {
  if (out.outcome === 'refused') return passesByItself(out.reason);
  return out.outcome === 'stood_down' && (out.reason === 'other_live' || out.reason === 'editing');
}

/** The chat as the notice names it — the case card's own label; a lookup that fails names none (never the notice's cost). */
async function chatLabel(managerUserId: string, peerId: bigint): Promise<string> {
  try {
    const label = identityLabel(await chatIdentity(managerUserId, peerId)).trim();
    return label === '' ? '—' : label;
  } catch (err) {
    logger.warn({ err, peer: String(peerId) }, '[agent] case notice label not read');
    return '—';
  }
}

interface CaseTell {
  caseId: string;
  managerUserId: string;
  peerId: bigint;
  /** His words — they may carry a figure: a VED-sight reader reads them masked (law 4). */
  answer: string;
  why: string;
  close: string;
  /** The card climbed to the deputy: the notice reaches the pair the card reached. */
  escalated: boolean;
  /** Whoever answered — the deputy may answer a card that climbed, and is told what became of it either way. */
  answeredBy: string | null;
}

/**
 * The card first (its buttons follow the case's new status), then the notice. Each in its own catch: neither may
 * stop the other, and the job never throws over a word.
 */
async function tellCase(t: CaseTell): Promise<void> {
  await refreshCaseCard(t.caseId).catch((err: unknown) => logger.warn({ err, caseId: t.caseId }, '[agent] case card not redrawn'));
  try {
    const label = await chatLabel(t.managerUserId, t.peerId);
    const names = await personNames([t.answeredBy]);
    // «Javobingiz» on the answerer's own copy, his name on the other's (review OWN-1).
    const text = (sight: CardSight, reader: SeatReader): string => {
      const by = doerFor(t.answeredBy, { ...reader, names });
      const whose = by === 'you' ? 'javobingizni' : by.name ? `${by.name} bergan javobni` : 'berilgan javobni';
      const head = by === 'you' ? 'Javobingiz' : 'Berilgan javob';
      return `✍️ AI ${whose} mijozga yetkazmadi — ${label}\nSabab: ${t.why}.\n${head}: «${priceWordsFor(sight, t.answer)}»\n${t.close}`;
    };
    await notifySeatCard({
      managerUserId: t.managerUserId,
      type: 'AgentNotice',
      text,
      // The chat the purge finds a notice by (purge `chatCardsWhere`) — this one quotes his answer about it.
      extra: { peerId: String(t.peerId) },
      escalated: t.escalated,
      ...(t.answeredBy ? { alsoTo: t.answeredBy } : {}),
    });
  } catch (err) {
    logger.warn({ err, caseId: t.caseId }, '[agent] case notice not queued');
  }
}

/** The case goes back to him (or to the newer case asking the same), and he hears why; a case decided since stays silent. */
async function reopenAndTell(t: Omit<CaseTell, 'close'>, token: bigint, now: Date): Promise<void> {
  const outcome = await reopenAnsweredCase(t.caseId, token, now);
  if (outcome === 'gone') return;
  await tellCase({ ...t, close: CASE_REOPEN_LINES[outcome] });
}

export async function handleCaseAnswer(job: AgentEventJob, deps: CaseAnswerDeps = {}): Promise<RunResult | null> {
  if (job.kind !== 'case_answer' || !isUuidShaped(job.caseId)) return null;
  const c = await readCase(job.caseId.toLowerCase());
  // A job for an answer since replaced, reopened or relayed (whose own path speaks), a case purged with its chat, or a
  // job that names another chat than the case's: nothing to say.
  if (
    !c ||
    c.managerUserId.toLowerCase() !== job.managerUserId.toLowerCase() ||
    String(c.peerId) !== job.peerId ||
    c.status !== 'answered' ||
    c.answer === null ||
    c.answerMessageId === null ||
    String(c.answerMessageId) !== job.token
  ) {
    return null;
  }
  const answer = c.answer;
  const token = c.answerMessageId;
  // Read BEFORE the run: a reopen clears who answered, and the notice must still reach him.
  const answeredBy = c.answeredBy;
  const escalated = c.escalatedAt !== null;
  // The clock the relay keeps (decision 48): the week only when the customer was TOLD we are asking — the case's own
  // holding line was SENT (`caseCustomerTold`); without it a week-old silence is no reply to write.
  const week = await caseCustomerTold(c.id);
  const maxAgeMs = ownerRunMaxAgeMs({ trigger: 'case_answer', caseRelay: { caseId: c.id, week } });
  const out: RunResult = await runOwnerTriggered(
    {
      trigger: 'case_answer',
      managerUserId: c.managerUserId,
      peerId: c.peerId,
      sourceKey: `case:${c.id}:${job.token}`,
      instruction: ownerAnswerInstruction(answer, c.question),
      caseRelay: { caseId: c.id, week },
      caseAnswer: {
        caseId: c.id,
        answerMessageId: token,
        questionAnchor: c.anchorTgMessageId,
        burstSeenAt: c.burstSeenAt,
        text: answer,
        by: answeredBy,
      },
    },
    deps,
  ).catch((err: unknown): RunResult => {
    logger.error({ err, caseId: c.id }, '[agent] case answer run threw');
    return { outcome: 'error', reason: err instanceof Error ? err.message.slice(0, 300) : 'error' };
  });
  if (out.outcome === 'draft') return out;
  // Another delivery of this job is drafting it right now, or wrote it (the case is `relayed` then); one that died
  // with its process is the sweep's (`reopenStaleCaseAnswers`). A case decided since — 🙋, the sweep's reopen — is
  // that decision's to speak about.
  if (out.outcome === 'stood_down' && (out.reason === 'duplicate' || out.reason === 'question_gone')) return out;
  const tell = { caseId: c.id, managerUserId: c.managerUserId, peerId: c.peerId, answer, escalated, answeredBy };
  try {
    if (worthOneRetry(out) && (job.attempt ?? 0) < 1) {
      const next: AgentEventJob = { ...job, attempt: (job.attempt ?? 0) + 1 };
      const send =
        deps.requeue ??
        (async (data: AgentEventJob, startAfterS: number) =>
          (await import('../../platform/jobs/boss')).enqueue(JOB_AGENT_EVENT, data, { startAfter: startAfterS, retryLimit: 0 }));
      await send(next, HAND_BACK_RETRY_S);
      return out;
    }
    const why = caseNoDraftWhy(out, maxAgeMs) ?? 'AI hozir yozolmadi';
    if (tooOldForRelay(out)) {
      // No answer of his can reach that line through the AI any more: the case ends, and he writes himself.
      if (await expireAnsweredCase(c.id, token, new Date())) await tellCase({ ...tell, why, close: CASE_EXPIRED_LINE });
      return out;
    }
    await reopenAndTell({ ...tell, why }, token, new Date());
  } catch (err) {
    // The retry not queued, the case not moved: the sweep's net (`reopenStaleCaseAnswers`) gives the case back in a
    // quarter of an hour, said — never a job that throws into pg-boss's retries.
    logger.error({ err, caseId: c.id }, '[agent] case answer outcome not settled');
  }
  return out;
}

/**
 * The net (decision 47, `ANSWER_RUN_STALE_MS` — the drafts' own `releaseForgottenAnswers`): an answer left `answered`
 * for a quarter of an hour belongs to a job that died with its process. Reopened pinned on the token read here, so an
 * answer given since is never touched, and a late run of the dead job finds the token gone (`question_gone`) and
 * writes nothing. Any hour: the notice is night-silent, never held (notifications/night.ts).
 */
export async function reopenStaleCaseAnswers(now: Date): Promise<number> {
  if (!(await agentEngineReady())) return 0;
  const stale = await staleAnsweredCases(new Date(now.getTime() - ANSWER_RUN_STALE_MS));
  let reopened = 0;
  for (const s of stale) {
    try {
      const outcome = await reopenAnsweredCase(s.id, s.answerMessageId, now);
      if (outcome === 'gone') continue;
      reopened += 1;
      await tellCase({
        caseId: s.id,
        managerUserId: s.managerUserId,
        peerId: s.peerId,
        answer: s.answer,
        why: CASE_STALE_WORDS,
        close: CASE_REOPEN_LINES[outcome],
        escalated: s.escalatedAt !== null,
        answeredBy: s.answeredBy,
      });
    } catch (err) {
      logger.warn({ err, caseId: s.id }, '[agent] stale case answer not reopened');
    }
  }
  return reopened;
}

/**
 * The week (decision 50, §4.2): an open case nobody answered in a week ends `expired` — the reply it waited for never
 * comes — and the pair is told to write themselves. Never at night (the expiry waits for the morning, so the notice
 * that it rang is read the hour it rings); a week does not care about the hours.
 */
export async function expireWeekOldCases(now: Date): Promise<number> {
  if (quietHour(now) || !(await agentEngineReady())) return 0;
  const expired = await expireUnansweredCases(new Date(now.getTime() - AGENT_LIMITS.calcAnswerMaxAgeMs), now);
  for (const c of expired) {
    await refreshCaseCard(c.id).catch((err: unknown) => logger.warn({ err, caseId: c.id }, '[agent] case card not redrawn'));
    try {
      const label = await chatLabel(c.managerUserId, c.peerId);
      // The question holds no money (`caseQuestionRefusal`), and is masked for every reader all the same, as on its card.
      await notifySeatCard({
        managerUserId: c.managerUserId,
        type: 'AgentNotice',
        text: `⌛ AI savoliga bir hafta javob bo‘lmadi — ${label}\nSavol: «${maskMoney(c.question.trim(), MASKED_PRICE)}»\nMijozga javob ketmadi — o‘zingiz yozing.`,
        extra: { peerId: String(c.peerId) },
        escalated: c.escalatedAt !== null,
      });
    } catch (err) {
      logger.warn({ err, caseId: c.id }, '[agent] expired case notice not queued');
    }
  }
  return expired.length;
}
