import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { attachments, receiptDocChecks, receiptDocFiles, users } from '@/modules/platform/db/schema';
import { writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import type { SpecialKind } from '../receipts/question-rules';
import { banNeedsPass, docsByKind, isAsked, isBanKind, SPECIAL_DOCS, type DocDirection, type DocKind, type TruckDocKind } from './rule';
import { docRulesReady, docsForCodes } from './service';
import { NOTE_MIN } from './note';

/**
 * The papers one PRIXOD needs (0181, docs/PRIXOD-TARTIBI.md part 2) — known as soon as the VED writes a code, while the
 * cargo still stands in a Chinese warehouse. The truck's own list (`truck.ts`) reads the answers given here.
 *
 * Two sources: the TNVED codes of its tarkib, and what the client SAID is inside (`SPECIAL_DOCS`), which stands before
 * any code does. Both borders are asked, whatever truck the cargo rides first. A prixod its client clears himself is
 * asked nothing about entering Uzbekistan: those are his papers.
 */
export const DOC_HOLDERS = ['us', 'client', 'factory', 'agent'] as const;
export type DocHolder = (typeof DOC_HOLDERS)[number];
export type ReceiptDocState = 'waiting' | 'ready' | 'not_needed';

export interface ReceiptDocItem extends TruckDocKind {
  /** The client said it, no code did. */
  said: boolean;
  check: { state: ReceiptDocState; holder: DocHolder | null; due: string | null; note: string | null; by: string; stale: boolean } | null;
  files: { id: string; fileName: string; contentType: string; kind: string }[];
  /** Asked, and not finished: unanswered, answered for other goods, or still being waited for. */
  open: boolean;
}

export interface ReceiptPapersInput {
  id: string;
  lines: { code: string; name: string }[];
  special: readonly SpecialKind[] | null;
  clientClears: boolean;
}

let ready = false;
/** 0181's tables. POOLED, never inside a transaction (#714). */
export async function receiptPapersReady(): Promise<boolean> {
  if (ready) return true;
  const [row] = (await db.execute(sql`
    SELECT to_regclass('public.receipt_doc_checks') IS NOT NULL AND to_regclass('public.receipt_doc_files') IS NOT NULL AS ok
  `)) as unknown as { ok: boolean }[];
  ready = row?.ok === true && (await docRulesReady());
  return ready;
}

/** Every prixod's papers, in three statements for the whole list. An unready server answers «nothing asked». */
export async function receiptPapers(input: readonly ReceiptPapersInput[]): Promise<Map<string, ReceiptDocItem[]>> {
  const out = new Map<string, ReceiptDocItem[]>();
  if (input.length === 0 || !(await receiptPapersReady())) return out;
  const ids = input.map((one) => one.id);
  const docs = await docsForCodes(input.flatMap((one) => one.lines.map((line) => line.code)));
  const checks = await db
    .select({ row: receiptDocChecks, by: users.fullName })
    .from(receiptDocChecks)
    .innerJoin(users, eq(users.id, receiptDocChecks.checkedBy))
    .where(inArray(receiptDocChecks.receiptId, ids));
  const files = await db
    .select({
      receiptId: receiptDocFiles.receiptId, doc: receiptDocFiles.kind,
      id: attachments.id, fileName: attachments.fileName, contentType: attachments.contentType, kind: attachments.kind,
    })
    .from(receiptDocFiles)
    .innerJoin(attachments, eq(attachments.id, receiptDocFiles.attachmentId))
    .where(inArray(receiptDocFiles.receiptId, ids))
    .orderBy(asc(receiptDocFiles.addedAt), asc(attachments.id));
  for (const one of input) {
    const dirs: DocDirection[] = one.clientClears ? ['cn_export'] : ['cn_export', 'uz_import'];
    const kinds = docsByKind(one.lines, docs, dirs).map((item) => ({ ...item, said: false }));
    for (const kind of new Set((one.special ?? []).map((key) => SPECIAL_DOCS[key]))) {
      const known = kinds.find((item) => item.kind === kind);
      // «Batareya bor» settles a rule that only guessed.
      if (known) known.level = isAsked(known.level) && known.level !== 'maybe' ? known.level : 'need';
      else kinds.push({ kind, level: 'need', codes: [], reasons: [], said: true });
    }
    out.set(
      one.id,
      kinds.map((item): ReceiptDocItem => {
        const found = checks.find((c) => c.row.receiptId === one.id && c.row.kind === item.kind);
        const check = found
          ? {
              state: found.row.state, holder: found.row.holder, due: found.row.due, note: found.row.note, by: found.by,
              stale: item.codes.some((c) => !found.row.codes.includes(c.code)),
            }
          : null;
        return {
          ...item,
          check,
          files: files
            .filter((f) => f.receiptId === one.id && f.doc === item.kind)
            .map(({ id, fileName, contentType, kind }) => ({ id, fileName, contentType, kind })),
          open: isAsked(item.level) && (check === null || check.stale || check.state === 'waiting'),
        };
      }),
    );
  }
  return out;
}

export interface ReceiptDocAnswer {
  state: ReceiptDocState;
  holder?: DocHolder | null;
  due?: string | null;
  note?: string;
}
export type ReceiptDocRefusal = 'reason_required' | 'gone' | 'pass_required' | 'holder_required';

/**
 * One paper answered, or — null — the answer taken back. The goods are the ones `item` was read for, by the server
 * (`questions.ts` hands the prixod's own list in): the browser never says which codes it vouched for.
 */
export async function setReceiptDoc(
  receiptId: string,
  kind: DocKind,
  answer: ReceiptDocAnswer | null,
  item: ReceiptDocItem | undefined,
  ctx: AuditContext & { actorId: string },
  mayPass: boolean,
): Promise<'ok' | ReceiptDocRefusal> {
  const note = (answer?.note ?? '').trim().slice(0, 300);
  if (answer) {
    if (!item) return 'gone';
    if (answer.state === 'not_needed' && note.length < NOTE_MIN) return 'reason_required';
    if (answer.state === 'waiting' && !answer.holder) return 'holder_required';
    if (answer.state !== 'waiting' && !mayPass && banNeedsPass(kind, item.level, answer.state)) return 'pass_required';
  }
  await db.transaction(async (tx) => {
    const where = and(eq(receiptDocChecks.receiptId, receiptId), eq(receiptDocChecks.kind, kind));
    if (answer === null) {
      const gone = await tx.delete(receiptDocChecks).where(where).returning({ kind: receiptDocChecks.kind });
      if (gone.length === 0) return;
    } else {
      const waiting = answer.state === 'waiting';
      const values = {
        state: answer.state,
        holder: waiting ? answer.holder! : null,
        due: waiting ? (answer.due ?? null) : null,
        note: note || null,
        codes: item!.codes.map((c) => c.code),
        checkedBy: ctx.actorId,
        checkedAt: new Date(),
      };
      await tx
        .insert(receiptDocChecks)
        .values({ receiptId, kind, ...values })
        .onConflictDoUpdate({ target: [receiptDocChecks.receiptId, receiptDocChecks.kind], set: values });
    }
    await writeAudit(tx, ctx, {
      entityType: 'receipt',
      entityId: receiptId,
      action: 'update',
      after: { docCheck: [kind, answer ? MARK[answer.state] : '↩', answer?.holder, answer?.due, note].filter(Boolean).join(' · ') },
    });
  });
  return 'ok';
}

const MARK: Record<ReceiptDocState, string> = { waiting: '⏳', ready: '✅', not_needed: '✖' };

/** A file of the prixod's own is THE paper: tied, and the kind is answered by it — never a prohibition (truck.ts). */
export async function addReceiptDocFile(
  receiptId: string,
  kind: DocKind,
  attachmentId: string,
  item: ReceiptDocItem | undefined,
  ctx: AuditContext & { actorId: string },
): Promise<'ok' | 'gone'> {
  if (!item) return 'gone';
  const [file] = await db
    .select({ id: attachments.id })
    .from(attachments)
    .where(and(eq(attachments.id, attachmentId), eq(attachments.entityType, 'receipt'), eq(attachments.entityId, receiptId)));
  if (!file) return 'gone';
  await db.insert(receiptDocFiles).values({ receiptId, kind, attachmentId, addedBy: ctx.actorId }).onConflictDoNothing();
  if (item.open && !isBanKind(kind)) await setReceiptDoc(receiptId, kind, { state: 'ready' }, item, ctx, false);
  return 'ok';
}

/**
 * What the prixods aboard already answered, for the truck's list: kind → its codes that a finished answer covers on
 * EVERY prixod carrying them. A code one prixod has not answered for stays the truck's question.
 */
export async function answeredAboard(batchId: string): Promise<Map<string, { codes: Set<string>; files: ReceiptDocItem['files'] }>> {
  const out = new Map<string, { codes: Set<string>; files: ReceiptDocItem['files'] }>();
  if (!(await receiptPapersReady())) return out;
  const pairs = (await db.execute(sql`
    SELECT DISTINCT l.receipt_id::text AS receipt_id, g.tnved_code AS code
      FROM boxes b
      JOIN receipt_lots l ON l.id = b.lot_id
      LEFT JOIN lot_composition_lines g ON g.lot_id = l.id
     WHERE b.current_batch_id = ${batchId}::uuid AND b.status NOT IN ('void', 'lost')
  `)) as unknown as { receipt_id: string; code: string | null }[];
  const ids = [...new Set([...pairs].map((p) => p.receipt_id))];
  if (ids.length === 0) return out;
  const checks = await db.select().from(receiptDocChecks).where(inArray(receiptDocChecks.receiptId, ids));
  const files = await db
    .select({ doc: receiptDocFiles.kind, id: attachments.id, fileName: attachments.fileName, contentType: attachments.contentType, kind: attachments.kind })
    .from(receiptDocFiles)
    .innerJoin(attachments, eq(attachments.id, receiptDocFiles.attachmentId))
    .where(inArray(receiptDocFiles.receiptId, ids));
  const carried = new Map<string, string[]>();
  for (const pair of pairs) if (pair.code) carried.set(pair.code, [...(carried.get(pair.code) ?? []), pair.receipt_id]);
  for (const kind of new Set(checks.map((c) => c.kind))) {
    const done = (receiptId: string, code: string) =>
      checks.some((c) => c.kind === kind && c.receiptId === receiptId && c.state !== 'waiting' && c.codes.includes(code));
    out.set(kind, {
      codes: new Set([...carried].filter(([code, receipts]) => receipts.every((id) => done(id, code))).map(([code]) => code)),
      files: files.filter((f) => f.doc === kind).map(({ id, fileName, contentType, kind: k }) => ({ id, fileName, contentType, kind: k })),
    });
  }
  return out;
}
