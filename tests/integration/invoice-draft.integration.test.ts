import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/wms/documents/route-guard', () => ({ guardBatchDocument: async () => null }));

import { GET as groupsGet } from '@/app/api/batches/[id]/invoice/groups/route';
import { GET as refsGet } from '@/app/api/batches/[id]/invoice/refs/route';
import { db, pgClient } from '@/modules/platform/db/client';
import { addDays, tashkentDay } from '@/modules/platform/time/tashkent';
import { cargoSig, draftLines, type DraftLine, type LineEdit } from '@/modules/wms/documents/invoice-draft';
import { clearInvoiceDraft, linePhotos, savedDraft, saveInvoiceDraft } from '@/modules/wms/documents/invoice-draft-service';
import type { RefAnswer } from '@/modules/wms/documents/invoice-refs';
import { NO_MERGE } from '@/modules/wms/documents/invoice-rows';
import { DOC } from '@/modules/wms/documents/labels';
import { buildInvoiceXlsx, invoiceSourceRows } from '@/modules/wms/documents/ved-xlsx';
import { carryGoodPhotos, goodPhotosFor } from '@/modules/wms/receipts/tarkib-photos';
import { readInvoiceSheet } from '../fixtures/invoice-sheet';

/** The truck's invoice edited in the system, against a real truck and a real base (docs/FURA-INVOYSI.md). */
const SFX = randomUUID().replace(/-/g, '').slice(0, 7).toUpperCase();
const CODE = `98${String(Date.now()).slice(-8)}`;
const today = tashkentDay();
const id: Record<string, string> = {};
const one = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { id: string }[])[0]!.id;

beforeAll(async () => {
  id.user = await one(sql`INSERT INTO users (id, phone, full_name, password_hash) VALUES (gen_random_uuid(), ${`+7${String(Date.now()).slice(-10)}`}, ${`Fura ${SFX}`}, 'x') RETURNING id`);
  id.cn = await one(sql`INSERT INTO warehouses (id, code, name, type, country, timezone, batch_prefix) VALUES (gen_random_uuid(), ${`FC${SFX}`}, ${`FC${SFX}`}, 'origin', 'CN', 'Asia/Shanghai', 'FC') RETURNING id`);
  id.uz = await one(sql`INSERT INTO warehouses (id, code, name, type, country, timezone, batch_prefix) VALUES (gen_random_uuid(), ${`FU${SFX}`}, ${`FU${SFX}`}, 'distribution', 'UZ', 'Asia/Tashkent', 'FU') RETURNING id`);
  id.client = await one(sql`INSERT INTO clients (id, client_code, name) VALUES (gen_random_uuid(), ${`FI${SFX}`}, 'Fura') RETURNING id`);
  id.truck = await one(sql`INSERT INTO batches (id, code, origin_warehouse_id, dest_warehouse_id, status, created_by) VALUES (gen_random_uuid(), ${`FI${SFX}-T`}, ${id.cn}, ${id.uz}, 'loading', ${id.user}) RETURNING id`);
  id.receipt = await one(sql`INSERT INTO receipts (id, number, warehouse_id, client_id, status, confirmed_at, confirmed_by, created_by) VALUES (gen_random_uuid(), ${`FI${SFX}-R`}, ${id.cn}, ${id.client}, 'confirmed', now(), ${id.user}, ${id.user}) RETURNING id`);
  id.lot = await one(sql`INSERT INTO receipt_lots (id, receipt_id, seq, letter, cycle_no, product_name_zh, product_name_ru, box_count, dims_mode, total_weight_kg, total_volume_m3)
    VALUES (gen_random_uuid(), ${id.receipt}, 1, 'A', 1, ${`货${SFX}`}, 'Груз', 4, 'mixed', 100, 1) RETURNING id`);
  await db.execute(sql`INSERT INTO boxes (id, lot_id, short_code, seq_in_lot, status, current_batch_id, current_warehouse_id)
    SELECT gen_random_uuid(), ${id.lot}::uuid, ${`FI${SFX}`} || n, n, 'loading', ${id.truck}::uuid, ${id.cn}::uuid FROM generate_series(1,4) n`);
  await db.execute(sql`INSERT INTO lot_compositions (lot_id, seen_box_count, saved_by) VALUES (${id.lot}, 4, ${id.user})`);
  await db.execute(sql`INSERT INTO lot_composition_lines (id, lot_id, seq, name, pieces, cartons, weight_kg, volume_m3, tnved_code) VALUES
    (gen_random_uuid(), ${id.lot}, 1, 'Мышь', 200, 2, 40, 0.5, ${CODE}), (gen_random_uuid(), ${id.lot}, 2, 'Клавиатура', 100, 2, 60, 0.5, null)`);
  const photo = (type: string) => one(sql`INSERT INTO attachments (id, entity_type, entity_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
    VALUES (gen_random_uuid(), ${type}, ${id.lot}, 'photo', ${`x/${randomUUID()}`}, 'a.jpg', 'image/jpeg', 1, ${id.user}) RETURNING id`);
  id.inside = await photo('receipt_lot');
  id.own = await photo('lot_good');
  await db.execute(sql`INSERT INTO lot_good_photos (lot_id, name_key, attachment_id) VALUES (${id.lot}, 'мышь', ${id.own})`);

  id.base = await one(sql`INSERT INTO customs_import_batches (id, file_name, status) VALUES (gen_random_uuid(), ${SFX}, 'ready') RETURNING id`);
  const base = (no: string | null, item: string, days: number, unit: string, price: number, netto: number, value: number) =>
    db.execute(sql`INSERT INTO customs_import_rows (batch_id, tnved_code, name, name_norm, unit, price_per_unit_usd, netto_kg, customs_value_usd, declared_at, declaration_no, item_no)
      VALUES (${id.base}, ${CODE}, 'Мышь компьютерная', 'мышь компьютерная', ${unit}, ${price}, ${netto}, ${value}, ${addDays(today, -days)}, ${no}, ${item})`);
  await base(`${SFX}/FAR`, '1', 10, 'dona', 9, 10, 90);
  await base(`${SFX}/NEAR`, '2', 75, 'dona', 1.3, 10, 13);
  await base(`${SFX}/OLD`, '3', 76, 'dona', 1.25, 10, 12.5);
  // Priced by the kilo: ours is 1.25 $ × 200 шт ÷ 40 kg = 6.25 $/kg.
  await base(`${SFX}/KILO`, '4', 5, 'kg', 7, 10, 70);
  await base(null, '5', 5, 'dona', 1.25, 10, 12.5);
});

