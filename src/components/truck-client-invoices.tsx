import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { awayLines, prixodName } from '@/modules/wms/batches/depart-questions';
import type { TruckClientInvoice } from '@/modules/wms/receipts/client-invoice';

/**
 * The clients' own invoices riding a truck (0155, the owner's item 8 of
 * 2026-12-22: «shu invoice qaysi mashinaga yuklansa, o'sha mashinaning
 * fayllarida chiqib tursin»): one line per INVOICE (one may cover several
 * prixods, 0172), its files, the prixods it covers and what of them is not on
 * this truck, and «hali yuklanmagan» where the client has not given one. Draws nothing on a
 * truck without them. The files stay on the prixod — nothing is copied.
 */
export async function TruckClientInvoices({ invoices }: { invoices: TruckClientInvoice[] }) {
  if (invoices.length === 0) return null;
  const t = await getTranslations('clientInvoice');
  const aboard = invoices.reduce((n, row) => n + row.prixods.filter((p) => p.boxes > 0).length, 0);
  return (
    <div className="space-y-1.5" data-testid="truck-client-invoices">
      <p className="section-title">
        📄 {t('truckTitle')}: {t('truckCount', { n: invoices.length, prixods: aboard })}
      </p>
      <p className="text-xs text-ink-500">{t('truckHint')}</p>
      <ul className="space-y-1 text-sm">
        {invoices.map((row) => (
          <li key={row.receiptId} className="[overflow-wrap:anywhere]" data-testid="truck-client-invoice">
            <Link href={`/receipts/${row.receiptId}`} className="font-mono font-bold text-brand-700">
              {row.code}
              {row.receiptNumber && row.receiptNumber !== row.code ? ` · ${row.receiptNumber}` : ''}
            </Link>{' '}
            {row.files.length === 0 ? (
              <span className="font-semibold text-warn">⚠️ {t('missing')}</span>
            ) : (
              row.files.map((file, i) => (
                <span key={file.attachmentId}>
                  {i > 0 && ', '}
                  <a
                    href={`/api/attachments/${file.attachmentId}`}
                    download
                    className="text-brand-700 underline"
                  >
                    {file.fileName}
                  </a>
                </span>
              ))
            )}
            {row.prixods.length > 1 && (
              <span className="block text-xs text-ink-700" data-testid="truck-client-invoice-prixods">
                {row.prixods.map((p) => `${prixodName(p)}: ${p.boxes} 📦`).join(', ')}
              </span>
            )}
            {awayLines(row).length > 0 && (
              <span className="block text-xs text-warn">{t('truckAway', { list: awayLines(row).join('; ') })}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
