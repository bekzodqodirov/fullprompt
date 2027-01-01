'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { batches, loadPlans, loadPlanVersions, warehouses } from '@/modules/platform/db/schema';
import { AuthError, authorize, type Actor } from '@/modules/platform/rbac/authorize';
import { requestMeta } from '@/modules/platform/auth/session';
import { diffFields, writeAudit } from '@/modules/platform/audit/service';
import { enqueue, JOB_PROCESS_EVENTS, JOB_RECOMPUTE_COSTS } from '@/modules/platform/jobs/boss';
import {
  PlanError,
  cancelPlan,
  recordVerdict,
  submitPlan,
  submitPlanSchema,
  verdictSchema,
} from '@/modules/wms/planning/service';
import { departBatch, finishLoading, ScanError } from '@/modules/wms/scanning/service';
import { cancelBatch } from '@/modules/wms/scanning/unload';
import { mayCountMove } from '@/modules/wms/scanning/count-door';
import { authorizeOnBatch } from '@/modules/wms/batches/batch-authorize';
import { BATCH_TABS, batchTabHref } from '@/modules/wms/batches/card-door';
import { RenameError, renameBatch, type CancelNumber } from '@/modules/wms/batches/rename';
import { renameDoorFor } from '@/modules/wms/batches/rename-door';
import { departQuestions } from '@/modules/wms/batches/depart-questions';
import { answered, type DepartAnswers, type DepartQuestions } from '@/modules/wms/batches/depart-questions-shape';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { isBusyError } from '@/modules/platform/db/errors';
import { countryKey } from '@/modules/wms/batches/country-key';
import { taxRefundOnTruck } from '@/modules/wms/receipts/tax-refund-sweep';
import { taxRefundCodesText } from '@/modules/wms/receipts/tax-refund-words';
import { mayPassTruck, mayPassUnready } from '@/modules/wms/receipts/gate';
import { TRACK_REASON_MIN } from '@/modules/wms/receipts/tax-refund-track-rules';
import { z } from 'zod';

export async function submitPlanAction(
  input: unknown,
): Promise<{ ok: boolean; planId?: string; error?: string; detail?: string; canPass?: boolean }> {
  const parsed = submitPlanSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const actor = await authorize('plans.manage', { warehouseId: parsed.data.originWarehouseId });
  const meta = await requestMeta();
  try {
    // Only the owner and an admin send cargo on that is not «Tayyor», and with a reason; anybody else's is no reason.
    const why = parsed.data.unreadyReason?.trim() ?? '';
    const { plan } = await submitPlan(parsed.data, { actorId: actor.id, ...meta }, {
      unreadyReason: mayPassUnready(actor) && why.length >= TRACK_REASON_MIN ? why : undefined,
    });
    return { ok: true, planId: plan.id };
  } catch (err) {
    if (err instanceof PlanError) return { ok: false, error: err.code, detail: err.detail, canPass: mayPassUnready(actor) };
    throw err;
  }
}

export async function recordVerdictAction(
  input: unknown,
): Promise<{ ok: boolean; batchId?: string; error?: string }> {
  const parsed = verdictSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const version = await db.query.loadPlanVersions.findFirst({
    where: eq(loadPlanVersions.id, parsed.data.versionId),
  });
  if (!version) return { ok: false, error: 'version_not_found' };
  const plan = (await db.query.loadPlans.findFirst({ where: eq(loadPlans.id, version.planId) }))!;
  const actor = await authorize('plans.manage', { warehouseId: plan.originWarehouseId });
  const meta = await requestMeta();
  try {
    const result = await recordVerdict(parsed.data, { actorId: actor.id, ...meta });
    await enqueue(JOB_PROCESS_EVENTS, {});
    revalidatePath(`/plans/${plan.id}`);
    return { ok: true, batchId: result.batch?.id };
  } catch (err) {
    if (err instanceof PlanError) return { ok: false, error: err.code };
    throw err;
  }
}

const vehicleSchema = z.object({
  batchId: z.string().uuid(),
  vehiclePlate: z.string().trim().max(20).optional().or(z.literal('')),
  driverName: z.string().trim().max(200).optional().or(z.literal('')),
  driverPhone: z.string().trim().max(50).optional().or(z.literal('')),
});

export interface VehicleFormState {
  ok?: boolean;
  error?: string;
}

