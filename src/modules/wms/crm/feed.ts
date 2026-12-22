import { sql } from 'drizzle-orm';
import { db } from '../../platform/db/client';
import { FEED_KINDS } from '../finance/ledger-kinds';
import { kindList } from '../finance/ledger-sql';
import { handoverGoneSql } from '../issue/stands';
import { debtReleaseReasonSql, wentOutOnDebtSql } from '../debt/releases';
import { lotGoodsShownSql } from '../receipts/lot-name';
import {
  AI_REPLY_HEAD,
  TARIFF_PRICED_HEAD,
  TARIFF_REPLY_HEAD,
  VED_ESTIMATE_MARK,
  type MachineReplyKind,
} from '../calc/reply-heads';

/**
 * One client, everything that happened, in order — the «lenta».
 *
 * Owner: "amocrm bitrixlardek katta polyada ketma-ketlikda ko'rinib tursa
 * yaxshi edi ... chatga o'xshab qachon nima bo'lgani 1 joyda ko'rinar edi."
 * He is describing the one screen every CRM is actually used through: not a
 * card with eight panels you scroll between, but a single column you read
 * downwards, where the cargo that arrived, the money that came in and the
 * note somebody left are the same kind of thing — something that happened,
 * at a time, done by a person.
 *
 * The TELEGRAM conversation left this column in round 21, on the owner's
 * words: «lenta va chatlar alohida tursin, birbirini ichida tushunarsiz
 * ko'rinishda turibti». Interleaving a two-way chat with cargo lines made
 * both unreadable — and after #383 the chat is per-account private while
 * the lenta is the company's shared record, so they no longer even share an
 * audience. The chat is its own panel (`TelegramThread`) beside the lenta.
 *
 * THREE SOURCES, chosen because each carries `client_id` DIRECTLY and each
 * has an index that makes its slice cheap:
 *
 *   crm_activities      (entity_id, happened_at)  what we wrote down
 *   receipts            (client_id)               cargo received
 *   client_transactions (client_id, created_at)   money
 *
 * The journey itself comes from `box_movements`, GROUPED. That table is a log
 * — 10,920 rows for 4,401 consignments, one per box — and rendering it raw
 * would be one feed line per carton, which is not a timeline. Grouping by the
 * batch (`ref_id`) collapses 2,082 departure rows to 1,198: one line per truck
 * per client, which is the thing a person actually remembers. The three-hop
 * path to a client (receipts → lots → boxes → movements) has no index of its
 * own but walks three that exist; measured on the owner's busiest client
 * (1,834 movement rows) it is 4.3 ms warm.
 *
 * A LOSS is grouped by DAY instead, because `marked_lost` and
 * `inventory_missing` are written with `ref_id` NULL — grouping those by
 * `ref_id` would collapse every box a client ever lost into a single row
 * dated whenever the last one happened.
 *
 * One `UNION ALL` of narrow selects rather than a round trip per source:
 * postgres
 * sorts the union once, the LIMIT applies to the whole thing, and paging
 * by a timestamp works across all of them without any source needing to
 * know about the others.
 */

export type FeedKind =
  | 'note'
  | 'cargo'
  | 'crate'
  | 'departed'
  | 'arrived'
  | 'cancelled'
  | 'lost'
  | 'handover'
  | 'charge'
  | 'payment'
  | 'refund'
  | 'compensation';

export interface FeedItem {
  /** Source-prefixed, so two tables can never collide on a React key. */
  id: string;
  kind: FeedKind;
  at: Date;
  /** The human who did it, when there was one. */
  actor: string | null;
  /** Free text — a message body, a note, a void reason. */
  body: string | null;
  /** Whatever that kind needs to render: amounts, codes, counts. */
  meta: Record<string, unknown>;
}

/**
 * The chip a note the MACHINE wrote about a calculation wears (docs/SAKKIZ-R2.md
 * §9, his 2.4 c): the customs reply, the tariff reply, and either of them
 * carrying an estimate — a 📊 median or a guessed zone — which the VED line
 * under its heading announces. The component's word map is keyed on this
 * union, so a chip with no words is a compile error.
 */
export type MachineReplyChip = MachineReplyKind | 'estimate';

