import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { BackLink } from '@/components/back-link';
import { NotReadyChip } from '@/components/not-ready-chip';
import { EmptyState, PageHeader } from '@/components/ui/page';
import { getActor } from '@/modules/platform/rbac/authorize';
import { addDays, calendarDay, tashkentDay } from '@/modules/platform/time/tashkent';
import { maySeeDay } from '@/modules/wms/receipts/work-door';
import { dayReport, syncPrixodWork } from '@/modules/wms/receipts/work-ledger';
import { workReady } from '@/modules/wms/receipts/work-ready';

/** «Kim nima qildi» (0184, docs/PRIXOD-TARTIBI.md part 5) — the evening message's own figures, any day. */
export default async function PrixodDayPage({ searchParams }: { searchParams: Promise<{ kun?: string }> }) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!maySeeDay(actor)) redirect('/savollar');
  const t = await getTranslations('savollar');
  const today = tashkentDay();
  const asked = calendarDay((await searchParams).kun ?? null);
  const day = asked && asked < today ? asked : today;
  if (day === today && (await workReady())) await syncPrixodWork({ now: new Date() });
  const report = await dayReport(day);
  const side = { ask: t('day.ask'), ved: t('day.ved'), logist: t('day.logist') };
  const nobody = { ask: t('day.nobodyAsk'), ved: t('day.nobodyVed'), logist: t('day.nobodyLogist') };
  return (
    <div className="mx-auto max-w-lg space-y-4 md:max-w-4xl">
      <BackLink href="/savollar" label={t('title')} />
      <PageHeader icon="clipboard" title={t('day.title')} />
      <p className="text-sm text-ink-500">{t('day.hint')}</p>
      <nav className="flex items-center justify-between gap-2">
        <Link href={`/savollar/kun?kun=${addDays(day, -1)}`} className="btn-secondary btn-sm" aria-label={t('day.prev')}>
          ←
        </Link>
        <b data-testid="day-date">{day.split('-').reverse().join('.')}</b>
        {day < today ? (
          <Link href={`/savollar/kun?kun=${addDays(day, 1)}`} className="btn-secondary btn-sm" aria-label={t('day.next')}>
            →
          </Link>
        ) : (
          <span className="w-10" />
        )}
      </nav>
      {report.people.length === 0 && report.unfinished.length === 0 && <EmptyState icon="clipboard" title={t('day.empty')} />}
      {(['ask', 'ved', 'logist'] as const).map((owner) => {
        const people = report.people.filter((one) => one.owner === owner);
        if (people.length === 0) return null;
        return (
          <section key={owner} className="card !p-3" data-testid={`day-${owner}`}>
            <h2 className="mb-2 font-bold">{side[owner]}</h2>
            <ul className="divide-y divide-line">
              {people.map((one) => (
                <li key={one.userId ?? owner} className="space-y-1 py-2 md:flex md:items-center md:justify-between md:gap-4" data-testid="day-person">
                  <p className="min-w-0 font-semibold [overflow-wrap:anywhere]">{one.name ?? nobody[owner]}</p>
                  <dl className="grid grid-cols-5 gap-1 text-center text-xs md:w-96">
                    {(['given', 'done', 'left', 'late', 'waiting'] as const).map((key) => (
                      <div key={key}>
                        <dt className="text-2xs text-ink-500">{t(`day.${key}`)}</dt>
                        <dd className={`text-base font-bold ${key === 'late' && one.late > 0 ? 'text-bad' : key === 'done' && one.done > 0 ? 'text-good' : ''}`}>{one[key]}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {report.unfinished.length > 0 && (
        <section className="card !p-3" data-testid="day-unfinished">
          <h2 className="mb-2 font-bold text-bad">⚠️ {t('day.unfinished')}: {report.unfinished.length}</h2>
          <ul className="divide-y divide-line text-sm">
            {report.unfinished.map((one) => (
              <li key={one.receiptId} className="py-2">
                <Link href={`/receipts/${one.receiptId}`} className="font-mono font-bold text-brand-700 [overflow-wrap:anywhere]">
                  {one.code}
                </Link>{' '}
                <span className="text-ink-500">{one.number}</span>
                <NotReadyChip owes={one.steps.map((step) => ({ step, n: 1 }))} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
