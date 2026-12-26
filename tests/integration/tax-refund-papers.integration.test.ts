import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The groups route's door (permission AND warehouse) is pinned in
// tests/unit/document-route-gates.test.ts; here it stands open.
vi.mock('@/modules/wms/documents/route-guard', () => ({ guardBatchDocument: async () => null }));

// «A server one migration behind» on demand (§J1): the probe answers what
// `probe.on` says, and otherwise asks the real catalog.
const probe = vi.hoisted(() => ({ on: true }));
vi.mock('@/modules/wms/receipts/taxrefund-ready', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/modules/wms/receipts/taxrefund-ready')>();
  return { ...real, taxRefundReady: async () => (probe.on ? real.taxRefundReady() : false) };
});

import { db } from '@/modules/platform/db/client';
import {
  batches,
  boxes,
  clients,
  factories,
  loadPlanLines,
  loadPlans,
  loadPlanVersions,
  lotCompositionLines,
  lotCompositions,
  receiptClientInvoice,
  receiptLots,
  receiptTaxRefund,
  receipts,
  taxRefundAgents,
  taxRefundTracks,
  tnvedAssignments,
  users,
  warehouses,
} from '@/modules/platform/db/schema';
import { GET as groupsGet } from '@/app/api/batches/[id]/invoice/groups/route';
import { buildAgentXlsx } from '@/modules/wms/documents/agent-xlsx';
import { ESTIMATE_FILL, TAX_REFUND_FILL } from '@/modules/wms/documents/composition-cells';
import { invoiceModel, type InvoiceGroupsView } from '@/modules/wms/documents/invoice-rows';
import { DOC } from '@/modules/wms/documents/labels';
import { buildPackingPhotosXlsx } from '@/modules/wms/documents/packing-photos-xlsx';
import { buildInvoiceXlsx, buildPackingXlsx, invoiceSourceRows } from '@/modules/wms/documents/ved-xlsx';
import { productKey } from '@/modules/wms/tnved/service';
import { readInvoiceSheet } from '../fixtures/invoice-sheet';

/**
 * «🧾 Tax refund» on the papers the agent and the border read (0153, his 6b —
 * docs/TAX-REFUND-BITIMSIZ.md §J5), against a real truck out of China:
 *
 *   T   client A — TR,       «Клавиатура»              (8471607000 by memory), 3 cartons
 *   P   client B — ordinary, «Клавиатура»              the SAME good,           2 cartons
 *   T2  client C — TR,       «Клавиатура беспроводная» (8471607000 by memory), 1 carton
 *   P2  client D — ordinary, «Клавиатура беспроводная» the same good,           1 carton
 *   E   client A (lot B) — TR, a tarkib «Мышь» 8471606000 (400 pieces) over 4
 *       cartons, only 2 on this truck: an ESTIMATED tax-refund row (its yellow
 *       stays the estimate's).
 *
 * Nothing here departs or audits, so every row is deleted in cleanup.
 */
const SFX = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
const ZH_KB = `键盘退${SFX}`;
const ZH_WL = `无线退${SFX}`;
let actorId = '';
let truckId = '';
let planId = '';
let factoryId = '';
let agentId = '';
const FACTORY = `义乌键盘厂 ${SFX}`;
const wh = { cn: '', uz: '' };
const client: Record<string, string> = {};
const code: Record<string, string> = {};
const receipt: Record<string, string> = {};
const lot: Record<string, string> = {};
const GREEN = TAX_REFUND_FILL.fgColor.argb;
const YELLOW = ESTIMATE_FILL.fgColor.argb;

/** Who each prixod belongs to and its lot's letter — the sticker the papers print. */
// The papers order lots by letter, then sticker: the client codes are lettered so T, P, T2, P2 print in that order.
const OWNER: Record<string, [string, string]> = { T: ['A', 'A'], P: ['B', 'A'], T2: ['C', 'A'], P2: ['D', 'A'], E: ['A', 'B'] };
const label = (key: string) => `${code[OWNER[key]![0]]}-${OWNER[key]![1]}`;

