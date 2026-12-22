import 'dotenv/config';
import { moveReceipt } from '@/modules/wms/receipts/move';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  batches,
  boxMovements,
  boxes,
  clientNotices,
  clientTransactions,
  clients,
  dealStages,
  deals,
  handovers,
  issueApprovals,
  notifications,
  roles,
  settings,
  telegramLinks,
  userRoles,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { recordVerdict, submitPlan } from '@/modules/wms/planning/service';
import { departBatch, finishLoading, ingestLoadScans } from '@/modules/wms/scanning/service';
import { finishUnload, ingestUnloadScans } from '@/modules/wms/scanning/unload';
import { acceptFoundBox } from '@/modules/wms/inventory/service';
import { unpricedIssuedAudience } from '@/modules/wms/issue/service';
import { addTransaction, voidTransaction } from '@/modules/wms/finance/service';
import {
  gatedAt,
  unattachedChargesByClient,
  uncoveredBoxesOn,
  unpricedGate,
  unpricedReceiptsOn,
  type GateSince,
} from '@/modules/wms/finance/unpriced';
import { unbilledArrived } from '@/modules/wms/reports/business';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { withoutJit } from '@/modules/platform/db/no-jit';
import { issueBoxes } from '../fixtures/issue';
import { companyMoneySight } from '@/modules/wms/finance/scope';
import { debtReleases } from '@/modules/wms/debt/releases';
import { clientFeed } from '@/modules/wms/crm/feed';

/**
 * «Narx qo'yilmagan yuk» — the ONE rule behind the accountant's message at the
 * handover, the accountant's list and the dashboard (the owner's 2026-09-25
 * answers: Q4c all history, Q2 the found-back carton, Q1 the local leg,
 * answer 7 the split prixod). The BAN those answers came with is gone (his 2b
 * of 2026-12-22, docs/YUK-BERISH.md): cargo with no price goes out like any
 * other, and the accountant hears «💰 Narxsiz yuk berildi». So every case
 * that used to read a refusal at the counter reads the message instead — same
 * rule, same door, the count of cartons somebody still has to charge for.
 *
 * Every step goes through the real doors — confirmReceipt, the plan and its
 * verdict, the loading scans, departBatch, the unload scans, finishUnload,
 * acceptFoundBox, addTransaction, issueCargo — because each clause here is a
 * disagreement between two correct halves about membership.
 *
 * Money lives in 1613 (no other file's year). The accounting day
 * (`unpriced_gate_since`) is the migration's own moment, so every landing here
 * is after it; a carton that must sit BEFORE it has its own landing rows moved
 * to 2020 by a direct UPDATE. One case empties that setting and puts it back
 * in its own `finally` (#183).
 */

const S = String(Date.now()).slice(-6);
const DAY = '1613-06-10';
let actorId: string;
let stageId: string;
let gate: GateSince;
const W: Record<'yw' | 'and' | 'tas', string> = { yw: '', and: '', tas: '' };
const madeClients: string[] = [];
const madeDeals: string[] = [];
const madeUsers: string[] = [];
const ctx = () => ({ actorId });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function mintWarehouse(code: string, country: string, type: string) {
  const [row] = await db
    .insert(warehouses)
    .values({ code, batchPrefix: code, name: `Narxsiz ${code}`, country, type, timezone: 'Asia/Tashkent' })
    .returning({ id: warehouses.id });
  return row!.id;
}

let clientSeq = 0;
async function mkClient(tag: string, salesManagerId: string | null = null) {
  clientSeq += 1;
  const [row] = await db
    .insert(clients)
    .values({
      clientCode: `N${clientSeq}${tag}${S}`.slice(0, 10).toUpperCase(),
      name: `Narxsiz ${tag} ${S}`,
      salesManagerId,
    })
    .returning({ id: clients.id });
  madeClients.push(row!.id);
  return row!.id;
}

let dealSeq = 0;
async function mkDeal(clientId: string) {
  dealSeq += 1;
  const [row] = await db
    .insert(deals)
    .values({ code: `NX${S}-${dealSeq}`, clientId, stageId, title: `Narxsiz bitim ${dealSeq}`, createdBy: actorId })
    .returning({ id: deals.id });
  madeDeals.push(row!.id);
  return row!.id;
}

async function mkLot(clientId: string, boxCount: number, warehouseId: string, dealId: string | null = null) {
  const receiptId = uuidv4();
  const lotId = uuidv4();
  await db.insert(attachments).values({
    entityType: 'receipt_lot',
    entityId: lotId,
    kind: 'photo',
    storageKey: `narxsiz/${lotId}`,
    fileName: 'x.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1,
    uploadedBy: actorId,
  });
  await confirmReceipt(
    {
      receiptId,
      warehouseId,
      clientId,
      dealId,
      unclaimedMarking: '',
      lots: [
        {
          id: lotId,
          productNameZh: '无价货',
          boxCount,
          dimsMode: 'uniform',
          boxLengthCm: 50,
          boxWidthCm: 40,
          boxHeightCm: 30,
          boxWeightKg: 20,
        },
      ],
      extraCosts: [],
    } as never,
    ctx(),
  );
  const rows = await db.select().from(boxes).where(eq(boxes.lotId, lotId)).orderBy(boxes.seqInLot);
  return { receiptId, lotId, boxIds: rows.map((b) => b.id), codes: rows.map((b) => b.shortCode) };
}

const scan = (batchId: string, code: string) => ({
  clientEventUuid: uuidv4(),
  batchId,
  code,
  method: 'qr' as const,
  addedOnSpot: false,
  scannedAt: new Date().toISOString(),
});

