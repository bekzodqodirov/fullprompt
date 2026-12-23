import 'dotenv/config';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The screen's buttons are server actions, and WHO may press them is half of
// this file's subject: the session is stood in for (and Next's cache, and the
// queue), the person behind it is a real row with a real role.
const session = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock('@/modules/platform/auth/session', async (original) => ({
  ...(await original<typeof import('@/modules/platform/auth/session')>()),
  getSessionUser: async () => session.user,
  requestMeta: async () => ({ ip: null, userAgent: 'issue-truck-in.integration' }),
}));
vi.mock('next/cache', async (original) => ({
  ...(await original<typeof import('next/cache')>()),
  revalidatePath: () => {},
}));
vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: async () => {},
}));

import {
  acceptTruckCrateAction,
  acceptTruckLotAction,
  finishTruckCountAction,
  issueCargoAction,
  returnIssuedAction,
} from '@/app/(protected)/issue/actions';
import { GET as plannedRoute } from '@/app/api/batches/[id]/planned/route';
import { GET as listRoute } from '@/app/api/issue/list/route';
import { GET as partiesRoute } from '@/app/api/issue/parties/route';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  automationRules,
  batches,
  boxes,
  clientNotices,
  clients,
  clientTelegramLinks,
  events,
  notifications,
  roles,
  scanEvents,
  userRoles,
  users,
  userWarehouses,
  warehouses,
} from '@/modules/platform/db/schema';
import { runAutomationRules } from '@/modules/platform/automation/service';
import { getStorage } from '@/modules/platform/files/storage';
import { renderTelegramText } from '@/modules/platform/notifications/service';
import { htmlToPlain } from '@/modules/platform/telegram/format';
import { __setTelegramTransport } from '@/modules/platform/telegram/send';
import { createCrate } from '@/modules/wms/crates/service';
import { handoverActRows } from '@/modules/wms/documents/handover-act';
import { countedOutSql, lotsCountedOutSql } from '@/modules/wms/issue/counted-out';
import { incomingTrucks } from '@/modules/wms/issue/incoming';
import { homeIncomingTrucks, truckDoorHref } from '@/modules/wms/home/incoming-trucks';
import { handedOver } from '@/modules/wms/issue/returns';
import { arrivedSummary, claimNoticesForSending, NOTICE_ARRIVED, settleArrivalNotice } from '@/modules/wms/notices/arrival';
import { emitArrivalStaffEvent } from '@/modules/wms/notices/arrival-staff';
import { sendDueArrivalNotices } from '@/modules/wms/notices/arrival-jobs';
import { recordVerdict, submitPlan } from '@/modules/wms/planning/service';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { countAcceptLot, CountError } from '@/modules/wms/scanning/count-accept';
import { countAcceptDoorFor, countDoorFor, mayCountAccept, type CountDoor } from '@/modules/wms/scanning/count-door';
import { countLoadLot, CountError as CountLoadError } from '@/modules/wms/scanning/count-load';
import { departBatch, finishLoading, ingestLoadScans, removeLoadedCode } from '@/modules/wms/scanning/service';
import { finishUnload, ingestUnloadScans } from '@/modules/wms/scanning/unload';

/**
 * «Skladchi o'z skladiga kelgan mashinani o'zi sanab qabul qilsin» (his 6a,
 * 2026-12-22; docs/YUK-BERISH.md §5) — the road walked through the real doors:
 * a prixod in China, a plan, a departure, the keeper's count at the gate and
 * the counter ten minutes later.
 *
 * Two things are at stake and neither shows on the keeper's own screen: what
 * his door does NOT open (another warehouse, a hub, cartons beyond the truck,
 * loading), and what everybody else is told once a truck is counted in and
 * handed out before the arrival was ever announced.
 */

const S = String(Date.now()).slice(-6);
let seq = 0;
const next = () => `${S}${String(++seq).padStart(2, '0')}`;
const W = { cn: '', here: '', other: '', depot: '' };
let officeId = '';
let keeper: Person;
let neighbour: Person;
let seller: Person;
const made = { clients: [] as string[], trucks: [] as string[], users: [] as string[], keys: [] as string[] };
const ctx = (id = officeId) => ({ actorId: id });

interface Person {
  id: string;
  name: string;
  phone: string;
}
const signIn = (who: Person | null) => {
  session.user = who
    ? { id: who.id, phone: who.phone, username: null, fullName: who.name, locale: 'uz', active: true, sessionId: '00000000-0000-4000-8000-0000000f1e02' }
    : null;
};

async function mkPerson(role: string, name: string, warehouseIds: string[]): Promise<Person> {
  const phone = `+9989${next()}`;
  const [row] = await db
    .insert(users)
    .values({ phone, fullName: `${name} ${S}`, passwordHash: 'x', locale: 'uz', active: true })
    .returning({ id: users.id, name: users.fullName });
  made.users.push(row!.id);
  const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, role));
  await db.insert(userRoles).values({ userId: row!.id, roleId: r!.id });
  for (const warehouseId of warehouseIds) await db.insert(userWarehouses).values({ userId: row!.id, warehouseId });
  return { id: row!.id, name: row!.name, phone };
}

async function mkClient(over: { chat?: number } = {}) {
  const code = `IK${next()}`;
  const [row] = await db
    .insert(clients)
    .values({ clientCode: code, name: `Mashina ${code}`, phones: [`+9989${next()}`] })
    .returning({ id: clients.id });
  made.clients.push(row!.id);
  if (over.chat) {
    await db.insert(clientTelegramLinks).values({ clientId: row!.id, telegramChatId: BigInt(over.chat), status: 'linked', linkedAt: new Date() });
  }
  return { id: row!.id, code };
}
type Client = Awaited<ReturnType<typeof mkClient>>;

async function mkLot(owner: Client | { marking: string }, n: number) {
  const receiptId = uuidv4();
  const lotId = uuidv4();
  const key = `issue-truck-in/${lotId}.jpg`;
  await getStorage().put(key, Buffer.from('bytes of a photograph'), 'image/jpeg');
  made.keys.push(key);
  await db.insert(attachments).values({
    entityType: 'receipt_lot',
    entityId: lotId,
    kind: 'photo',
    storageKey: key,
    fileName: 'x.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 21,
    uploadedBy: officeId,
  });
  await confirmReceipt(
    {
      receiptId,
      warehouseId: W.cn,
      clientId: 'id' in owner ? owner.id : null,
      dealId: null,
      unclaimedMarking: 'marking' in owner ? owner.marking : '',
      lots: [
        { id: lotId, productNameZh: '门口货', boxCount: n, dimsMode: 'uniform', boxLengthCm: 50, boxWidthCm: 40, boxHeightCm: 30, boxWeightKg: 10 },
      ],
      extraCosts: [],
    } as never,
    ctx(),
  );
  const rows = await db.select().from(boxes).where(eq(boxes.lotId, lotId)).orderBy(asc(boxes.seqInLot));
  return { receiptId, lotId, boxes: rows.map((b) => ({ id: b.id, code: b.shortCode })) };
}
type Lot = Awaited<ReturnType<typeof mkLot>>;

/** Planned, loaded carton by carton, finished and gone. */
async function onTheRoad(lines: { lot: Lot; take: number }[], dest = W.here, crates: { id: string; code: string }[] = []) {
  const sub = await submitPlan(
    {
      originWarehouseId: W.cn,
      destWarehouseId: dest,
      lines: lines.map((l) => ({ lotId: l.lot.lotId, boxCount: l.take })),
      crateIds: crates.map((c) => c.id),
    } as never,
    ctx(),
  );
  const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx());
  made.trucks.push(batch!.id);
  const planned = await db
    .select({ code: boxes.shortCode, crateId: boxes.crateId })
    .from(boxes)
    .where(and(eq(boxes.currentBatchId, batch!.id), eq(boxes.status, 'planned')));
  const codes = [...planned.filter((b) => !b.crateId).map((b) => b.code), ...crates.map((c) => c.code)];
  for (const code of codes) {
    const [ack] = await ingestLoadScans(
      [{ clientEventUuid: uuidv4(), batchId: batch!.id, code, method: 'qr' as const, addedOnSpot: false, scannedAt: new Date().toISOString() }],
      ctx(),
    );
    expect(ack!.result).toBe('ok');
  }
  await finishLoading(batch!.id, ctx());
  await departBatch(batch!.id, ctx());
  return batch!;
}

const accept = (truck: { id: string }, lot: Lot, target: number, seenArrived: number, over: Record<string, unknown> = {}) =>
  acceptTruckLotAction({
    batchId: truck.id,
    lotId: lot.lotId,
    target,
    seenArrived,
    pressId: uuidv4(),
    confirmArrival: true,
    seenDestWarehouseId: W.here,
    ...over,
  });

