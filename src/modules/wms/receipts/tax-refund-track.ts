import { and, asc, eq, sql } from 'drizzle-orm';
import { isUuidShaped } from '../../platform/audit/fields';
import { writeAudit } from '../../platform/audit/service';
import { db, type Tx } from '../../platform/db/client';
import { factories, taxRefundAgents, taxRefundTracks } from '../../platform/db/schema';
import { saveFactory } from '../pickups/service';
import type { TaxRefundWriteCtx } from './tax-refund';
import { taxRefundSql } from './tax-refund-sql';
import { mayMoveTrack, TrackError } from './tax-refund-track-door';
import { taxRefundTracksReady } from './taxrefund-ready';
import {
  isTrackStage,
  TRACK_MARK,
  TRACK_NAME_MAX,
  TRACK_REASON_MIN,
  type TrackFace,
  type TrackStage,
} from './tax-refund-track-rules';

/**
 * The ONE writer of a tax refund's progress (0167, docs/TAX-REFUND-NAZORATI.md):
 * which factory's WeChat group, which agent, which stage. The stage is pressed
 * by a person — a personal WeChat group cannot be read, and the agent has no
 * door here (his 8b).
 */

const lockKey = (receiptId: string) => `tax-refund-track:${receiptId}`;

interface Standing {
  warehouseId: string;
  stage: TrackStage | null;
  factoryId: string | null;
  factoryName: string | null;
  agentId: string | null;
  agentName: string | null;
  reason: string | null;
}

