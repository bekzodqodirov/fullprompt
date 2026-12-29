'use server';

import { revalidatePath } from 'next/cache';
import { requestMeta } from '@/modules/platform/auth/session';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { isServerBehind } from '@/modules/platform/db/errors';
import { AuthError } from '@/modules/platform/rbac/authorize';
import { authorizeOnBatch } from '@/modules/wms/batches/batch-authorize';
import { mayOverrideTrackGate } from '@/modules/wms/receipts/tax-refund-track-door';
import { isDocKind } from '@/modules/wms/docrules/rule';
import { addTruckDocFile, setTruckDoc } from '@/modules/wms/docrules/truck';

/** The tab's own two keys (`mayOpenBatchVed`): the VED, or the logist who sends the truck. */
async function doorOf(batchId: string) {
  try {
    return await authorizeOnBatch('ved.docs', batchId);
  } catch (err) {
    if (!(err instanceof AuthError) || err.code !== 'forbidden') throw err;
    return authorizeOnBatch('plans.manage', batchId);
  }
}

export async function setTruckDocAction(
  batchId: string,
  kind: string,
  state: 'ready' | 'not_needed' | null,
  note: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  let door;
  try {
    door = await doorOf(batchId);
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, error: 'forbidden' };
    throw err;
  }
  if (!door || !isDocKind(kind) || !(state === null || state === 'ready' || state === 'not_needed')) {
    return { ok: false, error: 'gone' };
  }
  try {
    const answer = await setTruckDoc(batchId, kind, state, typeof note === 'string' ? note : '', {
      actorId: door.actor.id,
      ...(await requestMeta()),
      warehouseId: door.batch.originWarehouseId,
    }, mayOverrideTrackGate(door.actor));
    revalidatePath(`/batches/${batchId}/tnved`);
    return answer === 'ok' ? { ok: true } : { ok: false, error: answer };
  } catch (err) {
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    throw err;
  }
}

/** The uploaded file (already one of the truck's own) becomes the paper of this kind. */
export async function addTruckDocFileAction(batchId: string, kind: string, attachmentId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  let door;
  try {
    door = await doorOf(batchId);
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, error: 'forbidden' };
    throw err;
  }
  if (!door || !isDocKind(kind) || !isUuidShaped(attachmentId)) return { ok: false, error: 'gone' };
  try {
    const answer = await addTruckDocFile(batchId, kind, attachmentId, {
      actorId: door.actor.id,
      ...(await requestMeta()),
      warehouseId: door.batch.originWarehouseId,
    });
    revalidatePath(`/batches/${batchId}/tnved`);
    return answer === 'ok' ? { ok: true } : { ok: false, error: answer };
  } catch (err) {
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    throw err;
  }
}
