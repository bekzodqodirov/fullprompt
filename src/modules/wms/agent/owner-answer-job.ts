import { eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentDrafts } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { calcAnswerMarkOf, caseRelayMarkOf, ownerRunMaxAgeMs } from './anchor-clock';
import { HAND_BACK_RETRY_S, NO_DRAFT_WORDS, tooOldWords } from './calc-loop';
import { answerHead, doerFor, personNames } from './card-reader';
import { releaseAnswering } from './decide';
import { ownerAnswerInstruction } from './owner-answer';
import { JOB_AGENT_OWNER_ANSWER, type AgentOwnerAnswerJob } from './queues';
import { passesByItself, runOwnerTriggered, type RunDeps, type RunResult } from './run';
import { notifySeatCard, priceWordsFor, writeYourselfWords, type SeatReader } from './seat-cards';
import type { CardSight } from './speakers';
import type { DraftPolicyJson, OwnerAnswer } from './types';

/**
 * The worker's side of `JOB_AGENT_OWNER_ANSWER` (spec SPEC-P1-v2 §2.2): the reply his ✍️ answer makes, drafted by the
 * owner-triggered run under the source key `answer:<question>:<his message>` — never one shared with another kind
 * of run, or a second job would answer «duplicate» in silence.
 *
 * Nothing is retired before the run: the question draft is superseded INSIDE the redraft's own transaction
 * (`createDraft`'s `answers`). Every outcome that is not a draft is SAID — the question goes back to him (`pending`,
 * ready for ✏️, the lines that stood down asked again) and the notice quotes his answer back, so the customer's
 * missing reply never waits on a card that is not coming. One retry for a refusal that passes by itself (a tg-listen
 * rebuild), the hand-back's precedent.
 */

export interface OwnerAnswerDeps extends RunDeps {
  /** Tests: the retry's sender (pg-boss's `enqueue` otherwise). */
  requeue?: (job: AgentOwnerAnswerJob, startAfterS: number) => Promise<void>;
}

/**
 * How far the question's run had seen its burst (drafts `burstSeenAt`, fix pass 5) — what `answer_stale` measures a
 * later edit or deletion of a burst line with. A question written before it carries no stamp and keeps the INSERT's
 * (`created_at`), which a line corrected while the model was writing the question is older than.
 */
export function questionSeenAt(q: Pick<typeof agentDrafts.$inferSelect, 'policy' | 'createdAt'>): Date | null {
  const seen = ((q.policy ?? {}) as Partial<DraftPolicyJson>).burstSeenAt;
  if (seen === undefined) return q.createdAt;
  return seen === null ? null : new Date(seen);
}

/** The question was decided after the answer — ✅, ❌, 🙋, a ✏️, a newer answer, the sweep handing it back. Read by the pair: no «siz». */
export const QUESTION_DECIDED_WORDS = 'savol kartasi javobdan keyin boshqacha hal qilingan (✅, ✏️, ❌ yoki 🙋)';

/**
 * Why his answer made no draft, in words — one for every outcome but a draft (exhaustive over `RunResult`).
 * `maxAgeMs`: the clock the run kept (`ownerRunMaxAgeMs` over the run's own input) — «too old» says ITS age, a week
 * for a rewrite of a VED answer's card or of a relay whose holding line went, never «24 soatdan» about a week.
 * REQUIRED: a default would be the day, and a caller that forgot it would print the day about a week.
 */
export function answerNoDraftWhy(out: RunResult, maxAgeMs: number): string | null {
  switch (out.outcome) {
    case 'draft':
      return null;
    case 'refused':
      return out.reason === 'too_old' ? tooOldWords(maxAgeMs) : NO_DRAFT_WORDS[out.reason];
    case 'capped':
      // A cap is a guard against a runaway loop, never a money stop (stage 1a §4.6, his 10 c) — not «the budget».
      return 'bugungi AI chegarasi tugadi (xato halqasidan himoya, pul chegarasi emas)';
    case 'error':
      return 'AI xato qildi';
    case 'no_reply':
      return 'AI mijozga javob kerak emas deb topdi';
    case 'skipped':
      if (out.reason === 'no_fresh_inbound') return tooOldWords(maxAgeMs);
      if (out.reason === 'agent_off') return "AI o'chirilgan";
      if (out.reason === 'ai_not_configured') return 'AI ulanmagan (kalit yo‘q)';
      if (out.reason === 'not_ready') return 'server hali yangilanmagan';
      return 'AI bu chatga yozmaydi';
    case 'stood_down':
      if (out.reason === 'question_gone') return QUESTION_DECIDED_WORDS;
      if (out.reason === 'duplicate') return 'bu javob bo‘yicha AI allaqachon ishlagan';
      return 'chatda boshqa qoralama tahrirda';
    case 'rescheduled':
    case 'notice':
      return 'AI hozir yozolmadi';
  }
}

