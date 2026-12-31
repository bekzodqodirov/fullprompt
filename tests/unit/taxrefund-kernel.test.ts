import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { ROLE_MATRIX, WAREHOUSE_SCOPED_ROLES, type RoleCode } from '@/modules/platform/rbac/catalog';
import {
  FOUNDERS,
  MUTE_GROUPS,
  UNMUTABLE_TYPES,
  groupsFromList,
  isTelegramMuted,
  listFromGroups,
  type MuteGroup,
} from '@/modules/platform/notifications/mutes';
import { NIGHT_SILENT_TYPES } from '@/modules/platform/notifications/night';
import { openRequestSql, openRequests } from '@/modules/wms/calc/service';
import { hisobDealOwner, isHisPrixod, mayHisoblatish, mayRefileReceipt, type RefileFacts } from '@/modules/wms/deals/door';
import { mayMarkTaxRefund } from '@/modules/wms/receipts/tax-refund-door';

/**
 * The kernel of 0153 (docs/TAX-REFUND-BITIMSIZ.md §J): the two doors walked
 * over every SEEDED role (the matrix is his to edit with checkboxes, so the
 * honest question is «what does each of his roles get»), the owner rule of a
 * deal born from «🧮 Hisoblatishga yuborish», the alias-taking «open request»
 * and the two new messages' mute homes.
 */
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

type Actor = { id: string; permissions: { has(code: string): boolean }; warehouseScoped: boolean };
const actorFor = (role: RoleCode, id = 'me'): Actor => {
  const set = new Set<string>(ROLE_MATRIX[role]);
  return { id, permissions: { has: (c) => set.has(c) }, warehouseScoped: WAREHOUSE_SCOPED_ROLES.includes(role) };
};

const NOBODYS: RefileFacts = {
  clientManagerId: 'someone-else',
  stampedSellerId: 'someone-else',
  standingDealId: null,
  standingDealOwnerId: null,
};
const MINE: RefileFacts = { ...NOBODYS, clientManagerId: 'me' };
const confirmed = (f: RefileFacts) => ({ ...f, status: 'confirmed', voided: false });

describe('the tax-refund door — his 2b, over every seeded role', () => {
  // Who may tick on SOMEBODY ELSE's prixod (the office) and on HIS OWN.
  const EXPECTED: Record<RoleCode, { others: boolean; own: boolean }> = {
    super_admin: { others: true, own: true },
    admin: { others: true, own: true },
    logist: { others: true, own: true },
    ved_manager: { others: true, own: true },
    // «skladchi qo‘ymaydi» — scoped, whatever the matrix gives them.
    warehouse_manager: { others: false, own: false },
    warehouse_operator: { others: false, own: false },
    // The malumotchi (0180) answers for the clients nobody else asks.
    info_clerk: { others: true, own: true },
    // The seller: his own prixod only.
    sales_manager: { others: false, own: true },
    accountant: { others: false, own: false },
    viewer: { others: false, own: false },
  };

  it('names every seeded role', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(Object.keys(ROLE_MATRIX).sort());
  });

  for (const role of Object.keys(ROLE_MATRIX) as RoleCode[]) {
    it(role, () => {
      const a = actorFor(role);
      expect(mayMarkTaxRefund(a, confirmed(NOBODYS)), 'others').toBe(EXPECTED[role].others);
      expect(mayMarkTaxRefund(a, confirmed(MINE)), 'own').toBe(EXPECTED[role].own);
    });
  }

  it('a warehouse-SCOPED person never marks, even one the owner ticked «Rejalar» and «Lidlar» for (an invented role)', () => {
    const set = new Set(['plans.manage', 'ved.docs', 'crm.leads']);
    const scoped = { id: 'me', permissions: { has: (c: string) => set.has(c) }, warehouseScoped: true };
    expect(mayMarkTaxRefund(scoped, confirmed(NOBODYS))).toBe(false);
    expect(mayMarkTaxRefund(scoped, confirmed(MINE))).toBe(false);
    expect(mayHisoblatish(scoped, MINE)).toBe(false);
  });

  it('a voided or unconfirmed prixod is nobody’s to mark, the office included', () => {
    const logist = actorFor('logist');
    expect(mayMarkTaxRefund(logist, { ...NOBODYS, status: 'confirmed', voided: true })).toBe(false);
    expect(mayMarkTaxRefund(logist, { ...NOBODYS, status: 'draft', voided: false })).toBe(false);
  });

  it('a view_all seller is NOT the office here (the refile door would have let him in)', () => {
    const set = new Set(['crm.leads', 'crm.leads.view_all']);
    const head = { id: 'me', permissions: { has: (c: string) => set.has(c) }, warehouseScoped: false };
    expect(mayRefileReceipt(head.permissions, head.id, NOBODYS)).toBe(true);
    expect(mayMarkTaxRefund(head, confirmed(NOBODYS))).toBe(false);
    expect(mayMarkTaxRefund(head, confirmed(MINE))).toBe(true);
  });

  it('«his» is one spelling — the three clauses, each alone', () => {
    expect(isHisPrixod('me', MINE)).toBe(true);
    expect(isHisPrixod('me', { ...NOBODYS, stampedSellerId: 'me' })).toBe(true);
    expect(isHisPrixod('me', { ...NOBODYS, standingDealId: 'd', standingDealOwnerId: 'me' })).toBe(true);
    expect(isHisPrixod('me', NOBODYS)).toBe(false);
  });
});

