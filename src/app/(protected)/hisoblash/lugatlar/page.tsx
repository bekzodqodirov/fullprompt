import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import {
  listBazas,
  listPriceBook,
  listRates,
} from '@/modules/wms/calc/dictionaries';
import { tariffLists, type TariffZoneView } from '@/modules/wms/calc/tariff-list';
import { listDateLabel } from '@/modules/wms/calc/tariff-rule';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { TariffTable } from '../../admin/tarif/tariff-table';
import { isServerBehind } from '@/modules/platform/db/errors';
import { basisLabel } from '@/modules/wms/calc/basis';
import { logger } from '@/modules/platform/logger';
import { PageHeader, Section } from '@/components/ui/page';
import { listLgotas } from '@/modules/wms/calc/lgota';
import { LgotaPanel } from './lgota-panel';
import { listDocRules } from '@/modules/wms/docrules/service';
import { DocRulePanel } from './doc-rule-panel';
import { BazaForm, PriceBookForm, RatesForm } from './dict-forms';

/**
 * The VED person's own dictionaries — the product baza and the code rates.
 *
 * They live under `/hisoblash` and NOT under `/admin`, and that is a fact
 * about access rather than about tidiness: the section layout gates `/admin`
 * on six permissions, none of which a `ved_manager` holds, so a dictionary
 * put there would be a dictionary its owner cannot open.
 *
 * The freight TARIFF is shown here read-only and edited under `/admin`. It is
 * the list price a VED discount is measured against, so the person giving the
 * discount must not be the person who can move the list.
 */
