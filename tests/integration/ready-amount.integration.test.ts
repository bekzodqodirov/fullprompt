import 'dotenv/config';
import { and, eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db, pgClient } from '@/modules/platform/db/client';
import {
  attachments,
  boxes,
  clientNotices,
  clients,
  clientTelegramLinks,
  clientTransactions,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { getSetting, setSetting } from '@/modules/platform/settings/service';
import { htmlToPlain } from '@/modules/platform/telegram/format';
import { __setTelegramTransport } from '@/modules/platform/telegram/send';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { addTransaction, voidTransaction } from '@/modules/wms/finance/service';
import { NOTICE_ARRIVED } from '@/modules/wms/notices/arrival';
import { sendDueArrivalNotices } from '@/modules/wms/notices/arrival-jobs';
import { NOTICE_READY_AMOUNT } from '@/modules/wms/notices/ready-amount';
import { recordVerdict, submitPlan } from '@/modules/wms/planning/service';
import { confirmReceipt } from '@/modules/wms/receipts/service';
import { departBatch, ingestLoadScans } from '@/modules/wms/scanning/service';
import { finishUnload, ingestUnloadScans } from '@/modules/wms/scanning/unload';
import { issueBoxes } from '../fixtures/issue';

/**
 * «💳 To'lov» once per truck (docs/ai-toliq/qurish/STAGE-4-6.md §6.4 P3),
 * through the real sweep with the Bot API swapped for a recorder.
 *
 * Every message is read off the wire by the literal sentence, never through
 * the labels the code itself prints.
 */
const S = String(Date.now()).slice(-6);
const BASE = new Date(Date.now() - 2 * 86_400_000);
/** 11:00 in Tashkent two days ago: only the rows this file moves to 2001 are due on it. */
const DAY = new Date(Date.UTC(BASE.getUTCFullYear(), BASE.getUTCMonth(), BASE.getUTCDate(), 6));
let seq = 0;
const newChat = () => 7_800_000_000 + Number(S) * 10 + seq++;

let actorId: string;
let cnId: string;
let uzId: string;
const madeClients: string[] = [];
const ctx = () => ({ actorId });
let calls: { chatId: number; text: string }[] = [];
/** Something that happens while a message to this chat is on its way. */
let duringSend: { chat: number; run: () => Promise<unknown> } | null = null;
let savedSetting: boolean;
const savedToken = process.env.TELEGRAM_BOT_TOKEN;

async function ensureWarehouse(code: string, country: string, type: string) {
  const existing = await db.query.warehouses.findFirst({ where: eq(warehouses.code, code) });
  if (existing) return existing.id;
  const [row] = await db
    .insert(warehouses)
    .values({ code, name: `RA ${code}`, country, type, timezone: country === 'CN' ? 'Asia/Shanghai' : 'Asia/Tashkent', batchPrefix: code })
    .returning();
  return row!.id;
}

async function makeClient(chat: number | null) {
  const [c] = await db
    .insert(clients)
    .values({ clientCode: `RA${S}${seq++}`.slice(0, 10), name: 'RA client', locale: 'uz' })
    .returning();
  madeClients.push(c!.id);
  if (chat !== null) {
    await db
      .insert(clientTelegramLinks)
      .values({ clientId: c!.id, telegramChatId: BigInt(chat), status: 'linked', linkedAt: new Date() });
  }
  return c!;
}

const scan = (batchId: string, code: string) => ({
  clientEventUuid: uuidv4(),
  batchId,
  code,
  method: 'qr' as const,
  scannedAt: new Date().toISOString(),
});

/** A departed truck to Tashkent with `n` of this client's cartons aboard. */
async function truckFor(clientId: string, n = 1) {
  const lotId = uuidv4();
  await db.insert(attachments).values({
    entityType: 'receipt_lot',
    entityId: lotId,
    kind: 'photo',
    storageKey: `ra-test/${lotId}.jpg`,
    fileName: 'x.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1,
    uploadedBy: actorId,
  });
  await confirmReceipt(
    {
      receiptId: uuidv4(),
      warehouseId: cnId,
      clientId,
      unclaimedMarking: '',
      lots: [
        {
          id: lotId,
          productNameZh: '手机壳',
          productNameRu: 'Чехлы',
          boxCount: n,
          dimsMode: 'uniform',
          boxLengthCm: 30,
          boxWidthCm: 30,
          boxHeightCm: 30,
          boxWeightKg: 5,
        },
      ],
      extraCosts: [],
    },
    ctx(),
  );
  const cartons = (await db.select().from(boxes).where(eq(boxes.lotId, lotId))).sort((a, b) => a.seqInLot - b.seqInLot);
  const sub = await submitPlan(
    { originWarehouseId: cnId, destWarehouseId: uzId, lines: [{ lotId, boxCount: n }] },
    ctx(),
  );
  const { batch } = await recordVerdict({ versionId: sub.version.id, verdict: 'approved' }, ctx());
  const batchId = batch!.id;
  for (const box of cartons) await ingestLoadScans([{ ...scan(batchId, box.shortCode), addedOnSpot: false }], ctx());
  await departBatch(batchId, ctx());
  return {
    batchId,
    code: batch!.code,
    cartons,
    land: async (...at: number[]) => {
      for (const i of at) await ingestUnloadScans([scan(batchId, cartons[i]!.shortCode)], ctx());
    },
  };
}

const price = (clientId: string, batchId: string, amount: number) =>
  addTransaction({ clientId, type: 'charge', amount, currency: 'USD', txDate: tashkentDay(), batchId }, ctx());

async function noticeOf(clientId: string, batchId: string, kind: string) {
  const [row] = await db
    .select()
    .from(clientNotices)
    .where(and(eq(clientNotices.clientId, clientId), eq(clientNotices.kind, kind), eq(clientNotices.refId, batchId)));
  return row;
}

/** One sweep with this notice first in the queue; the texts its chat received. */
async function sweep(clientId: string, batchId: string, kind: string, chat: number) {
  const row = await noticeOf(clientId, batchId, kind);
  await db.update(clientNotices).set({ sendAfter: new Date(Date.UTC(2001, 0, 1)) }).where(eq(clientNotices.id, row!.id));
  calls = [];
  await sendDueArrivalNotices(DAY);
  return calls.filter((c) => c.chatId === chat).map((c) => c.text);
}

beforeAll(async () => {
  actorId = (await db.select().from(users).orderBy(users.createdAt).limit(1))[0]!.id;
  cnId = await ensureWarehouse('RACN1', 'CN', 'origin');
  uzId = await ensureWarehouse('RAUZ1', 'UZ', 'distribution');
  savedSetting = await getSetting('client_ready_amount');
  process.env.TELEGRAM_BOT_TOKEN = 'TEST:TOKEN';
  __setTelegramTransport(async (_url, init) => {
    const fields =
      init.body instanceof FormData
        ? Object.fromEntries([...init.body.entries()].filter(([, v]) => typeof v === 'string'))
        : (JSON.parse(String(init.body)) as Record<string, unknown>);
    const chatId = Number(fields.chat_id);
    calls.push({ chatId, text: htmlToPlain(String(fields.caption ?? fields.text ?? '')) });
    if (duringSend?.chat === chatId) {
      const { run } = duringSend;
      duringSend = null;
      await run();
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1000 + calls.length } }), { status: 200 });
  });
});

