/**
 * The agent's pg-boss queues and what each job carries — the contract between
 * the listener (a SENDER only, `enqueue` → `ensureListening`) and the app's
 * worker. Zero imports, so the listener can read it without pulling the
 * brain into its process.
 *
 * No singletonKey (regression-13): pg-boss 10 dedupes by key only under the
 * short/singleton/stately policies, and the queues here are created standard.
 * The debounce is `startAfter` + the worker's «is this anchor still the
 * newest live inbound» stand-down + the per-anchor UNIQUE on agent_runs.
 */

export const JOB_AGENT_INBOUND = 'agent.inbound';
export const JOB_AGENT_HUMAN_REPLY = 'agent.human_reply';
export const JOB_AGENT_SWEEP = 'agent.sweep';
/** The VED handed a linked calculation back — the customer's question is drafted off the VED's button (regression-3). */
export const JOB_AGENT_HAND_BACK = 'agent.hand_back';
/**
 * His «✍️ Savolga javob» answer — the customer's reply is drafted from it off the bot's sequential poller (spec
 * SPEC-P1-v2 §2.2; round 101, #706: a model run is never awaited on the poller).
 */
export const JOB_AGENT_OWNER_ANSWER = 'agent.owner_answer';
/**
 * An event ABOUT a conversation (stage 1b §4.2) — one queue for all of them, each a member of `AgentEventJob` told
 * apart by its `kind`: an event is never a new queue (later stages add theirs as members), while a job with its own
 * concurrency or deadline gets its own (the lead's ruling). 1b's only member: his answer to an open case.
 */
export const JOB_AGENT_EVENT = 'agent.event';
/**
 * A held reply pressed when its hold ends (stage 1b P4 «Darhol», plan §4.4): queued beside a draft whose plan counts
 * down (a price's two minutes, a talk hold he set), due at its hold's end — so it leaves on its second, not at the next
 * minute sweep. The handler takes the verdict row's own claim (auto-send `pressNow`), the claim the run's own press and
 * the sweep take too: the three doors press once. `retryLimit: 0` — a press that failed is the sweep's.
 */
export const JOB_AGENT_PRESS = 'agent.press';
/**
 * The VED answered (Готово) or sealed a job the AI submitted, whose submitting reply went (SPEC-P2-v2 §2.3): the
 * customer's price — the VED figure plus his markup — is drafted off the VED's button, never inside its request.
 */
export const JOB_AGENT_CALC_ANSWER = 'agent.calc_answer';
/**
 * A reply REACHED the customer (SPEC-P2-v2 §2.4, §3.2): what it settles on the card — the VED price the machine
 * quoted written as the card's offer, and the lead moved one stage on. Enqueued from the listener's `sent` branch
 * ONLY (never from `settled()`, which also fires for holds, cancels, unknowns and failures), with the outbox row's
 * id as the JOB's id: pg-boss inserts ON CONFLICT DO NOTHING, so a replayed outcome is one job.
 */
export const JOB_AGENT_AFTER_SENT = 'agent.after_sent';
/** Its retries — a database error only; a refusal by the steps' own rules completes the job (§3.2). */
export const AFTER_SENT_RETRY_LIMIT = 3;

/**
 * One file of a customer to READ (stage 2a, docs/ai-toliq/qurish/STAGE-2.md §4.1) — its own queue and its own workers:
 * a reading takes up to 150 seconds and must hold up no reply. A first reading's job id IS the attachment's id, so
 * two runs over one burst queue one reading (pg-boss inserts ON CONFLICT DO NOTHING).
 */
export const JOB_AGENT_READ = 'agent.read';
export interface AgentReadJob {
  attachmentId: string;
}

/** Stage 1a §4.5: the morning line at 08:40 Tashkent (yesterday, by reason) to the «rahbar va o‘rinbosar» pair. */
export const JOB_AGENT_MORNING = 'agent.morning';
/** Stage 3b: yesterday's prices, addresses and statuses against what is stored — 08:20 Tashkent, before the morning line. */
export const JOB_AGENT_FACT_CHECK = 'agent.fact-check';
/** …and the evening sample at 20:10 Tashkent (his 9 a): ten of the machine's replies to mark. */
export const JOB_AGENT_SAMPLE = 'agent.sample';
/** Stage 5 P5: «Katta mijoz» — whether an AI client grew big enough to ask about, at 09:20 Tashkent. */
export const JOB_AGENT_BIG_CUSTOMER = 'agent.big_customer';
/** Stage 9 P2: last week's report, Monday 09:10 Tashkent, asked again at 10:10 and 11:10 — sent once. */
export const JOB_AGENT_WEEKLY = 'agent.weekly';
/** Stage 8 P3: Friday's greeting through the bot — planned 08:30, sent 14:00-17:30 Tashkent. Every ten minutes. */
export const JOB_AGENT_FRIDAY = 'agent.friday';

