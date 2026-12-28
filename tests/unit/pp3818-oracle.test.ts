import { describe, expect, it } from 'vitest';
import {
  customsFeeFor,
  customsFor,
  type DutyMode,
  type DutyUnit,
  type PricedGroup,
  type PricedItem,
} from '@/modules/wms/calc/pricing';
import { codePrefixes } from '@/modules/wms/calc/dictionaries';
import { pp3818Records, pp3818Rows } from '@/modules/wms/calc/rates-seed';

/**
 * EVERY code of PP-3818 priced twice (2026-12-28, the owner: «hamma tnved kodda
 * tog'ri ishlayabtimi»): once by the engine over the row the seed writes, and
 * once here from the decree's own SENTENCE («20, но не менее 3 долларов США за
 * пару») in whole numbers. The two share nothing: this file reads the words,
 * never the parsed pct / mode / unit, and has no floating point in it.
 */

/* ---- the law's sentence, read again ---- */

type Law = { pct: bigint; mode: 'advalor' | 'max' | 'plus'; per: bigint; unit: string | null };

/** A printed decimal as thousandths; `null` when it is not one. */
const milli = (s: string): bigint => {
  const [i, f = ''] = s.replace(',', '.').split('.');
  if (f.length > 3) throw new Error(`too fine: ${s}`);
  return BigInt(i!) * 1000n + BigInt(f.padEnd(3, '0'));
};

const UNIT_WORDS: [RegExp, string][] = [
  [/за 1000 шт/, '1000_dona'],
  [/за (каждый )?килограмм/, 'kg'],
  [/за штуку/, 'dona'],
  [/за (каждый )?литр/, 'litr'],
  [/за пару/, 'juft'],
  [/за м2/, 'm2'],
  [/за куб\. см/, 'sm3'],
];

function readLaw(raw: string): Law {
  const text = raw.replace(/\*+$/, '').trim();
  const plain = /^(\d+(?:[.,]\d+)?)$/.exec(text);
  if (plain) return { pct: milli(plain[1]!), mode: 'advalor', per: 0n, unit: null };
  const two = /^(\d+(?:[.,]\d+)?)(, но не менее| \+) (\d+(?:[.,]\d+)?) долл/.exec(text);
  const unit = UNIT_WORDS.find(([re]) => re.test(text))?.[1];
  if (!two || !unit) throw new Error(`a sentence this reader does not know: «${raw}»`);
  return { pct: milli(two[1]!), mode: two[2] === ' +' ? 'plus' : 'max', per: milli(two[3]!), unit };
}

/* ---- the payments, in whole cents ---- */