/** Plan + approve + scan `codes` — the truck is planned/loading, not yet departed. */
async function loadTruck(lines: { lotId: string; take: number }[], codes: string[], origin: string, dest: string) {
  const sub = await submitPlan(
    { originWarehouseId: origin, destWarehouseId: dest, lines: lines.map((l) => ({ lotId: l.lotId, boxCount: l.take })) } as never,
    ctx(),
  );
  const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx());
  for (const code of codes) {
    const [ack] = await ingestLoadScans([scan(batch!.id, code)], ctx());
    if (ack!.result !== 'ok') throw new Error(`load ${code}: ${ack!.result} ${ack!.detail ?? ''}`);
  }
  return batch!;
}

async function depart(batchId: string) {
  await finishLoading(batchId, ctx());
  await sleep(15);
  await departBatch(batchId, ctx());
}

async function truck(lines: { lotId: string; take: number }[], codes: string[], origin: string, dest: string) {
  const batch = await loadTruck(lines, codes, origin, dest);
  await depart(batch.id);
  return batch;
}

async function unload(batchId: string, codes: string[]) {
  for (const code of codes) await ingestUnloadScans([scan(batchId, code)], ctx());
  await finishUnload(batchId, ctx(), { mayCloseWithMissing: true });
}

async function charge(
  clientId: string,
  amount: number,
  where: { batchId?: string; dealId?: string; txDate?: string } = {},
) {
  return addTransaction(
    {
      clientId,
      type: 'charge',
      amount,
      currency: 'USD',
      txDate: where.txDate ?? DAY,
      batchId: where.batchId,
      dealId: where.dealId,
    },
    ctx(),
  );
}

interface Told {
  id: string;
  userId: string;
  text: string;
}

/** Every «narxsiz yuk berildi» copy naming this client's code, oldest first. */
async function toldOf(clientId: string): Promise<Told[]> {
  const { clientCode } = (await db.query.clients.findFirst({ where: eq(clients.id, clientId) }))!;
  const rows = await db
    .select({ id: notifications.id, userId: notifications.userId, payload: notifications.payload })
    .from(notifications)
    .where(
      and(
        eq(notifications.type, 'UnpricedIssued'),
        sql`${notifications.payload}->>'text' LIKE ${`%${clientCode}: %`}`,
      ),
    )
    .orderBy(notifications.createdAt, notifications.id);
  return rows.map((row) => ({ id: row.id, userId: row.userId, text: String((row.payload as { text: string }).text) }));
}

/**
 * A handover through the real door — nothing refuses it any more — answered
 * with HOW MANY of its cartons the accountant was told left with no price:
 * the sum of the message's own lines («N12AB: 3 karobka · prixod …»), 0 when
 * nobody was told anything.
 */
async function issue(clientId: string, warehouseId: string, boxIds: string[], pressId?: string): Promise<number> {
  const before = new Set((await toldOf(clientId)).map((row) => row.id));
  await issueBoxes({ pressId, clientId, warehouseId, boxIds }, ctx());
  const fresh = (await toldOf(clientId)).filter((row) => !before.has(row.id));
  if (fresh.length === 0) return 0;
  // One message per press, however many people read it.
  expect(new Set(fresh.map((row) => row.text)).size).toBe(1);
  expect(new Set(fresh.map((row) => row.userId)).size).toBe(fresh.length);
  return [...fresh[0]!.text.matchAll(/^\S+: (\d+) karobka/gm)].reduce((sum, line) => sum + Number(line[1]), 0);
}

async function listed(clientIds: string[]) {
  return unpricedReceiptsOn(db, { kind: 'clients', clientIds });
}

async function uncovered(clientId: string) {
  return uncoveredBoxesOn(db, { kind: 'client', clientId }, { landedOnly: true });
}

/** Uncovered cartons still on a shelf that landed by road on or after the accounting day — what a handover would tell. */
async function wouldTell(clientId: string, receiptId: string) {
  return (await uncovered(clientId)).filter(
    (box) =>
      box.receiptId === receiptId &&
      (box.status === 'ready_for_pickup' || box.status === 'in_stock') &&
      gatedAt(box.roadLandedAt, gate),
  ).length;
}

beforeAll(async () => {
  actorId = (await db.select({ id: users.id }).from(users).where(eq(users.active, true)).limit(1))[0]!.id;
  stageId = (await db.query.dealStages.findFirst({ where: eq(dealStages.kind, 'open') }))!.id;
  gate = await unpricedGate();
  W.yw = await mintWarehouse(`NY${S}`, 'CN', 'origin');
  // A hub, so cargo lands `in_stock` and can be planned onward to Tashkent.
  W.and = await mintWarehouse(`NA${S}`, 'UZ', 'hub');
  W.tas = await mintWarehouse(`NT${S}`, 'UZ', 'distribution');
});

