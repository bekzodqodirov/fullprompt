import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { agentConversations, agentRuns, agentTakeovers, leads, notifications, users } from '../../platform/db/schema';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { kickTelegramDrain, queueStaffTelegram } from '../../platform/notifications/staff';
import { readAgentRouting, readAgentTakeoverAsk, readAgentWorkTime } from '../../platform/settings/service';
import { agentInboxReady, agentInboxReadyOn, agentRunning, readAgentConfig } from './config';
import { AGENT_LIMITS, HUMAN_TAKEOVER_HOURS } from './limits';
import { personWroteSince, personWroteSinceAt } from './person-wrote';
import { editAgentCopies, PURGED_CARD_TEXT, type AgentCopy } from './purge';
import { JOB_AGENT_INBOUND, nextRedraftAttempt, type AgentInboundJob } from './queues';
import { maySpeakForSeat, seatSpeakers } from './speakers';
import { workMinutesBetween } from './work-clock';

/**
 * WHO holds a chat with 🙋, until when, and how it came back to the AI (stage 3a P5, `agent_takeovers`). The ONE writer
 * of that table — the purge alone may delete from it.
 *
 * `agent_conversations.human_until` stays what every reader of 1b asks («may the machine speak now»): the ledger is
 * written beside it, from the same clock, in the same transaction. A press on a card carries the LEDGER ROW's id and
 * acts only while that row is the chat's newest, nobody has returned it and `human_until` still says what the row
 * says (L16): a card stays in a chat for days, and a colleague's newer 🙋 must not be undone by an old button.
 *
 * What lives where: the ledger, «🤖 AI davom etsin» and «🙋 Yana 24 soat» follow the ROWS, whatever the routing setting
 * says now — a card already sent is answered. What is CREATED — the card that stays with the taker, and the question
 * when the 24 hours end — only under `agent_routing = 'topics'` (R2): `pair` is stage 1b exactly, the chat simply
 * becomes the AI's again when the time runs out.
 */

/** Working minutes the question «AI davom ettirsinmi?» waits before the AI goes on by itself. */
export const TAKEOVER_ASK_WAIT_MIN = 10;

/**
 * How long after its end a take-over nobody was asked about still holds the chat. Without a bound, the routing switched
 * on in March would ask about a chat somebody took in January and the AI has been answering since.
 */
export const TAKEOVER_ASK_HORIZON_MS = 7 * 24 * 60 * 60_000;

/** The return note's stored length (`agent_takeovers_note_check`). */
export const RETURN_NOTE_MAX = 300;

/** How long that note is read by the runs: it is about the conversation it was written in, not about next month's. */
export const RETURN_NOTE_DAYS = 7;

export type TakeoverRow = typeof agentTakeovers.$inferSelect;

export interface ChatKey {
  managerUserId: string;
  peerId: bigint;
}

const chatIs = (chat: ChatKey) => and(eq(agentTakeovers.managerUserId, chat.managerUserId), eq(agentTakeovers.peerId, chat.peerId));

/**
 * The chat's take-over as it stands: its NEWEST row and no other. A 🙋 pressed twice leaves two rows, and once the newest
 * is given back the older one has nothing to say — «the newest un-returned row» would take the chat away again.
 */
export async function newestTakeover(chat: ChatKey, handle: Db | Tx): Promise<TakeoverRow | null> {
  const [row] = await handle.select().from(agentTakeovers).where(chatIs(chat)).orderBy(desc(agentTakeovers.takenAt), desc(agentTakeovers.id)).limit(1);
  return row ?? null;
}

/** 🙋 pressed: its row, in the press's own transaction (decide `takeChatInTx`). Null one migration behind. */
export async function recordTakeoverInTx(
  tx: Tx,
  input: ChatKey & { takenBy: string; caseId: string | null; takenAt: Date; until: Date },
): Promise<string | null> {
  if (!(await agentInboxReadyOn(tx))) return null;
  const [row] = await tx
    .insert(agentTakeovers)
    .values({
      managerUserId: input.managerUserId,
      peerId: input.peerId,
      caseId: input.caseId,
      takenBy: input.takenBy,
      takenAt: input.takenAt,
      until: input.until,
    })
    .returning({ id: agentTakeovers.id });
  return row?.id ?? null;
}

