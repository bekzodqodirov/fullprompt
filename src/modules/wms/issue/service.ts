import { and, eq, inArray, sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { z } from 'zod';
import { db, type Db, type Tx } from '../../platform/db/client';
import {
  boxes,
  boxMovements,
  clients,
  handovers,
  receiptLots,
  receipts,
  scanEvents,
  users,
  warehouses,
} from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { isBusyError } from '../../platform/db/errors';
import { emitEvent } from '../../platform/events/service';
import { logger } from '../../platform/logger';
import { notifyStaffTelegram, reachOf } from '../../platform/notifications/staff';
import { usersWithPermission, usersWithRoles } from '../../platform/notifications/service';
import { truckName } from '../../platform/text/truck-name';
import { blockingDebtOf, clientBalanceUsd, deferredDealsUsd } from '../finance/service';
import { deferralCover, deferredTotal } from '../debt/rules';
import { gatedAt, uncoveredBoxesOn, unpricedGate, unpricedReceiptsOn } from '../finance/unpriced';
import { releaseArrivalNoticesFor } from '../notices/arrival';
import { claimIssuedNotice } from '../notices/client-claims';
import { countedOutSql, ISSUE_COUNT_REASON, ISSUE_SCAN_REASON } from './counted-out';
import { lineKey } from './party';
import { ISSUABLE_SQL, ISSUABLE_STATUSES, landedByLateral } from './shelf';
import { issueStandsSql } from './stands';

/**
 * Yuk berish — cargo leaving a warehouse into a client's hands (W7;
 * docs/YUK-BERISH.md, the owner, 2026-12-22, answers 1b 2b 3a 4a).
 *
 * The keeper COUNTS cartons out: «this many of this lot, off this truck», for
 * every code of one person at once. Nothing here asks whether the client may
 * have his cargo: the debt gate (Phase 2.1, 0114, 0126) and the price gate
 * (0104) are gone by the owner's word — «qarzga berish degan strikt
 * rule'larni olib tashla». What the client OWED at that moment is still
 * written on the handover, because the register «Qarzga berilgan yuklar» is
 * read from it, and cargo that leaves with no price is still told to the
 * accountant, because nothing else would ever ask for that money.
 */

export type IssueRefusal =
  | 'unauthenticated'
  | 'nothing_chosen'
  | 'too_many'
  | 'changed'
  | 'not_enough'
  | 'box_not_available'
  | 'wrong_client'
  | 'press_mismatch'
  /** This press was written, and everything it handed over has been brought back since. */
  | 'press_undone'
  | 'busy_retry';

export class IssueError extends Error {
  constructor(
    public readonly code: IssueRefusal,
    /** What the sentence on the screen needs: which lot, how many are left. */
    public readonly detail: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/** Cartons one press may hand over. A truck carries 1-3 thousand; this is a typing guard, not a rule. */
export const ISSUE_MAX_BOXES = 20_000;
/** Rows per INSERT — postgres refuses a statement of more than 65 534 parameters. */
const CHUNK = 1000;

const lineSchema = z.object({
  lotId: z.string().uuid(),
  /** The truck these cartons came on; null = received at this warehouse. */
  truckId: z.string().uuid().nullable(),
  /** The crate they stand in; null = loose cartons, and a loose count never reaches into a crate. */
  crateId: z.string().uuid().nullable().default(null),
  n: z.number().int().min(1).max(ISSUE_MAX_BOXES),
  /**
   * «N ta bor» as it stood on the screen when the number was typed. A shelf
   * that has LESS now means a colleague — or this very phone, before its
   * answer was lost — handed some of it out: refused with what happened, or
   * the same 45 cartons go on paper twice (judge W1/K2).
   */
  seen: z.number().int().min(1).max(1_000_000),
  /** Cartons a scanner named — part of the n, never beside it. */
  boxIds: z.array(z.string().uuid()).max(ISSUE_MAX_BOXES).default([]),
});

export const issueCargoSchema = z
  .object({
    /**
     * One id per PRESS, minted by the phone and kept until the press succeeds.
     * The number is a count, so a request sent twice — a lost answer, a double
     * tap — would hand out ANOTHER n cartons; the same id is answered with what
     * the first one did.
     */
    pressId: z.string().uuid(),
    warehouseId: z.string().uuid(),
    /**
     * EVERY code of the opened person, chosen or not. A press is recognised by
     * the handovers it already made, and a retry edited meanwhile may name
     * other codes than the first sending did (judge W2).
     */
    party: z.array(z.string().uuid()).min(1).max(200),
    personName: z.string().trim().min(2).max(200),
    /** Prefilled from the client's card; a client with no phone must not stop the queue. */
    personPhone: z.string().trim().max(50).default(''),
    /** One group per client CODE: the act, the debt and the customer's message are the code's. */
    groups: z
      .array(z.object({ clientId: z.string().uuid(), lines: z.array(lineSchema).min(1).max(3000) }))
      .min(1)
      .max(60),
  })
  .superRefine((input, refine) => {
    const codes = new Set(input.groups.map((group) => group.clientId));
    if (codes.size !== input.groups.length) refine.addIssue({ code: 'custom', message: 'client twice' });
    if ([...codes].some((id) => !input.party.includes(id))) refine.addIssue({ code: 'custom', message: 'party' });
    const lines = input.groups.flatMap((group) => group.lines);
    if (new Set(lines.map((line) => lineKey(line.lotId, line.truckId, line.crateId))).size !== lines.length) {
      refine.addIssue({ code: 'custom', message: 'line twice' });
    }
    for (const line of lines) {
      if (new Set(line.boxIds).size !== line.boxIds.length || line.boxIds.length > line.n) {
        refine.addIssue({ code: 'custom', message: 'named cartons' });
      }
    }
  });
export type IssueCargoInput = z.infer<typeof issueCargoSchema>;

export interface IssuedGroup {
  handoverId: string;
  clientId: string;
  clientCode: string;
  boxes: number;
}

export interface IssueResult {
  groups: IssuedGroup[];
  boxes: number;
  /**
   * This press had already happened: NOTHING moved now, and `groups` says what
   * moved then — for every code of the person, whatever this sending asked.
   */
  replay: boolean;
}

/** The handover one press makes for one code — the same id however often it is sent. */
export function handoverIdOf(pressId: string, clientId: string): string {
  return uuidv5(clientId, pressId);
}

interface Candidate {
  id: string;
  lotId: string;
  clientId: string | null;
  status: string;
  crateId: string | null;
  seq: number;
  truckId: string | null;
}

/** Which cartons a bare count takes: the lowest numbers on the line, the same ones whoever asks. */
function bySeq(a: Candidate, b: Candidate): number {
  return a.seq - b.seq || (a.id < b.id ? -1 : 1);
}

/**
 * Who handed cartons of this lot out here in the last day, and when — said
 * only where what they gave explains the drop. Cartons that left on a truck, or
 * were written off, went down too, and «Aziz 3 ta bergan» about forty missing
 * cartons sends the keeper to argue with the wrong man.
 */
async function lastHandedOut(
  tx: Tx,
  warehouseId: string,
  lotId: string,
  drop: number,
): Promise<{ by?: string; at?: string; gave?: number }> {
  const [row] = (await tx.execute(sql`
    SELECT u.full_name AS by_name, h.created_at::text AS at, count(*)::int AS gave
      FROM handovers h
      JOIN box_movements im ON im.ref_type = 'handover' AND im.ref_id = h.id AND im.cause = 'issued'
      JOIN boxes b ON b.id = im.box_id AND b.lot_id = ${lotId}::uuid
      JOIN users u ON u.id = h.created_by
     WHERE h.warehouse_id = ${warehouseId}::uuid AND h.created_at > now() - interval '1 day'
       AND ${issueStandsSql('im')}
     GROUP BY h.id, u.full_name
     ORDER BY h.created_at DESC
     LIMIT 1
  `)) as unknown as { by_name: string; at: string; gave: number }[];
  return row && Number(row.gave) >= drop ? { by: row.by_name, at: new Date(row.at).toISOString(), gave: Number(row.gave) } : {};
}

/**
 * Of these named cartons, the ones the books did not merely COUNT out of the
 * lot since the phone read them. A colleague's «45 ta» takes the lowest numbers,
 * and one of them may be the carton in this keeper's hand: it goes out as a
 * number like any other, only without its name.
 */
async function notMerelyCountedOut(tx: Tx, warehouseId: string, lotId: string, boxIds: readonly string[]): Promise<string[]> {
  const counted = (await tx.execute(sql`
    SELECT b.id FROM boxes b
     WHERE b.id IN (${sql.join(
       boxIds.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})
       AND b.lot_id = ${lotId}::uuid AND b.current_warehouse_id = ${warehouseId}::uuid AND ${countedOutSql('b')}
  `)) as unknown as { id: string }[];
  const known = new Set(counted.map((row) => row.id));
  return boxIds.filter((id) => !known.has(id));
}

function* chunks<T>(rows: readonly T[]): Generator<T[]> {
  for (let at = 0; at < rows.length; at += CHUNK) yield rows.slice(at, at + CHUNK);
}

/**
 * What an earlier sending of this press handed over, by code — what of it still
 * STANDS: cartons brought back since are not in the customer's hands, and
 * «450 karobka berilgan» about them would send him home without (review W1).
 */
export async function whatThePressDid(
  tx: Db | Tx,
  input: Pick<IssueCargoInput, 'pressId' | 'warehouseId' | 'party'>,
): Promise<IssuedGroup[]> {
  const ids = [...new Set(input.party)].map((clientId) => handoverIdOf(input.pressId, clientId));
  const rows = await tx
    .select({
      handoverId: handovers.id,
      clientId: handovers.clientId,
      warehouseId: handovers.warehouseId,
      clientCode: clients.clientCode,
      boxes: sql<number>`(SELECT count(*) FROM box_movements pm
        WHERE pm.ref_type = 'handover' AND pm.ref_id = ${handovers}.id AND pm.cause = 'issued'
          AND ${issueStandsSql('pm')})`,
    })
    .from(handovers)
    .innerJoin(clients, eq(handovers.clientId, clients.id))
    .where(inArray(handovers.id, ids));
  // An id is minted from the press, so another warehouse's handover under it
  // is a forged post — it is refused, never read back.
  if (rows.some((row) => row.warehouseId !== input.warehouseId)) throw new IssueError('press_mismatch');
  return rows.map((row) => ({
    handoverId: row.handoverId,
    clientId: row.clientId!,
    clientCode: row.clientCode,
    boxes: Number(row.boxes),
  }));
}

/**
 * Every carton the lines could take, LOCKED in id order (the order every
 * other writer of cartons keeps), with the truck each came on.
 *
 * The lock is taken by a query of its own: `FOR UPDATE` re-checks its WHERE
 * after a wait, so a carton a colleague handed out meanwhile simply is not
 * here any more. The trucks are read after it, over rows nobody can move.
 */
async function lockShelf(tx: Tx, warehouseId: string, lotIds: string[]): Promise<Candidate[]> {
  const ids = sql.join(
    lotIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const locked = (await tx.execute(sql`
    SELECT b.id FROM boxes b
     WHERE b.lot_id IN (${ids}) AND b.current_warehouse_id = ${warehouseId}::uuid AND b.status IN ${ISSUABLE_SQL}
     ORDER BY b.id
       FOR UPDATE
  `)) as unknown as { id: string }[];
  const mine = new Set(locked.map((row) => row.id));
  const rows = (await tx.execute(sql`
    SELECT b.id, b.lot_id, b.status, b.crate_id, b.seq_in_lot, r.client_id, ld.truck_id
      FROM boxes b
      JOIN receipt_lots rl ON rl.id = b.lot_id
      JOIN receipts r ON r.id = rl.receipt_id
      LEFT JOIN ${landedByLateral('b.id', warehouseId)} ld ON true
     WHERE b.lot_id IN (${ids}) AND b.current_warehouse_id = ${warehouseId}::uuid AND b.status IN ${ISSUABLE_SQL}
  `)) as unknown as {
    id: string;
    lot_id: string;
    status: string;
    crate_id: string | null;
    seq_in_lot: number;
    client_id: string | null;
    truck_id: string | null;
  }[];
  return rows
    .filter((row) => mine.has(row.id))
    .map((row) => ({
      id: row.id,
      lotId: row.lot_id,
      clientId: row.client_id,
      status: row.status,
      crateId: row.crate_id,
      seq: Number(row.seq_in_lot),
      truckId: row.truck_id,
    }));
}

/**
 * Hand cargo to a client — or to one person under several codes — by count.
 *
 * ONE transaction: either everybody's cartons move or nobody's. One handover
 * per code. The ONLY writer of `issued_to_client` (a wire test pins it).
 */
export async function issueCargo(input: IssueCargoInput, ctx: AuditContext): Promise<IssueResult> {
  if (!ctx.actorId) throw new IssueError('unauthenticated');
  const actorId = ctx.actorId;
  const lines = input.groups.flatMap((group) => group.lines);
  const asked = lines.reduce((sum, line) => sum + line.n, 0);
  if (asked === 0) throw new IssueError('nothing_chosen');
  if (asked > ISSUE_MAX_BOXES) throw new IssueError('too_many', { max: ISSUE_MAX_BOXES });

  // Read on the POOL before the transaction opens (#714): what each code owes,
  // and which deal «muddat» excuses how much of it — recorded, never judged.
  const owed = new Map(
    await Promise.all(
      input.groups.map(async ({ clientId }) => {
        const [balance, deals] = await Promise.all([clientBalanceUsd(clientId), deferredDealsUsd(clientId)]);
        return [clientId, { balance, deals, deferred: deferredTotal(deals) }] as const;
      }),
    ),
  );

  let result: { groups: IssuedGroup[]; replay: boolean; boxIds: string[] };
  try {
    result = await db.transaction(async (tx) => {
      // A person is waiting at the counter: a carton another press holds is
      // said in seconds, not discovered after a minute of silence.
      await tx.execute(sql`SET LOCAL lock_timeout = '10s'`);
      // Two sendings of one press queue here, so the second reads the first's
      // handovers instead of counting out new cartons beside it.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`issue:${input.pressId}`}))`);
      const before = await whatThePressDid(tx, input);
      if (before.length > 0) {
        const standing = before.filter((group) => group.boxes > 0);
        // Written and brought back since: the press is spent, and the cartons
        // are on the shelf — the next press is a new one, with its own id.
        if (standing.length === 0) throw new IssueError('press_undone');
        return { groups: standing, replay: true, boxIds: [] };
      }

      const shelf = await lockShelf(tx, input.warehouseId, [...new Set(lines.map((line) => line.lotId))]);
      const byLine = new Map<string, Candidate[]>();
      for (const box of shelf) {
        const key = lineKey(box.lotId, box.truckId, box.crateId);
        const line = byLine.get(key);
        if (line) line.push(box);
        else byLine.set(key, [box]);
      }

      const wh = (await tx.query.warehouses.findFirst({ where: eq(warehouses.id, input.warehouseId) }))!;
      const groups: IssuedGroup[] = [];
      const boxIds: string[] = [];
      for (const group of input.groups) {
        const picked: Candidate[] = [];
        for (const line of group.lines) {
          const pool = byLine.get(lineKey(line.lotId, line.truckId, line.crateId)) ?? [];
          if (pool.some((box) => box.clientId !== group.clientId)) throw new IssueError('wrong_client');
          if (pool.length < line.seen) {
            throw new IssueError('changed', {
              lotId: line.lotId,
              have: pool.length,
              ...(await lastHandedOut(tx, input.warehouseId, line.lotId, line.seen - pool.length)),
            });
          }
          const named = new Set(line.boxIds);
          const scanned = pool.filter((box) => named.has(box.id));
          if (scanned.length !== named.size) {
            const missing = line.boxIds.filter((id) => !scanned.some((box) => box.id === id));
            const strange = await notMerelyCountedOut(tx, input.warehouseId, line.lotId, missing);
            // A carton in the keeper's hand that is not on this shelf line is
            // not a number to round down: he is told WHICH, or the same press
            // is refused for ever (review KEEP-10).
            if (strange.length > 0) {
              throw new IssueError('box_not_available', { lotId: line.lotId, boxIds: strange.join(',') });
            }
          }
          if (pool.length < line.n) throw new IssueError('not_enough', { lotId: line.lotId, have: pool.length });
          const rest = pool.filter((box) => !named.has(box.id)).sort(bySeq);
          picked.push(...scanned, ...rest.slice(0, line.n - scanned.length));
        }
        const scannedIds = new Set(group.lines.flatMap((line) => line.boxIds));
        groups.push(
          await handOver(tx, { input, ctx, actorId, warehouse: wh, clientId: group.clientId, picked, scannedIds, owed: owed.get(group.clientId)! }),
        );
        boxIds.push(...picked.map((box) => box.id));
      }
      return { groups, replay: false, boxIds };
    });
  } catch (err) {
    if (isBusyError(err)) throw new IssueError('busy_retry');
    throw err;
  }

  // AFTER the commit — a Telegram row must never be able to roll a handover
  // back. A fault leaves a line in the logs: this message is the only control
  // left on cargo that went out with nobody charged for it.
  if (!result.replay) {
    await notifyUnpricedIssued(result.boxIds, input.warehouseId, actorId).catch((err: unknown) =>
      logger.error({ err, pressId: input.pressId }, '[unpriced-issued] accountant not told'),
    );
  }
  return {
    groups: result.groups,
    boxes: result.groups.reduce((sum, group) => sum + group.boxes, 0),
    replay: result.replay,
  };
}

/** One code's part of the press: its handover, its cartons, its history, its messages. */
async function handOver(
  tx: Tx,
  a: {
    input: IssueCargoInput;
    ctx: AuditContext;
    actorId: string;
    warehouse: typeof warehouses.$inferSelect;
    clientId: string;
    picked: Candidate[];
    scannedIds: ReadonlySet<string>;
    owed: { balance: number; deals: Awaited<ReturnType<typeof deferredDealsUsd>>; deferred: number };
  },
): Promise<IssuedGroup> {
  const { input, actorId, clientId, picked, owed } = a;
  const handoverId = handoverIdOf(input.pressId, clientId);
  const blocking = blockingDebtOf(owed.balance, owed.deferred);
  // Which «muddat» covered how much of this balance, and whose it was.
  const covered = deferralCover(owed.balance, owed.deals);
  await tx.insert(handovers).values({
    id: handoverId,
    clientId,
    warehouseId: input.warehouseId,
    kind: 'issued_to_client',
    personName: input.personName,
    personPhone: input.personPhone,
    // What the client owed at this moment (0114), stored and never recomputed:
    // the register lists a release on debt from these. No tick, no reason, no
    // approval any more — nobody is asked (1b).
    owedUsd: owed.balance.toFixed(2),
    blockingUsd: blocking.toFixed(2),
    deferredUsd: owed.deferred.toFixed(2),
    deferrals: covered.length > 0 ? covered : null,
    createdBy: actorId,
  });

  const scannedAt = new Date();
  for (const part of chunks(picked)) {
    await tx
      .update(boxes)
      .set({ status: 'issued', crateId: null, statusReason: 'issued_to_client' })
      .where(inArray(boxes.id, part.map((box) => box.id)));
    await tx.insert(boxMovements).values(
      part.map((box) => ({
        boxId: box.id,
        fromWarehouseId: input.warehouseId,
        toWarehouseId: input.warehouseId,
        fromStatus: box.status,
        toStatus: 'issued',
        cause: 'issued',
        refType: 'handover',
        refId: handoverId,
        actorId,
      })),
    );
    await tx.insert(scanEvents).values(
      part.map((box) => ({
        clientEventUuid: uuidv5(box.id, handoverId),
        boxId: box.id,
        handoverId,
        type: 'issue',
        method: 'manual',
        // A carton somebody held, or one the count took off the shelf — the
        // record says which, because a counted code is the system's choice.
        manualReason: a.scannedIds.has(box.id) ? ISSUE_SCAN_REASON : ISSUE_COUNT_REASON,
        scannedBy: actorId,
        scannedAt,
      })),
    );
  }

  // What was HANDED, by goods. The payload feeds the staff message, and
  // «yukingiz berildi» with a bare box count was the owner's complaint. Weight
  // and volume are a SHARE of the lot, exactly as the arrival notice computes
  // them: a box carries no weight of its own, the lot does.
  const issuedRows = await tx
    .select({
      letter: receiptLots.letter,
      nameRu: receiptLots.productNameRu,
      nameZh: receiptLots.productNameZh,
      lotBoxes: receiptLots.boxCount,
      lotKg: receiptLots.totalWeightKg,
      lotM3: receiptLots.totalVolumeM3,
      issued: sql<number>`count(${boxes.id})`,
    })
    .from(boxMovements)
    .innerJoin(boxes, eq(boxMovements.boxId, boxes.id))
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .where(and(eq(boxMovements.refType, 'handover'), eq(boxMovements.refId, handoverId), eq(boxMovements.cause, 'issued')))
    .groupBy(receiptLots.id)
    .orderBy(receiptLots.letter, receiptLots.id);
  // The ArrivedLot wire shape, so the renderer draws a handover the way it
  // already draws an arrival.
  const issuedLots = issuedRows.map((row) => {
    const share = Number(row.lotBoxes) > 0 ? Number(row.issued) / Number(row.lotBoxes) : 0;
    return {
      letter: row.letter,
      productNameZh: row.nameZh,
      productNameRu: row.nameRu,
      boxCount: Number(row.issued),
      totalWeightKg: Number(row.lotKg ?? 0) * share,
      totalVolumeM3: Number(row.lotM3 ?? 0) * share,
    };
  });
  const [client] = await tx.select({ code: clients.clientCode }).from(clients).where(eq(clients.id, clientId));
  const [remaining] = await tx
    .select({ n: sql<number>`count(*)` })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .where(
      and(
        eq(receipts.clientId, clientId),
        eq(boxes.currentWarehouseId, input.warehouseId),
        inArray(boxes.status, [...ISSUABLE_STATUSES]),
      ),
    );

  await writeAudit(tx, { ...a.ctx, warehouseId: input.warehouseId }, {
    entityType: 'handover',
    entityId: handoverId,
    action: 'create',
    after: {
      clientId,
      boxCount: picked.length,
      personName: input.personName,
      // The debt the cargo left under (0114), when there was one.
      ...(owed.balance > 0.009
        ? { debt: { owedUsd: owed.balance, blockingUsd: blocking, deferredUsd: owed.deferred } }
        : {}),
    },
  });
  await emitEvent(tx, {
    type: 'BoxIssued',
    payload: {
      handoverId,
      clientId,
      warehouseId: input.warehouseId,
      warehouseCode: a.warehouse.code,
      boxCount: picked.length,
      lots: issuedLots,
      weightKg: issuedLots.reduce((sum, lot) => sum + lot.totalWeightKg, 0),
      volumeM3: issuedLots.reduce((sum, lot) => sum + lot.totalVolumeM3, 0),
      remaining: Number(remaining?.n ?? 0),
      personName: input.personName,
      personPhone: input.personPhone,
    },
    entityType: 'handover',
    entityId: handoverId,
    actorId,
  });
  // The customer's «yukingiz berildi» (round C): a claimed notice in this
  // transaction, sent by the notices sweep from the handover's own cartons.
  await claimIssuedNotice(tx, clientId, handoverId);
  await releaseArrivalNoticesFor(tx, clientId, [...new Set(picked.flatMap((box) => (box.truckId ? [box.truckId] : [])))]);
  return { handoverId, clientId, clientCode: client?.code ?? '', boxes: picked.length };
}

/**
 * Who hears «narxsiz yuk berildi» — the ACCOUNTANT (his 2b: «buxgalterga
 * faqat xabar borsin»), by role and while the role still reads the company's
 * reports. When not one of them can be REACHED — nobody holds the role, no
 * Telegram linked, or the only one is the presser — everybody who reads the
 * reports: this message is the one control left on such cargo, and a row
 * settled «telegram not linked» is on no screen (judge ACC-7). A person's own
 * mute is their word and is not worked around.
 */
export async function unpricedIssuedAudience(presserId: string): Promise<string[]> {
  const [readers, accountants] = await Promise.all([
    usersWithPermission('finance.reports'),
    usersWithRoles(['accountant']),
  ]);
  const named = accountants.filter((id) => id !== presserId && readers.includes(id));
  const reach = await reachOf(named, 'UnpricedIssued');
  return named.some((id) => reach.get(id) !== 'no_chat') ? named : readers;
}

/**
 * «💰 Narxsiz yuk berildi» — ONE message per press, whatever the number of
 * codes. Which cartons it is about is the price rule's own question
 * (`uncoveredBoxesOn`, `gatedAt`): landed off one of our trucks on or after
 * the accounting day, covered by no live price. Plain Uzbek, the sibling
 * `notifyLoadSummary`'s convention.
 */
async function notifyUnpricedIssued(boxIds: string[], warehouseId: string, actorId: string): Promise<void> {
  // No first day set = every carton counts: while there was a ban an empty
  // setting switched it off, but this message is what he asked for in its
  // place (2b), and an emptied box must not silence it (judge REM-5).
  const gate = await unpricedGate();
  const open = (await uncoveredBoxesOn(db, { kind: 'boxes', boxIds }, { landedOnly: true })).filter(
    (box) => gate.state === 'off' || gatedAt(box.roadLandedAt, gate),
  );
  if (open.length === 0) return;
  const userIds = await unpricedIssuedAudience(actorId);
  if (userIds.length === 0) return;
  const receiptIds = [...new Set(open.map((box) => box.receiptId))];
  const [labels, wh, actor] = await Promise.all([
    // The trucks THESE cartons rode: asked by prixod, one that came on two
    // trucks named both, and the accountant priced the wrong one.
    unpricedReceiptsOn(db, { kind: 'boxes', boxIds: open.map((box) => box.boxId) }),
    db.query.warehouses.findFirst({ where: eq(warehouses.id, warehouseId) }),
    db.query.users.findFirst({ where: eq(users.id, actorId) }),
  ]);
  const perReceipt = new Map<string, number>();
  for (const box of open) perReceipt.set(box.receiptId, (perReceipt.get(box.receiptId) ?? 0) + 1);
  const labelOf = new Map(labels.map((row) => [row.receiptId, row]));
  const codes = [...new Set(receiptIds.flatMap((id) => (labelOf.get(id) ? [labelOf.get(id)!.clientCode] : [])))];
  const rows = receiptIds.slice(0, 8).map((id) => {
    const row = labelOf.get(id);
    // Each truck with its plate (`truckName`, 2026-12-10); the text is built
    // here, when the cargo goes out — a plate typed later is not on it.
    const trucks = row?.arrivalTrucks.map((truck) => truckName(truck.code, truck.plate)).join(', ');
    return `${row?.clientCode ?? '—'}: ${perReceipt.get(id)} karobka · prixod ${row?.number ?? '—'}${trucks ? ` (${trucks})` : ''}`;
  });
  await notifyStaffTelegram({
    userIds,
    type: 'UnpricedIssued',
    exceptUserId: actorId,
    text:
      `💰 Narxsiz yuk berildi — ${codes.join(', ')} · ${wh?.code ?? ''}\n` +
      rows.join('\n') +
      (receiptIds.length > rows.length ? `\n… +${receiptIds.length - rows.length}` : '') +
      `\nBerdi: ${actor?.fullName ?? '—'}` +
      `\n${process.env.APP_URL ?? ''}/finance/narxsiz`,
  });
}

