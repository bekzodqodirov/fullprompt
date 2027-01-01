import 'dotenv/config';
import { createHmac, randomUUID } from 'node:crypto';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/platform/jobs/boss', async (original) => ({
  ...(await original<typeof import('@/modules/platform/jobs/boss')>()),
  enqueue: vi.fn(async () => null),
}));

import { POST as answerRoute } from '@/app/api/cabinet/prixod/route';
import { POST as invoiceRoute } from '@/app/api/cabinet/invoice/route';
import { db, pgClient } from '@/modules/platform/db/client';
import { attachments, boxes, clientNotices, clients, clientTelegramLinks, lotClientConfirms, notifications, receiptClientInvoice, receiptClientSays, receiptLots, receiptQuestions, receipts, roles, telegramLinks, userRoles, users, userWarehouses, warehouses } from '@/modules/platform/db/schema';
import { purgeAttachment } from '@/modules/platform/files/service';
import { __resetBacklog } from '@/modules/platform/telegram/backlog';
import { htmlToPlain } from '@/modules/platform/telegram/format';
import { __resetLifecycle } from '@/modules/platform/telegram/lifecycle';
import { __resetPresses } from '@/modules/platform/telegram/press';
import { __forgetWaitMemory, flushWaitWrites, setDurableWaits } from '@/modules/platform/telegram/waits';
import { cabinetPrixods } from '@/modules/wms/client-cabinet/prixods';
import { sendDueArrivalNotices } from '@/modules/wms/notices/arrival-jobs';
import { claimInvoiceReminders, clientSides } from '@/modules/wms/receipts/client-side';
import { questionRows } from '@/modules/wms/receipts/questions';
import { botHarness, tg, type BotHarness } from '../fixtures/bot-harness';

/** The client's side of a prixod (0183, docs/PRIXOD-TARTIBI.md part 4): he says, a colleague confirms, nothing moves before that. */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const PREFIX = `93${String(Date.now()).slice(-6)}`;
const chat = { seller: Number(`${PREFIX}1`), keeper: Number(`${PREFIX}2`), mine: Number(`${PREFIX}3`), stranger: Number(`${PREFIX}4`) };
const user: Record<string, string> = {};
const client: Record<string, string> = {};
let receipt = '';
let cn = '';
let h: BotHarness;
let pressId = 70_000;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');

async function press(who: number, data: string) {
  const m = h.mark();
  await h.handle(tg.callback(who, (pressId += 1), data, { text: 'xabar' }));
  await h.settle();
  return h.since(m).api;
}
const toastOf = (calls: { method: string; payload: Record<string, unknown> }[]) => calls.find((c) => c.method === 'answerCallbackQuery')?.payload.text;
const side = async () => (await clientSides([receipt])).get(receipt)!;
const row = async () => (await questionRows({ receiptIds: [receipt], now: new Date() }))[0]!;
const queued = async (who: string) =>
  (await db.select({ payload: notifications.payload }).from(notifications).where(and(eq(notifications.userId, user[who]!), like(sql`payload::text`, `%${SFX}%`)))).map((n) => n.payload as Record<string, unknown>);
const files = (type: string) => db.select({ id: attachments.id, name: attachments.fileName }).from(attachments).where(and(eq(attachments.entityType, type), eq(attachments.entityId, receipt)));
const send = async (fileId: string, name: string, mime = 'application/pdf', who = chat.mine) => {
  h.serveFile(fileId, PDF);
  const m = h.mark();
  await h.handle(tg.document(who, fileId, { fileName: name, mime }));
  await h.settle();
  return h.since(m);
};
function signed(userId: number): string {
  const fields: Record<string, string> = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: userId, first_name: 'X' }) };
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(process.env.TELEGRAM_BOT_TOKEN!).digest();
  return new URLSearchParams({ ...fields, hash: createHmac('sha256', secret).update(check).digest('hex') }).toString();
}
const post = (who: number, body: unknown) =>
  answerRoute(new Request('http://x/api/cabinet/prixod', { method: 'POST', headers: { 'x-telegram-init-data': signed(who) }, body: JSON.stringify(body) }));

