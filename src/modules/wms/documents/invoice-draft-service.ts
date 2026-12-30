import { randomUUID } from 'node:crypto';
import { asc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { db } from '../../platform/db/client';
import { attachments, batches, batchInvoiceLines, batchInvoices, users } from '../../platform/db/schema';
import { nameKey } from '../receipts/composition-math';
import { goodPhotosFor } from '../receipts/tarkib-photos';
import { invoiceDraftReady } from './invoice-draft-ready';
import {
  applyEdits,
  draftLines,
  type DraftFigures,
  type DraftLine,
  type EditRefusal,
  type LineEdit,
  type SavedLine,
} from './invoice-draft';
import { refsById } from './invoice-refs';
import { refText } from './invoice-ref';
import type { InvoiceMergeAnswer, InvoiceSourceRow } from './invoice-rows';

/**
 * The edited invoice of a truck (docs/FURA-INVOYSI.md): its one reader and its
 * one writer. The paper alone — the warehouse, the client's bill and the
 * landed cost never read these tables (the owner's «5 faqat invoiceda qolsin»).
 */
export interface SavedDraft {
  rev: number;
  updatedAt: Date;
  updatedBy: string | null;
  lines: SavedLine[];
}

const num = (value: string | null) => (value === null ? null : Number(value));

/** The saved draft, or null when nobody edited this truck's invoice. */
export async function savedDraft(batchId: string): Promise<SavedDraft | null> {
  if (!(await invoiceDraftReady())) return null;
  const [head] = await db
    .select({ rev: batchInvoices.rev, updatedAt: batchInvoices.updatedAt, updatedBy: users.fullName })
    .from(batchInvoices)
    .leftJoin(users, eq(users.id, batchInvoices.updatedBy))
    .where(eq(batchInvoices.batchId, batchId));
  if (!head) return null;
  const rows = await db
    .select({
      ...getTableColumns(batchInvoiceLines),
      // 0177's column, SQL-only: read this way a server one migration behind still prints its drafts.
      into: sql<string | null>`to_jsonb(${batchInvoiceLines})->>'into_id'`,
    })
    .from(batchInvoiceLines)
    .where(eq(batchInvoiceLines.batchId, batchId))
    .orderBy(asc(batchInvoiceLines.seq));
  return {
    ...head,
    lines: rows.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      unit: r.unit,
      quantity: Number(r.quantity),
      places: r.placesPart ? 'part' : r.places,
      netto: Number(r.nettoKg),
      brutto: Number(r.bruttoKg),
      price: num(r.price),
      ref: r.refDeclaration
        ? {
            declaration: r.refDeclaration,
            item: r.refItem,
            declaredAt: r.refDeclaredAt,
            name: r.refName,
            unit: r.refUnit,
            priceUsd: num(r.refPriceUsd),
          }
        : null,
      marks: r.marks,
      members: r.members,
      estimate: r.estimate,
      taxRefund: r.taxRefund,
      into: r.into,
    })),
  };
}

/** The picture of each row: the tarkib good's own, else the inside of its cargo. */
export async function linePhotos(lines: readonly DraftLine[]): Promise<Map<string, string>> {
  const cargoOf = (line: DraftLine) =>
    (line.systemMembers.length > 0 ? line.systemMembers : line.members).map((m) => {
      const cut = m.key.indexOf('|');
      return { lotId: m.key.slice(0, cut), good: nameKey(m.key.slice(cut + 1)) };
    });
  const lotIds = [...new Set(lines.flatMap((line) => cargoOf(line).map((c) => c.lotId)))];
  const out = new Map<string, string>();
  if (lotIds.length === 0) return out;
  const [goods, inside] = await Promise.all([
    goodPhotosFor(lotIds),
    db
      .select({ lotId: attachments.entityId, id: attachments.id })
      .from(attachments)
      .where(
        sql`${attachments.entityType} = 'receipt_lot' AND ${attachments.kind} = 'photo' AND ${inArray(attachments.entityId, lotIds)}`,
      )
      .orderBy(asc(attachments.createdAt)),
  ]);
  const first = new Map<string, string>();
  for (const photo of inside) if (!first.has(photo.lotId)) first.set(photo.lotId, photo.id);
  for (const line of lines) {
    const cargo = cargoOf(line);
    const own = cargo.map((c) => goods.get(c.lotId)?.get(c.good)).find(Boolean);
    const photo = own ?? cargo.map((c) => first.get(c.lotId)).find(Boolean);
    if (photo) out.set(line.key, photo);
  }
  return out;
}

export type SaveRefusal = EditRefusal | 'stale' | 'server_behind' | 'not_found';
export type SaveResult = { ok: true } | { ok: false; error: SaveRefusal; key?: string };

const AUDIT_ROWS = 20;