beforeEach(async () => {
  duringSend = null;
  await setSetting('client_ready_amount', true, null);
});

afterAll(async () => {
  __setTelegramTransport(null);
  if (savedToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = savedToken;
  await setSetting('client_ready_amount', savedSetting, null);
  if (madeClients.length) {
    await db.delete(clientNotices).where(inArray(clientNotices.clientId, madeClients));
    await db.update(clientTelegramLinks).set({ status: 'revoked' }).where(inArray(clientTelegramLinks.clientId, madeClients));
    await db
      .update(clientTransactions)
      .set({ voidedAt: new Date(), voidReason: 'ready-amount test' })
      .where(inArray(clientTransactions.clientId, madeClients));
  }
  await pgClient.end();
});

describe('the price was known before the arrival was told', () => {
  it('the arrival itself says the amount, and a second price says nothing more', async () => {
    const chat = newChat();
    const client = await makeClient(chat);
    const truck = await truckFor(client.id);
    await truck.land(0);
    await price(client.id, truck.batchId, 1250);
    // Landed and not told yet: the amount is the arrival's to say.
    expect(await noticeOf(client.id, truck.batchId, NOTICE_ARRIVED)).toMatchObject({ status: 'pending' });
    expect(await noticeOf(client.id, truck.batchId, NOTICE_READY_AMOUNT)).toBeUndefined();
    await finishUnload(truck.batchId, ctx());

    const texts = await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatch(/💳 To['ʻ‘]lov: \$1[ ,\u00a0\u202f]250/);
    expect(texts[0]).toContain(client.clientCode);
    expect(texts[0]).toContain('Toshkentda, yukni olishdan oldin');
    // His customers never read a truck's name.
    expect(texts[0]).not.toContain(truck.code);
    expect(await noticeOf(client.id, truck.batchId, NOTICE_READY_AMOUNT)).toMatchObject({ status: 'sent' });

    await price(client.id, truck.batchId, 90);
    expect(await noticeOf(client.id, truck.batchId, NOTICE_READY_AMOUNT)).toMatchObject({ status: 'sent' });
  });

  it('a second day of unloading tells the cargo again and not the money', async () => {
    const chat = newChat();
    const client = await makeClient(chat);
    const truck = await truckFor(client.id, 2);
    await price(client.id, truck.batchId, 300);
    await truck.land(0);
    expect((await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat))[0]).toContain('💳');

    await truck.land(1);
    const again = await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat);
    expect(again).toHaveLength(1);
    expect(again[0]).not.toContain('💳');
  });
});

describe('the price came after the arrival was told', () => {
  it('one message of its own, ten minutes later', async () => {
    const chat = newChat();
    const client = await makeClient(chat);
    const truck = await truckFor(client.id);
    await truck.land(0);
    await finishUnload(truck.batchId, ctx());
    expect((await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat))[0]).not.toContain('💳');

    const before = Date.now();
    await price(client.id, truck.batchId, 480);
    const row = await noticeOf(client.id, truck.batchId, NOTICE_READY_AMOUNT);
    expect(row).toMatchObject({ status: 'pending' });
    const wait = row!.sendAfter.getTime() - before;
    expect(wait).toBeGreaterThan(9 * 60_000);
    expect(wait).toBeLessThan(11 * 60_000);

    const texts = await sweep(client.id, truck.batchId, NOTICE_READY_AMOUNT, chat);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('$480');
    expect(texts[0]).not.toContain(truck.code);
  });

  it('a price written WHILE the arrival is on its way is not lost between the two', async () => {
    const chat = newChat();
    const client = await makeClient(chat);
    const truck = await truckFor(client.id);
    await truck.land(0);
    duringSend = { chat, run: () => price(client.id, truck.batchId, 210) };
    expect((await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat))[0]).not.toContain('💳');
    expect(await noticeOf(client.id, truck.batchId, NOTICE_READY_AMOUNT)).toMatchObject({ status: 'pending' });
  });

  it('a mistyped price voided in time is never said; the corrected one is', async () => {
    const chat = newChat();
    const client = await makeClient(chat);
    const truck = await truckFor(client.id);
    await truck.land(0);
    await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat);

    const wrong = await price(client.id, truck.batchId, 48000);
    await voidTransaction(wrong.id, 'xato', ctx(), { mayPickTill: true });
    expect(await sweep(client.id, truck.batchId, NOTICE_READY_AMOUNT, chat)).toEqual([]);
    expect(await noticeOf(client.id, truck.batchId, NOTICE_READY_AMOUNT)).toMatchObject({ status: 'skipped' });

    await price(client.id, truck.batchId, 480);
    const texts = await sweep(client.id, truck.batchId, NOTICE_READY_AMOUNT, chat);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('$480');
  });

  it('cargo already collected: «before you collect it» is not said', async () => {
    const chat = newChat();
    const client = await makeClient(chat);
    const truck = await truckFor(client.id);
    await truck.land(0);
    await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat);
    await price(client.id, truck.batchId, 75);
    await issueBoxes({ clientId: client.id, warehouseId: uzId, boxIds: [truck.cartons[0]!.id] }, ctx());
    expect(await sweep(client.id, truck.batchId, NOTICE_READY_AMOUNT, chat)).toEqual([]);
  });
});

