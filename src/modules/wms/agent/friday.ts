import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { v5 as uuidv5, v7 as uuidv7 } from 'uuid';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { audienceChats, insertBroadcastInTx, STOPPED } from '../../platform/broadcast/service';
import { stopPerson, stoppedSql } from '../../platform/clients/contact-stops';
import { db, type Tx } from '../../platform/db/client';
import { agentCampaigns, agentFirstPlans } from '../../platform/db/schema';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { tashkentDay, tashkentDayStart } from '../../platform/time/tashkent';
import { agentFirstReady, readAgentConfig } from './config';
import { designated } from './designations';
import { FRIDAY_LOCALES, fridayStepAt, fridayTextRefusal, type FridayLocale, type FridayTextRefusal, type FridayTexts } from './friday-rules';
import { mayApproveKnowledge, maySpeakForSeat } from './speakers';

/**
 * «Juma tabrigi» from the company's BOT (stage 8 P3, his answer 26 a): once a month, each linked customer, one approved
 * sentence in their language, with «🔕 kerak emas» under it. No model writes here and no figure passes: what goes out is
 * the row a person approved, word for word.
 *
 * Friday 08:30-14:00 the list is made (`agent_first_plans`, the row is the claim: one a month per person), the 08:40
 * morning line names its size with «⏸ Bugun o‘zi yozmasin», and 14:00-17:30 it is handed to the ordinary broadcast —
 * the same sender, pace and record as `/admin/xabarlar`. Whoever said «yozmang» or pressed 🔕 is asked again at the
 * hand-over, never only in the morning.
 */

