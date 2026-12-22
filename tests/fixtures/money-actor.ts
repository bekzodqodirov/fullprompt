import type { MoneyActor } from '@/modules/wms/finance/scope';

/**
 * The person behind a fixture's deferral or payment promise (0114): the two
 * services take them REQUIRED (#790 — an optional one fails open), because
 * WHOSE client the debt is decides whether they may let it wait. The counter
 * itself asks nobody since 2026-12-22 (docs/YUK-BERISH.md), so a handover
 * needs no such person any more — `tests/fixtures/issue.ts`.
 *
 * `wholeLedger` is the admin's and the accountant's shape — the grant plus a
 * whole-ledger reader. A test ABOUT the rule builds its own seller instead.
 */
export const wholeLedger = (id: string): MoneyActor => ({
  id,
  permissions: new Set(['finance.debt_override', 'finance.view', 'finance.manage']),
});
