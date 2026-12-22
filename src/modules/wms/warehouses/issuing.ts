import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { warehouses } from '../../platform/db/schema';
import { warehouseScope, type ScopedActor } from '../../platform/rbac/scope';

/**
 * The one fact of a warehouse the keeper's count door asks
 * (`countAcceptDoorFor`): does it hand cargo to clients. Read fresh at every
 * press — a switch turned off on /admin/warehouses closes the door at once.
 */
export async function issuingWarehouse(id: string): Promise<{ id: string; issuesToClients: boolean } | null> {
  const [row] = await db
    .select({ id: warehouses.id, issuesToClients: warehouses.issuesToClients })
    .from(warehouses)
    .where(eq(warehouses.id, id));
  return row ?? null;
}

/** The warehouses this person can hand cargo out at — one list for the counter and its «Berilganlar». */
export async function issuingWarehousesOf(actor: ScopedActor): Promise<{ id: string; code: string; name: string }[]> {
  return db
    .select({ id: warehouses.id, code: warehouses.code, name: warehouses.name })
    .from(warehouses)
    .where(and(eq(warehouses.issuesToClients, true), eq(warehouses.active, true), warehouseScope(actor, warehouses.id)))
    .orderBy(asc(warehouses.code));
}
