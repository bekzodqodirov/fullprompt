import { describe, expect, it } from 'vitest';
import {
  lgotaCovers,
  lgotaInCalc,
  lgotaPatch,
  lgotasForCode,
  lgotaState,
  type LgotaRow,
} from '@/modules/wms/calc/lgota-rule';
import { lgotaSeedLists, lgotaSeedRows } from '@/modules/wms/calc/lgota-seed';
import rates from '@/modules/wms/calc/pp3818-rates.json';

/**
 * 0173 — which act speaks about a code on a day, and what its press writes.
 */
const row = (over: Partial<LgotaRow>): LgotaRow => ({
  id: 'a',
  codePrefix: '7605',
  exceptPrefixes: [],
  dutyPct: 0,
  vatFree: false,
  goods: null,
  condition: null,
  act: 'PQ-1',
  actUrl: null,
  validFrom: '2026-01-01',
  validTo: null,
  checked: false,
  ...over,
});
const law = { dutyFree: false, vatFree: false, dutyPct: 5, dutyMode: 'advalor' as const };

describe('which code a row covers', () => {
  it('its own prefix, never a neighbour, never a code the act cut out', () => {
    expect(lgotaCovers(row({}), '7605110000')).toBe(true);
    expect(lgotaCovers(row({}), '7606110000')).toBe(false);
    // A block typed as a heading is not proven to be the act's subheading.
    expect(lgotaCovers(row({ codePrefix: '760511' }), '7605')).toBe(false);
    expect(lgotaCovers(row({ exceptPrefixes: ['760511'] }), '7605110000')).toBe(false);
    expect(lgotaCovers(row({ exceptPrefixes: ['760511'] }), '7605190000')).toBe(true);
    expect(lgotaCovers(row({}), '')).toBe(false);
  });
});

describe('the last day', () => {
  const until = row({ validTo: '2026-12-31' });
  it('covers 31 December and not 1 January', () => {
    expect(lgotaState(until, '2026-12-31')).toBe('ending');
    expect(lgotaState(until, '2027-01-01')).toBe('ended');
    expect(lgotaState(until, '2026-10-01')).toBe('active');
  });
  it('is not offered before its first day, and is forgotten half a year after the last', () => {
    expect(lgotaState(until, '2025-12-31')).toBeNull();
    expect(lgotaState(until, '2027-08-01')).toBeNull();
    expect(lgotaState(row({}), '2040-01-01')).toBe('active');
  });
  it('an ended row stands below one in force, however exact it is', () => {
    const list = lgotasForCode(
      [row({ id: 'old', codePrefix: '7605110000', validTo: '2026-12-31' }), row({ id: 'new', dutyPct: 3 })],
      '7605110000',
      '2027-01-10',
    );
    expect(list.map((l) => [l.id, l.state])).toEqual([
      ['new', 'active'],
      ['old', 'ended'],
    ]);
  });
});

describe('what the press writes', () => {
  it('a zero duty is the exemption tick, so the additional duty goes with it', () => {
    expect(lgotaPatch(row({}), law)).toEqual({ dutyPct: 5, dutyFree: true, vatFree: false });
  });
  it('a lower duty is a plain percentage and drops the «at least $3» floor', () => {
    expect(lgotaPatch(row({ dutyPct: 3 }), { ...law, dutyMode: 'max' })).toEqual({
      dutyPct: 3,
      dutyFree: false,
      vatFree: false,
      dutyMode: 'advalor',
    });
  });
  it('a VAT-only row leaves the duty alone, and a duty row keeps a ticked VAT', () => {
    expect(lgotaPatch(row({ dutyPct: null, vatFree: true }), law)).toEqual({
      dutyPct: 5,
      dutyFree: false,
      vatFree: true,
    });
    expect(lgotaPatch(row({}), { ...law, vatFree: true }).vatFree).toBe(true);
  });
  it('«hisobga olingan» is said only when the block charges no more than the act', () => {
    expect(lgotaInCalc(row({}), law)).toBe(false);
    expect(lgotaInCalc(row({}), { ...law, dutyFree: true })).toBe(true);
    expect(lgotaInCalc(row({ dutyPct: 5 }), law)).toBe(true);
    // 5 % with a dollar floor under it can charge more than a flat 5 %.
    expect(lgotaInCalc(row({ dutyPct: 5 }), { ...law, dutyMode: 'max' })).toBe(false);
    expect(lgotaInCalc(row({ vatFree: true }), { ...law, dutyFree: true })).toBe(false);
  });
});

describe('the published lists', () => {
  const rows = lgotaSeedRows();
  it('are whole: 966 rows, every seed key once', () => {
    expect(lgotaSeedLists().map((l) => [l.key, l.rows.length])).toEqual([
      ['pp5262', 129],
      ['tmp2026', 39],
      ['pp251', 5],
      ['up145', 28],
      ['up41', 43],
      ['vm352', 719],
      ['pp3818lig', 1],
      ['pp3818zar', 2],
    ]);
    expect(new Set(rows.map((r) => r.seedKey)).size).toBe(966);
  });
  it('every row fits the table: digits, exceptions inside the code, a link, real dates', () => {
    for (const r of rows) {
      expect(r.codePrefix).toMatch(/^\d{2,10}$/);
      for (const x of r.exceptPrefixes) {
        expect(x.startsWith(r.codePrefix) && x.length > r.codePrefix.length, r.seedKey).toBe(true);
      }
      expect(r.actUrl).toMatch(/^https:\/\//);
      expect(r.validFrom < r.validTo).toBe(true);
    }
  });
  it('every code exists in the customs tariff itself', () => {
    const codes = (rates as { code?: string; c?: string }[]).map((r) => String(r.code ?? r.c));
    expect(codes.length).toBeGreaterThan(1000);
    const lost = rows.filter(
      (r) => !codes.some((c) => c.startsWith(r.codePrefix) || r.codePrefix.startsWith(c)),
    );
    expect(lost.map((r) => r.seedKey)).toEqual([]);
  });
  it('decree 352 frees the VAT too, ends with the open-ended lgotas and says its condition — and only that list does', () => {
    const free = rows.filter((r) => r.vatFree);
    expect(free.length).toBe(719);
    for (const r of free) {
      expect(r).toMatchObject({ vatFree: true, validTo: '2028-12-31', dutyPct: '0.000' });
      expect(r.seedKey.startsWith('vm352:')).toBe(true);
      expect(r.condition).toContain('3 yildan oshmagan');
      expect(r.goods?.length).toBeGreaterThan(0);
    }
    // The act glues several codes into one cell in three places.
    const codes = free.map((r) => r.codePrefix);
    expect(codes).toEqual(expect.arrayContaining(['8702901190', '8702400009', '9018905001']));
    expect(free.find((r) => r.codePrefix === '8802')?.condition).toContain('aviakompaniya');
    // Textile air conditioners ended on 01.01.2026; the rabbit-farm row of the same code stands.
    expect(free.find((r) => r.codePrefix === '8415830000')?.goods).not.toMatch(/to‘qimachilik/i);
  });
  it('aluminium wire is free until the end of 2026 — the case that began this', () => {
    const mine = rows.map((r, i) => row({ ...r, id: String(i), dutyPct: Number(r.dutyPct) }));
    expect(lgotasForCode(mine, '7605110000', '2026-12-28')[0]).toMatchObject({ dutyPct: 0, state: 'ending' });
    expect(lgotasForCode(mine, '7605110000', '2027-01-01').every((l) => l.state === 'ended')).toBe(true);
  });
});
