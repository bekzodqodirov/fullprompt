import { z } from 'zod';
import { AuthError, authorize } from '@/modules/platform/rbac/authorize';
import { json } from '@/modules/platform/http/json';
import { db } from '@/modules/platform/db/client';
import { counterBoxes, counterFacts } from '@/modules/wms/issue/counter';
import { IssueError, whatThePressDid } from '@/modules/wms/issue/service';

const querySchema = z.object({
  warehouseId: z.string().uuid(),
  clientIds: z.array(z.string().uuid()).min(1).max(200),
  /** A press this phone got no answer to, and the codes it was sent for. */
  press: z.string().uuid().nullable(),
  party: z.array(z.string().uuid()).max(200),
});

/**
 * One person at the counter: `?warehouseId=…&clientIds=a,b`. With `karobka=1`
 * — the numbered cartons instead, asked only when somebody opens the scanner.
 * With `press=…&party=…` — also what that press wrote, so a phone that lost the
 * answer learns it by looking, not by pressing again (review KEEP-7).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = querySchema.safeParse({
    warehouseId: url.searchParams.get('warehouseId'),
    clientIds: (url.searchParams.get('clientIds') ?? '').split(',').filter(Boolean),
    press: url.searchParams.get('press'),
    party: (url.searchParams.get('party') ?? '').split(',').filter(Boolean),
  });
  if (!query.success) return Response.json({ error: 'validation' }, { status: 400 });
  const { warehouseId, clientIds, press, party } = query.data;
  try {
    await authorize('scan.issue', { warehouseId });
  } catch (err) {
    if (err instanceof AuthError) return Response.json({ error: 'forbidden' }, { status: 403 });
    throw err;
  }
  const headers = { 'Cache-Control': 'private, no-store' };
  if (url.searchParams.get('karobka') === '1') {
    return json(request, { boxes: await counterBoxes(warehouseId, clientIds) }, { headers });
  }
  const [facts, wrote] = await Promise.all([
    counterFacts(warehouseId, clientIds),
    press && party.length > 0
      ? whatThePressDid(db, { pressId: press, warehouseId, party }).catch((err: unknown) => {
          if (err instanceof IssueError) return [];
          throw err;
        })
      : Promise.resolve([]),
  ]);
  return json(request, { ...facts, wrote: wrote.filter((group) => group.boxes > 0) }, { headers });
}
