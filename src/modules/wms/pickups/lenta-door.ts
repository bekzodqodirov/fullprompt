import { inScope } from '../../platform/rbac/scope';
import { mayOpenBatchLenta, mayWriteBatchLenta } from '../batches/card-door';
import { mayReadPickup } from './service';

type TripReader = Parameters<typeof mayReadPickup>[0];

/**
 * «Lenta» of a factory trip (docs/PARTIYA-LENTA.md): the truck's own answer — the office and the warehouse the cargo
 * comes to, never a seller — on top of the trip card's door. The list's door is company-wide, so a warehouse's person
 * holding a cost grant is asked about THIS trip's destination too.
 */
export function mayOpenPickupLenta(actor: TripReader, destWarehouseId: string): boolean {
  return mayReadPickup(actor, destWarehouseId) && inScope(actor, destWarehouseId) && mayOpenBatchLenta(actor);
}

export function mayWritePickupLenta(actor: TripReader, destWarehouseId: string): boolean {
  return mayOpenPickupLenta(actor, destWarehouseId) && mayWriteBatchLenta(actor);
}
