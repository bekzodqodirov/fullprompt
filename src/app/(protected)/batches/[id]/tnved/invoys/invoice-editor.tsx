'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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
import { foldRows, type FoldedRow, type FoldLine } from '@/modules/wms/documents/invoice-fold';
import { nettoByTare } from '@/modules/wms/documents/invoice-tare';
import { clearInvoiceDraftAction, saveInvoiceDraftAction } from './actions';
import { CodeOptionsPanel } from './code-options';
import { FoldPicker, type Host } from './fold-picker';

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
  /** The cargo's own cubic metres — shown, never printed on this paper. */
  m3: number | null;
  /** The row it travels inside, by key. */
  into: string | null;
  scope: string;
  taxRefund: boolean;
}

export interface Fields {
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
  /** The netto came from the packing button, not from a person's scale. */
  tared: boolean;
  into: string | null;
}

/** A row's figures as the paper's own arithmetic reads them. */
const foldLine = (line: EditorLine, f: Fields): FoldLine => ({
  key: line.key,
  into: f.into,
  gone: line.gone,
  marks: line.marks,
  taxRefund: line.taxRefund,
  scope: line.scope,
  name: f.name,
  code: f.code.replace(/\D/g, ''),
  unit: f.unit,
  quantity: n(f.quantity),
  places: f.places === 'part' ? 'part' : f.places.trim() === '' ? null : n(f.places),
  netto: n(f.netto),
  brutto: n(f.brutto),
  price: f.price.trim() === '' ? null : n(f.price),
  ref: f.ref,
});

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
  tared: false,
  into: line.into,
  ...edit,
});

