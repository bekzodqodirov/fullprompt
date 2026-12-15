import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asc, eq, sql } from 'drizzle-orm';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  batches,
  boxes,
  leadStages,
  leads,
  partners,
  partnerTypes,
  roles,
  userRoles,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { globalSearch, type SearchActor } from '@/modules/wms/search/service';

/**
 * The search's fences, against real rows.
 *
 * The rule this file exists to hold: a search that finds more than the
 * screens do is a back door (`wms/bot/lookup.ts`). Every assertion below is
 * one screen's own rule, asked of the search instead.
 */

const SUFFIX = String(Date.now()).slice(-7);

const ALL = new Set([
  'crm.leads',
  'crm.leads.view_all',
  'clients.manage',
  'finance.view',
  'plans.manage',
]);

let owner = '';
let colleague = '';
let boxCode = '';
let boxWarehouse = '';
let otherWarehouse = '';
let leadName = '';

function actorOf(over: Partial<SearchActor>): SearchActor {
  return {
    id: owner,
    permissions: ALL,
    warehouseScoped: false,
    warehouseIds: [],
    ...over,
  };
}

beforeAll(async () => {
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(roles.code, 'super_admin'))
    .limit(1);
  owner = admins[0]!.id;
  const others = await db.select({ id: users.id }).from(users).limit(5);
  colleague = others.find((row) => row.id !== owner)!.id;

  const placed = await db
    .select({ code: boxes.shortCode, warehouseId: boxes.currentWarehouseId })
    .from(boxes)
    .where(sql`${boxes.currentWarehouseId} IS NOT NULL AND ${boxes.currentBatchId} IS NULL`)
    .limit(1);
  boxCode = placed[0]!.code;
  boxWarehouse = placed[0]!.warehouseId!;

  const houses = await db
    .select({ id: warehouses.id })
    .from(warehouses)
    .orderBy(asc(warehouses.code));
  otherWarehouse = houses.find((row) => row.id !== boxWarehouse)!.id;

  // A lead of my own, so the ownership rule has something to hide.
  const [stage] = await db.select().from(leadStages).orderBy(asc(leadStages.sortOrder)).limit(1);
  leadName = `Qidiruv sinov ${SUFFIX}`;
  await db.insert(leads).values({
    name: leadName,
    stageId: stage!.id,
    ownerId: colleague,
    createdBy: owner,
  });

  const [type] = await db.select().from(partnerTypes).limit(1);
  await db.insert(partners).values({
    name: `Qidiruv partner ${SUFFIX}`,
    typeId: type!.id,
    createdBy: owner,
  });
});

afterAll(async () => {
  await db.delete(leads).where(eq(leads.name, leadName));
  await db.delete(partners).where(eq(partners.name, `Qidiruv partner ${SUFFIX}`));
  await pgClient.end();
});

describe('the warehouse fence', () => {
  it('finds a box for somebody who is not warehouse-scoped', async () => {
    const hits = await globalSearch(actorOf({}), boxCode);
    expect(hits.some((hit) => hit.kind === 'box' && hit.code === boxCode)).toBe(true);
  });

  it('finds it for the warehouse it is actually in', async () => {
    const hits = await globalSearch(
      actorOf({ warehouseScoped: true, warehouseIds: [boxWarehouse] }),
      boxCode,
    );
    expect(hits.some((hit) => hit.kind === 'box')).toBe(true);
  });

  it('hides it from another warehouse — the box exists, the search denies it', async () => {
    const hits = await globalSearch(
      actorOf({ warehouseScoped: true, warehouseIds: [otherWarehouse] }),
      boxCode,
    );
    expect(hits.some((hit) => hit.kind === 'box')).toBe(false);
  });

  it('shows nothing to a scoped person with no warehouse at all', async () => {
    // `warehouseScope` cannot express "no filter" for a scoped actor — it
    // matches nothing rather than everything, and that is load-bearing here.
    const hits = await globalSearch(
      actorOf({ warehouseScoped: true, warehouseIds: [] }),
      boxCode,
    );
    expect(hits).toHaveLength(0);
  });
});

