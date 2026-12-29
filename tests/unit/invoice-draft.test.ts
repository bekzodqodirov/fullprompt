import { describe, expect, it } from 'vitest';
import { applyEdits, cargoSig, draftLines, printedLines, type DraftLine, type LineEdit, type SavedLine } from '@/modules/wms/documents/invoice-draft';
import { oldestUsableDate, refStanding, refText, type InvoiceRef } from '@/modules/wms/documents/invoice-ref';
import type { InvoiceSourceRow } from '@/modules/wms/documents/invoice-rows';

/** The edited truck invoice (docs/FURA-INVOYSI.md), its pure half. */

const row = (lotId: string, name: string, over: Partial<InvoiceSourceRow> = {}): InvoiceSourceRow => ({
  lot: { lotId, label: `GS1-${lotId}`, lines: 1 },
  name,
  code: '6403120000',
  unit: 'шт',
  pieces: 10,
  places: 1,
  kgTenths: 500,
  estimate: null,
  scope: 'firm:',
  taxRefund: false,
  ...over,
});

const REF: InvoiceRef = { declaration: '08004/29.06.2026/0005365', item: '2', declaredAt: '2026-06-29', name: 'Обувь', unit: 'kg', priceUsd: 5 };

const editOf = (line: DraftLine, over: Partial<LineEdit> = {}): LineEdit => ({
  key: line.key,
  sig: cargoSig(line),
  name: line.name,
  code: line.code,
  unit: line.unit,
  quantity: String(line.quantity),
  places: line.places === null ? '' : String(line.places),
  netto: String(line.netto),
  brutto: String(line.brutto),
  price: line.price === null ? '' : String(line.price),
  ref: 'keep',
  stamp: false,
  drop: false,
  ...over,
});

/** What the service stores for a saved line. */
function save(lines: DraftLine[], edits: LineEdit[], refs = new Map<string, InvoiceRef>()): SavedLine[] {
  const result = applyEdits(lines, edits, refs);
  if (!result.ok) throw new Error(result.error);
  return result.lines.map(({ line, next, members }, i) => ({
    ...next, id: `id-${i}`, members, marks: line.marks, estimate: line.estimate, taxRefund: line.taxRefund,
  }));
}

describe('a reference lives 90 days and must outlive the road', () => {
  // Worked by hand: 2026-06-29 + 90 days = 2026-09-27; minus 15 = 2026-09-12.
  it('the last day an invoice may use it', () => {
    expect(refStanding('2026-06-29', '2026-09-12')).toEqual({ ok: true, until: '2026-09-27' });
    expect(refStanding('2026-06-29', '2026-09-13')).toEqual({ ok: false, until: '2026-09-27' });
    expect(oldestUsableDate('2026-09-12')).toBe('2026-06-29');
  });
  it('no date in the base is never «valid»', () => {
    expect(refStanding(null, '2026-09-12')).toEqual({ ok: false, until: null });
  });
  it('is written as F and G', () => {
    expect(refText(REF)).toBe('08004/29.06.2026/0005365 · № 2');
  });
});

describe('the paper never forgets cargo and never declares cargo that is not aboard', () => {
  const source = [row('a', 'Обувь'), row('b', 'Чай', { code: '0902100000' })];

  it('typed figures stand; the cargo behind them is the server’s', () => {
    const lines = draftLines(source, null);
    const saved = save(lines, [
      editOf(lines[0]!, { netto: '45', brutto: '52,5', quantity: '12', price: '3.25', ref: '9' }),
      editOf(lines[1]!),
    ], new Map([['9', REF]]));
    const again = draftLines(source, saved);
    expect(again[0]).toMatchObject({ netto: 45, brutto: 52.5, quantity: 12, price: 3.25, ref: REF, changed: false, gone: false, saved: true });
    expect(again).toHaveLength(2);
  });

  it('cargo that joins is appended and printed; cargo that leaves is shown and not printed', () => {
    const lines = draftLines(source, null);
    const saved = save(lines, lines.map((l) => editOf(l)));
    const after = draftLines([source[0]!, row('c', 'Кофе', { code: '0901210000' })], saved);
    expect(after.map((l) => [l.name, l.gone, l.saved])).toEqual([
      ['Обувь', false, true],
      ['Чай', true, true],
      ['Кофе', false, false],
    ]);
    expect(printedLines(after).map((l) => l.name)).toEqual(['Обувь', 'Кофе']);
  });

  it('a re-weighed lot is flagged and the typed figures stay until «Ko‘rdim»', () => {
    const lines = draftLines(source, null);
    const saved = save(lines, [editOf(lines[0]!, { brutto: '60' }), editOf(lines[1]!)]);
    const reweighed = [{ ...source[0]!, kgTenths: 700 }, source[1]!];
    const flagged = draftLines(reweighed, saved);
    expect(flagged[0]).toMatchObject({ changed: true, brutto: 60 });
    const kept = draftLines(reweighed, save(flagged, flagged.map((l) => editOf(l))));
    expect(kept[0]!.changed).toBe(true);
    const seen = draftLines(reweighed, save(flagged, flagged.map((l) => editOf(l, { stamp: true }))));
    expect(seen[0]).toMatchObject({ changed: false, brutto: 60 });
  });
});

describe('refusals name the row', () => {
  const lines = draftLines([row('a', 'Обувь')], null);
  const one = (over: Partial<LineEdit>) => applyEdits(lines, [editOf(lines[0]!, over)], new Map());

  it.each([
    [{ netto: '60', brutto: '50' }, 'net_over_gross'],
    [{ code: '12' }, 'bad_code'],
    [{ quantity: 'abc' }, 'bad_number'],
    [{ price: '-1' }, 'bad_number'],
    [{ name: '  ' }, 'no_name'],
    [{ ref: '404' }, 'ref_missing'],
    [{ drop: true }, 'not_gone'],
  ] as const)('%o → %s', (over, error) => {
    expect(one(over)).toEqual({ ok: false, error, key: lines[0]!.key });
  });

  it('cargo that moved between the screen and the save is refused whole', () => {
    const moved = draftLines([row('a', 'Обувь', { kgTenths: 900 })], null);
    expect(applyEdits(moved, [editOf(lines[0]!)], new Map())).toEqual({ ok: false, error: 'changed' });
    expect(applyEdits(lines, [], new Map())).toEqual({ ok: false, error: 'changed' });
  });

  it('no price is no price, never a zero', () => {
    const read = one({ price: '' });
    expect(read.ok && read.lines[0]!.next.price).toBeNull();
  });
});