/** Whether the end of a take-over is asked about at all: the tables, the routing, his own switch. On the pool (#714). */
export async function takeoverAskOn(): Promise<boolean> {
  return (await agentInboxReady()) && (await readAgentRouting()) === 'topics' && (await readAgentTakeoverAsk());
}

/**
 * Its 24 hours are over and nobody has said whether the AI may go on: the chat is still his. Not once the AI has spoken
 * in it since — that chat went back by itself (the routing was `pair` then), and a question about it would be false.
 */
const overdueSql = (now: Date) => sql`t.returned_at IS NULL
   AND t.until <= ${now.toISOString()}::timestamptz
   AND t.until > ${new Date(now.getTime() - TAKEOVER_ASK_HORIZON_MS).toISOString()}::timestamptz
   AND NOT EXISTS (SELECT 1 FROM agent_takeovers x
                    WHERE x.manager_user_id = t.manager_user_id AND x.peer_id = t.peer_id
                      AND (x.taken_at, x.id) > (t.taken_at, t.id))
   AND NOT EXISTS (SELECT 1 FROM agent_outbox o
                    WHERE o.manager_user_id = t.manager_user_id AND o.peer_id = t.peer_id
                      AND o.status = 'sent' AND o.sent_at > t.until)`;

/**
 * The customer spoke last, and after the 🙋. `askOne` asks this again with its exact reading (flags, a person's own
 * line); here it only keeps the fifty places for chats that CAN be asked about: a chat gone quiet stays overdue for a
 * week, and fifty of them stood in front of the one whose customer was waiting.
 */
const owedLineSql = sql`EXISTS (SELECT 1 FROM tg_messages m
                    WHERE m.manager_user_id = t.manager_user_id AND m.peer_id = t.peer_id
                      AND m.direction = 'in' AND m.sent_at > t.taken_at
                      AND NOT EXISTS (SELECT 1 FROM tg_messages o
                                       WHERE o.manager_user_id = m.manager_user_id AND o.peer_id = m.peer_id
                                         AND o.direction = 'out' AND o.sent_at > m.sent_at
                                         AND NOT EXISTS (SELECT 1 FROM tg_message_flags f WHERE f.message_id = o.id
                                                          AND (f.deleted_at IS NOT NULL OR f.auto_sent))))`;

/** Does the chat wait for that answer now? The run stands down (`human_active`), and so does the liveness alarm. */
export async function takeoverAwaitsAnswer(chat: ChatKey, now: Date): Promise<boolean> {
  if (!(await takeoverAskOn())) return false;
  const [row] = await db.execute<{ id: string }>(sql`
    SELECT t.id::text AS id FROM agent_takeovers t
     WHERE t.manager_user_id = ${chat.managerUserId}::uuid AND t.peer_id = ${String(chat.peerId)}::bigint AND ${overdueSql(now)}
     LIMIT 1`);
  return row !== undefined;
}

/**
 * The account's chats a person holds: taken and not yet over, or over with the question to him still open — the alarm
 * «AI javob bermayapti» stands down for both (P6-1). Under `pair` none: 1b's alarm is exactly 1b's.
 */
export async function chatsHeldByPeople(managerUserId: string, now: Date): Promise<Set<string>> {
  if (!(await agentInboxReady()) || (await readAgentRouting()) !== 'topics') return new Set();
  const asks = await readAgentTakeoverAsk();
  const rows = await db.execute<{ peer_id: string }>(sql`
    SELECT t.peer_id::text AS peer_id FROM agent_takeovers t
     WHERE t.manager_user_id = ${managerUserId}::uuid
       AND ((t.returned_at IS NULL AND t.until > ${now.toISOString()}::timestamptz
             AND NOT EXISTS (SELECT 1 FROM agent_takeovers x
                              WHERE x.manager_user_id = t.manager_user_id AND x.peer_id = t.peer_id
                                AND (x.taken_at, x.id) > (t.taken_at, t.id)))
            ${asks ? sql`OR (${overdueSql(now)})` : sql``})`);
  return new Set([...rows].map((r) => r.peer_id));
}

