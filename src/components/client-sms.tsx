import { getFormatter, getTranslations } from 'next-intl/server';
import { smsOfClient } from '@/modules/wms/client-sms/service';
import { smsErrorOf, smsPhoneOf } from '@/modules/wms/client-sms/text';
import { ClientSmsButton } from './client-sms-button';

export const SMS_STATUS_CHIP: Record<string, string> = {
  pending: 'chip chip-neutral',
  sending: 'chip chip-neutral',
  sent: 'chip chip-good',
  delivered: 'chip chip-good',
  failed: 'chip chip-bad',
  unknown: 'chip chip-warn',
};

/** The card's «📱 SMS» (0178, his 4): what this client was sent, and the button an old client's SMS goes by. */
export async function ClientSms({ clientId, phones }: { clientId: string; phones: unknown }) {
  const [t, format, rows] = await Promise.all([getTranslations('clientSms'), getFormatter(), smsOfClient(clientId)]);
  const phone = smsPhoneOf(phones);
  return (
    <section className="card space-y-2" data-testid="client-sms">
      <h2 className="text-lg font-bold">📱 {t('cardTitle')}</h2>
      <p className="text-xs text-ink-500">{t('cardHint')}</p>
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="client-sms-row">
          <span className={SMS_STATUS_CHIP[row.status]}>{t(`status.${row.status}`)}</span>
          <span className="text-ink-500">
            {format.dateTime(row.sentAt ?? (row.status === 'pending' ? row.notBefore : row.createdAt), { dateStyle: 'short', timeStyle: 'short' })}
          </span>
          {row.error && <span className="basis-full text-xs text-bad">{t(`answer.${smsErrorOf(row.error)}`)}</span>}
        </div>
      ))}
      {phone ? (
        <ClientSmsButton clientId={clientId} phone={phone} />
      ) : (
        <p className="text-sm text-warn">{t('answer.no_phone')}</p>
      )}
    </section>
  );
}
