import { sql, type SQL } from 'drizzle-orm';
import { canLogInSql } from '../../platform/users/login';
import { calendarDaysBetween, tashkentDay } from '../../platform/time/tashkent';
import type { Exec } from '../finance/unpriced';
import type { RefileFacts } from '../deals/door';
import { lotGoodsKindsSql } from './lot-name';
import {
  bitimsizCargoSql,
  calcElsewhereLateralSql,
  calcStateCaseSql,
  calcTypedSql,
  CALC_STATES_WARNED,
  type CalcElsewhere,
  type CalcState,
  type CalcStateOpts,
} from './calc-state';
import { ownDealSql, worthAttachingSql } from './deal-state';

/**
 * «Bitimsiz / hisobsiz yuk» — the LIST (0153, the owner's 2026-12-03 «sotuvchilarning
 * skladga kelgan qaysi yuklariga bitim biriktirmagan va bitim hisob-kitob orqali
 * hisoblanganini ogohlantirib turadgan»; docs/TAX-REFUND-BITIMSIZ.md §J7-§J8).
 *
 * The SENTENCE is the kernel's (`calc-state.ts`) and is embedded here, never restated:
 * `bitimsizCargoSql` says which prixods, `calcStateCaseSql` their state,
 * `calcElsewhereLateralSql` the client's calculation on another card. This module adds
 * only what a LIST needs around it — whose, which warehouse, the goods, the days — in ONE
 * statement (#432), so the page, both home rows, the svodka line and the morning message
 * count one set of rows (#513).
 *
 * Whose rows: the caller hands `uncollectedScope(actor)`'s answer (`ownerId` = a seller's
 * own book through `clients.sales_manager_id`, undefined = every client; `warehouseIds` =
 * `warehouseScope`'s three answers) — the olib-ketilmagan list's own book, verbatim (§J8).
 * Seeing a colleague's cargo on Ostatka (2026-11-18) is not owning it: a seller is warned
 * about HIS clients only.
 *
 * Takes the executor as its first argument and touches nothing else (the
 * `uncollectedCargo` contract): a company-wide caller runs it inside `withoutJit`, which
 * is a transaction on a pool connection, and anything in here reaching back to the pool
 * would be #714 with the fence blind to it.
 */

/** The states the list draws — `ok` is not listed. */
export type BitimsizState = Exclude<CalcState, 'ok'>;

export interface BitimsizRow {
  receiptId: string;
  number: string;
  clientId: string;
  clientCode: string;
  clientName: string;
  /** The client's CURRENT seller (`clients.sales_manager_id`) — «Prixod keldi»'s rule. */
  sellerId: string | null;
  sellerName: string | null;
  /**
   * Somebody is there to hear it: the client has a seller AND that person can sign in
   * (`canLogInSql`, the house's «nobody there to hear it»). False = «Sotuvchisiz».
   */
  sellerLive: boolean;
  warehouseId: string;
  warehouseCode: string;
  receivedAt: Date;
  /** Tashkent calendar days since the prixod was received. */
  days: number;
  /** The first good, «first +N» with `moreKinds` (`lotGoodsKindsSql` — a tarkib's lines count as goods). */
  goods: string;
  moreKinds: number;
  state: BitimsizState;
  /** `no_calc` only: the own deal carries a hand-typed number («narx qo‘lda yozilgan»). */
  typed: boolean;
  /** The prixod's OWN deal (`ownDealSql`) — null on `no_deal`. */
  dealId: string | null;
  dealCode: string | null;
  /** The client's calculation on ANOTHER card — never a figure (law 4). */
  elsewhere: (CalcElsewhere & { leadOwnerId: string | null }) | null;
  /**
   * «🔗 Bitim biriktirish» has somewhere to go: the prixod stands on no deal of its own
   * and the client has an OPEN deal worth attaching to (`worthAttachingSql` — never «has
   * an open deal», which every client minted since round 111 has, §J8).
   */
  attachable: boolean;
  /** The four facts `mayRefileReceipt` / `mayHisoblatish` judge, from the same statement. */
  refile: RefileFacts;
}

