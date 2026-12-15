import 'dotenv/config';
import ExcelJS from 'exceljs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The mark's probe, swapped for a switch: «behind» pretends 0153 has not
 * landed (§J1) while every other test in the file reads the real tables.
 */
const probe = vi.hoisted(() => ({ behind: false }));
vi.mock('@/modules/wms/receipts/taxrefund-ready', async (original) => {
  const real = await original<typeof import('@/modules/wms/receipts/taxrefund-ready')>();
  return { ...real, taxRefundReady: async () => (probe.behind ? false : real.taxRefundReady()) };
});

/**
 * The door's facts, read STALE on demand: a void that lands between the pool
 * read and the writer's lock — the race the lock's own re-ask is for.
 */
const stale = vi.hoisted(() => ({ asConfirmed: '' }));
vi.mock('@/modules/wms/deals/service', async (original) => {
  const real = await original<typeof import('@/modules/wms/deals/service')>();
  return {
    ...real,
    receiptRefileFacts: async (receiptId: string) => {
      const read = await real.receiptRefileFacts(receiptId);
      return read && receiptId === stale.asConfirmed ? { ...read, status: 'confirmed', voided: false } : read;
    },
  };
});

/** The two routes' doors, answered by the fixture's office person. */
const gate = vi.hoisted(() => ({ actorId: '' }));
vi.mock('@/modules/platform/rbac/authorize', async (original) => {
  const real = await original<typeof import('@/modules/platform/rbac/authorize')>();
  const actor = () =>
    ({
      id: gate.actorId,
      phone: '',
      username: null,
      fullName: 'TR fixture',
      locale: 'uz',
      active: true,
      sessionId: '',
      roles: [],
      permissions: new Set(['plans.manage', 'scan.load', 'receipts.view']),
      roleGrants: new Map(),
      warehouseIds: [],
      warehouseScoped: false,
    }) as unknown as Awaited<ReturnType<typeof real.authorize>>;
  return { ...real, authorize: async () => actor(), requireActor: async () => actor() };
});
vi.mock('@/modules/platform/auth/session', async (original) => {
  const real = await original<typeof import('@/modules/platform/auth/session')>();
  return { ...real, requestMeta: async () => ({ ip: null, userAgent: 'tax-refund-screens' }) };
});

import { db, pgClient } from '@/modules/platform/db/client';
import {
  auditLog,
  batches,
  boxes,
  clients,
  crates,
  loadPlanLines,
  loadPlans,
  loadPlanVersions,
  receiptLots,
  receipts,
  receiptTaxRefund,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { formatAuditValue } from '@/modules/platform/audit/fields';
import { visibleChanges } from '@/modules/platform/audit/history';
import { TaxRefundError } from '@/modules/wms/receipts/tax-refund-door';
import { chinaTrucksLoadingReceipt, setTaxRefund, taxRefundReceiptsAmong } from '@/modules/wms/receipts/tax-refund';
import { plannableStock, roadStock } from '@/modules/wms/planning/stock';
import { planLinesView } from '@/modules/wms/planning/plan-lines';
import { GET as stockXlsx } from '@/app/api/reports/stock/route';
import { GET as snapshot } from '@/app/api/batches/[id]/planned/route';

/**
 * «🧾 Tax refund» — the writer and every reader P1a built (0153,
 * docs/TAX-REFUND-BITIMSIZ.md §J2-§J4), through the real statements:
 *
 *  - the writer: the door both ways over facts it reads itself (the office,
 *    the VED, the prixod's own seller in; another seller and a
 *    warehouse-scoped logist out), idempotence (a second ✔ writes nothing,
 *    not even an audit row), the History's «∅ → 🧾», and «server behind»;
 *  - the readers that GROUP per lot, each RUN with a tax-refund prixod
 *    present — the Ostatka XLSX route, `plannableStock` WITH a crate,
 *    `roadStock` — because a `receipts.id` inside such a statement is a 42803
 *    that typecheck and lint never see (§J2), and the loading snapshot's one
 *    top-level list;
 *  - a voided prixod is never tax refund, though its row may stand (§J2).
 *
 * Its own people, client, prixods, crate and two trucks, minted with a
 * per-run suffix. The people wrote audit rows, so they are DEACTIVATED at the
 * end, never deleted (audit_log FK).
 */
const S = String(Date.now()).slice(-7);
let n = 0;
const next = () => (n += 1);

const U = { office: '', seller: '', other: '' };
let clientId = '';
let clientCode = '';
let W = '';
let W2 = '';
const P = { id: '', l1: '', l2: '', l3: '', l4: '' };
const Q = { id: '', m1: '' };
let voidedId = '';
let raceId = '';
let crateId = '';
const T = { road: '', forming: '', formingCode: '' };
const madeReceipts: string[] = [];
const madeBatches: string[] = [];
const plan = { id: '', versionId: '' };

const actor = (id: string, codes: string[], warehouseScoped = false) => ({
  id,
  permissions: new Set(codes),
  warehouseScoped,
});

async function mkUser(tag: string): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({ phone: `+99895${S}${tag}`, fullName: `TR ${tag} ${S}`, passwordHash: 'x' })
    .returning({ id: users.id });
  return row!.id;
}

