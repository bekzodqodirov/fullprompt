import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import {
  attachments, auditLog, batches, boxes, clients, notifications, receiptClientInvoice, receiptLots, receipts, users, warehouses,
} from '@/modules/platform/db/schema';
import { decideAttachmentRead } from '@/modules/wms/attachments/access';
import { departQuestions } from '@/modules/wms/batches/depart-questions';
import { answered } from '@/modules/wms/batches/depart-questions-shape';
import { papersAboard } from '@/modules/wms/batches/lenta-files';
import { DOC } from '@/modules/wms/documents/labels';
import { buildPackingXlsx } from '@/modules/wms/documents/ved-xlsx';
import { clientInvoicesOnTruck, isClientInvoice, mayAddClientInvoice, setClientInvoice } from '@/modules/wms/receipts/client-invoice';
import { askInvoiceOnReceipt } from '@/modules/wms/receipts/client-invoice-ask';
import { clientInvoiceCard, linkClientInvoice, unlinkClientInvoice } from '@/modules/wms/receipts/client-invoice-refs';
import { assignReceiptClient } from '@/modules/wms/receipts/edit';
import { departBatch } from '@/modules/wms/scanning/service';

/**
 * One client's invoice for several prixods (0172, docs/MIJOZ-INVOYSI.md): A holds the file, B (another code of the
 * same person) and D stand beside it, C is a stranger's. The truck to abroad carries A, C and half of B; D never
 * fitted.
 */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const PHONE = `+99890${String(Date.now()).slice(-7)}`;
const ved = { id: '', permissions: new Set(['ved.docs']), warehouseScoped: false, warehouseIds: [] as string[] };
let [cn, cn2, uz, truckId] = ['', '', '', ''];
const client: Record<string, string> = {};
const receipt: Record<string, string> = {};
const lots: string[] = [];
const num = (key: string) => `RF-${SFX}-${key}`;
const code = (key: string) => `R${key}${SFX}`;

async function mint(key: string, clientId: string, warehouseId: string, aboard: number, of: number) {
  const [r] = await db
    .insert(receipts)
    .values({ number: num(key), warehouseId, clientId, status: 'confirmed', createdBy: ved.id, confirmedAt: new Date(), confirmedBy: ved.id, receivedAt: new Date() })
    .returning({ id: receipts.id });
  receipt[key] = r!.id;
  const [l] = await db
    .insert(receiptLots)
    .values({ receiptId: r!.id, seq: 1, letter: 'A', cycleNo: 1, productNameZh: `货${key}`, productNameRu: `Груз ${key}`, boxCount: of, dimsMode: 'mixed', totalWeightKg: String(of * 10), totalVolumeM3: String(of / 10) })
    .returning({ id: receiptLots.id });
  lots.push(l!.id);
  await db.insert(boxes).values(
    Array.from({ length: of }, (_, i) => ({
      lotId: l!.id, seqInLot: i + 1, shortCode: `RF${SFX}${key}${i}`, currentWarehouseId: warehouseId,
      ...(i < aboard ? { status: 'loading', currentBatchId: truckId } : { status: 'in_stock' }),
    })),
  );
}
const file = (key: string) =>
  db.insert(attachments).values({ entityType: 'client_invoice', entityId: receipt[key]!, kind: 'file', fileName: `${key}.pdf`, contentType: 'application/pdf', sizeBytes: 1, storageKey: `rf/${SFX}${key}`, uploadedBy: ved.id } as never).returning();
const refused = (promise: Promise<unknown>) => promise.then(() => 'ok', (err: { code?: string }) => err.code);
const ctx = () => ({ actor: ved });

beforeAll(async () => {
  ved.id = (await db.query.users.findFirst({ where: eq(users.phone, '+998900000004') }))!.id;
  const wh = async (tag: string, country: string) =>
    (await db.insert(warehouses).values({ code: `${tag}${SFX.slice(0, 4)}`, name: `rf ${tag} ${SFX}`, country, type: country === 'CN' ? 'origin' : 'distribution', timezone: 'Asia/Shanghai', batchPrefix: `${tag}${SFX.slice(0, 4)}` }).returning({ id: warehouses.id }))[0]!.id;
  [cn, cn2, uz] = [await wh('RA', 'CN'), await wh('RB', 'CN'), await wh('RU', 'UZ')];
  const [b] = await db.insert(batches).values({ code: `RF-${SFX}`, originWarehouseId: cn, destWarehouseId: uz, status: 'loading', createdBy: ved.id } as never).returning({ id: batches.id });
  truckId = b!.id;
  for (const [key, phones] of [['A', [PHONE]], ['B', [PHONE]], ['C', []]] as const) {
    client[key] = (await db.insert(clients).values({ clientCode: code(key), name: `Rf ${key} ${SFX}`, phones: [...phones], salesManagerId: ved.id }).returning({ id: clients.id }))[0]!.id;
  }
  await mint('A', client.A!, cn, 4, 4);
  await mint('B', client.B!, cn, 2, 4);
  await mint('C', client.C!, cn, 3, 3);
  await mint('D', client.A!, cn2, 0, 5);
}, 60_000);

