import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { usersWithPermission } from '../../platform/notifications/service';
import { countryKey } from '../batches/country-key';
import { clientInvoiceReady, clientInvoiceRefsReady } from './client-invoice-ready';
import { isClientInvoice } from './client-invoice';
import { invoicesOfferedTo, type InvoiceHome } from './client-invoice-refs';
import { clientInvoiceAskText } from './client-invoice-words';

/**
 * New cargo of a client whose own invoice already stands on another prixod: is it on that invoice too? The seller and
 * the logists are ASKED, nothing is marked — the same client gives an invoice for some cargo and not for other cargo
 * (the owner, 2026-12-26). Only while some of the invoice's cargo is still in a Chinese warehouse: once it has left,
 * its paper takes nothing more.
 *
 * Reached from the event drain by dynamic import, inside its own catch.
 */
export async function askInvoiceOnReceipt(event: { payload: Record<string, unknown>; actorId: string | null }): Promise<void> {
  const receiptId = typeof event.payload.receiptId === 'string' ? event.payload.receiptId : null;
  if (!receiptId || !(await clientInvoiceReady()) || !(await clientInvoiceRefsReady())) return;
  if (await isClientInvoice(receiptId)) return;
  const open: InvoiceHome[] = [];
  for (const invoice of await invoicesOfferedTo(receiptId)) if (await stillInChina(invoice)) open.push(invoice);
  if (open.length === 0) return;

  const [prixod] = (await db.execute(sql`
    SELECT r.number, coalesce(c.client_code, r.number, '?') AS code, c.sales_manager_id::text AS seller
      FROM receipts r LEFT JOIN clients c ON c.id = r.client_id WHERE r.id = ${receiptId}::uuid
  `)) as unknown as { number: string | null; code: string; seller: string | null }[];
  if (!prixod) return;
  const base = (process.env.APP_URL ?? '').replace(/\/$/, '');
  const people = [prixod.seller, ...(await usersWithPermission('plans.manage'))].filter((id): id is string => !!id);
  await notifyStaffTelegram({
    userIds: [...new Set(people)],
    // The papers' mute group, as the mark's own after-papers message.
    type: 'TaxRefundTruck',
    exceptUserId: event.actorId ?? undefined,
    text: clientInvoiceAskText({
      code: prixod.code,
      number: prixod.number,
      invoices: open.map((invoice) => ({ number: invoice.number ?? invoice.code, prixods: invoice.prixods.length })),
      link: `${base}/receipts/${receiptId}#invoys`,
    }),
    extra: { receiptIds: [receiptId], stage: 'client-invoice-ask' },
  }).catch((err) => logger.error({ err, receiptId }, '[client-invoice] the question failed'));
}

async function stillInChina(invoice: InvoiceHome): Promise<boolean> {
  const rows = (await db.execute(sql`
    SELECT DISTINCT w.country FROM boxes b
      JOIN receipt_lots l ON l.id = b.lot_id
      JOIN warehouses w ON w.id = b.current_warehouse_id
     WHERE l.receipt_id IN (${sql.join(invoice.prixods.map((p) => sql`${p.id}::uuid`), sql`, `)})
       AND b.status NOT IN ('void', 'lost', 'issued', 'in_transit')
  `)) as unknown as { country: string | null }[];
  return rows.some((row) => countryKey(row.country) === 'CN');
}
