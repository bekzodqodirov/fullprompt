import { describe, expect, it } from 'vitest';
import { linesOfAudit, type LentaAuditRow } from '../../src/modules/wms/batches/lenta-lines';
import { TRIP_MONEY_KEYS, tripDrafts } from '../../src/modules/wms/pickups/lenta-lines';

const drafts = tripDrafts({
  stop: (id) => ({ s1: 'Yiwu zavod' })[id],
  factory: (id) => ({ f1: 'Yiwu zavod', f2: 'Foshan zavod' })[id],
});
const said = (after: Record<string, unknown> | null, over: Partial<LentaAuditRow> = {}) =>
  linesOfAudit(
    [{ id: '1', actorId: 'u', actorName: 'Aziz', action: 'update', before: null, after, createdAt: new Date(), ...over }],
    drafts,
  )
    .reverse()
    .map((line) => [line.key, line.params, line.note ?? null]);

const header = { destWarehouseId: 'w1', vehiclePlate: 'A1', driverName: 'Li', driverPhone: '1', plannedOn: '2026-12-20', note: null };

describe('a factory trip’s audit row reads as a sentence', () => {
  it('the road: stops, the cargo list, collected, closed by itself and by hand, cancelled', () => {
    expect(said({ addStop: 'f2' })).toEqual([['stopAdded', { factory: 'Foshan zavod' }, null]]);
    expect(said({ removeStop: 'gone', factoryId: 'f2' })).toEqual([['stopRemoved', { factory: 'Foshan zavod' }, null]]);
    expect(said({ stopLines: 's1', lines: 3 })).toEqual([['stopLines', { factory: 'Yiwu zavod', n: 3 }, null]]);
    expect(said({ collected: 's1', driverBoxes: null })).toEqual([['collected', { factory: 'Yiwu zavod' }, null]]);
    expect(said({ status: 'closed', closeKind: 'auto' })).toEqual([['tripClosedSelf', {}, null]]);
    expect(said({ status: 'closed', closeKind: 'manual', closeReason: 'bermadi', noCostReason: 'zavod to‘ladi' })).toEqual([
      ['tripClosed', {}, 'bermadi'],
      ['noCost', {}, 'zavod to‘ladi'],
    ]);
    expect(said({ reason: 'xato' }, { action: 'void' })).toEqual([['tripCancelled', {}, 'xato']]);
  });

  it('a row from before the factory was kept says «—» and never an id', () => {
    expect(said({ removeStop: 'gone' })).toEqual([['stopRemoved', { factory: '—' }, null]]);
  });

  it('a saved header says what moved, nothing when nothing did, and only «saved» when no «before» was kept', () => {
    expect(said(header, { before: header })).toEqual([]);
    expect(said({ ...header, vehiclePlate: 'B2', plannedOn: null, note: 'ikki qavat' }, { before: header })).toEqual([
      ['plateChanged', { from: 'A1', to: 'B2' }, null],
      ['plannedOnOff', {}, null],
      ['tripNote', {}, 'ikki qavat'],
    ]);
    expect(said({ ...header, driverPhone: '2' }, { before: header })).toEqual([['driver', { who: 'Li · 2' }, null]]);
    expect(said(header)).toEqual([['headerSaved', {}, null]]);
  });

  it('«no cost» is money, and an unknown shape is printed rather than dropped', () => {
    expect(said({ noCostReason: 'x', noCostBy: 'u' })).toEqual([['noCost', {}, 'x']]);
    expect(said({ noCostReason: null, noCostBy: null })).toEqual([['noCostOff', {}, null]]);
    expect(TRIP_MONEY_KEYS.has('noCost') && TRIP_MONEY_KEYS.has('noCostOff')).toBe(true);
    expect(said({ somethingNew: 5 })).toEqual([['other', {}, null]]);
  });
});
