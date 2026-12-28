import { describe, expect, it } from 'vitest';
import { invoiceFacts } from '@/modules/wms/calc/intake';
import { normalizeRowUnit, parseGoodsLine, routeAmount, scaledUnitOf, unitOf } from '@/modules/wms/calc/units';
import { readUnit } from '@/modules/wms/customs/import-parse';
import { parseGoods } from '@/modules/wms/deals/goods-import';

/**
 * Units that are a multiple of ours — tonnes, grams, thousands of pieces (the
 * owner, 2026-12-28: «kg shtukdan boshqa birliklarda hatolar»). Before this
 * the figure left the priced columns, or 5 tonnes was priced as 5 kg.
 */

type Row = (string | number | null)[];
const facts = (rows: Row[]) =>
  invoiceFacts(parseGoods(rows).goods).map((g) => ({ name: g.name, quantity: g.quantity, kg: g.weightKg }));

describe('a unit in a field of its own', () => {
  it('is converted to the column that is priced', () => {
    expect(routeAmount(5, 'т')).toEqual({ weightKg: 5000 });
    expect(routeAmount(120, 'гр.')).toEqual({ weightKg: 0.12 });
    expect(routeAmount(50, 'тыс. шт')).toEqual({ quantity: 50000 });
    expect(routeAmount(50, 'ming dona')).toEqual({ quantity: 50000 });
  });

  it('leaves a word that is no multiple of ours unread', () => {
    expect(routeAmount(1200, 'м')).toEqual({ unknownUnit: 'м', value: 1200 });
    expect(scaledUnitOf('рулон')).toBeNull();
  });

  it('is not a unit of the free-text readers', () => {
    expect(unitOf('т')).toBeNull();
  });

  it('clears the word with the move, so a second save does not multiply again', () => {
    const row = { quantity: 50, unit: 'тыс. шт', weightKg: null, volumeM3: null, measureUnit: null, measureQty: null };
    const first = normalizeRowUnit(row);
    expect(first).toMatchObject({ moved: true, to: 'dona', patch: { quantity: 50000, unit: null } });
    if (!first.moved) throw new Error('unreachable');
    expect(normalizeRowUnit(first.patch)).toEqual({ moved: false });
  });
});

describe('a typed line', () => {
  it('keeps the thousand beside the kilos', () => {
    expect(parseGoodsLine('Vint 50 тыс. шт 300 кг')).toMatchObject({ name: 'Vint', quantity: 50000, weightKg: 300 });
  });
  it('reads tonnes from a column of their own', () => {
    expect(parseGoodsLine('Ruda, 5, т')).toMatchObject({ name: 'Ruda', weightKg: 5000 });
  });
  it('leaves the crane its name', () => {
    expect(parseGoodsLine('Kran 5 t 1 dona')).toMatchObject({ name: 'Kran 5 t', quantity: 1, weightKg: null });
  });
});

describe('a sheet whose header or unit column carries the multiple', () => {
  it('the unit column', () => {
    expect(facts([['Наименование', 'Кол-во', 'Ед. изм.', 'Цена'], ['Руда', 5, 'т', 100], ['Винт', 50, 'тыс. шт', 3]])).toEqual([
      { name: 'Руда', quantity: null, kg: 5000 },
      { name: 'Винт', quantity: 50000, kg: null },
    ]);
  });
  it('the header of the count', () => {
    expect(facts([['Наименование', 'Кол-во, т', 'Цена'], ['Руда', 5, 100], ['Песок', 7, 100]]).map((g) => g.kg)).toEqual([5000, 7000]);
    expect(
      facts([['Наименование', 'Кол-во, тыс. шт', 'Ед. изм.'], ['Винт', 5, 'шт'], ['Гайка', 7, 'шт']]).map((g) => g.quantity),
    ).toEqual([5000, 7000]);
  });
  it('the header of the weight, unless the cell names its own unit', () => {
    expect(facts([['Наименование', 'Вес, т', 'Цена'], ['Руда', 5, 100], ['Песок', '7 кг', 100]]).map((g) => g.kg)).toEqual([5000, 7]);
  });
  it('a year and GROSS are not grams', () => {
    expect(facts([['Наименование', 'Кол-во на 2026 г', 'Weight, GR'], ['Винт', 5, 2], ['Гайка', 7, 3]])).toEqual([
      { name: 'Винт', quantity: 5, kg: 2 },
      { name: 'Гайка', quantity: 7, kg: 3 },
    ]);
  });
});

describe('the quarterly declarations', () => {
  it.each([
    ['тыс шт', 'dona', 1000],
    ['1000 шт', 'dona', 1000],
    ['т', 'kg', 1000],
    ['г', 'kg', 0.001],
    ['кв. метр', 'm2', 1],
    ['пары', 'juft', 1],
    ['литров', 'litr', 1],
  ])('%s', (word, unit, per) => {
    expect(readUnit(word)).toEqual({ unit, per });
  });
  it('an unknown word is still refused', () => {
    expect(readUnit('рулон')).toBeNull();
  });
});
