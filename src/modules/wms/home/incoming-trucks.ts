import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { warehouses } from '../../platform/db/schema';
import type { Actor } from '../../platform/rbac/authorize';
import { incomingTrucks, type IncomingTruck } from '../issue/incoming';
import { mayCountAccept } from '../scanning/count-door';

/**
 * «Qabul qilinmagan mashinalar» on the keeper's MAIN screen (the owner,
 * 2026-12-22: «uni skladchilarni glavni ekranida bolish kerak … yuklarni usha
 * yerdan tushirib oladi»). Until then the list stood on the handover counter,
 * where a person looks for a CUSTOMER and not for a lorry.
 *
 * His own warehouses only. Each lorry carries the one door this person has to
 * it: the count where the count is his (`mayCountAccept`, the page's own
 * question), else the scanner's unloading, else none — a row that bounces is
 * worse than a row that only informs.
 */
export interface HomeTruck extends Pick<IncomingTruck, 'id' | 'code' | 'plate' | 'awaiting' | 'near'> {
  door: 'count' | 'scan' | null;
}
export interface HomeTruckGroup {
  warehouseId: string;
  warehouseCode: string;
  trucks: HomeTruck[];
}

export function truckDoorHref(truck: Pick<HomeTruck, 'id' | 'door'>): string | null {
  if (truck.door === 'count') return `/issue/mashina/${truck.id}`;
  if (truck.door === 'scan') return `/batches/${truck.id}/unload`;
  return null;
}

export async function homeIncomingTrucks(
  actor: Pick<Actor, 'permissions' | 'warehouseScoped' | 'warehouseIds'>,
): Promise<HomeTruckGroup[]> {
  // An unscoped person has no «his warehouse»: the board is their list.
  if (!actor.warehouseScoped || actor.warehouseIds.length === 0) return [];
  const mine = await db
    .select({ id: warehouses.id, code: warehouses.code, issuesToClients: warehouses.issuesToClients })
    .from(warehouses)
    .where(and(eq(warehouses.active, true), inArray(warehouses.id, [...actor.warehouseIds])))
    .orderBy(asc(warehouses.code));
  const groups: HomeTruckGroup[] = [];
  for (const wh of mine) {
    const door = mayCountAccept(actor, wh) ? 'count' : actor.permissions.has('scan.unload') ? 'scan' : null;
    const trucks = await incomingTrucks(wh.id);
    if (trucks.length === 0) continue;
    groups.push({
      warehouseId: wh.id,
      warehouseCode: wh.code,
      // The owners (names, phones) stay behind: the home screen draws none of them.
      trucks: trucks.map(({ id, code, plate, awaiting, near }) => ({ id, code, plate, awaiting, near, door })),
    });
  }
  return groups;
}
