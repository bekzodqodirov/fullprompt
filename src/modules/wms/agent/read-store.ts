import { and, asc, eq, gte, inArray, sql, type SQL } from 'drizzle-orm';
import { approxMicroUsd, type ModelTokens } from '../../platform/ai/model';
import { STT_MODEL, sttConfigured, sttUsd } from '../../platform/ai/transcribe';
import { db, type Tx } from '../../platform/db/client';
import { agentReadbacks, agentReadings, attachments, tgMessages } from '../../platform/db/schema';
import { unsafeByName } from '../../platform/files/unsafe';
import { enqueue } from '../../platform/jobs/boss';
import { logger } from '../../platform/logger';
import { getSetting } from '../../platform/settings/service';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { kindOfAttachment } from '../receipts/tarkib-file';
import { confirmVerdict } from './confirm';
import { earsOn } from './hear';
import { agentSensesReady } from './config';
import { EYES_MODEL, type EyesTier } from './read-ai';
import { readingBody, type ReadingResult } from './read-file';
import { READ_LIMITS } from './read-limits';
import type { ReadReason } from './read-reasons';
import { JOB_AGENT_READ, type AgentReadJob } from './queues';
import { storedSheet, type ReadSheet } from './read-sheet';

/**
 * The ONE writer of `agent_readings` and `agent_readbacks` (stage 2a, docs/ai-toliq/qurish/STAGE-2.md §4.0) — save the
 * read-back's birth, which `createDraft` writes beside its draft. One row per attachment: read once, billed once.
 */

export type ReadingStatus = 'queued' | 'reading' | 'done' | 'failed' | 'skipped';

/** A reading as the context, the card and the gate see it. */
export interface ReadingView {
  attachmentId: string;
  status: ReadingStatus;
  reason: string | null;
  kind: string;
  exact: boolean;
  escalated: boolean;
  result: ReadingResult | null;
  body: string | null;
  createdAt: Date;
}

export async function readingsOf(attachmentIds: readonly string[]): Promise<Map<string, ReadingView>> {
  if (attachmentIds.length === 0) return new Map();
  const rows = await db.select().from(agentReadings).where(inArray(agentReadings.attachmentId, [...attachmentIds]));
  return new Map(
    rows.map((r) => [
      r.attachmentId,
      {
        attachmentId: r.attachmentId,
        status: r.status as ReadingStatus,
        reason: r.reason,
        kind: r.kind,
        exact: r.reader === 'table',
        escalated: r.escalated,
        result: (r.result as ReadingResult | null) ?? null,
        body: r.body,
        createdAt: r.createdAt,
      },
    ]),
  );
}

/** Eyes on: the tables are here and he ticked «Fayllarni o‘qisin». */
export async function eyesOn(): Promise<boolean> {
  return (await agentSensesReady()) && (await getSetting('agent_read_files')) === true;
}

/** The AI page's reading card: the five settings as the form holds them and today's counts; null one migration behind 0160. */
export async function readPanel(now = new Date()): Promise<{
  settings: { on: boolean; voice: boolean; minutes: string; day: string; heavy: string; chat: string; tier: string };
  /** The speech service's key is in the server's `.env`. */
  voiceKey: boolean;
  counts: ReadCounts;
} | null> {
  if (!(await agentSensesReady())) return null;
  const [on, voice, minutes, day, heavy, chat, tier, counts] = await Promise.all([
    getSetting('agent_read_files'),
    getSetting('agent_hear_voice'),
    getSetting('agent_voice_daily_minutes'),
    getSetting('agent_read_daily_limit'),
    getSetting('agent_read_heavy_daily_limit'),
    getSetting('agent_read_chat_daily_limit'),
    getSetting('agent_read_first_tier'),
    readCounts(null, now),
  ]);
  return { voiceKey: sttConfigured(), settings: { on: on === true, voice: voice === true, minutes: String(minutes), day: String(day), heavy: String(heavy), chat: String(chat), tier: String(tier) }, counts };
}

