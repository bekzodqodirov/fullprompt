import { and, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { redirect } from 'next/navigation';
import { TruckName } from '@/components/truck-name';
import { getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import {
  batches,
  boxes,
  clients,
  receiptLots,
  receipts,
  warehouses,
} from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { basemapAvailable } from '@/modules/wms/tracking/basemap';
import { latestPositions } from '@/modules/wms/tracking/devices';
import { warehousePoint } from '@/modules/wms/tracking/warehouse-point';
import { truckFor } from '@/modules/wms/tracking/truck';
import { loadBorderHours } from '@/modules/wms/tracking/border-queue';
import { TrackingMap, type MapPickup, type MapTruck, type MapWarehouse } from './tracking-map';
import { mayReadPickups, pickupsForMap } from '@/modules/wms/pickups/service';
import { pickupTimeline } from '@/modules/wms/tracking/pickup-route';
import { AutoRefresh } from '@/components/auto-refresh';
import { PageHeader } from '@/components/ui/page';
import { inScope, warehouseScopeEither } from '@/modules/platform/rbac/scope';
import { mayReadBatches } from '@/modules/wms/batches/read-door';

export const dynamic = 'force-dynamic';

const STOCK_STATUSES = ['in_stock', 'planned', 'loading', 'ready_for_pickup'];

/**
 * Corridor map (owner's feature): warehouses with live stock + in-transit
 * trucks placed by the typical-timing simulation. Positions are computed
 * server-side per load — approximate by design, corrected by the manual
 * checkpoint pins on the batch card.
 */
export default async function MapPage({
  searchParams,
}: {
  searchParams: Promise<{ zr?: string; mijoz?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  // The trucks door, because this page IS the trucks plus every warehouse's
  // stock broken down by client code — the audit found it answering all of
  // that to any signed-in login. Round 91 scoped a seller's MONEY to his own
  // clients, never his cargo, and since 2026-11-18 the sellers are let in on
  // purpose (`batches.view`, his «sotuvchilarga … furalarga va skladlarni
  // korishga ruxsat», 1a: every client's cargo). A login with none of the
  // door's codes still goes home.
  if (!mayReadBatches(actor.permissions)) redirect('/');
  const t = await getTranslations('map');
  const { zr, mijoz } = await searchParams;

  // «🗺 Xaritada» from the staff bot (item 12): the same map narrowed to ONE
  // client's cargo — their stock in each warehouse and the trucks carrying
  // their boxes. A NARROWING only: nothing here is shown that the unfiltered
  // page would not show the same person. An unknown code is said, never
  // silently dropped into the whole company's map.
  const wanted = (mijoz ?? '').trim().toUpperCase();
  const [focusClient] = wanted
    ? await db
        .select({ id: clients.id, code: clients.clientCode, name: clients.name })
        .from(clients)
        .where(sql`upper(${clients.clientCode}) = ${wanted}`)
        .limit(1)
    : [];

  // Warehouses that exist on the corridor drawing, with per-client stock.
  // A warehouse is drawable when the OWNER typed its coordinates (round 100,
  // 9B) or when the built-in dictionary knows its code — db wins, because the
  // whole point of the column is correcting a dot the dictionary put in the
  // wrong place.
  const allWh = await db.select().from(warehouses);
  // A scoped operator's map is his own floor(s): the dots stay (geography is
  // not a secret) but the per-client stock is exactly what the stock screen
  // would refuse him, so it follows the stock screen's fence.
  const whRows = allWh.filter((w) => inScope(actor, w.id));
  const pointFor = (w: (typeof whRows)[number]) => warehousePoint(w);
  const mapped = whRows.filter((w) => pointFor(w) !== null);
  const stockRows = mapped.length
    ? await db
        .select({
          warehouseId: boxes.currentWarehouseId,
          clientCode: sql<string | null>`coalesce(${clients.clientCode}, ${receipts.unclaimedMarking})`,
          n: sql<number>`count(*)`,
        })
        .from(boxes)
        .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
        .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
        .leftJoin(clients, eq(receipts.clientId, clients.id))
        .where(
          and(
            inArray(boxes.status, STOCK_STATUSES),
            inArray(boxes.currentWarehouseId, mapped.map((w) => w.id)),
            focusClient ? eq(receipts.clientId, focusClient.id) : undefined,
          ),
        )
        .groupBy(boxes.currentWarehouseId, sql`coalesce(${clients.clientCode}, ${receipts.unclaimedMarking})`)
    : [];
  const stockByWh = new Map<string, { clientCode: string; n: number }[]>();
  for (const row of stockRows) {
    if (!row.warehouseId) continue;
    const list = stockByWh.get(row.warehouseId) ?? [];
    list.push({ clientCode: row.clientCode ?? '?', n: Number(row.n) });
    stockByWh.set(row.warehouseId, list);
  }
  const mapWarehouses: MapWarehouse[] = mapped.map((w) => {
    const stock = (stockByWh.get(w.id) ?? []).sort((a, b) => b.n - a.n);
    const point = pointFor(w)!;
    return {
      id: w.id,
      code: w.code,
      name: w.name,
      x: point.x,
      y: point.y,
      totalBoxes: stock.reduce((a, s) => a + s.n, 0),
      stock: stock.slice(0, 12),
    };
  });

  // In-transit trucks with contents (departed movements are ground truth).
  const origin = alias(warehouses, 'origin_wh');
  const dest = alias(warehouses, 'dest_wh');
  const transit = await db
    .select({
      batch: batches,
      originCode: origin.code,
      destCode: dest.code,
      originCountry: origin.country,
      destCountry: dest.country,
    })
    .from(batches)
    .innerJoin(origin, eq(batches.originWarehouseId, origin.id))
    .innerJoin(dest, eq(batches.destWarehouseId, dest.id))
    .where(
      and(
        eq(batches.status, 'in_transit'),
        // A truck between two countries is judged by its TWO ends — the rule
        // every batch reader states (wms/search, /transit, the documents).
        warehouseScopeEither(actor, batches.originWarehouseId, batches.destWarehouseId),
        // The client's boxes aboard NOW — the live pointer, which is what
        // «in transit» means on this page (round 100 5A's reading).
        focusClient
          ? sql`EXISTS (SELECT 1 FROM ${boxes} b
               JOIN ${receiptLots} l ON l.id = b.lot_id
               JOIN ${receipts} r ON r.id = l.receipt_id
              WHERE b.current_batch_id = ${batches.id}
                AND b.status = 'in_transit'
                AND r.client_id = ${focusClient.id})`
          : undefined,
      ),
    );

  // Real fixes from paired driver phones win over the schedule estimate
  // while they are fresh (owner's flow: Android streams, other phones don't).
  const fixes = await latestPositions(
    transit.map((t) => ({ id: t.batch.id, originCode: t.originCode, destCode: t.destCode, departedAt: t.batch.departedAt })),
  );
  // The typed border queues, once for every truck on the page (#432).
  const waits = await loadBorderHours();

  const trucks: MapTruck[] = [];
  // A truck on the road that nothing honest places is NAMED under the map
  // rather than drawn wrong or dropped: past its whole schedule with no pin
  // and no fix (drawn, it would sit on its destination warehouse and read
  // «arrived» — `TruckMarker.placed`), or on a road nobody modelled with no
  // phone (`truckFor` null). Either way «no trucks on the road» would be false.
  // Named with the plate beside the code (the owner, 2026-12-10): a truck
  // the map cannot place is looked for by the plate the driver is reached by.
  // The lorry LABELS on the canvas stay the bare code (design R5).
  const unplaced: { batchId: string; code: string; plate: string | null }[] = [];
  for (const { batch, ...ends } of transit) {
    const truck = await truckFor(batch, ends, waits, fixes.get(batch.id));
    if (truck?.placed) trucks.push(truck);
    else unplaced.push({ batchId: batch.id, code: batch.code, plate: batch.vehiclePlate });
  }

  // Factory trucks (0100) for whoever may open a pickup card — an estimate
  // like every other truck here, built from the same timeline the card uses.
  // Caught: the tables are minted this release (#472).
  // A factory trip carries no client's boxes yet, so a client's map has none.
  const mapPickups: MapPickup[] = !focusClient && mayReadPickups(actor.permissions)
    ? await pickupsForMap()
        .then((rows) =>
          rows.map(({ pickup, destCode, stops }) => {
            const timeline = pickupTimeline(
              stops.map((s) => ({
                point: [Number(s.factory.lon ?? 0), Number(s.factory.lat ?? 0)] as [number, number],
                collectedAt: s.collectedAt,
                leg: s.legPoints && s.legHours ? { points: s.legPoints, hours: s.legHours } : null,
              })),
            );
            return {
              id: pickup.id,
              code: pickup.code,
              // Beside the trip's code in its popup (2026-12-10, «zavod
              // reyslarida ham hudda shunday»); the lorry's label stays bare.
              plate: pickup.vehiclePlate,
              destCode,
              factories: stops
                .filter((s) => s.factory.lat !== null && s.factory.lon !== null)
                .map((s) => ({
                  name: s.factory.name,
                  x: Number(s.factory.lon),
                  y: Number(s.factory.lat),
                  collected: Boolean(s.collectedAt),
                })),
              timeline,
              boxes: stops.flatMap((s) => s.lines).reduce((a, l) => a + (l.driverBoxes ?? l.factoryBoxes), 0),
            };
          }),
        )
        // A trip whose first factory has no point has nowhere to be drawn.
        .then((list) => list.filter((p) => p.factories.length > 0))
        .catch(() => [])
    : [];
  const focusPickupId = zr && mapPickups.some((p) => p.id === zr) ? zr : null;

  return (
    <div className="mx-auto max-w-5xl space-y-3">
      <PageHeader icon="map" title={t('title')} />
      <p className="text-xs text-ink-500">{t('disclaimer')}</p>
      {wanted ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-sunken px-3 py-2 text-sm"
          data-testid="map-client-filter"
        >
          {focusClient ? (
            <span>
              {t('filterClient')}: <b className="font-mono">{focusClient.code}</b> · {focusClient.name}
            </span>
          ) : (
            <span className="text-warn">{t('filterMissing', { code: wanted })}</span>
          )}
          <a href="/map" className="ml-auto text-brand-700 underline">
            {t('filterClear')}
          </a>
        </div>
      ) : null}
      {/* The lorry moves without a reload (round 100, 9a): the page is
          force-dynamic, so a refresh recomputes every position server-side,
          and the Leaflet layer redraws its markers from the new props while
          the basemap and the user's zoom stay put. */}
      <AutoRefresh ms={60_000} />
      <TrackingMap
        // A retired warehouse is drawn only while cargo still stands in it
        // (the stock picker's rule, #987).
        warehouses={mapWarehouses.filter((w) =>
          // A client's map draws only where their cargo stands.
          focusClient
            ? w.totalBoxes > 0
            : allWh.find((row) => row.id === w.id)?.active !== false || w.totalBoxes > 0,
        )}
        trucks={trucks}
        pickups={mapPickups}
        focusPickupId={focusPickupId}
        clientCode={focusClient?.code ?? null}
        basemap={basemapAvailable()}
        unplacedCount={unplaced.length}
      />
      {unplaced.length > 0 && (
        <p data-testid="map-unplaced" className="text-sm text-ink-600">
          {t('unplaced')}{' '}
          {unplaced.map((tr, i) => (
            <TruckName
              key={tr.batchId}
              code={tr.code}
              plate={tr.plate}
              href={`/batches/${tr.batchId}`}
              lead={i > 0 ? ', ' : undefined}
              linkClassName="font-mono font-semibold text-brand-700 underline"
            />
          ))}
        </p>
      )}
    </div>
  );
}
