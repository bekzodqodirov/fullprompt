import { sql, type SQL } from 'drizzle-orm';
import { clients, receiptLots, receipts } from '../../platform/db/schema';
import { withoutLabelCount } from '../../platform/text/label-count';
import { tarkibLineMatchSql } from '../receipts/lot-name';
import { taxRefundSql } from '../receipts/tax-refund-sql';
import { likeNeedle } from '../search/query';

/**
 * What the /stock search box matches — ONE predicate, read by the screen AND
 * by its XLSX (#513): client code, the two product names and the unclaimed
 * marking, with the wildcards escaped like every other search box
 * (`likeNeedle`). The marking is where a factory's own text code lives
 * (numbers, a name, letters — DECISIONS #1224), so a fragment of it finds
 * the lot. The parentheses stay: the caller ANDs this onto its scope.
 *
 * Since 2026-11-10 the row's Russian name is the tarkib's while one stands
 * («Клавиатура +2», `receipts/lot-name.ts`), so the box also finds a lot by
 * ANY line of its tarkib — «мышь» is the second line and no stored name —
 * and a label copied off a row is searched without its count: no stored
 * name and no line says «+2». The lot's own stored names still match (the
 * word on the sticker must go on finding the carton).
 *
 * The caller joins `receipts`, `receipt_lots` and (LEFT) `clients`.
 */
export function stockTextWhere(q: string): SQL {
  const like = likeNeedle(withoutLabelCount(q));
  const text = sql`${clients.clientCode} ILIKE ${like} OR ${receiptLots.productNameZh} ILIKE ${like} OR ${receiptLots.productNameRu} ILIKE ${like} OR ${tarkibLineMatchSql(sql`${receiptLots}`, like)} OR ${receipts.unclaimedMarking} ILIKE ${like}`;
  return sql`(${text})`;
}

/**
 * «🧾 Tax refund» on /stock (0153, docs/TAX-REFUND-BITIMSIZ.md §J4): `?tr=1`
 * shows only the cargo of tax-refund prixods. ONE reading for the screen AND
 * its XLSX (#513), so the file is the screen: `'1'` and nothing else (#514 —
 * any other value is dropped, never bound), and dropped as well on a server
 * whose migration has not landed (`ready` = the mark's probe, asked by the
 * caller), where the screen draws no filter at all (§J1).
 */
export function readTaxRefundFilter(raw: string | null | undefined, ready: boolean): boolean {
  return ready && raw === '1';
}

/**
 * The row is a tax-refund prixod's — the sentence (`taxRefundSql`, a voided
 * prixod never) over `receipt_lots.receipt_id`, the column a statement
 * grouped per lot may name (§J2: `receipts.id` there is a 42803). ONE
 * fragment for the screen's rows, its Σ and chip counts, and the XLSX: as a
 * WHERE under `?tr=1`, as the chip and the sheet's column otherwise. The
 * caller joins `receipt_lots` (by that name) and has asked the probe. Raw text,
 * never `${receiptLots.receiptId}`: in a single-table select drizzle names the
 * column bare, and a bare `receipt_id` inside the sentence's subquery binds to
 * the subquery's own table (#128).
 */
export function stockTaxRefundSql(): SQL {
  return taxRefundSql(sql`receipt_lots.receipt_id`);
}
