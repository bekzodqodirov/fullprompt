import { and, eq, inArray, not, sql, type SQL } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { agentActionUses, agentOutbox, calcOffers } from '../../platform/db/schema';
import { getSetting, readyTextSettings } from '../../platform/settings/service';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { accountFlooded, accountRestricted, agentBlocked, type AlarmAccount } from '../crm/account-alarm';
import { readGuard } from '../crm/account-guard';
import { loadOutboxFile, recordSent } from '../crm/outbox';
import { offerStandsSql, releasedOfferWhere } from '../calc/workspace';
import { fileRefOf, type FileRef } from './turn';
import { floodEnds } from '../crm/telegram-guard';
import { anchorMaxAgeMsFor, ownerStartedDraft } from './anchor-clock';
import { agentEngineReady, agentGuardReady, agentRunning, readAgentConfig } from './config';
import { rampFor } from './account-ramp';
import { AGENT_LIMITS, dailySendCeiling, partReleaseDelayMs, sendJitterMs } from './limits';
import {
  askedLineSql,
  cancelLaterParts,
  draftsOf,
  olderReplyWaitsSql,
  outboxPartColumns,
  partKindSql,
  partNoSql,
  releaseNextPart,
  type OutboxPartRow,
} from './outbox-parts';
import { readSendCaps } from './send-caps';
import { asksAnew, type AgentOutboxRow, type AgentStepStore, type OutgoingFile, type SendFacts, type StepOutcome, type WaitReason } from './send-step';
import { sendWindowFor } from './send-window';
import { offerStandsFor, onAgentOutboxSettled, onAgentReplySent } from './settle-hooks';
import { isNudge } from './worthy';

/**
 * The database half of the agent pump (spec §17.8): which row is due, every
 * fact `agentSendVerdict` decides from — all read at THIS tick, never carried
 * over from the approval — the one compare-and-set before the send, and what
 * each step's outcome writes.
 *
 * The listener holds the session and calls these; `send-step.ts` holds the
 * decisions. Nothing here talks to Telegram: what an outcome still needs from
 * the connection (mark the dialog unread, end a dead session) comes back in
 * the report for the listener to do.
 */

function toRow(r: OutboxPartRow): AgentOutboxRow {
  return {
    id: r.id,
    draftId: r.draftId,
    partNo: r.partNo,
    file: r.partKind === 'file' ? fileRefOf(r.blockRef) : null,
    managerUserId: r.managerUserId,
    peerId: r.peerId,
    clientId: r.clientId,
    leadId: r.leadId,
    body: r.body,
    randomId: r.randomId,
    replyToTgMessageId: r.replyToTgMessageId,
    answersTgMessageId: r.answersTgMessageId,
    status: r.status as AgentOutboxRow['status'],
    step: r.step as AgentOutboxRow['step'],
    nextStepAt: r.nextStepAt,
    typingCount: r.typingCount,
    readDone: r.readDone,
    queuedAt: r.queuedAt,
    releaseAt: r.releaseAt,
    lastStepAt: r.stepClaimedAt,
  };
}

/** One row by id, in the step machine's shape (the tests, and anything that re-reads a held row). */
export async function agentRowById(id: string): Promise<AgentOutboxRow | null> {
  const [row] = await db.select(outboxPartColumns).from(agentOutbox).where(eq(agentOutbox.id, id));
  return row ? toRow(row) : null;
}

/**
 * The one row this account may step now — or none.
 *
 * ONE reply in flight per account (ban-7): a row past its read (typing or
 * sending) is continued before anything else is touched, and while it waits
 * for its own clock no other row starts. Two replies typed at once from one
 * personal account is not something a person does, and every SetTyping is a
 * call of its own on Telegram's side. Otherwise the row whose clock came due
 * first. The steps are due by `next_step_at`, never by how often the pump is
 * knocked (regression-9).
 *
 * A turn's later part is released at `typing` (outbox-parts `releaseNextPart`),
 * so it is the row in flight: the turn's messages follow one another and no
 * other reply starts between them (stage 1b P1). A `parked` part is never due —
 * only the send of the part before it moves it.
 *
 * And within ONE chat the replies leave in the order they were approved (review
 * of the fixes, SEND-3): each waits for a place on a clock of its own, so the
 * answer to a question went before the reply that asked it — read by the customer
 * the wrong way round, and the older one refused at its turn, a newer message of
 * ours standing where a person's would. Only a reply held for a morning lets a
 * newer one past (outbox-parts `olderReplyWaitsSql`): at 23:00 the answer to his
 * next line does not wait for 08:30.
 */
export async function dueAgentRow(managerUserId: string, now: Date): Promise<AgentOutboxRow | null> {
  const [inFlight] = await db
    .select(outboxPartColumns)
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.managerUserId, managerUserId),
        eq(agentOutbox.status, 'agent'),
        inArray(agentOutbox.step, ['typing', 'send']),
      ),
    )
    .orderBy(agentOutbox.nextStepAt)
    .limit(1);
  if (inFlight) return inFlight.nextStepAt.getTime() <= now.getTime() ? toRow(inFlight) : null;
  const [due] = await db
    .select(outboxPartColumns)
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.managerUserId, managerUserId),
        eq(agentOutbox.status, 'agent'),
        sql`${agentOutbox.nextStepAt} <= ${now.toISOString()}::timestamptz`,
        not(olderReplyWaitsSql(now)),
      ),
    )
    .orderBy(agentOutbox.nextStepAt, agentOutbox.queuedAt)
    .limit(1);
  return due ? toRow(due) : null;
}

/** A raw timestamp as epoch milliseconds — `db.execute` hands timestamps back as TEXT (history.ts). */
const msOf = (column: SQL) => sql`(extract(epoch FROM ${column}) * 1000)::float8`;
const dateOf = (ms: number | null): Date | null => (ms === null ? null : new Date(ms));

/**
 * The `via` on the audit row of a PERSON's press on a card whose reply the
 * MACHINE had already approved (decide `afterMachinePress`, fix pass A, C3) —
 * his ❌'s and his 🙋's. A 🙋 there is a press on record even when no draft of
 * the chat became his `taken_over` (none was live): `human_pressed_ms` reads it
 * (fix pass C, FIX-SEND-1). So does a 🙋 on a QUESTION's card (stage 1b P2,
 * decide `takeCaseChat`): there the record is each closed case's own audit row
 * (`takenOver`, by the person), read only once the engine's tables stand.
 */
