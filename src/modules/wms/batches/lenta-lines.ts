import type { AuditRefKind } from '../../platform/audit/fields';
import { visibleChanges } from '../../platform/audit/history';

/**
 * The truck's audit trail in SENTENCES — the pure half of the «Lenta» tab (docs/PARTIYA-LENTA.md). An audit row says
 * what a form posted (`{status:'in_transit', boxCount:412}`); the owner asked for «bu partiyada bolayotgan narsalar».
 * Every shape a truck's writers record is named here; one this file does not know is printed the way the History panel
 * prints it (`other`), never dropped — a new writer shows up plainly instead of silently.
 */
export const LENTA_KEYS = [
  'opened', 'departInvoiceYes', 'departInvoiceNo', 'departRefundYes', 'departRefundNo', 'departRefundPassed', 'departUnreadyPassed', 'departDocsYes', 'departDocsNo', 'docReady', 'docNotNeeded', 'docOff', 'docFile', 'docsOpenSent', 'arrived', 'plate', 'plateChanged', 'plateCleared', 'driver', 'driverCleared', 'loadRemoved', 'loadingDone', 'departed',
  'unloaded', 'closed', 'cancelled', 'countLoad', 'crateLoad', 'countAccept', 'countUndone', 'crateAccept', 'bulkUnload',
  'missingFound', 'missingAtOrigin', 'missingLost', 'position', 'checkpoint', 'checkpointOff', 'renamed', 'numberReleased',
  'rerouted', 'sentToAgent', 'sentToAgentOff', 'customsFirm', 'customsByClient', 'customsNone', 'customsCleared',
  'customsClearedOff', 'profitOn', 'profitOff', 'noteDeleted', 'fileAdded', 'fileDeleted', 'cost', 'costVoided', 'price',
  'priceVoided', 'costHidden', 'costHiddenVoided', 'tripOpened', 'tripCancelled', 'tripClosed', 'tripClosedSelf', 'stopAdded',
  'stopRemoved', 'stopLines', 'collected', 'headerSaved', 'plannedOn', 'plannedOnOff', 'tripNote', 'tripNoteOff', 'noCost',
  'noCostOff', 'received', 'receiptLinked', 'receiptDetached', 'receiptVoided', 'other',
] as const;
export type LentaKey = (typeof LENTA_KEYS)[number];

export interface LentaLine {
  id: string;
  at: Date;
  actorId: string | null;
  actorName: string | null;
  icon: string;
  key: LentaKey;
  params: Record<string, string | number>;
  /** A reason or a list, printed under the sentence as it was written. */
  note?: string;
  /** Params that hold an id: the reader gets the NAME (`resolveAuditRefs`). */
  refs?: Record<string, { kind: AuditRefKind; id: string }>;
  /** `other`: the recorded column and its value, labelled by the audit bundle. */
  field?: { key: string; before: unknown; after: unknown };
  /** Only for a reader of the company's results (`finance.reports`). */
  results?: boolean;
}

export interface LentaAuditRow {
  id: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: Date;
}

type Obj = Record<string, unknown>;
export type LentaDraft = Pick<LentaLine, 'icon' | 'key' | 'params'> & Partial<Pick<LentaLine, 'note' | 'refs' | 'field' | 'results'>>;

export const obj = (value: unknown): Obj => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {});
export const str = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
export const num = (value: unknown): number => (Number.isFinite(Number(value)) ? Number(value) : 0);
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(str).filter(Boolean) : []);

/** The plate, when it moved. */
export function plateDraft(before: Obj, after: Obj): LentaDraft[] {
  const [from, to] = [str(before.vehiclePlate), str(after.vehiclePlate)];
  if (from === to) return [];
  if (!to) return [{ icon: '🚛', key: 'plateCleared', params: { from } }];
  return [from ? { icon: '🚛', key: 'plateChanged', params: { from, to } } : { icon: '🚛', key: 'plate', params: { to } }];
}

export function driverDraft(after: Obj): LentaDraft {
  const who = [str(after.driverName), str(after.driverPhone)].filter(Boolean).join(' · ');
  return { icon: '👤', key: who ? 'driver' : 'driverCleared', params: { who } };
}

