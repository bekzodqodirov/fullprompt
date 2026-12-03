import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import {
  batches,
  boxMovements,
  boxes,
  clients,
  events,
  notifications,
  receiptLots,
  receiptTaxRefund,
  receipts,
  taxRefundAlerts,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { departBatch } from '@/modules/wms/scanning/service';
import { notifyTaxRefundAfterPapers } from '@/modules/wms/receipts/tax-refund-notify';
import {
  notifyTaxRefundDeparted,
  sweepTaxRefundTrucks,
  taxRefundOnTruck,
} from '@/modules/wms/receipts/tax-refund-sweep';

/**
 * «🧾 Tax refund» — the reminder against a real database (0153, his 3a / 4a /
 * 5b; docs/TAX-REFUND-BITIMSIZ.md §J6), through its seams (`batchIds`, a
 * pinned clock): never a sweep over every truck on CI's one shared database.
 *
 *   T1  CN → UZ, loading, plan APPROVED and nothing scanned: its cartons are
 *       reserved (`planned`) — the truck `aboardFilter` would read as empty.
 *       Prixods rA (TR, client A), rA2 (ordinary, client A), rB (TR, client B),
 *       rC (TR, client C — whose seller is the logist himself).
 *   T2  CN → UZ, on the road, papers NOT sent: rD (TR) — inside the window.
 *   T3  CN → UZ, on the road, papers sent 30.11: rE (TR) — outside it; the
 *       after-papers message is about this truck.
 *   T4  UZ → CN, forming: rF (TR) — not a China-leaving truck.
 *   T5  CN → UZ, loaded, departed by the test: rG (TR), rH (ordinary).
 *
 * The office is the demo logist and the demo VED; the demo super admin and
 * admin hold `ved.docs` and must hear nothing (vedRotaPool, never
 * usersWithPermission). Audited rows (the departure) point at the
 * warehouses, so those are DEACTIVATED in cleanup, never deleted.
 */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const NOW = new Date('2026-12-03T10:00:00Z');
const wh = { cn: '', uz: '' };
const person = { superAdmin: '', admin: '', logist: '', ved: '', sellerA: '', sellerB: '' };
const madeUsers: string[] = [];
const client: Record<string, string> = {};
const code: Record<string, string> = {};
const receipt: Record<string, string> = {};
const lot: Record<string, string> = {};
const truck: Record<string, string> = {};
const truckCode: Record<string, string> = {};
let n = 0;

async function demo(phone: string): Promise<string> {
  return (await db.query.users.findFirst({ where: eq(users.phone, phone) }))!.id;
}

async function mintSeller(label: string): Promise<string> {
  n += 1;
  const [row] = await db
    .insert(users)
    .values({ phone: `+99896${SFX.replace(/\D/g, '7').slice(0, 5)}${String(n).padStart(2, '0')}`, fullName: `TR ${label} ${SFX}`, passwordHash: 'x' })
    .returning({ id: users.id });
  madeUsers.push(row!.id);
  return row!.id;
}

async function mintTruck(key: string, origin: string, dest: string, status: string, extra: Partial<typeof batches.$inferInsert> = {}) {
  truckCode[key] = `TR${key}-${SFX}`;
  const [row] = await db
    .insert(batches)
    .values({ code: truckCode[key]!, originWarehouseId: origin, destWarehouseId: dest, status, createdBy: person.logist, ...extra })
    .returning({ id: batches.id });
  truck[key] = row!.id;
}

/** A confirmed prixod with one lot of `cartons` cartons on `truckKey`, standing as `boxStatus`. */
async function mintCargo(key: string, clientKey: string, truckKey: string, cartons: number, boxStatus: string, at: string) {
  const [r] = await db
    .insert(receipts)
    .values({
      number: `TR-${SFX}-${key}`,
      warehouseId: at,
      clientId: client[clientKey]!,
      status: 'confirmed',
      createdBy: person.logist,
      confirmedAt: new Date('2026-12-01T08:00:00Z'),
      confirmedBy: person.logist,
    })
    .returning({ id: receipts.id });
  receipt[key] = r!.id;
  const [l] = await db
    .insert(receiptLots)
    .values({
      receiptId: r!.id,
      seq: 1,
      letter: 'A',
      cycleNo: 1,
      productNameZh: `货${key}${SFX}`,
      productNameRu: `Товар ${key}`,
      boxCount: cartons,
      dimsMode: 'mixed',
      totalWeightKg: '10.000',
      totalVolumeM3: '0.1000',
    })
    .returning({ id: receiptLots.id });
  lot[key] = l!.id;
  const onRoad = boxStatus === 'in_transit';
  const made = await db
    .insert(boxes)
    .values(
      Array.from({ length: cartons }, (_, i) => ({
        lotId: l!.id,
        seqInLot: i + 1,
        shortCode: `TR${SFX}${key}${i + 1}`,
        status: boxStatus,
        currentBatchId: truck[truckKey]!,
        currentWarehouseId: onRoad ? null : at,
      })),
    )
    .returning({ id: boxes.id });
  if (onRoad) {
    await db.insert(boxMovements).values(
      made.map((box) => ({
        boxId: box.id,
        fromStatus: 'loading',
        toStatus: 'in_transit',
        cause: 'batch_departed',
        refType: 'batch',
        refId: truck[truckKey]!,
        actorId: person.logist,
      })),
    );
  }
}

const tick = async (...keys: string[]) => {
  await db.insert(receiptTaxRefund).values(keys.map((key) => ({ receiptId: receipt[key]!, setBy: person.logist })));
};

/** The tax-refund messages this file's trucks wrote, per recipient. */
async function told(truckKey: string, stage?: string) {
  const rows = await db
    .select({ userId: notifications.userId, payload: notifications.payload })
    .from(notifications)
    .where(
      and(
        eq(notifications.type, 'TaxRefundTruck'),
        sql`${notifications.payload}->>'batchId' = ${truck[truckKey]!}`,
        stage ? sql`${notifications.payload}->>'stage' = ${stage}` : sql`true`,
      ),
    );
  return rows.map((row) => ({ userId: row.userId, text: String((row.payload as { text?: string }).text ?? '') }));
}

beforeAll(async () => {
  person.superAdmin = await demo('+998900000001');
  person.admin = await demo('+998900000002');
  person.logist = await demo('+998900000003');
  person.ved = await demo('+998900000004');
  person.sellerA = await mintSeller('A');
  person.sellerB = await mintSeller('B');
  const s3 = SFX.slice(0, 3);
  for (const [key, country] of [['cn', 'CN'], ['uz', 'UZ']] as const) {
    const [w] = await db
      .insert(warehouses)
      .values({
        code: `TR${key === 'cn' ? 'C' : 'U'}${s3}`,
        name: `TaxRefund ${key} ${SFX}`,
        country,
        type: country === 'CN' ? 'origin' : 'distribution',
        timezone: country === 'CN' ? 'Asia/Shanghai' : 'Asia/Tashkent',
        batchPrefix: `TR${key === 'cn' ? 'C' : 'U'}${s3}`,
      })
      .returning({ id: warehouses.id });
    wh[key] = w!.id;
  }
  for (const [key, seller] of [
    ['A', person.sellerA],
    ['B', person.sellerB],
    ['C', person.logist],
  ] as const) {
    code[key] = `TR${key}${SFX}`;
    const [c] = await db
      .insert(clients)
      .values({ clientCode: code[key]!, name: `TaxRefund ${key} ${SFX}`, salesManagerId: seller })
      .returning({ id: clients.id });
    client[key] = c!.id;
  }
  await mintTruck('T1', wh.cn, wh.uz, 'loading');
  await mintTruck('T2', wh.cn, wh.uz, 'in_transit', { departedAt: new Date('2026-12-02T08:00:00Z') });
  await mintTruck('T3', wh.cn, wh.uz, 'in_transit', { departedAt: new Date('2026-12-02T08:00:00Z'), sentToAgentAt: '2026-11-30' });
  await mintTruck('T4', wh.uz, wh.cn, 'forming');
  await mintTruck('T5', wh.cn, wh.uz, 'loading');

  await mintCargo('rA', 'A', 'T1', 3, 'planned', wh.cn);
  await mintCargo('rA2', 'A', 'T1', 2, 'planned', wh.cn);
  await mintCargo('rB', 'B', 'T1', 4, 'planned', wh.cn);
  await mintCargo('rC', 'C', 'T1', 1, 'planned', wh.cn);
  await mintCargo('rD', 'A', 'T2', 2, 'in_transit', wh.cn);
  await mintCargo('rE', 'B', 'T3', 2, 'in_transit', wh.cn);
  await mintCargo('rF', 'A', 'T4', 2, 'planned', wh.uz);
  await mintCargo('rG', 'B', 'T5', 2, 'loading', wh.cn);
  await mintCargo('rH', 'A', 'T5', 1, 'loading', wh.cn);
  await tick('rA', 'rB', 'rC', 'rD', 'rE', 'rF', 'rG');
});

afterAll(async () => {
  try {
    const truckIds = Object.values(truck).filter(Boolean);
    if (truckIds.length) {
      await db
        .delete(notifications)
        .where(and(eq(notifications.type, 'TaxRefundTruck'), sql`${notifications.payload}->>'batchId' IN (${sql.join(truckIds.map((id) => sql`${id}`), sql`, `)})`));
      const evs = await db.select({ id: events.id }).from(events).where(inArray(events.entityId, truckIds));
      if (evs.length) {
        await db.delete(notifications).where(inArray(notifications.eventId, evs.map((e) => e.id)));
        await db.delete(events).where(inArray(events.id, evs.map((e) => e.id)));
      }
      await db.delete(taxRefundAlerts).where(inArray(taxRefundAlerts.batchId, truckIds));
    }
    const lotIds = Object.values(lot).filter(Boolean);
    if (lotIds.length) {
      const boxIds = (await db.select({ id: boxes.id }).from(boxes).where(inArray(boxes.lotId, lotIds))).map((b) => b.id);
      if (boxIds.length) {
        await db.delete(boxMovements).where(inArray(boxMovements.boxId, boxIds));
        await db.delete(boxes).where(inArray(boxes.id, boxIds));
      }
      await db.delete(receiptLots).where(inArray(receiptLots.id, lotIds));
    }
    const receiptIds = Object.values(receipt).filter(Boolean);
    if (receiptIds.length) await db.delete(receipts).where(inArray(receipts.id, receiptIds));
    if (truckIds.length) await db.delete(batches).where(inArray(batches.id, truckIds));
    const clientIds = Object.values(client).filter(Boolean);
    if (clientIds.length) await db.delete(clients).where(inArray(clients.id, clientIds));
    if (madeUsers.length) {
      await db.delete(notifications).where(inArray(notifications.userId, madeUsers));
      await db.delete(users).where(inArray(users.id, madeUsers));
    }
    // The departure's audit row points at the origin: deactivated, never deleted.
    await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, [wh.cn, wh.uz].filter(Boolean)));
  } catch (err) {
    console.error('[tax-refund-sweep] cleanup', err);
  }
});

