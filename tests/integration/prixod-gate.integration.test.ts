import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => null),
}));

import { db, pgClient } from '@/modules/platform/db/client';
import { batches, boxes, clients, loadPlanLines, loadPlans, loadPlanVersions, receiptLots, receipts, roles, userRoles, users, warehouses } from '@/modules/platform/db/schema';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import { submitPlan } from '@/modules/wms/planning/service';
import { currentDeputy, applyDeputies, endDeputy, logists, setDeputy } from '@/modules/wms/receipts/deputy';
import { mayPassTruck, mayPassUnready, mayWriteTarkib, unreadyAboard } from '@/modules/wms/receipts/gate';
import { departBatch } from '@/modules/wms/scanning/service';

/** Part 6 of docs/PRIXOD-TARTIBI.md: off, nothing changes; on, unready cargo stays in China unless an admin says why. */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const user: Record<string, string> = {};
const wh: Record<string, string> = {};
const saved: Record<string, unknown> = {};
let client = '';
let receipt = '';
let lot = '';
let batch = '';
const ctx = () => ({ actorId: user.boss! });
const plan = (dest: string, opts = {}) => submitPlan({ originWarehouseId: wh.cn!, destWarehouseId: wh[dest]!, lines: [{ lotId: lot, boxCount: 1 }] }, ctx(), opts);
const codeOf = (work: Promise<unknown>) => work.then(() => 'ok', (err: { code?: string }) => err.code ?? String(err));
const isLogist = async (id: string) =>
  (await db.select({ id: userRoles.userId }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(eq(userRoles.userId, id), eq(roles.code, 'logist')))).length > 0;

beforeAll(async () => {
  for (const key of ['prixod_gate', 'tarkib_ved_only'] as const) saved[key] = await getSetting(key);
  for (const [key, role] of [['ved', 'ved_manager'], ['boss', 'super_admin']] as const) {
    user[key] = (await db.insert(users).values({ fullName: `Gate ${key} ${SFX}`, phone: `+99873${Math.floor(Math.random() * 1e7).toString().padStart(7, '0')}`, passwordHash: 'x' }).returning({ id: users.id }))[0]!.id;
    const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, role));
    await db.insert(userRoles).values({ userId: user[key]!, roleId: r!.id });
  }
  for (const [key, country, type] of [['cn', 'CN', 'origin'], ['cn2', 'CN', 'hub'], ['uz', 'UZ', 'customs']] as const) {
    wh[key] = (await db.insert(warehouses).values({ code: `G${key.toUpperCase()}${SFX.slice(0, 4)}`, name: `gate ${key}`, country, type, timezone: 'Asia/Shanghai', batchPrefix: `G${key.toUpperCase()}${SFX.slice(0, 3)}` }).returning({ id: warehouses.id }))[0]!.id;
  }
  client = (await db.insert(clients).values({ clientCode: `GT${SFX}`, name: `Gate ${SFX}` }).returning({ id: clients.id }))[0]!.id;
  receipt = (await db.insert(receipts).values({ number: `GT-${SFX}`, warehouseId: wh.cn!, clientId: client, status: 'confirmed', createdBy: user.boss!, confirmedAt: new Date(), confirmedBy: user.boss!, receivedAt: new Date() }).returning({ id: receipts.id }))[0]!.id;
  lot = (await db.insert(receiptLots).values({ receiptId: receipt, seq: 1, letter: 'A', cycleNo: 1, productNameZh: '货', productNameRu: 'Yuk', boxCount: 1, dimsMode: 'mixed', totalWeightKg: '20', totalVolumeM3: '0.2' }).returning({ id: receiptLots.id }))[0]!.id;
  await db.insert(boxes).values({ lotId: lot, seqInLot: 1, shortCode: `GT${SFX}`, status: 'in_stock', currentWarehouseId: wh.cn! });
  batch = (await db.insert(batches).values({ code: `GT${SFX}`, originWarehouseId: wh.cn!, destWarehouseId: wh.uz!, status: 'loading', createdBy: user.boss! }).returning({ id: batches.id }))[0]!.id;
});
const load = (on: boolean) => db.update(boxes).set({ status: on ? 'loading' : 'in_stock', currentBatchId: on ? batch : null, currentWarehouseId: wh.cn! }).where(eq(boxes.lotId, lot));
const dropPlans = async () => {
  const mine = (await db.select({ id: loadPlans.id }).from(loadPlans).where(eq(loadPlans.originWarehouseId, wh.cn!))).map((p) => p.id);
  if (mine.length === 0) return;
  const versions = (await db.select({ id: loadPlanVersions.id }).from(loadPlanVersions).where(inArray(loadPlanVersions.planId, mine))).map((v) => v.id);
  await db.delete(loadPlanLines).where(inArray(loadPlanLines.versionId, versions));
  await db.delete(loadPlanVersions).where(inArray(loadPlanVersions.id, versions));
  await db.delete(loadPlans).where(inArray(loadPlans.id, mine));
};
beforeEach(async () => {
  await setSetting('prixod_gate', false, null);
  await setSetting('tarkib_ved_only', false, null);
  await load(false);
  await dropPlans();
});
afterAll(async () => {
  for (const key of ['prixod_gate', 'tarkib_ved_only'] as const) await setSetting(key, saved[key] as boolean, null);
  await endDeputy({ actorId: null });
  await db.execute(sql`DELETE FROM logist_deputies WHERE user_id = ${user.ved!}::uuid`);
  await dropPlans();
  await db.execute(sql`DELETE FROM box_movements WHERE box_id IN (SELECT id FROM boxes WHERE lot_id = ${lot}::uuid)`);
  await db.delete(boxes).where(eq(boxes.lotId, lot));
  await db.delete(receiptLots).where(eq(receiptLots.id, lot));
  await db.delete(receipts).where(eq(receipts.id, receipt));
  await db.delete(batches).where(eq(batches.id, batch));
  await db.delete(clients).where(eq(clients.id, client));
  await db.update(users).set({ active: false }).where(inArray(users.id, Object.values(user)));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, Object.values(wh)));
  await pgClient.end();
});

