import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { isServerBehind } from '@/modules/platform/db/errors';
import { logger } from '@/modules/platform/logger';
import { readPeriod } from '@/modules/wms/crm/analytics';
import { listAccounts, listCategories } from '@/modules/wms/accounting/service';
import { getSetting } from '@/modules/platform/settings/service';
import { mayApproveBelowFloor, upsaleScopeFor } from '@/modules/wms/calc/upsale-scope';
import {
  bySeller,
  earnedOf,
  pendingBelowFloor,
  shareShownOf,
  upsaleRows,
  upsaleSources,
  UPSALE_CAP,
  type UpsaleRow,
  type UpsaleSource,
} from '@/modules/wms/calc/upsale-service';
import { PageHeader } from '@/components/ui/page';
import { hrefWith } from '@/components/list/board-filter';
import { CategoryForm, PayForm, ReleaseButton } from './pay-form';
import { SourceBlock } from './source-block';
import { receiptsReadableBy } from '@/modules/wms/receipts/read-door';
import { canWriteDeal } from '@/modules/wms/deals/service';
import { hintOf, STATE_CLASS, stateKeyOf } from './state-words';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { db } from '@/modules/platform/db/client';
import { stampedCargo, type StampedCargo } from '@/modules/wms/staff/cargo';
import { KPI_LOAD } from '@/modules/wms/ftl/sql';
import { ftlReady } from '@/modules/wms/ftl/service';
import { seatLeftOut } from '@/modules/wms/staff/seat-mode';
import { maySeeStaffMoney } from '@/modules/wms/staff/door';
import { mayOpenClientLedger } from '@/modules/wms/finance/scope';

/**
 * «Sotuvchi ulushi» — what a seller earns, and the accountant's Friday.
 *
 * Two shapes from one query, not two queries: below `md` a list, from `md` a
 * table. A nine-column table is what round 83 already had to rebuild as a
 * list, and a row wider than a 360 px viewport rescales the WHOLE page (#400)
 * on the screen the sellers actually carry.
 *
 * Law 4 decides who reads what, in one place: the owner and the accountant
 * see everyone, a seller sees their own, and the VED — who computed the floor
 * — sees none of it at all and is not queried.
 *
 * The chips' colours and words and the «why it waits» hint live in
 * `state-words.ts` (pure, so the words are checked against all four bundles).
 */