export const AFTER_AUTO = 'after_auto';

/**
 * A file this system KEPT from the message — the stored record's «it carries a
 * medium» for `asksAnew` (review S4), asked by the send's stored check and by
 * the ✅'s own re-check (`chatMoved`). Not `has_media`: that is true of a
 * sticker, and of a link's preview in rows stored before `carriesMedia`
 * (telegram-import) — neither of which the live head counts as media — and a
 * stored check wider than the head would cancel what the head lets through. A
 * photo whose bytes are still downloading reads as none for a moment; the live
 * head, read again before the read and before the send, sees it.
 */
export function keptFileSql(messageId: SQL): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM attachments k WHERE k.entity_type = 'tg_message' AND k.entity_id = ${messageId})`;
}

type ChatFactsRow = {
  anchor_sent_ms: number | null;
  anchor_deleted: boolean;
  /** The line the reply answers when its anchor moved past it (`DraftPolicyJson.asked`), if it is still stored. */
  question_id: string | null;
  anchor_edited: boolean;
  human_replied: boolean;
  /** The row's draft — its kind and its marks, for the anchor clock and the live head's forgiveness (K1, K2). */
  draft_kind: string | null;
  calc_answer_request: string | null;
  price_request: string | null;
  concession: string | null;
  /** `policy.system = 'closing'` (stage 1c P6), and whether the fact this very message quotes still stands as quoted. */
  closing: boolean | null;
  /** …and a sentence that is NEWS (`policy.line`: the complaint's, a hand-over's — outbox-parts `ownLineSql`). */
  news: boolean | null;
  fact_gone: boolean | null;
  /** The case the draft relays (stage 1b P2, `policy.caseRelay`), and whether its holding line went (the week). */
  case_relay: string | null;
  case_week: boolean | null;
  /** Our own agent sends in this chat newer than the anchor, as text ids (bigint in JSON is not a number). */
  own_sent: string[] | null;
  /** This turn's own parts already sent, and the chat's holding lines, newer than the anchor (stage 1b P1). */
  turn_sent: string[] | null;
  peer_has_written: boolean;
  last_inbound_ms: number | null;
  human_until_ms: number | null;
  human_pressed_ms: number | null;
  muted: boolean;
  excluded: boolean;
  chat_today: number;
  last_hour: number;
  today: number;
  last_chat_ms: number | null;
  last_account_ms: number | null;
};

/**
 * Everything the chat itself says about this row, in ONE statement: the
 * listener's pool of ten is shared by every account's pump, so a step costs a
 * handful of round trips rather than a dozen parallel ones.
 *
 *   anchor        — the stored row the reply answers, its delete flag, and
 *                   whether it was edited after the draft read it (regression-10);
 *   human_replied — an OUT row after the anchor that is not an AI send: his
 *                   phone, a colleague on his account, or the CRM — or a
 *                   CRM reply still queued or being sent, typed after the
 *                   anchor (stage 1a, J11);
 *   peer_has_written — G7 per PEER (ban-8): an inbound from THIS Telegram
 *                   person on this account, never `clientHasWritten`, whose
 *                   «any peer of the client» is null for a lead and too wide
 *                   for a client;
 *   newest        — the chat's newest stored row's owner (leak-4);
 *   last_inbound  — when the customer last wrote, for the night rule (S3);
 *   human_until   — his 🙋 on this chat (K2), whatever row it was pressed on;
 *   human_pressed — when he pressed it: the newest draft of the chat a
 *                   PERSON decided 'taken_over' (`decideDraft` stamps
 *                   `decided_by`/`decided_at`; the machine's «he answered
 *                   himself» — `chatMoved`, the human-reply job — writes
 *                   neither), or the newest 🙋 he pressed on a card whose
 *                   reply the MACHINE had approved (its audit row, `via`
 *                   AFTER_AUTO, on a draft of the chat's own outbox — fix
 *                   pass C: with no live draft to retire, nothing else dates
 *                   that press, and a ✅ of his after it was refused as if
 *                   he had answered himself), so a reply he approves AFTER
 *                   the press is not withdrawn by it (K2's follow-up);
 *   turn_sent     — what the live head forgives on EVERY draft (stage 1b P1):
 *                   this turn's own earlier parts — part 2 sees part 1 as an
 *                   out line newer than the anchor, and part 1 is not a person
 *                   answering — and the chat's holding lines («so'rab
 *                   beraman», a system part of whichever turn carried it).
 *                   Nothing else: another turn's prose is still a reply the
 *                   customer has had, and the rule for it is K1's own_sent;
 *   caps          — the Tashkent day and the last hour. The AI's rows are
 *                   every one handed to Telegram: 'sent', and 'unknown'
 *                   (S5: perhaps delivered, and a fuse that cannot see it
 *                   lets the next reply go as if it were not), each on the
 *                   moment it left (`sent_at`, else the claim before the
 *                   send). The account's own CRM replies (tg_outbox 'sent',
 *                   on `sent_at`) count in the ACCOUNT's hour and its gap
 *                   (final review K5): one personal account is one voice to
 *                   Telegram, so the machine never speaks a second after a
 *                   colleague, nor adds a twentieth message to an hour the
 *                   people already filled. NOT in the day: the day's cap is
 *                   his Q11 — the AI's own sends against his own average —
 *                   and it is the number the ✅ door and the page read
 *                   (`today.ts` sendsToday, agent rows only); counting the
 *                   people here as well would let the door accept a reply
 *                   this step then holds until the day turns, where the
 *                   approval's age or the night takes it. Not in the CHAT's two either:
 *                   those are the machine's own voice in one conversation,
 *                   and a person's reply there after the anchor already
 *                   cancels the row (`human_replied`). The human queue
 *                   counts only its own rows, as it always has (`limits.ts`).
 *                   Since parts (stage 1b P1) the hour, the day and the
 *                   account's gap count every MESSAGE — each part is one
 *                   more to Telegram — while the chat's two count TURNS and
 *                   leave this row's own turn out: the chat's day cap is
 *                   `perChatPerDay` replies, and the chat's gap is between
 *                   replies, never between the parts of one. The counts are
 *                   asked by a turn's first part alone, for one place: a turn
 *                   that began finishes (send-step `agentSendVerdict`).
 */
async function chatFacts(row: AgentOutboxRow, now: Date): Promise<ChatFactsRow> {
  const m = sql`${row.managerUserId}::uuid`;
  const p = sql`${row.peerId.toString()}::bigint`;
  const anchor = sql`${row.answersTgMessageId.toString()}::bigint`;
  const dayStart = sql`${tashkentDayStart(tashkentDay(now)).toISOString()}::timestamptz`;
  const hourAgo = sql`${new Date(now.getTime() - 3_600_000).toISOString()}::timestamptz`;
  // A 🙋 on a question's card (stage 1b P2) is on record as the closed case's audit row — asked only once 0159's
  // tables stand (a statement on a missing table would fail the whole tick's read).
  const caseTakes = (await agentEngineReady())
    ? sql`
          UNION ALL
          SELECT al.created_at FROM agent_cases cs
            JOIN audit_log al ON al.entity_type = 'agent_case' AND al.entity_id = cs.id
           WHERE cs.manager_user_id = ${m} AND cs.peer_id = ${p}
             AND al.actor_id IS NOT NULL AND al.after->>'takenOver' = 'true'`
    : sql``;
  const rows = await db.execute<ChatFactsRow>(sql`
    SELECT
      ${msOf(sql`a.sent_at`)} AS anchor_sent_ms,
      -- A reply whose anchor moved over lines that asked nothing (waiting-reply moveWaitingReply) still answers the line
      -- before them: THAT question withdrawn or changed ends it, and a «Xo'p, kutaman» taken back ends nothing.
      CASE WHEN aq.id IS NULL THEN f.deleted_at IS NOT NULL ELSE aqf.deleted_at IS NOT NULL END AS anchor_deleted,
      (greatest(a.edited_at, aq.edited_at) IS NOT NULL
        AND (d.anchor_edited_at IS NULL OR greatest(a.edited_at, aq.edited_at) > d.anchor_edited_at)) AS anchor_edited,
      aq.tg_message_id::text AS question_id,
      (EXISTS (
        SELECT 1 FROM tg_messages o
         WHERE o.manager_user_id = ${m} AND o.peer_id = ${p}
           AND o.direction = 'out' AND o.tg_message_id > ${anchor}
           AND NOT EXISTS (
             SELECT 1 FROM agent_outbox x
              WHERE x.manager_user_id = o.manager_user_id AND x.peer_id = o.peer_id
                AND x.tg_message_id = o.tg_message_id)
      ) OR EXISTS (
        -- A person's CRM reply still on its way (stage 1a, J11): queued or being sent, typed after the line this row
        -- answers. A talk reply goes at once now, so his own answer written while the model ran is not yet a stored
        -- message — and without this the customer would get both.
        SELECT 1 FROM tg_outbox q
         WHERE q.manager_user_id = ${m} AND q.peer_id = ${p}
           AND q.status IN ('queued', 'sending') AND q.queued_at > a.sent_at
      )) AS human_replied,
      d.kind AS draft_kind,
      CASE WHEN jsonb_typeof(d.policy -> 'calcAnswer' -> 'requestId') = 'string'
           THEN d.policy -> 'calcAnswer' ->> 'requestId' END AS calc_answer_request,
      CASE WHEN jsonb_typeof(d.policy -> 'priceRequestId') = 'string' THEN d.policy ->> 'priceRequestId' END AS price_request,
      CASE WHEN jsonb_typeof(d.policy -> 'concession' -> 'id') = 'string' THEN d.policy -> 'concession' ->> 'id' END AS concession,
      coalesce(d.policy ->> 'system' = 'closing', false) AS closing,
      coalesce(d.policy ->> 'line' IN ('complaint', 'handover'), false) AS news,
      -- block_ref is SQL-only (0159): read through the row's own json, so one migration behind it is simply absent.
      -- Only a part that QUOTES a fact can lose one: a read-back (2a), an offer's PDF (stage 4) and the code's own question
      -- (stage 5) carry other references.
      coalesce((
        SELECT NOT EXISTS (
          SELECT 1 FROM kb_facts k
           WHERE k.id::text = to_jsonb(me) -> 'block_ref' ->> 'factId'
             AND k.retired_at IS NULL AND (k.approved_at IS NOT NULL OR k.source IN ('seed', 'site'))
             AND md5(k.answer) = to_jsonb(me) -> 'block_ref' ->> 'md5')
          FROM agent_outbox me
         WHERE me.id = ${row.id}::uuid AND jsonb_typeof(to_jsonb(me) -> 'block_ref' -> 'factId') = 'string'), false) AS fact_gone,
      CASE WHEN jsonb_typeof(d.policy -> 'caseRelay' -> 'caseId') = 'string'
           THEN d.policy -> 'caseRelay' ->> 'caseId' END AS case_relay,
      coalesce((d.policy -> 'caseRelay' -> 'week') = 'true'::jsonb, false) AS case_week,
      -- The very set human_replied forgives, newer than the anchor (SPEC-P2-v2 K1): the live head skips these for an
      -- owner-started draft only (sendFactsFor), whose anchor is the customer's newest inbound line; on every other
      -- draft they end the reply as what they are, a newer reply of the AI's (agent_replied). EVERY own send, his
      -- ✏️ words included (fix pass 3): his 💵 and the hand-back question — the very replies K1 exists for — answer the
      -- customer's line past his own ✏️ «yubordim», the machine's reply to a VED answer goes past an ordinary ✏️
      -- tweak as it went before, and the relay of his answer to an AI question (stage 1b P2) goes past the asking
      -- turn's prose — its anchor is the line that turn answered, and that prose came after it. A «yubordim» in his ✏️ words that promised the price himself is refused where the
      -- price is made, not here: the chain is owner_words at every door that prices it (calc-price priceChain) —
      -- no VED-answer job is queued for it, and a stored machine price on it fails the send step's re-price.
      ARRAY(
        SELECT x.tg_message_id::text FROM agent_outbox x
         WHERE x.manager_user_id = ${m} AND x.peer_id = ${p}
           AND x.tg_message_id IS NOT NULL AND x.tg_message_id > ${anchor}
      ) AS own_sent,
      ARRAY(
        SELECT x.tg_message_id::text FROM agent_outbox x
         WHERE x.manager_user_id = ${m} AND x.peer_id = ${p}
           AND x.tg_message_id IS NOT NULL AND x.tg_message_id > ${anchor}
           AND (x.draft_id = ${row.draftId}::uuid OR ${partKindSql(sql.raw('x'))} = 'holding')
      ) AS turn_sent,
      EXISTS (
        SELECT 1 FROM tg_messages i
         WHERE i.manager_user_id = ${m} AND i.peer_id = ${p} AND i.direction = 'in'
      ) AS peer_has_written,
      ${msOf(sql`(
        SELECT max(li.sent_at) FROM tg_messages li
         WHERE li.manager_user_id = ${m} AND li.peer_id = ${p} AND li.direction = 'in')`)} AS last_inbound_ms,
      ${msOf(sql`(
        SELECT h.human_until FROM agent_conversations h
         WHERE h.manager_user_id = ${m} AND h.peer_id = ${p})`)} AS human_until_ms,
      ${msOf(sql`(
        SELECT max(pr.at) FROM (
          SELECT tk.decided_at AS at FROM agent_drafts tk
           WHERE tk.manager_user_id = ${m} AND tk.peer_id = ${p}
             AND tk.status = 'taken_over' AND tk.decided_by IS NOT NULL
          UNION ALL
          SELECT al.created_at FROM agent_outbox ox
            JOIN audit_log al ON al.entity_type = 'agent_draft' AND al.entity_id = ox.draft_id
           WHERE ox.manager_user_id = ${m} AND ox.peer_id = ${p}
             AND al.actor_id IS NOT NULL
             AND al.after->>'via' = ${AFTER_AUTO} AND al.after->>'takenOver' = 'true'${caseTakes}
        ) pr)`)} AS human_pressed_ms,
      EXISTS (
        SELECT 1 FROM agent_conversations c
         WHERE c.manager_user_id = ${m} AND c.peer_id = ${p} AND c.muted_at IS NOT NULL
      ) AS muted,
      EXISTS (
        SELECT 1 FROM tg_chat_rules r
         WHERE r.manager_user_id = ${m} AND r.peer_id = ${p} AND r.decision = 'exclude'
      ) AS excluded,
      caps.chat_today, caps.last_hour, caps.today,
      ${msOf(sql`caps.last_chat`)} AS last_chat_ms,
      ${msOf(sql`caps.last_account`)} AS last_account_ms
    FROM (SELECT 1) one
    LEFT JOIN tg_messages a
      ON a.manager_user_id = ${m} AND a.peer_id = ${p} AND a.tg_message_id = ${anchor}
    LEFT JOIN tg_message_flags f ON f.message_id = a.id
    LEFT JOIN agent_drafts d ON d.id = ${row.draftId}::uuid
    LEFT JOIN tg_messages aq
      ON aq.manager_user_id = ${m} AND aq.peer_id = ${p}
     AND aq.tg_message_id = ${askedLineSql(sql.raw('d'))}
    LEFT JOIN tg_message_flags aqf ON aqf.message_id = aq.id
    CROSS JOIN LATERAL (
      -- The chat's two count TURNS and leave this row's own turn out; the hour, the day and the account's gap
      -- count every message (stage 1b P1).
      SELECT count(DISTINCT s.draft) FILTER (
               WHERE s.peer_id = ${p} AND s.at >= ${dayStart} AND s.draft IS DISTINCT FROM ${row.draftId}::uuid
             )::int AS chat_today,
             count(*) FILTER (WHERE s.at >= ${hourAgo})::int AS last_hour,
             count(*) FILTER (WHERE s.ai AND s.at >= ${dayStart})::int AS today,
             max(s.at) FILTER (WHERE s.peer_id = ${p} AND s.draft IS DISTINCT FROM ${row.draftId}::uuid) AS last_chat,
             max(s.at) AS last_account
        FROM (
          SELECT x.peer_id, coalesce(x.sent_at, x.step_claimed_at) AS at, true AS ai, x.draft_id AS draft
            FROM agent_outbox x
           WHERE x.manager_user_id = ${m} AND x.status IN ('sent', 'unknown')
          UNION ALL
          -- A person's CRM reply: the account's hour and gap only — no chat (a NULL peer matches none), no day.
          SELECT NULL::bigint, t.sent_at, false, NULL::uuid FROM tg_outbox t
           WHERE t.manager_user_id = ${m} AND t.status = 'sent' AND t.sent_at IS NOT NULL
        ) s
       WHERE s.at >= least(${dayStart}, ${hourAgo})
    ) caps`);
  return rows[0]!;
}

/**
 * Does the customer's newer line want its OWN answer? «??», «alo» and a
 * closing token do not, a new question does, and so does a photo, a voice
 * note or a file (`asksAnew`, the rule the live head asks — S4) — and a line
 * the customer deleted asks nothing.
 */
async function newerSubstantiveInbound(row: AgentOutboxRow): Promise<boolean> {
  const rows = await db.execute<{ body: string | null; kept: boolean }>(sql`
    SELECT i.body, ${keptFileSql(sql`i.id`)} AS kept FROM tg_messages i
      LEFT JOIN tg_message_flags f ON f.message_id = i.id
     WHERE i.manager_user_id = ${row.managerUserId}::uuid
       AND i.peer_id = ${row.peerId.toString()}::bigint
       AND i.direction = 'in'
       AND i.tg_message_id > ${row.answersTgMessageId.toString()}::bigint
       AND f.deleted_at IS NULL
     ORDER BY i.tg_message_id
     LIMIT 50`);
  return rows.some((r) => asksAnew({ text: r.body ?? '', media: r.kept === true }, isNudge));
}

/**
 * His own average daily sends from this account over the 30 days before the
 * agent was first switched on (his Q11 ⭐ — the ramp is computed, not typed,
 * ban-11). The window never moves once `started_at` is set, so the answer is
 * kept per (account, start) for the life of the process.
 */
const ownAverageMemo = new Map<string, number>();

async function ownAverage(managerUserId: string, startedAt: Date): Promise<number> {
  const key = `${managerUserId}|${startedAt.toISOString()}`;
  const known = ownAverageMemo.get(key);
  if (known !== undefined) return known;
  const from = new Date(startedAt.getTime() - 30 * 86_400_000).toISOString();
  const rows = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM tg_messages m
     WHERE m.manager_user_id = ${managerUserId}::uuid
       AND m.direction = 'out'
       AND m.sent_at >= ${from}::timestamptz
       AND m.sent_at < ${startedAt.toISOString()}::timestamptz
       AND NOT EXISTS (
         SELECT 1 FROM agent_outbox x
          WHERE x.manager_user_id = m.manager_user_id AND x.peer_id = m.peer_id
            AND x.tg_message_id = m.tg_message_id)`);
  const average = Number(rows[0]?.n ?? 0) / 30;
  ownAverageMemo.set(key, average);
  return average;
}

