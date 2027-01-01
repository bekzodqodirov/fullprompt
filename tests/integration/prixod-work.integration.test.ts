import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => null),
}));

import { db, pgClient } from '@/modules/platform/db/client';
import { batches, boxes, clients, notifications, receiptLots, receiptQuestions, receipts, roles, userRoles, users, warehouses } from '@/modules/platform/db/schema';
import { answerQuestions, questionRows } from '@/modules/wms/receipts/questions';
import { officeLists, officeText } from '@/modules/wms/receipts/ask-morning';
import { dayReport, markAsked, sendDayTable, syncPrixodWork, type DayPerson } from '@/modules/wms/receipts/work-ledger';
import { dayText } from '@/modules/wms/receipts/work-text';
import type { QuestionRow } from '@/modules/wms/receipts/questions';

/** The day's ledger (0184): given, done, left, late — and never late while the client is the one who has not answered. */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const user: Record<string, string> = {};
let cn = '';
let uz = '';
let client = '';
let receipt = '';
let lot = '';
let batch = '';
const day = (n: number, hour = 6) => new Date(Date.UTC(2031, 4, 10 + n, hour));
const iso = (n: number) => `2031-05-${10 + n}`;
const mine = async (n: number, who = 'seller', owner = 'ask') =>
  (await dayReport(iso(n))).people.find((one) => one.userId === user[who] && one.owner === owner) as DayPerson | undefined;
const figures = (one: DayPerson | undefined) => one && { given: one.given, done: one.done, left: one.left, late: one.late, waiting: one.waiting };
const ctx = (who: string) => ({ actor: { id: user[who]!, roles: ['sales_manager'], permissions: new Set(['crm.leads', 'clients.view_own']), warehouseScoped: false, warehouseIds: [] } }) as never;
const sync = (n: number, hour?: number) => syncPrixodWork({ now: day(n, hour), receiptIds: [receipt] });
/** The answers' clocks are the database's; the story's days are ours. */
const at = (n: number, hour = 7) => db.execute(sql`UPDATE prixod_work SET given_at = CASE WHEN given_at > '2031-01-01' THEN given_at ELSE ${day(n, hour).toISOString()}::timestamptz END WHERE receipt_id = ${receipt}::uuid`);

beforeAll(async () => {
  for (const [key, role] of [['seller', 'sales_manager'], ['ved', 'ved_manager'], ['boss', 'super_admin']] as const) {
    user[key] = (await db.insert(users).values({ fullName: `Kun ${key} ${SFX}`, phone: `+99874${Math.floor(Math.random() * 1e7).toString().padStart(7, '0')}`, passwordHash: 'x' }).returning({ id: users.id }))[0]!.id;
    const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, role));
    await db.insert(userRoles).values({ userId: user[key]!, roleId: r!.id });
  }
  const wh = async (code: string, country: string, type: 'origin' | 'customs') =>
    (await db.insert(warehouses).values({ code: `${code}${SFX.slice(0, 4)}`, name: `${code} ${SFX}`, country, type, timezone: 'Asia/Shanghai', batchPrefix: `${code}${SFX.slice(0, 4)}` }).returning({ id: warehouses.id }))[0]!.id;
  cn = await wh('KC', 'CN', 'origin');
  uz = await wh('KU', 'UZ', 'customs');
  client = (await db.insert(clients).values({ clientCode: `KN${SFX}`, name: `Kun ${SFX}`, salesManagerId: user.seller! }).returning({ id: clients.id }))[0]!.id;
  receipt = (await db.insert(receipts).values({ number: `KN-${SFX}`, warehouseId: cn, clientId: client, status: 'confirmed', createdBy: user.boss!, confirmedAt: day(0, 5), confirmedBy: user.boss!, receivedAt: day(0, 5), salesManagerId: user.seller! }).returning({ id: receipts.id }))[0]!.id;
  lot = (await db.insert(receiptLots).values({ receiptId: receipt, seq: 1, letter: 'A', cycleNo: 1, productNameZh: '货', productNameRu: 'Yuk', boxCount: 1, dimsMode: 'mixed', totalWeightKg: '20', totalVolumeM3: '0.2' }).returning({ id: receiptLots.id }))[0]!.id;
  await db.insert(boxes).values({ lotId: lot, seqInLot: 1, shortCode: `KN${SFX}`, status: 'in_stock', currentWarehouseId: cn });
  batch = (await db.insert(batches).values({ code: `KN${SFX}`, originWarehouseId: cn, destWarehouseId: uz, status: 'in_transit', createdBy: user.boss! }).returning({ id: batches.id }))[0]!.id;
});
beforeEach(async () => {
  await db.execute(sql`DELETE FROM prixod_work WHERE receipt_id = ${receipt}::uuid`);
  await db.execute(sql`DELETE FROM receipt_ask_waits WHERE receipt_id = ${receipt}::uuid`);
  await db.delete(receiptQuestions).where(eq(receiptQuestions.receiptId, receipt));
  await db.update(boxes).set({ status: 'in_stock', currentWarehouseId: cn, currentBatchId: null }).where(eq(boxes.lotId, lot));
  await db.execute(sql`DELETE FROM prixod_day_sent WHERE day >= '2031-05-01' AND day < '2031-06-01'`);
});
afterAll(async () => {
  await db.execute(sql`DELETE FROM prixod_day_sent WHERE day >= '2031-05-01' AND day < '2031-06-01'`);
  await db.delete(notifications).where(like(sql`payload::text`, `%${SFX}%`));
  await db.delete(boxes).where(eq(boxes.lotId, lot));
  await db.delete(receiptLots).where(eq(receiptLots.id, lot));
  await db.delete(receipts).where(eq(receipts.id, receipt));
  await db.delete(batches).where(eq(batches.id, batch));
  await db.delete(clients).where(eq(clients.id, client));
  await db.update(users).set({ active: false }).where(inArray(users.id, Object.values(user)));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, [cn, uz]));
  await pgClient.end();
});

