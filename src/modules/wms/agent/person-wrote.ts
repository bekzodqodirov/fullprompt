import { sql, type SQL } from 'drizzle-orm';
import type { Db, Tx } from '../../platform/db/client';

/**
 * «A PERSON of ours has written in this chat since that line» — the one sentence (stage 1b, the review of the fixes)
 * for every reader that asks whether the customer is still OWED something by the machine: the holding sentence, the
 * relay of a person's answer, the question itself. Once a person has written after the customer asked, nothing is
 * owed: «Savolingizni aniqlashtiryapman» would promise an answer the customer already has, and the relay would answer
 * him a second time.
 *
 * Asked of the CHAT, never of a row's `last_error`: a row that died of something else — an old line, our OWN newer
 * reply — says nothing about the person who wrote after it, and a row that had already gone says nothing at all.
 *
 * A person is an out line after the point that no row of `agent_outbox` sent — his phone, a colleague in the CRM —
 * unless it is the account's Telegram Business robot (`auto_sent`, #1568) or has been deleted since; or a CRM reply
 * still on its way, typed after the point (stage 1a, J11), which is not a stored message yet. The reading of the send
 * step's `human_replied`, the run's `humanActive` and the sweep's second step.
 */
export function personWroteSql(chat: ChatSql): SQL<boolean> {
  const { stored, leaving } = personLines(chat);
  return sql<boolean>`(EXISTS (SELECT 1 FROM ${stored}) OR EXISTS (SELECT 1 FROM ${leaving}))`;
}

interface ChatSql {
  manager: SQL;
  peer: SQL;
  afterTg: SQL;
  afterAt: SQL;
}

/**
 * Where a person's lines stand — the chat's stored messages, and the CRM's replies still on their way. One text for
 * «did he write» and for «what did he write» (`personLinesSince`): a card that prints his words may never disagree with
 * the rule that closed the question over them.
 */
function personLines(chat: ChatSql): { stored: SQL; leaving: SQL } {
  return {
    stored: sql`tg_messages pw
     WHERE pw.manager_user_id = ${chat.manager} AND pw.peer_id = ${chat.peer}
       AND pw.direction = 'out' AND pw.tg_message_id > ${chat.afterTg}
       AND NOT EXISTS (
         SELECT 1 FROM agent_outbox po
          WHERE po.manager_user_id = pw.manager_user_id AND po.peer_id = pw.peer_id AND po.tg_message_id = pw.tg_message_id)
       AND NOT EXISTS (
         SELECT 1 FROM tg_message_flags pf
          WHERE pf.message_id = pw.id AND (pf.deleted_at IS NOT NULL OR pf.auto_sent))`,
    leaving: sql`tg_outbox pq
     WHERE pq.manager_user_id = ${chat.manager} AND pq.peer_id = ${chat.peer}
       AND pq.status IN ('queued', 'sending') AND pq.queued_at > ${chat.afterAt}`,
  };
}

/** The point a chat is asked from: the customer's line and when it was sent. */
export interface ChatPoint {
  managerUserId: string;
  peerId: bigint;
  tgMessageId: bigint;
  at: Date;
}

/** The point as the SQL reads it. */
function boundPoint(point: ChatPoint): ChatSql {
  return {
    manager: sql`${point.managerUserId}::uuid`,
    peer: sql`${point.peerId.toString()}::bigint`,
    afterTg: sql`${point.tgMessageId.toString()}::bigint`,
    afterAt: sql`${point.at.toISOString()}::timestamptz`,
  };
}

/** The same question of one chat, on the caller's handle (a transaction's own, inside one — #714). */
export async function personWroteSince(point: ChatPoint, handle: Db | Tx): Promise<boolean> {
  const [row] = await handle.execute<{ wrote: boolean }>(sql`SELECT ${personWroteSql(boundPoint(point))} AS wrote`);
  return row?.wrote === true;
}

/** The same question since a MOMENT and not a line — a card was sent, a chat was asked about (stage 3a, takeover.ts). */
export async function personWroteSinceAt(chat: { managerUserId: string; peerId: bigint }, at: Date, handle: Db | Tx): Promise<boolean> {
  const manager = sql`${chat.managerUserId}::uuid`;
  const peer = sql`${chat.peerId.toString()}::bigint`;
  const afterAt = sql`${at.toISOString()}::timestamptz`;
  const afterTg = sql`coalesce((SELECT max(b.tg_message_id) FROM tg_messages b
    WHERE b.manager_user_id = ${manager} AND b.peer_id = ${peer} AND b.sent_at <= ${afterAt}), 0)`;
  const [row] = await handle.execute<{ wrote: boolean }>(sql`SELECT ${personWroteSql({ manager, peer, afterTg, afterAt })} AS wrote`);
  return row?.wrote === true;
}

/** One line of a person's own: his words, or a medium whose file is found by the message (or by the queue's own id). */
export interface PersonLine {
  /** The stored message; null for a CRM reply still on its way. */
  messageId: string | null;
  /** That reply's file, when it carries one. */
  attachmentId: string | null;
  body: string;
  hasMedia: boolean;
}

/** WHAT he wrote since the point: his newest `limit` lines, oldest first — whoever reads them sees the last word last. */
export async function personLinesSince(point: ChatPoint, limit: number, handle: Db | Tx): Promise<PersonLine[]> {
  const { stored, leaving } = personLines(boundPoint(point));
  const rows = await handle.execute<{ message_id: string | null; attachment_id: string | null; body: string; has_media: boolean }>(sql`
    SELECT l.message_id, l.attachment_id, l.body, l.has_media
      FROM (
        SELECT pw.id::text AS message_id, NULL::text AS attachment_id, coalesce(pw.body, '') AS body, pw.has_media AS has_media,
               pw.sent_at AS at, pw.tg_message_id AS seq
          FROM ${stored}
        UNION ALL
        SELECT NULL, pq.attachment_id::text, coalesce(pq.body, ''), pq.attachment_id IS NOT NULL, pq.queued_at, NULL
          FROM ${leaving}
      ) l
     ORDER BY l.at DESC, l.seq DESC NULLS FIRST
     LIMIT ${limit}`);
  return rows
    .map((r) => ({ messageId: r.message_id, attachmentId: r.attachment_id, body: r.body, hasMedia: r.has_media === true }))
    .reverse();
}