/** What the presser answered before the truck left (`departQuestions`), one line per invoice, then the refunds. */
function answerDrafts(after: Obj): LentaDraft[] {
  const answers = obj(after.departAnswers);
  const out = (Array.isArray(answers.invoices) ? answers.invoices : []).map((value): LentaDraft => {
    const invoice = obj(value);
    const [code, number] = [str(invoice.code), str(invoice.number)];
    return {
      icon: '📄',
      key: invoice.given === true ? 'departInvoiceYes' : 'departInvoiceNo',
      params: {
        name: number && number !== code ? `${code} (${number})` : code,
        prixods: num(invoice.prixods),
        n: num(invoice.boxes),
      },
      // Which of its cargo the truck left without.
      note: list(invoice.away).length > 0 ? `⚠️ ${list(invoice.away).join('; ')}` : undefined,
    };
  });
  const refund = obj(answers.taxRefund);
  if (typeof refund.given === 'boolean') {
    out.push({
      icon: '🧾',
      key: refund.given ? 'departRefundYes' : 'departRefundNo',
      params: { n: num(refund.count), codes: list(refund.codes).join(', ') },
    });
  }
  const papers = obj(answers.docs);
  if (typeof papers.given === 'boolean') {
    out.push({
      icon: '🧾',
      key: papers.given ? 'departDocsYes' : 'departDocsNo',
      params: { kinds: list(papers.kinds).join(',') },
      note: str(papers.note) || undefined,
    });
  }
  const passed = str(after.taxRefundOverride);
  if (passed) out.push({ icon: '⚠️', key: 'departRefundPassed', params: {}, note: passed });
  const unready = str(after.unreadyOverride);
  if (unready) out.push({ icon: '⚠️', key: 'departUnreadyPassed', params: {}, note: unready });
  return out;
}

/** What one audit row says, in the order a person would tell it. */
function draftsOf(row: LentaAuditRow): LentaDraft[] {
  const before = obj(row.before);
  const after = obj(row.after);
  const reason = str(after.reason) || undefined;
  // «Opened» is the truck's own row (who and when), which a planned truck has and no audit row records.
  if (row.action === 'create') return [];
  if (row.action === 'delete' && (before.fileName || before.attachmentId)) {
    return [{ icon: '🗑', key: 'fileDeleted', params: { name: str(before.fileName) } }];
  }

  if (after.finishLoading) {
    return [{ icon: '📦', key: 'loadingDone', params: { n: num(after.loaded), short: num(after.shortLoaded) } }];
  }
  if (row.action === 'status_change' && typeof after.status === 'string') {
    switch (after.status) {
      case 'in_transit':
        return [{ icon: '🚚', key: 'departed', params: { n: num(after.boxCount) } }, ...answerDrafts(after)];
      case 'unloaded':
        return [{ icon: '🏁', key: 'unloaded', params: { missing: Array.isArray(after.missing) ? after.missing.length : num(after.missing) } }];
      case 'closed':
        return [{ icon: '🔒', key: 'closed', params: {} }];
      case 'cancelled':
        return [{ icon: '⛔', key: 'cancelled', params: {}, note: reason }];
    }
  }
  if (after.countLoad) {
    const c = obj(after.countLoad);
    return [{ icon: '🔢', key: 'countLoad', params: { lots: `${str(c.lot)} — ${num(c.target)}` }, note: str(c.overReason) || undefined }];
  }
  if (after.countLoadCrate) return [{ icon: '🗃', key: 'crateLoad', params: { code: str(obj(after.countLoadCrate).crateCode) } }];
  if (after.countAccept) {
    const c = obj(after.countAccept);
    if (c.undone) {
      return [{ icon: '↩️', key: 'countUndone', params: { lots: str(c.lot) }, note: str(obj(c.undone).reason) || undefined }];
    }
    const arrived = c.arrived === undefined ? num(c.target) : num(c.arrived);
    return [{ icon: '📥', key: 'countAccept', params: { lots: `${str(c.lot)} — ${arrived}` }, note: str(c.overReason) || undefined }];
  }
  if (after.countAcceptCrate) return [{ icon: '🗃', key: 'crateAccept', params: { code: str(obj(after.countAcceptCrate).code) } }];
  if (after.bulkUnload !== undefined) return [{ icon: '📥', key: 'bulkUnload', params: { n: num(after.bulkUnload) } }];
  if (after.loadRemoved) {
    const codes = list(after.loadRemoved);
    return [{ icon: '↩️', key: 'loadRemoved', params: { n: codes.length } }];
  }
  if (after.missingLotResolved) {
    const m = obj(after.missingLotResolved);
    const key =
      m.resolution === 'found_here' ? 'missingFound' : m.resolution === 'found_at_origin' ? 'missingAtOrigin' : 'missingLost';
    return [{ icon: '❗', key, params: { lot: str(m.lot), n: num(m.n) }, note: str(m.reason) || undefined }];
  }
  if (after.noteDeleted) {
    return [{ icon: '🗑', key: 'noteDeleted', params: { author: str(obj(after.noteDeleted).author) } }];
  }

  if (after.docFile) {
    const f = obj(after.docFile);
    return [{ icon: '📎', key: 'docFile', params: { kinds: str(f.kind) }, note: str(f.name) || undefined }];
  }
  if (after.docCheck) {
    const c = obj(after.docCheck);
    const key = c.state === 'ready' ? 'docReady' : c.state === 'not_needed' ? 'docNotNeeded' : 'docOff';
    return [{ icon: '🧾', key, params: { kinds: str(c.kind) }, note: str(c.note) || undefined }];
  }

  const out: LentaDraft[] = [];
  const said = new Set<string>(['reason', 'status', 'finishLoading', 'via']);
  const has = (key: string) => key in after && !said.has(key);

  if (has('code')) {
    said.add('code').add('released').add('number');
    if (after.released) out.push({ icon: '🔖', key: 'numberReleased', params: { code: str(before.code), to: str(after.code) } });
    else if (str(before.code) !== str(after.code)) {
      out.push({ icon: '✏️', key: 'renamed', params: { from: str(before.code), to: str(after.code) }, note: reason });
    }
  }
  if (has('vehiclePlate')) {
    said.add('vehiclePlate');
    out.push(...plateDraft(before, after));
  }
  if (has('driverName') || has('driverPhone')) {
    said.add('driverName').add('driverPhone');
    out.push(driverDraft(after));
  }
  for (const key of ['destWarehouseId', 'destBeforeDeparture']) {
    if (!has(key)) continue;
    said.add(key);
    const [from, to] = [str(before[key]), str(after[key])];
    if (!to) continue;
    out.push({
      icon: '🔀',
      key: 'rerouted',
      params: {},
      refs: { from: { kind: 'warehouse', id: from }, to: { kind: 'warehouse', id: to } },
      note: reason,
    });
  }
  if (has('sentToAgent')) {
    said.add('sentToAgent').add('frozenLots').add('docsOpen');
    out.push({ icon: '📤', key: after.sentToAgent ? 'sentToAgent' : 'sentToAgentOff', params: {} });
    if (after.docsOpen) {
      const open = obj(after.docsOpen);
      out.push({ icon: '⚠️', key: 'docsOpenSent', params: { kinds: list(open.kinds).join(',') }, note: str(open.reason) || undefined });
    }
  }
  if (has('customsPartnerId') || has('customsByClient')) {
    said.add('customsPartnerId').add('customsByClient');
    if (after.customsByClient) out.push({ icon: '🛃', key: 'customsByClient', params: {} });
    else if (after.customsPartnerId) {
      out.push({ icon: '🛃', key: 'customsFirm', params: {}, refs: { firm: { kind: 'partner', id: str(after.customsPartnerId) } } });
    } else out.push({ icon: '🛃', key: 'customsNone', params: {} });
  }
  if (has('customsClearedAt')) {
    said.add('customsClearedAt');
    out.push({ icon: '🛃', key: after.customsClearedAt ? 'customsCleared' : 'customsClearedOff', params: {} });
  }
  if (has('trackingCheckpoint')) {
    said.add('trackingCheckpoint');
    const pin = str(obj(after.trackingCheckpoint).key);
    out.push(pin ? { icon: '📍', key: 'checkpoint', params: { pin } } : { icon: '📍', key: 'checkpointOff', params: {} });
  }
  if (has('manualPosition')) {
    said.add('manualPosition');
    out.push({ icon: '📍', key: 'position', params: {} });
  }
  if (has('profitTracked')) {
    said.add('profitTracked');
    out.push({ icon: '📊', key: after.profitTracked ? 'profitOn' : 'profitOff', params: {}, results: true });
  }

  for (const change of visibleChanges(row.before, row.after)) {
    if (!said.has(change.key)) out.push({ icon: '•', key: 'other', params: {}, field: change, note: reason });
  }
  return out;
}

