'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { LightboxImg } from '@/components/lightbox-img';
import type { ClaimRow } from '@/modules/wms/finance/payment-claims';
import { decideClaimAction, type ClaimFormState } from '../actions';

/**
 * «To'lov cheklari (AI)»: customers who wrote «to'ladim» to the AI's number. The state lives HERE and not on a row —
 * a settled row leaves the list with its own answer.
 */
export function ClaimsPanel({
  rows,
  total,
  mayDecide,
}: {
  rows: (Omit<ClaimRow, 'createdAt'> & { at: string })[];
  total: number;
  mayDecide: boolean;
}) {
  const t = useTranslations('finance.claims');
  const [state, action, pending] = useActionState<ClaimFormState, FormData>(decideClaimAction, {});
  if (rows.length === 0 && !state.ok && !state.error) return null;

  return (
    <section id="cheklar" className="card scroll-mt-20 space-y-3" data-testid="payment-claims">
      <div>
        <h2 className="font-semibold">
          💳 {t('title')} {total > 0 && <span className="num text-ink-500">· {total}</span>}
        </h2>
        <p className="text-xs text-ink-500">{t('hint')}</p>
      </div>
      {state.ok && (
        <p className="text-sm font-semibold text-good" role="status" data-testid="claim-done">
          {t(state.ok === 'matched' ? 'doneMatched' : 'doneRejected')}{' '}
          <span className={state.told ? '' : 'text-warn'}>{t(state.told ? 'told' : 'notTold')}</span>
        </p>
      )}
      {state.error && (
        <p className="text-sm font-semibold text-bad" role="alert" data-testid="claim-error">
          {t(`error.${state.error}`)}
        </p>
      )}
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="space-y-2 py-3 first:pt-0 last:pb-0" data-testid="payment-claim">
            <div className="flex gap-3">
              {r.attachmentId && r.contentType?.startsWith('image/') && (
                <LightboxImg attachmentId={r.attachmentId} className="h-16 w-16 rounded object-cover" testId="claim-image" />
              )}
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <Link href={`/finance/${r.clientId}`} className="min-w-0 break-words hover:underline">
                    <span className="num font-bold text-good">{r.clientCode}</span> {r.clientName}
                  </Link>
                  <span className="num text-xs text-ink-500">{r.at}</span>
                </p>
                <p className="break-words">
                  <span className="text-xs text-ink-500">{t('said')}:</span> {r.saidText}
                </p>
                {r.saidAmount && (
                  <p>
                    <span className="text-xs text-ink-500">{t('amount')}:</span>{' '}
                    <span className="num font-semibold">{r.saidAmount}</span>
                  </p>
                )}
                {r.attachmentId && !r.contentType?.startsWith('image/') && (
                  <a href={`/api/attachments/${r.attachmentId}`} download className="text-brand-600 underline">
                    📎 {t('file')}
                  </a>
                )}
              </div>
            </div>
            {r.readText && (
              <details className="text-xs">
                <summary className="cursor-pointer text-warn">⚠️ {t('reading')}</summary>
                <p className="mt-1 whitespace-pre-wrap break-words text-ink-700">{r.readText}</p>
              </details>
            )}
            {mayDecide && (
              <div className="space-y-2">
                {r.payments.length > 0 ? (
                  <form action={action} className="flex flex-wrap gap-2">
                    <input type="hidden" name="claimId" value={r.id} />
                    <input type="hidden" name="verdict" value="found" />
                    <select
                      name="transactionId"
                      required
                      defaultValue=""
                      className="input min-w-0 flex-1 basis-48"
                      aria-label={t('payment')}
                      data-testid="claim-payment"
                    >
                      <option value="">{t('pick')}</option>
                      {r.payments.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.txDate} · {Number(p.amount).toLocaleString('en-US')} {p.currency}
                        </option>
                      ))}
                    </select>
                    <button type="submit" disabled={pending} className="btn-primary" data-testid="claim-found">
                      {t('found')}
                    </button>
                  </form>
                ) : (
                  <p className="text-sm text-ink-500" data-testid="claim-no-payment">
                    {t('none')}{' '}
                    <Link href={`/finance/${r.clientId}`} className="text-brand-600 underline">
                      {t('enter')}
                    </Link>
                  </p>
                )}
                <details>
                  <summary className="cursor-pointer text-sm text-ink-700" data-testid="claim-not-found">
                    {t('notFound')}
                  </summary>
                  <form action={action} className="mt-2 flex flex-wrap gap-2">
                    <input type="hidden" name="claimId" value={r.id} />
                    <input type="hidden" name="verdict" value="missing" />
                    <input
                      name="reason"
                      required
                      maxLength={300}
                      placeholder={t('reason')}
                      aria-label={t('reason')}
                      className="input min-w-0 flex-1 basis-48"
                      data-testid="claim-reason"
                    />
                    <button type="submit" disabled={pending} className="btn-secondary" data-testid="claim-reject">
                      {t('sendReason')}
                    </button>
                  </form>
                </details>
              </div>
            )}
          </li>
        ))}
      </ul>
      {total > rows.length && <p className="text-xs text-ink-500">{t('more', { shown: rows.length, total })}</p>}
    </section>
  );
}