/** Tests: a fresh process, as far as the ramp's memo knows. */
export function __forgetOwnAverage(): void {
  ownAverageMemo.clear();
}

export interface StoreContext {
  accountId: string;
  /** This process finished its start-up catch-up (ban-3). */
  caughtUp: () => boolean;
  /** The human pump's in-memory flood clock — a fast path beside the guard row's. */
  memoryFloodUntil?: () => Date | null;
  random?: () => number;
}

function later(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

/**
 * «Narxlarni to‘xtatish» reaches what the machine has already queued (3b §4.6): only a price IT released. The ledger is
 * written inside the approval, so it stands before the first tick; a draft a person pressed has no machine row there.
 */
async function moneyStoppedFor(draftId: string | null): Promise<boolean> {
  if (draftId === null || !(await readyTextSettings()).stopMoney || !(await agentGuardReady())) return false;
  const { MONEY_RIGHTS } = await import('./rights');
  const [use] = await db
    .select({ id: agentActionUses.id })
    .from(agentActionUses)
    .where(and(eq(agentActionUses.draftId, draftId), eq(agentActionUses.releasedBy, 'machine'), inArray(agentActionUses.action, [...MONEY_RIGHTS])))
    .limit(1);
  return use !== undefined;
}

/** Every fact the verdict decides from, read now. Exported for the integration tests. */
export async function sendFactsFor(row: AgentOutboxRow, now: Date, ctx: StoreContext): Promise<SendFacts> {
  const config = await readAgentConfig();
  const guard = await readGuard(ctx.accountId);
  const sendingEnabled = (await getSetting('tg_sending_enabled')) === true;
  const chat = await chatFacts(row, now);
  const substantive = await newerSubstantiveInbound(row);
  const offerStands = await offerStandsFor(row.draftId, now);
  const ramp = await rampFor(row.managerUserId, config?.startedAt ?? null);
  const average = ramp.startedAt && ramp.perDay === null ? await ownAverage(row.managerUserId, ramp.startedAt) : 0;
  // His caps, read at THIS tick like every other fact (spec §5.2) — the listener's copy of the number the ✅ uses.
  const caps = await readSendCaps();

  // ONE «same person» rule (`bindMoved` over today's `chatIdentity`) — the
  // ✅ asks it and every tray door's withdrawal asks it; the stored newest
  // row alone would cancel a reply written for the NEW customer after a
  // rebind, until that customer wrote again (final review, identity package).
  const { bindMoved, chatIdentity } = await import('./context');
  const identityChanged = bindMoved(
    { clientId: row.clientId, leadId: row.leadId },
    await chatIdentity(row.managerUserId, row.peerId),
  );
  // The press's own question (`sendWindowFor`), asked again at every step.
  const sendWindow = await sendWindowFor(row);

  // The draft's marks as the one clock and the one «who started it» rule read them (anchor-clock.ts, K1/K2). The
  // stored keys are rebuilt into the shape those functions take, so the SQL above names a mark and never decides.
  const clocked = {
    kind: chat.draft_kind,
    policy: {
      ...(chat.calc_answer_request !== null ? { calcAnswer: { requestId: chat.calc_answer_request } } : {}),
      ...(chat.price_request !== null ? { priceRequestId: chat.price_request } : {}),
      ...(chat.concession !== null ? { concession: { id: chat.concession } } : {}),
      ...(chat.case_relay !== null ? { caseRelay: { caseId: chat.case_relay, week: chat.case_week === true } } : {}),
    },
  };
  // K1's set for an owner-started draft, and on every draft this turn's own earlier parts and the chat's holding
  // lines (stage 1b P1) — the live head's whole forgiveness, nothing else.
  // …and «raqamingizni menejerimizga berdim» goes beside whatever the same run answered: no reply of ours says it instead
  // (review of 3a: the run's own «Xo‘p» ended the sentence, and nothing wrote it again until his next line).
  const closing = chat.closing === true;
  const forgivenOut: ReadonlySet<bigint> = new Set([
    ...(ownerStartedDraft(clocked) || closing || chat.news === true ? (chat.own_sent ?? []) : []),
    ...(chat.turn_sent ?? []),
  ].map((id) => BigInt(id)));
  // The same sends on EVERY draft, forgiven or not: whose line the head is looking at (`agent_replied`, never «o'zingiz
  // javob berdingiz» — the third check, 7).
  const ownSent: ReadonlySet<bigint> = new Set((chat.own_sent ?? []).map((id) => BigInt(id)));

  return {
    now,
    agentOn: agentRunning(config),
    ownerUserId: config?.ownerUserId ?? null,
    sendingEnabled,
    accountPaused: guard.pausedAt !== null,
    floodUntil: later(guard.floodUntil, ctx.memoryFloodUntil?.() ?? null),
    caughtUp: ctx.caughtUp(),
    anchorSentAt: dateOf(chat.anchor_sent_ms),
    anchorMaxAgeMs: anchorMaxAgeMsFor(clocked),
    forgivenOut,
    ownSent,
    question: chat.question_id === null ? null : BigInt(chat.question_id),
    anchorDeleted: chat.anchor_deleted,
    anchorEditedSinceDraft: chat.anchor_edited,
    humanReplied: chat.human_replied,
    humanUntil: dateOf(chat.human_until_ms),
    humanPressedAt: dateOf(chat.human_pressed_ms),
    newerSubstantiveInbound: substantive,
    peerHasWritten: chat.peer_has_written,
    lastInboundAt: dateOf(chat.last_inbound_ms),
    sendWindow,
    conversationMuted: chat.muted,
    ruleExcluded: chat.excluded,
    identityChanged,
    factGone: chat.fact_gone === true,
    moneyStopped: await moneyStoppedFor(row.draftId),
    closing,
    offerStands,
    sentToChatToday: Number(chat.chat_today),
    sentLastHour: Number(chat.last_hour),
    sentToday: Number(chat.today),
    dailyCeiling: dailySendCeiling({
      startedAt: ramp.startedAt,
      ownAverage: average,
      rampPerDay: ramp.perDay,
      now,
      dayCap: caps.dayCap,
    }),
    dayCap: caps.dayCap,
    hourCap: caps.hourCap,
    lastChatSendAt: dateOf(chat.last_chat_ms),
    lastAccountSendAt: dateOf(chat.last_account_ms),
    accountGapMs: sendJitterMs(ctx.random),
  };
}

/**
 * 'agent' → 'sending', for this row only — the CAS the send step takes
 * BEFORE the invoke (build-3). False when somebody moved it first: «off»
 * cancelled it, the owner withdrew it, a forced off swept it.
 */
export async function claimAgentSend(rowId: string): Promise<boolean> {
  const rows = await db
    .update(agentOutbox)
    .set({ status: 'sending', stepClaimedAt: new Date() })
    .where(and(eq(agentOutbox.id, rowId), eq(agentOutbox.status, 'agent')))
    .returning({ id: agentOutbox.id });
  return rows.length > 0;
}

/**
 * The PDF of a `file` row, asked again at the moment it goes (stage 4, P3): the offer it prints must still be the one
 * the card stands on — a price the VED recalculated since is not handed out on paper.
 */
async function offerFileFor(ref: FileRef): Promise<OutgoingFile | 'offer_gone' | 'file_missing'> {
  const [offer] = await db
    .select({ id: calcOffers.id })
    .from(calcOffers)
    .where(and(eq(calcOffers.id, ref.offerId), releasedOfferWhere(), offerStandsSql()));
  if (!offer) return 'offer_gone';
  return (await loadOutboxFile(ref.attachmentId)) ?? 'file_missing';
}

export function agentStepStore(ctx: StoreContext): AgentStepStore {
  return {
    facts: (row, now) => sendFactsFor(row, now, ctx),
    claimSend: claimAgentSend,
    fileFor: offerFileFor,
  };
}

/** What the listener still has to do with the connection after an outcome is written. */
export interface OutcomeReport {
  /** The row reached a final state (its card was asked to say so). */
  final: boolean;
  /** The customer's question was read on his phone and nothing went (regression-12). */
  markUnread: boolean;
  /** Telegram ended the session — the listener's own session-dead path. */
  sessionDead: string | null;
}

/** AI replies that met a customer who had blocked the account, inside the window (map P13). */
export async function blocksSince(managerUserId: string, since: Date): Promise<number> {
  const rows = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM agent_outbox
     WHERE manager_user_id = ${managerUserId}::uuid
       AND status = 'failed'
       AND last_error LIKE 'USER_IS_BLOCKED%'
       AND coalesce(step_claimed_at, queued_at) >= ${since.toISOString()}::timestamptz`);
  return Number(rows[0]?.n ?? 0);
}

/**
 * A recipient's final answer mutes this conversation for the agent: they
 * blocked us, their privacy forbids it, the account is gone. The FIRST mute
 * and its reason stand — a person's own 🔇 is not rewritten by a machine's.
 */
async function muteConversation(row: AgentOutboxRow, reason: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO agent_conversations (manager_user_id, peer_id, muted_at, mute_reason, updated_at)
    VALUES (${row.managerUserId}::uuid, ${row.peerId.toString()}::bigint, now(), ${reason.slice(0, 200)}, now())
    ON CONFLICT (manager_user_id, peer_id) DO UPDATE
      SET muted_at = coalesce(agent_conversations.muted_at, EXCLUDED.muted_at),
          mute_reason = coalesce(agent_conversations.mute_reason, EXCLUDED.mute_reason),
          updated_at = now()`);
}

