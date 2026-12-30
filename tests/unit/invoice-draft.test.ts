import { describe, expect, it } from 'vitest';
import { applyEdits, cargoSig, draftLines, type DraftLine, type LineEdit, type SavedLine } from '@/modules/wms/documents/invoice-draft';
import { foldRows, guestNote } from '@/modules/wms/documents/invoice-fold';
import { nettoByTare } from '@/modules/wms/documents/invoice-tare';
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
  into: line.into,
  ...over,
});

/** What the service stores for a saved line. */
function save(lines: DraftLine[], edits: LineEdit[], refs = new Map<string, InvoiceRef>()): SavedLine[] {
  const result = applyEdits(lines, edits, refs);
  if (!result.ok) throw new Error(result.error);
  return result.lines.map(({ line, next, members }, i) => ({
    ...next, id: `id-${i}`, members, marks: line.marks, estimate: line.estimate, taxRefund: line.taxRefund, into: null,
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
    expect(foldRows(after).map((r) => r.name)).toEqual(['Обувь', 'Кофе']);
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

describe('a light good put inside another (the owner, 2026-12-30)', () => {
  const three = () =>
    draftLines(
      [
        row('A', 'Станок', { kgTenths: 5000, places: 10 }),
        row('B', 'Винты', { code: '7318150000', kgTenths: 8, places: 1 }),
        row('C', 'Станок малый', { kgTenths: 20, places: 2, pieces: 3 }),
      ],
      null,
    );
  const folded = (over: Record<string, Partial<LineEdit>> = {}) => {
    const lines = three();
    const host = lines[0]!.key;
    const edits = lines.map((l) => editOf(l, { ...(l === lines[0] ? {} : { into: host }), ...over[l.name] }));
    return applyEdits(lines, edits, new Map());
  };
  const rowsOf = (result: ReturnType<typeof folded>) => {
    if (!result.ok) throw new Error(result.error);
    return foldRows(result.lines.map(({ line, next, into }) => ({ ...line, ...next, into })));
  };

  it('the host takes the places and the brutto; the same code joins its count too, another code is written out beside the row', () => {
    const rows = rowsOf(folded());
    expect(rows.map((r) => [r.name, r.line.code, r.quantity, r.places, r.netto, r.brutto])).toEqual([
      ['Станок, Станок малый', '6403120000', 13, 13, 502.8, 502.8],
    ]);
    // Nothing is lost and nothing is counted twice: 500 + 0.8 + 2 kg, 10 + 1 + 2 places.
    expect(rows.reduce((sum, r) => sum + r.netto, 0)).toBeCloseTo(502.8, 6);
    expect(rows[0]!.marks).toEqual([
      { text: 'GS1-A', red: false },
      { text: 'GS1-B', red: true },
      { text: 'GS1-C', red: true },
    ]);
    expect(rows[0]!.guests.map((g) => guestNote(g.line, g.merged))).toEqual([
      'Винты, ТН ВЭД 7318150000: 10 шт, нетто 0.8 кг, брутто 0.8 кг, мест 1',
      'Станок малый, ТН ВЭД 6403120000: 3 шт, нетто 2 кг, брутто 2 кг, мест 2, тот же товар, учтён в количестве',
    ]);
    // Another good's value joins the row's amount; the same good's is in the count already.
    const priced = rowsOf(folded({ Станок: { price: '5' }, 'Станок малый': { price: '5' }, Винты: { price: '1.25' } }))[0]!;
    expect([priced.quantity, priced.extraAmount]).toEqual([13, 12.5]);
    expect(guestNote(priced.guests[0]!.line, false)).toContain('стоимость 12.5 $');
  });

  it('one code at two prices or units is written out, never counted together; another declarant’s cargo is never inside', () => {
    const host = (over: Partial<LineEdit>) => {
      const rows = rowsOf(folded({ 'Станок малый': over }));
      expect(rows).toHaveLength(1);
      return [rows[0]!.name, rows[0]!.quantity, rows[0]!.guests.map((g) => g.merged)];
    };
    expect(host({ price: '5' })).toEqual(['Станок', 10, [false, false]]);
    expect(host({ unit: 'компл' })).toEqual(['Станок', 10, [false, false]]);
    const scoped = draftLines([row('A', 'Станок'), row('C', 'Станок', { scope: 'client:GS2' })], null);
    expect(foldRows([scoped[0]!, { ...scoped[1]!, into: scoped[0]!.key }])).toHaveLength(2);
  });

  it('never inside itself or inside a good that is itself inside another; a host off the truck lets go', () => {
    const lines = three();
    const [a, b, c] = lines.map((l) => l.key);
    const go = (into: (string | null)[]) => applyEdits(lines, lines.map((l, i) => editOf(l, { into: into[i]! })), new Map());
    expect(go([a!, null, null])).toMatchObject({ ok: false, error: 'bad_host' });
    expect(go([null, a!, b!])).toMatchObject({ ok: false, error: 'bad_host', key: c });
    expect(go([null, 'nobody', null])).toMatchObject({ ok: true });
    const rows = foldRows([{ ...lines[0]!, gone: true }, { ...lines[1]!, into: a! }]);
    expect(rows.map((r) => [r.name, r.brutto])).toEqual([['Винты', 0.8]]);
  });
});

describe('netto = brutto − places × packing', () => {
  it('comes off the row that states the places; what cannot be said is named, never written', () => {
    const got = nettoByTare(
      [
        { key: 'a', places: 8, brutto: 120 },
        { key: 'inside', places: 'part', brutto: 3 },
        { key: 'none', places: null, brutto: 5 },
        { key: 'light', places: 2, brutto: 2 },
      ],
      1,
    );
    expect(Object.fromEntries([...got].map(([k, r]) => [k, r.netto ?? r.problem]))).toEqual({
      a: 112, inside: 3, none: 'no_places', light: 'too_light',
    });
    expect(nettoByTare([{ key: 'a', places: 3, brutto: 10 }], 0.35).get('a')).toEqual({ netto: 8.95, problem: null });
  });
});
