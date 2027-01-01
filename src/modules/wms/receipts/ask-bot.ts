import { eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { receipts } from '../../platform/db/schema';
import { isUuidShaped } from '../../platform/audit/fields';
import type { ScopedActor } from '../../platform/rbac/scope';
import type { AskView } from '../../platform/telegram/receipt-ask';
import { receiptRefileFacts } from '../deals/service';
import { settleInvoiceOffer } from './client-side';
import { askedLately, markAsked } from './work-ledger';
import { SPECIAL_KINDS, type SpecialKind } from './question-rules';
import { answerQuestions, QuestionError, questionRows, type QuestionRefusal, type QuestionRow } from './questions';
import { mayReadReceipt } from './read-door';
import { mayMarkTaxRefund } from './tax-refund-door';

/**
 * A prixod's four questions for the staff bot (part 3 of docs/PRIXOD-TARTIBI.md): the card's own door, reader and writer,
 * so the bot can answer nothing the site refuses. Pooled reads; the write is `answerQuestions`.
 */
export type AskActor = ScopedActor & { id: string; warehouseIds: string[]; permissions: ReadonlySet<string> };
type Out = { ok: true; view: AskView } | { ok: false; error: QuestionRefusal };

const round = (n: number, digits: number) => Number(n.toFixed(digits));

export function askViewOf(row: QuestionRow): AskView {
  const asked = row.unasked.length === 0 && !row.returned;
  return {
    receiptId: row.receiptId,
    title: `${row.code ?? '?'} · prixod ${row.number ?? ''}`.trim(),
    cargo: `${row.goodsName} · ${row.boxes} karobka · ${round(row.kg, 2)} kg · ${round(row.m3, 3)} m³`,
    goods: row.answers.goods,
    goodsKnown: row.lots > 0 && row.noTarkib === 0,
    customs: row.answers.customs,
    tax: row.answers.tax,
    special: row.answers.special,
    returned: row.returned?.reason ?? null,
    waiting: askedLately(row, new Date()),
    next: !asked ? null : row.owed.length === 0 ? 'Prixod tayyor.' : `Endi navbat VEDda${row.vedName ? `: ${row.vedName}` : ''}.`,
  };
}

async function rowFor(actor: AskActor, receiptId: string): Promise<QuestionRow | QuestionRefusal> {
  if (!isUuidShaped(receiptId)) return 'not_found';
  const receipt = await db.query.receipts.findFirst({ where: eq(receipts.id, receiptId), columns: { id: true, warehouseId: true } });
  if (!receipt || !(await mayReadReceipt(actor, receipt))) return 'not_found';
  const read = await receiptRefileFacts(receiptId);
  if (!read) return 'not_found';
  if (!mayMarkTaxRefund(actor, { ...read.facts, status: read.status, voided: read.voided })) return 'not_allowed';
  const [row] = await questionRows({ receiptIds: [receiptId], now: new Date() });
  return row ?? 'server_behind';
}

export async function askCard(actor: AskActor, receiptId: string): Promise<Out> {
  const row = await rowFor(actor, receiptId);
  return typeof row === 'string' ? { ok: false, error: row } : { ok: true, view: askViewOf(row) };
}

/** `decide` sees what stands now — a toggled mark is taken off by the same button. */
export async function writeAskAnswer(
  actor: AskActor,
  receiptId: string,
  decide: (now: AskView) => { goods?: string; customs?: 'ours' | 'client'; tax?: 'yes' | 'no'; special?: string[] | null },
): Promise<Out> {
  const row = await rowFor(actor, receiptId);
  if (typeof row === 'string') return { ok: false, error: row };
  const patch = decide(askViewOf(row));
  try {
    await answerQuestions(
      receiptId,
      { ...patch, special: patch.special && patch.special.filter((kind): kind is SpecialKind => (SPECIAL_KINDS as readonly string[]).includes(kind)) },
      { actor },
    );
  } catch (err) {
    if (err instanceof QuestionError) return { ok: false, error: err.code };
    throw err;
  }
  return askCard(actor, receiptId);
}

/** «✅ Invoys» / «❌ Invoys emas» under the file the client sent (0183). */
export async function settleAskInvoice(actor: AskActor, receiptId: string, accept: boolean): Promise<Out> {
  const row = await rowFor(actor, receiptId);
  if (typeof row === 'string') return { ok: false, error: row };
  try {
    await settleInvoiceOffer(receiptId, accept, { actor });
  } catch (err) {
    if (err instanceof QuestionError) return { ok: false, error: err.code };
    throw err;
  }
  return askCard(actor, receiptId);
}

/** «⏳ So'radim, mijoz javob bermadi» (0184). */
export async function markAskWaiting(actor: AskActor, receiptId: string): Promise<Out> {
  const row = await rowFor(actor, receiptId);
  if (typeof row === 'string') return { ok: false, error: row };
  try {
    await markAsked(receiptId, { actor });
  } catch (err) {
    if (err instanceof QuestionError) return { ok: false, error: err.code };
    throw err;
  }
  return askCard(actor, receiptId);
}
