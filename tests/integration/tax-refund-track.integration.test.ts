import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import {
  auditLog,
  batches,
  boxMovements,
  boxes,
  clients,
  factories,
  notifications,
  receiptLots,
  receiptTaxRefund,
  receipts,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { listTaxRefundAgents, moveTrack, placeInGroup, setTaxRefundAgentActive } from '@/modules/wms/receipts/tax-refund-track';
import { sweepTaxRefundMorning } from '@/modules/wms/receipts/tax-refund-track-alerts';
import { taxRefundTracks, trackFactories, trackGateFor } from '@/modules/wms/receipts/tax-refund-track-read';
import { departBatch, ScanError } from '@/modules/wms/scanning/service';

/**
 * Tax refund nazorati against a real database (0169, docs/TAX-REFUND-NAZORATI.md): the stages a person presses and the
 * trucks they hold. Yiwu and the border are both CN, Tashkent is UZ. The departures are audited, so the warehouses are
 * deactivated in cleanup, never deleted.
 */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const FACTORY = `义乌 ${SFX}`;
const AGENT = `王 ${SFX}`;
const wh = { yw: '', border: '', uz: '' };
const madeReceipts: string[] = [];
const madeTrucks: string[] = [];
let logist = '';
let clientId = '';
let n = 0;

const office = () => ({ actor: { id: logist, permissions: new Set(['plans.manage']), warehouseScoped: false } });

async function prixod(opts: { truck?: string; marked?: boolean } = {}): Promise<string> {
  n += 1;
  const [r] = await db
    .insert(receipts)
    .values({ number: `TK-${SFX}-${n}`, warehouseId: wh.yw, clientId, status: 'confirmed', createdBy: logist, confirmedAt: new Date(), confirmedBy: logist })
    .returning({ id: receipts.id });
  madeReceipts.push(r!.id);
  const [l] = await db
    .insert(receiptLots)
    .values({ receiptId: r!.id, seq: 1, letter: 'A', cycleNo: 1, productNameZh: '货', productNameRu: 'Товар', boxCount: 2, dimsMode: 'mixed', totalWeightKg: '10.000', totalVolumeM3: '0.1000' })
    .returning({ id: receiptLots.id });
  await db.insert(boxes).values(
    [1, 2].map((i) => ({
      lotId: l!.id,
      seqInLot: i,
      shortCode: `TK${SFX}${n}-${i}`,
      status: opts.truck ? 'loading' : 'in_stock',
      currentBatchId: opts.truck ?? null,
      currentWarehouseId: wh.yw,
    })),
  );
  if (opts.marked !== false) await db.insert(receiptTaxRefund).values({ receiptId: r!.id, setBy: logist });
  return r!.id;
}

async function truck(dest: string): Promise<string> {
  n += 1;
  const [row] = await db
    .insert(batches)
    .values({ code: `TKB-${SFX}-${n}`, originWarehouseId: wh.yw, destWarehouseId: dest, status: 'loading', createdBy: logist })
    .returning({ id: batches.id });
  madeTrucks.push(row!.id);
  return row!.id;
}

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => 'went through',
    (err: { code?: string }) => err.code ?? String(err),
  );
const stand = async (id: string) => (await taxRefundTracks({ asOf: new Date(), receiptIds: [id] }))[0];

beforeAll(async () => {
  logist = (await db.query.users.findFirst({ where: eq(users.phone, '+998900000003') }))!.id;
  const [yw, border, uz] = await db
    .insert(warehouses)
    .values([
      { code: `TY${SFX}`, batchPrefix: `TY${SFX}`, name: `TK yw ${SFX}`, country: 'CN', type: 'origin', timezone: 'Asia/Shanghai' },
      { code: `TB${SFX}`, batchPrefix: `TB${SFX}`, name: `TK border ${SFX}`, country: 'CN', type: 'origin', timezone: 'Asia/Shanghai' },
      { code: `TU${SFX}`, batchPrefix: `TU${SFX}`, name: `TK uz ${SFX}`, country: 'UZ', type: 'distribution', timezone: 'Asia/Tashkent' },
    ])
    .returning({ id: warehouses.id });
  wh.yw = yw!.id;
  wh.border = border!.id;
  wh.uz = uz!.id;
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `TK${SFX}`, name: `TK ${SFX}` })
    .returning({ id: clients.id });
  clientId = c!.id;
});

