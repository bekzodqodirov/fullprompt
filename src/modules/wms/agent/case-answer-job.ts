import { isUuidShaped } from '../../platform/audit/fields';
import { db } from '../../platform/db/client';
import { logger } from '../../platform/logger';
import { clipText } from '../../platform/telegram/format';
import { quietHour } from '../../platform/telegram/send';
import { ownerRunMaxAgeMs } from './anchor-clock';
import { HAND_BACK_RETRY_S } from './calc-loop';
import { sendFailWords } from './card-io';
import { doerFor, personNames } from './card-reader';
import { questionTold } from './case-by-hand';
import { refreshCaseCard } from './case-card';
import { deliverCaseRoutes } from './case-route-job';
import { settleRelay } from './case-relay';
import {
  answerWasHeard,
  caseCustomerTold,
  closeAnsweredByHand,
  closeRelayedCase,
  expireAnsweredCase,
  expireUnansweredCases,
  keepAnswerWaiting,
  lostRelays,
  readCase,
  readRelay,
  relayHeardInPart,
  reopenAnsweredCase,
  staleAnsweredCases,
  takeRelayBack,
  type RelayState,
  type ReopenOutcome,
} from './cases';
import { lastFourOfCards, colleagueAnswerInstruction, goesVerbatim } from './colleague';
import { COLLEAGUE_ANSWER_ENDED, COLLEAGUE_ANSWER_FAILED } from './colleague-words';
import { agentEngineReady } from './config';
import { chatIdentity, identityLabel } from './context';
import { relayWaitsInChat } from './drafts';
import { AGENT_LIMITS } from './limits';
import { MASKED_PRICE, maskMoney } from './numbers';
import { ANSWER_RUN_STALE_MS, ownerAnswerInstruction } from './owner-answer';
import { answerNoDraftWhy } from './owner-answer-job';
import { JOB_AGENT_EVENT, type AgentCaseAnswerJob } from './queues';
import { answeredByColleague } from './routes';
import { speaksOfTheirs, topicOfLabel } from './routing';
import { passesByItself, runOwnerTriggered, type RunDeps, type RunResult } from './run';
import { notifySeatCard, priceWordsFor, type SeatReader } from './seat-cards';
import { seatSpeakers, type CardSight } from './speakers';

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
 * - a refusal that passes by itself (a tg-listen rebuild), or a card of the chat that came in the way while the run was
 *   writing (one he opened ✏️ on) → tried ONCE more after `HAND_BACK_RETRY_S`, the hand-back's precedent; the run gave
 *   its source key back for exactly that (run.ts `giveBack`);
 * - the reply in front of it carries a price, asks for the flight's address over a price or his own words, or is any
 *   other card that waits for a person — his answer to the question before this one (drafts `relayWaitsInChat`) → the
 *   answer comes after that reply, whether it goes by itself in two minutes or waits for a press all day: looked at
 *   again every couple of minutes with no model paid, inside the week an answer lives;
 * - anything else → the case is his again (`reopenAnsweredCase`: ✍️ and 🙋 back on its card), or, when the AI asked
 *   the same question again meanwhile, it is `cancelled` and the open one carries it — unless a person of ours has
 *   written to the customer since he asked: then the question ends there (`closeAnsweredByHand`), as an open one does.
 * A case decided since (🙋, the sweep's own reopen, another delivery's relay) is that decision's to speak about: silent.
 */

export interface CaseAnswerDeps extends RunDeps {
  /** Tests: the retry's sender (pg-boss's `enqueue` otherwise). */
  requeue?: (job: AgentCaseAnswerJob, startAfterS: number) => Promise<void>;
}

/**
 * The relay waited behind the chat's own reply twice — one waiting for a ✅ or one being edited: the answer cannot go
 * while that card stands (one reply per chat at a time). Read by the pair (review OWN-20): whoever's card it is, it is
 * the card that has to be settled first; what to do with the question itself is the notice's last line.
 */
export const CASE_CHAT_BUSY_WORDS = 'bu chat bo‘yicha boshqa karta qaror kutyapti — avval o‘shani hal qiling';

/** The job died with its process (a deploy mid-run) and the sweep's net found the answer still waiting. */
export const CASE_STALE_WORDS = 'AI javob yozolmadi (ish to‘xtab qoldi)';

/** A colleague's answer about the customer's own cargo or money, in a chat nobody has proved (judged L4). */
export const CASE_UNPROVEN_WORDS = 'javob mijozning yuki yoki puli haqida, bu chat kimniki ekani esa isbotlanmagan';