async function mkReceipt(): Promise<string> {
  const [row] = await db
    .insert(receipts)
    .values({
      number: `TR-${S}-${next()}`,
      warehouseId: W,
      clientId,
      status: 'confirmed',
      confirmedAt: new Date(),
      createdBy: U.office,
    })
    .returning({ id: receipts.id });
  madeReceipts.push(row!.id);
  return row!.id;
}

async function mkLot(receiptId: string, letter: string, seq: number): Promise<string> {
  const [row] = await db
    .insert(receiptLots)
    .values({
      receiptId,
      seq,
      letter,
      productNameZh: '退税货',
      productNameRu: 'Товар',
      boxCount: 2,
      totalWeightKg: '20',
      totalVolumeM3: '0.2',
    })
    .returning({ id: receiptLots.id });
  return row!.id;
}

async function mkBox(lotId: string, seq: number, state: Partial<typeof boxes.$inferInsert> & { status: string }) {
  await db.insert(boxes).values({ lotId, seqInLot: seq, shortCode: `TR${S}${next()}`, ...state });
}

async function mkTruck(status: string): Promise<{ id: string; code: string }> {
  const code = `TRB-${S}-${next()}`;
  const [row] = await db
    .insert(batches)
    .values({ code, originWarehouseId: W, destWarehouseId: W2, createdBy: U.office, status })
    .returning({ id: batches.id });
  madeBatches.push(row!.id);
  return { id: row!.id, code };
}

async function auditRows(receiptId: string) {
  return db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.entityType, 'receipt'), eq(auditLog.entityId, receiptId)))
    .orderBy(auditLog.createdAt);
}

async function refused(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (err) {
    if (err instanceof TaxRefundError) return err.code;
    throw err;
  }
}

/** The Ostatka sheet as the route builds it: code → the «Tax refund» cell, by HEADER. */
async function ostatka(query: string): Promise<Map<string, string>> {
  const res = await stockXlsx(new Request(`http://localhost/api/reports/stock?${query}`));
  expect(res.status).toBe(200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer);
  const sheet = book.worksheets[0]!;
  const header = sheet.getRow(1).values as unknown[];
  const codeCol = header.indexOf('Kod');
  const trCol = header.indexOf('Tax refund');
  expect(codeCol, 'no «Kod» column').toBeGreaterThan(0);
  expect(trCol, 'no «Tax refund» column').toBeGreaterThan(0);
  const out = new Map<string, string>();
  sheet.eachRow((row, i) => {
    if (i === 1) return;
    out.set(String(row.getCell(codeCol).value ?? ''), String(row.getCell(trCol).value ?? ''));
  });
  return out;
}

