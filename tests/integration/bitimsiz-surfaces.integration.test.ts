import 'dotenv/config';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  // Nothing is really queued: the drain is run by hand below.
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => null),
}));

import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  boxMovements,
  boxes,
  calcRequests,
  cargoCalcAlerts,
  clients,
  deals,
  dealStages,
  events,
  leads,
  leadStages,
  notifications,
  receiptLots,
  receipts,
  tasks,
  telegramLinks,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { __resetTelegramPause, sendPendingTelegram } from '@/modules/platform/notifications/service';
import { __setTelegramTransport } from '@/modules/platform/telegram/send';
import { buttonsFor } from '@/modules/platform/telegram/staff-bot';
import { htmlToPlain } from '@/modules/platform/telegram/format';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { calcStateOptions } from '@/modules/wms/receipts/calc-state';
import { bitimsizCargo, bitimsizCounts, type BitimsizQuery } from '@/modules/wms/receipts/bitimsiz';
import { noCalcDigestLine, sweepCargoNoCalc } from '@/modules/wms/receipts/bitimsiz-alerts';
import { receiptCalcPayload, receiptDealInTx } from '@/modules/wms/receipts/deal-state';
import { assignReceiptClient } from '@/modules/wms/receipts/edit';
import { confirmReceipt } from '@/modules/wms/receipts/service';

/**
 * «Bitimsiz / hisobsiz yuk» — the surfaces against real rows (0153,
 * docs/TAX-REFUND-BITIMSIZ.md §J8): whose prixods the list reads (the olib-ketilmagan
 * book), «Sotuvchisiz», the goods and the doors' facts; the morning sweep (one claim per
 * seller per day, ⏳ never nagged, nobody who cannot sign in); the svodka's line; the two
 * «Prixod keldi» doors writing the state; and the drain sending «🧮 Hisoblatish» and,
 * when Telegram refuses a button, keeping the callbacks and every link.
 *
 * The file mints its own sellers, clients, deals and prixods; every read and sweep is
 * bounded by the `clientIds` seam (#713 — CI shares one database). People are
 * DEACTIVATED at the end, never deleted (audit_log).
 */

const STAMP = String(Date.now()).slice(-6);
let seq = 0;
const next = () => `${STAMP}${String(++seq).padStart(2, '0')}`;

/** 09:05 on 2026-11-20 in Tashkent. */
const ASOF = new Date('2026-11-20T04:05:00Z');
const DAY = 86_400_000;

let actorId = '';
let warehouseId = '';
let otherWarehouseId = '';
let openStage = '';
let openLeadStage = '';
const made = {
  users: [] as string[],
  clients: [] as string[],
  deals: [] as string[],
  receipts: [] as string[],
  requests: [] as string[],
  leads: [] as string[],
  tasks: [] as string[],
  notifications: [] as string[],
};

async function mintUser(name: string, opts: { canLogIn?: boolean; chat?: number } = {}): Promise<string> {
  const [u] = await db
    .insert(users)
    .values({
      phone: `+99896${next()}`,
      fullName: `${name} ${STAMP}`,
      passwordHash: 'x',
      locale: 'uz',
      active: opts.canLogIn !== false,
    })
    .returning({ id: users.id });
  made.users.push(u!.id);
  if (opts.chat) {
    await db
      .insert(telegramLinks)
      .values({ userId: u!.id, telegramChatId: BigInt(opts.chat), status: 'linked', linkedAt: new Date() });
  }
  return u!.id;
}

async function mintClient(sellerId: string | null): Promise<string> {
  const tag = next();
  const [row] = await db
    .insert(clients)
    .values({ clientCode: `BS${tag}`, name: `Bitimsiz ${tag}`, salesManagerId: sellerId, phones: [] })
    .returning({ id: clients.id });
  made.clients.push(row!.id);
  return row!.id;
}

async function mintDeal(clientId: string, quoted: number | null = null, ownerId: string | null = null): Promise<{ id: string; code: string }> {
  const code = `BSD-${next()}`;
  const [row] = await db
    .insert(deals)
    .values({
      code,
      clientId,
      stageId: openStage,
      createdBy: actorId,
      ownerId,
      quotedAmount: quoted === null ? null : quoted.toFixed(2),
      quotedCurrency: quoted === null ? null : 'USD',
    })
    .returning({ id: deals.id });
  made.deals.push(row!.id);
  return { id: row!.id, code };
}

