import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, notInArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/modules/platform/db/client';
import {
  boxes,
  clientTransactions,
  clients,
  costAllocations,
  costEntries,
  dealLines,
  dealStages,
  deals,
  receiptLots,
  receipts,
  users,
} from '@/modules/platform/db/schema';
import type { Db, Tx } from '@/modules/platform/db/client';
import { diffFields, writeAudit, type AuditContext } from '@/modules/platform/audit/service';
import { emitEvent } from '@/modules/platform/events/service';
import { alertOfDealState, type ReceiptDealState } from '@/modules/platform/notifications/receipt-arrival';
import { getSetting } from '@/modules/platform/settings/service';
import { logger } from '@/modules/platform/logger';
import { bumpCounter } from '../codes';
import { lotGoodsKindsSql, lotGoodsShownSql } from '../receipts/lot-name';
import { likeNeedle } from '../search/query';
import { dealCargoLabel, type DealCargo } from './cargo-label';
import { dealCarriesCalcSql, dealMissingTnvedSql, vedWorkSql } from './ved-work';
import { stampCalcLink } from '../calc/link';
import { hisobClientLockSql } from '../calc/sent-lock';
import { openRequestSql } from '../calc/service';
import { carryLeadFtlTx, dealIsFtl, ftlReady, inheritFromDealTx, notifyFtlMarked, setDealFtlTx, type CascadeResult } from '../ftl/service';
import { leadDealMoveRefusal, type FtlDoor } from '../ftl/door';
import type { LoadMode } from '../ftl/sql';
import { takeKpiSellerLocks } from '../staff/kpi-lock';
import { followCompensationDealTx } from '../finance/compensation-follow';
import { bornWithVerdict } from '../receipts/deal-state';
import { revenueUsdSql } from '../finance/ledger-sql';
import { REVENUE_TYPES } from '../finance/ledger-kinds';
import { marginPct } from '../accounting/margin';
import { heldFreightRiddenBy } from '../costing/service';
import { riderRowsSql } from '../batches/riders';
import { mayGrantDebt, type MoneyActor } from '../finance/scope';
import { STAGE_COLORS, activeLostReasonLabels } from '../crm/service';
import { closedAtFor, reasonAllowed, stageWrite } from '../crm/stage-law';
import { orderForMove, topOfColumn, type BoardTable, bottomOfColumn } from '../crm/board-place';
import {
  ARRIVED_BOX_STATUSES,
  SETTLED_BOX_STATUSES,
  allArrived,
  compareQuote,
  worthAlerting,
  type Deviation,
} from './deviation';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { standsFor } from '../../platform/notifications/seat-mail';
import { mayRefileReceipt, type RefileFacts } from './door';
import { ownDealOf } from '../finance/truck-deal';
import { isUuidShaped } from '@/modules/platform/audit/fields';

/**
 * Bitim (deal) — one client's job, from "please price this" to "paid".
 *
 * The specification is docs/DEALS.md. The shape follows from one sentence in
 * it: the pain is not the missing record, it is the gap between the price we
 * quoted and the cargo that turned up. So the QUOTE is typed in by a person
 * and the REALITY is never typed in at all — it is summed from the receipts
 * that point at the deal, which makes the two impossible to fake apart.
 */

export class DealError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

/**
 * `canWriteDeal` now means «may open a deal card and work its positions and
 * prixods» (17a); the terms are `mayEditDealTerms`. Both live in the pure
 * `./door.ts` and are re-exported here so every existing import path keeps
 * working — one definition, never a second one beside it.
 */
export { DEAL_WRITE_PERMISSIONS, canWriteDeal } from './door';

export const dealSchema = z.object({
  clientId: z.string().uuid(),
  stageId: z.string().uuid().optional(),
  ownerId: z.string().uuid().nullable().optional(),
  title: z.string().trim().max(200).optional(),
  quotedVolumeM3: z.number().nonnegative().nullable().optional(),
  quotedWeightKg: z.number().nonnegative().nullable().optional(),
  quotedAmount: z.number().nonnegative().nullable().optional(),
  quotedCurrency: z.string().length(3).nullable().optional(),
  note: z.string().trim().max(2000).optional(),
});

/**
 * LTL / FTL travels BESIDE the validated fields and never inside them (0135):
 * a mode and the door that may move it arrive together or not at all, so no
 * caller can post a mode unchecked. Absent = LTL on create, UNCHANGED on
 * update — never «absent means LTL», or any post that simply omits it would
 * turn an FTL job back without meeting the door (2a).
 */
export type DealInput = z.infer<typeof dealSchema> & { load?: { mode: LoadMode; door: FtlDoor } };

