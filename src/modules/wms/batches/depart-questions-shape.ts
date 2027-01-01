import type { DocKind, DocLevel } from '../docrules/rule';

/**
 * The questions asked when a truck leaves China for abroad (the owner, 2026-12-26: «umumiy nechta qaysi invoicelarni
 * beryabsanmi deb soraydi … keyin tax refundlarni soraydi va barcha javoblarni yozib qo'yadi lentaga»), and what is
 * kept of the answers — import-free, for the browser, the action and the «Lenta» (docs/MIJOZ-INVOYSI.md §3).
 */
export interface DepartInvoice {
  /** The prixod the invoice stands on. */
  id: string;
  code: string;
  number: string | null;
  /** Its prixods riding this truck, and their cartons aboard. */
  prixods: number;
  boxes: number;
  hasFile: boolean;
  /** Its cargo that is NOT on this truck, one line per prixod and place («GS777 (YW-12): 10 📦 KA»). */
  away: string[];
}

export interface DepartQuestions {
  /** What the presser's screen showed: the press is judged against the same facts. */
  key: string;
  invoices: DepartInvoice[];
  taxRefund: { count: number; codes: string[] } | null;
  /** The papers nobody has answered for (docs/TOVAR-HUJJATLARI.md §5). */
  docs: { key: string; items: { kind: DocKind; level: DocLevel; codes: string[] }[]; /** Prohibited goods nobody cleared: an admin or a logist sends them, with a reason. */ ban: boolean; mayPass?: boolean; /** Goods with no TNVED code: nobody could say what they need. */ codeless?: string[] } | null;
}

/** As the browser posts them. */
export interface DepartAnswers {
  key: string;
  /** Invoice → handed over or not. */
  invoices: Record<string, boolean>;
  taxRefund: boolean | null;
  /** The papers are ready; «no» carries its reason. */
  docs?: boolean | null;
  docsNote?: string;
}

/** As the departure's audit row keeps them, and the «Lenta» reads them back. */
export interface DepartAnswersRecord {
  invoices: (Omit<DepartInvoice, 'id'> & { given: boolean })[];
  taxRefund: { given: boolean; count: number; codes: string[] } | null;
  docs?: { given: boolean; kinds: DocKind[]; note: string | null; codeless?: string[] };
}

export const DOCS_NOTE_MIN = 3;

/** The record, or null when a question has no answer or the screen showed other facts. */
export function answered(questions: DepartQuestions, answers: unknown): DepartAnswersRecord | null {
  const posted = (answers ?? {}) as Partial<DepartAnswers>;
  const given = (posted.invoices ?? {}) as Record<string, unknown>;
  if (posted.key !== questions.key) return null;
  if (questions.invoices.some((invoice) => typeof given[invoice.id] !== 'boolean')) return null;
  if (questions.taxRefund && typeof posted.taxRefund !== 'boolean') return null;
  const note = typeof posted.docsNote === 'string' ? posted.docsNote.trim().slice(0, 300) : '';
  if (questions.docs && (typeof posted.docs !== 'boolean' || ((!posted.docs || questions.docs.ban) && note.length < DOCS_NOTE_MIN))) return null;
  return {
    invoices: questions.invoices.map(({ id, ...invoice }) => ({ ...invoice, given: given[id] as boolean })),
    taxRefund: questions.taxRefund ? { ...questions.taxRefund, given: posted.taxRefund as boolean } : null,
    ...(questions.docs
      ? { docs: { given: posted.docs as boolean, kinds: questions.docs.items.map((item) => item.kind), note: note || null, ...(questions.docs.codeless?.length ? { codeless: questions.docs.codeless } : {}) } }
      : {}),
  };
}
