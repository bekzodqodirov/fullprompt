import { describe, expect, it } from 'vitest';
import { actLines, actRowText, type handoverActRows } from '@/modules/wms/documents/handover-act';

/**
 * What the act LISTS (docs/YUK-BERISH.md §7): a carton by its code when
 * somebody held it, one line «× 45» for the cartons of a lot that left by a
 * count. Both sides sign this sheet, so the two ways it can be wrong are a
 * code nobody read — the system's guess signed by a customer — and a total
 * that is not what was handed over.
 */
type Row = Awaited<ReturnType<typeof handoverActRows>>[number];

/** Only what the listing reads: the lot, the code, who picked it. */
function row(lotId: string, code: string, counted: boolean, over: { letter?: string; zh?: string; ru?: string | null } = {}): Row {
  return {
    box: { lotId, shortCode: code },
    letter: over.letter ?? 'A',
    productNameZh: over.zh ?? '键盘',
    productNameRu: over.ru ?? null,
    counted,
  } as unknown as Row;
}
const printed = (rows: Row[]) => actLines(rows).map((line) => [line.code, line.n]);

describe('the lines of a handover act', () => {
  it('nothing handed over is no lines', () => {
    expect(actLines([])).toEqual([]);
  });

  it('scanned cartons are printed one by one, each by its own code', () => {
    expect(printed([row('L1', 'B1', false), row('L1', 'B2', false)])).toEqual([
      ['B1', 1],
      ['B2', 1],
    ]);
  });

  it('counted cartons of a lot are ONE line with their number and no code', () => {
    const rows = Array.from({ length: 450 }, (_, at) => row('L1', `B${at}`, true));
    expect(printed(rows)).toEqual([[null, 450]]);
  });

  it('a lot half scanned and half counted keeps the read codes and counts the rest', () => {
    // The keeper scanned three to be sure and typed 5: the cartons are ordered
    // by number, so the counted ones stand on both sides of a scanned one.
    expect(
      printed([row('L1', 'B1', true), row('L1', 'B2', false), row('L1', 'B3', true), row('L1', 'B4', false), row('L1', 'B5', false)]),
    ).toEqual([
      [null, 2],
      ['B2', 1],
      ['B4', 1],
      ['B5', 1],
    ]);
  });

  it('two lots are two lines — by the LOT, never by a letter or a name they share', () => {
    // «GS777-A» of two prixods: one letter, one Chinese name, two lots of cargo.
    const rows = [row('L1', 'B1', true), row('L2', 'B2', true), row('L1', 'B3', true), row('L2', 'B4', true), row('L2', 'B5', true)];
    expect(printed(rows)).toEqual([
      [null, 2],
      [null, 3],
    ]);
  });

  it('adds up to «Передано коробок» whatever the mixture, and moves nothing it was given', () => {
    const rows = Array.from({ length: 97 }, (_, at) => row(`L${at % 4}`, `B${at}`, at % 3 !== 0));
    const before = structuredClone(rows);
    const lines = actLines(rows);
    expect(lines.reduce((sum, line) => sum + line.n, 0)).toBe(97);
    // 33 multiples of three below 97 were read by a scanner, and four lots were counted.
    expect(lines.filter((line) => line.code !== null)).toHaveLength(33);
    expect(lines.filter((line) => line.code === null)).toHaveLength(4);
    expect(rows).toEqual(before);
    // Asked twice — the page is laid out from it — it answers the same, not the double.
    expect(actLines(rows).reduce((sum, line) => sum + line.n, 0)).toBe(97);
  });

  it('a counted line prints the lot’s goods and its number, and no carton code anywhere', () => {
    const [line] = actLines([row('L1', 'SECRET1', true, { ru: 'Клавиатура' }), row('L1', 'SECRET2', true, { ru: 'Клавиатура' })]);
    const text = actRowText(`GS777-A   × ${line!.n} кор.`, line!.row.productNameZh, line!.row.productNameRu, () => true);
    expect(text).toBe('GS777-A   × 2 кор.   键盘 (Клавиатура)');
  });
});
