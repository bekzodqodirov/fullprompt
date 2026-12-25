import type PgBoss from 'pg-boss';
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { aiConfigured } from '../../platform/ai/model';
import { db } from '../../platform/db/client';
import { agentDrafts, agentOutbox, agentRuns, tgMessages } from '../../platform/db/schema';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { quietHour } from '../../platform/telegram/send';
import { canLogInSql } from '../../platform/users/login';
import { officialPeerSql } from '../crm/chat-rules';
import { claimCaseReminders } from './cases';
import { agentEngineReady, agentInboxReady, agentRunning, agentSensesReady, agentTablesReady, readAgentConfig } from './config';
import { HAND_MS, handOf, handRanOut } from './hand';
import { AGENT_LIMITS } from './limits';
import { READ_LIMITS } from './read-limits';
import { anchorMaxAgeMsSqlText } from './anchor-clock';
import { ANSWER_RUN_STALE_MS } from './owner-answer';
import { caseRoutedSql } from './routes';
import { maySpeakForSeat } from './speakers';
import type { DraftPolicyJson } from './types';
import {
  AFTER_SENT_RETRY_LIMIT,
  EDIT_ATTEMPT_BASE,
  INBOUND_START_AFTER_S,
  isFirstAsk,
  JOB_AGENT_AFTER_SENT,
  JOB_AGENT_BIG_CUSTOMER,
  JOB_AGENT_CALC_ANSWER,
  JOB_AGENT_EVENT,
  JOB_AGENT_HAND_BACK,
  JOB_AGENT_HUMAN_REPLY,
  JOB_AGENT_INBOUND,
  JOB_AGENT_FACT_CHECK,
  JOB_AGENT_MORNING,
  JOB_AGENT_OWNER_ANSWER,
  JOB_AGENT_PRESS,
  JOB_AGENT_READ,
  JOB_AGENT_REVIEW,
  JOB_AGENT_SAMPLE,
  JOB_AGENT_SWEEP,
  JOB_AGENT_FRIDAY,
  JOB_AGENT_WEEKLY,
  REDRAFT_ATTEMPT_BASE,
  type AgentAfterSentJob,
  type AgentCalcAnswerJob,
  type AgentEventJob,
  type AgentHandBackJob,
  type AgentHumanReplyJob,
  type AgentInboundJob,
  type AgentOwnerAnswerJob,
  type AgentPressJob,
  type AgentReadJob,
  type AgentReviewJob,
} from './queues';

/**
 * The agent's workers (spec §17.3): the inbound run, his own reply retiring
 * the live draft, and a one-minute sweep for what no event carries — the
 * 24-hour expiry, his unanswered question's one reminder, a run its process
 * died inside, the deploy gap, an errored run's one retry, an action stuck
 * after its commit. Every job asks `agentTablesReady()` first.
 */

/**
 * Why a run started when it did, for the `[agent] inbound` line (2026-10-29:
 * a card that came 23 minutes after the customer's lines, and a log that
 * could not say whether the job waited in the queue or was born late). The
 * ORIGIN says who asked — the live hook, an edit, a stranger's pull answered
 * on the bot's card or the web tray, the sweep's gap pass or retry, his ✅/❌
 * asking again (`redraft`) — `waited` that it looked once and waited out the
 * customer's typing or a bare greeting (run `reschedule`), and the clocks
 * say how long it waited: `lagMs` past the moment it was allowed to start (a
 * busy or stopped worker), `queuedMs` since it was put on the queue. Both
 * from pg-boss's own columns (`includeMetadata`), the database's one clock;
 * a job without them (an old caller) logs the origin alone. Never a word of
 * the chat — the peer's id is all the line names.
 */
export function inboundLogFields(job: {
  data: AgentInboundJob;
  startAfter?: Date | string | null;
  createdOn?: Date | string | null;
  startedOn?: Date | string | null;
}): {
  peer: string;
  origin: AgentInboundJob['origin'];
  attempt: number;
  waited?: AgentInboundJob['waited'];
  lagMs?: number;
  queuedMs?: number;
} {
  const at = (value: Date | string | null | undefined): number | null => {
    if (value === null || value === undefined) return null;
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  };
  const started = at(job.startedOn);
  const allowed = at(job.startAfter);
  const created = at(job.createdOn);
  return {
    peer: job.data.peerId,
    origin: job.data.origin,
    attempt: job.data.attempt ?? 0,
    ...(job.data.waited ? { waited: job.data.waited } : {}),
    ...(started !== null && allowed !== null ? { lagMs: Math.max(0, started - allowed) } : {}),
    ...(started !== null && created !== null ? { queuedMs: Math.max(0, started - created) } : {}),
  };
}

