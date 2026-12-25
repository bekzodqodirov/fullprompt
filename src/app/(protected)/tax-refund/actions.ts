'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { requestMeta } from '@/modules/platform/auth/session';
import { db } from '@/modules/platform/db/client';
import { isBusyError, isServerBehind } from '@/modules/platform/db/errors';
import { receipts } from '@/modules/platform/db/schema';
import { getActor, type Actor } from '@/modules/platform/rbac/authorize';
import { mayReadReceipt } from '@/modules/wms/receipts/read-door';
import { moveTrack, placeInGroup, setTaxRefundAgentActive } from '@/modules/wms/receipts/tax-refund-track';
import { TrackError, type TrackRefusal } from '@/modules/wms/receipts/tax-refund-track-door';
import { isTrackStage, type TrackFace } from '@/modules/wms/receipts/tax-refund-track-rules';

/**
 * The refund's presses (0168), from the list and from the prixod card alike.
 * Awaited, never form actions; every refusal comes back as a CODE the control
 * turns into words. Who may press is the writer's to decide.
 */
export type TrackActionError = TrackRefusal | 'forbidden' | 'busy';
export type TrackActionResult = { ok: true } | { ok: false; error: TrackActionError };

async function pressed(receiptId: unknown, run: (actor: Actor) => Promise<unknown>): Promise<TrackActionResult> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    if (receiptId !== null) {
      if (typeof receiptId !== 'string' || !isUuidShaped(receiptId)) return { ok: false, error: 'validation' };
      const receipt = await db.query.receipts.findFirst({
        where: eq(receipts.id, receiptId),
        columns: { id: true, warehouseId: true },
      });
      if (!receipt || !(await mayReadReceipt(actor, receipt))) return { ok: false, error: 'not_found' };
    }
    await run(actor);
    revalidatePath('/tax-refund');
    if (receiptId) revalidatePath(`/receipts/${receiptId}`);
    return { ok: true };
  } catch (err) {
    if (err instanceof TrackError) return { ok: false, error: err.code };
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    if (isBusyError(err)) return { ok: false, error: 'busy' };
    throw err;
  }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const face = (value: unknown): TrackFace => (isTrackStage(value) ? value : 'none');

export async function placeInGroupAction(
  receiptId: string,
  input: { seenStage: TrackFace; factoryId?: string; factoryName?: string; agentId?: string; agentName?: string },
): Promise<TrackActionResult> {
  return pressed(receiptId, async (actor) =>
    placeInGroup(
      {
        receiptId,
        seenStage: face(input?.seenStage),
        factoryId: text(input?.factoryId),
        factoryName: text(input?.factoryName),
        agentId: text(input?.agentId),
        agentName: text(input?.agentName),
      },
      { actor, ...(await requestMeta()) },
    ),
  );
}

export async function moveTrackAction(
  receiptId: string,
  input: { seenStage: TrackFace; to: string; reason?: string },
): Promise<TrackActionResult> {
  return pressed(receiptId, async (actor) => {
    if (!isTrackStage(input?.to)) throw new TrackError('validation');
    return moveTrack(
      { receiptId, seenStage: face(input.seenStage), to: input.to, reason: text(input.reason) },
      { actor, ...(await requestMeta()) },
    );
  });
}

export async function setAgentActiveAction(agentId: string, active: boolean): Promise<TrackActionResult> {
  return pressed(null, async (actor) =>
    setTaxRefundAgentActive(String(agentId), active === true, { actor, ...(await requestMeta()) }),
  );
}
