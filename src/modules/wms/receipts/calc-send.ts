import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { openRequestSql } from '../calc/service';
import type { RefileFacts } from '../deals/door';
import type { HisobDealState } from '../deals/hisob-choice';
import { compositionsFor } from './lot-composition';
import { isStale } from './composition-math';
import { calcStateCaseSql } from './calc-state';
import { ownDealSql, worthAttachingSql } from './deal-state';
import { lotGoodsShownSql } from './lot-name';

/**
 * «🧮 Hisoblatishga yuborish» — what the send page and its action READ about
 * a prixod (0153, docs/TAX-REFUND-BITIMSIZ.md §J9). Every read here is on the
 * POOL; the page draws from it, and the action reads it again at the press —
 * the same functions, so the page cannot show what the press will not do.
 *
 * Two of its answers are about the cargo's CONTENTS, and that is why this file
 * is on the lot-composition fence's list (the one reader of the tarkib for a
 * calculation): the goods the VED prices ARE the tarkib's lines — a lot whose
 * paper says 50 mice and 50 keyboards is two goods to a customs calculation,
 * whatever its sticker says. A standing tarkib gives its lines (name, the
 * pieces when stated, the line's own TNVED code — never its kg or m³: those are
 * shares of the lot's BRUTTO, and a customs row's weight is NETTO). Any other
 * lot gives ONE row named by its STORED identity name (`product_name_ru`, else
 * the Chinese) — the key the Bojxona tab and the TNVED memory find a code by —
 * and a stale tarkib is said stale on the page.
 */

/** The prixod as the press needs it — read on the pool, never posted. */
export interface HisobPrixod {
  id: string;
  number: string | null;
  status: string;
  voided: boolean;
  clientId: string | null;
  clientCode: string | null;
  clientName: string | null;
  /** The client's sales manager (`clients.sales_manager_id`). */
  clientManagerId: string | null;
  /** The seller stamped on the prixod (0117). */
  stampedSellerId: string | null;
  warehouseId: string;
  warehouseName: string;
  /** `warehouses.country` — the road (yo'lkira / podklyuch) starts in China only. */
  warehouseCountry: string | null;
  /** The prixod's OWN deal (`ownDealOf`'s twin) — a deal a client correction left on the row is not it. */
  ownDeal: {
    id: string;
    code: string;
    title: string | null;
    ownerId: string | null;
    open: boolean;
    quotedVolumeM3: string | null;
    quotedWeightKg: string | null;
  } | null;
}

export async function hisobPrixodFor(receiptId: string): Promise<HisobPrixod | null> {
  const rows = (await db.execute(sql`
    SELECT r.id::text AS id, r.number, r.status, r.voided_at IS NOT NULL AS voided,
           r.client_id::text AS client_id, c.client_code, c.name AS client_name,
           c.sales_manager_id::text AS client_manager_id,
           r.sales_manager_id::text AS stamped_seller_id,
           r.warehouse_id::text AS warehouse_id, w.name AS warehouse_name, w.country AS warehouse_country,
           od.id::text AS own_id, od.code AS own_code, od.title AS own_title, od.owner_id::text AS own_owner,
           ods.kind AS own_kind, od.quoted_volume_m3::text AS own_m3, od.quoted_weight_kg::text AS own_kg
      FROM receipts r
      JOIN warehouses w ON w.id = r.warehouse_id
      LEFT JOIN clients c ON c.id = r.client_id
      LEFT JOIN deals od ON ${ownDealSql('r', 'od')}
      LEFT JOIN deal_stages ods ON ods.id = od.stage_id
     WHERE r.id = ${receiptId}::uuid
  `)) as unknown as {
    id: string;
    number: string | null;
    status: string;
    voided: boolean;
    client_id: string | null;
    client_code: string | null;
    client_name: string | null;
    client_manager_id: string | null;
    stamped_seller_id: string | null;
    warehouse_id: string;
    warehouse_name: string;
    warehouse_country: string | null;
    own_id: string | null;
    own_code: string | null;
    own_title: string | null;
    own_owner: string | null;
    own_kind: string | null;
    own_m3: string | null;
    own_kg: string | null;
  }[];
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    voided: row.voided === true,
    clientId: row.client_id,
    clientCode: row.client_code,
    clientName: row.client_name,
    clientManagerId: row.client_manager_id,
    stampedSellerId: row.stamped_seller_id,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
    warehouseCountry: row.warehouse_country,
    ownDeal: row.own_id
      ? {
          id: row.own_id,
          code: row.own_code ?? '',
          title: row.own_title,
          ownerId: row.own_owner,
          open: row.own_kind === 'open',
          quotedVolumeM3: row.own_m3,
          quotedWeightKg: row.own_kg,
        }
      : null,
  };
}

