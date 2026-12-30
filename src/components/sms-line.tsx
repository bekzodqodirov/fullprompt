'use client';

import { useTranslations } from 'next-intl';
import type { SmsOutcome } from '@/modules/wms/client-sms/text';

/** Under a code just opened: does the client hear of it by SMS (0178). Switched off, nothing is said. */
export function SmsLine({ outcome }: { outcome: SmsOutcome | null | undefined }) {
  const t = useTranslations('clientSms');
  if (!outcome || outcome === 'off') return null;
  const words: Record<Exclude<SmsOutcome, 'off'>, string> = {
    queued: `📱 ${t('madeQueued')}`,
    morning: `📱 ${t('madeMorning')}`,
    no_phone: `⚠ ${t('madeNoPhone')}`,
    failed: `⚠ ${t('madeFailed')}`,
  };
  const bad = outcome === 'no_phone' || outcome === 'failed';
  return (
    <p className={`text-sm ${bad ? 'text-warn' : 'text-ink-700'}`} data-testid="made-sms">
      {words[outcome]}
    </p>
  );
}