const handOut = (client: Client, lot: Lot, truckId: string, n: number, seen: number, over: Record<string, unknown> = {}) =>
  issueCargoAction({
    pressId: uuidv4(),
    warehouseId: W.here,
    party: [client.id],
    personName: 'Bobur Oluvchi',
    personPhone: '',
    groups: [{ clientId: client.id, lines: [{ lotId: lot.lotId, truckId, n, seen }] }],
    ...over,
  });

async function statusOf(lot: Lot): Promise<Record<string, number>> {
  const rows = (await db.execute(sql`SELECT status, count(*)::int AS n FROM boxes WHERE lot_id = ${lot.lotId}::uuid GROUP BY status`)) as unknown as {
    status: string;
    n: number;
  }[];
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.n)]));
}
async function truckStatus(id: string) {
  return (await db.select({ status: batches.status }).from(batches).where(eq(batches.id, id)))[0]!.status;
}
async function noticeOf(client: Client, truckId: string) {
  return (
    await db
      .select()
      .from(clientNotices)
      .where(and(eq(clientNotices.clientId, client.id), eq(clientNotices.refId, truckId), eq(clientNotices.kind, NOTICE_ARRIVED)))
  )[0]!;
}
async function eventsOf(type: string, truckId: string) {
  return db.select().from(events).where(and(eq(events.type, type as never), eq(events.entityId, truckId))).orderBy(asc(events.id));
}

// --- the customer's chat -----------------------------------------------------

/** The sweep's clock two days back: only the rows made due (2001) are due on it (client-push's rule). */
const BASE = new Date(Date.now() - 2 * 86_400_000);
const DAY = new Date(Date.UTC(BASE.getUTCFullYear(), BASE.getUTCMonth(), BASE.getUTCDate(), 6));
let calls: { chatId: number; text: string }[] = [];
let chatSeq = 0;
const newChat = () => 7_600_000_000 + Number(S) * 10 + chatSeq++;
const savedToken = process.env.TELEGRAM_BOT_TOKEN;

async function sweep(client: Client, truckId: string): Promise<string | null> {
  await db
    .update(clientNotices)
    .set({ sendAfter: new Date(Date.UTC(2001, 0, 1)) })
    .where(eq(clientNotices.id, (await noticeOf(client, truckId)).id));
  await sendDueArrivalNotices(DAY);
  return (await noticeOf(client, truckId)).lastError;
}

beforeAll(async () => {
  const wh = async (code: string, country: string, type: string, issues: boolean) =>
    (
      await db
        .insert(warehouses)
        .values({
          code: `${code}${S}`,
          batchPrefix: `${code}${S}`,
          name: `Darvoza ${code}`,
          country,
          type,
          timezone: country === 'CN' ? 'Asia/Shanghai' : 'Asia/Tashkent',
          issuesToClients: issues,
        })
        .returning({ id: warehouses.id })
    )[0]!.id;
  W.cn = await wh('IKC', 'CN', 'origin', false);
  W.here = await wh('IKU', 'UZ', 'distribution', true);
  W.other = await wh('IKV', 'UZ', 'distribution', true);
  /** An Uzbek warehouse that hands nothing to clients: a truck there is the office's to count. */
  W.depot = await wh('IKD', 'UZ', 'distribution', false);
  const office = await mkPerson('logist', 'Logist', []);
  officeId = office.id;
  keeper = await mkPerson('warehouse_operator', 'Sardor', [W.here, W.depot]);
  neighbour = await mkPerson('warehouse_operator', 'Jasur', [W.other]);
  seller = await mkPerson('sales_manager', 'Dilnoza', []);
  process.env.TELEGRAM_BOT_TOKEN = 'TEST:TOKEN';
  __setTelegramTransport(async (_url, init) => {
    const form = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, String(v)])) : null;
    const fields = (form ?? JSON.parse(String(init.body))) as Record<string, unknown>;
    calls.push({ chatId: Number(fields.chat_id), text: htmlToPlain(String(fields.caption ?? fields.text ?? '')) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1000 + calls.length, photo: [{ file_id: `F${calls.length}` }] } }), { status: 200 });
  });
});

beforeEach(() => {
  calls = [];
  signIn(keeper);
});

/** The cargo and its trucks stay — history is data; what a later sweep or drain would SEND does not. */
afterAll(async () => {
  signIn(null);
  __setTelegramTransport(null);
  if (savedToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = savedToken;
  if (made.clients.length) {
    await db.delete(clientNotices).where(inArray(clientNotices.clientId, made.clients));
    await db.delete(clientTelegramLinks).where(inArray(clientTelegramLinks.clientId, made.clients));
  }
  // Every event of this file was raised by one of its own people.
  if (made.users.length) {
    const mine = await db.select({ id: events.id }).from(events).where(inArray(events.actorId, made.users));
    if (mine.length) {
      await db.delete(notifications).where(inArray(notifications.eventId, mine.map((e) => e.id)));
      await db.delete(events).where(inArray(events.id, mine.map((e) => e.id)));
    }
  }
  if (made.trucks.length) {
    // A truck still «loading» out of a retired warehouse would stand on the board for ever.
    await db.update(batches).set({ status: 'cancelled' }).where(and(inArray(batches.id, made.trucks), eq(batches.status, 'forming')));
  }
  await db.execute(sql`DELETE FROM notifications WHERE payload->>'text' LIKE ${`%${S}%`} AND event_id IS NULL`);
  if (made.users.length) {
    await db.delete(userRoles).where(inArray(userRoles.userId, made.users));
    await db.delete(userWarehouses).where(inArray(userWarehouses.userId, made.users));
    await db.update(users).set({ active: false }).where(inArray(users.id, made.users));
  }
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, Object.values(W).filter(Boolean)));
  for (const key of made.keys) await getStorage().delete(key).catch(() => {});
  await pgClient.end();
});

describe('counted in at the gate, handed out at the counter', () => {
  it('the keeper’s own truck: six counted in, closed by the count, four gone the same minute', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 6);
    const truck = await onTheRoad([{ lot, take: 6 }]);
    // «Hozir hovlida turibdi» is asked: a truck the books still have on the road is declared arrived by this press.
    expect(await accept(truck, lot, 6, 0, { confirmArrival: false })).toMatchObject({ ok: false, error: 'confirm_arrival_required' });
    expect(await truckStatus(truck.id)).toBe('in_transit');
    expect(await accept(truck, lot, 6, 0)).toMatchObject({ ok: true, arrived: 6, landed: 6 });
    expect(await finishTruckCountAction({ batchId: truck.id, seenDestWarehouseId: W.here })).toEqual({
      ok: true,
      left: 0,
      closed: true,
    });
    expect(['unloaded', 'closed']).toContain(await truckStatus(truck.id));
    const out = await handOut(client, lot, truck.id, 4, 6);
    expect(out).toMatchObject({ ok: true, boxes: 4, replay: false });
    expect(await statusOf(lot)).toEqual({ issued: 4, ready_for_pickup: 2 });
    const [row] = (await db.execute(sql`SELECT created_by FROM handovers WHERE client_id = ${client.id}::uuid`)) as unknown as { created_by: string }[];
    expect(row!.created_by).toBe(keeper.id);
    // …and the keeper himself takes one back: it is his counter and his day.
    const handoverId = (out as { groups: { handoverId: string }[] }).groups[0]!.handoverId;
    const lines = [{ lotId: lot.lotId, truckId: truck.id, n: 1, seen: 4 }];
    expect(await returnIssuedAction({ handoverId, reason: 'ortiqcha', lines })).toEqual({ ok: true, boxes: 1 });
    signIn(neighbour);
    expect(await returnIssuedAction({ handoverId, reason: 'ortiqcha', lines: [{ ...lines[0]!, seen: 3 }] })).toEqual({ ok: false, error: 'forbidden' });
    expect(await statusOf(lot)).toEqual({ issued: 3, ready_for_pickup: 3 });
  });

  it('half a truck: the rest stays aboard, the truck stays open and nobody declares it lost', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 5);
    const truck = await onTheRoad([{ lot, take: 5 }]);
    await accept(truck, lot, 3, 0);
    expect(await finishTruckCountAction({ batchId: truck.id, seenDestWarehouseId: W.here })).toEqual({
      ok: true,
      left: 2,
      closed: false,
    });
    expect([await truckStatus(truck.id), await statusOf(lot)]).toEqual(['arrived', { in_transit: 2, ready_for_pickup: 3 }]);
    const flagged = (await db.execute(sql`
      SELECT count(*)::int AS n FROM boxes WHERE lot_id = ${lot.lotId}::uuid AND flags @> '["missing_in_transit"]'::jsonb`)) as unknown as { n: number }[];
    expect(Number(flagged[0]!.n)).toBe(0);
    // Three counted in, three handed out: the ledger of the truck still knows they came.
    await handOut(client, lot, truck.id, 3, 3);
    expect(await accept(truck, lot, 5, 3)).toMatchObject({ ok: true, arrived: 5, landed: 2 });
    expect(await statusOf(lot)).toEqual({ issued: 3, ready_for_pickup: 2 });
  });

  it('a crate is one place at both doors: counted in as the crate, handed out as the crate', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 5);
    const crateId = uuidv4();
    const crate = await createCrate(
      { crateId, warehouseId: W.cn, boxIds: lot.boxes.slice(0, 3).map((b) => b.id), kind: 'yashik', logistApproved: true },
      ctx(),
    );
    const truck = await onTheRoad([{ lot, take: 2 }], W.here, [{ id: crateId, code: crate.code }]);
    expect(await accept(truck, lot, 2, 0)).toMatchObject({ ok: true, landed: 2 });
    // The loose count of a five-carton lot is full at two: the crate is not «three more».
    expect(await accept(truck, lot, 5, 2)).toMatchObject({ ok: false, error: 'over_needs_origin_scope', detail: { max: 2 } });
    const crateIn = { batchId: truck.id, crateId, pressId: uuidv4(), confirmArrival: true, seenDestWarehouseId: W.here };
    expect(await acceptTruckCrateAction(crateIn)).toMatchObject({ ok: true, landed: 3 });
    expect(await acceptTruckCrateAction(crateIn)).toMatchObject({ ok: true, landed: 0 });
    const out = await issueCargoAction({
      pressId: uuidv4(),
      warehouseId: W.here,
      party: [client.id],
      personName: 'Bobur Oluvchi',
      groups: [{ clientId: client.id, lines: [{ lotId: lot.lotId, truckId: truck.id, crateId, n: 3, seen: 3 }] }],
    });
    expect(out).toMatchObject({ ok: true, boxes: 3 });
    const gone = await db.select().from(boxes).where(and(eq(boxes.lotId, lot.lotId), eq(boxes.status, 'issued')));
    expect(gone.map((b) => b.id).sort()).toEqual(lot.boxes.slice(0, 3).map((b) => b.id).sort());
  });
});

