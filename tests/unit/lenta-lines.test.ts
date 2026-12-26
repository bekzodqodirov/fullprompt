import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LENTA_KEYS, linesOfAudit, type LentaAuditRow } from '../../src/modules/wms/batches/lenta-lines';

const T0 = Date.UTC(2026, 11, 1, 8, 0, 0);
let n = 0;
const row = (after: Record<string, unknown> | null, over: Partial<LentaAuditRow> & { min?: number } = {}): LentaAuditRow => {
  n += 1;
  const { min = n, ...rest } = over;
  return { id: String(n), actorId: 'u1', actorName: 'Aziz', action: 'update', before: null, after, createdAt: new Date(T0 + min * 60_000), ...rest };
};
const one = (r: LentaAuditRow) => {
  const lines = linesOfAudit([r]);
  expect(lines).toHaveLength(1);
  return lines[0]!;
};

describe('a truck’s audit row reads as a sentence', () => {
  it('the road: loaded, departed, unloaded short, closed, cancelled with its reason', () => {
    const s = { action: 'status_change' };
    expect(one(row({ finishLoading: true, loaded: 410, shortLoaded: 2 }, s))).toMatchObject({ key: 'loadingDone', params: { n: 410, short: 2 } });
    expect(one(row({ status: 'in_transit', boxCount: 410 }, s))).toMatchObject({ key: 'departed', params: { n: 410 } });
    expect(one(row({ status: 'unloaded', missing: 3 }, s))).toMatchObject({ key: 'unloaded', params: { missing: 3 } });
    expect(one(row({ status: 'closed' }, s))).toMatchObject({ key: 'closed' });
    expect(one(row({ status: 'cancelled', reason: 'xato' }, s))).toMatchObject({ key: 'cancelled', note: 'xato' });
  });

  it('the answers given at «Jo‘natish»: an invoice a line, what stayed behind under it, then the refunds', () => {
    const invoice = (code: string, given: boolean, away: string[]) => ({ code, number: `YW-${code}`, prixods: 3, boxes: 40, hasFile: true, away, given });
    const lines = linesOfAudit([
      row(
        {
          status: 'in_transit', boxCount: 80, taxRefundOverride: 'shoshilinch — YW-9',
          departAnswers: { invoices: [invoice('GS1', true, []), invoice('GS2', false, ['GS2 (YW-7): 4 📦 KA'])], taxRefund: { given: false, count: 2, codes: ['GS1', 'GS9'] } },
        },
        { action: 'status_change' },
      ),
    ]).reverse();
    expect(lines.map((l) => [l.key, l.params, l.note])).toEqual([
      ['departed', { n: 80 }, undefined],
      ['departInvoiceYes', { name: 'GS1 (YW-GS1)', prixods: 3, n: 40 }, undefined],
      ['departInvoiceNo', { name: 'GS2 (YW-GS2)', prixods: 3, n: 40 }, '⚠️ GS2 (YW-7): 4 📦 KA'],
      ['departRefundNo', { n: 2, codes: 'GS1, GS9' }, undefined],
      ['departRefundPassed', {}, 'shoshilinch — YW-9'],
    ]);
  });

  it('a plate and a driver typed in one save are two facts; an unmoved plate says nothing', () => {
    const lines = linesOfAudit([
      row({ vehiclePlate: '01B222BB', driverName: 'Olim', driverPhone: '+998901112233' }, { before: { vehiclePlate: '01A111AA' } }),
    ]);
    expect(lines.map((l) => [l.key, l.params]).sort()).toEqual([
      ['driver', { who: 'Olim · +998901112233' }],
      ['plateChanged', { from: '01A111AA', to: '01B222BB' }],
    ]);
  });

  it('a reroute names warehouses by id for the reader to resolve', () => {
    expect(one(row({ destWarehouseId: 'w2', reason: 'mijoz' }, { before: { destWarehouseId: 'w1' } }))).toMatchObject({
      key: 'rerouted',
      refs: { from: { kind: 'warehouse', id: 'w1' }, to: { kind: 'warehouse', id: 'w2' } },
      note: 'mijoz',
    });
  });

  it('counting lot by lot in one sitting is ONE line with each lot’s last number', () => {
    const c = (lot: string, arrived: number, min: number, actorId = 'u1') => row({ countAccept: { lot, arrived } }, { min, actorId });
    const lines = linesOfAudit([c('GS1-A', 5, 100), c('GS2-B', 7, 101), c('GS1-A', 6, 102), c('GS3-C', 1, 103, 'u2'), c('GS1-A', 9, 200)]);
    expect(lines.map((l) => l.params.lots)).toEqual(['GS1-A — 9', 'GS3-C — 1', 'GS1-A — 6, GS2-B — 7']);
  });

  it('the company’s results carry their own fence, and a shape nobody named is printed, not dropped', () => {
    expect(one(row({ profitTracked: true }, { before: { profitTracked: false } })).results).toBe(true);
    expect(one(row({ somethingNew: 5 }, { before: { somethingNew: 4 } }))).toMatchObject({ key: 'other', field: { key: 'somethingNew', after: 5 } });
  });

  it('a deleted note leaves its author, never its words', () => {
    expect(one(row({ noteDeleted: { author: 'Olim', noteId: 'x' } }))).toMatchObject({ key: 'noteDeleted', params: { author: 'Olim' } });
  });
});

it('every sentence exists in every language (a missing key throws at render)', () => {
  for (const locale of ['ru', 'uz', 'zh-CN', 'en']) {
    const lines = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).batchLenta.lines;
    expect(Object.keys(lines).sort(), locale).toEqual([...LENTA_KEYS].sort());
  }
});