async function settled(row: AgentOutboxRow): Promise<void> {
  // Best-effort: the card is a view of the row, and the row is already right.
  await onAgentOutboxSettled(row.id).catch(() => undefined);
}

const LIVE = ['agent', 'sending'] as const;

/**
 * The waits that end at a named hour, which the card prints as «HH:MM da ketadi» — the approval's age counts from there.
 * Writing `release_at` with the step IS the promise (outbox-parts `promisedHour`): every other wait names no hour.
 */
const HELD_TO_A_PROMISED_HOUR: ReadonlySet<WaitReason> = new Set(['night', 'agent_window', 'chat_day_cap', 'day_cap']);

/** A wait the card has other words for — card-io's `waitingWords` prints «yuborilmoqda…» for a minute or less ahead. */
const heldPastCard = (until: Date, now: Date) => until.getTime() > now.getTime() + 60_000;

/**
 * Write one step's outcome.
 *
 * Re-runnable by design: a database that drops out halfway leaves the
 * listener holding this outcome and calling again (the `unsettled` idiom,
 * `isDbUnreachable` only) — so every write names the states it may move
 * from, and a write that already landed matches nothing the second time.
 */
export async function applyAgentOutcome(
  row: AgentOutboxRow,
  outcome: StepOutcome,
  account: AlarmAccount,
  now: Date = new Date(),
): Promise<OutcomeReport> {
  const quiet: OutcomeReport = { final: false, markUnread: false, sessionDead: null };
  switch (outcome.kind) {
    case 'advance': {
      // `step_claimed_at` is when the row last took a step (the send's claim stamps it too): the night
      // asks it whether a reply past its read is still in the middle of its choreography (S3's follow-up).
      await db
        .update(agentOutbox)
        .set({
          step: outcome.step,
          nextStepAt: outcome.nextStepAt,
          stepClaimedAt: now,
          ...(outcome.readDone !== undefined ? { readDone: outcome.readDone } : {}),
          ...(outcome.typingCount !== undefined ? { typingCount: outcome.typingCount } : {}),
        })
        .where(and(eq(agentOutbox.id, row.id), eq(agentOutbox.status, 'agent')));
      return quiet;
    }
    case 'wait': {
      if (!HELD_TO_A_PROMISED_HOUR.has(outcome.reason)) {
        // The hour's hold is asked again every five minutes and promises no time, so the approval's own clock is NOT
        // moved. But the choreography starts afresh when it ends, as after a night: a row left at 'typing' or 'send'
        // would be the one in flight that no other approved reply may start behind (`dueAgentRow`) — every other chat
        // silent for as long as the hour is full (review SEND-1).
        const moved = await db
          .update(agentOutbox)
          .set({ nextStepAt: outcome.nextStepAt, ...(outcome.reason === 'hour_cap' ? { step: 'verify' as const, typingCount: 0 } : {}) })
          .where(and(eq(agentOutbox.id, row.id), eq(agentOutbox.status, 'agent')))
          .returning({ id: agentOutbox.id });
        // A flood wait can hold it for hours: the card says it waits its turn
        // instead of «yuborilmoqda…» meanwhile — and no hour, which nobody could
        // keep. A seconds-long hold (the send slot's retry) touches no card.
        if (moved.length > 0 && heldPastCard(outcome.nextStepAt, now)) await settled(row);
        return quiet;
      }
      // A night hold — and an agent lead's window hold, a chat's thirteenth reply of the day, a day whose places are
      // spent, the same shape — moves the approval's own clock with it (S2, S3; review of the fixes, SEND-8: the card
      // said «08:30 da ketadi» and at 08:30 the reply was refused as too old): the reply waits for the morning it is
      // now promised for, and its six hours count from there. And the morning starts the choreography
      // afresh — verify, read, type, send — because hours have passed since any of it, and a row left at
      // 'typing' or 'send' would be the one in flight that no other approved reply may start behind
      // (`dueAgentRow`) for the whole night, the customer who wrote ten minutes ago included.
      const held = await db
        .update(agentOutbox)
        .set({ nextStepAt: outcome.nextStepAt, releaseAt: outcome.nextStepAt, step: 'verify', typingCount: 0 })
        .where(and(eq(agentOutbox.id, row.id), eq(agentOutbox.status, 'agent')))
        .returning({ id: agentOutbox.id });
      // The card said «yuborilmoqda…»; it says «08:30 da ketadi» now.
      if (held.length > 0) await settled(row);
      return quiet;
    }
    case 'cancel': {
      // The turn ends with the part (stage 1b P1): what is parked behind it is cancelled in the same write — but
      // only when THIS write moved the row. A lost claim moved nothing: a door that stopped the turn cancelled its
      // parts itself, and a part another process is sending must keep the ones behind it.
      await db.transaction(async (tx) => {
        const moved = await tx
          .update(agentOutbox)
          .set({ status: 'cancelled', lastError: outcome.reason })
          .where(and(eq(agentOutbox.id, row.id), eq(agentOutbox.status, 'agent')))
          .returning({ id: agentOutbox.id });
        if (moved.length > 0) await cancelLaterParts(tx, row.draftId);
      });
      await settled(row);
      return { final: true, markUnread: outcome.markUnread, sessionDead: null };
    }
    case 'sent': {
      // The part went, and the next one is released in the SAME write (stage 1b P1): read already, at «typing»,
      // a second or two from now. A replay matches nothing twice — the row is `sent`, the next one no longer
      // `parked` — and a door that stopped the turn meanwhile left nothing parked to release.
      await db.transaction(async (tx) => {
        await tx
          .update(agentOutbox)
          .set({ status: 'sent', sentAt: now, tgMessageId: outcome.tgMessageId, lastError: null })
          .where(and(eq(agentOutbox.id, row.id), inArray(agentOutbox.status, [...LIVE])));
        await releaseNextPart(tx, row.id, now, partReleaseDelayMs());
      });
      // The thread's copy — Telegram does not echo a message sent on this
      // connection (round 53), so this row is the only record the CRM will
      // have. A RANDOM_ID_DUPLICATE gives no id: the message went, its echo
      // cannot be written (stated; the card says it was sent).
      if (outcome.tgMessageId !== null) {
        await recordSent({
          clientId: row.clientId,
          leadId: row.leadId,
          managerUserId: row.managerUserId,
          peerId: row.peerId,
          tgMessageId: outcome.tgMessageId,
          body: row.body,
          attachmentId: row.file?.attachmentId ?? null,
          replyToTgMessageId: row.replyToTgMessageId,
          sentAt: now,
        });
      }
      // What the reply settles on the card — the machine's VED price as the card's offer, the lead's stage
      // (SPEC-P2-v2 §2.4, §3.2) — queued HERE and nowhere else: only this branch means the customer has it. After
      // the thread's copy, so a replay of this outcome re-queues the same job id (one job). Never throws.
      await onAgentReplySent(row.id);
      await settled(row);
      return { final: true, markUnread: false, sessionDead: null };
    }
    case 'unknown': {
      // Handed to Telegram, answer lost: NEVER re-sent (ban-5). The card
      // asks him to look at the chat; a second message is the one outcome
      // worse than none. The turn ends here (stage 1b P1): a later part over
      // a message nobody knows arrived could follow nothing.
      await db.transaction(async (tx) => {
        const moved = await tx
          .update(agentOutbox)
          .set({ status: 'unknown', lastError: outcome.reason.slice(0, 500) })
          .where(and(eq(agentOutbox.id, row.id), inArray(agentOutbox.status, [...LIVE])))
          .returning({ id: agentOutbox.id });
        if (moved.length > 0) await cancelLaterParts(tx, row.draftId);
      });
      await settled(row);
      return { final: true, markUnread: false, sessionDead: null };
    }
    case 'flooded': {
      // The row goes back to waiting FIRST, so a forced «off» below finds it
      // as an approved reply and cancels it with the rest.
      const until = floodEnds(outcome.seconds, now);
      const back = await db
        .update(agentOutbox)
        .set({ status: 'agent', nextStepAt: until })
        .where(and(eq(agentOutbox.id, row.id), inArray(agentOutbox.status, [...LIVE])))
        .returning({ id: agentOutbox.id });
      await accountFlooded(account, { method: outcome.method, seconds: outcome.seconds, source: 'raise' }, now);
      if (back.length > 0 && heldPastCard(until, now)) await settled(row);
      return quiet;
    }
    case 'failed': {
      await db.transaction(async (tx) => {
        const moved = await tx
          .update(agentOutbox)
          .set({ status: 'failed', lastError: outcome.reason.slice(0, 500) })
          .where(and(eq(agentOutbox.id, row.id), inArray(agentOutbox.status, [...LIVE])))
          .returning({ id: agentOutbox.id });
        if (moved.length > 0) await cancelLaterParts(tx, row.draftId);
      });
      const error = outcome.error;
      let sessionDead: string | null = null;
      switch (error.kind) {
        case 'restricted':
          await accountRestricted(account, { pause: error.pause, code: error.code });
          break;
        case 'session':
          sessionDead = error.code;
          break;
        case 'recipient_final':
          await muteConversation(row, error.code);
          if (error.code === 'USER_IS_BLOCKED') {
            const since = new Date(now.getTime() - AGENT_LIMITS.blockWindowDays * 86_400_000);
            if ((await blocksSince(row.managerUserId, since)) >= 2) await agentBlocked(account);
            // A customer the machine answered by itself this week blocked us: «o'zi yuborish» stands down
            // (§18.3 step-down). Loaded on demand — the pump runs in the listener — and never throws.
            const { autoStepDownOnBlock } = await import('./auto-send');
            await autoStepDownOnBlock(row.managerUserId, row.peerId, now);
            // …and a block is a «yozmang» with no words (stage 8 P1). Never throws.
            const { stopPerson } = await import('../../platform/clients/contact-stops');
            await stopPerson({ tgUserId: row.peerId, scope: 'all', source: 'block', at: now });
          }
          break;
        default:
          break;
      }
      await settled(row);
      // A dead session cannot mark anything; every other refusal leaves the
      // question read with nothing sent, so the badge comes back.
      return { final: true, markUnread: outcome.markUnread && sessionDead === null, sessionDead };
    }
  }
}