beforeAll(async () => {
  cn = (await db.insert(warehouses).values({ code: `CS${SFX.slice(0, 4)}`, name: `cs ${SFX}`, country: 'CN', type: 'origin', timezone: 'Asia/Shanghai', batchPrefix: `CS${SFX.slice(0, 4)}` }).returning({ id: warehouses.id }))[0]!.id;
  for (const [key, role] of [['seller', 'sales_manager'], ['keeper', 'warehouse_operator']] as const) {
    user[key] = (await db.insert(users).values({ fullName: `CS ${key} ${SFX}`, phone: `+99875${Math.floor(Math.random() * 1e7).toString().padStart(7, '0')}`, passwordHash: 'x' }).returning({ id: users.id }))[0]!.id;
    const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, role));
    await db.insert(userRoles).values({ userId: user[key]!, roleId: r!.id });
    await db.insert(telegramLinks).values({ userId: user[key]!, telegramChatId: BigInt(chat[key]), status: 'linked', linkedAt: new Date() });
  }
  await db.insert(userWarehouses).values({ userId: user.keeper!, warehouseId: cn });
  for (const key of ['mine', 'stranger'] as const) {
    client[key] = (await db.insert(clients).values({ clientCode: `CS${key[0]!.toUpperCase()}${SFX}`, name: `CS ${key} ${SFX}`, locale: 'uz', salesManagerId: user.seller! }).returning({ id: clients.id }))[0]!.id;
    await db.insert(clientTelegramLinks).values({ clientId: client[key]!, telegramChatId: BigInt(chat[key]), status: 'linked', linkedAt: new Date() });
  }
  receipt = (await db.insert(receipts).values({ number: `CS-${SFX}`, warehouseId: cn, clientId: client.mine!, status: 'confirmed', createdBy: user.seller!, confirmedAt: new Date(), confirmedBy: user.seller!, receivedAt: new Date('2027-02-06T05:00:00Z'), salesManagerId: user.seller! }).returning({ id: receipts.id }))[0]!.id;
  const [l] = await db.insert(receiptLots).values({ receiptId: receipt, seq: 1, letter: 'A', cycleNo: 1, productNameZh: '货', productNameRu: 'Yuk', boxCount: 1, dimsMode: 'mixed', totalWeightKg: '20', totalVolumeM3: '0.2' }).returning({ id: receiptLots.id });
  await db.insert(boxes).values({ lotId: l!.id, seqInLot: 1, shortCode: `CS${SFX}`, status: 'in_stock', currentWarehouseId: cn });
  h = botHarness();
});

const wipe = async () => {
  for (const type of ['client_invoice', 'client_invoice_offer', 'receipt']) for (const one of await files(type)) await purgeAttachment(one.id);
  await db.delete(receiptClientSays).where(eq(receiptClientSays.receiptId, receipt));
  await db.delete(receiptQuestions).where(eq(receiptQuestions.receiptId, receipt));
  await db.delete(receiptClientInvoice).where(eq(receiptClientInvoice.receiptId, receipt));
  await db.update(receipts).set({ customsByClient: null }).where(eq(receipts.id, receipt));
  await db.delete(clientNotices).where(eq(clientNotices.refId, receipt));
  await db.execute(sql`DELETE FROM lot_client_confirms WHERE lot_id IN (SELECT id FROM receipt_lots WHERE receipt_id = ${receipt}::uuid)`);
  await db.delete(notifications).where(like(sql`payload::text`, `%${SFX}%`));
};
beforeEach(async () => {
  __resetLifecycle();
  __forgetWaitMemory();
  __resetPresses();
  __resetBacklog();
  await wipe();
});
afterAll(async () => {
  await flushWaitWrites();
  setDurableWaits(false);
  h.restore();
  await wipe();
  await db.execute(sql`DELETE FROM telegram_chat_waits WHERE chat_id::text LIKE ${`${PREFIX}%`}`);
  const lots = db.select({ id: receiptLots.id }).from(receiptLots).where(eq(receiptLots.receiptId, receipt));
  await db.delete(lotClientConfirms).where(inArray(lotClientConfirms.lotId, lots));
  await db.delete(boxes).where(inArray(boxes.lotId, lots));
  await db.delete(receiptLots).where(eq(receiptLots.receiptId, receipt));
  await db.delete(receipts).where(eq(receipts.id, receipt));
  await db.delete(clientTelegramLinks).where(inArray(clientTelegramLinks.clientId, Object.values(client)));
  await db.delete(clients).where(inArray(clients.id, Object.values(client)));
  await db.delete(telegramLinks).where(inArray(telegramLinks.userId, Object.values(user)));
  await db.update(users).set({ active: false }).where(inArray(users.id, Object.values(user)));
  await db.update(warehouses).set({ active: false }).where(eq(warehouses.id, cn));
  await pgClient.end();
});

