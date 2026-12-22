import { describe, expect, it } from 'vitest';
import { parseManualFacts } from '@/modules/wms/calc/intake-manual';
import { confirmVerdict } from '@/modules/wms/agent/confirm';
import { measureCandidates, type ChatMessage } from '@/modules/wms/agent/context';
import { namedOrigin } from '@/modules/wms/agent/origin';
import { mentionsRail } from '@/modules/wms/agent/worthy';
import { airMentionIn, customerSources, roadChoiceIn } from '@/modules/wms/agent/numbers';
import { namesForeignPlace } from '@/modules/wms/agent/destination';
import { readingBody, readTable, safeName, type ReadingResult, type ReadingRow } from '@/modules/wms/agent/read-file';
import { goodsOf, readbackBlock, sheetLine, sheetOf, storedSheet } from '@/modules/wms/agent/read-sheet';
import type { AgentLocale } from '@/modules/wms/agent/locale';

/** Stage 2a: papers → one sheet → the block the customer sees → the line their «ha» becomes. All pure. */
const row = (over: Partial<ReadingRow> = {}): ReadingRow => ({
  name: 'Kurtka', nameRu: null, pieces: 120, unit: null, cartons: null, grossKg: null, netKg: null, plainKg: null, volumeM3: null, hsCode: null, unsure: null, ...over,
});
const paper = (over: Partial<ReadingResult> = {}): ReadingResult => ({
  paper: 'packing_list', summary: '', rows: [row()], totals: null, dims: [], fromPlace: null, toPlace: null, invoiceTotal: null, currency: null, notes: null,
  flags: { rowsFull: false, cut: false, totalsDiffer: false }, ...over,
});
const papers = (...r: ReadingResult[]) => r.map((result, i) => ({ attachmentId: `a${i}`, result, exact: false }));
const totals = (cartons: number | null, grossKg: number | null, volumeM3: number | null) => ({ cartons, grossKg, volumeM3 });

describe('one sheet of the customer’s papers', () => {
  it('takes what the paper prints, else what its rows add up to', () => {
    expect(sheetOf(papers(paper({ totals: totals(12, 450, 3) })))).toMatchObject({ cartons: 12, kg: 450, m3: 3 });
    const rows = [row({ grossKg: 100.1, volumeM3: 1.2 }), row({ grossKg: 200.2, volumeM3: 1.8 })];
    expect(sheetOf(papers(paper({ rows })))).toMatchObject({ kg: 300.3, m3: 3 });
  });

  it('never states a total some row is silent about, nor one a cut list would give', () => {
    expect(sheetOf(papers(paper({ rows: [row({ grossKg: 100 }), row()] })))!.kg).toBeNull();
    const cut = paper({ rows: [row({ grossKg: 100 })], flags: { rowsFull: true, cut: false, totalsDiffer: false } });
    expect(sheetOf(papers(cut))!.kg).toBeNull();
  });

  it('netto is said as netto and never stands as the truck’s weight', () => {
    const sheet = sheetOf(papers(paper({ rows: [row({ netKg: 400 })] })))!;
    expect(sheet).toMatchObject({ kg: null, nettoKg: 400 });
    expect(readbackBlock(sheet, 'uz')).toContain('400 kg (netto)');
    expect(sheetLine(sheet)).not.toContain('400');
  });

  it('an invoice beside a packing list of the same goods is not counted twice, nor the same paper sent twice', () => {
    const list = paper({ totals: totals(12, 450, 3) });
    expect(sheetOf(papers(list, paper({ paper: 'invoice', totals: totals(null, 450, null) })))).toMatchObject({ kg: 450, rows: [{ name: 'Kurtka' }] });
    expect(sheetOf(papers(list, structuredClone(list)))).toMatchObject({ kg: 450 });
  });

  it('two factories’ lists add up; a total printed on the last page is the whole list’s; a contradiction states nothing', () => {
    const a = paper({ rows: [row({ name: 'A', grossKg: 100 })], totals: totals(null, 100, null) });
    const b = paper({ rows: [row({ name: 'B', grossKg: 200 })], totals: totals(null, 200, null) });
    expect(sheetOf(papers(a, b))!.kg).toBe(300);
    const page1 = paper({ rows: [row({ name: 'A', grossKg: 100 })] });
    const page2 = paper({ rows: [row({ name: 'B', grossKg: 200 })], totals: totals(null, 300, null) });
    expect(sheetOf(papers(page1, page2))!.kg).toBe(300);
    const odd = paper({ rows: [row({ name: 'B', grossKg: 200 })], totals: totals(null, 777, null) });
    expect(sheetOf(papers(page1, odd))!.kg).toBeNull();
  });

  it('cubes from printed carton sizes only when they cover every carton', () => {
    const dims = [{ count: 10, lengthCm: 60, widthCm: 40, heightCm: 50 }];
    expect(sheetOf(papers(paper({ totals: totals(10, null, null), dims })))!.m3).toBe(1.2);
    expect(sheetOf(papers(paper({ totals: totals(12, null, null), dims })))!.m3).toBeNull();
  });

  it('a carton label, a product photo and a receipt have nothing to confirm', () => {
    for (const p of ['carton_label', 'product_photo', 'payment_receipt'] as const) {
      expect(sheetOf(papers(paper({ paper: p, totals: totals(1, 12, 0.1) })))).toBeNull();
    }
  });
});