export async function registerAgentWorkers(boss: PgBoss): Promise<void> {
  await boss.createQueue(JOB_AGENT_INBOUND);
  // `includeMetadata`: the line below names how long the job waited (calc/jobs.ts asks the same way).
  await boss.work<AgentInboundJob>(JOB_AGENT_INBOUND, { includeMetadata: true }, async (jobs) => {
    const { handleInbound } = await import('./run');
    for (const job of jobs) {
      try {
        const out = await handleInbound(job.data);
        logger.info({ ...inboundLogFields(job), ...out }, '[agent] inbound');
      } catch (err) {
        // retryLimit 0: a re-delivered model call is a second bill for one
        // message. The sweep retries an errored run once, deliberately.
        logger.error({ err, ...inboundLogFields(job) }, '[agent] inbound job failed');
      }
    }
  });
  await boss.createQueue(JOB_AGENT_HUMAN_REPLY);
  await boss.work<AgentHumanReplyJob>(JOB_AGENT_HUMAN_REPLY, async (jobs) => {
    for (const job of jobs) {
      try {
        await retireOnHumanReply(job.data.managerUserId, BigInt(job.data.peerId), BigInt(job.data.tgMessageId));
      } catch (err) {
        logger.error({ err }, '[agent] human-reply job failed');
      }
    }
  });
  await boss.createQueue(JOB_AGENT_HAND_BACK);
  await boss.work<AgentHandBackJob>(JOB_AGENT_HAND_BACK, async (jobs) => {
    const { handleHandBack } = await import('./calc-loop');
    for (const job of jobs) {
      try {
        const out = await handleHandBack(job.data);
        logger.info({ peer: job.data.peerId, requestId: job.data.requestId, ...out }, '[agent] hand-back');
      } catch (err) {
        // Sent with retryLimit 0, like the inbound run: a second delivery is a
        // second model bill, and the run's source_key keeps it once anyway.
        logger.error({ err }, '[agent] hand-back job failed');
      }
    }
  });
  await boss.createQueue(JOB_AGENT_CALC_ANSWER);
  await boss.work<AgentCalcAnswerJob>(JOB_AGENT_CALC_ANSWER, async (jobs) => {
    const { handleCalcAnswer } = await import('./calc-loop');
    for (const job of jobs) {
      try {
        const out = await handleCalcAnswer(job.data);
        logger.info({ peer: job.data.peerId, requestId: job.data.requestId, ...out }, '[agent] calc answer');
      } catch (err) {
        // Sent with retryLimit 0, like the hand-back: a second delivery is a second model bill, and the run's
        // source_key keeps one standing anchor one draft anyway.
        logger.error({ err }, '[agent] calc answer job failed');
      }
    }
  });
  await boss.createQueue(JOB_AGENT_AFTER_SENT);
  await boss.work<AgentAfterSentJob>(JOB_AGENT_AFTER_SENT, async (jobs) => {
    const { handleAfterSent } = await import('./after-sent');
    for (const job of jobs) {
      // NO catch here, unlike the model jobs: a database error is the one thing this job retries
      // (`AFTER_SENT_RETRY_LIMIT`) — every refusal by its own rules completes it (after-sent.ts).
      const out = await handleAfterSent(job.data);
      logger.info({ outboxId: job.data.outboxId, ...out }, '[agent] after sent');
    }
  });
  await boss.createQueue(JOB_AGENT_OWNER_ANSWER);
  await boss.work<AgentOwnerAnswerJob>(JOB_AGENT_OWNER_ANSWER, async (jobs) => {
    const { handleOwnerAnswer } = await import('./owner-answer-job');
    const { handleLessonRedraft } = await import('./lesson-job');
    for (const job of jobs) {
      try {
        // «Through the same queued job» (spec SPEC-P1-v2 §3.4): a job that names a lesson is the lesson's rewrite.
        const out = job.data.lessonId ? await handleLessonRedraft(job.data) : await handleOwnerAnswer(job.data);
        logger.info(
          { peer: job.data.peerId, draftId: job.data.draftId, ...(job.data.lessonId ? { lessonId: job.data.lessonId } : {}), ...(out ?? { outcome: 'none' }) },
          job.data.lessonId ? '[agent] lesson rewrite' : '[agent] owner answer',
        );
      } catch (err) {
        // Sent with retryLimit 0, like the hand-back: a second delivery is a second model bill. A job that died
        // with the answer is the sweep's to hand back, in words (step 2c).
        logger.error({ err }, '[agent] owner answer job failed');
      }
    }
  });
  // Stage 1b P2: his answer to the AI's own question (a case), relayed to the customer by the owner-triggered run. Sent
  // with retryLimit 0 like the owner answer (a second delivery is a second model bill); a job that died with the answer
  // is the sweep's to give back, in words (step 2e).
  await boss.createQueue(JOB_AGENT_EVENT);
  await boss.work<AgentEventJob>(JOB_AGENT_EVENT, async (jobs) => {
    const { handleCaseAnswer } = await import('./case-answer-job');
    const { handleCaseClosed, handleCaseRoute } = await import('./case-route-job');
    const { handleReadingWake } = await import('./run');
    for (const job of jobs) {
      try {
        const data = job.data;
        if (data.kind === 'reading') {
          const out = await handleReadingWake(data);
          logger.info({ peer: data.peerId, anchor: data.anchorTgMessageId, ...out }, '[agent] reading wake');
          continue;
        }
        // A kind this build does not know (a job queued by a newer one, before a rollback) is left, not guessed at.
        const out =
          data.kind === 'case_answer'
            ? await handleCaseAnswer(data)
            : data.kind === 'case_route'
              ? await handleCaseRoute(data)
              : data.kind === 'case_closed'
                ? await handleCaseClosed(data)
                : null;
        logger.info({ kind: data.kind, peer: data.peerId, caseId: data.caseId, ...(out ?? { outcome: 'none' }) }, '[agent] case event');
      } catch (err) {
        logger.error({ err, kind: job.data.kind }, '[agent] case event job failed');
      }
    }
  });
  // Stage 2a: a customer's file read, two at a time — separate workers, because one is a serial loop (telegram/calc-read
  // `READ_WORKERS`) and a slow scan must not hold the next customer's. Never retried: a second delivery is a second bill.
  await boss.createQueue(JOB_AGENT_READ);
  for (let i = 0; i < READ_LIMITS.workers; i += 1) {
    await boss.work<AgentReadJob>(JOB_AGENT_READ, async (jobs) => {
      const { handleRead } = await import('./read-job');
      for (const job of jobs) await handleRead(job.data);
    });
  }
  // Stage 1b P4 «Darhol»: a held reply pressed when its hold ends — the verdict row's own claim (`pressNow`), the one
  // the run's press and the sweep take too, so whichever comes first presses and the others find nothing.
  await boss.createQueue(JOB_AGENT_PRESS);
  await boss.work<AgentPressJob>(JOB_AGENT_PRESS, async (jobs) => {
    const { pressNow } = await import('./auto-send');
    for (const job of jobs) {
      try {
        const out = await pressNow(job.data.draftId, new Date(), undefined, job.data.digest);
        logger.info({ draftId: job.data.draftId, outcome: out ?? 'not_claimed' }, '[agent] held press');
      } catch (err) {
        logger.error({ err, draftId: job.data.draftId }, '[agent] held press failed');
      }
    }
  });
  // Stage 3b: the separate checker reads what the machine wrote. It only WATCHES — nothing waits for it.
  await boss.createQueue(JOB_AGENT_REVIEW);
  await boss.work<AgentReviewJob>(JOB_AGENT_REVIEW, async (jobs) => {
    const { reviewDraft } = await import('./shadow');
    for (const job of jobs) {
      try {
        const outcome = await reviewDraft(job.data);
        logger.info({ draftId: job.data.draftId, outcome }, '[agent] checker');
      } catch (err) {
        logger.error({ err, draftId: job.data.draftId }, '[agent] checker failed');
      }
    }
  });
  await boss.createQueue(JOB_AGENT_SWEEP);
  await boss.schedule(JOB_AGENT_SWEEP, '* * * * *');
  await boss.work(JOB_AGENT_SWEEP, async () => {
    try {
      await agentSweep();
    } catch (err) {
      logger.error({ err }, '[agent] sweep failed');
    }
  });
  // Stage 1a §4.5: the morning line (08:40 Tashkent = 03:40 UTC) and the evening sample (20:10 = 15:10 UTC) — each in
  // its own catch, the sweep's shape: a fault is logged, never retried into a second line.
  await boss.createQueue(JOB_AGENT_MORNING);
  await boss.schedule(JOB_AGENT_MORNING, '40 3 * * *');
  await boss.work(JOB_AGENT_MORNING, async () => {
    try {
      const { sendMorningLine } = await import('./morning');
      await sendMorningLine();
    } catch (err) {
      logger.error({ err }, '[agent] morning line failed');
    }
  });
  // Stage 3b, second part: the nightly check. The later asks are for a server that was down at the first one; a message
  // already compared is not compared again.
  await boss.createQueue(JOB_AGENT_FACT_CHECK);
  await boss.schedule(JOB_AGENT_FACT_CHECK, '20 3-6 * * *');
  await boss.work(JOB_AGENT_FACT_CHECK, async () => {
    try {
      const { runFactCheck } = await import('./fact-check');
      await runFactCheck();
    } catch (err) {
      logger.error({ err }, '[agent] nightly check failed');
    }
  });
  await boss.createQueue(JOB_AGENT_SAMPLE);
  await boss.schedule(JOB_AGENT_SAMPLE, '10 15 * * *');
  await boss.work(JOB_AGENT_SAMPLE, async () => {
    try {
      const { sendSample } = await import('./sample');
      await sendSample();
    } catch (err) {
      logger.error({ err }, '[agent] evening sample failed');
    }
  });
  // Stage 9 P2: Monday 09:10 Tashkent = 04:10 UTC. The two later asks are for a deploy that fell on the first one; the
  // week's row is the claim, so they send nothing once it went.
  await boss.createQueue(JOB_AGENT_WEEKLY);
  await boss.schedule(JOB_AGENT_WEEKLY, '10 4-6 * * 1');
  await boss.work(JOB_AGENT_WEEKLY, async () => {
    try {
      const { sendWeeklyReport } = await import('./weekly');
      await sendWeeklyReport();
    } catch (err) {
      logger.error({ err }, '[agent] weekly report failed');
    }
  });
  // Stage 8 P3: 08:00-17:50 Tashkent on Fridays; the tick itself knows what is due (friday-rules.ts).
  await boss.createQueue(JOB_AGENT_FRIDAY);
  await boss.schedule(JOB_AGENT_FRIDAY, '*/10 3-12 * * 5');
  await boss.work(JOB_AGENT_FRIDAY, async () => {
    try {
      const { runFriday } = await import('./friday');
      await runFriday();
    } catch (err) {
      logger.error({ err }, '[agent] Friday greeting failed');
    }
  });
  // Stage 5 P5 (big customers) and P6 (codes no cargo came to): 09:20 Tashkent = 04:20 UTC.
  await boss.createQueue(JOB_AGENT_BIG_CUSTOMER);
  await boss.schedule(JOB_AGENT_BIG_CUSTOMER, '20 4 * * *');
  await boss.work(JOB_AGENT_BIG_CUSTOMER, async () => {
    try {
      const { sweepBigCustomers } = await import('./big-customer');
      await sweepBigCustomers();
    } catch (err) {
      logger.error({ err }, '[agent] big-customer sweep failed');
    }
    try {
      const { sweepIdleCodes } = await import('./code-idle');
      await sweepIdleCodes();
    } catch (err) {
      logger.error({ err }, '[agent] idle-code sweep failed');
    }
  });
}

