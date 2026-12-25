import { aliasedTable, and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { uncheckedPrixodCount } from '../inventory/lot-check-count';
import { linkSuggestionCount } from '../calc/actuals';
import { calcControlScopeFor } from '../calc/control-scope';
import { withoutJit } from '../../platform/db/no-jit';
import { unpricedCount } from '../finance/unpriced';
import { db } from '../../platform/db/client';
import { calcQueueCounts } from '../calc/service';
import {
  batches,
  clientTransactions,
  dealStages,
  deals,
  loadPlans,
  warehouses,
} from '../../platform/db/schema';
import type { ScopedActor } from '../../platform/rbac/scope';
import { chatBadges } from '../crm/conversations';
import { followUps, openLeadCount } from '../crm/service';
import { managedClients } from '../finance/client-cargo';
import { unplacedPaymentSql } from '../finance/service';
import { moneySnapshot, type MoneySnapshot } from '../reports/overview';
import { costMissingCount } from '../reports/queries';
import { docsPendingWhere } from '../batches/docs-pending';
import { dealMissingTnvedSql } from '../deals/ved-work';
import { warehouseFlowCounts, type WarehouseFlowCounts } from './flow';
import { unplacedCostTotals } from '../costing/service';
import { recurringDueCount } from '../accounting/recurring';
import { seesAllClients } from '../../platform/clients/card-door';
import {
  myUncollectedHref,
  uncollectedCount,
  uncollectedScope,
  waitThresholds,
  type UncollectedScope,
} from '../issue/waiting';
import { calcStateOptions } from '../receipts/calc-state';
import { bitimsizCargo, bitimsizCounts, myBitimsizHref } from '../receipts/bitimsiz';

/**
 * The other three workflow homes (owner: "har bir hodim qiladigan ishiga
 * qarab layout tuz", round 11 started with the skladchi; this round finishes
 * the set). Same contract as `flow.ts`: the home screen is the most-opened
 * page in the app, so every number here is either an indexed count or a
 * query its own screen already pays for on every open.
 *
 * Who gets which home is decided in ONE place, `buildHomeFlow`, ordered from
 * the narrowest job to the broadest — the same rule the tab bar uses
 * (PRIMARY_BY_ROLE, nav.ts). Warehouse scope wins outright because scope is
 * a fact about the DATA, not just the menu: a sales manager who is also a
 * warehouse operator lives the warehouse day.
 */

/** The accountant home's budget for the all-history unpriced count (design §5.1). */
export const UNBILLED_BUDGET_MS = 500;

/**
 * The seller home's «Bitimsiz / hisobsiz yuk» row — his own book, tens of milliseconds
 * when the sentence is index-driven; the budget is the cliff stop, not the plan.
 */
export const SELLER_BITIMSIZ_BUDGET_MS = 1500;

export interface SalesFlowCounts {
  /** Follow-ups due today or overdue — the morning screen's list. */
  callsDue: number;
  callsOverdue: number;
  openLeads: number;
  /** Conversations that still need an answer — `new`, never merely unread. */
  waitingChats: number;
  /** Own clients currently owing money. */
  debtors: number;
  openDeals: number;
  /**
   * Own clients whose cargo has waited past the warn line in an issuing
   * warehouse (0116) — the «Olib ketilmagan yuk» list's own count.
   */
  uncollected: number;
  /** Where that row opens: exactly the rows it counted (`myUncollectedHref`). */
  uncollectedHref: string;
  /**
   * «Bitimsiz / hisobsiz yuk» (0153, §J8): the viewer's OWN clients' prixods with no
   * deal (❌) or no calculation price (⚠️) — the list's own read and count. Null = no
   * row: the server is one migration behind (§J1), or the read failed.
   */
  bitimsiz: { noDeal: number; noCalc: number } | null;
  /** Where that row opens (`myBitimsizHref` — the uncollected row's rule). */
  bitimsizHref: string;
}

export async function salesFlowCounts(
  actorId: string,
  today: string,
  opts: {
    /**
     * Count the person's LEAD chats too (the lead chats round) — exactly when
     * their «Suhbatlar» list carries lead rows, i.e. when they hold
     * `crm.leads` (`listConversations`' `leadsFor`). A count that includes
     * rows the list does not draw is #651's phantom in a new costume.
     */
    leadChats?: boolean;
    /**
     * `seesAllClients` for this person — an admin or the owner wearing the
     * seller's hat too (round 109) reads every client on the bare page, so their
     * row's link has to name them. `asOf` pins «today» for a test (R5).
     */
    seesAllClients?: boolean;
    asOf?: Date;
  } = {},
): Promise<SalesFlowCounts> {
  // Settings and probes on the pool, before anything reads (the lists take no pool of their own).
  const { warn } = await waitThresholds();
  const calcOpts = await calcStateOptions();
  const [calls, openLeads, waiting, book, openDealRows, uncollected, bitimsiz] = await Promise.all([
    followUps(today, actorId),
    openLeadCount(actorId),
    /**
     * How many of THIS manager's own threads still need an answer — the same
     * rows their /suhbatlar screen shows, and no one else's (a colleague's
     * personal Telegram is not this person's morning list).
     *
     * Through `chatBadges`, deliberately, rather than the hand-written
     * DISTINCT ON that used to live here: this was the FOURTH restatement of
     * «is this waiting», and it disagreed with the other three the day round
     * 88 gave the answer three values. It also carried a defect of its own —
     * no `client_id IS NOT NULL`, and postgres groups all NULLs together, so
     * every lead-owned chat in the company collapsed into one phantom
     * «waiting» on this screen, openable nowhere and clearable by nothing.
     *
     * The lead kind is not even ASKED for a person whose list draws no lead
     * rows: fetched and thrown away, it was this screen's most expensive
     * statement (the lead chats review's fifth finding).
     */
    chatBadges({ id: actorId }, undefined, {
      kinds: opts.leadChats ? ['client', 'lead'] : ['client'],
    }),
    managedClients(actorId),
    db
      .select({ n: sql<number>`count(*)` })
      .from(deals)
      .innerJoin(dealStages, eq(deals.stageId, dealStages.id))
      .where(and(eq(deals.ownerId, actorId), eq(dealStages.kind, 'open'))),
    // Own clients only — a seller's book is a handful of rows, so the plain
    // pool is enough here; the company-wide count below is the heavy one.
    uncollectedCount(db, { asOf: opts.asOf ?? new Date(), minDays: warn, ownerId: actorId, warehouseIds: undefined }),
    // His own clients, from `clients.sales_manager_id` — a handful of prixods — and still
    // BUDGETED, JIT off: the whole home waits on this row, and the as-built review measured
    // the first spelling of the sentence at 5.5 s here. A budget miss is a row without its
    // number, never a slow home. Caught: a home screen must not go down with a list (#472).
    calcOpts.sentFrom
      ? withoutJit(
          (exec) =>
            bitimsizCargo(exec, { asOf: opts.asOf ?? new Date(), ownerId: actorId, warehouseIds: undefined, opts: calcOpts }),
          { timeoutMs: SELLER_BITIMSIZ_BUDGET_MS },
        )
          .then((rows) => {
            const counts = bitimsizCounts(rows);
            return { noDeal: counts.noDeal, noCalc: counts.noCalc };
          })
          .catch((err) => {
            console.warn('[home] bitimsiz count failed', err instanceof Error ? err.message : err);
            return null;
          })
      : Promise.resolve(null),
  ]);
  return {
    callsDue: calls.length,
    callsOverdue: calls.filter((call) => call.dueOn < today).length,
    openLeads,
    // Both kinds through the one resolver — a prospect waiting on an answer
    // is the same line on the same home as a client waiting (owner's 4a).
    waitingChats: [...waiting.clients.values(), ...waiting.leads.values()].filter(
      (mark) => mark === 'waiting',
    ).length,
    // The same 0.009 line the my-clients screen draws.
    debtors: book.filter((client) => client.balanceUsd > 0.009).length,
    openDeals: Number(openDealRows[0]?.n ?? 0),
    uncollected,
    uncollectedHref: myUncollectedHref({ id: actorId, seesAll: opts.seesAllClients ?? false }),
    bitimsiz,
    bitimsizHref: myBitimsizHref({ id: actorId, seesAll: opts.seesAllClients ?? false }),
  };
}

export interface LogistFlowCounts {
  /** Plans waiting on a verdict — the logist's unique queue. */
  plansPending: number;
  /** Company-wide warehouse day: the logist is unscoped on purpose. */
  warehouse: WarehouseFlowCounts;
  /** Departed >3 days with not a single cost entry. */
  costMissing: number;
  /**
   * Factory trucks (0100): arrived with no cost written — his C2, «rasxodini
   * yozmading» — and trips with received prixods nobody has linked yet.
   */
  pickups: { noCost: number; unlinked: number; costNoCargo: number; staleOpen: number };
  /**
   * Clients whose cargo has waited past the warn line, company-wide (0116).
   * Null when the read missed its budget — the row is then a plain link.
   */
  uncollected: number | null;
  /**
   * «❓ Tekshirilmagan yuk» (0123, docs/YUK-TEKSHIRUV.md): prixods standing in
   * a Chinese warehouse whose information nobody has confirmed — the number
   * `/stock?tek=yoq` prints. Null when the read failed (a half-applied
   * deploy, #472): the row is then a plain link.
   */
  unchecked: number | null;
  /**
   * «Bitimsiz / hisobsiz yuk» (0153, §J8): the «Sotuvchisiz» bucket — ❌ + ⚠️ prixods whose
   * client has nobody to hear it (no seller, or one who cannot sign in). Null when the
   * company-wide read missed its budget — the row is then a plain link.
   */
  bitimsiz: number | null;
  /** 0153 landed (§J1) — without it the row is not drawn at all. */
  bitimsizOn: boolean;
  /** Tax refunds waiting for a person (0169) — what the morning message counts. Null = 0169 not landed or a failed read. */
  taxRefund: number | null;
}

export async function logistFlowCounts(
  actor: ScopedActor,
  today: string,
  /**
   * The waiting list's book for this person (`uncollectedScope` — what the
   * page itself reads), so the row cannot count the company while the page
   * shows one seller's clients. Omitted = every client, the shipped logist's
   * grants (`clients.manage`).
   */
  opts: { uncollected?: UncollectedScope } = {},
): Promise<LogistFlowCounts> {
  const { warn } = await waitThresholds();
  const calcOpts = await calcStateOptions();
  const book = opts.uncollected ?? { seesAll: true, ownerId: undefined, warehouseIds: undefined };
  const [plans, warehouse, costMissing, pickups, uncollected, unchecked, bitimsiz, taxRefund] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)` })
      .from(loadPlans)
      .where(inArray(loadPlans.status, ['pending_agent', 'changes_requested'])),
    // Unscoped actor → company-wide counts, exactly what a logist watches.
    warehouseFlowCounts(actor, today),
    costMissingCount(3),
    // Caught: the pickup tables are minted this release, and a home screen
    // must not go down with them on a half-applied deploy (#472).
    import('../pickups/service')
      .then((m) => m.pickupAttentionCounts())
      .catch(() => ({ noCost: 0, unlinked: 0, costNoCargo: 0, staleOpen: 0 })),
    // Every client in the company, so JIT off and the accountant row's BUDGET
    // (design §5.1): the design review measured 155-190 ms warm on the
    // 18k-carton shaped copy, and a cold cache can miss it — the row then
    // carries no number.
    withoutJit(
      (exec) =>
        uncollectedCount(exec, { asOf: new Date(), minDays: warn, ownerId: book.ownerId, warehouseIds: book.warehouseIds }),
      { timeoutMs: UNBILLED_BUDGET_MS },
    ).catch((err) => {
      console.warn('[home] uncollected count missed its budget', err instanceof Error ? err.message : err);
      return null;
    }),
    uncheckedPrixodCount(actor).catch((err) => {
      console.warn('[home] unchecked count failed', err instanceof Error ? err.message : err);
      return null;
    }),
    // «Sotuvchisiz» over the page's own book, company-wide: JIT off and the home's
    // budget, like the waiting count beside it — a miss leaves a plain link.
    calcOpts.sentFrom
      ? withoutJit(
          (exec) =>
            bitimsizCargo(exec, {
              asOf: new Date(),
              ownerId: book.ownerId,
              warehouseIds: book.warehouseIds,
              sellerId: 'none',
              opts: calcOpts,
            }),
          { timeoutMs: UNBILLED_BUDGET_MS },
        )
          .then((rows) => bitimsizCounts(rows).sellerless)
          .catch((err) => {
            console.warn('[home] bitimsiz count missed its budget', err instanceof Error ? err.message : err);
            return null;
          })
      : Promise.resolve(null),
    import('../receipts/tax-refund-track-alerts')
      .then((m) => m.taxRefundWaitingCount())
      .catch((err) => {
        console.warn('[home] tax refund count failed', err instanceof Error ? err.message : err);
        return null;
      }),
  ]);
  return {
    plansPending: Number(plans[0]?.n ?? 0),
    warehouse,
    costMissing,
    pickups,
    uncollected,
    unchecked,
    bitimsiz,
    taxRefund,
    bitimsizOn: calcOpts.sentFrom,
  };
}

export interface MoneyFlowCounts {
  snapshot: MoneySnapshot;
  /** Payments with no cash box AND no counterparty behind them that no box's
   *  count already holds (`unplacedPaymentSql`, A2 + U09) — history dated
   *  before every count of its currency is inside those counts, and a
   *  settlement is placed with its firm. */
  unassignedPayments: number;
  /**
   * Recurring months whose day has come that nobody has paid, linked or
   * skipped (accounting/recurring.ts, owner's Q6) — arrears included.
   */
  recurringDue: number;
  costMissing: number;
  /** Cargo costs waiting for their kassa (0101) — the accountant's queue. */
  unplacedCosts: number;
  /**
   * Prixods with landed cargo that has no price (0104) — the accountant's
   * list, counted by the SAME fragment the list and the counter's ban read.
   */
  /** Null when the count missed its budget — the row is then a plain link. */
  unbilled: number | null;
}

export async function moneyFlowCounts(today: string): Promise<MoneyFlowCounts> {
  const [snapshot, unassigned, recurring, costMissing, unplacedCosts, unbilled] = await Promise.all([
    moneySnapshot(),
    db
      .select({ n: sql<number>`count(*)` })
      .from(clientTransactions)
      .where(
        and(
          eq(clientTransactions.type, 'payment'),
          isNull(clientTransactions.voidedAt),
          // Every unplaced payment since cash boxes exist, not this month's
          // (audit A2): at month-end the rest fell off the queue while the
          // Balans stayed short by them, and nothing could place them. The
          // register's unplaced view has the «kassaga joylash» door now, and
          // the Balans line reads the same predicate. A three-cornered
          // settlement's client half has no cash box BY CONSTRUCTION — the
          // money went into the supplier's account (#415) — which the shared
          // predicate's partner clause keeps off the queue, as before.
          unplacedPaymentSql(),
        ),
      ),
    // The DAY, not the month: «due» is «its day has come and nobody closed
    // it» — the same fragment the Balans line and the stop guard read (#513).
    recurringDueCount(today),
    costMissingCount(3),
    unplacedCostTotals(),
    // Company-wide and all-history (Q4 c), so it gets the design's BUDGET
    // (§5.1): measured ~0.8 s on a year-volume clone, and the home is the
    // most-opened screen (round 108's queueing). Past 500 ms postgres drops
    // the read and the row renders as a plain link with no number.
    withoutJit((exec) => unpricedCount(exec, undefined), { timeoutMs: UNBILLED_BUDGET_MS }).catch((err) => {
      console.warn('[home] unpriced count missed its budget', err instanceof Error ? err.message : err);
      return null;
    }),
  ]);
  return {
    snapshot,
    unassignedPayments: Number(unassigned[0]?.n ?? 0),
    recurringDue: recurring,
    costMissing,
    unplacedCosts: unplacedCosts.count,
    unbilled,
  };
}

export interface VedFlowCounts {
  /** Calculations waiting in the queue — the VED module's own day (phase A). */
  calcOpen: number;
  /** …of which already past their deadline. */
  calcLate: number;
  /** Departed export paperwork not yet sent to the agent. */
  docsPending: number;
  /**
   * OPEN deals with a position lacking TNVED — the classification queue,
   * counted in DEALS by the very sentence the VED's board draws (G3 a,
   * `deals/ved-work.ts`): the row links that board, and its cards carry the
   * `deal-tnved-missing` chip. It used to count LINES, so «3» opened a board
   * holding one deal (#513).
   */
  tnvedMissing: number;
  /**
   * Calc↔prixod guesses waiting for this person's ✅ (0119) — asked beside
   * `vedFlowCounts` by `buildHomeFlow`, because it is the one count here that
   * is the READER's own (their seals), and the signature stays argument-free.
   */
  calcLinksPending: number;
  /** «❓ Tekshirilmagan yuk» — the logist's count, for the VED too (his 1a). Null on a failed read. */
  unchecked: number | null;
}

export async function vedFlowCounts(): Promise<Omit<VedFlowCounts, 'calcLinksPending' | 'unchecked'>> {
  const originWh = aliasedTable(warehouses, 'origin_wh');
  const destWh = aliasedTable(warehouses, 'dest_wh');
  const [calc, docs, tnved] = await Promise.all([
    // The same fragment the queue screen filters by, so the number here and
    // the rows there cannot disagree (#513).
    calcQueueCounts(),
    // A truck that left without its papers reaching the agent is the thing
    // this person gets phoned about; unloaded means customs is behind it.
    // An internal leg (Yiwu → Kashgar, Andijan → Tashkent) carries no export
    // papers to send, so it is not this person's phone call either.
    db
      .select({ n: sql<number>`count(*)` })
      .from(batches)
      .innerJoin(originWh, eq(batches.originWarehouseId, originWh.id))
      .innerJoin(destWh, eq(batches.destWarehouseId, destWh.id))
      // The truck card's «Agentga yuborilmagan» asks the same sentence of
      // one truck (`batchDocsPending`), so the two cannot disagree (#513).
      .where(docsPendingWhere(sql`${originWh}`, sql`${destWh}`)),
    db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM deals d WHERE ${dealMissingTnvedSql(sql`d`)}
    `),
  ]);
  return {
    calcOpen: calc.open,
    calcLate: calc.late,
    docsPending: Number(docs[0]?.n ?? 0),
    tnvedMissing: Number(tnved[0]?.n ?? 0),
  };
}

