import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/ui/page';
import { getActor } from '@/modules/platform/rbac/authorize';
import { mayRunAgent, readAgentConfig } from '@/modules/wms/agent/config';
import { AGENT_TOPICS } from '@/modules/wms/agent/designations';
import { MIN_N, agentKpi, type AgentKpi, type CargoFigure, type Measured } from '@/modules/wms/agent/kpi';
import { KPI_PERIODS, kpiPeriod, versionPeriod } from '@/modules/wms/agent/kpi-period';
import { recentVersions } from '@/modules/wms/agent/versions';
import { AGENT_KPI_PAGE, AGENT_PAGE } from '@/modules/wms/agent/web-door';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { companyMoneySight } from '@/modules/wms/finance/scope';

/**
 * «AI ko'rsatkichlari» (stage 9 P1): the AI measured the way an employee is. Read-only. Every share and median says
 * how many it was made of; under twenty it is only the count, in words. The cost block is drawn for a reader of the
 * company's money and does not exist for anybody else.
 */
export default async function AgentKpiPage({ searchParams }: { searchParams: Promise<{ davr?: string; v?: string }> }) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const config = await readAgentConfig();
  if (!mayRunAgent(actor, config)) redirect('/');
  const t = await getTranslations('agentAi');
  const params = await searchParams;
  const versions = await recentVersions();
  // A version the page did not draw is no choice: the address falls back to the period.
  const since = versionPeriod(params.v, versions);
  const chosen = kpiPeriod(params.davr);
  const period = since ?? chosen;
  const kpi = await agentKpi(period, companyMoneySight(actor));

  const unread = <p className="text-sm text-warn">{t('korsatkich.unread')}</p>;
  const figure = (one: Measured, words: (value: number) => string) =>
    one.value === null ? (
      <span className="font-normal text-ink-500" data-testid="kpi-thin">
        {t('korsatkich.thin', { n: one.n, least: MIN_N })}
      </span>
    ) : (
      <>
        {words(one.value)} <span className="font-normal text-ink-500">{t('korsatkich.of', { n: one.n })}</span>
      </>
    );
  const cargo = (one: CargoFigure) => t('korsatkich.cargo', { m3: one.m3, kg: one.kg, n: one.receipts });
  const minutes = (value: number) => t('korsatkich.minutes', { n: value });

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader icon="chat" back={{ href: AGENT_PAGE, label: t('title') }} title={t('korsatkich.title')} subtitle={t('korsatkich.subtitle')} />
      <nav className="flex flex-wrap gap-2" aria-label={t('korsatkich.period')}>
        {KPI_PERIODS.map((key) => (
          <Link
            key={key}
            href={`${AGENT_KPI_PAGE}?davr=${key}`}
            aria-current={!since && key === chosen.key ? 'true' : undefined}
            className={!since && key === chosen.key ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
            data-testid={`kpi-davr-${key}`}
          >
            {t(`korsatkich.davr.${key}`)}
          </Link>
        ))}
      </nav>
      {versions.length > 0 && (
        <details className="text-sm" open={since !== null} data-testid="kpi-versions">
          <summary className="cursor-pointer py-1 font-semibold">{t('korsatkich.versions')}</summary>
          <p className="text-xs text-ink-500">{t('korsatkich.versionsHint')}</p>
          <ul className="mt-2 space-y-2">
            {versions.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link
                  href={`${AGENT_KPI_PAGE}?v=${one.id}`}
                  aria-current={since?.version.id === one.id ? 'true' : undefined}
                  className={since?.version.id === one.id ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
                  data-testid={`kpi-v-${one.id}`}
                >
                  {t('korsatkich.versionSince', { n: one.id })}
                </Link>
                <span className="min-w-0 text-xs text-ink-500">
                  {day(tashkentDay(one.firstSeenAt))}
                  {one.changed.length > 0 && ` · ${t('korsatkich.versionChanged', { what: one.changed.map((part) => t(`korsatkich.versionPart.${part}`)).join(', ') })}`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-sm text-ink-500" data-testid="kpi-days">
        {t('korsatkich.days', { from: day(kpi.from), to: day(kpi.to) })}
      </p>
      {kpi.since === null || kpi.since > kpi.to ? (
        <p className="card text-sm" data-testid="kpi-silent">
          {t('korsatkich.silent')}
        </p>
      ) : (
        <>
          <Block title={t('korsatkich.talk')} testid="kpi-talk">
            {kpi.conversations && kpi.firstAnswer ? (
              <>
                <Row label={t('korsatkich.conversations')} hint={t('korsatkich.conversationsHint')}>
                  {kpi.conversations.n}
                </Row>
                <Row label={t('korsatkich.alone')} hint={t('korsatkich.aloneHint')}>
                  {figure(kpi.conversations.aloneShare, percent)}
                </Row>
                <Row label={t('korsatkich.firstAnswer')}>{figure(kpi.firstAnswer.medianMinutes, minutes)}</Row>
                <Row label={t('korsatkich.fast')}>{figure(kpi.firstAnswer.fast, percent)}</Row>
              </>
            ) : (
              unread
            )}
            {kpi.asked && (
              <>
                <Row label={t('korsatkich.asked')}>{t('korsatkich.askedOf', { n: kpi.asked.n, answered: kpi.asked.answered })}</Row>
                <Row label={t('korsatkich.askedWait')}>{figure(kpi.asked.answerMinutes, minutes)}</Row>
              </>
            )}
          </Block>

          {kpi.seatId ? (
            <SeatBlocks kpi={kpi} t={t} unread={unread} figure={figure} cargo={cargo} minutes={minutes} />
          ) : (
            <p className="card text-sm" data-testid="kpi-no-seat">
              {t('korsatkich.noSeat')}
            </p>
          )}

          <WorkBlocks kpi={kpi} t={t} unread={unread} />

          <Block title={t('korsatkich.quality')} testid="kpi-quality">
            {kpi.quality ? (
              <>
                <Row label={t('korsatkich.good')}>{figure(kpi.quality.goodShare, percent)}</Row>
                <Row label={t('korsatkich.unmarked')}>{kpi.quality.unmarked}</Row>
                <Row label={t('korsatkich.returned')}>{t('korsatkich.outOf', { n: kpi.quality.calcsReturned, of: kpi.quality.calcs })}</Row>
                <Row label={t('korsatkich.bigger')} hint={t('korsatkich.biggerHint')}>
                  {t('korsatkich.outOf', { n: kpi.quality.bigger, of: kpi.quality.compared })}
                </Row>
              </>
            ) : (
              unread
            )}
          </Block>

          {'cost' in kpi && (
            <Block title={t('korsatkich.cost')} testid="kpi-cost">
              {kpi.cost ? (
                <>
                  <Row label={t('korsatkich.spent')}>${kpi.cost.usd.toFixed(2)}</Row>
                  <Row label={t('korsatkich.perConversation')}>{figure(kpi.cost.perConversation, (usd) => `$${usd.toFixed(3)}`)}</Row>
                  <Row label={t('korsatkich.won')}>{t('korsatkich.wonOver', { usd: kpi.cost.usd.toFixed(2), n: kpi.cost.won })}</Row>
                  {kpi.cost.unpriced > 0 && <p className="text-sm text-warn">{t('korsatkich.unpriced', { n: kpi.cost.unpriced })}</p>}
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

/**
 * What it did with the powers the later stages gave it. A block this server does not keep yet is not drawn; one with
 * nothing in the period says so in a line, because «no files came» and «the page forgot files» look the same.
 */
function WorkBlocks({ kpi, t, unread }: { kpi: AgentKpi; t: Awaited<ReturnType<typeof getTranslations<'agentAi'>>>; unread: ReactNode }) {
  const { told, files, handed, uses } = kpi;
  const none = <p className="text-sm text-ink-500">{t('korsatkich.none')}</p>;
  return (
    <>
      {told !== undefined && (
        <Block title={t('korsatkich.told')} testid="kpi-told">
          {told === null ? unread : told.n === 0 ? none : (
            <>
              {told.byKind.map((row) => (
                <Row key={row.kind} label={t(`korsatkich.toldKind.${row.kind}`)}>
                  {row.n}
                </Row>
              ))}
              <Row label={t('korsatkich.toldCorrected')}>{t('korsatkich.outOf', { n: told.corrected, of: told.n })}</Row>
            </>
          )}
        </Block>
      )}
      {files !== undefined && (
        <Block title={t('korsatkich.files')} testid="kpi-files">
          {files === null ? unread : files.n === 0 ? none : (
            <>
              <Row label={t('korsatkich.filesRead')}>{t('korsatkich.outOf', { n: files.read, of: files.n })}</Row>
              <Row label={t('korsatkich.filesUnread')}>{files.unread}</Row>
              <Row label={t('korsatkich.filesWrong')}>{files.wrong}</Row>
              <Row label={t('korsatkich.readbacks')}>
                {t('korsatkich.readbacksOf', { n: files.readbacks.n, yes: files.readbacks.confirmed, no: files.readbacks.corrected })}
              </Row>
            </>
          )}
        </Block>
      )}
      {handed !== undefined && (
        <Block title={t('korsatkich.handed')} testid="kpi-handed">
          {handed === null ? unread : handed.codes.asked + handed.byTopic.length + handed.complaints === 0 ? none : (
            <>
              <Row label={t('korsatkich.codes')}>{t('korsatkich.codesOf', { n: handed.codes.asked, opened: handed.codes.opened })}</Row>
              {handed.byTopic.map((row) => (
                <Row key={row.topic} label={t(AGENT_TOPICS[row.topic].label)}>
                  {t('korsatkich.handedOf', { n: row.n, done: row.done })}
                </Row>
              ))}
              <Row label={t('korsatkich.complaints')}>{handed.complaints}</Row>
            </>
          )}
        </Block>
      )}
      {uses !== undefined && (
        <Block title={t('korsatkich.uses')} testid="kpi-uses">
          <p className="text-xs text-ink-500">{t('korsatkich.usesHint')}</p>
          {uses === null ? unread : uses.length === 0 ? none : uses.map((row) => (
            <Row key={row.action} label={row.action === 'relay_answer' ? t('acts.relayAnswer') : t(`huquq.${row.action}`)}>
              {t('korsatkich.usesOf', { n: row.n, person: row.byPerson })}
              {row.mistakes > 0 && <span className="text-bad"> · {t('korsatkich.mistakes', { n: row.mistakes })}</span>}
            </Row>
          ))}
        </Block>
      )}
    </>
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
      <Block title={t('korsatkich.funnel')} testid="kpi-funnel">
        {kpi.funnel
          ? kpi.funnel.map((row) => (
              <Row key={row.step} label={t(`korsatkich.step.${row.step}`)}>
                {row.n}
                {row.fromPrevious?.value != null && (
                  <span className="font-normal text-ink-500"> {t('korsatkich.fromPrevious', { pct: row.fromPrevious.value })}</span>
                )}
              </Row>
            ))
          : unread}
      </Block>
      <Block title={t('korsatkich.results')} testid="kpi-results">
        {kpi.results ? (
          <>
            <Row label={t('korsatkich.ltl')}>{cargo(kpi.results.ltl)}</Row>
            <Row label={t('korsatkich.ftl')}>{cargo(kpi.results.ftl)}</Row>
            <Row label={t('korsatkich.firstContact')}>{figure(kpi.results.firstContactMinutes, minutes)}</Row>
            {kpi.beside?.m3 && (
              <Row label={t('korsatkich.besideM3', { n: kpi.beside.m3.sellers })}>
                {t('korsatkich.beside', { ai: `${kpi.beside.m3.ai} m³`, people: `${kpi.beside.m3.people} m³` })}
              </Row>
            )}
            {kpi.beside?.firstContactMinutes && (
              <Row label={t('korsatkich.besideContact', { n: kpi.beside.firstContactMinutes.sellers })}>
                {t('korsatkich.beside', { ai: minutes(kpi.beside.firstContactMinutes.ai), people: minutes(kpi.beside.firstContactMinutes.people) })}
              </Row>
            )}
            {!kpi.beside?.m3 && !kpi.beside?.firstContactMinutes && <p className="text-sm text-ink-500">{t('korsatkich.besideThin', { least: MIN_N })}</p>}
          </>
        ) : (
          unread
        )}
      </Block>
    </>
  );
}