const GREETING_NS = '6f0c7a52-3f1e-4d0b-9a57-2b8f0d1c6e84';
const LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('agent-friday'))`;
/** This many people blocking the bot since OUR last greeting stops the campaign until a person looks. */
export const FRIDAY_BLOCKS_TO_PAUSE = 3;
const BLOCKED = /^403:.*(blocked by the user|user is deactivated)/i;

export type FridayRefusal = FridayTextRefusal | 'not_ready' | 'forbidden' | 'greeting_none';
export class FridayError extends Error {
  constructor(public readonly code: FridayRefusal) {
    super(code);
  }
}

const campaign = async (handle: Pick<Tx, 'select'> = db) =>
  (await handle.select().from(agentCampaigns).where(eq(agentCampaigns.kind, 'friday')))[0] ?? null;

type Campaign = NonNullable<Awaited<ReturnType<typeof campaign>>>;
const live = (c: Campaign | null): c is Campaign => c !== null && c.approvedAt !== null && c.pausedAt === null;

/** The page's view. Null = one migration behind. */
export async function fridayCampaign(): Promise<Campaign | 'none' | null> {
  if (!(await agentFirstReady())) return null;
  return (await campaign()) ?? 'none';
}

async function ownerId(): Promise<string> {
  const owner = (await readAgentConfig())?.ownerUserId;
  if (!owner) throw new FridayError('forbidden');
  return owner;
}

/** «✅ Tasdiqlash»: the two sentences as they stand in the boxes become the ones that are sent. Lifts a pause too. */
export async function approveFriday(texts: FridayTexts, ctx: AuditContext, now = new Date()): Promise<void> {
  if (!(await agentFirstReady())) throw new FridayError('not_ready');
  if (!ctx.actorId || !(await mayApproveKnowledge(ctx.actorId, await ownerId()))) throw new FridayError('forbidden');
  const clean = Object.fromEntries(FRIDAY_LOCALES.map((l) => [l, (texts[l] ?? '').trim()])) as FridayTexts;
  for (const l of FRIDAY_LOCALES) {
    const refusal = fridayTextRefusal(clean[l]);
    if (refusal) throw new FridayError(refusal);
  }
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const was = await campaign(tx);
    const id = was?.id ?? uuidv7();
    const set = { botTexts: clean, approvedBy: ctx.actorId!, approvedAt: now, pausedAt: null, pauseReason: null, updatedAt: now };
    if (was) await tx.update(agentCampaigns).set(set).where(eq(agentCampaigns.id, id));
    else await tx.insert(agentCampaigns).values({ id, kind: 'friday', title: 'Juma tabrigi', createdBy: ctx.actorId, ...set });
    await writeAudit(tx, ctx, {
      entityType: 'agent_campaign',
      entityId: id,
      action: was ? 'update' : 'create',
      before: was ? { texts: was.botTexts, paused: was.pausedAt !== null } : undefined,
      after: { texts: clean, paused: false },
    });
  });
}

/** «⏸ To‘xtatish» — until somebody approves again. */
export async function pauseFriday(ctx: AuditContext, now = new Date()): Promise<void> {
  if (!(await agentFirstReady())) throw new FridayError('not_ready');
  if (!ctx.actorId || !(await maySpeakForSeat(ctx.actorId, await ownerId()))) throw new FridayError('forbidden');
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const [row] = await tx
      .update(agentCampaigns)
      .set({ pausedAt: now, pauseReason: 'person', updatedAt: now })
      .where(and(eq(agentCampaigns.kind, 'friday'), isNull(agentCampaigns.pausedAt)))
      .returning({ id: agentCampaigns.id });
    if (!row) throw new FridayError('greeting_none');
    await writeAudit(tx, ctx, { entityType: 'agent_campaign', entityId: row.id, action: 'update', before: { paused: false }, after: { paused: true } });
  });
}

/** Every ten minutes of a Friday. Each step is safe to run again: the rows say what is done. */
export async function runFriday(now: Date = new Date()): Promise<void> {
  if (!(await agentFirstReady())) return;
  const { step, day } = fridayStepAt(now);
  if (step === 'plan') await planFriday(day);
  if (step === 'send') await sendFriday(day, now);
  await settleGreetings(now);
  // A server that was down through the window leaves its list behind: closed on the next Friday's first look.
  await closeUnsent(step === 'close' ? null : day, now);
}

const dayOffTaken = async (handle: Pick<Tx, 'select'>, day: string) =>
  (
    await handle
      .select({ id: agentFirstPlans.id })
      .from(agentFirstPlans)
      .where(and(eq(agentFirstPlans.day, day), eq(agentFirstPlans.skipReason, 'day_off')))
      .limit(1)
  ).length > 0;

/** The day's list: every linked private chat nobody stopped, not greeted yet this month. */
export async function planFriday(day: string): Promise<number> {
  if (!live(await campaign())) return 0;
  const chats = (await audienceChats({ sectors: [], cargoKinds: [], locales: [...FRIDAY_LOCALES], codes: [] })).filter((c) => c.chatId > 0n);
  if (chats.length === 0) return 0;
  const dueAt = new Date(tashkentDayStart(day).getTime() + 14 * 3_600_000);
  return db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const c = await campaign(tx);
    if (!live(c) || (await dayOffTaken(tx, day))) return 0;
    const stopped = new Set(
      (
        await tx.execute<{ id: string }>(
          sql`SELECT tg_user_id::text AS id FROM agent_contact_stops WHERE lifted_at IS NULL`,
        )
      ).map((r) => r.id),
    );
    const rows = chats
      .filter((chat) => !stopped.has(String(chat.chatId)))
      .map((chat) => ({
        id: uuidv7(),
        kind: 'greeting',
        carrier: 'bot',
        tgUserId: chat.chatId,
        clientId: chat.clientId,
        campaignId: c.id,
        day,
        month: `${day.slice(0, 7)}-01`,
        dueAt,
      }));
    let n = 0;
    for (let i = 0; i < rows.length; i += 500) {
      // Either unique index may refuse the row — today's or this month's greeting is already spoken for.
      n += (await tx.insert(agentFirstPlans).values(rows.slice(i, i + 500)).onConflictDoNothing().returning({ id: agentFirstPlans.id })).length;
    }
    return n;
  });
}

/** Hand the day's list to the broadcast, one per language, and make sure an unfinished one has its job. */
export async function sendFriday(day: string, now: Date): Promise<string[]> {
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const waiting = and(eq(agentFirstPlans.day, day), eq(agentFirstPlans.status, 'planned'), isNull(agentFirstPlans.broadcastId));
    const c = await campaign(tx);
    if (!live(c)) {
      await tx.update(agentFirstPlans).set({ status: 'skipped', skipReason: 'paused', settledAt: now }).where(waiting);
      return;
    }
    const rows = await tx.execute<{ id: string; chat: string; client: string; locale: string; stopped: boolean; linked: boolean }>(sql`
      SELECT p.id, p.tg_user_id::text AS chat, p.client_id AS client,
             ${stoppedSql(sql`p.tg_user_id`, 'greeting')} AS stopped,
             coalesce(l.linked, false) AS linked, coalesce(l.locale, 'uz') AS locale
        FROM agent_first_plans p
        LEFT JOIN LATERAL (
          SELECT true AS linked,
                 (array_agg(c.locale ORDER BY ctl.created_at, c.client_code) FILTER (WHERE c.locale IS NOT NULL))[1] AS locale
            FROM client_telegram_links ctl JOIN clients c ON c.id = ctl.client_id
           WHERE ctl.telegram_chat_id = p.tg_user_id AND ctl.status = 'linked' AND c.active
          HAVING count(*) > 0
        ) l ON true
       WHERE p.day = ${day}::date AND p.status = 'planned' AND p.broadcast_id IS NULL AND p.kind = 'greeting'
    `);
    const go = new Map<FridayLocale, { id: string; chatId: bigint; clientId: string }[]>();
    const skip = new Map<string, string[]>();
    for (const r of rows) {
      const locale = FRIDAY_LOCALES.find((l) => l === r.locale);
      const why = r.stopped ? 'stopped' : !r.linked ? 'unlinked' : !locale || !c.botTexts[locale] ? 'no_text' : null;
      if (why) skip.set(why, [...(skip.get(why) ?? []), r.id]);
      else go.set(locale!, [...(go.get(locale!) ?? []), { id: r.id, chatId: BigInt(r.chat), clientId: r.client }]);
    }
    for (const [why, ids] of skip) {
      await tx.update(agentFirstPlans).set({ status: 'skipped', skipReason: why, settledAt: now }).where(inArray(agentFirstPlans.id, ids));
    }
    for (const [locale, people] of go) {
      const id = greetingBroadcastId(c.id, day, locale);
      await insertBroadcastInTx(
        tx,
        {
          id,
          body: c.botTexts[locale]!,
          audience: { sectors: [], cargoKinds: [], codes: [], locales: [locale], greeting: true },
          recipients: people,
          files: 0,
        },
        { actorId: c.approvedBy! },
      );
      await tx.update(agentFirstPlans).set({ broadcastId: id }).where(inArray(agentFirstPlans.id, people.map((p) => p.id)));
    }
  });
  // Asked for again on every tick while something waits: a queue that was down at the first one loses nobody.
  const open = await db.execute<{ id: string }>(sql`
    SELECT b.id FROM broadcasts b
     WHERE b.finished_at IS NULL
       AND b.id IN (SELECT broadcast_id FROM agent_first_plans WHERE day = ${day}::date AND status = 'planned')
       AND NOT EXISTS (SELECT 1 FROM broadcast_recipients r
                        WHERE r.broadcast_id = b.id AND r.claimed_at > now() - interval '5 minutes')
  `);
  const ids = open.map((r) => r.id);
  const { enqueue } = await import('../../platform/jobs/boss');
  const { JOB_BROADCAST } = await import('../../platform/broadcast/jobs');
  for (const broadcastId of ids) {
    await enqueue(JOB_BROADCAST, { broadcastId }).catch((err: unknown) => logger.error({ err, broadcastId }, '[agent] friday not queued'));
  }
  return ids;
}

export const greetingBroadcastId = (campaignId: string, day: string, locale: FridayLocale) => uuidv5(`${campaignId}:${day}:${locale}`, GREETING_NS);

/**
 * What the broadcast did, onto the list. A person who blocked the bot is not greeted again; and when several did so
 * since our LAST greeting, the greeting itself is the likely reason — the campaign stops and «rahbar» is told. Somebody
 * who blocked the bot long before any greeting is no sign of anything, so the first run never stops itself.
 */
export async function settleGreetings(now: Date = new Date()): Promise<number> {
  if (!(await agentFirstReady())) return 0;
  const settled = await db.execute<{ chat: string; client: string | null; campaign: string; day: string; ok: boolean; error: string | null }>(sql`
    UPDATE agent_first_plans p
       SET status = CASE WHEN r.error = ${STOPPED} THEN 'skipped' ELSE r.status END,
           skip_reason = CASE WHEN r.status = 'sent' THEN NULL WHEN r.error = ${STOPPED} THEN 'stopped' ELSE 'failed' END,
           settled_at = ${now.toISOString()}::timestamptz
      FROM broadcast_recipients r
     WHERE p.status = 'planned' AND p.broadcast_id = r.broadcast_id AND p.tg_user_id = r.chat_id AND r.status IN ('sent', 'failed')
    RETURNING p.tg_user_id::text AS chat, p.client_id AS client, p.campaign_id AS campaign, p.day::text AS day,
              r.status = 'sent' AS ok, r.error
  `);
  const blocked = settled.filter((r) => !r.ok && BLOCKED.test(r.error ?? ''));
  for (const r of blocked) {
    await db
      .update(agentFirstPlans)
      .set({ skipReason: 'blocked' })
      .where(and(eq(agentFirstPlans.tgUserId, BigInt(r.chat)), eq(agentFirstPlans.day, r.day), eq(agentFirstPlans.status, 'failed')));
    await stopPerson({ tgUserId: BigInt(r.chat), scope: 'greetings', source: 'block', clientId: r.client, at: now });
  }
  for (const key of new Set(blocked.map((r) => `${r.campaign} ${r.day}`))) {
    const [campaignId, day] = key.split(' ') as [string, string];
    await pauseOnBlocks(campaignId, day, now);
  }
  return settled.length;
}

async function pauseOnBlocks(campaignId: string, day: string, now: Date): Promise<void> {
  const [row] = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM agent_first_plans p
     WHERE p.campaign_id = ${campaignId}::uuid AND p.day = ${day}::date AND p.status = 'failed' AND p.skip_reason = 'blocked'
       AND EXISTS (SELECT 1 FROM agent_first_plans q
                    WHERE q.tg_user_id = p.tg_user_id AND q.kind = 'greeting' AND q.status = 'sent' AND q.day < p.day)
  `);
  const n = row?.n ?? 0;
  if (n < FRIDAY_BLOCKS_TO_PAUSE) return;
  const paused = await db
    .update(agentCampaigns)
    .set({ pausedAt: now, pauseReason: 'blocks', updatedAt: now })
    .where(and(eq(agentCampaigns.id, campaignId), isNull(agentCampaigns.pausedAt)))
    .returning({ id: agentCampaigns.id });
  if (paused.length === 0) return;
  await notifyStaffTelegram({
    userIds: await designated('supervisor'),
    type: 'AgentSignal',
    text: `⛔ Juma tabrigi to‘xtatildi: oldingi tabrikdan keyin ${n} mijoz botni bloklagan. Davom ettirish: «AI sotuvchi» sahifasi, «O‘zi yozishi», «Tasdiqlash».`,
    // About no chat: `'0'` is what the purge reads as «none».
    extra: { managerUserId: null, peerId: '0' },
  });
}