/** A customer's message landed on the agent owner's account. */
export interface AgentInboundJob {
  managerUserId: string;
  /** bigints travel as strings through pg-boss's JSON. */
  peerId: string;
  anchorTgMessageId: string;
  /**
   * 0 from the listener; the sweep's one retry of an errored run is 1 (fit-15); his press asks from 50
   * (`nextRedraftAttempt`). An edit's is counted by the run (`attemptFor`, from 100) and then CARRIED
   * when the run waits (`reschedule`), so a job that waited asks on the slot it was given.
   */
  attempt?: number;
  /**
   * Why this job exists — the live hook, an edit of the newest inbound, a
   * pull, the sweep, or his ✅/❌ on a card the chat had moved past (decide
   * `redraftNewest`): that one is HIS press, never the sweep's, and the late
   * note and the `[agent] inbound` line say so. A job that waited out the
   * customer's typing or a bare greeting KEEPS its asker's origin (`waited`
   * says it waited — review: an edit rescheduled as 'typing_wait' lost both
   * its cause and its edit attempt, and stood down as a duplicate of the
   * very draft it was re-thinking). 'typing_wait' is only ever read now, on
   * a job an older worker queued before the deploy. 'reading': the customer's
   * file was read after they were told «ko'rib chiqyapman» (stage 2a).
   */
  origin: 'live' | 'edit' | 'pull' | 'sweep' | 'typing_wait' | 'redraft' | 'reading';
  /** The run looked once and waited (run `reschedule`): the customer was still typing, or the burst was a bare greeting, a file of it was being read. */
  waited?: 'typing' | 'greeting' | 'reading';
}

/**
 * The attempt numbers of one inbound line (`agent_runs_inbound_unique` is per
 * anchor AND attempt), so no kind of asking takes another's slot:
 *  - 0 is the first look (the live hook, a pull, the sweep's gap pass), and 1
 *    its one retry by the sweep when it errored (fit-15);
 *  - from `REDRAFT_ATTEMPT_BASE`, his press asking the line again: each ask
 *    on an EVEN number and its own one retry on the odd number after it — a
 *    press-made redraft used to take attempt 1, the retry slot, so one that
 *    errored was never tried again;
 *  - from `EDIT_ATTEMPT_BASE`, an edit of the anchor (run `attemptFor`).
 */
/**
 * From here to 49: a line asked again because its file has been read (stage 2a) — each ask on an even number, its one
 * retry on the odd one after it, as a press-made ask.
 */
export const READING_ATTEMPT_BASE = 30;
export const REDRAFT_ATTEMPT_BASE = 50;
export const EDIT_ATTEMPT_BASE = 100;

/** An attempt that is an ask of its own — the first look or a press — and so earns the sweep's one retry at `attempt + 1`. */
export function isFirstAsk(attempt: number): boolean {
  return attempt === 0 || (attempt >= READING_ATTEMPT_BASE && attempt < EDIT_ATTEMPT_BASE && attempt % 2 === 0);
}

/** The next ask of a line whose files have been read, or null when the band is spent. */
export function nextReadingAttempt(attempts: readonly number[]): number | null {
  const top = Math.max(READING_ATTEMPT_BASE - 2, ...attempts.filter((a) => a >= READING_ATTEMPT_BASE && a < REDRAFT_ATTEMPT_BASE));
  const next = top - (top % 2) + 2;
  return next < REDRAFT_ATTEMPT_BASE ? next : null;
}

/** The next press-made ask of a line, past every ask (and retry) of the band already on it; null when the band is spent. */
export function nextRedraftAttempt(attempts: readonly number[]): number | null {
  const top = Math.max(REDRAFT_ATTEMPT_BASE - 2, ...attempts.filter((a) => a >= REDRAFT_ATTEMPT_BASE && a < EDIT_ATTEMPT_BASE));
  const next = top - (top % 2) + 2;
  return next < EDIT_ATTEMPT_BASE ? next : null;
}

/** He (or a colleague on his account, or the CRM) answered this chat himself. */
export interface AgentHumanReplyJob {
  managerUserId: string;
  peerId: string;
  tgMessageId: string;
}

/**
 * A hand-back to draft for the customer. The reason is the VED's own words —
 * the model's instruction, never the reply; the request keys the run
 * (`agent_runs_source_unique`), so a job delivered twice drafts once.
 */
export interface AgentHandBackJob {
  managerUserId: string;
  peerId: string;
  requestId: string;
  reason: string;
  /** 0 (absent) from the VED's button; 1 = the one retry after a refusal that passes by itself (run.ts `passesByItself`). */
  attempt?: number;
}

/**
 * A VED answer to price for the customer (§2.3). `sourceKey` is the run's key — `calc:<requestId>:<versionId|answer>`,
 * one draft per standing anchor of a chain: a correction's later seal is its own key, a redelivery is not a second bill.
 */
