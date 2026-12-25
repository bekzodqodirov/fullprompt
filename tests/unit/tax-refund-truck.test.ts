import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKER_REGISTRATIONS } from '@/modules/platform/jobs/boss';
import { takeOwnLink } from '@/modules/platform/notifications/staff-html';
import { ESTIMATE_FILL, TAX_REFUND_FILL } from '@/modules/wms/documents/composition-cells';
import {
  groupSig,
  invoiceModel,
  mergeQuery,
  parseMergeParam,
  type InvoiceLot,
  type InvoiceSourceRow,
} from '@/modules/wms/documents/invoice-rows';
import { DOC } from '@/modules/wms/documents/labels';
import {
  taxRefundAfterPapersText,
  taxRefundCodesText,
  taxRefundDepartedText,
  taxRefundTruckText,
} from '@/modules/wms/receipts/tax-refund-words';

/**
 * «🧾 Tax refund» on the papers and in the reminder (0153, his 3a / 4a / 5b /
 * 6b — docs/TAX-REFUND-BITIMSIZ.md §J5, §J6): the invoice never merges a TR
 * row with an ordinary one, the ordinary keys stay byte-identical, the words'
 * one cut, and the wiring a reader cannot see in behaviour.
 */
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const lot = (label: string, lines = 0): InvoiceLot => ({ lotId: `id:${label}`, label, lines });
const kg = (l: InvoiceLot, name: string, code: string, kilos: number, taxRefund = false): InvoiceSourceRow => ({
  lot: l,
  name,
  code,
  unit: 'кг',
  pieces: null,
  places: 1,
  kgTenths: Math.round(kilos * 10),
  estimate: null,
  scope: '',
  taxRefund,
});
const A = lot('GS777-A', 2);
const B = lot('GS812-B');
const C = lot('GS900-AC', 3);
const D = lot('GS901-A');

describe('the invoice never mixes a tax-refund row with an ordinary one (§J5)', () => {
  it('TR and plain of the same code AND name are TWO positions — and no group: nothing to ask', () => {
    const m = invoiceModel([kg(A, 'Клавиатура', '8471607000', 60, true), kg(B, 'Клавиатура', '8471607000', 40)]);
    expect(m.positions.map((p) => [p.name, p.taxRefund, p.lots.map((x) => x.label)])).toEqual([
      ['Клавиатура', true, ['GS777-A']],
      ['Клавиатура', false, ['GS812-B']],
    ]);
    expect(m.groups).toEqual([]);
    expect(m.fp).toBe('');
  });

  it('two TR rows of one code and name still merge by themselves', () => {
    const m = invoiceModel([kg(A, 'Клавиатура', '8471607000', 60, true), kg(C, ' клавиатура', '8471607000', 40, true)]);
    expect(m.positions).toHaveLength(1);
    expect(m.positions[0]!.taxRefund).toBe(true);
    expect(m.positions[0]!.kgTenths).toBe(1000);
  });

  it('two TR names under a code are a TR group with a key of its own; «all» merges each group inside its own answer only', () => {
    const rows = [
      kg(A, 'Клавиатура', '8471607000', 60, true),
      kg(C, 'Клавиатура беспроводная', '8471607000', 40, true),
      kg(B, 'Клавиатура', '8471607000', 30),
      kg(D, 'Клавиатура беспроводная', '8471607000', 20),
    ];
    const m = invoiceModel(rows);
    expect(m.groups.map((g) => [g.code, g.taxRefund])).toEqual([
      ['8471607000', true],
      ['8471607000', false],
    ]);
    // The same names, the same code, the same scope — the key still differs.
    expect(m.groups[0]!.key).not.toBe(m.groups[1]!.key);
    expect(m.groups[0]!.sig).toBe(groupSig('', '8471607000', [{ name: 'Клавиатура', unit: 'кг' }, { name: 'Клавиатура беспроводная', unit: 'кг' }], true));
    const all = invoiceModel(rows, { all: m.fp, picks: new Set() });
    expect(all.positions.map((p) => [p.taxRefund, p.kgTenths, p.lots.map((x) => x.label).join(', ')])).toEqual([
      [true, 1000, 'GS777-A, GS900-AC'],
      [false, 500, 'GS812-B, GS901-A'],
    ]);
    // Picking only the TR group merges the TR rows and leaves the plain apart.
    const picked = invoiceModel(rows, parseMergeParam((mergeQuery(m, new Set([m.groups[0]!.key])) ?? '').replace('?merge=', '')));
    expect(picked.positions.map((p) => p.taxRefund)).toEqual([true, false, false]);
  });

  it('a non-TR model’s keys, signature and fingerprint are byte-identical to before the round (pinned literals)', () => {
    // Computed with the code BEFORE `taxRefund` existed: a `?merge=` answer a
    // device remembered, or an address somebody bookmarked, still names its group.
    const m = invoiceModel([
      kg(A, 'Клавиатура', '8471607000', 60),
      kg(B, 'Клавиатура беспроводная', '8471607000', 40),
      kg(C, 'Чай зелёный', '0902', 5),
      kg(B, 'Чай чёрный', '0902', 6),
    ]);
    expect(m.groups.map((g) => g.key)).toEqual(['8471607000.e91349e4', '0902.2cdbca43']);
    expect(m.fp).toBe('e9f3b6bb');
    const pairs = [
      { name: 'а', unit: 'кг' as const },
      { name: 'б', unit: 'кг' as const },
    ];
    expect(groupSig('', '8471607000', pairs)).toBe('c4373f3c');
    expect(groupSig('', '8471607000', pairs, false)).toBe('c4373f3c');
    expect(groupSig('', '8471607000', pairs, true)).not.toBe('c4373f3c');
  });
});