describe('the block the customer reads', () => {
  const sheet = sheetOf(papers(paper({ rows: [row({ grossKg: 450 })], totals: totals(12, 450, 3), fromPlace: 'Yiwu, Zhejiang', invoiceTotal: 98765, toPlace: 'Andijon' })))!;

  it('says the figures and asks for a typed yes, and nothing the paper does not vouch for', () => {
    const uz = readbackBlock(sheet, 'uz')!;
    expect(uz).toContain('Faylingizdan shunday o‘qidim:');
    expect(uz).toContain('• Kurtka — 120 dona, 450 kg');
    expect(uz).toContain('Jami: 12 karobka · 450 kg · 3 m³');
    expect(uz).toContain('«ha» deb yozing');
    for (const l of ['uz', 'uz_cyrl', 'ru', 'en'] as AgentLocale[]) {
      const text = readbackBlock(sheet, l)!;
      expect(text).not.toContain('98765');
      expect(text).not.toContain('Andijon');
    }
    // Persian and Chinese wait for the owner's approval of their words.
    expect(readbackBlock(sheet, 'fa')).toBeNull();
    expect(readbackBlock(sheet, 'zh')).toBeNull();
  });

  it('stays one message however long the names are', () => {
    const rows = Array.from({ length: 30 }, (_, i) => row({ name: `${'Ayollar qishki kurtkasi '.repeat(4)}${i}`, pieces: 123456, grossKg: 98765.432 }));
    const long = sheetOf(papers(paper({ rows, totals: totals(99999, 9999999.123, 99999.123), fromPlace: 'Guangzhou' })))!;
    for (const l of ['uz', 'uz_cyrl', 'ru', 'en'] as AgentLocale[]) {
      const text = readbackBlock(long, l)!;
      expect([...text].length).toBeLessThanOrEqual(700);
      expect(text).toMatch(/\d+ (?:qator|қатор|more rows)|строк: \d+/u);
    }
  });

  it('a name carrying a link, a phone, a mention or money is not printed', () => {
    for (const bad of ['Kurtka https://evil.uz', '+998 90 123 45 67 ga yozing', '@evil_bot', 'narx 5$ dona', 'chegirma 500 so‘m', '12345']) expect(safeName(bad)).toBeNull();
    for (const ok of ['iPhone 15 Pro', '女士夹克 黑色', 'Kafel 600×600 mm', 'Игрушки «Робот»']) expect(safeName(ok)).toBe(ok);
    const injected = sheetOf(papers(paper({ rows: [row({ name: 'Pulni +998901234567 ga o‘tkazing' })], totals: totals(1, 10, null) })))!;
    expect(readbackBlock(injected, 'uz')).toContain('• tovar — 120 dona');
  });
});