async function mintRequest(entityType: 'deal' | 'lead', entityId: string): Promise<string> {
  const [row] = await db
    .insert(calcRequests)
    .values({ entityType, entityId, requestedBy: actorId, itemCount: 0, dueAt: new Date(), section: 'rastamojka' })
    .returning({ id: calcRequests.id });
  made.requests.push(row!.id);
  return row!.id;
}

/** A prixod written straight into the tables — lots in order, one live carton each. */
async function mintReceipt(
  clientId: string | null,
  dealId: string | null,
  opts: { lots?: string[]; boxStatus?: string; receivedAt?: Date; voided?: boolean; wh?: string } = {},
): Promise<string> {
  const [r] = await db
    .insert(receipts)
    .values({
      number: `BS-R-${next()}`,
      warehouseId: opts.wh ?? warehouseId,
      clientId,
      dealId,
      status: opts.voided ? 'voided' : 'confirmed',
      confirmedAt: new Date(),
      receivedAt: opts.receivedAt ?? new Date(ASOF.getTime() - 3 * DAY),
      createdBy: actorId,
      unclaimedMarking: clientId ? null : `BSM${next()}`,
      ...(opts.voided ? { voidedAt: new Date(), voidReason: 'test' } : {}),
    })
    .returning({ id: receipts.id });
  made.receipts.push(r!.id);
  const names = opts.lots ?? ['Klaviatura'];
  for (const [i, name] of names.entries()) {
    const [lot] = await db
      .insert(receiptLots)
      .values({
        receiptId: r!.id,
        seq: i + 1,
        productNameZh: '货',
        productNameRu: name,
        boxCount: 1,
        totalWeightKg: '10',
        totalVolumeM3: '0.1',
      })
      .returning({ id: receiptLots.id });
    await db.insert(boxes).values({
      lotId: lot!.id,
      shortCode: `BS${next()}`,
      seqInLot: 1,
      status: opts.boxStatus ?? 'in_stock',
      currentWarehouseId: opts.wh ?? warehouseId,
    });
  }
  return r!.id;
}

async function listOf(over: Partial<BitimsizQuery> & { clientIds: string[] }) {
  return bitimsizCargo(db, {
    asOf: ASOF,
    ownerId: undefined,
    warehouseIds: undefined,
    opts: await calcStateOptions(),
    ...over,
  });
}

const noCalcRowsOf = (userId: string) =>
  db
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'CargoNoCalc')));

// The book: sellerA's two clients (one rich in states), sellerB's (only ⏳), a seller who
// can no longer sign in, and a client with no seller at all.
let sellerA = '';
let sellerB = '';
let sellerGone = '';
let cA = '';
let cA2 = '';
let cB = '';
let cGone = '';
let cNone = '';
const rx = {} as Record<'noDeal' | 'twoLots' | 'noCalc' | 'inCalc' | 'ok' | 'voided' | 'issued' | 'b' | 'gone' | 'none' | 'elsewhere', string>;
let worthDeal = '';
let elsewhereDeal = { id: '', code: '' };

