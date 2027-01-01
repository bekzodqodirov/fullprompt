import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import { batches, loadPlans, loadPlanVersions, warehouses } from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { VerdictForm } from './verdict-form';
import { CancelPlan } from './cancel-plan';
import { BackLink } from '@/components/back-link';
import { arrivalsForLots } from '@/modules/wms/documents/arrivals';
import { CustomFieldsPanel } from '@/components/custom-fields-panel';
import { TasksPanel } from '@/components/tasks-panel';
import { inScope } from '@/modules/platform/rbac/scope';
import { codeIdentity } from '@/modules/wms/labels/code-identity';
import { factoryOfVersion, planFactoryReady } from '@/modules/wms/planning/factory';
import { addSums } from '@/modules/wms/planning/factory-view';
import { FactorySumLine } from '@/components/factory-sum';
import { planRoadReady, roadOfVersion } from '@/modules/wms/planning/road';
import { planLinesView } from '@/modules/wms/planning/plan-lines';
import { LotGoodsName } from '@/components/lot-goods-name';
import { NotReadyChip } from '@/components/not-ready-chip';
import { owesByReceipt } from '@/modules/wms/planning/readiness';
import { TaxRefundChip } from '@/components/tax-refund-chip';
import { TruckName } from '@/components/truck-name';
import { TruckLabels } from '@/components/truck-labels';

