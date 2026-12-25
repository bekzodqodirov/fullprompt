import { mayOpenBatchVed } from '../batches/card-door';
import type { TaxRefundActor } from './tax-refund-door';

/** Who moves a tax refund (0169, docs/TAX-REFUND-NAZORATI.md), who sends a truck past it, and every refusal. Pure. */

export type TrackRefusal =
  | 'not_allowed'
  | 'not_found'
  | 'server_behind'
  | 'validation'
  | 'factory_required'
  | 'no_group'
  | 'no_agent'
  | 'reason_required'
  | 'changed';

export class TrackError extends Error {
  constructor(public readonly code: TrackRefusal) {
    super(code);
  }
}

/** His 4 a+b — he or the logist; the VED makes the papers. Never the warehouse. */
export function mayMoveTrack(actor: Pick<TaxRefundActor, 'permissions' | 'warehouseScoped'>): boolean {
  return !actor.warehouseScoped && mayOpenBatchVed(actor.permissions);
}

/**
 * Who may send a truck past the rule with a typed reason (his 6a «faqat
 * ruxsatli odam»): whoever plans the company's trucks. The keeper who loads it
 * may press «Jo‘natish», and is told whom to ask.
 */
export function mayOverrideTrackGate(actor: Pick<TaxRefundActor, 'permissions' | 'warehouseScoped'>): boolean {
  return !actor.warehouseScoped && actor.permissions.has('plans.manage');
}
