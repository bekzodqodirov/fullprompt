import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../platform/db/client';
import {
  attachments,
  boxes,
  boxMovements,
  clients,
  costEntries,
  productDictionary,
  receiptLots,
  receipts,
  users,
  warehouses,
} from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { emitEvent } from '../../platform/events/service';
import { notifyStaffTelegram } from '../../platform/notifications/staff';
import { usersWithPermission } from '../../platform/notifications/service';
import { getSetting } from '../../platform/settings/service';
import { canLogInSql } from '../../platform/users/login';
import { assignLetters } from '../sequencer';
import { nextBoxCodes, nextReceiptNumber } from '../codes';
import { splitForCorrection } from './box-state';
import { voidBoxRows } from './void-box';
import {
  announceArrivalDiff,
  closeExpectedById,
  closeExpectedOnReceipt,
} from '../arrivals/service';
import { priceControlOnReceipt } from '../deals/service';
import { arrivalTotals } from '../../platform/notifications/receipt-arrival';
import { receiptCalcPayload, receiptDealInTx } from './deal-state';
import { calcStateOptions } from './calc-state';
import { claimForReceipt, lockTripOrigins, planFactoryReady, releaseReceipt, settleTripLoads, type FactoryChange } from '../planning/factory';
import { notifyFactoryChanges } from '../planning/factory-notice';
import { stampCalcLink } from '../calc/link';
import { computeLotTotals } from './math';
import { costOrphanedByVoid, lockCostsTouchingLots } from '../costing/void-guard';
import { MAX_NATIVE_AMOUNT } from '../finance/money-bounds';
import { receiptHasCompensation } from '../finance/compensation-follow';
import { claimReceivedNotice } from '../notices/client-claims';
import { receivedAtFor, receivedDayRefusal, type ReceivedDayRefusal } from './received-day';
import { stampFor } from '../staff/stamp';
import { ftlReady, inheritFromDealTx } from '../ftl/service';
import type { FtlDoor } from '../ftl/door';
import { lotZhLabelSql } from './lot-name';

export const lotInputSchema = z
  .object({
    id: z.string().uuid(), // client-generated: attachments are pre-bound to it
    productNameZh: z.string().trim().min(1).max(300),
    productNameRu: z.string().trim().max(300).optional().or(z.literal('')),
    boxCount: z.number().int().min(1).max(10_000),
    dimsMode: z.enum(['uniform', 'mixed']),
    // Operators measure to the half-centimeter — accept decimals, store rounded
    // (cm columns are integers per spec 4.6).
    boxLengthCm: z.number().min(1).max(1000).transform(Math.round).optional(),
    boxWidthCm: z.number().min(1).max(1000).transform(Math.round).optional(),
    boxHeightCm: z.number().min(1).max(1000).transform(Math.round).optional(),
    boxWeightKg: z.number().min(0.001).max(10_000).optional(),
    totalWeightKg: z.number().min(0.001).max(1_000_000).optional(),
    totalVolumeM3: z.number().min(0.0001).max(10_000).optional(),
    /** Free-text remark per line (owner's Kashgar file has notes like "loader miscounted"). */
    note: z.string().trim().max(500).optional().or(z.literal('')),
    /**
     * «QR yopishtirilmadi» (0112, Q8): no sticker of ours goes on these
     * cartons — the office counts them. Optional and never `.default()`, or
     * z.infer makes it required on every receipt a test or a seed builds (#591).
     */
    qrSkipped: z.boolean().optional(),
    // No factory barcode (0112's Q10 c, retired 2026-09-29 — DECISIONS #1224).
    // The object stays NON-strict on purpose: a phone still running the old
    // bundle posts `factoryBarcode`, and zod strips the key instead of
    // refusing the prixod.
  })
  .refine(
    (lot) =>
      lot.dimsMode === 'uniform'
        ? lot.boxLengthCm && lot.boxWidthCm && lot.boxHeightCm && lot.boxWeightKg
        : lot.totalWeightKg && lot.totalVolumeM3,
    { message: 'dims incomplete for mode' },
  );

export const extraCostSchema = z.object({
  costTypeId: z.string().uuid(),
  // The column's bound (U44); past the dollar ceiling the conversion leaves
  // the cost unconverted rather than overflowing (`recomputeEntry`).
  amount: z.number().min(0.01).max(MAX_NATIVE_AMOUNT),
  currency: z.string().length(3),
  note: z.string().trim().max(500).optional().or(z.literal('')),
});

/** A colleague picked from the warehouse's people, or a typed name for somebody with no login. */
export const receivedBySchema = z.union([
  z.object({ userId: z.string().uuid() }).strict(),
  z.object({ name: z.string().trim().min(2).max(120) }).strict(),
]);
export type ReceivedBy = z.infer<typeof receivedBySchema>;