/** What the run is told beside the answer when the customer has read some of the reply it made before. */
const HEARD_IN_PART_NOTE =
  "Shu javobdan bir qismi mijozga yuborilgan — u suhbatda turibdi; mijoz yozib qolgani uchun davomi ketmagan. Faqat aytilmay qolganini yoz, aytilganini takrorlama; hammasi aytilgan bo'lsa, reply_needed=false.";

/** Where the case stands after a reopen, said as the notice's last line (`reopenAnsweredCase`'s outcomes). */
export const CASE_REOPEN_LINES: Record<Exclude<ReopenOutcome, 'gone'>, string> = {
  reopened: 'Savol yana sizda: kartadagi «✍️ Javob yozish» bilan qayta javob bering yoki «🙋 Suhbat meniki» bilan o‘zingiz yozing.',
  handed: 'Savol endi rahbar va o‘rinbosarda: kartadagi «✍️ Javob yozish» bilan javob bering yoki «🙋 Suhbat meniki» bilan o‘zingiz yozing.',
  superseded: 'Savol yangi kartada turibdi — javobni o‘sha yerda yozing yoki «🙋 Suhbat meniki» bilan o‘zingiz yozing.',
};

/**
 * …and when it is not handed back, because a person of ours has written to the customer himself: what became of the
 * question, and whose move it is if that line was no answer. No button is named — a closed card has none.
 */
export const CASE_ENDED_BY_HAND_LINE =
  'Savol yopildi: mijozga shu akkauntdan qo‘lda yozilgan. Qo‘lda yozilgani javob bo‘lmasa, mijozga o‘zingiz yozing.';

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
  /**
   * A colleague gave the answer (stage 3a P2, judged P2-2, L9): the pair hears the whole of it — the question is theirs
   * now —, and he hears one line, with neither the customer's name nor the reason.
   */
  colleague: boolean;
}

/** Did somebody outside the pair answer — by the case's own route row, never by the setting (routes `answeredByColleague`). */
async function byColleague(caseId: string, managerUserId: string, answeredBy: string | null): Promise<boolean> {
  if (answeredBy === null) return false;
  const pair = await seatSpeakers(managerUserId);
  return answeredByColleague(caseId, answeredBy, [pair.account, pair.supervisor, pair.deputy].filter((x): x is string => x !== null), db);
}

async function tellColleague(t: CaseTell, words: string): Promise<void> {
  if (!t.colleague || t.answeredBy === null) return;
  try {
    const { queueStaffTelegram } = await import('../../platform/notifications/staff');
    await queueStaffTelegram(db, { userIds: [t.answeredBy], type: 'AgentNotice', text: words, extra: { peerId: String(t.peerId) } });
  } catch (err) {
    logger.warn({ err, caseId: t.caseId }, '[agent] colleague not told');
  }
}

/**
 * The card first (its buttons follow the case's new status), then the notice. Each in its own catch: neither may
 * stop the other, and the job never throws over a word. Returns how many were queued the notice.
 */
async function tellCase(t: CaseTell, colleagueWords: string = COLLEAGUE_ANSWER_ENDED): Promise<number> {
  await tellColleague(t, colleagueWords);
  await refreshCaseCard(t.caseId).catch((err: unknown) => logger.warn({ err, caseId: t.caseId }, '[agent] case card not redrawn'));
  try {
    const label = await chatLabel(t.managerUserId, t.peerId);
    const names = await personNames([t.answeredBy]);
    // «Javobingiz» on the answerer's own copy, his name on the other's (review OWN-1).
    const text = (sight: CardSight, reader: SeatReader): string => {
      const by = doerFor(t.answeredBy, { ...reader, names });
      const whose = by === 'you' ? 'javobingizni' : by.name ? `${by.name} bergan javobni` : 'berilgan javobni';
      const head = by === 'you' ? 'Javobingiz' : 'Berilgan javob';
      return `✍️ AI ${whose} mijozga yetkazmadi — ${label}\nSabab: ${t.why}.\n${head}: «${lastFourOfCards(priceWordsFor(sight, t.answer))}»\n${t.close}`;
    };
    return await notifySeatCard({
      managerUserId: t.managerUserId,
      type: 'AgentNotice',
      text,
      // The chat the purge finds a notice by (purge `chatCardsWhere`) — this one quotes his answer about it.
      extra: { peerId: String(t.peerId) },
      escalated: t.escalated || t.colleague,
      ...(t.answeredBy && !t.colleague ? { alsoTo: t.answeredBy } : {}),
    });
  } catch (err) {
    logger.warn({ err, caseId: t.caseId }, '[agent] case notice not queued');
    return 0;
  }
}