/** «Kurtka: 42.5 kg → 40 kg · …» — what a save changed, for the truck's History. */
function auditOf(rows: { line: DraftLine; next: DraftFigures; into: string | null }[], dropped: number) {
  const nameOf = new Map(rows.map((r) => [r.line.key, r.next.name]));
  const face = (f: DraftFigures, into: string | null) =>
    [
      f.name,
      f.code,
      `${f.quantity} ${f.unit}`,
      `${f.netto}/${f.brutto} kg`,
      f.price === null ? null : `$${f.price}`,
      f.ref ? refText(f.ref) : null,
      into && nameOf.has(into) ? `→ ${nameOf.get(into)}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const moved = rows.map((r) => ({ was: face(r.line, r.line.into), is: face(r.next, r.into) })).filter((r) => r.was !== r.is);
  const more = moved.length > AUDIT_ROWS ? [`+${moved.length - AUDIT_ROWS}`] : [];
  return {
    before: [...moved.slice(0, AUDIT_ROWS).map((r) => r.was), ...(dropped > 0 ? [`−${dropped}`] : [])].join('\n') || null,
    after: [...moved.slice(0, AUDIT_ROWS).map((r) => r.is), ...more].join('\n') || '✓',
  };
}

export async function saveInvoiceDraft(
  input: { batchId: string; seenRev: number; answer: InvoiceMergeAnswer; lines: LineEdit[] },
  source: readonly InvoiceSourceRow[],
  actorId: string,
  ctx: AuditContext,
): Promise<SaveResult> {
  // Everything read here is on the pool, before the transaction (#714).
  if (!(await invoiceDraftReady())) return { ok: false, error: 'server_behind' };
  const saved = await savedDraft(input.batchId);
  if ((saved?.rev ?? 0) !== input.seenRev) return { ok: false, error: 'stale' };
  const lines = draftLines(source, saved?.lines ?? null, input.answer);
  const refs = await refsById(input.lines.flatMap((l) => (l.ref !== null && l.ref !== 'keep' ? [l.ref] : [])));
  const read = applyEdits(lines, input.lines, refs);
  if (!read.ok) return read;

  const idOf = new Map(read.lines.map(({ line }) => [line.key, line.saved ? line.key : randomUUID()]));
  const folded = read.lines.filter((l) => l.into !== null);

  return db.transaction(async (tx): Promise<SaveResult> => {
    const [batch] = await tx
      .select({ id: batches.id, warehouseId: batches.originWarehouseId })
      .from(batches)
      .where(eq(batches.id, input.batchId));
    if (!batch) return { ok: false, error: 'not_found' };
    // The compare-and-set: two people's saves meet on this one row.
    const taken =
      input.seenRev === 0
        ? await tx
            .insert(batchInvoices)
            .values({ batchId: input.batchId, createdBy: actorId, updatedBy: actorId })
            .onConflictDoNothing()
            .returning({ rev: batchInvoices.rev })
        : await tx
            .update(batchInvoices)
            .set({ rev: input.seenRev + 1, updatedBy: actorId, updatedAt: new Date() })
            .where(sql`${batchInvoices.batchId} = ${input.batchId}::uuid AND ${batchInvoices.rev} = ${input.seenRev}`)
            .returning({ rev: batchInvoices.rev });
    if (taken.length === 0) return { ok: false, error: 'stale' };
    await tx.delete(batchInvoiceLines).where(eq(batchInvoiceLines.batchId, input.batchId));
    if (read.lines.length > 0) {
      await tx.insert(batchInvoiceLines).values(
        read.lines.map(({ line, next, members }, i) => ({
          id: idOf.get(line.key)!,
          batchId: input.batchId,
          seq: i + 1,
          name: next.name,
          code: next.code,
          unit: next.unit,
          quantity: String(next.quantity),
          places: next.places === 'part' ? null : next.places,
          placesPart: next.places === 'part',
          nettoKg: String(next.netto),
          bruttoKg: String(next.brutto),
          price: next.price === null ? null : String(next.price),
          estimate: line.estimate,
          taxRefund: line.taxRefund,
          marks: line.marks,
          members,
          refDeclaration: next.ref?.declaration ?? null,
          refItem: next.ref?.item ?? null,
          refDeclaredAt: next.ref?.declaredAt ?? null,
          refName: next.ref?.name ?? null,
          refUnit: next.ref?.unit ?? null,
          refPriceUsd: next.ref?.priceUsd == null ? null : String(next.ref.priceUsd),
        })),
      );
    }
    if (folded.length > 0) {
      await tx.execute(sql`
        UPDATE batch_invoice_lines l SET into_id = v.host
          FROM (VALUES ${sql.join(folded.map((l) => sql`(${idOf.get(l.line.key)!}::uuid, ${idOf.get(l.into!)!}::uuid)`), sql`, `)}) AS v(id, host)
         WHERE l.id = v.id
      `);
    }
    const change = auditOf(read.lines, lines.length - read.lines.length);
    await writeAudit(tx, { ...ctx, warehouseId: batch.warehouseId }, {
      entityType: 'batch',
      entityId: input.batchId,
      action: 'update',
      before: { invoiceDraft: change.before },
      after: { invoiceDraft: change.after },
    });
    return { ok: true };
  });
}

/** Back to the paper the system counts: the edits go, the truck's History keeps the fact. */
export async function clearInvoiceDraft(
  input: { batchId: string; seenRev: number },
  ctx: AuditContext,
): Promise<SaveResult> {
  if (!(await invoiceDraftReady())) return { ok: false, error: 'server_behind' };
  return db.transaction(async (tx): Promise<SaveResult> => {
    const [batch] = await tx
      .select({ warehouseId: batches.originWarehouseId })
      .from(batches)
      .where(eq(batches.id, input.batchId));
    if (!batch) return { ok: false, error: 'not_found' };
    const gone = await tx
      .delete(batchInvoices)
      .where(sql`${batchInvoices.batchId} = ${input.batchId}::uuid AND ${batchInvoices.rev} = ${input.seenRev}`)
      .returning({ rev: batchInvoices.rev });
    if (gone.length === 0) return { ok: false, error: 'stale' };
    await writeAudit(tx, { ...ctx, warehouseId: batch.warehouseId }, {
      entityType: 'batch',
      entityId: input.batchId,
      action: 'update',
      before: { invoiceDraft: `v${gone[0]!.rev}` },
      after: { invoiceDraft: null },
    });
    return { ok: true };
  });
}
