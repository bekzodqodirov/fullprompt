import { moneyHidden } from '@/modules/platform/rbac/money-sight';
import { mayReadLedgers, type MoneyActor } from './scope';

/** The cheques panel on the payments register: the register page's own door (the VED does not see the kassa, Q19). */
export function mayReadClaims(actor: MoneyActor): boolean {
  return mayReadLedgers(actor) && !moneyHidden('kassa', actor.permissions);
}

/** «Topildi» / «Topilmadi» — whoever enters payments. */
export function mayDecideClaims(actor: MoneyActor): boolean {
  return actor.permissions.has('finance.manage') && mayReadClaims(actor);
}