beforeAll(async () => {
  U.office = await mkUser('1');
  U.seller = await mkUser('2');
  U.other = await mkUser('3');
  gate.actorId = U.office;
  const cn = await db
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(and(eq(warehouses.active, true), sql`upper(trim(${warehouses.country})) = 'CN'`))
    .limit(2);
  expect(cn.length, 'the demo has two Chinese warehouses').toBe(2);
  W = cn[0]!.id;
  W2 = cn[1]!.id;
  clientCode = `TR${S}`.slice(0, 10);
  const [client] = await db
    .insert(clients)
    .values({ clientCode, name: `Tax refund ${S}`, salesManagerId: U.seller })
    .returning({ id: clients.id });
  clientId = client!.id;

  // P — the prixod that will be ticked: a loose lot on the shelf, a crated
  // one, one on the road to W2, one planned onto a truck forming at W.
  P.id = await mkReceipt();
  P.l1 = await mkLot(P.id, 'A', 1);
  P.l2 = await mkLot(P.id, 'B', 2);
  P.l3 = await mkLot(P.id, 'C', 3);
  P.l4 = await mkLot(P.id, 'D', 4);
  await mkBox(P.l1, 1, { status: 'in_stock', currentWarehouseId: W });
  await mkBox(P.l1, 2, { status: 'in_stock', currentWarehouseId: W });
  const [crate] = await db
    .insert(crates)
    .values({ code: `CR-TR${S}`, warehouseId: W, clientId, createdBy: U.office })
    .returning({ id: crates.id });
  crateId = crate!.id;
  await mkBox(P.l2, 1, { status: 'in_stock', currentWarehouseId: W, crateId });
  const road = await mkTruck('in_transit');
  T.road = road.id;
  await mkBox(P.l3, 1, { status: 'in_transit', currentBatchId: T.road });
  const forming = await mkTruck('forming');
  T.forming = forming.id;
  T.formingCode = forming.code;
  await mkBox(P.l4, 1, { status: 'planned', currentWarehouseId: W, currentBatchId: T.forming });

  // Q — an ordinary prixod of the same client, on the shelf and on the same truck.
  Q.id = await mkReceipt();
  Q.m1 = await mkLot(Q.id, 'Z', 1);
  await mkBox(Q.m1, 1, { status: 'in_stock', currentWarehouseId: W });
  await mkBox(Q.m1, 2, { status: 'planned', currentWarehouseId: W, currentBatchId: T.forming });

  // A plan waiting for the agent, one line of each prixod — the plan VIEW's reader.
  const [made] = await db
    .insert(loadPlans)
    .values({ originWarehouseId: W, destWarehouseId: W2, createdBy: U.office, status: 'pending_agent', currentVersionNo: 1 })
    .returning({ id: loadPlans.id });
  plan.id = made!.id;
  const [version] = await db
    .insert(loadPlanVersions)
    .values({ planId: plan.id, versionNo: 1, submittedBy: U.office, totalBoxes: 2, totalKg: '20', totalM3: '0.2' })
    .returning({ id: loadPlanVersions.id });
  plan.versionId = version!.id;
  await db.insert(loadPlanLines).values([
    { versionId: plan.versionId, lotId: P.l1, crateId: null, plannedBoxCount: 1, plannedKg: '10.000', plannedM3: '0.1000' },
    { versionId: plan.versionId, lotId: Q.m1, crateId: null, plannedBoxCount: 1, plannedKg: '10.000', plannedM3: '0.1000' },
  ]);

  raceId = await mkReceipt();
  await db.update(receipts).set({ status: 'voided', voidedAt: new Date(), voidReason: 'race' }).where(eq(receipts.id, raceId));

  voidedId = await mkReceipt();
  // Its own letter: the sheet's code cell is «client-letter», and this client's.
  const vLot = await mkLot(voidedId, 'V', 1);
  await mkBox(vLot, 1, { status: 'in_stock', currentWarehouseId: W });
});

afterAll(async () => {
  probe.behind = false;
  // The plan first — lines, version, plan: none of its foreign keys cascades.
  if (plan.versionId) await db.delete(loadPlanLines).where(eq(loadPlanLines.versionId, plan.versionId));
  if (plan.id) {
    await db.delete(loadPlanVersions).where(eq(loadPlanVersions.planId, plan.id));
    await db.delete(loadPlans).where(eq(loadPlans.id, plan.id));
  }
  if (madeReceipts.length) {
    await db.delete(receiptTaxRefund).where(inArray(receiptTaxRefund.receiptId, madeReceipts));
    const lots = await db.select({ id: receiptLots.id }).from(receiptLots).where(inArray(receiptLots.receiptId, madeReceipts));
    if (lots.length) await db.delete(boxes).where(inArray(boxes.lotId, lots.map((l) => l.id)));
    await db.delete(receiptLots).where(inArray(receiptLots.receiptId, madeReceipts));
    await db.delete(receipts).where(inArray(receipts.id, madeReceipts));
  }
  if (crateId) await db.delete(crates).where(eq(crates.id, crateId));
  if (madeBatches.length) await db.delete(batches).where(inArray(batches.id, madeBatches));
  if (clientId) await db.delete(clients).where(eq(clients.id, clientId));
  // They wrote audit rows (the ticks, the export): deactivated, never deleted.
  await db.update(users).set({ active: false }).where(inArray(users.id, Object.values(U)));
  await pgClient.end();
});

