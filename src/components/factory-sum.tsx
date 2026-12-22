import { useTranslations } from 'next-intl';
import type { FactorySum } from '@/modules/wms/planning/factory-view';

const trim = (n: number, places: number) => String(Number(n.toFixed(places)));

/**
 * What a factory said of a load: «9 📦 · 120 kg · 1.2 m³» — and what it did
 * NOT say, in words. A weight nobody has given is never printed as 0 and never
 * silently left out (docs/ZAVOD-PLANDA.md, the owner's accepted suggestion).
 * No hook but the words', so server and client screens both draw it.
 */
export function FactorySumLine({ sum }: { sum: FactorySum }) {
  const known = [
    sum.boxesWithoutKg < sum.boxes ? `${trim(sum.kg, 2)} kg` : null,
    sum.boxesWithoutM3 < sum.boxes ? `${trim(sum.m3, 3)} m³` : null,
  ].filter(Boolean);
  return (
    <span className="block text-xs text-ink-500">
      {[`${sum.boxes} 📦`, ...known].join(' · ')}
      <FactoryUnknown sum={sum} lead=" · " />
    </span>
  );
}

/** The unknown half alone; nothing when everything was said. */
export function FactoryUnknown({ sum, lead = '' }: { sum: FactorySum; lead?: string }) {
  const t = useTranslations('planFactory');
  const noKg = sum.boxes > 0 && sum.boxesWithoutKg === sum.boxes;
  const noM3 = sum.boxes > 0 && sum.boxesWithoutM3 === sum.boxes;
  const parts =
    noKg && noM3
      ? [t('bothUnknown')]
      : [
          noKg ? t('kgUnknown') : sum.boxesWithoutKg > 0 ? t('kgPartly', { n: sum.boxesWithoutKg }) : null,
          noM3 ? t('m3Unknown') : sum.boxesWithoutM3 > 0 ? t('m3Partly', { n: sum.boxesWithoutM3 }) : null,
        ].filter((x): x is string => x !== null);
  if (parts.length === 0) return null;
  return (
    <>
      {lead}
      <span className="font-semibold text-warn" data-testid="factory-unknown">
        {parts.join(' · ')}
      </span>
    </>
  );
}
