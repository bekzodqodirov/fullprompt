import { randomBytes } from 'node:crypto';
import { and, eq, getTableColumns, inArray, not, or, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentOutbox } from '../../platform/db/schema';
import { OUTBOX_PARTS_MAX, PART_JOIN, PART_KINDS, turnRowFields, turnSend, type FileRef, type PartKind, type TurnPart, type TurnRowFields, type TurnSend } from './turn';

/**
 * A turn's outbox rows — one per PART since 0159 (stage 1b P1, `docs/ai-toliq/qurish/STAGE-1B-1C.md` §4.1) — the ONE
 * home of every statement that reads or moves them as a turn.
 *
 * The life of a turn in the outbox: the approval writes part 1 `agent` and every later part `parked` (decide.ts); the
 * send step takes part 1 through its whole choreography; its `sent` releases part 2 (`releaseNextPart`) — read already,
 * so the next step is «typing…» — and so on to the last. A part that ends UNSENT ends the turn: the parts behind it are
 * cancelled `part_cancelled` (`cancelLaterParts`) in the same write, and they are never sent later — the next run reads
 * the parts that went as our last lines. A door that stops a waiting reply stops its turn: it cancels the rows that are
 * still WAITING (`OUTBOX_WAITING`, `cancelDraftRows`), a part already in Telegram's hands (`sending`) excepted.
 *
 * `part_no` and `part_kind` are SQL-only this release (schema/agent.ts says why), so they are read here through
 * `to_jsonb(row)`: one migration behind they answer NULL, read as part 1, prose — and every turn there is one row.
 */

/** The part a row is — `part_no` (0159) through `to_jsonb`, 1 when the column is not there. `row` = the drizzle table or a raw alias. */
export function partNoSql(row: PgTable | SQL = agentOutbox): SQL<number> {
  return sql<number>`coalesce((to_jsonb(${row}) ->> 'part_no')::int, 1)`.mapWith(Number);
}

/** The part's kind — `part_kind` (0159) through `to_jsonb`, 'prose' when the column is not there. */
export function partKindSql(row: PgTable | SQL = agentOutbox): SQL<string> {
  return sql<string>`coalesce(to_jsonb(${row}) ->> 'part_kind', 'prose')`;
}

/** What a block part carries (0159 `block_ref`; `turn.ts` reads it) — null when the column is not there. */
export function blockRefSql(row: PgTable | SQL = agentOutbox): SQL<unknown> {
  return sql<unknown>`to_jsonb(${row}) -> 'block_ref'`;
}

/**
 * Is the chat line `msg` (the drizzle `tg_messages` table, or a raw alias of it) the thread copy of a HOLDING line of
 * ours — an outbox row of this chat on that Telegram message whose part is `holding` (stage 1b P2, last-out.ts)? Asked
 * by every SQL reader of «our last answer»: the line said the answer is coming and answered nothing. Through
 * `agent_outbox_message_idx`; one migration behind no row is a holding one (`partKindSql`). `${msg}.column`, never a
 * drizzle column: inside the subquery an unqualified name binds to the subquery's own table (#128).
 */
export function holdingLineSql(msg: PgTable | SQL): SQL<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM agent_outbox h
     WHERE h.manager_user_id = ${msg}.manager_user_id AND h.peer_id = ${msg}.peer_id AND h.tg_message_id = ${msg}.tg_message_id
       AND ${partKindSql(sql.raw('h'))} = 'holding')`;
}

/**
 * How long a question a RULE keeps for a person (rail's price, the flight's address) goes on standing with no answer:
 * past it the record asks nobody about it (record `standingAviaQuestion`), and the sentence «javobini shu yerga yozaman»
 * said for it no longer speaks for a new one (holding `forcedLineTold`). One number, or the two would disagree.
 */
export const RULE_QUESTION_DAYS = 7;

/**
 * «A PERSON of ours has written in this chat since that line» — what alone answers a question a RULE keeps for a person
 * (third check, D2): a line typed by hand, on the phone or in the CRM, and a person's own words sent through a card
 * (`final_body`). No reply in the AI's words is one, whoever pressed its ✅ and whatever it said — another question's
 * relay, the code's own line, a holding line, a talk reply that went by itself: the rules keep the address and rail's
 * price out of every one of them, so each leaves the question where it stood. Nor is the account's Business robot, or a
 * line deleted since. Asked by the question's two readers (holding `forcedLineTold`, record `standingAviaQuestion`). By
 * Telegram's ids, never by time.
 */
export function answeredSinceSql(chat: { manager: SQL; peer: SQL; afterTg: SQL }): SQL<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM tg_messages an
     WHERE an.manager_user_id = ${chat.manager} AND an.peer_id = ${chat.peer}
       AND an.direction = 'out' AND an.tg_message_id > ${chat.afterTg}
       AND NOT EXISTS (
         SELECT 1 FROM tg_message_flags af
          WHERE af.message_id = an.id AND (af.deleted_at IS NOT NULL OR af.auto_sent))
       AND NOT EXISTS (
         SELECT 1 FROM agent_outbox ao
          WHERE ao.manager_user_id = an.manager_user_id AND ao.peer_id = an.peer_id AND ao.tg_message_id = an.tg_message_id
            AND NOT EXISTS (SELECT 1 FROM agent_drafts ad WHERE ad.id = ao.draft_id AND ad.final_body IS NOT NULL)))`;
}