export interface BitimsizQuery {
  /** «Today» for the days column — pinned by every test (R5). */
  asOf: Date;
  /**
   * A seller's own book, or undefined for every client — `uncollectedScope`'s answer,
   * resolved by the caller. REQUIRED: an optional scope fails open (#790).
   */
  ownerId: string | undefined;
  /** `warehouseScope`'s three answers as ids: undefined = every one, [] = none. */
  warehouseIds: string[] | undefined;
  /** The office's seller filter — a user, or 'none' for «Sotuvchisiz». */
  sellerId?: string | 'none';
  /** The sweep's and the tests' seam (#713): only these clients. */
  clientIds?: string[];
  /** The prixod card's seam: only these prixods (the card asks about ONE). */
  receiptIds?: string[];
  /** Both probes, asked by the caller BEFORE the statement (and before any transaction). */
  opts: CalcStateOpts;
}

const idList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/**
 * «Sotuvchisiz» as a predicate over the client alias `c`: no seller, or a seller who
 * cannot sign in. ONE spelling for the office filter, the logist's home row and the
 * svodka's «(sotuvchisiz K)».
 */
export function sellerlessSql(clientAlias: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/i.test(clientAlias)) throw new Error(`sellerlessSql: bad alias ${clientAlias}`);
  const c = sql.raw(clientAlias);
  return sql`(${c}.sales_manager_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM users slu WHERE slu.id = ${c}.sales_manager_id AND ${canLogInSql('slu')}
  ))`;
}

/**
 * The list. ONE statement over the prixods the sentence is about, each with its state;
 * `ok` dropped. Ordered ❌ first, then ⚠️, then ⏳, the oldest arrival first in each.
 */
