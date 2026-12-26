import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/modules/platform/db/client';
import {
  attachments,
  auditLog,
  batches,
  boxes,
  clients,
  lotCompositions,
  receiptClientInvoice,
  receiptLots,
  receipts,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { decideAttachmentRead } from '@/modules/wms/attachments/access';
import { DOC } from '@/modules/wms/documents/labels';
import { buildManifestXlsx } from '@/modules/wms/documents/manifest-xlsx';
import { buildInvoiceXlsx, buildPackingXlsx, invoiceSourceRows } from '@/modules/wms/documents/ved-xlsx';
import { papersAboard } from '@/modules/wms/batches/lenta-files';
import { clientInvoicesOnTruck, isClientInvoice, mayAddClientInvoice, setClientInvoice } from '@/modules/wms/receipts/client-invoice';
import { compositionsFor, freezeCompositionsInTx, paperCompositionsFor, saveComposition } from '@/modules/wms/receipts/lot-composition';
import { lotNamesShownFor, lotRuShownSql, lotZhLabelSql, lotZhShownSql } from '@/modules/wms/receipts/lot-name';
import { setTaxRefund } from '@/modules/wms/receipts/tax-refund';
import { fillChineseNames, ZH_MAX_TRIES, type ZhAsk } from '@/modules/wms/receipts/tarkib-zh';

/**
 * The owner's items 5, 6 and 8 of 2026-12-22 (docs/TARKIB-XITOYCHA.md),
 * against a truck out of China carrying three prixods: A — a tarkib of two
 * goods under the warehouse's word «箱子»; B — an ordinary lot; C — a second
 * ordinary lot of another client.
 */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const KB = `Клавиатура ${SFX}`;
const MS = `Мышь ${SFX}`;
const WAREHOUSE_ZH = `箱子${SFX}`;
const WAREHOUSE_RU = `Коробки ${SFX}`;
let ved = { id: '', permissions: new Set<string>(), warehouseScoped: false, warehouseIds: [] as string[] };
let cn = '';
let uz = '';
let truckId = '';
const client: Record<string, string> = {};
const receipt: Record<string, string> = {};
const lot: Record<string, string> = {};

async function mint(key: string, zh: string, ru: string) {
  const [c] = await db.insert(clients).values({ clientCode: `Z${key}${SFX}`, name: `Zh ${key} ${SFX}` }).returning({ id: clients.id });
  client[key] = c!.id;
  const [r] = await db
    .insert(receipts)
    .values({ number: `ZH-${SFX}-${key}`, warehouseId: cn, clientId: c!.id, status: 'confirmed', createdBy: ved.id, confirmedAt: new Date(), confirmedBy: ved.id, receivedAt: new Date() })
    .returning({ id: receipts.id });
  receipt[key] = r!.id;
  const [l] = await db
    .insert(receiptLots)
    .values({ receiptId: r!.id, seq: 1, letter: key, cycleNo: 1, productNameZh: zh, productNameRu: ru, boxCount: 4, dimsMode: 'mixed', totalWeightKg: '40.000', totalVolumeM3: '1.0000' })
    .returning({ id: receiptLots.id });
  lot[key] = l!.id;
  await db.insert(boxes).values(
    Array.from({ length: 4 }, (_, i) => ({ lotId: l!.id, seqInLot: i + 1, shortCode: `ZH${SFX}${key}${i}`, status: 'loading', currentBatchId: truckId, currentWarehouseId: cn })),
  );
}

const line = (name: string, cartons: string, kg: string, m3: string) => ({ name, pieces: '', cartons, kg, m3, tnved: '' });
async function save(lines: ReturnType<typeof line>[]) {
  const rev = (await compositionsFor([lot.A!])).get(lot.A!)?.rev ?? 0;
  await saveComposition(
    { lotId: lot.A, seenRev: rev, seenBoxCount: 4, seenKg: '40.000', seenM3: '1.0000', attachmentId: null, lines },
    ved as never,
    { actorId: ved.id },
  );
}
const TWO = [line(KB, '2', '20', '0.5'), line(MS, '2', '20', '0.5')];
const zhRows = async () =>
  (await db.execute(sql`SELECT name, name_zh, name_zh_source, name_zh_tries FROM lot_composition_lines WHERE lot_id = ${lot.A!}::uuid ORDER BY seq`)) as unknown as {
    name: string; name_zh: string | null; name_zh_source: string | null; name_zh_tries: number;
  }[];

/** The pass over THIS file's names alone: another file's owed lines are parked for its duration. */
async function pass(machines: Parameters<typeof fillChineseNames>[0]) {
  await db.execute(sql`UPDATE lot_composition_lines SET name_zh_tries = name_zh_tries + 100 WHERE lot_id <> ${lot.A!}::uuid AND name_zh_tries < 100`);
  try {
    return await fillChineseNames(machines);
  } finally {
    await db.execute(sql`UPDATE lot_composition_lines SET name_zh_tries = name_zh_tries - 100 WHERE name_zh_tries >= 100 AND lot_id <> ${lot.A!}::uuid`);
  }
}

beforeAll(async () => {
  const u = (await db.query.users.findFirst({ where: eq(users.phone, '+998900000004') }))!;
  ved = { ...ved, id: u.id, permissions: new Set(['ved.docs']) };
  for (const country of ['CN', 'UZ']) {
    const code = `Z${country}${SFX.slice(0, 3)}`;
    const [w] = await db.insert(warehouses).values({ code, name: `zh ${country} ${SFX}`, country, type: country === 'CN' ? 'origin' : 'distribution', timezone: 'Asia/Shanghai', batchPrefix: code }).returning({ id: warehouses.id });
    if (country === 'CN') cn = w!.id;
    else uz = w!.id;
  }
  const [b] = await db.insert(batches).values({ code: `ZH-${SFX}`, originWarehouseId: cn, destWarehouseId: uz, status: 'loading', createdBy: ved.id } as never).returning({ id: batches.id });
  truckId = b!.id;
  await mint('A', WAREHOUSE_ZH, WAREHOUSE_RU);
  await mint('B', `杯子${SFX}`, `Кружка ${SFX}`);
  await mint('C', `灯${SFX}`, `Лампа ${SFX}`);
}, 60_000);

afterAll(async () => {
  await db.execute(sql`DELETE FROM batch_sent_compositions WHERE batch_id = ${truckId}::uuid`);
  const lots = Object.values(lot);
  await db.delete(boxes).where(inArray(boxes.lotId, lots));
  await db.delete(lotCompositions).where(inArray(lotCompositions.lotId, lots));
  await db.delete(attachments).where(inArray(attachments.entityId, Object.values(receipt)));
  await db.delete(receiptLots).where(inArray(receiptLots.id, lots));
  await db.delete(receipts).where(inArray(receipts.id, Object.values(receipt)));
  await db.delete(clients).where(inArray(clients.id, Object.values(client)));
  // Audit rows name the warehouses, so they are retired, never deleted.
  await db.delete(batches).where(eq(batches.id, truckId));
  await db.update(warehouses).set({ active: false }).where(inArray(warehouses.id, [cn, uz]));
});

const textOf = async (buf: Buffer | null) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const out: string[] = [];
  wb.eachSheet((s) => s.eachRow((r) => r.eachCell((c) => out.push(String(c.text)))));
  return out;
};

