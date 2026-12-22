'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AttachmentsPanel, type AttachmentItem } from '@/components/attachments-panel';
import { DOCUMENT_PHOTO } from '@/components/photo-grades';
import { truckName } from '@/modules/platform/text/truck-name';
import { CLIENT_INVOICE_TYPE } from '@/modules/wms/receipts/client-invoice-words';
import { setClientInvoiceAction, type ClientInvoiceActionError } from './client-invoice-actions';

/**
 * «Invoysni mijozning o'zi beradi» on the prixod card (0155, the owner's item 8
 * of 2026-12-22): the mark, and — while it stands — the client's invoice
 * itself, which every truck this cargo rides then lists among its files.
 *
 * One cell for every reader: whoever the door admits presses and uploads,
 * everybody else sees it only while it is marked (the page decides), so the
 * warehouse can open the paper that travels with the cargo it is loading.
 */
export function ClientInvoiceBlock({
  receiptId,
  on,
  canMark,
  files,
  ownFileIds,
  canRemoveAll,
  papers,
}: {
  receiptId: string;
  on: boolean;
  canMark: boolean;
  files: AttachmentItem[];
  ownFileIds: string[];
  /** `receipts.edit` — the delete door's own rule for somebody else's file. */
  canRemoveAll: boolean;
  /** The trucks whose papers already went to the agent (`trucksWithPapersSent`), the day as dd.mm. */
  papers: { code: string; plate: string | null; day: string }[];
}) {
  const t = useTranslations('clientInvoice');
  const router = useRouter();
  const [pending, start] = useTransition();
  const [refusal, setRefusal] = useState<ClientInvoiceActionError | null>(null);
  const [count, setCount] = useState(files.length);
  const words: Record<ClientInvoiceActionError, string> = {
    not_allowed: t('errors.not_allowed'),
    not_found: t('errors.not_found'),
    server_behind: t('errors.server_behind'),
    validation: t('errors.validation'),
    forbidden: t('errors.forbidden'),
    busy: t('errors.busy'),
  };

  const press = () => {
    setRefusal(null);
    start(async () => {
      const result = await setClientInvoiceAction(receiptId, !on);
      if (result.ok) router.refresh();
      else setRefusal(result.error);
    });
  };

  return (
    <section className="space-y-1.5 text-sm" data-testid="receipt-client-invoice" data-on={on ? '1' : '0'}>
      <p className="section-title">{t('label')}</p>
      <p>
        {on ? (
          <span className="chip-neutral" data-testid="receipt-client-invoice-chip">
            📄 {t('chip')}
          </span>
        ) : (
          <span className="text-ink-500">{t('no')}</span>
        )}
      </p>
      {canMark && papers.length > 0 && (
        <div className="space-y-0.5 text-2xs font-semibold text-warn" data-testid="receipt-client-invoice-papers">
          {papers.map((truck) => (
            <p key={truck.code} className="[overflow-wrap:anywhere]">
              ⚠️ {t('papersSent', { code: truckName(truck.code, truck.plate), day: truck.day })}
            </p>
          ))}
        </div>
      )}
      {on && count === 0 && (
        <p className="text-xs font-semibold text-warn" data-testid="receipt-client-invoice-missing">
          ⚠️ {t('missing')}
        </p>
      )}
      {on && (
        <AttachmentsPanel
          entityType={CLIENT_INVOICE_TYPE}
          entityId={receiptId}
          initial={files}
          editable={canRemoveAll}
          attachable={canMark}
          removableIds={ownFileIds}
          photo={DOCUMENT_PHOTO}
          onAdd={() => setCount((n) => n + 1)}
          onRemove={() => setCount((n) => Math.max(0, n - 1))}
        />
      )}
      {canMark && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={pending}
            data-testid="receipt-client-invoice-toggle"
            onClick={press}
          >
            {on ? t('untick') : `📄 ${t('tick')}`}
          </button>
        </div>
      )}
      {refusal && (
        <p role="alert" className="text-sm font-semibold text-bad" data-testid="receipt-client-invoice-error">
          {words[refusal]}
        </p>
      )}
    </section>
  );
}