export async function bitimsizCargo(exec: Exec, q: BitimsizQuery): Promise<BitimsizRow[]> {
  const filters: SQL[] = [];
  if (q.ownerId !== undefined) filters.push(sql`AND c.sales_manager_id = ${q.ownerId}::uuid`);
  else if (q.sellerId === 'none') filters.push(sql`AND ${sellerlessSql('c')}`);
  else if (q.sellerId) filters.push(sql`AND c.sales_manager_id = ${q.sellerId}::uuid`);
  if (q.warehouseIds !== undefined) {
    // The prixod's own warehouse, or a live carton standing in one of them now.
    filters.push(
      q.warehouseIds.length
        ? sql`AND (r.warehouse_id IN (${idList(q.warehouseIds)}) OR EXISTS (
            SELECT 1 FROM receipt_lots bwl JOIN boxes bwb ON bwb.lot_id = bwl.id
             WHERE bwl.receipt_id = r.id AND bwb.current_warehouse_id IN (${idList(q.warehouseIds)})))`
        : sql`AND false`,
    );
  }
  if (q.clientIds !== undefined) {
    filters.push(q.clientIds.length ? sql`AND r.client_id IN (${idList(q.clientIds)})` : sql`AND false`);
  }
  if (q.receiptIds !== undefined) {
    filters.push(q.receiptIds.length ? sql`AND r.id IN (${idList(q.receiptIds)})` : sql`AND false`);
  }

  const rows = (await exec.execute(sql`
    SELECT x.* FROM (
      SELECT r.id::text AS receipt_id, r.number, r.client_id::text AS client_id,
             c.client_code, c.name AS client_name,
             c.sales_manager_id::text AS seller_id, su.full_name AS seller_name,
             coalesce(${canLogInSql('su')}, false) AS seller_live,
             r.sales_manager_id::text AS stamped_seller_id,
             r.warehouse_id::text AS warehouse_id, w.code AS warehouse_code,
             r.received_at AS received_ord, r.received_at::text AS received_at,
             ${calcStateCaseSql('r', q.opts)} AS state,
             ${calcTypedSql('r')} AS typed,
             od.id::text AS deal_id, od.code AS deal_code, od.owner_id::text AS deal_owner_id,
             ew.kind AS ew_kind, ew.id::text AS ew_id, ew.label AS ew_label,
             ew.owner_name AS ew_owner, ew.state AS ew_state,
             ewo.owner_id::text AS ew_lead_owner,
             gk.goods, gk.kinds,
             EXISTS (
               SELECT 1 FROM deals wd JOIN deal_stages wds ON wds.id = wd.stage_id AND wds.kind = 'open'
                WHERE wd.client_id = r.client_id AND ${worthAttachingSql('wd')}
             ) AS worth
        FROM receipts r
        JOIN clients c ON c.id = r.client_id
        JOIN warehouses w ON w.id = r.warehouse_id
        LEFT JOIN users su ON su.id = c.sales_manager_id
        LEFT JOIN deals od ON ${ownDealSql('r', 'od')}
        ${calcElsewhereLateralSql('r', q.opts, 'ew')}
        LEFT JOIN leads ewo ON ew.kind = 'lead' AND ewo.id = ew.id
        LEFT JOIN LATERAL (
          SELECT (array_agg(gkk.name ORDER BY gkl.seq, gkk.ord))[1] AS goods, count(*)::int AS kinds
            FROM receipt_lots gkl
            CROSS JOIN LATERAL unnest(${lotGoodsKindsSql(sql.raw('gkl'))}) WITH ORDINALITY AS gkk(name, ord)
           WHERE gkl.receipt_id = r.id
        ) gk ON true
       WHERE ${bitimsizCargoSql('r')}
         ${sql.join(filters, sql` `)}
    ) x
    WHERE x.state <> 'ok'
    ORDER BY CASE x.state WHEN 'no_deal' THEN 0 WHEN 'no_calc' THEN 1 ELSE 2 END,
             x.received_ord, x.number
  `)) as unknown as {
    receipt_id: string;
    number: string | null;
    client_id: string;
    client_code: string;
    client_name: string;
    seller_id: string | null;
    seller_name: string | null;
    seller_live: boolean;
    stamped_seller_id: string | null;
    warehouse_id: string;
    warehouse_code: string;
    received_at: string;
    state: CalcState;
    typed: boolean;
    deal_id: string | null;
    deal_code: string | null;
    deal_owner_id: string | null;
    ew_kind: 'deal' | 'lead' | null;
    ew_id: string | null;
    ew_label: string | null;
    ew_owner: string | null;
    ew_state: 'open' | 'done' | null;
    ew_lead_owner: string | null;
    goods: string | null;
    kinds: number | null;
    worth: boolean;
  }[];

  const today = tashkentDay(q.asOf);
  return rows
    .filter((row): row is typeof row & { state: BitimsizState } => row.state !== 'ok')
    .map((row) => {
      const receivedAt = new Date(row.received_at);
      return {
        receiptId: row.receipt_id,
        number: row.number ?? '',
        clientId: row.client_id,
        clientCode: row.client_code,
        clientName: row.client_name,
        sellerId: row.seller_id,
        sellerName: row.seller_name,
        sellerLive: row.seller_id !== null && row.seller_live === true,
        warehouseId: row.warehouse_id,
        warehouseCode: row.warehouse_code,
        receivedAt,
        days: Math.max(0, calendarDaysBetween(tashkentDay(receivedAt), today)),
        goods: row.goods ?? '',
        moreKinds: Math.max(0, Number(row.kinds ?? 0) - 1),
        state: row.state,
        typed: row.state === 'no_calc' && row.typed === true,
        dealId: row.deal_id,
        dealCode: row.deal_code,
        elsewhere:
          row.ew_kind && row.ew_id
            ? {
                kind: row.ew_kind,
                id: row.ew_id,
                label: row.ew_label ?? '',
                ownerName: row.ew_owner,
                state: row.ew_state === 'open' ? 'open' : 'done',
                leadOwnerId: row.ew_kind === 'lead' ? row.ew_lead_owner : null,
              }
            : null,
        attachable: row.state === 'no_deal' && row.worth === true,
        refile: {
          clientManagerId: row.seller_id,
          stampedSellerId: row.stamped_seller_id,
          standingDealId: row.deal_id,
          standingDealOwnerId: row.deal_owner_id,
        },
      } satisfies BitimsizRow;
    });
}

/** A warned row — ❌ or ⚠️; ⏳ is listed and never counted or nagged. */
export function isWarned(row: Pick<BitimsizRow, 'state'>): boolean {
  return (CALC_STATES_WARNED as readonly string[]).includes(row.state);
}

/**
 * «🧮 Hisoblatishga yuborish» is the row's answer: a deal-less prixod whose client has
 * no calculation elsewhere, or an own deal priced by nothing a calculation wrote. A
 * deal-less prixod WITH a calculation elsewhere is told «🔗 shu bitimga ulang» instead —
 * a second VED job for one cargo is the duplicate his rota pays for (§J7, SENT-1).
 */