afterAll(async () => {
  await db.execute(sql`DELETE FROM customs_import_batches WHERE id = ${id.base}`);
  await db.execute(sql`DELETE FROM boxes WHERE lot_id = ${id.lot}`);
  await db.execute(sql`DELETE FROM batches WHERE id = ${id.truck}`);
  await db.execute(sql`DELETE FROM receipt_lots WHERE id = ${id.lot}`);
  await db.execute(sql`DELETE FROM receipts WHERE id = ${id.receipt}`);
  await db.execute(sql`DELETE FROM attachments WHERE entity_id = ${id.lot}`);
  await db.execute(sql`DELETE FROM clients WHERE id = ${id.client}`);
  await db.execute(sql`UPDATE warehouses SET active = false WHERE id IN (${id.cn}, ${id.uz})`);
  await db.execute(sql`UPDATE users SET active = false WHERE id = ${id.user}`);
  await pgClient.end();
});

const params = () => ({ params: Promise.resolve({ id: id.truck! }) });
const current = async () => {
  const source = (await invoiceSourceRows(id.truck!))!;
  const saved = await savedDraft(id.truck!);
  return { source, saved, lines: draftLines(source.rows, saved?.lines ?? null) };
};
const edit = (line: DraftLine, over: Partial<LineEdit> = {}): LineEdit => ({
  key: line.key, sig: cargoSig(line), name: line.name, code: line.code, unit: line.unit, quantity: String(line.quantity),
  places: line.places === null ? '' : String(line.places), netto: String(line.netto), brutto: String(line.brutto),
  price: line.price === null ? '' : String(line.price), ref: 'keep', stamp: false, drop: false, into: line.into, ...over,
});
const save = async (over: (line: DraftLine) => Partial<LineEdit>, seenRev?: number) => {
  const { source, saved, lines } = await current();
  return saveInvoiceDraft(
    { batchId: id.truck!, seenRev: seenRev ?? saved?.rev ?? 0, answer: NO_MERGE, lines: lines.map((l) => edit(l, over(l))) },
    source.rows, id.user!, { actorId: id.user! },
  );
};
const refs = async (over: Record<string, string>) => {
  const query = new URLSearchParams({ code: CODE, unit: 'шт', quantity: '200', netto: '40', price: '1.25', name: 'Мышь', ...over });
  return refsGet(new Request(`http://x/refs?${query}`), params());
};