/**
 * A 'reserved' run older than this died with its process (K24): five times
 * the model loop's own 90-second wall clock (run.ts `LOOP_WALL_MS`) and the
 * writes after it — no live run is still that young-looking.
 */
export const INTERRUPTED_RUN_MS = 5 * 60_000;

/**
 * How long an errored ask stays the sweep's to retry (step 4) — and so how
 * long a press may count it as a card on its way (decide `redraftNewest`).
 */
export const ERRORED_RETRY_WINDOW_MS = 60 * 60_000;

/**
 * His 14 (2026-10-24, «escalation wait 30 min»): a question the agent put to
 * HIM (`needs_owner`) and he has not answered gets one reminder after half an
 * hour — the customer is waiting on his word, and the AI will not answer for
 * him. One per question (`owner_reminded_at`), counts only: the card it
 * points to already carries the customer's words, and a reminder that quoted
 * them would be one more copy of a customer's text in his chat (leak-13).
 */
export const OWNER_QUESTION_WAIT_MS = 30 * 60_000;

/** The reminder's words — a count, never a customer's text or name. */
export function ownerQuestionReminderText(waiting: number): string {
  return `🔔 AI sizdan so‘ragan savolga 30 daqiqadan beri javob yo‘q — mijoz javobingizni kutyapti, AI o‘zi javob bermaydi. Javobsiz savollar: ${waiting} ta. Kartani ko‘ring yoki «Suhbatlar → AI sotuvchi → Savollar».`;
}

/**
 * One reminder per MANAGER for the questions that crossed the half hour since
 * the last sweep — claimed per draft by its own column, so two sweeps at once
 * remind once — and only by DAY (ident fix F9). The reminder exists to ring:
 * claimed at 07:10 it would arrive silent (an AgentNotice is night-silent,
 * night.ts) and, being once-only, no question asked in the night would ever
 * ring at all. So the night claims nothing, and the first sweep after 08:00
 * Tashkent reminds of every one, audibly. Three questions crossing in one
 * minute are ONE notice, never three copies of «3 ta».
 *
 * It names the CHAT of the newest question it reminds of (`peerId`, the key
 * the purge finds an AgentNotice by): a count carries no customer's words
 * (leak-13), and a purged chat takes the notice that pointed at it. The count
 * is every question still waiting on him, the newly crossed and the ones
 * already reminded alike. Returns how many questions it claimed.
 *
 * The AI's OWN questions (stage 1b P2 — `ask_owner` opens a CASE, case-card.ts)
 * are reminded by the same rule on their own claim (`claimCaseReminders`,
 * `agent_cases.escalated_at`), the climbing seat's left to the climb exactly as
 * its drafts are, and counted with the drafts in the one notice. Only a case
 * whose card went is reminded of — a reminder pointing at a card nobody has
 * would be the first word he hears of the question. One migration behind
 * (0159) there is no case.
 */
export async function remindOwnerQuestions(now: Date): Promise<number> {
  if (quietHour(now)) return 0;
  const cutoff = new Date(now.getTime() - OWNER_QUESTION_WAIT_MS).toISOString();
  // `created_ms` as a number: a raw execute hands timestamps back as TEXT (history.ts's lesson).
  // The seat whose cards CLIMB to the deputy (stage 1b P3, escalate.ts) is the climb's, never the reminder's: both
  // claim this one column, and a reminder at 08:00 would take the draft the 09:15 climb exists to send.
  const { escalatingSeat } = await import('./escalate');
  const climbs = await escalatingSeat();
  const claimed = await db.execute<{ manager_user_id: string; peer_id: string; created_ms: number }>(sql`
    UPDATE agent_drafts SET owner_reminded_at = now()
     WHERE status = 'pending' AND needs_owner AND owner_reminded_at IS NULL
       AND created_at < ${cutoff}::timestamptz
       ${climbs ? sql`AND manager_user_id <> ${climbs.seat}::uuid` : sql``}
    RETURNING manager_user_id::text, peer_id::text, (extract(epoch FROM created_at) * 1000)::float8 AS created_ms`);
  const engine = await agentEngineReady();
  const inbox = engine && (await agentInboxReady());
  const cases = engine ? await claimCaseReminders(new Date(cutoff), climbs?.seat ?? null) : [];
  if (claimed.length === 0 && cases.length === 0) return 0;
  // The pair's card (stage 1b P3, `seat-cards.ts`): a count and no figure, one text for every reader.
  const { notifySeatCard } = await import('./seat-cards');
  // The newest claimed question per manager names the notice's chat.
  const newest = new Map<string, { peerId: string; at: number }>();
  const note = (managerUserId: string, peerId: string, at: number) => {
    const seen = newest.get(managerUserId);
    if (!seen || at > seen.at) newest.set(managerUserId, { peerId, at });
  };
  for (const r of claimed) note(r.manager_user_id, r.peer_id, Number(r.created_ms));
  for (const c of cases) note(c.managerUserId, String(c.peerId), c.askedAt.getTime());
  for (const [managerUserId, { peerId }] of newest) {
    const [row] = await db.execute<{ n: number }>(sql`
      SELECT ((SELECT count(*) FROM agent_drafts
                WHERE manager_user_id = ${managerUserId}::uuid AND status = 'pending' AND needs_owner
                  AND created_at < ${cutoff}::timestamptz)
              ${engine
                ? sql`+ (SELECT count(*) FROM agent_cases
                          WHERE manager_user_id = ${managerUserId}::uuid AND status = 'open' AND carded_at IS NOT NULL
                            AND asked_at < ${cutoff}::timestamptz
                            ${inbox ? sql`AND ${caseRoutedSql} IS NOT TRUE` : sql``})`
                : sql``})::int AS n`);
    await notifySeatCard({
      managerUserId,
      type: 'AgentNotice',
      text: ownerQuestionReminderText(Number(row?.n ?? 0)),
      extra: { peerId: String(peerId) },
    });
  }
  return claimed.length + cases.length;
}