/**
 * Replies that ended after their read step with nothing sent — the
 * customer's question shows as read on his phone and no answer went
 * (regression-12). The pump's own aborts are restored as they happen; this
 * also finds the ones somebody ELSE ended: «off» on the screen, the forced
 * «off» of an alarm, a draft retired elsewhere. An 'unknown' row is not one
 * of them — the message may well be in the chat. A day back and no further:
 * a badge given back tomorrow is noise, not a reminder.
 *
 * A day of what the listener could ACT in, though. While the account is
 * paused nothing here calls Telegram (S8), so a badge owed then waits for
 * «Tekshirdim» — and a pause longer than the day would otherwise drop it
 * without a word, leaving the customer's question read on his phone with
 * nothing sent. So the day counts from the latest of the approval, the
 * morning it was held to, and the account's last pause clear.
 *
 * A turn's FIRST part only (stage 1b P1, `readToGiveBack`).
 */
export async function badgesToRestore(
  managerUserId: string,
  now: Date,
): Promise<{ id: string; peerId: bigint; lastError: string | null }[]> {
  const rows = await db
    .select({ id: agentOutbox.id, peerId: agentOutbox.peerId, lastError: agentOutbox.lastError })
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.managerUserId, managerUserId),
        eq(agentOutbox.readDone, true),
        inArray(agentOutbox.status, ['cancelled', 'failed', 'expired']),
        // A turn's badge is its first part's alone (`readToGiveBack`): a later part was released read because the
        // part before it WENT — the customer has an answer, and no question of theirs is left unanswered.
        sql`${partNoSql()} <= 1`,
        // `${agentOutbox}.manager_user_id`, never `${agentOutbox.managerUserId}`: inside the subquery an
        // unqualified column binds to ITS table — tg_accounts has one of that name (#128).
        sql`greatest(
          ${agentOutbox.queuedAt},
          coalesce(${agentOutbox.releaseAt}, ${agentOutbox.queuedAt}),
          coalesce((SELECT g.cleared_at FROM tg_account_guard g JOIN tg_accounts a ON a.id = g.account_id
                     WHERE a.manager_user_id = ${agentOutbox}.manager_user_id), ${agentOutbox.queuedAt})
        ) >= ${new Date(now.getTime() - 86_400_000).toISOString()}::timestamptz`,
      ),
    )
    .orderBy(agentOutbox.queuedAt)
    .limit(5);
  return rows;
}

