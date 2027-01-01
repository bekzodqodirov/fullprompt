import { createHash } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { attachments, batchDocChecks, batchDocFiles, users } from '@/modules/platform/db/schema';
import { writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { draftLines } from '../documents/invoice-draft';
import { savedDraft } from '../documents/invoice-draft-service';
import { invoiceSourceRows } from '../documents/ved-xlsx';
import { banNeedsPass, docsByKind, isAsked, isBanKind, truckDirections, type DocDirection, type DocKind, type TruckDocKind } from './rule';
import { NOTE_MIN } from './note';
import { answeredAboard } from './receipt';
import { docRulesReady, docsForCodes } from './service';

/**
 * The papers one truck needs, read off its INVOICE: the edited one where a person saved it, the computed one otherwise
 * — the same rows the paper prints, so a code corrected on the invoice is judged as corrected. A prixod cleared on its
 * client's own invoice is not on ours and is not judged here.
 */
export interface TruckDocCheck {
  state: 'ready' | 'not_needed';
  note: string | null;
  by: string | null;
  at: Date;
  /** Goods joined the kind since it was said: it is asked again. */
  stale: boolean;
  /** Answered on the prixods themselves (0181), so nobody pressed it here. */
  onPrixods?: true;
}

export interface TruckDocItem extends TruckDocKind {
  check: TruckDocCheck | null;
  /** The paper itself, attached here (the truck's own files). */
  files: { id: string; fileName: string; contentType: string; kind: string }[];
  /** The same paper, attached on a prixod aboard (0181): opened here, removed there. */
  prixodFiles: { id: string; fileName: string }[];
  /** Asked, and nobody has answered for the goods as they are now. */
  open: boolean;
}

export interface TruckDocs {
  dirs: DocDirection[];
  items: TruckDocItem[];
  /** Goods with no TNVED code: nothing can be said about them. */
  codeless: string[];
  near: { code: string; kinds: DocKind[] }[];
  /** What the screen showed; the press is judged against the same facts. */
  key: string;
}

/** Null = nothing to say: not a border trip, no such truck, or a server one migration behind. POOLED reads. */
export async function truckDocs(batchId: string): Promise<TruckDocs | null> {
  if (!(await docRulesReady())) return null;
  const [ends] = (await db.execute(sql`
    SELECT o.country AS origin, d.country AS dest FROM batches b
      JOIN warehouses o ON o.id = b.origin_warehouse_id
      JOIN warehouses d ON d.id = b.dest_warehouse_id
     WHERE b.id = ${batchId}::uuid
  `)) as unknown as { origin: string | null; dest: string | null }[];
  const dirs = ends ? truckDirections(ends.origin, ends.dest) : [];
  if (dirs.length === 0) return null;
  const [source, saved] = await Promise.all([invoiceSourceRows(batchId), savedDraft(batchId)]);
  if (!source) return null;
  const rows = draftLines(source.rows, saved?.lines ?? null)
    .filter((line) => !line.gone)
    .map((line) => ({ code: line.code.replace(/\D/g, ''), name: line.name }));
  const coded = rows.filter((row) => row.code !== '');
  const docs = await docsForCodes(coded.map((row) => row.code));
  const files = await db
    .select({
      doc: batchDocFiles.kind,
      id: attachments.id,
      fileName: attachments.fileName,
      contentType: attachments.contentType,
      kind: attachments.kind,
    })
    .from(batchDocFiles)
    .innerJoin(attachments, eq(attachments.id, batchDocFiles.attachmentId))
    .where(eq(batchDocFiles.batchId, batchId))
    .orderBy(asc(batchDocFiles.addedAt), asc(attachments.id));
  const checks = await db
    .select({
      kind: batchDocChecks.kind,
      state: batchDocChecks.state,
      note: batchDocChecks.note,
      codes: batchDocChecks.codes,
      byFile: batchDocChecks.byFile,
      at: batchDocChecks.checkedAt,
      by: users.fullName,
    })
    .from(batchDocChecks)
    .innerJoin(users, eq(users.id, batchDocChecks.checkedBy))
    .where(eq(batchDocChecks.batchId, batchId));
  const checkOf = new Map(checks.map((c) => [c.kind, c]));
  const aboard = await answeredAboard(batchId);
  const items = docsByKind(coded, docs, dirs).map((item): TruckDocItem => {
    const papers = files.filter((f) => f.doc === item.kind).map(({ id, fileName, contentType, kind }) => ({ id, fileName, contentType, kind }));
    const row = checkOf.get(item.kind);
    const said = row && row.byFile && papers.length === 0 ? undefined : row;
    const early = aboard.get(item.kind);
    const check: TruckDocCheck | null = said
      ? {
          state: said.state as TruckDocCheck['state'],
          note: said.note,
          by: said.by,
          at: said.at,
          stale: item.codes.some((c) => !said.codes.includes(c.code) && !early?.codes.has(c.code)),
        }
      : early && item.codes.every((c) => early.codes.has(c.code))
        ? { state: 'ready', note: null, by: null, at: new Date(0), stale: false, onPrixods: true }
        : null;
    return { ...item, check, files: papers, prixodFiles: (early?.files ?? []).map(({ id, fileName }) => ({ id, fileName })), open: isAsked(item.level) && (check === null || check.stale) };
  });
  const near = dirs.includes('uz_import')
    ? [...docs].filter(([, d]) => d.near.length > 0).map(([code, d]) => ({ code, kinds: d.near }))
    : [];
  const codeless = [...new Set(rows.filter((row) => row.code === '').map((row) => row.name))];
  const key = createHash('md5')
    .update(JSON.stringify([items.filter((i) => i.open).map((i) => [i.kind, i.level, i.codes.map((c) => c.code).sort()]), codeless]))
    .digest('hex');
  return { dirs, items, codeless, near, key };
}

export { NOTE_MIN };

/**
 * «✓ Tayyor» / «Kerak emas» on one kind of paper; null takes the answer back. The answer is about the goods on the
 * truck NOW, which the server reads for itself. «Kerak emas» needs a reason — it is how a prohibition is passed.
 */
export async function setTruckDoc(
  batchId: string,
  kind: DocKind,
  state: TruckDocCheck['state'] | null,
  note: string,
  ctx: AuditContext & { actorId: string },
  mayPass: boolean,
): Promise<'ok' | 'reason_required' | 'gone' | 'pass_required'> {
  const reason = note.trim().slice(0, 300);
  if (state === 'not_needed' && reason.length < NOTE_MIN) return 'reason_required';
  const docs = await truckDocs(batchId);
  const item = docs?.items.find((i) => i.kind === kind);
  if (!item && state !== null) return 'gone';
  if (item && state !== null && !mayPass && banNeedsPass(kind, item.level, state)) return 'pass_required';
  await db.transaction(async (tx) => {
    const where = and(eq(batchDocChecks.batchId, batchId), eq(batchDocChecks.kind, kind));
    if (state === null) {
      const done = await tx.delete(batchDocChecks).where(where).returning({ kind: batchDocChecks.kind });
      if (done.length === 0) return;
    } else {
      const values = { state, note: reason || null, codes: item!.codes.map((c) => c.code), byFile: false, checkedBy: ctx.actorId, checkedAt: new Date() };
      await tx
        .insert(batchDocChecks)
        .values({ batchId, kind, ...values })
        .onConflictDoUpdate({ target: [batchDocChecks.batchId, batchDocChecks.kind], set: values });
    }
    await writeAudit(tx, ctx, {
      entityType: 'batch',
      entityId: batchId,
      action: 'update',
      after: { docCheck: { kind, state, ...(reason && state ? { note: reason } : {}) } },
    });
  });
  return 'ok';
}

/**
 * A file of the truck's own is THE paper of a kind: it is tied, and the kind is answered by it. A prohibition is not —
 * a file under it is somebody's claim of a permit, and a person still has to say «ruxsati bor».
 */
export async function addTruckDocFile(
  batchId: string,
  kind: DocKind,
  attachmentId: string,
  ctx: AuditContext & { actorId: string },
): Promise<'ok' | 'gone'> {
  const docs = await truckDocs(batchId);
  const item = docs?.items.find((i) => i.kind === kind);
  if (!item) return 'gone';
  const [file] = await db
    .select({ name: attachments.fileName })
    .from(attachments)
    .where(and(eq(attachments.id, attachmentId), eq(attachments.entityType, 'batch'), eq(attachments.entityId, batchId)));
  if (!file) return 'gone';
  const answers = !isBanKind(kind) && (item.check === null || item.check.stale || item.check.state === 'not_needed');
  await db.transaction(async (tx) => {
    await tx.insert(batchDocFiles).values({ batchId, kind, attachmentId, addedBy: ctx.actorId }).onConflictDoNothing();
    if (answers) {
      const values = { state: 'ready', note: null, codes: item.codes.map((c) => c.code), byFile: true, checkedBy: ctx.actorId, checkedAt: new Date() };
      await tx
        .insert(batchDocChecks)
        .values({ batchId, kind, ...values })
        .onConflictDoUpdate({ target: [batchDocChecks.batchId, batchDocChecks.kind], set: values });
    }
    await writeAudit(tx, ctx, {
      entityType: 'batch',
      entityId: batchId,
      action: 'update',
      after: { docFile: { kind, name: file.name } },
    });
  });
  return 'ok';
}
