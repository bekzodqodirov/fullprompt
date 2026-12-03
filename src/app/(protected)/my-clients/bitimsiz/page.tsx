import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getActor } from '@/modules/platform/rbac/authorize';
import { mayOpenMyClients } from '@/modules/platform/clients/card-door';
import { salesManagerOptions } from '@/modules/platform/rbac/queries';
import { db } from '@/modules/platform/db/client';
import { isBudgetMiss, withoutJit } from '@/modules/platform/db/no-jit';
import { notificationLabels } from '@/modules/platform/notifications/labels';
import { EmptyState, PageHeader } from '@/components/ui/page';
import { mayHisoblatish } from '@/modules/wms/deals/door';
import { mayOpenLead } from '@/modules/wms/crm/lead-door';
import { uncollectedScope } from '@/modules/wms/issue/waiting';
import { calcStateOptions } from '@/modules/wms/receipts/calc-state';
import {
  BITIMSIZ_PATH,
  BITIMSIZ_TABS,
  bitimsizCargo,
  bitimsizCounts,
  readBitimsizFilters,
  rowsInBitimsizTab,
  wantsHisob,
  type BitimsizRow,
  type BitimsizTab,
} from '@/modules/wms/receipts/bitimsiz';

/** How many rows the page draws; the header always counts all of them. */
const SHOWN = 200;
/** The whole company's read, JIT off, with a budget (design §5.1) — a miss says so. */
const OFFICE_BUDGET_MS = 8000;

/**
 * «Bitimsiz / hisobsiz yuk» (0153, docs/TAX-REFUND-BITIMSIZ.md §J8) — the prixods standing
 * in our warehouses whose deal is missing (❌) or whose price did not come out of a VED
 * calculation (⚠️); ⏳ is listed, never counted.
 *
 * Whose rows: `mayOpenMyClients` opens the page and `uncollectedScope` decides the book —
 * the «Olib ketilmagan yuk» page's own door and book, verbatim (§J8): a seller reads the
 * clients he manages, the office everybody, inside `warehouseScope`; `?sotuvchi=` is
 * honoured only for whoever sees every client (#514).
 *
 * Per row, two doors, each drawn only where it leads somewhere: «🔗 Bitim biriktirish»
 * (the card's deal cell) when the client has an open deal worth attaching to, and «🧮
 * Hisoblatishga yuborish» when the reader passes `mayHisoblatish` for THIS prixod and the
 * row's answer is a calculation (`wantsHisob`) — and only on a server whose 0153 landed
 * (§J1). No figure anywhere on the page (law 4): the states are words.
 */