/**
 * The line whose question a reply answers, once its anchor has MOVED past it over lines that asked nothing (third check,
 * R1 — waiting-reply `moveWaitingReply`, `DraftPolicyJson.asked`); null while the anchor itself is the question. What
 * asks «is the question still as it was?» asks it of this line. The two spellings are one rule: digits, or nothing.
 */
export function askedLineOf(policy: unknown): bigint | null {
  const asked = (policy as { asked?: unknown } | null | undefined)?.asked;
  return typeof asked === 'string' && /^\d+$/.test(asked) ? BigInt(asked) : null;
}
/** …in SQL, on the drizzle table or a raw alias of `agent_drafts`. */
export function askedLineSql(row: PgTable | SQL): SQL<string | null> {
  return sql<string | null>`(CASE WHEN ${row}.policy ->> 'asked' ~ '^[0-9]+$' THEN (${row}.policy ->> 'asked')::bigint END)`;
}

/** A stored kind as the code's closed list — anything else (the reserved `first`, nobody's yet) reads as prose. */
export function parsePartKind(value: unknown): PartKind {
  return (PART_KINDS as readonly unknown[]).includes(value) ? (value as PartKind) : 'prose';
}

/**
 * The statuses of a row that is still WAITING to go — the turn's head (`agent`) and the parts behind it (`parked`).
 * What every door that stops a reply cancels. Never `sending`: that part is in Telegram's hands, and only its outcome
 * may settle it (its `sent` then finds nothing parked to release, or its failure nothing left to cancel).
 */
export const OUTBOX_WAITING = ['agent', 'parked'] as const;

/**
 * The statuses of a row whose turn has NOT settled — waiting, or in Telegram's hands. A turn with none of its rows in one
 * of these has ended: every part went, or the turn stopped at a part that did not. What the after-sent job asks before it
 * moves a lead for the turn (after-sent.ts), so the stage is decided once, over the parts that WENT.
 */
export const OUTBOX_UNSETTLED = [...OUTBOX_WAITING, 'sending'] as const;

/**
 * The statuses of a row whose words the customer HAS: being given to him this second, sent, or perhaps sent (a send
 * that timed out). What «was he told already» asks of a holding line (cases `caseLineToldSql`) — a line still waiting
 * told him nothing, and one that ended unsent never will.
 */
export const OUTBOX_TOLD = ['sending', 'sent', 'unknown'] as const;

/**
 * A person took the reply back before it left — the page's ✖ (web-thread `cancelAgentReply`) or his ❌ on a machine's
 * press (decide.ts), the row's own `last_error`. What the card prints for it is card-io's word, keyed by this constant.
 * It is also how the holding line knows WHO ended it (cases `caseLineDiedSql`): a sentence a person took back is not
 * owed again, one the queue dropped is.
 */
export const CANCELLED_BY_HOLDER = 'o‘zingiz bekor qildingiz';

/** Every outbox column the drizzle table declares, plus the part's place and kind — the select a turn is read with. */
export const outboxPartColumns = {
  ...getTableColumns(agentOutbox),
  partNo: partNoSql(),
  partKind: partKindSql(),
  blockRef: blockRefSql(),
};

export type OutboxPartRow = typeof agentOutbox.$inferSelect & { partNo: number; partKind: string; blockRef: unknown };

/**
 * The reply's own MESSAGES — every row but the offer's PDF (`file`, stage 4). The PDF goes after the reply has told its
 * price, so a reader of «what did the reply say, and did it reach him» must not see it: a PDF still waiting would turn
 * a delivered reply back into «navbatda», and one that failed would call a price the customer has read unsent.
 */
export function wordsOnly<R extends { partKind: string }>(rows: readonly R[]): R[] {
  return rows.filter((r) => r.partKind !== 'file');
}

/** `wordsOnly` in SQL, for an alias of `agent_outbox` in hand-written SQL. */
export function wordsOnlySql(row: PgTable | SQL = agentOutbox): SQL<boolean> {
  return sql<boolean>`${partKindSql(row)} <> 'file'`;
}

/**
 * The hour a waiting reply was PROMISED for: the approval's own hold, or one the pump made (outbox-store
 * `HELD_TO_A_PROMISED_HOUR`) — each writes `release_at` with the step it waits for. Null when the next step is only when
 * the row is looked at again: Telegram's «wait N seconds», an hour whose places are full, a morning that has come and the
 * reply waits its turn. Those end when they end — «22:25 da ketadi» went at 08:30, the night having begun meanwhile (the
 * third check, 6) — so every screen that names an hour asks this one, and names none when it answers null.
 */
