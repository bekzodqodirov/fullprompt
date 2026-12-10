import { and, asc, eq, inArray } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import {
  clients,
  currencies,
  expectedArrivals,
  userWarehouses,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { canWriteDeal } from '@/modules/wms/deals/service';
import { getSetting } from '@/modules/platform/settings/service';
import { ReceiveWizard, type ArrivalPrefill } from './receive-wizard';
import { ExpenseRequestFold } from './expense-request-fold';
import { myExpenseRequests } from '@/modules/wms/accounting/expense-requests';
import { incomingForWarehouses, receivePrefillFor, receivePrefillRefusal } from '@/modules/wms/pickups/service';
import { IncomingPickups } from './incoming-pickups';
import { lookalikeList } from './lookalike-text';
import { mayCountMove } from '@/modules/wms/scanning/count-door';
import { canLogInSql } from '@/modules/platform/users/login';
import { truckName } from '@/modules/platform/text/truck-name';

export default async function ReceivePage({
  searchParams,
}: {
  searchParams: Promise<{ arrival?: string; pickup?: string; c?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('receipts.create')) redirect('/');
  const t = await getTranslations('receive');
  const tp = await getTranslations('pickups');

  // A warehouse-scoped operator may ONLY receive into their assigned
  // warehouses — never fall back to "all" (submitting to an unassigned one
  // is rejected by authorize() anyway, so offering it just sets a trap).
  if (actor.warehouseScoped && actor.warehouseIds.length === 0) {
    return (
      <div className="mx-auto max-w-lg">
        <h1 className="mb-3 text-xl font-bold">{t('title')}</h1>
        <div className="card text-sm">⚠️ {t('noWarehouseAssigned')}</div>
      </div>
    );
  }

  const whs = await db
    .select({
      id: warehouses.id,
      code: warehouses.code,
      name: warehouses.name,
      country: warehouses.country,
      timezone: warehouses.timezone,
    })
    .from(warehouses)
    .where(
      actor.warehouseScoped
        ? inArray(warehouses.id, actor.warehouseIds)
        : eq(warehouses.active, true),
    )
    .orderBy(asc(warehouses.code));

  const currencyRows = await db
    .select({ code: currencies.code })
    .from(currencies)
    .where(eq(currencies.active, true));

  // The office receipt (0112, the owner's Q9 b): whoever may count cargo at a
  // warehouse (the count door, `mayCountMove`) types the prixod FROM THE
  // OFFICE and says who physically received it and on which day. The picker
  // is the people assigned to each warehouse — ONE grouped query — and the
  // action asks the same door again, so this only decides what is DRAWN.
  const officeWarehouses = whs.filter((wh) => mayCountMove(actor, wh.id)).map((wh) => wh.id);
  const receiverRows = officeWarehouses.length
    ? await db
        .select({ id: users.id, name: users.fullName, warehouseId: userWarehouses.warehouseId })
        .from(userWarehouses)
        .innerJoin(users, eq(users.id, userWarehouses.userId))
        .where(and(inArray(userWarehouses.warehouseId, officeWarehouses), canLogInSql()))
        .orderBy(asc(users.fullName))
    : [];
  const receivers: Record<string, { id: string; name: string }[]> = {};
  for (const row of receiverRows) {
    (receivers[row.warehouseId] ??= []).push({ id: row.id, name: row.name });
  }

  // Tapped «Qabul qilish» on a promise: open pre-filled with everything the
  // promise already knows, and carry its id so the confirm closes it. A
  // promise that is not waiting, or belongs to a warehouse this operator may
  // not receive into, prefills nothing — the screen still works plain.
  const params = await searchParams;
  let prefill: ArrivalPrefill | null = null;
  if (params.arrival && /^[0-9a-f-]{36}$/i.test(params.arrival)) {
    const row = await db.query.expectedArrivals.findFirst({
      where: eq(expectedArrivals.id, params.arrival),
    });
    if (row && row.status === 'waiting' && whs.some((wh) => wh.id === row.warehouseId)) {
      const client = row.clientId
        ? await db.query.clients.findFirst({ where: eq(clients.id, row.clientId) })
        : null;
      prefill = {
        key: `arrival:${row.id}`,
        arrivalId: row.id,
        warehouseId: row.warehouseId,
        clientId: row.clientId,
        clientLabel: client ? `${client.clientCode} — ${client.name}` : '',
        marking: row.marking ?? '',
        boxCount: row.boxCount,
        weightKg: row.weightKg === null ? null : Number(row.weightKg),
        volumeM3: row.volumeM3 === null ? null : Number(row.volumeM3),
      };
    }
  }

  // Tapped «Qabul qilish» on a factory truck's line (0100): one lot per line
  // the factory loaded for this owner, with the counts as a HINT and the box
  // count left empty — the recount at our door is the point (B2).
  let pickupRefused: Awaited<ReturnType<typeof receivePrefillRefusal>> = null;
  // The owner's cargo already received here OFF the trip (intent-5): said
  // above the wizard the trip opened, the third place it is said — the door
  // and the incoming row are the other two, all in one spelling.
  let prefillLookalike: string | null = null;
  if (!prefill && params.pickup && /^[0-9a-f-]{36}$/i.test(params.pickup) && params.c) {
    const found = await receivePrefillFor(params.pickup, params.c).catch(() => null);
    if (!found) pickupRefused = await receivePrefillRefusal(params.pickup, params.c).catch(() => null);
    if (found && whs.some((wh) => wh.id === found.warehouseId)) {
      if (found.lookalikes.length > 0) {
        prefillLookalike = t('pickupLookalike', {
          who: found.clientCode ?? found.marking ?? '—',
          list: lookalikeList(found.lookalikes),
        });
      }
      prefill = {
        key: `pickup:${found.stopId}:${params.c}`,
        arrivalId: null,
        warehouseId: found.warehouseId,
        clientId: found.clientId,
        clientLabel: found.clientCode ? `${found.clientCode} — ${found.clientName ?? ''}` : '',
        marking: found.marking ?? '',
        boxCount: null,
        weightKg: null,
        volumeM3: null,
        pickup: {
          stopId: found.stopId,
          label: `🏭 ${truckName(found.pickupCode, found.pickupPlate)} · ${found.factoryName}`,
          ownerClientId: found.clientId,
          lines: found.lines.map((line) => ({
            id: line.id,
            goods: line.goods,
            hint: tp('countHint', {
              factory: line.factoryBoxes,
              driver: line.driverBoxes ?? '—',
            }),
            weightKg: line.weightKg,
            volumeM3: line.volumeM3,
          })),
        },
      };
    }
  }
  // Trucks from the factories heading to the warehouses this operator
  // receives into — caught for the same reason as the fold below: the tables
  // are minted this release, and receiving must not depend on them.
  const incoming = await incomingForWarehouses(whs.map((wh) => wh.id)).catch(() => []);

  // The operator's own recent rasxod reports, for the fold's status list.
  // Caught, deliberately: the table is minted THIS release, and a
  // half-applied deploy must not take down RECEIVING for a status list
  // (round 52's failure, on the warehouse's busiest screen).
  const recentRequests = await myExpenseRequests(actor.id).catch(() => null);

  return (
    <div className="mx-auto max-w-lg md:max-w-none">
      <h1 className="mb-3 text-xl font-bold">{t('title')}</h1>
      {recentRequests !== null && (
        <ExpenseRequestFold
          door="receive"
          warehouses={whs.map((wh) => ({ id: wh.id, code: wh.code }))}
          currencies={currencyRows.map((c) => c.code)}
          recent={recentRequests.map((row) => ({
            id: row.id,
            amount: row.amount,
            currency: row.currency,
            note: row.note,
            status: row.status,
            rejectReason: row.rejectReason,
            paidBySelf: row.paidBySelf,
          }))}
        />
      )}
      {incoming.length > 0 && <IncomingPickups trucks={incoming} />}
      {pickupRefused && (
        <p className="card mb-3 text-sm font-semibold text-warn" data-testid="receive-pickup-refused">
          ⚠{' '}
          {pickupRefused.why === 'received'
            ? tp('prefillReceived', {
                code: truckName(pickupRefused.code, pickupRefused.plate),
                numbers: pickupRefused.numbers.join(', ') || '—',
              })
            : tp('prefillClosed', { code: truckName(pickupRefused.code, pickupRefused.plate) })}
        </p>
      )}
      {prefillLookalike && (
        <p
          className="card mb-3 text-sm font-semibold text-warn [overflow-wrap:anywhere]"
          data-testid="receive-pickup-lookalike"
        >
          {prefillLookalike}
        </p>
      )}
      <ReceiveWizard
        warehouses={whs}
        densityThresholds={await getSetting('density_thresholds')}
        prefill={prefill}
        canPickDeal={canWriteDeal(actor.permissions)}
        office={
          officeWarehouses.length
            ? { warehouseIds: officeWarehouses, receivers, me: { id: actor.id, name: actor.fullName } }
            : null
        }
      />
    </div>
  );
}
