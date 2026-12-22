import { asc, eq, sql } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import {
  attachments,
  boxes,
  clients,
  costTypes,
  crates,
  currencies,
  receiptLots,
  warehouses,
} from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { AttachmentsPanel } from '@/components/attachments-panel';
import { CostPanel } from '@/components/cost-panel';
import { listPartners } from '@/modules/wms/partners/service';
import { dissolveCrateAction, updateCrateAction } from '../actions';
import { BackLink } from '@/components/back-link';
import { PrintLabels } from '@/components/print-labels';
import { CustomFieldsPanel } from '@/components/custom-fields-panel';
import { TasksPanel } from '@/components/tasks-panel';
import { inScope } from '@/modules/platform/rbac/scope';
import { maySeeStaffMoney, payerView } from '@/modules/wms/partners/staff';
import { tashkentDay } from '@/modules/platform/time/tashkent';
import { tillOptionsFor } from '@/modules/wms/costing/till-props';
import { costSightFor, tillView } from '@/modules/wms/costing/cost-sight';
import { mayPickTill } from '@/modules/wms/accounting/till-door';
import { costEntriesFor } from '@/modules/wms/costing/service';
import { lotRuShownSql, lotZhShownSql } from '@/modules/wms/receipts/lot-name';
import { LotGoodsName } from '@/components/lot-goods-name';