describe('the 10-minute sweep (§J6)', () => {
  it('a plan-approved, UNSCANNED truck leaving China already counts its tax-refund prixods — the reserved cartons are on it', async () => {
    const onT1 = await taxRefundOnTruck(truck.T1!);
    expect(onT1.count).toBe(3);
    expect(onT1.codes).toEqual([code.A, code.B, code.C]);
  });

  it('claims T1 and the papers-unsent road truck T2 — never the papers-sent T3, never the UZ-origin T4', async () => {
    const sweep = await sweepTaxRefundTrucks({ now: NOW, batchIds: [truck.T1!, truck.T2!, truck.T3!, truck.T4!] });
    expect(sweep.trucks).toBe(2);
    const claimed = sweep.claimed.map((c) => `${c.batchId}:${c.receiptId}`).sort();
    expect(claimed).toEqual(
      [
        `${truck.T1}:${receipt.rA}`,
        `${truck.T1}:${receipt.rB}`,
        `${truck.T1}:${receipt.rC}`,
        `${truck.T2}:${receipt.rD}`,
      ].sort(),
    );
    const rows = await db.select().from(taxRefundAlerts).where(eq(taxRefundAlerts.batchId, truck.T1!));
    expect(rows.every((row) => row.stage === 'loading' && row.sentAt.toISOString() === NOW.toISOString())).toBe(true);
    expect(await told('T3')).toEqual([]);
    expect(await told('T4')).toEqual([]);
  });

  it('the office hears the whole truck; a plain admin hears nothing; each seller hears HIS prixods only', async () => {
    const rows = await told('T1', 'loading');
    const of = (id: string) => rows.filter((row) => row.userId === id);
    for (const office of [person.logist, person.ved]) {
      expect(of(office), office).toHaveLength(1);
      for (const c of ['A', 'B', 'C']) expect(of(office)[0]!.text).toContain(code[c]!);
      expect(of(office)[0]!.text).toContain(`🧾 Tax refund — ${truckCode.T1} (TaxRefund cn ${SFX} → TaxRefund uz ${SFX}):`);
      expect(of(office)[0]!.text).toContain('Hujjatlari tayyormi?');
    }
    expect(of(person.superAdmin)).toEqual([]);
    expect(of(person.admin)).toEqual([]);
    expect(of(person.sellerA)).toHaveLength(1);
    expect(of(person.sellerA)[0]!.text).toContain(code.A!);
    expect(of(person.sellerA)[0]!.text).not.toContain(code.B!);
    expect(of(person.sellerA)[0]!.text).not.toContain(code.C!);
    // The ordinary prixod of the same client is never named.
    expect(of(person.sellerA)[0]!.text).not.toContain(`TR-${SFX}-rA2`);
    expect(of(person.sellerB)).toHaveLength(1);
    expect(of(person.sellerB)[0]!.text).toContain(code.B!);
    expect(of(person.sellerB)[0]!.text).not.toContain(code.A!);
    // rC's seller IS the logist — in the office set, so the full message only.
    expect(of(person.logist)).toHaveLength(1);
    // A line names the prixod, its goods and its cartons on THIS truck.
    expect(of(person.ved)[0]!.text).toContain(`• ${code.B} (TR-${SFX}-rB) · Товар rB · 4 kor.`);
  });

  it('a second sweep claims nothing and tells nobody', async () => {
    const before = (await told('T1')).length;
    const again = await sweepTaxRefundTrucks({ now: NOW, batchIds: [truck.T1!, truck.T2!] });
    expect(again.claimed).toEqual([]);
    expect(again.messages).toBe(0);
    expect((await told('T1')).length).toBe(before);
  });

  it('a short-load takes the cartons off the count — and leaves the claim', async () => {
    await db
      .update(boxes)
      .set({ currentBatchId: null, status: 'in_stock' })
      .where(eq(boxes.lotId, lot.rA!));
    const onT1 = await taxRefundOnTruck(truck.T1!);
    expect(onT1.count).toBe(2);
    expect(onT1.codes).toEqual([code.B, code.C]);
    const stays = await db
      .select()
      .from(taxRefundAlerts)
      .where(and(eq(taxRefundAlerts.batchId, truck.T1!), eq(taxRefundAlerts.receiptId, receipt.rA!)));
    expect(stays).toHaveLength(1);
    expect((await sweepTaxRefundTrucks({ now: NOW, batchIds: [truck.T1!] })).claimed).toEqual([]);
  });
});