describe('a tarkib’s Chinese names: the translator, then the AI’s check (5.1)', () => {
  beforeEach(async () => {
    await db.delete(lotCompositions).where(eq(lotCompositions.lotId, lot.A!));
    await save(TWO);
  });

  it('the model corrects the translator, and the shown names are the tarkib’s alone', async () => {
    const seen: ZhAsk[] = [];
    await pass({
      translate: async (name) => (name === MS ? '老鼠' : null),
      check: async (asks) => {
        seen.push(...asks);
        return { names: asks.map((a) => (a.name === MS ? '鼠标' : '键盘')) };
      },
      aiOn: true,
    });
    expect(seen.sort((a, b) => a.name.localeCompare(b.name))).toEqual([{ name: KB, candidate: null }, { name: MS, candidate: '老鼠' }]);
    expect((await zhRows()).map((r) => [r.name_zh, r.name_zh_source])).toEqual([['键盘', 'ai'], ['鼠标', 'ai']]);
    const [shown] = (await db.execute(sql`
      SELECT ${lotZhShownSql(sql`l`)} AS zh, ${lotZhLabelSql(sql`l`)} AS label, ${lotRuShownSql(sql`l`)} AS ru FROM receipt_lots l WHERE l.id = ${lot.A!}::uuid
    `)) as unknown as { zh: string; label: string; ru: string }[];
    expect(shown).toEqual({ zh: '键盘', label: '键盘 +1', ru: `${KB} +1` });
    expect((await lotNamesShownFor([lot.A!, lot.B!]))).toEqual(new Map([[lot.A, { zh: '键盘', ru: `${KB} +1` }]]));
  });

  it('with the model down the translator’s word stands, unspent, and the next pass checks it', async () => {
    await pass({ translate: async () => '键盘', check: async () => null, aiOn: true });
    expect((await zhRows()).map((r) => [r.name_zh, r.name_zh_source, r.name_zh_tries])).toEqual([['键盘', 'translator', 0], ['键盘', 'translator', 0]]);
    let translated = 0;
    await pass({ translate: async () => { translated += 1; return null; }, check: async (asks) => ({ names: asks.map((a) => (a.name === MS ? '鼠标' : a.candidate)) }), aiOn: true });
    expect(translated).toBe(0);
    expect((await zhRows()).map((r) => [r.name_zh, r.name_zh_source])).toEqual([['键盘', 'ai'], ['鼠标', 'ai']]);
  });

  it('an answer that is not Chinese is no name, and a name nobody can translate is asked a bounded number of times', async () => {
    let calls = 0;
    for (let i = 0; i < ZH_MAX_TRIES + 2; i += 1) {
      await pass({ translate: async () => 'mouse', check: async (asks) => { calls += 1; return { names: asks.map(() => 'mouse') }; }, aiOn: true });
    }
    expect(calls).toBe(ZH_MAX_TRIES);
    expect((await zhRows()).map((r) => r.name_zh)).toEqual([null, null]);
    // …and the screens print the tarkib's own name, never the warehouse's.
    expect((await lotNamesShownFor([lot.A!])).get(lot.A!)?.zh).toBe(KB);
  });

  it('a save keeps the checked name of a good that stayed', async () => {
    await pass({ translate: async () => null, check: async (asks) => ({ names: asks.map((a) => (a.name === MS ? '鼠标' : '键盘')) }), aiOn: true });
    await save([line(MS, '1', '10', '0.25'), line(`Коврик ${SFX}`, '3', '30', '0.75')]);
    expect((await zhRows()).map((r) => [r.name_zh, r.name_zh_source])).toEqual([['鼠标', 'ai'], [null, null]]);
  });

  it('a truck ticked «hujjat yuborildi» before the translation still prints the Chinese name', async () => {
    await db.transaction((tx) => freezeCompositionsInTx(tx, truckId));
    await pass({ translate: async () => null, check: async (asks) => ({ names: asks.map((a) => (a.name === MS ? '鼠标' : '键盘')) }), aiOn: true });
    const paper = (await paperCompositionsFor(truckId, [lot.A!])).get(lot.A!)!;
    expect(paper.frozen).toBe(true);
    expect(paper.lines.map((l) => l.nameZh)).toEqual(['键盘', '鼠标']);
    await db.execute(sql`DELETE FROM batch_sent_compositions WHERE batch_id = ${truckId}::uuid`);
  });

  it('the papers: both names of every good, the warehouse’s word nowhere, «退税» before the name but not on the invoice', async () => {
    await pass({ translate: async () => null, check: async (asks) => ({ names: asks.map((a) => (a.name === MS ? '鼠标' : '键盘')) }), aiOn: true });
    await setTaxRefund(receipt.A!, true, { actor: ved });
    try {
      const packing = await textOf(await buildPackingXlsx(truckId));
      expect(packing).toContain(`${DOC.taxRefundWord} · 键盘 (${KB})`);
      expect(packing).toContain(`${DOC.taxRefundWord} · 鼠标 (${MS})`);
      const manifest = await textOf(await buildManifestXlsx(truckId));
      expect(manifest).toContain(`${DOC.taxRefundWord} · 键盘 (${KB} +1)`);
      const invoice = await textOf(await buildInvoiceXlsx(truckId));
      expect(invoice).toContain(KB);
      for (const paper of [packing, manifest, invoice]) {
        expect(paper.join('\n')).not.toContain(WAREHOUSE_ZH);
        expect(paper.join('\n')).not.toContain(WAREHOUSE_RU);
      }
      expect(invoice.join('\n')).not.toContain(DOC.taxRefundWord);
    } finally {
      await setTaxRefund(receipt.A!, false, { actor: ved });
    }
  });
});

