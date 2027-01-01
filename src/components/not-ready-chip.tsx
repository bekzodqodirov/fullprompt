'use client';

import { useTranslations } from 'next-intl';
import type { OwesStep } from '@/modules/wms/planning/readiness';

/** «❌ tax refund javobi · TNVED kodi» — what a prixod still owes, in the words its own card uses. Nothing when it is ready. */
export function NotReadyChip({ owes }: { owes?: readonly OwesStep[] }) {
  const t = useTranslations('savollar');
  if (!owes || owes.length === 0) return null;
  const words: Record<OwesStep['step'], (n: number) => string> = {
    goods: () => t('short.goods'),
    customs: () => t('short.customs'),
    tax: () => t('short.tax'),
    special: () => t('short.special'),
    fix: () => t('short.fix'),
    tarkib: () => t('short.tarkib'),
    code: () => t('short.code'),
    papers: (n) => t('short.papers', { n }),
    invoice: () => t('short.invoice'),
    refund: () => t('short.refund'),
    objection: () => t('short.objection'),
  };
  return (
    <span className="block whitespace-normal font-sans text-2xs font-semibold text-warn" data-testid="not-ready">
      ❌ {owes.map(({ step, n }) => words[step](n)).join(' · ')}
    </span>
  );
}