/**
 * The chats whose run is already on its way: an `agent.inbound` job still
 * WAITING to be picked up for the anchor, from pg-boss's own table — keyed
 * `peer:anchor` for this account (2026-10-29). The sweep's two passes below
 * looked only at `agent_runs`, and a run writes its row when it STARTS, so
 * while one job waited behind a busy worker every sweep added another for
 * the same line, a minute apart — and the one serial worker then had to
 * carry each of them to its «duplicate» before it reached the next
 * customer's chat. No `singletonKey`: the queues are standard (queues.ts).
 *
 * Waiting only, never 'active': a job a killed process was running stays
 * 'active' until pg-boss expires it a quarter of an hour later, and the two
 * passes are exactly what recovers that line (K24); a job really running
 * writes its `agent_runs` row in its first moments, and that the passes
 * already ask. A database with no pg-boss schema yet (a fresh test db) has
 * no jobs.
 */
export async function inboundJobsWaiting(managerUserId: string): Promise<Set<string>> {
  const [present] = await db.execute<{ job: boolean }>(sql`SELECT to_regclass('pgboss.job') IS NOT NULL AS job`);
  if (!present?.job) return new Set();
  const rows = await db.execute<{ peer_id: string | null; anchor: string | null }>(sql`
    SELECT data->>'peerId' AS peer_id, data->>'anchorTgMessageId' AS anchor
      FROM pgboss.job
     WHERE name = ${JOB_AGENT_INBOUND}
       AND state IN ('created', 'retry')
       AND data->>'managerUserId' = ${managerUserId}`);
  return new Set(rows.map((r) => `${r.peer_id}:${r.anchor}`));
}

/**
 * The press's question (decide `redraftNewest`), one state wider than the
 * sweep's: a job WAITING, as above, or one the worker has just PICKED UP and
 * that has not written its run yet — between pg-boss's fetch and `reserve`
 * the run reads the chat, asks whether the customer is typing, `draftWorthy`
 * and eligibility, and neither table says anything of it (review: ✅ in that
 * window answered «o‘zingiz javob bering», and the card came anyway). Only a
 * pick-up younger than `INTERRUPTED_RUN_MS` — an older 'active' is a killed
 * process's, which the sweep recovers (K24) — and started at or after
 * `since`: for the anchor his card answers, a job picked up before the card
 * was written is the card's own run finishing, not a new one.
 */
export async function inboundJobsComing(managerUserId: string, since: Date, now: Date = new Date()): Promise<Set<string>> {
  const [present] = await db.execute<{ job: boolean }>(sql`SELECT to_regclass('pgboss.job') IS NOT NULL AS job`);
  if (!present?.job) return new Set();
  const floor = new Date(Math.max(since.getTime(), now.getTime() - INTERRUPTED_RUN_MS)).toISOString();
  const rows = await db.execute<{ peer_id: string | null; anchor: string | null }>(sql`
    SELECT data->>'peerId' AS peer_id, data->>'anchorTgMessageId' AS anchor
      FROM pgboss.job
     WHERE name = ${JOB_AGENT_INBOUND}
       AND data->>'managerUserId' = ${managerUserId}
       AND (state IN ('created', 'retry') OR (state = 'active' AND started_on >= ${floor}::timestamptz))`);
  return new Set(rows.map((r) => `${r.peer_id}:${r.anchor}`));
}

async function refreshCardOf(draftId: string): Promise<void> {
  const { refreshAgentCard } = await import('./card-io');
  await refreshAgentCard(draftId).catch((err: unknown) => logger.warn({ err, draftId }, '[agent] card not refreshed'));
}

/**
 * He answered the chat himself (fit-3): the live draft is his no more —
 * `taken_over`, and its card says «o'zingiz javob berdingiz». An out row that
 * is the agent's own send (its echo) retires nothing. The AI's own questions
 * about that chat are settled with it (case-by-hand.ts), in a catch of their
 * own: a question's card never costs the draft its end.
 */
export async function retireOnHumanReply(managerUserId: string, peerId: bigint, tgMessageId: bigint): Promise<number> {
  if (!(await agentTablesReady())) return 0;
  const [ours] = await db
    .select({ id: agentOutbox.id })
    .from(agentOutbox)
    .where(and(eq(agentOutbox.managerUserId, managerUserId), eq(agentOutbox.tgMessageId, tgMessageId)));
  if (ours) return 0;
  const retired = await db
    .update(agentDrafts)
    .set({ status: 'taken_over', updatedAt: new Date() })
    .where(
      and(
        eq(agentDrafts.managerUserId, managerUserId),
        eq(agentDrafts.peerId, peerId),
        inArray(agentDrafts.status, ['pending', 'editing']),
        lt(agentDrafts.anchorTgMessageId, tgMessageId),
      ),
    )
    .returning({ id: agentDrafts.id });
  for (const r of retired) await refreshCardOf(r.id);
  try {
    const { settleCasesAnsweredByHand } = await import('./case-by-hand');
    await settleCasesAnsweredByHand({ managerUserId, peerId });
  } catch (err) {
    logger.warn({ err, managerUserId }, '[agent] questions a person answered not settled');
  }
  return retired.length;
}

/**
 * The sweep's step 1: a draft lives as long as its anchor's reply window (fit-3) — the anchor clock's (SPEC-P2-v2
 * K2, anchor-clock `anchorMaxAgeMsSqlText`): a week for his 💵 and the machine's VED-answer reply, 24 hours for every
 * other. Without the draft's own clock a price card born two days after the request read «⌛ Muddati o'tdi» at the
 * next minute. Its cards are redrawn. Exported for the clock's tests.
 */
export async function expireStaleDrafts(now: Date = new Date()): Promise<{ id: string }[]> {
  const expired = await db.execute<{ id: string; manager: string; peer: string; asked: string | null }>(sql`
    UPDATE agent_drafts d SET status = 'expired', updated_at = now()
      FROM tg_messages m
     WHERE d.status IN ('pending', 'editing')
       AND m.manager_user_id = d.manager_user_id AND m.peer_id = d.peer_id AND m.tg_message_id = d.anchor_tg_message_id
       AND m.sent_at < ${now.toISOString()}::timestamptz - ${sql.raw(anchorMaxAgeMsSqlText('d'))} * interval '1 millisecond'
    RETURNING d.id, d.manager_user_id::text AS manager, d.peer_id::text AS peer, d.policy ->> 'forcedQuestion' AS asked`);
  for (const r of expired) await refreshCardOf(r.id);
  // A card that asked him for the flight's address ran out with nobody having given it (third check, D4): the customer
  // has gone quiet, so no later reply will say it — the pair hear of it here. Dynamic like the sweep's other steps.
  const flights = expired.filter((r) => r.asked !== null);
  if (flights.length > 0) {
    const { remindExpiredAvia } = await import('./avia-waits');
    await remindExpiredAvia(flights.map((r) => ({ managerUserId: r.manager, peerId: BigInt(r.peer) })), now);
  }
  return expired.map((r) => ({ id: r.id }));
}