describe('what the keeper’s door does not open', () => {
  it('another warehouse’s truck, a warehouse that hands nothing out, a switch turned off, a forged address', async () => {
    const client = await mkClient();
    const theirs = await mkLot(client, 3);
    const toOther = await onTheRoad([{ lot: theirs, take: 3 }], W.other);
    const depotLot = await mkLot(client, 3);
    const toDepot = await onTheRoad([{ lot: depotLot, take: 3 }], W.depot);
    const own = await mkLot(client, 3);
    const toHere = await onTheRoad([{ lot: own, take: 3 }]);

    expect(await accept(toOther, theirs, 3, 0, { seenDestWarehouseId: W.other })).toEqual({ ok: false, error: 'forbidden' });
    // His own warehouse in the post, somebody else's truck: the service reads the truck's own row.
    expect(await accept(toOther, theirs, 3, 0, { seenDestWarehouseId: W.here })).toMatchObject({ ok: false, error: 'forbidden' });
    // Scoped there, but nothing is handed to clients there: the office counts it, as before (0112 Q3).
    expect(await accept(toDepot, depotLot, 3, 0, { seenDestWarehouseId: W.depot })).toEqual({ ok: false, error: 'forbidden' });
    signIn(neighbour);
    expect(await accept(toHere, own, 3, 0)).toEqual({ ok: false, error: 'forbidden' });
    expect(await finishTruckCountAction({ batchId: toHere.id, seenDestWarehouseId: W.here })).toEqual({ ok: false, error: 'forbidden' });
    signIn(seller);
    expect(await accept(toHere, own, 3, 0)).toEqual({ ok: false, error: 'forbidden' });
    signIn(null);
    expect(await accept(toHere, own, 3, 0)).toEqual({ ok: false, error: 'unauthenticated' });
    signIn(keeper);
    await db.update(warehouses).set({ issuesToClients: false }).where(eq(warehouses.id, W.here));
    try {
      expect(await accept(toHere, own, 3, 0)).toEqual({ ok: false, error: 'forbidden' });
    } finally {
      await db.update(warehouses).set({ issuesToClients: true }).where(eq(warehouses.id, W.here));
    }
    for (const lot of [theirs, depotLot, own]) expect(await statusOf(lot)).toEqual({ in_transit: 3 });
    for (const truck of [toOther, toDepot, toHere]) expect(await truckStatus(truck.id)).toBe('in_transit');
  });

  it('more than the truck carries is the logist’s to write — with a reason typed or not; less than arrived never un-lands', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 6);
    // Two stayed in China: the «spare» an office over-count would take.
    const truck = await onTheRoad([{ lot, take: 4 }]);
    for (const overReason of ['', 'ortiqcha tushdi']) {
      expect(await accept(truck, lot, 5, 0, { overReason })).toEqual({ ok: false, error: 'over_needs_origin_scope', detail: { max: 4 } });
    }
    expect(await statusOf(lot)).toEqual({ in_stock: 2, in_transit: 4 });
    expect(await accept(truck, lot, 4, 0)).toMatchObject({ ok: true, landed: 4 });
    expect(await accept(truck, lot, 3, 4)).toEqual({ ok: false, error: 'count_below_arrived', detail: { arrived: 4, min: 4 } });
    // A number typed over a page from before the last press is said, not added —
    // and with the lot all in there is nothing left to say.
    expect(await accept(truck, lot, 4, 2)).toMatchObject({ ok: true, landed: 0 });
    expect(await accept(truck, lot, 3, 2)).toMatchObject({ ok: false, error: 'count_stale', detail: { arrived: 4 } });
    expect(await statusOf(lot)).toEqual({ in_stock: 2, ready_for_pickup: 4 });
  });

  it('the door by its own table: both grants, in scope, at an issuing warehouse — or the office’s', () => {
    const issuing = { id: W.here, issuesToClients: true };
    const plain = { id: W.here, issuesToClients: false };
    const who = (permissions: string[], warehouseScoped: boolean, ...warehouseIds: string[]) => ({ permissions: new Set(permissions), warehouseScoped, warehouseIds });
    const both = ['scan.unload', 'scan.issue'];
    expect(mayCountAccept(who(both, true, W.here), issuing)).toBe(true);
    expect(mayCountAccept(who(both, false), issuing)).toBe(true);
    expect(mayCountAccept(who(both, true, W.here), plain)).toBe(false);
    expect(mayCountAccept(who(both, true, W.other), issuing)).toBe(false);
    expect(mayCountAccept(who(both, true), issuing)).toBe(false);
    // Unscoped is not «everything»: whoever cannot hand out here does not count in here.
    expect(mayCountAccept(who(['scan.unload'], false), issuing)).toBe(false);
    expect(mayCountAccept(who(['scan.issue'], false), issuing)).toBe(false);
    expect(mayCountAccept(who(['scan.unload', 'receipts.void'], false), issuing)).toBe(false);
    expect(mayCountAccept(who(['plans.manage'], false), plain)).toBe(true);
    expect(mayCountAccept(who(['plans.manage'], true, W.other), issuing)).toBe(false);
    expect(countAcceptDoorFor({ ...who(both, true, W.here), id: '' }, issuing)).toBeNull();
    expect(countAcceptDoorFor({ ...who(both, true, W.here), id: 'x' }, null)).toBeNull();
  });

  it('nothing is LOADED by the keeper’s count, and a door minted for somebody else opens nothing', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 3);
    const mine = { id: keeper.id, permissions: new Set(['scan.unload', 'scan.issue', 'scan.load']), warehouseScoped: true, warehouseIds: [W.here, W.cn] };
    // The loading door is the office's brand: at his own warehouse, and at China's.
    expect([countDoorFor(mine, W.here), countDoorFor(mine, W.cn)]).toEqual([null, null]);
    const [forming] = await db
      .insert(batches)
      .values({ code: `IKF-${next()}`, originWarehouseId: W.cn, destWarehouseId: W.here, type: 'export', status: 'forming', createdBy: officeId })
      .returning();
    made.trucks.push(forming!.id);
    const door = countAcceptDoorFor(mine, { id: W.here, issuesToClients: true })!;
    await expect(
      countLoadLot({ batchId: forming!.id, lotId: lot.lotId, target: 3, seenAboard: 0, pressId: uuidv4() } as never, ctx(keeper.id), door as unknown as CountDoor),
    ).rejects.toBeInstanceOf(CountLoadError);
    expect(await statusOf(lot)).toEqual({ in_stock: 3 });

    const truck = await onTheRoad([{ lot, take: 3 }]);
    const press = { batchId: truck.id, lotId: lot.lotId, target: 3, seenArrived: 0, pressId: uuidv4(), overReason: '', confirmArrival: true };
    const caught = await countAcceptLot(press, ctx(neighbour.id), { dest: door, origin: null }).catch((err: unknown) => err);
    expect(caught).toBeInstanceOf(CountError);
    expect((caught as CountError).code).toBe('forbidden');
    expect(await statusOf(lot)).toEqual({ in_transit: 3 });
  });

  it('the counter itself: a seller, a stranger’s warehouse and a signed-out phone read and hand out nothing', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 2);
    const truck = await onTheRoad([{ lot, take: 2 }]);
    await accept(truck, lot, 2, 0);
    const parties = () => partiesRoute(new Request(`http://x/api/issue/parties?warehouseId=${W.here}`));
    const cargo = (ids: string) => listRoute(new Request(`http://x/api/issue/list?warehouseId=${W.here}&clientIds=${ids}`));
    for (const who of [neighbour, seller, null]) {
      signIn(who);
      expect([(await parties()).status, (await cargo(client.id)).status]).toEqual([403, 403]);
      expect(await handOut(client, lot, truck.id, 1, 2)).toEqual({ ok: false, error: who ? 'forbidden' : 'unauthenticated' });
    }
    signIn(keeper);
    const body = (await (await parties()).json()) as { mayAccept: boolean; parties: { codes: { clientId: string }[] }[]; trucks: { id: string; boxes: number }[] };
    expect(body.mayAccept).toBe(true);
    expect(body.parties.some((p) => p.codes.some((c) => c.clientId === client.id))).toBe(true);
    expect(body.trucks.find((t) => t.id === truck.id)?.boxes).toBe(2);
    expect((await cargo('not-a-uuid')).status).toBe(400);
    expect(await statusOf(lot)).toEqual({ ready_for_pickup: 2 });
  });
});