describe('the papers’ words and colour (§J5)', () => {
  it('light GREEN, never the estimate’s yellow; the two headers in DOC', () => {
    expect(TAX_REFUND_FILL.fgColor.argb).toBe('FFE2EFDA');
    expect(TAX_REFUND_FILL.fgColor.argb).not.toBe(ESTIMATE_FILL.fgColor.argb);
    expect(DOC.taxRefundAgent).toBe('退税 / Tax refund');
    expect(DOC.taxRefundCustoms).toBe('Возврат НДС (退税) / Tax refund');
  });

  const builders = [
    'src/modules/wms/documents/agent-xlsx.ts',
    'src/modules/wms/documents/packing-photos-xlsx.ts',
    'src/modules/wms/documents/ved-xlsx.ts',
  ];

  it('every builder asks the probe before it names the table, and reads the ONE sentence through one select expression', () => {
    for (const path of builders) {
      const src = strip(read(path));
      expect(src, path).toContain('await taxRefundReady()');
      expect(src, path).toContain('papersTaxRefundSql(taxRefundOn,');
      expect(src, path).not.toContain('receipt_tax_refund');
    }
    for (const path of builders.slice(0, 2)) {
      const src = strip(read(path));
      expect(src.indexOf('await taxRefundReady()'), path).toBeLessThan(src.indexOf('papersTaxRefundSql(taxRefundOn,'));
    }
    // The customs papers read the cartons through `batchLines`, which takes
    // the answer: each of its callers asks the probe first, in its own body.
    const ved = strip(read(builders[2]!));
    const calls = [...ved.matchAll(/batchLines\(batchId, taxRefundOn\)/g)].map((m) => m.index!);
    expect(calls).toHaveLength(2);
    for (const at of calls) {
      const body = ved.slice(ved.lastIndexOf('export async function', at), at);
      expect(body).toContain('const taxRefundOn = await taxRefundReady();');
    }
    // Grouped per LOT: the prixod is the lot's own column (§J2, 42803).
    expect(strip(read(builders[1]!))).toContain('papersTaxRefundSql(taxRefundOn, sql`${receiptLots.receiptId}`)');
  });

  it('the photographs’ first column is DERIVED from the data columns in both photo builders', () => {
    for (const path of builders.slice(0, 2)) {
      const src = strip(read(path));
      expect(src, path).toContain('const PHOTO_START_COL = dataColumns.length;');
      expect(src, path).not.toMatch(/PHOTO_START_COL\s*=\s*\d/);
    }
  });

  it('the TR green never lands on a product cell', () => {
    for (const path of builders) {
      const src = strip(read(path));
      expect(src, path).not.toMatch(/getCell\('product'\)\.fill\s*=\s*TAX_REFUND_FILL/);
      expect(src, path).not.toMatch(/getCell\(3\)\.fill\s*=\s*TAX_REFUND_FILL/);
    }
  });

  it('the merge dialog says «🧾 Tax refund» beside the code of a TR group', () => {
    const dialog = strip(read('src/app/(protected)/batches/[id]/tnved/invoice-download.tsx'));
    expect(dialog).toContain('{group.taxRefund && (');
    expect(dialog).toContain("ttr('invoiceChip')");
  });
});

