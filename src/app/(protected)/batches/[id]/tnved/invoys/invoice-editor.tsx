'use client';

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LightboxImg } from '@/components/lightbox-img';
import { parseTypedMoney } from '@/modules/wms/calc/money-input';
import { INVOICE_UNITS } from '@/modules/wms/documents/invoice-draft';
import { refStanding, refText, type InvoiceRef } from '@/modules/wms/documents/invoice-ref';
import { invoiceCustoms, type InvoiceLaw, type RowCustoms } from '@/modules/wms/documents/invoice-customs';
import type { RefAnswer, RefCandidate } from '@/modules/wms/documents/invoice-refs';
import { docIcon, DocNeeds } from '@/components/doc-needs';
import { dirOf, docsByKind, isAsked, isBanKind, type CodeDocs, type DocDirection } from '@/modules/wms/docrules/rule';
import { clearInvoiceDraftAction, saveInvoiceDraftAction } from './actions';

export interface EditorLine {
  key: string;
  sig: string;
  saved: boolean;
  /** Joined the truck after the invoice was last saved. */
  fresh: boolean;
  gone: boolean;
  changed: boolean;
  name: string;
  code: string;
  unit: string;
  quantity: number;
  places: number | 'part' | null;
  netto: number;
  brutto: number;
  price: number | null;
  ref: InvoiceRef | null;
  system: { unit: string; quantity: number; places: number | 'part' | null; kg: number } | null;
  marks: { text: string; red: boolean }[];
  estimate: string | null;
  photoId: string | null;
}

interface Fields {
  name: string;
  code: string;
  unit: string;
  quantity: string;
  places: string;
  netto: string;
  brutto: string;
  price: string;
  /** What will be posted: 'keep', null = taken off, a base row's id. */
  refId: string | null;
  ref: InvoiceRef | null;
  stamp: boolean;
  drop: boolean;
}

type Edit = Partial<Fields>;
const NO_EDIT: Edit = {};

const fieldsOf = (line: EditorLine, edit: Edit): Fields => ({
  name: line.name,
  code: line.code,
  unit: line.unit,
  quantity: String(line.quantity),
  places: line.places === null ? '' : String(line.places),
  netto: String(line.netto),
  brutto: String(line.brutto),
  price: line.price === null ? '' : String(line.price),
  refId: 'keep',
  ref: line.ref,
  stamp: false,
  drop: false,
  ...edit,
});

const n = (raw: string) => parseTypedMoney(raw) ?? 0;
const trim = (value: number, digits: number) => String(Number(value.toFixed(digits)));
const day = (iso: string) => iso.split('-').reverse().join('.');

