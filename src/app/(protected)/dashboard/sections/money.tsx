import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import {
  agingTotals,
  balanceLines,
  unplacedCostsTakenOff,
  unpricedNotesCount,
} from '@/modules/wms/accounting/balance-lines';
import {
  loadAging,
  loadBalance,
  loadBalanceParts,
  loadCashByMonth,
  loadCashWeeks,
  loadFutureDated,
  loadPnl12,
  loadTrips,
  loadUnbilled,
  loadWindows,
} from '@/modules/wms/reports/dashboard';
import type { CompanyMoneySight } from '@/modules/wms/finance/scope';
import {
  cashMonthParts,
  daysSince,
  niceTicks,
  pnlMonthParts,
  tripKind,
  tripTotals,
} from '@/modules/wms/reports/dashboard-math';
import { ColumnPairs } from '@/components/charts/column-pairs';
import { MirrorColumns } from '@/components/charts/mirror-columns';
import { ScopeTag } from '@/components/charts/scope-tag';
import { DivergingRows } from '@/components/charts/diverging-rows';
import { DivergingBars } from '@/components/charts/diverging-bars';
import { StackBar } from '@/components/charts/stack-bar';
import { Legend, SERIES_BG } from '@/components/charts/legend';
import { TableTwin } from '@/components/charts/table-twin';
import { tipText } from '@/components/charts/tip-text';
import { dayLabel, monthLabel, monthNames } from '@/components/charts/month-names';
import { compactUsd, m3, num, pct, signedUsd, usd } from '@/components/charts/format';
import { marginPct } from '@/modules/wms/accounting/margin';
import { truckNameParts } from '@/modules/platform/text/truck-name';
import { TruckName } from '@/components/truck-name';

/**
 * «Pul» (spec «C»): month by month, are we billing more than we spend and
 * does the cash follow; what we hold against what we owe; how old the debt
 * is; which trucks earned; and the cargo that arrived with no price on it
 * (owner 8a). Every figure is the exported function of the report its link
 * opens, over the window the link carries (#513).
 *
 * The P&L's month profit and the truck profit are printed SIDE BY SIDE with
 * a sentence each (his 3c): a truck's profit has no calendar month, so the
 * two answer different questions and neither is «the» profit.
 */