describe('when nothing may be said', () => {
  it('the switch off: neither door speaks, and nothing is reserved', async () => {
    await setSetting('client_ready_amount', false, null);
    const chat = newChat();
    const client = await makeClient(chat);
    const truck = await truckFor(client.id);
    await price(client.id, truck.batchId, 640);
    await truck.land(0);
    const texts = await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat);
    expect(texts).toHaveLength(1);
    expect(texts[0]).not.toContain('💳');
    await price(client.id, truck.batchId, 10);
    expect(await noticeOf(client.id, truck.batchId, NOTICE_READY_AMOUNT)).toBeUndefined();
  });

  it('a client with no Telegram is reserved nothing', async () => {
    const client = await makeClient(null);
    const truck = await truckFor(client.id);
    await truck.land(0);
    await db
      .insert(clientNotices)
      .values({ clientId: client.id, kind: NOTICE_ARRIVED, refType: 'batch', refId: truck.batchId, status: 'sent', sendAfter: new Date() })
      .onConflictDoUpdate({
        target: [clientNotices.clientId, clientNotices.kind, clientNotices.refType, clientNotices.refId],
        set: { status: 'sent' },
      });
    await price(client.id, truck.batchId, 640);
    expect(await noticeOf(client.id, truck.batchId, NOTICE_READY_AMOUNT)).toBeUndefined();
  });

  it('an OLD debt beside cargo nobody has priced is not said as its bill', async () => {
    const chat = newChat();
    const client = await makeClient(chat);
    await addTransaction({ clientId: client.id, type: 'charge', amount: 50, currency: 'USD', txDate: tashkentDay() }, ctx());
    const truck = await truckFor(client.id);
    await truck.land(0);
    expect((await sweep(client.id, truck.batchId, NOTICE_ARRIVED, chat))[0]).not.toContain('💳');

    // The price arrives: the whole of what the counter will ask for, once.
    await price(client.id, truck.batchId, 400);
    const texts = await sweep(client.id, truck.batchId, NOTICE_READY_AMOUNT, chat);
    expect(texts[0]).toContain('$450');
  });
});