export default async function PlanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('plans.manage')) redirect('/');
  const t = await getTranslations('plans');
  const ttr = await getTranslations('taxRefund');
  const tf = await getTranslations('planFactory');
  const format = await getFormatter();

  const dest = aliasedTable(warehouses, 'dest');
  const rows = await db
    .select({
      plan: loadPlans,
      originCode: warehouses.code,
      destCode: dest.code,
      batchCode: batches.code,
      batchPlate: batches.vehiclePlate,
      batchDestId: batches.destWarehouseId,
    })
    .from(loadPlans)
    .innerJoin(warehouses, eq(loadPlans.originWarehouseId, warehouses.id))
    .innerJoin(dest, eq(loadPlans.destWarehouseId, dest.id))
    .leftJoin(batches, eq(loadPlans.batchId, batches.id))
    .where(eq(loadPlans.id, id))
    .limit(1);
  const hit = rows[0];
  if (!hit) notFound();
  // The LIST is warehouse-filtered and this was not, so a uuid from a
  // colleague's link opened another warehouse's cargo.
  if (!inScope(actor, hit.plan.originWarehouseId)) notFound();
  const { plan, originCode, destCode, batchCode, batchPlate, batchDestId } = hit;
  // The truck's LIVE destination, read only when it differs from the plan's.
  const truckDestCode =
    batchDestId && batchDestId !== plan.destWarehouseId
      ? ((await db.query.warehouses.findFirst({ where: eq(warehouses.id, batchDestId) }))?.code ?? null)
      : null;

  const versions = await db
    .select()
    .from(loadPlanVersions)
    .where(eq(loadPlanVersions.planId, id))
    .orderBy(desc(loadPlanVersions.versionNo));
  const current = versions[0];

  // One row per plan line — a lot, never a good (planning/plan-lines.ts; his
  // answer of 2026-11-11: only the agent's FILE prints a row per good).
  const lines = current ? await planLinesView(current.id) : [];
  // «Qaysi partiyada kelgan» — the agent sheet's rule from its one home, so
  // the logist reviewing on screen reads the same answer the XLSX groups by.
  const arrivals = await arrivalsForLots(
    [...new Set(lines.map(({ line }) => line.lotId))],
    plan.originWarehouseId,
  );
  // What each prixod still owes before «Tayyor»: read while the plan can still change, never on one already loaded.
  const owes = ['draft', 'pending_agent', 'changes_requested'].includes(plan.status)
    ? await owesByReceipt(lines.map(({ lot }) => lot.receiptId))
    : new Map();
  // Yo'ldagi yuk (docs/YOLDAGI-YUK.md §9): each line's road part, and after
  // the approval what of it is still awaited, came, or never came.
  const roadByLine = current ? await roadOfVersion(db, await planRoadReady(), current.id) : new Map();
  const approved = current?.agentVerdict === 'approved';
  // Factory cargo of the plan (docs/ZAVOD-PLANDA.md): what was promised, and
  // after the approval whether it came. What came is a lot of the list above.
  const loads = current ? await factoryOfVersion(db, await planFactoryReady(), current.id) : [];
  const loadsSum = addSums(loads.map((l) => l.sum));

  return (
    <div className="mx-auto max-w-lg space-y-4 md:max-w-3xl">
      <BackLink href="/plans" label={t('title')} />
      <div className="card space-y-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="font-mono text-xl font-extrabold">
            {originCode} → {destCode}
          </h1>
          <span className="rounded bg-surface-sunken px-2 py-0.5 text-sm font-semibold">
            {t(`statuses.${plan.status}`)}
          </span>
          {/* The plan's truck with its plate beside it (the owner, 2026-12-10);
              the arrow stays inside the link, the plate with it. */}
          {batchCode && (
            <Link href={`/batches/${plan.batchId}`} className="font-mono font-bold text-brand-700">
              <TruckName code={batchCode} plate={batchPlate} /> →
            </Link>
          )}
        </div>
        {/* The plan keeps the destination it was approved for (the record of
            what was agreed); the truck's own is the live one — changed before
            departure (his 6a) or rerouted on the road. Said here, on the
            working screen, so the two never read as one (§3.2.8). */}
        {truckDestCode && truckDestCode !== destCode && (
          <p className="text-sm font-semibold text-warn" data-testid="plan-truck-now">
            ↪ {t('truckNow', { dest: truckDestCode, planned: destCode })}
          </p>
        )}
        {current && (
          <p className="text-sm text-ink-700">
            v{current.versionNo} · {current.totalBoxes} 📦 · {current.totalKg} kg · {current.totalM3} m³
          </p>
        )}
        {(loadsSum.boxesWithoutKg > 0 || loadsSum.boxesWithoutM3 > 0) && (
          <p className="text-sm font-semibold text-warn" data-testid="plan-total-unknown">
            ⚠️ {tf('totalUnknown')}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/plans/${plan.id}/xlsx`}
            download
            className="btn-secondary flex-1 whitespace-nowrap px-3"
          >
            ⬇️ {t('agentXlsx')}
          </a>
          {plan.status === 'changes_requested' && (
            <Link href={`/plans/new?planId=${plan.id}`} className="btn-primary flex-1 whitespace-nowrap px-3">
              ✏️ {t('editResubmit')}
            </Link>
          )}
        </div>
        {/* A plan that never became a batch can be retired. After approval the
            way out is cancelling the batch, which also gives its boxes back. */}
        {['draft', 'pending_agent', 'changes_requested'].includes(plan.status) && !plan.batchId && (
          <CancelPlan planId={plan.id} />
        )}
      </div>

      {plan.status === 'pending_agent' && current && <VerdictForm versionId={current.id} />}

      {/* A plan of factory cargo alone has no shelf lines to head. */}
      {(lines.length > 0 || loads.length === 0) && (
        <div className="card space-y-1">
          <h2 className="text-lg font-bold">{t('lines')}</h2>
          {lines.map(({ line, lot, shownNameRu, shownNameZh, clientCode, marking, crateCode, taxRefund }) => {
            const id = codeIdentity(marking, clientCode);
            return (
            // On a phone the figures take their own line: in one row the goods' name was squeezed to nothing and drew
            // under the count, and the cubes left the card.
            <div
              key={line.id}
              data-testid="plan-line"
              className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-line py-1.5 text-sm last:border-0"
            >
              <span className="font-mono font-extrabold text-brand-700">
                {id.main}-{lot.letter}
                {id.sub && (
                  <span className="block font-sans text-2xs font-normal text-ink-500">{id.sub}</span>
                )}
                {(arrivals.get(line.lotId)?.codes.length ?? 0) > 0 && (
                  <span
                    className="block font-sans text-2xs font-normal text-ink-500"
                    data-testid="plan-lot-arrival"
                  >
                    {/* The labels as nowrap units (truck-labels.tsx): a wrap
                        between a truck's code and its plate would hand the
                        plate to the next truck in the list. */}
                    🚚 <TruckLabels labels={arrivals.get(line.lotId)!.labels} />
                  </span>
                )}
                {/* «🧾 Tax refund» (0153): under the code, on its own line. */}
                {taxRefund && (
                  <span className="block">
                    <TaxRefundChip label={ttr('chip')} testId="plan-tax-refund" />
                  </span>
                )}
              </span>
              {crateCode && (
                <span className="whitespace-nowrap rounded bg-warn/15 px-1.5 text-xs font-semibold text-warn">
                  🧰 {crateCode}
                </span>
              )}
              <LotGoodsName className="min-w-24 flex-1" zh={shownNameZh} ru={shownNameRu} />
              <span className="font-semibold max-sm:order-1 max-sm:ml-auto">
                {line.plannedBoxCount}/{lot.boxCount} 📦
                {roadByLine.has(line.id) && (
                  <span className="block text-right text-2xs font-semibold text-brand-700" data-testid="plan-road-part">
                    🚚 {t('roadPart', { n: roadByLine.get(line.id)!.part })}
                    {approved && roadByLine.get(line.id)!.owed > 0 && (
                      <> · {t('roadAwaited', { n: roadByLine.get(line.id)!.owed })}</>
                    )}
                    {approved && roadByLine.get(line.id)!.came > 0 && (
                      <> · {t('roadCame', { n: roadByLine.get(line.id)!.came })}</>
                    )}
                    {roadByLine.get(line.id)!.missed > 0 && (
                      <span className="text-warn"> · {t('roadMissed', { n: roadByLine.get(line.id)!.missed })}</span>
                    )}
                  </span>
                )}
              </span>
              <span className="whitespace-nowrap text-ink-500 max-sm:order-1">
                {line.plannedKg} kg · {line.plannedM3} m³
              </span>
              {owes.has(lot.receiptId) && (
                <span className="order-2 basis-full">
                  <NotReadyChip owes={owes.get(lot.receiptId)} />
                </span>
              )}
            </div>
            );
          })}
        </div>
      )}

      {loads.length > 0 && (
        <div className="card space-y-1" data-testid="plan-factory-loads">
          <h2 className="text-lg font-bold">🏭 {tf('cardTitle')}</h2>
          {loads.map((load) => {
            const id = codeIdentity(load.marking, load.clientCode);
            return (
              <div
                key={load.id}
                className="flex items-baseline gap-2 border-b border-line py-1.5 text-sm last:border-0"
                data-testid="plan-factory-load"
                data-status={load.status}
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words">
                    <span className="font-mono font-extrabold text-brand-700">{id.main}</span>{' '}
                    {[...new Set(load.goods.map((g) => g.goods))].join(', ')}
                  </p>
                  <p className="break-words text-2xs text-ink-500">
                    <TruckName code={load.tripCode} plate={load.tripPlate} />
                    {load.factories.length > 0 && ` · ${load.factories.join(', ')}`}
                  </p>
                  <FactorySumLine sum={load.sum} />
                </div>
                <span className="shrink-0 whitespace-nowrap text-right font-semibold">
                  {load.status === 'offered' && tf('promised', { n: load.promised })}
                  {load.status === 'owed' && (
                    <span className="block text-brand-700">
                      {tf('awaited', { n: load.waiting.reduce((n, g) => n + g.boxes, 0) })}
                    </span>
                  )}
                  {load.came > 0 && <span className="block text-good">{tf('came', { n: load.came })}</span>}
                  {load.status === 'missed' && (
                    <span className="block text-warn">
                      {tf('missed', { n: Math.max(load.promised - load.came, 0) })}
                    </span>
                  )}
                  {(load.status === 'offered' || load.status === 'owed') && load.tripStatus === 'planned' && (
                    <span className="block text-2xs text-warn">{tf('notLeft')}</span>
                  )}
                </span>
              </div>
            );
          })}
          {loads.some((l) => l.status === 'missed') && (
            <p className="text-xs text-ink-500">{tf('missedHint')}</p>
          )}
        </div>
      )}

      <div className="card space-y-2">
        <h2 className="text-lg font-bold">{t('versionHistory')}</h2>
        {versions.map((v) => (
          <div key={v.id} className="rounded-lg border border-line p-2 text-sm">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-bold">v{v.versionNo}</span>
              <span>{v.totalBoxes} 📦 · {v.totalKg} kg · {v.totalM3} m³</span>
              {v.agentVerdict && (
                <span
                  className={`rounded px-2 py-0.5 text-xs font-semibold ${
                    v.agentVerdict === 'approved'
                      ? 'bg-good/15 text-good'
                      : 'bg-bad/15 text-bad'
                  }`}
                >
                  {v.agentVerdict === 'approved' ? t('agentApproved') : t('agentChanges')}
                </span>
              )}
              <span className="ml-auto text-xs text-ink-500">
                {format.dateTime(v.submittedAt, { dateStyle: 'short', timeStyle: 'short' })}
              </span>
            </div>
            {v.agentComment && <p className="mt-1 text-xs text-ink-700">💬 {v.agentComment}</p>}
          </div>
        ))}
      </div>

      <TasksPanel
        entityType="plan"
        entityId={plan.id}
        revalidate={`/plans/${plan.id}`}
      />

      <CustomFieldsPanel
        entityType="plan"
        entityId={plan.id}
        revalidate={`/plans/${plan.id}`}
      />
    </div>
  );
}