/**
 * The case goes back to him (or to the newer case asking the same), and he hears why — or ends, where a person of ours
 * has written to the customer since. A case decided since stays silent (false).
 */
async function giveBackAndTell(t: Omit<CaseTell, 'close'>, token: bigint, now: Date): Promise<boolean> {
  if (await closeAnsweredByHand(t.caseId, token, now)) {
    // Said once: a customer who writes on over the same line is not reported a second time (case-by-hand).
    if ((await tellCase({ ...t, close: CASE_ENDED_BY_HAND_LINE })) > 0) await questionTold(t.caseId, t, now);
    return true;
  }
  const outcome = await reopenAnsweredCase(t.caseId, token, now);
  if (outcome === 'gone') return false;
  // The pair's cards of it go first: the notice speaks of a button on one of them. One not queued now is the sweep's.
  if (outcome === 'handed') await deliverCaseRoutes(t.caseId, now).catch((err: unknown) => logger.warn({ err, caseId: t.caseId }, '[agent] handed case not delivered'));
  await tellCase({ ...t, close: CASE_REOPEN_LINES[outcome] }, COLLEAGUE_ANSWER_FAILED);
  return true;
}

/**
 * A colleague writes AGAIN on a question his own answer already ended — «adashibman, tushmagan ekan». The first answer
 * is with the customer or on its way, so nothing here may write a second one by itself; the pair read both and set it
 * right. Returns how many of them were queued the notice: 0, and he must not be told that anybody will see it.
 */
export async function reportSecondAnswer(caseId: string, by: string, text: string): Promise<number> {
  try {
    const c = await readCase(caseId.toLowerCase());
    if (!c || c.answeredBy !== by || c.answer === null || c.answer.trim() === text.trim() || text.trim() === '') return 0;
    const answer = c.answer;
    const label = await chatLabel(c.managerUserId, c.peerId);
    const name = (await personNames([by])).get(by) ?? 'Hamkasb';
    const shown = (sight: CardSight, t: string) => clipText(lastFourOfCards(priceWordsFor(sight, t)).replace(/\s*\n\s*/gu, ' '), 700);
    return await notifySeatCard({
      managerUserId: c.managerUserId,
      type: 'AgentNotice',
      text: (sight: CardSight) =>
        `⚠️ ${name} javobidan keyin yana yozdi — ${label}\nBirinchi javobi: «${shown(sight, answer)}»\nKeyin yozgani: «${shown(sight, text)}»\nBu ikkinchi matn mijozga ketmadi. Birinchi javob xato bo‘lsa: kutayotgan karta bo‘lsa yubormang, mijozga o‘zingiz yozing.`,
      extra: { peerId: String(c.peerId) },
      escalated: true,
    });
  } catch (err) {
    logger.warn({ err, caseId }, '[agent] second answer not reported');
    return 0;
  }
}

/** Is the chat proved to be this customer's right now? A read that failed proves nothing. */
async function chatProven(managerUserId: string, peerId: bigint): Promise<boolean> {
  return chatIdentity(managerUserId, peerId).then(
    (i) => i.cargoAllowed,
    (err: unknown) => {
      logger.warn({ err, peer: String(peerId) }, '[agent] chat identity not read');
      return false;
    },
  );
}

/** How soon a waiting answer looks again whether the reply in front of it has gone or been decided. */
const BEHIND_CARD_S = 120;

