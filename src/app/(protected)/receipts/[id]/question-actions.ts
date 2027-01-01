'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requestMeta } from '@/modules/platform/auth/session';
import { getActor } from '@/modules/platform/rbac/authorize';
import { isBusyError, isServerBehind } from '@/modules/platform/db/errors';
import { db } from '@/modules/platform/db/client';
import { receipts } from '@/modules/platform/db/schema';
import { mayReadReceipt } from '@/modules/wms/receipts/read-door';
import { SPECIAL_KINDS } from '@/modules/wms/receipts/question-rules';
import { markAsked } from '@/modules/wms/receipts/work-ledger';
import { settleInvoiceOffer } from '@/modules/wms/receipts/client-side';
import { answerQuestions, QuestionError, sendBack, type QuestionCtx, type QuestionRefusal } from '@/modules/wms/receipts/questions';

/** The prixod card's four questions (0180) — awaited from the cell, every refusal a CODE; the door is the writer's. */
export type QuestionActionError = QuestionRefusal | 'validation' | 'forbidden' | 'busy';
export type QuestionActionResult = { ok: true } | { ok: false; error: QuestionActionError };

const patchSchema = z.object({
  goods: z.string().max(2000).nullable().optional(),
  customs: z.enum(['ours', 'client']).nullable().optional(),
  tax: z.enum(['yes', 'no']).nullable().optional(),
  special: z.array(z.enum(SPECIAL_KINDS)).nullable().optional(),
});

async function press(receiptId: unknown, write: (id: string, ctx: QuestionCtx) => Promise<void>): Promise<QuestionActionResult> {
  const id = z.string().uuid().safeParse(receiptId);
  if (!id.success) return { ok: false, error: 'validation' };
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    const receipt = await db.query.receipts.findFirst({
      where: eq(receipts.id, id.data),
      columns: { id: true, warehouseId: true },
    });
    if (!receipt || !(await mayReadReceipt(actor, receipt))) return { ok: false, error: 'not_found' };
    await write(id.data, { actor, ...(await requestMeta()) });
    revalidatePath(`/receipts/${id.data}`);
    revalidatePath('/savollar');
    return { ok: true };
  } catch (err) {
    if (err instanceof QuestionError) return { ok: false, error: err.code };
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    if (isBusyError(err)) return { ok: false, error: 'busy' };
    throw err;
  }
}

export async function answerQuestionsAction(receiptId: unknown, patch: unknown): Promise<QuestionActionResult> {
  const parsed = patchSchema.safeParse(patch);
  if (!parsed.success) return { ok: false, error: 'validation' };
  return press(receiptId, (id, ctx) => answerQuestions(id, parsed.data, ctx));
}

export async function sendBackAction(receiptId: unknown, reason: unknown): Promise<QuestionActionResult> {
  if (typeof reason !== 'string') return { ok: false, error: 'validation' };
  return press(receiptId, (id, ctx) => sendBack(id, reason, ctx));
}

/** The file the client sent is his invoice / is not (0183). */
export async function settleOfferAction(receiptId: unknown, accept: unknown): Promise<QuestionActionResult> {
  if (typeof accept !== 'boolean') return { ok: false, error: 'validation' };
  return press(receiptId, (id, ctx) => settleInvoiceOffer(id, accept, ctx));
}

/** «So'radim, mijoz javob bermadi» (0184). */
export async function markAskedAction(receiptId: unknown): Promise<QuestionActionResult> {
  return press(receiptId, markAsked);
}