describe('the funnel’s own ownership rule', () => {
  it('shows a colleague’s lead to somebody who may see everyone’s', async () => {
    const hits = await globalSearch(actorOf({}), leadName);
    expect(hits.some((hit) => hit.kind === 'lead')).toBe(true);
  });

  it('hides it from somebody who may only see their own', async () => {
    const narrowed = new Set([...ALL].filter((code) => code !== 'crm.leads.view_all'));
    const hits = await globalSearch(actorOf({ permissions: narrowed }), leadName);
    expect(hits.some((hit) => hit.kind === 'lead')).toBe(false);
  });

  it('says nothing about leads at all without the funnel permission', async () => {
    const hits = await globalSearch(actorOf({ permissions: new Set(['clients.manage']) }), leadName);
    expect(hits.some((hit) => hit.kind === 'lead')).toBe(false);
  });
});

describe('counterparties are money', () => {
  it('are found by somebody holding the finance grant', async () => {
    const hits = await globalSearch(actorOf({}), `Qidiruv partner ${SUFFIX}`);
    expect(hits.some((hit) => hit.kind === 'partner')).toBe(true);
  });

  it('do not exist for the warehouse', async () => {
    const hits = await globalSearch(
      actorOf({ permissions: new Set(['scan.load']) }),
      `Qidiruv partner ${SUFFIX}`,
    );
    expect(hits.some((hit) => hit.kind === 'partner')).toBe(false);
  });
});

describe('what a result row may say', () => {
  it('carries no money — a row gets you to a card, it does not answer about it', async () => {
    const hits = await globalSearch(actorOf({}), 'GS');
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      const keys = Object.keys(hit).sort();
      // `formerCode` is a truck's old NAME (renamed on the road) — a name,
      // not money, and present only on a hit that an old name found.
      expect(keys).toEqual(
        ['code', 'formerCode', 'href', 'id', 'kind', 'label'].filter((key) => key in hit),
      );
    }
  });

  it('refuses a query too short to mean anything', async () => {
    expect(await globalSearch(actorOf({}), 'G')).toHaveLength(0);
  });
});

describe('a plate typed the way the yard types it (2026-12-10)', () => {
  // A cancelled truck of this file's own, written straight in: the search's
  // only subject here is its plate, and a cancelled truck sits on no board a
  // later spec reads (#154). Deleted at the end — it carries no audit row.
  const digits = SUFFIX.slice(-5);
  let truckId = '';
  let truckCode = '';
  let ends: string[] = [];

  beforeAll(async () => {
    const houses = await db.select({ id: warehouses.id }).from(warehouses).orderBy(asc(warehouses.code)).limit(3);
    ends = houses.map((row) => row.id);
    truckCode = `PLQ-${SUFFIX}`;
    const [row] = await db
      .insert(batches)
      .values({
        code: truckCode,
        originWarehouseId: ends[0]!,
        destWarehouseId: ends[1]!,
        status: 'cancelled',
        vehiclePlate: `01A${digits}BC`,
        createdBy: owner,
      })
      .returning({ id: batches.id });
    truckId = row!.id;
  });

  afterAll(async () => {
    if (truckId) await db.delete(batches).where(eq(batches.id, truckId));
  });

  const found = (hits: Awaited<ReturnType<typeof globalSearch>>) =>
    hits.some((hit) => hit.kind === 'batch' && hit.id === truckId && hit.code === truckCode);

  it('«01 A … BC» spaced, and on a Russian keyboard, both find the truck stored as «01A…BC»', async () => {
    expect(found(await globalSearch(actorOf({}), `01 A ${digits} BC`))).toBe(true);
    expect(found(await globalSearch(actorOf({}), `01 А ${digits} ВС`))).toBe(true);
    expect(found(await globalSearch(actorOf({}), `${digits} bc`))).toBe(true);
    expect(found(await globalSearch(actorOf({}), `01 A ${digits} XX`))).toBe(false);
  });

  it('the warehouse fence binds the plate arm too — a third warehouse finds nothing', async () => {
    const at = (warehouseId: string) => actorOf({ warehouseScoped: true, warehouseIds: [warehouseId] });
    expect(found(await globalSearch(at(ends[0]!), `01 A ${digits} BC`))).toBe(true);
    expect(found(await globalSearch(at(ends[2]!), `01 A ${digits} BC`))).toBe(false);
  });
});