/** The prixod's mark and its row, under this prixod's own key: two presses are ordered, and no cargo lock is held. */
async function standingInTx(tx: Tx, receiptId: string): Promise<Standing> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey(receiptId)}))`);
  const rows = (await tx.execute(sql`
    SELECT r.warehouse_id::text AS warehouse_id, tr.stage, tr.reason,
           tr.factory_id::text AS factory_id, f.name AS factory_name,
           tr.agent_id::text AS agent_id, a.name AS agent_name
      FROM receipts r
      LEFT JOIN tax_refund_tracks tr ON tr.receipt_id = r.id
      LEFT JOIN factories f ON f.id = tr.factory_id
      LEFT JOIN tax_refund_agents a ON a.id = tr.agent_id
     WHERE r.id = ${receiptId}::uuid AND r.status = 'confirmed' AND ${taxRefundSql(sql`r.id`)}
  `)) as unknown as {
    warehouse_id: string;
    stage: string | null;
    reason: string | null;
    factory_id: string | null;
    factory_name: string | null;
    agent_id: string | null;
    agent_name: string | null;
  }[];
  const row = rows[0];
  if (!row) throw new TrackError('not_found');
  return {
    warehouseId: row.warehouse_id,
    stage: isTrackStage(row.stage) ? row.stage : null,
    factoryId: row.factory_id,
    factoryName: row.factory_name,
    agentId: row.agent_id,
    agentName: row.agent_name,
    reason: row.reason,
  };
}

async function openDoor(receiptId: string, ctx: TaxRefundWriteCtx): Promise<void> {
  if (!isUuidShaped(receiptId)) throw new TrackError('not_found');
  if (!mayMoveTrack(ctx.actor)) throw new TrackError('not_allowed');
  if (!(await taxRefundTracksReady())) throw new TrackError('server_behind');
}

/** What the presser SAW, or the press is refused: a colleague's move is never overwritten unseen. */
function assertSeen(standing: Standing, seen: TrackFace): void {
  if ((standing.stage ?? 'none') !== seen) throw new TrackError('changed');
}

async function writeTrack(
  tx: Tx,
  receiptId: string,
  before: Standing,
  after: Omit<Standing, 'warehouseId' | 'stage'> & { stage: TrackStage },
  ctx: TaxRefundWriteCtx,
): Promise<boolean> {
  const was: Record<string, string | null> = {
    taxRefundStage: before.stage && `${TRACK_MARK[before.stage]} ${before.stage}`,
    taxRefundFactory: before.factoryName,
    taxRefundAgent: before.agentName,
    taxRefundReason: before.reason,
  };
  const now: Record<string, string | null> = {
    taxRefundStage: `${TRACK_MARK[after.stage]} ${after.stage}`,
    taxRefundFactory: after.factoryName,
    taxRefundAgent: after.agentName,
    taxRefundReason: after.reason,
  };
  const moved = Object.keys(now).filter((key) => was[key] !== now[key]);
  if (moved.length === 0 && before.factoryId === after.factoryId && before.agentId === after.agentId) return false;
  const at = new Date();
  // The waiting clock is the STAGE's: correcting the factory restarts nothing.
  const stageMoved = before.stage !== after.stage;
  await tx
    .insert(taxRefundTracks)
    .values({
      receiptId,
      factoryId: after.factoryId!,
      agentId: after.agentId,
      stage: after.stage,
      reason: after.reason,
      stageBy: ctx.actor.id,
      stageAt: at,
      updatedAt: at,
    })
    .onConflictDoUpdate({
      target: taxRefundTracks.receiptId,
      set: {
        factoryId: after.factoryId!,
        agentId: after.agentId,
        stage: after.stage,
        reason: after.reason,
        ...(stageMoved ? { stageBy: ctx.actor.id, stageAt: at } : {}),
        updatedAt: at,
      },
    });
  await writeAudit(
    tx,
    {
      actorId: ctx.actor.id,
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent ?? null,
      warehouseId: before.warehouseId,
    },
    {
      entityType: 'receipt',
      entityId: receiptId,
      action: 'update',
      before: Object.fromEntries(moved.map((key) => [key, was[key] ?? null])),
      after: Object.fromEntries(moved.map((key) => [key, now[key] ?? null])),
    },
  );
  return true;
}

export interface PlaceInput {
  receiptId: string;
  seenStage: TrackFace;
  /** One of the directory, or a name typed here — a typed name that exists IS that factory. */
  factoryId?: string | null;
  factoryName?: string | null;
  /** The same for the agent; neither = the group is open and the agent is not in it yet. */
  agentId?: string | null;
  agentName?: string | null;
}

async function resolveFactory(input: PlaceInput, ctx: TaxRefundWriteCtx): Promise<{ id: string; name: string }> {
  if (input.factoryId) {
    if (!isUuidShaped(input.factoryId)) throw new TrackError('validation');
    const row = await db.query.factories.findFirst({
      where: eq(factories.id, input.factoryId),
      columns: { id: true, name: true },
    });
    if (!row) throw new TrackError('validation');
    return row;
  }
  const name = (input.factoryName ?? '').trim();
  if (!name) throw new TrackError('factory_required');
  if (name.length > TRACK_NAME_MAX) throw new TrackError('validation');
  const [known] = await db
    .select({ id: factories.id, name: factories.name })
    .from(factories)
    .where(sql`lower(btrim(${factories.name})) = lower(${name})`)
    .orderBy(sql`${factories.active} DESC`, asc(factories.createdAt))
    .limit(1);
  if (known) return known;
  // A name and nothing else: no address, so no geocoder is asked.
  const made = await saveFactory({ name }, { actorId: ctx.actor.id, ip: ctx.ip, userAgent: ctx.userAgent });
  return { id: made.id, name };
}

async function resolveAgent(input: PlaceInput, ctx: TaxRefundWriteCtx): Promise<{ id: string; name: string } | null> {
  if (input.agentId) {
    if (!isUuidShaped(input.agentId)) throw new TrackError('validation');
    const [row] = await db
      .select({ id: taxRefundAgents.id, name: taxRefundAgents.name })
      .from(taxRefundAgents)
      .where(eq(taxRefundAgents.id, input.agentId));
    if (!row) throw new TrackError('validation');
    return row;
  }
  const name = (input.agentName ?? '').trim();
  if (!name) return null;
  if (name.length > TRACK_NAME_MAX) throw new TrackError('validation');
  // A hidden agent typed again is that agent, back at work.
  const [row] = (await db.execute(sql`
    INSERT INTO tax_refund_agents (name, created_by) VALUES (${name}, ${ctx.actor.id}::uuid)
    ON CONFLICT (lower(name)) DO UPDATE SET active = true
    RETURNING id::text AS id, name
  `)) as unknown as { id: string; name: string }[];
  return row!;
}

/**
 * «The group is open» and «the agent is in it» — one press, because at the
 * second prixod of a factory both are already true. A refund past that point
 * keeps its stage while the factory or the agent is corrected; taking the
 * agent OUT of the group takes the refund back to «group».
 */
export async function placeInGroup(input: PlaceInput, ctx: TaxRefundWriteCtx): Promise<{ changed: boolean }> {
  await openDoor(input.receiptId, ctx);
  // Asked before a typed factory is written to the directory: a refused press leaves nothing behind.
  await db.transaction(async (tx) => assertSeen(await standingInTx(tx, input.receiptId), input.seenStage));
  const factory = await resolveFactory(input, ctx);
  const agent = await resolveAgent(input, ctx);
  const changed = await db.transaction(async (tx) => {
    const standing = await standingInTx(tx, input.receiptId);
    assertSeen(standing, input.seenStage);
    const kept = standing.stage && standing.stage !== 'group' ? standing.stage : 'agent';
    const stage: TrackStage = agent ? kept : standing.stage === 'failed' ? 'failed' : 'group';
    return writeTrack(
      tx,
      input.receiptId,
      standing,
      {
        stage,
        factoryId: factory.id,
        factoryName: factory.name,
        agentId: agent?.id ?? null,
        agentName: agent?.name ?? null,
        reason: stage === 'failed' ? standing.reason : null,
      },
      ctx,
    );
  });
  return { changed };
}

/** The stage, forward or back. The factory says when it is done (his 7); a person presses it. */
export async function moveTrack(
  input: { receiptId: string; seenStage: TrackFace; to: TrackStage; reason?: string | null },
  ctx: TaxRefundWriteCtx,
): Promise<{ changed: boolean }> {
  await openDoor(input.receiptId, ctx);
  if (!isTrackStage(input.to)) throw new TrackError('validation');
  const reason = (input.reason ?? '').trim().slice(0, 300);
  if (input.to === 'failed' && reason.length < TRACK_REASON_MIN) throw new TrackError('reason_required');
  const changed = await db.transaction(async (tx) => {
    const standing = await standingInTx(tx, input.receiptId);
    assertSeen(standing, input.seenStage);
    if (!standing.stage) throw new TrackError('no_group');
    if (input.to !== 'group' && input.to !== 'failed' && !standing.agentId) throw new TrackError('no_agent');
    return writeTrack(
      tx,
      input.receiptId,
      standing,
      { ...standing, stage: input.to, reason: input.to === 'failed' ? reason : null },
      ctx,
    );
  });
  return { changed };
}

export async function listTaxRefundAgents(
  opts: { includeHidden?: boolean } = {},
): Promise<{ id: string; name: string; active: boolean }[]> {
  if (!(await taxRefundTracksReady())) return [];
  return db
    .select({ id: taxRefundAgents.id, name: taxRefundAgents.name, active: taxRefundAgents.active })
    .from(taxRefundAgents)
    .where(opts.includeHidden ? undefined : eq(taxRefundAgents.active, true))
    .orderBy(asc(taxRefundAgents.name));
}

export async function setTaxRefundAgentActive(agentId: string, active: boolean, ctx: TaxRefundWriteCtx): Promise<void> {
  if (!mayMoveTrack(ctx.actor)) throw new TrackError('not_allowed');
  if (!isUuidShaped(agentId)) throw new TrackError('validation');
  if (!(await taxRefundTracksReady())) throw new TrackError('server_behind');
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(taxRefundAgents)
      .set({ active })
      .where(and(eq(taxRefundAgents.id, agentId), eq(taxRefundAgents.active, !active)))
      .returning({ name: taxRefundAgents.name });
    if (!row) return;
    await writeAudit(
      tx,
      { actorId: ctx.actor.id, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null },
      { entityType: 'tax_refund_agent', entityId: agentId, action: 'update', before: { active: !active }, after: { active } },
    );
  });
}