export interface KeptFile {
  attachmentId: string;
  tgMessageId: bigint;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

type RowKind = 'sheet' | 'pdf' | 'image' | 'video' | 'voice' | 'audio' | 'other';

/** What a kept file is, from its ROW — before a byte is loaded: read it, or say why not. `ears`: voice notes are heard (hear.ts `earsOn`). */
export function planOf(file: Pick<KeptFile, 'fileName' | 'contentType' | 'sizeBytes'>, ears = false): { kind: RowKind; skip: ReadReason | null } {
  const type = (file.contentType.split(';')[0] ?? '').trim().toLowerCase();
  const unsafe = unsafeByName(file.fileName, type);
  if (unsafe) return { kind: 'other', skip: unsafe };
  if (type.startsWith('audio/')) {
    // An audio FILE — a song, a forwarded call — is no message of his: never sent to anybody.
    const voice = /voice/iu.test(file.fileName) || type.includes('ogg');
    return { kind: voice ? 'voice' : 'audio', skip: voice && ears ? null : 'ears_off' };
  }
  if (type.startsWith('video/')) return { kind: 'video', skip: file.sizeBytes > READ_LIMITS.videoBytes ? 'too_large' : null };
  const kind = kindOfAttachment(file);
  if (!kind.ok) return { kind: 'other', skip: kind.error === 'read_too_large' ? 'too_large' : 'unsupported' };
  return { kind: kind.kind, skip: null };
}

/**
 * A row — and, for a file worth reading, a job — for every kept file of the burst that has none. The job's id IS the
 * attachment's: pg-boss inserts ON CONFLICT DO NOTHING, so two runs over one burst queue one reading.
 */
export async function ensureReadings(chat: { managerUserId: string; peerId: bigint }, files: readonly KeptFile[]): Promise<void> {
  const have = await readingsOf(files.map((f) => f.attachmentId));
  const ears = await earsOn();
  let toRead = [...have.values()].filter((r) => r.status !== 'skipped').length;
  for (const f of files) {
    if (have.has(f.attachmentId)) continue;
    const plan = planOf(f, ears);
    const skip = plan.skip ?? (toRead >= READ_LIMITS.filesPerBurst ? 'too_many' : null);
    const [row] = await db
      .insert(agentReadings)
      .values({
        attachmentId: f.attachmentId,
        managerUserId: chat.managerUserId,
        peerId: chat.peerId,
        tgMessageId: f.tgMessageId,
        sense: plan.kind === 'voice' || plan.kind === 'audio' ? 'heard' : 'read',
        // A video is read as its stills: 0160's CHECK names no kind of its own for it, and `result.video` says what it was.
        kind: plan.kind === 'video' ? 'image' : plan.kind,
        status: skip ? 'skipped' : 'queued',
        reason: skip,
        settledAt: skip ? new Date() : null,
      })
      .onConflictDoNothing()
      .returning({ id: agentReadings.attachmentId });
    if (!row || skip) continue;
    toRead += 1;
    await enqueue(JOB_AGENT_READ, { attachmentId: f.attachmentId } satisfies AgentReadJob, {
      id: f.attachmentId,
      retryLimit: 0,
      expireInSeconds: READ_LIMITS.jobExpireS,
    });
  }
}

/** A typed limit as the number the cap uses: anything unreadable is «off» — a cap on a bill fails closed (`ai-press.ts limitOf`). */
const limitOf = (raw: unknown): number => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/** Σ of the day's model calls over the readings: a row is one, and an escalated row two. */
const CALLS = sql`coalesce(sum(1 + (escalated AND reader = 'heavy' AND model IS NOT NULL)::int), 0)`;

export interface ReadCounts {
  day: number;
  heavy: number;
  chat: number;
}

/** Today's paid readings (Tashkent) — ONE fragment for the cap and for the page. */
export async function readCounts(chat: { managerUserId: string; peerId: bigint } | null, now: Date, handle: Tx | typeof db = db): Promise<ReadCounts> {
  const since = tashkentDayStart(tashkentDay(now)).toISOString();
  const [row] = await handle.execute<{ day: string; heavy: string; chat: string }>(sql`
    SELECT ${CALLS} AS day,
           count(*) FILTER (WHERE reader = 'heavy') AS heavy,
           ${chat ? sql`coalesce(sum(1 + (escalated AND reader = 'heavy' AND model IS NOT NULL)::int) FILTER (WHERE manager_user_id = ${chat.managerUserId}::uuid AND peer_id = ${String(chat.peerId)}::bigint), 0)` : sql`0`} AS chat
      FROM agent_readings
     WHERE claimed_at >= ${since}::timestamptz AND status IN ('reading', 'done', 'failed') AND reader IS DISTINCT FROM 'table' AND reader IS DISTINCT FROM 'speech'`);
  return { day: Number(row?.day ?? 0), heavy: Number(row?.heavy ?? 0), chat: Number(row?.chat ?? 0) };
}

/**
 * Take one of the day's readings for this file, or say the limit is reached — counted BEFORE the money is spent, under
 * one lock that is its own statement (`calc/ai-press.ts`'s measured shape: folded into the write, ten at once all pass).
 */
export async function claimReading(attachmentId: string, tier: EyesTier, now: Date = new Date()): Promise<'ok' | 'limit' | 'gone'> {
  const [day, heavy, chat] = await Promise.all([
    getSetting('agent_read_daily_limit'),
    getSetting('agent_read_heavy_daily_limit'),
    getSetting('agent_read_chat_daily_limit'),
  ]);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('agent-read'))`);
    const [row] = await tx.select().from(agentReadings).where(eq(agentReadings.attachmentId, attachmentId));
    if (!row || (row.status !== 'queued' && row.status !== 'reading')) return 'gone';
    const used = await readCounts(row, now, tx);
    if (used.day >= limitOf(day) || used.chat >= limitOf(chat) || (tier === 'heavy' && used.heavy >= limitOf(heavy))) return 'limit';
    await tx
      .update(agentReadings)
      .set({ status: 'reading', reader: tier, claimedAt: now })
      .where(eq(agentReadings.attachmentId, attachmentId));
    return 'ok';
  });
}

/**
 * Take this sound's seconds out of the day's minutes, or say they are spent — under the readings' own lock, before the
 * service is called. A video is already claimed by its eyes and keeps their reader.
 */
export async function claimHearing(attachmentId: string, seconds: number, now: Date = new Date()): Promise<'ok' | 'limit' | 'gone'> {
  const minutes = limitOf(await getSetting('agent_voice_daily_minutes'));
  const since = tashkentDayStart(tashkentDay(now)).toISOString();
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('agent-read'))`);
    const [used] = await tx.execute<{ sec: string }>(sql`
      SELECT coalesce(sum(duration_sec), 0) AS sec FROM agent_readings WHERE claimed_at >= ${since}::timestamptz AND attachment_id <> ${attachmentId}::uuid`);
    const sec = Math.max(1, Math.ceil(seconds));
    if (Number(used?.sec ?? 0) + sec > minutes * 60) return 'limit';
    const rows = await tx
      .update(agentReadings)
      .set({ status: 'reading', reader: sql`coalesce(${agentReadings.reader}, 'speech')`, claimedAt: sql`coalesce(${agentReadings.claimedAt}, ${now.toISOString()}::timestamptz)`, durationSec: sec })
      .where(and(eq(agentReadings.attachmentId, attachmentId), inArray(agentReadings.status, ['queued', 'reading'])))
      .returning({ id: agentReadings.attachmentId });
    return rows.length > 0 ? 'ok' : 'gone';
  });
}

