'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { TaxRefundChip } from '@/components/tax-refund-chip';
import { truckName } from '@/modules/platform/text/truck-name';
import { setTaxRefundAction, type TaxRefundActionError } from './tax-refund-actions';

/**
 * «🧾 Tax refund» on the prixod card (0153, his 1b 2b;
 * docs/TAX-REFUND-BITIMSIZ.md §J3) — one cell of the «ties», LAST in the right
 * stack. Drawn only for somebody the door lets act (the logist, the VED, the
 * prixod's own seller); everybody else reads a header chip when it is ticked.
 *
 * The cell's anatomy is the row's one shape (docs/PRIXOD-KARTA.md §7.1):
 * label → what it is now → the button that changes it.
 *
 * Two sentences the server works out and this cell only prints:
 *  - `papers`: the trucks this prixod's cartons ride whose papers ALREADY went
 *    to the agent — said before AND after the press, because the mark is live
 *    (never frozen, §J3) and a ticked or unticked prixod changes the invoice
 *    and packing lists that have to be downloaded and sent again;
 *  - `leaving`: the China-origin trucks forming or loading with its cartons —
 *    an untick asks a confirmation naming them.
 */
export function TaxRefundBlock({
  receiptId,
  on,
  papers,
  leaving,
  answered = false,
}: {
  receiptId: string;
  on: boolean;
  /** «KA-045», its plate, and the day «📤 Agentga yuborildi» was ticked, as dd.mm. */
  papers: { code: string; plate: string | null; day: string }[];
  /** The trucks AS PRINTED (`truckName`), forming/loading out of a Chinese warehouse with this prixod aboard. */
  leaving: string[];
  /** The yes/no is pressed in «Mijozdan so'raladi» above (0180): this cell keeps the papers' warning and no button. */
  answered?: boolean;
}) {
  const t = useTranslations('taxRefund');
  const router = useRouter();
  const [pending, start] = useTransition();
  const [refusal, setRefusal] = useState<TaxRefundActionError | null>(null);
  // Every refusal the action can give, in words — a literal map, so each key
  // is a literal call the i18n fence can find (#163).
  const words: Record<TaxRefundActionError, string> = {
    not_allowed: t('errors.not_allowed'),
    not_found: t('errors.not_found'),
    server_behind: t('errors.server_behind'),
    validation: t('errors.validation'),
    forbidden: t('errors.forbidden'),
    busy: t('errors.busy'),
  };

  const press = () => {
    const next = !on;
    if (
      !next &&
      leaving.length > 0 &&
      !window.confirm(t('untickConfirm', { trucks: leaving.join(', ') }))
    )
      return;
    setRefusal(null);
    start(async () => {
      const result = await setTaxRefundAction(receiptId, next);
      if (result.ok) router.refresh();
      else setRefusal(result.error);
    });
  };

  return (
    <section
      className="space-y-1.5 text-sm"
      data-testid="receipt-tax-refund"
      data-on={on ? '1' : '0'}
    >
      <p className="section-title">{t('label')}</p>
      <p>
        {on ? (
          <TaxRefundChip label={t('chip')} testId="receipt-tax-refund-chip" />
        ) : (
          <span className="text-ink-500">{t('no')}</span>
        )}
      </p>
      {papers.length > 0 && (
        <div
          className="space-y-0.5 text-2xs font-semibold text-warn"
          data-testid="receipt-tax-refund-papers"
        >
          {papers.map((truck) => (
            <p key={truck.code} className="[overflow-wrap:anywhere]">
              ⚠️ {t('papersSent', { code: truckName(truck.code, truck.plate), day: truck.day })}
            </p>
          ))}
        </div>
      )}
      {!answered && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={pending}
            data-testid="receipt-tax-refund-toggle"
            onClick={press}
          >
            {on ? t('untick') : `🧾 ${t('tick')}`}
          </button>
        </div>
      )}
      {refusal && (
        <p
          role="alert"
          className="text-sm font-semibold text-bad"
          data-testid="receipt-tax-refund-error"
        >
          {words[refusal]}
        </p>
      )}
    </section>
  );
}
