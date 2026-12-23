import { and, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { isUuidShaped } from '../../platform/audit/fields';
import { db } from '../../platform/db/client';
import { auditLog, clients, factories, receipts, users } from '../../platform/db/schema';
import { linesOfAudit, type LentaLine } from '../batches/lenta-lines';
import { papersOf } from '../batches/lenta-files';
import { costSightFor } from '../costing/cost-sight';
import { auditTrail, costLines, fileLines, withNames } from '../lenta/trail';
import { TRIP_MONEY_KEYS, tripDrafts } from './lenta-lines';
import { mayReadPickups, type loadPickup } from './service';

type Trip = NonNullable<Awaited<ReturnType<typeof loadPickup>>>;

/** The trip card's own answer to «who reads this truck's money» (its costs section and its warnings). */
export function seesTripMoney(permissions: { has(code: string): boolean }): boolean {
  return mayReadPickups(permissions) || permissions.has('reports.all_warehouses');
}

/**
 * Everything that happened to one factory trip, newest first (docs/PARTIYA-LENTA.md). Read, never stored: the audit,
 * the trip's and its stops' files, its bills under the card's own cost sight, and the prixods it brought.
 */
export async function tripHistory(trip: Trip, actor: { id: string; permissions: ReadonlySet<string> }): Promise<LentaLine[]> {
  const { pickup, dest, stops } = trip;
  const owner = { kind: 'pickup' as const, id: pickup.id };
  const money = seesTripMoney(actor.permissions);
  const [audit, ownFiles, stampFiles, costs, cargo] = await Promise.all([
    auditTrail(owner),
    fileLines('pickup', [pickup.id]),
    fileLines('pickup_stop', stops.map((stop) => stop.id)),
    money ? costLines(owner, costSightFor(actor)) : [],
    cargoLines(stops.map((stop) => stop.id)),
  ]);

  // A stop taken off the trip is gone from its stops, so the factories are asked for by the ids the audit kept.
  const factoryIds = new Set(audit.flatMap((row) => [row.after?.addStop, row.after?.factoryId]).filter(isUuidShaped));
  const named = new Map(
    factoryIds.size === 0
      ? []
      : (
          await db.select({ id: factories.id, name: factories.name }).from(factories).where(inArray(factories.id, [...factoryIds]))
        ).map((row) => [row.id, row.name] as const),
  );
  const byStop = new Map(stops.map((stop) => [stop.id, stop.factory.name]));
  const drafts = tripDrafts({ stop: (id) => byStop.get(id), factory: (id) => named.get(id) });

  const lines: LentaLine[] = [
    ...linesOfAudit(audit, drafts).filter((line) => money || !TRIP_MONEY_KEYS.has(line.key)),
    ...ownFiles,
    ...stampFiles,
    ...costs,
    ...cargo,
    {
      id: 'opened',
      at: pickup.createdAt,
      actorId: pickup.createdBy,
      actorName: trip.createdByName,
      icon: '🆕',
      key: 'tripOpened',
      params: { to: dest.name },
    },
  ];
  if (pickup.arrivedAt) {
    const by = audit.find((row) => row.after?.status === 'arrived');
    lines.push({
      id: 'arrived',
      at: pickup.arrivedAt,
      actorId: by?.actorId ?? null,
      actorName: by?.actorName ?? null,
      icon: '📍',
      key: 'arrived',
      params: { to: dest.name },
    });
  }
  return withNames(lines.sort((a, b) => b.at.getTime() - a.at.getTime()));
}

/** The prixods standing on the trip: received through its door, or tied to it later on a card. */
async function cargoLines(stopIds: string[]): Promise<LentaLine[]> {
  if (stopIds.length === 0) return [];
  const voider = alias(users, 'voider');
  const rows = await db
    .select({
      id: receipts.id,
      stopId: receipts.pickupStopId,
      number: receipts.number,
      owner: sql<string | null>`coalesce(${clients.clientCode}, ${receipts.unclaimedMarking})`,
      at: receipts.confirmedAt,
      actorId: receipts.confirmedBy,
      actorName: users.fullName,
      voidedAt: receipts.voidedAt,
      voidReason: receipts.voidReason,
      voiderId: receipts.voidedBy,
      voiderName: voider.fullName,
    })
    .from(receipts)
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    .leftJoin(users, eq(receipts.confirmedBy, users.id))
    .leftJoin(voider, eq(receipts.voidedBy, voider.id))
    .where(inArray(receipts.pickupStopId, stopIds));
  if (rows.length === 0) return [];
  // Tied by a person after it was received: the newest press that MOVED the prixod onto the stop it stands on.
  const ties = await db
    .select({
      receiptId: auditLog.entityId,
      stopId: sql<string>`${auditLog.after} ->> 'pickupStopId'`,
      at: auditLog.createdAt,
      actorId: auditLog.actorId,
      actorName: users.fullName,
    })
    .from(auditLog)
    .leftJoin(users, eq(auditLog.actorId, users.id))
    .where(
      and(
        eq(auditLog.entityType, 'receipt'),
        eq(auditLog.action, 'update'),
        inArray(auditLog.entityId, rows.map((row) => row.id)),
        sql`${auditLog.after} ->> 'pickupStopId' IS NOT NULL`,
        sql`${auditLog.after} ->> 'pickupStopId' IS DISTINCT FROM ${auditLog.before} ->> 'pickupStopId'`,
      ),
    )
    .orderBy(auditLog.createdAt, auditLog.id);
  const tieOf = new Map(ties.map((tie) => [`${tie.receiptId}:${tie.stopId}`, tie]));
  return rows.flatMap((row): LentaLine[] => {
    const params = { number: row.number ?? '—', owner: row.owner ?? '—' };
    const tie = tieOf.get(`${row.id}:${row.stopId}`);
    const out: LentaLine[] = [];
    if (tie) {
      out.push({ id: `r${row.id}`, at: tie.at, actorId: tie.actorId, actorName: tie.actorName, icon: '🔗', key: 'receiptLinked', params });
    } else if (row.at) {
      out.push({ id: `r${row.id}`, at: row.at, actorId: row.actorId, actorName: row.actorName, icon: '📥', key: 'received', params });
    }
    if (row.voidedAt) {
      out.push({
        id: `rv${row.id}`,
        at: row.voidedAt,
        actorId: row.voiderId,
        actorName: row.voiderName,
        icon: '✖️',
        key: 'receiptVoided',
        params,
        note: row.voidReason ?? undefined,
      });
    }
    return out;
  });
}

/** The files of the prixods the trip brought, for the readers who may open them. */
export async function tripPapers(trip: Trip, actor: Parameters<typeof papersOf>[2]) {
  const live = trip.stops.flatMap((stop) => stop.receipts).filter((receipt) => !receipt.voided);
  const owners = live.length
    ? await db
        .select({ id: receipts.id, owner: sql<string>`coalesce(${clients.clientCode}, ${receipts.unclaimedMarking}, '?')` })
        .from(receipts)
        .leftJoin(clients, eq(receipts.clientId, clients.id))
        .where(inArray(receipts.id, live.map((receipt) => receipt.id)))
    : [];
  return (await papersOf(owners.map((row) => row.id), new Map(owners.map((row) => [row.id, row.owner])), actor)).papers;
}
