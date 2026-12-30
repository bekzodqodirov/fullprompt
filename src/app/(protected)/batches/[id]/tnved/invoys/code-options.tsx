'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { DocNeeds } from '@/components/doc-needs';
import { dutyText } from '@/modules/wms/calc/duty-text';
import { dirOf, type CodeDocs, type DocDirection } from '@/modules/wms/docrules/rule';
import { rowCustoms, type RowCustoms } from '@/modules/wms/documents/invoice-customs';
import { suggestCodesAction, type CodeOptionsResult } from './actions';
import type { Fields } from './invoice-editor';

type Answer = Extract<CodeOptionsResult, { ok: true }>;

const usd = (value: number) => String(Number(value.toFixed(2)));

/** «🤖 Arzonroq kod bormi?» — the codes that fit the good, each with its payment and papers; a person picks. */
export function CodeOptionsPanel({
  batchId,
  merge,
  lineKey,
  fields,
  quantity,
  netto,
  current,
  certificate,
  docDirs,
  onPick,
}: {
  batchId: string;
  merge: string | null;
  lineKey: string;
  fields: Fields;
  quantity: number;
  netto: number;
  current: RowCustoms | null;
  certificate: boolean;
  docDirs: DocDirection[];
  onPick: (code: string) => void;
}) {
  const t = useTranslations('furaInvoys');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [result, setResult] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function ask() {
    setBusy(true);
    setError(null);
    try {
      const got = await suggestCodesAction({
        batchId,
        key: lineKey,
        merge,
        name: fields.name,
        code: fields.code,
        unit: fields.unit,
        quantity,
        netto,
        answer: result?.answer.question ? `${result.answer.question} — ${reply}`.slice(0, 600) : '',
      });
      if (got.ok) setResult(got);
      else setError(got.error);
    } catch {
      setError('failed');
    } finally {
      setBusy(false);
    }
  }

  const now = current?.ok ? current.figures.customsUsd : null;
  const options = (result?.answer.options ?? [])
    .map((option) => {
      const law = result!.laws[option.code] ?? null;
      const priced = rowCustoms({ key: lineKey, code: option.code, unit: fields.unit, quantity, netto, ref: fields.ref }, law, certificate);
      const docs = result!.docs[option.code] ?? null;
      const papers: CodeDocs | null = docs && { needs: docs.needs.filter((need) => docDirs.includes(dirOf(need.kind))), near: [] };
      return { ...option, law, priced, papers, sum: priced.ok ? priced.figures.customsUsd : null };
    })
    // The cheapest first; what could not be priced stands last, in the model's order.
    .sort((a, b) => (a.sum ?? Infinity) - (b.sum ?? Infinity) || 0);
  const noneCheaper = now !== null && options.length > 0 && options.every((o) => o.sum !== null && o.sum >= now);

  return (
    <div className="space-y-2 rounded-lg bg-surface-sunken p-3 text-sm" data-testid="invoice-ai-panel">
      <p className="text-xs text-ink-500">{t('ai.hint')}</p>
      {result && (
        <div className="space-y-2" data-testid="invoice-ai-answer">
          <p className={result.answer.currentFits === 'no' ? 'font-semibold text-bad' : ''}>
            <b>{t(`ai.fits.${result.answer.currentFits}`)}</b>
            {result.answer.currentNote && `. ${result.answer.currentNote}`}
          </p>
          {options.length === 0 && <p data-testid="invoice-ai-none">{t('ai.noOption')}</p>}
          {noneCheaper && <p data-testid="invoice-ai-none">{t('ai.noneCheaper')}</p>}
          {options.length > 0 && !fields.ref && <p className="text-warn">{t('ai.needRef')}</p>}
          <ul className="space-y-2">
            {options.map((o) => (
              <li key={o.code} className="space-y-1 rounded-lg bg-surface-raised p-2" data-testid="invoice-ai-option">
                <p className="break-words">
                  <b className="font-mono">{o.code}</b> · {o.name}
                </p>
                <p className="break-words text-ink-700">
                  {o.certainty === 'check' && <b className="text-warn">⚠ {t('ai.check')}: </b>}
                  {o.why}
                </p>
                <p>
                  {o.sum !== null && (
                    <>
                      🛃 <b>≈ ${usd(o.sum)}</b>{' '}
                      {now !== null && (
                        <b className={o.sum < now ? 'text-good' : 'text-ink-500'}>
                          (
                          {usd(o.sum) === usd(now)
                            ? t('ai.same')
                            : t(o.sum < now ? 'ai.cheaper' : 'ai.dearer', { n: usd(Math.abs(o.sum - now)) })}
                          )
                        </b>
                      )}{' '}
                    </>
                  )}
                  <span className="text-xs text-ink-500">
                    {o.law ? t('ai.rate', { duty: dutyText(o.law), vat: o.law.vatPct }) : t('ai.noRate')}
                    {o.law && fields.ref && o.sum === null && ` · ${t('ai.unitDiffers')}`}
                  </span>
                </p>
                <p className={`text-xs ${o.inBase > 0 ? 'text-ink-500' : 'font-semibold text-warn'}`}>
                  {o.inBase > 0 ? t('ai.inBase', { n: o.inBase }) : `⚠ ${t('ai.notInBase')}`}
                </p>
                {o.law?.lgota && <p className="text-xs text-ink-500">{t('lgota')}</p>}
                {o.law?.excise && <p className="text-xs text-warn">{t('excise')}</p>}
                <DocNeeds docs={o.papers} testId="invoice-ai-docs" />
                <button type="button" className="btn-secondary btn-sm" data-testid="invoice-ai-pick" onClick={() => onPick(o.code)}>
                  {t('ai.pick')}
                </button>
              </li>
            ))}
          </ul>
          {options.length > 0 && fields.ref && <p className="text-xs text-ink-500">{t('ai.picked')}</p>}
          {result.answer.question && (
            <label className="block font-semibold">
              ❓ {result.answer.question}
              <input
                className="input text-base font-normal"
                aria-label={t('ai.answer')}
                placeholder={t('ai.answer')}
                maxLength={300}
                value={reply}
                data-testid="invoice-ai-reply"
                onChange={(e) => setReply(e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      {error && (
        <p className="font-semibold text-bad" role="alert" data-testid="invoice-ai-error">
          ⚠ {t(`ai.errors.${error}` as 'ai.errors.failed')}
        </p>
      )}
      <button
        type="button"
        className="btn-primary btn-sm"
        disabled={busy || (Boolean(result?.answer.question) && !reply.trim())}
        data-testid="invoice-ai-ask"
        onClick={() => void ask()}
      >
        {busy ? t('ai.waiting') : `🤖 ${t(result ? 'ai.again' : 'ai.ask')}`}
      </button>
    </div>
  );
}
