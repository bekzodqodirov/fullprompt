import { and, asc, eq, sql } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import {
  boxMovements,
  boxes,
  clients,
  receiptLots,
  receipts,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { boxLandedCost } from '@/modules/wms/costing/service';
import { BoxStatusActions } from './status-actions';
import { BackLink } from '@/components/back-link';
import { CustomFieldsPanel } from '@/components/custom-fields-panel';
import { PrintLabels } from '@/components/print-labels';
import { inScope, warehouseScope } from '@/modules/platform/rbac/scope';
import { qrlessBoxSql } from '@/modules/wms/labels/qrless-sql';
import { printableStatuses } from '@/modules/wms/labels/qrless';
import { QrlessChip } from '@/components/qrless-chip';
import { moneyHidden } from '@/modules/platform/rbac/money-sight';
import { mayOpenBoxCard } from '@/modules/wms/boxes/road-loss';
import { lotNamesShownFor } from '@/modules/wms/receipts/lot-name';
import { truckName } from '@/modules/platform/text/truck-name';
import { goodsPairText } from '@/modules/platform/text/goods-pair';

/** Box card: identity + full movement timeline (spec 5.5 / §10). */
export default async function BoxPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const { id } = await params;

  const box = await db.query.boxes.findFirst({ where: eq(boxes.id, id) });
  if (!box) notFound();
  const t = await getTranslations('stock');
  const tReceipts = await getTranslations('receipts');
  const format = await getFormatter();

  const lot = (await db.query.receiptLots.findFirst({ where: eq(receiptLots.id, box.lotId) }))!;
  // The Russian name as the lists show it (the owner's items 3-4,
  // 2026-11-10): a standing tarkib's «first +N», else the lot's own.
  const shown = (await lotNamesShownFor([lot.id])).get(lot.id);
  const receipt = (await db.query.receipts.findFirst({ where: eq(receipts.id, lot.receiptId) }))!;
  // Where it IS, or where it came from — or, lost on the road, the truck it
  // was lost from (U38): the rule lives beside the one that names the truck.
  if (!(await mayOpenBoxCard(actor, box, receipt.warehouseId))) {
    notFound();
  }
  const client = receipt.clientId
    ? await db.query.clients.findFirst({ where: eq(clients.id, receipt.clientId) })
    : null;
  const wh = box.currentWarehouseId
    ? await db.query.warehouses.findFirst({ where: eq(warehouses.id, box.currentWarehouseId) })
    : null;

  // A carton lost ON THE ROAD stands in no warehouse, so bringing it back has
  // to say where it turned up — offered from the warehouses this manager may
  // act at (the action authorises there again).
  const landingOptions =
    box.status === 'lost' && !box.currentWarehouseId && actor.permissions.has('receipts.void')
      ? (
          await db
            .select({ id: warehouses.id, code: warehouses.code, name: warehouses.name })
            .from(warehouses)
            .where(and(eq(warehouses.active, true), warehouseScope(actor, warehouses.id)))
            .orderBy(asc(warehouses.code))
        ).map((w) => ({ id: w.id, label: `${w.code} — ${w.name}` }))
      : null;

  // A box's landed cost IS the tannarx — never read for the VED (Q19).
  const canSeeCosts =
    (actor.permissions.has('costs.enter_batch') ||
      actor.permissions.has('costs.enter_receipt') ||
      actor.permissions.has('reports.all_warehouses')) &&
    !moneyHidden('results', actor.permissions);
  const landed = canSeeCosts ? await boxLandedCost(box.id) : null;
  const tCost = await getTranslations('costing');

  // A QR-siz carton (0112) has no sticker of ours to REprint: its sticker is
  // the print-later sheet's, for the warehouse it stands in and a status this
  // person may stamp — the receipt's sheet leaves it out, so its link would
  // answer «not found».
  const [qr] = await db
    .select({ qrless: sql<boolean>`${qrlessBoxSql()}` })
    .from(boxes)
    .where(eq(boxes.id, box.id));
  const qrless = Boolean(qr?.qrless);
  const tq = await getTranslations('qrsiz');
  const printLaterHere =
    qrless &&
    box.currentWarehouseId !== null &&
    inScope(actor, box.currentWarehouseId) &&
    printableStatuses(actor, box.currentWarehouseId).includes(box.status);

  const movements = await db
    .select({ movement: boxMovements, actorName: users.fullName, toWh: warehouses.code })
    .from(boxMovements)
    .leftJoin(users, eq(boxMovements.actorId, users.id))
    .leftJoin(warehouses, eq(boxMovements.toWarehouseId, warehouses.id))
    .where(eq(boxMovements.boxId, id))
    .orderBy(asc(boxMovements.createdAt));

  return (
    <div className="space-y-4">
      <BackLink href="/stock" label={t('title')} />
      <h1 className="font-mono text-xl font-extrabold">{box.shortCode}</h1>
      <div className="card !p-3 text-sm">
        <p className="text-lg">
          <span className="font-mono font-extrabold text-brand-700">
            {client?.clientCode ?? '❓'}-{lot.letter}
          </span>{' '}
          · {box.seqInLot}/{lot.boxCount} {t('inLot')}{' '}
          <QrlessChip n={qrless ? 1 : 0} total={1} label={tq('chip')} />
        </p>
        <p>
          {goodsPairText(shown?.zh ?? lot.productNameZh, shown?.ru ?? lot.productNameRu)}
        </p>
        <p className="mt-1">
          <span className="rounded bg-surface-sunken px-2 py-0.5 font-semibold">
            {t(`statuses.${box.status}`)}
          </span>{' '}
          {wh && <span className="font-mono font-bold">{wh.code}</span>}
          {box.statusReason && <span className="ml-2 text-xs text-ink-500">({box.statusReason})</span>}
        </p>
        <p className="mt-1 text-ink-500">
          {receipt.number}
          {box.labelPrintedAt &&
            ` · 🖨 ${format.dateTime(box.labelPrintedAt, { dateStyle: 'short', timeStyle: 'short' })}`}
        </p>
      </div>

      {/* One sticker, for the one box whose sticker came off. The endpoint has
          always accepted a single box and nothing ever sent it, so the only
          way to replace one label was to reprint the whole lot (SPEC §7:
          "reprint anytime from receipt/lot/box screens"). */}
      {actor.permissions.has('receipts.create') &&
        (qrless ? (
          printLaterHere && (
            <PrintLabels
              variant="secondary"
              href={`/print/qrsiz?warehouseId=${box.currentWarehouseId}&boxId=${box.id}`}
              label={tq('printBox')}
            />
          )
        ) : (
          <PrintLabels
            variant="secondary"
            href={`/print/receipts/${receipt.id}?boxId=${box.id}`}
            label={tReceipts('reprint')}
          />
        ))}

      {actor.permissions.has('receipts.void') && (
        <BoxStatusActions
          boxId={box.id}
          status={box.status}
          inCrate={box.crateId !== null}
          landingOptions={landingOptions}
        />
      )}

      {landed && landed.shares.length > 0 && (
        <section className="card !p-3 text-sm">
          <h2 className="mb-1 text-lg font-bold">
            💰 {tCost('landedCost')}: <span className="font-mono">${landed.totalUsd}</span>
          </h2>
          <ul className="divide-y divide-line">
            {landed.shares.map((share, i) => (
              <li key={i} className="flex flex-wrap gap-2 py-1">
                <span>{share.typeName}</span>
                <span className="text-ink-500">
                  {share.batchCode
                    ? truckName(share.batchCode, share.batchPlate)
                    : (share.crateCode ??
                      (share.pickupCode ? `🏭 ${truckName(share.pickupCode, share.pickupPlate)}` : tCost('scopeReceipt')))}
                </span>
                <span className="ml-auto font-mono font-semibold">
                  ${Math.round(Number(share.amountUsd) * 100) / 100}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-lg font-bold">{t('timeline')}</h2>
        <ol className="space-y-2">
          {movements.map(({ movement, actorName, toWh }) => (
            <li key={String(movement.id)} className="card !p-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-semibold">{t(`statuses.${movement.toStatus}`)}</span>
                {toWh && <span className="font-mono font-bold">{toWh}</span>}
                <span className="text-ink-500">({movement.cause})</span>
                <span className="ml-auto text-xs text-ink-500">
                  {format.dateTime(movement.createdAt, { dateStyle: 'short', timeStyle: 'short' })}
                </span>
              </div>
              {actorName && <p className="text-xs text-ink-500">{actorName}</p>}
            </li>
          ))}
        </ol>
      </section>

      <CustomFieldsPanel
        entityType="box"
        entityId={box.id}
        revalidate={`/boxes/${box.id}`}
      />
    </div>
  );
}
