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
import { setClientInvoice, type ClientInvoiceCtx } from '@/modules/wms/receipts/client-invoice';
import {
  InvoiceLinkError,
  linkClientInvoice,
  unlinkClientInvoice,
  type InvoiceLinkRefusal,
} from '@/modules/wms/receipts/client-invoice-refs';

/**
 * The prixod card's «invoysni mijozning o'zi beradi» (0155, the owner's item 8
 * of 2026-12-22) — the tax-refund press's shape: awaited from the cell, every
 * refusal a CODE, the door the WRITER's to ask (`setClientInvoice`).
 */
export type ClientInvoiceActionError = TaxRefundRefusal | InvoiceLinkRefusal | 'validation' | 'forbidden' | 'busy';

export type ClientInvoiceActionResult = { ok: true; changed: boolean; on: boolean } | { ok: false; error: ClientInvoiceActionError };

export async function setClientInvoiceAction(receiptId: unknown, on: unknown): Promise<ClientInvoiceActionResult> {
  if (typeof on !== 'boolean') return { ok: false, error: 'validation' };
  return press(receiptId, (id, ctx) => setClientInvoice(id, on, ctx));
}

/** Tie the prixod to the invoice standing on another one (0172), or — `null` — back to an invoice of its own. */
export async function linkClientInvoiceAction(receiptId: unknown, homeId: unknown): Promise<ClientInvoiceActionResult> {
  if (homeId !== null && (typeof homeId !== 'string' || !isUuidShaped(homeId))) return { ok: false, error: 'validation' };
  return press(receiptId, async (id, ctx) => {
    if (homeId === null) await unlinkClientInvoice(id, ctx);
    else await linkClientInvoice(id, homeId, ctx);
    return { changed: true, on: true };
  });
}

async function press(
  receiptId: unknown,
  write: (id: string, ctx: ClientInvoiceCtx) => Promise<{ changed: boolean; on: boolean }>,
): Promise<ClientInvoiceActionResult> {
  if (typeof receiptId !== 'string' || !isUuidShaped(receiptId)) return { ok: false, error: 'validation' };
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
    const result = await write(receiptId, { actor, ...(await requestMeta()) });
    revalidatePath(`/receipts/${receiptId}`);
    return { ok: true, changed: result.changed, on: result.on };
  } catch (err) {
    if (err instanceof TaxRefundError || err instanceof InvoiceLinkError) return { ok: false, error: err.code };
    // A server one migration behind answers in words (#472), and so does a
    // lock somebody else holds a moment longer than the statement may wait.
    if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
    if (isBusyError(err)) return { ok: false, error: 'busy' };
    throw err;
  }
}