describe('who clears customs', () => {
  it('the client’s choice waits for his seller: the prixod answers «so‘ralmagan» until the seller presses once', async () => {
    expect(toastOf(await press(chat.mine, `yq:o:${receipt}`))).toContain('Rahmat');
    expect(await side()).toMatchObject({ customs: null, said: 'ours' });
    expect((await row()).answers.customs).toBeNull();
    const [note] = await queued('seller');
    expect(note).toMatchObject({ receiptId: receipt, clientSaid: 'ours' });
    await press(chat.seller, `pq:cu:${receipt}`);
    expect((await row()).answers.customs).toBe('ours');
    expect(await side()).toMatchObject({ customs: 'ours', said: null });
  });
  it('he may change his mind until then, and not after: the answer then is the office’s', async () => {
    await press(chat.mine, `yq:o:${receipt}`);
    await press(chat.mine, `yq:c:${receipt}`);
    expect((await side()).said).toBe('client');
    await press(chat.seller, `pq:cu:${receipt}`);
    expect(toastOf(await press(chat.mine, `yq:c:${receipt}`))).toContain('javob bor');
    expect(await side()).toMatchObject({ customs: 'ours', said: null });
  });
  it('another client’s chat changes nothing and learns nothing', async () => {
    expect(toastOf(await press(chat.stranger, `yq:o:${receipt}`))).toContain('eskirgan');
    expect((await side()).said).toBeNull();
    const refused = await post(chat.stranger, { kind: 'customs', receiptId: receipt, customs: 'ours' });
    expect(await refused.json()).toEqual({ outcome: 'unknown' });
  });
});

describe('his invoice', () => {
  it('«O‘zim qilaman» asks for it at once; the file reaches the seller and is the invoice only after his press', async () => {
    const asked = await press(chat.mine, `yq:c:${receipt}`);
    expect(asked.some((c) => c.method === 'sendMessage' && String(c.payload.text).includes(`CS-${SFX}`))).toBe(true);
    await send(`f1${SFX}`, 'invoys.pdf');
    expect(await files('client_invoice_offer')).toHaveLength(1);
    expect(await side()).toMatchObject({ invoice: 'checking', customs: null });
    const note = (await queued('seller')).find((one) => one.invoiceOffer === true)!;
    expect(note.forwardFrom).toMatchObject({ chatId: chat.mine });
    await press(chat.seller, `pq:ia:${receipt}`);
    expect(await side()).toMatchObject({ invoice: 'given', customs: 'client', offers: 0 });
    expect(await files('client_invoice')).toHaveLength(1);
    expect((await row()).owed.map((one) => one.step)).not.toContain('invoice');
  });
  it('a file that is no invoice goes back: it is removed and the client is asked again', async () => {
    await press(chat.mine, `yq:c:${receipt}`);
    await send(`f2${SFX}`, 'rasm.pdf');
    await press(chat.seller, `pq:ix:${receipt}`);
    expect(await files('client_invoice_offer')).toHaveLength(0);
    const m = h.mark();
    await sendDueArrivalNotices(new Date());
    const mine = h.since(m).sent.filter((c) => Number(c.body.chat_id) === chat.mine).map((c) => htmlToPlain(String(c.body.text ?? '')));
    expect(mine.some((text) => text.includes('qayta yuboring'))).toBe(true);
  });
  it('a program is refused in words, and nothing is stored', async () => {
    await press(chat.mine, `yq:i:${receipt}`);
    const out = await send(`f3${SFX}`, 'invoys.exe', 'application/octet-stream');
    expect(JSON.stringify(out.api)).toContain('PDF, Excel');
    expect(await files('client_invoice_offer')).toHaveLength(0);
  });
  it('a file nobody asked for is not an invoice: it goes to his manager as before', async () => {
    await send(`f4${SFX}`, 'boshqa.pdf');
    expect(await files('client_invoice_offer')).toHaveLength(0);
  });
  it('a colleague with no right to the prixod cannot take it', async () => {
    await press(chat.mine, `yq:c:${receipt}`);
    await send(`f5${SFX}`, 'invoys.pdf');
    await press(chat.keeper, `pq:ia:${receipt}`);
    expect(await files('client_invoice_offer')).toHaveLength(1);
  });
});

describe('«yukingiz qabul qilindi»', () => {
  it('asks who clears customs under the cargo, above his ✅ / ❌; once answered «pod klyuch» it says so and asks nothing', async () => {
    const push = async () => {
      await db.delete(clientNotices).where(eq(clientNotices.refId, receipt));
      await db.insert(clientNotices).values({ clientId: client.mine!, kind: 'received_cn', refType: 'receipt', refId: receipt, sendAfter: new Date('2001-01-01T00:00:00Z'), staffNotifiedAt: new Date() });
      const m = h.mark();
      await sendDueArrivalNotices(new Date());
      const call = h.since(m).sent.find((c) => Number(c.body.chat_id) === chat.mine)!;
      const markup = (typeof call.body.reply_markup === 'string' ? JSON.parse(call.body.reply_markup) : call.body.reply_markup) as { inline_keyboard: { callback_data?: string }[][] };
      return { text: htmlToPlain(String(call.body.text ?? call.body.caption ?? '')), data: markup.inline_keyboard.flat().map((b) => b.callback_data ?? '').filter((d) => /^y[qt]:/.test(d)).map((d) => d.slice(0, 4)) };
    };
    const first = await push();
    expect(first.text).toContain('Rastamojkani kim qiladi?');
    expect(first.data).toEqual(['yq:o', 'yq:c', 'yt:1', 'yt:0']);
    await press(chat.seller, `pq:cu:${receipt}`);
    const second = await push();
    expect(second.text).toContain('pod klyuch, biz qilamiz');
    expect(second.text).not.toMatch(/invoys/i);
    expect(second.data).toEqual(['yt:1', 'yt:0']);
    await press(chat.seller, `pq:cc:${receipt}`);
    const third = await push();
    expect(third.text).toContain('hali berilmagan');
    expect(third.data).toEqual(['yq:i', 'yt:1', 'yt:0']);
  });
});

