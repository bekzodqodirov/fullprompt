import Link from 'next/link';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { db } from '@/modules/platform/db/client';
import {
  boxes,
  clients,
  lotChecks,
  receiptLots,
  receipts,
  warehouses,
} from '@/modules/platform/db/schema';
import { getActor } from '@/modules/platform/rbac/authorize';
import { getSetting } from '@/modules/platform/settings/service';
import { DensityBadge } from '@/components/density-badge';
import { LightboxImg } from '@/components/lightbox-img';
import { SortTh, sortRows } from '@/components/sort-th';
import { warehouseScope } from '@/modules/platform/rbac/scope';
import { parseCols, visibleColumns } from '@/modules/platform/lists/columns';
import { canPublishViews, normalizeQuery } from '@/modules/platform/lists/query';
import { defaultViewFor, listViewsFor } from '@/modules/platform/lists/service';
import { ViewBar } from '@/components/list/view-bar';
import { ColumnPicker } from '@/components/list/column-picker';
import { STOCK_COLUMNS } from '@/modules/wms/inventory/columns';
import { arrivalLabelsForPairs } from '@/modules/wms/documents/arrivals';
import {
  SHELF_STATUSES,
  crateStock,
  stockWarehouseOptions,
  transitTrucks,
} from '@/modules/wms/inventory/service';
import { codeIdentity } from '@/modules/wms/labels/code-identity';
import { CrateRows } from '@/components/crate-rows';
import { isUuidShaped } from '@/modules/platform/audit/fields';
import { qrlessBoxSql, qrlessJoinedSql } from '@/modules/wms/labels/qrless-sql';
import { qrlessCountsAt } from '@/modules/wms/labels/qrless';
import { QrlessChip } from '@/components/qrless-chip';
import { readTaxRefundFilter, stockTaxRefundSql, stockTextWhere } from '@/modules/wms/inventory/stock-filter';
import { palletDoorsFor } from '@/modules/wms/crates/service';
import {
  askableSql,
  checkFilterSql,
  chipFace,
  lotCheckStateOrNullSql,
  readCheckFilter,
  withLotCheckJoins,
  type LotCheckState,
} from '@/modules/wms/receipts/lot-check-sql';
import { lotChecksReady } from '@/modules/wms/receipts/lot-check-ready';
import { lotNamesShownFor, lotRuShownSql, lotZhShownSql } from '@/modules/wms/receipts/lot-name';
import { LotCheckChip } from '@/components/lot-check-chip';
import { LotGoodsName } from '@/components/lot-goods-name';
import { taxRefundReady } from '@/modules/wms/receipts/taxrefund-ready';
import { TaxRefundChip } from '@/components/tax-refund-chip';
import { TruckName } from '@/components/truck-name';
import { TruckLabels } from '@/components/truck-labels';
import { goodsPairText } from '@/modules/platform/text/goods-pair';

/** Owner's request: order the stock table by any column, filters kept. */
const SORTABLE = STOCK_COLUMNS.map((column) => column.key);

/**
 * How many lot×warehouse rows the TABLE loads (round 74).
 *
 * The sort keys people use here — Σ kg, m³, density — are derived per row, so
 * the sort has to happen after the fetch and the fetch needs a ceiling (round
 * 68 rejected SQL paging for exactly this reason). Raised from 500 because at
 * 50 receipts a day the steady state is ~700 concurrent rows; the Σ header and
 * the row count no longer come from this array, so exceeding it costs
 * completeness of the TABLE and nothing else — and the screen says so.
 */
const STOCK_FETCH_CAP = 2000;