describe('the writer — one door, both ways, over facts it reads itself (§J3)', () => {
  it('another seller and a warehouse-scoped logist are refused, and nothing is written', async () => {
    expect(await refused(() => setTaxRefund(P.id, true, { actor: actor(U.other, ['crm.leads']) }))).toBe('not_allowed');
    // His 2b: the warehouse never ticks, whatever it holds.
    expect(
      await refused(() => setTaxRefund(P.id, true, { actor: actor(U.office, ['plans.manage'], true) })),
    ).toBe('not_allowed');
    expect((await taxRefundReceiptsAmong([P.id])).has(P.id)).toBe(false);
    expect(await auditRows(P.id)).toHaveLength(0);
  });

  it('the office ticks; a second ✔ changes nothing and writes no second audit row', async () => {
    const first = await setTaxRefund(P.id, true, { actor: actor(U.office, ['plans.manage']) });
    expect(first).toEqual({ changed: true, on: true });
    const [row] = await db.select().from(receiptTaxRefund).where(eq(receiptTaxRefund.receiptId, P.id));
    expect(row?.setBy).toBe(U.office);
    expect((await taxRefundReceiptsAmong([P.id, Q.id])).has(P.id)).toBe(true);
    expect((await taxRefundReceiptsAmong([P.id, Q.id])).has(Q.id)).toBe(false);

    const again = await setTaxRefund(P.id, true, { actor: actor(U.office, ['plans.manage']) });
    expect(again).toEqual({ changed: false, on: true });
    const audit = await auditRows(P.id);
    expect(audit).toHaveLength(1);
    // The History's line: «∅ → 🧾», never «false → true».
    const [change] = visibleChanges(audit[0]!.before as Record<string, unknown>, audit[0]!.after as Record<string, unknown>);
    expect(change?.key).toBe('taxRefund');
    expect(formatAuditValue(change!.before)).toBe('∅');
    expect(formatAuditValue(change!.after)).toBe('🧾');
  });

  it('the prixod’s own seller (the client’s manager) unticks; the VED ticks it back', async () => {
    expect(await setTaxRefund(P.id, false, { actor: actor(U.seller, ['crm.leads']) })).toEqual({ changed: true, on: false });
    expect((await taxRefundReceiptsAmong([P.id])).has(P.id)).toBe(false);
    const audit = await auditRows(P.id);
    expect(audit).toHaveLength(2);
    expect(audit[1]!.after).toEqual({ taxRefund: null });
    expect(audit[1]!.before).toEqual({ taxRefund: '🧾' });
    expect(audit[1]!.actorId).toBe(U.seller);
    // An untick of an unticked prixod: nothing.
    expect(await setTaxRefund(P.id, false, { actor: actor(U.seller, ['crm.leads']) })).toEqual({ changed: false, on: false });
    expect(await auditRows(P.id)).toHaveLength(2);

    expect(await setTaxRefund(P.id, true, { actor: actor(U.office, ['ved.docs']) })).toEqual({ changed: true, on: true });
  });

  it('the China-leaving trucks an untick names: the forming one, never the one on the road', async () => {
    const codes = (await chinaTrucksLoadingReceipt(P.id)).map((truck) => truck.code);
    expect(codes).toContain(T.formingCode);
    expect(codes).toHaveLength(1);
  });

  it('…each with its plate beside the bare code (the owner, 2026-12-10) — the confirm prints `truckName`', async () => {
    // The file's own forming truck, plated for this test and put back after.
    await db.update(batches).set({ vehiclePlate: '01 A 777 TR' }).where(eq(batches.id, T.forming));
    try {
      expect(await chinaTrucksLoadingReceipt(P.id)).toEqual([{ code: T.formingCode, plate: '01 A 777 TR' }]);
    } finally {
      await db.update(batches).set({ vehiclePlate: null }).where(eq(batches.id, T.forming));
    }
  });

  it('a server one migration behind answers «server_behind» and writes nothing; its readers draw nothing', async () => {
    probe.behind = true;
    try {
      expect(await refused(() => setTaxRefund(Q.id, true, { actor: actor(U.office, ['plans.manage']) }))).toBe(
        'server_behind',
      );
      expect(await db.select().from(receiptTaxRefund).where(eq(receiptTaxRefund.receiptId, Q.id))).toHaveLength(0);
      expect((await taxRefundReceiptsAmong([P.id])).size).toBe(0);
      const stock = await plannableStock(W);
      expect(stock.taxRefund).toBe(false);
      expect(stock.lots.find((lot) => lot.lotId === P.l1)?.taxRefund).toBe(false);
      // The XLSX drops `?tr=1` (the rule the screen reads) and prints no mark.
      const sheet = await ostatka(`wh=${W}&q=${clientCode}&tr=1`);
      expect(sheet.get(`${clientCode}-A`)).toBe('');
      expect(sheet.has(`${clientCode}-Z`), 'the filter was not dropped').toBe(true);
      expect([...sheet.values()].every((cell) => cell === '')).toBe(true);
    } finally {
      probe.behind = false;
    }
  });
});

