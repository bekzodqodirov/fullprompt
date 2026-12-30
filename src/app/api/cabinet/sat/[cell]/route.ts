import { authenticateCabinet, initDataFrom } from '@/modules/wms/client-cabinet/miniapp';
import { parseCell } from '@/modules/wms/satellite/cells';
import { onCorridor } from '@/modules/wms/satellite/corridor';
import { CELL_TYPE, cellPart } from '@/modules/wms/satellite/service';

/**
 * The ground under a truck, for the customer's map: `?part=h` is its heights.
 *
 * It is a picture of the earth and nobody's secret; the signed chat is asked
 * for because the first request for a cell makes the server work, and
 * `onCorridor` because the address comes from a phone.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ cell: string }> }) {
  const auth = await authenticateCabinet(initDataFrom(request));
  if (!auth.ok) return new Response(auth.reason, { status: auth.status });
  const cell = parseCell((await params).cell);
  if (!cell || !onCorridor(cell)) return new Response('Not found', { status: 404 });
  const part = new URL(request.url).searchParams.get('part') === 'h' ? 'heights' : 'image';
  const body = await cellPart(cell, part);
  if (!body) return new Response('Not now', { status: 503, headers: { 'cache-control': 'no-store' } });
  return new Response(new Uint8Array(body), {
    headers: { 'content-type': CELL_TYPE[part], 'cache-control': 'private, max-age=2592000, immutable' },
  });
}
