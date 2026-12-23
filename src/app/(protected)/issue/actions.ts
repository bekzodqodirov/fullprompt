'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { db } from '@/modules/platform/db/client';
import { batches } from '@/modules/platform/db/schema';
import { AuthError, authorize, getActor } from '@/modules/platform/rbac/authorize';
import { isBusyError, isServerBehind } from '@/modules/platform/db/errors';
import { requestMeta } from '@/modules/platform/auth/session';
import { enqueue, JOB_PROCESS_EVENTS } from '@/modules/platform/jobs/boss';
import { IssueError, issueCargo, issueCargoSchema, type IssueRefusal, type IssueResult } from '@/modules/wms/issue/service';
import { returnIssued, returnIssuedSchema, ReturnIssuedError, type ReturnRefusal } from '@/modules/wms/issue/returns';
import {
  countAcceptCrate,
  countAcceptCrateSchema,
  countAcceptLot,
  countAcceptSchema,
  CountError,
  sayTruckShortfalls,
  type CountAcceptRefusal,
} from '@/modules/wms/scanning/count-accept';
import { countAcceptDoorFor, countDoorFor, type CountAcceptDoor } from '@/modules/wms/scanning/count-door';
import { ScanError } from '@/modules/wms/scanning/service';
import { awaitingUnloadCount, finishUnload } from '@/modules/wms/scanning/unload';
import { issuingWarehouse } from '@/modules/wms/warehouses/issuing';

/**
 * Every action here answers in a CODE the screen has a sentence for — an
 * AuthError or a half-applied deploy thrown out of an onClick has no boundary
 * and reaches the counter as a button that did nothing (the 2026-12-22 bug's
 * other half).
 */
type Common = 'validation' | 'unauthenticated' | 'forbidden' | 'server_behind';

export type IssueActionResult =
  | ({ ok: true } & IssueResult)
  | { ok: false; error: IssueRefusal | Common; detail?: Record<string, string | number> };

export async function issueCargoAction(input: unknown): Promise<IssueActionResult> {
  const parsed = issueCargoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  let actor;
  try {
    actor = await authorize('scan.issue', { warehouseId: parsed.data.warehouseId });
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, error: err.code };
    throw err;
  }
  const meta = await requestMeta();
  try {
    const result = await issueCargo(parsed.data, { actorId: actor.id, ...meta });
    if (!result.replay) await enqueue(JOB_PROCESS_EVENTS, {});
    return { ok: true, ...result };
  } catch (err) {
    if (err instanceof IssueError) return { ok: false, error: err.code, detail: err.detail };
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    throw err;
  }
}

export type ReturnActionResult = { ok: true; boxes: number } | { ok: false; error: ReturnRefusal | Common };

export async function returnIssuedAction(input: unknown): Promise<ReturnActionResult> {
  const parsed = returnIssuedSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'unauthenticated' };
  const meta = await requestMeta();
  try {
    // WHO may take cargo back depends on whose handover this is and on the
    // day it was made (his 5a) — the service's question, with the actor.
    const { boxes } = await returnIssued(parsed.data, { actorId: actor.id, ...meta }, actor);
    revalidatePath('/issue/berilgan');
    return { ok: true, boxes };
  } catch (err) {
    if (err instanceof ReturnIssuedError) return { ok: false, error: err.code };
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    throw err;
  }
}

// --- a truck counted in by the keeper (his 6a) -------------------------------

type AcceptRefusal = CountAcceptRefusal | Common;
export type AcceptLineResult =
  /** `at` = this server's clock once it was written: newer than the page's own read, or already in it. */
  | { ok: true; arrived: number; landed: number; at: number }
  | { ok: false; error: AcceptRefusal; detail?: Record<string, number | string> };

/** The keeper's own door at the destination the page was DRAWN for (the reroute round's rule). */
async function acceptDoor(
  batchId: string,
  seenDest: string | undefined,
): Promise<
  | { ok: true; actorId: string; dest: CountAcceptDoor; origin: ReturnType<typeof countDoorFor>; destId: string }
  | { ok: false; error: AcceptRefusal }
> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'unauthenticated' };
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, batchId) });
  if (!batch) return { ok: false, error: 'batch_not_found' };
  const destId = seenDest ?? batch.destWarehouseId;
  const dest = countAcceptDoorFor(actor, await issuingWarehouse(destId));
  if (!dest) return { ok: false, error: 'forbidden' };
  return { ok: true, actorId: actor.id, dest, origin: countDoorFor(actor, batch.originWarehouseId), destId };
}