/**
 * The badge is back (or could not be, on a dead session): `read_done` on a
 * FINAL row means «the read we did still stands on his phone», so it is
 * cleared — and the row is never given back twice.
 */
export async function badgeRestored(id: string): Promise<void> {
  await db
    .update(agentOutbox)
    .set({ readDone: false })
    .where(and(eq(agentOutbox.id, id), inArray(agentOutbox.status, ['cancelled', 'failed', 'expired'])));
}

/**
 * A reply was being SENT when the listener died: nobody can tell from here
 * whether Telegram has it, so it is 'unknown' — never re-sent (ban-5), the
 * card asks him to look. The human queue's `recoverInFlight`, with the agent's
 * stricter answer: a person may press «send again», the machine may not.
 */
export async function recoverAgentInFlight(managerUserId: string): Promise<string[]> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(agentOutbox)
      .set({ status: 'unknown', lastError: 'listener restarted while sending — check Telegram' })
      .where(and(eq(agentOutbox.managerUserId, managerUserId), eq(agentOutbox.status, 'sending')))
      .returning({ id: agentOutbox.id, draftId: agentOutbox.draftId });
    // An unknown part ends its turn (stage 1b P1), as it does when the pump writes one.
    for (const draftId of draftsOf(rows)) await cancelLaterParts(tx, draftId);
    return rows.map((r) => r.id);
  });
}