export function promisedHour(o: { releaseAt?: Date | null; nextStepAt: Date }): Date | null {
  return o.releaseAt && o.nextStepAt.getTime() <= o.releaseAt.getTime() ? o.nextStepAt : null;
}

/**
 * Is this outbox row a holding line the CODE sent alone (holding `queueHoldingLine`: a draft of its own that nobody
 * pressed)? What takes it back is what took its leave to go: «o‘zi yuborish» disarmed (config `disarmAutoInTx`), his
 * switch off (holding `withdrawLoneHoldingLines`). `${agentOutbox}.draft_id`, never the bare column (#128).
 */
export const loneHoldingSql: SQL = sql`EXISTS (SELECT 1 FROM agent_drafts s WHERE s.id = ${agentOutbox}.draft_id AND s.policy ->> 'system' = 'holding')`;

/**
 * …and is it the COMPLAINT sentence (stage 3a P5)? «Rahbarga yetkazdim» is news, not a promise to answer here: nothing
 * written later speaks for it, so the doors that take a waiting «aniqlashtiryapman» back leave it on its way.
 */
const complaintLineSql: SQL = sql`EXISTS (SELECT 1 FROM agent_drafts s WHERE s.id = ${agentOutbox}.draft_id AND s.policy ->> 'line' = 'complaint')`;

/**
 * …or any sentence that is NEWS (the complaint's, and a hand-over's «raqamingizni berdim», stage 3a P3): each is said once,
 * about one thing that has happened, and no later sentence says it instead.
 */
export const ownLineSql: SQL = sql`EXISTS (SELECT 1 FROM agent_drafts s WHERE s.id = ${agentOutbox}.draft_id AND s.policy ->> 'line' IN ('complaint', 'handover'))`;

/** …a hand-over's alone: it answers no question, so no question of the chat is «told» by it, and it spends no fuse. */
export const handoverLineSql: SQL = sql`EXISTS (SELECT 1 FROM agent_drafts s WHERE s.id = ${agentOutbox}.draft_id AND s.policy ->> 'line' = 'handover')`;

/** Whose sentence a write is moving onto a newer line: it alone takes ITS older copy back. */
export type OwnLine = { line: 'complaint' } | { line: 'handover'; caseId: string };
const olderCopySql = (own: OwnLine): SQL =>
  own.line === 'complaint'
    ? complaintLineSql
    : sql`EXISTS (SELECT 1 FROM agent_drafts s WHERE s.id = ${agentOutbox}.draft_id AND s.policy ->> 'line' = 'handover' AND s.policy ->> 'caseId' = ${own.caseId})`;

/** …and does its sentence speak for ANOTHER question than this one, still waiting for its own answer? Asked of a lone line. */
const speaksForAnotherSql = (caseId: string): SQL => sql`EXISTS (SELECT 1 FROM agent_cases c
  WHERE c.holding_draft_id = ${agentOutbox}.draft_id AND c.id::text <> ${caseId} AND c.status IN ('open', 'answered'))`;

/** The turn's messages that have not left — its head still queued, the parts parked behind it — less a holding part and the PDF. */
const waitingProse = (draftId: string) =>
  and(eq(agentOutbox.draftId, draftId), inArray(agentOutbox.status, [...OUTBOX_WAITING]), sql`${partKindSql()} NOT IN ('holding', 'file')`);

/** …in the customer's order: what of an approved reply he has not had yet (waiting-reply `waitingReplyWords`). */
export async function waitingPartBodies(draftId: string): Promise<string[]> {
  const rows = await db.select({ body: agentOutbox.body }).from(agentOutbox).where(waitingProse(draftId)).orderBy(partNoSql(), agentOutbox.id);
  return rows.map((r) => r.body);
}

/**
 * An approved reply that still waits answers up to `line` now — the customer's newest line, READ by a run that found
 * nothing in it to answer (third check, R1 — waiting-reply `moveWaitingReply`, inside its transaction, under the draft's
 * lock). The head and the parts parked behind it together, so the turn stays whole. Its holding part does not move:
 * «javobini shu yerga yozaman» was said about the line before, and the send step ends it there. How many moved; 0 — every
 * message has left.
 */
export async function moveWaitingParts(tx: Tx, draftId: string, line: bigint): Promise<number> {
  const rows = await tx.update(agentOutbox).set({ answersTgMessageId: line }).where(waitingProse(draftId)).returning({ id: agentOutbox.id });
  return rows.length;
}

/**
 * Take back the chat's holding lines that only WAIT (`OUTBOX_WAITING`, written alone) — the write that puts the
 * sentence on the customer's NEWEST line, alone (holding `queueHoldingLine`) or as a reply's last part (drafts
 * `createDraft`), asks for it first, in its own transaction. A line waiting on an older message of his can no longer
 * tell him anything — the send step cancels it at its first look (`anchor_superseded`, the reason written here) — and
 * until that look it holds a place in the chat's, the hour's and the day's counts. One already in Telegram's hands is
 * not touched: the customer is being told. Returns its drafts.
 *
 * `answering`: the case whose ANSWER is being queued (decide.ts, the relay's approval — the third check of the queue,
 * 4). «…aniqlashtiryapman — javobini shu yerga yozaman» has nothing left to say then, yet in an hour whose places are
 * full it was the older row: it took the place that came free and the answer left half an hour behind it. A line that
 * speaks for another question still waiting for its own answer stays — nobody has written that one yet.
 *
 * `own`: a complaint's or a hand-over's own sentence moving onto a newer line of his (stage 3a) — the one write that takes
 * an older copy of ITSELF back; every other caller leaves it (`ownLineSql`).
 */
