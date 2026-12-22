import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { batches, boxes, clients, receiptLots, receipts, warehouses } from '../../platform/db/schema';
import { trucksOnRoadRows } from '../tracking/on-road';
import type { TruckRow } from '../tracking/on-road-state';
import { zoneOfWarehouse } from '../tracking/place';

/**
 * Trucks heading for this warehouse whose cargo nobody has accepted yet
 * (docs/YUK-BERISH.md §3.2, §5; his 6a). A customer standing at the counter
 * whose cartons are still ON such a truck was told «nothing here» — so every
 * truck names its owners, and the search finds them (judge K4).
 *
 * `near` splits the trucks that can be in the yard from the ones the system
 * places on the road: ten rows of lorries still in China above the first
 * customer would be pressed by mistake, and an accepted carton is never sent
 * back (judge K5). It is a sorting of the screen, not a refusal: the place is
 * an ESTIMATE, a truck may stand at the gate with nobody having pressed its
 * pins, and the page then asks in words.
 */
export interface IncomingOwner {
  /** null = unclaimed cargo, `code` is its marking. */
  clientId: string | null;
  code: string;
  name: string;
  phones: string[];
  n: number;
}

export interface IncomingTruck {
  id: string;
  code: string;
  plate: string | null;
  status: 'in_transit' | 'arrived';
  departedAt: string | null;
  /** Cartons still aboard as far as the books know. */
  awaiting: number;
  near: boolean;
  owners: IncomingOwner[];
}

/** Can this truck be standing in the yard, by what the system knows? Unknown answers yes. */
export function truckIsNear(
  row: Pick<TruckRow, 'status' | 'kind' | 'zone' | 'atGate' | 'queue'> | undefined,
  destZone: ReturnType<typeof zoneOfWarehouse>,
): boolean {
  if (!row || row.status === 'arrived' || row.atGate) return true;
  if (row.queue) return false;
  // Overdue, or a road with no modelled time: nothing says it is NOT here.
  if (row.kind !== 'on_road' || row.zone === null) return true;
  return row.zone === destZone;
}

export async function incomingTrucks(warehouseId: string): Promise<IncomingTruck[]> {
  const rows = await db
    .select({
      id: batches.id,
      code: batches.code,
      plate: batches.vehiclePlate,
      status: batches.status,
      departedAt: batches.departedAt,
      clientId: receipts.clientId,
      clientCode: clients.clientCode,
      clientName: clients.name,
      clientPhones: clients.phones,
      marking: receipts.unclaimedMarking,
      n: sql<number>`count(*)::int`,
    })
    .from(batches)
    .innerJoin(boxes, and(eq(boxes.currentBatchId, batches.id), eq(boxes.status, 'in_transit')))
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    // A closed truck with cartons still marked missing carries them too, and
    // every count on it is refused: only trucks a count can still open.
    .where(and(eq(batches.destWarehouseId, warehouseId), inArray(batches.status, ['in_transit', 'arrived'])))
    .groupBy(batches.id, receipts.clientId, clients.clientCode, clients.name, clients.phones, receipts.unclaimedMarking)
    .orderBy(batches.code);
  if (rows.length === 0) return [];
  const [dest] = await db
    .select({ country: warehouses.country, type: warehouses.type })
    .from(warehouses)
    .where(eq(warehouses.id, warehouseId));
  const destZone = zoneOfWarehouse(dest?.country, dest?.type);
  // The place is a sorting aid: a fault in it must not hide a truck.
  const places = await trucksOnRoadRows([...new Set(rows.map((row) => row.id))]).catch((err: unknown) => {
    console.error('[issue] truck places could not be read', err);
    return new Map<string, TruckRow>();
  });

  const trucks = new Map<string, IncomingTruck>();
  for (const row of rows) {
    const truck = trucks.get(row.id) ?? {
      id: row.id,
      code: row.code,
      plate: row.plate,
      status: row.status as IncomingTruck['status'],
      departedAt: row.departedAt?.toISOString() ?? null,
      awaiting: 0,
      near: truckIsNear(places.get(row.id), destZone),
      owners: [],
    };
    truck.awaiting += Number(row.n);
    truck.owners.push({
      clientId: row.clientId,
      code: row.clientCode ?? row.marking ?? '—',
      name: row.clientName ?? '',
      phones: Array.isArray(row.clientPhones) ? row.clientPhones.filter((p): p is string => typeof p === 'string') : [],
      n: Number(row.n),
    });
    trucks.set(row.id, truck);
  }
  // The one being emptied first, then the ones in the yard, oldest departure first.
  return [...trucks.values()].sort(
    (a, b) =>
      Number(b.status === 'arrived') - Number(a.status === 'arrived') ||
      Number(b.near) - Number(a.near) ||
      (a.departedAt ?? '').localeCompare(b.departedAt ?? '') ||
      a.code.localeCompare(b.code),
  );
}