afterAll(async () => {
  // Money first (all of it this file's clients'), then the configuration: a
  // warehouse an audited action touched is DEACTIVATED, never deleted
  // (audit_log FK). The cargo stays, as in m4-unload.
  if (madeClients.length) {
    await db.delete(clientTransactions).where(inArray(clientTransactions.clientId, madeClients));
    // Every unload here claims a «yukingiz keldi» row for a fixture client:
    // left pending they are the notice drain's input for every later file,
    // and its queue is capped (arrival-staff and client-notices read the
    // first 200). Data this file made, gone with it.
    await db.delete(clientNotices).where(inArray(clientNotices.clientId, madeClients));
    // Every handover below tells the DEMO people who read the reports that
    // cargo left with no price: rows no other cleanup here reaches.
    for (const clientId of madeClients) {
      const ids = (await toldOf(clientId)).map((row) => row.id);
      if (ids.length) await db.delete(notifications).where(inArray(notifications.id, ids));
    }
    await db.delete(issueApprovals).where(inArray(issueApprovals.clientId, madeClients));
  }
  if (madeUsers.length) {
    await db.delete(telegramLinks).where(inArray(telegramLinks.userId, madeUsers));
    await db.delete(userRoles).where(inArray(userRoles.userId, madeUsers));
    await db.delete(users).where(inArray(users.id, madeUsers));
  }
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, Object.values(W).filter(Boolean)));
  await pgClient.end();
});

describe('the rule — which cargo has a price', () => {
  it('S1: a price on the truck covers its own client, and not a neighbour on the same truck', async () => {
    expect(gate.state).toBe('on');
    const x = await mkClient('A');
    const y = await mkClient('B');
    const a1 = await mkLot(x, 2, W.yw);
    const a2 = await mkLot(y, 3, W.yw);
    const t = await truck(
      [
        { lotId: a1.lotId, take: 2 },
        { lotId: a2.lotId, take: 3 },
      ],
      [...a1.codes, ...a2.codes],
      W.yw,
      W.tas,
    );
    await unload(t.id, [...a1.codes, ...a2.codes]);
    await charge(x, 600, { batchId: t.id });

    const rows = await listed([x, y]);
    expect(rows.map((r) => r.receiptId)).toEqual([a2.receiptId]);
    expect(rows[0]).toMatchObject({ boxes: 3, issuedBoxes: 0, walkIn: false });
    expect(rows[0]!.arrivalTrucks.map((truckRow) => truckRow.batchId)).toEqual([t.id]);

    // At the counter: Y's cargo goes and the accountant hears about all three…
    expect(await issue(y, W.tas, a2.boxIds)).toBe(3);
    // …X's is priced, and nobody is told anything.
    expect(await issue(x, W.tas, a1.boxIds)).toBe(0);
    // The list keeps the cargo that left: the money is owed all the same.
    expect((await listed([x, y])).map((r) => [r.receiptId, r.boxes, r.issuedBoxes])).toEqual([[a2.receiptId, 3, 3]]);
  });

  it('S3: a prixod split over two cross-border trucks, priced once, is covered whole (answer 7)', async () => {
    const z = await mkClient('C');
    const p = await mkLot(z, 4, W.yw);
    const t1 = await truck([{ lotId: p.lotId, take: 2 }], p.codes.slice(0, 2), W.yw, W.tas);
    const t2 = await truck([{ lotId: p.lotId, take: 2 }], p.codes.slice(2), W.yw, W.tas);
    await unload(t1.id, p.codes.slice(0, 2));
    await unload(t2.id, p.codes.slice(2));
    await charge(z, 800, { batchId: t1.id });

    expect(await listed([z])).toEqual([]);
    expect(await issue(z, W.tas, p.boxIds)).toBe(0);
  });

  it('a charge on the prixod’s DEAL covers it', async () => {
    const c = await mkClient('D');
    const dealId = await mkDeal(c);
    const p = await mkLot(c, 2, W.yw, dealId);
    const t = await truck([{ lotId: p.lotId, take: 2 }], p.codes, W.yw, W.tas);
    await unload(t.id, p.codes);
    expect(await listed([c])).toHaveLength(1);
    await charge(c, 300, { dealId });
    expect(await listed([c])).toEqual([]);
  });

  it('a card-only charge covers nothing, and is reported per client once', async () => {
    const c = await mkClient('E');
    const p = await mkLot(c, 2, W.yw);
    const q = await mkLot(c, 1, W.yw);
    const r = await mkLot(c, 1, W.yw);
    const t = await truck(
      [
        { lotId: p.lotId, take: 2 },
        { lotId: q.lotId, take: 1 },
        { lotId: r.lotId, take: 1 },
      ],
      [...p.codes, ...q.codes, ...r.codes],
      W.yw,
      W.tas,
    );
    await unload(t.id, [...p.codes, ...q.codes, ...r.codes]);
    // A storage fee typed on the card after the cargo — no truck, no deal.
    // Dated today: a card charge dated before the oldest unpriced prixod was
    // for older cargo and is not counted against this one.
    await charge(c, 50, { txDate: tashkentDay() });

    expect((await listed([c])).map((row) => row.receiptId).sort()).toEqual(
      [p.receiptId, q.receiptId, r.receiptId].sort(),
    );
    expect(await issue(c, W.tas, p.boxIds)).toBe(2);
    // Case 20: ONE $50, not $50 per unpriced prixod.
    expect((await unattachedChargesByClient(db, [c])).get(c)).toEqual({ cardOnlyUsd: 50, elsewhereUsd: 0 });
  });
});