export async function withdrawWaitingLoneLines(
  handle: Db | Tx,
  chat: { managerUserId: string; peerId: bigint },
  answering: string | null = null,
  own: OwnLine | null = null,
): Promise<string[]> {
  const rows = await handle
    .update(agentOutbox)
    .set({ status: 'cancelled', lastError: 'anchor_superseded' })
    .where(
      and(
        eq(agentOutbox.managerUserId, chat.managerUserId),
        eq(agentOutbox.peerId, chat.peerId),
        inArray(agentOutbox.status, [...OUTBOX_WAITING]),
        loneHoldingSql,
        answering === null ? undefined : not(speaksForAnotherSql(answering)),
        own ? or(not(ownLineSql), olderCopySql(own)) : not(ownLineSql),
      ),
    )
    .returning({ draftId: agentOutbox.draftId });
  return draftsOf(rows);
}

/** The drafts some rows belong to, each once, in the order first met. */
export function draftsOf(rows: readonly { draftId: string }[]): string[] {
  return [...new Set(rows.map((r) => r.draftId))];
}

/**
 * One row per draft — the first met. For the doors that answer «how many replies did this stop» or redraw a card per
 * reply: a turn of three parts is ONE reply to the person reading the count.
 */
export function onePerDraft<R extends { draftId: string }>(rows: readonly R[]): R[] {
  const seen = new Set<string>();
  const out: R[] = [];
  for (const r of rows) {
    if (seen.has(r.draftId)) continue;
    seen.add(r.draftId);
    out.push(r);
  }
  return out;
}

/**
 * Stop these drafts' turns: every row of theirs still WAITING (`OUTBOX_WAITING`) is cancelled with `reason`. The ONE
 * helper the doors that cancel a reply by its id call after their own compare-and-set on the head (the web thread's
 * ✖, his ❌ on a machine press), in the same transaction. Returns the drafts whose rows it moved.
 */
export async function cancelDraftRows(handle: Db | Tx, draftIds: readonly string[], reason: string): Promise<string[]> {
  const ids = [...new Set(draftIds)];
  if (ids.length === 0) return [];
  const rows = await handle
    .update(agentOutbox)
    .set({ status: 'cancelled', lastError: reason.slice(0, 500) })
    .where(and(inArray(agentOutbox.draftId, ids), inArray(agentOutbox.status, [...OUTBOX_WAITING])))
    .returning({ draftId: agentOutbox.draftId });
  return draftsOf(rows);
}

/** Each draft's outbox rows read as ONE send (`turnSend`): where the turn stands, and how many of its parts went. */
export async function outboxTurnsFor(
  draftIds: readonly string[],
  handle: Db | Tx = db,
): Promise<Map<string, TurnSend<OutboxPartRow>>> {
  const ids = [...new Set(draftIds)];
  const out = new Map<string, TurnSend<OutboxPartRow>>();
  if (ids.length === 0) return out;
  const rows: OutboxPartRow[] = await handle.select(outboxPartColumns).from(agentOutbox).where(inArray(agentOutbox.draftId, ids));
  const byDraft = new Map<string, OutboxPartRow[]>();
  for (const r of wordsOnly(rows)) {
    const list = byDraft.get(r.draftId);
    if (list) list.push(r);
    else byDraft.set(r.draftId, [r]);
  }
  for (const [id, list] of byDraft) {
    const turn = turnSend(list);
    if (turn) out.set(id, turn);
  }
  return out;
}

/** The one draft's turn, or null when nothing of it was approved. */
export async function outboxTurnFor(draftId: string, handle: Db | Tx = db): Promise<TurnSend<OutboxPartRow> | null> {
  return (await outboxTurnsFor([draftId], handle)).get(draftId) ?? null;
}

/**
 * A turn as the ONE row its single-row readers keep drawing — the head's row with the turn's status, «read» and
 * counts (`turnRowFields`): the card's status line («1/3 yuborildi»), the page's waiting reply and its ✖, «o'zi
 * yuborish»'s ❌ and its prefix. Before parts each of them read `[o] = … where draft_id = …`, which on a turn of three
 * is whichever row postgres hands back first.
 */
export type OutboxTurnRow = OutboxPartRow &
  Pick<TurnRowFields, 'partsSent' | 'partsOf'> & {
    /** When Telegram took the last part that went (null: none did) — the head's own `sentAt` is null mid-turn. */
    lastSentAt: Date | null;
  };

export function turnRowOf(turn: TurnSend<OutboxPartRow>): OutboxTurnRow {
  return { ...turn.head, ...turnRowFields(turn), lastSentAt: turn.lastSent?.sentAt ?? null };
}