describe('trucks nobody has accepted yet', () => {
  it('a truck on its way names its owners — a code, and a marking for cargo nobody claimed — and empties line by line', async () => {
    const client = await mkClient();
    const marking = `GS${S}VAZA`;
    const lot = await mkLot(client, 4);
    const nobody = await mkLot({ marking }, 2);
    const truck = await onTheRoad([
      { lot, take: 4 },
      { lot: nobody, take: 2 },
    ]);
    await db.update(batches).set({ vehiclePlate: '60B777AA' }).where(eq(batches.id, truck.id));
    const mine = async () => (await incomingTrucks(W.here)).find((t) => t.id === truck.id);
    const before = (await mine())!;
    expect([before.status, before.awaiting, before.plate]).toEqual(['in_transit', 6, '60B777AA']);
    expect(before.owners.map((o) => [o.clientId, o.code, o.n]).sort((a, b) => Number(b[2]) - Number(a[2]))).toEqual([
      [client.id, client.code, 4],
      [null, marking, 2],
    ]);
    expect((await incomingTrucks(W.other)).some((t) => t.id === truck.id)).toBe(false);

    await accept(truck, lot, 4, 0);
    const during = (await mine())!;
    expect([during.status, during.awaiting, during.near, during.owners.map((o) => o.code)]).toEqual(['arrived', 2, true, [marking]]);
    await accept(truck, nobody, 2, 0);
    expect(await mine()).toBeUndefined();
  });

  it('stands on the main screen of whoever takes the cargo off, with the door that person really has', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 3);
    const truck = await onTheRoad([{ lot, take: 3 }]);
    const row = async (warehouseIds: string[], grants: string[], warehouseScoped = true) =>
      (await homeIncomingTrucks({ warehouseScoped, warehouseIds, permissions: new Set(grants) }))
        .flatMap((group) => group.trucks)
        .find((t) => t.id === truck.id);

    const keeper = (await row([W.here], ['scan.unload', 'scan.issue']))!;
    expect([keeper.awaiting, truckDoorHref(keeper)]).toEqual([3, `/issue/mashina/${truck.id}`]);
    // Names and phones of the owners stay on the server: the home draws none.
    expect(keeper).not.toHaveProperty('owners');
    // Unloads but never hands out: the scanner's page, not one that answers 404.
    expect(truckDoorHref((await row([W.here], ['scan.unload']))!)).toBe(`/batches/${truck.id}/unload`);
    expect(truckDoorHref((await row([W.here], ['receipts.create']))!)).toBeNull();
    // Another warehouse's keeper, and a person with no warehouse of their own.
    expect(await row([W.other], ['scan.unload', 'scan.issue'])).toBeUndefined();
    expect(await row([], ['scan.unload', 'scan.issue'])).toBeUndefined();
    expect(await row([W.here], ['scan.unload', 'scan.issue'], false)).toBeUndefined();

    await accept(truck, lot, 3, 0);
    expect(await row([W.here], ['scan.unload', 'scan.issue'])).toBeUndefined();
  });

  it('a truck the manager closed with cartons missing is not offered again: every count on it would be refused', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 3);
    const truck = await onTheRoad([{ lot, take: 3 }]);
    await accept(truck, lot, 2, 0);
    await finishUnload(truck.id, ctx(), { mayCloseWithMissing: true });
    expect((await incomingTrucks(W.here)).some((t) => t.id === truck.id)).toBe(false);
    expect(await accept(truck, lot, 3, 2)).toMatchObject({ ok: false, error: 'batch_not_unloading' });
  });
});

describe('what the office hears of a counted truck', () => {
  it('two short lots, one message a run — and one more when the last carton turns up', async () => {
    const client = await mkClient();
    const first = await mkLot(client, 5);
    const second = await mkLot(client, 4);
    const whole = await mkLot(client, 2);
    // Counted short on ANOTHER truck: that truck's message, never this one's.
    const foreign = await mkLot(client, 4);
    const elsewhere = await onTheRoad([{ lot: foreign, take: 4 }]);
    await accept(elsewhere, foreign, 1, 0);
    const truck = await onTheRoad([
      { lot: first, take: 5 },
      { lot: second, take: 4 },
      { lot: whole, take: 2 },
    ]);
    const finish = () => finishTruckCountAction({ batchId: truck.id, seenDestWarehouseId: W.here });
    const said = async () => (await eventsOf('CountShortfall', truck.id)).map((e) => (e.payload as { text: string }).text);
    await accept(truck, first, 3, 0);
    await accept(truck, second, 1, 0);
    await accept(truck, whole, 2, 0);
    // The lines are pressed one after another and none of them rings.
    expect(await said()).toEqual([]);
    expect(await finish()).toMatchObject({ ok: true, left: 5, closed: false });
    const [message, ...more] = await said();
    expect(more).toEqual([]);
    expect(message).toContain('kamomad, jami 5');
    expect(message).toContain('3/5 — yetmaydi 2');
    expect(message).toContain('1/4 — yetmaydi 3');
    expect(message).not.toContain('2/2');
    expect(message!.match(/yetmaydi/g)).toHaveLength(2);
    expect(message).toContain(`Sanadi: ${keeper.name}`);
    // The same run finished again, and a page reopened, say nothing new.
    await finish();
    expect(await said()).toHaveLength(1);
    // Fewer missing than was said is not an alarm; the rest found closes what was said — once.
    await accept(truck, second, 3, 1);
    await finish();
    expect(await said()).toHaveLength(1);
    await accept(truck, first, 5, 3);
    await accept(truck, second, 4, 3);
    expect(await finish()).toMatchObject({ left: 0, closed: true });
    const all = await said();
    expect(all).toHaveLength(2);
    expect(all[1]).toContain('kamomad yopildi');
    expect(all[1]).toContain('endi 5/5');
    expect(all[1]).toContain('endi 4/4');
  });

  it('a run the yard’s wifi cut in half: the short lot of its first half is said by the second', async () => {
    /** Asked with the phone's own list the lots of the broken run were forgotten (review KEEP-5). */
    const client = await mkClient();
    const cut = await mkLot(client, 5);
    const rest = await mkLot(client, 3);
    const untouched = await mkLot(client, 4);
    const truck = await onTheRoad([
      { lot: cut, take: 5 },
      { lot: rest, take: 3 },
      { lot: untouched, take: 4 },
    ]);
    await accept(truck, cut, 4, 0);
    // …no «shu edi» here: the phone lost the network. Reopened, it counts the next lot.
    await accept(truck, rest, 3, 0);
    // A second phone is scanning the last lot off at the same minute.
    const [ack] = await ingestUnloadScans(
      [{ clientEventUuid: uuidv4(), batchId: truck.id, code: untouched.boxes[0]!.code, method: 'qr' as const, scannedAt: new Date().toISOString() }],
      ctx(),
    );
    expect(ack!.result).toBe('ok');
    expect(await finishTruckCountAction({ batchId: truck.id, seenDestWarehouseId: W.here })).toEqual({ ok: true, left: 4, closed: false });
    const [message, ...more] = (await eventsOf('CountShortfall', truck.id)).map((e) => (e.payload as { text: string }).text);
    expect(more).toEqual([]);
    expect(message).toContain('4/5 — yetmaydi 1');
    // A lot nobody COUNTED is still being unloaded, not three missing.
    expect(message).toContain('jami 1');
  });

  it('a truck somebody closed is not «qolganini tarqating»; the answer to the press that closed it may be asked again', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 3);
    const short = await onTheRoad([{ lot, take: 3 }]);
    await accept(short, lot, 2, 0);
    await finishUnload(short.id, ctx(), { mayCloseWithMissing: true });
    expect(await finishTruckCountAction({ batchId: short.id, seenDestWarehouseId: W.here })).toEqual({ ok: false, error: 'batch_not_unloading' });

    const whole = await mkLot(client, 2);
    const full = await onTheRoad([{ lot: whole, take: 2 }]);
    await accept(full, whole, 2, 0);
    const finish = () => finishTruckCountAction({ batchId: full.id, seenDestWarehouseId: W.here });
    expect([await finish(), await finish()]).toEqual([
      { ok: true, left: 0, closed: true },
      { ok: true, left: 0, closed: true },
    ]);
  });
});

