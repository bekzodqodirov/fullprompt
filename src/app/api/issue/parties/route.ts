import { z } from 'zod';
import { AuthError, authorize } from '@/modules/platform/rbac/authorize';
import { json } from '@/modules/platform/http/json';
import { incomingTrucks } from '@/modules/wms/issue/incoming';
import { issueParties } from '@/modules/wms/issue/parties';
import { countAcceptDoorFor } from '@/modules/wms/scanning/count-door';
import { issuingWarehouse } from '@/modules/wms/warehouses/issuing';

const querySchema = z.object({ warehouseId: z.string().uuid() });

/**
 * The counter's whole warehouse (docs/YUK-BERISH.md §2): who is waiting, off
 * which truck, and which trucks nobody has accepted yet.
 *
 * Its own route rather than server-rendered with the page, because the
 * operator switches warehouse on the screen. The gate is the screen's own —
 * `scan.issue` AT this warehouse — which is also what keeps the phone numbers
 * where they belong: a uuid in the address bar cannot read another
 * warehouse's customers. Never cached: a number read from yesterday's copy is
 * a number somebody counts by (`sw.ts` keeps `/api/issue/` network-only too).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = querySchema.safeParse({ warehouseId: url.searchParams.get('warehouseId') });
  if (!query.success) return Response.json({ error: 'validation' }, { status: 400 });
  const { warehouseId } = query.data;
  let actor;
  try {
    actor = await authorize('scan.issue', { warehouseId });
  } catch (err) {
    if (err instanceof AuthError) return Response.json({ error: 'forbidden' }, { status: 403 });
    throw err;
  }
  const mayAccept = countAcceptDoorFor(actor, await issuingWarehouse(warehouseId)) !== null;
  const [shelf, incoming] = await Promise.all([issueParties(warehouseId), incomingTrucks(warehouseId)]);
  return json(request, { ...shelf, incoming, mayAccept, at: new Date().toISOString() }, { headers: { 'Cache-Control': 'private, no-store' } });
}
