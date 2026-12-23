import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/ui/page';
import { getActor } from '@/modules/platform/rbac/authorize';
import { mayRunAgent, readAgentConfig } from '@/modules/wms/agent/config';
import { MIN_N, agentKpi, type AgentKpi, type CargoFigure, type Measured } from '@/modules/wms/agent/kpi';
import { KPI_PERIODS, kpiPeriod } from '@/modules/wms/agent/kpi-period';
import { AGENT_KPI_PAGE, AGENT_PAGE } from '@/modules/wms/agent/web-door';
import { companyMoneySight } from '@/modules/wms/finance/scope';

/**
 * «AI ko'rsatkichlari» (stage 9 P1): the AI measured the way an employee is. Read-only. Every share and median says
 * how many it was made of; under twenty it is only the count, in words. The cost block is drawn for a reader of the
 * company's money and does not exist for anybody else.
 */
export default async function AgentKpiPage({ searchParams }: { searchParams: Promise<{ davr?: string }> }) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const config = await readAgentConfig();
  if (!mayRunAgent(actor, config)) redirect('/');
  const t = await getTranslations('agentAi');
  const period = kpiPeriod((await searchParams).davr);
  const kpi = await agentKpi(period, companyMoneySight(actor));

  const unread = <p className="text-sm text-warn">{t('olchov.unread')}</p>;
  const figure = (one: Measured, words: (value: number) => string) =>
    one.value === null ? (
      <span className="font-normal text-ink-500" data-testid="kpi-thin">
        {t('olchov.thin', { n: one.n, least: MIN_N })}
      </span>
    ) : (
      <>
        {words(one.value)} <span className="font-normal text-ink-500">{t('olchov.of', { n: one.n })}</span>
      </>
    );
  const cargo = (one: CargoFigure) => t('olchov.cargo', { m3: one.m3, kg: one.kg, n: one.receipts });
  const minutes = (value: number) => t('olchov.minutes', { n: value });

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader icon="chat" back={{ href: AGENT_PAGE, label: t('title') }} title={t('olchov.title')} subtitle={t('olchov.subtitle')} />
      <nav className="flex flex-wrap gap-2" aria-label={t('olchov.period')}>
        {KPI_PERIODS.map((key) => (
          <Link
            key={key}
            href={`${AGENT_KPI_PAGE}?davr=${key}`}
            aria-current={key === period.key ? 'true' : undefined}
            className={key === period.key ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
            data-testid={`kpi-davr-${key}`}
          >
            {t(`olchov.davr.${key}`)}
          </Link>
        ))}
      </nav>
      <p className="text-sm text-ink-500" data-testid="kpi-days">
        {t('olchov.days', { from: day(kpi.from), to: day(kpi.to) })}
      </p>
      {kpi.since === null || kpi.since > kpi.to ? (
        <p className="card text-sm" data-testid="kpi-silent">
          {t('olchov.silent')}
        </p>
      ) : (
        <>
          <Block title={t('olchov.talk')} testid="kpi-talk">
            {kpi.conversations && kpi.firstAnswer ? (
              <>
                <Row label={t('olchov.conversations')} hint={t('olchov.conversationsHint')}>
                  {kpi.conversations.n}
                </Row>
                <Row label={t('olchov.alone')} hint={t('olchov.aloneHint')}>
                  {figure(kpi.conversations.aloneShare, percent)}
                </Row>
                <Row label={t('olchov.firstAnswer')}>{figure(kpi.firstAnswer.medianMinutes, minutes)}</Row>
                <Row label={t('olchov.fast')}>{figure(kpi.firstAnswer.fast, percent)}</Row>
              </>
            ) : (
              unread
            )}
            {kpi.asked && (
              <>
                <Row label={t('olchov.asked')}>{t('olchov.askedOf', { n: kpi.asked.n, answered: kpi.asked.answered })}</Row>
                <Row label={t('olchov.askedWait')}>{figure(kpi.asked.answerMinutes, minutes)}</Row>
              </>
            )}
          </Block>

          {kpi.seatId ? (
            <SeatBlocks kpi={kpi} t={t} unread={unread} figure={figure} cargo={cargo} minutes={minutes} />
          ) : (
            <p className="card text-sm" data-testid="kpi-no-seat">
              {t('olchov.noSeat')}
            </p>
          )}

          <Block title={t('olchov.quality')} testid="kpi-quality">
            {kpi.quality ? (
              <>
                <Row label={t('olchov.good')}>{figure(kpi.quality.goodShare, percent)}</Row>
                <Row label={t('olchov.unmarked')}>{kpi.quality.unmarked}</Row>
                <Row label={t('olchov.returned')}>{t('olchov.outOf', { n: kpi.quality.calcsReturned, of: kpi.quality.calcs })}</Row>
                <Row label={t('olchov.bigger')} hint={t('olchov.biggerHint')}>
                  {t('olchov.outOf', { n: kpi.quality.bigger, of: kpi.quality.compared })}
                </Row>
              </>
            ) : (
              unread
            )}
          </Block>

          {'cost' in kpi && (
            <Block title={t('olchov.cost')} testid="kpi-cost">
              {kpi.cost ? (
                <>
                  <Row label={t('olchov.spent')}>${kpi.cost.usd.toFixed(2)}</Row>
                  <Row label={t('olchov.perConversation')}>{figure(kpi.cost.perConversation, (usd) => `$${usd.toFixed(3)}`)}</Row>
                  <Row label={t('olchov.won')}>{t('olchov.wonOver', { usd: kpi.cost.usd.toFixed(2), n: kpi.cost.won })}</Row>
                  {kpi.cost.unpriced > 0 && <p className="text-sm text-warn">{t('olchov.unpriced', { n: kpi.cost.unpriced })}</p>}
                </>
              ) : (
                unread
              )}
            </Block>
          )}
        </>
      )}
    </div>
  );
}