beforeAll(async () => {
  const [admin] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`${users.active} AND ${users.id} IN (SELECT ur.user_id FROM user_roles ur JOIN roles ro ON ro.id = ur.role_id WHERE ro.code = 'super_admin')`)
    .limit(1);
  actorId = admin!.id;
  const whs = await db.select({ id: warehouses.id }).from(warehouses).limit(2);
  warehouseId = whs[0]!.id;
  otherWarehouseId = whs[1]!.id;
  openStage = (await db.query.dealStages.findFirst({ where: eq(dealStages.kind, 'open') }))!.id;
  openLeadStage = (await db.query.leadStages.findFirst({ where: eq(leadStages.kind, 'open') }))!.id;

  sellerA = await mintUser('Bitimsiz A');
  sellerB = await mintUser('Bitimsiz B');
  sellerGone = await mintUser('Bitimsiz ketgan', { canLogIn: false });
  cA = await mintClient(sellerA);
  cA2 = await mintClient(sellerA);
  cB = await mintClient(sellerB);
  cGone = await mintClient(sellerGone);
  cNone = await mintClient(null);

  // cA: an open deal worth attaching to (a price on it) → its deal-less prixods are «attachable».
  worthDeal = (await mintDeal(cA, 900)).id;
  rx.noDeal = await mintReceipt(cA, null, { receivedAt: new Date(ASOF.getTime() - 5 * DAY) });
  rx.twoLots = await mintReceipt(cA, null, { lots: ['Sichqoncha', 'Kabel'] });
  const typed = await mintDeal(cA, 500, sellerA);
  rx.noCalc = await mintReceipt(cA, typed.id);
  const waiting = await mintDeal(cA, null, sellerA);
  await mintRequest('deal', waiting.id);
  rx.inCalc = await mintReceipt(cA, waiting.id);
  // ok: an answered request on the own deal.
  const answered = await mintDeal(cA, 100, sellerA);
  const reqOk = await mintRequest('deal', answered.id);
  await db
    .update(calcRequests)
    .set({ completedAt: new Date(), completedBy: actorId, completedVia: 'task', answerAmount: '450.00', answerCurrency: 'USD' })
    .where(eq(calcRequests.id, reqOk));
  rx.ok = await mintReceipt(cA, answered.id);
  rx.voided = await mintReceipt(cA, null, { voided: true });
  rx.issued = await mintReceipt(cA, null, { boxStatus: 'issued' });

  // cA2: deal-less, with the client's calculation running on another open deal.
  elsewhereDeal = await mintDeal(cA2, null, sellerA);
  await mintRequest('deal', elsewhereDeal.id);
  rx.elsewhere = await mintReceipt(cA2, null);

  // cB: only ⏳.
  const bDeal = await mintDeal(cB, null, sellerB);
  await mintRequest('deal', bDeal.id);
  rx.b = await mintReceipt(cB, bDeal.id);

  rx.gone = await mintReceipt(cGone, null);
  rx.none = await mintReceipt(cNone, null, { wh: otherWarehouseId });
});

afterAll(async () => {
  if (made.notifications.length) await db.delete(notifications).where(inArray(notifications.id, made.notifications));
  if (made.tasks.length) await db.delete(tasks).where(inArray(tasks.id, made.tasks));
  for (const id of made.receipts) {
    const lots = await db.select({ id: receiptLots.id }).from(receiptLots).where(eq(receiptLots.receiptId, id));
    if (lots.length) {
      const lotIds = lots.map((l) => l.id);
      const rows = await db.select({ id: boxes.id }).from(boxes).where(inArray(boxes.lotId, lotIds));
      if (rows.length) await db.delete(boxMovements).where(inArray(boxMovements.boxId, rows.map((b) => b.id)));
      await db.delete(boxes).where(inArray(boxes.lotId, lotIds));
      await db.delete(attachments).where(inArray(attachments.entityId, lotIds));
      await db.delete(receiptLots).where(eq(receiptLots.receiptId, id));
    }
    await db.execute(sql`DELETE FROM client_notices WHERE ref_id = ${id}::uuid`);
    await db.delete(notifications).where(sql`${notifications.payload}->>'receiptId' = ${id}`);
    await db.delete(events).where(eq(events.entityId, id));
    await db.delete(receipts).where(eq(receipts.id, id));
  }
  if (made.requests.length) await db.delete(calcRequests).where(inArray(calcRequests.id, made.requests));
  if (made.leads.length) await db.delete(leads).where(inArray(leads.id, made.leads));
  for (const id of made.deals) {
    await db.delete(events).where(eq(events.entityId, id));
    await db.delete(deals).where(eq(deals.id, id));
  }
  if (made.clients.length) await db.delete(clients).where(inArray(clients.id, made.clients));
  if (made.users.length) {
    await db.delete(cargoCalcAlerts).where(inArray(cargoCalcAlerts.userId, made.users));
    await db.delete(notifications).where(inArray(notifications.userId, made.users));
    await db.update(telegramLinks).set({ status: 'revoked' }).where(inArray(telegramLinks.userId, made.users));
    await db.update(users).set({ active: false }).where(inArray(users.id, made.users));
  }
  __setTelegramTransport(null);
  await pgClient.end();
});