export function wantsHisob(row: Pick<BitimsizRow, 'state' | 'elsewhere'>): boolean {
  return (row.state === 'no_deal' && row.elsewhere === null) || row.state === 'no_calc';
}

export interface BitimsizCounts {
  /** ❌ — no deal of its own. */
  noDeal: number;
  /** ⚠️ — an own deal not priced by a calculation. */
  noCalc: number;
  /** ⏳ — listed, never counted in the headline. */
  inCalc: number;
  /** ❌ + ⚠️ whose client has nobody to hear it. */
  sellerless: number;
}

/** The headline's numbers, over the WHOLE list (never a capped slice of it, round 74). */
export function bitimsizCounts(rows: readonly BitimsizRow[]): BitimsizCounts {
  const out: BitimsizCounts = { noDeal: 0, noCalc: 0, inCalc: 0, sellerless: 0 };
  for (const row of rows) {
    if (row.state === 'no_deal') out.noDeal += 1;
    else if (row.state === 'no_calc') out.noCalc += 1;
    else out.inCalc += 1;
    if (isWarned(row) && !row.sellerLive) out.sellerless += 1;
  }
  return out;
}

export const BITIMSIZ_PATH = '/my-clients/bitimsiz';

/**
 * Where a «my clients» home row (and a seller's morning message) points — the
 * `myUncollectedHref` rule: a viewer who reads every client would open the whole company
 * on the bare page while the row counted his own, so the link names him as the seller
 * filter; for anybody else the page ignores the parameter (#514) and is his already.
 */
export function myBitimsizHref(viewer: { id: string; seesAll: boolean }): string {
  return viewer.seesAll ? `${BITIMSIZ_PATH}?sotuvchi=${viewer.id}` : BITIMSIZ_PATH;
}

export const BITIMSIZ_TABS = ['hammasi', 'bitim', 'hisob', 'kutish'] as const;
export type BitimsizTab = (typeof BITIMSIZ_TABS)[number];

/** Which rows a tab shows — the page reads every tab off one read. */
export function rowsInBitimsizTab<R extends Pick<BitimsizRow, 'state'>>(rows: readonly R[], tab: BitimsizTab): R[] {
  if (tab === 'bitim') return rows.filter((row) => row.state === 'no_deal');
  if (tab === 'hisob') return rows.filter((row) => row.state === 'no_calc');
  if (tab === 'kutish') return rows.filter((row) => row.state === 'in_calc');
  return [...rows];
}

export interface BitimsizFilters {
  tab: BitimsizTab;
  /** Only for a viewer who sees every client; ignored for anybody else (#514). */
  sellerId: string | 'none' | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The page's filters out of the URL — validated or dropped, never trusted (#514,
 * `readUncollectedFilters`' pattern): a hand-typed `sotuvchi` from a seller is ignored.
 */
export function readBitimsizFilters(
  params: { holat?: string | null; sotuvchi?: string | null },
  opts: { seesAll: boolean },
): BitimsizFilters {
  const tab = (BITIMSIZ_TABS as readonly string[]).includes(params.holat ?? '')
    ? (params.holat as BitimsizTab)
    : 'hammasi';
  const raw = params.sotuvchi ?? '';
  const sellerId = !opts.seesAll ? null : raw === 'none' ? 'none' : UUID.test(raw) ? raw : null;
  return { tab, sellerId };
}

/**
 * The clients (of these) that have an OPEN deal worth attaching cargo to — the card's
 * muted line under «🧮» («bitim o‘zi ochiladi» vs «bitimni tanlaysiz»). The same
 * `worthAttachingSql` the list's `attachable` reads.
 */
export async function worthAttachingClients(exec: Exec, clientIds: readonly string[]): Promise<Set<string>> {
  if (clientIds.length === 0) return new Set();
  const rows = (await exec.execute(sql`
    SELECT DISTINCT wd.client_id::text AS client_id
      FROM deals wd JOIN deal_stages wds ON wds.id = wd.stage_id AND wds.kind = 'open'
     WHERE wd.client_id IN (${idList(clientIds)}) AND ${worthAttachingSql('wd')}
  `)) as unknown as { client_id: string }[];
  return new Set(rows.map((row) => row.client_id));
}