function acceptError(err: unknown): { ok: false; error: AcceptRefusal; detail?: Record<string, number | string> } {
  if (err instanceof CountError) return { ok: false, error: err.code, detail: err.detail };
  if (isBusyError(err)) return { ok: false, error: 'busy_retry' };
  if (err instanceof ScanError && err.code === 'batch_not_unloading') return { ok: false, error: 'batch_not_unloading' };
  if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
  throw err;
}

/**
 * One line of the truck. No `revalidatePath`: the page runs sixty of these in
 * a row and re-reads itself once, at the end — a re-render per line would make
 * the phone download the truck sixty times.
 */
export async function acceptTruckLotAction(input: unknown): Promise<AcceptLineResult> {
  const parsed = countAcceptSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const door = await acceptDoor(parsed.data.batchId, parsed.data.seenDestWarehouseId);
  if (!door.ok) return door;
  const meta = await requestMeta();
  try {
    const result = await countAcceptLot(
      parsed.data,
      { actorId: door.actorId, ...meta },
      { dest: door.dest, origin: door.origin },
      'later',
    );
    // «Already at that number», and not by this press: a colleague counted the
    // same lot. His forty are not these forty — the keeper looks again. (With
    // nothing of the lot left aboard there is nothing to look at.)
    if (result.replay && !result.mine && result.shortfall > 0) {
      return { ok: false, error: 'count_stale', ...(result.written ? { detail: { written: result.written } } : {}) };
    }
    return { ok: true, arrived: result.arrived, landed: result.landed, at: Date.now() };
  } catch (err) {
    return acceptError(err);
  }
}

export async function acceptTruckCrateAction(input: unknown): Promise<AcceptLineResult> {
  const parsed = countAcceptCrateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const door = await acceptDoor(parsed.data.batchId, parsed.data.seenDestWarehouseId);
  if (!door.ok) return door;
  const meta = await requestMeta();
  try {
    const result = await countAcceptCrate(parsed.data, { actorId: door.actorId, ...meta }, { dest: door.dest });
    return { ok: true, arrived: result.landed, landed: result.landed, at: Date.now() };
  } catch (err) {
    return acceptError(err);
  }
}

const finishSchema = z.object({
  batchId: z.string().uuid(),
  seenDestWarehouseId: z.string().uuid(),
});

/**
 * The end of a run: what came short is told in ONE message, and a truck with
 * nothing left aboard is CLOSED — only the close moves the deals to «keldi»
 * and tells the waiting clients at once (judge ACC-3). With cartons still
 * aboard it stays open and the answer says how many: declaring them lost is
 * the manager's press, never a side effect of a count.
 */
export async function finishTruckCountAction(
  input: unknown,
): Promise<{ ok: true; left: number; closed: boolean } | { ok: false; error: AcceptRefusal; detail?: Record<string, number | string> }> {
  const parsed = finishSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const { batchId, seenDestWarehouseId } = parsed.data;
  const door = await acceptDoor(batchId, seenDestWarehouseId);
  if (!door.ok) return door;
  const ctx = { actorId: door.actorId, ...(await requestMeta()) };
  try {
    const left = await awaitingUnloadCount(db, batchId);
    const [truck] = await db.select({ status: batches.status }).from(batches).where(eq(batches.id, batchId));
    if (!truck || !['in_transit', 'arrived'].includes(truck.status)) {
      // The answer to the press that closed it was lost, or somebody closed it
      // short meanwhile — «qolganini tarqating, keyin yopiladi» is false then.
      return left === 0 ? { ok: true, left: 0, closed: true } : { ok: false, error: 'batch_not_unloading' };
    }
    await sayTruckShortfalls({ batchId }, ctx, door.dest);
    let closed = false;
    if (left === 0) {
      try {
        await finishUnload(batchId, ctx, { expectDestId: door.destId });
        closed = true;
      } catch (err) {
        // Somebody closed it, or a phone put a carton back meanwhile: the
        // counts stand either way, and the page re-reads what is left.
        if (!(err instanceof ScanError)) throw err;
      }
    }
    await enqueue(JOB_PROCESS_EVENTS, {});
    revalidatePath('/issue');
    revalidatePath(`/batches/${batchId}`);
    return { ok: true, left, closed };
  } catch (err) {
    return acceptError(err);
  }
}
