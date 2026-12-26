'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { DepartAnswers, DepartQuestions } from '@/modules/wms/batches/depart-questions-shape';

/**
 * What is asked before a truck leaves China for abroad (docs/MIJOZ-INVOYSI.md §3): first every client's invoice, then
 * the tax-refund papers. Each is answered yes or no, nothing is chosen in advance, and «no» stops nothing: the answers
 * go into the truck's «Lenta».
 */
export function DepartQuestionsPanel({
  questions,
  again,
  pending,
  onAnswer,
  onClose,
}: {
  questions: DepartQuestions;
  /** The cargo changed since it was asked. */
  again: boolean;
  pending: boolean;
  onAnswer: (answers: DepartAnswers) => void;
  onClose: () => void;
}) {
  const t = useTranslations('departAsk');
  const tc = useTranslations('common');
  const { invoices, taxRefund } = questions;
  const [step, setStep] = useState<'invoices' | 'refund'>(invoices.length > 0 ? 'invoices' : 'refund');
  const [given, setGiven] = useState<Record<string, boolean>>({});
  const [refund, setRefund] = useState<boolean | null>(null);
  const done = step === 'invoices' ? invoices.every((i) => given[i.id] !== undefined) : refund !== null;
  const last = step === 'refund' || !taxRefund;

  const choice = (value: boolean | null | undefined, pick: (yes: boolean) => void, testId: string) => (
    <div className="flex gap-2">
      {[true, false].map((yes) => (
        <button
          key={String(yes)}
          type="button"
          aria-pressed={value === yes}
          disabled={pending}
          data-testid={`${testId}-${yes ? 'yes' : 'no'}`}
          className={`${value === yes ? 'btn-primary' : 'btn-secondary'} btn-sm flex-1`}
          onClick={() => pick(yes)}
        >
          {yes ? t('yes') : t('no')}
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-3 text-sm" data-testid="depart-questions" data-step={step}>
      {again && <p className="font-semibold text-warn">⚠️ {t('changed')}</p>}
      {step === 'invoices' ? (
        <>
          <p className="font-semibold">
            📄 {t('invoicesTitle', { n: invoices.length, prixods: invoices.reduce((n, i) => n + i.prixods, 0) })}
          </p>
          <ul className="space-y-3">
            {invoices.map((invoice) => (
              <li key={invoice.id} className="space-y-1 border-t border-line pt-2" data-testid="depart-invoice">
                <p className="[overflow-wrap:anywhere]">
                  <span className="font-mono font-bold">{invoice.code}</span>
                  {invoice.number && invoice.number !== invoice.code ? ` · ${invoice.number}` : ''}
                  {' · '}
                  {t('covers', { prixods: invoice.prixods, n: invoice.boxes })}
                </p>
                {!invoice.hasFile && <p className="font-semibold text-warn">⚠️ {t('noFile')}</p>}
                {invoice.away.length > 0 && (
                  <div className="text-warn [overflow-wrap:anywhere]" data-testid="depart-invoice-away">
                    <p className="font-semibold">⚠️ {t('away')}</p>
                    {invoice.away.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </div>
                )}
                {choice(given[invoice.id], (yes) => setGiven((all) => ({ ...all, [invoice.id]: yes })), 'depart-invoice')}
              </li>
            ))}
          </ul>
        </>
      ) : (
        taxRefund && (
          <>
            <p className="font-semibold">🧾 {t('refundTitle', { n: taxRefund.count })}</p>
            <p className="[overflow-wrap:anywhere]">{taxRefund.codes.join(', ')}</p>
            {choice(refund, setRefund, 'depart-refund')}
          </>
        )
      )}
      {last && <p className="text-ink-700">{t('confirm')}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn-primary flex-1 disabled:opacity-50"
          disabled={pending || !done}
          data-testid="depart-questions-next"
          onClick={() =>
            last ? onAnswer({ key: questions.key, invoices: given, taxRefund: refund }) : setStep('refund')
          }
        >
          {last ? `🚀 ${t('go')}` : t('next')}
        </button>
        <button type="button" className="btn-secondary" disabled={pending} onClick={onClose}>
          {tc('cancel')}
        </button>
      </div>
    </div>
  );
}