/** Stock browser v1 (spec §10 screen 6): WH → client → lot → box. */
export default async function StockPage({
  searchParams,
}: {
  searchParams: Promise<{
    wh?: string;
    client?: string;
    lot?: string;
    q?: string;
    sort?: string;
    dir?: string;
    cols?: string;
    page?: string;
    tek?: string;
    tr?: string;
  }>;
}) {
  const actor = await getActor();
  if (!actor) redirect('/login');
  const t = await getTranslations('stock');
  // No namespace: a ColumnDef carries its full key, so one call resolves the
  // labels of any column list this screen renders.
  const tAny = await getTranslations();
  const format = await getFormatter();
  const params = await searchParams;

  // A personal default view applies on a BARE visit only, and by redirecting:
  // the address bar then matches the screen, so every sort link and the export
  // carry the same state (the client book does this too).
  if (Object.keys(params).length === 0) {
    const preset = await defaultViewFor('stock', actor.id);
    if (preset?.query) redirect(`/stock?${preset.query}`);
  }

  // Everything physically ON the shelf counts as stock — including boxes
  // reserved for a plan, mid-loading, or unloaded at a customs/distribution
  // warehouse as ready_for_pickup (owner's report: "13 boxes at TAS1 but the
  // stock page shows nothing"). Each box row still shows its exact status.
  // A `?wh=` that is not an id is dropped, not bound: postgres refuses to
  // compare a uuid column with «YW», and that refusal is a white page (#514).
  if (params.wh && !isUuidShaped(params.wh)) params.wh = undefined;
  // The two drill-downs bind the same way, and since 2026-11-18 this screen is
  // on every seller's menu: a hand-typed `?client=GS777` or a cut pasted link
  // reads as the whole list, never a white page (the as-built review, SEL-6).
  if (params.lot && !isUuidShaped(params.lot)) params.lot = undefined;
  if (params.client && !isUuidShaped(params.client)) params.client = undefined;
  // «Yuk ma'lumoti tekshirildi» (docs/YUK-TEKSHIRUV.md): `?tek=ha|yoq`, and
  // anything else is dropped rather than bound (#514).
  const tek = readCheckFilter(params.tek);
  if (!tek) params.tek = undefined;
  // «🧾 Tax refund» (0153, §J4): `?tr=1` and nothing else, and only once the
  // mark's tables are there — read by the one rule the XLSX reads too.
  const trOn = await taxRefundReady();
  const trFilter = readTaxRefundFilter(params.tr, trOn);
  if (!trFilter) params.tr = undefined;
  const scopeFilter: SQL[] = [inArray(boxes.status, [...SHELF_STATUSES])];
  const boxScope = warehouseScope(actor, boxes.currentWarehouseId);
  if (boxScope) scopeFilter.push(boxScope);
  if (params.wh) scopeFilter.push(eq(boxes.currentWarehouseId, params.wh));

  // Lot drill-down: box list
  if (params.lot) {
    const boxRows = await db
      .select()
      .from(boxes)
      // The list above is scoped and this branch was not: a lot id in the URL
      // showed another warehouse's boxes.
      .where(boxScope ? and(eq(boxes.lotId, params.lot), boxScope) : eq(boxes.lotId, params.lot))
      .orderBy(asc(boxes.seqInLot));
    const lot = await db.query.receiptLots.findFirst({ where: eq(receiptLots.id, params.lot) });
    // The Russian name the lists show (the owner's items 3-4, 2026-11-10): a
    // standing tarkib's «first +N», else the lot's own word.
    const shown = lot ? (await lotNamesShownFor([lot.id])).get(lot.id) : undefined;
    // Which of these cartons carry no sticker of ours (0112) — the same sentence
    // the stocktake and the phones ask, one query for the whole lot.
    const qrlessIds = new Set(
      lot?.qrSkippedAt
        ? (
            await db
              .select({ id: boxes.id })
              .from(boxes)
              .where(and(eq(boxes.lotId, params.lot), qrlessBoxSql()))
          ).map((row) => row.id)
        : [],
    );
    const tqLot = await getTranslations('qrsiz');
    // Pallet doors (0112, Q10 d): one per warehouse holding loose cartons of
    // this lot on the shelf, for whoever builds crates there — a pallet is
    // one client's, so an unclaimed lot gets none.
    const palletDoors = lot ? await palletDoorsFor(actor, [lot.id]) : [];
    const tp = await getTranslations('ofis');
    return (
      <div className="space-y-3">
        <h1 className="text-xl font-bold">
          {lot?.letter} — {lot && goodsPairText(shown?.zh ?? lot.productNameZh, shown?.ru ?? lot.productNameRu)}
        </h1>
        {palletDoors.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {palletDoors.map((door) => (
              <Link
                key={door.warehouseId}
                data-testid="stock-make-pallet"
                href={door.href}
                className="btn-secondary !min-h-9 px-3"
              >
                🧱 {tp('makePallet')} · {door.warehouseCode} · {door.free} 📦
              </Link>
            ))}
          </div>
        )}
        <div className="space-y-1">
          {boxRows.map((box) => (
            <Link
              key={box.id}
              href={`/boxes/${box.id}`}
              className="card flex items-baseline gap-2 !p-3 hover:bg-surface-sunken"
            >
              <span className="font-mono font-bold">{box.shortCode}</span>
              <span className="text-sm text-ink-500">
                {box.seqInLot}/{lot?.boxCount}
              </span>
              <QrlessChip n={qrlessIds.has(box.id) ? 1 : 0} total={1} label={tqLot('chip')} />
              <span className="ml-auto rounded bg-surface-sunken px-2 py-0.5 text-xs font-semibold">
                {t(`statuses.${box.status}`)}
              </span>
            </Link>
          ))}
        </div>
      </div>
    );
  }

  // Client drill-down: lots with in-stock boxes
  if (params.client) {
    const client = await db.query.clients.findFirst({ where: eq(clients.id, params.client) });
    const lotRows = await db
      .select({
        lot: receiptLots,
        // What the lists print where the Russian name goes (lot-name.ts).
        shownNameRu: sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`,
        shownNameZh: sql<string>`${lotZhShownSql(sql`${receiptLots}`)}`,
        receiptNumber: receipts.number,
        whCode: warehouses.code,
        inStock: sql<number>`count(*)`,
      })
      .from(boxes)
      .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
      .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
      .innerJoin(warehouses, eq(boxes.currentWarehouseId, warehouses.id))
      .where(and(...scopeFilter, eq(receipts.clientId, params.client)))
      .groupBy(receiptLots.id, receipts.number, warehouses.code)
      .orderBy(asc(receipts.number));
    return (
      <div className="space-y-3">
        <h1 className="text-xl font-bold">
          <span className="font-mono text-brand-700">{client?.clientCode}</span> — {client?.name}
        </h1>
        <div className="space-y-1">
          {lotRows.map(({ lot, shownNameRu, shownNameZh, receiptNumber, whCode, inStock }) => (
            <Link
              // Same reason as the table below: grouped by lot AND warehouse.
              key={`${lot.id}-${whCode}`}
              href={`/stock?lot=${lot.id}`}
              className="card block !p-3 hover:bg-surface-sunken"
            >
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-lg font-extrabold text-brand-700">{lot.letter}</span>
                <span>
                  {goodsPairText(shownNameZh, shownNameRu)}
                </span>
                <span className="ml-auto text-sm font-semibold">
                  {inStock} {t('boxes')}
                </span>
              </div>
              <p className="text-xs text-ink-500">
                {whCode} · {receiptNumber} · {lot.totalWeightKg} kg · {lot.totalVolumeM3} m³
              </p>
            </Link>
          ))}
        </div>
      </div>
    );
  }

  // Top level: Excel-like line table (owner's Kashgar file layout) — one row
  // per lot with in-stock boxes: photo, code+letter, product, counts, kg, m³,
  // density, pieces, WH, date.
  // One predicate with the XLSX (#513).
  if (params.q) scopeFilter.push(stockTextWhere(params.q));
  // Tax refund is the PRIXOD's fact, so it is a WHERE like the search: the
  // table, the Σ and both chips' counts all narrow by it (#513).
  if (trFilter) scopeFilter.push(stockTaxRefundSql());
  // The check's ONE sentence (lot-check-sql.ts), over the two joins every
  // reader makes. The table's rows take the filter AFTER grouping (HAVING —
  // the planner misjudged it as a WHERE and walked every lot ever received);
  // the Σ below takes it as a FILTER over the same groups, so it can also
  // count both chips' prixods in the same statement (#513). On a server whose
  // migration has not landed (#472) the screen is the pre-0123 one: no
  // joins, no chips, no filter row, `tek` ignored.
  const checksOn = await lotChecksReady();
  const checkTek = checksOn ? tek : null;
  const checkState = lotCheckStateOrNullSql(checksOn, {
    lot: sql`${receiptLots}`,
    receipt: sql`${receipts}`,
    check: sql`${lotChecks}`,
  });
  const askable = askableSql(sql`${warehouses}`);
  // The trucks on the road (round 100, owner's 5A). Its own query with its
  // own scope: `scopeFilter` is built on `currentWarehouseId`, which is NULL
  // for every in-transit box — reusing it would answer zero for ever.
  const onRoad = await transitTrucks(actor, params.wh);
  // The yashik layer (round 107, item 6). Gated on `crates.manage` — every
  // crate surface is (list, card, print, even attachments), and /stock's own
  // gate is a bare login: sellers and accountants read the shelf here, but
  // the crate layer is the warehouse's, and a link they cannot open is a
  // teleport to the home page.
  const crateStrip = actor.permissions.has('crates.manage')
    ? await crateStock(actor, params.wh)
    : null;
  const linesQuery = db
    .select({
      lot: receiptLots,
      // The Russian name as SHOWN — a standing tarkib's «first +N», else the
      // lot's own (items 3-4). `lot.productNameRu` beside it stays the stored
      // word; the cell and the sort key read this one. Behind the probe this
      // statement already branches on: a server whose migration has not
      // landed (#472) is sent no statement naming the tarkib's tables.
      shownNameRu: checksOn
        ? sql<string | null>`${lotRuShownSql(sql`${receiptLots}`)}`
        : receiptLots.productNameRu,
      shownNameZh: checksOn ? sql<string>`${lotZhShownSql(sql`${receiptLots}`)}` : receiptLots.productNameZh,
      receiptId: receipts.id,
      receivedAt: receipts.receivedAt,
      marking: receipts.unclaimedMarking,
      whCode: warehouses.code,
      clientId: clients.id,
      clientCode: clients.clientCode,
      whId: warehouses.id,
      inStock: sql<number>`count(*)`,
      // One lot, one prixod, one warehouse per group: every joined row
      // answers the same, and an aggregate keeps the GROUP BY as it was.
      check: sql<LotCheckState>`min(${checkState})`,
      askable: sql<boolean>`bool_and(${askable})`,
      // «🧾 Tax refund» (0153): the prixod's mark, over `receipt_lots.receipt_id`
      // (functionally dependent on the grouped lot — §J2's 42803 trap).
      taxRefund: trOn ? sql<boolean>`${stockTaxRefundSql()}` : sql<boolean>`false`,
      // «🏷 QR-siz» on the row (0112): its cartons at this warehouse no scan finds.
      qrless: sql<number>`count(*) FILTER (WHERE ${qrlessJoinedSql()})`,
      photoId: sql<string | null>`(
        SELECT a.id FROM attachments a
        WHERE a.entity_type = 'receipt_lot' AND a.entity_id = ${receiptLots.id} AND a.kind = 'photo'
        ORDER BY a.created_at LIMIT 1
      )`,
      generalPhotoId: sql<string | null>`(
        SELECT a.id FROM attachments a
        WHERE a.entity_type = 'receipt' AND a.entity_id = ${receipts.id} AND a.kind = 'photo'
        ORDER BY a.created_at LIMIT 1
      )`,
    })
    .from(boxes)
    .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
    .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
    .innerJoin(warehouses, eq(boxes.currentWarehouseId, warehouses.id))
    .leftJoin(clients, eq(receipts.clientId, clients.id))
    .$dynamic();
  const lines = await withLotCheckJoins(linesQuery, checksOn)
    .where(and(...scopeFilter))
    .groupBy(
      receiptLots.id,
      receipts.id,
      receipts.receivedAt,
      receipts.unclaimedMarking,
      warehouses.id,
      warehouses.code,
      clients.id,
      clients.clientCode,
    )
    .having(checkTek ? checkFilterSql(checkTek, sql`min(${checkState})`, sql`bool_and(${askable})`) : undefined)
    .orderBy(asc(warehouses.code), asc(receipts.receivedAt))
    .limit(STOCK_FETCH_CAP);

  // «Qaysi partiyada kelgan» — the agent sheet's own rule (round 92), read
  // from its one home; one query per distinct warehouse on the page, never
  // one per row (#432). Printed as labels: a factory trip names its factory.
  const arrivalLabels = await arrivalLabelsForPairs(
    lines.map((line) => ({ lotId: line.lot.id, warehouseId: line.whId })),
  );

  // The Σ header and the row count describe THE WAREHOUSE, not the fetch
  // (round 74). They used to reduce the fetched array, so once the cap bit —
  // measured at ~700 concurrent lot×warehouse rows for 50 receipts a day
  // against a cap of 500 — the totals silently shrank to whatever had been
  // loaded, and the XLSX (a 10,000 cap) printed a different number for the
  // same filter. One grouped aggregate, the SAME predicate, so the two can
  // never disagree again.
  const groupFilter = checkTek ? checkFilterSql(checkTek, sql`g.state`, sql`g.askable`) : sql`true`;
  const [totals] = await db
    .select({
      lines: sql<number>`count(*) FILTER (WHERE ${groupFilter})`,
      boxes: sql<number>`coalesce(sum(g.in_stock) FILTER (WHERE ${groupFilter}), 0)`,
      kg: sql<number>`coalesce(sum(g.in_stock * g.weight_per_box) FILTER (WHERE ${groupFilter}), 0)`,
      m3: sql<number>`coalesce(sum(g.in_stock * g.volume_per_box) FILTER (WHERE ${groupFilter}), 0)`,
      // The two chips' numbers, in PRIXODS (his noun), over everything the
      // other filters match — the chip says how many each press would show.
      checkedPrixod: sql<number>`count(DISTINCT g.receipt_id) FILTER (WHERE ${checkFilterSql('ha', sql`g.state`, sql`g.askable`)})`,
      askedPrixod: sql<number>`count(DISTINCT g.receipt_id) FILTER (WHERE ${checkFilterSql('yoq', sql`g.state`, sql`g.askable`)})`,
      // The «🧾 Tax refund» door's number: the tax-refund prixods the press
      // would show, the check filter kept.
      trPrixod: sql<number>`count(DISTINCT g.receipt_id) FILTER (WHERE g.tr AND ${groupFilter})`,
    })
    .from(
      withLotCheckJoins(
        db
          .select({
            inStock: sql<number>`count(*)`.as('in_stock'),
          receiptId: sql<string>`${receipts.id}`.as('receipt_id'),
            state: sql<LotCheckState>`min(${checkState})`.as('state'),
            askable: sql<boolean>`bool_and(${askable})`.as('askable'),
            tr: (trOn ? sql<boolean>`${stockTaxRefundSql()}` : sql<boolean>`false`).as('tr'),
            weightPerBox: sql<number>`${receiptLots.totalWeightKg} / ${receiptLots.boxCount}`.as(
              'weight_per_box',
            ),
            volumePerBox: sql<number>`${receiptLots.totalVolumeM3} / ${receiptLots.boxCount}`.as(
              'volume_per_box',
            ),
          })
          .from(boxes)
          .innerJoin(receiptLots, eq(boxes.lotId, receiptLots.id))
          .innerJoin(receipts, eq(receiptLots.receiptId, receipts.id))
          .innerJoin(warehouses, eq(boxes.currentWarehouseId, warehouses.id))
          .leftJoin(clients, eq(receipts.clientId, clients.id))
          .$dynamic(),
        checksOn,
      )
        .where(and(...scopeFilter))
        .groupBy(receiptLots.id, receipts.id, warehouses.code)
        .as('g'),
    );

  const allWhs = await stockWarehouseOptions(params.wh);
  // «Stiker keyin» (0112): where QR-siz cartons stand that THIS person may
  // print, each a door to that warehouse's print list. Asked of the page's
  // own warehouse filter, else of the person's scope.
  const tq = await getTranslations('qrsiz');
  const qrlessDoors = actor.permissions.has('receipts.create')
    ? await qrlessCountsAt(
        params.wh ? [params.wh] : actor.warehouseScoped ? actor.warehouseIds : 'all',
        actor,
      )
    : [];
  const densityThresholds = await getSetting('density_thresholds');

  // Flatten first: the numbers the owner sorts by (Σ kg, m³, density) are
  // derived per row, so they have to exist before sortRows can order them.
  const rows = lines.map((line) => {
    const perBoxKg = Number(line.lot.totalWeightKg) / line.lot.boxCount;
    const boxCount = Number(line.inStock);
    return {
      line,
      // The printed code first (round 98); the export names the client in its
      // own column, so the code cell is the box's marking where there is one.
      code: `${codeIdentity(line.marking, line.clientCode).main}-${line.lot.letter}`,
      product: `${line.shownNameZh} ${line.shownNameRu ?? ''}`.trim(),
      boxes: boxCount,
      perBoxKg,
      stockKg: perBoxKg * boxCount,
      stockM3: (Number(line.lot.totalVolumeM3) / line.lot.boxCount) * boxCount,
      density:
        Number(line.lot.totalVolumeM3) > 0
          ? Number(line.lot.totalWeightKg) / Number(line.lot.totalVolumeM3)
          : null,
      note: line.lot.note ?? '',
      whCode: line.whCode,
      // The joined text is the SORT key (every column sorts); the cell draws
      // the labels themselves as nowrap units (`partiyaLabels`), so a wrap
      // never hands one truck's plate to the next truck (2026-12-10, R9).
      partiya: (arrivalLabels.get(`${line.lot.id}|${line.whId}`) ?? []).join(', '),
      partiyaLabels: arrivalLabels.get(`${line.lot.id}|${line.whId}`) ?? [],
      receivedAt: line.receivedAt,
    };
  });
  const sorted = sortRows(rows, params.sort, params.dir, SORTABLE);
  // The RENDER is paged and the FETCH is capped; the Σ header and the row
  // count come from the aggregate above, so they describe everything the
  // filter matched whether or not the cap bit. What the page cap buys is the
  // phone: ~450 rows with a photo each are ~10,000 DOM nodes, and a warehouse
  // phone spent 3+ seconds of main-thread time laying them out — the
  // «qotish». 120 rows are one screenful of scrolling.
  const PAGE_ROWS = 120;
  const page = Math.max(1, Math.floor(Number(params.page)) || 1);
  const pageRows = sorted.slice((page - 1) * PAGE_ROWS, page * PAGE_ROWS);
  const pageHref = (target: number) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '' && key !== 'page') search.set(key, value);
    }
    if (target > 1) search.set('page', String(target));
    const qs = search.toString();
    // Never a bare /stock (a bare visit redirects to the saved default view):
    // the pager's page one and the card's «← Ostatka» are built from here.
    return qs ? `/stock?${qs}` : '/stock?tek=';
  };
  const chosen = parseCols(params.cols);
  const columns = visibleColumns(STOCK_COLUMNS, chosen, (permission) =>
    actor.permissions.has(permission),
  );
  const sortParams = { wh: params.wh, q: params.q, cols: params.cols, tek: params.tek, tr: params.tr };
  const currentQuery = normalizeQuery(params as Record<string, string | undefined>);
  const views = await listViewsFor('stock', actor.id);
  const label = (column: (typeof STOCK_COLUMNS)[number]) => column.label ?? tAny(column.labelKey!);
  const exportQuery = new URLSearchParams();
  if (params.wh) exportQuery.set('wh', params.wh);
  if (params.q) exportQuery.set('q', params.q);
  if (params.cols) exportQuery.set('cols', params.cols);
  if (params.sort) exportQuery.set('sort', params.sort);
  if (params.dir) exportQuery.set('dir', params.dir);
  if (params.tek) exportQuery.set('tek', params.tek);
  if (params.tr) exportQuery.set('tr', params.tr);
  // The check filter's three doors, built like the pager's: every other
  // filter kept, the page dropped (a new filter starts on page one).
  const tekHref = (value: 'ha' | 'yoq' | null) => {
    const search = new URLSearchParams();
    for (const [key, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && key !== 'page' && key !== 'tek') search.set(key, v);
    }
    if (value) search.set('tek', value);
    const qs = search.toString();
    // Never a bare /stock: a bare visit redirects to the person's saved
    // default view, and a ❓ worklist saved as the default would make
    // «Hammasi» unreachable. `tek=` reads as «all» (readCheckFilter('')).
    return qs ? `/stock?${qs}` : '/stock?tek=';
  };
  // The «🧾 Tax refund» door: a toggle, every other filter kept and the page
  // dropped — and never a bare /stock (the saved default view's redirect).
  const trHref = (on: boolean) => {
    const search = new URLSearchParams();
    for (const [key, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && key !== 'page' && key !== 'tr') search.set(key, v);
    }
    if (on) search.set('tr', '1');
    const qs = search.toString();
    return qs ? `/stock?${qs}` : '/stock?tek=';
  };
  const ttr = await getTranslations('taxRefund');
  const tlc = await getTranslations('lotCheck');
  const chipLabels = { checked: tlc('chipChecked'), stale: tlc('chipStale'), none: tlc('chipNone') };
  // The way back from the lot's card to exactly this list (his worklist).
  const backHere = encodeURIComponent(pageHref(page));

  const sumBoxes = Number(totals?.boxes ?? 0);
  const sumKg = Number(totals?.kg ?? 0);
  const sumM3 = Number(totals?.m3 ?? 0);
  const totalLines = Number(totals?.lines ?? rows.length);
  // Said out loud rather than left to be discovered: beyond the cap the TABLE
  // is a slice, while the Σ above it and the export are not.
  const truncated = totalLines > rows.length;

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-bold">{t('title')}</h1>

      <ViewBar
        screen="stock"
        path="/stock"
        views={views}
        currentQuery={currentQuery}
        canPublish={canPublishViews(actor.permissions)}
      />

      <form method="get" className="relative flex flex-wrap gap-2">
        {params.cols && <input type="hidden" name="cols" value={params.cols} />}
        {/* The 🔍 press must not drop the check filter (#171). */}
        {params.tek && <input type="hidden" name="tek" value={params.tek} />}
        {/* …nor the tax-refund filter (#171). */}
        {params.tr && <input type="hidden" name="tr" value={params.tr} />}
        {/* The warehouse and the search share a line of their OWN. Wrapping
            them into the same row as the buttons left the search box about
            50 px wide on a phone — the `.input` cascade again (#419): a
            flex-1 box next to four fixed-width neighbours gets what is left,
            and on 360 px that is nothing. */}
        <div className="flex w-full gap-2 md:w-auto md:flex-1">
          <select name="wh" className="input !w-28 shrink-0" defaultValue={params.wh ?? ''}>
            <option value="">{t('allWh')}</option>
            {allWhs.map((wh) => (
              <option key={wh.id} value={wh.id}>
                {wh.active ? wh.code : `${wh.code} (${tAny('common.inactive')})`}
              </option>
            ))}
          </select>
          <input
            type="search"
            name="q"
            defaultValue={params.q}
            placeholder={t('filterPlaceholder')}
            className="input min-w-0 flex-1"
          />
        </div>
        <ColumnPicker
          columns={STOCK_COLUMNS.map((column) => ({
            key: column.key,
            label: label(column),
            always: column.always,
          }))}
          visible={columns.map((column) => column.key)}
          query={currentQuery}
        />
        <button type="submit" className="btn-primary">
          🔍
        </button>
        <a
          href={`/api/reports/stock?${exportQuery.toString()}`}
          className="btn-secondary whitespace-nowrap"
          data-testid="stock-xlsx"
          title="XLSX"
        >
          ⬇️ XLSX
        </a>
      </form>

      {/* «Yuk ma'lumoti tekshirildi»: three doors, each naming how many
          prixods it would show. A row of its own that WRAPS — the search
          row above is full at 360 px (#419), and a row that cannot wrap
          rescales the whole page (#400). */}
      {(checksOn || trOn) && (
        <div className="flex flex-wrap gap-2 text-sm" data-testid="stock-check-filter">
          {checksOn && (
            [
              { value: null, testid: 'stock-check-all', text: tlc('filterAll') },
              {
                value: 'ha' as const,
                testid: 'stock-check-yes',
                text: `✅ ${tlc('filterChecked')} · ${tlc('prixodCount', { n: Number(totals?.checkedPrixod ?? 0) })}`,
              },
              {
                value: 'yoq' as const,
                testid: 'stock-check-no',
                text: `❓ ${tlc('filterUnchecked')} · ${tlc('prixodCount', { n: Number(totals?.askedPrixod ?? 0) })}`,
              },
            ] as const
          ).map((door) => (
            <Link
              key={door.testid}
              href={tekHref(door.value)}
              data-testid={door.testid}
              aria-current={checkTek === door.value ? 'true' : undefined}
              className={`rounded-lg border px-3 py-1.5 ${
                checkTek === door.value
                  ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700'
                  : 'border-line text-ink-700 hover:bg-surface-sunken'
              }`}
            >
              {door.text}
            </Link>
          ))}
          {/* «🧾 Tax refund» (0153, §J4): a toggle on the same wrapping row —
              a row of its own would cost a phone another line of height. */}
          {trOn && (
            <Link
              href={trHref(!trFilter)}
              data-testid="stock-tr-filter"
              aria-current={trFilter ? 'true' : undefined}
              className={`rounded-lg border px-3 py-1.5 ${
                trFilter
                  ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700'
                  : 'border-line text-ink-700 hover:bg-surface-sunken'
              }`}
            >
              🧾 {ttr('filter')} · {tlc('prixodCount', { n: Number(totals?.trPrixod ?? 0) })}
            </Link>
          )}
        </div>
      )}

      <p className="text-sm font-semibold text-ink-700">
        Σ {sumBoxes} {t('boxes')} · {Math.round(sumKg)} kg · {Math.round(sumM3 * 100) / 100} m³
        {/* The Σ is the warehouse; beyond the fetch cap the TABLE is not.
            Said out loud — a silently short table reads as missing cargo. */}
        {truncated && (
          <span className="ml-2 font-normal text-warn" data-testid="stock-truncated">
            ⚠ {t('shownOfTotal', { shown: rows.length, total: totalLines })}
          </span>
        )}
      </p>

      {qrlessDoors.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {qrlessDoors.map((door) => (
            <Link
              key={door.warehouseId}
              href={`/inventory?warehouseId=${door.warehouseId}&mode=stiker`}
              data-testid="stock-qrless-print"
              className="card-tap block !py-1.5 px-3 text-sm font-semibold text-warn"
            >
              {tq('printHere', { wh: door.code, n: door.n })}
            </Link>
          ))}
        </div>
      )}

      {/* The yashik layer (round 107 item 6, re-shaped in round 109 to what
          he actually asked for: a LIST of places, not a chip strip, and the
          over-capacity ones at the top). Unlike the on-road strip this is a
          RE-GROUPING of cargo the Σ and the table already count, nothing
          additive; it deliberately ignores `q` the way it sits outside the
          sort, the views and the XLSX. Screen-only («faqat ekranda»). */}
      {crateStrip && (
        <CrateRows
          rows={crateStrip.rows}
          more={crateStrip.more}
          labels={{
            title: t('cratesTitle'),
            inside: t('crateInside'),
            over: t('crateOver'),
            place: t('cratePlace'),
          }}
        />
      )}

      {/* What is ON THE ROAD to or from these warehouses (round 100, 5A).
          Deliberately outside the Σ, the table, the sort and the XLSX — those
          agree about the shelf, and a truck is not a shelf. Renders only when
          something is actually driving. */}
      {onRoad.length > 0 && (
        <div className="space-y-1" data-testid="stock-onroad">
          <p className="text-xs font-semibold text-ink-500">🚛 {t('onRoad')}</p>
          <div className="flex flex-wrap gap-2">
            {onRoad.map((truck) => (
              <Link
                key={truck.id}
                href={`/batches/${truck.id}`}
                className="card-tap block !py-1.5 px-3 text-sm"
              >
                <TruckName code={truck.code} plate={truck.plate} className="font-mono font-bold text-brand-700" />{' '}
                <span className="text-ink-500">
                  {truck.originCode}→{truck.destCode}
                </span>{' '}
                · {truck.boxCount} 📦 · {truck.kg} kg · {truck.m3} m³
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-line bg-surface-raised">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="border-b border-line-strong bg-surface-sunken text-left">
              {columns.map((column) =>
                column.key === 'photo' ? (
                  <th key={column.key} className="p-2">
                    {column.label}
                  </th>
                ) : (
                  <SortTh
                    key={column.key}
                    label={label(column)}
                    field={column.key}
                    sort={params.sort}
                    dir={params.dir}
                    params={sortParams}
                    className={column.numeric ? 'p-2 text-right' : 'p-2'}
                  />
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row) => (
              // The key carries the WAREHOUSE too. The query groups by lot AND
              // warehouse, so a lot whose boxes sit in two places is two rows —
              // three lots on the owner's own data — and keying them both on
              // the lot id gave React two children with one key, which it is
              // free to duplicate or omit.
              <tr
                key={`${row.line.lot.id}-${row.line.whCode}`}
                className="border-b border-line hover:bg-surface-sunken"
              >
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cellClass(column.key, column.numeric)}
                    title={column.key === 'note' ? (row.line.lot.note ?? '') : undefined}
                  >
                    {column.key === 'photo' ? (
                      <div className="flex items-center gap-1">
                        {/* Bigger than they were (owner: «rasimlar kichkina»).
                            The table scrolls sideways inside its own box, so on
                            a phone every column is already being read at arm's
                            length — a 56 px thumbnail told nobody what was in
                            the box. Tap still opens the full photo. */}
                        {row.line.photoId ? (
                          <LightboxImg
                            attachmentId={row.line.photoId}
                            className="h-20 w-20 rounded-lg object-cover"
                          />
                        ) : (
                          <span className="text-ink-400">—</span>
                        )}
                        {row.line.generalPhotoId && (
                          <LightboxImg
                            attachmentId={row.line.generalPhotoId}
                            testId="general-photo"
                            className="h-20 w-20 rounded-lg border-2 border-warn/40 object-cover"
                          />
                        )}
                      </div>
                    ) : column.key === 'code' ? (
                      <>
                        <Link
                          href={`/stock?lot=${row.line.lot.id}`}
                          className="font-mono font-extrabold text-brand-700"
                        >
                          {/* The MARKING is the box's printed code (round 98):
                              it wins, and the claimed client's code sits small
                              beneath it — `GS500MANIKEN-AL` over `gs500`. */}
                          {codeIdentity(row.line.marking, row.line.clientCode).main}-
                          {row.line.lot.letter}
                          {codeIdentity(row.line.marking, row.line.clientCode).sub && (
                            <span className="block font-sans text-2xs font-normal text-ink-500">
                              {codeIdentity(row.line.marking, row.line.clientCode).sub}
                            </span>
                          )}
                          {Number(row.line.qrless) > 0 && (
                            <span className="block">
                              <QrlessChip n={Number(row.line.qrless)} total={row.boxes} label={tq('chip')} />
                            </span>
                          )}
                        </Link>
                        {/* A SIBLING of the code's link, never inside it: an
                            <a> in an <a> is invalid HTML and a hydration
                            mismatch on every row. The worklist's door to the
                            lot on its prixod card, with the way back here. */}
                        {chipFace(row.line.check, Boolean(row.line.askable)) && (
                          <span className="block">
                            <LotCheckChip
                              face={chipFace(row.line.check, Boolean(row.line.askable))}
                              labels={chipLabels}
                              href={`/receipts/${row.line.receiptId}?qaytish=${backHere}#lot-${row.line.lot.id}`}
                            />
                          </span>
                        )}
                        {/* «🧾 Tax refund» (0153): a SIBLING of the code's
                            link too, never inside it. */}
                        {row.line.taxRefund && (
                          <span className="block">
                            <TaxRefundChip label={ttr('chip')} testId="stock-tr-chip" />
                          </span>
                        )}
                      </>
                    ) : column.key === 'product' ? (
                      // The name gives way and the «+N» never does (LotGoodsName).
                      <Link href={`/receipts/${row.line.receiptId}`} className="block">
                        <LotGoodsName zh={row.line.shownNameZh} ru={row.line.shownNameRu} />
                      </Link>
                    ) : column.key === 'boxes' ? (
                      row.boxes
                    ) : column.key === 'perBoxKg' ? (
                      Math.round(row.perBoxKg * 10) / 10
                    ) : column.key === 'stockKg' ? (
                      Math.round(row.stockKg)
                    ) : column.key === 'stockM3' ? (
                      Math.round(row.stockM3 * 100) / 100
                    ) : column.key === 'density' ? (
                      <DensityBadge density={row.density} thresholds={densityThresholds} />
                    ) : column.key === 'note' ? (
                      (row.line.lot.note ?? '')
                    ) : column.key === 'whCode' ? (
                      row.line.whCode
                    ) : column.key === 'partiya' ? (
                      row.partiyaLabels.length > 0 ? (
                        <span className="font-mono">
                          <TruckLabels labels={row.partiyaLabels} />
                        </span>
                      ) : (
                        <span className="text-ink-400">—</span>
                      )
                    ) : (
                      format.dateTime(row.line.receivedAt, { dateStyle: 'short' })
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {lines.length === 0 && <p className="p-4 text-sm text-ink-500">{t('empty')}</p>}
      </div>

      {/* The pager, only when there is something beyond the page. Plain links:
          they walk with the back button and a saved view never stores a page
          (CONTROL_PARAMS drops it). */}
      {sorted.length > PAGE_ROWS && (
        <div className="flex items-center justify-between text-sm" data-testid="stock-pager">
          <span className="text-ink-500">
            {t('pageOf', {
              from: (page - 1) * PAGE_ROWS + 1,
              to: Math.min(page * PAGE_ROWS, sorted.length),
              total: totalLines,
            })}
          </span>
          <span className="flex gap-2">
            {page > 1 && (
              <Link href={pageHref(page - 1)} className="btn-secondary !min-h-9 px-3">
                {t('pagePrev')}
              </Link>
            )}
            {page * PAGE_ROWS < sorted.length && (
              <Link
                href={pageHref(page + 1)}
                className="btn-secondary !min-h-9 px-3"
                data-testid="stock-next-page"
              >
                {t('pageNext')}
              </Link>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * The per-column cell class.
 *
 * Kept beside the table rather than on the ColumnDef: these are this screen's
 * typography (a truncating note, a monospaced warehouse code), not facts about
 * what a column IS — another list showing the same column may want neither.
 */
function cellClass(key: string, numeric?: boolean): string {
  if (key === 'photo') return 'p-1.5';
  if (numeric) return key === 'boxes' || key === 'stockKg' ? 'p-2 text-right font-semibold' : 'p-2 text-right';
  if (key === 'code') return 'whitespace-nowrap p-2';
  if (key === 'product') return 'max-w-56 p-2';
  if (key === 'note') return 'max-w-32 truncate p-2 text-xs text-ink-500';
  if (key === 'whCode') return 'p-2 font-mono font-bold';
  if (key === 'receivedAt') return 'whitespace-nowrap p-2 text-ink-500';
  return 'p-2';
}