export async function MoneySection({
  scopeKey,
  canExpenses,
  canUnpricedList,
}: {
  sight: CompanyMoneySight;
  scopeKey: string;
  canExpenses: boolean;
  /** The accountant's full list opens for this viewer (/finance's door). */
  canUnpricedList: boolean;
}) {
  const t = await getTranslations('dashboard');
  const ta = await getTranslations('accounting');
  const names = await monthNames();
  const w = loadWindows();
  const [pnl, cash, balance, aging, trips, unbilled] = await Promise.all([
    loadPnl12(),
    loadCashByMonth(),
    loadBalance(),
    loadAging(),
    loadTrips(),
    loadUnbilled(scopeKey),
  ]);

  // ── C1 / C2: one grammar, one scale ─────────────────────────────────────
  const months = pnl.months;
  const last = months.length - 1;
  const bands = months.map((month, i) => ({
    key: month,
    label: monthLabel(names, month),
    sub: i === last ? t('partialMonth', { day: w.dom }) : undefined,
  }));
  const labelled = new Set(months.map((_, i) => i).filter((i) => (last - i) % 3 === 0));
  // The parts ADD UP (0103): the kurs farqi folds into the cost bar, so
  // revenue − cost = the net the P&L prints (`pnlMonthParts`).
  const parts = months.map((m) => pnlMonthParts(pnl, m));
  const revenue = parts.map((p) => p.revenue);
  const direct = parts.map((p) => p.direct);
  const opex = parts.map((p) => p.opex);
  const fx = parts.map((p) => p.fx);
  const cost = parts.map((p) => p.cost);
  const net = parts.map((p) => p.net);
  const anyFx = fx.some((value) => Math.abs(value) > 0.004);
  const cashRows = months.map((m) => cash.get(m));
  const inflow = cashRows.map((row) => row?.inflow ?? 0);
  const outflow = cashRows.map((row) => row?.outflow ?? 0);
  const cashNet = cashRows.map((row) => row?.net ?? 0);
  const { ticks, top } = niceTicks(Math.max(1, ...revenue, ...cost, ...inflow, ...outflow));
  const netMax = Math.max(1, ...net.map(Math.abs), ...cashNet.map(Math.abs));
  // ONE margin rule (0105): none over revenue that is not positive.
  const margin = (i: number) => marginPct(net[i] ?? 0, revenue[i] ?? 0);
  const heading = (i: number) => monthLabel(names, months[i] ?? '', true);
  const pnlTips = months.map((_, i) =>
    tipText(heading(i), [
      [usd(revenue[i] ?? 0), t('sRevenue')],
      [usd(direct[i] ?? 0), t('sDirect')],
      [usd(opex[i] ?? 0), t('sOpex')],
      ...(Math.abs(fx[i] ?? 0) > 0.004 ? [[signedUsd(fx[i] ?? 0), t('sFx')] as [string, string]] : []),
      [`${signedUsd(net[i] ?? 0)}${margin(i) === null ? '' : ` · ${pct(margin(i)!)}`}`, t('sNet')],
    ]),
  );
  const CASH_TIP = await cashTipLabels();
  const cashTips = months.map((_, i) => {
    const cashParts = cashMonthParts(cashRows[i]);
    return tipText(heading(i), cashTipRows(cashParts, CASH_TIP, t('sCashNet')));
  });
  const range = `from=${w.m12Start}&to=${w.today}`;

  // ── C3: the Balans as a bridge ───────────────────────────────────────────
  const lines = balanceLines(balance, {
    cash: canExpenses ? '/accounting/accounts' : '/accounting/balance',
    cargo: '/accounting/balance#balance-unpriced',
  });
  const costsOut = unplacedCostsTakenOff(balance);
  // U03: the line's notes live on the Balans; here one line says how many.
  const cargoNotes = unpricedNotesCount(balance.unpricedCargo);
  const bridge = lines.map((line) => ({
    key: line.key,
    label: line.key === 'balCash' && line.value < 0 ? `⚠ ${t('cashNegative')}` : ta(line.key),
    value: line.value,
    href: line.href,
    testid: `dash-${line.key}`,
  }));
  // The Balans's own list (U14): an EMPTY till with no rate hides nothing.
  const unrated = balance.unratedTills.reduce((sum, row) => sum + row.count, 0);
  const byCurrency = new Map<string, { native: number; usd: number | null }>();
  for (const row of balance.cashRows) {
    const entry = byCurrency.get(row.currency) ?? { native: 0, usd: 0 };
    entry.native += row.balance;
    entry.usd = row.balanceUsd === null || entry.usd === null ? null : entry.usd + row.balanceUsd;
    byCurrency.set(row.currency, entry);
  }
  const tills = [...balance.cashRows].filter((row) => Math.abs(row.balance) > 0.004);
  const positive = tills
    .filter((row) => row.balance > 0)
    .sort((a, b) => (b.balanceUsd ?? 0) - (a.balanceUsd ?? 0));
  const shown = positive.slice(0, 6);
  const rest = positive.slice(6);
  const negative = tills.filter((row) => row.balance < 0);
  const tillMax = Math.max(1, ...shown.map((row) => row.balanceUsd ?? 0));

  // ── C4: the biggest debtors (the aging itself is AgingCard) ─────────────
  const debtorMax = Math.max(1, ...aging.slice(0, 5).map((row) => row.balance));

  // ── C5: trucks ───────────────────────────────────────────────────────────
  // «Partiya foydasi»'s set (0107): the trucks a person marked. The
  // attention list still reads every truck — a price missing is a problem on
  // any truck, marked or not.
  const partiya = trips.filter((row) => row.tracked);
  const totals = tripTotals(partiya);
  const recent = [...partiya]
    // A «davomi» truck has no profit of its own: its cost is inside the
    // truck that bears the price (owner, 2026-09-30), so it takes no bar —
    // asked through `tripKind`, the rule `tripTotals` counts by, so a davomi
    // somebody priced anyway is drawn exactly as the strip counts it.
    .filter((row) => {
      const kind = tripKind(row);
      return kind !== 'internal' && kind !== 'continuation';
    })
    .sort((a, b) => new Date(b.departedAt ?? 0).getTime() - new Date(a.departedAt ?? 0).getTime())
    .slice(0, 12);
  const tripRows = recent.map((row) => {
    const kind = tripKind(row);
    // The bar's label is 80 px of mono and cut there, so it stays the bare
    // code; the plate leads the line under it instead (the owner's
    // 2026-12-10 ask, R9) — omitted by `truckName`'s own rule.
    const plate = truckNameParts(row.code, row.plate).plate;
    return {
      key: row.batchId,
      code: row.code,
      href: `/batches/${row.batchId}`,
      value: kind === 'unpriced' ? null : (row.profitUsd ?? 0),
      sub: (
        <>
          {plate !== null && (
            <span>
              <span className="font-mono" data-testid="truck-plate">
                {plate}
              </span>{' '}
              ·
            </span>
          )}
          {row.route}
          {row.marginPct !== null && kind !== 'unpriced' && <span> · {pct(row.marginPct)}</span>}
        </>
      ),
      chip:
        kind === 'unpriced' || row.unallocatedUsd > 0.009 ? (
          <span className="flex flex-wrap gap-1">
            {kind === 'unpriced' && (
              <span className="chip-neutral">{t('tripUnpriced', { usd: usd(row.costUsd) })}</span>
            )}
            {row.unallocatedUsd > 0.009 && (
              <span className="chip-warn">{t('tripUnallocated', { usd: usd(row.unallocatedUsd) })}</span>
            )}
          </span>
        ) : undefined,
    };
  });

  // ── 8a: arrived, not billed ──────────────────────────────────────────────
  const unbilledBoxes = unbilled.reduce((sum, row) => sum + row.boxes, 0);
  const unbilledM3 = unbilled.reduce((sum, row) => sum + row.m3, 0);
  const waited = (since: Date) => daysSince(since, w.today);

  return (
    <section data-testid="section-moneyTitle" className="space-y-3">
      <p className="section-title">💰 {t('moneyTitle')}</p>

      <div className="grid gap-3 xl:grid-cols-2">
        {/* C1 — the P&L, month by month. */}
        <div className="card min-w-0 space-y-2" data-testid="dash-pnl">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-semibold">{t('pnlTitle')}</p>
            <Link href={`/accounting/pnl?${range}`} className="shrink-0 text-xs font-semibold text-brand-700">
              P&amp;L →
            </Link>
          </div>
          <Legend
            items={[
              { key: 'in', label: t('sRevenue') },
              { key: 'out', label: t('sCost') },
            ]}
          />
          <ColumnPairs
            months={bands}
            a={{ values: revenue }}
            b={{ values: cost }}
            net={net}
            top={top}
            ticks={ticks}
            netMax={netMax}
            tips={pnlTips}
            labelled={labelled}
            netLabel={t('sNet')}
            testid="dash-pnl-chart"
          />
          <p className="text-2xs text-ink-500">{t('pnlNote')}</p>
          {anyFx && (
            <p className="text-2xs text-ink-500" data-testid="dash-pnl-fx-note">
              {t('pnlFxNote')}
            </p>
          )}
          <TableTwin
            summary={t('table')}
            testid="dash-pnl-table"
            head={['', t('sRevenue'), t('sDirect'), t('sOpex'), t('sFx'), t('sNet'), t('sMargin')]}
            rows={months.map((month, i) => [
              heading(i),
              usd(revenue[i] ?? 0),
              usd(direct[i] ?? 0),
              usd(opex[i] ?? 0),
              Math.abs(fx[i] ?? 0) > 0.004 ? signedUsd(fx[i] ?? 0) : '—',
              <span key="n" className={(net[i] ?? 0) < 0 ? 'text-bad' : ''}>
                {signedUsd(net[i] ?? 0)}
              </span>,
              margin(i) === null ? '—' : pct(margin(i)!),
            ])}
          />
        </div>

        {/* C2 — the cash that actually moved, on the SAME scale. */}
        <div className="card min-w-0 space-y-2" data-testid="dash-cash">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-semibold">{t('cashTitle')}</p>
            <Link href={`/accounting/cashflow?${range}`} className="shrink-0 text-xs font-semibold text-brand-700">
              {t('cashLink')} →
            </Link>
          </div>
          <Legend
            items={[
              { key: 'in', label: t('sInflow') },
              { key: 'out', label: t('sOutflow') },
            ]}
          />
          <ColumnPairs
            months={bands}
            a={{ values: inflow }}
            b={{ values: outflow }}
            net={cashNet}
            top={top}
            ticks={ticks}
            netMax={netMax}
            tips={cashTips}
            labelled={labelled}
            netLabel={t('sCashNet')}
            testid="dash-cash-chart"
          />
          <p className="text-2xs text-ink-500">
            {t('sameScale')} {t('cashNote')}
          </p>
          <TableTwin
            summary={t('table')}
            testid="dash-cash-table"
            head={['', t('sInflow'), t('sOutflow'), t('sCashNet')]}
            rows={months.map((month, i) => [
              heading(i),
              usd(inflow[i] ?? 0),
              usd(outflow[i] ?? 0),
              <span key="n" className={(cashNet[i] ?? 0) < 0 ? 'text-bad' : ''}>
                {signedUsd(cashNet[i] ?? 0)}
              </span>,
            ])}
          />
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {/* C3 — what we hold against what we owe. */}
        <div className="card min-w-0 space-y-2" data-testid="dash-balance">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-semibold">{t('balanceTitle')}</p>
            <Link href="/accounting/balance" className="shrink-0 text-xs font-semibold text-brand-700">
              {ta('balance')} →
            </Link>
          </div>
          <Legend
            items={[
              { key: 'in', label: t('weHave') },
              { key: 'out', label: t('weOwe') },
            ]}
          />
          <DivergingRows
            rows={bridge}
            net={{ label: ta('balNet'), value: balance.netUsd, href: '/accounting/balance' }}
            testid="dash-balance-rows"
          />
          {unrated > 0 && <p className="text-2xs text-warn">⚠ {t('unratedTills', { n: unrated })}</p>}
          {/* A commission the walk could not check (3a): out of the bridge
              and the net, and said — the Balans's own sentence. */}
          {balance.sellerCommissionsUnknownCount > 0 && (
            <p className="text-2xs text-warn" data-testid="dash-commissions-unknown">
              ⚠{' '}
              {ta('balSellerCommissionsUnknown', {
                n: balance.sellerCommissionsUnknownCount,
                usd: num(balance.sellerCommissionsUnknownUsd, 2),
              })}
            </p>
          )}
          {cargoNotes > 0 && (
            <Link
              href="/accounting/balance#balance-unpriced"
              className="block text-2xs text-ink-500 underline"
              data-testid="dash-unpriced-notes"
            >
              {ta('balUnpricedDash', { n: cargoNotes })}
            </Link>
          )}
          {costsOut.count > 0 && (
            <Link href="/accounting/xarajat-kassa" className="block text-2xs text-warn underline">
              ⚠ {ta('balUnplacedCosts', { count: costsOut.count, usd: num(costsOut.usd, 2) })}
            </Link>
          )}
          {balance.unplacedCostInCountCount > 0 && (
            <Link href="/accounting/xarajat-kassa" className="block text-2xs text-ink-500 underline">
              ℹ️{' '}
              {ta('balUnplacedCostsInCount', {
                count: balance.unplacedCostInCountCount,
                usd: num(balance.unplacedCostInCountUsd, 2),
              })}
            </Link>
          )}
          <details className="group" data-testid="dash-tills">
            <summary className="cursor-pointer text-xs font-semibold text-brand-700">
              {t('tillsFold', { n: balance.cashRows.length })}
            </summary>
            <ul className="mt-2 space-y-0.5 text-xs">
              {[...byCurrency.entries()].map(([currency, entry]) => (
                <li key={currency} className="flex justify-between gap-2 font-mono tabular-nums">
                  <span className="text-ink-500">{currency}</span>
                  <span>
                    {num(entry.native, 2)}
                    {currency !== 'USD' && (
                      <span className="text-ink-500"> ≈ {entry.usd === null ? t('noRate') : usd(entry.usd)}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <ul className="mt-2 space-y-1.5">
              {shown.map((row) => (
                <li key={row.id} className="min-w-0 text-xs">
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate">
                      {row.name}
                      {row.retired && <span className="text-warn"> ⚠ {t('retiredWithMoney')}</span>}
                    </span>
                    <span className="whitespace-nowrap font-mono tabular-nums">
                      {num(row.balance, 2)} {row.currency}
                      {row.currency !== 'USD' && row.balanceUsd !== null && (
                        <span className="text-ink-500"> ≈ {usd(row.balanceUsd)}</span>
                      )}
                    </span>
                  </div>
                  <div className="mt-0.5 h-1 rounded-full bg-surface-sunken">
                    <div
                      className={`h-1 rounded-full ${SERIES_BG.in}`}
                      style={{ width: `${((row.balanceUsd ?? 0) / tillMax) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
              {negative.map((row) => (
                <li key={row.id} className="flex items-baseline gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  <span className="whitespace-nowrap font-mono tabular-nums text-bad">
                    {num(row.balance, 2)} {row.currency}
                  </span>
                </li>
              ))}
            </ul>
            {rest.length > 0 && (
              <p className="mt-1 text-2xs text-ink-500">
                {t('tillsMore', { n: rest.length, usd: usd(rest.reduce((sum, row) => sum + (row.balanceUsd ?? 0), 0)) })}
              </p>
            )}
          </details>
        </div>

        {/* The biggest debtors — the aging figure itself is a card at the
            top (AgingCard); this is the list behind it. */}
        <div className="card min-w-0 space-y-2" data-testid="dash-debtors">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-semibold">{t('topDebtors')}</p>
            <Link href="/accounting/receivables" className="shrink-0 text-xs font-semibold text-brand-700">
              {ta('receivables')} →
            </Link>
          </div>
          <ul className="space-y-1.5">
            {aging.slice(0, 5).map((row) => {
              const oldest = row.buckets[3]! > 0.009 ? 3 : row.buckets[2]! > 0.009 ? 2 : -1;
              return (
                <li key={row.clientId}>
                  <Link href={`/finance/${row.clientId}`} className="block min-w-0 rounded hover:bg-surface-sunken">
                    <div className="flex items-baseline gap-2 text-xs">
                      <span className="shrink-0 font-mono font-bold text-brand-700">{row.clientCode}</span>
                      <span className="min-w-0 flex-1 truncate text-ink-700">{row.clientName}</span>
                      {oldest === 3 && <span className="chip-bad shrink-0">{t('age90')}</span>}
                      {oldest === 2 && <span className="chip-warn shrink-0">{t('age60')}</span>}
                      <span className="whitespace-nowrap font-mono tabular-nums">{usd(row.balance)}</span>
                    </div>
                    <div className="mt-0.5 h-1 rounded-full bg-surface-sunken">
                      <div
                        className={`h-1 rounded-full ${SERIES_BG.ord3}`}
                        style={{ width: `${(row.balance / debtorMax) * 100}%` }}
                      />
                    </div>
                  </Link>
                </li>
              );
            })}
            {aging.length === 0 && <li className="text-xs text-ink-500">{t('noDebt')}</li>}
          </ul>
        </div>
      </div>

      {/* C5 — which trucks earned, over twelve months of departures. */}
      <div className="card min-w-0 space-y-2" data-testid="dash-trips">
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-semibold">{t('tripsTitle')}</p>
          <Link
            href={`/accounting/profit?view=batch&${range}`}
            className="shrink-0 text-xs font-semibold text-brand-700"
          >
            {t('tripsLink')} →
          </Link>
        </div>
        <dl className="grid grid-cols-3 gap-2 text-center lg:grid-cols-6" data-testid="dash-trips-strip">
          <TripStat label={t('tripCount')} value={num(totals.trips)} />
          <TripStat
            label={t('tripProfit')}
            value={compactUsd(totals.profit)}
            tone={totals.profit < 0 ? 'text-bad' : ''}
          />
          <TripStat label={t('tripMargin')} value={totals.marginPct === null ? '—' : pct(totals.marginPct)} />
          <TripStat label={t('tripPerKg')} value={totals.perKg === null ? '—' : `$${num(totals.perKg, 2)}`} />
          <TripStat label={t('tripLosses')} value={num(totals.losses)} tone={totals.losses > 0 ? 'text-bad' : ''} />
          <TripStat
            label={t('tripUnpricedCount')}
            value={num(totals.unpriced)}
            tone={totals.unpriced > 0 ? 'text-warn' : ''}
          />
        </dl>
        <p className="text-2xs text-ink-500">
          {t('tripsNote')}
          {totals.internal > 0 && <> {t('tripsInternal', { n: totals.internal })}</>}
        </p>
        {/* 0104 under his (a): inside the trucks' revenue and profit — the
            profit page's JAMI says the same sentence. */}
        {totals.noCargo > 0.009 && (
          <p className="text-2xs font-semibold text-warn" data-testid="dash-trips-no-cargo">
            ⚠ {t('noCargoPart', { usd: usd(totals.noCargo) })}
          </p>
        )}
        {tripRows.length > 0 ? (
          <DivergingBars rows={tripRows} testid="dash-trips-bars" />
        ) : (
          <p className="text-xs text-ink-500">{t('noTrips')}</p>
        )}
        <TableTwin
          summary={t('table')}
          testid="dash-trips-table"
          head={['', t('sRevenue'), t('sCost'), t('sPrev'), t('sNet'), t('sMargin'), '$/kg']}
          rows={recent.map((row) => [
            <TruckName key={row.batchId} code={row.code} plate={row.plate} />,
            usd(row.revenueUsd),
            usd(row.costUsd),
            usd(row.prevUsd),
            row.profitUsd === null ? '—' : signedUsd(row.profitUsd),
            row.marginPct === null ? '—' : pct(row.marginPct),
            row.profitPerKg === null ? '—' : num(row.profitPerKg, 2),
          ])}
        />
      </div>

      {/* 8a — cargo that reached Uzbekistan with no price covering it. */}
      <div id="narxsiz" className="card min-w-0 space-y-2 scroll-mt-20" data-testid="dash-unbilled">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <p className="font-semibold">{t('unbilledTitle')}</p>
          {unbilled.length > 0 && (
            <span className="chip-bad shrink-0">
              {t('unbilledSummary', { n: unbilled.length, boxes: num(unbilledBoxes), m3: m3(unbilledM3) })}
            </span>
          )}
        </div>
        <p className="text-2xs text-ink-500">{t('unbilledNote')}</p>
        {unbilled.length === 0 ? (
          <p className="text-xs text-ink-500">{t('unbilledNone')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {unbilled.slice(0, 15).map((row) => {
              const days = waited(row.firstArrivedAt);
              return (
                <li key={row.clientId} data-testid="unbilled-row">
                  <Link href={`/finance/${row.clientId}`} className="block py-1.5 hover:bg-surface-sunken">
                    <div className="flex items-baseline gap-2 text-sm">
                      <span className="shrink-0 font-mono font-bold text-brand-700">{row.clientCode}</span>
                      <span className="min-w-0 flex-1 truncate text-ink-700">{row.name}</span>
                      <span className={`shrink-0 ${days >= 7 ? 'chip-warn' : 'chip-neutral'}`}>{t('daysWaiting', { n: days })}</span>
                    </div>
                    <p className="mt-0.5 text-2xs text-ink-500">
                      {t('unbilledLine', { receipts: row.receipts, boxes: num(row.boxes), m3: m3(row.m3), kg: num(row.kg) })}
                      {row.issuedBoxes > 0 && (
                        <span className="font-semibold text-bad"> · {t('unbilledIssued', { n: row.issuedBoxes })}</span>
                      )}
                    </p>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {unbilled.length > 15 && (
          <p className="text-2xs text-ink-500">{t('moreRows', { n: unbilled.length - 15 })}</p>
        )}
        {/* The whole list, by prixod, with the doors off it (0104) — only for
            a viewer /finance admits, or the link would bounce. */}
        {canUnpricedList && unbilled.length > 0 && (
          <Link href="/finance/narxsiz" className="text-xs text-brand-700 underline" data-testid="dash-unbilled-all">
            {t('unbilledAll')}
          </Link>
        )}
      </div>
    </section>
  );
}

/**
 * One label per cash line (0103: the kurs farqi and unrated rows joined) — a
 * literal map (#163), shared by the monthly and the weekly chart so a week's
 * tooltip and a month's say the same lines in the same words.
 */
async function cashTipLabels(): Promise<Record<string, string>> {
  const t = await getTranslations('dashboard');
  return {
    clientPayments: t('sClientPayments'),
    partnerIn: t('sPartnerIn'),
    fxGain: t('sFxGain'),
    cargoCosts: t('sCargoCosts'),
    cargoUnrated: t('sCargoUnrated'),
    fxLoss: t('sFxLoss'),
    partnerOut: t('sPartnerOut'),
    clientRefunds: t('sRefunds'),
    cashOpex: t('sCashOpex'),
  };
}

/** A zero line the period never had is left out; the everyday lines always print. */
const ALWAYS = new Set(['clientPayments', 'partnerIn', 'cargoCosts', 'partnerOut', 'clientRefunds', 'cashOpex']);

function cashTipRows(
  parts: ReturnType<typeof cashMonthParts>,
  labels: Record<string, string>,
  netLabel: string,
): [string, string][] {
  return [
    ...parts.lines
      .filter((line) => ALWAYS.has(line.key) || Math.abs(line.value) > 0.004)
      .map((line) => [usd(Math.abs(line.value)), labels[line.key] ?? line.key] as [string, string]),
    [signedUsd(parts.net), netLabel],
  ];
}

/**
 * «Pul oqimi — haftalar bo'yicha» (the canvas's second row): twelve Monday
 * weeks of money in against money out, from the cash flow's own core
 * (`cashFlowByWeek`), so a week's bar and the cash-flow page over that week
 * are one computation (#513). Out is drawn DOWN in the out colour — orange,
 * never red, which on this page means «act now». The current week is
 * OUTLINED, not filled: it is not over, and a partial week drawn like a whole
 * one reads as a bad week. The sentence names the last COMPLETE week.
 */
export async function CashWeeksCard({ company }: { sight: CompanyMoneySight; company: boolean }) {
  const t = await getTranslations('dashboard');
  const names = await monthNames();
  const w = loadWindows();
  const [weeks, labels] = await Promise.all([loadCashWeeks(), cashTipLabels()]);
  const keys = [...weeks.keys()];
  const rows = keys.map((key) => weeks.get(key));
  const inflow = rows.map((row) => row?.inflow ?? 0);
  const outflow = rows.map((row) => row?.outflow ?? 0);
  const net = rows.map((row) => row?.net ?? 0);
  const last = keys.length - 1;
  const done = last - 1;
  // A floor of $100 keeps an empty or cents-only chart from printing «$1» on
  // every gridline (compact dollars round a quarter-dollar tick away).
  const { ticks, top } = niceTicks(Math.max(100, ...inflow, ...outflow));
  const heading = (i: number) => t('weekOf', { day: dayLabel(names, keys[i] ?? '') });
  const tips = keys.map((_, i) => tipText(heading(i), cashTipRows(cashMonthParts(rows[i]), labels, t('sCashNet'))));
  const labelled = new Set(keys.map((_, i) => i).filter((i) => (last - i) % 3 === 0));

  return (
    <div className="card min-w-0 space-y-2" data-testid="dash-cash-weeks">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="font-semibold">{t('weeksTitle')}</p>
        <ScopeTag label={t('scope.w12')} />
        {company && <ScopeTag label={t('scope.company')} />}
        <Link
          href={`/accounting/cashflow?from=${w.w12Start}&to=${w.today}`}
          className="ml-auto shrink-0 text-xs font-semibold text-brand-700"
        >
          {t('cashLink')} →
        </Link>
      </div>
      <Legend
        items={[
          { key: 'in', label: t('sInflow') },
          { key: 'out', label: t('sOutflow') },
        ]}
      />
      <MirrorColumns
        bands={keys.map((key, i) => ({ key, label: dayLabel(names, key), partial: i === last }))}
        inflow={inflow}
        outflow={outflow}
        top={top}
        ticks={ticks}
        tips={tips}
        labelled={labelled}
        netLabel={done >= 0 ? { index: done, text: `${(net[done] ?? 0) > 0 ? '+' : ''}${compactUsd(net[done] ?? 0)}` } : undefined}
        testid="dash-cash-weeks-chart"
      />
      {done >= 0 && (
        <p className="text-xs text-ink-700" data-testid="dash-cash-weeks-last">
          {t('weeksLast', {
            week: dayLabel(names, keys[done] ?? ''),
            in: usd(inflow[done] ?? 0),
            out: usd(outflow[done] ?? 0),
            net: signedUsd(net[done] ?? 0),
          })}
        </p>
      )}
      <p className="text-2xs text-ink-500">{t('weeksNote')}</p>
      <TableTwin
        summary={t('table')}
        testid="dash-cash-weeks-table"
        head={['', t('sInflow'), t('sOutflow'), t('sCashNet')]}
        rows={keys.map((_, i) => [
          heading(i),
          usd(inflow[i] ?? 0),
          usd(outflow[i] ?? 0),
          <span key="n" className={(net[i] ?? 0) < 0 ? 'text-bad' : ''}>
            {signedUsd(net[i] ?? 0)}
          </span>,
        ])}
      />
    </div>
  );
}

/**
 * «Mijozlar qarzi — yoshi bo'yicha»: the receivable's four ages. The header is
 * the sum of ITS OWN buckets (judge O8): the ledger accepts a row dated
 * tomorrow, which the Balans's receivable counts and an aging «as of today»
 * cannot place — so the difference is named in a sentence, the receivables
 * page's own (`futureDatedEntries`), rather than printed as one figure twice
 * that disagrees with its own bar.
 */
export async function AgingCard({ company }: { sight: CompanyMoneySight; company: boolean }) {
  const t = await getTranslations('dashboard');
  const ta = await getTranslations('accounting');
  const [aging, balance, future] = await Promise.all([loadAging(), loadBalanceParts(), loadFutureDated()]);
  const sum = agingTotals(aging);
  const ageKeys = ['days0', 'days30', 'days60', 'days90'] as const;
  const ageSeries = ['ord1', 'ord2', 'ord3', 'ord4'] as const;
  // With nothing dated ahead, the two figures must agree to the cent; a gap
  // left over is a rule the two reports stopped sharing.
  const differs = future.count === 0 && Math.abs(sum.balance - balance.receivableUsd) > 0.01;

  return (
    <div className="card min-w-0 space-y-2" data-testid="dash-aging">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="font-semibold">{t('agingTitle')}</p>
        <ScopeTag label={company ? t('scope.company') : t('scope.now')} />
        <Link href="/accounting/receivables" className="ml-auto shrink-0 text-xs font-semibold text-brand-700">
          {ta('receivables')} →
        </Link>
      </div>
      <p>
        <span className="font-mono text-xl font-bold tabular-nums" data-value={usd(sum.balance)} data-testid="dash-aging-total">
          {usd(sum.balance)}
        </span>{' '}
        <span className="text-xs text-ink-500">{t('debtors', { n: aging.length })}</span>
      </p>
      <StackBar
        testid="dash-aging-bar"
        parts={sum.buckets.map((value, i) => ({
          key: ageSeries[i] ?? 'ord4',
          value,
          tip: tipText(ta(ageKeys[i] ?? 'days90'), [[usd(value), '']]),
        }))}
      />
      <ul className="grid grid-cols-1 gap-x-3 gap-y-1 text-2xs sm:grid-cols-2">
        {sum.buckets.map((value, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-sm ${SERIES_BG[ageSeries[i] ?? 'ord4']}`} />
            <span className="min-w-0 flex-1 truncate text-ink-500">{ta(ageKeys[i] ?? 'days90')}</span>
            <span
              className={`whitespace-nowrap font-mono tabular-nums ${
                i === 3 && value > 0.5 ? 'font-semibold text-bad' : i === 2 && value > 0.5 ? 'text-warn' : ''
              }`}
            >
              {compactUsd(value)}
              {sum.balance > 0 && <span className="text-ink-500"> · {pct((value / sum.balance) * 100)}</span>}
            </span>
          </li>
        ))}
      </ul>
      {future.count > 0 && (
        <p className="text-2xs text-warn" data-testid="dash-aging-future">
          ⚠ {t('agingFuture', { count: future.count, usd: usd(future.usd) })}
        </p>
      )}
      {differs && <p className="text-2xs text-warn">⚠ {t('agingDiffers')}</p>}
    </div>
  );
}

function TripStat({ label, value, tone = '' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-surface-sunken px-1.5 py-1.5">
      <dt className="truncate text-2xs text-ink-500">{label}</dt>
      <dd className={`whitespace-nowrap font-mono text-sm font-bold tabular-nums ${tone}`}>{value}</dd>
    </div>
  );
}