export interface AgentCalcAnswerJob {
  managerUserId: string;
  peerId: string;
  requestId: string;
  sourceKey: string;
  /** 0 (absent) from the VED's press; 1 = the one retry after a refusal that passes by itself (run.ts `passesByItself`). */
  attempt?: number;
  /**
   * ISO — the price first waited behind another live reply in the chat (calc-loop `holdCalcAnswer`, fix pass 5): a
   * RECHECK, re-queued until that reply is decided, under the same source key. Absent on the VED's own press.
   */
  heldSince?: string;
}

/** A sent agent reply to settle on the card (§2.4, §3.2) — the row is re-read; only `status = 'sent'` acts. */
export interface AgentAfterSentJob {
  outboxId: string;
}

/**
 * His answer to the AI's question, to redraft from. The words are NOT in the job: they are stored on the question
 * draft (`policy.ownerAnswer`) and read from there, with the bot message they were — a job for an answer since
 * replaced finds another message there and stands down. The run's source key is
 * `answer:<draftId>:<messageId>`, so a job delivered twice drafts once.
 */
export interface AgentOwnerAnswerJob {
  managerUserId: string;
  peerId: string;
  draftId: string;
  messageId: number;
  /** 0 (absent) from the bot; 1 = the one retry after a refusal that passes by itself (run.ts `passesByItself`). */
  attempt?: number;
  /**
   * Set: the job is no answer's but a LESSON's rewrite of `draftId` («📝 Tuzatish» on a card still waiting, spec
   * §3.4 — «through the same queued job»): the worker hands it to the lesson's own handler, whose run is keyed
   * `lesson:<lessonId>` — never the key an answer on the same draft takes. `messageId` is then 0 and unread.
   */
  lessonId?: string;
}

/**
 * An event about a conversation (`JOB_AGENT_EVENT`). `case_answer`: his answer to an open case, stored on the case
 * (`answered`, cases.ts `answerCase`) — the words are NOT in the job, they are read from the case beside the answer's
 * token, so a job for an answer since replaced finds another token there and stands down. The run's source key is
 * `case:<caseId>:<token>`, so a job delivered twice drafts once.
 */
export type AgentCaseAnswerJob = {
  kind: 'case_answer';
  managerUserId: string;
  /** bigints travel as strings through pg-boss's JSON. */
  peerId: string;
  caseId: string;
  /** The answer's token (`agent_cases.answer_message_id`, cases.ts `mintAnswerToken`), a bigint as a string. */
  token: string;
  /** 0 (absent) from the bot; 1 = the one retry after a refusal that passes by itself (run.ts `passesByItself`). */
  attempt?: number;
};

/** The last file a customer line waited on has been read (stage 2a): the line is asked again. */
export interface AgentReadingEvent {
  kind: 'reading';
  managerUserId: string;
  peerId: string;
  anchorTgMessageId: string;
}

/** A case's route is due now (3a): its people are called without waiting for the sweep. Handler: case-route-job.ts. */
export type AgentCaseRouteJob = { kind: 'case_route'; managerUserId: string; peerId: string; caseId: string };

/** A case ended (3a): the copies other people hold are redrawn. Handler: case-route-job.ts. */
export type AgentCaseClosedJob = { kind: 'case_closed'; managerUserId: string; peerId: string; caseId: string };

export type AgentEventJob = AgentCaseAnswerJob | AgentCaseRouteJob | AgentCaseClosedJob | AgentReadingEvent;

/**
 * The press of one held reply (`JOB_AGENT_PRESS`): the draft, and the digest its plan was written with — compared with
 * the verdict row's own at the claim, so a card changed since (a re-planned reply) is never pressed by an old job.
 */
export type AgentPressJob = {
  draftId: string;
  digest: string;
};

/** The checker's look at one written reply (stage 3b, shadow.ts): after the reply, never in its way. */
export const JOB_AGENT_REVIEW = 'agent.review';
export type AgentReviewJob = { draftId: string };

/** Seconds of quiet before the worker looks (AGENT_LIMITS.debounceMs). */
export const INBOUND_START_AFTER_S = 12;

/**
 * Should a stored message start an agent run? Pure (build-3). Only a LIVE
 * inbound on the agent owner's account: catch-up, the week's backfill and the
 * site sweep's replay are history, and a reply to a message a day old is the
 * shape that reads as a robot.
 */
export function shouldStartAgentRun(input: {
  origin: 'live' | 'catch_up' | 'backfill' | 'site_sweep' | 'pull';
  direction: 'in' | 'out';
  accountManagerUserId: string;
  agentOwnerUserId: string | null;
  agentOn: boolean;
  /** The verdict stored the message on a client or a lead. */
  stored: boolean;
}): 'run' | 'human_reply' | null {
  if (!input.agentOn || !input.stored) return null;
  if (input.agentOwnerUserId === null || input.accountManagerUserId !== input.agentOwnerUserId) return null;
  if (input.origin !== 'live' && input.origin !== 'pull') return null;
  if (input.direction === 'in') return 'run';
  return input.origin === 'live' ? 'human_reply' : null;
}
