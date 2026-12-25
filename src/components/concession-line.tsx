import { getTranslations } from 'next-intl/server';
import type { ConcessionLine } from '@/modules/wms/agent/concession-lines';

/**
 * «🤖 AI chegirma: −45 $ · 24.12.2026»: why a deal's price is lower than the one first told. A seller reads the new
 * price alone: the sum the machine took off is a share of the markup, and twice it names the floor under it.
 */
export async function ConcessionLines({ lines, sum }: { lines: readonly ConcessionLine[] | undefined; sum: boolean }) {
  if (!lines || lines.length === 0) return null;
  const t = await getTranslations('deals');
  return (
    <>
      {lines.map((line, i) => (
        <p key={i} className="text-sm text-ink-700" data-testid="ai-discount">
          {sum
            ? t('aiDiscount', { usd: line.usd, day: line.day.split('-').reverse().join('.') })
            : t('aiDiscountPrice', { usd: line.now, day: line.day.split('-').reverse().join('.') })}
        </p>
      ))}
    </>
  );
}
