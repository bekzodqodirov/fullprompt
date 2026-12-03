import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../platform/db/client';
import { deals, dealStages } from '../../platform/db/schema';
import type { ReceiptDealState } from '../../platform/notifications/receipt-arrival';
import { ownDealOf } from '../finance/truck-deal';

/**
 * A prixod's deal, as its seller is told about it — decided ONCE, on the
 * transaction that writes the fact (docs/PRIXOD-XABARI.md §C.2).
 *
 * Two readers used to derive this separately and could disagree: the
 * `ReceiptConfirmed` event («bitimga biriktirilmagan» / «bitimi yo‘q») and
 * price control (attach / price / compare). Now the confirm asks here, puts
 * the answer on the event and HANDS it to price control — which is what lets
 * the seller's two messages be one.
 *
 * «The prixod's deal» is `ownDealOf`'s: a deal of ANOTHER client — left on
 * the row by a client correction, or posted by a stale form — is no deal of
 * this prixod's. It is never named to this client's seller and never
 * compared against.
 *
 * On the caller's own transaction handle; the pool is off-limits inside one
 * (#714).
 */
export interface ReceiptDeal {
  state: ReceiptDealState;
  /** The prixod's OWN deal — null when it has none. */
  dealId: string | null;
  dealCode: string | null;
  /** The client's open deals worth attaching to — only read when the prixod has no deal of its own. */
  openDealCodes: string[];
}

export async function receiptDealInTx(
  tx: Tx,
  input: { clientId: string; dealId: string | null },
): Promise<ReceiptDeal> {
  const [linked] = input.dealId
    ? await tx
        .select({ id: deals.id, code: deals.code, clientId: deals.clientId, quotedAmount: deals.quotedAmount })
        .from(deals)
        .where(eq(deals.id, input.dealId))
        .limit(1)
    : [];
  const own = linked && ownDealOf({ dealId: linked.id, dealClientId: linked.clientId }, input.clientId) ? linked : null;
  if (own) {
    // The AMOUNT decides, never «incomparable»: a deal priced at $4,000 with
    // no volume or weight on it is properly quoted (price control's own rule).
    return {
      state: own.quotedAmount === null ? 'unpriced' : 'priced',
      dealId: own.id,
      dealCode: own.code,
      openDealCodes: [],
    };
  }
  const open = await tx
    .select({ code: deals.code })
    .from(deals)
    .innerJoin(dealStages, eq(deals.stageId, dealStages.id))
    .where(
      and(
        eq(deals.clientId, input.clientId),
        eq(dealStages.kind, 'open'),
        // …and it must be something a person could ATTACH cargo to. An empty
        // deal is not: round 111 opens one automatically with every client
        // code, and round 107 already opens one on every won lead, so without
        // this the first arrival for nearly every new customer would read
        // «biriktiring» — pointing at a shell with no price — instead of
        // «narx qo'ying», and the seller who attached it would then have
        // silenced the alarm for good. A deal carries weight once somebody
        // has put a price or a goods list on it.
        // The table's own name as the alias — inside a correlated subquery
        // drizzle would render a bare `${deals.id}` against deal_lines and the
        // EXISTS would be true for every deal that has any line at all (#128).
        worthAttachingSql('deals'),
      ),
    )
    .limit(4);
  const openDealCodes = open.map((row) => row.code);
  return { state: openDealCodes.length > 0 ? 'attachable' : 'none', dealId: null, dealCode: null, openDealCodes };
}

/**
 * An open deal is «something a person could ATTACH cargo to» — it carries a
 * price or a goods list (the round-111 shell and round 107's won-lead deal do
 * not). The ONE spelling (0153): the confirm's `attachable` answer above, the
 * bitimsiz list's «🔗 Bitim biriktirish» and the send page's shell ranking all
 * ask it — never «has an open deal», which every client minted since round
 * 111 has (§J8).
 */
export function worthAttachingSql(dealAlias: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/i.test(dealAlias)) throw new Error(`worthAttachingSql: bad alias ${dealAlias}`);
  return sql.raw(
    `(${dealAlias}.quoted_amount IS NOT NULL OR EXISTS (SELECT 1 FROM deal_lines WHERE deal_lines.deal_id = ${dealAlias}.id))`,
  );
}

/**
 * `ownDealOf`'s SQL twin (0153, docs/TAX-REFUND-BITIMSIZ.md §J7): the deal row
 * `d` IS the prixod `r`'s own deal — the deal on its row AND a deal of the
 * prixod's own client. A deal a client correction left on the row is another
 * client's job and is no deal of this prixod's (`ownDealOf`'s sentence). ONE
 * spelling for the raw readers that take aliases; an integration test pins it
 * against `ownDealOf` (bitimsiz-state.integration.test.ts).
 */
export function ownDealSql(receiptAlias: string, dealAlias: string): SQL {
  for (const alias of [receiptAlias, dealAlias]) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`ownDealSql: bad alias ${alias}`);
  }
  return sql.raw(`(${dealAlias}.id = ${receiptAlias}.deal_id AND ${dealAlias}.client_id = ${receiptAlias}.client_id)`);
}

/**
 * Why a deal may not be BORN with this prixod — the three facts the new-deal
 * form reads when it draws «📦 Prixod N shu bitimga biriktiriladi» (0146):
 * the prixod is this client's, it is confirmed, and it stands on no deal of
 * its OWN (`ownDealOf`: a deal a client correction left on the row is another
 * client's, and the new deal replaces it).
 *
 * ONE rule, asked three times: by the form's page at render, by the create
 * action before the deal exists, and by `linkReceipt` under the prixod's row
 * lock. The page proved it minutes ago; a colleague may have filed the prixod
 * since, and without the second and third ask a stale form MOVED it — off the
 * deal somebody had just chosen, erasing a confirmed calculation link — with
 * nobody choosing that (the as-built review, CARD-3).
 */
export type BornWithRefusal = 'client_mismatch' | 'receipt_not_confirmed' | 'receipt_has_deal';

export function bornWithVerdict(
  row: { status: string; clientId: string | null; dealId: string | null; dealClientId: string | null },
  clientId: string,
): BornWithRefusal | null {
  if (!row.clientId || row.clientId !== clientId) return 'client_mismatch';
  if (row.status !== 'confirmed') return 'receipt_not_confirmed';
  if (ownDealOf({ dealId: row.dealId, dealClientId: row.dealClientId }, clientId)) return 'receipt_has_deal';
  return null;
}