beforeEach(async () => {
  const ids = Object.values(receipt);
  await db.delete(receiptClientInvoice).where(inArray(receiptClientInvoice.receiptId, ids));
  await db.execute(sql`DELETE FROM receipt_client_invoice_refs WHERE receipt_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
  await db.delete(attachments).where(and(eq(attachments.entityType, 'client_invoice'), inArray(attachments.entityId, ids)));
});

afterAll(async () => {
  const ids = Object.values(receipt);
  await db.delete(notifications).where(like(sql`payload::text`, `%${SFX}%`));
  await db.delete(attachments).where(inArray(attachments.entityId, ids));
  await db.execute(sql`DELETE FROM box_movements WHERE box_id IN (SELECT id FROM boxes WHERE lot_id IN (${sql.join(lots.map((id) => sql`${id}::uuid`), sql`, `)}))`);
  await db.delete(boxes).where(inArray(boxes.lotId, lots));
  await db.delete(receiptLots).where(inArray(receiptLots.id, lots));
  await db.delete(receipts).where(inArray(receipts.id, ids));
  await db.delete(batches).where(eq(batches.id, truckId));
  await db.delete(clients).where(inArray(clients.id, Object.values(client)));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, [cn, cn2, uz]));
});

describe('a prixod tied to the invoice on another one', () => {
  it('every prixod is offered both ways, the mark is never spread, and a tie marks the prixod it is made on', async () => {
    expect(await clientInvoiceCard(receipt.B!)).toEqual({ home: null, offers: [] });
    await setClientInvoice(receipt.A!, true, ctx());
    expect(await isClientInvoice(receipt.B!)).toBe(false);
    // Another code of the same phone is offered it, a stranger is not.
    expect((await clientInvoiceCard(receipt.B!))!.offers.map((o) => o.id)).toEqual([receipt.A]);
    expect((await clientInvoiceCard(receipt.C!))!.offers).toEqual([]);

    // Its own invoice…
    await setClientInvoice(receipt.B!, true, ctx());
    expect((await clientInvoiceCard(receipt.B!))!.home!.id).toBe(receipt.B);
    expect(await mayAddClientInvoice(ved, receipt.B!)).toBe(true);
    // …or the tie: then no file is taken here, where nobody would see it.
    await linkClientInvoice(receipt.B!, receipt.A!, ctx());
    await linkClientInvoice(receipt.D!, receipt.A!, ctx());
    expect(await isClientInvoice(receipt.D!)).toBe(true);
    const card = (await clientInvoiceCard(receipt.B!))!;
    expect(card.home).toMatchObject({ id: receipt.A, number: num('A'), files: 0 });
    expect(card.home!.prixods.map((p) => [p.number, p.boxes, p.kg])).toEqual([[num('A'), 4, 40], [num('B'), 4, 40], [num('D'), 5, 50]]);
    expect(card.offers).toEqual([]);
    expect(await mayAddClientInvoice(ved, receipt.B!)).toBe(false);

    await unlinkClientInvoice(receipt.B!, ctx());
    expect((await clientInvoiceCard(receipt.B!))!.home!.id).toBe(receipt.B);
    expect(await refused(unlinkClientInvoice(receipt.B!, ctx()))).toBe('nothing_to_unlink');
    const said = await db.select().from(auditLog).where(eq(auditLog.entityId, receipt.B!));
    expect(said.map((a) => (a.after as Record<string, unknown>).clientInvoiceOn).filter((v) => v !== undefined)).toEqual([num('A'), null]);
  });

  it('refuses a stranger’s invoice, an unmarked prixod, one with a file of its own, and a presser without the door', async () => {
    await setClientInvoice(receipt.A!, true, ctx());
    await setClientInvoice(receipt.C!, true, ctx());
    expect(await refused(linkClientInvoice(receipt.B!, receipt.C!, ctx()))).toBe('not_same_client');
    expect(await refused(linkClientInvoice(receipt.B!, receipt.D!, ctx()))).toBe('not_home');
    expect(await refused(linkClientInvoice(receipt.B!, receipt.B!, ctx()))).toBe('not_same_client');
    await file('B');
    expect(await refused(linkClientInvoice(receipt.B!, receipt.A!, ctx()))).toBe('has_file');
    expect(await isClientInvoice(receipt.B!)).toBe(false);
    const packer = { actor: { ...ved, permissions: new Set(['receipts.edit']) } };
    expect(await refused(linkClientInvoice(receipt.D!, receipt.A!, packer))).toBe('not_allowed');
  });

  it('a tie is one step: whoever pointed at a prixod follows it, and two prixods never point at each other', async () => {
    await setClientInvoice(receipt.A!, true, ctx());
    await linkClientInvoice(receipt.B!, receipt.A!, ctx());
    await setClientInvoice(receipt.D!, true, ctx());
    expect(await refused(linkClientInvoice(receipt.D!, receipt.B!, ctx()))).toBe('not_home');
    await linkClientInvoice(receipt.A!, receipt.D!, ctx());
    expect((await clientInvoiceCard(receipt.B!))!.home!.id).toBe(receipt.D);
    // D holds the invoice of A and B: tying it to A turns the whole group over, never into a circle.
    expect(await refused(linkClientInvoice(receipt.D!, receipt.A!, ctx()))).toBe('ok');
    for (const key of ['A', 'B', 'D']) expect((await clientInvoiceCard(receipt[key]!))!.home!.id).toBe(receipt.A);
  });

  it('unmarking the one that holds it, or voiding it, leaves the others marked and without a file', async () => {
    await setClientInvoice(receipt.A!, true, ctx());
    await linkClientInvoice(receipt.B!, receipt.A!, ctx());
    await db.update(receipts).set({ status: 'voided', voidedAt: new Date(), voidedBy: ved.id, voidReason: 'test' }).where(eq(receipts.id, receipt.A!));
    try {
      expect((await clientInvoiceCard(receipt.B!))!.home!.id).toBe(receipt.B);
    } finally {
      await db.update(receipts).set({ status: 'confirmed', voidedAt: null, voidedBy: null, voidReason: null }).where(eq(receipts.id, receipt.A!));
    }
    await setClientInvoice(receipt.A!, false, ctx());
    expect((await clientInvoiceCard(receipt.B!))!.home!.id).toBe(receipt.B);
    // …and marking it again does not bring the tie back by itself.
    await setClientInvoice(receipt.A!, true, ctx());
    expect((await clientInvoiceCard(receipt.B!))!.home!.id).toBe(receipt.B);
  });

  it('a prixod corrected to another client leaves the invoice', async () => {
    await setClientInvoice(receipt.A!, true, ctx());
    await linkClientInvoice(receipt.D!, receipt.A!, ctx());
    await assignReceiptClient(receipt.D!, client.C!, { actorId: ved.id });
    try {
      expect((await clientInvoiceCard(receipt.D!))!.home!.id).toBe(receipt.D);
      expect((await clientInvoiceCard(receipt.A!))!.home!.prixods).toHaveLength(1);
    } finally {
      await assignReceiptClient(receipt.D!, client.A!, { actorId: ved.id });
    }
  });
});

describe('the truck', () => {
  async function group() {
    await setClientInvoice(receipt.A!, true, ctx());
    await linkClientInvoice(receipt.B!, receipt.A!, ctx());
    await linkClientInvoice(receipt.D!, receipt.A!, ctx());
    await setClientInvoice(receipt.C!, true, ctx());
    return (await file('A'))[0]!;
  }

  it('one line per invoice, with every prixod on it and where the cargo that is not aboard stands', async () => {
    const paper = await group();
    const [own, stranger] = await clientInvoicesOnTruck(truckId);
    expect(own).toEqual({
      receiptId: receipt.A, receiptNumber: num('A'), code: code('A'),
      files: [{ attachmentId: paper.id, fileName: 'A.pdf', contentType: 'application/pdf', kind: 'file' }],
      prixods: [
        { receiptId: receipt.A, number: num('A'), code: code('A'), boxes: 4, away: [] },
        { receiptId: receipt.D, number: num('D'), code: code('A'), boxes: 0, away: [{ place: 'warehouse', name: `RB${SFX.slice(0, 4)}`, boxes: 5 }] },
        { receiptId: receipt.B, number: num('B'), code: code('B'), boxes: 2, away: [{ place: 'warehouse', name: `RA${SFX.slice(0, 4)}`, boxes: 2 }] },
      ],
    });
    expect(stranger).toMatchObject({ receiptId: receipt.C, files: [] });

    // Whoever holds any prixod of the invoice opens its file, wherever the one carrying it stands.
    const loader = (id: string) => ({ id: randomUUID(), permissions: new Set<string>(), warehouseScoped: true, warehouseIds: [id] });
    expect((await decideAttachmentRead(loader(cn2), paper)).allow).toBe(true);
    expect((await decideAttachmentRead(loader(randomUUID()), paper)).allow).toBe(false);
    expect((await papersAboard(truckId, loader(cn2) as never)).clientInvoices.map((i) => i.receiptId)).toEqual([receipt.A]);
  });

  it('the packing list counts invoices and prixods, and lists the prixods under their invoice', async () => {
    await group();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildPackingXlsx(truckId)) as unknown as ArrayBuffer);
    const text: string[] = [];
    wb.eachSheet((s) => s.eachRow((r) => text.push(String(r.getCell(1).text))));
    const own = `${DOC.clientInvoiceWord}: 2 ${DOC.clientInvoices} · 3 ${DOC.prixods} · 9 箱 · 90 кг · 0.9 м³`;
    expect(text.filter((v) => v === own)).toHaveLength(2);
    const at = text.lastIndexOf(own);
    expect(text.slice(at + 2)).toEqual([
      `${DOC.clientInvoiceAt} ${num('A')}: 2 ${DOC.prixods} · 6 箱 · 60 кг · 0.6 м³`, num('A'), num('B'),
      `${DOC.clientInvoiceAt} ${num('C')}: 1 ${DOC.prixods} · 3 箱 · 30 кг · 0.3 м³`, num('C'),
    ]);
  });

  it('new cargo of the client asks the seller and the logists, and marks nothing', async () => {
    await setClientInvoice(receipt.A!, true, ctx());
    const asked = async () => (await db.select().from(notifications).where(like(sql`payload::text`, `%client-invoice-ask%${SFX}%`))).length +
      (await db.select().from(notifications).where(like(sql`payload::text`, `%${num('D')}%client-invoice-ask%`))).length;
    await askInvoiceOnReceipt({ payload: { receiptId: receipt.C! }, actorId: null });
    expect(await asked()).toBe(0);
    await askInvoiceOnReceipt({ payload: { receiptId: receipt.D! }, actorId: null });
    expect(await asked()).toBeGreaterThan(0);
    expect(await isClientInvoice(receipt.D!)).toBe(false);
  });

  it('asks before leaving for abroad, takes only full answers to what it showed, and keeps them on the departure', async () => {
    await group();
    const [homeTruck] = await db.insert(batches).values({ code: `RF2-${SFX}`, originWarehouseId: cn, destWarehouseId: cn2, status: 'loading', createdBy: ved.id } as never).returning({ id: batches.id });
    try {
      expect(await departQuestions(homeTruck!.id)).toBeNull();
    } finally {
      await db.delete(batches).where(eq(batches.id, homeTruck!.id));
    }

    const asked = (await departQuestions(truckId))!;
    expect(asked.invoices.map((i) => [i.code, i.prixods, i.boxes, i.hasFile, i.away])).toEqual([
      [code('A'), 2, 6, true, [`${code('A')} (${num('D')}): 5 📦 RB${SFX.slice(0, 4)}`, `${code('B')} (${num('B')}): 2 📦 RA${SFX.slice(0, 4)}`]],
      [code('C'), 1, 3, false, []],
    ]);
    const full = { key: asked.key, invoices: { [receipt.A!]: true, [receipt.C!]: false }, taxRefund: null };
    expect(answered(asked, { ...full, invoices: { [receipt.A!]: true } })).toBeNull();
    expect(answered(asked, { ...full, key: 'x' })).toBeNull();
    expect(answered(asked, undefined)).toBeNull();
    // A tie undone meanwhile is another question.
    await unlinkClientInvoice(receipt.D!, ctx());
    expect((await departQuestions(truckId))!.key).not.toBe(asked.key);

    await departBatch(truckId, { actorId: ved.id }, { answers: answered(asked, full)! });
    const [left] = await db.select().from(auditLog).where(and(eq(auditLog.entityId, truckId), eq(auditLog.action, 'status_change')));
    expect((left!.after as { departAnswers: { invoices: { code: string; given: boolean }[] } }).departAnswers.invoices.map((i) => [i.code, i.given])).toEqual([
      [code('A'), true], [code('C'), false],
    ]);
    // Nothing is asked of a truck that has left.
    expect(await departQuestions(truckId)).toBeNull();
  });
});
