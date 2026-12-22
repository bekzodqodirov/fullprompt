import { inArray, sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { batches } from '../../platform/db/schema';
import { compensatedReceiptsHere } from '../finance/compensation';
import { blockingDebtOf, clientBalanceUsd, deferredBalanceUsd } from '../finance/service';
import { countedOutSql } from './counted-out';
import { lineKey, type PartyLine } from './party';
import { partyLineOf } from './parties';
import { ISSUABLE_SQL, issuableShelf, landedByLateral } from './shelf';
import { issueStandsSql } from './stands';

/**
 * One person at the counter, opened (docs/YUK-BERISH.md §2-§3): their codes'
 * cargo as it stands NOW, what each code owes, what was already handed to them
 * today, and the ⚠ about a carton the company has paid for.
 */

/**
 * What a code owes, in the two halves the counter prints: due now, and excused
 * by a deal's «muddat» until its day (review money-2 — $5,000 in red over a
 * customer who was given till the 25th is a quarrel at the counter).
 */
export async function counterDebt(clientId: string): Promise<{ debtUsd: number; deferredUsd: number }> {
  const [balance, deferred] = await Promise.all([clientBalanceUsd(clientId), deferredBalanceUsd(clientId)]);
  const owed = Math.max(0, Math.round(balance * 100) / 100);
  const debtUsd = Math.min(owed, Math.max(0, blockingDebtOf(balance, deferred)));
  return { debtUsd, deferredUsd: Math.round((owed - debtUsd) * 100) / 100 };
}

export interface CounterCode {
  clientId: string;
  lines: PartyLine[];
  /** What the code owes NOW, dollars; 0 when nothing or an advance. One line on the screen, never a gate (1b). */
  debtUsd: number;
  /** …and what a deal's «muddat» gave it more time for. */
  deferredUsd: number;
}

export interface CounterFacts {
  codes: CounterCode[];
  /** The trucks those lines came on, newest landing first — named with the plate. */
  trucks: { id: string; code: string; plate: string | null }[];
  /** Prixods whose loss was compensated and whose carton was found since (0105). */
  compensated: { receiptNumber: string }[];
  /**
   * Already handed to these codes here today — «did my press go through?»
   * answered in words. For every ASKED code, emptied ones first of all: the
   * press that took the last carton is exactly the one that is asked about.
   */
  today: { clientId: string; at: string; byName: string; boxes: number }[];
}

/**
 * Only the ids that HAVE cargo on this shelf are answered (judge ACC-8): the
 * operator reads the debt of the person whose cartons they are about to hand
 * over and of nobody else, whatever ids the request names. An id with nothing
 * here answers only with what was handed to it HERE today.
 */
export async function counterFacts(warehouseId: string, clientIds: readonly string[]): Promise<CounterFacts> {
  const shelf = await issuableShelf(db, warehouseId, clientIds);
  const here = [...new Set(shelf.map((line) => line.clientId))];
  if (clientIds.length === 0) return { codes: [], trucks: [], compensated: [], today: [] };
  const ids = sql.join(
    clientIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  // The shelf is ordered newest landing first, so the ids already are.
  const truckIds = [...new Set(shelf.flatMap((line) => (line.truckId ? [line.truckId] : [])))];
  const [debts, compensated, today, truckRows] = await Promise.all([
    Promise.all(here.map(async (id) => [id, await counterDebt(id)] as const)),
    here.length > 0 ? compensatedReceiptsHere(here, warehouseId) : Promise.resolve([]),
    db.execute(sql`
      SELECT h.client_id, h.created_at::text AS at, u.full_name AS by_name,
             (SELECT count(*) FROM box_movements im
               WHERE im.ref_type = 'handover' AND im.ref_id = h.id AND im.cause = 'issued'
                 AND ${issueStandsSql('im')})::int AS boxes
        FROM handovers h JOIN users u ON u.id = h.created_by
       WHERE h.client_id IN (${ids}) AND h.warehouse_id = ${warehouseId}::uuid AND h.kind = 'issued_to_client'
         AND h.created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'
       ORDER BY h.created_at DESC, h.id
    `) as unknown as Promise<{ client_id: string; at: string; by_name: string; boxes: number }[]>,
    truckIds.length
      ? db.select({ id: batches.id, code: batches.code, plate: batches.vehiclePlate }).from(batches).where(inArray(batches.id, truckIds))
      : Promise.resolve([]),
  ]);
  const owed = new Map(debts);
  const truckOf = new Map(truckRows.map((truck) => [truck.id, truck]));
  return {
    trucks: truckIds.flatMap((id) => truckOf.get(id) ?? []),
    codes: here.map((clientId) => ({
      clientId,
      lines: shelf.filter((line) => line.clientId === clientId).map(partyLineOf),
      ...owed.get(clientId)!,
    })),
    compensated,
    today: [...today]
      .filter((row) => Number(row.boxes) > 0)
      .map((row) => ({ clientId: row.client_id, at: new Date(row.at).toISOString(), byName: row.by_name, boxes: Number(row.boxes) })),
  };
}

/** A carton the scanner may meet at this counter. */
export interface CounterBox {
  id: string;
  code: string;
  seq: number;
  /** The line it is counted on. */
  key: string;
  crateCode: string | null;
  /**
   * The books already gave this one away — by a COUNT, which took the lowest
   * numbers while the client took whichever stood in front. In the keeper's
   * hand it is a carton like any other: it raises the number and is not named.
   */
  out: boolean;
}

/** The cartons themselves — asked only when somebody opens the scanner. */
export async function counterBoxes(warehouseId: string, clientIds: readonly string[]): Promise<CounterBox[]> {
  if (clientIds.length === 0) return [];
  const rows = (await db.execute(sql`
    SELECT b.id, b.short_code, b.seq_in_lot, b.lot_id, b.crate_id, c.code AS crate_code, ld.truck_id,
           b.status = 'issued' AS out
      FROM boxes b
      JOIN receipt_lots rl ON rl.id = b.lot_id
      JOIN receipts r ON r.id = rl.receipt_id
      LEFT JOIN crates c ON c.id = b.crate_id
      LEFT JOIN ${landedByLateral('b.id', warehouseId)} ld ON true
     WHERE r.client_id IN (${sql.join(
       clientIds.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})
       AND b.current_warehouse_id = ${warehouseId}::uuid
       AND (b.status IN ${ISSUABLE_SQL}
         OR (${countedOutSql('b')}
             AND EXISTS (SELECT 1 FROM boxes nb WHERE nb.lot_id = b.lot_id
                           AND nb.current_warehouse_id = b.current_warehouse_id AND nb.status IN ${ISSUABLE_SQL})))
     ORDER BY rl.letter, b.lot_id, b.seq_in_lot
  `)) as unknown as {
    id: string;
    short_code: string;
    seq_in_lot: number;
    lot_id: string;
    crate_id: string | null;
    crate_code: string | null;
    truck_id: string | null;
    out: boolean;
  }[];
  return rows.map((row) => ({
    id: row.id,
    code: row.short_code,
    seq: Number(row.seq_in_lot),
    key: lineKey(row.lot_id, row.truck_id, row.crate_id),
    crateCode: row.crate_code,
    out: row.out,
  }));
}
