import 'dotenv/config';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The seal mints its ticket for `calc_request_receipts` with `sentFromOn()` on
// the pool (§J1). One test seals «as if one migration behind»: the module's
// own `sentFromOff()` stands in for that answer — nothing else is replaced.
const behind = vi.hoisted(() => ({ on: false }));
vi.mock('@/modules/wms/receipts/taxrefund-ready', async (original) => {
  const real = await original<typeof import('@/modules/wms/receipts/taxrefund-ready')>();
  return { ...real, sentFromOn: async () => (behind.on ? real.sentFromOff() : real.sentFromOn()) };
});

import { db, pgClient } from '@/modules/platform/db/client';
import {
  calcExtras,
  calcGroups,
  calcRequestItems,
  calcRequestReceipts,
  calcRequests,
  calcVersions,
  clients,
  crmActivities,
  dealStages,
  deals,
  events,
  notifications,
  receiptLots,
  receipts,
  roles,
  tasks,
  userRoles,
  users,
} from '@/modules/platform/db/schema';
import { openCalcRequest } from '@/modules/wms/calc/service';
import { recalcFromSealed, sealCalc, setFreightZone } from '@/modules/wms/calc/workspace';
import { answerLinkAsk, linkAskTag, setCalcLink } from '@/modules/wms/calc/link';
import { sawRev } from '../fixtures/calc-saw-rev';

/**
 * «🧮 Hisoblatishga yuborish»'s link back (0153, docs/TAX-REFUND-BITIMSIZ.md
 * §J10 — his «prixod shu hisobga o'zi bog'lanadi»): a prixod a person SENT a
 * job from is suggested onto that job when it is sealed, with no date window,
 * whatever the window guess answers. Through the real doors: `openCalcRequest`
 * writes the «sent from» row, `sealCalc` stamps it.
 *
 * The five shapes the judge named (a)-(e), the seal one migration behind, and
 * the row itself.
 */
const SUFFIX = String(Date.now()).slice(-6);
let seq = 0;
const tag = () => `HLB-${SUFFIX}-${(seq += 1)}`;

let sealerId = '';
let clientId = '';
let otherClientId = '';
let warehouseId = '';
let stageId = '';
const madeRequests: string[] = [];
const madeReceipts: string[] = [];
const madeDeals: string[] = [];
const ctx = () => ({ actorId: sealerId });
const SEAL = { discountUsd: 0, discountReason: null, bandOverrideMin: null, bandOverrideReason: null };

beforeAll(async () => {
  const [u] = await db
    .insert(users)
    .values({ phone: `+99895${String(Date.now()).slice(-7)}`, fullName: `Link back sealer ${SUFFIX}`, passwordHash: 'x' })
    .returning();
  sealerId = u!.id;
  const ved = await db.query.roles.findFirst({ where: eq(roles.code, 'ved_manager') });
  await db.insert(userRoles).values({ userId: sealerId, roleId: ved!.id });
  const [c] = await db.insert(clients).values({ clientCode: `HB${SUFFIX}`, name: `Link back ${SUFFIX}` }).returning();
  clientId = c!.id;
  const [o] = await db.insert(clients).values({ clientCode: `HO${SUFFIX}`, name: `Link back other ${SUFFIX}` }).returning();
  otherClientId = o!.id;
  const stage = await db.query.dealStages.findFirst({ where: eq(dealStages.kind, 'open') });
  stageId = stage!.id;
  const wh = await db.query.warehouses.findFirst();
  warehouseId = wh!.id;
});

