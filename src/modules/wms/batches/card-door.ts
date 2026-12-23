import { sql, type SQL } from 'drizzle-orm';
import { inScope, type ScopedActor } from '../../platform/rbac/scope';
import { pricingSight } from '../finance/pricing-view';

/**
 * The truck card's doors — ONE predicate per tab, asked by the tab's page AND
 * by the card's strip, so a drawn tab can never bounce and a tab the page
 * admits is never hidden (docs/CARD-TABS.md, rule 2; #1023's «a link that
 * bounces is worse than no link»).
 *
 * The card itself is judged by its TWO ends, exactly the rule the batch list
 * uses: a trip belongs to both warehouses. It carries no permission of its
 * own — sellers reach a truck from a client's cargo, the accountant from the
 * money screens — and narrowing it is not this round's call (stated).
 */
export interface BatchEnds {
  originWarehouseId: string;
  destWarehouseId: string;
}

export function mayOpenBatchCard(actor: ScopedActor, batch: BatchEnds): boolean {
  return inScope(actor, batch.originWarehouseId) || inScope(actor, batch.destWarehouseId);
}

/**
 * `mayOpenBatchCard` as a predicate over a `batches` alias, for a read that
 * lists OTHER trucks (0119's «Oldingi narx»): a warehouse-scoped reader is
 * shown a past truck's price only where they could open that truck's card.
 * The alias is explicit because drizzle renders a single-table column
 * unqualified and it would bind to the wrong table inside a subquery (#128).
 * Three answers and no fourth, `warehouseScope`'s rule: unscoped → true,
 * scoped with no warehouse → false, else either end.
 */
export function batchEndsInScopeSql(actor: ScopedActor, alias: string): SQL {
  if (!actor.warehouseScoped) return sql`true`;
  if (actor.warehouseIds.length === 0) return sql`false`;
  const a = sql.raw(alias);
  const ids = sql.join(
    actor.warehouseIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  return sql`(${a}.origin_warehouse_id IN (${ids}) OR ${a}.dest_warehouse_id IN (${ids}))`;
}

type Grants = { has(code: string): boolean };

/** «Xarajatlar»: whoever enters a truck's bills, or reads every warehouse's reports. */
export function mayOpenBatchCosts(permissions: Grants): boolean {
  return permissions.has('costs.enter_batch') || permissions.has('reports.all_warehouses');
}

/** «Narx» — the pricing page's own answer (`pricingSight`), nothing restated. */
export function mayOpenBatchPricing(permissions: ReadonlySet<string>, internal: boolean): boolean {
  return pricingSight(permissions, internal) !== 'none';
}

/** «Bojxona»: the VED's papers, customs and TNVED codes — and the logist who plans the truck. */
export function mayOpenBatchVed(permissions: Grants): boolean {
  return permissions.has('ved.docs') || permissions.has('plans.manage');
}

/**
 * «Lenta» — the truck's notes, files and history (docs/PARTIYA-LENTA.md): the office, and the staff of the truck's two
 * warehouses (whom the card's own door has already judged). A SELLER is not among them — the owner's 1.1 a of
 * 2026-12-22 — so the list names office grants and `batches.view`, the seller's way onto a truck, is not one of them.
 */
export function mayOpenBatchLenta(actor: Pick<ScopedActor, 'warehouseScoped'> & { permissions: Grants }): boolean {
  return mayWriteBatchLenta(actor) || ['finance.reports', 'reports.all_warehouses'].some((code) => actor.permissions.has(code));
}

/** Who writes there: every reader but one whose only grant is to read reports. */
export function mayWriteBatchLenta(actor: Pick<ScopedActor, 'warehouseScoped'> & { permissions: Grants }): boolean {
  return actor.warehouseScoped || ['plans.manage', 'ved.docs', 'finance.manage'].some((code) => actor.permissions.has(code));
}

/** The card's seven tabs, in the strip's order. A key is also the testid suffix. */
export const BATCH_TABS = ['tarkib', 'yuklash', 'xarajat', 'narx', 'bojxona', 'mashina', 'lenta'] as const;
export type BatchTab = (typeof BATCH_TABS)[number];

/** Where each tab lives — the existing URLs keep their names (rule 1). */
export function batchTabHref(batchId: string, tab: BatchTab): string {
  const base = `/batches/${batchId}`;
  switch (tab) {
    case 'tarkib':
      return base;
    case 'yuklash':
      return `${base}/yuklash`;
    case 'xarajat':
      return `${base}/xarajatlar`;
    case 'narx':
      return `${base}/pricing`;
    case 'bojxona':
      return `${base}/tnved`;
    case 'mashina':
      return `${base}/mashina`;
    case 'lenta':
      return `${base}/lenta`;
  }
}

/**
 * Which tabs this person is offered on this truck. The card door is asked by
 * the caller first (every tab is behind it); the rest are the tab pages' own
 * predicates above.
 */
export function batchTabsFor(
  actor: ScopedActor & { permissions: ReadonlySet<string> },
  internal: boolean,
): BatchTab[] {
  return BATCH_TABS.filter((tab) => {
    switch (tab) {
      case 'tarkib':
      case 'yuklash':
      case 'mashina':
        return true;
      case 'xarajat':
        return mayOpenBatchCosts(actor.permissions);
      case 'narx':
        return mayOpenBatchPricing(actor.permissions, internal);
      case 'bojxona':
        return mayOpenBatchVed(actor.permissions);
      case 'lenta':
        return mayOpenBatchLenta(actor);
    }
  });
}