/** Each draft's turn as one row (`turnRowOf`) — drafts with nothing approved are absent. */
export async function outboxTurnRowsFor(draftIds: readonly string[], handle: Db | Tx = db): Promise<Map<string, OutboxTurnRow>> {
  const turns = await outboxTurnsFor(draftIds, handle);
  return new Map([...turns].map(([id, turn]) => [id, turnRowOf(turn)] as const));
}

/** The one draft's turn as one row, or null when nothing of it was approved. */
export async function outboxTurnRowFor(draftId: string, handle: Db | Tx = db): Promise<OutboxTurnRow | null> {
  return (await outboxTurnRowsFor([draftId], handle)).get(draftId) ?? null;
}

/**
 * `turnSend`'s status in SQL — for the readers that take a draft's reply in the statement that reads the draft (a
 * stats row, a panel count), where a JOIN on `draft_id` would now count a turn of three three times: the status of
 * the turn's head (its first part not sent; every part sent → the last), a `parked` head read as `agent`, NULL with
 * nothing approved. One home with `turnSend` (#513) — `tests/integration/agent-parts.integration.test.ts` holds the
 * two against each other on every order.
 *
 * `draftId` is SQL and never a drizzle column, on purpose: a column would sit at the top level of this subquery, and
 * where the subquery is itself a FIELD of a single-table select drizzle writes such a column bare (#128) —
 * `agentDrafts.id` would read `"id"`, inside this subquery agent_outbox's own `id`, and every turn would answer NULL
 * with no error anywhere. Pass the table-qualified form — `${agentDrafts}.id` inside `sql` — or, in hand-written SQL
 * that names the draft by an alias, the alias's (`sql.raw('d.id')`); a column is a compile error.
 */
export function turnStatusSql(draftId: SQL): SQL<string | null> {
  return sql<string | null>`(SELECT CASE WHEN h.status = 'parked' THEN 'agent' ELSE h.status END
      FROM agent_outbox h
     WHERE h.draft_id = ${draftId} AND ${wordsOnlySql(sql.raw('h'))}
     ORDER BY (h.status = 'sent'), CASE WHEN h.status = 'sent' THEN -${partNoOf('h')} ELSE ${partNoOf('h')} END
     LIMIT 1)`;
}