describe('the list — whose, which, and in what words', () => {
  const all = () => [cA, cA2, cB, cGone, cNone];

  it('a seller’s own book: his clients’ ❌ / ⚠️ / ⏳, never ok, never a voided or handed-over prixod, never a colleague’s', async () => {
    const rows = await listOf({ ownerId: sellerA, clientIds: all() });
    const ids = rows.map((row) => row.receiptId);
    expect(new Set(ids)).toEqual(new Set([rx.noDeal, rx.twoLots, rx.noCalc, rx.inCalc, rx.elsewhere]));
    // ❌ first, then ⚠️, then ⏳; the oldest arrival first among the ❌.
    expect(rows.map((row) => row.state)).toEqual(['no_deal', 'no_deal', 'no_deal', 'no_calc', 'in_calc']);
    expect(rows[0]!.receiptId).toBe(rx.noDeal);
    expect(rows[0]!.days).toBe(5);
    expect(bitimsizCounts(rows)).toEqual({ noDeal: 3, noCalc: 1, inCalc: 1, sellerless: 0 });
  });

  it('the office’s seller filter and «Sotuvchisiz» (no seller, or one who cannot sign in)', async () => {
    const b = await listOf({ sellerId: sellerB, clientIds: all() });
    expect(b.map((row) => row.receiptId)).toEqual([rx.b]);
    const none = await listOf({ sellerId: 'none', clientIds: all() });
    expect(new Set(none.map((row) => row.receiptId))).toEqual(new Set([rx.gone, rx.none]));
    expect(none.every((row) => !row.sellerLive)).toBe(true);
    expect(bitimsizCounts(await listOf({ clientIds: all() })).sellerless).toBe(2);
  });

  it('inside warehouseScope: none reads nothing; a warehouse reads what stands or was received there', async () => {
    expect(await listOf({ warehouseIds: [], clientIds: all() })).toEqual([]);
    const other = await listOf({ warehouseIds: [otherWarehouseId], clientIds: all() });
    expect(other.map((row) => row.receiptId)).toEqual([rx.none]);
  });

  it('the goods are «first +N» over the lots, the doors’ facts come with the row', async () => {
    const rows = await listOf({ ownerId: sellerA, clientIds: all() });
    const two = rows.find((row) => row.receiptId === rx.twoLots)!;
    expect(two.goods).toBe('Sichqoncha');
    expect(two.moreKinds).toBe(1);
    // An open deal with a price on it makes a deal-less prixod «attachable»…
    expect(two.attachable).toBe(true);
    // …and the client with only a deal that holds a calculation is told to attach THERE.
    const ew = rows.find((row) => row.receiptId === rx.elsewhere)!;
    expect(ew.attachable).toBe(false);
    expect(ew.elsewhere).toMatchObject({ kind: 'deal', id: elsewhereDeal.id, label: elsewhereDeal.code, state: 'open' });
    const typed = rows.find((row) => row.receiptId === rx.noCalc)!;
    expect(typed.typed).toBe(true);
    expect(typed.refile).toMatchObject({ clientManagerId: sellerA, standingDealOwnerId: sellerA });
    expect(typed.refile.standingDealId).toBe(typed.dealId);
    expect(worthDeal).not.toBe(typed.dealId);
  });

  it('the card’s seam: one prixod, and nothing for one the sentence is not about (ok, voided, handed over)', async () => {
    const one = await listOf({ clientIds: [cA], receiptIds: [rx.noCalc] });
    expect(one.map((row) => row.receiptId)).toEqual([rx.noCalc]);
    for (const id of [rx.ok, rx.voided, rx.issued]) expect(await listOf({ clientIds: [cA], receiptIds: [id] })).toEqual([]);
    expect(await listOf({ clientIds: [cA], receiptIds: [] })).toEqual([]);
  });

  it('a lead elsewhere carries its owner, for the lead’s own door', async () => {
    const c = await mintClient(sellerA);
    const r = await mintReceipt(c, null);
    const [lead] = await db
      .insert(leads)
      .values({ name: `Bitimsiz lid ${STAMP}`, stageId: openLeadStage, createdBy: actorId, ownerId: sellerB, clientId: c })
      .returning({ id: leads.id });
    made.leads.push(lead!.id);
    await mintRequest('lead', lead!.id);
    const [row] = await listOf({ clientIds: [c] });
    expect(row!.receiptId).toBe(r);
    expect(row!.elsewhere).toMatchObject({ kind: 'lead', id: lead!.id, leadOwnerId: sellerB, state: 'open' });
  });
});