export async function handleCaseAnswer(job: AgentCaseAnswerJob, deps: CaseAnswerDeps = {}): Promise<RunResult | null> {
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
  const requeue =
    deps.requeue ??
    (async (data: AgentCaseAnswerJob, startAfterS: number) =>
      (await import('../../platform/jobs/boss')).enqueue(JOB_AGENT_EVENT, data, { startAfter: startAfterS, retryLimit: 0 }));
  const at = (deps.now ?? (() => new Date()))();
  const alive = at.getTime() - c.askedAt.getTime() < AGENT_LIMITS.calcAnswerMaxAgeMs;
  if (alive && (await relayWaitsInChat(c)) !== null && (await keepAnswerWaiting(c.id, token, at))) {
    // Not queued — the net gives the case back in a quarter of an hour, said: never an answer that waits on nothing.
    await requeue(job, BEHIND_CARD_S).catch((err: unknown) => logger.error({ err, caseId: c.id }, '[agent] waiting case answer not queued again'));
    return { outcome: 'stood_down', reason: 'other_live' };
  }
  // Read BEFORE the run: a reopen clears who answered, and the notice must still reach him.
  const answeredBy = c.answeredBy;
  const escalated = c.escalatedAt !== null;
  const topic = topicOfLabel(c.topic);
  const colleague = await byColleague(c.id, c.managerUserId, answeredBy);
  // Asked again NOW (judged L4): the chat may have lost its proof since the question was put, and «pulingiz tushdi» said
  // to a stranger is a customer's money told. The head reads it, and writes himself if he knows who this is.
  if (colleague && !goesVerbatim(topic, answer) && speaksOfTheirs(topic, c.question, answer) && !(await chatProven(c.managerUserId, c.peerId))) {
    await giveBackAndTell(
      { caseId: c.id, managerUserId: c.managerUserId, peerId: c.peerId, answer, escalated, answeredBy, colleague, why: CASE_UNPROVEN_WORDS },
      token,
      at,
    ).catch((err: unknown) => logger.error({ err, caseId: c.id }, '[agent] unproven case answer not given back'));
    return { outcome: 'skipped', reason: 'unproven' };
  }
  // The clock the relay keeps (decision 48): the week only when the customer was TOLD we are asking — the case's own
  // holding line was SENT (`caseCustomerTold`); without it a week-old silence is no reply to write.
  const week = await caseCustomerTold(c.id);
  // Written again after a reply the customer cut in two (review SEND-2, `case-relay.ts`): some of it he has read.
  const heardInPart = await relayHeardInPart(c.id);
  const maxAgeMs = ownerRunMaxAgeMs({ trigger: 'case_answer', caseRelay: { caseId: c.id, week } });
  const out: RunResult = await runOwnerTriggered(
    {
      trigger: 'case_answer',
      managerUserId: c.managerUserId,
      peerId: c.peerId,
      sourceKey: `case:${c.id}:${job.token}`,
      instruction: `${colleague ? colleagueAnswerInstruction(answer, c.question) : ownerAnswerInstruction(answer, c.question)}${heardInPart ? ` ${HEARD_IN_PART_NOTE}` : ''}`,
      caseRelay: { caseId: c.id, week },
      caseAnswer: {
        caseId: c.id,
        answerMessageId: token,
        questionAnchor: c.anchorTgMessageId,
        burstSeenAt: c.burstSeenAt,
        text: answer,
        by: answeredBy,
        question: c.question,
        topic,
        colleague,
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
  const tell = { caseId: c.id, managerUserId: c.managerUserId, peerId: c.peerId, answer, escalated, answeredBy, colleague };
  try {
    // The rest needed no saying: the messages that went were the answer, and nobody is told that it did not arrive.
    if (heardInPart && out.outcome === 'no_reply') {
      if (await answerWasHeard(c.id, token)) await refreshCaseCard(c.id);
      return out;
    }
    if (worthOneRetry(out) && (job.attempt ?? 0) < 1) {
      await requeue({ ...job, attempt: (job.attempt ?? 0) + 1 }, HAND_BACK_RETRY_S);
      return out;
    }
    const why = caseNoDraftWhy(out, maxAgeMs) ?? 'AI hozir yozolmadi';
    if (tooOldForRelay(out)) {
      // No answer of his can reach that line through the AI any more: the case ends, and he writes himself.
      if (await expireAnsweredCase(c.id, token, new Date())) await tellCase({ ...tell, why, close: CASE_EXPIRED_LINE });
      return out;
    }
    await giveBackAndTell({ ...tell, why }, token, new Date());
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
  await settleLostRelays(now);
  const stale = await staleAnsweredCases(new Date(now.getTime() - ANSWER_RUN_STALE_MS));
  let settled = 0;
  for (const s of stale) {
    try {
      const tell = {
        caseId: s.id,
        managerUserId: s.managerUserId,
        peerId: s.peerId,
        answer: s.answer,
        why: CASE_STALE_WORDS,
        escalated: s.escalatedAt !== null,
        answeredBy: s.answeredBy,
        colleague: await byColleague(s.id, s.managerUserId, s.answeredBy),
      };
      if (await giveBackAndTell(tell, s.answerMessageId, now)) settled += 1;
    } catch (err) {
      logger.warn({ err, caseId: s.id }, '[agent] stale case answer not reopened');
    }
  }
  return settled;
}

/**
 * …and the net under the REPLY his answer went into (review SEND-2, `case-relay.ts`): one that died unsent through a door
 * that never asked — the agent switched off, «o‘zi yuborish» taken back, a card nobody pressed for its day — is found here
 * within the minute, and goes again; what stands in its way now the run says in its own words. Where another try would
 * only end the same way, this is the one place he hears of it: the question is his again, with his words and the reason.
 * The case's own move is the claim, so two sweeps tell him once; and one that dies between the take-back and the notice
 * leaves the case `answered`, which the quarter of an hour above gives back.
 */
async function settleLostRelays(now: Date): Promise<void> {
  const week = AGENT_LIMITS.calcAnswerMaxAgeMs;
  // Two weeks back: past the case's own week there is nothing left to carry, only to tell, and he is told once.
  for (const caseId of await lostRelays(new Date(now.getTime() - 2 * week))) {
    try {
      if ((await settleRelay(caseId, now)) !== 'for_good') continue;
      const r = await readRelay(caseId);
      if (r?.end !== 'lost') continue;
      const tell = {
        caseId,
        managerUserId: r.managerUserId,
        peerId: r.peerId,
        answer: r.answer,
        why: lostWords(r),
        escalated: r.escalatedAt !== null,
        answeredBy: r.answeredBy,
        colleague: await byColleague(caseId, r.managerUserId, r.answeredBy),
      };
      if (r.handSinceLine) {
        // Asked again, the question would only take one more answer the AI cannot carry: the words are his to send.
        if (await closeRelayedCase(caseId, r.token, now)) await tellCase({ ...tell, close: CASE_EXPIRED_LINE });
        continue;
      }
      const token = await takeRelayBack(caseId, r.token, now);
      if (token === null) continue;
      if (now.getTime() - r.askedAt.getTime() <= week) await giveBackAndTell(tell, token, now);
      else if (await expireAnsweredCase(caseId, token, now)) await tellCase({ ...tell, close: CASE_EXPIRED_LINE });
    } catch (err) {
      logger.warn({ err, caseId }, '[agent] lost relay not settled');
    }
  }
}

/**
 * Why the answer could not go, for whoever gave it — the reasons that come from nobody's press, so «siz» is said to no one
 * who did none of it. Its own few words and not the card's whole list (`CANCEL_WORDS`): that one also tells of prices,
 * which each reader hears in his own sight's words (sight-words.ts), and none of them can end an answer.
 */
const LOST_WORDS: Record<string, string> = {
  agent_off: 'AI o‘chirilgan',
  owner_changed: 'AI boshqa akkauntga o‘tkazilgan',
  sending_disabled: 'yuborish o‘chirilgan',
  account_paused: 'akkaunt to‘xtatilgan',
  anchor_gone: 'mijoz xabarini o‘chirib tashlagan',
  anchor_edited: 'mijoz xabarini o‘zgartirgan',
  approval_too_old: 'tasdiqdan keyin 6 soatdan ko‘p o‘tdi',
  // Held past the customer's line's age (send-step `hold`): cut at the hold, so this is what he hears of it.
  too_old_by_then: 'ketadigan vaqtigacha mijozning xabari juda eskirardi',
  muted: 'bu chatda AI o‘chirilgan',
  excluded: 'chat shaxsiy deb belgilangan',
  identity_changed: 'chat boshqa mijozga o‘tgan',
};

function lostWords(r: RelayState): string {
  if (r.handSinceLine) return 'mijozga shu akkauntdan qo‘lda yozilgan — AI uning ketidan javob yubormaydi';
  if (r.failed) return `AI yozgan javob ketmadi — ${sendFailWords(r.diedOf)}`;
  const code = (r.diedOf ?? '').split(':')[0]!.trim();
  if (r.draftStatus === 'superseded' || code === 'anchor_superseded') return 'AI yozgan javob ketmadi — mijoz har safar yana yozdi';
  const words = LOST_WORDS[code];
  return words ? `AI yozgan javob ketmadi — ${words}` : 'AI yozgan javob mijozga ketmadi';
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
        text:
          c.kind === 'act'
            ? `⌛ AI kod ochishni so‘ragan edi, bir hafta javob bo‘lmadi — ${label}\nKod ochilmadi — kerak bo‘lsa o‘zingiz oching va mijozga yozing.`
            : `⌛ AI savoliga bir hafta javob bo‘lmadi — ${label}\nSavol: «${maskMoney(c.question.trim(), MASKED_PRICE)}»\nMijozga javob ketmadi — o‘zingiz yozing.`,
        extra: { peerId: String(c.peerId) },
        escalated: c.escalatedAt !== null,
      });
    } catch (err) {
      logger.warn({ err, caseId: c.id }, '[agent] expired case notice not queued');
    }
  }
  return expired.length;
}
