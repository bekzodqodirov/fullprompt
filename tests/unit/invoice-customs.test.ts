import { describe, expect, it } from 'vitest';
import { invoiceCustoms, rowCustoms, type CustomsRow, type InvoiceLaw } from '@/modules/wms/documents/invoice-customs';

/** The edited invoice's customs estimate (docs/FURA-INVOYSI.md): the VED engine over the chosen reference's value. */
const law = (over: Partial<InvoiceLaw> = {}): InvoiceLaw => ({
  dutyPct: 10, vatPct: 12, dutyMode: 'advalor', dutySpecific: null, dutyUnit: null, lgota: false, excise: false, ...over,
});
const row = (over: Partial<CustomsRow> = {}): CustomsRow => ({
  key: 'a', code: '8471607000', unit: 'шт', quantity: 200, netto: 40, ref: { unit: 'dona', priceUsd: 5 }, ...over,
});
const gap = (r: Partial<CustomsRow>, l: InvoiceLaw | null = law()) => {
  const res = rowCustoms(row(r), l, true);
  return res.ok ? 'ok' : [res.gap, res.need].filter(Boolean).join(' ');
};

it('is worked by hand: 200 × $5 = 1000; duty 100; VAT 12 % of 1100 = 132', () => {
  expect(rowCustoms(row(), law(), true)).toMatchObject({ ok: true, figures: { valueUsd: 1000, dutyUsd: 100, vatUsd: 132, customsUsd: 232 } });
});

it('a kilo reference is taken by the netto; the law’s floor by the count', () => {
  // 40 kg × $3 = 120; 10 % = 12, but never less than $0.2 a piece = 40; VAT 12 % of 160 = 19.2.
  const res = rowCustoms(row({ ref: { unit: 'kg', priceUsd: 3 } }), law({ dutyMode: 'max', dutySpecific: 0.2, dutyUnit: 'dona' }), true);
  expect(res).toMatchObject({ ok: true, figures: { valueUsd: 120, dutyUsd: 40, vatUsd: 19.2 } });
});

it('without a certificate the additional duty joins', () => {
  // A 10 % code: +10 % (BK 300-1's own band), VAT 12 % of 1200.
  expect(rowCustoms(row(), law(), false)).toMatchObject({ ok: true, figures: { addDutyUsd: 100, vatUsd: 144 } });
});

it('every missing thing is named, never priced at zero', () => {
  expect(gap({ code: '' })).toBe('no_code');
  expect(gap({ code: '8471' })).toBe('code_short');
  expect(gap({}, null)).toBe('no_rate');
  expect(gap({ ref: null })).toBe('no_ref');
  expect(gap({ quantity: 0 })).toBe('no_quantity');
  // The reference counts pieces, the row still stands in kilos.
  expect(gap({ unit: 'кг', quantity: 40 })).toBe('unit шт');
  expect(gap({}, law({ dutyMode: 'max', dutySpecific: 1, dutyUnit: 'juft' }))).toBe('unit пара');
});

describe('the total', () => {
  const opts = { hasCertificate: true, bhmUzs: 440_000, fxUzsPerUsd: 11_000 };
  const laws = { '8471607000': law() };
  it('is the rows and one fee: 232 + 232 + 1 BHM ($40)', () => {
    // $2000 declared stands in the first tier: 1 × 440 000 ÷ 11 000.
    const res = invoiceCustoms([row(), row({ key: 'b' })], laws, opts);
    expect(res).toMatchObject({ totalUsd: 504, feeUsd: 40, readyUsd: 464, gaps: [] });
  });
  it('a row that cannot be priced leaves no total and is named', () => {
    const res = invoiceCustoms([row(), row({ key: 'b', ref: null })], laws, opts);
    expect(res).toMatchObject({ totalUsd: null, feeUsd: null, readyUsd: 232, gaps: ['b'] });
  });
  it('no so’m rate, no total', () => {
    expect(invoiceCustoms([row()], laws, { ...opts, fxUzsPerUsd: null }).totalUsd).toBeNull();
  });
});