describe('«Baza»', () => {
  it('opens on a value, never without one', async () => {
    expect((await refs({ price: '' })).status).toBe(400);
    expect((await refs({ price: '0' })).status).toBe(400);
    expect((await refs({ code: '' })).status).toBe(400);
  });

  it('lists the code’s declarations by column J, equal first, then the nearest; another unit after them', async () => {
    const answer = (await (await refs({})).json()) as RefAnswer;
    // By the piece like ours: 1.30, then 9. By the kilo (7 vs 6.25) only after them.
    expect(answer.rows.map((r) => r.declaration.split('/')[1])).toEqual(['NEAR', 'FAR', 'KILO']);
    expect(answer.rows[2]).toMatchObject({ per: 'kg', value: 7, ours: 6.25 });
    expect(answer.rows.every((r) => r.standing.ok)).toBe(true);
    expect(answer.expired).toBe(1);
  });

  it('outside the kilo codes the index decides first, then the value', async () => {
    const good = (no: string, price: number, kg: number | null) => db.execute(sql`INSERT INTO customs_import_rows (batch_id, tnved_code, name, name_norm, unit, price_per_unit_usd, weight_per_unit_kg, declared_at, declaration_no, item_no)
      VALUES (${id.base}, ${CODE}, 'Мышь', 'индекс', 'dona', ${price}, ${kg}, ${today}, ${`${SFX}/${no}`}, '1')`);
    // Ours: 40 kg ÷ 200 шт = 0.2 kg a piece, 50 $.
    await good('HEAVY', 50, 3);
    await good('EDGE', 55, 0.25);
    await good('LIKE', 51, 0.21);
    await good('OVER', 50, 0.26);
    const answer = (await (await refs({ price: '50' })).json()) as RefAnswer;
    expect(answer.rows.slice(0, 4).map((r) => [r.declaration.split('/')[1], r.indexFits])).toEqual([
      ['LIKE', true], ['EDGE', true], ['OVER', false], ['HEAVY', false],
    ]);
    expect(answer.rows[0]).toMatchObject({ unitKg: 0.21, oursKg: 0.2 });
    // On a row still in kilos no index can be compared: the screen is told the base's unit.
    const kilo = (await (await refs({ price: '6', unit: 'кг', quantity: '40' })).json()) as RefAnswer;
    expect(kilo.baseUnit).toBe('шт');
    expect(kilo.rows.every((r) => r.indexFits === null)).toBe(true);
    await db.execute(sql`DELETE FROM customs_import_rows WHERE batch_id = ${id.base} AND name_norm = 'индекс'`);
  });

  it('a row read before the index column was known still says its index', async () => {
    // 500 $ at 50 $ a piece is 10 pieces; 2.1 kg over them is 0.21 kg each.
    const old = (no: string, value: number | null) => db.execute(sql`INSERT INTO customs_import_rows (batch_id, tnved_code, name, name_norm, unit, price_per_unit_usd, netto_kg, customs_value_usd, declared_at, declaration_no, item_no)
      VALUES (${id.base}, ${CODE}, 'Мышь', 'индекс', 'dona', 50, 2.1, ${value}, ${today}, ${`${SFX}/${no}`}, '1')`);
    await old('NOVALUE', null);
    await old('DERIVED', 500);
    const answer = (await (await refs({ price: '50' })).json()) as RefAnswer;
    expect(answer.rows.slice(0, 2).map((r) => [r.declaration.split('/')[1], r.unitKg, r.indexFits])).toEqual([
      ['DERIVED', 0.21, true], ['NOVALUE', null, false],
    ]);
    await db.execute(sql`DELETE FROM customs_import_rows WHERE batch_id = ${id.base} AND name_norm = 'индекс'`);
  });

  it('one that would expire on the road is shown only when asked for, and says so', async () => {
    const answer = (await (await refs({ old: '1' })).json()) as RefAnswer;
    expect(answer.rows[0]).toMatchObject({ declaration: `${SFX}/OLD`, standing: { ok: false } });
    // A row the file gave no number cannot be a reference.
    expect(answer.rows).toHaveLength(4);
  });
});

