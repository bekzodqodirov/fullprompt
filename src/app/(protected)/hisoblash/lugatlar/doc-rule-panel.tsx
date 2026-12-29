'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { DocReasons } from '@/components/doc-needs';
import { DOC_KIND_LIST, dirOf, type DocKind } from '@/modules/wms/docrules/rule';
import type { DocRuleInput, DocRuleListRow } from '@/modules/wms/docrules/service';
import { addDocRuleAction, markDocRuleAction, type CalcFormState } from '../actions';

const EMPTY: DocRuleInput = { kind: 'CERT', code: '', partial: false, goods: '', condition: '', act: '', actUrl: '' };

/** 0601100000-0601109999 → «0601 10»: the digits the act wrote, a real interval as both ends. */
const codeText = (from: string, to: string) => {
  let digits = 10;
  while (digits > 2 && from[digits - 1] === '0' && to[digits - 1] === '9') digits -= 1;
  return from.slice(0, digits) === to.slice(0, digits) ? from.slice(0, digits) : `${from} – ${to}`;
};

/**
 * The dictionary of papers by code. Nothing is listed until a code is typed (five thousand rows answer no question);
 * a wrong row is switched off and the right one added, so what the act said stays readable.
 */
export function DocRulePanel({ rows, total, all, kod }: { rows: DocRuleListRow[]; total: number; all: number; kod: string }) {
  const t = useTranslations('docRules');
  const tcalc = useTranslations('calc');
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<DocRuleInput | null>(null);
  const press = (work: () => Promise<CalcFormState>, done?: () => void) =>
    start(async () => {
      const result = await work();
      setError(result.error ?? null);
      if (result.error) return;
      done?.();
      router.refresh();
    });
  const text = (key: 'code' | 'goods' | 'condition' | 'act' | 'actUrl', label: string) =>
    form && (
      <label className="block text-2xs">
        <span className="label">{label}</span>
        <input className="input input-sm" value={form[key]} data-testid={`doc-rule-${key}`} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      </label>
    );

  return (
    <div className="card !p-3" data-testid="dict-docs">
      <p className="text-2xs text-ink-500">{t('dictHint', { n: all })}</p>
      <form className="mt-2 flex flex-wrap items-end gap-2" method="get">
        <label className="text-2xs">
          <span className="label">TNVED</span>
          <input className="input input-sm !w-36 font-mono" data-testid="dict-docs-search" defaultValue={kod} inputMode="numeric" name="kod" />
        </label>
        <button className="btn" type="submit">
          🔍
        </button>
        <button type="button" className="btn-secondary" data-testid="doc-rule-add" onClick={() => setForm(form ? null : { ...EMPTY, code: kod })}>
          + {t('add')}
        </button>
      </form>
      {error && (
        <p className="mt-1 text-2xs text-bad" role="alert" data-testid="doc-rule-error">
          ⚠ {tcalc.has(`errors.${error}`) ? tcalc(`errors.${error}` as 'errors.not_found') : error}
        </p>
      )}
      {form && (
        <div className="mt-2 space-y-2 rounded-lg border border-line p-2" data-testid="doc-rule-form">
          <label className="block text-2xs">
            <span className="label">{t('fKind')}</span>
            <select className="input input-sm" value={form.kind} data-testid="doc-rule-kind" onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {DOC_KIND_LIST.map((kind: DocKind) => (
                <option key={kind} value={kind}>
                  {dirOf(kind) === 'cn_export' ? '🇨🇳' : '🇺🇿'} {t(`kinds.${kind}`)}
                </option>
              ))}
            </select>
          </label>
          {text('code', t('fCode'))}
          {text('goods', t('fGoods'))}
          {text('condition', t('fCondition'))}
          {text('act', t('fAct'))}
          {text('actUrl', t('fUrl'))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={form.partial} onChange={(e) => setForm({ ...form, partial: e.target.checked })} />
            {t('fPartial')}
          </label>
          <button type="button" className="btn-primary" disabled={pending} data-testid="doc-rule-save" onClick={() => press(() => addDocRuleAction(form), () => setForm(null))}>
            {t('save')}
          </button>
        </div>
      )}
      {kod === '' ? (
        <p className="mt-2 text-2xs text-ink-500">{t('typeCode')}</p>
      ) : (
        <>
          <p className="mt-2 text-2xs text-ink-500">{t('found', { n: total, shown: rows.length })}</p>
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id} className={`min-w-0 space-y-1 py-2 text-sm [overflow-wrap:anywhere] ${row.active ? '' : 'opacity-60'}`} data-testid="doc-rule-row" data-kind={row.kind}>
                <p className="font-semibold">
                  <span className="font-mono">{codeText(row.codeFrom, row.codeTo)}</span> · {dirOf(row.kind) === 'cn_export' ? '🇨🇳' : '🇺🇿'}{' '}
                  {t(`kinds.${row.kind}`)}
                  {row.partial ? ` (${t('maybe')})` : ''}
                  {row.active ? '' : ` · ${t('off')}`}
                </p>
                <DocReasons reasons={[row]} />
                <p className="flex flex-wrap items-center gap-2">
                  {row.checked ? (
                    <span className="text-2xs text-good">✓ {t('checked')}</span>
                  ) : (
                    <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => press(() => markDocRuleAction(row.id, 'check'))}>
                      ✓ {t('check')}
                    </button>
                  )}
                  <button type="button" className="btn-secondary btn-sm" disabled={pending} data-testid="doc-rule-toggle" onClick={() => press(() => markDocRuleAction(row.id, row.active ? 'off' : 'on'))}>
                    {t(row.active ? 'turnOff' : 'turnOn')}
                  </button>
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
