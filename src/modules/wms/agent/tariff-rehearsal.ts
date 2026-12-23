import type { FreightBand } from '../calc/pricing';
import { TRUCK_ZONE, truckEstimate, type TruckResult } from './estimate';
import { SITE_TARIFF, type SiteTariff } from './site-estimate';

/**
 * Stage 4 «Sana» (docs/ai-toliq/qurish/STAGE-4-6.md, P6; DECISIONS #1880): the website's truck table ends on
 * `SITE_TARIFF.validThrough` (31.12.2026) and from the next morning the AI prices from /admin/tarif's China column
 * alone. This is the REHEARSAL of that night: the same twenty loads priced by the ONE arithmetic the tool and the
 * re-price use (`truckEstimate`), once on the last day of the website and once on the first day after it, so he can
 * read before the date what every customer will be told on the first of January. Pure — the script
 * (`scripts/agent-tariff-rehearsal.ts`) reads the two columns and the gate, this compares.
 */

/** Twenty loads across every band of his column: the customer's own two figures, kg and m³. */
export const REHEARSAL_LOADS: readonly { kg: number; m3: number }[] = [
  { kg: 60, m3: 0.5 },
  { kg: 80, m3: 1 },
  { kg: 120, m3: 1 },
  { kg: 300, m3: 2 },
  { kg: 350, m3: 2 },
  { kg: 600, m3: 3 },
  { kg: 700, m3: 3 },
  { kg: 1100, m3: 4 },
  { kg: 1600, m3: 5 },
  { kg: 1900, m3: 5 },
  { kg: 2600, m3: 6 },
  { kg: 3800, m3: 8 },
  { kg: 6000, m3: 10 },
  { kg: 6900, m3: 10 },
  { kg: 3200, m3: 4 },
  { kg: 2850, m3: 3 },
  { kg: 2100, m3: 2 },
  { kg: 2400, m3: 1.5 },
  { kg: 150, m3: 0.3 },
  { kg: 12_000, m3: 60 },
];

/** What a customer with this load is told on one day: the tool's minimum comes first, then the arithmetic. */
export type RehearsalAnswer = { kind: 'below_minimum' } | { kind: 'priced'; result: TruckResult };

export interface RehearsalRow {
  kg: number;
  m3: number;
  last: RehearsalAnswer;
  first: RehearsalAnswer;
  /**
   * same — the same total, rate, unit and days both days; moved — priced both days, something differs; lost — priced
   * on the last day, refused on the first (that customer gets no figure from the 1st); gained — the other way round;
   * refused — refused both days; minimum — below the company's minimum both days (no figure ever, by design).
   */
  verdict: 'same' | 'moved' | 'lost' | 'gained' | 'refused' | 'minimum';
}

/** The day after `day` (YYYY-MM-DD), as a calendar day. */
export function dayAfter(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The two days rehearsed: the website's last, and the first day priced from /admin/tarif alone. */
export function rehearsalDays(t: SiteTariff = SITE_TARIFF): { last: string; first: string } {
  return { last: t.validThrough, first: dayAfter(t.validThrough) };
}

function answer(
  load: { kg: number; m3: number },
  day: string,
  bands: readonly FreightBand[],
  belowMinimum: (load: { kg: number; m3: number }) => boolean,
  t: SiteTariff,
): RehearsalAnswer {
  if (belowMinimum(load)) return { kind: 'below_minimum' };
  return { kind: 'priced', result: truckEstimate({ kg: load.kg, m3: load.m3, day, bands, zone: TRUCK_ZONE }, t) };
}

function okOf(a: RehearsalAnswer) {
  return a.kind === 'priced' && a.result.ok ? a.result.figure : null;
}

/**
 * Price every load on both days. `belowMinimum` is the tool's own floor (`belowTruckMinimumFacts`), handed in so this
 * file stays pure; `lastBands` / `firstBands` are the China column as it stands on each day (`tariffFor`).
 */
export function rehearse(input: {
  lastBands: readonly FreightBand[];
  firstBands: readonly FreightBand[];
  belowMinimum: (load: { kg: number; m3: number }) => boolean;
  loads?: readonly { kg: number; m3: number }[];
  t?: SiteTariff;
}): RehearsalRow[] {
  const t = input.t ?? SITE_TARIFF;
  const { last, first } = rehearsalDays(t);
  return (input.loads ?? REHEARSAL_LOADS).map((load) => {
    const a = answer(load, last, input.lastBands, input.belowMinimum, t);
    const b = answer(load, first, input.firstBands, input.belowMinimum, t);
    const fa = okOf(a);
    const fb = okOf(b);
    let verdict: RehearsalRow['verdict'];
    if (a.kind === 'below_minimum' && b.kind === 'below_minimum') verdict = 'minimum';
    else if (fa && fb) {
      const same =
        Math.abs(fa.total - fb.total) < 0.005 &&
        Math.abs(fa.rate - fb.rate) < 0.005 &&
        fa.unit === fb.unit &&
        fa.days?.[0] === fb.days?.[0] &&
        fa.days?.[1] === fb.days?.[1];
      verdict = same ? 'same' : 'moved';
    } else if (fa) verdict = 'lost';
    else if (fb) verdict = 'gained';
    else verdict = 'refused';
    return { kg: load.kg, m3: load.m3, last: a, first: b, verdict };
  });
}

const REFUSAL_WORDS: Record<string, string> = {
  size: 'juda kichik yoki juda katta yuk',
  min_total: '$50 dan kichik',
  site_refused: 'sayt jadvali rad etdi',
  tariff_mismatch: 'sayt va /admin/tarif farq qiladi',
  tariff_refused: '/admin/tarif da mos qator yo‘q',
};

/** One answer in his words, for the script's table. */
export function answerWords(a: RehearsalAnswer): string {
  if (a.kind === 'below_minimum') return 'minimaldan kam — narx aytilmaydi';
  const r = a.result;
  if (!r.ok) return `RAD: ${REFUSAL_WORDS[r.reason] ?? r.reason}${r.detail ? ` (${r.detail})` : ''} → hisoblatishga`;
  const f = r.figure;
  const unit = f.unit === 'kg' ? 'kg' : 'kub';
  const from = f.source === 'site' ? 'sayt' : 'jadval';
  return `$${f.total.toFixed(2)} ($${f.rate}/${unit}, ${f.days ? `${f.days[0]}–${f.days[1]} kun, ` : ''}${from})`;
}
