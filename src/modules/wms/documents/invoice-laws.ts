import { onDate, ratesForCodes } from '../calc/dictionaries';
import { exciseMayApply } from '../calc/excise';
import { lgotasForCodes } from '../calc/lgota';
import type { InvoiceLaw } from './invoice-customs';

/** The VED book's rate of each code today, in the invoice estimate's shape; null = the book has none. */
export async function lawsForCodes(codes: readonly string[]): Promise<Record<string, InvoiceLaw | null>> {
  const wanted = [...new Set(codes)].filter((code) => /^\d{10}$/.test(code));
  if (wanted.length === 0) return {};
  const day = onDate();
  const [rates, lgotas] = await Promise.all([ratesForCodes(wanted, day), lgotasForCodes(wanted, day)]);
  return Object.fromEntries(
    wanted.map((code) => {
      const r = rates.get(code);
      return [
        code,
        r
          ? {
              dutyPct: r.dutyPct,
              vatPct: r.vatPct,
              dutyMode: r.dutyMode,
              dutySpecific: r.dutySpecific,
              dutyUnit: r.dutyUnit,
              lgota: (lgotas.get(code) ?? []).length > 0,
              excise: exciseMayApply(code),
            }
          : null,
      ];
    }),
  );
}