describe('the answer that never came', () => {
  it('the same press sent again lands nothing more and says so; the same number from another phone does not pass for it', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 9);
    const truck = await onTheRoad([{ lot, take: 9 }]);
    await accept(truck, lot, 3, 0);
    const pressId = uuidv4();
    const before = Date.now();
    const first = await accept(truck, lot, 5, 3, { pressId });
    expect(first).toMatchObject({ ok: true, arrived: 5, landed: 2 });
    // The page puts this over its own older numbers by the clock it carries.
    expect((first as { at: number }).at).toBeGreaterThanOrEqual(before);
    // Lost, and repeated word for word: two came off, not four.
    expect(await accept(truck, lot, 5, 3, { pressId })).toMatchObject({ ok: true, arrived: 5, landed: 0 });
    // A colleague who also counted two more off THREE is standing over other cartons.
    expect(await accept(truck, lot, 5, 3)).toEqual({ ok: false, error: 'count_stale' });
    expect(await statusOf(lot)).toEqual({ in_transit: 4, ready_for_pickup: 5 });
  });

  it('the lost press is answered as WRITTEN though a colleague counted on since — or he types the same cartons again', async () => {
    /**
     * Four counted, written, the answer lost; a colleague counts his own three.
     * Told «this line changed, type it again» the keeper typed his four again
     * and eleven stood in the books of the seven that came off (SCR-6).
     */
    const client = await mkClient();
    const lot = await mkLot(client, 20);
    const truck = await onTheRoad([{ lot, take: 20 }]);
    const pressId = uuidv4();
    expect(await accept(truck, lot, 4, 0, { pressId })).toMatchObject({ ok: true, arrived: 4, landed: 4 });
    expect(await accept(truck, lot, 7, 4)).toMatchObject({ ok: true, landed: 3 });
    expect(await accept(truck, lot, 4, 0, { pressId })).toMatchObject({ ok: true, arrived: 7, landed: 0 });
    // The office's panel keeps one id while its box stays editable: another
    // number under it was never written, and is not said to be.
    expect(await accept(truck, lot, 9, 0, { pressId })).toMatchObject({ ok: false, error: 'count_stale' });
    expect(await statusOf(lot)).toEqual({ in_transit: 13, ready_for_pickup: 7 });
  });

  it('the counter’s page tells what a lost press wrote — to whoever may stand at that counter', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 3);
    const truck = await onTheRoad([{ lot, take: 3 }]);
    await accept(truck, lot, 3, 0);
    const pressId = uuidv4();
    const ask = async (press: string, warehouseId = W.here) => {
      const res = await listRoute(new Request(`http://x/api/issue/list?warehouseId=${warehouseId}&clientIds=${client.id}&press=${press}&party=${client.id}`));
      return res.ok ? ((await res.json()) as { wrote: { clientCode: string; boxes: number }[]; today: { boxes: number; byName: string }[]; codes: unknown[] }) : res.status;
    };
    expect(await ask(pressId)).toMatchObject({ wrote: [], today: [] });
    await handOut(client, lot, truck.id, 3, 3, { pressId });
    // Everything of his is gone, and that is exactly when it is asked (review KEEP-7).
    expect(await ask(pressId)).toMatchObject({ wrote: [{ clientCode: client.code, boxes: 3 }], today: [{ boxes: 3, byName: keeper.name }], codes: [] });
    expect(await ask(uuidv4())).toMatchObject({ wrote: [] });
    expect(await ask('forged')).toBe(400);
    signIn(neighbour);
    expect(await ask(pressId)).toBe(403);
    // His own counter, my press: the id is another warehouse's, and says nothing.
    expect(await ask(pressId, W.other)).toMatchObject({ wrote: [], today: [] });
  });
});

