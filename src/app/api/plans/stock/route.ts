import { z } from 'zod';
import { AuthError, authorize } from '@/modules/platform/rbac/authorize';
import { json } from '@/modules/platform/http/json';
import { logger } from '@/modules/platform/logger';
import { plannableStock, roadStock, withRoad } from '@/modules/wms/planning/stock';
import { planRoadReady } from '@/modules/wms/planning/road';
import { openFactoryTrips, planFactoryReady } from '@/modules/wms/planning/factory';
import { owesByReceipt } from '@/modules/wms/planning/readiness';
import { db } from '@/modules/platform/db/client';

const querySchema = z.object({ warehouseId: z.string().uuid() });

/**
 * Plannable stock at a warehouse — the plan editor's list. The question
 * itself lives in `plannableStock`; this handler is the door.
 *
 * `road=1` («🚚 Yo'ldagi yuklar ham», docs/YOLDAGI-YUK.md §4) adds the cargo
 * still on a truck bound here, merged into the one list, and the factory trips
 * heading here. The road half runs in its own catch: when it fails the shelf
 * list still arrives and says so (`roadFailed`), because the shelf list is the
 * screen the owner named. `roadOn` is whether this server has the road at all
 * — the editor draws the checkbox only then.
 *
 * Factory cargo (0156, docs/ZAVOD-PLANDA.md) is a third half with its own
 * catch: `factory` = the open trips heading here whose loads a plan may take,
 * sent whether or not the road is asked for; `factoryOn` = this server can
 * take them, and then the road's read-only `factoryTrips` is not sent beside
 * them (one cargo in two lists would read as two).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = querySchema.safeParse({ warehouseId: url.searchParams.get('warehouseId') });
  if (!query.success) return Response.json({ error: 'validation' }, { status: 400 });
  try {
    await authorize('plans.manage', { warehouseId: query.data.warehouseId });
  } catch (err) {
    if (err instanceof AuthError) return Response.json({ error: 'forbidden' }, { status: 403 });
    throw err;
  }

  // Compressed + tagged (round 110): the plan editor re-reads a whole
  // warehouse's loadable stock every time it opens or the origin changes,
  // and it is the screen the owner named — «planlarni yuklayotgan paytda».
  const stock = await plannableStock(query.data.warehouseId);
  const [road, factory] = await Promise.all([
    planRoadReady(),
    factoryHalf(query.data.warehouseId),
  ]);
  if (!road.on || url.searchParams.get('road') !== '1') {
    return json(request, { ...stock, ...factory, ...(await readyHalf(stock)), roadOn: road.on });
  }
  try {
    const onRoad = await roadStock(query.data.warehouseId);
    const lots = withRoad(stock.lots, onRoad.lots);
    return json(request, {
      ...stock,
      ...factory,
      ...(await readyHalf({ lots, crates: stock.crates })),
      lots,
      roadOn: true,
      road: true,
      ...(factory.factoryOn ? {} : { factoryTrips: onRoad.factoryTrips }),
    });
  } catch (err) {
    logger.error({ err, warehouseId: query.data.warehouseId }, '[plan-road] road half failed');
    return json(request, { ...stock, ...factory, ...(await readyHalf(stock)), roadOn: true, roadFailed: true });
  }
}

/** What each prixod on the list still owes before «Tayyor» — keyed by prixod, the unready ones only. */
async function readyHalf(stock: { lots: readonly { receiptId?: string }[]; crates: readonly { receiptIds: string[] }[] }) {
  const ids = [...stock.lots.flatMap((lot) => lot.receiptId ?? []), ...stock.crates.flatMap((crate) => crate.receiptIds)];
  return { owes: Object.fromEntries(await owesByReceipt(ids)) };
}

/** The factory half of the answer — never the reason the shelf list fails. */
async function factoryHalf(warehouseId: string) {
  const on = await planFactoryReady();
  if (!on.on) return { factoryOn: false as const };
  try {
    return { factoryOn: true as const, factory: await openFactoryTrips(db, on, warehouseId) };
  } catch (err) {
    logger.error({ err, warehouseId }, '[plan-factory] factory half failed');
    return { factoryOn: true as const, factoryFailed: true };
  }
}