/**
 * Every chip, keyed — so a kind added to reply-heads.ts is a compile error
 * HERE, and not a chip `machineReplyOf` drops in silence. The compiler stops
 * at this line: the query's CASE below answers in SQL string literals it
 * cannot see, so a new kind also needs its WHEN there, and the CASE's three
 * answers are pinned by feed.integration's cases, not by the type.
 */
const MACHINE_REPLY_CHIPS = Object.keys({
  ai: true,
  tariff: true,
  estimate: true,
} satisfies Record<MachineReplyChip, true>) as readonly MachineReplyChip[];

/**
 * The chip a feed row carries, or null — read off `meta.machineReply`, which
 * comes back from jsonb as plain JSON: the narrowing is a check, never a cast.
 */
export function machineReplyOf(item: Pick<FeedItem, 'kind' | 'meta'>): MachineReplyChip | null {
  if (item.kind !== 'note') return null;
  const value = item.meta.machineReply;
  return MACHINE_REPLY_CHIPS.find((chip) => chip === value) ?? null;
}

interface Row extends Record<string, unknown> {
  id: string;
  kind: string;
  at: Date;
  actor: string | null;
  body: string | null;
  meta: Record<string, unknown> | null;
}

/**
 * What a lenta reader may be shown. `money` is REQUIRED — an optional flag
 * fails open, and the whole defect it closes was a surface that never asked.
 */
export interface FeedOptions {
  /**
   * May this reader see THIS client's money — the charges, payments, refunds
   * and compensations? The caller's answer is the ledger's own door,
   * `mayOpenClientLedger(actor, client)` (docs/CARD-TABS.md): the lenta
   * printed every amount to anyone holding `crm.leads`, for ANY client, on
   * three cards, while since round 91 a seller may read only their own
   * clients' money. False drops those kinds from the QUERY — the table is
   * not read — rather than hiding rows a page already holds.
   */
  money: boolean;
  limit?: number;
  before?: Date;
  leadId?: string | null;
  dealId?: string | null;
}

/**
 * The newest `limit` items, or the newest before `before` when paging.
 *
 * Newest-first out of the database and rendered in a `flex-col-reverse` box,
 * the same trick the conversation screen uses (#302): reading order on screen,
 * and a first painted frame already at the bottom.
 */
