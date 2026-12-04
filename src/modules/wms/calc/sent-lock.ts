import { sql, type SQL } from 'drizzle-orm';

/**
 * «🧮 Hisoblatishga yuborish» (0153, docs/TAX-REFUND-BITIMSIZ.md §J9) — the
 * ONE lock every press on a client's cargo takes, in each of its writing
 * transactions: the move onto a deal (`linkReceipt`'s `hisob` guard) and the
 * job (`openCalcRequest` with `sentFromReceiptId`).
 *
 * Keyed on the CLIENT, not the prixod or the deal, because what must not
 * happen twice is client-shaped: one prixod sent by two people at once, two
 * of his prixods sent onto one deal, and his second job opened while the first
 * stands on another card (J0.6 — the page offers only «🔗 Faqat biriktirish»
 * then). The review of the fixes reproduced all three with a prixod-keyed lock.
 * An advisory transaction lock takes no row, so it sits ahead of each
 * function's own row order without crossing it.
 */
export const HISOB_CLIENT_LOCK = 'calc-sent-client:';

export function hisobClientLockSql(clientId: string): SQL {
  return sql`SELECT pg_advisory_xact_lock(hashtext(${HISOB_CLIENT_LOCK} || ${clientId}::text))`;
}