/** Past the window nothing is sent late: whoever was not reached is free for next Friday. `before` null = all of them. */
async function closeUnsent(before: string | null, now: Date): Promise<void> {
  const today = tashkentDay(now);
  const limit = before === null ? sql`p.day <= ${today}::date` : sql`p.day < ${before}::date`;
  await db.transaction(async (tx) => {
    const cut = await tx.execute<{ id: string }>(sql`
      UPDATE broadcast_recipients r SET status = 'failed', error = 'window closed'
        FROM agent_first_plans p
       WHERE p.broadcast_id = r.broadcast_id AND p.tg_user_id = r.chat_id AND p.status = 'planned' AND r.status = 'pending' AND ${limit}
      RETURNING r.broadcast_id AS id
    `);
    for (const id of new Set(cut.map((r) => r.id))) {
      const n = cut.filter((r) => r.id === id).length;
      await tx.execute(sql`UPDATE broadcasts SET failed = failed + ${n}, finished_at = coalesce(finished_at, now()) WHERE id = ${id}::uuid`);
    }
    // A chat in the sender's hands right now is left to it; `settleGreetings` reads its answer on the next look.
    await tx.execute(sql`
      UPDATE agent_first_plans p SET status = 'skipped', skip_reason = 'window_closed', settled_at = now()
       WHERE p.status = 'planned' AND p.kind = 'greeting' AND ${limit}
         AND NOT EXISTS (SELECT 1 FROM broadcast_recipients r
                          WHERE r.broadcast_id = p.broadcast_id AND r.chat_id = p.tg_user_id AND r.status IN ('sending', 'sent')
                            AND (r.status = 'sent' OR r.claimed_at > now() - interval '1 hour'))
    `);
  });
}

