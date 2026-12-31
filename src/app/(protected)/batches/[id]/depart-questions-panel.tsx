'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { docIcon } from '@/components/doc-needs';
import { isBanKind } from '@/modules/wms/docrules/rule';
import { DOCS_NOTE_MIN, type DepartAnswers, type DepartQuestions } from '@/modules/wms/batches/depart-questions-shape';

/**
 * What is asked before a truck leaves China for abroad (docs/MIJOZ-INVOYSI.md §3): first every client's invoice, then
 * the tax-refund papers. Each is answered yes or no, nothing is chosen in advance, and «no» stops nothing: the answers
 * go into the truck's «Lenta».
 */
export function DepartQuestionsPanel({
  batchId,
  questions,
  again,
  pending,
  onAnswer,
  onClose,
}: {
  batchId: string;
  questions: DepartQuestions;
  /** The cargo changed since it was asked. */
  again: boolean;
  pending: boolean;
  onAnswer: (answers: DepartAnswers) => void;
  onClose: () => void;
}) {
  const t = useTranslations('departAsk');
  const tc = useTranslations('common');
  const td = useTranslations('docRules');
  const { invoices, taxRefund, docs } = questions;
  // What can stop the cargo at a border is asked first.
  const steps = [docs && 'docs', invoices.length > 0 && 'invoices', taxRefund && 'refund'].filter(
    (s): s is 'docs' | 'invoices' | 'refund' => Boolean(s),
  );
  const [at, setAt] = useState(0);
  const step = steps[at]!;
  const [papers, setPapers] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const blocked = docs?.ban === true && docs.mayPass !== true;
  const needNote = papers === false || (papers === true && docs?.ban === true);
  const [given, setGiven] = useState<Record<string, boolean>>({});
  const [refund, setRefund] = useState<boolean | null>(null);
  const done =
    step === 'docs'
      ? !blocked && papers !== null && (!needNote || note.trim().length >= DOCS_NOTE_MIN)
      : step === 'invoices'
        ? invoices.every((i) => given[i.id] !== undefined)
        : refund !== null;
  const last = at === steps.length - 1;

  const choice = (value: boolean | null | undefined, pick: (yes: boolean) => void, testId: string, yesWord = t('yes')) => (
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
          {yes ? yesWord : t('no')}
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-3 text-sm" data-testid="depart-questions" data-step={step}>
      {again && <p className="font-semibold text-warn">⚠️ {t('changed')}</p>}
      {step === 'docs' && docs ? (
        <>
          <p className="font-semibold">🧾 {td('departTitle')}</p>
          <ul className="space-y-1 [overflow-wrap:anywhere]">
            {docs.items.map((item) => (
              <li key={item.kind} data-testid="depart-doc" data-kind={item.kind} className={isBanKind(item.kind) ? 'font-semibold text-bad' : ''}>
                {docIcon(item.kind, item.level)} {td(`kinds.${item.kind}`)}
                {item.level === 'maybe' ? ` (${td(isBanKind(item.kind) ? 'maybeBan' : 'maybe')})` : ''}{' '}
                <span className="font-mono text-xs text-ink-500">
                  {item.codes.slice(0, 6).join(', ')}
                  {item.codes.length > 6 ? ` +${item.codes.length - 6}` : ''}
                </span>
              </li>
            ))}
          </ul>
          {docs.codeless && docs.codeless.length > 0 && (
            <p className="font-semibold text-warn [overflow-wrap:anywhere]" data-testid="depart-docs-codeless">
              ⚠️ {td('codeless', { n: docs.codeless.length })}: {docs.codeless.slice(0, 10).join(', ')}
              {docs.codeless.length > 10 ? ` +${docs.codeless.length - 10}` : ''}
            </p>
          )}
          <p>
            <Link className="underline" href={`/batches/${batchId}/tnved#kerakli`}>
              {td('goAnswer')}
            </Link>
          </p>
          {blocked ? (
            <p className="font-semibold text-bad" data-testid="depart-docs-blocked">
              ⛔ {td('departBlocked')}
            </p>
          ) : (
            choice(papers, setPapers, 'depart-docs', td('departYes'))
          )}
          {!blocked && needNote && (
            <input
              className="input text-base"
              aria-label={td(docs.ban ? 'departPassReason' : 'departReason')}
              placeholder={td(docs.ban ? 'departPassReason' : 'departReason')}
              value={note}
              maxLength={300}
              data-testid="depart-docs-note"
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </>
      ) : step === 'invoices' ? (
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
            last ? onAnswer({ key: questions.key, invoices: given, taxRefund: refund, docs: papers, docsNote: note }) : setAt(at + 1)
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