afterAll(async () => {
  behind.on = false;
  if (madeReceipts.length > 0) {
    await db.delete(receiptLots).where(inArray(receiptLots.receiptId, madeReceipts));
    await db.update(receipts).set({ calcRequestId: null }).where(inArray(receipts.id, madeReceipts));
  }
  if (madeRequests.length > 0) {
    await db.delete(calcRequestReceipts).where(inArray(calcRequestReceipts.requestId, madeRequests));
    await db.delete(calcVersions).where(inArray(calcVersions.requestId, madeRequests));
    await db.delete(calcExtras).where(inArray(calcExtras.requestId, madeRequests));
    await db.delete(calcRequestItems).where(inArray(calcRequestItems.requestId, madeRequests));
    await db.delete(calcGroups).where(inArray(calcGroups.requestId, madeRequests));
    const rows = await db
      .select({ taskId: calcRequests.taskId })
      .from(calcRequests)
      .where(inArray(calcRequests.id, madeRequests));
    await db.update(calcRequests).set({ supersedesRequestId: null }).where(inArray(calcRequests.id, madeRequests));
    await db.delete(calcRequests).where(inArray(calcRequests.id, madeRequests));
    const taskIds = rows.map((r) => r.taskId).filter(Boolean) as string[];
    if (taskIds.length > 0) {
      await db.delete(events).where(inArray(events.entityId, taskIds));
      await db.delete(tasks).where(inArray(tasks.id, taskIds));
    }
  }
  if (madeReceipts.length > 0) await db.delete(receipts).where(inArray(receipts.id, madeReceipts));
  if (madeDeals.length > 0) {
    await db.delete(crmActivities).where(inArray(crmActivities.entityId, madeDeals));
    await db.delete(deals).where(inArray(deals.id, madeDeals));
  }
  await db.delete(notifications).where(eq(notifications.userId, sealerId));
  await db.delete(userRoles).where(eq(userRoles.userId, sealerId));
  await db.update(clients).set({ active: false }).where(inArray(clients.id, [clientId, otherClientId]));
  // Audited: deactivated, never deleted (audit_log FK).
  await db.update(users).set({ active: false }).where(eq(users.id, sealerId));
  await pgClient.end();
});

async function newDeal(): Promise<string> {
  const [d] = await db
    .insert(deals)
    .values({ code: `HB-${tag()}`, clientId, stageId, title: 'Link back fixture', createdBy: sealerId })
    .returning();
  madeDeals.push(d!.id);
  return d!.id;
}

/** An open yolkira job on the deal — the tariff alone prices it — sent from `fromReceipt` when given. */
async function openJob(dealId: string, fromReceipt?: string): Promise<string> {
  const request = await openCalcRequest(
    {
      intakeDoor: null,
      entityType: 'deal',
      entityId: dealId,
      section: 'yolkira',
      fromCity: 'Yiwu',
      toCity: 'Toshkent',
      weightKg: 1500,
      volumeM3: 30,
      items: [{ name: `tovar ${tag()}`, quantity: 10 }],
      source: 'card',
      ...(fromReceipt ? { sentFromReceiptId: fromReceipt } : {}),
    },
    ctx(),
  );
  madeRequests.push(request.id);
  await setFreightZone(request.id, 'cn', ctx());
  // The window opens an hour ago (calc-link-ask's fixture): a prixod
  // confirmed seconds ago is inside it, one confirmed days ago is not.
  await db
    .update(calcRequests)
    .set({ requestedAt: sql`now() - interval '1 hour'` })
    .where(eq(calcRequests.id, request.id));
  return request.id;
}

async function seal(requestId: string): Promise<void> {
  await sealCalc(requestId, { ...SEAL, sawRev: await sawRev(requestId) }, ctx());
}

async function receiptOn(dealId: string, confirmedAt: Date): Promise<string> {
  const [row] = await db
    .insert(receipts)
    .values({
      number: `HB${tag()}`,
      warehouseId,
      clientId,
      status: 'confirmed',
      createdBy: sealerId,
      confirmedAt,
      confirmedBy: sealerId,
      dealId,
    })
    .returning();
  madeReceipts.push(row!.id);
  await db.insert(receiptLots).values({
    receiptId: row!.id,
    seq: 1,
    productNameZh: `tovar ${tag()}`,
    boxCount: 1,
    dimsMode: 'mixed',
    totalWeightKg: '1400',
    totalVolumeM3: '28',
  });
  return row!.id;
}