async function mintCargo(key: string, zh: string, ru: string, cartons: number, onTruck = cartons) {
  const [clientKey, letter] = OWNER[key]!;
  const [r] = await db
    .insert(receipts)
    .values({
      number: `TP-${SFX}-${key}`,
      warehouseId: wh.cn,
      clientId: client[clientKey!]!,
      status: 'confirmed',
      createdBy: actorId,
      confirmedAt: new Date('2026-12-01T08:00:00Z'),
      confirmedBy: actorId,
      receivedAt: new Date('2026-12-01T08:00:00Z'),
    })
    .returning({ id: receipts.id });
  receipt[key] = r!.id;
  const [l] = await db
    .insert(receiptLots)
    .values({
      receiptId: r!.id,
      seq: 1,
      letter,
      cycleNo: 1,
      productNameZh: zh,
      productNameRu: ru,
      boxCount: cartons,
      dimsMode: 'mixed',
      totalWeightKg: `${cartons * 10}.000`,
      totalVolumeM3: '1.0000',
    })
    .returning({ id: receiptLots.id });
  lot[key] = l!.id;
  await db.insert(boxes).values(
    Array.from({ length: cartons }, (_, i) => ({
      lotId: l!.id,
      seqInLot: i + 1,
      shortCode: `TP${SFX}${key}${i + 1}`,
      status: i < onTruck ? 'in_transit' : 'in_stock',
      currentBatchId: i < onTruck ? truckId : null,
      currentWarehouseId: i < onTruck ? null : wh.cn,
    })),
  );
}

beforeAll(async () => {
  actorId = (await db.query.users.findFirst({ where: eq(users.phone, '+998900000004') }))!.id;
  const s3 = SFX.slice(0, 3);
  for (const [key, country] of [['cn', 'CN'], ['uz', 'UZ']] as const) {
    const [w] = await db
      .insert(warehouses)
      .values({
        code: `TP${key === 'cn' ? 'C' : 'U'}${s3}`,
        name: `TR papers ${key} ${SFX}`,
        country,
        type: country === 'CN' ? 'origin' : 'distribution',
        timezone: country === 'CN' ? 'Asia/Shanghai' : 'Asia/Tashkent',
        batchPrefix: `TP${key === 'cn' ? 'C' : 'U'}${s3}`,
      })
      .returning({ id: warehouses.id });
    wh[key] = w!.id;
  }
  for (const key of ['A', 'B', 'C', 'D']) {
    code[key] = `TP${key}${SFX}`;
    const [c] = await db
      .insert(clients)
      .values({ clientCode: code[key]!, name: `TR papers ${key} ${SFX}` })
      .returning({ id: clients.id });
    client[key] = c!.id;
  }
  const [t] = await db
    .insert(batches)
    .values({
      code: `TPT-${SFX}`,
      originWarehouseId: wh.cn,
      destWarehouseId: wh.uz,
      status: 'in_transit',
      departedAt: new Date('2026-12-02T08:00:00Z'),
      createdBy: actorId,
    })
    .returning({ id: batches.id });
  truckId = t!.id;

  await mintCargo('T', ZH_KB, 'Клавиатура', 3);
  await mintCargo('P', ZH_KB, 'Клавиатура', 2);
  await mintCargo('T2', ZH_WL, 'Клавиатура беспроводная', 1);
  await mintCargo('P2', ZH_WL, 'Клавиатура беспроводная', 1);
  await mintCargo('E', `鼠标退${SFX}`, 'Мышь', 4, 2);
  await db.insert(lotCompositions).values({ lotId: lot.E!, seenBoxCount: 4, savedBy: actorId });
  await db
    .insert(lotCompositionLines)
    .values({ lotId: lot.E!, seq: 1, name: 'Мышь', tnvedCode: '8471606000', cartons: 4, pieces: 400, weightKg: '40.000', volumeM3: '1.0000' });
  await db.insert(tnvedAssignments).values([
    { productKey: productKey(ZH_KB), productNameZh: ZH_KB, tnvedCode: '8471607000', source: 'manual' },
    { productKey: productKey(ZH_WL), productNameZh: ZH_WL, tnvedCode: '8471607000', source: 'manual' },
  ]);
  await db.insert(receiptTaxRefund).values(['T', 'T2', 'E'].map((key) => ({ receiptId: receipt[key]!, setBy: actorId })));

  // T stands in its factory's WeChat group; T2 and E are marked and nobody has opened a group for them.
  const [f] = await db.insert(factories).values({ name: FACTORY, createdBy: actorId }).returning({ id: factories.id });
  factoryId = f!.id;
  const [ag] = await db.insert(taxRefundAgents).values({ name: `Wang ${SFX}`, createdBy: actorId }).returning({ id: taxRefundAgents.id });
  agentId = ag!.id;
  await db.insert(taxRefundTracks).values({ receiptId: receipt.T!, factoryId, agentId, stage: 'agent', stageBy: actorId });

  // The agent's plan out of the same warehouse: the TR lot and its ordinary twin.
  const [p] = await db
    .insert(loadPlans)
    .values({ originWarehouseId: wh.cn, destWarehouseId: wh.uz, createdBy: actorId, status: 'pending_agent', currentVersionNo: 1 })
    .returning({ id: loadPlans.id });
  planId = p!.id;
  const [v] = await db
    .insert(loadPlanVersions)
    .values({ planId, versionNo: 1, submittedBy: actorId, totalBoxes: 5, totalKg: '50', totalM3: '2' })
    .returning({ id: loadPlanVersions.id });
  await db.insert(loadPlanLines).values([
    { versionId: v!.id, lotId: lot.T!, crateId: null, plannedBoxCount: 3, plannedKg: '30.000', plannedM3: '1.0000' },
    { versionId: v!.id, lotId: lot.P!, crateId: null, plannedBoxCount: 2, plannedKg: '20.000', plannedM3: '1.0000' },
  ]);
});