export const confirmReceiptSchema = z.object({
  receiptId: z.string().uuid(), // client-generated (idempotency + attachment pre-binding)
  warehouseId: z.string().uuid(),
  clientId: z.string().uuid().nullable(), // null ⇒ unclaimed intake
  sourceNote: z.string().trim().max(500).optional().or(z.literal('')),
  /** Marking written on unknown-code boxes; required path when clientId is null. */
  unclaimedMarking: z.string().trim().max(50).optional().or(z.literal('')),
  lots: z.array(lotInputSchema).min(1).max(50),
  extraCosts: z.array(extraCostSchema).max(20).default([]),
  /**
   * The job this cargo was quoted under, when the receiving screen was told.
   * Optional for ever: plenty of cargo arrives with no quote behind it, and
   * that case is exactly what the price-control alert shouts about.
   */
  dealId: z.string().uuid().nullable().optional(),
  /**
   * Set when the operator tapped «Qabul qilish» on a specific promise: that
   * exact expected arrival is closed by this receipt — no guessing — and its
   * author is told when the numbers differ.
   */
  expectedArrivalId: z.string().uuid().nullable().optional(),
  /**
   * The factory stop this cargo came off (0100, «zavod reysi»), when the
   * operator opened the screen from the truck's «Qabul qilish». Checked IN
   * the transaction against the stop's own truck — live, heading here — and
   * written on the receipt's INSERT, so the truck's cost reaches these boxes.
   */
  pickupStopId: z.string().uuid().nullable().optional(),
  /**
   * Which of that stop's lines this prixod answers (0133) — one per LOT the
   * operator kept (a lot made from a line names it; a deleted lot takes its
   * line out, so a partial delivery answers only what came). Absent or empty
   * from an older phone or a pre-deploy draft: derived instead
   * (`answerLinesInTx`). Never a `.default()` (#591); the service reads empty
   * and absent alike, and ids without a stop are refused.
   */
  pickupLineIds: z.array(z.string().uuid()).max(40).optional(),
  /**
   * The door's «Bu qolgan qismi — reysga qo'shimcha» (0133): the operator's
   * answer to `pickup_line_answered` — the rest of cargo whose line another
   * prixod already answered. Linked to the trip (its cartons carry the
   * truck's cost), answering no line.
   */
  pickupExtra: z.boolean().optional(),
  /**
   * The trips the operator answered «Yo'q» about at the door (0133) — the
   * person holding the boxes said «not from this truck». Recorded on the
   * create audit row (no column), so the logist's candidate list can say so
   * before a one-tap link overrides a floor fact.
   */
  pickupDeclined: z.array(z.string().uuid()).max(20).optional(),
  /**
   * The office receipt (0112, the owner's Q9 b): the REAL day the cargo came,
   * and who physically took it in. Refused unless the caller says the actor
   * may enter on the floor's behalf (`opts.onBehalf`) — see `officeFacts`.
   */
  receivedDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  receivedBy: receivedBySchema.optional(),
});

export type ConfirmReceiptInput = z.infer<typeof confirmReceiptSchema>;

/** A trip's refusal at the receive door, in a code the wizard can say. */
function pickupRefusal(code: string): ReceiptError {
  if (code === 'closed') return new ReceiptError('pickup_closed');
  if (code === 'line_answered') return new ReceiptError('pickup_line_answered');
  if (code === 'line_not_on_stop') return new ReceiptError('pickup_line_not_on_stop');
  if (code === 'line_owner_mismatch') return new ReceiptError('pickup_line_owner_mismatch');
  return new ReceiptError('pickup_invalid', code);
}