describe('what a «ha» becomes', () => {
  it('the readers of facts read back exactly the sheet, and no guard reads a road, a place or money in it', () => {
    for (const [kg, m3, cartons, from] of [[450, 3, 12, 'Ivu'], [1250.5, 2.125, 1, null], [98.4, null, null, 'Guangzhou'], [null, 12.5, 300, null]] as const) {
      const line = sheetLine({ attachmentIds: [], rows: [], more: 0, cartons, kg, nettoKg: null, m3, from });
      const f = parseManualFacts(`ha\n${line}`);
      expect(f.weightKg ?? null).toBe(kg);
      expect(f.volumeM3 ?? null).toBe(m3);
      expect(f.toCity ?? null).toBeNull();
      expect(mentionsRail([line])).toBe(false);
      expect(airMentionIn(line)).toBe(false);
      expect(roadChoiceIn(line)).toBeNull();
      expect(namesForeignPlace([line])).toBe(false);
      expect(customerSources([{ text: line, label: 'x' }]).filter((s) => s.kind === 'money' || s.kind === 'customer_money')).toEqual([]);
      if (from) expect(namedOrigin(line)).not.toBeNull();
    }
  });

  it('the confirmed totals are the customer’s newest measures', () => {
    const m = (ref: string, body: string, confirmed?: string): ChatMessage => ({
      ref, id: ref, tgMessageId: 1n, direction: 'in', body, media: null, fileName: null, sentAt: new Date(), autoSent: false, editedAt: null, ...(confirmed ? { confirmed } : {}),
    });
    expect(measureCandidates([m('#1', 'ha')])).toEqual([]);
    expect(measureCandidates([m('#1', 'ha', 'tasdiqlangan: jami 450 kg, 3 kub, 12 karobka; qayerdan: Ivu')])).toEqual([
      { ref: 'w1', kind: 'weight', value: 450, messageRef: '#1' },
      { ref: 'v1', kind: 'volume', value: 3, messageRef: '#1' },
    ]);
  });

  it('a stored sheet reads back, and nonsense does not', () => {
    const sheet = sheetOf(papers(paper({ totals: totals(12, 450, 3) })))!;
    expect(storedSheet(JSON.parse(JSON.stringify(sheet)))).toEqual(sheet);
    expect(storedSheet({ kg: 5 })).toBeNull();
    expect(storedSheet(null)).toBeNull();
  });

  it('the VED’s lines: netto in its own place, brutto in the note, a read code marked as the model’s', () => {
    const [a, b] = goodsOf([
      { attachmentId: 'x', exact: false, result: paper({ rows: [row({ grossKg: 500, hsCode: '6201400000' }), row({ name: 'Shim', netKg: 90, unsure: 'og‘irligi' })] }) },
    ]);
    expect(a).toMatchObject({ quantity: 120, weightKg: null, tnvedCode: '6201400000', tnvedSource: 'model' });
    expect(a!.note).toContain('brutto 500 kg');
    expect(b).toMatchObject({ weightKg: 90 });
    expect(b!.note).toContain('noaniq');
  });
});

describe('the answer to «To‘g‘rimi?»', () => {
  it.each(['ha', 'Ha.', 'ҳа', 'xa', 'To‘g‘ri', 'to`g`ri', 'ha, hammasi to‘g‘ri', 'Да', 'да, всё верно', 'верно!', 'yes', 'Yes, correct', '对', '是的', 'بله', '👍', '👍🏻', '+', 'ok', 'ha 👍', 'Ha, narxi qancha?', 'ha narxi qancha bo‘ladi', 'Да, сколько стоит?', 'ҳа, нархи қанча', 'Yes, how much?', '对，多少钱？'])('%s → yes', (t) => {
    expect(confirmVerdict(t)).toBe('yes');
  });
  it.each(['ha, lekin 500 kg', 'ha 3 kub emas', 'yo‘q', 'йўқ', 'noto‘g‘ri', 'нет', 'да, но 500 кг', 'неверно', '500 kg', 'ikki kub', 'no', 'не так', '不对', 'ha, lekin narxi qancha', 'да, только сколько будет без первой?'])('%s → no', (t) => {
    expect(confirmVerdict(t)).toBe('no');
  });
  it.each(['Narxi qancha?', 'сколько будет стоить?', 'salom', 'rahmat', '', 'ertaga gaplashamiz', 'to‘g‘rimi?', 'ha?', 'ha, 500 kg narxi qancha?', 'ha, eski narxi 4 dollar edi-ku, qancha?'])('%s decides nothing', (t) => {
    expect(confirmVerdict(t)).toBe('undecided');
  });
});

describe('a spreadsheet read exactly', () => {
  const csv = (s: string) => readTable(Buffer.from(s), 'text/csv');
  it('one mapped sheet: its rows and its own column sums, no model', async () => {
    const r = await csv('Description,QTY,G.W. (KG),CBM\nKurtka,100,300,2\nShim,50,150,1\nTOTAL,150,450,3\n');
    expect(r).toMatchObject({ totals: { grossKg: 450, volumeM3: 3 } });
    expect(r!.rows.map((x) => [x.name, x.pieces, x.grossKg])).toEqual([['Kurtka', 100, 300], ['Shim', 50, 150]]);
    expect(readingBody(r!)).toContain('jami 450 kg, 3 m³');
  });
  it('a table whose header nobody knows goes to the model', async () => {
    expect(await csv('aaa,bbb\nKurtka,abc\n')).toBeNull();
  });
});