export async function clientFeed(clientId: string | null, opts: FeedOptions): Promise<FeedItem[]> {
  const limit = Math.min(Math.max(opts.limit ?? 60, 1), 200);
  // A LEAD is not a client, and most leads never become one — but the sales
  // work on them (calls, notes) is exactly what a timeline is for. When a
  // lead id is given, its own activities join the feed; when `clientId` is
  // null every client-keyed branch compares against NULL and yields nothing,
  // which is the correct answer rather than a special case: the lead's card
  // still gets a living lenta instead of a blank.
  const leadId = opts.leadId ?? null;
  // The deal's own chat (owner: "BITIM uchun chatlar bo'lishi kerak ichki
  // hodimlar bilan"). Same NULL trick as the lead: absent, the branch is inert.
  const dealId = opts.dealId ?? null;
  // A bound every branch can use, so the union never sorts more than it must.
  const before = opts.before ?? null;
  const cutoff = before ? sql`${before.toISOString()}::timestamptz` : sql`'infinity'::timestamptz`;

  // Money. A voided entry stays on the timeline and says so: it happened,
  // and then somebody undid it, and both are part of the story. The branch
  // exists only for a reader the client's ledger would admit (FeedOptions):
  // for anyone else it is not in the statement at all, so there is nothing
  // to filter out afterwards and nothing to forget to.
  const money = opts.money
    ? sql`
      SELECT
        'tx-' || t.id::text,
        t.type,
        t.created_at, u.full_name, t.note,
        jsonb_build_object(
          'amount', t.amount, 'currency', t.currency, 'amountUsd', t.amount_usd,
          'method', t.method, 'voided', t.voided_at IS NOT NULL
        )
      FROM client_transactions t
      JOIN users u ON u.id = t.created_by
      -- The kinds the lenta shows (LEDGER_FEED): a kurs farqi row (0103)
      -- moves dollars, not money, and stays off it; a compensation (0105) is
      -- drawn as itself — the old «else it is a charge» CASE read it as a
      -- price on the seller's card.
      WHERE t.client_id = ${clientId} AND t.created_at < ${cutoff} AND t.type IN (${kindList(FEED_KINDS)})

      UNION ALL
    `
    : sql``;

  const rows = await db.execute<Row>(sql`
    SELECT * FROM (
      -- What somebody wrote down: a call, a meeting, a note — and the files
      -- pinned to it (owner: "zametkaga fayllar qo'shish"). The TELEGRAM
      -- conversation is deliberately NOT here since round 21 — the owner:
      -- «lenta va chatlar alohida tursin, birbirini ichida tushunarsiz» —
      -- it lives in its own panel beside the lenta, with its own per-account
      -- privacy rule (#383).
      SELECT
        'ac-' || a.id::text                       AS id,
        'note'                                    AS kind,
        a.happened_at                             AS at,
        u.full_name                               AS actor,
        a.note                                    AS body,
        jsonb_build_object(
          'kind', a.kind,
          -- WHO wrote it, as an id — round 100 (owner's 1A): the reader's own
          -- notes sit on the right like any messenger, and only an id can
          -- answer «is this mine». NULL for a machine's note, which is
          -- nobody's and stays on the left.
          'authorId', a.created_by,
          -- A staff thread's two marks (0127): the calculation this note is a
          -- question or an answer about, and «it landed from Telegram». Read
          -- through the row's json, never bare — the columns are not drizzle's
          -- this release, and on a database one migration behind this reads
          -- NULL where a bare name would take down the lenta of every card.
          'calcRequestId', to_jsonb(a) ->> 'calc_request_id',
          'viaTelegram', (to_jsonb(a) ->> 'tg_message_id') IS NOT NULL,
          -- A calculation answer the MACHINE wrote (his 2.4 c): the AI-VED's
          -- customs reply or the tariff's yolkira reply, recognised by the
          -- heading its writer builds from the same constants (reply-heads.ts
          -- — a heading spelled twice drifts, #513). Only a note with NO
          -- author: a person who pastes the reply into a note has written a
          -- note, and an advert's system note starts with neither heading.
          -- The estimate branch comes first — a reply carrying the VED line
          -- (a 📊 median or a guessed zone) must not wear the same chip as a
          -- fully exact one; that is the whole of the mark he asked for.
          -- «tariff» says «Tarif bo‘yicha taxmin», so it anchors on the PRICED
          -- title: a refused yolkira reply carries no figure, and an estimate
          -- chip on a non-answer would call it one (review PF-9).
          'machineReply', CASE
            WHEN a.created_by IS NULL
             AND (starts_with(a.note, ${AI_REPLY_HEAD}::text) OR starts_with(a.note, ${TARIFF_REPLY_HEAD}::text))
             AND strpos(a.note, ${VED_ESTIMATE_MARK}::text) > 0                           THEN 'estimate'
            WHEN a.created_by IS NULL AND starts_with(a.note, ${AI_REPLY_HEAD}::text)      THEN 'ai'
            WHEN a.created_by IS NULL AND starts_with(a.note, ${TARIFF_PRICED_HEAD}::text) THEN 'tariff'
          END,
          'files', (
            SELECT coalesce(jsonb_agg(jsonb_build_object(
              'id', att.id, 'name', att.file_name, 'image', att.content_type LIKE 'image/%'
            ) ORDER BY att.created_at), '[]'::jsonb)
            FROM attachments att
            WHERE att.entity_type = 'crm_activity' AND att.entity_id = a.id
          )
        )                                         AS meta
      FROM crm_activities a
      -- LEFT, since migration 0065. A note a MACHINE wrote has no author —
      -- an advert lead's first message is exactly that — and an inner join
      -- here dropped it from the lenta silently: the card showed a lead with
      -- nothing on it while the enquiry sat in the database. Every other
      -- branch below still inner-joins because its own author column is still
      -- NOT NULL; a person is what created those.
      LEFT JOIN users u ON u.id = a.created_by
      WHERE (
          (a.entity_type = 'client' AND a.entity_id = ${clientId})
          OR (a.entity_type = 'lead' AND a.entity_id = ${leadId})
          OR (a.entity_type = 'deal' AND a.entity_id = ${dealId})
        )
        AND a.happened_at < ${cutoff}

      UNION ALL

      -- Cargo, at the moment a person cares about: it arrived and was booked.
      -- The lots ride along (round 100, owner's 1A: «tovar nomi rus
      -- tilidagisiham bor shu kg kubi bn toliq yozilsa») — one LATERAL over
      -- receipt_lots instead of a subquery per figure, because this branch
      -- already runs inside a six-way union. Meta only: the union is
      -- POSITIONAL past the first branch, so a new top-level column would
      -- have to be added to all six at the same ordinal. Each lot goes by the
      -- name the screens show it under — its tarkib's while one stands.
      SELECT
        'rc-' || r.id::text, 'cargo', r.confirmed_at, u.full_name, r.source_note,
        jsonb_build_object(
          'number', r.number,
          'warehouse', w.code,
          'boxes', lots.boxes,
          'goods', lots.goods,
          'kg', lots.kg,
          'm3', lots.m3,
          'voided', r.voided_at IS NOT NULL,
          -- The factory trip it came off (0100), so the line says «🏭 ZR-… ·
          -- factory · plate» and not a bare walk-in (docs/ZAVOD-YOPISH.md §5).
          -- NULL for everything else.
          'pickupCode', p.code,
          'factory', f.name,
          'plate', p.vehicle_plate
        )
      FROM receipts r
      JOIN warehouses w ON w.id = r.warehouse_id
      LEFT JOIN users u ON u.id = r.confirmed_by
      -- The arrival rule's own join (documents/arrivals.ts): stop, trip and
      -- factory nested so a row carries all three or none, and the trip only
      -- where it was heading to the prixod's warehouse.
      LEFT JOIN (pickup_stops ps
        JOIN pickups p ON p.id = ps.pickup_id
        JOIN factories f ON f.id = ps.factory_id)
        ON ps.id = r.pickup_stop_id AND p.dest_warehouse_id = r.warehouse_id
      LEFT JOIN LATERAL (
        SELECT
          coalesce(sum(l.box_count), 0)                        AS boxes,
          string_agg(DISTINCT ${lotGoodsShownSql(sql.raw('l'))}, ', ') AS goods,
          coalesce(sum(l.total_weight_kg), 0)                  AS kg,
          coalesce(sum(l.total_volume_m3), 0)                  AS m3
        FROM receipt_lots l WHERE l.receipt_id = r.id
      ) lots ON true
      WHERE r.client_id = ${clientId} AND r.confirmed_at IS NOT NULL
        AND r.confirmed_at < ${cutoff}

      UNION ALL

      -- Money, for the ledger's readers only (above); for anyone else this
      -- line is empty and the union goes straight on to the handovers.
      ${money}

      -- Handed over. The end of the job, and the only source that names the
      -- human being who actually carried the cargo away. «Went out on debt»
      -- is the register's own rule (debt/releases.ts, 0114): the tick alone
      -- missed every approval release, every «muddat» release and marked a
      -- tick over nothing. It says the client OWED, so it is money and rides
      -- the ledger's door like the amounts do (4a) — for anyone else the
      -- handover is drawn without it. WHY it went out on debt (0126) rides
      -- the same door, by the register's own rule (debtReleaseReasonSql):
      -- it names the client's debt as surely as the mark does.
      SELECT
        'hv-' || h.id::text, 'handover', h.created_at, u.full_name, h.note,
        jsonb_build_object(
          'person', h.person_name, 'phone', h.person_phone,
          'warehouse', w.code, 'debtOverride', ${opts.money ? wentOutOnDebtSql('h') : sql`false`},
          'debtNote', ${opts.money ? debtReleaseReasonSql('h') : sql`NULL`},
          -- Everything it handed came back («Qaytarish», docs/YUK-BERISH.md §4).
          'gone', ${handoverGoneSql('h')}
        )
      FROM handovers h
      JOIN warehouses w ON w.id = h.warehouse_id
      JOIN users u ON u.id = h.created_by
      WHERE h.client_id = ${clientId} AND h.kind = 'issued_to_client'
        AND h.created_at < ${cutoff}

      UNION ALL

      -- A crate is a service the client PAYS for, so it belongs beside the
      -- money rather than among the box scans.
      SELECT
        'cr-' || cr.id::text, 'crate', cr.created_at, NULL, NULL,
        jsonb_build_object('code', cr.code, 'kind', cr.kind, 'warehouse', w.code)
      FROM crates cr
      JOIN warehouses w ON w.id = cr.warehouse_id
      WHERE cr.client_id = ${clientId} AND cr.created_at < ${cutoff}

      UNION ALL

      -- The journey, one line per truck rather than one per carton.
      SELECT
        'bm-' || mv.cause || '-' || coalesce(mv.ref_id::text, mv.day::text) AS id,
        CASE mv.cause
          WHEN 'batch_departed' THEN 'departed'
          WHEN 'batch_cancelled' THEN 'cancelled'
          WHEN 'marked_lost' THEN 'lost'
          WHEN 'inventory_missing' THEN 'lost'
          -- Lost on the road (U38): grouped by the truck's ref_id like a
          -- departure, so the line names the truck it went missing from.
          WHEN 'lost_in_transit' THEN 'lost'
          ELSE 'arrived'
        END,
        mv.at, NULL, NULL,
        jsonb_build_object(
          'boxes', mv.boxes,
          'batch', b.code,
          'plate', b.vehicle_plate,
          'warehouse', w.code,
          'ready', mv.ready
        )
      FROM (
        SELECT
          bm.cause,
          bm.ref_id,
          date_trunc('day', bm.created_at) AS day,
          max(bm.created_at) AS at,
          count(*) AS boxes,
          max(bm.to_warehouse_id::text) AS to_wh,
          bool_or(bm.to_status = 'ready_for_pickup') AS ready
        FROM box_movements bm
        JOIN boxes bx ON bx.id = bm.box_id
        JOIN receipt_lots rl ON rl.id = bx.lot_id
        JOIN receipts rr ON rr.id = rl.receipt_id
        WHERE rr.client_id = ${clientId}
          AND bm.created_at < ${cutoff}
          AND bm.cause IN (
            'batch_departed', 'unload_scan', 'undocumented_transfer',
            'batch_cancelled', 'marked_lost', 'inventory_missing', 'lost_in_transit'
          )
        -- By batch where there is one; by DAY where there is not, because a
        -- loss carries ref_id NULL and would otherwise collapse a client's
        -- entire history of losses into one row.
        GROUP BY bm.cause, bm.ref_id, date_trunc('day', bm.created_at)
      ) mv
      LEFT JOIN batches b ON b.id = mv.ref_id
      LEFT JOIN warehouses w ON w.id::text = mv.to_wh
    ) feed
    ORDER BY at DESC
    LIMIT ${limit}
  `);

  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as FeedKind,
    at: new Date(r.at),
    actor: r.actor,
    body: r.body,
    meta: r.meta ?? {},
  }));
}

/**
 * Is there anything at all to show?
 *
 * Cheaper than fetching a page, and used to decide whether a card gets a
 * timeline or nothing — a panel that renders an empty box on every card in the
 * system is the clutter this codebase keeps deciding against (#183).
 *
 * It takes the lenta's own money answer: «there is something» about a client
 * whose only history is money would otherwise tell a reader the ledger does
 * not admit that the client has one.
 */
export async function clientFeedHasAnything(
  clientId: string,
  opts: Pick<FeedOptions, 'money'>,
): Promise<boolean> {
  const money = opts.money
    ? sql`UNION ALL SELECT 1 FROM client_transactions WHERE client_id = ${clientId}`
    : sql``;
  const [row] = await db.execute<{ n: number }>(sql`
    SELECT 1 AS n WHERE EXISTS (
      SELECT 1 FROM crm_activities WHERE entity_type = 'client' AND entity_id = ${clientId}
      UNION ALL SELECT 1 FROM receipts WHERE client_id = ${clientId} AND confirmed_at IS NOT NULL
      ${money}
    )
  `);
  return row !== undefined;
}