/** What a reading ended as. `usage` is added to the row (an escalation is a second call on it); the dollars are frozen now. */
export async function settleReading(
  attachmentId: string,
  end: { status: 'done' | 'failed' | 'skipped'; reason?: ReadReason | null; reader?: 'table' | 'speech' | EyesTier; result?: ReadingResult; usage?: readonly ModelTokens[]; heardSec?: number },
): Promise<bigint | null> {
  const usage = end.usage ?? [];
  const heard = end.heardSec ?? 0;
  const speech = heard > 0 ? sttUsd(heard) : 0;
  const micro = usage.length > 0 ? approxMicroUsd(usage) : null;
  const [row] = await db
    .update(agentReadings)
    .set({
      status: end.status,
      reason: end.reason ?? null,
      ...(end.reader ? { reader: end.reader } : {}),
      ...(end.result ? { result: end.result, body: readingBody(end.result) } : {}),
      ...(usage.length > 0
        ? {
            model: usage.at(-1)!.model,
            inputTokens: sql`${agentReadings.inputTokens} + ${usage.reduce((a, u) => a + u.inputTokens, 0)}`,
            outputTokens: sql`${agentReadings.outputTokens} + ${usage.reduce((a, u) => a + u.outputTokens, 0)}`,
            // A call no price is known for keeps the row unpriced — counted, never summed as $0.
            costUsd: micro === null ? null : sql`coalesce(${agentReadings.costUsd}, 0) + ${micro / 1_000_000 + speech}`,
          }
        : speech > 0
          ? { model: STT_MODEL, costUsd: sql`coalesce(${agentReadings.costUsd}, 0) + ${speech}` }
          : {}),
      ...(heard > 0 ? { provider: 'elevenlabs', billedSec: Math.ceil(heard) } : {}),
      settledAt: new Date(),
    })
    .where(and(eq(agentReadings.attachmentId, attachmentId), inArray(agentReadings.status, ['queued', 'reading'])))
    .returning({ wake: agentReadings.wakeAnchorTgMessageId });
  return row?.wake ?? null;
}

