import { describe, expect, it } from 'vitest';
import { maySeeSellerCargo } from '@/modules/wms/staff/door';
import { SETTING_DEFAULTS, SETTING_VALIDATORS } from '@/modules/platform/settings/service';

const actor = (id: string, ...codes: string[]) => ({ id, permissions: new Set(codes) });

describe('whose cargo list a person may open', () => {
  it('one’s own, always', () => {
    expect(maySeeSellerCargo(actor('a', 'crm.leads'), 'a')).toBe(true);
  });
  it('a colleague’s only for the payroll and the owner’s audience', () => {
    expect(maySeeSellerCargo(actor('a', 'crm.leads', 'reports.own_clients'), 'b')).toBe(false);
    expect(maySeeSellerCargo(actor('a', 'ved.docs', 'finance.manage'), 'b')).toBe(false);
    expect(maySeeSellerCargo(actor('a', 'finance.expenses'), 'b')).toBe(true);
    expect(maySeeSellerCargo(actor('a', 'finance.reports'), 'b')).toBe(true);
  });
});

describe('the seller’s percent setting', () => {
  it('ships at the owner’s 50', () => expect(SETTING_DEFAULTS.upsale_seller_pct).toBe(50));
  it('takes 1..100 and a real day, nothing else', () => {
    const pct = SETTING_VALIDATORS.upsale_seller_pct!;
    expect(['1', '50', '100'].every(pct)).toBe(true);
    expect(['', '0', '101', '-5', '50.5', '50%', 'abc'].some(pct)).toBe(false);
    const from = SETTING_VALIDATORS.upsale_seller_pct_from!;
    expect(['', '2027-01-01'].every(from)).toBe(true);
    expect(['2027-02-30', '01.01.2027', 'x'].some(from)).toBe(false);
  });
});