/** Today's list for the morning line: how many, and any one row — what the «⏸» press names. */
export async function greetingsPlannedOn(day: string): Promise<{ n: number; id: string } | null> {
  if (!(await agentFirstReady())) return null;
  const [row] = await db.execute<{ n: number; id: string | null }>(sql`
    SELECT count(*)::int AS n, (array_agg(id ORDER BY id))[1] AS id
      FROM agent_first_plans WHERE day = ${day}::date AND status = 'planned' AND kind = 'greeting' AND broadcast_id IS NULL
  `);
  return row?.id ? { n: row.n, id: row.id } : null;
}

export type DayOffOutcome = { ok: true; n: number } | { ok: false; code: 'forbidden' | 'gone' };

/** «⏸ Bugun o‘zi yozmasin»: the day's whole list, while it is still ours to hold back. Next Friday it is made again. */
export async function takeDayOff(userId: string, planId: string, now: Date = new Date()): Promise<DayOffOutcome> {
  if (!(await agentFirstReady())) return { ok: false, code: 'gone' };
  const owner = (await readAgentConfig())?.ownerUserId;
  if (!owner || !(await maySpeakForSeat(userId, owner))) return { ok: false, code: 'forbidden' };
  return db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const [plan] = await tx.select({ day: agentFirstPlans.day }).from(agentFirstPlans).where(eq(agentFirstPlans.id, planId));
    // Yesterday's button never holds today's list.
    if (!plan || plan.day !== tashkentDay(now)) return { ok: false, code: 'gone' };
    const rows = await tx
      .update(agentFirstPlans)
      .set({ status: 'skipped', skipReason: 'day_off', settledAt: now })
      .where(and(eq(agentFirstPlans.day, plan.day), eq(agentFirstPlans.status, 'planned'), isNull(agentFirstPlans.broadcastId)))
      .returning({ campaignId: agentFirstPlans.campaignId });
    if (rows.length === 0) return { ok: false, code: 'gone' };
    await writeAudit(tx, { actorId: userId }, {
      entityType: 'agent_campaign',
      entityId: rows[0]!.campaignId!,
      action: 'update',
      after: { dayOff: plan.day, n: rows.length },
    });
    return { ok: true, n: rows.length };
  });
}

/** The page's thirty days: what became of the greetings, and who reads no language we greet in. */
export async function greetingCounts(now: Date = new Date()): Promise<{ sent: number; failed: number; blocked: number; muted: number; otherLanguage: number }> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const [row] = await db.execute<{ sent: number; failed: number; blocked: number; muted: number }>(sql`
    SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent,
           count(*) FILTER (WHERE status = 'failed' AND skip_reason IS DISTINCT FROM 'blocked')::int AS failed,
           count(*) FILTER (WHERE status = 'failed' AND skip_reason = 'blocked')::int AS blocked,
           (SELECT count(*)::int FROM agent_contact_stops
             WHERE scope = 'greetings' AND source = 'button' AND lifted_at IS NULL AND created_at > ${since}::timestamptz) AS muted
      FROM agent_first_plans WHERE kind = 'greeting' AND created_at > ${since}::timestamptz
  `);
  const other = await audienceChats({ sectors: [], cargoKinds: [], locales: ['en'], codes: [] });
  return { ...(row ?? { sent: 0, failed: 0, blocked: 0, muted: 0 }), otherLanguage: other.length };
}