describe('U25 — a carton that rode without a load scan', () => {
  it('is its truck’s cargo for the price too: the truck’s price covers it, on the list and at the counter', async () => {
    // The rider rule's second arm (`undocumented_transfer`): planned, missed
    // by the scanner, short-loaded back to the shelf — and on the truck
    // anyway, landed by the unload scan. The dashboard's old `rides` read
    // `batch_departed` only, so this truck's price never covered it there
    // while the pricing page and the client card counted it aboard.
    const u = await mkClient('Y');
    const v = await mkClient('Z');
    const lu = await mkLot(u, 1, W.yw);
    const lv = await mkLot(v, 1, W.yw);
    const e = await truck(
      [
        { lotId: lv.lotId, take: 1 },
        { lotId: lu.lotId, take: 1 },
      ],
      lv.codes,
      W.yw,
      W.tas,
    );
    for (const code of [...lv.codes, ...lu.codes]) await ingestUnloadScans([scan(e.id, code)], ctx());
    await finishUnload(e.id, ctx(), { mayCloseWithMissing: true });
    const [landing] = await db
      .select({ cause: boxMovements.cause })
      .from(boxMovements)
      .where(and(eq(boxMovements.boxId, lu.boxIds[0]!), eq(boxMovements.toWarehouseId, W.tas)));
    expect(landing!.cause).toBe('undocumented_transfer');

    // Aboard for the price door (the rider rule), so the price is taken…
    await charge(u, 90, { batchId: e.id });
    // …and it covers the carton everywhere the rule is asked.
    expect(await listed([u])).toEqual([]);
    expect((await unbilledArrived()).some((row) => row.clientId === u)).toBe(false);
    expect(await issue(u, W.tas, lu.boxIds)).toBe(0);
  });
});

describe('Q2 — a carton scanned onto A and found back at the origin', () => {
  /** 5 cartons scanned onto A; the fifth is found back at Yiwu and rides B. */
  async function fourPlusOne(tag: string, priceA: 'before_find' | 'after_find') {
    const c = await mkClient(tag);
    const p = await mkLot(c, 5, W.yw);
    const a = await loadTruck([{ lotId: p.lotId, take: 5 }], p.codes, W.yw, W.tas);
    await depart(a.id);
    const priced = priceA === 'before_find' ? await charge(c, 600, { batchId: a.id }) : null;
    await acceptFoundBox({ warehouseId: W.yw, code: p.codes[4]! }, ctx());
    const after = priceA === 'after_find' ? await charge(c, 600, { batchId: a.id }) : null;
    await unload(a.id, p.codes.slice(0, 4));
    const b = await truck([{ lotId: p.lotId, take: 1 }], [p.codes[4]!], W.yw, W.tas);
    await unload(b.id, [p.codes[4]!]);
    return { c, p, a, b, priceTx: (priced ?? after)! };
  }

  it('(a) A priced AFTER the find: the found carton is listed and told as unpriced — B is where it is priced', async () => {
    const { c, p, a, b } = await fourPlusOne('F', 'after_find');
    const rows = await listed([c]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ receiptId: p.receiptId, boxes: 1 });
    // The price on A was typed seeing A without this carton: it is right
    // where it is, so the carton is NOT «priced on another truck».
    expect(rows[0]!.elsewhere).toEqual([]);
    expect(rows[0]!.arrivalTrucks.map((t) => t.batchId)).toEqual([b.id]);
    expect(await issue(c, W.tas, [p.boxIds[4]!])).toBe(1);
    // The four that rode A are covered by A's price.
    expect(await issue(c, W.tas, p.boxIds.slice(0, 4))).toBe(0);
    // Priced on B → covered, though the carton has already left the shelf.
    await charge(c, 150, { batchId: b.id });
    expect(await listed([c])).toEqual([]);
    void a;
  });

  it('(b) A priced BEFORE the find: listed with «narx A da», still unpriced; void + re-enter clears the tag', async () => {
    const { c, p, a, b, priceTx } = await fourPlusOne('G', 'before_find');
    // A carries a plate (2026-12-10): the chip and the arrival link name the
    // truck with it beside the code; the code stays the key. B has none.
    await db.update(batches).set({ vehiclePlate: '40B777AA' }).where(eq(batches.id, a.id));
    let rows = await listed([c]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.elsewhere).toEqual([{ batchId: a.id, code: a.code, plate: '40B777AA', usd: 600 }]);
    expect(rows[0]!.arrivalTrucks).toEqual([{ batchId: b.id, code: b.code, plate: null }]);
    // A price that sits on another truck covers nothing here.
    expect((await uncovered(c)).map((box) => box.boxId)).toEqual([p.boxIds[4]!]);
    expect((await unattachedChargesByClient(db, [c])).get(c)).toEqual({ cardOnlyUsd: 0, elsewhereUsd: 600 });

    // The accountant voids and re-enters A's price after the find: still
    // listed, no longer «on another truck».
    await voidTransaction(priceTx.id, 'qayta', ctx(), { mayMoveTill: true });
    await charge(c, 480, { batchId: a.id });
    rows = await listed([c]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.elsewhere).toEqual([]);
    expect((await uncovered(c)).map((box) => box.boxId)).toEqual([p.boxIds[4]!]);

    await charge(c, 120, { batchId: b.id });
    expect(await listed([c])).toEqual([]);
    expect(await issue(c, W.tas, p.boxIds)).toBe(0);
  });
});

