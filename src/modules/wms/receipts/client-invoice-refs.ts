import { sql, type SQL } from 'drizzle-orm';
import { db, type Tx } from '../../platform/db/client';
import { writeAudit } from '../../platform/audit/service';
import { isUuidShaped } from '../../platform/audit/fields';
import { phoneSiblingClients } from '../client-cabinet/service';
import { setClientInvoice, type ClientInvoiceCtx } from './client-invoice';
import { clientInvoiceReady, clientInvoiceRefsReady } from './client-invoice-ready';
import { CLIENT_INVOICE_TYPE } from './client-invoice-words';
import { clientInvoiceSql, invoiceHomeSql } from './client-invoice-sql';
import { TaxRefundError } from './tax-refund-door';

/**
 * One invoice for several prixods (0172, the owner's words of 2026-12-26: «1 prixodga 1 invoice ulanadi … qolganlari
 * link bilan ulanadi» — docs/MIJOZ-INVOYSI.md). The file stands on ONE prixod, its «home»; the others point at it.
 *
 * The mark is never spread: the same client gives an invoice for some cargo and not for other cargo, so a person
 * marks each prixod, and a marked prixod either holds its own file or is tied to another's. The ONE writer of
 * `receipt_client_invoice_refs`, beside `setClientInvoice`, whose untick takes the ties of both directions with it.
 *
 * A tie is followed ONCE (`invoiceHomeSql`), and only while its home is live and still marked: a voided home leaves
 * the others reading «not uploaded yet», which is the truth.
 */
export type InvoiceLinkRefusal = 'has_file' | 'not_same_client' | 'not_home' | 'nothing_to_unlink';

export class InvoiceLinkError extends Error {
  constructor(readonly code: InvoiceLinkRefusal) {
    super(code);
  }
}

/** How far back another prixod's invoice is still offered: a last season's file does not take new cargo. */
export const INVOICE_OFFER_DAYS = 90;

/** Every code of this prixod's person (one phone, several GS codes); empty for cargo nobody has claimed. */
async function personOf(receiptId: string): Promise<{ clientId: string | null; clientIds: string[] }> {
  const [row] = (await db.execute(sql`
    SELECT client_id::text AS client_id FROM receipts WHERE id = ${receiptId}::uuid
  `)) as unknown as { client_id: string | null }[];
  if (!row?.client_id) return { clientId: null, clientIds: [] };
  return { clientId: row.client_id, clientIds: (await phoneSiblingClients(row.client_id)).map((c) => c.id) };
}

const uuids = (ids: readonly string[]): SQL => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

export interface InvoicePrixod {
  id: string;
  number: string | null;
  code: string;
  boxes: number;
  kg: number;
  m3: number;
}

export interface InvoiceHome extends InvoicePrixod {
  files: number;
  /** Every prixod on it, the home first. */
  prixods: InvoicePrixod[];
}

/** The invoices standing on these homes, each with every prixod tied to it. */
async function invoicesOf(where: SQL): Promise<InvoiceHome[]> {
  const rows = (await db.execute(sql`
    WITH homes AS (
      SELECT r.id FROM receipts r
       WHERE r.status = 'confirmed' AND ${clientInvoiceSql(sql`r.id`)} AND ${where}
    ), members AS (
      SELECT h.id AS home, h.id AS id FROM homes h
      UNION
      SELECT h.id, ref.receipt_id FROM homes h
        JOIN receipt_client_invoice_refs ref ON ref.invoice_receipt_id = h.id
       WHERE ${clientInvoiceSql(sql`ref.receipt_id`)}
    )
    SELECT m.home::text AS home, r.id::text AS id, r.number, coalesce(c.client_code, r.unclaimed_marking, r.number, '?') AS code,
           coalesce(sum(l.box_count), 0)::int AS boxes, coalesce(sum(l.total_weight_kg), 0)::float8 AS kg,
           coalesce(sum(l.total_volume_m3), 0)::float8 AS m3,
           (SELECT count(*)::int FROM attachments a WHERE a.entity_type = ${CLIENT_INVOICE_TYPE} AND a.entity_id = m.home) AS files
      FROM members m
      JOIN receipts r ON r.id = m.id
      LEFT JOIN clients c ON c.id = r.client_id
      LEFT JOIN receipt_lots l ON l.receipt_id = r.id
     GROUP BY m.home, r.id, r.number, c.client_code
     ORDER BY (m.home = r.id) DESC, r.created_at, r.id
  `)) as unknown as (InvoicePrixod & { home: string; files: number })[];
  const out = new Map<string, InvoiceHome>();
  for (const { home, files, ...prixod } of rows) {
    if (prixod.id === home) out.set(home, { ...prixod, files, prixods: [prixod] });
    else out.get(home)?.prixods.push(prixod);
  }
  return [...out.values()];
}