/**
 * When a person gave the chat back, if the newest take-over was given back — the lines he wrote BEFORE that are not him
 * talking now (P5-5): he wrote «keling, tugatdik» and pressed «AI davom etsin», and the pause after his own words would
 * keep the AI out of the chat he has just handed it.
 */
export async function chatReturnedAt(chat: ChatKey): Promise<Date | null> {
  if (!(await agentInboxReady())) return null;
  return (await newestTakeover(chat, db))?.returnedAt ?? null;
}

/** The note a person left when he gave the chat back, while that return is the chat's newest word. */
export async function returnNoteOf(chat: ChatKey): Promise<string | null> {
  if (!(await agentInboxReady())) return null;
  const row = await newestTakeover(chat, db);
  if (!row?.returnedAt || Date.now() - row.returnedAt.getTime() > RETURN_NOTE_DAYS * 24 * 60 * 60_000) return null;
  return row.returnNote;
}

// ── the customer's last line, answered ──────────────────────────────────────────

export type LastLineAnswer =
  /** One inbound run queued for it. */
  | 'queued'
  /** Our side spoke last, or a person has answered it: nothing is owed. */
  | 'none'
  /** Older than the reply window: a machine's answer to yesterday's question is worse than a word to the pair. */
  | 'too_old'
  /** The line's redraft slots are spent. */
  | 'spent';

/** The customer's line that stands last in the chat with nobody of ours having answered it, or null. */
async function waitingLine(chat: ChatKey): Promise<{ managerUserId: string; peerId: bigint; tgMessageId: bigint; at: Date } | null> {
  const [newest] = await db.execute<{ tg: string; at_ms: number; direction: string }>(sql`
    SELECT m.tg_message_id::text AS tg, (extract(epoch FROM m.sent_at) * 1000)::float8 AS at_ms, m.direction
      FROM tg_messages m
     WHERE m.manager_user_id = ${chat.managerUserId}::uuid AND m.peer_id = ${String(chat.peerId)}::bigint
       AND NOT EXISTS (SELECT 1 FROM tg_message_flags f WHERE f.message_id = m.id AND (f.deleted_at IS NOT NULL OR f.auto_sent))
     ORDER BY m.sent_at DESC, m.tg_message_id DESC
     LIMIT 1`);
  if (!newest || newest.direction !== 'in') return null;
  const line = { managerUserId: chat.managerUserId, peerId: chat.peerId, tgMessageId: BigInt(newest.tg), at: new Date(Number(newest.at_ms)) };
  return (await personWroteSince(line, db)) ? null : line;
}

/**
 * The chat is the AI's again: ONE inbound run for the customer's newest line, if it is still unanswered. Nothing else
 * would ask — the line was refused `human_active` when it came, and no later event names it.
 */
export async function answerLastLine(chat: ChatKey, now: Date): Promise<LastLineAnswer> {
  const line = await waitingLine(chat);
  if (!line) return 'none';
  if (now.getTime() - line.at.getTime() > AGENT_LIMITS.anchorMaxAgeMs) return 'too_old';
  const runs = await db
    .select({ attempt: agentRuns.attempt })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.managerUserId, chat.managerUserId),
        eq(agentRuns.peerId, chat.peerId),
        eq(agentRuns.trigger, 'inbound'),
        eq(agentRuns.anchorTgMessageId, line.tgMessageId),
      ),
    );
  // An ask of its own, as a press's is: the first look already has its row, and the same slot would be a `duplicate`.
  const attempt = nextRedraftAttempt(runs.map((r) => r.attempt));
  if (attempt === null) return 'spent';
  const job: AgentInboundJob = {
    managerUserId: chat.managerUserId,
    peerId: String(chat.peerId),
    anchorTgMessageId: String(line.tgMessageId),
    attempt,
    origin: 'redraft',
  };
  await enqueue(JOB_AGENT_INBOUND, job, { retryLimit: 0, startAfter: 1 });
  return 'queued';
}

// ── giving back, and keeping ────────────────────────────────────────────────────

export type ReturnRefusal = 'not_ready' | 'not_found' | 'not_allowed' | 'returned' | 'moved';

export type ReturnResult = { ok: true; line: LastLineAnswer } | { ok: false; code: ReturnRefusal; heldBy?: string };

