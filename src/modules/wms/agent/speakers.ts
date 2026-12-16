import { db, type Db, type Tx } from '../../platform/db/client';
import { userPermissions } from '../../platform/rbac/authorize';
import { seatAndHolder } from '../../platform/settings/agent-seat';
import { upsaleScopeFor, type UpsaleScope } from '../calc/upsale-scope';
import { designatedRows, type DesignationRow } from './designations';

/**
 * WHO may speak for a chat's account, and WHO is shown its cards (stage 1b P3 «Rahbar va o'rinbosar»,
 * docs/ai-toliq/qurish/STAGE-1B-1C.md §4.3 and §5). The ONE home of both answers: every press on an agent card, every
 * case answer and every act tap asks `maySpeakForSeat`; every agent card's recipient list is `cardRecipients`;
 * knowledge (📌 / 👤, a lesson) asks `mayApproveKnowledge`. Nothing under `agent/` compares a presser with the holder
 * by hand any more — a derived fence lists the sites.
 *
 * Three answers, decided by the ACCOUNT the chat is on (the card's `managerUserId`), never by the presser's role:
 *  - **a person's own account** — the holder alone (his answer 15: a message leaves a personal account only by its
 *    holder). Nothing here widens it, whatever the designations hold;
 *  - **the AI seat, while the seat holds the agent** (`seatAndHolder`: the seat is named AND is `agent_config`'s
 *    holder) — the pair from «Kim javob beradi», topic `supervisor`: the first live row is the RAHBAR (supervisor),
 *    the second the O'RINBOSAR (deputy). The rows are the topic's OWN (`designatedRows` — never `designated()`'s
 *    fallback, which would hand every super_admin the AI's number the day the table is empty, his 5 b «only the two
 *    of them»), each `canLogIn` (a leaver drops out, and the next live row takes his place — a rank-1 leaver makes the
 *    deputy the supervisor rather than leave the cards with nobody);
 *  - **the seat with the pair EMPTY** — the holder alone, exactly today (§9 tells him so).
 * The account itself may ALWAYS speak and is never narrower than today: a supervisor is added beside it, not instead.
 *
 * Every reader takes the caller's HANDLE: a card written inside a transaction (`createDraft`, the tariff watch) reads
 * its recipients AND each recipient's sight on that transaction — a pooled read there is #714's freeze, and
 * `tests/unit/tx-pool.test.ts` follows the call.
 */

/** How many people the pair holds: rank 1 rahbar, rank 2 o'rinbosar. A third row of the topic answers nothing here. */
export const SPEAKERS_PER_SEAT = 2;

/** What the decision is made of — read together, pure from here on. */
export interface SeatFacts {
  /** The designated AI seat's user id, or null (none named). */
  seat: string | null;
  /** `agent_config`'s holder, or null (no agent). */
  holder: string | null;
  /** The `supervisor` topic's own live rows, by rank — `[]` when nothing is stored (or the seat does not hold). */
  rows: readonly DesignationRow[];
}

/** Who speaks for one account. `supervisor`/`deputy` are null on a personal account and on an empty pair. */
export interface Speakers {
  /** The account the chat is on — always may speak. */
  account: string;
  supervisor: string | null;
  deputy: string | null;
}

const lower = (id: string): string => id.toLowerCase();

/** Does the seat hold the agent, and is THIS account the seat? Only then does the pair speak for it. */
export function seatSpeaksFor(managerUserId: string, facts: Pick<SeatFacts, 'seat' | 'holder'>): boolean {
  const seat = facts.seat === null ? null : lower(facts.seat);
  const holder = facts.holder === null ? null : lower(facts.holder);
  return seat !== null && seat === holder && lower(managerUserId) === seat;
}

/**
 * Pure: the speakers of one account. The pair is the first two live rows that are not the account itself (the seat
 * cannot be its own supervisor — a row naming it adds nothing it does not already have), deduplicated.
 */
export function speakersOf(managerUserId: string, facts: SeatFacts): Speakers {
  const account = lower(managerUserId);
  if (!seatSpeaksFor(account, facts)) return { account, supervisor: null, deputy: null };
  const pair: string[] = [];
  for (const row of facts.rows) {
    const id = lower(row.userId);
    if (id === account || pair.includes(id)) continue;
    pair.push(id);
    if (pair.length === SPEAKERS_PER_SEAT) break;
  }
  return { account, supervisor: pair[0] ?? null, deputy: pair[1] ?? null };
}

/** May this person press on the account's cards — ✅ ✏️ ❌ 🙋 ✍️ ⏸ 👎, a case answer, an act tap? */
export function maySpeak(actorId: string, s: Speakers): boolean {
  const id = lower(actorId);
  return id === s.account || id === s.supervisor || id === s.deputy;
}

/** May this person approve KNOWLEDGE (📌 / 👤, a lesson)? The account, or the supervisor — never the deputy. */
export function mayApprove(actorId: string, s: Speakers): boolean {
  const id = lower(actorId);
  return id === s.account || id === s.supervisor;
}

