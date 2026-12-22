import { eq, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { receiptClientInvoice } from '../../platform/db/schema';
import { writeAudit } from '../../platform/audit/service';
import { isUuidShaped } from '../../platform/audit/fields';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { riderRowsSql } from '../batches/riders';
import { receiptRefileFacts } from '../deals/service';
import { CLIENT_INVOICE_TYPE, clientInvoiceAfterPapersText } from './client-invoice-words';
import { clientInvoiceReady } from './client-invoice-ready';
import { clientInvoiceSql } from './client-invoice-sql';
import { mayMarkTaxRefund, TaxRefundError, type TaxRefundActor, type TaxRefundFacts } from './tax-refund-door';
import { taxRefundOfficeFor, trucksWithPapersSent } from './tax-refund-recipients';

/**
 * «Invoysni mijozning o'zi beradi» on a prixod (0155, the owner's item 8 of
 * 2026-12-22 — docs/TARKIB-XITOYCHA.md §3): the client clears the cargo
 * himself, on his own invoice. The ONE writer of `receipt_client_invoice`,
 * and the one reader of what a truck carries of it.
 *
 * The door is the tax-refund mark's (`mayMarkTaxRefund` — the logist, the VED,
 * the prixod's own seller; never the warehouse; a confirmed, live prixod), and
 * so is the order of the steps (`setTaxRefund`): probe → facts re-derived →
 * door → one short transaction with the prixod row locked ALONE → audit only
 * when something changed → the after-papers message in its own catch.
 *
 * The mark also answers the truck's «who clears this prixod» question
 * (`receipts.customs_by_client`, partners/customs.ts): it IS that answer said
 * on the prixod. Set by the tick, and taken back to «as the truck says» by the
 * untick only where it still reads «the client» — a firm somebody chose since
 * is that person's.
 */
export interface ClientInvoiceCtx {
  actor: TaxRefundActor;
  ip?: string | null;
  userAgent?: string | null;
}

async function factsOf(receiptId: string): Promise<TaxRefundFacts> {
  if (!isUuidShaped(receiptId)) throw new TaxRefundError('not_found');
  const read = await receiptRefileFacts(receiptId);
  if (!read) throw new TaxRefundError('not_found');
  return { ...read.facts, status: read.status, voided: read.voided };
}

export async function setClientInvoice(
  receiptId: string,
  on: boolean,
  ctx: ClientInvoiceCtx,
): Promise<{ changed: boolean; on: boolean }> {
  if (!isUuidShaped(receiptId)) throw new TaxRefundError('not_found');
  if (!(await clientInvoiceReady())) throw new TaxRefundError('server_behind');
  const facts = await factsOf(receiptId);
  if (!mayMarkTaxRefund(ctx.actor, facts)) throw new TaxRefundError('not_allowed');

  const changed = await db.transaction(async (tx) => {
    const [row] = (await tx.execute(sql`
      SELECT status, voided_at IS NOT NULL AS voided, warehouse_id::text AS warehouse_id, customs_by_client
        FROM receipts WHERE id = ${receiptId}::uuid FOR NO KEY UPDATE
    `)) as unknown as { status: string; voided: boolean; warehouse_id: string; customs_by_client: boolean | null }[];
    if (!row) throw new TaxRefundError('not_found');
    if (!mayMarkTaxRefund(ctx.actor, { ...facts, status: row.status, voided: row.voided })) {
      throw new TaxRefundError('not_allowed');
    }
    const moved = on
      ? await tx
          .insert(receiptClientInvoice)
          .values({ receiptId, setBy: ctx.actor.id })
          .onConflictDoNothing()
          .returning({ id: receiptClientInvoice.receiptId })
      : await tx
          .delete(receiptClientInvoice)
          .where(eq(receiptClientInvoice.receiptId, receiptId))
          .returning({ id: receiptClientInvoice.receiptId });
    if (moved.length === 0) return false;
    const customs = on ? true : row.customs_by_client === true ? null : row.customs_by_client;
    await tx.execute(sql`
      UPDATE receipts SET customs_by_client = ${customs}::boolean,
             customs_partner_id = CASE WHEN ${on}::boolean THEN NULL ELSE customs_partner_id END
       WHERE id = ${receiptId}::uuid
    `);
    await writeAudit(
      tx,
      { actorId: ctx.actor.id, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, warehouseId: row.warehouse_id },
      {
        entityType: 'receipt',
        entityId: receiptId,
        action: 'update',
        before: { clientInvoice: on ? null : '📄' },
        after: { clientInvoice: on ? '📄' : null },
      },
    );
    return true;
  });

  if (changed) await notifyAfterPapers(receiptId, on, ctx.actor.id);
  return { changed, on };
}

/** Its papers already went to the agent: our invoice just gained or lost this cargo, so the office is told. */
async function notifyAfterPapers(receiptId: string, on: boolean, actorId: string): Promise<void> {
  try {
    const trucks = await trucksWithPapersSent(receiptId);
    if (trucks.length === 0) return;
    const [prixod] = (await db.execute(sql`
      SELECT r.number, coalesce(c.client_code, r.unclaimed_marking, r.number, '?') AS code
        FROM receipts r LEFT JOIN clients c ON c.id = r.client_id WHERE r.id = ${receiptId}::uuid
    `)) as unknown as { number: string | null; code: string }[];
    if (!prixod) return;
    const base = (process.env.APP_URL ?? '').replace(/\/$/, '');
    for (const truck of trucks) {
      await notifyStaffTelegram({
        userIds: await taxRefundOfficeFor(truck.originWarehouseId, truck.destWarehouseId),
        // The papers' own mute group: to the office it is the same errand.
        type: 'TaxRefundTruck',
        exceptUserId: actorId,
        text: clientInvoiceAfterPapersText({
          code: prixod.code,
          number: prixod.number,
          on,
          truckCode: truck.code,
          truckPlate: truck.plate,
          sentToAgentAt: truck.sentToAgentAt,
          link: `${base}/batches/${truck.batchId}/tnved`,
        }),
        extra: { batchId: truck.batchId, receiptIds: [receiptId], stage: 'client-invoice', on },
      });
    }
  } catch (err) {
    logger.error({ err, receiptId }, '[client-invoice] after-papers message failed — the mark stands');
  }
}

/** Is this prixod on its client's own invoice NOW? False on a server one migration behind. */
export async function isClientInvoice(receiptId: string): Promise<boolean> {
  if (!isUuidShaped(receiptId) || !(await clientInvoiceReady())) return false;
  const [row] = (await db.execute(sql`
    SELECT ${clientInvoiceSql(sql`${receiptId}::uuid`)} AS marked
  `)) as unknown as { marked: boolean }[];
  return row?.marked === true;
}

/**
 * May this person add a file to the prixod's client invoice — the upload
 * route's question: the mark's own door, and only while the mark stands (a
 * file nobody's screen would list is a file lost).
 */
export async function mayAddClientInvoice(actor: TaxRefundActor, receiptId: string): Promise<boolean> {
  try {
    return mayMarkTaxRefund(actor, await factsOf(receiptId)) && (await isClientInvoice(receiptId));
  } catch (err) {
    if (err instanceof TaxRefundError) return false;
    throw err;
  }
}

export interface TruckClientInvoice {
  receiptId: string;
  receiptNumber: string | null;
  /** Client code, else the marking, else the prixod's number — the papers' own order. */
  code: string;
  /** Empty = marked, and the client has not given the invoice yet. */
  files: { attachmentId: string; fileName: string; contentType: string; kind: string }[];
}

/**
 * The prixods riding this truck on their client's own invoice, each with the
 * files the client gave — for the truck's «Fayllar», its Bojxona tab, its
 * card's warning and the depart confirm. The files stay on the PRIXOD: cargo
 * that moves to another truck takes its invoice along by itself. Over the
 * riders, like every other «what is on this truck» of the papers
 * (`taxRefundOnTruckSql`): planned cartons included, and still true after it
 * is unloaded.
 */
export async function clientInvoicesOnTruck(batchId: string): Promise<TruckClientInvoice[]> {
  if (!isUuidShaped(batchId) || !(await clientInvoiceReady())) return [];
  const rows = (await db.execute(sql`
    WITH on_truck AS (
      SELECT DISTINCT l.receipt_id
        FROM (${riderRowsSql({ batches: sql`${batchId}::uuid` })}) rr
        JOIN boxes b ON b.id = rr.box_id
        JOIN receipt_lots l ON l.id = b.lot_id
       WHERE ${clientInvoiceSql(sql`l.receipt_id`)}
    )
    SELECT r.id::text AS receipt_id, r.number, coalesce(c.client_code, r.unclaimed_marking, r.number, '?') AS code,
           a.id::text AS attachment_id, a.file_name, a.content_type, a.kind
      FROM on_truck t
      JOIN receipts r ON r.id = t.receipt_id
      LEFT JOIN clients c ON c.id = r.client_id
      LEFT JOIN attachments a ON a.entity_type = ${CLIENT_INVOICE_TYPE} AND a.entity_id = r.id
     ORDER BY 3, r.number, r.id, a.created_at, a.id
  `)) as unknown as {
    receipt_id: string;
    number: string | null;
    code: string;
    attachment_id: string | null;
    file_name: string;
    content_type: string;
    kind: string;
  }[];
  const out = new Map<string, TruckClientInvoice>();
  for (const row of rows) {
    const entry = out.get(row.receipt_id) ?? { receiptId: row.receipt_id, receiptNumber: row.number, code: row.code, files: [] };
    if (row.attachment_id) {
      entry.files.push({
        attachmentId: row.attachment_id,
        fileName: row.file_name,
        contentType: row.content_type,
        kind: row.kind,
      });
    }
    out.set(row.receipt_id, entry);
  }
  return [...out.values()];
}
