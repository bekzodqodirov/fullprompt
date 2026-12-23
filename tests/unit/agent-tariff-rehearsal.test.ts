import { describe, expect, it } from 'vitest';
import type { FreightBand } from '@/modules/wms/calc/pricing';
import { OWNER_TARIFF_BANDS } from '@/modules/wms/calc/tariff-seed';
import { SITE_TARIFF } from '@/modules/wms/agent/site-estimate';
import { belowTruckMinimumFacts } from '@/modules/wms/agent/tools';
import { truckEstimate } from '@/modules/wms/agent/estimate';
import {
  REHEARSAL_LOADS,
  answerWords,
  dayAfter,
  rehearsalDays,
  rehearse,
} from '@/modules/wms/agent/tariff-rehearsal';

/**
 * Stage 4 «Sana» (DECISIONS #1880): the rehearsal of the night the website's truck table ends. Anchored on his own
 * seeded column (`OWNER_TARIFF_BANDS`) and on literal figures, never on `truckEstimate`'s output alone.
 */

const CN: FreightBand[] = OWNER_TARIFF_BANDS.map(([min, max, cn]) => ({ zone: 'cn', minDensity: min, maxDensity: max, priceUsd: cn, perKg: max === null }));
const belowMinimum = (l: { kg: number; m3: number }) => belowTruckMinimumFacts({ weightKg: l.kg, volumeM3: l.m3 });

describe('the 01.01 rehearsal', () => {
  it('rehearses the website’s last day against the first day after it, as calendar days', () => {
    expect(SITE_TARIFF.validThrough).toBe('2026-12-31');
    expect(rehearsalDays()).toEqual({ last: '2026-12-31', first: '2027-01-01' });
    expect(dayAfter('2027-02-28')).toBe('2027-03-01');
    expect(dayAfter('2028-02-28')).toBe('2028-02-29');
  });

  it('twenty loads, every band of his column reached at least once, and one below the company minimum', () => {
    expect(REHEARSAL_LOADS).toHaveLength(20);
    const bandOf = (l: { kg: number; m3: number }) => {
      const d = Math.round(l.kg / l.m3);
      return OWNER_TARIFF_BANDS.findIndex(([min, max]) => d >= min && (max === null || d <= max));
    };
    const reached = new Set(REHEARSAL_LOADS.filter((l) => !belowMinimum(l)).map(bandOf));
    expect([...reached].sort((a, b) => a - b)).toEqual(OWNER_TARIFF_BANDS.map((_, i) => i));
    expect(REHEARSAL_LOADS.filter(belowMinimum)).toEqual([{ kg: 60, m3: 0.5 }]);
  });

  it('on his unchanged column every customer hears the same price on both days — the website’s figure, then his table’s', () => {
    const rows = rehearse({ lastBands: CN, firstBands: CN, belowMinimum });
    expect(rows.filter((r) => r.verdict === 'minimum').map((r) => [r.kg, r.m3])).toEqual([[60, 0.5]]);
    const priced = rows.filter((r) => r.verdict !== 'minimum');
    for (const r of priced) {
      expect(r.last.kind === 'priced' && r.last.result.ok && r.last.result.figure.source).toBe('site');
      expect(r.first.kind === 'priced' && r.first.result.ok && r.first.result.figure.source).toBe('tariff');
      const a = r.last.kind === 'priced' && r.last.result.ok ? r.last.result.figure : null;
      const b = r.first.kind === 'priced' && r.first.result.ok ? r.first.result.figure : null;
      expect(b!.total).toBeCloseTo(a!.total, 2);
      expect(b!.rate).toBe(a!.rate);
      expect(b!.unit).toBe(a!.unit);
      // The website's days are his tool's days (15–25), so the customer hears the same sentence on the 1st.
      expect(r.verdict).toBe('same');
    }
    // Literal anchors: 1600 kg in 5 kub = 320 kg/m³ → band 301-350, $230/kub; 2100 kg in 2 kub = 1050 kg/m³ → $0.55/kg.
    const five = rows.find((r) => r.kg === 1600 && r.m3 === 5)!;
    expect(answerWords(five.first)).toBe('$1150.00 ($230/kub, 15–25 kun, jadval)');
    const perKg = rows.find((r) => r.kg === 2100)!;
    expect(answerWords(perKg.first)).toBe('$1155.00 ($0.55/kg, 15–25 kun, jadval)');
    expect(answerWords(rows[0]!.first)).toBe('minimaldan kam — narx aytilmaydi');
  });

  it('a new list dated 01.01 shows as moved, and a band it leaves out as «no price from the 1st»', () => {
    const raised = CN.map((b) => (b.minDensity === 151 ? { ...b, priceUsd: 170 } : b));
    const moved = rehearse({ lastBands: CN, firstBands: raised, belowMinimum });
    const at200 = moved.find((r) => r.kg === 600 && r.m3 === 3)!; // 200 kg/m³
    expect(at200.verdict).toBe('moved');
    expect(answerWords(at200.first)).toBe('$510.00 ($170/kub, 15–25 kun, jadval)');

    const holed = CN.filter((b) => b.minDensity !== 151);
    const lost = rehearse({ lastBands: CN, firstBands: holed, belowMinimum });
    expect(lost.find((r) => r.kg === 600 && r.m3 === 3)!.verdict).toBe('lost');
    expect(answerWords(lost.find((r) => r.kg === 600 && r.m3 === 3)!.first)).toMatch(/^RAD: \/admin\/tarif da mos qator yo‘q/);
  });

  it('the rehearsal is the tool’s own arithmetic — the same figure `truckEstimate` gives, day for day', () => {
    const { last, first } = rehearsalDays();
    for (const r of rehearse({ lastBands: CN, firstBands: CN, belowMinimum })) {
      if (r.verdict === 'minimum') continue;
      expect(r.last).toEqual({ kind: 'priced', result: truckEstimate({ kg: r.kg, m3: r.m3, day: last, bands: CN, zone: 'cn' }) });
      expect(r.first).toEqual({ kind: 'priced', result: truckEstimate({ kg: r.kg, m3: r.m3, day: first, bands: CN, zone: 'cn' }) });
    }
  });
});