/** The notice beside his card: no reply was drafted, why, and his answer back so he can send it himself. */
export async function tellNoAnswerDraft(
  q: Pick<typeof agentDrafts.$inferSelect, 'id' | 'managerUserId' | 'peerId' | 'policy'>,
  answer: Pick<OwnerAnswer, 'text' | 'by'>,
  why: string,
): Promise<void> {
  const label = ((q.policy ?? {}) as Partial<DraftPolicyJson>).card?.customerLabel ?? '—';
  const names = await personNames([answer.by]);
  const way = await writeYourselfWords(q);
  // The pair's card (stage 1b P3, `seat-cards.ts`). His answer may carry a figure, so a reader with sight `none` reads
  // it masked, as every money figure on the draft's own card (law 4, card-io `sightedInput`). «Javobingiz» is the
  // answerer's own copy's word (review OWN-1), and he hears of it whoever's turn the card is (`alsoTo`).
  const text = (sight: CardSight, reader: SeatReader): string =>
    `✍️ AI mijozga javob yozmadi — ${label}\nSabab: ${why}.\n${answerHead(doerFor(answer.by, { ...reader, names }))}: «${priceWordsFor(sight, answer.text)}»\n${way}`;
  await notifySeatCard({
    managerUserId: q.managerUserId,
    type: 'AgentNotice',
    text,
    // The chat the purge finds a notice by — this one quotes his answer about it.
    extra: { peerId: String(q.peerId) },
    ...(answer.by ? { alsoTo: answer.by } : {}),
  });
}

export async function handleOwnerAnswer(job: AgentOwnerAnswerJob, deps: OwnerAnswerDeps = {}): Promise<RunResult | null> {
  const [q] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, job.draftId));
  const p = (q?.policy ?? {}) as Partial<DraftPolicyJson>;
  const answer = p.ownerAnswer;
  // A job for an answer since replaced by a newer one (whose own job speaks), or a chat since purged: nothing to say.
  if (!q || q.managerUserId !== job.managerUserId || !answer || answer.messageId !== job.messageId) return null;
  // This very answer already made its reply (the job delivered twice): the question says so on its own card, and
  // «AI javob yozmadi» beside the reply it wrote would be false.
  if (q.status === 'superseded' && (p as { stale?: unknown }).stale === 'owner_answered') return null;
  if (q.status !== 'editing' || !p.answering) {
    await tellNoAnswerDraft(q, answer, QUESTION_DECIDED_WORDS);
    return null;
  }
  // A throw before the run has a row of its own (the chat's context not read, the database blinking) is an outcome
  // like any other: said now and the question handed back, never left for the sweep's quarter of an hour.
  const input: Parameters<typeof runOwnerTriggered>[0] = {
    trigger: 'owner_edit',
    managerUserId: job.managerUserId,
    peerId: q.peerId,
    sourceKey: `answer:${q.id}:${job.messageId}`,
    instruction: ownerAnswerInstruction(answer.text, q.ownerQuestion),
    // A question the VED answer's run asked (fix pass 4): the redraft keeps its mark — the week's clock and the
    // forgiven head (K1, K2) — or our own «yubordim» cancels it as «he answered himself», and a request line older than
    // a day refuses it outright.
    calcAnswer: calcAnswerMarkOf(q),
    // A question the relay of his answer to the AI's question asked (stage 1b P2 — a forcing rule turned the relay
    // back into a question): the redraft keeps the relay's mark, its week and its forgiven head, the same way.
    caseRelay: caseRelayMarkOf(q),
    answer: {
      questionDraftId: q.id,
      questionAnchor: q.anchorTgMessageId,
      questionAnchorEditedAt: q.anchorEditedAt,
      questionDraftedAt: questionSeenAt(q),
      messageId: job.messageId,
      text: answer.text,
      by: answer.by ?? null,
      question: q.ownerQuestion,
    },
  };
  const out: RunResult = await runOwnerTriggered(input, deps).catch((err: unknown): RunResult => {
    logger.error({ err, draftId: q.id }, '[agent] owner answer run threw');
    return { outcome: 'error', reason: err instanceof Error ? err.message.slice(0, 300) : 'error' };
  });
  // The source key is taken: another delivery of this job is drafting it right now, or died with it — that one
  // speaks (or the sweep does, `ANSWER_RUN_STALE_MS`). Handing the question back here would take it from under the
  // run that is writing its reply.
  if (out.outcome === 'stood_down' && out.reason === 'duplicate') return out;
  if (out.outcome === 'refused' && passesByItself(out.reason) && (job.attempt ?? 0) < 1) {
    const next: AgentOwnerAnswerJob = { ...job, attempt: (job.attempt ?? 0) + 1 };
    const send =
      deps.requeue ??
      (async (data: AgentOwnerAnswerJob, startAfterS: number) =>
        (await import('../../platform/jobs/boss')).enqueue(JOB_AGENT_OWNER_ANSWER, data, { startAfter: startAfterS, retryLimit: 0 }));
    await send(next, HAND_BACK_RETRY_S);
    return out;
  }
  const why = answerNoDraftWhy(out, ownerRunMaxAgeMs(input));
  if (why === null) return out;
  // The question is his again — unless it was decided already, which is its own answer.
  if (!(out.outcome === 'stood_down' && out.reason === 'question_gone')) {
    await releaseAnswering(q.id, { note: `✍️ AI javob yozmadi: ${why}.`, redraft: true }).catch((err: unknown) =>
      logger.warn({ err, draftId: q.id }, '[agent] answered question not handed back'),
    );
  }
  await tellNoAnswerDraft(q, answer, why);
  return out;
}