describe('the reminder’s words (§J6)', () => {
  it('five codes, then a count', () => {
    expect(taxRefundCodesText([])).toBe('');
    expect(taxRefundCodesText(['GS1', 'GS2'])).toBe('GS1, GS2');
    expect(taxRefundCodesText(['GS1', 'GS2', 'GS3', 'GS4', 'GS5'])).toBe('GS1, GS2, GS3, GS4, GS5');
    expect(taxRefundCodesText(['GS1', 'GS2', 'GS3', 'GS4', 'GS5', 'GS6', 'GS7'])).toBe('GS1, GS2, GS3, GS4, GS5 +2');
  });

  it('every message ends in OUR link, which the drain lifts into «↗️ Ochish»', () => {
    const link = 'https://gsrwms.uz/batches/abc';
    const texts = [
      taxRefundTruckText({
        truckCode: 'KA-045',
        truckPlate: null,
        originName: 'Ivu',
        destName: 'Qashqar',
        prixods: [{ code: 'GS777', number: 'R-1', goods: 'Kurtka', cartons: 3 }],
        total: 2,
        link,
      }),
      taxRefundDepartedText({ truckCode: 'KA-045', truckPlate: null, count: 2, codes: ['GS777', 'GS801'], link }),
      taxRefundAfterPapersText({
        code: 'GS777',
        number: 'R-1',
        on: true,
        truckCode: 'KA-045',
        truckPlate: null,
        sentToAgentAt: '2026-11-30',
        link,
      }),
    ];
    for (const text of texts) expect(takeOwnLink(text, 'https://gsrwms.uz').url).toBe(link);
    expect(texts[0]).toContain('🧾 Tax refund — KA-045 (Ivu → Qashqar):');
    expect(texts[0]).toContain('• GS777 (R-1) · Kurtka · 3 kor.');
    expect(texts[0]).toContain('(bu mashinada jami 2 ta tax refund prixod)');
    expect(texts[0]).toContain('Hujjatlari tayyormi?');
    expect(texts[1]).toContain('🧾 KA-045 jo‘nadi — ichida 2 ta tax refund prixod: GS777, GS801');
    expect(texts[1]).toContain('Agentga hujjatlar yuborildimi?');
    expect(texts[2]).toContain('🧾 GS777 (R-1) tax refund belgisi qo‘yildi — KA-045 hujjatlari agentga 30.11 yuborilgan');
    expect(
      taxRefundAfterPapersText({
        code: 'GS777',
        number: null,
        on: false,
        truckCode: 'KA-045',
        truckPlate: null,
        sentToAgentAt: '2026-11-30',
        link,
      }),
    ).toContain('🧾 GS777 tax refund belgisi olib tashlandi');
  });

  it('a plated truck is named with its plate beside the code in all three (2026-12-10)', () => {
    const link = 'https://gsrwms.uz/batches/abc';
    const prixods = [{ code: 'GS777', number: 'R-1', goods: 'Kurtka', cartons: 3 }];
    const plate = '01A123BC';
    const heads = [
      taxRefundTruckText({ truckCode: 'KA-045', truckPlate: plate, originName: 'Ivu', destName: 'Qashqar', prixods, total: 1, link }),
      taxRefundDepartedText({ truckCode: 'KA-045', truckPlate: plate, count: 1, codes: ['GS777'], link }),
      taxRefundAfterPapersText({
        code: 'GS777',
        number: 'R-1',
        on: true,
        truckCode: 'KA-045',
        truckPlate: plate,
        sentToAgentAt: '2026-11-30',
        link,
      }),
    ].map((text) => text.split('\n')[0]);
    expect(heads).toEqual([
      '🧾 Tax refund — KA-045 [01A123BC] (Ivu → Qashqar):',
      '🧾 KA-045 [01A123BC] jo‘nadi — ichida 1 ta tax refund prixod: GS777',
      '🧾 GS777 (R-1) tax refund belgisi qo‘yildi — KA-045 [01A123BC] hujjatlari agentga 30.11 yuborilgan, invoys/packing listni qayta yuklab, agentga qayta yuboring',
    ]);
  });

  it('«jo‘nadi» counts the PRIXODS it is given and lists the codes once each', () => {
    const text = taxRefundDepartedText({
      truckCode: 'KA-045',
      truckPlate: null,
      count: 3,
      codes: ['GS777', 'GS801'],
      link: 'https://x/y',
    });
    expect(text.split('\n')[0]).toBe('🧾 KA-045 jo‘nadi — ichida 3 ta tax refund prixod: GS777, GS801');
  });

  it('a long list is named up to twenty lines and the rest counted', () => {
    const prixods = Array.from({ length: 23 }, (_, i) => ({ code: `GS${i}`, number: null, goods: '', cartons: 1 }));
    const text = taxRefundTruckText({
      truckCode: 'T',
      truckPlate: null,
      originName: 'A',
      destName: 'B',
      prixods,
      total: 23,
      link: 'https://x/y',
    });
    expect(text.split('\n').filter((line) => line.startsWith('• '))).toHaveLength(20);
    expect(text).toContain('… yana 3 ta');
  });
});

