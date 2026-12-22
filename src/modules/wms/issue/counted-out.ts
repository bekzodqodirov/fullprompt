import { sql, type SQL } from 'drizzle-orm';
import { PRESENT_STATUSES } from '../inventory/present';
import { issueStandsSql, RETURN_CAUSE } from './stands';

/** What `issueCargo` writes on a carton nobody held: the count took it off the shelf. */
export const ISSUE_COUNT_REASON = 'issue_count';
/** …and on one a scanner named. */
export const ISSUE_SCAN_REASON = 'issue_screen';

/**
 * Part of this lot came BACK to this handover, and «Qaytarish» is a count too:
 * three of ten were brought in, and the books named three. From then on even a
 * carton the counter's scanner read out may be the one standing here.
 */
export function partCameBackSql(handoverId: SQL, lotId: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM box_movements cbm JOIN boxes cbb ON cbb.id = cbm.box_id
     WHERE cbm.ref_type = 'handover' AND cbm.ref_id = ${handoverId}
       AND cbm.cause = ${sql.raw(`'${RETURN_CAUSE}'`)} AND cbb.lot_id = ${lotId})`;
}

/**
 * This carton (`b`) is written out, and only by a GUESS: a count took it, or
 * part of its handover came back by one. Nobody's reading of its sticker says
 * it is gone. The counter's scanner and the loading phone both meet such
 * cartons standing on the floor. Asked of the handover it is out under TODAY:
 * a carton counted out in May, returned and read out by a scanner in June is
 * in somebody's hands.
 */
export function countedOutSql(b: string): SQL {
  const box = sql.raw(b);
  return sql`(${box}.status = 'issued' AND EXISTS (
    SELECT 1 FROM box_movements coi
     WHERE coi.box_id = ${box}.id AND coi.ref_type = 'handover' AND coi.cause = 'issued' AND ${issueStandsSql('coi')}
       AND (EXISTS (SELECT 1 FROM scan_events coe
                     WHERE coe.box_id = ${box}.id AND coe.handover_id = coi.ref_id AND coe.type = 'issue'
                       AND coe.manual_reason = ${ISSUE_COUNT_REASON})
            OR ${partCameBackSql(sql`coi.ref_id`, sql`${box}.lot_id`)})))`;
}

/**
 * Lots still standing at this warehouse of which some cartons left by a bare
 * COUNT (docs/YUK-BERISH.md §1; judge W3).
 *
 * The books took the lowest numbers; the client took whichever stood in
 * front. So which numbers REMAIN is unknown for such a lot, and a stocktake
 * that missed carton №400 has found out nothing — writing it off would book a
 * loss for a carton sitting in the customer's shop. The reconcile keeps such
 * cartons and names them, exactly as it keeps the ones an office count moved
 * (`lastScanIsCountSql`, 0112). Every carton of the lot back or gone, and the
 * question disappears by itself.
 *
 * A set over the warehouse, asked once — never a subquery per carton.
 */
export function lotsCountedOutSql(warehouseId: string): SQL {
  // What a stocktake walks, and the cartons one scan from leaving — from the
  // shared list, not typed here: a typed one named a status no carton has and
  // forgot `planned`, whose cartons a stocktake does write off (review cargo-2).
  const standing = sql.raw([...PRESENT_STATUSES, 'loading'].map((status) => `'${status}'`).join(', '));
  return sql`(
    SELECT cl.lot_id
      FROM (SELECT DISTINCT cb.lot_id FROM boxes cb
             WHERE cb.current_warehouse_id = ${warehouseId}::uuid
               AND cb.status IN (${standing})) cl
     WHERE EXISTS (
       SELECT 1 FROM boxes co
        WHERE co.lot_id = cl.lot_id AND co.current_warehouse_id = ${warehouseId}::uuid AND ${countedOutSql('co')}))`;
}