const n = (raw: string) => parseTypedMoney(raw) ?? 0;
const trim = (value: number, digits: number) => String(Number(value.toFixed(digits)));
/** One row is open at a time, with at most one of its three tools. */
type Tool = 'base' | 'ai' | 'fold';
type Filter = 'all' | 'attention' | 'noCode' | 'noRef' | 'folded';
const FILTERS: Filter[] = ['all', 'attention', 'noCode', 'noRef', 'folded'];
/** The columns of a wide screen, shared by the heading and every row. */
const COLUMNS =
  'xl:grid xl:grid-cols-[2.5rem_minmax(0,1fr)_6.75rem_4.25rem_4rem_3.25rem_4.25rem_4.25rem_4rem_5.25rem_2rem] xl:items-center xl:gap-x-1.5';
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
  const [open, setOpen] = useState<{ key: string; tool: Tool | null } | null>(null);
  const [panel, setPanel] = useState<'customs' | 'tare' | 'docs' | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ error: string; key?: string } | null>(null);
  const dirty = Object.keys(edits).length > 0;

  const change = useCallback((key: string, patch: Edit) => {
    setRefusal(null);
    setEdits((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }, []);
  // Closing the row above moves the one just pressed: it is put back under the finger.
  const hold = useRef<{ key: string; top: number } | null>(null);
  const topOf = (key: string) => document.getElementById(`row-${key}`)?.getBoundingClientRect().top;
  const show = useCallback((key: string, tool: Tool | null, at: string = key) => {
    const top = topOf(at);
    hold.current = top === undefined ? null : { key, top };
    setOpen({ key, tool });
  }, []);
  const close = useCallback(() => setOpen(null), []);
  useLayoutEffect(() => {
    const held = hold.current;
    hold.current = null;
    const top = held && topOf(held.key);
    if (held && top != null) window.scrollBy(0, top - held.top);
  }, [open]);
  /** To a row named by its number somewhere else on the screen. */
  const goTo = useCallback((key: string) => {
    setFilter('all');
    setSearch('');
    hold.current = null;
    setOpen({ key, tool: null });
    setTimeout(() => document.getElementById(`row-${key}`)?.scrollIntoView({ block: 'center' }), 60);
  }, []);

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

  // What the paper will print once goods are put inside others.
  const folded = useMemo(() => {
    const rows = foldRows(lines.map((line) => foldLine(line, fieldsOf(line, edits[line.key] ?? NO_EDIT))));
    const hostOf = new Map(rows.flatMap((row) => row.guests.map((g) => [g.line.key, { key: row.line.key, merged: g.merged }] as const)));
    return { rows: new Map(rows.map((row) => [row.line.key, row])), hostOf };
  }, [lines, edits]);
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
  // «Netto = brutto − mesta × 1 kg»: the packing of one place, and what the last press did.
  const [perPlace, setPerPlace] = useState('1');
  const [tared, setTared] = useState<{ done: number; typed: string[]; noPlaces: string[]; tooLight: string[] } | null>(null);
  // A folded good's places stand in its host's row, so the packing of all of them comes off the host.
  const tareOf = (kg: number) =>
    nettoByTare(
      [...folded.rows.values()].flatMap((row) => [
        { key: row.line.key, places: row.places, brutto: row.line.brutto },
        ...row.guests.map((g) => ({ key: g.line.key, places: 'part' as const, brutto: g.line.brutto })),
      ]),
      kg,
    );
  const nettoPatch = (f: Fields, netto: number): Edit => ({
    netto: String(netto),
    tared: true,
    // A row priced by the kilo states one weight twice.
    ...(f.unit === 'кг' && n(f.quantity) === n(f.netto) ? { quantity: String(netto) } : {}),
  });
  const kgPerPlace = parseTypedMoney(perPlace);
  function applyTare(only: readonly string[] | null) {
    if (kgPerPlace === null || !(kgPerPlace > 0)) return;
    const found = tareOf(kgPerPlace);
    const out = { done: 0, typed: [] as string[], noPlaces: [] as string[], tooLight: [] as string[] };
    const next = { ...edits };
    for (const line of lines) {
      const result = found.get(line.key);
      if (!result || (only && !only.includes(line.key))) continue;
      const f = fieldsOf(line, edits[line.key] ?? NO_EDIT);
      // A netto somebody typed is a weighed one: the button does not write over it (3.1 a).
      if (!only && !f.tared && n(f.netto) !== n(f.brutto) && n(f.netto) > 0) {
        if (result.netto !== n(f.netto)) out.typed.push(line.key);
      } else if (result.problem === 'no_places') out.noPlaces.push(line.key);
      else if (result.problem === 'too_light') out.tooLight.push(line.key);
      else {
        next[line.key] = { ...next[line.key], ...nettoPatch(f, result.netto!) };
        out.done += 1;
      }
    }
    setRefusal(null);
    setEdits(next);
    setTared(out);
  }
  const numberOf = useCallback((key: string) => lines.findIndex((line) => line.key === key) + 1, [lines]);
  const hosts = useMemo(
    () =>
      lines.flatMap((line, i) => {
        const f = fieldsOf(line, edits[line.key] ?? NO_EDIT);
        if (line.gone || f.into !== null) return [];
        const host: Host = {
          key: line.key,
          no: i + 1,
          name: f.name,
          marks: line.marks,
          scope: line.scope,
          code: f.code.replace(/\D/g, ''),
          m3: line.m3,
          netto: n(f.netto),
          brutto: n(f.brutto),
          places: f.places === 'part' || f.places.trim() === '' ? null : n(f.places),
        };
        return [host];
      }),
    [lines, edits],
  );
  const hostView = (key: string) => {
    const at = folded.hostOf.get(key);
    const host = at && hosts.find((h) => h.key === at.key);
    return host ? { key: host.key, no: host.no, name: host.name, merged: at.merged } : null;
  };

  async function send(run: () => Promise<{ ok: true } | { ok: false; error: string; key?: string }>) {
    setBusy(true);
    setRefusal(null);
    try {
      const result = await run();
      if (!result.ok) {
        setRefusal(result);
        // New cargo or new figures: the rows are read again, what was typed stays.
        if (result.error === 'changed') router.refresh();
        if (result.key) goTo(result.key);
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
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { refId, tared: _, ...f } = fieldsOf(line, edits[line.key] ?? NO_EDIT);
          // The browser names the base's row; its words are read from the file again.
          return { ...f, key: line.key, sig: line.sig, ref: refId };
        }),
      }),
    );

  const views = useMemo(
    () =>
      lines.map((line, i) => {
        const f = fieldsOf(line, edits[line.key] ?? NO_EDIT);
        const merged = folded.hostOf.get(line.key)?.merged ?? false;
        const live = !line.gone && !f.drop;
        const is: Record<Filter, boolean> = {
          all: true,
          attention:
            refusal?.key === line.key ||
            line.gone ||
            line.fresh ||
            (line.changed && !f.stamp) ||
            (f.ref !== null && !refStanding(f.ref.declaredAt, today).ok),
          noCode: live && !/^\d{10}$/.test(f.code.replace(/\D/g, '')),
          // A good inside a row of its own code is printed by that row, reference and all.
          noRef: live && !merged && f.ref === null,
          folded: f.into !== null || (folded.rows.get(line.key)?.guests.length ?? 0) > 0,
        };
        const words = [f.name, f.code, String(i + 1), ...line.marks.map((m) => m.text)].join(' ').toLowerCase();
        return { line, no: i + 1, is, words };
      }),
    [lines, edits, folded, refusal, today],
  );
  const needle = search.trim().toLowerCase();
  // The open row stays while it is worked on, even once it no longer answers the filter.
  const drawn = views.filter((v) => v.line.key === open?.key || (v.is[filter] && (!needle || v.words.includes(needle))));
  const numbers = (keys: readonly string[]) => (
    <span className="inline-flex flex-wrap gap-x-1.5">
      {keys.map((key) => (
        <button key={key} type="button" className="min-h-7 min-w-6 font-semibold underline" onClick={() => goTo(key)}>
          {numberOf(key)}
        </button>
      ))}
    </span>
  );
  const banned = byKind.some((k) => isBanKind(k.kind));

  /** Enter and the arrows walk a column, as in Excel. */
  function walk(e: KeyboardEvent<HTMLUListElement>) {
    const box = e.target;
    if (!(box instanceof HTMLInputElement) || !box.dataset.column) return;
    const step = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const column = [...e.currentTarget.querySelectorAll<HTMLInputElement>(`input[data-column="${box.dataset.column}"]`)].filter((el) => el.offsetParent !== null);
    const next = column[column.indexOf(box) + step];
    next?.focus();
    next?.select();
  }

  return (
    <div className="space-y-3 pb-24" data-testid="invoice-editor">
      <div className="card space-y-2 p-3 text-sm" data-testid="invoice-totals">
        <p className="flex flex-wrap gap-x-5 gap-y-1">
          <b>{t('rows', { n: sum.rows })}</b>
          <span>
            {t('totalInvoice')}: <b>{trim(sum.brutto, 3)} kg</b> · {t('netto')} <b>{trim(sum.netto, 3)}</b>
          </span>
          <span className="text-ink-500">
            {t('totalSystem')}: {trim(sum.system, 1)} kg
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
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary btn-sm"
            aria-expanded={panel === 'customs'}
            data-testid="invoice-customs-open"
            onClick={() => setPanel((p) => (p === 'customs' ? null : 'customs'))}
          >
            <span>
              🛃 {t('customsTitle')}
              {customs.totalUsd !== null ? (
                <b data-testid="invoice-customs-total"> ≈ ${trim(customs.totalUsd, 2)}</b>
              ) : (
                customs.gaps.length > 0 && <span className="text-warn"> · {t('gapsShort', { n: customs.gaps.length })}</span>
              )}
            </span>
          </button>
          <button
            type="button"
            className="btn-secondary btn-sm"
            aria-expanded={panel === 'tare'}
            data-testid="invoice-tare-open"
            onClick={() => setPanel((p) => (p === 'tare' ? null : 'tare'))}
          >
            ⚖️ {t('tareApply')}
          </button>
          {byKind.length > 0 && (
            <button
              type="button"
              className={`btn-secondary btn-sm ${banned ? 'text-bad' : ''}`}
              aria-expanded={panel === 'docs'}
              data-testid="invoice-docs-open"
              onClick={() => setPanel((p) => (p === 'docs' ? null : 'docs'))}
            >
              {banned ? '⛔' : '🧾'} {tdoc('title')}: {byKind.length}
            </button>
          )}
        </div>

        {panel === 'customs' && (
          <div className="space-y-1 border-t border-line pt-2" data-testid="invoice-customs">
            {customs.totalUsd !== null ? (
              <p className="text-ink-500">{t('withFee', { fee: trim(customs.feeUsd ?? 0, 2) })}</p>
            ) : customs.gaps.length > 0 ? (
              <div className="text-warn" data-testid="invoice-customs-gaps">
                {t('customsGaps', { n: customs.gaps.length })}: № {numbers(customs.gaps)}
                {customs.readyUsd > 0 && (
                  <span className="block text-ink-500">
                    {t('customsReady', { n: customsRows.length - customs.gaps.length, sum: trim(customs.readyUsd, 2) })}
                  </span>
                )}
              </div>
            ) : (
              <p className="text-warn">{t('customsNoRate')}</p>
            )}
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={certificate} onChange={(e) => setCertificate(e.target.checked)} />
              {t('certificate')}
            </label>
            <p className="text-xs text-ink-500">{t('customsNote')}</p>
          </div>
        )}

        {panel === 'tare' && (
          <div className="space-y-2 border-t border-line pt-2" data-testid="invoice-tare">
            <div className="flex flex-wrap items-end gap-2">
              <label className="w-40 text-xs text-ink-500">
                {t('tareLabel')}
                <input
                  className="input text-base"
                  inputMode="decimal"
                  autoComplete="off"
                  value={perPlace}
                  data-testid="invoice-tare-kg"
                  onChange={(e) => setPerPlace(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn-primary"
                disabled={kgPerPlace === null || !(kgPerPlace > 0)}
                data-testid="invoice-tare-apply"
                onClick={() => applyTare(null)}
              >
                {t('tareApply')}
              </button>
            </div>
            <p className="text-xs text-ink-500">{t('tareHint')}</p>
            {tared && (
              <div className="space-y-1" data-testid="invoice-tare-result">
                <p className="text-good">✅ {t('tareDone', { n: tared.done })}</p>
                {tared.typed.length > 0 && (
                  <div className="text-ink-700">
                    {t('tareTyped')}: № {numbers(tared.typed)}{' '}
                    <button type="button" className="underline" data-testid="invoice-tare-typed" onClick={() => applyTare(tared.typed)}>
                      {t('tareTypedToo')}
                    </button>
                  </div>
                )}
                {tared.noPlaces.length > 0 && (
                  <div className="text-warn">
                    ⚠ {t('tareNoPlaces')}: № {numbers(tared.noPlaces)}
                  </div>
                )}
                {tared.tooLight.length > 0 && (
                  <div className="font-semibold text-bad">
                    ⚠ {t('tareTooLight')}: № {numbers(tared.tooLight)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {panel === 'docs' && byKind.length > 0 && (
          <ul className="space-y-1 border-t border-line pt-2 [overflow-wrap:anywhere]" data-testid="invoice-docs">
            {byKind.map((k) => (
              <li key={k.kind} data-testid="invoice-doc-kind" data-kind={k.kind} className={isBanKind(k.kind) ? 'font-semibold text-bad' : ''}>
                {dirOf(k.kind) === 'cn_export' ? '🇨🇳' : '🇺🇿'} {docIcon(k.kind, k.level)} {tdoc(`kinds.${k.kind}`)}
                {k.level === 'maybe' ? ` (${tdoc(isBanKind(k.kind) ? 'maybeBan' : 'maybe')})` : ''}: №{' '}
                {numbers(k.codes.flatMap((c) => c.names).sort((a, b) => numberOf(a) - numberOf(b)))}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Which rows still need a hand: the way through a long invoice. */}
      <div className="sticky top-14 z-10 -mx-1 space-y-1.5 bg-surface px-1 pt-1.5" data-testid="invoice-find">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
          <div className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto">
            {FILTERS.map((key) => {
              const count = views.filter((v) => v.is[key]).length;
              if (key !== 'all' && count === 0 && filter !== key) return null;
              const on = filter === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  data-testid={`invoice-filter-${key}`}
                  className={`min-h-9 shrink-0 whitespace-nowrap rounded-lg border px-2.5 text-sm ${
                    on ? 'border-ink-900 bg-ink-900 font-semibold text-surface' : 'border-line-strong bg-surface-raised'
                  } ${!on && key === 'attention' ? 'text-bad' : ''}`}
                  onClick={() => setFilter(key)}
                >
                  {t(`filters.${key}`)} {count}
                </button>
              );
            })}
          </div>
          <input
            type="search"
            className="input-sm min-w-0 text-base sm:flex-1"
            placeholder={t('findRow')}
            aria-label={t('findRow')}
            value={search}
            data-testid="invoice-find-text"
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className={`hidden border-b border-line-strong px-2 pb-1 text-xs font-semibold text-ink-500 ${COLUMNS}`} aria-hidden>
          <span>№</span>
          <span>{t('name')}</span>
          <span>TNVED</span>
          <span>{t('quantity')}</span>
          <span>{t('unit')}</span>
          <span>{t('places')}</span>
          <span className="first-letter:uppercase">{t('netto')}</span>
          <span>{t('brutto')}</span>
          <span>{t('price', { unit: '1' })}</span>
          <span className="col-span-2">{t('refCol')}</span>
        </div>
      </div>

      {drawn.length === 0 && <p className="card p-4 text-sm text-ink-500">{t('noRows')}</p>}
      <ul className="space-y-2 [overflow-anchor:none] xl:space-y-1" onKeyDown={walk}>
        {drawn.map(({ line, no }, i) => {
          const isOpen = open?.key === line.key;
          return (
            <Row
              key={line.key}
              no={no}
              nextKey={isOpen ? (drawn[i + 1]?.line.key ?? null) : null}
              batchId={batchId}
              merge={merge}
              certificate={certificate}
              docDirs={docDirs}
              folded={folded.rows.get(line.key) ?? null}
              host={hostView(line.key)}
              numberOf={numberOf}
              hosts={isOpen ? hosts : NO_HOSTS}
              line={line}
              edit={edits[line.key] ?? NO_EDIT}
              today={today}
              customs={customs.rows.get(line.key) ?? null}
              law={laws[(edits[line.key]?.code ?? line.code).replace(/\D/g, '')] ?? null}
              docs={docs[(edits[line.key]?.code ?? line.code).replace(/\D/g, '')] ?? null}
              refused={refusal?.key === line.key ? refusal.error : null}
              open={isOpen}
              tool={isOpen ? open.tool : null}
              onChange={change}
              onShow={show}
              onClose={close}
              onGoTo={goTo}
            />
          );
        })}
      </ul>

      <div className="sticky bottom-20 z-10 space-y-2 rounded-xl border border-line bg-surface-raised p-3 shadow-lg md:bottom-4">
        {refusal && (
          <p className="text-sm font-semibold text-bad" role="alert" data-testid="invoice-refusal">
            ⚠ {refusal.key ? `№ ${numberOf(refusal.key)}: ` : ''}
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

const NO_HOSTS: Host[] = [];
/** A figure's box: a thumb's size on a phone, a table cell on a wide screen. */
const BOX = 'input px-2 text-base xl:h-9 xl:min-h-0 xl:rounded-lg xl:px-1.5 xl:text-sm';

const Row = memo(function Row({
  no,
  nextKey,
  batchId,
  merge,
  certificate,
  docDirs,
  folded,
  host,
  numberOf,
  hosts,
  line,
  edit,
  today,
  customs,
  law,
  docs,
  refused,
  open,
  tool,
  onChange,
  onShow,
  onClose,
  onGoTo,
}: {
  no: number;
  /** The row below as the list is drawn now. */
  nextKey: string | null;
  batchId: string;
  merge: string | null;
  certificate: boolean;
  docDirs: DocDirection[];
  /** This row as it prints, with what was put inside it. */
  folded: FoldedRow<FoldLine> | null;
  /** The row it travels inside. */
  host: { key: string; no: number; name: string; merged: boolean } | null;
  numberOf: (key: string) => number;
  /** The rows a good can be put inside; handed to the open row only. */
  hosts: Host[];
  line: EditorLine;
  edit: Edit;
  today: string;
  customs: RowCustoms | null;
  law: InvoiceLaw | null;
  docs: CodeDocs | null;
  refused: string | null;
  open: boolean;
  tool: Tool | null;
  onChange: (key: string, patch: Edit) => void;
  onShow: (key: string, tool: Tool | null, at?: string) => void;
  onClose: () => void;
  onGoTo: (key: string) => void;
}) {
  const t = useTranslations('furaInvoys');
  const f = fieldsOf(line, edit);
  const set = (patch: Edit) => onChange(line.key, patch);
  const toggle = () => (open ? onClose() : onShow(line.key, null));
  const pickTool = (next: Tool) => onShow(line.key, open && tool === next ? null : next);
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

  const guests = folded?.guests ?? [];
  const mayFold = !line.gone && !host && guests.length === 0;
  const refIcon = f.ref ? (refStanding(f.ref.declaredAt, today).ok ? '🟢' : '🔴') : null;
  const askedDocs = (docs?.needs ?? []).filter((need) => isAsked(need.level));
  const docMark = askedDocs.some((need) => isBanKind(need.kind)) ? '⛔' : askedDocs.length > 0 ? '📄' : null;
  const payment = customs?.ok ? `≈ $${trim(customs.figures.customsUsd, 2)}` : null;
  const self: Host = {
    key: line.key,
    no,
    name: f.name,
    marks: line.marks,
    scope: line.scope,
    code: f.code.replace(/\D/g, ''),
    m3: line.m3,
    netto: n(f.netto),
    brutto: n(f.brutto),
    places: f.places === 'part' || f.places.trim() === '' ? null : n(f.places),
  };

  return (
    <li
      id={`row-${line.key}`}
      data-testid="invoice-row"
      data-open={open}
      className={`card p-3 xl:rounded-lg xl:px-2 xl:py-1.5 ${refused ? 'border-bad' : open ? 'border-ink-500' : ''} ${line.gone ? 'opacity-70' : ''} ${
        host ? 'bg-surface-sunken' : ''
      }`}
    >
      <div className={`grid grid-cols-[2.5rem_minmax(0,1fr)_2.25rem] items-start gap-2 ${COLUMNS}`}>
        {line.photoId ? (
          <LightboxImg attachmentId={line.photoId} alt={line.name} testId="invoice-photo" className="h-10 w-10 rounded-lg object-cover" />
        ) : (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-ink-400">📦</span>
        )}
        <button type="button" className="min-w-0 text-left" aria-expanded={open} data-testid="invoice-open" onClick={toggle}>
          <span className="block truncate text-xs text-ink-500">
            <b className="text-ink-900">{no}</b> ·{' '}
            {line.marks.map((m, i) => (
              <span key={i} className={m.red ? 'font-bold text-bad' : ''}>
                {i > 0 ? ', ' : ''}
                {m.text}
              </span>
            ))}
          </span>
          <span title={f.name} className="line-clamp-2 text-sm font-semibold leading-tight text-ink-900 [overflow-wrap:anywhere]">{f.name}</span>
          <span className="mt-0.5 block text-xs text-ink-700 [overflow-wrap:anywhere] xl:hidden" data-testid="invoice-row-short">
            <span className={`font-mono ${self.code ? '' : 'font-semibold text-warn'}`}>{f.code || t('filters.noCode')}</span> · {f.quantity} {f.unit} ·{' '}
            {f.netto}/{f.brutto} kg
            {payment ? ` · ${payment}` : ''} {refIcon ?? ''} {docMark ?? ''}
          </span>
          {host && <span className="block text-xs font-semibold text-ink-700">📎 {t('fold.insideShort', { no: host.no })}</span>}
          {guests.length > 0 && (
            <span className="block text-xs font-semibold text-ink-700">
              📎 + № {guests.map((g) => numberOf(g.line.key)).join(', ')} · {t('fold.total', { kg: trim(folded!.brutto ?? 0, 3) })}
            </span>
          )}
        </button>
        <button type="button" className="min-h-9 text-ink-500 xl:hidden" aria-label={t(open ? 'closeRow' : 'openRow')} onClick={toggle}>
          {open ? '▲' : '▼'}
        </button>
        <div className={`col-span-full grid-cols-2 gap-2 sm:grid-cols-4 xl:contents ${open ? 'grid' : 'hidden'}`}>
          <Cell label="TNVED" testId="invoice-code" value={f.code} onChange={(code) => set({ code })} />
          <Cell label={t('quantity')} testId="invoice-quantity" value={f.quantity} onChange={(quantity) => set({ quantity })} />
          <label className="min-w-0 text-xs text-ink-500">
            <span className="xl:sr-only">{t('unit')}</span>
            <select className={BOX} value={f.unit} data-testid="invoice-unit" onChange={(e) => set({ unit: e.target.value })}>
              {units.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          {f.places === 'part' ? (
            <p className="min-w-0 text-xs text-ink-500">
              <span className="xl:sr-only">{t('places')}</span>
              <button type="button" className="block text-left underline" title={t('partOfPlace')} onClick={() => set({ places: '' })}>
                <span className="xl:hidden">{t('partOfPlace')} </span>✎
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
            onChange={(netto) => set({ netto, tared: false, ...(f.unit === 'кг' && f.quantity === f.netto ? { quantity: netto } : {}) })}
          />
          <Cell label={`${t('brutto')}, kg`} testId="invoice-brutto" value={f.brutto} onChange={(brutto) => set({ brutto })} />
          <Cell label={t('price', { unit: f.unit })} testId="invoice-price" value={f.price} onChange={(price) => set({ price })} />
        </div>
        <button
          type="button"
          className="hidden min-h-9 min-w-0 rounded-lg px-1 text-left text-xs hover:bg-surface-sunken xl:block"
          data-testid="invoice-row-ref"
          onClick={() => pickTool('base')}
        >
          <span className="block truncate">
            {refIcon ?? <span className="font-semibold text-brand-700 underline">📥 {t('base')}</span>} {docMark ?? ''}
          </span>
          {payment && <b className="block truncate">{payment}</b>}
        </button>
        <button type="button" className="hidden min-h-9 text-ink-500 xl:block" aria-label={t(open ? 'closeRow' : 'openRow')} onClick={toggle}>
          {open ? '▲' : '▼'}
        </button>
      </div>

      {/* What needs an answer is said on a closed row too. */}
      {line.gone && (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-bad" data-testid="invoice-row-gone">
          🚫 {t('gone')}
          <button type="button" className="btn-secondary btn-sm" onClick={() => set({ drop: true })}>
            {t('drop')}
          </button>
        </p>
      )}
      {line.fresh && (
        <p className="mt-1 text-sm font-semibold text-warn" data-testid="invoice-row-new">
          🆕 {t('fresh')}
        </p>
      )}
      {line.changed && !f.stamp && (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-warn" data-testid="invoice-row-changed">
          ⚠ {t('cargoChanged')}
          <button type="button" className="btn-secondary btn-sm" onClick={() => set({ stamp: true })}>
            ✓ {t('seen')}
          </button>
        </p>
      )}
      {refused && <p className="mt-1 text-sm font-semibold text-bad">⚠ {t(`errors.${refused}` as 'errors.failed')}</p>}

      {open && (
        <div className="mt-2 space-y-2 border-t border-line pt-2" data-testid="invoice-row-detail">
          <label className="block text-xs text-ink-500">
            {t('name')}
            <textarea className="input h-16 py-2 text-base" data-testid="invoice-name" value={f.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span>
              <b>{line.m3 === null ? '—' : trim(line.m3, 3)}</b> {t('m3')}
            </span>
            {amount > 0 && (
              <span>
                {t('amount')}: <b>${trim(amount, 2)}</b>
              </span>
            )}
            {f.ref ? (
              <RefLine value={f.ref} today={today} onClear={() => set({ ref: null, refId: null })} />
            ) : (
              <span className="text-ink-500">{t('noRef')}</span>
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
          {host && (
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="invoice-fold">
              <span className="min-w-0 break-words">
                📎{' '}
                <button type="button" className="text-left underline" onClick={() => onGoTo(host.key)}>
                  {t('fold.inside', { no: host.no, name: host.name })}
                </button>
                . {t(host.merged ? 'fold.merged' : 'fold.ownRow')}
              </span>
              <button type="button" className="btn-secondary btn-sm" data-testid="invoice-unfold" onClick={() => set({ into: null })}>
                ↩ {t('fold.undo')}
              </button>
            </div>
          )}
          {folded && guests.length > 0 && (
            <div className="space-y-1 rounded-lg bg-surface-sunken p-2 text-sm" data-testid="invoice-guests">
              <p>
                📎 {t('fold.has')}:{' '}
                <b>
                  {t('netto')} {trim(folded.netto, 3)} · {t('brutto').toLowerCase()} {trim(folded.brutto ?? 0, 3)} kg
                  {typeof folded.places === 'number' ? ` · ${t('places').toLowerCase()} ${folded.places}` : ''}
                </b>
              </p>
              <ul className="space-y-1">
                {guests.map((g) => (
                  <li key={g.line.key} className="break-words text-xs">
                    <button type="button" className="underline" onClick={() => onGoTo(g.line.key)}>
                      № {numberOf(g.line.key)}
                    </button>{' '}
                    <b className="text-bad">{g.line.marks.map((m) => m.text).join(', ')}</b> {g.line.name}: {trim(g.line.netto, 3)} / {trim(g.line.brutto, 3)} kg
                    {typeof g.line.places === 'number' ? ` · ${t('places').toLowerCase()} ${g.line.places}` : ''} ·{' '}
                    {t(g.merged ? 'fold.mergedShort' : 'fold.ownRowShort')}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary btn-sm" aria-expanded={tool === 'base'} data-testid="invoice-base" onClick={() => pickTool('base')}>
              📥 {t('base')}
            </button>
            <button type="button" className="btn-secondary btn-sm" aria-expanded={tool === 'ai'} data-testid="invoice-ai" onClick={() => pickTool('ai')}>
              🤖 {t('ai.open')}
            </button>
            {mayFold && hosts.some((h) => h.key !== line.key && h.scope === line.scope) && (
              <button type="button" className="btn-secondary btn-sm" aria-expanded={tool === 'fold'} data-testid="invoice-fold-open" onClick={() => pickTool('fold')}>
                📎 {t('fold.put')}
              </button>
            )}
            {nextKey && (
              <button
                type="button"
                className="btn-secondary btn-sm sm:ml-auto"
                data-testid="invoice-next"
                // The next good stands where this one stood.
                onClick={() => onShow(nextKey, tool === 'base' ? 'base' : null, line.key)}
              >
                {t('next')} ↓
              </button>
            )}
          </div>
          {tool === 'fold' && mayFold && (
            <FoldPicker self={self} hosts={hosts} onPick={(into) => { set({ into }); onShow(line.key, null); }} />
          )}
          {tool === 'ai' && (
            <CodeOptionsPanel
              batchId={batchId}
              merge={merge}
              lineKey={line.key}
              fields={f}
              quantity={n(f.quantity)}
              netto={n(f.netto)}
              current={customs}
              certificate={certificate}
              docDirs={docDirs}
              onPick={(code) => {
                // A reference belongs to its code: another code's declaration says nothing about this one.
                set({ code, ref: null, refId: null });
                onShow(line.key, null);
              }}
            />
          )}
          {tool === 'base' && (
            <BasePicker
              batchId={batchId}
              fields={f}
              onPick={(row) => {
                set({
                  refId: row.id,
                  ref: { declaration: row.declaration, item: row.item, declaredAt: row.declaredAt, name: row.name, unit: row.unit, priceUsd: row.priceUsd },
                });
                onShow(line.key, null);
              }}
            />
          )}
        </div>
      )}
    </li>
  );
});

/** On a wide screen the heading names the column; on a phone each box carries its own name. */
function Cell({ label, testId, value, onChange }: { label: string; testId: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="min-w-0 text-xs text-ink-500">
      <span className="block truncate first-letter:uppercase xl:sr-only">{label}</span>
      <input className={BOX} inputMode="decimal" autoComplete="off" value={value} data-testid={testId} data-column={testId} onChange={(e) => onChange(e.target.value)} />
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
