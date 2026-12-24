import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { agentContactStops } from '../db/schema';
import { writeAudit, type AuditContext } from '../audit/service';
import { logger } from '../logger';

/**
 * Who must not be written to UNASKED — the one home (stage 8 P1, docs/ai-toliq/qurish/STAGE-7-9.md Part B; his 24 a:
 * «yozmang» = never again). In the platform because its broadcast reads it too; the AI's module and the bot import it.
 *
 * Keyed by the PERSON: a private chat's id IS the Telegram user id, the same number in the company bot, on the AI's
 * account and on its reserve — so one «yozmang» holds everywhere. Two scopes: `all` (they said so, or blocked us) and
 * `greetings` (🔕 under a greeting: only the greetings end).
 *
 * What is NOT asked here, on purpose: answering what the customer wrote, and the messages about their own cargo
 * («yukingiz keldi»). A stop is about writing first.
 *
 * Every reader probes first (`contactStopsReady`): one migration behind 0166 nobody is stopped and nothing breaks.
 */
export type StopScope = 'all' | 'greetings';
/** `words` — they wrote it; `block` — they blocked us; `button` — 🔕; `person` — one of ours typed it in. */
export type StopSource = 'words' | 'block' | 'button' | 'person';

let ready = false;
let behind = false;

/** Does 0166 exist? Cached TRUE only: a migration that lands under a running process is seen at the next ask. */
export async function contactStopsReady(): Promise<boolean> {
  if (behind) return false;
  if (ready) return true;
  try {
    const rows = await db.execute<{ ok: boolean }>(
      sql`SELECT to_regclass('public.agent_contact_stops') IS NOT NULL AS ok`,
    );
    ready = [...rows][0]?.ok === true;
    return ready;
  } catch (err) {
    logger.warn({ err }, '[contact-stops] not checked');
    return false;
  }
}

/** Tests: forget the cached answer (and any pretence below). */
export function __forgetContactStopsReady(): void {
  ready = false;
  behind = false;
}

/** Tests: a server one migration behind 0166. */
export function __pretendContactStopsBehind(): void {
  behind = true;
  ready = false;
}

/**
 * «Is this person stopped?» as SQL, for a list of people: `person` is the caller's own expression of the Telegram user
 * (chat) id. A stop on everything stops the greetings too. The alias is this fragment's own. Ask the probe first.
 */
export function stoppedSql(person: SQL, kind: 'any' | 'greeting'): SQL<boolean> {
  const scopes = kind === 'greeting' ? sql`cs.scope IN ('all', 'greetings')` : sql`cs.scope = 'all'`;
  return sql<boolean>`EXISTS (
    SELECT 1 FROM agent_contact_stops cs
     WHERE cs.tg_user_id = ${person} AND cs.lifted_at IS NULL AND ${scopes}
  )`;
}

export interface StopInput {
  tgUserId: bigint;
  scope: StopScope;
  source: StopSource;
  /** Their own words, clipped; blanked when the chat is purged. */
  said?: string | null;
  clientId?: string | null;
  leadId?: string | null;
  /**
   * WHEN they said it. A stop one of ours lifted is not brought back by the same old line read again — only by a
   * line written after the lift.
   */
  at: Date;
}

/**
 * Remember a stop. True when it stands NEWLY. A second «yozmang» changes nothing; one after a lift stands again. Never
 * throws: it rides beside an answer to the customer, which must not fail with it.
 */
export async function stopPerson(input: StopInput): Promise<boolean> {
  try {
    if (!(await contactStopsReady())) return false;
    const said = input.said ? [...input.said.trim()].slice(0, 200).join('') || null : null;
    const values = {
      source: input.source,
      said,
      clientId: input.clientId ?? null,
      leadId: input.leadId ?? null,
      createdAt: input.at,
    };
    const rows = await db
      .insert(agentContactStops)
      .values({ tgUserId: input.tgUserId, scope: input.scope, ...values })
      .onConflictDoUpdate({
        target: [agentContactStops.tgUserId, agentContactStops.scope],
        set: { ...values, liftedBy: null, liftedAt: null },
        setWhere: sql`${agentContactStops.liftedAt} IS NOT NULL AND ${agentContactStops.liftedAt} < ${input.at.toISOString()}::timestamptz`,
      })
      .returning({ scope: agentContactStops.scope });
    return rows.length > 0;
  } catch (err) {
    logger.error({ err }, '[contact-stops] a stop was not stored');
    return false;
  }
}

