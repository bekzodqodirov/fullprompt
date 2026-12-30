'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getLocale } from 'next-intl/server';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/modules/platform/db/client';
import { attachments } from '@/modules/platform/db/schema';
import { getStorage } from '@/modules/platform/files/storage';
import { aiConfigured } from '@/modules/platform/ai/model';
import { requestMeta } from '@/modules/platform/auth/session';
import { isBusyError, isServerBehind } from '@/modules/platform/db/errors';
import { requireActor } from '@/modules/platform/rbac/authorize';
import { mayOpenBatchCard, mayOpenBatchVed } from '@/modules/wms/batches/card-door';
import { loadBatchHead } from '@/modules/wms/batches/card-head';
import { clearInvoiceDraft, linePhotos, savedDraft, saveInvoiceDraft, type SaveResult } from '@/modules/wms/documents/invoice-draft-service';
import { draftLines } from '@/modules/wms/documents/invoice-draft';
import type { InvoiceLaw } from '@/modules/wms/documents/invoice-customs';
import { lawsForCodes } from '@/modules/wms/documents/invoice-laws';
import { docsForCodes } from '@/modules/wms/docrules/service';
import type { CodeDocs } from '@/modules/wms/docrules/rule';
import { reservePress, settlePress, type PressRefusal } from '@/modules/wms/calc/ai-press';
import { suggestCodeOptions, type CodeOption, type CodeOptions } from '@/modules/wms/tnved/options';
import { TnvedError } from '@/modules/wms/tnved/service';
import { parseMergeParam } from '@/modules/wms/documents/invoice-rows';
import { invoiceSourceRows } from '@/modules/wms/documents/ved-xlsx';

export type InvoiceActionResult = SaveResult | { ok: false; error: 'forbidden' | 'busy' | 'validation'; key?: string };

const text = (max: number) => z.string().max(max);
const saveSchema = z.object({
  batchId: z.string().uuid(),
  seenRev: z.number().int().min(0),
  merge: text(20_000).nullable(),
  lines: z
    .array(
      z.object({
        key: text(80),
        sig: text(80),
        name: text(2000),
        code: text(40),
        unit: text(40),
        quantity: text(40),
        places: text(20),
        netto: text(40),
        brutto: text(40),
        price: text(40),
        ref: text(40).nullable(),
        stamp: z.boolean(),
        drop: z.boolean(),
        into: text(80).nullable(),
      }),
    )
    .max(3000),
});

/** The page's own door, asked again: the papers' audience AND the truck's two ends. */
async function doorOf(batchId: string) {
  const actor = await requireActor();
  if (!mayOpenBatchVed(actor.permissions)) return null;
  const head = await loadBatchHead(batchId);
  return head && mayOpenBatchCard(actor, head.batch) ? actor : null;
}

function refusalOf(err: unknown): InvoiceActionResult {
  if (isBusyError(err)) return { ok: false, error: 'busy' };
  if (isServerBehind(err)) return { ok: false, error: 'server_behind' };
  throw err;
}

export async function saveInvoiceDraftAction(input: unknown): Promise<InvoiceActionResult> {
  const read = saveSchema.safeParse(input);
  if (!read.success) return { ok: false, error: 'validation' };
  const actor = await doorOf(read.data.batchId);
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    const source = await invoiceSourceRows(read.data.batchId);
    if (!source) return { ok: false, error: 'not_found' };
    const result = await saveInvoiceDraft(
      { ...read.data, answer: parseMergeParam(read.data.merge) },
      source.rows,
      actor.id,
      { actorId: actor.id, ...(await requestMeta()) },
    );
    if (result.ok) revalidatePath(`/batches/${read.data.batchId}/tnved`, 'layout');
    return result;
  } catch (err) {
    return refusalOf(err);
  }
}

export async function clearInvoiceDraftAction(input: { batchId: string; seenRev: number }): Promise<InvoiceActionResult> {
  const read = z.object({ batchId: z.string().uuid(), seenRev: z.number().int().positive() }).safeParse(input);
  if (!read.success) return { ok: false, error: 'validation' };
  const actor = await doorOf(read.data.batchId);
  if (!actor) return { ok: false, error: 'forbidden' };
  try {
    const result = await clearInvoiceDraft(read.data, { actorId: actor.id, ...(await requestMeta()) });
    if (result.ok) revalidatePath(`/batches/${read.data.batchId}/tnved`, 'layout');
    return result;
  } catch (err) {
    return refusalOf(err);
  }
}

