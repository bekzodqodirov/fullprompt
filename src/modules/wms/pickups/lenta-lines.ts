import { driverDraft, obj, plateDraft, str, num, type LentaAuditRow, type LentaDraft } from '../batches/lenta-lines';

/** The factories behind the ids a trip's audit recorded: by stop while the stop stands, by factory always. */
export interface TripNames {
  stop(id: string): string | undefined;
  factory(id: string): string | undefined;
}

/** Said by the trip's money readers only (`seesTripMoney` on the card). */
export const TRIP_MONEY_KEYS: ReadonlySet<string> = new Set(['noCost', 'noCostOff']);

/**
 * A factory trip's audit row in SENTENCES (docs/PARTIYA-LENTA.md). Every shape `pickups/service.ts` records is named
 * here; one this file does not know is printed plainly (`other`), never dropped.
 */
export function tripDrafts(names: TripNames): (row: LentaAuditRow) => LentaDraft[] {
  const atStop = (id: unknown) => names.stop(str(id)) ?? '—';
  return (row) => {
    const before = obj(row.before);
    const after = obj(row.after);
    if (row.action === 'create') return [];
    if (row.action === 'delete' && (before.fileName || before.attachmentId)) {
      return [{ icon: '🗑', key: 'fileDeleted', params: { name: str(before.fileName) } }];
    }
    if (row.action === 'void') return [{ icon: '⛔', key: 'tripCancelled', params: {}, note: str(after.reason) || undefined }];
    // The arrival is the trip's own stamp: a prixod's receipt stamps it and writes no row of its own.
    if (after.status === 'arrived') return [];
    if (after.status === 'closed') {
      if (after.closeKind === 'auto') return [{ icon: '✅', key: 'tripClosedSelf', params: {} }];
      const noCost = str(after.noCostReason);
      return [
        { icon: '🔒', key: 'tripClosed', params: {}, note: str(after.closeReason) || undefined },
        ...(noCost ? [{ icon: '💸', key: 'noCost', params: {}, note: noCost } as const] : []),
      ];
    }
    if (after.collected) return [{ icon: '📦', key: 'collected', params: { factory: atStop(after.collected) } }];
    if (after.addStop) return [{ icon: '🏭', key: 'stopAdded', params: { factory: names.factory(str(after.addStop)) ?? '—' } }];
    if (after.removeStop) {
      return [{ icon: '🏭', key: 'stopRemoved', params: { factory: names.factory(str(after.factoryId)) ?? '—' } }];
    }
    if (after.stopLines) {
      return [{ icon: '✏️', key: 'stopLines', params: { factory: atStop(after.stopLines), n: num(after.lines) } }];
    }
    if (after.receiptDetached) {
      return [{ icon: '↩️', key: 'receiptDetached', params: { number: str(obj(after.receiptDetached).number) || '—' } }];
    }
    if (after.noteDeleted) return [{ icon: '🗑', key: 'noteDeleted', params: { author: str(obj(after.noteDeleted).author) } }];
    if ('noCostReason' in after) {
      const why = str(after.noCostReason);
      return [why ? { icon: '💸', key: 'noCost', params: {}, note: why } : { icon: '💸', key: 'noCostOff', params: {} }];
    }
    if ('destWarehouseId' in after && 'vehiclePlate' in after) return headerDrafts(row.before ? before : null, after);
    return Object.keys(after).map((key) => ({
      icon: '•',
      key: 'other',
      params: {},
      field: { key, before: before[key] ?? null, after: after[key] },
    }));
  };
}

/** The header is saved whole; a line for what moved. A row from before 0158 kept no «before» and says only that it was saved. */
function headerDrafts(before: Record<string, unknown> | null, after: Record<string, unknown>): LentaDraft[] {
  if (!before) return [{ icon: '✏️', key: 'headerSaved', params: {} }];
  const moved = (key: string) => str(before[key]) !== str(after[key]);
  const out: LentaDraft[] = [];
  if (moved('destWarehouseId')) {
    out.push({
      icon: '🔀',
      key: 'rerouted',
      params: {},
      refs: {
        from: { kind: 'warehouse', id: str(before.destWarehouseId) },
        to: { kind: 'warehouse', id: str(after.destWarehouseId) },
      },
    });
  }
  out.push(...plateDraft(before, after));
  if (moved('driverName') || moved('driverPhone')) out.push(driverDraft(after));
  if (moved('plannedOn')) {
    const date = str(after.plannedOn);
    out.push(date ? { icon: '📅', key: 'plannedOn', params: { date } } : { icon: '📅', key: 'plannedOnOff', params: {} });
  }
  if (moved('note')) {
    const note = str(after.note);
    out.push(note ? { icon: '📝', key: 'tripNote', params: {}, note } : { icon: '📝', key: 'tripNoteOff', params: {} });
  }
  return out;
}