describe('the cartons a count left behind go on by truck', () => {
  /** Ten came, «4 ta» was typed — the books gave №1-4 — and the client carried off №7-10. */
  async function countedOut() {
    const client = await mkClient();
    const lot = await mkLot(client, 10);
    const truck = await onTheRoad([{ lot, take: 10 }]);
    await accept(truck, lot, 10, 0);
    const out = (await handOut(client, lot, truck.id, 4, 10)) as { groups: { handoverId: string }[] };
    return { client, lot, truck, handoverId: out.groups[0]!.handoverId };
  }
  const scan = async (batchId: string, code: string) =>
    (await ingestLoadScans([{ clientEventUuid: uuidv4(), batchId, code, method: 'qr' as const, addedOnSpot: false, scannedAt: new Date().toISOString() }], ctx()))[0]!;
  const numbers = async (lot: Lot, status: string) =>
    (await db.select({ n: boxes.seqInLot }).from(boxes).where(and(eq(boxes.lotId, lot.lotId), eq(boxes.status, status))).orderBy(asc(boxes.seqInLot))).map((b) => b.n);

  it('a planned truck: №1-6 stand on the floor and all six load, though the books gave four of them away', async () => {
    const { client, lot, truck, handoverId } = await countedOut();
    const sub = await submitPlan({ originWarehouseId: W.here, destWarehouseId: W.other, lines: [{ lotId: lot.lotId, boxCount: 6 }], crateIds: [] } as never, ctx());
    const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx());
    made.trucks.push(batch!.id);
    for (const box of lot.boxes.slice(0, 6)) expect([box.code, (await scan(batch!.id, box.code)).result]).toEqual([box.code, 'ok']);
    // Six aboard, four with the client — and WHICH is now the truth.
    expect([await numbers(lot, 'loading'), await numbers(lot, 'issued')]).toEqual([
      [1, 2, 3, 4, 5, 6],
      [7, 8, 9, 10],
    ]);
    // A seventh on the floor means the count at the counter was wrong: nothing is left to stand in for it.
    expect(await scan(batch!.id, lot.boxes[6]!.code)).toMatchObject({ result: 'rejected', detail: 'box_issued' });
    // The handover still handed four, off the same truck, and takes them back as before.
    const [paper] = await handedOver(W.here, { handoverId }, { permissions: new Set(['scan.issue']), roles: ['admin'], warehouseScoped: false, warehouseIds: [] });
    expect([paper!.boxes, paper!.returned, paper!.lines.map((l) => [l.truck?.code, l.issued])]).toEqual([4, 0, [[truck.code, 4]]]);
    expect(await handoverActRows(handoverId)).toHaveLength(4);
    signIn(keeper);
    expect(await returnIssuedAction({ handoverId, reason: 'ortiqcha', lines: [{ lotId: lot.lotId, truckId: truck.id, n: 1, seen: 4 }] })).toEqual({ ok: true, boxes: 1 });
    expect(await statusOf(lot)).toEqual({ issued: 3, loading: 6, ready_for_pickup: 1 });
    expect((await arrivedSummary(client.id, truck.id, W.here))!.standing).toBe(1);
  });

  it('a planned carton that did not load after all goes back to the shelf it was taken from', async () => {
    const { lot } = await countedOut();
    const sub = await submitPlan({ originWarehouseId: W.here, destWarehouseId: W.other, lines: [{ lotId: lot.lotId, boxCount: 6 }], crateIds: [] } as never, ctx());
    const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx());
    made.trucks.push(batch!.id);
    expect((await scan(batch!.id, lot.boxes[0]!.code)).result).toBe('ok');
    await removeLoadedCode(batch!.id, lot.boxes[0]!.code, ctx());
    await finishLoading(batch!.id, ctx());
    // Landed for pickup, so back for pickup: «in_stock» would take it off every «tayyor» list.
    expect(await statusOf(lot)).toEqual({ issued: 4, ready_for_pickup: 6 });
  });

  it('a quick truck, and a carton a SCANNER handed out: that one is in the client’s hands', async () => {
    const { client, lot, truck } = await countedOut();
    await issueCargoAction({
      pressId: uuidv4(),
      warehouseId: W.here,
      party: [client.id],
      personName: 'Bobur Oluvchi',
      groups: [{ clientId: client.id, lines: [{ lotId: lot.lotId, truckId: truck.id, n: 1, seen: 6, boxIds: [lot.boxes[9]!.id] }] }],
    });
    const [quick] = await db
      .insert(batches)
      .values({ code: `IKQ-${next()}`, originWarehouseId: W.here, destWarehouseId: W.other, type: 'distribution', status: 'forming', createdBy: officeId })
      .returning();
    made.trucks.push(quick!.id);
    expect((await scan(quick!.id, lot.boxes[1]!.code)).result).toBe('ok');
    expect(await numbers(lot, 'loading')).toEqual([2]);
    expect(await scan(quick!.id, lot.boxes[9]!.code)).toMatchObject({ result: 'rejected', detail: 'box_issued' });
    expect(await statusOf(lot)).toEqual({ issued: 5, loading: 1, ready_for_pickup: 4 });
  });

  it('…and after part of it came BACK: which seven of the ten returned was the same guess', async () => {
    /**
     * He took three of ten — whichever stood in front — «10» was typed, and
     * «Qaytarish» gave seven back: №4-10 of the books, while №1-7 stand on the
     * floor. All of the shelf had been in this handover's hands, so nothing
     * could stand in, and №1-3 were refused at the truck for ever (rec-1).
     */
    const client = await mkClient();
    const lot = await mkLot(client, 10);
    const truck = await onTheRoad([{ lot, take: 10 }]);
    await accept(truck, lot, 10, 0);
    const out = (await handOut(client, lot, truck.id, 10, 10)) as { groups: { handoverId: string }[] };
    const handoverId = out.groups[0]!.handoverId;
    const give = (n: number, seen: number) =>
      returnIssuedAction({ handoverId, reason: 'adashib', lines: [{ lotId: lot.lotId, truckId: truck.id, n, seen }] });
    expect(await give(7, 10)).toEqual({ ok: true, boxes: 7 });
    expect(await numbers(lot, 'issued')).toEqual([1, 2, 3]);
    const sub = await submitPlan({ originWarehouseId: W.here, destWarehouseId: W.other, lines: [{ lotId: lot.lotId, boxCount: 7 }], crateIds: [] } as never, ctx());
    const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx());
    made.trucks.push(batch!.id);
    const paper = async () => {
      const [row] = await handedOver(W.here, { handoverId }, { permissions: new Set(['scan.issue']), roles: ['admin'], warehouseScoped: false, warehouseIds: [] });
      return [row!.boxes, row!.returned, row!.lines.map((l) => [l.issued, l.returned, l.standing]), (await handoverActRows(handoverId)).length];
    };
    for (const box of lot.boxes.slice(0, 7)) {
      expect([box.code, (await scan(batch!.id, box.code)).result]).toEqual([box.code, 'ok']);
      // Whatever the numbers do, the handover handed ten and seven came back.
      expect(await paper()).toEqual([10, 7, [[10, 7, 3]], 3]);
    }
    expect([await numbers(lot, 'loading'), await numbers(lot, 'issued')]).toEqual([[1, 2, 3, 4, 5, 6, 7], [8, 9, 10]]);
    // A second correction still finds its cartons, and the client his message.
    signIn(keeper);
    expect(await give(1, 3)).toEqual({ ok: true, boxes: 1 });
    expect(await paper()).toEqual([10, 8, [[10, 8, 2]], 2]);
    // №9 was handed, returned, named again in place of another — and stands here
    // too: handed ONCE, whatever the books called it afterwards.
    await scan(batch!.id, lot.boxes[8]!.code);
    expect([await numbers(lot, 'issued'), await paper()]).toEqual([[8, 10], [10, 8, [[10, 8, 2]], 2]]);
    expect((await handedOver(W.here, { handoverId }, { permissions: new Set(['scan.issue']), roles: ['admin'], warehouseScoped: false, warehouseIds: [] }))[0]!.returns.map((r) => r.boxes)).toEqual([7, 1]);
  });

  it('…and when the SCANNER had read all ten out: the three brought back were named by a count', async () => {
    /** №2, 5 and 7 stand on the floor, the books say №8-10; refused at the truck for ever, and №8-10 «lost» at the next stocktake. */
    const client = await mkClient();
    const lot = await mkLot(client, 10);
    const truck = await onTheRoad([{ lot, take: 10 }]);
    await accept(truck, lot, 10, 0);
    const out = (await issueCargoAction({
      pressId: uuidv4(),
      warehouseId: W.here,
      party: [client.id],
      personName: 'Bobur Oluvchi',
      groups: [{ clientId: client.id, lines: [{ lotId: lot.lotId, truckId: truck.id, n: 10, seen: 10, boxIds: lot.boxes.map((b) => b.id) }] }],
    })) as { groups: { handoverId: string }[] };
    const doubtful = async () =>
      (await db.execute(sql`SELECT b.seq_in_lot AS n FROM boxes b WHERE b.lot_id = ${lot.lotId}::uuid AND ${countedOutSql('b')} ORDER BY 1`)) as unknown as { n: number }[];
    const keptAtStocktake = async () =>
      ((await db.execute(sql`SELECT ${lot.lotId}::uuid IN ${lotsCountedOutSql(W.here)} AS kept`)) as unknown as { kept: boolean }[])[0]!.kept;
    expect([await doubtful(), await keptAtStocktake()]).toEqual([[], false]);
    await returnIssuedAction({ handoverId: out.groups[0]!.handoverId, reason: 'ortiqcha', lines: [{ lotId: lot.lotId, truckId: truck.id, n: 3, seen: 10 }] });
    expect([(await doubtful()).map((row) => Number(row.n)), await keptAtStocktake()]).toEqual([[1, 2, 3, 4, 5, 6, 7], true]);
    const [quick] = await db
      .insert(batches)
      .values({ code: `IKS-${next()}`, originWarehouseId: W.here, destWarehouseId: W.other, type: 'distribution', status: 'forming', createdBy: officeId })
      .returning();
    made.trucks.push(quick!.id);
    for (const at of [1, 4, 6]) expect((await scan(quick!.id, lot.boxes[at]!.code)).result).toBe('ok');
    expect([await numbers(lot, 'loading'), await numbers(lot, 'issued')]).toEqual([[2, 5, 7], [1, 3, 4, 6, 8, 9, 10]]);
    expect(await handoverActRows(out.groups[0]!.handoverId)).toHaveLength(7);
  });

  it('counted out, all of it back, and read out by the scanner the next time: that one is in the client’s hands', async () => {
    const { client, lot, truck, handoverId } = await countedOut();
    signIn(keeper);
    expect(await returnIssuedAction({ handoverId, reason: 'adashib', lines: [{ lotId: lot.lotId, truckId: truck.id, n: 4, seen: 4 }] })).toEqual({ ok: true, boxes: 4 });
    expect(
      await issueCargoAction({
        pressId: uuidv4(),
        warehouseId: W.here,
        party: [client.id],
        personName: 'Bobur Oluvchi',
        groups: [{ clientId: client.id, lines: [{ lotId: lot.lotId, truckId: truck.id, n: 1, seen: 10, boxIds: [lot.boxes[0]!.id] }] }],
      }),
    ).toMatchObject({ ok: true });
    const [row] = (await db.execute(sql`SELECT ${countedOutSql('b')} AS guess FROM boxes b WHERE b.id = ${lot.boxes[0]!.id}::uuid`)) as unknown as { guess: boolean }[];
    expect(row!.guess).toBe(false);
  });

  it('what a scan proved an hour ago proves nothing after the client came again', async () => {
    /**
     * №1-6 were loaded, so №1-4 are known to stand here. The truck is cancelled,
     * he takes three more — №4-6, and the books say №1-3. №4 then could never
     * stand in, and the last of the three on the floor was refused.
     */
    const { client, lot, truck } = await countedOut();
    const quick = async () => {
      const [row] = await db
        .insert(batches)
        .values({ code: `IKR-${next()}`, originWarehouseId: W.here, destWarehouseId: W.other, type: 'distribution', status: 'forming', createdBy: officeId })
        .returning();
      made.trucks.push(row!.id);
      return row!.id;
    };
    const first = await quick();
    for (const box of lot.boxes.slice(0, 6)) expect((await scan(first, box.code)).result).toBe('ok');
    for (const box of lot.boxes.slice(0, 6)) await removeLoadedCode(first, box.code, ctx());
    expect(await numbers(lot, 'ready_for_pickup')).toEqual([1, 2, 3, 4, 5, 6]);
    signIn(keeper);
    expect(await handOut(client, lot, truck.id, 3, 6)).toMatchObject({ ok: true });
    const second = await quick();
    for (const box of lot.boxes.slice(0, 3)) expect([box.code, (await scan(second, box.code)).result]).toEqual([box.code, 'ok']);
    expect([await numbers(lot, 'loading'), await numbers(lot, 'issued')]).toEqual([[1, 2, 3], [4, 5, 6, 7, 8, 9, 10]]);
  });

  it('a phone swapping a carton and a return of the same handover never wait on each other', async () => {
    /** The return held the handover's row and waited for the carton; the phone held the carton and waited for the row. */
    const { lot, truck, handoverId } = await countedOut();
    let returned: Promise<unknown> = Promise.resolve();
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM boxes WHERE id = ${lot.boxes[0]!.id}::uuid FOR UPDATE`);
      returned = returnIssuedAction({ handoverId, reason: 'adashib', lines: [{ lotId: lot.lotId, truckId: truck.id, n: 1, seen: 4 }] });
      for (let tries = 0; tries < 100; tries += 1) {
        const [row] = (await db.execute(sql`
          SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%FROM boxes b%'`)) as unknown as { n: number }[];
        if (Number(row!.n) > 0) break;
        await new Promise((done) => setTimeout(done, 20));
      }
      // The swap's own last write: an event that key-shares the handover.
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
      await tx.insert(scanEvents).values({
        clientEventUuid: uuidv4(),
        boxId: lot.boxes[5]!.id,
        handoverId,
        type: 'issue',
        method: 'manual',
        manualReason: 'issue_count',
        scannedBy: officeId,
        scannedAt: new Date(),
      });
    });
    expect(await returned).toEqual({ ok: true, boxes: 1 });
  });

  it('the loading phone knows those codes offline: it sends them on instead of «rejada yo‘q»', async () => {
    const { lot } = await countedOut();
    const sub = await submitPlan({ originWarehouseId: W.here, destWarehouseId: W.other, lines: [{ lotId: lot.lotId, boxCount: 3 }], crateIds: [] } as never, ctx());
    const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' } as never, ctx());
    made.trucks.push(batch!.id);
    signIn(keeper);
    const res = await plannedRoute(new Request(`http://x/api/batches/${batch!.id}/planned`), { params: Promise.resolve({ id: batch!.id }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { countedOut: string[] }).countedOut).toEqual(lot.boxes.slice(0, 4).map((b) => b.code));
  });
});