describe('the reminder’s wiring (§J6)', () => {
  const sweep = strip(read('src/modules/wms/receipts/tax-refund-sweep.ts'));
  const notify = strip(read('src/modules/wms/receipts/tax-refund-notify.ts'));
  const card = strip(read('src/app/(protected)/batches/[id]/batch-card.tsx'));
  const actions = strip(read('src/app/(protected)/plans/actions.ts'));

  it('ONE membership — the riders through taxRefundOnTruckSql, never aboardFilter', () => {
    expect(sweep).toContain('taxRefundOnTruckSql(');
    for (const [name, src] of [
      ['sweep', sweep],
      ['notify', notify],
      ['words', strip(read('src/modules/wms/receipts/tax-refund-words.ts'))],
    ] as const) {
      expect(src, name).not.toContain('aboardFilter');
    }
    // The card's todo + warning and the depart re-count read the one function.
    expect(card).toContain("taxRefundOnTruck(id)");
    expect(actions).toContain('taxRefundOnTruck(batch.id)');
  });

  it('the sender literal is the type the mute group holds (the mute-coverage fence reads it)', () => {
    // The office's message and each seller's — one body for the sweep and the departure.
    expect(sweep.match(/type: 'TaxRefundTruck'/g)?.length).toBe(2);
    expect(notify).toContain("type: 'TaxRefundTruck'");
  });

  it('the probe comes first in the sweep, the departure and the card’s read', () => {
    for (const fn of ['export async function sweepTaxRefundTrucks', 'export async function notifyTaxRefundDeparted', 'export async function taxRefundOnTruck(']) {
      const body = sweep.slice(sweep.indexOf(fn));
      expect(body.indexOf('taxRefundReady()'), fn).toBeGreaterThan(0);
      expect(body.indexOf('taxRefundReady()'), fn).toBeLessThan(body.indexOf('taxRefundRowsOnTrucks(') > 0 ? body.indexOf('taxRefundRowsOnTrucks(') : Infinity);
    }
  });

  it('the recipients are read, then the claim is written, before any message leaves (#599) — ONE body for the sweep and the departure', () => {
    const body = sweep.slice(sweep.indexOf('async function announceTruck('));
    const office = body.indexOf('await taxRefundOfficeFor(');
    const claim = body.indexOf('await claimTaxRefundAlerts(onTruck, stage, at)');
    expect(office).toBeGreaterThan(0);
    expect(claim).toBeGreaterThan(office);
    expect(body.indexOf('notifyStaffTelegram(')).toBeGreaterThan(claim);
    // The sweep says what the truck's state asks — on the road it is the departure's net.
    const sw = sweep.slice(sweep.indexOf('export async function sweepTaxRefundTrucks'), sweep.indexOf('async function announceTruck('));
    expect(sw).toContain("truck.status === 'in_transit' ? 'departed' : 'loading'");
    expect(sw).toContain('announceTruck(truck, onTruck, stage, claimed, opts.now)');
    const dep = sweep.slice(sweep.indexOf('export async function notifyTaxRefundDeparted'));
    expect(dep.indexOf('claimedStages(db, [batchId])')).toBeGreaterThan(0);
    expect(dep.indexOf('claimedStages(db, [batchId])')).toBeLessThan(dep.indexOf('announceTruck('));
    expect(dep).toMatch(/announceTruck\([\s\S]*?'departed',\s*claimed,\s*at,\s*\)/);
  });

  it('the departure message runs after departBatch commits, in its own catch, after the FTL hint', () => {
    const service = strip(read('src/modules/wms/scanning/service.ts'));
    const tail = service.slice(service.indexOf('export async function departBatch'));
    const then = tail.indexOf('}).then(async (result) => {');
    const ftl = tail.indexOf('await notifyFtlSuspected(batchId);');
    const tr = tail.indexOf('await notifyTaxRefundDeparted(batchId);');
    expect(then).toBeGreaterThan(0);
    expect(ftl).toBeGreaterThan(then);
    expect(tr).toBeGreaterThan(ftl);
    expect(tail.slice(ftl, tr)).toContain('try {');
  });

  it('the sweep is a named worker, every ten minutes', () => {
    expect(WORKER_REGISTRATIONS.map(([name]) => name)).toContain('tax-refund');
    expect(strip(read('src/modules/wms/receipts/tax-refund-jobs.ts'))).toContain("boss.schedule(JOB_TAX_REFUND_SWEEP, '*/10 * * * *')");
  });

  it('the card’s todo asks the Bojxona tab’s door — the door of the tab it links to', () => {
    const at = card.indexOf("testid: 'batch-todo-tax-refund'");
    expect(at).toBeGreaterThan(0);
    const gate = card.slice(card.lastIndexOf('if (', at), at);
    expect(gate).toMatch(/^if \(mayOpenBatchVed\(actor\.permissions\)/);
    expect(gate).toContain("tab: 'bojxona'");
  });

  it('the warning is the house’s amber, directly above the depart controls, for the papers’ door or the depart door', () => {
    const at = card.indexOf('data-testid="batch-tax-refund"');
    expect(at).toBeGreaterThan(0);
    const block = card.slice(card.lastIndexOf('{taxRefundLine && (', at), card.indexOf('<BatchActions', at));
    expect(block).toContain('{taxRefundLine && (vedDoor || canDepart) && (');
    expect(block).toContain('border-warn/40 bg-warn/10');
    expect(block).not.toMatch(/\bbad\b/);
    expect(card.slice(at + 1, card.indexOf('<BatchActions', at))).not.toContain('data-testid=');
    expect(card).toContain("loadingNow && countryKey(head.originCountry) === 'CN' && (vedDoor || canDepart)");
  });

  it('the depart confirm carries the sentence, posts what it showed, and a higher server count asks again — never refuses', () => {
    const buttons = strip(read('src/app/(protected)/batches/[id]/batch-actions.tsx'));
    expect(buttons).toContain('departBatchAction(batchId, { taxRefundSeen: asked?.count ?? 0, taxRefundReason })');
    expect(buttons).toContain("res.error === 'tax_refund_moved' && res.taxRefund");
    expect(actions).toContain("if (askAgain) return { ok: false, error: 'tax_refund_moved', taxRefund: askAgain };");
    // The re-count can never stand in the departure's way.
    const fn = actions.slice(actions.indexOf('async function taxRefundAskedAgain'), actions.indexOf('export async function departBatchAction'));
    expect(fn).toContain('} catch (err) {');
    expect(fn).toContain('return null;');
  });
});