afterAll(async () => {
  try {
    if (planId) {
      const versions = await db.select({ id: loadPlanVersions.id }).from(loadPlanVersions).where(eq(loadPlanVersions.planId, planId));
      if (versions.length) {
        await db.delete(loadPlanLines).where(inArray(loadPlanLines.versionId, versions.map((v) => v.id)));
        await db.delete(loadPlanVersions).where(inArray(loadPlanVersions.id, versions.map((v) => v.id)));
      }
      await db.delete(loadPlans).where(eq(loadPlans.id, planId));
    }
    await db.delete(tnvedAssignments).where(inArray(tnvedAssignments.productKey, [productKey(ZH_KB), productKey(ZH_WL)]));
    const lotIds = Object.values(lot).filter(Boolean);
    if (lotIds.length) {
      await db.delete(lotCompositions).where(inArray(lotCompositions.lotId, lotIds));
      await db.delete(boxes).where(inArray(boxes.lotId, lotIds));
      await db.delete(receiptLots).where(inArray(receiptLots.id, lotIds));
    }
    const receiptIds = Object.values(receipt).filter(Boolean);
    if (receiptIds.length) await db.delete(receipts).where(inArray(receipts.id, receiptIds));
    if (factoryId) await db.delete(factories).where(eq(factories.id, factoryId));
    if (agentId) await db.delete(taxRefundAgents).where(eq(taxRefundAgents.id, agentId));
    if (truckId) await db.delete(batches).where(eq(batches.id, truckId));
    const clientIds = Object.values(client).filter(Boolean);
    if (clientIds.length) await db.delete(clients).where(inArray(clients.id, clientIds));
    await db.delete(warehouses).where(inArray(warehouses.id, [wh.cn, wh.uz].filter(Boolean)));
  } catch (err) {
    console.error('[tax-refund-papers] cleanup', err);
  }
});

const headersOf = (sheet: ExcelJS.Worksheet, row: number) => (sheet.getRow(row).values as unknown[]).map((v) => String(v ?? ''));
/** The row of the column names: the counts stand above it, on papers that have any. */
function headRow(sheet: ExcelJS.Worksheet): number {
  for (let n = 1; n <= 10; n += 1) if (headersOf(sheet, n).includes(DOC.product)) return n;
  throw new Error('no header row');
}
const NO_GROUP = DOC.noRefundGroup;
/** The cell his 2026-12-26 words ask for: the group, the prixod, what of it is on this paper. */
const refundCell = (key: string, group: string, sums: string) =>
  `${group}\n${code[OWNER[key]![0]]} · TP-${SFX}-${key}\n${sums}`;
const fillOf = (cell: ExcelJS.Cell) =>
  cell.fill?.type === 'pattern' && cell.fill.pattern === 'solid' ? (cell.fill.fgColor?.argb ?? null) : null;