describe('the edited invoice', () => {
  it('with no edit the paper is the system’s, with no reference column', async () => {
    const sheet = await readInvoiceSheet(await buildInvoiceXlsx(id.truck!));
    expect(sheet.rows.map((r) => `${r.product} ${r.quantity} ${r.netto}`).sort()).toEqual(['Клавиатура 100 60', 'Мышь 200 40']);
    expect((sheet.sheet.getRow(sheet.headRow).values as unknown[]).includes(DOC.customsRef)).toBe(false);
  });

  it('a good shows its own picture, else the inside of its cargo', async () => {
    const { lines } = await current();
    const photos = await linePhotos(lines);
    expect(photos.get(lines.find((l) => l.name === 'Мышь')!.key)).toBe(id.own);
    expect(photos.get(lines.find((l) => l.name === 'Клавиатура')!.key)).toBe(id.inside);
  });

  it('prints what the person typed, the reference in a hidden last column, and touches nothing else', async () => {
    const near = ((await (await refs({})).json()) as RefAnswer).rows[0]!;
    const result = await save((l) => (l.name === 'Мышь' ? { netto: '38', brutto: '41.5', quantity: '210', price: '1.25', ref: near.id } : {}));
    expect(result).toEqual({ ok: true });
    const sheet = await readInvoiceSheet(await buildInvoiceXlsx(id.truck!));
    const mouse = sheet.rows.find((r) => r.product === 'Мышь')!;
    expect(mouse).toMatchObject({ netto: 38, brutto: 41.5, quantity: 210, code: CODE });
    expect(sheet.sheet.getRow(mouse.row).getCell(sheet.cols.price).value).toBe(1.25);
    const keyboard = sheet.rows.find((r) => r.product === 'Клавиатура')!;
    // No price known: an empty cell, never a figure of ours.
    expect(sheet.sheet.getRow(keyboard.row).getCell(sheet.cols.price).value || null).toBeNull();
    const head = sheet.sheet.getRow(sheet.headRow).values as unknown[];
    const col = head.indexOf(DOC.customsRef);
    expect(col).toBe(head.length - 3);
    // Nothing is inside another good: no such column at all.
    expect(head).not.toContain(DOC.addedGoods);
    expect(head[col + 2]).toBe(DOC.customsRefBase);
    expect(head[col + 1]).toBe(DOC.customsRefDate);
    expect([sheet.cols.marks, col, col + 1, col + 2].map((c) => sheet.sheet.getColumn(c).hidden)).toEqual([true, true, true, true]);
    // The base's value of the chosen declaration, beside it.
    expect(sheet.sheet.getRow(mouse.row).getCell(col + 2).value).toBe(1.3);
    expect(sheet.sheet.getRow(mouse.row).getCell(col + 2).numFmt).toContain('$/шт');
    expect(sheet.sheet.getRow(mouse.row).getCell(col + 1).value).toBe(addDays(today, -75).split('-').reverse().join('.'));
    expect(sheet.sheet.getRow(mouse.row).getCell(col).value).toBe(`${SFX}/NEAR · № 2`);
    const [lot] = (await db.execute(sql`SELECT total_weight_kg::float8 kg FROM receipt_lots WHERE id = ${id.lot}`)) as unknown as { kg: number }[];
    expect(lot!.kg).toBe(100);
    const groups = (await (await groupsGet(new Request('http://x'), params())).json()) as { groups: unknown[] };
    expect(groups.groups).toEqual([]);
  });

  it('two people: the second save on an old screen is refused', async () => {
    expect(await save(() => ({}), 0)).toEqual({ ok: false, error: 'stale' });
    expect(await save(() => ({}))).toEqual({ ok: true });
    expect((await savedDraft(id.truck!))!.rev).toBe(2);
  });

  it('the reference outlives the file it was read from', async () => {
    await db.execute(sql`UPDATE customs_import_batches SET status = 'failed' WHERE id = ${id.base}`);
    expect(await save(() => ({}))).toEqual({ ok: true });
    expect((await savedDraft(id.truck!))!.lines.find((l) => l.name === 'Мышь')!.ref?.declaration).toBe(`${SFX}/NEAR`);
  });

  it('a good put inside another: one row, the good written out in a VISIBLE column when its code differs, and it is undone', async () => {
    const mouseKey = (await current()).lines.find((l) => l.name === 'Мышь')!.key;
    expect(await save((l) => (l.name === 'Клавиатура' ? { into: mouseKey, places: '1', netto: '1.5', brutto: '2' } : { places: '3' }))).toEqual({ ok: true });
    const sheet = await readInvoiceSheet(await buildInvoiceXlsx(id.truck!));
    expect(sheet.rows.map((r) => [r.product, r.places, r.netto, sheet.sheet.getRow(r.row).getCell(sheet.cols.brutto).value])).toEqual([
      ['Мышь', 4, 39.5, 43.5],
    ]);
    expect(sheet.rows[0]!.redMarks).toHaveLength(1);
    const added = (sheet.sheet.getRow(sheet.headRow).values as unknown[]).indexOf(DOC.addedGoods);
    expect(String(sheet.sheet.getRow(sheet.rows[0]!.row).getCell(added).value)).toContain('100 шт, нетто 1.5 кг, брутто 2 кг, мест 1');
    // Right after the red sticker; the paper names this good nowhere else, so it is seen.
    expect(added).toBe(sheet.cols.marks + 1);
    expect(sheet.sheet.getColumn(added).hidden).toBeFalsy();
    expect(sheet.sheet.getColumn(sheet.cols.marks).hidden).toBe(true);
    // The live formulas moved with the columns.
    const line = sheet.rows[0]!.row;
    expect(sheet.rows[0]!.amount).toBe(`${sheet.letters.price}${line}*${sheet.letters.quantity}${line}`);
    expect(sheet.totals.brutto).toBe(`SUM(${sheet.letters.brutto}${line}:${sheet.letters.brutto}${line})`);
    // The same good inside its own kind says nothing new: the column is the team's again.
    expect(await save((l) => (l.name === 'Клавиатура' ? { code: CODE, price: '1.25' } : {}))).toEqual({ ok: true });
    const same = await readInvoiceSheet(await buildInvoiceXlsx(id.truck!));
    expect(same.rows).toHaveLength(1);
    expect(same.sheet.getColumn(added).hidden).toBe(true);
    // Its own figures were never touched: taken out, it stands as it was typed.
    expect(await save((l) => (l.name === 'Клавиатура' ? { into: null, code: '', price: '' } : {}))).toEqual({ ok: true });
    const apart = await readInvoiceSheet(await buildInvoiceXlsx(id.truck!));
    expect(apart.rows.map((r) => [r.product, r.places, r.netto, r.brutto])).toEqual([['Мышь', 3, 38, 41.5], ['Клавиатура', 1, 1.5, 2]]);
  });

  it('back to the system’s invoice, and the truck’s history keeps both', async () => {
    const { rev } = (await savedDraft(id.truck!))!;
    expect(await clearInvoiceDraft({ batchId: id.truck!, seenRev: rev + 1 }, { actorId: id.user! })).toEqual({ ok: false, error: 'stale' });
    expect(await clearInvoiceDraft({ batchId: id.truck!, seenRev: rev }, { actorId: id.user! })).toEqual({ ok: true });
    expect(await savedDraft(id.truck!)).toBeNull();
    const rows = (await db.execute(sql`SELECT count(*)::int n FROM audit_log WHERE entity_id = ${id.truck} AND after ? 'invoiceDraft'`)) as unknown as { n: number }[];
    expect(rows[0]!.n).toBe(7);
  });
});

it('a good renamed in place keeps its picture; a removed one gives it to nobody', async () => {
  await carryGoodPhotos(id.lot!, [{ name: 'Мышь' }, { name: 'Клавиатура' }], [{ name: 'Мышка' }, { name: 'Клавиатура' }]);
  expect([...(await goodPhotosFor([id.lot!])).get(id.lot!)!]).toEqual([['мышка', id.own]]);
  await carryGoodPhotos(id.lot!, [{ name: 'Мышка' }, { name: 'Клавиатура' }], [{ name: 'Клавиатура' }, { name: 'Мышка' }]);
  expect([...(await goodPhotosFor([id.lot!])).get(id.lot!)!]).toEqual([['мышка', id.own]]);
});