/** Presses that come lot by lot: one person counting a truck in is one thing that happened, not forty. */
const RUNS: Partial<Record<LentaKey, 'lots' | 'n'>> = { countLoad: 'lots', countAccept: 'lots', bulkUnload: 'n' };
const RUN_GAP_MS = 10 * 60_000;

/** The whole trail, NEWEST FIRST, runs folded. `rows` may come in any order. */
export function linesOfAudit(rows: LentaAuditRow[], drafts: (row: LentaAuditRow) => LentaDraft[] = draftsOf): LentaLine[] {
  const oldestFirst = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || Number(a.id) - Number(b.id));
  const out: LentaLine[] = [];
  // The lots of the run being folded: a lot counted twice keeps its LATEST number.
  let lots = new Map<string, string>();
  for (const row of oldestFirst) {
    drafts(row).forEach((draft, index) => {
      const last = out.at(-1);
      const run = RUNS[draft.key];
      const label = String(draft.params.lots ?? '').split(' — ')[0]!;
      if (
        run &&
        last?.key === draft.key &&
        last.actorId === row.actorId &&
        !draft.note &&
        !last.note &&
        row.createdAt.getTime() - last.at.getTime() <= RUN_GAP_MS
      ) {
        if (run === 'n') last.params = { n: Number(last.params.n) + Number(draft.params.n) };
        else {
          lots.set(label, String(draft.params.lots));
          last.params = { lots: [...lots.values()].join(', ') };
        }
        last.at = row.createdAt;
        return;
      }
      lots = new Map(run === 'lots' ? [[label, String(draft.params.lots)]] : []);
      out.push({ id: `a${row.id}-${index}`, at: row.createdAt, actorId: row.actorId, actorName: row.actorName, ...draft });
    });
  }
  return out.reverse();
}
