'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requestMeta } from '@/modules/platform/auth/session';
import { isBusyError, isServerBehind } from '@/modules/platform/db/errors';
import { requireActor } from '@/modules/platform/rbac/authorize';
import { mayOpenBatchCard, mayOpenBatchVed } from '@/modules/wms/batches/card-door';
import { loadBatchHead } from '@/modules/wms/batches/card-head';
import { clearInvoiceDraft, saveInvoiceDraft, type SaveResult } from '@/modules/wms/documents/invoice-draft-service';
import { parseMergeParam } from '@/modules/wms/documents/invoice-rows';
import { invoiceSourceRows } from '@/modules/wms/documents/ved-xlsx';

export type InvoiceActionResult = SaveResult | { ok: false; error: 'forbidden' | 'busy' | 'validation'; key?: string };

const text = (max: number) => z.string().max(max);
const saveSchema = z.object({
  batchId: z.string().uuid(),
  seenRev: z.number().int().min(0),
  merge: text(20_000).nullable(),
  lines: z
    .array(
      z.object({
        key: text(80),
        sig: text(80),
        name: text(2000),
        code: text(40),
        unit: text(40),
        quantity: text(40),
        places: text(20),
        netto: text(40),
        brutto: text(40),
        price: text(40),
        ref: text(40).nullable(),
        stamp: z.boolean(),
        drop: z.boolean(),
      }),
    )
    .max(3000),
});

/** The page's own door, asked again: the papers' audience AND the truck's two ends. */
async function doorOf(batchId: string) {
  const actor = await requireActor();
  if (!mayOpenBatchVed(actor.permissions)) return null;
  const head = await loadBatchHead(batchId);
  return head && mayOpenBatchCard(actor, head.batch) ? actor : null;
}

function refusalOf(err: unknown): InvoiceActionResult {
  if (isBusyError(err)) return { ok: false, error: 'busy' };
  if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
  throw err;
}

export async function saveInvoiceDraftAction(input: unknown): Promise<InvoiceActionResult> {
  const read = saveSchema.safeParse(input);
  if (!read.success) return { ok: false, error: 'validation' };
  const actor = await doorOf(read.data.batchId);
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    const source = await invoiceSourceRows(read.data.batchId);
    if (!source) return { ok: false, error: 'not_found' };
    const result = await saveInvoiceDraft(
      { ...read.data, answer: parseMergeParam(read.data.merge) },
      source.rows,
      actor.id,
      { actorId: actor.id, ...(await requestMeta()) },
    );
    if (result.ok) revalidatePath(`/batches/${read.data.batchId}/tnved`, 'layout');
    return result;
  } catch (err) {
    return refusalOf(err);
  }
}

export async function clearInvoiceDraftAction(input: { batchId: string; seenRev: number }): Promise<InvoiceActionResult> {
  const read = z.object({ batchId: z.string().uuid(), seenRev: z.number().int().positive() }).safeParse(input);
  if (!read.success) return { ok: false, error: 'validation' };
  const actor = await doorOf(read.data.batchId);
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    const result = await clearInvoiceDraft(read.data, { actorId: actor.id, ...(await requestMeta()) });
    if (result.ok) revalidatePath(`/batches/${read.data.batchId}/tnved`, 'layout');
    return result;
  } catch (err) {
    return refusalOf(err);
  }
}
