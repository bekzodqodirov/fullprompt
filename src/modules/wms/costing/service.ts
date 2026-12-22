import { cache } from 'react';
import { and, asc, desc, eq, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { db, type Db, type Tx } from '../../platform/db/client';
import {
  accountTransfers,
  batches,
  boxes,
  boxMovements,
  clients,
  partners,
  partnerTypes,
  costAllocations,
  costEntries,
  costTypes,
  crates,
  fxRates,
  moneyAccounts,
  partnerTransactions,
  pickups,
  receiptLots,
  receipts,
} from '../../platform/db/schema';
import { writeAudit, type AuditContext } from '../../platform/audit/service';
import { getSetting } from '../../platform/settings/service';
import { tashkentDayStart } from '../../platform/time/tashkent';
import { costCashDay, mergedFrom } from '../accounting/cash-rules';
import { latestTxDate } from '../finance/dates';
import { exceedsRowUsd, nativeAmount } from '../finance/money-bounds';
import { ALLOCATION_BASES, toUsd, type AllocationBasis } from './engine';
import { costPool, type PoolFreight } from './pool';
import { copyDigest, freightCopyFor, prepareFreightCopy, replaceFreightCopyInTx } from './freight-copy';
import { bandsSummary } from './freight-split';
import type { BoxMeasure, RecomputeVerdict } from './freight-types';
import {
  declaredFilter,
  riderCtesSql,
  riderFilter,
  riderLoad,
  riderRowsSql,
  riderWithoutShareSql,
  truckCarriesSql,
} from '../batches/riders';
import { bearsPriceSql, internalLegSql } from '../batches/internal';
import { lotRuShownSql, lotZhShownSql } from '../receipts/lot-name';
import type { CostSight } from './cost-sight';
import { CostError } from './errors';
import { customsCostTypeIds } from './customs-ids';
import { staffPartnerSql } from '../partners/staff';
import { truckName } from '../../platform/text/truck-name';

// Leaves, re-exported so no caller changes (docs/YOLKIRA-TAQSIMOT.md §9.7).
export { CostError } from './errors';
export { customsCostTypeIds } from './customs-ids';

// ---------------------------------------------------------------------------
// FX
// ---------------------------------------------------------------------------

export const fxRateSchema = z.object({
  currency: z.string().length(3).toUpperCase(),
  rateToUsd: z.number().positive().max(1_000_000),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function upsertFxRate(input: z.infer<typeof fxRateSchema>, ctx: AuditContext) {
  if (!ctx.actorId) throw new CostError('unauthenticated');
  const [row] = await db
    .insert(fxRates)
    .values({
      currency: input.currency,
      rateToUsd: String(input.rateToUsd),
      effectiveDate: input.effectiveDate,
      enteredBy: ctx.actorId,
    })
    .onConflictDoUpdate({
      target: [fxRates.currency, fxRates.effectiveDate],
      set: { rateToUsd: String(input.rateToUsd), enteredBy: ctx.actorId },
    })
    .returning();
  await writeAudit(db, ctx, {
    entityType: 'fx_rate',
    entityId: row!.id,
    action: 'update',
    after: { currency: input.currency, rateToUsd: input.rateToUsd, date: input.effectiveDate },
  });
  return row!;
}

/**
 * Rate in force on a date: the latest rate with effective_date ≤ costDate;
 * read ONCE per cost entry — its first conversion is frozen (R1);
 * falls back to the earliest known rate (better than nothing for entries
 * dated before the first rate). USD is always 1. Null = currency has no
 * rates at all — the entry stays unconverted and reports flag it.
 */
export async function rateFor(currency: string, costDate: string): Promise<number | null> {
  if (currency === 'USD') return 1;
  const [hit] = await db
    .select()
    .from(fxRates)
    .where(and(eq(fxRates.currency, currency), lte(fxRates.effectiveDate, costDate)))
    .orderBy(desc(fxRates.effectiveDate))
    .limit(1);
  if (hit) return Number(hit.rateToUsd);
  const [earliest] = await db
    .select()
    .from(fxRates)
    .where(eq(fxRates.currency, currency))
    .orderBy(asc(fxRates.effectiveDate))
    .limit(1);
  return earliest ? Number(earliest.rateToUsd) : null;
}

// ---------------------------------------------------------------------------
// Cost entry capture
// ---------------------------------------------------------------------------

export const costEntrySchema = z.object({
  // 'crate' joined in round 31: the yashik fee could only ever be typed at
  // crate creation — a wrong amount had no void and no second entry.
  // 'pickup' joined with the factory truck (0100, owner's B5a): the truck we
  // hire to collect from the factories, split over the cargo it brought.
  scope: z.enum(['receipt', 'batch', 'crate', 'pickup']),
  receiptId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
  crateId: z.string().uuid().optional(),
  pickupId: z.string().uuid().optional(),
  costTypeId: z.string().uuid(),
  // The column's bound in every currency (U44); the dollar ceiling is the
  // service's, where the rate is known.
  amount: nativeAmount(),
  currency: z.string().length(3).toUpperCase(),
  costDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  allocationBasis: z.enum(ALLOCATION_BASES),
  clientId: z.string().uuid().optional(),
  /**
   * Somebody else settled this — the customs firm's own account, the
   * transport company's (round 39). The cost still belongs to the cargo, so
   * tannarx is untouched; what changes is that no cash box of ours opened,
   * and the amount lands on that partner's ledger as a debt instead.
   */
  partnerId: z.string().uuid().optional().or(z.literal('')),
  /**
   * The kassa the money LEFT from (0101, owner 3b). Exclusive with the payer.
   * `accountAmount` is what left it in the KASSA's currency — required when
   * the kassa speaks another currency than the cost (customs typed in USD,
   * paid out of the firm's som account), the amount itself otherwise.
   */
  accountId: z.string().uuid().optional().or(z.literal('')),
  // numeric(14,2) like every amount — 1e12 was one unit past the column (U44).
  accountAmount: nativeAmount().optional(),
  note: z.string().trim().max(2000).optional().or(z.literal('')),
});

/**
 * A kassa a cost may name: it exists and is open. Read on the POOL before any
 * transaction (#714). The currency is returned so the caller can decide the
 * kassa-side amount.
 */
export async function assertTill(accountId: string): Promise<{ currency: string }> {
  const [till] = await db
    .select({ currency: moneyAccounts.currency, active: moneyAccounts.active })
    .from(moneyAccounts)
    .where(eq(moneyAccounts.id, accountId))
    .limit(1);
  if (!till || !till.active) throw new CostError('account_not_found');
  return { currency: till.currency };
}

/**
 * What left the kassa, in the kassa's own currency. The same currency: the
 * cost's amount (a typed figure that differs is a typo — refused, not
 * silently preferred). Another currency: the person must say it, because
 * only the bank statement knows the rate the bank used.
 */
export function tillAmountFor(
  cost: { amount: number; currency: string },
  tillCurrency: string,
  typed: number | undefined,
): number {
  if (tillCurrency === cost.currency) {
    if (typed !== undefined && Math.abs(typed - cost.amount) > 0.004) {
      throw new CostError('account_amount_mismatch');
    }
    return cost.amount;
  }
  if (typed === undefined || !Number.isFinite(typed) || typed <= 0) {
    throw new CostError('account_amount_required');
  }
  return typed;
}

/**
 * The kassa side of a cost, in DOLLARS, for a kassa of ANOTHER currency than
 * the cost (0103, the owner's Q13/Q18). A USD kassa: the native amount at rate
 * 1. Otherwise the kassa currency's rate of the cost's day — read on the pool
 * by the caller, never inside a transaction (#714) — or null while that
 * currency has no rate at all (the nightly sweep fills it once). The SAME
 * currency is written in SQL from the row itself (`setCostAccount`), because
 * then the payment and the tannarx are one figure.
 */
export function tillUsd(
  tillCurrency: string,
  accountAmount: number,
  tillRate: number | null,
): { usd: number; rate: number } | null {
  if (tillCurrency === 'USD') return { usd: toUsd(accountAmount, 1), rate: 1 };
  if (tillRate === null || !(tillRate > 0)) return null;
  return { usd: toUsd(accountAmount, tillRate), rate: tillRate };
}

/**
 * What only an internal caller may say about a new entry (docs/SARFLAR.md
 * §8.5). `stampTruck` is the per-prixod grid's truck: the stamp is that
 * cell's scope AND its attribution (audit U18), and it is a capability, not
 * a field — `costEntrySchema` is non-strict, so a key posted to the action is
 * stripped before it gets here, and a receipt cost typed anywhere else can
 * never land on a truck.
 */
export interface AddCostOptions {
  stampTruck?: string;
  /**
   * The twins the person saw and saved anyway («Baribir saqlash», §8.2) —
   * written into the create audit so the map's count stops asking about a
   * pair somebody already answered.
   */
  twinAck?: string[];
  /**
   * The digest of the freight copy the person's preview drew (M6). The action compares it with its own read; THIS
   * read is the one frozen, so it is compared again here — a tariff list saved or deleted between the two reads
   * would otherwise freeze a copy nobody saw (judge MPC-9, docs/TARIF-ROYXAT.md).
   */
  freightSeen?: string;
}

export async function addCostEntry(
  input: z.infer<typeof costEntrySchema>,
  ctx: AuditContext,
  opts: AddCostOptions = {},
) {
  const actorId = ctx.actorId;
  if (!actorId) throw new CostError('unauthenticated');
  if (input.scope === 'receipt' && !input.receiptId) throw new CostError('validation');
  if (input.scope === 'batch' && !input.batchId) throw new CostError('validation');
  if (input.scope === 'crate' && !input.crateId) throw new CostError('validation');
  if (input.scope === 'pickup' && !input.pickupId) throw new CostError('validation');
  if (input.allocationBasis === 'direct_to_client' && !input.clientId) {
    throw new CostError('client_required');
  }
  // #995's rule (U21): a cost dated next month entered the tannarx, the P&L
  // month and — kassa-paid — the drawer today. Tomorrow stays open for a
  // Chinese warehouse already past midnight.
  if (input.costDate > latestTxDate()) throw new CostError('future_date');
  // The dollar ceiling where a rate is known (U44). Unconverted, the
  // conversion itself refuses it later (`recomputeEntry`).
  const entryRate = await rateFor(input.currency, input.costDate);
  if (entryRate !== null && exceedsRowUsd(input.amount * entryRate)) {
    throw new CostError('amount_too_large');
  }
  // Naming a payer means recording a DEBT, and a debt with no dollar figure
  // cannot be recorded: `chargeForCost` returns silently when the conversion
  // is missing, so the cost row would go on showing the firm's name while
  // that firm's account never heard of it. `addPartnerTx` and `addExpense`
  // already refuse the same way — this path did not.
  if (input.partnerId && entryRate === null) {
    throw new CostError('fx_missing');
  }
  // Who paid is ONE of: a counterparty (a debt) or a kassa (cash out) — or
  // nobody has said yet, which is the accountant's queue (the DB's
  // cost_entries_payer_check says the same).
  if (input.partnerId && input.accountId) throw new CostError('payer_conflict');
  // Converted AT INSERT (0103): the rate is already in hand, and a kassa-paid
  // cost's payment dollars are written in the same statement as its tannarx,
  // so the two can never be read apart. `recomputeEntry` then finds the row
  // frozen and only splits it.
  const amountUsd = entryRate === null ? null : toUsd(input.amount, entryRate);
  let accountAmount: number | null = null;
  let kassaUsd: { usd: number; rate: number } | null = null;
  if (input.accountId) {
    const till = await assertTill(input.accountId);
    accountAmount = tillAmountFor(input, till.currency, input.accountAmount);
    // The payment's dollars (Q18: what left the kassa keeps its day's figure).
    // Same currency = the tannarx itself; another = the kassa currency's rate.
    kassaUsd =
      till.currency === input.currency
        ? amountUsd === null
          ? null
          : { usd: amountUsd, rate: entryRate! }
        : tillUsd(till.currency, accountAmount, await rateFor(till.currency, input.costDate));
  }

  // One target per entry, the one its SCOPE names (SARFLAR §8.5): the form
  // posts the ids it has and the DB CHECK only demands the scope's own, so a
  // hand-built `scope:'receipt'` post carrying any truck's id was a warehouse
  // operator writing a «grid-stamped» cell onto a truck. Only the grid passes
  // `stampTruck`. And the client is a DIRECT bill's alone: on any other basis
  // a posted client was stored and drawn as a «→ code» chip naming somebody
  // the split never singled out (a service rule, not a CHECK — `createCrate`
  // legitimately stores the crate's client on its weight-basis fee).
  const target = {
    receiptId: input.scope === 'receipt' ? (input.receiptId ?? null) : null,
    batchId:
      input.scope === 'batch' ? (input.batchId ?? null) : input.scope === 'receipt' ? (opts.stampTruck ?? null) : null,
    crateId: input.scope === 'crate' ? (input.crateId ?? null) : null,
    pickupId: input.scope === 'pickup' ? (input.pickupId ?? null) : null,
    clientId: input.allocationBasis === 'direct_to_client' ? (input.clientId ?? null) : null,
  };

  // The freight basis (0132): the truck's column as of the bill's date, read
  // on the POOL like everything above and frozen in the same transaction as
  // the bill — the two commit together or not at all. Tariff CONFIGURATION
  // refuses here; lot data never does.
  const freightDraft = await prepareFreightCopy(input);
  if (freightDraft && opts.freightSeen && copyDigest(freightDraft) !== opts.freightSeen) {
    throw new CostError('freight_changed', { column: freightDraft.zone, from: freightDraft.tariffFrom });
  }

  // Everything above reads on the POOL (#714); the transaction below is the
  // short one the cancelled-truck race needs. Order: the prixod, then the
  // truck — every other prixod-locking door (the annul) takes them that way,
  // and the opposite order is a deadlock pair.
  const entry = await db.transaction(async (tx) => {
    if (target.receiptId) {
      const rows = (await tx.execute(
        sql`SELECT status FROM receipts WHERE id = ${target.receiptId}::uuid FOR KEY SHARE`,
      )) as unknown as { status: string }[];
      const receipt = [...rows][0];
      if (!receipt) throw new CostError('not_found');
      if (receipt.status === 'voided') throw new CostError('receipt_voided');
    }
    if (target.batchId) {
      // FOR SHARE, read AFTER any wait: `cancelBatch` takes this row FOR NO
      // KEY UPDATE before it counts the truck's costs, so either this bill
      // commits first and the cancel finds it (`batch_has_costs`), or the
      // cancel commits first and this locking read sees `cancelled`. The two
      // can no longer both succeed (the judge's race, measured).
      const rows = (await tx.execute(
        sql`SELECT status FROM batches WHERE id = ${target.batchId}::uuid FOR SHARE`,
      )) as unknown as { status: string }[];
      const batch = [...rows][0];
      if (!batch) throw new CostError('not_found');
      if (batch.status === 'cancelled') throw new CostError('cancelled');
    }
    const [row] = await tx
      .insert(costEntries)
      .values({
        scope: input.scope,
        receiptId: target.receiptId,
        batchId: target.batchId,
        crateId: target.crateId,
        pickupId: target.pickupId,
        costTypeId: input.costTypeId,
        amount: String(input.amount),
        currency: input.currency,
        costDate: input.costDate,
        allocationBasis: input.allocationBasis,
        clientId: target.clientId,
        partnerId: input.partnerId || null,
        accountId: input.accountId || null,
        accountAmount: accountAmount === null ? null : String(accountAmount),
        accountAmountUsd: kassaUsd === null ? null : String(kassaUsd.usd),
        accountRateUsed: kassaUsd === null ? null : String(kassaUsd.rate),
        amountUsd: amountUsd === null ? null : String(amountUsd),
        fxRateUsed: amountUsd === null ? null : String(entryRate),
        note: input.note || null,
        enteredBy: actorId,
      })
      .returning();
    if (freightDraft) await replaceFreightCopyInTx(tx, row!.id, freightDraft);
    // On the transaction's own handle, so the audit row commits with the
    // cost or not at all. The basis is recorded (it never was) and, for a
    // freight bill, the column and the tariff day it was frozen at.
    await writeAudit(tx, ctx, {
      entityType: 'cost_entry',
      entityId: row!.id,
      action: 'create',
      after: {
        scope: input.scope,
        amount: input.amount,
        currency: input.currency,
        allocationBasis: input.allocationBasis,
        ...(freightDraft
          ? { tariffZone: freightDraft.zone, tariffFrom: freightDraft.tariffFrom, tariffBands: bandsSummary(freightDraft.bands) }
          : {}),
        // A direct bill's client is a money fact (receipts/edit.ts's rule):
        // the re-basis door clears it, so its first record is here.
        ...(input.allocationBasis === 'direct_to_client' && input.clientId ? { clientId: input.clientId } : {}),
        ...(input.accountId ? { accountId: input.accountId, accountAmount } : {}),
        ...(opts.twinAck && opts.twinAck.length > 0 ? { twinAck: opts.twinAck } : {}),
      },
    });
    return row!;
  });
  // After the commit, each in its own transaction, exactly as before.
  const verdict = await recomputeEntry(entry.id);
  // The debt side. Written AFTER the allocation so a partner never carries a
  // charge for a cost that failed to land; dynamic import because costing is
  // the older module and partners reaches back into it for the FX rate.
  if (input.partnerId) {
    const { chargeForCost } = await import('../partners/link');
    await chargeForCost(entry.id, ctx);
  }
  // The row as before, with the recompute's verdict ATTACHED (DS4): every
  // caller reads only row fields, and a `{ entry, verdict }` wrapper would
  // have turned ~25 test files' `entry.id` into undefined. A HELD freight
  // bill comes back here so the form can say «saqlandi, bo'linmadi».
  return Object.assign(entry, { verdict });
}

/**
 * A cost nobody has said the kassa of (0101): live, no counterparty, no
 * kassa — and entered on or after `cost_kassa_since`. ONE predicate for the
 * queue screen, the accountant's home counter, the Balans line and the cash
 * flow's queue figure (#513, U23). The bound is the deploy day the migration
 * wrote: every older cost has no kassa BY CONSTRUCTION and is inside some
 * till's counted opening, so placing it would debit the drawer a second time
 * (the design judge's blocker).
 *
 * A cost MERGED into a kassa-less expense (M4a) is judged by the EXPENSE's
 * entry day on the same bound (audit U02, reversing #1019's blanket clause):
 * one typed before kassas were asked for is history inside a counted opening,
 * like any older cost; one typed since is simply money no kassa has been
 * named for — the merge removed the double and said nothing about the
 * drawer. Dropping every merged cost let one press take spent money out of
 * the Balans net with no drawer moving. `${costEntries}` the table, so the
 * subquery binds to the outer row in a single-table select too (#128).
 */
export function unplacedCostSql(since: string): SQL {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(since) ? tashkentDayStart(since).toISOString() : null;
  return and(
    isNull(costEntries.voidedAt),
    isNull(costEntries.partnerId),
    isNull(costEntries.accountId),
    start ? sql`${costEntries.createdAt} >= ${start}::timestamptz` : undefined,
    start
      ? sql`(${costEntries}.merged_expense_id IS NULL
             OR EXISTS (SELECT 1 FROM expenses me
                         WHERE me.id = ${costEntries}.merged_expense_id
                           AND me.created_at >= ${start}::timestamptz))`
      : undefined,
  )!;
}

/**
 * Of the queue, a cost whose money is certainly INSIDE a kassa's count
 * already (audit U02 × U09, the #528 pair rule): at least one active kassa
 * exists — the only kind a cost can be placed into (`assertTill`) — and every
 * one of them was counted AFTER the day the drawer paid (`costCashDay`). R4
 * (#1012) keeps such a row out of whichever kassa it is placed into, so the
 * count already holds the money; taking it off the Balans as well counted it
 * twice while it waited and made the net jump on the placing press. A kassa
 * with no count takes every row, so while one exists the cost may land in
 * it and stays money gone. Any currency: a queued cost's kassa is unknown,
 * and a kassa in another currency takes it too (`account_amount`).
 *
 * Needs `mergedFrom` LEFT JOINed (the day is `costCashDay`).
 */
export function insideEveryCountSql(): SQL {
  return sql`(EXISTS (SELECT 1 FROM money_accounts ma WHERE ma.active)
              AND NOT EXISTS (SELECT 1 FROM money_accounts ma
                               WHERE ma.active
                                 AND coalesce(ma.opening_date, '-infinity'::date) <= ${costCashDay}))`;
}

/**
 * An OLD cost (before `cost_kassa_since`, so never on the queue) whose money
 * is certainly inside EVERY kassa's count (U03, the Balans line): at least
 * one kassa exists, and every kassa — active or retired, since a retired
 * drawer may have paid it — was counted after the day the drawer paid
 * (`costCashDay`). A kassa's count day is its `opening_date`, else the
 * Tashkent day it was created: its opening balance was typed then.
 *
 * NOT the queue's `insideEveryCountSql`: that one asks whether a NEW kassa
 * could still take a queued cost, and flips when a kassa is opened or
 * retired. An old cost can never be placed (`before_kassa_since`), and a
 * kassa that did not exist on its day can neither have paid it nor be stale
 * about it. A kassa created later with a BACKDATED `opening_date` before the
 * day is caught as «before», which «existed on the day» would miss.
 * Measured: opening or retiring a kassa moves this by 0 (design-u03 S5);
 * only a count typed before the cost moves it — information.
 *
 * Needs `mergedFrom` LEFT JOINed (the day is `costCashDay`).
 */
export function oldInsideEveryCountSql(): SQL {
  return sql`(EXISTS (SELECT 1 FROM money_accounts oa)
              AND NOT EXISTS (SELECT 1 FROM money_accounts oa
                               WHERE coalesce(oa.opening_date, (oa.created_at AT TIME ZONE 'Asia/Tashkent')::date)
                                     <= ${costCashDay}))`;
}

/** The queue's start day, as the setting holds it ('' = no bound). */
export async function unplacedCostSince(): Promise<string> {
  const value = String((await getSetting('cost_kassa_since')) ?? '');
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

/**
 * How many costs wait for a kassa, and their dollars — the counter and the
 * Balans — and, of them, the part every kassa's count already holds
 * (`insideEveryCountSql`): still on the queue to be placed, but not money
 * the Balans may take off a second time.
 */
export async function unplacedCostTotals() {
  const since = await unplacedCostSince();
  const [row] = await db
    .select({
      n: sql<number>`count(*)::int`,
      usd: sql<string>`coalesce(sum(coalesce(${costEntries.amountUsd}, 0)), 0)`,
      inN: sql<number>`(count(*) FILTER (WHERE ${insideEveryCountSql()}))::int`,
      inUsd: sql<string>`coalesce(sum(coalesce(${costEntries.amountUsd}, 0)) FILTER (WHERE ${insideEveryCountSql()}), 0)`,
    })
    .from(costEntries)
    .leftJoin(mergedFrom, eq(mergedFrom.id, costEntries.mergedExpenseId))
    .where(unplacedCostSql(since));
  const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;
  return {
    count: Number(row?.n ?? 0),
    usd: cents(row?.usd),
    insideCounts: { count: Number(row?.inN ?? 0), usd: cents(row?.inUsd) },
  };
}

/**
 * Say, afterwards, which kassa a cost's money left from — or that it left
 * none (`accountId` null clears it), or that it left ANOTHER one. The
 * service's correction path (0101); the queue's own press is
 * `placeCostAccount`, a claim under the queue's predicate.
 *
 * A CLAIM, like `placePayment`: the UPDATE demands the cost is live and has
 * no counterparty, so a stale screen cannot put a partner-settled cost into
 * a kassa as well (that would be the double debit #528 was about).
 *
 * A MERGED cost's kassa is the merge's (Q8): moving or clearing it would
 * leave the retired expense's money with no drawer, so it is refused until
 * the merge is undone (`merged_cost`). Placing a kassa onto a merged cost
 * that has none — a merge into a kassa-less expense typed since (U02) — is
 * still the queue's own answer, so that one shape passes. And a kassa is
 * never put onto a cost typed before kassas were asked for: it is inside
 * some till's counted opening already (`before_kassa_since`, #1018).
 */
export async function setCostAccount(
  costId: string,
  accountId: string | null,
  typedAmount: number | undefined,
  ctx: AuditContext,
) {
  if (!ctx.actorId) throw new CostError('unauthenticated');
  const entry = await db.query.costEntries.findFirst({ where: eq(costEntries.id, costId) });
  if (!entry) throw new CostError('not_found');
  if (entry.voidedAt) throw new CostError('already_voided');
  if (entry.partnerId) throw new CostError('payer_conflict');
  const merged = entry.mergedExpenseId !== null;
  if (merged && (entry.accountId !== null || !accountId)) throw new CostError('merged_cost');
  if (accountId) {
    // Pooled, and no transaction here (#714).
    const since = await unplacedCostSince();
    if (since && entry.createdAt < tashkentDayStart(since)) throw new CostError('before_kassa_since');
  }
  let accountAmount: number | null = null;
  let sameCurrency = false;
  let kassaUsd: { usd: number; rate: number } | null = null;
  if (accountId) {
    const till = await assertTill(accountId);
    accountAmount = tillAmountFor(
      { amount: Number(entry.amount), currency: entry.currency },
      till.currency,
      typedAmount,
    );
    sameCurrency = till.currency === entry.currency;
    // Another currency: the kassa currency's rate of the cost's day, read
    // here on the pool (#714) — it does not depend on the row.
    if (!sameCurrency) kassaUsd = tillUsd(till.currency, accountAmount, await rateFor(till.currency, entry.costDate));
  }
  const [row] = await db
    .update(costEntries)
    .set({
      accountId,
      accountAmount: accountAmount === null ? null : String(accountAmount),
      // The payment's dollars (0103, Q18). Same currency: taken from the ROW
      // at UPDATE time, never from the pre-read — a corrected rate that
      // commits between the read and this statement must not leave the kassa
      // side a stale figure (a phantom «kurs farqi» for money that moved at
      // one rate). Both halves NULL together (the pair CHECK).
      accountAmountUsd: !accountId
        ? null
        : sameCurrency
          ? sql`CASE WHEN ${costEntries.fxRateUsed} IS NULL THEN NULL ELSE ${costEntries.amountUsd} END`
          : kassaUsd === null
            ? null
            : String(kassaUsd.usd),
      accountRateUsed: !accountId
        ? null
        : sameCurrency
          ? sql`CASE WHEN ${costEntries.amountUsd} IS NULL THEN NULL ELSE ${costEntries.fxRateUsed} END`
          : kassaUsd === null
            ? null
            : String(kassaUsd.rate),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(costEntries.id, costId),
        isNull(costEntries.voidedAt),
        isNull(costEntries.partnerId),
        // Re-judged at the write: a merge that landed after the read above
        // makes the kassa the merge's; a placement onto a merged kassa-less
        // cost demands it is still kassa-less.
        merged ? isNull(costEntries.accountId) : isNull(costEntries.mergedExpenseId),
      ),
    )
    .returning({ id: costEntries.id });
  if (!row) {
    const [now] = await db
      .select({ merged: costEntries.mergedExpenseId })
      .from(costEntries)
      .where(eq(costEntries.id, costId));
    throw new CostError(now?.merged ? 'merged_cost' : 'payer_conflict');
  }
  await writeAudit(db, ctx, {
    entityType: 'cost_entry',
    entityId: costId,
    action: 'update',
    before: { accountId: entry.accountId, accountAmount: entry.accountAmount },
    after: { accountId, accountAmount },
  });
}

/**
 * The queue's «Saqlash» (0101 + Q8): put a queued cost into the kassa its
 * money left from — ONCE, and only while the cost is still on the queue. The
 * claim is the queue's own predicate (`unplacedCostSql`, #513), so a second
 * press, a stale screen, a cost placed or merged in the meantime, or one typed
 * before kassas were asked for all find nothing (`already_placed`) instead of
 * moving money a second time. Moving a placed cost is not this door's job.
 */
export async function placeCostAccount(
  costId: string,
  accountId: string,
  typedAmount: number | undefined,
  ctx: AuditContext,
) {
  if (!ctx.actorId) throw new CostError('unauthenticated');
  // Pooled reads BEFORE the write (#714).
  const since = await unplacedCostSince();
  const entry = await db.query.costEntries.findFirst({ where: eq(costEntries.id, costId) });
  if (!entry) throw new CostError('not_found');
  const till = await assertTill(accountId);
  const accountAmount = tillAmountFor({ amount: Number(entry.amount), currency: entry.currency }, till.currency, typedAmount);
  const sameCurrency = till.currency === entry.currency;
  const kassaUsd = sameCurrency ? null : tillUsd(till.currency, accountAmount, await rateFor(till.currency, entry.costDate));
  const [row] = await db
    .update(costEntries)
    .set({
      accountId,
      accountAmount: String(accountAmount),
      // The payment's dollars (0103, Q18), as `setCostAccount` writes them:
      // the same currency from the ROW at UPDATE time, another from its rate.
      accountAmountUsd: sameCurrency
        ? sql`CASE WHEN ${costEntries.fxRateUsed} IS NULL THEN NULL ELSE ${costEntries.amountUsd} END`
        : kassaUsd === null
          ? null
          : String(kassaUsd.usd),
      accountRateUsed: sameCurrency
        ? sql`CASE WHEN ${costEntries.amountUsd} IS NULL THEN NULL ELSE ${costEntries.fxRateUsed} END`
        : kassaUsd === null
          ? null
          : String(kassaUsd.rate),
      updatedAt: new Date(),
    })
    .where(and(eq(costEntries.id, costId), unplacedCostSql(since)))
    .returning({ id: costEntries.id });
  if (!row) throw new CostError('already_placed');
  await writeAudit(db, ctx, {
    entityType: 'cost_entry',
    entityId: costId,
    action: 'update',
    before: { accountId: null },
    after: { accountId, accountAmount, via: 'queue' },
  });
}

/**
 * «A colleague paid this out of pocket» — said by the ACCOUNTANT on the
 * queue (0101, owner M1a: the staff member says it through the rasxod
 * xabari, the accountant confirms). The cost gets the colleague's staff
 * account as its payer, which posts the debt through the ordinary
 * `chargeForCost` — one writer of that charge, whichever door asked.
 */
export async function setCostStaffPayer(costId: string, partnerId: string, ctx: AuditContext) {
  if (!ctx.actorId) throw new CostError('unauthenticated');
  const { isStaffPartner } = await import('../partners/staff');
  if (!(await isStaffPartner(partnerId))) throw new CostError('not_staff');
  const entry = await db.query.costEntries.findFirst({ where: eq(costEntries.id, costId) });
  if (!entry) throw new CostError('not_found');
  // A debt needs a dollar figure (the entry-time rule, #427).
  if (entry.amountUsd === null) throw new CostError('fx_missing');
  // A cost merged into a kassa-less expense stays on the queue (U02), so it
  // must take this answer too — or the row sits there with a button that
  // refuses. No kassa and no counterparty is the whole claim.
  const [row] = await db
    .update(costEntries)
    .set({ partnerId, updatedAt: new Date() })
    .where(
      and(
        eq(costEntries.id, costId),
        isNull(costEntries.voidedAt),
        isNull(costEntries.partnerId),
        isNull(costEntries.accountId),
      ),
    )
    .returning({ id: costEntries.id });
  if (!row) throw new CostError('payer_conflict');
  await writeAudit(db, ctx, {
    entityType: 'cost_entry',
    entityId: costId,
    action: 'update',
    before: { partnerId: null },
    after: { partnerId, from: 'staff_own_pocket' },
  });
  const { chargeForCost } = await import('../partners/link');
  await chargeForCost(costId, ctx);
}

/**
 * Who is voiding, as the kassa sees it (0101, #1018): a kassa holder
 * (`mayPickTill`) may void a cost paid out of a till — the money goes back
 * into it — and nobody else may. REQUIRED, never optional: an optional door
 * fails open (#790). The annul cascade passes `true` (the super_admin's, and
 * it refuses kassa-paid costs itself, #852).
 */
export interface CostVoidDoor {
  mayMoveTill: boolean;
  /**
   * The payer the door JUDGED (a non-holder's staff and firm gates live in
   * the action's pre-read). The claim re-judges it: a payer written after
   * that read — the accountant's «o'z pulimdan» answer, an unlocked UPDATE —
   * refuses the void instead of voiding a colleague's staff debt with it
   * (review of the VED unit). A non-holder caller that names none may void
   * only a cost with no payer at all.
   */
  payerSeen?: string | null;
}

export async function voidCostEntry(id: string, reason: string, ctx: AuditContext, door: CostVoidDoor) {
  if (!ctx.actorId) throw new CostError('unauthenticated');
  const entry = await db.query.costEntries.findFirst({ where: eq(costEntries.id, id) });
  if (!entry) throw new CostError('not_found');
  if (entry.voidedAt) throw new CostError('already_voided');
  await db.transaction(async (tx) => voidCostEntryInTx(tx, id, reason, ctx, door));
}

/**
 * The void's writes, on the CALLER's transaction. ONE transaction,
 * deliberately: these used to be four autocommitted statements, and a crash
 * between the entry's void and the charge's left a live partner debt whose
 * backing cost was gone — with no retry possible ('already_voided') and no
 * sweep that could ever repair it. #360 added a reader-side belt for the
 * allocation half of that window; the charge half gets the transaction,
 * because a debt has no reader-side belt. The annul cascade runs this inside
 * ITS transaction so a later refusal rolls the money back with the cargo —
 * auto-voiding money ahead of a refusable step was the design review's first
 * blocker.
 *
 * The UPDATE is a CLAIM (Q19 review, money finding 2): it re-judges the row
 * as it stands at the write, not as a pre-read saw it. The action checks
 * «no kassa» before calling here, and `setCostAccount` could place the cost
 * into a till in between — the non-holder's void would then have put money
 * back into a drawer. Under READ COMMITTED the UPDATE waits for the placing
 * transaction and re-evaluates its WHERE on the new row, so the claim finds
 * nothing and the refusal is decided inside the one statement. The same
 * clause closes a double void, which used to rewrite the first one's reason.
 */
export async function voidCostEntryInTx(
  tx: Tx,
  id: string,
  reason: string,
  ctx: AuditContext,
  door: CostVoidDoor,
) {
  // The firms whose derived charge this void cancels — their money locks
  // BEFORE any row is written (0103), read through the caller's transaction.
  const charged = (
    await tx
      .select({ partnerId: partnerTransactions.partnerId })
      .from(partnerTransactions)
      .where(and(eq(partnerTransactions.costEntryId, id), isNull(partnerTransactions.voidedAt)))
  ).map((row) => row.partnerId);
  const { lockOwnersTx, reconcileFxResidueTx } = await import('../finance/fx-residue');
  await lockOwnersTx(tx, { partnerIds: charged });
  // A MERGED cost is the only surviving record of money that left a kassa
  // (or, merged into a kassa-less expense, of that expense in the P&L): the
  // expense it absorbed is voided. Nobody voids it — the kassa holders
  // included — until the merge is undone (Q8, `merged_cost`); the claim says
  // so in the same statement, for every caller (the cost card and the annul).
  const claimed = await tx
    .update(costEntries)
    .set({ voidedAt: new Date(), voidedBy: ctx.actorId, voidReason: reason })
    .where(
      and(
        eq(costEntries.id, id),
        isNull(costEntries.voidedAt),
        isNull(costEntries.mergedExpenseId),
        door.mayMoveTill ? undefined : isNull(costEntries.accountId),
        door.mayMoveTill
          ? undefined
          : sql`${costEntries.partnerId} IS NOT DISTINCT FROM ${door.payerSeen ?? null}::uuid`,
      ),
    )
    .returning({ id: costEntries.id });
  if (claimed.length === 0) {
    // Re-read on the transaction's own connection (#714), to say why.
    const [now] = await tx
      .select({
        voidedAt: costEntries.voidedAt,
        accountId: costEntries.accountId,
        partnerId: costEntries.partnerId,
        merged: costEntries.mergedExpenseId,
      })
      .from(costEntries)
      .where(eq(costEntries.id, id));
    if (!now) throw new CostError('not_found');
    if (now.voidedAt) throw new CostError('already_voided');
    if (now.merged) throw new CostError('merged_cost');
    if (now.accountId) throw new CostError('kassa_cost_needs_finance');
    throw new CostError('cost_payer_changed');
  }
  await tx.delete(costAllocations).where(eq(costAllocations.costEntryId, id));
  // A cancelled cost cannot leave a live debt behind it: the truck we are
  // no longer paying for must stop appearing on the firm's account.
  const voidedCharges = await tx
    .update(partnerTransactions)
    .set({ voidedAt: new Date(), voidedBy: ctx.actorId, voidReason: reason })
    .where(and(eq(partnerTransactions.costEntryId, id), isNull(partnerTransactions.voidedAt)))
    .returning({ id: partnerTransactions.id, partnerId: partnerTransactions.partnerId });
  // A cancelled charge can reopen a firm's closed currency (Q14).
  await reconcileFxResidueTx(tx, { partnerIds: [...charged, ...voidedCharges.map((row) => row.partnerId)] }, ctx);
  for (const row of voidedCharges) {
    await writeAudit(tx, ctx, {
      entityType: 'partner_transaction',
      entityId: row.id,
      action: 'void',
      after: { reason, from: 'cost_entry', costEntryId: id },
    });
  }
  await writeAudit(tx, ctx, {
    entityType: 'cost_entry',
    entityId: id,
    action: 'void',
    after: { reason },
  });
}

// ---------------------------------------------------------------------------
// Recompute (idempotent — spec 6.9)
// ---------------------------------------------------------------------------

/**
 * Every carton of a bill's base with what the split reads off its lot — ONE
 * read, ordered by box id (docs/YOLKIRA-TAQSIMOT.md §9.4). `weightKg` and
 * `volumeM3` are today's figures for the OLD bases (totals ÷ box_count,
 * unchanged); the raw lot fields are what the freight basis reads its exact
 * carton from. The label columns come through LEFT JOINs only: an inner join
 * on `clients` would drop every unclaimed carton from every basis's base
 * (`truck-riders.integration.test.ts` turns red on it). `productNameRu` is the
 * name the screens SHOW the lot under (its tarkib's while one stands): it is
 * drawn on the split's rows and held lines and read by nothing else.
 */
export async function boxMeasures(boxIds: string[], handle: Db | Tx = db): Promise<BoxMeasure[]> {
  if (boxIds.length === 0) return [];
  const rows = await handle
    .select({
      boxId: boxes.id,
      clientId: receipts.clientId,
      clientCode: clients.clientCode,
      receiptId: receipts.id,
      receiptNumber: receipts.number,
      unclaimedMarking: receipts.unclaimedMarking,
      lotId: receiptLots.id,
      lotLetter: receiptLots.letter,
      lotSeq: receiptLots.seq,
      productNameRu: sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`,
      productNameZh: sql<string>`${lotZhShownSql(sql`${receiptLots}`)}`,
      dimsMode: receiptLots.dimsMode,
      boxLengthCm: receiptLots.boxLengthCm,
      boxWidthCm: receiptLots.boxWidthCm,
      boxHeightCm: receiptLots.boxHeightCm,
      boxWeightKg: receiptLots.boxWeightKg,
      boxCount: receiptLots.boxCount,
      totalWeightKg: receiptLots.totalWeightKg,
      totalVolumeM3: receiptLots.totalVolumeM3,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    .where(inArray(boxes.id, boxIds))
    .orderBy(asc(boxes.id));
  return rows.map((r) => ({
    ...r,
    weightKg: Number(r.totalWeightKg) / r.boxCount,
    volumeM3: Number(r.totalVolumeM3) / r.boxCount,
  }));
}

/**
 * The measures and, for a freight bill only, its frozen copy and whether its
 * type is customs — what `costPool` needs, on the caller's handle. The copy is
 * read ONLY behind basis 'freight' (fenced): a weight or volume recompute
 * never touches the side table, so it works one migration behind.
 */
export async function loadPoolInputs(
  entry: typeof costEntries.$inferSelect,
  ids: string[],
  handle: Db | Tx = db,
): Promise<{ measures: BoxMeasure[]; freight: PoolFreight | null }> {
  const measures = await boxMeasures(ids, handle);
  if (entry.allocationBasis !== 'freight') return { measures, freight: null };
  return {
    measures,
    freight: {
      copy: await freightCopyFor(entry.id, handle),
      customs: (await customsCostTypeIds(handle)).includes(entry.costTypeId),
    },
  };
}


/**
 * The boxes a truck's bill is split over. A ROAD cost — freight and every
 * other non-customs bill — covers what rode it (`riderFilter`). A CUSTOMS
 * bill covers the truck's DECLARATION, i.e. its manifest: a carton scanned
 * aboard and found back at the origin was declared and its customs was paid,
 * so it keeps that share, and when it rides the next truck the share rides
 * with it as «shu reysgacha» and is billed there (owner, 2026-09-25: «a
 * mashinaga yuklanganda … ywda qolib ketgani aniqlansa uni yolkira narxi
 * yozilmasin, b partiyada yozilsin, lekin rastamojka qilib qoygan bolsak shu
 * rastamojka narxi ham partiyada yozilishi kerak»).
 */
function truckBaseSql(batchId: string, customs: boolean): SQL {
  return customs ? declaredFilter(batchId) : riderFilter(batchId);
}

/**
 * Boxes in an entry's scope: receipt → its boxes; crate → its boxes; batch →
 * everything that rode it. `handle` is the recompute's own transaction (the
 * base is read under the entry's lock, so the last writer is also the
 * freshest) or a door's guard asking «would this void leave the money on no
 * box»; everything else reads on the pool.
 */
export async function scopeBoxIds(
  entry: typeof costEntries.$inferSelect,
  handle: Db | Tx = db,
): Promise<string[]> {
  if (entry.scope === 'receipt' && entry.receiptId && entry.batchId) {
    // A grid cell (the only writer of a receipt entry stamped with a truck)
    // is THAT truck's part of the prixod — #979's «hereUsd» hint already
    // reads it so. #532 spread it over the whole prixod as «attribution, not
    // scope», which was harmless while the truck report summed stamped
    // entries and wrong once it read allocations (R2a): a prixod split over
    // two trucks put half of each truck's customs on the other truck's
    // boxes, and the half on cargo that rode EARLIER was on no truck at all
    // (audit U18). Only its cargo that rode that truck carries it. A
    // customs cell covers the prixod's DECLARED cartons, the truck bill's
    // own rule (`truckBaseSql`).
    const customs = (await customsCostTypeIds(handle)).includes(entry.costTypeId);
    const onTruck = (base: SQL) =>
      handle
        .select({ id: boxes.id })
        .from(boxes)
        .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
        .where(and(eq(receiptLots.receiptId, entry.receiptId!), ne(boxes.status, 'void'), base));
    const aboard = await onTruck(truckBaseSql(entry.batchId, customs));
    // None of the prixod rode it (or, for customs, was declared on it): the
    // cell lands on NO box. The grid takes a cell only while the prixod is on
    // the truck, and until departure the live pointer keeps it aboard — so an
    // empty base means the cargo LEFT the truck: found back at the origin,
    // short-loaded, taken off the plan. Falling back to the whole prixod (the
    // first versions did, for «a cell typed before loading» — a case that
    // never reaches here) carried A's road and customs onto the cartons that
    // stayed behind, to be billed again on truck B as «shu reysgacha» — the
    // owner's Q2, «yolkira narxi yozilmasin» (audit U17 × U18, then the review
    // of the second round for the short-load). It stays on no box:
    // `profitByBatch`'s ⚠ unallocated, the client tab's gaps and the P&L's
    // «no box» note name it on THIS truck, whose cost sheet lists it for a
    // void or a correction. The annul's empty-scope sweep leaves receipt cells
    // alone (annul.ts), so an empty base here voids nobody's money.
    return aboard.map((r) => r.id);
  }
  if (entry.scope === 'receipt' && entry.receiptId) {
    // NOT the void ones. A lot-edit shrink voids the miscounted surplus, and
    // a share left (or re-swept) onto a void box is money on a box that never
    // existed: the batch pricing screen reads shares through membership a
    // shelf-voided box can never have, so «totalUsd» — the number a price has
    // to beat — understated by exactly the phantom boxes' share, while
    // profit-by-client (no box join) still counted all of it. Issued, loaded,
    // in-transit boxes all KEEP their shares — they are real cargo the money
    // was spent on; only `void` says «this box was a counting mistake».
    const rows = await handle
      .select({ id: boxes.id })
      .from(boxes)
      .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
      .where(and(eq(receiptLots.receiptId, entry.receiptId), ne(boxes.status, 'void')));
    return rows.map((r) => r.id);
  }
  if (entry.scope === 'crate' && entry.crateId) {
    // Membership is written once at packing, and issue/dissolve/lost CLEAR
    // the live pointer — money must not follow it out: the crating fee was
    // paid for exactly the boxes that were packed, and a recompute after the
    // crate's life ended used to erase the allocations for good.
    // …and, since the annul round, minus the `void` ones here too: the #530
    // rule was receipt-scope only, so a box voided AFTER packing (voidReceipt
    // on crated shelf boxes, or the annul) kept its share of the crating fee.
    // This is a RECORDED correction, not a no-op — old crates holding such
    // boxes re-split their fee onto the real members on the next recompute.
    const packed = await handle
      .selectDistinct({ id: boxMovements.boxId })
      .from(boxMovements)
      .innerJoin(boxes, eq(boxMovements.boxId, boxes.id))
      .where(
        and(
          eq(boxMovements.refType, 'crate'),
          eq(boxMovements.refId, entry.crateId),
          eq(boxMovements.cause, 'crate_packed'),
          ne(boxes.status, 'void'),
        ),
      );
    if (packed.length) return packed.map((r) => r.id);
    const live = await handle.select({ id: boxes.id }).from(boxes).where(eq(boxes.crateId, entry.crateId));
    return live.map((r) => r.id);
  }
  if (entry.scope === 'pickup' && entry.pickupId) {
    // What the factory truck brought: the real boxes of every prixod a
    // person linked to one of its stops (the receive door, or attach on the
    // receipt card — never a guess, #809's rule). A partly received truck
    // splits over what has been received so far and re-splits as the rest
    // lands; nothing is voided for an empty base (the annul sweep is NOT
    // taught this scope — it would void the truck's freight and the firm's
    // debt on a truck that is merely half-unloaded).
    const rows = await handle
      .select({ id: boxes.id })
      .from(boxes)
      .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
      .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
      .where(
        and(
          sql`${receipts.pickupStopId} IN (SELECT ps.id FROM pickup_stops ps WHERE ps.pickup_id = ${entry.pickupId})`,
          isNull(receipts.voidedAt),
          ne(boxes.status, 'void'),
        ),
      );
    return rows.map((r) => r.id);
  }
  if (entry.scope === 'batch' && entry.batchId) {
    // What really rode it (`batches/riders.ts`): the departed boxes, minus a
    // carton found back at the origin (it paid the freight of a truck it
    // never boarded, U17), plus one that rode without a load scan (it paid
    // none, U25); before departure, the loaded/reserved members, so an
    // early-entered cost still shows. Minus the `void` ones (the annul
    // round, completing #530): a box voided after departing was a counting
    // mistake riding a real truck, and its share belongs to the cargo that
    // actually was on board. Deliberate for OLD data too — each of these
    // bases re-splits the next time the truck's costs are recomputed. A
    // customs bill keeps the found-back carton (`truckBaseSql`).
    const customs = (await customsCostTypeIds(handle)).includes(entry.costTypeId);
    if (!customs) return truckRiderBoxIds(entry.batchId, handle);
    const base = await handle
      .select({ id: boxes.id })
      .from(boxes)
      .where(and(truckBaseSql(entry.batchId, customs), ne(boxes.status, 'void')));
    return base.map((r) => r.id);
  }
  return [];
}

/**
 * A truck's own (non-customs) base: what really rode it, minus the void
 * cartons. Named so the freight preview draws over the recompute's OWN set
 * (docs/YOLKIRA-TAQSIMOT.md §1.1), never a look-alike.
 */
export async function truckRiderBoxIds(batchId: string, handle: Db | Tx = db): Promise<string[]> {
  const base = await handle
    .select({ id: boxes.id })
    .from(boxes)
    .where(and(riderFilter(batchId), ne(boxes.status, 'void')));
  return base.map((r) => r.id);
}

/**
 * `truckRiderBoxIds` for several trucks in ONE statement (judge J30 — the
 * Narx tab explains every feeding truck's bill): the same riders
 * (`riderRowsSql`, what `riderFilter` reads) minus the void cartons, per
 * truck. A truck with no rider is absent from the map.
 */
export async function truckRiderBoxIdsFor(batchIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (batchIds.length === 0) return out;
  const rows = (await db.execute(sql`
    SELECT rr.batch_id::text AS batch_id, rr.box_id::text AS box_id
      FROM (${riderRowsSql({ batches: sql.join(batchIds.map((id) => sql`${id}::uuid`), sql`, `) })}) rr
      JOIN boxes b ON b.id = rr.box_id
     WHERE b.status <> 'void'`)) as unknown as { batch_id: string; box_id: string }[];
  for (const r of rows) {
    const list = out.get(r.batch_id) ?? [];
    list.push(r.box_id);
    out.set(r.batch_id, list);
  }
  return out;
}

/**
 * Rebuild one entry's USD conversion + per-box allocation rows.
 *
 * ONE transaction holding the entry's row lock (audit U41). It used to be
 * four autocommitted statements — convert, DELETE the shares, re-read the
 * base, INSERT — so a process killed in between (a deploy restart, a failed
 * read) left a converted cost with NO shares: still in the P&L, gone from
 * every tannarx, and no sweep looked for it. And two recomputes of one entry
 * at once (two lot corrections on one truck, a correction during the depart
 * job) collided on the (entry, box) unique index: the loser threw 23505
 * after its warehouse correction had already committed, and in one measured
 * round in twenty the survivor was the one that had read the OLD weights.
 * Under the lock the second recompute waits, then reads the base the first
 * one left behind — the last writer is also the freshest.
 *
 * The setting and the rate are read on the POOL before the transaction
 * opens: a pool read inside it is #714's freeze (tests/unit/tx-pool.test.ts).
 * Reading the rate early is safe because an entry's currency, date and
 * amount have no edit door — a correction is void and re-enter.
 */
export async function recomputeEntry(costEntryId: string): Promise<RecomputeVerdict | null> {
  const peek = await db.query.costEntries.findFirst({ where: eq(costEntries.id, costEntryId) });
  if (!peek) return null;
  const factor = Number(await getSetting('chargeable_weight_factor'));
  // The dollar figure is FROZEN at the first conversion (owner, R1: «to'langan
  // paytdagi kurs bo'yicha hisoblansin»): a RECOMPUTE never re-converts. Only
  // a row with no dollars yet is converted here; every later recompute
  // re-SPLITS the frozen figure over its boxes (a base change still moves the
  // shares, never their sum), so an ordinary save or sweep cannot move a past
  // month's P&L or a firm's derived charge (audit A0 — a fully paid firm read
  // −$111 after one FX save).
  //
  // Since 0103 (Q18) the frozen figure has exactly ONE deliberate mover: the
  // /admin/fx save's re-price (`fx-reprice.ts`), with its preview, its audit
  // and its «Kurs farqi» rows — a late or corrected rate the owner chose to
  // apply, never a side effect of this function (review: this comment still
  // said nothing could move it).
  //
  // Stated, not solved: an entry dated before the currency's FIRST rate was
  // converted at the earliest rate on file (`rateFor`'s fallback) and is
  // frozen at that guess too.
  const frozenWhenPeeked = peek.amountUsd !== null && peek.fxRateUsed !== null;
  const rate =
    !peek.voidedAt && !frozenWhenPeeked ? await rateFor(peek.currency, peek.costDate) : undefined;

  const settled = await db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(costEntries)
      .where(eq(costEntries.id, costEntryId))
      .for('update');
    if (!entry) return null;
    // A void that committed first wins: it deleted the shares, and a
    // recompute that read the entry before it must not put them back.
    if (entry.voidedAt) {
      await tx.delete(costAllocations).where(eq(costAllocations.costEntryId, costEntryId));
      return null;
    }
    const done = (verdict: RecomputeVerdict | null) => ({ entry, verdict });
    let amountUsd: number | null;
    const frozen = entry.amountUsd !== null && entry.fxRateUsed !== null;
    if (frozen) {
      // Somebody else's conversion may have landed while we waited — the
      // FIRST conversion wins (R1), so it is used as found.
      amountUsd = Number(entry.amountUsd);
    } else if (rate === undefined) {
      // Frozen when peeked, unfrozen under the lock: nothing un-freezes a
      // cost, so this is a state no door writes. Leave the row as it stands
      // rather than read a rate on the pool from inside the transaction.
      return done(null);
    } else {
      amountUsd = rate !== null ? toUsd(Number(entry.amount), rate) : null;
      // Past the per-row dollar ceiling (U44) the figure is not written: an
      // allocation row is numeric(14,4) and would overflow inside this very
      // recompute. It stays «no dollars yet», which every report names, and
      // is corrected by void and re-entry like any other typo.
      if (amountUsd !== null && exceedsRowUsd(amountUsd)) {
        console.error('[costing] conversion past the per-row ceiling left unconverted', costEntryId);
        amountUsd = null;
      }
      await tx
        .update(costEntries)
        .set({
          amountUsd: amountUsd !== null ? String(amountUsd) : null,
          // Both or neither: a rate stamped beside no dollars would read as a
          // conversion that happened.
          fxRateUsed: amountUsd !== null && rate !== null ? String(rate) : null,
        })
        .where(eq(costEntries.id, costEntryId));
    }

    // The base is read INSIDE the lock, before the old shares go: whatever a
    // concurrent correction committed while we waited is what we split over.
    const ids = amountUsd === null ? [] : await scopeBoxIds(entry, tx);
    const inputs = await loadPoolInputs(entry, ids, tx);
    await tx.delete(costAllocations).where(eq(costAllocations.costEntryId, costEntryId));
    if (amountUsd === null) return done({ kind: 'unconverted' }); // reports flag it

    // ONE pool (`./pool`) — the void guard asks the same function. A HELD
    // freight bill writes no shares at all: never weight 0, never a silent
    // fallback (docs/YOLKIRA-TAQSIMOT.md §6).
    const verdict = costPool(
      { allocationBasis: entry.allocationBasis as AllocationBasis, clientId: entry.clientId, amountUsd },
      inputs.measures,
      factor,
      inputs.freight,
    );
    if (verdict.kind === 'split') {
      await tx.insert(costAllocations).values(
        verdict.shares.map((s) => ({
          costEntryId,
          boxId: s.boxId,
          clientId: s.clientId,
          amountUsd: String(s.amountUsd),
        })),
      );
    }
    return done(verdict.kind === 'held' ? { kind: 'held', held: verdict.held } : { kind: verdict.kind });
  });

  // The debt this cost owes its payer, posted the moment a dollar figure
  // exists. Rows entered before the entry-time refusal above shipped — and
  // any row whose rate arrived later — are repaired by the /admin/fx
  // recompute and the nightly unconverted sweep, which convert them once.
  // `chargeForCost` is idempotent per cost, so a re-run costs nothing. After
  // the commit, never inside it: the partner side reads on the pool.
  if (settled?.entry.partnerId) {
    try {
      const { chargeForCost } = await import('../partners/link');
      await chargeForCost(costEntryId, { actorId: settled.entry.enteredBy });
    } catch (error) {
      // Never let the partner side roll back an allocation rebuild — the same
      // fence every other costing→partners crossing uses.
      console.error('[costing] charge after recompute failed', error);
    }
  }
  return settled?.verdict ?? null;
}

/**
 * A live cost with dollars and NO share on any box — the ONE sentence for
 * «this money sits on no cargo» (docs/YOLKIRA-TAQSIMOT.md §6.4): a HELD
 * freight bill (his rule 6 — saved, not split), a base that came out empty,
 * a recompute that died between its DELETE and its INSERT. Read by the
 * nightly net, «Partiya foydasi»'s ⚠, the Xarajatlar Σ, the truck todo and
 * the pricing page's two warnings, so none of them can count it differently
 * (#513).
 *
 * Written against the alias it is given — `sql\`ce\`` in a raw read,
 * `sql\`${costEntries}\`` in a drizzle select, where a bare column would bind
 * to the subquery's own table (#128).
 *
 * Not `clientProfitGaps`' «amount − Σ allocated > 0.005»: that one also
 * counts a bill that reached its boxes SHORT (money not reaching a client);
 * this one asks only whether it reached any box at all.
 */
export function noShareSql(ce: SQL): SQL {
  return sql`(${ce}.voided_at IS NULL AND ${ce}.amount_usd IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM cost_allocations ca WHERE ca.cost_entry_id = ${ce}.id))`;
}

/**
 * `noShareSql` narrowed to the one basis that can be HELD — the yo'lkira
 * tariff's (his rule 6, docs/YOLKIRA-TAQSIMOT.md §6.1): saved, converted, and
 * on no carton until the lot is fixed or the bill re-based. A report that
 * names money on no box splits these out by THIS, because its generic
 * sentence's cause («a truck with no cargo») and cure («void it») are both
 * false of a held bill (§6.7) — the P&L's gap note, «Mijoz foydasi», the
 * landed-cost caveat and the deal card ask it, so none of them can call a
 * held bill something else (#513).
 *
 * The verdict is not stored, so «held» is re-derived as the pool decides it:
 * a freight bill on no box whose truck CARRIES cargo (`truckCarriesSql`, the
 * base it splits over). A freight bill on a truck with nothing aboard — typed
 * before the loading, or every carton found back — is the pool's «nothing»
 * and stays the generic money on no box, whose words («splits once the cargo
 * is there», «check it, void it if needed») are the true ones (review of the
 * build: keyed on the basis alone, it was told «do not void» with a cure that
 * cannot happen). The Balans's `w_nobox` asks the same, so the two agree bill
 * for bill. STATED: a customs-typed freight bill splits over the declaration
 * (riders AND the found-back cartons); one whose every carton was found back
 * reads as no-box here — the pool would call it held «on customs».
 * Evaluated left to right: the subplan runs only for a freight bill on no box.
 */
export function heldFreightSql(ce: SQL): SQL {
  return sql`(${ce}.allocation_basis = 'freight' AND ${noShareSql(ce)} AND ${truckCarriesSql(sql`${ce}.batch_id`)})`;
}

/**
 * Sweep recompute: everything (FX table edited), one currency, or one
 * batch/receipt. Idempotent — safe to run repeatedly.
 */
export async function recomputeAll(filter?: {
  currency?: string;
  batchId?: string;
  receiptId?: string;
  /** Only rows with no dollar figure yet — the nightly repair sweep. */
  unconverted?: boolean;
  /**
   * The nightly sweep also re-splits every live factory-truck cost: its base
   * grows as prixods are linked, and a post-commit recompute that a crash
   * skipped would otherwise leave the truck's money on the first client for
   * ever. OR-ed with `unconverted`, not AND-ed.
   */
  pickups?: boolean;
  pickupId?: string;
  /**
   * The nightly repair of a split that went wrong (audits U20/U41), OR-ed
   * like `pickups`: a converted cost with NO share at all (a recompute that
   * died between its old DELETE and INSERT, before it was one transaction),
   * and a cost with a share still sitting on a VOID box (the box card
   * re-splits after its commit — `boxes/status.ts` — and this is the net
   * under a re-split that died: money on a box that was a counting mistake,
   * counted by every client-side report and dropped by the truck-side ones).
   * A cost whose base is legitimately empty (a direct_to_client fee on a
   * client with no box in scope, a truck cost typed before anything was
   * reserved) is re-swept every night for nothing — cheap and idempotent,
   * and it is NEVER voided here: the empty-scope void is the annul's alone
   * (#848), and the pickup scope is kept out of even that (#1004).
   *
   * And a truck's cost with no share on a carton that rode it unscanned
   * (U25, `riderWithoutShareSql`): the unload queues that re-split, and this
   * is the net under a queue that could not take it or a job that ran out of
   * retries — the one stale split no other clause and no screen could see.
   *
   * And (0103, Q18) a cost whose shares no longer add up to its dollars —
   * a /admin/fx re-price whose post-commit re-split died. Exact under the
   * largest-remainder split (U42: Σ shares = amount_usd).
   *
   * And (U03) a converted cost that names a counterparty with NO live debt
   * to it: `chargeForCost` runs after the allocation commits and a failure
   * there is only logged, so the firm's money was never written — out of
   * «what we owe» and, therefore, out of the Balans line «narxi hali
   * yozilmagan yukka sarflangan» («qarzi yozilmagan»). A voided derived
   * charge unlinks the payer in its own transaction (#528), so this is the
   * only way to get here; `recomputeEntry` ends in the idempotent
   * `chargeForCost`, which writes the debt, and the note clears by itself.
   */
  orphaned?: boolean;
}) {
  const repairs = [
    filter?.unconverted ? isNull(costEntries.amountUsd) : undefined,
    filter?.pickups ? eq(costEntries.scope, 'pickup') : undefined,
    filter?.orphaned
      ? // The first clause is `noShareSql` — the held freight bill the lot
        // door could not re-split is retried here too (§6.5).
        sql`(${noShareSql(sql`${costEntries}`)}
          OR EXISTS (
            SELECT 1 FROM cost_allocations ca JOIN boxes b ON b.id = ca.box_id
             WHERE ca.cost_entry_id = ${costEntries}.id AND b.status = 'void')
          OR ${riderWithoutShareSql(sql`${costEntries}`)}
          OR (EXISTS (SELECT 1 FROM cost_allocations ca WHERE ca.cost_entry_id = ${costEntries}.id)
              AND (SELECT sum(ca.amount_usd) FROM cost_allocations ca WHERE ca.cost_entry_id = ${costEntries}.id)
                  <> ${costEntries}.amount_usd)
          OR (${costEntries}.partner_id IS NOT NULL AND ${costEntries}.amount_usd IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM partner_transactions pt
                               WHERE pt.cost_entry_id = ${costEntries}.id AND pt.voided_at IS NULL)))`
      : undefined,
  ].filter((c): c is NonNullable<typeof c> => c !== undefined);
  const rows = await db
    .select({ id: costEntries.id })
    .from(costEntries)
    .where(
      and(
        isNull(costEntries.voidedAt),
        filter?.currency ? eq(costEntries.currency, filter.currency) : undefined,
        filter?.batchId ? eq(costEntries.batchId, filter.batchId) : undefined,
        filter?.receiptId ? eq(costEntries.receiptId, filter.receiptId) : undefined,
        filter?.pickupId ? eq(costEntries.pickupId, filter.pickupId) : undefined,
        repairs.length ? or(...repairs) : undefined,
      ),
    );
  await recomputeEach(rows.map((r) => r.id));
  return rows.length;
}

/**
 * The payment dollars nobody could write at the time (0103): a kassa-paid cost
 * or a transfer whose KASSA's currency had no rate yet. Converted ONCE, the
 * day the rate arrives, and never re-priced — the WHERE demands the column is
 * still empty, so a second rate row changes nothing (Q18: a payment keeps the
 * dollars of the day it was converted). The filter is the kassa's currency,
 * so a USD cost paid out of a rateless so'm kassa is repaired the day the
 * so'm rate arrives. Rates are read on the POOL row by row — never inside a
 * transaction (#714) — and every write is its own claim.
 */
export async function fillKassaUsd(): Promise<{ costs: number; transfers: number }> {
  // The same currency as the cost: the tannarx IS the payment's figure.
  const same = await db.execute(sql`
    UPDATE cost_entries ce
       SET account_amount_usd = ce.amount_usd, account_rate_used = ce.fx_rate_used
      FROM money_accounts ma
     WHERE ma.id = ce.account_id AND ma.currency = ce.currency
       AND ce.merged_expense_id IS NULL AND ce.voided_at IS NULL
       AND ce.account_amount_usd IS NULL
       AND ce.amount_usd IS NOT NULL AND ce.fx_rate_used IS NOT NULL
    RETURNING ce.id`);
  let costs = [...same].length;
  const cross = await db
    .select({
      id: costEntries.id,
      accountId: costEntries.accountId,
      accountAmount: costEntries.accountAmount,
      costDate: costEntries.costDate,
      tillCurrency: moneyAccounts.currency,
    })
    .from(costEntries)
    .innerJoin(moneyAccounts, eq(moneyAccounts.id, costEntries.accountId))
    .where(
      and(
        isNull(costEntries.accountAmountUsd),
        isNull(costEntries.voidedAt),
        isNull(costEntries.mergedExpenseId),
        sql`${moneyAccounts.currency} <> ${costEntries.currency}`,
      ),
    )
    .limit(2000);
  for (const row of cross) {
    if (!row.accountId || row.accountAmount === null) continue;
    const kassa = tillUsd(row.tillCurrency, Number(row.accountAmount), await rateFor(row.tillCurrency, row.costDate));
    if (!kassa) continue;
    const done = await db
      .update(costEntries)
      .set({ accountAmountUsd: String(kassa.usd), accountRateUsed: String(kassa.rate) })
      .where(
        and(
          eq(costEntries.id, row.id),
          isNull(costEntries.accountAmountUsd),
          // Still the kassa the rate was read for: a re-placed cost is the
          // next night's work, never a figure in the wrong currency.
          eq(costEntries.accountId, row.accountId),
        ),
      )
      .returning({ id: costEntries.id });
    costs += done.length;
  }
  const toAccount = alias(moneyAccounts, 'fill_to');
  const fromAccount = alias(moneyAccounts, 'fill_from');
  const pending = await db
    .select({
      id: accountTransfers.id,
      amountTo: accountTransfers.amountTo,
      amountUsd: accountTransfers.amountUsd,
      transferDate: accountTransfers.transferDate,
      toCurrency: toAccount.currency,
      fromCurrency: fromAccount.currency,
    })
    .from(accountTransfers)
    .innerJoin(toAccount, eq(toAccount.id, accountTransfers.toAccountId))
    .innerJoin(fromAccount, eq(fromAccount.id, accountTransfers.fromAccountId))
    .where(and(isNull(accountTransfers.amountToUsd), isNull(accountTransfers.voidedAt)))
    .limit(2000);
  let transfers = 0;
  for (const row of pending) {
    let usd: number | null;
    if (row.toCurrency === row.fromCurrency) usd = Number(row.amountUsd);
    else {
      const rate = await rateFor(row.toCurrency, row.transferDate);
      usd = rate === null ? null : toUsd(Number(row.amountTo), rate);
    }
    if (usd === null) continue;
    const done = await db
      .update(accountTransfers)
      .set({ amountToUsd: String(usd) })
      .where(and(eq(accountTransfers.id, row.id), isNull(accountTransfers.amountToUsd)))
      .returning({ id: accountTransfers.id });
    transfers += done.length;
  }
  return { costs, transfers };
}

/**
 * One entry's failure costs ONE entry (U41): the loop used to stop at the
 * first throw, so a single bad row left every entry after it on its old
 * split. Each failure is logged by id, the rest still run, and ONE error is
 * thrown at the end so a job still fails and pg-boss still retries it.
 */
export async function recomputeEach(ids: string[]): Promise<void> {
  const failed: string[] = [];
  let first: unknown;
  for (const id of ids) {
    try {
      await recomputeEntry(id);
    } catch (error) {
      failed.push(id);
      first ??= error;
      console.error('[costing] recompute failed', id, error);
    }
  }
  if (failed.length) {
    throw new Error(`recompute failed for ${failed.length} of ${ids.length} cost entries: ${failed.join(', ')}`, {
      cause: first,
    });
  }
}

/**
 * Re-split every live cost stamped with these trucks after their RIDERS
 * changed — the half of DECISIONS #15 that was never built («missing-in-
 * transit resolved, undocumented transfer … re-triggers the recompute»,
 * audit U17/U25). A carton found back at the origin leaves the base of the
 * truck it never boarded, one scanned off without a load scan joins it; the
 * truck's freight and its stamped grid cells re-split over what really rode.
 * The dollars are frozen (R1), so only the per-box shares move.
 *
 * Called AFTER the commit that moved the carton — it reads settings and rates
 * on the pool (#714) — and never allowed to fail the door that called it.
 * A failure is handed to the job queue as a durable retry of the same
 * re-split (the lot correction's idiom, receipts/edit.ts, U41): the carton
 * has moved, so the money must follow it without anybody pressing anything
 * again. resolveMissing, acceptFoundBox, the stocktake and the lost-carton
 * restore all come through here.
 */
export async function recomputeRiderChange(batchIds: (string | null | undefined)[], why: string): Promise<void> {
  for (const batchId of new Set(batchIds.filter((id): id is string => !!id))) {
    try {
      await recomputeAll({ batchId });
    } catch (err) {
      console.error('[costing] rider re-split failed, queued for retry', why, batchId, err);
      try {
        const { enqueue, JOB_RECOMPUTE_COSTS } = await import('../../platform/jobs/boss');
        await enqueue(JOB_RECOMPUTE_COSTS, { batchId });
      } catch (queueError) {
        // The last nets are NOT symmetric (review of the riders unit): the
        // nightly `orphaned` sweep finds a rider with NO share of its truck
        // (U25), but a found-back carton still holding the truck's road share
        // is a split whose shares add up — no clause sees it, and it stays
        // until somebody runs `pnpm repair-riders --apply` (whose dry run
        // lists it) or the truck's money is re-saved. A re-split that fails
        // deterministically fails its five retries the same way.
        console.error('[costing] rider re-split retry could not be queued', why, batchId, queueError);
      }
    }
  }
}

/**
 * The same re-split, QUEUED rather than run — for the unload phone's scan
 * sync (U25). A carton scanned off without a load scan joins its truck's
 * riders, and the re-split of every bill and grid cell on that truck ran
 * inside the sync request: seconds of a scanner's ack on a truck with a real
 * grid, and nothing durable behind it if the process died first. The job
 * runs `recomputeAll({ batchId })` exactly as the departure's does. If the
 * queue itself cannot take it, it runs here after all — late is better than
 * never, and the scan is committed either way.
 */
export async function queueRiderChange(batchIds: (string | null | undefined)[], why: string): Promise<void> {
  for (const batchId of new Set(batchIds.filter((id): id is string => !!id))) {
    try {
      const { enqueue, JOB_RECOMPUTE_COSTS } = await import('../../platform/jobs/boss');
      await enqueue(JOB_RECOMPUTE_COSTS, { batchId });
    } catch (err) {
      console.error('[costing] rider re-split could not be queued, running it now', why, batchId, err);
      await recomputeRiderChange([batchId], why);
    }
  }
}

/**
 * The trucks these boxes may just have stopped riding: every truck they
 * departed on (or came off unscanned) that STARTS at the warehouse they were
 * found in. Read after the commit, for `recomputeRiderChange`.
 */
export async function trucksFoundBackAt(boxIds: string[], warehouseId: string): Promise<string[]> {
  if (boxIds.length === 0) return [];
  const rows = await db
    .selectDistinct({ id: boxMovements.refId })
    .from(boxMovements)
    .innerJoin(batches, eq(batches.id, boxMovements.refId))
    .where(
      and(
        inArray(boxMovements.boxId, boxIds),
        eq(boxMovements.refType, 'batch'),
        inArray(boxMovements.cause, ['batch_departed', 'undocumented_transfer']),
        eq(batches.originWarehouseId, warehouseId),
      ),
    );
  return rows.map((row) => row.id).filter((id): id is string => !!id);
}

/**
 * Re-split every live cost that shares money over one lot's boxes (audit
 * A22) — after its kg, m³ or box count was corrected.
 *
 * `recomputeAll({ receiptId })` reached only the receipt's OWN costs. The
 * truck's freight (batch scope, no receipt id) and a crate's fee were split
 * over the old measures and nothing ever split them again: the depart job
 * runs once, and a USD entry is never touched by an FX save. So a 10 → 20 m³
 * fix on a departed lot left hundreds of dollars of freight on the wrong
 * client in every report that reads allocations — while the lot's row showed
 * the corrected kg beside the stale dollars.
 *
 * Membership is `costEntriesTouchingLots` (void-guard.ts) — ONE home for
 * «which costs share money over these boxes», read from the ledger that
 * defines it (#440): an entry with a share on any of the lot's boxes, the
 * lot's receipt's own costs, and the batch, crate and pickup entries of every
 * truck, crate and factory trip the lot's boxes were part of — including a
 * truck they rode without a load scan (U25). A box that got no share because
 * its old weight was zero is still on that truck.
 */
export async function recomputeForLot(lotId: string): Promise<number> {
  return recomputeForLots([lotId]);
}

/**
 * `recomputeForLot` for several lots at once — a voided or corrected prixod's
 * — so a cost the lots SHARE (the truck's freight, a crate's fee) is re-split
 * once and not once per lot. Per-entry like `recomputeAll`: one entry's
 * failure costs that entry, the rest still run, and one error is thrown at
 * the end.
 */
export async function recomputeForLots(lotIds: string[]): Promise<number> {
  const { costEntriesTouchingLots } = await import('./void-guard');
  const ids = await costEntriesTouchingLots(lotIds);
  await recomputeEach(ids);
  return ids.length;
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

/** Landed cost of one box: entry-level shares with type names (spec 6.9). */
export async function boxLandedCost(boxId: string) {
  const rows = await db
    .select({
      amountUsd: costAllocations.amountUsd,
      scope: costEntries.scope,
      typeName: costTypes.name,
      currency: costEntries.currency,
      amount: costEntries.amount,
      batchCode: batches.code,
      // The plates beside the codes, for the box card's share lines (2026-12-10).
      batchPlate: batches.vehiclePlate,
      crateCode: crates.code,
      pickupCode: pickups.code,
      pickupPlate: pickups.vehiclePlate,
    })
    .from(costAllocations)
    .innerJoin(costEntries, eq(costAllocations.costEntryId, costEntries.id))
    .innerJoin(costTypes, eq(costEntries.costTypeId, costTypes.id))
    .leftJoin(batches, eq(costEntries.batchId, batches.id))
    .leftJoin(crates, eq(costEntries.crateId, crates.id))
    .leftJoin(pickups, eq(costEntries.pickupId, pickups.id))
    .where(eq(costAllocations.boxId, boxId))
    .orderBy(asc(costAllocations.id));
  const totalUsd = rows.reduce((a, r) => a + Number(r.amountUsd), 0);
  return { totalUsd: Math.round(totalUsd * 100) / 100, shares: rows };
}

export interface ClientLandedCost {
  clientId: string;
  /** Everything spent on this client's boxes so far, in USD. */
  totalUsd: number;
  /** The part that came from THIS batch's own cost entries. */
  batchUsd: number;
  /** The Uzbek legs after it («keyingi yo'l») — `LotLandedCost.laterUsd`. */
  laterUsd: number;
}

/**
 * What each client's cargo on a batch has cost us (owner: "rastamojka
 * summalarini qayerda klientga kiritamiz — narxni shakllantirish uchun").
 *
 * The allocation engine already split every cost entry down to the box, so
 * the answer is a sum over `cost_allocations` grouped by the box's client —
 * customs entered once for the truck arrives here as each client's share.
 * Two figures because they answer different questions: `totalUsd` is what the
 * cargo cost us end to end (China-side receipt costs included) and is the one
 * a price has to beat; `batchUsd` is what this trip added.
 *
 * The same allocations `batchLandedCostTotals` sums, through the same fence,
 * grouped by client instead of by lot.
 */
export async function batchLandedCostByClient(batchId: string): Promise<Map<string, ClientLandedCost>> {
  const landed = landedAllocationsSql(sql`${batchId}::uuid`);
  const rows = (await db.execute(sql`
    WITH ${landed.with}
    SELECT rc.client_id,
           coalesce(sum(ca.amount_usd), 0) AS total_usd,
           coalesce(sum(ca.amount_usd) FILTER (WHERE ce.batch_id = m.batch_id), 0) AS batch_usd,
           coalesce(sum(ca.amount_usd) FILTER (WHERE m.upto IS NOT NULL AND eb.departed_at > m.at), 0) AS later_usd
      ${landed.joins}
      JOIN receipt_lots rl ON rl.id = bx.lot_id
      JOIN receipts rc ON rc.id = rl.receipt_id
     WHERE ${landed.where}
     GROUP BY rc.client_id
  `)) as unknown as { client_id: string | null; total_usd: string; batch_usd: string; later_usd: string }[];

  const out = new Map<string, ClientLandedCost>();
  for (const row of rows) {
    if (!row.client_id) continue;
    out.set(row.client_id, {
      clientId: row.client_id,
      totalUsd: Math.round(Number(row.total_usd) * 100) / 100,
      batchUsd: Math.round(Number(row.batch_usd) * 100) / 100,
      laterUsd: Math.round(Number(row.later_usd) * 100) / 100,
    });
  }
  return out;
}

/**
 * The allocations each listed truck's landed cost is made of — ONE home for
 * «Partiya moliyasi» (per lot, per client, and the breakdown under the
 * tannarx) and «Partiya foydasi» (owner's R2a: «bitta mashina bitta foyda»),
 * so none of the four readers can say something the others do not (#513).
 *
 * Members are the truck's RIDERS (`riderCtesSql`, audit U17/U25), written as
 * a CTE of the indexed lookups rather than an OR: joined to
 * `cost_allocations`, the OR leaves the planner guessing that half of all
 * boxes ride every truck and it scans the allocations table whole (#152).
 * An annulled box is not cargo (the annul round).
 *
 * Which of a member box's allocations the truck carries:
 * - its own entries, always — unless the truck GIVES the carton back (below);
 * - «shu reysgacha»: each allocation on exactly ONE non-internal truck (audit
 *   U16). A truckless entry (receipt, crate, pickup) counts only while the
 *   box has no earlier non-internal truck, and another truck's entry only
 *   when that truck departed after the box's previous non-internal one and
 *   not after this one (in practice a Chinese internal leg in between) —
 *   never a LATER leg's by this clause (#532e);
 * - «keyingi yo'l» (owner, 2026-09-30, answers 1a/2a/5a: «tovar 3 mashinada
 *   keladi … narx qo'yilgan partiyada hamma mashinalardagi rasxodlar
 *   tannarxga qo'shilsin»): a carton's price sits on the truck that may carry
 *   it (`bearsPriceSql` — the handover gate's clause 3, one rule), and one
 *   price is the WHOLE road. So a DEPARTED truck that does not bear the
 *   carton's price — Andijan → Tashkent for cargo that came from China, and
 *   every Uzbek leg after it — hands everything it would have carried for
 *   that carton to the carton's previous price-bearing truck, and that truck
 *   carries it as a third figure. It is a MOVE inside this one fence: the
 *   giving truck drops exactly what the bearing truck gains, so the
 *   non-internal rows stay disjoint and every sum over them (`tripTotals`,
 *   the corridors, the «belgilanmagan» note) is the money once, as before.
 *   Charge-blind on purpose: a price someone types on the Uzbek leg never
 *   moves cost between trucks (and the gate says that price covers nothing).
 *   A walk-in received in Andijan: that leg bears its price and keeps its
 *   cost. A truck still forming keeps its own entries — a planned carton can
 *   still be short-loaded (Q21). A carton with no earlier price-bearing truck
 *   keeps the old answer, so no money is ever lost.
 *
 * The bearing truck's figure therefore GROWS after its price is typed, when
 * the next leg's bill arrives — his answer 2a, said on the pricing page while
 * its cargo is not all handed over.
 *
 * An INTERNAL truck (both ends in China) looks for no previous truck — it
 * keeps the plain fence, as #1010 has it: a cost row, shown and left out of
 * every total. It never bears a price and never gives anything back.
 *
 * Stated, not refined: truckless money spent in Uzbekistan between two legs
 * (a crate built in Andijan, a receipt cost typed later) lands on the FIRST
 * priced truck — conserved and never doubled, but attributed early.
 */
function landedAllocationsSql(list: SQL): { with: SQL; joins: SQL; where: SQL } {
  return {
    with: carriageCtesSql(list),
    // ONE row per (truck, carton) — `mx` — joined to the allocations, and no
    // CTE joined to another here: joined as three LEFT JOINs of CTE scans the
    // planner guessed one row each and nested loops over every allocation of
    // every listed truck (measured on the 120k-carton copy: 120 trucks 0.3 s
    // → 8.5 s, the profit page 10-15 s; review of the round).
    joins: sql`
      FROM mx m
      JOIN boxes bx ON bx.id = m.box_id
      JOIN cost_allocations ca ON ca.box_id = m.box_id
      JOIN cost_entries ce ON ce.id = ca.cost_entry_id
      LEFT JOIN batches eb ON eb.id = ce.batch_id`,
    where: sql`ce.voided_at IS NULL
       AND NOT m.given
       AND (
         ce.batch_id = m.batch_id
         OR (ce.batch_id IS NULL AND m.prev_at IS NULL)
         OR (eb.departed_at IS NOT NULL AND eb.departed_at <= m.at
             AND (m.prev_at IS NULL OR eb.departed_at > m.prev_at))
         OR (m.upto IS NOT NULL AND eb.departed_at > m.at AND eb.departed_at <= m.upto)
       )`,
  };
}

/**
 * `mx`'s columns as expressions over ONE `segs` row — the truck's clock, its
 * previous non-internal departure, whether it follows / gives back, its
 * carrier, how far forward it carries. One home, because two readers ask
 * them of the same row (#513): `mx` selects them for the listed trucks, and
 * `carriedUnsplitBills` spreads the page truck's onto the carton's other
 * rides with a window (`... FILTER (WHERE batch_id = page) OVER (PARTITION BY
 * box_id)`) instead of joining `mx` to those rides.
 */
const MX = {
  at: sql`coalesce(departed_at, now())`,
  prevAt: sql`CASE WHEN internal THEN NULL ELSE prev_nonint_at END`,
  follows: sql`(NOT internal AND NOT bears AND seg IS NOT NULL)`,
  given: sql`(NOT internal AND NOT bears AND seg IS NOT NULL AND departed_at IS NOT NULL)`,
  carrierId: sql`CASE WHEN NOT internal AND NOT bears THEN seg END`,
  upto: sql`CASE WHEN bears AND departed_at IS NOT NULL THEN seg_upto END`,
};

/**
 * The CTEs that decide, per (truck, carton), which truck carries the
 * carton's road — shared by the fence and by `batchCarriage`, which names it
 * on the screens, so the two can never disagree (#513).
 *
 * - `rides` — every ride of the member boxes (all their trucks, listed or
 *   not), with its departure, whether it is internal, whether it bears THAT
 *   carton's price (`bearsPriceSql`, by the carton's prixod warehouse), and,
 *   by windows over the box's own rides, the previous non-internal departure
 *   and the previous price-bearing trucks.
 * - `legs`/`segs` — the carton's road cut into SEGMENTS, one per
 *   price-bearing truck: the bearing ride and the non-bearing rides after it,
 *   up to the next bearing one; `seg_upto` is the segment's last departed
 *   non-bearing ride.
 * - `mx` — one row per listed (truck, carton): `follows` (this truck does
 *   not bear the price and an earlier truck did — the price and the road are
 *   that `carrier_id`'s), `given` (the part that has DEPARTED — the money
 *   moves only then), `upto` (how far forward a departed bearing truck
 *   carries), `prev_at` and `at` for «shu reysgacha».
 *
 * Windows and no joins between CTEs, on purpose: every CTE-on-CTE join was
 * estimated at one row and nested over the allocations (#1246's review).
 */
export function carriageCtesSql(list: SQL): SQL {
  return sql`
    ${riderCtesSql(list)},
    -- Where each carton's prixod was received — the one per-carton fact the
    -- price rule needs. From the candidate list (its estimate is sane) and
    -- not per ride: joined per ride the planner guessed 200 rows and walked
    -- boxes → lots → receipts by index 120k times (measured, ~0.9 s a year).
    -- Every box_rides box is a candidate, so nothing is lost.
    box_home AS (
      SELECT hb.id AS box_id, hw.country
        FROM boxes hb
        JOIN receipt_lots hl ON hl.id = hb.lot_id
        JOIN receipts hr ON hr.id = hl.receipt_id
        JOIN warehouses hw ON hw.id = hr.warehouse_id
       WHERE hb.id IN (SELECT box_id FROM rider_cand)
    ),
    rides AS (
      SELECT r.batch_id, r.box_id, rb.departed_at,
             ${internalLegSql('ro', 'rd')} AS internal,
             ${bearsPriceSql('ro', 'rd', 'rw')} AS bears,
             -- Windows over the box's own rides, strictly before this one
             -- (EXCLUDE GROUP drops the ride and its same-instant peers; a
             -- forming ride sorts last and sees every departure). A window
             -- aggregate reads its frame in the window's ORDER BY, so the
             -- array's last element is the LATEST price-bearing truck before.
             max(rb.departed_at) FILTER (WHERE NOT ${internalLegSql('ro', 'rd')}) OVER w AS prev_nonint_at,
             array_agg(r.batch_id) FILTER (WHERE ${bearsPriceSql('ro', 'rd', 'rw')}) OVER w AS prev_bear_ids
        FROM box_rides r
        JOIN box_home rw ON rw.box_id = r.box_id
        JOIN batches rb ON rb.id = r.batch_id
        JOIN warehouses ro ON ro.id = rb.origin_warehouse_id
        JOIN warehouses rd ON rd.id = rb.dest_warehouse_id
      WINDOW w AS (PARTITION BY r.box_id ORDER BY rb.departed_at
                   RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW EXCLUDE GROUP)
    ),
    -- Each ride's SEGMENT of the carton's road: a price-bearing ride starts
    -- one (itself), a non-bearing ride belongs to the bearing truck before it
    -- (its carrier), an internal leg to none.
    legs AS (
      SELECT rides.*,
             CASE WHEN bears THEN batch_id
                  WHEN NOT internal THEN prev_bear_ids[cardinality(prev_bear_ids)]
             END AS seg
        FROM rides
    ),
    -- How far forward each segment runs: its last departed non-bearing ride
    -- (answer 5a: every Uzbek leg after, until the next price-bearing truck).
    segs AS (
      SELECT legs.*,
             max(departed_at) FILTER (WHERE NOT bears AND NOT internal AND departed_at IS NOT NULL)
               OVER (PARTITION BY box_id, seg) AS seg_upto
        FROM legs
    ),
    -- Everything the fence asks about one LISTED (truck, carton) pair, on one
    -- row with no join between CTEs (joined, the planner guessed one row per
    -- CTE scan and nested loops over every allocation — measured 0.3 s → 10 s
    -- on the 120k-carton copy): the truck's clock; the carton's previous
    -- non-internal truck (none for an internal leg — the plain fence); whether
    -- this truck follows an earlier price-bearing one, and which; whether the
    -- money has moved (it departed); how far forward a bearing truck carries.
    mx AS (
      SELECT batch_id, box_id,
             ${MX.at} AS at,
             internal,
             ${MX.prevAt} AS prev_at,
             ${MX.follows} AS follows,
             ${MX.given} AS given,
             ${MX.carrierId} AS carrier_id,
             ${MX.upto} AS upto
        FROM segs
       WHERE batch_id IN (${list})
    )`;
}

/** Who carries a truck's cargo's road — `batchCarriage`. */
export interface BatchCarriage {
  /** Rider cartons of the truck. */
  riders: number;
  /**
   * Cartons whose price and road sit on an earlier truck («davomi»): the
   * truck does not bear their price and an earlier one did. Counted whether
   * or not this truck has left — the price door warns before departure too.
   */
  follows: number;
  /** The part of `follows` whose money has moved (this truck departed). */
  givenBack: number;
  /**
   * Cartons this truck carries whose road may still grow — not yet handed
   * over, lost or annulled (answer 2a: «tannarx o'sishi mumkin»).
   */
  open: number;
  /** The trucks the followers' price sits on, by code; `plate` for the printed name (`truckName`). */
  carriers: { batchId: string; code: string; plate: string | null }[];
  /**
   * The same per lot — `carriers` here are the trucks' PRINTED names
   * («TAS-012 [01A123BC]», 2026-12-10), read only to be printed in a
   * «davomi» line, never to look a truck up.
   */
  byLot: Map<string, { riders: number; follows: number; givenBack: number; carriers: string[] }>;
}

/**
 * «Davomi» — which trucks carry this truck's cargo's price and road, from the
 * fence's own CTEs (`carriageCtesSql`), so the screens say exactly what the
 * tannarx did. One grouped read for many trucks («Partiya foydasi», #432).
 */
export async function batchCarriage(batchIds: string[]): Promise<Map<string, BatchCarriage>> {
  const ids = [...new Set(batchIds)];
  if (ids.length === 0) return new Map();
  const list = uuidList(ids);
  const rows = (await db.execute(sql`
    WITH ${carriageCtesSql(list)}
    ${carriageSelectSql()}
  `)) as unknown as CarriageRow[];
  return carriageFrom(rows);
}

/** One row of `carriageSelectSql`: a (truck, lot) of the listed trucks. */
interface CarriageRow {
  batch_id: string;
  lot_id: string;
  riders: string;
  follows: string;
  given_back: string;
  open: string;
  carriers: { id: string; code: string; plate: string | null }[];
}

/** The per-(truck, lot) counts over `mx` — shared by the two readers. */
function carriageSelectSql(): SQL {
  return sql`
    SELECT m.batch_id, bx.lot_id,
           count(*) AS riders,
           count(*) FILTER (WHERE m.follows) AS follows,
           count(*) FILTER (WHERE m.given) AS given_back,
           count(*) FILTER (WHERE NOT m.follows AND bx.status NOT IN ('issued', 'lost', 'void')) AS open,
           coalesce(
             json_agg(DISTINCT jsonb_build_object('id', cb.id, 'code', cb.code, 'plate', cb.vehicle_plate))
               FILTER (WHERE cb.id IS NOT NULL),
             '[]'
           ) AS carriers
      FROM mx m
      JOIN boxes bx ON bx.id = m.box_id
      LEFT JOIN batches cb ON cb.id = m.carrier_id
     GROUP BY m.batch_id, bx.lot_id`;
}

function carriageFrom(rows: CarriageRow[]): Map<string, BatchCarriage> {
  const out = new Map<string, BatchCarriage>();
  for (const row of rows) {
    const fresh: BatchCarriage = { riders: 0, follows: 0, givenBack: 0, open: 0, carriers: [], byLot: new Map() };
    const entry = out.get(row.batch_id) ?? fresh;
    entry.riders += Number(row.riders);
    entry.follows += Number(row.follows);
    entry.givenBack += Number(row.given_back);
    entry.open += Number(row.open);
    for (const carrier of row.carriers) {
      if (!entry.carriers.some((known) => known.batchId === carrier.id)) {
        entry.carriers.push({ batchId: carrier.id, code: carrier.code, plate: carrier.plate ?? null });
      }
    }
    entry.byLot.set(row.lot_id, {
      riders: Number(row.riders),
      follows: Number(row.follows),
      givenBack: Number(row.given_back),
      // Sorted by CODE, then printed — the order a truck's name does not change.
      carriers: [...row.carriers]
        .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
        .map((carrier) => truckName(carrier.code, carrier.plate ?? null)),
    });
    out.set(row.batch_id, entry);
  }
  for (const entry of out.values()) entry.carriers.sort((a, b) => a.code.localeCompare(b.code));
  return out;
}

const uuidList = (ids: string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/** One truck's `batchCarriage`, memoised per request (the card and its tabs). */
export const batchCarriageOf = cache(async function batchCarriageOf(batchId: string): Promise<BatchCarriage> {
  return (
    (await batchCarriage([batchId])).get(batchId) ?? {
      riders: 0,
      follows: 0,
      givenBack: 0,
      open: 0,
      carriers: [],
      byLot: new Map(),
    }
  );
});

/** One lot's share of what the cargo cost us, as it stands on one truck. */
export interface LotLandedCost {
  lotId: string;
  /** End to end: this trip plus everything the cargo brought with it. */
  totalUsd: number;
  /** What THIS trip added. */
  batchUsd: number;
  /**
   * What the Uzbek legs AFTER this truck added — «keyingi yo'l» (owner,
   * 2026-09-30): this truck bears the carton's price, so it carries its whole
   * road. `totalUsd − batchUsd − laterUsd` is «shu reysgacha».
   */
  laterUsd: number;
}

/**
 * The tannarx per LOT (owner, 2026-09-24: «partiya ichidagi tovarlar
 * bo'yicha ko'rsatsin»). Exact, not apportioned: the engine already split
 * every entry down to the box, so grouping the same allocations by the box's
 * lot is a re-sum — `batchLandedCostByClient`'s question with a finer
 * GROUP BY and the same «shu reysgacha» fence.
 *
 * One truck's slice of `batchLandedCostTotals`, so «Partiya moliyasi» and
 * «Partiya foydasi» are one query and cannot drift apart (owner's R2a,
 * 2026-09-24: «bitta mashina bitta foyda»).
 */
export const batchLandedCostByLot = cache(async function batchLandedCostByLot(batchId: string): Promise<Map<string, LotLandedCost>> {
  return (await batchLandedCostTotals([batchId])).get(batchId) ?? new Map();
});

/**
 * `batchLandedCostByLot` for MANY trucks at once — per truck, per lot — so
 * the profit report reads every truck of a period in ONE grouped query and
 * not one per row (#432: a list's length is the business growing). The
 * members, the clock and the fence are `landedAllocationsSql`'s.
 */
export async function batchLandedCostTotals(
  batchIds: string[],
): Promise<Map<string, Map<string, LotLandedCost>>> {
  const ids = [...new Set(batchIds)];
  if (ids.length === 0) return new Map();
  const landed = landedAllocationsSql(uuidList(ids));
  const rows = (await db.execute(sql`
    WITH ${landed.with}
    ${landedSelectSql(landed)}
  `)) as unknown as LandedRow[];
  return landedFrom(rows);
}

/** One row of `landedSelectSql`: a (truck, lot) of the listed trucks. */
interface LandedRow {
  batch_id: string;
  lot_id: string;
  total_usd: string;
  batch_usd: string;
  later_usd: string;
}

function landedSelectSql(landed: { joins: SQL; where: SQL }): SQL {
  return sql`
    SELECT m.batch_id, bx.lot_id,
           coalesce(sum(ca.amount_usd), 0) AS total_usd,
           coalesce(sum(ca.amount_usd) FILTER (WHERE ce.batch_id = m.batch_id), 0) AS batch_usd,
           coalesce(sum(ca.amount_usd) FILTER (WHERE m.upto IS NOT NULL AND eb.departed_at > m.at), 0) AS later_usd
      ${landed.joins}
     WHERE ${landed.where}
     GROUP BY m.batch_id, bx.lot_id`;
}

function landedFrom(rows: LandedRow[]): Map<string, Map<string, LotLandedCost>> {
  const out = new Map<string, Map<string, LotLandedCost>>();
  for (const row of rows) {
    const byLot = out.get(row.batch_id) ?? new Map<string, LotLandedCost>();
    byLot.set(row.lot_id, {
      lotId: row.lot_id,
      totalUsd: Math.round(Number(row.total_usd) * 100) / 100,
      batchUsd: Math.round(Number(row.batch_usd) * 100) / 100,
      laterUsd: Math.round(Number(row.later_usd) * 100) / 100,
    });
    out.set(row.batch_id, byLot);
  }
  return out;
}

/**
 * Cost entries touching this truck that have NO dollar figure yet — no FX
 * rate for their currency and date. The engine allocates nothing for them
 * (an allocation carries a USD amount or does not exist), so every tannarx
 * on the truck reads lower than it is, silently. The screen names the count.
 */
export async function unconvertedCostCount(batchId: string, receiptIds: string[]): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(costEntries)
    .where(
      and(
        isNull(costEntries.voidedAt),
        isNull(costEntries.amountUsd),
        receiptIds.length
          ? sql`(${costEntries.batchId} = ${batchId} OR ${inArray(costEntries.receiptId, receiptIds)})`
          : eq(costEntries.batchId, batchId),
      ),
    );
  return Number(row?.n ?? 0);
}

/**
 * Live cost entries attributed to this truck — its own batch-scope bills and
 * the grid's stamped prixod cells. The «rasxodini yozmading» warning (owner,
 * 2026-09-24) reads zero here; `costMissingBatches` asks the same question.
 */
export const batchCostEntryCount = cache(async function batchCostEntryCount(batchId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(costEntries)
    .where(and(eq(costEntries.batchId, batchId), isNull(costEntries.voidedAt)));
  return Number(row?.n ?? 0);
});

/** The cost entries a card lists: the target they hang on. */
export type CostTarget =
  | { batchId: string }
  | { receiptId: string }
  | { pickupId: string }
  | { crateId: string };

/** One cost row as every cost card draws it. */
export interface CostRow {
  entry: typeof costEntries.$inferSelect;
  typeName: string;
  clientCode: string | null;
  partnerName: string | null;
  partnerIsStaff: boolean;
  accountName: string | null;
  /** The bill sits on at least one box (a held freight bill does not). */
  hasShare: boolean;
}

/** What colleagues wrote on the same target: how many, and of which types — never a sum. */
export interface OthersEntered {
  count: number;
  types: string[];
}

function costTargetWhere(target: CostTarget): SQL {
  // A truck's own sheet is what carries its stamp: the batch-scope bills
  // AND the grid's receipt-scope cells typed on it (round 69's attribution).
  if ('batchId' in target) return eq(costEntries.batchId, target.batchId);
  if ('receiptId' in target) return eq(costEntries.receiptId, target.receiptId);
  if ('pickupId' in target) return eq(costEntries.pickupId, target.pickupId);
  return eq(costEntries.crateId, target.crateId);
}

/**
 * The live cost entries on one batch / receipt / pickup / crate — the ONE
 * reader the four cost cards list from (Q19 D1, owner 2026-09-25, «19 a»).
 * `sight` is REQUIRED: the VED reads only the entries he typed, because
 * everybody's entries beside the truck's kg/m³ ARE the tannarx one division
 * away (#791). What colleagues wrote on the same target comes back as a
 * count and its TYPE names — so he sees that «Rastamojka» is already there
 * and does not type the bill a second time, without reading its amount.
 * Index-served by the targets' own indexes; `others` is skipped when the
 * sight is unrestricted.
 */
export async function costEntriesFor(
  target: CostTarget,
  sight: CostSight,
): Promise<{ entries: CostRow[]; others: OthersEntered }> {
  const where = and(costTargetWhere(target), isNull(costEntries.voidedAt));
  const entries = await db
    .select({
      entry: costEntries,
      typeName: costTypes.name,
      clientCode: clients.clientCode,
      partnerName: partners.name,
      // Whether the payer is a colleague's own pocket (M3a): the cards name
      // it only to the staff-money readers (`payerView`, partners/staff.ts).
      partnerIsStaff: sql<boolean>`coalesce(${staffPartnerSql()}, false)`,
      accountName: moneyAccounts.name,
      // Does the bill sit on ANY box? An expression, no join to a new table
      // (docs/YOLKIRA-TAQSIMOT.md §6.3.2): a held freight bill, or one whose
      // base is empty, reads false and the row says so.
      hasShare: sql<boolean>`EXISTS (SELECT 1 FROM cost_allocations ca WHERE ca.cost_entry_id = ${costEntries}.id)`,
    })
    .from(costEntries)
    .innerJoin(costTypes, eq(costEntries.costTypeId, costTypes.id))
    .leftJoin(clients, eq(costEntries.clientId, clients.id))
    .leftJoin(partners, eq(costEntries.partnerId, partners.id))
    .leftJoin(partnerTypes, eq(partners.typeId, partnerTypes.id))
    .leftJoin(moneyAccounts, eq(costEntries.accountId, moneyAccounts.id))
    .where(sight.ownOnly ? and(where, eq(costEntries.enteredBy, sight.ownOnly)) : where)
    .orderBy(asc(costEntries.createdAt));
  if (!sight.ownOnly) return { entries, others: { count: 0, types: [] } };
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      types: sql<string[] | null>`array_agg(DISTINCT ${costTypes.name} ORDER BY ${costTypes.name})`,
    })
    .from(costEntries)
    .innerJoin(costTypes, eq(costEntries.costTypeId, costTypes.id))
    .where(and(where, ne(costEntries.enteredBy, sight.ownOnly)));
  return { entries, others: { count: Number(row?.count ?? 0), types: row?.types ?? [] } };
}

/**
 * A truck's own bills (its batch-scope bills and the grid cells stamped with
 * it — the Xarajatlar list's target) that sit on no box, under the reader's
 * sight: how many, and their dollars. One read for the Σ suffix, the card's
 * todo and the pricing page's ⚠, memoised per request (the card renders
 * around every tab).
 */
export const unsplitOnTruck = cache(async function unsplitOnTruck(
  batchId: string,
  sight: CostSight,
): Promise<{ count: number; usd: number }> {
  const [row] = await db
    .select({
      n: sql<number>`count(*)::int`,
      usd: sql<string>`coalesce(sum(${costEntries.amountUsd}), 0)`,
    })
    .from(costEntries)
    .where(
      and(
        eq(costEntries.batchId, batchId),
        noShareSql(sql`${costEntries}`),
        sight.ownOnly ? eq(costEntries.enteredBy, sight.ownOnly) : undefined,
      ),
    );
  return { count: Number(row?.n ?? 0), usd: Math.round(Number(row?.usd ?? 0) * 100) / 100 };
});

/**
 * Trucks that have NOT left and hold money on no box (review of the round):
 * «Partiya foydasi» lists departed trucks only, so the «bo'linmagan» list the
 * Balans and the attention row lead to names these beside its table — a held
 * bill typed while the truck was still forming (514 of 2,624 truck bills on
 * the shaped copy were) was otherwise a sentence pointing at an empty page.
 * The same target as the truck's own list (`batch_id`, so a stamped grid cell
 * counts) and the same fragment as every other «no share» surface.
 */
export async function unsplitOnFormingTrucks(): Promise<
  {
    batchId: string;
    code: string;
    /** The truck's plate, printed beside its code (`truckName`, 2026-12-10). */
    plate: string | null;
    originWarehouseId: string;
    destWarehouseId: string;
    count: number;
    usd: number;
  }[]
> {
  const rows = (await db.execute(sql`
    SELECT b.id, b.code, b.vehicle_plate, b.origin_warehouse_id, b.dest_warehouse_id,
           count(*)::int AS n, coalesce(sum(ce.amount_usd), 0) AS usd
      FROM cost_entries ce
      JOIN batches b ON b.id = ce.batch_id
     WHERE b.departed_at IS NULL AND b.status <> 'cancelled' AND ${noShareSql(sql`ce`)}
     GROUP BY b.id, b.code, b.vehicle_plate, b.origin_warehouse_id, b.dest_warehouse_id, b.created_at
     ORDER BY b.created_at, b.code`)) as unknown as {
    id: string;
    code: string;
    vehicle_plate: string | null;
    origin_warehouse_id: string;
    dest_warehouse_id: string;
    n: number;
    usd: string;
  }[];
  return [...rows].map((r) => ({
    batchId: r.id,
    code: r.code,
    plate: r.vehicle_plate,
    originWarehouseId: r.origin_warehouse_id,
    destWarehouseId: r.dest_warehouse_id,
    count: Number(r.n),
    usd: Math.round(Number(r.usd) * 100) / 100,
  }));
}

/**
 * The HELD yo'lkira bills (`heldFreightSql`) on the trucks a set of boxes
 * RODE — for a reader that must say a held bill there is missing from its
 * cost: the deal card's profit (a held bill has no allocation, so a profit
 * summed from allocations is silently higher by this truck's share,
 * docs/YOLKIRA-TAQSIMOT.md §6.3). The rides are the bill's own base rule
 * (`riderRowsSql`, non-void boxes): a carton that rode without a load scan
 * counts, one found back at the origin does not, and a truck it is only
 * PLANNED on counts only while it is the live pointer — the pool's base. One
 * row per truck, the WHOLE bill — an upper bound on the share: which part
 * would land on these cartons cannot be known until it splits.
 */
export async function heldFreightRiddenBy(boxIds: SQL): Promise<
  {
    batchId: string;
    code: string;
    /** The truck's plate, printed beside its code (`truckName`, 2026-12-10). */
    plate: string | null;
    originWarehouseId: string;
    destWarehouseId: string;
    count: number;
    usd: number;
  }[]
> {
  const rows = (await db.execute(sql`
    SELECT b.id, b.code, b.vehicle_plate, b.origin_warehouse_id, b.dest_warehouse_id,
           count(*)::int AS n, coalesce(sum(ce.amount_usd), 0) AS usd
      FROM cost_entries ce
      JOIN batches b ON b.id = ce.batch_id
     WHERE ce.batch_id IN (
             SELECT rr.batch_id FROM (${riderRowsSql({ boxes: boxIds })}) rr
               JOIN boxes rb ON rb.id = rr.box_id AND rb.status <> 'void'
           )
       AND ${heldFreightSql(sql`ce`)}
     GROUP BY b.id, b.code, b.vehicle_plate, b.origin_warehouse_id, b.dest_warehouse_id
     ORDER BY b.code`)) as unknown as {
    id: string;
    code: string;
    vehicle_plate: string | null;
    origin_warehouse_id: string;
    dest_warehouse_id: string;
    n: number;
    usd: string;
  }[];
  return [...rows].map((r) => ({
    batchId: r.id,
    code: r.code,
    plate: r.vehicle_plate,
    originWarehouseId: r.origin_warehouse_id,
    destWarehouseId: r.dest_warehouse_id,
    count: Number(r.n),
    usd: Math.round(Number(r.usd) * 100) / 100,
  }));
}

/**
 * «Bo'linmagan xarajat» — the truck card's todo (docs/YOLKIRA-TAQSIMOT.md
 * §6.3.4). `sight` is REQUIRED (#790 — an optional sight fails open): the VED
 * (`ownOnly`) is told about his OWN held bills, which the tab shows him and
 * he can re-base, and never about a colleague's, which the tab would show him
 * only as «🔒 N ta boshqa xarajat» (#420's dead end).
 */
export async function unsplitCountFor(batchId: string, sight: CostSight): Promise<number> {
  return (await unsplitOnTruck(batchId, sight)).count;
}

/** One truck whose bills feed THIS truck's tannarx and sit on no box (`carriedUnsplitBills`). */
export interface CarriedUnsplit {
  /** The feeding truck. */
  batchId: string;
  code: string;
  /** Its plate, printed beside the code (`truckName`, 2026-12-10). */
  plate: string | null;
  /** Its two ends — the card door (`mayOpenBatchCard`) a link to its Xarajatlar tab asks. */
  originWarehouseId: string;
  destWarehouseId: string;
  /** «shu reysgacha» (an earlier leg) or «keyingi yo'l» (a later one) — the fence's own two clauses. */
  leg: 'prev' | 'later';
  /** Σ of its no-share bills' dollars; null when none of them has dollars yet (no rate). */
  usd: number | null;
  /** Of its bills, how many have no dollar figure at all. */
  unconverted: number;
  /** The clients of THIS truck whose cartons rode it on that leg. */
  clientIds: string[];
}

/**
 * The bills on the cargo's OTHER legs whose money silently leaves this
 * truck's tannarx (docs/YOLKIRA-TAQSIMOT.md §6.3.5, SP-1). The page's cost is
 * landed cost over the whole road (`landedAllocationsSql`): «shu reysgacha»
 * is an earlier internal leg's ALLOCATIONS, «keyingi yo'l» a later
 * non-bearing leg's. A held freight bill — or one with no rate yet — has no
 * allocation, so the prev/later lines just shrink and nothing says why.
 *
 * Built on the fence's OWN CTEs (`carriageCtesSql`'s `rides` and `segs`)
 * and `mx`'s own columns (`MX`), with its two windows verbatim, so the
 * warning and the tannarx cannot disagree (#513). Found through the cartons'
 * RIDES, not through allocations — a held bill has none to join through. A
 * pair the truck GIVES back (`given`) carries nothing here, so its other legs
 * are not this page's to name. A direct bill counts only on a page that
 * carries its own client's cartons from that leg — bill by bill, so the
 * dollars, the no-rate count and the clients all say the same.
 *
 * Only the feeding trucks' batch-scope bills: a stamped grid cell is a
 * receipt's money, already counted by `unconvertedCostCount` over this
 * truck's prixods.
 */
export async function carriedUnsplitBills(batchId: string): Promise<CarriedUnsplit[]> {
  const rows = (await db.execute(carriedUnsplitSql(batchId))) as unknown as CarriedUnsplitRow[];
  // The feeding trucks' plates in a read of their own, by id — never a column
  // of `carriedUnsplitSql`, whose rows are held to the shipped statement's row
  // for row by the differential test. Almost always no rows, so no read.
  const plates =
    rows.length === 0
      ? new Map<string, string | null>()
      : new Map(
          (
            await db
              .select({ id: batches.id, plate: batches.vehiclePlate })
              .from(batches)
              .where(inArray(batches.id, [...new Set(rows.map((row) => row.batch_id))]))
          ).map((row) => [row.id, row.plate]),
        );
  return rows.map((row) => ({
    batchId: row.batch_id,
    code: row.code,
    plate: plates.get(row.batch_id) ?? null,
    originWarehouseId: row.origin_warehouse_id,
    destWarehouseId: row.dest_warehouse_id,
    leg: row.leg,
    usd: row.usd === null ? null : Math.round(Number(row.usd) * 100) / 100,
    unconverted: Number(row.unconverted),
    clientIds: [...row.client_ids].sort(),
  }));
}

/** One row of `carriedUnsplitSql`, as postgres answers it. */
export interface CarriedUnsplitRow {
  batch_id: string;
  code: string;
  origin_warehouse_id: string;
  dest_warehouse_id: string;
  usd: string | null;
  unconverted: number;
  leg: 'prev' | 'later';
  client_ids: string[];
}

/**
 * `carriedUnsplitBills`' one statement — exported so its differential test
 * and EXPLAIN read the statement the page runs.
 *
 * LINEAR in the truck's cartons whatever the feeding trucks hold: every step
 * on the carton grain is a scan or a window, and nothing on that grain joins
 * one CTE to another. Pairing `mx` (one row per carton of this truck) with the
 * held trucks' rides on box_id — both CTEs, both estimated at one row — was a
 * nested loop of |cartons| × |rides|: measured on the 120k-carton copy, a
 * 2,000-carton hub fed by 20 legs that each hold a bill (a Yiwu → Kashgar
 * leg whose CNY bill has no rate yet holds one) took seconds (#1246's shape,
 * a third time in this fence).
 */
export function carriedUnsplitSql(batchId: string): SQL {
  const page = sql`${batchId}::uuid`;
  return sql`
    WITH ${carriageCtesSql(page)},
    -- The OTHER trucks the cargo rode that hold such a bill — almost always
    -- none, which is why it is asked FIRST: the cartons' rides are read below
    -- only for these trucks.
    -- One row per PART of a feeding truck's money: a direct bill was only
    -- ever its OWN client's money — missing from that client's tannarx alone
    -- — so each client's direct bills are a part of their own (own_client),
    -- and every other bill is one part for everybody aboard.
    held AS (
      SELECT ce.batch_id,
             ce.allocation_basis = 'direct_to_client' AS direct,
             CASE WHEN ce.allocation_basis = 'direct_to_client' THEN ce.client_id END AS own_client,
             sum(ce.amount_usd) AS usd,
             count(*) FILTER (WHERE ce.amount_usd IS NULL)::int AS unconverted
        FROM cost_entries ce
       WHERE ce.batch_id IN (SELECT DISTINCT r.batch_id FROM rides r WHERE r.batch_id <> ${page} AND r.departed_at IS NOT NULL)
         AND ce.scope = 'batch'
         AND (${noShareSql(sql`ce`)} OR (ce.voided_at IS NULL AND ce.amount_usd IS NULL))
       GROUP BY ce.batch_id,
                ce.allocation_basis = 'direct_to_client',
                CASE WHEN ce.allocation_basis = 'direct_to_client' THEN ce.client_id END
    ),
    -- Every ride of a carton of THIS truck on a truck that holds such a bill,
    -- with THIS truck's own mx columns for that carton beside it: spread
    -- from the carton's ride on this truck (a carton rides a truck once —
    -- box_rides is a UNION) by a window over the carton's rides, so the
    -- fence's windows are asked of ONE row. A candidate carton that does not
    -- ride this truck (found back, annulled) spreads NULL and names nothing. The
    -- rides of the other trucks are dropped before the window, so a page
    -- whose feeding trucks hold nothing sorts its own cartons and no more.
    beside AS (
      SELECT batch_id, box_id, departed_at,
             max(${MX.at}) FILTER (WHERE batch_id = ${page}) OVER pw AS m_at,
             max(${MX.prevAt}) FILTER (WHERE batch_id = ${page}) OVER pw AS m_prev_at,
             bool_or(${MX.given}) FILTER (WHERE batch_id = ${page}) OVER pw AS m_given,
             max(${MX.upto}) FILTER (WHERE batch_id = ${page}) OVER pw AS m_upto
        FROM segs
       WHERE batch_id = ${page} OR batch_id IN (SELECT batch_id FROM held)
      WINDOW pw AS (PARTITION BY box_id)
    ),
    -- The held rides inside the fence's two windows (landedAllocationsSql,
    -- verbatim): «shu reysgacha» and «keyingi yo'l».
    fed AS (
      SELECT b.batch_id AS feed_id, b.box_id,
             CASE WHEN b.departed_at <= b.m_at THEN 'prev' ELSE 'later' END AS leg
        FROM beside b
       WHERE b.batch_id <> ${page}
         AND NOT b.m_given
         AND b.departed_at IS NOT NULL
         AND (
           (b.departed_at <= b.m_at AND (b.m_prev_at IS NULL OR b.departed_at > b.m_prev_at))
           OR (b.m_upto IS NOT NULL AND b.departed_at > b.m_at AND b.departed_at <= b.m_upto)
         )
    ),
    -- Whose cartons of THIS truck rode each feeding truck, and on which leg:
    -- one row per (feeding truck, client), so the cartons are read ONCE
    -- however many parts a feeding truck holds (joined part by part, they
    -- were read once per part — measured, twice the time with two).
    rode AS MATERIALIZED (
      SELECT f.feed_id, rc.client_id, min(f.leg) AS leg
        FROM fed f
        JOIN boxes fbx ON fbx.id = f.box_id
        JOIN receipt_lots rl ON rl.id = fbx.lot_id
        JOIN receipts rc ON rc.id = rl.receipt_id
       GROUP BY f.feed_id, rc.client_id
    ),
    -- The parts THIS truck's cargo carries: the truck-wide one when any of
    -- its cartons rode the feeding truck on that leg, a direct one only when
    -- its OWN client's carton did. Judged per part, never per truck: beside
    -- a held bill — or another client's direct one — a fee for a client who
    -- is not aboard is not this page's money (review of the tests: judged
    -- per truck, it was added to the dollars and the no-rate count).
    part AS (
      SELECT h.batch_id, h.usd, h.unconverted, min(r.leg) AS leg,
             array_agg(r.client_id) FILTER (
               WHERE r.client_id IS NOT NULL AND (NOT h.direct OR r.client_id = h.own_client)
             ) AS client_ids
        FROM held h
        JOIN rode r ON r.feed_id = h.batch_id
       GROUP BY h.batch_id, h.direct, h.own_client, h.usd, h.unconverted
      HAVING NOT h.direct OR bool_or(r.client_id = h.own_client)
    )
    SELECT p.batch_id, fb.code, fb.origin_warehouse_id, fb.dest_warehouse_id,
           sum(p.usd) AS usd, sum(p.unconverted)::int AS unconverted, min(p.leg) AS leg,
           coalesce((SELECT array_agg(DISTINCT c) FROM part q, unnest(q.client_ids) AS c WHERE q.batch_id = p.batch_id), '{}')
             AS client_ids
      FROM part p
      JOIN batches fb ON fb.id = p.batch_id
     GROUP BY p.batch_id, fb.code, fb.origin_warehouse_id, fb.dest_warehouse_id, fb.departed_at
     ORDER BY fb.departed_at, fb.code
  `;
}

/**
 * Batch cost sheet: entries + totals + unit costs per kg / m³.
 *
 * For an own-only sight (the VED, Q19) the truck's total and both per-unit
 * figures are NULL — typed `number | null`, so a card that forgets the
 * branch is a compile error rather than a leak: the sum of a list the reader
 * only half sees would be a wrong number, and the whole of it is the
 * tannarx per kilo he may not read (#791).
 */
export const batchCostSheet = cache(async function batchCostSheet(batchId: string, sight: CostSight) {
  const whole = sight.ownOnly === null;
  // The per-unit costs divide by what the freight was split over — the
  // truck's riders (a carton found back at the origin never rode, one
  // scanned off without a load scan did; a void box is not cargo).
  const [{ entries, others }, loads, unsplit] = await Promise.all([
    costEntriesFor({ batchId }, sight),
    riderLoad([batchId]),
    whole ? unsplitOnTruck(batchId, sight) : Promise.resolve(null),
  ]);
  const load = loads.get(batchId);

  const totalUsd = entries.reduce((a, e) => a + Number(e.entry.amountUsd ?? 0), 0);
  const kg = load?.kg ?? 0;
  const m3 = load?.m3 ?? 0;
  return {
    entries,
    others,
    totalUsd: whole ? Math.round(totalUsd * 100) / 100 : null,
    /**
     * The part of `totalUsd` that sits on no box (`noShareSql` — a held
     * freight bill, an empty base), so the Σ line and the cargo's tannarx
     * disagree in WORDS instead of silently (docs/YOLKIRA-TAQSIMOT.md §6.3.3).
     * Whole sight only, like the total it is a part of.
     */
    unsplitUsd: unsplit ? unsplit.usd : null,
    unconverted: entries.filter((e) => e.entry.amountUsd === null).length,
    boxCount: Number(load?.boxCount ?? 0),
    kg: Math.round(kg * 10) / 10,
    m3: Math.round(m3 * 1000) / 1000,
    usdPerKg: whole && kg > 0 ? Math.round((totalUsd / kg) * 1000) / 1000 : null,
    usdPerM3: whole && m3 > 0 ? Math.round((totalUsd / m3) * 100) / 100 : null,
  };
});

// ---------------------------------------------------------------------------
// The receipt-cost grid (round 29) — the accountant's Excel, kept
//
// Her sheet had a row per prixod and a column per expense: rastamojka,
// firma uslugasi, yo'lkira, sertifikat, jami. Entering those one form at a
// time is why «rastamojkani yozishga uspet qilmayman». The grid puts the
// same table on the batch card; one save turns every filled cell into an
// ordinary receipt-scope cost entry — audited, FX-converted and allocated
// by the same engine as everything else, so the landed cost cannot tell a
// grid entry from a form entry.
// ---------------------------------------------------------------------------

export interface BatchReceiptRow {
  receiptId: string;
  number: string | null;
  clientCode: string | null;
  clientName: string | null;
  boxCount: number;
  kg: number;
  m3: number;
}

/** The batch's receipts, one grid row each — its riders, the same ground
 * truth as the cost engine itself: a grid cell splits over exactly these
 * boxes of the prixod (U18), so the row must count exactly them. */
export async function batchReceiptRows(batchId: string): Promise<BatchReceiptRow[]> {
  const rows = await db
    .select({
      receiptId: receipts.id,
      number: receipts.number,
      clientCode: clients.clientCode,
      clientName: clients.name,
      boxCount: sql<number>`count(distinct ${boxes.id})`,
      kg: sql<string>`coalesce(sum(${receiptLots.totalWeightKg} / ${receiptLots.boxCount}), 0)`,
      m3: sql<string>`coalesce(sum(${receiptLots.totalVolumeM3} / ${receiptLots.boxCount}), 0)`,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    // An annulled box keeps its `batch_departed` row for ever: without the
    // status clause its prixod stayed on the grid and took a customs cell
    // whose allocation pool is empty.
    .where(and(riderFilter(batchId), ne(boxes.status, 'void')))
    .groupBy(receipts.id, receipts.number, clients.clientCode, clients.name)
    .orderBy(asc(clients.clientCode), asc(receipts.number));
  return rows.map((row) => ({
    receiptId: row.receiptId,
    number: row.number,
    clientCode: row.clientCode,
    clientName: row.clientName,
    boxCount: Number(row.boxCount),
    kg: Math.round(Number(row.kg) * 10) / 10,
    m3: Math.round(Number(row.m3) * 1000) / 1000,
  }));
}

/** One grid cell's hint: everything on the prixod, and this truck's part of it. */
export interface GridCellWritten {
  usd: number;
  unconverted: boolean;
  /**
   * The part typed on THIS truck's grid (the entry's batch stamp, round 69).
   * A prixod split over two trucks carries both trucks' bills, and the
   * second truck must not read «already paid» off the first one's customs;
   * whatever is not stamped here — the other truck, the receipt card, the
   * wizard — is still printed beside it, because it may be the same bill.
   */
  hereUsd: number;
  /**
   * A colleague wrote on this cell, for an own-only reader (Q19 D1): the
   * three figures above are then the reader's OWN, and this says that more
   * is there without saying how much. Always false for everybody else.
   */
  others: boolean;
}

/**
 * What is ALREADY written per receipt per type (USD, non-void) — shown under
 * the grid's inputs so a second session never double-enters blind. Keyed
 * `receiptId:costTypeId`.
 */
export async function receiptCostMatrix(
  receiptIds: string[],
  batchId: string,
  // REQUIRED (Q19 D1): an own-only reader's cells carry their OWN sums.
  sight: CostSight,
): Promise<Map<string, GridCellWritten>> {
  if (receiptIds.length === 0) return new Map();
  // The reader's own rows, or every row. A bound parameter, never a raw
  // fragment built from the id (#156's family).
  const mine = sight.ownOnly ? sql`${costEntries.enteredBy} = ${sight.ownOnly}` : sql`true`;
  const theirs = sight.ownOnly ? sql`${costEntries.enteredBy} <> ${sight.ownOnly}` : sql`false`;
  const rows = await db
    .select({
      receiptId: costEntries.receiptId,
      costTypeId: costEntries.costTypeId,
      usd: sql<string>`coalesce(sum(${costEntries.amountUsd}) FILTER (WHERE ${mine}), 0)`,
      hereUsd: sql<string>`coalesce(sum(${costEntries.amountUsd}) FILTER (WHERE ${costEntries.batchId} = ${batchId} AND ${mine}), 0)`,
      // A cell whose entry has no FX rate yet summed to «$0» — exactly the
      // face an EMPTY cell wears, on the hint whose whole job is stopping a
      // second session from double-entering blind (#86: unconverted money is
      // flagged, never silently zero).
      unconverted: sql<number>`count(*) FILTER (WHERE ${costEntries.amountUsd} IS NULL AND ${mine})`,
      // A colleague's entry on THIS truck — the cell's own grain, like
      // `hereUsd` and the empty-column filter. Counted over every truck, a
      // prixod's customs typed on truck A lit «✍ boshqa hodim yozgan» in
      // truck B's cell and hid B's column as «filled» (review of the VED unit).
      others: sql<number>`count(*) FILTER (WHERE ${theirs} AND ${costEntries.batchId} = ${batchId})`,
    })
    .from(costEntries)
    .where(
      and(
        eq(costEntries.scope, 'receipt'),
        inArray(costEntries.receiptId, receiptIds),
        isNull(costEntries.voidedAt),
      ),
    )
    .groupBy(costEntries.receiptId, costEntries.costTypeId);
  return new Map(
    rows.map((row) => [
      `${row.receiptId}:${row.costTypeId}`,
      {
        usd: Math.round(Number(row.usd) * 100) / 100,
        unconverted: Number(row.unconverted) > 0,
        hereUsd: Math.round(Number(row.hereUsd) * 100) / 100,
        others: Number(row.others) > 0,
      },
    ]),
  );
}

/**
 * The truck's own BATCH-scope costs per type (non-void, USD). They cover
 * every prixod aboard and so appear in no grid cell: a truck whose customs
 * was entered once on the batch card showed an empty «Rastamojka» column,
 * which is an invitation to type the same bill a second time per prixod.
 * An own-only reader (Q19 D1) gets his own sum and a flag for the rest.
 */
export async function batchScopeCostByType(
  batchId: string,
  sight: CostSight,
): Promise<Map<string, { usd: number; others: boolean }>> {
  const mine = sight.ownOnly ? sql`${costEntries.enteredBy} = ${sight.ownOnly}` : sql`true`;
  const theirs = sight.ownOnly ? sql`${costEntries.enteredBy} <> ${sight.ownOnly}` : sql`false`;
  const rows = await db
    .select({
      costTypeId: costEntries.costTypeId,
      usd: sql<string>`coalesce(sum(${costEntries.amountUsd}) FILTER (WHERE ${mine}), 0)`,
      others: sql<number>`count(*) FILTER (WHERE ${theirs})`,
    })
    .from(costEntries)
    .where(
      and(
        eq(costEntries.scope, 'batch'),
        eq(costEntries.batchId, batchId),
        isNull(costEntries.voidedAt),
      ),
    )
    .groupBy(costEntries.costTypeId);
  return new Map(
    rows.map((row) => [
      row.costTypeId,
      { usd: Math.round(Number(row.usd) * 100) / 100, others: Number(row.others) > 0 },
    ]),
  );
}

export const receiptCostGridSchema = z.object({
  batchId: z.string().uuid(),
  currency: z.string().trim().length(3).toUpperCase(),
  costDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /**
   * Who settled the whole sheet, when it was not us. One payer per save on
   * purpose — the accountant's Excel is «shu ustunlarni falon firma to'ladi»,
   * and per-cell payers would be twenty pickers on a phone. Without this the
   * grid was the ONE cost door with no payer (round 39 gave the single form
   * one), so partner-settled customs typed here landed as our own cash out
   * and the firm's ledger never heard of it.
   */
  partnerId: z.string().uuid().optional().or(z.literal('')),
  /**
   * Or the kassa the whole sheet was paid from (0101) — one per save, like
   * the payer. The grid has ONE currency select, so the kassa must speak it:
   * a per-cell amount in another currency is twenty more boxes on a phone.
   */
  accountId: z.string().uuid().optional().or(z.literal('')),
  cells: z
    .array(
      z.object({
        receiptId: z.string().uuid(),
        costTypeId: z.string().uuid(),
        amount: nativeAmount(),
      }),
    )
    .min(1)
    .max(500),
});
export type ReceiptCostGridInput = z.infer<typeof receiptCostGridSchema>;

/**
 * One save, many entries. Every cell must name a receipt that is actually ON
 * this batch — the grid only offers those, but a stale tab or a hand-built
 * request must not be able to hang somebody else's prixod with our customs
 * bill, so the membership is re-proved here, not trusted from the form.
 */
export interface GridSaveResult {
  /** `receiptId:costTypeId` of every cell that became a cost entry. */
  saved: string[];
  /** Why the save stopped part-way; null when every cell landed. */
  error: string | null;
}

export async function addReceiptCostsBulk(
  input: ReceiptCostGridInput,
  ctx: AuditContext,
  opts: {
    /**
     * Asked after every refusal below and before the first cell is written
     * (SARFLAR §8.2): the action's twin check, which throws to stop the save
     * whole. It answers the twins the person acknowledged, which ride into
     * every cell's create audit. A hook and not an import — the twin rule
     * reads this module, and a door rule about the READER does not belong to
     * the engine.
     */
    beforeWrite?: () => Promise<string[] | undefined>;
  } = {},
): Promise<GridSaveResult> {
  // The sheet shares ONE date, so #995's rule (U21) is asked once, first —
  // per cell it would stop the save on cell 1 with a bare code.
  if (input.costDate > latestTxDate()) throw new CostError('future_date');
  const allowed = new Set((await batchReceiptRows(input.batchId)).map((row) => row.receiptId));
  for (const cell of input.cells) {
    if (!allowed.has(cell.receiptId)) throw new CostError('receipt_not_on_batch');
  }
  // Refused BEFORE the first cell, or a mismatched kassa would stop the save
  // part-way with half the sheet written.
  if (input.partnerId && input.accountId) throw new CostError('payer_conflict');
  if (input.accountId && (await assertTill(input.accountId)).currency !== input.currency) {
    throw new CostError('account_currency_mismatch');
  }
  // ONE currency too, so the dollar ceiling (U44) is asked of every cell
  // before the first is written — per cell it would stop the save part-way.
  const sheetRate = await rateFor(input.currency, input.costDate);
  if (sheetRate !== null && input.cells.some((cell) => exceedsRowUsd(cell.amount * sheetRate))) {
    throw new CostError('amount_too_large');
  }
  const twinAck = opts.beforeWrite ? await opts.beforeWrite() : undefined;
  // Each cell is its own `addCostEntry` — the engine cannot tell grid from
  // form (#398) and that is worth keeping — so a failure part-way leaves the
  // earlier cells saved. The answer NAMES them: the screen clears exactly
  // those and keeps the rest typed, where the old answer was a bare error and
  // the next press saved the landed cells a second time.
  const saved: string[] = [];
  for (const cell of input.cells) {
    try {
      await addGridCell(input, cell, ctx, twinAck);
    } catch (err) {
      console.error('[cost-grid] cell failed after', saved.length, 'saved', err);
      return { saved, error: err instanceof CostError ? err.code : 'error' };
    }
    saved.push(`${cell.receiptId}:${cell.costTypeId}`);
  }
  return { saved, error: null };
}

async function addGridCell(
  input: ReceiptCostGridInput,
  cell: ReceiptCostGridInput['cells'][number],
  ctx: AuditContext,
  twinAck: string[] | undefined,
) {
  await addCostEntry(
    {
      scope: 'receipt',
      receiptId: cell.receiptId,
      costTypeId: cell.costTypeId,
      amount: cell.amount,
      currency: input.currency,
      costDate: input.costDate,
      // Within one receipt the split lands on one client either way;
      // weight is the house default the rest of the engine uses.
      allocationBasis: 'weight',
      // The engine cannot tell grid from form (#398), so the payer rides
      // the same field and derives the same partner charge per entry.
      partnerId: input.partnerId,
      accountId: input.accountId,
      // The stamp is the SCOPE and the attribution both (audit U18): the
      // cell is this truck's part of the prixod, split over the prixod's
      // cartons that rode this truck — its declared ones for a customs cell,
      // `scopeBoxIds`' stamped-receipt branch — and counted on this truck's
      // rows. #532 stamped it for the attribution alone and let it spread
      // over the whole prixod, which put half of each truck's customs on the
      // other truck's boxes once the report read allocations (R2a). Without
      // the stamp it landed in NO batch's profit row at all. Passed as the
      // internal `stampTruck`, never as a field: a posted batchId on a
      // receipt cost is stripped (SARFLAR §8.5).
    },
    ctx,
    { stampTruck: input.batchId, twinAck },
  );
}

export interface ClientCostPart {
  /**
   * Where the money was written: a truck (its printed name, plate beside the
   * code — `truckName`), a prixod number, a crate, a factory trip. A label to
   * print, never a key.
   */
  source: string;
  typeName: string;
  /** An Uzbek leg AFTER this truck («keyingi yo'l»), carried here. */
  later: boolean;
  usd: number;
  /**
   * The bill's own id when it was split by the yo'lkira tariff (0132), so
   * the Narx tab can name its band from THAT bill's copy and truck; null for
   * every other basis, which keeps grouping by source and type as before.
   */
  freightEntryId: string | null;
  /**
   * The lots this part's dollars actually sit on (a freight part only) — from
   * the same rows that make the dollars, so the band line names only THEIR
   * bands (judge J1): a «shu reysgacha» part that carries the kafel cartons
   * alone must not print the yostiq's row beside the kafel's money.
   */
  freightLotIds: string[];
  /**
   * Those lots' dollars of this bill ON THIS TRUCK's cartons, unrounded — what
   * a lot row's «hisobning N %» is made of. The bill-wide lot share is the
   * WHOLE lot on the bill's truck; when only part of a lot continued, it
   * printed twice the money the page counts (the review as built).
   */
  freightLotUsd: Record<string, number>;
  /** The truck that billed it — the band line links to ITS xarajat tab. */
  batchId: string | null;
  /** That truck's two ends, so the link asks THAT truck's card door. */
  batchEnds: { originWarehouseId: string; destWarehouseId: string } | null;
}

/**
 * WHAT a client's tannarx on this batch is made of (round 29, owner:
 * «GS500 tannarxi ustida nimalar o'tirganini ko'rsam») — every cost entry
 * whose allocation landed on the client's boxes aboard, grouped by its
 * source and type: «YW-001 · yo'lkira — $60», «prixod · rastamojka — $45».
 * The same rows `boxLandedCost` prints per box, folded per client.
 */
export async function batchClientCostBreakdown(
  batchId: string,
): Promise<Map<string, ClientCostPart[]>> {
  // The header's own allocations through the header's own fence
  // (`landedAllocationsSql`), or the parts would not add up to the tannarx
  // printed above them.
  const landed = landedAllocationsSql(sql`${batchId}::uuid`);
  const rows = (await db.execute(sql`
    WITH ${landed.with}
    SELECT ca.client_id, ct.name AS type_name, eb.code AS batch_code, eb.vehicle_plate AS batch_plate, eb.id AS batch_id,
           eb.origin_warehouse_id AS batch_origin, eb.dest_warehouse_id AS batch_dest,
           er.number AS receipt_number, crt.code AS crate_code, pk.code AS pickup_code, pk.vehicle_plate AS pickup_plate,
           (m.upto IS NOT NULL AND eb.departed_at > m.at) AS later,
           CASE WHEN ce.allocation_basis = 'freight' THEN ce.id END AS freight_entry_id,
           CASE WHEN ce.allocation_basis = 'freight' THEN bx.lot_id::text END AS freight_lot_id,
           sum(ca.amount_usd) AS usd
      ${landed.joins}
      JOIN cost_types ct ON ct.id = ce.cost_type_id
      LEFT JOIN receipts er ON er.id = ce.receipt_id
      LEFT JOIN crates crt ON crt.id = ce.crate_id
      LEFT JOIN pickups pk ON pk.id = ce.pickup_id
     WHERE ${landed.where} AND ca.client_id IS NOT NULL
     GROUP BY ca.client_id, ct.name, eb.code, eb.vehicle_plate, eb.id, er.number, crt.code, pk.code, pk.vehicle_plate, later, freight_entry_id, freight_lot_id
  `)) as unknown as {
    client_id: string;
    type_name: string;
    batch_code: string | null;
    batch_plate: string | null;
    batch_id: string | null;
    batch_origin: string | null;
    batch_dest: string | null;
    freight_entry_id: string | null;
    freight_lot_id: string | null;
    receipt_number: string | null;
    crate_code: string | null;
    pickup_code: string | null;
    pickup_plate: string | null;
    later: boolean;
    usd: string;
  }[];
  // A freight part comes back ONE ROW PER LOT (the same pass that makes its
  // dollars, so the lots it names and their money cannot disagree); folded
  // here into one part per bill. Every other part is one row, as before.
  const out = new Map<string, ClientCostPart[]>();
  const raw = new Map<ClientCostPart, number>();
  const freightParts = new Map<string, ClientCostPart>();
  for (const row of rows) {
    const list = out.get(row.client_id) ?? [];
    const key = row.freight_entry_id ? `${row.client_id}|${row.freight_entry_id}|${row.later ? 1 : 0}` : null;
    let part = key ? freightParts.get(key) : undefined;
    if (!part) {
      part = {
        // A truck or a factory trip is printed with its plate (2026-12-10);
        // `source` is a printed label only, never looked up.
        source:
          row.batch_code !== null
            ? truckName(row.batch_code, row.batch_plate)
            : (row.receipt_number ??
              row.crate_code ??
              (row.pickup_code !== null ? truckName(row.pickup_code, row.pickup_plate) : '—')),
        typeName: row.type_name,
        later: Boolean(row.later),
        usd: 0,
        freightEntryId: row.freight_entry_id,
        freightLotIds: [],
        freightLotUsd: {},
        batchId: row.batch_id,
        batchEnds:
          row.batch_origin && row.batch_dest ? { originWarehouseId: row.batch_origin, destWarehouseId: row.batch_dest } : null,
      };
      list.push(part);
      out.set(row.client_id, list);
      if (key) freightParts.set(key, part);
    }
    raw.set(part, (raw.get(part) ?? 0) + Number(row.usd));
    if (row.freight_lot_id) {
      if (!(row.freight_lot_id in part.freightLotUsd)) part.freightLotIds.push(row.freight_lot_id);
      part.freightLotUsd[row.freight_lot_id] = (part.freightLotUsd[row.freight_lot_id] ?? 0) + Number(row.usd);
    }
  }
  for (const [part, usd] of raw) part.usd = Math.round(usd * 100) / 100;
  for (const list of out.values()) list.sort((a, b) => b.usd - a.usd);
  return out;
}
