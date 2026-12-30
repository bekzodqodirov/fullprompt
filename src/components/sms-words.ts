import type { HandOutcome } from '@/modules/wms/client-sms/service';

/** What a press answered, in words — literal keys, one list for the card and the settings screen. */
export function smsWords(t: (key: `answer.${HandOutcome}`) => string): Record<HandOutcome, string> {
  return {
    sent: t('answer.sent'),
    too_soon: t('answer.too_soon'),
    forbidden: t('answer.forbidden'),
    server_behind: t('answer.server_behind'),
    not_configured: t('answer.not_configured'),
    key: t('answer.key'),
    balance: t('answer.balance'),
    rejected: t('answer.rejected'),
    later: t('answer.later'),
    inactive: t('answer.inactive'),
    no_phone: t('answer.no_phone'),
    off: t('answer.off'),
    unsure: t('answer.unsure'),
    undelivered: t('answer.undelivered'),
    unknown: t('answer.unknown'),
  };
}
