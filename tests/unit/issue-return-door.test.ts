import { describe, expect, it } from 'vitest';
import { ROLE_MATRIX, WAREHOUSE_SCOPED_ROLES, type RoleCode } from '@/modules/platform/rbac/catalog';
import { returnRight } from '@/modules/wms/issue/return-door';

/**
 * «Qaytarish» (docs/YUK-BERISH.md §4, his 5a: «shu kuni skladchining o'zi,
 * keyin faqat admin»). Two clocks can get this wrong — the server's UTC day
 * turns at 05:00 in Tashkent, so a door keyed on it would shut on a keeper in
 * the middle of his morning and open on yesterday's handovers every night —
 * so every instant below is written in UTC and judged by Tashkent's midnight,
 * which is 19:00Z.
 */
const TAS = '00000000-0000-4000-8000-00000000d001';
const AND = '00000000-0000-4000-8000-00000000d002';

function actor(role: RoleCode, over: { warehouseIds?: string[]; roles?: string[] } = {}) {
  return {
    permissions: new Set<string>(ROLE_MATRIX[role]),
    roles: over.roles ?? [role],
    warehouseScoped: WAREHOUSE_SCOPED_ROLES.includes(role),
    warehouseIds: over.warehouseIds ?? [TAS],
  };
}
const handed = (at: string, warehouseId = TAS) => ({ warehouseId, createdAt: new Date(at) });
const keeper = actor('warehouse_operator');

describe('the keeper, on the handover’s own Tashkent day', () => {
  it('takes his own mistake back without waiting for anybody', () => {
    expect(returnRight(keeper, handed('2026-12-22T08:00:00Z'), new Date('2026-12-22T08:01:00Z'))).toBe('same_day');
  });

  it('until 23:59:59 in Tashkent, and not one second into the next day', () => {
    const morning = handed('2026-12-22T04:00:00Z');
    expect(returnRight(keeper, morning, new Date('2026-12-22T18:59:59.999Z'))).toBe('same_day');
    expect(returnRight(keeper, morning, new Date('2026-12-22T19:00:00.000Z'))).toBeNull();
  });

  it('a handover of 01:00 belongs to the day it was made on, though UTC still calls it yesterday', () => {
    // 2026-12-21T20:00Z is 01:00 on the 22nd in Tashkent.
    const night = handed('2026-12-21T20:00:00Z');
    expect(returnRight(keeper, night, new Date('2026-12-22T10:00:00Z'))).toBe('same_day');
    expect(returnRight(keeper, night, new Date('2026-12-22T19:30:00Z'))).toBeNull();
  });

  it('a handover of 23:59 is yesterday’s a minute later, though UTC says «today»', () => {
    expect(returnRight(keeper, handed('2026-12-22T18:59:00Z'), new Date('2026-12-22T19:00:30Z'))).toBeNull();
  });

  it('the same hour of the day before is not «today»', () => {
    expect(returnRight(keeper, handed('2026-12-21T08:00:00Z'), new Date('2026-12-22T08:00:00Z'))).toBeNull();
    expect(returnRight(keeper, handed('2025-12-22T08:00:00Z'), new Date('2026-12-22T08:00:00Z'))).toBeNull();
  });
});

describe('the admins, on any day', () => {
  it('by ROLE — months later as well as at the counter', () => {
    for (const role of ['super_admin', 'admin'] as RoleCode[]) {
      expect(returnRight(actor(role, { warehouseIds: [] }), handed('2026-01-02T08:00:00Z'), new Date('2026-12-22T08:00:00Z'))).toBe('admin');
      expect(returnRight(actor(role, { warehouseIds: [] }), handed('2026-12-22T07:00:00Z'), new Date('2026-12-22T08:00:00Z'))).toBe('admin');
    }
  });

  it('nobody else, whatever they hold: tomorrow the logist and the manager ask an admin', () => {
    const next = new Date('2026-12-23T08:00:00Z');
    const later = (Object.keys(ROLE_MATRIX) as RoleCode[]).filter((role) => returnRight(actor(role), handed('2026-12-22T08:00:00Z'), next));
    expect(later.sort()).toEqual(['admin', 'super_admin']);
  });

  it('a permission every admin holds is not the role', () => {
    // An invented role with every grant in the book is still not «admin» (#170).
    const everything = { ...actor('super_admin'), roles: ['yordamchi'] };
    expect(returnRight(everything, handed('2026-12-22T08:00:00Z'), new Date('2026-12-23T08:00:00Z'))).toBeNull();
    expect(returnRight(everything, handed('2026-12-22T08:00:00Z'), new Date('2026-12-22T09:00:00Z'))).toBe('same_day');
  });

  it('a keeper who is ALSO an admin keeps the admin’s right', () => {
    const both = { ...keeper, roles: ['warehouse_operator', 'admin'] };
    expect(returnRight(both, handed('2026-12-20T08:00:00Z'), new Date('2026-12-22T08:00:00Z'))).toBe('admin');
  });
});

describe('whose warehouse it is', () => {
  const now = new Date('2026-12-22T09:00:00Z');
  const today = (warehouseId: string) => handed('2026-12-22T08:00:00Z', warehouseId);

  it('a keeper takes nothing back at a warehouse that is not his', () => {
    expect(returnRight(keeper, today(AND), now)).toBeNull();
    expect(returnRight(actor('warehouse_operator', { warehouseIds: [] }), today(TAS), now)).toBeNull();
    expect(returnRight(actor('warehouse_operator', { warehouseIds: [AND, TAS] }), today(TAS), now)).toBe('same_day');
  });

  it('and the scope binds an admin whose account IS scoped to a warehouse', () => {
    const scoped = { ...actor('admin', { warehouseIds: [AND] }), warehouseScoped: true };
    expect(returnRight(scoped, today(TAS), now)).toBeNull();
    expect(returnRight(scoped, today(AND), now)).toBe('admin');
  });
});

describe('who hands cargo out at all', () => {
  it('on the day itself: exactly the seeded roles that hold «scan.issue»', () => {
    const now = new Date('2026-12-22T09:00:00Z');
    const rights = (Object.keys(ROLE_MATRIX) as RoleCode[])
      .map((role) => [role, returnRight(actor(role), handed('2026-12-22T08:00:00Z'), now)] as const)
      .filter(([, right]) => right !== null)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    expect(rights).toEqual([
      ['admin', 'admin'],
      ['logist', 'same_day'],
      ['super_admin', 'admin'],
      ['warehouse_manager', 'same_day'],
      ['warehouse_operator', 'same_day'],
    ]);
  });
});
