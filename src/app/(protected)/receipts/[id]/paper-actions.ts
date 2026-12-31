'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requestMeta } from '@/modules/platform/auth/session';
import { getActor } from '@/modules/platform/rbac/authorize';
import { isServerBehind } from '@/modules/platform/db/errors';
import { db } from '@/modules/platform/db/client';
import { receipts } from '@/modules/platform/db/schema';
import { addReceiptDocFile, DOC_HOLDERS, setReceiptDoc, type ReceiptDocItem } from '@/modules/wms/docrules/receipt';
import { isDocKind, type DocKind } from '@/modules/wms/docrules/rule';
import { mayReadReceipt } from '@/modules/wms/receipts/read-door';
import { paperDoor, QuestionError } from '@/modules/wms/receipts/questions';
import { mayOverrideTrackGate } from '@/modules/wms/receipts/tax-refund-track-door';

/** The papers on the prixod card (0181). Every refusal is a CODE of `docRules.errors`. */
export type PaperActionResult = { ok: true } | { ok: false; error: string };

const answerSchema = z
  .object({
    state: z.enum(['waiting', 'ready', 'not_needed']),
    holder: z.enum(DOC_HOLDERS).nullable().optional(),
    due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((day) => !Number.isNaN(Date.parse(day))).nullable().optional(),
    note: z.string().max(300).optional(),
  })
  .nullable();

async function press(
  receiptId: unknown,
  kind: unknown,
  write: (id: string, kind: DocKind, item: ReceiptDocItem | undefined, ctx: { actorId: string }, mayPass: boolean) => Promise<string>,
): Promise<PaperActionResult> {
  const id = z.string().uuid().safeParse(receiptId);
  if (!id.success || !isDocKind(kind)) return { ok: false, error: 'gone' };
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    const receipt = await db.query.receipts.findFirst({
      where: eq(receipts.id, id.data),
      columns: { id: true, warehouseId: true },
    });
    if (!receipt || !(await mayReadReceipt(actor, receipt))) return { ok: false, error: 'gone' };
    const item = await paperDoor(id.data, kind, { actor });
    const ctx = { actorId: actor.id, ...(await requestMeta()), warehouseId: receipt.warehouseId };
    const said = await write(id.data, kind, item, ctx, mayOverrideTrackGate(actor));
    revalidatePath(`/receipts/${id.data}`);
    return said === 'ok' ? { ok: true } : { ok: false, error: said };
  } catch (err) {
    if (err instanceof QuestionError) return { ok: false, error: err.code === 'server_behind' ? 'server_behind' : 'forbidden' };
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    throw err;
  }
}

export async function setReceiptDocAction(receiptId: unknown, kind: unknown, answer: unknown): Promise<PaperActionResult> {
  const parsed = answerSchema.safeParse(answer);
  if (!parsed.success) return { ok: false, error: 'failed' };
  return press(receiptId, kind, (id, k, item, ctx, mayPass) => setReceiptDoc(id, k, parsed.data, item, ctx, mayPass));
}

export async function addReceiptDocFileAction(receiptId: unknown, kind: unknown, attachmentId: unknown): Promise<PaperActionResult> {
  const file = z.string().uuid().safeParse(attachmentId);
  if (!file.success) return { ok: false, error: 'gone' };
  return press(receiptId, kind, (id, k, item, ctx) => addReceiptDocFile(id, k, file.data, item, ctx));
}