describe('Q1 — a local leg’s price does not cover cargo that came from China', () => {
  it('Yiwu → Andijan unpriced, Andijan → Tashkent priced (with the deal stamp): still listed and told', async () => {
    const l = await mkClient('H');
    const dealId = await mkDeal(l);
    const p = await mkLot(l, 2, W.yw, dealId);
    const cross = await truck([{ lotId: p.lotId, take: 2 }], p.codes, W.yw, W.and);
    await unload(cross.id, p.codes);

    // A prixod received IN Uzbekistan riding the same local truck.
    const m = await mkClient('I');
    const u = await mkLot(m, 1, W.and);

    const local = await truck(
      [
        { lotId: p.lotId, take: 2 },
        { lotId: u.lotId, take: 1 },
      ],
      [...p.codes, ...u.codes],
      W.and,
      W.tas,
    );
    await unload(local.id, [...p.codes, ...u.codes]);
    const priced = await charge(l, 36, { batchId: local.id });
    // R3a stamped the prixod's deal onto the local-leg price.
    expect(priced.dealId).toBe(dealId);
    await charge(m, 20, { batchId: local.id });

    const rows = await listed([l, m]);
    expect(rows.map((r) => r.receiptId)).toEqual([p.receiptId]);
    expect(rows[0]!.elsewhere.map((e) => e.batchId)).toEqual([local.id]);
    expect(rows[0]!.arrivalTrucks.map((t) => t.batchId)).toEqual([cross.id]);
    expect(await issue(l, W.tas, p.boxIds)).toBe(2);
    // The Uzbek-received prixod IS covered by the same truck's price.
    expect(await issue(m, W.tas, u.boxIds)).toBe(0);
  });
});

describe('which unpriced cargo the accountant hears about', () => {
  it('a walk-in is listed as «reyssiz» and never told; carried onward by a priced local truck it is covered', async () => {
    const n = await mkClient('J');
    const walk = await mkLot(n, 2, W.tas);
    let rows = await listed([n]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ boxes: 2, walkIn: true });
    // No truck of ours carried it, so no truck price can exist for it.
    expect(await issue(n, W.tas, walk.boxIds)).toBe(0);

    // A prixod typed at Yiwu by mistake and moved to Tashkent at the desk is
    // a walk-in there too — a correction is no truck (review, U30).
    const typo = await mkLot(n, 1, W.yw);
    await moveReceipt(typo.receiptId, W.tas, ctx());
    expect((await listed([n])).find((r) => r.receiptId === typo.receiptId)).toMatchObject({
      walkIn: true,
    });
    expect(await wouldTell(n, typo.receiptId)).toBe(0);

    const atAnd = await mkLot(n, 1, W.and);
    const t = await truck([{ lotId: atAnd.lotId, take: 1 }], atAnd.codes, W.and, W.tas);
    await unload(t.id, atAnd.codes);
    rows = await listed([n]);
    // Received at Andijan (a walk-in there), carried by OUR truck: it would be told.
    expect(rows.find((r) => r.receiptId === atAnd.receiptId)).toMatchObject({ boxes: 1, walkIn: false });
    expect(await wouldTell(n, atAnd.receiptId)).toBe(1);
    await charge(n, 15, { batchId: t.id });
    expect((await listed([n])).find((r) => r.receiptId === atAnd.receiptId)).toBeUndefined();
  });

  it('the live pointer does not cover: a price on the truck still loading tags the landed half, departure covers it', async () => {
    const c = await mkClient('K');
    const p = await mkLot(c, 4, W.yw);
    const t1 = await truck([{ lotId: p.lotId, take: 2 }], p.codes.slice(0, 2), W.yw, W.tas);
    await unload(t1.id, p.codes.slice(0, 2));
    const t2 = await loadTruck([{ lotId: p.lotId, take: 2 }], p.codes.slice(2), W.yw, W.tas);
    await charge(c, 900, { batchId: t2.id });

    const rows = await listed([c]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ boxes: 2 });
    expect(rows[0]!.elsewhere.map((e) => e.batchId)).toEqual([t2.id]);
    expect(await issue(c, W.tas, p.boxIds.slice(0, 2))).toBe(2);

    await depart(t2.id);
    expect(await listed([c])).toEqual([]);
  });

  it('the accounting day is an instant: of one lot, the carton landed before it goes unsaid, the one after is told', async () => {
    const c = await mkClient('L');
    const p = await mkLot(c, 2, W.yw);
    const t = await truck([{ lotId: p.lotId, take: 2 }], p.codes, W.yw, W.tas);
    await unload(t.id, p.codes);
    // The first carton's landing moved before the instant.
    await db.execute(sql`
      UPDATE box_movements SET created_at = '2020-01-01T00:00:00Z'
       WHERE box_id = ${p.boxIds[0]!} AND to_warehouse_id = ${W.tas}
    `);
    // The list is all history (Q4 c), so it holds both…
    expect((await listed([c]))[0]).toMatchObject({ boxes: 2 });
    // …and the message is about the one the accountant is asked to price.
    expect(await wouldTell(c, p.receiptId)).toBe(1);
    expect(await issue(c, W.tas, [p.boxIds[0]!])).toBe(0);
    expect(await issue(c, W.tas, [p.boxIds[1]!])).toBe(1);
  });

  it('an EMPTY accounting day tells about every unpriced carton — it no longer switches anything off (judge REM-5)', async () => {
    const c = await mkClient('EM');
    const p = await mkLot(c, 2, W.yw);
    const t = await truck([{ lotId: p.lotId, take: 2 }], p.codes, W.yw, W.tas);
    await unload(t.id, p.codes);
    const old = await mkLot(c, 1, W.tas);
    const [kept] = await db.select().from(settings).where(eq(settings.key, 'unpriced_gate_since'));
    expect(kept!.value).toBeTruthy();
    try {
      await db.update(settings).set({ value: '' }).where(eq(settings.key, 'unpriced_gate_since'));
      expect((await unpricedGate()).state).toBe('off');
      expect(await issue(c, W.tas, p.boxIds)).toBe(2);
      // «Every»: with no day set even a carton no truck of ours carried.
      expect(await issue(c, W.tas, old.boxIds)).toBe(1);
    } finally {
      await db.update(settings).set({ value: kept!.value }).where(eq(settings.key, 'unpriced_gate_since'));
    }
    expect((await unpricedGate()).state).toBe('on');
  });

  it('Q21 with no deal: priced while planned, every carton short-loaded, rides the next truck → «narx T da»', async () => {
    const c = await mkClient('N');
    const p = await mkLot(c, 2, W.yw);
    // Another client's carton, so the truck has something to leave with.
    const filler = await mkLot(await mkClient('O'), 1, W.yw);
    // Planned on T, priced, loaded with nothing of it: finishLoading short-loads both.
    const t = await loadTruck(
      [
        { lotId: p.lotId, take: 2 },
        { lotId: filler.lotId, take: 1 },
      ],
      filler.codes,
      W.yw,
      W.tas,
    );
    await charge(c, 600, { batchId: t.id });
    await depart(t.id);
    const t2 = await truck([{ lotId: p.lotId, take: 2 }], p.codes, W.yw, W.tas);
    await unload(t2.id, p.codes);

    const rows = await listed([c]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.elsewhere).toEqual([{ batchId: t.id, code: t.code, plate: null, usd: 600 }]);
    expect(await issue(c, W.tas, p.boxIds)).toBe(2);
    expect((await unattachedChargesByClient(db, [c])).get(c)).toEqual({ cardOnlyUsd: 0, elsewhereUsd: 600 });
  });

  it('a truck price stamped with the deal covers the cargo that RODE that truck, never the deal’s next prixod (review of gate, U29)', async () => {
    // R3a writes the deal onto a truck price whose aboard cargo belongs to one
    // deal. The deal clause asked «same deal» with no truck, so pricing truck
    // T1 made every later prixod of that deal «priced» — the deal's second
    // shipment on an unpriced T2 went out of the counter and nobody heard.
    const c = await mkClient('DT');
    const dealId = await mkDeal(c);
    const p1 = await mkLot(c, 1, W.yw, dealId);
    const t1 = await truck([{ lotId: p1.lotId, take: 1 }], p1.codes, W.yw, W.tas);
    await unload(t1.id, p1.codes);
    const priced = await charge(c, 400, { batchId: t1.id });
    expect(priced.dealId).toBe(dealId);

    const p2 = await mkLot(c, 2, W.yw, dealId);
    const t2 = await truck([{ lotId: p2.lotId, take: 2 }], p2.codes, W.yw, W.tas);
    await unload(t2.id, p2.codes);

    expect(await issue(c, W.tas, p2.boxIds)).toBe(2);
    expect((await listed([c])).map((r) => r.receiptId)).toEqual([p2.receiptId]);
    // The prixod that rode T1 stays covered by T1's price.
    expect(await issue(c, W.tas, p1.boxIds)).toBe(0);
  });

  it('Q21 with a deal on the prixod and none on the price: the short-loaded prixod is NOT covered (U03 money judge 1)', async () => {
    // The prixod carries a deal; the client's other prixod on the same truck
    // carries none, so R3a stamps no deal onto the price (two deals aboard,
    // `soleDealOf` answers null). The deal clause then compared a deal with
    // NULL — «true AND NULL» — and a NULL `names` fell through the CASE to
    // «covered»: the counter said nothing about the unpriced cartons and the
    // list never showed them.
    const c = await mkClient('DN');
    const dealId = await mkDeal(c);
    const p = await mkLot(c, 2, W.yw, dealId);
    const q = await mkLot(c, 1, W.yw);
    const filler = await mkLot(await mkClient('DO'), 1, W.yw);
    const t = await loadTruck(
      [
        { lotId: p.lotId, take: 2 },
        { lotId: q.lotId, take: 1 },
        { lotId: filler.lotId, take: 1 },
      ],
      [...q.codes, ...filler.codes],
      W.yw,
      W.tas,
    );
    const priced = await charge(c, 900, { batchId: t.id });
    expect(priced.dealId).toBeNull();
    await depart(t.id);
    const t2 = await truck([{ lotId: p.lotId, take: 2 }], p.codes, W.yw, W.tas);
    await unload(t2.id, p.codes);

    // The counter first: this is the door the cargo leaves by.
    expect(await issue(c, W.tas, p.boxIds)).toBe(2);
    const rows = await listed([c]);
    expect(rows.map((r) => r.receiptId)).toEqual([p.receiptId]);
    expect(rows[0]!.elsewhere).toEqual([{ batchId: t.id, code: t.code, plate: null, usd: 900 }]);
  });
});

