import { mayOpenBatchVed } from '../batches/card-door';
import { isHisPrixod, type RefileFacts } from '../deals/door';

/**
 * Who may tick and untick «🧾 Tax refund» on a prixod (0153, his 2b: «skladchi
 * qo‘ymaydi — logist / VED va sotuvchi, prixod kartasida»;
 * docs/TAX-REFUND-BITIMSIZ.md §J3).
 *
 * - THE OFFICE = the truck's papers door, `mayOpenBatchVed` (`ved.docs` — the
 *   VED makes the export papers — or `plans.manage` — the logist plans the
 *   truck), imported and never restated.
 * - THE PRIXOD'S OWN SELLER = `crm.leads` and `isHisPrixod` (the client's
 *   seller, the stamped seller, or the owner of the client's own deal it stands
 *   on) — the refile door's «his», without its office clause, which would let
 *   every `crm.leads.view_all` holder in.
 * - THE MALUMOTCHI = `receipts.ask` (0180, docs/PRIXOD-TARTIBI.md).
 * - NEVER a warehouse-scoped person, whatever else he holds — his 2b is about the
 *   warehouse exactly. Stated: a warehouse-scoped logist hears the reminder
 *   (`logistsForTruck`) and cannot tick.
 * - A confirmed, non-voided prixod only.
 *
 * Both directions through this one door. Pure: the service re-derives the
 * facts on the server (#514) and asks it again.
 */
export interface TaxRefundActor {
  id: string;
  permissions: { has(code: string): boolean };
  warehouseScoped: boolean;
}

export interface TaxRefundFacts extends RefileFacts {
  status: string;
  voided: boolean;
}

export function mayMarkTaxRefund(actor: TaxRefundActor, facts: TaxRefundFacts): boolean {
  if (facts.status !== 'confirmed' || facts.voided) return false;
  // The malumotchi (0180) asks for the clients no seller asks, and for a seller who is late. Before the warehouse rule:
  // the role may be given to somebody who already has another job, a keeper's included (the owner, 2027-01-01).
  if (actor.permissions.has('receipts.ask')) return true;
  if (actor.warehouseScoped) return false;
  if (mayOpenBatchVed(actor.permissions)) return true;
  return actor.permissions.has('crm.leads') && isHisPrixod(actor.id, facts);
}

/** The refusals the writer gives, in words every screen prints (`taxRefund.errors.*`, four bundles). */
export type TaxRefundRefusal = 'not_allowed' | 'not_found' | 'server_behind';

export const TAX_REFUND_REFUSALS: readonly TaxRefundRefusal[] = ['not_allowed', 'not_found', 'server_behind'];

export class TaxRefundError extends Error {
  constructor(public readonly code: TaxRefundRefusal) {
    super(code);
  }
}