export async function saveVehicleAction(
  _prev: VehicleFormState,
  formData: FormData,
): Promise<VehicleFormState> {
  const parsed = vehicleSchema.safeParse({
    batchId: formData.get('batchId'),
    vehiclePlate: formData.get('vehiclePlate'),
    driverName: formData.get('driverName'),
    driverPhone: formData.get('driverPhone'),
  });
  if (!parsed.success) return { error: 'validation' };
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, parsed.data.batchId) });
  if (!batch) return { error: 'not_found' };
  let actor: Awaited<ReturnType<typeof authorize>>;
  try {
    actor = await authorize('batches.vehicle_info', { warehouseId: batch.originWarehouseId });
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  const next = {
    vehiclePlate: parsed.data.vehiclePlate || null,
    driverName: parsed.data.driverName || null,
    driverPhone: parsed.data.driverPhone || null,
  };
  // The plate is printed beside the truck's name on every paper and screen
  // (2026-12-10), and the agent's file and the Telegram messages keep the one
  // they were made with — so a correction leaves a History line saying when
  // and by whom it changed. No row when nothing did (#502).
  const diff = diffFields(
    { vehiclePlate: batch.vehiclePlate, driverName: batch.driverName, driverPhone: batch.driverPhone },
    next,
  );
  if (diff) {
    const meta = await requestMeta();
    await db.transaction(async (tx) => {
      await tx.update(batches).set(next).where(eq(batches.id, parsed.data.batchId));
      await writeAudit(tx, { actorId: actor.id, ...meta }, {
        entityType: 'batch',
        entityId: parsed.data.batchId,
        action: 'update',
        ...diff,
      });
    });
  }
  revalidatePath(`/batches/${parsed.data.batchId}`, 'layout');
  return { ok: true };
}

/**
 * «Yuklash tugadi». Since 0112 it can refuse over a QR-siz lot nobody counted
 * (`qrless_uncounted`, naming the lots) — and then says whether THIS person
 * may finish anyway: dropping those lots back to the shelf is the count
 * door's call at the origin (the admin and the logist), never the loader's.
 * A refusal is an answer, never an AuthError thrown into an onClick.
 */
export async function finishLoadingAction(
  batchId: string,
  opts: { dropQrless?: boolean } = {},
): Promise<{
  ok: boolean;
  loaded?: number;
  shortLoaded?: number;
  /** Yo'ldagi yuk (4a): the road part that did not come before the loading ended. */
  roadMissed?: number;
  /** 0156: the factory cargo that did not come, as one line («GS777 ×100 (ZR-…)»). */
  factoryMissed?: string;
  error?: string;
  lots?: string[];
  canDrop?: boolean;
}> {
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, batchId) });
  if (!batch) return { ok: false, error: 'batch_not_found' };
  let actor;
  try {
    actor = await authorize('scan.load', { warehouseId: batch.originWarehouseId });
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, error: 'forbidden' };
    throw err;
  }
  const canDrop = mayCountMove(actor, batch.originWarehouseId);
  if (opts.dropQrless && !canDrop) return { ok: false, error: 'forbidden' };
  const meta = await requestMeta();
  try {
    const summary = await finishLoading(
      batchId,
      { actorId: actor.id, ...meta },
      { dropQrless: opts.dropQrless === true },
    );
    revalidatePath(`/batches/${batchId}`);
    return { ok: true, loaded: summary.loaded, shortLoaded: summary.shortLoaded, roadMissed: summary.roadMissed, factoryMissed: summary.factoryMissed };
  } catch (err) {
    if (err instanceof ScanError) {
      return { ok: false, error: err.code, lots: err.detail?.lots, canDrop };
    }
    throw err;
  }
}

/**
 * «🧾 Tax refund» at «Jo‘natish» (0153, his 4a — docs/TAX-REFUND-BITIMSIZ.md
 * §J6): the confirm the presser answered named the tax-refund prixods the
 * card counted (`taxRefundSeen`). When the server now counts MORE — a prixod
 * ticked, or cargo planned on, since the card was drawn — the press is
 * answered ONCE with the fresh sentence and the screen asks again: a second
 * confirm, never a refusal. Only for a truck leaving a CHINESE warehouse;
 * a failure to count never stands in the departure's way.
 */
async function taxRefundAskedAgain(
  batch: { id: string; status: string; originWarehouseId: string },
  seen: number,
): Promise<{ count: number; line: string } | null> {
  if (!['forming', 'loading'].includes(batch.status)) return null;
  try {
    const origin = await db.query.warehouses.findFirst({
      where: eq(warehouses.id, batch.originWarehouseId),
      columns: { country: true },
    });
    if (countryKey(origin?.country) !== 'CN') return null;
    const now = await taxRefundOnTruck(batch.id);
    if (now.count <= seen) return null;
    const ttr = await getTranslations('taxRefundTruck');
    return { count: now.count, line: ttr('line', { n: now.count, codes: taxRefundCodesText(now.codes) }) };
  } catch (err) {
    console.error('[tax-refund] depart re-count failed', err);
    return null;
  }
}

