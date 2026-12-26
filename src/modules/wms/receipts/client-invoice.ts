import { eq, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { receiptClientInvoice } from '../../platform/db/schema';
import { writeAudit } from '../../platform/audit/service';
import { isUuidShaped } from '../../platform/audit/fields';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { truckName } from '../../platform/text/truck-name';
import { riderRowsSql } from '../batches/riders';
import { receiptRefileFacts } from '../deals/service';
import { CLIENT_INVOICE_TYPE, clientInvoiceAfterPapersText } from './client-invoice-words';
import { clientInvoiceReady, clientInvoiceRefsReady } from './client-invoice-ready';
import { clientInvoiceSql, invoiceHomeSql } from './client-invoice-sql';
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
  const refs = await clientInvoiceRefsReady();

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
    // Its tie to another prixod's invoice goes with the mark, and so do the ties to ITS invoice: those prixods stay
    // marked, each without a file until somebody ties or uploads one (0172).
    if (!on && refs) await dropInvoiceTiesTx(tx, receiptId);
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

/** Every tie of this prixod, both directions — the untick's, and a client correction's (another person's invoice). */
export async function dropInvoiceTiesTx(tx: Pick<typeof db, 'execute'>, receiptId: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM receipt_client_invoice_refs WHERE receipt_id = ${receiptId}::uuid OR invoice_receipt_id = ${receiptId}::uuid
  `);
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
 * route's question: the mark's own door, and only while the mark stands and
 * the prixod is not on another one's invoice (0172) — a file nobody's screen
 * would list is a file lost.
 */
export async function mayAddClientInvoice(actor: TaxRefundActor, receiptId: string): Promise<boolean> {
  try {
    if (!mayMarkTaxRefund(actor, await factsOf(receiptId)) || !(await isClientInvoice(receiptId))) return false;
    const [row] = (await db.execute(sql`
      SELECT ${invoiceHomeSql(sql`${receiptId}::uuid`, await clientInvoiceRefsReady())} = ${receiptId}::uuid AS own
    `)) as unknown as { own: boolean }[];
    return row?.own === true;
  } catch (err) {
    if (err instanceof TaxRefundError) return false;
    throw err;
  }
}

/** A prixod on a client's invoice, as one truck sees it. */
export interface TruckInvoicePrixod {
  receiptId: string;
  number: string | null;
  code: string;
  /** Its cartons on this truck; 0 = none of it. */
  boxes: number;
  /** Its other live cartons, by where they are: a warehouse, another truck, or handed out. */
  away: { place: InvoicePlace; name: string; boxes: number }[];
}
export type InvoicePlace = 'warehouse' | 'truck' | 'issued';

export interface TruckClientInvoice {
  /** The prixod the invoice stands on (0172) — riding this truck or not. */
  receiptId: string;
  receiptNumber: string | null;
  /** Client code, else the marking, else the prixod's number — the papers' own order. */
  code: string;
  /** Empty = marked, and the client has not given the invoice yet. */
  files: { attachmentId: string; fileName: string; contentType: string; kind: string }[];
  /** EVERY prixod on it, whether or not it rides here. */
  prixods: TruckInvoicePrixod[];
}

/**
 * The clients' own invoices this truck's cargo is on, each with its files and
 * every prixod it covers — for the truck's «Fayllar», its Bojxona tab, its
 * card's warnings and the questions at «Jo‘natish». The files stay on the
 * PRIXOD: cargo that moves to another truck takes its invoice along by
 * itself. Over the riders, like every other «what is on this truck» of the
 * papers (`taxRefundOnTruckSql`): planned cartons included, and still true
 * after it is unloaded.
 */
export async function clientInvoicesOnTruck(batchId: string): Promise<TruckClientInvoice[]> {
  if (!isUuidShaped(batchId) || !(await clientInvoiceReady())) return [];
  const refs = await clientInvoiceRefsReady();
  const rows = (await db.execute(sql`
    WITH riding AS (
      SELECT DISTINCT rr.box_id FROM (${riderRowsSql({ batches: sql`${batchId}::uuid` })}) rr
    ), homes AS (
      SELECT DISTINCT ${invoiceHomeSql(sql`o.receipt_id`, refs)} AS id
        FROM (SELECT DISTINCT l.receipt_id FROM riding JOIN boxes b ON b.id = riding.box_id
                JOIN receipt_lots l ON l.id = b.lot_id) o
       WHERE ${clientInvoiceSql(sql`o.receipt_id`)}
    ), members AS (
      SELECT h.id AS home, h.id AS id FROM homes h
      ${
        refs
          ? sql`UNION SELECT h.id, ref.receipt_id FROM homes h
                  JOIN receipt_client_invoice_refs ref ON ref.invoice_receipt_id = h.id
                 WHERE ${clientInvoiceSql(sql`ref.receipt_id`)}`
          : sql``
      }
    )
    SELECT m.home::text AS home, r.id::text AS id, r.number, coalesce(c.client_code, r.unclaimed_marking, r.number, '?') AS code,
           (riding.box_id IS NOT NULL) AS here,
           CASE WHEN b.id IS NULL OR riding.box_id IS NOT NULL THEN NULL
                WHEN b.status = 'issued' THEN 'issued'
                WHEN b.status = 'in_transit' THEN 'truck' ELSE 'warehouse' END AS place,
           CASE WHEN riding.box_id IS NOT NULL THEN NULL
                WHEN b.status = 'in_transit' THEN t.code
                WHEN b.status <> 'issued' THEN w.code END AS place_name,
           CASE WHEN riding.box_id IS NULL AND b.status = 'in_transit' THEN t.vehicle_plate END AS plate,
           count(b.id)::int AS boxes
      FROM members m
      JOIN receipts r ON r.id = m.id
      LEFT JOIN clients c ON c.id = r.client_id
      LEFT JOIN receipt_lots l ON l.receipt_id = r.id
      LEFT JOIN boxes b ON b.lot_id = l.id AND b.status NOT IN ('void', 'lost')
      LEFT JOIN riding ON riding.box_id = b.id
      LEFT JOIN batches t ON t.id = b.current_batch_id
      LEFT JOIN warehouses w ON w.id = b.current_warehouse_id
     GROUP BY m.home, r.id, r.number, c.client_code, 5, 6, 7, 8
     ORDER BY 4, r.number, r.id, 7
  `)) as unknown as {
    home: string;
    id: string;
    number: string | null;
    code: string;
    here: boolean;
    place: InvoicePlace | null;
    place_name: string | null;
    plate: string | null;
    boxes: number;
  }[];
  const out = new Map<string, TruckClientInvoice>();
  for (const row of rows) {
    const invoice = out.get(row.home) ?? { receiptId: row.home, receiptNumber: null, code: row.code, files: [], prixods: [] };
    out.set(row.home, invoice);
    if (row.id === row.home) Object.assign(invoice, { receiptNumber: row.number, code: row.code });
    let prixod = invoice.prixods.find((p) => p.receiptId === row.id);
    if (!prixod) invoice.prixods.push((prixod = { receiptId: row.id, number: row.number, code: row.code, boxes: 0, away: [] }));
    if (row.here) prixod.boxes += row.boxes;
    else if (row.place && row.boxes > 0) {
      prixod.away.push({ place: row.place, name: row.place_name ? truckName(row.place_name, row.plate) : '', boxes: row.boxes });
    }
  }
  if (out.size === 0) return [];
  const files = (await db.execute(sql`
    SELECT entity_id::text AS home, id::text AS "attachmentId", file_name AS "fileName", content_type AS "contentType", kind
      FROM attachments
     WHERE entity_type = ${CLIENT_INVOICE_TYPE} AND entity_id IN (${sql.join([...out.keys()].map((id) => sql`${id}::uuid`), sql`, `)})
     ORDER BY created_at, id
  `)) as unknown as ({ home: string } & TruckClientInvoice['files'][number])[];
  for (const { home, ...file } of files) out.get(home)!.files.push(file);
  return [...out.values()].sort(
    (a, b) => a.code.localeCompare(b.code) || (a.receiptNumber ?? '').localeCompare(b.receiptNumber ?? ''),
  );
}