const percent = (value: number) => `${value}%`;
const day = (value: string) => value.split('-').reverse().join('.');

function Block({ title, testid, children }: { title: string; testid: string; children: ReactNode }) {
  return (
    <section className="card space-y-2" data-testid={testid}>
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}

/** Label over figure on a phone, side by side from `sm`: a Russian label and a figure do not fit one 360 px line. */
function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="border-t border-line pt-2 sm:flex sm:items-baseline sm:justify-between sm:gap-4">
      <div className="min-w-0 text-sm">
        {label}
        {hint && <span className="block text-xs text-ink-500">{hint}</span>}
      </div>
      <div className="min-w-0 text-sm font-semibold tabular-nums sm:text-right">{children}</div>
    </div>
  );
}

/** What stands on the seat's own name: its leads, its cargo, and the two beside a middling seller's. */
function SeatBlocks({
  kpi,
  t,
  unread,
  figure,
  cargo,
  minutes,
}: {
  kpi: AgentKpi;
  t: Awaited<ReturnType<typeof getTranslations<'agentAi'>>>;
  unread: ReactNode;
  figure: (one: Measured, words: (value: number) => string) => ReactNode;
  cargo: (one: CargoFigure) => string;
  minutes: (value: number) => string;
}) {
  return (
    <>
      <Block title={t('olchov.funnel')} testid="kpi-funnel">
        {kpi.funnel
          ? kpi.funnel.map((row) => (
              <Row key={row.step} label={t(`olchov.step.${row.step}`)}>
                {row.n}
                {row.fromPrevious?.value != null && (
                  <span className="font-normal text-ink-500"> {t('olchov.fromPrevious', { pct: row.fromPrevious.value })}</span>
                )}
              </Row>
            ))
          : unread}
      </Block>
      <Block title={t('olchov.results')} testid="kpi-results">
        {kpi.results ? (
          <>
            <Row label={t('olchov.ltl')}>{cargo(kpi.results.ltl)}</Row>
            <Row label={t('olchov.ftl')}>{cargo(kpi.results.ftl)}</Row>
            <Row label={t('olchov.firstContact')}>{figure(kpi.results.firstContactMinutes, minutes)}</Row>
            {kpi.beside?.m3 && (
              <Row label={t('olchov.besideM3', { n: kpi.beside.m3.sellers })}>
                {t('olchov.beside', { ai: `${kpi.beside.m3.ai} m³`, people: `${kpi.beside.m3.people} m³` })}
              </Row>
            )}
            {kpi.beside?.firstContactMinutes && (
              <Row label={t('olchov.besideContact', { n: kpi.beside.firstContactMinutes.sellers })}>
                {t('olchov.beside', { ai: minutes(kpi.beside.firstContactMinutes.ai), people: minutes(kpi.beside.firstContactMinutes.people) })}
              </Row>
            )}
            {!kpi.beside?.m3 && !kpi.beside?.firstContactMinutes && <p className="text-sm text-ink-500">{t('olchov.besideThin', { least: MIN_N })}</p>}
          </>
        ) : (
          unread
        )}
      </Block>
    </>
  );
}