describe('one person’s day', () => {
  it('four questions on one prixod are ONE job: given the day it came, left the next, late from the third', async () => {
    await sync(0);
    await sync(0, 9);
    expect(figures(await mine(0))).toEqual({ given: 1, done: 0, left: 1, late: 0, waiting: 0 });
    expect(figures(await mine(1))).toEqual({ given: 0, done: 0, left: 1, late: 0, waiting: 0 });
    expect(figures(await mine(2))).toEqual({ given: 0, done: 0, left: 1, late: 1, waiting: 0 });
  });
  it('asked and unanswered by the client is waiting, not lateness — for a day, then he must ask again', async () => {
    await sync(0);
    await markAsked(receipt, ctx('seller'));
    await db.execute(sql`UPDATE receipt_ask_waits SET client_asked_at = ${day(3).toISOString()}::timestamptz WHERE receipt_id = ${receipt}::uuid`);
    await sync(3, 9);
    expect(figures(await mine(3))).toEqual({ given: 0, done: 0, left: 1, late: 0, waiting: 1 });
    await sync(5);
    expect(figures(await mine(5))).toMatchObject({ late: 1, waiting: 0 });
  });
  it('one answer of four is not done; the last one is, and then it is the VED’s', async () => {
    await sync(0);
    await answerQuestions(receipt, { goods: 'Krossovka', tax: 'no' }, ctx('seller'));
    await db.execute(sql`UPDATE prixod_work SET closed_at = ${day(1).toISOString()}::timestamptz WHERE receipt_id = ${receipt}::uuid AND closed_at IS NOT NULL`);
    expect(figures(await mine(1))).toMatchObject({ done: 0, left: 1 });
    await answerQuestions(receipt, { customs: 'ours', special: [] }, ctx('seller'));
    await db.execute(sql`UPDATE prixod_work SET closed_at = ${day(1).toISOString()}::timestamptz WHERE receipt_id = ${receipt}::uuid AND closed_at IS NOT NULL`);
    await at(1);
    expect(figures(await mine(1))).toMatchObject({ done: 1, left: 0, late: 0 });
    const ved = (await dayReport(iso(1))).people.filter((one) => one.owner === 'ved');
    expect(ved.reduce((n, one) => n + one.given, 0)).toBeGreaterThanOrEqual(1);
  });
});

describe('cargo that left China unfinished', () => {
  it('is named with what it still owed, and is nobody’s «done»', async () => {
    await sync(0);
    await db.update(boxes).set({ status: 'in_transit', currentWarehouseId: null, currentBatchId: batch }).where(eq(boxes.lotId, lot));
    await syncPrixodWork({ now: day(1) });
    const report = await dayReport(iso(1));
    const one = report.unfinished.find((row) => row.receiptId === receipt)!;
    expect([...one.steps].sort()).toEqual(['customs', 'goods', 'special', 'tax']);
    expect(await mine(1)).toBeUndefined();
    const text = dayText({ ...report, unfinished: [one] }, 'L');
    expect(text).toContain('Xitoydan chala jo‘nadi: 1 ta');
    expect(text).toContain(`KN${SFX}`);
  });
  it('the evening table goes out once a day', async () => {
    await sync(0);
    expect(await sendDayTable(day(1), [user.boss!])).toBe(1);
    expect(await sendDayTable(day(1, 9), [user.boss!])).toBe(0);
    const [note] = await db.select({ payload: notifications.payload }).from(notifications).where(eq(notifications.userId, user.boss!));
    expect(String((note!.payload as { text: string }).text)).toContain('Bugungi ish, 11.05');
  });
});

describe('the morning list of the office', () => {
  const row = (over: Partial<QuestionRow>) =>
    ({ receiptId: receipt, number: 'N', code: 'GS5', receivedAt: day(0), owed: [{ owner: 'ved', step: 'tarkib' }], turn: 'ved', vedId: 'v', late: 0, ...over }) as QuestionRow;
  it('the VED hears his own, the logist the refunds, the owner what has no VED', () => {
    const who = (r: QuestionRow) => [...officeLists([r], { logists: ['l'], owners: ['o'] }).keys()];
    expect(who(row({}))).toEqual(['v']);
    expect(who(row({ vedId: null }))).toEqual(['o']);
    expect(who(row({ owed: [{ owner: 'logist', step: 'refund' }], turn: 'logist' }))).toEqual(['l']);
    expect(who(row({ owed: [{ owner: 'ask', step: 'tax' }], turn: 'ask' }))).toEqual([]);
    expect(officeText([row({ late: 2 })], 'v')).toContain('tarkib · 2 kun kechikdi');
  });
  it('reads the same rows the card does', async () => {
    const [one] = await questionRows({ receiptIds: [receipt], now: day(0) });
    expect(one!.askedAt).toBeNull();
    expect(one!.since).toBeInstanceOf(Date);
  });
});