describe('cargo with no price goes out, and somebody is told (2b, 2026-12-22)', () => {
  async function landed(tag: string, n = 2) {
    const c = await mkClient(tag);
    const p = await mkLot(c, n, W.yw);
    const t = await truck([{ lotId: p.lotId, take: n }], p.codes, W.yw, W.tas);
    await unload(t.id, p.codes);
    return { c, p, t };
  }

  it('a debtor’s unpriced cargo leaves with no question asked: the debt is written on the handover, the price told', async () => {
    const { c, p } = await landed('R', 1);
    await charge(c, 70);
    const pressId = uuidv4();
    expect(await issue(c, W.tas, p.boxIds, pressId)).toBe(1);
    const [h] = await db.select().from(handovers).where(eq(handovers.clientId, c));
    // What he owed is still stored — the register «Qarzga berilgan yuklar»
    // lives on it — and nobody's tick or reason is.
    expect(h).toMatchObject({
      owedUsd: '70.00',
      blockingUsd: '70.00',
      deferredUsd: '0.00',
      priceOk: false,
      debtOk: false,
      debtNote: null,
    });
    const audit = (await db.execute<{ after: Record<string, unknown> }>(sql`
      SELECT after FROM audit_log WHERE entity_type = 'handover' AND entity_id = ${h!.id}
    `))[0]!;
    expect(audit.after).toMatchObject({
      boxCount: 1,
      debt: { owedUsd: 70, blockingUsd: 70, deferredUsd: 0 },
    });
    // «Xabar ham kelmasin» (1b): the old «🔓 Qarzga yuk berildi» is not sent.
    const released = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.type, 'DebtReleased'), sql`${notifications.payload}->>'handoverId' = ${h!.id}`));
    expect(released).toEqual([]);
  });

  it('is told ONCE — the same press sent again moves nothing and tells nobody a second time', async () => {
    const { c, p } = await landed('V', 1);
    const pressId = uuidv4();
    expect(await issue(c, W.tas, p.boxIds, pressId)).toBe(1);
    const first = await toldOf(c);
    expect(first.length).toBeGreaterThan(0);
    expect(await issue(c, W.tas, p.boxIds, pressId)).toBe(0);
    expect((await toldOf(c)).map((row) => row.id)).toEqual(first.map((row) => row.id));
    expect(await db.select().from(handovers).where(eq(handovers.clientId, c))).toHaveLength(1);
  });

  it('the message names the code, the cartons, the prixod, the truck with its plate and who GAVE the cargo', async () => {
    const { c, p, t } = await landed('Z', 2);
    // Set after the landing, as the office does it; the words are built when
    // the cargo goes out (2026-12-10: every truck is printed with its plate).
    await db.update(batches).set({ vehiclePlate: '60B777AA' }).where(eq(batches.id, t.id));
    expect(await issue(c, W.tas, p.boxIds)).toBe(2);
    const { clientCode } = (await db.query.clients.findFirst({ where: eq(clients.id, c) }))!;
    const { fullName } = (await db.query.users.findFirst({ where: eq(users.id, actorId) }))!;
    const [row] = await listed([c]);
    const text = (await toldOf(c))[0]!.text;
    expect(text.split('\n').slice(0, 3)).toEqual([
      `💰 Narxsiz yuk berildi — ${clientCode} · NT${S}`,
      `${clientCode}: 2 karobka · prixod ${row!.number} (${t.code} [60B777AA])`,
      // Nobody ALLOWS it any more, so no «Ruxsat:» line: the giver is the fact.
      `Berdi: ${fullName}`,
    ]);
    expect(text).not.toContain('Ruxsat');
  });

  it('goes to the accountant when one can be reached, and to every reader of the reports when none can (ACC-7)', async () => {
    const holders = async (code: string) =>
      (
        await db
          .select({ id: users.id })
          .from(users)
          .innerJoin(userRoles, eq(userRoles.userId, users.id))
          .innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(and(eq(roles.code, code), eq(users.active, true)))
      )
        .map((row) => row.id)
        // The presser is never told his own press, whoever he is here.
        .filter((id) => id !== actorId);
    const demo = await holders('accountant');
    const admins = await holders('admin');
    expect(demo.length).toBeGreaterThan(0);
    expect(admins.length).toBeGreaterThan(0);
    // No accountant with a working Telegram (a link another file left on the
    // demo one is set aside and put back): a row settled «telegram not linked»
    // is on no screen, so everybody who reads the reports is asked.
    const parked = await db
      .update(telegramLinks)
      .set({ status: 'pending' })
      .where(and(inArray(telegramLinks.userId, demo), eq(telegramLinks.status, 'linked')))
      .returning({ id: telegramLinks.id });
    try {
      expect(await unpricedIssuedAudience(actorId)).toEqual(expect.arrayContaining([...demo, ...admins]));
    } finally {
      if (parked.length) {
        await db
          .update(telegramLinks)
          .set({ status: 'linked' })
          .where(inArray(telegramLinks.id, parked.map((link) => link.id)));
      }
    }

    // An accountant whose Telegram works: he is told, and nobody else is.
    const [accountantRole] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'accountant'));
    const [person] = await db
      .insert(users)
      .values({ fullName: `Narxsiz buxgalter ${S}`, phone: `+99861${S}7`, passwordHash: 'x' })
      .returning({ id: users.id });
    madeUsers.push(person!.id);
    await db.insert(userRoles).values({ userId: person!.id, roleId: accountantRole!.id });
    await db.insert(telegramLinks).values({
      userId: person!.id,
      telegramChatId: BigInt(`61${S}`),
      status: 'linked',
    });
    const reachable = await unpricedIssuedAudience(actorId);
    expect(reachable).toContain(person!.id);
    // The accountants by ROLE — no admin among them.
    expect([...reachable].sort()).toEqual([...demo, person!.id].sort());

    const { c, p } = await landed('W', 1);
    expect(await issue(c, W.tas, p.boxIds)).toBe(1);
    expect((await toldOf(c)).map((row) => row.userId).sort()).toEqual([...demo, person!.id].sort());
  });

  it('ONE reason rule over the OLD releases: an approval asked over a debt, spent for its PRICE, carries no debt reason (I8)', async () => {
    // Nobody asks for a permission any more, but the register and the lenta
    // still read the ones that were spent before 2026-12-22. The register
    // lists a release by the figure the handover stored, and the lenta used to
    // pick its reason by «an approval was consumed» — so they split exactly
    // here: asked over $100, the client paid, spent for the price alone.
    const c = await mkClient('I8');
    const [old] = await db
      .insert(handovers)
      .values({
        clientId: c,
        warehouseId: W.tas,
        kind: 'issued_to_client',
        personName: 'Eski oluvchi',
        personPhone: '',
        owedUsd: '0.00',
        blockingUsd: '0.00',
        deferredUsd: '0.00',
        createdBy: actorId,
      })
      .returning({ id: handovers.id });
    await db.insert(issueApprovals).values({
      clientId: c,
      warehouseId: W.tas,
      blockingDebtUsd: '100',
      requestedBy: actorId,
      requestNote: 'narx keyin',
      status: 'consumed',
      decidedBy: actorId,
      decidedAt: new Date(),
      consumedHandoverId: old!.id,
      consumedAt: new Date(),
    });
    const sight = companyMoneySight({ id: 'x', permissions: new Set(['finance.manage', 'finance.reports']) })!;
    const register = async () =>
      (
        await debtReleases(sight, { from: null, to: null, approverId: null, freeOnly: false, includeReturned: true })
      ).rows.filter((row) => row.handoverId === old!.id);
    const lenta = async () => (await clientFeed(c, { money: true })).find((row) => row.id === `hv-${old!.id}`)!.meta;
    expect(await register()).toEqual([]);
    expect((await lenta()).debtOverride).toBe(false);
    expect((await lenta()).debtNote ?? null).toBeNull();

    // The control: the very same approval spent over a debt that stood — both say it, with the reason.
    await db.update(handovers).set({ owedUsd: '100.00', blockingUsd: '100.00' }).where(eq(handovers.id, old!.id));
    expect((await register()).map((row) => row.kind)).toEqual(['approval']);
    expect(await lenta()).toMatchObject({ debtOverride: true, debtNote: 'narx keyin' });
  });
});

