import { db, type Db, type Tx } from '../db/client';
import { seatAndHolder, seatUserIds } from '../settings/agent-seat';

/**
 * The AI seat's post (docs/ai-toliq/qurish/STAGE-1B-1C.md, 1c P7): once the AI wins a client, the seat is that client's
 * seller, and «Prixod keldi», a bound task or «a customer wrote to the bot» is addressed to a user nobody signs in as.
 * This module says who reads it instead — the pair designated on «Kim javob beradi» (rank 1 and 2, the same two the
 * agent's own cards go to), never a name in code (contract §2).
 *
 * The seat stays the seller of record everywhere else: the KPI, the rating and the congratulations read the stamp and
 * the owner, never a notification (his 31 c).
 */

/**
 * What the seat keeps. NAMED one by one and never tested by a prefix: a type minted tomorrow under `Calc…` must be
 * decided on, not swallowed (`tests/unit/seat-mail-wire.test.ts` asks it of every one).
 *
 * - Every `Agent…` type is already addressed to its own readers — the pair, or the topic's people — by the agent.
 * - A calculation the AI asked for answers the AI: the machine reads the answer off the request itself and tells the
 *   pair with a card of its own (`AgentCalcAnswered`), so these would be the same news a second time, without the ✅.
 */
export const SEAT_KEEPS: ReadonlySet<string> = new Set([
  'AgentDraft',
  'AgentNotice',
  'AgentCapReached',
  'AgentCalcAnswered',
  'AgentCodeEcho',
  'AgentStranger',
  'AgentForcedOff',
  'AgentTariffNotice',
  'AgentSignal',
  'AgentTestCard',
  'AgentMorning',
  'AgentWeekly',
  'AgentSample',
  'AgentLiveness',
  'AgentAccountState',
  'AgentCase',
  'AgentMail',
  'CalcDone',
  'CalcReturned',
  'CalcSealed',
  'CalcPrefilled',
  'CalcTaken',
  'CalcRecalc',
  'CalcThread',
  'CalcOffer',
  'CalcDiscounted',
]);

/** How many people read for the seat — the agent's own pair (`SPEAKERS_PER_SEAT`; pinned equal by a test). */
export const SEAT_READERS = 2;

/**
 * The people a message really goes to: the list as given, with the seat replaced by its pair. The SAME array comes
 * back when nothing changed, so a caller can tell. With nobody designated the seat keeps its row: a message in the
 * seat's own bell is findable, a dropped one is not.
 *
 * Cheap first — a message that names no seat costs two small reads and no import. Everything runs on the handle it is
 * given: half its callers stand inside a transaction (#714). A caller that excludes somebody (the presser) excludes
 * them AGAIN afterwards, because the pair may contain them.
 */
export async function readdress(handle: Db | Tx, userIds: string[], type: string): Promise<string[]> {
  if (userIds.length === 0 || SEAT_KEEPS.has(type)) return userIds;
  // Every number the AI has had: a client won from the old SIM still names that row, and nobody reads it either.
  const seats = await seatUserIds(handle);
  if (!userIds.some((id) => seats.includes(id))) return userIds;
  const { designatedRows } = await import('../../wms/agent/designations');
  const pair = (await designatedRows('supervisor', handle))
    .map((row) => row.userId)
    .filter((id) => !seats.includes(id))
    .slice(0, SEAT_READERS);
  if (pair.length === 0) return userIds;
  return [...new Set(userIds.flatMap((id) => (seats.includes(id) ? pair : [id])))];
}

/**
 * The people an actor stands for at a door that asks «is this HIS client» (stage 5 P4): the actor — and the AI seat
 * beside them while the actor is one of the pair that reads the seat's post. Without it the message arrives with a
 * button its reader may not press: «Prixod keldi» of an AI-won client goes to the deputy, whose «🔗 Bitim biriktirish»
 * answered «not your cargo».
 *
 * ROWS only (`designatedRows`): standing for somebody is a door, and a door opens for whom a person wrote down, never
 * for a fallback. Only while the seat HOLDS the AI's account — with a person as the holder the seat is an ordinary
 * former owner. It lends an identity and no permission: every door still asks the actor's own grants.
 * The actor always comes first.
 */
export async function standsFor(actorId: string, handle: Db | Tx = db): Promise<string[]> {
  const { seat, holder } = await seatAndHolder(handle);
  if (!seat || seat !== holder) return [actorId];
  // Every number the AI has had: what the old SIM won keeps that number's name and is the pair's to work all the same.
  const seats = await seatUserIds(handle);
  if (seats.includes(actorId)) return [actorId];
  const { designatedRows } = await import('../../wms/agent/designations');
  const pair = (await designatedRows('supervisor', handle)).map((row) => row.userId).slice(0, SEAT_READERS);
  return pair.includes(actorId) ? [actorId, ...seats] : [actorId];
}

/** Printed over a digest that is the seat's and not its reader's own — two «Bugun» messages must not look alike. */
export const SEAT_DIGEST_HEAD = '🤖 AI mijozlari bo‘yicha';
