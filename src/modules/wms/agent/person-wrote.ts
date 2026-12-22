import { sql, type SQL } from 'drizzle-orm';
import type { Db, Tx } from '../../platform/db/client';

/**
 * «A PERSON of ours has written in this chat since that line» — the one sentence (stage 1b, the review of the fixes)
 * for every reader that asks whether the customer is still OWED something by the machine: the holding sentence, the
 * relay of a person's answer, the question itself. Once a person has written after the customer asked, nothing is
 * owed: «Savolingizni aniqlashtiryapman» would promise an answer the customer already has, and the relay would answer
 * him a second time.
 *
 * Asked of the CHAT, never of a row's `last_error`: `human_replied` is written on a row our OWN newer reply went past
 * as well (the relay of another question), and there the sentence is still owed.
 *
 * A person is an out line after the point that no row of `agent_outbox` sent — his phone, a colleague in the CRM —
 * unless it is the account's Telegram Business robot (`auto_sent`, #1568) or has been deleted since; or a CRM reply
 * still on its way, typed after the point (stage 1a, J11), which is not a stored message yet. The reading of the send
 * step's `human_replied`, the run's `humanActive` and the sweep's second step.
 */
export function personWroteSql(chat: { manager: SQL; peer: SQL; afterTg: SQL; afterAt: SQL }): SQL<boolean> {
  return sql<boolean>`(EXISTS (
    SELECT 1 FROM tg_messages pw
     WHERE pw.manager_user_id = ${chat.manager} AND pw.peer_id = ${chat.peer}
       AND pw.direction = 'out' AND pw.tg_message_id > ${chat.afterTg}
       AND NOT EXISTS (
         SELECT 1 FROM agent_outbox po
          WHERE po.manager_user_id = pw.manager_user_id AND po.peer_id = pw.peer_id AND po.tg_message_id = pw.tg_message_id)
       AND NOT EXISTS (
         SELECT 1 FROM tg_message_flags pf
          WHERE pf.message_id = pw.id AND (pf.deleted_at IS NOT NULL OR pf.auto_sent))
  ) OR EXISTS (
    SELECT 1 FROM tg_outbox pq
     WHERE pq.manager_user_id = ${chat.manager} AND pq.peer_id = ${chat.peer}
       AND pq.status IN ('queued', 'sending') AND pq.queued_at > ${chat.afterAt}
  ))`;
}

/** The point a chat is asked from: the customer's line and when it was sent. */
export interface ChatPoint {
  managerUserId: string;
  peerId: bigint;
  tgMessageId: bigint;
  at: Date;
}

/** The same question of one chat, on the caller's handle (a transaction's own, inside one — #714). */
export async function personWroteSince(point: ChatPoint, handle: Db | Tx): Promise<boolean> {
  const [row] = await handle.execute<{ wrote: boolean }>(sql`
    SELECT ${personWroteSql({
      manager: sql`${point.managerUserId}::uuid`,
      peer: sql`${point.peerId.toString()}::bigint`,
      afterTg: sql`${point.tgMessageId.toString()}::bigint`,
      afterAt: sql`${point.at.toISOString()}::timestamptz`,
    })} AS wrote`);
  return row?.wrote === true;
}
