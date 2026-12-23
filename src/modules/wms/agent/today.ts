import { sql, type SQL } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { rampFor } from './account-ramp';
import { AGENT_LIMITS, dailySendCeiling } from './limits';
import { OUTBOX_UNSETTLED } from './outbox-parts';

/**
 * The day's counts the agent's caps are made of — ONE home (house rule #513),
 * read by the caps themselves and by the page that shows them.
 *
 * `/suhbatlar/ai` printed «today» by restating the reservation's predicate
 * (run.ts) and the ✅'s send budget (decide.ts) in SQL of its own; a fourth
 * outcome added to the reservation, or a status to the budget, would have
 * left the page counting a different day from the one the caps refuse on.
 */

export interface DayRunCounts {
  /** Inbound runs that reached a reservation — what `daily_draft_cap` counts. */
  runs: number;
  /**
   * The same, for one chat — `runsPerChatPerDay`. Zero when no chat was asked about. A tayyor matn's run (stage 1a P3:
   * no model, no token — the only inbound run with a null `model`) is not in it: the cap keeps one chatty customer from
   * spending the day's MODEL budget (money-11), and a customer photographing an invoice page by page while the media
   * line waits for a ✅ wrote a run per page — twelve, and his typed question was refused `chat_runs` for the day (fix
   * review D4). Those runs still count in `runs`, the day's drafts.
   */
  chat: number;
  /** input + output + cache-write tokens of every run — what `daily_token_cap` counts. */
  tokens: number;
  drafts: number;
  errors: number;
}

/**
 * The runs since `dayStart` (a Tashkent day's start, ISO). Takes the handle:
 * the reservation reads it inside its own transaction, under the cap lock,
 * and a pooled read there would wait for an eleventh connection (#714).
 */
export async function dayRunCounts(
  dayStart: string,
  chat: { managerUserId: string; peerId: bigint } | null,
  handle: Db | Tx = db,
): Promise<DayRunCounts> {
  const chatClause = chat
    ? sql`AND manager_user_id = ${chat.managerUserId} AND peer_id = ${String(chat.peerId)}::bigint`
    : sql`AND false`;
  const [row] = await handle.execute<{ runs: number; chat: number; tokens: string; drafts: number; errors: number }>(sql`
    SELECT
      count(*) FILTER (WHERE trigger = 'inbound' AND outcome NOT IN ('refused', 'capped', 'notice'))::int AS runs,
      count(*) FILTER (WHERE trigger = 'inbound' AND outcome NOT IN ('refused', 'capped', 'notice') AND model IS NOT NULL ${chatClause})::int AS chat,
      coalesce(sum(input_tokens + output_tokens + cache_write_tokens), 0)::bigint::text AS tokens,
      count(*) FILTER (WHERE outcome = 'draft')::int AS drafts,
      count(*) FILTER (WHERE outcome = 'error')::int AS errors
    FROM agent_runs WHERE created_at >= ${dayStart}::timestamptz`);
  return {
    runs: Number(row?.runs ?? 0),
    chat: Number(row?.chat ?? 0),
    tokens: Number(row?.tokens ?? 0),
    drafts: Number(row?.drafts ?? 0),
    errors: Number(row?.errors ?? 0),
  };
}

/** A daily cap a run meets at its reservation — the `capped` ledger row's reason (run `reserve`). */
export type DayCap = 'daily_draft_cap' | 'chat_runs' | 'daily_token_cap';

/**
 * Each cap in his words — ONE map for the cap's notice (drafts `notifyCapReached`) and the morning line that names
 * every cap the day tripped (stage 1a §4.5). The token cap is a guard against a runaway loop and never a money stop
 * (his 10 c, «nothing stops on dollars»; §4.6): it is not called a budget anywhere.
 */
export const CAP_WORDS: Record<DayCap, string> = {
  daily_draft_cap: 'bugungi qoralamalar soni',
  chat_runs: 'bitta mijoz uchun kunlik chegara',
  daily_token_cap: 'bugungi tokenlar chegarasi (xato halqasidan himoya, pul chegarasi emas)',
};

/** A stored cap reason in his words — a reason this build does not know says what it is, never a code. */
export function capWordOf(reason: string): string {
  return Object.hasOwn(CAP_WORDS, reason) ? CAP_WORDS[reason as DayCap] : 'bugungi AI chegarasi';
}

/**
 * Which cap a run reserved NOW would meet, in the reservation's own order, or
 * null. One home for the reservation (run `reserve`, under its lock) and for
 * a press that promises a card some future run will write (decide
 * `redraftNewest`): «yangi qoralama tayyorlanadi» over a chat already at its
 * cap was a promise the very next reservation refused (review).
 */
export function capReached(
  counts: Pick<DayRunCounts, 'runs' | 'chat' | 'tokens'>,
  config: { dailyDraftCap: number; dailyTokenCap: number },
): DayCap | null {
  if (!(counts.runs < config.dailyDraftCap)) return 'daily_draft_cap';
  if (!(counts.chat < AGENT_LIMITS.runsPerChatPerDay)) return 'chat_runs';
  if (!(counts.tokens < config.dailyTokenCap)) return 'daily_token_cap';
  return null;
}