export interface PricedOption extends CodeOption {
  /** How many declarations of the uploaded base carry the code; 0 = none of them does. */
  inBase: number;
}
export type CodeOptionsResult =
  | {
      ok: true;
      answer: Omit<CodeOptions, 'options'> & { options: PricedOption[] };
      laws: Record<string, InvoiceLaw | null>;
      docs: Record<string, CodeDocs>;
    }
  | { ok: false; error: PressRefusal | 'forbidden' | 'validation' | 'not_found' | 'ai_not_configured' | 'ai_failed' };

const optionsSchema = z.object({
  batchId: z.string().uuid(),
  key: text(80),
  merge: text(20_000).nullable(),
  name: text(2000),
  code: text(40),
  unit: text(40),
  quantity: z.number().finite().nonnegative(),
  netto: z.number().finite().nonnegative(),
  answer: text(600),
});

async function modelPhoto(attachmentId: string | undefined) {
  if (!attachmentId) return null;
  const att = await db.query.attachments.findFirst({ where: eq(attachments.id, attachmentId) });
  if (!att) return null;
  const key = att.thumb800Key ?? att.storageKey;
  try {
    const mediaType = key.endsWith('.webp') ? 'image/webp' : att.contentType === 'image/png' ? 'image/png' : 'image/jpeg';
    return { data: await getStorage().get(key), mediaType } as const;
  } catch {
    // The name alone still classifies.
    return null;
  }
}

/**
 * «🤖 Arzonroq kod bormi?»: other codes that truly describe the row's good,
 * with what the VED's book and the paper base say about each. It writes
 * nothing about the code: the person picks, and «Saqlash» stores it on this
 * invoice alone (the owner's 2.1 a). Every door is asked before the photo is
 * read or a press is counted.
 */
export async function suggestCodesAction(input: unknown): Promise<CodeOptionsResult> {
  const read = optionsSchema.safeParse(input);
  if (!read.success || !read.data.name.trim()) return { ok: false, error: 'validation' };
  const { batchId, key, merge, answer: typed, ...good } = read.data;
  const actor = await doorOf(batchId);
  if (!actor) return { ok: false, error: 'forbidden' };
  const [source, saved] = await Promise.all([invoiceSourceRows(batchId), savedDraft(batchId)]);
  const line = source
    ? draftLines(source.rows, saved?.lines ?? null, parseMergeParam(saved ? null : merge)).find((l) => l.key === key)
    : undefined;
  if (!line || line.gone) return { ok: false, error: 'not_found' };
  if (!aiConfigured()) return { ok: false, error: 'ai_not_configured' };
  const lotId = line.systemMembers[0]!.key.split('|')[0]!;
  const pass = await reservePress({ kind: 'tnved', staffId: actor.id, lotId, batchId });
  if (!pass.ok) return { ok: false, error: pass.error };

  let answer: CodeOptions;
  try {
    const photo = await modelPhoto((await linePhotos([line])).get(line.key));
    const result = await suggestCodeOptions(
      { ...good, code: good.code.replace(/\D/g, ''), answer: typed },
      photo,
      await getLocale(),
    );
    await settlePress(pass.id, { outcome: 'ok', usage: result.usage });
    answer = result.answer;
  } catch (err) {
    const known = err instanceof TnvedError ? err : null;
    await settlePress(pass.id, { outcome: known?.usage || known?.timedOut ? 'failed' : 'no_answer', usage: known?.usage });
    if (!known) throw err;
    return { ok: false, error: known.code === 'ai_not_configured' ? known.code : 'ai_failed' };
  }
  const codes = answer.options.map((o) => o.code);
  const [laws, docs, inBase] = await Promise.all([lawsForCodes(codes), docsForCodes(codes), declaredTimes(codes)]);
  return {
    ok: true,
    answer: { ...answer, options: answer.options.map((o) => ({ ...o, inBase: inBase.get(o.code) ?? 0 })) },
    laws,
    docs: Object.fromEntries(docs),
  };
}

/** A code real declarations carry is a code that exists; the model may write one that does not. */
async function declaredTimes(codes: readonly string[]): Promise<Map<string, number>> {
  if (codes.length === 0) return new Map();
  const rows = (await db.execute(sql`
    SELECT r.tnved_code AS code, count(*)::int AS n FROM customs_import_rows r
     WHERE r.tnved_code IN (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})
       AND r.batch_id IN (SELECT id FROM customs_import_batches WHERE status = 'ready')
     GROUP BY 1
  `)) as unknown as { code: string; n: number }[];
  return new Map(rows.map((r) => [r.code, r.n]));
}