export async function agentSweep(
  now: Date = new Date(),
): Promise<{
  expired: number;
  retired: number;
  gap: number;
  retried: number;
  actions: number;
  reminded: number;
  /** The seat's cards that climbed to the deputy this sweep (step 2a, stage 1b P3). */
  escalated: number;
  interrupted: number;
  autoPressed: number;
  afterSent: number;
  /** Customers waiting unanswered (step 3b, the liveness alarm) — 0 when the step is off or did not run. */
  waiting: number;
  /** A turn's later parts the net moved (step 7c): released behind a sent part, or cancelled behind an unsent one. */
  parts: number;
}> {
  if (!(await agentTablesReady())) {
    return {
      expired: 0,
      retired: 0,
      gap: 0,
      retried: 0,
      actions: 0,
      reminded: 0,
      escalated: 0,
      interrupted: 0,
      autoPressed: 0,
      afterSent: 0,
      waiting: 0,
      parts: 0,
    };
  }

  // 1. A draft lives as long as its anchor's reply window (fit-3).
  const expired = await expireStaleDrafts(now);

  // 2. His own reply the hook did not carry (a CRM reply is recorded by the
  //    pump, not by NewMessage) — the human-reply fallback.
  const retired = await db.execute<{ id: string }>(sql`
    UPDATE agent_drafts d SET status = 'taken_over', updated_at = now()
     WHERE d.status IN ('pending', 'editing')
       AND EXISTS (
         SELECT 1 FROM tg_messages m
          WHERE m.manager_user_id = d.manager_user_id AND m.peer_id = d.peer_id
            AND m.direction = 'out' AND m.tg_message_id > d.anchor_tg_message_id
            AND NOT EXISTS (SELECT 1 FROM agent_outbox o WHERE o.manager_user_id = m.manager_user_id AND o.tg_message_id = m.tg_message_id)
            AND NOT EXISTS (SELECT 1 FROM tg_message_flags f WHERE f.message_id = m.id AND f.deleted_at IS NOT NULL))
    RETURNING d.id`);
  for (const r of retired) await refreshCardOf(r.id);
  //    …and the AI's own questions of those chats, by the hook's own rule (case-by-hand.ts) — BEFORE the climb below: a
  //    question he has answered in the chat must not ring the deputy. Its own catch.
  try {
    const { settleCasesAnsweredByHand } = await import('./case-by-hand');
    await settleCasesAnsweredByHand(null, now);
  } catch (err) {
    logger.error({ err }, '[agent] questions a person answered not settled');
  }

  // 2. «✏️ O‘zgartirish» nobody finished — and any hand, ✏️ or ✍️, whose person no longer speaks for the number — goes
  //    back to the queue BEFORE the climb below: an `editing` card never climbs (escalate.ts asks `pending` alone), so
  //    a forgotten ✏️ used to keep the customer waiting to the 24-hour expiry with nobody else asked. Its own catch.
  try {
    await releaseForgottenEdits(now);
  } catch (err) {
    logger.error({ err }, '[agent] forgotten edits not handed back');
  }

  // 2a. A card of the seat unanswered for fifteen WORKING minutes climbs to the deputy (stage 1b P3, his 5 b;
  //     escalate.ts) — then a question to a person still unanswered after half an hour on an account that does not
  //     climb is reminded once (his 14, K30). The climb in its own catch: never the sweep's other answers. A CASE card
  //     (stage 1b P2, the AI's own question) first: one whose run died before writing it gets it ten minutes on
  //     (`cardMissingCases`), then the seat's cases climb by the drafts' rule (`escalateWaitingCases`), and the
  //     reminder below covers the rest — each in its own catch.
  try {
    const { cardMissingCases } = await import('./case-card');
    await cardMissingCases(now);
  } catch (err) {
    logger.error({ err }, '[agent] missing case cards not written');
  }
  let escalated = 0;
  try {
    const { escalateWaitingDrafts } = await import('./escalate');
    escalated = await escalateWaitingDrafts(now);
  } catch (err) {
    logger.error({ err }, '[agent] escalation failed');
  }
  try {
    const { escalateWaitingCases } = await import('./escalate');
    escalated += await escalateWaitingCases(now);
  } catch (err) {
    logger.error({ err }, '[agent] case escalation failed');
  }
  // …and the questions that went to colleagues (stage 3a, case-route-job.ts), by their own two clocks: a card whose
  // reader's working hour has come, and the climb to the head and the deputy together. Each in its own catch.
  try {
    const { deliverDueRoutes } = await import('./case-route-job');
    await deliverDueRoutes(now);
  } catch (err) {
    logger.error({ err }, '[agent] due questions not delivered');
  }
  try {
    const { climbWaitingRoutes } = await import('./case-route-job');
    escalated += await climbWaitingRoutes(now);
  } catch (err) {
    logger.error({ err }, '[agent] waiting questions not climbed');
  }
  const reminded = await remindOwnerQuestions(now);

  // 2a'. The chats people took with 🙋 (stage 3a, takeover.ts): a question ten working minutes old lets the AI go on —
  //      before a new one is asked, and before 3b counts who waits. Each in its own catch.
  try {
    const { askTakeovers, resumeUnanswered } = await import('./takeover');
    await resumeUnanswered(now);
    await askTakeovers(now);
  } catch (err) {
    logger.error({ err }, '[agent] take-overs not asked');
  }

  // 2a''. The complaints nobody closed ring again, by working time (stage 3a P5, complaint-case.ts).
  try {
    const { remindComplaints } = await import('./complaint-case');
    await remindComplaints(now);
  } catch (err) {
    logger.error({ err }, '[agent] complaints not reminded');
  }

  // 2a'''. The hand-overs a crash or an empty desk left half done — no task, a task nobody told of, a sentence not
  //        said, a task ended by a door that could not settle its case (stage 3a P3, handover.ts).
  try {
    const { repairHandovers } = await import('./handover');
    await repairHandovers(now);
  } catch (err) {
    logger.error({ err }, '[agent] hand-overs not repaired');
  }

  // 2c. «✍️ Savolga javob» (spec SPEC-P1-v2 §2.2), handed back when nothing will come of it: a press he forgot (the
  //     wait ran out with no answer), or an answer whose worker died with it (a deploy, a kill — never drafted,
  //     never said). Without it the question would sit `editing` until the 24-hour expiry and every line the
  //     customer wrote meanwhile would stand down for it. Its own catch: never the sweep's other answers.
  try {
    await releaseForgottenAnswers(now);
  } catch (err) {
    logger.error({ err }, '[agent] forgotten answers not handed back');
  }

  // 2d. «📝 Tuzatish» (§3.4): a lesson's rewrite that never came — its worker died, or its job never queued. The
  //     mark comes off the card (or it would say «AI qayta yozmoqda» until the 24-hour expiry) and he is told; the
  //     lesson itself is kept. Its own catch too.
  try {
    const { releaseStaleLessonRedrafts } = await import('./lessons');
    await releaseStaleLessonRedrafts(now);
  } catch (err) {
    logger.error({ err }, '[agent] stale lesson rewrites not handed back');
  }

  // 2e. The AI's own questions (stage 1b P2, case-answer-job.ts): an answer whose relay job died with its process is
  //     given back to the pair, said (the drafts' 2c in a case's clothes — any hour, the notice is night-silent), and
  //     an open case nobody answered in a week ends, said in the morning. Each in its own catch.
  try {
    const { reopenStaleCaseAnswers } = await import('./case-answer-job');
    await reopenStaleCaseAnswers(now);
  } catch (err) {
    logger.error({ err }, '[agent] stale case answers not given back');
  }
  try {
    const { expireWeekOldCases } = await import('./case-answer-job');
    await expireWeekOldCases(now);
  } catch (err) {
    logger.error({ err }, '[agent] week-old cases not closed');
  }

  // 2f. A file whose reading died with its process (stage 2a): failed in words, and the customer it kept waiting is
  //     answered. Its own catch.
  try {
    if (await agentSensesReady()) {
      const { sweepReadings } = await import('./read-job');
      await sweepReadings(now);
    }
  } catch (err) {
    logger.error({ err }, '[agent] stalled readings not reaped');
  }

  // 2b. A run the process died inside (final review K24): `reserve` writes the
  //     row as 'reserved' and only the run's `finally` settles it — every
  //     deploy's container restart, the watchdog's kill and an OOM skip that
  //     `finally`, and pg-boss redelivers nothing (retryLimit 0). Left
  //     'reserved', the deploy-gap pass below sees «a run exists» and the
  //     retry pass looks only at 'error', so the customer's message was never
  //     drafted and nothing said so. Long past any loop's wall clock it is an
  //     error — the one retry below then takes it, as it takes a throw.
  const interrupted = await db.execute<{ id: string }>(sql`
    UPDATE agent_runs SET outcome = 'error', error = 'interrupted'
     WHERE outcome = 'reserved'
       AND created_at < ${new Date(now.getTime() - INTERRUPTED_RUN_MS).toISOString()}::timestamptz
    RETURNING id`);
  if (interrupted.length > 0) logger.warn({ runs: interrupted.length }, '[agent] interrupted runs marked as errors');

  const config = await readAgentConfig();
  let gap = 0;
  let retried = 0;
  let unanswered = 0;
  if (agentRunning(config) && aiConfigured()) {
    // A line whose job is still waiting is asked about by that job, not again.
    const waiting = await inboundJobsWaiting(config.ownerUserId);
    // 3. The deploy gap: a chat whose newest inbound (≤ 30 min) has no run.
    const due = await db.execute<{ peer_id: string; tg_message_id: string }>(sql`
      SELECT DISTINCT ON (m.peer_id) m.peer_id::text, m.tg_message_id::text
        FROM tg_messages m
       WHERE m.manager_user_id = ${config.ownerUserId}
         AND m.sent_at > ${new Date(now.getTime() - 30 * 60_000).toISOString()}::timestamptz
         AND (m.client_id IS NOT NULL OR m.lead_id IS NOT NULL)
       ORDER BY m.peer_id, m.sent_at DESC, m.tg_message_id DESC`);
    for (const row of due) {
      const [newest] = await db
        .select({ direction: tgMessages.direction, sentAt: tgMessages.sentAt })
        .from(tgMessages)
        .where(and(eq(tgMessages.managerUserId, config.ownerUserId), eq(tgMessages.peerId, BigInt(row.peer_id)), eq(tgMessages.tgMessageId, BigInt(row.tg_message_id))));
      if (newest?.direction !== 'in') continue;
      if (now.getTime() - newest.sentAt.getTime() < AGENT_LIMITS.debounceMs + 60_000) continue; // the live hook's job
      if (waiting.has(`${row.peer_id}:${row.tg_message_id}`)) continue;
      const [run] = await db
        .select({ id: agentRuns.id })
        .from(agentRuns)
        .where(
          and(
            eq(agentRuns.managerUserId, config.ownerUserId),
            eq(agentRuns.peerId, BigInt(row.peer_id)),
            eq(agentRuns.anchorTgMessageId, BigInt(row.tg_message_id)),
          ),
        )
        .limit(1);
      if (run) continue;
      await enqueue(JOB_AGENT_INBOUND, {
        managerUserId: config.ownerUserId,
        peerId: row.peer_id,
        anchorTgMessageId: row.tg_message_id,
        origin: 'sweep',
      } satisfies AgentInboundJob, { retryLimit: 0, startAfter: 1 });
      waiting.add(`${row.peer_id}:${row.tg_message_id}`);
      gap += 1;
    }

    // 3b. «AI sotuvchi javob bermayapti» (stage 1a §4.5, lead ruling R9): a customer's line of the working hours
    //     that nothing answered and nothing will — told ONCE to the «rahbar va o‘rinbosar» pair, and once when it
    //     clears. After the deploy-gap pass, which has just re-queued what it can. Its own catch: an alarm never costs
    //     the sweep's other answers.
    try {
      const { agentOnSince, sweepUnanswered } = await import('./liveness');
      unanswered = await sweepUnanswered(config, now, await agentOnSince());
    } catch (err) {
      logger.error({ err }, '[agent] liveness check failed');
    }

    // 4. An errored ASK gets ONE more try (fit-15) — the first look, and his
    //    press asking again (queues `isFirstAsk`: a redraft that errored was
    //    never retried while it sat on the retry slot itself) — at the attempt
    //    after it, and only while nothing asked the line since; a second
    //    failure lets the ordinary ClientWaiting nudge fire.
    const errored = await db
      .select({ peerId: agentRuns.peerId, anchor: agentRuns.anchorTgMessageId, attempt: agentRuns.attempt })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.managerUserId, config.ownerUserId),
          eq(agentRuns.trigger, 'inbound'),
          eq(agentRuns.outcome, 'error'),
          sql`(${agentRuns.attempt} = 0 OR (${agentRuns.attempt} >= ${REDRAFT_ATTEMPT_BASE} AND ${agentRuns.attempt} < ${EDIT_ATTEMPT_BASE} AND ${agentRuns.attempt} % 2 = 0))`,
          lt(agentRuns.createdAt, new Date(now.getTime() - 2 * 60_000)),
          gt(agentRuns.createdAt, new Date(now.getTime() - ERRORED_RETRY_WINDOW_MS)),
          // `${agentRuns}.col`, never `${agentRuns.col}`: drizzle renders a
          // single-table select's columns unqualified, and inside the
          // subquery that would bind to r2 (#128).
          sql`NOT EXISTS (SELECT 1 FROM agent_runs r2 WHERE r2.manager_user_id = ${agentRuns}.manager_user_id
                AND r2.peer_id = ${agentRuns}.peer_id AND r2.anchor_tg_message_id = ${agentRuns}.anchor_tg_message_id
                AND r2.trigger = 'inbound' AND r2.attempt > ${agentRuns}.attempt)`,
          sql`NOT EXISTS (SELECT 1 FROM tg_messages m2 WHERE m2.manager_user_id = ${agentRuns}.manager_user_id
                AND m2.peer_id = ${agentRuns}.peer_id AND m2.direction = 'in'
                AND m2.tg_message_id > ${agentRuns}.anchor_tg_message_id)`,
        ),
      );
    for (const e of errored) {
      if (e.anchor === null || !isFirstAsk(e.attempt)) continue;
      if (waiting.has(`${e.peerId}:${e.anchor}`)) continue;
      await enqueue(JOB_AGENT_INBOUND, {
        managerUserId: config.ownerUserId,
        peerId: String(e.peerId),
        anchorTgMessageId: String(e.anchor),
        attempt: e.attempt + 1,
        origin: 'sweep',
      } satisfies AgentInboundJob, { retryLimit: 0, startAfter: INBOUND_START_AFTER_S });
      waiting.add(`${e.peerId}:${e.anchor}`);
      retried += 1;
    }
  } else if (!agentRunning(config)) {
    // 3b's other half: he switched the AI off — no customer is its to answer, so an alarm raised before is taken
    // down without a word (the P4 review's 8: left standing, it would silence the next real one for a day after he
    // switches it back on). Not when only the key is missing: then the AI is down while it is meant to run, and the
    // alarm is true. Its own catch.
    try {
      const { standDownLiveness } = await import('./liveness');
      await standDownLiveness();
    } catch (err) {
      logger.error({ err }, '[agent] liveness stand-down failed');
    }
    // 3c. His 18 a: the MACHINE switched it off and nobody has switched it on — the «rahbar va o‘rinbosar» pair is
    //     reminded at 08:40 and every two hours of the office day, once per slot (off-reminder.ts). Never after a
    //     person's own «off». Its own catch.
    try {
      const { agentForcedOff, sweepOffReminder } = await import('./off-reminder');
      if (config?.mode === 'off') await sweepOffReminder(config, now, await agentForcedOff());
    } catch (err) {
      logger.error({ err }, '[agent] forced-off reminder failed');
    }
  }

  // 5. Strangers on the agent owner's account (§17.11, his 3a): ONE card per
  //    peer, no message text, never for a colleague's phone (fit-7).
  if (agentRunning(config)) await strangerCards(config.ownerUserId, now);

  // 6. Actions stuck after their commit (build-6) — replayed as the account's HOLDER, as the press ran them
  //    (stage 1b P3, plan §4.3): the deputy who pressed decided the reply, the job and the follow-up are the
  //    holder's. Never as `decided_by`, which since 1b may name the deputy.
  const stuck = await db
    .select({ id: agentDrafts.id, managerUserId: agentDrafts.managerUserId })
    .from(agentDrafts)
    .where(and(eq(agentDrafts.status, 'approved'), eq(agentDrafts.actionStatus, 'pending'), lt(agentDrafts.decidedAt, new Date(now.getTime() - 2 * 60_000))));
  if (stuck.length > 0) {
    const [{ runDraftActions }, { holderActor }] = await Promise.all([import('./decide'), import('./auto-send')]);
    for (const s of stuck) {
      await runDraftActions(s.id, await holderActor(s.managerUserId)).catch((err: unknown) =>
        logger.warn({ err, draftId: s.id }, '[agent] stuck action still failing'),
      );
    }
  }

  // 7. «O'zi yuborish» (§18.3): the replies whose ⏸ window ran out, pressed by the machine through the
  //    same ✅ a person presses — LAST, after the expiry and his own replies above have retired what they
  //    retire, so a press never meets a draft this sweep already took away. Its own catch: a fault here
  //    must not cost the sweep's other answers.
  let autoPressed = 0;
  try {
    const { pressDueAutos } = await import('./auto-send');
    autoPressed = await pressDueAutos(now);
  } catch (err) {
    logger.error({ err }, '[agent] auto presses failed');
  }

  // 7b. The after-sent net (SPEC-P2-v2 §2.4, §3.2): a part sent in the last day whose card-side outcome was never
  //     recorded — the listener's enqueue lost, or a listener built before it — is queued again under its own job
  //     id (one job, whatever is already queued); a turn that settled with no stage — its last part ended unsent,
  //     so no job of its own ran after the parts that went (stage 1b) — under its stage job id. Its own catch:
  //     bookkeeping must never cost the sweep's answers.
  let afterSent = 0;
  try {
    const { queueMissedAfterSent } = await import('./after-sent');
    afterSent = await queueMissedAfterSent(now, (outboxId, jobId) =>
      enqueue(JOB_AGENT_AFTER_SENT, { outboxId } satisfies AgentAfterSentJob, { id: jobId, retryLimit: AFTER_SENT_RETRY_LIMIT }),
    );
  } catch (err) {
    logger.error({ err }, '[agent] after-sent net failed');
  }

  // 7c. The parts net (stage 1b P1): the pump releases a turn's next part in the very write that records the part
  //     before it sent, and cancels what is parked in the write that ends it unsent — so this finds only what a
  //     listener built before 0159 left behind (it knows no `parked`), or a write that never ran. A part behind a
  //     sent one is released at `verify` (its live head judged afresh — nothing says how long it waited), and as
  //     READ: part 1 reached the customer, so no take-back «nothing has gone» may stop it; one behind an unsent one
  //     is cancelled `part_cancelled`. Their cards are redrawn. Its own catch: the net is bookkeeping.
  let parts = 0;
  try {
    const { partsNet } = await import('./outbox-parts');
    const moved = await partsNet(now);
    parts = moved.released.length + moved.cancelled.length;
    for (const draftId of new Set([...moved.released, ...moved.cancelled])) await refreshCardOf(draftId);
  } catch (err) {
    logger.error({ err }, '[agent] parts net failed');
  }

  // 7d. The acts' net (stage 1b, review DATA-7): one whose process died before it was settled. Its own catch.
  try {
    const { settleLostActs } = await import('./acts');
    await settleLostActs(now);
    const { showMachineOpens } = await import('./code-alone');
    await showMachineOpens(now);
  } catch (err) {
    logger.error({ err }, '[agent] acts net failed');
  }

  // 7e. A code that opened while its message never reached the customer (stage 1c P6): he is told by nobody else.
  try {
    const { alarmLostCodes } = await import('./open-code');
    await alarmLostCodes(now);
  } catch (err) {
    logger.error({ err }, '[agent] lost codes net failed');
  }

  // 8. The website table's 14-day notice (0148, spec SPEC-P1-v2 §1.6): once per `validThrough`, by day, to the
  //    holder — after it the truck's price is /admin/tarif's, and «✅ Tarif to'g'ri» vouches for the column. Its
  //    own catch: a notice must never cost the sweep's answers.
  try {
    const { tariffExpiryNotice } = await import('./tariff-watch');
    await tariffExpiryNotice(now);
  } catch (err) {
    logger.error({ err }, '[agent] tariff notice failed');
  }
  return {
    expired: expired.length,
    retired: retired.length,
    gap,
    retried,
    actions: stuck.length,
    reminded,
    escalated,
    interrupted: interrupted.length,
    autoPressed,
    afterSent,
    waiting: unanswered,
    parts,
  };
}