export default async function CalcDictionariesPage(props: {
  searchParams: Promise<{ kod?: string; baza?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('ved.docs')) redirect('/');

  const t = await getTranslations('calc');
  const tc = await getTranslations('common');
  const tcost = await getTranslations('costing');
  // The VED reads a broken column in the truck panel's words — he cannot fix it, the owner can (judge OWN-3).
  const problemWords = (column: string, p: NonNullable<TariffZoneView['current']>['problem'], from: string) =>
    !p
      ? null
      : p.kind === 'unpriced'
        ? tcost('errFreightUnpriced', { column, date: from })
        : p.kind === 'gap' && p.to === null
          ? tcost('errFreightTop', { column, from: p.from })
          : p.kind === 'gap'
            ? tcost('errFreightGap', { column, from: p.from, to: p.to ?? '' })
            : p.kind === 'overlap'
              ? tcost('errFreightOverlap', { column, at: p.at })
              : tcost('errFreightInvalid', { column });
  // A URL param is a forged post (#514): digits only, or it never reaches SQL.
  const params = await props.searchParams;
  const rawKod = params.kod ?? '';
  const kod = /^\d{1,10}$/.test(rawKod.trim()) ? rawKod.trim() : '';
  // A product name, not a code: bounded and passed as a value, never
  // interpolated — the service does the matching in SQL.
  const bazaQ = (params.baza ?? '').trim().slice(0, 80);

  let bazas: Awaited<ReturnType<typeof listBazas>> = [];
  let rates: Awaited<ReturnType<typeof listRates>> = [];
  let tariff: TariffZoneView[] = [];
  let prices: Awaited<ReturnType<typeof listPriceBook>> = [];
  let docRules: Awaited<ReturnType<typeof listDocRules>> = { rows: [], total: 0, all: 0 };
  let lgotas: Awaited<ReturnType<typeof listLgotas>> = { rows: [], total: 0, unchecked: 0 };
  try {
    [bazas, rates, tariff, prices, lgotas, docRules] = await Promise.all([
      listBazas(bazaQ),
      listRates(kod),
      // The same lists the admin page draws (D7) — the one in force with its date, the ones written ahead — so
      // an old and a new price can no longer look identical here.
      // The known columns, and a mistyped one an open calculation is still priced on (review MONEY-4): the VED
      // sees that job's freight from it, so the copy shows it too, marked.
      tariffLists(tashkentDay()).then((r) => r.zones.filter((z) => z.known || z.openJobs.length > 0)),
      listPriceBook(),
      listLgotas(kod),
      listDocRules(kod),
    ]);
  } catch (err) {
    if (!isServerBehind(err)) throw err;
    logger.error({ err }, '[calc] dictionaries: server behind');
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        icon="clipboard"
        title={t('dictTitle')}
        back={{ href: '/hisoblash', label: t('queueTitle') }}
      />

      <Section title={t('dictBaza')}>
        <div className="card !p-3" data-testid="dict-baza">
          <BazaForm />
          {/* The rates table has been searchable by CODE since round 68 and
              this one had no filter at all — so past a screenful the only way
              to find a product was the browser's own Ctrl+F. */}
          <form className="mt-2 flex flex-wrap items-end gap-2" method="get">
            <label className="text-2xs">
              <span className="label">{t('bazaSearch')}</span>
              <input
                className="input input-sm !w-56"
                data-testid="dict-baza-search"
                defaultValue={bazaQ}
                name="baza"
              />
            </label>
            <button className="btn" type="submit">
              🔍
            </button>
            {bazaQ ? (
              <Link className="btn-ghost" href="/hisoblash/lugatlar" data-testid="dict-baza-clear">
                {tc('cancel')}
              </Link>
            ) : null}
          </form>
          <div className="table-wrap mt-2 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-2xs uppercase text-ink-500">
                  <th className="p-2">{t('product')}</th>
                  <th className="p-2">TNVED</th>
                  <th className="p-2 text-right">{t('baza')}</th>
                  <th className="p-2">{t('basis')}</th>
                  <th className="p-2">{t('effectiveDate')}</th>
                </tr>
              </thead>
              <tbody>
                {bazas.map((row) => (
                  <tr key={row.id} className="border-b border-line/60" data-testid="dict-baza-row">
                    <td className="p-2">
                      {row.label}
                      {/* «har 3 oyda ko'rib chiqish» — a warning, never a refusal. */}
                      {row.stale ? <span className="ml-1 chip chip-warn">{t('stale')}</span> : null}
                      {row.future ? <span className="ml-1 chip chip-neutral">{t('future')}</span> : null}
                    </td>
                    <td className="p-2 font-mono tabular-nums">{row.tnvedCode ?? '—'}</td>
                    <td className="p-2 text-right font-mono tabular-nums">${row.bazaUsd}</td>
                    <td className="p-2">{basisLabel(row.basis, t('perUnit'))}</td>
                    <td className="p-2 font-mono tabular-nums">{row.effectiveDate}</td>
                  </tr>
                ))}
                {bazas.length === 0 ? (
                  <tr>
                    <td className="p-2 text-2xs text-ink-500" colSpan={5}>
                      {bazaQ ? t('bazaSearchNone', { q: bazaQ }) : '—'}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      <Section title={t('dictRates')}>
        <div className="card !p-3" data-testid="dict-rates">
          <RatesForm />
          {/* The whole PP-3818 book lives underneath (1,853 seeded rows) and
              rendering it all is /stock's DOM crush — so bare, the table
              shows only the VED's own rows, and a typed code searches the
              book both ways: the heading AND its carved-out exceptions. */}
          <form className="mt-2 flex flex-wrap items-end gap-2" method="get">
            <label className="text-2xs">
              <span className="label">{t('rateSearch')}</span>
              <input
                className="input input-sm !w-40 font-mono tabular-nums"
                data-testid="dict-rate-search"
                defaultValue={kod}
                inputMode="numeric"
                name="kod"
              />
            </label>
            <button className="btn" type="submit">
              🔍
            </button>
          </form>
          {!kod ? <p className="mt-1 text-2xs text-ink-500">{t('rateSearchHint')}</p> : null}
          <div className="table-wrap mt-2 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-2xs uppercase text-ink-500">
                  <th className="p-2">TNVED</th>
                  <th className="p-2 text-right">{t('duty')}</th>
                  <th className="p-2 text-right">{t('vat')} %</th>
                  <th className="p-2">{t('effectiveDate')}</th>
                </tr>
              </thead>
              <tbody>
                {rates.map((row) => (
                  <tr key={row.id} className="border-b border-line/60" data-testid="dict-rate-row">
                    <td className="p-2 font-mono tabular-nums">
                      {row.tnvedCode}
                      {row.future ? <span className="ml-1 chip chip-neutral">{t('future')}</span> : null}
                      {row.source === 'pp3818' ? (
                        <span className="ml-1 chip chip-neutral">PQ-3818</span>
                      ) : null}
                    </td>
                    {/* A MAX row read as its percentage alone loses the floor,
                        so the cell prints the whole law: «20% / min 3 $/dona». */}
                    <td className="p-2 text-right font-mono tabular-nums">
                      {row.dutyMode === 'advalor'
                        ? `${row.dutyPct}%`
                        : row.dutyMode === 'specific'
                          ? `${row.dutySpecific} $/${row.dutyUnit}`
                          : row.dutyMode === 'max'
                            ? `${row.dutyPct}% / min ${row.dutySpecific} $/${row.dutyUnit}`
                            : `${row.dutyPct}% + ${row.dutySpecific} $/${row.dutyUnit}`}
                    </td>
                    <td className="p-2 text-right font-mono tabular-nums">{row.vatPct}</td>
                    <td className="p-2 font-mono tabular-nums">{row.effectiveDate}</td>
                  </tr>
                ))}
                {rates.length === 0 ? (
                  <tr>
                    <td className="p-2 text-ink-500" colSpan={5}>
                      —
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      <Section title={t('lgota.dictTitle')}>
        <LgotaPanel {...lgotas} kod={kod} />
      </Section>

      <Section title={(await getTranslations('docRules'))('dictTitle')}>
        <DocRulePanel {...docRules} kod={kod} />
      </Section>

      {/* The price book. It sits between the rates and the tariff on purpose:
          the two above it are what a shipment COSTS, this one is what it has
          been SOLD for, and the tariff below is the list price a discount is
          measured against. */}
      <Section title={t('dictPrice')}>
        <div className="card !p-3" data-testid="dict-price">
          <PriceBookForm />
          <div className="table-wrap mt-2 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-2xs uppercase text-ink-500">
                  <th className="p-2">TNVED</th>
                  <th className="p-2">{t('product')}</th>
                  <th className="p-2 text-right">{t('price')}</th>
                  <th className="p-2">{t('priceUnit')}</th>
                  <th className="p-2">{t('effectiveDate')}</th>
                </tr>
              </thead>
              <tbody>
                {prices.map((row) => (
                  <tr key={row.id} className="border-b border-line/60" data-testid="dict-price-row">
                    <td className="p-2 font-mono tabular-nums">{row.tnvedCode}</td>
                    <td className="p-2">
                      {row.label}
                      {row.stale ? <span className="ml-1 chip chip-warn">{t('stale')}</span> : null}
                      {row.future ? <span className="ml-1 chip chip-neutral">{t('future')}</span> : null}
                    </td>
                    <td className="p-2 text-right font-mono tabular-nums">${row.priceUsd}</td>
                    <td className="p-2">{row.unit === 'kg' ? t('unitKg') : t('unitM3')}</td>
                    <td className="p-2 font-mono tabular-nums">{row.effectiveDate}</td>
                  </tr>
                ))}
                {prices.length === 0 ? (
                  <tr>
                    <td className="p-2 text-ink-500" colSpan={5}>
                      —
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      <Section title={t('dictTariff')}>
        <div className="card !p-3" data-testid="dict-tariff">
          <p className="text-2xs text-ink-500">{t('tariffReadOnly')}</p>
          <div className="mt-2 space-y-3">
            {tariff.map((z) => (
              <div key={z.zone} className="space-y-1" data-testid={`dict-tariff-${z.zone}`}>
                <p className="min-w-0 text-sm font-semibold">
                  {/* Only a stray NAME breaks anywhere; the words beside it break at spaces (check WRAP-1). */}
                  {t.has(`zones.${z.zone}`) ? (
                    t(`zones.${z.zone}` as 'zones.cn')
                  ) : (
                    <span className="break-all">{z.zone}</span>
                  )}
                  {z.known ? null : (
                    <span className="ml-2 text-xs font-normal text-warn" data-testid={`dict-tariff-stray-${z.zone}`}>
                      ⚠ {t('zoneStray')}
                    </span>
                  )}
                </p>
                {z.follows ? (
                  // A follower (§9): its column is its source's, drawn just above — the one sentence, no table.
                  <p className="min-w-0 break-words text-xs text-ink-700" data-testid={`dict-tariff-follows-${z.zone}`}>
                    {t('tariffFollows', {
                      source: t.has(`zones.${z.follows.zone}`) ? t(`zones.${z.follows.zone}` as 'zones.cn') : z.follows.zone,
                      date: listDateLabel(z.follows.from),
                    })}
                  </p>
                ) : z.current ? (
                  <>
                    <span className="chip chip-good">{t('tariffInForce', { date: listDateLabel(z.current.date) })}</span>
                    {z.current.problem ? (
                      <p className="text-xs text-warn">
                        ⚠{' '}
                        {problemWords(
                          t.has(`zones.${z.zone}`) ? t(`zones.${z.zone}` as 'zones.cn') : z.zone,
                          z.current.problem,
                          z.current.date,
                        )}
                      </p>
                    ) : null}
                    <TariffTable
                      markAt={z.current.problem?.kind === 'overlap' ? z.current.problem.at : null}
                      bands={z.current.bands}
                      labels={{ from: t('minDensity'), to: t('maxDensity'), price: t('price') }}
                      testid={`dict-tariff-current-${z.zone}`}
                    />
                  </>
                ) : (
                  <p className="text-xs text-ink-500">
                    {z.future[0] ? t('tariffNoneUntil', { date: listDateLabel(z.future[0].date) }) : t('tariffNone')}
                  </p>
                )}
                {z.future.map((f) => (
                  <div key={f.date} className="space-y-1 pt-1">
                    <span className="chip chip-neutral">{t('tariffFrom', { date: listDateLabel(f.date) })}</span>
                    {f.problem ? (
                      <p className="text-xs text-warn">
                        ⚠{' '}
                        {problemWords(t.has(`zones.${z.zone}`) ? t(`zones.${z.zone}` as 'zones.cn') : z.zone, f.problem, f.date)}
                      </p>
                    ) : null}
                    <TariffTable
                      markAt={f.problem?.kind === 'overlap' ? f.problem.at : null}
                      bands={f.bands}
                      labels={{ from: t('minDensity'), to: t('maxDensity'), price: t('price') }}
                      testid={`dict-tariff-future-${z.zone}`}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </Section>
    </div>
  );
}
