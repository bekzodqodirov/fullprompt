import { sql } from 'drizzle-orm';
import { db, type Db, type Tx } from '../../platform/db/client';
import { calendarDaysBetween, tashkentDay } from '../../platform/time/tashkent';
import { lotGoodsKindsSql } from './lot-name';
import { taxRefundSql } from './tax-refund-sql';
import { isTrackStage, trackAllows, trackNeedFor, type TrackFace, type TrackNeed } from './tax-refund-track-rules';

/**
 * Every read of a tax refund's progress (0167). Callers ask
 * `taxRefundTracksReady()` first, on the pool; nothing here probes.
 */

type Exec = Pick<Db, 'execute'>;

export interface TrackRow {
  receiptId: string;
  number: string;
  /** The client's code, else what is written on the cartons. */
  owner: string;
  goods: string;
  boxes: number;
  face: TrackFace;
  /** Tashkent days in this place: since the stage moved, or since the cargo was received while there is no group. */
  days: number;
  reason: string | null;
  factoryId: string | null;
  factoryName: string | null;
  agentId: string | null;
  agentName: string | null;
  stageBy: string | null;
  /** Cartons still standing in a Chinese warehouse, and those warehouses' codes. */
  inChina: number;
  chinaCodes: string;
  onRoad: number;
}

interface RawRow {
  receipt_id: string;
  number: string;
  owner: string;
  goods_first: string | null;
  goods_kinds: number;
  boxes: number;
  stage: string | null;
  since: string | Date;
  reason: string | null;
  factory_id: string | null;
  factory_name: string | null;
  agent_id: string | null;
  agent_name: string | null;
  stage_by: string | null;
  in_china: number;
  china_codes: string | null;
  on_road: number;
}

/**
 * Every prixod carrying the mark — confirmed, never voided. Driven FROM the
 * marks (`receipt_tax_refund`, a few hundred rows), so it reads no carton of
 * anybody else's.
 */
export async function taxRefundTracks(
  opts: { asOf: Date; receiptIds?: readonly string[] },
  exec: Exec = db,
): Promise<TrackRow[]> {
  if (opts.receiptIds && opts.receiptIds.length === 0) return [];
  const only = opts.receiptIds
    ? sql`AND r.id IN (${sql.join(opts.receiptIds.map((id) => sql`${id}::uuid`), sql`, `)})`
    : sql``;
  const rows = (await exec.execute(sql`
    SELECT r.id::text AS receipt_id, r.number,
           coalesce(c.client_code, r.unclaimed_marking, r.number) AS owner,
           (SELECT (array_agg(kind.name ORDER BY gl.letter NULLS LAST, gl.id, kind.at))[1]
              FROM receipt_lots gl
              JOIN LATERAL unnest(${lotGoodsKindsSql(sql`gl`)}) WITH ORDINALITY AS kind(name, at) ON true
             WHERE gl.receipt_id = r.id) AS goods_first,
           (SELECT count(DISTINCT kind.name)::int
              FROM receipt_lots gl
              JOIN LATERAL unnest(${lotGoodsKindsSql(sql`gl`)}) AS kind(name) ON true
             WHERE gl.receipt_id = r.id) AS goods_kinds,
           tr.stage, coalesce(tr.stage_at, r.received_at, r.created_at) AS since, tr.reason,
           tr.factory_id::text AS factory_id, f.name AS factory_name,
           tr.agent_id::text AS agent_id, a.name AS agent_name, u.full_name AS stage_by,
           st.boxes, st.in_china, st.china_codes, st.on_road
      FROM receipt_tax_refund m
      JOIN receipts r ON r.id = m.receipt_id
      LEFT JOIN clients c ON c.id = r.client_id
      LEFT JOIN tax_refund_tracks tr ON tr.receipt_id = r.id
      LEFT JOIN factories f ON f.id = tr.factory_id
      LEFT JOIN tax_refund_agents a ON a.id = tr.agent_id
      LEFT JOIN users u ON u.id = tr.stage_by
      JOIN LATERAL (
        SELECT count(*)::int AS boxes,
               count(*) FILTER (WHERE upper(trim(coalesce(w.country, ''))) = 'CN')::int AS in_china,
               string_agg(DISTINCT w.code, ', ') FILTER (WHERE upper(trim(coalesce(w.country, ''))) = 'CN') AS china_codes,
               count(*) FILTER (WHERE b.status = 'in_transit')::int AS on_road
          FROM receipt_lots l
          JOIN boxes b ON b.lot_id = l.id AND b.status <> 'void'
          LEFT JOIN warehouses w ON w.id = b.current_warehouse_id AND b.status NOT IN ('issued', 'lost', 'in_transit')
         WHERE l.receipt_id = r.id
      ) st ON true
     WHERE r.status = 'confirmed' AND ${taxRefundSql(sql`r.id`)} ${only}
     ORDER BY (st.in_china > 0) DESC, coalesce(tr.stage_at, r.received_at, r.created_at), r.number
  `)) as unknown as RawRow[];
  return rows.map((row) => ({
    receiptId: row.receipt_id,
    number: row.number,
    owner: row.owner,
    goods: row.goods_first
      ? `${row.goods_first}${Number(row.goods_kinds) > 1 ? ` +${Number(row.goods_kinds) - 1}` : ''}`
      : '',
    boxes: Number(row.boxes),
    face: isTrackStage(row.stage) ? row.stage : 'none',
    days: Math.max(0, calendarDaysBetween(tashkentDay(new Date(row.since)), tashkentDay(opts.asOf))),
    reason: row.reason,
    factoryId: row.factory_id,
    factoryName: row.factory_name,
    agentId: row.agent_id,
    agentName: row.agent_name,
    stageBy: row.stage_by,
    inChina: Number(row.in_china),
    chinaCodes: row.china_codes ?? '',
    onRoad: Number(row.on_road),
  }));
}

