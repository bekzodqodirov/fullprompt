import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/page';
import { SMS_STATUS_CHIP } from '@/components/client-sms';
import { getActor } from '@/modules/platform/rbac/authorize';
import { smsBalance, smsConfigured } from '@/modules/platform/sms/provider';
import { mijozBotLink } from '@/modules/platform/telegram/bot';
import { clientSmsReady, recentSms, smsConfig } from '@/modules/wms/client-sms/service';
import { firstSmsText, smsErrorOf } from '@/modules/wms/client-sms/text';
import { SmsForm, SmsTest } from './sms-panel';

/** «Mijozlarga SMS» (0178): the approved text, the switch, a test on one's own phone, and what went out. */
export const dynamic = 'force-dynamic';

export default async function ClientSmsPage() {
  const actor = await getActor();
  if (!actor?.permissions.has('admin.settings.manage')) redirect('/');
  const t = await getTranslations('clientSms');
  const header = <PageHeader icon="phone" title={t('title')} />;
  if (!(await clientSmsReady())) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {header}
        <p className="card text-sm text-bad">{t('answer.server_behind')}</p>
      </div>
    );
  }
  const [config, rows, balance, link, format] = await Promise.all([
    smsConfig(),
    recentSms(),
    smsBalance(),
    mijozBotLink().catch(() => null),
    getFormatter(),
  ]);
  const key = smsConfigured();
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {header}
      <p className="text-sm text-ink-600">{t('intro')}</p>
      <section className="card space-y-1 text-sm" data-testid="sms-state">
        <p className={key ? 'text-good' : 'text-bad'}>{key ? `✅ ${t('keyOk')}` : `⚠ ${t('keyMissing')}`}</p>
        {balance !== null && <p>{t('balance', { sum: balance })}</p>}
        <p className={config.on ? 'font-semibold text-good' : 'text-ink-600'}>{config.on ? `✅ ${t('isOn')}` : t('isOff')}</p>
      </section>

      <SmsForm config={config} first={firstSmsText(link)} />
      <SmsTest />

      <section className="card space-y-2" data-testid="sms-list">
        <h2 className="text-lg font-bold">{t('listTitle')}</h2>
        {rows.length === 0 && <p className="text-sm text-ink-500">{t('none')}</p>}
        <ul className="divide-y divide-line text-sm">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2">
              {row.clientId ? (
                <Link className="font-mono font-bold underline" href={`/admin/clients/${row.clientId}`}>
                  {row.code}
                </Link>
              ) : (
                <span className="font-semibold">{t('testRow')}</span>
              )}
              <span className="num">+{row.phone}</span>
              <span className="text-ink-500">{format.dateTime(row.sentAt ?? row.createdAt, { dateStyle: 'short', timeStyle: 'short' })}</span>
              <span className={SMS_STATUS_CHIP[row.status]}>{t(`status.${row.status}`)}</span>
              {row.error && <span className="basis-full text-xs text-bad">{t(`answer.${smsErrorOf(row.error)}`)}</span>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