const half = (a: bigint, b: bigint) => (2n * a + b) / (2n * b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** Quantities are thousandths of the unit; baza is dollars in thousandths. */
function oracle(
  law: Law,
  goods: { baza: bigint; measure: bigint; lawMeasure: bigint }[],
  opts: { certificate: boolean; exempt: boolean; excisePct: bigint; vatFree: boolean },
) {
  const value = half(goods.reduce((s, g) => s + g.baza * g.measure, 0n), 10_000n);
  const ad = half(value * law.pct, 100_000n);
  const amount = goods.reduce((s, g) => s + g.lawMeasure, 0n);
  const spec = half(amount * law.per, law.unit === '1000_dona' ? 10_000_000n : 10_000n);
  let duty = law.mode === 'max' ? max(ad, spec) : law.mode === 'plus' ? ad + spec : ad;
  // BK 300-1: under 10 % → 5, under 20 → 10, under 30 → 15, else 20.
  const band = law.pct < 10_000n ? 5n : law.pct < 20_000n ? 10n : law.pct < 30_000n ? 15n : 20n;
  let extra = opts.certificate ? 0n : half(value * band, 100n);
  if (opts.exempt) [duty, extra] = [0n, 0n];
  const excise = half(value * opts.excisePct, 100n);
  const vat = opts.vatFree ? 0n : half((value + duty + extra + excise) * 12n, 100n);
  return { value, duty, extra, excise, vat, total: duty + extra + excise + vat };
}

const cents = (n: number) => BigInt(Math.round(n * 100));

/** Cargo whose floor wins, cargo whose percentage wins, and an odd one. */
const CARGO = [
  [{ kg: 1250, pcs: 4000, own: 3700, baza: '0.8' }],
  [{ kg: 12, pcs: 9, own: 7, baza: '137.5' }],
  [
    { kg: 333.333, pcs: 1201, own: 0.777, baza: '2.335' },
    { kg: 41.007, pcs: 77, own: 1599.5, baza: '11.99' },
  ],
] as const;

describe('every code of PP-3818, priced from the decree’s own words', () => {
  const rows = pp3818Rows();
  const raws = new Map(pp3818Records().map((r) => [r.code, r.raw]));

  it('the engine and an independent whole-number calculation agree to the cent', () => {
    let priced = 0;
    for (const row of rows) {
      const law = readLaw(raws.get(row.tnvedCode)!);
      for (const cargo of CARGO) {
        for (const certificate of [true, false]) {
          for (const [exempt, vatFree, excisePct] of [
            [false, false, 0],
            [false, false, 10],
            [true, false, 0],
            [true, true, 0],
          ] as const) {
            const items: PricedItem[] = cargo.map((g, i) => ({
              seq: i + 1,
              label: `t${i}`,
              quantity: g.pcs,
              weightKg: g.kg,
              volumeM3: null,
              bazaUsd: Number(g.baza),
              bazaBasis: 'kg',
              measureUnit: (['juft', 'litr', 'm2', 'sm3'] as const).find((u) => u === law.unit) ?? null,
              measureQty: ['juft', 'litr', 'm2', 'sm3'].includes(law.unit ?? '') ? g.own : null,
            }));
            const group: PricedGroup = {
              seq: 1,
              label: row.tnvedCode,
              tnvedCode: row.tnvedCode,
              dutyPct: Number(row.dutyPct),
              vatPct: Number(row.vatPct),
              feeUsd: Number(row.feeUsd),
              dutyMode: row.dutyMode as DutyMode,
              dutySpecific: row.dutySpecific === null ? null : Number(row.dutySpecific),
              dutyUnit: row.dutyUnit as DutyUnit | null,
              excisePct,
              exciseSpecific: null,
              exciseUnit: null,
              hasCertificate: certificate,
              dutyFree: exempt,
              vatFree,
            };
            const got = customsFor(group, items);
            if (!got.ok) throw new Error(`${row.tnvedCode}: ${got.reason}`);
            const want = oracle(
              law,
              cargo.map((g) => ({
                baza: milli(g.baza),
                measure: milli(String(g.kg)),
                lawMeasure: milli(
                  String(law.unit === 'kg' ? g.kg : /dona/.test(law.unit ?? '') ? g.pcs : g.own),
                ),
              })),
              { certificate, exempt, vatFree, excisePct: BigInt(excisePct) },
            );
            const g = got as unknown as Record<string, number>;
            const mine = {
              value: cents(g.valueUsd!),
              duty: cents(g.dutyUsd!),
              extra: cents(g.addDutyUsd!),
              excise: cents(g.exciseUsd!),
              vat: cents(g.vatUsd!),
              total: cents(g.customsUsd!),
            };
            if (Object.keys(want).some((k) => mine[k as keyof typeof mine] !== want[k as keyof typeof want])) {
              expect({ code: row.tnvedCode, certificate, exempt, excisePct, ...mine }).toEqual({
                code: row.tnvedCode,
                certificate,
                exempt,
                excisePct,
                ...want,
              });
            }
            priced += 1;
          }
        }
      }
    }
    expect(priced).toBe(1853 * 3 * 2 * 4);
  });

  it('a ten-digit code is answered by the longest code of the decree above it', () => {
    const codes = new Set(rows.map((r) => r.tnvedCode));
    for (const { tnvedCode: c } of rows) {
      const full = c.padEnd(10, '0');
      const hit = codePrefixes(full).find((p) => codes.has(p));
      const longest = [...codes].filter((x) => full.startsWith(x)).sort((a, b) => b.length - a.length)[0];
      expect(hit, c).toBe(longest);
    }
  });
});

describe('the declaration fee since 2026-09-01 (BHM 440 000)', () => {
  // VMQ-55 as in force from 2026-01-01, typed from the decree.
  it.each([
    [10_000, 1],
    [10_000.01, 1.5],
    [20_000, 1.5],
    [40_000, 2.5],
    [60_000, 4],
    [100_000, 7],
    [200_000, 10],
    [500_000, 15],
    [999_999.99, 20],
    [1_000_000, 25],
  ])('$%d is %d BHM', (valueUsd, bhm) => {
    expect(
      customsFeeFor({ valueUsd, bhmUzs: 440_000, fxUzsPerUsd: 12_500, overrideUsd: null }),
    ).toMatchObject({ ok: true, bhmCoefficient: bhm, feeUsd: Math.round(bhm * 3520) / 100 });
  });
});
