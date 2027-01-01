import { logger } from '../../platform/logger';
import type { Owed } from '../receipts/question-rules';
import { questionRows } from '../receipts/questions';

/** One thing a prixod still owes, as a plan prints it: a step's key, and for the papers how many. */
export interface OwesStep {
  step: Owed['step'];
  n: number;
}

/**
 * What each prixod still owes before it is «Tayyor» (docs/PRIXOD-TARTIBI.md) — the card's own answer, for the plan.
 * Only the unready ones are in the map. A warning, never a gate: a read that fails leaves the plan as it was before.
 */
export async function owesByReceipt(receiptIds: readonly string[], now = new Date()): Promise<Map<string, OwesStep[]>> {
  try {
    const rows = await questionRows({ receiptIds: [...new Set(receiptIds)], now });
    return new Map(
      rows
        .filter((row) => row.owed.length > 0)
        .map((row) => [
          row.receiptId,
          row.owed.map(({ step }) => ({ step, n: step === 'papers' ? row.papers.filter((p) => p.open).length : 1 })),
        ]),
    );
  } catch (err) {
    logger.warn({ err }, '[plan] readiness could not be read — the plan is drawn without it');
    return new Map();
  }
}
