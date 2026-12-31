'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AttachmentsPanel, type AttachmentItem } from '@/components/attachments-panel';
import { DOCUMENT_PHOTO } from '@/components/photo-grades';
import { truckName } from '@/modules/platform/text/truck-name';
import { CLIENT_INVOICE_TYPE } from '@/modules/wms/receipts/client-invoice-words';
import { linkClientInvoiceAction, setClientInvoiceAction, type ClientInvoiceActionError, type ClientInvoiceActionResult } from './client-invoice-actions';

/** An invoice as the cell names it: the prixod it stands on, and what it covers. */
export interface InvoiceFace {
  id: string;
  number: string;
  code: string;
  files: number;
  prixods: { id: string; name: string }[];
  /** «10 · 240 📦 · 3 200 kg · 18 m³» */
  totals: string;
}

/**
 * «Invoysni mijozning o'zi beradi» on the prixod card (0155, the owner's item 8
 * of 2026-12-22): the mark, and — while it stands — the client's invoice
 * itself, which every truck this cargo rides then lists among its files.
 *
 * One cell for every reader: whoever the door admits presses and uploads,
 * everybody else sees it only while it is marked (the page decides), so the
 * warehouse can open the paper that travels with the cargo it is loading.
 *
 * One invoice may cover several prixods (0172, the owner, 2026-12-26): every
 * prixod offers BOTH ways — a file of its own, or a tie to the invoice standing
 * on another prixod of the same client. The page keys the cell on the invoice,
 * so a tie made here starts it anew.
 */
export function ClientInvoiceBlock({
  receiptId,
  on,
  canMark,
  files,
  ownFileIds,
  canRemoveAll,
  papers,
  home,
  offers,
  answered = false,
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
  /** The invoice it is on; null while unmarked, and on a server without 0172. */
  home: InvoiceFace | null;
  /** The same client's invoices on other prixods. */
  offers: InvoiceFace[];
  /** The mark is pressed in «Mijozdan so'raladi» above (0180): this cell keeps the file and the ties. */
  answered?: boolean;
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
    has_file: t('errors.has_file'),
    not_same_client: t('errors.not_same_client'),
    not_home: t('errors.not_home'),
    nothing_to_unlink: t('errors.nothing_to_unlink'),
  };
  const [target, setTarget] = useState('');
  const tied = home !== null && home.id !== receiptId;
  const others = home?.prixods.filter((p) => p.id !== receiptId) ?? [];

  const send = (action: () => Promise<ClientInvoiceActionResult>) => {
    setRefusal(null);
    start(async () => {
      const result = await action();
      if (result.ok) router.refresh();
      else setRefusal(result.error);
    });
  };
  const press = () => {
    // The others are left without a file by this untick: said before it, not found out later.
    if (on && !tied && others.length > 0 && !window.confirm(t('untickHome', { n: others.length }))) return;
    send(() => setClientInvoiceAction(receiptId, !on));
  };

  return (
    <section
      id="invoys"
      className="scroll-mt-20 space-y-1.5 text-sm"
      data-testid="receipt-client-invoice"
      data-on={on ? '1' : '0'}
      data-tied={tied ? '1' : '0'}
    >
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
      {tied && (
        <p className="[overflow-wrap:anywhere]" data-testid="receipt-client-invoice-home">
          🔗 {t('tiedTo')}{' '}
          <Link href={`/receipts/${home.id}#invoys`} className="font-mono font-semibold text-brand-700 underline">
            {home.number}
          </Link>
          {files.map((file) => (
            <span key={file.id}>
              {' · '}
              <a href={`/api/attachments/${file.id}`} download className="text-brand-700 underline">
                {file.fileName}
              </a>
            </span>
          ))}
        </p>
      )}
      {home && others.length > 0 && (
        <details className="text-xs" data-testid="receipt-client-invoice-prixods">
          <summary className="cursor-pointer text-ink-700">{t('covers', { totals: home.totals })}</summary>
          <p className="mt-1 [overflow-wrap:anywhere]">
            {others.map((prixod, i) => (
              <span key={prixod.id}>
                {i > 0 && ', '}
                <Link href={`/receipts/${prixod.id}#invoys`} className="text-brand-700 underline">
                  {prixod.name}
                </Link>
              </span>
            ))}
          </p>
        </details>
      )}
      {on && !tied && (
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
      {canMark && (!answered || tied) && (
        <div className="flex flex-wrap gap-2">
          {!answered && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={pending}
              data-testid="receipt-client-invoice-toggle"
              onClick={press}
            >
              {on ? t('untick') : `📄 ${t('tick')}`}
            </button>
          )}
          {tied && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={pending}
              data-testid="receipt-client-invoice-untie"
              onClick={() => send(() => linkClientInvoiceAction(receiptId, null))}
            >
              {t('untie')}
            </button>
          )}
        </div>
      )}
      {canMark && offers.length > 0 && (tied || count === 0) && (
        <div className="space-y-1">
          <label className="label" htmlFor="client-invoice-target">
            {t('tieLabel')}
          </label>
          <div className="flex gap-2">
            <select
              id="client-invoice-target"
              className="input min-w-0 flex-1"
              value={target}
              data-testid="receipt-client-invoice-target"
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">{t('tiePick')}</option>
              {offers.map((offer) => (
                <option key={offer.id} value={offer.id}>
                  {`${offer.files > 0 ? '📄' : '⏳'} ${offer.number} · ${offer.code} · ${offer.totals}`}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={pending || !target}
              data-testid="receipt-client-invoice-tie"
              onClick={() => send(() => linkClientInvoiceAction(receiptId, target))}
            >
              🔗 {t('tie')}
            </button>
          </div>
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