/** Crate detail: contents, measured dims, label, dissolve (spec 6.2). */
export default async function CrateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!actor.permissions.has('crates.manage')) redirect('/');
  const t = await getTranslations('crates');
  const tp = await getTranslations('ofis');
  const tc = await getTranslations('common');
  const format = await getFormatter();

  const rows = await db
    .select({ crate: crates, clientCode: clients.clientCode, clientName: clients.name, whCode: warehouses.code })
    .from(crates)
    .innerJoin(clients, eq(crates.clientId, clients.id))
    .innerJoin(warehouses, eq(crates.warehouseId, warehouses.id))
    .where(eq(crates.id, id))
    .limit(1);
  const hit = rows[0];
  if (!hit) notFound();
  // The LIST is warehouse-filtered and this was not, so a uuid from a
  // colleague's link opened another warehouse's cargo.
  if (!inScope(actor, hit.crate.warehouseId)) notFound();
  const { crate, clientCode, clientName, whCode } = hit;

  const members = await db
    .select({
      box: boxes,
      letter: receiptLots.letter,
      productNameZh: sql<string>`${lotZhShownSql(sql`${receiptLots}`)}`,
      // As SHOWN: a standing tarkib's «first +N», else the lot's own
      // (`receipts/lot-name.ts`, the owner's items 3-4 of 2026-11-10).
      productNameRu: sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .where(eq(boxes.crateId, id))
    .orderBy(asc(receiptLots.letter), asc(boxes.seqInLot));

  const byLot = new Map<string, typeof members>();
  for (const m of members) {
    const key = `${m.letter}·${m.productNameZh}`;
    byLot.set(key, [...(byLot.get(key) ?? []), m]);
  }

  const files = await db
    .select()
    .from(attachments)
    .where(eq(attachments.entityId, id))
    .orderBy(asc(attachments.createdAt));

  // The one reader every cost card lists from (Q19 D1). The crate card is
  // closed to the VED today (`crates.manage`); it goes through the reader
  // anyway, so the card fence has no exception to remember.
  const { entries: costs, others: costOthers } = await costEntriesFor({ crateId: id }, costSightFor(actor));
  const tcost = await getTranslations('costing');

  // A wrong yashik fee needs the same correction path as every other cost:
  // void with a reason, enter again. Gated like receipt-side local handling.
  const canEditCosts = actor.permissions.has('costs.enter_receipt');
  const costMeta = canEditCosts
    ? {
        types: await db
          .select({ id: costTypes.id, code: costTypes.code, name: costTypes.name })
          .from(costTypes)
          .where(eq(costTypes.active, true)),
        currencies: (
          await db.select({ code: currencies.code }).from(currencies).where(eq(currencies.active, true))
        ).map((c) => c.code),
      }
    : null;
  // Crating money is warehouse money and is often settled by the transport
  // firm too, so the same «who paid» choice belongs here (owner).
  const partnerOptions = canEditCosts
    ? (await listPartners({ includeStaff: maySeeStaffMoney(actor.permissions) })).map((row) => ({ id: row.id, name: row.name }))
    : [];

  const active = crate.status === 'active';

  return (
    <div className="mx-auto max-w-lg space-y-4 md:max-w-3xl">
      <BackLink href="/crates" label={t('title')} />
      <div className="card space-y-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="font-mono text-xl font-extrabold text-brand-700">{crate.code}</h1>
          <span data-testid="crate-kind" className="rounded bg-surface-sunken px-2 py-0.5 text-xs font-semibold">
            {crate.kind === 'palet' ? tp('palet') : crate.kind === 'karkas' ? t('karkas') : t('yashik')}
          </span>
          {!active && (
            <span className="rounded bg-bad/15 px-2 py-0.5 text-xs font-semibold text-bad">
              {t('dissolved')}
            </span>
          )}
          <span className="ml-auto text-sm text-ink-500">
            {whCode} · {format.dateTime(crate.createdAt, { dateStyle: 'short' })}
          </span>
        </div>
        <p>
          <span className="font-mono font-extrabold">{clientCode}</span>{' '}
          <span className="text-ink-700">{clientName}</span>
          <span className="ml-2 font-semibold">{members.length} 📦</span>
        </p>
        {crate.note && <p className="text-sm text-ink-700">📝 {crate.note}</p>}
        <CostPanel
          scope="crate"
          freight={null}
          targetId={crate.id}
          entries={costs.map(({ entry, hasShare, typeName, partnerName, partnerIsStaff, accountName }) => ({
            id: entry.id,
            typeName,
            amount: entry.amount,
            currency: entry.currency,
            amountUsd: entry.amountUsd,
            costDate: entry.costDate,
            allocationBasis: entry.allocationBasis,
            // Freight is a truck's own basis (docs/YOLKIRA-TAQSIMOT.md §4).
            freight: null,
            rebasable: false,
            costTypeId: entry.costTypeId,
            // Converted and on no box — any basis (`noShareSql`), the fact a truck's todo counts.
            unsplit: entry.amountUsd !== null && !hasShare,
            note: entry.note,
            ...payerView(actor.permissions, { partnerName, partnerIsStaff }),
            ...tillView(actor.permissions, { accountId: entry.accountId, accountName, mergedExpenseId: entry.mergedExpenseId }),
          }))}
          costTypes={costMeta?.types ?? []}
          currencies={costMeta?.currencies ?? []}
          clientOptions={[{ id: crate.clientId, clientCode }]}
          defaultCurrency={costMeta?.currencies.includes('CNY') ? 'CNY' : 'USD'}
          canVoid={canEditCosts}
          canAdd={canEditCosts}
          today={tashkentDay()}
          canUnmerge={mayPickTill(actor.permissions)}
          tillOptions={await tillOptionsFor(actor.permissions)}
          partnerOptions={partnerOptions}
        />
        {costOthers.count > 0 && (
          <p className="text-xs text-ink-500" data-testid="cost-others">
            🔒 {tcost('othersEntered', { count: costOthers.count, types: costOthers.types.join(' · ') })}
          </p>
        )}
        {active && (
          <div className="flex flex-wrap gap-2 pt-1">
            <div className="flex-1">
              <PrintLabels href={`/print/crates/${crate.id}`} label={t('printLabel')} />
            </div>
            <form
              action={dissolveCrateAction}
              className="flex-1"
            >
              <input type="hidden" name="crateId" value={crate.id} />
              <button type="submit" className="btn-danger w-full whitespace-nowrap px-4">
                ⛏ {t('dissolve')}
              </button>
            </form>
          </div>
        )}
      </div>

      <div className="card space-y-2">
        <h2 className="text-lg font-bold">{t('contents')}</h2>
        {[...byLot.entries()].map(([key, lotMembers]) => (
          <div key={key} className="rounded-lg border border-line p-2">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-lg font-extrabold text-brand-700">
                {lotMembers[0]!.letter ?? '·'}
              </span>
              <LotGoodsName zh={lotMembers[0]!.productNameZh} ru={lotMembers[0]!.productNameRu} />
              <span className="ml-auto text-sm font-semibold">{lotMembers.length} 📦</span>
            </div>
            <p className="mt-1 font-mono text-xs text-ink-500">
              {lotMembers.map((m) => m.box.shortCode).join(', ')}
            </p>
          </div>
        ))}
      </div>

      {active && (
        <form action={updateCrateAction} className="card space-y-2">
          <h2 className="text-lg font-bold">📐 {t('measured')}</h2>
          <input type="hidden" name="crateId" value={crate.id} />
          <div className="grid grid-cols-4 gap-1.5">
            <input name="lengthCm" aria-label="L" className="input-cell !h-10 text-center" inputMode="numeric" placeholder="L" defaultValue={crate.lengthCm ?? ''} />
            <input name="widthCm" aria-label="W" className="input-cell !h-10 text-center" inputMode="numeric" placeholder="W" defaultValue={crate.widthCm ?? ''} />
            <input name="heightCm" aria-label="H" className="input-cell !h-10 text-center" inputMode="numeric" placeholder="H" defaultValue={crate.heightCm ?? ''} />
            <input name="weightKg" aria-label="kg" className="input-cell !h-10 text-center" inputMode="decimal" placeholder="kg" defaultValue={crate.weightKg ?? ''} />
          </div>
          <input name="note" aria-label={t('note')} className="input" placeholder={`📝 ${t('note')}`} defaultValue={crate.note ?? ''} />
          <button type="submit" className="btn-secondary w-full">
            {tc('save')}
          </button>
        </form>
      )}

      <div className="card">
        <h2 className="mb-2 text-lg font-bold">📷 {t('photos')}</h2>
        <AttachmentsPanel
          entityType="crate"
          entityId={crate.id}
          initial={files.map((f) => ({
            id: f.id,
            fileName: f.fileName,
            contentType: f.contentType,
            kind: f.kind,
          }))}
          editable={active}
        />
      </div>

      <TasksPanel
        entityType="crate"
        entityId={crate.id}
        revalidate={`/crates/${crate.id}`}
      />

      <CustomFieldsPanel
        entityType="crate"
        entityId={crate.id}
        revalidate={`/crates/${crate.id}`}
      />
    </div>
  );
}