export interface ClientInvoiceCard {
  /** The invoice this prixod is on; null while it is not marked. `home.id` is the prixod itself when it holds its own. */
  home: InvoiceHome | null;
  /** The person's other invoices this prixod could be tied to, newest first. */
  offers: InvoiceHome[];
}

/** What the prixod card's «Invoys» cell knows beyond the mark. Null on a server without 0172. */
export async function clientInvoiceCard(receiptId: string): Promise<ClientInvoiceCard | null> {
  if (!isUuidShaped(receiptId) || !(await clientInvoiceReady()) || !(await clientInvoiceRefsReady())) return null;
  const [row] = (await db.execute(sql`
    SELECT ${invoiceHomeSql(sql`${receiptId}::uuid`, true)}::text AS home
     WHERE ${clientInvoiceSql(sql`${receiptId}::uuid`)}
  `)) as unknown as { home: string }[];
  const [home, offers] = await Promise.all([
    row ? invoicesOf(sql`r.id = ${row.home}::uuid`) : [],
    invoicesOfferedTo(receiptId),
  ]);
  return { home: home[0] ?? null, offers: offers.filter((offer) => offer.id !== row?.home) };
}

/** The invoices of the same person that this prixod may be tied to. */
export async function invoicesOfferedTo(receiptId: string): Promise<InvoiceHome[]> {
  const { clientIds } = await personOf(receiptId);
  if (clientIds.length === 0) return [];
  const found = await invoicesOf(sql`
    r.id <> ${receiptId}::uuid AND r.client_id IN (${uuids(clientIds)})
    AND r.created_at > now() - make_interval(days => ${INVOICE_OFFER_DAYS})
    AND ${invoiceHomeSql(sql`r.id`, true)} = r.id
  `);
  return found.reverse().slice(0, 20);
}

/** Tie the prixod to the invoice standing on another one of the same person; marks it when it is not marked yet. */
export async function linkClientInvoice(receiptId: string, homeId: string, ctx: ClientInvoiceCtx): Promise<void> {
  if (!isUuidShaped(receiptId) || !isUuidShaped(homeId)) throw new TaxRefundError('not_found');
  if (!(await clientInvoiceRefsReady())) throw new TaxRefundError('server_behind');
  const person = await personOf(receiptId);
  if (receiptId === homeId || person.clientIds.length === 0) throw new InvoiceLinkError('not_same_client');
  await refuseUnfit(receiptId, homeId, person.clientIds);
  // The door is the mark's own, asked here even when the mark already stands.
  await setClientInvoice(receiptId, true, ctx);

  await db.transaction(async (tx) => {
    const locked = await lockPair(tx, receiptId, homeId);
    const mine = locked.get(receiptId);
    const home = locked.get(homeId);
    if (!mine || !home) throw new TaxRefundError('not_found');
    // A client corrected since the pre-check is another person's cargo.
    if (mine.client_id !== person.clientId || !person.clientIds.includes(home.client_id ?? '')) {
      throw new InvoiceLinkError('not_same_client');
    }
    await refuseUnfit(receiptId, homeId, person.clientIds, tx);
    const before = await homeNumberOf(tx, receiptId);
    // Whatever pointed at this prixod follows it: a tie is never two steps long.
    await tx.execute(sql`
      UPDATE receipt_client_invoice_refs SET invoice_receipt_id = ${homeId}::uuid
       WHERE invoice_receipt_id = ${receiptId}::uuid AND receipt_id <> ${homeId}::uuid
    `);
    // …and the home holds its own from now on, whatever it pointed at (this prixod, when the two change places).
    await tx.execute(sql`DELETE FROM receipt_client_invoice_refs WHERE receipt_id = ${homeId}::uuid`);
    await tx.execute(sql`
      INSERT INTO receipt_client_invoice_refs (receipt_id, invoice_receipt_id, set_by)
      VALUES (${receiptId}::uuid, ${homeId}::uuid, ${ctx.actor.id}::uuid)
      ON CONFLICT (receipt_id) DO UPDATE
        SET invoice_receipt_id = excluded.invoice_receipt_id, set_by = excluded.set_by, set_at = now()
    `);
    await auditLink(tx, receiptId, mine.warehouse_id, before, home.number, ctx);
  });
}