/** The row the press names, locked and judged against the chat as it stands (L16). The chat's row first, as 🙋 takes it. */
async function lockStanding(tx: Tx, id: string): Promise<{ row: TakeoverRow } | { code: 'not_found' | 'returned' | 'moved'; heldBy?: string }> {
  const [seen] = await tx.select().from(agentTakeovers).where(eq(agentTakeovers.id, id));
  if (!seen) return { code: 'not_found' };
  const [conv] = await tx
    .select({ humanUntil: agentConversations.humanUntil })
    .from(agentConversations)
    .where(and(eq(agentConversations.managerUserId, seen.managerUserId), eq(agentConversations.peerId, seen.peerId)))
    .for('update');
  const newest = await newestTakeover(seen, tx);
  if (!newest) return { code: 'not_found' };
  if (newest.id !== seen.id) return newest.returnedAt ? { code: 'returned' } : { code: 'moved', heldBy: newest.takenBy };
  if (newest.returnedAt) return { code: 'returned' };
  if (conv?.humanUntil?.getTime() !== newest.until.getTime()) return { code: 'moved', heldBy: newest.takenBy };
  return { row: newest };
}

async function returnInTx(tx: Tx, row: TakeoverRow, by: string, now: Date, note: string | null, ctx: AuditContext, how: 'person' | 'silence'): Promise<void> {
  await tx
    .update(agentConversations)
    .set({ humanUntil: null, updatedAt: now })
    .where(and(eq(agentConversations.managerUserId, row.managerUserId), eq(agentConversations.peerId, row.peerId)));
  await tx.update(agentTakeovers).set({ returnedAt: now, returnedBy: by, returnNote: note }).where(eq(agentTakeovers.id, row.id));
  await writeAudit(tx, ctx, {
    entityType: 'agent_takeover',
    entityId: row.id,
    action: 'update',
    before: { takenBy: row.takenBy, until: row.until.toISOString() },
    // The note is a person's sentence about a customer: its presence is recorded, never its words.
    after: { returned: how, ...(note ? { note: true } : {}) },
  });
}

/** «🤖 AI davom etsin»: the chat is the AI's from this second, and the customer's last line is answered. */
export async function giveBack(actorId: string, id: string, now: Date, note: string | null = null): Promise<ReturnResult> {
  if (!(await agentInboxReady())) return { ok: false, code: 'not_ready' };
  const [row] = await db.select().from(agentTakeovers).where(eq(agentTakeovers.id, id));
  if (!row) return { ok: false, code: 'not_found' };
  if (!(await maySpeakForSeat(actorId, row.managerUserId))) return { ok: false, code: 'not_allowed' };
  const kept = note?.trim() ? [...note.trim()].slice(0, RETURN_NOTE_MAX).join('') : null;
  const out = await db.transaction(async (tx) => {
    const standing = await lockStanding(tx, id);
    if ('code' in standing) return standing;
    await returnInTx(tx, standing.row, actorId, now, kept, { actorId }, 'person');
    return null;
  });
  if (out) return { ok: false, ...out };
  await redrawTakeoverCards(id, '🤖 Suhbat AI’ga qaytdi.');
  return { ok: true, line: await answerAndTell(row, now) };
}

/** «🙋 Yana 24 soat», on the question: another day from the press. A second press of the same card changes nothing. */
export async function holdLonger(actorId: string, id: string, now: Date): Promise<{ ok: true } | { ok: false; code: ReturnRefusal; heldBy?: string }> {
  if (!(await agentInboxReady())) return { ok: false, code: 'not_ready' };
  const [row] = await db.select().from(agentTakeovers).where(eq(agentTakeovers.id, id));
  if (!row) return { ok: false, code: 'not_found' };
  if (!(await maySpeakForSeat(actorId, row.managerUserId))) return { ok: false, code: 'not_allowed' };
  const until = new Date(now.getTime() + HUMAN_TAKEOVER_HOURS * 3_600_000);
  const out = await db.transaction(async (tx) => {
    const standing = await lockStanding(tx, id);
    if ('code' in standing) return standing;
    // Not asked, or already kept: the first press answered this question.
    if (standing.row.askedAt === null) return { code: 'moved' as const, heldBy: standing.row.takenBy };
    await tx
      .update(agentConversations)
      .set({ humanUntil: until, updatedAt: now })
      .where(and(eq(agentConversations.managerUserId, row.managerUserId), eq(agentConversations.peerId, row.peerId)));
    await tx.update(agentTakeovers).set({ until, askedAt: null }).where(eq(agentTakeovers.id, id));
    await writeAudit(tx, { actorId }, {
      entityType: 'agent_takeover',
      entityId: id,
      action: 'update',
      before: { until: standing.row.until.toISOString() },
      after: { until: until.toISOString() },
    });
    return null;
  });
  if (out) return { ok: false, ...out };
  await redrawTakeoverCards(id, '🙋 Suhbat yana 24 soat odamda.', 'ask');
  return { ok: true };
}