/**
 * The sweep's step 2c (spec §2.2): every question still `editing` for a ✍️ that will not end by itself — the wait
 * ran out with no answer to THIS press (an answer older than the press was an earlier one's), or an answer stored
 * `ANSWER_RUN_STALE_MS` ago that nothing drafted. Each goes back to `pending` with the lines that stood down asked
 * again (decide `releaseAnswering`, a compare-and-set: a redraft that superseded it meanwhile wins), and a dead
 * worker's is said, his answer quoted back. Returns how many it handed back.
 */
export async function releaseForgottenAnswers(now: Date): Promise<number> {
  const at = now.toISOString();
  const staleAt = new Date(now.getTime() - ANSWER_RUN_STALE_MS).toISOString();
  const rows = await db.execute<{ id: string; dead: boolean }>(sql`
    SELECT id::text, (policy ? 'ownerAnswer'
                      AND (policy->'ownerAnswer'->>'at')::timestamptz >= (policy->'answering'->>'since')::timestamptz) AS dead
      FROM agent_drafts
     WHERE status = 'editing' AND policy ? 'answering'
       AND (
         ((policy->'answering'->>'until')::timestamptz <= ${at}::timestamptz
           AND NOT (policy ? 'ownerAnswer'
                    AND (policy->'ownerAnswer'->>'at')::timestamptz >= (policy->'answering'->>'since')::timestamptz))
         OR (policy ? 'ownerAnswer'
             AND (policy->'ownerAnswer'->>'at')::timestamptz >= (policy->'answering'->>'since')::timestamptz
             AND (policy->'ownerAnswer'->>'at')::timestamptz <= ${staleAt}::timestamptz))`);
  if (rows.length === 0) return 0;
  const { releaseAnswering } = await import('./decide');
  const { tellNoAnswerDraft } = await import('./owner-answer-job');
  let released = 0;
  for (const r of rows) {
    const dead = r.dead === true;
    const note = dead ? '✍️ AI javob yozolmadi (ish to‘xtab qoldi) — savol yana sizda.' : '✍️ Javob kutish tugadi — savol yana sizda: «✍️» yoki «✏️».';
    const [before] = await db.select().from(agentDrafts).where(eq(agentDrafts.id, r.id));
    if (!(await releaseAnswering(r.id, { note, redraft: true }))) continue;
    released += 1;
    const answer = ((before?.policy ?? {}) as Partial<DraftPolicyJson>).ownerAnswer;
    if (dead && before && answer) await tellNoAnswerDraft(before, answer, 'AI javob yozayotganda ish to‘xtab qoldi');
  }
  return released;
}

