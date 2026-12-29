import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { batchDocChecks, users } from '@/modules/platform/db/schema';
import { writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { draftLines } from '../documents/invoice-draft';
import { savedDraft } from '../documents/invoice-draft-service';
import { invoiceSourceRows } from '../documents/ved-xlsx';
import { docsByKind, isAsked, truckDirections, type DocDirection, type DocKind, type TruckDocKind } from './rule';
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
}

export interface TruckDocItem extends TruckDocKind {
  check: TruckDocCheck | null;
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
  const checks = await db
    .select({
      kind: batchDocChecks.kind,
      state: batchDocChecks.state,
      note: batchDocChecks.note,
      codes: batchDocChecks.codes,
      at: batchDocChecks.checkedAt,
      by: users.fullName,
    })
    .from(batchDocChecks)
    .innerJoin(users, eq(users.id, batchDocChecks.checkedBy))
    .where(eq(batchDocChecks.batchId, batchId));
  const checkOf = new Map(checks.map((c) => [c.kind, c]));
  const items = docsByKind(coded, docs, dirs).map((item): TruckDocItem => {
    const said = checkOf.get(item.kind);
    const check = said
      ? {
          state: said.state as TruckDocCheck['state'],
          note: said.note,
          by: said.by,
          at: said.at,
          stale: item.codes.some((c) => !said.codes.includes(c.code)),
        }
      : null;
    return { ...item, check, open: isAsked(item.level) && (check === null || check.stale) };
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

export const NOTE_MIN = 3;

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
): Promise<'ok' | 'reason_required' | 'gone'> {
  const reason = note.trim().slice(0, 300);
  if (state === 'not_needed' && reason.length < NOTE_MIN) return 'reason_required';
  const docs = await truckDocs(batchId);
  const item = docs?.items.find((i) => i.kind === kind);
  if (!item && state !== null) return 'gone';
  await db.transaction(async (tx) => {
    const where = and(eq(batchDocChecks.batchId, batchId), eq(batchDocChecks.kind, kind));
    if (state === null) {
      const done = await tx.delete(batchDocChecks).where(where).returning({ kind: batchDocChecks.kind });
      if (done.length === 0) return;
    } else {
      const values = { state, note: reason || null, codes: item!.codes.map((c) => c.code), checkedBy: ctx.actorId, checkedAt: new Date() };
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