afterAll(async () => {
  const boxIds = db
    .select({ id: boxes.id })
    .from(boxes)
    .innerJoin(receiptLots, eq(receiptLots.id, boxes.lotId))
    .where(inArray(receiptLots.receiptId, madeReceipts));
  await db.delete(boxMovements).where(inArray(boxMovements.boxId, boxIds));
  await db.delete(boxes).where(inArray(boxes.lotId, db.select({ id: receiptLots.id }).from(receiptLots).where(inArray(receiptLots.receiptId, madeReceipts))));
  await db.delete(receiptLots).where(inArray(receiptLots.receiptId, madeReceipts));
  await db.delete(receipts).where(inArray(receipts.id, madeReceipts));
  await db.execute(sql`DELETE FROM tax_refund_daily WHERE user_id = ${logist}::uuid AND day IN ('2031-03-04', '2031-03-05')`);
  await db.execute(sql`DELETE FROM tax_refund_agents WHERE name LIKE ${`%${SFX}%`}`);
  await db.delete(factories).where(sql`${factories.name} LIKE ${`%${SFX}%`}`);
  await db.delete(notifications).where(and(eq(notifications.userId, logist), eq(notifications.type, 'TaxRefundPending')));
  await db.delete(batches).where(inArray(batches.id, madeTrucks));
  await db.delete(clients).where(eq(clients.id, clientId));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, Object.values(wh)));
});

describe('the stages', () => {
  it('no row is «no group»; a typed factory and agent are minted once and found again whatever the case', async () => {
    const a = await prixod();
    expect(await stand(a)).toMatchObject({ face: 'none', factoryId: null, inChina: 2, chinaCodes: `TY${SFX}` });
    await placeInGroup({ receiptId: a, seenStage: 'none', factoryName: FACTORY, agentName: AGENT }, office());
    expect(await stand(a)).toMatchObject({ face: 'agent', factoryName: FACTORY, agentName: AGENT, days: 0 });

    const b = await prixod();
    await placeInGroup({ receiptId: b, seenStage: 'none', factoryName: ` ${FACTORY.toLowerCase()} `, agentName: AGENT.toLowerCase() }, office());
    const [first, second] = [await stand(a), await stand(b)];
    expect(second!.factoryId).toBe(first!.factoryId);
    expect(second!.agentId).toBe(first!.agentId);
    expect((await trackFactories()).find((f) => f.id === first!.factoryId)).toMatchObject({ hasGroup: true, agentId: first!.agentId });
  });

  it('the group without the agent, then the papers, then the money back — and History says so', async () => {
    const id = await prixod();
    await placeInGroup({ receiptId: id, seenStage: 'none', factoryName: FACTORY }, office());
    expect((await stand(id))!.face).toBe('group');
    expect(await refusal(moveTrack({ receiptId: id, seenStage: 'group', to: 'papers' }, office()))).toBe('no_agent');
    await placeInGroup({ receiptId: id, seenStage: 'group', factoryName: FACTORY, agentName: AGENT }, office());
    await moveTrack({ receiptId: id, seenStage: 'agent', to: 'papers' }, office());
    await moveTrack({ receiptId: id, seenStage: 'papers', to: 'refunded' }, office());
    expect((await stand(id))!.face).toBe('refunded');
    const rows = await db.select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.entityId, id));
    const stages = rows.map((r) => (r.after as Record<string, string>).taxRefundStage).sort();
    expect(stages).toEqual(['🟠 group', '🟡 agent', '🔵 papers', '🟢 refunded'].sort());
  });

  it('correcting the agent keeps the stage and its clock; a press over a colleague’s move is refused', async () => {
    const id = await prixod();
    await placeInGroup({ receiptId: id, seenStage: 'none', factoryName: FACTORY, agentName: AGENT }, office());
    await moveTrack({ receiptId: id, seenStage: 'agent', to: 'papers' }, office());
    await db.execute(sql`UPDATE tax_refund_tracks SET stage_at = now() - interval '4 days' WHERE receipt_id = ${id}::uuid`);
    await placeInGroup({ receiptId: id, seenStage: 'papers', factoryName: FACTORY, agentName: `李 ${SFX}` }, office());
    expect(await stand(id)).toMatchObject({ face: 'papers', agentName: `李 ${SFX}`, days: 4 });
    expect(await refusal(moveTrack({ receiptId: id, seenStage: 'agent', to: 'refunded' }, office()))).toBe('changed');
    // A refused press writes nothing — not even the factory it typed.
    expect(await refusal(placeInGroup({ receiptId: id, seenStage: 'none', factoryName: `ghost ${SFX}` }, office()))).toBe('changed');
    expect((await trackFactories()).some((f) => f.name === `ghost ${SFX}`)).toBe(false);
  });

  it('«will not happen» needs its reason; the doors; an unmarked prixod has no refund', async () => {
    const id = await prixod();
    await placeInGroup({ receiptId: id, seenStage: 'none', factoryName: FACTORY, agentName: AGENT }, office());
    expect(await refusal(moveTrack({ receiptId: id, seenStage: 'agent', to: 'failed', reason: ' ' }, office()))).toBe('reason_required');
    await moveTrack({ receiptId: id, seenStage: 'agent', to: 'failed', reason: 'zavod rad etdi' }, office());
    expect(await stand(id)).toMatchObject({ face: 'failed', reason: 'zavod rad etdi' });

    const seller = { actor: { id: logist, permissions: new Set(['crm.leads']), warehouseScoped: false } };
    expect(await refusal(moveTrack({ receiptId: id, seenStage: 'failed', to: 'agent' }, seller))).toBe('not_allowed');
    const plain = await prixod({ marked: false });
    expect(await refusal(placeInGroup({ receiptId: plain, seenStage: 'none', factoryName: FACTORY }, office()))).toBe('not_found');
    expect(await stand(plain)).toBeUndefined();
  });

  it('a hidden agent leaves the picker, and his name typed again brings him back', async () => {
    const agent = (await listTaxRefundAgents()).find((a) => a.name === AGENT)!;
    await setTaxRefundAgentActive(agent.id, false, office());
    expect((await listTaxRefundAgents()).some((a) => a.id === agent.id)).toBe(false);
    const id = await prixod();
    await placeInGroup({ receiptId: id, seenStage: 'none', factoryName: FACTORY, agentName: AGENT }, office());
    expect((await listTaxRefundAgents()).some((a) => a.id === agent.id)).toBe(true);
  });
});

