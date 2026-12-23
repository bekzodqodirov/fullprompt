import { and, eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { tgOutbox } from '../../platform/db/schema';
import { seatAndHolder } from '../../platform/settings/agent-seat';
import { maySpeakForSeat, seatSpeaksFor } from '../agent/speakers';
import { peerForClient, replyAccountFor } from './outbox';

/**
 * From WHICH number may this person write to this client — the reply doors' own question (stage 3a P5, ruling R5).
 *
 * `replyAccountFor` answers «own account only», and it stays exactly that: it is also what the ⋯ menu and
 * `excludeChatAction` ask before they stop taking a chat and PURGE its stored lines, and widening it would hand the
 * deputy that button on the AI's number. What is new is one more number for one kind of person: the AI's seat, for
 * the two people who already press its cards («Kim javob beradi» → rahbar / o'rinbosar, `maySpeakForSeat`). Nobody
 * signs in as the seat, so writing from it impersonates nobody — a colleague's personal account is never offered.
 *
 * Asked by the composer, the dock, the thread's ↩ and the two reply actions, and by nothing that deletes.
 */
export interface ReplyDoor {
  managerUserId: string;
  peerId: bigint;
  /** The words leave from the AI's number, not the writer's — the composer says so. */
  seat: boolean;
}

/** The account a composer DRAWS: the person's own conversation first, the AI's number only when they have none. */
export async function replyDoorFor(clientId: string, actorId: string): Promise<ReplyDoor | null> {
  const own = await replyAccountFor(clientId, actorId);
  if (own) return { ...own, seat: false };
  const { seat, holder } = await seatAndHolder();
  if (seat === null || !seatSpeaksFor(seat, { seat, holder })) return null;
  if (!(await maySpeakForSeat(actorId, seat))) return null;
  const peerId = await peerForClient(clientId, seat);
  return peerId === null ? null : { managerUserId: seat, peerId, seat: true };
}

/**
 * The account a composer POSTED, proved again (judged L17: no implicit choice). The reply leaves from the number the
 * box named or from none: a chat that gained a second account since the page was drawn must not move the words onto
 * the other one. A form that names no account is a page older than this door and means the writer's own.
 */
export async function replyDoorOn(
  clientId: string,
  actorId: string,
  account: string | null,
): Promise<ReplyDoor | null> {
  if (account === null || account.toLowerCase() === actorId.toLowerCase()) {
    const own = await replyAccountFor(clientId, actorId);
    return own && { ...own, seat: false };
  }
  // False for every account but the seat's: `seatSpeakers` names a pair for the seat alone.
  if (!(await maySpeakForSeat(actorId, account))) return null;
  const peerId = await peerForClient(clientId, account);
  return peerId === null ? null : { managerUserId: account, peerId, seat: true };
}

/**
 * May this person take a waiting or failed reply off this client's thread? The own-account rule as it was, or — for
 * the row itself — the pair on the seat's queue: what they queued from the AI's number they must be able to withdraw.
 */
export async function mayWithdrawReply(outboxId: string, clientId: string, actorId: string): Promise<boolean> {
  if (await replyAccountFor(clientId, actorId)) return true;
  const [row] = await db
    .select({ manager: tgOutbox.managerUserId })
    .from(tgOutbox)
    .where(and(eq(tgOutbox.id, outboxId), eq(tgOutbox.clientId, clientId)));
  return row !== undefined && (await maySpeakForSeat(actorId, row.manager));
}