/** The run queued, and the pair told when the line is past answering. Never a reason for the return itself to fail. */
async function answerAndTell(chat: ChatKey, now: Date): Promise<LastLineAnswer> {
  try {
    const line = await answerLastLine(chat, now);
    if (line === 'too_old' || line === 'spent') await tellUnanswered(chat, now);
    return line;
  } catch (err) {
    logger.error({ err, peer: String(chat.peerId) }, '[agent] chat given back, its last line not asked');
    return 'none';
  }
}

async function tellUnanswered(chat: ChatKey, now: Date): Promise<void> {
  const who = await chatWho(chat);
  const { sendSignal } = await import('./signals');
  await sendSignal(
    {
      topic: 'supervisor',
      ...chat,
      clientId: who.clientId,
      leadId: who.leadId,
      facts: { why: 'returned_late' },
      dedupeKey: `returned_late:${chat.managerUserId}:${chat.peerId}:${now.getTime()}`,
    },
    async (userId) => withLink(`⚠️ ${who.label}: suhbat AI’ga qaytdi, lekin mijozning oxirgi xabari eski — AI unga javob yozmaydi. O‘zingiz yozing.`, await linkFor(userId, who)),
  );
}

// ── the cards ───────────────────────────────────────────────────────────────────

interface ChatWho {
  managerUserId: string;
  label: string;
  clientId: string | null;
  leadId: string | null;
  leadOwnerId: string | null;
}

// `context` and `case-card` are reached when a card is written, never at load: `context` reads this module's return note
// through `record`, and `case-card` stands over `auto-send` — a static import here closes the circle price → context →
// takeover → auto-send, which auto-send's own late import of the price keeps open (tests/unit/agent-import-circle).
async function chatWho(chat: ChatKey): Promise<ChatWho> {
  const { chatIdentity, identityLabel } = await import('./context');
  const identity = await chatIdentity(chat.managerUserId, chat.peerId);
  const leadOwnerId =
    identity.leadId && !identity.clientId
      ? ((await db.select({ ownerId: leads.ownerId }).from(leads).where(eq(leads.id, identity.leadId)))[0]?.ownerId ?? null)
      : null;
  return { managerUserId: chat.managerUserId, label: identityLabel(identity), clientId: identity.clientId, leadId: identity.leadId, leadOwnerId };
}

async function linkFor(userId: string, who: ChatWho): Promise<string | null> {
  const { caseLinkFor } = await import('./case-card');
  return caseLinkFor(userId, who);
}
const withLink = (text: string, link: string | null) => (link ? `${text}\n${link}` : text);

/** What a take-over card's row carries: `chatCardsWhere` (purge) finds it by the chat, the buttons by the ledger row. */
const cardExtra = (row: TakeoverRow, stage: 'taken' | 'ask') => ({
  takeoverId: row.id,
  takeoverStage: stage,
  managerUserId: row.managerUserId,
  peerId: String(row.peerId),
  live: true,
});

/**
 * 🙋's own card, which STAYS (§4.5): the toast that said «24 soat» is gone in two seconds, and nothing on the phone
 * said how to give the chat back. Under `topics` alone; after the press's transaction, and never its failure.
 */
