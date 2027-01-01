import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => null),
}));

import { db, pgClient } from '@/modules/platform/db/client';
import { boxes, clients, notifications, receiptLots, receiptQuestions, receipts, roles, telegramLinks, userRoles, users, warehouses } from '@/modules/platform/db/schema';
import { __resetBacklog } from '@/modules/platform/telegram/backlog';
import { __resetLifecycle } from '@/modules/platform/telegram/lifecycle';
import { __resetPresses } from '@/modules/platform/telegram/press';
import { __forgetWaitMemory, flushWaitWrites, hydrateWaits, setDurableWaits } from '@/modules/platform/telegram/waits';
import { askClerksOnReceipt, sweepReceiptAskMorning } from '@/modules/wms/receipts/ask-morning';
import { questionRows } from '@/modules/wms/receipts/questions';
import { botHarness, tg, type BotHarness } from '../fixtures/bot-harness';

/** A prixod's four questions through the whole handler chain (0182): the press, the typed goods, the doors, the morning. */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const PREFIX = `94${String(Date.now()).slice(-6)}`;
const chat = { seller: Number(`${PREFIX}1`), other: Number(`${PREFIX}2`), clerk: Number(`${PREFIX}3`), boss: Number(`${PREFIX}4`) };
const user: Record<string, string> = {};
const client: Record<string, string> = {};
const receipt: Record<string, string> = {};
let h: BotHarness;
let cn = '';
let pressId = 50_000;

const standing = async (key: string) => (await questionRows({ receiptIds: [receipt[key]!], now: new Date() }))[0]!;
async function press(who: number, data: string) {
  const m = h.mark();
  await h.handle(tg.callback(who, (pressId += 1), data, { text: 'card' }));
  await h.settle();
  return h.since(m).api;
}
const texts = (calls: { method: string; payload: Record<string, unknown> }[], method: string) => calls.filter((c) => c.method === method).map((c) => String(c.payload.text));

beforeAll(async () => {
  for (const [key, role] of [['seller', 'sales_manager'], ['other', 'sales_manager'], ['clerk', 'info_clerk'], ['boss', 'super_admin']] as const) {
    const [u] = await db.insert(users).values({ fullName: `Ask ${key} ${SFX}`, phone: `+99876${Math.floor(Math.random() * 1e7).toString().padStart(7, '0')}`, passwordHash: 'x' }).returning({ id: users.id });
    user[key] = u!.id;
    const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, role));
    await db.insert(userRoles).values({ userId: u!.id, roleId: r!.id });
    await db.insert(telegramLinks).values({ userId: u!.id, telegramChatId: BigInt(chat[key]), status: 'linked', linkedAt: new Date() });
  }
  cn = (await db.insert(warehouses).values({ code: `AK${SFX.slice(0, 4)}`, name: `ask ${SFX}`, country: 'CN', type: 'origin', timezone: 'Asia/Shanghai', batchPrefix: `AK${SFX.slice(0, 4)}` }).returning({ id: warehouses.id }))[0]!.id;
  for (const key of ['seller', 'boss'] as const) {
    client[key] = (await db.insert(clients).values({ clientCode: `AK${key[0]!.toUpperCase()}${SFX}`, name: `Ask ${key} ${SFX}`, salesManagerId: user[key]! }).returning({ id: clients.id }))[0]!.id;
    const [r] = await db.insert(receipts).values({ number: `AK-${SFX}-${key}`, warehouseId: cn, clientId: client[key]!, status: 'confirmed', createdBy: user.boss!, confirmedAt: new Date(), confirmedBy: user.boss!, receivedAt: new Date() }).returning({ id: receipts.id });
    receipt[key] = r!.id;
    const [l] = await db.insert(receiptLots).values({ receiptId: r!.id, seq: 1, letter: 'A', cycleNo: 1, productNameZh: '货', productNameRu: 'Yuk', boxCount: 1, dimsMode: 'mixed', totalWeightKg: '20', totalVolumeM3: '0.2' }).returning({ id: receiptLots.id });
    await db.insert(boxes).values({ lotId: l!.id, seqInLot: 1, shortCode: `AK${SFX}${key[0]}`, status: 'in_stock', currentWarehouseId: cn });
  }
  h = botHarness();
});

beforeEach(async () => {
  __resetLifecycle();
  __forgetWaitMemory();
  __resetPresses();
  __resetBacklog();
  await db.delete(receiptQuestions).where(inArray(receiptQuestions.receiptId, Object.values(receipt)));
  await db.delete(notifications).where(like(sql`payload::text`, `%${SFX}%`));
});