export default async function UpsalePage({
  searchParams,
}: {
  searchParams: Promise<{ dan?: string; gacha?: string; hodim?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const scope = upsaleScopeFor(actor);
  // Law 4. Not filtered — not reachable.
  if (scope === 'none') redirect('/');

  const params = await searchParams;
  const period = readPeriod(params);
  const t = await getTranslations('upsale');
  const format = await getFormatter();

  let rows: UpsaleRow[] = [];
  let truncated = false;
  let sources = new Map<string, UpsaleSource>();
  let openReceipts = new Set<string>();
  let pending: Awaited<ReturnType<typeof pendingBelowFloor>> = [];
  let cargo: StampedCargo[] = [];
  let ftlBySeller = new Map<string, StampedCargo>();
  let accounts: Awaited<ReturnType<typeof listAccounts>> = [];
  let categories: Awaited<ReturnType<typeof listCategories>> = [];
  let categoryId = '';
  let behind = false;
  try {
    const res = await upsaleRows(scope, actor.id, {
      from: period.dan,
      to: period.gacha,
      sellerId: params.hodim,
      walk: 'fifo',
    });
    rows = res.rows;
    truncated = res.truncated;
    sources = await upsaleSources(rows);
    openReceipts = await receiptsReadableBy(
      actor,
      [...sources.values()].flatMap((s) => s.receipts),
    );
    // The seller's cargo is the RECEIPT's seller stamp now, the KPI's one
    // reader (0117) — the deal-owner attribution this block had (#1047/#1055)
    // is overturned by his 1a: «the client card's seller», on the day the
    // cargo was received (2a). A forged `?hodim` narrows nothing it may not
    // see: the own scope ignores it, and the all scope only filters.
    // The block is «Olib kelgan yuk (KPI)», so it reads the KPI's cargo —
    // LTL — with the FTL beside it (0135). The upsale money above is
    // untouched by the mode (his 5a).
    const cargoScope = scope === 'own' ? ({ kind: 'own', userId: actor.id } as const) : ({ kind: 'all' } as const);
    // One migration behind (0135) nothing is FTL: all cargo is the KPI's and
    // the FTL beside it is empty — the payer lists and the approvals below
    // need nothing new and must not vanish with it.
    const ftlOn = await ftlReady();
    const [ltlCargo, ftlCargo] = await Promise.all([
      stampedCargo(db, period, cargoScope, ftlOn ? KPI_LOAD : 'all'),
      ftlOn ? stampedCargo(db, period, cargoScope, 'ftl') : Promise.resolve([]),
    ]);
    // The company's own seat is nobody's KPI (seat-mode.ts, his 31 c).
    const leftOut = await seatLeftOut();
    const keep = (row: { sellerId: string }) => !leftOut.includes(row.sellerId) && (scope === 'own' || !params.hodim || row.sellerId === params.hodim);
    cargo = ltlCargo.filter(keep);
    ftlBySeller = new Map(ftlCargo.filter(keep).map((row) => [row.sellerId, row]));
    // A seller who brought only FTL still gets his row (0 LTL, his FTL beside it).
    for (const row of ftlCargo.filter(keep)) {
      if (!cargo.some((c) => c.sellerId === row.sellerId)) {
        cargo.push({ ...row, receipts: 0, m3: 0, kg: 0, unmeasured: [] });
      }
    }
    if (mayApproveBelowFloor(actor)) pending = await pendingBelowFloor();
    if (actor.permissions.has('finance.expenses') && scope === 'all') {
      // The payer's two questions: out of which till, and under which cost
      // type. The second is a setting with no picker anywhere else, so it is
      // asked here — see `CategoryForm`.
      [accounts, categories, categoryId] = await Promise.all([
        listAccounts(),
        listCategories(),
        getSetting('upsale_expense_category_id').then((v) => String(v ?? '').trim()),
      ]);
    }
  } catch (err) {
    // 0088's columns. This screen must say a sentence on deploy morning, not
    // show a digest (#472-475).
    if (!isServerBehind(err)) throw err;
    logger.error({ err }, '[upsale] server behind');
    behind = true;
  }

  const money = (n: number) => `$${n.toFixed(2)}`;
  const totals = {
    earned: Math.round(rows.reduce((s, r) => s + earnedOf(r), 0) * 100) / 100,
    paid: Math.round(rows.filter((r) => r.state === 'paid').reduce((s, r) => s + (r.paidUsd ?? 0), 0) * 100) / 100,
    waiting:
      Math.round(rows.filter((r) => r.state !== 'paid').reduce((s, r) => s + r.payableUsd, 0) * 100) / 100,
  };
  // A job whose arrived cargo is already paid for moves nothing (4b).
  const payable = rows.filter((r) => r.state === 'payable' && r.payableUsd > 0.009);
  const mayOpenDeal = canWriteDeal(actor.permissions);
  const sourceBlock = (r: UpsaleRow) => (
    <SourceBlock source={sources.get(r.entityId) ?? null} dealId={r.entityId} mayOpenDeal={mayOpenDeal} openReceipts={openReceipts} />
  );
  // How the share was made: the whole upsale on the arrived cargo × the
  // seller's percent. Not on a paid row — its percent was that day's.
  const shareLine = (r: UpsaleRow) =>
    r.state === 'paid' || r.cargoReceipts === 0
      ? null
      : t('shareOf', { gross: money(r.grossUsd), pct: r.sharePct, share: money(r.upsaleUsd) });
  // «Kelishilgan … · kelgan yuk …» (4b): the share is the promise scaled by
  // the cargo that arrived, so both are said beside it.
  const cargoLine = (r: UpsaleRow) =>
    r.cargoReceipts > 0
      ? t('onCargo', { promised: money(r.promisedUsd), m3: r.cargoM3.toFixed(2), kg: Math.round(r.cargoKg) })
      : t('promisedOnly', { promised: money(r.promisedUsd) });
  const current = { dan: period.dan, gacha: period.gacha, hodim: params.hodim ?? '' };
  // Rule 10 (round 91): a client's money is named only to whom that client's
  // LEDGER already opens — the one rule (finance/scope.ts), never restated
  // here (#513): a reader who may not open /finance/<client> reads no sum of
  // that client's money in a hint either.
  const seesMoney = (r: UpsaleRow) => mayOpenClientLedger(actor, { salesManagerId: r.clientManagerId });
  const hintText = (r: UpsaleRow) => {
    const hint = hintOf(r, { seesMoney: seesMoney(r), money });
    return hint ? t(hint.key, hint.values) : null;
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader icon="wallet" title={t('title')} />

      {behind ? (
        <p className="chip chip-warn" data-testid="upsale-behind">
          {t('none')}
        </p>
      ) : null}

      {/* The walk ran out of its budget for some jobs (3a): said once, above
          the list — those rows carry their own chip and are never ticked. */}
      {rows.some((r) => r.state === 'not_computed') ? (
        <p className="card !p-3 text-sm text-warn" data-testid="upsale-not-computed">
          ⚠ {t('notComputedPage')}
        </p>
      ) : null}

      {/* One GET form, so the period is in the address bar and a found answer
          is a link (#514: every value validated on the way back in). */}
      <form className="card flex flex-wrap items-end gap-2 !p-3" data-testid="upsale-period">
        <label className="text-2xs">
          <span className="label">{t('periodByOffer')}</span>
          <input type="date" name="dan" className="input input-sm !w-36" defaultValue={period.dan} />
        </label>
        <label className="text-2xs">
          <span className="label">—</span>
          <input type="date" name="gacha" className="input input-sm !w-36" defaultValue={period.gacha} />
        </label>
        {params.hodim ? <input type="hidden" name="hodim" value={params.hodim} /> : null}
        <button type="submit" className="btn-secondary">
          {t('title')}
        </button>
        {/* Which clock (audit A30): an offer made in September and paid in
            October is «To'langan» on September here and in October's P&L —
            both right, and unexplained they read as a contradiction. */}
        <p className="w-full text-2xs text-ink-500">{t('periodHint')}</p>
        {/* The rule, said once (his 3a): which money opens a share. */}
        <p className="w-full text-2xs text-ink-500" data-testid="upsale-rule">
          {t('shareRule')} {t('paidRule')}
        </p>
      </form>

      <div className="grid grid-cols-3 gap-2" data-testid="upsale-scoreboard">
        {(
          [
            ['earned', totals.earned],
            ['waiting', totals.waiting],
            ['paid', totals.paid],
          ] as const
        ).map(([key, value]) => (
          <div key={key} className="card !p-3">
            <p className="text-2xs uppercase text-ink-500">{t(key)}</p>
            <p className="font-mono text-lg font-bold tabular-nums">{money(value)}</p>
          </div>
        ))}
      </div>

      {/* The cargo each seller brought (his 1a/2a/5b): the receipt's seller
          stamp, by the day the cargo was RECEIVED — a different clock from
          the offers above, said in the heading. The KPI itself (the table,
          the paid part, the payout) lives on /hodimlar. */}
      {cargo.length > 0 ? (
        <section className="card !p-3" data-testid="upsale-cargo-kpi">
          <p className="text-2xs uppercase text-ink-500">{t('cargoKpi')}</p>
          <p className="text-2xs text-ink-500">{t('cargoKpiHint')}</p>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-2xs uppercase text-ink-500">
                <th className="py-1 pr-2">{t('seller')}</th>
                <th className="py-1 pr-2 text-right">{t('cargoReceipts')}</th>
                <th className="py-1 pr-2 text-right">m³</th>
                <th className="py-1 pr-2 text-right">kg</th>
                <th className="py-1 text-right">{t('cargoFtl')}</th>
              </tr>
            </thead>
            <tbody>
              {cargo.map((c) => (
                <tr key={c.sellerId} className="border-b border-line/60">
                  <td className="py-1 pr-2">
                    {/* /hodimlar is the payroll door (`maySeeStaffMoney`), not the
                        upsale's — a link its page would bounce is not drawn. */}
                    {scope === 'all' && maySeeStaffMoney(actor.permissions) ? (
                      <Link href={`/hodimlar?hodim=${c.sellerId}`} className="underline">
                        {c.sellerName ?? '—'}
                      </Link>
                    ) : (
                      c.sellerName ?? '—'
                    )}
                  </td>
                  <td className="py-1 pr-2 text-right font-mono tabular-nums">{c.receipts}</td>
                  <td className="py-1 pr-2 text-right font-mono font-semibold tabular-nums">
                    <Link
                      href={`/upsale/yuklar?hodim=${c.sellerId}&dan=${period.dan}&gacha=${period.gacha}`}
                      className="text-brand-700 underline"
                      data-testid="upsale-cargo-link"
                    >
                      {c.m3.toFixed(2)}
                    </Link>
                  </td>
                  <td className="py-1 pr-2 text-right font-mono tabular-nums">{Math.round(c.kg)}</td>
                  <td className="py-1 text-right font-mono tabular-nums text-ink-500">
                    {ftlBySeller.get(c.sellerId) ? `${ftlBySeller.get(c.sellerId)!.m3.toFixed(2)} m³` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {pending.length > 0 ? (
        <section className="card !p-3" data-testid="upsale-pending">
          <p className="text-2xs uppercase text-ink-500">{t('pending')}</p>
          <ul className="mt-1 space-y-2">
            {pending.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-mono font-semibold tabular-nums">
                  {money(Number(o.clientPriceUsd))}
                </span>
                <span className="text-2xs text-ink-500">
                  {t('reason')}: {o.belowFloorReason ?? '—'}
                </span>
                <span className="text-2xs text-ink-500">
                  {format.dateTime(o.offeredAt, { dateStyle: 'short' })}
                </span>
                <ReleaseButton offerId={o.id} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {categories.length > 0 ? (
        <CategoryForm
          categories={categories.map((c) => ({ id: c.id, name: c.name }))}
          current={categoryId}
          mayChoose={actor.permissions.has('admin.settings.manage')}
        />
      ) : null}

      {accounts.length > 0 && payable.length > 0 ? (
        <details className="card !p-0" data-testid="upsale-pay-fold">
          <summary className="cursor-pointer p-3 text-sm font-bold text-ink-700">
            {t('payTitle')}
            <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-xs font-semibold text-brand-700">
              {payable.length} · $
              {(Math.round(payable.reduce((s, r) => s + r.payableUsd, 0) * 100) / 100).toFixed(2)}
            </span>
          </summary>
          <div className="px-3 pb-3">
        <PayForm
          rows={payable.map((r) => ({
            offerId: r.offerId,
            sellerId: r.sellerId,
            sellerName: r.sellerName,
            clientCode: r.clientCode,
            clientName: r.clientName,
            // What the press will pay: the remaining amount, so the form's
            // own total is the figure the server derives (audit A1).
            upsaleUsd: r.payableUsd,
            offeredAt: r.offeredAt.toISOString(),
          }))}
          accounts={accounts.map((a) => ({ id: a.id, name: a.name, currency: a.currency }))}
          today={tashkentDay()}
        />
          </div>
        </details>
      ) : null}

      {scope === 'all' && rows.length > 0 ? (
        <section className="card !p-3" data-testid="upsale-sellers">
          <ul className="space-y-1">
            {bySeller(rows).map((s) => (
              <li key={s.sellerId} className="flex flex-wrap items-baseline gap-2 text-sm">
                <Link
                  className="font-semibold text-brand-700"
                  href={hrefWith(current, { hodim: s.sellerId })}
                  data-testid="upsale-seller-link"
                >
                  {s.sellerName ?? '—'}
                </Link>
                <span className="font-mono font-semibold tabular-nums text-ink-900">
                  {money(s.earnedUsd)}
                </span>
                <span className="text-2xs text-ink-500">
                  {s.jobs} {t('jobs')} · {t('paid')} {money(s.paidUsd)} · {t('waiting')}{' '}
                  {money(s.waitingUsd)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {rows.length === 0 ? (
        <p className="text-sm text-ink-500" data-testid="upsale-none">
          {t('none')}
        </p>
      ) : (
        <>
          {/* The phone shape. A nine-column table at 360 px rescales the whole
              page, and this is the screen a seller reads their own pay on. */}
          <ul className="space-y-2 md:hidden" data-testid="upsale-list">
            {rows.map((r) => (
              <li key={r.offerId} className="card !p-3" data-testid="upsale-row" data-offer={r.offerId}>
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-base font-bold tabular-nums">
                    {money(shareShownOf(r))}
                  </span>
                  <span className={STATE_CLASS[r.state]} data-testid="upsale-state" data-state={r.state}>
                    {t(stateKeyOf(r))}
                  </span>
                  <span className="text-2xs text-ink-500">
                    {format.dateTime(r.offeredAt, { dateStyle: 'short' })}
                  </span>
                </div>
                {shareLine(r) ? (
                  <p className="text-2xs text-ink-600" data-testid="upsale-share-line">
                    {shareLine(r)}
                  </p>
                ) : null}
                <p className="text-2xs text-ink-600" data-testid="upsale-cargo">
                  {cargoLine(r)}
                </p>
                {hintText(r) ? (
                  <p className="text-2xs text-ink-500" data-testid="upsale-fifo-hint">
                    {hintText(r)}
                  </p>
                ) : null}
                {/* Why the commission waits (0105): neutral words, both scopes —
                    the amount is on the seller's own client's ledger already. */}
                {r.compensatedUsd > 0.009 && (
                  <p className="text-2xs text-warn" data-testid="upsale-compensated">
                    {t('compensated', { amount: money(r.compensatedUsd) })}
                  </p>
                )}
                <p className="text-2xs text-ink-600">
                  {r.clientCode ?? ''} {r.clientName ?? ''}
                  {scope === 'all' ? ` · ${r.sellerName ?? '—'}` : ''}
                </p>
                {sourceBlock(r)}
                {/* «Tannarx korinmasin sotuvchiga» (owner, 2026-08-25): the
                    floor prints only where law 4 already shows costs. The
                    seller keeps their price and their share — the two
                    figures that are THEIRS. */}
                <p className="text-2xs text-ink-500">
                  {t('clientPrice')} {money(r.clientPriceUsd)}
                  {scope === 'all' ? ` · ${t('floor')} ${money(r.floorUsd)}` : ''}
                </p>
              </li>
            ))}
          </ul>

          <div className="hidden md:block">
            <div className="table-wrap overflow-x-auto">
              <table className="w-full text-sm" data-testid="upsale-table">
                <thead>
                  <tr className="border-b border-line text-left text-2xs uppercase text-ink-500">
                    <th className="p-2">{t('when')}</th>
                    {scope === 'all' ? <th className="p-2">{t('seller')}</th> : null}
                    <th className="p-2">{t('client')}</th>
                    <th className="p-2 text-right">{t('clientPrice')}</th>
                    {scope === 'all' ? <th className="p-2 text-right">{t('floor')}</th> : null}
                    <th className="p-2 text-right">{t('share')}</th>
                    <th className="p-2">{t('state')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.offerId} className="border-b border-line/60" data-testid="upsale-tr" data-offer={r.offerId}>
                      <td className="p-2 font-mono tabular-nums">
                        {format.dateTime(r.offeredAt, { dateStyle: 'short' })}
                      </td>
                      {scope === 'all' ? <td className="p-2">{r.sellerName ?? '—'}</td> : null}
                      <td className="p-2">
                        {r.clientCode ?? ''} {r.clientName ?? ''}
                        {sourceBlock(r)}
                      </td>
                      <td className="p-2 text-right font-mono tabular-nums">
                        {money(r.clientPriceUsd)}
                      </td>
                      {scope === 'all' ? (
                        <td className="p-2 text-right font-mono tabular-nums">
                          {money(r.floorUsd)}
                        </td>
                      ) : null}
                      <td className="p-2 text-right font-mono font-semibold tabular-nums">
                        {money(shareShownOf(r))}
                        {shareLine(r) ? (
                          <span className="block font-sans text-2xs font-normal text-ink-600">{shareLine(r)}</span>
                        ) : null}
                        <span className="block font-sans text-2xs font-normal text-ink-500">
                          {cargoLine(r)}
                        </span>
                      </td>
                      <td className="p-2">
                        <span className={STATE_CLASS[r.state]} data-testid="upsale-state" data-state={r.state}>
                          {t(stateKeyOf(r))}
                        </span>
                        {hintText(r) ? (
                          <span className="block text-2xs text-ink-500" data-testid="upsale-fifo-hint">
                            {hintText(r)}
                          </span>
                        ) : null}
                        {r.compensatedUsd > 0.009 && (
                          <span className="block text-2xs text-warn">
                            {t('compensated', { amount: money(r.compensatedUsd) })}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {truncated ? (
            <p className="text-2xs text-ink-500" data-testid="upsale-sliced">
              {t('sliced', { n: UPSALE_CAP })}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
