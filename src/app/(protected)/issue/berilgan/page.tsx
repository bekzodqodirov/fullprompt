import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { calendarDay, OFFICE_TZ, tashkentDay } from '@/modules/platform/time/tashkent';
import { BackLink } from '@/components/back-link';
import { EmptyState } from '@/components/ui/page';
import { LotNameText } from '@/components/lot-goods-name';
import { TruckName } from '@/components/truck-name';
import { mayReadHandoverAct } from '@/modules/wms/issue/act-door';
import { HANDED_CAP, handedOver, type HandedAsk } from '@/modules/wms/issue/returns';
import { issuingWarehousesOf } from '@/modules/wms/warehouses/issuing';
import { ReturnForm } from './return-form';

/**
 * «Berilganlar» (docs/YUK-BERISH.md §4, his 5a): what left this counter on a
 * day, who took it, and «Qaytarish» — the same day by the keeper, afterwards
 * by the admin. `?h=` opens one handover, `?q=` searches every day.
 *
 * The door is the counter's own (`scan.issue` at an issuing warehouse in the
 * person's scope); a warehouse out of the address that is not on that list is
 * not read at all (#514).
 */
export default async function HandedOverPage({
  searchParams,
}: {
  searchParams: Promise<{ wh?: string; kun?: string; q?: string; h?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('scan.issue')) redirect('/');
  const t = await getTranslations('issue');
  const th = await getTranslations('issue.handed');
  const format = await getFormatter();
  const params = await searchParams;
  const whs = await issuingWarehousesOf(actor);
  const wh = whs.find((w) => w.id === params.wh) ?? whs[0];
  if (!wh) {
    return (
      <div className="mx-auto max-w-lg md:max-w-3xl">
        <EmptyState icon="handshake" title={t('noIssuingWarehouse')} />
      </div>
    );
  }
  const today = tashkentDay();
  const day = calendarDay(params.kun) ?? today;
  const query = (params.q ?? '').trim().slice(0, 80);
  const ask: HandedAsk = isUuidShaped(params.h) ? { handoverId: params.h } : query ? { query } : { day };
  const rows = await handedOver(wh.id, ask, actor);
  const time = (iso: string) =>
    format.dateTime(new Date(iso), { timeZone: OFFICE_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="mx-auto max-w-lg space-y-3 pb-6 md:max-w-3xl">
      <BackLink href="/issue" label={t('title')} />
      <h1 className="text-xl font-bold">🕘 {th('title')}</h1>
      <form method="get" className="flex flex-wrap items-end gap-2" data-testid="handed-filter">
        {whs.length > 1 && (
          <label className="w-28">
            <span className="label">{t('warehouse')}</span>
            <select name="wh" defaultValue={wh.id} className="input">
              {whs.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code}
                </option>
              ))}
            </select>
          </label>
        )}
        {whs.length === 1 && <input type="hidden" name="wh" value={wh.id} />}
        <label className="w-40">
          <span className="label">{th('day')}</span>
          <input type="date" name="kun" defaultValue={day} max={today} className="input" />
        </label>
        <label className="min-w-40 flex-1">
          <span className="label">{th('search')}</span>
          <input type="search" name="q" defaultValue={query} className="input" placeholder={th('searchHint')} />
        </label>
        <button type="submit" className="btn-secondary">
          {th('show')}
        </button>
      </form>

      {rows.length === 0 ? (
        <p className="card text-sm text-ink-500" data-testid="handed-empty">
          {query ? t('notFound', { q: query }) : th('none')}
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="card space-y-2 text-sm" data-testid="handed-row">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-lg font-extrabold text-brand-700">{row.clientCode}</span>
                <span className="min-w-0 flex-1 truncate text-ink-700">{row.clientName}</span>
                <span className="shrink-0 font-bold">{t('boxesN', { n: row.boxes - row.returned })}</span>
              </div>
              <p className="text-ink-700">
                {time(row.createdAt)} · {th('took', { name: row.personName })} · {th('gave', { name: row.byName })}
              </p>
              {row.returns.map((back) => (
                <p key={back.at} className="break-words font-semibold text-warn" data-testid="handed-returned">
                  ↩️ {th('returned', { n: back.boxes, name: back.byName ?? '—', time: time(back.at), reason: back.reason })}
                </p>
              ))}
              <ul className="space-y-1 border-t border-line pt-2">
                {row.lines.map((line) => (
                  <li key={line.key} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono font-bold">
                      {row.clientCode}-{line.letter ?? ''}
                    </span>
                    <LotNameText className="min-w-0 text-ink-700" text={line.ru ?? line.zh} />
                    {line.truck && <TruckName code={line.truck.code} plate={line.truck.plate} className="text-ink-500" />}
                    <span className="ml-auto shrink-0">{t('boxesN', { n: line.issued - line.returned })}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-start gap-2">
                {mayReadHandoverAct(actor, wh.id) && row.boxes > row.returned && (
                  <a
                    href={`/api/handovers/${row.id}/act`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary btn-sm"
                  >
                    🖨 {t('act')}
                  </a>
                )}
                {row.lines.some((line) => line.standing > 0) &&
                  (row.right ? (
                    <ReturnForm
                      // The numbers it was drawn for: after a return the box starts over.
                      key={row.lines.map((line) => line.standing).join('|')}
                      handoverId={row.id}
                      open={'handoverId' in ask}
                      lines={row.lines
                        .filter((line) => line.standing > 0)
                        .map((line) => ({
                          key: line.key,
                          lotId: line.lotId,
                          truckId: line.truckId,
                          label: `${row.clientCode}-${line.letter ?? ''}`,
                          name: line.ru ?? line.zh,
                          standing: line.standing,
                        }))}
                    />
                  ) : (
                    <p className="self-center text-xs text-ink-500" data-testid="handed-admin-only">
                      {th('adminOnly')}
                    </p>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {'query' in ask && rows.length === HANDED_CAP && (
        <p className="text-xs text-ink-500">{th('cap', { n: HANDED_CAP })}</p>
      )}
      <Link href="/issue" className="btn-secondary w-full">
        ← {t('title')}
      </Link>
    </div>
  );
}