describe('«Jo‘natish» (his 5 and 6a)', () => {
  const held = async (id: string) => {
    try {
      await departBatch(id, { actorId: logist });
      return null;
    } catch (err) {
      expect(err).toBeInstanceOf(ScanError);
      expect((err as ScanError).code).toBe('tax_refund_not_ready');
      return (err as ScanError).detail;
    }
  };

  it('to the border: held with no agent, gone once he is in the group; cargo without the mark never counts', async () => {
    const b = await truck(wh.border);
    const id = await prixod({ truck: b });
    await prixod({ truck: b, marked: false });
    const number = (await stand(id))!.number;
    expect(await held(b)).toEqual({ lots: [`TK${SFX} (${number})`], need: 'agent' });
    await placeInGroup({ receiptId: id, seenStage: 'none', factoryName: FACTORY }, office());
    expect((await held(b))?.need).toBe('agent');
    await placeInGroup({ receiptId: id, seenStage: 'group', factoryName: FACTORY, agentName: AGENT }, office());
    expect(await held(b)).toBeNull();
    expect((await db.query.batches.findFirst({ where: eq(batches.id, b) }))!.status).toBe('in_transit');
  });

  it('out of China: the agent is not enough, the papers are', async () => {
    const b = await truck(wh.uz);
    const id = await prixod({ truck: b });
    await placeInGroup({ receiptId: id, seenStage: 'none', factoryName: FACTORY, agentName: AGENT }, office());
    expect((await held(b))?.need).toBe('papers');
    // Nothing moved.
    expect((await db.query.batches.findFirst({ where: eq(batches.id, b) }))!.status).toBe('loading');
    await moveTrack({ receiptId: id, seenStage: 'agent', to: 'papers' }, office());
    expect(await trackGateFor(b)).toEqual({ need: 'papers', blocked: [] });
    expect(await held(b)).toBeNull();
  });

  it('a permitted person’s reason sends it, and the departure’s History keeps the reason and the prixods', async () => {
    const b = await truck(wh.uz);
    const id = await prixod({ truck: b });
    const number = (await stand(id))!.number;
    await departBatch(b, { actorId: logist }, { taxRefundReason: 'mijoz kutmaydi' });
    const rows = await db.select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.entityId, b));
    const left = rows.map((r) => r.after as Record<string, unknown>).find((after) => after?.status === 'in_transit');
    expect(left!.taxRefundOverride).toBe(`mijoz kutmaydi — TK${SFX} (${number})`);
  });
});

describe('the morning message', () => {
  it('once a day per person, about what waits, and silent when nothing does', async () => {
    const waits = await prixod();
    const done = await prixod();
    await placeInGroup({ receiptId: done, seenStage: 'none', factoryName: FACTORY, agentName: AGENT }, office());
    const run = (day: string, receiptIds: string[]) =>
      sweepTaxRefundMorning({ asOf: new Date(`${day}T04:10:00Z`), receiptIds, userIds: [logist] });
    const number = (await stand(waits))!.number;
    expect((await run('2031-03-04', [waits])).waiting).toBe(1);
    await run('2031-03-04', [waits]);
    const told = async () =>
      (await db.select().from(notifications).where(and(eq(notifications.userId, logist), eq(notifications.type, 'TaxRefundPending')))).filter(
        (row) => String((row.payload as { text?: string }).text).includes(number),
      );
    expect(await told()).toHaveLength(1);
    await moveTrack({ receiptId: done, seenStage: 'agent', to: 'papers' }, office());
    await moveTrack({ receiptId: done, seenStage: 'papers', to: 'refunded' }, office());
    expect(await run('2031-03-05', [done])).toEqual({ waiting: 0, messages: 0 });
  });
});