export function InvoiceEditor({
  batchId,
  rev,
  merge,
  today,
  lines,
  laws: drawnLaws,
  bhmUzs,
  fxUzsPerUsd,
  docs: drawnDocs,
  docDirs,
}: {
  batchId: string;
  rev: number;
  merge: string | null;
  today: string;
  lines: EditorLine[];
  /** The VED book's rates of the codes the page was drawn with. */
  laws: Record<string, InvoiceLaw | null>;
  bhmUzs: number | null;
  fxUzsPerUsd: number | null;
  /** The papers of the codes the page was drawn with, and which borders this truck crosses. */
  docs: Record<string, CodeDocs>;
  docDirs: DocDirection[];
}) {
  const t = useTranslations('furaInvoys');
  const tdoc = useTranslations('docRules');
  const router = useRouter();
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [openBase, setOpenBase] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ error: string; key?: string } | null>(null);
  const dirty = Object.keys(edits).length > 0;

  const change = useCallback((key: string, patch: Edit) => {
    setRefusal(null);
    setEdits((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }, []);
  const toggleBase = useCallback((key: string) => setOpenBase((prev) => (prev === key ? null : key)), []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const sum = useMemo(() => {
    let system = 0;
    let netto = 0;
    let brutto = 0;
    let amount = 0;
    let refs = 0;
    let stale = 0;
    let rows = 0;
    for (const line of lines) {
      if (line.gone) continue;
      const f = fieldsOf(line, edits[line.key] ?? NO_EDIT);
      rows += 1;
      system += line.system?.kg ?? 0;
      netto += n(f.netto);
      brutto += n(f.brutto);
      amount += n(f.price) * n(f.quantity);
      if (f.ref) {
        refs += 1;
        if (!refStanding(f.ref.declaredAt, today).ok) stale += 1;
      }
    }
    return { system, netto, brutto, amount, refs, stale, rows };
  }, [lines, edits, today]);

  const [typedLaws, setTypedLaws] = useState<Record<string, InvoiceLaw | null>>({});
  const [certificate, setCertificate] = useState(true);
  const laws = useMemo(() => ({ ...drawnLaws, ...typedLaws }), [drawnLaws, typedLaws]);
  const customsRows = useMemo(
    () =>
      lines
        .filter((line) => !line.gone)
        .map((line) => {
          const f = fieldsOf(line, edits[line.key] ?? NO_EDIT);
          return { key: line.key, code: f.code.replace(/\D/g, ''), unit: f.unit, quantity: n(f.quantity), netto: n(f.netto), ref: f.ref };
        }),
    [lines, edits],
  );
  const unknown = [...new Set(customsRows.map((r) => r.code))].filter((c) => /^\d{10}$/.test(c) && !(c in laws)).join(',');
  useEffect(() => {
    if (!unknown) return;
    const stop = new AbortController();
    fetch(`/api/batches/${batchId}/invoice/laws?codes=${unknown}`, { signal: stop.signal })
      .then((res) => (res.ok ? (res.json() as Promise<Record<string, InvoiceLaw | null>>) : null))
      .then((found) => found && setTypedLaws((prev) => ({ ...prev, ...found })))
      .catch(() => {});
    return () => stop.abort();
  }, [batchId, unknown]);
  const [typedDocs, setTypedDocs] = useState<Record<string, CodeDocs>>({});
  const docs = useMemo(() => {
    const all = { ...drawnDocs, ...typedDocs };
    // Only the borders this truck crosses.
    return Object.fromEntries(
      Object.entries(all).map(([code, d]) => [
        code,
        { needs: d.needs.filter((need) => docDirs.includes(dirOf(need.kind))), near: docDirs.includes('uz_import') ? d.near : [] },
      ]),
    );
  }, [drawnDocs, typedDocs, docDirs]);
  const unread = [...new Set(customsRows.map((r) => r.code))].filter((c) => /^\d{10}$/.test(c) && !(c in docs)).join(',');
  useEffect(() => {
    if (!unread || docDirs.length === 0) return;
    const stop = new AbortController();
    fetch(`/api/batches/${batchId}/invoice/docs?codes=${unread}`, { signal: stop.signal })
      .then((res) => (res.ok ? (res.json() as Promise<Record<string, CodeDocs>>) : null))
      .then((found) => found && setTypedDocs((prev) => ({ ...prev, ...found })))
      .catch(() => {});
    return () => stop.abort();
  }, [batchId, unread, docDirs]);
  const byKind = useMemo(
    () => docsByKind(customsRows.map((r) => ({ code: r.code, name: r.key })), docs).filter((k) => isAsked(k.level)),
    [customsRows, docs],
  );
  const customs = useMemo(
    () => invoiceCustoms(customsRows, laws, { hasCertificate: certificate, bhmUzs, fxUzsPerUsd }),
    [customsRows, laws, certificate, bhmUzs, fxUzsPerUsd],
  );
  const numberOf = (key: string) => lines.findIndex((line) => line.key === key) + 1;

  async function send(run: () => Promise<{ ok: true } | { ok: false; error: string; key?: string }>) {
    setBusy(true);
    setRefusal(null);
    try {
      const result = await run();
      if (!result.ok) {
        setRefusal(result);
        // New cargo or new figures: the rows are read again, what was typed stays.
        if (result.error === 'changed') router.refresh();
        if (result.key) document.getElementById(`row-${result.key}`)?.scrollIntoView({ block: 'center' });
      }
    } catch {
      setRefusal({ error: 'failed' });
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    send(() =>
      saveInvoiceDraftAction({
        batchId,
        seenRev: rev,
        merge,
        lines: lines.map((line) => {
          const { refId, ...f } = fieldsOf(line, edits[line.key] ?? NO_EDIT);
          // The browser names the base's row; its words are read from the file again.
          return { ...f, key: line.key, sig: line.sig, ref: refId };
        }),
      }),
    );

  return (
    <div className="space-y-3 pb-24" data-testid="invoice-editor">
      <div className="card flex flex-wrap gap-x-5 gap-y-1 p-3 text-sm" data-testid="invoice-totals">
        <span>
          {t('totalSystem')}: <b>{trim(sum.system, 1)} kg</b>
        </span>
        <span>
          {t('totalInvoice')}: <b>{trim(sum.brutto, 3)} kg</b> ({t('netto')} {trim(sum.netto, 3)})
        </span>
        {sum.amount > 0 && (
          <span>
            {t('amount')}: <b>${trim(sum.amount, 2)}</b>
          </span>
        )}
        <span>
          {t('refsSet', { n: sum.refs, total: sum.rows })}
          {sum.stale > 0 && <b className="text-bad"> · 🔴 {t('refsStale', { n: sum.stale })}</b>}
        </span>
      </div>

      <div className="card space-y-1 p-3 text-sm" data-testid="invoice-customs">
        <p className="font-semibold">🛃 {t('customsTitle')}</p>
        {customs.totalUsd !== null ? (
          <p>
            <b className="text-lg" data-testid="invoice-customs-total">
              ≈ ${trim(customs.totalUsd, 2)}
            </b>{' '}
            <span className="text-ink-500">{t('withFee', { fee: trim(customs.feeUsd ?? 0, 2) })}</span>
          </p>
        ) : customs.gaps.length > 0 ? (
          <p className="text-warn" data-testid="invoice-customs-gaps">
            {t('customsGaps', { n: customs.gaps.length })}: №{' '}
            {customs.gaps.slice(0, 20).map(numberOf).join(', ')}
            {customs.gaps.length > 20 ? '…' : ''}
            {customs.readyUsd > 0 && (
              <span className="block text-ink-500">{t('customsReady', { n: customsRows.length - customs.gaps.length, sum: trim(customs.readyUsd, 2) })}</span>
            )}
          </p>
        ) : (
          <p className="text-warn">{t('customsNoRate')}</p>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-5 w-5" checked={certificate} onChange={(e) => setCertificate(e.target.checked)} />
          {t('certificate')}
        </label>
        <p className="text-xs text-ink-500">{t('customsNote')}</p>
      </div>

      {byKind.length > 0 && (
        <div className="card space-y-1 p-3 text-sm" data-testid="invoice-docs">
          <p className="font-semibold">🧾 {tdoc('title')}</p>
          <ul className="space-y-1 [overflow-wrap:anywhere]">
            {byKind.map((k) => (
              <li key={k.kind} data-testid="invoice-doc-kind" data-kind={k.kind} className={isBanKind(k.kind) ? 'font-semibold text-bad' : ''}>
                {dirOf(k.kind) === 'cn_export' ? '🇨🇳' : '🇺🇿'} {docIcon(k.kind, k.level)} {tdoc(`kinds.${k.kind}`)}
                {k.level === 'maybe' ? ` (${tdoc(isBanKind(k.kind) ? 'maybeBan' : 'maybe')})` : ''}: №{' '}
                {k.codes.flatMap((c) => c.names).map(numberOf).sort((a, b) => a - b).join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ul className="space-y-2">
        {lines.map((line, i) => (
          <Row
            key={line.key}
            no={i + 1}
            batchId={batchId}
            line={line}
            edit={edits[line.key] ?? NO_EDIT}
            today={today}
            customs={customs.rows.get(line.key) ?? null}
            law={laws[(edits[line.key]?.code ?? line.code).replace(/\D/g, '')] ?? null}
            docs={docs[(edits[line.key]?.code ?? line.code).replace(/\D/g, '')] ?? null}
            refused={refusal?.key === line.key ? refusal.error : null}
            baseOpen={openBase === line.key}
            onChange={change}
            onBase={toggleBase}
          />
        ))}
      </ul>

      <div className="sticky bottom-20 z-10 space-y-2 rounded-xl border border-line bg-surface-raised p-3 shadow-lg md:bottom-4">
        {refusal && (
          <p className="text-sm font-semibold text-bad" role="alert" data-testid="invoice-refusal">
            ⚠ {refusal.key ? `№ ${lines.findIndex((l) => l.key === refusal.key) + 1}: ` : ''}
            {t(`errors.${refusal.error}` as 'errors.failed')}{' '}
            {refusal.error === 'stale' && (
              <button type="button" className="underline" onClick={() => window.location.reload()}>
                {t('reload')}
              </button>
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary" disabled={busy || !dirty} onClick={() => void save()} data-testid="invoice-save">
            {busy ? '…' : `💾 ${t('save')}`}
          </button>
          {dirty ? (
            <span className="text-sm text-warn">{t('unsaved')}</span>
          ) : (
            <a href={`/api/batches/${batchId}/invoice${rev === 0 && merge ? `?merge=${merge}` : ''}`} download className="btn-secondary" data-testid="invoice-xlsx">
              ⬇️ Excel
            </a>
          )}
          {rev > 0 && !dirty && (
            <button
              type="button"
              className="btn-secondary btn-sm ml-auto"
              disabled={busy}
              data-testid="invoice-reset"
              onClick={() => {
                if (window.confirm(t('resetConfirm'))) void send(() => clearInvoiceDraftAction({ batchId, seenRev: rev }));
              }}
            >
              ↩ {t('reset')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const Row = memo(function Row({
  no,
  batchId,
  line,
  edit,
  today,
  customs,
  law,
  docs,
  refused,
  baseOpen,
  onChange,
  onBase,
}: {
  no: number;
  batchId: string;
  line: EditorLine;
  edit: Edit;
  today: string;
  customs: RowCustoms | null;
  law: InvoiceLaw | null;
  docs: CodeDocs | null;
  refused: string | null;
  baseOpen: boolean;
  onChange: (key: string, patch: Edit) => void;
  onBase: (key: string) => void;
}) {
  const t = useTranslations('furaInvoys');
  const f = fieldsOf(line, edit);
  const set = (patch: Edit) => onChange(line.key, patch);
  const amount = n(f.price) * n(f.quantity);
  const sys = line.system;
  const off =
    sys !== null &&
    (n(f.brutto) !== sys.kg || n(f.netto) !== sys.kg || (f.unit === sys.unit && n(f.quantity) !== sys.quantity));
  const units: string[] = (INVOICE_UNITS as readonly string[]).includes(line.unit) ? [...INVOICE_UNITS] : [line.unit, ...INVOICE_UNITS];

  if (f.drop) {
    return (
      <li className="card flex flex-wrap items-center gap-2 p-3 text-sm text-ink-500">
        <s className="min-w-0 break-words">{f.name}</s>
        <button type="button" className="btn-secondary btn-sm" onClick={() => set({ drop: false })}>
          ↩ {t('undoDrop')}
        </button>
      </li>
    );
  }

  return (
    <li
      id={`row-${line.key}`}
      data-testid="invoice-row"
      className={`card space-y-2 p-3 ${refused ? 'border-bad' : ''} ${line.gone ? 'opacity-70' : ''}`}
    >
      {line.gone && (
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-bad" data-testid="invoice-row-gone">
          🚫 {t('gone')}
          <button type="button" className="btn-secondary btn-sm" onClick={() => set({ drop: true })}>
            {t('drop')}
          </button>
        </p>
      )}
      {line.fresh && (
        <p className="text-sm font-semibold text-warn" data-testid="invoice-row-new">
          🆕 {t('fresh')}
        </p>
      )}
      {line.changed && !f.stamp && (
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-warn" data-testid="invoice-row-changed">
          ⚠ {t('cargoChanged')}
          <button type="button" className="btn-secondary btn-sm" onClick={() => set({ stamp: true })}>
            ✓ {t('seen')}
          </button>
        </p>
      )}
      <div className="flex gap-3">
        {line.photoId ? (
          <LightboxImg attachmentId={line.photoId} alt={line.name} testId="invoice-photo" className="h-16 w-16 rounded-lg object-cover" />
        ) : (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-ink-400">📦</span>
        )}
        <div className="min-w-0 flex-1">
          <p className="break-words text-xs text-ink-500">
            № {no} ·{' '}
            {line.marks.map((m, i) => (
              <span key={i} className={m.red ? 'font-bold text-bad' : ''}>
                {i > 0 ? ', ' : ''}
                {m.text}
              </span>
            ))}
          </p>
          <textarea
            className="input h-16 py-2 text-base"
            aria-label={t('name')}
            data-testid="invoice-name"
            value={f.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-9">
        <Cell label="TNVED" className="xl:col-span-2" testId="invoice-code" value={f.code} onChange={(code) => set({ code })} />
        <Cell label={t('quantity')} testId="invoice-quantity" value={f.quantity} onChange={(quantity) => set({ quantity })} />
        <label className="min-w-0 text-xs text-ink-500">
          {t('unit')}
          <select className="input px-2 text-base" value={f.unit} data-testid="invoice-unit" onChange={(e) => set({ unit: e.target.value })}>
            {units.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
        {f.places === 'part' ? (
          <p className="text-xs text-ink-500">
            {t('places')}
            <button type="button" className="mt-1 block text-left text-sm underline" onClick={() => set({ places: '' })}>
              {t('partOfPlace')} ✎
            </button>
          </p>
        ) : (
          <Cell label={t('places')} testId="invoice-places" value={f.places} onChange={(places) => set({ places })} />
        )}
        <Cell
          label={`${t('netto')}, kg`}
          testId="invoice-netto"
          value={f.netto}
          // A row priced by the kilo states one weight twice.
          onChange={(netto) => set(f.unit === 'кг' && f.quantity === f.netto ? { netto, quantity: netto } : { netto })}
        />
        <Cell label={`${t('brutto')}, kg`} testId="invoice-brutto" value={f.brutto} onChange={(brutto) => set({ brutto })} />
        <Cell label={t('price', { unit: f.unit })} testId="invoice-price" value={f.price} onChange={(price) => set({ price })} />
        <p className="text-xs text-ink-500">
          {t('amount')}
          <span className="mt-1 block text-base font-semibold text-ink-900">{amount > 0 ? `$${trim(amount, 2)}` : '—'}</span>
        </p>
      </div>
      {sys && off && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-ink-500" data-testid="invoice-system">
          {t('inSystem')}: {sys.quantity} {sys.unit}
          {sys.unit !== 'кг' && ` · ${sys.kg} kg`}
          <button
            type="button"
            className="underline"
            onClick={() =>
              set({
                unit: sys.unit,
                quantity: String(sys.quantity),
                places: sys.places === null ? '' : String(sys.places),
                netto: String(sys.kg),
                brutto: String(sys.kg),
              })
            }
          >
            ↩ {t('toSystem')}
          </button>
        </p>
      )}
      {line.estimate && <p className="text-xs text-warn">≈ {line.estimate}</p>}
      {refused && <p className="text-sm font-semibold text-bad">⚠ {t(`errors.${refused}` as 'errors.failed')}</p>}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
        <button
          type="button"
          className="btn-secondary btn-sm"
          aria-expanded={baseOpen}
          data-testid="invoice-base"
          onClick={() => onBase(line.key)}
        >
          📥 {t('base')}
        </button>
        {f.ref ? (
          <RefLine value={f.ref} today={today} onClear={() => set({ ref: null, refId: null })} />
        ) : (
          <span className="text-sm text-ink-500">{t('noRef')}</span>
        )}
      </div>
      {customs && (
        <p className="text-sm" data-testid="invoice-row-customs">
          🛃{' '}
          {customs.ok ? (
            <>
              <b>≈ ${trim(customs.figures.customsUsd, 2)}</b>{' '}
              <span className="text-xs text-ink-500">
                {t('customsParts', {
                  value: trim(customs.figures.valueUsd, 2),
                  duty: trim(customs.figures.dutyUsd + customs.figures.addDutyUsd, 2),
                  vat: trim(customs.figures.vatUsd, 2),
                })}
              </span>
            </>
          ) : (
            <span className="text-ink-500">{t(`gaps.${customs.gap}` as 'gaps.no_ref', { unit: customs.need ?? '' })}</span>
          )}
          {law?.lgota && <span className="block text-xs text-ink-500">{t('lgota')}</span>}
          {law?.excise && <span className="block text-xs text-warn">{t('excise')}</span>}
        </p>
      )}
      <DocNeeds docs={docs} testId="invoice-row-docs" />
      {baseOpen && (
        <BasePicker
          batchId={batchId}
          fields={f}
          onPick={(row) => {
            set({
              refId: row.id,
              ref: { declaration: row.declaration, item: row.item, declaredAt: row.declaredAt, name: row.name, unit: row.unit, priceUsd: row.priceUsd },
            });
            onBase(line.key);
          }}
        />
      )}
    </li>
  );
});

function Cell({ label, testId, value, onChange, className = '' }: { className?: string; label: string; testId: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className={`min-w-0 text-xs text-ink-500 ${className}`}>
      <span className="block truncate first-letter:uppercase">{label}</span>
      <input
        className="input px-2 text-base"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function RefLine({ value, today, onClear }: { value: InvoiceRef; today: string; onClear: () => void }) {
  const t = useTranslations('furaInvoys');
  const standing = refStanding(value.declaredAt, today);
  return (
    <span className="min-w-0 break-words text-sm" data-testid="invoice-ref">
      {standing.ok ? '🟢' : '🔴'} <b className="font-mono">{refText(value)}</b>{' '}
      <span className={standing.ok ? 'text-ink-500' : 'font-semibold text-bad'}>
        {standing.until ? t(standing.ok ? 'validUntil' : 'expiredOn', { date: day(standing.until) }) : t('noDate')}
      </span>{' '}
      <button type="button" className="underline" onClick={onClear}>
        ✕ {t('clearRef')}
      </button>
    </span>
  );
}

function BasePicker({ batchId, fields, onPick }: { batchId: string; fields: Fields; onPick: (row: RefCandidate) => void }) {
  const t = useTranslations('furaInvoys');
  // The value he looks declarations up by: his own, per one unit — never printed, never filled for him.
  const [value, setValue] = useState(fields.ref?.priceUsd != null ? String(fields.ref.priceUsd) : fields.price);
  const [q, setQ] = useState('');
  const [old, setOld] = useState(false);
  const [answer, setAnswer] = useState<{ for: string; data: RefAnswer | null; error: string | null } | null>(null);
  const priced = n(value) > 0;
  const coded = fields.code.trim() !== '';
  const query = new URLSearchParams({
    code: fields.code,
    unit: fields.unit,
    quantity: fields.quantity,
    netto: fields.netto,
    price: value,
    name: fields.name.slice(0, 300),
    q,
    old: old ? '1' : '',
  }).toString();

  useEffect(() => {
    if (!priced || !coded) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/batches/${batchId}/invoice/refs?${query}`, { signal: stop.signal });
        const body = await res.json().catch(() => null);
        setAnswer(
          res.ok ? { for: query, data: body as RefAnswer, error: null } : { for: query, data: null, error: body?.error ?? 'failed' },
        );
      } catch {
        if (!stop.signal.aborted) setAnswer({ for: query, data: null, error: 'failed' });
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [batchId, query, priced, coded]);

  if (!coded) {
    return (
      <p className="rounded-lg bg-warn/10 p-3 text-sm font-semibold text-warn" data-testid="invoice-base-need">
        {t('needCode')}
      </p>
    );
  }
  const waiting = priced && answer?.for !== query;
  const shown = priced && !waiting ? answer : null;
  const data = shown?.data ?? null;
  return (
    <div className="space-y-2 rounded-lg bg-surface-sunken p-2" data-testid="invoice-base-panel">
      <label className="block text-sm font-semibold">
        {t('baseValue', { unit: fields.unit })}
        <input
          className="input text-base"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          data-testid="invoice-base-value"
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      {!priced && (
        <p className="text-sm font-semibold text-warn" data-testid="invoice-base-need">
          {t('needPrice')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input min-w-0 text-base sm:flex-1"
          placeholder={t('searchBase')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={old} onChange={(e) => setOld(e.target.checked)} />
          {t('showOld')}
        </label>
      </div>
      <p className="text-xs text-ink-500">{t(fields.unit === 'кг' ? 'nearest' : 'nearestIndex')}</p>
      {data?.baseUnit && (
        <p className="text-sm font-semibold text-warn" data-testid="invoice-base-unit">
          ⚠ {t('baseUnit', { unit: data.baseUnit })}
        </p>
      )}
      {waiting && <p className="p-2 text-sm text-ink-500">…</p>}
      {shown?.error && (
        <p className="p-2 text-sm font-semibold text-bad">
          ⚠ {t(shown.error === 'no_code' ? 'errors.bad_code' : shown.error === 'server_behind' ? 'errors.server_behind' : 'errors.failed')}
        </p>
      )}
      {data && data.rows.length === 0 && (
        <p className="p-2 text-sm text-warn" data-testid="invoice-base-empty">
          {data.unnumbered ? t('unnumbered') : data.expired > 0 && !old ? t('onlyOld', { n: data.expired }) : t('nothing')}
        </p>
      )}
      {data && data.rows.length > 0 && (
        <ul className="max-h-96 space-y-1 overflow-y-auto">
          {data.rows.map((row) => (
            <li key={row.id} className="flex items-start gap-2 rounded-lg bg-surface-raised p-2 text-sm" data-testid="invoice-base-row">
              <div className="min-w-0 flex-1">
                <p className="break-words font-mono font-semibold">
                  {row.standing.ok ? '🟢' : '🔴'} {refText(row)}
                </p>
                <p className="line-clamp-2 break-words text-ink-700">{row.name}</p>
                <p className="text-xs text-ink-500">
                  <b className="text-ink-900">
                    ${trim(row.value, 3)}/{row.per === 'kg' ? 'kg' : fields.unit}
                  </b>{' '}
                  ({t('ours')} ${trim(row.ours, 3)})
                  {row.country ? ` · ${row.country}` : ''} ·{' '}
                  {row.standing.until
                    ? t(row.standing.ok ? 'validUntil' : 'expiredOn', { date: day(row.standing.until) })
                    : t('noDate')}
                </p>
                {row.indexFits !== null && (
                  <p className={`text-xs ${row.indexFits ? 'text-good' : 'font-semibold text-warn'}`} data-testid="invoice-base-index">
                    {row.indexFits ? '✓' : '⚠'} {t('index')}: 1 {fields.unit} = {row.unitKg === null ? '?' : trim(row.unitKg, 4)} kg ({t('ours')}{' '}
                    {trim(row.oursKg ?? 0, 4)} kg)
                  </p>
                )}
              </div>
              <button type="button" className="btn-secondary btn-sm" onClick={() => onPick(row)}>
                {t('pick')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
