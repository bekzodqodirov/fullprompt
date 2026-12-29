import { and, desc, eq, lte } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { fxRates } from '../../platform/db/schema';

/**
 * UZS per one USD on the day — the fee scale is written in so'm and this
 * screen prices in USD. Deliberately NOT `costing.rateFor`: that one falls
 * back to the earliest row ever recorded (a cost predating the rate book
 * still has to convert into something), and this module's rule is that a
 * missing rate is a refusal, never an invented number.
 */
export async function uzsPerUsd(date: string): Promise<{ rate: number; effectiveDate: string } | null> {
  const [hit] = await db
    .select({ rateToUsd: fxRates.rateToUsd, effectiveDate: fxRates.effectiveDate })
    .from(fxRates)
    .where(and(eq(fxRates.currency, 'UZS'), lte(fxRates.effectiveDate, date)))
    .orderBy(desc(fxRates.effectiveDate))
    .limit(1);
  if (!hit) return null;
  const usdPerUzs = Number(hit.rateToUsd);
  // The rate's own DAY rides beside it (P2.6): «÷ 12 650 (kurs 09.10.2026)»
  // is the line that lets the VED see a stale rate before the client does.
  return usdPerUzs > 0 ? { rate: 1 / usdPerUzs, effectiveDate: String(hit.effectiveDate) } : null;
}
