import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';

/**
 * Is 0155's `receipt_client_invoice` there? (#472 — a deploy whose migration
 * did not land.) The tax-refund probe's shape: POOLED, never asked inside a
 * transaction (#714); «yes» is remembered, «no» is asked again every call.
 */
let ready = false;

export async function clientInvoiceReady(): Promise<boolean> {
  if (ready) return true;
  const [row] = (await db.execute(sql`
    SELECT to_regclass('public.receipt_client_invoice') IS NOT NULL AS ready
  `)) as unknown as { ready: boolean }[];
  ready = row?.ready === true;
  return ready;
}

let refsReady = false;

/** Is 0172's `receipt_client_invoice_refs` there? The same rules; without it every prixod holds its own invoice. */
export async function clientInvoiceRefsReady(): Promise<boolean> {
  if (refsReady) return true;
  const [row] = (await db.execute(sql`
    SELECT to_regclass('public.receipt_client_invoice_refs') IS NOT NULL AS ready
  `)) as unknown as { ready: boolean }[];
  refsReady = row?.ready === true;
  return refsReady;
}