export class ReceiptError extends Error {
  constructor(
    public readonly code:
      | 'warehouse_not_found'
      | 'client_not_found'
      | 'photo_required'
      | 'already_confirmed'
      | 'pickup_invalid'
      // 0133 — their own codes, so the wizard can say them (a detail behind
      // `pickup_invalid` reads as the generic sentence).
      | 'pickup_closed'
      | 'pickup_line_answered'
      | 'pickup_line_not_on_stop'
      | 'pickup_line_owner_mismatch'
      // The office receipt (0112, Q9 b).
      | 'on_behalf_forbidden'
      | 'receiver_required'
      | 'receiver_invalid'
      // A posted cost (docs/SARFLAR.md §8.2): the door is closed.
      | 'extra_costs_retired'
      | ReceivedDayRefusal,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface ConfirmedLotSummary {
  lotId: string;
  letter: string;
  productNameZh: string;
  productNameRu: string | null;
  boxCount: number;
  totalWeightKg: number;
  totalVolumeM3: number;
  /** Declared stickerless at the door (0112) — the success screen prints none for it. */
  qrSkipped: boolean;
}

/**
 * The W1 confirm transaction (spec 6.1 step 5): assigns letters under the
 * warehouse lock, generates boxes with short codes, writes movements, emits
 * `ReceiptConfirmed`. Idempotent by the client-generated receipt id — a retry
 * (offline sync, double tap) returns the already-confirmed receipt.
 */
export async function confirmReceipt(
  input: ConfirmReceiptInput,
  ctx: AuditContext,
  /**
   * `onBehalf`: the actor may enter this prixod for the floor — the office
   * count door (`mayCountMove`, plans.manage in scope), asked by the ACTION.
   * Absent = refused (#531): a service that trusted the form would let any
   * operator back-date cargo by posting two extra fields.
   *
   * `ftlDoor`: the presser's LTL/FTL door (0135), asked by the ACTION. The
   * prixod inherits its deal's FTL only when the presser may reach it — the
   * office, or the seller the prixod is stamped to; absent = no inheritance
   * (a posted deal id must not take a colleague's cargo out of his KPI).
   */
  opts: { onBehalf?: boolean; ftlDoor?: FtlDoor } = {},
): Promise<{ receiptId: string; number: string; lots: ConfirmedLotSummary[]; alreadyConfirmed: boolean }> {
  const existing = await db.query.receipts.findFirst({
    where: eq(receipts.id, input.receiptId),
  });
  if (existing) {
    const lots = await confirmedLotSummaries(input.receiptId);
    return { receiptId: existing.id, number: existing.number!, lots, alreadyConfirmed: true };
  }

  // The receipt's own money door is CLOSED (docs/SARFLAR.md §8.2): no screen
  // has sent a cost since #1045, and a hand-built post was the one way left
  // to write a cargo cost past the cost door — its grant, its payer rules,
  // the truck lock and the twin warning. Money the warehouse spent goes
  // through the «Rasxod xabari»; a prixod's cost through its own card.
  if (input.extraCosts.length > 0) throw new ReceiptError('extra_costs_retired');

  const warehouse = await db.query.warehouses.findFirst({
    where: eq(warehouses.id, input.warehouseId),
  });
  if (!warehouse) throw new ReceiptError('warehouse_not_found');

  if (input.clientId) {
    const client = await db.query.clients.findFirst({ where: eq(clients.id, input.clientId) });
    if (!client) throw new ReceiptError('client_not_found');
  }
  // Pool reads, before the transaction (#714).
  const office = await officeFacts(input, opts, warehouse, ctx.actorId ?? null);

  // Min-1-photo per lot (spec 6.1): attachments were uploaded against the
  // client-generated lot ids before confirm.
  const lotIds = input.lots.map((l) => l.id);
  const photoRows = await db
    .select({ entityId: attachments.entityId, n: sql<number>`count(*)` })
    .from(attachments)
    .where(
      sql`${attachments.entityType} = 'receipt_lot' AND ${attachments.entityId} IN ${lotIds} AND ${attachments.kind} = 'photo'`,
    )
    .groupBy(attachments.entityId);
  const photoCounts = new Map(photoRows.map((r) => [r.entityId, Number(r.n)]));
  for (const lot of input.lots) {
    if (!photoCounts.get(lot.id)) throw new ReceiptError('photo_required', lot.productNameZh);
  }

  const chargeableFactor = await getSetting('chargeable_weight_factor');
  // Read here and not where it is used: `priceControlOnReceipt` runs INSIDE
  // the transaction below, and a settings read from in there goes through the
  // pool for a connection the transaction is already holding one of (#714).
  const deviationThreshold = await getSetting('deal_deviation_threshold_pct');

  // The promise this receipt answers, when it names one — read inside the
  // transaction, told about OUTSIDE it: a Telegram row must not be able to
  // roll back a warehouse's receipt, nor exist for one that rolled back.
  let closedArrival: Awaited<ReturnType<typeof closeExpectedById>> = null;

  // LTL / FTL (0135): may this prixod inherit its deal's FTL? A pool probe,
  // before the transaction (#714) — on a schema one migration behind the
  // prixod is simply LTL, and receiving never depends on the round (#735).
  const ftlDoor = opts.ftlDoor ?? null;
  const ftlOn = input.clientId && input.dealId && ftlDoor ? await ftlReady() : false;

  // «Bitimsiz / hisobsiz yuk» (0153, §J8): both probes on the POOL, before the
  // transaction (#714) — the state is read on the transaction's own handle
  // below, and one migration behind the seller's message is today's.
  const calcProbe = input.clientId ? await calcStateOptions() : null;

  // A plan may already have promised this factory cargo to a truck (0156): a
  // pool probe, before the transaction (#714).
  const factoryOn = input.pickupStopId ? await planFactoryReady() : null;
  let factoryChanges: FactoryChange[] = [];

  let pickupId: string | null = null;
  const result = await db.transaction(async (tx) => {
    // The deal row FOR SHARE first — linkReceipt's order (deal → kpi → receipt
    // rows): the deal's own cascade holds it FOR NO KEY UPDATE, so the office
    // turning the deal FTL (or back) and this prixod landing on it cannot
    // interleave, each blind to the other's uncommitted half, and leave the
    // prixod LTL on an FTL deal (or FTL on an LTL one).
    if (ftlOn) await tx.execute(sql`SELECT 1 FROM deals WHERE id = ${input.dealId}::uuid FOR SHARE`);
    if (input.pickupLineIds?.length && !input.pickupStopId) throw new ReceiptError('pickup_invalid', 'validation');
    if (input.pickupStopId) {
      const { assertStopReceivable, PickupError } = await import('../pickups/service');
      try {
        pickupId = (await assertStopReceivable(tx, input.pickupStopId, warehouse.id, 'door')).id;
      } catch (err) {
        if (err instanceof PickupError) throw pickupRefusal(err.code);
        throw err;
      }
    }
    const number = await nextReceiptNumber(tx, warehouse);
    const [receipt] = await tx
      .insert(receipts)
      .values({
        id: input.receiptId,
        number,
        warehouseId: warehouse.id,
        clientId: input.clientId,
        // Whose cargo it is ON THE DAY it came (0117, his 2a) — in the same
        // statement as the client, so no reader ever sees one without the
        // other. Unclaimed cargo stamps NULL and is stamped at its claim —
        // and binds no id at all: an absent client renders as NOTHING in the
        // fragment, and `= ::uuid` is a syntax error (the suite's own
        // unclaimed receipts found it).
        salesManagerId: input.clientId ? stampFor(sql`${input.clientId}::uuid`) : null,
        status: 'confirmed',
        sourceNote: input.sourceNote || null,
        unclaimedMarking: input.clientId ? null : input.unclaimedMarking || null,
        createdBy: ctx.actorId!,
        confirmedAt: new Date(),
        confirmedBy: ctx.actorId,
        clientEventUuid: input.receiptId,
        // Only when the cargo actually belongs to this client's job; a deal
        // filed against the wrong client would make two clients' money wrong.
        dealId: input.clientId ? input.dealId ?? null : null,
        pickupStopId: input.pickupStopId ?? null,
        receivedByUserId: office.receivedByUserId,
        receivedByName: office.receivedByName,
        // Only a PAST day is written; the entry day keeps the column's now(),
        // so received_at = created_at as on every floor-typed prixod. The
        // number above and the box codes below keep the entry clock.
        ...(office.receivedAt ? { receivedAt: office.receivedAt } : {}),
      })
      .returning();
    if (pickupId) {
      const { answerLinesInTx, arriveOnReceipt, closeIfAnsweredInTx, PickupError } = await import(
        '../pickups/service'
      );
      // The prixod remembers the lines it answers, under the trip lock
      // `assertStopReceivable` took — a second receive of the same line is
      // refused here (the DOOR's fence), and the last answered line closes
      // the trip (his 1a).
      try {
        await answerLinesInTx(
          tx,
          {
            receiptId: receipt!.id,
            stopId: input.pickupStopId!,
            lineIds: input.pickupLineIds?.length ? input.pickupLineIds : null,
            owner: { clientId: input.clientId, marking: input.clientId ? null : input.unclaimedMarking || null },
            mode: 'door',
            extra: input.pickupExtra === true,
          },
          ctx.actorId ?? null,
        );
      } catch (err) {
        if (err instanceof PickupError) throw pickupRefusal(err.code);
        throw err;
      }
      await arriveOnReceipt(tx, pickupId);
      await closeIfAnsweredInTx(tx, pickupId, { ...ctx, warehouseId: warehouse.id });
    }

    const letters = await assignLetters(tx, warehouse.id, input.lots.length);

    const summaries: ConfirmedLotSummary[] = [];
    for (const [i, lotInput] of input.lots.entries()) {
      const totals = computeLotTotals(
        lotInput.dimsMode === 'uniform'
          ? {
              dimsMode: 'uniform',
              boxCount: lotInput.boxCount,
              boxLengthCm: lotInput.boxLengthCm!,
              boxWidthCm: lotInput.boxWidthCm!,
              boxHeightCm: lotInput.boxHeightCm!,
              boxWeightKg: lotInput.boxWeightKg!,
            }
          : {
              dimsMode: 'mixed',
              boxCount: lotInput.boxCount,
              totalWeightKg: lotInput.totalWeightKg!,
              totalVolumeM3: lotInput.totalVolumeM3!,
            },
        chargeableFactor,
      );
      const assignment = letters[i]!;

      const [lot] = await tx
        .insert(receiptLots)
        .values({
          id: lotInput.id,
          receiptId: receipt!.id,
          seq: i + 1,
          letter: assignment.letter,
          cycleNo: assignment.cycleNo,
          productNameZh: lotInput.productNameZh,
          productNameRu: lotInput.productNameRu || null,
          boxCount: lotInput.boxCount,
          dimsMode: lotInput.dimsMode,
          boxLengthCm: lotInput.boxLengthCm ?? null,
          boxWidthCm: lotInput.boxWidthCm ?? null,
          boxHeightCm: lotInput.boxHeightCm ?? null,
          boxWeightKg: lotInput.boxWeightKg?.toString() ?? null,
          totalWeightKg: totals.totalWeightKg.toString(),
          totalVolumeM3: totals.totalVolumeM3.toString(),
          note: lotInput.note || null,
          // The same clock as the boxes minted below (the transaction's), so
          // every carton of the lot starts QR-siz: none has a label stamp yet.
          qrSkippedAt: lotInput.qrSkipped ? sql`now()` : null,
        })
        .returning();

      const codes = await nextBoxCodes(tx, warehouse, lotInput.boxCount);
      const boxRows = codes.map((shortCode, idx) => ({
        lotId: lot!.id,
        shortCode,
        seqInLot: idx + 1,
        status: 'in_stock',
        currentWarehouseId: warehouse.id,
      }));
      const insertedBoxes = await tx
        .insert(boxes)
        .values(boxRows)
        .returning({ id: boxes.id });
      await tx.insert(boxMovements).values(
        insertedBoxes.map((b) => ({
          boxId: b.id,
          toWarehouseId: warehouse.id,
          fromStatus: null,
          toStatus: 'in_stock',
          cause: 'receipt',
          refType: 'receipt',
          refId: receipt!.id,
          actorId: ctx.actorId,
        })),
      );

      // Grow the product dictionary from real usage (spec §8).
      await tx
        .insert(productDictionary)
        .values({
          zh: lotInput.productNameZh,
          ru: lotInput.productNameRu || null,
          usageCount: 1,
          source: 'manual',
        })
        .onConflictDoUpdate({
          target: productDictionary.zh,
          set: {
            usageCount: sql`${productDictionary.usageCount} + 1`,
            ru: sql`COALESCE(${productDictionary.ru}, ${lotInput.productNameRu || null})`,
          },
        });

      summaries.push({
        lotId: lot!.id,
        letter: assignment.letter,
        productNameZh: lotInput.productNameZh,
        productNameRu: lotInput.productNameRu || null,
        boxCount: lotInput.boxCount,
        totalWeightKg: totals.totalWeightKg,
        totalVolumeM3: totals.totalVolumeM3,
        qrSkipped: Boolean(lotInput.qrSkipped),
      });
    }

    await writeAudit(tx, { ...ctx, warehouseId: warehouse.id }, {
      entityType: 'receipt',
      entityId: receipt!.id,
      action: 'create',
      after: {
        number,
        client: input.clientId,
        lots: summaries.map((s) => ({
          letter: s.letter,
          zh: s.productNameZh,
          boxes: s.boxCount,
          ...(s.qrSkipped ? { qrSkipped: true } : {}),
        })),
        // The office receipt, on the record that created it.
        ...(office.receivedAt ? { receivedAt: office.receivedAt.toISOString() } : {}),
        ...(office.receivedByUserId ? { receivedByUserId: office.receivedByUserId } : {}),
        ...(office.receivedByName ? { receivedByName: office.receivedByName } : {}),
        // The door's answers about factory trips (0133).
        ...(input.pickupStopId ? { pickupStopId: input.pickupStopId } : {}),
        ...(input.pickupExtra ? { pickupExtra: true } : {}),
        ...(input.pickupDeclined?.length ? { pickupDeclined: [...new Set(input.pickupDeclined)] } : {}),
      },
    });

    // The cargo the sales side promised has landed — close the promise so the
    // warehouse's "incoming" list does not keep asking for it. With the
    // promise id on board (the operator tapped «Qabul qilish» on it), close
    // EXACTLY that one; otherwise the old heuristic — unambiguous match only.
    // Neither path can throw (arrivals/service.ts).
    if (input.expectedArrivalId) {
      closedArrival = await closeExpectedById(tx, {
        arrivalId: input.expectedArrivalId,
        warehouseId: warehouse.id,
        receiptId: receipt!.id,
      });
    } else {
      await closeExpectedOnReceipt(tx, {
        warehouseId: warehouse.id,
        clientId: input.clientId ?? null,
        receiptId: receipt!.id,
      });
    }

    // The prixod's deal as its seller is told about it (docs/PRIXOD-XABARI.md
    // §C.2) — decided ONCE here, written onto the event below and handed to
    // price control, so the seller's one message and the alarm behind it
    // cannot disagree. Round 107's two readings («biriktiring» when there is
    // something to attach to, «narx qo'ying» when there is not) are two of
    // its four states. Read on the TRANSACTION's own handle — the pool is
    // off-limits here (#714).
    const deal = input.clientId
      ? await receiptDealInTx(tx, {
          clientId: input.clientId,
          dealId: input.dealId ?? null,
          calc: calcProbe?.sentFrom ? { receiptId: receipt!.id, leadAbout: calcProbe.leadAbout } : null,
        })
      : null;
    const dealLinked = deal !== null && deal.dealId !== null;
    const openDealCodes = deal?.openDealCodes ?? [];
    const totals = arrivalTotals(summaries);

    await emitEvent(tx, {
      type: input.clientId ? 'ReceiptConfirmed' : 'UnknownCargoReceived',
      payload: {
        receiptId: receipt!.id,
        number,
        warehouseId: warehouse.id,
        warehouseCode: warehouse.code,
        clientId: input.clientId,
        unclaimedMarking: input.clientId ? null : input.unclaimedMarking || null,
        lots: summaries,
        dealLinked,
        openDealCodes,
        // «Prixod keldi» (receipt-arrival.ts): the state makes this the ONE
        // message its seller gets, and the totals are the lines' own sums.
        ...(deal ? { dealState: deal.state, dealCode: deal.dealCode } : {}),
        // …and the bitimsiz state (0153): its own deal line and the 🧮 button.
        ...(deal ? receiptCalcPayload(deal) : {}),
        boxCount: totals.boxCount,
        weightKg: totals.weightKg,
        volumeM3: totals.volumeM3,
      },
      entityType: 'receipt',
      entityId: receipt!.id,
      actorId: ctx.actorId,
    });
    // The customer's «qabul qilindi» (round C): claimed HERE, with the fact,
    // and sent by the notices sweep after the correction window — never by
    // the event drain from a payload a correction cannot reach.
    if (input.clientId) await claimReceivedNotice(tx, input.clientId, receipt!.id);

    // Price control (docs/DEALS.md). Runs last, after the cargo is recorded,
    // and cannot fail the confirm: the boxes are physically in the building.
    await priceControlOnReceipt(
      tx,
      {
        receiptId: receipt!.id,
        receiptNumber: number,
        deviationThreshold,
        openDealCodes,
        // The decision above, handed over — and `folded`, because THIS
        // transaction wrote the `ReceiptConfirmed` that carries the alarm to
        // its people: the alert event is still emitted (the owner's rules
        // listen to it) and tells nobody a second time.
        deal: deal ? { state: deal.state, dealId: deal.dealId } : null,
        folded: true,
        clientId: input.clientId,
        warehouseCode: warehouse.code,
        volumeM3: summaries.reduce((sum, s) => sum + s.totalVolumeM3, 0),
        weightKg: summaries.reduce((sum, s) => sum + s.totalWeightKg, 0),
        boxCount: summaries.reduce((sum, s) => sum + s.boxCount, 0),
      },
      ctx,
    );

    // The calculation this cargo was priced by, when there is exactly one and
    // the prixod falls inside its quote's own life. `createReceipt` writes
    // `deal_id` on its own INSERT and never goes through `linkReceipt`, so
    // the receive wizard's deal picker — used by precisely the person who
    // knows which job the cargo belongs to — would otherwise be the one door
    // that bypassed the join entirely.
    await stampCalcLink(tx, receipt!.id, receipt!.dealId);
    // …and the deal's FTL (his 1a), by the one inheritance statement the
    // re-file and the deal's own cascade use — the INSERT above writes
    // `deal_id` itself and never goes through `linkReceipt` (the calc link's
    // reason, one line up). No KPI lock: a new prixod cannot land in a paid
    // month (back-dated ≤ 7 days, a month closes on the 8th).
    if (ftlOn && ftlDoor) await inheritFromDealTx(tx, receipt!.id, ftlDoor, null, ctx);

    // Last: the cartons go onto the truck a plan promised them to, by
    // themselves (his 2.1a) — the trip is locked since the first line.
    if (pickupId && factoryOn && ctx.actorId) {
      factoryChanges = await claimForReceipt(tx, factoryOn, receipt!.id, pickupId, ctx.actorId);
    }

    return { receiptId: receipt!.id, number: number, lots: summaries };
  });
  await notifyFactoryChanges(factoryChanges);

  // The factory truck's cost re-splits over the cargo it has brought so far —
  // after the commit, for the same reason; the nightly sweep is the repair.
  if (pickupId) {
    const { recomputePickupCosts } = await import('../pickups/service');
    await recomputePickupCosts(pickupId);
  }

  if (closedArrival) {
    // The promise's author learns the numbers differ; a failure here is a
    // missing message, never a failed receipt.
    await announceArrivalDiff({
      arrival: closedArrival,
      actual: {
        boxes: result.lots.reduce((sum, s) => sum + s.boxCount, 0),
        kg: result.lots.reduce((sum, s) => sum + s.totalWeightKg, 0),
        m3: result.lots.reduce((sum, s) => sum + s.totalVolumeM3, 0),
      },
      receiptId: result.receiptId,
      receiptNumber: result.number,
      actorId: ctx.actorId ?? null,
    }).catch(() => {});
  }

  return { ...result, alreadyConfirmed: false };
}

interface OfficeFacts {
  receivedAt: Date | null;
  receivedByUserId: string | null;
  receivedByName: string | null;
}

/**
 * What the office receipt adds to a prixod, decided BEFORE the transaction on
 * the pool (#714), refused in words.
 *
 *  - The receiver and the real day only through `opts.onBehalf` (Q9 b, the
 *    count door); on an office entry the receiver is REQUIRED — «who counted
 *    these cartons» is the whole point of typing it from the office.
 *  - The day through the one rule (`received-day.ts`), measured from NOW in
 *    the warehouse's zone.
 */
async function officeFacts(
  input: ConfirmReceiptInput,
  opts: { onBehalf?: boolean },
  warehouse: { id: string; timezone: string },
  actorId: string | null,
): Promise<OfficeFacts> {
  if (!opts.onBehalf && (input.receivedDay || input.receivedBy)) {
    throw new ReceiptError('on_behalf_forbidden');
  }
  if (opts.onBehalf && !input.receivedBy) throw new ReceiptError('receiver_required');
  const receiver = input.receivedBy
    ? await checkReceiver(input.receivedBy, warehouse.id, actorId)
    : { receivedByUserId: null, receivedByName: null };
  let receivedAt: Date | null = null;
  if (input.receivedDay) {
    const now = new Date();
    const refusal = receivedDayRefusal(input.receivedDay, now, warehouse.timezone);
    if (refusal) throw new ReceiptError(refusal);
    receivedAt = receivedAtFor(input.receivedDay, now, warehouse.timezone);
  }
  return { receivedAt, ...receiver };
}

/**
 * The named receiver, checked against the database (a picker's value is a
 * form post, and the FK would refuse a stranger unreadably): an ACTIVE user
 * who is either the person pressing («Men o'zim») or somebody assigned to
 * THIS warehouse — the picker offers exactly those, and a posted id outside
 * them is a forged one. A typed name is stored as typed, trimmed.
 *
 * Shared with the correction door (`edit.ts` `setReceiptReceived`).
 */
export async function checkReceiver(
  receiver: ReceivedBy,
  warehouseId: string,
  actorId: string | null,
): Promise<{ receivedByUserId: string | null; receivedByName: string | null }> {
  if ('name' in receiver) return { receivedByUserId: null, receivedByName: receiver.name.trim() };
  const [row] = await db
    .select({
      id: users.id,
      assigned: sql<boolean>`EXISTS (SELECT 1 FROM user_warehouses uw WHERE uw.user_id = ${users}.id AND uw.warehouse_id = ${warehouseId}::uuid)`,
    })
    .from(users)
    .where(and(eq(users.id, receiver.userId), canLogInSql()));
  if (!row || (row.id !== actorId && !row.assigned)) throw new ReceiptError('receiver_invalid');
  return { receivedByUserId: row.id, receivedByName: null };
}

async function confirmedLotSummaries(receiptId: string): Promise<ConfirmedLotSummary[]> {
  const rows = await db
    .select()
    .from(receiptLots)
    .where(eq(receiptLots.receiptId, receiptId))
    .orderBy(receiptLots.seq);
  return rows.map((lot) => ({
    lotId: lot.id,
    letter: lot.letter ?? '?',
    productNameZh: lot.productNameZh,
    productNameRu: lot.productNameRu,
    boxCount: lot.boxCount,
    totalWeightKg: Number(lot.totalWeightKg),
    totalVolumeM3: Number(lot.totalVolumeM3),
    qrSkipped: lot.qrSkippedAt !== null,
  }));
}

/** Void a receipt (nothing is deleted; letters are NOT returned, spec 5.3). */
export class VoidError extends Error {
  constructor(
    public readonly code:
      | 'box_not_in_stock'
      | 'receipt_has_costs'
      // A compensation to the client names this prixod (0105) — money first.
      | 'receipt_has_compensation'
      // A crate's or a truck's cost would be left with no cargo (U20).
      | 'shared_cost_orphaned'
      // markBoxLost's refusals ride the same class: one write-off vocabulary.
      | 'unauthenticated'
      | 'reason_required'
      | 'box_not_found'
      | 'box_not_here',
    /** What the sentence names — the crate or the truck code. */
    public readonly detail?: string,
  ) {
    super(code);
  }
}

export async function voidReceipt(
  receiptId: string,
  reason: string,
  ctx: AuditContext,
): Promise<void> {
  const stopId = (
    await db.query.receipts.findFirst({ where: eq(receipts.id, receiptId), columns: { pickupStopId: true } })
  )?.pickupStopId;
  // Pool read before the transaction (#714) — the orphan guard splits the
  // base the way the engine would.
  const factor = Number(await getSetting('chargeable_weight_factor'));
  const voidedBoxIds: string[] = [];
  const factoryOn = stopId ? await planFactoryReady() : null;
  let factoryChanges: FactoryChange[] = [];
  const voidedLots = await db.transaction(async (tx): Promise<string[]> => {
    // LOCKED (0105): a compensation written against this prixod takes the
    // same lock first, so the two cannot pass each other.
    const [receipt] = await tx.select().from(receipts).where(eq(receipts.id, receiptId)).for('update');
    if (!receipt || receipt.voidedAt) return [];

    // Money first — the batch-cancel rule (#288), which this door never had.
    // A voided receipt's costs used to stay alive: still in the P&L's direct
    // costs, still allocated onto the void boxes, and a partner-named one
    // kept the firm's debt standing for a prixod that officially never
    // happened. Voiding money is finance's decision made on the cost panel,
    // not a side effect of a warehouse button, so the void REFUSES until the
    // receipt's costs are voided — same shape as `batch_has_costs`.
    const [liveCost] = await tx
      .select({ id: costEntries.id })
      .from(costEntries)
      .where(and(eq(costEntries.receiptId, receiptId), isNull(costEntries.voidedAt)))
      .limit(1);
    if (liveCost) throw new VoidError('receipt_has_costs');
    // A compensation paid for this prixod's lost cargo is client money, and
    // client money is never voided by a warehouse button (#852): the
    // accountant voids it first, on purpose.
    if (await receiptHasCompensation(tx, receiptId)) throw new VoidError('receipt_has_compensation');

    // Cartons a plan took BY ITSELF from a factory trip (0156) come off their
    // truck first — nobody loaded them, and a miscounted prixod must stay
    // voidable. The road lock goes before the costs and the cartons.
    const tripId =
      factoryOn?.on && receipt.pickupStopId
        ? (
            (await tx.execute(
              sql`SELECT pickup_id AS id FROM pickup_stops WHERE id = ${receipt.pickupStopId}::uuid`,
            )) as unknown as { id: string }[]
          )[0]?.id
        : undefined;
    if (tripId && factoryOn && ctx.actorId) {
      await lockTripOrigins(tx, tripId);
      const planned = await tx
        .select({ id: receiptLots.id })
        .from(receiptLots)
        .where(eq(receiptLots.receiptId, receiptId));
      if (planned.length > 0) await lockCostsTouchingLots(planned.map((l) => l.id), tx);
      await releaseReceipt(tx, factoryOn, receiptId, ctx.actorId);
    }

    await tx
      .update(receipts)
      .set({ status: 'voided', voidedAt: new Date(), voidedBy: ctx.actorId, voidReason: reason })
      .where(eq(receipts.id, receiptId));

    const lotRows = await tx
      .select({ id: receiptLots.id })
      .from(receiptLots)
      .where(eq(receiptLots.receiptId, receiptId));
    const lotIds = lotRows.map((l) => l.id);
    if (lotIds.length) {
      // Every cost shared over these lots, locked BEFORE the boxes — U20's
      // race: two voids that together take a cost's last cargo each read the
      // other's boxes as live. The order is lockCostsTouchingLots' own reason.
      const costs = await lockCostsTouchingLots(lotIds, tx);
      const boxRows = await tx
        .select({ id: boxes.id, status: boxes.status, statusReason: boxes.statusReason })
        .from(boxes)
        .where(inArray(boxes.lotId, lotIds))
        .for('update');
      // A receipt may be voided only while every box is still ON THE SHELF —
      // cargo that has been loaded, departed or handed over is resolved by
      // the load/unload/issue machinery, not by void. Boxes already in a
      // TERMINAL state (a lot-edit's surplus `void`, a `lost` carton) neither
      // block that nor take part in it: see box-state.ts.
      const { act, blocked } = splitForCorrection(boxRows);
      if (blocked.length) throw new VoidError('box_not_in_stock');
      // …and money first ONE scope wider (U20). The prixod's own costs are
      // refused above; a crate fee or a truck's freight shared over these
      // boxes re-splits onto the rest of its cargo after the commit — unless
      // these boxes ARE the rest of its cargo, where the money would be left
      // on no box: the crate of one prixod, the truck that carried only this
      // duplicate. Finance voids that cost first, the batch-cancel rule.
      const orphan = await costOrphanedByVoid(costs, act.map((b) => b.id), factor, tx);
      if (orphan) throw new VoidError('shared_cost_orphaned', orphan.code ?? undefined);
      // The terminal write lives in ONE place (void-box.ts) — the annul door
      // writes the same shape over a wider set, and two writers of a terminal
      // state is how they drift apart.
      await voidBoxRows(tx, act, {
        reasonText: `receipt voided: ${reason}`,
        refId: receiptId,
        actorId: ctx.actorId ?? null,
      });
      voidedBoxIds.push(...act.map((b) => b.id));
    }

    await writeAudit(tx, { ...ctx, warehouseId: receipt.warehouseId }, {
      entityType: 'receipt',
      entityId: receiptId,
      action: 'void',
      after: { reason },
    });
    if (tripId && factoryOn) factoryChanges = await settleTripLoads(tx, factoryOn, tripId);
    return lotIds;
  });
  await notifyFactoryChanges(factoryChanges);
  // Every cost that was shared over the voided boxes — a crate's fee, the
  // truck's freight, an earlier leg's — re-splits onto the cargo that is
  // real (U20; editLot's precedent). Before this the void boxes KEPT their
  // shares: #849 counted on «the next recompute», and since R1 a converted
  // cost has no next recompute, so the truck-side screens (which drop void
  // boxes) and the client-side ones (which do not) disagreed for ever. After
  // the commit (#714), and a failure is logged, never thrown: the receipt IS
  // void, and the nightly orphan sweep is the repair. All the lots at once, so
  // the truck's freight shared by three of them re-splits once and not three
  // times; one entry's failure still costs one entry (`recomputeEach`).
  if (voidedLots.length) {
    try {
      const { recomputeForLots } = await import('../costing/service');
      await recomputeForLots(voidedLots);
    } catch (error) {
      console.error('[receipt-void] recompute failed', receiptId, error);
    }
  }
  // A voided prixod leaves its factory truck's base; its share of the truck
  // moves onto the cargo that really came (the link stays, as history).
  if (stopId) {
    const { pickupIdOfStop, recomputePickupCosts } = await import('../pickups/service');
    await recomputePickupCosts(await pickupIdOfStop(stopId));
  }
  // A duplicate prixod on a deal whose real cargo is all handed over was the
  // one thing keeping the deal «qisman»: `dealFullyIssued` leaves a voided
  // receipt out, and nothing else would ever re-ask (U38's shape). After the
  // commit, never able to fail the void.
  if (voidedBoxIds.length) {
    try {
      const { advanceDealsAfterWriteOff } = await import('../deals/auto-stage');
      await advanceDealsAfterWriteOff(voidedBoxIds, ctx);
    } catch (error) {
      console.error('[receipt-void] deal stage after the void failed', receiptId, error);
    }
  }
}

/**
 * Write off ONE box — crushed, soaked, thrown out (owner, 2026-08-25: «yuk
 * sklatda shikastlanib musorga chiqib ketsa nima qilaman»). Until now the
 * only door to `lost` outside a truck's missing flow was the full stocktake;
 * a manager standing over one wet carton should not have to count the
 * building.
 *
 * `lost`, not `void`: void is «this box never really existed» (a miscount),
 * lost is «it existed and is gone», with the person's written reason on it —
 * exactly the state every correction path (`splitForCorrection`) already
 * treats as terminal and leaves alone. The MONEY deliberately does not move:
 * whether the client's bill shrinks is the damage-discount decision on the
 * deal, a person's call, never a warehouse button's side effect (his answer:
 * «ha to'g'ri»).
 *
 * Two people are told, in ONE message each: the client's sales manager
 * (compensation is their conversation, and a loss the seller hears about from
 * the customer is worse than one they raise first) and whoever plans the
 * trucks — the owner's own instruction for the bin scan, «xabar logistga
 * ketadi». Unconditionally, because the seller half is NULL for unclaimed
 * cargo and for the 1,402 of 1,692 clients who carry no manager: hanging the
 * logist's copy off the seller's would make the requirement silent for
 * exactly the cargo most likely to be crushed and forgotten.
 *
 * `atWarehouseId` is REQUIRED and not optional. The location rule used to
 * live only in the receipt-card action, so a second caller that authorised at
 * a warehouse of its own and then resolved a code globally could write off a
 * carton standing in another country — the audit row would even name that
 * country. An optional fence fails open; a required argument turns every
 * caller into a compile error that names itself (#790's lesson).
 */
export async function markBoxLost(
  input: { boxId: string; reason: string; atWarehouseId: string },
  ctx: AuditContext,
): Promise<{ shortCode: string }> {
  if (!ctx.actorId) throw new VoidError('unauthenticated');
  const reason = input.reason.trim();
  if (reason.length < 3) throw new VoidError('reason_required');

  const result = await db.transaction(async (tx) => {
    const rows = await tx.select().from(boxes).where(eq(boxes.id, input.boxId)).for('update');
    const box = rows[0];
    if (!box) throw new VoidError('box_not_found');
    // Only cargo standing on a shelf can be written off here: a box on a
    // truck (or already handed over) is the load/unload/issue machinery's to
    // resolve, and `planned` is on a shelf too — the plan just loses it.
    if (!['in_stock', 'planned', 'ready_for_pickup'].includes(box.status)) {
      throw new VoidError('box_not_here');
    }
    // …and standing HERE. Same refusal on purpose: to the person at the bin
    // «this carton is not yours to bin» and «this carton is not on a shelf»
    // are one sentence — it is not in front of them.
    if (box.currentWarehouseId !== input.atWarehouseId) throw new VoidError('box_not_here');


    const [about] = await tx
      .select({
        receiptId: receipts.id,
        clientCode: clients.clientCode,
        salesManagerId: clients.salesManagerId,
        product: sql<string>`${lotZhLabelSql(sql`${receiptLots}`)}`,
        letter: receiptLots.letter,
      })
      .from(receiptLots)
      .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
      .leftJoin(clients, eq(receipts.clientId, clients.id))
      .where(eq(receiptLots.id, box.lotId));
    if (!about) throw new VoidError('box_not_found');

    await tx
      .update(boxes)
      .set({
        status: 'lost',
        statusReason: reason,
        // A lost member makes its crate undissolvable and unscannable, the
        // receipt-void rule; a planned box leaves its plan the same breath.
        crateId: null,
        currentBatchId: null,
        flags: [],
      })
      .where(eq(boxes.id, box.id));
    await tx.insert(boxMovements).values({
      boxId: box.id,
      fromWarehouseId: box.currentWarehouseId,
      toWarehouseId: box.currentWarehouseId,
      fromStatus: box.status,
      toStatus: 'lost',
      cause: 'marked_lost',
      refType: 'receipt',
      refId: about.receiptId,
      actorId: ctx.actorId,
    });
    await writeAudit(tx, { ...ctx, warehouseId: box.currentWarehouseId }, {
      entityType: 'receipt',
      entityId: about.receiptId,
      action: 'update',
      // WHICH crate it was nailed into, on the row that records the loss: the
      // write-off clears `crate_id` and the restore door therefore hands the
      // box back LOOSE, where planning's own loose-line query can reserve it
      // onto a truck while it is physically inside CR-12.
      before: { status: box.status, crateId: box.crateId },
      after: { boxLost: box.shortCode, reason },
    });
    return { shortCode: box.shortCode, about, warehouseId: box.currentWarehouseId };
  });

  // The write-off can be the deal's last outstanding carton (U38's shape,
  // one door over): the rest was handed out and this one was binned, so the
  // deal is fully handed now and the funnel must hear it. After the commit,
  // never able to fail the door that recorded the loss.
  try {
    const { advanceDealsAfterWriteOff } = await import('../deals/auto-stage');
    await advanceDealsAfterWriteOff([input.boxId], ctx);
  } catch (error) {
    console.error('[box-lost] deal stage after a write-off failed', input.boxId, error);
  }

  const about = result.about;
  // ONE message each to a union, never two calls: `notifyStaffTelegram`
  // de-dupes only WITHIN a call, and the logist holds `clients.manage` and is
  // routinely somebody's sales manager — two calls would send that person the
  // same sentence twice.
  const userIds = [
    ...(about?.salesManagerId ? [about.salesManagerId] : []),
    ...(await usersWithPermission('plans.manage')),

  ];
  if (userIds.length > 0) {
    await notifyStaffTelegram({
      userIds,
      type: 'BoxLost',
      exceptUserId: ctx.actorId,
      text:
        `❌ ${result.shortCode} (${about.clientCode ?? '?'}-${about.letter ?? ''}, ${about.product}) ` +
        `yaroqsiz deb belgilandi.\nSabab: ${reason}`,
    }).catch(() => {});
  }
  return { shortCode: result.shortCode };
}