export interface TrackFactory {
  id: string;
  name: string;
  /** Its WeChat group already exists: a prixod of it was placed there. */
  hasGroup: boolean;
  /** The agent of its newest prixod — preselected, never assumed. */
  agentId: string | null;
}

/** The directory for the picker: factories with a group first, then the rest by name. */
export async function trackFactories(): Promise<TrackFactory[]> {
  const rows = (await db.execute(sql`
    SELECT f.id::text AS id, f.name, g.agent_id::text AS agent_id, (g.factory_id IS NOT NULL) AS has_group
      FROM factories f
      LEFT JOIN LATERAL (
        SELECT t.factory_id, t.agent_id FROM tax_refund_tracks t
         WHERE t.factory_id = f.id ORDER BY t.updated_at DESC LIMIT 1
      ) g ON true
     WHERE f.active OR g.factory_id IS NOT NULL
     ORDER BY (g.factory_id IS NOT NULL) DESC, lower(f.name)
  `)) as unknown as { id: string; name: string; agent_id: string | null; has_group: boolean }[];
  return rows.map((row) => ({ id: row.id, name: row.name, hasGroup: row.has_group === true, agentId: row.agent_id }));
}

/** The factory each prixod came from on a factory trip — the picker's first guess, only where a trip says so. */
export async function tripFactoriesFor(receiptIds: readonly string[]): Promise<Map<string, string>> {
  if (receiptIds.length === 0) return new Map();
  const rows = (await db.execute(sql`
    SELECT r.id::text AS receipt_id, ps.factory_id::text AS factory_id
      FROM receipts r JOIN pickup_stops ps ON ps.id = r.pickup_stop_id
     WHERE r.id IN (${sql.join(receiptIds.map((id) => sql`${id}::uuid`), sql`, `)})
  `)) as unknown as { receipt_id: string; factory_id: string }[];
  return new Map(rows.map((row) => [row.receipt_id, row.factory_id]));
}

export interface TrackGate {
  need: TrackNeed;
  /** The prixods that hold the truck, as a person names them. */
  blocked: { owner: string; number: string; face: TrackFace }[];
}

/**
 * Which tax-refund prixods aboard are not where this truck needs them (his 5
 * and 6a). Over the cartons LOADED on it — the departure's own list — inside
 * the departure's transaction, and by the card before the press. Null = this
 * truck asks nothing.
 */
export async function trackGateFor(batchId: string, exec: Exec | Tx = db): Promise<TrackGate | null> {
  const [truck] = (await exec.execute(sql`
    SELECT o.country AS origin, d.country AS dest
      FROM batches b
      JOIN warehouses o ON o.id = b.origin_warehouse_id
      JOIN warehouses d ON d.id = b.dest_warehouse_id
     WHERE b.id = ${batchId}::uuid
  `)) as unknown as { origin: string | null; dest: string | null }[];
  const need = truck ? trackNeedFor(truck.origin, truck.dest) : null;
  if (!need) return null;
  const rows = (await exec.execute(sql`
    SELECT r.number, coalesce(c.client_code, r.unclaimed_marking, r.number) AS owner, tr.stage
      FROM (SELECT DISTINCT l.receipt_id
              FROM boxes bx JOIN receipt_lots l ON l.id = bx.lot_id
             WHERE bx.current_batch_id = ${batchId}::uuid AND bx.status = 'loading') aboard
      JOIN receipts r ON r.id = aboard.receipt_id
      LEFT JOIN clients c ON c.id = r.client_id
      LEFT JOIN tax_refund_tracks tr ON tr.receipt_id = r.id
     WHERE ${taxRefundSql(sql`r.id`)}
     ORDER BY 2, 1
  `)) as unknown as { number: string; owner: string; stage: string | null }[];
  const blocked = rows
    .map((row) => ({
      owner: row.owner,
      number: row.number,
      face: (isTrackStage(row.stage) ? row.stage : 'none') as TrackFace,
    }))
    .filter((row) => !trackAllows(row.face, need));
  return { need, blocked };
}