/** Like the re-count above, a failure to read the questions never stands in the departure's way. */
async function questionsAt(batchId: string, actor: Actor): Promise<DepartQuestions | null> {
  try {
    const questions = await departQuestions(batchId);
    return questions?.docs ? { ...questions, docs: { ...questions.docs, mayPass: await mayPassTruck(actor) } } : questions;
  } catch (err) {
    console.error('[depart] the questions could not be read', err);
    return null;
  }
}

/** What the presser must answer before the truck leaves, asked when «Jo‘natish» is pressed; null = the plain confirm. */
export async function departQuestionsAction(batchId: string): Promise<DepartQuestions | null> {
  const batch = isUuidShaped(batchId) ? await db.query.batches.findFirst({ where: eq(batches.id, batchId) }) : null;
  if (!batch) return null;
  let actor;
  try {
    actor = await authorize('batches.depart_close', { warehouseId: batch.originWarehouseId });
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    actor = await authorize('scan.load', { warehouseId: batch.originWarehouseId });
  }
  return questionsAt(batchId, actor);
}

export async function departBatchAction(
  batchId: string,
  opts: { taxRefundSeen?: number; taxRefundReason?: string; answers?: DepartAnswers } = {},
): Promise<{
  ok: boolean;
  boxCount?: number;
  error?: string;
  taxRefund?: { count: number; line: string };
  /** `depart_questions` (2026-12-26): what must be answered first — or again, when it changed since it was asked. */
  questions?: DepartQuestions;
  /** `tax_refund_not_ready` (0169): the prixods that hold the truck, what they lack, and whether THIS person may pass. */
  held?: { lots: string[]; need: 'agent' | 'papers' | 'ready'; canPass: boolean };
}> {
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, batchId) });
  if (!batch) return { ok: false, error: 'batch_not_found' };
  // Owner's rule: the origin-warehouse loader may send the truck off too
  // (the UI asks for confirmation); closing/arrival stays manager-only.
  let actor;
  try {
    actor = await authorize('batches.depart_close', { warehouseId: batch.originWarehouseId });
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    actor = await authorize('scan.load', { warehouseId: batch.originWarehouseId });
  }
  // A page from before this round posts nothing: it saw no tax-refund prixod.
  const questions = await questionsAt(batch.id, actor);
  const answers = questions ? answered(questions, opts.answers) : null;
  // Prohibited goods: the question comes back, and its panel says whom to ask.
  if (questions?.docs?.ban && !questions.docs.mayPass) return { ok: false, error: 'depart_questions', questions };
  if (questions && !answers) return { ok: false, error: 'depart_questions', questions };
  const seen = Number.isInteger(opts.taxRefundSeen) && opts.taxRefundSeen! >= 0 ? opts.taxRefundSeen! : 0;
  // The questions already named every tax-refund prixod as it is now.
  const askAgain = answers ? null : await taxRefundAskedAgain(batch, seen);
  if (askAgain) return { ok: false, error: 'tax_refund_moved', taxRefund: askAgain };
  // His 6a: only a permitted person sends it on, with a typed reason. A reason
  // posted by anybody else is no reason — the service then refuses as before.
  const canPass = await mayPassTruck(actor);
  const reason = typeof opts.taxRefundReason === 'string' ? opts.taxRefundReason.trim().slice(0, 300) : '';
  const taxRefundReason = canPass && reason.length >= TRACK_REASON_MIN ? reason : undefined;
  const meta = await requestMeta();
  try {
    const result = await departBatch(batchId, { actorId: actor.id, ...meta }, { taxRefundReason, unreadyReason: mayPassUnready(actor) ? taxRefundReason : undefined, answers: answers ?? undefined });
    await enqueue(JOB_PROCESS_EVENTS, {});
    // The departed load is the ground truth for batch-cost shares (spec 6.9).
    await enqueue(JOB_RECOMPUTE_COSTS, { batchId });
    revalidatePath(`/batches/${batchId}`);
    return { ok: true, boxCount: result.boxCount };
  } catch (err) {
    if (err instanceof ScanError && err.code === 'prixod_not_ready') {
      return { ok: false, error: err.code, held: { lots: err.detail?.lots ?? [], need: 'ready', canPass: mayPassUnready(actor) } };
    }
    if (err instanceof ScanError && err.code === 'tax_refund_not_ready') {
      return {
        ok: false,
        error: err.code,
        held: { lots: err.detail?.lots ?? [], need: err.detail?.need ?? 'papers', canPass },
      };
    }
    if (err instanceof ScanError) return { ok: false, error: err.code };
    throw err;
  }
}