describe('«🧮 Hisoblatishga yuborish» — the door (§J9)', () => {
  const EXPECTED: Record<RoleCode, { others: boolean; own: boolean }> = {
    super_admin: { others: true, own: true },
    admin: { others: true, own: true },
    // The logist holds crm.leads + clients.manage: he clears the morning list.
    logist: { others: true, own: true },
    // 17a: a deal's birth and terms are the seller's — the VED RECEIVES the job.
    ved_manager: { others: false, own: false },
    warehouse_manager: { others: false, own: false },
    warehouse_operator: { others: false, own: false },
    info_clerk: { others: false, own: false },
    sales_manager: { others: false, own: true },
    accountant: { others: false, own: false },
    viewer: { others: false, own: false },
  };

  it('names every seeded role', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(Object.keys(ROLE_MATRIX).sort());
  });

  for (const role of Object.keys(ROLE_MATRIX) as RoleCode[]) {
    it(role, () => {
      const a = actorFor(role);
      expect(mayHisoblatish(a, NOBODYS), 'others').toBe(EXPECTED[role].others);
      expect(mayHisoblatish(a, MINE), 'own').toBe(EXPECTED[role].own);
    });
  }

  it('the owner of the born deal: his own press → his; the office’s → the client’s seller; nobody to hear → the presser', () => {
    expect(hisobDealOwner({ presserId: 'p', viaOwn: true, clientSeller: 's' })).toBe('p');
    expect(hisobDealOwner({ presserId: 'logist', viaOwn: false, clientSeller: 's' })).toBe('s');
    expect(hisobDealOwner({ presserId: 'logist', viaOwn: false, clientSeller: null })).toBe('logist');
  });
});

describe('«open» on an alias — one home with the drizzle export (§J7, SENT-4)', () => {
  it('the two render the same column, differing only by the qualifier', () => {
    const dialect = new PgDialect();
    const drizzle = dialect.sqlToQuery(openRequests).sql;
    const aliased = dialect.sqlToQuery(openRequestSql('cr')).sql;
    expect(drizzle).toContain('"calc_requests"."completed_at"');
    expect(aliased).toBe(drizzle.replace('"calc_requests"."completed_at"', 'cr.completed_at'));
  });

  it('refuses an alias that is not a bare name', () => {
    expect(() => openRequestSql('cr; drop')).toThrow();
  });
});

describe('the two new messages’ mute homes (§J6, §J8)', () => {
  const none = Object.fromEntries((Object.keys(MUTE_GROUPS) as MuteGroup[]).map((g) => [g, false])) as Record<
    MuteGroup,
    boolean
  >;

  it('«🧾 Tax refund» is a group of its own, born whole — no OTHER box silences it', () => {
    // Its morning list joined in 0169: a newcomer, never a founder.
    expect(MUTE_GROUPS.taxRefund).toEqual(['TaxRefundTruck', 'TaxRefundPending']);
    expect(FOUNDERS.taxRefund).toEqual(['TaxRefundTruck']);
    for (const g of Object.keys(MUTE_GROUPS) as MuteGroup[]) {
      if (g !== 'taxRefund') expect(MUTE_GROUPS[g] as readonly string[], g).not.toContain('TaxRefundTruck');
    }
    const everythingElse = listFromGroups(false, { ...Object.fromEntries((Object.keys(MUTE_GROUPS) as MuteGroup[]).map((g) => [g, true])) as Record<MuteGroup, boolean>, taxRefund: false });
    expect(isTelegramMuted(everythingElse, 'TaxRefundTruck')).toBe(false);
    expect(groupsFromList(everythingElse).groups.taxRefund).toBe(false);
  });

  it('its own box mutes it, «all» still does, it is not unmutable, and it waits for the morning', () => {
    const own = listFromGroups(false, { ...none, taxRefund: true });
    expect(own).toEqual(['TaxRefundTruck', 'TaxRefundPending']);
    expect(isTelegramMuted(own, 'TaxRefundTruck')).toBe(true);
    expect(isTelegramMuted(['all'], 'TaxRefundTruck')).toBe(true);
    expect((UNMUTABLE_TYPES as readonly string[]).includes('TaxRefundTruck')).toBe(false);
    expect(NIGHT_SILENT_TYPES.has('TaxRefundTruck')).toBe(true);
  });

  it('the /profile form posts its box (replace-all: an undrawn box would read «unmuted»)', () => {
    expect(read('src/app/(protected)/profile/page.tsx')).toContain('name="mute_taxRefund"');
  });

  it('«Bitimsiz / hisobsiz yuk» rides the morning calls box — a newcomer, never a founder', () => {
    expect(MUTE_GROUPS.calls as readonly string[]).toContain('CargoNoCalc');
    expect(MUTE_GROUPS.digest as readonly string[]).not.toContain('CargoNoCalc');
    expect(Object.values(FOUNDERS).flat()).not.toContain('CargoNoCalc');
  });
});
