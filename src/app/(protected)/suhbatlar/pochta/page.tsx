import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/page';
import { mailAccount } from '@/modules/platform/mail/transport';
import { getActor } from '@/modules/platform/rbac/authorize';
import { MAIL_PAGE, mailConfig, mailReady, mayReadMail } from '@/modules/wms/agent-mail/config';
import { MAIL_TABS, mailBoxState, mailRows, mailTabOf } from '@/modules/wms/agent-mail/page';
import { mayRunAgent, readAgentConfig } from '@/modules/wms/agent/config';
import { MailSettings } from './mail-ui';
import { MAIL_STATE_CHIP } from './state-chip';

/** «Pochta» (0179): the letters the AI answers, and the switch that lets it. */
export const dynamic = 'force-dynamic';

export default async function MailPage({ searchParams }: { searchParams: Promise<{ tur?: string }> }) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!(await mayReadMail(actor))) redirect('/');
  const t = await getTranslations('agentMail');
  const header = <PageHeader icon="chat" title={t('title')} />;
  if (!(await mailReady())) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {header}
        <p className="card text-sm text-bad">{t('serverBehind')}</p>
      </div>
    );
  }
  const tab = mailTabOf((await searchParams).tur);
  const [config, box, rows, agent, format] = await Promise.all([mailConfig(), mailBoxState(), mailRows(tab), readAgentConfig(), getFormatter()]);
  const account = mailAccount();
  const fault = box?.error === 'login' || box?.error === 'connect' ? box.error : box?.error ? 'broken' : null;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {header}
      <p className="text-sm text-ink-600">{t('intro')}</p>
      <section className="card space-y-1 text-sm" data-testid="mail-state">
        <p className={`break-words ${account ? 'font-semibold' : 'text-bad'}`}>{account ? t('address', { address: account.user }) : `⚠ ${t('noAddress')}`}</p>
        {account && config.on && fault && <p className="text-bad">⚠ {t(`fault.${fault}`)}</p>}
        {account && <p className="text-ink-500">{box?.okAt ? t('checked', { at: format.dateTime(box.okAt, { dateStyle: 'short', timeStyle: 'short' }) }) : t('notChecked')}</p>}
      </section>
      {mayRunAgent(actor, agent) && <MailSettings config={config} />}
      <nav className="flex flex-wrap gap-2" data-testid="mail-tabs">
        {MAIL_TABS.map((x) => (
          <Link key={x} href={x === 'kutyapti' ? MAIL_PAGE : `${MAIL_PAGE}?tur=${x}`} className={x === tab ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} aria-current={x === tab ? 'true' : undefined}>
            {t(`tab.${x}`)}
          </Link>
        ))}
      </nav>
      <section className="card" data-testid="mail-list">
        {rows.length === 0 && <p className="text-sm text-ink-500">{t('empty')}</p>}
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`${MAIL_PAGE}/${r.id}`} className="block space-y-0.5 py-2.5" data-testid="mail-row">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 break-words font-semibold">{r.name ?? r.from}</span>
                  <span className={r.skipped ? 'chip chip-neutral' : MAIL_STATE_CHIP[r.state]}>{r.skipped ? t(`skippedWhy.${r.skipped}`) : t(`state.${r.state}`)}</span>
                  <span className="ml-auto text-xs text-ink-500">{format.dateTime(r.lastInAt, { dateStyle: 'short', timeStyle: 'short' })}</span>
                </span>
                <span className="block break-words text-sm text-ink-600">{r.subject || t('noSubject')}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