describe('the reminders', () => {
  const day = (n: number, hour = 7) => new Date(Date.UTC(2027, 1, 6 + n, hour));
  const kinds = async () => (await db.select({ kind: clientNotices.kind }).from(clientNotices).where(eq(clientNotices.refId, receipt))).map((n) => n.kind).sort();
  const marked = () => db.insert(receiptClientInvoice).values({ receiptId: receipt, setBy: user.seller!, setAt: new Date('2027-02-06T06:00:00Z') });
  it('one after a day, one after three, never at night, never twice', async () => {
    await marked();
    await claimInvoiceReminders(day(0), [receipt]);
    expect(await kinds()).toEqual([]);
    await claimInvoiceReminders(day(1, 20), [receipt]);
    expect(await kinds()).toEqual([]);
    await claimInvoiceReminders(day(1), [receipt]);
    await claimInvoiceReminders(day(2), [receipt]);
    expect(await kinds()).toEqual(['invoice_1']);
    await claimInvoiceReminders(day(3), [receipt]);
    await claimInvoiceReminders(day(9), [receipt]);
    expect(await kinds()).toEqual(['invoice_1', 'invoice_3']);
  });
  it('first seen after three days it is one message, not two; and none once a file is here', async () => {
    await marked();
    await claimInvoiceReminders(day(5), [receipt]);
    expect(await kinds()).toEqual(['invoice_3']);
    await db.delete(clientNotices).where(eq(clientNotices.refId, receipt));
    await db.insert(attachments).values({ entityType: 'client_invoice_offer', entityId: receipt, kind: 'file', fileName: 'i.pdf', contentType: 'application/pdf', sizeBytes: 1, storageKey: `none/${SFX}`, uploadedBy: user.seller! });
    await claimInvoiceReminders(day(5), [receipt]);
    expect(await kinds()).toEqual([]);
  });
});

describe('the cabinet', () => {
  it('prints the same question with the same tag; «xato bor» sends the keepers to weigh and holds the prixod', async () => {
    const [mine] = (await cabinetPrixods([client.mine!])).get(client.mine!)!;
    expect(mine).toMatchObject({ number: `CS-${SFX}`, customs: null, mayChoose: true, invoice: null, check: { state: 'ask' } });
    // Nothing of ours crosses to his phone.
    expect(Object.keys(mine!).sort()).toEqual(['check', 'customs', 'invoice', 'lots', 'mayChoose', 'maySend', 'number', 'receiptId', 'said', 'warehouse']);
    const res = await post(chat.mine, { kind: 'check', receiptId: receipt, verdict: 'no', tag: (mine!.check as { tag: string }).tag });
    expect(await res.json()).toEqual({ outcome: 'recorded' });
    expect((await queued('keeper')).some((one) => String(one.text).includes('qayta torting'))).toBe(true);
    expect((await row()).owed).toContainEqual({ owner: 'logist', step: 'objection' });
    expect((await cabinetPrixods([client.mine!])).get(client.mine!)![0]!.check).toEqual({ state: 'no' });
  });
  it('the upload is an offer too; an unsigned request and another client’s are refused', async () => {
    await post(chat.mine, { kind: 'customs', receiptId: receipt, customs: 'client' });
    const upload = (init: string, name: string) => {
      const form = new FormData();
      form.set('receiptId', receipt);
      form.set('file', new File([new Uint8Array(PDF)], name, { type: 'application/pdf' }));
      return invoiceRoute(new Request('http://x/api/cabinet/invoice', { method: 'POST', headers: { 'x-telegram-init-data': init }, body: form }));
    };
    expect((await upload('', 'a.pdf')).status).toBe(401);
    expect((await upload(signed(chat.stranger), 'a.pdf')).status).toBe(409);
    expect((await upload(signed(chat.mine), 'a.exe')).status).toBe(409);
    expect(await files('client_invoice_offer')).toHaveLength(0);
    expect((await upload(signed(chat.mine), 'a.pdf')).status).toBe(200);
    expect((await side()).invoice).toBe('checking');
  });
});