export async function tellTaker(takeoverId: string | null): Promise<void> {
  if (!takeoverId) return;
  try {
    if ((await readAgentRouting()) !== 'topics') return;
    const [row] = await db.select().from(agentTakeovers).where(eq(agentTakeovers.id, takeoverId));
    if (!row || row.returnedAt) return;
    const who = await chatWho(row);
    const text = `🙋 ${who.label}: suhbat sizniki — AI bu chatga yozmaydi. Qaytarish uchun: «🤖 AI davom etsin».`;
    const n = await queueStaffTelegram(db, {
      userIds: [row.takenBy],
      type: 'AgentCase',
      text: withLink(text, await linkFor(row.takenBy, who)),
      extra: cardExtra(row, 'taken'),
    });
    if (n > 0) await kickTelegramDrain();
  } catch (err) {
    logger.warn({ err, takeoverId }, '[agent] take-over card not written');
  }
}

/** Every copy of a take-over's cards says what became of it, and offers nothing to press. */
async function redrawTakeoverCards(id: string, text: string, stage?: 'taken' | 'ask'): Promise<void> {
  try {
    const rows = await db
      .update(notifications)
      .set({ payload: sql`${notifications.payload} || ${JSON.stringify({ text, live: false })}::jsonb` })
      .where(
        and(
          eq(notifications.type, 'AgentCase'),
          sql`${notifications.payload}->>'takeoverId' = ${id}`,
          stage ? sql`${notifications.payload}->>'takeoverStage' = ${stage}` : undefined,
          sql`${notifications.payload}->>'live' = 'true'`,
          sql`(${notifications.payload}->>'text') IS DISTINCT FROM ${PURGED_CARD_TEXT}`,
        ),
      )
      .returning({ id: notifications.id, type: notifications.type, payload: notifications.payload, userId: notifications.userId });
    const copies: AgentCopy[] = rows.map((r) => ({ ...r, payload: (r.payload ?? {}) as Record<string, unknown> }));
    // Not awaited: an edit is a network call, and the press waits for its answer.
    void editAgentCopies(copies).catch((err: unknown) => logger.warn({ err, id }, '[agent] take-over card not edited'));
  } catch (err) {
    logger.warn({ err, id }, '[agent] take-over card not redrawn');
  }
}

export async function personName(userId: string): Promise<string | null> {
  const [u] = await db.select({ name: users.fullName }).from(users).where(eq(users.id, userId));
  return u?.name ?? null;
}

// ── the sweep's two steps ───────────────────────────────────────────────────────

/**
 * The 24 hours are over and the customer has written: ONE question to whoever took the chat (the pair, when he no longer
 * speaks for the account). Asked only when there is something to answer — a chat nobody writes in asks nobody — and not
 * while a person is still talking in it. Claimed by `asked_at` in the transaction that queues it.
 */
export async function askTakeovers(now: Date): Promise<number> {
  if (!(await takeoverAskOn())) return 0;
  const config = await readAgentConfig();
  if (!agentRunning(config) || !config.ownerUserId) return 0;
  const rows = await db.execute<{ id: string }>(sql`
    SELECT t.id::text AS id FROM agent_takeovers t
     WHERE t.manager_user_id = ${config.ownerUserId}::uuid AND t.asked_at IS NULL AND ${overdueSql(now)}
       AND ${owedLineSql}
     ORDER BY t.until LIMIT 50`);
  let asked = 0;
  for (const { id } of rows) {
    try {
      const [row] = await db.select().from(agentTakeovers).where(eq(agentTakeovers.id, id));
      if (row && (await askOne(row, config.humanPauseMin, now))) asked += 1;
    } catch (err) {
      logger.warn({ err, id }, '[agent] take-over not asked');
    }
  }
  if (asked > 0) await kickTelegramDrain();
  return asked;
}

