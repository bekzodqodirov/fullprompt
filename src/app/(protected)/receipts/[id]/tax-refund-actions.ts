'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { requestMeta } from '@/modules/platform/auth/session';
import { getActor } from '@/modules/platform/rbac/authorize';
import { isBusyError, isServerBehind } from '@/modules/platform/db/errors';
import { db } from '@/modules/platform/db/client';
import { receipts } from '@/modules/platform/db/schema';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { mayReadReceipt } from '@/modules/wms/receipts/read-door';
import { TaxRefundError, type TaxRefundRefusal } from '@/modules/wms/receipts/tax-refund-door';
import { setTaxRefund } from '@/modules/wms/receipts/tax-refund';

/**
 * The prixod card's «🧾 Tax refund» (0153, docs/TAX-REFUND-BITIMSIZ.md §J3).
 * Awaited from the cell, never a form action, and every refusal comes back as
 * a CODE the cell turns into a sentence (load-actions' shape). Who may tick
 * — the office or the prixod's own seller, never the warehouse — is the
 * WRITER's to decide over facts it reads itself (`setTaxRefund`); this file
 * only finds the person and asks the card's own read door first (#531: a
 * hidden button is not a refusal).
 */
export type TaxRefundActionError = TaxRefundRefusal | 'validation' | 'forbidden' | 'busy';

export type TaxRefundActionResult = { ok: true; changed: boolean; on: boolean } | { ok: false; error: TaxRefundActionError };

export async function setTaxRefundAction(receiptId: unknown, on: unknown): Promise<TaxRefundActionResult> {
  if (typeof receiptId !== 'string' || !isUuidShaped(receiptId) || typeof on !== 'boolean') {
    return { ok: false, error: 'validation' };
  }
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    const receipt = await db.query.receipts.findFirst({
      where: eq(receipts.id, receiptId),
      columns: { id: true, warehouseId: true },
    });
    if (!receipt || !(await mayReadReceipt(actor, { id: receipt.id, warehouseId: receipt.warehouseId }))) {
      return { ok: false, error: 'not_found' };
    }
    const result = await setTaxRefund(receiptId, on, { actor, ...(await requestMeta()) });
    revalidatePath(`/receipts/${receiptId}`);
    return { ok: true, changed: result.changed, on: result.on };
  } catch (err) {
    if (err instanceof TaxRefundError) return { ok: false, error: err.code };
    // A server one migration behind answers in words (#472), and so does a
    // lock somebody else holds a moment longer than the statement may wait.
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    if (isBusyError(err)) return { ok: false, error: 'busy' };
    throw err;
  }
}