/** The door's facts exactly as `refileRefusal` reads them (deals/service.ts) — the OWN deal or none. */
export function hisobRefileFacts(prixod: HisobPrixod): RefileFacts {
  return {
    clientManagerId: prixod.clientManagerId,
    stampedSellerId: prixod.stampedSellerId,
    standingDealId: prixod.ownDeal?.id ?? null,
    standingDealOwnerId: prixod.ownDeal?.ownerId ?? null,
  };
}

/** Is the receiving warehouse in China — where a road (yo'lkira / podklyuch) can start from? */
export function hisobRoadFromChina(prixod: Pick<HisobPrixod, 'warehouseCountry'>): boolean {
  return (prixod.warehouseCountry ?? '').trim().toUpperCase() === 'CN';
}

/** One goods row of the job — what lands as a `calc_request_items` row. */
export interface CalcSendLine {
  /** `<lot id>:<tarkib line seq>`, or `<lot id>:0` for a lot sent as one row. */
  key: string;
  name: string;
  /** PIECES when the tarkib states them — never a carton count. */
  pieces: number | null;
  tnvedCode: string | null;
}

export interface CalcSendLot {
  lotId: string;
  letter: string | null;
  /** The name every list SHOWS (`lotGoodsShownSql`) — for the page's display line only. */
  shownName: string;
  /** The lot's own names (identity): the row a lot with no standing tarkib is sent as. */
  productNameZh: string;
  productNameRu: string | null;
  boxCount: number;
  kg: string;
  m3: string;
  tarkib: 'standing' | 'stale' | 'none';
  lines: CalcSendLine[];
}

export interface CalcSendGoods {
  lots: CalcSendLot[];
  boxes: number;
  /** Σ of the lots' BRUTTO kg / m³, as stored. */
  kg: number;
  m3: number;
}

export async function calcSendGoodsFor(receiptId: string): Promise<CalcSendGoods> {
  const lotRows = (await db.execute(sql`
    SELECT rl.id::text AS lot_id, rl.letter, rl.box_count,
           rl.total_weight_kg::text AS kg, rl.total_volume_m3::text AS m3,
           rl.product_name_zh, rl.product_name_ru,
           ${lotGoodsShownSql(sql`rl`)} AS shown
      FROM receipt_lots rl
     WHERE rl.receipt_id = ${receiptId}::uuid
     ORDER BY rl.seq
  `)) as unknown as {
    lot_id: string;
    letter: string | null;
    box_count: number;
    kg: string;
    m3: string;
    product_name_zh: string;
    product_name_ru: string | null;
    shown: string;
  }[];
  const comps = await compositionsFor(lotRows.map((l) => l.lot_id));
  let boxes = 0;
  let kgMilli = 0;
  let m3Tenth = 0;
  const lots: CalcSendLot[] = lotRows.map((lot) => {
    boxes += Number(lot.box_count);
    // Summed in the columns' own units (kg to the gram, m³ to the litre/10),
    // so 0.1 + 0.2 never prints as 0.30000000000000004.
    kgMilli += Math.round(Number(lot.kg) * 1000);
    m3Tenth += Math.round(Number(lot.m3) * 10_000);
    const productNameRu = lot.product_name_ru;
    const stored = (productNameRu ?? '').trim() || lot.product_name_zh.trim();
    const comp = comps.get(lot.lot_id);
    const stale = comp ? isStale(comp, { boxCount: Number(lot.box_count), kg: lot.kg, m3: lot.m3 }) : false;
    const lines: CalcSendLine[] =
      comp && !stale
        ? comp.lines.map((line) => ({
            key: `${lot.lot_id}:${line.seq}`,
            name: line.name,
            pieces: line.pieces,
            tnvedCode: line.tnvedCode,
          }))
        : [{ key: `${lot.lot_id}:0`, name: stored, pieces: null, tnvedCode: null }];
    return {
      lotId: lot.lot_id,
      letter: lot.letter,
      shownName: lot.shown,
      productNameZh: lot.product_name_zh,
      productNameRu,
      boxCount: Number(lot.box_count),
      kg: lot.kg,
      m3: lot.m3,
      tarkib: comp ? (stale ? 'stale' : 'standing') : 'none',
      lines,
    };
  });
  return { lots, boxes, kg: kgMilli / 1000, m3: m3Tenth / 10_000 };
}

