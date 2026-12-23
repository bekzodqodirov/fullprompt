import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { batches } from '@/modules/platform/db/schema';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { getActor } from '@/modules/platform/rbac/authorize';
import { inScope } from '@/modules/platform/rbac/scope';
import { BackLink } from '@/components/back-link';
import { TruckName } from '@/components/truck-name';
import { truckRoadWords } from '@/components/truck-road';
import { batchTabHref, mayOpenBatchCard } from '@/modules/wms/batches/card-door';
import { reroutedAwayFor } from '@/modules/wms/batches/reroute';
import { incomingTrucks } from '@/modules/wms/issue/incoming';
import { mayCountAccept } from '@/modules/wms/scanning/count-door';
import { countAcceptPanel } from '@/modules/wms/scanning/count-accept';
import { issuingWarehouse } from '@/modules/wms/warehouses/issuing';
import { truckOnRoadRow } from '@/modules/wms/tracking/on-road';
import { TruckCount } from './truck-count';

/**
 * «Mashinani sanab qabul qilish» (docs/YUK-BERISH.md §5, his 6a): the keeper
 * counts in a truck that came to HIS warehouse and hands it out at once,
 * without waiting for the office. The door on the page is the press's own —
 * without it an Andijan truck's whole manifest was one address away.
 */
export default async function TruckCountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { id } = await params;
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!isUuidShaped(id)) notFound();
  const batch = await db.query.batches.findFirst({ where: eq(batches.id, id) });
  if (!batch) notFound();
  const t = await getTranslations('issue');
  const ta = await getTranslations('issue.accept');
  const tn = await getTranslations('nav');
  const dest = await issuingWarehouse(batch.destWarehouseId);
  if (!dest || !mayCountAccept(actor, dest)) {
    // Taken from this warehouse while the link sat on a phone: said, not a 404.
    const away = await reroutedAwayFor(actor, 'scan.unload', batch);
    if (!away) notFound();
    const tu = await getTranslations('unloading');
    return (
      <div className="mx-auto max-w-lg space-y-3">
        <BackLink href="/" label={tn('home')} />
        <p role="alert" className="rounded-lg bg-bad/10 p-3 text-sm font-semibold text-bad">
          {tu('batchRerouted', { to: away.toCode })}
        </p>
      </div>
    );
  }

  const open = batch.status === 'in_transit' || batch.status === 'arrived';
  const panel = open ? await countAcceptPanel(id) : { lots: [], crates: [], readAt: 0 };
  // The counter's own judgement of «can it be in the yard» — one list, one answer.
  const listed = open && batch.status === 'in_transit' ? await incomingTrucks(batch.destWarehouseId) : [];
  const near = listed.find((truck) => truck.id === id)?.near ?? true;
  const row = near ? null : await truckOnRoadRow(id).catch(() => null);
  const place = row ? (await truckRoadWords()).word(row) : null;
  const { q } = await searchParams;
  // Back to where the truck was pressed: the main screen's list, or the
  // counter, whose search is the one door that carries the customer's code.
  const back = q ? { href: '/issue', label: t('title') } : { href: '/', label: tn('home') };

  return (
    <div className="mx-auto max-w-lg space-y-3 md:max-w-3xl">
      <BackLink {...back} />
      <div>
        <h1 className="text-xl font-bold">🚚 {ta('title')}</h1>
        <p className="font-mono text-lg font-extrabold text-brand-700" data-testid="truck-count-name">
          <TruckName code={batch.code} plate={batch.vehiclePlate} />
        </p>
      </div>
      {/* Mounted whatever the truck's state: the press that empties it also
          makes this page «closed», and a page that swaps itself then takes
          the «✅ to'liq qabul qilindi» with it (DECISIONS #1865's trap). */}
      <TruckCount
        open={open}
        batchId={id}
        destWarehouseId={batch.destWarehouseId}
        truck={{ code: batch.code, plate: batch.vehiclePlate }}
        inTransit={batch.status === 'in_transit'}
        far={near ? null : { place }}
        closeHref={
          actor.permissions.has('receipts.void') && inScope(actor, batch.destWarehouseId) && mayOpenBatchCard(actor, batch)
            ? batchTabHref(id, 'yuklash')
            : null
        }
        readAt={panel.readAt}
        initialQuery={(q ?? '').trim().slice(0, 80)}
        lots={panel.lots.map((lot) => ({
          lotId: lot.lotId,
          label: lot.label,
          sub: lot.sub,
          zh: lot.product,
          ru: lot.productRu,
          departed: lot.departed,
          arrived: lot.arrived,
          awaiting: lot.awaiting,
        }))}
        crates={panel.crates}
      />
      <Link href={back.href} className="btn-secondary w-full">
        ← {back.label}
      </Link>
    </div>
  );
}