describe('«yukingiz keldi» never lags the handover', () => {
  it('handed out in part before it was told: told at once, and it tells the whole delivery', async () => {
    const chat = newChat();
    const client = await mkClient({ chat });
    const lot = await mkLot(client, 6);
    const truck = await onTheRoad([{ lot, take: 6 }]);
    await accept(truck, lot, 5, 0);
    const waiting = await noticeOf(client, truck.id);
    // The office's window: an hour and a half for a count still going on.
    expect(waiting.sendAfter.getTime() - Date.now()).toBeGreaterThan(80 * 60_000);
    await handOut(client, lot, truck.id, 3, 5);
    expect((await noticeOf(client, truck.id)).sendAfter.getTime()).toBeLessThanOrEqual(Date.now() + 1000);

    const summary = (await arrivedSummary(client.id, truck.id, W.here))!;
    expect([summary.boxCount, summary.standing, summary.weightKg]).toEqual([5, 2, 50]);
    expect(await sweep(client, truck.id)).toBeNull();
    const [arrival, ...rest] = calls.filter((c) => c.chatId === chat && c.text.includes('门口货'));
    expect(rest).toEqual([]);
    expect(arrival!.text).toMatch(/\b5\b/);
    expect((await noticeOf(client, truck.id)).status).toBe('sent');
    // The seller's «yuk keldi» rides the same row and says the same five.
    expect((await eventsOf('ReadyForPickup', truck.id)).map((e) => (e.payload as { boxCount: number }).boxCount)).toEqual([5]);
  });

  it('handed out whole: the customer is told nothing (he is holding it), the seller still hears the truck came', async () => {
    const chat = newChat();
    const client = await mkClient({ chat });
    const lot = await mkLot(client, 3);
    const truck = await onTheRoad([{ lot, take: 3 }]);
    await accept(truck, lot, 3, 0);
    await handOut(client, lot, truck.id, 3, 3);
    expect(await sweep(client, truck.id)).toBe('nothing_landed');
    expect(calls.filter((c) => c.chatId === chat)).toEqual([]);
    expect((await noticeOf(client, truck.id)).status).toBe('skipped');
    expect((await eventsOf('ReadyForPickup', truck.id)).map((e) => (e.payload as { boxCount: number }).boxCount)).toEqual([3]);
  });

  it('handed out whole by mistake and brought back before it was told: it is there again, and he hears it', async () => {
    const chat = newChat();
    const client = await mkClient({ chat });
    const lot = await mkLot(client, 4);
    const truck = await onTheRoad([{ lot, take: 4 }]);
    await accept(truck, lot, 4, 0);
    const out = (await handOut(client, lot, truck.id, 4, 4)) as { groups: { handoverId: string }[] };
    await returnIssuedAction({ handoverId: out.groups[0]!.handoverId, reason: 'adashib', lines: [{ lotId: lot.lotId, truckId: truck.id, n: 4, seen: 4 }] });
    const summary = (await arrivedSummary(client.id, truck.id, W.here))!;
    expect([summary.boxCount, summary.standing]).toEqual([4, 4]);
    expect(await sweep(client, truck.id)).toBeNull();
    expect(calls.filter((c) => c.chatId === chat && c.text.includes('门口货'))).toHaveLength(1);
  });

  it('a second day’s two cartons are «2 keldi» — not two and the four he was told of and took yesterday', async () => {
    const chat = newChat();
    const client = await mkClient({ chat });
    const lot = await mkLot(client, 6);
    const truck = await onTheRoad([{ lot, take: 6 }]);
    await accept(truck, lot, 4, 0);
    await sweep(client, truck.id);
    await handOut(client, lot, truck.id, 4, 4);
    calls = [];
    await accept(truck, lot, 6, 4);
    const notice = await noticeOf(client, truck.id);
    expect(notice.status).toBe('pending');
    const summary = (await arrivedSummary(client.id, truck.id, W.here, db, notice.sentAt))!;
    expect([summary.boxCount, summary.standing]).toEqual([2, 2]);
    // Telegram hiccups on the way: tried again, it is still two and not six.
    await settleArrivalNotice(notice.id, 'pending', 'network');
    const again = await noticeOf(client, truck.id);
    expect((await arrivedSummary(client.id, truck.id, W.here, db, again.sentAt))!.boxCount).toBe(2);
    await sweep(client, truck.id);
    expect(calls.filter((c) => c.chatId === chat && c.text.includes('门口货'))).toHaveLength(1);
    expect((await eventsOf('ReadyForPickup', truck.id)).map((e) => (e.payload as { boxCount: number }).boxCount)).toEqual([4, 2]);
  });

  it('…and the SELLER of a client with no chat is told 2 as well, not 6', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 6);
    const truck = await onTheRoad([{ lot, take: 6 }]);
    await accept(truck, lot, 4, 0);
    // The sweep's own two halves: the seller first, then the customer's copy — settled «no chat», never sent.
    await sweep(client, truck.id);
    expect((await noticeOf(client, truck.id)).status).toBe('skipped');
    await handOut(client, lot, truck.id, 4, 4);
    await accept(truck, lot, 6, 4);
    expect((await emitArrivalStaffEvent((await noticeOf(client, truck.id)).id)).emitted).toBe(true);
    expect((await eventsOf('ReadyForPickup', truck.id)).map((e) => (e.payload as { boxCount: number }).boxCount)).toEqual([4, 2]);
  });

  it('…nor 6 when the first four were in the customer’s car before anybody was told', async () => {
    const client = await mkClient({ chat: newChat() });
    const lot = await mkLot(client, 6);
    const truck = await onTheRoad([{ lot, take: 6 }]);
    await accept(truck, lot, 4, 0);
    await handOut(client, lot, truck.id, 4, 4);
    expect(await sweep(client, truck.id)).toBe('nothing_landed');
    await accept(truck, lot, 6, 4);
    await sweep(client, truck.id);
    expect((await eventsOf('ReadyForPickup', truck.id)).map((e) => (e.payload as { boxCount: number }).boxCount)).toEqual([4, 2]);
  });
});