describe('«invoysni mijozning o‘zi beradi» (item 8)', () => {
  const customs = async () => (await db.query.receipts.findFirst({ where: eq(receipts.id, receipt.B!) }))!.customsByClient;

  it('off our invoice, still on the packing list with the words, listed among the truck’s files', async () => {
    expect(await clientInvoicesOnTruck(truckId)).toEqual([]);
    expect(await setClientInvoice(receipt.B!, true, { actor: ved })).toEqual({ changed: true, on: true });
    expect(await customs()).toBe(true);
    const source = (await invoiceSourceRows(truckId))!;
    expect(new Set(source.rows.map((r) => r.lot.lotId))).toEqual(new Set([lot.A, lot.C]));
    expect((await textOf(await buildPackingXlsx(truckId))).filter((v) => v.includes(` · ${DOC.clientInvoiceWord}`))).toEqual([
      `杯子${SFX} (Кружка ${SFX}) · ${DOC.clientInvoiceWord}`,
    ]);
    // Marked, not given yet — what the card warns about.
    expect(await clientInvoicesOnTruck(truckId)).toEqual([
      {
        receiptId: receipt.B, receiptNumber: `ZH-${SFX}-B`, code: `ZB${SFX}`, files: [],
        prixods: [{ receiptId: receipt.B, number: `ZH-${SFX}-B`, code: `ZB${SFX}`, boxes: 4, away: [] }],
      },
    ]);

    const [file] = await db.insert(attachments).values({ entityType: 'client_invoice', entityId: receipt.B!, kind: 'file', fileName: 'inv.pdf', contentType: 'application/pdf', sizeBytes: 1, storageKey: `t/${SFX}`, uploadedBy: ved.id } as never).returning();
    expect((await clientInvoicesOnTruck(truckId))[0]!.files).toEqual([{ attachmentId: file!.id, fileName: 'inv.pdf', contentType: 'application/pdf', kind: 'file' }]);
    // The loader at the truck's end reads it; a third warehouse does not.
    const loader = (ids: string[]) => ({ id: randomUUID(), permissions: new Set<string>(), warehouseScoped: true, warehouseIds: ids });
    expect((await decideAttachmentRead(loader([cn]), file!)).allow).toBe(true);
    expect((await decideAttachmentRead(loader([randomUUID()]), file!)).allow).toBe(false);
    // «Lenta» lists it for whoever may open the prixod, and never names it to anybody else.
    expect((await papersAboard(truckId, loader([cn]) as never)).clientInvoices.map((row) => row.files.map((f) => f.fileName))).toEqual([['inv.pdf']]);
    expect((await papersAboard(truckId, loader([randomUUID()]) as never)).clientInvoices).toEqual([]);

    expect(await setClientInvoice(receipt.B!, true, { actor: ved })).toEqual({ changed: false, on: true });
    expect(await setClientInvoice(receipt.B!, false, { actor: ved })).toEqual({ changed: true, on: false });
    expect(await customs()).toBeNull();
    expect((await invoiceSourceRows(truckId))!.rows.some((r) => r.lot.lotId === lot.B)).toBe(true);
    expect(await clientInvoicesOnTruck(truckId)).toEqual([]);
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, receipt.B!));
    expect(audits.filter((a) => JSON.stringify(a.after).includes('clientInvoice'))).toHaveLength(2);
  });

  it('a customs firm chosen after the mark survives the untick', async () => {
    await setClientInvoice(receipt.B!, true, { actor: ved });
    await db.update(receipts).set({ customsByClient: false }).where(eq(receipts.id, receipt.B!));
    await setClientInvoice(receipt.B!, false, { actor: ved });
    expect(await customs()).toBe(false);
    await db.update(receipts).set({ customsByClient: null }).where(eq(receipts.id, receipt.B!));
  });

  it('every prixod on the client’s own invoice: our sheet has no row and its totals are 0, not a circle', async () => {
    for (const key of ['A', 'B', 'C']) await db.insert(receiptClientInvoice).values({ receiptId: receipt[key]! });
    try {
      expect((await invoiceSourceRows(truckId))!.rows).toEqual([]);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await buildInvoiceXlsx(truckId)) as unknown as ArrayBuffer);
      expect(wb.worksheets[0]!.getRow(21).getCell(7).value).toBe(0);
    } finally {
      await db.delete(receiptClientInvoice).where(inArray(receiptClientInvoice.receiptId, Object.values(receipt)));
    }
  });

  it('the door: the warehouse never, a stranger seller never, and no upload without the mark', async () => {
    const keeper = { id: randomUUID(), permissions: new Set(['ved.docs']), warehouseScoped: true };
    const seller = { id: randomUUID(), permissions: new Set(['crm.leads']), warehouseScoped: false };
    for (const actor of [keeper, seller]) {
      await expect(setClientInvoice(receipt.C!, true, { actor })).rejects.toMatchObject({ code: 'not_allowed' });
    }
    expect(await isClientInvoice(receipt.C!)).toBe(false);
    expect(await mayAddClientInvoice(ved, receipt.C!)).toBe(false);
    await setClientInvoice(receipt.C!, true, { actor: ved });
    expect(await mayAddClientInvoice(ved, receipt.C!)).toBe(true);
    expect(await mayAddClientInvoice(seller, receipt.C!)).toBe(false);
    await setClientInvoice(receipt.C!, false, { actor: ved });
  });
});