export default async function BitimsizPage({
  searchParams,
}: {
  searchParams: Promise<{ holat?: string; sotuvchi?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  if (!mayOpenMyClients(actor)) redirect('/');
  const t = await getTranslations('bitimsiz');
  const L = notificationLabels(await getLocale());
  const params = await searchParams;

  const scope = uncollectedScope(actor);
  const filters = readBitimsizFilters(params, { seesAll: scope.seesAll });
  // Both probes on the POOL, before the read (#714): the sentence names no new table on a
  // server one migration behind, but the page and its 🧮 belong to 0153 (§J1).
  const opts = await calcStateOptions();
  if (!opts.sentFrom) {
    return (
      <div className="mx-auto max-w-lg space-y-4 md:max-w-4xl">
        <PageHeader icon="handshake" title={t('title')} />
        <p className="text-sm text-ink-500" data-testid="bitimsiz-behind">
          {t('behind')}
        </p>
      </div>
    );
  }

  const query = {
    asOf: new Date(),
    ownerId: scope.ownerId,
    warehouseIds: scope.warehouseIds,
    sellerId: filters.sellerId ?? undefined,
    opts,
  };
  let list: BitimsizRow[] | null = null;
  try {
    // The whole company is a read over every live prixod — JIT off with a budget; a
    // seller's own book starts from `clients.sales_manager_id` and is a handful of rows.
    list = scope.seesAll
      ? await withoutJit((exec) => bitimsizCargo(exec, query), { timeoutMs: OFFICE_BUDGET_MS })
      : await bitimsizCargo(db, query);
  } catch (err) {
    if (!isBudgetMiss(err)) throw err;
    console.warn('[bitimsiz] the list missed its budget', err instanceof Error ? err.message : err);
  }

  const sellers = scope.seesAll ? await salesManagerOptions(filters.sellerId === 'none' ? null : filters.sellerId) : [];
  const sellerIds = new Set(sellers.map((s) => s.id));
  for (const row of list ?? []) {
    if (row.sellerId && !sellerIds.has(row.sellerId)) {
      sellers.push({ id: row.sellerId, fullName: row.sellerName ?? '—' });
      sellerIds.add(row.sellerId);
    }
  }

  const current: Record<string, string> = {
    holat: filters.tab === 'hammasi' ? '' : filters.tab,
    sotuvchi: filters.sellerId ?? '',
  };
  const hrefWith = (patch: Record<string, string>) => {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...current, ...patch })) if (value) next.set(key, value);
    const qs = next.toString();
    return `${BITIMSIZ_PATH}${qs ? `?${qs}` : ''}`;
  };
  const tabLabel: Record<BitimsizTab, string> = {
    hammasi: t('tabAll'),
    bitim: t('tabNoDeal'),
    hisob: t('tabNoCalc'),
    kutish: t('tabInCalc'),
  };
  // «❓ Egasiz yuk» has its own home (14a): the office is pointed at it, never shown it here.
  const unclaimedDoor =
    scope.seesAll &&
    (actor.permissions.has('reports.all_warehouses') || actor.permissions.has('reports.own_warehouse'));

  const counts = list ? bitimsizCounts(list) : null;
  const tabRows = list ? rowsInBitimsizTab(list, filters.tab) : [];
  const rows = tabRows.slice(0, SHOWN);
  const reader = { id: actor.id, permissions: actor.permissions };

  return (
    <div className="mx-auto max-w-lg space-y-4 md:max-w-4xl">
      <PageHeader icon="handshake" title={t('title')} />
      <p className="text-sm text-ink-500">{t('hint')}</p>

      {counts && (
        <p className="text-sm font-semibold text-ink-700" data-testid="bitimsiz-counts">
          {t('counts', { noDeal: counts.noDeal, noCalc: counts.noCalc })}
          {counts.inCalc > 0 && <span className="ml-2 font-normal text-ink-500">{t('countsInCalc', { n: counts.inCalc })}</span>}
        </p>
      )}

      {list && (
        <div className="flex flex-wrap gap-2" data-testid="bitimsiz-tabs">
          {BITIMSIZ_TABS.map((tab) => (
            <Link
              key={tab}
              href={hrefWith({ holat: tab === 'hammasi' ? '' : tab })}
              data-testid={`bitimsiz-tab-${tab}`}
              className={filters.tab === tab ? 'chip-brand' : 'chip-neutral'}
            >
              {tabLabel[tab]} <b>{rowsInBitimsizTab(list, tab).length}</b>
            </Link>
          ))}
        </div>
      )}

      {scope.seesAll && (
        // A GET form: the tab rides as a hidden input, or choosing a seller would drop it (#171).
        <form method="get" className="flex flex-wrap items-center gap-2" data-testid="bitimsiz-seller-form">
          {current.holat && <input type="hidden" name="holat" value={current.holat} />}
          <label className="sr-only" htmlFor="bitimsiz-seller">
            {t('seller')}
          </label>
          <select
            id="bitimsiz-seller"
            name="sotuvchi"
            defaultValue={filters.sellerId ?? ''}
            className="input !w-auto min-w-0 max-w-full"
            data-testid="bitimsiz-seller"
          >
            <option value="">{t('allSellers')}</option>
            <option value="none">{t('noSeller')}</option>
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </select>
          <button type="submit" className="btn-secondary">
            {t('show')}
          </button>
          {unclaimedDoor && (
            <Link href="/reports/unclaimed" className="text-sm font-semibold text-brand-700 underline" data-testid="bitimsiz-unclaimed">
              {t('unclaimedLink')}
            </Link>
          )}
        </form>
      )}

      {list === null ? (
        <p className="text-sm text-warn" data-testid="bitimsiz-missed">
          ⚠ {t('missed')}
        </p>
      ) : rows.length === 0 ? (
        <EmptyState icon="handshake" title={t('empty')} />
      ) : (
        <div className="space-y-2">
          {tabRows.length > SHOWN && (
            <p className="text-xs text-ink-500">{t('capped', { shown: SHOWN, total: tabRows.length })}</p>
          )}
          {rows.map((row) => (
            <BitimsizCard
              key={row.receiptId}
              row={row}
              office={scope.seesAll}
              attachLabel={L.attachDealButton}
              // The same door the send page and its action ask, over this prixod's own facts.
              hisob={wantsHisob(row) && mayHisoblatish(actor, row.refile)}
              leadOpen={row.elsewhere?.kind === 'lead' ? mayOpenLead(reader, { ownerId: row.elsewhere.leadOwnerId }) : false}
              t={t}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** A literal map — Tailwind compiles only what it can see. */
const STATE_TONE: Record<BitimsizRow['state'], string> = {
  no_deal: 'text-bad',
  no_calc: 'text-warn',
  in_calc: 'text-ink-500',
};

type T = Awaited<ReturnType<typeof getTranslations<'bitimsiz'>>>;

/**
 * The row's state in words — no figure, ever (law 4): the sentence, then the card it is
 * about as a link (a deal opens for every reader of this page; a lead only where its own
 * door, `mayOpenLead`, would let the reader in).
 */
function stateLine(row: BitimsizRow, t: T, leadOpen: boolean): React.ReactNode {
  const ew = row.elsewhere;
  if (row.state === 'no_deal' && ew) {
    const words =
      ew.kind === 'deal'
        ? ew.state === 'open'
          ? t('elsewhereDealOpen')
          : t('elsewhereDealDone')
        : ew.state === 'open'
          ? t('elsewhereLeadOpen')
          : t('elsewhereLeadDone');
    const target =
      ew.kind === 'deal' ? (
        <Link href={`/bitimlar/${ew.id}`} className="font-mono font-bold underline" data-testid="bitimsiz-elsewhere">
          {ew.label}
        </Link>
      ) : leadOpen ? (
        <Link href={`/crm/leads/${ew.id}`} className="font-semibold underline" data-testid="bitimsiz-elsewhere">
          {ew.label}
        </Link>
      ) : (
        <span className="font-semibold">{ew.label}</span>
      );
    return (
      <>
        {words} {target}
      </>
    );
  }
  if (row.state === 'no_deal') return t('stateNoDeal');
  const words =
    row.state === 'in_calc' ? t('stateInCalc') : row.typed ? t('stateNoCalcTyped') : t('stateNoCalcNone');
  return (
    <>
      {words}{' '}
      {row.dealId && (
        <Link href={`/bitimlar/${row.dealId}`} className="font-mono font-bold underline">
          {row.dealCode}
        </Link>
      )}
    </>
  );
}

function BitimsizCard({
  row,
  office,
  attachLabel,
  hisob,
  leadOpen,
  t,
}: {
  row: BitimsizRow;
  office: boolean;
  attachLabel: string;
  hisob: boolean;
  leadOpen: boolean;
  t: T;
}) {
  // Each « · » travels WITH the part that follows it, so a wrap at 360 px never leaves one
  // dangling at a line's end (round 78's rule).
  const parts: { key: string; node: React.ReactNode }[] = [
    { key: 'number', node: <span className="font-mono">{row.number}</span> },
    { key: 'goods', node: row.moreKinds > 0 ? `${row.goods} ${t('more', { n: row.moreKinds })}` : row.goods },
    { key: 'wh', node: row.warehouseCode },
  ];
  if (office) parts.push({ key: 'seller', node: row.sellerLive ? row.sellerName : t('noSeller') });
  const attach = row.state === 'no_deal' && row.attachable;
  return (
    <div className="card !p-3" data-testid="bitimsiz-row" data-receipt={row.number} data-state={row.state}>
      <Link href={`/receipts/${row.receiptId}`} className="flex items-baseline gap-2">
        <span className="shrink-0 font-mono font-extrabold text-brand-700">{row.clientCode}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-ink-700">{row.clientName}</span>
        <span className="chip-neutral shrink-0" data-testid="bitimsiz-days">
          {t('days', { n: row.days })}
        </span>
      </Link>
      <div className="mt-1 flex flex-wrap items-baseline text-xs text-ink-500">
        {parts.map((part, i) => (
          <span key={part.key} className="[overflow-wrap:anywhere]">
            {i > 0 && ' · '}
            {part.node}
          </span>
        ))}
      </div>
      <p className={`mt-1 text-sm ${STATE_TONE[row.state]} [overflow-wrap:anywhere]`} data-testid="bitimsiz-state">
        {stateLine(row, t, leadOpen)}
      </p>
      {row.state === 'no_calc' && row.elsewhere?.kind === 'deal' && (
        // A sibling deal's calculation is a different sale (§J7): said, never counted as ok.
        <p className="text-xs text-ink-500 [overflow-wrap:anywhere]" data-testid="bitimsiz-sibling">
          {t('elsewhereSibling', { code: row.elsewhere.label })}
        </p>
      )}
      {(attach || hisob) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {attach && (
            <Link href={`/receipts/${row.receiptId}#bitim`} className="btn-secondary btn-sm" data-testid="bitimsiz-attach">
              {attachLabel}
            </Link>
          )}
          {hisob && (
            <Link
              href={`/receipts/${row.receiptId}/hisob?qayt=bitimsiz`}
              className="btn-primary btn-sm"
              data-testid="bitimsiz-hisob"
            >
              {t('hisob')}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