/**
 * Pure: who is shown a card. No supervisor → the account (today). Otherwise the supervisor, and the deputy beside him
 * once the card is ESCALATED (`agent/escalate.ts` — fifteen working minutes unanswered); a pair without a deputy
 * escalates to nobody new. Never the seat beside the supervisor: nobody signs in as the seat, and a card in its chat
 * is a card nobody reads.
 */
export function recipientsOf(s: Speakers, escalated: boolean): string[] {
  if (s.supervisor === null) return [s.account];
  return escalated && s.deputy !== null ? [s.supervisor, s.deputy] : [s.supervisor];
}

/**
 * The speakers of one account, read on the caller's handle. Cheap first: the seat and the holder (two settings-sized
 * reads); the designations only when the seat holds AND the account is the seat — every personal account's card
 * costs no designation read at all.
 */
export async function seatSpeakers(managerUserId: string, handle: Db | Tx = db): Promise<Speakers> {
  const { seat, holder } = await seatAndHolder(handle);
  const base = { seat, holder, rows: [] as DesignationRow[] };
  if (!seatSpeaksFor(managerUserId, base)) return speakersOf(managerUserId, base);
  const rows = await designatedRows('supervisor', handle);
  return speakersOf(managerUserId, { ...base, rows });
}

/**
 * The facts EVERY account's speakers are decided by, read once on the caller's handle — for a reader that decides
 * many accounts at once (the AI page's lists: one read per page, `speakersOf` per card). The designations only when
 * the seat holds the agent, as `seatSpeakers` reads them.
 */
export async function seatFacts(handle: Db | Tx = db): Promise<SeatFacts> {
  const { seat, holder } = await seatAndHolder(handle);
  const base = { seat, holder, rows: [] as DesignationRow[] };
  if (seat === null || !seatSpeaksFor(seat, base)) return base;
  return { ...base, rows: await designatedRows('supervisor', handle) };
}

/** NEW door (§5): may this person press on a card of the account `managerUserId`? */
export async function maySpeakForSeat(actorId: string, managerUserId: string, handle: Db | Tx = db): Promise<boolean> {
  if (lower(actorId) === lower(managerUserId)) return true;
  return maySpeak(actorId, await seatSpeakers(managerUserId, handle));
}

/** NEW door (§5): may this person approve knowledge on the account's cards — the account or the supervisor? */
export async function mayApproveKnowledge(actorId: string, managerUserId: string, handle: Db | Tx = db): Promise<boolean> {
  if (lower(actorId) === lower(managerUserId)) return true;
  return mayApprove(actorId, await seatSpeakers(managerUserId, handle));
}

/** Who is shown the account's card — `escalated` adds the deputy (§4.3). On the caller's handle. */
export async function cardRecipients(
  managerUserId: string,
  opts: { escalated?: boolean } = {},
  handle: Db | Tx = db,
): Promise<string[]> {
  return recipientsOf(await seatSpeakers(managerUserId, handle), opts.escalated === true);
}

/**
 * Everyone who may hold a copy of the account's card: the account itself (every card written before P3, and every
 * card of a personal account) and the pair as it stands now, the deputy included. The doors that FIND or CLOSE a card's
 * copies ask this set — never `notifications.userId = managerUserId` alone (after P3 the seat's own chat holds no new
 * card) and never the whole table (`notifications` has no index on `type`). A supervisor replaced since a card was
 * written keeps his copy until it is closed by hand; a press on it is refused by `maySpeakForSeat` like any press of
 * somebody who no longer speaks.
 */
export async function cardReaders(managerUserId: string, handle: Db | Tx = db): Promise<string[]> {
  const pair = await cardRecipients(managerUserId, { escalated: true }, handle);
  return [...new Set([lower(managerUserId), ...pair])];
}

/**
 * Law 4 on every card (§5, his answer 17 «VED narxi va mijoz narxi birga — faqat sizda»): which figures one recipient
 * may read on it. The calc module's own question (`upsaleScopeFor`, the matrix he edits on /admin/roles) — never a
 * role key here:
 *  - `all`  — the owner and the accountant: the card as today, the VED figure beside the client price included;
 *  - `own`  — a seller: no VED figure (`calcLine`), the client price as the chat holds it;
 *  - `none` — the VED (and anyone else who may not quote): no VED figure either, and no money figure in ANY of the
 *    card's text — the reply, the numbers line, the notes, our last reply, the customer's lines (card-io.ts
 *    `sightedInput`, numbers.ts `maskMoney`). He may still press ✅ on it (answer 17 «ha»): he approves the words.
 * A case card asks no sight: it holds no money figure for ANY reader — the question is refused at the door when it
 * carries a price (cases.ts `caseQuestionRefusal`) and every quoted customer line is masked (case-card.ts
 * `quoteLine`, the same `maskMoney`).
 */
export type CardSight = UpsaleScope;

/** Pure: the sight a set of grants gives. */
export function cardSightOf(grants: { has(code: string): boolean }): CardSight {
  return upsaleScopeFor({ permissions: grants });
}

/** One recipient's sight, on the caller's handle (a card written in a transaction asks on that transaction). */
export async function cardSightFor(userId: string, handle: Db | Tx = db): Promise<CardSight> {
  return cardSightOf(await userPermissions(userId, handle));
}