/**
 * An approved reply that went, or is still going — the outbox statuses the
 * same-text count (policy-input `sendCounts`) and a line «already answered»
 * (decide `redraftNewest`) read; today's sends against the ceiling count the
 * same rows by the day each one LEAVES (`agentSendsSinceSql`). A reply he
 * cancelled, one that failed or expired, reached nobody (review: «javob allaqachon tasdiqlangan» over a cancelled
 * send told him not to answer a line nothing had answered).
 *
 * `parked` (stage 1b P1): a turn's later part, waiting for the one before it —
 * approved and on its way like its head, so a ✅ budgets the WHOLE turn (every
 * row is a message against the day's ceiling) and a cancelled turn's parked
 * rows, cancelled with it, count nothing.
 */
export const OUTBOX_GOING = ['agent', 'parked', 'sending', 'sent', 'unknown'] as const;

/**
 * Today's AI sends on an account against the day's ceiling (fit-8, his Q11 ⭐):
 * what a ✅ beyond the ceiling is refused by, and what the page prints.
 * `dayCap` is the EFFECTIVE day cap (`send-caps.ts`) — required, the number the
 * send step and the gate use too (spec §5.2).
 */
export async function sendsToday(
  managerUserId: string,
  startedAt: Date | null,
  now: Date,
  dayCap: number,
): Promise<{ used: number; ceiling: number }> {
  const dayStart = tashkentDayStart(tashkentDay(now)).toISOString();
  const [used] = await db.execute<{ n: number }>(sql`SELECT ${agentSendsSinceSql(sql`${managerUserId}`, dayStart)} AS n`);
  // His own average daily sends over the 30 days before the agent started (his Q11 ⭐).
  let ownAverage: number = dayCap;
  const ramp = await rampFor(managerUserId, startedAt);
  if (ramp.startedAt && ramp.perDay === null) {
    const [own] = await db.execute<{ n: number }>(sql`
      SELECT ${ownSendsBeforeStartSql(sql`${managerUserId}`, sql`${ramp.startedAt.toISOString()}::timestamptz`)} AS n`);
    ownAverage = Number(own?.n ?? 0) / OWN_SENDS_DAYS;
  }
  return {
    used: Number(used?.n ?? 0),
    ceiling: dailySendCeiling({ startedAt: ramp.startedAt, ownAverage, rampPerDay: ramp.perDay, now, dayCap }),
  };
}

/** The days of his own sending the ramp averages over (his Q11 ⭐: the 30 days before the agent started). */
export const OWN_SENDS_DAYS = 30;

/** The outbox statuses of a message that left the account — `unknown` too (S5: perhaps delivered, never re-sent). */
const OUTBOX_WENT = ['sent', 'unknown'] as const;

/**
 * The two counts `sendsToday` is made of, as scalar fragments — so a reader that must ask them inside ONE statement
 * on a transaction (the website's seat question, `seat-candidate.ts`, under the `lead_assign` lock and its 400 ms
 * budget) counts exactly what the ✅, the gate and the page count, never a copy of the predicate (#513). `manager`
 * and `startedAt` are SQL expressions in the caller's row: a bound value, or a column of its own.
 *
 * A message belongs to the day it LEAVES the account — the send step's own rule (outbox-store `chatFacts`): one that
 * went today counts whenever it was approved, and one still waiting counts now, because it may go at any moment. Except
 * a reply held for a morning that is not this day's (`release_at`): between 22:00 and midnight it was counted in both
 * days, and a ✅ refused «chegara tugadi» at 23:00 passed after midnight. Its parked parts go with its first message.
 * Counted by the day it was QUEUED, the replies the night held (approved in the evening, sent at 08:30) were in the
 * step's day and not in this one, so a ✅ could take in a two-message reply the step had room for only half of
 * (review SEND-1).
 */
export function agentSendsSinceSql(manager: SQL, dayStartIso: string): SQL<number> {
  return sql<number>`(SELECT count(*)::int FROM agent_outbox ao
     WHERE ao.manager_user_id = ${manager}
       AND ((ao.status IN (${sql.join(
         OUTBOX_UNSETTLED.map((s) => sql`${s}`),
         sql`, `,
       )}) AND NOT EXISTS (
           SELECT 1 FROM agent_outbox held
            WHERE held.draft_id = ao.draft_id AND held.status = 'agent'
              AND held.release_at >= ${dayStartIso}::timestamptz + interval '24 hours'))
         OR (ao.status IN (${sql.join(
           OUTBOX_WENT.map((s) => sql`${s}`),
           sql`, `,
         )})
           AND coalesce(ao.sent_at, ao.step_claimed_at) >= ${dayStartIso}::timestamptz)))`;
}

/** His own (human) sends from the account in the `OWN_SENDS_DAYS` before `startedAt` — the ramp's numerator. */
export function ownSendsBeforeStartSql(manager: SQL, startedAt: SQL): SQL<number> {
  return sql<number>`(SELECT count(*)::int FROM tg_messages m
     WHERE m.manager_user_id = ${manager} AND m.direction = 'out'
       AND m.sent_at >= ${startedAt} - make_interval(days => ${OWN_SENDS_DAYS}) AND m.sent_at < ${startedAt}
       AND NOT EXISTS (SELECT 1 FROM agent_outbox o WHERE o.manager_user_id = m.manager_user_id AND o.tg_message_id = m.tg_message_id))`;
}
