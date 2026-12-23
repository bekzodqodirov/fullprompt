import { and, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../platform/db/client';
import { batches, boxes, boxMovements, clients, handovers, users, warehouses } from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { isBusyError } from '../../platform/db/errors';
import type { ScopedActor } from '../../platform/rbac/scope';
import { addDays, tashkentDayStart } from '../../platform/time/tashkent';
import { lotRuShownSql, lotZhShownSql } from '../receipts/lot-name';
import { rearmArrivalAfterReturn } from '../notices/arrival-staff';
import { landedStatusFor } from '../warehouses/landed';
import { lineKey } from './party';
import { returnRight, type ReturnRight } from './return-door';
import { landedByLateral } from './shelf';
import { ISSUE_SCAN_REASON } from './counted-out';
import { issueRealSql, issueStandsSql, RETURN_CAUSE } from './stands';

/**
 * «Qaytarish» — cartons handed over by mistake go back on the shelf
 * (docs/YUK-BERISH.md §4, his 5a). By count, like everything at the counter:
 * «he took 45, I typed 450» is «400 back», whichever cartons those are.
 *
 * Nothing is deleted: the carton goes back to the shelf status it left, with
 * a movement of its own and an audit row on the handover saying who, how many
 * and WHY; what the handover still handed is `issueStandsSql`'s answer.
 */

export type ReturnRefusal =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'reason_required'
  | 'nothing_chosen'
  | 'changed'
  | 'busy_retry';

export class ReturnIssuedError extends Error {
  constructor(
    public readonly code: ReturnRefusal,
    public readonly detail: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

export const returnIssuedSchema = z.object({
  handoverId: z.string().uuid(),
  reason: z.string().trim().max(500),
  lines: z
    .array(
      z.object({
        lotId: z.string().uuid(),
        truckId: z.string().uuid().nullable(),
        n: z.number().int().min(1).max(100_000),
        /** How many of this line the person SAW standing under the handover. */
        seen: z.number().int().min(0).max(100_000),
      }),
    )
    .min(1)
    .max(3000),
});
export type ReturnIssuedInput = z.infer<typeof returnIssuedSchema>;

export type Returner = ScopedActor & { permissions: { has(code: string): boolean }; roles: readonly string[] };

const CHUNK = 1000;

const likeEscaped = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function returnIssued(
  input: ReturnIssuedInput,
  ctx: AuditContext,
  /** WHO asks — REQUIRED (#790): the service refuses, whatever the screen drew (#531). */
  actor: Returner,
  now: Date = new Date(),
): Promise<{ boxes: number }> {
  if (!ctx.actorId) throw new ReturnIssuedError('unauthenticated');
  const actorId = ctx.actorId;
  const reason = input.reason.trim();
  if (reason.length < 3) throw new ReturnIssuedError('reason_required');
  if (new Set(input.lines.map((line) => lineKey(line.lotId, line.truckId))).size !== input.lines.length) {
    throw new ReturnIssuedError('nothing_chosen');
  }
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '10s'`);
      // The handover row is what two returns of one handover queue on. NO KEY:
      // a phone that swaps a counted carton (`counted-out-swap.ts`) holds the
      // carton and key-shares this row, and the two deadlocked.
      const [handover] = await tx.select().from(handovers).where(eq(handovers.id, input.handoverId)).for('no key update');
      if (!handover || handover.kind !== 'issued_to_client') throw new ReturnIssuedError('not_found');
      const right = returnRight(actor, handover, now);
      if (!right) throw new ReturnIssuedError('forbidden');

      // The cartons this handover still accounts for: issued under it, not
      // returned to it, and still in a client's hands today.
      const held = (await tx.execute(sql`
        SELECT b.id FROM boxes b
         WHERE b.status = 'issued'
           AND b.id IN (SELECT im.box_id FROM box_movements im
                         WHERE im.ref_type = 'handover' AND im.ref_id = ${input.handoverId}::uuid AND im.cause = 'issued')
         ORDER BY b.id FOR UPDATE`)) as unknown as { id: string }[];
      const locked = new Set(held.map((box) => box.id));
      const standing = (await tx.execute(sql`
        SELECT b.id, b.lot_id, b.seq_in_lot, im.from_status, ld.truck_id,
               EXISTS (SELECT 1 FROM scan_events se WHERE se.box_id = b.id AND se.handover_id = im.ref_id
                         AND se.type = 'issue' AND se.manual_reason = ${ISSUE_SCAN_REASON}) AS scanned
          FROM box_movements im
          JOIN boxes b ON b.id = im.box_id AND b.status = 'issued'
          LEFT JOIN ${landedByLateral('b.id', handover.warehouseId)} ld ON true
         WHERE im.ref_type = 'handover' AND im.ref_id = ${input.handoverId}::uuid AND im.cause = 'issued'
           AND ${issueStandsSql('im')}
         -- A counted carton first: which one left is the books' guess, while a
         -- scanned one is KNOWN to be with the client — the act prints its code.
         ORDER BY scanned, b.seq_in_lot DESC, b.id
      `)) as unknown as {
        id: string;
        lot_id: string;
        seq_in_lot: number;
        from_status: string | null;
        truck_id: string | null;
      }[];
      // A phone wrote another carton out in place of one it holds, between the
      // two reads: that one is nobody's until it is locked too.
      if (standing.some((box) => !locked.has(box.id))) throw new ReturnIssuedError('busy_retry');
      const byLine = new Map<string, typeof standing>();
      for (const box of standing) {
        const key = lineKey(box.lot_id, box.truck_id);
        const line = byLine.get(key);
        if (line) line.push(box);
        else byLine.set(key, [box]);
      }

      const wh = (await tx.query.warehouses.findFirst({ where: eq(warehouses.id, handover.warehouseId) }))!;
      const back: { id: string; status: string }[] = [];
      const trucks = new Set<string>();
      for (const line of input.lines) {
        const pool = byLine.get(lineKey(line.lotId, line.truckId)) ?? [];
        // Somebody returned some of it since the page was drawn — a second
        // press of the same button included. Said, never added up.
        if (pool.length !== line.seen || line.n > pool.length) {
          throw new ReturnIssuedError('changed', { lotId: line.lotId, have: pool.length });
        }
        for (const box of pool.slice(0, line.n)) {
          back.push({ id: box.id, status: box.from_status ?? landedStatusFor(wh.type) });
          if (box.truck_id) trucks.add(box.truck_id);
        }
      }

      for (const status of new Set(back.map((box) => box.status))) {
        const ids = back.filter((box) => box.status === status).map((box) => box.id);
        for (let at = 0; at < ids.length; at += CHUNK) {
          const part = ids.slice(at, at + CHUNK);
          await tx.update(boxes).set({ status, statusReason: null }).where(inArray(boxes.id, part));
          await tx.insert(boxMovements).values(
            part.map((boxId) => ({
              boxId,
              // The same warehouse at both ends: the carton did not ARRIVE here
              // again, so it keeps the truck and the day it came on.
              fromWarehouseId: handover.warehouseId,
              toWarehouseId: handover.warehouseId,
              fromStatus: 'issued',
              toStatus: status,
              cause: RETURN_CAUSE,
              refType: 'handover',
              refId: handover.id,
              actorId,
            })),
          );
        }
      }
      await writeAudit(tx, { ...ctx, warehouseId: handover.warehouseId }, {
        entityType: 'handover',
        entityId: handover.id,
        action: 'update',
        after: {
          issueReturned: {
            boxes: back.length,
            of: standing.length,
            reason,
            right,
            lines: input.lines.map(({ lotId, truckId, n }) => ({ lotId, truckId, n })),
          },
        },
      });
      // Everything had been handed out before the client was told his truck
      // came, so that news was dropped for good — and here the cargo stands.
      if (handover.clientId) await rearmArrivalAfterReturn(tx, handover.clientId, [...trucks]);
      return { boxes: back.length };
    });
  } catch (err) {
    if (isBusyError(err)) throw new ReturnIssuedError('busy_retry');
    throw err;
  }
}

export interface HandedLine {
  key: string;
  lotId: string;
  truckId: string | null;
  truck: { code: string; plate: string | null } | null;
  letter: string | null;
  zh: string;
  ru: string | null;
  /** Handed over by this handover; came back; can still be taken back. */
  issued: number;
  returned: number;
  standing: number;
}

export interface HandedOver {
  id: string;
  createdAt: string;
  clientId: string;
  clientCode: string;
  clientName: string;
  /** Who took it. Their PHONE stays on the act: a day's list is read by everybody at the counter. */
  personName: string;
  byName: string;
  boxes: number;
  /** Cartons that came back. */
  returned: number;
  lines: HandedLine[];
  returns: { at: string; byName: string | null; boxes: number; reason: string }[];
  right: ReturnRight;
}

/** A search answers across days; the newest this many, and the page says so when there are more. */
export const HANDED_CAP = 60;

/** What the page asks for: one handover, a search across days, or a day. */
export type HandedAsk = { handoverId: string } | { query: string } | { day: string };

/**
 * One warehouse's handovers — who took what, off which truck, and what came
 * back. The caller has already asked the door (`scan.issue` in scope): this
 * reads one warehouse and nothing else.
 */
export async function handedOver(
  warehouseId: string,
  ask: HandedAsk,
  actor: Returner,
  now: Date = new Date(),
): Promise<HandedOver[]> {
  const wanted =
    'handoverId' in ask
      ? eq(handovers.id, ask.handoverId)
      : 'query' in ask
        ? or(
            sql`upper(${clients.clientCode}) LIKE ${`${likeEscaped(ask.query.toUpperCase())}%`}`,
            sql`${clients.name} ILIKE ${`%${likeEscaped(ask.query)}%`}`,
            sql`${handovers.personName} ILIKE ${`%${likeEscaped(ask.query)}%`}`,
          )
        : and(
            gte(handovers.createdAt, tashkentDayStart(ask.day)),
            lt(handovers.createdAt, tashkentDayStart(addDays(ask.day, 1))),
          );
  const heads = await db
    .select({
      id: handovers.id,
      createdAt: handovers.createdAt,
      warehouseId: handovers.warehouseId,
      clientId: clients.id,
      clientCode: clients.clientCode,
      clientName: clients.name,
      personName: handovers.personName,
      byName: users.fullName,
    })
    .from(handovers)
    .innerJoin(clients, eq(handovers.clientId, clients.id))
    .innerJoin(users, eq(handovers.createdBy, users.id))
    .where(
      and(
        eq(handovers.kind, 'issued_to_client'),
        eq(handovers.warehouseId, warehouseId),
        wanted,
      ),
    )
    .orderBy(desc(handovers.createdAt), desc(handovers.id))
    .limit('day' in ask ? 1000 : HANDED_CAP);
  if (heads.length === 0) return [];
  const ids = sql.join(
    heads.map((head) => sql`${head.id}::uuid`),
    sql`, `,
  );
  const [lineRows, returnRows] = await Promise.all([
    db.execute(sql`
      WITH h_box AS MATERIALIZED (
        SELECT im.ref_id AS handover_id, b.id, b.lot_id, b.status, ${issueStandsSql('im')} AS stands
          FROM box_movements im JOIN boxes b ON b.id = im.box_id
         WHERE im.ref_type = 'handover' AND im.cause = 'issued' AND im.ref_id IN (${ids}) AND ${issueRealSql('im')}
      ),
      h_line AS (
        SELECT hb.handover_id, hb.lot_id, ld.truck_id, count(*)::int AS issued,
               (count(*) FILTER (WHERE NOT hb.stands))::int AS returned,
               -- What a return may still take: a carton voided since is neither.
               (count(*) FILTER (WHERE hb.stands AND hb.status = 'issued'))::int AS standing
          FROM h_box hb LEFT JOIN ${landedByLateral('hb.id', warehouseId)} ld ON true
         GROUP BY hb.handover_id, hb.lot_id, ld.truck_id
      )
      SELECT hl.*, l.letter, ${lotZhShownSql(sql`l`)} AS product_name_zh, ${lotRuShownSql(sql`l`)} AS product_name_ru, tb.code, tb.vehicle_plate
        FROM h_line hl
        JOIN receipt_lots l ON l.id = hl.lot_id
        LEFT JOIN ${batches} tb ON tb.id = hl.truck_id
       ORDER BY tb.code NULLS LAST, l.letter, hl.lot_id
    `) as unknown as Promise<
      {
        handover_id: string;
        lot_id: string;
        truck_id: string | null;
        issued: number;
        returned: number;
        standing: number;
        letter: string | null;
        product_name_zh: string;
        product_name_ru: string | null;
        code: string | null;
        vehicle_plate: string | null;
      }[]
    >,
    db.execute(sql`
      SELECT a.entity_id AS handover_id, a.created_at::text AS at, u.full_name AS by_name,
             (a.after->'issueReturned'->>'boxes')::int AS boxes, a.after->'issueReturned'->>'reason' AS reason
        FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.entity_type = 'handover' AND a.entity_id IN (${ids}) AND a.after->'issueReturned' IS NOT NULL
       ORDER BY a.id
    `) as unknown as Promise<
      { handover_id: string; at: string; by_name: string | null; boxes: number; reason: string }[]
    >,
  ]);
  return heads.map((head) => {
    const lines: HandedLine[] = lineRows
      .filter((row) => row.handover_id === head.id)
      .map((row) => ({
        key: lineKey(row.lot_id, row.truck_id),
        lotId: row.lot_id,
        truckId: row.truck_id,
        truck: row.code ? { code: row.code, plate: row.vehicle_plate } : null,
        letter: row.letter,
        zh: row.product_name_zh,
        ru: row.product_name_ru,
        issued: Number(row.issued),
        returned: Number(row.returned),
        standing: Number(row.standing),
      }));
    return {
      id: head.id,
      createdAt: head.createdAt.toISOString(),
      clientId: head.clientId,
      clientCode: head.clientCode,
      clientName: head.clientName,
      personName: head.personName,
      byName: head.byName,
      boxes: lines.reduce((sum, line) => sum + line.issued, 0),
      returned: lines.reduce((sum, line) => sum + line.returned, 0),
      lines,
      returns: returnRows
        .filter((row) => row.handover_id === head.id)
        .map((row) => ({ at: new Date(row.at).toISOString(), byName: row.by_name, boxes: Number(row.boxes), reason: row.reason })),
      right: returnRight(actor, head, now),
    };
  });
}