/** `stoppedSql`'s question about ONE person, asked right before a message leaves. False behind the migration. */
export async function isStopped(tgUserId: bigint, kind: 'any' | 'greeting'): Promise<boolean> {
  if (!(await contactStopsReady())) return false;
  const [row] = await db.execute<{ stopped: boolean }>(sql`SELECT ${stoppedSql(sql`${tgUserId}::bigint`, kind)} AS stopped`);
  return row?.stopped === true;
}

/** Does a stop that covers greetings stand for this person? */
export const greetingsStopped = (tgUserId: bigint) => isStopped(tgUserId, 'greeting');

/** One of ours takes a stop off. The caller has asked who may (super_admin). False when none stood. */
export async function liftStop(tgUserId: bigint, scope: StopScope, ctx: AuditContext, now = new Date()): Promise<boolean> {
  if (!(await contactStopsReady())) return false;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(agentContactStops)
      .set({ liftedBy: ctx.actorId ?? null, liftedAt: now })
      .where(
        and(
          eq(agentContactStops.tgUserId, tgUserId),
          eq(agentContactStops.scope, scope),
          isNull(agentContactStops.liftedAt),
        ),
      )
      .returning({ clientId: agentContactStops.clientId, leadId: agentContactStops.leadId, source: agentContactStops.source });
    if (!row) return false;
    const about = row.clientId
      ? { entityType: 'client', entityId: row.clientId }
      : row.leadId
        ? { entityType: 'lead', entityId: row.leadId }
        : { entityType: 'user', entityId: ctx.actorId! };
    await writeAudit(tx, ctx, {
      ...about,
      action: 'update',
      before: { contactStop: `${scope}:${row.source}` },
      after: { contactStop: null },
    });
    return true;
  });
}

export interface LiveStop {
  tgUserId: string;
  scope: StopScope;
  source: StopSource;
  said: string | null;
  at: Date;
  clientId: string | null;
  code: string | null;
  name: string | null;
  leadId: string | null;
  leadName: string | null;
}

/** The stops that stand, newest first, with the count of all of them; null when 0166 is not there. */
export async function liveStops(limit = 50): Promise<{ rows: LiveStop[]; total: number } | null> {
  if (!(await contactStopsReady())) return null;
  // A person stopped in the bot or by a chat with no code is still named when their phone is linked to one.
  const rows = await db
    .select({
      tgUserId: sql<string>`${agentContactStops.tgUserId}::text`,
      scope: agentContactStops.scope,
      source: agentContactStops.source,
      said: agentContactStops.said,
      at: agentContactStops.createdAt,
      clientId: agentContactStops.clientId,
      code: sql<string | null>`(SELECT c.client_code FROM clients c WHERE c.id = agent_contact_stops.client_id)`,
      name: sql<string | null>`(SELECT c.name FROM clients c WHERE c.id = agent_contact_stops.client_id)`,
      leadId: agentContactStops.leadId,
      leadName: sql<string | null>`(SELECT l.name FROM leads l WHERE l.id = agent_contact_stops.lead_id)`,
      total: sql<number>`count(*) OVER ()::int`,
    })
    .from(agentContactStops)
    .where(isNull(agentContactStops.liftedAt))
    .orderBy(desc(agentContactStops.createdAt))
    .limit(limit);
  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map(({ total: _total, ...r }) => ({ ...r, scope: r.scope as StopScope, source: r.source as StopSource })),
  };
}
