import { eq } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { batches, clients, handovers } from '../../platform/db/schema';
import { documentFileName } from '../../platform/files/disposition';
import { truckNameParts } from '../../platform/text/truck-name';
import { OFFICE_TZ } from '../../platform/time/tashkent';
import { docDate } from './labels';

/**
 * A truck's document: «TAS-012 01A123BC invoys.xlsx». The code and the plate
 * by `truckNameParts` (a truck named by its plate says it once), without the
 * brackets the screens print: this is the form the owner approved for a FILE.
 */
export async function batchFileName(batchId: string | null, word: string, ext: string): Promise<string> {
  const batch = batchId
    ? await db.query.batches.findFirst({
        where: eq(batches.id, batchId),
        columns: { code: true, vehiclePlate: true },
      })
    : undefined;
  if (!batch) return documentFileName([word], ext);
  const truck = truckNameParts(batch.code, batch.vehiclePlate);
  return documentFileName([truck.code, truck.plate, word], ext);
}

/** «GS777 akt 22.12.2026.pdf» — the day as the act itself prints it. */
export async function handoverActFileName(handoverId: string): Promise<string> {
  const row = await db.query.handovers.findFirst({
    where: eq(handovers.id, handoverId),
    columns: { clientId: true, warehouseId: true, createdAt: true },
  });
  if (!row) return documentFileName(['akt'], 'pdf');
  const [code, warehouse] = await Promise.all([
    clientCodeOf(row.clientId),
    db.query.warehouses.findFirst({
      where: (w, { eq: is }) => is(w.id, row.warehouseId),
      columns: { timezone: true },
    }),
  ]);
  return documentFileName([code, 'akt', docDate(row.createdAt, warehouse?.timezone ?? OFFICE_TZ)], 'pdf');
}

/** The code a client's file is named by; null for unclaimed cargo. */
export async function clientCodeOf(clientId: string | null): Promise<string | null> {
  if (!clientId) return null;
  const client = await db.query.clients.findFirst({
    where: eq(clients.id, clientId),
    columns: { clientCode: true },
  });
  return client?.clientCode ?? null;
}
