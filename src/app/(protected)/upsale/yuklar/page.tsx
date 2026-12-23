import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { getFormatter, getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { withoutJit } from '@/modules/platform/db/no-jit';
import { users } from '@/modules/platform/db/schema';
import { logger } from '@/modules/platform/logger';
import { getActor } from '@/modules/platform/rbac/authorize';
import { readPeriod } from '@/modules/wms/crm/analytics';
import { ftlReady } from '@/modules/wms/ftl/service';
import { KPI_LOAD } from '@/modules/wms/ftl/sql';
import { receiptsReadableBy } from '@/modules/wms/receipts/read-door';
import { stampedReceipts, type StampedReceipt } from '@/modules/wms/staff/cargo';
import { maySeeSellerCargo } from '@/modules/wms/staff/door';
import { paidM3ByReceipt } from '@/modules/wms/staff/kpi-paid';
import { PageHeader } from '@/components/ui/page';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The paid part walks the clients' whole ledger — past this the column says so, never «not paid». */
const PAID_BUDGET_MS = 4000;

/**
 * The prixods behind one seller's kub (the owner, 2026-12-22: «hojakbar 100
 * kub 20 tonna … qaysi yuklar bular») — what the KPI line on /hodimlar, the
 * «Olib kelgan yuk» block on /upsale and the profile's «Bu oy» open onto.
 *
 * The rows are the figure's own cartons grouped by prixod, so «Jami» here IS
 * that figure; the KPI's cargo (LTL) and the whole trucks (FTL, no KPI) are
 * two lists for the same reason. `?hodim` is a forged post until proven:
 * `maySeeSellerCargo` — one's own always, a colleague's only where a screen
 * already prints their kub.
 */
export default async function SellerCargoPage({
  searchParams,
}: {
  searchParams: Promise<{ dan?: string; gacha?: string; hodim?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const params = await searchParams;
  const sellerId = params.hodim && UUID.test(params.hodim) ? params.hodim : actor.id;
  if (!maySeeSellerCargo(actor, sellerId)) redirect('/');
  const [seller] = await db.select({ name: users.fullName }).from(users).where(eq(users.id, sellerId));
  if (!seller) notFound();

  const t = await getTranslations('sellerCargo');
  const format = await getFormatter();
  const period = readPeriod(params);

  const ftlOn = await ftlReady();
  const [kpi, ftl, paid] = await Promise.all([
    stampedReceipts(db, period, sellerId, ftlOn ? KPI_LOAD : 'all'),
    ftlOn ? stampedReceipts(db, period, sellerId, 'ftl') : Promise.resolve([]),
    withoutJit((exec) => paidM3ByReceipt(exec, { sellerId, from: period.from, to: period.to }), {
      deadlineMs: PAID_BUDGET_MS,
    }).catch((err) => {
      logger.error({ err }, '[seller-cargo] paid read');
      return null;
    }),
  ]);
  const open = await receiptsReadableBy(
    actor,
    [...kpi, ...ftl].map((r) => ({ id: r.receiptId, warehouseId: r.warehouseId })),
  );

  const paidChip = (r: StampedReceipt) => {
    if (paid === null) return null;
    const m3 = paid.get(r.receiptId) ?? 0;
    if (m3 <= 0) return <span className="chip chip-warn">{t('unpaid')}</span>;
    // A carton is paid or not, so a prixod is whole, part or none; the hair is float dust.
    if (m3 >= r.m3 - 0.001) return <span className="chip chip-good">{t('paid')}</span>;
    return <span className="chip chip-warn">{t('paidPart', { m3: m3.toFixed(2) })}</span>;
  };

  const list = (rows: StampedReceipt[], kind: 'kpi' | 'ftl') => (
    <section className="card space-y-2 !p-3" data-testid={`seller-cargo-${kind}`}>
      <h2 className="section-title">{t(kind)}</h2>
      <p className="font-mono text-sm font-bold tabular-nums" data-testid={`seller-cargo-${kind}-total`}>
        {t('total', {
          n: rows.length,
          m3: rows.reduce((sum, r) => sum + r.m3, 0).toFixed(2),
          kg: Math.round(rows.reduce((sum, r) => sum + r.kg, 0)),
        })}
      </p>
      <ul className="divide-y divide-line/60">
        {rows.map((r) => (
          <li key={r.receiptId} className="space-y-0.5 py-2 text-sm" data-testid="seller-cargo-row">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              {open.has(r.receiptId) ? (
                <Link href={`/receipts/${r.receiptId}`} className="font-mono font-semibold text-brand-700">
                  {r.number ?? '—'}
                </Link>
              ) : (
                <span className="font-mono font-semibold">{r.number ?? '—'}</span>
              )}
              <span className="font-mono font-semibold tabular-nums">
                {r.m3.toFixed(2)} m³ · {Math.round(r.kg)} kg
              </span>
              {kind === 'kpi' ? paidChip(r) : null}
              {r.unmeasured ? <span className="chip chip-warn">⚠ {t('unmeasured')}</span> : null}
            </div>
            <p className="[overflow-wrap:anywhere] text-ink-700">
              <span className="font-mono font-semibold">{r.clientCode}</span> {r.clientName}
              {r.goods ? ` · ${r.goods}` : ''}
            </p>
            <p className="text-2xs text-ink-500">
              {format.dateTime(r.receivedAt, { dateStyle: 'short', timeZone: 'Asia/Tashkent' })} · {r.warehouseCode} ·{' '}
              {t('boxes', { n: r.boxes })}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader icon="box" title={t('title', { name: seller.name })} />
      <form className="card flex flex-wrap items-end gap-2 !p-3" data-testid="seller-cargo-period">
        <label className="text-2xs">
          <span className="label">{t('period')}</span>
          <input type="date" name="dan" className="input input-sm !w-36" defaultValue={period.dan} />
        </label>
        <label className="text-2xs">
          <span className="label">—</span>
          <input type="date" name="gacha" className="input input-sm !w-36" defaultValue={period.gacha} />
        </label>
        <input type="hidden" name="hodim" value={sellerId} />
        <button type="submit" className="btn-secondary">
          {t('show')}
        </button>
        <p className="w-full text-2xs text-ink-500">{t('hint')}</p>
      </form>
      {paid === null ? <p className="card !p-3 text-sm text-warn">⚠ {t('paidUnknown')}</p> : null}
      {kpi.length === 0 && ftl.length === 0 ? (
        <p className="text-sm text-ink-500" data-testid="seller-cargo-none">
          {t('none')}
        </p>
      ) : null}
      {kpi.length > 0 ? list(kpi, 'kpi') : null}
      {ftl.length > 0 ? list(ftl, 'ftl') : null}
    </div>
  );
}