/**
 * The sweep's step 2 (review of the fixes, F3 and F11): every ✏️ that will bring nothing more, handed back to
 * `pending` — its half hour ran out (`handRanOut`; a row from before the mark: half an hour untouched, the same half
 * hour the bot waits for a text), or its person may no longer speak for the number at all: taken off the pair,
 * deactivated. While a card stands `editing` it climbs to nobody, a colleague's ✅ and ✏️ are refused, and every line
 * the customer writes stands down for it, so a hand nobody holds costs the customer the rest of the day. A person who
 * left is asked about under ✍️ as well (`releaseAnswering`); a ✍️ whose time is over has its own step below, and one
 * already ANSWERED is let be — the AI is writing from words given while they still spoke for the number.
 *
 * Judged here, written there: `releaseEditing` moves the row only while it holds the very mark this pass read, so a ✏️
 * pressed again a second ago keeps its own half hour. Returns how many were handed back.
 */
export async function releaseForgottenEdits(now: Date): Promise<number> {
  const rows = await db
    .select({
      id: agentDrafts.id,
      managerUserId: agentDrafts.managerUserId,
      status: agentDrafts.status,
      policy: agentDrafts.policy,
      updatedAt: agentDrafts.updatedAt,
    })
    .from(agentDrafts)
    .where(eq(agentDrafts.status, 'editing'));
  if (rows.length === 0) return 0;
  const { releaseAnswering, releaseEditing } = await import('./decide');
  let released = 0;
  for (const row of rows) {
    const policy = (row.policy ?? {}) as Partial<DraftPolicyJson>;
    const hand = handOf(row);
    const left = hand !== null && hand.act !== 'answered' && !(await maySpeakForSeat(hand.by, row.managerUserId));
    if (policy.answering) {
      const note = '✍️ Javob yozayotgan odam endi bu raqamdan yozmaydi — savol yana sizda.';
      if (left && (await releaseAnswering(row.id, { note, redraft: true, by: hand.by }))) released += 1;
      continue;
    }
    const over = policy.editing ? handRanOut(row, now) : row.updatedAt.getTime() <= now.getTime() - HAND_MS;
    if (!over && !left) continue;
    if (await releaseEditing(row.id, { why: over ? 'ran_out' : 'left', seen: policy.editing ?? null })) released += 1;
  }
  return released;
}

