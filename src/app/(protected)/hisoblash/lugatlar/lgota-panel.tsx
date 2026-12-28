'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import type { LgotaInput, LgotaListRow } from '@/modules/wms/calc/lgota';
import { checkLgotaAction, saveLgotaAction, setLgotaActiveAction, type CalcFormState } from '../actions';

const dayLabel = (day: string) => day.split('-').reverse().join('.');

/**
 * The dictionary of lowered duties: what the acts say, who has compared it
 * with the act, and the VED's own corrections. The code search is the rates
 * table's (`?kod=`), so one press answers «the rate and its lgota».
 */
export function LgotaPanel({
  rows,
  total,
  unchecked,
  kod,
}: {
  rows: LgotaListRow[];
  total: number;
  unchecked: number;
  kod: string;
}) {
  const t = useTranslations('calc');
  const tc = useTranslations('common');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  /** The row being edited, 'new', or nothing. */
  const [editing, setEditing] = useState<string | null>(null);

  const press = (work: () => Promise<CalcFormState>, done?: () => void) =>
    startTransition(async () => {
      const result = await work();
      setError(result.error ?? null);
      if (result.error) return;
      done?.();
      router.refresh();
    });

  return (
    <div className="card !p-3" data-testid="dict-lgota">
      <p className="text-2xs text-ink-500">{t('lgota.dictHint')}</p>
      <form className="mt-2 flex flex-wrap items-end gap-2" method="get">
        <label className="text-2xs">
          <span className="label">TNVED</span>
          <input
            className="input input-sm !w-36 font-mono"
            data-testid="dict-lgota-search"
            defaultValue={kod}
            inputMode="numeric"
            name="kod"
          />
        </label>
        <button className="btn" type="submit">
          🔍
        </button>
        <button
          type="button"
          className="btn-secondary"
          data-testid="lgota-add"
          onClick={() => setEditing(editing === 'new' ? null : 'new')}
        >
          + {t('lgota.add')}
        </button>
      </form>
      {error ? (
        <p className="mt-1 text-2xs text-bad" role="alert" data-testid="lgota-error">
          ⚠ {t.has(`errors.${error}`) ? t(`errors.${error}` as 'errors.not_found') : error}
        </p>
      ) : null}
      {editing === 'new' ? (
        <LgotaForm
          key="new"
          row={null}
          code={kod}
          pending={pending}
          onCancel={() => setEditing(null)}
          onSave={(input) => press(() => saveLgotaAction(null, input), () => setEditing(null))}
          onError={setError}
        />
      ) : null}
      <p className="mt-2 text-2xs text-ink-500" data-testid="lgota-counts">
        {t('lgota.counts', { total, unchecked })}
        {total > rows.length ? ` · ${t('lgota.more', { shown: rows.length })}` : ''}
      </p>
      <ul className="mt-1 divide-y divide-line">
        {rows.map((row) => (
          <li
            key={row.id}
            className={`py-2 text-sm [overflow-wrap:anywhere] ${row.active && row.state !== 'ended' ? '' : 'text-ink-500'}`}
            data-testid="lgota-row"
          >
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono tabular-nums">{row.codePrefix}</span>
              <span className="font-semibold">
                {[row.dutyPct === null ? null : t('lgota.duty', { pct: row.dutyPct }), row.vatFree ? t('vatFree') : null]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {!row.active ? <span className="chip chip-neutral">{t('lgota.off')}</span> : null}
              {row.checked ? (
                <span className="text-2xs text-good">✓ {t('lgota.checked')}</span>
              ) : (
                <span className="text-2xs text-warn">⚠ {t('lgota.unchecked')}</span>
              )}
            </div>
            <p className="text-2xs">
              {row.actUrl ? (
                <a className="underline" href={row.actUrl} target="_blank" rel="noreferrer">
                  {row.act}
                </a>
              ) : (
                row.act
              )}
              {row.validTo
                ? ` · ${t(row.validTo < tashkentDay() ? 'lgota.ended' : 'lgota.until', { day: dayLabel(row.validTo) })}`
                : ''}
              {row.goods ? ` · ${row.goods}` : ''}
              {row.exceptPrefixes.length > 0 ? ` · ${t('lgota.except', { codes: row.exceptPrefixes.join(', ') })}` : ''}
            </p>
            {row.condition ? <p className="text-2xs">{t('lgota.condition', { text: row.condition })}</p> : null}
            <div className="mt-1 flex flex-wrap gap-2">
              {!row.checked && row.active ? (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={pending}
                  data-testid="lgota-check"
                  onClick={() => press(() => checkLgotaAction(row.id))}
                >
                  ✓ {t('lgota.check')}
                </button>
              ) : null}
              <button
                type="button"
                className="btn-secondary btn-sm"
                data-testid="lgota-edit"
                onClick={() => setEditing(editing === row.id ? null : row.id)}
              >
                {tc('edit')}
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={pending}
                data-testid="lgota-toggle"
                onClick={() => press(() => setLgotaActiveAction(row.id, !row.active))}
              >
                {t(row.active ? 'lgota.turnOff' : 'lgota.turnOn')}
              </button>
            </div>
            {editing === row.id ? (
              <LgotaForm
                row={row}
                code=""
                pending={pending}
                onCancel={() => setEditing(null)}
                onSave={(input) => press(() => saveLgotaAction(row.id, input), () => setEditing(null))}
                onError={setError}
              />
            ) : null}
          </li>
        ))}
        {rows.length === 0 ? <li className="py-2 text-sm text-ink-500">{t('lgota.none')}</li> : null}
      </ul>
    </div>
  );
}

/** Controlled and never a form action: a refusal keeps every typed box
 * (#377/#463). */
function LgotaForm({
  row,
  code,
  pending,
  onSave,
  onCancel,
  onError,
}: {
  row: LgotaListRow | null;
  code: string;
  pending: boolean;
  onSave: (input: LgotaInput) => void;
  onCancel: () => void;
  onError: (code: string | null) => void;
}) {
  const t = useTranslations('calc');
  const tc = useTranslations('common');
  const [prefix, setPrefix] = useState(row?.codePrefix ?? code);
  const [except, setExcept] = useState(row?.exceptPrefixes.join(', ') ?? '');
  const [pct, setPct] = useState(row ? (row.dutyPct === null ? '' : String(row.dutyPct)) : '0');
  const [vatFree, setVatFree] = useState(row?.vatFree ?? false);
  const [goods, setGoods] = useState(row?.goods ?? '');
  const [condition, setCondition] = useState(row?.condition ?? '');
  const [actName, setActName] = useState(row?.act ?? '');
  const [url, setUrl] = useState(row?.actUrl ?? '');
  const [from, setFrom] = useState(row?.validFrom ?? tashkentDay());
  const [to, setTo] = useState(row?.validTo ?? '');

  const save = () => {
    // A rate keeps the dictionary's plain comma swap (his 3b, 2026-10-07);
    // `Number('7 %')` is NaN and is refused here, in words.
    const duty = pct.trim() === '' ? null : Number(pct.replace(',', '.'));
    if (duty !== null && !Number.isFinite(duty)) {
      onError('bad_number');
      return;
    }
    onSave({
      codePrefix: prefix.replace(/\s/g, ''),
      exceptPrefixes: except.split(/[\s,;]+/).filter(Boolean),
      dutyPct: duty,
      vatFree,
      goods,
      condition,
      act: actName,
      actUrl: url,
      validFrom: from,
      validTo: to === '' ? null : to,
    });
  };

  const text = (label: string, value: string, set: (v: string) => void, testid: string, mono = false) => (
    <label className="block text-2xs">
      <span className="label">{label}</span>
      <input
        className={`input input-sm ${mono ? 'font-mono' : ''}`}
        data-testid={testid}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-line p-2" data-testid="lgota-form">
      <div className="grid gap-2 sm:grid-cols-3">
        {text(t('lgota.fCode'), prefix, setPrefix, 'lgota-code', true)}
        {text(t('lgota.fDuty'), pct, setPct, 'lgota-duty', true)}
        {text(t('lgota.fExcept'), except, setExcept, 'lgota-except', true)}
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={vatFree} data-testid="lgota-vat" onChange={(e) => setVatFree(e.target.checked)} />
        {t('vatFree')}
      </label>
      {text(t('lgota.fAct'), actName, setActName, 'lgota-act')}
      {text(t('lgota.fUrl'), url, setUrl, 'lgota-url')}
      {text(t('lgota.fGoods'), goods, setGoods, 'lgota-goods')}
      {text(t('lgota.fCondition'), condition, setCondition, 'lgota-condition')}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-2xs">
          <span className="label">{t('lgota.fFrom')}</span>
          <input type="date" className="input input-sm" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="block text-2xs">
          <span className="label">{t('lgota.fTo')}</span>
          <input
            type="date"
            className="input input-sm"
            data-testid="lgota-to"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={pending} data-testid="lgota-save" onClick={save}>
          {tc('save')}
        </button>
        <button type="button" className="btn-secondary" onClick={onCancel}>
          {tc('cancel')}
        </button>
      </div>
    </div>
  );
}
