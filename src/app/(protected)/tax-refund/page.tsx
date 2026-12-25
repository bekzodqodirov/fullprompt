import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { EmptyState, PageHeader } from '@/components/ui/page';
import { getActor } from '@/modules/platform/rbac/authorize';
import { listTaxRefundAgents } from '@/modules/wms/receipts/tax-refund-track';
import { mayMoveTrack } from '@/modules/wms/receipts/tax-refund-track-door';
import { taxRefundTracks, trackFactories, tripFactoriesFor, type TrackRow } from '@/modules/wms/receipts/tax-refund-track-read';
import { TRACK_MARK, trackCargoLine, trackClosed, trackIsWaiting } from '@/modules/wms/receipts/tax-refund-track-rules';
import { taxRefundTracksReady } from '@/modules/wms/receipts/taxrefund-ready';
import { AgentsFold, TrackControl, TrackOptionsProvider } from './track-control';

const SHOWN = 200;
const TABS = ['ochiq', 'guruhsiz', 'agent', 'hujjat', 'tugagan'] as const;
type Tab = (typeof TABS)[number];

/** Which rows a tab holds — the counts and the list ask the same question. */
function inTab(row: TrackRow, tab: Tab): boolean {
  if (tab === 'ochiq') return !trackClosed(row.face);
  if (tab === 'guruhsiz') return row.face === 'none' || row.face === 'group';
  if (tab === 'agent') return row.face === 'agent';
  if (tab === 'hujjat') return row.face === 'papers';
  return trackClosed(row.face);
}

/** A search over what a person has in hand: the client's code, the prixod's number, the factory, the agent, the goods. */
function matches(row: TrackRow, needle: string): boolean {
  if (!needle) return true;
  return [row.owner, row.number, row.factoryName, row.agentName, row.goods].some((value) =>
    (value ?? '').toLowerCase().includes(needle),
  );
}

/**
 * «Tax refund» (0167, docs/TAX-REFUND-NAZORATI.md): every marked prixod and how
 * far its refund has gone — «qaysi yukga qaytarildi qaysinga qaytarilmadi bila
 * olmayabman». Cargo still in China first, the longest waiting first in it.
 */
export default async function TaxRefundPage({
  searchParams,
}: {
  searchParams: Promise<{ holat?: string; q?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!mayMoveTrack(actor)) redirect('/');
  const t = await getTranslations('taxRefundTrack');
  if (!(await taxRefundTracksReady())) {
    return (
      <div className="mx-auto max-w-lg space-y-4 md:max-w-4xl">
        <PageHeader icon="wallet" title={t('title')} />
        <p className="text-sm text-ink-500">{t('errors.server_behind')}</p>
      </div>
    );
  }
  const params = await searchParams;
  const tab: Tab = TABS.find((x) => x === params.holat) ?? 'ochiq';
  const q = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 80);
  const all = (await taxRefundTracks({ asOf: new Date() })).filter((row) => matches(row, q.toLowerCase()));
  const tabRows = all.filter((row) => inTab(row, tab));
  const rows = tabRows.slice(0, SHOWN);
  const [factories, agents, trips] = await Promise.all([
    trackFactories(),
    listTaxRefundAgents({ includeHidden: true }),
    tripFactoriesFor(rows.map((row) => row.receiptId)),
  ]);
  const label: Record<Tab, string> = {
    ochiq: t('tabs.open'),
    guruhsiz: `${TRACK_MARK.none} ${t('tabs.noAgent')}`,
    agent: `${TRACK_MARK.agent} ${t('tabs.agent')}`,
    hujjat: `${TRACK_MARK.papers} ${t('tabs.papers')}`,
    tugagan: `${TRACK_MARK.refunded} ${t('tabs.done')}`,
  };
  const href = (to: Tab) => {
    const next = new URLSearchParams();
    if (to !== 'ochiq') next.set('holat', to);
    if (q) next.set('q', q);
    const qs = next.toString();
    return `/tax-refund${qs ? `?${qs}` : ''}`;
  };

  return (
    <div className="mx-auto max-w-lg space-y-4 md:max-w-4xl">
      <PageHeader icon="wallet" title={t('title')} />
      <p className="text-sm text-ink-500">{t('hint')}</p>
      <div className="flex flex-wrap gap-2" data-testid="tax-refund-tabs">
        {TABS.map((key) => (
          <Link
            key={key}
            href={href(key)}
            data-testid={`tax-refund-tab-${key}`}
            className={key === tab ? 'chip-brand' : 'chip-neutral'}
          >
            {label[key]} <b>{all.filter((row) => inTab(row, key)).length}</b>
          </Link>
        ))}
      </div>
      <form method="get" className="flex gap-2">
        {tab !== 'ochiq' && <input type="hidden" name="holat" value={tab} />}
        <input name="q" defaultValue={q} className="input min-w-0 flex-1" placeholder={t('search')} aria-label={t('search')} />
        <button type="submit" className="btn-secondary">
          🔍
        </button>
      </form>
      {tabRows.length > rows.length && (
        <p className="text-xs text-ink-500">{t('capped', { shown: rows.length, total: tabRows.length })}</p>
      )}
      {rows.length === 0 ? (
        <EmptyState icon="wallet" title={t('empty')} />
      ) : (
        <TrackOptionsProvider
          options={{ factories, agents: agents.filter((a) => a.active).map(({ id, name }) => ({ id, name })) }}
        >
          <div className="space-y-2">
            {rows.map((row) => (
              <article key={row.receiptId} className="card space-y-2 !p-3" data-testid="tax-refund-row">
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <Link href={`/receipts/${row.receiptId}`} className="min-w-0 font-mono font-bold text-brand-700 [overflow-wrap:anywhere]">
                    {row.owner}
                  </Link>
                  <span className="text-ink-500">{row.number}</span>
                  <span className="min-w-0 text-ink-700 [overflow-wrap:anywhere]">{row.goods}</span>
                </div>
                <p className={`text-sm ${row.inChina > 0 && row.face === 'none' && trackIsWaiting(row.face, row.days) ? 'font-semibold text-bad' : 'text-ink-500'}`}>
                  📦 {row.boxes} ·{' '}
                  {row.inChina > 0
                    ? t('whereChina', { codes: row.chinaCodes, n: row.inChina })
                    : row.onRoad > 0
                      ? t('whereRoad', { n: row.onRoad })
                      : t('whereLeft')}
                </p>
                <TrackControl
                  key={`${row.face}:${row.factoryId}:${row.agentId}`}
                  receiptId={row.receiptId}
                  face={row.face}
                  days={row.days}
                  factoryId={row.factoryId}
                  factoryName={row.factoryName}
                  agentId={row.agentId}
                  agentName={row.agentName}
                  reason={row.reason}
                  stageBy={row.stageBy}
                  guessFactoryId={trips.get(row.receiptId) ?? null}
                  cargoLine={trackCargoLine(row)}
                  canMove
                />
              </article>
            ))}
          </div>
        </TrackOptionsProvider>
      )}
      <AgentsFold agents={agents} />
    </div>
  );
}