/** The second look is being paid for on the same row. */
export async function markEscalated(attachmentId: string): Promise<void> {
  await db.update(agentReadings).set({ escalated: true }).where(eq(agentReadings.attachmentId, attachmentId));
}

/**
 * The customer said «no» (or a person pressed 👎): one more look, by the heavy tier, once per file and never at a file
 * the table reader took exactly. The old figures leave the row — nobody confirms them any more.
 */
export async function reopenReading(attachmentId: string): Promise<boolean> {
  const [row] = await db
    .update(agentReadings)
    .set({ status: 'queued', escalated: true, reason: null, settledAt: null, createdAt: new Date() })
    .where(
      and(
        eq(agentReadings.attachmentId, attachmentId),
        eq(agentReadings.status, 'done'),
        eq(agentReadings.escalated, false),
        sql`${agentReadings.reader} IS DISTINCT FROM 'table'`,
        // The same sound heard again is the same words.
        sql`${agentReadings.reader} IS DISTINCT FROM 'speech'`,
        sql`${agentReadings.model} IS DISTINCT FROM ${EYES_MODEL.heavy}`,
      ),
    )
    .returning({ id: agentReadings.attachmentId });
  if (!row) return false;
  await enqueue(JOB_AGENT_READ, { attachmentId } satisfies AgentReadJob, { retryLimit: 0, expireInSeconds: READ_LIMITS.jobExpireS });
  return true;
}

/** «Ko‘rib chiqyapman» was said about these files: the run that answers is woken when the last of them settles. */
export async function stampWake(attachmentIds: readonly string[], anchor: bigint): Promise<number> {
  if (attachmentIds.length === 0) return 0;
  const rows = await db
    .update(agentReadings)
    .set({ wakeAnchorTgMessageId: anchor })
    .where(and(inArray(agentReadings.attachmentId, [...attachmentIds]), inArray(agentReadings.status, ['queued', 'reading'])))
    .returning({ id: agentReadings.attachmentId });
  return rows.length;
}