describe('one predicate (#513)', () => {
  it('the dashboard’s list is the accountant’s list grouped by client, and a handover tells exactly its cartons off our trucks', async () => {
    const all = await unpricedReceiptsOn(db, {
      kind: 'company',
      warehouseIds: undefined,
      ownerId: undefined,
      landedFrom: undefined,
    });
    const mine = new Set(madeClients);
    const perClient = new Map<string, { receipts: number; boxes: number; issued: number }>();
    for (const r of all.filter((row) => mine.has(row.clientId))) {
      const prev = perClient.get(r.clientId) ?? { receipts: 0, boxes: 0, issued: 0 };
      perClient.set(r.clientId, {
        receipts: prev.receipts + 1,
        boxes: prev.boxes + r.boxes,
        issued: prev.issued + r.issuedBoxes,
      });
    }
    const dashboard = (await unbilledArrived()).filter((row) => mine.has(row.clientId));
    // Not vacuous: this runs after the cases above left their cargo behind.
    expect(perClient.size).toBeGreaterThan(3);
    expect(dashboard.length).toBe(perClient.size);
    for (const row of dashboard) {
      expect({ receipts: row.receipts, boxes: row.boxes, issued: row.issuedBoxes }).toEqual(
        perClient.get(row.clientId),
      );
    }

    // Every listed carton still on the shelf is handed out alone: the
    // accountant hears about it exactly when a truck of ours landed it on or
    // after the accounting day, and about nothing else.
    const seen = { told: 0, unsaid: 0 };
    for (const clientId of madeClients) {
      const boxesHere = (await uncovered(clientId)).filter(
        (b) => b.warehouseId === W.tas && (b.status === 'ready_for_pickup' || b.status === 'in_stock'),
      );
      for (const box of boxesHere) {
        const expected =
          box.roadLandedAt !== null && gate.state === 'on' && box.roadLandedAt >= gate.since ? 1 : 0;
        expect([box.boxId, await issue(clientId, W.tas, [box.boxId])]).toEqual([box.boxId, expected]);
        seen[expected ? 'told' : 'unsaid'] += 1;
      }
    }
    // Not vacuous on either side: the cases above leave cargo of both kinds.
    expect(seen.told).toBeGreaterThan(0);
    expect(seen.unsaid).toBeGreaterThan(0);
  });

  it('the company-wide reads ask their question with JIT off — and the answer is the same one', async () => {
    const company = { kind: 'company', warehouseIds: undefined, ownerId: undefined, landedFrom: undefined } as const;
    const [before] = (await db.execute(sql`SHOW jit`)) as unknown as { jit: string }[];
    const [seen] = (await withoutJit((exec) => exec.execute(sql`SHOW jit`))) as unknown as { jit: string }[];
    expect(seen!.jit).toBe('off');
    const plain = (await unpricedReceiptsOn(db, company)).map((r) => r.receiptId).sort();
    const noJit = (await withoutJit((exec) => unpricedReceiptsOn(exec, company))).map((r) => r.receiptId).sort();
    expect(noJit).toEqual(plain);
    // …and the session it borrowed is not left changed (SET LOCAL).
    const [after] = (await db.execute(sql`SHOW jit`)) as unknown as { jit: string }[];
    expect(after!.jit).toBe(before!.jit);
  });

  it('a budgeted read is abandoned by postgres at its budget — the home row then shows no number (review, U26)', async () => {
    const started = Date.now();
    await expect(withoutJit((exec) => exec.execute(sql`SELECT pg_sleep(2)`), { timeoutMs: 200 })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1500);
    const [timeout] = (await db.execute(sql`SHOW statement_timeout`)) as unknown as { statement_timeout: string }[];
    expect(timeout!.statement_timeout).toBe('0');
  });
});
