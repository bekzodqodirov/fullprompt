import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { attachments, receipts } from '../../platform/db/schema';
import { clientInvoicesOnTruck } from '../receipts/client-invoice';
import { receiptsReadableBy } from '../receipts/read-door';
import { batchLots } from './lots';

/**
 * The papers of the prixods aboard, for the «Lenta» tab's files: each prixod's own files, and the invoices of the
 * clients who give their own (`clientInvoicesOnTruck`). Only the prixods this reader may open: a file's NAME often
 * carries a client, and a link the attachment door refuses is worse than no line.
 */
export async function papersAboard(batchId: string, actor: Parameters<typeof receiptsReadableBy>[0]) {
  const [lots, invoices] = await Promise.all([batchLots(batchId), clientInvoicesOnTruck(batchId)]);
  const ownerOf = new Map(lots.map((lot) => [lot.receiptId, lot.marking ?? lot.clientCode ?? '?']));
  const aboard = [...new Set([...ownerOf.keys(), ...invoices.flatMap((row) => row.prixods.map((p) => p.receiptId))])];
  if (aboard.length === 0) return { receipts: [], clientInvoices: [] };
  const { open, papers } = await papersOf(aboard, ownerOf, actor);
  const readable = new Set(open);
  // An invoice names prixods that stayed behind too; their own files are not this truck's.
  return { receipts: papers.filter((row) => ownerOf.has(row.id)), clientInvoices: invoices.filter((row) => row.prixods.some((p) => readable.has(p.receiptId))) };
}

/** The files of these prixods, those this reader may open: `open` is every readable one, `papers` the ones with a file. */
export async function papersOf(receiptIds: string[], ownerOf: Map<string, string>, actor: Parameters<typeof receiptsReadableBy>[0]) {
  if (receiptIds.length === 0) return { open: [], papers: [] };
  const rows = await db
    .select({ id: receipts.id, warehouseId: receipts.warehouseId, number: receipts.number })
    .from(receipts)
    .where(inArray(receipts.id, receiptIds))
    .orderBy(asc(receipts.number));
  const readable = await receiptsReadableBy(actor, rows);
  const open = rows.filter((row) => readable.has(row.id));
  const files =
    open.length === 0
      ? []
      : await db
          .select({
            id: attachments.id,
            fileName: attachments.fileName,
            contentType: attachments.contentType,
            kind: attachments.kind,
            receiptId: attachments.entityId,
          })
          .from(attachments)
          .where(and(eq(attachments.entityType, 'receipt'), inArray(attachments.entityId, open.map((row) => row.id))))
          .orderBy(asc(attachments.createdAt));
  return {
    open: open.map((row) => row.id),
    papers: open
      .map((row) => ({ ...row, owner: ownerOf.get(row.id) ?? '?', files: files.filter((file) => file.receiptId === row.id) }))
      .filter((row) => row.files.length > 0),
  };
}
