import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type Db, type Tx } from '../../platform/db/client';
import {
  batches,
  boxes,
  boxMovements,
  crates,
  loadPlanLines,
  loadPlans,
  loadPlanVersions,
  receiptLots,
  truckPresets,
  warehouses,
} from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { cancelTasksFor } from '../../platform/tasks/service';
import { retireTaskCopiesSoon } from '../../platform/notifications/retire-tasks';
import { emitEvent } from '../../platform/events/service';
import { PLANNABLE_STATUSES } from '../boxes/shelf';
import { unreadyInPlan } from '../receipts/gate';
import { nextBatchCode } from '../codes';
import { mintBatchPairCode } from '../tracking/devices';
import {
  approveFactoryLoads,
  offerFactoryLoads,
  planFactoryReady,
  readFactoryPicks,
  type FactoryChange,
} from './factory';
import { notifyFactoryChanges } from './factory-notice';
import {
  lotSplitAt,
  planRoadReady,
  roadLock,
  roadPartsOfVersion,
  setRoadOwed,
  writeRoadParts,
} from './road';

export class PlanError extends Error {
  constructor(
    public readonly code: string,
    public readonly detail?: string,
  ) {
    super(code);
  }
}

export const planLineSchema = z.object({
  lotId: z.string().uuid(),
  boxCount: z.number().int().min(1).max(10_000),
});