afterAll(async () => {
  await flushWaitWrites();
  setDurableWaits(false);
  h.restore();
  await db.execute(sql`DELETE FROM telegram_chat_waits WHERE chat_id::text LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM receipt_ask_daily WHERE user_id IN (${sql.join(Object.values(user).map((id) => sql`${id}::uuid`), sql`, `)})`);
  await db.delete(notifications).where(like(sql`payload::text`, `%${SFX}%`));
  const mine = Object.values(receipt);
  const lots = (await db.select({ id: receiptLots.id }).from(receiptLots).where(inArray(receiptLots.receiptId, mine))).map((l) => l.id);
  await db.delete(boxes).where(inArray(boxes.lotId, lots));
  await db.delete(receiptLots).where(inArray(receiptLots.id, lots));
  await db.delete(receipts).where(inArray(receipts.id, mine));
  await db.delete(clients).where(inArray(clients.id, Object.values(client)));
  await db.update(warehouses).set({ active: false }).where(eq(warehouses.id, cn));
  const people = Object.values(user);
  await db.update(telegramLinks).set({ status: 'revoked' }).where(inArray(telegramLinks.userId, people));
  await db.delete(userRoles).where(inArray(userRoles.userId, people));
  await db.update(users).set({ active: false }).where(inArray(users.id, people));
  await pgClient.end();
});

describe('the seller answers from Telegram', () => {
  it('opens the card, presses the three, types the goods, and the turn passes to the VED', async () => {
    const id = receipt.seller!;
    const [card] = texts(await press(chat.seller, `pq:o:${id}`), 'sendMessage');
    expect(card).toContain(`AKS${SFX}`);
    expect(card!.match(/so‘ralmagan/g)).toHaveLength(4);

    const edited = texts(await press(chat.seller, `pq:cu:${id}`), 'editMessageText');
    expect(edited[0]).toContain('pod klyuch, biz qilamiz');
    await press(chat.seller, `pq:tn:${id}`);
    await press(chat.seller, `pq:sb:${id}`);
    // The same press delivered twice after a restart: battery stays battery.
    __resetPresses();
    await press(chat.seller, `pq:sb:${id}`);
    expect((await standing('seller')).answers).toEqual({ goods: null, customs: 'ours', tax: 'no', special: ['battery'] });
    // Taken back is «not asked» again, and «none of them» is its own answer.
    await press(chat.seller, `pq:xb:${id}`);
    expect((await standing('seller')).answers.special).toBeNull();
    await press(chat.seller, `pq:s0:${id}`);
    expect((await standing('seller')).answers.special).toEqual([]);

    const prompt = (await press(chat.seller, `pq:g:${id}`)).find((c) => c.method === 'sendMessage')!;
    const m = h.mark();
    await h.handle(tg.text(chat.seller, 'Sichqoncha 50 ta, klaviatura 50 ta', { messageId: prompt.messageId! + 1 }));
    await h.settle();
    expect(texts(h.since(m).api, 'sendMessage').at(-1)).toContain('Hamma savolga javob bor');
    expect(await standing('seller')).toMatchObject({ turn: 'ved', answers: { goods: 'Sichqoncha 50 ta, klaviatura 50 ta' } });
  });

  it('the prompt outlives a restart of the bot', async () => {
    setDurableWaits(true);
    const prompt = (await press(chat.seller, `pq:g:${receipt.seller!}`)).find((c) => c.method === 'sendMessage')!;
    await flushWaitWrites();
    __forgetWaitMemory();
    await hydrateWaits();
    await h.handle(tg.text(chat.seller, 'Krossovka 200 juft', { messageId: prompt.messageId! + 1 }));
    await h.settle();
    setDurableWaits(false);
    expect((await standing('seller')).answers.goods).toBe('Krossovka 200 juft');
  });

  it('a colleague’s prixod is refused, and nothing is written', async () => {
    const calls = await press(chat.other, `pq:ty:${receipt.seller!}`);
    expect(calls.filter((c) => c.method === 'answerCallbackQuery').map((c) => String(c.payload.text))).toEqual(['Bu prixodga javob yozish sizga ochiq emas.']);
    expect((await standing('seller')).answers.tax).toBeNull();
  });
});

describe('who is told', () => {
  const mail = async () => (await db.select().from(notifications).where(like(sql`payload::text`, `%${SFX}%`))).filter((n) => n.channel === 'telegram');

  it('the malumotchi at once about a client on the owner’s account, and nobody about a seller’s own', async () => {
    await askClerksOnReceipt({ payload: { receiptId: receipt.boss } });
    await askClerksOnReceipt({ payload: { receiptId: receipt.seller } });
    const got = (await mail()).filter((n) => n.userId === user.clerk);
    expect(got).toHaveLength(1);
    expect(got[0]!.payload).toMatchObject({ receiptId: receipt.boss, ask: true });
  });

  it('once a morning: the seller the next day, then the malumotchi, then the owner', async () => {
    const mine = { receiptIds: [receipt.seller!], userIds: Object.values(user) };
    await db.update(receipts).set({ receivedAt: new Date(Date.now() + 86_400_000) }).where(eq(receipts.id, receipt.seller!));
    const day = (n: number) => new Date(Date.now() + n * 86_400_000);
    const heard = async (n: number) => {
      await db.delete(notifications).where(like(sql`payload::text`, `%${SFX}%`));
      await sweepReceiptAskMorning({ ...mine, asOf: day(n) });
      await sweepReceiptAskMorning({ ...mine, asOf: day(n) });
      return (await mail()).map((one) => Object.keys(user).find((key) => user[key] === one.userId)).sort();
    };
    expect(await heard(1)).toEqual([]);
    expect(await heard(2)).toEqual(['seller']);
    expect(await heard(3)).toEqual(['clerk', 'seller']);
    expect(await heard(4)).toEqual(['boss', 'clerk', 'seller']);
  });
});