describe('the plan', () => {
  it('off: unready cargo is planned as it always was', async () => {
    expect(await codeOf(plan('uz'))).toBe('ok');
  });
  it('on: refused to abroad and named, free inside China, and passed with a reason', async () => {
    await setSetting('prixod_gate', true, null);
    await expect(plan('uz')).rejects.toMatchObject({ code: 'prixod_not_ready', detail: `GT${SFX} (GT-${SFX})` });
    expect(await codeOf(plan('cn2'))).toBe('ok');
    await dropPlans();
    expect(await codeOf(plan('uz', { unreadyReason: 'mijoz kutyapti' }))).toBe('ok');
  });
});

describe('the truck', () => {
  it('on: «Jo‘natish» to abroad stops and names it; the reason is kept in the truck’s history', async () => {
    await load(true);
    expect(await unreadyAboard(batch)).toEqual([]);
    await setSetting('prixod_gate', true, null);
    await expect(departBatch(batch, ctx())).rejects.toMatchObject({ code: 'prixod_not_ready', detail: { lots: [`GT${SFX} (GT-${SFX})`] } });
    await departBatch(batch, ctx(), { unreadyReason: 'mijoz kutyapti' });
    const [row] = (await db.execute(sql`SELECT after->>'unreadyOverride' AS why FROM audit_log WHERE entity_id = ${batch}::uuid AND after ? 'unreadyOverride'`)) as unknown as { why: string }[];
    expect(row!.why).toBe(`mijoz kutyapti — GT${SFX} (GT-${SFX})`);
  });
});

describe('who may', () => {
  const logist = { permissions: new Set(['plans.manage']), warehouseScoped: false, roles: ['logist'] };
  const boss = { permissions: new Set(['plans.manage']), warehouseScoped: false, roles: ['super_admin'] };
  it('the logist passes a truck until the switch, and then only the owner and the admin', async () => {
    expect(await mayPassTruck(logist)).toBe(true);
    await setSetting('prixod_gate', true, null);
    expect(await mayPassTruck(logist)).toBe(false);
    expect(await mayPassTruck(boss)).toBe(true);
    expect(mayPassUnready({ roles: ['admin'] })).toBe(true);
    expect(mayPassUnready({ roles: ['ved_manager', 'logist'] })).toBe(false);
  });
  it('the tarkib is the VED’s only after its own switch', async () => {
    expect(await mayWriteTarkib(new Set(['plans.manage']))).toBe(true);
    await setSetting('tarkib_ved_only', true, null);
    expect(await mayWriteTarkib(new Set(['plans.manage']))).toBe(false);
    expect(await mayWriteTarkib(new Set(['plans.manage', 'ved.docs']))).toBe(true);
  });
});

describe('the logist’s stand-in', () => {
  const at = (day: number) => new Date(Date.UTC(2032, 2, day, 6));
  it('holds the role from the first day to the last, hears as the logist, and gives it back', async () => {
    await setDeputy({ userId: user.ved!, from: '2032-03-10', to: '2032-03-12' }, at(9), ctx());
    expect(await isLogist(user.ved!)).toBe(false);
    expect(await currentDeputy(at(9))).toMatchObject({ userId: user.ved, on: false });
    await applyDeputies(at(10));
    expect(await isLogist(user.ved!)).toBe(true);
    expect(await logists(at(12))).toEqual([user.ved]);
    await applyDeputies(at(13));
    expect(await isLogist(user.ved!)).toBe(false);
    expect(await logists(at(13))).not.toContain(user.ved);
  });
  it('only a VED, only real days; stopping takes the role back at once', async () => {
    await expect(setDeputy({ userId: user.boss!, from: '2032-03-10', to: '2032-03-12' }, at(10), ctx())).rejects.toMatchObject({ code: 'not_a_ved' });
    await expect(setDeputy({ userId: user.ved!, from: '2032-03-10', to: '2032-07-12' }, at(10), ctx())).rejects.toMatchObject({ code: 'dates' });
    await expect(setDeputy({ userId: user.ved!, from: '2032-03-01', to: '2032-03-02' }, at(10), ctx())).rejects.toMatchObject({ code: 'dates' });
    await setDeputy({ userId: user.ved!, from: '2032-03-10', to: '2032-03-12' }, at(10), ctx());
    expect(await isLogist(user.ved!)).toBe(true);
    await endDeputy(ctx());
    expect(await isLogist(user.ved!)).toBe(false);
  });
});