describe('two sentences about one truck', () => {
  it('«yetib keldi» is said before «berildi», however late it was', async () => {
    const chat = newChat();
    const client = await mkClient({ chat });
    const lot = await mkLot(client, 6);
    const truck = await onTheRoad([{ lot, take: 6 }]);
    await accept(truck, lot, 6, 0);
    await handOut(client, lot, truck.id, 2, 6);
    const rows = await db.select().from(clientNotices).where(and(eq(clientNotices.clientId, client.id), eq(clientNotices.status, 'pending')));
    const due = Object.fromEntries(rows.map((row) => [row.kind, row.sendAfter.getTime()]));
    expect(due[NOTICE_ARRIVED]).toBeLessThan(due.issued!);
    // …and the sweep keeps that order, whatever order the database answered in.
    const claimed = await claimNoticesForSending(10_000, new Date(Date.now() + 60_000), [NOTICE_ARRIVED, 'issued']);
    try {
      expect(claimed.filter((row) => row.clientId === client.id).map((row) => row.kind)).toEqual([NOTICE_ARRIVED, 'issued']);
      expect(claimed.map((row) => row.sendAfter.getTime())).toEqual(claimed.map((row) => row.sendAfter.getTime()).sort((a, b) => a - b));
    } finally {
      await db.update(clientNotices).set({ status: 'pending', claimedAt: null }).where(inArray(clientNotices.id, claimed.map((row) => row.id)));
    }
  });

  it('…also when the last lot closes the truck between the two', async () => {
    /** The close made every waiting arrival due THIS minute — a second after the «berildi» already waiting (rec-3). */
    const client = await mkClient({ chat: newChat() });
    const lot = await mkLot(client, 4);
    const rest = await mkLot(await mkClient(), 2);
    const truck = await onTheRoad([
      { lot, take: 4 },
      { lot: rest, take: 2 },
    ]);
    await accept(truck, lot, 4, 0);
    await handOut(client, lot, truck.id, 2, 4);
    await accept(truck, rest, 2, 0);
    expect(await finishTruckCountAction({ batchId: truck.id, seenDestWarehouseId: W.here })).toMatchObject({ ok: true, closed: true });
    const rows = await db.select().from(clientNotices).where(and(eq(clientNotices.clientId, client.id), eq(clientNotices.status, 'pending')));
    const due = Object.fromEntries(rows.map((row) => [row.kind, row.sendAfter.getTime()]));
    expect(due[NOTICE_ARRIVED]).toBeLessThan(due.issued!);
  });

  it('the seller of cargo already carried away hears it came — with no message to forward and no rule about waiting cargo', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 3);
    const truck = await onTheRoad([{ lot, take: 3 }]);
    await accept(truck, lot, 3, 0);
    await handOut(client, lot, truck.id, 3, 3);
    await emitArrivalStaffEvent((await noticeOf(client, truck.id)).id);
    const [event] = await eventsOf('ReadyForPickup', truck.id);
    const payload = event!.payload as Record<string, unknown>;
    expect([payload.boxCount, payload.standing]).toEqual([3, 0]);
    const text = renderTelegramText('ReadyForPickup', payload, 'uz')!;
    expect(text).toContain('mijozga berib bo‘lindi');
    // «Yukingiz yetib keldi, olib ketish vaqtini kelishamiz» to a man who has it at home.
    expect(text).not.toContain('Assalomu alaykum');
    // An event from before this round has no `standing`, and part of the cargo still stands here: as ever.
    expect(renderTelegramText('ReadyForPickup', { ...payload, standing: undefined }, 'uz')).toContain('Assalomu alaykum');
    expect(renderTelegramText('ReadyForPickup', { ...payload, standing: 1 }, 'uz')).toContain('Assalomu alaykum');
    const [rule] = await db
      .insert(automationRules)
      .values({ name: `Olib ketsin ${S}`, triggerType: 'event', triggerEvent: 'ReadyForPickup', actionType: 'notify', actionConfig: { userIds: [seller.id], text: 'x' }, active: true, createdBy: officeId })
      .returning();
    try {
      const fired = (standing: unknown) =>
        runAutomationRules({ type: 'ReadyForPickup', payload: { ...payload, standing }, entityType: 'batch', entityId: truck.id, actorId: null });
      expect([await fired(0), await fired(2), await fired(undefined)]).toEqual([0, 1, 1]);
    } finally {
      await db.delete(automationRules).where(eq(automationRules.id, rule!.id));
    }
  });

  it('brought back after the news was dropped: the cargo stands here again, and he is told', async () => {
    const chat = newChat();
    const client = await mkClient({ chat });
    const lot = await mkLot(client, 3);
    const truck = await onTheRoad([{ lot, take: 3 }]);
    await accept(truck, lot, 3, 0);
    const out = (await handOut(client, lot, truck.id, 3, 3)) as { groups: { handoverId: string }[] };
    expect(await sweep(client, truck.id)).toBe('nothing_landed');
    await returnIssuedAction({ handoverId: out.groups[0]!.handoverId, reason: 'adashib', lines: [{ lotId: lot.lotId, truckId: truck.id, n: 3, seen: 3 }] });
    expect((await noticeOf(client, truck.id)).status).toBe('pending');
    calls = [];
    await sweep(client, truck.id);
    expect(calls.filter((c) => c.chatId === chat && c.text.includes('门口货'))).toHaveLength(1);
    // The seller heard about this truck the first time.
    expect(await eventsOf('ReadyForPickup', truck.id)).toHaveLength(1);
  });

  it('…and told about what STANDS here: the cartons he kept were spoken of by «berildi»', async () => {
    /** «9 karobka keldi, olib ketishga tayyor» to a man with eight of them at home (rec-2). */
    const chat = newChat();
    const client = await mkClient({ chat });
    const lot = await mkLot(client, 9);
    const truck = await onTheRoad([{ lot, take: 9 }]);
    await accept(truck, lot, 9, 0);
    const out = (await handOut(client, lot, truck.id, 9, 9)) as { groups: { handoverId: string }[] };
    expect(await sweep(client, truck.id)).toBe('nothing_landed');
    await returnIssuedAction({ handoverId: out.groups[0]!.handoverId, reason: 'adashib', lines: [{ lotId: lot.lotId, truckId: truck.id, n: 1, seen: 9 }] });
    const { sentAt } = await noticeOf(client, truck.id);
    expect((await arrivedSummary(client.id, truck.id, W.here, db, sentAt))!).toMatchObject({ boxCount: 1, standing: 1, weightKg: 10 });
    calls = [];
    await sweep(client, truck.id);
    const [told] = calls.filter((c) => c.chatId === chat && c.text.includes('门口货'));
    expect(told!.text).toMatch(/\b10 /);
    expect(told!.text).not.toMatch(/\b90 /);
  });
});

describe('two people on one truck', () => {
  it('the gate counts more in while the counter hands out what is already in — nobody waits for ever, nothing is lost', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 8);
    const truck = await onTheRoad([{ lot, take: 8 }]);
    await accept(truck, lot, 4, 0);
    const [more, out] = await Promise.all([accept(truck, lot, 8, 4), handOut(client, lot, truck.id, 3, 4)]);
    expect(more).toMatchObject({ ok: true, landed: 4 });
    expect(out).toMatchObject({ ok: true, boxes: 3 });
    expect(await statusOf(lot)).toEqual({ issued: 3, ready_for_pickup: 5 });
  });

  it('two phones count one lot in at the same second: the second is told what arrived, the lot lands once', async () => {
    const client = await mkClient();
    const lot = await mkLot(client, 6);
    const truck = await onTheRoad([{ lot, take: 6 }]);
    const both = (await Promise.all([accept(truck, lot, 4, 0), accept(truck, lot, 5, 0)])) as { ok: boolean; error?: string }[];
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok).map((r) => r.error)).toEqual(['count_stale']);
    const arrived = both[0]!.ok ? 4 : 5;
    expect(await statusOf(lot)).toEqual({ in_transit: 6 - arrived, ready_for_pickup: arrived });
  });
});