async function sheetOf(buffer: Buffer | null, name?: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer! as unknown as ExcelJS.Buffer);
  return name ? wb.getWorksheet(name)! : wb.worksheets[0]!;
}

describe('the customs invoice (§J5)', () => {
  it('column L after «Сумма»; A-K, the amount and the four SUMs untouched; a TR row never shares a position with an ordinary one', async () => {
    const sheet = await readInvoiceSheet(await buildInvoiceXlsx(truckId));
    expect(sheet.taxRefundCol).toBe(12);
    expect(sheet.sheet.getColumn(12).letter).toBe('L');
    expect([sheet.letters.price, sheet.letters.amount]).toEqual(['J', 'K']);
    for (const r of sheet.rows) expect(r.amount).toBe(`J${r.row}*F${r.row}`);
    const first = sheet.rows[0]!.row;
    const last = sheet.rows.at(-1)!.row;
    expect(sheet.totals).toEqual({
      places: `SUM(G${first}:G${last})`,
      netto: `SUM(H${first}:H${last})`,
      brutto: `SUM(I${first}:I${last})`,
      amount: `SUM(K${first}:K${last})`,
    });
    // Same code AND name — and still two rows: one tax refund, one not.
    expect(sheet.rows.map((r) => [r.marks, r.product, r.code, r.taxRefund])).toEqual([
      [label('T'), 'Клавиатура', '8471607000', true],
      [label('P'), 'Клавиатура', '8471607000', false],
      [label('T2'), 'Клавиатура беспроводная', '8471607000', true],
      [label('P2'), 'Клавиатура беспроводная', '8471607000', false],
      [label('E'), 'Мышь', '8471606000', true],
    ]);
  });

  it('the green is on the ✔ and the stickers only — an exact TR row’s name has no fill, an estimated one keeps the estimate’s yellow', async () => {
    const sheet = await readInvoiceSheet(await buildInvoiceXlsx(truckId));
    const [kb, plain, , , mouse] = sheet.rows;
    expect(kb!.marksFill).toBe(GREEN);
    expect(fillOf(sheet.sheet.getRow(kb!.row).getCell(12))).toBe(GREEN);
    expect(kb!.filled).toBe(false);
    expect(plain!.marksFill).toBeNull();
    expect(fillOf(sheet.sheet.getRow(plain!.row).getCell(12))).toBeNull();
    expect(mouse!.marksFill).toBe(GREEN);
    expect(fillOf(sheet.sheet.getRow(mouse!.row).getCell(3))).toBe(YELLOW);
    expect(mouse!.note).toContain('Расчётно / Estimate');
  });

  it('the dialog’s groups: one TR, one ordinary, keys apart; «all» merges each inside its own answer and never mixes', async () => {
    const res = await groupsGet(new Request('http://x'), { params: Promise.resolve({ id: truckId }) });
    const view = (await res.json()) as InvoiceGroupsView;
    expect(view.groups.map((g) => [g.code, g.taxRefund, g.names.map((n) => n.name)])).toEqual([
      ['8471607000', true, ['Клавиатура', 'Клавиатура беспроводная']],
      ['8471607000', false, ['Клавиатура', 'Клавиатура беспроводная']],
    ]);
    expect(view.groups[0]!.key).not.toBe(view.groups[1]!.key);
    const sheet = await readInvoiceSheet(await buildInvoiceXlsx(truckId, { all: view.fp, picks: new Set() }));
    expect(sheet.rows.map((r) => [r.marks, r.taxRefund, r.brutto])).toEqual([
      [`${label('T')}, ${label('T2')}`, true, 40],
      [`${label('P')}, ${label('P2')}`, false, 30],
      [label('E'), true, 20],
    ]);
  });
});