export const dealLineSchema = z.object({
  description: z.string().trim().min(1).max(300),
  tnvedCode: z.string().trim().max(20).nullable().optional(),
  quantity: z.number().nonnegative().nullable().optional(),
  unit: z.string().trim().max(20).nullable().optional(),
  quotedVolumeM3: z.number().nonnegative().nullable().optional(),
  quotedWeightKg: z.number().nonnegative().nullable().optional(),
  quotedAmount: z.number().nonnegative().nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

const num = (value: number | null | undefined) =>
  value === null || value === undefined ? null : value.toString();

/**
 * One spelling for a stored number.
 *
 * `numeric(14,2)` comes back from postgres at its full scale ("200.00") while a
 * form sends "200". Both are the same money, and every comparison in this file
 * that forgot it treated an untouched price as a new one.
 */
const canonical = (value: string | null) => (value === null ? null : String(Number(value)));
const sameNumber = (a: string | null, b: string | null) => canonical(a) === canonical(b);

/** `B-000123` — a lifetime sequence, because a deal is not scoped to a warehouse. */
async function nextDealCode(tx: Db | Tx): Promise<string> {
  const seq = await bumpCounter(tx, 'deal_seq', 'global');
  return `B-${String(seq).padStart(6, '0')}`;
}

/** The first open column, so a deal never starts life off the board. */
async function firstStageId(tx: Db | Tx): Promise<string> {
  const [stage] = await tx
    .select({ id: dealStages.id })
    .from(dealStages)
    .where(and(eq(dealStages.active, true), eq(dealStages.kind, 'open')))
    .orderBy(asc(dealStages.sortOrder))
    .limit(1);
  if (!stage) throw new DealError('no_stages');
  return stage.id;
}

export async function createDeal(
  input: DealInput,
  ctx: AuditContext,
  /**
   * Where the card lands. The default is the top, which is where every deal a
   * PERSON raises has always appeared and where `winLead`, the deal form and
   * the bot's landing all keep it. `atBottom` exists for the one deal nobody
   * asked for: the shell round 111 opens with each client code. It carries no
   * price and no goods, so giving it the top of the first column would push
   * real work off the forty cards the board draws.
   *
   * `ownerAsGiven`: the owner is EXACTLY `input.ownerId`, null included — the
   * presser and the client's seller are NOT fallen back to. Passed only by the
   * calc doors (`calc/intake-land.ts` `dealFor`), whose owner is the one rule
   * `calcDealOwnerFor` (G2 a): a request a VED sends for a client with no
   * seller opens an OWNERLESS deal the admin distributes, and without this the
   * chain below would have made it the VED's again.
   */
  options: { atBottom?: boolean; ownerAsGiven?: boolean; carryFtlFromLead?: string } = {},
): Promise<string> {
  const client = await db.query.clients.findFirst({ where: eq(clients.id, input.clientId) });
  if (!client) throw new DealError('client_not_found');

  // Whoever raises it owns it until somebody hands it on; falling back to
  // the client's sales manager keeps ownership true for a deal the
  // warehouse opens on somebody else's client. The calc doors pass
  // their owner as given (G2 a) — see `ownerAsGiven` above. Resolved ONCE:
  // the FTL door below is asked about the very owner the INSERT writes.
  const ownerId = options.ownerAsGiven
    ? (input.ownerId ?? null)
    : (input.ownerId ?? ctx.actorId ?? client.salesManagerId ?? null);
  const markFtl = input.load?.mode === 'ftl';
  const ftlOn = markFtl || options.carryFtlFromLead ? await ftlReady() : false;
  if (markFtl) {
    if (!ftlOn) throw new DealError('server_behind');
    const refusal = leadDealMoveRefusal(input.load!.door, {
      before: false,
      after: true,
      ownerBefore: ownerId,
      ownerAfter: ownerId,
    });
    if (refusal) throw new DealError(refusal);
  }

  const id = await db.transaction((tx) =>
    createDealInTx(tx, input, ctx, { ...options, clientCode: client.clientCode, ownerId, ftlOn }),
  );
  if (markFtl && !input.load!.door.office) {
    await notifyFtlMarked({ kind: 'deal', id, actorId: input.load!.door.actorId }).catch((err) =>
      logger.error({ err, dealId: id }, '[ftl] FtlMarked notice failed'),
    );
  }
  return id;
}

/**
 * `createDeal`'s transaction body, for a caller that must write MORE in the
 * same commit — the calc landing writes the card AND its note as one fact
 * (docs/UCH-BAND.md §7: «the note exists» iff «its card exists», so a
 * retried save finds the card through the note and never mints twice), and
 * the won lead's split writes every job's deal at once. Everything pooled —
 * the client, the owner, the FTL probe — is resolved by the caller BEFORE
 * the transaction and passed in (#714); the FTL door's refusal is the
 * caller's to ask first (`createDeal` does). `quoteStamp` names who gave the
 * price when it is not the presser — a sealed floor or a released offer
 * moved onto a deal at a win (judge money-4).
 */
export async function createDealInTx(
  tx: Tx,
  input: DealInput,
  ctx: AuditContext,
  pre: {
    clientCode: string;
    ownerId: string | null;
    ftlOn: boolean;
    atBottom?: boolean;
    carryFtlFromLead?: string;
    quoteStamp?: { at: Date; by: string | null };
    /**
     * The row's id when the caller derives it — the win's split names its
     * deals from the dialog's token (uuidv5), so a double press or a retry
     * converges on the deals the first attempt wrote (judge conc-6).
     */
    id?: string;
  },
): Promise<string> {
  const markFtl = input.load?.mode === 'ftl';
  const code = await nextDealCode(tx);
  const stageId = input.stageId ?? (await firstStageId(tx));
  // The quote is only "given" once a price exists; a deal opened to collect
  // the request carries sizes and no amount, and quotedAt stays null so the
  // "how long did we take to price this" clock is honest.
  const priced = input.quotedAmount !== null && input.quotedAmount !== undefined;
  const [row] = await tx
    .insert(deals)
    .values({
      ...(pre.id ? { id: pre.id } : {}),
      code,
      clientId: input.clientId,
      stageId,
      ownerId: pre.ownerId,
      title: input.title || null,
      quotedVolumeM3: num(input.quotedVolumeM3),
      quotedWeightKg: num(input.quotedWeightKg),
      quotedAmount: num(input.quotedAmount),
      quotedCurrency: input.quotedCurrency ?? (priced ? 'USD' : null),
      quotedAt: priced ? (pre.quoteStamp?.at ?? new Date()) : null,
      quotedBy: priced ? (pre.quoteStamp ? pre.quoteStamp.by : ctx.actorId) : null,
      note: input.note || null,
      createdBy: ctx.actorId!,
      // Top of its column, which is where a newly raised job has always
      // appeared — see the funnel's own create (0075).
      boardOrder: pre.atBottom
        ? await bottomOfColumn(tx, DEAL_BOARD, stageId)
        : await topOfColumn(tx, DEAL_BOARD, stageId),
    })
    .returning();

  // A new job has no prixods yet, so marking it moves nothing but the mark.
  let ftl = false;
  if (markFtl) {
    await setDealFtlTx(tx, row!.id, true, { actorId: input.load!.door.actorId, office: input.load!.door.office }, ctx);
    ftl = true;
  } else if (pre.carryFtlFromLead && pre.ftlOn) {
    ftl = await carryLeadFtlTx(tx, pre.carryFtlFromLead, row!.id);
  }

  await writeAudit(tx, ctx, {
    entityType: 'deal',
    entityId: row!.id,
    action: 'create',
    after: { code, client: pre.clientCode, amount: input.quotedAmount ?? null, ...(ftl ? { freightMode: 'ftl' } : {}) },
  });
  return row!.id;
}

export async function updateDeal(
  id: string,
  input: DealInput,
  ctx: AuditContext,
): Promise<{ ftl: CascadeResult | null }> {
  const before = await db.query.deals.findFirst({ where: eq(deals.id, id) });
  if (!before) throw new DealError('not_found');
  // LTL / FTL (0135). The probe on the pool, before the transaction (#714);
  // one migration behind, a posted FTL is refused in words and an LTL post
  // is the nothing it would have changed.
  const ftlOn = await ftlReady();
  if (!ftlOn && input.load?.mode === 'ftl') throw new DealError('server_behind');

  // Re-pricing stamps who and when: the whole point of the deal is that the
  // number the client was told has an author and a date behind it. Compared as
  // NUMBERS — postgres hands back `numeric(14,2)` as "200.00" and the form
  // sends "200", so a string comparison called every save a re-pricing and
  // moved the quote's author and date onto whoever last fixed a typo.
  const amountChanged =
    input.quotedAmount !== undefined && !sameNumber(num(input.quotedAmount), before.quotedAmount);
  const priced = input.quotedAmount !== null && input.quotedAmount !== undefined;

  // A sealed calculation is what the client was told (docs/VED.md law 2), so
  // this form may not overwrite it. A CHANGE check, not a presence check: the
  // locked form re-posts the sealed figure as hidden inputs (#171), and an
  // ordinary save — a corrected title — must not become a refusal. The door
  // back is «Qayta hisoblash», which mints a new calculation.
  if (amountChanged) {
    const { quoteLockedFor } = await import('../crm/service');
    const sealedTotal = await quoteLockedFor('deal', id);
    if (sealedTotal !== null) throw new DealError('quote_sealed');
  }

  // What the audit trail records. The old row named `amount` and `volume` only,
  // so a retitled or re-staged deal left no trace, and the scale difference
  // above printed `200.00 → 200` on every save.
  const audited = {
    title: input.title || null,
    stageId: input.stageId ?? before.stageId,
    ownerId: input.ownerId === undefined ? before.ownerId : input.ownerId,
    amount: canonical(num(input.quotedAmount)),
    volumeM3: canonical(num(input.quotedVolumeM3)),
    weightKg: canonical(num(input.quotedWeightKg)),
    currency: input.quotedCurrency ?? (priced ? before.quotedCurrency ?? 'USD' : null),
    note: input.note || null,
  };
  const diff = diffFields(
    {
      title: before.title,
      stageId: before.stageId,
      ownerId: before.ownerId,
      amount: canonical(before.quotedAmount),
      volumeM3: canonical(before.quotedVolumeM3),
      weightKg: canonical(before.quotedWeightKg),
      currency: before.quotedCurrency,
      note: before.note,
    },
    audited,
  );

  /*
   * The funnel's law, asked by this door too (round 83). `moveDeal` has
   * demanded a reason for «Yo'qotildi» and cleared it on the way back out
   * since it shipped; the ✏️ form wrote `stage_id` from a `<select>` of every
   * stage and did neither. It carries no reason box, so passing none is what
   * makes the shared rule refuse it. Only on an actual MOVE — an ordinary
   * save on a deal that is already lost is not a refusal, and must not wipe
   * the reason it was lost for.
   */
  let lostReason: string | null | undefined;
  let closedAt: Date | null | undefined;
  if ((input.stageId ?? before.stageId) !== before.stageId) {
    const stage = await db.query.dealStages.findFirst({
      where: eq(dealStages.id, input.stageId!),
    });
    if (!stage) throw new DealError('stage_not_found');
    const law = stageWrite(stage.kind, null);
    if (!law.ok) throw new DealError('lost_reason_required');
    lostReason = law.lostReason;
    closedAt = closedAtFor(stage.kind, new Date());
  }

  const ownerAfter = input.ownerId === undefined ? before.ownerId : input.ownerId;
  let ftlMarkedBySeller = false;
  const cascade = await db.transaction(async (tx) => {
    await tx
      .update(deals)
      .set({
        stageId: input.stageId ?? before.stageId,
        ...(lostReason === undefined ? {} : { lostReason }),
        ...(closedAt === undefined ? {} : { closedAt }),
        // A stage changed from the ✏️ form is an arrival with nothing said
        // about position, so it lands at the top — the board's own rule.
        ...((input.stageId ?? before.stageId) !== before.stageId
          ? { boardOrder: await topOfColumn(tx, DEAL_BOARD, input.stageId!) }
          : {}),
        ownerId: input.ownerId === undefined ? before.ownerId : input.ownerId,
        title: input.title || null,
        quotedVolumeM3: num(input.quotedVolumeM3),
        quotedWeightKg: num(input.quotedWeightKg),
        quotedAmount: num(input.quotedAmount),
        quotedCurrency: input.quotedCurrency ?? (priced ? before.quotedCurrency ?? 'USD' : null),
        quotedAt: amountChanged && priced ? new Date() : before.quotedAt,
        quotedBy: amountChanged && priced ? ctx.actorId : before.quotedBy,
        note: input.note || null,
      })
      .where(eq(deals.id, id));

    if (diff) {
      await writeAudit(tx, ctx, {
        entityType: 'deal',
        entityId: id,
        action: 'update',
        before: diff.before,
        after: diff.after,
      });
    }

    // LTL / FTL — decided on the values about to be WRITTEN, read under the
    // deal row the UPDATE above holds (2a). An owner change on a job that is
    // FTL before or after needs the office, posted mode or not: a save that
    // carries no door fails CLOSED rather than handing an FTL job to a
    // colleague (#790).
    if (!ftlOn) return null;
    const wasFtl = await dealIsFtl(tx, id);
    const willFtl = input.load ? input.load.mode === 'ftl' : wasFtl;
    const ownerMoves = ownerAfter !== before.ownerId;
    if (willFtl !== wasFtl || ((wasFtl || willFtl) && ownerMoves)) {
      if (!input.load) throw new DealError('ftl_office_only');
      const refusal = leadDealMoveRefusal(input.load.door, {
        before: wasFtl,
        after: willFtl,
        ownerBefore: before.ownerId,
        ownerAfter,
      });
      if (refusal) throw new DealError(refusal);
    }
    if (willFtl === wasFtl) return null;
    const door = input.load!.door;
    const moved = await setDealFtlTx(tx, id, willFtl, { actorId: door.actorId, office: door.office }, ctx);
    await writeAudit(tx, ctx, {
      entityType: 'deal',
      entityId: id,
      action: 'update',
      before: { freightMode: wasFtl ? 'ftl' : 'ltl' },
      after: { freightMode: willFtl ? 'ftl' : 'ltl' },
    });
    ftlMarkedBySeller = willFtl && !door.office;
    return moved;
  });
  const newStageId = input.stageId ?? before.stageId;
  if (newStageId !== before.stageId) await announceDealStage(before, newStageId, ctx);
  if (ftlMarkedBySeller) {
    await notifyFtlMarked({ kind: 'deal', id, actorId: input.load!.door.actorId }).catch((err) =>
      logger.error({ err, dealId: id }, '[ftl] FtlMarked notice failed'),
    );
  }
  return { ftl: cascade };
}

/**
 * Phase 7's ear on the deal funnel — announced from BOTH stage write paths
 * (the board's move and the edit form), or a rule would fire only for the
 * button that happened to be pressed.
 */
async function announceDealStage(
  deal: { id: string; code: string; clientId: string; ownerId: string | null },
  stageId: string,
  ctx: AuditContext,
): Promise<void> {
  const stage = await db.query.dealStages.findFirst({ where: eq(dealStages.id, stageId) });
  await emitEvent(db, {
    type: 'DealStageChanged',
    payload: {
      dealId: deal.id,
      dealCode: deal.code,
      clientId: deal.clientId,
      stageId,
      stageName: stage?.name ?? '',
      stageKind: stage?.kind ?? 'open',
      ownerId: deal.ownerId,
    },
    entityType: 'deal',
    entityId: deal.id,
    actorId: ctx.actorId,
  });
}

/** Board drag, and the only way a deal changes column. */
export async function moveDeal(
  id: string,
  stageId: string,
  ctx: AuditContext,
  lostReason?: string,
  place?: { beforeId: string | null },
): Promise<void> {
  const before = await db.query.deals.findFirst({ where: eq(deals.id, id) });
  if (!before) throw new DealError('not_found');
  const stage = await db.query.dealStages.findFirst({ where: eq(dealStages.id, stageId) });
  if (!stage) throw new DealError('stage_not_found');
  // A job that was dropped is worth more to the business than a job that was
  // won, and only if somebody wrote down why.
  const law = stageWrite(stage.kind, lostReason);
  if (!law.ok) throw new DealError('lost_reason_required');
  // The owner's list, when he has written one — the funnel's rule, verbatim
  // (see `moveLead`). One dictionary serves both boards.
  if (law.lostReason !== null && !reasonAllowed(law.lostReason, await activeLostReasonLabels()))
    throw new DealError('lost_reason_not_listed');

  await db.transaction(async (tx) => {
    // `place` is the drag and nothing else — the funnel's rule, verbatim.
    const boardOrder = await orderForMove(tx, DEAL_BOARD, stageId, id, place);
    await tx
      .update(deals)
      .set({
        stageId,
        lostReason: law.lostReason,
        boardOrder,
        ...(stageId !== before.stageId
          ? { closedAt: closedAtFor(stage.kind, new Date()) }
          : {}),
      })
      .where(eq(deals.id, id));
    // Only a real move is a fact about the deal; re-ordering one column is a
    // fact about how somebody reads the board (see `moveLead`).
    if (stageId !== before.stageId) {
      await writeAudit(tx, ctx, {
        entityType: 'deal',
        entityId: id,
        action: 'update',
        before: { stage: before.stageId },
        after: { stage: stageId, lostReason: lostReason ?? null },
      });
    }
  });
  if (stageId !== before.stageId) await announceDealStage(before, stageId, ctx);
}

/** Replace the deal's lines wholesale — the form posts the whole set. */
export async function saveLines(
  dealId: string,
  lines: z.infer<typeof dealLineSchema>[],
  ctx: AuditContext,
): Promise<void> {
  const deal = await db.query.deals.findFirst({ where: eq(deals.id, dealId) });
  if (!deal) throw new DealError('not_found');
  await db.transaction(async (tx) => {
    await tx.delete(dealLines).where(eq(dealLines.dealId, dealId));
    if (lines.length > 0) {
      await tx.insert(dealLines).values(
        lines.map((line, i) => ({
          dealId,
          seq: i + 1,
          description: line.description,
          tnvedCode: line.tnvedCode || null,
          quantity: num(line.quantity),
          unit: line.unit || null,
          quotedVolumeM3: num(line.quotedVolumeM3),
          quotedWeightKg: num(line.quotedWeightKg),
          quotedAmount: num(line.quotedAmount),
          note: line.note || null,
        })),
      );
    }
    await writeAudit(tx, ctx, {
      entityType: 'deal',
      entityId: dealId,
      action: 'update',
      after: { lines: lines.length },
    });
  });

  // The honest end of a calculation's clock: the lines were SAVED.
  //
  // Outside the transaction, because everything in the calc service runs on
  // the pool and a second connection asked for while one is held is what
  // freezes the whole app (tests/unit/tx-pool.test.ts). Fenced, because a
  // stuck clock must never refuse the save itself. Guarded on a non-empty
  // save: wiping a deal's lines is a deletion, not a calculation.
  if (lines.length > 0 && ctx.actorId) {
    try {
      const { completeCalcForDeal } = await import('../calc/service');
      await completeCalcForDeal(dealId, ctx.actorId);
    } catch (err) {
      logger.error({ err, dealId }, '[calc] clock stop on saveLines failed');
    }
  }
}

/**
 * Point a receipt at the job it belongs to.
 *
 * Refused across clients: a receipt for GS777 filed under GS102's deal would
 * make both clients' money wrong, and the mistake is invisible afterwards.
 */
/**
 * What would refuse a deal being BORN with this prixod — asked by the
 * new-deal action BEFORE the deal exists, so a form older than the prixod's
 * deal is refused in words and mints nothing. `linkReceipt(…, { bornWith })`
 * asks the same rule again under the row lock; this read is the pool's, and
 * the two can only disagree inside the instant between them.
 */
export async function bornWithRefusal(receiptId: string, clientId: string): Promise<string | null> {
  const [row] = await db
    .select({
      status: receipts.status,
      clientId: receipts.clientId,
      dealId: receipts.dealId,
      dealClientId: deals.clientId,
    })
    .from(receipts)
    .leftJoin(deals, eq(deals.id, receipts.dealId))
    .where(eq(receipts.id, receiptId))
    .limit(1);
  if (!row) return 'receipt_not_found';
  const refused = bornWithVerdict(row, clientId);
  if (refused) return refused;
  // A deal of ANOTHER client still on the row (a client correction): the new
  // deal replaces it — unless its cargo already paid a seller's upsale, which
  // `linkReceipt` refuses for every door.
  if (row.dealId && (await dealPaidUpsale(db, row.dealId))) return 'upsale_paid';
  return null;
}

/**
 * The deal door's «is this prixod his to move» (`mayRefileReceipt`, door.ts)
 * over facts read HERE, never posted by the browser — asked by the two
 * actions that move a prixod between deals (`linkReceiptAction`, the new deal
 * born with a prixod) before anything is written, and fenced by
 * `tests/unit/refile-door-wire.test.ts`. `target`: `undefined` = no
 * particular deal (a new one), `null` = taking it off, a uuid = that deal.
 *
 * Read on the pool, outside the link's own transaction: the facts it asks —
 * who manages the client, whose stamp the prixod carries, who owns a deal —
 * change by an admin's hand, and a race between this read and the link can
 * only let through a move the presser was entitled to a moment before.
 * Stated rather than locked (2026-11-18).
 */
export async function refileRefusal(
  actor: { id: string; permissions: { has(code: string): boolean } },
  receiptId: string,
  target?: string | null,
): Promise<'not_your_cargo' | null> {
  // A posted id that is no uuid would be a 22P02 here; the link refuses it.
  if (!isUuidShaped(receiptId)) return null;
  const read = await receiptRefileFacts(receiptId);
  // An unknown prixod is the link's own refusal to say (`receipt_not_found`).
  if (!read) return null;
  const { facts } = read;
  let targetOwner: { ownerId: string | null } | null | undefined = target === null ? null : undefined;
  if (typeof target === 'string' && !isUuidShaped(target)) targetOwner = { ownerId: null };
  else if (typeof target === 'string') {
    const [deal] = await db.select({ ownerId: deals.ownerId }).from(deals).where(eq(deals.id, target)).limit(1);
    // An unknown deal is the link's own refusal too; asked as «no owner».
    targetOwner = { ownerId: deal?.ownerId ?? null };
  }
  return mayRefileReceipt(actor.permissions, await standsFor(actor.id), facts, targetOwner) ? null : 'not_your_cargo';
}

/**
 * The facts the deal door's «his» is asked over (`RefileFacts`), read from
 * the prixod as it stands — ONE reader for every door that asks it on the
 * server: `refileRefusal` above, and the «🧾 Tax refund» writer
 * (receipts/tax-refund.ts, docs/TAX-REFUND-BITIMSIZ.md §J3), which also
 * needs the prixod's status and void. Pooled, read outside any transaction
 * (the reason `refileRefusal` states). Null for an unknown prixod.
 */
export async function receiptRefileFacts(receiptId: string): Promise<{
  clientId: string | null;
  status: string;
  voided: boolean;
  facts: RefileFacts;
} | null> {
  if (!isUuidShaped(receiptId)) return null;
  const [row] = await db
    .select({
      clientId: receipts.clientId,
      status: receipts.status,
      voidedAt: receipts.voidedAt,
      clientManagerId: clients.salesManagerId,
      stampedSellerId: receipts.salesManagerId,
      dealId: receipts.dealId,
      dealClientId: deals.clientId,
      dealOwnerId: deals.ownerId,
    })
    .from(receipts)
    .leftJoin(clients, eq(clients.id, receipts.clientId))
    .leftJoin(deals, eq(deals.id, receipts.dealId))
    .where(eq(receipts.id, receiptId))
    .limit(1);
  if (!row) return null;
  // The deal it stands on is the client's OWN or none (`ownDealOf`, the card's
  // rule): a client correction leaves `deal_id` on the old client's job, and
  // that job's owner is no owner of this prixod (the as-built review, SEL-1).
  const own = row.clientId ? ownDealOf(row, row.clientId) : null;
  return {
    clientId: row.clientId,
    status: row.status,
    voided: row.voidedAt !== null,
    facts: {
      clientManagerId: row.clientManagerId,
      stampedSellerId: row.stampedSellerId,
      standingDealId: own,
      standingDealOwnerId: own ? row.dealOwnerId : null,
    },
  };
}

/**
 * Has cargo on this deal already PAID a seller's upsale? One statement, on
 * whichever handle the caller is on — `linkReceipt` asks it inside its
 * transaction, the new-deal pre-check on the pool — so the two cannot come to
 * read «paid» differently.
 */
async function dealPaidUpsale(on: Pick<typeof db, 'execute'>, dealId: string): Promise<boolean> {
  const paid = (await on.execute(sql`
    SELECT 1 AS ok FROM calc_offers o
     WHERE o.entity_type = 'deal' AND o.entity_id = ${dealId}::uuid
       AND o.payout_expense_id IS NOT NULL
     LIMIT 1
  `)) as unknown as { ok: number }[];
  return paid.length > 0;
}

export async function linkReceipt(
  receiptId: string,
  dealId: string | null,
  ctx: AuditContext,
  /**
   * The presser's LTL/FTL door (0135). REQUIRED, and null means «nobody
   * vouches»: the re-file never carries the deal's FTL. Given, the prixod
   * inherits only when the presser may reach it — the office, or the seller
   * it is stamped to (a colleague filing it onto an FTL job must not take it
   * out of that seller's KPI).
   */
  ftlDoor: FtlDoor | null,
  opts: {
    /**
     * The new-deal form's link (0146): the deal was opened FOR this prixod.
     * The link then holds only while the prixod is still what the form drew
     * — confirmed, and on no deal of its own (`bornWithVerdict`) — re-read
     * under its row lock. Every other caller CHOSE the move and passes nothing.
     */
    bornWith?: boolean;
    /**
     * «🧮 Hisoblatishga yuborish» (0153): the press CHOSE this move from what
     * it read, and two presses on one client's cargo may run side by side.
     * Under the client's own lock (`calc/sent-lock.ts`, the one the job's
     * opening takes too) and the row's lock, the move holds only while the
     * prixod still stands where the press read it (`expectDealId`) and no
     * open job names it on another deal — or the loser would move the cargo
     * off the winner's job and strand it there (the review of the fixes,
     * reproduced). Both refusals are said in the press's own words.
     */
    hisob?: { clientId: string; expectDealId: string | null };
  } = {},
): Promise<void> {
  const receipt = await db.query.receipts.findFirst({ where: eq(receipts.id, receiptId) });
  if (!receipt) throw new DealError('receipt_not_found');
  // Filing a prixod onto the deal it is ALREADY on moves nothing, so it
  // writes nothing. The receipt card's picker always offers the current deal
  // (round 38), and pressing it used to run the re-file branch below: a
  // person's ✅ erased, and a link the VED had ❌'d stamped back onto the
  // standing request with `calc_link_notified_at` NULL — i.e. the VED asked
  // again, in Telegram, about a prixod they had already refused (0119).
  if (dealId !== null && dealId === receipt.dealId) return;
  let dealClientId: string | null = null;
  if (dealId) {
    const deal = await db.query.deals.findFirst({ where: eq(deals.id, dealId) });
    if (!deal) throw new DealError('not_found');
    if (!receipt.clientId || receipt.clientId !== deal.clientId) {
      throw new DealError('client_mismatch');
    }
    dealClientId = deal.clientId;
  }
  // LTL / FTL (0135): may the re-file carry the new deal's FTL? Pool probe
  // first (#714). A re-file to an LTL deal and a detach NEVER downgrade — the
  // prixod keeps its mode; FTL → LTL is only the office's explicit decision.
  const ftlOn = dealId && ftlDoor ? await ftlReady() : false;
  let ftlInherited = false;
  await db.transaction(async (tx) => {
    // The press's client lock FIRST: an advisory lock takes no row, so it
    // sits ahead of the function's row order below without crossing it.
    if (opts.hisob) await tx.execute(hisobClientLockSql(opts.hisob.clientId));
    // The deal row FOR SHARE before anything else (a cascade on that deal
    // holds it FOR NO KEY UPDATE, so the two cannot interleave and lose the
    // upgrade), then the stamp's KPI lock — the round's one order: deal →
    // kpi:<seller> → receipt rows (staff/kpi-lock.ts).
    let ftlLocked: string[] | null = null;
    if (ftlOn && dealId) {
      await tx.execute(sql`SELECT 1 FROM deals WHERE id = ${dealId}::uuid FOR SHARE`);
      if (await dealIsFtl(tx, dealId)) ftlLocked = await takeKpiSellerLocks(tx, [receipt.salesManagerId]);
    }
    // «Born with the prixod»: the row as it stands NOW, under its lock (after
    // the deal and KPI locks — the function's one order). The row alone, then
    // its deal: a lock over a JOIN re-uses the joined row it read before the
    // wait (#1585).
    let standingDealId = receipt.dealId;
    if (opts.bornWith && dealId && dealClientId) {
      const [now] = (await tx.execute(sql`
        SELECT status, client_id, deal_id FROM receipts WHERE id = ${receiptId}::uuid FOR NO KEY UPDATE
      `)) as unknown as { status: string; client_id: string | null; deal_id: string | null }[];
      if (!now) throw new DealError('receipt_not_found');
      const [standing] = now.deal_id
        ? ((await tx.execute(sql`SELECT client_id FROM deals WHERE id = ${now.deal_id}::uuid`)) as unknown as {
            client_id: string;
          }[])
        : [];
      const refused = bornWithVerdict(
        { status: now.status, clientId: now.client_id, dealId: now.deal_id, dealClientId: standing?.client_id ?? null },
        dealClientId,
      );
      if (refused) throw new DealError(refused);
      standingDealId = now.deal_id;
    }
    if (opts.hisob) {
      const [now] = (await tx.execute(sql`
        SELECT deal_id::text AS deal_id FROM receipts WHERE id = ${receiptId}::uuid FOR NO KEY UPDATE
      `)) as unknown as { deal_id: string | null }[];
      if (!now) throw new DealError('receipt_not_found');
      // Moved since the press read it — a twin of this press included (its
      // caller re-reads and finishes when the row already stands on `dealId`).
      if (now.deal_id !== opts.hisob.expectDealId) throw new DealError('deal_changed');
      const named = (await tx.execute(sql`
        SELECT 1 AS named FROM calc_request_receipts x JOIN calc_requests q ON q.id = x.request_id
         WHERE x.receipt_id = ${receiptId}::uuid AND ${openRequestSql('q')}
           AND NOT (q.entity_type = 'deal' AND q.entity_id IS NOT DISTINCT FROM ${dealId}::uuid)
         LIMIT 1
      `)) as unknown as { named: number }[];
      if (named.length > 0) throw new DealError('already_in_calc');
      standingDealId = now.deal_id;
    }
    // Cargo that has PAID a seller's upsale stays on the deal that paid it
    // (docs/UCH-BAND.md §7, judge money-2): with a new deal per request a
    // re-sent job is a second deal, and moving the prixod there after the
    // first payout would pay the same cargo twice. The accountant takes the
    // payout back first (/upsale), then the prixod moves.
    if (standingDealId && (await dealPaidUpsale(tx, standingDealId))) throw new DealError('upsale_paid');
    await tx
      .update(receipts)
      .set(
        dealId
          ? // RE-FILING clears it too, and for the same reason the detach
            // branch below spells out. `stampCalcLink` cannot repair it: its
            // UPDATE is guarded by `calc_request_id IS NULL`, so a link a
            // person had confirmed survives the move and the OLD deal's
            // calculation goes on being measured by cargo that has left it —
            // while the new deal's quote is measured by nothing.
            {
              dealId,
              calcRequestId: null,
              calcLinkSource: null,
              calcLinkConfirmedAt: null,
              calcLinkConfirmedBy: null,
            }
          : // Detaching takes the calculation link with it. The link's whole
            // meaning is «this cargo was priced by that quote», and a quote
            // reaches cargo only through the deal — so a link left standing
            // on a detached prixod would go on measuring a job it is no
            // longer part of.
            {
              dealId: null,
              calcRequestId: null,
              calcLinkSource: null,
              calcLinkConfirmedAt: null,
              calcLinkConfirmedBy: null,
            },
      )
      .where(eq(receipts.id, receiptId));
    if (dealId) await stampCalcLink(tx, receiptId, dealId);
    if (ftlLocked && ftlDoor) ftlInherited = await inheritFromDealTx(tx, receiptId, ftlDoor, ftlLocked, ctx);
    // A «Kompensatsiya» for this prixod's lost cargo (0105) is the job's
    // price taken back: it FOLLOWS the prixod to the right job (or off it),
    // in this transaction, under the row lock the UPDATE above took — or the
    // handover gate and the deal's profit would read it on the wrong deal.
    await followCompensationDealTx(tx, receiptId, dealId, ctx);
    await writeAudit(tx, ctx, {
      entityType: 'receipt',
      entityId: receiptId,
      action: 'update',
      before: { deal: standingDealId },
      after: { deal: dealId },
    });
  });
  // A seller's own re-file that carried an FTL deal's mark onto his prixod is
  // the same news as his own mark (FtlMarked): it is how a light lot leaves
  // his month and can lift its density band.
  if (ftlInherited && ftlDoor && !ftlDoor.office) {
    await notifyFtlMarked({ kind: 'receipt', id: receiptId, actorId: ftlDoor.actorId }).catch((err) =>
      logger.error({ err, receiptId }, '[ftl] FtlMarked notice failed'),
    );
  }
  // Round 26: «sdelkaga qaysi yukligini ulaganimdan keyin…» — linking is where
  // the owner starts, and by then the cargo is usually already sitting in the
  // Chinese warehouse. A confirmed receipt IS received cargo, so the link
  // itself counts as the first trigger; the later states catch up on their own
  // events. Fenced: a funnel that refuses to move must never fail the link.
  if (dealId && receipt.status === 'confirmed') {
    try {
      await applyCargoTrigger([dealId], 'received', ctx);
    } catch (err) {
      logger.error({ err, dealId }, 'deal auto-stage on link failed');
    }
  }
}

// ---------------------------------------------------------------------------
// Deal stages: the owner's editor, and the cargo that moves the funnel
// (round 26, owner's item 6)
// ---------------------------------------------------------------------------

/**
 * The cargo states a stage may follow, in the order cargo lives them. Five
 * are the moments the warehouse announces as events; `handed_partial` is the
 * owner's round-27 addition for split shipments — the first handover parks
 * the deal there, and `handed` fires only once EVERYTHING is in the client's
 * hands. The migration's CHECK constraint repeats this list.
 */
export const CARGO_TRIGGERS = [
  'received',
  'departed',
  'arrived',
  'ready',
  'handed_partial',
  'handed',
] as const;
export type CargoTrigger = (typeof CARGO_TRIGGERS)[number];

/**
 * Is every box of the deal's linked cargo in the client's hands?
 *
 * The denominator excludes lost and void boxes — they will never be issued,
 * and counting them would park the deal at «qisman topshirildi» for ever,
 * which is the deferral's lesson retold (deviation.ts). At least one box must
 * actually be issued: a deal whose entire cargo was voided is not "handed".
 */
export async function dealFullyIssued(dealId: string): Promise<boolean> {
  const outstanding = notInArray(boxes.status, ['issued', 'lost', 'void']);
  const [row] = await db
    .select({
      issued: sql<number>`count(*) FILTER (WHERE ${boxes.status} = 'issued')`,
      outstanding: sql<number>`count(*) FILTER (WHERE ${outstanding})`,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .where(and(eq(receipts.dealId, dealId), isNull(receipts.voidedAt)));
  return Number(row?.issued ?? 0) > 0 && Number(row?.outstanding ?? 0) === 0;
}

export const dealStageSchema = z.object({
  name: z.string().trim().min(2).max(120),
  kind: z.enum(['open', 'won', 'lost']).default('open'),
  color: z.enum(STAGE_COLORS).default('gray'),
  sortOrder: z.number().int().min(0).max(10_000).default(100),
  active: z.boolean().default(true),
  cargoTrigger: z.enum(CARGO_TRIGGERS).nullable().default(null),
});

export async function saveDealStage(
  input: z.infer<typeof dealStageSchema> & { id?: string },
  ctx: AuditContext,
) {
  if (!ctx.actorId) throw new DealError('unauthenticated');
  // Cargo may win a deal, only a person may lose one: a lost stage needs a
  // written-down reason (see moveDeal), which an automatic move cannot give.
  if (input.cargoTrigger && input.kind === 'lost') throw new DealError('trigger_on_lost');
  const values = {
    name: input.name,
    kind: input.kind,
    color: input.color,
    sortOrder: input.sortOrder,
    active: input.active,
    cargoTrigger: input.cargoTrigger,
  };
  const row = await db.transaction(async (tx) => {
    const [saved] = input.id
      ? await tx.update(dealStages).set(values).where(eq(dealStages.id, input.id)).returning()
      : await tx.insert(dealStages).values(values).returning();
    if (!saved) throw new DealError('not_found');
    // The lead editor's funnel law, checked INSIDE the transaction so a
    // refusal rolls the change back: no won stage silently breaks winning,
    // no open stage leaves a new deal nowhere to start.
    const remaining = await tx.select().from(dealStages).where(eq(dealStages.active, true));
    for (const required of ['open', 'won'] as const) {
      if (!remaining.some((stage) => stage.kind === required)) {
        throw new DealError(`needs_${required}`);
      }
    }
    return saved;
  });
  await writeAudit(db, ctx, {
    entityType: 'deal_stage',
    entityId: row.id,
    action: input.id ? 'update' : 'create',
    after: values,
  });
  return row;
}

/**
 * Reorder the deal funnel in one go — the lead editor's move, verbatim: the
 * ids arrive in the order the owner arranged and `sort_order` is rewritten
 * from that, so two stages can never share a position. Order is load-bearing
 * here twice over: the board's columns AND the cargo engine's forward-only
 * rule both read it.
 */
export async function reorderDealStages(ids: string[], ctx: AuditContext): Promise<void> {
  if (!ctx.actorId) throw new DealError('unauthenticated');
  await db.transaction(async (tx) => {
    for (const [index, stageId] of ids.entries()) {
      await tx
        .update(dealStages)
        .set({ sortOrder: (index + 1) * 10 })
        .where(eq(dealStages.id, stageId));
    }
  });
  await writeAudit(db, ctx, {
    entityType: 'deal_stage',
    entityId: ids[0] ?? '00000000-0000-0000-0000-000000000000',
    action: 'update',
    after: { order: ids },
  });
}

/**
 * Remove a stage, moving its deals somewhere else first — orphaning a deal
 * off the board is how a job disappears. The funnel law holds inside the
 * transaction, same as the save.
 */
export async function deleteDealStage(
  id: string,
  moveToId: string,
  ctx: AuditContext,
): Promise<void> {
  if (!ctx.actorId) throw new DealError('unauthenticated');
  if (id === moveToId) throw new DealError('same_stage');
  const target = await db.query.dealStages.findFirst({ where: eq(dealStages.id, moveToId) });
  if (!target) throw new DealError('stage_not_found');

  await db.transaction(async (tx) => {
    await tx.update(deals).set({ stageId: moveToId }).where(eq(deals.stageId, id));
    await tx.delete(dealStages).where(eq(dealStages.id, id));
    const remaining = await tx.select().from(dealStages).where(eq(dealStages.active, true));
    for (const required of ['open', 'won'] as const) {
      if (!remaining.some((stage) => stage.kind === required)) {
        throw new DealError(`needs_${required}`);
      }
    }
  });
  await writeAudit(db, ctx, {
    entityType: 'deal_stage',
    entityId: id,
    action: 'delete',
    after: { movedTo: moveToId },
  });
}

/** How many deals sit in each stage — shown beside the editor. */
export async function dealStageUsage(): Promise<Record<string, number>> {
  const rows = await db
    .select({ stageId: deals.stageId, n: sql<number>`count(*)` })
    .from(deals)
    .groupBy(deals.stageId);
  return Object.fromEntries(rows.map((row) => [row.stageId, Number(row.n)]));
}

/**
 * Move every open deal in `dealIds` forward to the stage that follows this
 * cargo state — the whole of the owner's item 6 in one function.
 *
 * Forward ONLY: a second truck departing must never drag a deal that is
 * already «tayyor» back to «yo'lda» — with several receipts on one job the
 * SAME state arrives many times, and the furthest point reached is the truth.
 * Won and lost deals are settled and stay where the person put them. The move
 * itself goes through `moveDeal`, so the audit row, the DealStageChanged
 * event and the owner's phase-7 rules all see an automatic move exactly as
 * they see a drag on the board.
 */
export async function applyCargoTrigger(
  dealIds: string[],
  trigger: CargoTrigger,
  ctx: AuditContext,
): Promise<number> {
  if (dealIds.length === 0) return 0;
  const all = await listStages(true);
  // First matching active column left to right; a lost stage never qualifies
  // (the editor refuses it, and this guard holds even against hand-edited
  // rows).
  const target = all.find(
    (stage) => stage.active && stage.cargoTrigger === trigger && stage.kind !== 'lost',
  );
  if (!target) return 0;
  const byId = new Map(all.map((stage) => [stage.id, stage]));
  let moved = 0;
  for (const dealId of dealIds) {
    // Fenced per deal: one refused move must not strand the rest of the truck.
    try {
      const deal = await db.query.deals.findFirst({ where: eq(deals.id, dealId) });
      if (!deal) continue;
      const current = byId.get(deal.stageId);
      if (!current || current.kind !== 'open') continue;
      if (target.sortOrder <= current.sortOrder) continue;
      await moveDeal(dealId, target.id, ctx);
      moved += 1;
    } catch (err) {
      logger.error({ err, dealId, trigger }, 'deal auto-stage move failed');
    }
  }
  return moved;
}

export interface DealReality {
  receiptCount: number;
  boxCount: number;
  volumeM3: number;
  weightKg: number;
  /** Boxes still short of the client's hands — the deferral's end condition. */
  pendingBoxes: number;
  arrivedBoxes: number;
  lostBoxes: number;
}

const EMPTY_REALITY: DealReality = {
  receiptCount: 0,
  boxCount: 0,
  volumeM3: 0,
  weightKg: 0,
  pendingBoxes: 0,
  arrivedBoxes: 0,
  lostBoxes: 0,
};

/**
 * What actually turned up, summed from the receipts — for a whole LIST of
 * deals in one pair of grouped queries.
 *
 * This is the board's shape, not the card's: `dealsNeedingAttention` asks the
 * question for every open deal on every render of /bitimlar, and asking it one
 * deal at a time was two round trips per deal — ~350 queries on the owner's
 * board, growing with every deal he opens, which is the screen he reported
 * freezing. A deal with no receipts is simply absent from the grouped rows;
 * the caller gets the zero object, which is what per-deal aggregation returned
 * for it anyway.
 *
 * Voided receipts are excluded: a receipt that was cancelled never happened,
 * and counting its volume would make the deal look 40 % over when it is not.
 */
export async function dealRealitiesFor(dealIds: string[]): Promise<Map<string, DealReality>> {
  const map = new Map<string, DealReality>();
  if (dealIds.length === 0) return map;

  const totals = await db
    .select({
      dealId: receipts.dealId,
      receipts: sql<number>`count(DISTINCT ${receipts.id})`,
      boxes: sql<number>`coalesce(sum(${receiptLots.boxCount}), 0)`,
      volume: sql<number>`coalesce(sum(${receiptLots.totalVolumeM3}), 0)`,
      weight: sql<number>`coalesce(sum(${receiptLots.totalWeightKg}), 0)`,
    })
    .from(receipts)
    .leftJoin(receiptLots, eq(receiptLots.receiptId, receipts.id))
    .where(and(inArray(receipts.dealId, dealIds), isNull(receipts.voidedAt)))
    .groupBy(receipts.dealId);

  // inArray/notInArray, never `IN ${array}`: a JS array interpolated into a raw
  // drizzle fragment is bound as ONE parameter and postgres refuses it.
  const settled = notInArray(boxes.status, [...SETTLED_BOX_STATUSES]);
  const arrived = inArray(boxes.status, [...ARRIVED_BOX_STATUSES]);
  const boxStates = await db
    .select({
      dealId: receipts.dealId,
      pending: sql<number>`count(*) FILTER (WHERE ${settled})`,
      arrived: sql<number>`count(*) FILTER (WHERE ${arrived})`,
      lost: sql<number>`count(*) FILTER (WHERE ${boxes.status} = 'lost')`,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .where(and(inArray(receipts.dealId, dealIds), isNull(receipts.voidedAt)))
    .groupBy(receipts.dealId);

  const states = new Map(boxStates.map((row) => [row.dealId, row]));
  for (const row of totals) {
    if (!row.dealId) continue;
    const state = states.get(row.dealId);
    map.set(row.dealId, {
      receiptCount: Number(row.receipts),
      boxCount: Number(row.boxes),
      volumeM3: Number(row.volume),
      weightKg: Number(row.weight),
      pendingBoxes: Number(state?.pending ?? 0),
      arrivedBoxes: Number(state?.arrived ?? 0),
      lostBoxes: Number(state?.lost ?? 0),
    });
  }
  return map;
}

export async function dealReality(dealId: string): Promise<DealReality> {
  return (await dealRealitiesFor([dealId])).get(dealId) ?? EMPTY_REALITY;
}

/**
 * What each deal's code cannot say — for the three pickers, in three queries
 * for the whole list rather than three per row (#432, #526).
 *
 * The goods name has two sources and they answer different questions: the
 * prixod's lots are what the warehouse actually wrote on the cartons, the
 * VED's `deal_lines` are what the price was put on. The prixod WINS when one
 * exists, because a picker that shows cargo must name the cargo that came;
 * the lines are the fallback for a deal whose goods are still only agreed.
 * Russian before Chinese, the precedence #583 set for the mirror picker —
 * `product_name_zh` is the supplier's own label and the office reads this.
 *
 * The count is over goods KINDS (`lotGoodsKindsSql`, the owner's item 4,
 * 2026-11-10): a lot whose tarkib names three goods is three kinds, a plain
 * lot is its one name. Fed the lot's LABEL the picker printed «Клавиатура +2
 * +1» — the tarkib's count and its own, two numbers about two things. The
 * first is the alphabetically first of the lots' FIRST kinds, which for a
 * deal with no tarkib is the name it always printed.
 */
export async function dealCargoFor(
  dealIds: string[],
): Promise<Map<string, Omit<DealCargo, 'quotedVolumeM3' | 'quotedWeightKg'>>> {
  const map = new Map<string, Omit<DealCargo, 'quotedVolumeM3' | 'quotedWeightKg'>>();
  if (dealIds.length === 0) return map;

  const [realities, fromReceipts, fromLines] = await Promise.all([
    dealRealitiesFor(dealIds),
    db
      .select({
        dealId: receipts.dealId,
        first: sql<string>`(array_agg(kind.name ORDER BY kind.at, kind.name))[1]`,
        n: sql<number>`count(DISTINCT kind.name)`,
      })
      .from(receipts)
      .innerJoin(receiptLots, eq(receiptLots.receiptId, receipts.id))
      .innerJoin(
        sql`LATERAL unnest(${lotGoodsKindsSql(sql`${receiptLots}`)}) WITH ORDINALITY AS kind(name, at)`,
        sql`true`,
      )
      .where(and(inArray(receipts.dealId, dealIds), isNull(receipts.voidedAt)))
      .groupBy(receipts.dealId),
    db
      .select({
        dealId: dealLines.dealId,
        first: sql<string>`(array_agg(${dealLines.description} ORDER BY ${dealLines.seq}))[1]`,
        n: sql<number>`count(*)`,
      })
      .from(dealLines)
      .where(inArray(dealLines.dealId, dealIds))
      .groupBy(dealLines.dealId),
  ]);

  const lines = new Map(fromLines.map((row) => [row.dealId, row]));
  const received = new Map(
    fromReceipts.filter((row) => row.dealId).map((row) => [row.dealId as string, row]),
  );

  for (const id of dealIds) {
    const reality = realities.get(id);
    const goods = received.get(id) ?? lines.get(id);
    map.set(id, {
      receiptCount: reality?.receiptCount ?? 0,
      volumeM3: reality?.volumeM3 ?? 0,
      weightKg: reality?.weightKg ?? 0,
      goods: goods?.first ?? null,
      goodsExtra: goods ? Math.max(0, Number(goods.n) - 1) : 0,
    });
  }
  return map;
}

export async function deviationThreshold(): Promise<number> {
  return getSetting('deal_deviation_threshold_pct');
}

/** The deal card's headline: quote, reality, and the gap between them. */
export async function dealDeviation(dealId: string): Promise<{
  reality: DealReality;
  deviation: Deviation;
}> {
  const deal = await db.query.deals.findFirst({ where: eq(deals.id, dealId) });
  if (!deal) throw new DealError('not_found');
  const reality = await dealReality(dealId);
  const deviation = compareQuote(
    {
      volumeM3: deal.quotedVolumeM3 === null ? null : Number(deal.quotedVolumeM3),
      weightKg: deal.quotedWeightKg === null ? null : Number(deal.quotedWeightKg),
      amount: deal.quotedAmount === null ? null : Number(deal.quotedAmount),
    },
    { volumeM3: reality.volumeM3, weightKg: reality.weightKg },
    await deviationThreshold(),
  );
  return { reality, deviation };
}

/**
 * Price control, run the moment a receipt is confirmed.
 *
 * This is the feature nobody asked for and everybody needs (DEALS.md). It
 * fires while the cargo is still sitting in the Chinese warehouse — the only
 * moment at which the client can still say "then send it back" — instead of at
 * the counter in Tashkent, which is where the argument happens today.
 *
 * Two cases, and no third:
 *  - the cargo belongs to no deal at all → "unquoted cargo, set a price"
 *  - a deal exists and reality is more than the threshold away from the quote
 *    → the numbers, both sides, and a suggested amount
 *
 * It NEVER blocks anything (owner's answer 1: "notify above 10 %, never block
 * loading"), and it never throws: a receipt that is physically in the building
 * must not fail to be recorded because a notification could not be composed.
 */
export async function priceControlOnReceipt(
  tx: Tx,
  input: {
    receiptId: string;
    receiptNumber: string;
    clientId: string | null;
    warehouseCode: string;
    volumeM3: number;
    weightKg: number;
    boxCount: number;
    /**
     * Read by the CALLER, before its transaction opened.
     *
     * This used to be a `getSetting` right here, and `getSetting` runs on the
     * pooled `db` handle — so a receipt confirm, which is the busiest button
     * in the warehouse, asked for an eleventh connection while its
     * transaction already held one of the ten. That is #714's total freeze in
     * the receive path: ten simultaneous confirms and every screen in the
     * company stops. The value is a number now, and the door is shut for
     * anything else this function grows.
     */
    deviationThreshold: number;
    /**
     * The client's open-deal codes, read by the caller inside its own
     * transaction. Splits the no-deal branch (round 107, owner's item 3): a
     * receipt that COULD be attached to an open deal gets «biriktir», one
     * that has nothing to attach to keeps «narx qo'ying» — they are
     * different jobs for the seller.
     */
    openDealCodes: string[];
    /**
     * The prixod's deal as the CALLER decided it, on the same transaction
     * (`receiptDealInTx`, docs/PRIXOD-XABARI.md §C.2) — null for cargo with no
     * owner. Handed over instead of derived a second time here, so the
     * `ReceiptConfirmed` the caller wrote and the alarm below cannot disagree
     * about the same prixod. `dealId` is the prixod's OWN deal: one that
     * belongs to another client (a stale form, a client correction) is no
     * deal of this prixod's, and is neither compared against nor named.
     */
    deal: { state: ReceiptDealState; dealId: string | null } | null;
    /**
     * True when the caller wrote, in this same transaction, the
     * `ReceiptConfirmed` that carries the alarm to its people («Prixod
     * keldi», receipt-arrival.ts). The alert event is then marked `folded`:
     * still emitted — the owner's automation rules listen to it — and told to
     * nobody a second time. An ARGUMENT, defaulting to false, because only
     * the caller knows it did that: a later caller that emits no such event
     * must get its alarm delivered.
     */
    folded?: boolean;
  },
  ctx: AuditContext,
): Promise<void> {
  try {
    if (!input.clientId || !input.deal) return; // unknown cargo already has its own alert

    const client = await tx.query.clients.findFirst({ where: eq(clients.id, input.clientId) });
    if (!client) return;

    // The deal this receipt belongs to, if the receiving screen was told. The
    // link is set before confirm; nothing here guesses, because a wrong guess
    // would silence the alert that matters most.
    const dealId = input.deal.dealId;
    const folded = input.folded === true ? { folded: true } : {};

    if (!dealId) {
      // Case 1. The single biggest source of "it came out expensive"
      // complaints is cargo that was never quoted at all — unless the deal
      // EXISTS and simply was not linked, where the honest ask is «attach
      // it», not «set a price» (the price already lives on the deal).
      await emitEvent(tx, {
        // The state's own alarm (`alertOfDealState`): «attach it» for a client
        // with something to attach to, «price it» otherwise.
        type: alertOfDealState(input.deal.state) ?? 'UnquotedCargo',
        payload: {
          ...folded,
          openDealCodes: input.openDealCodes,
          receiptId: input.receiptId,
          number: input.receiptNumber,
          clientId: input.clientId,
          clientCode: client.clientCode,
          clientName: client.name,
          warehouseCode: input.warehouseCode,
          volumeM3: input.volumeM3,
          weightKg: input.weightKg,
          boxCount: input.boxCount,
        },
        entityType: 'receipt',
        entityId: input.receiptId,
        actorId: ctx.actorId,
      });
      return;
    }

    const deal = await tx.query.deals.findFirst({ where: eq(deals.id, dealId) });
    if (!deal) return;

    // Case 2. Linked to a deal that carries NO PRICE. The comparison below has
    // nothing to compare against, so it answers «incomparable», `worthAlerting`
    // says no, and the cargo goes quiet — which is the exact failure the whole
    // of price control exists to prevent, reached by attaching rather than by
    // forgetting.
    //
    // This is not new with round 111's auto-deal; it has been live since round
    // 107 made `winLead` ALWAYS open a deal, unpriced when the lead carried no
    // quote. What round 111 changes is how often: an unpriced open deal
    // becomes the normal state of a brand-new client, so the hole had to close
    // in the same round that widens it.
    //
    // The test is the AMOUNT and not `deviation.incomparable`: incomparable
    // means «no quoted size», and a deal priced at $4,000 with no volume or
    // weight on it is properly quoted and must not raise this alarm.
    if (deal.quotedAmount === null) {
      await emitEvent(tx, {
        type: 'UnquotedCargo',
        payload: {
          // The deal it IS on, so the seller lands where the price goes rather
          // than on the receipt. `UnquotedCargo` renders no deal line today,
          // so this costs no locale word and the message is unchanged.
          ...folded,
          openDealCodes: [deal.code],
          receiptId: input.receiptId,
          number: input.receiptNumber,
          clientId: input.clientId,
          clientCode: client.clientCode,
          clientName: client.name,
          warehouseCode: input.warehouseCode,
          volumeM3: input.volumeM3,
          weightKg: input.weightKg,
          boxCount: input.boxCount,
        },
        entityType: 'receipt',
        entityId: input.receiptId,
        actorId: ctx.actorId,
      });
      return;
    }

    // Reality is the WHOLE deal, not this receipt: a shipment split over two
    // days is only over the threshold once both halves are in, and alerting on
    // the first half alone would cry wolf on every split job.
    const reality = await dealRealityIn(tx, dealId);
    const threshold = input.deviationThreshold;
    const deviation = compareQuote(
      {
        volumeM3: deal.quotedVolumeM3 === null ? null : Number(deal.quotedVolumeM3),
        weightKg: deal.quotedWeightKg === null ? null : Number(deal.quotedWeightKg),
        amount: deal.quotedAmount === null ? null : Number(deal.quotedAmount),
      },
      { volumeM3: reality.volumeM3, weightKg: reality.weightKg },
      threshold,
    );
    // Over the quote only: see `worthAlerting`. A job that has received half
    // its cargo is 50 % "under", and messaging about that on every split
    // shipment would train everyone to ignore the channel.
    if (!worthAlerting(deviation)) return;

    await emitEvent(tx, {
      type: 'DealDeviation',
      payload: {
        dealId,
        dealCode: deal.code,
        receiptId: input.receiptId,
        number: input.receiptNumber,
        clientId: input.clientId,
        clientCode: client.clientCode,
        clientName: client.name,
        warehouseCode: input.warehouseCode,
        quotedVolumeM3: deal.quotedVolumeM3 === null ? null : Number(deal.quotedVolumeM3),
        quotedWeightKg: deal.quotedWeightKg === null ? null : Number(deal.quotedWeightKg),
        quotedAmount: deal.quotedAmount === null ? null : Number(deal.quotedAmount),
        quotedCurrency: deal.quotedCurrency,
        actualVolumeM3: reality.volumeM3,
        actualWeightKg: reality.weightKg,
        worstPct: deviation.worstPct,
        driver: deviation.driver,
        suggestedAmount: deviation.suggestedAmount,
        ownerId: deal.ownerId,
      },
      entityType: 'deal',
      entityId: dealId,
      actorId: ctx.actorId,
    });
  } catch {
    // Deliberately swallowed. The cargo is in the building; the receipt is the
    // record of that fact and must survive a failure in the advisory layer.
    // The same choice `closeExpectedOnReceipt` already makes.
  }
}

/** `dealReality` against an open transaction, for the confirm path. */
async function dealRealityIn(tx: Tx, dealId: string): Promise<{ volumeM3: number; weightKg: number }> {
  const [totals] = await tx
    .select({
      volume: sql<number>`coalesce(sum(${receiptLots.totalVolumeM3}), 0)`,
      weight: sql<number>`coalesce(sum(${receiptLots.totalWeightKg}), 0)`,
    })
    .from(receipts)
    .innerJoin(receiptLots, eq(receiptLots.receiptId, receipts.id))
    .where(and(eq(receipts.dealId, dealId), isNull(receipts.voidedAt)));
  return { volumeM3: Number(totals?.volume ?? 0), weightKg: Number(totals?.weight ?? 0) };
}

// ---------------------------------------------------------------------------
// Deferred payment (DEALS.md answer 4)
// ---------------------------------------------------------------------------

export async function deferPayment(
  dealId: string,
  input: { reason: string; untilAllArrived: boolean; untilDate?: string | null },
  ctx: AuditContext,
  /**
   * WHO grants the «muddat» (0114, the owner's 2a): a deferral lets cargo go
   * with money owed, so it is the same decision as the counter's tick and
   * asks the same predicate — a seller for his own clients, the admin and
   * the accountant for everybody. REQUIRED: an optional one fails open (#790).
   */
  granter: MoneyActor,
): Promise<void> {
  if (!input.reason.trim()) throw new DealError('reason_required');
  if (!input.untilAllArrived && !input.untilDate) throw new DealError('end_required');
  const deal = await db.query.deals.findFirst({ where: eq(deals.id, dealId) });
  if (!deal) throw new DealError('not_found');
  const owner = await db.query.clients.findFirst({
    where: eq(clients.id, deal.clientId),
    columns: { salesManagerId: true },
  });
  if (!mayGrantDebt(granter, { salesManagerId: owner?.salesManagerId ?? null })) {
    throw new DealError('not_your_client');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(deals)
      .set({
        deferralReason: input.reason.trim(),
        deferredBy: ctx.actorId,
        deferredAt: new Date(),
        deferUntilAllArrived: input.untilAllArrived,
        deferUntilDate: input.untilAllArrived ? null : input.untilDate!,
        deferralEndedAt: null,
      })
      .where(eq(deals.id, dealId));
    await writeAudit(tx, ctx, {
      entityType: 'deal',
      entityId: dealId,
      action: 'update',
      after: {
        deferred: true,
        reason: input.reason.trim(),
        until: input.untilAllArrived ? 'all_arrived' : input.untilDate,
      },
    });
  });
}

/** Is this client's money currently deferred, and what should the gate say? */
export async function activeDeferrals(clientId: string): Promise<
  { dealId: string; code: string; reason: string; pendingBoxes: number; untilDate: string | null }[]
> {

  const rows = await db
    .select({
      id: deals.id,
      code: deals.code,
      reason: deals.deferralReason,
      untilDate: deals.deferUntilDate,
      untilAllArrived: deals.deferUntilAllArrived,
    })
    .from(deals)
    .where(
      and(
        eq(deals.clientId, clientId),
        sql`${deals.deferredAt} IS NOT NULL`,
        isNull(deals.deferralEndedAt),
      ),
    );

  const out = [];
  for (const row of rows) {
    const reality = await dealReality(row.id);
    // A date-bound deferral that has passed is no longer a deferral; the sweep
    // below closes it properly, but the gate must not honour it in the meantime.
    if (!row.untilAllArrived && row.untilDate && row.untilDate < todayIso()) continue;
    if (row.untilAllArrived && allArrived({ total: reality.boxCount, pending: reality.pendingBoxes }))
      continue;
    out.push({
      dealId: row.id,
      code: row.code,
      reason: row.reason ?? '',
      pendingBoxes: reality.pendingBoxes,
      untilDate: row.untilDate,
    });
  }
  return out;
}

/** Tashkent's day — the one `liveDeferralWhere` binds too (R5). */
function todayIso(): string {
  return tashkentDay();
}

/**
 * Close the deferrals that have run out, and say so.
 *
 * A deferral that expires in silence is how a debtor disappears from the
 * debtor list for good, so the client returns to the list AND the person who
 * granted it is told (DEALS.md: "the sales manager is nudged").
 */
export async function resolveExpiredDeferrals(now = new Date()): Promise<number> {
  const rows = await db
    .select({
      id: deals.id,
      code: deals.code,
      clientId: deals.clientId,
      ownerId: deals.ownerId,
      deferredBy: deals.deferredBy,
      untilDate: deals.deferUntilDate,
      untilAllArrived: deals.deferUntilAllArrived,
    })
    .from(deals)
    .where(and(sql`${deals.deferredAt} IS NOT NULL`, isNull(deals.deferralEndedAt)));

  const today = tashkentDay(now);
  let closed = 0;
  for (const row of rows) {
    let expired = false;
    if (row.untilAllArrived) {
      const reality = await dealReality(row.id);
      expired = allArrived({ total: reality.boxCount, pending: reality.pendingBoxes });
    } else if (row.untilDate) {
      expired = row.untilDate < today;
    }
    if (!expired) continue;

    await db.transaction(async (tx) => {
      await tx.update(deals).set({ deferralEndedAt: now }).where(eq(deals.id, row.id));
      await emitEvent(tx, {
        type: 'DealDeferralEnded',
        payload: {
          dealId: row.id,
          dealCode: row.code,
          clientId: row.clientId,
          ownerId: row.ownerId ?? row.deferredBy,
          reason: row.untilAllArrived ? 'all_arrived' : 'date_passed',
        },
        entityType: 'deal',
        entityId: row.id,
        actorId: null,
      });
    });
    closed += 1;
  }
  return closed;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listStages(includeInactive = false) {
  return db
    .select()
    .from(dealStages)
    .where(includeInactive ? sql`true` : eq(dealStages.active, true))
    // A tiebreak, because two stages may share a sortOrder and Postgres then
    // returns them in whatever order it likes — the funnel's columns would
    // swap between page loads, and anything that picks "the next stage" from
    // this list stops being repeatable. The lead funnel has always had one.
    .orderBy(asc(dealStages.sortOrder), asc(dealStages.name));
}

export interface DealRow {
  id: string;
  code: string;
  title: string | null;
  stageId: string;
  clientId: string;
  clientCode: string;
  clientName: string;
  ownerId: string | null;
  ownerName: string | null;
  quotedAmount: string | null;
  quotedCurrency: string | null;
  quotedVolumeM3: string | null;
  quotedWeightKg: string | null;
  /** What the cargo is: the first goods line, or the typed title. */
  goods: string | null;
  /** How many more goods lines there are beyond the first. */
  goodsExtra: number;
  deferred: boolean;
  createdAt: Date;
  /** Where the owner put it in its column; null = nobody has (0075). */
  boardOrder: number | null;
  /**
   * An OPEN deal with a position lacking a TNVED code — the `deal-tnved-missing`
   * chip on the VED's board (G3 a), from the very fragment his home row counts.
   * Computed only on the VED's board (`vedWork`); every other board reads false
   * and pays nothing.
   */
  tnvedMissing: boolean;
}

/**
 * The board and the list read through here.
 *
 * `ownerId` narrows to one salesperson's own jobs. It is a parameter rather
 * than a rule baked in because who may see everyone's work is a permission
 * question the CALLER already answered — the same split `listLeads` uses.
 */
/**
 * What the deal board's search box matches, as ONE fragment.
 *
 * Shared with `closedDealCounts` for the reason the lead one is: the closed
 * columns show a slice and print the true total, so filtering the cards
 * without filtering the totals makes the «+N · show all» footer lie.
 *
 * It reaches the CLIENT CODE, which is what a person actually types when they
 * are looking for somebody's job — so both queries carry the clients join.
 */
export function dealTextWhere(q?: string) {
  const text = q?.trim();
  if (!text) return undefined;
  const like = likeNeedle(text);
  return sql`(${deals.code} ILIKE ${like} OR ${deals.title} ILIKE ${like} OR ${clients.clientCode} ILIKE ${like})`;
}

/**
 * Everything the board's filter panel can ask (round 71) — the deal board's
 * twin of `LeadBoardFilters`, consumed by `listDeals` AND `closedDealCounts`
 * so the «+N · show all» footer cannot lie on a filtered board (#513).
 *
 * `vedWork` is not a filter anybody types: it is the VED's board itself (G3 a,
 * `deals/ved-work.ts`), set by the page from `dealBoardShape` — in place of the
 * owner filter, which would show him only the deals he owns (usually none).
 */
export interface DealBoardFilters {
  ownerId?: string;
  /** The VED's slice: deals with a calc request, open deals lacking a TNVED. */
  vedWork?: boolean;
  clientId?: string;
  stageId?: string;
  /** The board's search box (code, title, client code). */
  q?: string;
  createdFrom?: string;
  createdTo?: string;
  amountMin?: number;
  amountMax?: number;
  volMin?: number;
  volMax?: number;
  kgMin?: number;
  kgMax?: number;
  /** Text across the deal's written record: its note and the lenta. */
  lenta?: string;
}

export function dealBoardWhere(filters: DealBoardFilters) {
  const conditions = [];
  const text = dealTextWhere(filters.q);
  if (text) conditions.push(text);
  if (filters.ownerId) conditions.push(eq(deals.ownerId, filters.ownerId));
  if (filters.vedWork) conditions.push(vedWorkSql(sql`${deals}`));
  if (filters.clientId) conditions.push(eq(deals.clientId, filters.clientId));
  if (filters.stageId) conditions.push(eq(deals.stageId, filters.stageId));
  // Tashkent's days, inclusive of `createdTo` — `leadBoardWhere`'s bounds (R5).
  if (filters.createdFrom) {
    conditions.push(sql`${deals.createdAt} >= ((${filters.createdFrom}::date)::timestamp AT TIME ZONE 'Asia/Tashkent')`);
  }
  if (filters.createdTo) {
    conditions.push(sql`${deals.createdAt} < ((${filters.createdTo}::date + 1)::timestamp AT TIME ZONE 'Asia/Tashkent')`);
  }
  if (filters.amountMin !== undefined) conditions.push(sql`${deals.quotedAmount} >= ${filters.amountMin}`);
  if (filters.amountMax !== undefined) conditions.push(sql`${deals.quotedAmount} <= ${filters.amountMax}`);
  if (filters.volMin !== undefined) conditions.push(sql`${deals.quotedVolumeM3} >= ${filters.volMin}`);
  if (filters.volMax !== undefined) conditions.push(sql`${deals.quotedVolumeM3} <= ${filters.volMax}`);
  if (filters.kgMin !== undefined) conditions.push(sql`${deals.quotedWeightKg} >= ${filters.kgMin}`);
  if (filters.kgMax !== undefined) conditions.push(sql`${deals.quotedWeightKg} <= ${filters.kgMax}`);
  const lenta = filters.lenta?.trim();
  if (lenta) {
    const like = likeNeedle(lenta);
    // On the VED's board the lenta half asks only the lentas he can READ: a
    // calc deal's (15a — the calc card door's deal arm, `dealCarriesCalcSql`,
    // is exactly what `ClientFeed` lets him open). His slice also holds open
    // deals that merely lack a TNVED code, whose lenta is not his, and a
    // filter over it would answer «does a hidden note contain this word» by
    // the column's count. The deal's own note stays in for every deal: the
    // card prints it to him (`DealFacts`).
    const readable = filters.vedWork ? sql` AND ${dealCarriesCalcSql(sql`${deals}`)}` : sql``;
    // EXISTS, never a join — a card with three matching notes is one card.
    // Telegram messages stay out on purpose: they are per-manager (#383).
    conditions.push(
      sql`(${deals.note} ILIKE ${like} OR (EXISTS (
        SELECT 1 FROM crm_activities a
        WHERE a.entity_type = 'deal' AND a.entity_id = ${deals.id} AND a.note ILIKE ${like}
      )${readable}))`,
    );
  }
  return conditions;
}

/** See `OPEN_PER_STAGE` on the funnel — the same rule, the same reason. */
export const OPEN_DEALS_PER_STAGE = 40;

/**
 * The deal board's own board-order table (0075).
 *
 * The tie-break is `created_at DESC` and not `updated_at`, because that is
 * what this board has always sorted by: a deal is worked on for weeks and an
 * edit must not shuffle it, which is the very complaint this round answers.
 */
const DEAL_BOARD: BoardTable = { table: deals, tieBreak: sql`created_at DESC` };

export async function listDeals(
  filters: DealBoardFilters & {
    openOnly?: boolean;
    /** Only the finished ones — what the board shows a recent slice of. */
    closedOnly?: boolean;
    limit?: number;
    /** Open cards per COLUMN. Ignored unless `openOnly`. */
    perStage?: number;
  },
): Promise<DealRow[]> {
  // In SQL, never over the fetched array — the closed slice is capped at 20.
  const conditions = dealBoardWhere(filters);
  if (filters.openOnly || filters.closedOnly) {
    const terminal = await db
      .select({ id: dealStages.id })
      .from(dealStages)
      .where(notInArray(dealStages.kind, ['open']));
    if (filters.closedOnly) {
      // No terminal stage at all means nothing is closed — and an empty
      // `inArray` is a SQL error, so say "match nothing" out loud.
      conditions.push(
        terminal.length > 0 ? inArray(deals.stageId, terminal.map((s) => s.id)) : sql`false`,
      );
    } else if (terminal.length > 0) {
      conditions.push(notInArray(deals.stageId, terminal.map((s) => s.id)));
    }
  }

  // The open board is capped PER COLUMN (round 74, the funnel's fix applied
  // to its twin): one LIMIT of 300 sorted by date showed the newest 7 % at a
  // year's volume and understated every open column's header by the same
  // 93 %. One extra query names the surviving ids; the typed select below is
  // untouched, so nothing downstream had to change.
  if (filters.openOnly) {
    const perStage = filters.perStage ?? OPEN_DEALS_PER_STAGE;
    const ranked = await db.execute<{ id: string }>(sql`
      SELECT id FROM (
        SELECT ${deals.id} AS id,
               row_number() OVER (
                 PARTITION BY ${deals.stageId}
                 ORDER BY ${deals.boardOrder} ASC NULLS FIRST, ${deals.createdAt} DESC
               ) AS rn
        FROM ${deals}
        INNER JOIN ${clients} ON ${clients.id} = ${deals.clientId}
        ${conditions.length ? sql`WHERE ${and(...conditions)}` : sql``}
      ) ranked
      WHERE rn <= ${perStage}
    `);
    if (ranked.length === 0) return [];
    conditions.push(
      inArray(
        deals.id,
        ranked.map((row) => row.id),
      ),
    );
  }

  const rows = await db
    .select({
      id: deals.id,
      code: deals.code,
      title: deals.title,
      stageId: deals.stageId,
      clientId: deals.clientId,
      clientCode: clients.clientCode,
      clientName: clients.name,
      ownerId: deals.ownerId,
      ownerName: users.fullName,
      quotedAmount: deals.quotedAmount,
      quotedCurrency: deals.quotedCurrency,
      quotedVolumeM3: deals.quotedVolumeM3,
      quotedWeightKg: deals.quotedWeightKg,
      deferredAt: deals.deferredAt,
      deferralEndedAt: deals.deferralEndedAt,
      createdAt: deals.createdAt,
      boardOrder: deals.boardOrder,
      // The SAME fragment the VED's home row counts — on his board only.
      tnvedMissing: filters.vedWork
        ? sql<boolean>`${dealMissingTnvedSql(sql`${deals}`)}`
        : sql<boolean>`false`,
    })
    .from(deals)
    .innerJoin(clients, eq(deals.clientId, clients.id))
    .leftJoin(users, eq(deals.ownerId, users.id))
    .where(conditions.length ? and(...conditions) : undefined)
    // The owner's own order first (0075), «newest raised» only where nobody
    // has placed a card — and THE SAME two keys rank the per-stage cap above,
    // or the board sends forty cards and draws a different forty. The closed
    // slice is cut by `limit` and the numbers are per-column ranks, so what
    // survives is the top of every closed column (the funnel's own note).
    .orderBy(sql`${deals.boardOrder} ASC NULLS FIRST`, desc(deals.createdAt))
    .limit(filters.limit ?? 300);

  // What the cargo IS, which the owner reads before anything else on a board
  // card: «tovar nomi muhum». A deal says it twice — the title somebody typed
  // when they raised it, and the goods lines the VED files during hisoblash —
  // and neither is always there, so the card takes whichever exists and the
  // lines win, being the priced truth. ONE grouped query for the whole board:
  // a description per row would be a query per card (#432, #526).
  const goods = new Map<string, { first: string; extra: number }>();
  if (rows.length > 0) {
    const lines = await db
      .select({
        dealId: dealLines.dealId,
        first: sql<string>`(array_agg(${dealLines.description} ORDER BY ${dealLines.seq}))[1]`,
        n: sql<number>`count(*)`,
      })
      .from(dealLines)
      .where(
        inArray(
          dealLines.dealId,
          rows.map((row) => row.id),
        ),
      )
      .groupBy(dealLines.dealId);
    for (const line of lines) {
      goods.set(line.dealId, { first: line.first, extra: Number(line.n) - 1 });
    }
  }

  return rows.map(({ deferredAt, deferralEndedAt, ...row }) => {
    const own = goods.get(row.id);
    return {
      ...row,
      goods: own?.first ?? row.title ?? null,
      goodsExtra: own?.extra ?? 0,
      deferred: Boolean(deferredAt) && !deferralEndedAt,
      tnvedMissing: Boolean(row.tnvedMissing),
    };
  });
}

/**
 * How many finished deals each closed stage really holds (round 47).
 *
 * The board draws a recent slice of them and the header keeps the true total,
 * so «Sotuv 143» stays 143 even when twelve cards are on screen.
 */
/**
 * How many OPEN deals each column really holds (round 74).
 *
 * The twin of `closedDealCounts`, and what lets the open half be capped per
 * column without lying: the cards are a slice, the header is the truth.
 */
export async function openDealCounts(
  filters: DealBoardFilters,
): Promise<Record<string, number>> {
  const where = [eq(dealStages.kind, 'open'), ...dealBoardWhere(filters)];
  const rows = await db
    .select({ stageId: deals.stageId, n: sql<number>`count(*)` })
    .from(deals)
    .innerJoin(dealStages, eq(deals.stageId, dealStages.id))
    // The predicate reaches the client code, so the join comes with it.
    .innerJoin(clients, eq(deals.clientId, clients.id))
    .where(and(...where))
    .groupBy(deals.stageId);
  return Object.fromEntries(rows.map((row) => [row.stageId, Number(row.n)]));
}

export async function closedDealCounts(
  filters: DealBoardFilters,
): Promise<Record<string, number>> {
  // The SAME builder as the rows (#513) — a filter the counts do not hear
  // makes the «+N · show all» footer lie on a filtered board.
  const where = [notInArray(dealStages.kind, ['open']), ...dealBoardWhere(filters)];
  const rows = await db
    .select({ stageId: deals.stageId, n: sql<number>`count(*)` })
    .from(deals)
    .innerJoin(dealStages, eq(deals.stageId, dealStages.id))
    // The predicate reaches the client code, so the join comes with it.
    .innerJoin(clients, eq(deals.clientId, clients.id))
    .where(and(...where))
    .groupBy(deals.stageId);
  return Object.fromEntries(rows.map((row) => [row.stageId, Number(row.n)]));
}

export async function dealById(id: string) {
  const [row] = await db
    .select({
      deal: deals,
      clientCode: clients.clientCode,
      clientName: clients.name,
      /** For the Telegram lookback panel — the card already joins the client. */
      clientPhones: clients.phones,
      /** Pre-selects the offer's language. NULL for nearly everybody, which
          is exactly why the seller chooses rather than the column deciding. */
      clientLocale: clients.locale,
      /** Whose book the client is in — the card asks the client's LEDGER
          door with it before its lenta prints the client's money. */
      clientSalesManagerId: clients.salesManagerId,
      stageName: dealStages.name,
      stageKind: dealStages.kind,
      stageColor: dealStages.color,
      ownerName: users.fullName,
    })
    .from(deals)
    .innerJoin(clients, eq(deals.clientId, clients.id))
    .innerJoin(dealStages, eq(deals.stageId, dealStages.id))
    .leftJoin(users, eq(deals.ownerId, users.id))
    .where(eq(deals.id, id))
    .limit(1);
  if (!row) return null;
  const lines = await db
    .select()
    .from(dealLines)
    .where(eq(dealLines.dealId, id))
    .orderBy(asc(dealLines.seq));
  const linked = await db
    .select({
      id: receipts.id,
      number: receipts.number,
      receivedAt: receipts.receivedAt,
      voidedAt: receipts.voidedAt,
    })
    .from(receipts)
    .where(eq(receipts.dealId, id))
    .orderBy(desc(receipts.receivedAt));
  // The same contents the PICKER prints (round 79): linking a prixod must
  // not cost it its goods/kg/m³ — the enrichment had been written into one
  // of the two readers only (round 100, owner's item 2).
  const contents = await receiptContents(linked.map((r) => r.id));
  return {
    ...row,
    lines,
    receipts: linked.map((r) => {
      const own = contents.get(r.id);
      return {
        ...r,
        goods: own?.goods ?? '',
        volumeM3: own ? Number(own.volumeM3) : 0,
        weightKg: own ? Number(own.weightKg) : 0,
      };
    }),
  };
}

/**
 * What a set of prixods CONTAINS — goods (ru name preferred), kg, m³ — in
 * ONE grouped query (#432). The picker and the linked list both read this,
 * so the two say the same words about the same cargo. Each lot goes by the
 * name the screens show it under (`lotGoodsShownSql`): its tarkib's while
 * one stands.
 */
async function receiptContents(receiptIds: string[]) {
  if (receiptIds.length === 0)
    return new Map<string, { goods: string; volumeM3: string; weightKg: string }>();
  const rows = await db
    .select({
      receiptId: receiptLots.receiptId,
      goods: sql<string>`string_agg(DISTINCT ${lotGoodsShownSql(sql`${receiptLots}`)}, ', ')`,
      volumeM3: sql<string>`coalesce(sum(${receiptLots.totalVolumeM3}), 0)`,
      weightKg: sql<string>`coalesce(sum(${receiptLots.totalWeightKg}), 0)`,
    })
    .from(receiptLots)
    .where(inArray(receiptLots.receiptId, receiptIds))
    .groupBy(receiptLots.receiptId);
  return new Map(rows.map((row) => [row.receiptId, row]));
}

/** Confirmed receipts of this client that belong to no deal yet. */
/**
 * The client's confirmed prixods that belong to no deal yet.
 *
 * Each row carries WHAT IS IN IT, not when it landed. A picker reading
 * «YW-in-001 · 2026-08-04» asks somebody to remember which day which cargo
 * arrived; the owner: «bizga date kerak emas, shuni tovar nomi va kg kubini
 * ko'rsatadigan qilsa bo'ladimi». The goods name is the receipt's own lots,
 * joined in ONE grouped query rather than one per row (#432) — and it is the
 * Russian name when there is one, because the pickers here are read by the
 * Uzbek office and `product_name_zh` is the supplier's own label.
 */
export async function unlinkedReceipts(clientId: string) {
  const rows = await db
    .select({
      id: receipts.id,
      number: receipts.number,
      receivedAt: receipts.receivedAt,
      /** The seller the prixod was stamped with — the deal card asks the refile
          door with it (`mayRefileReceipt`); never handed to the picker. */
      stampedSellerId: receipts.salesManagerId,
    })
    .from(receipts)
    .where(
      and(
        eq(receipts.clientId, clientId),
        isNull(receipts.dealId),
        isNull(receipts.voidedAt),
        eq(receipts.status, 'confirmed'),
      ),
    )
    .orderBy(desc(receipts.receivedAt))
    .limit(50);
  if (rows.length === 0) return [];

  const byReceipt = await receiptContents(rows.map((row) => row.id));

  return rows.map((row) => {
    const own = byReceipt.get(row.id);
    return {
      ...row,
      goods: own?.goods ?? '',
      volumeM3: own ? Number(own.volumeM3) : 0,
      weightKg: own ? Number(own.weightKg) : 0,
    };
  });
}

/**
 * Hangs the cargo line on a list of deals — the one door both pickers' lists
 * go through, so the two cannot drift apart again (the drift IS what he
 * reported: the mirror picker has carried its cargo since #583 and these two
 * never learned).
 *
 * Deliberately NOT folded into each query: the figures come from three
 * grouped queries over other tables, and a join would multiply the deal rows
 * by their lots before the aggregate ever ran.
 */
export async function withCargo<
  T extends {
    id: string;
    quotedVolumeM3: string | null;
    quotedWeightKg: string | null;
  },
>(rows: T[]): Promise<(T & { cargo: string })[]> {
  const cargo = await dealCargoFor(rows.map((row) => row.id));
  return rows.map((row) => ({
    ...row,
    cargo: dealCargoLabel({
      ...(cargo.get(row.id) ?? {
        receiptCount: 0,
        volumeM3: 0,
        weightKg: 0,
        goods: null,
        goodsExtra: 0,
      }),
      quotedVolumeM3: row.quotedVolumeM3 === null ? null : Number(row.quotedVolumeM3),
      quotedWeightKg: row.quotedWeightKg === null ? null : Number(row.quotedWeightKg),
    }),
  }));
}

/** Open deals of a client, for the receiving screen's picker. */
export async function openDealsForClient(clientId: string) {
  const openStages = await db
    .select({ id: dealStages.id })
    .from(dealStages)
    .where(eq(dealStages.kind, 'open'));
  if (openStages.length === 0) return [];
  const rows = await db
    .select({
      id: deals.id,
      code: deals.code,
      title: deals.title,
      quotedAmount: deals.quotedAmount,
      quotedCurrency: deals.quotedCurrency,
      quotedVolumeM3: deals.quotedVolumeM3,
      quotedWeightKg: deals.quotedWeightKg,
    })
    .from(deals)
    .where(
      and(
        eq(deals.clientId, clientId),
        inArray(deals.stageId, openStages.map((s) => s.id)),
      ),
    )
    .orderBy(desc(deals.createdAt))
    .limit(20);
  return withCargo(rows);
}

/**
 * The deals the LEDGER may attach money to (round 100 item 3).
 *
 * Wider than the receiving picker on purpose: the cargo triggers walk a deal
 * into its won column the moment the last box is handed over, so a charge
 * posted the day after delivery — the commonest correction there is — would
 * find an open-only list empty and silently land with no deal, which the
 * deferral gate and dealProfit can never see. Open deals, anything decided
 * in the last 60 days, and anything with a LIVE deferral (whatever its age —
 * that deferral exists to cover exactly this charge).
 */
export async function ledgerDealsForClient(clientId: string) {
  const cutoff = new Date(Date.now() - 60 * 24 * 3600 * 1000);
  const rows = await db
    .select({
      id: deals.id,
      code: deals.code,
      title: deals.title,
      quotedAmount: deals.quotedAmount,
      quotedCurrency: deals.quotedCurrency,
      quotedVolumeM3: deals.quotedVolumeM3,
      quotedWeightKg: deals.quotedWeightKg,
    })
    .from(deals)
    .innerJoin(dealStages, eq(deals.stageId, dealStages.id))
    .where(
      and(
        eq(deals.clientId, clientId),
        or(
          eq(dealStages.kind, 'open'),
          gte(deals.closedAt, cutoff),
          and(isNotNull(deals.deferredAt), isNull(deals.deferralEndedAt)),
        ),
      ),
    )
    .orderBy(desc(deals.createdAt))
    .limit(40);
  return withCargo(rows);
}

/**
 * The open book, in two honest numbers (round 107, the admin home): how many
 * jobs are open, and what the USD-quoted ones add up to. The sum FILTERS on
 * currency — a CNY quote added at face value to dollars is #701's «money
 * from raw columns is confidently wrong» — and the non-USD leftovers are
 * counted so the card can say «+N boshqa valyutada» instead of lying by
 * omission. A quote on an open deal is a pipeline figure, not cash; the
 * label's job, stated here so it stays that way.
 */
export async function openDealsSummary() {
  const [row] = await db
    .select({
      n: sql<number>`count(*)`,
      // Net of the recorded damage discount, the figure the card prints (A21).
      usd: sql<string>`coalesce(sum(${deals.quotedAmount} - ${deals.discountAmount}) FILTER (WHERE ${deals.quotedCurrency} = 'USD'), 0)`,
      otherCurrency: sql<number>`count(*) FILTER (WHERE ${deals.quotedAmount} IS NOT NULL AND ${deals.quotedCurrency} <> 'USD')`,
    })
    .from(deals)
    .innerJoin(dealStages, eq(deals.stageId, dealStages.id))
    .where(eq(dealStages.kind, 'open'));
  return {
    count: Number(row?.n ?? 0),
    usdSum: Math.round(Number(row?.usd ?? 0) * 100) / 100,
    otherCurrency: Number(row?.otherCurrency ?? 0),
  };
}

/**
 * Deals that need somebody's attention right now, for the client card and the
 * sales manager's day: quoted but the cargo is over the threshold, or landed
 * with no price at all.
 */
export async function dealsNeedingAttention(ownerId?: string, q?: string): Promise<
  { id: string; code: string; clientCode: string; clientName: string; reason: string; pct: number | null }[]
> {
  // The filter reaches here too — narrowing the board narrows this as well.
  // The realities come GROUPED: this used to be two queries per open deal on
  // every render of the board, which is the linear cost that turned into the
  // owner's «qotyabti» as his deal count grew. The quote columns ride on the
  // list row for the same reason — refetching each deal to read its quoted
  // weight was a third query per row.
  const rows = await listDeals({ ownerId, q, openOnly: true, limit: 200 });
  const [threshold, realities] = await Promise.all([
    deviationThreshold(),
    dealRealitiesFor(rows.map((row) => row.id)),
  ]);
  const out = [];
  for (const row of rows) {
    const reality = realities.get(row.id);
    if (!reality || reality.receiptCount === 0) continue;
    if (row.quotedAmount === null) {
      out.push({
        id: row.id,
        code: row.code,
        clientCode: row.clientCode,
        clientName: row.clientName,
        reason: 'unpriced',
        pct: null,
      });
      continue;
    }
    const deviation = compareQuote(
      {
        volumeM3: row.quotedVolumeM3 === null ? null : Number(row.quotedVolumeM3),
        weightKg: row.quotedWeightKg === null ? null : Number(row.quotedWeightKg),
        amount: Number(row.quotedAmount),
      },
      { volumeM3: reality.volumeM3, weightKg: reality.weightKg },
      threshold,
    );
    if (worthAlerting(deviation)) {
      out.push({
        id: row.id,
        code: row.code,
        clientCode: row.clientCode,
        clientName: row.clientName,
        reason: 'deviation',
        pct: deviation.worstPct,
      });
    }
  }
  return out;
}

export { compareQuote, allArrived } from './deviation';
export type { Deviation, Quote, Reality } from './deviation';

/**
 * What has already been put on the client's account for this job, in USD.
 *
 * Shown on the card so nobody charges the same job twice — the commonest way
 * a client ends up disputing an invoice is being billed for one shipment two
 * different afternoons by two different people.
 */
export async function dealCharged(dealId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${clientTransactions.amountUsd}), 0)` })
    .from(clientTransactions)
    .where(
      and(
        eq(clientTransactions.dealId, dealId),
        eq(clientTransactions.type, 'charge'),
        isNull(clientTransactions.voidedAt),
      ),
    );
  return Math.round(Number(row?.total ?? 0) * 100) / 100;
}

/**
 * Damage is a DISCOUNT on the deal (DEALS.md answer 3): the deal amount goes
 * down, with a reason and an author, and profit follows — never a separate
 * compensation expense that would let the deal's profit keep lying.
 *
 * The record is the WHY; the ledger keeps its own truth. A charge already
 * posted at the old figure is adjusted through finance (void + re-post, both
 * audited) — this function never touches money that already moved.
 */
export async function setDealDiscount(
  dealId: string,
  input: { amount: number; reason?: string },
  ctx: AuditContext,
): Promise<void> {
  const before = await db.query.deals.findFirst({ where: eq(deals.id, dealId) });
  if (!before) throw new DealError('not_found');
  if (input.amount < 0) throw new DealError('validation');
  // Amount 0 = "the discount was a mistake, remove it" — allowed, audited.
  const clearing = input.amount <= 0.009;
  if (!clearing && !input.reason?.trim()) throw new DealError('discount_reason_required');

  await db.transaction(async (tx) => {
    await tx
      .update(deals)
      .set({
        discountAmount: clearing ? '0' : input.amount.toFixed(2),
        discountReason: clearing ? null : input.reason!.trim(),
        discountBy: clearing ? null : ctx.actorId,
        discountAt: clearing ? null : new Date(),
      })
      .where(eq(deals.id, dealId));
    await writeAudit(tx, ctx, {
      entityType: 'deal',
      entityId: dealId,
      action: 'update',
      before: { discount: before.discountAmount, discountReason: before.discountReason },
      after: {
        discount: clearing ? '0' : input.amount.toFixed(2),
        discountReason: clearing ? null : input.reason!.trim(),
      },
    });
  });
}

export interface DealProfit {
  /**
   * The job's REVENUE, net: its charges minus the compensations for its lost
   * cargo (0105) — a price taken back, so «bitim foydasi to'g'ri qolsin».
   */
  revenueUsd: number;
  /** The compensations inside that net (positive) — the card's middle line. */
  compensationUsd: number;
  /** Landed cost of the deal's boxes: the per-box allocation shares summed. */
  costUsd: number;
  profitUsd: number;
  marginPct: number | null;
  /**
   * Money the client paid through BATCH pricing on trucks that carried this
   * deal's boxes — posted without a deal, so it is not in revenueUsd. Since
   * R3a a truck price carries the deal by itself when the client's cargo
   * aboard is this deal's alone, and since Q8 «c» the person chooses the deal
   * when two or more of his deals ride; what stays here is a truck shared
   * with deal-less goods, a chosen «bitimsiz», and prices from before either
   * (a price chosen for ANOTHER deal is `otherDealPrices`). Shown, not
   * guessed at: pro-rating somebody's batch invoice across deals would put
   * invented numbers in front of an accountant.
   */
  unlinkedBatchUsd: number;
  /**
   * The client's prices on this deal's trucks that went to ANOTHER of his
   * deals, on a truck where this deal has no price of its own (his Q8 «c»:
   * the person setting a two-deal truck's price chooses the deal). The price
   * left this card's revenue and its «bog'lanmagan» line both, so without
   * this the card read cost with no revenue and no sentence (review). Named,
   * never folded into the profit — whose cargo the price was for is the
   * person's statement, not the card's guess.
   */
  otherDealPrices: {
    batchId: string;
    batchCode: string;
    /** The truck's plate, printed beside its code (`truckName`, 2026-12-10). */
    batchPlate: string | null;
    dealId: string;
    dealCode: string;
    usd: number;
  }[];
  /**
   * HELD yo'lkira bills (his rule 6) on the trucks this deal's cartons rode:
   * converted and on no box, so `costUsd` — summed from allocations — holds
   * none of them and the profit reads higher by this deal's share. Named per
   * truck, the WHOLE bill (an upper bound on the share), and never folded
   * into the arithmetic: the money genuinely sits on no carton until the lot
   * is fixed or the bill re-based (docs/YOLKIRA-TAQSIMOT.md §6.3).
   */
  heldFreight: {
    batchId: string;
    code: string;
    plate: string | null;
    originWarehouseId: string;
    destWarehouseId: string;
    count: number;
    usd: number;
  }[];
}

/**
 * Profit per deal, never per line (DEALS.md answer 7).
 *
 * Revenue is what was CHARGED, not the quote minus the discount — the
 * discount explains why a charge is lower than the quote, and subtracting it
 * again would count it twice. Costs come through cost_allocations, so a
 * shared truck's cost lands on this deal exactly as fairly as profitByClient
 * splits it. Voided rows are out on both sides.
 */
export async function dealProfit(dealId: string): Promise<DealProfit> {
  const deal = await db.query.deals.findFirst({ where: eq(deals.id, dealId) });
  if (!deal) throw new DealError('not_found');

  // `dealCharged` stays GROSS — it is the «already charged on this job»
  // figure that stops a second bill; the profit reads the net (0105).
  const [revenueRow] = await db
    .select({
      net: sql<string>`coalesce(sum(${revenueUsdSql()}), 0)`,
      comp: sql<string>`coalesce(sum(${clientTransactions.amountUsd}) FILTER (WHERE ${clientTransactions.type} = 'compensation'), 0)`,
    })
    .from(clientTransactions)
    .where(
      and(
        eq(clientTransactions.dealId, dealId),
        inArray(clientTransactions.type, [...REVENUE_TYPES]),
        isNull(clientTransactions.voidedAt),
      ),
    );
  const revenueUsd = Math.round(Number(revenueRow?.net ?? 0) * 100) / 100;
  const compensationUsd = Math.round(Number(revenueRow?.comp ?? 0) * 100) / 100;

  const [costRow] = await db
    .select({ total: sql<string>`coalesce(sum(${costAllocations.amountUsd}), 0)` })
    .from(costAllocations)
    .innerJoin(costEntries, eq(costAllocations.costEntryId, costEntries.id))
    .innerJoin(boxes, eq(costAllocations.boxId, boxes.id))
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .where(
      and(
        eq(receipts.dealId, dealId),
        isNull(receipts.voidedAt),
        // Belt and braces (#360): a void that crashed between the update and
        // the allocation delete must not resurrect as cost.
        isNull(costEntries.voidedAt),
      ),
    );
  const costUsd = Math.round(Number(costRow?.total ?? 0) * 100) / 100;

  // The trucks this deal's cartons RODE for money — the riders (`riderRowsSql`:
  // the live pointer before departure, the rides after it, never a void box
  // or a truck a carton was found back from). The same base the price door's
  // question is drawn from (`dealCandidateRows`), so a truck the «Narx» tab
  // asked this deal about is a truck this card answers about (review: a
  // carton landed with no load scan rode the truck the price named, and the
  // departed-only list left the card silent).
  const rideRows = (await db.execute(sql`
    SELECT DISTINCT rr.batch_id FROM (${riderRowsSql({
      boxes: sql`SELECT rb.id FROM boxes rb
                   JOIN receipt_lots dl ON dl.id = rb.lot_id
                   JOIN receipts dr ON dr.id = dl.receipt_id
                  WHERE dr.deal_id = ${dealId}::uuid AND dr.voided_at IS NULL`,
    })}) rr`)) as unknown as { batch_id: string }[];
  const batchIds = [...rideRows].map((row) => row.batch_id).filter((id): id is string => Boolean(id));

  // Every truck these cartons RODE for money (the bill's own base rule, not
  // the list above — that one misses a ride with no load scan and keeps a
  // truck a carton was found back from): each could have put a share of a
  // held bill here, so each is named where the cost line cannot see it.
  const heldFreight = await heldFreightRiddenBy(sql`
    SELECT hb.id FROM boxes hb
      JOIN receipt_lots hl ON hl.id = hb.lot_id
      JOIN receipts hr ON hr.id = hl.receipt_id
     WHERE hr.deal_id = ${dealId} AND hr.voided_at IS NULL AND hb.status <> 'void'`);

  let unlinkedBatchUsd = 0;
  if (batchIds.length > 0) {
    const [row] = await db
      .select({ total: sql<string>`coalesce(sum(${clientTransactions.amountUsd}), 0)` })
      .from(clientTransactions)
      .where(
        and(
          eq(clientTransactions.clientId, deal.clientId),
          inArray(clientTransactions.batchId, batchIds),
          isNull(clientTransactions.dealId),
          eq(clientTransactions.type, 'charge'),
          isNull(clientTransactions.voidedAt),
        ),
      );
    unlinkedBatchUsd = Math.round(Number(row?.total ?? 0) * 100) / 100;
  }
  let otherDealPrices: DealProfit['otherDealPrices'] = [];
  if (batchIds.length > 0) {
    const list = sql.join(
      batchIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const rows = (await db.execute(sql`
      SELECT ct.batch_id, b.code AS batch_code, b.vehicle_plate AS batch_plate, ct.deal_id, d.code AS deal_code,
             sum(ct.amount_usd) AS usd
        FROM client_transactions ct
        JOIN batches b ON b.id = ct.batch_id
        JOIN deals d ON d.id = ct.deal_id
       WHERE ct.client_id = ${deal.clientId}::uuid AND ct.batch_id IN (${list})
         AND ct.deal_id IS NOT NULL AND ct.deal_id <> ${dealId}::uuid
         AND ct.type = 'charge' AND ct.voided_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM client_transactions own
            WHERE own.client_id = ct.client_id AND own.batch_id = ct.batch_id AND own.deal_id = ${dealId}::uuid
              AND own.type = 'charge' AND own.voided_at IS NULL
         )
       GROUP BY ct.batch_id, b.code, b.vehicle_plate, ct.deal_id, d.code
       ORDER BY b.code, d.code`)) as unknown as {
      batch_id: string;
      batch_code: string;
      batch_plate: string | null;
      deal_id: string;
      deal_code: string;
      usd: string | null;
    }[];
    otherDealPrices = [...rows].map((row) => ({
      batchId: row.batch_id,
      batchCode: row.batch_code,
      batchPlate: row.batch_plate,
      dealId: row.deal_id,
      dealCode: row.deal_code,
      usd: Math.round(Number(row.usd ?? 0) * 100) / 100,
    }));
  }

  const profitUsd = Math.round((revenueUsd - costUsd) * 100) / 100;
  return {
    revenueUsd,
    compensationUsd,
    costUsd,
    profitUsd,
    marginPct: marginPct(profitUsd, revenueUsd),
    unlinkedBatchUsd,
    otherDealPrices,
    heldFreight,
  };
}