/** Back to an invoice of its own: the mark stays, the tie goes. */
export async function unlinkClientInvoice(receiptId: string, ctx: ClientInvoiceCtx): Promise<void> {
  if (!isUuidShaped(receiptId)) throw new TaxRefundError('not_found');
  if (!(await clientInvoiceRefsReady())) throw new TaxRefundError('server_behind');
  await setClientInvoice(receiptId, true, ctx);
  await db.transaction(async (tx) => {
    const mine = (await lockPair(tx, receiptId, receiptId)).get(receiptId);
    if (!mine) throw new TaxRefundError('not_found');
    const before = await homeNumberOf(tx, receiptId);
    const gone = (await tx.execute(sql`
      DELETE FROM receipt_client_invoice_refs WHERE receipt_id = ${receiptId}::uuid RETURNING receipt_id
    `)) as unknown as unknown[];
    if (gone.length === 0) throw new InvoiceLinkError('nothing_to_unlink');
    await auditLink(tx, receiptId, mine.warehouse_id, before, null, ctx);
  });
}

/** The other prixods tied to the invoice standing on this one — the attachment door's question. */
export async function prixodsOnInvoice(homeId: string): Promise<string[]> {
  if (!isUuidShaped(homeId) || !(await clientInvoiceRefsReady())) return [];
  const rows = (await db.execute(sql`
    SELECT ref.receipt_id::text AS id FROM receipt_client_invoice_refs ref
     WHERE ref.invoice_receipt_id = ${homeId}::uuid AND ${clientInvoiceSql(sql`ref.receipt_id`)}
  `)) as unknown as { id: string }[];
  return rows.map((row) => row.id);
}

/** Both prixods, locked in one order whoever presses (two people tying them to each other). */
async function lockPair(tx: Tx, a: string, b: string) {
  const rows = (await tx.execute(sql`
    SELECT id::text AS id, number, client_id::text AS client_id, warehouse_id::text AS warehouse_id
      FROM receipts WHERE id IN (${a}::uuid, ${b}::uuid) ORDER BY id FOR NO KEY UPDATE
  `)) as unknown as { id: string; number: string | null; client_id: string | null; warehouse_id: string }[];
  return new Map(rows.map((row) => [row.id, row]));
}

/** The home is a live marked prixod of this person holding its own invoice, and the prixod has no file to lose sight of. */
async function refuseUnfit(receiptId: string, homeId: string, clientIds: string[], runner: Pick<Tx, 'execute'> = db) {
  const [row] = (await runner.execute(sql`
    SELECT EXISTS (SELECT 1 FROM attachments a WHERE a.entity_type = ${CLIENT_INVOICE_TYPE} AND a.entity_id = ${receiptId}::uuid) AS has_file,
           r.client_id IN (${uuids(clientIds)}) AS same,
           r.status = 'confirmed' AND ${clientInvoiceSql(sql`r.id`)}
             AND ${invoiceHomeSql(sql`r.id`, true)} IN (r.id, ${receiptId}::uuid) AS home
      FROM receipts r WHERE r.id = ${homeId}::uuid
  `)) as unknown as { has_file: boolean; same: boolean | null; home: boolean }[];
  if (!row) throw new TaxRefundError('not_found');
  if (row.same !== true) throw new InvoiceLinkError('not_same_client');
  if (!row.home) throw new InvoiceLinkError('not_home');
  if (row.has_file) throw new InvoiceLinkError('has_file');
}

async function homeNumberOf(tx: Tx, receiptId: string): Promise<string | null> {
  const [row] = (await tx.execute(sql`
    SELECT coalesce(r.number, '?') AS number FROM receipt_client_invoice_refs ref
      JOIN receipts r ON r.id = ref.invoice_receipt_id WHERE ref.receipt_id = ${receiptId}::uuid
  `)) as unknown as { number: string }[];
  return row?.number ?? null;
}

async function auditLink(tx: Tx, receiptId: string, warehouseId: string, before: string | null, after: string | null, ctx: ClientInvoiceCtx) {
  if (before === after) return;
  await writeAudit(
    tx,
    { actorId: ctx.actor.id, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, warehouseId },
    { entityType: 'receipt', entityId: receiptId, action: 'update', before: { clientInvoiceOn: before }, after: { clientInvoiceOn: after } },
  );
}