/** Is any file this line waits on still being read? */
export async function wakePending(managerUserId: string, peerId: bigint, anchor: bigint): Promise<boolean> {
  const [row] = await db
    .select({ id: agentReadings.attachmentId })
    .from(agentReadings)
    .where(
      and(
        eq(agentReadings.managerUserId, managerUserId),
        eq(agentReadings.peerId, peerId),
        eq(agentReadings.wakeAnchorTgMessageId, anchor),
        inArray(agentReadings.status, ['queued', 'reading']),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Readings whose process died, or whose job never came: failed in words, their waiting runs named to be woken. */
export async function reapStalledReadings(now: Date): Promise<{ managerUserId: string; peerId: bigint; anchor: bigint }[]> {
  const cutoff = new Date(now.getTime() - READ_LIMITS.stallMs).toISOString();
  const rows = await db
    .update(agentReadings)
    .set({ status: 'failed', reason: 'stalled', settledAt: now })
    .where(
      sql`(${agentReadings.status} = 'reading' AND ${agentReadings.claimedAt} < ${cutoff}::timestamptz)
       OR (${agentReadings.status} = 'queued' AND ${agentReadings.createdAt} < ${cutoff}::timestamptz)`,
    )
    .returning({ managerUserId: agentReadings.managerUserId, peerId: agentReadings.peerId, anchor: agentReadings.wakeAnchorTgMessageId });
  return rows.flatMap((r) => (r.anchor === null ? [] : [{ managerUserId: r.managerUserId, peerId: r.peerId, anchor: r.anchor }]));
}

/** 👎 «Noto‘g‘ri o‘qidi» — once per reading; the second press finds it marked. */
export async function markReadingBad(attachmentId: string, userId: string): Promise<boolean> {
  const rows = await db
    .update(agentReadings)
    .set({ feedback: 'bad', feedbackBy: userId, feedbackAt: new Date() })
    .where(and(eq(agentReadings.attachmentId, attachmentId), sql`${agentReadings.feedback} IS NULL`))
    .returning({ id: agentReadings.attachmentId });
  if (rows.length === 0) return false;
  await reopenReading(attachmentId).catch((err: unknown) => logger.warn({ err, attachmentId }, '[agent-read] no second look'));
  return true;
}

// ── the read-back ────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReadbackView {
  id: string;
  sheet: ReadSheet;
  sheetMd5: string;
  attachmentIds: string[];
  status: 'asked' | 'confirmed' | 'corrected' | 'expired';
  answerTgMessageId: bigint | null;
  answeredAt: Date | null;
}

/** The chat's read-backs of the last week, oldest first. */
export async function chatReadbacks(managerUserId: string, peerId: bigint, now: Date = new Date()): Promise<ReadbackView[]> {
  const rows = await db
    .select()
    .from(agentReadbacks)
    .where(
      and(
        eq(agentReadbacks.managerUserId, managerUserId),
        eq(agentReadbacks.peerId, peerId),
        gte(agentReadbacks.createdAt, new Date(now.getTime() - 7 * 86_400_000)),
      ),
    )
    .orderBy(asc(agentReadbacks.createdAt));
  return rows.flatMap((r) => {
    const sheet = storedSheet(r.sheet);
    return sheet
      ? [{ id: r.id, sheet, sheetMd5: r.sheetMd5, attachmentIds: r.attachmentIds, status: r.status as ReadbackView['status'], answerTgMessageId: r.answerTgMessageId, answeredAt: r.answeredAt }]
      : [];
  });
}

/**
 * Read the customer's answer to every block that REACHED them and is still unanswered. An answer is a line that came
 * after the block and before our next message — a «ha» after we have asked something else answers that, not the file.
 * The first line that decides (`confirmVerdict`) settles the row by compare-and-set; one that decides nothing leaves
 * it asked, and the next reply shows the block again.
 */
export async function settleReadbacks(managerUserId: string, peerId: bigint): Promise<void> {
  const asked = await db.execute<{ id: string; attachment_ids: string[]; tg: string; next_out: string | null }>(sql`
    SELECT r.id::text AS id, r.attachment_ids::text[] AS attachment_ids, r.block_tg::text AS tg,
           (SELECT min(m.tg_message_id)::text FROM tg_messages m
             WHERE m.manager_user_id = r.manager_user_id AND m.peer_id = r.peer_id AND m.direction = 'out'
               AND m.tg_message_id > r.block_tg
               AND NOT EXISTS (SELECT 1 FROM agent_outbox p WHERE p.draft_id = r.draft_id AND p.tg_message_id = m.tg_message_id)) AS next_out
      FROM (SELECT b.*,
                   (SELECT max(o.tg_message_id) FROM agent_outbox o
                     WHERE o.draft_id = b.draft_id AND to_jsonb(o)->>'part_kind' = 'block' AND o.status = 'sent') AS block_tg
              FROM agent_readbacks b
             WHERE b.manager_user_id = ${managerUserId}::uuid AND b.peer_id = ${String(peerId)}::bigint AND b.status = 'asked') r
     WHERE r.block_tg IS NOT NULL
     ORDER BY r.created_at`);
  for (const r of asked) {
    const lines = await db
      .select({ tg: tgMessages.tgMessageId, body: tgMessages.body, hasMedia: tgMessages.hasMedia })
      .from(tgMessages)
      .where(
        and(
          eq(tgMessages.managerUserId, managerUserId),
          eq(tgMessages.peerId, peerId),
          eq(tgMessages.direction, 'in'),
          sql`${tgMessages.tgMessageId} > ${r.tg}::bigint`,
          r.next_out === null ? sql`true` : sql`${tgMessages.tgMessageId} < ${r.next_out}::bigint`,
          sql`NOT EXISTS (SELECT 1 FROM tg_message_flags f WHERE f.message_id = ${tgMessages}.id AND f.deleted_at IS NOT NULL)`,
        ),
      )
      .orderBy(asc(tgMessages.tgMessageId))
      .limit(10);
    for (const line of lines) {
      // «Ha» as a caption under a NEW file is about that file: nothing is confirmed by it.
      const said = line.hasMedia ? 'undecided' : confirmVerdict(line.body ?? '');
      if (said === 'undecided') continue;
      const settled = await db
        .update(agentReadbacks)
        .set({ status: said === 'yes' ? 'confirmed' : 'corrected', answerTgMessageId: line.tg, answeredAt: new Date() })
        .where(and(eq(agentReadbacks.id, r.id), eq(agentReadbacks.status, 'asked')))
        .returning({ id: agentReadbacks.id });
      // A bare «no» is a reason to look again; a typed figure is the customer's own and needs no second reading.
      if (settled.length > 0 && said === 'no' && !/\p{N}/u.test(line.body ?? '')) {
        for (const id of r.attachment_ids) await reopenReading(id);
      }
      break;
    }
  }
}

/** The block's row, beside the draft that carries it — inside `createDraft`'s transaction. */
export async function insertReadback(
  tx: Tx,
  row: { draftId: string; managerUserId: string; peerId: bigint; sheet: ReadSheet; md5: string },
): Promise<void> {
  await tx
    .update(agentReadbacks)
    .set({ status: 'expired' })
    .where(and(eq(agentReadbacks.managerUserId, row.managerUserId), eq(agentReadbacks.peerId, row.peerId), eq(agentReadbacks.status, 'asked')));
  await tx.insert(agentReadbacks).values({
    managerUserId: row.managerUserId,
    peerId: row.peerId,
    draftId: row.draftId,
    sense: row.sheet.heard ? 'heard' : 'read',
    attachmentIds: row.sheet.attachmentIds,
    sheet: row.sheet,
    sheetMd5: row.md5,
  });
}

/** The attachment row a job reads. */
export async function attachmentRow(attachmentId: string) {
  const [row] = await db
    .select({ storageKey: attachments.storageKey, fileName: attachments.fileName, contentType: attachments.contentType, sizeBytes: attachments.sizeBytes, entityType: attachments.entityType })
    .from(attachments)
    .where(eq(attachments.id, attachmentId));
  return row ?? null;
}

/**
 * «…that nobody read» — ANDed onto a query over the customer's lines with a medium (`m`, `tg_messages`): a line drops out
 * only when it KEPT a file and every file of it was read and is not a payment receipt or a person talking (`eyes.ts answerable`). A sticker, a
 * voice note, a file storage refused, a reading that failed or still runs all stay — fail closed. Nothing one migration
 * behind: every medium counts, as before the eyes.
 */
export async function unreadOnlySql(): Promise<SQL> {
  if (!(await agentSensesReady())) return sql``;
  return sql`AND NOT (
    EXISTS (SELECT 1 FROM attachments a WHERE a.entity_type = 'tg_message' AND a.entity_id = m.id)
    AND NOT EXISTS (
      SELECT 1 FROM attachments a LEFT JOIN agent_readings r ON r.attachment_id = a.id
       WHERE a.entity_type = 'tg_message' AND a.entity_id = m.id
         AND (r.status IS DISTINCT FROM 'done' OR r.result->>'paper' IN ('payment_receipt', 'talking'))))`;
}