/**
 * The words of a stranger card — never the message's own text (§17.11). A
 * hidden number (his Q18 ⭐) says so in its first line, and says what binding
 * it to a client can and cannot do: no number can ever be on a card, so the
 * agent will not speak of cargo or money there (his Q19 ⭐, review I1).
 */
export function strangerCardText(title: string | null, phone: string | null): string {
  const who = title?.trim() || 'Nomsiz';
  const ask = 'Kim bu? Tanlang — AI faqat mijoz yoki lidga javob tayyorlaydi.';
  if (phone) return `🆕 Yangi odam yozdi: ${who}\n📞 ${phone}\n\n${ask}`;
  return `📵 Raqami yashirin yangi odam yozdi: ${who}\n\n${ask}\nRaqam yashirin: mijozga bog'lansa ham AI bu chatda yuk va qarzni aytmaydi.`;
}

/**
 * ONE card per peer (agent_conversations.stranger_card_at) for the agent
 * owner's pending tray rules of the last day: a visible number no card
 * carries (the tray's own ask) and a hidden-number first contact (a rule with
 * no `peer_phone`, his Q18 ⭐). Never for a peer in his own contacts — a friend
 * or a colleague is not a lead (fit-7, `peer_contact`) — nor for an active
 * colleague's phone, nor for one of Telegram's own accounts (`officialPeerSql`).
 * The claim is given back once when the listener retires its own binding of
 * a chat whose lead closed (`noteStranger`'s `reopened`): a new question.
 */
export async function strangerCards(ownerUserId: string, now: Date): Promise<number> {
  const rows = await db.execute<{ id: string; peer_id: string; peer_title: string | null; peer_phone: string | null }>(sql`
    SELECT r.id, r.peer_id::text AS peer_id, r.peer_title, r.peer_phone
      FROM tg_chat_rules r
     WHERE r.manager_user_id = ${ownerUserId}
       AND r.decision = 'pending'
       -- None of Telegram's own accounts is a stranger to ask about: 777000 an old scan may have left
       -- pending, 489000 «Verification Codes» this card's own rule did before the classifiers knew it.
       AND NOT ${officialPeerSql(sql`r.peer_id`)}
       AND r.created_at > ${new Date(now.getTime() - 24 * 3_600_000).toISOString()}::timestamptz
       AND NOT EXISTS (SELECT 1 FROM agent_conversations c
                        WHERE c.manager_user_id = r.manager_user_id AND c.peer_id = r.peer_id
                          AND (c.stranger_card_at IS NOT NULL OR c.peer_contact IS TRUE))
       AND NOT EXISTS (SELECT 1 FROM users u
                        WHERE ${canLogInSql('u')} AND u.phone IS NOT NULL AND r.peer_phone IS NOT NULL
                          AND right(regexp_replace(u.phone, '\\D', '', 'g'), 9) = right(regexp_replace(r.peer_phone, '\\D', '', 'g'), 9))
     ORDER BY r.created_at
     LIMIT 10`);
  // The pair's card (stage 1b P3, `seat-cards.ts`): a name and a phone, no figure — one text for every reader.
  const { notifySeatCard } = await import('./seat-cards');
  let sent = 0;
  for (const r of rows) {
    // The claim first: one card per peer even when two sweeps overlap — and
    // never once the listener has read the peer as a contact meanwhile.
    const claimed = await db.execute<{ peer_id: string }>(sql`
      INSERT INTO agent_conversations (manager_user_id, peer_id, stranger_card_at)
      VALUES (${ownerUserId}, ${r.peer_id}::bigint, now())
      ON CONFLICT (manager_user_id, peer_id) DO UPDATE SET stranger_card_at = now(), updated_at = now()
        WHERE agent_conversations.stranger_card_at IS NULL AND agent_conversations.peer_contact IS NOT TRUE
      RETURNING peer_id::text`);
    if (claimed.length === 0) continue;
    await notifySeatCard({
      managerUserId: ownerUserId,
      type: 'AgentStranger',
      text: strangerCardText(r.peer_title, r.peer_phone),
      extra: { ruleId: r.id },
    });
    sent += 1;
  }
  return sent;
}