describe('the packing lists (§J5)', () => {
  it('the plain packing list: the column APPENDED at the end, ✔ and green on the code of a TR row', async () => {
    const sheet = await sheetOf(await buildPackingXlsx(truckId), 'Packing list');
    const headAt = headRow(sheet);
    const head = headersOf(sheet, headAt);
    expect(head.indexOf(DOC.m3)).toBe(8);
    expect(head.indexOf(DOC.taxRefundCustoms)).toBe(9);
    const byCode = new Map<string, { tr: string; codeFill: string | null; productFill: string | null }[]>();
    sheet.eachRow((row, n) => {
      if (n <= headAt || typeof row.getCell(1).value !== 'number') return;
      const key = String(row.getCell(2).value);
      byCode.set(key, [
        ...(byCode.get(key) ?? []),
        { tr: String(row.getCell(9).value ?? ''), codeFill: fillOf(row.getCell(2)), productFill: fillOf(row.getCell(3)) },
      ]);
    });
    expect(byCode.get(label('T'))![0]).toEqual({ tr: refundCell('T', `GSR · ${FACTORY} · 退税`, '3 箱 · 30 кг · 1 м³'), codeFill: GREEN, productFill: null });
    expect(byCode.get(label('T2'))![0]).toEqual({ tr: refundCell('T2', NO_GROUP, '1 箱 · 10 кг · 1 м³'), codeFill: GREEN, productFill: null });
    for (const row of byCode.get(label('P'))!) expect(row).toEqual({ tr: '', codeFill: null, productFill: null });
    // The composed, estimated TR lot keeps its yellow on the product.
    const mouse = byCode.get(label('E'))!.find((row) => row.productFill !== null)!;
    expect(mouse).toEqual({ tr: refundCell('E', NO_GROUP, '2 из 4 箱 · 20 кг · 0.5 м³'), codeFill: GREEN, productFill: YELLOW });
  });

  it('with photos: the column BEFORE «Партия прихода», the date still next to the photographs, the anchors after the data', async () => {
    const sheet = await sheetOf(await buildPackingPhotosXlsx(truckId), 'PACKING LIST');
    const headAt = headRow(sheet);
    const head = headersOf(sheet, headAt);
    const trAt = head.indexOf(DOC.taxRefundCustoms);
    expect(trAt).toBeGreaterThan(0);
    expect(head[trAt + 1]).toBe(DOC.arrivalBatch);
    expect(head[trAt + 2]).toBe(DOC.date);
    expect(head[trAt + 3]).toBe(DOC.photo);
    const rows: { code: string; tr: string; codeFill: string | null; productFill: string | null }[] = [];
    sheet.eachRow((row, n) => {
      if (n <= headAt) return;
      rows.push({
        code: String(row.getCell(1).value),
        tr: String(row.getCell(trAt).value ?? ''),
        codeFill: fillOf(row.getCell(1)),
        productFill: fillOf(row.getCell(2)),
      });
    });
    expect(rows.find((r) => r.code === label('T'))).toEqual({ code: label('T'), tr: refundCell('T', `GSR · ${FACTORY} · 退税`, '3 箱 · 30 кг · 1 м³'), codeFill: GREEN, productFill: null });
    expect(rows.find((r) => r.code === label('P'))).toEqual({ code: label('P'), tr: '', codeFill: null, productFill: null });
    expect(rows.find((r) => r.code === label('E'))).toEqual({ code: label('E'), tr: refundCell('E', NO_GROUP, '2 из 4 箱 · 20 кг · 0.5 м³'), codeFill: GREEN, productFill: YELLOW });
  });
});

describe('the agent’s Excel (§J5)', () => {
  it('«退税 / Tax refund» after the arrival date and before the photographs; ✔ and green on the code, never on the goods', async () => {
    const sheet = await sheetOf(await buildAgentXlsx(planId, 1));
    const headAt = headRow(sheet);
    const head = headersOf(sheet, headAt);
    const dateAt = head.indexOf(DOC.arrivalDate);
    expect(dateAt).toBeGreaterThan(0);
    expect(head[dateAt + 1]).toBe(DOC.taxRefundAgent);
    // The photo column = 1 + the TR column.
    expect(head.indexOf(DOC.photo)).toBe(head.indexOf(DOC.taxRefundAgent) + 1);
    const trAt = dateAt + 1;
    const rows: { code: string; tr: string; codeFill: string | null; productFill: string | null }[] = [];
    sheet.eachRow((row, n) => {
      if (n <= headAt || !String(row.getCell(1).value ?? '').startsWith('TP')) return;
      rows.push({
        code: String(row.getCell(1).value),
        tr: String(row.getCell(trAt).value ?? ''),
        codeFill: fillOf(row.getCell(1)),
        productFill: fillOf(row.getCell(2)),
      });
    });
    expect(rows).toEqual([
      { code: label('T'), tr: refundCell('T', `GSR · ${FACTORY} · 退税`, '3 箱 · 30 кг · 1 м³'), codeFill: GREEN, productFill: null },
      { code: label('P'), tr: '', codeFill: null, productFill: null },
    ]);
  });
});