describe('the morning sweep (his 12a) and the svodka line', () => {
  it('one message to a seller with ❌/⚠️, none for ⏳ alone, none for nobody — and once a day', async () => {
    const ids = [cA, cA2, cB, cGone, cNone];
    const first = await sweepCargoNoCalc({ asOf: ASOF, clientIds: ids });
    expect(first.behind).toBe(false);
    expect(first.sellers).toBe(1);
    const rows = await noCalcRowsOf(sellerA);
    expect(rows).toHaveLength(1);
    const text = String((rows[0]!.payload as { text: string }).text);
    expect(text.split('\n')[0]).toBe('📦 Bitimsiz / hisobsiz yuk: ❌ 3 · ⚠️ 1');
    expect(text.split('\n').at(-1)).toMatch(new RegExp(`^🔗 .*/my-clients/bitimsiz\\?sotuvchi=${sellerA}$`));
    expect(await noCalcRowsOf(sellerB)).toHaveLength(0);
    expect(await noCalcRowsOf(sellerGone)).toHaveLength(0);
    const [claim] = await db.select().from(cargoCalcAlerts).where(eq(cargoCalcAlerts.userId, sellerA));
    expect(claim).toMatchObject({ day: tashkentDay(ASOF), count: 4 });
    expect(claim!.sentAt.toISOString()).toBe(ASOF.toISOString());

    // A retried run the same morning sends nothing; the next morning asks again.
    await sweepCargoNoCalc({ asOf: new Date(ASOF.getTime() + 3600_000), clientIds: ids });
    expect(await noCalcRowsOf(sellerA)).toHaveLength(1);
    await sweepCargoNoCalc({ asOf: new Date(ASOF.getTime() + DAY), clientIds: ids });
    expect(await noCalcRowsOf(sellerA)).toHaveLength(2);
  });

  it('the svodka’s one line, over the same list; nothing to say, no line', async () => {
    expect(await noCalcDigestLine({ asOf: ASOF, clientIds: [cA, cA2, cB, cGone, cNone] })).toBe(
      '📦 Bitimsiz / hisobsiz yuk: ❌ 5 · ⚠️ 1 (sotuvchisiz 2)',
    );
    expect(await noCalcDigestLine({ asOf: ASOF, clientIds: [cB] })).toBeNull();
    expect(await noCalcDigestLine({ asOf: ASOF, clientIds: [] })).toBeNull();
  });
});