/** One of the client's open deals, as the choice ranks it — never a figure (law 4). */
export interface HisobDealRow {
  id: string;
  code: string;
  title: string | null;
  ownerId: string | null;
  createdAt: string;
  state: HisobDealState;
  /** For `withCargo`'s label — sizes, never money. */
  quotedVolumeM3: string | null;
  quotedWeightKg: string | null;
}

/**
 * The client's OPEN deals and each one's state for a NEW job — the bitimsiz
 * sentence itself (`calcStateCaseSql`), asked of a prixod that WOULD stand on
 * that deal (a lateral row carrying the deal and the client), so «this deal
 * already has its calculation» is never restated here (#513). `sentFrom` is
 * off: what this very prixod was once sent to says nothing about another deal.
 * `shell` first: open, no price and no lines (`worthAttachingSql`), no request
 * ever, no other live prixod — the deal round 111 opens with a client code.
 */
export async function hisobDealsFor(receiptId: string, clientId: string): Promise<HisobDealRow[]> {
  const rows = (await db.execute(sql`
    SELECT d.id::text AS id, d.code, d.title, d.owner_id::text AS owner_id, d.created_at::text AS created_at,
           d.quoted_volume_m3::text AS m3, d.quoted_weight_kg::text AS kg,
           CASE
             WHEN NOT ${worthAttachingSql('d')}
              AND NOT EXISTS (SELECT 1 FROM calc_requests hq WHERE hq.entity_type = 'deal' AND hq.entity_id = d.id)
              AND NOT EXISTS (
                SELECT 1 FROM receipts hr
                 WHERE hr.deal_id = d.id AND hr.id <> ${receiptId}::uuid AND hr.voided_at IS NULL)
             THEN 'shell'
             ELSE ${calcStateCaseSql('hy', { sentFrom: false })}
           END AS state
      FROM deals d
      JOIN deal_stages ds ON ds.id = d.stage_id AND ds.kind = 'open'
      CROSS JOIN LATERAL (SELECT d.id AS deal_id, d.client_id AS client_id, NULL::uuid AS id) hy
     WHERE d.client_id = ${clientId}::uuid
     ORDER BY d.created_at DESC
     LIMIT 40
  `)) as unknown as {
    id: string;
    code: string;
    title: string | null;
    owner_id: string | null;
    created_at: string;
    m3: string | null;
    kg: string | null;
    state: HisobDealState | 'no_deal';
  }[];
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    title: row.title,
    ownerId: row.owner_id,
    createdAt: row.created_at,
    // `no_deal` cannot come back for a row that IS the deal; read as a deal with no calculation.
    state: row.state === 'no_deal' ? 'no_calc' : row.state,
    quotedVolumeM3: row.m3,
    quotedWeightKg: row.kg,
  }));
}

/**
 * An OPEN request names this prixod as the cargo it was sent from — the
 * second half of `already_in_calc` (the first is its own deal's open job).
 * Only asked once `sentFromReady()` said the table is there.
 */
export async function prixodInOpenCalc(receiptId: string): Promise<boolean> {
  const rows = (await db.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM calc_request_receipts x JOIN calc_requests q ON q.id = x.request_id
       WHERE x.receipt_id = ${receiptId}::uuid AND ${openRequestSql('q')}
    ) AS busy
  `)) as unknown as { busy: boolean }[];
  return rows[0]?.busy === true;
}

/**
 * The prixods a request was SENT FROM — the VED's job head (`/hisoblash/[id]`,
 * «📦 Prixod R-… →»). Only asked once `sentFromReady()` said yes.
 */
export async function sentFromReceiptsOf(requestId: string): Promise<{ id: string; number: string | null }[]> {
  return (await db.execute(sql`
    SELECT r.id::text AS id, r.number
      FROM calc_request_receipts x JOIN receipts r ON r.id = x.receipt_id
     WHERE x.request_id = ${requestId}::uuid
     ORDER BY x.sent_at
  `)) as unknown as { id: string; number: string | null }[];
}
