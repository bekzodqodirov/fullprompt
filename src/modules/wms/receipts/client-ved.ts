import { eq, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { clients, clientVeds, staffAway, users } from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { isUuidShaped } from '../../platform/audit/fields';
import { vedRotaPool } from '../calc/service';
import { questionsReady } from './questions-ready';
import { shareOut } from './question-rules';

/**
 * Which VED works which client (0180, docs/PRIXOD-TARTIBI.md): one client, one
 * VED, so the person who made his last papers makes the next. The ONE writer
 * of `client_veds` and `staff_away`.
 *
 * Every write takes ONE advisory lock: sharing out reads what everybody holds.
 */
const LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('client-veds'))`;
/** «How busy is this client»: his prixods of the last ninety days. */
const BUSY_DAYS = 90;

export type VedRefusal = 'server_behind' | 'not_found' | 'not_a_ved' | 'nobody' | 'dates';
export class VedError extends Error {
  constructor(public readonly code: VedRefusal) {
    super(code);
  }
}

export interface VedMember {
  id: string;
  name: string;
  clients: number;
  /** Prixods of the last ninety days of those clients. */
  prixods: number;
  away: boolean;
}

const prixodsOf = (client: ReturnType<typeof sql>) => sql`(
  SELECT count(*) FROM receipts r
   WHERE r.client_id = ${client} AND r.status = 'confirmed' AND r.voided_at IS NULL
     AND r.received_at > now() - make_interval(days => ${BUSY_DAYS})
)`;

/** Everybody who may calculate, plus whoever still holds a client — a leaver's clients must not vanish from the page. */
export async function vedTeam(): Promise<VedMember[]> {
  if (!(await questionsReady())) return [];
  const pool = await vedRotaPool();
  const rows = (await db.execute(sql`
    SELECT u.id::text AS id, u.full_name AS name, a.user_id IS NOT NULL AS away,
           count(c.id)::int AS clients,
           coalesce(sum(CASE WHEN c.id IS NULL THEN 0 ELSE ${prixodsOf(sql`c.id`)} END), 0)::int AS prixods
      FROM users u
      LEFT JOIN client_veds cv ON cv.user_id = u.id
      LEFT JOIN clients c ON c.id = cv.client_id AND c.active
      LEFT JOIN staff_away a ON a.user_id = u.id
     WHERE cv.user_id IS NOT NULL
        ${pool.length > 0 ? sql`OR u.id IN (${sql.join(pool.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
     GROUP BY u.id, u.full_name, a.user_id
     ORDER BY u.full_name, u.id
  `)) as unknown as VedMember[];
  return [...rows];
}

/** The people a client may be tied to and the ones away — what `vedToday` asks, read once per screen. */
export async function vedsToday(): Promise<{ team: string[]; away: Set<string> }> {
  const [team, away] = await Promise.all([
    db.selectDistinct({ id: clientVeds.userId }).from(clientVeds),
    db.select({ id: staffAway.userId }).from(staffAway),
  ]);
  const pool = new Set(await vedRotaPool());
  return { team: team.map((row) => row.id).filter((id) => pool.has(id)), away: new Set(away.map((row) => row.id)) };
}

/**
 * Shares the clients nobody works among `team`. `again` = all of them anew
 * (the first day, or a VED who came or left); otherwise a tie somebody chose
 * stays — but a client tied to a person outside the team is shared out too,
 * or a leaver's clients would wait for him for ever.
 */
export async function shareClients(team: string[], again: boolean, ctx: AuditContext): Promise<number> {
  if (!(await questionsReady())) throw new VedError('server_behind');
  const pool = new Set(await vedRotaPool());
  const ids = [...new Set(team)].filter((id) => pool.has(id));
  if (ids.length === 0) throw new VedError('nobody');
  return db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const rows = (await tx.execute(sql`
      SELECT c.id::text AS id, cv.user_id::text AS ved, ${prixodsOf(sql`c.id`)}::int AS prixods
        FROM clients c LEFT JOIN client_veds cv ON cv.client_id = c.id
       WHERE c.active
    `)) as unknown as { id: string; ved: string | null; prixods: number }[];
    const stays = (row: { ved: string | null }) => !again && row.ved !== null && ids.includes(row.ved);
    const load = new Map(ids.map((id) => [id, { prixods: 0, clients: 0 }]));
    for (const row of rows) {
      if (!stays(row)) continue;
      const mine = load.get(row.ved!)!;
      mine.prixods += row.prixods;
      mine.clients += 1;
    }
    const given = shareOut(rows.filter((row) => !stays(row)), ids, load);
    const values = [...given].map(([clientId, userId]) => ({ clientId, userId, assignedBy: ctx.actorId, assignedAt: new Date() }));
    for (let i = 0; i < values.length; i += 500) {
      await tx
        .insert(clientVeds)
        .values(values.slice(i, i + 500))
        .onConflictDoUpdate({
          target: clientVeds.clientId,
          set: { userId: sql`excluded.user_id`, assignedBy: sql`excluded.assigned_by`, assignedAt: sql`excluded.assigned_at` },
        });
    }
    return values.length;
  });
}

