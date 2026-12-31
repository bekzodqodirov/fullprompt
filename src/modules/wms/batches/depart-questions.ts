import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { clientInvoicesOnTruck, type TruckClientInvoice, type TruckInvoicePrixod } from '../receipts/client-invoice';
import { taxRefundOnTruck } from '../receipts/tax-refund-sweep';
import { isBanKind } from '../docrules/rule';
import { truckDocs } from '../docrules/truck';
import { trackNeedFor } from '../receipts/tax-refund-track-rules';
import type { DepartQuestions } from './depart-questions-shape';

/** «GS777 (YW-12): 10 📦 KA» — symbols and codes only: it is stored on the departure and read in four languages. */
export function awayLines(invoice: Pick<TruckClientInvoice, 'prixods'>): string[] {
  return invoice.prixods.flatMap((prixod) =>
    prixod.away.map((part) => `${prixodName(prixod)}: ${part.boxes} 📦 ${PLACE_MARK[part.place]}${part.name}`.trimEnd()),
  );
}

const PLACE_MARK = { warehouse: '', truck: '🚚 ', issued: '✅' } as const;

export function prixodName(prixod: Pick<TruckInvoicePrixod, 'code' | 'number'>): string {
  return prixod.number && prixod.number !== prixod.code ? `${prixod.code} (${prixod.number})` : prixod.code;
}

/**
 * What «Jo'natish» asks first: a truck leaving China for ABROAD only (`trackNeedFor` — the papers are handed over at
 * the border; a truck between two Chinese warehouses keeps its plain confirm). Null = nothing to ask. Read on the
 * pool before the press, and again by the press itself.
 */
export async function departQuestions(batchId: string): Promise<DepartQuestions | null> {
  const [truck] = (await db.execute(sql`
    SELECT o.country AS origin, d.country AS dest FROM batches b
      JOIN warehouses o ON o.id = b.origin_warehouse_id
      JOIN warehouses d ON d.id = b.dest_warehouse_id
     WHERE b.id = ${batchId}::uuid AND b.status IN ('forming', 'loading')
  `)) as unknown as { origin: string | null; dest: string | null }[];
  if (!truck || trackNeedFor(truck.origin, truck.dest) !== 'papers') return null;
  const [onTruck, refund, papers] = await Promise.all([
    clientInvoicesOnTruck(batchId),
    taxRefundOnTruck(batchId),
    // The other questions stand without it.
    truckDocs(batchId).catch((err) => {
      console.error('[docs] the truck could not be judged', err);
      return null;
    }),
  ]);
  const openPapers = papers?.items.filter((item) => item.open) ?? [];
  const codeless = papers?.codeless ?? [];
  if (onTruck.length === 0 && refund.count === 0 && openPapers.length === 0 && codeless.length === 0) return null;
  const invoices = onTruck.map((invoice) => ({
    id: invoice.receiptId,
    code: invoice.code,
    number: invoice.receiptNumber,
    prixods: invoice.prixods.filter((p) => p.boxes > 0).length,
    boxes: invoice.prixods.reduce((n, p) => n + p.boxes, 0),
    hasFile: invoice.files.length > 0,
    away: awayLines(invoice),
  }));
  const taxRefund = refund.count > 0 ? { count: refund.count, codes: [...refund.codes].sort() } : null;
  const docs =
    papers && (openPapers.length > 0 || codeless.length > 0)
      ? { key: papers.key, items: openPapers.map(({ kind, level, codes }) => ({ kind, level, codes: codes.map((c) => c.code) })), ban: openPapers.some((item) => isBanKind(item.kind)), ...(codeless.length > 0 ? { codeless } : {}) }
      : null;
  const key = createHash('md5').update(JSON.stringify([invoices, taxRefund, docs?.key ?? null])).digest('hex');
  return { key, invoices, taxRefund, docs };
}