describe('«Jo‘natish» (§J6, his 4a)', () => {
  it('the departure tells the office ONCE, names the truck’s tax-refund prixods, and the road half of the sweep never repeats it', async () => {
    await departBatch(truck.T5!, { actorId: person.logist });
    const rows = await told('T5', 'departed');
    const logist = rows.filter((row) => row.userId === person.logist);
    expect(logist).toHaveLength(1);
    expect(logist[0]!.text).toContain(`🧾 ${truckCode.T5} jo‘nadi — ichida 1 ta tax refund prixod: ${code.B}`);
    expect(logist[0]!.text).toContain('Agentga hujjatlar yuborildimi?');
    expect(rows.filter((row) => row.userId === person.superAdmin)).toEqual([]);
    const stage = await db.select().from(taxRefundAlerts).where(eq(taxRefundAlerts.batchId, truck.T5!));
    expect(stage.map((row) => [row.receiptId, row.stage])).toEqual([[receipt.rG, 'departed']]);

    // Pressed again (a retry of the post-commit step): the claim is spent.
    expect(await notifyTaxRefundDeparted(truck.T5!, NOW)).toBe(0);
    // T5 is now on the road with its papers unsent — inside the sweep's
    // window — and the pair the departure announced is not announced again.
    const sweep = await sweepTaxRefundTrucks({ now: NOW, batchIds: [truck.T5!] });
    expect(sweep.trucks).toBe(1);
    expect(sweep.claimed).toEqual([]);
    expect(await told('T5', 'loading')).toEqual([]);
  });

  it('a truck leaving no Chinese warehouse says nothing at the departure', async () => {
    expect(await notifyTaxRefundDeparted(truck.T4!, NOW)).toBe(0);
    expect(await told('T4')).toEqual([]);
  });
});

describe('the after-papers message (§J3)', () => {
  it('a tick on a prixod riding a truck whose papers went to the agent tells that truck’s office — never the presser', async () => {
    await notifyTaxRefundAfterPapers({ receiptId: receipt.rE!, on: true, actorId: person.logist });
    const rows = await told('T3', 'papers');
    expect(rows.filter((row) => row.userId === person.logist)).toEqual([]);
    const ved = rows.filter((row) => row.userId === person.ved);
    expect(ved).toHaveLength(1);
    expect(ved[0]!.text).toContain(
      `🧾 ${code.B} (TR-${SFX}-rE) tax refund belgisi qo‘yildi — ${truckCode.T3} hujjatlari agentga 30.11 yuborilgan`,
    );
    expect(rows.filter((row) => row.userId === person.admin)).toEqual([]);
  });

  it('a prixod whose trucks’ papers are not sent says nothing', async () => {
    await notifyTaxRefundAfterPapers({ receiptId: receipt.rD!, on: false, actorId: person.logist });
    expect(await told('T2', 'papers')).toEqual([]);
  });
});