export type HomeFlow =
  | { kind: 'warehouse'; hrefs: string[]; counts: WarehouseFlowCounts }
  | { kind: 'logist'; hrefs: string[]; counts: LogistFlowCounts }
  | { kind: 'sales'; hrefs: string[]; counts: SalesFlowCounts }
  | { kind: 'ved'; hrefs: string[]; counts: VedFlowCounts }
  | { kind: 'accountant'; hrefs: string[]; counts: MoneyFlowCounts };

/**
 * Which home this person wakes up to. First match wins, narrowest job first;
 * `hrefs` are the screens the flow already draws, so the tile grid below
 * must not repeat them. super_admin/admin deliberately match nothing — the
 * owner keeps the tile overview.
 */
export async function buildHomeFlow(
  actor: ScopedActor & { id: string; roles: string[]; permissions: { has(code: string): boolean } },
  today: string,
): Promise<HomeFlow | null> {
  if (actor.warehouseScoped) {
    return {
      kind: 'warehouse',
      hrefs: ['/receive', '/batches', '/issue'],
      counts: await warehouseFlowCounts(actor, today),
    };
  }
  if (actor.roles.includes('logist')) {
    return {
      kind: 'logist',
      hrefs: ['/plans', '/batches', '/arrivals'],
      counts: await logistFlowCounts(actor, today, { uncollected: uncollectedScope(actor) }),
    };
  }
  if (actor.roles.includes('sales_manager')) {
    return {
      kind: 'sales',
      // In the order the rows are drawn. Matched against `item.href`, so a
      // row whose link carries a query string (`/my-clients?filter=debt`)
      // is still named here by its bare NAV href.
      hrefs: ['/crm/today', '/bitimlar', '/crm', '/suhbatlar', '/my-clients'],
      counts: await salesFlowCounts(actor.id, today, {
        leadChats: actor.permissions.has('crm.leads'),
        seesAllClients: seesAllClients(actor),
      }),
    };
  }
  // Round 30 — the last working role without a workflow home. After sales:
  // a person wearing both hats lives the funnel's day; the calc queue still
  // reaches them through /bugun.
  if (actor.roles.includes('ved_manager')) {
    return {
      kind: 'ved',
      // `/bugun` is deliberately NOT here: an href named in this list is a
      // tile SUPPRESSED below, and the flow draws no row for the day screen —
      // naming it would hide it entirely (round 83's trap). `/hisoblash` is
      // named because the flow's first row IS the queue, and that row is
      // drawn even when the count is zero, or a quiet morning would leave
      // this person with no door to it at all.
      hrefs: ['/hisoblash', '/batches', '/bitimlar'],
      // Side by side, not one after the other: this home is opened on every
      // login, and the second read owes the first nothing. The count is the
      // control screen's own list, uncapped (#513) — scoped by its own door:
      // the VED's seals, everybody's for a finance.reports holder.
      counts: await Promise.all([
        vedFlowCounts(),
        linkSuggestionCount({ scope: calcControlScopeFor(actor), actorId: actor.id }),
        // The reader's own warehouse scope, like the screen the row opens.
        uncheckedPrixodCount(actor).catch((err) => {
          console.warn('[home] unchecked count failed', err instanceof Error ? err.message : err);
          return null;
        }),
      ]).then(([base, calcLinksPending, unchecked]) => ({ ...base, calcLinksPending, unchecked })),
    };
  }
  if (actor.roles.includes('accountant')) {
    return {
      kind: 'accountant',
      hrefs: ['/accounting', '/finance'],
      counts: await moneyFlowCounts(today),
    };
  }
  return null;
}