export const submitPlanSchema = z.object({
  /** Present on resubmit after changes_requested. */
  planId: z.string().uuid().optional(),
  originWarehouseId: z.string().uuid(),
  destWarehouseId: z.string().uuid(),
  truckPresetId: z.string().uuid().optional(),
  maxKg: z.number().positive().max(100_000).optional(),
  maxM3: z.number().positive().max(1_000).optional(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Loose (un-crated) boxes only; crated cargo goes via crateIds. */
  lines: z.array(planLineSchema).max(500),
  /** Whole crates — each counts as one place; boxes come from the crate. */
  crateIds: z.array(z.string().uuid()).max(200).optional(),
  /**
   * «🚚 Yo'ldagi yuklar ham» (docs/YOLDAGI-YUK.md §5): a loose line may also
   * take cartons still on a truck bound for the origin. The editor sends counts
   * only; the server splits each line shelf first.
   */
  road: z.boolean().optional(),
  /** Why cargo that is not «Tayyor» goes anyway (part 6) — an admin's word; the action judges who typed it. */
  unreadyReason: z.string().max(300).optional(),
  /**
   * Cargo still at a factory (docs/ZAVOD-PLANDA.md): one owner's whole load on
   * one trip. WHICH load only — what is in it the server reads itself.
   */
  factory: z
    .array(
      z.object({
        pickupId: z.string().uuid(),
        clientId: z.string().uuid().nullable(),
        marking: z.string().trim().min(1).max(200).nullable(),
      }),
    )
    .max(100)
    .optional(),
});
export type SubmitPlanInput = z.infer<typeof submitPlanSchema>;

/**
 * How many LOOSE boxes of a lot are still available to plan: free on the
 * origin WH's shelf (`PLANNABLE_STATUSES` — cargo a truck unloaded at a
 * collection warehouse stands `ready_for_pickup`, and Andijan → Tashkent is
 * exactly that cargo), not reserved by another batch and not packed in a
 * crate (crated cargo is planned as whole crates — one place each).
 */
/**
 * How many boxes of each lot are free to plan, right now.
 *
 * Takes the handle rather than reaching for `db`, and both halves of that
 * matter. `submitPlan` calls this from INSIDE its transaction, so on the
 * module handle it asked the pool for an eleventh connection while holding
 * one of the ten — the deadlock of #714, in the warehouse's plan-submit
 * path. And it read a snapshot on a connection that holds none of the
 * transaction's locks, so the «insufficient_stock» check was answered from
 * outside the very transaction that is supposed to make it true.
 */
export async function availableByLot(
  originWarehouseId: string,
  lotIds: string[],
  handle: Db | Tx = db,
) {
  if (lotIds.length === 0) return new Map<string, number>();
  const rows = await handle
    .select({ lotId: boxes.lotId, n: sql<number>`count(*)` })
    .from(boxes)
    .where(
      and(
        inArray(boxes.lotId, lotIds),
        inArray(boxes.status, [...PLANNABLE_STATUSES]),
        eq(boxes.currentWarehouseId, originWarehouseId),
        isNull(boxes.crateId),
      ),
    )
    .groupBy(boxes.lotId);
  return new Map(rows.map((r) => [r.lotId, Number(r.n)]));
}

/**
 * Submit a plan version to the agent (W3). The editor keeps its draft
 * client-side; the first submit creates the plan (status pending_agent),
 * a resubmit after changes_requested adds version N+1. Versions are
 * immutable snapshots.
 */
export async function submitPlan(input: SubmitPlanInput, ctx: AuditContext, opts: { unreadyReason?: string } = {}) {
  if (!ctx.actorId) throw new PlanError('unauthenticated');
  const actorId = ctx.actorId;
  if (input.originWarehouseId === input.destWarehouseId) throw new PlanError('same_warehouse');

  const crateIds = [...new Set(input.crateIds ?? [])];
  if (input.lines.length === 0 && crateIds.length === 0 && !input.factory?.length) {
    throw new PlanError('validation');
  }
  // On the pool, before the transaction (#714): is the road part on this server?
  const road = await planRoadReady();
  const withRoad = road.on && input.road === true;
  const factoryOn = await planFactoryReady();
  const unready = await unreadyInPlan({ ...input, lotIds: input.lines.map((line) => line.lotId), crateIds });
  if (unready.length > 0 && !opts.unreadyReason) throw new PlanError('prixod_not_ready', unready.join(', '));

  return db.transaction(async (tx) => {
    // Whole crates → per-lot lines carrying the crate id, so approval can
    // reserve EXACTLY the crate's boxes (a crate is one place, spec change).
    const crateLines: { lotId: string; boxCount: number; crateId: string }[] = [];
    if (crateIds.length) {
      const crateRows = await tx
        .select()
        .from(crates)
        .where(inArray(crates.id, crateIds));
      for (const crateId of crateIds) {
        const crate = crateRows.find((c) => c.id === crateId);
        if (
          !crate ||
          crate.status !== 'active' ||
          crate.warehouseId !== input.originWarehouseId
        ) {
          throw new PlanError('crate_not_available', crate?.code);
        }
      }
      const crateBoxes = await tx
        .select({ crateId: boxes.crateId, lotId: boxes.lotId, n: sql<number>`count(*)` })
        .from(boxes)
        .where(
          and(
            inArray(boxes.crateId, crateIds),
            inArray(boxes.status, [...PLANNABLE_STATUSES]),
            eq(boxes.currentWarehouseId, input.originWarehouseId),
          ),
        )
        .groupBy(boxes.crateId, boxes.lotId);
      for (const row of crateBoxes) {
        crateLines.push({ lotId: row.lotId, boxCount: Number(row.n), crateId: row.crateId! });
      }
      for (const crateId of crateIds) {
        if (!crateLines.some((l) => l.crateId === crateId)) {
          throw new PlanError('crate_not_available', crateRows.find((c) => c.id === crateId)?.code);
        }
      }

      // A crate promised to another live plan cannot be promised twice: the
      // first approval reserves its boxes, and the second plan's verdict then
      // died mid-transaction on a bare insufficient_stock — the agent's
      // recorded approval rolled back for a reason the screen could not name.
      // Refuse at submit, where the planner can still pick another crate.
      const taken = await tx
        .select({ code: crates.code })
        .from(loadPlanLines)
        .innerJoin(loadPlanVersions, eq(loadPlanLines.versionId, loadPlanVersions.id))
        .innerJoin(loadPlans, eq(loadPlanVersions.planId, loadPlans.id))
        .innerJoin(crates, eq(loadPlanLines.crateId, crates.id))
        .where(
          and(
            inArray(loadPlanLines.crateId, crateIds),
            eq(loadPlans.currentVersionNo, loadPlanVersions.versionNo),
            inArray(loadPlans.status, ['pending_agent', 'approved', 'loading']),
            input.planId ? ne(loadPlans.id, input.planId) : undefined,
          ),
        )
        .limit(1);
      if (taken.length) throw new PlanError('crate_on_another_plan', taken[0]!.code);
    }

    const lotIds = [...new Set([...input.lines, ...crateLines].map((l) => l.lotId))];
    const lots = lotIds.length
      ? await tx.select().from(receiptLots).where(inArray(receiptLots.id, lotIds))
      : [];
    if (lots.length !== lotIds.length) throw new PlanError('lot_not_found');
    const lotById = new Map(lots.map((l) => [l.id, l]));

    // The road part of each loose line, shelf first. With the box off (or 0137
    // not here) a line takes the shelf alone, exactly as before. Shelf and road
    // come from ONE statement, so a landing between two reads is never counted
    // on both sides. Nothing is locked: a submit reserves nothing.
    const roadPart = new Map<string, number>();
    if (withRoad) {
      const split = await lotSplitAt(
        tx,
        input.originWarehouseId,
        input.lines.map((l) => l.lotId),
      );
      for (const line of input.lines) {
        const at = split.get(line.lotId);
        const shelf = at?.shelf ?? 0;
        const free = shelf + (at?.roadFree ?? 0);
        if (line.boxCount > free) {
          throw new PlanError('insufficient_stock', `${line.lotId}:${free}`);
        }
        if (line.boxCount > shelf) roadPart.set(line.lotId, line.boxCount - shelf);
      }
    } else {
      const available = await availableByLot(
        input.originWarehouseId,
        input.lines.map((l) => l.lotId),
        tx,
      );
      for (const line of input.lines) {
        const free = available.get(line.lotId) ?? 0;
        if (line.boxCount > free) {
          throw new PlanError('insufficient_stock', `${line.lotId}:${free}`);
        }
      }
    }

    // Per-line kg/m³ pro-rated from the lot totals.
    const computed = [
      ...input.lines.map((line) => ({ ...line, crateId: null as string | null })),
      ...crateLines,
    ].map((line) => {
      const lot = lotById.get(line.lotId)!;
      const perBoxKg = Number(lot.totalWeightKg) / lot.boxCount;
      const perBoxM3 = Number(lot.totalVolumeM3) / lot.boxCount;
      return {
        ...line,
        kg: Math.round(perBoxKg * line.boxCount * 1000) / 1000,
        m3: Math.round(perBoxM3 * line.boxCount * 10_000) / 10_000,
      };
    });
    // Cargo still at a factory: counted by what the trip says today, its
    // unknown kilos and cubic metres left out and named on every screen.
    const picked = await readFactoryPicks(tx, factoryOn, input.originWarehouseId, input.factory ?? []);
    if ('refused' in picked) throw new PlanError(picked.refused, picked.detail);
    const factoryBoxes = picked.loads.reduce((a, l) => a + l.sum.boxes, 0);
    const totalBoxes = computed.reduce((a, l) => a + l.boxCount, 0) + factoryBoxes;
    const totalKg =
      Math.round(
        (computed.reduce((a, l) => a + l.kg, 0) + picked.loads.reduce((a, l) => a + l.sum.kg, 0)) * 1000,
      ) / 1000;
    const totalM3 =
      Math.round(
        (computed.reduce((a, l) => a + l.m3, 0) + picked.loads.reduce((a, l) => a + l.sum.m3, 0)) * 10_000,
      ) / 10_000;

    let preset = null;
    if (input.truckPresetId) {
      preset = await tx.query.truckPresets.findFirst({
        where: eq(truckPresets.id, input.truckPresetId),
      });
      if (!preset) throw new PlanError('preset_not_found');
    }
    const maxKg = input.maxKg ?? (preset ? Number(preset.maxKg) : null);
    const maxM3 = input.maxM3 ?? (preset ? Number(preset.maxM3) : null);

    let plan;
    if (input.planId) {
      plan = await tx.query.loadPlans.findFirst({ where: eq(loadPlans.id, input.planId) });
      if (!plan) throw new PlanError('plan_not_found');
      if (!['changes_requested', 'pending_agent'].includes(plan.status)) {
        throw new PlanError('plan_not_editable');
      }
      [plan] = await tx
        .update(loadPlans)
        .set({
          truckPresetId: input.truckPresetId ?? plan.truckPresetId,
          maxKg: maxKg != null ? String(maxKg) : plan.maxKg,
          maxM3: maxM3 != null ? String(maxM3) : plan.maxM3,
          targetDate: input.targetDate ?? plan.targetDate,
          status: 'pending_agent',
          currentVersionNo: plan.currentVersionNo + 1,
        })
        .where(eq(loadPlans.id, plan.id))
        .returning();
    } else {
      [plan] = await tx
        .insert(loadPlans)
        .values({
          originWarehouseId: input.originWarehouseId,
          destWarehouseId: input.destWarehouseId,
          truckPresetId: input.truckPresetId ?? null,
          maxKg: maxKg != null ? String(maxKg) : null,
          maxM3: maxM3 != null ? String(maxM3) : null,
          targetDate: input.targetDate ?? null,
          status: 'pending_agent',
          currentVersionNo: 1,
          createdBy: actorId,
        })
        .returning();
    }

    const [version] = await tx
      .insert(loadPlanVersions)
      .values({
        planId: plan!.id,
        versionNo: plan!.currentVersionNo,
        submittedBy: actorId,
        totalBoxes,
        totalKg: String(totalKg),
        totalM3: String(totalM3),
      })
      .returning();
    // A plan may be factory cargo alone; its lines are written as it arrives.
    const lineRows = computed.length
      ? await tx
          .insert(loadPlanLines)
          .values(
            computed.map((line) => ({
              versionId: version!.id,
              lotId: line.lotId,
              crateId: line.crateId ?? null,
              plannedBoxCount: line.boxCount,
              plannedKg: String(line.kg),
              plannedM3: String(line.m3),
            })),
          )
          .returning({ id: loadPlanLines.id, lotId: loadPlanLines.lotId, crateId: loadPlanLines.crateId })
      : [];
    await offerFactoryLoads(tx, version!.id, picked.loads);
    // A crate line never has a road part (§1); only loose lines are in the map.
    await writeRoadParts(
      tx,
      lineRows
        .filter((row) => row.crateId === null)
        .map((row) => ({ lineId: row.id, roadBoxCount: roadPart.get(row.lotId) ?? 0 })),
    );
    const roadBoxes = [...roadPart.values()].reduce((a, n) => a + n, 0);

    await writeAudit(tx, { ...ctx, warehouseId: input.originWarehouseId }, {
      entityType: 'load_plan',
      entityId: plan!.id,
      action: input.planId ? 'update' : 'create',
      after: {
        versionNo: plan!.currentVersionNo,
        totalBoxes,
        totalKg,
        totalM3,
        ...(roadBoxes > 0 ? { roadBoxes } : {}),
        ...(factoryBoxes > 0 ? { factoryBoxes } : {}),
        ...(unready.length > 0 ? { unreadyOverride: `${opts.unreadyReason} — ${unready.join(', ')}` } : {}),
      },
    });
    return { plan: plan!, version: version! };
  });
}

export const verdictSchema = z.object({
  versionId: z.string().uuid(),
  verdict: z.enum(['approved', 'changes_requested']),
  comment: z.string().trim().max(2000).optional().or(z.literal('')),
});
export type VerdictInput = z.infer<typeof verdictSchema>;

/**
 * The agent stays outside the system (owner's rule): the logist relays the
 * verdict here. `approved` creates the batch and reserves concrete boxes
 * (lowest seq_in_lot first — actual identity is fixed at scan time anyway).
 */
export async function recordVerdict(input: VerdictInput, ctx: AuditContext) {
  if (!ctx.actorId) throw new PlanError('unauthenticated');
  const actorId = ctx.actorId;
  // On the pool, before the transaction (#714): is the road part on this server?
  const road = await planRoadReady();
  const factory = await planFactoryReady();
  let changes: FactoryChange[] = [];
  const result = await db.transaction(async (tx) => {
    const version = await tx.query.loadPlanVersions.findFirst({
      where: eq(loadPlanVersions.id, input.versionId),
    });
    if (!version) throw new PlanError('version_not_found');
    if (version.agentVerdict) throw new PlanError('verdict_already_recorded');
    const plan = (await tx.query.loadPlans.findFirst({
      where: eq(loadPlans.id, version.planId),
    }))!;
    if (plan.status !== 'pending_agent' || plan.currentVersionNo !== version.versionNo) {
      throw new PlanError('version_not_current');
    }

    // The verdict is a CLAIM: two presses of «Tasdiqlash» (a double tap, a
    // retried action) both read «no verdict yet» above, and the second one's
    // update used to wait, then overwrite — two trucks for one plan. Only
    // the shelf's insufficient_stock happened to stop it, and a road line
    // reserves less than its count by design (docs/YOLDAGI-YUK.md §6).
    const claimed = await tx
      .update(loadPlanVersions)
      .set({
        agentVerdict: input.verdict,
        agentComment: input.comment || null,
        verdictRecordedBy: actorId,
        verdictRecordedAt: new Date(),
      })
      .where(and(eq(loadPlanVersions.id, version.id), isNull(loadPlanVersions.agentVerdict)))
      .returning({ id: loadPlanVersions.id });
    if (claimed.length === 0) throw new PlanError('verdict_already_recorded');

    if (input.verdict === 'changes_requested') {
      await tx.update(loadPlans).set({ status: 'changes_requested' }).where(eq(loadPlans.id, plan.id));
      await writeAudit(tx, { ...ctx, warehouseId: plan.originWarehouseId }, {
        entityType: 'load_plan',
        entityId: plan.id,
        action: 'status_change',
        after: { status: 'changes_requested', versionNo: version.versionNo, comment: input.comment || null },
      });
      await emitEvent(tx, {
        type: 'PlanChangesRequested',
        payload: { planId: plan.id, versionNo: version.versionNo, comment: input.comment || null },
        entityType: 'load_plan',
        entityId: plan.id,
        actorId,
      });
      return { plan: { ...plan, status: 'changes_requested' as const }, batch: null };
    }

    // Approved → batch + reservation. Export batches head to customs WHs.
    const origin = (await tx.query.warehouses.findFirst({
      where: eq(warehouses.id, plan.originWarehouseId),
    }))!;
    const destWh = (await tx.query.warehouses.findFirst({
      where: eq(warehouses.id, plan.destWarehouseId),
    }))!;
    const code = await nextBatchCode(tx, origin);
    const [batch] = await tx
      .insert(batches)
      .values({
        code,
        originWarehouseId: plan.originWarehouseId,
        destWarehouseId: plan.destWarehouseId,
        type: destWh.type === 'customs' ? 'export' : 'transfer',
        status: 'forming',
        createdBy: actorId,
      })
      .returning();
    // The driver's pairing code exists from the batch's first second, printed
    // on its header — nobody has to remember to create one at the gate.
    await mintBatchPairCode(tx, batch!.id, actorId);

    const lines = await tx
      .select()
      .from(loadPlanLines)
      .where(eq(loadPlanLines.versionId, version.id));
    // A line with a road part reserves what stands on the shelf now and owes
    // the rest, reserved onto this truck when its cartons land (3a). The
    // origin's road lock first, before any carton is read: a landing of the
    // same lot in flight would otherwise be missed by both sides — it sees
    // this plan still pending, this approval cannot see its uncommitted
    // carton on the shelf — and the line would owe a carton standing here.
    const roadParts = road.on ? await roadPartsOfVersion(tx, version.id) : new Map<string, number>();
    // The same lock covers the factory part: a prixod confirmed meanwhile is
    // either seen here or claims for itself once this commits.
    if (roadParts.size > 0 || factory.on) await roadLock(tx, plan.originWarehouseId);
    for (const line of lines) {
      const roadPart = roadParts.get(line.id) ?? 0;
      // Crate lines take the crate's exact boxes (the crate is one place);
      // loose lines take the lowest sequence numbers among un-crated stock.
      // Either shelf status: the movement below records which one it was, and
      // every door that gives the carton back reads it there (`shelfBefore`).
      const candidates = await tx
        .select()
        .from(boxes)
        .where(
          and(
            eq(boxes.lotId, line.lotId),
            inArray(boxes.status, [...PLANNABLE_STATUSES]),
            eq(boxes.currentWarehouseId, plan.originWarehouseId),
            line.crateId ? eq(boxes.crateId, line.crateId) : isNull(boxes.crateId),
          ),
        )
        .orderBy(asc(boxes.seqInLot))
        .limit(line.plannedBoxCount)
        .for('update');
      if (candidates.length < line.plannedBoxCount - roadPart) {
        throw new PlanError('insufficient_stock', line.lotId);
      }
      if (roadPart > 0) {
        // What the road still has to give this line — never more than the
        // road holds once the other approved plans' promises are taken off
        // (a road part promised twice would owe for ever on one of them).
        const owed = line.plannedBoxCount - candidates.length;
        if (owed > 0) {
          const roadFree = (await lotSplitAt(tx, plan.originWarehouseId, [line.lotId])).get(line.lotId)?.roadFree ?? 0;
          if (owed > roadFree) throw new PlanError('insufficient_stock', line.lotId);
        }
        await setRoadOwed(tx, line.id, owed);
      }
      if (candidates.length === 0) continue;
      const ids = candidates.map((b) => b.id);
      await tx
        .update(boxes)
        .set({ status: 'planned', currentBatchId: batch!.id })
        .where(inArray(boxes.id, ids));
      await tx.insert(boxMovements).values(
        candidates.map((box) => ({
          boxId: box.id,
          fromWarehouseId: box.currentWarehouseId,
          toWarehouseId: box.currentWarehouseId,
          fromStatus: box.status,
          toStatus: 'planned',
          cause: 'plan_approved',
          refType: 'batch',
          refId: batch!.id,
          actorId,
        })),
      );
    }

    const [updatedPlan] = await tx
      .update(loadPlans)
      .set({ status: 'approved', batchId: batch!.id })
      .where(eq(loadPlans.id, plan.id))
      .returning();
    const loads = await approveFactoryLoads(tx, factory, { versionId: version.id, planId: plan.id, actorId });
    if (loads.refused) throw new PlanError(loads.refused, loads.detail);
    changes = loads.changes;
    await writeAudit(tx, { ...ctx, warehouseId: plan.originWarehouseId }, {
      entityType: 'load_plan',
      entityId: plan.id,
      action: 'status_change',
      after: { status: 'approved', batchCode: code, versionNo: version.versionNo },
    });
    await emitEvent(tx, {
      type: 'PlanApproved',
      payload: { planId: plan.id, batchId: batch!.id, batchCode: code, versionNo: version.versionNo },
      entityType: 'load_plan',
      entityId: plan.id,
      actorId,
    });
    return { plan: updatedPlan!, batch: batch! };
  });
  await notifyFactoryChanges(changes);
  return result;
}

/*
 * `renameBatch` moved to `wms/batches/rename.ts` (the owner's 1a, 2026-09-30):
 * a rename is now also a road decision with its own door, its own reason and
 * its own refusals, and it reverses DECISIONS #122 — it is no longer a
 * planning step.
 */

/**
 * Cancel a plan that never became a batch.
 *
 * The other half of the owner's clear-out ("dev payitida productionga
 * partiyalar planlar yaratib qo'ygandim"): a draft nobody submitted, or one
 * the agent sent back and nobody picked up again, sits on the plan list for
 * ever with no way to retire it.
 *
 * Only BEFORE approval. Once a plan is approved it owns a batch and has
 * reserved real boxes; retiring it then is `cancelBatch`'s job, which gives
 * the cargo back and takes the plan down with it. Two doors into the same
 * room would be two chances to leave the boxes reserved against a plan that
 * no longer exists.
 */
export async function cancelPlan(planId: string, reason: string, ctx: AuditContext) {
  if (!ctx.actorId) throw new PlanError('unauthenticated');
  const why = reason.trim();
  if (why.length < 3) throw new PlanError('reason_required');

  let cancelledTasks: string[] = [];
  const out = await db.transaction(async (tx) => {
    const plan = await tx.query.loadPlans.findFirst({ where: eq(loadPlans.id, planId) });
    if (!plan) throw new PlanError('plan_not_found');
    if (plan.batchId) throw new PlanError('plan_has_batch');
    if (!['draft', 'pending_agent', 'changes_requested'].includes(plan.status)) {
      throw new PlanError('plan_not_cancellable');
    }
    // Nothing to release: a plan before approval has reserved no boxes — the
    // reservation happens in `recordVerdict` at the moment the batch is made.
    // 'plan' here, not 'load_plan': the tasks and custom-field registry spells
    // it one way and the audit log the other, and only one of them addresses
    // the rows this has to close.
    cancelledTasks = await cancelTasksFor(tx, 'plan', [planId]);
    const [updated] = await tx
      .update(loadPlans)
      .set({ status: 'cancelled' })
      .where(eq(loadPlans.id, planId))
      .returning();
    await writeAudit(tx, { ...ctx, warehouseId: plan.originWarehouseId }, {
      entityType: 'load_plan',
      entityId: planId,
      action: 'status_change',
      before: { status: plan.status },
      after: { status: 'cancelled', reason: why },
    });
    return updated!;
  });
  // After the commit, never inside it (#714): the tasks' Telegram copies
  // stop offering buttons for a plan that no longer exists.
  retireTaskCopiesSoon({ taskIds: cancelledTasks, outcome: 'cancelled' });
  return out;
}