describe('the readers that group per lot, RUN with a tax-refund prixod present (§J2, 42803)', () => {
  it('the Ostatka XLSX route: ✔ on the marked prixod’s rows, empty on the other, and `?tr=1` keeps only them', async () => {
    const all = await ostatka(`wh=${W}&q=${clientCode}`);
    // P's loose lot, its crated lot and its planned one (all at W); Q's beside them.
    expect(all.get(`${clientCode}-A`)).toBe('✔');
    expect(all.get(`${clientCode}-B`)).toBe('✔');
    expect(all.get(`${clientCode}-D`)).toBe('✔');
    expect(all.get(`${clientCode}-Z`)).toBe('');
    const marked = await ostatka(`wh=${W}&q=${clientCode}&tr=1`);
    expect([...marked.keys()].sort()).toEqual([`${clientCode}-A`, `${clientCode}-B`, `${clientCode}-D`]);
    expect([...marked.values()].every((cell) => cell === '✔')).toBe(true);
  });

  it('plannableStock — a loose lot, and a crate carrying the marked lot', async () => {
    const stock = await plannableStock(W);
    expect(stock.taxRefund).toBe(true);
    expect(stock.lots.find((lot) => lot.lotId === P.l1)?.taxRefund).toBe(true);
    expect(stock.lots.find((lot) => lot.lotId === Q.m1)?.taxRefund).toBe(false);
    const crate = stock.crates.find((c) => c.crateId === crateId);
    expect(crate?.lotsTaxRefund).toBe(1);
  });

  it('the plan view — a chip per line of the marked prixod', async () => {
    const rows = await planLinesView(plan.versionId);
    expect(rows.find((row) => row.line.lotId === P.l1)?.taxRefund).toBe(true);
    expect(rows.find((row) => row.line.lotId === Q.m1)?.taxRefund).toBe(false);
  });

  it('roadStock — the lot still on the truck bound for W2', async () => {
    const road = await roadStock(W2);
    expect(road.lots.find((lot) => lot.lotId === P.l3)?.taxRefund).toBe(true);
  });

  it('the loading snapshot: ONE top-level list of the marked lots — never a field on a carton', async () => {
    const res = await snapshot(new Request(`http://localhost/api/batches/${T.forming}/planned`), {
      params: Promise.resolve({ id: T.forming }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      taxRefundLots?: string[];
      boxes: Record<string, unknown>[];
      available: Record<string, unknown>[];
    };
    expect(body.taxRefundLots).toContain(P.l4);
    // The shelf list a quick truck ships carries P's loose lot too.
    expect(body.taxRefundLots).toContain(P.l1);
    expect(body.taxRefundLots).not.toContain(Q.m1);
    for (const box of [...body.boxes, ...body.available]) expect(box).not.toHaveProperty('taxRefund');
  });
});

describe('a void that lands between the door and the lock (§J3)', () => {
  it('is refused under the lock: the row the lock holds is asked again, never the pool’s read', async () => {
    stale.asConfirmed = raceId;
    try {
      expect(await refused(() => setTaxRefund(raceId, true, { actor: actor(U.office, ['plans.manage']) }))).toBe(
        'not_allowed',
      );
    } finally {
      stale.asConfirmed = '';
    }
    expect(await db.select().from(receiptTaxRefund).where(eq(receiptTaxRefund.receiptId, raceId))).toHaveLength(0);
    expect(await auditRows(raceId)).toHaveLength(0);
  });
});

describe('a voided prixod is never tax refund — its row may stand (§J2)', () => {
  it('the sentence drops it, and the door refuses to touch it', async () => {
    await setTaxRefund(voidedId, true, { actor: actor(U.office, ['plans.manage']) });
    expect((await taxRefundReceiptsAmong([voidedId])).has(voidedId)).toBe(true);
    await db.update(receipts).set({ status: 'voided', voidedAt: new Date(), voidReason: 'test' }).where(eq(receipts.id, voidedId));
    expect(await db.select().from(receiptTaxRefund).where(eq(receiptTaxRefund.receiptId, voidedId))).toHaveLength(1);
    expect((await taxRefundReceiptsAmong([voidedId])).has(voidedId)).toBe(false);
    expect(await refused(() => setTaxRefund(voidedId, false, { actor: actor(U.office, ['plans.manage']) }))).toBe(
      'not_allowed',
    );
  });
});