export interface BatchCodeFormState {
  ok?: boolean;
  error?: string;
  detail?: string;
  code?: string;
  changed?: boolean;
}

/**
 * Rename a truck — before departure and, since the owner's 1a (2026-09-30),
 * on the road until unloading finishes (`wms/batches/rename.ts`, which
 * reverses #122).
 *
 * The door is asked here AND again by the service on the row it locks:
 * `authorizeOnBatch` is the permission first and then the truck card's own
 * two-ends door, and the service re-asks the stage's rule (origin before
 * departure, either end on the road, nobody once finished). `seen` is what
 * the presser's screen showed; a page rendered before this deploy posts none
 * and is answered `batch_changed`, which refreshes it — never a guess.
 */
export async function renameBatchAction(
  _prev: BatchCodeFormState,
  formData: FormData,
): Promise<BatchCodeFormState> {
  const batchId = String(formData.get('batchId') ?? '');
  const code = String(formData.get('code') ?? '');
  const reason = String(formData.get('reason') ?? '');
  const seenCode = formData.get('seenCode');
  const seenStage = formData.get('seenStage');
  if (typeof seenCode !== 'string' || (seenStage !== 'loading' && seenStage !== 'road')) {
    return { error: 'batch_changed' };
  }
  let door;
  try {
    door = await authorizeOnBatch('plans.manage', batchId);
  } catch (err) {
    if (err instanceof AuthError) return { error: 'forbidden' };
    throw err;
  }
  if (!door) return { error: 'not_found' };
  const meta = await requestMeta();
  try {
    const result = await renameBatch(
      { batchId, code, reason, seen: { code: seenCode, stage: seenStage } },
      renameDoorFor(door.actor),
      { actorId: door.actor.id, ...meta },
    );
    // Every tab of the card carries the header, and four lists print the code.
    for (const tab of BATCH_TABS) revalidatePath(batchTabHref(batchId, tab));
    revalidatePath('/batches');
    revalidatePath('/transit');
    revalidatePath('/trucks');
    revalidatePath('/map');
    return { ok: true, code: result.batch.code, changed: result.changed };
  } catch (err) {
    if (err instanceof RenameError) return { error: err.code, detail: err.detail };
    if (isBusyError(err)) return { error: 'busy' };
    throw err;
  }
}

/**
 * Cancel a batch that never left (owner: test batches created in production
 * during development that there was no way to remove).
 *
 * Gated on `batches.depart_close` and NOT on the loader's `scan.load` — unlike
 * departure, which the origin loader may do because he is the one standing at
 * the truck. Giving the cargo back and retiring the trip is a manager's call.
 */
export async function cancelBatchAction(
  batchId: string,
  reason: string,
): Promise<{ ok: boolean; released?: number; number?: CancelNumber; error?: string }> {
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, batchId) });
  if (!batch) return { ok: false, error: 'batch_not_found' };
  const actor = await authorize('batches.depart_close', { warehouseId: batch.originWarehouseId });
  const meta = await requestMeta();
  try {
    const result = await cancelBatch(batchId, reason, { actorId: actor.id, ...meta });
    revalidatePath(`/batches/${batchId}`);
    revalidatePath('/batches');
    // What became of the number travels with the answer; the card says it
    // durably (`batch-number-state`), because the dialog that hears this is
    // unmounted by the refresh the cancel causes.
    return { ok: true, released: result.boxesReleased, number: result.number };
  } catch (err) {
    if (err instanceof ScanError) return { ok: false, error: err.code };
    throw err;
  }
}

/** Retire a plan that never became a batch. Same permission that submits one. */
export async function cancelPlanAction(
  planId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const plan = await db.query.loadPlans.findFirst({ where: eq(loadPlans.id, planId) });
  if (!plan) return { ok: false, error: 'plan_not_found' };
  const actor = await authorize('plans.manage', { warehouseId: plan.originWarehouseId });
  const meta = await requestMeta();
  try {
    await cancelPlan(planId, reason, { actorId: actor.id, ...meta });
    revalidatePath(`/plans/${planId}`);
    revalidatePath('/plans');
    return { ok: true };
  } catch (err) {
    if (err instanceof PlanError) return { ok: false, error: err.code };
    throw err;
  }
}
