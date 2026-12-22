import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../../platform/db/client';
import { boxMovements } from '../../platform/db/schema';
import { ARRIVED_ON_A_TRUCK, landedHereSql, landingInstantSql } from '../documents/arrivals';
import { lotRuShownSql, lotZhShownSql } from '../receipts/lot-name';

/**
 * What stands on a warehouse's shelf ready to be handed to a client — and
 * WHICH TRUCK brought it (docs/YUK-BERISH.md §2, the owner, 2026-12-22:
 * «yuklarni berishda partiya mashina nomerlari korinadgan … odatda sanab
 * tarqatyabti»).
 *
 * One statement for the waiting list, the person's own cargo and the service's
 * pick (#513): a number the keeper reads is the number the press can take.
 */

/**
 * What «issuable» means, and it has exactly one home.
 *
 * `ready_for_pickup` is the status unloading writes; `in_stock` is here
 * because cargo received AT the issuing warehouse never rode a truck and was
 * never unloaded (a Tashkent walk-in). The waiting list, the price rule and
 * the waiting clock ask the same question, so they all import it.
 */
export const ISSUABLE_STATUSES = ['ready_for_pickup', 'in_stock'] as const;

export const ISSUABLE_SQL = sql.raw(`(${ISSUABLE_STATUSES.map((s) => `'${s}'`).join(', ')})`);

const idList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/**
 * The truck that landed the box standing here, and when: the newest movement
 * that passes `landedHereSql` for this warehouse, naming the truck only when a
 * truck made it (`ARRIVED_ON_A_TRUCK`). Written as a LATERAL over an outer row
 * whose box id is `boxId`, with `box_movements` left unaliased for the shared
 * fragments (#128). No movement = no truck and no date, never a guess.
 */
export function landedByLateral(boxId: string, warehouseId: string) {
  const id = sql.raw(boxId);
  const causes = sql.join(
    ARRIVED_ON_A_TRUCK.map((cause) => sql`${cause}`),
    sql`, `,
  );
  return sql`LATERAL (
    SELECT CASE WHEN ${boxMovements.refType} = 'batch' AND ${boxMovements.cause} IN (${causes})
             THEN ${boxMovements.refId} END AS truck_id,
           ${landingInstantSql(sql`(SELECT lb.lot_id FROM boxes lb WHERE lb.id = ${id})`)} AS landed_at
      FROM ${boxMovements}
     WHERE ${boxMovements.boxId} = ${id}
       AND ${landedHereSql(sql`${warehouseId}::uuid`)}
     ORDER BY ${boxMovements.createdAt} DESC, ${boxMovements.id} DESC
     LIMIT 1)`;
}

/**
 * One line of the shelf: this many cartons of one lot that one truck brought —
 * loose, or inside one crate (a crate is counted as a place, never carton by
 * carton — judge K1).
 */
export interface ShelfLine {
  clientId: string;
  receiptId: string;
  lotId: string;
  letter: string | null;
  productNameZh: string;
  /** As the lists show it: a standing tarkib's «first +N», else the lot's own. */
  productNameRu: string | null;
  /** null = received at this warehouse, or carried here by nothing of ours. */
  truckId: string | null;
  /** The line's earliest landing here (ISO), null when no movement says. */
  landedAt: string | null;
  crateId: string | null;
  crateCode: string | null;
  /** Cartons ready to hand over. */
  n: number;
}

/**
 * The shelf of one warehouse, for these clients — or everybody's (`null`).
 * REQUIRED second question: an optional client list would fail open (#790).
 */
export async function issuableShelf(
  exec: Db | Tx,
  warehouseId: string,
  clientIds: readonly string[] | null,
): Promise<ShelfLine[]> {
  if (clientIds !== null && clientIds.length === 0) return [];
  const mine = clientIds === null ? sql`AND r.client_id IS NOT NULL` : sql`AND r.client_id IN (${idList(clientIds)})`;
  const rows = (await exec.execute(sql`
    WITH s_box AS MATERIALIZED (
      SELECT b.id, b.lot_id, b.crate_id, rl.receipt_id, r.client_id
        FROM boxes b
        JOIN receipt_lots rl ON rl.id = b.lot_id
        JOIN receipts r ON r.id = rl.receipt_id
       WHERE b.current_warehouse_id = ${warehouseId}::uuid
         AND b.status IN ${ISSUABLE_SQL}
         ${mine}
    ),
    s_line AS (
      SELECT sb.client_id, sb.receipt_id, sb.lot_id, sb.crate_id, ld.truck_id,
             min(ld.landed_at) AS landed_at,
             count(*)::int AS n
        FROM s_box sb
        LEFT JOIN ${landedByLateral('sb.id', warehouseId)} ld ON true
       GROUP BY sb.client_id, sb.receipt_id, sb.lot_id, sb.crate_id, ld.truck_id
    )
    SELECT s.*, s.landed_at::text AS landed, l.letter, ${lotZhShownSql(sql`l`)} AS product_name_zh, c.code AS crate_code,
           ${lotRuShownSql(sql`l`)} AS product_name_ru
      FROM s_line s
      JOIN receipt_lots l ON l.id = s.lot_id
      LEFT JOIN crates c ON c.id = s.crate_id
     ORDER BY s.landed_at DESC NULLS LAST, s.receipt_id, l.seq, s.lot_id, s.truck_id, c.code NULLS FIRST
  `)) as unknown as {
    client_id: string;
    receipt_id: string;
    lot_id: string;
    truck_id: string | null;
    crate_id: string | null;
    crate_code: string | null;
    landed: string | null;
    n: number;
    letter: string | null;
    product_name_zh: string;
    product_name_ru: string | null;
  }[];
  return rows.map((row) => ({
    clientId: row.client_id,
    receiptId: row.receipt_id,
    lotId: row.lot_id,
    letter: row.letter,
    productNameZh: row.product_name_zh,
    productNameRu: row.product_name_ru,
    truckId: row.truck_id,
    // A raw timestamp is TEXT (#923) — said in ISO before it leaves the server.
    landedAt: row.landed ? new Date(row.landed).toISOString() : null,
    crateId: row.crate_id,
    crateCode: row.crate_code,
    n: Number(row.n),
  }));
}