/** Days before any request of the test: no window guess can ever reach it. */
const longAgo = () => new Date(Date.now() - 3 * 86_400_000);
/** Inside a window that opened an hour ago. */
const lately = () => new Date(Date.now() - 5000);
const read = (id: string) => db.query.receipts.findFirst({ where: eq(receipts.id, id) });

describe('openCalcRequest writes the «sent from» row inside its own transaction', () => {
  it('the row names the request, the prixod and the sender; a twin of the note writes nothing twice', async () => {
    const dealId = await newDeal();
    const prixod = await receiptOn(dealId, longAgo());
    const noteId = crypto.randomUUID();
    const input = {
      intakeDoor: null,
      entityType: 'deal' as const,
      entityId: dealId,
      section: 'yolkira' as const,
      fromCity: 'Yiwu',
      toCity: 'Toshkent',
      weightKg: 100,
      volumeM3: 1,
      items: [{ name: `tovar ${tag()}`, quantity: 1 }],
      source: 'card' as const,
      note: { id: noteId, text: 'Link back note' },
      sentFromReceiptId: prixod,
    };
    const first = await openCalcRequest(input, ctx());
    madeRequests.push(first.id);
    expect(first.existing).toBe(false);
    expect(first.sentFromWritten).toBe(true);
    const rows = await db.select().from(calcRequestReceipts).where(eq(calcRequestReceipts.requestId, first.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.receiptId).toBe(prixod);
    expect(rows[0]!.sentBy).toBe(sealerId);

    // The same note again — a second press of one form: the root answers, and
    // the row stays one.
    const twin = await openCalcRequest({ ...input, note: null, noteId }, ctx());
    expect(twin).toMatchObject({ id: first.id, existing: true, sentFromWritten: true });
    const again = await db.select().from(calcRequestReceipts).where(eq(calcRequestReceipts.requestId, first.id));
    expect(again).toHaveLength(1);
  });

  it('a door that sends from no prixod writes no row and says so', async () => {
    const dealId = await newDeal();
    const requestId = await openJob(dealId);
    const rows = await db.select().from(calcRequestReceipts).where(eq(calcRequestReceipts.requestId, requestId));
    expect(rows).toHaveLength(0);
  });
});

describe('the seal links the sent prixod back (§J10)', () => {
  it('(a) a deal already holding another standing seal: the sent prixod goes to the NEW seal, its window guess replaced', async () => {
    const dealId = await newDeal();
    const first = await openJob(dealId);
    // Confirmed inside the first job's window: the first seal guesses it.
    const sent = await receiptOn(dealId, lately());
    const bystander = await receiptOn(dealId, lately());
    await seal(first);
    expect((await read(sent))!.calcRequestId).toBe(first);
    // A person's 🧮 on that prixod opens a second job on the same deal…
    const second = await openJob(dealId, sent);
    // …and the bystander's guess is taken off, so it is unlinked when the
    // second seal comes: with TWO standing seals the window guess says nothing.
    await db.update(receipts).set({ calcRequestId: null, calcLinkSource: null }).where(eq(receipts.id, bystander));
    await db.update(receipts).set({ calcLinkNotifiedAt: new Date() }).where(eq(receipts.id, sent));
    await seal(second);

    const p = await read(sent);
    expect(p!.calcRequestId).toBe(second);
    expect(p!.calcLinkSource).toBe('auto');
    expect(p!.calcLinkConfirmedAt).toBeNull();
    // Owed a question to the sealer (the existing link-ask).
    expect(p!.calcLinkNotifiedAt).toBeNull();
    // The window guess alone would have said nothing: two seals stand.
    expect((await read(bystander))!.calcRequestId).toBeNull();
  });

  it('a sent prixod confirmed long before the job is linked all the same — no date window', async () => {
    const dealId = await newDeal();
    const sent = await receiptOn(dealId, longAgo());
    const notSent = await receiptOn(dealId, longAgo());
    const requestId = await openJob(dealId, sent);
    await seal(requestId);
    expect((await read(sent))!.calcRequestId).toBe(requestId);
    expect((await read(notSent))!.calcRequestId).toBeNull();
  });

  it('(b) an answered («Готово») parent sealed nothing: its correction’s seal links what was sent to the parent', async () => {
    const dealId = await newDeal();
    const sent = await receiptOn(dealId, longAgo());
    const parent = await openJob(dealId, sent);
    await db
      .update(calcRequests)
      .set({ completedAt: new Date(), completedBy: sealerId, completedVia: 'task', answerAmount: '900' })
      .where(eq(calcRequests.id, parent));
    const child = (await recalcFromSealed(parent, ctx())).id;
    madeRequests.push(child);
    await setFreightZone(child, 'cn', ctx());
    await seal(child);
    const p = await read(sent);
    expect(p!.calcRequestId).toBe(child);
    expect(p!.calcLinkSource).toBe('auto');
  });

  it('(c) a client correction between the send and the seal: not stamped — it is another customer’s cargo now', async () => {
    const dealId = await newDeal();
    const sent = await receiptOn(dealId, longAgo());
    const requestId = await openJob(dealId, sent);
    await db.update(receipts).set({ clientId: otherClientId }).where(eq(receipts.id, sent));
    await seal(requestId);
    const p = await read(sent);
    expect(p!.calcRequestId).toBeNull();
    expect(p!.calcLinkSource).toBeNull();
  });

  it('(d) a sealed parent whose guess was ❌’d: the correction’s seal does not ask about it again', async () => {
    const dealId = await newDeal();
    const sent = await receiptOn(dealId, longAgo());
    const parent = await openJob(dealId, sent);
    await seal(parent);
    expect((await read(sent))!.calcRequestId).toBe(parent);
    expect(await answerLinkAsk(sent, linkAskTag(parent), 'drop', 'all', ctx())).toBe('dropped');
    const child = (await recalcFromSealed(parent, ctx())).id;
    madeRequests.push(child);
    await setFreightZone(child, 'cn', ctx());
    await seal(child);
    const p = await read(sent);
    expect(p!.calcRequestId).toBeNull();
    expect(p!.calcLinkSource).toBeNull();
  });

  it('(e) a person’s link to another calculation stays', async () => {
    const dealId = await newDeal();
    const first = await openJob(dealId);
    await seal(first);
    const sent = await receiptOn(dealId, longAgo());
    await setCalcLink(sent, first, 'all', ctx());
    const second = await openJob(dealId, sent);
    await seal(second);
    const p = await read(sent);
    expect(p!.calcRequestId).toBe(first);
    expect(p!.calcLinkSource).toBe('person');
    expect(p!.calcLinkConfirmedAt).not.toBeNull();
  });

  it('a voided prixod is never suggested', async () => {
    const dealId = await newDeal();
    const sent = await receiptOn(dealId, longAgo());
    const requestId = await openJob(dealId, sent);
    await db
      .update(receipts)
      .set({ status: 'voided', voidedAt: new Date(), voidedBy: sealerId, voidReason: 'fixture' })
      .where(eq(receipts.id, sent));
    await seal(requestId);
    expect((await read(sent))!.calcRequestId).toBeNull();
  });
});

describe('one migration behind (§J1)', () => {
  it('the seal with the ticket «off» stamps nothing and still seals', async () => {
    const dealId = await newDeal();
    const sent = await receiptOn(dealId, longAgo());
    const requestId = await openJob(dealId, sent);
    behind.on = true;
    try {
      await seal(requestId);
    } finally {
      behind.on = false;
    }
    const [row] = await db
      .select({ v: calcRequests.currentVersionNo, done: calcRequests.completedVia })
      .from(calcRequests)
      .where(eq(calcRequests.id, requestId));
    expect(row).toEqual({ v: 1, done: 'sealed' });
    expect((await read(sent))!.calcRequestId).toBeNull();
    // …and the deal took its price, as every seal does.
    const deal = await db.query.deals.findFirst({ where: and(eq(deals.id, dealId)) });
    expect(deal!.quotedAmount).not.toBeNull();
  });
});