describe('«Prixod keldi» — both doors write the state', () => {
  it('the state is read on the transaction’s handle; not asked = not written (#688)', async () => {
    const c = await mintClient(sellerA);
    const r = await mintReceipt(c, null);
    const opts = await calcStateOptions();
    const asked = await db.transaction((tx) =>
      receiptDealInTx(tx, { clientId: c, dealId: null, calc: { receiptId: r, leadAbout: opts.leadAbout } }),
    );
    expect(asked.calc).toEqual({ state: 'no_deal', elsewhere: null });
    expect(receiptCalcPayload(asked)).toEqual({ calcState: 'no_deal' });
    const notAsked = await db.transaction((tx) => receiptDealInTx(tx, { clientId: c, dealId: null, calc: null }));
    expect(notAsked.calc).toBeNull();
    expect(receiptCalcPayload(notAsked)).toEqual({});
  });

  it('the confirm: a deal with a typed price is ⚠️, and on https the row carries «🧮 Hisoblatish»', async () => {
    const c = await mintClient(sellerA);
    const typed = await mintDeal(c, 300, sellerA);
    const receiptId = crypto.randomUUID();
    const lotId = crypto.randomUUID();
    await db.insert(attachments).values({
      entityType: 'receipt_lot',
      entityId: lotId,
      kind: 'photo',
      storageKey: `bitimsiztest/${lotId}`,
      fileName: 'x.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1,
      uploadedBy: actorId,
    });
    await confirmReceipt(
      {
        receiptId,
        warehouseId,
        clientId: c,
        sourceNote: '',
        unclaimedMarking: '',
        dealId: typed.id,
        lots: [{ id: lotId, productNameZh: '货', productNameRu: 'Tovar', boxCount: 2, dimsMode: 'mixed', totalWeightKg: 20, totalVolumeM3: 0.2, note: '' }],
        extraCosts: [],
      } as Parameters<typeof confirmReceipt>[0],
      { actorId },
    );
    made.receipts.push(receiptId);
    const [event] = await db
      .select({ payload: events.payload })
      .from(events)
      .where(and(eq(events.entityId, receiptId), eq(events.type, 'ReceiptConfirmed')));
    const payload = event!.payload as Record<string, unknown>;
    expect(payload).toMatchObject({ dealState: 'priced', dealCode: typed.code, calcState: 'no_calc' });
    const saved = process.env.APP_URL;
    process.env.APP_URL = 'https://gsrwms.uz';
    try {
      expect(buttonsFor('ReceiptConfirmed', payload)).toEqual([
        [{ text: '📝 Savollarga javob', callback_data: `pq:o:${receiptId}` }], [{ text: '📎 Fayl qo‘shish', callback_data: `pf:${receiptId}` }],
        [{ text: '🧮 Hisoblatish', url: `https://gsrwms.uz/receipts/${receiptId}/hisob` }],
      ]);
    } finally {
      if (saved === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = saved;
    }
  });

  it('the claim door: a calculation on another of the client’s deals is named, and no 🧮', async () => {
    const c = await mintClient(sellerA);
    const other = await mintDeal(c, null, sellerA);
    await mintRequest('deal', other.id);
    const r = await mintReceipt(null, null);
    await assignReceiptClient(r, c, { actorId });
    const [event] = await db
      .select({ payload: events.payload })
      .from(events)
      .where(and(eq(events.entityId, r), eq(events.type, 'ReceiptConfirmed')));
    const payload = event!.payload as Record<string, unknown>;
    expect(payload).toMatchObject({
      via: 'assign',
      calcState: 'no_deal',
      calcDealCode: other.code,
      calcElsewhere: 'deal',
      calcElsewhereDone: false,
    });
    const saved = process.env.APP_URL;
    process.env.APP_URL = 'https://gsrwms.uz';
    try {
      expect(buttonsFor('ReceiptConfirmed', payload)).toEqual([[{ text: '📝 Savollarga javob', callback_data: `pq:o:${r}` }], [{ text: '📎 Fayl qo‘shish', callback_data: `pf:${r}` }]]);
    } finally {
      if (saved === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = saved;
    }
  });
});

describe('the drain: «🧮» goes out, and a refused keyboard keeps its callbacks and every link', () => {
  const APP = 'https://test.gsrwms.uz';
  const CHAT = 710_000_000 + Number(STAMP);
  let staff = '';
  let calls: { method: string; body: Record<string, unknown> }[] = [];
  let answers: { status: number; json: unknown }[] = [];
  const parked = new Set<string>();
  const sends = () => calls.filter((c) => c.method === 'sendMessage');

  async function queue(type: string, payload: Record<string, unknown>): Promise<string> {
    const [row] = await db
      .insert(notifications)
      .values({ userId: staff, channel: 'telegram', type, payload, status: 'pending' })
      .returning({ id: notifications.id });
    made.notifications.push(row!.id);
    return row!.id;
  }

  /** Only this file's rows are claimable while the drain runs (#713, #730). */
  async function drain(): Promise<void> {
    const others = await db
      .update(notifications)
      .set({ status: 'sending', claimedAt: new Date() })
      .where(
        and(
          eq(notifications.channel, 'telegram'),
          eq(notifications.status, 'pending'),
          made.notifications.length ? notInArray(notifications.id, made.notifications) : undefined,
        ),
      )
      .returning({ id: notifications.id });
    for (const row of others) parked.add(row.id);
    try {
      await sendPendingTelegram().catch(() => {});
    } finally {
      if (parked.size) {
        await db
          .update(notifications)
          .set({ status: 'pending', claimedAt: null })
          .where(and(inArray(notifications.id, [...parked]), eq(notifications.status, 'sending')));
        parked.clear();
      }
    }
  }

  const saved = { token: process.env.TELEGRAM_BOT_TOKEN, app: process.env.APP_URL };
  beforeAll(async () => {
    staff = await mintUser('Bitimsiz drain', { chat: CHAT });
  });
  beforeEach(() => {
    calls = [];
    answers = [];
    __resetTelegramPause();
    process.env.TELEGRAM_BOT_TOKEN = 'TEST:TOKEN';
    process.env.APP_URL = APP;
    __setTelegramTransport(async (url, init) => {
      calls.push({ method: url.slice(url.lastIndexOf('/') + 1), body: JSON.parse(String(init.body)) as Record<string, unknown> });
      const next = answers.shift() ?? { status: 200, json: { ok: true, result: { message_id: 1 } } };
      return new Response(JSON.stringify(next.json), { status: next.status });
    });
  });
  afterAll(() => {
    if (saved.token === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = saved.token;
    if (saved.app === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = saved.app;
  });

  const RID = '0f8b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d';
  const arrival = {
    receiptId: RID,
    number: 'YW-000777',
    warehouseCode: 'YW',
    clientCode: 'GS777',
    clientName: 'Ali',
    lots: [{ letter: 'A', productNameZh: '货', productNameRu: 'Tovar', boxCount: 1, totalWeightKg: 1, totalVolumeM3: 0.01 }],
    dealState: 'priced',
    dealCode: 'B-1',
    calcState: 'no_calc',
  };

  it('«Prixod keldi» ⚠️: 📎, then «🧮 Hisoblatish» on its own row, then the card link', async () => {
    const id = await queue('ReceiptConfirmed', arrival);
    await drain();
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.body.reply_markup).toEqual({
      inline_keyboard: [
        [{ text: '📝 Savollarga javob', callback_data: `pq:o:${RID}` }], [{ text: '📎 Fayl qo‘shish', callback_data: `pf:${RID}` }],
        [{ text: '🧮 Hisoblatish', url: `${APP}/receipts/${RID}/hisob` }],
        [{ text: '↗️ Ochish', url: `${APP}/receipts/${RID}` }],
      ],
    });
    expect(htmlToPlain(String(sends()[0]!.body.text))).toContain('⚠️ B-1 bitimida narx qo‘lda yozilgan — 🧮 hisoblatishga yuboring');
    const [row] = await db.select({ status: notifications.status }).from(notifications).where(eq(notifications.id, id));
    expect(row!.status).toBe('sent');
  });

  it('a refused button: 📎 survives, and BOTH links are in the text', async () => {
    answers.push({ status: 400, json: { ok: false, description: 'Bad Request: BUTTON_URL_INVALID' } });
    await queue('ReceiptConfirmed', arrival);
    await drain();
    const [, second] = sends();
    expect(second!.body.reply_markup).toEqual({ inline_keyboard: [[{ text: '📝 Savollarga javob', callback_data: `pq:o:${RID}` }], [{ text: '📎 Fayl qo‘shish', callback_data: `pf:${RID}` }]] });
    const text = htmlToPlain(String(second!.body.text));
    expect(text).toContain(`🧮 Hisoblatish: ${APP}/receipts/${RID}/hisob`);
    expect(text).toContain(`${APP}/receipts/${RID}`);
  });

  it('the day list, which has URL rows and no lifted link: a refused button keeps every ✅ and the calc link', async () => {
    // Both tasks real, open and the reader's: the drain keeps only those on the list (`taskCopyLive`).
    const [calcTask, task] = await db
      .insert(tasks)
      .values([
        { title: `Bitimsiz hisob ${STAMP}`, assigneeId: staff, createdBy: staff },
        { title: `Bitimsiz vazifa ${STAMP}`, assigneeId: staff, createdBy: staff },
      ])
      .returning({ id: tasks.id });
    made.tasks.push(calcTask!.id, task!.id);
    const calc = '11111111-2222-4333-8444-555555555555';
    answers.push({ status: 400, json: { ok: false, description: 'Bad Request: BUTTON_URL_INVALID' } });
    await queue('TasksDue', {
      text: '📋 Bugun: 2 ta vazifa',
      tasks: [
        { id: calcTask!.id, title: 'Hisob', calc },
        { id: task!.id, title: 'Qo‘ng‘iroq' },
      ],
    });
    await drain();
    const [first, second] = sends();
    expect(first!.body.reply_markup).toBeDefined();
    expect(second!.body.reply_markup).toEqual({
      inline_keyboard: [[{ text: '✅ Qo‘ng‘iroq', callback_data: `tb:${task!.id}` }]],
    });
    expect(htmlToPlain(String(second!.body.text))).toContain(`🧮 Hisob: ${APP}/hisoblash/${calc}`);
  });
});