async function askOne(row: TakeoverRow, pauseMin: number, now: Date): Promise<boolean> {
  const line = await waitingLine(row);
  // A line older than the 🙋 is what the chat was taken FOR: he may have settled it by phone, and it is past answering.
  if (!line || line.at.getTime() <= row.takenAt.getTime()) return false;
  if (await personWroteSinceAt(row, new Date(now.getTime() - pauseMin * 60_000), db)) return false;
  const speakers = await seatSpeakers(row.managerUserId);
  const his = await maySpeakForSeat(row.takenBy, row.managerUserId);
  const to = his ? [row.takenBy] : [speakers.supervisor, speakers.deputy].filter((x): x is string => x !== null);
  const who = await chatWho(row);
  const name = his ? null : await personName(row.takenBy);
  const text = `🙋 ${who.label}: suhbatni ${his ? 'olganingizga' : `${name ?? 'hamkasb'} olganiga`} 24 soat bo‘ldi, mijoz yozdi. AI davom ettirsinmi?\nJavob bo‘lmasa, ${TAKEOVER_ASK_WAIT_MIN} daqiqadan keyin (ish vaqtida) AI o‘zi davom etadi.`;
  const texts = new Map<string, string>();
  for (const userId of to) texts.set(userId, withLink(text, await linkFor(userId, who)));
  return db.transaction(async (tx) => {
    const standing = await lockStanding(tx, row.id);
    if ('code' in standing || standing.row.askedAt !== null) return false;
    await tx.update(agentTakeovers).set({ askedAt: now }).where(eq(agentTakeovers.id, row.id));
    let n = 0;
    for (const [userId, body] of texts) n += await queueStaffTelegram(tx, { userIds: [userId], type: 'AgentCase', text: body, extra: cardExtra(row, 'ask') });
    // Nobody can be asked (no linked chat): the claim stands all the same, and the AI goes on after the same wait.
    if (n === 0) logger.warn({ id: row.id }, '[agent] take-over question reached nobody');
    return true;
  });
}

/**
 * Ten WORKING minutes and no answer: the AI goes on, says so on the card, and answers the customer's last line. A
 * person who wrote in the chat after the question answered it by writing — the question is withdrawn, and the next
 * silence is asked about again. `returned_by` is the account itself: no person gave it back (the audit row says so).
 */
export async function resumeUnanswered(now: Date): Promise<number> {
  if (!(await agentInboxReady())) return 0;
  const config = await readAgentConfig();
  if (!agentRunning(config) || !config.ownerUserId) return 0;
  const rows = await db
    .select()
    .from(agentTakeovers)
    .where(
      and(
        eq(agentTakeovers.managerUserId, config.ownerUserId),
        isNotNull(agentTakeovers.askedAt),
        isNull(agentTakeovers.returnedAt),
        // A chat taken AGAIN after the question leaves the old row asked for ever; nothing ends it, and fifty of those
        // would fill the places of every later question.
        sql`NOT EXISTS (SELECT 1 FROM agent_takeovers x
                         WHERE x.manager_user_id = agent_takeovers.manager_user_id AND x.peer_id = agent_takeovers.peer_id
                           AND (x.taken_at, x.id) > (agent_takeovers.taken_at, agent_takeovers.id))`,
      ),
    )
    .orderBy(agentTakeovers.askedAt)
    .limit(50);
  if (rows.length === 0) return 0;
  const wt = await readAgentWorkTime();
  let resumed = 0;
  for (const row of rows) {
    if (workMinutesBetween(row.askedAt!, now, wt) < TAKEOVER_ASK_WAIT_MIN) continue;
    try {
      const out = await db.transaction(async (tx) => {
        const standing = await lockStanding(tx, row.id);
        if ('code' in standing || standing.row.askedAt?.getTime() !== row.askedAt!.getTime()) return 'lost' as const;
        if (await personWroteSinceAt(row, row.askedAt!, tx)) {
          await tx.update(agentTakeovers).set({ askedAt: null }).where(eq(agentTakeovers.id, row.id));
          return 'withdrawn' as const;
        }
        await returnInTx(tx, row, row.managerUserId, now, null, { actorId: null }, 'silence');
        return 'resumed' as const;
      });
      if (out === 'lost') continue;
      if (out === 'withdrawn') {
        await redrawTakeoverCards(row.id, '🙋 Suhbatda odam yozdi — u odamda qoldi.', 'ask');
        continue;
      }
      await redrawTakeoverCards(row.id, `🤖 ${TAKEOVER_ASK_WAIT_MIN} daqiqa javob bo‘lmadi — AI suhbatni davom ettirdi.`);
      await answerAndTell(row, now);
      resumed += 1;
    } catch (err) {
      logger.warn({ err, id: row.id }, '[agent] take-over not resumed');
    }
  }
  return resumed;
}
