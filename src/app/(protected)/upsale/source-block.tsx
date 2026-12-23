import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { UpsaleSource } from '@/modules/wms/calc/upsale-service';

/**
 * What ONE share came from: the deal, and the prixods whose cargo it is
 * scaled by, folded under it. No price here — the row above already says
 * what this reader may see of it (law 4). A link is drawn only where its page
 * would open.
 */
export async function SourceBlock({
  source,
  dealId,
  mayOpenDeal,
  openReceipts,
}: {
  source: UpsaleSource | null;
  dealId: string;
  mayOpenDeal: boolean;
  openReceipts: ReadonlySet<string>;
}) {
  if (!source) return null;
  const t = await getTranslations('upsale');
  return (
    <div className="mt-1 text-2xs text-ink-600" data-testid="upsale-source">
      <p className="[overflow-wrap:anywhere]">
        {t('fromDeal')}{' '}
        {mayOpenDeal ? (
          <Link href={`/bitimlar/${dealId}`} className="font-mono font-semibold text-brand-700" data-testid="upsale-deal">
            {source.code}
          </Link>
        ) : (
          <span className="font-mono font-semibold">{source.code}</span>
        )}
        {source.title ? ` · ${source.title}` : ''}
      </p>
      {source.receipts.length > 0 ? (
        <details data-testid="upsale-source-cargo">
          <summary className="cursor-pointer py-1 font-semibold text-brand-700">
            {t('fromCargo', { n: source.receipts.length })}
          </summary>
          <ul className="space-y-1">
            {source.receipts.map((r) => (
              <li key={r.id} className="[overflow-wrap:anywhere]">
                {openReceipts.has(r.id) ? (
                  <Link href={`/receipts/${r.id}`} className="font-mono font-semibold text-brand-700">
                    {r.number ?? '—'}
                  </Link>
                ) : (
                  <span className="font-mono font-semibold">{r.number ?? '—'}</span>
                )}{' '}
                · {r.m3.toFixed(2)} m³ · {Math.round(r.kg)} kg{r.goods ? ` · ${r.goods}` : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