/** Some part of the draft's turn went (`TurnSend.sent > 0`) — `turnStatusSql`'s companion, `draftId` as there (#128). */
export function turnPartSentSql(draftId: SQL): SQL<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM agent_outbox s WHERE s.draft_id = ${draftId} AND s.status = 'sent' AND ${wordsOnlySql(sql.raw('s'))})`;
}

/**
 * The turn REACHED the customer — the panel's `deliveryOf` 'sent' (web-page.ts) in SQL: every part `sent`, or the turn
 * ended unsent (a door, a newer line of the customer's) after some part went — the customer has the machine's words,
 * and its card says «🤖 O‘zi yuborildi» (auto-card `autoPressedPrefix`). A turn still on its way, one Telegram's answer
 * was lost for (`unknown`), or one with nothing approved did not: false, never NULL. The panel's «O‘zi yubordi» count
 * and the morning line's «went» both ask it (#513). `draftId` as `turnStatusSql`'s (#128).
 */
export function turnReachedSql(draftId: SQL): SQL<boolean> {
  const turn = turnStatusSql(draftId);
  return sql<boolean>`coalesce(${turn} = 'sent' OR (${turn} NOT IN ('unknown', 'agent', 'sending') AND ${turnPartSentSql(draftId)}), false)`;
}

/**
 * The words of a draft's turn as ONE text — its parts in order, joined as the reply was written (`PART_JOIN`): with
 * `sentOnly`, only the parts that WENT (the text the customer has), else every part. NULL when there is none. For the
 * readers that show «what we said» in the statement that reads the draft — the evening sample's reply — where the
 * single row they read before parts is now one part. A reader that finds our words IN THE CHAT reads each part on its
 * own instead (each is its own line there): our last quote's echoes (`lastQuoteFor`). `draftId` as `turnStatusSql`'s (#128).
 */
export function turnTextSql(draftId: SQL, opts: { sentOnly: boolean }): SQL<string | null> {
  return sql<string | null>`(SELECT string_agg(t.body, ${PART_JOIN} ORDER BY ${partNoOf('t')})
      FROM agent_outbox t
     WHERE t.draft_id = ${draftId} AND ${wordsOnlySql(sql.raw('t'))}${opts.sentOnly ? sql` AND t.status = 'sent'` : sql``})`;
}

/**
 * A turn the approval writes as one outbox row PER PART (`insertTurnRows`) where 0159 is there: more than one message,
 * or a part the code wrote (its `part_kind` is what the send step and the readers ask). One prose part is ONE row,
 * written exactly as every reply before 1b.
 */
export function rowPerPart(parts: readonly TurnPart[]): boolean {
  return parts.length > 1 || parts.some((part) => part.kind !== 'prose');
}

/**
 * The messages a turn costs the day's ceiling — the outbox rows its approval writes: one per part where 0159 is there
 * (`engineReady`), one row with the joined text one migration behind or for a single prose part. The ✅'s
 * `budget_spent` (decide.ts) and the gate's, counted before the hold (auto-send `autoFactsFor`), both ask it (#513): a
 * turn of three needs three sends left — refused whole, never two sent and the third held by a cap the ✅ could read.
 */
export function turnMessages(parts: readonly TurnPart[], engineReady: boolean): number {
  return engineReady && rowPerPart(parts) ? parts.length : 1;
}

/**
 * A positive 63-bit random id — Telegram's dedup key, minted ONCE per outbox row (ban-5): the approval's (decide.ts)
 * and the holding line's (holding.ts) — every writer of `agent_outbox.random_id` mints here.
 */
export function mintRandomId(): bigint {
  const b = randomBytes(8);
  b[0] = b[0]! & 0x7f;
  const v = b.readBigInt64BE(0);
  return v === 0n ? 1n : v;
}

/** What every row of one approved turn shares — the approval's own fields (decide.ts). */
export interface TurnRowsBase {
  draftId: string;
  managerUserId: string;
  peerId: bigint;
  clientId: string | null;
  leadId: string | null;
  answersTgMessageId: bigint;
  queuedBy: string;
  queuedAt: Date;
  nextStepAt: Date;
  /** The night hold's morning (his Q14 ⭐) — NULL when the turn goes at once. */
  releaseAt: Date | null;
}

/**
 * One outbox row per part of an approved turn (plan §4.1), written inside the approval's own transaction: part 1
 * exactly as every reply was queued before parts — `agent`, at `verify`, due at the send clock — and parts 2… born
 * `parked`, which no claim takes (`dueAgentRow` asks for `agent`): each waits for the part before it to be SENT
 * (`releaseNextPart`). Never `agent` with a far clock — a clock is a guess about when part 1 will have gone, and a
 * guess that runs out sends part 2 first.
 *
 * Raw SQL, because the three part columns are SQL-only (0159). `part_kind` is BOUND from the code's closed list, never
 * a literal in the statement (`tests/unit/agent-engine-reserved.test.ts` counts this writer); a `block` carries its
 * reference (`block_ref`, re-checked at its send — 1c), every other part none. Every row its own Telegram dedup key
 * (`random_id` UNIQUE): `mint` is the approval's own `mintRandomId`. An empty part is no message and is not written;
 * the rest are numbered from 1 with no hole. Returns the rows' ids in part order.
 */
export async function insertTurnRows(
  tx: Tx,
  base: TurnRowsBase,
  parts: readonly TurnPart[],
  mint: () => bigint,
): Promise<string[]> {
  const going = parts.map((part) => ({ ...part, body: part.body.trim() })).filter((part) => part.body !== '');
  const ids: string[] = [];
  for (const [i, part] of going.entries()) {
    const id = uuidv7();
    const kind: PartKind = parsePartKind(part.kind);
    const blockRef = kind === 'block' && part.blockRef ? JSON.stringify(part.blockRef) : null;
    await tx.execute(sql`
      INSERT INTO agent_outbox
        (id, draft_id, manager_user_id, peer_id, client_id, lead_id, body, random_id, answers_tg_message_id,
         status, step, next_step_at, queued_by, queued_at, release_at, part_no, part_kind, block_ref)
      VALUES
        (${id}::uuid, ${base.draftId}::uuid, ${base.managerUserId}::uuid, ${String(base.peerId)}::bigint,
         ${base.clientId}::uuid, ${base.leadId}::uuid, ${part.body}, ${String(mint())}::bigint,
         ${String(base.answersTgMessageId)}::bigint, ${i === 0 ? 'agent' : 'parked'}, 'verify',
         ${base.nextStepAt.toISOString()}::timestamptz, ${base.queuedBy}::uuid, ${base.queuedAt.toISOString()}::timestamptz,
         ${base.releaseAt ? base.releaseAt.toISOString() : null}::timestamptz, ${i + 1}, ${kind}, ${blockRef}::jsonb)`);
    ids.push(id);
  }
  return ids;
}

/** How long after the reply's last message its PDF may still follow at once — later, it goes by the night rule afresh. */
const FILE_FOLLOWS_MS = 10 * 60_000;

export type FileRowOutcome = { id: string } | { skipped: 'already' | 'turn_ended' | 'no_room' };

/**
 * The offer's PDF, queued behind the reply that told its price (stage 4, P3) — the reply's draft gains one more row,
 * after its last. Asked by the after-sent job, so part of the reply has already gone; where the rest stands decides:
 *
 *   - a later message is still on its way → born `parked`, and the send of that message releases it (`releaseNextPart`);
 *   - everything went → `agent`, read already. A reply that has just gone is a conversation still running, so the PDF
 *     finishes it (`typing`, `step_claimed_at` set); one that went a while ago — a job that ran late — starts from
 *     `verify`, so the night rule is asked as of now;
 *   - the reply ended on the way (a door, a newer line, an answer that was lost) → no PDF: what stopped the words
 *     stops their paper.
 *
 * ONE per draft, however often the job runs. The reply's rows are locked first and in order, so the listener's «sent»
 * of the last message either happened before this look (and the row is born going) or waits for this commit and then
 * finds the row to release.
 */
export async function insertFileRow(
  tx: Tx,
  input: { id: string; draftId: string; ref: FileRef; caption: string; now: Date; delayMs: number },
  mint: () => bigint,
): Promise<FileRowOutcome> {
  const rows: OutboxPartRow[] = await tx
    .select(outboxPartColumns)
    .from(agentOutbox)
    .where(eq(agentOutbox.draftId, input.draftId))
    .orderBy(partNoSql(), agentOutbox.id)
    .for('update');
  if (rows.some((r) => r.partKind === 'file')) return { skipped: 'already' };
  const last = rows.at(-1);
  if (!last || rows.some((r) => r.status !== 'sent' && !(OUTBOX_UNSETTLED as readonly string[]).includes(r.status))) {
    return { skipped: 'turn_ended' };
  }
  if (last.partNo >= OUTBOX_PARTS_MAX) return { skipped: 'no_room' };
  const gone = last.status === 'sent';
  const sentAt = last.sentAt ?? input.now;
  const follows = gone && input.now.getTime() - sentAt.getTime() < FILE_FOLLOWS_MS;
  const kind: PartKind = 'file';
  await tx.execute(sql`
    INSERT INTO agent_outbox
      (id, draft_id, manager_user_id, peer_id, client_id, lead_id, body, random_id, answers_tg_message_id,
       status, step, read_done, next_step_at, step_claimed_at, queued_by, queued_at, release_at, part_no, part_kind, block_ref)
    SELECT ${input.id}::uuid, l.draft_id, l.manager_user_id, l.peer_id, l.client_id, l.lead_id, ${input.caption},
           ${String(mint())}::bigint, l.answers_tg_message_id, ${gone ? 'agent' : 'parked'}, ${follows ? 'typing' : 'verify'},
           ${gone}, ${new Date(input.now.getTime() + input.delayMs).toISOString()}::timestamptz,
           ${follows ? input.now.toISOString() : null}::timestamptz, l.queued_by, l.queued_at,
           greatest(l.release_at, l.sent_at), ${last.partNo + 1}, ${kind}, ${JSON.stringify(input.ref)}::jsonb
      FROM agent_outbox l WHERE l.id = ${last.id}::uuid`);
  return { id: input.id };
}

/** The raw fragment for an alias in hand-written SQL — `partNoOf('o')` → the part `o` is. */
export function partNoOf(alias: string): SQL<number> {
  return partNoSql(sql.raw(alias));
}

/**
 * Part k went: release part k+1 — `parked` → `agent`, at `typing` and already read (the customer's lines were read by
 * part 1; a second read is a second «read» tick on nothing), due `delayMs` after the send. Compare-and-set on BOTH rows:
 * the sent row must be `sent` and the next one still `parked`, so a door that stopped the turn meanwhile wins.
 *
 * `step_claimed_at` is the release instant: the choreography is still running — the customer saw part 1 a second
 * ago — so the night rule lets it finish (`finishingChoreography`, send-step.ts), exactly as it lets part 1's own
 * «typing…» finish. `release_at` is floored at the send of the part before: the approval's age («approval_too_old»)
 * counts from the latest of the press, the night hold and the moment the turn last moved. Called inside the write that
 * marks part k sent (outbox-store `applyAgentOutcome`); returns the released row's id, or null when there is none.
 */
export async function releaseNextPart(handle: Db | Tx, sentRowId: string, now: Date, delayMs: number): Promise<string | null> {
  const at = now.toISOString();
  const rows = await handle.execute<{ id: string }>(sql`
    UPDATE agent_outbox n
       SET status = 'agent', step = 'typing', read_done = true, typing_count = 0,
           next_step_at = ${at}::timestamptz + ${Math.max(0, Math.round(delayMs))} * interval '1 millisecond',
           step_claimed_at = ${at}::timestamptz,
           release_at = greatest(n.release_at, p.sent_at)
      FROM agent_outbox p
     WHERE p.id = ${sentRowId}::uuid AND p.status = 'sent'
       AND n.draft_id = p.draft_id AND n.status = 'parked'
       AND ${partNoOf('n')} = ${partNoOf('p')} + 1
    RETURNING n.id::text AS id`);
  return rows[0]?.id ?? null;
}

/**
 * A part ended UNSENT (cancelled, failed, unknown): the turn ends with it — every part still behind it (`parked`) is
 * cancelled `part_cancelled`. Every parked row of the draft is behind the one that just ended: a turn has one row on
 * its way at a time. Called inside the outcome's own write; returns how many parts it stopped.
 */
export async function cancelLaterParts(handle: Db | Tx, draftId: string): Promise<number> {
  const rows = await handle
    .update(agentOutbox)
    .set({ status: 'cancelled', lastError: 'part_cancelled' })
    .where(and(sql`${agentOutbox.draftId} = ${draftId}::uuid`, inArray(agentOutbox.status, ['parked'])))
    .returning({ id: agentOutbox.id });
  return rows.length;
}

/**
 * The sweep's net for turns a listener left half-moved (jobs.ts step 7c). The listener moves a turn inside the write
 * that settles each part, so with today's listener neither case below exists; they are what a listener built BEFORE
 * parts leaves behind it — it sends part 1 of a turn the new approval wrote and knows nothing of part 2:
 *
 *   - a part behind one that ended UNSENT (cancelled, failed, expired, unknown) — anywhere earlier in its turn — is
 *     cancelled `part_cancelled`, as `cancelLaterParts` would have;
 *   - a part whose predecessor was SENT is released — but as a new reply, from `verify`: its live head read afresh,
 *     the night rule and the approval's age (floored at that send) asked as of now. Not at `typing`: the
 *     choreography it would «finish» ended with that send, perhaps hours ago. It is released READ all the same, as
 *     `releaseNextPart` releases one and as the night hold keeps one: part 1 read the customer's lines and reached
 *     them, so the take-back that is for a reply of which nothing has gone (web-thread `cancellable`, auto-card
 *     `autoTakeBackable`) does not stop it — released unread, its own row drew a ✖ that ended a turn half-sent
 *     while the card's ❌ over the same turn said «kech».
 *
 * Returns the drafts it moved, so their cards are redrawn.
 */
export async function partsNet(now: Date, handle: Db | Tx = db): Promise<{ released: string[]; cancelled: string[] }> {
  const at = now.toISOString();
  const cancelled = await handle.execute<{ draft_id: string }>(sql`
    UPDATE agent_outbox n SET status = 'cancelled', last_error = 'part_cancelled'
     WHERE n.status = 'parked'
       AND EXISTS (SELECT 1 FROM agent_outbox p
                    WHERE p.draft_id = n.draft_id AND ${partNoOf('p')} < ${partNoOf('n')}
                      AND p.status IN ('cancelled', 'failed', 'expired', 'unknown'))
    RETURNING n.draft_id::text AS draft_id`);
  const released = await handle.execute<{ draft_id: string }>(sql`
    UPDATE agent_outbox n
       SET status = 'agent', step = 'verify', read_done = true, typing_count = 0,
           next_step_at = ${at}::timestamptz, step_claimed_at = NULL,
           release_at = greatest(n.release_at, p.sent_at)
      FROM agent_outbox p
     WHERE n.status = 'parked' AND p.draft_id = n.draft_id AND p.status = 'sent'
       AND ${partNoOf('n')} = ${partNoOf('p')} + 1
    RETURNING n.draft_id::text AS draft_id`);
  return {
    released: [...new Set(released.map((r) => r.draft_id))],
    cancelled: [...new Set(cancelled.map((r) => r.draft_id))],
  };
}

/**
 * When the reply that sent this message BEGAN: its first message's time — a reply of two or three is one thing said, and
 * whoever answers it answers from the first of them on (eligibility `lastTurnAt`). Null when no reply of ours sent it.
 */
export async function turnBeganAt(
  chat: { managerUserId: string; peerId: bigint },
  tgMessageId: bigint | null,
  handle: Db | Tx = db,
): Promise<Date | null> {
  if (tgMessageId === null) return null;
  const [row] = await handle.execute<{ ms: string | number | null }>(sql`
    SELECT (extract(epoch FROM min(f.sent_at)) * 1000)::bigint AS ms
      FROM agent_outbox f
     WHERE f.status = 'sent' AND f.draft_id IN (
       SELECT o.draft_id FROM agent_outbox o
        WHERE o.manager_user_id = ${chat.managerUserId}::uuid AND o.peer_id = ${chat.peerId.toString()}::bigint
          AND o.tg_message_id = ${tgMessageId.toString()}::bigint)`);
  return row?.ms == null ? null : new Date(Number(row.ms));
}

/**
 * «An OLDER reply of this row's chat is about to go»: its first message waits for a place in the hour, a gap, the network.
 * Not one held for a morning (`release_at` still ahead), nor one that will not move for hours — the day's cap, a flood:
 * the day's cap raised at noon would else leave the chat silent behind it until midnight. `agent` alone on purpose — a
 * turn that has not begun is where its first message is, and one that has begun is in flight already (`dueAgentRow` asks
 * that first).
 */
export function olderReplyWaitsSql(now: Date): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM agent_outbox older
     WHERE older.manager_user_id = ${agentOutbox}.manager_user_id AND older.peer_id = ${agentOutbox}.peer_id
       AND older.status = 'agent' AND older.draft_id <> ${agentOutbox}.draft_id AND older.queued_at < ${agentOutbox}.queued_at
       AND (older.release_at IS NULL OR older.release_at <= ${now.toISOString()}::timestamptz)
       AND older.next_step_at <= ${now.toISOString()}::timestamptz + interval '10 minutes')`;
}
