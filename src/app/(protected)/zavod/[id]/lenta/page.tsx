import { asc, and, eq, inArray } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { TruckName } from '@/components/truck-name';
import { PageHeader } from '@/components/ui/page';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { db } from '@/modules/platform/db/client';
import { attachments } from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { tripHistory, tripPapers } from '@/modules/wms/pickups/lenta';
import { mayOpenPickupLenta, mayWritePickupLenta } from '@/modules/wms/pickups/lenta-door';
import { loadPickup } from '@/modules/wms/pickups/service';
import { lentaShow, LentaView } from '../../../lenta/lenta-view';
import { TripTabs } from '../trip-tabs';

export const dynamic = 'force-dynamic';

/** «Lenta» of a factory trip — the truck's tab, for the road before the warehouse (docs/PARTIYA-LENTA.md). */
export default async function TripLentaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tur?: string }>;
}) {
  const { id } = await params;
  if (!isUuidShaped(id)) notFound();
  const show = lentaShow((await searchParams).tur);
  const actor = await getActor();
  if (!actor) redirect('/login');
  const trip = await loadPickup(id);
  if (!trip || !mayOpenPickupLenta(actor, trip.pickup.destWarehouseId)) notFound();
  const { pickup, dest, stops } = trip;

  const [t, tp, history, papers, stamps] = await Promise.all([
    getTranslations('batchLenta'),
    getTranslations('pickups'),
    show === 'note' ? [] : tripHistory(trip, actor),
    tripPapers(trip, actor),
    stops.length === 0
      ? []
      : db
          .select({
            id: attachments.id,
            fileName: attachments.fileName,
            contentType: attachments.contentType,
            kind: attachments.kind,
            stopId: attachments.entityId,
          })
          .from(attachments)
          .where(and(eq(attachments.entityType, 'pickup_stop'), inArray(attachments.entityId, stops.map((stop) => stop.id))))
          .orderBy(asc(attachments.createdAt)),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader
        icon="truck"
        title={<TruckName code={pickup.code} plate={pickup.vehiclePlate} className="font-mono" />}
        subtitle={`${tp(`status.${pickup.status}`)} · → ${dest.code}`}
        back={{ href: '/zavod', label: tp('title') }}
      />
      <TripTabs pickupId={id} destWarehouseId={pickup.destWarehouseId} active="lenta" />
      <LentaView
        owner={{ kind: 'pickup', id }}
        href={`/zavod/${id}/lenta`}
        actor={actor}
        canWrite={mayWritePickupLenta(actor, pickup.destWarehouseId)}
        show={show}
        history={history}
        words={{ noteHint: t('tripNoteHint'), files: t('tripFiles') }}
        folds={[
          {
            testId: 'lenta-stop-files',
            title: t('tripStopFiles'),
            groups: stops
              .map((stop) => ({
                id: stop.id,
                label: stop.factory.name,
                entityType: 'pickup_stop',
                files: stamps.filter((file) => file.stopId === stop.id),
              }))
              .filter((group) => group.files.length > 0),
          },
          {
            testId: 'lenta-receipt-files',
            title: t('tripReceiptFiles'),
            groups: papers.map((receipt) => ({
              id: receipt.id,
              label: `${receipt.owner} · ${receipt.number}`,
              href: `/receipts/${receipt.id}`,
              entityType: 'receipt',
              files: receipt.files,
            })),
          },
        ]}
      />
    </div>
  );
}