/** One client to one VED, by hand. */
export async function setClientVed(clientId: string, userId: string, ctx: AuditContext): Promise<void> {
  if (!(await questionsReady())) throw new VedError('server_behind');
  if (!isUuidShaped(clientId) || !isUuidShaped(userId)) throw new VedError('not_found');
  if (!(await vedRotaPool()).includes(userId)) throw new VedError('not_a_ved');
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const [client] = await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId));
    if (!client) throw new VedError('not_found');
    const [was] = await tx.select({ userId: clientVeds.userId }).from(clientVeds).where(eq(clientVeds.clientId, clientId));
    if (was?.userId === userId) return;
    await tx
      .insert(clientVeds)
      .values({ clientId, userId, assignedBy: ctx.actorId })
      .onConflictDoUpdate({
        target: clientVeds.clientId,
        set: { userId, assignedBy: ctx.actorId, assignedAt: new Date() },
      });
    await writeAudit(tx, ctx, {
      entityType: 'client',
      entityId: clientId,
      action: 'update',
      before: { clientVed: was?.userId ?? null },
      after: { clientVed: userId },
    });
  });
}

export async function setAway(userId: string, away: boolean, ctx: AuditContext): Promise<void> {
  if (!(await questionsReady())) throw new VedError('server_behind');
  if (!isUuidShaped(userId)) throw new VedError('not_found');
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const [person] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!person) throw new VedError('not_found');
    const moved = away
      ? await tx.insert(staffAway).values({ userId, setBy: ctx.actorId }).onConflictDoNothing().returning({ id: staffAway.userId })
      : await tx.delete(staffAway).where(eq(staffAway.userId, userId)).returning({ id: staffAway.userId });
    if (moved.length === 0) return;
    await writeAudit(tx, ctx, {
      entityType: 'user',
      entityId: userId,
      action: 'update',
      before: { away: away ? null : '🚫' },
      after: { away: away ? '🚫' : null },
    });
  });
}

/**
 * A client whose cargo just came and whom no VED works: to whoever of the team
 * has the least. The team is the people clients were shared among — until the
 * admin shares them out for the first time nobody is chosen, and the list says
 * so in words.
 */
export async function tieOnReceipt(event: { payload: Record<string, unknown> }): Promise<void> {
  const receiptId = event.payload.receiptId;
  if (typeof receiptId !== 'string' || !isUuidShaped(receiptId) || !(await questionsReady())) return;
  const { team, away } = await vedsToday();
  const here = team.filter((id) => !away.has(id));
  if (here.length === 0) return;
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    const [row] = (await tx.execute(sql`
      SELECT r.client_id::text AS id FROM receipts r
       WHERE r.id = ${receiptId}::uuid AND r.client_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM client_veds cv WHERE cv.client_id = r.client_id)
    `)) as unknown as { id: string }[];
    if (!row) return;
    const held = (await tx.execute(sql`
      SELECT cv.user_id::text AS id, count(*)::int AS clients, coalesce(sum(${prixodsOf(sql`cv.client_id`)}), 0)::int AS prixods
        FROM client_veds cv WHERE cv.user_id IN (${sql.join(here.map((id) => sql`${id}::uuid`), sql`, `)})
       GROUP BY cv.user_id
    `)) as unknown as { id: string; clients: number; prixods: number }[];
    const userId = shareOut([{ id: row.id, prixods: 1 }], here, new Map(held.map((h) => [h.id, h]))).get(row.id)!;
    await tx.insert(clientVeds).values({ clientId: row.id, userId }).onConflictDoNothing();
  });
}

/** The page's client rows: who works each, the busiest first. */
export async function clientVedRows(filter: { q?: string; ved?: string | null }): Promise<
  { id: string; code: string; name: string; vedId: string | null; prixods: number }[]
> {
  if (!(await questionsReady())) return [];
  const q = (filter.q ?? '').trim();
  const rows = (await db.execute(sql`
    SELECT c.id::text AS id, c.client_code AS code, c.name, cv.user_id::text AS "vedId", ${prixodsOf(sql`c.id`)}::int AS prixods
      FROM clients c LEFT JOIN client_veds cv ON cv.client_id = c.id
     WHERE c.active
       ${q ? sql`AND (c.client_code ILIKE ${`%${q.replace(/[\\%_]/g, '\\$&')}%`} OR c.name ILIKE ${`%${q.replace(/[\\%_]/g, '\\$&')}%`})` : sql``}
       ${filter.ved === null ? sql`AND cv.user_id IS NULL` : filter.ved ? sql`AND cv.user_id = ${filter.ved}::uuid` : sql``}
     ORDER BY 5 DESC, c.client_code
  `)) as unknown as { id: string; code: string; name: string; vedId: string | null; prixods: number }[];
  return [...rows];
}

