import { inCheckFilter, type CheckFilter, type LotCheckState } from '../receipts/lot-check-face';

/**
 * The plan editor's two RENDER-ONLY filters (docs/YUK-TEKSHIRUV.md §6 and
 * docs/TAX-REFUND-BITIMSIZ.md §J4) in ONE rule, for lots and crates alike:
 * a row is drawn when it passes the check filter AND, while «🧾 Tax refund» is
 * pressed, carries the mark. Pure and import-free of the database: the editor
 * is a client component, and a test asks the rule itself (#166).
 *
 * Render-only means a filter narrows what is DRAWN, never the picks or the Σ —
 * so a ticked row a filter hides must be said (`filterActive` decides when the
 * editor counts them: whenever ANY filter is on, never only the check's).
 */
export interface EditorFilterRow {
  /** The row's check state — a crate's is its members' (the editor's `crateCheck`). */
  check: LotCheckState | undefined;
  /** The lot's prixod is tax refund; for a crate, any lot inside is. */
  tr: boolean;
}

export interface EditorFilter {
  check: CheckFilter | 'all';
  trOnly: boolean;
}

export function editorRowShown(row: EditorFilterRow, filter: EditorFilter, askable: boolean): boolean {
  if (filter.check !== 'all' && !inCheckFilter(filter.check, row.check, askable)) return false;
  return !filter.trOnly || row.tr;
}

/** Is any filter narrowing the list — the moment a hidden pick must be said. */
export function filterActive(filter: EditorFilter): boolean {
  return filter.check !== 'all' || filter.trOnly;
}