describe('the counts and the groups’ sheet (2026-12-26)', () => {
  it('how many go by tax refund and how many on their client’s own invoice, above the table; the second sheet lists them by group', async () => {
    await db.insert(receiptClientInvoice).values({ receiptId: receipt.P!, setBy: actorId });
    try {
      const refund = `${DOC.taxRefundWord}: 3 ${DOC.prixods} · 6 箱 · 60 кг · 2.5 м³`;
      const own = `${DOC.clientInvoiceWord}: 1 ${DOC.clientInvoices} · 1 ${DOC.prixods} · 2 箱 · 20 кг · 1 м³`;
      for (const buffer of [await buildPackingXlsx(truckId), await buildPackingPhotosXlsx(truckId)]) {
        const sheet = await sheetOf(buffer);
        const headAt = headRow(sheet);
        expect([sheet.getCell(headAt - 2, 1).value, sheet.getCell(headAt - 1, 1).value]).toEqual([refund, own]);
        const groups = await sheetOf(buffer, DOC.sheetRefund);
        const rows: string[][] = [];
        groups.eachRow((row) => rows.push((row.values as unknown[]).slice(1).map(String)));
        const head = [DOC.prixod, DOC.code, DOC.boxes, DOC.kg, DOC.m3];
        expect(rows).toEqual([
          [refund],
          head,
          [`GSR · ${FACTORY} · 退税 · Wang ${SFX}: 1 ${DOC.prixods} · 3 箱 · 30 кг · 1 м³`],
          [`TP-${SFX}-T`, label('T'), '3', '30', '1'],
          [`${NO_GROUP}: 2 ${DOC.prixods} · 3 箱 · 30 кг · 1.5 м³`],
          [`TP-${SFX}-E`, label('E'), '2', '20', '0.5'],
          [`TP-${SFX}-T2`, label('T2'), '1', '10', '1'],
          [own],
          head,
          [`${DOC.clientInvoiceAt} TP-${SFX}-P: 1 ${DOC.prixods} · 2 箱 · 20 кг · 1 м³`],
          [`TP-${SFX}-P`, label('P'), '2', '20', '1'],
        ]);
      }
      const agent = await sheetOf(await buildAgentXlsx(planId, 1));
      expect(agent.getCell('A2').value).toBe(`${DOC.taxRefundWord}: 1 ${DOC.prixods} · 3 箱 · 30 кг · 1 м³`);
      expect(agent.getCell('A3').value).toBe(own);
      expect(agent.views[0]).toMatchObject({ state: 'frozen', xSplit: 1, ySplit: 4 });
    } finally {
      await db.delete(receiptClientInvoice).where(eq(receiptClientInvoice.receiptId, receipt.P!));
    }
  });
});

describe('a server one migration behind (§J1)', () => {
  it('every paper is yesterday’s: no column, the photographs right after the arrival, and TR rows merge as they always did', async () => {
    probe.on = false;
    try {
      const invoice = await readInvoiceSheet(await buildInvoiceXlsx(truckId));
      expect(invoice.taxRefundCol).toBeNull();
      expect(invoice.rows.map((r) => [r.marks, r.taxRefund])).toEqual([
        [`${label('T')}, ${label('P')}`, false],
        [`${label('T2')}, ${label('P2')}`, false],
        [label('E'), false],
      ]);
      expect(invoiceModel((await invoiceSourceRows(truckId))!.rows).groups.map((g) => g.taxRefund)).toEqual([false]);
      const agent = headersOf(await sheetOf(await buildAgentXlsx(planId, 1)), 2);
      expect(agent).not.toContain(DOC.taxRefundAgent);
      expect(agent[agent.indexOf(DOC.arrivalDate) + 1]).toBe(DOC.photo);
      expect(headersOf(await sheetOf(await buildPackingXlsx(truckId), 'Packing list'), 5)).not.toContain(DOC.taxRefundCustoms);
      expect(headersOf(await sheetOf(await buildPackingPhotosXlsx(truckId), 'PACKING LIST'), 2)).not.toContain(
        DOC.taxRefundCustoms,
      );
    } finally {
      probe.on = true;
    }
  });
});
